// Front Desk: the game page.
// Screens: join -> welcome -> brief -> Design View -> shift -> debrief, plus the leaderboard.
// Levels run entirely in the browser, so the game keeps working if the server
// can't be reached: scores wait in a queue and the board says it's offline.

import * as engine from './engine/index.js';
import { h, replaceChildren } from './ui/dom.js';
import * as storage from './ui/storage.js';
import { panelDialog, confirmBox } from './ui/dialogs.js';
import { copyDesign } from './ui/designModel.js';
import { mountDesignView } from './ui/designView.js';
import { playShift } from './ui/shiftView.js';
import { playQuestions } from './ui/questionsView.js';
import { renderDebrief, activityEstimate } from './ui/debrief.js';
import { mountJoinView } from './ui/joinView.js';
import { renderLeaderboard } from './ui/leaderboardView.js';
import { resultsDownload } from './ui/resultsDownload.js';
import { api } from './net/api.js';
import { currentPlayer, savePlayer, forgetPlayer, inRoom } from './net/player.js';
import { submitScore, onScoreUpdate, startRetrying } from './net/scoreQueue.js';
import { followBoard } from './net/boardClient.js';

// Levels whose screens are built so far. The rest arrive in later milestones.
const PLAYABLE = new Set(['level1', 'level2', 'level3', 'level4', 'level5']);

const root = document.getElementById('app');
const crumbs = document.getElementById('crumbs');
const playerInfo = document.getElementById('player-info');
const leaderboardButton = document.getElementById('leaderboard-button');

const app = {
  pack: null,
  db: null,
  player: null,
  level: null,
  design: null,
  today: engine.todayDate(),
  selected: null,
  multiSelection: null, // names of the selected controls when there are two or more
  tool: null,
  useWizards: true,
  view: 'design',
  showFieldList: true,
  showPropertySheet: true,
  speed: storage.load('speed', 'normal'),
  levelStartedAt: 0,
  formLocked: false, // true once this level has scored full marks: Design View is then read-only
  stopBoard: null, // stops following the leaderboard when we leave that screen
};

function setCrumbs(...parts) {
  replaceChildren(crumbs, parts.filter(Boolean).join(' › '));
}

/** Leave whatever screen we're on: stop the live board if it's running. */
function leaveScreen() {
  app.stopBoard?.();
  app.stopBoard = null;
}

function showPlayerInfo() {
  if (inRoom(app.player)) {
    replaceChildren(playerInfo, h('span', { class: 'player-name' }, app.player.nickname), ` · room ${app.player.roomCode}`);
    leaderboardButton.hidden = false;
  } else {
    replaceChildren(playerInfo, app.player?.practice ? 'Practice (no leaderboard)' : '');
    leaderboardButton.hidden = true;
  }
}

// ---------------------------------------------------------------- loading

async function loadPack() {
  const reply = await api('GET', `/api/scenarios/${encodeURIComponent(root.dataset.pack)}`);
  if (!reply.ok) throw new Error(reply.offline ? "We can't reach the Front Desk server." : `The scenario couldn't be loaded (${reply.status}).`);
  return reply.data;
}

/** Quietly refresh the room's settings (open levels, frozen or not). Fine if it fails. */
async function refreshRoom() {
  if (!inRoom(app.player)) return;
  const reply = await api('GET', `/api/rooms/${encodeURIComponent(app.player.roomCode)}/board`);
  if (reply.ok) {
    app.player.room = { ...app.player.room, ...reply.data.room };
    savePlayer(app.player);
  }
  await syncPlayer();
}

/**
 * Check our nickname with the server: the teacher may have renamed or removed us.
 * Fine if it fails (offline).
 */
async function syncPlayer() {
  if (!inRoom(app.player)) return;
  const reply = await api('POST', '/api/me', { token: app.player.token });
  if (!reply.ok) return;
  app.player.nickname = reply.data.nickname;
  app.player.removed = reply.data.removed;
  savePlayer(app.player);
  showPlayerInfo();
}

/** Has this level scored full marks in this tab? If so its form is locked. */
function levelComplete(levelId) {
  return storage.load(`complete:${levelId}`, false) === true;
}

// ---------------------------------------------------------------- screens

function showJoin() {
  leaveScreen();
  setCrumbs('Join a room');
  showPlayerInfo();
  mountJoinView(root, {
    joined: (player) => {
      app.player = player;
      savePlayer(player);
      showWelcome();
    },
    practise: () => {
      app.player = { practice: true };
      savePlayer(app.player);
      showWelcome();
    },
  });
}

