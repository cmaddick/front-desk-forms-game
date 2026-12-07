"""Browser tests for selecting several controls in Design View (issue #3): Shift+click,
Ctrl+click, a selection box and Ctrl+A, then moving, resizing and deleting them together."""

import pytest
from playwright.sync_api import expect


@pytest.fixture
def game(browser, live_server):
    """Level 1 in practice mode with FirstName, Surname and Mobile on the form."""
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
    page.get_by_role("button", name="Play Level 1").click()
    page.get_by_role("button", name="Start building").click()
    page.wait_for_selector(".design-screen")
    for name in ("FirstName", "Surname", "Mobile"):
        page.locator(f".fl-field[aria-label^='{name} (']").dblclick()
        expect(control(page, name)).to_have_count(1)
    yield page
    assert errors == [], errors
    context.close()


def control(page, name):
    return page.locator(f".dc[data-name='{name}']")


def saved(page, name):
    """A control as saved in sessionStorage: { left, top, width, height, ... }."""
    design = page.evaluate("JSON.parse(sessionStorage.getItem('frontdesk:design:level1'))")
    return next((c for c in design["controls"] if c["name"] == name), None)


def selected_names(page):
    return page.locator(".dc.selected").evaluate_all("els => els.map(e => e.dataset.name)")


def drag_by(page, locator, dx, dy):
    box = locator.bounding_box()
    x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + dx / 2, y + dy / 2, steps=4)
    page.mouse.move(x + dx, y + dy, steps=4)
    page.mouse.up()


def test_shift_click_selects_several_and_dragging_moves_them_all(game):
    control(game, "FirstName").click()
    control(game, "Mobile").click(modifiers=["Shift"])
    assert sorted(selected_names(game)) == ["FirstName", "Mobile"]
    expect(game.locator(".ps-selection")).to_have_text("Selection type: Multiple selection")

    before = {n: saved(game, n) for n in ("FirstName", "lblFirstName", "Mobile", "lblMobile", "Surname")}
    drag_by(game, control(game, "Mobile"), 40, 16)
    after = {n: saved(game, n) for n in before}
    for name in ("FirstName", "lblFirstName", "Mobile", "lblMobile"):
        assert after[name]["left"] == before[name]["left"] + 40, name
        assert after[name]["top"] == before[name]["top"] + 16, name
    assert after["Surname"] == before["Surname"]  # not selected
    assert sorted(selected_names(game)) == ["FirstName", "Mobile"]  # still selected after the drag


def test_ctrl_click_takes_a_control_out_and_a_plain_click_selects_just_one(game):
    control(game, "FirstName").click()
    control(game, "Surname").click(modifiers=["Control"])
    control(game, "Mobile").click(modifiers=["Control"])
    assert sorted(selected_names(game)) == ["FirstName", "Mobile", "Surname"]
    control(game, "Surname").click(modifiers=["Control"])
    assert sorted(selected_names(game)) == ["FirstName", "Mobile"]
    control(game, "Mobile").click()
    assert selected_names(game) == ["Mobile"]
    expect(game.locator(".ps-chooser")).to_have_value("Mobile")


def test_a_selection_box_selects_what_it_touches_and_delete_removes_them(game):
    detail = game.locator(".section-body[data-section='Detail']")
    first = control(game, "FirstName").bounding_box()
    surname = control(game, "Surname").bounding_box()
    # Start in empty space to the right of the text boxes and drag up and left over FirstName and Surname.
    start_x = first["x"] + first["width"] + 20
    start_y = surname["y"] + surname["height"] - 4
    assert detail.bounding_box()["x"] + detail.bounding_box()["width"] > start_x
    game.mouse.move(start_x, start_y)
    game.mouse.down()
    game.mouse.move(first["x"] + 10, first["y"] + 4, steps=5)
    expect(game.locator(".selection-box")).to_have_count(1)
    game.mouse.up()
    expect(game.locator(".selection-box")).to_have_count(0)
    assert sorted(selected_names(game)) == ["FirstName", "Surname"]

    game.keyboard.press("Delete")
    expect(control(game, "FirstName")).to_have_count(0)
    expect(control(game, "Surname")).to_have_count(0)
    expect(control(game, "lblSurname")).to_have_count(0)
    expect(control(game, "Mobile")).to_have_count(1)
    assert saved(game, "FirstName") is None


