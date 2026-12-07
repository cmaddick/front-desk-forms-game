"""A student downloading their own results as CSV (issue #4, SPEC.md 7 and 9.4):
own rows only, every attempt with a counted column, open and frozen rooms only,
removed players refused, the token kept out of the URL, and the rate limit."""

import csv
import io
from datetime import timedelta

import pytest

from app import create_app
from app import db as database
from app.csv_files import file_name_part, safe_csv
from app.extensions import limiter

HEADER = ["level", "attempt", "score", "time_seconds", "counted", "submitted_at"]


@pytest.fixture
def app(tmp_path):
    app = create_app({"TESTING": True, "DATABASE": str(tmp_path / "test.sqlite3")})
    limiter.reset()  # rate limits are kept in memory and shared between test apps
    return app


@pytest.fixture
def client(app):
    return app.test_client()


@pytest.fixture
def db(app):
    connection = database.connect(app.config["DATABASE"])
    yield connection
    connection.close()


def join(client, code, nickname="Swift Kestrel"):
    return client.post(f"/api/rooms/{code}/join", json={"nickname": nickname}).get_json()["token"]


def submit(client, token, level="level1", score=80, time_ms=120_000):
    reply = client.post("/api/scores", json={"token": token, "level": level, "score": score, "timeMs": time_ms, "mistakeKeys": []})
    assert reply.status_code == 201


def export(client, token):
    return client.post("/api/me/export.csv", json={"token": token})


def rows_of(reply):
    return list(csv.reader(io.StringIO(reply.get_data(as_text=True))))


def test_export_has_every_attempt_and_marks_the_one_that_counts(client, db):
    code = database.create_room(db, ["level1", "level2"], "best")
    token = join(client, code)
    submit(client, token, score=40, time_ms=100_000)
    submit(client, token, score=90, time_ms=200_000)
    submit(client, token, score=60)
    submit(client, token, level="level2", score=55, time_ms=61_400)

    reply = export(client, token)
    assert reply.status_code == 200
    assert reply.mimetype == "text/csv"
    assert f'filename="frontdesk-{code}-swift-kestrel.csv"' in reply.headers["Content-Disposition"]
    rows = rows_of(reply)
    assert rows[0] == HEADER
    assert [row[:5] for row in rows[1:]] == [
        ["level1", "1", "40", "100", "no"],
        ["level1", "2", "90", "200", "yes"],
        ["level1", "3", "60", "120", "no"],
        ["level2", "1", "55", "61", "yes"],
    ]
    assert all(row[5].startswith("20") and row[5].endswith("+00:00") for row in rows[1:])  # ISO 8601, UTC


def test_counted_follows_the_rooms_attempt_mode_at_download_time(client, db):
    code = database.create_room(db, ["level1"], "best")
    token = join(client, code)
    submit(client, token, score=40)
    submit(client, token, score=90)
    assert [row[4] for row in rows_of(export(client, token))[1:]] == ["no", "yes"]
    database.update_room(db, code, attempt_mode="first")
    assert [row[4] for row in rows_of(export(client, token))[1:]] == ["yes", "no"]


def test_export_has_only_the_players_own_rows(client, db):
    code = database.create_room(db, ["level1"], "best")
    mine = join(client, code, "Calm Otter")
    theirs = join(client, code, "Bold Wren")
    submit(client, mine, score=70)
    submit(client, theirs, score=99)
    submit(client, theirs, score=98)
    rows = rows_of(export(client, mine))
    assert [row[2] for row in rows[1:]] == ["70"]
    assert "Bold Wren" not in export(client, mine).get_data(as_text=True)


def test_export_with_no_scores_has_just_the_header(client, db):
    code = database.create_room(db, ["level1"], "best")
    assert rows_of(export(client, join(client, code))) == [HEADER]


def test_frozen_rooms_can_still_be_exported(client, db):
    code = database.create_room(db, ["level1"], "best")
    token = join(client, code)
    submit(client, token)
    database.set_room_status(db, code, "frozen")
    reply = export(client, token)
    assert reply.status_code == 200
    assert len(rows_of(reply)) == 2


def test_closed_rooms_are_refused(client, db):
    code = database.create_room(db, ["level1"], "best")
    token = join(client, code)
    database.set_room_status(db, code, "closed")
    reply = export(client, token)
    assert reply.status_code == 409
    assert reply.get_json()["error"] == "This room has closed, so its results can't be downloaded any more."


def test_expired_rooms_are_refused(client, db):
    code = database.create_room(db, ["level1"], "best")
    token = join(client, code)
    with db:
        db.execute("UPDATE rooms SET expires_at = ? WHERE code = ?", (database.to_text(database.now() - timedelta(seconds=1)), code))
    reply = export(client, token)
    assert reply.status_code == 409
    assert "closed" in reply.get_json()["error"]


def test_removed_players_are_refused(client, db):
    code = database.create_room(db, ["level1"], "best")
    token = join(client, code)
    submit(client, token)
    with db:
        db.execute("UPDATE players SET removed = 1")
    reply = export(client, token)
    assert reply.status_code == 403
    assert "removed" in reply.get_json()["error"]


@pytest.mark.parametrize("body", [{"token": "not-a-real-token"}, {"token": 12}, {"token": "x" * 300}, {}])
def test_unknown_tokens_are_refused(client, body):
    reply = client.post("/api/me/export.csv", json=body)
    assert reply.status_code == 403
    assert "don't recognise this player" in reply.get_json()["error"]


def test_the_token_must_be_in_the_body(client, db):
    code = database.create_room(db, ["level1"], "best")
    token = join(client, code)
    assert client.get(f"/api/me/export.csv?token={token}").status_code == 405
    assert client.post(f"/api/me/export.csv?token={token}").status_code == 400


def test_file_name_uses_the_current_nickname(client, db):
    code = database.create_room(db, ["level1"], "best")
    token = join(client, code, "Calm Otter")
    with db:
        db.execute("UPDATE players SET nickname = 'Wise Owl'")  # the teacher renamed them
    assert f'filename="frontdesk-{code}-wise-owl.csv"' in export(client, token).headers["Content-Disposition"]


def test_export_rate_limit_is_per_player(app, client, db):
    app.config["RATE_EXPORT"] = "2 per minute"
    code = database.create_room(db, ["level1"], "best")
    first = join(client, code, "Calm Otter")
    second = join(client, code, "Bold Wren")
    assert export(client, first).status_code == 200
    assert export(client, first).status_code == 200
    assert export(client, first).status_code == 429
    assert export(client, second).status_code == 200  # another player on the same computer is fine


def test_csv_helpers():
    assert safe_csv("=SUM(A1)") == "'=SUM(A1)"
    assert safe_csv("@cmd") == "'@cmd"
    assert safe_csv(80) == "80"
    assert file_name_part("Swift Kestrel") == "swift-kestrel"
    assert file_name_part("../..") == "player"
