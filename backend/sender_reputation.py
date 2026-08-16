"""
Sender reputation scoring.

Tracks how you typically handle emails from each sender and provides
action suggestions based on past behavior.
"""

import json
import re
from collections import Counter
from pathlib import Path
from config import DEMO_MODE

DATA_DIR = Path(__file__).parent.parent / "data"
HISTORY_FILE = DATA_DIR / "email_history.jsonl"


def _extract_email(sender: str) -> str:
    """Extract email address from 'Name <email>' format."""
    match = re.search(r'<(.+?)>', sender)
    return match.group(1).lower() if match else sender.lower().strip()


def _extract_domain(sender: str) -> str:
    """Extract domain from sender."""
    email = _extract_email(sender)
    return email.split("@")[-1] if "@" in email else email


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


def get_sender_score(sender: str) -> dict:
    """Get reputation data for a specific sender."""
    records = _load_records()
    email = _extract_email(sender)
    domain = _extract_domain(sender)

    # Match by exact email or domain
    sender_actions = Counter()
    domain_actions = Counter()

    for r in records:
        r_email = _extract_email(r.get("sender", ""))
        r_domain = _extract_domain(r.get("sender", ""))
        action = r.get("action", "unknown")
        # Normalize
        if action.startswith("label:"):
            action = "label"
        elif action.startswith("snooze:"):
            action = "snooze"

        if r_email == email:
            sender_actions[action] += 1
        elif r_domain == domain:
            domain_actions[action] += 1

    total_sender = sum(sender_actions.values())
    total_domain = sum(domain_actions.values())

    # Determine suggested action
    suggestion = None
    confidence = 0

    if total_sender >= 3:
        most_common = sender_actions.most_common(1)[0]
        confidence = most_common[1] / total_sender
        if confidence >= 0.7:
            suggestion = most_common[0]
    elif total_domain >= 5:
        most_common = domain_actions.most_common(1)[0]
        confidence = most_common[1] / total_domain * 0.6  # lower weight for domain
        if confidence >= 0.5:
            suggestion = most_common[0]

    return {
        "email": email,
        "domain": domain,
        "total_from_sender": total_sender,
        "total_from_domain": total_domain,
        "sender_actions": dict(sender_actions),
        "domain_actions": dict(domain_actions),
        "suggested_action": suggestion,
        "confidence": round(confidence, 2),
    }


def get_all_reputations() -> list[dict]:
    """Get reputation summary for all known senders."""
    records = _load_records()
    senders = {}

    for r in records:
        email = _extract_email(r.get("sender", ""))
        if not email:
            continue
        if email not in senders:
            senders[email] = {
                "email": email,
                "name": r.get("sender", "").split("<")[0].strip().strip('"') or email,
                "actions": Counter(),
                "last_seen": r.get("saved_at", ""),
            }
        action = r.get("action", "unknown")
        if action.startswith("label:"):
            action = "label"
        elif action.startswith("snooze:"):
            action = "snooze"
        senders[email]["actions"][action] += 1
        senders[email]["last_seen"] = r.get("saved_at", senders[email]["last_seen"])

    result = []
    for email, data in senders.items():
        total = sum(data["actions"].values())
        most_common = data["actions"].most_common(1)
        result.append({
            "email": email,
            "name": data["name"],
            "total": total,
            "primary_action": most_common[0][0] if most_common else None,
            "actions": dict(data["actions"]),
            "last_seen": data["last_seen"],
        })

    result.sort(key=lambda x: x["total"], reverse=True)
    return result[:50]
