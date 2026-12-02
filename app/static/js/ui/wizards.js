// Simplified Combo Box and Option Group wizards. They follow the same steps and
// wording as Access's wizards (SPEC.md 4.2), with the less-used steps left out.

import { h, replaceChildren } from './dom.js';
import { panelDialog, messageBox } from './dialogs.js';

/**
 * Run a wizard. `steps` is a list of { title, render(state) -> element, check(state) -> message|null }.
 * Resolves with the final state, or null if cancelled.
 */
function runWizard(dialogTitle, steps, state) {
  return panelDialog(dialogTitle, (close) => {
    let index = 0;
    const body = h('div', { class: 'wizard-body' });
    const back = h('button', { class: 'button', type: 'button', onclick: () => go(-1) }, '< Back');
    const next = h('button', { class: 'button', type: 'button', onclick: () => go(1) }, 'Next >');
    const finish = h('button', { class: 'button primary', type: 'button', onclick: () => finishWizard() }, 'Finish');
    const cancel = h('button', { class: 'button', type: 'button', onclick: () => close(null) }, 'Cancel');

    async function go(direction) {
      if (direction > 0) {
        const problem = steps[index].check?.(state);
        if (problem) {
          await messageBox(problem, { type: 'Warning!' });
          return;
        }
      }
      index += direction;
      draw();
    }

    async function finishWizard() {
      for (const step of steps.slice(index)) {
        const problem = step.check?.(state);
        if (problem) {
          await messageBox(problem, { type: 'Warning!' });
          return;
        }
      }
      close(state);
    }

    function draw() {
      replaceChildren(body,
        h('p', { class: 'wizard-step' }, `Step ${index + 1} of ${steps.length}`),
        h('div', { class: 'wizard-question' }, steps[index].title),
        steps[index].render(state, draw));
      back.disabled = index === 0;
      next.disabled = index === steps.length - 1;
      body.querySelector('input, select')?.focus();
    }

    draw();
    return h('div', { class: 'wizard' }, body, h('div', { class: 'dialog-buttons' }, cancel, back, next, finish));
  }, { className: 'wizard-dialog' });
}

function radio(name, value, label, state, key, { disabled = false, note = '' } = {}) {
  const id = `${name}-${value}`;
  return h('div', { class: 'wizard-choice' },
    h('input', {
      type: 'radio', id, name, value, checked: state[key] === value, disabled,
      onchange: () => { state[key] = value; },
    }),
    h('label', { attrs: { for: id } }, label, note ? h('span', { class: 'note' }, ` ${note}`) : null));
}

function fieldSelect(id, fields, state, key, label) {
  return h('div', { class: 'wizard-field' },
    h('label', { attrs: { for: id } }, label),
    h('select', { id, onchange: (event) => { state[key] = event.target.value; } },
      fields.map((name) => h('option', { value: name, selected: state[key] === name }, name))));
}

/**
 * The Combo Box Wizard. Resolves with Combo Box settings
 * { rowSource, boundField, displayField, limitToList, controlSource, caption } or null.
 * ctx = { tables (engine database tables), recordSource, recordSourceFields }
 */
