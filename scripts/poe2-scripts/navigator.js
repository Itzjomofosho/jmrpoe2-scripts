import { POE2Cache } from './poe2_cache.js';
import { pushToast } from './core/imgui_theme.js';
import { NAV_LOOP_PAUSE_MS } from './core/combat/survival_breakers.js';
import { isInGameMemorySafe, readCheckpointState } from './core/offsets.js';
import { getTransitionDestinations } from './ui_tree.js';
import { bodyLineClear, projectAndTrimPath, FogWalkCache, passageSeal } from './core/pathfinder.js';
import { onSessionReset, registerMemoryPressureClearer } from './core/unified_menu_host.js';
import { Settings } from './Settings.js';
import { navV2Enabled, setNavV2FlagReader } from './core/nav/flags.js';
import {
  RouteTracker,
  compactRouteVertices,
  snapRouteVertices,
  lookaheadLOS,
  pointSegmentDistance,
  ROUTE_REACH_CELLS,
} from './core/nav/route_tracker.js';
import { DisplacementStuckMonitor, pickPerpendicularWalkableCell, observeStaged, stallCtx } from './core/nav/stall.js';
import { CycleDetector, PoiProgressBan, CYCLE_LIMIT_COMBAT } from './core/nav/recovery_guards.js';
import { NavigatorV2 } from './core/nav/navigator_v2.js';
import { createProgressCursor, progressSince } from './core/nav/progress_feed.js';
import { crossingDangerWaitMs } from './movement_broker.js';
import { registerDeadlineShift, shiftTime } from './core/session/clock.js';
import { GridTrust } from './core/nav/grid_trust.js';
import { ClearanceGrid } from './core/nav/grid.js';

const _RX_H0 = /Checkpoint|Portal|Waypoint|TownPortal|\/Town|MapIntro|\/NPCs?\/|Stash/i;
const _RX_H1 = /AreaNodeBossCheckpoint|BossCheckpoint|Boss\s*Checkpoint/i;

setNavV2FlagReader((pluginName, key, fallback) =>
  Settings && typeof Settings.peek === 'function' ? Settings.peek(pluginName, key, fallback) : fallback
);

const NAV_FRAME_PROBE_BUDGET_MS = 3.5;

const NAV_MODEL_BOSS_MS = 1200;
const NAV_MODEL_BUCKETS_MS = 3000;
const NAV_MODEL_POIS_MS = 1200;
const NAV_NATIVE_POIS_MS = 5000;
const NAV_RV_SCAN_MS = 4000;
const NAV_EVAL_MS = 800;
const NAV_MIN_DWELL_MS = 3500;
const NAV_EVAL_BACKOFF_MS = 4000;

const NAV_BOSS_CONF_MIN = 0.7;
const NAV_BOSS_SUPPRESS_MS = 20000;
const NAV_BOSS_MOVED_U = 180;

const NAV_BUCKET_CAP = 320;
const NAV_REGION_LINK_MULT = 1.65;
const NAV_REGION_DISC_U = 380;
const NAV_REGION_DONE_MASS = 45;
const NAV_REGION_DONE_FRAC = 0.25;
const NAV_REGION_COOLDOWN_MS = 25000;
const NAV_CKPT_ENTRY_EXTRA_U = 150;

const NAV_RV_PITCH_U = 96;
const NAV_RV_MAX_PROBES = 3600;
const NAV_RV_PTS_CAP = 320;
const NAV_RV_MIN_CELLS = 8;
const NAV_RV_MIN_SPAN_U = 200;
const NAV_RV_REACH_U = 90;

const NAV_FOG_EXPANSE_R = 450;
const NAV_FOG_EXPANSE_R_SQ = NAV_FOG_EXPANSE_R * NAV_FOG_EXPANSE_R;
const NAV_FOG_STICKY_R = 260;
const NAV_FOG_MIN_MASS = 80;
const NAV_FOG_REACH_END_U = 140;
const NAV_FOG_PARTIAL_PROGRESS_U = 85;
const NAV_FOG_PROBE_MAX = 8;
const NAV_FOG_BAN_MS = 45000;
const NAV_FOG_CACHE_MS = 2000;

const NAV_INREACH_CONSUME_U = 110;
const NAV_POI_NEAR_SKIP_U = 95;
const NAV_CONTENT_ENTER_U = 115;

const NAV_LEG_SPACING_U = 55;
const NAV_LEG_REACH_U = 34;
const NAV_OFFROUTE_U = 175;
const NAV_BLOCK_CELL_U = 48;
const NAV_MAX_COMMIT_TRIES = 6;
const NAV_HYSTERESIS_MARGIN = 110;
const NAV_STEAL_FACT_MS = 5000;
const NAV_AMNESTY_EXEMPT_MS = 300000;
export const NAV_UNROUTABLE_MIN_BAN_MS = 45000;

const K_CONTENT_REQ = 1450;
const K_BOSS_BASE = 950;
const K_CONTENT_BASE = 760;
const K_FOG_BASE = 560;
const K_FOG_MASS_MAX = 120;
const K_REGION_MASS = 0.24;
const K_REGION_MASS_CAP = 2000;
const K_RV_CELL_MASS = 25;
const K_POI_BASE = 380;
const K_POI_BASE_FRONTIER = 210;
const K_DIST = 0.18;
const K_TRAIL = 140;
const K_REGION_BACK = 0.28;
const K_BOSS_DIR = 140;
const K_REGION_COOL_PEN = 320;

let bus = null;
let _frameProbeStartMs = 0;
let _localFogCache = null;
let _localFogW = 0;
let _localFogH = 0;
let _localFogArea = -1;
let _lastEpochPX = NaN;
let _lastEpochPY = NaN;

const model = {
  area: -1,
  boss: null,
  bossLogKey: '',
  bossAt: 0,
  bossNoneAt: 0,
  bossNoneLogged: false,
  bossSuppressUntil: 0,
  bossSuppressX: NaN,
  bossSuppressY: NaN,
  bucketsRaw: [],
  regions: [],
  bucketsAt: 0,
  bucketCapLogged: false,
  pois: [],
  ckptAnchors: [],
  extraPois: [],
  poisAt: 0,
  rvBounds: null,
  rvBoundsAt: 0,
  rvRegions: [],
  rvAt: 0,
  regionCooldown: [],
  blockedEdges: new Map(),
  blockedCells: new Set(),
  unroutable: new Set(),
  poiDone: new Set(),
};

let objective = null;
let plan = null;
let lastEvalAt = 0;
let _evalBackoffUntil = 0;
let pendingChallenger = null;
let lastHeadX = NaN;
let lastHeadY = NaN;
let _prevPlayerX = NaN;
let _prevPlayerY = NaN;

let _navTickAt = 0;
let _moveStolenAt = 0;
let _moveStolenWhy = '';
let _lastChunkStepAt = 0;
let _navPlanLogAt = 0;
let _frontierAmnestyAt = 0;

let _fogStickyX = NaN;
let _fogStickyY = NaN;
let _fogCache = null;
let _fogCacheAt = 0;
const _fogBans = new Map();
const _radarReachCache = new Map();
let _radarReachAt = 0;
const _vetoCells = new Map();
const _amnesty = new Map();
const _regAmnesty = new Map();
const _challengerBans = new Map();
const _contentPoiCooldowns = new Map();
const STUCK_BARRIER_TTL_MS = 25000;
const _stuckBarrierIds = new Map();

const NAV_V2_REPLAN_THROTTLE_MS = 1000;
const NAV_V2_EMIT_LOOKAHEAD_U = NAV_LEG_SPACING_U;
const _tracker = new RouteTracker();
const _stallMon = new DisplacementStuckMonitor();
const _v2StallProgress = createProgressCursor();
const _objCycle = new CycleDetector(CYCLE_LIMIT_COMBAT);
const _poiBan = new PoiProgressBan();
let _objStartDist = 0;
let _objBestDist = 0;
let _v2LastReplanAt = -Infinity;
let _v2EmitPX = NaN;
let _v2EmitPY = NaN;
let _v2EmitIdx = -1;
let _v2EmitPlan = null;
let _v2EmitX = 0;
let _v2EmitY = 0;
let _lastStallAdvice = null;
const NAV_V2_ESCAPE_DWELL_MS = 800;
let _v2Escape = null;
let _v2EscapeFlip = false;
let _goToNav = null;
const _goToWaitPlayer = { gridX: 0, gridY: 0 };
const _goToWaitOpts = { prio: 5 };
let _goToWaitPrio = 5;
function _goToInTown() {
  try {
    const ai = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
    return Boolean(ai && (ai.isTown === true || ai.isHideout === true));
  } catch (_) {
    return false;
  }
}

function _goToDangerWait(px, py, tx, ty, now) {
  _goToWaitPlayer.gridX = px;
  _goToWaitPlayer.gridY = py;
  _goToWaitOpts.prio = _goToWaitPrio;
  return crossingDangerWaitMs(_goToWaitPlayer, tx, ty, now, _goToWaitOpts);
}
let _goToFc = null;
let _goToClr = null;
const _goToTrust = new GridTrust();

function _rawPoe2() {
  return POE2Cache.getRawPOE2();
}

function _log(msg) {
  try {
    if (bus && typeof bus.log === 'function') {
      bus.log(msg);
    } else {
      console.log(`[Nav] ${msg}`);
    }
  } catch (_) {}
}

function _r(n) {
  return Number.isFinite(n) ? Math.round(n) : 0;
}

let _frameClockIsQpc = false;
let _lastLosCheckPX = NaN;
let _lastLosCheckPY = NaN;
let _lastLosCheckLegIdx = -1;
let _lastLosCheckAt = 0;
let _nativePoisAt = 0;
let _nativePoiEmptyRetries = 0;
let _cachedMarkerPois = [];
let _cachedRadarPois = [];

function _beginFrameProbeClock() {
  const raw = _rawPoe2();
  if (raw && typeof raw.nowMicros === 'function') {
    try {
      const us = raw.nowMicros();
      if (Number.isFinite(us) && us > 0) {
        _frameClockIsQpc = true;
        _frameProbeStartMs = us / 1000;
        return;
      }
    } catch (_) {}
  }
  _frameClockIsQpc = false;
  _frameProbeStartMs = Date.now();
}

function _nowWallMs() {
  if (_frameClockIsQpc) {
    const raw = _rawPoe2();
    if (raw && typeof raw.nowMicros === 'function') {
      try {
        const us = raw.nowMicros();
        if (Number.isFinite(us) && us > 0) return us / 1000;
      } catch (_) {}
    }
    return _frameProbeStartMs;
  }
  return Date.now();
}

function _probeBudgetExhausted() {
  return _frameProbeStartMs > 0 && _nowWallMs() - _frameProbeStartMs > NAV_FRAME_PROBE_BUDGET_MS;
}

function _cellKey(x, y) {
  return `${Math.floor(x / NAV_BLOCK_CELL_U)}:${Math.floor(y / NAV_BLOCK_CELL_U)}`;
}

function _getFogWalkCache() {
  const curArea = POE2Cache.getAreaChangeCount ? POE2Cache.getAreaChangeCount() : 0;
  if (bus && typeof bus.getFogWalkCache === 'function') {
    try {
      const shared = bus.getFogWalkCache();
      if (
        shared &&
        typeof shared.isWalkable === 'function' &&
        (shared._areaChangeCount === undefined || shared._areaChangeCount === curArea)
      ) {
        return shared;
      }
    } catch (_) {}
  }
  let w = 2048;
  let h = 2048;
  try {
    const t = POE2Cache.getTerrainInfo();
    if (t && t.isValid && t.width > 0 && t.height > 0) {
      w = Math.max(256, Math.min(8192, Math.ceil(t.width)));
      h = Math.max(256, Math.min(8192, Math.ceil(t.height)));
    }
  } catch (_) {}
  const sharedCache = POE2Cache.sharedFogWalkCache;
  if (
    sharedCache &&
    typeof sharedCache.isWalkable === 'function' &&
    sharedCache.width >= w &&
    sharedCache.height >= h &&
    (sharedCache._areaChangeCount === undefined || sharedCache._areaChangeCount === curArea)
  ) {
    return sharedCache;
  }
  if (_localFogCache && _localFogW >= w && _localFogH >= h && _localFogArea === curArea) {
    POE2Cache.sharedFogWalkCache = _localFogCache;
    return _localFogCache;
  }
  _localFogCache = new FogWalkCache(w, h);
  _localFogCache._areaChangeCount = curArea;
  _localFogW = w;
  _localFogH = h;
  _localFogArea = curArea;
  POE2Cache.sharedFogWalkCache = _localFogCache;
  return _localFogCache;
}

let _navWalkRawTarget = null;
let _navWalkRawFn = null;
let _navWalkFogCache = null;
let _navWalkPx = 0;
let _navWalkPy = 0;

function _navWalkCheckBound(x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  return _navWalkFogCache.isWalkable(x, y, _navWalkPx, _navWalkPy, _navWalkRawFn);
}

function _navLosBound(x0, y0, x1, y1) {
  return bodyLineClear(_navWalkCheckBound, x0, y0, x1, y1, 1.2);
}

function _makeWalkableChecker(raw, px, py) {
  if (!raw || typeof raw.isWalkable !== 'function') return null;
  if (_navWalkRawTarget !== raw) {
    _navWalkRawTarget = raw;
    _navWalkRawFn = (gx, gy) => raw.isWalkable(gx, gy);
  }
  _navWalkFogCache = _getFogWalkCache();
  _navWalkPx = px;
  _navWalkPy = py;
  return _navWalkCheckBound;
}

export function selectBucketPool(list, cap) {
  if (!Array.isArray(list) || list.length <= cap) return list || [];
  let minC = Infinity;
  let maxC = -Infinity;
  for (let i = 0; i < list.length; i++) {
    const c = list[i].count;
    if (c < minC) minC = c;
    if (c > maxC) maxC = c;
  }
  if (maxC > minC) {
    return list
      .slice()
      .sort((a, b) => b.count - a.count)
      .slice(0, cap);
  }
  const out = [];
  const step = list.length / cap;
  for (let i = 0; i < cap; i++) {
    out.push(list[Math.min(list.length - 1, Math.floor(i * step))]);
  }
  return out;
}

