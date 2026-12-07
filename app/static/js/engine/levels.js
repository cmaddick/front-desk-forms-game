// Playing a whole input-form level: build the queue, run the shift, score it.

import { buildQueue } from './queue.js';
import { runShift } from './shift.js';
import {
  judgeShift, scoreDataQuality, checkDesign, scoreDesign, collectMistakeKeys, scoreQuestions,
} from './scoring.js';
import { runQuestions, judgeQuestions } from './questions.js';
import { levelEvidence } from './examMarks.js';
import { todayDate, makeDate } from './values.js';

/**
 * Turn a scenario pack's tables (an array) into the engine's database shape:
 * { tables: { tblMember: { fields, rows } } }. Rows are copied, and Date/Time
 * values (written "2026-11-18" in the pack) become engine dates.
 */
export function databaseFromPack(pack) {
  const tables = {};
  for (const table of pack.tables) {
    const dateFields = table.fields.filter((field) => field.dataType === 'Date/Time').map((field) => field.name);
    tables[table.name] = {
      fields: table.fields.map((field) => ({ ...field })),
      rows: table.rows.map((row) => {
        const copy = { ...row };
        for (const name of dateFields) {
          const match = typeof copy[name] === 'string' ? copy[name].match(/^(\d{4})-(\d{2})-(\d{2})$/) : null;
          if (match) copy[name] = makeDate(Number(match[1]), Number(match[2]), Number(match[3]));
        }
        return copy;
      }),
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
  const result = {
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
  result.traits = levelEvidence(level, result); // evidence for the exam-style estimate
  return result;
}

/**
 * Score a Form B level (Levels 4 and 5) whose questions have been answered.
 * `run` is what runQuestions() or questionSteps() returned.
 */
export function scoreFormBLevel(level, design, items, run, { timeMs = null } = {}) {
  const verdicts = judgeQuestions(level, items, run);
  const dataQuality = scoreQuestions(verdicts);
  const designResults = checkDesign(level, design);
  const designScore = scoreDesign(designResults);
  const result = {
    levelId: level.id,
    score: dataQuality.points + designScore.points,
    maxScore: dataQuality.max + designScore.max,
    dataQuality,
    design: designScore,
    verdicts,
    designResults,
    mistakeKeys: collectMistakeKeys(verdicts, designResults),
    queue: items,
    requests: run.requests,
    rows: [],
    formProblems: [],
    timeMs,
  };
  result.traits = levelEvidence(level, result); // evidence for the exam-style estimate
  return result;
}

/** Play a Form B level straight through. options: { today, seed, items, timeMs } */
export function playFormBLevel(level, design, database, options = {}) {
  const today = options.today ?? todayDate();
  const items = options.items ?? buildQueue(level.questions, { seed: options.seed, today });
  const run = runQuestions(level, design, database, items, { today });
  return scoreFormBLevel(level, design, items, run, { timeMs: options.timeMs ?? null });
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
