// Linking a subform to its main form with Link Master Fields and Link Child Fields.
//
// Both properties hold field names, separated by semicolons if there is more
// than one. The subform shows only the child records whose Link Child Fields
// match the main form's Link Master Fields. With both left empty, the subform
// isn't linked and shows every record, which is the mistake Level 4 shows.

import { ExpressionError, compareValues } from './expressions.js';
import { getFieldValue } from './dfunctions.js';

function splitFields(text) {
  return String(text ?? '').split(';').map((name) => name.trim()).filter((name) => name !== '');
}

/**
 * The child rows the subform shows for one main-form record.
 * @param mainRecord  the main form's current record, such as a tblMember row
 * @param childRows   the subform's records, such as the tblSession rows
 * @param link        { linkMasterFields, linkChildFields }
 */
export function linkedRows(mainRecord, childRows, { linkMasterFields, linkChildFields }) {
  const master = splitFields(linkMasterFields);
  const child = splitFields(linkChildFields);
  if (master.length === 0 && child.length === 0) return childRows;
  if (master.length !== child.length) {
    throw new ExpressionError(
      'Link Master Fields and Link Child Fields must name the same number of fields.',
      { kind: 'subformLink' },
    );
  }
  for (const name of master) {
    if (getFieldValue(mainRecord, name) === undefined) {
      throw new ExpressionError(`Access can't find the field \`${name}\` named in Link Master Fields.`, { kind: 'subformLink' });
    }
  }
  if (childRows.length > 0) {
    for (const name of child) {
      if (getFieldValue(childRows[0], name) === undefined) {
        throw new ExpressionError(`Access can't find the field \`${name}\` named in Link Child Fields.`, { kind: 'subformLink' });
      }
    }
  }
  return childRows.filter((row) => master.every(
    (name, i) => compareValues(getFieldValue(mainRecord, name), getFieldValue(row, child[i])) === 0,
  ));
}