function _trailFrac(x0, y0, x1, y1) {
  try {
    if (bus && typeof bus.trailLineFrac === 'function') {
      const f = bus.trailLineFrac(x0, y0, x1, y1);
      return Number.isFinite(f) ? f : 0;
    }
  } catch (_) {}
  return 0;
}

function _bossSuppressed(now) {
  if (now >= model.bossSuppressUntil) return false;
  if (!model.boss || !Number.isFinite(model.bossSuppressX) || !Number.isFinite(model.bossSuppressY)) return false;
  return Math.hypot(model.boss.x - model.bossSuppressX, model.boss.y - model.bossSuppressY) <= NAV_BOSS_MOVED_U;
}

function _suppressBoss(now, why) {
  if (!model.boss) return;
  model.bossSuppressUntil = now + NAV_BOSS_SUPPRESS_MS;
  model.bossSuppressX = model.boss.x;
  model.bossSuppressY = model.boss.y;
  _log(`[Nav] boss belief suppressed ${Math.round(NAV_BOSS_SUPPRESS_MS / 1000)}s (${why})`);
}

function _bossDirBonus(px, py, tx, ty) {
  if (!model.boss || model.boss.conf >= NAV_BOSS_CONF_MIN) return 0;
  const db = Math.hypot(model.boss.x - px, model.boss.y - py);
  const dt = Math.hypot(tx - px, ty - py);
  if (db < 40 || dt < 40) return 0;
  const dot = ((model.boss.x - px) / db) * ((tx - px) / dt) + ((model.boss.y - py) / db) * ((ty - py) / dt);
  return dot * K_BOSS_DIR;
}

function _regionCoolPenalty(tx, ty, now) {
  let pen = 0;
  for (let i = model.regionCooldown.length - 1; i >= 0; i--) {
    const cd = model.regionCooldown[i];
    if (now >= cd.until) {
      model.regionCooldown.splice(i, 1);
      continue;
    }
    if (Math.hypot(tx - cd.x, ty - cd.y) < NAV_REGION_DISC_U) {
      pen = Math.max(pen, K_REGION_COOL_PEN);
    }
  }
  return pen;
}

function _recordBlocked(x0, y0, x1, y1, why) {
  if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(x1) || !Number.isFinite(y1)) return;
  const mx = (x0 + x1) * 0.5;
  const my = (y0 + y1) * 0.5;
  const ck = _cellKey(mx, my);
  const ek = `${_cellKey(x0, y0)}->${_cellKey(x1, y1)}`;
  model.blockedEdges.set(ek, (model.blockedEdges.get(ek) || 0) + 1);
  if (!model.blockedCells.has(ck)) {
    model.blockedCells.add(ck);
    const am = _amnesty.get(ck);
    if (am) {
      am.reEarns += 1;
      if (am.reEarns >= 2) {
        am.exemptUntil = (_navTickAt || Date.now()) + NAV_AMNESTY_EXEMPT_MS;
      }
    }
    _log(`[Nav] blocked cell ${ck} (${why})`);
  }
}

function _dropObjective(reason, recordCooldown) {
  if (objective && recordCooldown && (objective.kind === 'region' || objective.kind === 'rvisit')) {
    const cx = Number.isFinite(objective.rx) ? objective.rx : objective.x;
    const cy = Number.isFinite(objective.ry) ? objective.ry : objective.y;
    if (Number.isFinite(cx) && Number.isFinite(cy)) {
      model.regionCooldown.push({ x: cx, y: cy, until: (_navTickAt || Date.now()) + NAV_REGION_COOLDOWN_MS });
      if (model.regionCooldown.length > 16) model.regionCooldown.shift();
    }
  }
  if (objective && reason) {
    _log(`[Nav] drop ${objective.kind} (${reason})`);
    if (objective.key && _poiBan.noteRun(objective.key, _objStartDist, _objBestDist, _navTickAt || Date.now())) {
      _log(`[Nav] objective ${objective.key} banned (no progress over repeated runs)`);
    }
  }
  objective = null;
  plan = null;
  pendingChallenger = null;
  POE2Cache.navPlan = null;
}

export function navConfigure(b) {
  bus = b || null;
}

export function navAddPoi(gx, gy, kind, key) {
  if (!Number.isFinite(gx) || !Number.isFinite(gy)) return;
  const k = key || `x:${Math.round(gx / 32)}:${Math.round(gy / 32)}`;
  if (model.extraPois.some((p) => p.key === k)) return;
  if (model.extraPois.length >= 256) model.extraPois.shift();
  model.extraPois.push({ x: gx, y: gy, key: k, kind: kind || 'extra' });
}

export function navRemovePoi(key) {
  if (!key) return false;
  const i = model.extraPois.findIndex((p) => p.key === key);
  if (i < 0) return false;
  model.extraPois.splice(i, 1);
  return true;
}

function _peekExistingFogWalkCache() {
  if (bus && typeof bus.getFogWalkCache === 'function') {
    try {
      const shared = bus.getFogWalkCache();
      if (shared && typeof shared.releaseBarrier === 'function') return shared;
    } catch (_) {}
  }
  return _localFogCache || POE2Cache.sharedFogWalkCache;
}

function _releaseAllStuckBarriers() {
  if (_stuckBarrierIds.size === 0) return;
  const fc = _peekExistingFogWalkCache();
  if (fc && typeof fc.releaseBarrier === 'function') {
    for (const bid of _stuckBarrierIds.keys()) {
      fc.releaseBarrier(bid);
    }
  }
  _stuckBarrierIds.clear();
}

function _sweepExpiredStuckBarriers(now) {
  if (_stuckBarrierIds.size === 0) return;
  const fc = _peekExistingFogWalkCache();
  for (const [bid, expAt] of _stuckBarrierIds) {
    if (now >= expAt) {
      if (fc && typeof fc.releaseBarrier === 'function') fc.releaseBarrier(bid);
      _stuckBarrierIds.delete(bid);
    }
  }
}

function _resetModel(area, reason) {
  _releaseAllStuckBarriers();
  _tracker.clear();
  _stallMon.reset();
  _objCycle.clear();
  _poiBan.clear();
  _v2LastReplanAt = -Infinity;
  _v2EmitPlan = null;
  _lastStallAdvice = null;
  _v2Escape = null;
  if (_goToNav) _goToNav.reset();
  if (_goToClr) _goToClr.release();
  _goToClr = null;
  _goToFc = null;
  model.area = area;
  model.boss = null;
  model.bossLogKey = '';
  model.bossAt = 0;
  model.bossNoneAt = 0;
  model.bossNoneLogged = false;
  model.bossSuppressUntil = 0;
  model.bossSuppressX = NaN;
  model.bossSuppressY = NaN;
  model.bucketsRaw = [];
  model.regions = [];
  model.bucketsAt = 0;
  model.bucketCapLogged = false;
  model.pois = [];
  model.ckptAnchors = [];
  model.extraPois = [];
  model.poisAt = 0;
  model.rvBounds = null;
  model.rvBoundsAt = 0;
  model.rvRegions = [];
  model.rvAt = 0;
  model.regionCooldown = [];
  model.blockedEdges.clear();
  model.blockedCells.clear();
  model.unroutable.clear();
  model.poiDone.clear();

  objective = null;
  plan = null;
  lastEvalAt = 0;
  _evalBackoffUntil = 0;
  pendingChallenger = null;
  lastHeadX = NaN;
  lastHeadY = NaN;
  _prevPlayerX = NaN;
  _prevPlayerY = NaN;
  _navTickAt = 0;
  _moveStolenAt = 0;
  _moveStolenWhy = '';
  _lastChunkStepAt = 0;
  _frontierAmnestyAt = 0;
  _objStartDist = 0;
  _objBestDist = 0;

  _fogStickyX = NaN;
  _fogStickyY = NaN;
  _fogCache = null;
  _fogCacheAt = 0;
  _fogBans.clear();
  _radarReachCache.clear();
  _radarReachAt = 0;
  _vetoCells.clear();
  _amnesty.clear();
  _regAmnesty.clear();
  _challengerBans.clear();
  _contentPoiCooldowns.clear();

  _lastEpochPX = NaN;
  _lastEpochPY = NaN;
  _lastLosCheckPX = NaN;
  _lastLosCheckPY = NaN;
  _lastLosCheckLegIdx = -1;
  _lastLosCheckAt = 0;
  _nativePoisAt = 0;
  _nativePoiEmptyRetries = 0;
  _cachedMarkerPois = [];
  _cachedRadarPois = [];
  if (POE2Cache && POE2Cache.navPlan) {
    POE2Cache.navPlan = null;
  }
  if (_localFogCache) {
    if (POE2Cache.sharedFogWalkCache === _localFogCache) {
      POE2Cache.sharedFogWalkCache = null;
    }
    _localFogCache = null;
    _localFogW = 0;
    _localFogH = 0;
    _localFogArea = -1;
  } else if (
    POE2Cache.sharedFogWalkCache &&
    POE2Cache.sharedFogWalkCache._areaChangeCount !== undefined &&
    POE2Cache.sharedFogWalkCache._areaChangeCount !== area
  ) {
    POE2Cache.sharedFogWalkCache = null;
  }
  _navWalkFogCache = null;
  _navWalkRawTarget = null;
  _navWalkRawFn = null;
  POE2Cache.navPlan = null;

  if (reason) _log(`[Nav] model reset (${reason})`);
}

export function navReset(reason) {
  _resetModel(-1, reason || 'mapper reset');
}

function _clusterConnectedPoints(pts, linkMult, getWeight) {
  const n = pts.length;
  if (n === 0) return [];

  const order = new Int32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  order.sort((a, b) => pts[a].x - pts[b].x);

  let minDist2 = Infinity;
  for (let oi = 0; oi < n; oi++) {
    const pi = pts[order[oi]];
    for (let oj = oi + 1; oj < n; oj++) {
      const pj = pts[order[oj]];
      const dx = pj.x - pi.x;
      if (dx * dx >= minDist2) break;
      const dy = pj.y - pi.y;
      const d2 = dx * dx + dy * dy;
      if (d2 > 0.25 && d2 < minDist2) minDist2 = d2;
    }
  }
  const pitch = Number.isFinite(minDist2) ? Math.sqrt(minDist2) : 64;
  const link = pitch * linkMult;
  const link2 = link * link;

  const parent = new Int32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;
  const find = (idx) => {
    let cur = idx;
    while (parent[cur] !== cur) {
      parent[cur] = parent[parent[cur]];
      cur = parent[cur];
    }
    return cur;
  };
  for (let oi = 0; oi < n; oi++) {
    const i = order[oi];
    const pi = pts[i];
    for (let oj = oi + 1; oj < n; oj++) {
      const j = order[oj];
      const pj = pts[j];
      const dx = pj.x - pi.x;
      if (dx > link) break;
      const dy = pj.y - pi.y;
      if (dx * dx + dy * dy <= link2) {
        const a = find(i);
        const b = find(j);
        if (a !== b) parent[a] = b;
      }
    }
  }

  const acc = new Map();
  for (let i = 0; i < n; i++) {
    const root = find(i);
    const p = pts[i];
    const w = getWeight(p);
    let grp = acc.get(root);
    if (!grp) {
      grp = { sx: 0, sy: 0, mass: 0, n: 0, minX: p.x, maxX: p.x, minY: p.y, maxY: p.y, members: [] };
      acc.set(root, grp);
    }
    grp.sx += p.x * w;
    grp.sy += p.y * w;
    grp.mass += w;
    grp.n++;
    if (p.x < grp.minX) grp.minX = p.x;
    if (p.x > grp.maxX) grp.maxX = p.x;
    if (p.y < grp.minY) grp.minY = p.y;
    if (p.y > grp.maxY) grp.maxY = p.y;
    grp.members.push(p);
  }
  return Array.from(acc.values());
}

function _refreshRegions(now) {
  if (now - model.bucketsAt < NAV_MODEL_BUCKETS_MS) return;
  model.bucketsAt = now;
  const rawApi = _rawPoe2();
  if (!rawApi || typeof rawApi.getUnexploredBuckets !== 'function') {
    model.bucketsRaw = [];
    model.regions = [];
    return;
  }
  let buckets;
  try {
    buckets = rawApi.getUnexploredBuckets(16);
  } catch (_) {
    buckets = null;
  }
  const raw = [];
  if (Array.isArray(buckets)) {
    for (let i = 0; i < buckets.length; i++) {
      const b = buckets[i];
      if (!b || !Number.isFinite(b.x) || !Number.isFinite(b.y)) continue;
      const cnt = Number.isFinite(b.count) ? b.count : 16;
      if (cnt <= 0) continue;
      raw.push({ x: b.x, y: b.y, count: cnt });
    }
  }
  model.bucketsRaw = raw;

  let pts = raw;
  if (pts.length > NAV_BUCKET_CAP) {
    pts = selectBucketPool(pts, NAV_BUCKET_CAP);
    if (!model.bucketCapLogged) {
      model.bucketCapLogged = true;
      _log(`[Nav] bucket clustering capped at ${NAV_BUCKET_CAP} of ${raw.length}`);
    }
  }

  model.regions = [];
  if (pts.length === 0) return;

  const groups = _clusterConnectedPoints(pts, NAV_REGION_LINK_MULT, (p) => p.count);
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    if (g.mass <= 0 || g.members.length === 0) continue;
    const cx = g.sx / g.mass;
    const cy = g.sy / g.mass;
    let rep = g.members[0];
    let repD = Infinity;
    for (let j = 0; j < g.members.length; j++) {
      const m = g.members[j];
      const d = Math.hypot(m.x - cx, m.y - cy);
      if (d < repD) {
        repD = d;
        rep = m;
      }
    }
    model.regions.push({ cx: rep.x, cy: rep.y, mass: g.mass, n: g.n });
  }
}

