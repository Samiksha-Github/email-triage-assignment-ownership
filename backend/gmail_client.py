import base64
import email as email_lib
import time
from typing import Optional
from googleapiclient.discovery import build
from auth import get_credentials
from session_state import get_seen_ids
from config import DEMO_MODE
import demo_data


_service_cache = None  # ponytail: single-user app, one cached Gmail service is enough
_labels_cache: tuple[float, list[dict]] | None = None


def _service():
    # Building the discovery client parses a discovery doc every call — expensive.
    # Cache it; the underlying credentials refresh themselves in place.
    global _service_cache
    if _service_cache is None:
        _service_cache = build("gmail", "v1", credentials=get_credentials())
    return _service_cache


def reset_service() -> None:
    """Drop the cached service so the next call rebuilds it with fresh credentials
    (used after an in-app re-authentication)."""
    global _service_cache, _labels_cache
    _service_cache = None
    _labels_cache = None


def list_labels() -> list[dict]:
    if DEMO_MODE:
        return demo_data.LABELS
    global _labels_cache
    if _labels_cache and time.monotonic() - _labels_cache[0] < 300:
        return [dict(label) for label in _labels_cache[1]]
    result = _service().users().labels().list(userId="me").execute()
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
    page_token = None
    query = "in:inbox" if include_read else "is:unread category:primary"
    while True:
        kwargs = {"userId": "me", "q": query, "maxResults": 50}
        if page_token:
            kwargs["pageToken"] = page_token
        result = svc.users().messages().list(**kwargs).execute()
        messages = result.get("messages", [])
        if not messages:
            return None
        for msg in messages:
            if msg["id"] not in skip_ids:
                full = svc.users().messages().get(
                    userId="me", id=msg["id"], format="full"
                ).execute()
                return _format_message(full)
        page_token = result.get("nextPageToken")
        if not page_token:
            return None


def unread_remaining(skip_ids: Optional[set] = None, include_read: bool = False) -> int:
    """Approximate queue size, minus messages handled during this app session."""
    skip_ids = skip_ids or set()
    if DEMO_MODE:
        return sum(
            1 for m in demo_data.INBOX
            if m["id"] not in skip_ids
            and (include_read or "UNREAD" in m.get("label_ids", []))
        )
    # resultSizeEstimate is a cheap approximate count from Gmail.
    query = "in:inbox" if include_read else "is:unread category:primary"
    result = _service().users().messages().list(
        userId="me", q=query, maxResults=1
    ).execute()
    return max(result.get("resultSizeEstimate", 0) - len(skip_ids), 0)


def get_message(message_id: str) -> Optional[dict]:
    """Fetch a single message by id (used when the in-memory cache misses)."""
    if DEMO_MODE:
        for msg in demo_data.INBOX:
            if msg["id"] == message_id:
                return dict(msg)
        return None
    full = _service().users().messages().get(
        userId="me", id=message_id, format="full"
    ).execute()
    return _format_message(full)


def archive_message(message_id: str) -> None:
    if DEMO_MODE:
        return
    _service().users().messages().modify(
        userId="me",
        id=message_id,
        body={"removeLabelIds": ["INBOX"]},
    ).execute()


def unarchive_message(message_id: str) -> None:
    if DEMO_MODE:
        return
    _service().users().messages().modify(
        userId="me",
        id=message_id,
        body={"addLabelIds": ["INBOX"]},
    ).execute()


def mark_read(message_id: str) -> None:
    if DEMO_MODE:
        return
    _service().users().messages().modify(
        userId="me",
        id=message_id,
        body={"removeLabelIds": ["UNREAD"]},
    ).execute()


def mark_unread(message_id: str) -> None:
    if DEMO_MODE:
        return
    _service().users().messages().modify(
        userId="me",
        id=message_id,
        body={"addLabelIds": ["UNREAD"]},
    ).execute()


def apply_label(message_id: str, label_id: str, mark_as_read: bool = True) -> None:
    """Apply a label, optionally marking the message read."""
    if DEMO_MODE:
        return
    body = {"addLabelIds": [label_id]}
    if mark_as_read:
        body["removeLabelIds"] = ["UNREAD"]
    _service().users().messages().modify(
        userId="me",
        id=message_id,
        body=body,
    ).execute()


def apply_label_and_archive(message_id: str, label_id: str,
                            mark_as_read: bool = True) -> None:
    """Label and archive a message, optionally preserving its unread state."""
    if DEMO_MODE:
        return
    remove_labels = ["INBOX"]
    if mark_as_read:
        remove_labels.append("UNREAD")
    _service().users().messages().modify(
        userId="me",
        id=message_id,
        body={"addLabelIds": [label_id], "removeLabelIds": remove_labels},
    ).execute()


def undo_label_and_archive(message_id: str, label_id: str,
                           restore_unread: bool = True) -> None:
    """Undo label filing while restoring the message's prior read state."""
    if DEMO_MODE:
        return
    add_labels = ["INBOX"]
    if restore_unread:
        add_labels.append("UNREAD")
    _service().users().messages().modify(
        userId="me",
        id=message_id,
        body={"addLabelIds": add_labels, "removeLabelIds": [label_id]},
    ).execute()


def remove_label(message_id: str, label_id: str) -> None:
    if DEMO_MODE:
        return
    _service().users().messages().modify(
        userId="me",
        id=message_id,
        body={"removeLabelIds": [label_id]},
    ).execute()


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
    draft = (
        _service()
        .users()
        .drafts()
        .create(
            userId="me",
            body={"message": {"threadId": thread_id, "raw": raw}},
        )
        .execute()
    )
    return {"draft_id": draft["id"]}
