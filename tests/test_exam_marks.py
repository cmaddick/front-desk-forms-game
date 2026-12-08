"""The exam-style Activity 6 estimate (SPEC.md 4.7).

The same sums are done in the browser (app/static/js/engine/examMarks.js) and
on the server (app/exam_marks.py), so these tests check both and that they agree.
"""

import json
import random
from pathlib import Path

import pytest

from app import exam_marks

PACK = json.loads((Path(__file__).resolve().parent.parent / "scenarios" / "cliffside.json").read_text(encoding="utf-8"))
LEVELS = PACK["levels"]
TODAY = {"$date": "2026-12-02"}


def level(level_id):
    return next(item for item in LEVELS if item["id"] == level_id)


def as_ints(traits):
    """JSON from the browser has string keys."""
    return {int(trait): value for trait, value in traits.items()}


@pytest.fixture
def play(js):
    """Play a level with its whole pool. `start_from` is modelAnswer or startingDesign."""

    def run(level_id, start_from="modelAnswer"):
        return js("""
            const level = e.findLevel(pack, arg.level);
            const design = JSON.parse(JSON.stringify(level[arg.startFrom]));
            const db = e.databaseFromPack(pack);
            const result = level.formStyle === 'formB'
                ? e.playFormBLevel(level, design, db, { today: arg.today, items: e.resolveWholePool(level.questions, arg.today) })
                : e.playInputLevel(level, design, db, { today: arg.today, queueItems: e.resolveWholePool(level.queue, arg.today) });
            return window.plain(result);
        """, {"level": level_id, "startFrom": start_from, "today": TODAY})

    return run


# ------------------------------------------------------------------ bands and marks

@pytest.mark.parametrize("mark, band", [(0, 0), (1, 1), (4, 1), (5, 2), (7, 2), (8, 3), (10, 3), (11, 4), (14, 4)])
def test_bands_match_the_exam(js, mark, band):
    assert exam_marks.band_for(mark) == band
    assert js("return e.bandFor(arg)", mark) == band


@pytest.mark.parametrize("fraction, mark", [(0, 0), (0.001, 1), (0.25, 4), (0.5, 7), (0.75, 11), (0.99, 14), (1, 14)])
def test_marks_from_the_share_shown(js, fraction, mark):
    assert exam_marks.mark_for(fraction) == mark
    assert js("return e.markFor(arg)", fraction) == mark


def test_every_check_and_customer_block_has_a_trait():
    for item in LEVELS:
        assert (item.get("queue") or item["questions"])["trait"] in (1, 2, 3), item["id"]
        for check in item["designChecks"]:
            assert check["trait"] in (1, 2, 3), (item["id"], check["id"])


def test_each_level_can_show_100_points_in_all(js):
    for item in LEVELS:
        maxima = exam_marks.level_trait_max(item)
        assert sum(maxima.values()) == 100, item["id"]
        assert as_ints(js("return e.levelTraitMax(e.findLevel(pack, arg))", item["id"])) == maxima


def test_the_game_covers_all_three_traits():
    totals = {trait: sum(exam_marks.level_trait_max(item)[trait] for item in LEVELS) for trait in (1, 2, 3)}
    assert all(points > 0 for points in totals.values()), totals


# ------------------------------------------------------------------ evidence from a level

@pytest.mark.parametrize("level_id", ["level1", "level2", "level3", "level4", "level5"])
def test_model_answers_show_everything(play, level_id):
    result = play(level_id)
    assert as_ints(result["traits"]) == exam_marks.level_trait_max(level(level_id))


def test_evidence_is_marked_positively(play):
    """A wrong outcome loses points in the game's score, but nothing in the exam-style evidence."""
    result = play("level2", start_from="startingDesign")
    quality = result["dataQuality"]
    assert quality["wrong"] > 0 and quality["right"] > 0
    assert quality["positivePoints"] == round(quality["right"] * quality["share"])
    assert quality["positivePoints"] > quality["points"]
    assert as_ints(result["traits"])[3] >= quality["positivePoints"]  # Level 2's customers are trait 3


def test_the_evidence_adds_up_to_about_the_level_score_when_nothing_is_lost(play):
    result = play("level4", start_from="startingDesign")  # Form B: no penalty in the points either
    assert abs(sum(result["traits"].values()) - result["score"]) <= 1


# ------------------------------------------------------------------ the estimate

def test_everything_shown_is_14_band_4():
    full = {item["id"]: exam_marks.level_trait_max(item) for item in LEVELS}
    estimate = exam_marks.estimate(LEVELS, full)
    assert (estimate["mark"], estimate["band"]) == (14, 4)
    assert [(t["trait"], t["band"]) for t in estimate["traits"]] == [(1, 4), (2, 4), (3, 4)]


def test_nothing_played_is_0_band_0():
    estimate = exam_marks.estimate(LEVELS, {})
    assert (estimate["mark"], estimate["band"]) == (0, 0)


def test_unplayed_levels_count_as_nothing_shown():
    """Full marks on Levels 1-3 alone show nothing for trait 2, so the estimate is capped."""
    played = {item["id"]: exam_marks.level_trait_max(item) for item in LEVELS[:3]}
    estimate = exam_marks.estimate(LEVELS, played)
    by_trait = {t["trait"]: t for t in estimate["traits"]}
    assert by_trait[2]["earned"] == 0 and by_trait[2]["band"] == 0
    assert by_trait[1]["band"] == 4 and by_trait[3]["band"] == 4
    assert (estimate["mark"], estimate["band"]) == (9, 3)  # two traits out of three: 2/3 of 14


def test_traits_a_room_cant_show_are_left_out():
    only_level4 = [level("level4")]
    estimate = exam_marks.estimate(only_level4, {"level4": {1: 4, 2: 96, 3: 0}})
    assert [t["trait"] for t in estimate["traits"]] == [1, 2]
    assert estimate["mark"] == 14


def test_evidence_above_a_levels_maximum_is_capped():
    estimate = exam_marks.estimate([level("level1")], {"level1": {1: 500, 3: 500}})
    assert all(t["earned"] == t["max"] for t in estimate["traits"])


def test_browser_and_server_agree(js):
    """Random evidence for random sets of levels gives the same estimate on both sides."""
    chances = random.Random(5)
    cases = []
    for _ in range(40):
        levels = [item for item in LEVELS if chances.random() < 0.7] or [LEVELS[0]]
        evidence = {}
        for item in levels:
            if chances.random() < 0.8:
                maxima = exam_marks.level_trait_max(item)
                evidence[item["id"]] = {trait: chances.randint(0, top) for trait, top in maxima.items()}
        cases.append({"levels": [item["id"] for item in levels], "evidence": evidence})

    from_browser = js("""
        return arg.map(({ levels, evidence }) =>
            e.estimateActivity6(levels.map((id) => e.findLevel(pack, id)), evidence));
    """, [{"levels": c["levels"], "evidence": {k: {str(t): v for t, v in e.items()} for k, e in c["evidence"].items()}} for c in cases])
    for case, browser in zip(cases, from_browser):
        server = exam_marks.estimate([level(i) for i in case["levels"]], case["evidence"])
        assert browser == server, case