function _refreshRvRegions(player, now) {
  if (now - model.rvAt < NAV_RV_SCAN_MS) return;
  if (_probeBudgetExhausted()) return;
  const rawApi = _rawPoe2();
  if (!rawApi || typeof rawApi.isWalkable !== 'function' || !bus || typeof bus.trailHas !== 'function') return;

  if (!model.rvBounds) {
    if (now - model.rvBoundsAt < 5000) return;
    model.rvBoundsAt = now;
    try {
      const tIdx = typeof POE2Cache.getTgtIndexForArea === 'function' ? POE2Cache.getTgtIndexForArea(rawApi) : null;
      const t = tIdx ? tIdx.tgt : null;
      if (t && t.isValid && t.locations) {
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        const keys = tIdx.keys;
        for (let i = 0; i < keys.length; i++) {
          const list = t.locations[keys[i]];
          if (!Array.isArray(list)) continue;
          for (let j = 0; j < list.length; j++) {
            const loc = list[j];
            const lx = Number.isFinite(loc?.gridX) ? loc.gridX : loc?.x;
            const ly = Number.isFinite(loc?.gridY) ? loc.gridY : loc?.y;
            if (!Number.isFinite(lx) || !Number.isFinite(ly)) continue;
            if (lx < minX) minX = lx;
            if (lx > maxX) maxX = lx;
            if (ly < minY) minY = ly;
            if (ly > maxY) maxY = ly;
          }
        }
        if (Number.isFinite(minX) && maxX > minX + 100 && maxY > minY + 100) {
          model.rvBounds = { minX, maxX, minY, maxY };
        }
      }
    } catch (_) {}
  }

  model.rvAt = now;
  if (!model.rvBounds) {
    model.rvRegions = [];
    return;
  }

  const { minX, maxX, minY, maxY } = model.rvBounds;
  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);
  let pitch = NAV_RV_PITCH_U;
  const estProbes = (spanX / pitch) * (spanY / pitch);
  if (estProbes > NAV_RV_MAX_PROBES) {
    pitch = Math.ceil(Math.sqrt((spanX * spanY) / NAV_RV_MAX_PROBES));
  }

  const unvisited = [];
  let probes = 0;
  let budgetHit = false;
  const walkCheck = _makeWalkableChecker(_rawPoe2(), player.gridX, player.gridY);
  for (let y = minY; y <= maxY; y += pitch) {
    if (_probeBudgetExhausted()) {
      budgetHit = true;
      break;
    }
    for (let x = minX; x <= maxX; x += pitch) {
      if (probes >= NAV_RV_MAX_PROBES) break;
      probes++;
      if (walkCheck && !walkCheck(x, y)) continue;
      if (bus.trailHas(x, y)) continue;
      unvisited.push({ x, y });
    }
    if (probes >= NAV_RV_MAX_PROBES) break;
  }

  if (budgetHit) {
    model.rvAt = now - NAV_RV_SCAN_MS + 250;
    return;
  }

  if (unvisited.length < NAV_RV_MIN_CELLS) {
    model.rvRegions = [];
    return;
  }

  let pts = unvisited;
  let cellWeight = 1;
  if (pts.length > NAV_RV_PTS_CAP) {
    const stride = Math.ceil(pts.length / NAV_RV_PTS_CAP);
    const sub = [];
    for (let i = 0; i < pts.length; i += stride) sub.push(pts[i]);
    pts = sub;
    cellWeight = stride;
  }

  const groups = _clusterConnectedPoints(pts, 1.85, () => cellWeight);
  const out = [];
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    const minorSpan = Math.min(g.maxX - g.minX, g.maxY - g.minY);
    if (g.mass < NAV_RV_MIN_CELLS || minorSpan < NAV_RV_MIN_SPAN_U) continue;
    const cx = g.sx / g.mass;
    const cy = g.sy / g.mass;
    let rep = g.members[0];
    let repD = Infinity;
    for (let j = 0; j < g.members.length; j++) {
      const m = g.members[j];
      const d = Math.hypot(m.x - cx, m.y - cy);
      if (d < repD) {
        repD = d;
        rep = m;
      }
    }
    out.push({ x: rep.x, y: rep.y, cells: Math.round(g.mass) });
  }
  out.sort((a, b) => b.cells - a.cells);
  model.rvRegions = out;
}

function _resolveBossSource(player) {
  if (bus && typeof bus.getArenaCentroid === 'function') {
    try {
      const c = bus.getArenaCentroid();
      if (c && Number.isFinite(c.gx) && Number.isFinite(c.gy)) {
        return { x: c.gx, y: c.gy, conf: 0.9, src: 'arena_tgt', tiles: c.size || 0 };
      }
    } catch (_) {}
  }
  if (bus && typeof bus.getBossRoomMarker === 'function') {
    try {
      const m = bus.getBossRoomMarker();
      if (m && Number.isFinite(m.gx) && Number.isFinite(m.gy)) {
        return { x: m.gx, y: m.gy, conf: 0.85, src: 'bossroom-marker', tiles: 0 };
      }
    } catch (_) {}
  }
  if (Array.isArray(model.ckptAnchors) && model.ckptAnchors.length > 0) {
    let bestBossCkpt = null;
    let bestD = Infinity;
    for (let i = 0; i < model.ckptAnchors.length; i++) {
      const a = model.ckptAnchors[i];
      if (!a || !a.isBossCheckpoint || a.isLit) continue;
      if (!Number.isFinite(a.x) || !Number.isFinite(a.y)) continue;
      const d = Math.hypot(a.x - player.gridX, a.y - player.gridY);
      if (d < bestD) {
        bestD = d;
        bestBossCkpt = a;
      }
    }
    if (bestBossCkpt) {
      return { x: bestBossCkpt.x, y: bestBossCkpt.y, conf: 0.9, src: 'boss-ckpt-node', tiles: 0 };
    }
  }
  if (bus && typeof bus.getStoredCkpt === 'function') {
    try {
      const k = bus.getStoredCkpt();
      if (k && Number.isFinite(k.x) && Number.isFinite(k.y)) {
        return { x: k.x, y: k.y, conf: 0.85, src: 'boss-ckpt', tiles: 0 };
      }
    } catch (_) {}
  }
  if (bus && typeof bus.getFwdCkpt === 'function') {
    try {
      const f = bus.getFwdCkpt(player.gridX, player.gridY);
      if (f && Number.isFinite(f.x) && Number.isFinite(f.y)) {
        return { x: f.x, y: f.y, conf: 0.8, src: 'fwd-ckpt', tiles: 0 };
      }
    } catch (_) {}
  }
  if (bus && typeof bus.getRadarBossTarget === 'function') {
    try {
      const r = bus.getRadarBossTarget();
      if (r && Number.isFinite(r.x) && Number.isFinite(r.y) && (Math.abs(r.x) > 1 || Math.abs(r.y) > 1)) {
        return { x: r.x, y: r.y, conf: 0.8, src: 'radar', tiles: 0 };
      }
    } catch (_) {}
  }
  return null;
}

function _findBossFrontierBias(player) {
  let bp = null;
  let bs = -Infinity;
  let maxN = 0;
  for (let i = 0; i < model.bucketsRaw.length; i++) {
    if (model.bucketsRaw[i].count > maxN) maxN = model.bucketsRaw[i].count;
  }
  for (let i = 0; i < model.bucketsRaw.length; i++) {
    const bk = model.bucketsRaw[i];
    if (bk.count < maxN * 0.6) continue;
    if (model.unroutable.has(_cellKey(bk.x, bk.y))) continue;
    const d = Math.hypot(bk.x - player.gridX, bk.y - player.gridY);
    if (d < 30) continue;
    let s = bk.count / Math.max(1, maxN);
    if (Number.isFinite(lastHeadX) && Number.isFinite(lastHeadY) && d > 1) {
      s += 1.5 * (((bk.x - player.gridX) / d) * lastHeadX + ((bk.y - player.gridY) / d) * lastHeadY);
    }
    s -= d / 4000;
    if (s > bs) {
      bs = s;
      bp = { x: bk.x, y: bk.y };
    }
  }
  if (!bp && model.rvRegions.length > 0) {
    for (let i = 0; i < model.rvRegions.length; i++) {
      const rv = model.rvRegions[i];
      if (!model.unroutable.has(_cellKey(rv.x, rv.y))) {
        bp = { x: rv.x, y: rv.y };
        break;
      }
    }
  }
  return bp ? { x: bp.x, y: bp.y, conf: 0.5, src: 'frontier-largest', tiles: 0 } : null;
}

function _refreshBossBelief(player, now) {
  if (now - model.bossAt < NAV_MODEL_BOSS_MS) return;
  model.bossAt = now;

  if (bus && typeof bus.isBossDead === 'function' && bus.isBossDead()) {
    model.boss = null;
    model.bossLogKey = '';
    return;
  }

  if (model.boss && (model.boss.src === 'fwd-ckpt' || model.boss.src === 'frontier-largest')) {
    try {
      if (bus && bus.trailHas && bus.trailHas(model.boss.x, model.boss.y)) {
        model.boss = null;
      }
    } catch (_) {}
  }

  let b = _resolveBossSource(player);
  if (!b && bus && typeof bus.mapObjectiveExists === 'function') {
    let hasBoss = false;
    try {
      hasBoss = !!bus.mapObjectiveExists('MapBoss');
    } catch (_) {}
    if (hasBoss) {
      b = _findBossFrontierBias(player);
    }
  }

  if (b) {
    model.boss = b;
    const sig = `${b.src}:${Math.round(b.x / 50)}:${Math.round(b.y / 50)}`;
    if (model.bossLogKey !== sig) {
      model.bossLogKey = sig;
      _log(`[Nav] boss belief: ${b.src} (${_r(b.x)},${_r(b.y)}) conf=${b.conf}`);
    }
  }
}

function _isZeroOriginSentinel(x, y) {
  return Math.abs(x) < 1 && Math.abs(y) < 1;
}

function _collectQuestMarkerPois(rawApi, cqValues, add, refreshNative) {
  if (refreshNative) {
    const fresh = [];
    if (rawApi && typeof rawApi.getQuestMarkers === 'function') {
      try {
        const markers = rawApi.getQuestMarkers() || [];
        for (let i = 0; i < markers.length; i++) {
          const m = markers[i];
          if (!m || !Number.isFinite(m.gridX) || !Number.isFinite(m.gridY)) continue;
          if (_isZeroOriginSentinel(m.gridX, m.gridY)) continue;
          const mPath = String(m.baseEntityPath || m.path || m.name || '');
          if (_RX_H0.test(mPath)) continue;
          if (m.iconType === 4 || m.iconType === 994 || m.iconType === 1000) continue;
          fresh.push({ x: m.gridX, y: m.gridY, kind: 'marker' });
        }
      } catch (_) {}
    }
    _cachedMarkerPois = fresh;
  }
  for (let i = 0; i < _cachedMarkerPois.length; i++) {
    const m = _cachedMarkerPois[i];
    let onContent = false;
    for (let j = 0; j < cqValues.length; j++) {
      const e = cqValues[j];
      if (e && Number.isFinite(e.gridX) && Number.isFinite(e.gridY)) {
        if (Math.hypot(e.gridX - m.x, e.gridY - m.y) < 60) {
          onContent = true;
          break;
        }
      }
    }
    if (!onContent) add(m.x, m.y, 'marker');
  }
}

function _collectRadarPois(rawApi, add, refreshNative) {
  if (refreshNative) {
    const fresh = [];
    if (rawApi && typeof rawApi.getRadarPois === 'function') {
      try {
        const rpois = rawApi.getRadarPois() || [];
        for (let i = 0; i < rpois.length; i++) {
          const p = rpois[i];
          if (!p) continue;
          const gx = Number.isFinite(p.gridX) ? p.gridX : p.x;
          const gy = Number.isFinite(p.gridY) ? p.gridY : p.y;
          const kind = p.type || p.kind || '';
          if (!Number.isFinite(gx) || !Number.isFinite(gy)) continue;
          if (kind !== 'checkpoint' && kind !== 'waypoint') continue;
          if (_isZeroOriginSentinel(gx, gy)) continue;
          const ckState = kind === 'checkpoint' ? readCheckpointState(rawApi, p) : null;
          const labelStr = String(p.label || p.name || p.path || '');
          const isBossCheckpoint = Boolean(ckState?.isBossCheckpoint || _RX_H1.test(labelStr));
          const k = `ckpt:${Math.round(gx / 32)}:${Math.round(gy / 32)}`;
          fresh.push({
            x: gx,
            y: gy,
            key: k,
            kind,
            name: p.label || p.name || '',
            isBossCheckpoint,
            isLit: Boolean(ckState?.isLit),
            checkpointState: ckState ? ckState.state : -1,
          });
        }
      } catch (_) {}
    }
    if (rawApi) {
      try {
        const trans = getTransitionDestinations(rawApi) || [];
        for (let i = 0; i < trans.length; i++) {
          const t = trans[i];
          if (!t || !t.isInArea) continue;
          if (!Number.isFinite(t.gridX) || !Number.isFinite(t.gridY)) continue;
          if (_isZeroOriginSentinel(t.gridX, t.gridY)) continue;
          const k = `bridge:${Math.round(t.gridX / 24)}:${Math.round(t.gridY / 24)}`;
          fresh.push({
            x: t.gridX,
            y: t.gridY,
            key: k,
            kind: 'bridge',
            name: t.destinationAreaName || t.path || 'InAreaBridge',
            isBossCheckpoint: false,
            isLit: false,
            checkpointState: -1,
          });
        }
      } catch (_) {}
    }
    _cachedRadarPois = fresh;
  }
  model.ckptAnchors = _cachedRadarPois;
  for (let i = 0; i < _cachedRadarPois.length; i++) {
    const a = _cachedRadarPois[i];
    add(a.x, a.y, a.kind, a.key);
  }
}

