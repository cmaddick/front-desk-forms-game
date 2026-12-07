"""Browser tests for Levels 2 and 3: build the model answer through the real UI
(Property Sheet, Tab Order, Choose Builder and the Macro Builder), run the shift
and get full marks."""

import pytest
from playwright.sync_api import expect

CHECKS = [
    ("IsNull([MemberID])", "member-fix", "MemberID"),
    ("IsNull([SessionDate]) Or [SessionDate]>Date()", "date-fix", "SessionDate"),
    ("IsNull([Hours]) Or [Hours]<1 Or [Hours]>4", "hours-fix", "Hours"),
]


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
    expect(page.get_by_role("heading", name="New in this level")).to_be_visible()
    page.get_by_role("button", name="Start building").click()
    page.wait_for_selector(".design-screen")


def select_control(page, name):
    page.locator(f".dc[data-name='{name}']").click()
    expect(page.locator(".ps-chooser")).to_have_value(name)


def set_text_property(page, key, value):
    box = page.locator(f"#prop-{key}")
    box.fill(value)
    box.press("Enter")


def set_choice_property(page, key, value):
    page.locator(f"#prop-{key}").select_option(value)


def focused(page):
    return page.locator(":focus")


def builder(page):
    return page.locator("dialog.macro-builder-dialog")


def add_action(page, list_number, action):
    """Pick an action from the nth Add New Action list in the builder (0 = first)."""
    builder(page).get_by_label("Add New Action").nth(list_number).select_option(action)


def build_checks(page):
    """Fill in the If condition and two Else Ifs, each with a MessageBox and GoToControl."""
    b = builder(page)
    for index, (condition, message_id, control) in enumerate(CHECKS):
        if index == 0:
            b.get_by_label("If condition").fill(condition)
        else:
            b.get_by_role("button", name="Add Else If").click()
            focused(page).fill(condition)  # the cursor moves to the new Else If box
        add_action(page, index, "MessageBox")
        focused(page).select_option(message_id)
        add_action(page, index, "GoToControl")
        focused(page).fill(control)


def run_shift(page):
    page.get_by_role("button", name="Start the shift ▶").click()
    page.wait_for_selector(".debrief", timeout=30_000)
    return page.evaluate("window.frontDeskLastResult")


def test_level2_brief_introduces_the_new_features(game):
    open_level(game, 2)  # opening checks "New in this level" is shown
    game.get_by_role("button", name="Read the brief").click()
    for title in ["Default Value (Property Sheet, Data tab)", "The Macro Builder", "Tab Order"]:
        expect(game.locator(".tips dt", has_text=title)).to_be_visible()
    game.get_by_role("button", name="Start building").click()


def test_level2_starting_form_lets_everything_in(game):
    open_level(game, 2)
    result = run_shift(game)
    assert result["score"] < 30
    assert any(v["outcome"] == "letIn" for v in result["verdicts"])


def test_level2_model_answer_through_the_ui(game):
    open_level(game, 2)

    select_control(game, "SessionDate")
    game.get_by_role("tab", name="Data").click()
    set_text_property(game, "defaultValue", "=Date()")
    select_control(game, "SessionID")
    set_choice_property(game, "enabled", "No")
    set_choice_property(game, "locked", "Yes")

    game.get_by_role("button", name="Tab Order").click()
    dialog = game.locator("dialog", has=game.get_by_text("Custom Order"))
    dialog.get_by_role("button", name="Auto Order").click()
    dialog.get_by_role("button", name="OK").click()

    select_control(game, "cmdSubmit")
    game.get_by_role("tab", name="Event").click()
    game.get_by_role("button", name="Open the builder for On Click").click()
    expect(builder(game)).to_be_visible()  # Level 2's button already has a macro, so no Choose Builder
    build_checks(game)
    builder(game).get_by_role("button", name="Save", exact=True).click()
    expect(builder(game)).to_have_count(0)
    expect(game.locator("#prop-onClick")).to_have_value("[Embedded Macro]")

    result = run_shift(game)
    assert result["score"] == 100, [(v["requestId"], v["explanation"]) for v in result["verdicts"] if not v["correct"]] + [
        r for r in result["designResults"] if not r["passed"]]


def test_syntax_errors_are_flagged_in_the_builder(game):
    open_level(game, 2)
    select_control(game, "cmdSubmit")
    game.get_by_role("button", name="Open the builder for On Click").click()
    condition = builder(game).get_by_label("If condition")
    condition.fill("IsNull([MemberID]")
    condition.press("Tab")
    expect(builder(game).locator(".mb-problem")).to_contain_text("aren't closed")
    expect(condition).to_have_attribute("aria-invalid", "true")


