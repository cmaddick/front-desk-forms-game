// The projector leaderboard: /board/<room code>. It follows the room live and
// shows "Final results" when the teacher freezes the room.

import { followBoard } from './net/boardClient.js';
import { renderLeaderboard } from './ui/leaderboardView.js';

const holder = document.getElementById('board');
const roomCode = holder.dataset.room;
document.getElementById('join-address').textContent = window.location.host;

let board = null;
let state = 'connecting';
let tab = 'overall';

function draw() {
  renderLeaderboard(holder, board, { state, tab, big: true, onTab: (next) => { tab = next; draw(); } });
}

document.getElementById('fullscreen').addEventListener('click', () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen?.();
});

draw();
followBoard(roomCode, {
  onBoard: (next) => { board = next; draw(); },
  onState: (next) => { state = next; draw(); },
});
document.body.dataset.ready = 'true';