function _collectContentPois(cqValues, out, seen) {
  for (let i = 0; i < cqValues.length; i++) {
    const e = cqValues[i];
    if (!e || e.state !== 'active') continue;
    if (!Number.isFinite(e.gridX) || !Number.isFinite(e.gridY)) continue;
    const k = `cq:${e.type || 'c'}:${Math.round(e.gridX / 24)}:${Math.round(e.gridY / 24)}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ x: e.gridX, y: e.gridY, key: k, kind: 'content', ctype: e.type || '' });
  }
  if (bus && typeof bus.getIconContentAnchors === 'function') {
    try {
      const anchors = bus.getIconContentAnchors() || [];
      for (let i = 0; i < anchors.length; i++) {
        const a = anchors[i];
        if (!a || !Number.isFinite(a.x) || !Number.isFinite(a.y)) continue;
        const k = `mmc:${a.ctype || 'c'}:${Math.round(a.x / 24)}:${Math.round(a.y / 24)}`;
        if (seen.has(k)) continue;
        seen.add(k);
        out.push({
          x: a.x,
          y: a.y,
          key: k,
          kind: a.kind === 'landmark' ? 'landmark' : 'content',
          ctype: a.ctype || '',
        });
      }
    } catch (_) {}
  }
}

function _refreshPois(now) {
  if (now - model.poisAt < NAV_MODEL_POIS_MS) return;
  model.poisAt = now;
  const rawApi = _rawPoe2();
  const out = [];
  const seen = new Set();

  const add = (x, y, kind, key) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const k = key || `${Math.round(x / 32)}:${Math.round(y / 32)}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ x, y, key: k, kind });
  };

  let cqValues = [];
  try {
    const cq = bus && typeof bus.getContentQueue === 'function' ? bus.getContentQueue() : null;
    if (cq && typeof cq.values === 'function') {
      cqValues = Array.from(cq.values());
    }
  } catch (_) {
    cqValues = [];
  }

  const isEmptyNative = _cachedMarkerPois.length === 0 && _cachedRadarPois.length === 0;
  const refreshNative =
    _nativePoisAt === 0 || (isEmptyNative && _nativePoiEmptyRetries < 2) || now - _nativePoisAt >= NAV_NATIVE_POIS_MS;
  if (refreshNative) _nativePoisAt = now;

  _collectQuestMarkerPois(rawApi, cqValues, add, refreshNative);
  _collectRadarPois(rawApi, add, refreshNative);
  if (refreshNative) {
    if (_cachedMarkerPois.length === 0 && _cachedRadarPois.length === 0) _nativePoiEmptyRetries++;
    else _nativePoiEmptyRetries = 0;
  }
  _collectContentPois(cqValues, out, seen);

  for (let i = 0; i < model.extraPois.length; i++) {
    const p = model.extraPois[i];
    add(p.x, p.y, p.kind, p.key);
  }
  model.pois = out;
}

function _refreshModel(player, now) {
  const curArea = POE2Cache.getAreaChangeCount();
  if (model.area !== -1 && model.area !== curArea) {
    _resetModel(curArea, 'area change');
  } else if (model.area === -1) {
    model.area = curArea;
  }

  if (Number.isFinite(_prevPlayerX) && Number.isFinite(_prevPlayerY)) {
    const mdx = player.gridX - _prevPlayerX;
    const mdy = player.gridY - _prevPlayerY;
    const md = Math.hypot(mdx, mdy);
    if (md >= 12) {
      lastHeadX = mdx / md;
      lastHeadY = mdy / md;
      _prevPlayerX = player.gridX;
      _prevPlayerY = player.gridY;
    }
  } else {
    _prevPlayerX = player.gridX;
    _prevPlayerY = player.gridY;
  }

  _refreshRegions(now);
  _refreshRvRegions(player, now);
  _refreshBossBelief(player, now);
  _refreshPois(now);
}

function _regionRadarReachable(tx, ty, px, py, now) {
  if (now - _radarReachAt > 4000) {
    _radarReachCache.clear();
    _radarReachAt = now;
  }
  const key = `${Math.floor(tx / 32)}:${Math.floor(ty / 32)}`;
  if (_radarReachCache.has(key)) return _radarReachCache.get(key);
  if (_probeBudgetExhausted()) return false;

  const rawApi = _rawPoe2();
  let ok = false;
  if (rawApi && typeof rawApi.radarFindPath === 'function') {
    try {
      const rp = rawApi.radarFindPath(Math.floor(px), Math.floor(py), Math.floor(tx), Math.floor(ty));
      if (Array.isArray(rp) && rp.length >= 2) {
        const end = rp[rp.length - 1];
        ok = Number.isFinite(end?.x) && Number.isFinite(end?.y) && Math.hypot(end.x - tx, end.y - ty) <= 140;
      }
    } catch (_) {}
  } else {
    ok = true;
  }
  _radarReachCache.set(key, ok);
  return ok;
}

function _fogFrontier(player, now) {
  const empty = { mass: 0, target: null, key: '' };
  if (_fogCache && now - _fogCacheAt < NAV_FOG_CACHE_MS) return _fogCache;

  if (model.bucketsRaw.length === 0) {
    _fogStickyX = NaN;
    _fogStickyY = NaN;
    _fogCache = empty;
    _fogCacheAt = now;
    return empty;
  }

  const px = player.gridX;
  const py = player.gridY;
  const cands = [];
  for (let i = 0; i < model.bucketsRaw.length; i++) {
    const b = model.bucketsRaw[i];
    const dE = Math.hypot(b.x - px, b.y - py);
    if (dE < 35) continue;
    const key = `fog:${Math.floor(b.x / 96)}:${Math.floor(b.y / 96)}`;
    if ((_fogBans.get(key) || 0) > now) continue;
    cands.push({ x: b.x, y: b.y, count: b.count, dE, key, mass: b.count });
  }
  if (cands.length === 0) {
    _fogStickyX = NaN;
    _fogStickyY = NaN;
    _fogCache = empty;
    _fogCacheAt = now;
    return empty;
  }

  const pool = cands.length > 128 ? selectBucketPool(cands, 128) : cands;
  for (let i = 0; i < pool.length; i++) {
    let m = 0;
    const ci = pool[i];
    for (let j = 0; j < pool.length; j++) {
      const cj = pool[j];
      const dx = cj.x - ci.x;
      const dy = cj.y - ci.y;
      if (dx * dx + dy * dy < NAV_FOG_EXPANSE_R_SQ) m += cj.count;
    }
    ci.mass = m;
  }

  for (const [k, until] of _fogBans) {
    if (until <= now) _fogBans.delete(k);
  }

  const rawApi = _rawPoe2();
  let budgetHit = false;
  const isReachable = (c) => {
    if ((_fogBans.get(c.key) || 0) > now) return false;
    if (_probeBudgetExhausted()) {
      budgetHit = true;
      return false;
    }

    if (bus && typeof bus.fullMapPath === 'function') {
      try {
        const fm = bus.fullMapPath(px, py, c.x, c.y);
        if (fm && Array.isArray(fm.path) && fm.path.length >= 2) {
          const fe = fm.path[fm.path.length - 1];
          if (fe && Number.isFinite(fe.x) && Number.isFinite(fe.y)) {
            const endGap = Math.hypot(fe.x - c.x, fe.y - c.y);
            if (endGap <= NAV_FOG_REACH_END_U || c.dE - endGap >= NAV_FOG_PARTIAL_PROGRESS_U) {
              return true;
            }
          }
        }
      } catch (_) {}
    }

    if (rawApi && typeof rawApi.radarFindPath === 'function') {
      try {
        const rp = rawApi.radarFindPath(Math.floor(px), Math.floor(py), Math.floor(c.x), Math.floor(c.y));
        if (Array.isArray(rp) && rp.length >= 2) {
          const re = rp[rp.length - 1];
          if (re && Number.isFinite(re.x) && Number.isFinite(re.y)) {
            const endGap = Math.hypot(re.x - c.x, re.y - c.y);
            if (endGap <= NAV_FOG_REACH_END_U || c.dE - endGap >= NAV_FOG_PARTIAL_PROGRESS_U) {
              return true;
            }
          }
        }
      } catch (_) {}
    }

    if (rawApi && typeof rawApi.macroPathTo === 'function') {
      try {
        const mp = rawApi.macroPathTo(Math.floor(px), Math.floor(py), Math.floor(c.x), Math.floor(c.y));
        if (Array.isArray(mp) && mp.length >= 2) {
          const me = mp[mp.length - 1];
          if (me && Number.isFinite(me.x) && Number.isFinite(me.y)) {
            if (Math.hypot(me.x - c.x, me.y - c.y) <= NAV_FOG_REACH_END_U) return true;
          }
        }
      } catch (_) {}
    }

    return false;
  };

  let target = null;
  if (Number.isFinite(_fogStickyX) && Number.isFinite(_fogStickyY)) {
    const sc = pool.find((c) => Math.hypot(c.x - _fogStickyX, c.y - _fogStickyY) < NAV_FOG_STICKY_R);
    if (sc && isReachable(sc)) target = sc;
  }
  if (!target) {
    const ranked = pool.slice().sort((a, b) => b.mass - a.mass || a.dE - b.dE);
    let probes = 0;
    for (let i = 0; i < ranked.length && probes < NAV_FOG_PROBE_MAX; i++) {
      probes++;
      if (isReachable(ranked[i])) {
        target = ranked[i];
        break;
      }
      if (budgetHit) break;
    }
  }

  if (!target && budgetHit) {
    return empty;
  }

  _fogStickyX = target ? target.x : NaN;
  _fogStickyY = target ? target.y : NaN;
  const res = target ? { mass: target.mass, target: { x: target.x, y: target.y }, key: target.key } : empty;
  _fogCache = res;
  _fogCacheAt = now;
  return res;
}

function _addPoiCandidates(px, py, now, cands) {
  for (let i = 0; i < model.pois.length; i++) {
    const p = model.pois[i];
    if (p.kind === 'content' || model.poiDone.has(p.key)) continue;
    if (objective && objective.key === `poi:${p.key}`) continue;
    if (Math.hypot(p.x - px, p.y - py) <= NAV_INREACH_CONSUME_U) {
      model.poiDone.add(p.key);
    }
  }

  for (let i = 0; i < model.pois.length; i++) {
    const p = model.pois[i];
    if (model.poiDone.has(p.key) || model.unroutable.has(_cellKey(p.x, p.y))) continue;
    const d = Math.hypot(p.x - px, p.y - py);
    if (p.kind === 'content') {
      if ((_contentPoiCooldowns.get(p.key) || 0) > now) continue;
      if (d < NAV_CONTENT_ENTER_U && !(objective && objective.key === `poi:${p.key}`)) continue;
      const req = !!(bus && typeof bus.isRequiredType === 'function' && bus.isRequiredType(p.ctype));
      cands.push({
        kind: 'poi',
        key: `poi:${p.key}`,
        x: p.x,
        y: p.y,
        ctype: p.ctype || '',
        content: true,
        score: (req ? K_CONTENT_REQ : K_CONTENT_BASE) - K_DIST * d - (req ? 0 : K_TRAIL * _trailFrac(px, py, p.x, p.y)),
      });
      continue;
    }
    if (d < NAV_POI_NEAR_SKIP_U) continue;
    cands.push({
      kind: 'poi',
      key: `poi:${p.key}`,
      x: p.x,
      y: p.y,
      pkind: p.kind,
      score: K_POI_BASE - K_DIST * d - K_TRAIL * _trailFrac(px, py, p.x, p.y),
    });
  }
}

function _scoreDirectionAndRegion(px, py, tx, ty, rx, ry, massVal, now) {
  const d = Math.hypot(tx - px, ty - py);
  const massTerm = K_REGION_MASS * Math.min(massVal, K_REGION_MASS_CAP);
  let score = massTerm - K_DIST * d - K_TRAIL * _trailFrac(px, py, tx, ty);
  if (Number.isFinite(lastHeadX) && Number.isFinite(lastHeadY) && d > 1) {
    const dot = ((tx - px) / d) * lastHeadX + ((ty - py) / d) * lastHeadY;
    if (dot < 0) score += dot * K_REGION_BACK * massTerm;
  }
  return score + _bossDirBonus(px, py, tx, ty) - _regionCoolPenalty(rx, ry, now);
}

function _addRegionCandidates(px, py, now, cands) {
  if (model.regions.length === 0) return;
  const assoc = model.regions.map(() => []);
  const srcBuckets =
    model.bucketsRaw.length > NAV_BUCKET_CAP ? selectBucketPool(model.bucketsRaw, NAV_BUCKET_CAP) : model.bucketsRaw;
  for (let i = 0; i < srcBuckets.length; i++) {
    const b = srcBuckets[i];
    let bi = 0;
    let bd2 = Infinity;
    for (let r = 0; r < model.regions.length; r++) {
      const dx = b.x - model.regions[r].cx;
      const dy = b.y - model.regions[r].cy;
      const dd2 = dx * dx + dy * dy;
      if (dd2 < bd2) {
        bd2 = dd2;
        bi = r;
      }
    }
    const pdx = b.x - px;
    const pdy = b.y - py;
    assoc[bi].push({ x: b.x, y: b.y, d2: pdx * pdx + pdy * pdy });
  }

  let radarBudget = 16;
  for (let ri = 0; ri < model.regions.length; ri++) {
    const rg = model.regions[ri];
    const rkey = `region:${Math.round(rg.cx / 128)}:${Math.round(rg.cy / 128)}`;
    const isIncumbent = Boolean(objective && objective.kind === 'region' && objective.key === rkey);
    if (!isIncumbent && model.unroutable.has(_cellKey(rg.cx, rg.cy))) continue;

    const bs = assoc[ri];
    bs.sort((a, b) => a.d2 - b.d2);
    let tgt = null;
    for (let bi = 0; bi < bs.length; bi++) {
      const b = bs[bi];
      if (model.unroutable.has(_cellKey(b.x, b.y))) continue;
      if (b.d2 < 1600) {
        tgt = b;
        break;
      }
      if (radarBudget <= 0 || _probeBudgetExhausted()) break;
      radarBudget--;
      if (_regionRadarReachable(b.x, b.y, px, py, now)) {
        tgt = b;
        break;
      }
    }
    if (!tgt && bs.length > 0 && !model.unroutable.has(_cellKey(bs[0].x, bs[0].y))) {
      tgt = bs[0];
    }
    if (!tgt) continue;

    const score = _scoreDirectionAndRegion(px, py, tgt.x, tgt.y, rg.cx, rg.cy, rg.mass, now);
    if (isIncumbent) {
      objective.score = score;
      continue;
    }
    cands.push({
      kind: 'region',
      key: rkey,
      x: tgt.x,
      y: tgt.y,
      rx: rg.cx,
      ry: rg.cy,
      mass: rg.mass,
      score,
    });
  }
}

function _addRvCandidates(px, py, now, cands) {
  for (let i = 0; i < model.rvRegions.length; i++) {
    const rv = model.rvRegions[i];
    const key = `rv:${Math.round(rv.x / 192)}:${Math.round(rv.y / 192)}`;
    if (model.poiDone.has(key) || model.unroutable.has(_cellKey(rv.x, rv.y))) continue;
    const d = Math.hypot(rv.x - px, rv.y - py);
    if (d < NAV_RV_REACH_U + 30) continue;
    const score = _scoreDirectionAndRegion(px, py, rv.x, rv.y, rv.x, rv.y, rv.cells * K_RV_CELL_MASS, now);
    cands.push({ kind: 'rvisit', key, x: rv.x, y: rv.y, rx: rv.x, ry: rv.y, cells: rv.cells, score });
  }
}

