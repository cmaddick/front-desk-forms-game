// The debrief after a shift: the score, what happened to each customer, the
// records that ended up in the table (bad ones marked), the good customers who
// were turned away, and the design checks.

import { h, replaceChildren } from './dom.js';
import { displayValue } from './formView.js';
import {
  TRAITS, TRAIT_NAMES, BAND_DESCRIPTORS, levelTraitMax, markFor, bandFor,
} from '../engine/index.js';

const OUTCOMES = {
  saved: { label: 'Saved correctly', good: true },
  blocked: { label: 'Blocked, as it should be', good: true },
  savedWrong: { label: 'Saved with wrong data', good: false },
  overwritten: { label: 'Saved, then typed over', good: false },
  wronglyRejected: { label: 'Turned away, but should have been saved', good: false },
  letIn: { label: 'Let in, but should have been blocked', good: false },
  existingChanged: { label: 'An existing record was changed', good: false },
  walkOff: { label: 'Walked off part-way (bound-form limitation)', good: null },
  answered: { label: 'Answered correctly', good: true },
  wrongAnswer: { label: 'Given the wrong answer', good: false },
  noAnswer: { label: 'The form couldn\'t answer', good: false },
};

function spoken(value) {
  return value === null || value === undefined || value === '' ? '(nothing)' : displayValue(value);
}

/** Form B levels: each question, what the form said and the right answer. */
function answersTable(result) {
  return h('div', { class: 'datasheet-scroll' }, h('table', { class: 'datasheet' },
    h('thead', {}, h('tr', {}, ['Check', 'Question', 'The form said', 'Right answer'].map((t) => h('th', { scope: 'col' }, t)))),
    h('tbody', {}, result.verdicts.map((v) => h('tr', { class: [!v.correct && 'row-bad'] },
      h('td', { class: 'row-status' }, mark(v.correct), v.correct ? ' Right' : ' Wrong'),
      h('td', { class: 'wrap' }, v.customerSays),
      h('td', {}, v.outcome === 'noAnswer' ? '(couldn\'t tell)' : spoken(v.formAnswer)),
      h('td', {}, spoken(v.truth)))))));
}

function mark(good) {
  if (good === true) return h('span', { class: 'mark mark-good', attrs: { role: 'img', 'aria-label': 'Right' } }, '✓');
  if (good === false) return h('span', { class: 'mark mark-bad', attrs: { role: 'img', 'aria-label': 'Wrong' } }, '✗');
  return h('span', { class: 'mark mark-note', attrs: { role: 'img', 'aria-label': 'Note' } }, '!');
}

