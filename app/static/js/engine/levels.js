// Playing a whole input-form level: build the queue, run the shift, score it.

import { buildQueue } from './queue.js';
import { runShift } from './shift.js';
import {
  judgeShift, scoreDataQuality, checkDesign, scoreDesign, collectMistakeKeys,
} from './scoring.js';
import { todayDate } from './values.js';

/**
 * Turn a scenario pack's tables (an array) into the engine's database shape:
 * { tables: { tblMember: { fields, rows } } }. Rows are copied.
 */
export function databaseFromPack(pack) {
  const tables = {};
  for (const table of pack.tables) {
    tables[table.name] = {
      fields: table.fields.map((field) => ({ ...field })),
      rows: table.rows.map((row) => ({ ...row })),
    };
  }
  return { tables };
}

export function findLevel(pack, levelId) {
  return pack.levels.find((level) => level.id === levelId) ?? null;
}

/**
 * Score a shift that has already run (for example one the game animated).
 * `shift` is what runShift() or shiftSteps() returned.
 */
export function scoreInputLevel(level, design, database, queueItems, shift, { today = todayDate(), timeMs = null } = {}) {
  const verdicts = judgeShift(level, queueItems, shift, { today, database, design });
  const dataQuality = scoreDataQuality(verdicts);
  const designResults = checkDesign(level, design);
  const designScore = scoreDesign(designResults);
  return {
    levelId: level.id,
    score: dataQuality.points + designScore.points,
    maxScore: dataQuality.max + designScore.max,
    dataQuality,
    design: designScore,
    verdicts,
    designResults,
    mistakeKeys: collectMistakeKeys(verdicts, designResults),
    queue: queueItems,
    requests: shift.requests,
    rows: shift.rows,
    formProblems: shift.formProblems,
    timeMs,
  };
}

/**
 * Play an input-form level (Levels 1-3) with a form design.
 * options: { today, seed, queueItems (to use a fixed queue), timeMs }
 * Returns everything the debrief needs, plus the score out of 100.
 */
export function playInputLevel(level, design, database, options = {}) {
  const today = options.today ?? todayDate();
  const queueItems = options.queueItems ?? buildQueue(level.queue, { seed: options.seed, today });
  const shift = runShift(design, database, queueItems, { today });
  return scoreInputLevel(level, design, database, queueItems, shift, { today, timeMs: options.timeMs ?? null });
}
