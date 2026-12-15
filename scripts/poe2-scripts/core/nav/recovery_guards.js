import { shiftTime, shiftTimes } from '../session/clock.js';

export const CYCLE_LIMIT_TOWN = 30;
export const CYCLE_LIMIT_COMBAT = 200;
export const CYCLE_HISTORY = 100;

export class CycleDetector {
  constructor(limit = CYCLE_LIMIT_COMBAT, exempt = null) {
    this.limit = limit;
    this.exempt = exempt instanceof Set ? exempt : new Set(exempt || []);
    this._h = new Array(CYCLE_HISTORY).fill('');
    this._len = 0;
    this._head = 0;
    this.consecutive = 0;
  }

  clear() {
    this._len = 0;
    this._head = 0;
    this.consecutive = 0;
  }

  resetAfterRecovery() {
    this.clear();
  }

  _at(i) {
    return this._h[(this._head + i) % CYCLE_HISTORY];
  }

  observe(key) {
    const k = String(key);
    if (this.exempt.has(k)) {
      this.consecutive = 0;
      return '';
    }
    if (!(this.limit > 0)) return '';
    if (this._len > 0 && this._at(this._len - 1) === k) {
      if (++this.consecutive > this.limit) return 'consecutive';
    } else {
      this.consecutive = 1;
    }
    const cap = Math.min(CYCLE_HISTORY, Math.max(this.limit * 3, 12));
    if (this._len >= cap) {
      this._head = (this._head + 1) % CYCLE_HISTORY;
      this._len--;
    }
    this._h[(this._head + this._len) % CYCLE_HISTORY] = k;
    this._len++;
    return this._detect();
  }

  _detect() {
    for (let period = 2; period <= 6; period++) {
      const win = period * (period <= 3 ? 3 : 2);
      if (this._len < win) continue;
      const start = this._len - win;
      const first = this._at(start);
      let distinct = false;
      for (let i = 1; i < period; i++) if (this._at(start + i) !== first) distinct = true;
      if (!distinct) continue;
      let match = true;
      for (let i = 0; i < win && match; i++) if (this._at(start + i) !== this._at(start + (i % period))) match = false;
      if (match) return period === 2 ? 'alternating2' : period === 3 ? 'alternating3' : 'cyclic';
    }
    return '';
  }
}

export const FRONTIER_CELL_TTL_MS = 20000;
export const FRONTIER_CELL_STRIKES = 2;
export const FRONTIER_CELL_MIN_MOVE = 1.5;
export const FRONTIER_CELL_SAME_GOAL = 2;
const FRONTIER_CELL_CAP = 128;

export class FrontierCellBlacklist {
  constructor() {
    this._e = new Map();
  }

  clear() {
    this._e.clear();
  }

  _find(x, y) {
    for (const e of this._e.values()) {
      if (Math.abs(e.x - x) <= FRONTIER_CELL_SAME_GOAL && Math.abs(e.y - y) <= FRONTIER_CELL_SAME_GOAL) return e;
    }
    return null;
  }

  noteAttempt(gx, gy, moved, now) {
    if (![gx, gy, moved, now].every(Number.isFinite)) return false;
    let e = this._find(gx, gy);
    if (moved >= FRONTIER_CELL_MIN_MOVE) {
      if (e && now >= e.until) this._e.delete(e.k);
      else if (e) e.strikes = 0;
      return false;
    }
    if (!e) {
      if (this._e.size >= FRONTIER_CELL_CAP) this.sweep(now, true);
      e = { k: Math.round(gx) + ',' + Math.round(gy), x: gx, y: gy, strikes: 0, until: 0, at: now };
      this._e.set(e.k, e);
    }
    if (now - e.at > FRONTIER_CELL_TTL_MS) e.strikes = 0;
    e.at = now;
    e.strikes++;
    if (e.strikes >= FRONTIER_CELL_STRIKES) {
      e.until = now + FRONTIER_CELL_TTL_MS;
      e.strikes = 0;
      return true;
    }
    return false;
  }

  isBanned(x, y, now) {
    for (const e of this._e.values()) {
      if (
        now < e.until &&
        Math.abs(e.x - x) <= FRONTIER_CELL_SAME_GOAL &&
        Math.abs(e.y - y) <= FRONTIER_CELL_SAME_GOAL
      ) {
        return true;
      }
    }
    return false;
  }

