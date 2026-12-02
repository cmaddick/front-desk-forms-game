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

/** The server's friendly error message, or a general one. */
export function errorMessage(result) {
  if (result.offline) return "We can't reach the Front Desk server. Check your connection.";
  return result.data?.error ?? 'Something went wrong. Try again in a moment.';
}
