// Drawing a room's leaderboard: an Overall tab and a tab per level (SPEC.md 6).
// Used in the game (with the player's own row highlighted) and on the
// projector page.

import { h, replaceChildren } from './dom.js';
import { formatTime } from './debrief.js';

const STATE_TEXT = {
  connecting: 'Connecting…',
  live: 'Live',
  polling: 'Updating every few seconds',
  offline: 'Leaderboard offline. Your scores are saved and will be sent when it\'s back.',
  missing: 'This room doesn\'t exist any more.',
  closed: 'This room has closed.',
};

/**
 * Draw the board.
 * options: { state, highlight (nickname), tab, onTab(tab), big (projector) }
 */
export function renderLeaderboard(container, board, { state = 'connecting', highlight = null, tab = 'overall', onTab = null, big = false } = {}) {
  const frozen = board?.room.status === 'frozen';
  const status = h('p', { class: ['lb-status', `lb-${state}`], attrs: { role: 'status' } },
    frozen ? h('strong', {}, 'Final results') : STATE_TEXT[state] ?? '');

  if (!board) {
    replaceChildren(container, h('div', { class: ['leaderboard', big && 'big'] }, status));
    return;
  }

  const tabs = [{ id: 'overall', label: 'Overall' }, ...board.levels.map((level) => ({ id: level.id, label: `Level ${level.number}` }))];
  const active = tabs.some((t) => t.id === tab) ? tab : 'overall';
  const rows = active === 'overall' ? board.overall : board.byLevel[active] ?? [];
  const level = board.levels.find((l) => l.id === active);
  // The Overall tab also shows the exam-style Activity 6 estimate (SPEC.md 4.7). It doesn't change the ranking.
  const showEstimate = active === 'overall' && rows.some((row) => row.estimate !== undefined);

  const tabBar = h('div', { class: 'lb-tabs', attrs: { role: 'tablist', 'aria-label': 'Leaderboard tabs' } },
    tabs.map((t) => h('button', {
      type: 'button',
      class: ['lb-tab', t.id === active && 'active'],
      attrs: { role: 'tab', 'aria-selected': String(t.id === active) },
      onclick: () => onTab?.(t.id),
    }, t.label)));

  const table = rows.length === 0
    ? h('p', { class: 'empty' }, active === 'overall' ? 'Nobody has joined yet.' : 'No scores for this level yet.')
    : h('table', { class: 'lb-table' },
      h('caption', {}, active === 'overall' ? 'Overall' : `Level ${level.number}: ${level.title}`),
      h('thead', {}, h('tr', {},
        h('th', { scope: 'col' }, 'Rank'), h('th', { scope: 'col' }, 'Nickname'),
        h('th', { scope: 'col' }, 'Score'),
        showEstimate ? h('th', { scope: 'col', attrs: { title: 'Exam-style Activity 6 estimate, out of 14' } }, `Exam / ${board.estimateMax ?? 14}`) : null,
        showEstimate ? h('th', { scope: 'col' }, 'Band') : null,
        h('th', { scope: 'col' }, 'Time'))),
      h('tbody', {}, rows.map((row) => {
        const mine = highlight && row.nickname === highlight;
        return h('tr', { class: [mine && 'lb-mine'], attrs: { 'aria-current': mine ? 'true' : null } },
          h('td', { class: 'lb-rank' }, String(row.rank)),
          h('td', {}, row.nickname, mine ? h('span', { class: 'lb-you' }, ' (you)') : null),
          h('td', { class: 'lb-score' }, String(row.score)),
          showEstimate ? h('td', { class: 'lb-estimate' }, String(row.estimate ?? 0)) : null,
          showEstimate ? h('td', { class: 'lb-band' }, `Band ${row.band ?? 0}`) : null,
          h('td', { class: 'lb-time' }, formatTime(row.timeMs)));
      })));

  replaceChildren(container, h('div', { class: ['leaderboard', big && 'big', frozen && 'frozen'] },
    h('div', { class: 'lb-header' },
      h('h2', {}, `Leaderboard: room ${board.room.code}`),
      status),
    tabBar,
    table));
}
