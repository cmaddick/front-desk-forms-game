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

function enterField(form, entry, steps) {
  const control = form.controlForField(entry.field);
  if (!control) {
    steps.push({ kind: 'noControl', field: entry.field });
    return;
  }
  const blocked = form.whyCannotEdit(control);
  if (blocked) {
    steps.push({ kind: 'blocked', field: entry.field, control: control.name, message: blocked });
    return;
  }

  if (entryMode(control) === 'choose' && entry.choice !== undefined) {
    if (entry.choice === null) {
      steps.push({ kind: 'leftBlank', field: entry.field, control: control.name });
      return;
    }
    const result = form.choose(control.name, entry.choice);
    steps.push({ kind: 'choose', field: entry.field, control: control.name, value: entry.choice, ok: result.ok, message: result.message ?? null });
    return;
  }

  if (control.controlType === 'CheckBox' || control.controlType === 'OptionGroup') {
    steps.push({ kind: 'leftBlank', field: entry.field, control: control.name });
    return;
  }

  const text = entry.typed ?? '';
  const result = form.typeInto(control.name, text);
  steps.push({ kind: 'type', field: entry.field, control: control.name, text, ok: result.ok, message: result.message ?? null });
  if (!result.ok) {
    // Access won't accept it, so the temp deletes what they typed.
    const cleared = form.typeInto(control.name, '');
    steps.push({ kind: 'clear', field: entry.field, control: control.name, ok: cleared.ok, message: cleared.message ?? null });
  }
}

/**
 * Run a whole shift.
 * @param design      the student's form design
 * @param database    the scenario database (not changed; a copy is used)
 * @param queueItems  resolved customer requests (see queue.js)
 * @param options     { today }
 * @returns {{
 *   requests: Array<{ id, steps }>,
 *   rows: Array<{ values, writer, existing }>,  every row in the table afterwards
 *   savedBy: string[],                          ids of requests that saved at any point
 *   changedExisting: Array<{ before, after }>,  records that were there before and got changed
 *   formProblems: string[],
 *   database                                    the database after the shift
 * }}
 */
export function runShift(design, database, queueItems, { today } = {}) {
  const db = cloneDatabase(database);
  const table = findTable(db, design.recordSource);
  if (!table) throw new Error(`The form's Record Source "${design.recordSource}" isn't a table in this database.`);
  const before = table.rows.map((row) => ({ row, snapshot: { ...row } }));

  const form = new BoundForm(design, db, { today });
  form.open();
  const submitButton = findSubmitButton(design);
  const requests = [];

  for (const item of queueItems) {
    form.writerTag = item.id;
    const steps = [];
    for (const entry of item.entries ?? []) enterField(form, entry, steps);

    if (item.event === 'walkOff') {
      const result = form.close();
      steps.push({ kind: 'walkOff', saved: result.saved });
      form.open();
    } else if (!submitButton) {
      steps.push({ kind: 'noSubmitButton' });
    } else {
      const result = form.clickButton(submitButton.name);
      steps.push({
        kind: 'submit',
        button: submitButton.name,
        status: result.status,
        events: result.events,
        error: result.error ?? null,
      });
    }

    if (form.isDirty) {
      form.undo();
      steps.push({ kind: 'tempUndo' });
    }
    requests.push({ id: item.id, steps });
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
