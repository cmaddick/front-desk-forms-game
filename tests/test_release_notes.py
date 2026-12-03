"""Tests for .github/scripts/release_notes.py (the parts that don't need GitHub)."""

import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location("release_notes", ROOT / ".github" / "scripts" / "release_notes.py")
release_notes = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(release_notes)

CHANGELOG = """# Changelog

Intro.

## [Unreleased]

- Not yet.

## [1.0.1] - 2026-12-04

### Fixed

- The nginx example works on Ubuntu 22.04.

## [1.0.0] - 2026-12-02

The first release.
"""


def test_read_version_matches_the_app():
    from app import __version__

    assert release_notes.read_version() == __version__


def test_changelog_section_is_just_that_version():
    section = release_notes.changelog_section(CHANGELOG, "1.0.1")
    assert section == "### Fixed\n\n- The nginx example works on Ubuntu 22.04."
    assert release_notes.changelog_section(CHANGELOG, "1.0.0") == "The first release."
    assert release_notes.changelog_section(CHANGELOG, "2.0.0") is None


def test_changelog_has_an_entry_for_the_current_version():
    changelog = (ROOT / "CHANGELOG.md").read_text(encoding="utf-8")
    assert release_notes.changelog_section(changelog, release_notes.read_version())


def test_previous_tag_compares_versions_as_numbers():
    tags = ["v1.0.0", "v1.2.0", "v1.10.0", "v2.0.0", "nightly", "v1.9.9-beta"]
    assert release_notes.previous_tag(tags, "1.10.1") == "v1.10.0"
    assert release_notes.previous_tag(tags, "1.10.0") == "v1.2.0"
    assert release_notes.previous_tag(tags, "1.0.0") is None
    assert release_notes.previous_tag([], "1.0.0") is None


def test_issues_are_grouped_by_label():
    issues = [
        {"number": 8, "title": "Dark mode", "labels": ["enhancement"]},
        {"number": 7, "title": "Else If in the wrong place", "labels": ["bug"]},
        {"number": 9, "title": "Tidy the README", "labels": ["documentation"]},
        {"number": 6, "title": "Lock editing at 100%", "labels": ["Bug"]},
    ]
    groups = release_notes.group_issues(issues)
    assert [heading for heading, _ in groups] == ["Fixed", "Added and improved", "Other issues"]
    assert [issue["number"] for issue in groups[0][1]] == [6, 7]


def test_notes_have_the_changelog_issues_and_pull_requests():
    issues = [{"number": 7, "title": "Else If in the wrong place", "labels": ["bug"], "fixedBy": [12]}]
    pulls = [{"number": 12, "title": "Put Else If where Access puts it"}]
    notes = release_notes.format_notes(
        "1.0.1", "### Fixed\n\n- nginx.", issues, pulls, "v1.0.0", "owner/repo"
    )
    assert notes.startswith("### Fixed\n\n- nginx.\n")
    assert "## Issues closed in this release" in notes
    assert "### Fixed\n\n- Else If in the wrong place (#7) (fixed in #12)" in notes
    assert "- Put Else If where Access puts it (#12)" in notes
    assert '"version": "1.0.1"' in notes
    assert "https://github.com/owner/repo/compare/v1.0.0...v1.0.1" in notes


def test_pull_requests_in_the_release():
    pulls = [
        # merged into main inside this release
        {"number": 9, "title": "Workflow", "baseRefName": "main", "headRefOid": "h9", "mergeCommit": {"oid": "m9"}},
        # GitHub marked it merged because #9 brought its commits in: its "merge commit" is its own head
        {"number": 2, "title": "nginx", "baseRefName": "main", "headRefOid": "h2", "mergeCommit": {"oid": "h2"}},
        # its merge commit is new here, but its work was already in the previous release
        {"number": 1, "title": "First", "baseRefName": "main", "headRefOid": "h1", "mergeCommit": {"oid": "m1"}},
        # the main-into-release pull request itself
        {"number": 10, "title": "Release v1.0.1", "baseRefName": "release", "headRefOid": "m9", "mergeCommit": {"oid": "m10"}},
        # from an earlier release
        {"number": 5, "title": "Old", "baseRefName": "main", "headRefOid": "h5", "mergeCommit": {"oid": "m5"}},
    ]
    shas = ["m10", "m9", "h9", "h2", "m1"]
    found = release_notes.pulls_in_release(pulls, shas, "v1.0.0", "release", is_released=lambda sha, _: sha == "h1")
    assert [pull["number"] for pull in found] == [9, 2]


def test_notes_without_issues_or_pull_requests():
    notes = release_notes.format_notes("1.0.0", "First.", [], [], None, "owner/repo")
    assert "Issues closed" not in notes
    assert "Pull requests" not in notes
    assert "compare" not in notes
