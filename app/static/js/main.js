// Front Desk: the game page. Screens: welcome -> brief -> Design View -> shift -> debrief.
// Everything runs in the browser, so a level can be played with no server
// connection once the page and scenario pack have loaded.

import * as engine from './engine/index.js';
import { h, replaceChildren } from './ui/dom.js';
import * as storage from './ui/storage.js';
import { panelDialog } from './ui/dialogs.js';
import { copyDesign } from './ui/designModel.js';
import { mountDesignView } from './ui/designView.js';
import { playShift } from './ui/shiftView.js';
import { renderDebrief } from './ui/debrief.js';

// Levels whose screens are built so far. The rest arrive in later milestones.
const PLAYABLE = new Set(['level1']);

const root = document.getElementById('app');
const crumbs = document.getElementById('crumbs');
const app = {
  pack: null,
  db: null,
  level: null,
  design: null,
  today: engine.todayDate(),
  selected: null,
  tool: null,
  useWizards: true,
  view: 'design',
  showFieldList: true,
  showPropertySheet: true,
  speed: storage.load('speed', 'normal'),
  levelStartedAt: 0,
};

function setCrumbs(...parts) {
  replaceChildren(crumbs, parts.filter(Boolean).join(' › '));
}

// ---------------------------------------------------------------- loading

async function loadPack() {
  const response = await fetch(`api/scenarios/${encodeURIComponent(root.dataset.pack)}`);
  if (!response.ok) throw new Error(`The scenario couldn't be loaded (${response.status}).`);
  return response.json();
}

// ---------------------------------------------------------------- screens

function showWelcome() {
  setCrumbs(app.pack.business.name);
  replaceChildren(root, h('div', { class: 'welcome' },
    h('h1', {}, 'Front Desk'),
    h('p', { class: 'lead' }, `Build Access forms for ${app.pack.business.name}, then watch the new temp use them.`),
    h('div', { class: 'business-brief' }, h('h2', {}, app.pack.business.name), h('p', {}, app.pack.business.brief)),
    h('h2', {}, 'Levels'),
    h('ol', { class: 'level-list' }, app.pack.levels.map((level) => {
      const playable = PLAYABLE.has(level.id);
      const best = storage.load(`best:${level.id}`, null);
      return h('li', { class: ['level-card', !playable && 'locked'] },
        h('div', { class: 'level-number' }, String(level.number)),
        h('div', { class: 'level-info' },
          h('h3', {}, level.title),
          h('p', {}, `${level.formName}: ${level.concept}`),
          best !== null ? h('p', { class: 'best' }, `Your best: ${best} / 100`) : null),
        playable
          ? h('button', { type: 'button', class: 'button primary', onclick: () => openLevel(level.id) }, 'Play')
          : h('span', { class: 'coming' }, 'Coming soon'));
    }))));
  root.querySelector('button.primary')?.focus();
}

function showBrief() {
  return panelDialog(`Level ${app.level.number}: ${app.level.title}`, (close) => h('div', { class: 'brief' },
    h('p', { class: 'brief-scene' }, app.level.brief),
    h('h3', {}, 'Your goal'),
    h('p', {}, app.level.goal),
    h('h3', {}, 'How it works'),
    h('ol', {},
      h('li', {}, `Set up ${app.level.formName} in Design View. Use Form View to try it out.`),
      h('li', {}, 'Click Start the shift. The temp types exactly what each customer says and clicks the button. You just watch.'),
      h('li', {}, 'The debrief shows what reached the table and why. Rebuild and try again as often as you like.')),
    h('div', { class: 'dialog-buttons' }, h('button', { type: 'button', class: 'button primary', onclick: () => close() }, 'Start building'))));
}

async function openLevel(levelId) {
  app.level = engine.findLevel(app.pack, levelId);
  app.design = storage.load(`design:${levelId}`, null) ?? copyDesign(app.level.startingDesign);
  app.selected = null;
  app.tool = null;
  app.view = 'design';
  app.levelStartedAt = performance.now();
  showDesign();
  await showBrief();
}

function showDesign() {
  setCrumbs(app.pack.business.name, `Level ${app.level.number}: ${app.level.title}`, 'Design View');
  mountDesignView(root, app, {
    changed: () => storage.save(`design:${app.level.id}`, app.design),
    startShift: () => startShift(),
    reset: () => {
      app.design = copyDesign(app.level.startingDesign);
      app.selected = null;
      storage.remove(`design:${app.level.id}`);
      showDesign();
    },
    showBrief: () => showBrief(),
  });
}

async function startShift() {
  const timeMs = Math.round(performance.now() - app.levelStartedAt);
  const design = copyDesign(app.design); // the student can't change it mid-shift
  const queue = engine.buildQueue(app.level.queue, { seed: `${Date.now()}-${Math.random()}`, today: app.today });
  setCrumbs(app.pack.business.name, `Level ${app.level.number}: ${app.level.title}`, 'The shift');

  const shift = await playShift(root, { level: app.level, design, db: app.db, queue, today: app.today, app });
  storage.save('speed', app.speed);
  const result = engine.scoreInputLevel(app.level, design, app.db, queue, shift, { today: app.today, timeMs });

  const bestKey = `best:${app.level.id}`;
  const best = Math.max(result.score, storage.load(bestKey, 0));
  storage.save(bestKey, best);
  showDebrief(result, best);
}

function showDebrief(result, best) {
  setCrumbs(app.pack.business.name, `Level ${app.level.number}: ${app.level.title}`, 'Debrief');
  const table = engine.findTable(app.db, app.level.recordSource);
  renderDebrief(root, {
    level: app.level,
    result,
    best,
    tableFields: table.fields.map((f) => f.name),
    onRebuild: () => { app.view = 'design'; showDesign(); },
    onReplay: () => startShift(),
    nextLevelNote: 'Levels 2 and 3 arrive in a later update.',
  });
  root.querySelector('.debrief h2')?.setAttribute('tabindex', '-1');
  root.querySelector('.debrief h2')?.focus();
  window.frontDeskLastResult = result; // handy for the browser tests and for debugging
}

// ---------------------------------------------------------------- start

document.getElementById('home-link').addEventListener('click', (event) => {
  event.preventDefault();
  if (app.pack) showWelcome();
});

try {
  app.pack = await loadPack();
  app.db = engine.databaseFromPack(app.pack);
  showWelcome();
} catch (error) {
  replaceChildren(root, h('div', { class: 'load-error', attrs: { role: 'alert' } },
    h('h1', {}, 'Front Desk couldn\'t start'),
    h('p', {}, error.message),
    h('p', {}, 'Check your connection and refresh the page. If it keeps happening, tell your teacher.')));
}
document.body.dataset.ready = 'true';
