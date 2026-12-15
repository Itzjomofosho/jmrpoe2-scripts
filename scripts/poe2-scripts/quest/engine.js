import { POE2Cache, poe2, isPassiveBoneWallEntity, isEncounterDaemonEntity } from '../poe2_cache.js';
import { Settings } from '../Settings.js';
import { isInGameMemorySafe, readMinimapIconCompleted } from '../core/offsets.js';
import {
  UI_PANEL_KIND,
  isValidServerEntityId,
  buildWaypointTravelPacket,
  buildCaravanStopPacket,
  buildOpenPortalPacket,
  buildCloseUiPacket,
  buildRevivePackets,
  sendPacketSafe,
} from '../core/packets.js';
import {
  resolveAreaHash16,
  resolveCaravanStopRow,
  CARAVAN_RAMPS,
  planWorldRoute,
  findAreaWaypoint,
  findMatchingAreaTransition,
  findInAreaEntryTransition,
} from '../core/world_navigator.js';
import {
  FogWalkCache,
  findOctilePath,
  collectLiveQuestBlockers,
  collectWorldObstacles,
  createObstacleTester,
  bodyLineClear,
  stringPullPath,
  steerAroundLocalObstacles,
  createTerrainNibbleReader,
} from '../core/pathfinder.js';
import { matchBossArenaTiles } from '../core/tgt_radar.js';
import { GOAL_BANDS, goalArbiter } from '../core/goal_arbiter.js';
import { classifyBossBasicActionId } from '../core/geometry_attack_math.js';
import {
  runAutoDodge,
  executeStandaloneWalkEgress,
  autoDodgeStatus,
  noteBossEngaged,
  getActiveStormShelterZone,
} from '../auto_dodge_core.js';
import { resetChannel } from '../rotation_builder.js';
import { freeSlots, INV } from '../inventory.js';
import { sendSmoothMoveDir, stopMovement } from '../movement.js';
import { MB } from '../movement_broker.js';
import {
  isSuiteModuleEnabled,
  setSuiteModuleEnabled,
  registerMemoryPressureClearer,
} from '../core/unified_menu_host.js';
import { isNonMapArea } from '../generated/world_areas_db.js';
import { STEP_KIND, DEAD_END_PORTAL_AREAS, getSummonSpec, arePhaseVariantAreas, CAMPAIGN_STEPS } from './catalog.js';
import { STEP_KILL_FLAG_ROWS } from '../generated/quest_flags.js';
import { scheduleSxCrossCheck } from './sx_guide_adapter.js';
import {
  PLUGIN_NAME,
  Q,
  QUEST_STATE,
  qLog,
  setQuestState,
  loadQuestSettings,
  saveQuestSetting,
  markStepCompleted,
  incrementStepCount,
  persistQuestProgress,
  clearAreaTransientState,
  registerQuestResetHook,
  logQuestDecision,
  noteTitanSealInstance,
} from './state.js';
import {
  computeQuestPlan,
  countHeldItemsMatching,
  stepFlagVerdict,
  stepKillFlagVerdict,
  liveFlagReader,
} from './planner.js';
import { noteAreaDeath } from './grind.js';
import { pickAreaObjectiveTarget, noteTitanSeals, titanSealCount } from './objectives.js';
import * as CampaignMove from '../core/nav/campaign_movement.js';
import {
  npcUnreachableBackoff,
  ApproachStall,
  steerAwayFromExits,
  CycleDetector,
  CYCLE_LIMIT_COMBAT,
  PoiProgressBan,
} from '../core/nav/recovery_guards.js';
import {
  lifeFlaskRetreatActive,
  lifeFlaskRetreatPoint,
  automationPauseReason,
} from '../core/combat/survival_breakers.js';
import {
  BOSS_NEAR_LAST_CELLS,
  isObservedBossDeath,
  bossKillVerdict,
  arenaSealState,
  targetReachableFromShelter,
  pointInsideShelter,
} from './boss.js';
import { getNoRoomReturnTarget, forgetNoRoomDrop } from '../pickit.js';
import { navGoTo, navGoToReset } from '../navigator.js';
import { createProgressCursor, progressSince, observePlayerXp } from '../core/nav/progress_feed.js';
import { FlaskRefillTrip } from '../core/session/flask_refill.js';
import { getFlaskRefillRequest, acknowledgeFlaskRefillRequest } from '../chicken.js';
import { DisplacementStuckMonitor, pickPerpendicularWalkableCell, observeStaged, stallCtx } from '../core/nav/stall.js';
import { SessionLedger } from '../core/session_ledger.js';
import {
  registerActivity,
  isStopAfterRunRequested,
  isStopRequested,
  markUserStopped,
  clearUserStop,
} from '../core/session/activity_runs.js';
import { registerDeadlineShift, shiftTime } from '../core/session/clock.js';
import {
  REACH,
  gridDist,
  stepNpcDialogue,
  findStepNpc,
  findStepQuestObject,
  findStepBoss,
  findGroundQuestItem,
  tryConsumeQuestItem,
  needsTownHealWell,
  findTownHealingWell,
  findOpportunisticAnchor,
  sendQuestInteract,
  isQuestTargetInteractable,
  sendCheckpointQuickTravel,
  castCampaignAttack,
} from './interactions.js';
import {
  processTownMaintenance,
  shouldTriggerFullBagTownTrip,
  executeFullBagTownPortalStep,
  releaseTownServiceLocks,
} from './town_services.js';

const _RX_H0 = /AreaTransition|ExitTransition|Portal|Blocker/i;
const _RX_H1 = /Quest|Boss|Arena|Obelisk|Ritual|Altar|Lute|Blacksmith/i;
const _RX_H2 = /\/Waypoint(?:$|[^a-z])|WaypointTimePresent/i;
const _RX_H3 = /_town$/i;
const _RX_H4 = /BoatCaptainFemale|Makoru|SailMap/i;

const LOCK_SOURCE = PLUGIN_NAME;
const MOVE_THROTTLE_MS = 120;
const BOSS_INTRO_MAX_WAIT_MS = 15000;
const PINGPONG_WINDOW_MS = 90000;
const PINGPONG_LIMIT = 4;
const BOSS_INTRO_ACTION_RX = /ChangeToStance[1-5](?:Immediate)?|Emerge[23]?|ShapeShift|Transform/i;
const TOWN_PORTAL_RX = /\/Portal(?:$|[^a-z])|TownPortal|MultiplexPortal|PortalEffect/i;
const CLOSED_DOOR_RX = /\/Doors?\/|Door|Gate|Portcullis|PrisonDoor/i;
const CHECKPOINT_NEAR_RX = /\/Checkpoint(?:$|[^a-z])|CheckpointBase|CheckpointFlag/i;

let _areaHops = [];
const _failedWaypointWarps = new Map();
const WAYPOINT_FAIL_GRACE_MS = 2000;
const CHECKPOINT_TRAVEL_GAP_MS = 1800;
const CHECKPOINT_TRAVEL_FAIL_GRACE_MS = 2000;
const CHECKPOINT_TRAVEL_MAX_FAILS = 2;
const _cpTravel = { areaId: '', fails: 0, sentAt: 0, x: 0, y: 0 };
const CARAVAN_STOP_RETRY_MS = 9000;
const CARAVAN_STOP_MAX_SENDS = 3;
const _caravanStopSessionSends = new Map();
const CARAVAN_STOP_SESSION_MAX_SENDS = 6;
const CROSS_PINGPONG_HOPS = 6;
const PINGPONG_HOLD_MS = 45000;
let _pingPongHoldUntil = 0;
let _pingPongHoldArea = '';
const MEMORIAL_GATE_APPROACH = 12;
const MEMORIAL_GATE_SETTLE_MS = 1500;
let _memorialGateWaitAt = 0;
const ACTIVATION_CONFIRM_TIMEOUT_MS = 4000;
const _activationWait = { key: 0, since: 0 };
const _noRoomWalk = { key: '', since: 0 };
const GIVES_ITEM_MAX_UNVERIFIED_CLOSES = 4;
const _givesItemMisses = new Map();
const BOSS_REARM_TTL_MS = 600000;
const BOSS_REARM_MAX_WAIT_MS = 150000;
const BOSS_REARM_HOLD_DIST = 45;
const _bossFought = new Map();
const _exitMemory = new Map();
const QUEST_GOAL_BAN_MS = 45000;
const _questGoalBans = new Map();
const QUEST_GOAL_BAN_CAP_MS = 300000;
const _questGoalStrikes = new Map();
const _goalCycle = new CycleDetector(CYCLE_LIMIT_COMBAT);
const _goalProgress = new PoiProgressBan();
let _goalCycleLastKey = '';
let _goalRunStart = NaN;
let _goalRunBest = NaN;
let _goalRunLabel = '';

export function questGoalBanMs(strikes, escalate) {
  if (!escalate) return QUEST_GOAL_BAN_MS;
  const n = Math.max(0, Math.min(8, Number(strikes) || 0));
  return Math.min(QUEST_GOAL_BAN_CAP_MS, QUEST_GOAL_BAN_MS * Math.pow(3, n));
}

export function noteQuestGoalForCycle(key, now, label = '', dist = NaN) {
  if (!key) return '';
  if (key === _goalCycleLastKey) {
    if (Number.isFinite(dist) && !(dist >= _goalRunBest)) _goalRunBest = dist;
    return '';
  }
  let noProgress = false;
  if (_goalCycleLastKey && Number.isFinite(_goalRunStart) && Number.isFinite(_goalRunBest)) {
    if (_goalProgress.noteRun(_goalCycleLastKey, _goalRunStart, _goalRunBest, now)) {
      logQuestDecision(now, 'goal-no-progress', { label: _goalRunLabel, key: _goalCycleLastKey });
      noProgress = true;
    }
  }
  _goalRunStart = dist;
  _goalRunBest = dist;
  _goalRunLabel = label || '';
  _goalCycleLastKey = key;
  const kind = _goalCycle.observe(key);
  if (!kind) return noProgress ? 'no-progress' : '';
  logQuestDecision(now, 'goal-cycle', { kind, label: label || '', key });
  _goalCycle.resetAfterRecovery();
  return kind;
}
export const QUEST_APPROACH_BAN_MS = 15000;
let _questStopCause = '';
const EXIT_MEMORY_MAX_AREAS = 24;
const EXIT_MEMORY_MAX_PER_AREA = 8;
let _cachedMarkers = [];
let _cachedMarkersAt = 0;
let _cachedIcons = [];
let _cachedIconsAt = 0;
let _bossSeenFinalFormStep = '';
let _bossLastPos = null;
const _bossLastPosCell = { x: 0, y: 0 };
let _preCaravanStopSentStep = '';
let _preCaravanStopSentAt = 0;
let _qEpochX = NaN;
let _qEpochY = NaN;
let _qUnstuckUntil = 0;
let _qUnstuckDirX = 0;
let _qUnstuckDirY = 0;
let _wellPostBossAttempts = 0;
let _wellPostBossLastAt = 0;
let _wellPostBossStartedAt = 0;
let _wellPostBossDone = false;
let _clearTargetId = 0;
let _clearTargetSince = 0;
let _pickupFailId = 0;
let _pickupFailCount = 0;
let _pickupFailLastAt = 0;
let _wpOpenedId = 0;
let _wpOpenedAt = 0;
let _cachedItemEnts = [];
let _cachedItemEntsAt = 0;
let _cachedItemEntsArea = '';
let _cachedWorldObs = null;
let _cachedWorldObsTester = null;
let _cachedWorldObsAt = 0;
let _cachedWorldObsArea = '';
let _cachedWorldObsTargetX = NaN;
let _cachedWorldObsTargetY = NaN;
let _cachedBucketTarget = null;
let _cachedBucketAt = 0;
let _cachedBucketArea = '';
let _cachedExploreTarget = null;
let _cachedExploreAt = 0;
let _cachedExploreArea = '';
let _cachedExploreStepId = '';

export function clearQuestEngineMemoryCaches() {
  _cachedMarkers = [];
  _cachedMarkersAt = 0;
  _cachedIcons = [];
  _cachedIconsAt = 0;
  _cachedItemEnts = [];
  _cachedItemEntsAt = 0;
  _cachedItemEntsArea = '';
  _cachedWorldObs = null;
  _cachedWorldObsTester = null;
  _cachedWorldObsAt = 0;
  _cachedWorldObsArea = '';
  _cachedBucketTarget = null;
  _cachedBucketAt = 0;
  _cachedBucketArea = '';
  _cachedExploreTarget = null;
  _cachedExploreAt = 0;
  _cachedExploreArea = '';
  _cachedExploreStepId = '';
}
registerMemoryPressureClearer(clearQuestEngineMemoryCaches);

registerQuestResetHook(() => {
  _areaHops = [];
  _failedWaypointWarps.clear();
  _caravanStopSessionSends.clear();
  _pingPongHoldUntil = 0;
  _pingPongHoldArea = '';
  _givesItemMisses.clear();
  _bossFought.clear();
  _exitMemory.clear();
  _questGoalBans.clear();
  _questGoalStrikes.clear();
  _goalCycle.clear();
  _goalProgress.clear();
  _goalCycleLastKey = '';
  _goalRunStart = NaN;
  _goalRunBest = NaN;
  _goalRunLabel = '';
  resetCheckpointTravelRecord('');
  _cachedMarkers = [];
  _cachedMarkersAt = 0;
  _cachedIcons = [];
  _cachedIconsAt = 0;
  _bossSeenFinalFormStep = '';
  _bossLastPos = null;
  _preCaravanStopSentStep = '';
  _preCaravanStopSentAt = 0;
  _memorialGateWaitAt = 0;
  _activationWait.key = 0;
  _activationWait.since = 0;
  _noRoomWalk.key = '';
  _noRoomWalk.since = 0;
  _qEpochX = NaN;
  _qEpochY = NaN;
  _qUnstuckUntil = 0;
  _qUnstuckDirX = 0;
  _qUnstuckDirY = 0;
  _wellPostBossAttempts = 0;
  _wellPostBossLastAt = 0;
  _wellPostBossStartedAt = 0;
  _wellPostBossDone = false;
  _clearTargetId = 0;
  _clearTargetSince = 0;
  _pickupFailId = 0;
  _pickupFailCount = 0;
  _pickupFailLastAt = 0;
  _wpOpenedId = 0;
  _wpOpenedAt = 0;
  _cachedItemEnts = [];
  _cachedItemEntsAt = 0;
  _cachedItemEntsArea = '';
  _cachedWorldObs = null;
  _cachedWorldObsTester = null;
  _cachedWorldObsAt = 0;
  _cachedWorldObsArea = '';
  _cachedBucketTarget = null;
  _cachedBucketAt = 0;
  _cachedBucketArea = '';
  _cachedExploreTarget = null;
  _cachedExploreAt = 0;
  _cachedExploreArea = '';
  _cachedExploreStepId = '';
});

function getQuestMarkersCached(api, now) {
  if (!api || typeof api.getQuestMarkers !== 'function') return [];
  if (_cachedMarkersAt > 0 && now - _cachedMarkersAt < 400) return _cachedMarkers;
  try {
    const m = api.getQuestMarkers();
    _cachedMarkers = Array.isArray(m) ? m : [];
    _cachedMarkersAt = now;
  } catch (_) {
    _cachedMarkers = [];
  }
  return _cachedMarkers;
}

function getMinimapIconsCached(api, now) {
  if (!api || typeof api.getMinimapIcons !== 'function') return [];
  if (_cachedIconsAt > 0 && now - _cachedIconsAt < 400) return _cachedIcons;
  try {
    const ic = api.getMinimapIcons();
    _cachedIcons = Array.isArray(ic) ? ic : [];
    _cachedIconsAt = now;
  } catch (_) {
    _cachedIcons = [];
  }
  return _cachedIcons;
}

const QUEST_TILE_SCAN_OPTS = Object.freeze({ includeTileEntities: true, lightweight: true, includeBuffs: false });
const QUEST_ITEM_SCAN_OPTS = Object.freeze({
  type: 'Item',
  maxDistance: 180,
  includeTileEntities: true,
  lightweight: true,
  includeBuffs: false,
});
const QUEST_SUPPLEMENT_MS = 250;
const _questSeenScratch = new Set();

function _collectQuestExtras(out, list, seen) {
  if (!Array.isArray(list)) return;
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (!e) continue;
    const uid = e.address || e.id;
    if (uid) {
      if (seen.has(uid)) continue;
      seen.add(uid);
    }
    out.push(e);
  }
}

function gatherLiveQuestEntities(api, now = Date.now(), areaId = '') {
  if (typeof POE2Cache.getEntities !== 'function') {
    return api && typeof api.getEntities === 'function' ? api.getEntities() || [] : [];
  }
  const peeked =
    typeof POE2Cache.peekFrameEntities === 'function' ? POE2Cache.peekFrameEntities(QUEST_TILE_SCAN_OPTS) : null;
  if (peeked) return peeked;
  if (typeof POE2Cache.getSharedEntities !== 'function') {
    return POE2Cache.getEntities(QUEST_TILE_SCAN_OPTS) || [];
  }
  const base = POE2Cache.getSharedEntities() || [];
  const stale =
    _cachedItemEntsArea !== areaId || now < _cachedItemEntsAt || now - _cachedItemEntsAt >= QUEST_SUPPLEMENT_MS;
  if (stale) {
    const seen = _questSeenScratch;
    seen.clear();
    for (let i = 0; i < base.length; i++) {
      const e = base[i];
      const uid = e && (e.address || e.id);
      if (uid) seen.add(uid);
    }
    const extras = [];
    try {
      const tiles = POE2Cache.getEntities(QUEST_TILE_SCAN_OPTS) || [];
      _collectQuestExtras(extras, tiles, seen);
      if (tiles.length >= 128) _collectQuestExtras(extras, POE2Cache.getEntities(QUEST_ITEM_SCAN_OPTS) || [], seen);
    } catch (_) {}
    seen.clear();
    _cachedItemEnts = extras;
    _cachedItemEntsAt = now;
    _cachedItemEntsArea = areaId;
  }
  const items = _cachedItemEnts;
  if (!Array.isArray(items) || items.length === 0) return base;
  return base.concat(items);
}