function _tryFrontierAmnesty(now) {
  if ((model.regions.length === 0 && model.rvRegions.length === 0) || now - _frontierAmnestyAt <= 8000) {
    return 0;
  }
  _frontierAmnestyAt = now;
  let relaxed = 0;
  const tryLift = (ck) => {
    const rec = _regAmnesty.get(ck) || { grants: 0, exemptUntil: 0, seenAt: 0 };
    if (now < rec.exemptUntil) return;
    if (!model.unroutable.has(ck)) return;
    if (!(rec.seenAt > 0) || now < rec.seenAt) {
      rec.seenAt = now;
      _regAmnesty.set(ck, rec);
      return;
    }
    if (now - rec.seenAt < NAV_UNROUTABLE_MIN_BAN_MS) return;
    rec.seenAt = 0;
    if (model.unroutable.delete(ck)) {
      relaxed++;
      rec.grants += 1;
      if (rec.grants >= 2) rec.exemptUntil = now + NAV_AMNESTY_EXEMPT_MS;
      _regAmnesty.set(ck, rec);
    }
  };
  for (let i = 0; i < model.regions.length; i++) tryLift(_cellKey(model.regions[i].cx, model.regions[i].cy));
  for (let i = 0; i < model.rvRegions.length; i++) tryLift(_cellKey(model.rvRegions[i].x, model.rvRegions[i].y));
  if (relaxed > 0) {
    _log(`[Nav] frontier amnesty lifted ${relaxed} region ban(s) -> retry`);
  }
  return relaxed;
}

function _buildCandidates(player, now, allowAmnesty) {
  const px = player.gridX;
  const py = player.gridY;
  const cands = [];

  if (model.boss && model.boss.conf >= NAV_BOSS_CONF_MIN && !_bossSuppressed(now)) {
    cands.push({
      kind: 'boss',
      key: 'boss',
      x: model.boss.x,
      y: model.boss.y,
      score: K_BOSS_BASE + 100 * model.boss.conf,
    });
  }

  _addPoiCandidates(px, py, now, cands);

  const fog = _fogFrontier(player, now);
  if (fog.target && fog.mass >= NAV_FOG_MIN_MASS && (_fogBans.get(fog.key) || 0) <= now) {
    const fd = Math.hypot(fog.target.x - px, fog.target.y - py);
    cands.push({
      kind: 'fog',
      key: fog.key,
      x: fog.target.x,
      y: fog.target.y,
      mass: fog.mass,
      score: K_FOG_BASE + Math.min(K_FOG_MASS_MAX, fog.mass * 0.04) - K_DIST * fd * 0.5,
    });
  }

  _addRegionCandidates(px, py, now, cands);
  _addRvCandidates(px, py, now, cands);

  const hasFrontier = cands.some((c) => c.kind === 'fog' || c.kind === 'region' || c.kind === 'rvisit');
  if (hasFrontier) {
    for (let i = 0; i < cands.length; i++) {
      const c = cands[i];
      if (c.kind === 'poi' && !c.content) {
        c.score -= K_POI_BASE - K_POI_BASE_FRONTIER;
      }
    }
  }

  if (allowAmnesty && !hasFrontier && _tryFrontierAmnesty(now) > 0) {
    return _buildCandidates(player, now, false);
  }

  return cands;
}

function _regionRemainingMass() {
  if (!objective || objective.kind !== 'region') return 0;
  const rx = Number.isFinite(objective.rx) ? objective.rx : objective.x;
  const ry = Number.isFinite(objective.ry) ? objective.ry : objective.y;
  let m = 0;
  for (let i = 0; i < model.bucketsRaw.length; i++) {
    const b = model.bucketsRaw[i];
    if (Math.hypot(b.x - rx, b.y - ry) < NAV_REGION_DISC_U) m += b.count;
  }
  return m;
}

function _regionEntryPoint(player) {
  if (!objective || objective.kind !== 'region') return null;
  const rx = Number.isFinite(objective.rx) ? objective.rx : objective.x;
  const ry = Number.isFinite(objective.ry) ? objective.ry : objective.y;
  const px = player.gridX;
  const py = player.gridY;

  let bestCkpt = null;
  let bestCkptD = Infinity;
  for (let i = 0; i < model.ckptAnchors.length; i++) {
    const a = model.ckptAnchors[i];
    if (model.poiDone.has(a.key) || model.unroutable.has(_cellKey(a.x, a.y))) continue;
    if (Math.hypot(a.x - rx, a.y - ry) > NAV_REGION_DISC_U + NAV_CKPT_ENTRY_EXTRA_U) continue;
    const d = Math.hypot(a.x - px, a.y - py);
    if (d >= 55 && d < bestCkptD) {
      bestCkptD = d;
      bestCkpt = { x: a.x, y: a.y, anchorKey: a.key };
    }
  }
  if (bestCkpt) return bestCkpt;

  let bestBucket = null;
  let bestBucketD = Infinity;
  for (let i = 0; i < model.bucketsRaw.length; i++) {
    const b = model.bucketsRaw[i];
    if (model.unroutable.has(_cellKey(b.x, b.y))) continue;
    if (Math.hypot(b.x - rx, b.y - ry) > NAV_REGION_DISC_U) continue;
    const d = Math.hypot(b.x - px, b.y - py);
    if (d >= 55 && d < bestBucketD) {
      bestBucketD = d;
      bestBucket = { x: b.x, y: b.y, anchorKey: '' };
    }
  }
  return bestBucket;
}

export function _decimateRoute(rawPts) {
  if (!Array.isArray(rawPts) || rawPts.length === 0) return [];
  const valid = [];
  for (let i = 0; i < rawPts.length; i++) {
    const pt = rawPts[i];
    if (pt && Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
      valid.push({ x: Math.round(pt.x), y: Math.round(pt.y) });
    }
  }
  if (valid.length <= 2) return valid;
  const legs = [valid[0]];
  let last = valid[0];
  for (let i = 1; i < valid.length - 1; i++) {
    const p = valid[i];
    const dPrev = Math.hypot(p.x - last.x, p.y - last.y);
    let keep = dPrev >= NAV_LEG_SPACING_U;
    if (!keep && dPrev >= 14) {
      const next = valid[i + 1];
      const vx1 = p.x - last.x;
      const vy1 = p.y - last.y;
      const vx2 = next.x - p.x;
      const vy2 = next.y - p.y;
      const dNext = Math.hypot(vx2, vy2);
      if (dNext >= 10) {
        const cosTurn = (vx1 * vx2 + vy1 * vy2) / (dPrev * dNext);
        if (cosTurn < 0.82) keep = true;
      }
    }
    if (keep) {
      legs.push(p);
      last = p;
    }
  }
  const end = valid[valid.length - 1];
  if (Math.hypot(end.x - last.x, end.y - last.y) >= 8 || legs.length === 1) {
    legs.push(end);
  }
  return legs;
}

function _routeVertices(rawPts, player) {
  const pts = compactRouteVertices(rawPts);
  const walk = player ? _makeWalkableChecker(_rawPoe2(), player.gridX, player.gridY) : null;
  if (walk && pts.length > 2) {
    const last = pts.pop();
    try {
      snapRouteVertices(pts, walk, 4);
    } catch (_) {}
    pts.push(last);
  }
  return pts;
}

function _routeHitsBlockedCell(legs) {
  if (model.blockedCells.size === 0 || legs.length < 2) return '';
  for (let i = 1; i < legs.length; i++) {
    const ck = _cellKey(legs[i].x, legs[i].y);
    if (model.blockedCells.has(ck)) return ck;
  }
  return '';
}

export function isDegenerateRouteStub(pts, px, py, tx, ty) {
  if (!Array.isArray(pts) || pts.length < 2) return true;
  if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(tx) || !Number.isFinite(ty)) return false;
  let end = null;
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) {
      end = p;
      break;
    }
  }
  if (!end) return true;
  const targetDist = Math.hypot(tx - px, ty - py);
  const endFromPlayer = Math.hypot(end.x - px, end.y - py);
  const endToTarget = Math.hypot(end.x - tx, end.y - ty);
  if (targetDist <= 60) {
    return endFromPlayer < NAV_LEG_REACH_U && endToTarget > 20;
  }
  return endFromPlayer < NAV_LEG_REACH_U + 2 && endToTarget > 24;
}

function _routeBetween(px, py, tx, ty, preferFullMap) {
  const rawApi = _rawPoe2();
  const sx = Math.floor(px);
  const sy = Math.floor(py);
  const gx = Math.floor(tx);
  const gy = Math.floor(ty);

  const activeFc = _getFogWalkCache();
  const hasBarriers = Boolean(activeFc && typeof activeFc.hasBarriers === 'function' && activeFc.hasBarriers());
  const hitsActiveBarrier = (pts) => Boolean(hasBarriers && activeFc.pathHitsBarrier(pts));

  const tryFullMap = () => {
    if (!bus || typeof bus.fullMapPath !== 'function') return null;
    try {
      const fm = bus.fullMapPath(px, py, tx, ty);
      if (fm && Array.isArray(fm.path) && fm.path.length >= 2 && !isDegenerateRouteStub(fm.path, px, py, tx, ty)) {
        return { pts: fm.path, via: fm.partial ? 'fullmap-partial' : 'fullmap', intermediate: !!fm.partial };
      }
    } catch (_) {}
    return null;
  };

  const tryRadar = () => {
    if (!rawApi || typeof rawApi.radarFindPath !== 'function') return null;
    try {
      const rp = rawApi.radarFindPath(sx, sy, gx, gy);
      if (Array.isArray(rp) && rp.length >= 2 && !isDegenerateRouteStub(rp, px, py, tx, ty) && !hitsActiveBarrier(rp)) {
        return { pts: rp, via: 'radar', intermediate: false };
      }
    } catch (_) {}
    return null;
  };

  const tryMacro = () => {
    if (!rawApi || typeof rawApi.macroPathTo !== 'function') return null;
    try {
      const mp = rawApi.macroPathTo(sx, sy, gx, gy);
      if (Array.isArray(mp) && mp.length >= 2 && !isDegenerateRouteStub(mp, px, py, tx, ty) && !hitsActiveBarrier(mp)) {
        return { pts: mp, via: 'macro', intermediate: false };
      }
    } catch (_) {}
    return null;
  };

  const tryTerrain = () => {
    if (!rawApi || typeof rawApi.findPathTerrain !== 'function') return null;
    try {
      const tp = rawApi.findPathTerrain(sx, sy, gx, gy);
      if (Array.isArray(tp) && tp.length >= 2 && !isDegenerateRouteStub(tp, px, py, tx, ty) && !hitsActiveBarrier(tp)) {
        return { pts: tp, via: 'terrain', intermediate: false };
      }
    } catch (_) {}
    return null;
  };

  const distToTarget = Math.hypot(tx - px, ty - py);
  const preferExactAStar = preferFullMap || hasBarriers || model.blockedCells.size > 0 || distToTarget <= 400;
  const order = preferExactAStar
    ? [tryFullMap, tryRadar, tryMacro, tryTerrain]
    : [tryRadar, tryFullMap, tryMacro, tryTerrain];

  for (let i = 0; i < order.length; i++) {
    const res = order[i]();
    if (res) return res;
  }
  return null;
}

function _buildPlan(player, now, reason) {
  if (!objective) return false;
  let tx = objective.x;
  let ty = objective.y;
  let anchorKey = '';
  if (objective.kind === 'region') {
    const entry = _regionEntryPoint(player);
    if (entry) {
      tx = entry.x;
      ty = entry.y;
      anchorKey = entry.anchorKey || '';
    }
  }
  if (!Number.isFinite(tx) || !Number.isFinite(ty)) return false;

  const routed = _routeBetween(player.gridX, player.gridY, tx, ty, objective.kind === 'fog');
  if (!routed) return false;

  const useTracker = navV2Enabled('routeTracker');
  const legs = useTracker ? _routeVertices(routed.pts, player) : _decimateRoute(routed.pts);
  if (legs.length === 0) return false;

  const hitCell = _routeHitsBlockedCell(legs);
  if (hitCell) {
    _vetoCells.set(hitCell, (_vetoCells.get(hitCell) || 0) + 1);
    return false;
  }

  let initialLegIdx = 0;
  while (
    initialLegIdx < legs.length - 1 &&
    Math.hypot(legs[initialLegIdx].x - player.gridX, legs[initialLegIdx].y - player.gridY) < 4
  ) {
    initialLegIdx++;
  }

  const end = legs[legs.length - 1];
  const intermediate = routed.intermediate || Math.hypot(end.x - tx, end.y - ty) > 150;
  const inheritedStuckN = Number.isFinite(objective.stuckN) ? objective.stuckN : 0;
  plan = {
    legs,
    legIdx: initialLegIdx,
    tx: Math.round(tx),
    ty: Math.round(ty),
    via: routed.via,
    intermediate,
    builtAt: now,
    stuckN: inheritedStuckN,
    loggedLeg: -1,
    anchorKey,
    v2: useTracker,
  };
  if (useTracker) {
    _tracker.setPath(legs, player.gridX, player.gridY, initialLegIdx);
    _v2EmitPlan = null;
  }
  if (reason) {
    _log(`[Nav] plan (${reason}): ${objective.kind} -> (${plan.tx},${plan.ty}) ${legs.length} legs via ${plan.via}`);
  }
  return true;
}

function _commit(cand, player, now) {
  if (cand && cand.key && _poiBan.isBanned(cand.key, now)) return false;
  const prevObj = objective;
  const prevPlan = plan;
  objective = {
    kind: cand.kind,
    key: cand.key,
    x: cand.x,
    y: cand.y,
    rx: Number.isFinite(cand.rx) ? cand.rx : cand.x,
    ry: Number.isFinite(cand.ry) ? cand.ry : cand.y,
    initialMass: cand.mass || 0,
    content: !!cand.content,
    ctype: cand.ctype || '',
    score: cand.score || 0,
    committedAt: now,
    stuckN: 0,
  };
  plan = null;
  if (_buildPlan(player, now, 'commit')) {
    pendingChallenger = null;
    _objStartDist = Math.hypot(player.gridX - cand.x, player.gridY - cand.y);
    _objBestDist = _objStartDist;
    if (cand.key) {
      const cyc = _objCycle.observe(cand.key);
      if (cyc) {
        _log(`[Nav] objective cycle (${cyc}) at ${cand.key}: banning`);
        if (cand.kind === 'boss') _suppressBoss(now, 'objective cycle ' + cyc);
        else model.unroutable.add(_cellKey(cand.x, cand.y));
        _objCycle.resetAfterRecovery();
      }
    }
    return true;
  }
  objective = prevObj;
  plan = prevPlan;
  return false;
}

