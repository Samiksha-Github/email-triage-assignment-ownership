"""Regression tests for duplicate queue assignment and stale browser ownership."""

from concurrent.futures import ThreadPoolExecutor
import importlib
import threading

import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def client():
    import main
    with TestClient(main.app) as test_client:
        yield test_client


def test_concurrent_tabs_receive_different_emails(client, monkeypatch):
    """Two simultaneous queue reads must not return the same email."""
    import main

    original = main.gmail_client.get_next_unread
    barrier = threading.Barrier(2)
    local = threading.local()

    def synchronized_lookup(skip_ids=None, include_read=False):
        # Synchronize only each worker's first lookup. The losing worker is
        # expected to retry after it discovers that the other tab claimed it.
        if not getattr(local, "waited", False):
            local.waited = True
            barrier.wait(timeout=5)
        return original(skip_ids=skip_ids, include_read=include_read)

    monkeypatch.setattr(main.gmail_client, "get_next_unread", synchronized_lookup)

    def get_next():
        response = client.get("/messages/next")
        assert response.status_code == 200
        return response.json()

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: get_next(), range(2)))

    assigned_ids = [item["message"]["id"] for item in results]
    assert len(set(assigned_ids)) == 2, (
        f"Both browser tabs received the same email: {assigned_ids}"
    )
    assert all(item.get("claim_token") for item in results)


def test_expired_assignment_cannot_change_email_after_reassignment(client, monkeypatch):
    """An old tab's token must not authorize an action after lease takeover."""
    import main

    # On the original code, no assignment token exists and an action from the
    # first tab is accepted even after a second tab has encountered the same ID.
    try:
        reservations = importlib.import_module("queue_reservations")
    except ModuleNotFoundError:
        first = client.get("/messages/next").json()
        second = client.get("/messages/next").json()
        assert first["message"]["id"] == second["message"]["id"]
        stale = client.post(f"/messages/{first['message']['id']}/archive")
        assert stale.status_code == 409, (
            "The original API accepts an archive with no proof that this tab "
            f"still owns the email (received HTTP {stale.status_code})."
        )
        return

    clock = [1_000_000.0]
    monkeypatch.setattr(reservations, "_now", lambda: clock[0])

    first = client.get("/messages/next").json()
    message_id = first["message"]["id"]
    old_token = first["claim_token"]
    assert old_token

    # Let the first tab's reservation expire, then request the queue from tab B.
    clock[0] += reservations.LEASE_SECONDS + 1
    second = client.get("/messages/next").json()
    assert second["message"]["id"] == message_id
    new_token = second["claim_token"]
    assert new_token and new_token != old_token

    stale = client.post(
        f"/messages/{message_id}/archive",
        headers={"X-Queue-Claim": old_token},
    )
    assert stale.status_code == 409
    current = reservations.current_claim(message_id)
    assert current["claim_token"] == new_token
    assert current["status"] == "reserved"

    accepted = client.post(
        f"/messages/{message_id}/archive",
        headers={"X-Queue-Claim": new_token},
    )
    assert accepted.status_code == 200
    assert reservations.current_claim(message_id)["status"] == "handled"
