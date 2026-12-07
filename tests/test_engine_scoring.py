"""Scoring tests (SPEC.md 4.6 and 12).

Each level's model answer must score full marks, and known wrong answers must
lose the expected marks. Every level is played with its whole queue pool so the
results don't depend on which requests a random queue picks.
"""

import pytest

TODAYS = [{"$date": "2026-12-02"}, {"$date": "2027-03-15"}]


@pytest.fixture
def play(js):
    """Play a level. `mutate` is JavaScript that changes `design` (a copy of the model answer by default)."""

    def run(level_id, mutate="", start_from="modelAnswer", today=TODAYS[0], seed=None):
        return js(f"""
            const level = e.findLevel(pack, arg.level);
            const design = JSON.parse(JSON.stringify(level[arg.startFrom]));
            const find = (name) => design.controls.find(c => c.name === name);
            const submitIf = () => e.findSubmitButton(design).onClick.actions[0];
            {mutate}
            const db = e.databaseFromPack(pack);
            const options = {{ today: arg.today }};
            if (arg.seed === null) options.queueItems = e.resolveWholePool(level.queue, arg.today);
            else options.seed = arg.seed;
            const result = e.playInputLevel(level, design, db, options);
            return window.plain(result);
        """, {"level": level_id, "startFrom": start_from, "today": today, "seed": seed})

    return run


def wrong(result):
    """Verdicts that went wrong, as {requestId: outcome}."""
    return {v["requestId"]: v["outcome"] for v in result["verdicts"] if v["scored"] and not v["correct"]}


def failed_checks(result):
    return {r["id"] for r in result["designResults"] if not r["passed"]}


# ------------------------------------------------------------------ model answers

@pytest.mark.parametrize("level_id", ["level1", "level2", "level3"])
@pytest.mark.parametrize("today", TODAYS)
def test_model_answer_scores_full_marks(play, level_id, today):
    result = play(level_id, today=today)
    assert wrong(result) == {}
    assert failed_checks(result) == set()
    assert result["dataQuality"]["points"] == 70
    assert result["design"]["points"] == 30
    assert result["score"] == result["maxScore"] == 100
    assert result["mistakeKeys"] == []


@pytest.mark.parametrize("level_id", ["level1", "level2", "level3"])
@pytest.mark.parametrize("seed", ["a", "b", "c", "d"])
def test_model_answer_full_marks_with_random_queues(play, level_id, seed):
    assert play(level_id, seed=seed)["score"] == 100


def test_starting_designs_score_badly(play):
    for level_id in ["level1", "level2", "level3"]:
        result = play(level_id, start_from="startingDesign")
        assert result["score"] < 30, (level_id, result["score"])


# ------------------------------------------------------------------ level 1: pick the control

ALL_TEXT_BOXES = """
    for (const name of ['MembershipTypeID', 'Inducted']) {
        const c = find(name);
        c.controlType = 'TextBox';
        delete c.rowSource; delete c.boundField; delete c.displayField; delete c.limitToList;
    }
"""


def test_level1_starts_with_an_empty_form(js):
    """No title either: adding one to the Form Header is part of the level (issue #17)."""
    names = js("return e.findLevel(pack, 'level1').startingDesign.controls.map(c => c.name);")
    assert names == ["cmdSubmit"]


def test_level1_empty_form_saves_nothing_and_says_why(play):
    result = play("level1", start_from="startingDesign")
    assert result["score"] == 0
    assert set(wrong(result).values()) == {"wronglyRejected"}
    assert all("no controls for this customer's details" in v["explanation"] for v in result["verdicts"])


def test_level1_missing_controls_are_named_in_one_sentence(play):
    result = play("level1", mutate="""
        for (const name of ['Surname', 'DateOfBirth', 'Mobile']) {
            design.controls = design.controls.filter(c => c.name !== name && c.attachedTo !== name);
        }
    """)
    verdict = next(v for v in result["verdicts"] if v["requestId"] == "L1-01")
    assert verdict["outcome"] == "savedWrong"
    assert verdict["explanation"].startswith(
        "There are no controls for Surname, DateOfBirth and Mobile on the form, so the temp couldn't enter them.")
    assert verdict["explanation"].count("no control") == 1


