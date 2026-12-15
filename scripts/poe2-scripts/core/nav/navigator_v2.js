import { NavSearch, SEARCH_STATUS } from './astar_search.js';
import { RouteTracker, lookaheadLOS, compactRouteVertices, ROUTE_LOOKAHEAD_CELLS } from './route_tracker.js';
import { DisplacementStuckMonitor, NoProgressWatchdog, pickPerpendicularWalkableCell, observeStaged } from './stall.js';
import { LoopRecoveryPause } from './recovery_guards.js';
import { activeHazardCount, hazardAt, segmentDangerUntil } from '../combat/hazard_registry.js';
import { shiftTime, shiftTimes } from '../session/clock.js';

export const GOTO_REPLAN_THROTTLE_MS = 1000;
export const GOTO_STEPPING_STONE_CELLS = 140;
export const GOTO_TERMINAL_RETRY_MS = 1000;
export const GOTO_ARRIVE_CELLS = 3;
export const GOTO_REPLAN_CAP = 3;
export const GOTO_REPLAN_WINDOW_MS = 20000;
const GOAL_SAME_CELLS = 3;
export const HAZARD_STEP_COST = 8;
export const HAZARD_MIN_LEFT_MS = 300;
export const HAZARD_MARGIN_CELLS = 1;
export const HAZARD_REPLAN_THROTTLE_MS = 750;
export const HAZARD_ROUTE_CHECK_VERTICES = 4;
export const HAZARD_SAME_SET_BACKOFF_MS = 3000;

const _NO_OPTS = Object.freeze({});

function _badGoToArgs(goal, player, now) {
  if (!goal || !player || !Number.isFinite(now)) return true;
  return !(
    Number.isFinite(goal.x) &&
    Number.isFinite(goal.y) &&
    Number.isFinite(player.x) &&
    Number.isFinite(player.y)
  );
}

export class NavigatorV2 {
  constructor(deps = null) {
    const d = deps || {};
    this.stoneFn = null;
    this.gridTrust = null;
    this.search = new NavSearch({ slice: d.slice, maxNodes: d.maxNodes });
    this.tracker = new RouteTracker({ cellCentre: 0.5 });
    this.stall = new DisplacementStuckMonitor();
    this.watchdog = new NoProgressWatchdog();
    this.loopPause = new LoopRecoveryPause();
    this.lookahead = Number.isFinite(d.lookahead) ? d.lookahead : ROUTE_LOOKAHEAD_CELLS;
    this.configure(d);
    this.path = null;
    this._goalX = NaN;
    this._goalY = NaN;
    this._goalR = 0;
    this._searchX = NaN;
    this._searchY = NaN;
    this._pathTX = NaN;
    this._pathTY = NaN;
    this._stoneTried = false;
    this._lastReplanAt = -Infinity;
    this._flip = false;
    this._terminal = '';
    this._terminalReason = '';
    this._terminalAt = 0;
    this._replanTimes = [0, 0, 0];
    this._replanN = 0;
    this._blockers = null;
    this._obstacles = null;
    this._rawWalk = null;
    this._blockSig = '';
    this._walkWrapped = (x, y) => this._walkBlocked(x, y);
    this._hazNow = 0;
    this._hazLive = false;
    this._hazReplanAt = -Infinity;
    this._hazReplanN = -1;
    this._dangerHoldUntil = 0;
    this.dangerWaitFn = null;
    this._hazCost = { get: (x, y) => this._hazardCost(x, y) };
    this.lastCombatAt = 0;
    this.inTown = false;
    this._stallCtx = { lastCombatAt: 0, inTown: false, progress: false };
    this.configure(d);
    this.verdict = {
      status: 'pending',
      x: 0,
      y: 0,
      wpX: 0,
      wpY: 0,
      cursor: 0,
      reason: '',
      stage: '',
      long: false,
      pause: '',
      waitMs: 0,
    };
  }

