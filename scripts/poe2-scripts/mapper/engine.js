import { POE2Cache, poe2 } from '../poe2_cache.js';
import { isInGameMemorySafe } from '../core/offsets.js';
import {
  isValidServerEntityId,
  buildWaypointTravelPacket,
  buildCaravanStopPacket,
  buildOpenPortalPacket,
  sendPacketSafe,
} from '../core/packets.js';
import {
  planWorldRoute,
  resolveAreaHash16,
  findAreaWaypoint,
  findMatchingAreaTransition,
  findInAreaEntryTransition,
} from '../core/world_navigator.js';
import {
  FogWalkCache,
  findOctilePath,
  bresenhamLineClear,
  bodyLineClear,
  steerAroundLocalObstacles,
  collectWorldObstacles,
  createObstacleTester,
  stringPullPath,
  projectAndTrimPath,
  passageSeal,
  collectLiveQuestBlockers,
  isCellInsideQuestBlocker,
  createTerrainNibbleReader,
  PLAYER_BODY_RADIUS,
} from '../core/pathfinder.js';
import { goalArbiter, GOAL_BANDS, advanceClock } from '../core/goal_arbiter.js';
import {
  isInSekhemaTrial,
  getHonourState,
  isSekhemaVaultChest,
  isSekhemaShrineUnsafe,
  isSekhemaLever,
} from '../core/sekhema_guard.js';
import { sampleFrame } from '../core/wipe_forensics.js';
import { SessionLedger } from '../core/session_ledger.js';
import {
  registerActivity,
  canAutoResume,
  isStopAfterRunRequested,
  isStopRequested,
  markUserStopped,
  clearUserStop,
} from '../core/session/activity_runs.js';
import { registerDeadlineShift, shiftTime } from '../core/session/clock.js';
import { freeSlots, INV } from '../inventory.js';
import { runAutoDodge, autoDodgeStatus, noteBossEngaged, getActiveHazardCircles } from '../auto_dodge_core.js';
import { getLootCandidatesForMapper, getPickitCooldownMs, getNoRoomReturnTarget } from '../pickit.js';
import { getOpenableCandidatesForMapper, getOpenerCooldownMs, isOpenTargetHardBanned } from '../opener.js';
import {
  navConfigure,
  navCurrentWaypoint,
  navDebugPlan,
  navOnLegStuck,
  navOnRouteFail,
  navGoTo,
  navStallAdvice,
} from '../navigator.js';
import { navV2Enabled } from '../core/nav/flags.js';
import { createProgressCursor, progressSince, observePlayerXp } from '../core/nav/progress_feed.js';
import { FlaskRefillTrip, REFILL_CLEAR_CELLS } from '../core/session/flask_refill.js';
import { getFlaskRefillRequest, acknowledgeFlaskRefillRequest } from '../chicken.js';
import { DisplacementStuckMonitor, pickPerpendicularWalkableCell, observeStaged, stallCtx } from '../core/nav/stall.js';
import { CoverageExplorer } from '../core/explore/coverage.js';
import { FrontierSelector } from '../core/explore/frontier.js';
import { mapCompletionReceipt, mapDoneVerdict } from '../core/explore/map_done.js';
import {
  ExitRetry,
  EXIT_REACH_CELLS,
  MinimapIconVisits,
  isMinimapVisitIcon,
  ApproachStall,
  StallParkLadder,
  steerAwayFromExits,
} from '../core/nav/recovery_guards.js';
import { getTransitionDestinations } from '../ui_tree.js';
import {
  trailConfigure,
  trailRecord,
  trailHas,
  trailLineFrac,
  trailNextPatrolAng,
  trailSaveSnapshot,
  trailLoadSnapshot,
} from '../visited_trail.js';
import { destinationKey, isPointOnCommittedRoute, nativePathBlocksCoarseFallback } from '../route_policy.js';
import { MB, mbConfigure } from '../movement_broker.js';
import { MI, miConfigure, miClassToMbPrio } from '../movement_intents.js';
import { sendSmoothMoveDir, moveAngle, stopMovement } from '../movement.js';
import { executeRotationOnTarget, channelArbiterTick } from '../rotation_builder.js';
import { mapAudit } from '../map_audit.js';
import { hasSuiteModule, isSuiteModuleEnabled, onSessionReset } from '../core/unified_menu_host.js';
import {
  PLUGIN_NAME,
  S,
  STATE,
  MOV,
  getAreaDisplayName,
  log,
  setState,
  registerResetHook,
  mapStateStore,
  loadPlayerSettings,
  saveSetting,
  syncAutoDodgeFromSharedSettings,
  writeMapStateNow,
  clearMapStateFile,
  applyMapState,
  resetMapper,
} from './state.js';
import { ABYSS_SUBAREA_RX, subAreaTick, depthsEnterStep, voidEnterStep, isSubAreaEnterPending } from './subareas.js';
import {
  mapEventsTick,
  hasOutstandingObjectives,
  mapObjectiveExists,
  isMainMapObjectiveDone,
  isRequiredType,
  clearActiveMechanicsOnDeath,
} from './mechanics/map_events.js';
import { handleClearingTemple } from './mechanics/temple_planner.js';
import {
  findLiveMapBoss,
  getBossArenaCentroid,
  getExploreLandmark,
  handleFightingBoss,
  isBossArenaSealEntity,
} from './boss_fight.js';
import {
  isNonMapArea,
  isHideoutArea,
  interactWithEntity,
  findActiveMapPortal,
  tryHandleDeathReturn,
  handleMapComplete,
  mapCompleteBossDanger,
  onArriveHideout,
  hideoutTick,
} from './hideout.js';

const MAP_RESUME_MAX_AGE_MS = 30 * 60 * 1000;
const EGRESS_SEND_THROTTLE_MS = 80;
const ICON_ANCHOR_SCAN_MS = 1500;
const UNSTUCK_OFFSETS_DEG = Object.freeze([90, -90, 135, -135]);
const FOG_AREA_LRU_CAP = 3;
const INTRA_AREA_STAIRS_MIN_JUMP_U = 25;
const INTRA_AREA_RETURN_GUARD_MS = 8000;
const INTRA_AREA_RETURN_GUARD_R = 30;
const PINGPONG_WINDOW_MS = 90000;
const PINGPONG_THRESHOLD = 3;

export class AreaPingPongDetector {
  constructor() {
    this._hops = [];
  }

  recordTransition(fromAreaId, toAreaId, now = Date.now(), progressOpts = null) {
    const a = String(fromAreaId || '').trim();
    const b = String(toAreaId || '').trim();
    if (!a || !b || a === b) return { pingPong: false, shouldPauseTownSide: false, count: 0 };
    while (this._hops.length > 0 && now - this._hops[0].at > PINGPONG_WINDOW_MS) {
      this._hops.shift();
    }
    const pair = a < b ? `${a}<->${b}` : `${b}<->${a}`;
    const level =
      progressOpts && Number.isFinite(Number(progressOpts.level)) ? Math.floor(Number(progressOpts.level)) : -1;
    const questSig = progressOpts && typeof progressOpts.questSig === 'string' ? progressOpts.questSig : '';
    const last = { from: a, to: b, pair, at: now, level, questSig };
    this._hops.push(last);

    let back = null;
    let count = 0;
    for (let i = this._hops.length - 1; i >= 0; i--) {
      const h = this._hops[i];
      if (h.pair !== pair) break;
      let ref = last;
      if (h.from === last.to && h.to === last.from) {
        if (!back) back = h;
        ref = back;
      } else if (!(h.from === last.from && h.to === last.to)) {
        break;
      }
      if (ref.level >= 0 && h.level >= 0 && h.level !== ref.level) break;
      if (ref.questSig && h.questSig && h.questSig !== ref.questSig) break;
      count++;
    }
    const pingPong = count >= PINGPONG_THRESHOLD;
    const shouldPauseTownSide = pingPong && isNonMapArea(b);
    return { pingPong, shouldPauseTownSide, count };
  }

  reset() {
    this._hops.length = 0;
  }
}

const _areaPingPong = new AreaPingPongDetector();
const _fogAreaLru = new Map();
const _recentSafeCells = [];
const _intraAreaReturnGuards = [];
let _mapperInSafeArea = false;
function _noteMapperArea(inHideout, inNonMap) {
  _mapperInSafeArea = Boolean(inHideout || inNonMap);
}
let _lastIntraAreaX = NaN;
let _lastIntraAreaY = NaN;
let _lastIntraAreaAc = -1;

export function recordIntraAreaTeleport(fromX, fromY, now = Date.now()) {
  if (!Number.isFinite(fromX) || !Number.isFinite(fromY)) return;
  _intraAreaReturnGuards.push({ x: fromX, y: fromY, until: now + INTRA_AREA_RETURN_GUARD_MS });
  if (_intraAreaReturnGuards.length > 8) _intraAreaReturnGuards.shift();
}

export function isIntraAreaReturnBlocked(tx, ty, now = Date.now()) {
  if (!Number.isFinite(tx) || !Number.isFinite(ty)) return false;
  let write = 0;
  let blocked = false;
  for (let i = 0; i < _intraAreaReturnGuards.length; i++) {
    const g = _intraAreaReturnGuards[i];
    if (g.until <= now) continue;
    _intraAreaReturnGuards[write++] = g;
    if (Math.hypot(tx - g.x, ty - g.y) <= INTRA_AREA_RETURN_GUARD_R) blocked = true;
  }
  _intraAreaReturnGuards.length = write;
  return blocked;
}

function buildAreaHashLruKey(areaInfo, w, h) {
  const aid = String(areaInfo?.areaId || S.lastAreaId || '');
  if (!aid || isNonMapArea(areaInfo || aid)) return '';
  const hash = areaInfo?.areaInstance || areaInfo?.areaHash || areaInfo?.hash || '';
  if (!hash || hash === '0') return '';
  return `${aid}|${hash}|${w}x${h}`;
}

function recordSafePlayerCell(player) {
  if (!player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) return;
  const gx = Math.round(player.gridX);
  const gy = Math.round(player.gridY);
  const last = _recentSafeCells[_recentSafeCells.length - 1];
  if (last && Math.hypot(last.x - gx, last.y - gy) < 8) return;
  const hazards = getActiveHazardCircles();
  for (let i = 0; i < hazards.length; i++) {
    const hz = hazards[i];
    if (hz.sev >= 2 && Math.hypot(gx - hz.x, gy - hz.y) <= hz.r + 3) return;
  }
  _recentSafeCells.push({ x: gx, y: gy });
  if (_recentSafeCells.length > 16) _recentSafeCells.shift();
}

function trackIntraAreaJump(player, now) {
  const ac = POE2Cache.getAreaChangeCount ? POE2Cache.getAreaChangeCount() : 0;
  if (!player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) return;
  if (_lastIntraAreaAc === ac && Number.isFinite(_lastIntraAreaX) && Number.isFinite(_lastIntraAreaY)) {
    const jump = Math.hypot(player.gridX - _lastIntraAreaX, player.gridY - _lastIntraAreaY);
    if (jump >= INTRA_AREA_STAIRS_MIN_JUMP_U) {
      recordIntraAreaTeleport(_lastIntraAreaX, _lastIntraAreaY, now);
    }
  }
  _lastIntraAreaAc = ac;
  _lastIntraAreaX = player.gridX;
  _lastIntraAreaY = player.gridY;
}

let _fogCache = null;
let _fogCacheDim = '';
let _lastTickAt = 0;
let _lastPathTrimAt = 0;
let _lastPersistAt = 0;
let _lastUtilityValidateAt = 0;
let _lastUtilityPruneAt = 0;
let _lastEgressSendAt = 0;
let _lastIconAnchorScanAt = 0;
let _cachedIconAnchors = [];
const _mmVisits = new MinimapIconVisits();
const _mmScratch = [];
let _activeTargetDestKey = '';
let _bagFullCacheAt = 0;
let _bagFullCacheVal = false;
let _worldWpOpenedAt = 0;
let _worldWpOpenedId = 0;
let _worldTravelSendAt = 0;
let _worldWpWarpStartedAt = 0;
let _worldWpWarpTarget = '';
let _worldTransInteractAt = 0;
let _worldPortalCastAt = 0;
const _usedInAreaTransitions = new Set();
const _visitedCrossTransitions = new Set();
const _crossTransitionAttempts = new Map();
const _activatedWaypoints = new Set();
const _failedWaypointWarps = new Set();
const WP_WARP_FAIL_LIMIT = 2;
const WP_WARP_FAIL_TTL_MS = 10 * 60 * 1000;
const _waypointWarpFailures = new Map();
const _discoveredAreaHashes = Object.create(null);
const WORLD_INTERACT_REACH = 18;
const WORLD_CLOSE_REACH = 10;
const WORLD_EXIT_REACH = EXIT_REACH_CELLS;
const _worldExitRetry = new ExitRetry();

let _stuckAnchorX = NaN;
let _stuckAnchorY = NaN;
let _stuckLastStepAt = 0;
let _stuckDestKey = '';
let _stuckNudgeIdx = 0;
let _unstuckDwellUntil = 0;
let _unstuckStartX = NaN;
let _unstuckStartY = NaN;
let _unstuckDirX = 0;
let _unstuckDirY = 0;
let _deadCleanupLatched = false;
const _stuckClock = { elapsedMs: 0, pausedMs: 0 };

const _mapperStallMon = new DisplacementStuckMonitor();
const _mapStallProgress = createProgressCursor();
const _mapGoToProgress = createProgressCursor();
const _exploreGoal = { x: 0, y: 0 };
const _exploreGoToOpts = { moving: true, stoneFn: _covStoneFn, progress: false };

function isTownLike(areaInfo) {
  return Boolean(areaInfo && (areaInfo.isTown === true || areaInfo.isHideout === true));
}
let _mapperStopCause = '';
let _mapperStallFlip = false;

const COVERAGE_PRUNE_MS = 2000;
let _cov = null;
let _covKey = '';
let _frontier = null;
let _covPrunedAt = 0;
let _covRestricted = false;
const COVERAGE_FLOOD_BUDGET = 40000;

function resetStuckWatchdog() {
  _stuckAnchorX = NaN;
  _stuckAnchorY = NaN;
  _stuckLastStepAt = 0;
  _stuckDestKey = '';
  _stuckNudgeIdx = 0;
  _unstuckDwellUntil = 0;
  _unstuckStartX = NaN;
  _unstuckStartY = NaN;
  _unstuckDirX = 0;
  _unstuckDirY = 0;
  _deadCleanupLatched = false;
  _stuckClock.elapsedMs = 0;
  _stuckClock.pausedMs = 0;
  _mapperStallMon.reset();
}

registerResetHook(() => {
  if (_fogCache && POE2Cache.sharedFogWalkCache === _fogCache) {
    POE2Cache.sharedFogWalkCache = null;
  }
  _fogCache = null;
  _fogCacheDim = '';
  S.fogCache = null;
  _lastUtilityValidateAt = 0;
  _lastUtilityPruneAt = 0;
  _lastPersistAt = 0;
  _lastEgressSendAt = 0;
  _lastIconAnchorScanAt = 0;
  _cachedIconAnchors = [];
  _mmVisits.clear();
  _activeTargetDestKey = '';
  _bagFullCacheAt = 0;
  _bagFullCacheVal = false;
  _worldWpOpenedAt = 0;
  _worldWpOpenedId = 0;
  _worldTravelSendAt = 0;
  _worldWpWarpStartedAt = 0;
  _worldWpWarpTarget = '';
  _worldTransInteractAt = 0;
  _worldPortalCastAt = 0;
  _usedInAreaTransitions.clear();
  _visitedCrossTransitions.clear();
  _crossTransitionAttempts.clear();
  _worldExitRetry.reset();
  resetDynamicBarriersState();
  resetStuckWatchdog();
});

let _lastUtilityScanAt = 0;
let _lastUtilityScanArea = '';
let _lastAlvaScanAt = 0;
let _lastAlvaScanArea = '';
let _lastIdleBossScanAt = 0;
let _lastIdleBossScanArea = '';

onSessionReset(() => {
  _fogAreaLru.clear();
  resetDynamicBarriersState();
  _areaPingPong.reset?.();
  _recentSafeCells.length = 0;
  _intraAreaReturnGuards.length = 0;
  _lastIntraAreaX = NaN;
  _lastIntraAreaY = NaN;
  _lastIntraAreaAc = -1;
  _lastUtilityScanAt = 0;
  _lastUtilityScanArea = '';
  _lastAlvaScanAt = 0;
  _lastAlvaScanArea = '';
  _lastIdleBossScanAt = 0;
  _lastIdleBossScanArea = '';
  _lastIconAnchorScanAt = 0;
  _cachedIconAnchors = [];
  _mmVisits.clear();
  _lastPathTrimAt = 0;
  _lastEgressSendAt = 0;
  _bagFullCacheAt = 0;
  _bagFullCacheVal = false;
  _worldWpOpenedAt = 0;
  _worldWpOpenedId = 0;
  _worldTravelSendAt = 0;
  _worldWpWarpStartedAt = 0;
  _worldWpWarpTarget = '';
  _worldTransInteractAt = 0;
  _worldPortalCastAt = 0;
  _usedInAreaTransitions.clear();
  _visitedCrossTransitions.clear();
  _crossTransitionAttempts.clear();
  _worldExitRetry.reset();
  _activatedWaypoints.clear();
  _failedWaypointWarps.clear();
  _waypointWarpFailures.clear();
  for (const k of Object.keys(_discoveredAreaHashes)) delete _discoveredAreaHashes[k];
});

function getCachedTerrain() {
  try {
    if (typeof POE2Cache?.getTerrainInfo === 'function') {
      return POE2Cache.getTerrainInfo();
    }
    if (typeof poe2?.getTerrainInfo === 'function') {
      return poe2.getTerrainInfo();
    }
  } catch (_) {
    return null;
  }
  return null;
}

function getLivePlayer() {
  try {
    return POE2Cache.getPlayer ? POE2Cache.getPlayer() : poe2.getLocalPlayer?.();
  } catch (_) {
    return null;
  }
}

function getLiveAreaInfo() {
  try {
    return POE2Cache.getArea
      ? POE2Cache.getArea()
      : typeof poe2?.getAreaInfo === 'function'
        ? poe2.getAreaInfo()
        : null;
  } catch (_) {
    return null;
  }
}