def test_level1_text_boxes_let_membership_types_go_wrong(play):
    result = play("level1", mutate=ALL_TEXT_BOXES)
    assert result["dataQuality"]["points"] == 0
    assert set(wrong(result).values()) == {"savedWrong"}
    verdict = next(v for v in result["verdicts"] if v["requestId"] == "L1-02")
    assert verdict["fieldProblems"][0]["field"] == "MembershipTypeID"
    assert "Combo Box" in verdict["explanation"]
    assert result["design"]["points"] == 4 + 4 + 3  # the four Text Box choices, the labels and the title


def test_level1_option_group_protects_data_but_is_not_the_best_choice(play):
    result = play("level1", mutate="""
        const c = find('MembershipTypeID');
        c.controlType = 'OptionGroup';
        delete c.rowSource; delete c.boundField; delete c.displayField; delete c.limitToList;
        c.options = pack.tables[0].rows.map(r => ({ label: r.TypeName, value: r.MembershipTypeID }));
    """)
    assert result["dataQuality"]["points"] == 70
    assert failed_checks(result) == {"type-control", "type-combo"}
    assert result["design"]["points"] == 30 - 4 - 4


def test_level1_text_box_for_inducted(play):
    result = play("level1", mutate="find('Inducted').controlType = 'TextBox';")
    problems = wrong(result)
    # Typed answers Access can't read as Yes/No ("done", "Y", "yep", "tick") leave Inducted unticked.
    assert set(problems) == {"L1-02", "L1-05", "L1-06", "L1-08", "L1-13"}
    assert "inducted-control" in failed_checks(result)


def check_result(result, check_id):
    return next(r for r in result["designResults"] if r["id"] == check_id)


def test_level1_form_title(play):
    """Trait 1 (issue #17): a Label in the Form Header with a real title."""
    no_title = "design.controls = design.controls.filter(c => c.name !== 'lblTitle');"
    result = play("level1", mutate=no_title)
    assert failed_checks(result) == {"title"}
    assert result["design"]["points"] == 30 - 3
    assert result["dataQuality"]["points"] == 70
    assert "Form Header" in check_result(result, "title")["explanation"]

    # Not a title: the form's name, the new Label's own name, an empty Caption, or a Label in the Detail section.
    for mutate in ["find('lblTitle').caption = 'frmAddMember';",
                   "find('lblTitle').name = 'Label7'; find('Label7').caption = 'Label7';",
                   "find('lblTitle').caption = '  ';",
                   "find('lblTitle').section = 'Detail';"]:
        assert "title" in failed_checks(play("level1", mutate=mutate)), mutate

    result = play("level1", mutate="find('lblTitle').caption = 'New members';")
    assert check_result(result, "title")["passed"]
    assert "New members" in check_result(result, "title")["explanation"]


def test_level1_labels_left_as_field_names(play):
    """Trait 1: Access captions a dragged field's Label with the field name. Multi-word ones must be reworded."""
    result = play("level1", mutate="""
        find('lblFirstName').caption = 'FirstName';
        find('lblDateOfBirth').caption = 'DateOfBirth:';
    """)
    assert failed_checks(result) == {"labels"}
    check = check_result(result, "labels")
    assert check["earned"] == pytest.approx(4 / 3, abs=0.05)  # one of the three is clear
    assert "lblFirstName says “FirstName”" in check["explanation"]
    assert "lblDateOfBirth says “DateOfBirth:”" in check["explanation"]  # a trailing colon doesn't make it clearer

    # Single-word fields (Surname, Mobile, Inducted) aren't checked; any reworded Caption passes.
    result = play("level1", mutate="find('lblSurname').caption = 'Surname'; find('lblFirstName').caption = 'Given name:';")
    assert failed_checks(result) == set()


