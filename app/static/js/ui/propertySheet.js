// The Property Sheet: Format, Data, Event, Other and All tabs, like Access.
//
// Only the properties the level needs can be changed (level.editableProperties).
// Everything else is shown greyed out so the sheet looks real. Validation Rule,
// Validation Text and Input Mask are always greyed out: in this game (and the
// exam) validation only happens in the submit macro (SPEC.md 3.4).

import { h, replaceChildren, toCm, fromCm } from './dom.js';
import { CONTROL_TYPE_LABELS } from '../engine/index.js';
import { hasActions } from './macroModel.js';

export const TABS = ['Format', 'Data', 'Event', 'Other', 'All'];

const DATA = ['TextBox', 'ComboBox', 'OptionGroup', 'CheckBox'];
const ALL = [...DATA, 'CommandButton', 'Label', 'Subform'];
const FOCUSABLE = [...DATA, 'CommandButton', 'Subform'];

// kind: text | name | cm | int | yesno | field | table | event | fixed (always greyed)
const P = (key, label, tab, appliesTo, kind, extra = {}) => ({ key, label, tab, appliesTo, kind, ...extra });

function columnCount(control) {
  if (!control.rowSource) return '1';
  return control.boundField && control.displayField && control.boundField !== control.displayField ? '2' : '1';
}

function columnWidths(control) {
  if (!control.rowSource) return '';
  return columnCount(control) === '2' ? '0cm;2.54cm' : '2.54cm';
}

const CONTROL_PROPERTIES = [
  P('name', 'Name', 'Other', ALL, 'name'),
  P('caption', 'Caption', 'Format', ['Label', 'CommandButton'], 'text'),
  P('visible', 'Visible', 'Format', ALL, 'fixed', { display: () => 'Yes' }),
  P('format', 'Format', 'Format', ['TextBox', 'ComboBox'], 'fixed', { display: () => '' }),
  P('columnCount', 'Column Count', 'Format', ['ComboBox'], 'fixed', { display: columnCount }),
  P('columnWidths', 'Column Widths', 'Format', ['ComboBox'], 'fixed', { display: columnWidths }),
  P('width', 'Width', 'Format', ALL, 'cm'),
  P('height', 'Height', 'Format', ALL, 'cm'),
  P('top', 'Top', 'Format', ALL, 'cm'),
  P('left', 'Left', 'Format', ALL, 'cm'),
  P('sourceObject', 'Source Object', 'Data', ['Subform'], 'table'),
  P('linkMasterFields', 'Link Master Fields', 'Data', ['Subform'], 'text'),
  P('linkChildFields', 'Link Child Fields', 'Data', ['Subform'], 'text'),
  P('controlSource', 'Control Source', 'Data', DATA, 'field'),
  P('rowSourceType', 'Row Source Type', 'Data', ['ComboBox'], 'fixed', { display: (c) => (c.rowSource ? 'Table/Query' : '') }),
  P('rowSource', 'Row Source', 'Data', ['ComboBox'], 'table'),
  P('boundColumn', 'Bound Column', 'Data', ['ComboBox'], 'fixed', { display: () => '1' }),
  P('limitToList', 'Limit To List', 'Data', ['ComboBox'], 'yesno', { fallback: false }),
  P('inputMask', 'Input Mask', 'Data', ['TextBox', 'ComboBox'], 'fixed', { display: () => '' }),
  P('defaultValue', 'Default Value', 'Data', DATA, 'text'),
  P('validationRule', 'Validation Rule', 'Data', DATA, 'fixed', { display: () => '' }),
  P('validationText', 'Validation Text', 'Data', DATA, 'fixed', { display: () => '' }),
  P('enabled', 'Enabled', 'Data', FOCUSABLE, 'yesno', { fallback: true }),
  P('locked', 'Locked', 'Data', DATA, 'yesno', { fallback: false }),
  P('onClick', 'On Click', 'Event', [...FOCUSABLE, 'Label'], 'event'),
  P('onGotFocus', 'On Got Focus', 'Event', FOCUSABLE, 'fixed', { display: () => '' }),
  P('afterUpdate', 'After Update', 'Event', DATA, 'fixed', { display: () => '' }),
  P('tabStop', 'Tab Stop', 'Other', FOCUSABLE, 'yesno', { fallback: true }),
  P('tabIndex', 'Tab Index', 'Other', FOCUSABLE, 'int'),
  P('statusBarText', 'Status Bar Text', 'Other', DATA, 'fixed', { display: () => '' }),
  P('controlTipText', 'ControlTip Text', 'Other', ALL, 'fixed', { display: () => '' }),
];

