"""Student API tests (SPEC.md 9.4 and 12): joining, nicknames, scores, room states,
plausibility checks, rate limits and the board."""

import json
from datetime import timedelta

import pytest

from app import create_app
from app import db as database
from app import nicknames
from app.extensions import limiter


@pytest.fixture
def app(tmp_path):
    app = create_app({"TESTING": True, "DATABASE": str(tmp_path / "test.sqlite3"), "STREAM_INTERVAL": 0.05, "STREAM_MAX_SECONDS": 0.3})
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


def make_room(db, levels=("level1", "level2", "level3"), mode="best"):
    return database.create_room(db, list(levels), mode)


def join(client, code, nickname="Swift Kestrel"):
    return client.post(f"/api/rooms/{code}/join", json={"nickname": nickname})


def submit(client, token, level="level1", score=80, time_ms=120_000, mistakes=None, traits=None):
    body = {"token": token, "level": level, "score": score, "timeMs": time_ms, "mistakeKeys": mistakes or []}
    if traits is not None:
        body["traits"] = traits
    return client.post("/api/scores", json=body)


def board(client, code):
    return client.get(f"/api/rooms/{code}/board").get_json()


# ------------------------------------------------------------------ nicknames and joining

def test_nickname_suggestions(client):
    names = client.get("/api/nicknames").get_json()["nicknames"]
    assert len(names) == 3 == len(set(names))
    assert all(nicknames.is_valid(name) for name in names)


def test_join_returns_a_token(client, db):
    code = make_room(db)
    reply = join(client, code)
    assert reply.status_code == 201
    data = reply.get_json()
    assert data["nickname"] == "Swift Kestrel"
    assert len(data["token"]) > 30
    assert data["room"] == {"code": code, "status": "open", "openLevels": ["level1", "level2", "level3"], "attemptMode": "best"}


def test_room_codes_are_forgiving(client, db):
    code = make_room(db)
    messy = code.lower().replace("-", " ")
    assert join(client, messy).status_code == 201


def test_token_is_stored_only_as_a_hash(client, db):
    code = make_room(db)
    token = join(client, code).get_json()["token"]
    stored = db.execute("SELECT token_hash FROM players").fetchone()["token_hash"]
    assert stored != token and stored == database.hash_token(token)


@pytest.mark.parametrize("nickname", ["Dave", "Swift", "swift kestrel", "Swift  Kestrel", "Swift Kestrel!", None, 7])
def test_free_text_nicknames_are_refused(client, db, nickname):
    code = make_room(db)
    reply = join(client, code, nickname)
    assert reply.status_code == 400
    assert "Choose one of the nicknames" in reply.get_json()["error"]


def test_nickname_clash_is_rerolled(client, db):
    code = make_room(db)
    join(client, code, "Calm Otter")
    reply = join(client, code, "Calm Otter").get_json()
    assert reply["renamed"] is True
    assert reply["nickname"] != "Calm Otter"
    assert nicknames.is_valid(reply["nickname"])


def test_suggestions_avoid_names_in_the_room(client, db, monkeypatch):
    code = make_room(db)
    join(client, code, "Calm Otter")
    monkeypatch.setattr(nicknames, "random_nickname", iter(["Calm Otter", "Calm Otter", "Bold Wren", "Keen Hare", "Wise Owl"]).__next__)
    assert client.get(f"/api/nicknames?room={code}").get_json()["nicknames"] == ["Bold Wren", "Keen Hare", "Wise Owl"]


@pytest.mark.parametrize("code, status, words", [
    ("nonsense", 400, "doesn't look like a room code"),
    ("ZZ-0000", 404, "can't find that room"),
])
def test_bad_room_codes(client, code, status, words):
    reply = join(client, code)
    assert reply.status_code == status
    assert words in reply.get_json()["error"]


@pytest.mark.parametrize("state, words", [("frozen", "frozen"), ("closed", "closed")])
def test_cannot_join_frozen_or_closed_rooms(client, db, state, words):
    code = make_room(db)
    database.set_room_status(db, code, state)
    reply = join(client, code)
    assert reply.status_code == 409
    assert words in reply.get_json()["error"]


