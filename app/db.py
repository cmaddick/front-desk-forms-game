"""All the SQL in one place (SPEC.md 9.3).

The database is one SQLite file in DATA_DIR. It holds only what SPEC.md 8
allows: room codes, nicknames, scores, times, attempt numbers and timestamps.
Each player also has a token hash: a random value that lets their browser
submit scores, which says nothing about who they are.

Open it by hand with:  sqlite3 data/frontdesk.sqlite3
"""

import hashlib
import secrets
import sqlite3
from datetime import datetime, timedelta, timezone

from flask import current_app, g

ROOM_LIFETIME = timedelta(hours=24)  # rooms close on their own after this (SPEC.md 7)
ROOM_CODE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ"  # no I or O, which look like 1 and 0

SCHEMA = """
CREATE TABLE IF NOT EXISTS rooms (
    id            INTEGER PRIMARY KEY,
    code          TEXT NOT NULL UNIQUE,          -- such as CK-4821
    created_at    TEXT NOT NULL,                 -- ISO 8601, UTC
    expires_at    TEXT NOT NULL,
    status        TEXT NOT NULL CHECK (status IN ('open', 'frozen', 'closed')),
    attempt_mode  TEXT NOT NULL CHECK (attempt_mode IN ('best', 'first')),
    open_levels   TEXT NOT NULL,                 -- comma-separated level ids, such as level1,level2
    board_version INTEGER NOT NULL DEFAULT 0     -- goes up whenever the board changes
);

CREATE TABLE IF NOT EXISTS players (
    id          INTEGER PRIMARY KEY,
    room_id     INTEGER NOT NULL REFERENCES rooms (id) ON DELETE CASCADE,
    nickname    TEXT NOT NULL,
    token_hash  TEXT NOT NULL UNIQUE,            -- SHA-256 of the player's token, never the token
    created_at  TEXT NOT NULL,
    removed     INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS players_unique_nickname ON players (room_id, nickname) WHERE removed = 0;

CREATE TABLE IF NOT EXISTS scores (
    id          INTEGER PRIMARY KEY,
    player_id   INTEGER NOT NULL REFERENCES players (id) ON DELETE CASCADE,
    level       TEXT NOT NULL,
    score       INTEGER NOT NULL,
    time_ms     INTEGER NOT NULL,
    attempt     INTEGER NOT NULL,
    created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS scores_by_player_level ON scores (player_id, level);

CREATE TABLE IF NOT EXISTS mistakes (
    room_id      INTEGER NOT NULL REFERENCES rooms (id) ON DELETE CASCADE,
    level        TEXT NOT NULL,
    mistake_key  TEXT NOT NULL,
    count        INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (room_id, level, mistake_key)
);
"""


# ---------------------------------------------------------------- connections

def now():
    """The current time in UTC."""
    return datetime.now(timezone.utc)


def to_text(moment):
    return moment.isoformat(timespec="seconds")


def connect(path):
    """Open the database. Each request (and each live board stream) gets its own connection."""
    connection = sqlite3.connect(path, timeout=10)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    connection.execute("PRAGMA busy_timeout = 5000")
    return connection


def get_db():
    """The connection for this request."""
    if "db" not in g:
        g.db = connect(current_app.config["DATABASE"])
    return g.db


def close_db(exception=None):
    connection = g.pop("db", None)
    if connection is not None:
        connection.close()


def init_db(path):
    """Create the tables if they aren't there. WAL mode lets board streams read while scores are written."""
    connection = connect(path)
    with connection:
        connection.execute("PRAGMA journal_mode = WAL")
        connection.executescript(SCHEMA)
    connection.close()


def hash_token(token):
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


# ---------------------------------------------------------------- rooms

def new_room_code(db):
    """A short code nobody else is using, such as CK-4821."""
    while True:
        letters = "".join(secrets.choice(ROOM_CODE_LETTERS) for _ in range(2))
        code = f"{letters}-{secrets.randbelow(10000):04d}"
        if db.execute("SELECT 1 FROM rooms WHERE code = ?", (code,)).fetchone() is None:
            return code


def create_room(db, open_levels, attempt_mode="best"):
    """Create an open room. Returns its code."""
    code = new_room_code(db)
    created = now()
    with db:
        db.execute(
            "INSERT INTO rooms (code, created_at, expires_at, status, attempt_mode, open_levels)"
            " VALUES (?, ?, ?, 'open', ?, ?)",
            (code, to_text(created), to_text(created + ROOM_LIFETIME), attempt_mode, ",".join(open_levels)),
        )
    return code


