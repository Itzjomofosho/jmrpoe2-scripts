import { POE2Cache, entityHasWorldItem } from '../poe2_cache.js';
import { createTerrainNibbleReader } from './offsets.js';
import { onSessionReset, registerMemoryPressureClearer } from './unified_menu_host.js';
import { navV2Enabled } from './nav/flags.js';
import { ClearanceGrid, clearanceMultiplier } from './nav/grid.js';
import { BarrierRegistry, inferBarrierOwner } from './nav/barriers.js';

export { createTerrainNibbleReader };

const SQRT2 = Math.SQRT2;
const OCTILE_DIAG_BONUS = SQRT2 - 1;
const OCTILE_TIE_BREAK = 1.001;
const ASTAR_CLOSED_BIT = 0x80000000;
const ASTAR_GEN_MASK = 0x7fffffff;
const STRING_PULL_MAX_DIST_SQ = 100 * 100;
const FOG_REPROBE_RADIUS = 130;
const FOG_REPROBE_RADIUS_SQ = FOG_REPROBE_RADIUS * FOG_REPROBE_RADIUS;
const FOG_NEAR_AUTO_REFRESH_FRAMES = 60;
const FOG_DENSE_MAX_CELLS = 262144;
const FOG_CHUNK_SHIFT = 5;
const FOG_CHUNK_MASK = 31;
const FOG_CHUNK_CELLS = 1024;
const FOG_MAX_CHUNKS = 128;
const ASTAR_DENSE_MAX_CELLS = 131072;
const ASTAR_BLOCK_SHIFT = 5;
const ASTAR_BLOCK_MASK = 31;
const ASTAR_BLOCK_CELLS = 1024;
const ASTAR_MAX_BLOCKS = 128;
const MAX_HEAP_CAP = 65536;
const MAX_HEAP_CAP_V2 = 262144;
let _activeHeapCap = MAX_HEAP_CAP;
const MAX_GRID_DIM = 8192;
const MAX_GRID_CELLS = 16777216;

export const POE2_PLAYER_OBJECT_SIZE = 0;
export const POE2_BODY_ESCAPE_CELL_COST = 21.0;
export const PLAYER_BODY_RADIUS = 2;
const WORLD_TO_GRID = 23 / 250;
const OBSTACLE_TILE_SIZE = 23;
const SOFT_MONSTER_STEP_COST = 12.0;
const COLLISION_AABB_CACHE_MS = 1500;
const OBSTACLE_NON_SOLID_PATH_RX =
  /(?:^|[/\\])(?:effects|groundeffects|projectiles|decals|lights|particles|audio|triggers|cursors|items)[/\\]|waypoint|checkpoint|portal|areatransition|transition|stairs|ladder|bridge|rug|carpet|floor|puddle|fog|mist|smoke|fire|flame|blood|water|grass|flower|leaf|debris_flat/i;
const OBSTACLE_DOOR_SEAL_RX = /door|gate|blockage|barrier|grate|forcefield|bosswall|bossseal|arena.*seal/i;
const OBSTACLE_SOLID_PROP_RX =
  /stash|salvage|reforg|mapdevice|healingwell|well|chest|strongbox|vault|shrine|altar|monolith|pedestal|detonator|remnant|verisium|runestation|beacon|pillar|column|statue|barricade|crate|barrel|table|wagon|cart|tent|boulder|rock|anvil|forge|cauldron|crucible|cage|obelisk|bonewall|boneprison|frostwall|tree|stump|log|fence|bench|fountain|brazier/i;
const STEER_FAN_ANGLES_DEG = Object.freeze([18, -18, 36, -36, 54, -54, 72, -72, 90, -90, 115, -115, 140, -140]);

let _aabbCacheAreaAc = -1;
let _aabbCacheAt = 0;
let _aabbCacheList = [];
export const QUEST_BLOCKER_SPECS = Object.freeze([
  Object.freeze({ rx: /GrimTangleRootsBlocking/i, size: 6, unblockFlag: 'GrimTangleRootsUnblocked' }),
  Object.freeze({ rx: /GraveyardArenaDoorBlocker/i, size: 6, unblockFlag: 'GraveyardKeysUsed' }),
  Object.freeze({ rx: /GraveyardArenaExitDoor/i, size: 3, unblockFlag: 'BitterGuyDestroyed' }),
  Object.freeze({ rx: /CaravanBlocker/i, size: 5, unblockFlag: 'A2PerennialKingSlain' }),
  Object.freeze({ rx: /\/RenlyIntro(?:$|[^a-z])/i, size: 2, unblockFlag: 'Met-Renly' }),
  Object.freeze({ rx: /\/Renly(?:$|[^a-z])/i, size: 2, blockFlag: 'Met-Renly' }),
  Object.freeze({
    rx: /HoodedMentorOldForest/i,
    size: 2,
    blockFlag: 'TreeOfSoulsMentorReleased',
    unblockFlag: 'UnaHoodedOneInjuredGoToGrimTangle',
  }),
]);

export function matchQuestBlockerSize(pathOrName) {
  if (!pathOrName) return 0;
  const s = String(pathOrName);
  for (let i = 0; i < QUEST_BLOCKER_SPECS.length; i++) {
    if (QUEST_BLOCKER_SPECS[i].rx.test(s)) return QUEST_BLOCKER_SPECS[i].size;
  }
  return 0;
}

function _isQuestFlagActive(questFlags, flagName) {
  if (!questFlags || !flagName) return false;
  if (typeof questFlags.has === 'function') return questFlags.has(flagName);
  if (typeof questFlags === 'object') return Boolean(questFlags[flagName]);
  return false;
}

function _matchActiveQuestBlockerSpec(pathOrName, questFlags = null) {
  if (!pathOrName) return 0;
  const s = String(pathOrName);
  for (let i = 0; i < QUEST_BLOCKER_SPECS.length; i++) {
    const spec = QUEST_BLOCKER_SPECS[i];
    if (!spec.rx.test(s)) continue;
    if (questFlags && spec.blockFlag && !_isQuestFlagActive(questFlags, spec.blockFlag)) return 0;
    if (questFlags && 'unblockFlag' in spec && spec.unblockFlag && _isQuestFlagActive(questFlags, spec.unblockFlag)) {
      return 0;
    }
    return spec.size;
  }
  return 0;
}

export function collectLiveQuestBlockers(entities, opts = null) {
  if (!Array.isArray(entities) || entities.length === 0) return [];
  const skipTownNpcs = Boolean(opts && opts.ignoreTownNpcs);
  const questFlags = opts && opts.questFlags ? opts.questFlags : null;
  const out = [];
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (
      !e ||
      e.isOpened === true ||
      e.isOpen === true ||
      e.chestIsOpened === true ||
      e.isTransitioned === true ||
      e.hiddenFromPlayer === true
    ) {
      continue;
    }
    if (skipTownNpcs && String(e.entityType || '').toLowerCase() === 'npc') continue;
    const gx = Number(e.gridX);
    const gy = Number(e.gridY);
    if (!Number.isFinite(gx) || !Number.isFinite(gy)) continue;
    const sz = _matchActiveQuestBlockerSpec(e.path || e.name || '', questFlags);
    if (sz > 0) {
      out.push({ x: Math.round(gx), y: Math.round(gy), size: sz });
    }
  }
  return out;
}

export function isCellInsideQuestBlocker(x, y, blockers) {
  if (!Array.isArray(blockers) || blockers.length === 0) return false;
  for (let i = 0; i < blockers.length; i++) {
    const b = blockers[i];
    if (!b || !(b.size > 0)) continue;
    if (Math.abs(x - b.x) <= b.size && Math.abs(y - b.y) <= b.size) return true;
  }
  return false;
}

function _isPointExcludedByTarget(minX, minY, maxX, maxY, targetX, targetY, excludeR) {
  if (!Number.isFinite(targetX) || !Number.isFinite(targetY) || excludeR <= 0) return false;
  const cx = Math.max(minX, Math.min(maxX, targetX));
  const cy = Math.max(minY, Math.min(maxY, targetY));
  const dx = targetX - cx;
  const dy = targetY - cy;
  return dx * dx + dy * dy <= excludeR * excludeR;
}

function _getCachedAreaCollisionAABBs(api, now) {
  if (!api || typeof api.getCollisionAABBs !== 'function') return [];
  const ac = POE2Cache && typeof POE2Cache.getAreaChangeCount === 'function' ? POE2Cache.getAreaChangeCount() : 0;
  if (
    _aabbCacheAreaAc === ac &&
    _aabbCacheAt > 0 &&
    now >= _aabbCacheAt &&
    now - _aabbCacheAt < COLLISION_AABB_CACHE_MS
  ) {
    return _aabbCacheList;
  }
  _aabbCacheAreaAc = ac;
  _aabbCacheAt = now;
  try {
    const raw = api.getCollisionAABBs();
    _aabbCacheList = Array.isArray(raw) ? raw : [];
  } catch (_) {
    _aabbCacheList = [];
  }
  return _aabbCacheList;
}

function _isInactiveObstacleEntity(e) {
  return Boolean(
    !e ||
    e.isLocalPlayer ||
    e.isDead === true ||
    e.isAlive === false ||
    e.isOpened === true ||
    e.isOpen === true ||
    e.chestIsOpened === true ||
    e.isTransitioned === true ||
    e.hiddenFromPlayer === true
  );
}

function _classifyPropAndAabbObstacle(e, gx, gy, etype, rawPath, hay, bodyPad) {
  if (
    OBSTACLE_NON_SOLID_PATH_RX.test(rawPath) &&
    !OBSTACLE_DOOR_SEAL_RX.test(hay) &&
    !OBSTACLE_SOLID_PROP_RX.test(hay)
  ) {
    return null;
  }
  if (
    e.hasAABB === true &&
    Number.isFinite(e.aabbMinX) &&
    Number.isFinite(e.aabbMinY) &&
    Number.isFinite(e.aabbMaxX) &&
    Number.isFinite(e.aabbMaxY)
  ) {
    const spanX = e.aabbMaxX - e.aabbMinX;
    const spanY = e.aabbMaxY - e.aabbMinY;
    const midX = (e.aabbMinX + e.aabbMaxX) * 0.5;
    const midY = (e.aabbMinY + e.aabbMaxY) * 0.5;
    if (spanX >= 0 && spanY >= 0 && spanX <= 40 && spanY <= 40 && Math.hypot(midX - gx, midY - gy) <= 28) {
      return {
        minX: Math.floor(e.aabbMinX) - bodyPad,
        minY: Math.floor(e.aabbMinY) - bodyPad,
        maxX: Math.ceil(e.aabbMaxX) + bodyPad,
        maxY: Math.ceil(e.aabbMaxY) + bodyPad,
        soft: false,
        kind: 'entity_aabb',
      };
    }
  }

  const bw = Math.max(Number(e.boundsX) || 0, Number(e.boundsY) || 0);
  const boundsHalf = bw > 0 ? Math.max(1, Math.min(7, Math.round(bw * WORLD_TO_GRID * 0.5))) : 0;
  const rx = Math.round(gx);
  const ry = Math.round(gy);

  if (OBSTACLE_DOOR_SEAL_RX.test(hay)) {
    if (e.isBlocked === false) return null;
    const rad = Math.max(3, boundsHalf) + bodyPad;
    return { minX: rx - rad, minY: ry - rad, maxX: rx + rad, maxY: ry + rad, soft: false, kind: 'door' };
  }
  if (etype === 'Chest' || etype === 'Shrine' || OBSTACLE_SOLID_PROP_RX.test(hay)) {
    const rad = Math.max(2, boundsHalf) + bodyPad;
    return { minX: rx - rad, minY: ry - rad, maxX: rx + rad, maxY: ry + rad, soft: false, kind: 'prop' };
  }
  const boundsZ = Number(e.boundsZ) || 0;
  if (
    (etype === 'Renderable' || etype === 'Other') &&
    ((boundsHalf >= 2 && e.isTargetable !== false) || (boundsHalf >= 1 && boundsZ >= 12))
  ) {
    const rad = Math.min(6, Math.max(1, boundsHalf)) + bodyPad;
    return { minX: rx - rad, minY: ry - rad, maxX: rx + rad, maxY: ry + rad, soft: false, kind: 'bounds' };
  }
  return null;
}

