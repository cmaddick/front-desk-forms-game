"""Macro Builder editing rules: adding, moving and deleting actions, Else If and
Else, and tidying up before saving."""

import pytest


@pytest.fixture
def mm(js):
    """Run JavaScript with `m` = the macro model and `l2` = Level 2's starting macro."""

    def run(body):
        return js(
            "const m = window.macroModel;"
            " const l2 = e.findLevel(pack, 'level2').startingDesign.controls.find(c => c.name === 'cmdSubmit').onClick;"
            + body
        )

    return run


def test_level2_starting_macro_gets_an_empty_if_to_fill_in(mm):
    editable = mm("return m.toEditable(l2);")
    block = editable["actions"][0]
    assert block["branches"] == [{"condition": "", "actions": []}]
    assert [a["type"] for a in block["elseActions"]] == ["SaveRecord", "MessageBox", "GoToRecord"]


def test_an_untouched_empty_if_is_dropped_again_on_save(mm):
    saved = mm("return m.fromEditable(m.toEditable(l2));")
    assert saved["actions"][0]["branches"] == []


def test_an_empty_condition_with_actions_is_kept(mm):
    """Access keeps it, and it fails when the macro runs: the shift shows that."""
    saved = mm("""
        const x = m.toEditable(l2);
        m.addAction(x, [0, 'branch', 0], 'MessageBox');
        return m.fromEditable(x);
    """)
    assert saved["actions"][0]["branches"][0]["condition"] == ""
    assert saved["actions"][0]["branches"][0]["actions"][0]["type"] == "MessageBox"


def test_new_actions_have_access_defaults(mm):
    actions = mm("return m.NEW_ACTION_TYPES.map(t => m.newAction(t));")
    by_type = {a["type"]: a for a in actions}
    assert by_type["GoToRecord"]["record"] == "Next"  # as in Access: students must choose New
    assert by_type["If"]["branches"] == [{"condition": "", "actions": []}]
    assert by_type["MessageBox"]["messageType"] == "None"


def test_add_move_and_remove_actions(mm):
    result = mm("""
        const x = { actions: [] };
        m.addAction(x, [], 'SaveRecord');
        m.addAction(x, [], 'MessageBox');
        m.addAction(x, [], 'GoToRecord');
        const moved = m.moveAction(x, [], 2, -1);
        const blocked = m.moveAction(x, [], 0, -1);
        m.removeAction(x, [], 0);
        return { types: x.actions.map(a => a.type), moved, blocked };
    """)
    assert result == {"types": ["GoToRecord", "MessageBox"], "moved": 1, "blocked": 0}


def test_else_if_and_else(mm):
    result = mm("""
        const x = { actions: [] };
        m.addAction(x, [], 'If');
        const block = x.actions[0];
        m.addElseIf(block); m.addElseIf(block);
        m.addAction(x, [0, 'branch', 2], 'GoToControl');
        m.addElse(block); m.addElse(block);
        m.addAction(x, [0, 'else'], 'SaveRecord');
        m.removeBranch(block, 1);
        const afterRemove = block.branches.length;
        m.removeBranch(block, 0); m.removeBranch(block, 0);  // the If itself always stays
        return { afterRemove, left: block.branches.length, else: block.elseActions.map(a => a.type),
                 kept: block.branches[0].actions.map(a => a.type) };
    """)
    assert result == {"afterRemove": 2, "left": 1, "else": ["SaveRecord"], "kept": ["GoToControl"]}


def test_nested_paths(mm):
    types = mm("""
        const x = { actions: [] };
        m.addAction(x, [], 'If');
        m.addAction(x, [0, 'branch', 0], 'If');
        m.addElse(x.actions[0].branches[0].actions[0]);
        m.addAction(x, [0, 'branch', 0, 0, 'else'], 'SaveRecord');
        return m.getList(x, [0, 'branch', 0, 0, 'else']).map(a => a.type);
    """)
    assert types == ["SaveRecord"]


def test_has_actions(mm):
    assert mm("return [m.hasActions(null), m.hasActions({ actions: [] }), m.hasActions(l2)];") == [False, False, True]