  sweep(now, force = false) {
    for (const [k, e] of this._e) {
      if (now >= e.until && now - e.at > FRONTIER_CELL_TTL_MS) this._e.delete(k);
    }
    if (force && this._e.size >= FRONTIER_CELL_CAP) this._e.clear();
  }
}

export const LOOP_RECOVERY_LIMIT = 3;
export const LOOP_RECOVERY_WINDOW_MS = 90000;
export const UNSTUCK_LIMIT = 4;
export const UNSTUCK_WINDOW_MS = 60000;

function _countIn(ring, now, win) {
  let n = 0;
  for (let i = 0; i < ring.length; i++) if (ring[i] > 0 && now - ring[i] < win) n++;
  return n;
}

export class LoopRecoveryPause {
  constructor() {
    this._loops = new Float64Array(LOOP_RECOVERY_LIMIT);
    this._unstuck = new Float64Array(UNSTUCK_LIMIT);
    this._li = 0;
    this._ui = 0;
  }

  reset() {
    this._loops.fill(0);
    this._unstuck.fill(0);
  }

  noteLoopRecovery(now) {
    this._loops[this._li++ % LOOP_RECOVERY_LIMIT] = now > 0 ? now : 1;
  }

  noteUnstuck(now) {
    this._unstuck[this._ui++ % UNSTUCK_LIMIT] = now > 0 ? now : 1;
  }

  shiftClock(gap) {
    shiftTimes(this._loops, gap);
    shiftTimes(this._unstuck, gap);
  }

  pauseReason(now) {
    if (_countIn(this._loops, now, LOOP_RECOVERY_WINDOW_MS) >= LOOP_RECOVERY_LIMIT) return 'loop_recoveries';
    if (_countIn(this._unstuck, now, UNSTUCK_WINDOW_MS) >= UNSTUCK_LIMIT) return 'unstuck_storm';
    return '';
  }
}

export const POI_NO_PROGRESS_RUNS = 5;
export const POI_RUN_WINDOW_MS = 60000;
export const POI_NEARER_CELLS = 4;
export const POI_BAN_MS = 60000;
const POI_CAP = 64;

export class PoiProgressBan {
  constructor() {
    this._m = new Map();
  }

  clear() {
    this._m.clear();
  }

  noteRun(key, startDist, bestDist, now) {
    const k = String(key);
    let e = this._m.get(k);
    if (!e) {
      if (this._m.size >= POI_CAP) this._m.clear();
      e = { runs: 0, first: now, until: 0 };
      this._m.set(k, e);
    }
    if (startDist - bestDist >= POI_NEARER_CELLS) {
      e.runs = 0;
      return false;
    }
    if (e.runs === 0 || now - e.first > POI_RUN_WINDOW_MS) {
      e.runs = 0;
      e.first = now;
    }
    if (++e.runs >= POI_NO_PROGRESS_RUNS) {
      e.runs = 0;
      e.until = now + POI_BAN_MS;
      return true;
    }
    return false;
  }

  shiftClock(gap) {
    for (const e of this._m.values()) {
      e.first = shiftTime(e.first, gap);
      e.until = shiftTime(e.until, gap);
    }
  }

  isBanned(key, now) {
    const e = this._m.get(String(key));
    return Boolean(e && now < e.until);
  }
}

export const NPC_BACKOFF_BASE_MS = 20000;
export const NPC_BACKOFF_FACTOR = 3;
export const NPC_BACKOFF_CAP_MS = 300000;
const NPC_CAP = 64;

export class NpcUnreachableBackoff {
  constructor() {
    this._m = new Map();
  }

  static key(name, x, y) {
    return String(name || '').toLowerCase() + '@' + Math.round((x || 0) / 10) + ',' + Math.round((y || 0) / 10);
  }

  noteUnreachable(name, x, y, now) {
    const k = NpcUnreachableBackoff.key(name, x, y);
    let e = this._m.get(k);
    if (!e) {
      if (this._m.size >= NPC_CAP) this._m.clear();
      e = { strikes: 0, until: 0 };
      this._m.set(k, e);
    }
    const ms = Math.min(NPC_BACKOFF_CAP_MS, NPC_BACKOFF_BASE_MS * Math.pow(NPC_BACKOFF_FACTOR, e.strikes));
    e.strikes++;
    e.until = now + ms;
    return ms;
  }