function _classifyEntityObstacle(e, bodyPad, includeMonsters, ignoreTownNpcs, questFlags = null) {
  if (_isInactiveObstacleEntity(e)) return null;
  const gx = Number(e.gridX);
  const gy = Number(e.gridY);
  if (!Number.isFinite(gx) || !Number.isFinite(gy)) return null;

  const etype = String(e.entityType || '');
  if (etype === 'Item' || etype === 'WorldItem' || etype === 'Effect' || etype === 'Player') return null;
  if (entityHasWorldItem(e) || e.groundEffectName || e.isMine === true || e.isMinion === true || e.isClone === true) {
    return null;
  }

  const rawPath = String(e.baseEntityPath || e.path || e.name || '');
  const rname = String(e.renderName || '');
  const hay = rname ? `${rawPath} ${rname}` : rawPath;

  const qSize = _matchActiveQuestBlockerSpec(rawPath, questFlags);
  if (qSize > 0) {
    if (ignoreTownNpcs && (etype === 'NPC' || etype === 'Npc')) return null;
    const rx = Math.round(gx);
    const ry = Math.round(gy);
    return { minX: rx - qSize, minY: ry - qSize, maxX: rx + qSize, maxY: ry + qSize, soft: false, kind: 'quest' };
  }
  if (etype === 'AreaTransition' || etype === 'Portal') return null;

  if (etype === 'Monster') {
    if (!includeMonsters || e.isFriendly === true || e.isAllied === true || e.reaction === 1) return null;
    if (Number.isFinite(Number(e.healthMax)) && Number(e.healthMax) > 0 && Number(e.healthCurrent ?? 1) <= 0) {
      return null;
    }
    const bw = Math.max(Number(e.boundsX) || 0, Number(e.boundsY) || 0);
    const half = bw > 0 ? Math.max(1, Math.min(5, Math.round(bw * WORLD_TO_GRID * 0.5))) : 2;
    const rad = half + 1;
    const rx = Math.round(gx);
    const ry = Math.round(gy);
    return { minX: rx - rad, minY: ry - rad, maxX: rx + rad, maxY: ry + rad, soft: true, kind: 'monster' };
  }

  if (etype === 'NPC' || etype === 'Npc') {
    if (ignoreTownNpcs) return null;
    const rad = 2 + bodyPad;
    const rx = Math.round(gx);
    const ry = Math.round(gy);
    return { minX: rx - rad, minY: ry - rad, maxX: rx + rad, maxY: ry + rad, soft: false, kind: 'npc' };
  }

  return _classifyPropAndAabbObstacle(e, gx, gy, etype, rawPath, hay, bodyPad);
}

export function collectWorldObstacles(api, entities, opts = null) {
  const o = opts || {};
  const targetX = Number(o.targetX !== undefined ? o.targetX : o.excludeX);
  const targetY = Number(o.targetY !== undefined ? o.targetY : o.excludeY);
  const excludeR = Number.isFinite(o.excludeRadius) ? Math.max(0, Number(o.excludeRadius)) : 7;
  const bodyPad = Number.isFinite(o.bodyPad) ? Math.max(0, Math.min(4, Math.floor(Number(o.bodyPad)))) : 1;
  const includeAABBs = o.includeCollisionAABBs !== false;
  const includeMonsters = o.includeMonsters !== false;
  const ignoreTownNpcs = Boolean(o.ignoreTownNpcs);
  const questFlags = o.questFlags || null;
  const maxW = Number.isFinite(o.maxWidth) && o.maxWidth > 0 ? o.maxWidth : MAX_GRID_DIM;
  const maxH = Number.isFinite(o.maxHeight) && o.maxHeight > 0 ? o.maxHeight : MAX_GRID_DIM;
  const playerX = Number(o.playerX);
  const playerY = Number(o.playerY);
  const maxDist = Number.isFinite(o.maxDistance) && o.maxDistance > 0 ? o.maxDistance : 260;
  const hasPlayer = Number.isFinite(playerX) && Number.isFinite(playerY);
  const now = Number.isFinite(o.now) ? o.now : Date.now();
  const out = [];

  if (includeAABBs && api) {
    const aabbs = _getCachedAreaCollisionAABBs(api, now);
    for (let i = 0; i < aabbs.length; i++) {
      const b = aabbs[i];
      if (!b) continue;
      let rawMinX = Number(b.minX);
      let rawMinY = Number(b.minY);
      let rawMaxX = Number(b.maxX);
      let rawMaxY = Number(b.maxY);
      if (
        !Number.isFinite(rawMinX) ||
        !Number.isFinite(rawMinY) ||
        !Number.isFinite(rawMaxX) ||
        !Number.isFinite(rawMaxY)
      ) {
        continue;
      }
      if (rawMaxX > maxW * 2 || rawMaxY > maxH * 2) {
        rawMinX *= WORLD_TO_GRID;
        rawMinY *= WORLD_TO_GRID;
        rawMaxX *= WORLD_TO_GRID;
        rawMaxY *= WORLD_TO_GRID;
      }
      const minX = Math.floor(rawMinX);
      const minY = Math.floor(rawMinY);
      const maxX = Math.ceil(rawMaxX);
      const maxY = Math.ceil(rawMaxY);
      if (minX > maxX || minY > maxY || minX < 0 || minY < 0 || maxX >= maxW || maxY >= maxH) continue;
      if (maxX - minX > 96 || maxY - minY > 96) continue;
      const pMinX = minX - bodyPad;
      const pMinY = minY - bodyPad;
      const pMaxX = maxX + bodyPad;
      const pMaxY = maxY + bodyPad;
      if (hasPlayer) {
        const cx = Math.max(pMinX, Math.min(pMaxX, playerX));
        const cy = Math.max(pMinY, Math.min(pMaxY, playerY));
        if (Math.hypot(playerX - cx, playerY - cy) > maxDist) continue;
      }
      if (_isPointExcludedByTarget(pMinX, pMinY, pMaxX, pMaxY, targetX, targetY, excludeR)) continue;
      out.push({ minX: pMinX, minY: pMinY, maxX: pMaxX, maxY: pMaxY, soft: false, kind: 'aabb' });
    }
  }

  if (Array.isArray(entities) && entities.length > 0) {
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      if (!e) continue;
      if (hasPlayer && Number.isFinite(e.gridX) && Number.isFinite(e.gridY)) {
        const dLimit = e.entityType === 'Monster' ? Math.min(maxDist, 95) : maxDist;
        if (Math.hypot(e.gridX - playerX, e.gridY - playerY) > dLimit) continue;
      }
      const obs = _classifyEntityObstacle(e, bodyPad, includeMonsters, ignoreTownNpcs, questFlags);
      if (!obs) continue;
      if (_isPointExcludedByTarget(obs.minX, obs.minY, obs.maxX, obs.maxY, targetX, targetY, excludeR)) continue;
      out.push(obs);
    }
  }

  return out;
}

export function createObstacleTester(obstacles) {
  if (obstacles && typeof obstacles.isHardBlocked === 'function' && typeof obstacles.isSoftBlocked === 'function') {
    return obstacles;
  }
  const hardBuckets = new Map();
  const softBuckets = new Map();
  let hardCount = 0;
  let softCount = 0;

  const insert = (map, obs) => {
    const tx0 = Math.floor(obs.minX / OBSTACLE_TILE_SIZE);
    const tx1 = Math.floor(obs.maxX / OBSTACLE_TILE_SIZE);
    const ty0 = Math.floor(obs.minY / OBSTACLE_TILE_SIZE);
    const ty1 = Math.floor(obs.maxY / OBSTACLE_TILE_SIZE);
    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        const k = (ty + 4096) * 8192 + (tx + 4096);
        let list = map.get(k);
        if (!list) {
          list = [];
          map.set(k, list);
        }
        list.push(obs);
      }
    }
  };

  if (Array.isArray(obstacles)) {
    for (let i = 0; i < obstacles.length; i++) {
      const o = obstacles[i];
      if (!o || !Number.isFinite(o.minX) || !Number.isFinite(o.maxX)) continue;
      if (o.soft) {
        insert(softBuckets, o);
        softCount++;
      } else {
        insert(hardBuckets, o);
        hardCount++;
      }
    }
  }

  const testMap = (map, x, y) => {
    if (map.size === 0) return false;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const tx = Math.floor(ix / OBSTACLE_TILE_SIZE);
    const ty = Math.floor(iy / OBSTACLE_TILE_SIZE);
    const list = map.get((ty + 4096) * 8192 + (tx + 4096));
    if (!list) return false;
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      if (ix >= o.minX && ix <= o.maxX && iy >= o.minY && iy <= o.maxY) return true;
    }
    return false;
  };

  const isHardBlocked = (x, y) => testMap(hardBuckets, x, y);
  const isSoftBlocked = (x, y) => testMap(softBuckets, x, y);
  const notHard = (cx, cy) => !isHardBlocked(cx, cy);
  const pathHitsHard = (pts) => {
    if (hardCount === 0 || !Array.isArray(pts) || pts.length === 0) return false;
    let hasPrev = false;
    let prevX = 0;
    let prevY = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (!p) continue;
      const x = Array.isArray(p) ? Number(p[0]) : Number(p.x);
      const y = Array.isArray(p) ? Number(p[1]) : Number(p.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const cx0 = Math.floor(x);
      const cy0 = Math.floor(y);
      if (isHardBlocked(cx0, cy0)) return true;
      if (hasPrev && !bresenhamLineClear(notHard, prevX, prevY, cx0, cy0)) return true;
      hasPrev = true;
      prevX = cx0;
      prevY = cy0;
    }
    return false;
  };

  return { hardCount, softCount, isHardBlocked, isSoftBlocked, pathHitsHard };
}

export function inWalkUpInteractRange(ax, ay, bx, by, objectSize = 2) {
  const sz = Math.max(0, Number(objectSize) || 0);
  const dist = Math.hypot(bx - ax, by - ay);
  return Math.max(dist - sz, 0) <= sz + 3;
}

export function createPoe2SearchEllipse(sx, sy, gx, gy, minEllipse = 20) {
  const dist = Math.hypot(gx - sx, gy - sy);
  const e = Math.max(minEllipse, Math.min(136, dist * 2));
  const midX = (sx + gx) * 0.5;
  const midY = (sy + gy) * 0.5;
  const circleR = 0.433 * e;
  const circleSq = circleR * circleR;
  return {
    e,
    midX,
    midY,
    circleSq,
    contains(x, y) {
      const mx = x - midX;
      const my = y - midY;
      if (mx * mx + my * my < circleSq) return true;
      return Math.hypot(x - sx, y - sy) + Math.hypot(x - gx, y - gy) < e;
    },
  };
}

export function poe2StraightnessHeuristic(x, y, sx, sy, gx, gy) {
  const wx = x - gx;
  const wy = y - gy;
  const d = Math.hypot(wx, wy);
  if (d <= 0) return 0;
  const vx = gx - sx;
  const vy = gy - sy;
  const cross = Math.abs(vy * wx - wy * vx) * 0.001;
  return d + cross;
}

export function computePoe2JumpLength(x, y, gx, gy, unitX, unitY, g, h, h0, reach = 0, isDiagonal = false) {
  const cap = Math.max(5, Math.min(22, Math.floor(Math.max(0, h0) * 0.33)));
  const vx = x - gx;
  const vy = y - gy;
  const denom = Math.max(1e-4, reach + h);
  const q = (vy * unitY + vx * unitX) / denom;
  const m = q > 0 ? q : 0;
  let len = m * 5 + 3 + Math.max(0, g + h - h0) * 0.2;
  if (isDiagonal) len *= 0.7071;
  return Math.max(1, Math.min(cap, Math.trunc(len)));
}

const DIR_DX = new Int8Array([1, -1, 0, 0, 1, 1, -1, -1]);
const DIR_DY = new Int8Array([0, 0, 1, -1, 1, -1, 1, -1]);
const DIR_COST = new Float64Array([1, 1, 1, 1, SQRT2, SQRT2, SQRT2, SQRT2]);

