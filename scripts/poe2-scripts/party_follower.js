import { POE2Cache } from './poe2_cache.js';
import { coerceScalarToDefaultType } from './Settings.js';
import { sendSmoothMoveDir, stopMovement } from './movement.js';
import { OFFSETS, isInGameMemorySafe, isUserPtr, ru32 } from './core/offsets.js';
import { buildInteractPacket, sendPacketSafe, isValidServerEntityId } from './core/packets.js';
import {
  bodyLineClear,
  findOctilePath,
  steerAroundLocalObstacles,
  collectWorldObstacles,
  createObstacleTester,
} from './core/pathfinder.js';
import { createSafeStore } from './core/safe_store.js';
import { isSekhemaPortalHazard } from './core/sekhema_guard.js';
import { isPlayerFrozenEffective, hasAilmentGroup } from './core/trigger_engine.js';
import { isEmbeddedWindowMode, onSessionReset } from './core/unified_menu_host.js';
import { MB } from './movement_broker.js';
import { registerDeadlineShift, shiftTime } from './core/session/clock.js';
import { isNonMapArea } from './generated/world_areas_db.js';
import { hasCursorItem } from './inventory.js';
import { executeRotationOnTarget, channelArbiterTick, resetChannel } from './rotation_builder.js';
import {
  PALETTE,
  colorToU32,
  rawDrawText,
  getCachedMV,
  getEffectiveAvailWidth,
  clampWindowToViewport,
  withTheme,
  withWindow,
  setStandaloneWindowHints,
  withCard,
  uiKpiStrip,
  uiChipGroup,
  uiToggle,
  uiSliderInt,
  uiTextInput,
  uiButton,
  uiHelpMarker,
  drawEdgePointer,
  gradientDivider,
  gradientHeaderBar,
  dockButton,
} from './core/imgui_theme.js';

export const PLUGIN_NAME = 'party_follower';
export const FOLLOWER_LOCK_SOURCE = 'party_follower';
export const FOLLOWER_LOCK_PRIO = 55;
const GRID_TO_WORLD = 250 / 23;
const MIN_SAFE_MOVE_PACE_MS = 95;
const TRANSITION_INTERACT_CD_MS = 1600;
const TRANSITION_RX = /Portal|AreaTransition|AbyssSubAreaTransition|MultiplexPortal/i;

export const FOLLOWER_DEFAULTS = Object.freeze({
  enabled: false,
  leaderName: '',
  followMode: 'combat_follow',
  followDist: 34,
  stopDist: 18,
  presenceRadius: 60,
  maxFollowDist: 220,
  autoTakePortals: true,
  portalSearchDist: 20,
  aurabotSelfBuffs: false,
  movePaceMs: 110,
  showLeaderOverlay: true,
});

const MODE_CHIPS = [
  { id: 'combat_follow', label: 'Combat Follow', tone: 'emerald', tooltip: 'Balanced 34u follow distance' },
  { id: 'tight_aurabot', label: 'Tight Aurabot', tone: 'gold', tooltip: 'Stays within 24u aura radius + self buffs' },
  { id: 'passive_follow', label: 'Passive', tone: 'cyan', tooltip: 'Relaxed follow, never runs combat rotation' },
];

const _store = createSafeStore({
  path: '../../data/party_follower.json',
  debounceMs: 400,
  defaults: { ...FOLLOWER_DEFAULTS },
});

let _cfg = { ...FOLLOWER_DEFAULTS };
let _initialized = false;
let _lastMoveAt = 0;
let _lastInteractAt = 0;
let _lastBuffTickAt = 0;
let _wasMoving = false;
let _status = 'IDLE';
let _leaderSnap = null;
let _followerPathCache = null;
const FOLLOWER_OBS_CACHE_MS = 300;
let _followerObsCache = null;
export function resetFollowerObstacleCache() {
  _followerObsCache = null;
}

const FOLLOWER_ASTAR_CACHE_MS = 400;
const FOLLOWER_ASTAR_PAD = 36;
const FOLLOWER_ASTAR_MAX_LOCAL_DIM = 240;
const FOLLOWER_ASTAR_MAX_PLAN_DIST = 150;

