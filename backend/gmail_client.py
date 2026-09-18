import base64
import email as email_lib
import threading
import time
from typing import Optional

import google_auth_httplib2
import httplib2
from googleapiclient.discovery import build
from googleapiclient.errors import HttpError
from auth import get_credentials
from session_state import get_seen_ids
from config import DEMO_MODE
import demo_data


_service_cache = None  # ponytail: single-user app, one cached Gmail service is enough
_credentials = None
_service_lock = threading.Lock()
_generation = 0  # bumped on re-auth so every thread drops its old connection
_thread = threading.local()
_labels_cache: tuple[float, list[dict]] | None = None

# Queue cursor. Without it, every /messages/next re-paged messages.list from the
# top and threw away everything already triaged this session — so the 60th email
# cost two API pages instead of zero. We page once, remember the ids, and walk
# the remembered list in memory.
_queue_cache: dict | None = None
_queue_lock = threading.Lock()  # next-card and prefetch requests page concurrently
_QUEUE_TTL = 120.0  # seconds before we re-page to pick up newly arrived mail
_count_cache: dict | None = None
_COUNT_TTL = 30.0
_PAGE_SIZE = 100


def _service():
    # Building the discovery client parses a discovery doc — expensive, so build
    # it once. It is only used to *describe* requests; the bytes go over the
    # calling thread's own connection (see _run).
    global _service_cache, _credentials
    if _service_cache is None:
        with _service_lock:
            if _service_cache is None:
                _credentials = get_credentials()
                _service_cache = build("gmail", "v1", credentials=_credentials,
                                       cache_discovery=False)
    return _service_cache


def _http() -> google_auth_httplib2.AuthorizedHttp:
    """This thread's authorized connection.

    httplib2 is not thread-safe. FastAPI runs sync endpoints on a thread pool, and
    the UI fires several requests at once (next card, prefetch, AI suggestion,
    archive), so a single shared connection had two threads writing TLS records
    into one socket — that is what produced SSL WRONG_VERSION_NUMBER and
    DECRYPTION_FAILED_OR_BAD_RECORD_MAC. One connection per thread fixes it and
    keeps keep-alive reuse within the thread.
    """
    _service()  # ensures _credentials exists
    if getattr(_thread, "generation", None) != _generation:
        _thread.http = google_auth_httplib2.AuthorizedHttp(
            _credentials, http=httplib2.Http(timeout=30)
        )
        _thread.generation = _generation
    return _thread.http


def _run(request, retries: int = 1):
    """Execute on this thread's connection. Reads and label changes are idempotent,
    so one retry on a dropped connection is safe; creating things passes retries=0."""
    return request.execute(http=_http(), num_retries=retries)


def reset_service() -> None:
    """Drop the cached service so the next call rebuilds it with fresh credentials
    (used after an in-app re-authentication)."""
    global _service_cache, _credentials, _labels_cache, _generation
    with _service_lock:
        _service_cache = None
        _credentials = None
        _generation += 1
    _labels_cache = None
    reset_queue_cache()


def reset_queue_cache() -> None:
    """Forget the paged message ids (demo reset, re-auth, forced refresh)."""
    global _queue_cache, _count_cache
    _queue_cache = None
    _count_cache = None


def _queue_query(include_read: bool) -> str:
    return "in:inbox" if include_read else "is:unread category:primary"


def list_labels() -> list[dict]:
    if DEMO_MODE:
        return demo_data.LABELS
    global _labels_cache
    if _labels_cache and time.monotonic() - _labels_cache[0] < 300:
        return [dict(label) for label in _labels_cache[1]]
    result = _run(_service().users().labels().list(userId="me"))
    labels = result.get("labels", [])
    # Filter to user-created labels and some system ones that are useful
    user_labels = [
        {"id": l["id"], "name": l["name"]}
        for l in labels
        if l["type"] == "user" or l["name"] in ("INBOX", "SENT", "TRASH", "SPAM")
    ]
    _labels_cache = (time.monotonic(), user_labels)
    return [dict(label) for label in user_labels]


def _decode_body(payload: dict) -> tuple[str, str]:
    """Return (html_body, plain_body) from Gmail message payload. Either may be empty."""
    html_result = ""
    plain_result = ""

    def _walk(part):
        nonlocal html_result, plain_result
        mime = part.get("mimeType", "")
        data = part.get("body", {}).get("data", "")
        if mime == "text/html" and data and not html_result:
            html_result = base64.urlsafe_b64decode(data).decode("utf-8", errors="replace")
        elif mime == "text/plain" and data and not plain_result:
            plain_result = base64.urlsafe_b64decode(data).decode("utf-8", errors="replace")
        for sub in part.get("parts", []):
            _walk(sub)

    _walk(payload)

    # Fallback: top-level body blob
    if not html_result and not plain_result:
        data = payload.get("body", {}).get("data", "")
        if data:
            plain_result = base64.urlsafe_b64decode(data).decode("utf-8", errors="replace")

    return html_result, plain_result


