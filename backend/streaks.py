"""
Triage streaks and session stats.

Tracks daily streaks of inbox activity and session-level counters.
"""

import json
from datetime import datetime, timedelta
from pathlib import Path

import atomicio

DATA_DIR = Path(__file__).parent.parent / "data"
STREAKS_FILE = DATA_DIR / "streaks.json"


def _ensure_data_dir():
    DATA_DIR.mkdir(exist_ok=True)


def _load() -> dict:
    if not STREAKS_FILE.exists():
        return {"days": [], "best_streak": 0}
    try:
        with open(STREAKS_FILE, "r", encoding="utf-8") as f:
            return json.load(f)
    except (json.JSONDecodeError, IOError):
        return {"days": [], "best_streak": 0}


def _save(data: dict):
    atomicio.write_json(STREAKS_FILE, data)


def record_activity() -> dict:
    """Record that the user triaged at least one email today."""
    data = _load()
    today = datetime.now().strftime("%Y-%m-%d")

    changed = False
    if today not in data["days"]:
        data["days"].append(today)
        # Keep only last 365 days
        cutoff = (datetime.now() - timedelta(days=365)).strftime("%Y-%m-%d")
        data["days"] = [d for d in data["days"] if d >= cutoff]
        data["days"].sort()
        changed = True

    # Compute current streak
    current = _compute_current_streak(data["days"])
    if current > data.get("best_streak", 0):
        data["best_streak"] = current
        changed = True

    # Every triage action calls this; skip the disk write when today is already
    # recorded and the best streak hasn't moved.
    if changed:
        _save(data)
    return get_streak_info()


def _compute_current_streak(days: list[str]) -> int:
    if not days:
        return 0

    today = datetime.now().strftime("%Y-%m-%d")
    yesterday = (datetime.now() - timedelta(days=1)).strftime("%Y-%m-%d")

    # Streak must include today or yesterday
    if days[-1] != today and days[-1] != yesterday:
        return 0

    streak = 1
    for i in range(len(days) - 1, 0, -1):
        current = datetime.strptime(days[i], "%Y-%m-%d")
        prev = datetime.strptime(days[i - 1], "%Y-%m-%d")
        if (current - prev).days == 1:
            streak += 1
        else:
            break

    return streak


def clear_all() -> None:
    """Wipe streak history (used by demo reset)."""
    STREAKS_FILE.unlink(missing_ok=True)


def get_streak_info() -> dict:
    data = _load()
    current = _compute_current_streak(data["days"])
    today = datetime.now().strftime("%Y-%m-%d")

    return {
        "current_streak": current,
        "best_streak": data.get("best_streak", 0),
        "active_today": today in data.get("days", []),
        "total_active_days": len(data.get("days", [])),
    }
