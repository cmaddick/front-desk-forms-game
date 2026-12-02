// The shift for Form B style levels (4 and 5): customers ask questions and the
// temp answers them from the student's form. The engine's questionSteps() does
// the work; this file only shows it happening.

import { h, replaceChildren, wait } from './dom.js';
import { renderFormView, displayValue } from './formView.js';
import { SPEEDS } from './shiftView.js';
import { questionSteps } from '../engine/index.js';

function spoken(value) {
  return value === null || value === undefined || value === '' ? 'nothing' : displayValue(value);
}

/**
 * Animate the questions. Resolves with { requests, answers } for scoring.
 * options: { level, design, db, items, today, app (holds app.speed) }
 */
export async function playQuestions(root, { level, design, db, items, today, app }) {
  const speed = () => SPEEDS[app.speed] ?? SPEEDS.normal;
  const pause = (factor = 1) => wait(speed().pause * factor);

  const counter = h('span', { class: 'shift-counter' });
  const speedButtons = h('div', { class: 'speed', attrs: { role: 'group', 'aria-label': 'Shift speed' } },
    Object.entries(SPEEDS).map(([key, s]) => h('button', {
      type: 'button', class: ['button small', app.speed === key && 'active'], attrs: { 'aria-pressed': String(app.speed === key) },
      dataset: { speed: key }, onclick: () => setSpeed(key),
    }, s.label)));
  const bubble = h('p', { class: 'bubble-text' });
  const reply = h('p', { class: 'bubble-text bubble-reply' });
  const tempLine = h('p', { class: 'temp-line', attrs: { 'aria-live': 'polite' } });
  const log = h('ol', { class: 'shift-log', attrs: { 'aria-label': 'What happened' } });
  const formHolder = h('div', { class: 'shift-form' });
  const answersBody = h('tbody', {});

  replaceChildren(root, h('div', { class: 'shift-screen' },
    h('div', { class: 'shift-toolbar' },
      h('h2', {}, `Customer questions: ${design.name}`), counter, h('span', { class: 'spacer' }), h('span', {}, 'Speed:'), speedButtons,
      h('button', { type: 'button', class: 'button small', onclick: () => setSpeed('instant') }, 'Skip to the results')),
    h('div', { class: 'shift-columns' },
      h('section', { class: 'shift-people', attrs: { 'aria-label': 'Customer and temp' } },
        h('div', { class: 'customer' },
          h('div', { class: 'avatar customer-avatar', attrs: { 'aria-hidden': 'true' } }, '☺'),
          h('div', { class: 'bubble', attrs: { 'aria-live': 'polite', 'aria-label': 'The customer says' } }, bubble, reply)),
        h('div', { class: 'temp' }, h('div', { class: 'avatar temp-avatar', attrs: { 'aria-hidden': 'true' } }, 'Temp'), tempLine),
        h('h3', {}, 'What happened'),
        log),
      h('section', { class: 'shift-form-column', attrs: { 'aria-label': 'The form in Form View' } }, formHolder),
      h('section', { class: 'shift-table', attrs: { 'aria-label': 'Answers so far' } },
        h('h3', {}, 'Answers so far'),
        h('div', { class: 'datasheet-scroll' }, h('table', { class: 'datasheet' },
          h('thead', {}, h('tr', {}, ['Customer', 'The form said', ''].map((t) => h('th', { scope: 'col' }, t)))),
          answersBody))))));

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

  const steps = questionSteps(level, design, db, items, { today });
  let view = null;
  let current = null;

  for (;;) {
    const { value: step, done } = steps.next();
    if (done) {
      tempLine.textContent = 'That\'s every customer.';
      await pause(2);
      return step;
    }
    switch (step.kind) {
      case 'open':
        view = renderFormView(design, step.form, { interactive: false });
        replaceChildren(formHolder, view.element);
        break;
      case 'customer':
        current = step.item;
        counter.textContent = `Customer ${step.index + 1} of ${items.length}`;
        bubble.textContent = step.item.customerSays;
        reply.textContent = '';
        addLog(`Customer ${step.index + 1}: “${step.item.customerSays}”`, 'log-customer');
        tempLine.textContent = 'The temp listens...';
        await pause(2);
        break;
      case 'find':
        view.refresh();
        tempLine.textContent = step.found ? `The temp finds ${level.questions.keyField} ${step.key} on the form.` : 'The temp can\'t find that member.';
        addLog(step.found ? `Found ${level.questions.keyField} ${step.key}.` : `Couldn't find ${level.questions.keyField} ${step.key}.`, step.found ? '' : 'log-problem');
        await pause();
        break;
      case 'read':
        view.highlight(step.source);
        if (step.ok) {
          const how = level.questions.answerSource === 'subform' ? `looks at ${step.source}` : `reads ${step.source}`;
          tempLine.textContent = `The temp ${how}.`;
          addLog(`The temp ${how}: ${spoken(step.value)}${step.rowsShown !== undefined ? ` (from ${step.rowsShown} rows)` : ''}.`);
        } else {
          tempLine.textContent = 'The temp is stuck.';
          addLog(step.message, 'log-problem');
        }
        await pause(1.5);
        break;
      case 'answer': {
        tempLine.textContent = step.readOk ? `“That's ${spoken(step.given)}.”` : '“Sorry, I can\'t tell from this form.”';
        await pause();
        reply.textContent = step.correct ? 'That\'s right, thanks!' : `That's not right: it should be ${spoken(step.truth)}.`;
        addLog(step.correct ? 'The customer is happy.' : `Wrong: the answer is ${spoken(step.truth)}.`, step.correct ? 'log-saved' : 'log-problem');
        answersBody.append(h('tr', { class: [step.correct ? '' : 'row-bad'] },
          h('td', { class: 'wrap' }, current.customerSays.split('.')[0]),
          h('td', {}, step.readOk ? spoken(step.given) : (step.shown ?? '?')),
          h('td', { class: 'row-status' },
            h('span', { class: ['mark', step.correct ? 'mark-good' : 'mark-bad'], attrs: { role: 'img', 'aria-label': step.correct ? 'Right' : 'Wrong' } }, step.correct ? '✓' : '✗'),
            step.correct ? ' Right' : ' Wrong')));
        await pause(1.5);
        break;
      }
      case 'requestDone':
        view.highlight(null);
        break;
      default:
        break;
    }
  }
}
