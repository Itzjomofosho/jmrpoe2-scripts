export const BARRIER_PLAYER_EXCLUSION = 2;
export const BARRIER_MAX_ENTRIES = 64;

export function inferBarrierOwner(id) {
  const s = String(id || '');
  if (s.startsWith('stuck:')) return 'stuck';
  if (s.startsWith('quest')) return 'quest';
  if (/^(door|seal|fd|gate|passage)/i.test(s)) return 'mapper';
  return 'other';
}

export class BarrierRegistry {
  constructor() {
    this._meta = new Map();
    this._listeners = [];
    this.playerX = NaN;
    this.playerY = NaN;
  }

  setPlayerCell(x, y) {
    this.playerX = x;
    this.playerY = y;
  }

  onChange(fn) {
    if (typeof fn === 'function' && this._listeners.indexOf(fn) < 0) this._listeners.push(fn);
  }

  offChange(fn) {
    const i = this._listeners.indexOf(fn);
    if (i >= 0) this._listeners.splice(i, 1);
  }

  _emit(m) {
    for (let i = 0; i < this._listeners.length; i++) {
      try {
        this._listeners[i](m.x0, m.y0, m.x1, m.y1);
      } catch (_) {}
    }
  }

  nearPlayer(x, y, px = this.playerX, py = this.playerY) {
    return (
      Number.isFinite(px) &&
      Number.isFinite(py) &&
      Math.max(Math.abs(x - Math.floor(px)), Math.abs(y - Math.floor(py))) <= BARRIER_PLAYER_EXCLUSION
    );
  }

  record(id, x0, y0, x1, y1, count, meta = null) {
    const m = meta || {};
    const now = Number.isFinite(m.now) ? m.now : Date.now();
    const ttl = Number.isFinite(m.ttlMs) && m.ttlMs > 0 ? m.ttlMs : 0;
    const entry = {
      owner: m.owner || inferBarrierOwner(id),
      reason: m.reason || '',
      createdAt: now,
      expiresAt: ttl > 0 ? now + ttl : Infinity,
      x0,
      y0,
      x1,
      y1,
      count,
    };
    this._meta.delete(id);
    this._meta.set(id, entry);
    this._emit(entry);
    if (this._meta.size > BARRIER_MAX_ENTRIES) {
      for (const [bid, e] of this._meta) {
        if (bid !== id && e.owner !== 'mapper') return bid;
      }
      const first = this._meta.keys().next().value;
      return first !== id ? first : null;
    }
    return null;
  }

  forget(id) {
    const e = this._meta.get(id);
    if (!e) return false;
    this._meta.delete(id);
    this._emit(e);
    return true;
  }

  clear() {
    for (const e of this._meta.values()) this._emit(e);
    this._meta.clear();
  }

  get size() {
    return this._meta.size;
  }

  info(id) {
    return this._meta.get(id) || null;
  }

  shiftClock(gap) {
    if (!(gap > 0)) return;
    for (const e of this._meta.values()) {
      if (Number.isFinite(e.expiresAt) && e.expiresAt > 0) e.expiresAt += gap;
      if (Number.isFinite(e.createdAt) && e.createdAt > 0) e.createdAt += gap;
    }
  }

  expiredIds(now) {
    const out = [];
    for (const [id, e] of this._meta) if (now >= e.expiresAt) out.push(id);
    return out;
  }

  idsByOwner(owner) {
    const out = [];
    for (const [id, e] of this._meta) if (!owner || e.owner === owner) out.push(id);
    return out;
  }

  oldestOf(owners = null) {
    let best = null;
    let bestAt = Infinity;
    for (const [id, e] of this._meta) {
      if (Array.isArray(owners) && owners.length > 0 && owners.indexOf(e.owner) < 0) continue;
      if (e.createdAt < bestAt) {
        bestAt = e.createdAt;
        best = id;
      }
    }
    return best;
  }
}
