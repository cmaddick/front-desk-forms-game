"""Teacher dashboard API tests (SPEC.md 7, 8 and 12): login, room controls,
moderation, CSV export, the mistake summary and the security guards."""

import csv
import io

import pytest
from werkzeug.security import generate_password_hash

from app import create_app
from app import db as database
from app.extensions import limiter

PASSWORD = "correct horse battery staple"
PASSWORD_HASH = generate_password_hash(PASSWORD)


def make_app(tmp_path, **config):
    app = create_app({
        "TESTING": True,
        "DATABASE": str(tmp_path / "test.sqlite3"),
        "ADMIN_PASSWORD_HASH": PASSWORD_HASH,
        "SESSION_COOKIE_SECURE": False,  # the test client talks plain http
        **config,
    })
    limiter.reset()
    return app


@pytest.fixture
def app(tmp_path):
    return make_app(tmp_path)


@pytest.fixture
def client(app):
    return app.test_client()


@pytest.fixture
def teacher(client):
    """A client that has logged in."""
    assert client.post("/api/admin/login", json={"password": PASSWORD}).status_code == 200
    return client


def new_room(teacher, **body):
    reply = teacher.post("/api/admin/rooms", json=body)
    assert reply.status_code == 201, reply.get_json()
    return reply.get_json()["room"]["code"]


def join(client, code, nickname):
    return client.post(f"/api/rooms/{code}/join", json={"nickname": nickname}).get_json()


def submit(client, token, level="level1", score=50, mistakes=(), traits=None):
    body = {"token": token, "level": level, "score": score, "timeMs": 60_000, "mistakeKeys": list(mistakes)}
    if traits is not None:
        body["traits"] = traits
    return client.post("/api/scores", json=body)


def detail(teacher, code):
    return teacher.get(f"/api/admin/rooms/{code}").get_json()


# ------------------------------------------------------------------ login and guards

def test_dashboard_page_loads(client):
    page = client.get("/admin").get_data(as_text=True)
    assert "admin.js" in page and "<script>" not in page


def test_login_and_logout(client):
    assert client.get("/api/admin/session").get_json()["loggedIn"] is False
    assert client.post("/api/admin/login", json={"password": PASSWORD}).status_code == 200
    assert client.get("/api/admin/session").get_json()["loggedIn"] is True
    client.post("/api/admin/logout", json={})
    assert client.get("/api/admin/rooms").status_code == 401


def test_wrong_password(client):
    reply = client.post("/api/admin/login", json={"password": "nope"})
    assert reply.status_code == 401
    assert reply.get_json()["error"] == "That password isn't right."


def test_login_is_rate_limited(client):
    statuses = [client.post("/api/admin/login", json={"password": "nope"}).status_code for _ in range(6)]
    assert statuses == [401] * 5 + [429]


def test_no_password_configured(tmp_path):
    client = make_app(tmp_path, ADMIN_PASSWORD_HASH="").test_client()
    assert client.get("/api/admin/session").get_json()["configured"] is False
    reply = client.post("/api/admin/login", json={"password": PASSWORD})
    assert reply.status_code == 503
    assert "hash-password" in reply.get_json()["error"]


@pytest.mark.parametrize("method, path", [
    ("get", "/api/admin/rooms"),
    ("post", "/api/admin/rooms"),
    ("get", "/api/admin/rooms/AB-1234"),
    ("patch", "/api/admin/rooms/AB-1234"),
    ("get", "/api/admin/rooms/AB-1234/export.csv"),
    ("patch", "/api/admin/players/1"),
    ("delete", "/api/admin/players/1"),
    ("delete", "/api/admin/scores/1"),
])
def test_every_admin_route_needs_login(client, method, path):
    reply = getattr(client, method)(path, json={}) if method in ("post", "patch") else getattr(client, method)(path)
    assert reply.status_code == 401


def test_cookie_flags(tmp_path):
    client = make_app(tmp_path, SESSION_COOKIE_SECURE=True).test_client()
    cookie = client.post("/api/admin/login", json={"password": PASSWORD}).headers["Set-Cookie"]
    assert "HttpOnly" in cookie and "SameSite=Strict" in cookie and "Secure" in cookie


def test_changes_from_another_site_are_refused(teacher):
    reply = teacher.post("/api/admin/rooms", json={}, headers={"Origin": "https://evil.example"})
    assert reply.status_code == 403


def test_form_posts_are_refused(teacher):
    reply = teacher.post("/api/admin/rooms", data={"openLevels": "level1"})
    assert reply.status_code == 415


# ------------------------------------------------------------------ rooms