function isExternallyMovementLockedFor(owner, prio, now) {
  if (prio <= 1 || !POE2Cache) return false;
  if (typeof POE2Cache.getMovementLock === 'function') {
    const lock = POE2Cache.getMovementLock();
    if (lock && now < lock.until && lock.source && lock.source !== owner) {
      const lockPrio = Number(lock.priority);
      if (Number.isFinite(lockPrio) && lockPrio > 0 && lockPrio < 50 && prio <= 2) {
        return false;
      }
      return true;
    }
    return false;
  }
  return Boolean(typeof POE2Cache.isMovementLocked === 'function' && POE2Cache.isMovementLocked(owner));
}

function _detectStolenMovementReason(now) {
  if (now < (S.dodgeMoveSuppressUntil || 0)) return 'dodge';
  if (POE2Cache && typeof POE2Cache.getMovementLock === 'function') {
    const lock = POE2Cache.getMovementLock();
    if (lock && now < lock.until && lock.source) return `lock:${lock.source}`;
  } else if (POE2Cache && typeof POE2Cache.isMovementLocked === 'function' && POE2Cache.isMovementLocked()) {
    return `lock:${POE2Cache._movementLockSource || 'external'}`;
  }
  const mbOwner = MB.getOwner(now);
  if (mbOwner && mbOwner !== 'nav' && mbOwner !== 'boss-walk' && mbOwner !== 'none') {
    return `mb:${mbOwner}`;
  }
  return '';
}

function _classifyMinimapIconAnchor(ic) {
  const path = String(ic.path || ic.name || '');
  if (/Ritual/i.test(path)) return { ctype: 'ritual', kind: 'content' };
  if (/Breach|Brequel/i.test(path)) return { ctype: 'breach', kind: 'content' };
  if (/Abyss/i.test(path)) return { ctype: 'abyss', kind: 'content' };
  if (/Expedition|Verisium/i.test(path)) return { ctype: 'verisium', kind: 'content' };
  if (/Delirium|AfflictionMirror/i.test(path)) return { ctype: 'delirium', kind: 'content' };
  if (/Incursion|VaalBeacon/i.test(path)) return { ctype: 'incursion', kind: 'content' };
  if (/RuneStation|Runeshape|StoneCircle/i.test(path)) return { ctype: 'runeshape', kind: 'content' };
  if (/Azmeri|Wisp/i.test(path)) return { ctype: 'azmeri', kind: 'content' };
  return null;
}

function _getThrottledIconAnchors(now) {
  if (POE2Cache.inLoadingTransition || (poe2 && !isInGameMemorySafe(poe2))) {
    _cachedIconAnchors = [];
    return _cachedIconAnchors;
  }
  if (_lastIconAnchorScanAt && now - _lastIconAnchorScanAt < ICON_ANCHOR_SCAN_MS) {
    return _cachedIconAnchors;
  }
  _lastIconAnchorScanAt = now;
  const out = [];
  const player = getLivePlayer();
  _mmScratch.length = 0;
  try {
    const icons = typeof poe2?.getMinimapIcons === 'function' ? poe2.getMinimapIcons() || [] : [];
    for (let i = 0; i < icons.length; i++) {
      const ic = icons[i];
      if (!ic || ic.hidden || !Number.isFinite(ic.gridX) || !Number.isFinite(ic.gridY)) continue;
      const pStr = String(ic.path || ic.name || '');
      if (/Boss/i.test(pStr) && !S.bossDead && !Number.isFinite(S.bossCkptX)) {
        S.bossCkptX = Math.round(ic.gridX);
        S.bossCkptY = Math.round(ic.gridY);
      }
      if (isMinimapVisitIcon(pStr) && _mmScratch.length < 16) {
        _mmScratch.push({ x: Math.round(ic.gridX), y: Math.round(ic.gridY) });
      }
      const cls = _classifyMinimapIconAnchor(ic);
      if (cls) {
        out.push({ x: Math.round(ic.gridX), y: Math.round(ic.gridY), ctype: cls.ctype, kind: cls.kind });
      }
    }
  } catch (_) {}
  if (player && Number.isFinite(player.gridX) && Number.isFinite(player.gridY) && _mmScratch.length > 0) {
    for (let i = 0; i < _mmScratch.length; i++) _mmVisits.noteProgress(_mmScratch[i], player.gridX, player.gridY, now);
    const ic = _mmVisits.pick(player.gridX, player.gridY, _mmScratch, now);
    if (ic) out.push({ x: ic.x, y: ic.y, ctype: 'minimap_rare', kind: 'landmark' });
  }
  if (player && Number.isFinite(player.gridX) && Number.isFinite(player.gridY)) {
    const lm = getExploreLandmark(player);
    if (lm && Number.isFinite(lm.gx) && Number.isFinite(lm.gy)) {
      out.push({ x: lm.gx, y: lm.gy, ctype: 'landmark', kind: 'landmark' });
    }
  }
  _cachedIconAnchors = out;
  return out;
}

function execStartWalkingTo(x, y, name, pathType, owner) {
  const player = getLivePlayer();
  const areaInfo = getLiveAreaInfo();
  if (!player) return false;
  const ok = computeRouteTo(player, areaInfo, x, y, owner);
  if (ok) {
    S.targetName = name || '';
    S.targetPathType = pathType || '';
    S.currentPathOwner = owner || null;
  }
  return ok;
}

function execStepPathWalker() {
  const player = getLivePlayer();
  if (!player || !Array.isArray(S.currentPath) || S.currentPath.length === 0) return 'no_path';
  const now = Date.now();
  if (now < (S.dodgeMoveSuppressUntil || 0)) return 'walking';

  const activeOwner = S.currentPathOwner || MB.getOwner(now);
  const activePrio = Number.isFinite(MB.cur?.prio) ? MB.cur.prio : 5;
  if (isExternallyMovementLockedFor(activeOwner, activePrio, now)) {
    return 'walking';
  }

  const areaInfo = getLiveAreaInfo();
  const idx = Math.min(S.pathIndex, S.currentPath.length - 1);
  const wp = S.currentPath[idx];
  if (!wp || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) return 'arrived';
  const wx = Number.isFinite(wp.x) ? wp.x : wp[0];
  const wy = Number.isFinite(wp.y) ? wp.y : wp[1];
  if (!Number.isFinite(wx) || !Number.isFinite(wy)) {
    S.pathIndex++;
    return S.pathIndex >= S.currentPath.length ? 'arrived' : 'walking';
  }
  const goalX = Number.isFinite(S.targetGridX) ? S.targetGridX : wx;
  const goalY = Number.isFinite(S.targetGridY) ? S.targetGridY : wy;
  const obsTester = getLiveWorldObstacleTester(player, areaInfo, goalX, goalY, now);
  const d = Math.hypot(wx - player.gridX, wy - player.gridY);
  const wpThresh = Number(S.settings.waypointThreshold) || 8;
  const isFinalWp = idx >= S.currentPath.length - 1;
  if (d <= wpThresh) {
    let canAdvance = isFinalWp || d <= 3.5;
    if (!canAdvance) {
      const nextWp = S.currentPath[idx + 1];
      const nwx = Number.isFinite(nextWp?.x) ? nextWp.x : nextWp?.[0];
      const nwy = Number.isFinite(nextWp?.y) ? nextWp.y : nextWp?.[1];
      canAdvance =
        !Number.isFinite(nwx) ||
        !Number.isFinite(nwy) ||
        isPathBodyClear(player.gridX, player.gridY, nwx, nwy, player, areaInfo, obsTester, 1.4);
    }
    if (canAdvance) {
      S.pathIndex++;
      if (S.pathIndex >= S.currentPath.length) return 'arrived';
    }
  }
  const stepPaceMs = Math.max(65, Math.min(110, Number(S.settings.moveIntervalMs) || 100));
  if (now - S.lastMoveTime >= stepPaceMs) {
    if (MB.gate(activeOwner, activePrio, now)) {
      S.lastMoveTime = now;
      const curIdx = Math.min(S.pathIndex, S.currentPath.length - 1);
      const curWp = S.currentPath[curIdx];
      const tx = Number.isFinite(curWp?.x) ? curWp.x : Number.isFinite(curWp?.[0]) ? curWp[0] : wx;
      const ty = Number.isFinite(curWp?.y) ? curWp.y : Number.isFinite(curWp?.[1]) ? curWp[1] : wy;
      const nextWp = curIdx + 1 < S.currentPath.length ? S.currentPath[curIdx + 1] : null;
      const biasX = Number.isFinite(nextWp?.x) ? nextWp.x : nextWp?.[0];
      const biasY = Number.isFinite(nextWp?.y) ? nextWp.y : nextWp?.[1];
      const rawDx = tx - player.gridX;
      const rawDy = ty - player.gridY;
      const walkFn = makeObstacleAwareWalkFn(player, areaInfo, obsTester);
      const steered = steerAroundLocalObstacles(walkFn, player.gridX, player.gridY, rawDx, rawDy, {
        bodyRadius: 1.4,
        probeDist: 10,
        biasX,
        biasY,
      });
      sendSmoothMoveDir(steered.dx, steered.dy);
    }
  }
  return 'walking';
}

export function ensureConfigured() {
  if (S.navConfigured) return;
  S.navConfigured = true;

  mbConfigure({ log });

  trailConfigure({
    log,
    isWalkable: (x, y) => isCellWalkable(x, y, getLivePlayer(), getLiveAreaInfo()),
    isLineClear: (x0, y0, x1, y1) => isPathLineClear(x0, y0, x1, y1, getLivePlayer(), getLiveAreaInfo()),
  });

  miConfigure({
    log,
    exec: {
      startWalkingTo: execStartWalkingTo,
      stepPathWalker: execStepPathWalker,
      stop: (force, own) => {
        const owner = own?.o || 'nav';
        const prio = own ? miClassToMbPrio(own.c) : 5;
        if (force || MB.gate(owner, prio)) {
          return stopMovement(force ? null : owner, force ? null : { onlyIfMoving: true });
        }
        return false;
      },
      moveAngle: (deg, dist, force, own) => {
        const owner = own?.o || 'nav';
        const prio = own ? miClassToMbPrio(own.c) : 5;
        if (force || MB.gate(owner, prio, undefined, { hold: false })) return moveAngle(deg, dist || 100);
        return false;
      },
      moveGrid: (dx, dy, force, own) => {
        const owner = own?.o || 'nav';
        const prio = own ? miClassToMbPrio(own.c) : 5;
        if (force || MB.gate(owner, prio, undefined, { hold: false })) {
          const p = getLivePlayer();
          const ai = getLiveAreaInfo();
          if (p && Number.isFinite(p.gridX) && Number.isFinite(p.gridY) && Math.hypot(dx, dy) > 1e-3) {
            const obsTester = getLiveWorldObstacleTester(p, ai, p.gridX + dx, p.gridY + dy, Date.now());
            const walkFn = makeObstacleAwareWalkFn(p, ai, obsTester);
            const steered = steerAroundLocalObstacles(walkFn, p.gridX, p.gridY, dx, dy, {
              probeDist: 6,
              bodyRadius: 1.5,
            });
            return sendSmoothMoveDir(steered.dx, steered.dy);
          }
          return sendSmoothMoveDir(dx, dy);
        }
        return false;
      },
      moveToward: (px, py, tx, ty, own) => {
        const owner = own?.o || 'nav';
        const prio = own ? miClassToMbPrio(own.c) : 5;
        if (MB.gate(owner, prio)) {
          const dx = tx - px;
          const dy = ty - py;
          const p = getLivePlayer();
          const ai = getLiveAreaInfo();
          if (p && Number.isFinite(px) && Number.isFinite(py) && Math.hypot(dx, dy) > 1e-3) {
            const obsTester = getLiveWorldObstacleTester(p, ai, tx, ty, Date.now());
            const walkFn = makeObstacleAwareWalkFn(p, ai, obsTester);
            const steered = steerAroundLocalObstacles(walkFn, px, py, dx, dy, {
              probeDist: 6,
              bodyRadius: 1.5,
            });
            return sendSmoothMoveDir(steered.dx, steered.dy);
          }
          return sendSmoothMoveDir(dx, dy);
        }
        return false;
      },
      clearPath: () => {
        S.currentPath = [];
        S.currentWaypointIndex = 0;
        S.currentPathOwner = null;
        S.lastRepathTime = 0;
      },
    },
  });

  navConfigure({
    log,
    trailHas,
    trailLineFrac,
    getFogWalkCache: () => ensureFogCache(getLiveAreaInfo()),
    isBossDead: () => Boolean(S.bossDead),
    mapObjectiveExists: (name) => mapObjectiveExists(name, Date.now()),
    getArenaCentroid: () => (S.bossDead ? null : getBossArenaCentroid()),
    getBossRoomMarker: () => (!S.bossDead && S.bossTgtFound ? { gx: S.bossGridX, gy: S.bossGridY } : null),
    getStoredCkpt: () =>
      !S.bossDead && Number.isFinite(S.bossCkptX) && Number.isFinite(S.bossCkptY)
        ? { x: S.bossCkptX, y: S.bossCkptY }
        : null,
    getFwdCkpt: () =>
      !S.bossDead && Number.isFinite(S.bossCkptX) && Number.isFinite(S.bossCkptY)
        ? { x: S.bossCkptX, y: S.bossCkptY }
        : null,
    getRadarBossTarget: () => (!S.bossDead && S.bossGridX && S.bossGridY ? { x: S.bossGridX, y: S.bossGridY } : null),
    getContentQueue: () => S.contentQueue,
    getIconContentAnchors: () => _getThrottledIconAnchors(Date.now()),
    isRequiredType: (ty) => isRequiredType(ty, Date.now()),
    bucketTouchesRevealed: () => true,
    fullMapPath: (sx, sy, tx, ty) => {
      const p = getLivePlayer();
      const ai = getLiveAreaInfo();
      if (!p) return null;
      const ti = getCachedTerrain();
      const w = Math.max(256, Number(ti?.width || 2048));
      const h = Math.max(256, Number(ti?.height || 2048));
      const fc = ensureFogCache(ai);
      const gx = Math.floor(tx);
      const gy = Math.floor(ty);
      const fsx = Math.floor(sx);
      const fsy = Math.floor(sy);
      const obsTester = getLiveWorldObstacleTester(p, ai, gx, gy, Date.now());
      const nibReader = createTerrainNibbleReader(poe2);
      const arr = findOctilePath(
        {
          isWalkable: (cx, cy) => fc.isWalkable(cx, cy, fsx, fsy, _engineRawWalkProbe),
          ...(nibReader ? { getClearance: (cx, cy) => nibReader.getNibble(cx, cy) } : {}),
          width: w,
          height: h,
        },
        fsx,
        fsy,
        gx,
        gy,
        {
          maxExpanded: 4 * 4000,
          allowPartial: true,
          nearWallPenalty: 2.0,
          nearWallRadius: 2,
          bodyRadius: PLAYER_BODY_RADIUS,
          minNibble: nibReader ? 2 : 1,
          worldObstacles: obsTester,
        }
      );
      if (!Array.isArray(arr) || arr.length === 0) return null;
      const last = arr[arr.length - 1];
      const partial = Math.hypot(last.x - gx, last.y - gy) > 12;
      return { path: arr, partial };
    },
    navMoveStolen: (now) => _detectStolenMovementReason(now),
  });
}

function _engineRawWalkProbe(qx, qy) {
  if (POE2Cache.inLoadingTransition || (poe2 && !isInGameMemorySafe(poe2))) return false;
  if (!poe2 || typeof poe2.isWalkable !== 'function') return true;
  try {
    return Boolean(poe2.isWalkable(qx, qy));
  } catch (_) {
    return false;
  }
}

function ensureFogCache(_areaInfo) {
  const ac = POE2Cache.getAreaChangeCount ? POE2Cache.getAreaChangeCount() : 0;
  const ti = getCachedTerrain();
  const w = Math.max(256, Number(ti?.width || 2048));
  const h = Math.max(256, Number(ti?.height || 2048));
  const key = `${ac}:${w}x${h}`;

  if (
    S.fogCache &&
    S.fogCache !== _fogCache &&
    S.fogCache.width >= w &&
    S.fogCache.height >= h &&
    S.fogCache._areaChangeCount === ac
  ) {
    _fogCache = S.fogCache;
    _fogCacheDim = key;
    POE2Cache.sharedFogWalkCache = _fogCache;
    return _fogCache;
  }

  if (!_fogCache || _fogCacheDim !== key) {
    const lruKey = buildAreaHashLruKey(_areaInfo, w, h);
    if (lruKey && _fogAreaLru.has(lruKey)) {
      const cached = _fogAreaLru.get(lruKey);
      _fogAreaLru.delete(lruKey);
      _fogAreaLru.set(lruKey, cached);
      _fogCache = cached;
      _fogCache._areaChangeCount = ac;
      _fogCacheDim = key;
      S.fogCache = _fogCache;
      POE2Cache.sharedFogWalkCache = _fogCache;
      return _fogCache;
    }
    _fogCache = new FogWalkCache(w, h);
    _fogCache._areaChangeCount = ac;
    _fogCacheDim = key;
    S.fogCache = _fogCache;
    POE2Cache.sharedFogWalkCache = _fogCache;
    if (lruKey) {
      _fogAreaLru.set(lruKey, _fogCache);
      while (_fogAreaLru.size > FOG_AREA_LRU_CAP) {
        const oldest = _fogAreaLru.keys().next().value;
        if (oldest !== undefined) _fogAreaLru.delete(oldest);
      }
    }
  }
  return _fogCache;
}

export function isCellWalkable(x, y, player, areaInfo) {
  const fx = Math.floor(x);
  const fy = Math.floor(y);
  if (!Number.isFinite(fx) || !Number.isFinite(fy)) return false;
  const fc = ensureFogCache(areaInfo);
  const px = player ? Math.floor(player.gridX) : fx;
  const py = player ? Math.floor(player.gridY) : fy;
  return fc.isWalkable(fx, fy, px, py, _engineRawWalkProbe);
}

export function isPathLineClear(x0, y0, x1, y1, player, areaInfo) {
  const fc = ensureFogCache(areaInfo);
  const px = player ? Math.floor(player.gridX) : Math.floor(x0);
  const py = player ? Math.floor(player.gridY) : Math.floor(y0);
  return bresenhamLineClear(
    (cx, cy) => fc.isWalkable(cx, cy, px, py, _engineRawWalkProbe),
    Math.floor(x0),
    Math.floor(y0),
    Math.floor(x1),
    Math.floor(y1)
  );
}

