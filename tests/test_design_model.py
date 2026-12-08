"""Design editing rules: Access-style names, attached labels, renaming and deleting."""

import pytest


@pytest.fixture
def dm(js):
    """Run JavaScript with `d` = a copy of Level 1's model answer and `m` = the design model."""

    def run(body):
        return js("const m = window.designModel; const d = m.copyDesign(e.findLevel(pack, 'level1').modelAnswer);" + body)

    return run


def test_new_controls_get_access_style_names(dm):
    names = dm("""
        return [m.addControl(d, 'TextBox').name, m.addControl(d, 'ComboBox').name, m.addControl(d, 'CheckBox').name];
    """)
    assert names[0].startswith("Text")
    assert names[1].startswith("Combo")
    assert names[2].startswith("Check")
    assert len(set(int(n.lstrip("TextComboCheck")) for n in names)) == 3  # one counter for the form


def test_data_controls_get_an_attached_label(dm):
    result = dm("""
        const c = m.addControl(d, 'TextBox', { controlSource: 'Mobile' });
        return m.attachedLabel(d, c.name);
    """)
    assert result["controlType"] == "Label"
    assert result["caption"] == "Mobile"


def test_deleting_a_control_deletes_its_label_and_closes_tab_order(dm):
    result = dm("""
        m.deleteControl(d, 'DateOfBirth');
        return { names: d.controls.map(c => c.name), tabs: d.controls.filter(c => c.tabIndex !== undefined).map(c => c.tabIndex).sort((a, b) => a - b) };
    """)
    assert "DateOfBirth" not in result["names"]
    assert "lblDateOfBirth" not in result["names"]
    assert result["tabs"] == list(range(len(result["tabs"])))


def test_renaming_keeps_the_label_attached(dm):
    label = dm("m.renameControl(d, 'Mobile', 'MobileNumber'); return m.attachedLabel(d, 'MobileNumber').name;")
    assert label == "lblMobile"


@pytest.mark.parametrize("name, words", [
    ("", "must have a name"),
    ("Surname", "already a control called Surname"),
    ("surname", "already a control called Surname"),
    ("Member.Name", "full stop"),
    ("[Mobile]", "square brackets"),
])
def test_bad_names_are_refused(dm, name, words):
    message = dm(f"return m.checkName(d, 'Mobile', {name!r});")
    assert words in message


def test_renaming_to_its_own_name_is_fine(dm):
    assert dm("return m.checkName(d, 'Mobile', 'Mobile');") is None


def test_moving_snaps_to_the_grid_and_carries_the_label(dm):
    result = dm("""
        m.moveControl(d, 'Mobile', 203, 141);
        return [m.findControl(d, 'Mobile'), m.attachedLabel(d, 'Mobile')];
    """)
    control, label = result
    assert control["left"] % 8 == 0 and control["top"] % 8 == 0
    assert control["left"] - label["left"] == 160


def test_row_source_typed_by_hand_shows_and_stores_the_first_column(dm):
    result = dm("""
        const c = m.addControl(d, 'ComboBox');
        m.setRowSource(c, e.findTable(e.databaseFromPack(pack), 'tblMembershipType'));
        return c;
    """)
    assert result["boundField"] == result["displayField"] == "MembershipTypeID"


def test_keyboard_label_goes_in_an_empty_form_header(js):
    """A keyboard user can't drag between sections, so their first Label becomes the title (issue #17)."""
    spots = js("""
        const m = window.designModel;
        const d = m.copyDesign(e.findLevel(pack, 'level1').startingDesign);  // no title yet
        const first = m.nextFreeSpot(d, 'Label');
        m.addControl(d, 'Label', first);
        return [first.section, m.nextFreeSpot(d, 'Label').section, m.nextFreeSpot(d, 'TextBox').section];
    """)
    assert spots == ["Form Header", "Detail", "Detail"]


# ------------------------------------------------------------ multiple selection


def test_moving_several_controls_keeps_them_in_line_and_moves_labels_once(dm):
    result = dm("""
        const moved = m.moveControls(d, ['FirstName', 'Surname', 'lblSurname'], 16, 8);
        const at = (n) => { const c = m.findControl(d, n); return [c.left, c.top]; };
        return { moved, first: at('FirstName'), surname: at('Surname'), lblFirst: at('lblFirstName'), lblSurname: at('lblSurname'), mobile: at('Mobile') };
    """)
    assert result["moved"] == [16, 8]
    assert result["first"] == [200, 24]
    assert result["surname"] == [200, 64]
    assert result["lblFirst"] == [40, 24]
    assert result["lblSurname"] == [40, 64]  # selected and attached: moved once, not twice
    assert result["mobile"] == [184, 136]  # not selected


def test_a_group_stops_at_the_edge_of_the_section(dm):
    result = dm("""
        const moved = m.moveControls(d, ['FirstName', 'Surname'], -400, -100);
        const at = (n) => { const c = m.findControl(d, n); return [c.left, c.top]; };
        return { moved, first: at('FirstName'), surname: at('Surname'), lbl: at('lblFirstName') };
    """)
    assert result["moved"] == [-24, -16]  # the labels reach the edge first
    assert result["lbl"] == [0, 0]
    assert result["first"] == [160, 0]
    assert result["surname"] == [160, 40]  # still 40 below FirstName


def test_resizing_several_controls_changes_each_by_the_same_amount(dm):
    result = dm("""
        m.resizeControls(d, ['FirstName', 'Inducted'], 16, 8);
        const size = (n) => { const c = m.findControl(d, n); return [c.width, c.height]; };
        return [size('FirstName'), size('Inducted'), size('Surname')];
    """)
    assert result == [[240, 32], [40, 32], [220, 24]]  # sizes snap to the grid, as with one control


def test_deleting_several_controls(dm):
    names = dm("m.deleteControls(d, ['FirstName', 'lblFirstName', 'Surname']); return d.controls.map(c => c.name);")
    for gone in ("FirstName", "lblFirstName", "Surname", "lblSurname"):
        assert gone not in names
    assert "Mobile" in names


def test_a_selection_box_picks_every_control_it_touches(dm):
    names = dm("return m.controlsInBox(d, 'Detail', { left: 300, top: 40, right: 320, bottom: 100 });")
    assert names == ["Surname", "DateOfBirth"]
    assert dm("return m.controlsInBox(d, 'Form Footer', { left: 300, top: 40, right: 320, bottom: 100 });") == []
