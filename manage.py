"""Small command-line helper for Front Desk.

    python manage.py init-db                      create the database (safe to run again)
    python manage.py hash-password                make ADMIN_PASSWORD_HASH for the teacher login
    python manage.py create-room [--levels level1,level2] [--first-attempt-only]
                                                  make a room and print its code
    python manage.py list-rooms                   show rooms and how many players each has
    python manage.py close-expired                close rooms older than 24 hours
    python manage.py check-packs                  check every scenario pack in scenarios/
    python manage.py backup [--dir DIR] [--keep 14]
                                                  back up the database (safe while running); keeps 14 days
    python manage.py restore FILE                 replace the database with a backup (stop the app first)

The database is DATA_DIR/frontdesk.sqlite3 (DATA_DIR defaults to ./data).
Backups go to DATA_DIR/backups unless --dir says otherwise.
"""

import argparse
import getpass
import sys
from pathlib import Path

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


def check_packs(_args):
    from app.scenarios import load_all_packs

    packs, problems = load_all_packs()
    for pack_id in packs:
        print(f"OK: {pack_id}")
    for file_name, messages in problems.items():
        print(f"PROBLEMS in {file_name}:")
        for message in messages:
            print(f"  - {message}")
    if problems:
        sys.exit(1)


def backup(args):
    app = create_app()
    target_dir = args.dir or str(Path(app.config["DATABASE"]).parent / "backups")
    path = database.backup_database(app.config["DATABASE"], target_dir, keep_days=args.keep)
    print(f"Backed up to {path} (keeping {args.keep} days).")


def restore(args):
    app = create_app()
    if not args.yes:
        answer = input(f"Replace {app.config['DATABASE']} with {args.file}? Stop the app first. Type yes: ")
        if answer.strip().lower() != "yes":
            sys.exit("Nothing changed.")
    database.restore_database(args.file, app.config["DATABASE"])
    print("Restored. Start the app again.")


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
    commands.add_parser("check-packs").set_defaults(run=check_packs)
    backup_parser = commands.add_parser("backup")
    backup_parser.add_argument("--dir", help="where to put backups (default: DATA_DIR/backups)")
    backup_parser.add_argument("--keep", type=int, default=14, help="days of backups to keep (default 14)")
    backup_parser.set_defaults(run=backup)
    restore_parser = commands.add_parser("restore")
    restore_parser.add_argument("file", help="the backup file to restore")
    restore_parser.add_argument("--yes", action="store_true", help="don't ask for confirmation")
    restore_parser.set_defaults(run=restore)
    args = parser.parse_args()
    args.run(args)


if __name__ == "__main__":
    main()