const LOCKED_DOOR_PATH_RX = /door|gate|blockage|barrier|grate/i;
const DYNAMIC_BARRIER_SYNC_MS = 300;
const BARRIER_UNCARVE_RADIUS_U = 120;
let _lastBarrierSyncAt = 0;
const _carvedBarriersMeta = new Map();
let _cachedWorldObsTester = null;
let _cachedWorldObsAt = 0;
let _cachedWorldObsKey = '';

function resetDynamicBarriersState() {
  _lastBarrierSyncAt = 0;
  _carvedBarriersMeta.clear();
  _cachedWorldObsTester = null;
  _cachedWorldObsAt = 0;
  _cachedWorldObsKey = '';
}

function makeBarrierEntityKey(e) {
  if (Number(e.id) > 0) return String(Math.floor(Number(e.id)));
  if (Number(e.address) > 0) return `a:${Math.floor(Number(e.address))}`;
  return `p:${Math.round(Number(e.gridX) || 0)},${Math.round(Number(e.gridY) || 0)}`;
}

function isLockedObstacleDoorEntity(e) {
  if (!e || e.isLocalPlayer) return false;
  if (e.chestIsOpened === true || e.isOpened === true || e.isOpen === true || e.hiddenFromPlayer === true) {
    return false;
  }
  if (e.isBlocked === false) return false;
  const hay = `${e.baseEntityPath || ''} ${e.path || ''} ${e.name || ''} ${e.renderName || ''}`;
  if (!LOCKED_DOOR_PATH_RX.test(hay)) return false;
  return (
    e.isBlocked === true || e.isTargetable === false || e.meetsQuestState === false || e.meetsItemRequirements === false
  );
}

export function syncDynamicPassageBarriers(player, areaInfo, now = Date.now(), force = false) {
  if (!player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) return 0;
  if (
    !force &&
    _lastBarrierSyncAt > 0 &&
    now >= _lastBarrierSyncAt &&
    now - _lastBarrierSyncAt < DYNAMIC_BARRIER_SYNC_MS
  ) {
    return _carvedBarriersMeta.size;
  }
  _lastBarrierSyncAt = now;

  const fc = ensureFogCache(areaInfo);
  if (!fc || typeof fc.carveBarrier !== 'function') return 0;
  const px = Math.floor(player.gridX);
  const py = Math.floor(player.gridY);
  const underlyingWalk = (cx, cy) => fc.isUnderlyingWalkable(cx, cy, px, py, _engineRawWalkProbe);

  const entities = POE2Cache.getEntities({ maxDistance: 220, lightweight: true, includeTileEntities: true }) || [];
  const seenBlockedIds = new Set();
  const observedOpenIds = new Set();

  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!e || e.isLocalPlayer || !Number.isFinite(e.gridX) || !Number.isFinite(e.gridY)) continue;
    const key = makeBarrierEntityKey(e);
    const sealId = `seal:${key}`;
    const doorId = `door:${key}`;
    const isExplicitlyOpen =
      e.chestIsOpened === true || e.isOpened === true || e.isOpen === true || e.isBlocked === false;

    if (isExplicitlyOpen) {
      observedOpenIds.add(sealId);
      observedOpenIds.add(doorId);
      continue;
    }

    if (!S.bossDead && isBossArenaSealEntity(e)) {
      seenBlockedIds.add(sealId);
      if (!fc.hasBarrier(sealId)) {
        const res = passageSeal(underlyingWalk, Math.floor(e.gridX), Math.floor(e.gridY), 3, 48);
        fc.carveBarrier(sealId, e.gridX, e.gridY, 8, res && res.sealed ? res.cells : null);
        _carvedBarriersMeta.set(sealId, { gx: e.gridX, gy: e.gridY, kind: 'seal', expiresAt: 0 });
      }
      continue;
    }

    if (isLockedObstacleDoorEntity(e)) {
      seenBlockedIds.add(doorId);
      if (!fc.hasBarrier(doorId)) {
        const res = passageSeal(underlyingWalk, Math.floor(e.gridX), Math.floor(e.gridY), 3, 48);
        fc.carveBarrier(doorId, e.gridX, e.gridY, 6, res && res.sealed ? res.cells : null);
        _carvedBarriersMeta.set(doorId, { gx: e.gridX, gy: e.gridY, kind: 'door', expiresAt: 0 });
      }
    }
  }

  const failedDoors = typeof POE2Cache.getActiveFailedDoors === 'function' ? POE2Cache.getActiveFailedDoors(now) : [];
  for (let i = 0; i < failedDoors.length; i++) {
    const fd = failedDoors[i];
    const fdId = `fdoor:${fd.id > 0 ? fd.id : `${Math.round(fd.gridX)},${Math.round(fd.gridY)}`}`;
    seenBlockedIds.add(fdId);
    if (!fc.hasBarrier(fdId)) {
      const res = passageSeal(underlyingWalk, Math.floor(fd.gridX), Math.floor(fd.gridY), 3, 48);
      fc.carveBarrier(fdId, fd.gridX, fd.gridY, 6, res && res.sealed ? res.cells : null);
      _carvedBarriersMeta.set(fdId, { gx: fd.gridX, gy: fd.gridY, kind: 'fdoor', expiresAt: fd.until });
    }
  }

  for (const [bid, meta] of _carvedBarriersMeta) {
    if (seenBlockedIds.has(bid)) continue;
    const dist = Math.hypot(meta.gx - player.gridX, meta.gy - player.gridY);
    const expired = meta.expiresAt > 0 && now >= meta.expiresAt;
    const shouldRelease =
      expired ||
      observedOpenIds.has(bid) ||
      (meta.kind === 'seal' && S.bossDead) ||
      (meta.kind !== 'fdoor' && meta.kind !== 'stuck' && dist <= BARRIER_UNCARVE_RADIUS_U);
    if (shouldRelease) {
      fc.releaseBarrier(bid);
      _carvedBarriersMeta.delete(bid);
      if (_cov && (observedOpenIds.has(bid) || meta.kind === 'seal')) {
        _cov.clearUnreachable();
        _covRestricted = false;
      }
    }
  }

  return _carvedBarriersMeta.size;
}

let _cachedQuestBlockers = [];
let _cachedQuestBlockersAt = 0;
let _cachedQuestBlockersArea = '';

function getLiveWorldObstacleTester(player, areaInfo, targetX, targetY, now) {
  const areaKey = String(S.lastAreaId || areaInfo?.areaId || '');
  const tgtBucket = `${areaKey}:${Math.round((Number(targetX) || 0) / 8)},${Math.round((Number(targetY) || 0) / 8)}`;
  if (
    _cachedWorldObsTester &&
    _cachedWorldObsKey === tgtBucket &&
    now >= _cachedWorldObsAt &&
    now - _cachedWorldObsAt < 300
  ) {
    return _cachedWorldObsTester;
  }
  _cachedWorldObsKey = tgtBucket;
  _cachedWorldObsAt = now;
  try {
    const ti = getCachedTerrain();
    const ents = POE2Cache.getEntities({ maxDistance: 240, lightweight: true, includeTileEntities: true }) || [];
    const obs = collectWorldObstacles(poe2, ents, {
      targetX,
      targetY,
      excludeRadius: 7,
      bodyPad: 1,
      playerX: player?.gridX,
      playerY: player?.gridY,
      maxWidth: Number(ti?.width || 2048),
      maxHeight: Number(ti?.height || 2048),
      ignoreTownNpcs: isNonMapArea(areaInfo),
      now,
    });
    _cachedWorldObsTester = createObstacleTester(obs);
  } catch (_) {
    _cachedWorldObsTester = createObstacleTester([]);
  }
  return _cachedWorldObsTester;
}

function makeObstacleAwareWalkFn(player, areaInfo, obsTester) {
  const fc = ensureFogCache(areaInfo);
  const px = player ? Math.floor(player.gridX) : 0;
  const py = player ? Math.floor(player.gridY) : 0;
  const hasHard = Boolean(obsTester && obsTester.hardCount > 0);
  const nibReader = createTerrainNibbleReader(poe2);
  return (cx, cy) => {
    if (!fc.isWalkable(cx, cy, px, py, _engineRawWalkProbe)) return false;
    if (nibReader && nibReader.getNibble(cx, cy) < 2) return false;
    if (hasHard && obsTester.isHardBlocked(cx, cy)) return false;
    return true;
  };
}

function isPathBodyClear(x0, y0, x1, y1, player, areaInfo, obsTester = null, bodyRadius = 1.5) {
  const walkFn = makeObstacleAwareWalkFn(player, areaInfo, obsTester);
  return bodyLineClear(walkFn, Math.floor(x0), Math.floor(y0), Math.floor(x1), Math.floor(y1), bodyRadius);
}

function getLiveQuestBlockers(areaKey, now) {
  if (_cachedQuestBlockersArea === areaKey && now >= _cachedQuestBlockersAt && now - _cachedQuestBlockersAt < 500) {
    return _cachedQuestBlockers;
  }
  _cachedQuestBlockersArea = areaKey;
  _cachedQuestBlockersAt = now;
  try {
    const ents = POE2Cache.getEntities({ lightweight: true, maxDistance: 240 }) || [];
    _cachedQuestBlockers = collectLiveQuestBlockers(ents);
  } catch (_) {
    _cachedQuestBlockers = [];
  }
  return _cachedQuestBlockers;
}

function pathHitsQuestBlocker(path, blockers) {
  if (!Array.isArray(path) || path.length === 0 || !Array.isArray(blockers) || blockers.length === 0) return false;
  for (let i = 0; i < path.length; i++) {
    const p = path[i];
    const x = Number.isFinite(p?.x) ? p.x : p?.[0];
    const y = Number.isFinite(p?.y) ? p.y : p?.[1];
    if (Number.isFinite(x) && Number.isFinite(y) && isCellInsideQuestBlocker(Math.round(x), Math.round(y), blockers)) {
      return true;
    }
  }
  return false;
}

function buildRouteHazardFn() {
  const activeHazards = getActiveHazardCircles();
  let severeHazardCount = 0;
  for (let i = 0; i < activeHazards.length; i++) {
    if (activeHazards[i].sev >= 2) severeHazardCount++;
  }
  if (severeHazardCount === 0) return null;
  return (cx, cy) => {
    for (let i = 0; i < activeHazards.length; i++) {
      const hz = activeHazards[i];
      if (hz.sev < 2) continue;
      const dx = cx - hz.x;
      const dy = cy - hz.y;
      const rr = hz.r + 2;
      if (dx * dx + dy * dy <= rr * rr) return true;
    }
    return false;
  };
}

function tryValidatedNativeRoute(sx, sy, gx, gy, fc, hasBarriers, questBlockers, obsTester, nibReader, isHazardCell) {
  if (isHazardCell || typeof poe2?.findPath !== 'function') return { path: null, blockedByStub: false };
  let path;
  try {
    path = poe2.findPath(sx, sy, gx, gy);
  } catch (_) {
    return { path: null, blockedByStub: false };
  }
  if (!Array.isArray(path) || path.length === 0) return { path: null, blockedByStub: false };
  if (hasBarriers && fc.pathHitsBarrier(path)) return { path: null, blockedByStub: false };
  if (questBlockers.length > 0 && pathHitsQuestBlocker(path, questBlockers)) {
    return { path: null, blockedByStub: false };
  }
  if (obsTester.hardCount > 0 && obsTester.pathHitsHard(path)) return { path: null, blockedByStub: false };
  if (nibReader && path.length > 2 && !nibReader.pathHasClearance(path, 2)) {
    return { path: null, blockedByStub: false };
  }
  const stub = nativePathBlocksCoarseFallback({
    path,
    fromX: sx,
    fromY: sy,
    targetX: gx,
    targetY: gy,
    arrivalThreshold: S.settings.arrivalThreshold || 30,
  });
  return { path: stub ? null : path, blockedByStub: stub };
}

export function computeRouteTo(player, areaInfo, tx, ty, owner = null) {
  if (
    !player ||
    !Number.isFinite(player.gridX) ||
    !Number.isFinite(player.gridY) ||
    !Number.isFinite(tx) ||
    !Number.isFinite(ty)
  ) {
    return false;
  }
  const sx = Math.floor(player.gridX);
  const sy = Math.floor(player.gridY);
  const gx = Math.floor(tx);
  const gy = Math.floor(ty);

  const now = Date.now();
  const fc = ensureFogCache(areaInfo);
  const hasBarriers = Boolean(fc && typeof fc.hasBarriers === 'function' && fc.hasBarriers());
  const obsTester = getLiveWorldObstacleTester(player, areaInfo, gx, gy, now);
  const repathMs = Math.max(500, Number(S.settings.repathIntervalMs || 3000));
  const sameOwner = !owner || S.currentPathOwner === owner;
  if (
    sameOwner &&
    S.currentPath.length > 0 &&
    S.pathIndex < S.currentPath.length &&
    Math.hypot(S.targetGridX - gx, S.targetGridY - gy) <= 10 &&
    S.lastRepathTime > 0 &&
    now - S.lastRepathTime < repathMs
  ) {
    const tail = S.currentPath.slice(S.pathIndex);
    const blockedNow =
      (hasBarriers && fc.pathHitsBarrier(tail)) || (obsTester.hardCount > 0 && obsTester.pathHitsHard(tail));
    if (!blockedNow) return true;
  }

  const isHazardCell = buildRouteHazardFn();
  const questBlockers = getLiveQuestBlockers(S.lastAreaId || '', now);
  const nibReader = createTerrainNibbleReader(poe2);
  const nativeRes = tryValidatedNativeRoute(
    sx,
    sy,
    gx,
    gy,
    fc,
    hasBarriers,
    questBlockers,
    obsTester,
    nibReader,
    isHazardCell
  );
  if (nativeRes.blockedByStub) return false;
  let path = nativeRes.path;

  const obsWalkFn = makeObstacleAwareWalkFn(player, areaInfo, obsTester);
  if (Array.isArray(path) && path.length > 2) {
    path = stringPullPath(path, obsWalkFn, 0, null, { bodyRadius: PLAYER_BODY_RADIUS });
  }

  if (!Array.isArray(path) || path.length < 2) {
    const ti = getCachedTerrain();
    const gridProxy = {
      isWalkable: (cx, cy) => fc.isWalkable(cx, cy, sx, sy, _engineRawWalkProbe),
      ...(nibReader ? { getClearance: (cx, cy) => nibReader.getNibble(cx, cy) } : {}),
      width: Math.max(256, Number(ti?.width || 2048)),
      height: Math.max(256, Number(ti?.height || 2048)),
    };
    const res = findOctilePath(gridProxy, sx, sy, gx, gy, {
      maxExpanded: 4 * 4000,
      timeBudgetMs: 4.5,
      nearWallPenalty: 2.4,
      nearWallRadius: 2,
      bodyRadius: PLAYER_BODY_RADIUS,
      minNibble: nibReader ? 2 : 1,
      worldObstacles: obsTester,
      ...(isHazardCell ? { isHazardCell } : {}),
      ...(questBlockers.length > 0 ? { questBlockers } : {}),
    });
    path = Array.isArray(res) ? res : null;
  }

  if (!Array.isArray(path) || path.length === 0) return false;

  const trimmed = projectAndTrimPath(path, 0, player.gridX, player.gridY, (x0, y0, x1, y1) =>
    isPathBodyClear(x0, y0, x1, y1, player, areaInfo, obsTester, 1.5)
  );

  S.currentPath = trimmed?.trimmedPath && trimmed.trimmedPath.length >= 2 ? trimmed.trimmedPath : path;
  S.pathIndex = trimmed?.trimmedPath && trimmed.trimmedPath.length >= 2 ? 0 : trimmed?.index || 0;
  S.targetGridX = gx;
  S.targetGridY = gy;
  if (owner) S.currentPathOwner = owner;
  S.lastRepathTime = now;
  _activeTargetDestKey = destinationKey(owner || 'nav', gx, gy);
  return true;
}

function isPointNearPortalOrHazard(x, y, avoidZones) {
  if (!Array.isArray(avoidZones) || avoidZones.length === 0) return false;
  for (let i = 0; i < avoidZones.length; i++) {
    const z = avoidZones[i];
    if (!z || !Number.isFinite(z.x) || !Number.isFinite(z.y)) continue;
    const minR = Number.isFinite(z.r) && z.r > 0 ? z.r : 12;
    if (Math.hypot(x - z.x, y - z.y) < minR) return true;
  }
  return false;
}

export function selectWalkableUnstuckNudge(
  player,
  areaInfo,
  ux,
  uy,
  startIdx = 0,
  walkableFn = null,
  avoidZones = null,
  recentSafeCells = null
) {
  const n = UNSTUCK_OFFSETS_DEG.length;
  const checkWalk = typeof walkableFn === 'function' ? walkableFn : (x, y) => isCellWalkable(x, y, player, areaInfo);
  const pgx = Number(player?.gridX) || 0;
  const pgy = Number(player?.gridY) || 0;
  const hazards = getActiveHazardCircles();
  const combinedAvoid = Array.isArray(avoidZones) ? avoidZones.slice() : [];
  for (let i = 0; i < hazards.length; i++) {
    if (hazards[i].sev >= 2) combinedAvoid.push({ x: hazards[i].x, y: hazards[i].y, r: hazards[i].r + 2 });
  }

  let fallback = null;
  for (let i = 0; i < n; i++) {
    const idx = (startIdx + i) % n;
    const deg = UNSTUCK_OFFSETS_DEG[idx];
    const rad = (deg * Math.PI) / 180;
    const cosA = Math.cos(rad);
    const sinA = Math.sin(rad);
    const dirX = cosA * ux - sinA * uy;
    const dirY = sinA * ux + cosA * uy;
    const ndx = dirX * 35;
    const ndy = dirY * 35;
    const midX = Math.round(pgx + dirX * 18);
    const midY = Math.round(pgy + dirY * 18);
    const endX = Math.round(pgx + ndx);
    const endY = Math.round(pgy + ndy);
    const cand = { ndx, ndy, deg, idx, walkable: false };
    if (!fallback && !isPointNearPortalOrHazard(endX, endY, combinedAvoid)) fallback = cand;
    if (
      checkWalk(midX, midY) &&
      checkWalk(endX, endY) &&
      !isPointNearPortalOrHazard(midX, midY, combinedAvoid) &&
      !isPointNearPortalOrHazard(endX, endY, combinedAvoid)
    ) {
      cand.walkable = true;
      return cand;
    }
  }
  const safeRing = Array.isArray(recentSafeCells) ? recentSafeCells : _recentSafeCells;
  for (let i = safeRing.length - 1; i >= 0; i--) {
    const sc = safeRing[i];
    if (!sc || Math.hypot(sc.x - pgx, sc.y - pgy) < 10) continue;
    if (checkWalk(sc.x, sc.y) && !isPointNearPortalOrHazard(sc.x, sc.y, combinedAvoid)) {
      return { ndx: sc.x - pgx, ndy: sc.y - pgy, deg: 180, idx: startIdx % n, walkable: true };
    }
  }
  return fallback || { ndx: -uy * 35, ndy: ux * 35, deg: 90, idx: 0, walkable: false };
}