def test_level1_label_missing(play):
    result = play("level1", mutate="design.controls = design.controls.filter(c => c.name !== 'lblMembershipTypeID');")
    assert "MembershipTypeID has no Label" in check_result(result, "labels")["explanation"]


def test_level1_trait1_evidence(play):
    """The title and labels count towards Trait 1 in the exam-style estimate."""
    full = play("level1")["traits"]
    result = play("level1", mutate="""
        design.controls = design.controls.filter(c => c.name !== 'lblTitle');
        find('lblFirstName').caption = 'FirstName';
    """)
    assert result["traits"]["3"] == full["3"]
    assert result["traits"]["1"] == full["1"] - 4  # the title (3) and a third of the labels (1.3), rounded


# ------------------------------------------------------------------ level 2: checks in the macro

def test_level2_no_checks_lets_bad_sessions_in(play):
    result = play("level2", start_from="startingDesign")
    outcomes = wrong(result)
    assert outcomes["L2-05"] == "letIn"  # Hours = 5
    assert outcomes["L2-09"] == "letIn"  # no member
    assert outcomes["L2-10"] == "letIn"  # tomorrow
    assert "level2:L2-05" in result["mistakeKeys"]


def test_level2_over_strict_hours_check_loses_marks(play):
    result = play("level2", mutate="submitIf().branches[2].condition = 'IsNull([Hours]) Or [Hours]<=1 Or [Hours]>=4';")
    assert wrong(result) == {"L2-03": "wronglyRejected", "L2-04": "wronglyRejected"}
    assert result["dataQuality"]["points"] < 70
    verdict = next(v for v in result["verdicts"] if v["requestId"] == "L2-03")
    assert ">=4" in verdict["explanation"]


def test_level2_missing_isnull_lets_empty_hours_in(play):
    result = play("level2", mutate="submitIf().branches[2].condition = '[Hours]<1 Or [Hours]>4';")
    assert wrong(result) == {"L2-07": "letIn", "L2-08": "letIn"}


def test_level2_future_date_check_off_by_one(play):
    result = play("level2", mutate="submitIf().branches[1].condition = 'IsNull([SessionDate]) Or [SessionDate]>=Date()';")
    # Every session dated today is now rejected.
    assert set(wrong(result).values()) == {"wronglyRejected"}
    assert "L2-12" in wrong(result)


def test_level2_without_default_date(play):
    result = play("level2", mutate="find('SessionDate').defaultValue = '';")
    assert "date-default" in failed_checks(result)
    assert wrong(result)["L2-01"] == "wronglyRejected"  # the temp left the date blank


def test_level2_vague_messages_and_wrong_go_to(play):
    result = play("level2", mutate="""
        const branch = submitIf().branches[2];
        branch.actions[0].messageId = 'hours-vague';
        branch.actions[0].message = 'Invalid entry.';
        branch.actions[1].controlName = 'MemberID';
    """)
    assert result["dataQuality"]["points"] == 70
    assert failed_checks(result) == {"messages", "goto"}
    assert result["design"]["points"] == 30 - 8 - 6


def test_level2_misspelt_control_name_breaks_the_shift(play):
    result = play("level2", mutate="submitIf().branches[2].condition = 'IsNull([Hour]) Or [Hour]<1 Or [Hour]>4';")
    rejected = [v for v in result["verdicts"] if v["outcome"] == "wronglyRejected"]
    assert rejected
    assert all("can't find the control `Hour`" in v["explanation"] for v in rejected)


def test_level2_enabled_locked_and_tab_order(play):
    result = play("level2", mutate="""
        find('SessionID').enabled = true;
        find('SessionID').locked = false;
        find('Hours').tabIndex = 0;
    """)
    assert failed_checks(result) == {"id-enabled", "id-locked", "tab-order"}
    assert result["design"]["points"] == 30 - 3 - 3 - 4


# ------------------------------------------------------------------ level 3: naming, Data Entry, completing the macro

