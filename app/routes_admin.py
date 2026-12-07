"""The teacher's dashboard (SPEC.md 7): log in, create and control rooms, moderate
players and scores, export results and see the most common mistakes.

Security (SPEC.md 8):
- One admin password, stored as a hash in ADMIN_PASSWORD_HASH (make it with
  `python manage.py hash-password`). Login attempts are rate-limited.
- After logging in, Flask's signed session cookie says so. It is HttpOnly,
  SameSite=Strict and (unless testing locally over plain http) Secure.
- Every admin call that changes something must send JSON from our own page:
  other sites can't send JSON with the teacher's cookie, so they can't make
  changes behind the teacher's back.
"""

import csv
import io
import sqlite3
from functools import wraps
from urllib.parse import urlsplit

from flask import Blueprint, Response, current_app, jsonify, render_template, request, session
from werkzeug.security import check_password_hash

from app import db as database
from app import exam_marks
from app import nicknames
from app.extensions import limiter

admin = Blueprint("admin", __name__)

ACTIONS = {"freeze": "frozen", "reopen": "open", "close": "closed"}


class AdminError(Exception):
    """A refused admin request, with a message for the teacher."""

    def __init__(self, message, status=400):
        super().__init__(message)
        self.message = message
        self.status = status


@admin.errorhandler(AdminError)
def admin_error(error):
    return jsonify(error=error.message), error.status


# ---------------------------------------------------------------- guards

def same_origin():
    """True unless the request plainly came from another site."""
    origin = request.headers.get("Origin")
    if not origin:
        return True  # same-origin GETs and older browsers send no Origin
    public = current_app.config.get("PUBLIC_ORIGIN")
    if public and origin.rstrip("/") == public:
        return True
    return urlsplit(origin).netloc == request.host


@admin.before_request
def guard_changes():
    """Changes must be JSON from our own page (this blocks cross-site form posts)."""
    if request.method in ("POST", "PATCH", "DELETE", "PUT"):
        if not same_origin():
            raise AdminError("That request came from another site, so it was refused.", 403)
        if request.method != "DELETE" and not request.is_json:
            raise AdminError("Admin changes must be sent as JSON.", 415)


def admin_required(view):
    """Only a logged-in teacher can use this route."""

    @wraps(view)
    def wrapped(*args, **kwargs):
        if not session.get("admin"):
            raise AdminError("Please log in again.", 401)
        return view(*args, **kwargs)

    return wrapped


# ---------------------------------------------------------------- helpers

def scenario_pack():
    return current_app.config["SCENARIO_PACKS"][current_app.config["DEFAULT_SCENARIO"]]


def level_ids():
    return [level["id"] for level in scenario_pack()["levels"]]


def find_room(db, code):
    room = database.get_room(db, str(code).upper())
    if room is None:
        raise AdminError("There's no room with that code.", 404)
    return room


def check_levels(value):
    if not isinstance(value, list) or not value or not all(isinstance(v, str) for v in value):
        raise AdminError("Choose at least one level.")
    unknown = [v for v in value if v not in level_ids()]
    if unknown:
        raise AdminError(f"Unknown level: {', '.join(unknown)}.")
    return [level for level in level_ids() if level in value]  # keep the pack's order


def check_attempt_mode(value):
    if value not in ("best", "first"):
        raise AdminError("Attempt mode must be best or first.")
    return value


def mistake_labels():
    """What each mistake key means, in words, from the scenario pack."""
    labels = {}
    for level in scenario_pack()["levels"]:
        for item in level.get("queue", {}).get("pool", []):
            if item.get("mistakeLabel"):
                labels[f"{level['id']}:{item['id']}"] = item["mistakeLabel"]
        for check in level["designChecks"]:
            labels[f"{level['id']}:design:{check['id']}"] = f"lost design marks for “{check['label']}”"
        labels[f"{level['id']}:existingChanged"] = "changed an existing record (Data Entry left at No)"
    return labels


def mistake_summary(db, room):
    """Most common mistakes per level: [{label, count, of}], from each player's first attempt."""
    labels = mistake_labels()
    played = database.players_per_level(db, room["id"])
    summary = {}
    for row in database.room_mistakes(db, room["id"]):
        summary.setdefault(row["level"], []).append({
            "key": row["mistake_key"],
            "label": labels.get(row["mistake_key"], row["mistake_key"]),
            "count": row["count"],
            "of": played.get(row["level"], 0),
        })
    return summary


def open_levels(room):
    """The pack's levels that are open in this room, in the pack's order."""
    return [level for level in scenario_pack()["levels"] if level["id"] in room["open_levels"]]