function updateStallMonitorV2(player, areaInfo, owner, goalX, goalY, stepRes, now) {
  const activeOwner = owner?.o || 'nav';
  const activePrio = Number.isFinite(owner?.c) ? owner.c : 5;
  const moving =
    stepRes === 'walking' &&
    now - (POE2Cache.lastRotationCastAt || 0) >= 1200 &&
    now >= (S.dodgeMoveSuppressUntil || 0) &&
    !POE2Cache.stormShelterZone &&
    !isExternallyMovementLockedFor(activeOwner, activePrio, now);
  const na = typeof navStallAdvice === 'function' ? navStallAdvice() : null;
  if (na && Number.isFinite(na.at) && now >= na.at && now - na.at < 1500) {
    _mapperStallMon.restartWindows(now, player.gridX, player.gridY);
    return false;
  }
  const ctx = stallCtx(POE2Cache.lastRotationCastAt, isTownLike(areaInfo), progressSince(_mapStallProgress));
  const adv = observeStaged(_mapperStallMon, now, player.gridX, player.gridY, moving, ctx);
  if (!adv.stuck) return false;
  _mapperStallMon.commit(now, player.gridX, player.gridY);
  const stage = adv.stage;
  if (stage === 'town_portal' && !isTownLike(areaInfo)) mapperStallPark(now);
  const reason = adv.reason;
  S.currentPath = [];
  S.pathIndex = 0;
  S.lastRepathTime = 0;
  if (stage === 'blacklist' || stage === 'town_portal') {
    if (_frontier && _frontier.target) _frontier.noteRouteVerdict('stalled', now, player.gridX, player.gridY);
    else if (activeOwner === MOV.nav.o) noteRouteComputeFailure(player, now);
  }
  const obsTester = getLiveWorldObstacleTester(player, areaInfo, goalX, goalY, now);
  const obsWalk = makeObstacleAwareWalkFn(player, areaInfo, obsTester);
  _mapperStallFlip = !_mapperStallFlip;
  const perp = obsWalk
    ? pickPerpendicularWalkableCell(obsWalk, player.gridX, player.gridY, goalX, goalY, _mapperStallFlip)
    : null;
  if (perp && perp.ok) {
    _unstuckDwellUntil = now + 450;
    _unstuckStartX = player.gridX;
    _unstuckStartY = player.gridY;
    _unstuckDirX = perp.x - player.gridX;
    _unstuckDirY = perp.y - player.gridY;
    S.lastMoveTime = now;
    MI.gridStep(owner, _unstuckDirX, _unstuckDirY, false);
  }
  log(`[Nav] stall monitor: ${reason} -> ${stage}${perp && perp.ok ? ' (sidestep)' : ''} (no carve)`);
  return true;
}

function _coverageWalk(x, y) {
  try {
    return Boolean(poe2.isWalkable(x, y));
  } catch (_) {
    return false;
  }
}

function getMapCoverage(areaInfo) {
  if (!navV2Enabled('coverage')) return null;
  const ti = getCachedTerrain();
  const w = Number(ti?.width || 0);
  const h = Number(ti?.height || 0);
  if (!(w > 0 && h > 0)) return null;
  const inst = areaInfo?.areaInstance ?? areaInfo?.areaHash ?? '';
  const key = `${S.lastAreaId || ''}:${inst}:${w}x${h}`;
  if (key !== _covKey || !_cov) {
    if (_cov) _cov.release();
    _cov = new CoverageExplorer(w, h);
    _frontier = new FrontierSelector(_cov);
    _covKey = key;
    _covPrunedAt = 0;
    _covRestricted = false;
  }
  return _cov;
}

function tickCoverage(player, areaInfo, now) {
  if (POE2Cache.inLoadingTransition || !poe2 || typeof poe2.isWalkable !== 'function') return;
  if (!isInGameMemorySafe(poe2)) return;
  const cov = getMapCoverage(areaInfo);
  if (!cov) return;
  if (!cov.ready()) {
    cov.stepInit(_coverageWalk);
    if (!cov.ready()) return;
  }
  if (!_covRestricted) {
    if (!cov.reachFloodPending() && !cov.beginReachFlood(_coverageWalk, player.gridX, player.gridY)) {
      _covRestricted = true;
      cov.restrictToReachable(player.gridX, player.gridY);
    } else if (cov.stepReachFlood(COVERAGE_FLOOD_BUDGET) !== -1) {
      _covRestricted = true;
    }
  }
  cov.markVisitedRadius(player.gridX, player.gridY);
  if (now - _covPrunedAt >= COVERAGE_PRUNE_MS || now < _covPrunedAt) {
    _covPrunedAt = now;
    cov.pruneVisitedDeadEnds(3);
  }
}

function chooseCoverageFrontier(player, wp, now) {
  const covActive = Boolean(_cov && _frontier && _cov.ready() && navV2Enabled('coverage'));
  if (!covActive) return { frontierTgt: null, useNavWp: Boolean(wp) };
  const dbg = wp && navDebugPlan ? navDebugPlan() : null;
  const fogWp = Boolean(wp && dbg && dbg.kind === 'fog');
  const frontierTgt = !wp || fogWp ? _frontier.pick(player.gridX, player.gridY, now) : null;
  return { frontierTgt, useNavWp: Boolean(wp && !fogWp) };
}

let _mapDoneLastReason = '';
let _mapDoneHoldSince = 0;
let _mapDoneHoldArea = '';
export const MAP_DONE_HOLD_MAX_MS = 60000;
export function mapDoneHolds(frontierExhausted, now, verdictOverride = null) {
  if (!navV2Enabled('mapDone') || frontierExhausted) return false;
  const areaKey = String(S.lastAreaId || '');
  if (areaKey !== _mapDoneHoldArea) {
    _mapDoneHoldArea = areaKey;
    _mapDoneHoldSince = 0;
  }
  const v =
    verdictOverride ||
    mapDoneVerdict({
      exploredPct: getMapExploredPercent(),
      remainingMonsters: null,
    });
  if (v.reason !== _mapDoneLastReason) {
    _mapDoneLastReason = v.reason;
    log('[MapDone] ' + v.verdict + ': ' + v.reason);
  }
  if (v.verdict !== 'wait') return false;
  if (!_mapDoneHoldSince || now < _mapDoneHoldSince) _mapDoneHoldSince = now;
  if (now - _mapDoneHoldSince >= MAP_DONE_HOLD_MAX_MS) return false;
  S.statusMessage = 'Map done? waiting: ' + v.reason;
  return true;
}

function _covStoneFn(px, py, gx, gy, maxCells) {
  return _cov && _cov.ready() ? _cov.steppingStone(px, py, gx, gy, maxCells) : null;
}

export function getMapExploredPercent() {
  return _cov && _cov.ready() ? _cov.exploredPercent() : NaN;
}

const EXIT_AVOID_REFRESH_MS = 2000;
const EXIT_AVOID_MAX = 32;
const _exitAvoidPool = [];
const _exitAvoidList = [];
let _exitAvoidAt = -Infinity;
let _exitAvoidArea = '';

function exitAvoidList(now) {
  const area = String(S.lastAreaId || '');
  if (area === _exitAvoidArea && now - _exitAvoidAt < EXIT_AVOID_REFRESH_MS && now >= _exitAvoidAt) {
    return _exitAvoidList;
  }
  _exitAvoidArea = area;
  _exitAvoidAt = now;
  _exitAvoidList.length = 0;
  try {
    const list = getTransitionDestinations(poe2);
    for (let i = 0; i < list.length && _exitAvoidList.length < EXIT_AVOID_MAX; i++) {
      const t = list[i];
      if (!t || !Number.isFinite(t.gridX) || !Number.isFinite(t.gridY) || (t.gridX === 0 && t.gridY === 0)) continue;
      const n = _exitAvoidList.length;
      let e = _exitAvoidPool[n];
      if (!e) {
        e = { x: 0, y: 0, id: 0 };
        _exitAvoidPool[n] = e;
      }
      e.x = t.gridX;
      e.y = t.gridY;
      e.id = Number(t.id) || 0;
      _exitAvoidList.push(e);
    }
  } catch (_) {}
  return _exitAvoidList;
}

function driveExploreGoTo(player, tx, ty, owner, label, kind, now) {
  _exploreGoal.x = tx;
  _exploreGoal.y = ty;
  _exploreGoToOpts.progress = progressSince(_mapGoToProgress);
  const v = navGoTo(_exploreGoal, player, now, _exploreGoToOpts);
  if (v.status === 'move' && mapperApproachStalled(kind, tx, ty, player, now)) {
    log(`[Mapper] approach stall toward ${kind} (${Math.round(tx)},${Math.round(ty)}): dropping goal`);
    if (kind === 'frontier' && _frontier) _frontier.noteRouteVerdict('stalled', now, player.gridX, player.gridY);
    else if (kind === 'nav') noteRouteComputeFailure(player, now);
    else S._patrolLastRotateAt = 0;
    return true;
  }
  switch (v.status) {
    case 'move':
      S.lastMoveTime = now;
      if (v.waitMs > 0) {
        MI.hold(owner);
        return true;
      }
      if (kind === 'frontier' && navV2Enabled('exitAvoid')) {
        const st = steerAwayFromExits(player.gridX, player.gridY, v.x, v.y, exitAvoidList(now));
        const sx = Math.round(st.x);
        const sy = Math.round(st.y);
        if (st.adjusted && (typeof poe2.isWalkable !== 'function' || poe2.isWalkable(sx, sy))) {
          MI.walkStep(owner, sx, sy, label, '');
          return true;
        }
      }
      MI.walkStep(owner, v.x, v.y, label, '');
      return true;
    case 'arrived':
      return true;
    case 'unreachable':
      if (kind === 'frontier' && _frontier) _frontier.noteRouteVerdict('unreachable', now);
      else if (kind === 'nav') noteRouteComputeFailure(player, now);
      else S._patrolLastRotateAt = 0;
      return true;
    case 'stalled':
      if (v.pause) log(`[Mapper] loop-recovery pause advised (${v.pause}): dropping ${kind} goal`);
      if (v.stage === 'town_portal' && !v.pause) mapperStallPark(now);
      if (v.stage === 'blacklist' || v.stage === 'town_portal' || v.pause) {
        if (kind === 'frontier' && _frontier) _frontier.noteRouteVerdict('stalled', now, player.gridX, player.gridY);
        else if (kind === 'nav') noteRouteComputeFailure(player, now);
        else S._patrolLastRotateAt = 0;
      } else if (Number.isFinite(v.x) && Number.isFinite(v.y)) {
        S.lastMoveTime = now;
        MI.gridStep(owner, v.x - player.gridX, v.y - player.gridY, false);
      }
      return true;
    default:
      return false;
  }
}

function updatePhysicalStuckWatchdog(player, areaInfo, owner, goalX, goalY, stepRes, now) {
  if (navV2Enabled('stall')) return updateStallMonitorV2(player, areaInfo, owner, goalX, goalY, stepRes, now);
  const destKey = _activeTargetDestKey || destinationKey(owner?.o || 'nav', goalX, goalY);
  const dt = _stuckLastStepAt > 0 && now > _stuckLastStepAt ? Math.min(250, now - _stuckLastStepAt) : 16;
  _stuckLastStepAt = now;

  if (_stuckDestKey !== destKey || !Number.isFinite(_stuckAnchorX) || !Number.isFinite(_stuckAnchorY)) {
    _stuckDestKey = destKey;
    _stuckAnchorX = player.gridX;
    _stuckAnchorY = player.gridY;
    _stuckClock.elapsedMs = 0;
    return false;
  }

  const activeOwner = owner?.o || 'nav';
  const activePrio = Number.isFinite(owner?.c) ? owner.c : 5;
  const inCombatCast = now - (POE2Cache.lastRotationCastAt || 0) < 1200;
  const isActivelyWalking =
    stepRes === 'walking' &&
    !inCombatCast &&
    now >= (S.dodgeMoveSuppressUntil || 0) &&
    !POE2Cache.stormShelterZone &&
    !isExternallyMovementLockedFor(activeOwner, activePrio, now);

  const minMoveDist = Math.max(8, Math.min(28, Number(S.settings.stuckMoveDistance || 50) * 0.4));
  const moved = Math.hypot(player.gridX - _stuckAnchorX, player.gridY - _stuckAnchorY);
  if (moved >= minMoveDist) {
    _stuckAnchorX = player.gridX;
    _stuckAnchorY = player.gridY;
    _stuckClock.elapsedMs = 0;
    return false;
  }

  advanceClock(_stuckClock, dt, isActivelyWalking);
  const stuckTimeoutMs = Math.max(1200, Number(S.settings.stuckTimeoutMs || 3000));
  if (_stuckClock.elapsedMs < stuckTimeoutMs) {
    return false;
  }

  _stuckAnchorX = player.gridX;
  _stuckAnchorY = player.gridY;
  _stuckClock.elapsedMs = 0;
  const gdx = goalX - player.gridX;
  const gdy = goalY - player.gridY;
  const gLen = Math.hypot(gdx, gdy);
  const ux = gLen > 1e-4 ? gdx / gLen : 1;
  const uy = gLen > 1e-4 ? gdy / gLen : 0;
  const fc = ensureFogCache(areaInfo);
  if (fc && typeof fc.carveBarrier === 'function' && gLen > 6) {
    const bx = Math.round(player.gridX + ux * 5);
    const by = Math.round(player.gridY + uy * 5);
    const bid = `stuck:${Math.floor(bx / 4)},${Math.floor(by / 4)}`;
    fc.carveBarrier(bid, bx, by, 4, null, {
      owner: 'stuck',
      reason: 'mapper-physical-stall',
      playerX: player.gridX,
      playerY: player.gridY,
      ttlMs: 15000,
      now,
    });
    _carvedBarriersMeta.set(bid, { gx: bx, gy: by, kind: 'stuck', expiresAt: now + 15000 });
  }
  if (navOnLegStuck) navOnLegStuck(player, now);
  S.currentPath = [];
  S.pathIndex = 0;
  S.lastRepathTime = 0;
  const obsTester = getLiveWorldObstacleTester(player, areaInfo, goalX, goalY, now);
  const obsWalk = makeObstacleAwareWalkFn(player, areaInfo, obsTester);
  const nudge = selectWalkableUnstuckNudge(player, areaInfo, ux, uy, _stuckNudgeIdx, obsWalk);
  _stuckNudgeIdx = (nudge.idx + 1) % UNSTUCK_OFFSETS_DEG.length;
  _unstuckDwellUntil = now + 450;
  _unstuckStartX = player.gridX;
  _unstuckStartY = player.gridY;
  _unstuckDirX = nudge.ndx;
  _unstuckDirY = nudge.ndy;
  S.lastMoveTime = now;
  MI.gridStep(owner, nudge.ndx, nudge.ndy, false);
  log(
    `[Nav] Physical stall detected (${stuckTimeoutMs}ms, moved ${Math.round(moved)}u) -> carved barrier & unstuck nudge ${nudge.deg}deg${nudge.walkable ? '' : ' (fallback)'}`
  );
  return true;
}

export function stepRouteForward(player, areaInfo, owner, label, now) {
  if (!player) return 'nopath';
  if (now < (S.dodgeMoveSuppressUntil || 0)) {
    return 'walking';
  }
  if (_unstuckDwellUntil > now) {
    const escaped =
      Number.isFinite(_unstuckStartX) &&
      Number.isFinite(_unstuckStartY) &&
      Math.hypot(player.gridX - _unstuckStartX, player.gridY - _unstuckStartY) >= 12;
    if (escaped) {
      _unstuckDwellUntil = 0;
    } else {
      if (now - S.lastMoveTime >= 110) {
        S.lastMoveTime = now;
        MI.gridStep(owner, _unstuckDirX, _unstuckDirY, false);
      }
      return 'walking';
    }
  }
  if (!Array.isArray(S.currentPath) || S.currentPath.length === 0) {
    return 'nopath';
  }

  if (now - _lastPathTrimAt > 180) {
    _lastPathTrimAt = now;
    const goalX = Number.isFinite(S.targetGridX) ? S.targetGridX : player.gridX;
    const goalY = Number.isFinite(S.targetGridY) ? S.targetGridY : player.gridY;
    const obsTester = getLiveWorldObstacleTester(player, areaInfo, goalX, goalY, now);
    const trimmed = projectAndTrimPath(S.currentPath, S.pathIndex, player.gridX, player.gridY, (x0, y0, x1, y1) =>
      isPathBodyClear(x0, y0, x1, y1, player, areaInfo, obsTester, 1.5)
    );
    if (trimmed?.trimmedPath && trimmed.trimmedPath.length >= 2) {
      S.currentPath = trimmed.trimmedPath;
      S.pathIndex = 0;
    } else if (trimmed && Number.isFinite(trimmed.index)) {
      S.pathIndex = trimmed.index;
    }
  }

  if (S.pathIndex >= S.currentPath.length) {
    resetStuckWatchdog();
    return 'arrived';
  }

  const targetWp = S.currentPath[Math.min(S.pathIndex, S.currentPath.length - 1)];
  if (!targetWp) {
    resetStuckWatchdog();
    return 'arrived';
  }
  const tx = Number.isFinite(targetWp.x) ? targetWp.x : targetWp[0];
  const ty = Number.isFinite(targetWp.y) ? targetWp.y : targetWp[1];

  const goalX = Number.isFinite(S.targetGridX) ? S.targetGridX : tx;
  const goalY = Number.isFinite(S.targetGridY) ? S.targetGridY : ty;
  const stepRes = MI.walkStep(owner, goalX, goalY, label, '');
  if (stepRes === 'no_path') {
    return 'nopath';
  }
  if (stepRes === 'deferred') {
    updatePhysicalStuckWatchdog(player, areaInfo, owner, goalX, goalY, 'deferred', now);
    return 'deferred';
  }
  if (stepRes === 'arrived' || S.pathIndex >= S.currentPath.length) {
    resetStuckWatchdog();
    return 'arrived';
  }
  if (updatePhysicalStuckWatchdog(player, areaInfo, owner, goalX, goalY, 'walking', now)) {
    return 'stuck';
  }
  return 'walking';
}

