// The join screen: room code, a choice of three generated nicknames (reroll as
// often as you like), and a short privacy note (SPEC.md 5 and 8).

import { h, replaceChildren } from './dom.js';
import { api, errorMessage } from '../net/api.js';
import { messageBox } from './dialogs.js';

/**
 * Show the join screen.
 * handlers: { joined(player, renamed), practise() }
 */
export function mountJoinView(root, { joined, practise }) {
  let choices = [];
  let chosen = null;

  const codeInput = h('input', {
    id: 'room-code',
    class: 'join-code',
    autocomplete: 'off',
    spellcheck: false,
    maxLength: 9,
    attrs: { placeholder: 'CK-4821', 'aria-describedby': 'room-code-hint' },
  });
  const nameList = h('div', { class: 'nickname-choices', attrs: { role: 'radiogroup', 'aria-labelledby': 'nickname-heading' } });
  const error = h('p', { class: 'join-error', attrs: { role: 'alert' } });
  const joinButton = h('button', { type: 'submit', class: 'button primary big' }, 'Join');

  function drawChoices() {
    replaceChildren(nameList, choices.map((name, i) => {
      const id = `nickname-${i}`;
      return h('div', { class: 'nickname-choice' },
        h('input', { type: 'radio', name: 'nickname', id, value: name, checked: name === chosen, onchange: () => { chosen = name; } }),
        h('label', { attrs: { for: id } }, name));
    }));
  }

  async function reroll() {
    const reply = await api('GET', '/api/nicknames');
    if (reply.ok) {
      choices = reply.data.nicknames;
      chosen = choices[0];
      drawChoices();
      error.textContent = '';
    } else {
      error.textContent = errorMessage(reply);
    }
  }

  async function join(event) {
    event.preventDefault();
    error.textContent = '';
    const code = codeInput.value.trim();
    if (!code) {
      error.textContent = 'Type the room code your teacher has put on the board.';
      codeInput.focus();
      return;
    }
    if (!chosen) {
      error.textContent = 'Choose a nickname.';
      return;
    }
    joinButton.disabled = true;
    const reply = await api('POST', `/api/rooms/${encodeURIComponent(code)}/join`, { nickname: chosen });
    joinButton.disabled = false;
    if (!reply.ok) {
      error.textContent = errorMessage(reply);
      return;
    }
    const player = { roomCode: reply.data.room.code, nickname: reply.data.nickname, token: reply.data.token, room: reply.data.room };
    if (reply.data.renamed) {
      await messageBox(`Someone in this room already has that nickname, so you're ${reply.data.nickname} instead.`, { title: 'Front Desk', type: 'Information' });
    }
    joined(player);
  }

  replaceChildren(root, h('div', { class: 'join' },
    h('h1', {}, 'Front Desk'),
    h('p', { class: 'lead' }, 'Build Access forms, then watch the new temp use them. Join your class to get on the leaderboard.'),
    h('form', { class: 'join-form', onsubmit: join },
      h('label', { class: 'join-label', attrs: { for: 'room-code' } }, 'Room code'),
      h('p', { id: 'room-code-hint', class: 'note' }, 'Your teacher will put it on the board. It looks like CK-4821.'),
      codeInput,
      h('h2', { id: 'nickname-heading', class: 'join-label' }, 'Choose your nickname'),
      nameList,
      h('button', { type: 'button', class: 'button', onclick: reroll }, 'Show me three more'),
      error,
      joinButton),
    h('p', { class: 'privacy' },
      h('strong', {}, 'Privacy: '),
      'We only store your nickname and your scores for this lesson. We don\'t ask for your name, email or anything else about you. The room closes after 24 hours.'),
    h('p', {},
      h('button', {
        type: 'button',
        class: 'link-button',
        onclick: async () => {
          await messageBox('You can play without joining a room. Your scores stay on this computer and won\'t appear on a leaderboard.', { title: 'Front Desk', type: 'Information' });
          practise();
        },
      }, 'Practise without joining a room'))));

  reroll();
  codeInput.focus();
}