function getApi() {
  return POE2Cache.getRawPOE2() || poe2 || null;
}

export function recordQuestTransition(fromAreaId, toAreaId, stepId, now) {
  if (!fromAreaId || !toAreaId || fromAreaId === toAreaId) return false;
  while (_areaHops.length > 0 && now - _areaHops[0].at > PINGPONG_WINDOW_MS) {
    _areaHops.shift();
  }
  _areaHops.push({ from: fromAreaId, to: toAreaId, at: now, stepId: stepId || '' });
  let sameStepPairCount = 0;
  for (let i = 0; i < _areaHops.length; i++) {
    const h = _areaHops[i];
    if (
      h.stepId === (stepId || '') &&
      ((h.from === fromAreaId && h.to === toAreaId) || (h.from === toAreaId && h.to === fromAreaId))
    ) {
      sameStepPairCount += 1;
    }
  }
  return sameStepPairCount >= PINGPONG_LIMIT;
}

export function detectCrossAreaPingPong(stepId, now) {
  let hops = 0;
  for (let i = 0; i < _areaHops.length; i++) {
    const h = _areaHops[i];
    if (now - h.at <= PINGPONG_WINDOW_MS && h.stepId === (stepId || '')) hops += 1;
  }
  return hops >= CROSS_PINGPONG_HOPS;
}

function getOrCreateFogCache(api, areaInfo) {
  if (!api || !areaInfo) return null;
  if (!Q.fogCache || Q.fogCacheAreaId !== areaInfo.areaId) {
    let w = 1024;
    let h = 1024;
    if (typeof api.getTerrainInfo === 'function') {
      try {
        const ti = api.getTerrainInfo();
        if (ti && Number(ti.width) > 0 && Number(ti.height) > 0) {
          w = Number(ti.width);
          h = Number(ti.height);
        }
      } catch (_) {}
    }
    Q.fogCache = new FogWalkCache(w, h);
    Q.fogCacheAreaId = String(areaInfo.areaId || '');
    _qEpochX = NaN;
    _qEpochY = NaN;
  }
  return Q.fogCache;
}

export function isCheckpointLit(e, areaId) {
  const st = Number(e?.checkpointState);
  if (Number.isFinite(st) && st >= 0 && st <= 2) return st >= 1;
  return Q.activatedCheckpoints.has(`${areaId}:${e?.id}`);
}

function isNearActivatedCheckpoint(entities, player, areaId) {
  if (!player || !areaId || !Q.unlockedWaypoints.has(areaId)) return false;
  if (!Array.isArray(entities)) return false;
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!e || !isValidServerEntityId(e.id) || e.isTargetable === false) continue;
    const hay = `${e.path || ''} ${e.name || ''} ${e.renderName || ''}`;
    if (!CHECKPOINT_NEAR_RX.test(hay)) continue;
    if (Math.max(Math.abs(player.gridX - e.gridX), Math.abs(player.gridY - e.gridY)) > 12) continue;
    if (isCheckpointLit(e, areaId)) return true;
  }
  return false;
}

function resetCheckpointTravelRecord(areaId) {
  _cpTravel.areaId = areaId;
  _cpTravel.fails = 0;
  _cpTravel.sentAt = 0;
  _cpTravel.x = 0;
  _cpTravel.y = 0;
}

function tryCheckpointQuickTravel(api, entities, player, areaId, now) {
  if (!player || !areaId) return false;
  if (_cpTravel.areaId !== areaId) resetCheckpointTravelRecord(areaId);
  if (_cpTravel.sentAt > 0) {
    if (now - _cpTravel.sentAt < CHECKPOINT_TRAVEL_FAIL_GRACE_MS) return true;
    const moved = Math.hypot(player.gridX - _cpTravel.x, player.gridY - _cpTravel.y);
    _cpTravel.sentAt = 0;
    if (moved < 20) _cpTravel.fails += 1;
    else _cpTravel.fails = 0;
  }
  if (_cpTravel.fails >= CHECKPOINT_TRAVEL_MAX_FAILS) return false;
  if (!isNearActivatedCheckpoint(entities, player, areaId)) return false;
  if (!sendCheckpointQuickTravel(api, 0, now, CHECKPOINT_TRAVEL_GAP_MS)) return false;
  _cpTravel.sentAt = now;
  _cpTravel.x = player.gridX;
  _cpTravel.y = player.gridY;
  return true;
}

function tryOpenBlockingPathDoor(api, player, entities, dx, dy, now) {
  if (!Array.isArray(entities) || !player) return false;
  const mag = Math.hypot(dx, dy);
  if (mag < 1e-3) return false;
  const ux = dx / mag;
  const uy = dy / mag;
  let best = null;
  let bestD = 18;
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!e || !isValidServerEntityId(e.id) || e.isTargetable === false) continue;
    if (e.isOpened === true || e.isOpen === true || e.isTransitioned === true) continue;
    if (e.entityType === 'Monster' || e.entityType === 'NPC' || e.entityType === 'Player') continue;
    const hay = `${e.path || ''} ${e.name || ''} ${e.renderName || ''}`;
    const isDoor = e.entityType === 'Door' || CLOSED_DOOR_RX.test(hay);
    if (!isDoor || _RX_H0.test(hay)) continue;
    const vx = e.gridX - player.gridX;
    const vy = e.gridY - player.gridY;
    const d = Math.hypot(vx, vy);
    if (d > bestD || d < 0.5) continue;
    if (d > 7 && (vx * ux + vy * uy) / d < 0.35) continue;
    bestD = d;
    best = e;
  }
  if (!best) return false;
  return sendQuestInteract(api, best, now, 650);
}

function buildQuestWalkContext(api, player, areaInfo, entities, gx, gy, now) {
  const fc = getOrCreateFogCache(api, areaInfo);
  if (fc) {
    if (!Number.isFinite(_qEpochX) || !Number.isFinite(_qEpochY)) {
      _qEpochX = player.gridX;
      _qEpochY = player.gridY;
    } else if (Math.hypot(player.gridX - _qEpochX, player.gridY - _qEpochY) >= 32) {
      _qEpochX = player.gridX;
      _qEpochY = player.gridY;
      fc.bumpEpoch();
    }
    if (typeof fc.sweepExpiredBarriers === 'function') fc.sweepExpiredBarriers(now);
  }
  const probeWalk = (x, y) =>
    typeof POE2Cache.isWalkableCached === 'function'
      ? Boolean(POE2Cache.isWalkableCached(x, y))
      : typeof api.isWalkable === 'function'
        ? Boolean(api.isWalkable(x, y))
        : true;
  const areaKey = String(areaInfo?.areaId || '');
  let worldObstacles = _cachedWorldObs;
  let obsTester = _cachedWorldObsTester;
  if (
    !worldObstacles ||
    !obsTester ||
    _cachedWorldObsArea !== areaKey ||
    !(Math.abs(_cachedWorldObsTargetX - gx) <= 4 && Math.abs(_cachedWorldObsTargetY - gy) <= 4) ||
    now < _cachedWorldObsAt ||
    now - _cachedWorldObsAt >= 350
  ) {
    worldObstacles = collectWorldObstacles(api, entities, {
      targetX: gx,
      targetY: gy,
      excludeRadius: 10,
      ignoreTownNpcs: isNonMapArea(areaInfo),
    });
    obsTester = createObstacleTester(worldObstacles);
    _cachedWorldObs = worldObstacles;
    _cachedWorldObsTester = obsTester;
    _cachedWorldObsAt = now;
    _cachedWorldObsArea = areaKey;
    _cachedWorldObsTargetX = gx;
    _cachedWorldObsTargetY = gy;
  }
  const nibReader = createTerrainNibbleReader(api);
  const obstacleAwareWalk = (cx, cy) => {
    const baseOk = fc ? fc.isWalkable(cx, cy, player.gridX, player.gridY, probeWalk) : probeWalk(cx, cy);
    if (!baseOk) return false;
    if (nibReader && nibReader.getNibble(cx, cy) < 2) return false;
    return obsTester.hardCount === 0 || !obsTester.isHardBlocked(cx, cy);
  };
  return { fc, probeWalk, worldObstacles, obsTester, nibReader, obstacleAwareWalk };
}

function commitQuestMove(band, mbPrio, lockPrio, label, dx, dy, now) {
  if (!goalArbiter.acquire(LOCK_SOURCE, band, label || 'quest', true)) return false;
  if (
    typeof POE2Cache.requestMovementLock === 'function' &&
    !POE2Cache.requestMovementLock(LOCK_SOURCE, 350, lockPrio)
  ) {
    goalArbiter.release(LOCK_SOURCE);
    return false;
  }
  MB.set(LOCK_SOURCE, mbPrio);
  Q.lastMoveAt = now;
  Q.isMoving = true;
  return sendSmoothMoveDir(dx, dy);
}

function carveQuestStuckBarrier(fc, player, gx, gy, now) {
  if (!fc || typeof fc.carveBarrier !== 'function') return false;
  const curWp = Q.currentPath[Q.currentPathIdx];
  const bdx = (curWp ? curWp.x : gx) - player.gridX;
  const bdy = (curWp ? curWp.y : gy) - player.gridY;
  const bMag = Math.hypot(bdx, bdy);
  if (bMag <= 1) return false;
  const bx = Math.round(player.gridX + (bdx / bMag) * 6);
  const by = Math.round(player.gridY + (bdy / bMag) * 6);
  if (Math.max(Math.abs(bx - Math.round(player.gridX)), Math.abs(by - Math.round(player.gridY))) <= 2) return false;
  fc.carveBarrier(`stuck:q:${Math.floor(bx / 4)}:${Math.floor(by / 4)}`, bx, by, 3, null, {
    owner: 'stuck',
    reason: 'quest-physical-stall',
    playerX: player.gridX,
    playerY: player.gridY,
    ttlMs: 15000,
    now,
  });
  return true;
}

const _qStallMon = new DisplacementStuckMonitor();
const _qStallProgress = createProgressCursor();
const _qGoToProgress = createProgressCursor();
let _qStallFlip = false;

export function resetQuestStallMonitorForTest() {
  _qStallMon.reset();
  _qStallFlip = false;
}

function handleQuestMoveStallV2(api, player, areaInfo, entities, gx, gy, ctx, band, mbPrio, lockPrio, now) {
  const { fc, obstacleAwareWalk } = ctx;
  const castRecently = now - (POE2Cache.lastRotationCastAt || 0) < 1200;
  const shelterHold = Boolean(POE2Cache.stormShelterZone);
  const inTownLike = Boolean(areaInfo && (areaInfo.isTown === true || areaInfo.isHideout === true));
  const sctx = stallCtx(POE2Cache.lastRotationCastAt, inTownLike, progressSince(_qStallProgress));
  const adv = observeStaged(_qStallMon, now, player.gridX, player.gridY, !castRecently && !shelterHold, sctx);
  if (!adv.stuck) return null;
  _qStallMon.commit(now, player.gridX, player.gridY);
  const curWp = Q.currentPath[Q.currentPathIdx];
  Q.unstuckCount += 1;
  Q.currentPath = [];
  Q.currentPathIdx = 0;
  logQuestDecision(now, 'stall', { stage: adv.stage, long: adv.long, disp: Math.round(adv.disp * 10) / 10 });
  if (adv.stage === 'town_portal' && !isNonMapArea(areaInfo) && !(Q.bossTargetId > 0)) {
    if (tryCheckpointQuickTravel(api, entities, player, String(areaInfo?.areaId || ''), now)) {
      Q.unstuckCount = 0;
      qLog('Stall ladder: warped to area waypoint via Checkpoint Quick Travel (0x0382)');
      return true;
    }
  }
  if (adv.stage === 'blacklist' || adv.stage === 'town_portal') carveQuestStuckBarrier(fc, player, gx, gy, now);
  if (tryOpenBlockingPathDoor(api, player, entities, gx - player.gridX, gy - player.gridY, now)) return true;
  _qStallFlip = !_qStallFlip;
  const perp = pickPerpendicularWalkableCell(
    obstacleAwareWalk,
    player.gridX,
    player.gridY,
    curWp ? curWp.x : gx,
    curWp ? curWp.y : gy,
    _qStallFlip
  );
  if (!perp.ok) return null;
  _qUnstuckDirX = perp.x - player.gridX;
  _qUnstuckDirY = perp.y - player.gridY;
  _qUnstuckUntil = now + 800;
  return commitQuestMove(band, mbPrio, lockPrio, 'unstuck', _qUnstuckDirX, _qUnstuckDirY, now);
}

function handleQuestMoveStuckWatchdog(api, player, areaInfo, entities, gx, gy, ctx, band, mbPrio, lockPrio, now) {
  return handleQuestMoveStallV2(api, player, areaInfo, entities, gx, gy, ctx, band, mbPrio, lockPrio, now);
}

function recomputeQuestRoute(api, player, areaInfo, entities, gx, gy, label, ctx, now) {
  const { fc, probeWalk, worldObstacles, nibReader } = ctx;
  Q.targetGridX = gx;
  Q.targetGridY = gy;
  Q.targetLabel = label || 'Quest Target';
  Q.lastRepathAt = now;
  Q.currentPath = [];
  Q.currentPathIdx = 0;

  const blockers = collectLiveQuestBlockers(entities, { ignoreTownNpcs: isNonMapArea(areaInfo) });

  let pts = null;
  const directDist = gridDist(player.gridX, player.gridY, gx, gy);
  if (typeof api.findPath === 'function' && directDist <= 260) {
    try {
      const nativePts =
        api.findPath.length === 2
          ? api.findPath(Math.round(gx), Math.round(gy))
          : api.findPath(Math.round(player.gridX), Math.round(player.gridY), Math.round(gx), Math.round(gy), 12000);
      if (Array.isArray(nativePts) && nativePts.length > 0 && nativePts.length <= 600) {
        const norm = nativePts.map((pt) => ({ x: Number(pt.x ?? pt.gridX), y: Number(pt.y ?? pt.gridY) }));
        const hasBarriers = Boolean(fc && typeof fc.hasBarriers === 'function' && fc.hasBarriers());
        const hitsDyn =
          (hasBarriers && fc.pathHitsBarrier(norm)) ||
          (ctx.obsTester.hardCount > 0 && ctx.obsTester.pathHitsHard(norm)) ||
          (nibReader && norm.length > 2 && !nibReader.pathHasClearance(norm, 2));
        if (!hitsDyn) pts = stringPullPath(norm, ctx.obstacleAwareWalk, 0, null, { bodyRadius: 1.5 });
      }
    } catch (_) {
      pts = null;
    }
  }
  if (!pts && fc) {
    const walkGrid = {
      width: fc.width,
      height: fc.height,
      isWalkable: (cx, cy) => fc.isWalkable(cx, cy, player.gridX, player.gridY, probeWalk),
      ...(nibReader ? { getClearance: (cx, cy) => nibReader.getNibble(cx, cy) } : {}),
    };
    const oct = findOctilePath(
      walkGrid,
      Math.round(player.gridX),
      Math.round(player.gridY),
      Math.round(gx),
      Math.round(gy),
      {
        allowPartial: true,
        questBlockers: blockers,
        worldObstacles,
        nearWallPenalty: 2.4,
        nearWallRadius: 2,
        bodyRadius: 1.5,
        minNibble: nibReader ? 2 : 1,
        escapeStartRadius: 6,
      }
    );
    if (Array.isArray(oct) && oct.length > 0) pts = oct;
  }
  if (pts && pts.length > 0) {
    Q.currentPath = pts;
    Q.currentPathIdx = 0;
  }
}

function questGoalKey(areaInfo, gx, gy) {
  return `${String(areaInfo?.areaId || '')}|${Math.round(gx / 8)}|${Math.round(gy / 8)}`;
}

export function isQuestGoalBanned(areaInfo, gx, gy, now) {
  const until = _questGoalBans.get(questGoalKey(areaInfo, gx, gy));
  return Boolean(until && until > now);
}

export const GATE_FLAG_ROWS = Object.freeze({
  GraveyardKey1Held: 4703,
  GraveyardKey2Held: 4704,
  GraveyardKeysUsed: 4705,
  BitterGuyTransformationConversationHad: 3110,
  BitterGuyDestroyed: 2980,
  RingOfTheCountHeld: 4706,
  RingOfTheCountUsed: 4707,
});
const _gateEnt = { metadata: '', x: 0, y: 0 };
const _gateOne = [_gateEnt];

export function appendLockedGateBlockers(out, entities, areaId, rowHas) {
  if (typeof rowHas !== 'function' || !Array.isArray(entities)) return out;
  const gates = CampaignMove.flagLockedGates();
  let inArea = false;
  for (let i = 0; i < gates.length; i++) if (!gates[i].area || gates[i].area === areaId) inArea = true;
  if (!inArea) return out;
  const has = (name) => {
    const row = GATE_FLAG_ROWS[name];
    return row !== undefined && rowHas(row);
  };
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!e || !Number.isFinite(Number(e.gridX)) || !Number.isFinite(Number(e.gridY))) continue;
    _gateEnt.metadata = String(e.path || e.metadata || '');
    if (_gateEnt.metadata.indexOf('Door') < 0) continue;
    _gateEnt.x = Math.round(Number(e.gridX));
    _gateEnt.y = Math.round(Number(e.gridY));
    const b = CampaignMove.lockedGateBlockers(_gateOne, has);
    for (let k = 0; k < b.length; k++) out.push(b[k]);
  }
  return out;
}

const _retreatPt = { x: 0, y: 0 };

let _npcWalkName = '';
let _npcWalkX = 0;
let _npcWalkY = 0;

