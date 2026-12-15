import {
  clearComponentLookupCache,
  beginComponentCacheFrame,
  isUserPtr,
  isInGameMemorySafe,
  readGameStateIndex,
  readDeployedEntities,
  createTerrainNibbleReader,
  readAreaInstancePtr,
} from './core/offsets.js';
import { onSessionReset, registerMemoryPressureClearer } from './core/unified_menu_host.js';
import { classifyBossBasicActionId } from './core/geometry_attack_math.js';
import { isHideoutArea } from './generated/world_areas_db.js';

const _RX_H0 = /WorldItem/i;
const _RX_H1 = /Sanctum_.*_Foyer/i;
const _RX_H2 = /fire|flame|ember|infernal|ignite|detonate|incinerat|meteor|magma|pyro/;
const _RX_H3 = /cold|ice|frost|freeze|glacial|hail|blizzard|permafrost|winter|comet/;
const _RX_H4 = /lightning|shock|spark|arc|storm|galvanic|tempest|ball lightning|voltaxic|plasma/;
const _RX_H5 = /chaos|essence drain|contagion|blight|hexblast|despair|poison|toxic|wither/;
const _RX_H6 = /slam|strike|bleed|sunder|earthquake|bone|shatter|arrow|shot|physical|impale|reap/;
const _RX_H7 = /skeleton|zombie|spectre|minion|golem|raging spirit|skeletal|raise|summon|reaver|arsonist/;
const _RX_H8 = /crit|assassinate|snipe|eye of winter/;

const NATIVE_ENTITY_CAP = 128;
const _frameResetHooks = [];
let _stableArea = null;
let _stableTerrain = null;
function keepIfShallowEqual(prev, next) {
  if (!prev || !next || typeof next !== 'object' || prev === next) return next;
  let n = 0;
  for (const k in next) {
    if (!Object.prototype.hasOwnProperty.call(next, k)) continue;
    if (next[k] !== prev[k]) return next;
    n++;
  }
  for (const k in prev) {
    if (Object.prototype.hasOwnProperty.call(prev, k)) n--;
  }
  return n === 0 ? prev : next;
}
export function addFrameResetHook(fn) {
  if (typeof fn === 'function' && !_frameResetHooks.includes(fn)) _frameResetHooks.push(fn);
}
const BASIC_ATTACK_TYPE_ID = 0xb188;
const MARKET_PRICES_PATHS = ['../../data/market_prices.json', 'market_prices.json'];
const MARKET_REFRESH_MS = 60000;
const SEKHEMA_HUB_ID_RX = /^(?:SanctumHub|G2_13(?:$|_))/i;
const SEKHEMA_AREA_ID_RX = /^Sanctum(?!Hub)/i;
const SEKHEMA_AREA_NAME_RX = /Trial of the Sekhemas|Test of (?:Strength|Will|Cunning|Time)/i;

const PASSIVE_BONE_WALL_RX =
  /WifeMonsterBoneWall|VampireQueenBoneWall|WifeMonster[/\\]BoneWall|EssenceModDaemons[/\\]EssenceModDefense1[/\\]EssenceBoneWall|EssenceBoneWall|SerpentClanMonster[/\\]SerpentClanCasterBossBoneWall|SerpentClanCasterBossBoneWall|SerpentClanMonster[/\\]BoneWall|TwilightOrder(?:Cleric)?BarrierSegment|VaalSavage[/\\]bonewall[/\\]SavageBoneWall|SavageBoneWall|BoneWallSegment/i;

const _EMPTY_MOD_STRINGS = Object.freeze([]);
const _EMPTY_STAT_NAMES = Object.freeze([]);

const ENCOUNTER_DAEMON_RX =
  /ReaperBoss[/\\]Objects[/\\]DarknessDaemon|DarknessDaemon|BitterGuyWifeChasingDaemon|DeliriumSkillDaemonMonster|InvisibleFire|MoveDaemon|GroundOnDeath.*DaemonParent|Archnemesis[/\\].*WalkerDaemon/i;

const FRIENDLY_MONSTER_NPC_RX = /Metadata[/\\]Monsters[/\\]NPC[/\\]/i;

const MAX_HAY_RX_CACHE = 4096;
const _friendlyNpcHayCache = new Map();
const _encounterDaemonHayCache = new Map();
const _boneWallHayCache = new Map();
function _hayRxTestCached(cache, rx, e) {
  const p = e.baseEntityPath || e.path || '';
  const n = e.name || '';
  let inner = cache.get(p);
  if (inner === undefined) {
    if (cache.size >= MAX_HAY_RX_CACHE) cache.clear();
    inner = new Map();
    cache.set(p, inner);
  }
  let hit = inner.get(n);
  if (hit === undefined) {
    const hay = `${p} ${n}`;
    hit = Boolean(hay.trim() && rx.test(hay));
    if (inner.size >= 2048) inner.clear();
    inner.set(n, hit);
  }
  return hit;
}

export function isFriendlyMonsterNpcEntity(e) {
  if (!e || typeof e !== 'object') return false;
  return _hayRxTestCached(_friendlyNpcHayCache, FRIENDLY_MONSTER_NPC_RX, e);
}

const _worldItemNameCache = new Map();
function _isWorldItemName(name) {
  if (!name) return false;
  const key = typeof name === 'string' ? name : String(name);
  let hit = _worldItemNameCache.get(key);
  if (hit === undefined) {
    if (_worldItemNameCache.size >= 4096) _worldItemNameCache.clear();
    hit = _RX_H0.test(key);
    _worldItemNameCache.set(key, hit);
  }
  return hit;
}

export function entityHasActor(e) {
  return Boolean(e && (e.hasActor === true || (e.hasActor === undefined && isUserPtr(e.actorComponentPtr))));
}

export function entityHasWorldItem(e) {
  if (!e || typeof e !== 'object') return false;
  if (e.hasWorldItem === true) return true;
  if (e.hasWorldItem === false) return false;
  return e.entityType === 'Item' || e.entityType === 'WorldItem' || _isWorldItemName(e.name);
}

function normalizeLiveEntity(e) {
  return e;
}

function normalizeLiveEntityList(list) {
  return Array.isArray(list) ? list : [];
}

function normalizeLiveAreaInfo(info) {
  if (!info || typeof info !== 'object') return info;
  if (info.isHideout === undefined) {
    try {
      info.isHideout = isHideoutArea({
        areaId: String(info.areaId || info.id || ''),
        areaName: String(info.areaName || info.name || ''),
      });
    } catch (_) {}
  }
  return info;
}

export function isEncounterDaemonEntity(e) {
  if (!e || typeof e !== 'object') return false;
  if (e.stats && (Number(e.stats[2068]) > 0 || Number(e.stats['2068']) > 0)) return true;
  return _hayRxTestCached(_encounterDaemonHayCache, ENCOUNTER_DAEMON_RX, e);
}

const EMERGE_CLIP_NAME_RX = /(?:^|[_a-z])Emerge(?:$|[_A-Z])|(?:^|_)emerge(?:$|_)/;

export function isMonsterEmergingEntity(e) {
  if (!e || typeof e !== 'object') return false;
  const sid = e.activeSkillId || e.currentActionTypeId || e.actionId || 0;
  if (sid > 0 && classifyBossBasicActionId(sid) === 'emerge') return true;
  const aname = String(e.currentActionName || e.animationName || '');
  return Boolean(aname && EMERGE_CLIP_NAME_RX.test(aname));
}

export function isPassiveBoneWallEntity(e) {
  if (!e || typeof e !== 'object') return false;
  return _hayRxTestCached(_boneWallHayCache, PASSIVE_BONE_WALL_RX, e);
}

function _hasListItems(arr) {
  return Array.isArray(arr) && arr.length > 0;
}

function _pushModList(out, arr) {
  if (!Array.isArray(arr)) return;
  for (let i = 0; i < arr.length; i++) {
    const m = arr[i];
    const s = typeof m === 'string' ? m : String(m?.name || m?.displayName || m?.id || '');
    if (s) out.push(s);
  }
}

export function extractEntityModStrings(entity) {
  if (!entity || typeof entity !== 'object') return _EMPTY_MOD_STRINGS;
  const mods = entity.mods;
  if (
    !_hasListItems(entity.rareMods) &&
    !_hasListItems(entity.affixes) &&
    !_hasListItems(mods) &&
    !(
      mods &&
      typeof mods === 'object' &&
      (_hasListItems(mods.explicitMods) || _hasListItems(mods.implicitMods) || _hasListItems(mods.enchantMods))
    )
  ) {
    return _EMPTY_MOD_STRINGS;
  }
  const out = [];
  _pushModList(out, entity.rareMods);
  if (Array.isArray(mods)) {
    _pushModList(out, mods);
  } else if (mods && typeof mods === 'object') {
    _pushModList(out, mods.explicitMods);
    _pushModList(out, mods.implicitMods);
    _pushModList(out, mods.enchantMods);
  }
  _pushModList(out, entity.affixes);
  return out.length > 0 ? out : _EMPTY_MOD_STRINGS;
}

export const MOVEMENT_LOCK_PRIORITY = Object.freeze({
  chicken: 200,
  auto_dodge: 100,
  dodge: 100,
  survival: 100,
  walk_egress: 100,
  combat: 75,
  boss: 75,
  rotation_builder: 75,
  entity_actions: 75,
  orb_walker: 65,
  party_follower: 55,
  portal_taker: 50,
  portal: 50,
  pickit: 50,
  opener: 50,
  loot: 50,
  interact: 50,
  quest_automator: 35,
  ritual: 35,
  expedition: 35,
  sekhema: 35,
  chaos_trial: 35,
  stash_sorter: 35,
  inventory_viewer: 35,
  navigator: 20,
  mapper: 20,
  explore: 20,
  nav: 20,
});

const DEFAULT_LOCK_PRIORITY = 25;

function resolveLockPriority(source, explicitPriority) {
  if (typeof explicitPriority === 'number' && Number.isFinite(explicitPriority)) {
    return explicitPriority;
  }
  const key = typeof source === 'string' ? source.trim().toLowerCase() : '';
  if (!key) return 0;
  if (Object.prototype.hasOwnProperty.call(MOVEMENT_LOCK_PRIORITY, key)) {
    return MOVEMENT_LOCK_PRIORITY[key];
  }
  if (key.includes('dodge') || key.includes('chicken') || key.includes('survival') || key.includes('egress')) {
    return 100;
  }
  if (key.includes('boss') || key.includes('combat') || key.includes('rotation')) {
    return 75;
  }
  if (key.includes('orb_walker') || key.includes('orbwalker')) {
    return 65;
  }
  if (key.includes('pickit') || key.includes('portal') || key.includes('opener') || key.includes('loot')) {
    return 50;
  }
  if (key.includes('nav') || key.includes('mapper') || key.includes('explore')) {
    return 20;
  }
  return DEFAULT_LOCK_PRIORITY;
}

let _singletonPoe2 = null;
let _activeCacheManager = null;

function resolveRawPoe2() {
  if (typeof globalThis !== 'undefined') {
    const g = globalThis;
    if (g.poe2) return g.poe2;
    if (!_singletonPoe2 && typeof g.POE2 === 'function') {
      try {
        _singletonPoe2 = new g.POE2();
      } catch (_) {
        _singletonPoe2 = null;
      }
    }
  }
  return _singletonPoe2;
}

export let poe2 = resolveRawPoe2();