  configure(deps) {
    const d = deps || {};
    if (typeof d.walkFn === 'function') this._rawWalk = d.walkFn;
    if (d.blockers !== undefined)
      this._blockers = Array.isArray(d.blockers) && d.blockers.length > 0 ? d.blockers : null;
    if (d.obstacles !== undefined) {
      const ob = d.obstacles;
      this._obstacles = ob && typeof ob.isHardBlocked === 'function' && !(ob.hardCount === 0) ? ob : null;
    }
    if (this._rawWalk) this.walkFn = this._blockers || this._obstacles ? this._walkWrapped : this._rawWalk;
    if (typeof d.losFn === 'function') this.losFn = d.losFn;
    if (Number.isFinite(d.width)) this.width = d.width | 0;
    if (Number.isFinite(d.height)) this.height = d.height | 0;
    if (d.clearance !== undefined) this.clearance = d.clearance || null;
    if (d.stoneFn !== undefined) this.stoneFn = typeof d.stoneFn === 'function' ? d.stoneFn : null;
    if (d.gridTrust !== undefined) this.gridTrust = d.gridTrust || null;
    if (d.dangerWaitFn !== undefined) this.dangerWaitFn = typeof d.dangerWaitFn === 'function' ? d.dangerWaitFn : null;
  }

  _hazardCost(x, y) {
    const now = this._hazNow;
    const h = hazardAt(x + 0.5, y + 0.5, now, HAZARD_MARGIN_CELLS);
    if (!h || h.until - now < HAZARD_MIN_LEFT_MS) return 0;
    return HAZARD_STEP_COST * (h.sev > 0 ? Math.min(3, h.sev) : 1);
  }

  _segDanger(ax, ay, bx, by) {
    if (!this._hazLive) return 0;
    const u = segmentDangerUntil(ax, ay, bx, by, this._hazNow, HAZARD_MARGIN_CELLS);
    return u - this._hazNow >= HAZARD_MIN_LEFT_MS ? u : 0;
  }

  _routeHitByHazard(px, py) {
    const p = this.path;
    if (!this._hazLive || !p) return false;
    let ax = px;
    let ay = py;
    const end = Math.min(p.length, this.tracker.cursor + HAZARD_ROUTE_CHECK_VERTICES);
    for (let i = this.tracker.cursor; i < end; i++) {
      const bx = p[i].x + 0.5;
      const by = p[i].y + 0.5;
      if (this._segDanger(ax, ay, bx, by) > 0) return true;
      ax = bx;
      ay = by;
    }
    return false;
  }

  shiftClock(gap) {
    if (!(gap > 0)) return;
    this._lastReplanAt = shiftTime(this._lastReplanAt, gap);
    this._terminalAt = shiftTime(this._terminalAt, gap);
    this._hazReplanAt = shiftTime(this._hazReplanAt, gap);
    this._dangerHoldUntil = shiftTime(this._dangerHoldUntil, gap);
    shiftTimes(this._replanTimes, gap);
    this.loopPause.shiftClock(gap);
    if (this.gridTrust && typeof this.gridTrust.shiftClock === 'function') this.gridTrust.shiftClock(gap);
    this.stall.reset();
    this.watchdog.reset();
  }

  _walkBlocked(x, y) {
    if (!this._rawWalk(x, y)) return false;
    const gx = this._goalX;
    const gy = this._goalY;
    const keep = Math.max(2, this._goalR + 1);
    if (Number.isFinite(gx) && Math.abs(x - gx) <= keep && Math.abs(y - gy) <= keep) return true;
    const bl = this._blockers;
    if (bl) {
      for (let i = 0; i < bl.length; i++) {
        const b = bl[i];
        if (b && b.size > 0 && Math.abs(x - b.x) <= b.size && Math.abs(y - b.y) <= b.size) return false;
      }
    }
    const ob = this._obstacles;
    if (ob && ob.isHardBlocked(x + 0.5, y + 0.5)) return false;
    return true;
  }

  _gridUntrusted(now, px, py) {
    return Boolean(this.gridTrust && !this.gridTrust.observe(now, this._rawWalk, this.width, this.height, px, py));
  }

  _replanAllowed(now) {
    const t = this._replanTimes;
    let n = 0;
    for (let i = 0; i < t.length; i++) if (t[i] > 0 && now - t[i] < GOTO_REPLAN_WINDOW_MS) n++;
    if (n >= GOTO_REPLAN_CAP) return false;
    t[this._replanN++ % t.length] = now > 0 ? now : 1;
    return true;
  }

  reset() {
    this.search.release();
    this.tracker.clear();
    this.stall.reset();
    this.watchdog.reset();
    this.loopPause.reset();
    this.path = null;
    this._goalX = NaN;
    this._goalY = NaN;
    this._pathTX = NaN;
    this._pathTY = NaN;
    this._stoneTried = false;
    this._lastReplanAt = -Infinity;
    this._terminal = '';
    this._replanTimes.fill(0);
    this._hazReplanAt = -Infinity;
    this._dangerHoldUntil = 0;
  }

