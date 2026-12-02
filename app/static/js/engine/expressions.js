// A small, safe interpreter for the Access expressions the game uses.
//
// It never uses eval or new Function. Text is split into tokens, the tokens
// are parsed into a tree, and the tree is worked out by evaluate().
//
// Supported (SPEC.md 4.5):
//   control references   [Hours]  or  Hours
//   literals             12  2.5  "text"  'text'  #14/02/2026#  True False Yes No Null
//   comparisons          =  <>  <  <=  >  >=   Is Null   Is Not Null
//   logic                And  Or  Not          (with Access's Null rules)
//   joining text         &
//   arithmetic           +  -  *  /
//   functions            IsNull, Nz, Date, DCount, DSum, DAvg, DMax, DMin, DLookup
//
// Names are not case-sensitive, as in Access.

import {
  isDate, formatDate, dateToSerial, addDays, parseDateText, makeDate, todayDate,
} from './values.js';
import { runDFunction } from './dfunctions.js';

export class ExpressionError extends Error {
  /**
   * @param {string} message  friendly message shown to the student
   * @param {{kind?: string, position?: number|null}} details
   */
  constructor(message, { kind = 'syntax', position = null } = {}) {
    super(message);
    this.name = 'ExpressionError';
    this.kind = kind;
    this.position = position;
  }
}

export function unknownControlError(name) {
  return new ExpressionError(
    `Access can't find the control \`${name}\`. Check the name in the Property Sheet.`,
    { kind: 'unknownControl' },
  );
}

// ---------------------------------------------------------------- functions

// Each function: canonical name, how many values it takes, and what it does.
// `run` gets the values already worked out, plus the environment.
const FUNCTIONS = {
  isnull: { name: 'IsNull', min: 1, max: 1, run: ([value]) => value === null },
  nz: {
    name: 'Nz',
    min: 1,
    max: 2,
    run: ([value, valueIfNull]) => {
      if (value !== null) return value;
      return valueIfNull === undefined ? 0 : valueIfNull;
    },
  },
  date: { name: 'Date', min: 0, max: 0, run: (args, env) => env.today ?? todayDate() },
  dcount: { name: 'DCount', min: 2, max: 3, run: (args, env) => runDFunction('DCount', args, env) },
  dsum: { name: 'DSum', min: 2, max: 3, run: (args, env) => runDFunction('DSum', args, env) },
  davg: { name: 'DAvg', min: 2, max: 3, run: (args, env) => runDFunction('DAvg', args, env) },
  dmax: { name: 'DMax', min: 2, max: 3, run: (args, env) => runDFunction('DMax', args, env) },
  dmin: { name: 'DMin', min: 2, max: 3, run: (args, env) => runDFunction('DMin', args, env) },
  dlookup: { name: 'DLookup', min: 2, max: 3, run: (args, env) => runDFunction('DLookup', args, env) },
};

function describeArgCount(fn) {
  if (fn.min === fn.max) {
    if (fn.min === 0) return `${fn.name} takes no values: write ${fn.name}() with nothing inside the brackets.`;
    return `${fn.name} needs exactly ${fn.min} value${fn.min === 1 ? '' : 's'} inside its brackets.`;
  }
  return `${fn.name} needs ${fn.min} or ${fn.max} values inside its brackets, separated by commas.`;
}

// ---------------------------------------------------------------- tokens

const KEYWORDS = new Set(['and', 'or', 'not', 'is', 'null', 'true', 'false', 'yes', 'no']);
const COMPARISON_OPS = new Set(['=', '<>', '<', '<=', '>', '>=']);

function readQuoted(text, start, quote) {
  let value = '';
  let i = start + 1;
  while (i < text.length) {
    if (text[i] === quote) {
      if (text[i + 1] === quote) { // a doubled quote means one quote character
        value += quote;
        i += 2;
        continue;
      }
      return { value, end: i + 1 };
    }
    value += text[i];
    i += 1;
  }
  throw new ExpressionError(
    `Some text starting with ${quote} has no closing ${quote}. Check your quote marks.`,
    { position: start },
  );
}

