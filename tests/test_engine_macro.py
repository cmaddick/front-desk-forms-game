"""Macro runner tests: If / Else If / Else order, the four actions and errors."""

import pytest

# A tiny tblSession for a form to save into.
DB = {
    "tables": {
        "tblSession": {
            "fields": [
                {"name": "SessionID", "dataType": "AutoNumber"},
                {"name": "MemberID", "dataType": "Number"},
                {"name": "SessionDate", "dataType": "Date/Time"},
                {"name": "Hours", "dataType": "Number"},
            ],
            "rows": [{"SessionID": 1, "MemberID": 3, "SessionDate": {"$date": "2026-11-01"}, "Hours": 2}],
        }
    }
}


def text_box(name, source=None, **extra):
    return {"name": name, "controlType": "TextBox", "controlSource": source or name, "section": "Detail", **extra}


def design_with(macro, **form_props):
    return {
        "name": "frmAddSession",
        "recordSource": "tblSession",
        "dataEntry": True,
        "controls": [
            text_box("SessionID", enabled=False, locked=True),
            text_box("MemberID"),
            text_box("SessionDate", defaultValue="=Date()"),
            text_box("Hours"),
            {"name": "cmdSubmit", "controlType": "CommandButton", "caption": "Submit", "section": "Form Footer",
             "onClick": macro},
        ],
        **form_props,
    }


def message(text, message_id=None):
    return {"type": "MessageBox", "message": text, "messageId": message_id or text}


def go_to(name):
    return {"type": "GoToControl", "controlName": name}


SAVE_AND_CLEAR = [{"type": "SaveRecord"}, message("Saved"), {"type": "GoToRecord", "record": "New"}]

MODEL = {"actions": [{
    "type": "If",
    "branches": [
        {"condition": "IsNull([MemberID])", "actions": [message("member"), go_to("MemberID")]},
        {"condition": "IsNull([SessionDate]) Or [SessionDate]>Date()", "actions": [message("date"), go_to("SessionDate")]},
        {"condition": "IsNull([Hours]) Or [Hours]<1 Or [Hours]>4", "actions": [message("hours"), go_to("Hours")]},
    ],
    "elseActions": SAVE_AND_CLEAR,
}]}


@pytest.fixture
def submit(js):
    """Type values into a fresh form, click cmdSubmit, and report what happened."""

    def run(macro, typed, **form_props):
        return js("""
            const db = e.cloneDatabase(arg.db);
            const form = new e.BoundForm(arg.design, db, { today: e.makeDate(2026, 12, 2) });
            form.open();
            for (const [name, text] of Object.entries(arg.typed)) form.typeInto(name, text);
            const result = form.clickButton('cmdSubmit');
            return window.plain({
                status: result.status,
                error: result.error ?? null,
                events: result.events,
                rows: db.tables.tblSession.rows,
                dirty: form.isDirty,
                focus: form.focus,
                isNewRecord: form.isNewRecord,
                current: form.record.values,
            });
        """, {"db": DB, "design": design_with(macro, **form_props), "typed": typed})

    return run


def messages(result):
    return [event["message"] for event in result["events"] if event["kind"] == "message"]


def test_good_data_runs_the_else_branch(submit):
    result = submit(MODEL, {"MemberID": "7", "Hours": "4"})
    assert result["status"] == "completed"
    assert messages(result) == ["Saved"]
    assert len(result["rows"]) == 2
    saved = result["rows"][-1]
    assert saved == {"SessionID": 2, "MemberID": 7, "SessionDate": "02/12/2026", "Hours": 4}
    assert result["isNewRecord"] and not result["dirty"]  # GoToRecord New cleared the form


def test_first_true_branch_wins_and_later_ones_are_skipped(submit):
    result = submit(MODEL, {"Hours": "9"})  # no member AND bad hours
    assert messages(result) == ["member"]
    assert result["focus"] == "MemberID"
    conditions = [event for event in result["events"] if event["kind"] == "condition"]
    assert len(conditions) == 1


