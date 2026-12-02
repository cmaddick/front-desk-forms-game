"""Browser tests for Level 1 (milestone 2): build the form in Design View, run the
shift and read the debrief, all through the real page in headless Chromium."""

import threading

import pytest
from playwright.sync_api import expect
from werkzeug.serving import make_server

from app import create_app


@pytest.fixture(scope="module")
def live_server():
    """Run the Flask app on a free local port."""
    server = make_server("127.0.0.1", 0, create_app({"TESTING": True}), threaded=True)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{server.server_port}"
    server.shutdown()


@pytest.fixture
def game(browser, live_server):
    """A fresh page on the game (empty session storage), with the shift set to Instant."""
    context = browser.new_context(viewport={"width": 1366, "height": 768})
    context.add_init_script("sessionStorage.setItem('frontdesk:speed', '\"instant\"');")
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda message: errors.append(message.text) if message.type == "error" else None)
    page.goto(live_server)
    page.wait_for_selector("body[data-ready='true']")
    yield page
    assert errors == [], errors
    context.close()


def open_level1(page):
    page.get_by_role("button", name="Play").click()
    page.get_by_role("button", name="Start building").click()
    page.wait_for_selector(".design-screen")


def canvas_control(page, name):
    return page.locator(f".dc[data-name='{name}']")


def delete_control(page, name):
    canvas_control(page, name).click()
    page.keyboard.press("Delete")
    assert canvas_control(page, name).count() == 0


def run_shift(page):
    page.get_by_role("button", name="Start the shift ▶").click()
    page.wait_for_selector(".debrief", timeout=20_000)
    return page.evaluate("window.frontDeskLastResult")


def test_welcome_lists_levels(game):
    assert game.get_by_role("heading", name="Front Desk").is_visible()
    assert game.get_by_text("Cliffside Climbing Wall is an indoor climbing centre").is_visible()
    assert game.get_by_role("button", name="Play").count() == 1  # only Level 1 so far
    assert game.get_by_text("Coming soon").count() == 2


def test_starting_form_lets_bad_data_in(game):
    open_level1(game)
    result = run_shift(game)
    assert result["score"] < 30
    assert result["dataQuality"]["points"] == 0
    assert game.locator("tr.row-bad").count() >= 1
    assert game.get_by_text("Wrong data").first.is_visible()


def test_level1_model_answer_through_the_ui(game):
    """Swap MembershipTypeID for a Combo Box (with the wizard) and Inducted for a Check Box."""
    open_level1(game)

    delete_control(game, "MembershipTypeID")
    game.get_by_role("button", name="Combo Box", exact=True).click()
    game.locator(".section-body[data-section='Detail']").click(position={"x": 40, "y": 168})
    wizard = game.locator("dialog.wizard-dialog")
    wizard.get_by_role("button", name="Next >").click()  # get values from a table
    wizard.get_by_role("button", name="Next >").click()  # tblMembershipType is first
    wizard.get_by_label("MembershipTypeID").check()
    wizard.get_by_label("TypeName").check()
    wizard.get_by_role("button", name="Next >").click()
    assert wizard.get_by_label("Hide key column (recommended)").is_checked()
    wizard.get_by_role("button", name="Next >").click()
    assert wizard.get_by_label("Field", exact=True).input_value() == "MembershipTypeID"
    wizard.get_by_role("button", name="Next >").click()
    wizard.get_by_label("Label").fill("Membership type")
    wizard.get_by_role("button", name="Finish").click()

    delete_control(game, "Inducted")
    game.locator(".fl-field", has_text="Inducted").dblclick()
    assert "Check Box Inducted" in canvas_control(game, "Inducted").get_attribute("aria-label")

    result = run_shift(game)
    assert result["score"] == 100, result["verdicts"]
    assert game.locator(".score-card.total .score-value").inner_text().startswith("100")
    assert game.locator("tr.row-bad").count() == 0


def test_option_group_wizard_protects_data_but_loses_design_marks(game):
    open_level1(game)
    delete_control(game, "MembershipTypeID")
    game.get_by_role("button", name="Option Group", exact=True).click()
    game.locator(".section-body[data-section='Detail']").click(position={"x": 40, "y": 168})
    wizard = game.locator("dialog.wizard-dialog")
    for i, name in enumerate(["Adult", "Junior", "Student", "Family", "Off-Peak"]):
        wizard.locator(f"#ogw-label-{i}").fill(name)
    wizard.get_by_role("button", name="Next >").click()  # values 1 to 5
    wizard.get_by_role("button", name="Next >").click()
    wizard.get_by_label("Field", exact=True).select_option("MembershipTypeID")
    wizard.get_by_role("button", name="Finish").click()

    delete_control(game, "Inducted")
    game.locator(".fl-field", has_text="Inducted").dblclick()

    result = run_shift(game)
    assert result["dataQuality"]["points"] == 70
    assert result["design"]["points"] == 22


def test_validation_properties_are_always_greyed_out(game):
    open_level1(game)
    canvas_control(game, "FirstName").click()
    game.get_by_role("tab", name="Data").click()
    for name in ["Validation Rule", "Validation Text", "Input Mask"]:
        box = game.get_by_label(f"{name} (not used in this level)")
        assert box.is_disabled()


def test_property_sheet_renames_and_rejects_duplicates(game):
    open_level1(game)
    canvas_control(game, "Mobile").click()
    game.get_by_role("tab", name="Other").click()
    name_box = game.locator("#prop-name")
    name_box.fill("Surname")
    name_box.press("Enter")
    message = game.locator("dialog.msgbox")
    assert "already a control called Surname" in message.inner_text()
    message.get_by_role("button", name="OK").click()
    name_box = game.locator("#prop-name")
    expect(name_box).to_have_value("Mobile")  # the bad name was put back
    name_box.fill("MobileNumber")
    name_box.press("Enter")
    expect(canvas_control(game, "MobileNumber")).to_have_count(1)


def test_keyboard_moves_a_control_and_its_label(game):
    open_level1(game)
    control = canvas_control(game, "Mobile")
    control.focus()
    before = game.evaluate("JSON.parse(sessionStorage.getItem('frontdesk:design:level1') || 'null')")
    assert before is None  # nothing changed yet
    game.keyboard.press("ArrowRight")
    game.keyboard.press("ArrowRight")
    design = game.evaluate("JSON.parse(sessionStorage.getItem('frontdesk:design:level1'))")
    mobile = next(c for c in design["controls"] if c["name"] == "Mobile")
    label = next(c for c in design["controls"] if c["name"] == "lblMobile")
    assert mobile["left"] == 184 + 16
    assert label["left"] == 24 + 16


def test_form_view_shows_access_messages(game):
    open_level1(game)
    game.get_by_role("button", name="Form View").click()
    box = game.get_by_label("Membership type")
    box.fill("adult")
    box.press("Tab")
    message = game.locator("dialog.msgbox")
    assert "isn't valid for this field" in message.inner_text()
    message.get_by_role("button", name="OK").click()
    expect(box).to_have_value("")  # waits: the form redraws just after the message closes


def test_design_survives_a_refresh(game):
    open_level1(game)
    delete_control(game, "Mobile")
    game.reload()
    game.wait_for_selector("body[data-ready='true']")
    open_level1(game)
    assert canvas_control(game, "Mobile").count() == 0


def test_works_at_1366_by_768_without_page_scroll(game):
    open_level1(game)
    width = game.evaluate("document.documentElement.scrollWidth")
    assert width <= 1366
    assert game.get_by_role("button", name="Start the shift ▶").is_visible()