export function finishUtilityState(_reason = 'done') {
  S.utilityActiveTarget = null;
  S.utilityNoPathCount = 0;
  S.utilityArrivalWaitStart = 0;
  S.utilitySessionStartTime = 0;
  MI.release('utility');
  goalArbiter.release('utility');
  if (S.currentState === STATE.WALKING_TO_UTILITY) {
    setState(
      S.utilityResumeState && S.utilityResumeState !== STATE.WALKING_TO_UTILITY
        ? S.utilityResumeState
        : STATE.FINDING_BOSS
    );
  }
}

function pruneExpiredUtilityIgnores(now) {
  if (now - _lastUtilityPruneAt < 2000) return;
  _lastUtilityPruneAt = now;
  for (const [k, until] of S.ignoredUtilityTargets) {
    if (until <= now) S.ignoredUtilityTargets.delete(k);
  }
}

function isPickitActiveForLoot() {
  if (hasSuiteModule('pickit')) {
    return isSuiteModuleEnabled('pickit');
  }
  if (typeof Plugins === 'undefined' || typeof Plugins.isEnabled !== 'function') return true;
  try {
    const registered = typeof Plugins.list === 'function' ? Plugins.list() : [];
    if (Array.isArray(registered) && registered.includes('pickit')) {
      return Boolean(Plugins.isEnabled('pickit'));
    }
  } catch (_) {}
  return true;
}

function isBagTooFullForLoot(now = Date.now()) {
  if (!S.settings.stopWhenInventoryFull) return false;
  if (_bagFullCacheAt > 0 && now - _bagFullCacheAt < 300) {
    return _bagFullCacheVal;
  }
  _bagFullCacheAt = now;
  try {
    const inv = freeSlots(INV.MAIN);
    if (!inv || inv.totalSlots <= 0) {
      _bagFullCacheVal = false;
      return false;
    }
    const minFree = Math.max(0, Number(S.settings.inventoryFullStopFreeCells ?? 2));
    _bagFullCacheVal = inv.freeSlots <= minFree;
    return _bagFullCacheVal;
  } catch (_) {
    _bagFullCacheVal = false;
    return false;
  }
}

function routeCorridorBonus(player, cx, cy, dist) {
  if (S.currentPath.length < 2 || S.pathIndex >= S.currentPath.length) return 0;
  const onRoute = isPointOnCommittedRoute({
    pointX: cx,
    pointY: cy,
    playerX: player.gridX,
    playerY: player.gridY,
    targetX: S.targetGridX,
    targetY: S.targetGridY,
    path: S.currentPath,
    startIndex: S.pathIndex,
    maxDetour: 95,
    maxPointDistance: 220,
  });
  if (onRoute) return 18;
  return dist > 110 ? -25 : 0;
}

function collectLootCandidates(player, now, out) {
  if (!S.settings.walkToLootEnabled) return;
  const pickitPaceMs = typeof getPickitCooldownMs === 'function' ? Math.min(350, getPickitCooldownMs()) : 200;
  if (S.utilityLastServicedAt && now - S.utilityLastServicedAt < pickitPaceMs) return;
  if (!isPickitActiveForLoot() || isBagTooFullForLoot()) return;

  try {
    const loot = getLootCandidatesForMapper(S.settings.lootWalkRadius || 180) || [];
    for (let i = 0; i < loot.length; i++) {
      const l = loot[i];
      if (!l) continue;
      const lx = Number.isFinite(l.x) ? l.x : l.entity?.gridX;
      const ly = Number.isFinite(l.y) ? l.y : l.entity?.gridY;
      if (!Number.isFinite(lx) || !Number.isFinite(ly)) continue;
      const key = `loot:${l.entity?.id || `${Math.round(lx)}|${Math.round(ly)}`}`;
      if ((S.ignoredUtilityTargets.get(key) || 0) > now) continue;
      const d = Math.hypot(lx - player.gridX, ly - player.gridY);
      const evBonus = Math.min(60, Math.max(0, Number(l.evPerCell || 0)) * 4);
      const corridorBonus = routeCorridorBonus(player, lx, ly, d);
      const label = String(l.itemData?.uniqueName || l.itemData?.baseName || l.meta?.name || l.name || 'Loot');
      out.push({
        kind: 'loot',
        key,
        x: lx,
        y: ly,
        d,
        priority: 100 + evBonus + corridorBonus - d * 0.2,
        entity: l.entity || null,
        label,
      });
    }
  } catch (_) {}

  try {
    const nr = typeof getNoRoomReturnTarget === 'function' ? getNoRoomReturnTarget(player, now) : null;
    if (nr) {
      const key = `noroom:${Math.round(nr.x)}|${Math.round(nr.y)}`;
      if ((S.ignoredUtilityTargets.get(key) || 0) <= now) {
        out.push({
          kind: 'loot',
          key,
          x: nr.x,
          y: nr.y,
          d: nr.d,
          priority: 60 + Math.min(40, Math.max(0, Number(nr.chaosEv) || 0)) - nr.d * 0.1,
          entity: null,
          label: `Left loot: ${nr.name || 'item'}`,
        });
      }
    }
  } catch (_) {}
}

function collectOpenableCandidates(player, inSekhema, honourState, now, out) {
  if (!S.settings.openChestsEnabled) return;
  const openerPaceMs = typeof getOpenerCooldownMs === 'function' ? Math.min(300, getOpenerCooldownMs()) : 150;
  if (S.utilityLastServicedAt && now - S.utilityLastServicedAt < openerPaceMs) return;

  try {
    const opens = getOpenableCandidatesForMapper(S.settings.openablesWalkRadius || 160) || [];
    for (let i = 0; i < opens.length; i++) {
      const o = opens[i];
      const ent = o?.entity || o;
      if (!ent || !isValidServerEntityId(ent.id)) continue;
      if (isOpenTargetHardBanned && isOpenTargetHardBanned(ent)) continue;
      if (ent.chestIsOpened === true || ent.isTargetable === false) continue;
      const ox = Number.isFinite(o.x) ? o.x : ent.gridX;
      const oy = Number.isFinite(o.y) ? o.y : ent.gridY;
      if (!Number.isFinite(ox) || !Number.isFinite(oy)) continue;

      if (inSekhema) {
        if (isSekhemaVaultChest(ent)) continue;
        if (isSekhemaShrineUnsafe(ent, honourState)) continue;
      }

      const key = `open:${ent.id}`;
      if ((S.ignoredUtilityTargets.get(key) || 0) > now) continue;
      const d = Math.hypot(ox - player.gridX, oy - player.gridY);
      const leverBonus = inSekhema && isSekhemaLever(ent) ? 45 : 0;
      const vaultBonus = Math.min(40, Math.max(0, Number(o.vaultPriority || 0)) * 12);
      const corridorBonus = routeCorridorBonus(player, ox, oy, d);
      out.push({
        kind: 'openable',
        key,
        x: ox,
        y: oy,
        d,
        priority: 80 + leverBonus + vaultBonus + corridorBonus - d * 0.25,
        entity: ent,
        label: String(ent.renderName || ent.name || 'Chest'),
      });
    }
  } catch (_) {}
}

function collectUtilityCandidate(player, areaInfo, now) {
  pruneExpiredUtilityIgnores(now);
  const inSekhema = isInSekhemaTrial(areaInfo);
  const honourState = inSekhema ? getHonourState(poe2, player) : null;

  const candidates = [];
  collectLootCandidates(player, now, candidates);
  collectOpenableCandidates(player, inSekhema, honourState, now, candidates);

  S.utilityStats.totalCandidates = candidates.length;
  S.utilityStats.lootCandidates = candidates.filter((c) => c.kind === 'loot').length;
  S.utilityStats.openableCandidates = candidates.filter((c) => c.kind === 'openable').length;
  S.utilityStats.blacklistedCount = S.ignoredUtilityTargets.size;

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.priority - a.priority);
  return candidates[0];
}

function isUtilityTargetStillLive(target) {
  if (!target) return false;
  if (target.kind === 'loot') {
    try {
      const items =
        POE2Cache.getEntities({
          type: 'Item',
          lightweight: true,
          includeBuffs: false,
          maxDistance: 240,
          includeTileEntities: true,
        }) || [];
      const targetId = target.entity?.id || 0;
      let live = null;
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (!it) continue;
        if (targetId && it.id === targetId) {
          live = it;
          break;
        }
        if (!targetId && Number.isFinite(it.gridX) && Number.isFinite(it.gridY)) {
          if (Math.hypot(it.gridX - target.x, it.gridY - target.y) <= 6) {
            live = it;
            break;
          }
        }
      }
      if (!live) {
        if (typeof target.key === 'string' && target.key.startsWith('noroom:')) {
          const pl = POE2Cache.getLocalPlayer?.();
          if (pl && Math.hypot(pl.gridX - target.x, pl.gridY - target.y) > 14) return true;
        }
        return false;
      }
      target.entity = live;
      if (Number.isFinite(live.gridX) && Number.isFinite(live.gridY)) {
        target.x = live.gridX;
        target.y = live.gridY;
      }
      return true;
    } catch (_) {
      return true;
    }
  }
  if (target.kind === 'openable') {
    if (!isValidServerEntityId(target.entity?.id)) return false;
    try {
      const ePath = `${target.entity?.entityType || ''} ${target.entity?.baseEntityPath || target.entity?.path || target.entity?.name || ''}`;
      const typedKind = /Shrine/i.test(ePath) ? 'Shrine' : /Chest|Strongbox/i.test(ePath) ? 'Chest' : null;
      let live = null;
      if (typedKind) {
        const typed =
          POE2Cache.getEntities({
            type: typedKind,
            lightweight: true,
            includeBuffs: false,
            includeTileEntities: true,
            maxDistance: 240,
          }) || [];
        live = typed.find((e) => e && e.id === target.entity.id) || null;
      }
      if (!live) {
        const ents =
          POE2Cache.getEntities({
            lightweight: true,
            includeBuffs: false,
            includeTileEntities: true,
            maxDistance: 240,
          }) || [];
        live = ents.find((e) => e && e.id === target.entity.id) || null;
      }
      if (live) {
        target._absentTicks = 0;
        if (live.chestIsOpened === true || live.isTargetable === false) return false;
        target.entity = live;
        if (Number.isFinite(live.gridX) && Number.isFinite(live.gridY)) {
          target.x = live.gridX;
          target.y = live.gridY;
        }
      } else {
        target._absentTicks = (target._absentTicks || 0) + 1;
        if (target._absentTicks >= 2) return false;
      }
    } catch (_) {}
  }
  return true;
}

function serviceArrivedUtilityTarget(target, now) {
  if (!S.utilityArrivalWaitStart && !isUtilityTargetStillLive(target)) {
    S.utilityLastServicedAt = now;
    finishUtilityState('already_serviced');
    return false;
  }
  if (!S.utilityArrivalWaitStart) {
    stopMovement('utility', { onlyIfMoving: true });
    S.utilityArrivalWaitStart = now;
  }
  MI.release('utility');
  if (MB.cur.owner === 'utility' || MB.hold.owner === 'utility') MB.release('utility');
  const openerActive = hasSuiteModule('opener') && isSuiteModuleEnabled('opener');
  const isStrongbox = Boolean(
    target.entity &&
    (target.entity.chestIsStrongbox === true ||
      target.entity.entitySubtype === 'Strongbox' ||
      /Strongbox/i.test(String(target.entity.baseEntityPath || target.entity.path || target.entity.name || '')))
  );
  const allowMapperFallbackClick = !isStrongbox && (!openerActive || now - S.utilityArrivalWaitStart >= 850);
  if (
    target.kind === 'openable' &&
    target.entity &&
    allowMapperFallbackClick &&
    now - (S.utilityLastInteractAt || 0) >= 600 &&
    !(typeof POE2Cache.isActionBusy === 'function' && POE2Cache.isActionBusy('mapper')) &&
    (typeof POE2Cache.claimInteraction !== 'function' || POE2Cache.claimInteraction('mapper', target.entity.id, 1200))
  ) {
    S.utilityLastInteractAt = now;
    interactWithEntity(target.entity);
  }
  if (now - S.utilityArrivalWaitStart > 1600) {
    S.ignoredUtilityTargets.set(target.key, now + (S.settings.utilityIgnoreMs || 15000));
    S.utilityLastServicedAt = now;
    finishUtilityState('serviced');
    return false;
  }
  S.statusMessage = `Utility: servicing ${target.label}`;
  return true;
}

function handleUtilityBand(player, areaInfo, now) {
  if (now < S.utilitySessionGiveUpUntil) return false;
  if (S.currentState === STATE.FIGHTING_BOSS || S.bossFound) return false;

  if (S.utilityActiveTarget?.kind === 'loot' && isBagTooFullForLoot()) {
    finishUtilityState('inventory_full');
    return false;
  }

  const validateInterval = S.utilityArrivalWaitStart ? 150 : 400;
  if (S.utilityActiveTarget && now - _lastUtilityValidateAt >= validateInterval) {
    _lastUtilityValidateAt = now;
    if (!isUtilityTargetStillLive(S.utilityActiveTarget)) {
      S.utilityLastServicedAt = now;
      finishUtilityState('already_serviced');
    }
  }

  let target = S.utilityActiveTarget;
  if (!target) {
    const uArea = S.lastAreaId || '';
    if (_lastUtilityScanArea !== uArea || now < _lastUtilityScanAt || now - _lastUtilityScanAt >= 200) {
      _lastUtilityScanAt = now;
      _lastUtilityScanArea = uArea;
      target = collectUtilityCandidate(player, areaInfo, now);
    }
  }
  if (!target) {
    if (S.currentState === STATE.WALKING_TO_UTILITY) finishUtilityState('no_candidate');
    return false;
  }

  if (!S.utilityActiveTarget || S.utilityActiveTarget.key !== target.key) {
    S.utilityActiveTarget = target;
    S.utilitySessionStartTime = now;
    S.utilityArrivalWaitStart = 0;
    S.utilityLastInteractAt = 0;
    S.utilityResumeState = S.currentState !== STATE.WALKING_TO_UTILITY ? S.currentState : STATE.FINDING_BOSS;
    setState(STATE.WALKING_TO_UTILITY);
  }

  if (now - S.utilitySessionStartTime > (S.settings.utilityMaxSessionMs || 15000)) {
    S.ignoredUtilityTargets.set(target.key, now + (S.settings.utilityIgnoreMs || 15000));
    finishUtilityState('timeout');
    return false;
  }

  const arriveDist = S.settings.utilityArriveDist || 20;
  const d = Math.hypot(target.x - player.gridX, target.y - player.gridY);
  if (d <= arriveDist) {
    return serviceArrivedUtilityTarget(target, now);
  }

  if (!MB.avail(MOV.utility.o, miClassToMbPrio(MOV.utility.c), now)) {
    S.statusMessage = `Utility: yielding (${target.label})`;
    return true;
  }
  if (!computeRouteTo(player, areaInfo, target.x, target.y, MOV.utility.o)) {
    S.utilityNoPathCount++;
    if (S.utilityNoPathCount >= (S.settings.utilityNoPathBlacklistThreshold || 4)) {
      S.ignoredUtilityTargets.set(target.key, now + 30000);
      finishUtilityState('nopath');
      return false;
    }
    S.statusMessage = `Utility: waiting for route to ${target.label}`;
    return true;
  }
  S.utilityNoPathCount = 0;

  const res = stepRouteForward(player, areaInfo, MOV.utility, `Util:${target.label}`, now);
  if (res === 'arrived' || res === 'nopath' || res === 'stuck') {
    if (!S.utilityArrivalWaitStart) S.utilityArrivalWaitStart = now;
    if (now - S.utilityArrivalWaitStart > 2500 || res === 'stuck') {
      S.ignoredUtilityTargets.set(target.key, now + 20000);
      finishUtilityState('unreachable');
      return false;
    }
  }
  S.statusMessage = `Utility: walking to ${target.label} (${Math.round(d)}u)`;
  return true;
}

function findAlvaTempleAccess(player, now = Date.now()) {
  if (!player || S.templeCleared || S.settings.clearIncursion === false) return null;
  const areaKey = S.lastAreaId || '';
  if (_lastAlvaScanArea === areaKey && now >= _lastAlvaScanAt && now - _lastAlvaScanAt < 500) {
    return null;
  }
  _lastAlvaScanAt = now;
  _lastAlvaScanArea = areaKey;
  try {
    const ents =
      POE2Cache.getEntities({
        nameContains: 'AlvaIncursionAccessSummon',
        lightweight: true,
        includeTileEntities: true,
        maxDistance: 160,
      }) || [];
    for (let i = 0; i < ents.length; i++) {
      const e = ents[i];
      if (!e || !isValidServerEntityId(e.id) || e.isTargetable === false) continue;
      if (!Number.isFinite(e.gridX) || !Number.isFinite(e.gridY)) continue;
      return e;
    }
  } catch (_) {
    return null;
  }
  return null;
}

function stepWaypointTravelStep(player, areaInfo, step, now) {
  const wp = findAreaWaypoint(poe2, player, 650);
  if (!wp) return false;
  const dist = Math.hypot(wp.gridX - player.gridX, wp.gridY - player.gridY);
  if (dist > WORLD_CLOSE_REACH) {
    setState(STATE.WALKING_TO_WAYPOINT);
    if (computeRouteTo(player, areaInfo, wp.gridX, wp.gridY, MOV.hideout.o)) {
      stepRouteForward(player, areaInfo, MOV.hideout, `Waypoint -> ${step.toAreaId}`, now);
    } else {
      MI.walkStep(MOV.hideout, wp.gridX, wp.gridY, `Waypoint -> ${step.toAreaId}`, '');
    }
    S.statusMessage = `Walking to Waypoint (${Math.round(dist)}u) -> ${step.toAreaId}`;
    return true;
  }
  MI.hold(MOV.hideout);
  if (!isValidServerEntityId(wp.id)) {
    S.statusMessage = `At Waypoint (waiting for entity ID) -> ${step.toAreaId}`;
    return true;
  }
  if (_worldWpOpenedId !== wp.id || now - _worldWpOpenedAt > 4000) {
    _worldWpOpenedAt = now;
    _worldWpOpenedId = wp.id;
    interactWithEntity(wp);
    S.statusMessage = `Opening Waypoint -> ${step.toAreaId}`;
    return true;
  }
  if (now - _worldWpOpenedAt < 650) {
    S.statusMessage = `Waypoint panel opening -> ${step.toAreaId}`;
    return true;
  }
  if (_worldWpWarpTarget === step.toAreaId && _worldWpWarpStartedAt > 0 && now - _worldWpWarpStartedAt >= 2600) {
    const locked = recordWaypointWarpFailure(step.toAreaId, now);
    _worldWpWarpStartedAt = 0;
    _worldWpWarpTarget = '';
    _worldWpOpenedId = 0;
    log(
      `[WorldNav] Waypoint ${step.toAreaId} did not warp${locked ? ' (locked for 10 min)' : ' (will retry)'} - falling back to AreaTransition route`
    );
    return false;
  }
  if (step.targetHash16 > 0 && now - _worldTravelSendAt >= 1200) {
    const pkt = buildWaypointTravelPacket(step.targetHash16, wp.id, false);
    if (pkt && sendPacketSafe(poe2, pkt)) {
      _worldTravelSendAt = now;
      if (_worldWpWarpTarget !== step.toAreaId) {
        _worldWpWarpTarget = step.toAreaId;
        _worldWpWarpStartedAt = now;
      }
      log(`[WorldNav] Waypoint travel -> ${step.toAreaId} (0x${step.targetHash16.toString(16)})`);
      S.statusMessage = `Traveling via Waypoint -> ${step.toAreaId}`;
      return true;
    }
  }
  S.statusMessage = `Waiting for Waypoint travel -> ${step.toAreaId}`;
  return true;
}