export async function comboBoxWizard(ctx) {
  const tableNames = Object.keys(ctx.tables).filter((name) => name !== ctx.recordSource);
  const state = {
    source: 'table',
    table: tableNames[0],
    selected: [],
    hideKey: true,
    store: 'field',
    field: ctx.recordSourceFields[0],
    caption: '',
  };
  const fieldsOf = (name) => ctx.tables[name].fields.map((f) => f.name);
  const keyOf = (name) => ctx.tables[name].fields.find((f) => f.primaryKey || f.dataType === 'AutoNumber')?.name ?? fieldsOf(name)[0];

  const steps = [
    {
      title: 'This wizard creates a combo box, which displays a list of values you can choose from. How do you want your combo box to get its values?',
      render: () => h('div', {},
        radio('cbw-source', 'table', 'I want the combo box to get the values from another table or query.', state, 'source'),
        radio('cbw-source', 'list', 'I will type in the values that I want.', state, 'source', { disabled: true, note: '(not used in this game)' })),
    },
    {
      title: 'Which table or query should provide the values for your combo box?',
      render: () => h('div', { class: 'wizard-list', attrs: { role: 'radiogroup', 'aria-label': 'Tables' } },
        tableNames.map((name) => radio('cbw-table', name, `Table: ${name}`, state, 'table'))),
      check: () => {
        state.selected = state.selected.filter((f) => fieldsOf(state.table).includes(f));
        return null;
      },
    },
    {
      title: 'Which fields contain the values you want included in your combo box? The fields you select become columns in your combo box.',
      render: () => h('fieldset', { class: 'wizard-list' },
        h('legend', {}, `Fields in ${state.table}`),
        fieldsOf(state.table).map((name) => {
          const id = `cbw-field-${name}`;
          return h('div', { class: 'wizard-choice' },
            h('input', {
              type: 'checkbox', id, checked: state.selected.includes(name),
              onchange: (event) => {
                state.selected = fieldsOf(state.table).filter((f) => (f === name ? event.target.checked : state.selected.includes(f)));
              },
            }),
            h('label', { attrs: { for: id } }, name));
        })),
      check: () => {
        if (state.selected.length === 0) return 'Select at least one field for your combo box.';
        // Suggest storing the value in the field with the same name as the stored column, as Access does.
        const match = ctx.recordSourceFields.find((f) => f.toLowerCase() === keyOf(state.table).toLowerCase());
        if (match) state.field = match;
        return null;
      },
    },
    {
      title: 'How wide would you like the columns in your combo box?',
      render: (_, redraw) => {
        const key = keyOf(state.table);
        const hasKey = state.selected.includes(key);
        const visible = hasKey && state.hideKey && state.selected.length > 1 ? state.selected.filter((f) => f !== key) : state.selected;
        const preview = ctx.tables[state.table].rows.slice(0, 5).map((row) => visible.map((f) => row[f]).join('   '));
        return h('div', {},
          hasKey ? h('div', { class: 'wizard-choice' },
            h('input', {
              type: 'checkbox', id: 'cbw-hide', checked: state.hideKey,
              onchange: (event) => { state.hideKey = event.target.checked; redraw(); },
            }),
            h('label', { attrs: { for: 'cbw-hide' } }, 'Hide key column (recommended)')) : null,
          h('div', { class: 'wizard-preview', attrs: { 'aria-label': 'Preview of the list' } },
            preview.map((line) => h('div', {}, line))));
      },
    },
    {
      title: 'Microsoft Access can store the selected value from your combo box in your database, or remember the value so you can use it later to perform a task. When you select a value in your combo box, what do you want Microsoft Access to do?',
      render: () => h('div', {},
        radio('cbw-store', 'remember', 'Remember the value for later use.', state, 'store'),
        radio('cbw-store', 'field', 'Store that value in this field:', state, 'store'),
        fieldSelect('cbw-field-list', ctx.recordSourceFields, state, 'field', 'Field')),
    },
    {
      title: 'What label would you like for your combo box?',
      render: () => h('div', { class: 'wizard-field' },
        h('label', { attrs: { for: 'cbw-caption' } }, 'Label'),
        h('input', { id: 'cbw-caption', value: state.caption, oninput: (event) => { state.caption = event.target.value; } })),
    },
  ];

  const result = await runWizard('Combo Box Wizard', steps, state);
  if (!result) return null;
  const key = keyOf(result.table);
  const bound = result.selected.includes(key) ? key : result.selected[0];
  const hidden = result.selected.includes(key) && result.hideKey && result.selected.length > 1;
  return {
    rowSource: result.table,
    boundField: bound,
    displayField: hidden ? result.selected.find((f) => f !== key) : result.selected[0],
    limitToList: hidden,
    controlSource: result.store === 'field' ? result.field : '',
    caption: result.caption.trim(),
  };
}

/**
 * The SubForm Wizard. Resolves with { sourceObject, linkMasterFields, linkChildFields, name } or null.
 * ctx = { tables (engine database tables), recordSource, recordSourceFields }
 */
