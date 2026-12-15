export const STALL_SHORT_WINDOW_MS = 3000;
export const STALL_SHORT_RADIUS = 3;
export const STALL_LONG_WINDOW_MS = 12000;
export const STALL_LONG_RADIUS = 12;
export const STALL_STEP_COOLDOWN_MS = 900;
export const STALL_SHORT_IDLE_RESET_MS = 400;
export const STALL_LONG_IDLE_RESET_MS = 1500;
export const STALL_GAP_RESET_MS = 1000;
export const STALL_STAGES = Object.freeze(['perp_step', 'dodge_roll', 'blacklist', 'town_portal']);
const SAMPLE_MIN_DT_MS = 100;
const RING = 192;

class SampleRing {
  constructor() {
    this.t = new Float64Array(RING);
    this.x = new Float64Array(RING);
    this.y = new Float64Array(RING);
    this.head = 0;
    this.len = 0;
  }
  clear() {
    this.head = 0;
    this.len = 0;
  }
  push(t, x, y) {
    if (this.len === RING) {
      this.head = (this.head + 1) % RING;
      this.len--;
    }
    const i = (this.head + this.len) % RING;
    this.t[i] = t;
    this.x[i] = x;
    this.y[i] = y;
    this.len++;
  }
  lastT() {
    return this.len > 0 ? this.t[(this.head + this.len - 1) % RING] : -Infinity;
  }
  trim(cutoff) {
    while (this.len > 1 && this.t[(this.head + 1) % RING] <= cutoff) {
      this.head = (this.head + 1) % RING;
      this.len--;
    }
  }
  spanMs(now) {
    return this.len > 0 ? now - this.t[this.head] : 0;
  }
  maxDisp() {
    if (this.len < 2) return 0;
    const ox = this.x[this.head];
    const oy = this.y[this.head];
    let m = 0;
    for (let k = 1; k < this.len; k++) {
      const i = (this.head + k) % RING;
      const d = Math.hypot(this.x[i] - ox, this.y[i] - oy);
      if (d > m) m = d;
    }
    return m;
  }
}

export class DisplacementStuckMonitor {
  constructor(cfg = null) {
    const c = cfg || {};
    this.window = Number.isFinite(c.window) ? c.window : STALL_SHORT_WINDOW_MS;
    this.radius = Number.isFinite(c.radius) ? c.radius : STALL_SHORT_RADIUS;
    this.longWindow = Number.isFinite(c.longWindow) ? c.longWindow : STALL_LONG_WINDOW_MS;
    this.longRadius = Number.isFinite(c.longRadius) ? c.longRadius : STALL_LONG_RADIUS;
    this.cooldown = Number.isFinite(c.cooldown) ? c.cooldown : STALL_STEP_COOLDOWN_MS;
    this._s = new SampleRing();
    this._l = new SampleRing();
    this.stage = 0;
    this.longStage = 0;
    this._anchorX = NaN;
    this._anchorY = NaN;
    this._longAnchorX = NaN;
    this._longAnchorY = NaN;
    this._idleSince = -1;
    this._lastObsAt = -1;
    this._lastCommitAt = -Infinity;
    this._lastAdviceLong = false;
    this.advice = { stuck: false, long: false, stage: '', reason: '', disp: 0 };
  }

  reset() {
    this._s.clear();
    this._l.clear();
    this.stage = 0;
    this.longStage = 0;
    this._anchorX = NaN;
    this._longAnchorX = NaN;
    this._idleSince = -1;
    this._lastObsAt = -1;
    this._lastCommitAt = -Infinity;
    this._lastAdviceLong = false;
  }

  restartWindows(now, x, y) {
    this._lastCommitAt = now;
    this._s.clear();
    this._l.clear();
    if (Number.isFinite(x) && Number.isFinite(y)) {
      this._s.push(now, x, y);
      this._l.push(now, x, y);
    }
  }

  noteProgress() {
    this._s.clear();
    this._l.clear();
    this._idleSince = -1;
  }

  _none() {
    const a = this.advice;
    a.stuck = false;
    a.long = false;
    a.stage = '';
    a.reason = '';
    a.disp = 0;
    return a;
  }

