// Who this browser tab is playing as. Kept in session storage (SPEC.md 9.4), so a
// refresh keeps the player, and closing the tab forgets them. Nothing here
// identifies the student: just the room code, the generated nickname and a
// random token.

import * as storage from '../ui/storage.js';

const KEY = 'player';

/** { roomCode, nickname, token, room } when in a room, { practice: true } when practising, or null. */
export function currentPlayer() {
  return storage.load(KEY, null);
}

export function savePlayer(player) {
  storage.save(KEY, player);
}

export function forgetPlayer() {
  storage.remove(KEY);
}

export function inRoom(player) {
  return Boolean(player && player.token && player.roomCode);
}