export function computeFollowerStepDelta(api, player, targetGX, targetGY, now = Date.now()) {
  const px = Math.round(Number(player?.gridX));
  const py = Math.round(Number(player?.gridY));
  const tx = Math.round(Number(targetGX));
  const ty = Math.round(Number(targetGY));
  if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(tx) || !Number.isFinite(ty)) {
    return { dx: 0, dy: 0, mode: 'invalid' };
  }
  const directDx = tx - px;
  const directDy = ty - py;
  const walkFn =
    api && typeof api.isWalkable === 'function'
      ? (gx, gy) =>
          typeof POE2Cache.isWalkableCached === 'function'
            ? Boolean(POE2Cache.isWalkableCached(gx, gy, api))
            : Boolean(api.isWalkable(gx, gy))
      : null;
  if (!walkFn) {
    return { dx: directDx, dy: directDy, mode: 'direct' };
  }

  let obsTester = null;
  const oc = _followerObsCache;
  if (
    oc &&
    now >= oc.at &&
    now - oc.at < FOLLOWER_OBS_CACHE_MS &&
    Math.abs(oc.px - px) <= 2 &&
    Math.abs(oc.py - py) <= 2 &&
    Math.abs(oc.tx - tx) <= 4 &&
    Math.abs(oc.ty - ty) <= 4
  ) {
    obsTester = oc.tester;
  } else {
    try {
      const ents = POE2Cache.getEntities?.({ maxDistance: 160, lightweight: true, includeTileEntities: true }) || [];
      const obs = collectWorldObstacles(api, ents, {
        targetX: tx,
        targetY: ty,
        excludeRadius: 7,
        bodyPad: 1,
        playerX: px,
        playerY: py,
        now,
      });
      if (obs.length > 0) obsTester = createObstacleTester(obs);
    } catch (_) {
      obsTester = null;
    }
    _followerObsCache = { tester: obsTester, at: now, px, py, tx, ty };
  }
  const obsWalkFn =
    obsTester && obsTester.hardCount > 0 ? (gx, gy) => walkFn(gx, gy) && !obsTester.isHardBlocked(gx, gy) : walkFn;

  if (bodyLineClear(obsWalkFn, px, py, tx, ty, 1.5, 512)) {
    _followerPathCache = null;
    return { dx: directDx, dy: directDy, mode: 'direct' };
  }

  const rawDist = Math.hypot(directDx, directDy);
  let planTx = tx;
  let planTy = ty;
  if (rawDist > FOLLOWER_ASTAR_MAX_PLAN_DIST) {
    const scale = FOLLOWER_ASTAR_MAX_PLAN_DIST / rawDist;
    planTx = Math.round(px + directDx * scale);
    planTy = Math.round(py + directDy * scale);
  }

  let path = null;
  const cachedValid =
    _followerPathCache &&
    now - _followerPathCache.computedAt < FOLLOWER_ASTAR_CACHE_MS &&
    Math.hypot(_followerPathCache.tx - planTx, _followerPathCache.ty - planTy) <= 12 &&
    !(obsTester && obsTester.hardCount > 0 && obsTester.pathHitsHard(_followerPathCache.path));
  if (cachedValid) {
    path = _followerPathCache.path;
  } else {
    const minX = Math.max(0, Math.min(px, planTx) - FOLLOWER_ASTAR_PAD);
    const minY = Math.max(0, Math.min(py, planTy) - FOLLOWER_ASTAR_PAD);
    const maxX = Math.max(px, planTx) + FOLLOWER_ASTAR_PAD;
    const maxY = Math.max(py, planTy) + FOLLOWER_ASTAR_PAD;
    const localW = maxX - minX + 1;
    const localH = maxY - minY + 1;
    if (localW > 2 && localH > 2 && localW <= FOLLOWER_ASTAR_MAX_LOCAL_DIM && localH <= FOLLOWER_ASTAR_MAX_LOCAL_DIM) {
      const localGrid = {
        width: localW,
        height: localH,
        isWalkable: (lx, ly) => obsWalkFn(minX + lx, minY + ly),
      };
      const localPath = findOctilePath(localGrid, px - minX, py - minY, planTx - minX, planTy - minY, {
        timeBudgetMs: 4,
        allowPartial: true,
        snapRadius: 12,
        stringPull: true,
        nearWallPenalty: 2.2,
        nearWallRadius: 2,
        bodyRadius: 1.5,
      });
      if (Array.isArray(localPath) && localPath.length > 0) {
        path = localPath.map((pt) => ({ x: minX + pt.x, y: minY + pt.y }));
        _followerPathCache = { path, tx: planTx, ty: planTy, computedAt: now };
      }
    }
  }

  if (Array.isArray(path) && path.length > 0) {
    let closestIdx = 0;
    let closestDist = Infinity;
    for (let i = 0; i < path.length; i++) {
      const d = Math.hypot(path[i].x - px, path[i].y - py);
      if (d < closestDist) {
        closestDist = d;
        closestIdx = i;
      }
    }
    let wp = path[path.length - 1];
    for (let i = closestIdx + 1; i < path.length; i++) {
      if (Math.hypot(path[i].x - px, path[i].y - py) >= 4) {
        wp = path[i];
        break;
      }
    }
    const steered = steerAroundLocalObstacles(obsWalkFn, px, py, wp.x - px, wp.y - py, {
      bodyRadius: 1.2,
      probeDist: 8,
    });
    if (steered.dx !== 0 || steered.dy !== 0) {
      return { dx: steered.dx, dy: steered.dy, mode: 'astar', waypoint: wp };
    }
    _followerPathCache = null;
  }

  const fallbackSteered = steerAroundLocalObstacles(obsWalkFn, px, py, directDx, directDy, {
    bodyRadius: 1.2,
    probeDist: 8,
  });
  return { dx: fallbackSteered.dx, dy: fallbackSteered.dy, mode: 'direct_fallback' };
}

function ensureInit() {
  if (_initialized) return;
  _initialized = true;
  try {
    const loaded = _store.load();
    if (loaded && typeof loaded === 'object') {
      _cfg = { ...FOLLOWER_DEFAULTS, ...loaded };
      for (const k of Object.keys(FOLLOWER_DEFAULTS))
        _cfg[k] = coerceScalarToDefaultType(_cfg[k], FOLLOWER_DEFAULTS[k]);
    }
  } catch (_) {
    _cfg = { ...FOLLOWER_DEFAULTS };
  }
}

function saveCfg(key, val) {
  _cfg[key] = val;
  try {
    _store.save({ ..._cfg });
  } catch (_) {}
}

function saveCfgPatch(patch) {
  Object.assign(_cfg, patch);
  try {
    _store.save({ ..._cfg });
  } catch (_) {}
}

function haltFollowerMove(allowStopPacket = true) {
  if (_wasMoving) {
    const foreignLock = Boolean(POE2Cache.isMovementLocked?.(FOLLOWER_LOCK_SOURCE, FOLLOWER_LOCK_PRIO));
    const mbBlocked = Boolean(MB && typeof MB.avail === 'function' && !MB.avail(FOLLOWER_LOCK_SOURCE, 4));
    if (allowStopPacket && !foreignLock && !mbBlocked) {
      try {
        stopMovement(FOLLOWER_LOCK_SOURCE);
      } catch (_) {}
    }
    _wasMoving = false;
  }
  POE2Cache.releaseMovementLock?.(FOLLOWER_LOCK_SOURCE);
}

const FOLLOWER_NON_LEADER_PATH_RX = /(?:rogueexile|mirage|clone|ancestralspirit|totem|hallofgrandmasters)/i;

function isPlayerHardCCd(player) {
  if (!player) return false;
  if (isPlayerFrozenEffective(player)) return true;
  const buffs = Array.isArray(player.buffs) ? player.buffs : null;
  if (!buffs || buffs.length === 0) return false;
  return (
    hasAilmentGroup(buffs, 'heavy_stun') ||
    hasAilmentGroup(buffs, 'petrified') ||
    hasAilmentGroup(buffs, 'pinned') ||
    hasAilmentGroup(buffs, 'electrocuted')
  );
}

