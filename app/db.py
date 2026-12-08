"""All the SQL in one place (SPEC.md 9.3).

The database is one SQLite file in DATA_DIR. It holds only what SPEC.md 8
allows: room codes, nicknames, scores (with the points shown for each exam
trait), times, attempt numbers and timestamps.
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
    created_at  TEXT NOT NULL,
    trait1      INTEGER,                         -- points shown for each Activity 6 trait
    trait2      INTEGER,                         -- (exam-style estimate, SPEC.md 4.7);
    trait3      INTEGER                          -- NULL for scores sent before version 1.3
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


# Columns added after the first release, and how to add them to an older database.
ADDED_COLUMNS = [
    ("scores", "trait1", "INTEGER"),
    ("scores", "trait2", "INTEGER"),
    ("scores", "trait3", "INTEGER"),
]


def add_missing_columns(connection):
    """Bring a database made by an older version up to date. Existing rows get NULL."""
    for table, column, column_type in ADDED_COLUMNS:
        existing = {row["name"] for row in connection.execute(f"PRAGMA table_info({table})")}
        if column not in existing:
            connection.execute(f"ALTER TABLE {table} ADD COLUMN {column} {column_type}")


def init_db(path):
    """Create the tables if they aren't there. WAL mode lets board streams read while scores are written."""
    connection = connect(path)
    with connection:
        connection.execute("PRAGMA journal_mode = WAL")
        connection.executescript(SCHEMA)
        add_missing_columns(connection)
    connection.close()


def hash_token(token):
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


# ---------------------------------------------------------------- backups

BACKUP_PATTERN = "frontdesk-*.sqlite3"


def backup_database(db_path, backup_dir, keep_days=14, today=None):
    """Copy the database with SQLite's own backup command (safe while the app is
    running), as backup_dir/frontdesk-YYYY-MM-DD.sqlite3. Backups more than
    keep_days old are deleted. Returns the new backup's path."""
    from pathlib import Path

    today = today or now().date()
    backup_dir = Path(backup_dir)
    backup_dir.mkdir(parents=True, exist_ok=True)
    target = backup_dir / f"frontdesk-{today.isoformat()}.sqlite3"
    source = sqlite3.connect(db_path)
    destination = sqlite3.connect(target)
    try:
        source.backup(destination)
    finally:
        destination.close()
        source.close()

    for old in backup_dir.glob(BACKUP_PATTERN):
        try:
            day = datetime.strptime(old.stem.removeprefix("frontdesk-"), "%Y-%m-%d").date()
        except ValueError:
            continue  # not one of ours
        if (today - day).days >= keep_days:
            old.unlink()
    return target


def restore_database(backup_path, db_path):
    """Replace the database with a backup. Stop the app first. Checks the backup is sound."""
    check = sqlite3.connect(backup_path)
    try:
        result = check.execute("PRAGMA integrity_check").fetchone()[0]
        if result != "ok":
            raise ValueError(f"The backup failed SQLite's integrity check: {result}")
        destination = sqlite3.connect(db_path)
        try:
            check.backup(destination)
        finally:
            destination.close()
    finally:
        check.close()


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