function _isObjectiveStillValid(now) {
  if (!objective) return false;
  if (objective.kind === 'boss') {
    if (bus && typeof bus.isBossDead === 'function' && bus.isBossDead()) return false;
    if (!model.boss || model.boss.conf < NAV_BOSS_CONF_MIN || _bossSuppressed(now)) return false;
    objective.x = model.boss.x;
    objective.y = model.boss.y;
    return true;
  }
  if (objective.kind === 'poi' && objective.content) {
    const rawKey = objective.key.slice(4);
    const stillPresent = model.pois.some((p) => p.key === rawKey && p.kind === 'content');
    return stillPresent;
  }
  if (objective.kind === 'poi') {
    const rawKey = objective.key.slice(4);
    return !model.poiDone.has(rawKey);
  }
  if (objective.kind === 'region') {
    const doneAt = Math.max(NAV_REGION_DONE_MASS, NAV_REGION_DONE_FRAC * (objective.initialMass || 0));
    return _regionRemainingMass() >= doneAt;
  }
  if (objective.kind === 'rvisit') {
    return !model.poiDone.has(objective.key);
  }
  if (objective.kind === 'fog') {
    return (_fogBans.get(objective.key) || 0) <= now;
  }
  return true;
}

function _banUnroutableChallenger(cand, now) {
  _challengerBans.set(cand.key, now + 15000);
  if (cand.kind === 'fog') {
    _fogBans.set(cand.key, now + 20000);
    _fogStickyX = NaN;
    _fogStickyY = NaN;
    _fogCache = null;
  }
  pendingChallenger = null;
}

function _evaluateIncumbentChallenge(cands, player, now) {
  for (const [k, until] of _challengerBans) {
    if (until <= now) _challengerBans.delete(k);
  }
  for (let i = 0; i < cands.length; i++) {
    if (cands[i].key === objective.key) {
      objective.score = cands[i].score;
      break;
    }
  }

  const isExploreIncumbent = objective.kind === 'fog' || objective.kind === 'region' || objective.kind === 'rvisit';
  if (isExploreIncumbent) {
    for (let i = 0; i < cands.length; i++) {
      const cand = cands[i];
      if (!cand || cand.key === objective.key) continue;
      if ((_challengerBans.get(cand.key) || 0) > now) continue;
      if (cand.score <= (objective.score || 0) + NAV_HYSTERESIS_MARGIN) break;
      const highTierPreempt = cand.kind === 'boss' || (cand.kind === 'poi' && cand.content);
      if (!highTierPreempt) continue;
      if (_commit(cand, player, now)) return;
      _banUnroutableChallenger(cand, now);
    }
  }

  for (let i = 0; i < cands.length; i++) {
    const cand = cands[i];
    if (!cand || cand.key === objective.key) continue;
    if ((_challengerBans.get(cand.key) || 0) > now) continue;
    if (cand.score <= (objective.score || 0) + NAV_HYSTERESIS_MARGIN) {
      pendingChallenger = null;
      return;
    }

    if (now - objective.committedAt < NAV_MIN_DWELL_MS) return;

    if (pendingChallenger && pendingChallenger.key === cand.key) {
      pendingChallenger.count++;
    } else {
      pendingChallenger = { key: cand.key, count: 1 };
    }
    if (pendingChallenger.count >= 2) {
      if (_commit(cand, player, now)) return;
      _banUnroutableChallenger(cand, now);
      continue;
    }
    return;
  }
  pendingChallenger = null;
}

function _evaluate(player, now) {
  if (objective && !_isObjectiveStillValid(now)) {
    _dropObjective('invalidated/completed', true);
  }

  if (objective && now - lastEvalAt < NAV_EVAL_MS) return;
  if (!objective && now < _evalBackoffUntil) return;
  lastEvalAt = now;

  const cands = _buildCandidates(player, now, true);
  cands.sort((a, b) => b.score - a.score);

  if (objective) {
    _evaluateIncumbentChallenge(cands, player, now);
    return;
  }

  _vetoCells.clear();
  const tryCommitAll = () => {
    let tries = 0;
    for (let i = 0; i < cands.length && tries < NAV_MAX_COMMIT_TRIES; i++) {
      tries++;
      if (_commit(cands[i], player, now)) return true;
      if (cands[i].kind === 'fog') {
        _fogBans.set(cands[i].key, now + 20000);
        _fogStickyX = NaN;
        _fogStickyY = NaN;
        _fogCache = null;
      }
    }
    return tries > 0 ? false : null;
  };

  const res = tryCommitAll();
  if (res === true) return;

  if (res === false && _vetoCells.size > 0) {
    let maxVotes = 0;
    for (const [ck, votes] of _vetoCells) {
      const a = _amnesty.get(ck);
      if (a && now < a.exemptUntil) continue;
      if (votes > maxVotes) maxVotes = votes;
    }
    if (maxVotes > 0) {
      for (const [ck, votes] of _vetoCells) {
        if (votes !== maxVotes) continue;
        const a = _amnesty.get(ck);
        if (a && now < a.exemptUntil) continue;
        model.blockedCells.delete(ck);
        const stuckBid = `stuck:${ck}`;
        if (_stuckBarrierIds.has(stuckBid)) {
          const fc = _getFogWalkCache();
          if (fc && typeof fc.releaseBarrier === 'function') fc.releaseBarrier(stuckBid);
          _stuckBarrierIds.delete(stuckBid);
        }
        if (!a) _amnesty.set(ck, { reEarns: 0, exemptUntil: 0 });
        _log(`[Nav] veto-storm amnesty lifted blocked cell ${ck}`);
      }
      _vetoCells.clear();
      if (tryCommitAll() === true) return;
    }
  }

  if (res === false && _stuckBarrierIds.size === 0 && navV2Enabled('barriers')) {
    const afc = _getFogWalkCache();
    if (afc && typeof afc.releaseOldestBarrier === 'function') {
      const rid = afc.releaseOldestBarrier(['stuck']);
      if (rid !== null) {
        _log(`[Nav] barrier amnesty released oldest registry stuck barrier ${rid}`);
        if (tryCommitAll() === true) return;
      }
    }
  }
  if (res === false && _stuckBarrierIds.size > 0) {
    const oldestBid = _stuckBarrierIds.keys().next().value;
    if (oldestBid !== undefined) {
      const fc = _getFogWalkCache();
      if (fc && typeof fc.releaseBarrier === 'function') fc.releaseBarrier(oldestBid);
      _stuckBarrierIds.delete(oldestBid);
      _log(`[Nav] barrier amnesty released oldest stuck barrier ${oldestBid}`);
      if (tryCommitAll() === true) return;
    }
  }

  _evalBackoffUntil = now + NAV_EVAL_BACKOFF_MS;
}

function _publishNavPlan(now) {
  if (!objective || !plan || !plan.legs || plan.legs.length === 0) {
    POE2Cache.navPlan = null;
    return;
  }
  try {
    const legIdx = Math.min(plan.legIdx, plan.legs.length - 1);
    const ox = Math.round(objective.x);
    const oy = Math.round(objective.y);
    const cur = POE2Cache.navPlan;
    if (cur && typeof cur === 'object') {
      cur.at = now;
      cur.kind = objective.kind;
      cur.key = objective.key;
      cur.ox = ox;
      cur.oy = oy;
      cur.tx = plan.tx;
      cur.ty = plan.ty;
      cur.via = plan.via;
      cur.intermediate = !!plan.intermediate;
      cur.legIdx = legIdx;
      cur.legs = plan.legs;
    } else {
      POE2Cache.navPlan = {
        at: now,
        kind: objective.kind,
        key: objective.key,
        ox,
        oy,
        tx: plan.tx,
        ty: plan.ty,
        via: plan.via,
        intermediate: !!plan.intermediate,
        legIdx,
        legs: plan.legs,
      };
    }
    if (now - _navPlanLogAt > 5000) {
      _navPlanLogAt = now;
      _log(`[Nav] draw-plan published: ${objective.kind} ${plan.legs.length} legs via ${plan.via}`);
    }
  } catch (_) {}
}

function _v2FollowPlan(player, now, rawApi) {
  const legs = plan.legs;
  if (_tracker.path !== legs) _tracker.setPath(legs, player.gridX, player.gridY, plan.legIdx);
  const losWalk = _makeWalkableChecker(rawApi, player.gridX, player.gridY);
  const st = _tracker.update(player.gridX, player.gridY, now, losWalk ? _navLosBound : null);
  plan.legIdx = Math.max(plan.legIdx, _tracker.cursor);
  if (plan.legIdx === legs.length - 1) {
    const end = legs[legs.length - 1];
    if (Math.hypot(end.x - player.gridX, end.y - player.gridY) < NAV_LEG_REACH_U) {
      if (!losWalk || _navLosBound(player.gridX, player.gridY, end.x, end.y)) {
        plan.legIdx = legs.length;
        return 0;
      }
    }
  }
  if (plan.legIdx >= legs.length) return 0;
  const castRecently = now - (POE2Cache.lastRotationCastAt || 0) < 2000;
  if (st.needsReplan && !castRecently && now - _v2LastReplanAt >= NAV_V2_REPLAN_THROTTLE_MS) {
    _v2LastReplanAt = now;
    if (!_buildPlan(player, now, `tracker ${st.reason}`)) {
      _dropObjective(`${st.reason} replan failed`, true);
      return -1;
    }
    return 1;
  }
  return 0;
}

function _v2PreFollow(player, now) {
  if (navV2Enabled('barriers')) {
    const bfc = _peekExistingFogWalkCache();
    if (bfc && typeof bfc.setBarrierPlayerCell === 'function') bfc.setBarrierPlayerCell(player.gridX, player.gridY);
  }
  if (navV2Enabled('stall') && _v2StallTick(player, now) < 0) return false;
  if (_v2Escape && now >= _v2Escape.until && objective && plan) {
    _v2Escape = null;
    const keepPlan = plan;
    if (!_buildPlan(player, now, 'stall escape')) plan = keepPlan;
  }
  return Boolean(objective && plan);
}

function _v2BanObjective(now, why) {
  if (!objective) return;
  if (objective.kind === 'fog') {
    _fogBans.set(objective.key, now + NAV_FOG_BAN_MS);
    _fogStickyX = NaN;
    _fogStickyY = NaN;
    _fogCache = null;
  } else if (objective.kind === 'boss') {
    _suppressBoss(now, why);
  } else {
    const banX = objective.kind === 'region' ? objective.rx : plan ? plan.tx : objective.x;
    const banY = objective.kind === 'region' ? objective.ry : plan ? plan.ty : objective.y;
    model.unroutable.add(_cellKey(banX, banY));
  }
  _dropObjective(why, true);
}

function _v2StallTick(player, now) {
  const castRecently = now - (POE2Cache.lastRotationCastAt || 0) < 2000;
  const stolen = _moveStolenAt > 0 && now - _moveStolenAt < NAV_STEAL_FACT_MS;
  const shelterHold = Boolean(POE2Cache.stormShelterZone);
  const moving = !castRecently && !stolen && !shelterHold;
  const sctx = stallCtx(POE2Cache.lastRotationCastAt, _goToInTown(), progressSince(_v2StallProgress));
  const adv = observeStaged(_stallMon, now, player.gridX, player.gridY, moving, sctx);
  if (!adv.stuck) return 0;
  _stallMon.commit(now, player.gridX, player.gridY);
  _lastStallAdvice = {
    stage: adv.stage,
    long: adv.long,
    reason: adv.reason,
    at: now,
    x: player.gridX,
    y: player.gridY,
  };
  _log(`[Nav] stall monitor: ${adv.reason} -> ${adv.stage}`);
  if (adv.stage === 'blacklist' || adv.stage === 'town_portal') {
    _v2BanObjective(now, `stall ${adv.stage}`);
    return -1;
  }
  const walk = _makeWalkableChecker(_rawPoe2(), player.gridX, player.gridY);
  const leg = plan.legs[Math.min(plan.legIdx, plan.legs.length - 1)];
  _v2EscapeFlip = !_v2EscapeFlip;
  const perp = walk
    ? pickPerpendicularWalkableCell(walk, player.gridX, player.gridY, leg.x, leg.y, _v2EscapeFlip)
    : null;
  _v2Escape = perp && perp.ok ? { x: perp.x, y: perp.y, until: now + NAV_V2_ESCAPE_DWELL_MS } : null;
  _lastStallAdvice.x = _v2Escape ? _v2Escape.x : player.gridX;
  _lastStallAdvice.y = _v2Escape ? _v2Escape.y : player.gridY;
  return 0;
}

export function navStallAdvice() {
  return _lastStallAdvice;
}

const _v2EmitPt = { x: 0, y: 0 };
function _v2EmitTarget(player) {
  const px = Math.floor(player.gridX * 4);
  const py = Math.floor(player.gridY * 4);
  if (_v2EmitPlan === plan && _v2EmitIdx === plan.legIdx && _v2EmitPX === px && _v2EmitPY === py) {
    _v2EmitPt.x = _v2EmitX;
    _v2EmitPt.y = _v2EmitY;
    return _v2EmitPt;
  }
  const leg = plan.legs[plan.legIdx];
  let ex = leg.x;
  let ey = leg.y;
  const walk = _makeWalkableChecker(_rawPoe2(), player.gridX, player.gridY);
  const hidden = walk && !bodyLineClear(walk, player.gridX, player.gridY, leg.x + 0.5, leg.y + 0.5, 0.5);
  if (hidden && _tracker.path === plan.legs && _tracker.cursor > 0) {
    ex = _tracker.prevX;
    ey = _tracker.prevY;
  } else if (walk) {
    const s = lookaheadLOS(plan.legs, plan.legIdx, player.gridX, player.gridY, _navLosBound, NAV_V2_EMIT_LOOKAHEAD_U);
    if (
      s.ok &&
      Math.hypot(s.x - player.gridX, s.y - player.gridY) >= Math.hypot(leg.x - player.gridX, leg.y - player.gridY) &&
      pointSegmentDistance(leg.x, leg.y, player.gridX, player.gridY, s.x, s.y) <= ROUTE_REACH_CELLS
    ) {
      ex = s.x;
      ey = s.y;
    }
  }
  _v2EmitPlan = plan;
  _v2EmitIdx = plan.legIdx;
  _v2EmitPX = px;
  _v2EmitPY = py;
  _v2EmitX = ex;
  _v2EmitY = ey;
  _v2EmitPt.x = ex;
  _v2EmitPt.y = ey;
  return _v2EmitPt;
}