function tryQuestNavGoTo(
  api,
  player,
  areaInfo,
  entities,
  gx,
  gy,
  label,
  band,
  mbPrio,
  lockPrio,
  now,
  obsTester = null
) {
  if (Q.settings.questNavGoTo !== true) return null;
  const key = questGoalKey(areaInfo, gx, gy);
  const bannedUntil = _questGoalBans.get(key);
  if (bannedUntil && bannedUntil > now) return false;
  let v;
  try {
    const blockers = collectLiveQuestBlockers(entities, { ignoreTownNpcs: isNonMapArea(areaInfo) });
    appendLockedGateBlockers(blockers, entities, String(areaInfo?.areaId || ''), liveFlagReader());
    v = navGoTo({ x: Math.round(gx), y: Math.round(gy), radius: 3 }, player, now, {
      moving: Q.isMoving,
      blockers,
      obstacles: obsTester,
      prio: mbPrio,
      progress: progressSince(_qGoToProgress),
    });
  } catch (_) {
    return null;
  }
  if (!v) return null;
  noteQuestGoalForCycle(key, now, label, gridDist(player.gridX, player.gridY, gx, gy));
  if (v.waitMs > 0 || v.status === 'arrived') questApproachHold(now);
  else if (v.status === 'move' && questApproachStalled(key, player, gx, gy, now)) {
    if (_questGoalBans.size >= 64) _questGoalBans.clear();
    _questGoalBans.set(key, now + QUEST_APPROACH_BAN_MS);
    logQuestDecision(now, 'approach-stall', { label: label || '', x: Math.round(gx), y: Math.round(gy) });
    navGoToReset();
    return false;
  }
  switch (v.status) {
    case 'move':
      Q.targetGridX = gx;
      Q.targetGridY = gy;
      Q.targetLabel = label || 'Quest Target';
      if (v.waitMs > 0) {
        if (Q.isMoving) {
          stopMovement();
          Q.isMoving = false;
        }
        return true;
      }
      if (tryOpenBlockingPathDoor(api, player, entities, v.x - player.gridX, v.y - player.gridY, now)) return true;
      {
        const s = questSteerAwayFromExits(areaInfo, player, gx, gy, v.x, v.y);
        const ok =
          !s.adjusted || typeof api.isWalkable !== 'function' || api.isWalkable(Math.round(s.x), Math.round(s.y));
        const tx = ok ? s.x : v.x;
        const ty = ok ? s.y : v.y;
        return commitQuestMove(band, mbPrio, lockPrio, label, tx - player.gridX, ty - player.gridY, now);
      }
    case 'arrived':
      if (gridDist(player.gridX, player.gridY, gx, gy) > 8) return null;
      _questGoalStrikes.delete(key);
      if (Q.isMoving) {
        stopMovement();
        Q.isMoving = false;
      }
      return true;
    case 'pending':
      return null;
    case 'stalled':
      logQuestDecision(now, 'stall', { stage: v.stage, via: 'navGoTo' });
      if (v.stage === 'town_portal' && !isNonMapArea(areaInfo) && !(Q.bossTargetId > 0)) {
        if (tryCheckpointQuickTravel(api, entities, player, String(areaInfo?.areaId || ''), now)) return true;
      }
      if (tryOpenBlockingPathDoor(api, player, entities, gx - player.gridX, gy - player.gridY, now)) return true;
      if (Number.isFinite(v.x) && Number.isFinite(v.y) && (v.x !== player.gridX || v.y !== player.gridY)) {
        return commitQuestMove(band, mbPrio, lockPrio, 'unstuck', v.x - player.gridX, v.y - player.gridY, now);
      }
      return null;
    case 'unreachable':
      if (_questGoalBans.size >= 64) _questGoalBans.clear();
      {
        const strikes = _questGoalStrikes.get(key) || 0;
        _questGoalBans.set(key, now + questGoalBanMs(strikes, Q.settings.escalatingGoalBans === true));
        if (_questGoalStrikes.size >= 64 && !_questGoalStrikes.has(key)) _questGoalStrikes.clear();
        _questGoalStrikes.set(key, strikes + 1);
      }
      logQuestDecision(now, 'goal-banned', { label: label || '', x: Math.round(gx), y: Math.round(gy) });
      if (_npcWalkName) npcUnreachableBackoff.noteUnreachable(_npcWalkName, _npcWalkX, _npcWalkY, now);
      navGoToReset();
      return false;
    default:
      return null;
  }
}

function moveTowardGrid(api, player, areaInfo, entities, gx, gy, label, band, now) {
  if (!api || !player || !Number.isFinite(gx) || !Number.isFinite(gy)) return false;
  if (now - Q.lastMoveAt < Math.max(60, Number(Q.settings.moveIntervalMs) || MOVE_THROTTLE_MS)) {
    return true;
  }

  const mbPrio = band <= GOAL_BANDS.SURVIVAL ? 1 : band;
  const lockPrio = band <= GOAL_BANDS.BOSS_SUBAREA ? 60 : 35;
  if (!MB.avail(LOCK_SOURCE, mbPrio, now)) return false;
  if (typeof POE2Cache.isMovementLocked === 'function' && POE2Cache.isMovementLocked(LOCK_SOURCE, lockPrio)) {
    return false;
  }
  const activeClaim = typeof POE2Cache.interactionClaim === 'function' ? POE2Cache.interactionClaim() : null;
  if (activeClaim && activeClaim.source && activeClaim.source !== LOCK_SOURCE) {
    return false;
  }

  const dist = gridDist(player.gridX, player.gridY, gx, gy);
  if (dist <= 4) {
    if (Q.isMoving) {
      stopMovement();
      Q.isMoving = false;
    }
    return true;
  }

  if (_qUnstuckUntil > now && (_qUnstuckDirX !== 0 || _qUnstuckDirY !== 0)) {
    return commitQuestMove(band, mbPrio, lockPrio, 'unstuck', _qUnstuckDirX, _qUnstuckDirY, now);
  }

  const ctx = buildQuestWalkContext(api, player, areaInfo, entities, gx, gy, now);
  const { fc, obsTester, obstacleAwareWalk } = ctx;

  if (obsTester.hardCount === 0) {
    const navRes = tryQuestNavGoTo(
      api,
      player,
      areaInfo,
      entities,
      gx,
      gy,
      label,
      band,
      mbPrio,
      lockPrio,
      now,
      obsTester
    );
    if (navRes !== null) return navRes;
  }

  const stuckRes = handleQuestMoveStuckWatchdog(
    api,
    player,
    areaInfo,
    entities,
    gx,
    gy,
    ctx,
    band,
    mbPrio,
    lockPrio,
    now
  );
  if (stuckRes !== null) return stuckRes;

  const remainingTail = Q.currentPath.length > Q.currentPathIdx ? Q.currentPath.slice(Q.currentPathIdx) : [];
  const pathBlockedNow =
    remainingTail.length > 0 &&
    ((fc && typeof fc.hasBarriers === 'function' && fc.hasBarriers() && fc.pathHitsBarrier(remainingTail)) ||
      (obsTester.hardCount > 0 && obsTester.pathHitsHard(remainingTail)));
  const needRepath =
    Q.currentPath.length === 0 ||
    Q.currentPathIdx >= Q.currentPath.length ||
    pathBlockedNow ||
    gridDist(Q.targetGridX, Q.targetGridY, gx, gy) > 18 ||
    now - Q.lastRepathAt >= (Number(Q.settings.repathIntervalMs) || 2500);

  if (needRepath) {
    recomputeQuestRoute(api, player, areaInfo, entities, gx, gy, label, ctx, now);
  }

  let aimX = gx;
  let aimY = gy;
  while (Q.currentPathIdx < Q.currentPath.length) {
    const wp = Q.currentPath[Q.currentPathIdx];
    const wd = gridDist(player.gridX, player.gridY, wp.x, wp.y);
    const nextWp = Q.currentPathIdx + 1 < Q.currentPath.length ? Q.currentPath[Q.currentPathIdx + 1] : null;
    const canSkipCorner =
      wd <= 4 ||
      (wd <= 10 &&
        (!nextWp ||
          bodyLineClear(
            obstacleAwareWalk,
            Math.floor(player.gridX),
            Math.floor(player.gridY),
            Math.floor(nextWp.x),
            Math.floor(nextWp.y),
            1.5
          )));
    if (canSkipCorner) {
      Q.currentPathIdx += 1;
    } else {
      aimX = wp.x;
      aimY = wp.y;
      break;
    }
  }

  const rawDx = aimX - player.gridX;
  const rawDy = aimY - player.gridY;
  if (Math.hypot(rawDx, rawDy) < 1e-3) return false;

  if (tryOpenBlockingPathDoor(api, player, entities, rawDx, rawDy, now)) {
    return true;
  }

  const steered = steerAroundLocalObstacles(obstacleAwareWalk, player.gridX, player.gridY, rawDx, rawDy, {
    probeDist: 6,
    bodyRadius: 1.5,
  });
  return commitQuestMove(band, mbPrio, lockPrio, label, steered.dx, steered.dy, now);
}

const _nearestHostile = { entity: null, dist: 0 };

function findNearestHostile(entities, player, radius) {
  if (!Array.isArray(entities) || !player) return null;
  let best = null;
  let bestDist = radius;
  const shelter = getActiveStormShelterZone(Date.now());
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!e || !isValidServerEntityId(e.id)) continue;
    if (e.entityType !== 'Monster') continue;
    if (shelter && !targetReachableFromShelter(shelter, e, 24)) continue;
    if (e.isAlive === false || e.isDead === true) continue;
    if (typeof e.healthCurrent === 'number' && e.healthCurrent <= 0) continue;
    if (e.isHostile === false || e.isTargetable === false) continue;
    if (isPassiveBoneWallEntity(e) || isEncounterDaemonEntity(e)) continue;
    const d = gridDist(player.gridX, player.gridY, e.gridX, e.gridY);
    if (d < bestDist) {
      bestDist = d;
      best = e;
    }
  }
  if (!best) return null;
  _nearestHostile.entity = best;
  _nearestHostile.dist = bestDist;
  return _nearestHostile;
}

export function isBossInPhaseOrIntro(boss, areaId, now) {
  if (!boss) return false;
  const immune = boss.isTargetable === false || boss.isHiddenMonster === true || boss.cannotBeDamaged === true;
  if (!immune) {
    if (Q.bossIntroKey) Q.bossIntroKey = '';
    return false;
  }
  const actName = String(boss.currentActionName || boss.actionSkillName || boss.animationName || '');
  const basicKind = classifyBossBasicActionId(boss.activeSkillId ?? boss.currentSkillId ?? 0);
  const isPhaseAct = BOSS_INTRO_ACTION_RX.test(actName) || basicKind === 'emerge' || basicKind.startsWith('stance_');
  if (!isPhaseAct) {
    if (Q.bossIntroKey) Q.bossIntroKey = '';
    return false;
  }

  const key = `${areaId}:${boss.renderName || boss.name || boss.id}`;
  if (Q.bossIntroKey !== key) {
    Q.bossIntroKey = key;
    Q.bossIntroUntil = now + BOSS_INTRO_MAX_WAIT_MS;
  }
  return now < Q.bossIntroUntil;
}

let _deathNoted = false;

function tickBand1Survival(api, player, entities, areaInfo, now) {
  const isDead =
    player.isAlive === false ||
    player.isDead === true ||
    (typeof player.healthCurrent === 'number' && player.healthCurrent <= 0);

  const lvl = Number(player.level) || 0;
  if (lvl > 0 && lvl !== Q.playerLevel) Q.playerLevel = lvl;
  if (!isDead) _deathNoted = false;
  if (isDead) {
    if (!_deathNoted && areaInfo && areaInfo.areaId) {
      _deathNoted = true;
      noteAreaDeath(Q.areaDeaths, areaInfo.areaId, Q.playerLevel, now);
      persistQuestProgress();
    }
    if (Q.isMoving) {
      stopMovement();
      Q.isMoving = false;
    }
    if (Q.bossTargetId > 0 && _bossLastPos && areaInfo && areaInfo.areaId) {
      noteBossFoughtDeath(areaInfo.areaId, Q.activeStepId, _bossLastPos.x, _bossLastPos.y, now);
    }
    Q.bossTargetId = 0;
    Q.bossTargetName = '';
    Q.bossFirstSeenAt = 0;
    Q.bossLastSeenAt = 0;
    Q.bossIntroKey = '';
    Q.bossIntroUntil = 0;
    _bossSeenFinalFormStep = '';
    _bossLastPos = null;
    Q.currentPath = [];
    Q.currentPathIdx = 0;
    Q.stuckAnchorAt = 0;
    _qUnstuckUntil = 0;
    setQuestState(QUEST_STATE.DEATH_RECOVERY, 'Dead - reviving at checkpoint', now);
    if (Q.settings.autoReviveOnDeath !== false && now - Q.lastReviveAt >= 2200) {
      const pkts = buildRevivePackets();
      for (let i = 0; i < pkts.length; i++) {
        sendPacketSafe(api, pkts[i]);
      }
      Q.lastReviveAt = now;
      qLog('Sent Checkpoint Revive packets (0x0077 + 0x018A)');
    }
    return true;
  }

  if (Q.settings.autoDodgeEnabled !== false && !isNonMapArea(areaInfo)) {
    POE2Cache.claimAutoDodgeHost(LOCK_SOURCE, 1500);
    if (POE2Cache.isAutoDodgeHost(LOCK_SOURCE)) {
      const dodged = runAutoDodge({
        enabled: true,
        mode: Q.bossTargetId > 0 ? 'boss' : 'rare',
        autoExecuteWalkEgress: false,
        scanForOverlayOnly: false,
      });
      if (dodged) {
        Q.lastDodgeAt = now;
        MB.gate('dodge', 1);
        return true;
      }
      if (executeStandaloneWalkEgress()) {
        Q.lastDodgeAt = now;
        return true;
      }
      if ((POE2Cache.dodgeRollUntil || 0) > now || Boolean(autoDodgeStatus()?.walkEgress)) {
        return true;
      }
      if (MB.getOwner() === 'dodge') MB.release('dodge');
      if (MB.getOwner() === 'walk_egress') MB.release('walk_egress');
    }
  } else if (POE2Cache.isAutoDodgeHost?.(LOCK_SOURCE)) {
    POE2Cache.releaseAutoDodgeHost?.(LOCK_SOURCE);
  }
  return false;
}

export function noteBossFoughtDeath(areaId, stepId, x, y, now) {
  if (!areaId || !stepId) return;
  _bossFought.set(`${areaId}|${stepId}`, { at: now, x, y, waitStart: 0 });
  logQuestDecision(now, 'boss-death-rearm-armed', { area: areaId, step: stepId });
}

export function tickBossRearmWait(api, player, entities, areaInfo, step, bossMatch, now) {
  if (!step || !areaInfo || !areaInfo.areaId || _bossFought.size === 0) return false;
  const key = `${areaInfo.areaId}|${step.id}`;
  const rec = _bossFought.get(key);
  if (!rec) return false;
  if (now - rec.at > BOSS_REARM_TTL_MS || (rec.waitStart > 0 && now - rec.waitStart > BOSS_REARM_MAX_WAIT_MS)) {
    _bossFought.delete(key);
    logQuestDecision(now, 'boss-rearm-expired', { step: step.id });
    return false;
  }
  if (!bossMatch && Q.bossTargetId > 0 && Q.bossFirstSeenAt > 0) {
    rec.waitStart = 0;
    return false;
  }
  if (bossMatch && bossMatch.entity.isTargetable !== false) {
    rec.waitStart = 0;
    return false;
  }
  let tx = bossMatch ? bossMatch.entity.gridX : rec.x;
  let ty = bossMatch ? bossMatch.entity.gridY : rec.y;
  let holdDist = BOSS_REARM_HOLD_DIST;
  const seal = arenaSealState(entities, player, { x: tx, y: ty });
  if (seal.sealedOut && seal.door) {
    tx = seal.door.gridX;
    ty = seal.door.gridY;
    holdDist = 12;
  }
  const d = gridDist(player.gridX, player.gridY, tx, ty);
  if (d > holdDist) {
    setQuestState(QUEST_STATE.FIGHTING_BOSS, `Returning to ${step.title} arena (re-arm)`, now);
    moveTowardGrid(api, player, areaInfo, entities, tx, ty, 'Boss arena (re-arm)', GOAL_BANDS.BOSS_SUBAREA, now);
    return true;
  }
  if (rec.waitStart === 0) rec.waitStart = now;
  if (Q.isMoving) {
    stopMovement();
    Q.isMoving = false;
  }
  setQuestState(
    QUEST_STATE.FIGHTING_BOSS,
    `Waiting for ${step.title} to re-arm (${Math.round((now - rec.waitStart) / 1000)}s)`,
    now
  );
  return true;
}

function tryBossArenaMechanic(api, player, areaInfo, entities, boss, step, now) {
  if (!step.arenaMechanicRx || !boss) return false;
  const hpCur = Number(boss.healthCurrent ?? 0);
  const hpMax = Number(boss.healthMax ?? 0);
  if (!(hpMax > 0) || hpCur <= 0) return false;
  const ratio = hpCur / hpMax;
  const thresholds = Array.isArray(step.arenaMechanicHpThresholds) ? step.arenaMechanicHpThresholds : [0.55, 0.25];
  const nearThreshold = thresholds.some((t) => ratio <= t && ratio >= Math.max(0.05, t - 0.14));
  if (!nearThreshold) return false;

  let bestMech = null;
  let bestDist = Infinity;
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!e || !isValidServerEntityId(e.id) || e.isTargetable === false) continue;
    const hay = `${e.path || ''} ${e.name || ''} ${e.renderName || ''}`;
    if (!step.arenaMechanicRx.test(hay)) continue;
    const d = gridDist(player.gridX, player.gridY, e.gridX, e.gridY);
    if (d < bestDist) {
      bestDist = d;
      bestMech = { entity: e, dist: d };
    }
  }
  if (!bestMech) return false;
  setQuestState(QUEST_STATE.INTERACTING_OBJECT, `Boss mechanic: ${bestMech.entity.renderName || 'Ballista'}`, now);
  if (!pointInsideShelter(getActiveStormShelterZone(now), bestMech.entity.gridX, bestMech.entity.gridY)) return false;
  if (bestMech.dist <= REACH.INTERACT_OBJECT) {
    return sendQuestInteract(api, bestMech.entity, now, 800);
  }
  return moveTowardGrid(
    api,
    player,
    areaInfo,
    entities,
    bestMech.entity.gridX,
    bestMech.entity.gridY,
    'Boss Ballista',
    GOAL_BANDS.BOSS_SUBAREA,
    now
  );
}

