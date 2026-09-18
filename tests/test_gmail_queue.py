"""Queue cursor, count accuracy, retries, and per-thread connections in gmail_client."""
import threading

import pytest
from googleapiclient.errors import HttpError

import gmail_client


class _Resp(dict):
    def __init__(self, status):
        super().__init__(status=str(status))
        self.status = status
        self.reason = "Not Found"


class _Request:
    def __init__(self, fn, log, kind, kwargs):
        self.fn, self.log, self.kind, self.kwargs = fn, log, kind, kwargs

    def execute(self, **exec_kwargs):
        self.log.append((self.kind, self.kwargs, exec_kwargs))
        return self.fn()


class FakeGmail:
    """Pages of message ids keyed by page token; ids in `missing` 404 on get."""

    def __init__(self, pages, estimate=None, missing=()):
        self.pages = pages
        self.estimate = estimate
        self.missing = set(missing)
        self.log = []

    def users(self):
        return self

    def messages(self):
        return self

    def drafts(self):
        return self

    def list(self, **kw):
        def run():
            if kw.get("maxResults") == 1:
                total = sum(len(p) for p in self.pages.values())
                return {"resultSizeEstimate": total if self.estimate is None else self.estimate}
            token = kw.get("pageToken") or ""
            out = {"messages": [{"id": i} for i in self.pages.get(token, [])]}
            following = str(int(token or 0) + 1)
            if following in self.pages:
                out["nextPageToken"] = following
            return out
        return _Request(run, self.log, "list", kw)

    def get(self, **kw):
        def run():
            if kw["id"] in self.missing:
                raise HttpError(_Resp(404), b"gone")
            return {"id": kw["id"], "threadId": "t", "labelIds": ["INBOX"],
                    "payload": {"headers": []}, "snippet": ""}
        return _Request(run, self.log, "get", kw)

    def modify(self, **kw):
        return _Request(lambda: {}, self.log, "modify", kw)

    def create(self, **kw):
        return _Request(lambda: {"id": "d1"}, self.log, "create", kw)

    def page_calls(self):
        return [e for e in self.log if e[0] == "list" and e[1].get("maxResults") != 1]


@pytest.fixture
def fake(monkeypatch):
    def install(**kw):
        svc = FakeGmail(**kw)
        monkeypatch.setattr(gmail_client, "DEMO_MODE", False)
        monkeypatch.setattr(gmail_client, "_service", lambda: svc)
        monkeypatch.setattr(gmail_client, "_http", lambda: None)
        gmail_client.reset_queue_cache()
        return svc
    yield install
    gmail_client.reset_queue_cache()


def test_triaging_through_the_queue_pages_gmail_only_once(fake):
    svc = fake(pages={"": ["a", "b", "c", "d"]})
    seen = set()
    for expected in ["a", "b", "c", "d"]:
        assert gmail_client.get_next_unread(set(seen))["id"] == expected
        seen.add(expected)
    assert gmail_client.get_next_unread(set(seen)) is None
    # Previously: one list call per email, and more as the session grew.
    assert len(svc.page_calls()) == 1


def test_cursor_fetches_the_next_page_only_when_the_first_is_used_up(fake):
    svc = fake(pages={"": ["a", "b"], "1": ["c"]})
    assert gmail_client.get_next_unread({"a", "b"})["id"] == "c"
    assert [e[1].get("pageToken") for e in svc.page_calls()] == [None, "1"]

    gmail_client.get_next_unread({"a"})
    assert len(svc.page_calls()) == 2  # both pages are remembered


def test_message_deleted_in_gmail_is_skipped_instead_of_failing(fake):
    fake(pages={"": ["gone", "b"]}, missing={"gone"})
    assert gmail_client.get_next_unread(set())["id"] == "b"
    assert gmail_client.get_next_unread({"b"}) is None


def test_count_is_exact_and_ignores_ids_handled_in_the_other_queue(fake):
    fake(pages={"": ["a", "b", "c"]})
    gmail_client.get_next_unread(set(), include_read=True)
    # "zzz" was handled in unread mode; it must not shrink the All-inbox count.
    assert gmail_client.unread_remaining({"a", "zzz"}, include_read=True) == 2


def test_partial_paging_subtracts_only_skips_that_belong_to_this_queue(fake):
    fake(pages={"": ["a", "b"], "1": ["c"]}, estimate=40)
    gmail_client.get_next_unread(set())
    assert gmail_client.unread_remaining({"a", "elsewhere"}) == 39


def test_label_changes_retry_on_a_dropped_connection_but_drafts_never_do(fake):
    svc = fake(pages={"": ["a"]})
    gmail_client.archive_message("a")
    gmail_client.create_draft("t", "x@example.com", "Re: hi", "body")

    retries = {kind: exec_kwargs["num_retries"] for kind, _, exec_kwargs in svc.log}
    assert retries["modify"] >= 1   # idempotent: safe to resend
    assert retries["create"] == 0   # a resend could leave a duplicate draft


def _fake_connections(monkeypatch):
    monkeypatch.setattr(gmail_client, "_service", lambda: None)
    monkeypatch.setattr(gmail_client, "_credentials", object())
    monkeypatch.setattr(gmail_client.google_auth_httplib2, "AuthorizedHttp",
                        lambda creds, http: object())
    monkeypatch.setattr(gmail_client, "_thread", threading.local())


def test_each_thread_gets_its_own_connection(monkeypatch):
    # One httplib2 connection shared across FastAPI's worker threads is what
    # produced SSL WRONG_VERSION_NUMBER / BAD_RECORD_MAC under concurrent requests.
    _fake_connections(monkeypatch)
    here = gmail_client._http()
    elsewhere = []
    worker = threading.Thread(target=lambda: elsewhere.append(gmail_client._http()))
    worker.start()
    worker.join()

    assert gmail_client._http() is here   # reused within a thread (keep-alive)
    assert elsewhere[0] is not here       # never shared across threads


def test_reauth_replaces_existing_connections(monkeypatch):
    _fake_connections(monkeypatch)
    before = gmail_client._http()
    monkeypatch.setattr(gmail_client, "_generation", gmail_client._generation + 1)
    assert gmail_client._http() is not before
