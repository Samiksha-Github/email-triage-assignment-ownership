from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict
from typing import Literal, Optional
import logging
import os
from contextlib import asynccontextmanager

import auth
import gmail_client
import session_state
import ai_router
import email_history
import smart_replies
import snooze
import settings
import analytics
import sender_reputation
import rules_engine
import streaks
import personas
import ai_suggest
import demo_data
import action_log
import label_guide
import queue_reservations
from config import FRONTEND_ORIGIN, DEMO_MODE

@asynccontextmanager
async def _lifespan(app: FastAPI):
    # Match the application's existing in-memory session semantics. Tokens from
    # tabs left open across a server restart become invalid rather than reviving.
    queue_reservations.reset()
    yield


app = FastAPI(title="Email Triage", lifespan=_lifespan)
log = logging.getLogger("email_triage")


def _require_current_claim(message_id: str, claim_token: str) -> None:
    if not claim_token or not queue_reservations.begin_action(message_id, claim_token):
        raise HTTPException(
            status_code=409,
            detail="This email assignment has expired or changed owners. Refresh the queue before taking action.",
        )


def _finish_claimed_action(message_id: str, claim_token: str) -> None:
    if not queue_reservations.finish_action(message_id, claim_token):
        raise HTTPException(
            status_code=409,
            detail="This email assignment is no longer current. Refresh the queue before taking action.",
        )


def _restore_claim_after_failure(message_id: str, claim_token: str) -> None:
    queue_reservations.restore_after_action(message_id, claim_token)


@app.exception_handler(auth.AuthRequired)
def _auth_required_handler(request, exc):
    # Any Gmail call with an expired/missing token lands here — return a clean
    # 503 (not a raw 500 stack trace) so the UI can prompt a re-auth.
    from fastapi.responses import JSONResponse
    return JSONResponse(status_code=503, content={"detail": str(exc), "auth_required": True})


def _http_error(e: Exception) -> HTTPException:
    """Map a raw exception to a short, human error (full trace stays in the log)."""
    log.exception("request failed")
    if isinstance(e, auth.AuthRequired):
        return HTTPException(503, str(e))
    low = str(e).lower()
    if "11434" in low or "ollama" in low or ("connect" in low and "refused" in low):
        return HTTPException(503, "Ollama isn't reachable — is it running?")
    if "api key" in low or "authentication" in low or "unauthorized" in low or "401" in low:
        return HTTPException(502, "AI request failed — check the model's API key.")
    return HTTPException(500, "Something went wrong handling that request.")

if DEMO_MODE:
    demo_data.ensure_seeded()
    print("[email-triage] DEMO mode: sample inbox + keyless AI. "
          "Add token.json (setup_auth.py) and RESTART to go live.")
else:
    print("[email-triage] LIVE Gmail mode.")