def player_estimates(db, room, counted):
    """Each player's total points and Activity 6 estimate (SPEC.md 4.7), in nickname order.

    counted: the room's counted score rows. Only open levels count, as on the board.
    """
    levels = open_levels(room)
    players = {p["nickname"]: {"points": 0, "evidence": {}} for p in database.room_players(db, room["id"])}
    for row in counted:
        player = players.get(row["nickname"])
        if player is None or row["level"] not in room["open_levels"]:
            continue
        player["points"] += row["score"]
        player["evidence"][row["level"]] = row["traits"]
    estimates = []
    for nickname, player in players.items():
        estimate = exam_marks.estimate(levels, player["evidence"])
        estimates.append({
            "nickname": nickname,
            "points": player["points"],
            "levelsPlayed": len(player["evidence"]),
            "mark": estimate["mark"],
            "band": estimate["band"],
            "traits": estimate["traits"],
        })
    return estimates


def room_json(room):
    return {
        "code": room["code"],
        "status": room["status"],
        "attemptMode": room["attempt_mode"],
        "openLevels": room["open_levels"],
        "createdAt": room["created_at"],
        "expiresAt": room["expires_at"],
    }


# ---------------------------------------------------------------- pages and login

@admin.get("/admin")
def dashboard_page():
    """The dashboard page. It shows the login form until the teacher logs in."""
    return render_template("admin.html")


@admin.get("/api/admin/session")
def session_state():
    """Is the teacher logged in? Also says whether an admin password has been set up."""
    return jsonify(
        loggedIn=bool(session.get("admin")),
        configured=bool(current_app.config.get("ADMIN_PASSWORD_HASH")),
        levels=[{"id": l["id"], "number": l["number"], "title": l["title"]} for l in scenario_pack()["levels"]],
        defaultAttemptMode=current_app.config["DEFAULT_ATTEMPT_MODE"],
    )


@admin.post("/api/admin/login")
@limiter.limit(lambda: current_app.config["RATE_LOGIN"])
def login():
    """Log in with the admin password."""
    password_hash = current_app.config.get("ADMIN_PASSWORD_HASH")
    if not password_hash:
        raise AdminError("No admin password has been set up. Run python manage.py hash-password and set ADMIN_PASSWORD_HASH.", 503)
    password = (request.get_json(silent=True) or {}).get("password")
    if not isinstance(password, str) or not check_password_hash(password_hash, password):
        current_app.logger.warning("Failed admin login")  # no IP address in the logs (SPEC.md 8)
        raise AdminError("That password isn't right.", 401)
    session.clear()
    session["admin"] = True
    session.permanent = True
    return jsonify(loggedIn=True)


@admin.post("/api/admin/logout")
def logout():
    session.clear()
    return jsonify(loggedIn=False)


# ---------------------------------------------------------------- rooms

@admin.get("/api/admin/rooms")
@admin_required
def list_rooms():
    """Every room, newest first."""
    rooms = database.list_rooms(database.get_db())
    return jsonify(rooms=[{**room_json(room), "players": room["players"]} for room in rooms])


@admin.post("/api/admin/rooms")
@admin_required
def create_room():
    """Create a room: { openLevels: [...], attemptMode: 'best' | 'first' }."""
    data = request.get_json(silent=True) or {}
    levels = check_levels(data.get("openLevels", level_ids()))
    mode = check_attempt_mode(data.get("attemptMode", current_app.config["DEFAULT_ATTEMPT_MODE"]))
    db = database.get_db()
    code = database.create_room(db, levels, mode)
    return jsonify(room=room_json(database.get_room(db, code))), 201


@admin.get("/api/admin/rooms/<code>")
@admin_required
def room_detail(code):
    """Everything the dashboard shows for one room."""
    db = database.get_db()
    room = find_room(db, code)
    counted_rows = database.counted_score_rows(db, room["id"], room["attempt_mode"])
    counted = {row["score_id"] for row in counted_rows}
    scores = database.room_scores(db, room["id"])
    return jsonify(
        room=room_json(room),
        players=[{"id": p["id"], "nickname": p["nickname"], "joinedAt": p["created_at"]} for p in database.room_players(db, room["id"])],
        scores=[{
            "id": s["id"], "playerId": s["player_id"], "nickname": s["nickname"], "level": s["level"], "score": s["score"],
            "timeMs": s["time_ms"], "attempt": s["attempt"], "createdAt": s["created_at"], "counts": s["id"] in counted,
        } for s in scores],
        mistakes=mistake_summary(db, room),
        estimates=player_estimates(db, room, counted_rows),
        estimateMax=exam_marks.ACTIVITY_MAX,
    )


