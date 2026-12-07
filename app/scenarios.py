"""Load and check scenario packs (the JSON files in scenarios/).

Every pack is checked against scenarios/schema.json, and then against the
cross-reference rules below (for example, a level's Record Source must be a
real table). A broken pack is reported with clear messages and skipped; it
never stops the server from starting.
"""

import json
from pathlib import Path

import jsonschema

SCENARIO_DIR = Path(__file__).resolve().parent.parent / "scenarios"
SCHEMA_PATH = SCENARIO_DIR / "schema.json"


def load_schema(path=SCHEMA_PATH):
    """Read the pack schema."""
    with open(path, encoding="utf-8") as schema_file:
        return json.load(schema_file)


def _same(a, b):
    """Access names are not case-sensitive."""
    return str(a).lower() == str(b).lower()


def _find(items, name):
    """Find the item with this name in a list of dicts, ignoring case."""
    for item in items:
        if _same(item["name"], name):
            return item
    return None


def schema_problems(pack, schema):
    """Messages for everything in the pack that doesn't match the schema."""
    validator = jsonschema.Draft202012Validator(schema)
    problems = []
    for error in sorted(validator.iter_errors(pack), key=lambda e: list(e.absolute_path)):
        where = "/".join(str(part) for part in error.absolute_path) or "(top level)"
        problems.append(f"{where}: {error.message}")
    return problems


def _design_problems(level, design, design_name, tables, message_ids):
    """Check one form design inside a level."""
    problems = []
    where = f"level {level['id']} {design_name}"
    table = _find(tables, design["recordSource"])
    if table is None:
        return [f"{where}: Record Source {design['recordSource']} isn't a table."]
    names = [control["name"].lower() for control in design["controls"]]
    if len(names) != len(set(names)):
        problems.append(f"{where}: two controls have the same name.")
    for control in design["controls"]:
        source = control.get("controlSource", "")
        if source and not source.startswith("=") and _find(table["fields"], source) is None:
            problems.append(f"{where}: control {control['name']} is bound to {source}, which isn't a field in {table['name']}.")
        if control.get("rowSource") and _find(tables, control["rowSource"]) is None:
            problems.append(f"{where}: control {control['name']} has Row Source {control['rowSource']}, which isn't a table.")
        for action in _all_actions(control.get("onClick", {}).get("actions", [])):
            if level["formStyle"] == "formB" and action["type"] in ("If", "SaveRecord"):
                problems.append(f"{where}: Form B style forms have no validation and no save routine (SPEC.md 3.4).")
            message_id = action.get("messageId")
            if action["type"] == "MessageBox" and message_id and message_id not in message_ids:
                problems.append(f"{where}: MessageBox uses message {message_id}, which isn't in messageOptions.")
    return problems


def _all_actions(actions):
    """Every macro action, including the ones inside If blocks."""
    for action in actions:
        yield action
        if action["type"] == "If":
            for branch in action.get("branches", []):
                yield from _all_actions(branch["actions"])
            yield from _all_actions(action.get("elseActions", []))


def _queue_problems(level, table):
    """Check a level's customer queue."""
    problems = []
    pool = level["queue"]["pool"]
    ids = [item["id"] for item in pool]
    if len(ids) != len(set(ids)):
        problems.append(f"level {level['id']}: two queue items share an id.")
    if level["queue"]["size"] > len(pool):
        problems.append(f"level {level['id']}: queue size is bigger than the pool.")
    for tag in ("normal", "erroneous", "extreme"):
        if not any(item["tag"] == tag for item in pool):
            problems.append(f"level {level['id']}: the queue has no {tag} data.")
    for item in pool:
        for entry in item["entries"]:
            if _find(table["fields"], entry["field"]) is None:
                problems.append(f"queue item {item['id']}: {entry['field']} isn't a field in {table['name']}.")
        for field_name in item["expected"].get("record", {}):
            if _find(table["fields"], field_name) is None:
                problems.append(f"queue item {item['id']}: expected field {field_name} isn't in {table['name']}.")
        if item.get("event") == "walkOff" and item.get("scored", True):
            problems.append(f"queue item {item['id']}: a walk-off event shows the bound-form limitation and must not be scored.")
    return problems


