import { FrontierCellBlacklist } from '../nav/recovery_guards.js';

export const FRONTIER_ATTEMPT_LIMIT = 3;
export const FRONTIER_MIN_PROGRESS_CELLS = 4;
export const FRONTIER_CLUSTER_BAN_RADIUS = 18;
export const FRONTIER_CLUSTER_BAN_MS = 60000;
export const FRONTIER_UNREACHABLE_BAN_MS = 45000;
export const FRONTIER_UNREACHABLE_BAN_RADIUS = 8;
export const FRONTIER_REACHED_CELLS = 10;
export const FRONTIER_RESEED_MS = 4000;
export const FRONTIER_RESEED_PCT = 99;
export const FRONTIER_BAN_CAP = 256;
export const FRONTIER_RESEED_FLOOD_BUDGET = 40000;
const EXPLORED_CACHE_MS = 500;

export class TargetBanList {
  constructor(cap = FRONTIER_BAN_CAP) {
    this.cap = cap;
    this.bans = new Map();
  }

  clear() {
    this.bans.clear();
  }

  get size() {
    return this.bans.size;
  }

  sweep(now) {
    for (const [k, b] of this.bans) if (now >= b.until) this.bans.delete(k);
  }

  ban(x, y, now, ms, radius, reason = '') {
    if (![x, y, now, ms].every(Number.isFinite)) return;
    const key = Math.round(x) + ',' + Math.round(y);
    const prev = this.bans.get(key);
    const until = now + ms;
    if (prev) {
      prev.until = Math.max(prev.until, until);
      prev.r = Math.max(prev.r, radius);
      prev.reason = reason;
      return;
    }
    if (this.bans.size >= this.cap) {
      this.sweep(now);
      if (this.bans.size >= this.cap) {
        let dk = null;
        let du = Infinity;
        for (const [k, b] of this.bans) {
          if (b.until < du) {
            du = b.until;
            dk = k;
          }
        }
        if (dk !== null) this.bans.delete(dk);
      }
    }
    this.bans.set(key, { x, y, r: radius, until, reason });
  }

  isBanned(x, y, now) {
    for (const b of this.bans.values()) {
      if (now >= b.until) continue;
      if (Math.hypot(x - b.x, y - b.y) <= b.r) return true;
    }
    return false;
  }
}

export class FrontierSelector {
  constructor(coverage) {
    this.coverage = coverage;
    this._skipNow = 0;
    this._skip = (x, y) => this.bans.isBanned(x, y, this._skipNow) || this.cellBans.isBanned(x, y, this._skipNow);
    this.bans = new TargetBanList();
    this.cellBans = new FrontierCellBlacklist();
    this.target = null;
    this._attempts = new Map();
    this._lastReseedAt = -Infinity;
    this.reseeds = 0;
    this.lastReason = '';
    this._explPct = NaN;
    this._explAt = -Infinity;
    this._ownFlood = false;
  }

  _explored(now) {
    if (now - this._explAt >= EXPLORED_CACHE_MS || now < this._explAt) {
      this._explPct = this.coverage.exploredPercent();
      this._explAt = now;
    }
    return this._explPct;
  }

  reset() {
    this.bans.clear();
    this.cellBans.clear();
    this.target = null;
    this._attempts.clear();
    this._lastReseedAt = -Infinity;
    this._explAt = -Infinity;
    this._ownFlood = false;
  }

  _clusterKey(x, y) {
    const c = FRONTIER_CLUSTER_BAN_RADIUS;
    return Math.floor(x / c) + ',' + Math.floor(y / c);
  }

  _drop(reason) {
    this.target = null;
    this.lastReason = reason;
  }

  _closeAttempt(now) {
    const t = this.target;
    if (!t) return;
    const progress = t.startDist - t.bestDist;
    if (progress >= FRONTIER_MIN_PROGRESS_CELLS) {
      this._attempts.delete(this._clusterKey(t.x, t.y));
      return;
    }
    const k = this._clusterKey(t.x, t.y);
    const n = (this._attempts.get(k) || 0) + 1;
    if (n >= FRONTIER_ATTEMPT_LIMIT) {
      this._attempts.delete(k);
      this.bans.ban(t.x, t.y, now, FRONTIER_CLUSTER_BAN_MS, FRONTIER_CLUSTER_BAN_RADIUS, 'no-progress');
    } else {
      if (this._attempts.size >= FRONTIER_BAN_CAP) this._attempts.clear();
      this._attempts.set(k, n);
    }
  }

  noteRouteVerdict(verdict, now, px = NaN, py = NaN) {
    const t = this.target;
    if (!t) return false;
    if (verdict === 'unreachable') {
      this.coverage.markUnreachable(t.x, t.y);
      this.bans.ban(t.x, t.y, now, FRONTIER_UNREACHABLE_BAN_MS, FRONTIER_UNREACHABLE_BAN_RADIUS, 'unreachable');
      this._drop('unreachable');
      return true;
    }
    if (verdict === 'stalled') {
      if (Number.isFinite(px) && Number.isFinite(t.fromX)) {
        this.cellBans.noteAttempt(t.x, t.y, Math.hypot(px - t.fromX, py - t.fromY), now);
      }
      this._closeAttempt(now);
      this._drop('stalled');
      return true;
    }
    return false;
  }

  _reseed(px, py, now) {
    if (now >= this._lastReseedAt && now - this._lastReseedAt < FRONTIER_RESEED_MS) return false;
    const cov = this.coverage;
    const pct = cov.exploredPercent();
    if (!(pct >= FRONTIER_RESEED_PCT || cov.unexploredCount() === 0)) return false;
    this._lastReseedAt = now;
    this.reseeds++;
    this._explAt = -Infinity;
    this._ownFlood = cov.reseedReachability(px, py);
    return true;
  }

  pick(px, py, now) {
    const cov = this.coverage;
    if (!cov || !cov.ready()) return null;
    if (this._ownFlood) {
      if (cov.reachFloodPending() && cov.stepReachFlood(FRONTIER_RESEED_FLOOD_BUDGET) === -1) return null;
      this._ownFlood = false;
      this._explAt = -Infinity;
    }
    this.bans.sweep(now);
    const t = this.target;
    if (t) {
      const d = Math.hypot(t.x - px, t.y - py);
      if (d < t.bestDist) t.bestDist = d;
      if (d <= FRONTIER_REACHED_CELLS || cov.isVisited(t.x, t.y)) {
        this._attempts.delete(this._clusterKey(t.x, t.y));
        this._drop(d <= FRONTIER_REACHED_CELLS ? 'reached' : 'visited');
      } else if (
        cov.isUnreachable(t.x, t.y) ||
        this.bans.isBanned(t.x, t.y, now) ||
        this.cellBans.isBanned(t.x, t.y, now)
      ) {
        this._drop('banned');
      } else {
        return { x: t.x, y: t.y, explored: this._explored(now), reason: 'sticky' };
      }
    }
    this._skipNow = now;
    const skip = this._skip;
    let wp = cov.nextWaypoint(px, py, skip);
    if (!wp.ok && this._reseed(px, py, now)) {
      if (this._ownFlood) return null;
      wp = cov.nextWaypoint(px, py, skip);
    }
    if (!wp.ok) return null;
    const startDist = Math.hypot(wp.x - px, wp.y - py);
    this.target = { x: wp.x, y: wp.y, startDist, bestDist: startDist, pickedAt: now, fromX: px, fromY: py };
    return { x: wp.x, y: wp.y, explored: this._explored(now), reason: 'new' };
  }
}