  observe(now, x, y, moving) {
    if (Number.isFinite(this._anchorX) && Math.hypot(x - this._anchorX, y - this._anchorY) >= 4) {
      this.stage = 0;
      this._anchorX = NaN;
    }
    if (
      Number.isFinite(this._longAnchorX) &&
      Math.hypot(x - this._longAnchorX, y - this._longAnchorY) >= this.longRadius
    ) {
      this.longStage = 0;
      this._longAnchorX = NaN;
    }
    const gap = this._lastObsAt >= 0 ? now - this._lastObsAt : 0;
    this._lastObsAt = now;
    if (gap >= STALL_GAP_RESET_MS || gap < 0) {
      this._s.clear();
      if (gap >= STALL_LONG_IDLE_RESET_MS || gap < 0) this._l.clear();
    }
    if (!moving) {
      if (this._idleSince < 0) this._idleSince = now;
      const idle = now - this._idleSince;
      if (idle >= STALL_SHORT_IDLE_RESET_MS) this._s.clear();
      if (idle >= STALL_LONG_IDLE_RESET_MS) this._l.clear();
      return this._none();
    }
    this._idleSince = -1;
    if (now - this._s.lastT() >= SAMPLE_MIN_DT_MS || this._s.len === 0) this._s.push(now, x, y);
    if (now - this._l.lastT() >= SAMPLE_MIN_DT_MS || this._l.len === 0) this._l.push(now, x, y);
    this._s.trim(now - this.window);
    this._l.trim(now - this.longWindow);
    if (now - this._lastCommitAt < this.cooldown) return this._none();

    let shortStuck = false;
    let disp = 0;
    if (this._s.len >= 2 && this._s.spanMs(now) >= this.window) {
      disp = this._s.maxDisp();
      shortStuck = disp < this.radius;
    }
    let longStuck = false;
    if (!shortStuck && this._l.len >= 2 && this._l.spanMs(now) >= this.longWindow) {
      disp = this._l.maxDisp();
      longStuck = disp < this.longRadius;
    }
    if (!shortStuck && !longStuck) return this._none();
    const a = this.advice;
    a.stuck = true;
    a.long = longStuck;
    a.disp = disp;
    if (longStuck) {
      a.stage = this.longStage >= 1 || this.stage >= 3 ? 'town_portal' : 'blacklist';
      a.reason = `prolonged oscillation/wall-slide stall (<${this.longRadius} cells in ${this.longWindow / 1000}s)`;
    } else {
      a.stage = STALL_STAGES[Math.min(this.stage, STALL_STAGES.length - 1)];
      a.reason = `physical stall (<${this.radius} cells in ${this.window / 1000}s)`;
    }
    this._lastAdviceLong = longStuck;
    return a;
  }

  commit(now, x, y) {
    this._lastCommitAt = now;
    if (this._lastAdviceLong) {
      this.longStage++;
      if (!Number.isFinite(this._longAnchorX)) {
        this._longAnchorX = x;
        this._longAnchorY = y;
      }
      if (this.longStage >= 2) this.longStage = 0;
    } else {
      this.stage++;
      if (!Number.isFinite(this._anchorX)) {
        this._anchorX = x;
        this._anchorY = y;
      }
      if (this.stage >= 4) this.stage = 0;
    }
    this._s.clear();
    this._s.push(now, x, y);
    this._l.clear();
    this._l.push(now, x, y);
  }
}

const _perp = { x: 0, y: 0, ok: false };
const PERP_RAY_DEG = Object.freeze([90, -90, 120, -120, 150, -150, 180, 60, -60, 30, -30, 0]);
const PERP_RAY_BONUS = Object.freeze([4.0, 3.0, 2.8, 2.4, 2.2, 2.0, 2.5, 0.8, 0.6, 0.2, 0.1, 0]);
export const PERP_MAX_RAY_CELLS = 20;
export const PERP_MIN_CLEAR_DEPTH = 3;
export function pickPerpendicularWalkableCell(walkFn, px, py, gx, gy, flip = false, dist = 12) {
  _perp.ok = false;
  if (typeof walkFn !== 'function' || !Number.isFinite(px) || !Number.isFinite(py)) return _perp;
  let ox = Math.round(px);
  let oy = Math.round(py);
  if (!walkFn(ox, oy)) {
    let bd = Infinity;
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const d = dx * dx + dy * dy;
        if (d < bd && d <= 16 && walkFn(ox + dx, oy + dy)) {
          bd = d;
          px = ox + dx;
          py = oy + dy;
        }
      }
    }
    ox = Math.round(px);
    oy = Math.round(py);
  }
  const cap = Number.isFinite(dist) && dist >= PERP_MIN_CLEAR_DEPTH ? Math.min(PERP_MAX_RAY_CELLS, dist | 0) : 12;
  const base = Math.hypot(gx - px, gy - py) > 0.5 ? Math.atan2(gy - py, gx - px) : 0;
  const side = flip ? -1 : 1;
  let best = -1;
  for (let k = 0; k < PERP_RAY_DEG.length; k++) {
    const deg = PERP_RAY_DEG[k];
    const ang = base + ((deg === 180 || deg === 0 ? deg : deg * side) * Math.PI) / 180;
    const ux = Math.cos(ang);
    const uy = Math.sin(ang);
    let depth = 0;
    let sx = ox;
    let sy = oy;
    for (let s = 1; s <= PERP_MAX_RAY_CELLS; s++) {
      const cx = Math.round(px + ux * s);
      const cy = Math.round(py + uy * s);
      if (!walkFn(cx, cy)) break;
      depth = s;
      if (s <= cap) {
        sx = cx;
        sy = cy;
      }
    }
    if (depth < PERP_MIN_CLEAR_DEPTH) continue;
    let open = 0;
    for (let oy2 = -1; oy2 <= 1; oy2++) {
      for (let ox2 = -1; ox2 <= 1; ox2++) if (walkFn(sx + ox2, sy + oy2)) open++;
    }
    const score = Math.min(depth, 16) * 2.5 + open * 1.2 + PERP_RAY_BONUS[k];
    if (score > best) {
      best = score;
      _perp.x = sx;
      _perp.y = sy;
      _perp.ok = true;
    }
  }
  return _perp;
}

