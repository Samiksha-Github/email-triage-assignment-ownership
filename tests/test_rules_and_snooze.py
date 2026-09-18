import json
from datetime import datetime, timedelta

import rules_engine
import snooze


def test_sender_domain_rule_matches_subdomains_but_not_lookalikes():
    rules_engine.add_rule({"field": "sender", "match": "domain", "value": "example.com", "action": "archive"})

    assert rules_engine.evaluate({"sender": "News <hi@mail.example.com>"})["action"] == "archive"
    assert rules_engine.evaluate({"sender": "Scam <hi@notexample.com>"}) is None


def test_disabled_rules_are_ignored():
    rule = rules_engine.add_rule({"field": "subject", "match": "contains", "value": "invoice", "action": "archive"})
    rules_engine.update_rule(rule["id"], {"enabled": False})

    assert rules_engine.evaluate({"subject": "Your invoice"}) is None


def test_snoozed_message_is_hidden_until_due_then_released():
    snooze.snooze_email("m1", hours=3)
    assert "m1" in snooze.get_snoozed_ids()

    entries = json.loads(snooze.SNOOZE_FILE.read_text(encoding="utf-8"))
    entries[0]["wake_at"] = (datetime.now() - timedelta(minutes=1)).isoformat()
    snooze.SNOOZE_FILE.write_text(json.dumps(entries), encoding="utf-8")

    assert "m1" not in snooze.get_snoozed_ids()
    assert [e["message_id"] for e in snooze.get_due_snoozes()] == ["m1"]
    assert snooze.list_snoozed() == []


def test_cancelling_a_snooze_brings_the_message_back_immediately():
    snooze.snooze_email("m1", hours=24)

    assert snooze.cancel_snooze("m1") is True
    assert "m1" not in snooze.get_snoozed_ids()