export function findPartyLeader(entities, localPlayer, leaderName = '', preferredId = 0) {
  if (!Array.isArray(entities) || !localPlayer) return null;
  const want = String(leaderName || '')
    .trim()
    .toLowerCase();
  const stickId = !want && Number.isInteger(preferredId) && preferredId > 0 ? preferredId : 0;
  let stickyMatch = null;
  let best = null;
  let bestDist = Infinity;

  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!e || e.isLocalPlayer || e.id === localPlayer.id) continue;
    if (e.isHostile === true || e.reaction === 2) continue;
    if (
      e.entityType === 'Monster' ||
      e.entityType === 'MonsterFriendly' ||
      e.entitySubtype === 'MonsterFriendly' ||
      e.isMinion === true ||
      e.isTotem === true ||
      e.isMine === true ||
      e.isClone === true
    ) {
      continue;
    }
    const rawPath = String(e.baseEntityPath || e.path || '');
    if (rawPath && FOLLOWER_NON_LEADER_PATH_RX.test(rawPath)) continue;
    const isPlayer = e.entityType === 'Player' || e.isPlayer === true || rawPath.indexOf('Metadata/Characters/') !== -1;
    if (!isPlayer) continue;
    if (
      e.isAlive === false ||
      e.isDead === true ||
      (Number(e.healthMax) > 0 && Number(e.healthCurrent ?? 1) <= 0) ||
      !Number.isFinite(e.gridX) ||
      !Number.isFinite(e.gridY)
    ) {
      continue;
    }

    const eName = String(e.playerName || e.renderName || e.name || '').trim();
    if (want && eName.toLowerCase().indexOf(want) === -1) continue;

    const dist = Math.hypot(e.gridX - localPlayer.gridX, e.gridY - localPlayer.gridY);
    const makeSnap = () => {
      const hpMax = Number(e.healthMax) || 0;
      const hpPct =
        hpMax > 0 && Number.isFinite(Number(e.healthCurrent))
          ? Math.max(0, Math.min(100, Math.round((Number(e.healthCurrent) / hpMax) * 100)))
          : null;
      return {
        entity: e,
        id: e.id || 0,
        name: eName || `Player#${e.id || 0}`,
        gridX: e.gridX,
        gridY: e.gridY,
        worldX: Number.isFinite(e.worldX) ? e.worldX : e.gridX * GRID_TO_WORLD,
        worldY: Number.isFinite(e.worldY) ? e.worldY : e.gridY * GRID_TO_WORLD,
        worldZ: Number.isFinite(e.worldZ) ? e.worldZ : Number.isFinite(localPlayer.worldZ) ? localPlayer.worldZ : 0,
        dist,
        hpPct,
      };
    };
    if (stickId && e.id === stickId) {
      stickyMatch = makeSnap();
    }
    if (dist < bestDist) {
      bestDist = dist;
      best = makeSnap();
    }
  }
  return stickyMatch || best;
}

function hasDeadMatchingLeader(entities, localPlayer, leaderName = '', lastSnap = null) {
  if (!Array.isArray(entities) || !localPlayer) return false;
  const want = String(leaderName || '')
    .trim()
    .toLowerCase();
  const snapId = lastSnap?.id || 0;
  const snapName = String(lastSnap?.name || '')
    .trim()
    .toLowerCase();

  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!e || e.isLocalPlayer || e.id === localPlayer.id) continue;
    if (e.isHostile === true || e.reaction === 2) continue;
    if (
      e.entityType === 'Monster' ||
      e.entityType === 'MonsterFriendly' ||
      e.entitySubtype === 'MonsterFriendly' ||
      e.isMinion === true ||
      e.isTotem === true ||
      e.isMine === true ||
      e.isClone === true
    ) {
      continue;
    }
    const rawPath = String(e.baseEntityPath || e.path || '');
    if (rawPath && FOLLOWER_NON_LEADER_PATH_RX.test(rawPath)) continue;
    const isPlayer = e.entityType === 'Player' || e.isPlayer === true || rawPath.indexOf('Metadata/Characters/') !== -1;
    if (!isPlayer) continue;

    const isDead =
      e.isAlive === false || e.isDead === true || (Number(e.healthMax) > 0 && Number(e.healthCurrent ?? 1) <= 0);
    if (!isDead) continue;

    const eName = String(e.playerName || e.renderName || e.name || '')
      .trim()
      .toLowerCase();
    if (want) {
      if (eName.indexOf(want) !== -1) return true;
      continue;
    }
    if ((snapId && e.id === snapId) || (snapName && eName && eName === snapName)) {
      return true;
    }
  }
  return false;
}
export function evaluateLeaderPresenceState(leaderSnap, presenceRadius = 60) {
  if (!leaderSnap || !Number.isFinite(Number(leaderSnap.dist))) {
    return { inPresence: false, hpPct: null, lowHpAlert: false, badge: 'NO LEADER', label: '', tone: 'muted' };
  }
  const rad = Math.max(20, Math.min(140, Number(presenceRadius) || 60));
  const dist = Math.max(0, Number(leaderSnap.dist));
  const inPresence = dist <= rad;
  const hpPct =
    leaderSnap.hpPct !== null && leaderSnap.hpPct !== undefined && Number.isFinite(Number(leaderSnap.hpPct))
      ? Math.max(0, Math.min(100, Math.round(Number(leaderSnap.hpPct))))
      : null;
  const lowHpAlert = hpPct !== null && hpPct > 0 && hpPct <= 45;
  const badge = lowHpAlert ? `LOW HP ${hpPct}%` : inPresence ? 'IN AURA' : 'OUT OF AURA';
  const tone = lowHpAlert ? 'crimson' : inPresence ? 'emerald' : 'amber';
  const hpTag = hpPct !== null ? ` | ${hpPct}% HP` : '';
  const label = `LEADER: ${leaderSnap.name || 'Carry'} (${Math.round(dist)}u | ${badge}${hpTag})`;
  return { inPresence, hpPct, lowHpAlert, badge, label, tone };
}

const FOLLOWER_NON_TRANSITION_TYPES = new Set([
  'Monster',
  'MonsterFriendly',
  'Item',
  'WorldItem',
  'NPC',
  'Npc',
  'Player',
  'Chest',
]);
const FOLLOWER_DECORATIVE_PORTAL_RX =
  /portal[\s_-]*(?:effect|platform|blocker|marker|pedestal|beam|ring|ritual)|(?:breach|ritual|abyss|delirium|expedition|harvest|ultimatum)[\s_-]*portal|mapdeviceportalfx|waypoint|checkpoint/i;
const FOLLOWER_SPECIAL_PORTAL_RX =
  /(?:^|[/\\])town_portals[/\\]|3_12[/\\]objects[/\\]timeportal|3_town[/\\]objects[/\\]townpastportal/i;

export function findLeaderTransition(entities, refX, refY, maxDist = 42) {
  if (!Array.isArray(entities) || !Number.isFinite(refX) || !Number.isFinite(refY)) return null;
  let best = null;
  let bestDist = maxDist;
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!e || !isValidServerEntityId(e.id) || !Number.isFinite(e.gridX) || !Number.isFinite(e.gridY)) continue;
    if (e.isTargetable === false || e.hiddenFromPlayer === true || e.meetsQuestState === false) continue;
    if (
      e.isHostile === true ||
      e.reaction === 1 ||
      e.reaction === 2 ||
      e.isMinion === true ||
      e.isFriendly === true ||
      e.isAllied === true ||
      e.isMine === true ||
      e.isTotem === true ||
      e.isClone === true
    ) {
      continue;
    }
    if (FOLLOWER_NON_TRANSITION_TYPES.has(String(e.entityType || '')) || e.entitySubtype === 'MonsterFriendly')
      continue;
    if (isSekhemaPortalHazard(e)) continue;
    const rawPath = String(e.baseEntityPath || e.path || e.name || '');
    const lowPath = rawPath.toLowerCase();
    const displayName = String(e.renderName || '');
    if (
      FOLLOWER_DECORATIVE_PORTAL_RX.test(lowPath) ||
      (displayName && FOLLOWER_DECORATIVE_PORTAL_RX.test(displayName))
    ) {
      continue;
    }
    const isSpecialPortal = FOLLOWER_SPECIAL_PORTAL_RX.test(lowPath);
    if (!isSpecialPortal && (e.entityType === 'Effect' || lowPath.includes('/effects/'))) continue;
    const meta = `${e.entityType || ''} ${rawPath}`;
    const isTrans =
      e.entityType === 'AreaTransition' || e.entityType === 'Portal' || isSpecialPortal || TRANSITION_RX.test(meta);
    if (!isTrans) continue;
    const d = Math.hypot(e.gridX - refX, e.gridY - refY);
    if (d <= bestDist) {
      bestDist = d;
      best = { entity: e, dist: d };
    }
  }
  return best;
}