def close_expired_rooms(db):
    """Close every room that has passed its expiry time."""
    with db:
        db.execute(
            "UPDATE rooms SET status = 'closed', board_version = board_version + 1"
            " WHERE status != 'closed' AND expires_at <= ?",
            (to_text(now()),),
        )


def is_expired(room):
    return room["expires_at"] <= to_text(now())


def get_room(db, code):
    """A room by its code, as a dict, or None. An expired room comes back as closed.

    This only reads, so the many live board streams never compete to write.
    """
    row = db.execute("SELECT * FROM rooms WHERE code = ?", (code,)).fetchone()
    if row is None:
        return None
    room = dict(row)
    room["open_levels"] = [level for level in room["open_levels"].split(",") if level]
    if is_expired(room):
        room["status"] = "closed"
    return room


def set_room_status(db, code, status):
    with db:
        db.execute("UPDATE rooms SET status = ?, board_version = board_version + 1 WHERE code = ?", (status, code))


def bump_board(db, room_id):
    """Tell board streams something changed."""
    db.execute("UPDATE rooms SET board_version = board_version + 1 WHERE id = ?", (room_id,))


# ---------------------------------------------------------------- players

def nicknames_in_room(db, room_id):
    rows = db.execute("SELECT nickname FROM players WHERE room_id = ? AND removed = 0", (room_id,))
    return {row["nickname"] for row in rows}


def add_player(db, room_id, nickname):
    """Add a player. Returns (player id, token). Raises sqlite3.IntegrityError if the nickname is taken."""
    token = secrets.token_urlsafe(32)
    with db:
        cursor = db.execute(
            "INSERT INTO players (room_id, nickname, token_hash, created_at) VALUES (?, ?, ?, ?)",
            (room_id, nickname, hash_token(token), to_text(now())),
        )
        bump_board(db, room_id)
    return cursor.lastrowid, token


def player_for_token(db, token):
    """The player (with their room) that owns this token, or None."""
    row = db.execute(
        "SELECT players.id, players.nickname, players.removed, players.room_id, rooms.code AS room_code"
        " FROM players JOIN rooms ON rooms.id = players.room_id WHERE players.token_hash = ?",
        (hash_token(token),),
    ).fetchone()
    return dict(row) if row else None


# ---------------------------------------------------------------- scores

def attempts_so_far(db, player_id, level):
    row = db.execute("SELECT COUNT(*) AS n FROM scores WHERE player_id = ? AND level = ?", (player_id, level)).fetchone()
    return row["n"]


def add_score(db, player, level, score, time_ms, mistake_keys):
    """Save one level result. Returns the attempt number.

    Mistakes are counted from each player's first attempt at a level only, so the
    teacher's summary reads as "18 of 27 players let Hours = 5 through".
    """
    attempt = attempts_so_far(db, player["id"], level) + 1
    with db:
        db.execute(
            "INSERT INTO scores (player_id, level, score, time_ms, attempt, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (player["id"], level, score, time_ms, attempt, to_text(now())),
        )
        if attempt == 1:
            for key in mistake_keys:
                db.execute(
                    "INSERT INTO mistakes (room_id, level, mistake_key, count) VALUES (?, ?, ?, 1)"
                    " ON CONFLICT (room_id, level, mistake_key) DO UPDATE SET count = count + 1",
                    (player["room_id"], level, key),
                )
        bump_board(db, player["room_id"])
    return attempt


def counted_scores(db, room_id, attempt_mode):
    """The score that counts for each player and level.

    Best attempt mode: the highest score (a faster time breaks a tie).
    First attempt only: attempt 1.
    """
    order = "s.attempt ASC" if attempt_mode == "first" else "s.score DESC, s.time_ms ASC, s.id ASC"
    rows = db.execute(
        f"""
        SELECT nickname, level, score, time_ms FROM (
            SELECT p.nickname, s.level, s.score, s.time_ms,
                   ROW_NUMBER() OVER (PARTITION BY s.player_id, s.level ORDER BY {order}) AS pick
            FROM scores s JOIN players p ON p.id = s.player_id
            WHERE p.room_id = ? AND p.removed = 0
        ) WHERE pick = 1
        """,
        (room_id,),
    )
    return [dict(row) for row in rows]
