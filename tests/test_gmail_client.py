import gmail_client


class _Request:
    def __init__(self, value):
        self.value = value

    def execute(self, **kwargs):
        return self.value


class _Messages:
    def __init__(self, calls):
        self.calls = calls

    def list(self, **kwargs):
        self.calls.append(("list", kwargs))
        return _Request({"messages": [{"id": "m1"}], "resultSizeEstimate": 1})

    def get(self, **kwargs):
        self.calls.append(("get", kwargs))
        return _Request({
            "id": "m1",
            "threadId": "t1",
            "labelIds": ["INBOX", "UNREAD"],
            "payload": {"headers": []},
            "snippet": "Example",
        })

    def modify(self, **kwargs):
        self.calls.append(("modify", kwargs))
        return _Request({})


class _Users:
    def __init__(self, calls):
        self.calls = calls

    def messages(self):
        return _Messages(self.calls)


class _Service:
    def __init__(self, calls):
        self.calls = calls

    def users(self):
        return _Users(self.calls)


def _live_fake(monkeypatch):
    calls = []
    monkeypatch.setattr(gmail_client, "DEMO_MODE", False)
    monkeypatch.setattr(gmail_client, "_service", lambda: _Service(calls))
    monkeypatch.setattr(gmail_client, "_http", lambda: None)
    gmail_client.reset_queue_cache()
    return calls


def test_queue_queries_switch_between_unread_and_all_inbox(monkeypatch):
    calls = _live_fake(monkeypatch)

    gmail_client.get_next_unread(set(), include_read=False)
    assert calls[0][1]["q"] == "is:unread category:primary"

    calls.clear()
    gmail_client.get_next_unread(set(), include_read=True)
    assert calls[0][1]["q"] == "in:inbox"


def test_filing_labels_marks_read_and_archives_atomically(monkeypatch):
    calls = _live_fake(monkeypatch)

    gmail_client.apply_label_and_archive("m1", "Label_Money")

    assert calls[-1][1]["body"] == {
        "addLabelIds": ["Label_Money"],
        "removeLabelIds": ["INBOX", "UNREAD"],
    }


def test_shift_filing_labels_archives_without_changing_unread_state(monkeypatch):
    calls = _live_fake(monkeypatch)

    gmail_client.apply_label_and_archive(
        "m1", "Label_NeedAction", mark_as_read=False
    )

    assert calls[-1][1]["body"] == {
        "addLabelIds": ["Label_NeedAction"],
        "removeLabelIds": ["INBOX"],
    }


def test_shift_label_only_does_not_change_unread_state(monkeypatch):
    calls = _live_fake(monkeypatch)

    gmail_client.apply_label("m1", "Label_NeedAction", mark_as_read=False)

    assert calls[-1][1]["body"] == {
        "addLabelIds": ["Label_NeedAction"],
    }


def test_undo_filing_preserves_original_read_state(monkeypatch):
    calls = _live_fake(monkeypatch)

    gmail_client.undo_label_and_archive("m1", "Label_Money", restore_unread=False)
    assert calls[-1][1]["body"] == {
        "addLabelIds": ["INBOX"],
        "removeLabelIds": ["Label_Money"],
    }

    gmail_client.undo_label_and_archive("m1", "Label_Money", restore_unread=True)
    assert calls[-1][1]["body"] == {
        "addLabelIds": ["INBOX", "UNREAD"],
        "removeLabelIds": ["Label_Money"],
    }
