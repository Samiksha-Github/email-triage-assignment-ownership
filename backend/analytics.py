"""
Triage analytics engine.

Computes stats from email history: actions over time, busiest senders,
action distribution, daily volumes. All data comes from the existing
email_history JSONL file — no separate storage needed.
"""

import json
from collections import Counter
from datetime import datetime, timedelta
from pathlib import Path
from config import DEMO_MODE

DATA_DIR = Path(__file__).parent.parent / "data"
HISTORY_FILE = DATA_DIR / "email_history.jsonl"


def _load_records() -> list[dict]:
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
    return records


def _extract_sender_name(sender: str) -> str:
    """Extract display name or email from 'Name <email>' format."""
    if "<" in sender:
        return sender.split("<")[0].strip().strip('"') or sender.split("<")[1].rstrip(">")
    return sender


def get_full_analytics() -> dict:
    records = _load_records()
    if not records:
        return {
            "total": 0,
            "actions": {},
            "daily_volumes": [],
            "top_senders": [],
            "avg_per_day": 0,
            "streak": {"current": 0, "best": 0},
            "hourly_distribution": [0] * 24,
        }

    # Action distribution
    actions = Counter()
    for r in records:
        act = r.get("action", "unknown")
        # Normalize action names
        if act.startswith("label:"):
            act = "label"
        elif act.startswith("snooze:"):
            act = "snooze"
        actions[act] += 1

    # Daily volumes (last 30 days)
    now = datetime.now()
    day_counts = Counter()
    for r in records:
        try:
            ts = datetime.fromisoformat(r["saved_at"])
            day_key = ts.strftime("%Y-%m-%d")
            day_counts[day_key] += 1
        except (KeyError, ValueError):
            continue

    daily_volumes = []
    for i in range(29, -1, -1):
        day = (now - timedelta(days=i)).strftime("%Y-%m-%d")
        daily_volumes.append({"date": day, "count": day_counts.get(day, 0)})

    # Top senders
    sender_counts = Counter()
    for r in records:
        sender = _extract_sender_name(r.get("sender", "Unknown"))
        if sender:
            sender_counts[sender] += 1
    top_senders = [
        {"name": name, "count": count}
        for name, count in sender_counts.most_common(10)
    ]

    # Average per day (only counting days with activity)
    active_days = len([d for d in day_counts.values() if d > 0])
    avg_per_day = round(len(records) / max(active_days, 1), 1)

    # Hourly distribution
    hourly = [0] * 24
    for r in records:
        try:
            ts = datetime.fromisoformat(r["saved_at"])
            hourly[ts.hour] += 1
        except (KeyError, ValueError):
            continue

    return {
        "total": len(records),
        "actions": dict(actions),
        "daily_volumes": daily_volumes,
        "top_senders": top_senders,
        "avg_per_day": avg_per_day,
        "hourly_distribution": hourly,
    }
