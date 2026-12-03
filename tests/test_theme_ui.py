"""The colour themes (docs/decisions.md, "Dark mode and high contrast"): Light is the
default, the Theme list in the app bar switches to Dark, High contrast or Match my
computer, and the choice is kept in localStorage and shared by the game, the
projector's board and the teacher dashboard."""

import pytest
from playwright.sync_api import expect

LIGHT_CANVAS = "rgb(233, 232, 231)"   # --canvas in the light theme
DARK_CANVAS = "rgb(27, 26, 25)"       # --canvas in the dark theme
BLACK = "rgb(0, 0, 0)"                # --canvas in high contrast


def body_background(page):
    return page.evaluate("getComputedStyle(document.body).backgroundColor")


def theme(page):
    return page.evaluate("document.documentElement.dataset.theme")


@pytest.fixture
def context(browser):
    """A fresh browser context (its own localStorage), with the computer set to dark."""
    context = browser.new_context(viewport={"width": 1366, "height": 768}, color_scheme="dark")
    yield context
    context.close()


def open_game(context, live_server):
    page = context.new_page()
    page.goto(live_server)
    page.wait_for_selector("body[data-ready='true']")
    return page


def test_light_is_the_default_even_on_a_dark_computer(context, live_server):
    page = open_game(context, live_server)
    assert theme(page) == "light"
    expect(page.get_by_label("Theme")).to_have_value("light")
    assert body_background(page) == LIGHT_CANVAS


def test_dark_theme_is_kept_after_a_reload(context, live_server):
    page = open_game(context, live_server)
    page.get_by_label("Theme").select_option(label="Dark")
    assert theme(page) == "dark"
    assert body_background(page) == DARK_CANVAS
    page.reload()
    page.wait_for_selector("body[data-ready='true']")
    assert theme(page) == "dark"
    expect(page.get_by_label("Theme")).to_have_value("dark")
    assert body_background(page) == DARK_CANVAS


def test_high_contrast_theme(context, live_server):
    page = open_game(context, live_server)
    page.get_by_label("Theme").select_option(label="High contrast")
    assert theme(page) == "contrast"
    assert body_background(page) == BLACK
    assert page.evaluate("getComputedStyle(document.body).color") == "rgb(255, 255, 255)"


def test_match_my_computer_follows_the_computer(context, live_server):
    page = open_game(context, live_server)
    page.get_by_label("Theme").select_option(label="Match my computer")
    assert theme(page) == "dark"
    page.emulate_media(color_scheme="light")
    expect(page.locator("html")).to_have_attribute("data-theme", "light")
    page.emulate_media(color_scheme="dark")
    expect(page.locator("html")).to_have_attribute("data-theme", "dark")


def test_board_and_dashboard_follow_the_setting(context, live_server, make_room):
    game = open_game(context, live_server)
    game.get_by_label("Theme").select_option(label="Dark")

    board = context.new_page()
    board.goto(f"{live_server}/board/{make_room()}")
    assert theme(board) == "dark"
    expect(board.get_by_label("Theme")).to_have_value("dark")

    dashboard = context.new_page()
    dashboard.goto(f"{live_server}/admin")
    assert theme(dashboard) == "dark"

    # Changing it on the board changes the other open tabs straight away.
    board.get_by_label("Theme").select_option(label="High contrast")
    expect(game.locator("html")).to_have_attribute("data-theme", "contrast")
    expect(dashboard.locator("html")).to_have_attribute("data-theme", "contrast")


def test_theme_is_set_before_the_stylesheet_loads(context, live_server):
    """No white flash: theme.js is a classic script in <head>, before the stylesheet."""
    context.add_init_script("localStorage.setItem('frontdesk:theme', 'dark')")
    page = context.new_page()
    page.goto(live_server)
    order = page.evaluate("""() => [...document.head.children]
        .filter(el => el.matches('script[src$="theme.js"], link[rel=stylesheet]'))
        .map(el => el.tagName)""")
    assert order == ["SCRIPT", "LINK"]
    assert page.evaluate("document.querySelector('script[src$=\"theme.js\"]').type") == ""
    assert theme(page) == "dark"
