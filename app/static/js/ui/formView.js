// Form View: the form as the user sees it, driven by the engine's BoundForm.
// Used for the student's own preview (interactive) and for the shift (the temp
// drives it, so the inputs are read-only to the student).

import { h, replaceChildren } from './dom.js';
import { sectionHeight, SECTIONS } from './designModel.js';
import { formatDate, isDate, ExpressionError } from '../engine/index.js';
import { messageBox } from './dialogs.js';

/** How a value looks in a Text Box. */
export function displayValue(value) {
  if (value === null || value === undefined) return '';
  if (isDate(value)) return formatDate(value);
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return String(value);
}

// Errors Access shows as #Name? (a name it can't find); anything else is #Error.
const NAME_ERRORS = new Set(['unknownControl', 'unknownField', 'unknownDomain', 'unknownFunction']);

function safeValue(form, name) {
  try {
    return { value: form.getControlValue(name) };
  } catch (error) {
    if (error instanceof ExpressionError) {
      return { error: NAME_ERRORS.has(error.kind) ? '#Name?' : '#Error', message: error.message };
    }
    throw error;
  }
}

/** Draw a subform's records as a datasheet (or say why it can't). */
function drawSubform(holder, form, control) {
  const result = form.subformRows(control);
  if (result.error) {
    replaceChildren(holder, h('p', { class: 'fv-subform-error' }, result.error));
    return;
  }
  replaceChildren(holder,
    h('div', { class: 'fv-subform-caption' }, `${control.name}: ${result.rows.length} record${result.rows.length === 1 ? '' : 's'}`),
    h('div', { class: 'fv-subform-scroll' }, h('table', { class: 'datasheet' },
      h('thead', {}, h('tr', {}, result.fields.map((f) => h('th', { scope: 'col' }, f)))),
      h('tbody', {}, result.rows.map((row) => h('tr', {}, result.fields.map((f) => h('td', {}, displayValue(row[f])))))))));
}

/**
 * Draw a form in Form View.
 * options: { interactive (the student can use it), onMessages(events) }
 * Returns { element, refresh(), controlElement(name), inputFor(name), highlight(name) }.
 */
export function renderFormView(design, form, { interactive = false } = {}) {
  const elements = new Map(); // control name (lower case) -> { box, input, control }
  const sections = SECTIONS.map((section) => {
    const body = h('div', {
      class: ['fv-section', `fv-${section.replace(' ', '-').toLowerCase()}`],
      style: { height: `${sectionHeight(design, section)}px` },
    });
    for (const control of design.controls.filter((c) => c.section === section)) {
      const built = buildControl(control, design, form, interactive);
      elements.set(control.name.toLowerCase(), { ...built, control });
      body.append(built.box);
    }
    return body;
  });

  const status = h('span', { class: 'fv-record', attrs: { 'aria-live': 'polite' } });
  const go = (which) => {
    const result = form.goToRecord(which);
    if (!result.ok) messageBox(result.message, { type: 'Information' });
    refresh();
  };
  // Record navigation, as at the bottom of an Access form (not on Data Entry forms).
  const navigation = interactive && !design.dataEntry
    ? h('span', { class: 'fv-nav', attrs: { role: 'group', 'aria-label': 'Record navigation' } },
      [['First', '|◀'], ['Previous', '◀'], ['Next', '▶'], ['Last', '▶|']].map(([which, symbol]) => h('button', {
        type: 'button', class: 'fv-nav-button', attrs: { 'aria-label': `${which} record`, title: `${which} record` }, onclick: () => go(which),
      }, symbol)))
    : null;
  const element = h('div', { class: 'form-view', attrs: { role: 'form', 'aria-label': design.caption ?? design.name } },
    h('div', { class: 'fv-caption' }, design.caption ?? design.name),
    h('div', { class: 'fv-body' }, sections),
    h('div', { class: 'fv-status' }, status, navigation));
  // During the shift the temp drives the form, so the student can't change it.
  if (!interactive) element.inert = true;

  function refresh() {
    for (const { control, input, box } of elements.values()) {
      if (control.controlType === 'Subform') drawSubform(box, form, control);
      if (!input) continue;
      const { value, error, message } = safeValue(form, control.name);
      input.title = message ?? '';
      if (control.controlType === 'CheckBox') input.checked = value === true;
      else if (control.controlType === 'OptionGroup') {
        for (const radio of input.querySelectorAll('input')) radio.checked = value !== null && radio.dataset.value === String(value);
      } else if (input.tagName === 'SELECT') {
        const index = (input.items ?? []).findIndex((item) => item.value === value);
        input.selectedIndex = index + 1;
      } else input.value = error ?? displayValue(value);
    }
    const rows = form.table.rows.length;
    status.textContent = form.isNewRecord ? `Record: New (${rows} in ${form.table.name})` : `Record: ${form.table.rows.indexOf(form.record?.row) + 1} of ${rows}`;
  }

  async function pressButton(name) {
    const result = form.clickButton(name);
    for (const event of result.events) {
      if (event.kind === 'message') await messageBox(event.message, { type: event.messageType });
    }
    if (result.status === 'error') await messageBox(result.error, { type: 'Critical' });
    refresh();
    if (form.focus) elements.get(form.focus.toLowerCase())?.input?.focus?.();
  }

  if (interactive) {
    for (const { control, input, box } of elements.values()) {
      if (control.controlType === 'CommandButton') box.addEventListener('click', () => pressButton(control.name));
      if (!input) continue;
      const report = async (result) => {
        if (!result.ok) await messageBox(result.message, { type: 'Critical' });
        refresh();
      };
      if (control.controlType === 'CheckBox') input.addEventListener('change', () => report(form.choose(control.name, input.checked)));
      else if (control.controlType === 'OptionGroup') {
        input.addEventListener('change', (event) => {
          const option = (control.options ?? []).find((o) => String(o.value) === event.target.dataset.value);
          report(form.choose(control.name, option?.value ?? null));
        });
      } else if (input.tagName === 'SELECT') {
        input.addEventListener('change', () => report(form.choose(control.name, input.items[input.selectedIndex - 1]?.value ?? null)));
      } else input.addEventListener('change', () => report(form.typeInto(control.name, input.value)));
    }
  }

  refresh();
  return {
    element,
    refresh,
    inputFor: (name) => elements.get(String(name).toLowerCase())?.input ?? null,
    controlElement: (name) => elements.get(String(name).toLowerCase())?.box ?? null,
    highlight(name, className = 'fv-active') {
      for (const { box } of elements.values()) box.classList.remove(className);
      if (name) elements.get(String(name).toLowerCase())?.box.classList.add(className);
    },
  };
}