@admin.patch("/api/admin/rooms/<code>")
@admin_required
def change_room(code):
    """Freeze, reopen, close or clear a room, or change its settings.

    { action: 'freeze' | 'reopen' | 'close' | 'clear' } or { openLevels: [...], attemptMode: ... }
    """
    db = database.get_db()
    room = find_room(db, code)
    data = request.get_json(silent=True) or {}
    action = data.get("action")
    if action is not None:
        if action == "clear":
            database.clear_room(db, room["id"])
        elif action in ACTIONS:
            if action == "reopen" and database.is_expired(room):
                raise AdminError("This room is more than 24 hours old, so it can't be reopened. Create a new room.", 409)
            database.set_room_status(db, room["code"], ACTIONS[action])
        else:
            raise AdminError("Unknown action.")
    else:
        levels = check_levels(data["openLevels"]) if "openLevels" in data else None
        mode = check_attempt_mode(data["attemptMode"]) if "attemptMode" in data else None
        if levels is None and mode is None:
            raise AdminError("Nothing to change.")
        database.update_room(db, room["code"], levels, mode)
    return jsonify(room=room_json(database.get_room(db, room["code"])))


def safe_csv(value):
    """Stop a spreadsheet treating a cell as a formula."""
    text = str(value)
    return f"'{text}" if text[:1] in ("=", "+", "-", "@") else text


@admin.get("/api/admin/rooms/<code>/export.csv")
@admin_required
def export_csv(code):
    """The room's results as CSV.

    One row per player and level: nickname, level, score, time and the points
    shown for each exam trait. Then one "overall" row per player with their
    total points and Activity 6 estimate (out of 14) and band. Nothing else is
    stored to export.
    """
    db = database.get_db()
    room = find_room(db, code)
    counted = database.counted_score_rows(db, room["id"], room["attempt_mode"])
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["nickname", "level", "score", "time_seconds", "trait1_interface",
                     "trait2_criteria_calculations", "trait3_validation_automation",
                     "activity6_estimate_out_of_14", "activity6_band"])
    for row in counted:
        traits = row["traits"]
        writer.writerow([safe_csv(row["nickname"]), row["level"], row["score"], round(row["time_ms"] / 1000),
                         traits[1], traits[2], traits[3], "", ""])
    for player in player_estimates(db, room, counted):
        shown = {t["trait"]: t["earned"] for t in player["traits"]}
        writer.writerow([safe_csv(player["nickname"]), "overall", player["points"], "",
                         shown.get(1, ""), shown.get(2, ""), shown.get(3, ""), player["mark"], player["band"]])
    filename = f"frontdesk-{room['code']}.csv"
    return Response(output.getvalue(), mimetype="text/csv", headers={"Content-Disposition": f'attachment; filename="{filename}"'})


# ---------------------------------------------------------------- moderation

@admin.patch("/api/admin/players/<int:player_id>")
@admin_required
def rename_player(player_id):
    """Give a player a different generated nickname: { nickname }."""
    db = database.get_db()
    player = database.get_player(db, player_id)
    if player is None or player["removed"]:
        raise AdminError("That player isn't in the room any more.", 404)
    nickname = (request.get_json(silent=True) or {}).get("nickname")
    if not nicknames.is_valid(nickname):
        raise AdminError("Choose one of the suggested nicknames.")
    try:
        database.rename_player(db, player_id, player["room_id"], nickname)
    except sqlite3.IntegrityError:
        raise AdminError("Someone in this room already has that nickname.", 409) from None
    return jsonify(id=player_id, nickname=nickname)


@admin.delete("/api/admin/players/<int:player_id>")
@admin_required
def remove_player(player_id):
    """Remove a player from the room. Their scores leave the board and their browser can't send more."""
    db = database.get_db()
    player = database.get_player(db, player_id)
    if player is None or player["removed"]:
        raise AdminError("That player isn't in the room any more.", 404)
    database.remove_player(db, player_id, player["room_id"])
    return jsonify(removed=player_id)


@admin.delete("/api/admin/scores/<int:score_id>")
@admin_required
def delete_score(score_id):
    """Delete one score."""
    db = database.get_db()
    score = database.get_score(db, score_id)
    if score is None:
        raise AdminError("That score has already gone.", 404)
    database.delete_score(db, score_id, score["room_id"])
    return jsonify(deleted=score_id)