function _emitLeg(player, now) {
  _publishNavPlan(now);
  const escaping = plan.v2 && _v2Escape && now < _v2Escape.until;
  const leg = escaping ? _v2Escape : plan.v2 ? _v2EmitTarget(player) : plan.legs[plan.legIdx];
  if (plan.loggedLeg !== plan.legIdx) {
    plan.loggedLeg = plan.legIdx;
    _log(`[Nav] leg ${plan.legIdx + 1}/${plan.legs.length} -> (${leg.x},${leg.y})`);
  }
  const od = _r(Math.hypot(plan.tx - player.gridX, plan.ty - player.gridY));
  return {
    x: leg.x,
    y: leg.y,
    ox: plan.tx,
    oy: plan.ty,
    status: `Nav ${objective.kind} -> (${plan.tx},${plan.ty}) leg ${plan.legIdx + 1}/${plan.legs.length} (${od}u)`,
  };
}

export function navDebugPlan() {
  if (!objective || !plan || !plan.legs || plan.legs.length === 0) return null;
  return {
    kind: objective.kind,
    key: objective.key,
    ox: Math.round(objective.x),
    oy: Math.round(objective.y),
    tx: plan.tx,
    ty: plan.ty,
    via: plan.via,
    intermediate: !!plan.intermediate,
    legIdx: Math.min(plan.legIdx, plan.legs.length - 1),
    legs: plan.legs,
  };
}

function _isNavPlayerReady(player) {
  if (!bus || !player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) return false;
  if (POE2Cache.inLoadingTransition) return false;
  const raw = _rawPoe2();
  if (raw && !isInGameMemorySafe(raw)) return false;
  const ai = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  if (ai && ai.isLoaded === false) return false;
  if (
    player.isAlive === false ||
    player.isDead === true ||
    (player.healthMax > 0 && (player.healthCurrent ?? 1) <= 0)
  ) {
    return false;
  }
  return true;
}

function _syncNavAreaAndEpoch(player, now) {
  const curArea = POE2Cache.getAreaChangeCount();
  if (model.area !== -1 && model.area !== curArea) {
    _resetModel(curArea, 'area change');
  } else if (model.area === -1) {
    model.area = curArea;
  }

  const cpx = Math.floor(player.gridX);
  const cpy = Math.floor(player.gridY);
  if (!Number.isFinite(_lastEpochPX) || !Number.isFinite(_lastEpochPY)) {
    _lastEpochPX = cpx;
    _lastEpochPY = cpy;
  } else if (Math.hypot(cpx - _lastEpochPX, cpy - _lastEpochPY) >= 32) {
    _lastEpochPX = cpx;
    _lastEpochPY = cpy;
    const activeFogCache = _getFogWalkCache();
    if (activeFogCache && typeof activeFogCache.bumpEpoch === 'function') {
      activeFogCache.bumpEpoch();
    }
  }

  if (_navTickAt > 0 && now - _navTickAt > 1000) {
    _moveStolenAt = now;
    _moveStolenWhy = 'frame gap';
  }
  _navTickAt = now;
  if (typeof bus.navMoveStolen === 'function') {
    try {
      const w = bus.navMoveStolen(now);
      if (w) {
        _moveStolenAt = now;
        _moveStolenWhy = w;
      }
    } catch (_) {}
  }
  return { cpx, cpy };
}

export function navCurrentWaypoint(player, nowArg) {
  if (!_isNavPlayerReady(player)) return null;
  const now = Number.isFinite(nowArg) ? nowArg : Date.now();
  _beginFrameProbeClock();

  const { cpx, cpy } = _syncNavAreaAndEpoch(player, now);

  _sweepExpiredStuckBarriers(now);
  _refreshModel(player, now);

  if (objective && !plan) {
    if (!_buildPlan(player, now, 'restored')) {
      _dropObjective('restored objective unroutable', true);
    }
  }

  _evaluate(player, now);
  if (!objective || !plan) return null;
  const _od = Math.hypot(player.gridX - objective.x, player.gridY - objective.y);
  if (!(_objStartDist >= 0)) {
    _objStartDist = _od;
    _objBestDist = _od;
  } else if (_od < _objBestDist) _objBestDist = _od;

  if (!_v2PreFollow(player, now)) return null;

  const legs = plan.legs;
  const prevLegIdx = plan.legIdx;
  const rawApi = _rawPoe2();
  if (plan.v2) {
    const fol = _v2FollowPlan(player, now, rawApi);
    if (fol < 0) return null;
    if (fol > 0) return _emitLeg(player, now);
  } else if (legs.length > 1 && plan.legIdx < legs.length) {
    const needLosLookahead =
      cpx !== _lastLosCheckPX ||
      cpy !== _lastLosCheckPY ||
      plan.legIdx !== _lastLosCheckLegIdx ||
      now - _lastLosCheckAt >= 150;
    let losFn = null;
    if (needLosLookahead) {
      const walkCheck = _makeWalkableChecker(rawApi, player.gridX, player.gridY);
      if (walkCheck) {
        losFn = _navLosBound;
      }
      _lastLosCheckPX = cpx;
      _lastLosCheckPY = cpy;
      _lastLosCheckLegIdx = plan.legIdx;
      _lastLosCheckAt = now;
    }
    const proj = projectAndTrimPath(legs, plan.legIdx, player.gridX, player.gridY, losFn, { skipTrimmedClone: true });
    if (proj && proj.index > plan.legIdx && proj.index < legs.length) {
      plan.legIdx = proj.index;
    }
  }

  while (
    !plan.v2 &&
    plan.legIdx < legs.length &&
    Math.hypot(legs[plan.legIdx].x - player.gridX, legs[plan.legIdx].y - player.gridY) < NAV_LEG_REACH_U
  ) {
    plan.legIdx++;
  }

  if (plan.legIdx > prevLegIdx && objective.stuckN > 0) {
    objective.stuckN = 0;
    plan.stuckN = 0;
  }

  if (plan.legIdx >= legs.length) {
    if (plan.intermediate) {
      if (!_buildPlan(player, now, 'intermediate reached')) {
        _dropObjective('intermediate replan failed', true);
        return null;
      }
      const imEnd = plan.legs[plan.legs.length - 1];
      if (imEnd && Math.hypot(imEnd.x - player.gridX, imEnd.y - player.gridY) < NAV_LEG_REACH_U + 5) {
        if (objective.kind === 'region') {
          model.unroutable.add(_cellKey(objective.rx, objective.ry));
        } else if (objective.content) {
          _contentPoiCooldowns.set(objective.key.slice(4), now + 15000);
        }
        _dropObjective('intermediate zero progress (end at feet)', true);
        return null;
      }
      return _emitLeg(player, now);
    }
    if (objective.kind === 'fog') {
      _fogStickyX = NaN;
      _fogStickyY = NaN;
      _fogCache = null;
      _dropObjective('fog leg walked out', true);
      return null;
    }
    if (objective.kind === 'region') {
      if (plan.anchorKey && Math.hypot(plan.tx - player.gridX, plan.ty - player.gridY) < 55) {
        model.poiDone.add(plan.anchorKey);
      }
      const doneAt = Math.max(NAV_REGION_DONE_MASS, NAV_REGION_DONE_FRAC * (objective.initialMass || 0));
      if (_regionRemainingMass() < doneAt) {
        _dropObjective('region explored', true);
        return null;
      }
      const entry = _regionEntryPoint(player);
      if (!entry || now - _lastChunkStepAt < 1000) {
        model.unroutable.add(_cellKey(objective.rx, objective.ry));
        _dropObjective('region residual at feet', true);
        return null;
      }
      _lastChunkStepAt = now;
      if (!_buildPlan(player, now, 'chunk step')) {
        model.unroutable.add(_cellKey(objective.rx, objective.ry));
        _dropObjective('chunk entry unroutable', true);
        return null;
      }
      const csEnd = plan.legs[plan.legs.length - 1];
      if (csEnd && Math.hypot(csEnd.x - player.gridX, csEnd.y - player.gridY) < NAV_LEG_REACH_U + 5) {
        model.unroutable.add(_cellKey(objective.rx, objective.ry));
        _dropObjective('region residual (end at feet)', true);
        return null;
      }
      return _emitLeg(player, now);
    } else if (objective.kind === 'poi') {
      if (objective.content) {
        const rawKey = objective.key.slice(4);
        const distToContent = Math.hypot(objective.x - player.gridX, objective.y - player.gridY);
        if (distToContent <= NAV_CONTENT_ENTER_U) {
          _contentPoiCooldowns.set(rawKey, now + 10000);
          _dropObjective('content poi handed off', false);
          return null;
        }
        if (!_buildPlan(player, now, 'content approach')) {
          _contentPoiCooldowns.set(rawKey, now + 15000);
          _dropObjective('content poi unreachable', false);
          return null;
        }
        const cpEnd = plan.legs[plan.legs.length - 1];
        if (cpEnd && Math.hypot(cpEnd.x - player.gridX, cpEnd.y - player.gridY) < NAV_LEG_REACH_U + 5) {
          _contentPoiCooldowns.set(rawKey, now + 15000);
          _dropObjective('content poi blocked (end at feet)', false);
          return null;
        }
        return _emitLeg(player, now);
      }
      model.poiDone.add(objective.key.slice(4));
      _dropObjective('poi reached', true);
      return null;
    } else if (objective.kind === 'rvisit') {
      model.poiDone.add(objective.key);
      _dropObjective('rvisit reached', true);
      return null;
    } else {
      _suppressBoss(now, 'corridor end reached');
      _dropObjective('boss corridor spent', true);
      return null;
    }
  }

  const activeLegs = plan.legs;
  let nearLeg = Infinity;
  const lookEnd = Math.min(plan.legIdx + 4, activeLegs.length);
  for (let i = plan.legIdx; i < lookEnd; i++) {
    const d = Math.hypot(activeLegs[i].x - player.gridX, activeLegs[i].y - player.gridY);
    if (d < nearLeg) nearLeg = d;
  }
  if (!plan.v2 && nearLeg > NAV_OFFROUTE_U) {
    if (!_buildPlan(player, now, 'off-route')) {
      _dropObjective('off-route replan failed', true);
      return null;
    }
  }

  return _emitLeg(player, now);
}

function _stuckCarveMeta(player, now) {
  return {
    owner: 'stuck',
    reason: 'nav leg stuck',
    ttlMs: STUCK_BARRIER_TTL_MS,
    now,
    playerX: player.gridX,
    playerY: player.gridY,
  };
}

function _carveStuckBarrier(fc, rawPoe, player, leg, now) {
  if (!fc || typeof fc.carveBarrier !== 'function' || !rawPoe || typeof rawPoe.isWalkable !== 'function') return;
  const dx = leg.x - player.gridX;
  const dy = leg.y - player.gridY;
  const dist = Math.hypot(dx, dy);
  if (dist < 4) return;
  const step = Math.min(24, dist * 0.5);
  const sx = Math.floor(player.gridX + (dx / dist) * step);
  const sy = Math.floor(player.gridY + (dy / dist) * step);
  const ck = _cellKey((player.gridX + leg.x) * 0.5, (player.gridY + leg.y) * 0.5);
  const bid = `stuck:${ck}`;
  const px = Math.floor(player.gridX);
  const py = Math.floor(player.gridY);
  const underlying = (cx, cy) => fc.isUnderlyingWalkable(cx, cy, px, py, (gx, gy) => rawPoe.isWalkable(gx, gy));
  const sealed = passageSeal(underlying, sx, sy, 2, 32);
  if (sealed && sealed.sealed && sealed.cells.length > 0) {
    const safeCells = sealed.cells.filter((c) => Math.max(Math.abs(c.x - px), Math.abs(c.y - py)) > 2);
    if (safeCells.length > 0) {
      fc.carveBarrier(bid, sx, sy, 4, safeCells, _stuckCarveMeta(player, now));
      _stuckBarrierIds.set(bid, now + STUCK_BARRIER_TTL_MS);
    }
    return;
  }
  const discCells = [];
  for (let dyCell = -4; dyCell <= 4; dyCell++) {
    for (let dxCell = -4; dxCell <= 4; dxCell++) {
      if (dxCell * dxCell + dyCell * dyCell > 16) continue;
      const cx = sx + dxCell;
      const cy = sy + dyCell;
      if (Math.max(Math.abs(cx - px), Math.abs(cy - py)) <= 2) continue;
      discCells.push({ x: cx, y: cy });
    }
  }
  if (discCells.length > 0) {
    fc.carveBarrier(bid, sx, sy, 4, discCells, _stuckCarveMeta(player, now));
    _stuckBarrierIds.set(bid, now + STUCK_BARRIER_TTL_MS);
  }
}

const NAV_COMBAT_STALL_REPLANS = 6;
const NAV_COMBAT_STALL_MS = 10000;
const NAV_COMBAT_KITE_CELLS = 4;

function _combatStallExceeded(player, now) {
  if (!objective) return false;
  const a = objective._combatAnchor;
  if (!a || Math.hypot(player.gridX - a.x, player.gridY - a.y) >= NAV_COMBAT_KITE_CELLS) {
    objective._combatAnchor = { x: player.gridX, y: player.gridY, at: now, n: 1 };
    return false;
  }
  a.n++;
  if (a.n >= NAV_COMBAT_STALL_REPLANS && now - a.at >= NAV_COMBAT_STALL_MS) {
    objective._combatAnchor = null;
    _log(`[Nav] combat stall: ${a.n} replans, <${NAV_COMBAT_KITE_CELLS} cells moved in ${now - a.at}ms -> escalate`);
    return true;
  }
  return false;
}