  remainingMs(name, x, y, now) {
    const e = this._m.get(NpcUnreachableBackoff.key(name, x, y));
    return e && now < e.until ? e.until - now : 0;
  }

  isBackedOff(name, x, y, now) {
    return this.remainingMs(name, x, y, now) > 0;
  }

  clear(name = null, x = 0, y = 0) {
    if (name === null) this._m.clear();
    else this._m.delete(NpcUnreachableBackoff.key(name, x, y));
  }
}

export const npcUnreachableBackoff = new NpcUnreachableBackoff();

export const EXIT_REACH_CELLS = 14;
export const EXIT_RETRY_RESET_MS = 60000;
export const EXIT_WALK_BACK_MS = 10000;
export const EXIT_AVOID_CELLS = 50;

export class ExitRetry {
  constructor() {
    this.reset();
  }

  reset() {
    this.key = '';
    this.failures = 0;
    this.until = 0;
    this.standX = NaN;
    this.standY = NaN;
  }

  noteFailure(key, standX, standY, now) {
    const k = String(key);
    if (k !== this.key || now - this.until > EXIT_RETRY_RESET_MS) this.failures = 0;
    this.key = k;
    this.failures++;
    const delay = this.failures <= 2 ? this.failures * 2000 : 20000;
    this.until = now + delay;
    this.standX = standX;
    this.standY = standY;
    return delay;
  }

  canTry(key, now) {
    return String(key) !== this.key || now >= this.until;
  }

  walkBackGoal(px, py, now) {
    if (this.failures === 0 || this.failures > 2 || !Number.isFinite(this.standX)) return null;
    if (now - this.until > EXIT_WALK_BACK_MS) return null;
    if (Math.hypot(px - this.standX, py - this.standY) <= EXIT_REACH_CELLS) return null;
    return { x: this.standX, y: this.standY };
  }
}

const _steer = { x: 0, y: 0, adjusted: false };
export function steerAwayFromExits(px, py, tx, ty, exits, targetId = null) {
  _steer.x = tx;
  _steer.y = ty;
  _steer.adjusted = false;
  if (!Array.isArray(exits)) return _steer;
  for (let i = 0; i < exits.length; i++) {
    const e = exits[i];
    if (!e || !Number.isFinite(e.x) || !Number.isFinite(e.y)) continue;
    if (targetId !== null && e.id === targetId) continue;
    if (Math.hypot(e.x - px, e.y - py) > EXIT_AVOID_CELLS) continue;
    const keep = Number.isFinite(e.r) && e.r > 0 ? e.r : 12;
    const dx = _steer.x - e.x;
    const dy = _steer.y - e.y;
    const d = Math.hypot(dx, dy);
    if (d >= keep) continue;
    if (d < 0.5) {
      const bx = e.x - px;
      const by = e.y - py;
      const bl = Math.hypot(bx, by) || 1;
      _steer.x = e.x - (by / bl) * keep;
      _steer.y = e.y + (bx / bl) * keep;
    } else {
      _steer.x = e.x + (dx / d) * keep;
      _steer.y = e.y + (dy / d) * keep;
    }
    _steer.adjusted = true;
  }
  return _steer;
}

export const FRESH_INSTANCE_MAX_PER_SESSION = 2;
export const FRESH_INSTANCE_DEADLINE_MS = 25000;
export const STALL_AGAIN_WAITS_MS = Object.freeze([60000, 180000, 600000, 1200000]);
export const STALL_AGAIN_FORGET_MS = 1800000;

export class StallParkLadder {
  constructor() {
    this.freshUsed = 0;
    this.freshStartedAt = -1;
    this.freshFromCode = '';
    this.freshFromHash = '';
    this.parkedAt = -1;
    this.tries = 0;
    this.lastTryAt = -1;
  }

  next(now, freshInstanceEnabled) {
    if (freshInstanceEnabled && this.freshUsed < FRESH_INSTANCE_MAX_PER_SESSION && this.freshStartedAt < 0) {
      return 'fresh_instance';
    }
    return 'park';
  }

  beginFreshInstance(areaCode, areaHash, now) {
    this.freshUsed++;
    this.freshStartedAt = now;
    this.freshFromCode = String(areaCode || '');
    this.freshFromHash = String(areaHash || '');
  }

