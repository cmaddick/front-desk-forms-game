// Scoring a level (SPEC.md 4.6).
//
//   Data quality, up to 70 points. Each scored customer request is worth an
//   equal share. A right outcome (good record saved correctly, bad request
//   blocked) earns its share. A wrong outcome (bad record let in, good record
//   rejected, saved with wrong data or typed over) earns nothing and also loses
//   half a share. So an over-strict macro loses marks as well as a loose one.
//   The exam-style estimate (examMarks.js) uses positivePoints instead, which
//   leave out that penalty, because the exam marks positively.
//
//   Design, up to 30 points, from the level's design checks in the pack.
//
//   Time is kept only to break ties on the leaderboard.

import { findTable, findField, getFieldValue } from './dfunctions.js';
import { parseExpression, collectReferences, ExpressionError } from './expressions.js';
import { findControlForField, findControl, findSubmitButton, CONTROL_TYPE_LABELS } from './form.js';
import { valuesEqual, describeValue, resolveDateToken, makeDate } from './values.js';

export const DATA_QUALITY_MAX = 70;
export const DESIGN_MAX = 30;
export const WRONG_PENALTY = 0.5; // fraction of a share lost for each wrong outcome

const sameName = (a, b) => String(a ?? '').toLowerCase() === String(b ?? '').toLowerCase();

// ---------------------------------------------------------------- judging the shift

/** Turn a value written in the pack into an engine value, using the field's data type. */
export function expectedValue(raw, field, today) {
  if (field?.dataType === 'Date/Time' && typeof raw === 'string') {
    const token = resolveDateToken(raw, today);
    if (token) return token;
    const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (match) return makeDate(Number(match[1]), Number(match[2]), Number(match[3]));
  }
  return raw;
}