function levelState(level) {
  if (!PLAYABLE.has(level.id)) return { playable: false, note: 'Coming soon' };
  if (inRoom(app.player) && !(app.player.room?.openLevels ?? []).includes(level.id)) {
    return { playable: false, note: 'Not open in this room' };
  }
  return { playable: true };
}

/** The levels the Activity 6 estimate covers: the ones that can be played here (open in the room). */
function estimateLevels() {
  return app.pack.levels.filter((level) => levelState(level).playable);
}

/**
 * The Activity 6 estimate from the best result on each level in this tab (SPEC.md 4.7).
 * The leaderboard works out the same thing on the server from the scores that count.
 */
function currentEstimate() {
  const levels = estimateLevels();
  const evidence = Object.fromEntries(levels.map((level) => [level.id, storage.load(`traits:${level.id}`, null)]));
  return engine.estimateActivity6(levels, evidence);
}

function estimateNote() {
  const levels = estimateLevels();
  const played = levels.filter((level) => storage.load(`traits:${level.id}`, null) !== null).length;
  const where = inRoom(app.player) ? 'open in this room' : 'in the game';
  const more = played < levels.length ? ' Levels you haven\'t played yet count as nothing shown, so play them all to reach the top band.' : '';
  return `From your best result on each level ${where} (${played} of ${levels.length} played). It's only an estimate: in the exam an examiner judges your forms as a whole.${more}`;
}

async function leaveRoom() {
  const message = inRoom(app.player)
    ? `Leave room ${app.player.roomCode}? Your scores stay on the leaderboard, but you'll need a new nickname to join again.`
    : 'Stop practising and join a room?';
  if (!(await confirmBox(message))) return;
  forgetPlayer();
  app.player = null;
  showJoin();
}

function showWelcome() {
  leaveScreen();
  setCrumbs(app.pack.business.name);
  showPlayerInfo();
  const frozen = app.player?.room?.status === 'frozen';
  replaceChildren(root, h('div', { class: 'welcome' },
    h('h1', {}, 'Front Desk'),
    inRoom(app.player)
      ? h('p', { class: 'lead' }, `You're playing as `, h('strong', {}, app.player.nickname), ` in room ${app.player.roomCode}.`)
      : h('p', { class: 'lead' }, 'You\'re practising: scores stay on this computer.'),
    frozen ? h('p', { class: 'notice' }, 'Your teacher has frozen this room. You can still play, but new scores won\'t be added.') : null,
    h('div', { class: 'business-brief' }, h('h2', {}, app.pack.business.name), h('p', {}, app.pack.business.brief)),
    estimateLevels().some((level) => storage.load(`traits:${level.id}`, null) !== null)
      ? h('section', { class: 'exam-mark welcome-estimate', attrs: { 'aria-label': 'Exam-style mark' } }, activityEstimate(currentEstimate(), estimateNote()))
      : null,
    h('h2', {}, 'Levels'),
    h('ol', { class: 'level-list' }, app.pack.levels.map((level) => {
      const { playable, note } = levelState(level);
      const best = storage.load(`best:${level.id}`, null);
      return h('li', { class: ['level-card', !playable && 'locked'] },
        h('div', { class: 'level-number' }, String(level.number)),
        h('div', { class: 'level-info' },
          h('h3', {}, level.title),
          h('p', {}, `${level.formName}: ${level.concept}`),
          best !== null ? h('p', { class: 'best' }, `Your best: ${best} / 100`, levelComplete(level.id) ? ' (form locked)' : '') : null),
        playable
          ? h('button', {
            type: 'button', class: 'button primary', onclick: () => openLevel(level.id),
            attrs: { 'aria-label': `Play Level ${level.number}: ${level.title}` },
          }, 'Play')
          : h('span', { class: 'coming' }, note));
    })),
    h('p', {}, h('button', { type: 'button', class: 'link-button', onclick: leaveRoom }, inRoom(app.player) ? 'Leave this room' : 'Join a room instead'))));
  root.querySelector('button.primary')?.focus();
}

