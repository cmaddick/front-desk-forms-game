// Sending level results to the leaderboard.
//
// A result is put in a queue (session storage) and sent straight away. If the
// server can't be reached it stays queued and is retried quietly in the
// background, so a dropped connection never loses a score (SPEC.md 6).

import { api, errorMessage } from './api.js';
import * as storage from '../ui/storage.js';

const KEY = 'pendingScores';
const RETRY_MS = 15000;
const listeners = new Set();
let timer = null;
let sending = null; // the send in progress (a promise), or null

function pending() {
  return storage.load(KEY, []);
}

function setPending(list) {
  storage.save(KEY, list);
}

/** Be told what happens to each result: fn({ id, state: 'sent'|'queued'|'refused', message, counts }). */
export function onScoreUpdate(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function tell(update) {
  for (const fn of listeners) fn(update);
}

/** Queue a result and try to send it. Returns its id. */
export function submitScore(token, result) {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const entry = {
    id,
    body: {
      token,
      level: result.levelId,
      score: result.score,
      timeMs: Math.max(0, Math.round(result.timeMs ?? 0)),
      mistakeKeys: result.mistakeKeys ?? [],
      traits: result.traits ?? {}, // points shown for each exam trait (SPEC.md 4.7)
    },
  };
  setPending([...pending(), entry]);
  sendPending();
  return id;
}

/**
 * Try to send everything in the queue. Resolves when this try is over, so a
 * caller can wait for it (the results download does). If a try is already
 * running, you get that one rather than a second.
 */
export function sendPending() {
  if (!sending) sending = sendQueue().finally(() => { sending = null; });
  return sending;
}

async function sendQueue() {
  for (const entry of pending()) {
    const reply = await api('POST', '/api/scores', entry.body);
    const retryLater = reply.offline || reply.status === 429 || reply.status >= 500;
    if (retryLater) {
      tell({ id: entry.id, state: 'queued', message: reply.offline ? null : errorMessage(reply) });
      break; // keep the order: try again later from here
    }
    setPending(pending().filter((other) => other.id !== entry.id));
    if (reply.ok) tell({ id: entry.id, state: 'sent', counts: reply.data?.counts !== false });
    else tell({ id: entry.id, state: 'refused', message: errorMessage(reply) });
  }
}

/** Start the quiet background retries. */
export function startRetrying() {
  if (timer) return;
  timer = setInterval(() => { if (pending().length) sendPending(); }, RETRY_MS);
  window.addEventListener('online', () => sendPending());
  if (pending().length) sendPending();
}

export function pendingCount() {
  return pending().length;
}
