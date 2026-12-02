"""Browser check (SPEC.md 12): the school's browsers at both screen sizes.

Runs Level 1 through the real page in Microsoft Edge and Google Chrome when they
are installed on this computer (Playwright uses the installed browser), and
always in Playwright's own Chromium. Each must play, send the score, show the
live board, and have no sideways scrolling or console errors.
"""

import pytest
from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import expect

SIZES = [(1920, 1080), (1366, 768)]
BROWSERS = [None, "msedge", "chrome"]  # None = Playwright's bundled Chromium


@pytest.mark.parametrize("size", SIZES, ids=lambda s: f"{s[0]}x{s[1]}")
@pytest.mark.parametrize("channel", BROWSERS, ids=lambda c: c or "chromium")
def test_level1_in_each_browser(playwright_session, live_server, make_room, channel, size):
    try:
        browser = playwright_session.chromium.launch(channel=channel) if channel else playwright_session.chromium.launch()
    except PlaywrightError:
        pytest.skip(f"{channel} isn't installed on this computer")
    width, height = size
    context = browser.new_context(viewport={"width": width, "height": height})
    context.add_init_script("sessionStorage.setItem('frontdesk:speed', '\"instant\"');")
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda message: errors.append(message.text) if message.type == "error" else None)
    try:
        page.goto(live_server)
        page.wait_for_selector("body[data-ready='true']")
        page.get_by_label("Room code").fill(make_room())
        page.get_by_role("button", name="Join", exact=True).click()
        page.get_by_role("button", name="Play Level 1").click()
        page.get_by_role("button", name="Start building").click()
        assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), "sideways scrolling in Design View"
        page.get_by_role("button", name="Start the shift ▶").click()
        expect(page.locator(".score-status")).to_contain_text("Your score is on the leaderboard", timeout=20_000)
        assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), "sideways scrolling in the debrief"
        page.get_by_role("button", name="Leaderboard").first.click()
        expect(page.locator(".lb-status")).to_have_text("Live", timeout=10_000)
        assert errors == []
    finally:
        context.close()
        browser.close()