function attachedCaption(design, control) {
  const label = design.controls.find((c) => c.controlType === 'Label' && c.attachedTo === control.name);
  return (label?.caption ?? control.name).replace(/:$/, '');
}

function buildControl(control, design, form, interactive) {
  const style = { left: `${control.left ?? 0}px`, top: `${control.top ?? 0}px`, width: `${control.width ?? 100}px`, height: `${control.height ?? 24}px` };
  const disabled = control.enabled === false;
  const readOnly = !interactive || control.locked === true;
  // Lists, ticks and options can't be read-only in HTML, so a Locked one is disabled.
  // During the shift the whole form is inert instead, so nothing looks greyed out.
  const blocked = disabled || (interactive && control.locked === true);
  const label = attachedCaption(design, control);
  const common = { class: 'fv-input', disabled, attrs: { 'aria-label': label, tabindex: control.tabStop === false ? '-1' : null } };
  let input = null;
  let box;

  switch (control.controlType) {
    case 'Label':
      box = h('div', { class: 'fv-control fv-label', style }, control.caption ?? '');
      break;
    case 'TextBox':
      input = h('input', { ...common, type: 'text', readOnly, spellcheck: false });
      box = h('div', { class: 'fv-control fv-textbox', style }, input);
      break;
    case 'ComboBox': {
      const items = control.rowSource ? form.listItems(control) : null;
      if (items) {
        input = h('select', { ...common, disabled: blocked }, h('option', { value: '' }, ''),
          items.map((item, i) => h('option', { value: String(i) }, displayValue(item.display))));
        input.items = items;
      } else {
        input = h('input', { ...common, type: 'text', readOnly });
      }
      box = h('div', { class: 'fv-control fv-combobox', style }, input);
      break;
    }
    case 'CheckBox':
      input = h('input', { ...common, type: 'checkbox', disabled: blocked });
      box = h('div', { class: 'fv-control fv-checkbox', style }, input);
      break;
    case 'OptionGroup': {
      const name = `og-${control.name}`;
      input = h('div', { class: 'fv-options', attrs: { role: 'radiogroup', 'aria-label': label } },
        (control.options ?? []).map((option, i) => {
          const id = `${name}-${i}`;
          return h('div', { class: 'fv-option' },
            h('input', { type: 'radio', id, name, disabled: blocked, dataset: { value: String(option.value) } }),
            h('label', { attrs: { for: id } }, option.label));
        }));
      box = h('div', { class: 'fv-control fv-optiongroup', style }, input);
      break;
    }
    case 'CommandButton':
      box = h('button', { class: 'fv-control fv-button', type: 'button', disabled, style }, control.caption ?? control.name);
      break;
    default:
      box = h('div', { class: 'fv-control fv-subform', style, attrs: { role: 'region', 'aria-label': `Subform ${control.name}` } });
  }
  return { box, input };
}

/** Clear and redraw a Form View into a container. */
export function mountFormView(container, design, form, options) {
  const view = renderFormView(design, form, options);
  replaceChildren(container, view.element);
  return view;
}
