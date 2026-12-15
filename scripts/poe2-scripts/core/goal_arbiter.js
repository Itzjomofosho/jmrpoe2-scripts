import { MB } from '../movement_broker.js';
import { MI, miOwner, miClassToMbPrio } from '../movement_intents.js';
import { POE2Cache } from '../poe2_cache.js';
import { onSessionReset } from './unified_menu_host.js';

export const GOAL_BANDS = Object.freeze({
  SURVIVAL: 1,
  BOSS_SUBAREA: 2,
  ENGAGED_MECH: 3,
  MAINT_LOOT: 4,
  PROGRESSION: 5,
});

export { miClassToMbPrio };

const MAX_OWNER_CACHE = 128;
const DEFAULT_CLOCK_MAX_DT_MS = 250;
const OSCILLATION_WINDOW_MS = 45000;
const OSCILLATION_MIN_COMMITS = 3;
const OSCILLATION_MAX_PROGRESS_U = 24;
const OSCILLATION_TOMBSTONE_MS = 180000;
const OSCILLATION_TOMBSTONE_RADIUS_U = 24;

export class GoalOscillationTracker {
  constructor() {
    this._commits = [];
    this._tombstones = [];
  }

  _prune(now) {
    while (this._commits.length > 0 && now - this._commits[0].at > OSCILLATION_WINDOW_MS) {
      this._commits.shift();
    }
    let write = 0;
    for (let i = 0; i < this._tombstones.length; i++) {
      if (this._tombstones[i].until > now) this._tombstones[write++] = this._tombstones[i];
    }
    this._tombstones.length = write;
  }

  recordCommit(owner, x, y, now = Date.now()) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    const t = Number.isFinite(now) ? now : Date.now();
    this._prune(t);
    this._commits.push({ owner: String(owner || ''), x, y, at: t });
    if (this._commits.length > 32) this._commits.shift();
    if (this._commits.length >= OSCILLATION_MIN_COMMITS) {
      const oldest = this._commits[this._commits.length - OSCILLATION_MIN_COMMITS];
      const netDist = Math.hypot(x - oldest.x, y - oldest.y);
      if (netDist < OSCILLATION_MAX_PROGRESS_U) {
        this._tombstones.push({ x, y, until: t + OSCILLATION_TOMBSTONE_MS });
        if (this._tombstones.length > 32) this._tombstones.shift();
        this._commits.length = 0;
        return true;
      }
    }
    return false;
  }

  isTombstoned(x, y, now = Date.now()) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    const nowMs = Number.isFinite(now) ? now : Date.now();
    this._prune(nowMs);
    for (let i = 0; i < this._tombstones.length; i++) {
      const t = this._tombstones[i];
      if (Math.hypot(x - t.x, y - t.y) <= OSCILLATION_TOMBSTONE_RADIUS_U) return true;
    }
    return false;
  }

  reset() {
    this._commits.length = 0;
    this._tombstones.length = 0;
  }
}

export function advanceClock(timer, dt, isOwned, maxDt = DEFAULT_CLOCK_MAX_DT_MS) {
  let safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
  if (Number.isFinite(maxDt) && maxDt > 0 && safeDt > maxDt) {
    safeDt = maxDt;
  }
  if (typeof timer === 'number') {
    return isOwned ? timer + safeDt : timer;
  }
  if (timer && typeof timer === 'object') {
    if (isOwned) {
      timer.elapsedMs = (Number(timer.elapsedMs) || 0) + safeDt;
    } else {
      timer.pausedMs = (Number(timer.pausedMs) || 0) + safeDt;
    }
    return timer;
  }
  return isOwned ? safeDt : 0;
}

function isMiWinFresh(win, now) {
  if (!win) return false;
  const graceOk = now >= win.lastAt && now - win.lastAt <= MI.GRACE;
  const dwellOk = Boolean(win.sticky && now >= win.since && now - win.since <= MI.MIN_DWELL);
  return graceOk || dwellOk;
}

export class GoalArbiter {
  constructor() {
    this.activeToken = null;
    this._activeMbToken = null;
    this._lastWalkCommit = null;
    this._owners = new Map();
    this._tokenSeq = 0;
    this.oscillationTracker = new GoalOscillationTracker();
  }

  get currentPathOwner() {
    return MI.currentPathOwner;
  }

  set currentPathOwner(val) {
    MI.currentPathOwner = val || null;
  }