def _header(headers: list[dict], name: str) -> str:
    for h in headers:
        if h["name"].lower() == name.lower():
            return h["value"]
    return ""


def _format_message(full: dict) -> dict:
    """Shape a Gmail `messages.get(format=full)` payload into our card dict."""
    headers = full.get("payload", {}).get("headers", [])
    body_html, body_plain = _decode_body(full.get("payload", {}))
    return {
        "id": full["id"],
        "thread_id": full["threadId"],
        "subject": _header(headers, "Subject") or "(no subject)",
        "sender": _header(headers, "From"),
        "date": _header(headers, "Date"),
        "snippet": full.get("snippet", ""),
        "body_html": body_html,
        "body": body_plain,
        "label_ids": full.get("labelIds", []),
        # Threading + reply routing (see create_draft / saveDraft).
        "message_id_header": _header(headers, "Message-ID"),
        "reply_to": _header(headers, "Reply-To"),
    }


def get_next_unread(skip_ids: Optional[set] = None, include_read: bool = False) -> Optional[dict]:
    """Return the newest inbox message in the selected triage mode.

    Normal mode keeps the original unread-primary focus. Include-read mode scans
    the whole inbox, including already-read messages and non-primary categories.
    Gmail's messages.list returns newest messages first.
    """
    skip_ids = skip_ids or get_seen_ids()
    if DEMO_MODE:
        for msg in demo_data.INBOX:
            is_unread = "UNREAD" in msg.get("label_ids", [])
            if msg["id"] not in skip_ids and (include_read or is_unread):
                return dict(msg)
        return None
    svc = _service()
    cache = _live_queue(include_read)
    cursor = 0
    while True:
        ids = cache["ids"]
        while cursor < len(ids):
            message_id = ids[cursor]
            cursor += 1
            if message_id in skip_ids or message_id in cache["gone"]:
                continue
            try:
                full = _run(svc.users().messages().get(
                    userId="me", id=message_id, format="full"
                ))
            except HttpError as e:
                if e.resp is not None and e.resp.status == 404:
                    # Deleted in Gmail since we paged the ids — move past it.
                    cache["gone"].add(message_id)
                    continue
                raise
            return _format_message(full)
        with _queue_lock:
            # Another request may have fetched the next page while we waited.
            if cursor >= len(cache["ids"]):
                if cache["exhausted"]:
                    return None
                _fetch_queue_page(svc, cache)


def _live_queue(include_read: bool) -> dict:
    """The cached page of message ids for this queue mode, re-paged when stale."""
    global _queue_cache
    query = _queue_query(include_read)
    with _queue_lock:
        cache = _queue_cache
        fresh = (
            cache is not None
            and cache["query"] == query
            and time.monotonic() - cache["at"] < _QUEUE_TTL
        )
        if not fresh:
            cache = _queue_cache = {
                "query": query, "ids": [], "gone": set(), "page_token": None,
                "exhausted": False, "at": time.monotonic(),
            }
        return cache


def _fetch_queue_page(svc, cache: dict) -> None:
    kwargs = {"userId": "me", "q": cache["query"], "maxResults": _PAGE_SIZE}
    if cache["page_token"]:
        kwargs["pageToken"] = cache["page_token"]
    result = _run(svc.users().messages().list(**kwargs))
    page = [m["id"] for m in result.get("messages", [])]
    cache["ids"].extend(page)
    cache["page_token"] = result.get("nextPageToken")
    if not page or not cache["page_token"]:
        cache["exhausted"] = True


def unread_remaining(skip_ids: Optional[set] = None, include_read: bool = False) -> int:
    """Queue size, minus messages handled during this app session.

    Call this *after* get_next_unread so the id cursor is warm: it lets us
    subtract only the skipped ids that really belong to this queue, instead of
    every id we have ever seen (which used to undercount in All-inbox mode).
    """
    skip_ids = skip_ids or set()
    if DEMO_MODE:
        return sum(
            1 for m in demo_data.INBOX
            if m["id"] not in skip_ids
            and (include_read or "UNREAD" in m.get("label_ids", []))
        )
    query = _queue_query(include_read)
    cache = _queue_cache
    if cache is not None and cache["query"] == query:
        if cache["exhausted"]:
            # We hold every id in this queue, so this is an exact count.
            return sum(1 for i in cache["ids"]
                       if i not in skip_ids and i not in cache["gone"])
        known_skipped = sum(1 for i in cache["ids"] if i in skip_ids)
        return max(_estimate(query) - known_skipped, 0)
    return max(_estimate(query) - len(skip_ids), 0)