function tickBand2Boss(api, player, entities, areaInfo, step, now) {
  const bossMatch = findStepBoss(entities, player, step);
  if (tickBossRearmWait(api, player, entities, areaInfo, step, bossMatch, now)) return true;
  if (!bossMatch) {
    if (Q.bossTargetId > 0 && now - Q.bossFirstSeenAt > 1500) {
      const morphGraceMs =
        step.finalFormBossRx && _bossSeenFinalFormStep !== step.id
          ? Math.max(3500, Number(step.phaseMorphWaitMs) || 9000)
          : 1200;
      if (now - Q.bossLastSeenAt <= morphGraceMs) {
        if (step.finalFormBossRx && _bossSeenFinalFormStep !== step.id) {
          setQuestState(QUEST_STATE.FIGHTING_BOSS, `Waiting for ${step.title} phase transform...`, now);
          return true;
        }
        return false;
      }

      let stillAlive = false;
      let observedDeadBoss = false;
      for (let i = 0; i < entities.length; i++) {
        const e = entities[i];
        if (!e) continue;
        const isDeadEnt = e.isAlive === false || e.isDead === true || Number(e.healthCurrent ?? 1) <= 0;
        if (isDeadEnt) {
          if (isObservedBossDeath(e, Q.bossTargetId, step.bossRx)) observedDeadBoss = true;
          continue;
        }
        if (e.id === Q.bossTargetId) {
          stillAlive = true;
          break;
        }
        if (
          step.duoBoss === true &&
          step.bossRx &&
          step.bossRx.test(`${e.path || ''} ${e.name || ''} ${e.renderName || ''}`)
        ) {
          stillAlive = true;
          break;
        }
      }
      if (!stillAlive) {
        const dropOnGround = findGroundQuestItem(entities, player, step);
        const nearLastBoss =
          !_bossLastPos || gridDist(player.gridX, player.gridY, _bossLastPos.x, _bossLastPos.y) <= BOSS_NEAR_LAST_CELLS;
        const verdict = bossKillVerdict({
          observedDead: observedDeadBoss,
          dropOnGround: Boolean(dropOnGround),
          killFlag: stepKillFlagVerdict(step),
          nearLast: nearLastBoss,
          absentMs: now - Q.bossLastSeenAt,
        });
        if (verdict === 'wait') {
          setQuestState(QUEST_STATE.FIGHTING_BOSS, `${Q.bossTargetName || step.title} out of sight - waiting`, now);
          return false;
        }
        if (verdict !== 'clear') {
          logQuestDecision(now, 'boss-credit', { step: step.id, verdict });
          forgetBossRearm(areaInfo, step);
          const deadName = Q.bossTargetName || step.title;
          Q.killedBossKeys.add(step.id);
          Q.bossesKilledSession += 1;
          Q.bossTargetId = 0;
          Q.bossTargetName = '';
          Q.bossFirstSeenAt = 0;
          Q.bossLastSeenAt = 0;
          _bossSeenFinalFormStep = '';
          _bossLastPos = null;
          qLog(`Defeated campaign boss: ${deadName}`);
          if (!dropOnGround && !step.postCompleteAreaId && !step.npcRx && !step.itemRx) {
            markStepCompleted(step.id, 'boss-killed');
          } else {
            persistQuestProgress();
          }
        } else {
          Q.bossTargetId = 0;
          Q.bossTargetName = '';
          Q.bossFirstSeenAt = 0;
          Q.bossLastSeenAt = 0;
          _bossSeenFinalFormStep = '';
          _bossLastPos = null;
        }
      }
    }
    return false;
  }

  const boss = bossMatch.entity;
  const bossHay = `${boss.path || ''} ${boss.name || ''} ${boss.renderName || ''}`;
  if (step.finalFormBossRx && step.finalFormBossRx.test(bossHay)) {
    _bossSeenFinalFormStep = step.id;
  }
  Q.bossTargetId = boss.id;
  Q.bossTargetName = String(boss.renderName || boss.name || 'Boss');
  Q.bossLastSeenAt = now;
  _bossLastPosCell.x = boss.gridX;
  _bossLastPosCell.y = boss.gridY;
  _bossLastPos = _bossLastPosCell;
  if (Q.bossFirstSeenAt === 0) {
    Q.bossFirstSeenAt = now;
    noteBossEngaged(boss.gridX, boss.gridY, boss.id);
  }

  POE2Cache.requestMovementLock(LOCK_SOURCE, 400, 60);
  setQuestState(QUEST_STATE.FIGHTING_BOSS, `Fighting ${Q.bossTargetName} (${Math.round(bossMatch.dist)}u)`, now);

  if (isBossInPhaseOrIntro(boss, areaInfo.areaId, now)) {
    if (Q.isMoving) {
      stopMovement();
      Q.isMoving = false;
    }
    return true;
  }

  if (tryBossArenaMechanic(api, player, areaInfo, entities, boss, step, now)) {
    return true;
  }

  const engageRange = Math.max(18, Math.min(70, Number(Q.settings.bossEngageRange) || 38));
  const shelter = getActiveStormShelterZone(now);
  if (shelter) {
    if (!pointInsideShelter(shelter, player.gridX, player.gridY)) {
      moveTowardGrid(
        api,
        player,
        areaInfo,
        entities,
        shelter.x,
        shelter.y,
        'Storm shelter',
        GOAL_BANDS.BOSS_SUBAREA,
        now
      );
    } else if (Q.isMoving) {
      stopMovement();
      Q.isMoving = false;
    }
    if (targetReachableFromShelter(shelter, boss, engageRange))
      castCampaignAttack(api, player, boss, bossMatch.dist, now);
    return true;
  }
  if (lifeFlaskRetreatActive(POE2Cache, player)) {
    const rp = lifeFlaskRetreatPoint(player.gridX, player.gridY, boss.gridX, boss.gridY, _retreatPt);
    if (rp) {
      setQuestState(QUEST_STATE.FIGHTING_BOSS, 'Life flask empty: kiting away', now);
      moveTowardGrid(api, player, areaInfo, entities, rp.x, rp.y, 'Flask-empty retreat', GOAL_BANDS.BOSS_SUBAREA, now);
    } else if (Q.isMoving) {
      stopMovement();
      Q.isMoving = false;
    }
    if (bossMatch.dist <= engageRange) castCampaignAttack(api, player, boss, bossMatch.dist, now);
    return true;
  }
  if (bossMatch.dist > engageRange) {
    moveTowardGrid(
      api,
      player,
      areaInfo,
      entities,
      boss.gridX,
      boss.gridY,
      Q.bossTargetName,
      GOAL_BANDS.BOSS_SUBAREA,
      now
    );
  } else if (Q.settings.kiteBoss && bossMatch.dist < Math.max(14, engageRange - 14)) {
    const awayX = player.gridX + (player.gridX - boss.gridX);
    const awayY = player.gridY + (player.gridY - boss.gridY);
    moveTowardGrid(api, player, areaInfo, entities, awayX, awayY, 'Kite boss', GOAL_BANDS.BOSS_SUBAREA, now);
  } else if (Q.isMoving) {
    stopMovement();
    Q.isMoving = false;
  }

  castCampaignAttack(api, player, boss, bossMatch.dist, now);
  return true;
}

const EXPLORE_MARKER_EXCLUDE_RX = /\/Waypoint|\/Stash|HealingWell|TownPortal|MultiplexPortal/i;

function findExploreFromMarkers(api, player, step, now) {
  const markers = getQuestMarkersCached(api, now);
  let best = null;
  let bestDist = Infinity;
  for (let i = 0; i < markers.length; i++) {
    const m = markers[i];
    if (!m || !Number.isFinite(m.gridX) || !Number.isFinite(m.gridY)) continue;
    const mHay = `${m.path || ''} ${m.questId || ''} ${m.questName || ''} ${m.iconType || ''}`;
    if (EXPLORE_MARKER_EXCLUDE_RX.test(mHay) && m.hasQuestComponent !== true) continue;
    const matchesStep =
      m.hasQuestComponent === true ||
      Boolean(step && step.objectRx && step.objectRx.test(mHay)) ||
      Boolean(step && step.bossRx && step.bossRx.test(mHay)) ||
      Boolean(step && step.npcRx && step.npcRx.test(mHay)) ||
      Boolean(step && step.hudQuestRx && step.hudQuestRx.test(mHay));
    if (!matchesStep) continue;
    const d = gridDist(player.gridX, player.gridY, m.gridX, m.gridY);
    if (d > 12 && d < bestDist) {
      bestDist = d;
      best = { x: m.gridX, y: m.gridY, label: m.questName || m.questId || 'Quest Marker' };
    }
  }
  return best;
}

function findExploreFromIcons(api, player, step, now) {
  const icons = getMinimapIconsCached(api, now);
  for (let i = 0; i < icons.length; i++) {
    const ic = icons[i];
    if (!ic || ic.hidden || !Number.isFinite(ic.gridX) || !Number.isFinite(ic.gridY)) continue;
    if (typeof api.minimapIconDone === 'function' && ic.address && api.minimapIconDone(ic.address)) continue;
    const hay = `${ic.path || ''} ${ic.name || ''}`;
    if (EXPLORE_MARKER_EXCLUDE_RX.test(hay)) continue;
    const matchesStep =
      (step && step.objectRx && step.objectRx.test(hay)) ||
      (step && step.bossRx && step.bossRx.test(hay)) ||
      _RX_H1.test(hay);
    if (matchesStep && gridDist(player.gridX, player.gridY, ic.gridX, ic.gridY) > 14) {
      return { x: ic.gridX, y: ic.gridY, label: ic.name || 'Minimap Objective' };
    }
  }
  return null;
}

function findExploreFromUnexploredBucketsCached(api, player, areaId, now) {
  if (typeof api.getUnexploredBuckets !== 'function') return null;
  if (_cachedBucketArea === areaId && _cachedBucketAt > 0 && now >= _cachedBucketAt && now - _cachedBucketAt < 2500) {
    if (
      _cachedBucketTarget &&
      gridDist(player.gridX, player.gridY, _cachedBucketTarget.x, _cachedBucketTarget.y) >= 16
    ) {
      return _cachedBucketTarget;
    }
    return null;
  }
  _cachedBucketAt = now;
  _cachedBucketArea = areaId;
  _cachedBucketTarget = null;
  try {
    const buckets = api.getUnexploredBuckets(24);
    if (Array.isArray(buckets) && buckets.length > 0) {
      let best = null;
      let bestDist = Infinity;
      const step = buckets.length > 256 ? Math.ceil(buckets.length / 256) : 1;
      for (let i = 0; i < buckets.length; i += step) {
        const b = buckets[i];
        const bx = Number(b.gridX ?? b.x);
        const by = Number(b.gridY ?? b.y);
        if (!Number.isFinite(bx) || !Number.isFinite(by)) continue;
        const d = gridDist(player.gridX, player.gridY, bx, by);
        if (d >= 20 && d < bestDist) {
          bestDist = d;
          best = { x: bx, y: by, label: 'Unexplored Frontier' };
        }
      }
      _cachedBucketTarget = best;
      return best;
    }
  } catch (_) {}
  return null;
}

export function pickWalkableSweepTarget(api, player) {
  const canProbe = Boolean(api && typeof api.isWalkable === 'function');
  for (let k = 0; k < (canProbe ? 8 : 0); k++) {
    const ang = Q.exploreAngle + (k % 2 === 0 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 4);
    for (const r of [90, 60, 35]) {
      const ex = Math.round(player.gridX + Math.cos(ang) * r);
      const ey = Math.round(player.gridY + Math.sin(ang) * r);
      let ok;
      try {
        ok = ex >= 0 && ey >= 0 && Boolean(api.isWalkable(ex, ey));
      } catch (_) {
        ok = false;
      }
      if (ok) {
        Q.exploreAngle = ang;
        return { x: ex, y: ey, label: 'Explore Zone' };
      }
    }
  }
  if (canProbe) {
    Q.exploreAngle = (Q.exploreAngle + Math.PI / 2) % (Math.PI * 2);
    return { x: player.gridX, y: player.gridY, label: 'Explore Zone' };
  }
  return {
    x: player.gridX + Math.cos(Q.exploreAngle) * 90,
    y: player.gridY + Math.sin(Q.exploreAngle) * 90,
    label: 'Explore Zone',
  };
}

function findZoneExploreTarget(api, player, areaInfo, step, now = Date.now()) {
  const areaId = String(areaInfo?.areaId || '');
  const stepId = String(step?.id || '');
  if (
    _cachedExploreTarget &&
    _cachedExploreArea === areaId &&
    _cachedExploreStepId === stepId &&
    _cachedExploreAt > 0 &&
    now >= _cachedExploreAt &&
    now - _cachedExploreAt < 900 &&
    gridDist(player.gridX, player.gridY, _cachedExploreTarget.x, _cachedExploreTarget.y) > 16
  ) {
    return _cachedExploreTarget;
  }

  let chosen = findExploreFromMarkers(api, player, step, now);
  if (!chosen) chosen = findExploreFromIcons(api, player, step, now);

  if (!chosen && !isNonMapArea(areaInfo) && step?.bossRx && typeof api.getTgtLocations === 'function') {
    try {
      const hit = matchBossArenaTiles(api, { areaId });
      if (
        hit &&
        Number.isFinite(hit.gx) &&
        Number.isFinite(hit.gy) &&
        gridDist(player.gridX, player.gridY, hit.gx, hit.gy) > 16
      ) {
        chosen = { x: hit.gx, y: hit.gy, label: hit.label || 'TGT Boss Landmark' };
      }
    } catch (_) {}
  }

  if (!chosen) {
    chosen = findExploreFromUnexploredBucketsCached(api, player, areaId, now);
  }

  if (!chosen) chosen = pickWalkableSweepTarget(api, player);

  _cachedExploreTarget = chosen;
  _cachedExploreAt = now;
  _cachedExploreArea = areaId;
  _cachedExploreStepId = stepId;
  return chosen;
}

function syncNativeRadarGps(api, areaInfo, target) {
  if (Q.settings.driveNativeRadarGps === false || !api || typeof api.setRadarPaths !== 'function') return;
  if (!target || !Number.isFinite(target.x) || !Number.isFinite(target.y) || isNonMapArea(areaInfo)) {
    if (Q.lastRadarSig !== '') {
      Q.lastRadarSig = '';
      try {
        api.setRadarPaths([]);
      } catch (_) {}
    }
    return;
  }
  const gx = Math.round(target.x);
  const gy = Math.round(target.y);
  const sig = `${areaInfo.areaId}:${gx},${gy}`;
  if (sig === Q.lastRadarSig) return;
  Q.lastRadarSig = sig;
  try {
    api.setRadarPaths([{ gridX: gx, gridY: gy, label: target.label || Q.activeStepTitle || 'Quest' }]);
  } catch (_) {}
}

function findWaypointWithFallback(api, player, entities) {
  const native = findAreaWaypoint(api, player);
  if (native && isValidServerEntityId(native.id)) return native;
  if (!Array.isArray(entities)) return native;
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!e || !isValidServerEntityId(e.id) || e.isTargetable === false) continue;
    if (_RX_H2.test(`${e.path || ''} ${e.name || ''} ${e.renderName || ''}`)) {
      return e;
    }
  }
  return native;
}

function findTransitionWithFallback(api, currentAreaId, targetAreaId, player, entities) {
  const native = findMatchingAreaTransition(api, currentAreaId, targetAreaId, player);
  if (native && isValidServerEntityId(native.id)) {
    rememberAreaExit(currentAreaId, native.gridX, native.gridY, targetAreaId, native.renderName || native.name || '');
    return native;
  }
  if (!Array.isArray(entities)) return native;
  const targetLow = String(targetAreaId || '').toLowerCase();
  let match = null;
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!e || !isValidServerEntityId(e.id) || e.isTargetable === false) continue;
    const dest = String(e.destinationAreaId || '');
    if (!dest) continue;
    rememberAreaExit(currentAreaId, e.gridX, e.gridY, dest, e.renderName || e.name || '');
    if (!match && dest.toLowerCase() === targetLow) match = e;
  }
  return match || native;
}

export function rememberAreaExit(areaId, x, y, to, label) {
  if (!areaId || !to || !Number.isFinite(x) || !Number.isFinite(y)) return;
  let list = _exitMemory.get(areaId);
  if (!list) {
    if (_exitMemory.size >= EXIT_MEMORY_MAX_AREAS) {
      const oldest = _exitMemory.keys().next().value;
      _exitMemory.delete(oldest);
    }
    list = [];
    _exitMemory.set(areaId, list);
  }
  const toLow = String(to).toLowerCase();
  for (let i = 0; i < list.length; i++) {
    if (list[i].to.toLowerCase() === toLow && Math.abs(list[i].x - x) <= 8 && Math.abs(list[i].y - y) <= 8) {
      list[i].x = x;
      list[i].y = y;
      return;
    }
  }
  if (list.length >= EXIT_MEMORY_MAX_PER_AREA) list.shift();
  list.push({ x, y, to: String(to), label: String(label || '') });
}

export function recallAreaExit(areaId, to, player) {
  const list = _exitMemory.get(areaId);
  if (!list || !to) return null;
  const toLow = String(to).toLowerCase();
  let best = null;
  let bestD = Infinity;
  for (let i = 0; i < list.length; i++) {
    if (list[i].to.toLowerCase() !== toLow) continue;
    const d = player ? gridDist(player.gridX, player.gridY, list[i].x, list[i].y) : 0;
    if (d < bestD) {
      bestD = d;
      best = list[i];
    }
  }
  return best;
}