function recordWaypointWarpFailure(areaId, now) {
  if (!areaId) return false;
  const rec = _waypointWarpFailures.get(areaId) || { n: 0, lockedAt: 0, firstAt: now };
  if (!(rec.firstAt > 0)) rec.firstAt = now;
  rec.n += 1;
  if (rec.n >= WP_WARP_FAIL_LIMIT) {
    rec.lockedAt = now;
    _failedWaypointWarps.add(areaId);
  }
  _waypointWarpFailures.set(areaId, rec);
  return rec.lockedAt > 0;
}

function pruneWaypointWarpFailures(now) {
  if (_waypointWarpFailures.size === 0) return;
  for (const [areaId, rec] of _waypointWarpFailures) {
    const anchor = rec.lockedAt || rec.firstAt || 0;
    if (anchor > 0 && now - anchor >= WP_WARP_FAIL_TTL_MS) {
      _waypointWarpFailures.delete(areaId);
      _failedWaypointWarps.delete(areaId);
    }
  }
}

function noteRouteComputeFailure(player, now) {
  if (typeof navOnRouteFail === 'function') navOnRouteFail(player, now);
}

export const __wave213EngineTest = Object.freeze({
  updateStallMonitorV2,
  driveExploreGoTo,
  chooseCoverageFrontier,
  getCoverage: () => ({ coverage: _cov, frontier: _frontier }),
  handleAreaTransitions: (areaInfo, areaId, inHideout, inNonMap, now) =>
    handleAreaTransitions(areaInfo, areaId, inHideout, inNonMap, now),
});

export const __wave211EngineTest = Object.freeze({
  recordWaypointWarpFailure,
  pruneWaypointWarpFailures,
  failedWaypointWarps: _failedWaypointWarps,
  WP_WARP_FAIL_LIMIT,
  WP_WARP_FAIL_TTL_MS,
});

function tryActivateNearbyWaypoint(player, areaInfo, areaId, now) {
  if (S.settings.autoActivateWaypoints === false || !areaId || _activatedWaypoints.has(areaId)) return false;
  const wp = findAreaWaypoint(poe2, player, 85);
  if (!wp || !isValidServerEntityId(wp.id)) return false;
  const dist = Math.hypot(wp.gridX - player.gridX, wp.gridY - player.gridY);
  const cheb = Math.max(Math.abs(wp.gridX - player.gridX), Math.abs(wp.gridY - player.gridY));
  if (cheb > 10 && dist > WORLD_CLOSE_REACH) {
    setState(STATE.WALKING_TO_WAYPOINT);
    if (computeRouteTo(player, areaInfo, wp.gridX, wp.gridY, MOV.nav.o)) {
      stepRouteForward(player, areaInfo, MOV.nav, 'Activate Waypoint', now);
    } else {
      MI.walkStep(MOV.nav, wp.gridX, wp.gridY, 'Activate Waypoint', '');
    }
    S.statusMessage = `Activating Waypoint (${Math.round(dist)}u)...`;
    return true;
  }
  _activatedWaypoints.add(areaId);
  _failedWaypointWarps.delete(areaId);
  _waypointWarpFailures.delete(areaId);
  log(`[WorldNav] Activated Waypoint in ${areaId} (#${wp.id}, proximity)`);
  return false;
}

function stepAreaTransitionExit(player, areaInfo, areaId, step, now) {
  const exit = findMatchingAreaTransition(poe2, areaId, step.toAreaId, player, {
    previousAreaId: S.previousAreaId,
    visitedExitIds: _visitedCrossTransitions,
  });
  if (!exit) return false;
  const dist = Math.hypot(exit.gridX - player.gridX, exit.gridY - player.gridY);
  const back = dist > WORLD_EXIT_REACH ? _worldExitRetry.walkBackGoal(player.gridX, player.gridY, now) : null;
  if (back && _worldExitRetry.key === String(exit.id)) {
    setState(STATE.WALKING_TO_TRANSITION);
    if (computeRouteTo(player, areaInfo, back.x, back.y, MOV.nav.o)) {
      stepRouteForward(player, areaInfo, MOV.nav, 'Exit retry: back to stand', now);
    } else {
      MI.walkStep(MOV.nav, back.x, back.y, 'Exit retry: back to stand', '');
    }
    S.statusMessage = `Exit retry: walking back to ${exit.destinationAreaName} stand cell`;
    return true;
  }
  if (dist > WORLD_EXIT_REACH) {
    setState(STATE.WALKING_TO_TRANSITION);
    if (computeRouteTo(player, areaInfo, exit.gridX, exit.gridY, MOV.nav.o)) {
      stepRouteForward(player, areaInfo, MOV.nav, `Exit -> ${exit.destinationAreaName}`, now);
    } else {
      MI.walkStep(MOV.nav, exit.gridX, exit.gridY, `Exit -> ${exit.destinationAreaName}`, '');
    }
    S.statusMessage = `Walking to ${exit.destinationAreaName} exit (${Math.round(dist)}u)`;
    return true;
  }
  MI.hold(MOV.nav);
  if (isValidServerEntityId(exit.id) && now - _worldTransInteractAt >= 900 && _worldExitRetry.canTry(exit.id, now)) {
    _worldTransInteractAt = now;
    const tries = (_crossTransitionAttempts.get(exit.id) || 0) + 1;
    if (tries >= 2) _worldExitRetry.noteFailure(exit.id, player.gridX, player.gridY, now);
    _crossTransitionAttempts.set(exit.id, tries);
    if (tries >= 5) _visitedCrossTransitions.add(exit.id);
    interactWithEntity(exit);
    log(`[WorldNav] Entering ${exit.destinationAreaName} (${step.toAreaId}) via AreaTransition #${exit.id}`);
  }
  S.statusMessage = `Entering ${exit.destinationAreaName}...`;
  return true;
}

function stepTownPortalTravel(player, areaInfo, step, now) {
  const portal = findActiveMapPortal(player, 240);
  if (portal) {
    const dist = Math.hypot(portal.gridX - player.gridX, portal.gridY - player.gridY);
    if (dist > WORLD_INTERACT_REACH) {
      if (computeRouteTo(player, areaInfo, portal.gridX, portal.gridY, MOV.complete.o)) {
        stepRouteForward(player, areaInfo, MOV.complete, 'Portal -> Town', now);
      } else {
        MI.walkStep(MOV.complete, portal.gridX, portal.gridY, 'Portal -> Town', '');
      }
      S.statusMessage = `Walking to Town Portal (${Math.round(dist)}u) -> ${step.toAreaId}`;
      return true;
    }
    MI.hold(MOV.complete);
    if (now - _worldTransInteractAt >= 900) {
      _worldTransInteractAt = now;
      interactWithEntity(portal);
    }
    S.statusMessage = `Entering Town Portal -> ${step.toAreaId}`;
    return true;
  }
  MI.hold(MOV.complete);
  if (now - _worldPortalCastAt >= 2600) {
    _worldPortalCastAt = now;
    sendPacketSafe(poe2, buildOpenPortalPacket());
    S.statusMessage = `Opening Town Portal -> ${step.toAreaId}`;
    return true;
  }
  S.statusMessage = `Waiting for Town Portal -> ${step.toAreaId}`;
  return true;
}

function stepCaravanTravelStep(player, areaInfo, step, now) {
  if (!Number.isInteger(step?.stopRow) || step.stopRow < 0) return false;
  setState(STATE.WALKING_TO_WAYPOINT);
  const wp = findAreaWaypoint(poe2, player, 220);
  if (wp) {
    const dist = Math.hypot(wp.gridX - player.gridX, wp.gridY - player.gridY);
    if (dist > WORLD_INTERACT_REACH + 18) {
      if (computeRouteTo(player, areaInfo, wp.gridX, wp.gridY, MOV.hideout.o)) {
        stepRouteForward(player, areaInfo, MOV.hideout, `Caravan -> ${step.toAreaId}`, now);
      } else {
        MI.walkStep(MOV.hideout, wp.gridX, wp.gridY, `Caravan -> ${step.toAreaId}`, '');
      }
      S.statusMessage = `Walking to Caravan Map (${Math.round(dist)}u) -> ${step.toAreaId}`;
      return true;
    }
  }
  MI.hold(MOV.hideout);
  if (_worldWpWarpTarget === step.toAreaId && _worldWpWarpStartedAt > 0 && now - _worldWpWarpStartedAt >= 3000) {
    recordWaypointWarpFailure(step.toAreaId, now);
    _worldWpWarpStartedAt = 0;
    _worldWpWarpTarget = '';
    log(`[WorldNav] Caravan stop #${step.stopRow} (${step.toAreaId}) timed out - falling back to AreaTransition`);
    return false;
  }
  if (now - _worldTravelSendAt >= 1200) {
    const pkt = buildCaravanStopPacket(step.stopRow);
    if (pkt && sendPacketSafe(poe2, pkt)) {
      _worldTravelSendAt = now;
      if (_worldWpWarpTarget !== step.toAreaId) {
        _worldWpWarpTarget = step.toAreaId;
        _worldWpWarpStartedAt = now;
      }
      log(`[WorldNav] Caravan travel -> ${step.toAreaId} (stop #${step.stopRow})`);
      S.statusMessage = `Sailing Caravan -> ${step.toAreaId}`;
      return true;
    }
  }
  S.statusMessage = `Waiting for Caravan travel -> ${step.toAreaId}`;
  return true;
}

function stepWorldTravel(player, areaInfo, areaId, desiredAreaId, now) {
  if (!desiredAreaId || desiredAreaId === areaId) return false;
  pruneWaypointWarpFailures(now);
  const route = planWorldRoute(areaId, desiredAreaId, {
    preferWaypoint: true,
    lockedWaypoints: _failedWaypointWarps,
    customHashes: _discoveredAreaHashes,
  });
  if (!route || route.done || !route.reachable || !route.steps.length) return false;
  const step = route.steps[0];
  if (step.kind === 'caravan_travel') {
    if (stepCaravanTravelStep(player, areaInfo, step, now)) return true;
    const fb = planWorldRoute(areaId, desiredAreaId, {
      preferWaypoint: false,
      lockedWaypoints: _failedWaypointWarps,
      customHashes: _discoveredAreaHashes,
    });
    const fbStep = fb?.steps?.[0];
    if (fbStep && fbStep.kind === 'area_transition') {
      return stepAreaTransitionExit(player, areaInfo, areaId, fbStep, now);
    }
    return false;
  }
  if (step.kind === 'waypoint_travel') {
    if (stepWaypointTravelStep(player, areaInfo, step, now)) return true;
    const fallbackRoute = planWorldRoute(areaId, desiredAreaId, {
      preferWaypoint: false,
      lockedWaypoints: _failedWaypointWarps,
      customHashes: _discoveredAreaHashes,
    });
    const fbStep = fallbackRoute?.steps?.[0];
    if (fbStep && fbStep.kind === 'area_transition') {
      return stepAreaTransitionExit(player, areaInfo, areaId, fbStep, now);
    }
    return false;
  }
  if (step.kind === 'area_transition') {
    return stepAreaTransitionExit(player, areaInfo, areaId, step, now);
  }
  if (step.kind === 'town_portal') {
    return stepTownPortalTravel(player, areaInfo, step, now);
  }
  return false;
}

function tryCrossInAreaTransition(player, areaInfo, tx, ty, now) {
  const curId = S.lastAreaId || '';
  const entry = findInAreaEntryTransition(poe2, player, tx, ty, _usedInAreaTransitions, 280, {
    currentAreaId: curId,
    currentAreaHash16: resolveAreaHash16(curId, _discoveredAreaHashes),
  });
  if (!entry) return false;
  const dist = Math.hypot(entry.gridX - player.gridX, entry.gridY - player.gridY);
  if (dist > WORLD_INTERACT_REACH) {
    if (computeRouteTo(player, areaInfo, entry.gridX, entry.gridY, MOV.nav.o)) {
      stepRouteForward(player, areaInfo, MOV.nav, `Entry:${entry.name}`, now);
      S.statusMessage = `Walking to area entry ${entry.name} (${Math.round(dist)}u)`;
      return true;
    }
    return false;
  }
  MI.hold(MOV.nav);
  if (isValidServerEntityId(entry.id) && now - _worldTransInteractAt >= 900) {
    _worldTransInteractAt = now;
    _usedInAreaTransitions.add(entry.id);
    interactWithEntity(entry);
    log(
      `[WorldNav] Crossing in-area transition ${entry.name} (#${entry.id}) toward (${Math.round(tx)},${Math.round(ty)})`
    );
  }
  S.statusMessage = `Entering ${entry.name}...`;
  return true;
}

function executeExploreRoute(player, areaInfo, tx, ty, navOwner, navLabel, routeKind, wp, now) {
  const goToOn = navV2Enabled('mapperGoTo');
  if (goToOn && driveExploreGoTo(player, tx, ty, navOwner, navLabel, routeKind, now)) return false;
  if (computeRouteTo(player, areaInfo, tx, ty, navOwner.o)) {
    const step = stepRouteForward(player, areaInfo, navOwner, navLabel, now);
    if (step === 'nopath' && !goToOn) noteRouteComputeFailure(player, now);
  } else if (tryCrossInAreaTransition(player, areaInfo, tx, ty, now)) {
    return true;
  } else if (goToOn) {
    if (routeKind === 'patrol') S._patrolLastRotateAt = 0;
  } else {
    noteRouteComputeFailure(player, now);
    if (!wp) S._patrolLastRotateAt = 0;
  }
  return false;
}

function handleMapProgression(player, areaInfo, now) {
  const areaKey = S.lastAreaId || '';
  let boss = null;
  if (_lastIdleBossScanArea !== areaKey || now < _lastIdleBossScanAt || now - _lastIdleBossScanAt >= 200) {
    _lastIdleBossScanAt = now;
    _lastIdleBossScanArea = areaKey;
    boss = findLiveMapBoss(player, 220);
  }
  if (boss) {
    noteBossEngaged(boss.gridX, boss.gridY);
    setState(STATE.FIGHTING_BOSS);
    return handleFightingBoss(player, now);
  }

  const templeAccess = findAlvaTempleAccess(player, now);
  if (templeAccess) {
    S.templeGridX = Math.round(templeAccess.gridX);
    S.templeGridY = Math.round(templeAccess.gridY);
    S.templeFound = true;
    const td = Math.hypot(templeAccess.gridX - player.gridX, templeAccess.gridY - player.gridY);
    if (td <= (S.settings.templeClearRadius || 60)) {
      setState(STATE.CLEARING_TEMPLE);
      return handleClearingTemple(player, now, { interactWithEntity });
    }
    if (computeRouteTo(player, areaInfo, templeAccess.gridX, templeAccess.gridY, MOV.nav.o)) {
      stepRouteForward(player, areaInfo, MOV.nav, 'Alva Temple', now);
      S.statusMessage = `Approaching Temple access (${Math.round(td)}u)`;
      return true;
    }
  }

  if (!S.bossDead && isMainMapObjectiveDone(now)) {
    S.bossDead = true;
    if (mapObjectiveExists('MapBoss', now) || S.bossFound || S.bossEntityId > 0) {
      try {
        SessionLedger.recordBossKill(now);
      } catch (_) {}
    }
    log('[Progression] Main map objective completed -> marking map cleared');
  }

  const maxMapMs = Number(S.settings.mapMaxDurationMs || 0);
  if (
    S.settings.allowMapAbandon &&
    maxMapMs > 0 &&
    S.mapStartWallAt > 0 &&
    now - S.mapStartWallAt >= maxMapMs &&
    !mapCompleteBossDanger(player)
  ) {
    log(`[Progression] Map duration cap (${Math.round(maxMapMs / 1000)}s) reached -> abandoning map`);
    setState(STATE.MAP_COMPLETE);
    return handleMapComplete(player, now);
  }

  const mapCompleteReady = !S.mapCompleteFailedAt || now - S.mapCompleteFailedAt >= 10000;
  const frontierExhaustedAfterBoss = Boolean(
    S.bossDead && S._bossDeadFrontierExhaustAt > 0 && now - S._bossDeadFrontierExhaustAt >= 40000
  );
  if (
    S.bossDead &&
    (!hasOutstandingObjectives(now) || frontierExhaustedAfterBoss) &&
    mapCompleteReady &&
    !mapDoneHolds(frontierExhaustedAfterBoss, now)
  ) {
    S._bossDeadFrontierExhaustAt = 0;
    if (navV2Enabled('mapDone')) {
      mapCompletionReceipt.arm(S.lastAreaId || '', now);
    } else {
      try {
        SessionLedger.markMapComplete(now);
        _rollMapperReceipt(now);
      } catch (_) {}
    }
    setState(STATE.MAP_COMPLETE);
    return handleMapComplete(player, now);
  }

  if (S.bossArenaSealed && !S.bossDead) {
    const sealedBoss = findLiveMapBoss(player, 260);
    if (sealedBoss) {
      setState(STATE.FIGHTING_BOSS);
      return handleFightingBoss(player, now, { interactWithEntity });
    }
    MI.hold(MOV.boss);
    S.statusMessage = 'Boss Arena Sealed: holding inside arena (outer exploration suppressed)';
    return true;
  }

  syncDynamicPassageBarriers(player, areaInfo, now);

  const wp = navCurrentWaypoint ? navCurrentWaypoint(player, now) : null;
  let tx;
  let ty;
  let navOwner = MOV.nav;
  let navLabel = 'Explore';
  let statusMsg;
  let routeKind = 'nav';

  const { frontierTgt, useNavWp } = chooseCoverageFrontier(player, wp, now);

  if (frontierTgt) {
    S._bossDeadFrontierExhaustAt = 0;
    tx = frontierTgt.x;
    ty = frontierTgt.y;
    routeKind = 'frontier';
    statusMsg = `Exploring frontier (${tx},${ty}) - ${frontierTgt.explored}% explored`;
  } else if (useNavWp && Number.isFinite(wp.x) && Number.isFinite(wp.y)) {
    S._bossDeadFrontierExhaustAt = 0;
    tx = wp.x;
    ty = wp.y;
    const dbg = navDebugPlan ? navDebugPlan() : null;
    if (dbg && dbg.kind === 'boss') {
      navOwner = MOV.bossWalk;
      navLabel = 'Boss Arena';
    }
    statusMsg = wp.status || `Navigating -> (${Math.round(tx)},${Math.round(ty)})`;
  } else {
    routeKind = 'patrol';
    const landmark = getExploreLandmark(player);
    if (landmark && Number.isFinite(landmark.gx) && Number.isFinite(landmark.gy)) {
      tx = landmark.gx;
      ty = landmark.gy;
      navLabel = 'Landmark';
      statusMsg = `Exploring toward landmark @(${tx},${ty})`;
    } else {
      if (S.bossDead && !S._bossDeadFrontierExhaustAt) {
        S._bossDeadFrontierExhaustAt = now;
      }
      if (!S._patrolLastRotateAt || now - S._patrolLastRotateAt >= 1200) {
        S._patrolLastRotateAt = now;
        S._patrolAng = trailNextPatrolAng ? trailNextPatrolAng(player, now, S._patrolAng || 0) : S._patrolAng || 0;
      }
      const ang = Number.isFinite(S._patrolAng) ? S._patrolAng : 0;
      tx = Math.round(player.gridX + Math.cos(ang) * 90);
      ty = Math.round(player.gridY + Math.sin(ang) * 90);
      statusMsg = `Exploring map (${Math.round(player.gridX)},${Math.round(player.gridY)})`;
    }
  }

  if (executeExploreRoute(player, areaInfo, tx, ty, navOwner, navLabel, routeKind, wp, now)) return true;

  S.statusMessage = statusMsg;
  return true;
}

