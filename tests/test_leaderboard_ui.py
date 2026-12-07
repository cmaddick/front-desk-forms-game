"""End-to-end tests (SPEC.md 12): join a room, play Level 1, see the score on the
board; the teacher freezes the room and later scores are refused; the game keeps
working when the server can't be reached."""

import json
import urllib.request

import pytest
from playwright.sync_api import expect


@pytest.fixture
def student(browser, live_server):
    """A fresh student page on the join screen, with the shift set to Instant."""
    context = browser.new_context(viewport={"width": 1366, "height": 768})
    context.add_init_script("if (!sessionStorage.getItem('frontdesk:speed')) sessionStorage.setItem('frontdesk:speed', '\"instant\"');")
    page = context.new_page()
    page.goto(live_server)
    page.wait_for_selector("body[data-ready='true']")
    yield page
    context.close()


def join_room(page, code):
    page.get_by_label("Room code").fill(code.lower().replace("-", ""))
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


def api(base, method, path, body=None):
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(base + path, data=data, method=method, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(request) as response:
        return json.load(response)


def test_join_screen_has_privacy_note_and_nicknames(student):
    assert student.get_by_text("We only store your nickname and your scores for this lesson").is_visible()
    first = student.locator(".nickname-choice label").all_inner_texts()
    assert len(first) == 3
    student.get_by_role("button", name="Show me three more").click()
    expect(student.locator(".nickname-choice label").first).not_to_have_text(first[0])


def test_wrong_room_code(student):
    student.get_by_label("Room code").fill("ZZ-0000")
    student.get_by_role("button", name="Join", exact=True).click()
    expect(student.locator(".join-error")).to_contain_text("can't find that room")


def test_join_play_and_see_the_score_on_the_board(student, make_room):
    code = make_room()
    nickname = join_room(student, code)
    result = play_level1(student)
    expect(student.locator(".score-status")).to_contain_text("Your score is on the leaderboard")

    student.get_by_role("button", name="Leaderboard").first.click()
    mine = student.locator("tr.lb-mine")
    expect(mine).to_contain_text(nickname)
    expect(mine).to_contain_text("(you)")
    expect(mine.locator(".lb-score")).to_have_text(str(result["score"]))
    expect(student.locator(".lb-status")).to_have_text("Live")


def test_debrief_and_board_show_the_exam_style_mark(student, make_room, live_server):
    """SPEC.md 4.7: the debrief shows each trait's band and the Activity 6 estimate,
    and the Overall tab shows the same estimate from the server."""
    from app import exam_marks

    code = make_room(levels=("level1", "level2"))
    join_room(student, code)
    student.evaluate("""async () => {
        const pack = await (await fetch('/api/scenarios/cliffside')).json();
        const level = pack.levels.find((l) => l.id === 'level1');
        sessionStorage.setItem('frontdesk:design:level1', JSON.stringify(level.modelAnswer));
    }""")
    result = play_level1(student)
    assert result["score"] == 100
    assert result["traits"] == {"1": 96, "2": 0, "3": 4}

    section = student.locator(".debrief .exam-mark")
    expect(section.locator("tbody tr")).to_have_count(2)  # Level 1 shows traits 1 and 3
    expect(section).to_contain_text("1. Interface")
    expect(section).to_contain_text("96 / 96")
    expect(section).to_contain_text("Nothing: it's all there.")
    pack = api(live_server, "GET", "/api/scenarios/cliffside")
    levels = [level for level in pack["levels"] if level["id"] in ("level1", "level2")]
    expected = exam_marks.estimate(levels, {"level1": {1: 96, 2: 0, 3: 4}})
    expect(section).to_contain_text(f"Activity 6 estimate: {expected['mark']} / 14 (Band {expected['band']})")
    expect(section).to_contain_text("1 of 2 played")
    expect(student.locator(".score-status")).to_contain_text("Your score is on the leaderboard")

    student.get_by_role("button", name="Leaderboard").first.click()
    mine = student.locator("tr.lb-mine")
    expect(mine.locator(".lb-estimate")).to_have_text(str(expected["mark"]))
    expect(mine.locator(".lb-band")).to_have_text(f"Band {expected['band']}")
    student.get_by_role("tab", name="Level 1").click()
    expect(student.locator(".lb-estimate")).to_have_count(0)  # level tabs show points only


def test_refresh_keeps_the_player(student, make_room):
    code = make_room()
    nickname = join_room(student, code)
    student.reload()
    student.wait_for_selector("body[data-ready='true']")
    expect(student.locator(".player-info")).to_contain_text(nickname)


def test_levels_not_open_in_the_room_cannot_be_played(student, make_room):
    code = make_room(levels=("level2",))
    join_room(student, code)
    assert student.get_by_role("button", name="Play Level").count() == 1  # only level 2 is open
    assert student.get_by_text("Not open in this room").count() == 4


def test_frozen_room_refuses_scores_and_shows_final_results(student, make_room, set_room_status):
    code = make_room()
    join_room(student, code)
    set_room_status(code, "frozen")
    play_level1(student)
    expect(student.locator(".score-status")).to_contain_text("wasn't added")
    expect(student.locator(".score-status")).to_contain_text("frozen")
    student.get_by_role("button", name="Leaderboard").first.click()
    expect(student.locator(".lb-status")).to_have_text("Final results")


def test_game_keeps_working_offline_and_sends_the_score_later(student, make_room):
    code = make_room()
    nickname = join_room(student, code)

    student.route("**/api/**", lambda route: route.abort())  # the server can't be reached
    result = play_level1(student)
    assert result["score"] >= 0
    expect(student.locator(".score-status")).to_contain_text("Leaderboard offline")

    student.unroute("**/api/**")  # the connection is back
    student.evaluate("window.dispatchEvent(new Event('online'))")
    expect(student.locator(".score-status")).to_contain_text("Your score is on the leaderboard")
    board = student.evaluate(f"fetch('/api/rooms/{code}/board').then(r => r.json())")
    assert board["byLevel"]["level1"][0]["nickname"] == nickname


def test_leaderboard_says_when_it_is_offline(student, make_room):
    code = make_room()
    join_room(student, code)
    student.route("**/api/**", lambda route: route.abort())
    student.locator("#leaderboard-button").click()
    expect(student.locator(".lb-status")).to_contain_text("Leaderboard offline", timeout=20_000)


def test_projector_board_updates_live(browser, live_server, make_room, set_room_status):
    code = make_room()
    context = browser.new_context(viewport={"width": 1920, "height": 1080})
    page = context.new_page()
    page.goto(f"{live_server}/board/{code}")
    expect(page.locator(".lb-status")).to_have_text("Live")
    expect(page.get_by_text("Nobody has joined yet.")).to_be_visible()

    nickname = api(live_server, "GET", f"/api/nicknames?room={code}")["nicknames"][0]
    token = api(live_server, "POST", f"/api/rooms/{code}/join", {"nickname": nickname})["token"]
    api(live_server, "POST", "/api/scores", {"token": token, "level": "level1", "score": 77, "timeMs": 90_000, "mistakeKeys": []})
    expect(page.locator(".lb-table")).to_contain_text(nickname, timeout=5_000)
    expect(page.locator(".lb-table")).to_contain_text("77")

    set_room_status(code, "frozen")
    expect(page.locator(".lb-status")).to_have_text("Final results", timeout=5_000)
    context.close()