def test_if_block_links_match_access(game):
    """As in Access (issue #7): Add Else comes before Add Else If, and the links
    only show on the selected If block (the innermost one when they're nested)."""
    open_level(game, 2)
    select_control(game, "cmdSubmit")
    game.get_by_role("button", name="Open the builder for On Click").click()
    b = builder(game)
    outer = b.locator(".mb-if").first
    outer_links = outer.locator(":scope > .mb-if-links")

    # Level 2's macro already has an Else, so only Add Else If is offered.
    expect(outer_links.get_by_role("button")).to_have_text(["Add Else If"])
    expect(outer_links).to_have_css("opacity", "0")  # nothing selected yet
    b.get_by_label("If condition").click()
    expect(outer_links).to_have_css("opacity", "1")

    # Without an Else, both links show: Add Else on the left, Add Else If on the right.
    b.get_by_role("button", name="Delete Else").click()
    expect(outer_links.get_by_role("button")).to_have_text(["Add Else", "Add Else If"])
    else_box, else_if_box = (outer_links.get_by_role("button", name=n, exact=True).bounding_box()
                             for n in ("Add Else", "Add Else If"))
    assert else_box["x"] < else_if_box["x"]

    # A nested If takes the selection: only its own links show.
    add_action(game, 0, "If")  # the cursor moves to the new If's condition
    inner_links = outer.locator(".mb-if .mb-if-links")
    expect(inner_links).to_have_css("opacity", "1")
    expect(outer_links).to_have_css("opacity", "0")

    # Clicking where the hidden Add Else sits, on an unselected block, only
    # selects the block: it doesn't add an Else.
    expect(inner_links).to_have_css("pointer-events", "auto")
    expect(outer_links).to_have_css("pointer-events", "none")
    hidden_else = outer_links.get_by_role("button", name="Add Else", exact=True).bounding_box()
    game.mouse.click(hidden_else["x"] + hidden_else["width"] / 2, hidden_else["y"] + hidden_else["height"] / 2)
    expect(b.get_by_role("button", name="Delete Else")).to_have_count(0)
    expect(outer_links).to_have_css("opacity", "1")
    expect(inner_links).to_have_css("opacity", "0")

    # Tabbing onto a hidden link selects its block, so the link shows. Shift+Tab
    # from the Add New Action list after the If reaches its links while hidden.
    b.locator(".mb-canvas > .mb-list > .mb-add").focus()  # outside every If
    expect(outer_links).to_have_css("opacity", "0")
    game.keyboard.press("Shift+Tab")
    expect(outer_links.get_by_role("button", name="Add Else If")).to_be_focused()
    expect(outer_links).to_have_css("opacity", "1")
    expect(inner_links).to_have_css("opacity", "0")


def test_closing_the_builder_asks_about_unsaved_changes(game):
    open_level(game, 2)
    select_control(game, "cmdSubmit")
    game.get_by_role("button", name="Open the builder for On Click").click()
    builder(game).get_by_label("If condition").fill("IsNull([MemberID])")
    builder(game).get_by_role("button", name="Close", exact=True).click()
    question = game.locator("dialog.msgbox")
    expect(question).to_contain_text("Do you want to save the changes")
    question.get_by_role("button", name="No").click()
    expect(builder(game)).to_have_count(0)
    game.get_by_role("button", name="Open the builder for On Click").click()
    expect(builder(game).get_by_label("If condition")).to_have_value("")  # nothing was saved


def test_level3_model_answer_through_the_ui(game):
    open_level(game, 3)
    renames = [("Text0", "SessionID"), ("Combo2", "MemberID"), ("Text4", "SessionDate"), ("Text6", "Hours"),
               ("Check8", "ShoesHired"), ("Check10", "Paid"), ("Command12", "cmdSubmit")]
    game.get_by_role("tab", name="All").click()
    for old, new in renames:
        select_control(game, old)
        set_text_property(game, "name", new)
        expect(game.locator(f".dc[data-name='{new}']")).to_have_count(1)

    select_control(game, "SessionDate")
    set_text_property(game, "defaultValue", "=Date()")
    select_control(game, "SessionID")
    set_choice_property(game, "enabled", "No")
    set_choice_property(game, "locked", "Yes")

    game.locator(".ps-chooser").select_option("")  # the Form itself
    set_choice_property(game, "dataEntry", "Yes")

    # Trait 1: mark the required fields and fix the widths the wizard left.
    for label, caption in [("lblMemberID", "Member *"), ("lblSessionDate", "Session date *"), ("lblHours", "Hours *")]:
        select_control(game, label)
        set_text_property(game, "caption", caption)
        expect(game.locator(f".dc[data-name='{label}']")).to_have_text(caption)
    for name, width, shown in [("SessionID", "2cm", "2.12cm"), ("Hours", "1.5cm", "1.48cm")]:  # snapped to the grid
        select_control(game, name)
        set_text_property(game, "width", width)
        expect(game.locator("#prop-width")).to_have_value(shown)
    game.get_by_role("button", name="Label", exact=True).press("Enter")  # a note explaining the asterisks
    set_text_property(game, "caption", "* required")

    select_control(game, "cmdSubmit")
    game.get_by_role("button", name="Open the builder for On Click").click()
    choose = game.locator("dialog", has=game.get_by_text("Macro Builder", exact=True))
    choose.get_by_role("button", name="OK").click()  # Choose Builder: Macro Builder
    add_action(game, 0, "If")
    build_checks(game)
    builder(game).get_by_role("button", name="Add Else", exact=True).click()
    add_action(game, 3, "SaveRecord")  # lists: three branches, then the Else
    add_action(game, 3, "MessageBox")
    focused(game).select_option("session-saved")
    add_action(game, 3, "GoToRecord")
    focused(game).select_option("New")
    builder(game).get_by_role("button", name="Save", exact=True).click()

    result = run_shift(game)
    assert result["score"] == 100, [(v["requestId"], v["explanation"]) for v in result["verdicts"] if not v["correct"]] + [
        r for r in result["designResults"] if not r["passed"]]
    walk_off = [v for v in result["verdicts"] if v["outcome"] == "walkOff"]
    assert walk_off and "bound-form limitation" in walk_off[0]["explanation"]
    expect(game.locator(".check-bonus")).to_have_text("Nice touch: the “* required” note tells users what the asterisks mean.")


def test_next_level_button(game):
    open_level(game, 1)
    run_shift(game)
    game.get_by_role("button", name="Next level ▶").click()
    expect(game.locator(".panel-title")).to_have_text("Level 2: Check it in the macro")
