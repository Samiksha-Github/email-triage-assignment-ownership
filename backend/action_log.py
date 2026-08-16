"""Append-only, local audit log for every user-visible app action."""

import json
from collections import Counter
from datetime import datetime
from pathlib import Path
from typing import Optional


DATA_DIR = Path(__file__).parent.parent / "data"
LOG_FILE = DATA_DIR / "action_log.jsonl"
HISTORY_FILE = DATA_DIR / "email_history.jsonl"


def _ensure_migrated() -> None:
    """Seed the audit log once from existing history so old totals are preserved."""
    DATA_DIR.mkdir(exist_ok=True)
    if LOG_FILE.exists() and LOG_FILE.stat().st_size > 0:
        return
    if not HISTORY_FILE.exists():
        LOG_FILE.touch()
        return
    with open(HISTORY_FILE, "r", encoding="utf-8") as source, open(LOG_FILE, "a", encoding="utf-8") as target:
        for line in source:
            try:
                old = json.loads(line)
            except json.JSONDecodeError:
                continue
            target.write(json.dumps({
                "event": "action",
                "action": old.get("action", "unknown"),
                "message_id": old.get("id", ""),
                "subject": old.get("subject", ""),
                "source": "demo_seed" if old.get("__demo_seed__") else "history_migration",
                "occurred_at": old.get("saved_at") or datetime.now().isoformat(),
            }, ensure_ascii=False) + "\n")


def record(event: str, action: str, email: Optional[dict] = None,
           source: str = "manual", details: Optional[dict] = None) -> None:
    _ensure_migrated()
    email = email or {}
    entry = {
        "event": event,
        "action": action,
        "message_id": email.get("id", ""),
        "subject": email.get("subject", ""),
        "sender": email.get("sender", ""),
        "source": source,
        "details": details or {},
        "occurred_at": datetime.now().isoformat(),
    }
    with open(LOG_FILE, "a", encoding="utf-8") as f:
        f.write(json.dumps(entry, ensure_ascii=False) + "\n")


def get_stats(include_demo: bool = False) -> dict:
    _ensure_migrated()
    if not LOG_FILE.exists():
        return {"total_events": 0, "total_actions": 0, "events": {}, "actions": {}}
    events, actions = Counter(), Counter()
    total = 0
    with open(LOG_FILE, "r", encoding="utf-8") as f:
        for line in f:
            try:
                row = json.loads(line)
            except json.JSONDecodeError:
                continue
            if row.get("source") == "demo_seed" and not include_demo:
                continue
            total += 1
            events[row.get("event", "unknown")] += 1
            if row.get("event") == "action":
                action = row.get("action", "unknown")
                if action.startswith("label:"):
                    action = "label"
                elif action.startswith("snooze:"):
                    action = "snooze"
                actions[action] += 1
    return {
        "total_events": total,
        "total_actions": sum(actions.values()),
        "events": dict(events),
        "actions": dict(actions),
        "path": str(LOG_FILE),
    }


# Establish the migration boundary at app import, before any new history row can
# be written. This prevents the first post-upgrade action from being imported and
# then appended a second time.
_ensure_migrated()
