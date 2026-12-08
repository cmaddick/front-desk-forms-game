"""Routes the students use (SPEC.md 9.4): the game page, nicknames, joining a
room, submitting scores, and the room's leaderboard (as JSON and as a live
Server-Sent Events stream).

Every request is checked on the server: types, ranges, that the room exists and
is open, and that the player belongs to it (SPEC.md 8).
"""

import json
import re
import sqlite3
import time

from flask import Blueprint, Response, current_app, jsonify, render_template, request

from app import db as database
from app import exam_marks
from app import nicknames
from app.csv_files import csv_download, file_name_part
from app.extensions import limiter
from app.leaderboard import build_board

game = Blueprint("game", __name__)

ROOM_CODE = re.compile(r"^[A-Z]{2}-\d{4}$")
MAX_SCORE = 100              # every level is scored out of 100 (SPEC.md 4.6)
MAX_LEVEL_TIME_MS = 4 * 60 * 60 * 1000
MAX_MISTAKE_KEYS = 60


class BadRequest(Exception):
    """A request we refuse. The message is shown to the student, so keep it friendly."""

    def __init__(self, message, status=400):
        super().__init__(message)
        self.message = message
        self.status = status


@game.errorhandler(BadRequest)
def bad_request(error):
    return jsonify(error=error.message), error.status


# ---------------------------------------------------------------- helpers

def scenario_pack():
    return current_app.config["SCENARIO_PACKS"][current_app.config["DEFAULT_SCENARIO"]]


def clean_room_code(code):
    """Accept ck4821, CK 4821 or CK-4821, and return CK-4821."""
    letters_and_digits = re.sub(r"[^A-Za-z0-9]", "", str(code)).upper()
    candidate = f"{letters_and_digits[:2]}-{letters_and_digits[2:]}"
    if not ROOM_CODE.match(candidate):
        raise BadRequest("That doesn't look like a room code. It should look like CK-4821.")
    return candidate


def find_room(db, code, must_be_open=False):
    room = database.get_room(db, clean_room_code(code))
    if room is None:
        raise BadRequest("We can't find that room. Check the code your teacher gave you.", 404)
    if must_be_open and room["status"] == "frozen":
        raise BadRequest("Your teacher has frozen this room, so it isn't taking new scores.", 409)
    if must_be_open and room["status"] == "closed":
        raise BadRequest("This room has closed. Ask your teacher for a new code.", 409)
    return room


def json_body():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        raise BadRequest("The request wasn't understood. Refresh the page and try again.")
    return data


def whole_number(value, name, low, high):
    """Check a value is a whole number (not True/False) in a range."""
    if isinstance(value, bool) or not isinstance(value, int):
        raise BadRequest(f"{name} must be a whole number.")
    if not low <= value <= high:
        raise BadRequest(f"{name} is outside the allowed range.", 422)
    return value


def check_traits(value, level):
    """The points shown for each exam trait: {"1": n, "2": n, "3": n}.

    Optional, so a score queued by an older version of the game still goes in
    (it then shows nothing towards the estimate). Each value must be a whole
    number no bigger than the level can show for that trait.
    """
    if value is None:
        return None
    if not isinstance(value, dict) or not set(value) <= {"1", "2", "3"}:
        raise BadRequest("The exam-style marks weren't understood.")
    maxima = exam_marks.level_trait_max(level)
    return {trait: whole_number(value.get(str(trait), 0), "A trait mark", 0, maxima[trait]) for trait in exam_marks.TRAITS}


def score_rate_key():
    """Limit score submissions and downloads per player (by token) rather than per computer."""
    data = request.get_json(silent=True)
    token = data.get("token") if isinstance(data, dict) else None
    return f"player:{database.hash_token(token)}" if isinstance(token, str) else request.remote_addr or "unknown"


def config_limit(name):
    return lambda: current_app.config[name]


# ---------------------------------------------------------------- pages

@game.get("/")
def game_page():
    """The game itself. Everything after this is plain JavaScript in the browser."""
    return render_template("game.html", pack_id=current_app.config["DEFAULT_SCENARIO"])


@game.get("/board/<code>")
def board_page(code):
    """A full-screen leaderboard for the projector."""
    return render_template("board.html", room_code=clean_room_code(code))