def add_score(db, player, level, score, time_ms, mistake_keys, traits=None):
    """Save one level result. Returns the attempt number.

    traits is {1: points, 2: points, 3: points} for the exam-style estimate, or
    None if the game didn't send it.

    Mistakes are counted from each player's first attempt at a level only, so the
    teacher's summary reads as "18 of 27 players let Hours = 5 through".
    """
    attempt = attempts_so_far(db, player["id"], level) + 1
    with db:
        db.execute(
            "INSERT INTO scores (player_id, level, score, time_ms, attempt, created_at, trait1, trait2, trait3)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (player["id"], level, score, time_ms, attempt, to_text(now()), *trait_values(traits)),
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


def trait_values(traits):
    """(trait1, trait2, trait3) for the scores table."""
    traits = traits or {}
    return tuple(traits.get(trait) for trait in (1, 2, 3))


def traits_from_row(row):
    """{1: points, 2: points, 3: points} from a score row. NULL (an old score) counts as 0."""
    return {trait: row[f"trait{trait}"] or 0 for trait in (1, 2, 3)}


def counted_scores(db, room_id, attempt_mode):
    """See counted_score_rows. Returns plain dicts without score ids."""
    return [{key: row[key] for key in ("nickname", "level", "score", "time_ms", "traits")}
            for row in counted_score_rows(db, room_id, attempt_mode)]


def counted_order(attempt_mode):
    """How to sort one player's attempts at a level so the one that counts comes first.

    Best attempt mode: the highest score (a faster time breaks a tie).
    First attempt only: attempt 1.
    """
    return "s.attempt ASC" if attempt_mode == "first" else "s.score DESC, s.time_ms ASC, s.id ASC"


def counted_score_rows(db, room_id, attempt_mode):
    """The score that counts for each player and level (see counted_order).

    Each row has a traits dict for the exam-style estimate.
    """
    order = counted_order(attempt_mode)
    rows = db.execute(
        f"""
        SELECT score_id, player_id, nickname, level, score, time_ms, trait1, trait2, trait3 FROM (
            SELECT s.id AS score_id, p.id AS player_id, p.nickname, s.level, s.score, s.time_ms,
                   s.trait1, s.trait2, s.trait3,
                   ROW_NUMBER() OVER (PARTITION BY s.player_id, s.level ORDER BY {order}) AS pick
            FROM scores s JOIN players p ON p.id = s.player_id
            WHERE p.room_id = ? AND p.removed = 0
        ) WHERE pick = 1
        ORDER BY nickname, level
        """,
        (room_id,),
    )
    return [{**dict(row), "traits": traits_from_row(row)} for row in rows]


def player_score_rows(db, player_id, attempt_mode):
    """Every attempt one player has made, by level and attempt number.

    `counted` is 1 for the attempt the board uses under the room's attempt mode
    right now, and 0 for the others.
    """
    order = counted_order(attempt_mode)
    rows = db.execute(
        f"""
        SELECT s.level, s.attempt, s.score, s.time_ms, s.created_at,
               ROW_NUMBER() OVER (PARTITION BY s.level ORDER BY {order}) = 1 AS counted
        FROM scores s
        WHERE s.player_id = ?
        ORDER BY s.level, s.attempt
        """,
        (player_id,),
    )
    return [dict(row) for row in rows]


# ---------------------------------------------------------------- the teacher's dashboard

def list_rooms(db):
    """Every room, newest first, with how many players it has."""
    rows = db.execute(
        "SELECT rooms.*, COUNT(players.id) AS players FROM rooms"
        " LEFT JOIN players ON players.room_id = rooms.id AND players.removed = 0"
        " GROUP BY rooms.id ORDER BY rooms.created_at DESC, rooms.id DESC"
    ).fetchall()
    rooms = []
    for row in rows:
        room = dict(row)
        room["open_levels"] = [level for level in room["open_levels"].split(",") if level]
        if is_expired(room):
            room["status"] = "closed"
        rooms.append(room)
    return rooms


def update_room(db, code, open_levels=None, attempt_mode=None):
    """Change a room's open levels and/or attempt mode."""
    with db:
        if open_levels is not None:
            db.execute("UPDATE rooms SET open_levels = ? WHERE code = ?", (",".join(open_levels), code))
        if attempt_mode is not None:
            db.execute("UPDATE rooms SET attempt_mode = ? WHERE code = ?", (attempt_mode, code))
        db.execute("UPDATE rooms SET board_version = board_version + 1 WHERE code = ?", (code,))


def clear_room(db, room_id):
    """Delete every score and mistake count in a room. Players stay, so nobody has to join again."""
    with db:
        db.execute("DELETE FROM scores WHERE player_id IN (SELECT id FROM players WHERE room_id = ?)", (room_id,))
        db.execute("DELETE FROM mistakes WHERE room_id = ?", (room_id,))
        bump_board(db, room_id)


def room_players(db, room_id):
    rows = db.execute(
        "SELECT id, nickname, created_at FROM players WHERE room_id = ? AND removed = 0 ORDER BY nickname",
        (room_id,),
    )
    return [dict(row) for row in rows]


def room_scores(db, room_id):
    """Every attempt in the room, newest first."""
    rows = db.execute(
        "SELECT s.id, s.player_id, p.nickname, s.level, s.score, s.time_ms, s.attempt, s.created_at"
        " FROM scores s JOIN players p ON p.id = s.player_id"
        " WHERE p.room_id = ? AND p.removed = 0 ORDER BY s.created_at DESC, s.id DESC",
        (room_id,),
    )
    return [dict(row) for row in rows]


def room_mistakes(db, room_id):
    rows = db.execute("SELECT level, mistake_key, count FROM mistakes WHERE room_id = ? ORDER BY count DESC", (room_id,))
    return [dict(row) for row in rows]


def players_per_level(db, room_id):
    """How many players have played each level (the "of 27" in "18 of 27")."""
    rows = db.execute(
        "SELECT s.level, COUNT(DISTINCT s.player_id) AS players FROM scores s"
        " JOIN players p ON p.id = s.player_id WHERE p.room_id = ? AND p.removed = 0 GROUP BY s.level",
        (room_id,),
    )
    return {row["level"]: row["players"] for row in rows}


def get_player(db, player_id):
    row = db.execute(
        "SELECT players.*, rooms.code AS room_code FROM players JOIN rooms ON rooms.id = players.room_id WHERE players.id = ?",
        (player_id,),
    ).fetchone()
    return dict(row) if row else None


def rename_player(db, player_id, room_id, nickname):
    """Raises sqlite3.IntegrityError if someone in the room already has that nickname."""
    with db:
        db.execute("UPDATE players SET nickname = ? WHERE id = ?", (nickname, player_id))
        bump_board(db, room_id)


def remove_player(db, player_id, room_id):
    """Take a player off the board. Their token stops working."""
    with db:
        db.execute("UPDATE players SET removed = 1 WHERE id = ?", (player_id,))
        bump_board(db, room_id)


def get_score(db, score_id):
    row = db.execute(
        "SELECT s.*, p.room_id FROM scores s JOIN players p ON p.id = s.player_id WHERE s.id = ?", (score_id,)
    ).fetchone()
    return dict(row) if row else None


def delete_score(db, score_id, room_id):
    with db:
        db.execute("DELETE FROM scores WHERE id = ?", (score_id,))
        bump_board(db, room_id)
