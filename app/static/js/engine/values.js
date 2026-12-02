// Access-style values for the game engine.
//
// How values are held in the engine:
//   Null    -> null
//   Text    -> string
//   Numbers -> number
//   Yes/No  -> boolean (Access shows these as -1 and 0)
//   Dates   -> a JavaScript Date set to midnight UTC. Using UTC means a time
//              zone can never move a date by a day. Always create dates with
//              makeDate() so this holds.

const DAY_MS = 24 * 60 * 60 * 1000;
const SERIAL_ZERO = Date.UTC(1899, 11, 30); // Access day 0 is 30/12/1899

const MONTH_NAMES = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december',
];

// Access's own message when a typed value doesn't fit the field's data type.
export const INVALID_VALUE_MESSAGE = "The value you entered isn't valid for this field.";
const NULL_YES_NO_MESSAGE = "You tried to assign the Null value to a variable that is not a Variant data type.";

export const DATA_TYPES = ['Short Text', 'Long Text', 'Number', 'Currency', 'Date/Time', 'Yes/No', 'AutoNumber'];

// Ranges for whole-number Field Size settings.
const INTEGER_SIZES = {
  Byte: [0, 255],
  Integer: [-32768, 32767],
  'Long Integer': [-2147483648, 2147483647],
};

// ---------------------------------------------------------------- dates

/** Make a date, or return null if it isn't a real date (such as 31/02/2026). */
export function makeDate(year, month, day) {
  if (![year, month, day].every(Number.isInteger)) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCFullYear(year); // Date.UTC treats years 0-99 as 1900-1999
  const real = date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
  return real ? date : null;
}

export function isDate(value) {
  return value instanceof Date;
}

/** Today's date on this computer, as an engine date. */
export function todayDate(now = new Date()) {
  return makeDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export function addDays(date, days) {
  return new Date(date.getTime() + days * DAY_MS);
}

/** Show a date the UK way: dd/mm/yyyy. */
export function formatDate(date) {
  const dd = String(date.getUTCDate()).padStart(2, '0');
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${date.getUTCFullYear()}`;
}

/** Access stores dates as a number of days since 30/12/1899. */
export function dateToSerial(date) {
  return Math.round((date.getTime() - SERIAL_ZERO) / DAY_MS);
}

export function serialToDate(serial) {
  return new Date(SERIAL_ZERO + Math.floor(serial) * DAY_MS);
}

/** Two-digit years work as in Access: 00-29 means 2000-2029, 30-99 means 1930-1999. */
function expandYear(text) {
  const year = Number(text);
  if (text.length === 4) return year;
  return year < 30 ? 2000 + year : 1900 + year;
}

function monthFromName(word) {
  if (word.length < 3) return null;
  const index = MONTH_NAMES.findIndex((name) => name.startsWith(word));
  return index === -1 ? null : index + 1;
}

/**
 * Read a date typed by a person, the way Access does with UK settings.
 * Accepts 14/02/2026, 14-2-26, 14.2.2026, 2026-02-14, 14 Feb 2026,
 * 14th February 2026 and February 14 2026. A missing year means this year.
 * Returns null if the text isn't a date.
 */
export function parseDateText(text, today = null) {
  const cleaned = String(text)
    .trim()
    .toLowerCase()
    .replace(/(\d)(st|nd|rd|th)\b/g, '$1')
    .replace(/,/g, ' ')
    .replace(/\s+/g, ' ');
  const thisYear = () => (today ? today.getUTCFullYear() : null);

  let match = cleaned.match(/^(\d{1,2})[/\-.](\d{1,2})(?:[/\-.](\d{2}|\d{4}))?$/);
  if (match) {
    const year = match[3] ? expandYear(match[3]) : thisYear();
    return year === null ? null : makeDate(year, Number(match[2]), Number(match[1]));
  }

  match = cleaned.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (match) return makeDate(Number(match[1]), Number(match[2]), Number(match[3]));

  match = cleaned.match(/^(\d{1,2}) ([a-z]+)(?: (\d{2}|\d{4}))?$/);
  if (match) {
    const month = monthFromName(match[2]);
    const year = match[3] ? expandYear(match[3]) : thisYear();
    return month && year !== null ? makeDate(year, month, Number(match[1])) : null;
  }

  match = cleaned.match(/^([a-z]+) (\d{1,2})(?: (\d{2}|\d{4}))?$/);
  if (match) {
    const month = monthFromName(match[1]);
    const year = match[3] ? expandYear(match[3]) : thisYear();
    return month && year !== null ? makeDate(year, month, Number(match[2])) : null;
  }

  return null;
}

/**
 * Scenario packs write dates relative to the day of play as "$today",
 * "$today+3" or "$today-1". Returns the date, or null if the text isn't a token.
 */
export function resolveDateToken(text, today) {
  if (typeof text !== 'string') return null;
  const match = text.trim().match(/^\$today(?:([+-])(\d+))?$/i);
  if (!match) return null;
  const offset = match[1] ? Number(match[2]) * (match[1] === '-' ? -1 : 1) : 0;
  return addDays(today, offset);
}

// ---------------------------------------------------------------- numbers

/** Round halves to the nearest even number, as Access does for whole-number fields. */
export function roundHalfEven(value) {
  const floor = Math.floor(value);
  const diff = value - floor;
  if (Math.abs(diff - 0.5) < 1e-9) return floor % 2 === 0 ? floor : floor + 1;
  return Math.round(value);
}

function parseNumberText(text, field) {
  let cleaned = text.replace(/\s+/g, '');
  if (field.dataType === 'Currency') cleaned = cleaned.replace(/^£/, '');
  if (/^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(cleaned)) cleaned = cleaned.replace(/,/g, '');
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(cleaned)) return null;
  return Number(cleaned);
}

/** Fit a number to the field's Field Size, or return null if it can't fit. */
function fitNumber(value, field) {
  if (!Number.isFinite(value)) return null;
  if (field.dataType === 'Currency') return Math.round(value * 10000) / 10000;
  const size = field.fieldSize ?? 'Long Integer';
  const range = INTEGER_SIZES[size];
  if (!range) return value; // Single, Double, Decimal keep the fraction
  const whole = roundHalfEven(value);
  return whole >= range[0] && whole <= range[1] ? whole : null;
}

// ---------------------------------------------------------------- converting to field types

const ok = (value) => ({ ok: true, value });
const fail = (message) => ({ ok: false, message });

function parseYesNoText(text) {
  const lower = text.toLowerCase();
  if (['yes', 'true', 'on'].includes(lower)) return true;
  if (['no', 'false', 'off'].includes(lower)) return false;
  if (/^[+-]?\d+(\.\d+)?$/.test(lower)) return Number(lower) !== 0;
  return null;
}

/**
 * Convert text that a person typed into a control bound to `field`.
 * Returns { ok: true, value } or { ok: false, message } with Access's message.
 * Empty text means Null. Text is trimmed and cut to the Field Size, as Access does.
 */
export function convertTyped(raw, field, options = {}) {
  const text = raw === null || raw === undefined ? '' : String(raw).trim();
  if (field.dataType === 'AutoNumber') {
    return fail(`Control can't be edited; it's bound to AutoNumber field '${field.name}'.`);
  }
  if (text === '') {
    return field.dataType === 'Yes/No' ? fail(NULL_YES_NO_MESSAGE) : ok(null);
  }
  switch (field.dataType) {
    case 'Short Text':
    case 'Long Text': {
      const max = field.fieldSize ?? (field.dataType === 'Short Text' ? 255 : 65535);
      return ok(text.slice(0, max));
    }
    case 'Number':
    case 'Currency': {
      const number = parseNumberText(text, field);
      const fitted = number === null ? null : fitNumber(number, field);
      return fitted === null ? fail(INVALID_VALUE_MESSAGE) : ok(fitted);
    }
    case 'Date/Time': {
      const date = parseDateText(text, options.today ?? null);
      return date ? ok(date) : fail(INVALID_VALUE_MESSAGE);
    }
    case 'Yes/No': {
      const value = parseYesNoText(text);
      return value === null ? fail(INVALID_VALUE_MESSAGE) : ok(value);
    }
    default:
      return fail(`This game doesn't know the data type '${field.dataType}'.`);
  }
}

