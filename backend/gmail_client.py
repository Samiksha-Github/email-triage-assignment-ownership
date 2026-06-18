import base64
import email as email_lib
from typing import Optional
from googleapiclient.discovery import build
from auth import get_credentials
from session_state import get_seen_ids


def _service():
    return build("gmail", "v1", credentials=get_credentials())


def list_labels() -> list[dict]:
    result = _service().users().labels().list(userId="me").execute()
    labels = result.get("labels", [])
    # Filter to user-created labels and some system ones that are useful
    return [
        {"id": l["id"], "name": l["name"]}
        for l in labels
        if l["type"] == "user" or l["name"] in ("INBOX", "SENT", "TRASH", "SPAM")
    ]


def _decode_body(payload: dict) -> str:
    """Extract plain text body from Gmail message payload."""
    def _get_part(part):
        mime = part.get("mimeType", "")
        if mime == "text/plain":
            data = part.get("body", {}).get("data", "")
            if data:
                return base64.urlsafe_b64decode(data).decode("utf-8", errors="replace")
        if mime.startswith("multipart/"):
            for sub in part.get("parts", []):
                result = _get_part(sub)
                if result:
                    return result
        return ""

    body = _get_part(payload)
    if not body:
        # Fallback: top-level body
        data = payload.get("body", {}).get("data", "")
        if data:
            body = base64.urlsafe_b64decode(data).decode("utf-8", errors="replace")
    return body


def _header(headers: list[dict], name: str) -> str:
    for h in headers:
        if h["name"].lower() == name.lower():
            return h["value"]
    return ""


def get_next_unread(skip_ids: Optional[set] = None) -> Optional[dict]:
    skip_ids = skip_ids or get_seen_ids()
    svc = _service()
    page_token = None
    while True:
        kwargs = {"userId": "me", "q": "is:unread", "maxResults": 50}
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
                headers = full.get("payload", {}).get("headers", [])
                return {
                    "id": full["id"],
                    "thread_id": full["threadId"],
                    "subject": _header(headers, "Subject") or "(no subject)",
                    "sender": _header(headers, "From"),
                    "date": _header(headers, "Date"),
                    "snippet": full.get("snippet", ""),
                    "body": _decode_body(full.get("payload", {})),
                    "label_ids": full.get("labelIds", []),
                }
        page_token = result.get("nextPageToken")
        if not page_token:
            return None


def archive_message(message_id: str) -> None:
    _service().users().messages().modify(
        userId="me",
        id=message_id,
        body={"removeLabelIds": ["INBOX"]},
    ).execute()


def mark_read(message_id: str) -> None:
    _service().users().messages().modify(
        userId="me",
        id=message_id,
        body={"removeLabelIds": ["UNREAD"]},
    ).execute()


def apply_label(message_id: str, label_id: str) -> None:
    _service().users().messages().modify(
        userId="me",
        id=message_id,
        body={"addLabelIds": [label_id]},
    ).execute()


def create_draft(thread_id: str, to: str, subject: str, body: str) -> dict:
    message = email_lib.message.EmailMessage()
    message["To"] = to
    message["Subject"] = subject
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