function readRawMicrosMs(raw) {
  if (!raw || typeof raw.nowMicros !== 'function') return NaN;
  try {
    const us = raw.nowMicros();
    return Number.isFinite(us) ? us / 1000 : NaN;
  } catch (_) {
    return NaN;
  }
}

function nowMs() {
  const raw = POE2Cache && typeof POE2Cache.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() : null;
  const ms = readRawMicrosMs(raw);
  return Number.isFinite(ms) ? ms : Date.now();
}

function createMonotonicClock() {
  const raw = POE2Cache && typeof POE2Cache.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() : null;
  const initMicros = readRawMicrosMs(raw);
  if (Number.isFinite(initMicros)) {
    let last = initMicros;
    return () => {
      const cur = readRawMicrosMs(raw);
      if (Number.isFinite(cur) && cur >= last) {
        last = cur;
      }
      return last;
    };
  }
  return () => Date.now();
}

export function bresenhamLineClear(isWalkableFn, x0, y0, x1, y1, maxTests = 200000) {
  if (typeof isWalkableFn !== 'function') return false;
  let cx = Math.floor(x0);
  let cy = Math.floor(y0);
  const tx = Math.floor(x1);
  const ty = Math.floor(y1);

  if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(tx) || !Number.isFinite(ty)) {
    return false;
  }

  const dx = Math.abs(tx - cx);
  const dy = Math.abs(ty - cy);
  const sx = cx < tx ? 1 : -1;
  const sy = cy < ty ? 1 : -1;
  let err = dx - dy;
  let tests = 0;

  while (true) {
    if (tests++ >= maxTests) return false;
    if (!isWalkableFn(cx, cy)) return false;
    if (cx === tx && cy === ty) return true;

    const prevX = cx;
    const prevY = cy;
    const e2 = 2 * err;
    let movedX = false;
    let movedY = false;
    if (e2 > -dy) {
      err -= dy;
      cx += sx;
      movedX = true;
    }
    if (e2 < dx) {
      err += dx;
      cy += sy;
      movedY = true;
    }
    if (movedX && movedY) {
      if (!isWalkableFn(prevX + sx, prevY) || !isWalkableFn(prevX, prevY + sy)) {
        return false;
      }
    }
  }
}

function appendRemainingPath(out, path, startIdx) {
  for (let k = startIdx; k < path.length; k++) {
    const pt = path[k];
    if (pt && Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
      out.push({ x: pt.x, y: pt.y });
    }
  }
  return out;
}

export function bodyLineClear(isWalkableFn, x0, y0, x1, y1, bodyRadius = PLAYER_BODY_RADIUS, maxTests = 200000) {
  if (!bresenhamLineClear(isWalkableFn, x0, y0, x1, y1, maxTests)) return false;
  const r = Number(bodyRadius);
  if (!(r > 0)) return true;
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  if (len <= 1) return true;
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  const skip = Math.min(len * 0.45, r);
  const sx = x0 + ux * skip;
  const sy = y0 + uy * skip;
  const nOff = r >= 2 ? 2 : 1;
  for (let o = 0; o < nOff; o++) {
    const off = o === 0 ? r : r * 0.5;
    if (!bresenhamLineClear(isWalkableFn, sx + nx * off, sy + ny * off, x1 + nx * off, y1 + ny * off, maxTests)) {
      return false;
    }
    if (!bresenhamLineClear(isWalkableFn, sx - nx * off, sy - ny * off, x1 - nx * off, y1 - ny * off, maxTests)) {
      return false;
    }
  }
  return true;
}

export function steerAroundLocalObstacles(isWalkableFn, px, py, dx, dy, opts = null) {
  if (typeof isWalkableFn !== 'function' || !Number.isFinite(px) || !Number.isFinite(py)) {
    return { dx, dy, deflected: false, angleDeg: 0, blocked: false };
  }
  const dist = Math.hypot(dx, dy);
  if (!(dist > 1e-4)) {
    return { dx, dy, deflected: false, angleDeg: 0, blocked: false };
  }
  const o = opts || {};
  const bodyRadius = Number.isFinite(o.bodyRadius) ? Math.max(0, Number(o.bodyRadius)) : 1.5;
  const rawProbe = o.probeDist !== undefined ? o.probeDist : o.lookahead;
  const probeDist = Math.max(3, Math.min(dist, Number.isFinite(rawProbe) ? Number(rawProbe) : 10));
  const ux = dx / dist;
  const uy = dy / dist;

  if (bodyLineClear(isWalkableFn, px, py, px + ux * probeDist, py + uy * probeDist, bodyRadius, 128)) {
    return { dx, dy, deflected: false, angleDeg: 0, blocked: false };
  }

  let preferSign = 0;
  if (Number.isFinite(o.biasX) && Number.isFinite(o.biasY)) {
    const cross = ux * (o.biasY - py) - uy * (o.biasX - px);
    if (Math.abs(cross) > 0.25) preferSign = cross > 0 ? 1 : -1;
  }

  const nProbe = probeDist > 6 ? 2 : 1;
  for (let p = 0; p < nProbe; p++) {
    const plen = p === 0 ? probeDist : Math.max(4, probeDist * 0.55);
    const br = p === 0 ? bodyRadius : Math.min(bodyRadius, 1);
    for (let i = 0; i < STEER_FAN_ANGLES_DEG.length; i += 2) {
      const a0 = preferSign < 0 ? STEER_FAN_ANGLES_DEG[i + 1] : STEER_FAN_ANGLES_DEG[i];
      const a1 = preferSign < 0 ? STEER_FAN_ANGLES_DEG[i] : STEER_FAN_ANGLES_DEG[i + 1];
      for (let k = 0; k < 2; k++) {
        const deg = k === 0 ? a0 : a1;
        const rad = (deg * Math.PI) / 180;
        const c = Math.cos(rad);
        const s = Math.sin(rad);
        const rx = c * ux - s * uy;
        const ry = s * ux + c * uy;
        if (bodyLineClear(isWalkableFn, px, py, px + rx * plen, py + ry * plen, br, 128)) {
          return { dx: rx * dist, dy: ry * dist, deflected: true, angleDeg: deg, blocked: false };
        }
      }
    }
  }

  return { dx, dy, deflected: false, angleDeg: 0, blocked: true };
}

export function stringPullPath(path, isWalkableFn, deadlineMs = 0, clockFn = null, opts = null) {
  if (deadlineMs && typeof deadlineMs === 'object') {
    opts = deadlineMs;
    deadlineMs = 0;
  }
  if (!Array.isArray(path) || path.length <= 2 || typeof isWalkableFn !== 'function') {
    return Array.isArray(path) ? path.slice() : [];
  }

  const p0 = path[0];
  if (!p0 || !Number.isFinite(p0.x) || !Number.isFinite(p0.y)) {
    return path.slice();
  }

  const bodyRadius = opts && Number.isFinite(opts.bodyRadius) && opts.bodyRadius > 0 ? Number(opts.bodyRadius) : 0;
  const lineCheck =
    bodyRadius > 0
      ? (ax, ay, bx, by) => bodyLineClear(isWalkableFn, ax, ay, bx, by, bodyRadius)
      : (ax, ay, bx, by) => bresenhamLineClear(isWalkableFn, ax, ay, bx, by);

  const getMs =
    typeof clockFn === 'function'
      ? clockFn
      : deadlineMs > 1e11
        ? () => Date.now()
        : deadlineMs > 0
          ? createMonotonicClock()
          : nowMs;
  const out = [{ x: p0.x, y: p0.y }];
  let cur = 0;
  let checks = 0;
  const maxSpan = path.length > 256 ? 128 : path.length - 1;

  while (cur < path.length - 1) {
    if (deadlineMs > 0 && checks === 0 && getMs() > deadlineMs) {
      return appendRemainingPath(out, path, cur + 1);
    }
    const curPt = path[cur];
    if (!curPt || !Number.isFinite(curPt.x) || !Number.isFinite(curPt.y)) {
      cur++;
      continue;
    }
    let furthest = cur + 1;
    const hi = Math.min(path.length - 1, cur + maxSpan);
    for (let cand = hi; cand > cur + 1; cand--) {
      if (deadlineMs > 0 && (++checks & 15) === 0 && getMs() > deadlineMs) {
        return appendRemainingPath(out, path, cur + 1);
      }
      const candPt = path[cand];
      if (!candPt || !Number.isFinite(candPt.x) || !Number.isFinite(candPt.y)) continue;
      const sdx = candPt.x - curPt.x;
      const sdy = candPt.y - curPt.y;
      if (sdx * sdx + sdy * sdy > STRING_PULL_MAX_DIST_SQ) continue;
      if (lineCheck(curPt.x, curPt.y, candPt.x, candPt.y)) {
        furthest = cand;
        break;
      }
    }
    const nextPt = path[furthest];
    if (nextPt && Number.isFinite(nextPt.x) && Number.isFinite(nextPt.y)) {
      out.push({ x: nextPt.x, y: nextPt.y });
    }
    cur = furthest;
  }
  return out;
}

function clonePathTail(path, startIdx) {
  const len = path.length - startIdx;
  if (len <= 0) return [];
  const out = [];
  for (let i = 0; i < len; i++) {
    const p = path[startIdx + i];
    if (isFinitePoint(p)) {
      out.push({ x: p.x, y: p.y });
    }
  }
  return out;
}

function isFinitePoint(p) {
  return Boolean(p && Number.isFinite(p.x) && Number.isFinite(p.y));
}

function advancePathLookahead(path, startIdx, px, py, lookaheadClearFn) {
  let idx = startIdx;
  while (idx < path.length - 1) {
    const wp = path[idx];
    if (!isFinitePoint(wp)) {
      idx++;
      continue;
    }
    const wdx = wp.x - px;
    const wdy = wp.y - py;
    if (wdx * wdx + wdy * wdy >= 64) break;
    idx++;
  }

  if (typeof lookaheadClearFn === 'function' && idx < path.length - 1) {
    const maxLookahead = Math.min(path.length - 1, idx + 12);
    for (let j = maxLookahead; j > idx; j--) {
      const wp = path[j];
      if (!isFinitePoint(wp)) continue;
      if (lookaheadClearFn(px, py, wp.x, wp.y)) {
        return j;
      }
    }
  }
  return idx;
}