export function getAreaDisplayName(areaInfo) {
  if (!areaInfo || typeof areaInfo !== 'object') return '';
  const candidates = [areaInfo.areaName, areaInfo.name, areaInfo.areaId, areaInfo.id];
  for (let i = 0; i < candidates.length; i++) {
    const val = candidates[i];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return '';
}

const G2W_CACHE = 250.0 / 23.0;
const LAZY_WALK_MAX_CELLS = 16777216;
const LAZY_WALK_MAX_DIM = 8192;
const LAZY_WALK_REPROBE_SQ = 130 * 130;
const LAZY_WALK_REFRESH_FRAMES = 60;

const _projVpScratch = { ox: 0, oy: 0, w: 0, h: 0 };
const _projBatchScratch = [0, 0, 0, 0, 0, 0];
const _projPtScratch = { x: 0, y: 0 };
const _projCandScratch = {
  r0x: 0,
  r0y: 0,
  r0z: 0,
  r0w: 0,
  r1x: 0,
  r1y: 0,
  r1z: 0,
  r1w: 0,
  r3x: 0,
  r3y: 0,
  r3z: 0,
  r3w: 0,
  zSign: 1,
  ox: 0,
  oy: 0,
  vpW: 0,
  vpH: 0,
  refScreen: null,
};
const _projHint = { raw: null, layoutIdx: -1, zSign: 1, useVpOrigin: false };

function resetProjectionHint() {
  _projHint.raw = null;
  _projHint.layoutIdx = -1;
  _projHint.zSign = 1;
  _projHint.useVpOrigin = false;
}

function readProjectionViewport() {
  if (typeof ImGui === 'undefined' || !ImGui) return null;
  try {
    if (typeof ImGui.getMainViewport === 'function') {
      const vp = ImGui.getMainViewport();
      const w = Number(vp?.size?.x);
      const h = Number(vp?.size?.y);
      if (Number.isFinite(w) && Number.isFinite(h) && w > 16 && h > 16) {
        _projVpScratch.ox = Number.isFinite(vp?.pos?.x) ? vp.pos.x : 0;
        _projVpScratch.oy = Number.isFinite(vp?.pos?.y) ? vp.pos.y : 0;
        _projVpScratch.w = w;
        _projVpScratch.h = h;
        return _projVpScratch;
      }
    }
    const ds = ImGui.io?.displaySize;
    const w = Number(ds?.x);
    const h = Number(ds?.y);
    if (Number.isFinite(w) && Number.isFinite(h) && w > 16 && h > 16) {
      _projVpScratch.ox = 0;
      _projVpScratch.oy = 0;
      _projVpScratch.w = w;
      _projVpScratch.h = h;
      return _projVpScratch;
    }
  } catch (_) {}
  return null;
}

function projectWithCandidate(c, wx, wy, wz, out = _projPtScratch) {
  const z = wz * c.zSign;
  const cw = wx * c.r3x + wy * c.r3y + z * c.r3z + c.r3w;
  if (!Number.isFinite(cw) || cw <= 1e-4) return null;
  const cx = wx * c.r0x + wy * c.r0y + z * c.r0z + c.r0w;
  const cy = wx * c.r1x + wy * c.r1y + z * c.r1z + c.r1w;
  const invW = 0.5 / cw;
  const sx = c.ox + (0.5 + cx * invW) * c.vpW;
  const sy = c.oy + (0.5 - cy * invW) * c.vpH;
  if (!Number.isFinite(sx) || !Number.isFinite(sy)) return null;
  out.x = sx;
  out.y = sy;
  return out;
}

function fillProjectionCandidate(out, m, layoutIdx, zSign, ox, oy, vpW, vpH, refScreen) {
  if (layoutIdx === 0) {
    out.r0x = m[0];
    out.r0y = m[4];
    out.r0z = m[8];
    out.r0w = m[12];
    out.r1x = m[1];
    out.r1y = m[5];
    out.r1z = m[9];
    out.r1w = m[13];
    out.r3x = m[3];
    out.r3y = m[7];
    out.r3z = m[11];
    out.r3w = m[15];
  } else {
    out.r0x = m[0];
    out.r0y = m[1];
    out.r0z = m[2];
    out.r0w = m[3];
    out.r1x = m[4];
    out.r1y = m[5];
    out.r1z = m[6];
    out.r1w = m[7];
    out.r3x = m[12];
    out.r3y = m[13];
    out.r3z = m[14];
    out.r3w = m[15];
  }
  out.zSign = zSign;
  out.ox = ox;
  out.oy = oy;
  out.vpW = vpW;
  out.vpH = vpH;
  out.refScreen = refScreen;
  return out;
}

function matchesProjectionRefPair(cand, refWx, refWy, refWz, x1, y1, z1, p0, p1) {
  const q0 = projectWithCandidate(cand, refWx, refWy, refWz, _projPtScratch);
  if (!q0 || Math.abs(q0.x - p0.x) > 1.5 || Math.abs(q0.y - p0.y) > 1.5) return false;
  const q1 = projectWithCandidate(cand, x1, y1, z1, _projPtScratch);
  return Boolean(q1 && Math.abs(q1.x - p1.x) <= 1.5 && Math.abs(q1.y - p1.y) <= 1.5);
}

function buildVerifiedProjection(raw, matData, refWx, refWy, refWz) {
  if (!raw || !matData || !matData.isValid || !matData.matrix || matData.matrix.length < 16) return null;
  if (typeof raw.worldToScreen !== 'function') return null;
  const m = matData.matrix;
  let energy = 0;
  for (let i = 0; i < 16; i++) {
    const v = Number(m[i]);
    if (!Number.isFinite(v)) return null;
    energy += Math.abs(v);
  }
  if (energy < 1e-5) return null;

  const vp = readProjectionViewport();
  if (!vp) return null;

  const x1 = refWx + 250;
  const y1 = refWy + 125;
  const z1 = refWz + 20;
  let p0 = null;
  let p1 = null;
  try {
    if (typeof raw.worldToScreenBatch === 'function') {
      _projBatchScratch[0] = refWx;
      _projBatchScratch[1] = refWy;
      _projBatchScratch[2] = refWz;
      _projBatchScratch[3] = x1;
      _projBatchScratch[4] = y1;
      _projBatchScratch[5] = z1;
      const pair = raw.worldToScreenBatch(_projBatchScratch);
      if (Array.isArray(pair) && pair.length >= 2) {
        p0 = pair[0];
        p1 = pair[1];
      }
    } else {
      p0 = raw.worldToScreen(refWx, refWy, refWz);
      p1 = raw.worldToScreen(x1, y1, z1);
    }
  } catch (_) {
    return null;
  }
  if (
    !p0 ||
    !p1 ||
    p0.visible === false ||
    p1.visible === false ||
    !Number.isFinite(p0.x) ||
    !Number.isFinite(p0.y) ||
    !Number.isFinite(p1.x) ||
    !Number.isFinite(p1.y)
  ) {
    return null;
  }

  const hasVpOrigin = vp.ox !== 0 || vp.oy !== 0;

  if (_projHint.raw === raw && _projHint.layoutIdx >= 0) {
    const hOx = _projHint.useVpOrigin && hasVpOrigin ? vp.ox : 0;
    const hOy = _projHint.useVpOrigin && hasVpOrigin ? vp.oy : 0;
    fillProjectionCandidate(_projCandScratch, m, _projHint.layoutIdx, _projHint.zSign, hOx, hOy, vp.w, vp.h, p0);
    if (matchesProjectionRefPair(_projCandScratch, refWx, refWy, refWz, x1, y1, z1, p0, p1)) {
      return _projCandScratch;
    }
  }

  const originCount = hasVpOrigin ? 2 : 1;
  for (let li = 0; li < 2; li++) {
    for (let zi = 0; zi < 2; zi++) {
      const zSign = zi === 0 ? 1 : -1;
      for (let oi = 0; oi < originCount; oi++) {
        const useVpOrigin = oi === 1;
        const ox = useVpOrigin ? vp.ox : 0;
        const oy = useVpOrigin ? vp.oy : 0;
        fillProjectionCandidate(_projCandScratch, m, li, zSign, ox, oy, vp.w, vp.h, p0);
        if (matchesProjectionRefPair(_projCandScratch, refWx, refWy, refWz, x1, y1, z1, p0, p1)) {
          _projHint.raw = raw;
          _projHint.layoutIdx = li;
          _projHint.zSign = zSign;
          _projHint.useVpOrigin = useVpOrigin;
          return _projCandScratch;
        }
      }
    }
  }
  return null;
}

export function snapToWalkableTowardPlayer(arg0, arg1, arg2, arg3, arg4, arg5) {
  let api;
  let px;
  let py;
  let tx;
  let ty;
  let maxRadius;
  let explicitApi = false;

  if (arg0 && typeof arg0 === 'object') {
    explicitApi = true;
    api = typeof arg0.isWalkable === 'function' ? arg0 : resolveRawPoe2();
    px = Number(arg1);
    py = Number(arg2);
    tx = Number(arg3);
    ty = Number(arg4);
    maxRadius = Number(arg5);
  } else {
    api = resolveRawPoe2();
    px = Number(arg0);
    py = Number(arg1);
    tx = Number(arg2);
    ty = Number(arg3);
    maxRadius = Number(arg4);
  }

  if (!Number.isFinite(tx) || !Number.isFinite(ty)) return null;
  const rtx = Math.round(tx);
  const rty = Math.round(ty);
  const hasPlayer = Number.isFinite(px) && Number.isFinite(py);
  const maxR = Number.isFinite(maxRadius) && maxRadius >= 1 ? Math.min(24, Math.floor(maxRadius)) : 3;

  if (!api || typeof api.isWalkable !== 'function') {
    return { x: rtx, y: rty };
  }
  const useCache =
    (!explicitApi || api === resolveRawPoe2()) && typeof _activeCacheManager?.isWalkableCached === 'function';
  if (snapCheckWalk(useCache, api, rtx, rty)) {
    return { x: rtx, y: rty };
  }

  for (let r = 1; r <= maxR; r++) {
    let found = false;
    let bx = 0;
    let by = 0;
    let bestDistSq = Infinity;
    const edgeCount = 2 * (2 * r + 1) + 2 * (2 * r - 1);
    for (let k = 0; k < edgeCount; k++) {
      let dx;
      let dy;
      const top = 2 * (2 * r + 1);
      if (k < top) {
        dx = -r + (k >> 1);
        dy = k & 1 ? r : -r;
      } else {
        const j = k - top;
        dy = -r + 1 + (j >> 1);
        dx = j & 1 ? r : -r;
      }
      const nx = rtx + dx;
      const ny = rty + dy;
      if (!snapCheckWalk(useCache, api, nx, ny)) continue;
      const distSq = hasPlayer ? (nx - px) * (nx - px) + (ny - py) * (ny - py) : dx * dx + dy * dy;
      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        bx = nx;
        by = ny;
        found = true;
      }
    }
    if (found) return { x: bx, y: by };
  }
  return null;
}

function snapCheckWalk(useCache, api, gx, gy) {
  return useCache ? _activeCacheManager.isWalkableCached(gx, gy, api) : Boolean(api.isWalkable(gx, gy));
}

function isSekhemaArea(areaInfo) {
  if (!areaInfo) return false;
  if (areaInfo.isHideout === true) return false;
  const id = String(areaInfo.areaId || areaInfo.id || '');
  if (SEKHEMA_HUB_ID_RX.test(id)) return false;
  if (areaInfo.isTown === true && !_RX_H1.test(id)) return false;
  const nm = getAreaDisplayName(areaInfo);
  return SEKHEMA_AREA_ID_RX.test(id) || SEKHEMA_AREA_NAME_RX.test(nm);
}

const ENTITY_DISTANCE_RINGS = Object.freeze([120, 240, 400]);
export function entityDistanceRing(maxDistance) {
  const d = Number(maxDistance);
  if (!Number.isFinite(d) || d <= 0) return 0;
  for (let i = 0; i < ENTITY_DISTANCE_RINGS.length; i++) {
    if (d <= ENTITY_DISTANCE_RINGS[i]) return ENTITY_DISTANCE_RINGS[i];
  }
  return d;
}
const _SCRATCH_SEEN_DEFER = new Set();
const _SCRATCH_SEEN_MERGE = new Set();

const _EMPTY_ENTITY_OPTS = Object.freeze({});

function normalizeEntityOptions(options) {
  return normalizeEntityOptionsInto(options, {
    type: '',
    subtype: '',
    monstersOnly: false,
    aliveOnly: false,
    maxDistance: 0,
    lightweight: false,
    includeBuffs: true,
    includeSkills: false,
    includeTileEntities: false,
    nameContains: '',
    copy: false,
  });
}

function normalizeEntityOptionsInto(options, out) {
  if (typeof options === 'number') {
    out.type = '';
    out.subtype = '';
    out.monstersOnly = false;
    out.aliveOnly = false;
    out.maxDistance = Number.isFinite(options) && options > 0 ? options : 0;
    out.lightweight = false;
    out.includeBuffs = true;
    out.includeSkills = false;
    out.includeTileEntities = false;
    out.nameContains = '';
    out.copy = false;
    return out;
  }
  const o = options && typeof options === 'object' ? options : _EMPTY_ENTITY_OPTS;
  const dist = Number(o.maxDistance);
  const lightweight = Boolean(o.lightweight);
  const monstersOnly = Boolean(o.monstersOnly);
  out.type = o.type ? String(o.type) : '';
  out.subtype = o.subtype ? String(o.subtype) : '';
  out.monstersOnly = monstersOnly;
  out.aliveOnly = o.aliveOnly === undefined ? monstersOnly : Boolean(o.aliveOnly);
  out.maxDistance = Number.isFinite(dist) && dist > 0 ? dist : 0;
  out.lightweight = lightweight;
  out.includeBuffs = o.includeBuffs === undefined ? !lightweight : Boolean(o.includeBuffs);
  out.includeSkills = Boolean(o.includeSkills);
  out.includeTileEntities = Boolean(o.includeTileEntities);
  out.nameContains = o.nameContains ? String(o.nameContains) : '';
  out.copy = Boolean(o.copy);
  return out;
}

function probeWalkWith(nibbleReader, raw, wx, wy) {
  return nibbleReader ? nibbleReader.isPlayerWalkable(wx, wy) : Boolean(raw.isWalkable(wx, wy));
}

const _PRICE_CANDIDATES = [];
function pushPriceCandidate(val) {
  if (typeof val === 'string' && val.length > 0 && _PRICE_CANDIDATES.indexOf(val) === -1) _PRICE_CANDIDATES.push(val);
}

const _NORM_SCRATCH = normalizeEntityOptions(0);
const _RING_OPTS_SCRATCH = {
  type: '',
  subtype: '',
  monstersOnly: false,
  aliveOnly: false,
  maxDistance: 0,
  lightweight: false,
  includeBuffs: true,
  includeSkills: false,
  includeTileEntities: false,
  nameContains: '',
};

const SHARED_ENTITY_OPTS = Object.freeze({
  lightweight: true,
  includeBuffs: true,
  includeSkills: false,
});
const HOSTILE_MONSTER_BASE_OPTS = Object.freeze({
  monstersOnly: true,
  aliveOnly: true,
  maxDistance: 220,
  lightweight: true,
  includeBuffs: true,
});