  noteProgress(now) {
    this.stall.noteProgress();
    this.watchdog.noteProgress(now);
  }

  _v(status, reason = '') {
    const v = this.verdict;
    v.status = status;
    v.reason = reason;
    v.stage = '';
    v.long = false;
    v.pause = '';
    v.waitMs = 0;
    return v;
  }

  _terminalVerdict(status, reason, now) {
    this._terminal = status;
    this._terminalReason = reason;
    this._terminalAt = now;
    return this._v(status, reason);
  }

  clearSticky() {
    this._terminal = '';
  }

  _beginSearch(px, py, gx, gy, radius) {
    this._searchX = gx;
    this._searchY = gy;
    return this.search.begin(this.walkFn, this.width, this.height, px, py, gx, gy, {
      goalRadius: radius,
      clearance: this.clearance,
      extraCost: this._hazLive ? this._hazCost : null,
    });
  }

  _steppingStone(px, py) {
    const dx = this._goalX - px;
    const dy = this._goalY - py;
    const d = Math.hypot(dx, dy);
    if (d <= GOTO_STEPPING_STONE_CELLS) return false;
    this._stoneTried = true;
    let sx = NaN;
    let sy = NaN;
    if (this.stoneFn) {
      const r = this.stoneFn(px, py, this._goalX, this._goalY, GOTO_STEPPING_STONE_CELLS);
      if (r && r.ok && Number.isFinite(r.x) && Number.isFinite(r.y)) {
        sx = r.x;
        sy = r.y;
      }
    }
    if (!Number.isFinite(sx)) {
      const s = GOTO_STEPPING_STONE_CELLS / d;
      sx = Math.round(px + dx * s);
      sy = Math.round(py + dy * s);
    }
    const st = this._beginSearch(px, py, sx, sy, 0);
    return st === SEARCH_STATUS.PENDING;
  }

