"""Browser tests for Levels 4 and 5 (Form B style): the SubForm Wizard, linking in
the Property Sheet, stepping through members in Form View, the Expression
Builder (parts and stretch mode) and the customer questions."""

import pytest
from playwright.sync_api import expect


@pytest.fixture
def game(browser, live_server):
    context = browser.new_context(viewport={"width": 1366, "height": 768})
    context.add_init_script(
        "if (!sessionStorage.getItem('frontdesk:player')) {"
        " sessionStorage.setItem('frontdesk:player', JSON.stringify({ practice: true }));"
        " sessionStorage.setItem('frontdesk:speed', '\"instant\"'); }"
    )
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(live_server)
    page.wait_for_selector("body[data-ready='true']")
    yield page
    assert errors == [], errors
    context.close()


def open_level(page, number):
    page.get_by_role("button", name=f"Play Level {number}").click()
    page.get_by_role("button", name="Start building").click()
    page.wait_for_selector(".design-screen")


def run_questions(page):
    page.get_by_role("button", name="Start the shift ▶").click()
    page.wait_for_selector(".debrief", timeout=30_000)
    return page.evaluate("window.frontDeskLastResult")


def add_subform(page, link=True):
    page.get_by_role("button", name="Subform/Subreport", exact=True).press("Enter")  # keyboard: next free spot
    wizard = page.locator("dialog.wizard-dialog")
    wizard.get_by_role("button", name="Next >").click()
    wizard.get_by_label("Table: tblSession").check()
    wizard.get_by_role("button", name="Next >").click()
    if link:
        wizard.get_by_label("Form/report fields").select_option("MemberID")
        wizard.get_by_label("Subform/subreport fields").select_option("MemberID")
    wizard.get_by_role("button", name="Next >").click()
    wizard.get_by_label("Name").fill("subSessions")
    wizard.get_by_role("button", name="Finish").click()
    expect(page.locator(".dc[data-name='subSessions']")).to_have_count(1)


def test_level4_with_the_wizard_linking(game):
    open_level(game, 4)
    expect(game.locator(".checklist")).to_be_hidden()  # Form B forms aren't built field by field
    add_subform(game, link=True)
    expect(game.locator(".dc[data-name='subSessions']")).to_contain_text("Linked: MemberID → MemberID")
    result = run_questions(game)
    assert result["score"] == 100, [v["explanation"] for v in result["verdicts"] if not v["correct"]]
    expect(game.get_by_role("heading", name="What the form told each customer")).to_be_visible()


def test_level4_unlinked_then_linked_in_the_property_sheet(game):
    open_level(game, 4)
    add_subform(game, link=False)

    game.get_by_role("button", name="Form View").click()
    expect(game.locator(".fv-subform-caption")).to_have_text("subSessions: 80 records")  # every session for Amara

    game.get_by_role("button", name="Design View").click()
    game.locator(".dc[data-name='subSessions']").click()
    game.get_by_role("tab", name="Data").click()
    for key in ["linkMasterFields", "linkChildFields"]:
        box = game.locator(f"#prop-{key}")
        box.fill("MemberID")
        box.press("Enter")

    game.get_by_role("button", name="Form View").click()
    expect(game.locator(".fv-subform-caption")).to_have_text("subSessions: 3 records")  # Amara Okafor's own
    game.get_by_role("button", name="Next record").click()
    expect(game.locator(".fv-record")).to_have_text("Record: 2 of 25")
    expect(game.locator(".fv-subform-caption")).to_have_text("subSessions: 2 records")  # Ben Hartley's


def test_level4_unlinked_subform_gives_wrong_answers(game):
    open_level(game, 4)
    add_subform(game, link=False)
    result = run_questions(game)
    assert result["dataQuality"]["points"] < 20
    expect(game.get_by_text("check Link Master Fields and Link Child Fields").first).to_be_visible()


def test_level5_with_the_expression_builder(game):
    open_level(game, 5)

    # txtSessionCount: build DCount from parts.
    game.locator(".dc[data-name='txtSessionCount']").click()
    game.get_by_role("tab", name="Data").click()
    game.get_by_role("button", name="Open the Expression Builder for Control Source").click()
    builder = game.locator("dialog.expression-dialog")
    builder.get_by_label("Table (domain)").select_option("tblSession")
    builder.get_by_label("Where the field").select_option("MemberID")
    builder.get_by_label("equals the form's").select_option("MemberID")
    expect(builder.locator(".eb-expression")).to_have_text('=DCount("*","tblSession","MemberID=" & [MemberID])')
    expect(builder.locator(".eb-result")).to_have_text("For Amara Okafor, this gives: 3")
    builder.get_by_role("button", name="OK").click()
    expect(game.locator("#prop-controlSource")).to_have_value('=DCount("*","tblSession","MemberID=" & [MemberID])')

    # txtTotalHours: stretch mode, typing the whole expression.
    game.locator(".dc[data-name='txtTotalHours']").click()
    game.get_by_role("button", name="Open the Expression Builder for Control Source").click()
    builder.get_by_label("Stretch: type the whole expression myself").check()
    builder.locator("textarea").fill('=DSum("Hours","tblSession","MemberID=" & [MemberID])')
    expect(builder.locator(".eb-result")).to_have_text("For Amara Okafor, this gives: 9")
    builder.get_by_role("button", name="OK").click()

    # Nobody should click into a total: Enabled = No on both calculated controls.
    for name in ["txtSessionCount", "txtTotalHours"]:
        game.locator(f".dc[data-name='{name}']").click()
        game.locator("#prop-enabled").select_option("No")

    game.get_by_role("button", name="Form View").click()
    expect(game.get_by_role("textbox", name="Sessions booked")).to_be_disabled()
    expect(game.get_by_role("textbox", name="Sessions booked")).to_have_value("3")
    expect(game.get_by_role("textbox", name="Total hours")).to_have_value("9")
    game.get_by_role("button", name="Design View").click()

    result = run_questions(game)
    assert result["score"] == 100, [v["explanation"] for v in result["verdicts"] if not v["correct"]]


def test_expression_builder_flags_bad_expressions(game):
    open_level(game, 5)
    game.locator(".dc[data-name='txtSessionCount']").click()
    game.get_by_role("tab", name="Data").click()
    game.get_by_role("button", name="Open the Expression Builder for Control Source").click()
    builder = game.locator("dialog.expression-dialog")
    builder.get_by_label("Stretch: type the whole expression myself").check()
    builder.locator("textarea").fill('=DCount("*","tblSessions")')
    expect(builder.locator(".eb-result")).to_contain_text("can't find the table or query")
    builder.locator("textarea").fill('=DCount("*","tblSession"')
    expect(builder.locator(".eb-result")).to_contain_text("aren't closed")
    builder.get_by_role("button", name="OK").click()
    expect(builder).to_be_visible()  # a broken expression isn't accepted
    builder.get_by_role("button", name="Cancel").click()
    expect(builder).to_have_count(0)


def test_name_error_shows_in_form_view(game):
    open_level(game, 5)
    game.locator(".dc[data-name='txtSessionCount']").click()
    game.get_by_role("tab", name="Data").click()
    box = game.locator("#prop-controlSource")
    box.fill('=DCount("*","tblSessions","MemberID=" & [MemberID])')
    box.press("Enter")
    game.get_by_role("button", name="Form View").click()
    expect(game.get_by_role("textbox", name="Sessions booked")).to_have_value("#Name?")
