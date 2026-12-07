// The exam-style estimate for Activity 6 (SPEC.md 4.7).
//
// The real exam marks Activity 6 (Interface and functionality) out of 14 in
// bands: Band 0 = 0, Band 1 = 1-4, Band 2 = 5-7, Band 3 = 8-10, Band 4 = 11-14.
// The game gathers evidence for three of the exam's traits. Each design check
// and each level's queue or questions is tagged with a trait in the pack. The
// fourth trait (functionality) is awarded from how well the rest works, so it
// is the overall mark itself.
//
// Evidence is marked positively, as the exam is: a level earns points for what
// it shows and nothing is taken away for mistakes.
//
// app/exam_marks.py does exactly the same sums on the server. If you change
// one, change the other: tests/test_exam_marks.py checks they agree.

import { DATA_QUALITY_MAX } from './scoring.js';

export const ACTIVITY_MAX = 14;
export const TRAITS = [1, 2, 3];
export const TRAIT_NAMES = {
  1: 'Interface',
  2: 'Criteria and calculations',
  3: 'Validation and automation',
};

// The highest mark in each band. Band 0 is a mark of 0.
const BAND_TOP = [0, 4, 7, 10, 14];

// What each band means, in our own words (not the exam board's).
export const BAND_DESCRIPTORS = [
  'Nothing to credit yet.',
  'Limited: a few parts are there, but most are missing or don\'t work.',
  'Partial: some parts work, but there are clear gaps.',
  'Good: most parts are there and work, with a few gaps.',
  'Thorough: nearly everything is there and works well.',
];

/** The band a mark out of 14 falls in. */
export function bandFor(mark) {
  const band = BAND_TOP.findIndex((top) => mark <= top);
  return band === -1 ? 4 : band;
}

/** A mark out of 14 for the share of the evidence shown (0 to 1). Anything shown earns at least 1. */
export function markFor(fraction) {
  if (fraction <= 0) return 0;
  return Math.min(ACTIVITY_MAX, Math.max(1, Math.floor(ACTIVITY_MAX * fraction + 0.5)));
}

function emptyTraits() {
  return Object.fromEntries(TRAITS.map((trait) => [trait, 0]));
}

/** The most a level can show for each trait: { 1: points, 2: points, 3: points }. */
export function levelTraitMax(level) {
  const maxima = emptyTraits();
  const data = level.queue ?? level.questions ?? {};
  if (data.trait in maxima) maxima[data.trait] += DATA_QUALITY_MAX;
  for (const check of level.designChecks ?? []) {
    if (check.trait in maxima) maxima[check.trait] += check.points;
  }
  for (const trait of TRAITS) maxima[trait] = Math.ceil(maxima[trait]);
  return maxima;
}

/**
 * What one level result shows for each trait, marked positively:
 * { 1: points, 2: points, 3: points }. `result` is what scoreInputLevel() or
 * scoreFormBLevel() returned.
 */
export function levelEvidence(level, result) {
  const shown = emptyTraits();
  const data = level.queue ?? level.questions ?? {};
  if (data.trait in shown) shown[data.trait] += result.dataQuality.positivePoints ?? result.dataQuality.points;
  const checks = new Map((level.designChecks ?? []).map((check) => [check.id, check]));
  for (const check of result.designResults) {
    const trait = checks.get(check.id)?.trait;
    if (trait in shown) shown[trait] += check.earned;
  }
  for (const trait of TRAITS) shown[trait] = Math.round(shown[trait]);
  return shown;
}

/**
 * The Activity 6 estimate.
 * levels: the levels in scope (the room's open levels), from the pack.
 * evidenceByLevel: { levelId: { 1: points, 2: points, 3: points } } for the
 * levels played. Levels not played count as nothing shown yet.
 * Returns { mark, band, max, traits: [{ trait, name, earned, max, mark, band }] }.
 * A trait these levels can't show is left out; the mark is the average of the rest.
 */
export function estimateActivity6(levels, evidenceByLevel) {
  const traits = [];
  for (const trait of TRAITS) {
    const possible = levels.reduce((total, level) => total + levelTraitMax(level)[trait], 0);
    if (possible === 0) continue;
    let earned = 0;
    for (const level of levels) {
      const value = evidenceByLevel[level.id]?.[trait] ?? 0;
      earned += Math.min(value, levelTraitMax(level)[trait]);
    }
    const mark = markFor(earned / possible);
    traits.push({ trait, name: TRAIT_NAMES[trait], earned, max: possible, mark, band: bandFor(mark) });
  }
  if (traits.length === 0) return { mark: 0, band: 0, max: ACTIVITY_MAX, traits: [] };
  const fraction = traits.reduce((total, t) => total + t.earned / t.max, 0) / traits.length;
  const mark = markFor(fraction);
  return { mark, band: bandFor(mark), max: ACTIVITY_MAX, traits };
}
