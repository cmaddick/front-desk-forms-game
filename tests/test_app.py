"""Flask app tests: the game page, scenario packs, health check and security headers."""

import pytest

from app import create_app


@pytest.fixture
def client(tmp_path):
    return create_app({"TESTING": True, "DATABASE": str(tmp_path / "test.sqlite3")}).test_client()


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
    from app import __version__

    assert client.get("/healthz").get_json() == {"status": "ok", "version": __version__}


def test_version_matches_the_changelog():
    """Releasing means bumping __version__ and adding a CHANGELOG.md entry together (docs/releasing.md)."""
    import re
    from pathlib import Path

    from app import __version__

    assert re.fullmatch(r"\d+\.\d+\.\d+", __version__)
    changelog = (Path(__file__).resolve().parent.parent / "CHANGELOG.md").read_text(encoding="utf-8")
    newest = re.search(r"^## \[(\d+\.\d+\.\d+)\]", changelog, re.M).group(1)
    assert newest == __version__


def test_debug_mode_is_off_by_default(tmp_path):
    assert create_app({"DATABASE": str(tmp_path / "test.sqlite3")}).debug is False


def test_database_uses_wal_mode(tmp_path):
    from app import db as database

    path = tmp_path / "test.sqlite3"
    create_app({"DATABASE": str(path)})
    connection = database.connect(str(path))
    assert connection.execute("PRAGMA journal_mode").fetchone()[0] == "wal"
    connection.close()