def _questions_problems(level, table, tables):
    """Check a Form B level's customer questions."""
    problems = []
    where = f"level {level['id']} questions"
    questions = level["questions"]
    child = _find(tables, questions["childTable"])
    if child is None:
        return [f"{where}: childTable {questions['childTable']} isn't a table."]
    for owner in (table, child):
        if _find(owner["fields"], questions["keyField"]) is None:
            problems.append(f"{where}: {owner['name']} has no field {questions['keyField']}.")
    for name, spec in questions["asks"].items():
        if spec.get("field") and _find(child["fields"], spec["field"]) is None:
            problems.append(f"{where}: ask {name} uses {spec['field']}, which isn't in {child['name']}.")
    model_names = {control["name"] for control in level["modelAnswer"]["controls"]}
    if questions["answerSource"] == "controls":
        for ask in questions["asks"]:
            control = questions.get("answerControls", {}).get(ask)
            if control not in model_names:
                problems.append(f"{where}: no answer control for {ask} in the model answer.")
    key_values = {row.get(questions["keyField"]) for row in table["rows"]}
    ids = [item["id"] for item in questions["pool"]]
    if len(ids) != len(set(ids)):
        problems.append(f"{where}: two questions share an id.")
    if questions["size"] > len(ids):
        problems.append(f"{where}: size is bigger than the pool.")
    for item in questions["pool"]:
        if item["ask"] not in questions["asks"]:
            problems.append(f"question {item['id']}: unknown ask {item['ask']}.")
        if item["key"] not in key_values:
            problems.append(f"question {item['id']}: there's no {questions['keyField']} {item['key']} in {table['name']}.")
    return problems


def cross_reference_problems(pack):
    """Problems the schema can't see: names that must point at real tables, fields and options."""
    problems = []
    tables = pack["tables"]

    table_names = [table["name"].lower() for table in tables]
    if len(table_names) != len(set(table_names)):
        problems.append("Two tables have the same name.")

    for table in tables:
        field_names = {field["name"] for field in table["fields"]}
        for field in table["fields"]:
            lookup = field.get("lookup")
            if lookup and _find(tables, lookup["table"]) is None:
                problems.append(f"{table['name']}.{field['name']}: lookup table {lookup['table']} doesn't exist.")
        for index, row in enumerate(table["rows"]):
            unknown = set(row) - field_names
            if unknown:
                problems.append(f"{table['name']} row {index + 1}: unknown fields {sorted(unknown)}.")

    for relationship in pack["relationships"]:
        for side in ("one", "many"):
            ref = relationship[side]
            table = _find(tables, ref["table"])
            if table is None or _find(table["fields"], ref["field"]) is None:
                problems.append(f"Relationship: {ref['table']}.{ref['field']} doesn't exist.")

    level_ids = [level["id"] for level in pack["levels"]]
    if len(level_ids) != len(set(level_ids)):
        problems.append("Two levels have the same id.")

    for level in pack["levels"]:
        table = _find(tables, level["recordSource"])
        if table is None:
            problems.append(f"level {level['id']}: Record Source {level['recordSource']} isn't a table.")
            continue
        message_ids = {option["id"] for option in level.get("messageOptions", [])}
        for design_name in ("startingDesign", "modelAnswer"):
            problems.extend(_design_problems(level, level[design_name], design_name, tables, message_ids))
        if level["formStyle"] == "input":
            problems.extend(_queue_problems(level, table))
        else:
            problems.extend(_questions_problems(level, table, tables))
        for check in level["designChecks"]:
            for field_name, width in check.get("widths", {}).items():
                if _find(table["fields"], field_name) is None:
                    problems.append(f"level {level['id']}: check {check['id']} gives a width for {field_name}, which isn't in {table['name']}.")
                if width["min"] > width["max"]:
                    problems.append(f"level {level['id']}: check {check['id']}: {field_name}'s min width is more than its max.")
        points = sum(check["points"] for check in level["designChecks"])
        if points != 30:
            problems.append(f"level {level['id']}: design checks add up to {points} points, not 30.")
    return problems


def check_pack(pack, schema=None):
    """All problems with a pack, as a list of messages. An empty list means it's fine."""
    schema = schema or load_schema()
    problems = schema_problems(pack, schema)
    if problems:
        return problems  # cross-references assume the shape is right
    return cross_reference_problems(pack)


def load_pack(path, schema=None):
    """Load one pack. Returns (pack, problems); pack is None if it can't be used."""
    path = Path(path)
    try:
        with open(path, encoding="utf-8") as pack_file:
            pack = json.load(pack_file)
    except (OSError, json.JSONDecodeError) as error:
        return None, [f"{path.name} can't be read: {error}"]
    problems = check_pack(pack, schema)
    return (None if problems else pack), problems


def load_all_packs(directory=SCENARIO_DIR):
    """Load every pack in the folder.

    Returns (packs, problems): packs maps pack id to pack, and problems maps a
    file name to its list of messages. Never raises for a broken pack.
    """
    schema = load_schema()
    packs, problems = {}, {}
    for path in sorted(Path(directory).glob("*.json")):
        if path.name == SCHEMA_PATH.name:
            continue
        pack, pack_problems = load_pack(path, schema)
        if pack_problems:
            problems[path.name] = pack_problems
        elif pack["id"] in packs:
            problems[path.name] = [f"Another pack already uses the id {pack['id']}."]
        else:
            packs[pack["id"]] = pack
    return packs, problems
