"""Front Desk: the Flask application.

create_app() builds the app. Settings come from environment variables (SPEC.md 11):
    SECRET_KEY            Flask's session key (needed from milestone 4)
    DATA_DIR              folder for the SQLite database (default ./data)
    PUBLIC_ORIGIN         the site's address (its https origin, such as games.example.co.uk)
    BEHIND_PROXY          set to 1 when nginx is in front, so rate limits see real addresses

Run it locally (never with --debug in production):
    flask --app app run --debug
"""

import logging
import os
from pathlib import Path

from flask import Flask, jsonify, request

from app import db as database
from app.extensions import limiter
from app.scenarios import load_all_packs

# Strict Content Security Policy (SPEC.md 8): everything from our own origin,
# no inline scripts, no third-party anything.
CONTENT_SECURITY_POLICY = (
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; "
    "font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; "
    "form-action 'self'; frame-ancestors 'none'"
)


def create_app(test_config=None):
    """Create and configure the Flask app."""
    app = Flask(__name__)
    data_dir = Path(os.environ.get("DATA_DIR", Path.cwd() / "data"))
    app.config.from_mapping(
        SECRET_KEY=os.environ.get("SECRET_KEY", "dev-only-change-me"),
        DEFAULT_SCENARIO="cliffside",
        DATABASE=str(data_dir / "frontdesk.sqlite3"),
        MAX_CONTENT_LENGTH=16 * 1024,  # no request needs more than this
        # Rate limits. A whole class shares one school internet address, so the
        # limits per address are generous; scores are limited per player instead.
        RATE_JOIN="120 per minute",
        RATE_NICKNAMES="600 per minute",
        RATE_BOARD="1200 per minute",
        RATE_SCORES="10 per minute",
        # Nobody can build a form and run a shift faster than this, so quicker scores are refused.
        MIN_LEVEL_TIME_MS=15_000,
        # The live board checks for changes this often, and each stream lasts this long.
        STREAM_INTERVAL=1.0,
        STREAM_MAX_SECONDS=30 * 60,
    )
    if test_config:
        app.config.update(test_config)

    if os.environ.get("BEHIND_PROXY") == "1":
        from werkzeug.middleware.proxy_fix import ProxyFix

        app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)

    Path(app.config["DATABASE"]).parent.mkdir(parents=True, exist_ok=True)
    database.init_db(app.config["DATABASE"])
    app.teardown_appcontext(database.close_db)

    # Load the scenario packs once at start-up. A broken pack is logged and
    # skipped; it never stops the game from starting.
    packs, problems = load_all_packs()
    for file_name, messages in problems.items():
        for message in messages:
            app.logger.error("Scenario pack %s: %s", file_name, message)
    app.config["SCENARIO_PACKS"] = packs

    limiter.init_app(app)

    from app.routes_game import game

    app.register_blueprint(game)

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