export function projectAndTrimPath(path, curIdx, px, py, lookaheadClearFn, opts = null) {
  if (!Array.isArray(path) || path.length === 0) {
    return { index: 0, waypoint: null, trimmedPath: [], distToSeg: Infinity, t: 0 };
  }
  const skipClone = Boolean(opts && opts.skipTrimmedClone);
  if (!Number.isFinite(px) || !Number.isFinite(py)) {
    const safeIdx = Math.max(0, Math.min(path.length - 1, Math.trunc(Number(curIdx) || 0)));
    const wp0 = path[safeIdx] || null;
    return {
      index: safeIdx,
      waypoint: wp0,
      trimmedPath: skipClone ? [] : clonePathTail(path, safeIdx),
      distToSeg: Infinity,
      t: 0,
    };
  }
  if (path.length === 1) {
    const p0 = path[0];
    const valid0 = isFinitePoint(p0);
    return {
      index: 0,
      waypoint: valid0 ? p0 : null,
      trimmedPath: skipClone ? [] : valid0 ? [{ x: p0.x, y: p0.y }] : [],
      distToSeg: valid0 ? Math.hypot(px - p0.x, py - p0.y) : Infinity,
      t: 0,
    };
  }

  const clampedCur = Math.max(0, Math.min(path.length - 1, Math.trunc(Number(curIdx) || 0)));
  const searchStart = Math.max(0, clampedCur - 1);
  const maxSegScan =
    opts && Number.isFinite(opts.maxSegmentScan) && opts.maxSegmentScan > 0 ? opts.maxSegmentScan | 0 : 64;
  const searchEnd = Math.min(path.length - 1, searchStart + maxSegScan);
  const hasLos = typeof lookaheadClearFn === 'function';

  let bestNextIdx = clampedCur;
  let bestDist2 = Infinity;
  let anchorBestDist = Infinity;
  let bestT = 0;
  let matchedForwardSeg = false;

  for (let i = searchStart; i < searchEnd; i++) {
    const a = path[i];
    const b = path[i + 1];
    if (!isFinitePoint(a) || !isFinitePoint(b)) continue;
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const len2 = abx * abx + aby * aby;
    const rawT = len2 > 1e-6 ? ((px - a.x) * abx + (py - a.y) * aby) / len2 : 0;
    const t = rawT <= 0 ? 0 : rawT >= 1 ? 1 : rawT;
    const dx = px - (a.x + abx * t);
    const dy = py - (a.y + aby * t);
    const dist2 = dx * dx + dy * dy;

    if (t > 0 && dist2 < 625) {
      const dist = Math.sqrt(dist2);
      const canJumpAhead = i <= clampedCur || !hasLos || lookaheadClearFn(px, py, b.x, b.y);
      if (canJumpAhead && (!matchedForwardSeg || dist <= anchorBestDist + 3)) {
        matchedForwardSeg = true;
        bestNextIdx = i + 1;
        bestDist2 = dist2;
        if (dist < anchorBestDist) anchorBestDist = dist;
        bestT = t;
      }
    } else if (!matchedForwardSeg && dist2 < bestDist2) {
      const canFallbackJump =
        !Number.isFinite(bestDist2) || i <= clampedCur || !hasLos || lookaheadClearFn(px, py, b.x, b.y);
      if (canFallbackJump) {
        bestDist2 = dist2;
        bestT = t;
        bestNextIdx = t > 0.05 ? i + 1 : i;
      }
    }
  }

  bestNextIdx = advancePathLookahead(path, bestNextIdx, px, py, lookaheadClearFn);

  const rawWp = path[bestNextIdx];
  const waypoint = isFinitePoint(rawWp) ? rawWp : null;
  const trimmedPath = skipClone ? [] : clonePathTail(path, bestNextIdx);
  return {
    index: bestNextIdx,
    waypoint,
    trimmedPath,
    distToSeg: Number.isFinite(bestDist2) ? Math.sqrt(bestDist2) : Infinity,
    t: bestT,
  };
}

const PASSAGE_SEAL_AXES = Object.freeze([
  [1, 0],
  [0, 1],
  [1, 1],
  [1, -1],
]);

export function passageSeal(isWalkableFn, atX, atY, radius = 1, maxRun = 40) {
  if (typeof isWalkableFn !== 'function' || !Number.isFinite(atX) || !Number.isFinite(atY)) {
    return { sealed: false, axis: null, width: 0, cells: [] };
  }
  const origX = Math.floor(atX);
  const origY = Math.floor(atY);
  let ox = origX;
  let oy = origY;
  const limit = Math.max(2, Math.min(128, Math.floor(Number(maxRun) || 40)));
  const thickness = Math.max(1, Math.min(4, Math.floor(Number(radius) || 1)));

  const originBlocked = !isWalkableFn(origX, origY);
  if (originBlocked) {
    let found = false;
    for (let r = 1; r <= 4 && !found; r++) {
      let bestD2 = Infinity;
      let bx = ox;
      let by = oy;
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          if (isWalkableFn(ox + dx, oy + dy)) {
            const d2 = dx * dx + dy * dy;
            if (d2 < bestD2) {
              bestD2 = d2;
              bx = ox + dx;
              by = oy + dy;
              found = true;
            }
          }
        }
      }
      if (found) {
        ox = bx;
        oy = by;
      }
    }
  }

  const probeWalk = (px, py) => (px === origX && py === origY) || isWalkableFn(px, py);

  let best = null;
  for (let a = 0; a < PASSAGE_SEAL_AXES.length; a++) {
    const [dx, dy] = PASSAGE_SEAL_AXES[a];
    let posWall = -1;
    let negWall = -1;
    for (let s = 1; s <= limit; s++) {
      if (!probeWalk(ox + dx * s, oy + dy * s)) {
        posWall = s;
        break;
      }
    }
    for (let s = 1; s <= limit; s++) {
      if (!probeWalk(ox - dx * s, oy - dy * s)) {
        negWall = s;
        break;
      }
    }
    if (posWall > 0 && negWall > 0) {
      const span = posWall + negWall - 1;
      const weightedSpan = dx !== 0 && dy !== 0 ? span * SQRT2 : span;
      if (!best || weightedSpan < best.weightedSpan) {
        best = { dx, dy, posWall, negWall, span, weightedSpan };
      }
    }
  }
  if (!best) return { sealed: false, axis: null, width: 0, cells: [] };

  const cells = [];
  const seen = new Set();
  const px = -best.dy;
  const py = best.dx;
  const isDiagonal = best.dx !== 0 && best.dy !== 0;
  const halfT = Math.floor((thickness - 1) / 2);
  const addCell = (x, y) => {
    const key = `${x},${y}`;
    if (!seen.has(key)) {
      seen.add(key);
      cells.push({ x, y });
    }
  };
  for (let s = -(best.negWall - 1); s <= best.posWall - 1; s++) {
    const bx = ox + best.dx * s;
    const by = oy + best.dy * s;
    for (let t = -halfT; t <= thickness - 1 - halfT; t++) {
      const cx = bx + px * t;
      const cy = by + py * t;
      addCell(cx, cy);
      if (isDiagonal) {
        addCell(cx + best.dx, cy);
      }
    }
  }
  return { sealed: true, axis: [best.dx, best.dy], width: best.span, cells };
}

export class FogWalkCache {
  constructor(width, height, opts = null) {
    const rawW = Number.isFinite(Number(width)) ? Math.floor(Number(width)) : 1;
    const rawH = Number.isFinite(Number(height)) ? Math.floor(Number(height)) : 1;
    this.width = Math.max(1, Math.min(MAX_GRID_DIM, rawW));
    const maxH = Math.max(1, Math.min(MAX_GRID_DIM, Math.floor(MAX_GRID_CELLS / this.width)));
    this.height = Math.max(1, Math.min(maxH, rawH));
    const total = this.width * this.height;
    this._sparse = total > FOG_DENSE_MAX_CELLS;
    if (this._sparse) {
      this.state = new Uint8Array(0);
      this.epochs = new Uint16Array(0);
      this._chunks = new Map();
    } else {
      this.state = new Uint8Array(total);
      this.epochs = new Uint16Array(total);
      this._chunks = null;
    }
    this._lastChunkKey = -1;
    this._lastChunk = null;
    this.currentEpoch = 1;
    this.nearEpoch = 1;
    this._lastNearAutoFrame = 0;
    this._lastCheckedFrame = -1;
    this._cachedNearEnabled = false;
    this._walkableCount = 0;
    this._barriers = new Map();
    this._barrierCells = new Map();
    this._registry = new BarrierRegistry();
    this._registry.onChange(_onBarrierRectChanged);
    this._v2Barriers = false;
    this._cacheNearInEpoch = opts && typeof opts.cacheNearInEpoch === 'boolean' ? opts.cacheNearInEpoch : null;
  }

  _getSparseChunk(ix, iy, create) {
    const key = ((iy >>> FOG_CHUNK_SHIFT) << 12) | (ix >>> FOG_CHUNK_SHIFT);
    if (key === this._lastChunkKey && this._lastChunk) return this._lastChunk;
    let ch = this._chunks.get(key) || null;
    if (ch) {
      this._chunks.delete(key);
      this._chunks.set(key, ch);
    } else {
      if (!create) return null;
      if (this._chunks.size >= FOG_MAX_CHUNKS) {
        const oldestKey = this._chunks.keys().next().value;
        ch = this._chunks.get(oldestKey) || null;
        this._chunks.delete(oldestKey);
        if (ch) {
          let evictedWalkable = 0;
          for (let i = 0; i < ch.state.length; i++) if (ch.state[i] === 1) evictedWalkable++;
          this._walkableCount = Math.max(0, this._walkableCount - evictedWalkable);
          if (this._lastChunkKey === oldestKey) {
            this._lastChunkKey = -1;
            this._lastChunk = null;
          }
          ch.state.fill(0);
          ch.epochs.fill(0);
        }
      }
      if (!ch) {
        ch = { state: new Uint8Array(FOG_CHUNK_CELLS), epochs: new Uint16Array(FOG_CHUNK_CELLS) };
      }
      this._chunks.set(key, ch);
    }
    this._lastChunkKey = key;
    this._lastChunk = ch;
    return ch;
  }

  getMemoryStats() {
    if (this._sparse) {
      const chunks = this._chunks ? this._chunks.size : 0;
      return { sparse: true, chunks, approxBytes: chunks * FOG_CHUNK_CELLS * 3 };
    }
    return { sparse: false, chunks: 0, approxBytes: this.state.byteLength + this.epochs.byteLength };
  }

