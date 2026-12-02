"""Front Desk: the Flask application.

create_app() builds the app. Settings come from environment variables
(SPEC.md 11). So far the app serves the game page, the scenario packs and a
health check; rooms, scores and the leaderboard arrive in milestone 3.

Run it locally (never with --debug in production):
    flask --app app run --debug
"""

import logging
import os

from flask import Flask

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
    app.config.from_mapping(
        SECRET_KEY=os.environ.get("SECRET_KEY", "dev-only-change-me"),
        DEFAULT_SCENARIO="cliffside",
    )
    if test_config:
        app.config.update(test_config)

    # Load the scenario packs once at start-up. A broken pack is logged and
    # skipped; it never stops the game from starting.
    packs, problems = load_all_packs()
    for file_name, messages in problems.items():
        for message in messages:
            app.logger.error("Scenario pack %s: %s", file_name, message)
    app.config["SCENARIO_PACKS"] = packs

    from app.routes_game import game

    app.register_blueprint(game)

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