function readDateLiteral(text, start) {
  const close = text.indexOf('#', start + 1);
  if (close === -1) {
    throw new ExpressionError('A date starting with # has no closing #. Dates are written #dd/mm/yyyy#.', { position: start });
  }
  const inside = text.slice(start + 1, close).trim();
  const match = inside.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  const date = match ? makeDate(Number(match[3]), Number(match[2]), Number(match[1])) : null;
  if (!date) {
    throw new ExpressionError(`#${inside}# isn't a real date. Dates are written #dd/mm/yyyy#.`, { position: start });
  }
  return { value: date, end: close + 1 };
}

function tokenize(text) {
  const tokens = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1] ?? '';
    const start = i;

    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(next))) {
      let j = i;
      while (j < text.length && /[0-9]/.test(text[j])) j += 1;
      if (text[j] === '.') {
        j += 1;
        while (j < text.length && /[0-9]/.test(text[j])) j += 1;
      }
      if (/[A-Za-z_]/.test(text[j] ?? '')) {
        throw new ExpressionError(
          `Access didn't expect \`${text.slice(i, j + 1)}\` here. Names can't start with a number.`,
          { position: start },
        );
      }
      tokens.push({ kind: 'number', value: Number(text.slice(i, j)), text: text.slice(i, j), pos: start });
      i = j;
      continue;
    }

    if (ch === '"' || ch === "'") {
      const { value, end } = readQuoted(text, i, ch);
      tokens.push({ kind: 'string', value, text: text.slice(i, end), pos: start });
      i = end;
      continue;
    }

    if (ch === '#') {
      const { value, end } = readDateLiteral(text, i);
      tokens.push({ kind: 'date', value, text: text.slice(i, end), pos: start });
      i = end;
      continue;
    }

    if (ch === '[') {
      const close = text.indexOf(']', i + 1);
      if (close === -1) {
        throw new ExpressionError(
          "There's a [ with no matching ]. Check the square brackets around your control names.",
          { position: start },
        );
      }
      const inner = text.slice(i + 1, close);
      if (inner.includes('[')) {
        throw new ExpressionError(
          "There's a [ inside another [ ]. Check the square brackets around your control names.",
          { position: start },
        );
      }
      if (inner.trim() === '') {
        throw new ExpressionError(
          "There's an empty pair of square brackets []. Put a control name inside them, like [Hours].",
          { position: start },
        );
      }
      tokens.push({ kind: 'name', value: inner.trim(), bracketed: true, text: text.slice(i, close + 1), pos: start });
      i = close + 1;
      continue;
    }

    if (ch === ']') {
      throw new ExpressionError("There's a ] with no matching [. Check your square brackets.", { position: start });
    }

    if (/[A-Za-z_]/.test(ch)) {
      let j = i;
      while (j < text.length && /[A-Za-z0-9_]/.test(text[j])) j += 1;
      const word = text.slice(i, j);
      const lower = word.toLowerCase();
      if (KEYWORDS.has(lower)) tokens.push({ kind: 'keyword', value: lower, text: word, pos: start });
      else tokens.push({ kind: 'name', value: word, bracketed: false, text: word, pos: start });
      i = j;
      continue;
    }

    const pair = ch + next;
    if (pair === '!=') {
      throw new ExpressionError('Access uses <> for "not equal to", not !=.', { position: start });
    }
    if (pair === '==') {
      throw new ExpressionError('Access uses a single = to compare two values, not ==.', { position: start });
    }
    if (pair === '<>' || pair === '<=' || pair === '>=') {
      tokens.push({ kind: 'op', value: pair, text: pair, pos: start });
      i += 2;
      continue;
    }
    if ('=<>+-*/&'.includes(ch)) {
      tokens.push({ kind: 'op', value: ch, text: ch, pos: start });
      i += 1;
      continue;
    }
    if (ch === '(' || ch === ')' || ch === ',') {
      const kind = { '(': 'lparen', ')': 'rparen', ',': 'comma' }[ch];
      tokens.push({ kind, value: ch, text: ch, pos: start });
      i += 1;
      continue;
    }
    if (ch === '!' || ch === '.') {
      throw new ExpressionError(
        `This game doesn't use ${ch} in expressions. Refer to a control by its name in square brackets, like [Hours].`,
        { position: start },
      );
    }
    throw new ExpressionError(`Access didn't expect the character \`${ch}\` in this expression.`, { position: start });
  }
  tokens.push({ kind: 'eof', value: null, text: '', pos: text.length });
  return tokens;
}