  freshInstanceStatus(areaCode, areaHash, now) {
    if (this.freshStartedAt < 0) return 'failed';
    if (String(areaCode || '') === this.freshFromCode && String(areaHash || '') !== this.freshFromHash) {
      this.freshStartedAt = -1;
      return 'ok';
    }
    if (now - this.freshStartedAt >= FRESH_INSTANCE_DEADLINE_MS) {
      this.freshStartedAt = -1;
      return 'failed';
    }
    return 'pending';
  }

  park(now) {
    if (this.lastTryAt >= 0 && now - this.lastTryAt >= STALL_AGAIN_FORGET_MS) this.tries = 0;
    this.parkedAt = now;
  }

  waitMs() {
    return STALL_AGAIN_WAITS_MS[Math.min(this.tries, STALL_AGAIN_WAITS_MS.length - 1)];
  }

  retryDue(now) {
    if (this.parkedAt < 0 || now - this.parkedAt < this.waitMs()) return false;
    this.tries++;
    this.lastTryAt = now;
    this.parkedAt = -1;
    return true;
  }

  get parked() {
    return this.parkedAt >= 0;
  }
}

export const APPROACH_IMPROVE_CELLS = 2;
export const APPROACH_WINDOW_RESET_CELLS = 4;
export const APPROACH_REBASE_CELLS = 6;
export const MELEE_RIM_SLACK_CELLS = 4;
export const MELEE_CONTACT_STAND_MS = 450;
export const MELEE_CONTACT_STAND_CELLS = 1.5;
export const MELEE_CONTACT_PROVE_MS = 3000;
export const MELEE_CONTACT_VOID_MS = 5000;
export const MELEE_CONTACT_BEYOND_REACH = 10;

export function rimEngageRangeCells(melee, effRange) {
  return melee ? effRange + MELEE_RIM_SLACK_CELLS : Math.max(effRange + 14, 48);
}

export class ApproachStall {
  constructor() {
    this.reset();
  }

  reset() {
    this.key = null;
    this.best = 0;
    this.windowStart = 0;
    this._standX = NaN;
    this._standY = NaN;
    this._standAt = 0;
    this.contactDist = 0;
    this._contactAt = 0;
    this._proven = false;
    this._voidUntil = 0;
  }

  observe(key, dist, now) {
    if (key === null || key === undefined || key !== this.key) {
      this.reset();
      this.key = key;
      this.best = dist;
      this.windowStart = now;
      return false;
    }
    if (this.best <= 0 || dist < this.best - APPROACH_IMPROVE_CELLS) {
      if (this.best > 0 && this.best - dist >= APPROACH_WINDOW_RESET_CELLS) this.windowStart = now;
    } else if (!(dist > this.best + APPROACH_REBASE_CELLS)) {
      return true;
    }
    this.best = dist;
    return false;
  }

  noteStand(px, py, dist, reach, now) {
    if (now < this._voidUntil || this.contactDist > 0) return this.contactDist > 0;
    if (
      !Number.isFinite(this._standX) ||
      Math.hypot(px - this._standX, py - this._standY) > MELEE_CONTACT_STAND_CELLS
    ) {
      this._standX = px;
      this._standY = py;
      this._standAt = now;
      return false;
    }
    if (now - this._standAt >= MELEE_CONTACT_STAND_MS && dist <= reach + MELEE_CONTACT_BEYOND_REACH) {
      this.contactDist = dist;
      this._contactAt = now;
      this._proven = false;
      return true;
    }
    return false;
  }

  noteHit() {
    if (this.contactDist > 0) this._proven = true;
  }

  contactInReach(dist, now) {
    if (!(this.contactDist > 0)) return false;
    if (!this._proven && now - this._contactAt >= MELEE_CONTACT_PROVE_MS) {
      this.contactDist = 0;
      this._voidUntil = now + MELEE_CONTACT_VOID_MS;
      return false;
    }
    return dist <= this.contactDist + MELEE_CONTACT_STAND_CELLS;
  }
}

export const ESCAPE_STALL_CELLS = 1.5;
export const ESCAPE_SEEN_AFTER_MS = 600;
export const ESCAPE_STALL_AFTER_MS = 2500;
export const ESCAPE_STALL_GAP_MS = 3000;
export const ESCAPE_STALL_HOLD_MS = 3000;
const ESCAPE_YOUNG_MAX = 8;