def test_level3_data_entry_no_changes_an_existing_record(play):
    result = play("level3", mutate="design.dataEntry = false;")
    changed = [v for v in result["verdicts"] if v["outcome"] == "existingChanged"]
    assert len(changed) == 1
    assert "Data Entry" in changed[0]["explanation"]
    assert "data-entry" in failed_checks(result)
    assert result["dataQuality"]["points"] < 70


def test_level3_without_go_to_record_new_records_get_typed_over(play):
    result = play("level3", mutate="submitIf().elseActions = submitIf().elseActions.filter(a => a.type !== 'GoToRecord');")
    outcomes = set(wrong(result).values())
    assert "overwritten" in outcomes
    assert "else" in failed_checks(result)


def test_level3_unnamed_controls_break_the_macro(play):
    result = play("level3", mutate="find('Hours').name = 'Text6';")
    assert "names" in failed_checks(result)
    assert any("`Hours`" in (v["macroError"] or "") for v in result["verdicts"])


def test_level3_button_name(play):
    result = play("level3", mutate="find('cmdSubmit').name = 'Command12';")
    assert failed_checks(result) == {"button-name"}
    assert result["dataQuality"]["points"] == 70


def test_level3_walk_off_saves_a_record_but_is_not_scored(play):
    result = play("level3")
    verdict = next(v for v in result["verdicts"] if v["requestId"] == "L3-17")
    assert verdict["outcome"] == "walkOff"
    assert verdict["scored"] is False
    assert verdict["row"]["MemberID"] == 15  # the half-finished record is in the table
    assert "bound-form limitation" in verdict["explanation"]
    assert result["score"] == 100


def test_level3_required_fields_marked(play):
    """Trait 1 (issue #17): every control the macro checks with IsNull has * in its Label."""
    result = play("level3", mutate="find('lblHours').caption = 'Hours';")
    assert failed_checks(result) == {"required-marked"}
    check = check_result(result, "required-marked")
    assert check["earned"] == 2  # two of the three are marked
    assert "checks MemberID, SessionDate and Hours with IsNull" in check["explanation"]
    assert "Label for Hours" in check["explanation"]
    assert result["dataQuality"]["points"] == 70


def test_level3_required_fields_follow_the_macro(play):
    """The required fields come from the student's own macro, including [Hours] Is Null."""
    result = play("level3", mutate="""
        submitIf().branches[2].condition = '[Hours] Is Null Or [Hours]<1 Or [Hours]>4';
        find('lblSessionDate').caption = 'Session date';
        submitIf().branches[1].condition = '[SessionDate]>Date()';
    """)
    assert check_result(result, "required-marked")["passed"]  # SessionDate isn't checked with IsNull now

    # Not IsNull([Hours]) means "Hours has a value", so it doesn't make Hours required.
    result = play("level3", mutate="""
        submitIf().branches[2].condition = 'Not IsNull([Hours]) And ([Hours]<1 Or [Hours]>4)';
        find('lblHours').caption = 'Hours';
        find('lblMemberID').caption = 'Member';
    """)
    check = check_result(result, "required-marked")
    assert "checks MemberID and SessionDate with IsNull" in check["explanation"]
    assert "Label for MemberID, such as “Member *”." in check["explanation"]

    result = play("level3", mutate="submitIf().branches = [];")
    assert "doesn't check any control with IsNull" in check_result(result, "required-marked")["explanation"]


def test_level3_required_note_is_a_nice_touch_with_no_points(play):
    result = play("level3")
    assert check_result(result, "required-marked")["bonus"].startswith("Nice touch: the “* required” note")
    result = play("level3", mutate="design.controls = design.controls.filter(c => c.name !== 'lblRequired');")
    check = check_result(result, "required-marked")
    assert check["passed"] and check["bonus"] is None
    assert result["score"] == 100  # the note isn't needed for full marks
    # A note without asterisks on the Labels earns nothing for the check, but is still praised.
    result = play("level3", mutate="for (const n of ['lblMemberID', 'lblSessionDate', 'lblHours']) find(n).caption = find(n).caption.replace(' *', '');")
    check = check_result(result, "required-marked")
    assert check["earned"] == 0 and check["bonus"]