const RENDERABLE_CHEST_RX =
  /chest|strongbox|coffer|crate|barrel|urn|vase|basket|stash|vault|boulder.*chest|sanctum.*chest|expedition.*chest/i;
const RENDERABLE_SHRINE_RX = /shrine/i;

function matchesEntityTypeFilter(e, wantedType) {
  if (!wantedType) return true;
  if (!e) return false;
  const eType = e.entityType ?? e.type;
  if (eType === wantedType) return true;
  if (wantedType === 'Item') {
    return (
      eType === 'WorldItem' || entityHasWorldItem(e) || _RX_H0.test(String(e.baseEntityPath || e.path || e.name || ''))
    );
  }
  if (wantedType === 'Chest') {
    if (e.chestIsOpened !== undefined || e.isChest === true) return true;
    if (eType === 'Renderable' || !eType) {
      return RENDERABLE_CHEST_RX.test(String(e.baseEntityPath || e.path || e.name || ''));
    }
    return false;
  }
  if (wantedType === 'Shrine') {
    if (e.hasShrine === true || e.isShrine === true) return true;
    if (eType === 'Renderable' || !eType) {
      return RENDERABLE_SHRINE_RX.test(String(e.baseEntityPath || e.path || e.name || ''));
    }
    return false;
  }
  return false;
}

function shouldDeferNativeTypeFilter(norm) {
  if (!norm || !norm.type) return false;
  if (norm.type === 'Item') return true;
  if (norm.includeTileEntities && (norm.type === 'Chest' || norm.type === 'Shrine')) return true;
  return false;
}

const _nativeQueryMemo = new Map();
const NATIVE_QUERY_MEMO_CAP = 64;

function buildNativeQueryOptions(norm, omitType = false) {
  const memoKey = (omitType ? 'T' : 'F') + optionsCacheKey(norm);
  const hit = _nativeQueryMemo.get(memoKey);
  if (hit) return hit;
  const q = buildNativeQueryOptionsUncached(norm, omitType);
  Object.freeze(q);
  if (_nativeQueryMemo.size >= NATIVE_QUERY_MEMO_CAP) _nativeQueryMemo.clear();
  _nativeQueryMemo.set(memoKey, q);
  return q;
}

function buildNativeQueryOptionsUncached(norm, omitType) {
  const q = {};
  if (norm.type && !omitType) q.type = norm.type;
  if (norm.subtype) q.subtype = norm.subtype;
  if (norm.monstersOnly) q.monstersOnly = true;
  if (norm.aliveOnly) q.aliveOnly = true;
  if (norm.maxDistance > 0) q.maxDistance = norm.maxDistance;
  if (norm.lightweight) q.lightweight = true;
  q.includeBuffs = norm.includeBuffs;
  if (norm.includeSkills) q.includeSkills = true;
  if (norm.includeTileEntities) q.includeTileEntities = true;
  if (norm.nameContains) q.nameContains = norm.nameContains;
  return q;
}

function optionsCacheKey(norm) {
  const flags =
    (norm.monstersOnly ? 1 : 0) |
    (norm.aliveOnly ? 2 : 0) |
    (norm.lightweight ? 4 : 0) |
    (norm.includeBuffs ? 8 : 0) |
    (norm.includeSkills ? 16 : 0) |
    (norm.includeTileEntities ? 32 : 0);
  return `${flags}\x1f${norm.maxDistance}\x1f${norm.type}\x1f${norm.subtype}\x1f${norm.nameContains}`;
}

function isEntityMonster(e) {
  if (!e) return false;
  const t = e.entityType ?? e.type;
  if (typeof t === 'string') return t === 'Monster' || t === 'monster';
  return Boolean(e.isMonster);
}

function isLiveHostileMonsterEntity(e) {
  if (!e) return false;
  if (e.isMonster === false || e.isLocalPlayer === true) return false;
  const t = e.entityType ?? e.type;
  if (t === 'MonsterFriendly' || e.entitySubtype === 'MonsterFriendly') return false;
  if (t && t !== 'Monster' && t !== 'monster') return false;
  if (e.isAlive === false || e.isDead === true) return false;
  if (Number(e.healthMax) > 0 && Number(e.healthCurrent ?? 1) <= 0) return false;
  if (e.isHostile === false || e.reaction === 1 || e.isFriendly === true || e.isAllied === true || e.isMine === true) {
    return false;
  }
  if (isPassiveBoneWallEntity(e) || isEncounterDaemonEntity(e) || isFriendlyMonsterNpcEntity(e)) return false;
  return true;
}

function getEntityDist(e, player) {
  if (typeof e.distToPlayer === 'number' && Number.isFinite(e.distToPlayer)) return e.distToPlayer;
  if (typeof e.distance === 'number' && Number.isFinite(e.distance)) return e.distance;
  if (
    player &&
    Number.isFinite(e.gridX) &&
    Number.isFinite(e.gridY) &&
    Number.isFinite(player.gridX) &&
    Number.isFinite(player.gridY)
  ) {
    return Math.hypot(e.gridX - player.gridX, e.gridY - player.gridY);
  }
  return undefined;
}

function canDeriveFrom(baseEntry, target) {
  const base = baseEntry.opts;
  if (!base || !Array.isArray(baseEntry.list)) return false;

  if (!target.lightweight && base.lightweight) return false;
  if (target.includeBuffs && !base.includeBuffs) return false;
  if (target.includeSkills && !base.includeSkills) return false;
  if (Boolean(base.includeTileEntities) !== Boolean(target.includeTileEntities)) return false;

  if (base.maxDistance > 0) {
    if (target.maxDistance === 0 || target.maxDistance > base.maxDistance) return false;
  }

  if (base.type && base.type !== target.type) return false;
  if (base.subtype && base.subtype !== target.subtype) return false;
  if (base.monstersOnly && !target.monstersOnly) return false;
  if (base.aliveOnly && !target.aliveOnly) return false;
  if (base.nameContains) {
    if (!target.nameContains) return false;
    if (!target.nameContains.toLowerCase().includes(base.nameContains.toLowerCase())) return false;
  }

  if (baseEntry.capped || baseEntry.list.length >= NATIVE_ENTITY_CAP) {
    if (base.type !== target.type) return false;
    if (base.subtype !== target.subtype) return false;
    if (base.monstersOnly !== target.monstersOnly) return false;
    if (base.aliveOnly !== target.aliveOnly) return false;
    if (base.nameContains !== target.nameContains) return false;
  }

  return true;
}

function filterDerivedEntities(list, target, base, player = null) {
  const needType = target.type && target.type !== base.type ? target.type : '';
  const needSubtype = target.subtype && target.subtype !== base.subtype ? target.subtype : '';
  const needMonsters = target.monstersOnly && !base.monstersOnly;
  const needAlive = target.aliveOnly && !base.aliveOnly;
  const needDist =
    target.maxDistance > 0 && (base.maxDistance === 0 || target.maxDistance < base.maxDistance)
      ? target.maxDistance
      : 0;
  const needName =
    target.nameContains && target.nameContains !== base.nameContains ? target.nameContains.toLowerCase() : '';

  if (!needType && !needSubtype && !needMonsters && !needAlive && needDist === 0 && !needName) {
    return list;
  }

  const out = [];
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (!e) continue;
    const eSub = e.entitySubtype ?? e.subtype;
    if (needType && !matchesEntityTypeFilter(e, needType)) continue;
    if (needSubtype && eSub !== needSubtype) continue;
    if (needMonsters && (!isEntityMonster(e) || (target.aliveOnly && !isLiveHostileMonsterEntity(e)))) {
      continue;
    }
    if (needAlive) {
      if (target.monstersOnly) {
        if (!isLiveHostileMonsterEntity(e)) continue;
      } else if (
        e.isAlive !== true ||
        e.isDead === true ||
        (Number(e.healthMax) > 0 && Number(e.healthCurrent ?? 1) <= 0)
      ) {
        continue;
      }
    }
    if (needDist > 0) {
      const dist = getEntityDist(e, player);
      if (dist === undefined || !Number.isFinite(dist) || dist > needDist) continue;
    }
    if (needName) {
      const n1 = String(e.name || '').toLowerCase();
      const n2 = String(e.renderName || '').toLowerCase();
      const n3 = String(e.baseEntityPath || e.path || '').toLowerCase();
      if (!n1.includes(needName) && !n2.includes(needName) && !n3.includes(needName)) continue;
    }
    out.push(e);
  }
  return out;
}

function buildStatMapFromPlayer(p) {
  const out = Object.create(null);
  if (!p) return out;
  const ingest = (src) => {
    if (!src) return;
    if (Array.isArray(src)) {
      for (let i = 0; i < src.length; i++) {
        const row = src[i];
        if (!row) continue;
        const k = Number(row.key ?? row.id ?? row.statId);
        const v = Number(row.value);
        if (Number.isFinite(k) && Number.isFinite(v)) {
          out[k] = (out[k] || 0) + v;
        }
      }
    } else if (typeof src === 'object') {
      const keys = Object.keys(src);
      for (let i = 0; i < keys.length; i++) {
        const rawK = keys[i];
        const numV = Number(src[rawK]);
        if (!Number.isFinite(numV)) continue;
        const numK = Number(rawK);
        const key = Number.isFinite(numK) ? numK : rawK;
        out[key] = (out[key] || 0) + numV;
      }
    }
  };
  ingest(p.statsFromItems);
  ingest(p.statsFromBuffs);
  if (p.stats) ingest(p.stats);
  return out;
}

function classifySkillsForProfile(skills) {
  const damageTypes = [];
  let isMinion = false;
  let isCrit = false;
  const addDmg = (t) => {
    if (!damageTypes.includes(t)) damageTypes.push(t);
  };
  for (let i = 0; i < skills.length; i++) {
    const s = skills[i];
    const nm = String(s?.skillName || s?.resolvedName || s?.name || '').toLowerCase();
    if (!nm) continue;
    if (_RX_H2.test(nm)) addDmg('fire');
    if (_RX_H3.test(nm)) addDmg('cold');
    if (_RX_H4.test(nm)) addDmg('lightning');
    if (_RX_H5.test(nm)) addDmg('chaos');
    if (_RX_H6.test(nm)) addDmg('physical');
    if (_RX_H7.test(nm)) {
      isMinion = true;
    }
    if (_RX_H8.test(nm)) {
      isCrit = true;
    }
  }
  return { damageTypes, isMinion, isCrit };
}

function resolvePlayerChaosRes(p, statMap, resolveStatIdFn = null) {
  const explicitChaos = p?.chaosRes !== undefined && p?.chaosRes !== null ? p.chaosRes : p?.chaosResistance;
  if (typeof explicitChaos === 'number' && Number.isFinite(explicitChaos)) return explicitChaos;
  const cappedId = typeof resolveStatIdFn === 'function' ? resolveStatIdFn('chaos_damage_resistance_%', 302) : 302;
  const uncappedId =
    typeof resolveStatIdFn === 'function' ? resolveStatIdFn('uncapped_chaos_damage_resistance_%', 2018) : 2018;
  if (statMap && statMap[cappedId] !== undefined) return Number(statMap[cappedId]);
  if (statMap && statMap[uncappedId] !== undefined) return Number(statMap[uncappedId]);
  if (cappedId !== 302 && statMap && statMap[302] !== undefined) return Number(statMap[302]);
  if (uncappedId !== 2018 && statMap && statMap[2018] !== undefined) return Number(statMap[2018]);
  return NaN;
}

const STAT_ID_CACHE_CAP = 256;

class CacheManager {
  constructor() {
    _activeCacheManager = this;
    this.frameNumber = 0;

    this.cachedPlayer = null;
    this.cachedPlayerLoaded = false;
    this.cachedEntitiesMap = new Map();
    this.cachedHostileMonstersMap = new Map();
    this.cachedBuffs = null;
    this.cachedStats = null;
    this.cachedStatMap = null;
    this.cachedAreaInfo = null;
    this.cachedAreaInfoLoaded = false;
    this.cachedTerrain = null;
    this.cachedTerrainLoaded = false;
    this.cachedCrossbowAmmo = null;
    this.cachedCrossbowAmmoLoaded = false;
    this.cachedBuildProfile = null;
    this._buildProfileKey = '';
    this._buildProfileAt = 0;
    this._cachedW2SMatrix = null;
    this._cachedW2SMatrixLoaded = false;
    this._verifiedProj = null;
    this._verifiedProjChecked = false;
    this._lazyWalkCache = null;
    this._nibbleReader = null;
    this._nibbleReaderAreaKey = '';
    this._boundRawWalkTarget = null;
    this._boundRawWalkFn = null;
    this._cachedActorSkills = new Map();
    this._rareMonsterModsCache = new Map();
    this._rareModScanAt = 0;

    this.lastCommittedAreaKey = null;
    this._lastAreaMeta = null;
    this._terrainCheckFrame = 0;
    this._sessionBusCleared = false;
    this._preLogoutAreaKey = null;
    this.inLoadingTransition = false;
    this.areaChangeCount = 0;
    this._areaChangeListeners = new Set();

    this._movementLockUntil = 0;
    this._movementLockSource = '';
    this._movementLockPriority = 0;
    this._stashLockUntil = 0;
    this._stashLockSource = '';
    this.flasksDepleted = false;
    this.lastHealingWellUsedAt = 0;
    this.lastHealingWellAreaId = '';
    this.autonomousDriverActiveAt = 0;
    this.pendingMapperEnable = false;
    this.emergencyExitUntil = 0;
    this._interactClaim = { source: '', targetId: 0, until: 0 };
    this.autoDodgeOwner = '';
    this.autoDodgeOwnerUntil = 0;
    this.stopAction = null;
    this.chaosTrialState = null;
    this.dodgeRollUntil = 0;
    this.channelHoldActive = false;
    this.channelHoldUntil = 0;
    this.channelThreatAt = 0;
    this.channelThreatD = Infinity;
    this.stormShelterZone = null;
    this.navPlan = null;
    this.rotationBan = null;
    this.lastRotationCastAt = 0;
    this.rttEmaMs = 0;
    this.sekhemaActive = false;
    this.commitClickSafe = false;
    this.lootHoldUntil = 0;
    this.pickitRouteReach = null;
    this.sharedFogWalkCache = null;
    this.failedDoors = new Map();

    this._marketPrices = { updatedAt: 0, league: '', chaosByName: {} };
    this._marketPricesLower = null;
    this._marketPricesLoadedAt = 0;

    this._statNamesArray = null;
    this._statIdByName = null;
    this._statNamesAttemptAt = 0;
  }