  owner(name, band = GOAL_BANDS.PROGRESSION) {
    const key = `${name}:${band}`;
    let rec = this._owners.get(key);
    if (!rec) {
      if (this._owners.size >= MAX_OWNER_CACHE) {
        this._owners.clear();
      }
      rec = miOwner(name, band);
      this._owners.set(key, rec);
    }
    return rec;
  }

  acquire(name, band = GOAL_BANDS.PROGRESSION, tgt = '', sticky = true) {
    const own = this.owner(name, band);
    const mbPrio = miClassToMbPrio(own.c);
    const now = Date.now();

    if (!MB.avail(own.o, mbPrio, now)) {
      return null;
    }
    if (!MI.claim(own, now, tgt, sticky)) {
      return null;
    }

    const mbToken = MB.request(own.o, mbPrio);
    if (!mbToken) {
      MI.release(own.o);
      return null;
    }

    const self = this;
    const tokenId = ++this._tokenSeq;
    let released = false;
    const token = {
      id: tokenId,
      owner: own.o,
      band: own.c,
      acquiredAt: now,
      ok() {
        return (
          !released &&
          self.activeToken === token &&
          mbToken.ok() &&
          MI.win !== null &&
          MI.win.owner === own.o &&
          MB.avail(own.o, mbPrio)
        );
      },
      release() {
        if (released) return;
        released = true;
        if (self.activeToken === token) {
          if (self._activeMbToken === mbToken) {
            mbToken.end();
            self._activeMbToken = null;
          }
          self.activeToken = null;
          MI.release(own.o);
        }
      },
    };
    this.activeToken = token;
    this._activeMbToken = mbToken;
    return token;
  }

  release(ownerName) {
    if (!ownerName) {
      const targetOwner = this.activeToken ? this.activeToken.owner : MI.win ? MI.win.owner : null;
      if (this._activeMbToken) {
        this._activeMbToken.end();
        this._activeMbToken = null;
      }
      this.activeToken = null;
      if (targetOwner) {
        MI.release(targetOwner);
      }
      if (!targetOwner || MI.currentPathOwner === targetOwner) {
        MI.currentPathOwner = null;
      }
      return;
    }

    if (this.activeToken && this.activeToken.owner === ownerName) {
      if (this._activeMbToken) {
        this._activeMbToken.end();
        this._activeMbToken = null;
      }
      this.activeToken = null;
    }
    MI.release(ownerName);
  }

  _refreshHold(own) {
    if (!this.activeToken || this.activeToken.owner !== own.o || !MB.hold || MB.hold.owner !== own.o) return;
    const now = Date.now();
    if (MB.hold.at > 0 && now - MB.hold.at < MB.WINDOW) {
      MB.hold.at = now;
    }
  }

  _didMoveSucceed(res) {
    return res !== 'deferred' && res !== 'no_path' && res !== false && res != null;
  }

  _trackWalkOscillation(ownerName, x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    const prev = this._lastWalkCommit;
    const isDistinctCommit = !prev || prev.owner !== ownerName || Math.hypot(x - prev.x, y - prev.y) >= 2;
    this._lastWalkCommit = { owner: ownerName, x, y };
    if (!isDistinctCommit) return false;
    return this.oscillationTracker.recordCommit(ownerName, x, y);
  }

  isTargetTombstoned(x, y, now = Date.now()) {
    return this.oscillationTracker.isTombstoned(x, y, now);
  }

  walk(name, band, x, y, label, pathType) {
    const own = this.owner(name, band);
    if (own.c >= GOAL_BANDS.PROGRESSION && this.oscillationTracker.isTombstoned(x, y)) {
      return 'tombstoned';
    }
    if (!MB.avail(own.o, miClassToMbPrio(own.c))) return 'deferred';
    const res = MI.walk(own, x, y, label, pathType);
    if (this._didMoveSucceed(res)) {
      this._refreshHold(own);
      MI.currentPathOwner = own.o;
      if (own.c >= GOAL_BANDS.PROGRESSION) {
        this._trackWalkOscillation(own.o, x, y);
      }
    }
    return res;
  }

  step(name, band) {
    const own = this.owner(name, band);
    if (MI.currentPathOwner && MI.currentPathOwner !== own.o) {
      return 'stale_owner';
    }
    if (!MB.avail(own.o, miClassToMbPrio(own.c))) return 'deferred';
    const res = MI.step(own);
    if (this._didMoveSucceed(res)) {
      this._refreshHold(own);
    }
    return res;
  }