let _lastPortalTransProbeAt = 0;
let _lastPortalEntProbeAt = 0;
let _lastPlayerFallbackProbeAt = 0;
let _cachedFallbackLeader = null;
let _cachedFallbackLeaderDead = false;
let _cachedPortalTarget = null;

registerDeadlineShift('party_follower', (gap) => {
  if (_leaderSnap) _leaderSnap.seenAt = shiftTime(_leaderSnap.seenAt, gap);
  if (_cachedPortalTarget) _cachedPortalTarget.seenAt = shiftTime(_cachedPortalTarget.seenAt, gap);
});

function resolveAreaTransitionEntityIds(api, areaTrans, tileEnts) {
  const out = [];
  for (let i = 0; i < areaTrans.length; i++) {
    const t = areaTrans[i];
    if (!t || !Number.isFinite(t.gridX) || !Number.isFinite(t.gridY)) continue;
    const kind = String(t.kind || '').toLowerCase();
    if (kind && kind !== 'transition' && kind !== 'portal' && kind !== 'area_transition' && kind !== 'areatransition') {
      continue;
    }
    if (/waypoint|checkpoint/i.test(String(t.path || t.name || t.renderName || ''))) continue;
    let id = isValidServerEntityId(t.id) ? t.id : 0;
    if (!id && api && isUserPtr(t.address) && isInGameMemorySafe(api)) {
      const memId = ru32(api, Number(t.address) + OFFSETS.ENTITY.Id);
      if (isValidServerEntityId(memId)) id = memId;
    }
    if (!id && Array.isArray(tileEnts)) {
      let bestD = 3.5;
      for (let j = 0; j < tileEnts.length; j++) {
        const te = tileEnts[j];
        if (!te || !isValidServerEntityId(te.id) || !Number.isFinite(te.gridX) || !Number.isFinite(te.gridY)) continue;
        const d = Math.hypot(te.gridX - t.gridX, te.gridY - t.gridY);
        if (d <= bestD) {
          bestD = d;
          id = te.id;
        }
      }
    }
    if (!isValidServerEntityId(id)) continue;
    out.push({
      ...t,
      id,
      entityType: t.entityType || 'AreaTransition',
      isTargetable: t.isTargetable !== false,
    });
  }
  return out;
}

function tryFollowLeaderThroughPortal(api, player, entities, cfg, paceMs, now) {
  if (!cfg.autoTakePortals) {
    _cachedPortalTarget = null;
    return null;
  }
  const hasActiveLockedPortal = Boolean(
    _cachedPortalTarget &&
    _cachedPortalTarget.entity &&
    isValidServerEntityId(_cachedPortalTarget.entity.id) &&
    now >= _cachedPortalTarget.seenAt &&
    now - _cachedPortalTarget.seenAt <= 25000
  );
  if (!hasActiveLockedPortal && (!_leaderSnap || now - _leaderSnap.seenAt > 12000)) {
    _cachedPortalTarget = null;
    return null;
  }
  const refX = _leaderSnap ? _leaderSnap.gridX : _cachedPortalTarget.entity.gridX;
  const refY = _leaderSnap ? _leaderSnap.gridY : _cachedPortalTarget.entity.gridY;
  const searchDist = Number(cfg.portalSearchDist) || 20;
  let trans = findLeaderTransition(entities, refX, refY, searchDist);
  let lastTileEnts = null;
  if (
    !trans &&
    typeof POE2Cache.getEntities === 'function' &&
    (now < _lastPortalEntProbeAt || now - _lastPortalEntProbeAt >= 250)
  ) {
    _lastPortalEntProbeAt = now;
    const otherEnts =
      POE2Cache.getEntities({ type: 'Other', lightweight: true, includeBuffs: false, includeTileEntities: true }) || [];
    if (otherEnts.length > 0) {
      trans = findLeaderTransition(otherEnts, refX, refY, searchDist);
    }
    if (!trans) {
      lastTileEnts = POE2Cache.getEntities({ lightweight: true, includeBuffs: false, includeTileEntities: true }) || [];
      if (lastTileEnts.length > 0) {
        trans = findLeaderTransition(lastTileEnts, refX, refY, searchDist);
      }
    }
  }
  if (
    !trans &&
    typeof api?.getAreaTransitions === 'function' &&
    (now < _lastPortalTransProbeAt || now - _lastPortalTransProbeAt >= 500)
  ) {
    _lastPortalTransProbeAt = now;
    try {
      const areaTrans = api.getAreaTransitions() || [];
      if (Array.isArray(areaTrans) && areaTrans.length > 0) {
        const resolved = resolveAreaTransitionEntityIds(api, areaTrans, lastTileEnts);
        if (resolved.length > 0) {
          trans = findLeaderTransition(resolved, refX, refY, searchDist);
        }
      }
    } catch (_) {}
  }
  if (trans) {
    _cachedPortalTarget = { entity: trans.entity, dist: trans.dist, seenAt: now };
  } else if (hasActiveLockedPortal) {
    const cachedDist = Math.hypot(
      _cachedPortalTarget.entity.gridX - player.gridX,
      _cachedPortalTarget.entity.gridY - player.gridY
    );
    if (cachedDist <= 28) {
      _cachedPortalTarget = null;
      return null;
    }
    trans = _cachedPortalTarget;
  }
  if (!trans) return null;

  const pDist = Math.hypot(trans.entity.gridX - player.gridX, trans.entity.gridY - player.gridY);
  if (pDist <= 16) {
    haltFollowerMove();
    const cursorBusy = Boolean(hasCursorItem());
    const actionBusy = Boolean(POE2Cache.isActionBusy?.(FOLLOWER_LOCK_SOURCE));
    if (!cursorBusy && !actionBusy && now - _lastInteractAt >= TRANSITION_INTERACT_CD_MS) {
      const claimed =
        typeof POE2Cache.claimInteraction === 'function'
          ? POE2Cache.claimInteraction(FOLLOWER_LOCK_SOURCE, trans.entity.id, 1200)
          : true;
      if (!claimed) {
        _status = 'PORTAL WAIT';
        return { status: _status, acted: false };
      }
      const ok = sendPacketSafe(
        api,
        buildInteractPacket(trans.entity.id, Math.round(trans.entity.gridX), Math.round(trans.entity.gridY))
      );
      if (ok) {
        _lastInteractAt = now;
      } else {
        POE2Cache.releaseInteraction?.(FOLLOWER_LOCK_SOURCE);
      }
      _status = ok ? 'ENTERING PORTAL' : 'PORTAL WAIT';
      return { status: _status, acted: ok };
    }
    _status = cursorBusy ? 'CURSOR BUSY' : 'PORTAL WAIT';
    return { status: _status, acted: false };
  }
  if (now - _lastMoveAt >= paceMs) {
    const lockOk =
      typeof POE2Cache.requestMovementLock === 'function'
        ? POE2Cache.requestMovementLock(FOLLOWER_LOCK_SOURCE, 260, FOLLOWER_LOCK_PRIO)
        : true;
    if (lockOk) {
      const pStep = computeFollowerStepDelta(api, player, trans.entity.gridX, trans.entity.gridY, now);
      if (sendSmoothMoveDir(pStep.dx, pStep.dy)) {
        _lastMoveAt = now;
        _wasMoving = true;
        _status = pStep.mode === 'astar' ? 'TO PORTAL (A*)' : 'TO PORTAL';
        return { status: _status, acted: true, pathMode: pStep.mode };
      }
      POE2Cache.releaseMovementLock?.(FOLLOWER_LOCK_SOURCE);
    }
  }
  _status = 'TO PORTAL';
  return { status: _status, acted: false };
}