def test_level3_control_widths(play):
    """Trait 1: the Form Wizard left SessionID and Hours far too wide."""
    result = play("level3", start_from="startingDesign")
    check = check_result(result, "widths")
    assert not check["passed"]
    assert check["earned"] == 1  # MemberID and SessionDate are fine
    assert "Text0 is too wide" in check["explanation"] and "Text6 is too wide" in check["explanation"]

    result = play("level3", mutate="find('Hours').width = 20;")
    assert failed_checks(result) == {"widths"}
    assert "Hours is too narrow" in check_result(result, "widths")["explanation"]


def test_level3_starting_design_widths(js):
    widths = js("""
        const design = e.findLevel(pack, 'level3').startingDesign;
        return Object.fromEntries(design.controls.filter(c => c.controlType !== 'Label').map(c => [c.controlSource ?? c.name, c.width]));
    """)
    assert widths["SessionID"] == widths["Hours"] == 460  # full width, as the wizard left them


# ------------------------------------------------------------------ the queue and the score formula

def test_queue_is_seeded_and_covers_every_tag_and_required_item(js):
    result = js("""
        const level = e.findLevel(pack, 'level2');
        const today = e.makeDate(2026, 12, 2);
        const a = e.buildQueue(level.queue, { seed: 'x', today }).map(i => i.id);
        const b = e.buildQueue(level.queue, { seed: 'x', today }).map(i => i.id);
        const c = e.buildQueue(level.queue, { seed: 'y', today }).map(i => i.id);
        const tags = new Set(e.buildQueue(level.queue, { seed: 'x', today }).map(i => i.tag));
        const required = level.queue.pool.filter(i => i.required).map(i => i.id);
        return { a, b, c, tags: [...tags], required, size: level.queue.size };
    """)
    assert result["a"] == result["b"]
    assert result["a"] != result["c"]
    assert len(result["a"]) == result["size"]
    assert set(result["tags"]) == {"normal", "erroneous", "extreme"}
    assert set(result["required"]) <= set(result["a"])


def test_walk_off_is_never_first(js):
    firsts = js("""
        const level = e.findLevel(pack, 'level3');
        const today = e.makeDate(2026, 12, 2);
        return Array.from({ length: 60 }, (_, i) => e.buildQueue(level.queue, { seed: i, today })[0].event ?? null);
    """)
    assert all(first is None for first in firsts)


def test_date_tokens_are_resolved_in_what_the_temp_types(js):
    typed = js("""
        const item = e.findLevel(pack, 'level2').queue.pool.find(i => i.id === 'L2-10');
        return e.resolveItem(item, e.makeDate(2026, 12, 31)).entries.find(x => x.field === 'SessionDate').typed;
    """)
    assert typed == "01/01/2027"


def test_score_formula_penalises_both_directions(js):
    result = js("""
        const v = (correct) => ({ scored: true, correct, outcome: correct ? 'blocked' : 'letIn' });
        return [
            e.scoreDataQuality([v(true), v(true), v(true), v(true)]).points,
            e.scoreDataQuality([v(true), v(true), v(false), v(false)]).points,
            e.scoreDataQuality([v(false), v(false), v(false), v(false)]).points,
        ];
    """)
    assert result == [70, 18, 0]  # half right: 35 earned minus 17.5 lost


def test_ties_broken_by_time_only(js):
    order = js("""
        const results = [
            { id: 'slow-high', score: 90, timeMs: 900000 },
            { id: 'fast-low', score: 80, timeMs: 1000 },
            { id: 'fast-high', score: 90, timeMs: 500000 },
        ];
        return results.sort(e.compareResults).map(r => r.id);
    """)
    assert order == ["fast-high", "slow-high", "fast-low"]