export function navOnRouteFail(player, nowArg) {
  if (POE2Cache.inLoadingTransition) return;
  if (!objective || !player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) return;
  const now = Number.isFinite(nowArg) ? nowArg : Date.now();
  objective.routeFailN = (objective.routeFailN || 0) + 1;
  if (objective.routeFailN < 3 && _buildPlan(player, now, 'route fail')) return;
  if (objective.kind === 'fog') {
    _fogBans.set(objective.key, now + NAV_FOG_BAN_MS);
    _fogStickyX = NaN;
    _fogStickyY = NaN;
    _fogCache = null;
  } else if (objective.kind === 'boss') {
    _suppressBoss(now, 'route fail');
  } else if (objective.routeFailN >= 3) {
    const banX = objective.kind === 'region' ? objective.rx : plan ? plan.tx : objective.x;
    const banY = objective.kind === 'region' ? objective.ry : plan ? plan.ty : objective.y;
    model.unroutable.add(_cellKey(banX, banY));
  }
  _dropObjective('route fail', true);
}

export function navOnLegStuck(player, nowArg) {
  if (POE2Cache.inLoadingTransition) return;
  const rawPoe = _rawPoe2();
  if (rawPoe && !isInGameMemorySafe(rawPoe)) return;
  const ai = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  if (ai && ai.isLoaded === false) return;
  if (!objective || !plan || !player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) return;
  const now = Number.isFinite(nowArg) ? nowArg : Date.now();
  if (navV2Enabled('stall')) _stallMon.restartWindows(now, player.gridX, player.gridY);
  if (now - plan.builtAt < 2500) return;

  const leg = plan.legs[Math.min(plan.legIdx, plan.legs.length - 1)];
  const castRecently = now - (POE2Cache.lastRotationCastAt || 0) < 2000;
  const stolen = _moveStolenAt > 0 && now - _moveStolenAt < NAV_STEAL_FACT_MS;
  const fighting = castRecently && !_combatStallExceeded(player, now);

  if (!fighting && !stolen) {
    _recordBlocked(player.gridX, player.gridY, leg.x, leg.y, 'leg stuck');
    _carveStuckBarrier(_getFogWalkCache(), rawPoe, player, leg, now);
  } else if (fighting) {
    _log('[Nav] leg stuck during combat -> replan only');
  } else {
    _log(`[Nav] leg stuck during stolen movement (${_moveStolenWhy}) -> replan only`);
  }

  if (!fighting && !stolen) {
    objective.stuckN = (objective.stuckN || 0) + 1;
    plan.stuckN = objective.stuckN;
    if (objective.stuckN >= 3) {
      if (objective.kind === 'fog') {
        _fogBans.set(objective.key, now + NAV_FOG_BAN_MS);
        _fogStickyX = NaN;
        _fogStickyY = NaN;
        _fogCache = null;
        _dropObjective('fog expanse banned', true);
        return;
      }
      if (objective.kind === 'boss') {
        _suppressBoss(now, '3x stuck');
      } else {
        const banX = objective.kind === 'region' ? objective.rx : plan.tx;
        const banY = objective.kind === 'region' ? objective.ry : plan.ty;
        model.unroutable.add(_cellKey(banX, banY));
      }
      _dropObjective('3x leg stuck', true);
      return;
    }
  }

  if (!_buildPlan(player, now, 'leg stuck')) {
    _dropObjective('replan after stuck failed', true);
  }
}

const _goToInvalid = {
  status: 'invalid',
  x: 0,
  y: 0,
  wpX: 0,
  wpY: 0,
  cursor: 0,
  reason: 'not-ready',
  stage: '',
  long: false,
};

function _onGoToBarrierRect(x0, y0, x1, y1) {
  if (_goToClr) _goToClr.invalidateRect(x0, y0, x1, y1);
  if (_goToNav) _goToNav.clearSticky();
}

const _goToPlayerPt = { x: 0, y: 0 };
const _goToDeps = {
  walkFn: null,
  losFn: null,
  width: 0,
  height: 0,
  clearance: null,
  blockers: null,
  obstacles: null,
  stoneFn: null,
  gridTrust: null,
  dangerWaitFn: null,
};

export function navGoTo(goal, player, nowArg, opts = null) {
  if (!player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) return _goToInvalid;
  if (POE2Cache.inLoadingTransition) return _goToInvalid;
  const now = Number.isFinite(nowArg) ? nowArg : Date.now();
  const walk = _makeWalkableChecker(_rawPoe2(), player.gridX, player.gridY);
  const fc = _navWalkFogCache;
  if (!walk || !fc) return _goToInvalid;
  if (!_goToNav) {
    _goToNav = new NavigatorV2();
    _goToDeps.losFn = _navLosBound;
    _goToDeps.gridTrust = _goToTrust;
    _goToDeps.dangerWaitFn = _goToDangerWait;
  }
  if (fc !== _goToFc) {
    _goToNav.reset();
    if (_goToFc && _goToFc.barrierRegistry) _goToFc.barrierRegistry.offChange(_onGoToBarrierRect);
    _goToFc = fc;
    if (_goToClr) _goToClr.release();
    _goToClr = null;
    if (fc.barrierRegistry) fc.barrierRegistry.onChange(_onGoToBarrierRect);
    _goToTrust.reset();
  }
  let clearance = null;
  if (navV2Enabled('clearance')) {
    if (!_goToClr) _goToClr = new ClearanceGrid(fc.width, fc.height, walk);
    clearance = _goToClr;
  }
  const o = opts || null;
  const d = _goToDeps;
  d.walkFn = walk;
  d.width = fc.width;
  d.height = fc.height;
  d.clearance = clearance;
  d.blockers = o && Array.isArray(o.blockers) ? o.blockers : null;
  d.obstacles = o && o.obstacles ? o.obstacles : null;
  d.stoneFn = o && typeof o.stoneFn === 'function' ? o.stoneFn : null;
  _goToNav.configure(d);
  d.walkFn = null;
  d.blockers = null;
  d.obstacles = null;
  d.stoneFn = null;
  d.clearance = null;
  _goToWaitPrio = o && Number.isFinite(o.prio) ? o.prio : 5;
  _goToNav.lastCombatAt = Number(POE2Cache.lastRotationCastAt) || 0;
  _goToNav.inTown = _goToInTown();
  _goToPlayerPt.x = player.gridX;
  _goToPlayerPt.y = player.gridY;
  const v = _goToNav.goTo(goal, _goToPlayerPt, now, opts);
  if (v && v.pause) noteNavLoopPause(v.pause, now);
  return v;
}

export function noteNavLoopPause(reason, now) {
  const c = POE2Cache;
  if ((Number(c.navLoopPauseUntil) || 0) > now) return false;
  c.navLoopPauseUntil = now + NAV_LOOP_PAUSE_MS;
  c.navLoopPauseReason = String(reason || '');
  try {
    pushToast('Navigation paused', 'Loop recovery storm (' + reason + ') - automation paused 60 s', 'warn', 5.0);
  } catch (_) {}
  return true;
}

registerDeadlineShift('navigator', (gap) => {
  const c = POE2Cache;
  if (Number(c.navLoopPauseUntil) > 0) c.navLoopPauseUntil = shiftTime(Number(c.navLoopPauseUntil), gap);
  model.bossSuppressUntil = shiftTime(model.bossSuppressUntil, gap);
  _evalBackoffUntil = shiftTime(_evalBackoffUntil, gap);
  if (_goToNav) _goToNav.shiftClock(gap);
  _stallMon.reset();
  _shiftMapValues(_fogBans, gap);
  _shiftMapValues(_challengerBans, gap);
  _shiftMapValues(_contentPoiCooldowns, gap);
  _shiftMapValues(_stuckBarrierIds, gap);
  for (let i = 0; i < model.regionCooldown.length; i++) {
    const cd = model.regionCooldown[i];
    cd.until = shiftTime(cd.until, gap);
  }
  for (const rec of _amnesty.values()) rec.exemptUntil = shiftTime(rec.exemptUntil, gap);
  for (const rec of _regAmnesty.values()) {
    rec.exemptUntil = shiftTime(rec.exemptUntil, gap);
    rec.seenAt = shiftTime(rec.seenAt, gap);
  }
  _poiBan.shiftClock(gap);
  if (objective) objective.committedAt = shiftTime(objective.committedAt, gap);
  if (plan) plan.builtAt = shiftTime(plan.builtAt, gap);
  _moveStolenAt = shiftTime(_moveStolenAt, gap);
  _frontierAmnestyAt = shiftTime(_frontierAmnestyAt, gap);
  _lastChunkStepAt = shiftTime(_lastChunkStepAt, gap);
  try {
    const fc = _getFogWalkCache();
    if (fc && typeof fc.shiftBarrierClock === 'function') fc.shiftBarrierClock(gap);
  } catch (_) {}
});

function _shiftMapValues(m, gap) {
  for (const [k, v] of m) m.set(k, shiftTime(v, gap));
}

export function navGoToReset() {
  if (_goToNav) _goToNav.reset();
}

export function navSerialize() {
  const edges = [];
  for (const [k, v] of model.blockedEdges) edges.push([k, v]);
  return {
    boss: model.boss
      ? { x: model.boss.x, y: model.boss.y, conf: model.boss.conf, src: model.boss.src, tiles: model.boss.tiles || 0 }
      : null,
    blockedEdges: edges,
    blockedCells: Array.from(model.blockedCells),
    unroutable: Array.from(model.unroutable),
    poiDone: Array.from(model.poiDone),
    objective: objective
      ? {
          kind: objective.kind,
          key: objective.key,
          x: objective.x,
          y: objective.y,
          rx: objective.rx,
          ry: objective.ry,
          initialMass: objective.initialMass,
          content: !!objective.content,
          ctype: objective.ctype || '',
        }
      : null,
    head: Number.isFinite(lastHeadX) && Number.isFinite(lastHeadY) ? { x: lastHeadX, y: lastHeadY } : null,
  };
}

export function navRestore(payload) {
  if (!payload || typeof payload !== 'object') return '';
  const now = _navTickAt || Date.now();
  const curArea = POE2Cache.getAreaChangeCount();
  _resetModel(curArea, '');

  if (payload.boss && Number.isFinite(payload.boss.x) && Number.isFinite(payload.boss.y)) {
    model.boss = {
      x: payload.boss.x,
      y: payload.boss.y,
      conf: Number.isFinite(payload.boss.conf) ? payload.boss.conf : 0.7,
      src: payload.boss.src || 'restored',
      tiles: payload.boss.tiles || 0,
    };
    model.bossLogKey = `${model.boss.src}:${Math.round(model.boss.x / 50)}:${Math.round(model.boss.y / 50)}`;
  }

  const MAX_RESTORE_ENTRIES = 2048;
  if (Array.isArray(payload.blockedEdges)) {
    const lim = Math.min(payload.blockedEdges.length, MAX_RESTORE_ENTRIES);
    for (let i = 0; i < lim; i++) {
      const p = payload.blockedEdges[i];
      if (Array.isArray(p) && p.length >= 2 && typeof p[0] === 'string' && Number.isFinite(Number(p[1]))) {
        model.blockedEdges.set(p[0], Number(p[1]));
      }
    }
  }
  if (Array.isArray(payload.blockedCells)) {
    const lim = Math.min(payload.blockedCells.length, MAX_RESTORE_ENTRIES);
    for (let i = 0; i < lim; i++) {
      if (typeof payload.blockedCells[i] === 'string') model.blockedCells.add(payload.blockedCells[i]);
    }
  }
  if (Array.isArray(payload.unroutable)) {
    const lim = Math.min(payload.unroutable.length, MAX_RESTORE_ENTRIES);
    for (let i = 0; i < lim; i++) {
      if (typeof payload.unroutable[i] === 'string') model.unroutable.add(payload.unroutable[i]);
    }
  }
  if (Array.isArray(payload.poiDone)) {
    const lim = Math.min(payload.poiDone.length, MAX_RESTORE_ENTRIES);
    for (let i = 0; i < lim; i++) {
      if (typeof payload.poiDone[i] === 'string') model.poiDone.add(payload.poiDone[i]);
    }
  }
  if (payload.head && Number.isFinite(payload.head.x) && Number.isFinite(payload.head.y)) {
    lastHeadX = payload.head.x;
    lastHeadY = payload.head.y;
  }
  if (
    payload.objective &&
    Number.isFinite(payload.objective.x) &&
    Number.isFinite(payload.objective.y) &&
    typeof payload.objective.key === 'string' &&
    typeof payload.objective.kind === 'string'
  ) {
    const o = payload.objective;
    objective = {
      kind: o.kind,
      key: o.key,
      x: o.x,
      y: o.y,
      rx: Number.isFinite(o.rx) ? o.rx : o.x,
      ry: Number.isFinite(o.ry) ? o.ry : o.y,
      initialMass: Number.isFinite(o.initialMass) ? o.initialMass : 0,
      content: !!o.content,
      ctype: typeof o.ctype === 'string' ? o.ctype : '',
      score: 0,
      committedAt: now,
      stuckN: 0,
    };
    _objStartDist = NaN;
    _objBestDist = NaN;
    plan = null;
    lastEvalAt = now;
  }
  return `nav(edges=${model.blockedEdges.size}, facts=${model.unroutable.size}, obj=${objective ? objective.kind : 'none'})`;
}

if (POE2Cache && typeof POE2Cache.onAreaChange === 'function') {
  POE2Cache.onAreaChange(({ areaChangeCount }) => {
    const nextArea = Number.isFinite(areaChangeCount) ? areaChangeCount : POE2Cache.getAreaChangeCount();
    if (model.area !== -1 && model.area !== nextArea) {
      _resetModel(nextArea, 'area change');
    }
  });
}

onSessionReset(() => {
  _resetModel(-1, 'session reset');
});

export function clearNavigatorMemoryCaches() {
  _cachedMarkerPois = [];
  _cachedRadarPois = [];
  _nativePoisAt = 0;
  _radarReachCache.clear();
  _radarReachAt = 0;
  _fogCache = null;
  _fogCacheAt = 0;
  _navWalkFogCache = null;
  _navWalkRawTarget = null;
  _navWalkRawFn = null;
}
registerMemoryPressureClearer(clearNavigatorMemoryCaches);
