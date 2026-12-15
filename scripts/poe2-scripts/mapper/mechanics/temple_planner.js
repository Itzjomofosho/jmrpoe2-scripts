import {
  POE2Cache,
  poe2,
  isPassiveBoneWallEntity,
  isEncounterDaemonEntity,
  isFriendlyMonsterNpcEntity,
  isMonsterEmergingEntity,
} from '../../poe2_cache.js';
import { isInGameMemorySafe } from '../../core/offsets.js';
import { buildInteractPacket, sendPacketSafe, isValidServerEntityId } from '../../core/packets.js';
import { SessionLedger } from '../../core/session_ledger.js';
import { hasCursorItem } from '../../inventory.js';
import { hasFreezeImmunityBuff, hasFreezeImmunityStat } from '../../core/trigger_engine.js';
import { MI } from '../../movement_intents.js';
import { S, STATE, MOV, log, setState, registerResetHook } from '../state.js';
import { registerDeadlineShift, shiftTime } from '../../core/session/clock.js';

export const TEMPLE_GRID_SIZE = 9;
export const TEMPLE_START = Object.freeze({ x: 4, y: 8 });
export const TEMPLE_ATZIRI = Object.freeze({ x: 4, y: 0 });

const ALVA_INTERACT_REACH = 20;
const ALVA_INTERACT_COOLDOWN_MS = 1500;
const ALVA_MAX_INTERACT_TRIES = 4;
const ALVA_SCAN_THROTTLE_MS = 250;
const TEMPLE_WALK_REISSUE_MS = 450;
const TEMPLE_HARD_CC_BUFF_IDS = new Set([
  'frozen',
  'cold_damage_and_freeze',
  'sanctum_frozen',
  'stun_display_buff',
  'heavy_stun',
  'heavy_stunned',
  'petrified',
  'petrification_statue_gaze',
]);

let _templeWalkAt = 0;
let _templeAlvaTries = 0;
let _alvaScanAt = 0;
let _alvaEntityCache = null;

function isTempleWorldSafe() {
  if (POE2Cache.inLoadingTransition) return false;
  const api = typeof POE2Cache.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() || poe2 : poe2;
  if (api && !isInGameMemorySafe(api)) return false;
  const ai = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  if (ai && (ai.isLoaded === false || ai.isValid === false)) return false;
  return true;
}

function isTemplePlayerAliveFinite(player) {
  if (!player) return false;
  if (
    player.isAlive === false ||
    player.isDead === true ||
    (Number.isFinite(player.healthMax) && player.healthMax > 0 && (Number(player.healthCurrent) || 0) <= 0)
  ) {
    return false;
  }
  return Number.isFinite(player.gridX) && Number.isFinite(player.gridY);
}

function isTemplePlayerHardCC(player) {
  const buffs = Array.isArray(player?.buffs) ? player.buffs : null;
  if (!buffs || buffs.length === 0) return false;
  const freezeImmune = hasFreezeImmunityStat(player, POE2Cache) || hasFreezeImmunityBuff(buffs);
  for (let i = 0; i < buffs.length; i++) {
    const entry = buffs[i];
    if (entry && entry.buffType === 4) continue;
    const raw = String(entry?.name || entry?.id || '')
      .trim()
      .toLowerCase();
    if (!raw) continue;
    const slashIdx = Math.max(raw.lastIndexOf('/'), raw.lastIndexOf('\\'));
    const base = slashIdx >= 0 ? raw.slice(slashIdx + 1) : raw;
    if (freezeImmune && (base === 'frozen' || base === 'cold_damage_and_freeze' || base === 'sanctum_frozen')) {
      continue;
    }
    if (TEMPLE_HARD_CC_BUFF_IDS.has(base)) return true;
  }
  return false;
}

function resetTemplePlannerState() {
  _templeWalkAt = 0;
  _templeAlvaTries = 0;
  _alvaScanAt = 0;
  _alvaEntityCache = null;
}
registerResetHook(resetTemplePlannerState);

registerDeadlineShift('temple', (gap) => {
  S.templeClearStartTime = shiftTime(S.templeClearStartTime, gap);
  S.templeNoHostilesSince = shiftTime(S.templeNoHostilesSince, gap);
});

