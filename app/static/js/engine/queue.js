// Building the queue of customer requests for one play of a level.
//
// Each level's pack has a larger pool of requests. Every play picks some of
// them in a random order, so neighbours' screens don't give answers away.
// Requests marked "required" are always included, and every data tag
// (normal, erroneous, extreme) appears at least once.

import { formatDate, resolveDateToken } from './values.js';

export const DATA_TAGS = ['normal', 'erroneous', 'extreme'];

/** A small seeded random number generator (mulberry32), so a seed always gives the same queue. */
export function seededRandom(seed) {
  let hash = 1779033703;
  for (const ch of String(seed)) {
    hash = Math.imul(hash ^ ch.charCodeAt(0), 3432918353);
    hash = (hash << 13) | (hash >>> 19);
  }
  let state = hash >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(list, random) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/** Replace "$today" style tokens in what the temp types with the real date, as dd/mm/yyyy. */
function resolveTyped(typed, today) {
  const date = resolveDateToken(typed, today);
  return date ? formatDate(date) : typed;
}

/** Copy a pool item ready for play: date tokens in typed text become real dates. */
export function resolveItem(item, today) {
  const copy = JSON.parse(JSON.stringify(item));
  for (const entry of copy.entries ?? []) {
    if (typeof entry.typed === 'string') entry.typed = resolveTyped(entry.typed, today);
  }
  return copy;
}

/** Every item in the pool, in pack order (used by tests and the debrief). */
export function resolveWholePool(queueDef, today) {
  return queueDef.pool.map((item) => resolveItem(item, today));
}

/**
 * Pick and order the requests for one play.
 * options: { seed, today, size } (size defaults to the pack's queue size)
 */
export function buildQueue(queueDef, { seed = Date.now(), today, size } = {}) {
  const pool = queueDef.pool;
  const target = Math.min(size ?? queueDef.size ?? pool.length, pool.length);
  const random = seededRandom(seed);

  const chosen = pool.filter((item) => item.required);
  const optional = shuffle(pool.filter((item) => !item.required), random);

  for (const tag of DATA_TAGS) {
    if (!chosen.some((item) => item.tag === tag)) {
      const pick = optional.find((item) => item.tag === tag);
      if (pick) chosen.push(pick);
    }
  }
  for (const item of optional) {
    if (chosen.length >= target) break;
    if (!chosen.includes(item)) chosen.push(item);
  }

  const ordered = shuffle(chosen, random);
  // Don't start with a special event: let the student see their form work first.
  if (ordered.length > 1 && ordered[0].event) [ordered[0], ordered[1]] = [ordered[1], ordered[0]];
  return ordered.map((item) => resolveItem(item, today));
}
