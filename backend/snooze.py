"""
Email snooze manager.

Allows deferring emails to reappear after a set time.
Stores snooze data in a local JSON file that persists across restarts.
"""

import json
from datetime import datetime, timedelta
from pathlib import Path

import atomicio

DATA_DIR = Path(__file__).parent.parent / "data"
SNOOZE_FILE = DATA_DIR / "snoozed.json"


def _ensure_data_dir():
    DATA_DIR.mkdir(exist_ok=True)


def _load() -> list[dict]:
    if not SNOOZE_FILE.exists():
        return []
    with open(SNOOZE_FILE, "r", encoding="utf-8") as f:
        return json.load(f)


def _save(entries: list[dict]):
    atomicio.write_json(SNOOZE_FILE, entries)


def snooze_email(message_id: str, hours: int, subject: str = "", sender: str = "") -> dict:
    """Snooze an email for a given number of hours."""
    entries = _load()
    wake_at = (datetime.now() + timedelta(hours=hours)).isoformat()
    # Remove existing snooze for this message if any
    entries = [e for e in entries if e["message_id"] != message_id]
    entry = {
        "message_id": message_id,
        "wake_at": wake_at,
        "snoozed_at": datetime.now().isoformat(),
        "subject": subject,  # kept so the snoozed-view list is readable
        "sender": sender,
    }
    entries.append(entry)
    _save(entries)
    return entry


def get_snoozed_ids() -> set[str]:
    """Return message IDs that are currently snoozed (not yet due)."""
    entries = _load()
    now = datetime.now()
    still_snoozed = set()
    for e in entries:
        wake = datetime.fromisoformat(e["wake_at"])
        if wake > now:
            still_snoozed.add(e["message_id"])
    return still_snoozed


def get_due_snoozes() -> list[dict]:
    """Return snoozes that have expired and should reappear."""
    entries = _load()
    now = datetime.now()
    due = []
    remaining = []
    for e in entries:
        wake = datetime.fromisoformat(e["wake_at"])
        if wake <= now:
            due.append(e)
        else:
            remaining.append(e)
    # Clean up expired entries
    if due:
        _save(remaining)
    return due


def cancel_snooze(message_id: str) -> bool:
    """Cancel a pending snooze."""
    entries = _load()
    new_entries = [e for e in entries if e["message_id"] != message_id]
    if len(new_entries) < len(entries):
        _save(new_entries)
        return True
    return False


def clear_all() -> None:
    """Remove every snooze entry (used by demo reset)."""
    SNOOZE_FILE.unlink(missing_ok=True)


def list_snoozed() -> list[dict]:
    """List all currently snoozed emails."""
    entries = _load()
    now = datetime.now()
    return [e for e in entries if datetime.fromisoformat(e["wake_at"]) > now]