// ---------------------------------------------------------------- parser

// Precedence, lowest first: Or, And, Not, comparisons, &, + -, * /, unary minus.
class Parser {
  constructor(tokens) {
    this.tokens = tokens;
    this.index = 0;
  }

  peek() { return this.tokens[this.index]; }

  next() {
    const token = this.tokens[this.index];
    this.index += 1;
    return token;
  }

  atKeyword(word) {
    const token = this.peek();
    return token.kind === 'keyword' && token.value === word;
  }

  atOp(...ops) {
    const token = this.peek();
    return token.kind === 'op' && ops.includes(token.value);
  }

  parseOr() {
    let left = this.parseAnd();
    while (this.atKeyword('or')) {
      this.next();
      left = { type: 'logic', op: 'Or', left, right: this.parseAnd() };
    }
    return left;
  }

  parseAnd() {
    let left = this.parseNot();
    while (this.atKeyword('and')) {
      this.next();
      left = { type: 'logic', op: 'And', left, right: this.parseNot() };
    }
    return left;
  }

  parseNot() {
    if (this.atKeyword('not')) {
      this.next();
      return { type: 'not', operand: this.parseNot() };
    }
    return this.parseComparison();
  }

  parseComparison() {
    let left = this.parseConcat();
    for (;;) {
      const token = this.peek();
      if (token.kind === 'op' && COMPARISON_OPS.has(token.value)) {
        this.next();
        left = { type: 'compare', op: token.value, left, right: this.parseConcat() };
      } else if (this.atKeyword('is')) {
        this.next();
        let negated = false;
        if (this.atKeyword('not')) {
          this.next();
          negated = true;
        }
        if (!this.atKeyword('null')) {
          throw new ExpressionError('After Is, Access expects Null or Not Null, as in [Hours] Is Null.', { position: this.peek().pos });
        }
        this.next();
        left = { type: 'isNull', operand: left, negated };
      } else {
        return left;
      }
    }
  }

  parseConcat() {
    let left = this.parseAdditive();
    while (this.atOp('&')) {
      this.next();
      left = { type: 'concat', left, right: this.parseAdditive() };
    }
    return left;
  }

  parseAdditive() {
    let left = this.parseMultiplicative();
    while (this.atOp('+', '-')) {
      const op = this.next().value;
      left = { type: 'arith', op, left, right: this.parseMultiplicative() };
    }
    return left;
  }

  parseMultiplicative() {
    let left = this.parseUnary();
    while (this.atOp('*', '/')) {
      const op = this.next().value;
      left = { type: 'arith', op, left, right: this.parseUnary() };
    }
    return left;
  }

  parseUnary() {
    if (this.atOp('-')) {
      this.next();
      return { type: 'negate', operand: this.parseUnary() };
    }
    if (this.atOp('+')) {
      this.next();
      return this.parseUnary();
    }
    return this.parsePrimary();
  }