function checkFollowerPreconditions(cfg, now) {
  if (!cfg.enabled) {
    haltFollowerMove();
    _status = 'OFF';
    return { blocked: { status: _status, acted: false } };
  }
  if (POE2Cache.inLoadingTransition) {
    haltFollowerMove();
    _status = 'LOADING';
    return { blocked: { status: _status, acted: false } };
  }
  const api = POE2Cache.getRawPOE2();
  if (api && !isInGameMemorySafe(api)) {
    haltFollowerMove();
    _status = 'STANDBY';
    return { blocked: { status: _status, acted: false } };
  }
  const curAreaInfo = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  if (curAreaInfo && curAreaInfo.isLoaded === false) {
    haltFollowerMove();
    _status = 'LOADING';
    return { blocked: { status: _status, acted: false } };
  }
  const player = POE2Cache.getLocalPlayer();
  if (!api || !player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) {
    haltFollowerMove();
    _status = 'NO PLAYER';
    return { blocked: { status: _status, acted: false } };
  }
  if (
    player.isAlive === false ||
    player.isDead === true ||
    (player.healthMax > 0 && (player.healthCurrent || 0) <= 0)
  ) {
    haltFollowerMove();
    _status = 'DEAD';
    return { blocked: { status: _status, acted: false } };
  }
  if (isPlayerHardCCd(player)) {
    haltFollowerMove();
    _status = 'HARD CC';
    return { blocked: { status: _status, acted: false } };
  }
  if (hasCursorItem()) {
    haltFollowerMove();
    _status = 'CURSOR BUSY';
    return { blocked: { status: _status, acted: false } };
  }
  const dodgeUntil = POE2Cache.dodgeRollUntil || 0;
  const stashBusy = Boolean(POE2Cache.isStashTransferLocked?.());
  const h = MB && MB.hold ? MB.hold : null;
  const mbHold = Boolean(
    h &&
    h.owner &&
    h.owner !== 'nav' &&
    h.owner !== FOLLOWER_LOCK_SOURCE &&
    h.at > 0 &&
    (now >= h.at ? now - h.at < MB.WINDOW : true) &&
    h.prio <= 4
  );
  if (stashBusy) {
    haltFollowerMove(true);
    _status = 'YIELDING';
    return { blocked: { status: _status, acted: false } };
  }
  if (
    (dodgeUntil && now < dodgeUntil) ||
    mbHold ||
    POE2Cache.isMovementLocked?.(FOLLOWER_LOCK_SOURCE, FOLLOWER_LOCK_PRIO)
  ) {
    _wasMoving = false;
    POE2Cache.releaseMovementLock?.(FOLLOWER_LOCK_SOURCE);
    _status = 'YIELDING';
    return { blocked: { status: _status, acted: false } };
  }
  return { api, player, curAreaInfo };
}

function stepFollowActiveLeader(api, player, leader, cfg, paceMs, now) {
  _leaderSnap = { ...leader, seenAt: now };
  const followDist = Math.max(12, Number(cfg.followDist) || 34);
  const stopDist = Math.max(8, Math.min(followDist - 4, Number(cfg.stopDist) || 18));
  const maxFollowDist = Number(cfg.maxFollowDist) || 220;

  const activeMoveLock = typeof POE2Cache.getMovementLock === 'function' ? POE2Cache.getMovementLock() : null;
  const portalBusy = Boolean(activeMoveLock && activeMoveLock.source === 'portal_taker' && now < activeMoveLock.until);
  const lootOrInteractBusy =
    portalBusy || (POE2Cache.lootHoldUntil || 0) > now || Boolean(POE2Cache.isActionBusy?.(FOLLOWER_LOCK_SOURCE));
  if (lootOrInteractBusy && (portalBusy || leader.dist <= maxFollowDist * 0.75)) {
    haltFollowerMove(false);
    _status = 'YIELDING';
    return { status: _status, acted: false, leaderDist: leader.dist };
  }

  const areaInfo = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  const inSafeZone = Boolean(areaInfo && isNonMapArea(areaInfo));
  if (cfg.aurabotSelfBuffs && cfg.followMode !== 'passive_follow' && !inSafeZone) {
    try {
      channelArbiterTick();
    } catch (_) {}
    if (now - _lastBuffTickAt >= 500) {
      _lastBuffTickAt = now;
      try {
        if (executeRotationOnTarget(null, 0, { selfOnly: true })) {
          haltFollowerMove(true);
          _status = 'AURABOT BUFF';
          return { status: _status, acted: true, leaderDist: leader.dist };
        }
      } catch (_) {}
    }
  }

  if (leader.dist <= stopDist || (!_wasMoving && leader.dist <= followDist)) {
    haltFollowerMove();
    _status = 'IN RANGE';
    return { status: _status, acted: false, leaderDist: leader.dist };
  }
  if (leader.dist > maxFollowDist) {
    haltFollowerMove();
    _status = 'TOO FAR';
    return { status: _status, acted: false, leaderDist: leader.dist };
  }

  if (now - _lastMoveAt >= paceMs) {
    const lockOk =
      typeof POE2Cache.requestMovementLock === 'function'
        ? POE2Cache.requestMovementLock(FOLLOWER_LOCK_SOURCE, 260, FOLLOWER_LOCK_PRIO)
        : true;
    if (lockOk) {
      const step = computeFollowerStepDelta(api, player, leader.gridX, leader.gridY, now);
      if (sendSmoothMoveDir(step.dx, step.dy)) {
        _lastMoveAt = now;
        _wasMoving = true;
        _status = step.mode === 'astar' ? 'FOLLOWING (A*)' : 'FOLLOWING';
        return { status: _status, acted: true, leaderDist: leader.dist, pathMode: step.mode };
      }
      POE2Cache.releaseMovementLock?.(FOLLOWER_LOCK_SOURCE);
    }
  }
  _status = 'FOLLOWING';
  return { status: _status, acted: false, leaderDist: leader.dist };
}

