"""Deployment pack checks (SPEC.md 8, 9 and 11): backups, logging, the stored data,
and the Docker, Compose, Gunicorn and nginx files."""

import logging
import re
import sqlite3
from datetime import date
from pathlib import Path

import pytest

from app import create_app
from app import db as database

REPO = Path(__file__).resolve().parent.parent


def read(name):
    return (REPO / name).read_text(encoding="utf-8")


# ------------------------------------------------------------------ what the database stores

ALLOWED_COLUMNS = {
    # SPEC.md 8: room code, nickname, level, score (with points for each exam trait), time taken,
    # attempt number and timestamps, plus the room settings and a random token hash that says nothing about the student.
    "rooms": {"id", "code", "created_at", "expires_at", "status", "attempt_mode", "open_levels", "board_version"},
    "players": {"id", "room_id", "nickname", "token_hash", "created_at", "removed"},
    "scores": {"id", "player_id", "level", "score", "time_ms", "attempt", "created_at", "trait1", "trait2", "trait3"},
    "mistakes": {"room_id", "level", "mistake_key", "count"},
}


def test_only_the_data_in_spec_section_8_is_stored(tmp_path):
    path = tmp_path / "db.sqlite3"
    database.init_db(path)
    connection = sqlite3.connect(path)
    tables = {row[0] for row in connection.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
    assert tables == set(ALLOWED_COLUMNS)
    for table, allowed in ALLOWED_COLUMNS.items():
        columns = {row[1] for row in connection.execute(f"PRAGMA table_info({table})")}
        assert columns == allowed, table
    connection.close()


def test_an_older_database_gets_the_new_columns(tmp_path):
    """A database made by version 1.2 or earlier (no trait columns) is brought up to date at start-up."""
    path = tmp_path / "old.sqlite3"
    connection = sqlite3.connect(path)
    connection.executescript(database.SCHEMA.split("CREATE TABLE IF NOT EXISTS scores")[0])  # rooms and players
    connection.execute(
        "CREATE TABLE scores (id INTEGER PRIMARY KEY, player_id INTEGER NOT NULL, level TEXT NOT NULL,"
        " score INTEGER NOT NULL, time_ms INTEGER NOT NULL, attempt INTEGER NOT NULL, created_at TEXT NOT NULL)"
    )
    connection.execute("INSERT INTO scores (player_id, level, score, time_ms, attempt, created_at) VALUES (1, 'level1', 80, 60000, 1, 'now')")
    connection.commit()
    connection.close()

    database.init_db(path)
    database.init_db(path)  # running it again changes nothing

    connection = sqlite3.connect(path)
    columns = {row[1] for row in connection.execute("PRAGMA table_info(scores)")}
    assert columns == ALLOWED_COLUMNS["scores"]
    assert connection.execute("SELECT score, trait1 FROM scores").fetchone() == (80, None)
    connection.close()


# ------------------------------------------------------------------ backups

def make_database(tmp_path):
    path = tmp_path / "frontdesk.sqlite3"
    database.init_db(path)
    connection = database.connect(path)
    database.create_room(connection, ["level1"])
    connection.close()
    return path


def test_backup_copies_the_database_and_keeps_14_days(tmp_path):
    path = make_database(tmp_path)
    backups = tmp_path / "backups"
    backups.mkdir()
    for day in ["2026-11-01", "2026-11-18", "2026-11-19", "2026-12-01"]:
        (backups / f"frontdesk-{day}.sqlite3").write_bytes(b"old")
    (backups / "notes.txt").write_text("not a backup")

    target = database.backup_database(path, backups, keep_days=14, today=date(2026, 12, 2))

    assert target.name == "frontdesk-2026-12-02.sqlite3"
    kept = sorted(p.name for p in backups.iterdir())
    assert kept == ["frontdesk-2026-11-19.sqlite3", "frontdesk-2026-12-01.sqlite3", "frontdesk-2026-12-02.sqlite3", "notes.txt"]
    copy = sqlite3.connect(target)
    assert copy.execute("SELECT COUNT(*) FROM rooms").fetchone()[0] == 1
    copy.close()


def test_restore_replaces_the_database(tmp_path):
    path = make_database(tmp_path)
    backup = database.backup_database(path, tmp_path / "backups")
    connection = database.connect(path)
    database.create_room(connection, ["level2"])
    connection.close()

    database.restore_database(backup, path)

    connection = database.connect(path)
    assert connection.execute("SELECT COUNT(*) FROM rooms").fetchone()[0] == 1
    connection.close()


def test_restore_refuses_a_broken_backup(tmp_path):
    path = make_database(tmp_path)
    broken = tmp_path / "broken.sqlite3"
    broken.write_bytes(b"this is not a database")
    with pytest.raises(sqlite3.DatabaseError):
        database.restore_database(broken, path)


# ------------------------------------------------------------------ logging

def test_log_file_is_rotated_and_kept_for_log_retention_days(tmp_path, monkeypatch):
    from logging.handlers import TimedRotatingFileHandler

    monkeypatch.setenv("LOG_RETENTION_DAYS", "5")
    app = create_app({"DATABASE": str(tmp_path / "frontdesk.sqlite3")})
    handlers = [h for h in app.logger.handlers if isinstance(h, TimedRotatingFileHandler)]
    assert len(handlers) == 1
    assert handlers[0].backupCount == 5
    assert Path(handlers[0].baseFilename) == tmp_path / "logs" / "frontdesk.log"
    create_app({"DATABASE": str(tmp_path / "frontdesk.sqlite3")})  # a second app doesn't add a second file
    remaining = [h for h in app.logger.handlers if isinstance(h, TimedRotatingFileHandler)]
    assert len(remaining) == 1
    for handler in remaining:  # tidy up so later tests don't write to this file
        app.logger.removeHandler(handler)
        handler.close()


def test_no_ip_addresses_in_app_logs(tmp_path, caplog):
    app = create_app({"TESTING": True, "DATABASE": str(tmp_path / "db.sqlite3"), "ADMIN_PASSWORD_HASH": "x"})
    client = app.test_client()
    with caplog.at_level(logging.INFO):
        client.post("/api/admin/login", json={"password": "wrong"}, environ_base={"REMOTE_ADDR": "203.0.113.77"})
        client.get("/api/rooms/ZZ-0000/board", environ_base={"REMOTE_ADDR": "203.0.113.77"})
    assert "203.0.113.77" not in caplog.text
    assert "Failed admin login" in caplog.text


# ------------------------------------------------------------------ the deployment files

def test_gunicorn_runs_one_threaded_worker_without_an_access_log():
    config = read("gunicorn.conf.py")
    assert re.search(r"^workers = 1$", config, re.M)
    assert re.search(r'^worker_class = "gthread"$', config, re.M)
    assert re.search(r"^threads = \d{2,}$", config, re.M)
    assert re.search(r"^accesslog = None$", config, re.M)


def test_dockerfile():
    dockerfile = read("Dockerfile")
    assert dockerfile.startswith("# Front Desk") and "FROM python:3" in dockerfile and "-slim" in dockerfile
    assert "USER frontdesk" in dockerfile
    assert "HEALTHCHECK" in dockerfile and "/healthz" in dockerfile
    assert 'CMD ["gunicorn", "--config", "gunicorn.conf.py"' in dockerfile
    assert "--debug" not in dockerfile


def test_compose_keeps_the_app_separate():
    compose = read("docker-compose.yml")
    assert '"127.0.0.1:8085:8000"' in compose  # only nginx on the same server can reach it
    assert "frontdesk-data:/data" in compose
    assert "env_file: frontdesk.env" in compose
    assert "external" not in compose  # no shared networks or volumes


def test_requirements_are_pinned():
    for name in ["requirements.txt", "requirements-dev.txt"]:
        for line in read(name).splitlines():
            line = line.strip()
            if line and not line.startswith("#") and not line.startswith("-r"):
                assert re.fullmatch(r"[A-Za-z0-9_.-]+==[0-9][0-9A-Za-z.]*", line), line


def test_nginx_example():
    config = read("deploy/nginx-frontdesk.conf")
    stream = config.split("location ~ ^/api/rooms/[^/]+/stream$", 1)[1]
    assert "proxy_buffering off;" in stream
    assert "proxy_read_timeout 1h;" in stream
    assert "return 301 https://" in config
    assert "Strict-Transport-Security" in config
    log_format = re.search(r"log_format frontdesk_noip ([^;]+);", config).group(1)
    assert "remote_addr" not in log_format
    assert "proxy_pass http://127.0.0.1:8085;" in config
    # "http2 on;" stops nginx older than 1.25.1 (such as Ubuntu 22.04's) from starting at all.
    assert not re.search(r"^\s*http2\s+on\s*;", config, re.M)
    assert "listen 443 ssl http2;" in config


def test_backup_script():
    script = read("deploy/backup.sh")
    assert script.startswith("#!/usr/bin/env bash")
    assert "set -euo pipefail" in script
    assert 'KEEP_DAYS="${KEEP_DAYS:-14}"' in script
    assert "manage.py backup" in script


def test_env_example_lists_every_setting():
    example = read("frontdesk.env.example")
    for name in ["ADMIN_PASSWORD_HASH", "SECRET_KEY", "PUBLIC_ORIGIN", "LOG_RETENTION_DAYS"]:
        assert re.search(rf"^{name}=", example, re.M), name
    assert "frontdesk.env" in read(".gitignore")


def test_readme_covers_deployment_and_debugging():
    readme = read("README.md")
    for words in ["DNS", "nginx", "Let's Encrypt", "docker compose up -d", "hash-password", "Updating",
                  "Restoring from a backup", "docker compose logs", "sqlite3", "pytest", "--debug"]:
        assert words in readme, words