@game.get("/api/scenarios/<pack_id>")
def scenario(pack_id):
    """A scenario pack that passed its checks at start-up."""
    pack = current_app.config["SCENARIO_PACKS"].get(pack_id)
    if pack is None:
        raise BadRequest("There's no scenario with that name.", 404)
    return jsonify(pack)


@game.get("/healthz")
def health_check():
    """Used by Docker to see that the app is up. Also says which version is running."""
    from app import __version__

    database.get_db().execute("SELECT 1")
    return jsonify(status="ok", version=__version__)


# ---------------------------------------------------------------- joining

@game.get("/api/nicknames")
@limiter.limit(config_limit("RATE_NICKNAMES"))
def nickname_suggestions():
    """Three nickname suggestions, avoiding names already used in the room if one is given."""
    taken = set()
    code = request.args.get("room")
    if code:
        room = database.get_room(database.get_db(), clean_room_code(code))
        if room:
            taken = database.nicknames_in_room(database.get_db(), room["id"])
    return jsonify(nicknames=nicknames.suggestions(3, taken))


@game.post("/api/rooms/<code>/join")
@limiter.limit(config_limit("RATE_JOIN"))
def join_room(code):
    """Join a room with a generated nickname. Returns the player's token.

    If someone else in the room already has that nickname, the server picks a
    new one and says so (renamed: true).
    """
    db = database.get_db()
    room = find_room(db, code, must_be_open=True)
    nickname = json_body().get("nickname")
    if not nicknames.is_valid(nickname):
        raise BadRequest("Choose one of the nicknames on the screen.")

    renamed = False
    for _ in range(20):
        try:
            _player_id, token = database.add_player(db, room["id"], nickname)
            break
        except sqlite3.IntegrityError:
            nickname = nicknames.reroll(database.nicknames_in_room(db, room["id"]))
            renamed = True
    else:
        raise BadRequest("The room is very busy. Try again.", 503)

    return jsonify(
        token=token,
        nickname=nickname,
        renamed=renamed,
        room={"code": room["code"], "status": room["status"], "openLevels": room["open_levels"], "attemptMode": room["attempt_mode"]},
    ), 201


@game.post("/api/me")
@limiter.limit(config_limit("RATE_BOARD"))
def who_am_i():
    """The player's current nickname (the teacher may have renamed them) and whether
    they've been removed. The token goes in the body, never the URL."""
    token = json_body().get("token")
    db = database.get_db()
    player = database.player_for_token(db, token) if isinstance(token, str) and len(token) < 200 else None
    if player is None:
        raise BadRequest("We don't recognise this player. Join the room again.", 403)
    return jsonify(nickname=player["nickname"], removed=bool(player["removed"]), roomCode=player["room_code"])


@game.post("/api/me/export.csv")
@limiter.limit(config_limit("RATE_EXPORT"), key_func=score_rate_key)
def export_my_results():
    """The player's own results in this room as CSV: every attempt, with a column
    saying which one counts on the board. The token goes in the body, never the URL.

    Works while the room is open or frozen; refused once it has closed or expired,
    and refused for a nickname the teacher has removed (SPEC.md 7).
    """
    token = json_body().get("token")
    db = database.get_db()
    player = database.player_for_token(db, token) if isinstance(token, str) and len(token) < 200 else None
    if player is None:
        raise BadRequest("We don't recognise this player. Join the room again.", 403)
    if player["removed"]:
        raise BadRequest("Your teacher has removed this nickname from the room, so there are no results to download.", 403)
    room = find_room(db, player["room_code"])
    if room["status"] == "closed":
        raise BadRequest("This room has closed, so its results can't be downloaded any more.", 409)

    rows = [[row["level"], row["attempt"], row["score"], round(row["time_ms"] / 1000),
             "yes" if row["counted"] else "no", row["created_at"]]
            for row in database.player_score_rows(db, player["id"], room["attempt_mode"])]
    filename = f"frontdesk-{room['code']}-{file_name_part(player['nickname'])}.csv"
    return csv_download(["level", "attempt", "score", "time_seconds", "counted", "submitted_at"], rows, filename)