export const TEMPLE_DIRS = Object.freeze([
  { dx: 0, dy: -1, bit: 1, opp: 4, name: 'N' },
  { dx: 1, dy: 0, bit: 2, opp: 8, name: 'E' },
  { dx: 0, dy: 1, bit: 4, opp: 1, name: 'S' },
  { dx: -1, dy: 0, bit: 8, opp: 2, name: 'W' },
]);

export const TEMPLE_ROOM_DEFS = Object.freeze({
  foyer: { category: 'entrance', label: 'Foyer', shortLabel: 'FOY', baseEv: 0, needsPower: false },
  atziri_chamber: { category: 'apex', label: "Atziri's Chamber", shortLabel: 'ATZ', baseEv: 500, needsPower: false },
  architect_chamber: { category: 'boss', label: 'Architect', shortLabel: 'ARC', baseEv: 220, needsPower: false },
  dynamo: {
    category: 'generator',
    label: 'Dynamo',
    shortLabel: 'DYN',
    baseEv: 75,
    needsPower: false,
    isGenerator: true,
  },
  generator: {
    category: 'generator',
    label: 'Generator',
    shortLabel: 'GEN',
    baseEv: 75,
    needsPower: false,
    isGenerator: true,
  },
  thaumaturgy: { category: 'craft', label: 'Thaumaturgy', shortLabel: 'THM', baseEv: 95, needsPower: true },
  alchemy_lab: { category: 'currency', label: 'Alchemy Lab', shortLabel: 'ALC', baseEv: 80, needsPower: true },
  flesh_surgeon: { category: 'corrupt', label: 'Flesh Surgeon', shortLabel: 'FLS', baseEv: 110, needsPower: true },
  sacrificial_chamber: {
    category: 'unique',
    label: 'Sacrificial',
    shortLabel: 'SAC',
    baseEv: 120,
    needsPower: true,
    noAdjacentSame: true,
  },
  vault: { category: 'currency', label: 'Vault', shortLabel: 'VLT', baseEv: 90, needsPower: true },
  treasury: { category: 'currency', label: 'Treasury', shortLabel: 'TRS', baseEv: 75, needsPower: false },
  golem_works: { category: 'pack', label: 'Golem Works', shortLabel: 'GLM', baseEv: 60, needsPower: true },
  armoury: { category: 'gear', label: 'Armoury', shortLabel: 'ARM', baseEv: 55, needsPower: true },
  garrison: { category: 'pack', label: 'Garrison', shortLabel: 'GAR', baseEv: 50, needsPower: false },
  path: { category: 'corridor', label: 'Path', shortLabel: 'PTH', baseEv: 10, needsPower: false, maxChain: 2 },
  corridor: { category: 'corridor', label: 'Corridor', shortLabel: 'COR', baseEv: 10, needsPower: false, maxChain: 2 },
});

function getTempleRoomDef(key) {
  return key && Object.prototype.hasOwnProperty.call(TEMPLE_ROOM_DEFS, key) ? TEMPLE_ROOM_DEFS[key] : null;
}

function cellKey(x, y) {
  return `${x},${y}`;
}

export function inTempleBounds(x, y) {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && x < TEMPLE_GRID_SIZE && y >= 0 && y < TEMPLE_GRID_SIZE;
}

export function createEmptyTempleGrid() {
  const grid = [];
  for (let y = 0; y < TEMPLE_GRID_SIZE; y++) {
    const row = [];
    for (let x = 0; x < TEMPLE_GRID_SIZE; x++) {
      row.push(null);
    }
    grid.push(row);
  }
  grid[TEMPLE_START.y][TEMPLE_START.x] = { type: 'foyer', tier: 1, doors: 15 };
  grid[TEMPLE_ATZIRI.y][TEMPLE_ATZIRI.x] = { type: 'atziri_chamber', tier: 3, doors: 15 };
  return grid;
}

function areCellsConnected(a, b, dir) {
  if (!a || !b) return false;
  const aDoors = Number.isInteger(a.doors) ? a.doors : 15;
  const bDoors = Number.isInteger(b.doors) ? b.doors : 15;
  return (aDoors & dir.bit) !== 0 && (bDoors & dir.opp) !== 0;
}