  getTgtIndexForArea(api = null) {
    const raw = resolveRawPoe2();
    const p = api || raw;
    if (!p || typeof p.getTgtLocations !== 'function') return null;
    if (this.inLoadingTransition || (p === raw && !isInGameMemorySafe(raw))) return null;
    const cacheable = p === raw && this.frameNumber > 0;
    const idx = this._tgtIndex;
    const now = Date.now();
    if (cacheable && idx && idx.areaChangeCount === this.areaChangeCount && now >= idx.at && now - idx.at < 1000) {
      return idx.value;
    }
    let tgt;
    try {
      tgt = p.getTgtLocations();
    } catch (_) {
      tgt = null;
    }
    let value = null;
    if (tgt && tgt.isValid && tgt.locations && typeof tgt.locations === 'object') {
      const keys = Object.keys(tgt.locations);
      const keysLower = new Array(keys.length);
      for (let i = 0; i < keys.length; i++) keysLower[i] = keys[i].toLowerCase();
      value = { tgt, keys, keysLower, areaChangeCount: this.areaChangeCount };
    }
    if (cacheable) this._tgtIndex = { areaChangeCount: this.areaChangeCount, at: now, value };
    return value;
  }

  getNativeScanStats() {
    return { thisFrame: this._nativeScansThisFrame || 0, lastFrame: this._nativeScansLastFrame || 0 };
  }

  beginFrame() {
    this._nativeScansLastFrame = this._nativeScansThisFrame || 0;
    this._nativeScansThisFrame = 0;
    poe2 = resolveRawPoe2();
    this.frameNumber++;
    beginComponentCacheFrame(this.frameNumber);
    for (let i = 0; i < _frameResetHooks.length; i++) {
      try {
        _frameResetHooks[i]();
      } catch (_) {}
    }
    this.cachedPlayer = null;
    this.cachedPlayerLoaded = false;
    this.cachedEntitiesMap.clear();
    this.cachedHostileMonstersMap.clear();
    this.cachedBuffs = null;
    this.cachedStats = null;
    this.cachedStatMap = null;
    this.cachedAreaInfo = null;
    this.cachedAreaInfoLoaded = false;
    this.cachedTerrain = null;
    this.cachedTerrainLoaded = false;
    this.cachedCrossbowAmmo = null;
    this.cachedCrossbowAmmoLoaded = false;
    this._cachedW2SMatrix = null;
    this._cachedW2SMatrixLoaded = false;
    this._verifiedProj = null;
    this._verifiedProjChecked = false;
    this._cachedActorSkills.clear();

    this._checkAreaChange();
  }

  resetAreaBusState() {
    this.stormShelterZone = null;
    this._movementLockUntil = 0;
    this._movementLockSource = '';
    this._movementLockPriority = 0;
    this._stashLockUntil = 0;
    this._stashLockSource = '';
    this.flasksDepleted = false;
    this.lastHealingWellUsedAt = 0;
    this.lastHealingWellAreaId = '';
    this.emergencyExitUntil = 0;
    this._interactClaim = { source: '', targetId: 0, until: 0 };
    this.autoDodgeOwner = '';
    this.autoDodgeOwnerUntil = 0;
    this.chaosTrialState = null;
    this.dodgeRollUntil = 0;
    this.channelHoldActive = false;
    this.channelHoldUntil = 0;
    this.channelThreatAt = 0;
    this.channelThreatD = Infinity;
    this.navPlan = null;
    this.rotationBan = null;
    this.lastRotationCastAt = 0;
    this.sekhemaActive = false;
    this.commitClickSafe = false;
    this.lootHoldUntil = 0;
    this.pickitRouteReach = null;
    this.sharedFogWalkCache = null;
    this.failedDoors.clear();
    this._lazyWalkCache = null;
    this._nibbleReader = null;
    this._nibbleReaderAreaKey = '';
    this._boundRawWalkTarget = null;
    this._boundRawWalkFn = null;
    this._cachedW2SMatrix = null;
    this._cachedW2SMatrixLoaded = false;
    this._verifiedProj = null;
    this._verifiedProjChecked = false;
    resetProjectionHint();
    this._cachedActorSkills.clear();
    this._rareMonsterModsCache.clear();
    this._rareModScanAt = 0;
    this._terrainCheckFrame = 0;
    this.cachedHostileMonstersMap.clear();
    clearComponentLookupCache();
  }

  resetSessionBusState() {
    this.resetAreaBusState();
    this.rttEmaMs = 0;
    this.autonomousDriverActiveAt = 0;
    this.pendingMapperEnable = false;
    if (this.lastCommittedAreaKey !== null) {
      this._preLogoutAreaKey = this.lastCommittedAreaKey;
    }
    this.lastCommittedAreaKey = null;
    this._lastAreaMeta = null;
    this.cachedBuildProfile = null;
    this._buildProfileKey = '';
    this._buildProfileAt = 0;
  }

  _isSteadySameArea(areaId, playerAddr, instanceId, isFallbackInstance) {
    const prevMeta = this._lastAreaMeta;
    return (
      this.lastCommittedAreaKey !== null &&
      !this.inLoadingTransition &&
      prevMeta !== null &&
      prevMeta.areaId === areaId &&
      prevMeta.playerAddr === playerAddr &&
      prevMeta.instanceId === instanceId &&
      prevMeta.isFallbackInstance === isFallbackInstance &&
      this._terrainCheckFrame > 0 &&
      this.frameNumber > this._terrainCheckFrame &&
      this.frameNumber - this._terrainCheckFrame < 30
    );
  }

  _matchesCommittedAreaMeta(areaId, width, height, playerAddr, instanceId, isFallbackInstance) {
    const prevMeta = this._lastAreaMeta;
    return (
      this.lastCommittedAreaKey !== null &&
      prevMeta !== null &&
      prevMeta.areaId === areaId &&
      prevMeta.width === width &&
      prevMeta.height === height &&
      prevMeta.playerAddr === playerAddr &&
      prevMeta.instanceId === instanceId &&
      prevMeta.isFallbackInstance === isFallbackInstance
    );
  }

  _checkAreaChange() {
    if (poe2 && typeof poe2.getGameStateIndex === 'function') {
      const gs = readGameStateIndex(poe2);
      if (gs === null) {
        this.inLoadingTransition = true;
        return;
      }
      if (gs !== 4) {
        if (!this._sessionBusCleared) {
          this.resetAreaBusState();
          this._sessionBusCleared = true;
        }
        this.inLoadingTransition = true;
        this._lastAreaInstPtr = 0;
        return;
      }
      this._sessionBusCleared = false;
    }

    let player;
    let terrain = null;
    let areaInfo;

    try {
      player = this.getLocalPlayer();
      areaInfo = this.getAreaInfo();
    } catch (_) {
      this.inLoadingTransition = true;
      return;
    }

    if (!player || (areaInfo && (areaInfo.isValid === false || areaInfo.isLoaded === false))) {
      this.inLoadingTransition = true;
      return;
    }

    const areaId = areaInfo?.areaId || getAreaDisplayName(areaInfo);
    if (areaInfo && !areaId && areaInfo.isValid !== true) {
      this.inLoadingTransition = true;
      return;
    }

    const nativeInst = areaInfo?.areaInstance || areaInfo?.areaHash || 0;
    const isFallbackInstance = !nativeInst;
    const playerAddr = Number(player.address) || 0;
    let instanceId = nativeInst || playerAddr || 0;
    if (!areaInfo?.areaInstance && instanceId) {
      let instPtr = readAreaInstancePtr(poe2);
      if (instPtr) this._lastAreaInstPtr = instPtr;
      else instPtr = this._lastAreaInstPtr || 0;
      if (instPtr) {
        if (this._instKeyBase !== instanceId || this._instKeyPtr !== instPtr) {
          this._instKeyBase = instanceId;
          this._instKeyPtr = instPtr;
          this._instKeyStr = `${instanceId}@${instPtr}`;
        }
        instanceId = this._instKeyStr;
      }
    }

    if (this._isSteadySameArea(areaId, playerAddr, instanceId, isFallbackInstance)) {
      return;
    }

    const hasTerrainApi = Boolean(poe2 && typeof poe2.getTerrainInfo === 'function');
    if (hasTerrainApi) {
      try {
        terrain = this.getTerrainInfo();
      } catch (_) {
        this.inLoadingTransition = true;
        return;
      }
      if (!terrain || !terrain.isValid) {
        this.inLoadingTransition = true;
        return;
      }
    }
    this._terrainCheckFrame = this.frameNumber;

    const width = Number(terrain?.width) || 0;
    const height = Number(terrain?.height) || 0;
    if (this._matchesCommittedAreaMeta(areaId, width, height, playerAddr, instanceId, isFallbackInstance)) {
      this.inLoadingTransition = false;
      this.sekhemaActive = isSekhemaArea(areaInfo);
      return;
    }
    const areaKey = `${areaId}:${width}x${height}:${String(instanceId)}`;
    const nextMeta = { areaId, width, height, playerAddr, instanceId, isFallbackInstance };
    const inSekhema = isSekhemaArea(areaInfo);

    if (this.lastCommittedAreaKey === null) {
      const preLogout = this._preLogoutAreaKey;
      this._preLogoutAreaKey = null;
      if (!preLogout || preLogout === areaKey) {
        this.lastCommittedAreaKey = areaKey;
        this._lastAreaMeta = nextMeta;
        this.inLoadingTransition = false;
        this.sekhemaActive = inSekhema;
        return;
      }
    }

    if (areaKey !== this.lastCommittedAreaKey) {
      const prev = this._lastAreaMeta;
      if (
        prev &&
        prev.areaId === areaId &&
        prev.width === width &&
        prev.height === height &&
        prev.playerAddr > 0 &&
        prev.playerAddr === playerAddr &&
        prev.isFallbackInstance !== isFallbackInstance
      ) {
        this.lastCommittedAreaKey = areaKey;
        this._lastAreaMeta = nextMeta;
        this.inLoadingTransition = false;
        this.sekhemaActive = inSekhema;
        return;
      }

      const prevKey = this.lastCommittedAreaKey;
      this.lastCommittedAreaKey = areaKey;
      this._lastAreaMeta = nextMeta;
      this.inLoadingTransition = false;
      this.areaChangeCount++;
      this.invalidateAll();
      beginComponentCacheFrame(this.frameNumber);

      this.cachedPlayer = player;
      this.cachedPlayerLoaded = true;
      this.cachedAreaInfo = areaInfo;
      this.cachedAreaInfoLoaded = true;
      this.cachedTerrain = terrain;
      this.cachedTerrainLoaded = true;

      this.stormShelterZone = null;
      this.flasksDepleted = false;
      this.emergencyExitUntil = 0;
      this._movementLockUntil = 0;
      this._movementLockSource = '';
      this._movementLockPriority = 0;
      this._stashLockUntil = 0;
      this._stashLockSource = '';
      this._interactClaim = { source: '', targetId: 0, until: 0 };
      this.autoDodgeOwner = '';
      this.autoDodgeOwnerUntil = 0;
      this.chaosTrialState = null;
      this.dodgeRollUntil = 0;
      this.channelHoldActive = false;
      this.channelHoldUntil = 0;
      this.channelThreatAt = 0;
      this.channelThreatD = Infinity;
      this.navPlan = null;
      this.sharedFogWalkCache = null;
      this._tgtIndex = null;
      this.failedDoors.clear();
      this._lazyWalkCache = null;
      this._nibbleReader = null;
      this._nibbleReaderAreaKey = '';
      this._rareMonsterModsCache.clear();
      this._rareModScanAt = 0;
      this.rotationBan = null;
      this.lastRotationCastAt = 0;
      this.lastHealingWellUsedAt = 0;
      this.lastHealingWellAreaId = '';
      this.sekhemaActive = inSekhema;
      this.commitClickSafe = false;
      this.lootHoldUntil = 0;
      this.pickitRouteReach = null;

      for (const cb of this._areaChangeListeners) {
        try {
          cb({
            areaChangeCount: this.areaChangeCount,
            prevAreaKey: prevKey,
            areaKey,
            areaId: String(areaInfo?.areaId || ''),
            areaInfo,
            terrain,
          });
        } catch (_) {}
      }
    } else {
      this.inLoadingTransition = false;
      this.sekhemaActive = inSekhema;
    }
  }

