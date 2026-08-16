import json

import demo_data


def test_demo_classifier_ignores_label_guide_vocabulary():
    prompt = """--- Email to triage ---
From: newsletter@example.com
Subject: Weekly newsletter
Unsubscribe here.
--- End email ---
--- Gmail labels and user guide ---
Money means invoices, payments, and receipts.
"""

    result = json.loads(demo_data._demo_suggest(prompt))

    assert result["action"] == "archive"
