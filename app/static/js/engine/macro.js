// The macro runner: runs an embedded macro, such as cmdSubmit's On Click macro.
//
// A macro is plain data (see docs/engine.md):
//   { actions: [
//       { type: 'If',
//         branches: [ { condition: 'IsNull([MemberID])', actions: [...] }, ... ],  // If, then each Else If
//         elseActions: [ ... ] },                                                  // Else (optional)
//       { type: 'MessageBox', message: 'Session saved.', messageId: 'success' },
//       { type: 'GoToControl', controlName: 'Hours' },
//       { type: 'SaveRecord' },
//       { type: 'GoToRecord', record: 'New' } ] }
//
// As in Access, a MessageBox doesn't stop the macro, and an error stops it
// straight away.

import { parseExpression, evaluate, isTrue, ExpressionError } from './expressions.js';

export const MACRO_ACTIONS = ['MessageBox', 'GoToControl', 'SaveRecord', 'GoToRecord'];
export const GO_TO_RECORD_OPTIONS = ['New', 'Next', 'Previous', 'First', 'Last'];
export const MESSAGE_TYPES = ['None', 'Critical', 'Warning?', 'Warning!', 'Information'];

export class MacroError extends Error {
  constructor(message) {
    super(message);
    this.name = 'MacroError';
  }
}

function cleanControlName(name) {
  return String(name ?? '').trim().replace(/^\[/, '').replace(/\]$/, '').trim();
}

function checkCondition(condition, env) {
  if (condition === undefined || condition === null || String(condition).trim() === '') {
    throw new MacroError('An If or Else If block has no condition. Type a condition, such as IsNull([Hours]).');
  }
  return isTrue(evaluate(parseExpression(condition), env));
}

/**
 * Run a macro against a form. The form must provide:
 *   expressionEnv(), goToControl(name), saveRecord(), goToRecord(which)
 * (BoundForm in form.js does.)
 *
 * Returns { status: 'completed' | 'error', events: [...], error?: message }.
 * Events record what happened, in order, so the shift and the debrief can show it.
 */
export function runMacro(macro, form) {
  const events = [];
  const env = form.expressionEnv();
  try {
    runActions(macro?.actions ?? [], form, env, events);
    return { status: 'completed', events };
  } catch (error) {
    if (error instanceof ExpressionError || error instanceof MacroError) {
      events.push({ kind: 'error', message: error.message });
      return { status: 'error', error: error.message, events };
    }
    throw error;
  }
}

function runActions(actions, form, env, events) {
  for (const action of actions) runAction(action, form, env, events);
}

function runAction(action, form, env, events) {
  switch (action.type) {
    case 'If': {
      for (const branch of action.branches ?? []) {
        const met = checkCondition(branch.condition, env);
        events.push({ kind: 'condition', condition: branch.condition, met });
        if (met) {
          runActions(branch.actions ?? [], form, env, events);
          return;
        }
      }
      if (action.elseActions) {
        events.push({ kind: 'else' });
        runActions(action.elseActions, form, env, events);
      }
      return;
    }

    case 'MessageBox':
      if (!action.message || String(action.message).trim() === '') {
        throw new MacroError('The MessageBox action has no Message. Choose the message to show.');
      }
      events.push({
        kind: 'message',
        message: action.message,
        messageId: action.messageId ?? null,
        messageType: action.messageType ?? 'None',
        title: action.title ?? '',
      });
      return;

    case 'GoToControl': {
      const name = cleanControlName(action.controlName);
      if (name === '') {
        throw new MacroError('The GoToControl action has no Control Name. Type the name of the control to move to.');
      }
      form.goToControl(name);
      events.push({ kind: 'goToControl', controlName: name });
      return;
    }

    case 'SaveRecord': {
      const result = form.saveRecord();
      events.push({ kind: 'saveRecord', saved: result.saved });
      return;
    }

    case 'GoToRecord': {
      const record = action.record ?? 'Next'; // Next is Access's default
      if (!GO_TO_RECORD_OPTIONS.includes(record)) {
        throw new MacroError(`GoToRecord can't go to "${record}". Choose New, Next, Previous, First or Last.`);
      }
      const result = form.goToRecord(record);
      if (!result.ok) throw new MacroError(result.message);
      events.push({ kind: 'goToRecord', record, saved: result.saved });
      return;
    }

    default:
      throw new MacroError(`This game doesn't know the macro action \`${action.type}\`.`);
  }
}

/** Call fn(action, path) for every action in a macro, including inside If blocks. */
export function walkActions(macro, fn) {
  const visit = (actions, path) => {
    (actions ?? []).forEach((action, index) => {
      const here = [...path, index];
      fn(action, here);
      if (action.type === 'If') {
        (action.branches ?? []).forEach((branch, b) => visit(branch.actions, [...here, 'branch', b]));
        visit(action.elseActions, [...here, 'else']);
      }
    });
  };
  visit(macro?.actions, []);
}

/**
 * Check a macro's structure without running it, for the Macro Builder.
 * Returns a list of { path, message } problems (empty if it looks fine).
 */
export function validateMacro(macro) {
  const problems = [];
  walkActions(macro, (action, path) => {
    const add = (message) => problems.push({ path, message });
    switch (action.type) {
      case 'If':
        (action.branches ?? []).forEach((branch, b) => {
          try {
            checkConditionText(branch.condition);
          } catch (error) {
            problems.push({ path: [...path, 'branch', b], message: error.message });
          }
        });
        break;
      case 'MessageBox':
        if (!action.message) add('The MessageBox action has no Message.');
        break;
      case 'GoToControl':
        if (cleanControlName(action.controlName) === '') add('The GoToControl action has no Control Name.');
        break;
      case 'SaveRecord':
        break;
      case 'GoToRecord':
        if (!GO_TO_RECORD_OPTIONS.includes(action.record ?? 'Next')) add(`GoToRecord can't go to "${action.record}".`);
        break;
      default:
        add(`This game doesn't know the macro action \`${action.type}\`.`);
    }
  });
  return problems;
}

function checkConditionText(condition) {
  if (condition === undefined || condition === null || String(condition).trim() === '') {
    throw new MacroError('This block has no condition.');
  }
  parseExpression(condition);
}
