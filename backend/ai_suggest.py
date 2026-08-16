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
import label_guide

ALLOWED_ACTIONS = {"archive", "mark-read", "skip", "snooze", "label", "reply"}

_SYSTEM_PROMPT = """\
You are an email triage assistant. Given an email and the user's past behaviour,
recommend exactly ONE action. Prefer filing into a specific Gmail label whenever a
label is a reasonable fit; applying a label also archives the message from the inbox.
Available actions:
- label: file under exactly one supplied Gmail label and remove from inbox
- archive: remove from inbox only when no supplied label is useful
- mark-read: acknowledge, no reply needed
- skip: unclear, leave the decision for later
- snooze: not now, deal with it later
- reply: needs a written response

The label guide below is user-authored and authoritative. Weigh prior label choices
and sender behaviour heavily, but never invent a label or label id. Respond with ONLY
a JSON object, no prose. For label actions include label_id and label_name:
{"action":"label","label_id":"<exact id>","label_name":"<exact name>","reason":"<max 12 words>"}
For other actions:
{"action":"<allowed action>","reason":"<max 12 words>"}"""


def _context(email: dict, labels: list[dict] | None = None) -> str:
    parts = [
        "--- Email to triage ---",
        f"From: {email.get('sender', '')}",
        f"Subject: {email.get('subject', '')}",
        f"\n{(email.get('body') or email.get('snippet') or '')[:1500]}",
        "--- End email ---",
    ]

    if labels:
        parts.append("\n--- Gmail labels and user guide ---\n" + label_guide.format_for_prompt(labels))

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


def suggest_action(email: dict, model_backend: str = "openai", model: str = None,
                   labels: list[dict] | None = None) -> dict | None:
    """Return a validated action (and concrete label when applicable)."""
    messages = [
        {"role": "system", "content": _SYSTEM_PROMPT},
        {"role": "user", "content": _context(email, labels)},
    ]
    reply = ai_router.chat(messages, model_backend=model_backend, model=model)
    return _parse(reply, labels)


def _parse(reply: str, labels: list[dict] | None = None) -> dict | None:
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
    result = {"action": action, "reason": str(data.get("reason", "")).strip()[:120]}
    if action == "label":
        supplied = [l for l in (labels or []) if l.get("id") not in {"INBOX", "SENT", "TRASH", "SPAM"}]
        requested_id = str(data.get("label_id", "")).strip()
        requested_name = str(data.get("label_name", "")).strip().casefold()
        label = next((l for l in supplied if l.get("id") == requested_id), None)
        if label is None and requested_name:
            label = next((l for l in supplied if str(l.get("name", "")).casefold() == requested_name), None)
        if label is None:
            return None
        result.update({"label_id": label["id"], "label_name": label["name"]})
    return result


if __name__ == "__main__":
    # ponytail: offline self-check for the parser, the only non-trivial logic here.
    assert _parse('{"action": "archive", "reason": "newsletter"}') == {
        "action": "archive", "reason": "newsletter"}
    assert _parse('noise before {"action":"reply","reason":"needs answer"} after')["action"] == "reply"
    assert _parse('{"action": "delete"}') is None  # not allowed
    assert _parse("not json") is None
    assert _parse('{"action":"SKIP","reason":""}')["action"] == "skip"
    assert _parse('{"action":"label","label_id":"x","label_name":"Money"}',
                  [{"id": "x", "name": "Money"}])["label_id"] == "x"
    assert _parse('{"action":"label","label_id":"made-up"}',
                  [{"id": "x", "name": "Money"}]) is None
    print("ai_suggest parser OK")
