// Showing an embedded macro the way the Macro Builder lays it out.
// Level 1's macro is provided and read-only. The editable Macro Builder
// arrives with Levels 2 and 3 (milestone 5).

import { h } from './dom.js';
import { panelDialog } from './dialogs.js';

function argument(name, value) {
  return h('div', { class: 'mb-arg' }, h('span', { class: 'mb-arg-name' }, `${name}`), h('span', { class: 'mb-arg-value' }, value ?? ''));
}

function actionBlock(action) {
  switch (action.type) {
    case 'MessageBox':
      return h('div', { class: 'mb-action' }, h('div', { class: 'mb-action-name' }, 'MessageBox'),
        argument('Message', action.message), argument('Beep', 'Yes'),
        argument('Type', action.messageType ?? 'None'), argument('Title', action.title ?? ''));
    case 'GoToControl':
      return h('div', { class: 'mb-action' }, h('div', { class: 'mb-action-name' }, 'GoToControl'),
        argument('Control Name', action.controlName));
    case 'SaveRecord':
      return h('div', { class: 'mb-action' }, h('div', { class: 'mb-action-name' }, 'SaveRecord'));
    case 'GoToRecord':
      return h('div', { class: 'mb-action' }, h('div', { class: 'mb-action-name' }, 'GoToRecord'),
        argument('Object Type', ''), argument('Object Name', ''), argument('Record', action.record ?? 'Next'), argument('Offset', ''));
    case 'If':
      return ifBlock(action);
    default:
      return h('div', { class: 'mb-action' }, action.type);
  }
}

function ifBlock(action) {
  const parts = [];
  (action.branches ?? []).forEach((branch, index) => {
    parts.push(h('div', { class: 'mb-if-line' },
      h('span', { class: 'mb-keyword' }, index === 0 ? 'If' : 'Else If'), ' ',
      h('code', {}, branch.condition || '(no condition)'), ' ',
      h('span', { class: 'mb-keyword' }, 'Then')));
    parts.push(h('div', { class: 'mb-indent' }, (branch.actions ?? []).map(actionBlock)));
  });
  if (action.elseActions) {
    if ((action.branches ?? []).length > 0) parts.push(h('div', { class: 'mb-if-line' }, h('span', { class: 'mb-keyword' }, 'Else')));
    parts.push(h('div', { class: (action.branches ?? []).length > 0 ? 'mb-indent' : '' }, action.elseActions.map(actionBlock)));
  }
  if ((action.branches ?? []).length > 0) parts.push(h('div', { class: 'mb-if-line' }, h('span', { class: 'mb-keyword' }, 'End If')));
  return h('div', { class: 'mb-if' }, parts);
}

/** The macro as Macro Builder blocks. */
export function renderMacro(macro) {
  const actions = macro?.actions ?? [];
  if (actions.length === 0) return h('p', { class: 'mb-empty' }, 'This macro has no actions yet.');
  return h('div', { class: 'mb-macro' }, actions.map(actionBlock));
}

/** Open the Macro Builder for a button's On Click macro (read-only in this level). */
export function openMacroBuilder(formName, control, { note } = {}) {
  return panelDialog(`${formName} : ${control.name} : On Click`, (close) => h('div', { class: 'macro-builder' },
    note ? h('p', { class: 'mb-note' }, note) : null,
    h('div', { class: 'mb-canvas' }, renderMacro(control.onClick)),
    h('div', { class: 'dialog-buttons' }, h('button', { class: 'button primary', type: 'button', onclick: () => close() }, 'Close'))),
  { className: 'macro-dialog' });
}
