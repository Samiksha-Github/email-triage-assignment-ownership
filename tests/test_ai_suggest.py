import ai_suggest


LABELS = [
    {"id": "Label_Action", "name": "1 - Need action RN"},
    {"id": "Label_Money", "name": "5 - Money and bills"},
]


def test_parses_and_validates_concrete_label_by_id():
    result = ai_suggest._parse(
        '{"action":"label","label_id":"Label_Money","reason":"A receipt"}',
        LABELS,
    )

    assert result == {
        "action": "label",
        "label_id": "Label_Money",
        "label_name": "5 - Money and bills",
        "reason": "A receipt",
    }


def test_rejects_invented_label():
    result = ai_suggest._parse(
        '{"action":"label","label_id":"made-up","reason":"Guess"}', LABELS
    )

    assert result is None


def test_accepts_non_label_action_without_label_fields():
    assert ai_suggest._parse('{"action":"archive","reason":"Low value"}', LABELS) == {
        "action": "archive",
        "reason": "Low value",
    }