  parsePrimary() {
    const token = this.next();
    switch (token.kind) {
      case 'number':
      case 'string':
      case 'date':
        return { type: 'literal', value: token.value };
      case 'keyword':
        if (token.value === 'true' || token.value === 'yes') return { type: 'literal', value: true };
        if (token.value === 'false' || token.value === 'no') return { type: 'literal', value: false };
        if (token.value === 'null') return { type: 'literal', value: null };
        throw new ExpressionError(
          `Access expected a value before \`${token.text}\`. Check for something missing.`,
          { position: token.pos },
        );
      case 'lparen': {
        const inner = this.parseOr();
        if (this.peek().kind !== 'rparen') {
          throw new ExpressionError("There's a ( with no matching ). Check your brackets.", { position: token.pos });
        }
        this.next();
        return inner;
      }
      case 'name':
        if (!token.bracketed && this.peek().kind === 'lparen') return this.parseCall(token);
        return { type: 'ref', name: token.value };
      case 'eof':
        throw new ExpressionError(
          'The expression ends too early. Check for a missing value at the end.',
          { position: token.pos },
        );
      case 'rparen':
        throw new ExpressionError("There's a ) with no matching (. Check your brackets.", { position: token.pos });
      case 'comma':
        throw new ExpressionError(
          "Access didn't expect a comma here. Commas only go between the values inside a function's brackets.",
          { position: token.pos },
        );
      default:
        throw new ExpressionError(
          `Access didn't expect \`${token.text}\` here. Check for a missing value before it.`,
          { position: token.pos },
        );
    }
  }

  parseCall(nameToken) {
    const fn = FUNCTIONS[nameToken.value.toLowerCase()];
    if (!fn) {
      throw new ExpressionError(
        `Access doesn't recognise the function \`${nameToken.value}\`. Check the spelling.`,
        { kind: 'unknownFunction', position: nameToken.pos },
      );
    }
    const open = this.next(); // the (
    const args = [];
    if (this.peek().kind !== 'rparen') {
      for (;;) {
        args.push(this.parseOr());
        if (this.peek().kind === 'comma') {
          this.next();
          continue;
        }
        break;
      }
    }
    if (this.peek().kind !== 'rparen') {
      throw new ExpressionError(
        `The brackets after ${fn.name} aren't closed. Check for a missing ) or comma.`,
        { position: open.pos },
      );
    }
    this.next();
    if (args.length < fn.min || args.length > fn.max) {
      throw new ExpressionError(describeArgCount(fn), { kind: 'argumentCount', position: nameToken.pos });
    }
    return { type: 'call', name: fn.name, key: nameToken.value.toLowerCase(), args };
  }
}

/**
 * Parse an expression into a tree.
 *
 * options.leadingEquals:
 *   'none'     (default) a leading = is an error, as in a macro condition
 *   'optional' a leading = is allowed and ignored, as in Default Value
 *   'required' the text must start with =, as in a calculated Control Source
 */
export function parseExpression(text, { leadingEquals = 'none' } = {}) {
  let source = text === null || text === undefined ? '' : String(text);
  const trimmed = source.trim();
  if (trimmed.startsWith('=')) {
    if (leadingEquals === 'none') {
      throw new ExpressionError('This expression shouldn\'t start with =. Remove the = at the start.', { position: 0 });
    }
    source = trimmed.slice(1);
  } else if (leadingEquals === 'required' && trimmed !== '') {
    throw new ExpressionError(
      'A calculated control\'s Control Source must start with =, like =DCount("*","tblSession").',
      { kind: 'missingEquals', position: 0 },
    );
  }
  if (source.trim() === '') {
    throw new ExpressionError('The expression is empty.', { kind: 'empty', position: 0 });
  }
  const parser = new Parser(tokenize(source));
  const tree = parser.parseOr();
  const leftover = parser.peek();
  if (leftover.kind !== 'eof') {
    if (leftover.kind === 'rparen') {
      throw new ExpressionError("There's a ) with no matching (. Check your brackets.", { position: leftover.pos });
    }
    if (leftover.kind === 'comma') {
      throw new ExpressionError(
        "Access didn't expect a comma here. Commas only go between the values inside a function's brackets.",
        { position: leftover.pos },
      );
    }
    throw new ExpressionError(
      `Access didn't expect \`${leftover.text}\` here. Check for a missing And, Or or = before it.`,
      { position: leftover.pos },
    );
  }
  return tree;
}

