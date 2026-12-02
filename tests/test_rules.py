"""Checks for the rules in CLAUDE.md that must never be broken."""

import re
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
ENGINE_DIR = REPO_ROOT / "app" / "static" / "js" / "engine"
GAME_DIRS = [REPO_ROOT / "app", REPO_ROOT / "scenarios"]

# Scenarios from the existing lesson packs that the game must never mention.
# Written in pieces so this file doesn't trip its own check if it's ever widened.
FORBIDDEN = ["Trail" + "Blaze", "Wag" + "tail", "Diss" + "ford", "cara" + "van", "gym"]


def game_files():
    for folder in GAME_DIRS:
        for path in folder.rglob("*"):
            if path.is_file() and path.suffix in {".js", ".py", ".json", ".html", ".css"}:
                yield path


def test_engine_never_uses_eval_or_new_function():
    for path in ENGINE_DIR.glob("*.js"):
        code = path.read_text(encoding="utf-8")
        assert not re.search(r"\beval\s*\(", code), path.name
        assert not re.search(r"new\s+Function\s*\(", code), path.name


def test_no_lesson_pack_scenarios_are_mentioned():
    for path in game_files():
        text = path.read_text(encoding="utf-8").lower()
        for word in FORBIDDEN:
            assert word.lower() not in text, f"{path.relative_to(REPO_ROOT)} mentions {word}"


def test_no_third_party_urls_in_the_game():
    """Everything is served from our own subdomain (SPEC.md 2). Schema $id/$schema are identifiers, not fetched."""
    for path in game_files():
        if path.name == "schema.json":
            continue
        text = path.read_text(encoding="utf-8")
        assert not re.search(r"https?://", text), path.relative_to(REPO_ROOT)


def test_engine_has_no_validation_rule_properties():
    """SPEC.md 3.4: no Validation Rule, Validation Text or Input Mask anywhere in the engine."""
    for path in ENGINE_DIR.glob("*.js"):
        code = path.read_text(encoding="utf-8").lower()
        for name in ("validationrule", "validationtext", "inputmask"):
            assert name not in code, f"{path.name} mentions {name}"
