"""Shared pytest fixtures.

The game engine is JavaScript that runs in the students' browsers, so its
tests run it in a real headless browser (Chromium, through Playwright for
Python). A tiny local web server serves the repo so the test page can load
the engine's ES modules and the scenario pack.
"""

import functools
import http.server
import threading
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parent.parent


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    """Serves the repo, with the right MIME types for ES modules and no log spam."""

    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript",
        ".json": "application/json",
        ".html": "text/html",
    }

    def log_message(self, format, *args):  # noqa: A002 - name set by the base class
        pass


@pytest.fixture(scope="session")
def static_server():
    """Serve the repo on a free local port for the whole test run."""
    handler = functools.partial(QuietHandler, directory=str(REPO_ROOT))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{server.server_address[1]}"
    server.shutdown()


@pytest.fixture(scope="session")
def live_app(tmp_path_factory):
    """The Flask app with its own empty database, for the browser tests."""
    from app import create_app

    from werkzeug.security import generate_password_hash

    data_dir = tmp_path_factory.mktemp("data")
    return create_app({
        "TESTING": True,
        "DATABASE": str(data_dir / "frontdesk.sqlite3"),
        "MIN_LEVEL_TIME_MS": 0,  # browser tests play a level in a second or two
        "ADMIN_PASSWORD_HASH": generate_password_hash(ADMIN_TEST_PASSWORD),
        # The real cookie settings (Secure, HttpOnly, SameSite=Strict) stay on:
        # Chromium accepts Secure cookies from http://127.0.0.1.
    })


ADMIN_TEST_PASSWORD = "test password for the dashboard"


@pytest.fixture
def admin_password():
    return ADMIN_TEST_PASSWORD


@pytest.fixture
def make_room(live_app):
    """Create a room in the live app's database. Returns a function: make_room(levels, mode) -> code."""
    from app import db as database

    def make(levels=("level1",), mode="best"):
        connection = database.connect(live_app.config["DATABASE"])
        try:
            return database.create_room(connection, list(levels), mode)
        finally:
            connection.close()

    return make


@pytest.fixture
def set_room_status(live_app):
    from app import db as database

    def set_status(code, status):
        connection = database.connect(live_app.config["DATABASE"])
        try:
            database.set_room_status(connection, code, status)
        finally:
            connection.close()

    return set_status


@pytest.fixture(scope="session")
def live_server(live_app):
    """Run the app on a free local port (threaded, so live board streams work)."""
    from werkzeug.serving import make_server

    server = make_server("127.0.0.1", 0, live_app, threaded=True)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{server.server_port}"
    server.shutdown()


@pytest.fixture(scope="session")
def playwright_session():
    """Playwright, started once for the whole run (only one can run at a time)."""
    from playwright.sync_api import sync_playwright

    with sync_playwright() as playwright:
        yield playwright


@pytest.fixture(scope="session")
def browser(playwright_session):
    """One headless Chromium for the whole run."""
    chromium = playwright_session.chromium.launch()
    yield chromium
    chromium.close()


@pytest.fixture(scope="session")
def engine_page(browser, static_server):
    """The engine test page, loaded once. Fails the run if the page has script errors."""
    page = browser.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(f"{static_server}/tests/engine_page/index.html")
    try:
        page.wait_for_function("window.engineReady === true", timeout=10_000)
    except Exception:
        pytest.fail(f"The engine test page didn't load. Errors: {errors}")
    yield page
    page.close()


@pytest.fixture
def js(engine_page):
    """Run JavaScript on the test page. The code sees `e` (the engine), `pack` and `arg`.

    Example: js("return e.evaluateExpression('1+2', e.envFromValues({}))")
    """

    def run(body, arg=None):
        return engine_page.evaluate(
            "(rawArg) => { const e = window.engine; const pack = window.pack;"
            f" const arg = window.revive(rawArg); {body} }}",
            arg,
        )

    return run
