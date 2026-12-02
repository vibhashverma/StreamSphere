import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from app.main import app
from fastapi.testclient import TestClient

TOKEN = "t" * 40
NOW = datetime(2026, 6, 1, tzinfo=UTC)
SAMPLES = Path(__file__).resolve().parents[1] / "samples"


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setenv("RECO_TOKEN", TOKEN)
    return TestClient(app, raise_server_exceptions=False, headers={"authorization": f"Bearer {TOKEN}"})


def candidate(id, genres, viewers=0, pick=False, age=10):
    return {"id": id, "genres": genres, "viewers": viewers, "editorialPick": pick, "publishedAt": (NOW - timedelta(days=age)).isoformat()}


def watched(id, genres, rate=0.9, completed=True):
    return {"titleId": id, "genres": genres, "completed": completed, "completionRate": rate, "watchedAt": (NOW - timedelta(days=1)).isoformat()}


def ask(client, candidates, history=()):
    return client.post("/v1/recommendations", json={"now": NOW.isoformat(), "candidates": candidates, "history": list(history)})


def test_new_users_get_popular_and_editorial_picks(client):
    body = ask(client, [candidate("quiet", ["a"]), candidate("hit", ["b"], viewers=50), candidate("pick", ["c"], pick=True)]).json()
    assert body["strategy"] == "cold_start"
    assert [i["id"] for i in body["items"]] == ["hit", "pick", "quiet"]


def test_affinity_ranks_favourite_genre_and_excludes_finished(client):
    candidates = [candidate("seen", ["abstract"]), candidate("more-abstract", ["abstract"]), candidate("other", ["music"], viewers=3)]
    body = ask(client, candidates, [watched("seen", ["abstract"])]).json()
    assert body["strategy"] == "personalised"
    assert [i["id"] for i in body["items"]] == ["more-abstract", "other"]
    top = body["items"][0]
    assert "Because you watch abstract" in top["reasons"]
    explained = sum(body["weights"][name] * value for name, value in top["signals"].items())
    assert explained == pytest.approx(top["score"], abs=1e-3)


def test_unfinished_titles_are_suggested_again(client):
    body = ask(client, [candidate("half", ["a"]), candidate("new", ["a"])], [watched("half", ["a"], 0.5, False)]).json()
    assert body["items"][0]["id"] == "half"


def test_deterministic_with_stable_tie_break(client):
    candidates = [candidate(i, ["a"]) for i in ("c", "a", "b")]
    first = ask(client, candidates).json()
    assert first == ask(client, list(reversed(candidates))).json()
    assert [i["id"] for i in first["items"]] == ["a", "b", "c"]


def test_validation_and_authentication(client):
    bad = ask(client, [{"id": "x", "viewers": -1, "publishedAt": "yesterday"}])
    assert bad.status_code == 422 and bad.json()["error"]["code"] == "validation_failed"
    assert client.post("/v1/analytics", json={"events": []}, headers={"authorization": "Bearer nope"}).status_code == 401
    assert client.get("/health").json() == {"status": "ok"}


def test_not_ready_without_credentials(client, monkeypatch):
    monkeypatch.setenv("RECO_TOKEN", "")
    assert client.get("/ready").status_code == 503
    assert client.post("/v1/analytics", json={"events": []}).status_code == 401


def test_unexpected_failure_is_safe(client, monkeypatch):
    import app.main as main

    monkeypatch.setattr(main, "summarise", lambda events: 1 / 0)
    res = client.post("/v1/analytics", json={"events": []})
    assert res.status_code == 500
    assert "ZeroDivision" not in res.text


def test_analytics_sample(client):
    sample = json.loads((SAMPLES / "analytics-request.json").read_text())
    body = client.post("/v1/analytics", json=sample).json()
    assert body["views"] == 3 and body["uniqueViewers"] == 2
    assert body["completionRate"] == pytest.approx(0.6667, abs=1e-4)
    assert body["topTitles"][0]["titleId"] == "t1"
    assert body["deviceMix"] == {"tv": 1, "web": 2}


def test_recommendation_sample(client):
    sample = json.loads((SAMPLES / "recommendations-request.json").read_text())
    assert client.post("/v1/recommendations", json=sample).status_code == 200