export function tickPartyFollower(rawCfg = _cfg, now = Date.now()) {
  const cfg = rawCfg === _cfg ? _cfg : { ...FOLLOWER_DEFAULTS, ...(rawCfg || {}) };
  const pre = checkFollowerPreconditions(cfg, now);
  if (pre.blocked) return pre.blocked;
  const { api, player } = pre;

  const entities = POE2Cache.getSharedEntities?.() || [];
  const preferredId = !String(cfg.leaderName || '').trim() && _leaderSnap ? _leaderSnap.id || 0 : 0;
  let leader = findPartyLeader(entities, player, cfg.leaderName, preferredId);
  let playerFallbackEnts = null;
  if (leader) {
    _cachedFallbackLeader = null;
    _cachedFallbackLeaderDead = false;
    _cachedPortalTarget = null;
  } else if (typeof POE2Cache.getEntities === 'function') {
    if (now < _lastPlayerFallbackProbeAt || now - _lastPlayerFallbackProbeAt >= 250) {
      _lastPlayerFallbackProbeAt = now;
      playerFallbackEnts = POE2Cache.getEntities({ type: 'Player', lightweight: true, includeBuffs: false }) || [];
      if (playerFallbackEnts.length > 0) {
        leader = findPartyLeader(playerFallbackEnts, player, cfg.leaderName, preferredId);
      }
      _cachedFallbackLeader = leader || null;
      _cachedFallbackLeaderDead =
        !leader && playerFallbackEnts.length > 0
          ? hasDeadMatchingLeader(playerFallbackEnts, player, cfg.leaderName, _leaderSnap)
          : false;
    } else if (_cachedFallbackLeader) {
      leader = {
        ..._cachedFallbackLeader,
        dist: Math.hypot(_cachedFallbackLeader.gridX - player.gridX, _cachedFallbackLeader.gridY - player.gridY),
      };
    }
  }
  const paceMs = Math.max(MIN_SAFE_MOVE_PACE_MS, Number(cfg.movePaceMs) || 110);

  if (leader) {
    _cachedPortalTarget = null;
    return stepFollowActiveLeader(api, player, leader, cfg, paceMs, now);
  }

  const leaderDead =
    hasDeadMatchingLeader(entities, player, cfg.leaderName, _leaderSnap) ||
    _cachedFallbackLeaderDead ||
    (playerFallbackEnts ? hasDeadMatchingLeader(playerFallbackEnts, player, cfg.leaderName, _leaderSnap) : false);
  if (leaderDead) {
    haltFollowerMove();
    _status = 'LEADER DEAD';
    return { status: _status, acted: false };
  }

  const portalRes = tryFollowLeaderThroughPortal(api, player, entities, cfg, paceMs, now);
  if (portalRes) return portalRes;

  haltFollowerMove();
  _status = 'SEARCHING';
  return { status: _status, acted: false };
}

const _pfProjA = { x: 0, y: 0, visible: false };
const _pfProjB = { x: 0, y: 0, visible: false };
const _pfProjRay = { x: 0, y: 0, visible: false };
const _pfVecA = { x: 0, y: 0 };
const _pfVecB = { x: 0, y: 0 };

function projectLeaderWorld(api, wx, wy, wz, outBuf = null) {
  if (
    typeof POE2Cache.projectWorldToScreen === 'function' &&
    typeof POE2Cache.getVerifiedProjectionMatrix === 'function' &&
    POE2Cache.getVerifiedProjectionMatrix()
  ) {
    return outBuf ? POE2Cache.projectWorldToScreen(wx, wy, wz, outBuf) : POE2Cache.projectWorldToScreen(wx, wy, wz);
  }
  if (!api || typeof api.worldToScreen !== 'function') return null;
  try {
    const r = api.worldToScreen(wx, wy, wz);
    if (!r || !Number.isFinite(r.x) || !Number.isFinite(r.y)) return null;
    if (r.w !== undefined && (!Number.isFinite(r.w) || r.w <= 0)) return null;
    return r;
  } catch (_) {
    return null;
  }
}

export function computeOffscreenLeaderTargetPt(api, player, p0, p1, pwx, pwy, pwz, leaderSnap = _leaderSnap) {
  if (
    p1 &&
    Number.isFinite(p1.x) &&
    Number.isFinite(p1.y) &&
    (p1.w === undefined || (Number.isFinite(p1.w) && p1.w > 0))
  ) {
    return { x: p1.x, y: p1.y };
  }
  const snap = leaderSnap || _leaderSnap;
  if (!snap) return { x: p0.x, y: p0.y };
  const lwx = Number.isFinite(snap.worldX) ? snap.worldX : (snap.gridX || 0) * GRID_TO_WORLD;
  const lwy = Number.isFinite(snap.worldY) ? snap.worldY : (snap.gridY || 0) * GRID_TO_WORLD;
  const dx = lwx - pwx;
  const dy = lwy - pwy;
  const len = Math.hypot(dx, dy);
  if (len > 1e-3) {
    const pRay = projectLeaderWorld(api, pwx + (dx / len) * 200, pwy + (dy / len) * 200, pwz, _pfProjRay);
    if (pRay && Number.isFinite(pRay.x) && Number.isFinite(pRay.y) && Math.hypot(pRay.x - p0.x, pRay.y - p0.y) > 1) {
      return {
        x: p0.x + (pRay.x - p0.x) * 8,
        y: p0.y + (pRay.y - p0.y) * 8,
      };
    }
  }
  return {
    x: p0.x + ((snap.gridX || 0) - (player.gridX || 0)) * 20,
    y: p0.y - ((snap.gridY || 0) - (player.gridY || 0)) * 20,
  };
}

