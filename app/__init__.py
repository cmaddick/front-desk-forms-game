"""Front Desk: the Flask application.

create_app() builds the app. Settings come from environment variables (SPEC.md 11):
    ADMIN_PASSWORD_HASH   the teacher's password hash (python manage.py hash-password)
    SECRET_KEY            Flask's session key: a long random string. If it isn't set, a new
                          one is made each time the app starts, which logs the teacher out.
    DATA_DIR              folder for the SQLite database (default ./data)
    PUBLIC_ORIGIN         the site's address (its https origin, such as games.example.co.uk)
    BEHIND_PROXY          set to 1 when nginx is in front, so rate limits see real addresses
    DEFAULT_ATTEMPT_MODE  best (default) or first: the attempt mode new rooms start with
    SCENARIO              which scenario pack to use (default cliffside)
    LOG_RETENTION_DAYS    days of app log files to keep in DATA_DIR/logs (default 7; 0 = none)
    INSECURE_COOKIES      set to 1 only to log in over plain http on another computer while testing

Run it locally (never with --debug in production):
    flask --app app run --debug
"""

import logging
import os
import secrets
from datetime import timedelta
from pathlib import Path

from flask import Flask, jsonify, request

from app import db as database
from app.extensions import limiter
from app.scenarios import load_all_packs

# The release version (docs/releasing.md). /healthz reports it.
__version__ = "1.3.0"

# Strict Content Security Policy (SPEC.md 8): everything from our own origin,
# no inline scripts, no third-party anything.
CONTENT_SECURITY_POLICY = (
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; "
    "font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; "
    "form-action 'self'; frame-ancestors 'none'"
)


LOG_FORMAT = "%(asctime)s %(levelname)s %(name)s: %(message)s"


def setup_logging(app):
    """App messages go to standard output (Docker keeps them) and, unless
    LOG_RETENTION_DAYS is 0, to DATA_DIR/logs/frontdesk.log, rotated at midnight
    and kept for that many days. No IP addresses are ever logged (SPEC.md 8)."""
    from logging.handlers import TimedRotatingFileHandler

    app.logger.setLevel(logging.INFO)
    # Every app made in this process shares one logger, so drop any file handler an earlier one added.
    for old in [h for h in app.logger.handlers if isinstance(h, TimedRotatingFileHandler)]:
        app.logger.removeHandler(old)
        old.close()
    days = app.config["LOG_RETENTION_DAYS"]
    if app.config.get("TESTING") or days <= 0:
        return
    log_dir = Path(app.config["DATABASE"]).parent / "logs"
    log_dir.mkdir(parents=True, exist_ok=True)
    handler = TimedRotatingFileHandler(log_dir / "frontdesk.log", when="midnight", backupCount=days, encoding="utf-8")
    handler.setFormatter(logging.Formatter(LOG_FORMAT))
    app.logger.addHandler(handler)


def create_app(test_config=None):
    """Create and configure the Flask app."""
    app = Flask(__name__)
    data_dir = Path(os.environ.get("DATA_DIR", Path.cwd() / "data"))
    app.config.from_mapping(
        SECRET_KEY=os.environ.get("SECRET_KEY") or secrets.token_hex(32),
        ADMIN_PASSWORD_HASH=os.environ.get("ADMIN_PASSWORD_HASH", ""),
        DEFAULT_ATTEMPT_MODE=os.environ.get("DEFAULT_ATTEMPT_MODE", "best"),
        # The teacher's login cookie (SPEC.md 8). Browsers allow Secure cookies on
        # localhost even over plain http, so local testing still works.
        SESSION_COOKIE_SECURE=os.environ.get("INSECURE_COOKIES") != "1",
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE="Strict",
        PERMANENT_SESSION_LIFETIME=timedelta(hours=8),
        RATE_LOGIN="5 per minute;30 per hour",
        # Which scenario pack the game uses (its "id" in scenarios/*.json).
        DEFAULT_SCENARIO=os.environ.get("SCENARIO", "cliffside"),
        DATABASE=str(data_dir / "frontdesk.sqlite3"),
        MAX_CONTENT_LENGTH=16 * 1024,  # no request needs more than this
        # Rate limits. A whole class shares one school internet address, so the
        # limits per address are generous; scores are limited per player instead.
        RATE_JOIN="120 per minute",
        RATE_NICKNAMES="600 per minute",
        RATE_BOARD="1200 per minute",
        RATE_SCORES="10 per minute",
        RATE_EXPORT="10 per minute",  # a student downloading their own results, per player
        # Nobody can build a form and run a shift faster than this, so quicker scores are refused.
        MIN_LEVEL_TIME_MS=15_000,
        # The live board checks for changes this often, and each stream lasts this long.
        STREAM_INTERVAL=1.0,
        STREAM_MAX_SECONDS=30 * 60,
        PUBLIC_ORIGIN=os.environ.get("PUBLIC_ORIGIN", "").rstrip("/"),
        # Days of app log files to keep in DATA_DIR/logs (0 = no log file, only standard output).
        LOG_RETENTION_DAYS=int(os.environ.get("LOG_RETENTION_DAYS", "7")),
    )
    if test_config:
        app.config.update(test_config)
    if not os.environ.get("SECRET_KEY") and not app.config.get("TESTING"):
        app.logger.warning("SECRET_KEY isn't set, so the teacher will be logged out whenever the app restarts.")
    if app.config["DEFAULT_ATTEMPT_MODE"] not in ("best", "first"):
        raise ValueError("DEFAULT_ATTEMPT_MODE must be best or first.")

    if os.environ.get("BEHIND_PROXY") == "1":
        from werkzeug.middleware.proxy_fix import ProxyFix

        app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)

    Path(app.config["DATABASE"]).parent.mkdir(parents=True, exist_ok=True)
    setup_logging(app)
    database.init_db(app.config["DATABASE"])
    app.teardown_appcontext(database.close_db)

    # Load the scenario packs once at start-up. A broken pack is logged and
    # skipped; it never stops the game from starting.
    packs, problems = load_all_packs()
    for file_name, messages in problems.items():
        for message in messages:
            app.logger.error("Scenario pack %s: %s", file_name, message)
    app.config["SCENARIO_PACKS"] = packs
    if app.config["DEFAULT_SCENARIO"] not in packs:
        app.logger.error("Scenario pack %s isn't available, so the game uses cliffside.", app.config["DEFAULT_SCENARIO"])
        app.config["DEFAULT_SCENARIO"] = "cliffside"

    limiter.init_app(app)

    from app.routes_admin import admin
    from app.routes_game import game

    app.register_blueprint(game)
    app.register_blueprint(admin)

    @app.errorhandler(429)
    def too_many_requests(error):
        return jsonify(error="Too many tries in a short time. Wait a minute and try again."), 429

    @app.errorhandler(404)
    def not_found(error):
        if request.path.startswith("/api/"):
            return jsonify(error="Not found."), 404
        return error

    @app.errorhandler(413)
    def too_large(error):
        return jsonify(error="That request is too big."), 413

    @app.after_request
    def add_security_headers(response):
        """Security headers on every response."""
        response.headers["Content-Security-Policy"] = CONTENT_SECURITY_POLICY
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["X-Frame-Options"] = "DENY"
        return response

    logging.getLogger("werkzeug").setLevel(logging.WARNING)
    return app