function getFoyerReachableSet(grid) {
  const visited = new Set();
  if (!Array.isArray(grid) || grid.length !== TEMPLE_GRID_SIZE) return visited;
  if (!grid[TEMPLE_START.y]?.[TEMPLE_START.x]) return visited;

  const startKey = cellKey(TEMPLE_START.x, TEMPLE_START.y);
  visited.add(startKey);
  const queue = [{ x: TEMPLE_START.x, y: TEMPLE_START.y }];
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    const curCell = grid[cur.y][cur.x];
    for (let i = 0; i < TEMPLE_DIRS.length; i++) {
      const d = TEMPLE_DIRS[i];
      const nx = cur.x + d.dx;
      const ny = cur.y + d.dy;
      if (!inTempleBounds(nx, ny)) continue;
      const nk = cellKey(nx, ny);
      if (visited.has(nk)) continue;
      const nb = grid[ny]?.[nx];
      if (!nb || !areCellsConnected(curCell, nb, d)) continue;
      visited.add(nk);
      queue.push({ x: nx, y: ny });
    }
  }
  return visited;
}

export function computeTemplePowerGrid(grid) {
  const powered = new Set();
  const powerDist = new Map();
  const bestRem = new Map();
  const generators = [];
  if (!Array.isArray(grid) || grid.length !== TEMPLE_GRID_SIZE) {
    return { powered, powerDist, generators };
  }

  const queue = [];
  for (let y = 0; y < TEMPLE_GRID_SIZE; y++) {
    for (let x = 0; x < TEMPLE_GRID_SIZE; x++) {
      const cell = grid[y]?.[x];
      if (!cell) continue;
      const t = String(cell.type || '').toLowerCase();
      const def = getTempleRoomDef(t);
      if (t === 'dynamo' || t === 'generator' || def?.isGenerator || cell.isGenerator) {
        const tier = Math.max(1, Math.min(3, Number(cell.tier || 1)));
        const maxHops = tier === 3 ? 5 : tier === 2 ? 4 : 3;
        const k = cellKey(x, y);
        powered.add(k);
        powerDist.set(k, 0);
        bestRem.set(k, maxHops);
        generators.push({ x, y, tier, maxHops });
        queue.push({ x, y, hops: 0, rem: maxHops });
      }
    }
  }

  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    if (cur.rem <= 0) continue;
    const curCell = grid[cur.y][cur.x];
    for (let i = 0; i < TEMPLE_DIRS.length; i++) {
      const d = TEMPLE_DIRS[i];
      const nx = cur.x + d.dx;
      const ny = cur.y + d.dy;
      if (!inTempleBounds(nx, ny)) continue;
      const nextCell = grid[ny]?.[nx];
      if (!nextCell || !areCellsConnected(curCell, nextCell, d)) continue;
      const k = cellKey(nx, ny);
      const nextHops = cur.hops + 1;
      const nextRem = cur.rem - 1;
      const prevRem = bestRem.get(k);
      const prevDist = powerDist.get(k);
      powered.add(k);
      if (prevDist === undefined || nextHops < prevDist) {
        powerDist.set(k, nextHops);
      }
      if (prevRem === undefined || nextRem > prevRem) {
        bestRem.set(k, nextRem);
        queue.push({ x: nx, y: ny, hops: nextHops, rem: nextRem });
      }
    }
  }

  return { powered, powerDist, generators };
}

