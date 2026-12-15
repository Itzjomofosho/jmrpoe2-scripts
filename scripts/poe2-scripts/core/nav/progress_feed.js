let _seq = 0;
let _lastAt = 0;
let _lastKind = '';
const _counts = { kill: 0, pickup: 0, objective: 0, other: 0 };
let _lastXp = NaN;

export function noteRealProgress(kind, now = Date.now()) {
  _seq++;
  _lastAt = now;
  const k = kind === 'kill' || kind === 'pickup' || kind === 'objective' ? kind : 'other';
  _lastKind = k;
  _counts[k]++;
  return _seq;
}

export function progressSeq() {
  return _seq;
}

export function createProgressCursor() {
  return { seen: _seq };
}

export function progressSince(cursor) {
  if (!cursor) return false;
  if (cursor.seen === _seq) return false;
  cursor.seen = _seq;
  return true;
}

export function observePlayerXp(xp, now = Date.now()) {
  const v = Number(xp);
  if (!Number.isFinite(v) || v < 0) return false;
  const prev = _lastXp;
  _lastXp = v;
  if (Number.isFinite(prev) && v > prev) {
    noteRealProgress('kill', now);
    return true;
  }
  return false;
}

const _stats = { seq: 0, lastAt: 0, lastKind: '', kills: 0, pickups: 0, objectives: 0 };
export function progressStats() {
  _stats.seq = _seq;
  _stats.lastAt = _lastAt;
  _stats.lastKind = _lastKind;
  _stats.kills = _counts.kill;
  _stats.pickups = _counts.pickup;
  _stats.objectives = _counts.objective;
  return _stats;
}

export function resetProgressFeed() {
  _seq = 0;
  _lastAt = 0;
  _lastKind = '';
  _counts.kill = 0;
  _counts.pickup = 0;
  _counts.objective = 0;
  _counts.other = 0;
  _lastXp = NaN;
}