function executeWaypointHop(api, player, areaInfo, entities, currentAreaId, hop, step, now) {
  const wp = findWaypointWithFallback(api, player, entities);
  if (!wp) {
    if (!isNonMapArea(areaInfo) && tryCheckpointQuickTravel(api, entities, player, currentAreaId, now)) {
      return true;
    }
    const explore = findZoneExploreTarget(api, player, areaInfo, step, now);
    return moveTowardGrid(
      api,
      player,
      areaInfo,
      entities,
      explore.x,
      explore.y,
      'Find Waypoint',
      GOAL_BANDS.PROGRESSION,
      now
    );
  }

  const d = gridDist(player.gridX, player.gridY, wp.gridX, wp.gridY);
  if (d > 150 && !isNonMapArea(areaInfo) && tryCheckpointQuickTravel(api, entities, player, currentAreaId, now)) {
    return true;
  }
  const wpCloseReach = Math.min(REACH.WAYPOINT_ACTIVATE, 10);
  if (d > wpCloseReach) {
    return moveTowardGrid(
      api,
      player,
      areaInfo,
      entities,
      wp.gridX,
      wp.gridY,
      `Waypoint -> ${hop.to}`,
      GOAL_BANDS.PROGRESSION,
      now
    );
  }
  if (Q.isMoving) {
    stopMovement();
    Q.isMoving = false;
  }
  const hash16 = resolveAreaHash16(hop.to, Q.learnedAreaHashes);
  const wpFailKey = `${currentAreaId}->${hop.to}`;
  const failRec = _failedWaypointWarps.get(wpFailKey);
  if (failRec && failRec.sentAt > 0) {
    if (now >= failRec.sentAt && now - failRec.sentAt < WAYPOINT_FAIL_GRACE_MS) return true;
    failRec.sentAt = 0;
    failRec.fails += 1;
    failRec.until = failRec.fails >= 3 ? now + 25000 : 0;
  }
  const wpBlacklisted = Boolean(failRec && failRec.until > now);
  const prevFails = failRec && failRec.until > 0 && failRec.until <= now ? 0 : failRec ? failRec.fails : 0;

  if (hash16 > 0 && !wpBlacklisted && prevFails >= 1) {
    const shortWalk = planWorldRoute(currentAreaId, hop.to, { preferWaypoint: false });
    const firstWalkHop = shortWalk && shortWalk.reachable && shortWalk.steps && shortWalk.steps[0];
    if (firstWalkHop && firstWalkHop.kind === 'area_transition' && shortWalk.steps.length <= 2) {
      if (_wpOpenedId === wp.id && _wpOpenedAt > 0) {
        sendPacketSafe(api, buildCloseUiPacket(UI_PANEL_KIND.WORLD_PANEL));
        _wpOpenedId = 0;
        _wpOpenedAt = 0;
      }
      return executeTravelHop(
        api,
        player,
        areaInfo,
        entities,
        { kind: 'transition', to: firstWalkHop.toAreaId },
        step,
        now
      );
    }
    if (_wpOpenedId !== wp.id || now - _wpOpenedAt > 4000) {
      if (sendQuestInteract(api, wp, now)) {
        _wpOpenedId = wp.id;
        _wpOpenedAt = now;
      }
      return true;
    }
    if (now - _wpOpenedAt < 600) {
      return true;
    }
  }
  if (hash16 > 0 && !wpBlacklisted && now - Q.lastWaypointTravelAt >= 1600) {
    const pkt = buildWaypointTravelPacket(hash16, wp.id, false);
    if (pkt && sendPacketSafe(api, pkt)) {
      Q.lastWaypointTravelAt = now;
      _failedWaypointWarps.set(wpFailKey, { fails: prevFails, until: 0, sentAt: now });
      logQuestDecision(now, 'waypoint-send', { to: hop.to, attempt: prevFails + 1, panel: _wpOpenedId === wp.id });
      qLog(`Waypoint travel -> ${hop.to} (0x${hash16.toString(16)})`);
      return true;
    }
  }
  if (hash16 <= 0 || wpBlacklisted) {
    if (_wpOpenedId === wp.id && _wpOpenedAt > 0) {
      sendPacketSafe(api, buildCloseUiPacket(UI_PANEL_KIND.WORLD_PANEL));
      _wpOpenedId = 0;
      _wpOpenedAt = 0;
    }
    const walkRoute = planWorldRoute(currentAreaId, hop.to, { preferWaypoint: false });
    const walkHop = walkRoute && walkRoute.reachable && walkRoute.steps && walkRoute.steps[0];
    if (walkHop && walkHop.kind === 'area_transition' && walkHop.toAreaId) {
      return executeTravelHop(api, player, areaInfo, entities, { kind: 'transition', to: walkHop.toAreaId }, step, now);
    }
    return false;
  }
  return true;
}

function isA2PerennialKingSlain() {
  if (Q.questFlagA2KingSlain === 1) return true;
  if (Q.questFlagA2KingSlain === 0) return false;
  return Q.completedStepIds.has('a2_dreadnought_jamanra');
}

function approachAndTakeExit(api, player, areaInfo, entities, exit, label, now) {
  const d = gridDist(player.gridX, player.gridY, exit.gridX, exit.gridY);
  if (d > 8) {
    return moveTowardGrid(api, player, areaInfo, entities, exit.gridX, exit.gridY, label, GOAL_BANDS.PROGRESSION, now);
  }
  const cheb = Math.max(Math.abs(player.gridX - exit.gridX), Math.abs(player.gridY - exit.gridY));
  const interacted = sendQuestInteract(api, exit, now);
  if (cheb > 5) {
    moveTowardGrid(api, player, areaInfo, entities, exit.gridX, exit.gridY, label, GOAL_BANDS.PROGRESSION, now);
    return true;
  }
  if (Q.isMoving) {
    stopMovement();
    Q.isMoving = false;
  }
  return interacted;
}

function shouldUseDeadEndTownPortal(currentAreaId, hop, step, localWpNear) {
  if (Q.settings.autoTownPortalReturn === false || !DEAD_END_PORTAL_AREAS.has(currentAreaId)) return false;
  if (hop.kind === 'caravan') return false;
  const stepAreaId = String(step?.areaId || '');
  return (
    _RX_H3.test(hop.to) ||
    isNonMapArea(hop.to) ||
    _RX_H3.test(stepAreaId) ||
    isNonMapArea(stepAreaId) ||
    (hop.kind === 'waypoint' && !localWpNear)
  );
}

export function shouldPortalInsteadOfSweep(explore, hop, areaInfo) {
  return Boolean(
    explore && explore.label === 'Explore Zone' && _RX_H3.test(String(hop?.to || '')) && !isNonMapArea(areaInfo)
  );
}

function executeTravelHop(api, player, areaInfo, entities, hop, step, now) {
  if (!hop) return false;
  const currentAreaId = String(areaInfo.areaId || '');
  const localWp = hop.kind === 'waypoint' ? findWaypointWithFallback(api, player, entities) : null;
  const localWpNear = Boolean(localWp && gridDist(player.gridX, player.gridY, localWp.gridX, localWp.gridY) <= 100);
  const useDeadEndPortal = shouldUseDeadEndTownPortal(currentAreaId, hop, step, localWpNear);
  const effectiveKind = useDeadEndPortal ? 'portal' : hop.kind;
  setQuestState(QUEST_STATE.TRAVELING_WORLD, `Travel (${effectiveKind}): ${currentAreaId} -> ${hop.to}`, now);

  if (effectiveKind === 'caravan' || (currentAreaId === 'G2_town' && resolveCaravanStopRow(hop.to) >= 0)) {
    const stopRow = Number.isInteger(hop.stopRow) ? hop.stopRow : resolveCaravanStopRow(hop.to);
    const caravanKey = `${currentAreaId}:${stopRow}`;
    const sameKey = Q.lastCaravanStopKey === caravanKey;
    const sessionRec = _caravanStopSessionSends.get(caravanKey);
    const sessionSends = sessionRec ? sessionRec.sends : 0;
    const canSendStop =
      sessionSends < CARAVAN_STOP_SESSION_MAX_SENDS &&
      (sameKey
        ? (Q.lastCaravanStopSends || 0) < CARAVAN_STOP_MAX_SENDS &&
          (now < Q.lastCaravanAt || now - Q.lastCaravanAt >= CARAVAN_STOP_RETRY_MS)
        : now - Q.lastCaravanAt >= 1800);
    if (stopRow >= 0 && canSendStop) {
      const pkt = buildCaravanStopPacket(stopRow);
      if (pkt && sendPacketSafe(api, pkt)) {
        Q.lastCaravanAt = now;
        Q.lastCaravanStopSends = sameKey ? (Q.lastCaravanStopSends || 0) + 1 : 1;
        Q.lastCaravanStopKey = caravanKey;
        _caravanStopSessionSends.set(caravanKey, { sends: sessionSends + 1, to: hop.to });
        logQuestDecision(now, 'caravan-stop', { row: stopRow, to: hop.to, sessionSends: sessionSends + 1 });
        qLog(`Caravan stop ${stopRow} -> ${hop.to}${sameKey ? ' (retry)' : ''}`);
        return true;
      }
    }
    const rampAnchor = isA2PerennialKingSlain() ? CARAVAN_RAMPS.side : CARAVAN_RAMPS.council;
    const exit = findTransitionWithFallback(api, currentAreaId, hop.to, player, entities);
    if (exit) {
      return approachAndTakeExit(api, player, areaInfo, entities, exit, `Caravan exit -> ${hop.to}`, now);
    }
    return moveTowardGrid(
      api,
      player,
      areaInfo,
      entities,
      rampAnchor.x,
      rampAnchor.y,
      'Caravan Ramp',
      GOAL_BANDS.PROGRESSION,
      now
    );
  }

  if (
    effectiveKind === 'boat' ||
    (currentAreaId === 'G4_town' && effectiveKind !== 'portal' && resolveAreaHash16(hop.to, Q.learnedAreaHashes) <= 0)
  ) {
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      if (!e || !isValidServerEntityId(e.id) || e.isTargetable === false) continue;
      if (_RX_H4.test(`${e.path || ''} ${e.name || ''} ${e.renderName || ''}`)) {
        if (gridDist(player.gridX, player.gridY, e.gridX, e.gridY) <= REACH.TALK) {
          return sendQuestInteract(api, e, now);
        }
        return moveTowardGrid(
          api,
          player,
          areaInfo,
          entities,
          e.gridX,
          e.gridY,
          `Makoru Sail -> ${hop.to}`,
          GOAL_BANDS.PROGRESSION,
          now
        );
      }
    }
    if (effectiveKind === 'boat') {
      const explore = findZoneExploreTarget(api, player, areaInfo, step, now);
      return moveTowardGrid(
        api,
        player,
        areaInfo,
        entities,
        explore.x,
        explore.y,
        `Find Makoru -> ${hop.to}`,
        GOAL_BANDS.PROGRESSION,
        now
      );
    }
  }

  if (effectiveKind === 'waypoint') {
    return executeWaypointHop(api, player, areaInfo, entities, currentAreaId, hop, step, now);
  }

  if (effectiveKind === 'portal') {
    let portal = null;
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      if (!e || !isValidServerEntityId(e.id) || e.isTargetable === false) continue;
      if (TOWN_PORTAL_RX.test(`${e.path || ''} ${e.name || ''} ${e.renderName || ''}`)) {
        portal = e;
        break;
      }
    }
    if (portal) {
      if (gridDist(player.gridX, player.gridY, portal.gridX, portal.gridY) <= REACH.INTERACT_OBJECT) {
        return sendQuestInteract(api, portal, now);
      }
      return moveTowardGrid(
        api,
        player,
        areaInfo,
        entities,
        portal.gridX,
        portal.gridY,
        'Town Portal',
        GOAL_BANDS.PROGRESSION,
        now
      );
    }
    if (now - Q.lastPortalAt >= 2600) {
      if (sendPacketSafe(api, buildOpenPortalPacket())) {
        Q.lastPortalAt = now;
        qLog(`Opened Town Portal -> ${hop.to}`);
        return true;
      }
    }
    return true;
  }

  const exit = findTransitionWithFallback(api, currentAreaId, hop.to, player, entities);
  if (exit) {
    syncNativeRadarGps(api, areaInfo, { x: exit.gridX, y: exit.gridY, label: `Exit -> ${hop.to}` });
    return approachAndTakeExit(api, player, areaInfo, entities, exit, `Exit -> ${hop.to}`, now);
  }

  if (tryRememberedExit(api, player, areaInfo, entities, currentAreaId, hop, now)) return true;
  logQuestDecision(now, 'exit-search', { to: hop.to });
  const explore = findZoneExploreTarget(api, player, areaInfo, step, now);
  if (shouldPortalInsteadOfSweep(explore, hop, areaInfo)) {
    logQuestDecision(now, 'exit-search-town-portal', { to: hop.to });
    return executeTravelHop(api, player, areaInfo, entities, { kind: 'portal', to: hop.to }, step, now);
  }
  const inArea = findInAreaEntryTransition(api, player, explore.x, explore.y, Q.interactedObjectIds, 45);
  if (inArea && !Q.interactedObjectIds.has(inArea.id)) {
    if (gridDist(player.gridX, player.gridY, inArea.gridX, inArea.gridY) <= REACH.INTERACT_OBJECT) {
      Q.interactedObjectIds.add(inArea.id);
      return sendQuestInteract(api, inArea, now);
    }
    return moveTowardGrid(
      api,
      player,
      areaInfo,
      entities,
      inArea.gridX,
      inArea.gridY,
      'In-Area Transition',
      GOAL_BANDS.PROGRESSION,
      now
    );
  }

  syncNativeRadarGps(api, areaInfo, explore);
  setQuestState(QUEST_STATE.EXPLORING_ZONE, `Searching for exit -> ${hop.to}`, now);
  return moveTowardGrid(
    api,
    player,
    areaInfo,
    entities,
    explore.x,
    explore.y,
    `Find exit ${hop.to}`,
    GOAL_BANDS.PROGRESSION,
    now
  );
}

function tryRememberedExit(api, player, areaInfo, entities, currentAreaId, hop, now) {
  const remembered = recallAreaExit(currentAreaId, hop.to, player);
  if (remembered && gridDist(player.gridX, player.gridY, remembered.x, remembered.y) > 10) {
    logQuestDecision(now, 'exit-memory', { to: hop.to, x: Math.round(remembered.x), y: Math.round(remembered.y) });
    setQuestState(QUEST_STATE.TRAVELING_WORLD, `Remembered exit -> ${hop.to}`, now);
    return moveTowardGrid(
      api,
      player,
      areaInfo,
      entities,
      remembered.x,
      remembered.y,
      `Exit (memory) -> ${hop.to}`,
      GOAL_BANDS.PROGRESSION,
      now
    );
  }
  if (remembered) {
    const list = _exitMemory.get(currentAreaId);
    if (list) list.splice(list.indexOf(remembered), 1);
  }
  return false;
}

function tryCaravanTravelStep(api, player, areaInfo, entities, questMarkers, step, now) {
  if (step.stepKind !== STEP_KIND.CARAVAN_TRAVEL || areaInfo.areaId !== 'G2_town') return false;

  if (step.preObjectCaravanStopAreaId && step.objectRx) {
    const objDone = (Number(Q.stepProgressCounts[step.id]) || 0) >= 1;
    if (!objDone) {
      const preRow = resolveCaravanStopRow(step.preObjectCaravanStopAreaId);
      const retryPreStop =
        _preCaravanStopSentStep !== step.id || (_preCaravanStopSentAt > 0 && now - _preCaravanStopSentAt >= 9000);
      if (retryPreStop && preRow >= 0 && now - Q.lastCaravanAt >= 1800) {
        const prePkt = buildCaravanStopPacket(preRow);
        if (prePkt && sendPacketSafe(api, prePkt)) {
          Q.lastCaravanAt = now;
          _preCaravanStopSentStep = step.id;
          _preCaravanStopSentAt = now;
          qLog(`Sent pre-object CaravanStop(${preRow}) -> ${step.preObjectCaravanStopAreaId}`);
          return true;
        }
      }
      if (tryQuestObjectStep(api, player, areaInfo, entities, step, now)) return true;
      setQuestState(QUEST_STATE.INTERACTING_OBJECT, 'Waiting for Sandstorm Caravan arrival / Horn...', now);
      return true;
    }
  }

  const npcMatch = findStepNpc(api, entities, player, step, questMarkers, false);
  if (npcMatch && npcMatch.hasMarker && Q.lastTalkedNpcId !== npcMatch.entity.id) {
    if (npcMatch.dist <= REACH.TALK) {
      Q.lastTalkedNpcId = npcMatch.entity.id;
      Q.lastTalkedNpcAt = now;
      Q.lastTalkedStepId = step.id;
      Q.npcsTalkedSession += 1;
      setQuestState(QUEST_STATE.TALKING_NPC, `Talking to ${npcMatch.entity.renderName || 'NPC'}`, now);
      sendQuestInteract(api, npcMatch.entity, now);
      return true;
    }
    setQuestState(QUEST_STATE.APPROACHING_TARGET, `Walking to ${npcMatch.entity.renderName || 'NPC'}`, now);
    moveTowardGrid(
      api,
      player,
      areaInfo,
      entities,
      npcMatch.entity.gridX,
      npcMatch.entity.gridY,
      'Caravan NPC',
      GOAL_BANDS.ENGAGED_MECH,
      now
    );
    return true;
  }
  if (!step.caravanStopAreaId) return false;
  const stopRow = resolveCaravanStopRow(step.caravanStopAreaId);
  executeTravelHop(
    api,
    player,
    areaInfo,
    entities,
    { kind: 'caravan', to: step.caravanStopAreaId, stopRow },
    step,
    now
  );
  return true;
}

