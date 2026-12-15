const CAP = 48;
const _slots = [];
for (let i = 0; i < CAP; i++) _slots.push({ x: 0, y: 0, r: 0, until: 0, sev: 0, kind: '' });

export function publishHazard(x, y, r, until, sev = 1, kind = 'ground', now = Date.now()) {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !(r > 0) || !(until > now)) return false;
  let free = -1;
  let oldest = 0;
  for (let i = 0; i < CAP; i++) {
    const s = _slots[i];
    if (s.until <= now) {
      if (free < 0) free = i;
      continue;
    }
    if (s.kind === kind && Math.hypot(s.x - x, s.y - y) <= Math.max(s.r, r) * 0.5) {
      s.x = x;
      s.y = y;
      s.r = Math.max(s.r * 0.5, r);
      s.until = Math.max(s.until, until);
      s.sev = Math.max(s.sev, sev);
      return true;
    }
    if (_slots[oldest].until > s.until) oldest = i;
  }
  const s = _slots[free >= 0 ? free : oldest];
  s.x = x;
  s.y = y;
  s.r = r;
  s.until = until;
  s.sev = sev;
  s.kind = kind;
  return true;
}

export function hazardAt(x, y, now = Date.now(), margin = 0) {
  let best = null;
  for (let i = 0; i < CAP; i++) {
    const s = _slots[i];
    if (s.until <= now) continue;
    if (Math.hypot(s.x - x, s.y - y) > s.r + margin) continue;
    if (!best || s.sev > best.sev) best = s;
  }
  return best;
}

export function isCellDangerous(x, y, now = Date.now(), margin = 0) {
  return hazardAt(x, y, now, margin) !== null;
}

function segPointDist(ax, ay, bx, by, px, py) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return Math.hypot(ax + dx * t - px, ay + dy * t - py);
}

export function segmentDangerUntil(ax, ay, bx, by, now = Date.now(), margin = 0) {
  let until = 0;
  for (let i = 0; i < CAP; i++) {
    const s = _slots[i];
    if (s.until <= now) continue;
    if (Math.hypot(s.x - ax, s.y - ay) <= s.r) continue;
    if (segPointDist(ax, ay, bx, by, s.x, s.y) <= s.r + margin && s.until > until) until = s.until;
  }
  return until;
}

export function activeHazardCount(now = Date.now()) {
  let n = 0;
  for (let i = 0; i < CAP; i++) if (_slots[i].until > now) n++;
  return n;
}

export function clearHazards() {
  for (let i = 0; i < CAP; i++) _slots[i].until = 0;
}

export const HAZARD_REGISTRY_CAP = CAP;