def _estimate(query: str) -> int:
    """Gmail's cheap approximate result count, cached briefly."""
    global _count_cache
    cache = _count_cache
    if cache and cache["query"] == query and time.monotonic() - cache["at"] < _COUNT_TTL:
        return cache["estimate"]
    result = _run(_service().users().messages().list(
        userId="me", q=query, maxResults=1
    ))
    estimate = result.get("resultSizeEstimate", 0)
    _count_cache = {"query": query, "estimate": estimate, "at": time.monotonic()}
    return estimate


def get_message(message_id: str) -> Optional[dict]:
    """Fetch a single message by id (used when the in-memory cache misses)."""
    if DEMO_MODE:
        for msg in demo_data.INBOX:
            if msg["id"] == message_id:
                return dict(msg)
        return None
    full = _run(_service().users().messages().get(
        userId="me", id=message_id, format="full"
    ))
    return _format_message(full)


def archive_message(message_id: str) -> None:
    if DEMO_MODE:
        return
    _run(_service().users().messages().modify(
        userId="me",
        id=message_id,
        body={"removeLabelIds": ["INBOX"]},
    ))


def unarchive_message(message_id: str) -> None:
    if DEMO_MODE:
        return
    _run(_service().users().messages().modify(
        userId="me",
        id=message_id,
        body={"addLabelIds": ["INBOX"]},
    ))


def mark_read(message_id: str) -> None:
    if DEMO_MODE:
        return
    _run(_service().users().messages().modify(
        userId="me",
        id=message_id,
        body={"removeLabelIds": ["UNREAD"]},
    ))


def mark_unread(message_id: str) -> None:
    if DEMO_MODE:
        return
    _run(_service().users().messages().modify(
        userId="me",
        id=message_id,
        body={"addLabelIds": ["UNREAD"]},
    ))


def apply_label(message_id: str, label_id: str, mark_as_read: bool = True) -> None:
    """Apply a label, optionally marking the message read."""
    if DEMO_MODE:
        return
    body = {"addLabelIds": [label_id]}
    if mark_as_read:
        body["removeLabelIds"] = ["UNREAD"]
    _run(_service().users().messages().modify(
        userId="me",
        id=message_id,
        body=body,
    ))


def apply_label_and_archive(message_id: str, label_id: str,
                            mark_as_read: bool = True) -> None:
    """Label and archive a message, optionally preserving its unread state."""
    if DEMO_MODE:
        return
    remove_labels = ["INBOX"]
    if mark_as_read:
        remove_labels.append("UNREAD")
    _run(_service().users().messages().modify(
        userId="me",
        id=message_id,
        body={"addLabelIds": [label_id], "removeLabelIds": remove_labels},
    ))


def undo_label_and_archive(message_id: str, label_id: str,
                           restore_unread: bool = True) -> None:
    """Undo label filing while restoring the message's prior read state."""
    if DEMO_MODE:
        return
    add_labels = ["INBOX"]
    if restore_unread:
        add_labels.append("UNREAD")
    _run(_service().users().messages().modify(
        userId="me",
        id=message_id,
        body={"addLabelIds": add_labels, "removeLabelIds": [label_id]},
    ))


def remove_label(message_id: str, label_id: str) -> None:
    if DEMO_MODE:
        return
    _run(_service().users().messages().modify(
        userId="me",
        id=message_id,
        body={"removeLabelIds": [label_id]},
    ))


def create_draft(thread_id: str, to: str, subject: str, body: str,
                 in_reply_to: str = "") -> dict:
    if DEMO_MODE:
        return {"draft_id": f"demo-draft-{thread_id}"}
    message = email_lib.message.EmailMessage()
    message["To"] = to
    message["Subject"] = subject
    if in_reply_to:
        # Makes recipients' clients thread the reply under the original.
        message["In-Reply-To"] = in_reply_to
        message["References"] = in_reply_to
    message.set_content(body)
    raw = base64.urlsafe_b64encode(message.as_bytes()).decode()
    # retries=0: a retry after a lost response could leave a duplicate draft.
    draft = _run(
        _service().users().drafts().create(
            userId="me",
            body={"message": {"threadId": thread_id, "raw": raw}},
        ),
        retries=0,
    )
    return {"draft_id": draft["id"]}