  onAreaChange(cb) {
    if (typeof cb !== 'function') return () => {};
    this._areaChangeListeners.add(cb);
    return () => {
      this._areaChangeListeners.delete(cb);
    };
  }

  getFrameNumber() {
    return this.frameNumber;
  }

  getFrame() {
    return this.frameNumber;
  }

  getAreaChangeCount() {
    return this.areaChangeCount;
  }

  getLocalPlayer() {
    const raw = resolveRawPoe2();
    if (raw && !isInGameMemorySafe(raw)) return null;
    if (this.frameNumber === 0) {
      try {
        return typeof raw?.getLocalPlayer === 'function' ? normalizeLiveEntity(raw.getLocalPlayer()) : null;
      } catch (_) {
        return null;
      }
    }
    if (!this.cachedPlayerLoaded) {
      this.cachedPlayerLoaded = true;
      try {
        this.cachedPlayer =
          typeof raw?.getLocalPlayer === 'function' ? normalizeLiveEntity(raw.getLocalPlayer()) : null;
      } catch (_) {
        this.cachedPlayer = null;
      }
    }
    return this.cachedPlayer;
  }

  getPlayer() {
    return this.getLocalPlayer();
  }

  getAreaInfo() {
    const raw = resolveRawPoe2();
    if (raw && !isInGameMemorySafe(raw)) return null;
    if (this.frameNumber === 0) {
      try {
        return typeof raw?.getAreaInfo === 'function' ? normalizeLiveAreaInfo(raw.getAreaInfo()) : null;
      } catch (_) {
        return null;
      }
    }
    if (!this.cachedAreaInfoLoaded) {
      this.cachedAreaInfoLoaded = true;
      try {
        const fresh = typeof raw?.getAreaInfo === 'function' ? normalizeLiveAreaInfo(raw.getAreaInfo()) : null;
        this.cachedAreaInfo = _stableArea = keepIfShallowEqual(_stableArea, fresh);
      } catch (_) {
        this.cachedAreaInfo = null;
      }
    }
    return this.cachedAreaInfo;
  }

  getArea() {
    return this.getAreaInfo();
  }

  getAreaDisplayName(areaInfo) {
    return getAreaDisplayName(areaInfo !== undefined ? areaInfo : this.getAreaInfo());
  }

  getTerrainInfo() {
    const raw = resolveRawPoe2();
    if (raw && !isInGameMemorySafe(raw)) return null;
    if (this.frameNumber === 0) {
      try {
        return typeof raw?.getTerrainInfo === 'function' ? raw.getTerrainInfo() : null;
      } catch (_) {
        return null;
      }
    }
    if (!this.cachedTerrainLoaded) {
      this.cachedTerrainLoaded = true;
      try {
        const fresh = typeof raw?.getTerrainInfo === 'function' ? raw.getTerrainInfo() : null;
        this.cachedTerrain = _stableTerrain = keepIfShallowEqual(_stableTerrain, fresh);
      } catch (_) {
        this.cachedTerrain = null;
      }
    }
    return this.cachedTerrain;
  }

  getWorldToScreenMatrix() {
    const raw = resolveRawPoe2();
    if (this.inLoadingTransition || (raw && !isInGameMemorySafe(raw))) return null;
    if (this.frameNumber === 0) {
      try {
        return typeof raw?.getWorldToScreenMatrix === 'function' ? raw.getWorldToScreenMatrix() : null;
      } catch (_) {
        return null;
      }
    }
    if (!this._cachedW2SMatrixLoaded) {
      this._cachedW2SMatrixLoaded = true;
      try {
        this._cachedW2SMatrix = typeof raw?.getWorldToScreenMatrix === 'function' ? raw.getWorldToScreenMatrix() : null;
      } catch (_) {
        this._cachedW2SMatrix = null;
      }
    }
    return this._cachedW2SMatrix;
  }

  getVerifiedProjectionMatrix(refWx = NaN, refWy = NaN, refWz = NaN) {
    const raw = resolveRawPoe2();
    if (this.inLoadingTransition || (raw && !isInGameMemorySafe(raw))) return null;
    if (this.frameNumber > 0 && this._verifiedProjChecked) {
      return this._verifiedProj;
    }
    let wx = Number(refWx);
    let wy = Number(refWy);
    let wz = Number(refWz);
    if (!Number.isFinite(wx) || !Number.isFinite(wy)) {
      const p = this.getLocalPlayer();
      if (!p) return null;
      if (Number.isFinite(p.worldX) && Number.isFinite(p.worldY)) {
        wx = p.worldX;
        wy = p.worldY;
      } else if (Number.isFinite(p.gridX) && Number.isFinite(p.gridY)) {
        wx = p.gridX * G2W_CACHE;
        wy = p.gridY * G2W_CACHE;
      } else {
        return null;
      }
      if (!Number.isFinite(wz)) {
        wz = Number.isFinite(p.worldZ) ? p.worldZ : Number.isFinite(p.terrainHeight) ? p.terrainHeight : 0;
      }
    } else if (!Number.isFinite(wz)) {
      wz = 0;
    }

    const matData = this.getWorldToScreenMatrix();
    const verified = buildVerifiedProjection(raw, matData, wx, wy, wz);
    if (this.frameNumber > 0) {
      this._verifiedProj = verified;
      this._verifiedProjChecked = true;
    }
    return verified;
  }

  projectWorldToScreen(wx, wy, wz = 0, out = null) {
    const p = this._verifiedProj || (this._verifiedProjChecked ? null : this.getVerifiedProjectionMatrix());
    if (!p) return null;
    const z = (Number.isFinite(wz) ? wz : 0) * p.zSign;
    const cw = wx * p.r3x + wy * p.r3y + z * p.r3z + p.r3w;
    if (!Number.isFinite(cw) || cw <= 1e-4) return null;
    const cx = wx * p.r0x + wy * p.r0y + z * p.r0z + p.r0w;
    const cy = wx * p.r1x + wy * p.r1y + z * p.r1z + p.r1w;
    const invW = 0.5 / cw;
    const sx = p.ox + (0.5 + cx * invW) * p.vpW;
    const sy = p.oy + (0.5 - cy * invW) * p.vpH;
    if (!Number.isFinite(sx) || !Number.isFinite(sy)) return null;
    const visible =
      sx >= p.ox - p.vpW * 0.5 && sx <= p.ox + p.vpW * 1.5 && sy >= p.oy - p.vpH * 0.5 && sy <= p.oy + p.vpH * 1.5;
    if (out) {
      out.x = sx;
      out.y = sy;
      out.visible = visible;
      return out;
    }
    return { x: sx, y: sy, visible };
  }

  unprojectScreenToWorldPlane(sx, sy, planeZ = 0, out = null) {
    if (!Number.isFinite(sx) || !Number.isFinite(sy)) return null;
    const p = this._verifiedProj || (this._verifiedProjChecked ? null : this.getVerifiedProjectionMatrix());
    if (!p) return null;
    const ndcX = ((sx - p.ox) / p.vpW) * 2 - 1;
    const ndcY = 1 - ((sy - p.oy) / p.vpH) * 2;
    const z = (Number.isFinite(planeZ) ? planeZ : 0) * p.zSign;

    const a00 = p.r0x - ndcX * p.r3x;
    const a01 = p.r0y - ndcX * p.r3y;
    const b0 = ndcX * (p.r3z * z + p.r3w) - (p.r0z * z + p.r0w);

    const a10 = p.r1x - ndcY * p.r3x;
    const a11 = p.r1y - ndcY * p.r3y;
    const b1 = ndcY * (p.r3z * z + p.r3w) - (p.r1z * z + p.r1w);

    const det = a00 * a11 - a01 * a10;
    if (!Number.isFinite(det) || Math.abs(det) < 1e-9) return null;

    const wx = (b0 * a11 - a01 * b1) / det;
    const wy = (a00 * b1 - b0 * a10) / det;
    if (!Number.isFinite(wx) || !Number.isFinite(wy)) return null;
    const cw = wx * p.r3x + wy * p.r3y + z * p.r3z + p.r3w;
    if (!Number.isFinite(cw) || cw <= 1e-4) return null;
    if (out) {
      out.x = wx;
      out.y = wy;
      return out;
    }
    return { x: wx, y: wy };
  }

  _getWalkabilityNibbleReader(raw) {
    const nibbleKey = `${this.areaChangeCount}:${raw === this._boundRawWalkTarget ? 1 : 0}`;
    if (this._nibbleReaderAreaKey !== nibbleKey || !this._nibbleReader) {
      this._nibbleReaderAreaKey = nibbleKey;
      this._nibbleReader = createTerrainNibbleReader(raw);
    }
    return this._nibbleReader;
  }

  _getOrCreateLazyWalkCache(tw, th, raw, nibbleReader) {
    let lc = this._lazyWalkCache;
    if (
      !lc ||
      lc.w !== tw ||
      lc.h !== th ||
      lc.areaChangeCount !== this.areaChangeCount ||
      lc.fnRef !== raw.isWalkable ||
      lc.nibbleRef !== nibbleReader
    ) {
      lc = {
        w: tw,
        h: th,
        areaChangeCount: this.areaChangeCount,
        fnRef: raw.isWalkable,
        nibbleRef: nibbleReader,
        chunks: new Map(),
        lastChunkKey: -1,
        lastChunk: null,
        epoch: 1,
        lastCheckedFrame: this.frameNumber,
        lastRefreshFrame: this.frameNumber,
      };
      this._lazyWalkCache = lc;
    }
    if (this.frameNumber !== lc.lastCheckedFrame) {
      lc.lastCheckedFrame = this.frameNumber;
      if (this.frameNumber - lc.lastRefreshFrame >= LAZY_WALK_REFRESH_FRAMES) {
        lc.epoch = (lc.epoch + 1) & 0xffff;
        if (lc.epoch === 0) {
          for (const ch of lc.chunks.values()) ch.epochs.fill(0);
          lc.epoch = 1;
        }
        lc.lastRefreshFrame = this.frameNumber;
      }
    }
    return lc;
  }

  _getLazyWalkChunk(lc, ix, iy) {
    const chunkKey = ((iy >>> 5) << 12) | (ix >>> 5);
    if (chunkKey === lc.lastChunkKey && lc.lastChunk) return lc.lastChunk;
    let ch = lc.chunks.get(chunkKey) || null;
    if (!ch) {
      if (lc.chunks.size >= 96) {
        const oldestKey = lc.chunks.keys().next().value;
        ch = lc.chunks.get(oldestKey) || null;
        lc.chunks.delete(oldestKey);
        if (ch) {
          ch.states.fill(0);
          ch.epochs.fill(0);
        }
      }
      if (!ch) {
        ch = { states: new Uint8Array(1024), epochs: new Uint16Array(1024) };
      }
      lc.chunks.set(chunkKey, ch);
    }
    lc.lastChunkKey = chunkKey;
    lc.lastChunk = ch;
    return ch;
  }

  isWalkableCached(gx, gy, apiOverride = null) {
    if (!Number.isFinite(gx) || !Number.isFinite(gy)) return false;
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    const raw = resolveRawPoe2();
    if (apiOverride && apiOverride !== raw) {
      if (typeof apiOverride.isWalkable !== 'function') return true;
      try {
        return Boolean(apiOverride.isWalkable(ix, iy));
      } catch (_) {
        return false;
      }
    }
    if (this.inLoadingTransition || (raw && !isInGameMemorySafe(raw))) return false;
    if (!raw || typeof raw.isWalkable !== 'function') return true;

    const p = this.getLocalPlayer();
    const pgx = Number.isFinite(p?.gridX) ? p.gridX : NaN;
    const pgy = Number.isFinite(p?.gridY) ? p.gridY : NaN;
    const nibbleReader = this._getWalkabilityNibbleReader(raw);

    const sharedFog = this.sharedFogWalkCache;
    if (
      sharedFog &&
      typeof sharedFog.isWalkable === 'function' &&
      (sharedFog._areaChangeCount === undefined || sharedFog._areaChangeCount === this.areaChangeCount)
    ) {
      try {
        if (this._boundRawWalkTarget !== raw || !this._boundRawWalkFn) {
          this._boundRawWalkTarget = raw;
          this._boundRawWalkFn = (wx, wy) =>
            this._nibbleReader ? this._nibbleReader.isPlayerWalkable(wx, wy) : Boolean(raw.isWalkable(wx, wy));
        }
        return Boolean(sharedFog.isWalkable(ix, iy, pgx, pgy, this._boundRawWalkFn));
      } catch (_) {}
    }

    if (this.frameNumber === 0) {
      try {
        return probeWalkWith(nibbleReader, raw, ix, iy);
      } catch (_) {
        return false;
      }
    }

    const terrain = this.getTerrainInfo();
    const tw = Math.floor(Number(terrain?.width) || 0);
    const th = Math.floor(Number(terrain?.height) || 0);
    if (
      !terrain ||
      !terrain.isValid ||
      tw <= 0 ||
      th <= 0 ||
      tw > LAZY_WALK_MAX_DIM ||
      th > LAZY_WALK_MAX_DIM ||
      tw * th > LAZY_WALK_MAX_CELLS
    ) {
      try {
        return probeWalkWith(nibbleReader, raw, ix, iy);
      } catch (_) {
        return false;
      }
    }

    if (ix < 0 || iy < 0 || ix >= tw || iy >= th) return false;

    const lc = this._getOrCreateLazyWalkCache(tw, th, raw, nibbleReader);
    const ch = this._getLazyWalkChunk(lc, ix, iy);
    const loc = ((iy & 31) << 5) | (ix & 31);
    const st = ch.states[loc];
    if (st === 1) return true;
    const hasPlayer = Number.isFinite(pgx) && Number.isFinite(pgy);
    const near = hasPlayer ? (ix - pgx) * (ix - pgx) + (iy - pgy) * (iy - pgy) <= LAZY_WALK_REPROBE_SQ : true;
    if (st === 2 && !near) return false;
    if (st === 3 && ch.epochs[loc] === lc.epoch) return false;

    let ok;
    try {
      ok = probeWalkWith(nibbleReader, raw, ix, iy);
    } catch (_) {
      ok = false;
    }
    if (ok) {
      ch.states[loc] = 1;
      return true;
    }
    ch.states[loc] = near ? 3 : 2;
    ch.epochs[loc] = lc.epoch;
    return false;
  }

