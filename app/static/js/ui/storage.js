// Session storage for per-tab conveniences: the form being built and best scores,
// so a refresh doesn't lose work. It can be missing or blocked (private windows,
// school policies), so every read and write is wrapped and the game works without it.

const PREFIX = 'frontdesk:';

export function load(key, fallback = null) {
  try {
    const text = window.sessionStorage.getItem(PREFIX + key);
    return text === null ? fallback : JSON.parse(text);
  } catch {
    return fallback;
  }
}

export function save(key, value) {
  try {
    window.sessionStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // Storage is full or blocked: carry on without it.
  }
}

export function remove(key) {
  try {
    window.sessionStorage.removeItem(PREFIX + key);
  } catch {
    // Nothing to do.
  }
}