  goTo(goal, player, now, opts = null) {
    const o = opts || _NO_OPTS;
    if (_badGoToArgs(goal, player, now)) {
      return this._v('invalid', 'bad-args');
    }
    if (typeof this.walkFn !== 'function' || !(this.width > 0) || !(this.height > 0)) {
      return this._v('invalid', 'no-grid');
    }
    const px = player.x;
    const py = player.y;
    if (this._gridUntrusted(now, px, py)) return this._v('invalid', 'grid-untrusted');
    if (o.progress) this.noteProgress(now);
    this._hazNow = now;
    this._hazLive = activeHazardCount(now) > 0;
    const radius = Number.isFinite(goal.radius) && goal.radius > 0 ? goal.radius : 0;
    if (goal.x < 0 || goal.y < 0 || goal.x >= this.width || goal.y >= this.height) {
      return this._v('invalid', 'goal-off-grid');
    }
    const sig = this._blockerSig();
    if (sig !== this._blockSig) {
      this._blockSig = sig;
      if (this.path) {
        this.path = null;
        this.tracker.clear();
        this._terminal = '';
        if (Number.isFinite(this._goalX)) this._beginSearch(px, py, this._goalX, this._goalY, this._goalR);
      }
    }
    const goalChanged =
      !Number.isFinite(this._goalX) ||
      Math.hypot(goal.x - this._goalX, goal.y - this._goalY) > GOAL_SAME_CELLS ||
      radius !== this._goalR;
    if (goalChanged) {
      this._terminal = '';
      this._goalX = goal.x;
      this._goalY = goal.y;
      this._goalR = radius;
      this._stoneTried = false;
      this.path = null;
      this.tracker.clear();
      this._replanTimes.fill(0);
      this._beginSearch(px, py, goal.x, goal.y, radius);
    }

    if (!goalChanged && this._terminal && !this.path && this.search.status !== SEARCH_STATUS.PENDING) {
      if (this._terminal === 'unreachable' || now - this._terminalAt < GOTO_TERMINAL_RETRY_MS) {
        return this._v(this._terminal, this._terminalReason);
      }
      this._terminal = '';
      this._stoneTried = false;
      this._beginSearch(px, py, this._goalX, this._goalY, radius);
    }

    let st = this.search.status;
    if (st === SEARCH_STATUS.PENDING) st = this.search.step(o.slice);
    if (st === SEARCH_STATUS.FOUND) {
      const raw = this.search.path();
      this.search.status = SEARCH_STATUS.IDLE;
      if (raw && raw.length > 0) {
        this.path = compactRouteVertices(raw);
        this._pathTX = this._searchX;
        this._pathTY = this._searchY;
        this.tracker.setPath(this.path, px, py, this.path.length > 1 ? 1 : 0);
      }
    } else if (st === SEARCH_STATUS.BUDGET) {
      if (!this._stoneTried && this._steppingStone(px, py)) return this._v('pending', 'stepping-stone');
      this.search.status = SEARCH_STATUS.IDLE;
      if (!this.path) return this._terminalVerdict('budget', this.search.reason, now);
    } else if (st === SEARCH_STATUS.UNREACHABLE || st === SEARCH_STATUS.INVALID) {
      const reason = this.search.reason;
      this.search.status = SEARCH_STATUS.IDLE;
      this.path = null;
      this.tracker.clear();
      if (this._stoneTried && st === SEARCH_STATUS.UNREACHABLE) {
        return this._terminalVerdict('budget', 'stepping-stone-' + reason, now);
      }
      return this._terminalVerdict(st === SEARCH_STATUS.UNREACHABLE ? 'unreachable' : 'invalid', reason, now);
    }
    if (!this.path) return this._v('pending', 'searching');

    const moving = this._commandedMoving(o, now);
    const adv = observeStaged(this.stall, now, px, py, moving, this._fillStallCtx(o));
    if (adv.stuck) {
      this.stall.commit(now, px, py);
      this.loopPause.noteUnstuck(now);
      const v = this._v('stalled', adv.reason);
      v.stage = adv.stage;
      v.long = adv.long;
      v.pause = this.loopPause.pauseReason(now);
      const wp =
        this.tracker.cursor < this.path.length ? this.path[this.tracker.cursor] : this.path[this.path.length - 1];
      this._flip = !this._flip;
      const perp = pickPerpendicularWalkableCell(this.walkFn, px, py, wp.x, wp.y, this._flip);
      v.x = perp.ok ? perp.x : px;
      v.y = perp.ok ? perp.y : py;
      this._lastReplanAt = -Infinity;
      return v;
    }
    if (moving) {
      const wd = this.watchdog.observe(now, px, py, Boolean(o.inTown));
      if (wd.stalled) {
        const v = this._v('stalled', wd.reason);
        v.stage = 'blacklist';
        v.long = true;
        this.loopPause.noteLoopRecovery(now);
        v.pause = this.loopPause.pauseReason(now);
        this.watchdog.noteProgress(now);
        return v;
      }
    }

    const ts = this.tracker.update(px, py, now, this.losFn);
    const inGoalRadius = radius > 0 && Math.hypot(px - this._goalX, py - this._goalY) <= radius;
    if (ts.arrived && !inGoalRadius && (this._pathTX !== this._goalX || this._pathTY !== this._goalY)) {
      this.path = null;
      this.tracker.clear();
      this._stoneTried = false;
      this._beginSearch(px, py, this._goalX, this._goalY, radius);
      return this._v('pending', 'stepping-stone-reached');
    }
    if (inGoalRadius) return this._v('arrived');
    if (ts.arrived) return this._finalApproach(px, py, radius, now);
    if (ts.needsReplan && now - this._lastReplanAt >= GOTO_REPLAN_THROTTLE_MS && this._replanAllowed(now)) {
      this._lastReplanAt = now;
      this._stoneTried = false;
      this._beginSearch(px, py, this._goalX, this._goalY, radius);
    } else {
      this._maybeHazardReplan(px, py, now, radius);
    }
    const v = this._steerVerdict(px, py, ts, now, radius);
    this._applyDangerWait(v, px, py, now);
    return v;
  }

  _finalApproach(px, py, radius, now) {
    const end = this.path[this.path.length - 1];
    const dEnd = Math.hypot(px - (end.x + 0.5), py - (end.y + 0.5));
    if (dEnd <= GOTO_ARRIVE_CELLS) return this._v('arrived');
    const prev = this.path.length > 1 ? this.path[this.path.length - 2] : end;
    const ex = end.x - prev.x;
    const ey = end.y - prev.y;
    const el2 = ex * ex + ey * ey;
    const tt = el2 > 0 ? Math.max(0, Math.min(1, ((px - prev.x) * ex + (py - prev.y) * ey) / el2)) : 0;
    const offLast = Math.hypot(px - (prev.x + ex * tt), py - (prev.y + ey * tt));
    if (offLast > this.tracker.offPath && this._replanAllowed(now)) {
      this.path = null;
      this.tracker.clear();
      this._stoneTried = false;
      this._beginSearch(px, py, this._goalX, this._goalY, radius);
      return this._v('pending', 'route-stale');
    }
    const v = this._v('move', 'final-approach');
    v.x = end.x + 0.5;
    v.y = end.y + 0.5;
    v.wpX = end.x;
    v.wpY = end.y;
    v.cursor = this.path.length;
    return v;
  }