  snapToWalkableTowardPlayer(px, py, tx, ty, maxRadius = 3) {
    if (!Number.isFinite(tx) || !Number.isFinite(ty)) return null;
    const raw = resolveRawPoe2();
    if (this.inLoadingTransition || (raw && !isInGameMemorySafe(raw))) {
      return { x: Math.round(tx), y: Math.round(ty), snapped: false, safe: false };
    }
    return snapToWalkableTowardPlayer(raw, px, py, tx, ty, maxRadius);
  }

  getEntities(options) {
    const rawPoe = resolveRawPoe2();
    if (this.inLoadingTransition || (rawPoe && !isInGameMemorySafe(rawPoe))) return [];
    const scratch = normalizeEntityOptionsInto(options, _NORM_SCRATCH);
    const shouldCache = this.frameNumber > 0;
    const key = shouldCache ? optionsCacheKey(scratch) : '';

    if (shouldCache) {
      const exact = this.cachedEntitiesMap.get(key);
      if (exact) {
        return scratch.copy ? exact.list.slice() : exact.list;
      }
    }
    const norm = normalizeEntityOptions(options);

    if (shouldCache) {
      const player = this.getLocalPlayer();
      for (const entry of this.cachedEntitiesMap.values()) {
        if (canDeriveFrom(entry, norm)) {
          const derived = filterDerivedEntities(entry.list, norm, entry.opts, player);
          const wasCapped = Boolean(entry.capped || entry.list.length >= NATIVE_ENTITY_CAP);
          this.cachedEntitiesMap.set(key, { opts: norm, list: derived, derived: true, capped: wasCapped });
          return norm.copy ? derived.slice() : derived;
        }
      }

      const ring = entityDistanceRing(norm.maxDistance);
      if (
        ring > 0 &&
        ring !== norm.maxDistance &&
        !shouldDeferNativeTypeFilter(norm) &&
        player &&
        Number.isFinite(player.gridX) &&
        Number.isFinite(player.gridY)
      ) {
        const ringOpts = _RING_OPTS_SCRATCH;
        ringOpts.type = norm.type;
        ringOpts.subtype = norm.subtype;
        ringOpts.monstersOnly = norm.monstersOnly;
        ringOpts.aliveOnly = norm.aliveOnly;
        ringOpts.maxDistance = ring;
        ringOpts.lightweight = norm.lightweight;
        ringOpts.includeBuffs = norm.includeBuffs;
        ringOpts.includeSkills = norm.includeSkills;
        ringOpts.includeTileEntities = norm.includeTileEntities;
        ringOpts.nameContains = norm.nameContains;
        const ringList = this.getEntities(ringOpts);
        const ringEntry = this.cachedEntitiesMap.get(
          optionsCacheKey(normalizeEntityOptionsInto(ringOpts, _NORM_SCRATCH))
        );
        if (ringEntry) {
          const derived = [];
          for (let i = 0; i < ringList.length; i++) {
            const e = ringList[i];
            if (!e) continue;
            const dist = getEntityDist(e, player);
            if (dist !== undefined && Number.isFinite(dist) && dist > norm.maxDistance) continue;
            derived.push(e);
          }
          this.cachedEntitiesMap.set(key, { opts: norm, list: derived, derived: true, capped: ringEntry.capped });
          return norm.copy ? derived.slice() : derived;
        }
      }
    }

    let entities = [];
    let rawWasCapped = false;
    try {
      if (typeof rawPoe?.getEntities === 'function') {
        const deferType = shouldDeferNativeTypeFilter(norm) && !this._hostCapsEntitiesAt128;
        const queryOpts = buildNativeQueryOptions(norm, deferType);
        this._nativeScansThisFrame = (this._nativeScansThisFrame || 0) + 1;
        const raw = rawPoe.getEntities(queryOpts);
        const rawList = Array.isArray(raw) ? normalizeLiveEntityList(raw) : [];
        rawWasCapped = rawList.length >= NATIVE_ENTITY_CAP;
        if (rawWasCapped) this._hostCapsEntitiesAt128 = true;
        if (deferType) {
          const filtered = [];
          const seen = _SCRATCH_SEEN_DEFER;
          seen.clear();
          for (let i = 0; i < rawList.length; i++) {
            const e = rawList[i];
            if (!matchesEntityTypeFilter(e, norm.type)) continue;
            const uid = e.address || e.id;
            if (uid !== undefined && uid !== null) seen.add(uid);
            filtered.push(e);
          }
          if (rawWasCapped) {
            this._nativeScansThisFrame++;
            const typedRaw = rawPoe.getEntities(buildNativeQueryOptions(norm, false));
            const typedList = Array.isArray(typedRaw) ? normalizeLiveEntityList(typedRaw) : [];
            for (let i = 0; i < typedList.length; i++) {
              const e = typedList[i];
              if (!matchesEntityTypeFilter(e, norm.type)) continue;
              const uid = e.address || e.id;
              if (uid !== undefined && uid !== null && seen.has(uid)) continue;
              if (uid !== undefined && uid !== null) seen.add(uid);
              filtered.push(e);
            }
          }
          seen.clear();
          entities = filtered;
        } else if (shouldDeferNativeTypeFilter(norm) && this._hostCapsEntitiesAt128) {
          entities = this._mergeTypedWithCachedUntyped(rawList, norm);
        } else {
          entities = rawList;
        }
      }
    } catch (_) {
      entities = [];
    }

    if (shouldCache) {
      this.cachedEntitiesMap.set(key, {
        opts: norm,
        list: entities,
        derived: false,
        capped: rawWasCapped || entities.length >= NATIVE_ENTITY_CAP,
      });
    }
    return norm.copy ? entities.slice() : entities;
  }

  _mergeTypedWithCachedUntyped(typedList, norm) {
    let out = typedList;
    let seen = null;
    for (const entry of this.cachedEntitiesMap.values()) {
      const base = entry && entry.opts;
      if (!base || !Array.isArray(entry.list) || entry.list.length === 0) continue;
      if (base.type || base.subtype || base.monstersOnly || base.aliveOnly || base.nameContains) continue;
      if (!norm.lightweight && base.lightweight) continue;
      if (norm.includeBuffs && !base.includeBuffs) continue;
      if (norm.includeSkills && !base.includeSkills) continue;
      if (Boolean(base.includeTileEntities) !== Boolean(norm.includeTileEntities)) continue;
      if (base.maxDistance > 0 && (norm.maxDistance === 0 || norm.maxDistance > base.maxDistance)) continue;
      const extra = filterDerivedEntities(entry.list, norm, base, this.getLocalPlayer());
      for (let i = 0; i < extra.length; i++) {
        const e = extra[i];
        if (!e) continue;
        if (!seen) {
          seen = _SCRATCH_SEEN_MERGE;
          seen.clear();
          for (let j = 0; j < out.length; j++) {
            const u = out[j] && (out[j].address || out[j].id);
            if (u !== undefined && u !== null) seen.add(u);
          }
        }
        const uid = e.address || e.id;
        if (uid !== undefined && uid !== null) {
          if (seen.has(uid)) continue;
          seen.add(uid);
        }
        if (out === typedList) out = typedList.slice();
        out.push(e);
      }
    }
    if (seen) seen.clear();
    return out;
  }

  getSharedEntities() {
    return this.getEntities(SHARED_ENTITY_OPTS);
  }

  peekFrameEntities(options) {
    if (this.frameNumber <= 0 || this.inLoadingTransition) return null;
    const hit = this.cachedEntitiesMap.get(optionsCacheKey(normalizeEntityOptionsInto(options, _NORM_SCRATCH)));
    return hit ? hit.list : null;
  }

  getNearbyEntities(maxDistance = 300) {
    return this.getEntities({
      maxDistance,
      lightweight: true,
    });
  }

