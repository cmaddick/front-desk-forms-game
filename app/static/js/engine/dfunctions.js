// Domain aggregate functions: DCount, DSum, DAvg, DMax, DMin and DLookup.
//
// They take the shape =DFunction("field", "table", "criteria"). The criteria is
// itself a piece of text, usually built by joining a form value on with &:
//     DCount("*", "tblSession", "MemberID=" & [MemberID])
// When that runs for member 7 the criteria text becomes "MemberID=7", which is
// then worked out for every record in the table. Inside the criteria, names
// refer to the table's fields, not to the form's controls (as in Access).

import { parseExpression, evaluate, ExpressionError, isTrue, compareValues, toNumber } from './expressions.js';

export const D_FUNCTION_NAMES = ['DCount', 'DSum', 'DAvg', 'DMax', 'DMin', 'DLookup'];

const sameName = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

/**
 * Find a table in the game's database by name (not case-sensitive).
 * The database looks like { tables: { tblSession: { fields: [...], rows: [...] } } }.
 * Returns { name, fields, rows } with the real rows array, or null.
 */
export function findTable(database, name) {
  if (!database || !database.tables || typeof name !== 'string') return null;
  const key = Object.keys(database.tables).find((k) => sameName(k, name.trim()));
  if (key === undefined) return null;
  const table = database.tables[key];
  return { name: key, fields: table.fields, rows: table.rows };
}

/** Find a field definition in a table by name (not case-sensitive). */
export function findField(table, name) {
  if (!table || typeof name !== 'string') return null;
  return table.fields.find((field) => sameName(field.name, name.trim())) ?? null;
}

/** Read a field's value from a record, matching the name without caring about case. */
export function getFieldValue(row, name) {
  const key = Object.keys(row).find((k) => sameName(k, name));
  return key === undefined ? undefined : row[key];
}

function fieldEnv(table, row, env) {
  return {
    today: env.today,
    database: env.database,
    lookup(name) {
      const value = getFieldValue(row, name);
      if (value === undefined) {
        throw new ExpressionError(
          `Access can't find the field \`${name}\` in \`${table.name}\`. Check the spelling.`,
          { kind: 'unknownField' },
        );
      }
      return value;
    },
  };
}

function criteriaError(criteria, error) {
  let hint = '';
  if (/(=|<>|<|>|<=|>=)\s*$/.test(criteria)) {
    hint = ' It ends with a comparison and no value: check the form value is joined on with &, and that the control isn\'t empty.';
  }
  return new ExpressionError(
    `There's a problem with the criteria "${criteria}": ${error.message}${hint}`,
    { kind: 'criteria' },
  );
}

/** The records that match the criteria (all of them if there is no criteria). */
function matchingRows(table, criteria, env) {
  if (criteria === null || criteria === undefined || criteria.trim() === '') return table.rows;
  let tree;
  try {
    tree = parseExpression(criteria);
  } catch (error) {
    if (error instanceof ExpressionError) throw criteriaError(criteria, error);
    throw error;
  }
  return table.rows.filter((row) => isTrue(evaluate(tree, fieldEnv(table, row, env))));
}

function checkArguments(fnName, [expr, domain, criteria]) {
  if (typeof expr !== 'string' || expr.trim() === '') {
    const example = fnName === 'DCount' ? '"*" or "SessionID"' : '"Hours"';
    throw new ExpressionError(
      `The first part of ${fnName} should be a field name in double quotes, like ${example}.`,
      { kind: 'dFunction' },
    );
  }
  if (typeof domain !== 'string' || domain.trim() === '') {
    throw new ExpressionError(
      `The second part of ${fnName} should be a table or query name in double quotes, like "tblSession".`,
      { kind: 'dFunction' },
    );
  }
  if (criteria !== undefined && criteria !== null && typeof criteria !== 'string') {
    throw new ExpressionError(
      `The third part of ${fnName} is the criteria. It should be text, like "MemberID=" & [MemberID].`,
      { kind: 'dFunction' },
    );
  }
}

/**
 * Run a D function. `args` are the values already worked out:
 * [field expression, domain, criteria?]. `env` must have a database.
 */
export function runDFunction(fnName, args, env) {
  checkArguments(fnName, args);
  const [expr, domain, criteria] = args;
  const table = findTable(env.database, domain);
  if (!table) {
    throw new ExpressionError(
      `Access can't find the table or query \`${domain}\`. Check the spelling.`,
      { kind: 'unknownDomain' },
    );
  }

  const rows = matchingRows(table, criteria, env);
  const isStar = expr.trim() === '*';
  if (isStar && fnName !== 'DCount') {
    throw new ExpressionError(`Only DCount can use "*". ${fnName} needs a field name, like "Hours".`, { kind: 'dFunction' });
  }

  if (fnName === 'DCount' && isStar) return rows.length;

  let exprTree;
  try {
    exprTree = parseExpression(expr);
  } catch (error) {
    if (error instanceof ExpressionError) {
      throw new ExpressionError(`The field part of ${fnName}, "${expr}", has a problem: ${error.message}`, { kind: 'dFunction' });
    }
    throw error;
  }
  const valueOf = (row) => evaluate(exprTree, fieldEnv(table, row, env));

  // DLookup returns the first match, even if its value is Null.
  if (fnName === 'DLookup') return rows.length === 0 ? null : valueOf(rows[0]);

  const values = rows.map(valueOf).filter((value) => value !== null);
  switch (fnName) {
    case 'DCount':
      return values.length;
    case 'DSum':
      return values.length === 0 ? null : values.reduce((total, value) => total + toNumber(value), 0);
    case 'DAvg':
      return values.length === 0 ? null : values.reduce((total, value) => total + toNumber(value), 0) / values.length;
    case 'DMax':
      return values.length === 0 ? null : values.reduce((best, value) => (compareValues(value, best) > 0 ? value : best));
    case 'DMin':
      return values.length === 0 ? null : values.reduce((best, value) => (compareValues(value, best) < 0 ? value : best));
    default:
      throw new Error(`Unknown D function ${fnName}`);
  }
}
