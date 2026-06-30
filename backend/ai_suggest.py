"""
AI-driven triage suggestion.

Sends the current email plus the user's rules, sender history, and past
interactions to the chosen model and asks for a single recommended action.
"""

import json
import re

import ai_router
import email_history
import rules_engine
import sender_reputation

ALLOWED_ACTIONS = {"archive", "mark-read", "skip", "snooze", "label", "reply"}

_SYSTEM_PROMPT = """\
You are an email triage assistant. Given an email and the user's past behaviour,
recommend exactly ONE action from this list:
- archive: no action needed, file it away (newsletters, receipts, notifications)
- mark-read: acknowledge, no reply needed
- skip: unclear, leave the decision for later
- snooze: not now, deal with it later
- label: should be categorised (the user will pick which label)
- reply: needs a written response

Weigh the user's past behaviour heavily: if they almost always archive a sender,
suggest archive. Respond with ONLY a JSON object, no prose:
{"action": "<one of the allowed actions>", "reason": "<max 12 words>"}"""


def _context(email: dict) -> str:
    parts = [
        "--- Email to triage ---",
        f"From: {email.get('sender', '')}",
        f"Subject: {email.get('subject', '')}",
        f"\n{(email.get('body') or email.get('snippet') or '')[:1500]}",
        "--- End email ---",
    ]

    rep = sender_reputation.get_sender_score(email.get("sender", ""))
    if rep.get("total_from_sender"):
        parts.append(
            f"\nPast actions on THIS sender ({rep['total_from_sender']} emails): "
            f"{rep['sender_actions']}"
        )
    elif rep.get("total_from_domain"):
        parts.append(
            f"\nPast actions on this domain ({rep['total_from_domain']} emails): "
            f"{rep['domain_actions']}"
        )

    rules = [r for r in rules_engine.get_rules() if r.get("enabled", True)]
    if rules:
        rule_lines = [
            f"- if {r['field']} {r['match']} '{r['value']}' -> {r['action']}"
            for r in rules
        ]
        parts.append("\nUser's triage rules:\n" + "\n".join(rule_lines))

    query = f"{email.get('subject', '')} {email.get('sender', '')}"
    past = email_history.search_history(query, max_results=3)
    ctx = email_history.format_context_for_ai(past)
    if ctx:
        parts.append("\n" + ctx)

    return "\n".join(parts)


def suggest_action(email: dict, model_backend: str = "openai", model: str = None) -> dict | None:
    """Return {"action", "reason"} or None if the model gave nothing usable."""
    messages = [
        {"role": "system", "content": _SYSTEM_PROMPT},
        {"role": "user", "content": _context(email)},
    ]
    reply = ai_router.chat(messages, model_backend=model_backend, model=model)
    return _parse(reply)


def _parse(reply: str) -> dict | None:
    match = re.search(r"\{.*\}", reply or "", re.DOTALL)
    if not match:
        return None
    try:
        data = json.loads(match.group(0))
    except json.JSONDecodeError:
        return None
    action = str(data.get("action", "")).strip().lower()
    if action not in ALLOWED_ACTIONS:
        return None
    return {"action": action, "reason": str(data.get("reason", "")).strip()[:120]}


if __name__ == "__main__":
    # ponytail: offline self-check for the parser, the only non-trivial logic here.
    assert _parse('{"action": "archive", "reason": "newsletter"}') == {
        "action": "archive", "reason": "newsletter"}
    assert _parse('noise before {"action":"reply","reason":"needs answer"} after')["action"] == "reply"
    assert _parse('{"action": "delete"}') is None  # not allowed
    assert _parse("not json") is None
    assert _parse('{"action":"SKIP","reason":""}')["action"] == "skip"
    print("ai_suggest parser OK")
