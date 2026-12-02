"""Expression interpreter tests (SPEC.md 4.5): every operator, Null rules and bad syntax."""

import pytest

TODAY = {"$date": "2026-12-02"}


@pytest.fixture
def expr(js):
    """Work out an expression with some control values. Returns {ok, value} or {ok: False, message, kind}."""

    def run(text, values=None, leading_equals="none", today=TODAY):
        return js(
            "return window.attempt(() => e.evaluateExpression(arg.text,"
            " e.envFromValues(arg.values, { today: arg.today }), { leadingEquals: arg.leadingEquals }));",
            {"text": text, "values": values or {}, "leadingEquals": leading_equals, "today": today},
        )

    return run


def value_of(result):
    assert result["ok"], result
    return result["value"]


def error_of(result):
    assert not result["ok"], result
    return result["message"]


# ------------------------------------------------------------------ literals and references

@pytest.mark.parametrize("text, expected", [
    ("12", 12),
    ("2.5", 2.5),
    ('"climb"', "climb"),
    ('"say ""hi"""', 'say "hi"'),
    ("'single'", "single"),
    ("#14/02/2026#", "14/02/2026"),
    ("#1/3/2026#", "01/03/2026"),
    ("True", True),
    ("false", False),
    ("Yes", True),
    ("No", False),
    ("Null", None),
])
def test_literals(expr, text, expected):
    assert value_of(expr(text)) == expected


def test_control_references_with_and_without_brackets(expr):
    assert value_of(expr("[Hours]", {"Hours": 3})) == 3
    assert value_of(expr("Hours", {"Hours": 3})) == 3


def test_control_names_are_not_case_sensitive(expr):
    assert value_of(expr("[hours]", {"Hours": 3})) == 3


def test_unknown_control_gives_friendly_message(expr):
    message = error_of(expr("[Hour]>4", {"Hours": 5}))
    assert message == "Access can't find the control `Hour`. Check the name in the Property Sheet."


# ------------------------------------------------------------------ comparisons

@pytest.mark.parametrize("text, expected", [
    ("[Hours]=3", True),
    ("[Hours]<>3", False),
    ("[Hours]<4", True),
    ("[Hours]<=3", True),
    ("[Hours]>3", False),
    ("[Hours]>=3", True),
    ("[Hours]>4", False),
    ("[Hours]<1", False),
])
def test_comparison_operators(expr, text, expected):
    assert value_of(expr(text, {"Hours": 3})) is expected


def test_boundaries_for_the_hours_rule(expr):
    rule = "IsNull([Hours]) Or [Hours]<1 Or [Hours]>4"
    assert value_of(expr(rule, {"Hours": 4})) is False
    assert value_of(expr(rule, {"Hours": 1})) is False
    assert value_of(expr(rule, {"Hours": 5})) is True
    assert value_of(expr(rule, {"Hours": 0})) is True
    assert value_of(expr(rule, {"Hours": None})) is True


def test_text_comparison_ignores_case(expr):
    assert value_of(expr('[TypeName]="adult"', {"TypeName": "Adult"})) is True


def test_dates_compare_with_date_function(expr):
    rule = "[SessionDate]>Date()"
    assert value_of(expr(rule, {"SessionDate": {"$date": "2026-12-03"}})) is True
    assert value_of(expr(rule, {"SessionDate": {"$date": "2026-12-02"}})) is False
    assert value_of(expr(rule, {"SessionDate": {"$date": "2026-11-30"}})) is False


def test_date_literal_comparison(expr):
    assert value_of(expr("[SessionDate]<#01/12/2026#", {"SessionDate": {"$date": "2026-11-30"}})) is True


def test_number_and_numeric_text_compare(expr):
    assert value_of(expr('[MemberID]="7"', {"MemberID": 7})) is True


def test_comparing_text_with_a_number_is_a_type_mismatch(expr):
    result = expr("[Hours]>4", {"Hours": "two"})
    assert result["kind"] == "typeMismatch"
    assert "Type mismatch" in error_of(result)


# ------------------------------------------------------------------ Null rules

def test_comparison_with_null_is_null(expr):
    assert value_of(expr("[Hours]>4", {"Hours": None})) is None


@pytest.mark.parametrize("text, expected", [
    ("True Or Null", True),
    ("False Or Null", None),
    ("True And Null", None),
    ("False And Null", False),
    ("Not Null", None),
])
def test_three_valued_logic(expr, text, expected):
    assert value_of(expr(text)) is expected


