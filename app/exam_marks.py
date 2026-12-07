"""The exam-style estimate for Activity 6 (SPEC.md 4.7).

The real exam marks Activity 6 (Interface and functionality) out of 14 in
bands: Band 0 = 0, Band 1 = 1-4, Band 2 = 5-7, Band 3 = 8-10, Band 4 = 11-14.
Examiners look at it as a whole, guided by four traits. The game gathers
evidence for the first three; the fourth (functionality) is awarded from how
well the rest works, so it is the overall mark itself.

Each design check and each level's customer queue or questions is tagged in
the scenario pack with the trait it gives evidence for. A level result sends
the points earned for each trait (marked positively: nothing is taken away for
mistakes). This module adds those up across a player's levels and turns them
into an estimated mark and band.

app/static/js/engine/examMarks.js does exactly the same sums in the browser.
If you change one, change the other: tests/test_exam_marks.py checks they agree.
"""

import math

ACTIVITY_MAX = 14
TRAITS = (1, 2, 3)
TRAIT_NAMES = {
    1: "Interface",
    2: "Criteria and calculations",
    3: "Validation and automation",
}
DATA_MAX = 70  # the customer part of every level (SPEC.md 4.6)

# The highest mark in each band. Band 0 is a mark of 0.
BAND_TOP = {0: 0, 1: 4, 2: 7, 3: 10, 4: 14}


def band_for(mark):
    """The band a mark out of 14 falls in."""
    for band, top in BAND_TOP.items():
        if mark <= top:
            return band
    return 4


def mark_for(fraction):
    """A mark out of 14 for the share of the evidence shown (0 to 1).

    Anything shown at all earns at least 1, as in the exam's Band 1.
    Rounds halves up, the same as JavaScript's Math.round.
    """
    if fraction <= 0:
        return 0
    return min(ACTIVITY_MAX, max(1, math.floor(ACTIVITY_MAX * fraction + 0.5)))


def level_trait_max(level):
    """The most a level can show for each trait: {1: points, 2: points, 3: points}."""
    maxima = {trait: 0 for trait in TRAITS}
    data = level.get("queue") or level.get("questions") or {}
    if data.get("trait") in maxima:
        maxima[data["trait"]] += DATA_MAX
    for check in level.get("designChecks", []):
        if check.get("trait") in maxima:
            maxima[check["trait"]] += check["points"]
    return {trait: math.ceil(points) for trait, points in maxima.items()}


def estimate(levels, evidence_by_level):
    """The Activity 6 estimate.

    levels: the levels in scope (the room's open levels), from the scenario pack.
    evidence_by_level: {level id: {1: points, 2: points, 3: points}} for the
    levels played. Missing levels count as nothing shown yet.

    Returns {"mark", "band", "max", "traits": [{"trait", "name", "earned",
    "max", "mark", "band"}]}. A trait with no evidence possible in these levels
    is left out, and the mark is the average of the traits that are in.
    """
    traits = []
    for trait in TRAITS:
        possible = sum(level_trait_max(level)[trait] for level in levels)
        if possible == 0:
            continue
        earned = 0
        for level in levels:
            shown = (evidence_by_level.get(level["id"]) or {}).get(trait) or 0
            earned += min(shown, level_trait_max(level)[trait])
        trait_mark = mark_for(earned / possible)
        traits.append({
            "trait": trait,
            "name": TRAIT_NAMES[trait],
            "earned": earned,
            "max": possible,
            "mark": trait_mark,
            "band": band_for(trait_mark),
        })
    if not traits:
        return {"mark": 0, "band": 0, "max": ACTIVITY_MAX, "traits": []}
    fraction = sum(t["earned"] / t["max"] for t in traits) / len(traits)
    mark = mark_for(fraction)
    return {"mark": mark, "band": band_for(mark), "max": ACTIVITY_MAX, "traits": traits}
