"""Browser tests for Level 1: build the form in Design View (starting from an empty
Detail section), run the shift and read the debrief, all through the real page in
headless Chromium."""

import pytest
from playwright.sync_api import expect

PLAIN_FIELDS = ["FirstName", "Surname", "DateOfBirth", "Mobile"]


@pytest.fixture
def game(browser, live_server):
    """A fresh page on the game in practice mode (no room), with the shift set to Instant."""
    context = browser.new_context(viewport={"width": 1366, "height": 768})
    context.add_init_script(
        "if (!sessionStorage.getItem('frontdesk:player')) {"
        " sessionStorage.setItem('frontdesk:player', JSON.stringify({ practice: true }));"
        " sessionStorage.setItem('frontdesk:speed', '\"instant\"'); }"
    )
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
    page.get_by_role("button", name="Play Level 1").click()
    page.get_by_role("button", name="Start building").click()
    page.wait_for_selector(".design-screen")


def canvas_control(page, name):
    return page.locator(f".dc[data-name='{name}']")


def add_field(page, name):
    """Double-click a field in Add Existing Fields: Access adds its default control."""
    page.locator(f".fl-field[aria-label^='{name} (']").dblclick()
    expect(canvas_control(page, name)).to_have_count(1)


def checklist_entry(page, name):
    return page.locator(".cl-field", has=page.locator(".cl-name", has_text=name))


def run_shift(page):
    page.get_by_role("button", name="Start the shift ▶").click()
    page.wait_for_selector(".debrief", timeout=20_000)
    return page.evaluate("window.frontDeskLastResult")


def add_membership_combo(page):
    """Add a Combo Box for MembershipTypeID with the Combo Box Wizard."""
    page.get_by_role("button", name="Combo Box", exact=True).press("Enter")  # keyboard: goes in the next free spot
    wizard = page.locator("dialog.wizard-dialog")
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


def test_welcome_lists_levels(game):
    assert game.get_by_role("heading", name="Front Desk").is_visible()
    assert game.get_by_text("Cliffside Climbing Wall is an indoor climbing centre").is_visible()
    assert game.get_by_role("button", name="Play Level").count() == 5
    assert game.get_by_text("Coming soon").count() == 0
    assert game.get_by_text("You're practising").is_visible()


def test_level1_starts_with_an_empty_detail_section(game):
    open_level1(game)
    detail = game.locator(".section-body[data-section='Detail']")
    assert detail.locator(".dc").count() == 0
    assert canvas_control(game, "cmdSubmit").count() == 1  # the provided button is there
    expect(game.locator(".checklist .pane-title")).to_have_text("Fields to place (0 of 6)")
    expect(checklist_entry(game, "MembershipTypeID")).to_contain_text("Not placed yet")


def test_checklist_reports_controls_without_judging_them(game):
    open_level1(game)
    add_field(game, "MembershipTypeID")
    add_field(game, "Inducted")
    expect(game.locator(".checklist .pane-title")).to_have_text("Fields to place (2 of 6)")
    expect(checklist_entry(game, "MembershipTypeID")).to_contain_text("Text Box")  # no right or wrong shown
    expect(checklist_entry(game, "Inducted")).to_contain_text("Check Box")  # Access's default for Yes/No
    canvas_control(game, "Inducted").click()
    game.keyboard.press("Delete")
    expect(checklist_entry(game, "Inducted")).to_contain_text("Not placed yet")


def test_empty_form_saves_nothing_and_says_why(game):
    open_level1(game)
    result = run_shift(game)
    assert result["score"] == 0
    expect(game.get_by_text("Nothing reached tblMember during the shift.")).to_be_visible()
    expect(game.get_by_text("no controls for this customer's details").first).to_be_visible()


def test_text_boxes_everywhere_let_bad_data_in(game):
    open_level1(game)
    for name in PLAIN_FIELDS + ["MembershipTypeID"]:
        add_field(game, name)
    result = run_shift(game)
    assert result["dataQuality"]["points"] == 0
    assert game.locator("tr.row-bad").count() >= 1
    assert game.get_by_text("Wrong data").first.is_visible()


def set_caption(page, caption):
    """Set the selected control's Caption in the Property Sheet."""
    box = page.locator("#prop-caption")
    box.fill(caption)
    box.press("Enter")


