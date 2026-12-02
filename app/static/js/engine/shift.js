// The shift: the temp enters each customer request into the student's form.
//
// For every request the temp:
//   1. fills in each field the customer mentions, using whatever control the
//      student put there: typing into a Text Box, picking from a Combo Box
//      list, choosing an Option Group option or ticking a Check Box;
//      if Access refuses a typed value, the temp deletes it and carries on;
//   2. clicks the submit button (or, for a "walk off" event, closes the form);
//   3. presses Esc to throw away anything that wasn't saved, ready for the
//      next customer.
// The student's form design decides what ends up in the table.
//
// shiftSteps() is a generator that does this one step at a time, so the game
// can animate each step. runShift() runs it straight through for scoring.

import { BoundForm, findSubmitButton } from './form.js';
import { findTable } from './dfunctions.js';
import { valuesEqual } from './values.js';

/** Deep copy a database so a shift never changes the scenario's own data. */
export function cloneDatabase(database) {
  const tables = {};
  for (const [name, table] of Object.entries(database.tables)) {
    tables[name] = {
      fields: table.fields.map((field) => ({ ...field })),
      rows: table.rows.map((row) => ({ ...row })),
    };
  }
  return { tables };
}

/** How the temp fills in a control: by choosing (lists and ticks) or by typing. */
function entryMode(control) {
  if (control.controlType === 'CheckBox' || control.controlType === 'OptionGroup') return 'choose';
  if (control.controlType === 'ComboBox' && control.rowSource) return 'choose';
  return 'type';
}

/** The steps for filling in one field. Each step has already happened when it is yielded. */
function* enterField(form, entry) {
  const control = form.controlForField(entry.field);
  if (!control) {
    yield { kind: 'noControl', field: entry.field };
    return;
  }
  const blocked = form.whyCannotEdit(control);
  if (blocked) {
    yield { kind: 'blocked', field: entry.field, control: control.name, message: blocked };
    return;
  }

  if (entryMode(control) === 'choose' && entry.choice !== undefined) {
    if (entry.choice === null) {
      yield { kind: 'leftBlank', field: entry.field, control: control.name };
      return;
    }
    const result = form.choose(control.name, entry.choice);
    yield {
      kind: 'choose', field: entry.field, control: control.name, value: entry.choice, ok: result.ok, message: result.message ?? null,
    };
    return;
  }

  if (control.controlType === 'CheckBox' || control.controlType === 'OptionGroup') {
    yield { kind: 'leftBlank', field: entry.field, control: control.name };
    return;
  }

  const text = entry.typed ?? '';
  const result = form.typeInto(control.name, text);
  yield {
    kind: 'type', field: entry.field, control: control.name, text, ok: result.ok, message: result.message ?? null,
  };
  if (!result.ok) {
    // Access won't accept it, so the temp deletes what they typed.
    const cleared = form.typeInto(control.name, '');
    yield { kind: 'clear', field: entry.field, control: control.name, ok: cleared.ok, message: cleared.message ?? null };
  }
}

/**
 * Run the shift one step at a time. Yields:
 *   { kind: 'open', form, table }                 once, at the start
 *   { kind: 'customer', item, index }             a new customer arrives
 *   { requestId, ...step }                        each thing the temp does (see enterField and below)
 *   { kind: 'requestDone', requestId }            the request is finished
 * and returns the summary described at runShift().
 */
export function* shiftSteps(design, database, queueItems, { today } = {}) {
  const db = cloneDatabase(database);
  const table = findTable(db, design.recordSource);
  if (!table) throw new Error(`The form's Record Source "${design.recordSource}" isn't a table in this database.`);
  const before = table.rows.map((row) => ({ row, snapshot: { ...row } }));

  const form = new BoundForm(design, db, { today });
  form.open();
  const submitButton = findSubmitButton(design);
  const requests = []; // { id, steps } for the debrief and scoring
  yield { kind: 'open', form, table };

  for (const [index, item] of queueItems.entries()) {
    const requestId = item.id;
    const record = { id: requestId, steps: [] };
    requests.push(record);
    // Note each step for the request, then hand it to whoever is watching.
    const step = (details) => {
      record.steps.push(details);
      return { requestId, ...details };
    };
    form.writerTag = requestId;
    yield { kind: 'customer', item, index };

    for (const entry of item.entries ?? []) {
      for (const details of enterField(form, entry)) yield step(details);
    }

    if (item.event === 'walkOff') {
      const result = form.close();
      yield step({ kind: 'walkOff', saved: result.saved });
      form.open();
      yield step({ kind: 'reopen' });
    } else if (!submitButton) {
      yield step({ kind: 'noSubmitButton' });
    } else {
      const result = form.clickButton(submitButton.name);
      yield step({
        kind: 'submit',
        button: submitButton.name,
        status: result.status,
        events: result.events,
        error: result.error ?? null,
      });
    }

    if (form.isDirty) {
      form.undo();
      yield step({ kind: 'tempUndo' });
    }
    yield { kind: 'requestDone', requestId };
  }
  form.close();

  const existing = new Set(before.map((entry) => entry.row));
  const changedExisting = before
    .filter(({ row, snapshot }) => Object.keys(snapshot).some((key) => !valuesEqual(row[key], snapshot[key])))
    .map(({ row, snapshot }) => ({ before: snapshot, after: { ...row }, writer: form.rowWriters.get(row) ?? null }));

  return {
    requests,
    rows: table.rows.map((row) => ({ values: { ...row }, writer: form.rowWriters.get(row) ?? null, existing: existing.has(row) })),
    savedBy: [...new Set(form.saveLog.map((entry) => entry.tag))],
    changedExisting,
    formProblems: form.problems,
    database: db,
  };
}

/**
 * Run a whole shift straight through.
 * @returns {{
 *   requests: Array<{ id, steps }>,
 *   rows: Array<{ values, writer, existing }>,  every row in the table afterwards
 *   savedBy: string[],                          ids of requests that saved at any point
 *   changedExisting: Array<{ before, after, writer }>,  records that were there before and got changed
 *   formProblems: string[],
 *   database                                    the database after the shift
 * }}
 */
export function runShift(design, database, queueItems, options = {}) {
  const steps = shiftSteps(design, database, queueItems, options);
  for (;;) {
    const { value, done } = steps.next();
    if (done) return value;
  }
}
