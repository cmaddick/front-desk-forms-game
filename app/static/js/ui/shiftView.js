// The shift (Form View): the temp serves each customer using the student's form.
// The engine's shiftSteps() does the work; this file only shows it happening.

import { h, replaceChildren, wait } from './dom.js';
import { messageBox } from './dialogs.js';
import { renderFormView, displayValue } from './formView.js';
import { shiftSteps } from '../engine/index.js';

export const SPEEDS = {
  normal: { label: 'Normal', char: 45, pause: 550, message: 1500 },
  fast: { label: 'Fast', char: 8, pause: 140, message: 500 },
  instant: { label: 'Instant', char: 0, pause: 0, message: 0 },
};

/**
 * Animate a shift. Resolves with the shift summary (as runShift returns, plus requests).
 * options: { level, design, db, queue, today, app (holds app.speed, which can change mid-shift) }
 */
export async function playShift(root, { level, design, db, queue, today, app }) {
  const speed = () => SPEEDS[app.speed] ?? SPEEDS.normal;

  const counter = h('span', { class: 'shift-counter' });
  const speedButtons = h('div', { class: 'speed', attrs: { role: 'group', 'aria-label': 'Shift speed' } },
    Object.entries(SPEEDS).map(([key, s]) => h('button', {
      type: 'button',
      class: ['button small', app.speed === key && 'active'],
      attrs: { 'aria-pressed': String(app.speed === key) },
      dataset: { speed: key },
      onclick: () => setSpeed(key),
    }, s.label)));
  const skip = h('button', { type: 'button', class: 'button small', onclick: () => setSpeed('instant') }, 'Skip to the results');

  const bubble = h('p', { class: 'bubble-text' });
  const tempLine = h('p', { class: 'temp-line', attrs: { 'aria-live': 'polite' } });
  const log = h('ol', { class: 'shift-log', attrs: { 'aria-label': 'What happened' } });
  const formHolder = h('div', { class: 'shift-form' });
  const sheetHolder = h('div', { class: 'datasheet-holder' });

  replaceChildren(root, h('div', { class: 'shift-screen' },
    h('div', { class: 'shift-toolbar' },
      h('h2', {}, `The shift: ${design.name}`), counter, h('span', { class: 'spacer' }), h('span', {}, 'Speed:'), speedButtons, skip),
    h('div', { class: 'shift-columns' },
      h('section', { class: 'shift-people', attrs: { 'aria-label': 'Customer and temp' } },
        h('div', { class: 'customer' },
          h('div', { class: 'avatar customer-avatar', attrs: { 'aria-hidden': 'true' } }, '☺'),
          h('div', { class: 'bubble', attrs: { 'aria-live': 'polite', 'aria-label': 'The customer says' } }, bubble)),
        h('div', { class: 'temp' },
          h('div', { class: 'avatar temp-avatar', attrs: { 'aria-hidden': 'true' } }, 'Temp'),
          tempLine),
        h('h3', {}, 'What happened'),
        log),
      h('section', { class: 'shift-form-column', attrs: { 'aria-label': 'The form in Form View' } }, formHolder),
      h('section', { class: 'shift-table', attrs: { 'aria-label': `Records in ${design.recordSource}` } }, sheetHolder))));

  function setSpeed(key) {
    app.speed = key;
    for (const button of speedButtons.querySelectorAll('button')) {
      const on = button.dataset.speed === key;
      button.classList.toggle('active', on);
      button.setAttribute('aria-pressed', String(on));
    }
  }

  const addLog = (text, kind = '') => {
    log.append(h('li', { class: kind }, text));
    log.scrollTop = log.scrollHeight;
  };
  const say = (text) => { tempLine.textContent = text; };
  const pause = (factor = 1) => wait(speed().pause * factor);

  async function showMessage(text, type) {
    if (speed().message === 0) return;
    await messageBox(text, { type, autoCloseMs: speed().message });
  }

  async function typeInto(input, text) {
    if (!input) return;
    const s = speed();
    if (s.char === 0 || input.tagName === 'SELECT') return;
    input.value = '';
    for (const ch of text) {
      input.value += ch;
      await wait(s.char);
    }
  }

  // ---------------------------------------------------------------- the table of records

  let table = null;
  let originalRows = new Set();
  let snapshots = new Map();
  let form = null;

  function drawTable(currentRequest) {
    const shown = table.rows.filter((row) => !originalRows.has(row) || changed(row));
    const fields = table.fields.map((f) => f.name);
    replaceChildren(sheetHolder,
      h('h3', {}, `${table.name}: records saved this shift`),
      shown.length === 0
        ? h('p', { class: 'empty' }, 'No records yet.')
        : h('div', { class: 'datasheet-scroll' }, h('table', { class: 'datasheet' },
          h('thead', {}, h('tr', {}, fields.map((f) => h('th', { scope: 'col' }, f)))),
          h('tbody', {}, shown.map((row) => h('tr', {
            class: [form.rowWriters.get(row) === currentRequest && 'arrived', originalRows.has(row) && 'changed'],
          }, fields.map((f) => h('td', {}, displayValue(row[f])))))))));
  }

  function changed(row) {
    const before = snapshots.get(row);
    return before && Object.keys(before).some((key) => String(before[key]) !== String(row[key]));
  }

  // ---------------------------------------------------------------- running the steps

  const steps = shiftSteps(design, db, queue, { today });
  let view = null;

  for (;;) {
    const { value: step, done } = steps.next();
    if (done) {
      say('The shift is over.');
      await pause(2);
      return step;
    }

    switch (step.kind) {
      case 'open':
        ({ form, table } = step);
        originalRows = new Set(table.rows);
        snapshots = new Map(table.rows.map((row) => [row, { ...row }]));
        view = renderFormView(design, form, { interactive: false });
        replaceChildren(formHolder, view.element);
        drawTable(null);
        break;

      case 'customer':
        counter.textContent = `Customer ${step.index + 1} of ${queue.length}`;
        bubble.textContent = step.item.customerSays;
        addLog(`Customer ${step.index + 1}: “${step.item.customerSays}”`, 'log-customer');
        say('The temp listens...');
        view.refresh();
        await pause(2);
        break;

      case 'type':
        view.highlight(step.control);
        say(`The temp types “${step.text}” into ${step.control}.`);
        await typeInto(view.inputFor(step.control), step.text);
        if (step.ok) {
          view.refresh();
          addLog(`Typed “${step.text}” into ${step.control}.`);
        } else {
          addLog(`Typed “${step.text}” into ${step.control}. Access said: ${step.message}`, 'log-problem');
          await showMessage(step.message, 'Critical');
        }
        await pause();
        break;

      case 'clear':
        view.refresh();
        addLog(step.ok ? `The temp deleted it, so ${step.control} is empty.` : `The temp couldn't empty ${step.control}, so it keeps its old value.`, 'log-problem');
        await pause();
        break;

      case 'choose':
        view.highlight(step.control);
        view.refresh();
        say(`The temp picks an option in ${step.control}.`);
        addLog(step.ok ? `Picked ${displayValue(step.value)} in ${step.control}.` : `Tried to pick ${displayValue(step.value)} in ${step.control}: ${step.message}`, step.ok ? '' : 'log-problem');
        await pause();
        break;

      case 'leftBlank':
        addLog(`The customer didn't give anything usable for ${step.field}, so the temp left ${step.control} blank.`);
        await pause(0.5);
        break;

      case 'noControl':
        addLog(`There's no control for ${step.field} on the form, so the temp couldn't enter it.`, 'log-problem');
        await pause(0.5);
        break;

      case 'blocked':
        addLog(`${step.message}`);
        await pause(0.5);
        break;

      case 'submit': {
        view.highlight(step.button, 'fv-pressed');
        say(`The temp clicks ${step.button}.`);
        addLog(`Clicked ${step.button}.`);
        await pause();
        for (const event of step.events) {
          if (event.kind === 'message') {
            addLog(`Message: “${event.message}”`, 'log-message');
            await showMessage(event.message, event.messageType);
          }
          if (event.kind === 'saveRecord' && event.saved) addLog('The record was saved.', 'log-saved');
          if (event.kind === 'goToRecord' && event.record === 'New') addLog('The form moved to a new, blank record.');
        }
        if (step.status === 'error') {
          addLog(`The macro stopped: ${step.error}`, 'log-problem');
          await showMessage(step.error, 'Critical');
        }
        if (step.status === 'noMacro') addLog(`Nothing happened: ${step.button} has no On Click macro.`, 'log-problem');
        view.highlight(null, 'fv-pressed');
        view.refresh();
        break;
      }

      case 'noSubmitButton':
        addLog('There is no button to submit the record, so the temp couldn\'t save it.', 'log-problem');
        break;

      case 'walkOff':
        say('The customer walked off, so the temp closed the form.');
        addLog(`The customer walked off and the temp closed the form.${step.saved ? ' Access saved the half-finished record anyway.' : ''}`, 'log-problem');
        await pause(2);
        break;

      case 'reopen':
        view.refresh();
        break;

      case 'tempUndo':
        addLog('The temp pressed Esc to clear the unsaved record.');
        view.refresh();
        break;

      case 'requestDone':
        view.highlight(null);
        drawTable(step.requestId);
        await pause(1.5);
        break;

      default:
        break;
    }
  }
}