/** Check an expression without running it. Returns { ok: true } or { ok: false, message }. */
export function checkExpression(text, options = {}) {
  try {
    parseExpression(text, options);
    return { ok: true };
  } catch (error) {
    if (error instanceof ExpressionError) return { ok: false, message: error.message, kind: error.kind };
    throw error;
  }
}

/** All the names an expression refers to (control or field references), in order. */
export function collectReferences(tree) {
  const names = [];
  const visit = (node) => {
    if (!node) return;
    if (node.type === 'ref' && !names.some((n) => n.toLowerCase() === node.name.toLowerCase())) names.push(node.name);
    for (const key of ['left', 'right', 'operand']) visit(node[key]);
    (node.args ?? []).forEach(visit);
  };
  visit(tree);
  return names;
}

// ---------------------------------------------------------------- values in expressions

function describeKind(value) {
  if (value === null) return 'Null';
  if (typeof value === 'string') return `the text "${value}"`;
  if (typeof value === 'boolean') return 'a Yes/No value';
  if (isDate(value)) return 'a date';
  return 'a number';
}

function typeMismatch(a, b) {
  return new ExpressionError(
    `Type mismatch: Access can't compare ${describeKind(a)} with ${describeKind(b)}.`,
    { kind: 'typeMismatch' },
  );
}

function numericText(text) {
  const trimmed = text.trim();
  return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(trimmed) ? Number(trimmed) : null;
}

/** Turn a value into a number for arithmetic or comparison. */
export function toNumber(value) {
  if (typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? -1 : 0;
  if (isDate(value)) return dateToSerial(value);
  const number = typeof value === 'string' ? numericText(value) : null;
  if (number === null) {
    throw new ExpressionError(`Type mismatch: Access can't use ${describeKind(value)} as a number.`, { kind: 'typeMismatch' });
  }
  return number;
}

/** True, False or Null, following Access's rules. */
function toLogical(value) {
  if (value === null) return null;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase();
    if (lower === 'true' || lower === 'yes') return true;
    if (lower === 'false' || lower === 'no') return false;
    const number = numericText(value);
    if (number === null) {
      throw new ExpressionError(`Type mismatch: Access expected True or False but found ${describeKind(value)}.`, { kind: 'typeMismatch' });
    }
    return number !== 0;
  }
  return toNumber(value) !== 0;
}

/** A condition counts as met only when it is True. Null counts as not met. */
export function isTrue(value) {
  return toLogical(value) === true;
}

/** Text form of a value, as the & operator makes it. Null becomes "". */
export function toText(value) {
  if (value === null || value === undefined) return '';
  if (isDate(value)) return formatDate(value);
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  return String(value);
}

/** Compare two values. Returns -1, 0 or 1, or null if either is Null. Text is compared ignoring case. */
export function compareValues(a, b) {
  if (a === null || b === null) return null;
  let left = a;
  let right = b;
  if (typeof left === 'string' && typeof right === 'string') {
    const x = left.toLowerCase();
    const y = right.toLowerCase();
    if (x === y) return 0;
    return x < y ? -1 : 1;
  }
  if (isDate(left) && typeof right === 'string') right = parseDateText(right) ?? right;
  if (isDate(right) && typeof left === 'string') left = parseDateText(left) ?? left;
  if (typeof left === 'string' && numericText(left) === null) throw typeMismatch(a, b);
  if (typeof right === 'string' && numericText(right) === null) throw typeMismatch(a, b);
  const x = toNumber(left);
  const y = toNumber(right);
  if (x === y) return 0;
  return x < y ? -1 : 1;
}

