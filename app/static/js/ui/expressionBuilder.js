// A simplified Expression Builder for Level 5 (SPEC.md 4.4): build a D function
// such as =DCount("*","tblSession","MemberID=" & [MemberID]) from parts with
// drop-downs, or (stretch mode) type the whole expression. The preview works
// it out for the first record on the form, so students see what it gives.

import { h, replaceChildren } from './dom.js';
import { panelDialog } from './dialogs.js';
import { displayValue } from './formView.js';
import {
  BoundForm, cloneDatabase, checkExpression, D_FUNCTION_NAMES, ExpressionError, isDataControl,
} from '../engine/index.js';

/** Turn the parts into an expression. The criteria joins the form's value on with &. */
export function buildDFunction({ fn, field, domain, criteriaField, criteriaControl }, fieldType = 'Number') {
  const parts = [`"${field}"`, `"${domain}"`];
  if (criteriaField && criteriaControl) {
    if (fieldType === 'Short Text' || fieldType === 'Long Text') {
      parts.push(`"${criteriaField}='" & [${criteriaControl}] & "'"`);
    } else if (fieldType === 'Date/Time') {
      parts.push(`"${criteriaField}=#" & [${criteriaControl}] & "#"`);
    } else {
      parts.push(`"${criteriaField}=" & [${criteriaControl}]`);
    }
  }
  return `=${fn}(${parts.join(',')})`;
}

/**
 * Open the builder for a control's Control Source.
 * ctx = { design, control, database, today }
 * Resolves with the new Control Source, or null if cancelled.
 */
export function openExpressionBuilder({ design, control, database, today }) {
  const tableNames = Object.keys(database.tables).filter((name) => name !== design.recordSource);
  const formControls = design.controls.filter((c) => isDataControl(c) && c.name !== control.name).map((c) => c.name);
  const existing = String(control.controlSource ?? '').trim();
  const state = {
    stretch: existing !== '' && existing.startsWith('='),
    text: existing.startsWith('=') ? existing : '',
    fn: 'DCount',
    domain: tableNames[0],
    field: '*',
    criteriaField: '',
    criteriaControl: '',
  };

  const fieldsOf = (table) => database.tables[table].fields;
  const fieldType = () => fieldsOf(state.domain).find((f) => f.name === state.criteriaField)?.dataType ?? 'Number';
  const expression = () => (state.stretch ? state.text : buildDFunction(state, fieldType()));

  /** Work the expression out for the first record, on a copy of the form. */
  function preview(text) {
    const check = checkExpression(text, { leadingEquals: 'required' });
    if (!check.ok) return { ok: false, text: check.message };
    const trial = JSON.parse(JSON.stringify(design));
    const target = trial.controls.find((c) => c.name === control.name);
    target.controlSource = text;
    const form = new BoundForm(trial, cloneDatabase(database), { today });
    form.open();
    try {
      const value = form.getControlValue(control.name);
      const key = form.record?.values ?? {};
      const who = key.FirstName ? `${key.FirstName} ${key.Surname ?? ''}`.trim() : 'the first record';
      return { ok: true, text: `For ${who}, this gives: ${value === null ? '(empty)' : displayValue(value)}` };
    } catch (error) {
      if (error instanceof ExpressionError) return { ok: false, text: `#Error: ${error.message}` };
      throw error;
    }
  }

  return panelDialog(`Expression Builder: ${control.name}`, (close) => {
    const body = h('div', { class: 'eb-body' });
    const shown = h('code', { class: 'eb-expression' });
    const result = h('p', { class: 'eb-result', attrs: { role: 'status' } });

    function update() {
      const text = expression();
      shown.textContent = text || '(nothing yet)';
      const p = text ? preview(text) : { ok: true, text: '' };
      result.textContent = p.text;
      result.classList.toggle('bad', !p.ok);
    }

    function select(id, label, options, key, onChange) {
      return h('div', { class: 'wizard-field' },
        h('label', { attrs: { for: id } }, label),
        h('select', {
          id,
          onchange: (event) => { state[key] = event.target.value; onChange?.(); draw(); },
        }, options.map(([value, text]) => h('option', { value, selected: state[key] === value }, text))));
    }

    function draw() {
      if (state.stretch) {
        const area = h('textarea', {
          id: 'eb-text', rows: 3, spellcheck: false, value: state.text,
          oninput: (event) => { state.text = event.target.value; update(); },
        });
        replaceChildren(body,
          h('label', { attrs: { for: 'eb-text' } }, 'Type the whole expression, starting with ='),
          area);
      } else {
        const fields = fieldsOf(state.domain);
        if (state.fn !== 'DCount' && state.field === '*') state.field = fields.find((f) => f.dataType === 'Number' && !f.primaryKey)?.name ?? fields[0].name;
        replaceChildren(body,
          select('eb-fn', 'Function', D_FUNCTION_NAMES.map((n) => [n, n]), 'fn'),
          select('eb-domain', 'Table (domain)', tableNames.map((n) => [n, n]), 'domain', () => { state.field = '*'; state.criteriaField = ''; }),
          select('eb-field', 'Field', [...(state.fn === 'DCount' ? [['*', '* (count every record)']] : []), ...fields.map((f) => [f.name, f.name])], 'field'),
          h('fieldset', { class: 'admin-fieldset' },
            h('legend', {}, 'Criteria: which records?'),
            select('eb-cfield', 'Where the field', [['', '(no criteria: every record)'], ...fields.map((f) => [f.name, f.name])], 'criteriaField'),
            state.criteriaField
              ? select('eb-ccontrol', 'equals the form\'s', [['', 'Choose a control…'], ...formControls.map((n) => [n, `[${n}]`])], 'criteriaControl')
              : null));
      }
      update();
    }

    const modeToggle = h('label', { class: 'admin-check' },
      h('input', {
        type: 'checkbox', checked: state.stretch,
        onchange: (event) => {
          if (event.target.checked && !state.text) state.text = buildDFunction(state, fieldType());
          state.stretch = event.target.checked;
          draw();
        },
      }),
      ' Stretch: type the whole expression myself');

    draw();
    return h('div', {},
      modeToggle,
      body,
      h('div', { class: 'eb-preview' }, h('div', {}, 'Control Source: ', shown), result),
      h('div', { class: 'dialog-buttons' },
        h('button', { type: 'button', class: 'button', onclick: () => close(null) }, 'Cancel'),
        h('button', {
          type: 'button', class: 'button primary',
          onclick: () => {
            const text = expression();
            if (!checkExpression(text, { leadingEquals: 'required' }).ok) return; // the preview already says why
            close(text);
          },
        }, 'OK')));
  }, { className: 'expression-dialog' });
}
