// The "Download my results (CSV)" button on the debrief and leaderboard screens
// (SPEC.md 7). The token has to go in a POST body, never the URL, so the file is
// fetched and then saved through a temporary link to a Blob.
//
// Before downloading, it tries to send any scores still waiting in the offline
// queue, and says so if some still haven't reached the server.

import { h } from './dom.js';
import { postForFile, errorMessage } from '../net/api.js';
import { sendPending, pendingCount } from '../net/scoreQueue.js';

export const STILL_WAITING = 'Some scores haven\'t reached the server yet, so they aren\'t in this file.';

/** Save a Blob as a file with the browser's normal download. */
function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = h('a', { attrs: { href: url, download: filename }, hidden: true });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * The button and a status line under it. getToken() returns the player's token
 * at the moment of the click (the player may have changed since the screen was drawn).
 */
export function resultsDownload(getToken) {
  const status = h('p', { class: 'export-status', attrs: { role: 'status' } });
  const button = h('button', { type: 'button', class: 'button' }, 'Download my results (CSV)');

  button.addEventListener('click', async () => {
    button.disabled = true;
    status.textContent = 'Getting your results…';
    try {
      await sendPending();
      const reply = await postForFile('/api/me/export.csv', { token: getToken() });
      if (!reply.ok) {
        status.textContent = `Your results couldn't be downloaded: ${errorMessage(reply)}`;
        return;
      }
      saveBlob(reply.blob, reply.filename);
      status.textContent = pendingCount() > 0 ? STILL_WAITING : `✓ Downloaded ${reply.filename}.`;
    } finally {
      button.disabled = false;
    }
  });

  return h('div', { class: 'results-download' }, button, status);
}