def test_create_and_list_rooms(teacher):
    code = new_room(teacher, openLevels=["level2", "level1"], attemptMode="first")
    rooms = teacher.get("/api/admin/rooms").get_json()["rooms"]
    assert rooms[0]["code"] == code
    assert rooms[0]["openLevels"] == ["level1", "level2"]  # pack order
    assert rooms[0]["attemptMode"] == "first"
    assert rooms[0]["players"] == 0


def test_new_rooms_use_the_default_attempt_mode(tmp_path):
    client = make_app(tmp_path, DEFAULT_ATTEMPT_MODE="first").test_client()
    client.post("/api/admin/login", json={"password": PASSWORD})
    code = client.post("/api/admin/rooms", json={}).get_json()["room"]["code"]
    assert detail(client, code)["room"]["attemptMode"] == "first"


@pytest.mark.parametrize("body, words", [
    ({"openLevels": []}, "at least one level"),
    ({"openLevels": ["level9"]}, "Unknown level"),
    ({"attemptMode": "worst"}, "best or first"),
])
def test_bad_room_settings(teacher, body, words):
    reply = teacher.post("/api/admin/rooms", json=body)
    assert reply.status_code == 400
    assert words in reply.get_json()["error"]


def test_freeze_reopen_and_close(teacher, client):
    code = new_room(teacher)
    token = join(client, code, "Calm Otter")["token"]
    assert teacher.patch(f"/api/admin/rooms/{code}", json={"action": "freeze"}).get_json()["room"]["status"] == "frozen"
    assert submit(client, token).status_code == 409
    assert client.get(f"/api/rooms/{code}/board").get_json()["room"]["status"] == "frozen"
    teacher.patch(f"/api/admin/rooms/{code}", json={"action": "reopen"})
    assert submit(client, token).status_code == 201
    teacher.patch(f"/api/admin/rooms/{code}", json={"action": "close"})
    assert join(client, code, "Bold Wren")["error"].startswith("This room has closed")


def test_expired_rooms_cannot_be_reopened(teacher, app):
    code = new_room(teacher)
    connection = database.connect(app.config["DATABASE"])
    with connection:
        connection.execute("UPDATE rooms SET expires_at = '2000-01-01T00:00:00+00:00'")
    connection.close()
    reply = teacher.patch(f"/api/admin/rooms/{code}", json={"action": "reopen"})
    assert reply.status_code == 409


def test_clear_removes_scores_but_keeps_players(teacher, client):
    code = new_room(teacher)
    token = join(client, code, "Calm Otter")["token"]
    submit(client, token, mistakes=["level1:L1-02"])
    teacher.patch(f"/api/admin/rooms/{code}", json={"action": "clear"})
    room = detail(teacher, code)
    assert room["scores"] == [] and room["mistakes"] == {}
    assert [p["nickname"] for p in room["players"]] == ["Calm Otter"]
    assert submit(client, token).status_code == 201  # the player can carry on


def test_change_settings(teacher, client):
    code = new_room(teacher, openLevels=["level1"])
    token = join(client, code, "Calm Otter")["token"]
    assert submit(client, token, level="level2").status_code == 409
    teacher.patch(f"/api/admin/rooms/{code}", json={"openLevels": ["level1", "level2"], "attemptMode": "first"})
    assert submit(client, token, level="level2").status_code == 201
    assert detail(teacher, code)["room"]["attemptMode"] == "first"


def test_unknown_action_and_room(teacher):
    code = new_room(teacher)
    assert teacher.patch(f"/api/admin/rooms/{code}", json={"action": "explode"}).status_code == 400
    assert teacher.get("/api/admin/rooms/ZZ-0000").status_code == 404


# ------------------------------------------------------------------ moderation

def test_rename_player(teacher, client):
    code = new_room(teacher)
    join(client, code, "Calm Otter")
    join(client, code, "Bold Wren")
    player = next(p for p in detail(teacher, code)["players"] if p["nickname"] == "Calm Otter")
    assert teacher.patch(f"/api/admin/players/{player['id']}", json={"nickname": "Free Text"}).status_code == 400
    assert teacher.patch(f"/api/admin/players/{player['id']}", json={"nickname": "Bold Wren"}).status_code == 409
    assert teacher.patch(f"/api/admin/players/{player['id']}", json={"nickname": "Wise Owl"}).status_code == 200
    names = {p["nickname"] for p in client.get(f"/api/rooms/{code}/board").get_json()["overall"]}
    assert names == {"Wise Owl", "Bold Wren"}


def test_remove_player(teacher, client):
    code = new_room(teacher)
    token = join(client, code, "Calm Otter")["token"]
    submit(client, token, score=99)
    player_id = detail(teacher, code)["players"][0]["id"]
    assert teacher.delete(f"/api/admin/players/{player_id}").status_code == 200
    assert client.get(f"/api/rooms/{code}/board").get_json()["overall"] == []
    assert submit(client, token).status_code == 403
    assert teacher.delete(f"/api/admin/players/{player_id}").status_code == 404