export function findPathToAtziri(grid, start = TEMPLE_START, goal = TEMPLE_ATZIRI) {
  if (
    !Array.isArray(grid) ||
    grid.length !== TEMPLE_GRID_SIZE ||
    !start ||
    !goal ||
    !inTempleBounds(start.x, start.y) ||
    !inTempleBounds(goal.x, goal.y)
  ) {
    return { reachable: false, path: [], bestDistToGoal: 99, visitedCount: 0, reachableSet: new Set() };
  }
  const startCell = grid[start.y]?.[start.x];
  if (!startCell) {
    return { reachable: false, path: [], bestDistToGoal: 99, visitedCount: 0, reachableSet: new Set() };
  }

  const visited = new Set([cellKey(start.x, start.y)]);
  const parent = new Map();
  const queue = [{ x: start.x, y: start.y }];
  let bestDistToGoal = Math.abs(goal.x - start.x) + Math.abs(goal.y - start.y);
  let head = 0;

  let foundPath = null;
  while (head < queue.length) {
    const cur = queue[head++];
    const md = Math.abs(goal.x - cur.x) + Math.abs(goal.y - cur.y);
    if (md < bestDistToGoal) bestDistToGoal = md;

    if (!foundPath && cur.x === goal.x && cur.y === goal.y) {
      const path = [];
      let k = cellKey(cur.x, cur.y);
      let guard = 0;
      while (k && guard < 100) {
        guard++;
        const parts = k.split(',');
        path.push({ x: Number(parts[0]), y: Number(parts[1]) });
        k = parent.get(k) || null;
      }
      path.reverse();
      foundPath = path;
    }

    const curCell = grid[cur.y][cur.x];
    for (let i = 0; i < TEMPLE_DIRS.length; i++) {
      const d = TEMPLE_DIRS[i];
      const nx = cur.x + d.dx;
      const ny = cur.y + d.dy;
      if (!inTempleBounds(nx, ny)) continue;
      const nk = cellKey(nx, ny);
      if (visited.has(nk)) continue;
      const nextCell = grid[ny]?.[nx];
      if (!nextCell || !areCellsConnected(curCell, nextCell, d)) continue;
      visited.add(nk);
      parent.set(nk, cellKey(cur.x, cur.y));
      queue.push({ x: nx, y: ny });
    }
  }

  return {
    reachable: Boolean(foundPath),
    path: foundPath || [],
    bestDistToGoal: foundPath ? 0 : bestDistToGoal,
    visitedCount: visited.size,
    reachableSet: visited,
  };
}

function countConnectedCorridorSize(grid, startX, startY, corridorType, startDoors = 15) {
  const seen = new Set([cellKey(startX, startY)]);
  const queue = [{ x: startX, y: startY, cell: { type: corridorType, doors: startDoors } }];
  let head = 0;
  const isCorridor = (t) =>
    t === corridorType ||
    ((corridorType === 'path' || corridorType === 'corridor') && (t === 'path' || t === 'corridor'));

  while (head < queue.length && seen.size <= 6) {
    const cur = queue[head++];
    const curCell = cur.cell;
    for (let i = 0; i < TEMPLE_DIRS.length; i++) {
      const d = TEMPLE_DIRS[i];
      const nx = cur.x + d.dx;
      const ny = cur.y + d.dy;
      if (!inTempleBounds(nx, ny)) continue;
      const nk = cellKey(nx, ny);
      if (seen.has(nk)) continue;
      const nb = grid[ny]?.[nx];
      if (!nb) continue;
      if (!areCellsConnected(curCell, nb, d)) continue;
      if (isCorridor(String(nb.type || '').toLowerCase())) {
        seen.add(nk);
        queue.push({ x: nx, y: ny, cell: nb });
      }
    }
  }
  return seen.size;
}

export function canPlaceTempleRoom(grid, x, y, roomCard, foyerReachableOverride = null) {
  if (!inTempleBounds(x, y) || !roomCard) return false;
  if (grid[y]?.[x] != null) return false;

  const roomType = String(roomCard.type || 'path').toLowerCase();
  const def = getTempleRoomDef(roomType) || {};
  const doors = Number.isInteger(roomCard.doors) ? roomCard.doors : 15;
  const foyerReachable = foyerReachableOverride || getFoyerReachableSet(grid);

  let hasConnectedFoyerNeighbor = false;
  let sameTypeNeighbors = 0;

  for (let i = 0; i < TEMPLE_DIRS.length; i++) {
    const d = TEMPLE_DIRS[i];
    const nx = x + d.dx;
    const ny = y + d.dy;
    if (!inTempleBounds(nx, ny)) continue;
    const nb = grid[ny]?.[nx];
    if (!nb) continue;
    if (areCellsConnected({ doors }, nb, d) && foyerReachable.has(cellKey(nx, ny))) {
      hasConnectedFoyerNeighbor = true;
    }
    if (String(nb.type || '').toLowerCase() === roomType) {
      sameTypeNeighbors++;
    }
  }

  if (!hasConnectedFoyerNeighbor) return false;
  if (def.noAdjacentSame && sameTypeNeighbors > 0) return false;

  if (def.maxChain) {
    const chainSize = countConnectedCorridorSize(grid, x, y, roomType, doors);
    if (chainSize > def.maxChain) return false;
  }

  return true;
}

