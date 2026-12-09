"""HTTP routes against the demo inbox (no Gmail, no AI keys)."""
import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def client():
    import main
    with TestClient(main.app) as test_client:
        yield test_client


def _next(client, **params):
    r = client.get("/messages/next", params=params)
    assert r.status_code == 200
    return r.json()


def test_frontend_files_are_revalidated_so_an_update_never_mixes_old_and_new(client):
    for path in ["/", "/static/app.js", "/static/style.css"]:
        r = client.get(path)
        assert r.status_code == 200
        assert r.headers["cache-control"] == "no-cache"


def test_next_skips_every_excluded_id(client):
    first = _next(client)["message"]["id"]
    second = _next(client, exclude=first)["message"]["id"]
    third = _next(client, exclude=f"{first},{second}")["message"]["id"]

    assert len({first, second, third}) == 3


def test_single_message_route_returns_the_message_or_404(client):
    first = _next(client)["message"]["id"]

    assert client.get(f"/messages/{first}").json()["message"]["id"] == first
    assert client.get("/messages/does-not-exist").status_code == 404


def test_archive_hides_the_message_and_undo_brings_it_back(client):
    first_data = _next(client)
    first = first_data["message"]
    first_token = first_data["claim_token"]
    before = _next(client)["remaining"]

    assert client.post(
        f"/messages/{first['id']}/archive", headers={"X-Queue-Claim": first_token}
    ).json() == {"ok": True}
    after = _next(client)
    assert after["message"]["id"] != first["id"]
    assert after["remaining"] == before - 1

    undo = client.post(
        f"/messages/{first['id']}/undo",
        json={"action": "archive", "was_unread": True},
        headers={"X-Queue-Claim": first_token},
    )
    assert undo.json() == {"ok": True}
    assert _next(client)["message"]["id"] == first["id"]


def test_an_older_decision_can_be_undone_out_of_order(client):
    ids = []
    tokens = []
    for _ in range(3):
        data = _next(client)
        msg = data["message"]
        ids.append(msg["id"])
        tokens.append(data["claim_token"])
        client.post(
            f"/messages/{msg['id']}/skip", headers={"X-Queue-Claim": data["claim_token"]}
        )

    client.post(
        f"/messages/{ids[0]}/undo", json={"action": "skip"},
        headers={"X-Queue-Claim": tokens[0]},
    )

    assert _next(client)["message"]["id"] == ids[0]
    assert _next(client, exclude=ids[0])["message"]["id"] not in ids[1:]


def test_queue_mode_and_privacy_defaults_persist_in_settings(client):
    settings = client.get("/settings").json()
    assert settings["queue_include_read"] is False
    assert settings["features"]["block_remote_content"] is True

    client.put("/settings", json={"queue_include_read": True})
    assert client.get("/settings").json()["queue_include_read"] is True


def test_demo_reset_restores_the_inbox(client):
    first_data = _next(client)
    first = first_data["message"]["id"]
    client.post(
        f"/messages/{first}/archive", headers={"X-Queue-Claim": first_data["claim_token"]}
    )

    assert client.post("/demo/reset").json() == {"ok": True}
    assert _next(client)["message"]["id"] == first
