// A simulated Access bound form in Form View.
//
// It holds the current record, applies Default Value, Enabled and Locked,
// converts typed text to each field's data type, and saves records into the
// form's Record Source table, as Access does. It also behaves like Access in
// the ways the game teaches:
//   - Data Entry = No opens the form on the first existing record, so typing
//     changes that record.
//   - Moving to another record (GoToRecord) saves a changed record first.
//   - Closing the form part-way through saves the record (the bound-form
//     limitation), even though no macro ran.
//
// A form design is plain data (see docs/engine.md).

import { convertTyped, convertValue, todayDate, valuesEqual } from './values.js';
import { linkedRows } from './subform.js';
import {
  parseExpression, evaluate, ExpressionError, unknownControlError, toText,
} from './expressions.js';
import { findTable, findField, getFieldValue } from './dfunctions.js';
import { runMacro, MacroError } from './macro.js';

export const CONTROL_TYPES = [
  'TextBox', 'ComboBox', 'OptionGroup', 'CheckBox', 'CommandButton', 'Label', 'Subform',
];

// Friendly names, matching what Access shows.
export const CONTROL_TYPE_LABELS = {
  TextBox: 'Text Box',
  ComboBox: 'Combo Box',
  OptionGroup: 'Option Group',
  CheckBox: 'Check Box',
  CommandButton: 'Command Button',
  Label: 'Label',
  Subform: 'Subform/Subreport',
};

const DATA_CONTROLS = new Set(['TextBox', 'ComboBox', 'OptionGroup', 'CheckBox']);

const sameName = (a, b) => String(a ?? '').toLowerCase() === String(b ?? '').toLowerCase();

export function isDataControl(control) {
  return DATA_CONTROLS.has(control.controlType);
}

/** A calculated control's Control Source starts with =. */
export function isCalculated(control) {
  return typeof control.controlSource === 'string' && control.controlSource.trim().startsWith('=');
}

export function findControl(design, name) {
  return (design.controls ?? []).find((control) => sameName(control.name, name)) ?? null;
}

/** The data control bound to a field (found by Control Source, not by Name). */
export function findControlForField(design, fieldName) {
  return (design.controls ?? []).find(
    (control) => isDataControl(control) && !isCalculated(control) && sameName(control.controlSource, fieldName),
  ) ?? null;
}

/**
 * The button the temp clicks to submit: the Command Button with an On Click
 * macro. If there is more than one, prefer cmdSubmit, then a Submit or Save caption.
 */
export function findSubmitButton(design) {
  const buttons = (design.controls ?? []).filter((control) => control.controlType === 'CommandButton');
  const withMacro = buttons.filter((button) => button.onClick);
  const candidates = withMacro.length > 0 ? withMacro : buttons;
  return candidates.find((button) => sameName(button.name, 'cmdSubmit'))
    ?? candidates.find((button) => /submit|save|add/i.test(button.caption ?? ''))
    ?? candidates[0]
    ?? null;
}

export class BoundForm {
  /**
   * @param design    the form design (Record Source, Data Entry, controls)
   * @param database  { tables: { name: { fields, rows } } }; saved records go into it
   * @param options   { today } the date Date() returns
   */
  constructor(design, database, options = {}) {
    this.design = design;
    this.database = database;
    this.today = options.today ?? todayDate();
    this.table = findTable(database, design.recordSource);
    if (!this.table) {
      throw new Error(`The form's Record Source "${design.recordSource}" isn't a table in this database.`);
    }
    this.controls = design.controls ?? [];
    this.record = null; // { row: the saved row or null for a new record, values: { field: value } }
    this.dirty = false;
    this.isOpen = false;
    this.focus = null;
    this.unbound = new Map(); // values of unbound controls, by lower-case name
    this.writerTag = null; // set by the shift: which customer request is being entered
    this.rowWriters = new Map(); // row -> writerTag of the request that last saved it
    this.saveLog = []; // { tag, row, kind: 'insert' | 'update' }
    this.problems = []; // things that went wrong outside a macro, such as a bad Default Value
  }

  // ------------------------------------------------------------ opening and records

  open() {
    this.isOpen = true;
    this.dirty = false;
    if (this.design.dataEntry || this.table.rows.length === 0) this.startNewRecord();
    else this.loadRow(this.table.rows[0]);
  }