/** "A, B and C" */
function listNames(names) {
  return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function compareRecord(level, expectedRecord, actual, table, today, design) {
  const problems = [];
  for (const [fieldName, raw] of Object.entries(expectedRecord)) {
    const field = findField(table, fieldName);
    const name = field?.name ?? fieldName;
    const expected = expectedValue(raw, field, today);
    const value = getFieldValue(actual, fieldName) ?? null;
    if (!valuesEqual(expected, value)) {
      problems.push({
        field: name,
        expected,
        actual: value,
        missingControl: Boolean(design) && !findControlForField(design, name),
        hint: level.fieldHints?.[name] ?? null,
      });
    }
  }
  return problems;
}

/** One explanation for a saved record with wrong values. Missing controls are grouped into one sentence. */
function explainFieldProblems(problems) {
  const missing = problems.filter((p) => p.missingControl).map((p) => p.field);
  const parts = [];
  if (missing.length === 1) parts.push(`There's no control for ${missing[0]} on the form, so the temp couldn't enter it.`);
  if (missing.length > 1) parts.push(`There are no controls for ${listNames(missing)} on the form, so the temp couldn't enter them.`);
  for (const p of problems.filter((problem) => !problem.missingControl)) {
    parts.push(`${p.field} should be ${describeValue(p.expected)} but the table has ${describeValue(p.actual)}.${p.hint ? ` ${p.hint}` : ''}`);
  }
  return parts.join(' ');
}

/** True if the temp couldn't put anything at all into the form for this request. */
function nothingEntered(shift, requestId) {
  const steps = shift.requests.find((r) => r.id === requestId)?.steps ?? [];
  const entries = steps.filter((step) => ['type', 'choose', 'noControl', 'blocked', 'leftBlank'].includes(step.kind));
  return entries.length > 0 && entries.every((step) => step.kind === 'noControl');
}

function macroErrorFor(shift, requestId) {
  const request = shift.requests.find((r) => r.id === requestId);
  const submit = request?.steps.find((step) => step.kind === 'submit');
  return submit?.error ?? null;
}

const OUTCOME_TEXT = {
  overwritten: 'This record was saved, then typed over by the next customer. The form needs GoToRecord New after saving so it clears ready for the next record.',
  nowhereToType: 'The form has no controls for this customer\'s details, so the temp had nowhere to type them and nothing was saved. Add a control for each field.',
};

/**
 * Decide what happened to each customer request.
 * Returns one verdict per request, plus one for each existing record that was changed:
 *   { requestId, tag, expected: 'save'|'reject', outcome, correct, scored,
 *     mistakeKey, mistakeLabel, explanation, fieldProblems, row, macroError }
 * Outcomes: saved, savedWrong, overwritten, wronglyRejected, blocked, letIn,
 *           walkOff, existingChanged.
 */
export function judgeShift(level, queueItems, shift, { today, database, design = null }) {
  const table = findTable(database, level.recordSource);
  const rowsByWriter = new Map();
  for (const row of shift.rows) if (row.writer !== null) rowsByWriter.set(row.writer, row);
  const everSaved = new Set(shift.savedBy);

  const verdicts = queueItems.map((item) => {
    const row = rowsByWriter.get(item.id) ?? null;
    const base = {
      requestId: item.id,
      tag: item.tag,
      customerSays: item.customerSays,
      expected: item.expected.result,
      scored: item.scored !== false,
      mistakeKey: null,
      mistakeLabel: item.mistakeLabel ?? null,
      explanation: '',
      fieldProblems: [],
      row: row ? row.values : null,
      macroError: macroErrorFor(shift, item.id),
    };
    const wrong = (outcome, explanation, extra = {}) => ({
      ...base, ...extra, outcome, correct: false, explanation, mistakeKey: `${level.id}:${item.id}`,
    });
    const right = (outcome) => ({ ...base, outcome, correct: true, explanation: item.explanation ?? '' });

    if (item.event === 'walkOff') {
      return { ...base, outcome: 'walkOff', correct: true, scored: false, explanation: item.explanation ?? '' };
    }

    if (item.expected.result === 'save') {
      if (row) {
        const fieldProblems = compareRecord(level, item.expected.record ?? {}, row.values, table, today, design);
        if (fieldProblems.length === 0) return right('saved');
        return wrong('savedWrong', explainFieldProblems(fieldProblems), { fieldProblems });
      }
      if (everSaved.has(item.id)) return wrong('overwritten', OUTCOME_TEXT.overwritten);
      if (nothingEntered(shift, item.id)) return wrong('wronglyRejected', OUTCOME_TEXT.nowhereToType);
      const reason = base.macroError ? ` The macro stopped with an error: ${base.macroError}` : '';
      return wrong('wronglyRejected', `${item.explanation ?? 'This was a good request and should have been saved.'}${reason}`);
    }

    // The request should have been rejected.
    if (row || everSaved.has(item.id)) {
      return wrong('letIn', item.explanation ?? 'This request should have been rejected.');
    }
    return right('blocked');
  });

  const primaryKey = table.fields.find((field) => field.dataType === 'AutoNumber')?.name;
  for (const change of shift.changedExisting) {
    const id = primaryKey ? ` ${primaryKey} ${change.before[primaryKey]}` : '';
    verdicts.push({
      requestId: change.writer,
      tag: null,
      expected: 'unchanged',
      outcome: 'existingChanged',
      correct: false,
      scored: true,
      mistakeKey: `${level.id}:existingChanged`,
      mistakeLabel: 'changed an existing record',
      explanation: `An existing record (${table.name}${id}) was typed over. With Data Entry set to No the form opens on an existing record, so the temp changed it instead of adding a new one.`,
      fieldProblems: [],
      row: change.after,
      macroError: null,
    });
  }
  return verdicts;
}

/** Data quality points from the verdicts (up to 70). */
export function scoreDataQuality(verdicts) {
  const requests = verdicts.filter((v) => v.scored && v.outcome !== 'existingChanged');
  if (requests.length === 0) return { points: 0, positivePoints: 0, max: DATA_QUALITY_MAX, share: 0, right: 0, wrong: 0 };
  const share = DATA_QUALITY_MAX / requests.length;
  const right = requests.filter((v) => v.correct).length;
  const wrong = verdicts.filter((v) => v.scored && !v.correct).length;
  const raw = right * share - wrong * share * WRONG_PENALTY;
  const points = Math.max(0, Math.min(DATA_QUALITY_MAX, Math.round(raw)));
  const positivePoints = Math.round(right * share); // no penalty: used for the exam-style estimate
  return { points, positivePoints, max: DATA_QUALITY_MAX, share, right, wrong };
}

// ---------------------------------------------------------------- design checks

/** Compare expressions loosely: ignore a leading =, spaces and case. */
export function normaliseExpression(text) {
  return String(text ?? '').trim().replace(/^=/, '').replace(/\s+/g, '').toLowerCase();
}

function submitMacroIf(design) {
  const button = findSubmitButton(design);
  const actions = button?.onClick?.actions ?? [];
  return actions.find((action) => action.type === 'If') ?? null;
}

function conditionReferences(condition) {
  try {
    return collectReferences(parseExpression(condition));
  } catch (error) {
    if (error instanceof ExpressionError) return null;
    throw error;
  }
}

/** Find the control a check is about: by `control` name, or the control bound to `field`. */
function checkTarget(check, design) {
  if (check.control) return findControl(design, check.control);
  return findControlForField(design, check.field);
}

/** The first call to a function (such as DCount) anywhere in an expression tree. */
function findCall(node, name) {
  if (!node) return null;
  if (node.type === 'call' && sameName(node.name, name)) return node;
  for (const child of [node.left, node.right, node.operand, ...(node.args ?? [])]) {
    const found = findCall(child, name);
    if (found) return found;
  }
  return null;
}

/** The Label attached to a control (it moves and is deleted with it, as in Access). */
function attachedLabel(design, controlName) {
  return (design.controls ?? []).find(
    (control) => control.controlType === 'Label' && control.attachedTo && sameName(control.attachedTo, controlName),
  ) ?? null;
}

/** A Label's Caption without spaces at either end or a trailing colon ("Hours:" -> "Hours"). */
function captionText(label) {
  return String(label?.caption ?? '').trim().replace(/:$/, '').trim();
}

/** "“Date of birth”" */
const quoted = (text) => `“${text}”`;

/**
 * The controls the submit macro checks with IsNull, in order: IsNull([Hours])
 * and [Hours] Is Null both count. These are the form's required fields.
 */
function isNullTargets(design) {
  const names = [];
  const add = (name) => { if (!names.some((n) => sameName(n, name))) names.push(name); };
  const isNullTest = (node) => (node?.type === 'call' && node.key === 'isnull') || (node?.type === 'isNull' && !node.negated);
  const visit = (node) => {
    if (!node) return;
    // Not IsNull([X]) means the opposite: X has a value, so it doesn't make X required.
    if (node.type === 'not' && isNullTest(node.operand)) return;
    if (node.type === 'call' && node.key === 'isnull') collectReferences(node.args[0]).forEach(add);
    if (node.type === 'isNull' && !node.negated) collectReferences(node.operand).forEach(add);
    for (const child of [node.left, node.right, node.operand, ...(node.args ?? [])]) visit(child);
  };
  for (const branch of submitMacroIf(design)?.branches ?? []) {
    try {
      visit(parseExpression(branch.condition ?? ''));
    } catch (error) {
      if (!(error instanceof ExpressionError)) throw error;
    }
  }
  return names;
}

const pass = (explanation = '') => ({ fraction: 1, explanation });
const failCheck = (explanation) => ({ fraction: 0, explanation });

// Each check returns { fraction (0 to 1 of the check's points), explanation }.
// controlType uses its own points per control type instead.
const CHECKS = {
  controlType(check, design) {
    const control = checkTarget(check, design);
    if (!control) return failCheck(`There's no control for ${check.field}.`);
    const earned = check.accepted[control.controlType] ?? 0;
    const best = Math.max(...Object.values(check.accepted));
    const label = CONTROL_TYPE_LABELS[control.controlType];
    if (earned === best) return pass(`${check.field} uses a ${label}.`);
    return { fraction: best === 0 ? 0 : earned / best, explanation: check.hint ?? `${check.field} uses a ${label}, which isn't the best choice.` };
  },

  comboShowsAndStores(check, design) {
    const control = checkTarget(check, design);
    if (!control || control.controlType !== 'ComboBox') return failCheck(`${check.field} isn't a Combo Box.`);
    const ok = sameName(control.rowSource, check.rowSource)
      && sameName(control.boundField, check.boundField)
      && sameName(control.displayField, check.displayField);
    return ok
      ? pass(`The Combo Box shows ${check.displayField} and stores ${check.boundField}.`)
      : failCheck(check.hint ?? `The Combo Box should show ${check.displayField} but store ${check.boundField}.`);
  },

  controlProperty(check, design) {
    const control = checkTarget(check, design);
    if (!control) return failCheck(`There's no control for ${check.field ?? check.control}.`);
    const actual = control[check.property];
    let ok;
    if (typeof check.equals === 'boolean') {
      const defaults = { enabled: true, locked: false, tabStop: true };
      ok = (actual ?? defaults[check.property]) === check.equals;
    } else {
      ok = normaliseExpression(actual) === normaliseExpression(check.equals);
    }
    return ok ? pass(check.passText ?? '') : failCheck(check.hint ?? `Check the ${check.property} property of ${control.name}.`);
  },

  formProperty(check, design) {
    const actual = design[check.property] ?? false;
    return actual === check.equals ? pass(check.passText ?? '') : failCheck(check.hint ?? `Check the form's ${check.property} property.`);
  },

  controlsNamedAfterFields(check, design) {
    const wrongNames = [];
    for (const fieldName of check.fields) {
      const control = findControlForField(design, fieldName);
      if (!control || control.name !== fieldName) wrongNames.push(control ? `${control.name} should be ${fieldName}` : `no control for ${fieldName}`);
    }
    const fraction = (check.fields.length - wrongNames.length) / check.fields.length;
    return wrongNames.length === 0
      ? pass('Every control is named after its field.')
      : { fraction, explanation: `Name controls after their fields: ${wrongNames.join('; ')}.` };
  },

  buttonName(check, design) {
    const button = findSubmitButton(design);
    if (!button) return failCheck('There is no submit button.');
    return button.name === check.expected
      ? pass(`The button is named ${check.expected}.`)
      : failCheck(`The submit button is called ${button.name}. Give it a descriptive name: ${check.expected}.`);
  },

  messagesExplainFix(check, design, level) {
    const block = submitMacroIf(design);
    const branches = block?.branches ?? [];
    if (branches.length === 0) return failCheck('The submit macro has no If checks yet.');
    const options = level.messageOptions ?? [];
    const vague = [];
    for (const [index, branch] of branches.entries()) {
      const boxes = (branch.actions ?? []).filter((action) => action.type === 'MessageBox');
      const helpful = boxes.some((box) => options.find((o) => o.id === box.messageId)?.explainsFix === true);
      if (!helpful) vague.push(index + 1);
    }
    return vague.length === 0
      ? pass('Every error message says how to fix the problem.')
      : failCheck(`Check ${vague.join(', ')}: the MessageBox should tell the user how to fix the problem, not just that something is wrong.`);
  },

  goToMatchesCondition(check, design) {
    const block = submitMacroIf(design);
    const branches = block?.branches ?? [];
    if (branches.length === 0) return failCheck('The submit macro has no If checks yet.');
    const wrongBranches = [];
    for (const [index, branch] of branches.entries()) {
      const references = conditionReferences(branch.condition) ?? [];
      const goTo = (branch.actions ?? []).find((action) => action.type === 'GoToControl');
      const target = String(goTo?.controlName ?? '').replace(/^\[|\]$/g, '');
      if (!goTo || !references.some((name) => sameName(name, target))) wrongBranches.push(index + 1);
    }
    return wrongBranches.length === 0
      ? pass('Each check moves to the control with the problem.')
      : failCheck(`Check ${wrongBranches.join(', ')}: add GoToControl for the control the condition is checking, so the user lands where the problem is.`);
  },

  elseCompletesSave(check, design) {
    const block = submitMacroIf(design);
    const actions = block?.elseActions ?? [];
    const position = (test) => actions.findIndex(test);
    const save = position((a) => a.type === 'SaveRecord');
    const message = actions.findIndex((a, i) => a.type === 'MessageBox' && i > save);
    const newRecord = actions.findIndex((a, i) => a.type === 'GoToRecord' && a.record === 'New' && i > save);
    const missing = [];
    if (save === -1) missing.push('SaveRecord');
    if (save === -1 || message === -1) missing.push('a MessageBox confirming the save');
    if (save === -1 || newRecord === -1) missing.push('GoToRecord New to clear the form');
    if (missing.length === 0) return pass('The Else branch saves, confirms and clears the form.');
    return { fraction: (3 - missing.length) / 3, explanation: `The Else branch needs ${missing.join(', ')}, in that order.` };
  },

  // Level 4: the Subform/Subreport control. aspect: source | name | linkMaster | linkChild
  subform(check, design) {
    const control = (design.controls ?? []).find((c) => c.controlType === 'Subform');
    if (!control) return failCheck('There\'s no Subform/Subreport control on the form yet.');
    const fieldList = (text) => String(text ?? '').split(';').map((s) => s.trim().toLowerCase()).filter(Boolean).join(';');
    switch (check.aspect) {
      case 'source': {
        const source = String(control.sourceObject ?? '').replace(/^Table\./i, '');
        return sameName(source, check.expected)
          ? pass(`The subform shows ${check.expected}.`)
          : failCheck(`The subform's Source Object should be ${check.expected}.`);
      }
      case 'name':
        return control.name === check.expected
          ? pass(`The subform control is named ${check.expected}.`)
          : failCheck(`The subform control is called ${control.name}. Give it a descriptive name starting sub: ${check.expected}.`);
      case 'linkMaster':
      case 'linkChild': {
        const property = check.aspect === 'linkMaster' ? 'linkMasterFields' : 'linkChildFields';
        const label = check.aspect === 'linkMaster' ? 'Link Master Fields' : 'Link Child Fields';
        return fieldList(control[property]) === fieldList(check.expected)
          ? pass(`${label} is ${check.expected}.`)
          : failCheck(check.hint ?? `Set ${label} to ${check.expected}, the field that joins the member to their sessions.`);
      }
      default:
        throw new Error(`Unknown subform aspect ${check.aspect}`);
    }
  },

  // Level 5: a calculated control built from a D function.
  calculatedControl(check, design) {
    const control = findControl(design, check.control);
    if (!control) return failCheck(`There's no control called ${check.control}.`);
    let tree;
    try {
      tree = parseExpression(control.controlSource ?? '', { leadingEquals: 'required' });
    } catch (error) {
      if (!(error instanceof ExpressionError)) throw error;
      return failCheck(`${check.control}'s Control Source isn't a working expression yet.`);
    }
    const call = findCall(tree, check.fn);
    if (!call) return failCheck(`${check.control} should use ${check.fn}, like =${check.fn}("${check.field ?? '*'}","${check.domain}",criteria).`);
    const literal = (node) => (node?.type === 'literal' && typeof node.value === 'string' ? node.value.trim().replace(/^\[|\]$/g, '') : null);
    const problems = [];
    if (check.field && !sameName(literal(call.args[0]), check.field)) problems.push(`the field should be "${check.field}"`);
    if (check.domain && !sameName(literal(call.args[1]), check.domain)) problems.push(`the table should be "${check.domain}"`);
    if (check.joins) {
      const criteria = call.args[2];
      const joined = criteria?.type === 'concat' && collectReferences(criteria).some((name) => sameName(name, check.joins));
      if (!joined) problems.push(`the criteria should join the form's [${check.joins}] on with &, as in "${check.joins}=" & [${check.joins}]`);
    }
    const parts = 1 + [check.field, check.domain, check.joins].filter(Boolean).length;
    if (problems.length === 0) return pass(`${check.control} uses ${check.fn} correctly.`);
    return { fraction: (parts - problems.length) / parts, explanation: `${check.control} uses ${check.fn}, but ${problems.join('; ')}.` };
  },

  // Trait 1: a Label in the Form Header that says what the form is for. A
  // Caption left as the form's name (frmAddMember) or the Label's own name
  // (Label3, what Access puts in a new Label) isn't a title.
  formTitle(check, design) {
    const titles = (design.controls ?? []).filter((control) => control.controlType === 'Label'
      && control.section === 'Form Header'
      && captionText(control) !== ''
      && !sameName(captionText(control), design.name)
      && !sameName(captionText(control), control.name));
    return titles.length > 0
      ? pass(`The Form Header has a title: ${quoted(titles[0].caption.trim())}.`)
      : failCheck(check.hint ?? 'Add a Label to the Form Header and give it a Caption that says what the form is for, not the form\'s name.');
  },

  // Trait 1: the Labels for multi-word fields say more than the raw field name.
  labelCaptions(check, design) {
    const unclear = [];
    for (const fieldName of check.fields) {
      const control = findControlForField(design, fieldName);
      if (!control) {
        unclear.push(`there's no control for ${fieldName}`);
        continue;
      }
      const label = attachedLabel(design, control.name);
      const caption = captionText(label);
      if (!label || caption === '') unclear.push(`${control.name} has no Label`);
      else if (sameName(caption, fieldName)) unclear.push(`${label.name} says ${quoted(label.caption)}`);
    }
    const fraction = (check.fields.length - unclear.length) / check.fields.length;
    return unclear.length === 0
      ? pass('Every Label says what goes in the box in plain words.')
      : { fraction, explanation: `${check.hint ?? 'Change each Label\'s Caption to plain words (Property Sheet, Format tab), such as “Date of birth” instead of DateOfBirth'}: ${unclear.join('; ')}.` };
  },

  // Trait 1: every control the submit macro checks with IsNull has an asterisk
  // in its Label. A "* required" note on the form is a nice touch, not needed.
  requiredMarked(check, design) {
    const required = isNullTargets(design);
    if (required.length === 0) return failCheck('The submit macro doesn\'t check any control with IsNull yet, so there are no required fields to mark.');
    const unmarked = [];
    let example = 'Hours *';
    for (const name of required) {
      const control = findControl(design, name);
      const label = control ? attachedLabel(design, control.name) : null;
      if (!label || !String(label.caption ?? '').includes('*')) {
        if (unmarked.length === 0 && captionText(label)) example = `${captionText(label)} *`;
        unmarked.push(control ? control.name : name);
      }
    }
    const note = (design.controls ?? []).find((control) => control.controlType === 'Label'
      && String(control.caption ?? '').includes('*') && /required/i.test(control.caption ?? ''));
    const bonus = note ? `Nice touch: the ${quoted(note.caption.trim())} note tells users what the asterisks mean.` : null;
    const fraction = (required.length - unmarked.length) / required.length;
    if (unmarked.length === 0) return { ...pass(`Every required field (${listNames(required)}) has an asterisk (*) in its Label.`), bonus };
    return {
      fraction,
      bonus,
      explanation: `The macro checks ${listNames(required)} with IsNull, so they must be filled in. Add an asterisk (*) to the Caption of the Label for ${listNames(unmarked)}, such as ${quoted(example)}.`,
    };
  },

  // Trait 1: each control is about as wide as what it holds. check.widths gives
  // each field's sensible range in pixels (37.8 to a centimetre).
  controlWidth(check, design) {
    const problems = [];
    const fields = Object.keys(check.widths);
    for (const fieldName of fields) {
      const { min, max } = check.widths[fieldName];
      const control = findControlForField(design, fieldName);
      if (!control) problems.push(`there's no control for ${fieldName}`);
      else if ((control.width ?? 0) > max) problems.push(`${control.name} is too wide for what it holds`);
      else if ((control.width ?? 0) < min) problems.push(`${control.name} is too narrow to show what it holds`);
    }
    const fraction = (fields.length - problems.length) / fields.length;
    return problems.length === 0
      ? pass('Every control is a sensible width for what it holds.')
      : { fraction, explanation: `${check.hint ?? 'Resize the controls to fit what they hold'}: ${problems.join('; ')}.` };
  },

  tabOrder(check, design) {
    const controls = check.order.map((name) => findControl(design, name) ?? findControlForField(design, name));
    if (controls.some((control) => !control)) return failCheck('Some controls are missing, so the Tab Order can\'t be checked.');
    const indexes = controls.map((control) => control.tabIndex ?? Number.MAX_SAFE_INTEGER);
    const inOrder = indexes.every((value, i) => i === 0 || value > indexes[i - 1]);
    return inOrder
      ? pass('The Tab Order goes through the form from top to bottom.')
      : failCheck(`Set the Tab Order so the cursor moves ${check.order.join(', ')}.`);
  },
};

export const DESIGN_CHECK_TYPES = Object.keys(CHECKS);

/** Run a level's design checks. Returns one result per check. */
export function checkDesign(level, design) {
  return (level.designChecks ?? []).map((check) => {
    const run = CHECKS[check.type];
    if (!run) throw new Error(`Unknown design check type ${check.type}`);
    const { fraction, explanation, bonus = null } = run(check, design, level);
    const earned = Math.round(check.points * fraction * 10) / 10;
    return {
      id: check.id,
      label: check.label,
      points: check.points,
      earned,
      passed: fraction === 1,
      explanation,
      bonus, // praise for something extra (a "Nice touch" line); it earns no points
      mistakeKey: fraction === 1 ? null : `${level.id}:design:${check.id}`,
    };
  });
}

/** Design points from the check results (up to 30). */
export function scoreDesign(results) {
  const max = results.reduce((total, r) => total + r.points, 0);
  const earned = results.reduce((total, r) => total + r.earned, 0);
  return { points: Math.round(earned), max };
}

/** The mistake keys from one play, for the teacher's "most common mistakes" summary. */
export function collectMistakeKeys(verdicts, designResults) {
  const keys = [
    ...verdicts.filter((v) => v.scored && !v.correct).map((v) => v.mistakeKey),
    ...designResults.filter((r) => !r.passed).map((r) => r.mistakeKey),
  ];
  return [...new Set(keys.filter(Boolean))];
}

/** Form B levels: points for each customer question the form answers correctly (up to 70). */
export function scoreQuestions(answers) {
  if (answers.length === 0) return { points: 0, positivePoints: 0, max: DATA_QUALITY_MAX, right: 0, wrong: 0 };
  const right = answers.filter((answer) => answer.correct).length;
  const points = Math.round((right / answers.length) * DATA_QUALITY_MAX);
  return { points, positivePoints: points, max: DATA_QUALITY_MAX, right, wrong: answers.length - right };
}

/** Leaderboard order: higher score first; time only breaks ties (faster first). */
export function compareResults(a, b) {
  if (b.score !== a.score) return b.score - a.score;
  return (a.timeMs ?? Infinity) - (b.timeMs ?? Infinity);
}
