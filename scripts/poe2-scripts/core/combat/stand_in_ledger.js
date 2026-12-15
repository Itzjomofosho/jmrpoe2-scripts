export const STAND_IN_COSTLY_PCT = 20;
export const STAND_IN_HEAVY_PCT = 35;
export const STAND_IN_WINDOW = 4;
export const STAND_IN_STRIKES_TO_BAN = 2;
export const STAND_IN_EVADE_AGAIN_MS = 20 * 60 * 1000;
const STAND_IN_MAX_KEYS = 256;

export function standInKey(monsterPath, actionId) {
  const p = String(monsterPath || '').toLowerCase();
  const tail = p.includes('/') ? p.slice(p.lastIndexOf('/') + 1) : p;
  return `${tail}|${actionId ?? ''}`;
}

export function createStandInLedger() {
  const book = new Map();
  return {
    record(key, lossPct, now = Date.now()) {
      if (!key) return false;
      let e = book.get(key);
      if (!e) {
        if (book.size >= STAND_IN_MAX_KEYS) {
          for (const [k, v] of book) {
            if (v.bannedUntil <= now) {
              book.delete(k);
              break;
            }
          }
          if (book.size >= STAND_IN_MAX_KEYS) book.delete(book.keys().next().value);
        }
        e = { recent: [], bannedUntil: 0 };
        book.set(key, e);
      }
      const loss = Math.max(0, Number(lossPct) || 0);
      e.recent.push(loss >= STAND_IN_COSTLY_PCT ? 1 : 0);
      if (e.recent.length > STAND_IN_WINDOW) e.recent.shift();
      let strikes = 0;
      for (let i = 0; i < e.recent.length; i++) strikes += e.recent[i];
      if (loss >= STAND_IN_HEAVY_PCT || strikes >= STAND_IN_STRIKES_TO_BAN) {
        e.bannedUntil = now + STAND_IN_EVADE_AGAIN_MS;
      }
      return e.bannedUntil > now;
    },
    mustEvade(key, now = Date.now()) {
      const e = key ? book.get(key) : null;
      return Boolean(e && e.bannedUntil > now);
    },
    clear() {
      book.clear();
    },
  };
}

export const standInLedger = createStandInLedger();