app.add_middleware(
    CORSMiddleware,
    # Frontend is served same-origin from :8080. Dropped "null" (any file:// page
    # could call the unauthenticated API) and the stale :5173 default.
    allow_origins=[FRONTEND_ORIGIN, "http://localhost:8080", "http://127.0.0.1:8080"],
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

    @app.middleware("http")
    async def _revalidate_frontend(request, call_next):
        # Without this, browsers heuristically cache app.js/style.css, so after an
        # update the new index.html runs against the old script and half the UI is
        # missing. no-cache still uses the ETag, so an unchanged file costs a 304.
        response = await call_next(request)
        path = request.url.path
        if path == "/" or path.startswith("/static/"):
            response.headers["Cache-Control"] = "no-cache"
        return response


# ── Messages ──────────────────────────────────────────────────────────────────

_current_email_cache: dict = {}
_CACHE_MAX = 30  # keep the last N viewed emails; full HTML bodies add up otherwise


def _cache_email(msg: dict) -> None:
    _current_email_cache[msg["id"]] = msg
    while len(_current_email_cache) > _CACHE_MAX:
        _current_email_cache.pop(next(iter(_current_email_cache)))


def _get_email(message_id: str) -> Optional[dict]:
    """Cached email, falling back to a fresh Gmail fetch (e.g. after a restart)."""
    email_data = _current_email_cache.get(message_id)
    if email_data is None:
        email_data = gmail_client.get_message(message_id)
        if email_data:
            _cache_email(email_data)
    return email_data


@app.get("/messages/next")
def next_message(exclude: Optional[str] = None, include_read: bool = False):
    # Expired snoozes must be removed before the queue is selected.
    due_snoozes = snooze.get_due_snoozes()
    for entry in due_snoozes:
        queue_reservations.release_snoozed(entry["message_id"])
    base_skip = (
        session_state.get_seen_ids()
        | snooze.get_snoozed_ids()
        | queue_reservations.get_handled_ids()
    )
    excluded = {i for i in (exclude or "").split(",") if i}
    selection_skip = set(base_skip) | excluded | queue_reservations.get_reserved_ids()

    # A message can be selected by two workers before either writes its claim.
    # The database claim is the ownership boundary; a loser skips that candidate
    # and retries instead of returning an email already claimed by another tab.
    msg = None
    claim_token = None
    while True:
        candidate = gmail_client.get_next_unread(
            skip_ids=selection_skip, include_read=include_read
        )
        if candidate is None:
            break
        candidate_id = candidate.get("id")
        if not candidate_id:
            raise HTTPException(502, "The email provider returned a message without an ID.")
        token = queue_reservations.try_reserve(candidate_id)
        if token:
            msg = candidate
            claim_token = token
            break
        selection_skip.add(candidate_id)

    remaining = gmail_client.unread_remaining(base_skip, include_read=include_read)
    if msg is None:
        return {"done": True, "message": None, "claim_token": None,
                "rule_match": None, "sender_suggestion": None,
                "remaining": remaining, "include_read": include_read}
    _cache_email(msg)

    rule_match = None
    if settings.is_feature_enabled("rules_engine"):
        rule_match = rules_engine.evaluate(msg)

    sender_suggestion = None
    if settings.is_feature_enabled("sender_reputation"):
        rep = sender_reputation.get_sender_score(msg.get("sender", ""))
        if rep.get("suggested_action") and rep.get("confidence", 0) >= 0.7:
            sender_suggestion = {
                "action": rep["suggested_action"],
                "confidence": rep["confidence"],
                "total": rep["total_from_sender"],
            }

    return {
        "done": False,
        "message": msg,
        "claim_token": claim_token,
        "rule_match": rule_match,
        "sender_suggestion": sender_suggestion,
        "remaining": remaining,
        "include_read": include_read,
    }


@app.post("/messages/{message_id}/claim")
def claim_specific_message(message_id: str):
    """Reclaim one item for display after a successful undo operation."""
    if session_state.is_seen(message_id) or message_id in snooze.get_snoozed_ids():
        raise HTTPException(409, "This email is no longer available in the queue.")
    token = queue_reservations.reserve_specific(message_id)
    if not token:
        raise HTTPException(409, "This email is already assigned in another tab.")
    try:
        email_data = _get_email(message_id)
    except Exception as e:
        queue_reservations.release_reserved(message_id, token)
        raise _http_error(e)
    if not email_data:
        queue_reservations.release_reserved(message_id, token)
        raise HTTPException(404, "That message is no longer available.")
    return {"message": email_data, "claim_token": token}


@app.post("/messages/{message_id}/release")
def release_prefetched_message(message_id: str, claim_token: str = Header(default="", alias="X-Queue-Claim")):
    """Release an unused look-ahead reservation owned by this browser tab."""
    if not claim_token or not queue_reservations.release_reserved(message_id, claim_token):
        raise HTTPException(409, "This email reservation is no longer current.")
    return {"ok": True}


@app.get("/messages/{message_id}")
def get_single_message(message_id: str):
    """Re-fetch one email by id. The history panel uses this to bring an undone
    message back on screen after its card has scrolled out of the session."""
    try:
        email_data = _get_email(message_id)
    except Exception as e:
        raise _http_error(e)
    if not email_data:
        raise HTTPException(404, "That message is no longer available.")
    return {"message": email_data}


class SuggestBody(BaseModel):
    model_config = ConfigDict(protected_namespaces=())
    model: Literal["ollama", "openai", "claude"] = "openai"
    model_name: Optional[str] = None


@app.post("/messages/{message_id}/suggest")
def suggest(message_id: str, body: SuggestBody):
    email_data = _get_email(message_id)
    if not email_data:
        return {"suggestion": None}
    try:
        suggestion = ai_suggest.suggest_action(
            email_data, model_backend=body.model, model=body.model_name,
            labels=gmail_client.list_labels(),
        )
        return {"suggestion": suggestion}
    except Exception as e:
        # A failed model call shouldn't break triage; just offer no suggestion.
        return {"suggestion": None, "error": str(e)}


class UndoBody(BaseModel):
    action: str
    was_unread: bool = True


@app.post("/messages/{message_id}/undo")
def undo(message_id: str, body: UndoBody,
         claim_token: str = Header(default="", alias="X-Queue-Claim")):
    # Undo is authorized by the token that completed the original action. The
    # message ID alone is insufficient because the same email can be reassigned.
    if not claim_token or not queue_reservations.begin_undo(message_id, claim_token):
        raise HTTPException(409, "This action belongs to an older assignment and can no longer be undone.")
    action = body.action
    try:
        if action == "archive":
            gmail_client.unarchive_message(message_id)
        elif action == "mark-read":
            if body.was_unread:
                gmail_client.mark_unread(message_id)
        elif action.startswith("label:"):
            gmail_client.undo_label_and_archive(
                message_id, action.split(":", 1)[1], restore_unread=body.was_unread
            )
        elif action.startswith("snooze:"):
            snooze.cancel_snooze(message_id)
        session_state.unmark_seen(message_id)
        email_history.remove_last_action(message_id)
        action_log.record("undo", action, _get_email(message_id), source="manual")
        if not queue_reservations.finish_undo(message_id, claim_token):
            raise HTTPException(409, "This action is no longer current and could not be re-queued.")
        return {"ok": True}
    except HTTPException:
        queue_reservations.abort_undo(message_id, claim_token)
        raise
    except Exception as e:
        queue_reservations.abort_undo(message_id, claim_token)
        raise _http_error(e)


@app.post("/messages/{message_id}/archive")
def archive(message_id: str, claim_token: str = Header(default="", alias="X-Queue-Claim")):
    _require_current_claim(message_id, claim_token)
    try:
        gmail_client.archive_message(message_id)
        session_state.mark_seen(message_id)
        _save_action(message_id, "archive")
        _finish_claimed_action(message_id, claim_token)
        return {"ok": True}
    except Exception as e:
        _restore_claim_after_failure(message_id, claim_token)
        if isinstance(e, HTTPException):
            raise
        raise _http_error(e)


@app.post("/messages/{message_id}/mark-read")
def mark_read(message_id: str, claim_token: str = Header(default="", alias="X-Queue-Claim")):
    _require_current_claim(message_id, claim_token)
    try:
        gmail_client.mark_read(message_id)
        session_state.mark_seen(message_id)
        _save_action(message_id, "mark-read")
        _finish_claimed_action(message_id, claim_token)
        return {"ok": True}
    except Exception as e:
        _restore_claim_after_failure(message_id, claim_token)
        if isinstance(e, HTTPException):
            raise
        raise _http_error(e)


class LabelBody(BaseModel):
    label_id: str
    archive: bool = True
    mark_read: bool = True
    source: Literal["manual", "quick", "ai", "rule"] = "manual"


@app.post("/messages/{message_id}/label")
def label(message_id: str, body: LabelBody,
          claim_token: str = Header(default="", alias="X-Queue-Claim")):
    _require_current_claim(message_id, claim_token)
    try:
        available = {label["id"]: label for label in gmail_client.list_labels()}
        chosen = available.get(body.label_id)
        if not chosen or body.label_id in {"INBOX", "SENT", "TRASH", "SPAM"}:
            raise HTTPException(400, "That Gmail label is not available.")
        if body.archive:
            gmail_client.apply_label_and_archive(
                message_id, body.label_id, mark_as_read=body.mark_read
            )
        else:
            gmail_client.apply_label(
                message_id, body.label_id, mark_as_read=body.mark_read
            )
        session_state.mark_seen(message_id)
        _save_action(message_id, f"label:{body.label_id}", source=body.source,
                     details={"label_id": body.label_id, "label_name": chosen["name"],
                              "archived": body.archive, "marked_read": body.mark_read})
        _finish_claimed_action(message_id, claim_token)
        return {"ok": True, "label": chosen, "archived": body.archive,
                "marked_read": body.mark_read}
    except HTTPException:
        _restore_claim_after_failure(message_id, claim_token)
        raise
    except Exception as e:
        _restore_claim_after_failure(message_id, claim_token)
        raise _http_error(e)


@app.post("/messages/{message_id}/skip")
def skip(message_id: str, claim_token: str = Header(default="", alias="X-Queue-Claim")):
    _require_current_claim(message_id, claim_token)
    try:
        session_state.mark_seen(message_id)
        _save_action(message_id, "skip")
        _finish_claimed_action(message_id, claim_token)
        return {"ok": True}
    except Exception as e:
        _restore_claim_after_failure(message_id, claim_token)
        if isinstance(e, HTTPException):
            raise
        raise _http_error(e)


def _save_action(message_id: str, action: str, draft_body: str = None,
                 source: str = "manual", details: dict = None):
    email_data = _get_email(message_id) or {"id": message_id}
    action_log.record("action", action, email_data, source=source, details=details)
    email_history.save_email(email_data, action, draft_body, details=details)
    if settings.is_feature_enabled("streaks"):
        streaks.record_activity()


# ── Labels ────────────────────────────────────────────────────────────────────

@app.get("/labels")
def get_labels():
    return label_guide.enrich(gmail_client.list_labels())


@app.post("/auth/reconnect")
def auth_reconnect():
    """Kick off Google OAuth in the user's browser (local-first re-auth)."""
    if DEMO_MODE:
        raise HTTPException(400, "Running in demo mode — no Gmail to reconnect.")
    auth.start_reauth(on_done=gmail_client.reset_service)
    return {"started": True}


@app.get("/auth/status")
def auth_status():
    if DEMO_MODE:
        return {"authorized": True, "in_progress": False, "error": None, "demo": True}
    return auth.reauth_status()


@app.get("/health/ai")
def ai_health():
    """Which AI backends are actually usable, so the UI can grey out the rest."""
    if DEMO_MODE:
        return {"ollama": True, "openai": True, "claude": True, "demo": True}
    import config
    ollama_ok = False
    try:
        import httpx
        httpx.get(config.OLLAMA_HOST, timeout=0.5)
        ollama_ok = True
    except Exception:
        ollama_ok = False
    return {
        "ollama": ollama_ok,
        "openai": bool(config.OPENAI_API_KEY),
        "claude": bool(config.ANTHROPIC_API_KEY),
        "demo": False,
    }


# ── Discuss & Draft ───────────────────────────────────────────────────────────

class DiscussBody(BaseModel):
    model_config = ConfigDict(protected_namespaces=())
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
        rag_context = ""
        search_query = f"{body.email_subject} {body.email_sender} {body.email_body[:200]}"
        past_emails = email_history.search_history(search_query, max_results=3)
        if past_emails:
            rag_context = email_history.format_context_for_ai(past_emails)

        # Get active persona system prompt
        current_settings = settings.load()
        persona_id = current_settings.get("ai_persona", "default")
        persona = personas.get_persona(persona_id)
        system_prompt = persona["system_prompt"] if persona else None

        messages = ai_router.build_discuss_messages(
            email_subject=body.email_subject,
            email_sender=body.email_sender,
            email_body=body.email_body,
            history=body.history,
            user_message=body.message,
            rag_context=rag_context,
            system_prompt_override=system_prompt,
        )
        reply = ai_router.chat(messages, model_backend=body.model, model=body.model_name)
        new_history = body.history + [
            {"role": "user", "content": body.message},
            {"role": "assistant", "content": reply},
        ]
        return {"reply": reply, "history": new_history}
    except Exception as e:
        raise _http_error(e)


class DraftBody(BaseModel):
    body: str
    to: str
    subject: str
    thread_id: str
    in_reply_to: str = ""


@app.post("/messages/{message_id}/draft")
def draft(message_id: str, body: DraftBody,
          claim_token: str = Header(default="", alias="X-Queue-Claim")):
    _require_current_claim(message_id, claim_token)
    try:
        result = gmail_client.create_draft(
            thread_id=body.thread_id,
            to=body.to,
            subject=body.subject,
            body=body.body,
            in_reply_to=body.in_reply_to,
        )
        _save_action(message_id, "draft", draft_body=body.body)
        queue_reservations.restore_after_action(message_id, claim_token)
        return result
    except Exception as e:
        _restore_claim_after_failure(message_id, claim_token)
        if isinstance(e, HTTPException):
            raise
        raise _http_error(e)


# ── Snooze ────────────────────────────────────────────────────────────────────

class SnoozeBody(BaseModel):
    hours: int = 3


@app.post("/messages/{message_id}/snooze")
def snooze_message(message_id: str, body: SnoozeBody,
                   claim_token: str = Header(default="", alias="X-Queue-Claim")):
    _require_current_claim(message_id, claim_token)
    try:
        email = _get_email(message_id) or {}
        entry = snooze.snooze_email(
            message_id, body.hours,
            subject=email.get("subject", ""), sender=email.get("sender", ""),
        )
        _save_action(message_id, f"snooze:{body.hours}h")
        _finish_claimed_action(message_id, claim_token)
        return {"ok": True, "wake_at": entry["wake_at"]}
    except Exception as e:
        _restore_claim_after_failure(message_id, claim_token)
        if isinstance(e, HTTPException):
            raise
        raise _http_error(e)


@app.get("/snooze/list")
def list_snoozed():
    return snooze.list_snoozed()


@app.post("/snooze/{message_id}/wake")
def wake_snoozed(message_id: str):
    """Cancel a snooze now so the email re-enters the queue immediately."""
    snooze.cancel_snooze(message_id)
    queue_reservations.release_snoozed(message_id)
    action_log.record("action", "wake-snoozed", _get_email(message_id))
    return {"ok": True}


# ── Smart Replies ─────────────────────────────────────────────────────────────

@app.get("/messages/{message_id}/smart-replies")
def get_smart_replies(message_id: str):
    if not settings.is_feature_enabled("smart_replies"):
        return {"replies": []}
    email_data = _get_email(message_id)
    if not email_data:
        return {"replies": []}
    suggestions = smart_replies.suggest_replies(
        subject=email_data.get("subject", ""),
        body=email_data.get("body", email_data.get("snippet", "")),
        sender=email_data.get("sender", ""),
    )
    return {"replies": suggestions}


# ── Settings ──────────────────────────────────────────────────────────────────

@app.get("/settings")
def get_settings():
    s = settings.load()
    s["persona_list"] = personas.list_personas()
    s["demo_mode"] = DEMO_MODE
    return s


@app.post("/demo/reset")
def reset_demo():
    """Clear demo-seeded history and the in-session triage state, so the sample
    inbox and dashboards return to their first-run look."""
    if not DEMO_MODE:
        raise HTTPException(status_code=400, detail="Not running in demo mode")
    demo_data.reset()
    session_state.reset()
    queue_reservations.reset()
    gmail_client.reset_queue_cache()
    return {"ok": True}


class SettingsBody(BaseModel):
    features: Optional[dict] = None
    theme: Optional[str] = None
    ai_persona: Optional[str] = None
    default_model: Optional[str] = None
    queue_include_read: Optional[bool] = None


@app.put("/settings")
def update_settings(body: SettingsBody):
    current = settings.load()
    if body.features is not None:
        current["features"] = {**current.get("features", {}), **body.features}
    if body.theme is not None:
        current["theme"] = body.theme
    if body.ai_persona is not None:
        current["ai_persona"] = body.ai_persona
    if body.queue_include_read is not None:
        current["queue_include_read"] = body.queue_include_read
    if body.default_model is not None:
        current["default_model"] = body.default_model
    settings.save(current)
    return current


# ── Analytics ─────────────────────────────────────────────────────────────────

@app.get("/analytics")
def get_analytics():
    if not settings.is_feature_enabled("analytics"):
        return {"enabled": False}
    data = analytics.get_full_analytics()
    data["audit"] = action_log.get_stats(include_demo=DEMO_MODE)
    data["enabled"] = True
    if settings.is_feature_enabled("streaks"):
        data["streak"] = streaks.get_streak_info()
    return data


# ── Sender Reputation ────────────────────────────────────────────────────────

@app.get("/reputation/{sender_email}")
def get_reputation(sender_email: str):
    if not settings.is_feature_enabled("sender_reputation"):
        return {"enabled": False}
    return sender_reputation.get_sender_score(sender_email)


@app.get("/reputation")
def all_reputations():
    if not settings.is_feature_enabled("sender_reputation"):
        return {"enabled": False, "senders": []}
    return {"enabled": True, "senders": sender_reputation.get_all_reputations()}


# ── Rules Engine ──────────────────────────────────────────────────────────────

@app.get("/rules")
def get_rules():
    return rules_engine.get_rules()


class RuleBody(BaseModel):
    field: Literal["sender", "subject", "body"] = "sender"
    match: Literal["contains", "equals", "domain"] = "contains"
    value: str
    action: str = "archive"
    enabled: bool = True


@app.post("/rules")
def create_rule(body: RuleBody):
    return rules_engine.add_rule(body.model_dump())


@app.put("/rules/{rule_id}")
def update_rule(rule_id: int, body: RuleBody):
    result = rules_engine.update_rule(rule_id, body.model_dump())
    if result is None:
        raise HTTPException(status_code=404, detail="Rule not found")
    return result


@app.delete("/rules/{rule_id}")
def delete_rule(rule_id: int):
    if not rules_engine.delete_rule(rule_id):
        raise HTTPException(status_code=404, detail="Rule not found")
    return {"ok": True}


# ── Personas ──────────────────────────────────────────────────────────────────

@app.get("/personas")
def list_all_personas():
    return personas.list_personas()


@app.get("/personas/{persona_id}")
def get_persona(persona_id: str):
    p = personas.get_persona(persona_id)
    if p is None:
        raise HTTPException(status_code=404, detail="Persona not found")
    return p


class PersonaBody(BaseModel):
    name: str
    description: str = ""
    system_prompt: str


@app.post("/personas")
def create_persona(body: PersonaBody):
    return personas.create_persona(body.name, body.description, body.system_prompt)


@app.put("/personas/{persona_id}")
def update_persona(persona_id: str, body: PersonaBody):
    result = personas.update_persona(persona_id, body.model_dump())
    if result is None:
        raise HTTPException(status_code=400, detail="Cannot modify built-in persona")
    return result


@app.delete("/personas/{persona_id}")
def delete_persona(persona_id: str):
    if not personas.delete_persona(persona_id):
        raise HTTPException(status_code=400, detail="Cannot delete built-in persona")
    return {"ok": True}


# ── History & Stats ───────────────────────────────────────────────────────────

@app.get("/history/stats")
def history_stats():
    stats = email_history.get_history_stats()
    stats["audit"] = action_log.get_stats(include_demo=DEMO_MODE)
    # Fold in the streak so it survives even when analytics is disabled, and the
    # header doesn't need a second /analytics request just for the streak number.
    if settings.is_feature_enabled("streaks"):
        stats["streak"] = streaks.get_streak_info()
    return stats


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