function showBrief() {
  // The text scrolls on its own and the button sits below it, so focusing the
  // button never scrolls the brief past its start.
  return panelDialog(`Level ${app.level.number}: ${app.level.title}`, (close) => h('div', { class: 'brief' }, h('div', { class: 'brief-scroll' },
    h('p', { class: 'brief-scene' }, app.level.brief),
    h('h3', {}, 'Your goal'),
    h('p', {}, app.level.goal),
    (app.level.tips ?? []).length ? [
      h('h3', {}, 'New in this level'),
      h('dl', { class: 'tips' }, app.level.tips.map((tip) => [h('dt', {}, tip.title), h('dd', {}, tip.text)])),
    ] : null,
    h('h3', {}, 'How it works'),
    h('ol', {},
      h('li', {}, `Set up ${app.level.formName} in Design View. Use Form View to try it out.`),
      h('li', {}, 'Click Start the shift. The temp types exactly what each customer says and clicks the button. You just watch.'),
      h('li', {}, 'The debrief shows what reached the table and why. Rebuild and try again as often as you like.'),
      h('li', {}, 'Once you score 100, your form is locked: you can still look at it and run more shifts, but not change it.'))),
    h('div', { class: 'dialog-buttons' }, h('button', { type: 'button', class: 'button primary', onclick: () => close() }, 'Start building'))));
}

async function openLevel(levelId) {
  leaveScreen();
  app.level = engine.findLevel(app.pack, levelId);
  app.design = storage.load(`design:${levelId}`, null) ?? copyDesign(app.level.startingDesign);
  app.selected = null;
  app.multiSelection = null;
  app.tool = null;
  app.view = 'design';
  app.levelStartedAt = performance.now();
  app.formLocked = levelComplete(levelId);
  showDesign();
  await showBrief();
}

function showDesign() {
  leaveScreen();
  setCrumbs(app.pack.business.name, `Level ${app.level.number}: ${app.level.title}`, 'Design View');
  mountDesignView(root, app, {
    changed: () => storage.save(`design:${app.level.id}`, app.design),
    startShift: () => startShift(),
    reset: () => {
      if (app.formLocked) return;
      app.design = copyDesign(app.level.startingDesign);
      app.selected = null;
      app.multiSelection = null;
      storage.remove(`design:${app.level.id}`);
      showDesign();
    },
    showBrief: () => showBrief(),
  });
}

async function startShift() {
  leaveScreen();
  const timeMs = Math.round(performance.now() - app.levelStartedAt);
  const design = copyDesign(app.design); // the student can't change it mid-shift
  const seed = `${Date.now()}-${Math.random()}`;
  setCrumbs(app.pack.business.name, `Level ${app.level.number}: ${app.level.title}`, 'The shift');

  let result;
  if (app.level.formStyle === 'formB') {
    // Form B levels: customers ask questions instead of the temp entering records.
    const items = engine.buildQueue(app.level.questions, { seed, today: app.today });
    const run = await playQuestions(root, { level: app.level, design, db: app.db, items, today: app.today, app });
    result = engine.scoreFormBLevel(app.level, design, items, run, { timeMs });
  } else {
    const queue = engine.buildQueue(app.level.queue, { seed, today: app.today });
    const shift = await playShift(root, { level: app.level, design, db: app.db, queue, today: app.today, app });
    result = engine.scoreInputLevel(app.level, design, app.db, queue, shift, { today: app.today, timeMs });
  }
  storage.save('speed', app.speed);

  const bestKey = `best:${app.level.id}`;
  const previousBest = storage.load(bestKey, null);
  const best = Math.max(result.score, previousBest ?? 0);
  storage.save(bestKey, best);
  // Keep the exam-style evidence from the best result, as the leaderboard does.
  const traitsKey = `traits:${app.level.id}`;
  if (result.score >= (previousBest ?? 0) || storage.load(traitsKey, null) === null) storage.save(traitsKey, result.traits);
  // Full marks: lock the form so it can't be changed after the perfect run.
  if (result.score >= result.maxScore) {
    storage.save(`complete:${app.level.id}`, true);
    app.formLocked = true;
  }
  showDebrief(result, best);
}

/** Send the result to the leaderboard and keep the debrief's status line up to date. */
function sendResult(result, statusLine) {
  if (!inRoom(app.player)) {
    statusLine.textContent = 'You\'re practising, so this score stays on this computer.';
    return;
  }
  statusLine.textContent = 'Sending your score to the leaderboard…';
  const id = submitScore(app.player.token, result);
  const stop = onScoreUpdate((update) => {
    if (update.id !== id) return;
    if (update.state === 'sent') {
      statusLine.textContent = update.counts
        ? '✓ Your score is on the leaderboard.'
        : '✓ Score sent. Only your first attempt counts in this room.';
      stop();
    } else if (update.state === 'queued') {
      statusLine.textContent = 'Leaderboard offline: your score is saved and will be sent when the connection is back.';
    } else {
      statusLine.textContent = `This score wasn't added to the leaderboard: ${update.message}`;
      stop();
    }
  });
}

