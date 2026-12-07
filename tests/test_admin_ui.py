"""End-to-end test of the teacher dashboard: log in, create a room, watch a student
play, see the mistakes, rename and remove players, freeze the room and export CSV."""

import pytest
from playwright.sync_api import expect


@pytest.fixture
def teacher(browser, live_server, admin_password):
    context = browser.new_context(viewport={"width": 1920, "height": 1080}, accept_downloads=True)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(f"{live_server}/admin")
    page.wait_for_selector("body[data-ready='true']")
    page.get_by_label("Admin password").fill(admin_password)
    page.get_by_role("button", name="Log in").click()
    expect(page.get_by_role("heading", name="Create a room")).to_be_visible()
    yield page
    assert errors == [], errors
    context.close()


@pytest.fixture
def student(browser, live_server):
    context = browser.new_context(viewport={"width": 1366, "height": 768})
    context.add_init_script("if (!sessionStorage.getItem('frontdesk:speed')) sessionStorage.setItem('frontdesk:speed', '\"instant\"');")
    page = context.new_page()
    page.goto(live_server)
    page.wait_for_selector("body[data-ready='true']")
    yield page
    context.close()


def create_room(teacher, first_attempt_only=False):
    if first_attempt_only:
        teacher.get_by_label("First attempt only").check()
    teacher.get_by_role("button", name="Create room").click()
    code = teacher.locator(".room-code-big").inner_text()
    assert len(code) == 7
    return code


def student_joins_and_plays(student, code):
    student.get_by_label("Room code").fill(code)
    nickname = student.locator(".nickname-choice input:checked").get_attribute("value")
    student.get_by_role("button", name="Join", exact=True).click()
    student.get_by_role("button", name="Play Level 1").click()
    student.get_by_role("button", name="Start building").click()
    student.get_by_role("button", name="Start the shift ▶").click()
    expect(student.locator(".score-status")).to_contain_text("Your score is on the leaderboard", timeout=20_000)
    return nickname


def test_wrong_password_is_refused(browser, live_server):
    page = browser.new_page()
    page.goto(f"{live_server}/admin")
    page.get_by_label("Admin password").fill("not it")
    page.get_by_role("button", name="Log in").click()
    expect(page.locator(".join-error")).to_have_text("That password isn't right.")
    page.close()


def test_teacher_runs_a_room(teacher, student):
    code = create_room(teacher)
    expect(teacher.get_by_text(f"Nobody has joined yet. Students go to this site and type {code}.")).to_be_visible()

    nickname = student_joins_and_plays(student, code)

    # The dashboard picks up the player, their score and their mistakes.
    players = teacher.locator("section", has=teacher.get_by_role("heading", name="Players (1)"))
    expect(players).to_contain_text(nickname, timeout=10_000)
    expect(teacher.get_by_role("heading", name="Scores (1)")).to_be_visible()
    expect(teacher.locator(".mistake-list").first).to_contain_text("1 of 1")
    expect(teacher.locator(".leaderboard")).to_contain_text(nickname)
    expect(players.locator("thead")).to_contain_text("Exam / 14")
    expect(players.locator("tbody tr").first).to_contain_text("0, Band 0")  # the empty starting form shows nothing yet

    # Export the results.
    with teacher.expect_download() as download_info:
        teacher.get_by_role("link", name="Export CSV").click()
    download = download_info.value
    assert download.suggested_filename == f"frontdesk-{code}.csv"
    content = open(download.path(), encoding="utf-8").read()
    assert content.startswith("nickname,level,score,time_seconds,trait1_interface")
    assert f"{nickname},overall," in content
    assert nickname in content

    # Rename the player: the student's own board follows.
    teacher.get_by_role("button", name=f"Rename {nickname}").click()
    dialog = teacher.locator("dialog")
    new_name = dialog.locator("input:checked").get_attribute("value")
    dialog.get_by_role("button", name="Rename").click()
    expect(players).to_contain_text(new_name, timeout=10_000)

    # Freeze: the student's board shows the final results.
    teacher.get_by_role("button", name="Freeze (final results)").click()
    expect(teacher.locator(".room-status")).to_contain_text("Frozen")
    student.get_by_role("button", name="Leaderboard").first.click()
    expect(student.locator(".lb-status")).to_have_text("Final results")
    expect(student.locator("tr.lb-mine")).to_contain_text(new_name)

    # Remove the player.
    teacher.get_by_role("button", name=f"Remove {new_name}").click()
    teacher.locator("dialog.msgbox").get_by_role("button", name="Yes").click()
    expect(teacher.get_by_role("heading", name="Players (0)")).to_be_visible(timeout=10_000)

    # The room is in the list of rooms.
    teacher.get_by_role("button", name="◀ All rooms").click()
    expect(teacher.get_by_role("button", name=f"Open room {code}")).to_be_visible()


def test_logging_out(teacher):
    teacher.get_by_role("button", name="Log out").click()
    expect(teacher.get_by_label("Admin password")).to_be_visible()
    teacher.reload()
    teacher.wait_for_selector("body[data-ready='true']")
    expect(teacher.get_by_label("Admin password")).to_be_visible()
