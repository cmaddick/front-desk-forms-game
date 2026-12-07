"""Form B levels (4 and 5): the subform, customer questions and their scoring."""

import pytest

TODAY = {"$date": "2026-12-02"}


@pytest.fixture
def play(js):
    """Play a Form B level with its whole question pool. `mutate` changes `design`."""

    def run(level_id, mutate="", start_from="modelAnswer"):
        return js(f"""
            const level = e.findLevel(pack, arg.level);
            const design = JSON.parse(JSON.stringify(level[arg.startFrom]));
            const find = (name) => design.controls.find(c => c.name === name);
            const sub = () => design.controls.find(c => c.controlType === 'Subform');
            {mutate}
            const db = e.databaseFromPack(pack);
            const items = e.resolveWholePool(level.questions, arg.today);
            return window.plain(e.playFormBLevel(level, design, db, {{ today: arg.today, items }}));
        """, {"level": level_id, "startFrom": start_from, "today": TODAY})

    return run


def wrong(result):
    return {v["requestId"]: v["outcome"] for v in result["verdicts"] if not v["correct"]}


def failed_checks(result):
    return {r["id"] for r in result["designResults"] if not r["passed"]}


@pytest.mark.parametrize("level_id", ["level4", "level5"])
def test_model_answers_score_full_marks(play, level_id):
    result = play(level_id)
    assert wrong(result) == {}
    assert failed_checks(result) == set()
    assert result["score"] == 100


@pytest.mark.parametrize("level_id", ["level4", "level5"])
def test_starting_forms_score_badly(play, level_id):
    assert play(level_id, start_from="startingDesign")["score"] < 30


def test_pack_dates_load_as_dates(js):
    assert js("return e.isDate(e.databaseFromPack(pack).tables.tblSession.rows[0].SessionDate);") is True


# ------------------------------------------------------------------ level 4: subforms

def test_unlinked_subform_shows_every_session_for_every_member(play):
    result = play("level4", mutate="sub().linkMasterFields = ''; sub().linkChildFields = '';")
    verdict = next(v for v in result["verdicts"] if v["requestId"] == "L4-01")
    assert verdict["outcome"] == "wrongAnswer"
    assert verdict["formAnswer"] == 80  # every session in the database
    assert "Link Master Fields and Link Child Fields" in verdict["explanation"]
    assert failed_checks(result) == {"link-master", "link-child"}


def test_linking_the_wrong_fields(play):
    result = play("level4", mutate="sub().linkChildFields = 'SessionID';")
    assert "L4-01" in wrong(result)
    assert "link-child" in failed_checks(result)


def test_misspelt_link_field_gives_no_answer(play):
    result = play("level4", mutate="sub().linkMasterFields = 'MemberNo';")
    verdict = next(v for v in result["verdicts"] if v["requestId"] == "L4-01")
    assert verdict["outcome"] == "noAnswer"
    assert "Link Master Fields" in verdict["explanation"]


def test_subform_name_and_source(play):
    result = play("level4", mutate="sub().name = 'Child14';")
    assert failed_checks(result) == {"subform-name"}
    assert result["dataQuality"]["points"] == 70
    result = play("level4", mutate="sub().sourceObject = 'tblMembershipType';")
    assert "subform-source" in failed_checks(result)


def test_no_subform_at_all(play):
    result = play("level4", start_from="startingDesign")
    assert set(wrong(result).values()) == {"noAnswer"}
    assert "There's no subform on the form" in result["verdicts"][0]["explanation"]


def test_member_with_no_sessions(js):
    rows = js("""
        const db = e.databaseFromPack(pack);
        const level = e.findLevel(pack, 'level4');
        const form = new e.BoundForm(level.modelAnswer, db);
        form.open();
        form.findRecord('MemberID', 6);
        const sub = level.modelAnswer.controls.find(c => c.controlType === 'Subform');
        return form.subformRows(sub).rows.length;
    """)
    assert rows == 0


# ------------------------------------------------------------------ level 5: D functions

