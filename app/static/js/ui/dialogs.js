// Dialogs: Access-style message boxes and the frame for wizards and builders.
// They use the browser's <dialog> element, which handles focus and Esc.
//
// Each dialog finishes as soon as a button is clicked, rather than waiting for
// the browser's "close" event, which a background tab may hold back.

import { h } from './dom.js';

const ICONS = {
  Critical: { symbol: '✕', label: 'Error' },
  'Warning!': { symbol: '!', label: 'Warning' },
  'Warning?': { symbol: '?', label: 'Question' },
  Information: { symbol: 'i', label: 'Information' },
};

/**
 * Show a dialog. Returns { done (a promise of the result), finish(value) }.
 * Esc finishes with `escValue`.
 */
function openDialog(dialog, escValue = null) {
  document.body.append(dialog);
  dialog.showModal();
  let finish;
  const done = new Promise((resolve) => {
    finish = (value) => {
      if (!dialog.isConnected) return;
      if (dialog.open) dialog.close();
      dialog.remove();
      resolve(value);
    };
  });
  dialog.addEventListener('cancel', (event) => {
    if (event.defaultPrevented) return; // someone else (such as the Macro Builder) is handling Esc
    event.preventDefault();
    finish(escValue);
  });
  dialog.addEventListener('close', () => finish(escValue));
  return { done, finish };
}

function button(label, onClick, primary = false) {
  return h('button', { type: 'button', class: ['button', primary && 'primary'], onclick: onClick }, label);
}

/**
 * A message box, like Access's MessageBox action.
 * options: { title, type ('None'|'Critical'|'Warning!'|'Warning?'|'Information'), autoCloseMs }
 * Resolves when OK is clicked (or after autoCloseMs, when the temp clicks OK).
 */
export function messageBox(message, { title = 'Microsoft Access', type = 'None', autoCloseMs = null } = {}) {
  const icon = ICONS[type];
  let finish;
  const ok = button('OK', () => finish('ok'), true);
  const dialog = h('dialog', { class: 'msgbox', attrs: { 'aria-label': title } },
    h('div', { class: 'msgbox-title' }, title),
    h('div', { class: 'msgbox-body' },
      icon ? h('span', { class: `msgbox-icon msgbox-icon-${icon.label.toLowerCase()}`, attrs: { role: 'img', 'aria-label': icon.label } }, icon.symbol) : null,
      h('p', { class: 'msgbox-text' }, message)),
    h('div', { class: 'msgbox-buttons' }, ok));
  const opened = openDialog(dialog, 'ok');
  finish = opened.finish;
  ok.focus();
  if (autoCloseMs !== null) {
    setTimeout(() => {
      ok.classList.add('pressed');
      finish('ok');
    }, autoCloseMs);
  }
  return opened.done;
}

/** Ask a yes/no question. Resolves true for Yes. */
export async function confirmBox(message, { title = 'Microsoft Access', yes = 'Yes', no = 'No' } = {}) {
  let finish;
  const yesButton = button(yes, () => finish('yes'), true);
  const dialog = h('dialog', { class: 'msgbox', attrs: { 'aria-label': title } },
    h('div', { class: 'msgbox-title' }, title),
    h('div', { class: 'msgbox-body' },
      h('span', { class: 'msgbox-icon msgbox-icon-question', attrs: { role: 'img', 'aria-label': 'Question' } }, '?'),
      h('p', { class: 'msgbox-text' }, message)),
    h('div', { class: 'msgbox-buttons' }, yesButton, button(no, () => finish('no'))));
  const opened = openDialog(dialog, 'no');
  finish = opened.finish;
  yesButton.focus();
  return (await opened.done) === 'yes';
}

/**
 * A larger panel dialog (wizards, builders). `build(close)` returns the body.
 * Resolves with whatever is passed to close(value), or null if cancelled with Esc.
 */
export function panelDialog(title, build, { className = '' } = {}) {
  const dialog = h('dialog', { class: ['panel-dialog', className], attrs: { 'aria-label': title } });
  let opened = null;
  const close = (value = null) => opened?.finish(value);
  dialog.append(h('div', { class: 'panel-title' }, title), build(close));
  opened = openDialog(dialog, null);
  const first = dialog.querySelector('input, select, button:not([disabled])');
  first?.focus();
  return opened.done;
}
