from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from pydantic import BaseModel
from typing import Literal, Optional
import os

import gmail_client
import session_state
import ai_router
import email_history
import smart_replies
import snooze
from config import FRONTEND_ORIGIN

app = FastAPI(title="Email Triage")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[FRONTEND_ORIGIN, "http://localhost:8080", "null"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# Serve frontend
FRONTEND_DIR = os.path.join(os.path.dirname(__file__), "..", "frontend")
if os.path.isdir(FRONTEND_DIR):
    app.mount("/static", StaticFiles(directory=FRONTEND_DIR), name="static")

    @app.get("/")
    def index():
        return FileResponse(os.path.join(FRONTEND_DIR, "index.html"))


# ── Messages ──────────────────────────────────────────────────────────────────

_current_email_cache: dict = {}


@app.get("/messages/next")
def next_message():
    # Combine session-seen IDs with currently snoozed IDs
    skip_ids = session_state.get_seen_ids() | snooze.get_snoozed_ids()
    msg = gmail_client.get_next_unread(skip_ids=skip_ids)
    if msg is None:
        return {"done": True, "message": None}
    _current_email_cache[msg["id"]] = msg
    return {"done": False, "message": msg}


@app.post("/messages/{message_id}/archive")
def archive(message_id: str):
    try:
        gmail_client.archive_message(message_id)
        session_state.mark_seen(message_id)
        _save_action(message_id, "archive")
        return {"ok": True}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/messages/{message_id}/mark-read")
def mark_read(message_id: str):
    try:
        gmail_client.mark_read(message_id)
        session_state.mark_seen(message_id)
        _save_action(message_id, "mark-read")
        return {"ok": True}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


class LabelBody(BaseModel):
    label_id: str


@app.post("/messages/{message_id}/label")
def label(message_id: str, body: LabelBody):
    try:
        gmail_client.apply_label(message_id, body.label_id)
        session_state.mark_seen(message_id)
        _save_action(message_id, f"label:{body.label_id}")
        return {"ok": True}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/messages/{message_id}/skip")
def skip(message_id: str):
    session_state.mark_seen(message_id)
    _save_action(message_id, "skip")
    return {"ok": True}


def _save_action(message_id: str, action: str, draft_body: str = None):
    """Save email action to history for RAG context."""
    email_data = _current_email_cache.get(message_id, {"id": message_id})
    email_history.save_email(email_data, action, draft_body)


# ── Labels ────────────────────────────────────────────────────────────────────

@app.get("/labels")
def labels():
    return gmail_client.list_labels()


# ── Discuss & Draft ───────────────────────────────────────────────────────────

class DiscussBody(BaseModel):
    message: str
    model: Literal["ollama", "openai", "claude"] = "ollama"
    model_name: Optional[str] = None
    history: list[dict] = []
    email_subject: str = ""
    email_sender: str = ""
    email_body: str = ""


@app.post("/messages/{message_id}/discuss")
def discuss(message_id: str, body: DiscussBody):
    try:
        # Search history for relevant past interactions
        rag_context = ""
        search_query = f"{body.email_subject} {body.email_sender} {body.email_body[:200]}"
        past_emails = email_history.search_history(search_query, max_results=3)
        if past_emails:
            rag_context = email_history.format_context_for_ai(past_emails)

        messages = ai_router.build_discuss_messages(
            email_subject=body.email_subject,
            email_sender=body.email_sender,
            email_body=body.email_body,
            history=body.history,
            user_message=body.message,
            rag_context=rag_context,
        )
        reply = ai_router.chat(messages, model_backend=body.model, model=body.model_name)
        new_history = body.history + [
            {"role": "user", "content": body.message},
            {"role": "assistant", "content": reply},
        ]
        return {"reply": reply, "history": new_history}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


class DraftBody(BaseModel):
    body: str
    to: str
    subject: str
    thread_id: str


@app.post("/messages/{message_id}/draft")
def draft(message_id: str, body: DraftBody):
    try:
        result = gmail_client.create_draft(
            thread_id=body.thread_id,
            to=body.to,
            subject=body.subject,
            body=body.body,
        )
        _save_action(message_id, "draft", draft_body=body.body)
        return result
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ── Snooze ────────────────────────────────────────────────────────────────────

class SnoozeBody(BaseModel):
    hours: int = 3


@app.post("/messages/{message_id}/snooze")
def snooze_message(message_id: str, body: SnoozeBody):
    entry = snooze.snooze_email(message_id, body.hours)
    session_state.mark_seen(message_id)
    _save_action(message_id, f"snooze:{body.hours}h")
    return {"ok": True, "wake_at": entry["wake_at"]}


@app.get("/snooze/list")
def list_snoozed():
    return snooze.list_snoozed()


@app.get("/snooze/due")
def due_snoozes():
    return snooze.get_due_snoozes()


# ── Smart Replies ─────────────────────────────────────────────────────────────

@app.get("/messages/{message_id}/smart-replies")
def get_smart_replies(message_id: str):
    email_data = _current_email_cache.get(message_id)
    if not email_data:
        return {"replies": []}
    suggestions = smart_replies.suggest_replies(
        subject=email_data.get("subject", ""),
        body=email_data.get("body", email_data.get("snippet", "")),
        sender=email_data.get("sender", ""),
    )
    return {"replies": suggestions}


# ── History & Stats ───────────────────────────────────────────────────────────

@app.get("/history/stats")
def history_stats():
    return email_history.get_history_stats()


@app.get("/history/recent")
def recent_history(n: int = 10):
    return email_history.get_recent_emails(n)


class SearchBody(BaseModel):
    query: str
    max_results: int = 5


@app.post("/history/search")
def search_history(body: SearchBody):
    results = email_history.search_history(body.query, body.max_results)
    return {"results": results, "count": len(results)}
