"""End-to-end tests for a student downloading their own results (issue #4): the
button on the debrief and leaderboard screens, the file it saves, the note when
scores are still waiting to be sent, closed rooms, and no button when practising."""

import csv
import io

import pytest
from playwright.sync_api import expect

STILL_WAITING = "Some scores haven't reached the server yet, so they aren't in this file."
HEADER = ["level", "attempt", "score", "time_seconds", "counted", "submitted_at"]


@pytest.fixture
def student(browser, live_server):
    """A fresh student page on the join screen, with the shift set to Instant."""
    context = browser.new_context(viewport={"width": 1366, "height": 768}, accept_downloads=True)
    context.add_init_script("if (!sessionStorage.getItem('frontdesk:speed')) sessionStorage.setItem('frontdesk:speed', '\"instant\"');")
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(live_server)
    page.wait_for_selector("body[data-ready='true']")
    yield page
    assert errors == [], errors
    context.close()


def join_room(page, code):
    page.get_by_label("Room code").fill(code)
    nickname = page.locator(".nickname-choice input:checked").get_attribute("value")
    page.get_by_role("button", name="Join", exact=True).click()
    expect(page.locator(".player-info")).to_contain_text(code)
    return nickname


def play_level1(page):
    page.get_by_role("button", name="Play Level 1").click()
    page.get_by_role("button", name="Start building").click()
    page.get_by_role("button", name="Start the shift ▶").click()
    page.wait_for_selector(".debrief", timeout=20_000)
    return page.evaluate("window.frontDeskLastResult")


def download_results(page):
    """Click the button and return (file name, CSV rows)."""
    with page.expect_download() as download_info:
        page.get_by_role("button", name="Download my results (CSV)").click()
    download = download_info.value
    with open(download.path(), encoding="utf-8", newline="") as file:
        rows = list(csv.reader(io.StringIO(file.read())))
    return download.suggested_filename, rows


def test_download_from_the_debrief(student, make_room):
    code = make_room()
    nickname = join_room(student, code)
    result = play_level1(student)
    expect(student.locator(".score-status")).to_contain_text("Your score is on the leaderboard")

    filename, rows = download_results(student)
    assert filename == f"frontdesk-{code}-{nickname.lower().replace(' ', '-')}.csv"
    assert rows[0] == HEADER
    assert rows[1][:3] == ["level1", "1", str(result["score"])]
    assert rows[1][4] == "yes"
    expect(student.locator(".export-status")).to_have_text(f"✓ Downloaded {filename}.")


def test_download_from_the_leaderboard_of_a_frozen_room(student, make_room, set_room_status):
    code = make_room()
    join_room(student, code)
    play_level1(student)
    expect(student.locator(".score-status")).to_contain_text("Your score is on the leaderboard")
    set_room_status(code, "frozen")

    student.get_by_role("button", name="Leaderboard").first.click()
    expect(student.locator(".lb-status")).to_have_text("Final results")
    _filename, rows = download_results(student)
    assert len(rows) == 2


def test_scores_still_waiting_are_mentioned(student, make_room):
    code = make_room()
    join_room(student, code)
    student.route("**/api/scores", lambda route: route.abort())  # scores can't be sent, but the download can
    play_level1(student)
    expect(student.locator(".score-status")).to_contain_text("Leaderboard offline")

    _filename, rows = download_results(student)
    assert rows == [HEADER]
    expect(student.locator(".export-status")).to_have_text(STILL_WAITING)


def test_waiting_scores_are_sent_before_the_download(student, make_room):
    code = make_room()
    join_room(student, code)
    student.route("**/api/scores", lambda route: route.abort())
    play_level1(student)
    expect(student.locator(".score-status")).to_contain_text("Leaderboard offline")

    student.unroute("**/api/scores")  # the connection is back, but the quiet retry hasn't run yet
    _filename, rows = download_results(student)
    assert len(rows) == 2
    expect(student.locator(".export-status")).not_to_have_text(STILL_WAITING)


def test_closed_room_says_why(student, make_room, set_room_status):
    code = make_room()
    join_room(student, code)
    play_level1(student)
    set_room_status(code, "closed")
    student.get_by_role("button", name="Download my results (CSV)").click()
    expect(student.locator(".export-status")).to_have_text(
        "Your results couldn't be downloaded: This room has closed, so its results can't be downloaded any more.")


def test_no_button_when_practising(student):
    student.get_by_role("button", name="Practise without joining a room").click()
    student.locator("dialog.msgbox").get_by_role("button", name="OK").click()
    play_level1(student)
    expect(student.locator(".score-status")).to_contain_text("practising")
    expect(student.get_by_role("button", name="Download my results (CSV)")).to_have_count(0)