function drawLeaderOverlay() {
  if (!_cfg.enabled || !_cfg.showLeaderOverlay || !_leaderSnap) return;
  if (POE2Cache.inLoadingTransition) return;
  const api = POE2Cache.getRawPOE2();
  if (!api || !isInGameMemorySafe(api) || typeof api.worldToScreen !== 'function') return;
  const ovArea = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  if (ovArea && (ovArea.isLoaded === false || ovArea.isValid === false)) return;
  if (_leaderSnap.seenAt && Date.now() - _leaderSnap.seenAt > 12000) return;
  if (typeof ImGui === 'undefined' || typeof ImGui.getForegroundDrawList !== 'function') return;
  const player = POE2Cache.getLocalPlayer();
  if (
    !player ||
    player.isAlive === false ||
    player.isDead === true ||
    (player.healthMax > 0 && (player.healthCurrent || 0) <= 0)
  ) {
    return;
  }
  const pwx = Number.isFinite(player.worldX)
    ? player.worldX
    : Number.isFinite(player.gridX)
      ? player.gridX * GRID_TO_WORLD
      : NaN;
  const pwy = Number.isFinite(player.worldY)
    ? player.worldY
    : Number.isFinite(player.gridY)
      ? player.gridY * GRID_TO_WORLD
      : NaN;
  if (!Number.isFinite(pwx) || !Number.isFinite(pwy)) return;

  const dl = ImGui.getForegroundDrawList();
  if (!dl || typeof dl.addLine !== 'function') return;

  const pwz = Number.isFinite(player.worldZ) ? player.worldZ : 0;
  const p0 = projectLeaderWorld(api, pwx, pwy, pwz, _pfProjA);
  const p1 = projectLeaderWorld(api, _leaderSnap.worldX, _leaderSnap.worldY, _leaderSnap.worldZ, _pfProjB);
  if (!p0 || p0.visible === false || !Number.isFinite(p0.x) || !Number.isFinite(p0.y)) {
    return;
  }

  const pres = evaluateLeaderPresenceState(_leaderSnap, _cfg.presenceRadius);
  const palCol =
    pres.tone === 'crimson'
      ? PALETTE.crimson
      : pres.tone === 'amber'
        ? PALETTE.amber
        : _status.startsWith('FOLLOWING')
          ? PALETTE.emerald
          : PALETTE.cyan;
  const col = colorToU32(palCol);

  if (!p1 || p1.visible === false || !Number.isFinite(p1.x) || !Number.isFinite(p1.y)) {
    const vp = typeof ImGui.getMainViewport === 'function' ? ImGui.getMainViewport() : null;
    if (vp && vp.size && Number.isFinite(vp.size.x) && Number.isFinite(vp.size.y)) {
      const targetPt = computeOffscreenLeaderTargetPt(api, player, p0, p1, pwx, pwy, pwz);
      drawEdgePointer(dl, p0, targetPt, vp, col, {
        label: rawDrawText(pres.label),
      });
    }
    return;
  }

  _pfVecA.x = p0.x;
  _pfVecA.y = p0.y;
  _pfVecB.x = p1.x;
  _pfVecB.y = p1.y;
  dl.addLine(_pfVecA, _pfVecB, col, pres.lowHpAlert ? 2.4 : 1.8);
  if (typeof dl.addCircle === 'function') {
    dl.addCircle(_pfVecB, 16, col, 20, 2.0);
  }
  if (typeof dl.addText === 'function') {
    _pfVecA.x = p1.x - 54;
    _pfVecA.y = p1.y - 30;
    dl.addText(rawDrawText(pres.label), _pfVecA, col);
  }
}

function onEnable() {
  ensureInit();
}

function onDisable() {
  haltFollowerMove();
  POE2Cache.releaseInteraction?.(FOLLOWER_LOCK_SOURCE);
  try {
    resetChannel('follower-disable');
  } catch (_) {}
  _leaderSnap = null;
  _followerPathCache = null;
  _followerObsCache = null;
  _lastMoveAt = 0;
  _lastInteractAt = 0;
  _lastBuffTickAt = 0;
  _lastPortalTransProbeAt = 0;
  _lastPortalEntProbeAt = 0;
  _lastPlayerFallbackProbeAt = 0;
  _cachedFallbackLeader = null;
  _cachedFallbackLeaderDead = false;
  _cachedPortalTarget = null;
  _status = 'OFF';
}

if (POE2Cache && typeof POE2Cache.onAreaChange === 'function') {
  POE2Cache.onAreaChange(() => {
    haltFollowerMove();
    _leaderSnap = null;
    _followerPathCache = null;
    _followerObsCache = null;
    _lastInteractAt = 0;
    _lastPortalTransProbeAt = 0;
    _lastPortalEntProbeAt = 0;
    _lastPlayerFallbackProbeAt = 0;
    _cachedFallbackLeader = null;
    _cachedFallbackLeaderDead = false;
    _cachedPortalTarget = null;
  });
}

onSessionReset(() => {
  onDisable();
  _status = 'IDLE';
});

function onTick() {
  ensureInit();
  tickPartyFollower(_cfg, Date.now());
}

function onDraw() {
  ensureInit();
  drawLeaderOverlay();
}