  walkStep(name, band, x, y, label, pathType) {
    const own = this.owner(name, band);
    if (own.c >= GOAL_BANDS.PROGRESSION && this.oscillationTracker.isTombstoned(x, y)) {
      return 'tombstoned';
    }
    if (!MB.avail(own.o, miClassToMbPrio(own.c))) return 'deferred';
    const res = MI.walkStep(own, x, y, label, pathType);
    if (this._didMoveSucceed(res)) {
      this._refreshHold(own);
      MI.currentPathOwner = own.o;
      if (own.c >= GOAL_BANDS.PROGRESSION) {
        this._trackWalkOscillation(own.o, x, y);
      }
    }
    return res;
  }

  hold(name, band, force = false) {
    const own = this.owner(name, band);
    if (!MB.avail(own.o, miClassToMbPrio(own.c))) return 'deferred';
    const res = MI.hold(own, force);
    if (res !== 'deferred') {
      this._refreshHold(own);
    }
    return res;
  }

  nudge(name, band, angleDeg, dist, force = false) {
    const own = this.owner(name, band);
    if (!MB.avail(own.o, miClassToMbPrio(own.c))) return 'deferred';
    const res = MI.nudge(own, angleDeg, dist, force);
    if (this._didMoveSucceed(res)) {
      this._refreshHold(own);
    }
    return res;
  }

  gridStep(name, band, dx, dy, force = false) {
    const own = this.owner(name, band);
    if (!MB.avail(own.o, miClassToMbPrio(own.c))) return 'deferred';
    const res = MI.gridStep(own, dx, dy, force);
    if (this._didMoveSucceed(res)) {
      this._refreshHold(own);
    }
    return res;
  }

  direct(name, band, px, py, tx, ty) {
    const own = this.owner(name, band);
    if (!MB.avail(own.o, miClassToMbPrio(own.c))) return 'deferred';
    const res = MI.direct(own, px, py, tx, ty);
    if (this._didMoveSucceed(res)) {
      this._refreshHold(own);
    }
    return res;
  }

  reset() {
    this.activeToken = null;
    this._activeMbToken = null;
    this._lastWalkCommit = null;
    this._owners.clear();
    this.oscillationTracker.reset();
    MI.reset();
    MB.clear();
  }

  status(nowOverride) {
    const now = Number.isFinite(nowOverride) ? nowOverride : Date.now();
    const win = MI.win;
    const miFresh = isMiWinFresh(win, now);
    const mi = miFresh ? MI.status() : '-';

    const cur = MB.cur;
    const curOwnerRaw = typeof MB.getOwner === 'function' ? MB.getOwner(now) : cur?.owner || 'none';
    const h = MB.hold;
    const holdFresh = Boolean(h && h.at > 0 && now >= h.at && now - h.at < MB.WINDOW && h.owner);
    const mbHoldOwner = holdFresh ? h.owner : '';
    const mbHoldPrio = holdFresh ? h.prio : 9;

    const curFresh = Boolean(
      cur &&
      curOwnerRaw &&
      curOwnerRaw !== 'nav' &&
      curOwnerRaw !== 'none' &&
      (cur.at === 0 || (now >= cur.at && now - cur.at < MB.WINDOW) || (holdFresh && mbHoldOwner === curOwnerRaw))
    );
    const mbOwner = curFresh ? curOwnerRaw : 'nav';
    const mbPrio = curFresh && Number.isFinite(cur?.prio) ? cur.prio : 5;

    let band = mbPrio;
    let owner = mbOwner;
    if (miFresh && Number.isFinite(win.cls) && win.owner) {
      band = win.cls;
      owner = win.owner;
    }
    if (holdFresh && mbHoldPrio < band) {
      band = mbHoldPrio;
      owner = mbHoldOwner;
    }

    return {
      band,
      owner,
      mi,
      miFresh,
      mbOwner,
      mbPrio,
      mbHoldOwner,
      mbHoldPrio,
      currentPathOwner: MI.currentPathOwner,
    };
  }
}

export const goalArbiter = new GoalArbiter();

if (typeof POE2Cache.onAreaChange === 'function') {
  POE2Cache.onAreaChange(() => {
    goalArbiter.oscillationTracker.reset();
  });
}

onSessionReset(() => {
  goalArbiter.reset();
});
export default goalArbiter;
