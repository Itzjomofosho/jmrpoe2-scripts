export const TARGET_SET_ASIDE_PRESS_LIMIT = 14;
export const TARGET_SET_ASIDE_MS = 30000;
export const TARGET_SET_ASIDE_MAX_ENTRIES = 256;
export const TARGET_SET_ASIDE_ENTRY_TTL_MS = 120000;

function readHp(entity) {
  const hp = Number(entity?.healthCurrent ?? entity?.hpCurrent ?? entity?.life);
  return Number.isFinite(hp) && hp > 0 ? hp : NaN;
}

export function createTargetSetAside(opts = null) {
  const pressLimit = Number(opts?.pressLimit) > 0 ? Number(opts.pressLimit) : TARGET_SET_ASIDE_PRESS_LIMIT;
  const setAsideMs = Number(opts?.setAsideMs) > 0 ? Number(opts.setAsideMs) : TARGET_SET_ASIDE_MS;
  const maxEntries = Number(opts?.maxEntries) > 0 ? Number(opts.maxEntries) : TARGET_SET_ASIDE_MAX_ENTRIES;
  const ttlMs = Number(opts?.ttlMs) > 0 ? Number(opts.ttlMs) : TARGET_SET_ASIDE_ENTRY_TTL_MS;
  const entries = new Map();
  let areaKey = '';

  function prune(now) {
    for (const [id, e] of entries) {
      if (now - e.lastAt > ttlMs && now >= e.until) entries.delete(id);
    }
    while (entries.size >= maxEntries) {
      const first = entries.keys().next();
      if (first.done) break;
      entries.delete(first.value);
    }
  }

  return {
    syncArea(key) {
      const k = String(key ?? '');
      if (k !== areaKey) {
        areaKey = k;
        entries.clear();
      }
    },
    notePress(entity, now = Date.now()) {
      const id = Number(entity?.id) || 0;
      if (id <= 0) return false;
      const rarity = Number(entity?.rarity) || 0;
      if (rarity >= 2) return false;
      const hp = readHp(entity);
      if (!Number.isFinite(hp)) return false;
      let e = entries.get(id);
      if (!e) {
        if (entries.size >= maxEntries) prune(now);
        e = { presses: 0, hp, lastAt: now, until: 0 };
        entries.set(id, e);
      }
      if (hp < e.hp) {
        e.presses = 0;
        e.hp = hp;
      }
      e.lastAt = now;
      e.presses++;
      if (e.presses >= pressLimit && now >= e.until) {
        e.until = now + setAsideMs;
        e.presses = 0;
        return true;
      }
      return false;
    },
    noteHp(entity) {
      const id = Number(entity?.id) || 0;
      const e = id > 0 ? entries.get(id) : null;
      if (!e) return;
      const hp = readHp(entity);
      if (Number.isFinite(hp) && hp < e.hp) {
        e.presses = 0;
        e.hp = hp;
        e.until = 0;
      }
    },
    isSetAside(entityOrId, now = Date.now()) {
      const id = typeof entityOrId === 'object' && entityOrId ? Number(entityOrId.id) || 0 : Number(entityOrId) || 0;
      if (id <= 0) return false;
      const e = entries.get(id);
      if (!e || e.until <= now) return false;
      if (typeof entityOrId === 'object' && (Number(entityOrId.rarity) || 0) >= 2) return false;
      return true;
    },
    clear() {
      entries.clear();
    },
    size() {
      return entries.size;
    },
  };
}

export const targetSetAside = createTargetSetAside();