  _idx(x, y) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (!Number.isFinite(ix) || !Number.isFinite(iy)) return -1;
    if (ix < 0 || iy < 0 || ix >= this.width || iy >= this.height) return -1;
    return iy * this.width + ix;
  }

  _advanceEpoch16(cur) {
    const next = (cur + 1) & 0xffff;
    if (next === 0) {
      if (this._sparse) {
        for (const ch of this._chunks.values()) ch.epochs.fill(0);
      } else {
        this.epochs.fill(0);
      }
      return 1;
    }
    return next;
  }

  bumpEpoch() {
    this.currentEpoch = this._advanceEpoch16(this.currentEpoch);
    this.nearEpoch = this._advanceEpoch16(this.nearEpoch);
    return this.currentEpoch;
  }

  clear() {
    if (this._sparse) {
      this._chunks.clear();
      this._lastChunkKey = -1;
      this._lastChunk = null;
    } else {
      this.state.fill(0);
      this.epochs.fill(0);
    }
    this.currentEpoch = 1;
    this.nearEpoch = 1;
    this._lastNearAutoFrame = 0;
    this._lastCheckedFrame = -1;
    this._cachedNearEnabled = false;
    this._walkableCount = 0;
    this._barriers.clear();
    this._barrierCells.clear();
    this._registry.clear();
  }

  carveBarrier(id, cx, cy, r = 6, explicitCells = null, meta = null) {
    if (id === null || id === undefined || id === '') return 0;
    this.releaseBarrier(id);
    this._v2Barriers = navV2Enabled('barriers');
    const reg = this._registry;
    const exPx = meta && Number.isFinite(meta.playerX) ? meta.playerX : reg.playerX;
    const exPy = meta && Number.isFinite(meta.playerY) ? meta.playerY : reg.playerY;
    const owner = meta && meta.owner ? meta.owner : inferBarrierOwner(id);
    const skipNearPlayer =
      this._v2Barriers &&
      (owner === 'stuck' || Boolean(meta && meta.excludePlayer)) &&
      Number.isFinite(exPx) &&
      Number.isFinite(exPy);
    const idxs = new Set();
    if (Array.isArray(explicitCells) && explicitCells.length > 0) {
      for (let i = 0; i < explicitCells.length; i++) {
        const pt = explicitCells[i];
        if (!pt) continue;
        if (skipNearPlayer && reg.nearPlayer(Math.floor(pt.x), Math.floor(pt.y), exPx, exPy)) continue;
        const idx = this._idx(pt.x, pt.y);
        if (idx >= 0) idxs.add(idx);
      }
    } else if (Number.isFinite(cx) && Number.isFinite(cy)) {
      const rad = Math.max(0, Math.min(64, Math.floor(Number(r) || 0)));
      const radSq = rad * rad;
      const ix = Math.floor(cx);
      const iy = Math.floor(cy);
      const x0 = Math.max(0, ix - rad);
      const x1 = Math.min(this.width - 1, ix + rad);
      const y0 = Math.max(0, iy - rad);
      const y1 = Math.min(this.height - 1, iy + rad);
      for (let y = y0; y <= y1; y++) {
        const dy = y - iy;
        const rowOff = y * this.width;
        for (let x = x0; x <= x1; x++) {
          const dx = x - ix;
          if (skipNearPlayer && reg.nearPlayer(x, y, exPx, exPy)) continue;
          if (dx * dx + dy * dy <= radSq) idxs.add(rowOff + x);
        }
      }
    }
    if (idxs.size === 0) return 0;
    this._barriers.set(id, idxs);
    let bx0 = Infinity;
    let by0 = Infinity;
    let bx1 = -Infinity;
    let by1 = -Infinity;
    for (const idx of idxs) {
      this._barrierCells.set(idx, (this._barrierCells.get(idx) || 0) + 1);
      const bx = idx % this.width;
      const by = (idx - bx) / this.width;
      if (bx < bx0) bx0 = bx;
      if (bx > bx1) bx1 = bx;
      if (by < by0) by0 = by;
      if (by > by1) by1 = by;
    }
    const evict = reg.record(id, bx0, by0, bx1, by1, idxs.size, meta);
    if (evict !== null && evict !== undefined) this.releaseBarrier(evict);
    return idxs.size;
  }

  releaseBarrier(id) {
    const idxs = this._barriers.get(id);
    if (!idxs) return false;
    this._barriers.delete(id);
    this._registry.forget(id);
    for (const idx of idxs) {
      const next = (this._barrierCells.get(idx) || 1) - 1;
      if (next <= 0) this._barrierCells.delete(idx);
      else this._barrierCells.set(idx, next);
    }
    return true;
  }

  hasBarriers() {
    return this._barriers.size > 0;
  }

  hasBarrier(id) {
    return this._barriers.has(id);
  }

  isBarrierCell(x, y) {
    if (this._barrierCells.size === 0) return false;
    const idx = this._idx(x, y);
    return idx >= 0 && this._barrierCells.has(idx);
  }

  clearBarriers() {
    this._barriers.clear();
    this._barrierCells.clear();
    this._registry.clear();
  }

  get barrierRegistry() {
    return this._registry;
  }

  setBarrierPlayerCell(x, y) {
    this._registry.setPlayerCell(x, y);
  }

  getBarrierInfo(id) {
    return this._registry.info(id);
  }

  shiftBarrierClock(gap) {
    this._registry.shiftClock(gap);
  }

  sweepExpiredBarriers(now) {
    const ids = this._registry.expiredIds(now);
    for (let i = 0; i < ids.length; i++) this.releaseBarrier(ids[i]);
    return ids.length;
  }

  releaseBarriersByOwner(owner) {
    const ids = this._registry.idsByOwner(owner);
    for (let i = 0; i < ids.length; i++) this.releaseBarrier(ids[i]);
    return ids.length;
  }

  releaseOldestBarrier(owners = null) {
    const id = this._registry.oldestOf(owners);
    if (id === null) return null;
    this.releaseBarrier(id);
    return id;
  }

  listBarrierIds() {
    return Array.from(this._barriers.keys());
  }

  pathHitsBarrier(pts) {
    if (this._barrierCells.size === 0 || !Array.isArray(pts) || pts.length === 0) return false;
    const readPt = (p) => {
      if (!p) return null;
      const x = Array.isArray(p) ? Number(p[0]) : Number(p.x);
      const y = Array.isArray(p) ? Number(p[1]) : Number(p.y);
      return Number.isFinite(x) && Number.isFinite(y) ? { x: Math.floor(x), y: Math.floor(y) } : null;
    };
    let prev = null;
    for (let i = 0; i < pts.length; i++) {
      const cur = readPt(pts[i]);
      if (!cur) continue;
      if (this.isBarrierCell(cur.x, cur.y)) return true;
      if (prev) {
        let x0 = prev.x;
        let y0 = prev.y;
        const x1 = cur.x;
        const y1 = cur.y;
        const dx = Math.abs(x1 - x0);
        const dy = Math.abs(y1 - y0);
        const sx = x0 < x1 ? 1 : -1;
        const sy = y0 < y1 ? 1 : -1;
        let err = dx - dy;
        let steps = dx + dy;
        while (steps-- >= 0) {
          if (this.isBarrierCell(x0, y0)) return true;
          if (x0 === x1 && y0 === y1) break;
          const prevX = x0;
          const prevY = y0;
          const e2 = err * 2;
          let movedX = false;
          let movedY = false;
          if (e2 > -dy) {
            err -= dy;
            x0 += sx;
            movedX = true;
          }
          if (e2 < dx) {
            err += dx;
            y0 += sy;
            movedY = true;
          }
          if (movedX && movedY && (this.isBarrierCell(prevX + sx, prevY) || this.isBarrierCell(prevX, prevY + sy))) {
            return true;
          }
        }
      }
      prev = cur;
    }
    return false;
  }

  hasSettledTerrain(minWalkableCells = 400) {
    return this._walkableCount >= Math.max(1, Math.floor(Number(minWalkableCells) || 400));
  }

  invalidateCell(x, y) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (!Number.isFinite(ix) || !Number.isFinite(iy)) return;
    if (ix < 0 || iy < 0 || ix >= this.width || iy >= this.height) return;
    if (this._sparse) {
      const ch = this._getSparseChunk(ix, iy, false);
      if (!ch) return;
      const loc = ((iy & FOG_CHUNK_MASK) << FOG_CHUNK_SHIFT) | (ix & FOG_CHUNK_MASK);
      if (ch.state[loc] === 1 && this._walkableCount > 0) this._walkableCount--;
      ch.state[loc] = 0;
      ch.epochs[loc] = 0;
      return;
    }
    const idx = iy * this.width + ix;
    if (this.state[idx] === 1 && this._walkableCount > 0) this._walkableCount--;
    this.state[idx] = 0;
    this.epochs[idx] = 0;
  }

  invalidateArea(cx, cy, radius = 8) {
    const r = Math.max(0, Math.min(64, radius | 0));
    const ix = Math.floor(cx);
    const iy = Math.floor(cy);
    if (!Number.isFinite(ix) || !Number.isFinite(iy)) return;
    const x0 = Math.max(0, ix - r);
    const x1 = Math.min(this.width - 1, ix + r);
    const y0 = Math.max(0, iy - r);
    const y1 = Math.min(this.height - 1, iy + r);
    if (this._sparse) {
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const ch = this._getSparseChunk(x, y, false);
          if (!ch) continue;
          const loc = ((y & FOG_CHUNK_MASK) << FOG_CHUNK_SHIFT) | (x & FOG_CHUNK_MASK);
          if (ch.state[loc] === 1 && this._walkableCount > 0) this._walkableCount--;
          ch.state[loc] = 0;
          ch.epochs[loc] = 0;
        }
      }
      return;
    }
    for (let y = y0; y <= y1; y++) {
      const rowOff = y * this.width;
      for (let x = x0; x <= x1; x++) {
        if (this.state[rowOff + x] === 1 && this._walkableCount > 0) this._walkableCount--;
        this.state[rowOff + x] = 0;
        this.epochs[rowOff + x] = 0;
      }
    }
  }

  set(x, y, walkable) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (!Number.isFinite(ix) || !Number.isFinite(iy)) return;
    if (ix < 0 || iy < 0 || ix >= this.width || iy >= this.height) return;
    if (this._sparse) {
      const ch = this._getSparseChunk(ix, iy, true);
      const loc = ((iy & FOG_CHUNK_MASK) << FOG_CHUNK_SHIFT) | (ix & FOG_CHUNK_MASK);
      if (walkable) {
        if (ch.state[loc] !== 1) this._walkableCount++;
        ch.state[loc] = 1;
        ch.epochs[loc] = this.currentEpoch;
      } else if (ch.state[loc] !== 1) {
        ch.state[loc] = 2;
        ch.epochs[loc] = this.currentEpoch;
      }
      return;
    }
    const idx = iy * this.width + ix;
    if (walkable) {
      if (this.state[idx] !== 1) this._walkableCount++;
      this.state[idx] = 1;
      this.epochs[idx] = this.currentEpoch;
    } else if (this.state[idx] !== 1) {
      this.state[idx] = 2;
      this.epochs[idx] = this.currentEpoch;
    }
  }

  isUnderlyingWalkable(x, y, playerX, playerY, probeFn) {
    return this._isWalkableInternal(x, y, playerX, playerY, probeFn, true);
  }

  isWalkable(x, y, playerX, playerY, probeFn) {
    return this._isWalkableInternal(x, y, playerX, playerY, probeFn, false);
  }

  _isWalkableInternal(x, y, playerX, playerY, probeFn, ignoreBarriers) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (!Number.isFinite(ix) || !Number.isFinite(iy)) return false;
    if (ix < 0 || iy < 0 || ix >= this.width || iy >= this.height) return false;
    const idx = iy * this.width + ix;
    if (!ignoreBarriers && this._barrierCells.size > 0 && this._barrierCells.has(idx)) return false;

    const ch = this._sparse ? this._getSparseChunk(ix, iy, false) : null;
    const loc = this._sparse ? ((iy & FOG_CHUNK_MASK) << FOG_CHUNK_SHIFT) | (ix & FOG_CHUNK_MASK) : idx;
    const st = this._sparse ? (ch ? ch.state[loc] : 0) : this.state[idx];
    if (st === 1) return true;

    const curFrame = POE2Cache && typeof POE2Cache.getFrameNumber === 'function' ? POE2Cache.getFrameNumber() : 0;
    if (curFrame !== this._lastCheckedFrame) {
      this._lastCheckedFrame = curFrame;
      if (curFrame > 0) {
        if (this._lastNearAutoFrame === 0) {
          this._lastNearAutoFrame = curFrame;
        } else if (
          curFrame < this._lastNearAutoFrame ||
          curFrame - this._lastNearAutoFrame >= FOG_NEAR_AUTO_REFRESH_FRAMES
        ) {
          this._lastNearAutoFrame = curFrame;
          this.nearEpoch = this._advanceEpoch16(this.nearEpoch);
        }
      }
      this._cachedNearEnabled = this._cacheNearInEpoch === true || (this._cacheNearInEpoch !== false && curFrame > 0);
    }
    const cacheNear = this._cachedNearEnabled;

    let nearPlayer = false;
    if (Number.isFinite(playerX) && Number.isFinite(playerY)) {
      const dx = ix - playerX;
      const dy = iy - playerY;
      nearPlayer = dx * dx + dy * dy <= FOG_REPROBE_RADIUS_SQ;
    }

    const ep = this._sparse ? (ch ? ch.epochs[loc] : 0) : this.epochs[idx];
    if (st === 3 && ep === this.nearEpoch && (cacheNear || !nearPlayer)) {
      return false;
    }
    if (st === 2 && !nearPlayer && ep === this.currentEpoch) {
      return false;
    }

    if (typeof probeFn !== 'function') {
      return false;
    }

    let ok;
    try {
      ok = Boolean(probeFn(ix, iy));
    } catch (_) {
      ok = false;
    }

    const dst = this._sparse ? ch || this._getSparseChunk(ix, iy, true) : null;
    const dstState = dst ? dst.state : this.state;
    const dstEpochs = dst ? dst.epochs : this.epochs;

    if (ok) {
      if (dstState[loc] !== 1) this._walkableCount++;
      dstState[loc] = 1;
      dstEpochs[loc] = this.currentEpoch;
      return true;
    }

    if (nearPlayer && cacheNear) {
      dstState[loc] = 3;
      dstEpochs[loc] = this.nearEpoch;
    } else {
      dstState[loc] = 2;
      dstEpochs[loc] = this.currentEpoch;
    }
    return false;
  }
}

let _workspace = null;
let _sparseWorkspace = null;
let _clearance = null;

function _onBarrierRectChanged(x0, y0, x1, y1) {
  if (_clearance) _clearance.invalidateRect(x0, y0, x1, y1);
}

let _clearanceArea = -1;
let _clearanceAt = 0;
const CLEARANCE_SHARED_MIN_DIM = 256;
const CLEARANCE_REFRESH_MS = 2000;

function _getClearanceFor(width, height, walkFn) {
  const area = POE2Cache && typeof POE2Cache.getAreaChangeCount === 'function' ? POE2Cache.getAreaChangeCount() : 0;
  const now = nowMs();
  if (!_clearance || _clearance.width !== width || _clearance.height !== height || _clearanceArea !== area) {
    if (_clearance) _clearance.release();
    _clearance = new ClearanceGrid(width, height, walkFn);
    _clearanceArea = area;
    _clearanceAt = now;
  } else {
    _clearance.walkFn = walkFn;
    if (now - _clearanceAt > CLEARANCE_REFRESH_MS || now < _clearanceAt) {
      _clearance.clear();
      _clearanceAt = now;
    }
  }
  return _clearance;
}

