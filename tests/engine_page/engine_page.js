// Loads the engine and the default scenario pack for the pytest browser tests.
// Tests call these helpers through page.evaluate().

import * as engine from '../../app/static/js/engine/index.js';
import * as designModel from '../../app/static/js/ui/designModel.js';
import * as macroModel from '../../app/static/js/ui/macroModel.js';

/** Turn engine values into plain JSON for Python: dates become "dd/mm/yyyy". */
function plain(value) {
  if (value instanceof Date) return engine.formatDate(value);
  if (Array.isArray(value)) return value.map(plain);
  if (value instanceof Map) return Object.fromEntries([...value].map(([k, v]) => [String(k), plain(v)]));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));
  }
  return value;
}

/** Turn values from Python into engine values: { "$date": "2026-12-02" } becomes a date. */
function revive(value) {
  if (Array.isArray(value)) return value.map(revive);
  if (value && typeof value === 'object') {
    if (typeof value.$date === 'string') {
      const [y, m, d] = value.$date.split('-').map(Number);
      return engine.makeDate(y, m, d);
    }
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, revive(v)]));
  }
  return value;
}

/** Run fn and return { ok, value } or { ok: false, message, kind } for engine errors. */
function attempt(fn) {
  try {
    return { ok: true, value: plain(fn()) };
  } catch (error) {
    if (error instanceof engine.ExpressionError || error instanceof engine.MacroError) {
      return { ok: false, message: error.message, kind: error.kind ?? 'macro' };
    }
    throw error;
  }
}

const response = await fetch('../../scenarios/cliffside.json');
const pack = await response.json();

window.engine = engine;
window.designModel = designModel;
window.macroModel = macroModel;
window.pack = pack;
window.plain = plain;
window.revive = revive;
window.attempt = attempt;
window.engineReady = true;
