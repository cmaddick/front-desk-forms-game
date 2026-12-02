"""Flask app tests: the game page, scenario packs, health check and security headers."""

import pytest

from app import create_app


@pytest.fixture
def client():
    return create_app({"TESTING": True}).test_client()


def test_game_page(client):
    response = client.get("/")
    assert response.status_code == 200
    page = response.get_data(as_text=True)
    assert 'data-pack="cliffside"' in page
    assert "<script>" not in page  # no inline scripts (SPEC.md 8)


def test_security_headers(client):
    headers = client.get("/").headers
    csp = headers["Content-Security-Policy"]
    assert "script-src 'self'" in csp
    assert "'unsafe-inline'" not in csp
    assert headers["X-Content-Type-Options"] == "nosniff"
    assert headers["X-Frame-Options"] == "DENY"


def test_scenario_pack_is_served(client):
    response = client.get("/api/scenarios/cliffside")
    assert response.status_code == 200
    assert response.get_json()["business"]["name"] == "Cliffside Climbing Wall"


def test_unknown_pack_is_404(client):
    assert client.get("/api/scenarios/nowhere").status_code == 404


def test_health_check(client):
    assert client.get("/healthz").get_json() == {"status": "ok"}


def test_debug_mode_is_off_by_default():
    assert create_app().debug is False