function trySummonAndTalkStep(api, player, areaInfo, entities, questMarkers, step, isTurnIn, now) {
  if (step.stepKind !== STEP_KIND.SUMMON_AND_TALK || isTurnIn) return false;
  const npcMatch = findStepNpc(api, entities, player, step, questMarkers, false);
  if (npcMatch) {
    if (npcMatch.dist <= REACH.TALK) {
      Q.lastTalkedNpcId = npcMatch.entity.id;
      Q.lastTalkedNpcAt = now;
      Q.lastTalkedStepId = step.id;
      Q.npcsTalkedSession += 1;
      const spec = getSummonSpec(step.summonId);
      if (spec && spec.postTalkDelayMs) {
        Q.blockerWaitUntil = now + spec.postTalkDelayMs;
        Q.blockerWaitAreaId = areaInfo.areaId;
      }
      setQuestState(QUEST_STATE.TALKING_NPC, `Talking to summoned ${npcMatch.entity.renderName || 'Ally'}`, now);
      sendQuestInteract(api, npcMatch.entity, now);
      return true;
    }
    setQuestState(QUEST_STATE.APPROACHING_TARGET, `Approaching ${npcMatch.entity.renderName || 'Ally'}`, now);
    moveTowardGrid(
      api,
      player,
      areaInfo,
      entities,
      npcMatch.entity.gridX,
      npcMatch.entity.gridY,
      'Summoned Ally',
      GOAL_BANDS.ENGAGED_MECH,
      now
    );
    return true;
  }
  const pointMatch = findStepQuestObject(api, entities, player, step);
  if (!pointMatch) return false;
  syncNativeRadarGps(api, areaInfo, {
    x: pointMatch.entity.gridX,
    y: pointMatch.entity.gridY,
    label: 'Summon Point',
  });
  if (pointMatch.dist <= REACH.INTERACT_OBJECT) {
    if (sendQuestInteract(api, pointMatch.entity, now)) {
      const spec = getSummonSpec(step.summonId);
      Q.interactedObjectIds.add(pointMatch.entity.id);
      Q.summonSpecId = step.summonId || '';
      Q.summonWaitUntil = now + (spec ? spec.emergeMs : 2800);
      setQuestState(QUEST_STATE.WAITING_SUMMON, 'Summoning ally...', now);
      qLog(`Activated summon point (${step.summonId || step.id})`);
    }
    return true;
  }
  setQuestState(QUEST_STATE.APPROACHING_TARGET, 'Approaching Summon Point', now);
  moveTowardGrid(
    api,
    player,
    areaInfo,
    entities,
    pointMatch.entity.gridX,
    pointMatch.entity.gridY,
    'Summon Point',
    GOAL_BANDS.ENGAGED_MECH,
    now
  );
  return true;
}

function tryNpcOrGateStep(api, player, areaInfo, entities, questMarkers, plan, isTurnIn, now) {
  const step = plan.step;
  const allowNpc =
    step.stepKind === STEP_KIND.TALK_NPC || isTurnIn || (step.npcRx && !findStepBoss(entities, player, step));
  if (!allowNpc) return false;

  if (step.id === 'a1_cemetery_lachlann' && step.objectRx) {
    const gate = findStepQuestObject(api, entities, player, step);
    if (gate && countHeldItemsMatching(/GraveyardKey|Memorial Key|DravenKey|AsiniaKey/i, plan.heldItems) >= 2) {
      if (gate.dist > MEMORIAL_GATE_APPROACH) {
        _memorialGateWaitAt = 0;
        setQuestState(QUEST_STATE.APPROACHING_TARGET, 'Approaching Memorial Gate (2 Keys)', now);
        moveTowardGrid(
          api,
          player,
          areaInfo,
          entities,
          gate.entity.gridX,
          gate.entity.gridY,
          'Memorial Gate',
          GOAL_BANDS.ENGAGED_MECH,
          now
        );
        return true;
      }
      Q.interactedObjectIds.add(gate.entity.id);
      if (!_memorialGateWaitAt || now < _memorialGateWaitAt) _memorialGateWaitAt = now;
      if (now - _memorialGateWaitAt < MEMORIAL_GATE_SETTLE_MS) {
        if (Q.isMoving) {
          stopMovement();
          Q.isMoving = false;
        }
        setQuestState(QUEST_STATE.WAITING_BLOCKER, 'Memorial Gate: waiting for proximity unlock', now);
        logQuestDecision(now, 'memorial-gate-wait', { dist: Math.round(gate.dist) });
        return true;
      }
    }
  }

  const npcMatch = findStepNpc(api, entities, player, step, questMarkers, isTurnIn);
  if (!npcMatch) return false;
  syncNativeRadarGps(api, areaInfo, {
    x: npcMatch.entity.gridX,
    y: npcMatch.entity.gridY,
    label: npcMatch.entity.renderName || 'Quest NPC',
  });
  const npcName = npcMatch.entity.renderName || 'NPC';
  if (
    npcMatch.dist > REACH.TALK &&
    npcUnreachableBackoff.isBackedOff(npcName, npcMatch.entity.gridX, npcMatch.entity.gridY, now)
  ) {
    setQuestState(QUEST_STATE.WAITING_BLOCKER, `${npcName} unreachable: backing off`, now);
    return false;
  }
  if (npcMatch.dist <= REACH.TALK) {
    npcUnreachableBackoff.clear(npcName, npcMatch.entity.gridX, npcMatch.entity.gridY);
    const canClearWithoutFlag =
      step.stepKind === STEP_KIND.TALK_NPC &&
      !step.itemRx &&
      !step.objectRx &&
      !step.nextAreaId &&
      Q.lastTalkedNpcId === npcMatch.entity.id &&
      Q.lastTalkedStepId === step.id &&
      now - Q.lastTalkedNpcAt > 4500 &&
      !npcMatch.hasMarker &&
      !(step.requiresItemRx && countHeldItemsMatching(step.requiresItemRx, plan.heldItems) > 0) &&
      !(step.givesItemRx && countHeldItemsMatching(step.givesItemRx, plan.heldItems) === 0) &&
      !(step.requireFlagForTalkClear && stepFlagVerdict(step) === false);
    if (canClearWithoutFlag) {
      markStepCompleted(step.id, 'npc-talked-cleared');
      return true;
    }
    if (sendQuestInteract(api, npcMatch.entity, now, 800)) {
      Q.lastTalkedNpcId = npcMatch.entity.id;
      Q.lastTalkedNpcAt = now;
      Q.lastTalkedStepId = step.id;
      Q.npcsTalkedSession += 1;
      setQuestState(QUEST_STATE.TALKING_NPC, `Talking to ${npcMatch.entity.renderName || 'NPC'}`, now);
    }
    return true;
  }
  setQuestState(QUEST_STATE.APPROACHING_TARGET, `Walking to ${npcName}`, now);
  _npcWalkName = npcName;
  _npcWalkX = npcMatch.entity.gridX;
  _npcWalkY = npcMatch.entity.gridY;
  try {
    moveTowardGrid(
      api,
      player,
      areaInfo,
      entities,
      npcMatch.entity.gridX,
      npcMatch.entity.gridY,
      npcName,
      GOAL_BANDS.ENGAGED_MECH,
      now
    );
  } finally {
    _npcWalkName = '';
  }
  return true;
}

const VALLEY_SEALS_STEP_ID = 'a2_valley_seals';

function syncValleySealCount(entities, areaInfo = null) {
  if (areaInfo) noteTitanSealInstance(areaInfo.areaHash);
  noteTitanSeals(entities, Q.interactedObjectIds, Q.titanSealTypes);
  const n = titanSealCount(Q.titanSealTypes);
  if ((Number(Q.stepProgressCounts[VALLEY_SEALS_STEP_ID]) || 0) !== n) {
    Q.stepProgressCounts[VALLEY_SEALS_STEP_ID] = n;
  }
  if (n >= 3) markStepCompleted(VALLEY_SEALS_STEP_ID, `titan-seals-${n}`);
  return n;
}

const OBJECTIVE_MAX_TRIES = 3;
const OBJECTIVE_RETRY_MS = 4000;
const _objectiveTries = new Map();
let _objectiveTriesArea = '';
let _objectiveNow = 0;
let _objectiveApi = null;
const _objectiveUsed = {
  has(id) {
    if (Q.interactedObjectIds.has(id)) return true;
    const t = _objectiveTries.get(id);
    return Boolean(t && (t.n >= OBJECTIVE_MAX_TRIES || _objectiveNow - t.at < OBJECTIVE_RETRY_MS));
  },
};
function objectiveInteractable(e) {
  return isQuestTargetInteractable(_objectiveApi, e);
}

function tryAreaObjectiveStep(api, player, areaInfo, entities, now) {
  const areaId = String(areaInfo.areaId || '');
  if (_objectiveTriesArea !== areaId) {
    _objectiveTries.clear();
    _objectiveTriesArea = areaId;
  }
  _objectiveNow = now;
  _objectiveApi = api;
  const pick = pickAreaObjectiveTarget(
    areaId,
    entities,
    liveFlagReader(),
    _objectiveUsed,
    player,
    objectiveInteractable
  );
  _objectiveApi = null;
  if (!pick) return false;
  const e = pick.entity;
  syncNativeRadarGps(api, areaInfo, { x: e.gridX, y: e.gridY, label: pick.rule.name });
  if (pick.dist <= REACH.INTERACT_OBJECT) {
    if (sendQuestInteract(api, e, now)) {
      const t = _objectiveTries.get(e.id) || { n: 0, at: 0 };
      t.n += 1;
      t.at = now;
      if (_objectiveTries.size >= 64 && !_objectiveTries.has(e.id)) _objectiveTries.clear();
      _objectiveTries.set(e.id, t);
      setQuestState(QUEST_STATE.INTERACTING_OBJECT, `Objective: ${pick.rule.name} (${t.n})`, now);
      logQuestDecision(now, 'area-objective', { area: areaId, objective: pick.rule.name, id: e.id, n: t.n });
    }
    return true;
  }
  setQuestState(QUEST_STATE.APPROACHING_TARGET, `Approaching ${pick.rule.name}`, now);
  moveTowardGrid(api, player, areaInfo, entities, e.gridX, e.gridY, pick.rule.name, GOAL_BANDS.ENGAGED_MECH, now);
  return true;
}

function tryFollowTrackerNpc(api, player, areaInfo, entities, now) {
  const CM = CampaignMove;
  if (typeof CM.trackerFollowTarget !== 'function' || typeof CM.followHoldGoal !== 'function') return false;
  const hud = Array.isArray(Q.hudQuests) ? Q.hudQuests : [];
  if (hud.length === 0) return false;
  const lines = [];
  for (let i = 0; i < hud.length; i++) if (hud[i] && hud[i].currentObjective) lines.push(hud[i].currentObjective);
  const name = CM.trackerFollowTarget(lines);
  if (!name) return false;
  const same = typeof CM.sameGuideName === 'function' ? CM.sameGuideName : (a, b) => String(a) === String(b);
  let npc = null;
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (e && e.entityType !== 'Player' && same(e.renderName || e.name || '', name)) {
      npc = e;
      break;
    }
  }
  if (!npc) return false;
  const goal = CM.followHoldGoal(player.gridX, player.gridY, { x: npc.gridX, y: npc.gridY });
  if (!goal) return false;
  if (goal.hold) {
    if (Q.isMoving) {
      stopMovement();
      Q.isMoving = false;
    }
    setQuestState(QUEST_STATE.APPROACHING_TARGET, `Following ${name} (holding)`, now);
    return true;
  }
  setQuestState(QUEST_STATE.APPROACHING_TARGET, `Following ${name}`, now);
  moveTowardGrid(api, player, areaInfo, entities, goal.x, goal.y, `Follow ${name}`, GOAL_BANDS.PROGRESSION, now);
  return true;
}

function tryQuestObjectStep(api, player, areaInfo, entities, step, now) {
  if (!step.objectRx) return false;
  const objMatch = findStepQuestObject(api, entities, player, step);
  if (!objMatch) return false;
  syncNativeRadarGps(api, areaInfo, {
    x: objMatch.entity.gridX,
    y: objMatch.entity.gridY,
    label: objMatch.entity.renderName || 'Quest Object',
  });
  if (objMatch.dist <= REACH.INTERACT_OBJECT) {
    if (sendQuestInteract(api, objMatch.entity, now)) {
      const needsItemForAltar = Boolean(step.itemRx && step.id === 'a3_aggorat_heart');
      const hasRequiredAltarItem = !needsItemForAltar || countHeldItemsMatching(step.itemRx, Q.heldQuestItems) > 0;
      if (hasRequiredAltarItem) {
        Q.interactedObjectIds.add(objMatch.entity.id);
      }
      const count =
        step.id === VALLEY_SEALS_STEP_ID ? syncValleySealCount(entities, areaInfo) : incrementStepCount(step.id, 1);
      setQuestState(
        QUEST_STATE.INTERACTING_OBJECT,
        `Interacted: ${objMatch.entity.renderName || step.title} (${count})`,
        now
      );
      qLog(`Interacted quest object for ${step.id} (count=${count})`);
      const req = Number(step.requiredCount) || 1;
      if (
        count >= req &&
        !step.completeByFlagsOnly &&
        step.stepKind !== STEP_KIND.KILL_BOSS &&
        !step.postCompleteAreaId &&
        !step.npcRx &&
        !step.itemRx
      ) {
        markStepCompleted(step.id, `interacted-${count}`);
      }
    }
    return true;
  }
  setQuestState(QUEST_STATE.APPROACHING_TARGET, `Approaching ${objMatch.entity.renderName || 'Quest Object'}`, now);
  moveTowardGrid(
    api,
    player,
    areaInfo,
    entities,
    objMatch.entity.gridX,
    objMatch.entity.gridY,
    'Quest Object',
    GOAL_BANDS.ENGAGED_MECH,
    now
  );
  return true;
}

function executeStepInArea(api, player, areaInfo, entities, questMarkers, plan, now) {
  const step = plan.step;
  const isTurnIn = plan.phase === 'TURN_IN';

  if (Q.summonWaitUntil > now) {
    setQuestState(
      QUEST_STATE.WAITING_SUMMON,
      `Waiting for summoned ally (${Math.ceil((Q.summonWaitUntil - now) / 1000)}s)`,
      now
    );
    return true;
  }
  if (Q.blockerWaitUntil > 0 && Q.blockerWaitAreaId === areaInfo.areaId) {
    const blockers = collectLiveQuestBlockers(entities);
    if (blockers.length === 0) {
      Q.blockerWaitUntil = 0;
      markStepCompleted(step.id, 'blocker-cleared');
      return true;
    }
    if (Q.blockerWaitUntil > now) {
      setQuestState(
        QUEST_STATE.WAITING_BLOCKER,
        `Waiting for quest blocker (${Math.ceil((Q.blockerWaitUntil - now) / 1000)}s)`,
        now
      );
      return true;
    }
    Q.blockerWaitUntil = 0;
  }

  if (step.stepKind === STEP_KIND.COMPLETE) {
    setQuestState(QUEST_STATE.COMPLETE, 'Campaign Complete - Ziggurat Refuge reached', now);
    if (Q.isMoving) {
      stopMovement();
      Q.isMoving = false;
    }
    if (Q.settings.handoffToMapperAtEndgame === true) {
      qLog('Campaign complete -> handing off to Endgame Auto-Mapper');
      _questStopCause = 'completed';
      onToggleQuestMaster(false);
      setSuiteModuleEnabled(PLUGIN_NAME, false);
      setSuiteModuleEnabled('map_content', true);
      Settings.set('mapper', 'enabled', true);
      POE2Cache.pendingMapperEnable = true;
      setSuiteModuleEnabled('mapper', true);
    }
    return true;
  }

  if (plan.phase === 'GRIND') {
    const gx = findZoneExploreTarget(api, player, areaInfo, step, now);
    syncNativeRadarGps(api, areaInfo, gx);
    setQuestState(QUEST_STATE.EXPLORING_ZONE, `Grinding ${areaInfo.areaId} to level ${Q.grind.untilLevel}`, now);
    return moveTowardGrid(api, player, areaInfo, entities, gx.x, gx.y, 'Grind', GOAL_BANDS.PROGRESSION, now);
  }
  if (step.id === VALLEY_SEALS_STEP_ID && arePhaseVariantAreas(String(areaInfo.areaId || ''), 'G2_6')) {
    syncValleySealCount(entities, areaInfo);
  }

  if (!isTurnIn && !isNonMapArea(areaInfo) && tryFollowTrackerNpc(api, player, areaInfo, entities, now)) return true;

  if (tryCaravanTravelStep(api, player, areaInfo, entities, questMarkers, step, now)) return true;
  if (trySummonAndTalkStep(api, player, areaInfo, entities, questMarkers, step, isTurnIn, now)) return true;
  const objectsFirst =
    !isTurnIn && (step.stepKind === STEP_KIND.INTERACT_OBJECT || step.stepKind === STEP_KIND.OPEN_CHEST);
  if (objectsFirst) {
    if (tryQuestObjectStep(api, player, areaInfo, entities, step, now)) return true;
    if (tryNpcOrGateStep(api, player, areaInfo, entities, questMarkers, plan, isTurnIn, now)) return true;
  } else {
    if (tryNpcOrGateStep(api, player, areaInfo, entities, questMarkers, plan, isTurnIn, now)) return true;
    if (tryQuestObjectStep(api, player, areaInfo, entities, step, now)) return true;
  }

  if (!isTurnIn && !isNonMapArea(areaInfo)) {
    if (tryAreaObjectiveStep(api, player, areaInfo, entities, now)) return true;
  }

  if (step.stepKind === STEP_KIND.ENTER_AREA && step.nextAreaId) {
    return executeTravelHop(api, player, areaInfo, entities, { kind: 'transition', to: step.nextAreaId }, step, now);
  }

  const explore = findZoneExploreTarget(api, player, areaInfo, step, now);
  syncNativeRadarGps(api, areaInfo, explore);
  setQuestState(QUEST_STATE.EXPLORING_ZONE, `Exploring for ${step.title}`, now);
  return moveTowardGrid(
    api,
    player,
    areaInfo,
    entities,
    explore.x,
    explore.y,
    explore.label,
    GOAL_BANDS.PROGRESSION,
    now
  );
}

function tickBand4ConsumeBook(api, plan, nearestHostile, now) {
  if (plan.phase === 'CONSUME' && plan.consumeItem) {
    if (!nearestHostile || nearestHostile.dist > 36) {
      setQuestState(QUEST_STATE.USING_QUEST_ITEM, `Using ${plan.consumeItem.name}`, now);
      if (tryConsumeQuestItem(api, plan.consumeItem, Boolean(nearestHostile && nearestHostile.dist <= 36), now)) {
        return true;
      }
    }
  }
  return false;
}