def test_rooms_close_after_24_hours(client, db):
    code = make_room(db)
    yesterday = database.to_text(database.now() - timedelta(seconds=1))
    with db:
        db.execute("UPDATE rooms SET expires_at = ? WHERE code = ?", (yesterday, code))
    assert join(client, code).status_code == 409
    assert board(client, code)["room"]["status"] == "closed"


def test_who_am_i_follows_renames_and_removal(client, db):
    code = make_room(db)
    token = join(client, code, "Calm Otter").get_json()["token"]
    assert client.post("/api/me", json={"token": token}).get_json() == {"nickname": "Calm Otter", "removed": False, "roomCode": code}
    with db:
        db.execute("UPDATE players SET nickname = 'Wise Owl'")
    assert client.post("/api/me", json={"token": token}).get_json()["nickname"] == "Wise Owl"
    with db:
        db.execute("UPDATE players SET removed = 1")
    assert client.post("/api/me", json={"token": token}).get_json()["removed"] is True
    assert client.post("/api/me", json={"token": "nope"}).status_code == 403


# ------------------------------------------------------------------ scores

def test_submit_score_and_attempt_numbers(client, db):
    code = make_room(db)
    token = join(client, code).get_json()["token"]
    first = submit(client, token, score=40)
    assert first.status_code == 201
    assert first.get_json() == {"attempt": 1, "counts": True}
    assert submit(client, token, score=90).get_json()["attempt"] == 2


@pytest.mark.parametrize("change, status, words", [
    ({"token": "not-a-real-token"}, 403, "don't recognise this player"),
    ({"level": "level9"}, 400, "doesn't exist"),
    ({"score": 101}, 422, "outside the allowed range"),
    ({"score": -1}, 422, "outside the allowed range"),
    ({"score": True}, 400, "whole number"),
    ({"score": 50.5}, 400, "whole number"),
    ({"score": "80"}, 400, "whole number"),
    ({"timeMs": 3000}, 422, "faster than the level can be played"),
    ({"timeMs": 10 ** 9}, 422, "outside the allowed range"),
    ({"mistakeKeys": "level1:x"}, 400, "mistakes"),
    ({"mistakeKeys": ["level2:L2-05"]}, 400, "mistakes"),
    ({"mistakeKeys": ["level1:<script>"]}, 400, "mistakes"),
    ({"mistakeKeys": [f"level1:k{i}" for i in range(61)]}, 400, "mistakes"),
    ({"traits": [1, 2, 3]}, 400, "exam-style marks"),
    ({"traits": {"4": 10}}, 400, "exam-style marks"),
    ({"traits": {"1": "50"}}, 400, "whole number"),
    ({"traits": {"1": 97}}, 422, "outside the allowed range"),  # Level 1 can show at most 96 for trait 1
    ({"traits": {"2": 1}}, 422, "outside the allowed range"),   # Level 1 shows nothing for trait 2
])
def test_bad_scores_are_refused(client, db, change, status, words):
    code = make_room(db)
    token = join(client, code).get_json()["token"]
    body = {"token": token, "level": "level1", "score": 80, "timeMs": 120_000, "mistakeKeys": [], **change}
    reply = client.post("/api/scores", json=body)
    assert reply.status_code == status
    assert words in reply.get_json()["error"]
    assert db.execute("SELECT COUNT(*) FROM scores").fetchone()[0] == 0


def test_not_json_is_refused(client):
    reply = client.post("/api/scores", data="score=100", content_type="application/x-www-form-urlencoded")
    assert reply.status_code == 400


def test_level_must_be_open_in_the_room(client, db):
    code = make_room(db, levels=["level1"])
    token = join(client, code).get_json()["token"]
    reply = submit(client, token, level="level2")
    assert reply.status_code == 409
    assert "isn't open" in reply.get_json()["error"]