export function getPathfinderClearanceGrid() {
  return _clearance;
}

function getWorkspace(size) {
  if (size > ASTAR_DENSE_MAX_CELLS) {
    if (!_sparseWorkspace) {
      _sparseWorkspace = {
        isSparse: true,
        size,
        gen: 1,
        blocks: new Map(),
        pool: [],
        lastBlockKey: -1,
        lastBlock: null,
        heapNodes: new Int32Array(16384),
        heapF: new Float32Array(16384),
        heapLen: 0,
      };
    } else {
      _sparseWorkspace.size = size;
      for (const blk of _sparseWorkspace.blocks.values()) {
        if (_sparseWorkspace.pool.length < ASTAR_MAX_BLOCKS) {
          _sparseWorkspace.pool.push(blk);
        }
      }
      _sparseWorkspace.blocks.clear();
      _sparseWorkspace.lastBlockKey = -1;
      _sparseWorkspace.lastBlock = null;
    }
    _sparseWorkspace.gen++;
    if (_sparseWorkspace.gen >= 0x7ffffffe) {
      for (let i = 0; i < _sparseWorkspace.pool.length; i++) {
        _sparseWorkspace.pool[i].state.fill(0);
      }
      _sparseWorkspace.gen = 1;
    }
    _sparseWorkspace.heapLen = 0;
    return _sparseWorkspace;
  }

  if (!_workspace || _workspace.capacity < size) {
    const cap = Math.max(size, _workspace ? _workspace.capacity : 0);
    const initHeap = Math.min(Math.max(cap, 4096), 65536);
    _workspace = {
      isSparse: false,
      capacity: cap,
      size,
      gen: 1,
      state: new Uint32Array(cap),
      gScore: new Float32Array(cap),
      parent: new Int32Array(cap),
      heapNodes: new Int32Array(initHeap),
      heapF: new Float32Array(initHeap),
      heapLen: 0,
    };
  } else {
    _workspace.size = size;
  }
  _workspace.gen++;
  if (_workspace.gen >= 0x7ffffffe) {
    _workspace.state.fill(0);
    _workspace.gen = 1;
  }
  _workspace.heapLen = 0;
  return _workspace;
}

function _wsGetSparseBlock(ws, x, y, create) {
  const key = ((y >>> ASTAR_BLOCK_SHIFT) << 12) | (x >>> ASTAR_BLOCK_SHIFT);
  if (key === ws.lastBlockKey && ws.lastBlock) return ws.lastBlock;
  let b = ws.blocks.get(key) || null;
  if (!b) {
    if (!create || ws.blocks.size >= ASTAR_MAX_BLOCKS) return null;
    b =
      ws.pool.length > 0
        ? ws.pool.pop()
        : {
            state: new Uint32Array(ASTAR_BLOCK_CELLS),
            gScore: new Float32Array(ASTAR_BLOCK_CELLS),
            parent: new Int32Array(ASTAR_BLOCK_CELLS),
          };
    ws.blocks.set(key, b);
  }
  ws.lastBlockKey = key;
  ws.lastBlock = b;
  return b;
}

function _wsReadState(ws, x, y, idx) {
  if (!ws.isSparse) return ws.state[idx];
  const b = _wsGetSparseBlock(ws, x, y, false);
  return b ? b.state[((y & ASTAR_BLOCK_MASK) << ASTAR_BLOCK_SHIFT) | (x & ASTAR_BLOCK_MASK)] : 0;
}

function _wsReadG(ws, x, y, idx) {
  if (!ws.isSparse) return ws.gScore[idx];
  const b = _wsGetSparseBlock(ws, x, y, false);
  return b ? b.gScore[((y & ASTAR_BLOCK_MASK) << ASTAR_BLOCK_SHIFT) | (x & ASTAR_BLOCK_MASK)] : Infinity;
}

function _wsSetClosed(ws, x, y, idx, closedMark) {
  if (!ws.isSparse) {
    ws.state[idx] = closedMark;
    return;
  }
  const b = _wsGetSparseBlock(ws, x, y, true);
  if (b) b.state[((y & ASTAR_BLOCK_MASK) << ASTAR_BLOCK_SHIFT) | (x & ASTAR_BLOCK_MASK)] = closedMark;
}

function _wsPushNode(ws, x, y, idx, fVal, gen, gVal, parentIdx) {
  if (!ws.isSparse) {
    if (!heapPush(ws, idx, fVal)) return false;
    ws.state[idx] = gen;
    ws.gScore[idx] = gVal;
    ws.parent[idx] = parentIdx;
    return true;
  }
  const b = _wsGetSparseBlock(ws, x, y, true);
  if (!b) return false;
  if (!heapPush(ws, idx, fVal)) return false;
  const loc = ((y & ASTAR_BLOCK_MASK) << ASTAR_BLOCK_SHIFT) | (x & ASTAR_BLOCK_MASK);
  b.state[loc] = gen;
  b.gScore[loc] = gVal;
  b.parent[loc] = parentIdx;
  return true;
}

export function releasePathfinderWorkspace() {
  _workspace = null;
  _sparseWorkspace = null;
  if (_clearance) _clearance.release();
  _clearance = null;
  _aabbCacheAreaAc = -1;
  _aabbCacheAt = 0;
  _aabbCacheList = [];
}

if (POE2Cache && typeof POE2Cache.onAreaChange === 'function') {
  POE2Cache.onAreaChange(() => {
    releasePathfinderWorkspace();
  });
}

onSessionReset(() => {
  releasePathfinderWorkspace();
});

registerMemoryPressureClearer(releasePathfinderWorkspace);

function heapPush(ws, nodeIdx, fVal) {
  let i = ws.heapLen;
  if (i >= ws.heapNodes.length) {
    const maxCap = Math.min(Math.max(ws.size * 4, 65536), _activeHeapCap);
    const newCap = Math.min(Math.max(ws.heapNodes.length * 2, 4096), maxCap);
    if (newCap <= ws.heapNodes.length) return false;
    const nextNodes = new Int32Array(newCap);
    const nextF = new Float32Array(newCap);
    nextNodes.set(ws.heapNodes);
    nextF.set(ws.heapF);
    ws.heapNodes = nextNodes;
    ws.heapF = nextF;
  }
  ws.heapLen = i + 1;
  const nodes = ws.heapNodes;
  const fs = ws.heapF;
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (fs[p] <= fVal) break;
    nodes[i] = nodes[p];
    fs[i] = fs[p];
    i = p;
  }
  nodes[i] = nodeIdx;
  fs[i] = fVal;
  return true;
}

function heapPop(ws) {
  const nodes = ws.heapNodes;
  const fs = ws.heapF;
  const top = nodes[0];
  const n = --ws.heapLen;
  if (n > 0) {
    const lastNode = nodes[n];
    const lastF = fs[n];
    let i = 0;
    const half = n >> 1;
    while (i < half) {
      let c = (i << 1) + 1;
      const right = c + 1;
      if (right < n && fs[right] < fs[c]) c = right;
      if (lastF <= fs[c]) break;
      nodes[i] = nodes[c];
      fs[i] = fs[c];
      i = c;
    }
    nodes[i] = lastNode;
    fs[i] = lastF;
  }
  return top;
}

function resolveGridAccessors(grid) {
  if (!grid) return null;
  let width = 0;
  let height = 0;
  let nibbleFn = null;
  let walkFn = null;

  if (grid.data && Number.isFinite(grid.bytesPerRow) && grid.bytesPerRow > 0) {
    const data = grid.data;
    const bpr = grid.bytesPerRow | 0;
    width = Number.isFinite(grid.width) ? grid.width | 0 : bpr * 2;
    height = Number.isFinite(grid.height) ? grid.height | 0 : Math.floor(data.length / bpr);
    const w = width;
    const h = height;
    nibbleFn = (x, y) => {
      if (x < 0 || y < 0 || x >= w || y >= h) return 0;
      const byteIdx = y * bpr + (x >> 1);
      if (byteIdx < 0 || byteIdx >= data.length) return 0;
      const shift = x & 1 ? 4 : 0;
      return (data[byteIdx] >> shift) & 0x0f;
    };
    walkFn = (x, y) => nibbleFn(x, y) !== 0;
  } else if (Number.isFinite(grid.width) && Number.isFinite(grid.height)) {
    width = grid.width | 0;
    height = grid.height | 0;
    const w = width;
    const h = height;
    if (typeof grid.getClearance === 'function') {
      nibbleFn = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : grid.getClearance(x, y) | 0);
    }
    if (typeof grid.isWalkable === 'function') {
      walkFn = (x, y) => x >= 0 && y >= 0 && x < w && y < h && Boolean(grid.isWalkable(x, y));
    } else if (grid.cells) {
      const cells = grid.cells;
      walkFn = (x, y) => x >= 0 && y >= 0 && x < w && y < h && (cells[y * w + x] | 0) !== 0;
      nibbleFn = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : cells[y * w + x] | 0);
    }
  }

  if (width <= 0 || height <= 0 || width > MAX_GRID_DIM || height > MAX_GRID_DIM || !walkFn) return null;
  if (width * height > MAX_GRID_CELLS) return null;
  return { width, height, walkFn, nibbleFn };
}

export function snapWalkable(walkFn, width, height, x, y, maxR, towardX = NaN, towardY = NaN) {
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(width) ||
    width <= 0 ||
    !Number.isFinite(height) ||
    height <= 0
  ) {
    return null;
  }
  const cx = Math.max(0, Math.min(width - 1, Math.floor(x)));
  const cy = Math.max(0, Math.min(height - 1, Math.floor(y)));
  if (walkFn(cx, cy)) return { x: cx, y: cy };

  const hasToward = Number.isFinite(towardX) && Number.isFinite(towardY);
  const rLimit = Math.max(0, Math.min(64, Math.floor(Number.isFinite(maxR) ? maxR : 0)));
  for (let r = 1; r <= rLimit; r++) {
    let bestX = -1;
    let bestY = -1;
    let bestDistSq = Infinity;
    let bestTowardSq = Infinity;

    const consider = (nx, ny) => {
      if (!walkFn(nx, ny)) return;
      const dx = nx - cx;
      const dy = ny - cy;
      const dSq = dx * dx + dy * dy;
      const tSq = hasToward ? (nx - towardX) * (nx - towardX) + (ny - towardY) * (ny - towardY) : 0;
      if (dSq < bestDistSq || (dSq === bestDistSq && tSq < bestTowardSq)) {
        bestDistSq = dSq;
        bestTowardSq = tSq;
        bestX = nx;
        bestY = ny;
      }
    };

    const topY = cy - r;
    const botY = cy + r;
    const xLo = Math.max(0, cx - r);
    const xHi = Math.min(width - 1, cx + r);
    if (topY >= 0 && topY < height) {
      for (let nx = xLo; nx <= xHi; nx++) consider(nx, topY);
    }
    if (botY >= 0 && botY < height) {
      for (let nx = xLo; nx <= xHi; nx++) consider(nx, botY);
    }
    const leftX = cx - r;
    const rightX = cx + r;
    const yLo = Math.max(0, cy - r + 1);
    const yHi = Math.min(height - 1, cy + r - 1);
    if (leftX >= 0 && leftX < width) {
      for (let ny = yLo; ny <= yHi; ny++) consider(leftX, ny);
    }
    if (rightX >= 0 && rightX < width) {
      for (let ny = yLo; ny <= yHi; ny++) consider(rightX, ny);
    }
    if (bestX !== -1) return { x: bestX, y: bestY };
  }
  return null;
}