def test_criteria_without_ampersand_counts_everything(play):
    result = play("level5", mutate="""find('txtSessionCount').controlSource = '=DCount("*","tblSession","MemberID=[MemberID]")';""")
    verdict = next(v for v in result["verdicts"] if v["requestId"] == "L5-01")
    assert verdict["formAnswer"] == 80
    check = next(r for r in result["designResults"] if r["id"] == "count-fn")
    assert not check["passed"]
    assert "join the form's [MemberID] on with &" in check["explanation"]


def test_dsum_on_the_wrong_field(play):
    result = play("level5", mutate="""find('txtTotalHours').controlSource = '=DSum("SessionID","tblSession","MemberID=" & [MemberID])';""")
    assert "L5-02" in wrong(result)
    check = next(r for r in result["designResults"] if r["id"] == "hours-fn")
    assert 'the field should be "Hours"' in check["explanation"]
    assert 0 < check["earned"] < check["points"]


def test_dcount_instead_of_dsum(play):
    result = play("level5", mutate="""find('txtTotalHours').controlSource = '=DCount("Hours","tblSession","MemberID=" & [MemberID])';""")
    assert "hours-fn" in failed_checks(result)
    assert any(v.startswith("L5") for v in wrong(result))


def test_misspelt_table_shows_name_error(play):
    result = play("level5", mutate="""find('txtSessionCount').controlSource = '=DCount("*","tblSessions","MemberID=" & [MemberID])';""")
    verdict = next(v for v in result["verdicts"] if v["requestId"] == "L5-01")
    assert verdict["outcome"] == "noAnswer"
    assert "#Name?" in verdict["explanation"]


def test_member_with_no_sessions_counts_as_zero_hours(play):
    result = play("level5")
    verdict = next(v for v in result["verdicts"] if v["requestId"] == "L5-04")  # Finn Calder's total hours
    assert verdict["correct"] is True
    assert verdict["formAnswer"] is None  # DSum of no records is Null: the box is blank


def test_calculated_controls_left_enabled(play):
    """Trait 1 (issue #17): Enabled = No on each calculated control. The answers are still right."""
    result = play("level5", mutate="find('txtSessionCount').enabled = true; delete find('txtTotalHours').enabled;")
    assert wrong(result) == {}
    assert failed_checks(result) == {"count-enabled", "hours-enabled"}
    assert result["design"]["points"] == 30 - 3 - 3
    assert result["traits"]["1"] == 0  # both Enabled checks are trait 1, and Level 5 has no others
    check = next(r for r in result["designResults"] if r["id"] == "count-enabled")
    assert "Enabled property to No" in check["explanation"]


def test_level5_starting_form_has_calculated_controls_enabled(js):
    controls = js("""
        const level = e.findLevel(pack, 'level5');
        return level.startingDesign.controls.filter(c => c.name.startsWith('txt')).map(c => [c.name, c.enabled, c.locked]);
    """)
    assert controls == [["txtSessionCount", True, True], ["txtTotalHours", True, True]]
    assert "enabled" in js("return e.findLevel(pack, 'level5').editableProperties;")


def test_nz_wrapper_still_counts_as_dsum(play):
    result = play("level5", mutate="""find('txtTotalHours').controlSource = '=Nz(DSum("Hours","tblSession","MemberID=" & [MemberID]),0)';""")
    assert result["score"] == 100


def test_build_d_function_from_parts(js):
    result = js("""
        return import('/app/static/js/ui/expressionBuilder.js').then(m => [
            m.buildDFunction({ fn: 'DCount', field: '*', domain: 'tblSession', criteriaField: 'MemberID', criteriaControl: 'MemberID' }),
            m.buildDFunction({ fn: 'DSum', field: 'Hours', domain: 'tblSession', criteriaField: '', criteriaControl: '' }),
            m.buildDFunction({ fn: 'DLookup', field: 'TypeName', domain: 'tblMember', criteriaField: 'Surname', criteriaControl: 'Surname' }, 'Short Text'),
        ]);
    """)
    assert result == [
        '=DCount("*","tblSession","MemberID=" & [MemberID])',
        '=DSum("Hours","tblSession")',
        '=DLookup("TypeName","tblMember","Surname=\'" & [Surname] & "\'")',
    ]