/**
 * Convert a value that wasn't typed (a list choice, a tick, a Default Value)
 * to the field's data type.
 */
export function convertValue(value, field, options = {}) {
  if (typeof value === 'string') return convertTyped(value, field, options);
  if (field.dataType === 'AutoNumber') return convertTyped('', field);
  if (value === null || value === undefined) {
    return field.dataType === 'Yes/No' ? fail(NULL_YES_NO_MESSAGE) : ok(null);
  }
  switch (field.dataType) {
    case 'Short Text':
    case 'Long Text':
      if (typeof value === 'boolean') return ok(value ? '-1' : '0');
      return convertTyped(isDate(value) ? formatDate(value) : String(value), field, options);
    case 'Number':
    case 'Currency': {
      let number = value;
      if (typeof value === 'boolean') number = value ? -1 : 0;
      if (isDate(value)) number = dateToSerial(value);
      const fitted = fitNumber(number, field);
      return fitted === null ? fail(INVALID_VALUE_MESSAGE) : ok(fitted);
    }
    case 'Date/Time':
      if (isDate(value)) return ok(value);
      if (typeof value === 'number') return ok(serialToDate(value));
      return fail(INVALID_VALUE_MESSAGE);
    case 'Yes/No':
      if (typeof value === 'boolean') return ok(value);
      if (typeof value === 'number') return ok(value !== 0);
      return fail(INVALID_VALUE_MESSAGE);
    default:
      return fail(`This game doesn't know the data type '${field.dataType}'.`);
  }
}

// ---------------------------------------------------------------- comparing and showing

/** True if two stored values are the same (used when checking saved records). */
export function valuesEqual(a, b) {
  if (a === null || a === undefined) return b === null || b === undefined;
  if (b === null || b === undefined) return false;
  if (isDate(a) || isDate(b)) return isDate(a) && isDate(b) && a.getTime() === b.getTime();
  return a === b;
}

/** Show a value in a debrief or message. */
export function describeValue(value) {
  if (value === null || value === undefined) return '(empty)';
  if (isDate(value)) return formatDate(value);
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'string') return `"${value}"`;
  return String(value);
}