function applyComparison(op, a, b) {
  const order = compareValues(a, b);
  if (order === null) return null;
  switch (op) {
    case '=': return order === 0;
    case '<>': return order !== 0;
    case '<': return order < 0;
    case '<=': return order <= 0;
    case '>': return order > 0;
    case '>=': return order >= 0;
    default: throw new Error(`Unknown comparison ${op}`);
  }
}

function applyArithmetic(op, a, b) {
  if (a === null || b === null) return null;
  if (op === '+' && typeof a === 'string' && typeof b === 'string') return a + b;
  if (op === '+' && isDate(a) && !isDate(b)) return addDays(a, Math.trunc(toNumber(b)));
  if (op === '+' && isDate(b) && !isDate(a)) return addDays(b, Math.trunc(toNumber(a)));
  if (op === '-' && isDate(a) && !isDate(b)) return addDays(a, -Math.trunc(toNumber(b)));
  const x = toNumber(a);
  const y = toNumber(b);
  switch (op) {
    case '+': return x + y;
    case '-': return x - y;
    case '*': return x * y;
    case '/':
      if (y === 0) throw new ExpressionError('Division by zero. Check what you are dividing by.', { kind: 'divisionByZero' });
      return x / y;
    default: throw new Error(`Unknown operator ${op}`);
  }
}

// ---------------------------------------------------------------- evaluating

/**
 * Work out an expression tree.
 *
 * env.lookup(name) returns the value of a control (or, inside D function
 * criteria, a field) and throws an ExpressionError if there isn't one.
 * env.today is the date Date() returns. env.database is used by D functions.
 */
export function evaluate(node, env) {
  switch (node.type) {
    case 'literal':
      return node.value;
    case 'ref':
      return env.lookup(node.name);
    case 'call': {
      const fn = FUNCTIONS[node.key];
      const args = node.args.map((arg) => evaluate(arg, env));
      return fn.run(args, env);
    }
    case 'negate': {
      const value = evaluate(node.operand, env);
      return value === null ? null : -toNumber(value);
    }
    case 'not': {
      const value = toLogical(evaluate(node.operand, env));
      return value === null ? null : !value;
    }
    case 'logic': {
      // Access works out both sides, then applies three-valued logic.
      const left = toLogical(evaluate(node.left, env));
      const right = toLogical(evaluate(node.right, env));
      if (node.op === 'And') {
        if (left === false || right === false) return false;
        if (left === null || right === null) return null;
        return true;
      }
      if (left === true || right === true) return true;
      if (left === null || right === null) return null;
      return false;
    }
    case 'compare':
      return applyComparison(node.op, evaluate(node.left, env), evaluate(node.right, env));
    case 'isNull': {
      const isNull = evaluate(node.operand, env) === null;
      return node.negated ? !isNull : isNull;
    }
    case 'concat':
      return toText(evaluate(node.left, env)) + toText(evaluate(node.right, env));
    case 'arith':
      return applyArithmetic(node.op, evaluate(node.left, env), evaluate(node.right, env));
    default:
      throw new Error(`Unknown expression node ${node.type}`);
  }
}

/** Parse and work out an expression in one step. */
export function evaluateExpression(text, env, options = {}) {
  return evaluate(parseExpression(text, options), env);
}

/**
 * Make an environment from a plain object of values, such as { Hours: 3 }.
 * Names are matched without caring about case. Unknown names give the
 * "can't find the control" message.
 */
export function envFromValues(values = {}, { today = null, database = null } = {}) {
  const keys = Object.keys(values);
  return {
    today,
    database,
    lookup(name) {
      const key = keys.find((k) => k.toLowerCase() === name.toLowerCase());
      if (key === undefined) throw unknownControlError(name);
      return values[key] ?? null;
    },
  };
}