function onDrawUI() {
  if (typeof Plugins !== 'undefined' && typeof Plugins.isUiVisible === 'function' && !Plugins.isUiVisible()) return;
  ensureInit();

  const winSize = { x: 520, y: 540 };
  const clampedPos = clampWindowToViewport(ImGui, { x: 240, y: 60 }, winSize, 8);
  setStandaloneWindowHints(ImGui, { size: winSize, pos: clampedPos, cond: ImGui.Cond?.FirstUseEver ?? 4 });

  const enMV = getCachedMV(ImGui, 'pf_en', !!_cfg.enabled);
  const nameMV = getCachedMV(ImGui, 'pf_leader', String(_cfg.leaderName || ''));
  const followMV = getCachedMV(ImGui, 'pf_follow_d', Number(_cfg.followDist) || 34);
  const stopMV = getCachedMV(ImGui, 'pf_stop_d', Number(_cfg.stopDist) || 18);
  const presMV = getCachedMV(ImGui, 'pf_pres_r', Number(_cfg.presenceRadius) || 60);
  const paceMV = getCachedMV(ImGui, 'pf_pace', Number(_cfg.movePaceMs) || 110);
  const portalMV = getCachedMV(ImGui, 'pf_portals', _cfg.autoTakePortals !== false);
  const auraMV = getCachedMV(ImGui, 'pf_aura', !!_cfg.aurabotSelfBuffs);
  const ovMV = getCachedMV(ImGui, 'pf_ov', _cfg.showLeaderOverlay !== false);

  withTheme(ImGui, () => {
    withWindow(ImGui, 'Party Follower & Aurabot', null, ImGui.WindowFlags.None, () => {
      if (!isEmbeddedWindowMode()) {
        gradientHeaderBar(ImGui, 'Party Follower & Aurabot', {
          tone: _cfg.enabled ? 'ok' : 'muted',
          badge: _status,
          badgeTone:
            _status.startsWith('FOLLOWING') || _status === 'IN RANGE'
              ? 'ok'
              : _status === 'LEADER DEAD' || _status === 'DEAD'
                ? 'err'
                : _cfg.enabled
                  ? 'info'
                  : 'muted',
          subtitle: _leaderSnap ? `Leader: ${_leaderSnap.name}` : 'Auto-lock nearest friendly player or set name',
        });
        const isDocked =
          typeof Plugins !== 'undefined' && typeof Plugins.isDocked === 'function' && Plugins.isDocked(PLUGIN_NAME);
        if (dockButton(ImGui, isDocked ? 'Undock' : 'Dock Panel', isDocked, 108, 24)) {
          if (typeof Plugins !== 'undefined') {
            if (isDocked && typeof Plugins.undock === 'function') Plugins.undock(PLUGIN_NAME);
            else if (!isDocked && typeof Plugins.dock === 'function') Plugins.dock(PLUGIN_NAME);
          }
        }
      }

      const presKpi = evaluateLeaderPresenceState(_leaderSnap, _cfg.presenceRadius);
      uiKpiStrip(ImGui, 'pf_kpi', [
        { label: 'Status', value: _status, tone: _cfg.enabled ? 'emerald' : 'muted' },
        { label: 'Leader', value: _leaderSnap ? _leaderSnap.name.slice(0, 12) : 'None', tone: 'gold' },
        {
          label: 'Aura / Dist',
          value: _leaderSnap ? `${Math.round(_leaderSnap.dist)}u ${presKpi.badge}` : '--',
          tone: presKpi.tone,
        },
        { label: 'Follow / Stop', value: `${_cfg.followDist}/${_cfg.stopDist}u`, tone: 'violet' },
      ]);

      withCard(ImGui, 'pf_card', { tone: _cfg.enabled ? 'ok' : 'cyan', title: 'Follow Configuration' }, () => {
        if (
          uiToggle(ImGui, 'Enable Party Follower##pf_en_tog', enMV, {
            tone: 'ok',
            help: 'Automatically pauses during Chicken escapes, Auto-Dodge rolls, and Orb Walking.',
          })
        ) {
          saveCfg('enabled', !!enMV.value);
          if (!enMV.value) haltFollowerMove();
        }

        const modePick = uiChipGroup(ImGui, 'pf_mode_chips', MODE_CHIPS, String(_cfg.followMode || 'combat_follow'), {
          label: 'Profile:',
          height: 21,
        });
        if (modePick.changed && modePick.selected) {
          const picked = String(modePick.selected);
          if (picked === 'tight_aurabot') {
            saveCfgPatch({ followMode: picked, followDist: 24, stopDist: 14, aurabotSelfBuffs: true });
            followMV.value = 24;
            stopMV.value = 14;
            auraMV.value = true;
          } else if (picked === 'combat_follow') {
            saveCfgPatch({ followMode: picked, followDist: 34, stopDist: 18 });
            followMV.value = 34;
            stopMV.value = 18;
          } else if (picked === 'passive_follow') {
            saveCfgPatch({ followMode: picked, aurabotSelfBuffs: false });
            auraMV.value = false;
          } else {
            saveCfg('followMode', picked);
          }
        }

        ImGui.textColored(PALETTE.gold, 'Target Leader Name');
        uiHelpMarker(ImGui, 'Leave empty to automatically follow the closest friendly player in the area.', {
          sameLine: true,
        });
        const nameRes = uiTextInput(ImGui, '##pf_leader_in', nameMV, 'Auto-select nearest player...');
        if (nameRes.changed) {
          saveCfg('leaderName', String(nameRes.value || '').trim());
        }
        if (
          _leaderSnap &&
          uiButton(ImGui, `Lock "${rawDrawText(_leaderSnap.name)}"##pf_lock_btn`, {
            variant: 'secondary',
            tone: 'gold',
            compact: true,
          })
        ) {
          nameMV.value = _leaderSnap.name;
          saveCfg('leaderName', _leaderSnap.name);
        }

        gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 4 });

        const sliderW = Math.max(140, getEffectiveAvailWidth(ImGui, 240) - 28);
        if (
          uiSliderInt(ImGui, 'Follow Trigger Distance##pf_fd', followMV, 18, 90, {
            suffix: 'u',
            defaultVal: 34,
            tone: 'emerald',
            compact: true,
            width: sliderW,
          })
        ) {
          saveCfg('followDist', Number(followMV.value) || 34);
        }
        uiHelpMarker(ImGui, 'Starts walking toward leader when farther than this distance.', { sameLine: true });

        if (
          uiSliderInt(ImGui, 'Stop Deadzone Distance##pf_sd', stopMV, 10, 60, {
            suffix: 'u',
            defaultVal: 18,
            tone: 'amber',
            compact: true,
            width: sliderW,
          })
        ) {
          saveCfg('stopDist', Number(stopMV.value) || 18);
        }
        uiHelpMarker(ImGui, 'Halts movement once within this distance so follower never jitters around leader.', {
          sameLine: true,
        });

        if (
          uiSliderInt(ImGui, 'Presence / Aura Radius##pf_pres', presMV, 25, 120, {
            suffix: 'u',
            defaultVal: 60,
            tone: 'gold',
            compact: true,
            width: sliderW,
          })
        ) {
          saveCfg('presenceRadius', Number(presMV.value) || 60);
        }
        uiHelpMarker(ImGui, 'Highlights Leader overlay emerald inside your Presence/Aura range and amber outside.', {
          sameLine: true,
        });

        if (
          uiSliderInt(ImGui, 'Safe Move Pace##pf_pc', paceMV, MIN_SAFE_MOVE_PACE_MS, 250, {
            suffix: 'ms',
            defaultVal: 110,
            tone: 'cyan',
            compact: true,
            width: sliderW,
          })
        ) {
          saveCfg('movePaceMs', Math.max(MIN_SAFE_MOVE_PACE_MS, Number(paceMV.value) || 110));
        }
        uiHelpMarker(ImGui, 'Minimum gap between 0x006E move packets (clamped >= 95ms anti-disconnect guard).', {
          sameLine: true,
        });

        const togMaxW = getEffectiveAvailWidth(ImGui, 460);
        if (
          uiToggle(ImGui, 'Auto-Follow Leader Through Portals / Transitions##pf_prt', portalMV, {
            tone: 'gold',
            maxWidth: togMaxW,
          })
        ) {
          saveCfg('autoTakePortals', !!portalMV.value);
        }
        if (
          uiToggle(ImGui, 'Aurabot Self-Buff Rotation Assist##pf_ab', auraMV, {
            tone: 'violet',
            maxWidth: togMaxW,
          })
        ) {
          saveCfg('aurabotSelfBuffs', !!auraMV.value);
        }
        if (
          uiToggle(ImGui, 'Draw Leader Direction Vector & Ring Overlay##pf_ovt', ovMV, {
            tone: 'cyan',
            maxWidth: togMaxW,
          })
        ) {
          saveCfg('showLeaderOverlay', !!ovMV.value);
        }
      });
    });
  });
}

export const partyFollowerPlugin = {
  onEnable,
  onDisable,
  onTick,
  onDraw,
  onDrawUI,
};

export default partyFollowerPlugin;