  getHostileMonsters(maxDistance = 150) {
    const dist =
      typeof maxDistance === 'object' && maxDistance !== null
        ? Number(maxDistance.maxDistance) || 150
        : Number(maxDistance) || 150;
    const shouldCache = this.frameNumber > 0;
    const cacheKey = shouldCache ? Math.round(dist) : 0;
    if (shouldCache) {
      const hit = this.cachedHostileMonstersMap.get(cacheKey);
      if (hit) return hit;
    }
    const fetchDist = Math.max(220, dist);
    const entities = this.getEntities(
      fetchDist === 220
        ? HOSTILE_MONSTER_BASE_OPTS
        : {
            monstersOnly: true,
            aliveOnly: true,
            maxDistance: fetchDist,
            lightweight: true,
            includeBuffs: true,
          }
    );
    const player = dist > 0 && fetchDist > dist ? this.getLocalPlayer() : null;
    const out = [];
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      if (!isLiveHostileMonsterEntity(e)) continue;
      if (dist > 0 && fetchDist > dist) {
        const d = getEntityDist(e, player);
        if (d !== undefined && d > dist) continue;
      }
      out.push(e);
    }
    if (shouldCache) {
      this.cachedHostileMonstersMap.set(cacheKey, out);
    }
    return out;
  }

  getMonsters(optionsOrDist = 150) {
    return this.getHostileMonsters(optionsOrDist);
  }

  _getBuffs() {
    if (this.frameNumber === 0) {
      try {
        const p = this.getLocalPlayer();
        return Array.isArray(p?.buffs) ? p.buffs : [];
      } catch (_) {
        return [];
      }
    }
    if (this.cachedBuffs === null) {
      try {
        const p = this.getLocalPlayer();
        this.cachedBuffs = Array.isArray(p?.buffs) ? p.buffs : [];
      } catch (_) {
        this.cachedBuffs = [];
      }
    }
    return this.cachedBuffs;
  }

  isHealthFlaskActive() {
    const buffs = this._getBuffs();
    for (let i = 0; i < buffs.length; i++) {
      const name = buffs[i]?.name;
      if (name === 'flask_effect_life' || name === 'flask_effect_life_not_removed_when_full') {
        return true;
      }
    }
    return false;
  }

  isManaFlaskActive() {
    const buffs = this._getBuffs();
    for (let i = 0; i < buffs.length; i++) {
      const name = buffs[i]?.name;
      if (name === 'flask_effect_mana' || name === 'flask_effect_mana_not_removed_when_full') {
        return true;
      }
    }
    return false;
  }

  hasBuff(buffName) {
    if (!buffName) return false;
    const buffs = this._getBuffs();
    for (let i = 0; i < buffs.length; i++) {
      if (buffs[i]?.name === buffName) return true;
    }
    return false;
  }

  getCrossbowAmmo() {
    const rawPoe = resolveRawPoe2();
    if (this.inLoadingTransition || (rawPoe && !isInGameMemorySafe(rawPoe))) return null;
    if (this.frameNumber > 0 && this.cachedCrossbowAmmoLoaded) {
      return this.cachedCrossbowAmmo;
    }
    try {
      const player = this.getLocalPlayer();
      if (!player || typeof rawPoe?.getCrossbowAmmo !== 'function') return null;
      const addr = player.address ? player.address : undefined;
      const state = addr !== undefined ? rawPoe.getCrossbowAmmo(addr) : rawPoe.getCrossbowAmmo();
      if (!state || state.isUsingCrossbow === false || !Array.isArray(state.ammo) || state.ammo.length === 0) {
        if (this.frameNumber > 0) {
          this.cachedCrossbowAmmo = null;
          this.cachedCrossbowAmmoLoaded = true;
        }
        return null;
      }
      let skills = Array.isArray(player.activeSkills) ? player.activeSkills : [];
      const actorPtr = Number(player.actorComponentPtr || 0);
      if (skills.length === 0 && isUserPtr(actorPtr)) {
        const fetched = this.getActorSkills(actorPtr);
        if (fetched.length > 0) skills = fetched;
      }
      const activeWs = ((Number(player.currentWeaponIndex) || 0) & 1) + 1;
      let sawExplicitWs = false;
      let matchesActiveWs = false;

      const nameOf = (s) => (s && (s.skillName || s.resolvedName || s.name)) || '?';
      const ptrOf = (s) => (s ? (s.skillPtr ?? s.ptr) : undefined);
      const loadedKey = Number(state.loadedKey) || 0;
      const isEntryLoaded = (entry) => Boolean(entry.loaded || (loadedKey > 0 && entry.key === loadedKey));
      const all = [];
      for (let i = 0; i < state.ammo.length; i++) {
        const a = state.ammo[i];
        if (!a) continue;
        if (typeof a.name === 'string') {
          if (typeof a.weaponSet === 'number' && (a.weaponSet === 1 || a.weaponSet === 2)) {
            sawExplicitWs = true;
            if (a.weaponSet === activeWs) matchesActiveWs = true;
          }
          all.push({
            key: a.key,
            name: a.name,
            ammoSkill: String(a.ammoSkill ?? ''),
            bolts: a.bolts,
            maxBolts: a.maxBolts,
            loaded: isEntryLoaded(a),
            weaponSet: a.weaponSet,
          });
          continue;
        }
        const fire = skills.find((s) => s && ptrOf(s) === a.fireSkill);
        const load = skills.find((s) => s && ptrOf(s) === a.ammoSkill);
        const ws =
          load && (load.weaponSet === 1 || load.weaponSet === 2)
            ? load.weaponSet
            : fire && (fire.weaponSet === 1 || fire.weaponSet === 2)
              ? fire.weaponSet
              : 0;
        if (ws === 1 || ws === 2) {
          sawExplicitWs = true;
          if (ws === activeWs) matchesActiveWs = true;
        }
        const fireNm = nameOf(fire);
        const loadNm = nameOf(load);
        const isBasic =
          (fire && (fire.typeId === BASIC_ATTACK_TYPE_ID || fireNm === 'MeleeCrossbow')) || loadNm === 'UnloadAmmo';
        all.push({
          key: a.key,
          name: isBasic ? 'Basic' : fireNm,
          ammoSkill: loadNm,
          bolts: a.bolts,
          maxBolts: a.maxBolts,
          loaded: isEntryLoaded(a),
          weaponSet: ws || undefined,
        });
      }

      if (sawExplicitWs && !matchesActiveWs) {
        if (this.frameNumber > 0) {
          this.cachedCrossbowAmmo = null;
          this.cachedCrossbowAmmoLoaded = true;
        }
        return null;
      }

      const activeAll = sawExplicitWs ? all.filter((a) => !a.weaponSet || a.weaponSet === activeWs) : all;
      const loaded =
        activeAll.find((a) => a.loaded && a.weaponSet === activeWs) ||
        activeAll.find((a) => a.loaded && !a.weaponSet) ||
        null;

      const result = { loaded, all: activeAll, loadedKey };
      if (this.frameNumber > 0) {
        this.cachedCrossbowAmmo = result;
        this.cachedCrossbowAmmoLoaded = true;
      }
      return result;
    } catch (_) {
      return null;
    }
  }

  isCrossbowAmmoLoaded(namePart) {
    const target = String(namePart || '')
      .trim()
      .toLowerCase();
    if (!target) return false;
    const ammo = this.getCrossbowAmmo();
    if (!ammo || !ammo.loaded) return false;
    const loadedName = String(ammo.loaded.name || '').toLowerCase();
    const loadedSkill = String(ammo.loaded.ammoSkill || '').toLowerCase();
    return loadedName.includes(target) || loadedSkill.includes(target);
  }

  getHealthPercent() {
    const p = this.getLocalPlayer();
    if (!p) return 100;
    const max = Number(p.healthMax ?? p.maxHp ?? 0);
    if (!Number.isFinite(max) || max <= 0) return 100;
    if (p.isDead === true || p.isAlive === false) return 0;
    const rawCur = Number(p.healthCurrent ?? p.hp ?? 0);
    const cur = Number.isFinite(rawCur) ? rawCur : 0;
    return Math.max(0, Math.min(100, (cur / max) * 100));
  }

  getManaPercent() {
    const p = this.getLocalPlayer();
    if (!p) return 100;
    const max = Number(p.manaMax ?? p.maxMana ?? 0);
    if (!Number.isFinite(max) || max <= 0) return 100;
    const rawCur = Number(p.manaCurrent ?? p.mana ?? 0);
    const cur = Number.isFinite(rawCur) ? rawCur : 0;
    return Math.max(0, Math.min(100, (cur / max) * 100));
  }

  getESPercent() {
    const p = this.getLocalPlayer();
    if (!p) return 100;
    const max = Number(p.esMax ?? p.maxEs ?? 0);
    if (!Number.isFinite(max) || max <= 0) return 0;
    const rawCur = Number(p.esCurrent ?? p.es ?? 0);
    const cur = Number.isFinite(rawCur) ? rawCur : 0;
    return Math.max(0, Math.min(100, (cur / max) * 100));
  }

  invalidateAll() {
    clearComponentLookupCache();
    this.inLoadingTransition = false;
    this._tgtIndex = null;
    this._hostCapsEntitiesAt128 = false;
    this.sharedFogWalkCache = null;
    this._lazyWalkCache = null;
    this._nibbleReader = null;
    this._nibbleReaderAreaKey = '';
    this._boundRawWalkTarget = null;
    this._boundRawWalkFn = null;
    this._cachedW2SMatrix = null;
    this._cachedW2SMatrixLoaded = false;
    this._verifiedProj = null;
    this._verifiedProjChecked = false;
    resetProjectionHint();
    this._cachedActorSkills.clear();
    this._rareMonsterModsCache.clear();
    this._rareModScanAt = 0;
    this.cachedPlayer = null;
    this.cachedPlayerLoaded = false;
    this.cachedEntitiesMap.clear();
    this.cachedHostileMonstersMap.clear();
    this.cachedBuffs = null;
    this.cachedStats = null;
    this.cachedStatMap = null;
    this.cachedAreaInfo = null;
    this.cachedAreaInfoLoaded = false;
    this.cachedTerrain = null;
    this.cachedTerrainLoaded = false;
    this.cachedCrossbowAmmo = null;
    this.cachedCrossbowAmmoLoaded = false;
    this.cachedBuildProfile = null;
    this._buildProfileKey = '';
    this._buildProfileAt = 0;
    this._terrainCheckFrame = 0;
  }

  getRawPOE2() {
    return resolveRawPoe2();
  }

  getActorSkills(actorPtr) {
    const ptr = Number(actorPtr) || 0;
    if (!isUserPtr(ptr)) return [];
    const raw = this.getRawPOE2();
    if (this.inLoadingTransition || !raw || !isInGameMemorySafe(raw) || typeof raw.getSkills !== 'function') {
      return [];
    }
    if (this.frameNumber > 0 && this._cachedActorSkills.has(ptr)) {
      return this._cachedActorSkills.get(ptr);
    }
    let list = [];
    try {
      const fetched = raw.getSkills(ptr);
      if (Array.isArray(fetched)) list = fetched;
    } catch (_) {
      list = [];
    }
    if (this.frameNumber > 0) {
      if (this._cachedActorSkills.size >= 16) this._cachedActorSkills.clear();
      this._cachedActorSkills.set(ptr, list);
    }
    return list;
  }

  getEntityModStrings(entity) {
    const inline = extractEntityModStrings(entity);
    if (inline.length > 0) return inline;
    const eid = entity?.id;
    if (eid && this._rareMonsterModsCache.has(eid)) {
      return this._rareMonsterModsCache.get(eid);
    }
    return _EMPTY_MOD_STRINGS;
  }

  refreshRareMonsterModsCache(entities, maxDist = 220) {
    const nowMs = Date.now();
    if (nowMs >= this._rareModScanAt && nowMs - this._rareModScanAt < 500) return false;
    if (!Array.isArray(entities) || entities.length === 0) return false;
    this._rareModScanAt = nowMs;

    let needsScan = false;
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      if (!e || e.entityType !== 'Monster' || (Number(e.rarity) || 0) < 2) continue;
      if (!isLiveHostileMonsterEntity(e) || e.isHiddenMonster === true) continue;
      const inline = extractEntityModStrings(e);
      if (inline.length === 0 && e.id && !this._rareMonsterModsCache.has(e.id)) {
        needsScan = true;
        break;
      }
    }
    if (!needsScan) return false;

    const fullMonsters =
      this.getEntities({
        monstersOnly: true,
        aliveOnly: true,
        maxDistance: Math.max(80, Math.min(240, Number(maxDist) || 220)),
        lightweight: false,
        includeBuffs: false,
        includeSkills: false,
      }) || [];
    if (this._rareMonsterModsCache.size > 256) this._rareMonsterModsCache.clear();
    for (let i = 0; i < fullMonsters.length; i++) {
      const m = fullMonsters[i];
      if (!m || !m.id || (Number(m.rarity) || 0) < 2) continue;
      const mods = extractEntityModStrings(m);
      this._rareMonsterModsCache.set(m.id, mods.length > 0 ? mods : _EMPTY_MOD_STRINGS);
    }
    return true;
  }

  getRareMonsterModsCacheSize() {
    return this._rareMonsterModsCache.size;
  }

  getStats() {
    if (this.frameNumber === 0) {
      try {
        const p = this.getLocalPlayer();
        if (!p) return [];
        const fromItems = Array.isArray(p.statsFromItems) ? p.statsFromItems : [];
        const fromBuffs = Array.isArray(p.statsFromBuffs) ? p.statsFromBuffs : [];
        return fromItems.concat(fromBuffs);
      } catch (_) {
        return [];
      }
    }
    if (this.cachedStats === null) {
      try {
        const p = this.getLocalPlayer();
        if (p) {
          const fromItems = Array.isArray(p.statsFromItems) ? p.statsFromItems : [];
          const fromBuffs = Array.isArray(p.statsFromBuffs) ? p.statsFromBuffs : [];
          this.cachedStats = fromItems.concat(fromBuffs);
        } else {
          this.cachedStats = [];
        }
      } catch (_) {
        this.cachedStats = [];
      }
    }
    return this.cachedStats;
  }

  getStatNames() {
    if (this._statNamesArray) return this._statNamesArray;
    const now = Date.now();
    if (this._statNamesAttemptAt > 0 && now - this._statNamesAttemptAt < 1000) {
      return _EMPTY_STAT_NAMES;
    }
    this._statNamesAttemptAt = now;
    try {
      const rawPoe = resolveRawPoe2();
      if (!rawPoe || typeof rawPoe.getStatNames !== 'function') return _EMPTY_STAT_NAMES;
      const native = rawPoe.getStatNames();
      if (Array.isArray(native) && native.length > 0) {
        let hasName = false;
        for (let i = 0; i < native.length; i++) {
          const idStr = native[i];
          if (typeof idStr === 'string' && idStr.length > 0) {
            hasName = true;
            break;
          }
        }
        if (hasName) {
          this._statNamesArray = native;
          this._statIdByName = new Map();
          return this._statNamesArray;
        }
      } else if (native && typeof native === 'object') {
        const keys = Object.keys(native);
        if (keys.length > 0) {
          const arr = [];
          let hasName = false;
          for (let i = 0; i < keys.length; i++) {
            const idx = Number(keys[i]);
            const idStr = native[keys[i]];
            if (Number.isInteger(idx) && idx >= 0 && typeof idStr === 'string' && idStr.length > 0) {
              arr[idx] = idStr;
              hasName = true;
            }
          }
          if (hasName) {
            this._statNamesArray = arr;
            this._statIdByName = new Map();
            return this._statNamesArray;
          }
        }
      }
    } catch (_) {}
    return _EMPTY_STAT_NAMES;
  }

  getStatName(statId) {
    const idx = Number(statId);
    if (!Number.isInteger(idx) || idx < 0) return '';
    const table = this.getStatNames();
    const nm = table[idx];
    return typeof nm === 'string' ? nm : '';
  }

  resolveStatId(statName, fallbackId = -1) {
    if (typeof statName !== 'string' || !statName) return fallbackId;
    if (!this._statIdByName) this.getStatNames();
    const cache = this._statIdByName;
    const table = this._statNamesArray;
    if (cache && table) {
      let liveId = cache.get(statName);
      if (liveId === undefined) {
        liveId = table.indexOf(statName);
        if (cache.size >= STAT_ID_CACHE_CAP) cache.clear();
        cache.set(statName, liveId);
      }
      if (liveId >= 0) return liveId;
    }
    return fallbackId;
  }

  resetStatNamesCache() {
    this._statNamesArray = null;
    this._statIdByName = null;
    this._statNamesAttemptAt = 0;
  }

  readStatValue(statName, fallbackId = -1, statSource = null) {
    const src = statSource !== null && statSource !== undefined ? statSource : this.getStatMap();
    if (!src) return 0;
    const liveId = this.resolveStatId(statName, fallbackId);
    const pick = (id) => {
      if (!Number.isInteger(id) || id < 0) return undefined;
      if (src instanceof Map) {
        const v = src.get(id);
        return Number.isFinite(v) ? Number(v) : undefined;
      }
      if (Array.isArray(src)) {
        for (let i = 0; i < src.length; i++) {
          const e = src[i];
          if (e && (e.key === id || e.id === id) && Number.isFinite(Number(e.value))) {
            return Number(e.value);
          }
        }
        return undefined;
      }
      if (typeof src === 'object') {
        const raw = src[id];
        if (raw !== undefined && raw !== null && Number.isFinite(Number(raw))) {
          return Number(raw);
        }
      }
      return undefined;
    };
    const vLive = pick(liveId);
    if (vLive !== undefined) return vLive;
    if (liveId !== fallbackId) {
      const vFallback = pick(fallbackId);
      if (vFallback !== undefined) return vFallback;
    }
    return 0;
  }

  getStatMap() {
    if (this.frameNumber === 0) {
      return buildStatMapFromPlayer(this.getLocalPlayer());
    }
    if (this.cachedStatMap !== null) return this.cachedStatMap;
    this.cachedStatMap = buildStatMapFromPlayer(this.getLocalPlayer());
    return this.cachedStatMap;
  }

  getBuildHazardProfile(playerOverride = null) {
    const p = playerOverride || this.getLocalPlayer();
    const maxHp = Number(p?.healthMax ?? p?.maxHp ?? 0);
    const maxEs = Number(p?.esMax ?? p?.maxEs ?? 0);
    const maxMana = Number(p?.manaMax ?? p?.maxMana ?? 0);
    const curHp = Number(p?.healthCurrent ?? p?.hp ?? maxHp);

    const isCI = maxHp === 1 && maxEs > 0;
    const isES = isCI || (maxEs > 0 && maxEs >= maxHp * 0.45);
    const isLowLife = !isCI && maxHp > 1 && curHp > 0 && curHp / maxHp <= 0.35;
    const isLife = !isCI && maxHp > 1;

    const nowMs = Date.now();
    const profileKey = `${Number(p?.address) || 0}|${maxHp}|${maxEs}|${maxMana}|${isLowLife ? 1 : 0}|${this.areaChangeCount}`;
    if (
      !playerOverride &&
      this.frameNumber > 0 &&
      this.cachedBuildProfile &&
      this._buildProfileKey === profileKey &&
      nowMs - this._buildProfileAt < 500
    ) {
      return this.cachedBuildProfile;
    }

    const rawPoe = resolveRawPoe2();
    const canReadLiveMem = !this.inLoadingTransition && (!rawPoe || isInGameMemorySafe(rawPoe));
    const actorPtr = Number(p?.actorComponentPtr || 0);
    let skills = Array.isArray(p?.activeSkills) ? p.activeSkills : [];
    if (canReadLiveMem && skills.length === 0 && isUserPtr(actorPtr)) {
      const fetched = this.getActorSkills(actorPtr);
      if (fetched.length > 0) skills = fetched;
    }

    const { damageTypes, isCrit, isMinion: skillMinion } = classifySkillsForProfile(skills);
    let isMinion = skillMinion;
    if (canReadLiveMem && !isMinion && isUserPtr(actorPtr)) {
      try {
        const deployed = readDeployedEntities(rawPoe, actorPtr);
        if (deployed.length >= 2) isMinion = true;
      } catch (_) {}
    }

    const statMap = playerOverride ? buildStatMapFromPlayer(p) : this.getStatMap();
    const chaosRes = resolvePlayerChaosRes(p, statMap, (nm, fb) => this.resolveStatId(nm, fb));
    const isLowChaosRes = !isCI && Number.isFinite(chaosRes) && chaosRes < 50;

    const profile = {
      ci: isCI,
      isCI,
      esRecovery: isES,
      isES,
      isLowLife,
      isLife,
      isLowChaosRes,
      isMinion,
      crit: isCrit,
      isCrit,
      manaReliant: maxMana >= 150,
      damageTypes,
    };

    if (!playerOverride && this.frameNumber > 0) {
      this.cachedBuildProfile = profile;
      this._buildProfileKey = profileKey;
      this._buildProfileAt = nowMs;
    }
    return profile;
  }

  getMarketPrices() {
    const now = Date.now();
    if (this._marketPricesLoadedAt > 0 && now - this._marketPricesLoadedAt < MARKET_REFRESH_MS) {
      return this._marketPrices;
    }
    this._marketPricesLoadedAt = now;

    if (typeof fs === 'undefined' || typeof fs.readFile !== 'function') {
      return this._marketPrices;
    }

    for (let i = 0; i < MARKET_PRICES_PATHS.length; i++) {
      const p = MARKET_PRICES_PATHS[i];
      try {
        const raw = fs.readFile(p);
        if (typeof raw === 'string' && raw.trim().length > 0) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') {
            const chaosByName = parsed.chaosByName && typeof parsed.chaosByName === 'object' ? parsed.chaosByName : {};
            this._marketPrices = {
              updatedAt: Number(parsed.updatedAt) || 0,
              league: String(parsed.league || ''),
              chaosByName,
              byCategory: parsed.byCategory || undefined,
            };
            this._marketPricesLower = null;
            return this._marketPrices;
          }
        }
      } catch (_) {}
    }

    return this._marketPrices;
  }

  getItemPriceChaos(item) {
    if (!item) return 0;
    const prices = this.getMarketPrices();
    const map = prices?.chaosByName;
    if (!map) return 0;

    const candidates = _PRICE_CANDIDATES;
    candidates.length = 0;
    if (typeof item === 'string') {
      pushPriceCandidate(item);
    } else {
      pushPriceCandidate(item.uniqueName);
      pushPriceCandidate(item.unique);
      pushPriceCandidate(item.worldItemUniqueName);
      pushPriceCandidate(item.worldItemName);
      pushPriceCandidate(item.worldItemDisplayName);
      pushPriceCandidate(item.worldItemBaseName);
      pushPriceCandidate(item.name);
      pushPriceCandidate(item.fullName);
      pushPriceCandidate(item.baseName);
      pushPriceCandidate(item.base);
      pushPriceCandidate(item.renderName);
    }

    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      if (Object.prototype.hasOwnProperty.call(map, c)) {
        const v = Number(map[c]);
        if (Number.isFinite(v) && v >= 0) return v;
      }
    }

    if (!this._marketPricesLower) {
      const lower = Object.create(null);
      const entries = Object.entries(map);
      for (let i = 0; i < entries.length; i++) {
        const num = Number(entries[i][1]);
        if (Number.isFinite(num) && num >= 0) {
          lower[entries[i][0].toLowerCase()] = num;
        }
      }
      this._marketPricesLower = lower;
    }

    for (let i = 0; i < candidates.length; i++) {
      const k = candidates[i].toLowerCase();
      if (k in this._marketPricesLower) {
        return this._marketPricesLower[k];
      }
    }
    return 0;
  }

  requestMovementLock(source, durationMs, priority) {
    const src = typeof source === 'string' ? source.trim() : '';
    const dur = Number(durationMs);
    if (!src || !Number.isFinite(dur) || dur <= 0) return false;
    const now = Date.now();
    const prio = resolveLockPriority(src, priority);
    if (now < this._movementLockUntil && this._movementLockSource !== src) {
      if (prio <= this._movementLockPriority) return false;
    }
    this._movementLockUntil = now + dur;
    this._movementLockSource = src;
    this._movementLockPriority = prio;
    return true;
  }

  lockMovement(source, durationMs, priority) {
    return this.requestMovementLock(source, durationMs, priority);
  }

  releaseMovementLock(source) {
    if (!source || this._movementLockSource === source) {
      this._movementLockUntil = 0;
      this._movementLockSource = '';
      this._movementLockPriority = 0;
      return true;
    }
    return false;
  }

  clearAllMovementLocks() {
    this._movementLockUntil = 0;
    this._movementLockSource = '';
    this._movementLockPriority = 0;
  }

  getMovementLock() {
    const now = Date.now();
    if (now >= this._movementLockUntil || !this._movementLockSource) return null;
    return {
      source: this._movementLockSource,
      until: this._movementLockUntil,
      priority: this._movementLockPriority,
    };
  }

  isMovementLocked(caller, callerPriority) {
    if (Date.now() >= this._movementLockUntil) return false;
    if (!caller) return true;
    if (this._movementLockSource === caller) return false;
    const prio = resolveLockPriority(caller, callerPriority);
    return prio <= this._movementLockPriority;
  }

  requestStashTransferLock(source, durationMs = 2000) {
    const src = typeof source === 'string' ? source.trim() : '';
    const dur = Number(durationMs);
    if (!src || !Number.isFinite(dur) || dur <= 0) return false;
    const now = Date.now();
    if (now < this._stashLockUntil && this._stashLockSource && this._stashLockSource !== src) {
      return false;
    }
    this._stashLockUntil = now + dur;
    this._stashLockSource = src;
    return true;
  }

  releaseStashTransferLock(source) {
    if (!source || this._stashLockSource === source) {
      this._stashLockUntil = 0;
      this._stashLockSource = '';
      return true;
    }
    return false;
  }

  isStashTransferLocked(caller = '') {
    if (Date.now() >= this._stashLockUntil) return false;
    return !caller || this._stashLockSource !== caller;
  }

  claimAutoDodgeHost(owner, ttlMs = 1500) {
    const own = typeof owner === 'string' ? owner.trim() : '';
    if (!own) return false;
    const now = Date.now();
    const ttl = Number.isFinite(Number(ttlMs)) && Number(ttlMs) > 0 ? Number(ttlMs) : 1500;
    if (now < this.autoDodgeOwnerUntil && this.autoDodgeOwner && this.autoDodgeOwner !== own) {
      const rank = (name) =>
        name === 'mapper' ? 3 : name === 'quest_automator' ? 2 : name === 'entity_actions' ? 1 : 0;
      if (rank(own) <= rank(this.autoDodgeOwner)) return false;
    }
    this.autoDodgeOwner = own;
    this.autoDodgeOwnerUntil = now + ttl;
    return true;
  }

  releaseAutoDodgeHost(owner) {
    if (!owner || this.autoDodgeOwner === owner) {
      this.autoDodgeOwner = '';
      this.autoDodgeOwnerUntil = 0;
      return true;
    }
    return false;
  }

  isAutoDodgeHost(owner) {
    const now = Date.now();
    if (now >= this.autoDodgeOwnerUntil || !this.autoDodgeOwner) return true;
    return this.autoDodgeOwner === owner;
  }

  claimInteraction(source, targetId, durationMs = 2000) {
    const src = typeof source === 'string' ? source.trim() : '';
    if (!src) return false;
    const dur = Number(durationMs);
    const safeDur = Number.isFinite(dur) && dur > 0 ? dur : 2000;
    const now = Date.now();
    if (now < this._interactClaim.until && this._interactClaim.source && this._interactClaim.source !== src) {
      return false;
    }
    this._interactClaim = { source: src, targetId, until: now + safeDur };
    return true;
  }

  isActionBusy(caller = '') {
    const now = Date.now();
    if (this.emergencyExitUntil > now && caller !== 'chicken') return true;
    if (this.dodgeRollUntil > now && caller !== 'auto_dodge') return true;
    if (this.channelHoldActive) {
      if (this.channelHoldUntil > 0 && now >= this.channelHoldUntil) {
        this.channelHoldActive = false;
        this.channelHoldUntil = 0;
      } else if (caller !== 'rotation_builder') {
        return true;
      }
    }
    if (now < this._interactClaim.until && this._interactClaim.source && this._interactClaim.source !== caller) {
      return true;
    }
    return false;
  }

  interactionClaim() {
    if (Date.now() >= this._interactClaim.until) return null;
    return this._interactClaim;
  }

  releaseInteraction(source) {
    if (!source || this._interactClaim.source === source) {
      this._interactClaim = { source: '', targetId: 0, until: 0 };
    }
  }

  markFailedDoor(id, gridX, gridY, ttlMs = 15000, now = Date.now()) {
    if (id && typeof id === 'object') {
      const ttl = Number.isFinite(Number(gridX)) ? Number(gridX) : 15000;
      const ts = Number.isFinite(Number(gridY)) ? Number(gridY) : Date.now();
      return this.markFailedDoor(id.id, id.gridX, id.gridY, ttl, ts);
    }
    const gx = Number(gridX);
    const gy = Number(gridY);
    if (!Number.isFinite(gx) || !Number.isFinite(gy)) return false;
    const key = Number(id) > 0 ? String(Math.floor(Number(id))) : `${Math.round(gx)},${Math.round(gy)}`;
    const dur = Number.isFinite(Number(ttlMs)) && Number(ttlMs) > 0 ? Number(ttlMs) : 15000;
    if (this.failedDoors.size >= 64 && !this.failedDoors.has(key)) {
      const oldest = this.failedDoors.keys().next().value;
      if (oldest !== undefined) this.failedDoors.delete(oldest);
    }
    this.failedDoors.set(key, { id: Number(id) || 0, gridX: gx, gridY: gy, until: now + dur });
    return true;
  }

  getActiveFailedDoors(now = Date.now()) {
    if (this.failedDoors.size === 0) return [];
    const out = [];
    for (const [k, rec] of this.failedDoors) {
      if (!rec || now >= rec.until) {
        this.failedDoors.delete(k);
        continue;
      }
      out.push(rec);
    }
    return out;
  }
}

export const POE2Cache = new CacheManager();
onSessionReset(() => {
  POE2Cache.resetSessionBusState();
});
registerMemoryPressureClearer(() => {
  POE2Cache._tgtIndex = null;
  POE2Cache._lazyWalkCache = null;
  POE2Cache._nibbleReader = null;
  POE2Cache._nibbleReaderAreaKey = '';
  POE2Cache._boundRawWalkTarget = null;
  POE2Cache._boundRawWalkFn = null;
  POE2Cache._cachedActorSkills.clear();
  POE2Cache._rareMonsterModsCache.clear();
  POE2Cache.cachedHostileMonstersMap.clear();
  clearComponentLookupCache();
});
export default POE2Cache;
