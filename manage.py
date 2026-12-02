"""Small command-line helper for Front Desk.

    python manage.py init-db                      create the database (safe to run again)
    python manage.py hash-password                make ADMIN_PASSWORD_HASH for the teacher login
    python manage.py create-room [--levels level1,level2] [--first-attempt-only]
                                                  make a room and print its code
    python manage.py list-rooms                   show rooms and how many players each has
    python manage.py close-expired                close rooms older than 24 hours

The database is DATA_DIR/frontdesk.sqlite3 (DATA_DIR defaults to ./data).
"""

import argparse
import getpass
import sys

from werkzeug.security import generate_password_hash

from app import create_app
from app import db as database


def open_db():
    app = create_app()
    return app, database.connect(app.config["DATABASE"])


def init_db(_args):
    app = create_app()  # creating the app creates the tables
    print(f"Database ready: {app.config['DATABASE']}")


def hash_password(_args):
    password = getpass.getpass("New admin password: ")
    if len(password) < 12:
        sys.exit("Use at least 12 characters.")
    if password != getpass.getpass("Type it again: "):
        sys.exit("The passwords didn't match.")
    print("Put this in the ADMIN_PASSWORD_HASH environment variable:")
    print(generate_password_hash(password))


def create_room(args):
    app, db = open_db()
    level_ids = [level["id"] for level in app.config["SCENARIO_PACKS"][app.config["DEFAULT_SCENARIO"]]["levels"]]
    levels = args.levels.split(",") if args.levels else level_ids
    unknown = [level for level in levels if level not in level_ids]
    if unknown:
        sys.exit(f"Unknown levels: {', '.join(unknown)}. Choose from {', '.join(level_ids)}.")
    code = database.create_room(db, levels, "first" if args.first_attempt_only else "best")
    print(f"Room {code} is open for 24 hours. Levels: {', '.join(levels)}.")
    print(f"Projector board: /board/{code}")


def list_rooms(_args):
    _app, db = open_db()
    rows = db.execute(
        "SELECT rooms.code, rooms.status, rooms.expires_at, COUNT(players.id) AS players"
        " FROM rooms LEFT JOIN players ON players.room_id = rooms.id AND players.removed = 0"
        " GROUP BY rooms.id ORDER BY rooms.created_at DESC"
    ).fetchall()
    for row in rows:
        print(f"{row['code']}  {row['status']:<7} {row['players']:>3} players  closes {row['expires_at']}")
    if not rows:
        print("No rooms yet.")


def close_expired(_args):
    _app, db = open_db()
    database.close_expired_rooms(db)
    print("Expired rooms closed.")


def main():
    parser = argparse.ArgumentParser(description="Front Desk helper")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("init-db").set_defaults(run=init_db)
    commands.add_parser("hash-password").set_defaults(run=hash_password)
    room = commands.add_parser("create-room")
    room.add_argument("--levels", help="comma-separated level ids (default: all)")
    room.add_argument("--first-attempt-only", action="store_true", help="only each player's first attempt counts")
    room.set_defaults(run=create_room)
    commands.add_parser("list-rooms").set_defaults(run=list_rooms)
    commands.add_parser("close-expired").set_defaults(run=close_expired)
    args = parser.parse_args()
    args.run(args)


if __name__ == "__main__":
    main()