def test_ctrl_a_selects_everything_and_arrow_keys_move_and_resize_it(game):
    control(game, "Surname").click()
    game.keyboard.press("Control+a")
    names = selected_names(game)
    # Level 1 has no title to begin with (issue #17), so the Form Footer's button stands in for the other sections.
    assert {"FirstName", "Surname", "Mobile", "lblFirstName", "cmdSubmit"} <= set(names)

    before = {n: saved(game, n) for n in ("FirstName", "Mobile", "cmdSubmit")}
    game.keyboard.press("ArrowRight")
    game.keyboard.press("ArrowDown")
    game.keyboard.press("Shift+ArrowRight")
    after = {n: saved(game, n) for n in before}
    for name in before:
        assert after[name]["left"] == before[name]["left"] + 8, name
        assert after[name]["top"] == before[name]["top"] + 8, name
        assert after[name]["width"] > before[name]["width"], name  # widths snap to the grid
    assert len(selected_names(game)) == len(names)  # the selection survives the redraws


def test_clicking_empty_space_clears_a_multiple_selection(game):
    control(game, "FirstName").click()
    control(game, "Mobile").click(modifiers=["Shift"])
    detail = game.locator(".section-body[data-section='Detail']")
    box = detail.bounding_box()
    game.mouse.click(box["x"] + box["width"] - 10, box["y"] + box["height"] - 10)
    assert selected_names(game) == []
    expect(game.locator(".ps-selection")).to_have_text("Selection type: Form")


def test_dragging_any_control_of_a_group_moves_the_whole_group(game):
    control(game, "FirstName").click()
    control(game, "Mobile").click(modifiers=["Shift"])  # Mobile now has the focus
    before = {n: saved(game, n) for n in ("FirstName", "lblFirstName", "Mobile", "lblMobile")}
    drag_by(game, control(game, "FirstName"), 24, 8)
    after = {n: saved(game, n) for n in before}
    for name in before:
        assert after[name]["left"] == before[name]["left"] + 24, name
        assert after[name]["top"] == before[name]["top"] + 8, name
    assert sorted(selected_names(game)) == ["FirstName", "Mobile"]


def test_a_locked_form_can_be_multi_selected_but_not_changed(game):
    """Issue #6: a form that scored 100 can be looked at but not changed, even several controls at once."""
    game.evaluate("sessionStorage.setItem('frontdesk:complete:level1', 'true')")
    game.reload()
    game.wait_for_selector("body[data-ready='true']")
    game.get_by_role("button", name="Play Level 1").click()
    game.get_by_role("button", name="Start building").click()
    expect(game.locator(".goal-bar .locked-note")).to_be_visible()

    control(game, "FirstName").click()
    control(game, "Mobile").click(modifiers=["Shift"])
    game.keyboard.press("Control+a")
    assert {"FirstName", "Surname", "Mobile"} <= set(selected_names(game))
    expect(game.get_by_role("button", name="Delete the selected controls")).to_be_disabled()

    before = {n: saved(game, n) for n in ("FirstName", "Surname", "Mobile")}
    game.keyboard.press("ArrowRight")
    game.keyboard.press("Shift+ArrowDown")
    game.keyboard.press("Delete")
    drag_by(game, control(game, "Surname"), 40, 16)
    assert {n: saved(game, n) for n in before} == before
    # With nothing to drag, a plain click on one control of the group selects just that one.
    assert selected_names(game) == ["Surname"]
