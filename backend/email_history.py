"""
Local email history store for RAG-style context retrieval.

Stores processed emails as JSON lines in a local file. Supports
full-text search to pull relevant past emails into AI conversations,
giving the assistant memory of how you've handled similar emails before.
"""

import json
import os
import re
from datetime import datetime
from pathlib import Path

import atomicio
from config import DEMO_MODE

DATA_DIR = Path(__file__).parent.parent / "data"
HISTORY_FILE = DATA_DIR / "email_history.jsonl"
MAX_SEARCH_RESULTS = 5


def _ensure_data_dir():
    DATA_DIR.mkdir(exist_ok=True)


def save_email(email: dict, action: str, draft_body: str = None,
               details: dict = None) -> None:
    """Save an email interaction to history."""
    _ensure_data_dir()
    record = {
        "id": email.get("id", ""),
        "thread_id": email.get("thread_id", ""),
        "subject": email.get("subject", ""),
        "sender": email.get("sender", ""),
        "date": email.get("date", ""),
        "body": email.get("body", email.get("snippet", "")),
        "action": action,
        "draft_body": draft_body,
        "details": details or {},
        "saved_at": datetime.now().isoformat(),
    }
    with open(HISTORY_FILE, "a", encoding="utf-8") as f:
        f.write(json.dumps(record, ensure_ascii=False) + "\n")


def remove_last_action(message_id: str) -> bool:
    """Drop the most recent history record for a message (used by undo).

    Keeps reputation/analytics accurate when an action is reversed.
    """
    if not HISTORY_FILE.exists():
        return False
    with open(HISTORY_FILE, "r", encoding="utf-8") as f:
        lines = [l for l in f if l.strip()]
    for i in range(len(lines) - 1, -1, -1):
        try:
            if json.loads(lines[i]).get("id") == message_id:
                del lines[i]
                atomicio.write_text(HISTORY_FILE, "".join(lines))
                return True
        except json.JSONDecodeError:
            continue
    return False


def search_history(query: str, max_results: int = MAX_SEARCH_RESULTS) -> list[dict]:
    """Search email history using keyword matching.

    Returns the most relevant past emails based on word overlap
    with the query. Simple but effective for local-first use.
    """
    if not HISTORY_FILE.exists():
        return []

    query_words = set(_tokenize(query.lower()))
    if not query_words:
        return []

    scored = []
    with open(HISTORY_FILE, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                record = json.loads(line)
            except json.JSONDecodeError:
                continue
            if record.get("__demo_seed__") and not DEMO_MODE:
                continue

            # Build searchable text from all fields
            text = " ".join([
                record.get("subject", ""),
                record.get("sender", ""),
                record.get("body", ""),
                record.get("draft_body", "") or "",
                record.get("action", ""),
                json.dumps(record.get("details", {}), ensure_ascii=False),
            ]).lower()
            text_words = set(_tokenize(text))

            overlap = len(query_words & text_words)
            if overlap > 0:
                score = overlap / len(query_words)
                scored.append((score, record))

    scored.sort(key=lambda x: x[0], reverse=True)
    return [r for _, r in scored[:max_results]]


def get_history_stats() -> dict:
    """Return stats about the email history."""
    if not HISTORY_FILE.exists():
        return {"total": 0, "actions": {}}

    total = 0
    actions = {}
    with open(HISTORY_FILE, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                record = json.loads(line)
                if record.get("__demo_seed__") and not DEMO_MODE:
                    continue
                total += 1
                act = record.get("action", "unknown")
                actions[act] = actions.get(act, 0) + 1
            except json.JSONDecodeError:
                continue

    return {"total": total, "actions": actions}


def get_recent_emails(n: int = 10) -> list[dict]:
    """Return the N most recent email records."""
    if not HISTORY_FILE.exists():
        return []

    records = []
    with open(HISTORY_FILE, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                record = json.loads(line)
                if record.get("__demo_seed__") and not DEMO_MODE:
                    continue
                records.append(record)
            except json.JSONDecodeError:
                continue

    return records[-n:]


def format_context_for_ai(results: list[dict]) -> str:
    """Format search results as context for the AI prompt."""
    if not results:
        return ""

    lines = ["--- Past email interactions (for context) ---"]
    for r in results:
        lines.append(f"\nSubject: {r.get('subject', 'N/A')}")
        lines.append(f"From: {r.get('sender', 'N/A')}")
        action = r.get("action", "N/A")
        label_name = r.get("details", {}).get("label_name")
        if action.startswith("label:") and label_name:
            action = f"filed under {label_name} ({action})"
        lines.append(f"Action taken: {action}")
        if r.get("draft_body"):
            lines.append(f"Reply drafted: {r['draft_body'][:200]}")
        lines.append("---")

    return "\n".join(lines)


def _tokenize(text: str) -> list[str]:
    """Split text into searchable tokens."""
    return re.findall(r'[a-z0-9]+', text)