const TEMPLE_DAEMON_RX = /Daemon|LightlessWell|IncursionBeacon|AlvaIncursionAccess/i;
const TEMPLE_INVULN_BUFF_RX =
  /invulnerab|cannot_be_damaged|abyss_lightless_well_immune|immune_to_damage|essence_trapped/i;

export function isTempleBlockingHostile(m) {
  if (!m || !m.isHostile || (m.id !== undefined && !isValidServerEntityId(m.id))) return false;
  if (m.isAlive === false || m.isDead === true) return false;
  if (Number(m.healthMax) > 0 && Number(m.healthCurrent ?? 1) <= 0) return false;
  if (
    m.isFriendly === true ||
    m.isAllied === true ||
    m.isMine === true ||
    m.entityType === 'MonsterFriendly' ||
    m.entitySubtype === 'MonsterFriendly' ||
    m.reaction === 1
  ) {
    return false;
  }
  if (m.isTargetable === false || m.cannotBeDamaged || m.cannotBeDamagedByNonPlayer || m.isHiddenMonster) {
    return false;
  }
  if (
    isPassiveBoneWallEntity(m) ||
    isEncounterDaemonEntity(m) ||
    isFriendlyMonsterNpcEntity(m) ||
    isMonsterEmergingEntity(m)
  ) {
    return false;
  }
  if (Array.isArray(m.buffs)) {
    for (let i = 0; i < m.buffs.length; i++) {
      const b = m.buffs[i];
      const nm = typeof b === 'string' ? b : String(b?.name || b?.id || '');
      if (nm && TEMPLE_INVULN_BUFF_RX.test(nm)) return false;
    }
  }
  if (TEMPLE_DAEMON_RX.test(String(m.baseEntityPath || m.path || m.name || m.metadataPath || ''))) {
    return false;
  }
  return true;
}

export function rankTempleMoves(grid, cards, limit = 3) {
  if (!Array.isArray(grid) || !Array.isArray(cards) || cards.length === 0) return [];
  const cap = Math.max(1, Math.min(12, Number(limit) || 3));
  const basePath = findPathToAtziri(grid);
  const basePower = computeTemplePowerGrid(grid);
  const foyerReachable = basePath.reachableSet;
  const moves = [];

  for (let cardIdx = 0; cardIdx < cards.length; cardIdx++) {
    const rawCard = cards[cardIdx];
    const card = typeof rawCard === 'string' ? { type: rawCard, tier: 1, doors: 15 } : rawCard;
    if (!card) continue;
    const roomType = String(card.type || 'path').toLowerCase();
    const def = getTempleRoomDef(roomType) || { baseEv: 15, needsPower: false };
    const tier = Math.max(1, Math.min(3, Number(card.tier || 1)));
    const doors = Number.isInteger(card.doors) ? card.doors : 15;

    for (let y = 0; y < TEMPLE_GRID_SIZE; y++) {
      for (let x = 0; x < TEMPLE_GRID_SIZE; x++) {
        if (!canPlaceTempleRoom(grid, x, y, card, foyerReachable)) continue;

        const placedKey = cellKey(x, y);
        grid[y][x] = { type: roomType, tier, doors };
        let nextPath;
        let nextPower;
        try {
          nextPath = findPathToAtziri(grid);
          nextPower = computeTemplePowerGrid(grid);
        } finally {
          grid[y][x] = null;
        }

        let score = (def.baseEv || 15) * (1 + (tier - 1) * 0.35);
        const reasons = [];

        if (!basePath.reachable && nextPath.reachable) {
          score += 600;
          reasons.push('Connects Atziri!');
        }
        const progress = basePath.bestDistToGoal - nextPath.bestDistToGoal;
        if (progress !== 0) {
          score += progress * 75;
          if (progress > 0) reasons.push(`-${progress} dist`);
        }

        score -= Math.abs(x - TEMPLE_ATZIRI.x) * 4;

        let otherNewlyPoweredWeight = 0;
        let otherNewlyPoweredCount = 0;
        for (const k of nextPower.powered) {
          if (k === placedKey || basePower.powered.has(k)) continue;
          const parts = k.split(',');
          const px = Number(parts[0]);
          const py = Number(parts[1]);
          const cell = grid[py]?.[px];
          const cDef = cell ? getTempleRoomDef(String(cell.type || '').toLowerCase()) : null;
          otherNewlyPoweredCount++;
          otherNewlyPoweredWeight += cDef?.needsPower ? 2.0 : 0.45;
        }
        if (otherNewlyPoweredWeight > 0) {
          score += otherNewlyPoweredWeight * 45;
          reasons.push(`Powers +${otherNewlyPoweredCount}`);
        }
        const selfPowered = Boolean(def.needsPower && nextPower.powered.has(placedKey));
        if (selfPowered) {
          score += 85;
          reasons.push('Powered');
        }

        moves.push({
          cardIndex: cardIdx,
          card: rawCard,
          x,
          y,
          score: Number(score.toFixed(2)),
          connectsAtziri: nextPath.reachable,
          poweredCount: nextPower.powered.size,
          newlyPoweredCount: otherNewlyPoweredCount + (selfPowered ? 1 : 0),
          bestDistToGoal: nextPath.bestDistToGoal,
          reason: reasons.length > 0 ? reasons.join(', ') : `${def.label || roomType} T${tier}`,
        });
      }
    }
  }

  moves.sort((a, b) => b.score - a.score);
  return moves.slice(0, cap);
}