function reconstructPath(ws, endIdx, width, maxSteps = 262144) {
  const raw = [];
  let p = endIdx;
  let guard = 0;
  if (!ws.isSparse) {
    const parent = ws.parent;
    while (p !== -1 && guard++ < maxSteps) {
      const px = p % width;
      const py = (p - px) / width;
      raw.push({ x: px, y: py });
      p = parent[p];
    }
  } else {
    while (p !== -1 && guard++ < maxSteps) {
      const px = p % width;
      const py = (p - px) / width;
      raw.push({ x: px, y: py });
      const b = _wsGetSparseBlock(ws, px, py, false);
      p = b ? b.parent[((py & ASTAR_BLOCK_MASK) << ASTAR_BLOCK_SHIFT) | (px & ASTAR_BLOCK_MASK)] : -1;
    }
  }
  raw.reverse();
  return raw;
}

function octileH(x, y, tx, ty) {
  const adx = x > tx ? x - tx : tx - x;
  const ady = y > ty ? y - ty : ty - y;
  return adx > ady ? adx + OCTILE_DIAG_BONUS * ady : ady + OCTILE_DIAG_BONUS * adx;
}

function buildEffectivePassWalkFn(walkFn, nibbleFn, opts, hazardFn, ellipse, obstacleTester) {
  const minNibble = Number.isFinite(opts.minNibble) && opts.minNibble > 1 ? Math.trunc(opts.minNibble) : 1;
  const allowNarrowEscape = opts.allowNarrowEscape !== false;
  const questBlockers = Array.isArray(opts.questBlockers) && opts.questBlockers.length > 0 ? opts.questBlockers : null;
  const strictNibble = nibbleFn && minNibble > 1 && !allowNarrowEscape;
  const hasHardObs = Boolean(obstacleTester && obstacleTester.hardCount > 0);
  if (!hazardFn && !questBlockers && !ellipse && !strictNibble && !hasHardObs) return walkFn;
  return (nx, ny) => {
    if (!walkFn(nx, ny)) return false;
    if (strictNibble && nibbleFn(nx, ny) < minNibble) return false;
    if (hazardFn && hazardFn(nx, ny)) return false;
    if (questBlockers && isCellInsideQuestBlocker(nx, ny, questBlockers)) return false;
    if (hasHardObs && obstacleTester.isHardBlocked(nx, ny)) return false;
    if (ellipse && !ellipse.contains(nx, ny)) return false;
    return true;
  };
}

function computeNearWallClearancePenalty(passWalkFn, nx, ny, nearWallPenalty, nearWallRadius) {
  if (!(nearWallPenalty > 0)) return 0;
  if (!passWalkFn(nx + 1, ny) || !passWalkFn(nx - 1, ny) || !passWalkFn(nx, ny + 1) || !passWalkFn(nx, ny - 1)) {
    return nearWallPenalty;
  }
  if (
    nearWallRadius >= 2 &&
    (!passWalkFn(nx + 2, ny) || !passWalkFn(nx - 2, ny) || !passWalkFn(nx, ny + 2) || !passWalkFn(nx, ny - 2))
  ) {
    return nearWallPenalty * 0.35;
  }
  return 0;
}

function computeCellStepPenalty(
  nibbleFn,
  passWalkFn,
  nx,
  ny,
  wallPenalty,
  minNibble,
  allowNarrowEscape,
  nearWallPenalty,
  nearWallRadius,
  obstacleTester
) {
  let pen = 0;
  if (nibbleFn) {
    const nib = nibbleFn(nx, ny);
    if (minNibble > 1 && allowNarrowEscape && nib > 0 && nib < minNibble) {
      pen += POE2_BODY_ESCAPE_CELL_COST;
    } else if (nib === 2 && (wallPenalty > 0 || nearWallPenalty > 0)) {
      pen += Math.max(wallPenalty, nearWallPenalty * 0.55);
    } else if (wallPenalty > 0 && nib === 1) {
      pen += wallPenalty;
    }
  } else if (nearWallPenalty > 0) {
    pen += computeNearWallClearancePenalty(passWalkFn, nx, ny, nearWallPenalty, nearWallRadius);
  }
  if (obstacleTester && obstacleTester.softCount > 0 && obstacleTester.isSoftBlocked(nx, ny)) {
    pen += SOFT_MONSTER_STEP_COST;
  }
  return pen;
}

function _parseAStarPassOpts(opts, sSnap, tSnap) {
  const bodyRadius = Number.isFinite(opts.bodyRadius) && opts.bodyRadius > 0 ? Number(opts.bodyRadius) : 0;
  const goalRadius = Number.isFinite(opts.goalRadius) && opts.goalRadius > 0 ? opts.goalRadius : 0;
  return {
    allowPartial: Boolean(opts.allowPartial),
    timeBudgetMs: Number.isFinite(opts.timeBudgetMs) ? opts.timeBudgetMs : 3.5,
    maxExpanded: Number.isFinite(opts.maxExpanded) ? opts.maxExpanded : 250000,
    wallPenalty: Number.isFinite(opts.wallPenalty) ? opts.wallPenalty : 0.45,
    nearWallPenalty:
      Number.isFinite(opts.nearWallPenalty) && opts.nearWallPenalty > 0 ? Number(opts.nearWallPenalty) : 0,
    nearWallRadius: Number.isFinite(opts.nearWallRadius) && opts.nearWallRadius >= 2 ? 2 : 1,
    minNibble: Number.isFinite(opts.minNibble) && opts.minNibble > 1 ? Math.trunc(opts.minNibble) : 1,
    allowNarrowEscape: opts.allowNarrowEscape !== false,
    useStraightTieBreak: opts.straightTieBreak === true,
    ellipse:
      opts.searchEllipse === true
        ? createPoe2SearchEllipse(
            sSnap.x,
            sSnap.y,
            tSnap.x,
            tSnap.y,
            Number.isFinite(opts.minEllipse) ? opts.minEllipse : 20
          )
        : null,
    goalRadiusSq: goalRadius * goalRadius,
    doStringPull: opts.stringPull !== false,
    pullOpts: bodyRadius > 0 ? { bodyRadius } : null,
  };
}

const PROBE_WALK_OK = 1;
const PROBE_SKIP = 2;
let _probeEscapeCost = 0;

function _probeNeighborStep(
  passWalkFn,
  walkFn,
  hazardFn,
  obstacleTester,
  curInHard,
  nx,
  ny,
  nIdx,
  startIdx,
  nState,
  gen,
  closedMark
) {
  if (nIdx !== startIdx && (nState & ASTAR_GEN_MASK) === gen) {
    _probeEscapeCost = curInHard && obstacleTester.isHardBlocked(nx, ny) ? POE2_BODY_ESCAPE_CELL_COST : 0;
    return nState === closedMark ? PROBE_WALK_OK | PROBE_SKIP : PROBE_WALK_OK;
  }
  let walkOk = passWalkFn(nx, ny);
  _probeEscapeCost = 0;
  if (!walkOk && curInHard && walkFn(nx, ny) && (!hazardFn || !hazardFn(nx, ny))) {
    walkOk = true;
    _probeEscapeCost = POE2_BODY_ESCAPE_CELL_COST;
  }
  if (!walkOk) return PROBE_SKIP;
  return nState === closedMark ? PROBE_WALK_OK | PROBE_SKIP : PROBE_WALK_OK;
}

function runAStarPass(
  acc,
  sSnap,
  tSnap,
  targetDirectlyReachable,
  opts,
  hazardFn,
  sharedClock = null,
  sharedDeadline = -1,
  obstacleTester = null
) {
  const { width, height, walkFn, nibbleFn } = acc;
  const total = width * height;
  const cfg = _parseAStarPassOpts(opts, sSnap, tSnap);
  const {
    allowPartial,
    timeBudgetMs,
    maxExpanded,
    wallPenalty,
    nearWallPenalty,
    nearWallRadius,
    minNibble,
    allowNarrowEscape,
    useStraightTieBreak,
    ellipse,
    goalRadiusSq,
    doStringPull,
    pullOpts,
  } = cfg;
  const clearance = opts._clearanceGrid || null;
  const passWalkFn = buildEffectivePassWalkFn(walkFn, nibbleFn, opts, hazardFn, ellipse, obstacleTester);
  const hardStartEscape = Boolean(
    obstacleTester && obstacleTester.hardCount > 0 && obstacleTester.isHardBlocked(sSnap.x, sSnap.y)
  );

  const ws = getWorkspace(total);
  const gen = ws.gen;
  const closedMark = (gen | ASTAR_CLOSED_BIT) >>> 0;

  const goalX = tSnap.x;
  const goalY = tSnap.y;
  const startIdx = sSnap.y * width + sSnap.x;
  const goalIdx = targetDirectlyReachable ? goalY * width + goalX : -1;

  const startH = octileH(sSnap.x, sSnap.y, goalX, goalY);
  _wsPushNode(ws, sSnap.x, sSnap.y, startIdx, startH * OCTILE_TIE_BREAK, gen, 0, -1);

  let bestNode = startIdx;
  let bestH = startH;

  const clock = sharedClock || createMonotonicClock();
  const deadline = sharedDeadline >= 0 ? sharedDeadline : timeBudgetMs > 0 ? clock() + timeBudgetMs : 0;
  let expanded = 0;
  let budgetExhausted = false;

  while (ws.heapLen > 0) {
    const cur = heapPop(ws);
    const cx = cur % width;
    const cy = (cur - cx) / width;
    if (_wsReadState(ws, cx, cy, cur) === closedMark) continue;
    if (expanded >= maxExpanded || ((expanded & 255) === 255 && deadline > 0 && clock() > deadline)) {
      budgetExhausted = true;
      break;
    }
    _wsSetClosed(ws, cx, cy, cur, closedMark);
    expanded++;

    const reachedGoal =
      cur === goalIdx ||
      (goalRadiusSq > 0 && (cx - goalX) * (cx - goalX) + (cy - goalY) * (cy - goalY) <= goalRadiusSq);
    if (reachedGoal) {
      const raw = reconstructPath(ws, cur, width);
      const pullDeadline = deadline > 0 ? deadline + Math.max(1.5, timeBudgetMs * 0.5) : 0;
      return {
        path: doStringPull ? stringPullPath(raw, passWalkFn, pullDeadline, clock, pullOpts) : raw,
        budgetExhausted: false,
        complete: true,
        drained: false,
      };
    }

    const curG = _wsReadG(ws, cx, cy, cur);
    const curInHard = hardStartEscape && obstacleTester.isHardBlocked(cx, cy);

    if (allowPartial) {
      const curH = octileH(cx, cy, goalX, goalY);
      if (curH < bestH - 1e-6) {
        bestH = curH;
        bestNode = cur;
      }
    }

    let cardMask = 0;
    for (let d = 0; d < 8; d++) {
      if (d >= 4) {
        const reqMask = d === 4 ? 5 : d === 5 ? 9 : d === 6 ? 6 : 10;
        if ((cardMask & reqMask) !== reqMask) continue;
      }
      const nx = cx + DIR_DX[d];
      const ny = cy + DIR_DY[d];
      if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;

      const nIdx = ny * width + nx;
      const nState = _wsReadState(ws, nx, ny, nIdx);
      const probe = _probeNeighborStep(
        passWalkFn,
        walkFn,
        hazardFn,
        obstacleTester,
        curInHard,
        nx,
        ny,
        nIdx,
        startIdx,
        nState,
        gen,
        closedMark
      );
      if ((probe & PROBE_WALK_OK) !== 0 && d < 4) cardMask |= 1 << d;
      if ((probe & PROBE_SKIP) !== 0) continue;
      const escapeCost = _probeEscapeCost;

      const penalty =
        escapeCost +
        computeCellStepPenalty(
          nibbleFn,
          passWalkFn,
          nx,
          ny,
          wallPenalty,
          minNibble,
          allowNarrowEscape,
          clearance ? 0 : nearWallPenalty,
          nearWallRadius,
          obstacleTester
        );

      const baseStep = clearance ? DIR_COST[d] * clearanceMultiplier(clearance.get(nx, ny)) : DIR_COST[d];
      const nextG = curG + baseStep + penalty;
      if ((nState & ASTAR_GEN_MASK) !== gen || Math.fround(nextG) < _wsReadG(ws, nx, ny, nIdx)) {
        const hVal = useStraightTieBreak
          ? poe2StraightnessHeuristic(nx, ny, sSnap.x, sSnap.y, goalX, goalY)
          : octileH(nx, ny, goalX, goalY) * OCTILE_TIE_BREAK;
        if (!_wsPushNode(ws, nx, ny, nIdx, nextG + hVal, gen, nextG, cur)) {
          budgetExhausted = true;
          break;
        }
      }
    }
    if (budgetExhausted) break;
  }

  if (allowPartial && bestNode !== startIdx) {
    const raw = reconstructPath(ws, bestNode, width);
    const pullDeadline = deadline > 0 ? clock() + Math.max(1.0, timeBudgetMs * 0.25) : 0;
    return {
      path: doStringPull ? stringPullPath(raw, passWalkFn, pullDeadline, clock, pullOpts) : raw,
      budgetExhausted,
      complete: false,
      drained: !budgetExhausted && !ellipse,
    };
  }
  return { path: null, budgetExhausted, complete: false, drained: !budgetExhausted && !ellipse };
}