def add_title(page, caption):
    """Add a Label with the keyboard (it goes in the empty Form Header) and give it a Caption."""
    page.get_by_role("button", name="Label", exact=True).press("Enter")
    header = page.locator(".section-body[data-section='Form Header']")
    expect(header.locator(".dc-label")).to_have_count(1)
    set_caption(page, caption)
    expect(header.locator(".dc-label")).to_have_text(caption)


def test_level1_model_answer_through_the_ui(game):
    """Text Boxes for the plain fields, a Combo Box (with the wizard) and a Check Box,
    clear Labels and a title."""
    open_level1(game)
    for name in PLAIN_FIELDS + ["Inducted"]:
        add_field(game, name)
    assert "Check Box Inducted" in canvas_control(game, "Inducted").get_attribute("aria-label")
    add_membership_combo(game)
    expect(game.locator(".checklist .pane-title")).to_have_text("Fields to place (6 of 6)")
    expect(checklist_entry(game, "MembershipTypeID")).to_contain_text("Combo Box")

    expect(canvas_control(game, "lblDateOfBirth")).to_have_text("DateOfBirth")  # Access uses the field name
    for label, caption in [("lblFirstName", "First name"), ("lblDateOfBirth", "Date of birth")]:
        canvas_control(game, label).click()
        set_caption(game, caption)
        expect(canvas_control(game, label)).to_have_text(caption)
    add_title(game, "Add a new member")

    result = run_shift(game)
    assert result["score"] == 100, [r for r in result["designResults"] if not r["passed"]]
    assert game.locator(".score-card.total .score-value").inner_text().startswith("100")
    assert game.locator("tr.row-bad").count() == 0


def test_level1_debrief_asks_for_a_title_and_clear_labels(game):
    open_level1(game)
    for name in PLAIN_FIELDS:
        add_field(game, name)
    run_shift(game)
    design = game.locator("section[aria-labelledby='debrief-design']")
    expect(design.locator(".check", has_text="The form has a title in the Form Header")).to_contain_text("frmAddMember, isn't a title")
    expect(design.locator(".check", has_text="Labels use plain words")).to_contain_text("lblDateOfBirth says “DateOfBirth”")


def test_option_group_wizard_protects_data_but_loses_design_marks(game):
    open_level1(game)
    for name in PLAIN_FIELDS + ["Inducted"]:
        add_field(game, name)
    game.get_by_role("button", name="Option Group", exact=True).press("Enter")
    wizard = game.locator("dialog.wizard-dialog")
    for i, name in enumerate(["Adult", "Junior", "Student", "Family", "Off-Peak"]):
        wizard.locator(f"#ogw-label-{i}").fill(name)
    wizard.get_by_role("button", name="Next >").click()  # values 1 to 5
    wizard.get_by_role("button", name="Next >").click()
    wizard.get_by_label("Field", exact=True).select_option("MembershipTypeID")
    wizard.get_by_role("button", name="Finish").click()
    expect(checklist_entry(game, "MembershipTypeID")).to_contain_text("Option Group")

    result = run_shift(game)
    assert result["dataQuality"]["points"] == 70
    failed = {r["id"]: r for r in result["designResults"] if not r["passed"]}
    assert set(failed) == {"type-control", "type-combo", "labels", "title"}  # no title or Label captions set here
    assert failed["type-control"]["earned"] == 5  # directed input, but not the best choice


def test_validation_properties_are_always_greyed_out(game):
    open_level1(game)
    add_field(game, "FirstName")
    game.get_by_role("tab", name="Data").click()
    for name in ["Validation Rule", "Validation Text", "Input Mask"]:
        box = game.get_by_label(f"{name} (not used in this level)")
        assert box.is_disabled()


def test_property_sheet_renames_and_rejects_duplicates(game):
    open_level1(game)
    add_field(game, "Surname")
    add_field(game, "Mobile")  # adding a field selects it
    game.get_by_role("tab", name="Other").click()
    name_box = game.locator("#prop-name")
    expect(name_box).to_have_value("Mobile")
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
    add_field(game, "Mobile")
    before = game.evaluate("JSON.parse(sessionStorage.getItem('frontdesk:design:level1'))")
    start = next(c for c in before["controls"] if c["name"] == "Mobile")["left"]
    start_label = next(c for c in before["controls"] if c["name"] == "lblMobile")["left"]
    canvas_control(game, "Mobile").focus()
    game.keyboard.press("ArrowRight")
    game.keyboard.press("ArrowRight")
    design = game.evaluate("JSON.parse(sessionStorage.getItem('frontdesk:design:level1'))")
    assert next(c for c in design["controls"] if c["name"] == "Mobile")["left"] == start + 16
    assert next(c for c in design["controls"] if c["name"] == "lblMobile")["left"] == start_label + 16


