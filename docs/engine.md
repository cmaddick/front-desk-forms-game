# The game engine

The engine is the JavaScript in `app/static/js/engine/`. It runs in the students' browsers and has no UI of its own. Import everything from `index.js`. It never uses `eval` or `new Function`.

| File | What it does |
|---|---|
| `values.js` | Access values: dates, typed text to field types, Access's error messages |
| `expressions.js` | Parses and works out Access expressions (SPEC.md 4.5), with friendly errors |
| `dfunctions.js` | DCount, DSum, DAvg, DMax, DMin, DLookup |
| `macro.js` | Runs an embedded macro (If / Else If / Else, MessageBox, GoToControl, SaveRecord, GoToRecord) |
| `form.js` | `BoundForm`: a bound form in Form View (Default Value, Enabled, Locked, Data Entry, saving) |
| `subform.js` | Link Master Fields / Link Child Fields filtering |
| `queue.js` | Picks and orders a level's customer requests (seeded random) |
| `shift.js` | The temp enters each request into the student's form. `shiftSteps()` is a generator the game animates one step at a time; `runShift()` runs it straight through |
| `questions.js` | Form B levels (4 and 5): customers ask questions and the temp answers from the subform or calculated controls |
| `scoring.js` | Judges the shift (70 points) and runs the design checks (30 points) |
| `examMarks.js` | The exam-style Activity 6 estimate: evidence for each trait, bands and the mark out of 14 (SPEC.md 4.7). `app/exam_marks.py` does the same sums on the server |
| `levels.js` | `databaseFromPack()` (pack tables to the engine's database; dates become `Date`s). `playInputLevel()` / `scoreInputLevel()` for Levels 1–3, and `playFormBLevel()` / `scoreFormBLevel()` for Levels 4–5 |

The engine has no DOM code, so it can also be imported in Node for quick checks (see `docs/development.md`).

## Values

Null is `null`, text is a string, numbers are numbers, Yes/No is a boolean, and dates are JavaScript `Date`s at midnight UTC. Always make dates with `makeDate(year, month, day)`.

## Form design

```json
{
  "name": "frmAddSession",
  "recordSource": "tblSession",
  "caption": "Log a climbing session",
  "dataEntry": true,
  "controls": [
    { "name": "SessionDate", "controlType": "TextBox", "controlSource": "SessionDate",
      "defaultValue": "=Date()", "enabled": true, "locked": false, "tabStop": true, "tabIndex": 2,
      "section": "Detail", "left": 184, "top": 96, "width": 220, "height": 24 },
    { "name": "MemberID", "controlType": "ComboBox", "controlSource": "MemberID",
      "rowSource": "tblMember", "boundField": "MemberID", "displayField": "Surname", "limitToList": true },
    { "name": "cmdSubmit", "controlType": "CommandButton", "caption": "Submit", "onClick": { "actions": [] } }
  ]
}
```

- `controlType`: TextBox, ComboBox, OptionGroup, CheckBox, CommandButton, Label, Subform.
- A Control Source starting with `=` makes a calculated control.
- An Option Group has `options: [{ "label": "Adult", "value": 1 }]`.
- A Subform control has `sourceObject`, `linkMasterFields` and `linkChildFields`.
- `boundField` and `displayField` are this game's simplified version of Access's Bound Column and Column Widths. The UI can show them with the Access names.
- A Label can have `attachedTo` (a control name). It moves with that control and is deleted with it, as in Access.
- No control has Validation Rule, Validation Text or Input Mask. The schema rejects them (SPEC.md 3.4).
- Each level lists `editableProperties` (what the Property Sheet lets the student change; the rest is greyed out) and `tools` (which ribbon Controls are usable).

## Macro

```json
{ "actions": [ {
    "type": "If",
    "branches": [
      { "condition": "IsNull([MemberID])", "actions": [
          { "type": "MessageBox", "message": "Choose the member...", "messageId": "member-fix" },
          { "type": "GoToControl", "controlName": "MemberID" } ] }
    ],
    "elseActions": [
      { "type": "SaveRecord" },
      { "type": "MessageBox", "message": "Session saved.", "messageId": "session-saved" },
      { "type": "GoToRecord", "record": "New" } ] } ] }
```

The first branch is the If, and the rest are Else Ifs. `messageId` points at the level's `messageOptions`, which say whether the message explains how to fix the problem.

## Customer requests (queue items)

```json
{ "id": "L2-05", "tag": "extreme", "required": true,
  "customerSays": "Member 9. Five hours today please!",
  "entries": [
    { "field": "MemberID", "typed": "9", "choice": 9 },
    { "field": "Hours", "typed": "5" } ],
  "expected": { "result": "reject" },
  "mistakeLabel": "let Hours = 5 through",
  "explanation": "Hours = 5 is more than 4..." }
```

- `typed` is what the temp types into a Text Box. `choice` is what they pick from a list or tick when the control lets them. `null` means the customer gave nothing usable.
- `"$today"`, `"$today+1"` and `"$today-1"` become real dates on the day of play, in `typed` and in expected records.
- `"event": "walkOff"` makes the temp close the form part-way. Such an item must have `"scored": false`, because it demonstrates the bound-form limitation.

## How the temp behaves

1. For each entry, the temp finds the control bound to that field (by Control Source, not by Name).
2. Check Boxes, Option Groups and Combo Boxes with a list are chosen from. Anything else is typed into.
3. If Access refuses a typed value, the temp deletes it. A Yes/No field can't be emptied, so it keeps its default.
4. The temp clicks the submit button: the Command Button with an On Click macro, preferring `cmdSubmit`.
5. Anything still unsaved is thrown away (Esc) before the next customer.

## Form B levels: customer questions

Levels 4 and 5 have nothing to save, so instead of a queue they have `questions`:

```json
{ "childTable": "tblSession", "keyField": "MemberID", "answerSource": "subform",
  "asks": { "sessionCount": { "aggregate": "count" }, "totalHours": { "aggregate": "sum", "field": "Hours" } },
  "pool": [ { "id": "L4-01", "tag": "normal", "customerSays": "...", "key": 3, "ask": "sessionCount" } ] }
```

For each question the temp finds the record with `keyField` = `key` on the main form, then reads the answer from the first Subform control (counting or adding up its rows) or, when `answerSource` is `controls`, from the control named in `answerControls`. The right answer is worked out from `childTable` directly, so an unlinked subform or a wrong D function gives the customer a wrong answer. An empty box counts as none for counts and totals. Each question answered correctly earns an equal share of the 70 data points.

## Scoring

- Each scored request is worth 70 ÷ (number of scored requests). A right outcome earns its share. A wrong one earns nothing and loses half a share. The total is capped between 0 and 70.
- Wrong outcomes are `letIn`, `wronglyRejected`, `savedWrong` (saved with the wrong values), `overwritten` (saved and then typed over, usually because GoToRecord New is missing) and `existingChanged` (Data Entry = No let the temp change an old record).
- Design checks come from the pack's `designChecks` and add up to 30 points per level. The types, all in `scoring.js`, are:
  - `controlType`: points per control type for a field.
  - `comboShowsAndStores`, `controlProperty`, `formProperty`, `controlsNamedAfterFields` and `buttonName`.
  - `messagesExplainFix` and `goToMatchesCondition`: the submit macro's checks.
  - `elseCompletesSave`: SaveRecord, then a MessageBox, then GoToRecord New.
  - `tabOrder`.
  - `subform`: aspect `source`, `name`, `linkMaster` or `linkChild`.
  - `calculatedControl`: function, field, domain, and criteria joined with `&`.
  - `formTitle`: a Label in the Form Header whose Caption isn't empty, the form's name or the Label's own name.
  - `labelCaptions`: for each field in `fields`, the attached Label's Caption isn't just the field name (ignoring case and a trailing colon).
  - `requiredMarked`: every control the submit macro tests with IsNull (or `Is Null`, but not `Not IsNull(...)`, which means the opposite) has `*` in its attached Label's Caption. A Label with `*` and "required" adds a `bonus` line ("Nice touch") to the result, which the debrief shows; it earns no points.
  - `controlWidth`: `widths` gives each field a `{ "min", "max" }` in pixels (37.8 to a centimetre), and the control bound to it must be inside that range.
  - Checks that look at several things (`controlsNamedAfterFields`, `labelCaptions`, `requiredMarked`, `controlWidth`, `elseCompletesSave`, `calculatedControl`) give partial points.
- Every design check, and each level's `queue` or `questions`, has a `trait` (1 Interface, 2 Criteria and calculations, 3 Validation and automation) for the exam-style estimate.
- A level result's `traits` is `{ 1: points, 2: points, 3: points }`: the evidence it shows for each trait, marked positively. The customers' share is `dataQuality.positivePoints` (right answers only, with no penalty), and the design checks add their `earned` points to their own trait. `estimateActivity6(levels, evidenceByLevel)` turns those into `{ mark, band, max: 14, traits }`. If you change it, change `app/exam_marks.py` too: `tests/test_exam_marks.py` checks they agree.
- `mistakeKeys` (such as `level2:L2-05`, `level1:design:type-control` or `level3:existingChanged`) are what the dashboard counts for "18 of 27 let Hours = 5 through". It words them using each queue item's `mistakeLabel` and each design check's `label`.

## Adding a design check or level

- **A new design check type:** add a function to `CHECKS` in `scoring.js`, add the type (and any new properties) to `designCheck` in `scenarios/schema.json`, and test it in `tests/test_engine_scoring.py` or `tests/test_engine_questions.py`. Give each check in the pack a `trait`.
- **A new level:** add it to the pack. It needs a `queue` for an input form or `questions` for Form B, (each with a `trait`) plus `startingDesign`, `modelAnswer`, `designChecks` (30 points, each with a `trait`), `editableProperties`, `tools` and `tips`. Then add its id to `PLAYABLE` in `app/static/js/main.js`. Its model answer must score 100 in the tests.