def test_else_if_order(submit):
    result = submit(MODEL, {"MemberID": "7", "Hours": "5"})
    assert messages(result) == ["hours"]
    assert result["focus"] == "Hours"
    assert len(result["rows"]) == 1  # nothing saved
    assert result["dirty"]


def test_future_date_is_caught(submit):
    result = submit(MODEL, {"MemberID": "7", "SessionDate": "03/12/2026", "Hours": "2"})
    assert messages(result) == ["date"]


def test_message_box_does_not_stop_the_macro(submit):
    macro = {"actions": [message("one"), message("two"), {"type": "SaveRecord"}]}
    result = submit(macro, {"MemberID": "7", "Hours": "2"})
    assert messages(result) == ["one", "two"]
    assert len(result["rows"]) == 2


def test_missing_control_name_stops_the_macro_with_a_friendly_error(submit):
    macro = {"actions": [{"type": "If", "branches": [
        {"condition": "[Hour]>4", "actions": [message("hours")]}], "elseActions": SAVE_AND_CLEAR}]}
    result = submit(macro, {"MemberID": "7", "Hours": "2"})
    assert result["status"] == "error"
    assert result["error"] == "Access can't find the control `Hour`. Check the name in the Property Sheet."
    assert len(result["rows"]) == 1


def test_go_to_control_that_does_not_exist(submit):
    result = submit({"actions": [go_to("Text6")]}, {})
    assert result["status"] == "error"
    assert "`Text6`" in result["error"]


def test_go_to_disabled_control_fails(submit):
    result = submit({"actions": [go_to("SessionID")]}, {})
    assert "Enabled property is set to No" in result["error"]


def test_save_without_go_to_record_new_stays_on_the_saved_record(submit):
    result = submit({"actions": [{"type": "SaveRecord"}]}, {"MemberID": "7", "Hours": "2"})
    assert len(result["rows"]) == 2
    assert not result["isNewRecord"]
    assert result["current"]["SessionID"] == 2


def test_go_to_record_new_saves_a_changed_record_first(submit):
    result = submit({"actions": [{"type": "GoToRecord", "record": "New"}]}, {"MemberID": "7", "Hours": "2"})
    assert len(result["rows"]) == 2
    assert result["isNewRecord"]


def test_save_record_with_nothing_changed_saves_nothing(submit):
    result = submit({"actions": [{"type": "SaveRecord"}]}, {})
    assert len(result["rows"]) == 1
    assert result["events"][0] == {"kind": "saveRecord", "saved": False}


def test_empty_condition_is_an_error(submit):
    macro = {"actions": [{"type": "If", "branches": [{"condition": "", "actions": []}]}]}
    assert "no condition" in submit(macro, {})["error"]


def test_if_with_no_branches_runs_else(submit):
    macro = {"actions": [{"type": "If", "branches": [], "elseActions": SAVE_AND_CLEAR}]}
    result = submit(macro, {"MemberID": "7", "Hours": "2"})
    assert messages(result) == ["Saved"]


def test_unknown_action_and_bad_go_to_record(submit):
    assert "doesn't know the macro action" in submit({"actions": [{"type": "RunCode"}]}, {})["error"]
    assert "can't go to" in submit({"actions": [{"type": "GoToRecord", "record": "Sideways"}]}, {})["error"]


def test_go_to_record_next_past_the_end(submit):
    result = submit({"actions": [{"type": "GoToRecord", "record": "Next"}]}, {}, dataEntry=False)
    assert result["error"] == "You can't go to the specified record."


def test_validate_macro_lists_problems(js):
    problems = js("""
        return e.validateMacro({ actions: [
            { type: 'If', branches: [{ condition: 'IsNull([Hours]', actions: [{ type: 'GoToControl', controlName: '' }] }] },
            { type: 'MessageBox', message: '' },
        ] });
    """)
    messages_found = " | ".join(problem["message"] for problem in problems)
    assert "aren't closed" in messages_found
    assert "no Control Name" in messages_found
    assert "no Message" in messages_found
    assert js("return e.validateMacro(arg)", MODEL) == []