  /** Close the form. A changed record is saved first, even part-way through. */
  close() {
    const result = this.dirty ? this.saveRecord() : { saved: false };
    this.isOpen = false;
    this.record = null;
    return result;
  }

  get isDirty() {
    return this.dirty;
  }

  get isNewRecord() {
    return this.record !== null && this.record.row === null;
  }

  loadRow(row) {
    this.record = { row, values: { ...row } };
    this.dirty = false;
  }

  startNewRecord() {
    this.record = { row: null, values: this.defaultValues() };
    this.dirty = false;
  }

  /** The values a new record starts with: field defaults, then each control's Default Value. */
  defaultValues() {
    const values = {};
    for (const field of this.table.fields) {
      let value = null;
      if (field.defaultValue !== undefined && field.dataType !== 'AutoNumber') {
        const converted = convertValue(field.defaultValue, field, { today: this.today });
        if (converted.ok) value = converted.value;
      }
      values[field.name] = value;
    }
    for (const control of this.controls) {
      const text = control.defaultValue;
      if (!isDataControl(control) || isCalculated(control) || !text || String(text).trim() === '') continue;
      const field = this.fieldOf(control);
      if (!field) continue;
      try {
        const env = { today: this.today, database: this.database, lookup: (name) => { throw unknownControlError(name); } };
        const result = evaluate(parseExpression(text, { leadingEquals: 'optional' }), env);
        const converted = convertValue(result, field, { today: this.today });
        if (converted.ok) values[field.name] = converted.value;
        else this.problems.push(`The Default Value of ${control.name} doesn't suit the field: ${converted.message}`);
      } catch (error) {
        if (!(error instanceof ExpressionError)) throw error;
        this.problems.push(`The Default Value of ${control.name} has a problem: ${error.message}`);
      }
    }
    return values;
  }

  /** The records you can move between: all of them, or with Data Entry = Yes only the ones added here. */
  navigableRows() {
    if (!this.design.dataEntry) return this.table.rows;
    return this.saveLog.filter((entry) => entry.kind === 'insert').map((entry) => entry.row)
      .filter((row) => this.table.rows.includes(row));
  }

  /** Save the current record if it has changed. */
  saveRecord() {
    if (!this.dirty) return { saved: false };
    let row = this.record.row;
    let kind = 'update';
    if (row === null) {
      row = {};
      for (const field of this.table.fields) {
        row[field.name] = field.dataType === 'AutoNumber'
          ? this.nextAutoNumber(field.name)
          : this.record.values[field.name] ?? null;
      }
      this.table.rows.push(row);
      kind = 'insert';
    } else {
      for (const field of this.table.fields) {
        if (field.dataType !== 'AutoNumber') row[field.name] = this.record.values[field.name] ?? null;
      }
    }
    this.rowWriters.set(row, this.writerTag);
    this.saveLog.push({ tag: this.writerTag, row, kind });
    this.loadRow(row);
    return { saved: true, row };
  }

  nextAutoNumber(fieldName) {
    const used = this.table.rows.map((row) => Number(row[fieldName]) || 0);
    return (used.length === 0 ? 0 : Math.max(...used)) + 1;
  }

  /** Throw away changes to the current record (pressing Esc in Access). */
  undo() {
    if (!this.dirty) return;
    if (this.record.row === null) this.startNewRecord();
    else this.loadRow(this.record.row);
  }

  /** GoToRecord: New, Next, Previous, First or Last. A changed record is saved first. */
  goToRecord(which) {
    const saved = this.dirty ? this.saveRecord().saved : false;
    if (which === 'New') {
      this.startNewRecord();
      return { ok: true, saved };
    }
    const rows = this.navigableRows();
    const current = this.record.row === null ? rows.length : rows.indexOf(this.record.row);
    const target = {
      First: 0,
      Last: rows.length - 1,
      Next: current + 1,
      Previous: current - 1,
    }[which];
    if (target === undefined || target < 0 || target >= rows.length) {
      return { ok: false, saved, message: "You can't go to the specified record." };
    }
    this.loadRow(rows[target]);
    return { ok: true, saved };
  }

  /** Move to the record whose field has this value (how the temp finds a customer). Returns true if found. */
  findRecord(fieldName, value) {
    if (this.dirty) this.saveRecord();
    const row = this.navigableRows().find((r) => valuesEqual(getFieldValue(r, fieldName), value));
    if (!row) return false;
    this.loadRow(row);
    return true;
  }