export class EscapeStall {
  constructor() {
    this._young = new Float64Array(ESCAPE_YOUNG_MAX);
    this._yn = 0;
    this._cx = NaN;
    this._cy = NaN;
    this._clear();
    this.until = 0;
  }

  _clear() {
    this._yn = 0;
    this.failed = 0;
    this.since = 0;
    this.latest = 0;
  }

  noteSent(now) {
    if (this._yn < ESCAPE_YOUNG_MAX) this._young[this._yn++] = now;
  }

  observe(now, x, y, due) {
    if (!Number.isFinite(this._cx) || Math.hypot(x - this._cx, y - this._cy) > ESCAPE_STALL_CELLS) {
      this._cx = x;
      this._cy = y;
      this._clear();
      this.until = 0;
    }
    let keep = 0;
    for (let i = 0; i < this._yn; i++) {
      const sent = this._young[i];
      if (now - sent < ESCAPE_SEEN_AFTER_MS) {
        this._young[keep++] = sent;
        continue;
      }
      if (this.failed === 0 || sent - this.latest > ESCAPE_STALL_GAP_MS) {
        this.failed = 0;
        this.since = sent;
      }
      this.failed++;
      this.latest = sent;
    }
    this._yn = keep;
    if (now < this.until) return true;
    if (
      !due ||
      this.failed < 2 ||
      now - this.since < ESCAPE_STALL_AFTER_MS ||
      now - this.latest > ESCAPE_STALL_GAP_MS
    ) {
      return false;
    }
    this.failed = 0;
    this.until = now + ESCAPE_STALL_HOLD_MS;
    return true;
  }
}

export const PORTAL_ABORT_BOSS_CELLS = 30;
export const PORTAL_FLASK_RETREAT_PORTAL_CELLS = 22;
export const PORTAL_FLASK_RETREAT_BOSS_MIN_CELLS = 18;

export function portalAbortedByDanger(s) {
  const o = s || {};
  if (o.dead) return true;
  if (o.inTown || o.loading) return false;
  if (o.hazard || o.panicEgress || o.bossTelegraphImminent) return true;
  const bd = o.bossDist;
  if (Number.isFinite(bd) && bd > 0 && bd < PORTAL_ABORT_BOSS_CELLS) {
    const pd = o.portalDist;
    if (
      o.needsFlaskRetreat &&
      Number.isFinite(pd) &&
      pd > 0 &&
      pd <= PORTAL_FLASK_RETREAT_PORTAL_CELLS &&
      bd >= PORTAL_FLASK_RETREAT_BOSS_MIN_CELLS
    ) {
      return false;
    }
    return true;
  }
  return false;
}

export class DevicePortalReceipt {
  constructor() {
    this.armed = false;
    this.area = '';
    this.portalKey = '';
    this._completedPortals = new Set();
  }

  arm(areaHash, portalKey) {
    this.armed = true;
    this.area = String(areaHash || '');
    this.portalKey = portalKey === null || portalKey === undefined ? '' : String(portalKey);
  }

  disarm() {
    this.armed = false;
  }

  confirmed(areaHash, isMap, portalKey) {
    if (!this.armed) return false;
    const a = String(areaHash || '');
    if (a && a !== this.area && isMap) return true;
    const k = portalKey === null || portalKey === undefined ? '' : String(portalKey);
    return a === this.area && k !== '' && k !== this.portalKey && !this._completedPortals.has(k);
  }

  markPortalCompleted(portalKey) {
    if (portalKey === null || portalKey === undefined || portalKey === '') return;
    if (this._completedPortals.size >= 64) this._completedPortals.clear();
    this._completedPortals.add(String(portalKey));
  }

  isCompletedPortal(portalKey) {
    return portalKey !== null && portalKey !== undefined && this._completedPortals.has(String(portalKey));
  }

  reset() {
    this.armed = false;
    this._completedPortals.clear();
  }
}

export const MINIMAP_ARRIVE_CELLS = 18;
export const MINIMAP_COOLDOWN_MS = 45000;
export const MINIMAP_REVISIT_CELLS = 36;
const MINIMAP_CAP = 64;