function tickBand4GroundQuestItem(api, player, areaInfo, entities, plan, now) {
  if (Q.settings.autoPickupQuestItems === false || Q.bossTargetId > 0) return false;
  const qDrop = findGroundQuestItem(entities, player, plan.step);
  if (!qDrop || qDrop.dist > 160) return false;

  const itemW = Math.max(1, Number(qDrop.entity.worldItemGridWidth ?? qDrop.entity.width ?? 1) || 1);
  const itemH = Math.max(1, Number(qDrop.entity.worldItemGridHeight ?? qDrop.entity.height ?? 1) || 1);
  const neededCells = itemW * itemH;
  let slots = -1;
  try {
    const space = freeSlots(INV.MAIN);
    if (space && Number(space.totalSlots) > 0 && Number.isFinite(Number(space.freeSlots))) {
      slots = Number(space.freeSlots);
    }
  } catch (_) {
    slots = -1;
  }
  const minFree = Math.max(neededCells, Number(Q.settings.minQuestBagFreeCells) || 4);
  if (slots >= 0 && slots < neededCells) {
    if (!Q.bagLowSpaceWarning) {
      Q.bagLowSpaceWarning = true;
      qLog(`Backpack full (${slots} free < ${neededCells} needed) - cannot pick up ${qDrop.label}`);
    }
    return false;
  }
  if (slots >= minFree) Q.bagLowSpaceWarning = false;

  setQuestState(QUEST_STATE.LOOTING_QUEST_ITEM, `Picking up ${qDrop.label}`, now);
  if (qDrop.dist <= REACH.PICKUP_ITEM) {
    if (sendQuestInteract(api, qDrop.entity, now)) {
      if (_pickupFailId === qDrop.entity.id && now - _pickupFailLastAt < 4000) {
        _pickupFailCount += 1;
      } else {
        _pickupFailId = qDrop.entity.id;
        _pickupFailCount = 1;
      }
      _pickupFailLastAt = now;
      if (_pickupFailCount >= 3) {
        Q.bagLowSpaceWarning = true;
        qLog(`Repeated pickup failure (${_pickupFailCount}x) for ${qDrop.label} -> flagging bag space check`);
      }
    }
  } else {
    moveTowardGrid(
      api,
      player,
      areaInfo,
      entities,
      qDrop.entity.gridX,
      qDrop.entity.gridY,
      qDrop.label,
      GOAL_BANDS.MAINT_LOOT,
      now
    );
  }
  return true;
}

function tickBand4PostBoss(api, player, areaInfo, entities, curAreaId, nearestHostile, now) {
  if (isNonMapArea(areaInfo) && Q.settings.autoUseHealingWell !== false && !_wellPostBossDone) {
    if (_wellPostBossLastAt > 0 && now - _wellPostBossLastAt < 1200) {
      setQuestState(QUEST_STATE.TOWN_SERVICE, 'Refilling at Healing Well', now);
      if (Q.isMoving) {
        stopMovement('quest_well', { onlyIfMoving: true });
        Q.isMoving = false;
      }
      return true;
    }
    const settledAfterClick =
      _wellPostBossAttempts >= 1 && _wellPostBossLastAt > 0 && now - _wellPostBossLastAt >= 1200;
    const timedOut = _wellPostBossStartedAt > 0 && now - _wellPostBossStartedAt >= 6000;
    if (_wellPostBossAttempts >= 2 || settledAfterClick || timedOut) {
      _wellPostBossDone = true;
      POE2Cache.flasksDepleted = false;
      POE2Cache.lastHealingWellUsedAt = now;
      POE2Cache.lastHealingWellAreaId = curAreaId;
    } else {
      const needWell = POE2Cache.flasksDepleted === true || needsTownHealWell(player, api, now);
      if (needWell) {
        const well = findTownHealingWell(entities, player);
        if (well) {
          if (!_wellPostBossStartedAt) _wellPostBossStartedAt = now;
          setQuestState(QUEST_STATE.TOWN_SERVICE, 'Refilling at Healing Well', now);
          const wellReach = Math.max(REACH.HEALING_WELL, 16);
          if (well.dist <= wellReach) {
            if (Q.isMoving) {
              stopMovement('quest_well', { onlyIfMoving: true });
              Q.isMoving = false;
            }
            if (sendQuestInteract(api, well.entity, now, 1100)) {
              _wellPostBossAttempts += 1;
              _wellPostBossLastAt = now;
              POE2Cache.flasksDepleted = false;
            }
          } else {
            moveTowardGrid(
              api,
              player,
              areaInfo,
              entities,
              well.entity.gridX,
              well.entity.gridY,
              'Healing Well',
              GOAL_BANDS.MAINT_LOOT,
              now
            );
          }
          return true;
        }
        _wellPostBossDone = true;
      }
    }
  }

  const anchor = findOpportunisticAnchor(entities, player, curAreaId);
  if (anchor) {
    const chebDist = Math.max(
      Math.abs(player.gridX - anchor.entity.gridX),
      Math.abs(player.gridY - anchor.entity.gridY)
    );
    const st = Number(anchor.entity.checkpointState);
    let iconDone = anchor.entity.minimapIconCompleted;
    if (typeof iconDone !== 'boolean') {
      try {
        iconDone = readMinimapIconCompleted(api || poe2, anchor.entity);
      } catch (_) {
        iconDone = null;
      }
    }
    const stKnown = anchor.kind === 'checkpoint' && Number.isFinite(st) && st >= 0 && st <= 2;
    const signalKnown = stKnown || typeof iconDone === 'boolean';
    const signalLit = (stKnown && st >= 1) || iconDone === true;
    let confirmed = signalLit || (!signalKnown && (chebDist <= 10 || anchor.dist <= 10));
    if (!confirmed && signalKnown && chebDist <= 10) {
      if (_activationWait.key !== anchor.entity.id) {
        _activationWait.key = anchor.entity.id;
        _activationWait.since = now;
      }
      if (now - _activationWait.since >= ACTIVATION_CONFIRM_TIMEOUT_MS) {
        confirmed = true;
        logQuestDecision(now, 'activation-unconfirmed-fallback', { kind: anchor.kind, area: curAreaId });
      } else if (chebDist > 5) {
        moveTowardGrid(
          api,
          player,
          areaInfo,
          entities,
          anchor.entity.gridX,
          anchor.entity.gridY,
          `Confirm ${anchor.kind}`,
          GOAL_BANDS.MAINT_LOOT,
          now
        );
        return true;
      } else {
        return false;
      }
    }
    if (confirmed) {
      _activationWait.key = 0;
      if (anchor.kind === 'waypoint') {
        Q.unlockedWaypoints.add(curAreaId);
        qLog(`Activated Waypoint in ${curAreaId} (proximity)`);
      } else if (anchor.key) {
        Q.activatedCheckpoints.add(anchor.key);
        qLog(`Activated Checkpoint in ${curAreaId} (proximity)`);
      }
      persistQuestProgress();
      return false;
    }
    moveTowardGrid(
      api,
      player,
      areaInfo,
      entities,
      anchor.entity.gridX,
      anchor.entity.gridY,
      `Activate ${anchor.kind}`,
      GOAL_BANDS.MAINT_LOOT,
      now
    );
    return true;
  }

  if (Q.settings.clearBlockingMonsters !== false && nearestHostile && nearestHostile.dist <= 42) {
    if (_clearTargetId !== nearestHostile.entity.id) {
      _clearTargetId = nearestHostile.entity.id;
      _clearTargetSince = now;
    }
    if (now - _clearTargetSince < 8000) {
      const clearRange = Math.max(18, Math.min(42, Number(Q.settings.bossEngageRange) || 32));
      setQuestState(QUEST_STATE.CLEARING_PATH, `Clearing ${nearestHostile.entity.renderName || 'monsters'}`, now);
      if (nearestHostile.dist > clearRange) {
        moveTowardGrid(
          api,
          player,
          areaInfo,
          entities,
          nearestHostile.entity.gridX,
          nearestHostile.entity.gridY,
          nearestHostile.entity.renderName || 'Hostile',
          GOAL_BANDS.MAINT_LOOT,
          now
        );
      }
      castCampaignAttack(api, player, nearestHostile.entity, nearestHostile.dist, now);
      return true;
    }
  } else {
    _clearTargetId = 0;
    _clearTargetSince = 0;
  }
  return false;
}

function handleAreaChangeAndPingPong(areaInfo, now) {
  const curAreaId = String(areaInfo.areaId || '');
  if (curAreaId && curAreaId !== Q.lastAreaId) {
    const prevAreaId = Q.lastAreaId;
    Q.lastAreaId = curAreaId;
    Q.lastAreaName = String(areaInfo.areaName || areaInfo.name || curAreaId);
    _cachedMarkers = [];
    _cachedMarkersAt = 0;
    _cachedIcons = [];
    _cachedIconsAt = 0;
    _bossSeenFinalFormStep = '';
    _bossLastPos = null;
    _preCaravanStopSentStep = '';
    _memorialGateWaitAt = 0;
    _activationWait.key = 0;
    _activationWait.since = 0;
    _qStallMon.reset();
    _qEpochX = NaN;
    _qEpochY = NaN;
    _qUnstuckUntil = 0;
    _wellPostBossAttempts = 0;
    _wellPostBossLastAt = 0;
    _wellPostBossStartedAt = 0;
    _wellPostBossDone = false;
    _clearTargetId = 0;
    _clearTargetSince = 0;
    _pickupFailId = 0;
    _pickupFailCount = 0;
    _wpOpenedId = 0;
    _wpOpenedAt = 0;
    _cachedItemEnts = [];
    _cachedItemEntsAt = 0;
    _cachedItemEntsArea = '';
    _cachedWorldObs = null;
    _cachedWorldObsTester = null;
    _cachedWorldObsAt = 0;
    _cachedWorldObsArea = '';
    _cachedBucketTarget = null;
    _cachedBucketAt = 0;
    _cachedBucketArea = '';
    _cachedExploreTarget = null;
    _cachedExploreAt = 0;
    _cachedExploreArea = '';
    _cachedExploreStepId = '';
    _cachedWorldObsTargetX = NaN;
    _cachedWorldObsTargetY = NaN;
    _failedWaypointWarps.clear();
    resetCheckpointTravelRecord(curAreaId);
    releaseTownServiceLocks();
    clearAreaTransientState();
    if (Q.townReturnAreaId && curAreaId === Q.townReturnAreaId) {
      qLog(`Returned to ${curAreaId} after town maintenance`);
      Q.townReturnAreaId = '';
    }
    _caravanStopSessionSends.forEach((rec, key) => {
      if (rec && (rec.to === curAreaId || !isNonMapArea(areaInfo))) _caravanStopSessionSends.delete(key);
    });
    const pairPingPong = Boolean(prevAreaId && recordQuestTransition(prevAreaId, curAreaId, Q.activeStepId, now));
    if (prevAreaId) logQuestDecision(now, 'area-change', { from: prevAreaId, to: curAreaId });
    if (!isNonMapArea(areaInfo) && detectCrossAreaPingPong(Q.activeStepId, now)) {
      _pingPongHoldUntil = now + PINGPONG_HOLD_MS;
      _pingPongHoldArea = curAreaId;
      _areaHops = [];
      qLog(`Area ping-pong detected (step ${Q.activeStepId || '-'}) -> holding in ${curAreaId} to explore`);
      logQuestDecision(now, 'pingpong-hold', { area: curAreaId, untilMs: PINGPONG_HOLD_MS });
    }
    if (pairPingPong && isNonMapArea(areaInfo)) {
      Q.suspendReason = `PING_PONG_${prevAreaId}_${curAreaId}`;
      setQuestState(QUEST_STATE.SUSPENDED, `Paused in town: area ping-pong (${prevAreaId} <-> ${curAreaId})`, now);
      qLog(Q.statusText);
      return { curAreaId, suspended: true };
    }
  }
  return { curAreaId, suspended: Boolean(Q.state === QUEST_STATE.SUSPENDED && Q.suspendReason) };
}

function tickTownMaintenancePriority(api, player, areaInfo, entities, plan, curAreaId, now, testCtx) {
  if (!isNonMapArea(areaInfo)) return false;
  const shouldRunNow =
    Q.townMaintPhase !== '' ||
    Q.townReturnAreaId !== '' ||
    !plan.step ||
    (plan.targetAreaId && curAreaId !== plan.targetAreaId);
  if (!shouldRunNow) return false;

  const wasActive = Q.townMaintPhase !== '';
  const moveFn = (gx, gy, label) =>
    moveTowardGrid(api, player, areaInfo, entities, gx, gy, label, GOAL_BANDS.MAINT_LOOT, now);
  const busy = processTownMaintenance(api, player, areaInfo, entities, now, moveFn, {
    invOverride: testCtx ? testCtx.invOverride : null,
    uiOverride: testCtx ? testCtx.uiOverride : null,
  });
  if (busy) return true;
  if (wasActive) {
    Q.dialogueWasOpen = false;
    Q.dialogueClosedAt = 0;
  }
  return false;
}

const NO_ROOM_RETURN_MAX_D = 600;
const NO_ROOM_RETURN_GIVEUP_MS = 45000;

function tickFieldNoRoomReturn(api, player, areaInfo, entities, nearestHostile, now) {
  if (isNonMapArea(areaInfo) || nearestHostile || Q.summonWaitUntil > now || Q.blockerWaitUntil > now) return false;
  let tgt;
  try {
    tgt = getNoRoomReturnTarget(player, now);
  } catch (_) {
    tgt = null;
  }
  if (!tgt || tgt.d > NO_ROOM_RETURN_MAX_D) {
    _noRoomWalk.key = '';
    return false;
  }
  const key = `${tgt.path}|${tgt.x},${tgt.y}`;
  if (_noRoomWalk.key !== key) {
    _noRoomWalk.key = key;
    _noRoomWalk.since = now;
  } else if (now - _noRoomWalk.since > NO_ROOM_RETURN_GIVEUP_MS) {
    try {
      forgetNoRoomDrop(undefined, tgt.path, tgt.x, tgt.y);
    } catch (_) {}
    _noRoomWalk.key = '';
    return false;
  }
  moveTowardGrid(api, player, areaInfo, entities, tgt.x, tgt.y, `Left loot: ${tgt.name}`, GOAL_BANDS.MAINT_LOOT, now);
  return true;
}

function tickFieldFullBagTrip(api, player, areaInfo, entities, nearestHostile, now, testCtx) {
  if (isNonMapArea(areaInfo) || Q.summonWaitUntil > now || Q.blockerWaitUntil > now) return false;
  const refill = questFlaskRefillDue(areaInfo, nearestHostile, now);
  if (
    !refill &&
    !shouldTriggerFullBagTownTrip(api, areaInfo, testCtx ? testCtx.invOverride : null, nearestHostile, now)
  ) {
    return false;
  }
  const moveFn = (gx, gy, label) =>
    moveTowardGrid(api, player, areaInfo, entities, gx, gy, label, GOAL_BANDS.MAINT_LOOT, now);
  return executeFullBagTownPortalStep(api, player, areaInfo, entities, now, moveFn, refill ? 'flask refill' : '');
}

const _qRefill = new FlaskRefillTrip('quest');
let _qRefillKeyId = '';
let _qRefillKeyInst = '';
const _qRefillCtx = {
  inSafeArea: false,
  inSubArea: false,
  bossLive: false,
  breakerUntil: 0,
  wellEnabled: true,
  hostileDist: Infinity,
  stopNow: false,
  areaKey: '',
};

export function questFlaskRefillDue(areaInfo, nearestHostile, now) {
  if (_qRefill.phase === 'to_town') {
    return _qRefill.fieldLegMayAct(Q.bossTargetId > 0, nearestHostile ? nearestHostile.dist : NaN, false);
  }
  const req = getFlaskRefillRequest();
  if (!req || req.active !== true) {
    _qRefill.waitSince = 0;
    return false;
  }
  const c = _qRefillCtx;
  c.inSafeArea = isNonMapArea(areaInfo);
  c.inSubArea = false;
  c.bossLive = Q.bossTargetId > 0;
  c.breakerUntil = Number(POE2Cache.chickenExitBreakerUntil) || 0;
  c.wellEnabled = Q.settings.autoUseHealingWell !== false && Q.settings.autoTownMaintenance !== false;
  c.hostileDist = nearestHostile && Number.isFinite(nearestHostile.dist) ? nearestHostile.dist : Infinity;
  c.stopNow = isStopRequested('quest') && !isStopAfterRunRequested('quest');
  const aId = String(areaInfo?.areaId || '');
  const aInst = areaInfo?.areaInstance ?? '';
  if (aId !== _qRefillKeyId || aInst !== _qRefillKeyInst || !c.areaKey) {
    _qRefillKeyId = aId;
    _qRefillKeyInst = aInst;
    c.areaKey = aId + ':' + String(aInst);
  }
  if (!_qRefill.shouldStart(req, c, now)) return false;
  _qRefill.begin(req, areaInfo?.areaId, now, acknowledgeFlaskRefillRequest, c.areaKey);
  qLog('Flask refill: life flask empty -> Town Portal, Healing Well, return portal');
  return true;
}

function questProgressBookkeeping(areaInfo, player, now, testCtx) {
  observePlayerXp(player.xp, now);
  _qRefill.tick(isNonMapArea(areaInfo), now);
  if (!testCtx) scheduleSxCrossCheck(CAMPAIGN_STEPS, STEP_KILL_FLAG_ROWS, qLog);
}

export function getQuestFlaskRefillTrip() {
  return _qRefill;
}