function canResumeSavedMapState(savedEnv, areaId, now) {
  if (!savedEnv || typeof savedEnv !== 'object') return false;
  if (savedEnv.areaId !== areaId) return false;
  if (savedEnv.bossDead === true) return false;
  if (Number.isFinite(savedEnv.savedAt) && savedEnv.savedAt > 0 && now - savedEnv.savedAt > MAP_RESUME_MAX_AGE_MS) {
    return false;
  }
  const ti = getCachedTerrain();
  const tw = Number(ti?.width || 0);
  const th = Number(ti?.height || 0);
  if (tw > 0 && th > 0 && savedEnv.terrainW > 0 && savedEnv.terrainH > 0) {
    if (Number(savedEnv.terrainW) !== tw || Number(savedEnv.terrainH) !== th) return false;
  }
  return true;
}

function handleAreaTransitions(areaInfo, areaId, inHideout, inNonMap, now) {
  const ac = POE2Cache.getAreaChangeCount ? POE2Cache.getAreaChangeCount() : areaInfo.areaChangeCount || 0;
  const isFirstValidArea = S.lastAreaChangeCount === -1;
  const areaChanged = !isFirstValidArea && ac !== S.lastAreaChangeCount;

  if (areaChanged) {
    if (mapCompletionReceipt.onAreaChange(Boolean(inHideout || inNonMap), areaId, ABYSS_SUBAREA_RX.test(areaId))) {
      try {
        SessionLedger.markMapComplete(now);
        _rollMapperReceipt(now);
      } catch (_) {}
    }
    S.previousAreaId = S.lastAreaId || '';
    _worldWpOpenedAt = 0;
    _worldWpOpenedId = 0;
    _worldTravelSendAt = 0;
    _worldTransInteractAt = 0;
    _worldPortalCastAt = 0;
    _usedInAreaTransitions.clear();
    _visitedCrossTransitions.clear();
    _crossTransitionAttempts.clear();
    _cachedQuestBlockers = [];
    _cachedQuestBlockersAt = 0;
    _cachedQuestBlockersArea = '';
    const prevTi = getCachedTerrain();
    const outW = Math.max(256, Number(S._lastTerrainW || prevTi?.width || 2048));
    const outH = Math.max(256, Number(S._lastTerrainH || prevTi?.height || 2048));
    const prevLruKey = buildAreaHashLruKey({ areaId: S.lastAreaId, areaInstance: S._lastAreaHash }, outW, outH);
    if (prevLruKey) {
      trailSaveSnapshot(prevLruKey);
    }
    const livePlayerForPp = getLivePlayer();
    const pp = _areaPingPong.recordTransition(S.lastAreaId, areaId, now, {
      level: Number(livePlayerForPp?.level),
    });
    if (pp.shouldPauseTownSide) {
      const prevArea = S.lastAreaId;
      log(`[Mapper] F175/F637 area ping-pong detected (${prevArea} <-> ${areaId} x${pp.count}) -> pausing town-side`);
      _mapperStopCause = 'ping_pong';
      onToggleMaster(false);
      S.statusMessage = `Paused: area ping-pong (${prevArea} <-> ${areaId})`;
      S.lastAreaChangeCount = ac;
      S.lastAreaId = areaId;
      S._lastAreaHash = areaInfo.areaInstance ?? areaInfo.areaHash ?? 0;
      _intraAreaReturnGuards.length = 0;
      _recentSafeCells.length = 0;
      return;
    }
    _lastUtilityScanAt = 0;
    _lastAlvaScanAt = 0;
    _lastIdleBossScanAt = 0;
    _intraAreaReturnGuards.length = 0;
    _recentSafeCells.length = 0;
    if (inHideout) {
      onArriveHideout(now);
    } else if (inNonMap) {
      resetMapper('town-arrival');
    } else if (!S._mapStateResumedArea || S._mapStateResumedArea !== areaId) {
      mapAudit(`LEFT ${S.lastAreaId || '?'} -> ${areaId}`);
      let savedEnv = null;
      try {
        savedEnv = mapStateStore.load();
      } catch (_) {}
      const canResume = canResumeSavedMapState(savedEnv, areaId, now);
      resetMapper(canResume ? 'map-resume' : 'area-change');
      const curTi = getCachedTerrain();
      const curLruKey = buildAreaHashLruKey(
        areaInfo,
        Math.max(256, Number(curTi?.width || 2048)),
        Math.max(256, Number(curTi?.height || 2048))
      );
      if (canResume) {
        try {
          applyMapState(savedEnv);
          S._mapStateResumedArea = areaId;
        } catch (_) {}
      } else if (curLruKey) {
        trailLoadSnapshot(curLruKey);
      }
    }
    try {
      SessionLedger.onAreaChange(areaInfo, now);
    } catch (_) {}
  } else if (isFirstValidArea) {
    try {
      SessionLedger.onAreaChange(areaInfo, now);
    } catch (_) {}
  }

  const liveTi = getCachedTerrain();
  S.lastAreaChangeCount = ac;
  S.lastAreaId = areaId;
  S._lastAreaHash = areaInfo?.areaInstance ?? areaInfo?.areaHash ?? areaInfo?.hash ?? '';
  if (Number(liveTi?.width) > 0) S._lastTerrainW = Number(liveTi.width);
  if (Number(liveTi?.height) > 0) S._lastTerrainH = Number(liveTi.height);
  S.lastAreaName = getAreaDisplayName(areaInfo);
}

function releaseBand1DodgeIfIdle(now) {
  if (now < (S.dodgeMoveSuppressUntil || 0)) return;
  if (MB.cur.owner === 'dodge' || MB.hold.owner === 'dodge') {
    MB.release('dodge');
  }
  if (goalArbiter.activeToken && goalArbiter.activeToken.owner === 'dodge') {
    goalArbiter.release('dodge');
  }
}

function _isMapperPlayerDead(player) {
  return Boolean(
    player &&
    (player.isAlive === false ||
      player.isDead === true ||
      (Number(player.healthMax) > 0 && Number(player.healthCurrent || 0) <= 0))
  );
}

function runBand1Survival(player, inNonMap, now) {
  if (_isMapperPlayerDead(player)) {
    if (!_deadCleanupLatched) {
      _deadCleanupLatched = true;
      const lockSrc = POE2Cache._movementLockSource;
      if (lockSrc === PLUGIN_NAME || lockSrc === 'auto_dodge' || lockSrc === 'walk_egress') {
        haltMapperMotionAndLocks();
      } else {
        POE2Cache.releaseMovementLock?.(PLUGIN_NAME);
        POE2Cache.releaseMovementLock?.('auto_dodge');
        POE2Cache.releaseMovementLock?.('walk_egress');
        POE2Cache.releaseInteraction?.(PLUGIN_NAME);
        POE2Cache.releaseAutoDodgeHost?.(PLUGIN_NAME);
      }
      clearActiveMechanicsOnDeath(now);
      MB.release('dodge');
      MI.reset();
      goalArbiter.reset();
      S.currentPath = [];
      S.pathIndex = 0;
    }
    if (tryHandleDeathReturn(player, now)) return true;
    S.statusMessage = 'Player dead (waiting for revive)';
    return true;
  }
  _deadCleanupLatched = false;
  if (tryHandleDeathReturn(player, now)) return true;

  syncAutoDodgeFromSharedSettings();
  const dodgeOn = S.settings.autoDodgeEnabled !== false;
  const overlayOn = Boolean(S.settings.drawDangerZones);

  if (!inNonMap && (dodgeOn || overlayOn)) {
    try {
      POE2Cache.claimAutoDodgeHost?.(PLUGIN_NAME, 1200);
      const extLock = typeof POE2Cache.getMovementLock === 'function' ? POE2Cache.getMovementLock() : null;
      const isAnyLocked = Boolean(
        (extLock && now < extLock.until) || (POE2Cache.isMovementLocked && POE2Cache.isMovementLocked())
      );
      const lockSource = extLock?.source || (isAnyLocked ? POE2Cache._movementLockSource || '' : '');
      S.autoDodgeCfg.enabled = dodgeOn;
      S.autoDodgeCfg.scanForOverlayOnly = !dodgeOn && overlayOn;
      S.autoDodgeCfg.overlayEnabled = overlayOn;
      S.autoDodgeCfg.showDebug = overlayOn;
      S.autoDodgeCfg.autoExecuteWalkEgress = false;
      S.autoDodgeCfg.mode = dodgeOn
        ? S._explicitAutoDodgeMode || (S.bossFound ? 'boss' : 'rare')
        : S._explicitAutoDodgeMode || 'boss';
      S.autoDodgeCfg.interactLockHeld = Boolean(isAnyLocked && (lockSource === 'opener' || lockSource === 'pickit'));
      const dodged = runAutoDodge(S.autoDodgeCfg);
      if (dodgeOn && dodged) {
        const rollHoldMs = Math.max(520, (POE2Cache.dodgeRollUntil || 0) - now);
        if (typeof POE2Cache.requestMovementLock === 'function') {
          POE2Cache.requestMovementLock('auto_dodge', rollHoldMs, 100);
        }
        goalArbiter.acquire('dodge', GOAL_BANDS.SURVIVAL, 'DodgeRoll', false);
        MB.set('dodge', 1);
        MB.gate('dodge', 1, now);
        S.dodgeMoveSuppressUntil = now + rollHoldMs;
        return true;
      }
      if (dodgeOn) {
        const we = autoDodgeStatus()?.walkEgress;
        const blockedByBand1 = Boolean(
          typeof POE2Cache.isMovementLocked === 'function' && POE2Cache.isMovementLocked('walk_egress', 95)
        );
        if (we && Number.isFinite(we.dx) && Number.isFinite(we.dy) && !blockedByBand1) {
          if (typeof POE2Cache.requestMovementLock === 'function') {
            POE2Cache.requestMovementLock('walk_egress', 300, 95);
          }
          goalArbiter.acquire('dodge', GOAL_BANDS.SURVIVAL, 'Egress', false);
          MB.set('dodge', 1);
          MB.gate('dodge', 1, now);
          if (now - _lastEgressSendAt >= EGRESS_SEND_THROTTLE_MS) {
            _lastEgressSendAt = now;
            const ai = getLiveAreaInfo();
            const obsTester = getLiveWorldObstacleTester(player, ai, player.gridX + we.dx, player.gridY + we.dy, now);
            const walkFn = makeObstacleAwareWalkFn(player, ai, obsTester);
            const steered = steerAroundLocalObstacles(walkFn, player.gridX, player.gridY, we.dx, we.dy, {
              probeDist: 6,
              bodyRadius: 1.5,
            });
            sendSmoothMoveDir(steered.dx, steered.dy);
            S._mapperEgressMoving = true;
          }
          S.dodgeMoveSuppressUntil = now + 300;
          return true;
        } else if (S._mapperEgressMoving) {
          S._mapperEgressMoving = false;
          stopMovement('egress', { onlyIfMoving: true });
          POE2Cache.releaseMovementLock?.('walk_egress');
          if (!((POE2Cache.dodgeRollUntil || 0) > now)) {
            S.dodgeMoveSuppressUntil = 0;
          }
        }
      }
    } catch (err) {
      log(`[Survival] Auto-Dodge error: ${err?.message || err}`);
    }
  } else {
    POE2Cache.releaseAutoDodgeHost?.(PLUGIN_NAME);
  }

  releaseBand1DodgeIfIdle(now);
  return false;
}

function runMapperCombatAssist(player, now) {
  if (!player || player.isAlive === false || player.isDead === true) return;
  if (now < (S.dodgeMoveSuppressUntil || 0)) return;
  try {
    channelArbiterTick();
  } catch (_) {}
  const lastCast = Number(POE2Cache.lastRotationCastAt) || 0;
  if (lastCast > 0 && now >= lastCast && now - lastCast < 220) return;
  const hostiles = typeof POE2Cache.getHostileMonsters === 'function' ? POE2Cache.getHostileMonsters(80) || [] : [];
  if (hostiles.length === 0) return;
  const engageRange = S.currentState === STATE.FIGHTING_BOSS || S.bossFound ? 80 : 65;
  let best = null;
  let bestScore = Infinity;
  for (let i = 0; i < hostiles.length; i++) {
    const h = hostiles[i];
    if (!h || !isValidServerEntityId(h.id) || h.isAlive === false || h.isDead === true) continue;
    if (h.isTargetable === false || h.cannotBeDamaged === true) continue;
    if (!Number.isFinite(h.gridX) || !Number.isFinite(h.gridY)) continue;
    const d = Math.hypot(h.gridX - player.gridX, h.gridY - player.gridY);
    if (d > engageRange) continue;
    const score = d - (Number(h.rarity) >= 3 ? 25 : Number(h.rarity) >= 2 ? 10 : 0);
    if (score < bestScore) {
      bestScore = score;
      best = { entity: h, dist: d };
    }
  }
  if (!best) return;
  try {
    executeRotationOnTarget(best.entity, best.dist);
  } catch (_) {}
}

function dispatchCombatMapBands(player, areaInfo, dtMs, now) {
  runMapperCombatAssist(player, now);

  if (subAreaTick(player, areaInfo, now, { dtMs, interactWithEntity })) return;
  if (depthsEnterStep(player, now, { interactWithEntity })) return;
  if (voidEnterStep(player, now, { interactWithEntity })) return;

  if (S.currentState === STATE.FIGHTING_BOSS || S.bossFound) {
    if (handleFightingBoss(player, now, { interactWithEntity })) return;
  }

  if (S.currentState === STATE.CLEARING_TEMPLE) {
    if (handleClearingTemple(player, now, { interactWithEntity })) return;
  }
  if (mapEventsTick(player, areaInfo, now, { dtMs, interactWithEntity })) return;

  if (handleUtilityBand(player, areaInfo, now)) return;

  if (S.currentState === STATE.MAP_COMPLETE) {
    if (mapCompleteBossDanger(player)) {
      setState(STATE.FIGHTING_BOSS);
      handleFightingBoss(player, now, { interactWithEntity });
      return;
    }
    handleMapComplete(player, now);
    return;
  }

  if (S.currentState === STATE.IDLE || S.currentState.startsWith('HIDEOUT_')) {
    setState(STATE.FINDING_BOSS);
  }
  handleMapProgression(player, areaInfo, now);
}

function handleTownOrHideoutRouting(player, areaInfo, areaId, inHideout, inNonMap, now) {
  if (inHideout || (areaId === 'G_Endgame_Town' && S.settings.hideoutAutoEnabled !== false)) {
    if (S.hideoutWaystonePlaced && !S._clearedMapStateForNewWaystone) {
      clearMapStateFile();
      S._clearedMapStateForNewWaystone = true;
      S._hideoutMapStateCleared = true;
    } else if (!S.hideoutWaystonePlaced) {
      S._clearedMapStateForNewWaystone = false;
      if (!S._hideoutMapStateCleared && S.bossDead) {
        clearMapStateFile();
        S._hideoutMapStateCleared = true;
      }
    }
    hideoutTick(player, areaInfo, now);
    return true;
  }
  if (inNonMap) {
    const desiredTownDest = String(
      S.settings.targetAreaId || (S.settings.autoTravelToHideout !== false ? 'G_Endgame_Town' : '')
    ).trim();
    if (desiredTownDest && stepWorldTravel(player, areaInfo, areaId, desiredTownDest, now)) {
      return true;
    }
    S.statusMessage = `Standby in town (${getAreaDisplayName(areaInfo) || areaId})`;
    return true;
  }
  return false;
}