  /**
   * The records a Subform/Subreport control shows for the current main record,
   * using its Source Object (a table) and Link Master Fields / Link Child Fields.
   * Returns { rows, fields } or { error } with a friendly message.
   */
  subformRows(control) {
    const source = findTable(this.database, String(control.sourceObject ?? '').replace(/^Table\./i, ''));
    if (!source) {
      return { error: control.sourceObject ? `The subform's Source Object \`${control.sourceObject}\` isn't a table in this database.` : 'The subform has no Source Object, so it shows nothing.' };
    }
    try {
      const rows = linkedRows(this.record?.values ?? {}, source.rows, control);
      return { rows, fields: source.fields.map((f) => f.name), table: source.name };
    } catch (error) {
      if (error instanceof ExpressionError) return { error: error.message };
      throw error;
    }
  }

  // ------------------------------------------------------------ controls

  findControl(name) {
    return this.controls.find((control) => sameName(control.name, name)) ?? null;
  }

  controlForField(fieldName) {
    return findControlForField(this.design, fieldName);
  }

  requireControl(name) {
    const control = this.findControl(name);
    if (!control) throw unknownControlError(name);
    return control;
  }

  /** The table field a control is bound to, or null for unbound and calculated controls. */
  fieldOf(control) {
    if (!control.controlSource || isCalculated(control)) return null;
    return findField(this.table, control.controlSource);
  }

  isBound(control) {
    return Boolean(control.controlSource) && !isCalculated(control);
  }

  /** The items in a Combo Box's list: { value (stored), display (shown) }. */
  listItems(control) {
    const source = findTable(this.database, control.rowSource);
    if (!source) return [];
    const valueField = control.boundField ?? source.fields[0]?.name;
    const displayField = control.displayField ?? valueField;
    return source.rows.map((row) => ({
      value: getFieldValue(row, valueField) ?? null,
      display: getFieldValue(row, displayField) ?? null,
    }));
  }

  /** The value a control holds now. Used by expressions such as [Hours]. */
  getControlValue(name, depth = 0) {
    const control = this.requireControl(name);
    if (!isDataControl(control)) {
      throw new ExpressionError(
        `\`${control.name}\` is a ${CONTROL_TYPE_LABELS[control.controlType]}, so it doesn't hold a value.`,
        { kind: 'notADataControl' },
      );
    }
    if (isCalculated(control)) {
      if (depth > 10) {
        throw new ExpressionError(`The Control Source of \`${control.name}\` refers to itself.`, { kind: 'circular' });
      }
      const env = { ...this.expressionEnv(), lookup: (other) => this.getControlValue(other, depth + 1) };
      return evaluate(parseExpression(control.controlSource, { leadingEquals: 'required' }), env);
    }
    if (this.isBound(control)) {
      const field = this.fieldOf(control);
      if (!field) {
        throw new ExpressionError(
          `The control \`${control.name}\` has the Control Source \`${control.controlSource}\`, which isn't a field in ${this.table.name}.`,
          { kind: 'unknownField' },
        );
      }
      return this.record?.values[field.name] ?? null;
    }
    return this.unbound.get(control.name.toLowerCase()) ?? null;
  }

  /** The environment expressions on this form use: control values, today, the database. */
  expressionEnv() {
    return {
      today: this.today,
      database: this.database,
      lookup: (name) => this.getControlValue(name),
    };
  }

  /** Why a person can't change this control, or null if they can. */
  whyCannotEdit(control) {
    const label = CONTROL_TYPE_LABELS[control.controlType];
    if (!isDataControl(control)) return `You can't enter a value in a ${label}.`;
    if (control.enabled === false) return `${control.name} can't be used because its Enabled property is set to No.`;
    if (control.locked === true) return `${control.name} is locked, so its value can't be changed.`;
    if (isCalculated(control)) return `Control can't be edited; it's bound to the expression '${control.controlSource.trim().slice(1)}'.`;
    if (this.isBound(control)) {
      const field = this.fieldOf(control);
      if (!field) return `The Control Source \`${control.controlSource}\` isn't a field in ${this.table.name}.`;
      if (field.dataType === 'AutoNumber') return `Control can't be edited; it's bound to AutoNumber field '${field.name}'.`;
    }
    return null;
  }

