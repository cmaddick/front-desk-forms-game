"""Bound form tests: typing, lists, defaults, Enabled/Locked, Data Entry and the bound-form limitation."""

import pytest


@pytest.fixture
def form_run(js):
    """Run JavaScript with `form` set up from a level's model answer (or starting design) in the default pack."""

    def run(body, level="level2", design="modelAnswer", changes=None):
        return js(f"""
            const level = e.findLevel(pack, arg.level);
            const design = JSON.parse(JSON.stringify(level[arg.design]));
            Object.assign(design, arg.changes || {{}});
            const db = e.databaseFromPack(pack);
            const form = new e.BoundForm(design, db, {{ today: e.makeDate(2026, 12, 2) }});
            form.open();
            const table = db.tables[design.recordSource];
            const out = (() => {{ {body} }})();
            return window.plain(out);
        """, {"level": level, "design": design, "changes": changes})

    return run


def test_default_value_fills_today(form_run):
    assert form_run("return form.getControlValue('SessionDate');") == "02/12/2026"


def test_typed_text_is_converted_to_the_field_type(form_run):
    result = form_run("""
        return [form.typeInto('Hours', ' 3 '), form.typeInto('SessionDate', '14 Nov 2026'),
                form.getControlValue('Hours'), form.getControlValue('SessionDate')];
    """)
    assert result[0] == {"ok": True, "value": 3}
    assert result[2] == 3
    assert result[3] == "14/11/2026"


def test_invalid_typing_is_refused_with_access_message(form_run):
    result = form_run("return [form.typeInto('Hours', 'two'), form.getControlValue('Hours'), form.isDirty];")
    assert result[0] == {"ok": False, "message": "The value you entered isn't valid for this field."}
    assert result[1] is None
    assert result[2] is False


def test_disabled_and_locked_controls_cannot_be_changed(form_run):
    assert "Enabled property is set to No" in form_run("return form.typeInto('SessionID', '99').message")
    locked = form_run(
        "return form.typeInto('SessionID', '99').message;",
        design="startingDesign",
        changes=None,
    )
    assert "AutoNumber" in locked  # enabled in the starting design, but still an AutoNumber


def test_combo_box_list_and_limit_to_list(form_run):
    result = form_run("""
        return [form.choose('MemberID', 7), form.getControlValue('MemberID'),
                form.choose('MemberID', 999).ok, form.typeInto('MemberID', 'nobody').message];
    """)
    assert result[0]["ok"] and result[1] == 7
    assert result[2] is False
    assert result[3] == "The text you entered isn't an item in the list."


def test_check_box_choice(form_run):
    assert form_run("form.choose('Paid', true); return form.getControlValue('Paid');") is True
    assert "can only be ticked" in form_run("return form.choose('Paid', 'yes').message;")


def test_yes_no_text_box_accepts_access_words_only(form_run):
    result = form_run("""
        const design = JSON.parse(JSON.stringify(e.findLevel(pack, 'level1').modelAnswer));
        design.controls.find(c => c.name === 'Inducted').controlType = 'TextBox';
        const f = new e.BoundForm(design, e.databaseFromPack(pack));
        f.open();
        return [f.typeInto('Inducted', 'Yes').ok, f.typeInto('Inducted', 'done').ok,
                f.typeInto('Inducted', '').message, f.getControlValue('Inducted')];
    """)
    assert result[0] is True
    assert result[1] is False
    assert "Null value" in result[2]  # Yes/No fields can't be empty in Access
    assert result[3] is True


def test_data_entry_no_opens_on_an_existing_record(form_run):
    result = form_run("return [form.isNewRecord, form.getControlValue('Text0')];", level="level3", design="startingDesign")
    assert result == [False, 1]


def test_closing_part_way_saves_the_record(form_run):
    result = form_run("""
        const before = table.rows.length;
        form.choose('MemberID', 15);
        form.typeInto('Hours', '2');
        const closed = form.close();
        return [closed.saved, table.rows.length - before, table.rows[table.rows.length - 1]];
    """)
    assert result[0] is True
    assert result[1] == 1
    assert result[2]["MemberID"] == 15 and result[2]["SessionDate"] == "02/12/2026"


def test_undo_throws_away_changes(form_run):
    result = form_run("""
        form.typeInto('Hours', '3'); form.undo();
        return [form.isDirty, form.getControlValue('Hours'), form.getControlValue('SessionDate')];
    """)
    assert result == [False, None, "02/12/2026"]


def test_autonumber_continues_from_the_highest(form_run):
    result = form_run("""
        form.choose('MemberID', 1); form.typeInto('Hours', '2');
        return form.saveRecord().row.SessionID;
    """)
    assert result == 81


def test_calculated_control(js):
    result = js("""
        const db = e.databaseFromPack(pack);
        const design = { name: 'frmMemberSessions', recordSource: 'tblMember', dataEntry: false, controls: [
            { name: 'MemberID', controlType: 'TextBox', controlSource: 'MemberID', section: 'Detail' },
            { name: 'txtSessionCount', controlType: 'TextBox', section: 'Detail',
              controlSource: '=DCount("*","tblSession","MemberID=" & [MemberID])' },
        ]};
        const form = new e.BoundForm(design, db);
        form.open();
        const expected = db.tables.tblSession.rows.filter(r => r.MemberID === 1).length;
        return [form.getControlValue('txtSessionCount'), expected, form.typeInto('txtSessionCount', '3').message];
    """)
    assert result[0] == result[1]
    assert "bound to the expression" in result[2]


def test_subform_link(js):
    result = js("""
        const db = e.databaseFromPack(pack);
        const member = db.tables.tblMember.rows[0];
        const sessions = db.tables.tblSession.rows;
        return [
            e.linkedRows(member, sessions, { linkMasterFields: '', linkChildFields: '' }).length,
            e.linkedRows(member, sessions, { linkMasterFields: 'MemberID', linkChildFields: 'MemberID' })
                .every(r => r.MemberID === member.MemberID),
            sessions.length,
            window.attempt(() => e.linkedRows(member, sessions, { linkMasterFields: 'MemberNo', linkChildFields: 'MemberID' })).message,
        ];
    """)
    assert result[0] == result[2] == 80  # unlinked: every session for every member
    assert result[1] is True
    assert "Link Master Fields" in result[3]


def test_date_parsing(js):
    result = js("""
        const today = e.makeDate(2026, 12, 2);
        return ['14/02/2026', '14-2-26', '2026-02-14', '14th February 2026', 'Feb 14 2026', '14/2',
                '31/02/2026', 'next Saturday', '5/8/94']
            .map(t => { const d = e.parseDateText(t, today); return d ? e.formatDate(d) : null; });
    """)
    assert result == ["14/02/2026"] * 6 + [None, None, "05/08/1994"]