def test_form_view_shows_access_messages(game):
    open_level1(game)
    add_field(game, "MembershipTypeID")
    game.get_by_role("button", name="Form View").click()
    box = game.get_by_role("textbox", name="MembershipTypeID")
    box.fill("adult")
    box.press("Tab")
    message = game.locator("dialog.msgbox")
    assert "isn't valid for this field" in message.inner_text()
    message.get_by_role("button", name="OK").click()
    expect(box).to_have_value("")  # waits: the form redraws just after the message closes


def test_design_survives_a_refresh_and_reset_empties_it(game):
    open_level1(game)
    add_field(game, "Mobile")
    game.reload()
    game.wait_for_selector("body[data-ready='true']")
    open_level1(game)
    assert canvas_control(game, "Mobile").count() == 1
    game.get_by_role("button", name="Start again with the original form").click()
    game.locator("dialog.msgbox").get_by_role("button", name="Yes").click()
    expect(canvas_control(game, "Mobile")).to_have_count(0)
    expect(game.locator(".checklist .pane-title")).to_have_text("Fields to place (0 of 6)")


def test_works_at_1366_by_768_without_page_scroll(game):
    open_level1(game)
    width = game.evaluate("document.documentElement.scrollWidth")
    assert width <= 1366
    assert game.get_by_role("button", name="Start the shift ▶").is_visible()


def build_level1_model_answer(page):
    for name in PLAIN_FIELDS + ["Inducted"]:
        add_field(page, name)
    add_membership_combo(page)
    for label, caption in [("lblFirstName", "First name"), ("lblDateOfBirth", "Date of birth")]:
        canvas_control(page, label).click()
        set_caption(page, caption)
    add_title(page, "Add a new member")


def test_full_marks_locks_the_form(game):
    """Issue #6: once a level scores 100, the form can be looked at but not changed."""
    open_level1(game)
    build_level1_model_answer(game)
    assert run_shift(game)["score"] == 100
    expect(game.get_by_text("Your form for this level is now locked")).to_be_visible()

    game.get_by_role("button", name="◀ View your form").click()
    game.wait_for_selector(".design-screen")
    expect(game.locator(".goal-bar .locked-note")).to_be_visible()
    for tool in ["Text Box", "Combo Box", "Check Box", "Label"]:
        expect(game.get_by_role("button", name=tool, exact=True)).to_be_disabled()
    expect(game.get_by_role("button", name="Start again with the original form")).to_be_disabled()
    expect(game.locator(".fl-field").first).to_be_disabled()

    # Controls can be selected but not deleted, moved or renamed.
    canvas_control(game, "Mobile").click()
    expect(game.get_by_role("button", name="Delete the selected control")).to_be_disabled()
    left = canvas_control(game, "Mobile").evaluate("el => el.style.left")
    game.keyboard.press("ArrowRight")
    game.keyboard.press("Delete")
    expect(canvas_control(game, "Mobile")).to_have_count(1)
    assert canvas_control(game, "Mobile").evaluate("el => el.style.left") == left
    expect(game.locator("#prop-name")).to_be_disabled()
    expect(game.locator("#prop-name")).to_have_value("Mobile")

    # Form View and more shifts still work, and the lock survives reopening the level.
    game.get_by_role("button", name="Form View").click()
    expect(game.locator(".form-preview")).to_be_visible()
    game.get_by_role("button", name="Design View").click()
    assert run_shift(game)["score"] == 100
    game.locator("#home-link").click()
    expect(game.get_by_text("Your best: 100 / 100 (form locked)")).to_be_visible()
    open_level1(game)
    expect(game.locator(".goal-bar .locked-note")).to_be_visible()
    expect(canvas_control(game, "Inducted")).to_have_count(1)


def test_a_score_below_full_marks_does_not_lock_the_form(game):
    open_level1(game)
    add_field(game, "FirstName")
    assert run_shift(game)["score"] < 100
    expect(game.get_by_text("Your form for this level is now locked")).to_have_count(0)
    game.get_by_role("button", name="◀ Back to Design View").click()
    expect(game.locator(".goal-bar .locked-note")).to_have_count(0)
    expect(game.get_by_role("button", name="Text Box", exact=True)).to_be_enabled()
    add_field(game, "Surname")