const FORM_PROPERTIES = [
  P('caption', 'Caption', 'Format', ['Form'], 'text'),
  P('defaultView', 'Default View', 'Format', ['Form'], 'fixed', { display: () => 'Single Form' }),
  P('recordSource', 'Record Source', 'Data', ['Form'], 'fixed', { display: (form) => form.recordSource }),
  P('dataEntry', 'Data Entry', 'Data', ['Form'], 'yesno', { fallback: false }),
  P('allowAdditions', 'Allow Additions', 'Data', ['Form'], 'fixed', { display: () => 'Yes' }),
  P('allowDeletions', 'Allow Deletions', 'Data', ['Form'], 'fixed', { display: () => 'Yes' }),
  P('allowEdits', 'Allow Edits', 'Data', ['Form'], 'fixed', { display: () => 'Yes' }),
  P('onLoad', 'On Load', 'Event', ['Form'], 'fixed', { display: () => '' }),
];

let activeTab = 'All';

function displayValue(prop, target) {
  if (prop.display) return prop.display(target);
  const value = target[prop.key];
  switch (prop.kind) {
    case 'cm': return toCm(value ?? 0);
    case 'yesno': return (value ?? prop.fallback) ? 'Yes' : 'No';
    case 'event': return hasActions(value) ? '[Embedded Macro]' : '';
    case 'int': return value === undefined ? '' : String(value);
    default: return value ?? '';
  }
}

/**
 * Draw the Property Sheet into `container`.
 * ctx = {
 *   design, selectedName (null = the form), multipleNames (two or more selected controls, or null), level, readOnly (the form is locked), tables (engine database tables), recordSourceFields,
 *   select(name), change(key, value) -> error message or null (async allowed), openBuilder(control)
 * }
 */
export function renderPropertySheet(container, ctx) {
  if (ctx.multipleNames) {
    renderMultipleSelection(container, ctx);
    return;
  }
  const control = ctx.selectedName ? ctx.design.controls.find((c) => c.name === ctx.selectedName) : null;
  const target = control ?? ctx.design;
  const type = control ? control.controlType : 'Form';
  // A locked form (full marks on the level) shows every property greyed out.
  const editable = new Set(ctx.readOnly ? [] : ctx.level.editableProperties ?? []);
  const properties = (control ? CONTROL_PROPERTIES : FORM_PROPERTIES).filter((prop) => prop.appliesTo.includes(type));
  const shown = properties.filter((prop) => activeTab === 'All' || prop.tab === activeTab);

  const chooser = h('select', {
    class: 'ps-chooser',
    attrs: { 'aria-label': 'Choose the control to show properties for' },
    onchange: (event) => ctx.select(event.target.value || null),
  },
  h('option', { value: '', selected: !control }, 'Form'),
  ctx.design.controls.map((c) => h('option', { value: c.name, selected: c === control }, c.name)));

  const tabs = h('div', { class: 'ps-tabs', attrs: { role: 'tablist', 'aria-label': 'Property Sheet tabs' } },
    TABS.map((tab) => h('button', {
      class: ['ps-tab', tab === activeTab && 'active'],
      attrs: { role: 'tab', 'aria-selected': tab === activeTab ? 'true' : 'false', type: 'button' },
      onclick: () => { activeTab = tab; renderPropertySheet(container, ctx); },
    }, tab)));

  const rows = shown.map((prop) => propertyRow(prop, target, control, ctx, editable));

  replaceChildren(container,
    h('div', { class: 'pane-title' }, 'Property Sheet'),
    h('div', { class: 'ps-selection' }, 'Selection type: ', h('strong', {}, control ? CONTROL_TYPE_LABELS[type] : 'Form')),
    chooser,
    tabs,
    h('table', { class: 'ps-grid', attrs: { role: 'tabpanel', 'aria-label': `${activeTab} properties` } },
      h('tbody', {}, rows)));
}