function _resolveStartSnapCell(walkFn, basePassWalkFn, width, height, sx, sy, tx, ty, snapRadius, hasHardObs) {
  const fsx = Math.max(0, Math.min(width - 1, Math.floor(sx)));
  const fsy = Math.max(0, Math.min(height - 1, Math.floor(sy)));
  if (hasHardObs && !basePassWalkFn(fsx, fsy) && walkFn(fsx, fsy)) {
    return { x: fsx, y: fsy };
  }
  const snapped = snapWalkable(basePassWalkFn, width, height, sx, sy, snapRadius, tx, ty);
  if (snapped) return snapped;
  if (basePassWalkFn !== walkFn) {
    return snapWalkable(walkFn, width, height, sx, sy, snapRadius, tx, ty);
  }
  return null;
}

function _buildBasePassWalkFn(walkFn, nibbleFn, minNibble, allowNarrowEscape, questBlockers, obstacleTester) {
  const hasHardObs = Boolean(obstacleTester && obstacleTester.hardCount > 0);
  const strictNibble = Boolean(nibbleFn && minNibble > 1 && !allowNarrowEscape);
  if (!questBlockers && !strictNibble && !hasHardObs) return walkFn;
  return (nx, ny) => {
    if (!walkFn(nx, ny)) return false;
    if (strictNibble && nibbleFn(nx, ny) < minNibble) return false;
    if (questBlockers && isCellInsideQuestBlocker(nx, ny, questBlockers)) return false;
    if (hasHardObs && obstacleTester.isHardBlocked(nx, ny)) return false;
    return true;
  };
}

const _lastOctileInfo = { budgetExhausted: false, complete: false, status: 'invalid' };

function _resetOctileInfo(opts) {
  _lastOctileInfo.budgetExhausted = false;
  _lastOctileInfo.complete = false;
  _lastOctileInfo.status = 'invalid';
  if (opts && opts.outInfo && typeof opts.outInfo === 'object') {
    opts.outInfo.budgetExhausted = false;
    opts.outInfo.complete = false;
    opts.outInfo.status = 'invalid';
  }
}

function _prepareV2PassOpts(opts, acc) {
  const v2Budget = navV2Enabled('budget');
  _activeHeapCap = v2Budget ? MAX_HEAP_CAP_V2 : MAX_HEAP_CAP;
  const deterministic = v2Budget && opts.deterministic === true;
  const nodeBudget = Number.isFinite(opts.maxExpanded) ? opts.maxExpanded : 250000;
  let passOpts = opts;
  const wantClearance =
    !acc.nibbleFn &&
    acc.width >= CLEARANCE_SHARED_MIN_DIM &&
    acc.height >= CLEARANCE_SHARED_MIN_DIM &&
    Number.isFinite(opts.nearWallPenalty) &&
    opts.nearWallPenalty > 0 &&
    navV2Enabled('clearance');
  if (deterministic || wantClearance) {
    passOpts = { ...opts };
    if (deterministic) passOpts.timeBudgetMs = 0;
    if (wantClearance) passOpts._clearanceGrid = _getClearanceFor(acc.width, acc.height, acc.walkFn);
  }
  return { passOpts, deterministic, nodeBudget };
}

function _finishOctileInfo(opts, res, targetDirectlyReachable) {
  _lastOctileInfo.budgetExhausted = Boolean(res.budgetExhausted);
  _lastOctileInfo.complete = Boolean(res.complete);
  let status = 'budget';
  if (res.path) status = res.complete ? 'found' : 'partial';
  else if (!targetDirectlyReachable) status = 'invalid';
  else if (res.drained && !res.budgetExhausted) status = 'unreachable';
  _lastOctileInfo.status = status;
  if (opts.outInfo && typeof opts.outInfo === 'object') {
    opts.outInfo.budgetExhausted = _lastOctileInfo.budgetExhausted;
    opts.outInfo.complete = _lastOctileInfo.complete;
    opts.outInfo.status = status;
  }
}

export function findOctilePath(grid, sx, sy, tx, ty, opts = {}) {
  _resetOctileInfo(opts);
  if (!Number.isFinite(sx) || !Number.isFinite(sy) || !Number.isFinite(tx) || !Number.isFinite(ty)) {
    return null;
  }
  const acc = resolveGridAccessors(grid);
  if (!acc) return null;

  const { width, height, walkFn, nibbleFn } = acc;
  const total = width * height;
  if (total <= 0 || total > MAX_GRID_CELLS) return null;

  const allowPartial = Boolean(opts.allowPartial);
  const hasExplicitSnap = Number.isFinite(opts.snapRadius);
  const snapRadius = hasExplicitSnap ? opts.snapRadius : 23;
  const hazardFn = typeof opts.isHazardCell === 'function' ? opts.isHazardCell : null;
  const minNibble = Number.isFinite(opts.minNibble) && opts.minNibble > 1 ? Math.trunc(opts.minNibble) : 1;
  const allowNarrowEscape = opts.allowNarrowEscape !== false;
  const questBlockers = Array.isArray(opts.questBlockers) && opts.questBlockers.length > 0 ? opts.questBlockers : null;
  const obstacleTester = opts.worldObstacles ? createObstacleTester(opts.worldObstacles) : null;
  const hasHardObs = Boolean(obstacleTester && obstacleTester.hardCount > 0);
  const basePassWalkFn = _buildBasePassWalkFn(
    walkFn,
    nibbleFn,
    minNibble,
    allowNarrowEscape,
    questBlockers,
    obstacleTester
  );
  const safeWalkFn = hazardFn ? (nx, ny) => basePassWalkFn(nx, ny) && !hazardFn(nx, ny) : basePassWalkFn;

  const sSnap = _resolveStartSnapCell(walkFn, basePassWalkFn, width, height, sx, sy, tx, ty, snapRadius, hasHardObs);
  if (!sSnap) return null;

  const farFogTarget = allowPartial && !hasExplicitSnap && Math.hypot(tx - sx, ty - sy) > FOG_REPROBE_RADIUS;
  const targetSnapR = farFogTarget ? Math.min(snapRadius, 4) : snapRadius;
  let tSnap = hazardFn
    ? snapWalkable(safeWalkFn, width, height, tx, ty, Math.max(targetSnapR, 18), sx, sy)
    : snapWalkable(basePassWalkFn, width, height, tx, ty, targetSnapR, sx, sy);
  let usingHazardMask = Boolean(hazardFn);
  if (!tSnap && hazardFn) {
    usingHazardMask = false;
    tSnap = snapWalkable(basePassWalkFn, width, height, tx, ty, targetSnapR, sx, sy);
  }
  const targetDirectlyReachable = Boolean(tSnap);
  if (!tSnap) {
    if (!allowPartial) return null;
    tSnap = {
      x: Math.max(0, Math.min(width - 1, Math.floor(tx))),
      y: Math.max(0, Math.min(height - 1, Math.floor(ty))),
    };
  }

  if (targetDirectlyReachable && sSnap.x === tSnap.x && sSnap.y === tSnap.y) {
    _finishOctileInfo(opts, { path: true, complete: true, budgetExhausted: false }, true);
    return [{ x: tSnap.x, y: tSnap.y }];
  }

  const { passOpts, deterministic, nodeBudget } = _prepareV2PassOpts(opts, acc);

  const totalBudgetMs = deterministic ? 0 : Number.isFinite(opts.timeBudgetMs) ? opts.timeBudgetMs : 3.5;
  const sharedClock = createMonotonicClock();
  const startMs = totalBudgetMs > 0 ? sharedClock() : 0;
  const sharedDeadline = totalBudgetMs > 0 ? startMs + totalBudgetMs : 0;
  const activeHazardFn = usingHazardMask ? hazardFn : null;
  const wallPen = acc.nibbleFn ? (Number.isFinite(opts.wallPenalty) ? opts.wallPenalty : 0.45) : 0;
  const nearWallPen =
    Number.isFinite(opts.nearWallPenalty) && opts.nearWallPenalty > 0 ? Number(opts.nearWallPenalty) : 0;
  const hasWeightedPen = wallPen > 0 || nearWallPen > 0;
  const canRetry = (hasWeightedPen && opts.unweightedRetry !== false) || Boolean(activeHazardFn);
  const primaryDeadline = totalBudgetMs > 0 && canRetry ? startMs + totalBudgetMs * 0.7 : sharedDeadline;
  if (deterministic && canRetry) passOpts.maxExpanded = Math.max(1, Math.floor(nodeBudget * 0.7));
  let res = runAStarPass(
    acc,
    sSnap,
    tSnap,
    targetDirectlyReachable,
    passOpts,
    activeHazardFn,
    sharedClock,
    primaryDeadline,
    obstacleTester
  );

  const hasRemainingBudget = sharedDeadline === 0 || sharedClock() < sharedDeadline;
  if (!res.complete && res.budgetExhausted && hasWeightedPen && opts.unweightedRetry !== false && hasRemainingBudget) {
    const retryRes = runAStarPass(
      acc,
      sSnap,
      tSnap,
      targetDirectlyReachable,
      {
        ...passOpts,
        wallPenalty: 0,
        nearWallPenalty: 0,
        _clearanceGrid: null,
        maxExpanded: deterministic ? Math.max(1, nodeBudget - Math.floor(nodeBudget * 0.7)) : passOpts.maxExpanded,
      },
      activeHazardFn,
      sharedClock,
      sharedDeadline,
      obstacleTester
    );
    if (retryRes.complete || (!res.path && retryRes.path)) {
      res = retryRes;
    }
  }

  if (!res.path && activeHazardFn && (sharedDeadline === 0 || sharedClock() < sharedDeadline)) {
    res = runAStarPass(
      acc,
      sSnap,
      tSnap,
      targetDirectlyReachable,
      passOpts,
      null,
      sharedClock,
      sharedDeadline,
      obstacleTester
    );
  }

  _finishOctileInfo(opts, res, targetDirectlyReachable);
  return res.path;
}

export function getLastOctilePathInfo() {
  return {
    budgetExhausted: _lastOctileInfo.budgetExhausted,
    complete: _lastOctileInfo.complete,
    status: _lastOctileInfo.status,
  };
}

export class Pathfinder {
  constructor(grid, opts = {}) {
    this.grid = grid;
    this.opts = opts;
  }

  setGrid(grid) {
    this.grid = grid;
  }

  findPath(sx, sy, tx, ty, overrideOpts = {}) {
    return findOctilePath(this.grid, sx, sy, tx, ty, { ...this.opts, ...overrideOpts });
  }
}

export default {
  Pathfinder,
  findOctilePath,
  snapWalkable,
  passageSeal,
  bresenhamLineClear,
  bodyLineClear,
  steerAroundLocalObstacles,
  collectWorldObstacles,
  createObstacleTester,
  stringPullPath,
  projectAndTrimPath,
  FogWalkCache,
  releasePathfinderWorkspace,
  getLastOctilePathInfo,
  getPathfinderClearanceGrid,
  POE2_PLAYER_OBJECT_SIZE,
  POE2_BODY_ESCAPE_CELL_COST,
  PLAYER_BODY_RADIUS,
  QUEST_BLOCKER_SPECS,
  matchQuestBlockerSize,
  isCellInsideQuestBlocker,
  inWalkUpInteractRange,
  createPoe2SearchEllipse,
  poe2StraightnessHeuristic,
  computePoe2JumpLength,
};