def test_frozen_room_refuses_scores(client, db):
    code = make_room(db)
    token = join(client, code).get_json()["token"]
    database.set_room_status(db, code, "frozen")
    reply = submit(client, token)
    assert reply.status_code == 409
    assert "frozen" in reply.get_json()["error"]
    database.set_room_status(db, code, "open")  # reopened
    assert submit(client, token).status_code == 201


def test_removed_player_cannot_submit(client, db):
    code = make_room(db)
    token = join(client, code).get_json()["token"]
    with db:
        db.execute("UPDATE players SET removed = 1")
    reply = submit(client, token)
    assert reply.status_code == 403
    assert "removed" in reply.get_json()["error"]


def test_mistakes_count_first_attempts_only(client, db):
    code = make_room(db)
    for name in ["Calm Otter", "Bold Wren"]:
        token = join(client, code, name).get_json()["token"]
        submit(client, token, mistakes=["level1:L1-02", "level1:L1-02", "level1:design:type-control"])
        submit(client, token, mistakes=["level1:L1-02"])  # second attempt: not counted
    rows = {r["mistake_key"]: r["count"] for r in db.execute("SELECT mistake_key, count FROM mistakes")}
    assert rows == {"level1:L1-02": 2, "level1:design:type-control": 2}


def test_score_rate_limit_is_per_player(app, client, db):
    app.config["RATE_SCORES"] = "2 per minute"
    code = make_room(db)
    first = join(client, code, "Calm Otter").get_json()["token"]
    second = join(client, code, "Bold Wren").get_json()["token"]
    assert submit(client, first).status_code == 201
    assert submit(client, first).status_code == 201
    limited = submit(client, first)
    assert limited.status_code == 429
    assert "Wait a minute" in limited.get_json()["error"]
    assert submit(client, second).status_code == 201  # another player on the same computer is fine


def test_join_rate_limit(app, client, db):
    app.config["RATE_JOIN"] = "3 per minute"
    code = make_room(db)
    replies = [join(client, code, name).status_code for name in ["Calm Otter", "Bold Wren", "Keen Hare", "Wise Owl"]]
    assert replies == [201, 201, 201, 429]


def test_requests_that_are_too_big(client, db):
    code = make_room(db)
    reply = client.post(f"/api/rooms/{code}/join", data="x" * 20_000, content_type="application/json")
    assert reply.status_code == 413


# ------------------------------------------------------------------ the board

def test_board_ranks_best_attempts_with_time_breaking_ties(client, db):
    code = make_room(db)
    tokens = {name: join(client, code, name).get_json()["token"] for name in ["Calm Otter", "Bold Wren", "Keen Hare", "Wise Owl"]}
    submit(client, tokens["Calm Otter"], score=60, time_ms=100_000)
    submit(client, tokens["Calm Otter"], score=90, time_ms=200_000)  # best counts
    submit(client, tokens["Bold Wren"], score=90, time_ms=150_000)   # same score, faster
    submit(client, tokens["Keen Hare"], score=90, time_ms=150_000)   # exactly tied with Bold Wren
    rows = board(client, code)["byLevel"]["level1"]
    assert [(r["rank"], r["nickname"], r["score"]) for r in rows] == [
        (1, "Bold Wren", 90), (1, "Keen Hare", 90), (3, "Calm Otter", 90),
    ]
    overall = board(client, code)["overall"]
    assert overall[-1] == {"rank": 4, "nickname": "Wise Owl", "score": 0, "timeMs": None, "estimate": 0, "band": 0}


def test_overall_adds_up_levels(client, db):
    code = make_room(db)
    token = join(client, code).get_json()["token"]
    submit(client, token, level="level1", score=70, time_ms=100_000)
    submit(client, token, level="level2", score=50, time_ms=200_000)
    assert board(client, code)["overall"] == [
        {"rank": 1, "nickname": "Swift Kestrel", "score": 120, "timeMs": 300_000, "estimate": 0, "band": 0}]


