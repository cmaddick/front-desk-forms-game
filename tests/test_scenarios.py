"""Scenario pack tests: the default pack passes the schema, broken packs never crash
the loader, and every queue item's expected result is correct (SPEC.md 12)."""

import copy
import json
import re
from datetime import date, datetime, timedelta

import pytest

from app import scenarios

PACK_PATH = scenarios.SCENARIO_DIR / "cliffside.json"


@pytest.fixture(scope="module")
def pack():
    with open(PACK_PATH, encoding="utf-8") as pack_file:
        return json.load(pack_file)


def test_default_pack_passes_schema_and_cross_checks(pack):
    assert scenarios.check_pack(pack) == []


def test_load_all_packs_finds_the_default_pack():
    packs, problems = scenarios.load_all_packs()
    assert "cliffside" in packs
    assert problems == {}


def test_sample_data_sizes(pack):
    rows = {table["name"]: len(table["rows"]) for table in pack["tables"]}
    assert rows["tblMembershipType"] == 5
    assert 20 <= rows["tblMember"] <= 30
    assert 70 <= rows["tblSession"] <= 90
    names = [row["TypeName"] for row in pack["tables"][0]["rows"]]
    assert names == ["Adult", "Junior", "Student", "Family", "Off-Peak"]


def test_broken_packs_are_reported_not_raised(tmp_path, pack):
    (tmp_path / "schema.json").write_text(scenarios.SCHEMA_PATH.read_text(encoding="utf-8"), encoding="utf-8")
    (tmp_path / "not-json.json").write_text("{ this isn't json", encoding="utf-8")
    broken = copy.deepcopy(pack)
    broken["id"] = "broken"
    broken["levels"][0]["recordSource"] = "tblNowhere"
    (tmp_path / "broken.json").write_text(json.dumps(broken), encoding="utf-8")
    (tmp_path / "good.json").write_text(json.dumps(pack), encoding="utf-8")

    packs, problems = scenarios.load_all_packs(tmp_path)

    assert list(packs) == ["cliffside"]
    assert "can't be read" in problems["not-json.json"][0]
    assert any("tblNowhere" in message for message in problems["broken.json"])


@pytest.mark.parametrize("property_name", ["validationRule", "validationText", "inputMask"])
def test_controls_cannot_have_validation_properties(pack, property_name):
    """SPEC.md 3.4: validation only ever happens in the submit macro."""
    broken = copy.deepcopy(pack)
    broken["levels"][1]["modelAnswer"]["controls"][3][property_name] = "Between 1 And 4"
    problems = scenarios.check_pack(broken)
    assert any(property_name in message for message in problems)


def test_form_b_levels_cannot_have_validation(pack):
    broken = copy.deepcopy(pack)
    level4 = next(level for level in broken["levels"] if level["id"] == "level4")
    level4["modelAnswer"]["controls"].append({
        "name": "cmdCheck", "controlType": "CommandButton", "section": "Form Footer",
        "onClick": {"actions": [{"type": "If", "branches": [{"condition": "IsNull([MemberID])", "actions": []}]}]},
    })
    problems = scenarios.check_pack(broken)
    assert any("Form B style forms have no validation" in message for message in problems)


def test_form_b_levels_need_questions(pack):
    broken = copy.deepcopy(pack)
    del broken["levels"][3]["questions"]
    assert any("questions" in message for message in scenarios.check_pack(broken))


def test_names_follow_the_access_conventions(pack):
    for table in pack["tables"]:
        assert re.fullmatch(r"tbl[A-Z][A-Za-z0-9]*", table["name"])
    for level in pack["levels"]:
        assert re.fullmatch(r"frm[A-Z][A-Za-z0-9]*", level["formName"])
        for control in level["modelAnswer"]["controls"]:
            source = control.get("controlSource", "")
            if control["controlType"] == "CommandButton":
                assert control["name"].startswith("cmd")
            elif control["controlType"] == "Subform":
                assert control["name"].startswith("sub")
            elif control["controlType"] == "Label":
                continue
            elif source == "" or source.startswith("="):
                assert control["name"].startswith("txt")  # calculated controls have no field to be named after
            else:
                assert control["name"] == source


# ------------------------------------------------------------------ expected results, checked independently

TODAY = date(2026, 12, 2)


def typed_date(text):
    """Read the dates the queue uses, the same way the game does for these formats."""
    if text is None or text.strip() == "":
        return "default"
    token = re.fullmatch(r"\$today(?:([+-])(\d+))?", text)
    if token:
        offset = int(token.group(2) or 0) * (-1 if token.group(1) == "-" else 1)
        return TODAY + timedelta(days=offset)
    try:
        return datetime.strptime(text, "%d/%m/%Y").date()
    except ValueError:
        return None  # Access refuses it, so the temp clears it


def typed_hours(text):
    return int(text) if re.fullmatch(r"-?\d+", text.strip()) else None


@pytest.mark.parametrize("level_index", [1, 2])
def test_session_queue_expected_results_follow_the_rules(pack, level_index):
    """SPEC.md 3.2: MemberID, SessionDate and Hours must be present, Hours 1 to 4,
    SessionDate not after today. Checked here in Python, separately from the engine."""
    level = pack["levels"][level_index]
    for item in level["queue"]["pool"]:
        entries = {entry["field"]: entry for entry in item["entries"]}
        member = entries["MemberID"].get("choice")
        session_date = typed_date(entries.get("SessionDate", {}).get("typed"))
        if session_date == "default":
            session_date = TODAY  # the model answer's Default Value =Date()
        hours = typed_hours(entries["Hours"]["typed"])

        valid = (
            member is not None
            and session_date is not None
            and session_date <= TODAY
            and hours is not None
            and 1 <= hours <= 4
        )
        expected = "save" if valid and item.get("event") != "walkOff" else "reject"
        assert item["expected"]["result"] == expected, item["id"]
        if expected == "save":
            record = item["expected"]["record"]
            assert record["MemberID"] == member
            assert record["Hours"] == hours


def test_every_input_level_has_good_and_bad_and_edge_cases(pack):
    for level in [level for level in pack["levels"] if level["formStyle"] == "input"]:
        pool = level["queue"]["pool"]
        assert 10 <= level["queue"]["size"] <= 15
        assert {item["tag"] for item in pool} == {"normal", "erroneous", "extreme"}
        if level["id"] != "level1":  # level 1 has no validation, so every member should be saved
            results = {item["expected"]["result"] for item in pool}
            assert results == {"save", "reject"}
