// The Macro Builder (SPEC.md 4.2): build an embedded macro with If, Else If
// and Else blocks and the actions MessageBox, GoToControl, SaveRecord and
// GoToRecord. Opened from a Command Button's On Click property.
//
// As in Access, a condition with a syntax error is flagged when you type it,
// but a misspelt control name is only found when the macro runs (Level 3
// teaches exactly that).

import { h, replaceChildren } from './dom.js';
import { panelDialog, confirmBox } from './dialogs.js';
import {
  toEditable, fromEditable, getList, addAction, removeAction, moveAction,
  addElseIf, removeBranch, addElse, removeElse, NEW_ACTION_TYPES,
} from './macroModel.js';
import { checkExpression, MESSAGE_TYPES } from '../engine/index.js';

const RECORD_OPTIONS = ['Previous', 'Next', 'First', 'Last', 'New'];
const ACTION_LABELS = { If: 'If', MessageBox: 'MessageBox', GoToControl: 'GoToControl', SaveRecord: 'SaveRecord', GoToRecord: 'GoToRecord' };

const pathKey = (path) => path.join('.');

/**
 * Open the Macro Builder. Resolves with the saved macro, or null if nothing was saved.
 * options: { formName, control, messageOptions: [{ id, text }] }
 */
export function openMacroBuilder({ formName, control, messageOptions = [] }) {
  const macro = toEditable(control.onClick ?? { actions: [] });
  const original = JSON.stringify(fromEditable(macro));
  let saved = null;
  let pendingFocus = null; // focus key to put the cursor on after redrawing
  let selectedIf = null; // key of the selected If block (see showSelection)

  return panelDialog(`${formName} : ${control.name} : On Click`, (close) => {
    const canvas = h('div', { class: 'mb-canvas mb-editable' });
    const changed = () => JSON.stringify(fromEditable(macro)) !== original;

    async function closeBuilder() {
      if (changed() && await confirmBox(`Do you want to save the changes to the macro for ${control.name}?`)) {
        saved = fromEditable(macro);
      }
      close(saved);
    }

    function save() {
      saved = fromEditable(macro);
      close(saved);
    }

    // Esc asks about unsaved changes, as Close does. (Capture, so this runs
    // before the dialog's own Esc handling, which then leaves it alone.)
    queueMicrotask(() => {
      canvas.closest('dialog')?.addEventListener('cancel', (event) => {
        event.preventDefault();
        closeBuilder();
      }, { capture: true });
    });

    function redraw() {
      const active = document.activeElement?.dataset?.focusKey;
      replaceChildren(canvas, actionList([], macro.actions));
      const key = pendingFocus ?? active;
      pendingFocus = null;
      if (key) canvas.querySelector(`[data-focus-key="${CSS.escape(key)}"]`)?.focus();
      showSelection();
    }

    // The selected If block: the innermost one the student last clicked in
    // or moved the cursor into. Only that block shows Add Else and Add Else If,
    // as in Access. The links are hidden with opacity, not removed, so they
    // stay in the Tab order: tabbing onto one selects its block and shows it.
    function selectFrom(event) {
      selectedIf = event.target.closest('.mb-if')?.dataset.ifKey ?? null;
      showSelection();
    }

    function showSelection() {
      canvas.querySelectorAll('.mb-if').forEach((block) => {
        block.classList.toggle('mb-selected', block.dataset.ifKey === selectedIf);
      });
    }

    canvas.addEventListener('focusin', selectFrom);
    canvas.addEventListener('pointerdown', selectFrom);

    // ------------------------------------------------------------ blocks

    function actionList(path, actions) {
      const adder = h('select', {
        class: 'mb-add',
        dataset: { focusKey: `${pathKey(path)}:add` },
        attrs: { 'aria-label': 'Add New Action' },
        onchange: (event) => {
          const type = event.target.value;
          if (!type) return;
          const index = addAction(macro, path, type);
          pendingFocus = `${pathKey([...path, index])}:first`;
          redraw();
        },
      },
      h('option', { value: '' }, 'Add New Action'),
      NEW_ACTION_TYPES.map((type) => h('option', { value: type }, ACTION_LABELS[type])));
      return h('div', { class: 'mb-list' }, actions.map((action, index) => actionBlock(path, index, action, actions.length)), adder);
    }

    function blockTools(path, index, count, name) {
      const move = (delta) => {
        const target = moveAction(macro, path, index, delta);
        pendingFocus = `${pathKey([...path, target])}:first`;
        redraw();
      };
      return h('span', { class: 'mb-tools' },
        h('button', { type: 'button', class: 'mb-tool', disabled: index === 0, attrs: { 'aria-label': `Move ${name} up`, title: 'Move up' }, onclick: () => move(-1) }, '▲'),
        h('button', { type: 'button', class: 'mb-tool', disabled: index === count - 1, attrs: { 'aria-label': `Move ${name} down`, title: 'Move down' }, onclick: () => move(1) }, '▼'),
        h('button', {
          type: 'button', class: 'mb-tool mb-delete', attrs: { 'aria-label': `Delete ${name}`, title: 'Delete' },
          onclick: () => { removeAction(macro, path, index); pendingFocus = `${pathKey(path)}:add`; redraw(); },
        }, '✕'));
    }

    function actionBlock(path, index, action, count) {
      const here = [...path, index];
      if (action.type === 'If') return ifBlock(path, index, action, count);
      const first = `${pathKey(here)}:first`;
      let args = [];
      switch (action.type) {
        case 'MessageBox':
          args = [
            argRow('Message', h('select', {
              dataset: { focusKey: first },
              onchange: (event) => {
                const option = messageOptions.find((o) => o.id === event.target.value);
                action.messageId = option?.id ?? null;
                action.message = option?.text ?? '';
              },
            },
            h('option', { value: '' }, 'Choose a message…'),
            messageOptions.map((o) => h('option', { value: o.id, selected: o.id === action.messageId }, o.text)))),
            argRow('Beep', h('select', { disabled: true }, h('option', {}, 'Yes'))),
            argRow('Type', h('select', { onchange: (event) => { action.messageType = event.target.value; } },
              MESSAGE_TYPES.map((t) => h('option', { selected: t === (action.messageType ?? 'None') }, t)))),
            argRow('Title', h('input', { value: action.title ?? '', oninput: (event) => { action.title = event.target.value; } })),
          ];
          break;
        case 'GoToControl':
          args = [argRow('Control Name', h('input', {
            value: action.controlName ?? '',
            spellcheck: false,
            autocomplete: 'off',
            dataset: { focusKey: first },
            oninput: (event) => { action.controlName = event.target.value; },
          }))];
          break;
        case 'GoToRecord':
          args = [
            argRow('Object Type', h('select', { disabled: true }, h('option', {}, ''))),
            argRow('Object Name', h('select', { disabled: true }, h('option', {}, ''))),
            argRow('Record', h('select', { dataset: { focusKey: first }, onchange: (event) => { action.record = event.target.value; } },
              RECORD_OPTIONS.map((r) => h('option', { selected: r === (action.record ?? 'Next') }, r)))),
            argRow('Offset', h('input', { disabled: true, value: '' })),
          ];
          break;
        default:
          args = [h('p', { class: 'mb-noargs', dataset: { focusKey: first }, attrs: { tabindex: '-1' } }, 'This action has no arguments.')];
      }
      return h('div', { class: 'mb-action', attrs: { role: 'group', 'aria-label': action.type } },
        h('div', { class: 'mb-action-head' }, h('span', { class: 'mb-action-name' }, action.type), blockTools(path, index, count, action.type)),
        h('div', { class: 'mb-args' }, args));
    }

    function argRow(label, input) {
      const id = `mb-${Math.random().toString(36).slice(2, 9)}`;
      input.id = id;
      return h('div', { class: 'mb-arg' }, h('label', { class: 'mb-arg-name', attrs: { for: id } }, label), input);
    }

    function conditionInput(branch, key, label) {
      const problem = h('p', { class: 'mb-problem', attrs: { 'aria-live': 'polite' } });
      const check = () => {
        const text = String(branch.condition ?? '').trim();
        const result = text === '' ? { ok: true } : checkExpression(text);
        problem.textContent = result.ok ? '' : result.message;
        input.setAttribute('aria-invalid', String(!result.ok));
      };
      const input = h('input', {
        class: 'mb-condition',
        value: branch.condition ?? '',
        spellcheck: false,
        autocomplete: 'off',
        dataset: { focusKey: key },
        attrs: { 'aria-label': label, placeholder: 'Conditional expression, such as IsNull([Hours])' },
        oninput: (event) => { branch.condition = event.target.value; problem.textContent = ''; },
        onchange: check,
      });
      queueMicrotask(check);
      return [input, problem];
    }

    function ifBlock(path, index, action, count) {
      const here = [...path, index];
      const parts = [];
      action.branches.forEach((branch, b) => {
        const keyword = b === 0 ? 'If' : 'Else If';
        const key = b === 0 ? `${pathKey(here)}:first` : `${pathKey(here)}:branch${b}`;
        const [input, problem] = conditionInput(branch, key, `${keyword} condition`);
        parts.push(h('div', { class: 'mb-if-line' },
          h('span', { class: 'mb-keyword' }, keyword), input, h('span', { class: 'mb-keyword' }, 'Then'),
          b === 0
            ? blockTools(path, index, count, 'If block')
            : h('button', {
              type: 'button', class: 'mb-tool mb-delete', attrs: { 'aria-label': `Delete Else If ${b}`, title: 'Delete this Else If' },
              onclick: () => { removeBranch(action, b); pendingFocus = `${pathKey(here)}:first`; redraw(); },
            }, '✕')),
        problem,
        h('div', { class: 'mb-indent' }, actionList([...here, 'branch', b], branch.actions)));
      });
      if (action.elseActions) {
        parts.push(h('div', { class: 'mb-if-line' },
          h('span', { class: 'mb-keyword' }, 'Else'),
          h('button', {
            type: 'button', class: 'mb-tool mb-delete', attrs: { 'aria-label': 'Delete Else', title: 'Delete the Else block' },
            onclick: () => { removeElse(action); pendingFocus = `${pathKey(here)}:first`; redraw(); },
          }, '✕')),
        h('div', { class: 'mb-indent' }, actionList([...here, 'else'], action.elseActions)));
      }
      // As in Access, Add Else comes before Add Else If at the lower right of
      // the block, and both only show while the block is selected (see
      // showSelection). Once there's an Else, only Add Else If is left.
      parts.push(h('div', { class: 'mb-if-links' },
        action.elseActions ? null : h('button', {
          type: 'button', class: 'link-button', dataset: { focusKey: `${pathKey(here)}:addElse` },
          onclick: () => { addElse(action); pendingFocus = `${pathKey([...here, 'else'])}:add`; redraw(); },
        }, 'Add Else'),
        h('button', {
          type: 'button', class: 'link-button', dataset: { focusKey: `${pathKey(here)}:addElseIf` },
          onclick: () => { addElseIf(action); pendingFocus = `${pathKey(here)}:branch${action.branches.length - 1}`; redraw(); },
        }, 'Add Else If')),
      h('div', { class: 'mb-if-line' }, h('span', { class: 'mb-keyword' }, 'End If')));
      return h('div', { class: 'mb-if', dataset: { ifKey: pathKey(here) }, attrs: { role: 'group', 'aria-label': 'If block' } }, parts);
    }

    redraw();
    return h('div', { class: 'macro-builder' },
      h('div', { class: 'mb-toolbar' },
        h('button', { type: 'button', class: 'button primary', onclick: save }, 'Save'),
        h('button', { type: 'button', class: 'button', onclick: closeBuilder }, 'Close'),
        h('span', { class: 'note' }, 'Use Add New Action to add If blocks and actions. Select an If block to see Add Else and Add Else If at its lower right.')),
      canvas);
  }, { className: 'macro-dialog macro-builder-dialog' }).then(() => saved);
}

/** Access's Choose Builder dialog. Resolves true if Macro Builder was chosen. */
export function chooseBuilder() {
  return panelDialog('Choose Builder', (close) => {
    const list = h('div', { class: 'wizard-list', attrs: { role: 'radiogroup', 'aria-label': 'Builders' } },
      [['macro', 'Macro Builder', false], ['expression', 'Expression Builder', true], ['code', 'Code Builder', true]].map(([value, label, disabled]) => h('div', { class: 'wizard-choice' },
        h('input', { type: 'radio', name: 'builder', id: `builder-${value}`, value, checked: value === 'macro', disabled }),
        h('label', { attrs: { for: `builder-${value}` } }, label, disabled ? h('span', { class: 'note' }, ' (not used in this game)') : null))));
    return h('div', {},
      list,
      h('div', { class: 'dialog-buttons' },
        h('button', { type: 'button', class: 'button', onclick: () => close(false) }, 'Cancel'),
        h('button', { type: 'button', class: 'button primary', onclick: () => close(true) }, 'OK')));
  }).then((result) => result === true);
}