def test_trait_marks_are_stored_with_the_score(client, db):
    code = make_room(db)
    token = join(client, code).get_json()["token"]
    assert submit(client, token, score=90, traits={"1": 90, "3": 4}).status_code == 201
    row = db.execute("SELECT score, trait1, trait2, trait3 FROM scores").fetchone()
    assert tuple(row) == (90, 90, 0, 4)


def test_scores_without_trait_marks_still_go_in(client, db):
    """A score queued offline by the previous version of the game has no traits."""
    code = make_room(db)
    token = join(client, code).get_json()["token"]
    assert submit(client, token).status_code == 201
    assert tuple(db.execute("SELECT trait1, trait2, trait3 FROM scores").fetchone()) == (None, None, None)


def test_overall_tab_shows_the_activity6_estimate(client, db):
    code = make_room(db, levels=["level1", "level2"])
    tokens = {name: join(client, code, name).get_json()["token"] for name in ["Calm Otter", "Bold Wren"]}
    # Full marks on both levels: Level 1 shows 96 for trait 1 and 4 for trait 3; Level 2 shows 16 and 84.
    submit(client, tokens["Calm Otter"], level="level1", score=100, traits={"1": 96, "3": 4})
    submit(client, tokens["Calm Otter"], level="level2", score=100, traits={"1": 16, "3": 84})
    # Level 1 only: all of trait 1's Level 1 evidence, but nothing from Level 2 yet.
    submit(client, tokens["Bold Wren"], level="level1", score=100, traits={"1": 96, "3": 4})
    data = board(client, code)
    assert data["estimateMax"] == 14
    overall = {row["nickname"]: row for row in data["overall"]}
    assert (overall["Calm Otter"]["estimate"], overall["Calm Otter"]["band"]) == (14, 4)
    # trait 1: 96 / 112, trait 3: 4 / 88. Average 0.45, so 6 out of 14: Band 2.
    assert (overall["Bold Wren"]["estimate"], overall["Bold Wren"]["band"]) == (6, 2)
    assert "estimate" not in data["byLevel"]["level1"][0]  # level tabs show points only


def test_first_attempt_only_rooms(client, db):
    code = make_room(db, mode="first")
    token = join(client, code).get_json()["token"]
    submit(client, token, score=40)
    second = submit(client, token, score=100).get_json()
    assert second == {"attempt": 2, "counts": False}
    assert board(client, code)["byLevel"]["level1"][0]["score"] == 40


def test_board_shows_only_open_levels_and_no_private_data(client, db):
    code = make_room(db, levels=["level1"])
    join(client, code)
    data = board(client, code)
    assert [level["id"] for level in data["levels"]] == ["level1"]
    text = json.dumps(data)
    assert "token" not in text and "player_id" not in text and "playerId" not in text


def test_removed_players_leave_the_board(client, db):
    code = make_room(db)
    join(client, code)
    with db:
        db.execute("UPDATE players SET removed = 1")
    assert board(client, code)["overall"] == []


def test_stream_sends_the_board(client, db):
    code = make_room(db)
    join(client, code)
    reply = client.get(f"/api/rooms/{code}/stream")
    assert reply.mimetype == "text/event-stream"
    assert reply.headers["X-Accel-Buffering"] == "no"
    text = reply.get_data(as_text=True)  # the stream ends after STREAM_MAX_SECONDS in tests
    assert "retry: 3000" in text
    event = next(block for block in text.split("\n\n") if block.startswith("event: board"))
    payload = json.loads(event.split("data: ", 1)[1])
    assert payload["overall"][0]["nickname"] == "Swift Kestrel"


def test_board_for_unknown_room(client):
    assert client.get("/api/rooms/ZZ-0000/board").status_code == 404


def test_projector_page(client, db):
    code = make_room(db)
    page = client.get(f"/board/{code.lower()}").get_data(as_text=True)
    assert f'data-room="{code}"' in page


def test_health_check_touches_the_database(client):
    assert client.get("/healthz").get_json()["status"] == "ok"
