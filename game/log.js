// log.js — Voidlight Expedition discovery log.
// Timestamped entries, de-duplicated by key (only the first discovery of a
// given thing is recorded). Pure data, no DOM, no network.

// createLog() -> { entries: [], add(key, text, t), latest(n) }
// - add(key, text, t): records { t, text } the first time a key appears;
//   later calls with the same key are ignored. t is mission seconds.
// - latest(n): returns the newest n entries, oldest-first within the slice.
export function createLog() {
  const entries = [];
  const seen = new Set();

  function add(key, text, t) {
    // Single-argument form log.add('text') is also accepted: the text is its own key.
    if (text === undefined) text = key;
    if (key == null || seen.has(key)) return false;
    seen.add(key);
    entries.push({ t: typeof t === 'number' ? t : 0, text: String(text) });
    return true;
  }

  function latest(n) {
    const count = n == null ? 4 : n;
    if (count <= 0) return [];
    return entries.slice(-count);
  }

  return { entries, add, latest };
}

// formatTime(s) -> "T+MM:SS" (mission clock, e.g. 252 -> "T+04:12").
export function formatTime(s) {
  const total = Math.max(0, Math.floor(s || 0));
  const m = Math.floor(total / 60);
  const sec = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(sec).padStart(2, '0');
  return `T+${mm}:${ss}`;
}
