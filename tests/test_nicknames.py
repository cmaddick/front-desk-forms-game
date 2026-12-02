"""Nickname word lists (SPEC.md 5): about 60 of each, friendly, no free text."""

import re

from app import nicknames

# Words that must never appear, even inside another word. Checked by hand as well;
# this test stops anyone adding them later by accident.
BLOCKED = [
    "fat", "thick", "ugly", "stupid", "dumb", "slow", "silly", "crazy", "mad", "weird", "lazy", "smelly",
    "hot", "sexy", "naughty", "kinky", "big", "tiny", "short", "tall", "skinny",
    "pig", "cow", "rat", "snake", "weasel", "donkey", "ass", "cock", "bitch", "slug", "worm", "toad",
    "ape", "monkey", "gorilla", "hippo", "elephant", "whale", "walrus", "cougar", "beaver", "tit", "booby",
    "swallow", "sloth", "vulture", "leech", "louse", "maggot",
]


def test_sixty_of_each_with_no_repeats():
    assert len(nicknames.ADJECTIVES) == len(set(nicknames.ADJECTIVES)) == 60
    assert len(nicknames.ANIMALS) == len(set(nicknames.ANIMALS)) == 60


def test_words_are_single_capitalised_words():
    for word in nicknames.ADJECTIVES + nicknames.ANIMALS:
        assert re.fullmatch(r"[A-Z][a-z]{1,11}", word), word


def test_no_blocked_words():
    for word in nicknames.ADJECTIVES + nicknames.ANIMALS:
        for blocked in BLOCKED:
            assert blocked not in word.lower(), f"{word} contains {blocked}"


def test_suggestions_are_valid_and_avoid_taken_names():
    taken = {f"Swift {animal}" for animal in nicknames.ANIMALS}
    for _ in range(50):
        names = nicknames.suggestions(3, taken)
        assert len(set(names)) == 3
        assert all(nicknames.is_valid(name) and name not in taken for name in names)


def test_is_valid():
    assert nicknames.is_valid("Calm Otter")
    for bad in ["calm otter", "Calm", "Calm Otter Extra", "Calm  Otter", "", None, "Rude Word"]:
        assert not nicknames.is_valid(bad)