def test_delete_one_score(teacher, client):
    code = new_room(teacher)
    token = join(client, code, "Calm Otter")["token"]
    submit(client, token, score=40)
    submit(client, token, score=95)
    room = detail(teacher, code)
    best = next(s for s in room["scores"] if s["score"] == 95)
    assert best["counts"] is True
    assert teacher.delete(f"/api/admin/scores/{best['id']}").status_code == 200
    board = client.get(f"/api/rooms/{code}/board").get_json()
    assert board["byLevel"]["level1"][0]["score"] == 40
    assert teacher.delete(f"/api/admin/scores/{best['id']}").status_code == 404


# ------------------------------------------------------------------ export and mistakes

def test_csv_export(teacher, client):
    code = new_room(teacher, openLevels=["level1", "level2"])
    for name, score in [("Calm Otter", 70), ("Bold Wren", 90)]:
        token = join(client, code, name)["token"]
        submit(client, token, score=score - 30, traits={"1": score - 30})
        submit(client, token, score=score, traits={"1": score - 4, "3": 4})
    reply = teacher.get(f"/api/admin/rooms/{code}/export.csv")
    assert reply.mimetype == "text/csv"
    assert f'filename="frontdesk-{code}.csv"' in reply.headers["Content-Disposition"]
    rows = list(csv.DictReader(io.StringIO(reply.get_data(as_text=True))))
    level_row = {"time_seconds": "60", "trait2_criteria_calculations": "0", "trait3_validation_automation": "4",
                 "activity6_estimate_out_of_14": "", "activity6_band": ""}
    # Levels 1 and 2 can't show trait 2 at all, so it's blank on the overall rows.
    overall_row = {"level": "overall", "time_seconds": "", "trait2_criteria_calculations": "", "trait3_validation_automation": "4"}
    assert rows == [
        {"nickname": "Bold Wren", "level": "level1", "score": "90", "trait1_interface": "86", **level_row},
        {"nickname": "Calm Otter", "level": "level1", "score": "70", "trait1_interface": "66", **level_row},
        # The room has levels 1 and 2 open, so the estimate counts what Level 2 could have shown too.
        {"nickname": "Bold Wren", "score": "90", "trait1_interface": "86", **overall_row,
         "activity6_estimate_out_of_14": "6", "activity6_band": "2"},
        {"nickname": "Calm Otter", "score": "70", "trait1_interface": "66", **overall_row,
         "activity6_estimate_out_of_14": "4", "activity6_band": "1"},
    ]


def test_room_detail_has_each_players_estimate(teacher, client):
    code = new_room(teacher, openLevels=["level1", "level2"])
    token = join(client, code, "Calm Otter")["token"]
    submit(client, token, score=100, traits={"1": 96, "3": 4})
    join(client, code, "Bold Wren")
    data = detail(teacher, code)
    assert data["estimateMax"] == 14
    estimates = {e["nickname"]: e for e in data["estimates"]}
    assert estimates["Bold Wren"]["mark"] == 0 and estimates["Bold Wren"]["levelsPlayed"] == 0
    calm = estimates["Calm Otter"]
    assert (calm["points"], calm["levelsPlayed"], calm["mark"], calm["band"]) == (100, 1, 6, 2)
    assert [(t["trait"], t["earned"], t["max"]) for t in calm["traits"]] == [(1, 96, 112), (3, 4, 88)]


def test_mistake_summary_reads_like_18_of_27(teacher, client):
    code = new_room(teacher)
    for name, mistakes in [("Calm Otter", ["level2:L2-05"]), ("Bold Wren", ["level2:L2-05", "level2:design:messages"]), ("Wise Owl", [])]:
        token = join(client, code, name)["token"]
        submit(client, token, level="level2", mistakes=mistakes)
    summary = detail(teacher, code)["mistakes"]["level2"]
    assert summary[0] == {"key": "level2:L2-05", "label": "let Hours = 5 through", "count": 2, "of": 3}
    assert summary[1]["label"] == "lost design marks for “Error messages say how to fix the problem”"
    assert summary[1]["count"] == 1


def test_level1_mistake_labels_name_the_customer(teacher, client):
    code = new_room(teacher)
    token = join(client, code, "Calm Otter")["token"]
    submit(client, token, mistakes=["level1:L1-02"])
    label = detail(teacher, code)["mistakes"]["level1"][0]["label"]
    assert label == 'saved Rob Kerrigan wrongly (the temp typed "adlt" for the type and "done" for Inducted)'