export function formatTime(ms) {
  if (ms === null || ms === undefined) return '–';
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function customerItem(verdict) {
  const outcome = OUTCOMES[verdict.outcome] ?? { label: verdict.outcome, good: verdict.correct };
  const good = verdict.outcome === 'walkOff' ? null : verdict.correct;
  const text = good === true ? null : verdict.explanation;
  return h('li', { class: ['verdict', good === true && 'v-good', good === false && 'v-bad', good === null && 'v-note'] },
    mark(good),
    h('div', {},
      h('div', { class: 'verdict-outcome' }, outcome.label, verdict.tag ? h('span', { class: 'tag' }, `${verdict.tag} data`) : null),
      verdict.customerSays ? h('div', { class: 'verdict-quote' }, `“${verdict.customerSays}”`) : null,
      text ? h('div', { class: 'verdict-why' }, text) : null));
}

function recordsTable(result, fields, tableName) {
  const byRequest = new Map(result.verdicts.filter((v) => v.requestId).map((v) => [v.requestId, v]));
  const rows = result.rows.filter((row) => row.writer !== null);
  if (rows.length === 0) return h('p', { class: 'empty' }, `Nothing reached ${tableName} during the shift.`);
  return h('div', { class: 'datasheet-scroll' }, h('table', { class: 'datasheet' },
    h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Check'), fields.map((f) => h('th', { scope: 'col' }, f)))),
    h('tbody', {}, rows.map((row) => {
      const verdict = byRequest.get(row.writer);
      let status = { good: true, text: 'Correct' };
      if (row.existing) status = { good: false, text: 'Old record changed' };
      else if (verdict?.outcome === 'walkOff') status = { good: null, text: 'Half-finished' };
      else if (verdict && !verdict.correct) status = { good: false, text: verdict.outcome === 'letIn' ? 'Should not be here' : 'Wrong data' };
      const wrongFields = new Set((verdict?.fieldProblems ?? []).map((p) => p.field));
      return h('tr', { class: [status.good === false && 'row-bad', status.good === null && 'row-note'] },
        h('td', { class: 'row-status' }, mark(status.good), ` ${status.text}`),
        fields.map((f) => h('td', { class: [wrongFields.has(f) && 'cell-bad'] }, displayValue(row.values[f]))));
    }))));
}

/** What this level still has to show for one trait: the data part if it wasn't perfect, and the checks not passed. */
function stillToShow(level, result, trait) {
  const gaps = [];
  const data = level.queue ?? level.questions;
  if (data?.trait === trait) {
    const scored = result.verdicts.filter((v) => v.scored && v.outcome !== 'existingChanged');
    const missed = scored.filter((v) => !v.correct).length;
    if (missed > 0) gaps.push(`${missed} of ${scored.length} customers weren't handled correctly`);
  }
  const traitOf = new Map((level.designChecks ?? []).map((check) => [check.id, check.trait]));
  for (const check of result.designResults) {
    if (!check.passed && traitOf.get(check.id) === trait) gaps.push(check.label);
  }
  return gaps;
}

/**
 * The exam-style mark: what this level shows towards each Activity 6 trait,
 * and the overall estimate from the student's best results (SPEC.md 4.7).
 */
export function examMarkSection(level, result, estimate, estimateNote) {
  const maxima = levelTraitMax(level);
  const traits = TRAITS.filter((trait) => maxima[trait] > 0);
  return h('section', { class: 'exam-mark', attrs: { 'aria-labelledby': 'debrief-exam' } },
    h('h3', { id: 'debrief-exam' }, 'Exam-style mark'),
    h('p', { class: 'note' }, 'In the exam, Activity 6 (Interface and functionality) is marked out of 14 in four bands, by what your forms show. Nothing is taken away for mistakes. This level gives evidence for:'),
    h('table', { class: 'exam-traits' },
      h('thead', {}, h('tr', {}, ['Trait', 'This level', 'Band', 'Still to show'].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, traits.map((trait) => {
        const earned = result.traits?.[trait] ?? 0;
        const mark = markFor(earned / maxima[trait]);
        const gaps = stillToShow(level, result, trait);
        return h('tr', {},
          h('th', { scope: 'row' }, `${trait}. ${TRAIT_NAMES[trait]}`),
          h('td', { class: 'exam-points' }, `${earned} / ${maxima[trait]}`),
          h('td', { class: 'exam-band' }, `Band ${bandFor(mark)}`, h('div', { class: 'exam-descriptor' }, BAND_DESCRIPTORS[bandFor(mark)])),
          h('td', { class: 'wrap' }, gaps.length === 0 ? 'Nothing: it\'s all there.' : gaps.join('; ')));
      }))),
    estimate ? activityEstimate(estimate, estimateNote) : null);
}

/** The overall Activity 6 estimate: a mark out of 14, its band and each trait's band. */
export function activityEstimate(estimate, note = null) {
  return h('div', { class: 'exam-estimate' },
    h('p', { class: 'exam-estimate-mark' },
      h('strong', {}, `Activity 6 estimate: ${estimate.mark} / ${estimate.max} (Band ${estimate.band})`),
      ` ${BAND_DESCRIPTORS[estimate.band]}`),
    estimate.traits.length ? h('p', { class: 'note' }, estimate.traits.map((t) => `${t.name}: Band ${t.band}`).join(' · ')) : null,
    note ? h('p', { class: 'note' }, note) : null);
}

/**
 * Show the debrief.
 * options: { level, result, best, tableFields, onRebuild(), onReplay(), onNextLevel (null if none yet), formLocked,
 *            estimate (the Activity 6 estimate from examMarks.js), estimateNote,
 *            scoreStatus and resultsDownload (elements to show, or null) }
 */
export function renderDebrief(root, {
  level, result, best, tableFields, onRebuild, onReplay, nextLevelNote, scoreStatus = null, onLeaderboard = null, onNextLevel = null,
  formLocked = false, estimate = null, estimateNote = null, resultsDownload = null,
}) {
  const scored = result.verdicts.filter((v) => v.scored);
  const right = scored.filter((v) => v.correct).length;
  const turnedAway = result.verdicts.filter((v) => ['wronglyRejected', 'overwritten'].includes(v.outcome));
  const formB = level.formStyle === 'formB';

  replaceChildren(root, h('div', { class: 'debrief' },
    h('h2', {}, `Debrief: Level ${level.number}, ${level.title}`),
    h('div', { class: 'score-cards' },
      h('div', { class: 'score-card total' }, h('div', { class: 'score-label' }, 'Score'), h('div', { class: 'score-value' }, `${result.score}`, h('span', {}, ` / ${result.maxScore}`))),
      h('div', { class: 'score-card' }, h('div', { class: 'score-label' }, 'Data quality'), h('div', { class: 'score-value' }, `${result.dataQuality.points}`, h('span', {}, ` / ${result.dataQuality.max}`))),
      h('div', { class: 'score-card' }, h('div', { class: 'score-label' }, 'Design'), h('div', { class: 'score-value' }, `${result.design.points}`, h('span', {}, ` / ${result.design.max}`))),
      h('div', { class: 'score-card' }, h('div', { class: 'score-label' }, 'Time'), h('div', { class: 'score-value small' }, formatTime(result.timeMs))),
      h('div', { class: 'score-card' }, h('div', { class: 'score-label' }, 'Your best'), h('div', { class: 'score-value small' }, best === null ? '–' : `${best} / 100`)),
      estimate ? h('div', { class: 'score-card' }, h('div', { class: 'score-label' }, 'Exam estimate'),
        h('div', { class: 'score-value small' }, `${estimate.mark} / ${estimate.max}, Band ${estimate.band}`)) : null),
    h('div', { class: 'debrief-actions' },
      h('button', { type: 'button', class: 'button primary', onclick: onRebuild }, formLocked ? '◀ View your form' : '◀ Back to Design View'),
      h('button', { type: 'button', class: 'button', onclick: onReplay }, 'Run another shift with new customers'),
      onLeaderboard ? h('button', { type: 'button', class: 'button', onclick: onLeaderboard }, 'Leaderboard') : null,
      h('button', { type: 'button', class: 'button', disabled: !onNextLevel, onclick: onNextLevel, attrs: { title: onNextLevel ? null : nextLevelNote } }, 'Next level ▶'),
      !onNextLevel && nextLevelNote ? h('span', { class: 'note' }, nextLevelNote) : null,
      resultsDownload),
    scoreStatus,
    formLocked ? h('p', { class: 'notice locked-note' }, '✓ Full marks! Your form for this level is now locked, so it can\'t be changed. You can still look at it in Design View and run more shifts.') : null,

    h('div', { class: 'debrief-columns' },
      h('section', { attrs: { 'aria-labelledby': 'debrief-customers' } },
        h('h3', { id: 'debrief-customers' }, formB
          ? `The customers: ${right} of ${scored.length} answered correctly`
          : `The customers: ${right} of ${scored.length} handled correctly`),
        h('ol', { class: 'verdicts' }, result.verdicts.map(customerItem))),
      h('div', {},
        formB ? h('section', { attrs: { 'aria-labelledby': 'debrief-answers' } },
          h('h3', { id: 'debrief-answers' }, 'What the form told each customer'),
          answersTable(result)) : null,
        formB ? null : h('section', { attrs: { 'aria-labelledby': 'debrief-records' } },
          h('h3', { id: 'debrief-records' }, `Records in ${level.recordSource} after the shift`),
          recordsTable(result, tableFields, level.recordSource)),
        formB ? null : h('section', { attrs: { 'aria-labelledby': 'debrief-turned-away' } },
          h('h3', { id: 'debrief-turned-away' }, 'Good customers who were turned away'),
          turnedAway.length === 0
            ? h('p', { class: 'empty' }, 'None: every good record was saved.')
            : h('ul', { class: 'verdicts' }, turnedAway.map(customerItem))),
        h('section', { attrs: { 'aria-labelledby': 'debrief-design' } },
          h('h3', { id: 'debrief-design' }, `Your design: ${result.design.points} of ${result.design.max} points`),
          h('ul', { class: 'checks' }, result.designResults.map((check) => h('li', { class: ['check', check.passed ? 'v-good' : 'v-bad'] },
            mark(check.passed),
            h('div', {},
              h('div', { class: 'check-label' }, `${check.label} `, h('span', { class: 'points' }, `${check.earned} / ${check.points}`)),
              check.passed ? null : h('div', { class: 'verdict-why' }, check.explanation),
              check.bonus ? h('div', { class: 'check-bonus' }, check.bonus) : null))))))),
    examMarkSection(level, result, estimate, estimateNote)));
}
