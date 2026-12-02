// Keeping a leaderboard up to date.
//
// It listens to the room's live event stream (Server-Sent Events). If the
// stream never works (some school filters block it), it falls back to asking
// for the board every 5 seconds. If the stream drops for a while, it polls
// until the stream reconnects. If nothing gets through it reports "offline"
// and keeps trying quietly (SPEC.md 6 and 9.1).

import { api } from './api.js';

const POLL_MS = 5000;
const FIRST_EVENT_TIMEOUT_MS = 8000;

/**
 * Follow a room's board.
 * handlers: { onBoard(board), onState(state) } where state is
 *   'connecting' | 'live' (stream) | 'polling' | 'offline' | 'missing' (no such room) | 'closed'
 * Returns a function that stops following.
 */
export function followBoard(roomCode, { onBoard, onState }) {
  const code = encodeURIComponent(roomCode);
  let stopped = false;
  let source = null;
  let pollTimer = null;
  let firstEventTimer = null;
  let gotEvent = false;
  let state = null;

  const setState = (next) => {
    if (next !== state) {
      state = next;
      onState?.(next);
    }
  };

  function stop() {
    stopped = true;
    clearTimeout(firstEventTimer);
    clearTimeout(pollTimer);
    pollTimer = null;
    source?.close();
  }

  function show(board, how) {
    onBoard(board);
    if (board.room.status === 'closed') {
      setState('closed');
      stop(); // a closed room never changes again
    } else {
      setState(how);
    }
  }

  async function poll() {
    pollTimer = null;
    if (stopped) return;
    const reply = await api('GET', `/api/rooms/${code}/board`);
    if (stopped) return;
    if (reply.ok) show(reply.data, 'polling');
    else if (reply.status === 404) {
      setState('missing');
      return; // no point asking again
    } else setState('offline');
    if (!stopped) pollTimer = setTimeout(poll, POLL_MS);
  }

  function startPolling() {
    if (!pollTimer && !stopped) poll();
  }

  function giveUpOnStream() {
    clearTimeout(firstEventTimer);
    source?.close();
    source = null;
    startPolling();
  }

  setState('connecting');
  if ('EventSource' in window) {
    source = new EventSource(`/api/rooms/${code}/stream`);
    firstEventTimer = setTimeout(giveUpOnStream, FIRST_EVENT_TIMEOUT_MS);
    source.addEventListener('board', (event) => {
      clearTimeout(firstEventTimer);
      gotEvent = true;
      clearTimeout(pollTimer); // the stream is back, so stop polling
      pollTimer = null;
      show(JSON.parse(event.data), 'live');
    });
    source.addEventListener('error', () => {
      if (stopped) return;
      // Never worked, or the browser has given up: poll from now on.
      if (!gotEvent || source.readyState === EventSource.CLOSED) giveUpOnStream();
      // Otherwise the browser is reconnecting by itself: poll until it does.
      else startPolling();
    });
  } else {
    startPolling();
  }

  return stop;
}