/** The next level after this one that can be played here, or null. */
function nextLevel() {
  const levels = app.pack.levels;
  const after = levels.slice(levels.indexOf(app.level) + 1);
  return after.find((level) => levelState(level).playable) ?? null;
}

function nextLevelNote() {
  const later = app.pack.levels.slice(app.pack.levels.indexOf(app.level) + 1);
  if (later.length === 0) return 'That\'s the last level. Well done!';
  return 'The next level isn\'t open in this room yet.';
}

function showDebrief(result, best) {
  leaveScreen();
  setCrumbs(app.pack.business.name, `Level ${app.level.number}: ${app.level.title}`, 'Debrief');
  const table = engine.findTable(app.db, app.level.recordSource);
  const statusLine = h('p', { class: 'score-status', attrs: { role: 'status' } });
  renderDebrief(root, {
    level: app.level,
    result,
    best,
    tableFields: table.fields.map((f) => f.name),
    onRebuild: () => { app.view = 'design'; showDesign(); },
    onReplay: () => startShift(),
    onLeaderboard: inRoom(app.player) ? () => showLeaderboard(() => showDebrief(result, best)) : null,
    onNextLevel: nextLevel() ? () => openLevel(nextLevel().id) : null,
    nextLevelNote: nextLevelNote(),
    formLocked: app.formLocked,
    scoreStatus: statusLine,
    resultsDownload: inRoom(app.player) ? resultsDownload(() => app.player.token) : null,
    estimate: currentEstimate(),
    estimateNote: estimateNote(),
  });
  sendResult(result, statusLine);
  root.querySelector('.debrief h2')?.setAttribute('tabindex', '-1');
  root.querySelector('.debrief h2')?.focus();
  window.frontDeskLastResult = result; // handy for the browser tests and for debugging
}

/** The room's leaderboard, with this player's row highlighted. `back` returns to the previous screen. */
function showLeaderboard(back = showWelcome) {
  leaveScreen();
  setCrumbs(app.pack.business.name, 'Leaderboard');
  const holder = h('div', { class: 'leaderboard-holder' });
  replaceChildren(root, h('div', { class: 'leaderboard-screen' },
    h('div', { class: 'leaderboard-actions' },
      h('button', { type: 'button', class: 'button', onclick: () => back() }, '◀ Back'),
      app.player.removed ? null : resultsDownload(() => app.player.token)),
    holder));
  let board = null;
  let state = 'connecting';
  let tab = 'overall';
  const draw = () => renderLeaderboard(holder, board, {
    state, tab, highlight: app.player.nickname, onTab: (next) => { tab = next; draw(); },
  });
  if (app.player.removed) {
    holder.before(h('p', { class: 'notice' }, 'Your teacher has removed this nickname from the room, so your scores aren\'t on the board. Leave the room and join again if you need to.'));
  }
  draw();
  app.stopBoard = followBoard(app.player.roomCode, {
    onBoard: async (next) => {
      board = next;
      app.player.room = { ...app.player.room, ...next.room };
      // Not on the board under our name? The teacher may have renamed us.
      if (!next.overall.some((row) => row.nickname === app.player.nickname)) await syncPlayer();
      draw();
    },
    onState: (next) => { state = next; draw(); },
  });
}

// ---------------------------------------------------------------- start

document.getElementById('home-link').addEventListener('click', (event) => {
  event.preventDefault();
  if (!app.pack) return;
  if (app.player) showWelcome();
  else showJoin();
});
leaderboardButton.addEventListener('click', () => { if (inRoom(app.player)) showLeaderboard(); });

try {
  app.pack = await loadPack();
  app.db = engine.databaseFromPack(app.pack);
  app.player = currentPlayer();
  startRetrying();
  if (app.player) {
    await refreshRoom();
    showWelcome();
  } else {
    showJoin();
  }
} catch (error) {
  replaceChildren(root, h('div', { class: 'load-error', attrs: { role: 'alert' } },
    h('h1', {}, 'Front Desk couldn\'t start'),
    h('p', {}, error.message),
    h('p', {}, 'Check your connection and refresh the page. If it keeps happening, tell your teacher.')));
}
document.body.dataset.ready = 'true';
