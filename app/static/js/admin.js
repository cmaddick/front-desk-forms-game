// The teacher's dashboard (SPEC.md 7): log in, create rooms, run a room
// (freeze, reopen, close, clear, settings), moderate players and scores,
// export results and see the most common mistakes.

import { h, replaceChildren } from './ui/dom.js';
import { api, errorMessage } from './net/api.js';
import { messageBox, confirmBox, panelDialog } from './ui/dialogs.js';
import { formatTime } from './ui/debrief.js';
import { renderLeaderboard } from './ui/leaderboardView.js';
import { followBoard } from './net/boardClient.js';

const root = document.getElementById('admin');
const logoutButton = document.getElementById('logout');
const POLL_MS = 5000;

const state = {
  session: null, // { loggedIn, configured, levels, defaultAttemptMode }
  pollTimer: null,
  stopBoard: null,
};

const STATUS_TEXT = { open: 'Open', frozen: 'Frozen (final results)', closed: 'Closed' };

function levelName(id) {
  const level = state.session.levels.find((l) => l.id === id);
  return level ? `Level ${level.number}` : id;
}

/** "L1" for Level 1: for column headings where space is short. */
function shortLevelName(id) {
  const level = state.session.levels.find((l) => l.id === id);
  return level ? `L${level.number}` : id;
}