export const MINIMAP_VISIT_ICON_IDS = Object.freeze([
  'RareMonsterAlive',
  'UniqueMonsterAlive',
  'BestiaryRareMonster',
  'ExpeditionBoss',
  'BreachBoss',
  'WildBreachBossActive',
  'DeliriumBoss1',
  'DeliriumBossFinal',
  'BlightBoss',
  'MetamorphosisBoss',
  'MetamorphosisFormedBoss',
  'HarvestOshabiBoss',
  'HeistSpottedMiniBoss',
  'HellscapePaleBoss',
  'HellscapeDemonBoss',
  'HellscapeFleshBoss',
  'BossSummoningLocationActive',
  'G4_4_2BossActive',
  'PrecursorBeaconAcive',
]);

export function isMinimapVisitIcon(name) {
  const s = String(name || '').trim();
  if (!s) return false;
  const seg = s.slice(Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\')) + 1);
  return MINIMAP_VISIT_ICON_IDS.includes(s) || MINIMAP_VISIT_ICON_IDS.includes(seg);
}

export class MinimapIconVisits {
  constructor() {
    this._m = new Map();
  }

  clear() {
    this._m.clear();
  }

  static key(x, y) {
    return Math.floor(x / 10) + ',' + Math.floor(y / 10);
  }

  _cooled(x, y, px, py, now) {
    const e = this._m.get(MinimapIconVisits.key(x, y));
    if (!e) return false;
    if (now < e.until) return true;
    return Math.hypot(px - e.vx, py - e.vy) <= MINIMAP_REVISIT_CELLS;
  }

  _mark(x, y, px, py, now) {
    if (this._m.size >= MINIMAP_CAP) this._m.clear();
    this._m.set(MinimapIconVisits.key(x, y), { until: now + MINIMAP_COOLDOWN_MS, vx: px, vy: py });
  }

  pick(px, py, icons, now) {
    if (!Array.isArray(icons)) return null;
    let best = null;
    let bd = Infinity;
    for (let i = 0; i < icons.length; i++) {
      const ic = icons[i];
      if (!ic || !Number.isFinite(ic.x) || !Number.isFinite(ic.y)) continue;
      if (ic.name !== undefined && !isMinimapVisitIcon(ic.name)) continue;
      if (this._cooled(ic.x, ic.y, px, py, now)) continue;
      const d = Math.hypot(ic.x - px, ic.y - py);
      if (d < bd) {
        bd = d;
        best = ic;
      }
    }
    return best;
  }

  noteProgress(icon, px, py, now) {
    if (!icon) return false;
    if (Math.hypot(icon.x - px, icon.y - py) > MINIMAP_ARRIVE_CELLS) return false;
    this._mark(icon.x, icon.y, px, py, now);
    return true;
  }

  noteFailed(icon, px, py, now) {
    if (icon) this._mark(icon.x, icon.y, px, py, now);
  }

  hasPending(px, py, icons, now) {
    return this.pick(px, py, icons, now) !== null;
  }
}

export const ROOM_SNAP_CELLS = 24;
export const ROOM_VISIT_PAD = 4;
export const ROOM_VISIT_NEAR = 10;

export function normalizeRoomName(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export function matchRoomHint(guideText, rooms, px, py, visited = null) {
  if (!Array.isArray(rooms) || rooms.length === 0) return null;
  const hay = normalizeRoomName(guideText);
  if (!hay) return null;
  let best = null;
  let bd = Infinity;
  for (let i = 0; i < rooms.length; i++) {
    const r = rooms[i];
    if (!r || !Number.isFinite(r.x) || !Number.isFinite(r.y)) continue;
    const n = normalizeRoomName(r.name);
    if (n.length < 3 || !hay.includes(n)) continue;
    if (visited && visited.has(r.name + '@' + r.x + ',' + r.y)) continue;
    const d = Math.hypot(r.x - px, r.y - py);
    if (d < bd) {
      bd = d;
      best = r;
    }
  }
  return best;
}

export function markRoomVisits(rooms, px, py, visited) {
  if (!Array.isArray(rooms) || !visited) return;
  for (let i = 0; i < rooms.length; i++) {
    const r = rooms[i];
    if (!r) continue;
    const inBounds =
      Number.isFinite(r.minX) &&
      px >= r.minX - ROOM_VISIT_PAD &&
      px <= r.maxX + ROOM_VISIT_PAD &&
      py >= r.minY - ROOM_VISIT_PAD &&
      py <= r.maxY + ROOM_VISIT_PAD;
    if (inBounds || Math.hypot(r.x - px, r.y - py) <= ROOM_VISIT_NEAR) visited.add(r.name + '@' + r.x + ',' + r.y);
  }
}