export function planBestTempleMove(grid, cards) {
  const ranked = rankTempleMoves(grid, cards, 1);
  return ranked.length > 0 ? ranked[0] : null;
}

function walkTempleThrottled(tx, ty, label, now) {
  if (now - _templeWalkAt >= TEMPLE_WALK_REISSUE_MS) {
    _templeWalkAt = now;
    MI.walkStep(MOV.temple, tx, ty, label, '');
  } else {
    MI.step(MOV.temple);
  }
}

function findAlvaAccessEntity(clearR, now = Date.now()) {
  if (!isTempleWorldSafe()) return null;
  if (_alvaScanAt && now >= _alvaScanAt && now - _alvaScanAt < ALVA_SCAN_THROTTLE_MS) {
    return _alvaEntityCache;
  }
  _alvaScanAt = now;
  try {
    const alvaList =
      POE2Cache.getEntities({
        nameContains: 'AlvaIncursionAccessSummon',
        lightweight: true,
        includeTileEntities: true,
        maxDistance: clearR,
      }) || [];
    _alvaEntityCache =
      alvaList.find(
        (e) =>
          e &&
          isValidServerEntityId(e.id) &&
          e.isTargetable !== false &&
          Number.isFinite(e.gridX) &&
          Number.isFinite(e.gridY)
      ) || null;
    return _alvaEntityCache;
  } catch (_) {
    _alvaEntityCache = null;
    return null;
  }
}