  setValue(control, value) {
    if (this.isBound(control)) {
      const field = this.fieldOf(control);
      const converted = convertValue(value, field, { today: this.today });
      if (!converted.ok) return { ok: false, message: converted.message };
      this.record.values[field.name] = converted.value;
      this.dirty = true;
      return { ok: true, value: converted.value };
    }
    this.unbound.set(control.name.toLowerCase(), value);
    return { ok: true, value };
  }

  /**
   * Type text into a Text Box or Combo Box, as a person would.
   * Returns { ok: true, value } or { ok: false, message } with Access's message.
   * A failed entry changes nothing.
   */
  typeInto(name, text) {
    const control = this.requireControl(name);
    const blocked = this.whyCannotEdit(control);
    if (blocked) return { ok: false, message: blocked };
    const label = CONTROL_TYPE_LABELS[control.controlType];
    if (control.controlType === 'CheckBox' || control.controlType === 'OptionGroup') {
      return { ok: false, message: `You can't type into an ${label}; you click it.` };
    }
    const typed = text === null || text === undefined ? '' : String(text);

    // A Combo Box with a list only takes items from the list (Limit To List).
    if (control.controlType === 'ComboBox' && control.rowSource && control.limitToList !== false && typed.trim() !== '') {
      const match = this.listItems(control).find((item) => sameName(toText(item.display), typed.trim()));
      if (!match) return { ok: false, message: "The text you entered isn't an item in the list." };
      return this.setValue(control, match.value);
    }

    if (this.isBound(control)) {
      const converted = convertTyped(typed, this.fieldOf(control), { today: this.today });
      if (!converted.ok) return { ok: false, message: converted.message };
      return this.setValue(control, converted.value);
    }
    return this.setValue(control, typed.trim() === '' ? null : typed.trim());
  }

  /**
   * Pick a value with the mouse: an item in a Combo Box list, an option in an
   * Option Group, or ticking (true) or clearing (false) a Check Box.
   */
  choose(name, value) {
    const control = this.requireControl(name);
    const blocked = this.whyCannotEdit(control);
    if (blocked) return { ok: false, message: blocked };
    switch (control.controlType) {
      case 'ComboBox': {
        if (!control.rowSource) return { ok: false, message: 'The list is empty because the Combo Box has no Row Source.' };
        if (value === null) return this.setValue(control, null);
        const item = this.listItems(control).find((entry) => entry.value === value);
        if (!item) return { ok: false, message: "That isn't an item in the list." };
        return this.setValue(control, item.value);
      }
      case 'OptionGroup': {
        const options = control.options ?? [];
        if (options.length === 0) return { ok: false, message: 'The Option Group has no options to choose from.' };
        const option = options.find((entry) => entry.value === value);
        if (!option) return { ok: false, message: "None of the options in the Option Group matches." };
        return this.setValue(control, option.value);
      }
      case 'CheckBox':
        if (typeof value !== 'boolean') return { ok: false, message: 'A Check Box can only be ticked or cleared.' };
        return this.setValue(control, value);
      default:
        return this.typeInto(name, value === null ? '' : String(value));
    }
  }

  /** Move the focus to a control (the GoToControl action). */
  goToControl(name) {
    const control = this.findControl(name);
    if (!control) {
      throw new MacroError(`Access can't find the control \`${name}\`. Check the name in the Property Sheet.`);
    }
    if (!isDataControl(control) && control.controlType !== 'CommandButton') {
      throw new MacroError(`Access can't move the focus to \`${control.name}\` because it's a ${CONTROL_TYPE_LABELS[control.controlType]}.`);
    }
    if (control.enabled === false) {
      throw new MacroError(`Access can't move the focus to \`${control.name}\` because its Enabled property is set to No.`);
    }
    this.focus = control.name;
  }

  /** Click a Command Button: runs its On Click macro. */
  clickButton(name) {
    const control = this.requireControl(name);
    if (control.controlType !== 'CommandButton') {
      return { status: 'error', error: `${control.name} isn't a Command Button.`, events: [] };
    }
    if (control.enabled === false) {
      return { status: 'error', error: `${control.name} can't be clicked because its Enabled property is set to No.`, events: [] };
    }
    if (!control.onClick) return { status: 'noMacro', events: [] };
    return runMacro(control.onClick, this);
  }
}
