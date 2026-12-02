// Dialogs: Access-style message boxes and the frame for wizards and builders.
// They use the browser's <dialog> element, which handles focus and Esc.

import { h } from './dom.js';

const ICONS = {
  Critical: { symbol: '✕', label: 'Error' },
  'Warning!': { symbol: '!', label: 'Warning' },
  'Warning?': { symbol: '?', label: 'Question' },
  Information: { symbol: 'i', label: 'Information' },
};

function openDialog(dialog) {
  document.body.append(dialog);
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(dialog.returnValue);
    }, { once: true });
  });
}

/**
 * A message box, like Access's MessageBox action.
 * options: { title, type ('None'|'Critical'|'Warning!'|'Warning?'|'Information'), autoCloseMs }
 * Resolves when OK is clicked (or after autoCloseMs, when the temp clicks OK).
 */
export function messageBox(message, { title = 'Microsoft Access', type = 'None', autoCloseMs = null } = {}) {
  const icon = ICONS[type];
  const ok = h('button', { class: 'button primary', attrs: { value: 'ok' } }, 'OK');
  const dialog = h('dialog', { class: 'msgbox', attrs: { 'aria-label': title } },
    h('form', { method: 'dialog' },
      h('div', { class: 'msgbox-title' }, title),
      h('div', { class: 'msgbox-body' },
        icon ? h('span', { class: `msgbox-icon msgbox-icon-${icon.label.toLowerCase()}`, attrs: { role: 'img', 'aria-label': icon.label } }, icon.symbol) : null,
        h('p', { class: 'msgbox-text' }, message)),
      h('div', { class: 'msgbox-buttons' }, ok)));
  const closed = openDialog(dialog);
  ok.focus();
  if (autoCloseMs !== null) {
    setTimeout(() => {
      if (dialog.open) {
        ok.classList.add('pressed');
        dialog.close('ok');
      }
    }, autoCloseMs);
  }
  return closed;
}

/** Ask a yes/no question. Resolves true for Yes. */
export async function confirmBox(message, { title = 'Microsoft Access', yes = 'Yes', no = 'No' } = {}) {
  const dialog = h('dialog', { class: 'msgbox', attrs: { 'aria-label': title } },
    h('form', { method: 'dialog' },
      h('div', { class: 'msgbox-title' }, title),
      h('div', { class: 'msgbox-body' },
        h('span', { class: 'msgbox-icon msgbox-icon-question', attrs: { role: 'img', 'aria-label': 'Question' } }, '?'),
        h('p', { class: 'msgbox-text' }, message)),
      h('div', { class: 'msgbox-buttons' },
        h('button', { class: 'button primary', attrs: { value: 'yes' } }, yes),
        h('button', { class: 'button', attrs: { value: 'no' } }, no))));
  return (await openDialog(dialog)) === 'yes';
}

/**
 * A larger panel dialog (wizards, the Macro Builder). `build(close)` returns the body.
 * Resolves with whatever is passed to close(value), or null if cancelled with Esc.
 */
export function panelDialog(title, build, { className = '' } = {}) {
  const dialog = h('dialog', { class: ['panel-dialog', className], attrs: { 'aria-label': title } });
  let result = null;
  const close = (value = null) => {
    result = value;
    dialog.close();
  };
  dialog.append(h('div', { class: 'panel-title' }, title), build(close));
  const closed = openDialog(dialog).then(() => result);
  const first = dialog.querySelector('input, select, button:not([disabled])');
  first?.focus();
  return closed;
}
