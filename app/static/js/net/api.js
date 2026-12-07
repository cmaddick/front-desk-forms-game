// Talking to the Front Desk server. Every call has a timeout, and a network
// failure is reported as { offline: true } rather than thrown, so the game
// keeps working when the server can't be reached (SPEC.md 6).

const TIMEOUT_MS = 8000;

/**
 * Call the API. Resolves with { ok, status, data } for any server reply,
 * or { ok: false, offline: true } if the server couldn't be reached.
 */
export async function api(method, path, body = undefined) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(path, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
      cache: 'no-store',
    });
    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    return { ok: response.ok, status: response.status, data };
  } catch {
    return { ok: false, offline: true, status: 0, data: null };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * POST a JSON body and get a file back (such as a CSV download). Resolves with
 * { ok: true, blob, filename } for a file, { ok: false, status, data } for an
 * error reply (data holds the server's message), or { ok: false, offline: true }.
 */
export async function postForFile(path, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!response.ok) {
      let data = null;
      try {
        data = await response.json();
      } catch {
        data = null;
      }
      return { ok: false, status: response.status, data };
    }
    const disposition = response.headers.get('Content-Disposition') ?? '';
    const filename = /filename="([^"]+)"/.exec(disposition)?.[1] ?? 'download';
    return { ok: true, status: response.status, blob: await response.blob(), filename };
  } catch {
    return { ok: false, offline: true, status: 0, data: null };
  } finally {
    clearTimeout(timer);
  }
}

/** The server's friendly error message, or a general one. */
export function errorMessage(result) {
  if (result.offline) return "We can't reach the Front Desk server. Check your connection.";
  return result.data?.error ?? 'Something went wrong. Try again in a moment.';
}
