// The "shift" for Form B style levels (Levels 4 and 5): there is nothing to
// save, so instead customers ask questions ("How many sessions have I had?")
// and the temp answers them from the student's form.
//
// For each question the temp finds the customer's record on the main form,
// then reads the answer either from the subform (Level 4: counting rows,
// adding up hours, finding the latest date) or from a calculated control
// (Level 5: txtSessionCount and txtTotalHours). The right answer is worked out
// straight from the database, so a badly linked subform or a wrong D function
// gives the customer a wrong answer.
//
// The questions definition in the pack:
//   { childTable, keyField, answerSource: 'subform' | 'controls', answerControls,
//     asks: { name: { aggregate: 'count' | 'sum' | 'max', field } }, wrongAnswerHint, pool: [...] }

import { BoundForm } from './form.js';
import { cloneDatabase } from './shift.js';
import { findTable, getFieldValue } from './dfunctions.js';
import { compareValues, ExpressionError, toNumber } from './expressions.js';
import { valuesEqual, describeValue, isDate } from './values.js';

/** Work out count / sum / max over some records. Sum of no records is 0; max of none is Null. */
export function aggregate(rows, spec) {
  switch (spec.aggregate) {
    case 'count':
      return rows.length;
    case 'sum':
      return rows.map((row) => getFieldValue(row, spec.field)).filter((v) => v !== null && v !== undefined)
        .reduce((total, v) => total + toNumber(v), 0);
    case 'max': {
      const values = rows.map((row) => getFieldValue(row, spec.field)).filter((v) => v !== null && v !== undefined);
      return values.length ? values.reduce((best, v) => (compareValues(v, best) > 0 ? v : best)) : null;
    }
    default:
      throw new Error(`Unknown aggregate ${spec.aggregate}`);
  }
}

/** The right answer, straight from the database. */
export function truthFor(questionsDef, item, database) {
  const child = findTable(database, questionsDef.childTable);
  const rows = child.rows.filter((row) => valuesEqual(getFieldValue(row, questionsDef.keyField), item.key));
  return aggregate(rows, questionsDef.asks[item.ask]);
}

/** Do two answers match? Numbers are compared as numbers; an empty box counts as none for counts and totals. */
export function answersMatch(given, truth, spec) {
  let value = given;
  if ((value === null || value === '') && (spec.aggregate === 'count' || spec.aggregate === 'sum')) value = 0;
  if (value === null || truth === null) return value === truth;
  if (isDate(truth) || isDate(value)) return valuesEqual(value, truth);
  try {
    return Math.abs(toNumber(value) - toNumber(truth)) < 1e-9;
  } catch (error) {
    if (error instanceof ExpressionError) return false;
    throw error;
  }
}

function readFromSubform(form, design, spec) {
  const control = (design.controls ?? []).find((c) => c.controlType === 'Subform');
  if (!control) return { ok: false, source: null, message: 'There\'s no subform on the form, so the temp can\'t see the customer\'s sessions.' };
  const result = form.subformRows(control);
  if (result.error) return { ok: false, source: control.name, message: result.error };
  return { ok: true, source: control.name, value: aggregate(result.rows, spec), rowsShown: result.rows.length };
}

function readFromControl(form, name) {
  const control = form.findControl(name);
  if (!control) return { ok: false, source: name, message: `There's no control called ${name} on the form, so the temp doesn't know where to look.` };
  try {
    return { ok: true, source: control.name, value: form.getControlValue(control.name) };
  } catch (error) {
    if (!(error instanceof ExpressionError)) throw error;
    const shown = ['unknownControl', 'unknownField', 'unknownDomain', 'unknownFunction'].includes(error.kind) ? '#Name?' : '#Error';
    return { ok: false, source: control.name, shown, message: `${control.name} shows ${shown}: ${error.message}` };
  }
}

/**
 * Answer the questions one step at a time (for the animation). Yields:
 *   { kind: 'open', form }
 *   { kind: 'customer', item, index }
 *   { requestId, kind: 'find', found }
 *   { requestId, kind: 'read', ok, source, value, message }
 *   { requestId, kind: 'answer', given, truth, correct }
 *   { kind: 'requestDone', requestId }
 * Returns { requests, answers }.
 */
export function* questionSteps(level, design, database, items, { today } = {}) {
  const def = level.questions;
  const db = cloneDatabase(database);
  const form = new BoundForm(design, db, { today });
  form.open();
  yield { kind: 'open', form };
  const requests = [];
  const answers = [];

  for (const [index, item] of items.entries()) {
    const record = { id: item.id, steps: [] };
    requests.push(record);
    const step = (details) => {
      record.steps.push(details);
      return { requestId: item.id, ...details };
    };
    yield { kind: 'customer', item, index };

    const spec = def.asks[item.ask];
    const found = form.findRecord(def.keyField, item.key);
    yield step({ kind: 'find', found, key: item.key });

    let read;
    if (!found) read = { ok: false, message: `The temp couldn't find ${def.keyField} ${item.key} on the form.` };
    else if (def.answerSource === 'subform') read = readFromSubform(form, design, spec);
    else read = readFromControl(form, def.answerControls[item.ask]);
    yield step({ kind: 'read', ...read });

    const truth = truthFor(def, item, database);
    const correct = read.ok && answersMatch(read.value, truth, spec);
    const answer = { requestId: item.id, given: read.ok ? read.value : null, shown: read.shown ?? null, truth, correct, readOk: read.ok, message: read.message ?? null };
    answers.push(answer);
    yield step({ kind: 'answer', ...answer });
    yield { kind: 'requestDone', requestId: item.id };
  }
  form.close();
  return { requests, answers };
}

export function runQuestions(level, design, database, items, options = {}) {
  const steps = questionSteps(level, design, database, items, options);
  for (;;) {
    const { value, done } = steps.next();
    if (done) return value;
  }
}

/** Verdicts for the debrief, in the same shape as an input level's. */
export function judgeQuestions(level, items, run) {
  const hint = level.questions.wrongAnswerHint ?? '';
  return items.map((item) => {
    const answer = run.answers.find((a) => a.requestId === item.id);
    const base = {
      requestId: item.id,
      tag: item.tag,
      customerSays: item.customerSays,
      expected: 'answer',
      scored: true,
      mistakeLabel: item.mistakeLabel ?? null,
      fieldProblems: [],
      row: null,
      macroError: null,
      formAnswer: answer.given,
      truth: answer.truth,
    };
    if (answer.correct) {
      return { ...base, outcome: 'answered', correct: true, mistakeKey: null, explanation: `The form showed ${describeValue(answer.truth)}, which is right.` };
    }
    const explanation = answer.readOk
      ? `The form showed ${describeValue(answer.given)}, but the right answer is ${describeValue(answer.truth)}. ${hint}`.trim()
      : `The temp couldn't answer. ${answer.message} The right answer is ${describeValue(answer.truth)}.`;
    return {
      ...base,
      outcome: answer.readOk ? 'wrongAnswer' : 'noAnswer',
      correct: false,
      mistakeKey: `${level.id}:${item.id}`,
      explanation,
    };
  });
}