export function processMapper(nowOverride) {
  ensureConfigured();
  const now = Number.isFinite(nowOverride) ? nowOverride : Date.now();
  if (_lastTickAt && now >= _lastTickAt && now - _lastTickAt < 14) return;
  const dtMs = _lastTickAt && now > _lastTickAt ? Math.min(250, Math.max(1, now - _lastTickAt)) : 16;
  _lastTickAt = now;

  loadPlayerSettings();

  if (POE2Cache.pendingMapperEnable === true) {
    POE2Cache.pendingMapperEnable = false;
    if (canAutoResume('mapper')) onToggleMaster(true);
  }
  if (S.settings.enabled && isStopAfterRunRequested('mapper') && mapperSafeToSwitch()) {
    _mapperStopCause = 'after_run';
    onToggleMaster(false);
  }

  if (!S.settings.enabled) {
    S.statusMessage = 'Mapper paused (disabled)';
    return;
  }
  POE2Cache.autonomousDriverActiveAt = now;

  const player = getLivePlayer();
  const areaInfo = getLiveAreaInfo();

  if (
    (poe2 && !isInGameMemorySafe(poe2)) ||
    !player ||
    !Number.isFinite(player.gridX) ||
    !Number.isFinite(player.gridY) ||
    !areaInfo ||
    !areaInfo.isValid ||
    areaInfo.isLoaded === false ||
    POE2Cache.inLoadingTransition
  ) {
    S.statusMessage =
      (areaInfo && areaInfo.isLoaded === false) || POE2Cache.inLoadingTransition
        ? 'Waiting for area to finish loading...'
        : 'Waiting for valid player/area...';
    _noteMapperArea(false, false);
    return;
  }

  observePlayerXp(player.xp, now);

  try {
    sampleFrame(poe2, POE2Cache, { goalOwner: goalArbiter.status(now).owner });
  } catch (_) {}

  const areaId = String(areaInfo.areaId || '');
  const inSubArea = ABYSS_SUBAREA_RX.test(areaId);
  const inNonMap = isNonMapArea(areaInfo);
  const inHideout = isHideoutArea(areaInfo);
  _noteMapperArea(inHideout, inNonMap);
  const exitingSubAreaToParent =
    !inSubArea && !inNonMap && (S.subAreaStack.length > 0 || S.depthsInAt !== 0 || S.voidInAt !== 0);

  if (exitingSubAreaToParent) {
    subAreaTick(player, areaInfo, now, { dtMs, interactWithEntity });
  }

  if (!inSubArea && !isSubAreaEnterPending(now) && !exitingSubAreaToParent) {
    handleAreaTransitions(areaInfo, areaId, inHideout, inNonMap, now);
    if (!S.settings.enabled) return;
  }

  try {
    SessionLedger.tick(now);
  } catch (_) {}

  if (!inNonMap && Number.isFinite(player.gridX) && Number.isFinite(player.gridY)) {
    trackIntraAreaJump(player, now);
    recordSafePlayerCell(player);
    try {
      trailRecord(player.gridX, player.gridY);
    } catch (_) {}
    if (!inSubArea) {
      try {
        tickCoverage(player, areaInfo, now);
      } catch (_) {}
    }
    if (!S.mapStartWallAt) S.mapStartWallAt = now;
  }

  if (!inNonMap && !inSubArea && (_lastPersistAt === 0 || now - _lastPersistAt > 12000)) {
    _lastPersistAt = now;
    writeMapStateNow(now, false);
  }

  if (runBand1Survival(player, inNonMap, now)) return;

  if (player.isAlive === false || player.isDead === true) {
    MI.release('nav');
    MI.release('utility');
    MI.release('boss');
    S.statusMessage = 'Player dead (waiting for revive)';
    return;
  }

  if (mapperParkOrRefillHolds(player, areaInfo, inNonMap, inSubArea, now)) return;

  if (handleTownOrHideoutRouting(player, areaInfo, areaId, inHideout, inNonMap, now)) {
    return;
  }

  if (now < (S.dodgeMoveSuppressUntil || 0)) {
    return;
  }

  if (tryActivateNearbyWaypoint(player, areaInfo, areaId, now)) {
    return;
  }

  const desiredWorldTarget = String(S.settings.targetAreaId || '').trim();
  if (
    desiredWorldTarget &&
    desiredWorldTarget !== areaId &&
    stepWorldTravel(player, areaInfo, areaId, desiredWorldTarget, now)
  ) {
    return;
  }

  dispatchCombatMapBands(player, areaInfo, dtMs, now);
}

function haltMapperMotionAndLocks() {
  const lockSrc = POE2Cache._movementLockSource;
  const wasActive =
    S.currentState !== STATE.IDLE ||
    (Array.isArray(S.currentPath) && S.currentPath.length > 0) ||
    lockSrc === PLUGIN_NAME ||
    lockSrc === 'auto_dodge' ||
    lockSrc === 'walk_egress';
  if (wasActive) {
    try {
      stopMovement();
    } catch (_) {}
  }
  POE2Cache.releaseMovementLock?.(PLUGIN_NAME);
  POE2Cache.releaseMovementLock?.('auto_dodge');
  POE2Cache.releaseMovementLock?.('walk_egress');
  POE2Cache.releaseInteraction?.(PLUGIN_NAME);
  POE2Cache.releaseAutoDodgeHost?.(PLUGIN_NAME);
}

export function onToggleMaster(nextEnabled) {
  const target = typeof nextEnabled === 'boolean' ? nextEnabled : !S.settings.enabled;
  if (target) {
    loadPlayerSettings();
  }
  const was = Boolean(S.settings.enabled);
  S.settings.enabled = target;
  saveSetting('enabled', target);
  _mapperToggleReceipt(target, was);
  if (!target) {
    haltMapperMotionAndLocks();
    S._refillTripToHideout = false;
    resetMapper('master-toggle-off');
    MI.release('nav');
    MI.release('utility');
    MI.release('boss');
    goalArbiter.reset();
  }
  return S.settings.enabled;
}

export function onEnable() {
  ensureConfigured();
  loadPlayerSettings();
  log('[Engine] Mapper plugin enabled');
}

export function onDisable() {
  haltMapperMotionAndLocks();
  resetMapper('plugin-disable');
  log('[Engine] Mapper plugin disabled');
}

export default {
  ensureConfigured,
  isCellWalkable,
  isPathLineClear,
  computeRouteTo,
  stepRouteForward,
  finishUtilityState,
  processMapper,
  onToggleMaster,
  onEnable,
  onDisable,
};

const _mapperStatus = { state: 'idle', safeToSwitch: true, reason: '' };

export function mapperSafeToSwitch(inSafeArea = _mapperInSafeArea) {
  const st = String(S.currentState || '');
  return (
    (st === STATE.IDLE && inSafeArea === true) ||
    st === STATE.MAP_COMPLETE ||
    st === STATE.HIDEOUT_SUSPENDED ||
    st === STATE.HIDEOUT_CHECK_PORTALS
  );
}

function _mapperToggleReceipt(target, was) {
  if (target && !was) {
    if (!_mapperStopCause) clearUserStop('mapper');
    SessionLedger.beginRun('mapper');
  }
  if (!target && was) {
    const pending = isStopRequested('mapper');
    if (!_mapperStopCause && !pending) markUserStopped('mapper');
    SessionLedger.closeRun(_mapperStopCause || (pending ? 'preempted' : 'user'));
  }
  _mapperStopCause = '';
}

function _rollMapperReceipt(now) {
  if (SessionLedger.activeRunKind() === 'mapper') SessionLedger.closeRun('completed', now);
  if (S.settings.enabled) SessionLedger.beginRun('mapper', now);
}

registerActivity('mapper', {
  requestRun() {
    if (!S.settings.enabled) onToggleMaster(true);
    return true;
  },
  status() {
    const s = _mapperStatus;
    if (!S.settings.enabled) {
      s.state = 'idle';
      s.safeToSwitch = true;
      s.reason = 'disabled';
      return s;
    }
    s.state = isStopRequested('mapper') ? 'stopping' : 'running';
    s.safeToSwitch = mapperSafeToSwitch();
    s.reason = String(S.currentState || '');
    return s;
  },
  result() {
    const r = SessionLedger.getRunReceipts();
    return r.length > 0 ? r[0] : null;
  },
  cancel(mode) {
    if (mode === 'now' && S.settings.enabled) {
      _mapperStopCause = 'stop_now';
      onToggleMaster(false);
    }
  },
});

export const MAPPER_APPROACH_STALL_MS = 10000;
const MAPPER_APPROACH_COMBAT_QUIET_MS = 1500;
const _mapApproach = new ApproachStall();
let _mapApproachKey = '';
let _mapApproachKx = NaN;
let _mapApproachKy = NaN;
const _mapPark = new StallParkLadder();
let _mapHeadwayAt = 0;
let _mapApproachTravel = 0;
let _mapApproachPX = NaN;
let _mapApproachPY = NaN;

export function mapperApproachStalled(kind, tx, ty, player, now) {
  if (kind !== _mapApproachKey || !(Math.abs(tx - _mapApproachKx) <= 3 && Math.abs(ty - _mapApproachKy) <= 3)) {
    _mapApproachKey = kind;
    _mapApproachKx = tx;
    _mapApproachKy = ty;
    _mapApproach.reset();
  }
  const dist = Math.hypot(player.gridX - tx, player.gridY - ty);
  const stuck = _mapApproach.observe(1, dist, now);
  if (!stuck || now - (Number(POE2Cache.lastRotationCastAt) || 0) < MAPPER_APPROACH_COMBAT_QUIET_MS) {
    _mapHeadwayAt = now;
    _mapApproachTravel = 0;
  } else if (Number.isFinite(_mapApproachPX)) {
    _mapApproachTravel += Math.hypot(player.gridX - _mapApproachPX, player.gridY - _mapApproachPY);
  }
  _mapApproachPX = player.gridX;
  _mapApproachPY = player.gridY;
  if (now - _mapHeadwayAt >= MAPPER_APPROACH_STALL_MS && _mapApproachTravel >= 12) {
    _mapApproach.reset();
    _mapApproachKey = '';
    _mapHeadwayAt = now;
    _mapApproachTravel = 0;
    return true;
  }
  return false;
}

export function mapperStallPark(now) {
  if (_mapPark.parked) return 'parked';
  const rung = _mapPark.next(now, navV2Enabled('freshInstance'));
  if (rung === 'fresh_instance') {
    const ai = getLiveAreaInfo();
    _mapPark.beginFreshInstance(ai?.areaId, ai?.areaInstance ?? ai?.areaHash, now);
    log('[Mapper] stall ladder: fresh-instance rung (NavV2.freshInstance)');
    return rung;
  }
  _mapPark.park(now);
  haltMapperMotionAndLocks();
  S.statusMessage = 'Parked after repeated stalls (retry in ' + Math.round(_mapPark.waitMs() / 1000) + ' s)';
  log('[Mapper] stall ladder: parked, retry in ' + Math.round(_mapPark.waitMs() / 1000) + ' s');
  return rung;
}

export function mapperStallParkHold(now) {
  if (_mapPark.freshStartedAt >= 0) {
    const ai = getLiveAreaInfo();
    const st = _mapPark.freshInstanceStatus(ai?.areaId, ai?.areaInstance ?? ai?.areaHash, now);
    if (st === 'failed') mapperStallPark(now);
    else if (st === 'ok') log('[Mapper] stall ladder: fresh instance confirmed');
  }
  if (!_mapPark.parked) return false;
  if (_mapPark.retryDue(now)) {
    log('[Mapper] stall ladder: park retry due, resuming');
    _mapperStallMon.reset();
    return false;
  }
  return true;
}

export function clearMapperStallPark() {
  _mapPark.parkedAt = -1;
  _mapPark.freshStartedAt = -1;
}

registerResetHook(() => {
  clearMapperStallPark();
});

export function getMapperStallPark() {
  return _mapPark;
}

registerDeadlineShift('mapper', (gap) => {
  _mapHeadwayAt = shiftTime(_mapHeadwayAt, gap);
  if (_mapPark.parkedAt > 0) _mapPark.parkedAt += gap;
  if (_mapPark.freshStartedAt > 0) _mapPark.freshStartedAt += gap;
  _unstuckDwellUntil = shiftTime(_unstuckDwellUntil, gap);
  _mapDoneHoldSince = shiftTime(_mapDoneHoldSince, gap);
  S.lastMoveTime = shiftTime(S.lastMoveTime, gap);
  S.utilityArrivalWaitStart = shiftTime(S.utilityArrivalWaitStart, gap);
  S.utilitySessionStartTime = shiftTime(S.utilitySessionStartTime, gap);
  S.utilitySessionGiveUpUntil = shiftTime(S.utilitySessionGiveUpUntil, gap);
  S._bossDeadFrontierExhaustAt = shiftTime(S._bossDeadFrontierExhaustAt, gap);
  _mapperStallMon.reset();
});

export const MAPPER_REFILL_PORTAL_SEARCH_CELLS = 60;
const MAPPER_REFILL_INTERACT_CELLS = 12;
const MAPPER_REFILL_MAX_CASTS = 4;
const _mapRefill = new FlaskRefillTrip('mapper');
const _mapRefillCtx = {
  inSafeArea: false,
  inSubArea: false,
  bossLive: false,
  breakerUntil: 0,
  wellEnabled: true,
  hostileDist: Infinity,
  stopNow: false,
  areaKey: '',
};
let _mapRefillHostileAt = 0;

function _mapRefillAreaKey(areaInfo) {
  return String(areaInfo?.areaId || '') + ':' + String(areaInfo?.areaInstance ?? areaInfo?.areaHash ?? '');
}
let _mapRefillHostileDist = Infinity;
let _mapRefillCastAt = 0;
let _mapRefillCasts = 0;
let _mapRefillInteractAt = 0;

function _mapRefillNearestHostile(player, now) {
  if (_mapRefillHostileAt > 0 && now >= _mapRefillHostileAt && now - _mapRefillHostileAt < 250) {
    return _mapRefillHostileDist;
  }
  _mapRefillHostileAt = now;
  let best = Infinity;
  const hs =
    typeof POE2Cache.getHostileMonsters === 'function' ? POE2Cache.getHostileMonsters(REFILL_CLEAR_CELLS) || [] : [];
  for (let i = 0; i < hs.length; i++) {
    const h = hs[i];
    if (!h || h.isAlive === false || h.isDead === true || !Number.isFinite(h.gridX)) continue;
    const d = Math.hypot(h.gridX - player.gridX, h.gridY - player.gridY);
    if (d < best) best = d;
  }
  _mapRefillHostileDist = best;
  return best;
}

function mapperParkOrRefillHolds(player, areaInfo, inNonMap, inSubArea, now) {
  if (mapperStallParkHold(now)) return true;
  return mapperFlaskRefillTick(player, areaInfo, inNonMap, inSubArea, now);
}

export function mapperFlaskRefillTick(player, areaInfo, inNonMap, inSubArea, now) {
  const phase = _mapRefill.tick(Boolean(inNonMap), now);
  if (!phase && S._refillTripToHideout && !inNonMap) S._refillTripToHideout = false;
  if (inNonMap) return false;
  if (phase !== 'to_town') {
    const req = getFlaskRefillRequest();
    if (!req || req.active !== true) {
      _mapRefill.waitSince = 0;
      return false;
    }
    const c = _mapRefillCtx;
    c.inSafeArea = false;
    c.inSubArea = Boolean(inSubArea) || S.subAreaStack.length > 0;
    c.bossLive = S.currentState === STATE.FIGHTING_BOSS || mapCompleteBossDanger(player);
    c.breakerUntil = Number(POE2Cache.chickenExitBreakerUntil) || 0;
    c.wellEnabled = S.settings.hideoutHealingWell !== false && S.settings.hideoutAutoEnabled !== false;
    c.hostileDist = _mapRefillNearestHostile(player, now);
    c.stopNow = isStopRequested('mapper') && !isStopAfterRunRequested('mapper');
    c.areaKey = _mapRefillAreaKey(areaInfo);
    if (!_mapRefill.shouldStart(req, c, now)) return false;
    _mapRefill.begin(req, areaInfo?.areaId, now, acknowledgeFlaskRefillRequest, c.areaKey);
    S._refillTripToHideout = true;
    _mapRefillCastAt = 0;
    _mapRefillCasts = 0;
    _mapRefillInteractAt = 0;
    try {
      writeMapStateNow(now, true);
    } catch (_) {}
    log('[Mapper] flask refill: life flask empty -> portal to hideout, refill at the well, re-enter the map');
  }
  const bossLive = S.currentState === STATE.FIGHTING_BOSS || mapCompleteBossDanger(player);
  const dodging = now < (S.dodgeMoveSuppressUntil || 0);
  if (!_mapRefill.fieldLegMayAct(bossLive, _mapRefillNearestHostile(player, now), dodging)) return false;
  return _stepMapperRefillPortal(player, now);
}

function _stepMapperRefillPortal(player, now) {
  const portal = findActiveMapPortal(player, MAPPER_REFILL_PORTAL_SEARCH_CELLS);
  if (!portal) {
    MI.hold(MOV.complete);
    if (!_mapRefillCastAt || now - _mapRefillCastAt > 3000 || now < _mapRefillCastAt) {
      if (_mapRefillCasts >= MAPPER_REFILL_MAX_CASTS) {
        log('[Mapper] flask refill: no town portal after ' + MAPPER_REFILL_MAX_CASTS + ' casts -> giving up');
        _mapRefill.end();
        S._refillTripToHideout = false;
        MI.release('complete');
        return false;
      }
      _mapRefillCastAt = now;
      _mapRefillCasts++;
      sendPacketSafe(poe2, buildOpenPortalPacket());
    }
    S.statusMessage = 'Flask refill: casting town portal...';
    return true;
  }
  if (_mapRefillCastAt > 0 && now >= _mapRefillCastAt && now - _mapRefillCastAt < 1400) {
    MI.hold(MOV.complete);
    return true;
  }
  const d = Math.hypot(portal.gridX - player.gridX, portal.gridY - player.gridY);
  if (d > MAPPER_REFILL_INTERACT_CELLS) {
    MI.walkStep(MOV.complete, portal.gridX, portal.gridY, 'Refill Portal', '');
    S.statusMessage = 'Flask refill: walking to portal (' + Math.round(d) + 'u)';
    return true;
  }
  MI.hold(MOV.complete);
  if (!_mapRefillInteractAt || now - _mapRefillInteractAt >= 1200 || now < _mapRefillInteractAt) {
    _mapRefillInteractAt = now;
    interactWithEntity(portal);
  }
  S.statusMessage = 'Flask refill: entering portal...';
  return true;
}

export function getMapperFlaskRefillTrip() {
  return _mapRefill;
}

registerDeadlineShift('mapper_refill', (gap) => {
  _mapRefill.shiftClock(gap);
  _mapRefillCastAt = shiftTime(_mapRefillCastAt, gap);
  _mapRefillInteractAt = shiftTime(_mapRefillInteractAt, gap);
});