  _maybeHazardReplan(px, py, now, radius) {
    if (this.search.status === SEARCH_STATUS.PENDING || now - this._hazReplanAt < HAZARD_REPLAN_THROTTLE_MS) return;
    if (!this._routeHitByHazard(px, py)) return;
    const n = activeHazardCount(now);
    if (n === this._hazReplanN && now - this._hazReplanAt < HAZARD_SAME_SET_BACKOFF_MS) return;
    this._hazReplanN = n;
    this._hazReplanAt = now;
    this._stoneTried = false;
    this._beginSearch(px, py, this._goalX, this._goalY, radius);
  }

  _fillStallCtx(o) {
    const sc = this._stallCtx;
    sc.lastCombatAt = Number.isFinite(o.lastCombatAt) ? o.lastCombatAt : this.lastCombatAt;
    sc.inTown = o.inTown === true || this.inTown;
    return sc;
  }

  _commandedMoving(o, now) {
    return o.moving !== false && !(now < this._dangerHoldUntil);
  }

  _applyDangerWait(v, px, py, now) {
    if (!this.dangerWaitFn || !this._hazLive || v.status !== 'move') return;
    let w;
    try {
      w = Number(this.dangerWaitFn(px, py, v.x, v.y, now)) || 0;
    } catch (_) {
      w = 0;
    }
    if (w > 0) {
      v.waitMs = w;
      this._dangerHoldUntil = now + w;
    }
  }

  _blockerSig() {
    const bl = this._blockers;
    const ob = this._obstacles;
    if (!bl && !ob) return '';
    let s = ob ? 'o' + (ob.hardCount | 0) : '';
    if (bl) {
      let h = 0;
      for (let i = 0; i < bl.length; i++) {
        const b = bl[i];
        if (b) h = (h * 31 + (b.x | 0) * 7 + (b.y | 0) * 13 + (b.size | 0)) | 0;
      }
      s += 'b' + bl.length + ':' + h;
    }
    return s;
  }

  _steerVerdict(px, py, ts, now, radius) {
    const steer = lookaheadLOS(this.path, this.tracker.cursor, px, py, this.losFn, this.lookahead, 0.5);
    if (steer.ok && this._segDanger(px, py, steer.x + 0.5, steer.y + 0.5) > 0) {
      const v = this._v('move', 'hazard-steer');
      v.wpX = ts.wpX;
      v.wpY = ts.wpY;
      v.cursor = ts.cursor;
      v.x = ts.wpX + 0.5;
      v.y = ts.wpY + 0.5;
      return v;
    }
    const v = this._v('move', ts.needsReplan ? ts.reason : '');
    v.wpX = ts.wpX;
    v.wpY = ts.wpY;
    v.cursor = ts.cursor;
    if (steer.ok && Math.hypot(steer.x + 0.5 - px, steer.y + 0.5 - py) >= 1.5) {
      v.x = steer.x;
      v.y = steer.y;
    } else {
      const tr = this.tracker;
      const wpHidden = this.losFn && !this.losFn(px, py, ts.wpX + 0.5, ts.wpY + 0.5);
      if (!steer.ok && wpHidden && tr.cursor > 0 && Math.hypot(tr.prevX + 0.5 - px, tr.prevY + 0.5 - py) >= 1) {
        v.x = tr.prevX;
        v.y = tr.prevY;
      } else {
        v.x = ts.wpX;
        v.y = ts.wpY;
      }
      if (!steer.ok && now - this._lastReplanAt >= GOTO_REPLAN_THROTTLE_MS && this._replanAllowed(now)) {
        this._lastReplanAt = now;
        this._beginSearch(px, py, this._goalX, this._goalY, radius);
      }
    }
    v.x += 0.5;
    v.y += 0.5;
    return v;
  }
}
