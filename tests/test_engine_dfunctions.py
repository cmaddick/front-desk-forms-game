"""D function tests: DCount, DSum and friends against a small database, then the real pack."""

import pytest

SMALL_DB = {
    "tables": {
        "tblSession": {
            "fields": [
                {"name": "SessionID", "dataType": "AutoNumber"},
                {"name": "MemberID", "dataType": "Number"},
                {"name": "Hours", "dataType": "Number"},
                {"name": "SessionDate", "dataType": "Date/Time"},
            ],
            "rows": [
                {"SessionID": 1, "MemberID": 7, "Hours": 2, "SessionDate": {"$date": "2026-11-01"}},
                {"SessionID": 2, "MemberID": 7, "Hours": 3, "SessionDate": {"$date": "2026-11-08"}},
                {"SessionID": 3, "MemberID": 9, "Hours": 1, "SessionDate": {"$date": "2026-11-09"}},
                {"SessionID": 4, "MemberID": 7, "Hours": None, "SessionDate": {"$date": "2026-11-20"}},
            ],
        },
        "tblMember": {
            "fields": [{"name": "MemberID", "dataType": "AutoNumber"}, {"name": "Surname", "dataType": "Short Text"}],
            "rows": [{"MemberID": 7, "Surname": "O'Neil"}, {"MemberID": 9, "Surname": "Price"}],
        },
    }
}


@pytest.fixture
def dfn(js):
    """Work out an expression on a form whose controls are `values`, with SMALL_DB."""

    def run(text, values=None):
        return js(
            "return window.attempt(() => e.evaluateExpression(arg.text,"
            " e.envFromValues(arg.values, { database: arg.db, today: e.makeDate(2026, 12, 2) }),"
            " { leadingEquals: 'optional' }));",
            {"text": text, "values": values or {}, "db": SMALL_DB},
        )

    return run


def value_of(result):
    assert result["ok"], result
    return result["value"]


def test_dcount_star_counts_all_matching_records(dfn):
    assert value_of(dfn('=DCount("*","tblSession","MemberID=" & [MemberID])', {"MemberID": 7})) == 3


def test_dcount_field_skips_nulls(dfn):
    assert value_of(dfn('=DCount("Hours","tblSession","MemberID=" & [MemberID])', {"MemberID": 7})) == 2


def test_dcount_without_criteria_counts_everything(dfn):
    assert value_of(dfn('=DCount("*","tblSession")')) == 4


def test_dsum_totals_hours_for_the_member(dfn):
    assert value_of(dfn('=DSum("Hours","tblSession","MemberID=" & [MemberID])', {"MemberID": 7})) == 5


def test_dsum_with_no_matches_is_null(dfn):
    assert value_of(dfn('=DSum("Hours","tblSession","MemberID=" & [MemberID])', {"MemberID": 99})) is None


def test_davg_dmax_dmin_dlookup(dfn):
    assert value_of(dfn('DAvg("Hours","tblSession","MemberID=7")')) == 2.5
    assert value_of(dfn('DMax("Hours","tblSession")')) == 3
    assert value_of(dfn('DMin("SessionDate","tblSession")')) == "01/11/2026"
    assert value_of(dfn('DLookup("Surname","tblMember","MemberID=9")')) == "Price"
    assert value_of(dfn('DLookup("Surname","tblMember","MemberID=1")')) is None


def test_criteria_with_text_and_bracketed_fields(dfn):
    assert value_of(dfn("DCount(\"*\",\"tblMember\",\"Surname='O''Neil'\")")) == 1
    assert value_of(dfn('DCount("*","tblSession","[Hours]>=2 And MemberID=7")')) == 2


def test_criteria_names_refer_to_fields_not_controls(dfn):
    # "MemberID=[MemberID]" compares the field with itself, so every record matches.
    # This is a real student mistake: the form value must be joined on with &.
    assert value_of(dfn('DCount("*","tblSession","MemberID=[MemberID]")', {"MemberID": 9})) == 4


def test_names_are_not_case_sensitive(dfn):
    assert value_of(dfn('dcount("*","TBLSESSION","memberid=7")')) == 3


@pytest.mark.parametrize("text, words", [
    ('DCount("*","tblSessions")', "can't find the table or query `tblSessions`"),
    ('DCount("*","tblSession","MemberNo=7")', "can't find the field `MemberNo` in `tblSession`"),
    ('DCount("*","tblSession","MemberID=" & [MemberID])', "ends with a comparison"),
    ('DSum("*","tblSession")', 'Only DCount can use "*"'),
    ("DCount(*,\"tblSession\")", "didn't expect `*`"),
    ('DCount("*",tblSession)', "can't find the control `tblSession`"),
    ('DCount("","tblSession")', "first part of DCount"),
    ('DCount("*","")', "second part of DCount"),
    ('DCount("*","tblSession",7)', "third part of DCount"),
])
def test_d_function_mistakes_give_friendly_messages(dfn, text, words):
    result = dfn(text, {"MemberID": None})
    assert not result["ok"], result
    assert words in result["message"], result["message"]


def test_against_the_default_pack(js):
    """The pack's own data: the count and total for a member match a direct count in JavaScript."""
    result = js("""
        const db = e.databaseFromPack(pack);
        const rows = db.tables.tblSession.rows.filter(r => r.MemberID === 7);
        const env = e.envFromValues({ MemberID: 7 }, { database: db });
        return {
            count: e.evaluateExpression('=DCount("*","tblSession","MemberID=" & [MemberID])', env, { leadingEquals: 'required' }),
            hours: e.evaluateExpression('=DSum("Hours","tblSession","MemberID=" & [MemberID])', env, { leadingEquals: 'required' }),
            expectedCount: rows.length,
            expectedHours: rows.reduce((t, r) => t + r.Hours, 0),
        };
    """)
    assert result["count"] == result["expectedCount"] > 0
    assert result["hours"] == result["expectedHours"]