function maybeFinishDialogueStep(plan, curAreaId, dlgRes, now) {
  if (!dlgRes || !dlgRes.closed || dlgRes.action !== 'handoff_complete') return false;
  if (plan.targetAreaId && curAreaId !== plan.targetAreaId) return false;
  if (plan.step.requiresItemRx && countHeldItemsMatching(plan.step.requiresItemRx, plan.heldItems) > 0) {
    if (!plan.step.boundedHandIn) return false;
    const held = (_givesItemMisses.get(plan.step.id) || 0) + 1;
    _givesItemMisses.set(plan.step.id, held);
    if (held < GIVES_ITEM_MAX_UNVERIFIED_CLOSES) {
      logQuestDecision(now, 'dialogue-close-item-still-held', { step: plan.step.id, misses: held });
      return false;
    }
  }
  if (plan.step.requireFlagForTalkClear && stepFlagVerdict(plan.step) === false) {
    logQuestDecision(now, 'dialogue-close-flag-unset', { step: plan.step.id });
    return false;
  }
  if (plan.step.givesItemRx && countHeldItemsMatching(plan.step.givesItemRx, plan.heldItems) === 0) {
    const misses = (_givesItemMisses.get(plan.step.id) || 0) + 1;
    _givesItemMisses.set(plan.step.id, misses);
    if (misses < GIVES_ITEM_MAX_UNVERIFIED_CLOSES) {
      logQuestDecision(now, 'dialogue-close-no-result-item', { step: plan.step.id, misses });
      return false;
    }
  }

  const isReleaseDone =
    plan.step.id === 'a1_grelwood_release_mentor' &&
    (Number(Q.stepProgressCounts[plan.step.id]) || 0) >= (Number(plan.step.requiredCount) || 3);
  const hasBossItemOrNone = !plan.step.itemRx || countHeldItemsMatching(plan.step.itemRx, plan.heldItems) > 0;
  const isPostBossNpcDone =
    plan.step.stepKind === STEP_KIND.KILL_BOSS &&
    Boolean(plan.step.npcRx) &&
    Q.killedBossKeys.has(plan.step.id) &&
    hasBossItemOrNone;
  const canAutoFinish =
    plan.step.stepKind === STEP_KIND.TALK_NPC ||
    plan.phase === 'TURN_IN' ||
    (plan.step.stepKind === STEP_KIND.SUMMON_AND_TALK && Q.blockerWaitUntil <= now) ||
    isReleaseDone ||
    isPostBossNpcDone;
  if (!canAutoFinish) return false;
  markStepCompleted(plan.step.id, 'dialogue-complete');
  return true;
}

function questPausedByGate(now) {
  const pauseWhy = automationPauseReason(POE2Cache, now);
  if (!pauseWhy) return false;
  if (Q.isMoving) {
    stopMovement();
    Q.isMoving = false;
  }
  setQuestState(QUEST_STATE.SUSPENDED, 'Paused: ' + pauseWhy, now);
  return true;
}

function tickQuestPreStep(api, player, entities, areaInfo, now) {
  if (tickBand1Survival(api, player, entities, areaInfo, now)) return 1;
  return questPausedByGate(now) ? 2 : 0;
}

export function processQuestAutomator(nowOverride, testCtx = null) {
  const now = Number.isFinite(nowOverride) ? Number(nowOverride) : Date.now();
  if (!Q.settingsLoaded) loadQuestSettings();
  if (!Q.settings.enabled) return { state: QUEST_STATE.IDLE, acted: false };

  const api = (testCtx && testCtx.apiOverride) || getApi();
  if (!api || !isInGameMemorySafe(api) || POE2Cache.inLoadingTransition) {
    return { state: Q.state, acted: false };
  }
  POE2Cache.autonomousDriverActiveAt = now;

  const mapperRunning = Boolean(isSuiteModuleEnabled('mapper') && Settings.get('mapper', {})?.enabled === true);
  if (!testCtx && mapperRunning) {
    setQuestState(QUEST_STATE.SUSPENDED, 'Paused: Endgame Mapper is active', now);
    Q.suspendReason = 'MAPPER_ACTIVE';
    return { state: Q.state, acted: false };
  }
  if (questClearMapperSuspendAndStopDue()) return { state: Q.state, acted: false };

  const areaInfo =
    (testCtx && testCtx.areaOverride) ||
    (typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : api.getAreaInfo?.());
  if (!areaInfo || !areaInfo.isValid || areaInfo.isLoaded === false) {
    return { state: Q.state, acted: false };
  }

  const player =
    (testCtx && testCtx.playerOverride) ||
    (typeof POE2Cache.getLocalPlayer === 'function' ? POE2Cache.getLocalPlayer() : api.getLocalPlayer?.());
  if (!player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) {
    return { state: Q.state, acted: false };
  }

  questProgressBookkeeping(areaInfo, player, now, testCtx);

  const entities =
    (testCtx && testCtx.entitiesOverride) || gatherLiveQuestEntities(api, now, String(areaInfo.areaId || ''));

  const areaCheck = handleAreaChangeAndPingPong(areaInfo, now);
  if (areaCheck.suspended) return { state: Q.state, acted: false };
  const curAreaId = areaCheck.curAreaId;

  const preGate = tickQuestPreStep(api, player, entities, areaInfo, now);
  if (preGate) return { state: Q.state, acted: preGate === 1 };

  const plan = computeQuestPlan(api, areaInfo, entities, now, {
    invOverride: testCtx ? testCtx.invOverride : null,
  });

  if (tickTownMaintenancePriority(api, player, areaInfo, entities, plan, curAreaId, now, testCtx)) {
    return { state: Q.state, acted: true };
  }

  if (!plan.step) {
    setQuestState(QUEST_STATE.COMPLETE, 'All selected campaign steps complete', now);
    syncNativeRadarGps(api, areaInfo, null);
    if (Q.isMoving) {
      stopMovement();
      Q.isMoving = false;
    }
    return { state: Q.state, acted: false };
  }

  const dlgRes = stepNpcDialogue(api, plan.step, now, {
    useTurnIn: plan.phase === 'TURN_IN',
    allowIdentify: false,
    uiOverride: testCtx ? testCtx.uiOverride : null,
  });
  if (dlgRes.handled) {
    setQuestState(QUEST_STATE.TALKING_NPC, `NPC UI: ${dlgRes.action}`, now);
    return { state: Q.state, acted: true };
  }
  if (maybeFinishDialogueStep(plan, curAreaId, dlgRes, now)) {
    return { state: Q.state, acted: true };
  }

  const nearestHostile = isNonMapArea(areaInfo)
    ? null
    : findNearestHostile(entities, player, Math.max(24, Number(Q.settings.combatEngageRadius) || 72));

  if (tickBand4ConsumeBook(api, plan, nearestHostile, now)) {
    return { state: Q.state, acted: true };
  }

  if (
    curAreaId === plan.step.areaId &&
    plan.step.bossRx &&
    tickBand2Boss(api, player, entities, areaInfo, plan.step, now)
  ) {
    return { state: Q.state, acted: true };
  }

  if (tickBand4GroundQuestItem(api, player, areaInfo, entities, plan, now)) {
    return { state: Q.state, acted: true };
  }

  if (tickBand4PostBoss(api, player, areaInfo, entities, curAreaId, nearestHostile, now)) {
    return { state: Q.state, acted: true };
  }

  if (tickFieldFullBagTrip(api, player, areaInfo, entities, nearestHostile, now, testCtx)) {
    return { state: Q.state, acted: true };
  }

  if (tickFieldNoRoomReturn(api, player, areaInfo, entities, nearestHostile, now)) {
    return { state: Q.state, acted: true };
  }

  if (plan.targetAreaId && curAreaId !== plan.targetAreaId && !plan.route?.sameArea) {
    const pingPongHold = _pingPongHoldUntil > now && _pingPongHoldArea === curAreaId && !isNonMapArea(areaInfo);
    if (plan.route && plan.route.nextHop && !pingPongHold) {
      executeTravelHop(api, player, areaInfo, entities, plan.route.nextHop, plan.step, now);
    } else {
      logQuestDecision(now, 'band5-explore', { area: curAreaId, target: plan.targetAreaId, hold: pingPongHold });
      const explore = findZoneExploreTarget(api, player, areaInfo, plan.step, now);
      setQuestState(QUEST_STATE.EXPLORING_ZONE, `Finding route -> ${plan.targetAreaId}`, now);
      moveTowardGrid(
        api,
        player,
        areaInfo,
        entities,
        explore.x,
        explore.y,
        'Route Search',
        GOAL_BANDS.PROGRESSION,
        now
      );
    }
    return { state: Q.state, acted: true };
  }

  const questMarkers = getQuestMarkersCached(api, now);
  executeStepInArea(api, player, areaInfo, entities, questMarkers, plan, now);
  return { state: Q.state, acted: true };
}

export function onToggleQuestMaster(enabled) {
  const next = Boolean(enabled);
  const wasMoving = Q.isMoving;
  const wasEnabled = Boolean(Q.settings.enabled);
  saveQuestSetting('enabled', next);
  questToggleReceipt(next, wasEnabled);
  if (next) {
    Q.sessionStartAt = Q.sessionStartAt || Date.now();
    Q.suspendReason = '';
    setQuestState(QUEST_STATE.PLANNING, 'Starting Campaign Quest Automator');
    qLog('Quest Automator ENABLED');
    return;
  }

  const api = getApi();
  const moveLockSrc = typeof POE2Cache.getMovementLock === 'function' ? POE2Cache.getMovementLock()?.source : '';
  if (wasMoving || MB.getOwner() === LOCK_SOURCE || moveLockSrc === LOCK_SOURCE) {
    stopMovement(LOCK_SOURCE);
  }
  try {
    resetChannel();
  } catch (_) {}
  Q.isMoving = false;
  Q.townMaintPhase = '';
  Q.townMaintState = null;
  Q.townReturnAreaId = '';
  clearQuestBossEngagement();
  releaseTownServiceLocks();
  goalArbiter.release(LOCK_SOURCE);
  MB.release(LOCK_SOURCE);
  if (MB.getOwner() === 'dodge') MB.release('dodge');
  if (MB.getOwner() === 'walk_egress') MB.release('walk_egress');
  if (typeof POE2Cache.releaseMovementLock === 'function') {
    POE2Cache.releaseMovementLock(LOCK_SOURCE);
    if (POE2Cache.isAutoDodgeHost?.(LOCK_SOURCE)) {
      POE2Cache.releaseMovementLock('auto_dodge');
      POE2Cache.releaseMovementLock('walk_egress');
    }
  }
  if (typeof POE2Cache.releaseAutoDodgeHost === 'function') {
    POE2Cache.releaseAutoDodgeHost(LOCK_SOURCE);
  }
  if (api && typeof api.setRadarPaths === 'function' && Q.lastRadarSig !== '') {
    Q.lastRadarSig = '';
    try {
      api.setRadarPaths([]);
    } catch (_) {}
  }
  setQuestState(QUEST_STATE.IDLE, 'Idle');
  qLog('Quest Automator DISABLED');
}

export function resumeQuestAutomator() {
  Q.suspendReason = '';
  _areaHops = [];
  if (Q.settings.enabled) {
    setQuestState(QUEST_STATE.PLANNING, 'Resumed campaign planning');
  }
}

const _questStatus = { state: 'idle', safeToSwitch: true, reason: '' };
const QUEST_SAFE_STATES = new Set([
  QUEST_STATE.IDLE,
  QUEST_STATE.SUSPENDED,
  QUEST_STATE.PLANNING,
  QUEST_STATE.TRAVELING_WORLD,
  QUEST_STATE.EXPLORING_ZONE,
]);

function questToggleReceipt(next, wasEnabled) {
  if (next && !wasEnabled) {
    if (!_questStopCause) clearUserStop('quest');
    SessionLedger.beginRun('quest');
  }
  if (!next && wasEnabled) {
    const pending = isStopRequested('quest');
    if (!_questStopCause && !pending) markUserStopped('quest');
    SessionLedger.closeRun(_questStopCause || (pending ? 'preempted' : 'user'));
  }
  _questStopCause = '';
}

function questClearMapperSuspendAndStopDue() {
  if (Q.suspendReason === 'MAPPER_ACTIVE') Q.suspendReason = '';
  if (!isStopAfterRunRequested('quest') || !questSafeToSwitch()) return false;
  _questStopCause = 'after_run';
  onToggleQuestMaster(false);
  return true;
}

export function questSafeToSwitch() {
  return QUEST_SAFE_STATES.has(String(Q.state || ''));
}

registerActivity('quest', {
  requestRun() {
    if (!Q.settings.enabled) onToggleQuestMaster(true);
    return true;
  },
  status() {
    const s = _questStatus;
    if (!Q.settings.enabled) {
      s.state = 'idle';
      s.safeToSwitch = true;
      s.reason = 'disabled';
      return s;
    }
    s.state = isStopRequested('quest') ? 'stopping' : 'running';
    s.safeToSwitch = questSafeToSwitch();
    s.reason = String(Q.state || '');
    return s;
  },
  cancel(mode) {
    if (mode === 'now' && Q.settings.enabled) {
      _questStopCause = 'stop_now';
      onToggleQuestMaster(false);
    }
  },
});

export const QUEST_APPROACH_STALL_MS = 9000;
const QUEST_APPROACH_COMBAT_QUIET_MS = 1500;
const _qApproach = new ApproachStall();
export const APPROACH_MIN_TRAVEL_CELLS = 12;
let _qHeadwayAt = 0;
let _qApproachTravel = 0;
let _qApproachPX = NaN;
let _qApproachPY = NaN;
const _qSteerPass = { x: 0, y: 0, adjusted: false };

export function questApproachHold(now) {
  _qHeadwayAt = now;
  _qApproachTravel = 0;
  _qApproachPX = NaN;
  _qApproachPY = NaN;
}

export function questApproachStalled(key, player, gx, gy, now) {
  const dist = gridDist(player.gridX, player.gridY, gx, gy);
  if (dist <= 8) {
    _qApproach.reset();
    _qHeadwayAt = now;
    return false;
  }
  const stuck = _qApproach.observe(key, dist, now);
  if (!stuck || now - (Number(POE2Cache.lastRotationCastAt) || 0) < QUEST_APPROACH_COMBAT_QUIET_MS) {
    _qHeadwayAt = now;
    _qApproachTravel = 0;
  } else if (Number.isFinite(_qApproachPX)) {
    _qApproachTravel += Math.hypot(player.gridX - _qApproachPX, player.gridY - _qApproachPY);
  }
  _qApproachPX = player.gridX;
  _qApproachPY = player.gridY;
  if (now - _qHeadwayAt >= QUEST_APPROACH_STALL_MS && _qApproachTravel >= APPROACH_MIN_TRAVEL_CELLS) {
    _qApproach.reset();
    _qHeadwayAt = now;
    _qApproachTravel = 0;
    return true;
  }
  return false;
}

export function questSteerAwayFromExits(areaInfo, player, gx, gy, tx, ty) {
  const exits = _exitMemory.get(String(areaInfo?.areaId || ''));
  _qSteerPass.x = tx;
  _qSteerPass.y = ty;
  _qSteerPass.adjusted = false;
  if (!exits || exits.length === 0) return _qSteerPass;
  for (let i = 0; i < exits.length; i++) {
    if (Math.abs(exits[i].x - gx) <= 8 && Math.abs(exits[i].y - gy) <= 8) return _qSteerPass;
  }
  return steerAwayFromExits(player.gridX, player.gridY, tx, ty, exits, null);
}

export function resetQuestApproachStallForTest() {
  _qApproach.reset();
  _qHeadwayAt = 0;
  _qApproachTravel = 0;
  _qApproachPX = NaN;
}

function forgetBossRearm(areaInfo, step) {
  if (areaInfo && areaInfo.areaId) _bossFought.delete(areaInfo.areaId + '|' + step.id);
  Q.bossIntroKey = '';
  Q.bossIntroUntil = 0;
}

export function clearQuestBossEngagement() {
  Q.bossTargetId = 0;
  Q.bossTargetName = '';
  Q.bossFirstSeenAt = 0;
  Q.bossLastSeenAt = 0;
  Q.bossIntroKey = '';
  Q.bossIntroUntil = 0;
  _bossSeenFinalFormStep = '';
  _bossLastPos = null;
}

registerDeadlineShift('quest', (gap) => {
  Q.bossLastSeenAt = shiftTime(Q.bossLastSeenAt, gap);
  Q.bossFirstSeenAt = shiftTime(Q.bossFirstSeenAt, gap);
  Q.bossIntroUntil = shiftTime(Q.bossIntroUntil, gap);
  Q.summonWaitUntil = shiftTime(Q.summonWaitUntil, gap);
  Q.blockerWaitUntil = shiftTime(Q.blockerWaitUntil, gap);
  _clearTargetSince = shiftTime(_clearTargetSince, gap);
  for (const rec of _bossFought.values()) {
    rec.at = shiftTime(rec.at, gap);
    rec.waitStart = shiftTime(rec.waitStart, gap);
  }
  _qHeadwayAt = shiftTime(_qHeadwayAt, gap);
  _qUnstuckUntil = shiftTime(_qUnstuckUntil, gap);
  _pingPongHoldUntil = shiftTime(_pingPongHoldUntil, gap);
  Q.lastMoveAt = shiftTime(Q.lastMoveAt, gap);
  Q.lastRepathAt = shiftTime(Q.lastRepathAt, gap);
  for (const [k, until] of _questGoalBans) _questGoalBans.set(k, shiftTime(until, gap));
  _activationWait.since = shiftTime(_activationWait.since, gap);
  _noRoomWalk.since = shiftTime(_noRoomWalk.since, gap);
  _memorialGateWaitAt = shiftTime(_memorialGateWaitAt, gap);
  _cpTravel.sentAt = shiftTime(_cpTravel.sentAt, gap);
  _wellPostBossLastAt = shiftTime(_wellPostBossLastAt, gap);
  _wellPostBossStartedAt = shiftTime(_wellPostBossStartedAt, gap);
  _qStallMon.reset();
  _qRefill.shiftClock(gap);
});

export function getQuestEngineTimersForTest() {
  return {
    activationSince: _activationWait.since,
    noRoomSince: _noRoomWalk.since,
    memorialGateWaitAt: _memorialGateWaitAt,
    cpSentAt: _cpTravel.sentAt,
    wellLastAt: _wellPostBossLastAt,
    wellStartedAt: _wellPostBossStartedAt,
  };
}

export function setQuestEngineTimersForTest(o) {
  if ('activationSince' in o) _activationWait.since = o.activationSince;
  if ('noRoomSince' in o) _noRoomWalk.since = o.noRoomSince;
  if ('memorialGateWaitAt' in o) _memorialGateWaitAt = o.memorialGateWaitAt;
  if ('cpSentAt' in o) _cpTravel.sentAt = o.cpSentAt;
  if ('wellLastAt' in o) _wellPostBossLastAt = o.wellLastAt;
  if ('wellStartedAt' in o) _wellPostBossStartedAt = o.wellStartedAt;
}