def test_is_null_and_is_not_null(expr):
    assert value_of(expr("[Hours] Is Null", {"Hours": None})) is True
    assert value_of(expr("[Hours] Is Not Null", {"Hours": None})) is False


def test_isnull_function(expr):
    assert value_of(expr("IsNull([MemberID])", {"MemberID": None})) is True
    assert value_of(expr("IsNull([MemberID])", {"MemberID": 4})) is False


def test_nz(expr):
    assert value_of(expr("Nz([Hours])", {"Hours": None})) == 0
    assert value_of(expr('Nz([Hours],"none")', {"Hours": None})) == "none"


# ------------------------------------------------------------------ logic, text and arithmetic

def test_and_or_not_precedence(expr):
    # And binds tighter than Or: True Or (False And False) = True
    assert value_of(expr("True Or False And False")) is True
    assert value_of(expr("Not False And False")) is False
    assert value_of(expr("Not ([Hours]>4)", {"Hours": 2})) is True


def test_join_with_ampersand(expr):
    assert value_of(expr('"MemberID=" & [MemberID]', {"MemberID": 7})) == "MemberID=7"
    assert value_of(expr('"MemberID=" & [MemberID]', {"MemberID": None})) == "MemberID="
    assert value_of(expr('"On " & #14/02/2026#')) == "On 14/02/2026"


def test_arithmetic(expr):
    assert value_of(expr("2+3*4")) == 14
    assert value_of(expr("(2+3)*4")) == 20
    assert value_of(expr("10/4")) == 2.5
    assert value_of(expr("-[Hours]+1", {"Hours": 3})) == -2
    assert value_of(expr("[Hours]*2", {"Hours": None})) is None


def test_date_arithmetic(expr):
    assert value_of(expr("Date()+1")) == "03/12/2026"
    assert value_of(expr("Date()-#30/11/2026#")) == 2


def test_division_by_zero(expr):
    assert expr("1/0")["kind"] == "divisionByZero"


# ------------------------------------------------------------------ leading = (Default Value, Control Source)

def test_default_value_with_equals(expr):
    assert value_of(expr("=Date()", leading_equals="optional")) == "02/12/2026"
    assert value_of(expr("Date()", leading_equals="optional")) == "02/12/2026"


def test_condition_must_not_start_with_equals(expr):
    assert "shouldn't start with =" in error_of(expr("=[Hours]>4", {"Hours": 1}))


def test_control_source_needs_equals(expr):
    assert expr("Date()", leading_equals="required")["kind"] == "missingEquals"


# ------------------------------------------------------------------ bad syntax

@pytest.mark.parametrize("text, words", [
    ("", "empty"),
    ("[Hours>4", "no matching ]"),
    ("Hours]>4", "no matching ["),
    ("[]>4", "empty pair of square brackets"),
    ("([Hours]>4", "no matching )"),
    ("[Hours]>4)", "no matching ("),
    ("[Hours]>", "ends too early"),
    ("[Hours] 4", "didn't expect `4`"),
    ('"unfinished', "no closing"),
    ("#31/02/2026#", "isn't a real date"),
    ("#2026-02-14#", "#dd/mm/yyyy#"),
    ("[Hours]!=4", "<>"),
    ("[Hours]==4", "single ="),
    ("Forms!frmAddSession!Hours", "doesn't use !"),
    ("[Hours] Is 4", "Is Null"),
    ("And [Hours]", "expected a value"),
    ("[Hours] @ 4", "character `@`"),
    ("IsNull([Hours], [Paid])", "exactly 1 value"),
    ("Date(1)", "takes no values"),
    ("DCount()", "2 or 3 values"),
    ("IsNul([Hours])", "doesn't recognise the function `IsNul`"),
    ("IsNull([Hours]", "aren't closed"),
    ("4,5", "comma"),
])
def test_bad_syntax_gives_friendly_messages(expr, text, words):
    message = error_of(expr(text, {"Hours": 3}))
    assert words in message, message


def test_check_expression_reports_without_running(js):
    assert js("return e.checkExpression('IsNull([Hours])')") == {"ok": True}
    result = js("return e.checkExpression('IsNull([Hours]')")
    assert result["ok"] is False


def test_collect_references(js):
    names = js("return e.collectReferences(e.parseExpression('IsNull([Hours]) Or [hours]<1 Or [SessionDate]>Date()'))")
    assert names == ["Hours", "SessionDate"]