function when(iso) {
  const date = new Date(iso);
  return date.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function stopUpdates() {
  clearTimeout(state.pollTimer);
  state.pollTimer = null;
  state.stopBoard?.();
  state.stopBoard = null;
}

/** Call the admin API. Goes back to the login form if the session has ended. */
async function adminApi(method, path, body) {
  const reply = await api(method, path, body);
  if (reply.status === 401 && path !== '/api/admin/login') {
    stopUpdates();
    state.session.loggedIn = false;
    showLogin('Your login has ended. Please log in again.');
  }
  return reply;
}

async function report(reply) {
  if (!reply.ok && reply.status !== 401) await messageBox(errorMessage(reply), { title: 'Front Desk', type: 'Warning!' });
  return reply.ok;
}

// ---------------------------------------------------------------- login

function showLogin(note = '') {
  stopUpdates();
  logoutButton.hidden = true;
  if (!state.session.configured) {
    replaceChildren(root, h('div', { class: 'admin-narrow' },
      h('h1', {}, 'Teacher dashboard'),
      h('div', { class: 'notice' },
        h('p', {}, 'No admin password has been set up yet.'),
        h('ol', {},
          h('li', {}, 'Run ', h('code', {}, 'python manage.py hash-password'), ' and choose a password.'),
          h('li', {}, 'Put the result in the ', h('code', {}, 'ADMIN_PASSWORD_HASH'), ' environment variable.'),
          h('li', {}, 'Restart the app and reload this page.')))));
    return;
  }
  const password = h('input', { id: 'password', type: 'password', autocomplete: 'current-password', required: true });
  const error = h('p', { class: 'join-error', attrs: { role: 'alert' } }, note);
  const submit = h('button', { type: 'submit', class: 'button primary' }, 'Log in');
  replaceChildren(root, h('div', { class: 'admin-narrow' },
    h('h1', {}, 'Teacher dashboard'),
    h('form', {
      class: 'join-form',
      onsubmit: async (event) => {
        event.preventDefault();
        submit.disabled = true;
        const reply = await adminApi('POST', '/api/admin/login', { password: password.value });
        submit.disabled = false;
        if (reply.ok) {
          state.session.loggedIn = true;
          showRooms();
        } else {
          error.textContent = errorMessage(reply);
          password.select();
        }
      },
    },
    h('label', { class: 'join-label', attrs: { for: 'password' } }, 'Admin password'),
    password,
    error,
    submit)));
  password.focus();
}

// ---------------------------------------------------------------- rooms

function levelChoices(name, chosen) {
  return h('fieldset', { class: 'admin-fieldset' },
    h('legend', {}, 'Open levels'),
    state.session.levels.map((level) => h('label', { class: 'admin-check' },
      h('input', { type: 'checkbox', name, value: level.id, checked: chosen.includes(level.id) }),
      ` Level ${level.number}: ${level.title}`)));
}

function attemptChoices(name, chosen) {
  return h('fieldset', { class: 'admin-fieldset' },
    h('legend', {}, 'Which score counts'),
    [['best', 'Best attempt'], ['first', 'First attempt only']].map(([value, label]) => h('label', { class: 'admin-check' },
      h('input', { type: 'radio', name, value, checked: chosen === value }), ` ${label}`)));
}

function readChoices(form, levelsName, modeName) {
  return {
    openLevels: [...form.querySelectorAll(`input[name="${levelsName}"]:checked`)].map((input) => input.value),
    attemptMode: form.querySelector(`input[name="${modeName}"]:checked`)?.value,
  };
}

async function showRooms() {
  stopUpdates();
  logoutButton.hidden = false;
  const reply = await adminApi('GET', '/api/admin/rooms');
  if (!reply.ok) return;

  const createForm = h('form', {
    class: 'admin-card',
    onsubmit: async (event) => {
      event.preventDefault();
      const created = await adminApi('POST', '/api/admin/rooms', readChoices(createForm, 'new-levels', 'new-mode'));
      if (await report(created)) showRoom(created.data.room.code);
    },
  },
  h('h2', {}, 'Create a room'),
  h('div', { class: 'admin-columns' },
    levelChoices('new-levels', state.session.levels.map((l) => l.id)),
    attemptChoices('new-mode', state.session.defaultAttemptMode)),
  h('button', { type: 'submit', class: 'button primary' }, 'Create room'));

  const rooms = reply.data.rooms;
  replaceChildren(root, h('div', { class: 'admin-wide' },
    h('h1', {}, 'Teacher dashboard'),
    createForm,
    h('section', { class: 'admin-card' },
      h('h2', {}, 'Your rooms'),
      rooms.length === 0 ? h('p', { class: 'empty' }, 'No rooms yet.') : h('table', { class: 'admin-table' },
        h('thead', {}, h('tr', {}, ['Code', 'Status', 'Players', 'Levels', 'Created', 'Closes', ''].map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, rooms.map((room) => h('tr', {},
          h('td', { class: 'room-code-cell' }, room.code),
          h('td', {}, STATUS_TEXT[room.status]),
          h('td', {}, String(room.players)),
          h('td', {}, room.openLevels.map(levelName).join(', ')),
          h('td', {}, when(room.createdAt)),
          h('td', {}, when(room.expiresAt)),
          h('td', {}, h('button', { type: 'button', class: 'button small', onclick: () => showRoom(room.code), attrs: { 'aria-label': `Open room ${room.code}` } }, 'Open')))))))));
}

// ---------------------------------------------------------------- one room

async function showRoom(code) {
  stopUpdates();
  const reply = await adminApi('GET', `/api/admin/rooms/${encodeURIComponent(code)}`);
  if (!(await report(reply))) return;
  let detail = reply.data;

  const header = h('div', { class: 'room-header' });
  const mistakes = h('section', { class: 'admin-card', attrs: { 'aria-labelledby': 'mistakes-heading' } });
  const players = h('section', { class: 'admin-card', attrs: { 'aria-labelledby': 'players-heading' } });
  const scores = h('section', { class: 'admin-card', attrs: { 'aria-labelledby': 'scores-heading' } });
  const boardHolder = h('div', {});
  const settings = h('form', { class: 'admin-card' });

  replaceChildren(root, h('div', { class: 'admin-wide' },
    h('button', { type: 'button', class: 'button', onclick: () => showRooms() }, '◀ All rooms'),
    header,
    h('div', { class: 'admin-room-columns' },
      h('div', {}, mistakes, players, scores),
      h('div', {}, h('section', { class: 'admin-card' }, boardHolder), settings))));

  const refresh = async () => {
    const next = await adminApi('GET', `/api/admin/rooms/${encodeURIComponent(code)}`);
    if (next.ok) {
      detail = next.data;
      drawData();
    }
  };

  function drawData() {
    drawHeader(header, detail, refresh, code);
    drawMistakes(mistakes, detail);
    drawPlayers(players, detail, refresh);
    drawScores(scores, detail, refresh);
  }

  drawData();
  drawSettings(settings, detail, refresh);

  // The live board, as students see it.
  let board = null;
  let boardState = 'connecting';
  let tab = 'overall';
  const drawBoard = () => renderLeaderboard(boardHolder, board, { state: boardState, tab, onTab: (next) => { tab = next; drawBoard(); } });
  drawBoard();
  state.stopBoard = followBoard(code, {
    onBoard: (next) => { board = next; drawBoard(); },
    onState: (next) => { boardState = next; drawBoard(); },
  });

  // Keep the lists up to date while the teacher watches.
  const poll = async () => {
    await refresh();
    state.pollTimer = setTimeout(poll, POLL_MS);
  };
  state.pollTimer = setTimeout(poll, POLL_MS);
}

function drawHeader(holder, detail, refresh, code) {
  const { room } = detail;
  const act = async (action, question) => {
    if (question && !(await confirmBox(question))) return;
    await report(await adminApi('PATCH', `/api/admin/rooms/${encodeURIComponent(code)}`, { action }));
    refresh();
  };
  replaceChildren(holder,
    h('div', {},
      h('h1', {}, 'Room ', h('span', { class: 'room-code-big' }, room.code)),
      h('p', { class: ['room-status', `room-${room.status}`] }, STATUS_TEXT[room.status],
        ` · ${room.attemptMode === 'first' ? 'first attempt only' : 'best attempt counts'}`,
        ` · closes ${when(room.expiresAt)}`)),
    h('div', { class: 'room-actions' },
      h('a', { class: 'button primary', href: `/board/${room.code}`, target: '_blank', rel: 'noopener' }, 'Show the board full screen'),
      room.status === 'open'
        ? h('button', { type: 'button', class: 'button', onclick: () => act('freeze') }, 'Freeze (final results)')
        : h('button', { type: 'button', class: 'button', onclick: () => act('reopen') }, 'Reopen'),
      room.status !== 'closed'
        ? h('button', { type: 'button', class: 'button', onclick: () => act('close', `Close room ${room.code}? Students won't be able to join or send scores, and the board stops updating.`) }, 'Close room')
        : null,
      h('button', { type: 'button', class: 'button', onclick: () => act('clear', `Clear every score in room ${room.code}? Players stay in the room. This can't be undone.`) }, 'Clear scores'),
      h('a', { class: 'button', href: `/api/admin/rooms/${room.code}/export.csv`, download: `frontdesk-${room.code}.csv` }, 'Export CSV')));
}

function drawMistakes(holder, detail) {
  const levels = Object.keys(detail.mistakes);
  replaceChildren(holder,
    h('h2', { id: 'mistakes-heading' }, 'Most common mistakes'),
    h('p', { class: 'note' }, 'From each player\'s first attempt at a level.'),
    levels.length === 0 ? h('p', { class: 'empty' }, 'No mistakes recorded yet.') : levels.sort().map((level) => h('div', {},
      h('h3', {}, levelName(level)),
      h('ol', { class: 'mistake-list' }, detail.mistakes[level].slice(0, 8).map((m) => h('li', {},
        h('strong', {}, `${m.count} of ${m.of}`), ` ${m.label}`))))));
}

function drawPlayers(holder, detail, refresh) {
  const counted = new Map();
  for (const score of detail.scores.filter((s) => s.counts)) {
    counted.set(`${score.playerId}:${score.level}`, score.score);
  }
  const levels = detail.room.openLevels;
  // Each player's points and exam-style Activity 6 estimate (SPEC.md 4.7).
  const estimates = new Map((detail.estimates ?? []).map((e) => [e.nickname, e]));
  const traitBands = (estimate) => (estimate?.traits ?? []).map((t) => `${t.name}: Band ${t.band}`).join(', ');
  replaceChildren(holder,
    h('h2', { id: 'players-heading' }, `Players (${detail.players.length})`),
    detail.players.length === 0 ? null : h('p', { class: 'note' },
      `Exam: an exam-style Activity 6 estimate out of ${detail.estimateMax ?? 14} and its band, from the scores that count on the open levels. Levels not played count as nothing shown. Hover over it to see each trait's band. The CSV export has the details.`),
    detail.players.length === 0 ? h('p', { class: 'empty' }, `Nobody has joined yet. Students go to this site and type ${detail.room.code}.`) : h('div', { class: 'admin-scroll' }, h('table', { class: 'admin-table players-table' },
      h('thead', {}, h('tr', {},
        h('th', { scope: 'col' }, 'Nickname'),
        // Short headings (L1, L2...) so the table fits beside the board at 1366 × 768.
        levels.map((level) => h('th', { scope: 'col', attrs: { title: levelName(level) } },
          h('span', { attrs: { 'aria-hidden': 'true' } }, shortLevelName(level)),
          h('span', { class: 'visually-hidden' }, levelName(level)))),
        h('th', { scope: 'col' }, `Exam / ${detail.estimateMax ?? 14}`),
        h('th', { scope: 'col' }, h('span', { class: 'visually-hidden' }, 'Actions')))),
      h('tbody', {}, detail.players.map((player) => h('tr', {},
        h('td', { class: 'nowrap' }, player.nickname),
        levels.map((level) => h('td', {}, String(counted.get(`${player.id}:${level}`) ?? '–'))),
        h('td', { class: 'nowrap', attrs: { title: traitBands(estimates.get(player.nickname)) || null } },
          `${estimates.get(player.nickname)?.mark ?? 0}, Band ${estimates.get(player.nickname)?.band ?? 0}`),
        h('td', { class: 'row-actions' },
          h('button', { type: 'button', class: 'button small', onclick: () => renamePlayer(player, detail.room.code, refresh), attrs: { 'aria-label': `Rename ${player.nickname}` } }, 'Rename'),
          h('button', {
            type: 'button',
            class: 'button small',
            attrs: { 'aria-label': `Remove ${player.nickname}` },
            onclick: async () => {
              if (!(await confirmBox(`Remove ${player.nickname} from the room? Their scores leave the board and they can't send more.`))) return;
              await report(await adminApi('DELETE', `/api/admin/players/${player.id}`));
              refresh();
            },
          }, 'Remove'))))))));
}

function drawScores(holder, detail, refresh) {
  replaceChildren(holder,
    h('h2', { id: 'scores-heading' }, `Scores (${detail.scores.length})`),
    detail.scores.length === 0 ? h('p', { class: 'empty' }, 'No scores yet.') : h('div', { class: 'admin-scroll' }, h('table', { class: 'admin-table' },
      h('thead', {}, h('tr', {}, ['Nickname', 'Level', 'Score', 'Time', 'Attempt', 'Sent', ''].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, detail.scores.map((score) => h('tr', { class: [score.counts && 'counts'] },
        h('td', {}, score.nickname),
        h('td', {}, levelName(score.level)),
        h('td', {}, String(score.score), score.counts ? h('span', { class: 'counts-tag' }, ' (on the board)') : null),
        h('td', {}, formatTime(score.timeMs)),
        h('td', {}, String(score.attempt)),
        h('td', {}, when(score.createdAt)),
        h('td', {}, h('button', {
          type: 'button',
          class: 'button small',
          attrs: { 'aria-label': `Delete ${score.nickname}'s ${levelName(score.level)} score of ${score.score}` },
          onclick: async () => {
            if (!(await confirmBox(`Delete ${score.nickname}'s ${levelName(score.level)} score of ${score.score}? This can't be undone.`))) return;
            await report(await adminApi('DELETE', `/api/admin/scores/${score.id}`));
            refresh();
          },
        }, 'Delete'))))))));
}

function drawSettings(form, detail, refresh) {
  const { room } = detail;
  replaceChildren(form,
    h('h2', {}, 'Room settings'),
    levelChoices('room-levels', room.openLevels),
    attemptChoices('room-mode', room.attemptMode),
    h('button', { type: 'submit', class: 'button' }, 'Save settings'));
  form.onsubmit = async (event) => {
    event.preventDefault();
    const saved = await adminApi('PATCH', `/api/admin/rooms/${encodeURIComponent(room.code)}`, readChoices(form, 'room-levels', 'room-mode'));
    if (await report(saved)) {
      await messageBox('Settings saved.', { title: 'Front Desk', type: 'Information' });
      refresh();
    }
  };
}

async function renamePlayer(player, code, refresh) {
  const reply = await api('GET', `/api/nicknames?room=${encodeURIComponent(code)}`);
  if (!(await report(reply))) return;
  let choices = reply.data.nicknames;
  const chosen = await panelDialog(`Rename ${player.nickname}`, (close) => {
    const list = h('div', { class: 'nickname-choices', attrs: { role: 'radiogroup', 'aria-label': 'New nickname' } });
    const draw = () => replaceChildren(list, choices.map((name, i) => h('div', { class: 'nickname-choice' },
      h('input', { type: 'radio', name: 'rename', id: `rename-${i}`, value: name, checked: i === 0 }),
      h('label', { attrs: { for: `rename-${i}` } }, name))));
    draw();
    return h('div', {},
      h('p', {}, 'Nicknames always come from the word lists, so choose one of these.'),
      list,
      h('button', {
        type: 'button',
        class: 'button',
        onclick: async () => {
          const more = await api('GET', `/api/nicknames?room=${encodeURIComponent(code)}`);
          if (more.ok) { choices = more.data.nicknames; draw(); }
        },
      }, 'Show me three more'),
      h('div', { class: 'dialog-buttons' },
        h('button', { type: 'button', class: 'button', onclick: () => close(null) }, 'Cancel'),
        h('button', { type: 'button', class: 'button primary', onclick: () => close(list.querySelector('input:checked')?.value ?? null) }, 'Rename')));
  });
  if (!chosen) return;
  await report(await adminApi('PATCH', `/api/admin/players/${player.id}`, { nickname: chosen }));
  refresh();
}

// ---------------------------------------------------------------- start

logoutButton.addEventListener('click', async () => {
  await api('POST', '/api/admin/logout', {});
  state.session.loggedIn = false;
  showLogin();
});
document.getElementById('home-link').addEventListener('click', (event) => {
  event.preventDefault();
  if (state.session?.loggedIn) showRooms();
});

const reply = await api('GET', '/api/admin/session');
if (reply.ok) {
  state.session = reply.data;
  if (state.session.loggedIn) showRooms();
  else showLogin();
} else {
  replaceChildren(root, h('p', { class: 'load-error', attrs: { role: 'alert' } }, errorMessage(reply)));
}
document.body.dataset.ready = 'true';