export function handleClearingTemple(player, now, deps) {
  if (!isTempleWorldSafe() || !isTemplePlayerAliveFinite(player)) {
    return false;
  }
  if (!S.templeClearStartTime) {
    S.templeClearStartTime = now;
    S.templeNoHostilesSince = 0;
    _templeAlvaTries = 0;
  }

  const clearR = Number(S.settings.templeClearRadius || 60);
  const minClearMs = Number(S.settings.templeClearTimeMs || 3000);
  const maxClearMs = 45000;

  let hostilesNear = 0;
  try {
    const monsters =
      typeof POE2Cache.getHostileMonsters === 'function'
        ? POE2Cache.getHostileMonsters(clearR) || []
        : POE2Cache.getEntities({ type: 'Monster', aliveOnly: true, lightweight: true, maxDistance: clearR }) || [];
    for (let i = 0; i < monsters.length; i++) {
      if (isTempleBlockingHostile(monsters[i])) {
        hostilesNear++;
      }
    }
  } catch (_) {
    hostilesNear = 0;
  }

  if (hostilesNear > 0) {
    S.templeNoHostilesSince = 0;
  } else if (S.templeNoHostilesSince === 0) {
    S.templeNoHostilesSince = now;
  }

  const elapsed = now - S.templeClearStartTime;
  const calmElapsed = S.templeNoHostilesSince ? now - S.templeNoHostilesSince : 0;

  const alvaPending = !S._templeAccessInteracted && _templeAlvaTries < ALVA_MAX_INTERACT_TRIES;
  const alva =
    elapsed < maxClearMs && hostilesNear === 0 && alvaPending ? findAlvaAccessEntity(Math.max(clearR, 180), now) : null;

  if (alva) {
    const ad = Math.hypot(alva.gridX - player.gridX, alva.gridY - player.gridY);
    if (ad > ALVA_INTERACT_REACH) {
      if (now >= (S.dodgeMoveSuppressUntil || 0)) {
        walkTempleThrottled(alva.gridX, alva.gridY, 'Alva Access', now);
      }
      S.statusMessage = `Temple: approaching Alva access (${Math.round(ad)}u)`;
      return true;
    }

    MI.hold(MOV.temple);
    if (
      !hasCursorItem() &&
      !isTemplePlayerHardCC(player) &&
      now - (S._templeAccessInteractAt || 0) >= ALVA_INTERACT_COOLDOWN_MS
    ) {
      S._templeAccessInteractAt = now;
      _templeAlvaTries++;
      let interactOk;
      if (deps && typeof deps.interactWithEntity === 'function') {
        interactOk = Boolean(deps.interactWithEntity(alva));
      } else {
        const pkt = buildInteractPacket(alva.id, Math.round(alva.gridX), Math.round(alva.gridY));
        const liveApi = typeof POE2Cache.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() || poe2 : poe2;
        interactOk = pkt ? sendPacketSafe(liveApi, pkt) : false;
      }
      if (interactOk) {
        S._templeAccessInteracted = true;
        _alvaEntityCache = null;
        log(`[Temple] Interacted with AlvaIncursionAccessSummon id=${alva.id}`);
      } else {
        log(`[Temple] Alva interact failed (try ${_templeAlvaTries}/${ALVA_MAX_INTERACT_TRIES})`);
      }
    }
    S.statusMessage = `Temple: interacting with Alva (${_templeAlvaTries}/${ALVA_MAX_INTERACT_TRIES})`;
    return true;
  }

  const farFromTempleCenter =
    S.templeFound &&
    Number.isFinite(S.templeGridX) &&
    Number.isFinite(S.templeGridY) &&
    Math.hypot(S.templeGridX - player.gridX, S.templeGridY - player.gridY) > clearR * 0.65;
  if (
    elapsed >= maxClearMs ||
    (elapsed >= minClearMs && calmElapsed >= 1500 && !(alvaPending && farFromTempleCenter))
  ) {
    S.templeCleared = true;
    S.templeClearStartTime = 0;
    S.templeNoHostilesSince = 0;
    MI.release('temple');
    try {
      SessionLedger.recordMechanic('Vaal Temple', now);
    } catch (_) {}
    log(`[Temple] cleared after ${Math.round(elapsed / 1000)}s`);
    setState(STATE.FINDING_BOSS);
    return true;
  }

  if (now >= (S.dodgeMoveSuppressUntil || 0)) {
    if (S.templeFound && Number.isFinite(S.templeGridX) && Number.isFinite(S.templeGridY)) {
      const d = Math.hypot(S.templeGridX - player.gridX, S.templeGridY - player.gridY);
      if (d > clearR * 0.65) {
        walkTempleThrottled(S.templeGridX, S.templeGridY, 'Temple Clear', now);
      } else {
        MI.hold(MOV.temple);
      }
    } else {
      MI.hold(MOV.temple);
    }
  }

  S.statusMessage = `Clearing Temple (${hostilesNear} hostiles, ${(elapsed / 1000).toFixed(1)}s)`;
  return true;
}

export default {
  TEMPLE_GRID_SIZE,
  TEMPLE_START,
  TEMPLE_ATZIRI,
  TEMPLE_DIRS,
  TEMPLE_ROOM_DEFS,
  inTempleBounds,
  createEmptyTempleGrid,
  computeTemplePowerGrid,
  findPathToAtziri,
  canPlaceTempleRoom,
  rankTempleMoves,
  planBestTempleMove,
  isTempleBlockingHostile,
  handleClearingTemple,
};