# ---------------------------------------------------------------- scores

@game.post("/api/scores")
@limiter.limit(config_limit("RATE_SCORES"), key_func=score_rate_key)
def submit_score():
    """Submit one level result: token, level, score, timeMs, mistakeKeys and traits."""
    data = json_body()
    db = database.get_db()

    token = data.get("token")
    player = database.player_for_token(db, token) if isinstance(token, str) and len(token) < 200 else None
    if player is None:
        raise BadRequest("We don't recognise this player. Join the room again.", 403)
    if player["removed"]:
        raise BadRequest("Your teacher has removed this nickname from the room.", 403)
    room = find_room(db, player["room_code"], must_be_open=True)

    level = data.get("level")
    levels = {level["id"]: level for level in scenario_pack()["levels"]}
    if level not in levels:
        raise BadRequest("That level doesn't exist.")
    if level not in room["open_levels"]:
        raise BadRequest("That level isn't open in this room.", 409)

    score = whole_number(data.get("score"), "Score", 0, MAX_SCORE)
    time_ms = whole_number(data.get("timeMs"), "Time", 0, MAX_LEVEL_TIME_MS)
    if time_ms < current_app.config["MIN_LEVEL_TIME_MS"]:
        raise BadRequest("That was faster than the level can be played, so the score wasn't added.", 422)

    mistake_keys = data.get("mistakeKeys", [])
    if not isinstance(mistake_keys, list) or len(mistake_keys) > MAX_MISTAKE_KEYS:
        raise BadRequest("The list of mistakes wasn't understood.")
    key_pattern = re.compile(rf"^{re.escape(level)}:[A-Za-z0-9:_-]{{1,60}}$")
    if not all(isinstance(key, str) and key_pattern.match(key) for key in mistake_keys):
        raise BadRequest("The list of mistakes wasn't understood.")

    traits = check_traits(data.get("traits"), levels[level])

    attempt = database.add_score(db, player, level, score, time_ms, sorted(set(mistake_keys)), traits)
    counts = room["attempt_mode"] == "best" or attempt == 1
    return jsonify(attempt=attempt, counts=counts), 201


# ---------------------------------------------------------------- the board

def level_list():
    return scenario_pack()["levels"]


@game.get("/api/rooms/<code>/board")
@limiter.limit(config_limit("RATE_BOARD"))
def room_board(code):
    """The room's leaderboard right now (the fallback when the live stream is blocked)."""
    db = database.get_db()
    room = find_room(db, code)
    return jsonify(build_board(db, room, level_list()))


@game.get("/api/rooms/<code>/stream")
@limiter.limit(config_limit("RATE_BOARD"))
def room_stream(code):
    """A Server-Sent Events stream: sends the board whenever it changes.

    It checks the room's board_version every STREAM_INTERVAL seconds (a tiny
    query), rebuilds the board only when that changes, sends a keep-alive
    comment every 15 seconds, and ends after STREAM_MAX_SECONDS (the browser
    reconnects by itself).
    """
    room = find_room(database.get_db(), code)
    path = current_app.config["DATABASE"]
    interval = current_app.config["STREAM_INTERVAL"]
    max_seconds = current_app.config["STREAM_MAX_SECONDS"]
    levels = level_list()

    def events():
        connection = database.connect(path)
        try:
            yield "retry: 3000\n\n"
            started = last_sent = time.monotonic()
            last_version = None
            while time.monotonic() - started < max_seconds:
                current = database.get_room(connection, room["code"])
                version = (current["board_version"], current["status"])
                if version != last_version:
                    board = build_board(connection, current, levels)
                    yield f"event: board\ndata: {json.dumps(board)}\n\n"
                    last_version = version
                    last_sent = time.monotonic()
                    if current["status"] == "closed":
                        return
                elif time.monotonic() - last_sent > 15:
                    yield ": keep-alive\n\n"
                    last_sent = time.monotonic()
                time.sleep(interval)
        finally:
            connection.close()

    return Response(events(), mimetype="text/event-stream", headers={
        "Cache-Control": "no-cache",
        "X-Accel-Buffering": "no",  # tells nginx not to buffer the stream
    })
