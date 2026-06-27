"""
Simple email rules engine.

Lets users define rules like:
  - from:*@newsletter.com -> archive
  - subject contains "invoice" -> label:Finance

Rules are stored in a local JSON file and evaluated against each incoming email.
"""

import json
import re
from pathlib import Path

DATA_DIR = Path(__file__).parent.parent / "data"
RULES_FILE = DATA_DIR / "rules.json"


def _ensure_data_dir():
    DATA_DIR.mkdir(exist_ok=True)


def _load_rules() -> list[dict]:
    if not RULES_FILE.exists():
        return []
    try:
        with open(RULES_FILE, "r", encoding="utf-8") as f:
            return json.load(f)
    except (json.JSONDecodeError, IOError):
        return []


def _save_rules(rules: list[dict]):
    _ensure_data_dir()
    with open(RULES_FILE, "w", encoding="utf-8") as f:
        json.dump(rules, f, indent=2, ensure_ascii=False)


def get_rules() -> list[dict]:
    return _load_rules()


def add_rule(rule: dict) -> dict:
    """Add a new rule. Expected format:
    {
        "field": "sender" | "subject" | "body",
        "match": "contains" | "equals" | "domain",
        "value": "string to match",
        "action": "archive" | "mark-read" | "skip" | "label:LabelId",
        "enabled": true
    }
    """
    rules = _load_rules()
    rule["id"] = max([r.get("id", 0) for r in rules], default=0) + 1
    rule.setdefault("enabled", True)
    rules.append(rule)
    _save_rules(rules)
    return rule


def update_rule(rule_id: int, updates: dict) -> dict | None:
    rules = _load_rules()
    for r in rules:
        if r.get("id") == rule_id:
            r.update(updates)
            _save_rules(rules)
            return r
    return None


def delete_rule(rule_id: int) -> bool:
    rules = _load_rules()
    new_rules = [r for r in rules if r.get("id") != rule_id]
    if len(new_rules) < len(rules):
        _save_rules(new_rules)
        return True
    return False


def evaluate(email: dict) -> dict | None:
    """Evaluate an email against all enabled rules.

    Returns the first matching rule's action, or None if no match.
    """
    rules = _load_rules()
    sender = email.get("sender", "").lower()
    subject = email.get("subject", "").lower()
    body = email.get("body", email.get("snippet", "")).lower()

    for rule in rules:
        if not rule.get("enabled", True):
            continue

        field = rule.get("field", "sender")
        match_type = rule.get("match", "contains")
        value = rule.get("value", "").lower()

        if not value:
            continue

        # Select the text to match against
        if field == "sender":
            text = sender
        elif field == "subject":
            text = subject
        elif field == "body":
            text = body
        else:
            continue

        # Check match
        matched = False
        if match_type == "contains":
            matched = value in text
        elif match_type == "equals":
            matched = text == value
        elif match_type == "domain":
            # Match email domain
            matched = f"@{value}" in text or text.endswith(value)

        if matched:
            return {
                "rule_id": rule["id"],
                "action": rule.get("action", "skip"),
                "rule": rule,
            }

    return None