/** Several controls are selected: Access shows "Multiple selection" in the Property Sheet. */
function renderMultipleSelection(container, ctx) {
  const chooser = h('select', {
    class: 'ps-chooser',
    attrs: { 'aria-label': 'Choose the control to show properties for' },
    onchange: (event) => ctx.select(event.target.value || null),
  },
  h('option', { value: '', selected: false }, 'Form'),
  h('option', { value: '__multiple', selected: true, disabled: true }, 'Multiple selection'),
  ctx.design.controls.map((c) => h('option', { value: c.name }, c.name)));

  replaceChildren(container,
    h('div', { class: 'pane-title' }, 'Property Sheet'),
    h('div', { class: 'ps-selection' }, 'Selection type: ', h('strong', {}, 'Multiple selection')),
    chooser,
    h('p', { class: 'ps-multiple-note' }, `${ctx.multipleNames.length} controls are selected: ${ctx.multipleNames.join(', ')}. `
      + 'Drag them or use the arrow keys to move them together, or Shift + arrow keys to resize them. '
      + 'Select one control to see or change its properties.'));
}

function propertyRow(prop, target, control, ctx, editable) {
  const canEdit = prop.kind !== 'fixed' && editable.has(prop.key);
  const id = `prop-${prop.key}`;
  const value = displayValue(prop, target);
  let input;

  const commit = async (raw) => {
    const error = await ctx.change(prop.key, raw);
    if (error) renderPropertySheet(document.querySelector('.property-sheet'), ctx);
  };

  if (prop.kind === 'event') {
    const box = h('input', { id, value, readOnly: true, disabled: !control || control.controlType !== 'CommandButton', attrs: { 'aria-label': prop.label } });
    const builder = h('button', {
      class: 'ps-builder',
      type: 'button',
      disabled: !control || control.controlType !== 'CommandButton',
      attrs: { 'aria-label': `Open the builder for ${prop.label}`, title: 'Build' },
      onclick: () => ctx.openBuilder(control),
    }, '…');
    input = h('div', { class: 'ps-event' }, box, builder);
  } else if (!canEdit) {
    const why = ctx.readOnly ? 'the form is locked' : 'not used in this level';
    input = h('input', { id, value, disabled: true, attrs: { 'aria-label': `${prop.label} (${why})` } });
  } else if (prop.kind === 'yesno') {
    input = h('select', { id, onchange: (event) => commit(event.target.value === 'Yes') },
      ['Yes', 'No'].map((option) => h('option', { selected: option === value }, option)));
  } else {
    const listId = `${id}-list`;
    let options = [];
    if (prop.kind === 'field') options = ctx.recordSourceFields;
    if (prop.kind === 'table') options = Object.keys(ctx.tables);
    input = h('input', {
      id,
      value,
      attrs: { list: options.length ? listId : null, autocomplete: 'off', spellcheck: 'false' },
      onchange: (event) => commit(prop.kind === 'cm' ? fromCm(event.target.value) : event.target.value),
      onkeydown: (event) => {
        if (event.key !== 'Enter') return;
        // Stop the same Enter press from also clicking OK on any message this change shows.
        event.preventDefault();
        event.target.blur();
      },
    });
    if (options.length) input = h('span', { class: 'ps-with-list' }, input, h('datalist', { id: listId }, options.map((o) => h('option', { value: o }))));
    // Level 5: the … button next to Control Source opens the Expression Builder.
    if (prop.key === 'controlSource' && ctx.openExpressionBuilder && control?.controlType === 'TextBox') {
      input = h('div', { class: 'ps-event' }, input, h('button', {
        type: 'button',
        class: 'ps-builder',
        attrs: { 'aria-label': 'Open the Expression Builder for Control Source', title: 'Build' },
        onclick: () => ctx.openExpressionBuilder(control),
      }, '…'));
    }
  }

  return h('tr', { class: [!canEdit && prop.kind !== 'event' && 'greyed'] },
    h('th', { scope: 'row' }, h('label', { attrs: { for: id } }, prop.label)),
    h('td', {}, input));
}