export const WATCHDOG_FIELD_WINDOW_MS = 75000;
export const WATCHDOG_TOWN_WINDOW_MS = 55000;
export const WATCHDOG_FIELD_BOX = 45;
export const WATCHDOG_TOWN_BOX = 32;
export const WATCHDOG_TRAVEL_LOOKBACK_MS = 10000;
export const WATCHDOG_TRAVEL_MIN_CELLS = 80;
export const WATCHDOG_TRAVEL_CAP_FACTOR = 3;
export const WATCHDOG_GAP_RESET_MS = 5000;

export class NoProgressWatchdog {
  constructor() {
    this._anchorAt = -1;
    this._minX = 0;
    this._maxX = 0;
    this._minY = 0;
    this._maxY = 0;
    this._boxAt = -1;
    this._travel = new SampleRing();
    this._lastObsAt = -1;
    this.verdict = { stalled: false, reason: '', spanCells: 0, idleMs: 0 };
  }

  reset(now = -1) {
    this._anchorAt = now;
    this._boxAt = -1;
    this._lastObsAt = -1;
    this._travel.clear();
  }

  noteProgress(now) {
    this._anchorAt = now;
    this._boxAt = -1;
  }

  observe(now, x, y, inTown = false) {
    const v = this.verdict;
    v.stalled = false;
    v.reason = '';
    if (this._lastObsAt >= 0 && (now - this._lastObsAt >= WATCHDOG_GAP_RESET_MS || now < this._lastObsAt)) {
      this._anchorAt = now;
      this._boxAt = -1;
      this._travel.clear();
    }
    this._lastObsAt = now;
    if (this._anchorAt < 0) this._anchorAt = now;
    const win = inTown ? WATCHDOG_TOWN_WINDOW_MS : WATCHDOG_FIELD_WINDOW_MS;
    const box = inTown ? WATCHDOG_TOWN_BOX : WATCHDOG_FIELD_BOX;
    if (this._boxAt < 0) {
      this._boxAt = now;
      this._minX = this._maxX = x;
      this._minY = this._maxY = y;
    } else {
      if (x < this._minX) this._minX = x;
      if (x > this._maxX) this._maxX = x;
      if (y < this._minY) this._minY = y;
      if (y > this._maxY) this._maxY = y;
    }
    const span = Math.max(this._maxX - this._minX, this._maxY - this._minY);
    v.spanCells = span;
    if (span >= box) {
      this._boxAt = now;
      this._minX = this._maxX = x;
      this._minY = this._maxY = y;
    } else if (now - this._boxAt >= win) {
      v.stalled = true;
      v.reason = 'box_oscillation';
      return v;
    }
    if (now - this._travel.lastT() >= 500 || this._travel.len === 0) this._travel.push(now, x, y);
    this._travel.trim(now - WATCHDOG_TRAVEL_LOOKBACK_MS);
    const idle = now - this._anchorAt;
    v.idleMs = idle;
    if (idle >= win) {
      const ti = (this._travel.head + this._travel.len - 1) % RING;
      const travelled =
        this._travel.len >= 2
          ? Math.hypot(
              this._travel.x[ti] - this._travel.x[this._travel.head],
              this._travel.y[ti] - this._travel.y[this._travel.head]
            )
          : 0;
      if (travelled >= WATCHDOG_TRAVEL_MIN_CELLS && idle < win * WATCHDOG_TRAVEL_CAP_FACTOR) return v;
      v.stalled = true;
      v.reason = 'macro_no_progress';
    }
    return v;
  }
}

export const STALL_COMBAT_QUIET_MS = 1500;

const _ctx = { lastCombatAt: 0, inTown: false, progress: false };

export function stallCtx(lastCombatAt, inTown = false, progress = false) {
  _ctx.lastCombatAt = Number(lastCombatAt) || 0;
  _ctx.inTown = Boolean(inTown);
  _ctx.progress = Boolean(progress);
  return _ctx;
}

export function observeStaged(mon, now, x, y, moving, ctx = null) {
  const c = ctx || null;
  if (c && c.progress) mon.noteProgress();
  const inCombat = Boolean(c && c.lastCombatAt > 0 && now - c.lastCombatAt < STALL_COMBAT_QUIET_MS);
  const adv = mon.observe(now, x, y, Boolean(moving) && !inCombat);
  if (adv.stuck && c && c.inTown) {
    if (adv.stage === 'dodge_roll') adv.stage = 'perp_step';
    else if (adv.stage === 'town_portal') adv.stage = 'blacklist';
  }
  return adv;
}