export async function subformWizard(ctx) {
  const tableNames = Object.keys(ctx.tables).filter((name) => name !== ctx.recordSource);
  const state = { source: 'tables', table: tableNames[0], link: 'own', master: '', child: '', name: '' };
  const fieldsOf = (name) => ctx.tables[name].fields.map((f) => f.name);

  const linkSelect = (id, label, fields, key) => h('div', { class: 'wizard-field' },
    h('label', { attrs: { for: id } }, label),
    h('select', { id, onchange: (event) => { state[key] = event.target.value; } },
      h('option', { value: '', selected: state[key] === '' }, '(none)'),
      fields.map((name) => h('option', { value: name, selected: state[key] === name }, name))));

  const steps = [
    {
      title: 'You can use an existing form to create your subform or subreport, or create your own using tables and/or queries. What data would you like to use for your subform or subreport?',
      render: () => h('div', {},
        radio('sfw-source', 'tables', 'Use existing Tables and Queries', state, 'source'),
        radio('sfw-source', 'form', 'Use an existing form', state, 'source', { disabled: true, note: '(not used in this game)' })),
    },
    {
      title: 'Which tables or queries do you want the subform to show?',
      render: () => h('div', { class: 'wizard-list', attrs: { role: 'radiogroup', 'aria-label': 'Tables' } },
        tableNames.map((name) => radio('sfw-table', name, `Table: ${name}`, state, 'table'))),
      check: () => {
        if (!state.name) state.name = `${state.table} subform`;
        return null;
      },
    },
    {
      title: 'Would you like to define which fields link your main form to this subform yourself, or choose from a list?',
      render: () => h('div', {},
        radio('sfw-link', 'list', 'Choose from a list.', state, 'link', { disabled: true, note: '(not used in this game: you link it yourself)' }),
        radio('sfw-link', 'own', 'Define my own.', state, 'link'),
        linkSelect('sfw-master', 'Form/report fields', ctx.recordSourceFields, 'master'),
        linkSelect('sfw-child', 'Subform/subreport fields', fieldsOf(state.table), 'child'),
        h('p', { class: 'note' }, 'You can also set these later, as Link Master Fields and Link Child Fields in the Property Sheet.')),
    },
    {
      title: 'What name would you like for your subform or subreport?',
      render: () => h('div', { class: 'wizard-field' },
        h('label', { attrs: { for: 'sfw-name' } }, 'Name'),
        h('input', { id: 'sfw-name', value: state.name || `${state.table} subform`, oninput: (event) => { state.name = event.target.value; } })),
    },
  ];

  const result = await runWizard('SubForm Wizard', steps, state);
  if (!result) return null;
  return {
    sourceObject: result.table,
    linkMasterFields: result.master,
    linkChildFields: result.child,
    name: (result.name || `${result.table} subform`).trim(),
  };
}

/**
 * The Option Group Wizard. Resolves with { options: [{label, value}], controlSource, caption } or null.
 * ctx = { recordSourceFields }
 */
export async function optionGroupWizard(ctx) {
  const state = { labels: ['', '', '', '', '', ''], values: ['1', '2', '3', '4', '5', '6'], store: 'field', field: ctx.recordSourceFields[0], caption: '' };
  const used = () => state.labels.map((label, i) => ({ label: label.trim(), value: state.values[i] })).filter((o) => o.label !== '');

  const steps = [
    {
      title: 'An option group contains a set of option buttons, check boxes or toggle buttons. You can choose only one option. What label do you want for each option?',
      render: () => h('div', { class: 'wizard-table' },
        state.labels.map((label, i) => h('div', { class: 'wizard-field' },
          h('label', { attrs: { for: `ogw-label-${i}` } }, `Label ${i + 1}`),
          h('input', { id: `ogw-label-${i}`, value: label, oninput: (event) => { state.labels[i] = event.target.value; } })))),
      check: () => (used().length < 2 ? 'Type a label for at least two options.' : null),
    },
    {
      title: 'Clicking an option in an option group sets the value of the option group to the value of the selected option. What value do you want to assign to each option?',
      render: () => h('div', { class: 'wizard-table' },
        state.labels.map((label, i) => (label.trim() === '' ? null : h('div', { class: 'wizard-field' },
          h('label', { attrs: { for: `ogw-value-${i}` } }, label),
          h('input', { id: `ogw-value-${i}`, value: state.values[i], inputMode: 'numeric', oninput: (event) => { state.values[i] = event.target.value; } }))))),
      check: () => {
        const values = used().map((o) => o.value.trim());
        if (values.some((v) => !/^\d+$/.test(v))) return 'Each option needs a whole number value.';
        if (new Set(values).size !== values.length) return 'Each option needs a different value.';
        return null;
      },
    },
    {
      title: 'Clicking an option in an option group sets the value of the option group to the value of the selected option. What do you want to do with the value of a selected option?',
      render: () => h('div', {},
        radio('ogw-store', 'remember', 'Save the value for later use.', state, 'store'),
        radio('ogw-store', 'field', 'Store the value in this field:', state, 'store'),
        fieldSelect('ogw-field-list', ctx.recordSourceFields, state, 'field', 'Field')),
    },
    {
      title: 'What caption do you want for the option group?',
      render: () => h('div', { class: 'wizard-field' },
        h('label', { attrs: { for: 'ogw-caption' } }, 'Caption'),
        h('input', { id: 'ogw-caption', value: state.caption, oninput: (event) => { state.caption = event.target.value; } })),
    },
  ];

  const result = await runWizard('Option Group Wizard', steps, state);
  if (!result) return null;
  return {
    options: used().map((o) => ({ label: o.label, value: Number(o.value) })),
    controlSource: result.store === 'field' ? result.field : '',
    caption: result.caption.trim(),
  };
}
