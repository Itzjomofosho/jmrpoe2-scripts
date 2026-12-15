import {
  OFFSETS,
  isUserPtr,
  isInGameMemorySafe,
  r64,
  ri32,
  ru32,
  rf32,
  getGameUi,
  readStdWString,
  readControlName,
  findElementByWalkFp,
} from './offsets.js';
import { POE2_STAT_IDS } from '../generated/poe2_stat_ids.js';
import { isNonMapArea, isSanctumArea, SANCTUM_FOYER_IDS } from '../generated/world_areas_db.js';
import { POE2Cache } from '../poe2_cache.js';
import { onSessionReset } from './unified_menu_host.js';

const SANCTUM_AREA_ID_RX = /^Sanctum(?!Hub)/i;
const SANCTUM_FOYER_ID_RX = /^Sanctum_\d+_Foyer(?:_\d+)?$/i;
const SANCTUM_AREA_NAME_RX = /Trial of the Sekhemas|Test of (?:Strength|Will|Cunning|Time)/i;
const SANCTUM_SAFE_HUB_ID_RX =
  /^(?:SanctumHub|G2_13|G3_6_2|Conquerors_Temples_Endgame|Hideout.*)$|(?:Hub|Airlock|Town|Hideout|Refuge|Encampment)$/i;
const SANCTUM_SAFE_HUB_NAME_RX = /\b(?:Hub|Airlock|Town|Hideout|Refuge|Encampment)\b/i;
const KNOWN_NON_SANCTUM_AREA_ID_RX = /^(?:G[1-6]_|C[1-6]_|Map|Ultimatum|Expedition|Abyss|Ritual|Delirium|Conquerors)/i;

const CHEST_PATH_FRAGMENT = '/MarakethSanctum/';
const VAULT_CHEST_RE = /(Bronze|Silver|Gold)_?Chest_?([A-Za-z_]+?)(?:(?:_?Tier_?|_[TQ]_?)(\d+)|_?(\d+))?$/i;
const NON_VAULT_CONTAINER_RX = /urn|pot|barrel|vase|crate|destructible|debris|jar/i;
const SHRINE_OR_FOUNTAIN_RX =
  /shrine|fountain|affliction|legendcurse|darkshrine|randomcurse|accursed|pactaltar|blighted|deceptivemirror|restorehonour|benevolent|radiant|costly\s*aid|costlyaid/i;
const SAFE_BOON_SHRINE_RX =
  /benevolent|radiant|boon|blessing|pledge|relic|sacred[_\s-]*water|water[_\s-]*fountain|water|merchant/i;
const HONOUR_RESTORE_SHRINE_RX =
  /(?:restore|recover|heal|replenish)[_\s-]*honour|honour[_\s-]*(?:restore|shrine|altar|fountain)|restorehonour|sanctum[_\s_-]*honour|resolve[_\s_-]*(?:shrine|fountain|restore)/i;

const SANCTUM_BENIGN_OBJECT_RX =
  /(?:SanctumGenericLever|SanctumMote|SanctumLocker|Altar|Shrine|Fountain|Merchant|Balbala|NPC|Vendor|Boon|Relic|Stash|Waypoint|Door|Gate|PortalExit|Transition|Chest|Urn|Pot|Decoration|Doodad|Prop|Banner|Torch|Statue_?Decor|Interactive)/i;
const SANCTUM_TRAP_INDICATOR_RX =
  /(?:Hazards?|Traps?|Spike|Dart|Turret|Saw|Blade|Flamethrower|Fire(?:Trap|Jet|Beam)?|Laser|Beam|Skull|Arrow|Geyser|Boulder|Bomb|Mine|Volatile|Gas|Poison|Orb|Lava|Swinging|Crusher|Pendulum|Spinner|Projectile|Daemon|PortalPlatform)/i;

const HONOUR_FP_CHAIN = Object.freeze([0x005026f1, 0x00502ef1, 0x00502ef7]);
const HONOUR_MIN_MAX = 50;
const HONOUR_MAX_MAX = 100000;
const WALK_FP_MISS_COOLDOWN_MS = 250;
const SANCTUM_PLUGIN_MISS_COOLDOWN_MS = 1000;
const UI_VISIBLE_MASK = 1 << OFFSETS.UI.VisibleBit;

let _lastHudWalkFpMissAt = 0;
let _lastMapHonourTextMissAt = 0;
let _lastPanelResFallbackMissAt = 0;
let _hudZeroStreak = 0;
let _hudZeroApi = null;
let _hudZeroFrame = -1;
let _hudSeenPositiveFill = false;

let _pluginCacheApi = null;
let _pluginCacheArea = 0;
let _pluginCachePtr = 0;
let _pluginCacheMode = '';
let _pluginCachePtrOff = 0;
let _pluginCacheOff = 0;
let _pluginCacheMissAt = 0;

let _honourFrameNum = -1;
let _honourFrameApi = null;
let _honourFramePlayer = null;
let _honourFrameLowPct = 25;
let _honourFrameResult = null;

export function resetSekhemaGuardCache() {
  _lastHudWalkFpMissAt = 0;
  _lastMapHonourTextMissAt = 0;
  _lastPanelResFallbackMissAt = 0;
  _hudZeroStreak = 0;
  _hudZeroApi = null;
  _hudZeroFrame = -1;
  _hudSeenPositiveFill = false;
  _pluginCacheApi = null;
  _pluginCacheArea = 0;
  _pluginCachePtr = 0;
  _pluginCacheMode = '';
  _pluginCachePtrOff = 0;
  _pluginCacheOff = 0;
  _pluginCacheMissAt = 0;
  _honourFrameNum = -1;
  _honourFrameApi = null;
  _honourFramePlayer = null;
  _honourFrameResult = null;
}

if (POE2Cache && typeof POE2Cache.onAreaChange === 'function') {
  POE2Cache.onAreaChange(() => {
    resetSekhemaGuardCache();
  });
}
onSessionReset(() => {
  resetSekhemaGuardCache();
});

export const VAULT_CHEST_PRIORITY_ORDER = Object.freeze([
  'GrandSpectrum',
  'RadiusJewels',
  'LargeRelic',
  'Jewels',
  'Currency',
  'MediumRelic',
  'SmallRelic',
  'Maps',
  'Generic',
]);

const VAULT_PRIORITY_SCORES = Object.freeze({
  grandspectrum: 900,
  radiusjewels: 800,
  largerelic: 700,
  jewels: 600,
  currency: 500,
  mediumrelic: 400,
  smallrelic: 300,
  maps: 200,
  generic: 100,
});

function resolveApi(poe2Ref) {
  if (poe2Ref && typeof poe2Ref === 'object') return poe2Ref;
  if (POE2Cache && typeof POE2Cache.getRawPOE2 === 'function') {
    return POE2Cache.getRawPOE2();
  }
  return null;
}

function isLoadingForApi(api) {
  if (!api) return true;
  if (!isInGameMemorySafe(api)) return true;
  if (POE2Cache && POE2Cache.inLoadingTransition === true) return true;
  const ai = POE2Cache && typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  if (ai && (ai.isLoaded === false || ai.isValid === false)) return true;
  return false;
}

function isLoadingForHonour(api, player) {
  if (api && !isInGameMemorySafe(api)) return true;
  if (POE2Cache && POE2Cache.inLoadingTransition === true) {
    const raw = typeof POE2Cache.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() : null;
    if (!raw || !api || api === raw) {
      const ai = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
      if (ai && (ai.isLoaded === false || ai.isValid === false)) return true;
      if (!player) return true;
      const livePl = typeof POE2Cache.getLocalPlayer === 'function' ? POE2Cache.getLocalPlayer() : null;
      if (!livePl || player === livePl) return true;
    }
  }
  const ai = POE2Cache && typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  if (ai && (ai.isLoaded === false || ai.isValid === false)) {
    const livePl = typeof POE2Cache.getLocalPlayer === 'function' ? POE2Cache.getLocalPlayer() : null;
    if (!player || !livePl || player === livePl) return true;
  }
  return false;
}

function entityPathOf(entity) {
  if (!entity) return '';
  return String(entity.baseEntityPath || entity.path || entity.name || '');
}

function getChildAt(poe2Api, el, index) {
  if (!poe2Api || !isUserPtr(el) || index < 0) return 0;
  const first = r64(poe2Api, el + OFFSETS.UI.ChildrenFirst);
  const last = r64(poe2Api, el + OFFSETS.UI.ChildrenLast);
  if (!isUserPtr(first) || !isUserPtr(last) || last <= first || (last - first) % 8 !== 0) return 0;
  const count = (last - first) / 8;
  if (index >= count || count > 8192) return 0;
  const child = r64(poe2Api, first + index * 8);
  return isUserPtr(child) ? child : 0;
}

function getChildByPath(poe2Api, root, path) {
  let cur = root;
  for (let i = 0; i < path.length; i++) {
    cur = getChildAt(poe2Api, cur, path[i]);
    if (!cur) return 0;
  }
  return cur;
}

function isElementVisible(poe2Api, el) {
  if (!poe2Api || !isUserPtr(el)) return false;
  const flags = ru32(poe2Api, el + OFFSETS.UI.Flags);
  if (flags === null) return false;
  return (flags & UI_VISIBLE_MASK) !== 0;
}

function readAreaInstancePtr(poe2Api) {
  if (!poe2Api) return 0;
  if (typeof poe2Api.getAreaInstance === 'function') {
    try {
      const direct = poe2Api.getAreaInstance();
      if (isUserPtr(direct)) return direct;
    } catch (_) {
      return 0;
    }
  }
  if (typeof poe2Api.getInGameState === 'function') {
    try {
      const igs = poe2Api.getInGameState();
      if (isUserPtr(igs)) {
        const inst = r64(poe2Api, igs + OFFSETS.IGS.AreaInstance);
        if (isUserPtr(inst)) return inst;
      }
    } catch (_) {
      return 0;
    }
  }
  return 0;
}

function lookupStatValue(statsCollection, statId) {
  if (!statsCollection) return null;
  if (statsCollection instanceof Map) {
    if (!statsCollection.has(statId)) return null;
    const val = Number(statsCollection.get(statId));
    return Number.isFinite(val) ? val : null;
  }
  if (Array.isArray(statsCollection)) {
    for (let i = 0; i < statsCollection.length; i++) {
      const entry = statsCollection[i];
      if (!entry) continue;
      if (Number(entry.key ?? entry.statId ?? entry.id) === statId) {
        const val = Number(entry.value);
        return Number.isFinite(val) ? val : null;
      }
    }
    return null;
  }
  if (typeof statsCollection === 'object') {
    const keyStr = String(statId);
    const hasOwn =
      Object.prototype.hasOwnProperty.call(statsCollection, statId) ||
      Object.prototype.hasOwnProperty.call(statsCollection, keyStr);
    if (!hasOwn) return null;
    const raw = statsCollection[statId] ?? statsCollection[keyStr];
    if (raw !== undefined && raw !== null) {
      const val = Number(raw);
      return Number.isFinite(val) ? val : null;
    }
  }
  return null;
}

function isNonEmptyStatMap(col) {
  if (!col || typeof col !== 'object') return false;
  if (col instanceof Map) return col.size > 0;
  for (const k in col) {
    if (Object.prototype.hasOwnProperty.call(col, k)) return true;
  }
  return false;
}

function readPlayerStat(player, statId) {
  let cachedMap = null;
  if (POE2Cache && typeof POE2Cache.getStatMap === 'function') {
    const livePlayer = POE2Cache.getLocalPlayer();
    if (!player || !livePlayer || player === livePlayer || (player.address && player.address === livePlayer.address)) {
      cachedMap = POE2Cache.getStatMap();
      if (livePlayer && player === livePlayer && isNonEmptyStatMap(cachedMap)) {
        return lookupStatValue(cachedMap, statId);
      }
    }
  }
  if (player) {
    const fromItems = lookupStatValue(player.statsFromItems, statId);
    const fromBuffs = lookupStatValue(player.statsFromBuffs, statId);
    if (fromItems !== null || fromBuffs !== null) {
      return (fromItems ?? 0) + (fromBuffs ?? 0);
    }
    const fromStats = lookupStatValue(player.stats, statId);
    if (fromStats !== null) return fromStats;
  }
  return cachedMap ? lookupStatValue(cachedMap, statId) : null;
}

export function isInSekhemaTrial(areaInfo) {
  const liveArea = POE2Cache && typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  const target = areaInfo || liveArea;
  if (!target) return false;

  const isStr = typeof target === 'string';
  const areaId = isStr ? target.trim() : String(target.areaId || target.id || '').trim();
  const areaName = isStr ? '' : String(target.areaName || target.name || '').trim();
  const isHideout = !isStr && target.isHideout === true;
  const isTown = !isStr && target.isTown === true;
  const isUnloaded = !isStr && (target.isLoaded === false || target.isValid === false);
  const isSafeHub =
    (Boolean(areaId) && SANCTUM_SAFE_HUB_ID_RX.test(areaId)) ||
    (Boolean(areaName) && SANCTUM_SAFE_HUB_NAME_RX.test(areaName));
  const isFoyer = Boolean(areaId) && (SANCTUM_FOYER_IDS.has(areaId) || SANCTUM_FOYER_ID_RX.test(areaId));

  let active = false;

  if (!isUnloaded && !isHideout && !isSafeHub) {
    if (isFoyer) {
      active = true;
    } else if (!isTown && !isNonMapArea(target)) {
      if (areaId) {
        if (isSanctumArea(areaId) || SANCTUM_AREA_ID_RX.test(areaId)) {
          active = true;
        } else if (!KNOWN_NON_SANCTUM_AREA_ID_RX.test(areaId)) {
          active = SANCTUM_AREA_NAME_RX.test(areaName);
        }
      } else if (areaName) {
        active = SANCTUM_AREA_NAME_RX.test(areaName);
      }
    }
  }

  const isLiveTarget =
    !areaInfo ||
    (liveArea && (target === liveArea || (areaId && areaId === String(liveArea.areaId || liveArea.id || ''))));
  if (isLiveTarget && POE2Cache && typeof POE2Cache === 'object') {
    POE2Cache.sekhemaActive = active;
  }
  return active;
}

function readNamedPlayerStat(player, statName, fallbackId) {
  const liveId =
    POE2Cache && typeof POE2Cache.resolveStatId === 'function'
      ? POE2Cache.resolveStatId(statName, fallbackId)
      : fallbackId;
  const liveVal = readPlayerStat(player, liveId);
  if (liveVal !== null) return liveVal;
  if (liveId !== fallbackId) return readPlayerStat(player, fallbackId);
  return null;
}

export function hasGhastlyScythe(player, _poe2Ref = null) {
  const fatalStat = readNamedPlayerStat(player, 'sanctum_losing_honour_is_fatal', POE2_STAT_IDS.GHASTLY_SCYTHE_FATAL);
  if (fatalStat !== null && fatalStat > 0) return true;
  const oneMax = readNamedPlayerStat(player, 'sanctum_maximum_honour_is_1', POE2_STAT_IDS.ONE_MAX_HONOUR);
  if (oneMax !== null && oneMax > 0) return true;

  if (player && Array.isArray(player.buffs)) {
    for (let i = 0; i < player.buffs.length; i++) {
      const bn = String(player.buffs[i]?.name || '').toLowerCase();
      if (bn.includes('ghastly_scythe') || bn.includes('sanctum_no_honour')) {
        return true;
      }
    }
  }
  return false;
}

function validateHonourFields(c1, c2, m, fill, fill2, strict = true) {
  if (m === null || (m !== 1 && (m < HONOUR_MIN_MAX || m > HONOUR_MAX_MAX))) return null;
  if (c1 === null || c1 < 0 || c1 > m) return null;
  if (strict && (c2 === null || c1 !== c2)) return null;
  if (fill === null || !Number.isFinite(fill) || fill < 0 || fill > 1.001) return null;
  if (fill > 0 && fill < 1e-6) return null;
  if (c1 === 0 && fill !== 0) return null;
  const ratio = c1 / m;
  if (Math.abs(fill - ratio) > (strict ? 0.002 : 0.005)) return null;
  if (Math.abs(fill * m - c1) > (strict ? 2 : Math.max(4, m * 0.005))) return null;
  if (fill2 === null || !Number.isFinite(fill2) || fill2 < 0 || fill2 > 1.05) return null;
  if (fill2 > 0 && fill2 < 1e-6) return null;
  if (strict && Math.abs(fill2 - ratio) > 0.05) return null;
  return { current: c1, max: m, pct: ratio * 100 };
}

function readHonourStructFromView(dv, off) {
  if (!dv || off < 0 || off + 20 > dv.byteLength) return null;
  const m = dv.getInt32(off + 0x08, true);
  if (m !== 1 && (m < HONOUR_MIN_MAX || m > HONOUR_MAX_MAX)) return null;
  const c1 = dv.getInt32(off + 0x00, true);
  if (c1 < 0 || c1 > m) return null;
  const c2 = dv.getInt32(off + 0x04, true);
  if (c1 !== c2) return null;
  const fill = dv.getFloat32(off + 0x0c, true);
  const fill2 = dv.getFloat32(off + 0x10, true);
  return validateHonourFields(c1, c2, m, fill, fill2, true);
}

function readHonourStructUnchecked(poe2Api, addr, strict = true) {
  const m = ri32(poe2Api, addr + 0x08);
  if (m === null || (m !== 1 && (m < HONOUR_MIN_MAX || m > HONOUR_MAX_MAX))) return null;
  const c1 = ri32(poe2Api, addr + 0x00);
  if (c1 === null || c1 < 0 || c1 > m) return null;
  const c2 = ri32(poe2Api, addr + 0x04);
  if (strict && (c2 === null || c1 !== c2)) return null;
  const fill = rf32(poe2Api, addr + 0x0c);
  if (fill === null || !Number.isFinite(fill) || fill < 0 || fill > 1.001) return null;
  const fill2 = rf32(poe2Api, addr + 0x10);
  return validateHonourFields(c1, c2, m, fill, fill2, strict);
}

function readBulkDataView(api, addr, len) {
  const rawLive = typeof POE2Cache?.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() : null;
  const isLiveRaw = !rawLive || api === rawLive;
  if (isLiveRaw && typeof Memory !== 'undefined' && typeof Memory?.read === 'function') {
    try {
      const buf = Memory.read(addr, len);
      if (buf && buf.byteLength >= len) {
        return ArrayBuffer.isView(buf) ? new DataView(buf.buffer, buf.byteOffset, len) : new DataView(buf, 0, len);
      }
    } catch (_) {}
  }
  return null;
}

export function readHonourStruct(poe2Api, addr) {
  if (!poe2Api || !isInGameMemorySafe(poe2Api) || !isUserPtr(addr)) return null;
  return readHonourStructUnchecked(poe2Api, addr);
}

function isUnloadedOrNotInGame(api) {
  return isLoadingForApi(api);
}

export function resolveSanctumHonourStruct(poe2Api, expectedMax = 0) {
  const api = resolveApi(poe2Api);
  if (!api || typeof api.readMemory !== 'function') return null;
  if (isUnloadedOrNotInGame(api)) return null;

  const areaInst = readAreaInstancePtr(api);
  if (!isUserPtr(areaInst)) return null;
  const pluginPtr = r64(api, areaInst + OFFSETS.AREA.SanctumPlugin);
  if (!isUserPtr(pluginPtr)) return null;

  const expMax = Number.isFinite(Number(expectedMax)) && Number(expectedMax) > 0 ? Math.trunc(Number(expectedMax)) : 0;
  const now = Date.now();
  if (_pluginCacheApi === api && _pluginCacheArea === areaInst && _pluginCachePtr === pluginPtr) {
    if (_pluginCacheMode === 'direct') {
      const hit = readHonourStructUnchecked(api, pluginPtr + _pluginCacheOff, false);
      if (hit) return hit;
      if (now - _pluginCacheMissAt < SANCTUM_PLUGIN_MISS_COOLDOWN_MS) return null;
      _pluginCacheMissAt = now;
    } else if (_pluginCacheMode === 'ptr') {
      const sub = r64(api, pluginPtr + _pluginCachePtrOff);
      const hit = isUserPtr(sub) ? readHonourStructUnchecked(api, sub + _pluginCacheOff, false) : null;
      if (hit) return hit;
      if (now - _pluginCacheMissAt < SANCTUM_PLUGIN_MISS_COOLDOWN_MS) return null;
      _pluginCacheMissAt = now;
    } else if (_pluginCacheMode === 'miss' && now - _pluginCacheMissAt < SANCTUM_PLUGIN_MISS_COOLDOWN_MS) {
      return null;
    }
  }

  let nonZeroFallback = null;
  let verifiedZeroFallback = null;

  const cacheAndReturn = (mode, ptrOff, off, hit) => {
    _pluginCacheApi = api;
    _pluginCacheArea = areaInst;
    _pluginCachePtr = pluginPtr;
    _pluginCacheMode = mode;
    _pluginCachePtrOff = ptrOff;
    _pluginCacheOff = off;
    return hit;
  };

  const pluginDv = readBulkDataView(api, pluginPtr, 0x194);
  for (let off = 0; off <= 0x180; off += 4) {
    const hit = pluginDv ? readHonourStructFromView(pluginDv, off) : readHonourStructUnchecked(api, pluginPtr + off);
    if (!hit) continue;
    if (hit.current > 0) {
      if (expMax <= 0 || hit.max === expMax) return cacheAndReturn('direct', 0, off, hit);
      if (!nonZeroFallback) nonZeroFallback = { mode: 'direct', ptrOff: 0, off, hit };
    } else if (expMax > 0 && hit.max === expMax && !verifiedZeroFallback) {
      verifiedZeroFallback = { mode: 'direct', ptrOff: 0, off, hit };
    }
  }

  if (isUnloadedOrNotInGame(api)) return null;
  for (let ptrOff = 0; ptrOff <= 0x80; ptrOff += 8) {
    const sub = pluginDv
      ? pluginDv.getUint32(ptrOff, true) + pluginDv.getUint32(ptrOff + 4, true) * 0x100000000
      : r64(api, pluginPtr + ptrOff);
    if (!isUserPtr(sub) || sub === pluginPtr) continue;
    const subDv = readBulkDataView(api, sub, 0x94);
    for (let off = 0; off <= 0x80; off += 4) {
      const hit = subDv ? readHonourStructFromView(subDv, off) : readHonourStructUnchecked(api, sub + off);
      if (!hit) continue;
      if (hit.current > 0) {
        if (expMax <= 0 || hit.max === expMax) return cacheAndReturn('ptr', ptrOff, off, hit);
        if (!nonZeroFallback) nonZeroFallback = { mode: 'ptr', ptrOff, off, hit };
      } else if (expMax > 0 && hit.max === expMax && !verifiedZeroFallback) {
        verifiedZeroFallback = { mode: 'ptr', ptrOff, off, hit };
      }
    }
  }

  if (nonZeroFallback) {
    return cacheAndReturn(nonZeroFallback.mode, nonZeroFallback.ptrOff, nonZeroFallback.off, nonZeroFallback.hit);
  }
  if (verifiedZeroFallback) {
    return cacheAndReturn(
      verifiedZeroFallback.mode,
      verifiedZeroFallback.ptrOff,
      verifiedZeroFallback.off,
      verifiedZeroFallback.hit
    );
  }

  _pluginCacheApi = api;
  _pluginCacheArea = areaInst;
  _pluginCachePtr = pluginPtr;
  _pluginCacheMode = 'miss';
  _pluginCacheMissAt = now;
  return null;
}

function probeHonourFillPct(poe2Api, fillEl) {
  if (!isUserPtr(fillEl)) return -1;
  const parentEl = r64(poe2Api, fillEl + OFFSETS.UI.Parent);
  if (!isUserPtr(parentEl)) return -1;
  if (!isElementVisible(poe2Api, parentEl) || !isElementVisible(poe2Api, fillEl)) {
    return -1;
  }
  const fillW = rf32(poe2Api, fillEl + OFFSETS.UI.Size);
  const frameW = rf32(poe2Api, parentEl + OFFSETS.UI.Size);
  if (
    fillW === null ||
    frameW === null ||
    !Number.isFinite(fillW) ||
    !Number.isFinite(frameW) ||
    frameW < 20 ||
    fillW < -0.5 ||
    fillW > frameW * 1.25
  ) {
    return -1;
  }
  return Math.max(0, Math.min(100, (fillW / frameW) * 100));
}

export function readHonourHudPct(poe2Api) {
  if (!poe2Api || isLoadingForApi(poe2Api)) return -1;
  const gameUi = getGameUi(poe2Api);
  if (!isUserPtr(gameUi)) return -1;

  const fastEl = getChildByPath(poe2Api, gameUi, OFFSETS.SEKHEMA.HonourHudPath);
  let pct = probeHonourFillPct(poe2Api, fastEl);
  if (pct < 0) {
    const now = Date.now();
    if (now - _lastHudWalkFpMissAt >= WALK_FP_MISS_COOLDOWN_MS) {
      const fpEl = findElementByWalkFp(poe2Api, gameUi, HONOUR_FP_CHAIN, 1024);
      pct = probeHonourFillPct(poe2Api, fpEl);
      if (pct < 0) _lastHudWalkFpMissAt = now;
    }
  }
  if (pct < 0) {
    _hudZeroStreak = 0;
    _hudZeroFrame = -1;
    return -1;
  }
  if (pct <= 0) {
    if (_hudZeroApi !== poe2Api) {
      _hudZeroApi = poe2Api;
      _hudZeroStreak = 0;
      _hudZeroFrame = -1;
      _hudSeenPositiveFill = false;
    }
    const frameNum = POE2Cache && typeof POE2Cache.getFrameNumber === 'function' ? POE2Cache.getFrameNumber() : 0;
    if (frameNum <= 0 || frameNum !== _hudZeroFrame) {
      _hudZeroStreak++;
      _hudZeroFrame = frameNum;
    }
    const minZeroFrames = _hudSeenPositiveFill ? 2 : 4;
    if (_hudZeroStreak < minZeroFrames) return -1;
    return 0;
  }
  _hudZeroApi = poe2Api;
  _hudZeroStreak = 0;
  _hudZeroFrame = -1;
  _hudSeenPositiveFill = true;
  return pct;
}

function readUiText(api, el) {
  if (!isUserPtr(el)) return '';
  return readStdWString(api, el + OFFSETS.UI.TextElement) || readStdWString(api, el + OFFSETS.UI.StdWString) || '';
}

function parseHonourPairText(raw) {
  if (!raw || !/honour|resolve/i.test(raw)) return null;
  const clean = raw.replace(/<[^>]*>/g, '').replace(/,/g, '');
  const m = clean.match(/(\d+)\s*\/\s*(\d+)/);
  if (!m) return null;
  const cur = parseInt(m[1], 10);
  const mx = parseInt(m[2], 10);
  if (!Number.isFinite(cur) || !Number.isFinite(mx) || mx <= 0 || cur < 0 || cur > mx || mx > HONOUR_MAX_MAX) {
    return null;
  }
  return { current: cur, max: mx, pct: Math.max(0, Math.min(100, (cur / mx) * 100)) };
}

function readHonourMapUiText(api) {
  if (!api || typeof api.readMemory !== 'function') return null;
  if (isUnloadedOrNotInGame(api)) return null;
  const now = Date.now();
  if (now - _lastMapHonourTextMissAt < WALK_FP_MISS_COOLDOWN_MS) return null;

  const gameUi = getGameUi(api);
  if (!isUserPtr(gameUi)) return null;
  const panel =
    getChildByPath(api, gameUi, [OFFSETS.SEKHEMA.MapPanelIdx, 0]) ||
    getChildAt(api, gameUi, OFFSETS.SEKHEMA.MapPanelIdx);
  if (!isUserPtr(panel) || !isElementVisible(api, panel)) return null;

  const stack = [panel];
  const seen = new Set([panel]);
  let visited = 0;
  while (stack.length > 0 && visited < 96) {
    const el = stack.pop();
    visited++;
    const txt = readUiText(api, el);
    const parsed = parseHonourPairText(txt);
    if (parsed) return parsed;
    const first = r64(api, el + OFFSETS.UI.ChildrenFirst);
    const last = r64(api, el + OFFSETS.UI.ChildrenLast);
    if (isUserPtr(first) && isUserPtr(last) && last > first && (last - first) % 8 === 0 && last - first <= 8192 * 8) {
      const count = Math.min(32, (last - first) / 8);
      for (let i = count - 1; i >= 0; i--) {
        const ch = r64(api, first + i * 8);
        if (isUserPtr(ch) && !seen.has(ch)) {
          seen.add(ch);
          stack.push(ch);
        }
      }
    }
  }
  _lastMapHonourTextMissAt = now;
  return null;
}

const CANNOT_RESTORE_HONOUR_RX =
  /cannot[_\s-]*restore[_\s-]*honour|no[_\s-]*honour[_\s-]*restore|unquench(?:ed|able)[_\s-]*thirst|exhausted[_\s-]*wells|haemorrhage/i;

function detectAfflictionMatch(player, options, rx, propNames) {
  if (options) {
    for (let i = 0; i < propNames.length; i++) {
      if (options[propNames[i]]) return true;
    }
    if (rx.test(String(options.afflictions || ''))) return true;
  }
  if (!player) return false;
  for (let i = 0; i < propNames.length; i++) {
    if (player[propNames[i]]) return true;
  }
  if (Array.isArray(player.afflictions)) {
    for (let i = 0; i < player.afflictions.length; i++) {
      const a =
        typeof player.afflictions[i] === 'string'
          ? player.afflictions[i]
          : player.afflictions[i]?.name || player.afflictions[i]?.text || '';
      if (rx.test(String(a))) return true;
    }
  } else if (typeof player.afflictions === 'string' && rx.test(player.afflictions)) {
    return true;
  }
  if (Array.isArray(player.buffs)) {
    for (let i = 0; i < player.buffs.length; i++) {
      const b = player.buffs[i];
      const bn = `${b?.name || ''} ${b?.displayName || ''}`;
      if (rx.test(bn)) return true;
    }
  }
  return false;
}

const STAT_SANCTUM_COSTLY_AID = 16756;
const STAT_SANCTUM_CANNOT_RESTORE_HONOUR = 16407;

function detectCostlyAid(player, options = {}) {
  if (detectAfflictionMatch(player, options, /costly[_\s-]*aid/i, ['hasCostlyAid', 'costlyAid'])) return true;
  if (options && options.hasCostlyAid === false) return false;
  const statVal = readPlayerStat(player, STAT_SANCTUM_COSTLY_AID);
  return statVal !== null && statVal > 0;
}

function detectCannotRestoreHonour(player, options = {}) {
  if (
    detectAfflictionMatch(player, options, CANNOT_RESTORE_HONOUR_RX, ['hasCannotRestoreHonour', 'cannotRestoreHonour'])
  ) {
    return true;
  }
  if (options && options.hasCannotRestoreHonour === false) return false;
  const statVal = readPlayerStat(player, STAT_SANCTUM_CANNOT_RESTORE_HONOUR);
  return statVal !== null && statVal > 0;
}

function hasCustomHonourOptions(options) {
  if (!options || typeof options !== 'object') return false;
  return Boolean(
    options.honourStructAddr ||
    options.hasCostlyAid !== undefined ||
    options.costlyAid !== undefined ||
    options.hasCannotRestoreHonour !== undefined ||
    options.cannotRestoreHonour !== undefined ||
    options.afflictions !== undefined
  );
}

export function getHonourState(poe2Api, player, options = {}) {
  const api = resolveApi(poe2Api);
  if (isLoadingForHonour(api, player)) {
    return {
      current: -1,
      max: -1,
      pct: -1,
      isLow: false,
      hasGhastlyScythe: false,
      hasCostlyAid: false,
      costlyAid: false,
      hasCannotRestoreHonour: false,
    };
  }
  const rawLowPct = options?.lowPct;
  const lowPct =
    rawLowPct !== null && rawLowPct !== undefined && rawLowPct !== '' && Number.isFinite(Number(rawLowPct))
      ? Number(rawLowPct)
      : 25;

  const frameNum = POE2Cache && typeof POE2Cache.getFrameNumber === 'function' ? POE2Cache.getFrameNumber() : 0;
  const cacheable = frameNum > 0 && !hasCustomHonourOptions(options);
  if (
    cacheable &&
    frameNum === _honourFrameNum &&
    api === _honourFrameApi &&
    player === _honourFramePlayer &&
    lowPct === _honourFrameLowPct &&
    _honourFrameResult
  ) {
    return _honourFrameResult;
  }

  let scythe = hasGhastlyScythe(player, api);
  const costlyAid = detectCostlyAid(player, options);
  const cannotRestoreHonour = detectCannotRestoreHonour(player, options);

  const statMax = readNamedPlayerStat(player, 'sanctum_maximum_honour', POE2_STAT_IDS.MAX_HONOUR);
  const structRead = options?.honourStructAddr
    ? readHonourStruct(api, options.honourStructAddr)
    : resolveSanctumHonourStruct(api, statMax ?? 0);

  let current = -1;
  let max = statMax !== null && statMax > 0 ? statMax : -1;
  let pct = -1;

  if (structRead) {
    current = structRead.current;
    max = structRead.max;
    pct = structRead.pct;
  } else if (
    player &&
    Number.isFinite(player.honourCurrent) &&
    Number.isFinite(player.honourMax) &&
    player.honourMax > 0 &&
    player.honourCurrent >= 0 &&
    player.honourCurrent <= player.honourMax
  ) {
    current = player.honourCurrent;
    max = player.honourMax;
    pct = Math.max(0, Math.min(100, (current / max) * 100));
  } else {
    const hudPct = readHonourHudPct(api);
    if (hudPct >= 0) {
      pct = hudPct;
      if (max > 0) {
        current = Math.round((pct / 100) * max);
      }
    } else {
      const uiTextRead = readHonourMapUiText(api);
      if (uiTextRead) {
        current = uiTextRead.current;
        max = uiTextRead.max;
        pct = uiTextRead.pct;
      } else if (scythe || max === 1) {
        max = 1;
        current = player && (player.isAlive === false || player.isDead === true) ? 0 : 1;
        pct = current > 0 ? 100 : 0;
      }
    }
  }

  if (max === 1) {
    scythe = true;
  }

  const isLow = Boolean(scythe || (pct >= 0 && pct <= lowPct) || (current === 0 && max > 0));

  const out = {
    current,
    max,
    pct,
    isLow,
    hasGhastlyScythe: scythe,
    hasCostlyAid: costlyAid,
    costlyAid,
    hasCannotRestoreHonour: cannotRestoreHonour,
  };

  if (cacheable) {
    _honourFrameNum = frameNum;
    _honourFrameApi = api;
    _honourFramePlayer = player;
    _honourFrameLowPct = lowPct;
    _honourFrameResult = out;
  }

  return out;
}

function parseBoundedInt(text, maxVal) {
  if (!text) return -1;
  const clean = text.replace(/<[^>]*>/g, '').replace(/,/g, '');
  const m = clean.match(/\d+/);
  if (!m) return -1;
  const n = parseInt(m[0], 10);
  if (!Number.isFinite(n) || n < 0 || n > maxVal) return -1;
  return n;
}

function scanPanelResourcesFallback(api, panel, out) {
  const stack = [panel];
  const seen = new Set([panel]);
  let visited = 0;
  while (stack.length > 0 && visited < 96) {
    const el = stack.pop();
    visited++;
    const cname = readControlName(api, el).toLowerCase();
    const txt = readUiText(api, el);
    const label = `${cname} ${txt}`.toLowerCase();

    if (out.water < 0 && (label.includes('sacred water') || cname.includes('water'))) {
      const n = parseBoundedInt(txt, 999999);
      if (n >= 0) out.water = n;
    } else if (out.bronzeKeys < 0 && label.includes('bronze') && label.includes('key')) {
      const n = parseBoundedInt(txt, 999);
      if (n >= 0) out.bronzeKeys = n;
    } else if (out.silverKeys < 0 && label.includes('silver') && label.includes('key')) {
      const n = parseBoundedInt(txt, 999);
      if (n >= 0) out.silverKeys = n;
    } else if (out.goldKeys < 0 && label.includes('gold') && label.includes('key')) {
      const n = parseBoundedInt(txt, 999);
      if (n >= 0) out.goldKeys = n;
    }

    if (out.water >= 0 && out.bronzeKeys >= 0 && out.silverKeys >= 0 && out.goldKeys >= 0) break;

    const first = r64(api, el + OFFSETS.UI.ChildrenFirst);
    const last = r64(api, el + OFFSETS.UI.ChildrenLast);
    if (isUserPtr(first) && isUserPtr(last) && last > first && (last - first) % 8 === 0 && last - first <= 8192 * 8) {
      const count = Math.min(32, (last - first) / 8);
      for (let i = count - 1; i >= 0; i--) {
        const ch = r64(api, first + i * 8);
        if (isUserPtr(ch) && !seen.has(ch)) {
          seen.add(ch);
          stack.push(ch);
        }
      }
    }
  }
}

export function readSekhemaResources(poe2Api) {
  const out = { water: -1, bronzeKeys: -1, silverKeys: -1, goldKeys: -1 };
  const api = resolveApi(poe2Api);
  if (!api || isLoadingForApi(api)) return out;
  const gameUi = getGameUi(api);
  if (!isUserPtr(gameUi)) return out;

  const parseIntText = (el, maxVal) => (isUserPtr(el) ? parseBoundedInt(readUiText(api, el), maxVal) : -1);

  const hudBase = OFFSETS.SEKHEMA.KeysHudBase;
  const hudRoot = getChildAt(api, gameUi, hudBase);
  if (isUserPtr(hudRoot) && isElementVisible(api, hudRoot)) {
    const hb = parseIntText(getChildByPath(api, hudRoot, [1, 1]), 999);
    const hs = parseIntText(getChildByPath(api, hudRoot, [2, 1]), 999);
    const hg = parseIntText(getChildByPath(api, hudRoot, [3, 1]), 999);
    if (hb >= 0) out.bronzeKeys = hb;
    if (hs >= 0) out.silverKeys = hs;
    if (hg >= 0) out.goldKeys = hg;
  }

  const panel =
    getChildByPath(api, gameUi, [OFFSETS.SEKHEMA.MapPanelIdx, 0]) ||
    getChildAt(api, gameUi, OFFSETS.SEKHEMA.MapPanelIdx);
  if (isUserPtr(panel) && isElementVisible(api, panel)) {
    const w = parseIntText(getChildByPath(api, panel, [1, 0, 0, 1]), 999999);
    if (w >= 0) out.water = w;
    if (out.bronzeKeys < 0) out.bronzeKeys = parseIntText(getChildByPath(api, panel, [1, 0, 1, 1]), 999);
    if (out.silverKeys < 0) out.silverKeys = parseIntText(getChildByPath(api, panel, [1, 0, 2, 1]), 999);
    if (out.goldKeys < 0) out.goldKeys = parseIntText(getChildByPath(api, panel, [1, 0, 3, 1]), 999);

    if (out.water < 0 || out.bronzeKeys < 0 || out.silverKeys < 0 || out.goldKeys < 0) {
      const now = Date.now();
      if (now < _lastPanelResFallbackMissAt || now - _lastPanelResFallbackMissAt >= SANCTUM_PLUGIN_MISS_COOLDOWN_MS) {
        scanPanelResourcesFallback(api, panel, out);
        if (out.water < 0 || out.bronzeKeys < 0 || out.silverKeys < 0 || out.goldKeys < 0) {
          _lastPanelResFallbackMissAt = now;
        }
      }
    }
  }

  return out;
}

export function parseVaultChest(entity) {
  const path = entityPathOf(entity);
  if (!path) return null;
  const idx = path.toLowerCase().indexOf(CHEST_PATH_FRAGMENT.toLowerCase());
  if (idx < 0) return null;
  const leaf = path.slice(idx + CHEST_PATH_FRAGMENT.length);
  const m = VAULT_CHEST_RE.exec(leaf);
  if (!m) {
    if (NON_VAULT_CONTAINER_RX.test(leaf)) return null;
    if (/chest/i.test(leaf)) {
      return { tier: 'Bronze', content: 'Unlisted', quality: 1, leaf };
    }
    return null;
  }
  const tier = m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase();
  const content = m[2].replace(/^_+|_+$/g, '');
  const rawQuality = m[3] || m[4];
  const quality = rawQuality ? Math.max(1, Math.min(99, parseInt(rawQuality, 10) || 1)) : 1;
  return { tier, content, quality, leaf };
}

export function isSekhemaVaultChest(entity) {
  return parseVaultChest(entity) !== null;
}

export function vaultChestPriority(entity) {
  const parsed = parseVaultChest(entity);
  if (!parsed) return 0;
  const key = String(parsed.content || '')
    .replace(/_/g, '')
    .toLowerCase();
  const base = Object.prototype.hasOwnProperty.call(VAULT_PRIORITY_SCORES, key) ? VAULT_PRIORITY_SCORES[key] : 10;
  return base + Math.max(1, Math.min(99, parsed.quality || 1));
}

export function isSekhemaShrineUnsafe(entity, honourState) {
  if (!entity) return false;
  const path = entityPathOf(entity);
  const rname = String(entity.renderName || '');
  const combined = `${path} ${rname}`.toLowerCase();
  if (!combined.trim()) return false;

  const isShrineEntity = entity.entityType === 'Shrine' || SHRINE_OR_FOUNTAIN_RX.test(combined);
  if (!isShrineEntity) return false;

  if (
    /legendcurse|curseshrine|cursefountain|affliction|darkshrine|randomcurse|accursed|pactaltar|blighted|deceptivemirror/i.test(
      combined
    )
  ) {
    return true;
  }

  if (
    honourState &&
    (honourState.costlyAid || honourState.hasCostlyAid || /costly\s*aid/i.test(String(honourState.afflictions || '')))
  ) {
    return true;
  }
  if (/costly\s*aid|costlyaid/i.test(combined)) {
    return true;
  }

  const isHonourShrine = HONOUR_RESTORE_SHRINE_RX.test(combined) && !SAFE_BOON_SHRINE_RX.test(combined);
  if (isHonourShrine && honourState) {
    if (honourState.hasCannotRestoreHonour || honourState.cannotRestoreHonour) return true;
    if (Number.isFinite(honourState.pct) && honourState.pct >= 95) return true;
  }

  return false;
}

export function isSekhemaLever(entity) {
  const path = entityPathOf(entity);
  return /SanctumGenericLever/i.test(path);
}

function isDeadOrInactiveHazardEntity(entity) {
  if (entity.isDead === true || entity.isAlive === false || entity.isHiddenMonster === true) return true;
  const maxHp = Number(entity.healthMax);
  const curHp = Number(entity.healthCurrent);
  if (Number.isFinite(maxHp) && maxHp > 0 && Number.isFinite(curHp) && curHp <= 0) return true;
  return false;
}

function isFriendlyHazardEntity(entity) {
  return (
    entity.isFriendly === true ||
    entity.isAllied === true ||
    entity.isMine === true ||
    entity.entityType === 'MonsterFriendly' ||
    entity.entitySubtype === 'MonsterFriendly' ||
    entity.reaction === 1
  );
}

export function isSekhemaPortalHazard(entity) {
  if (!entity || isDeadOrInactiveHazardEntity(entity) || isFriendlyHazardEntity(entity)) return false;
  const path = entityPathOf(entity);
  const rname = String(entity.renderName || '');
  const combined = `${path} ${rname}`.trim();
  if (!combined) return false;
  if (/MarakethSanctumTrial[/\\]Hazards[/\\]PortalPlatform|Sanctum.*Portal[\s_-]*Platform/i.test(combined)) {
    return true;
  }
  if (
    !/PortalRitual/i.test(combined) &&
    /Sanctum/i.test(combined) &&
    /Portal/i.test(combined) &&
    (entity.isHostile === true || entity.reaction === 2)
  ) {
    return true;
  }
  return false;
}

const SEKHEMA_CRYSTAL_OR_HOURGLASS_RX =
  /deathcrystal|hourglasslethal|timetrial.*hourglass|zarokh.*hourglass|temporal.*hourglass|apparition.*hourglass|hourglass.*(?:crystal|orb|collect|trial)/i;

export function isSekhemaCrystalOrHourglass(entity) {
  if (!entity) return false;
  const path = entityPathOf(entity);
  if (!path) return false;
  return SEKHEMA_CRYSTAL_OR_HOURGLASS_RX.test(path);
}

export function isSekhemaTrapHazard(entity) {
  if (!entity || isDeadOrInactiveHazardEntity(entity) || isFriendlyHazardEntity(entity)) return false;
  const path = entityPathOf(entity);
  if (!path) return false;
  if (isSekhemaLever(entity) || isSekhemaVaultChest(entity) || isSekhemaCrystalOrHourglass(entity)) return false;
  if (/\/(Stash|Waypoint|Door|Gate|PortalExit|Transition)/i.test(path) && !/PortalPlatform/i.test(path)) {
    return false;
  }
  if (/MarakethSanctumTrial[/\\]Hazards[/\\]/i.test(path)) {
    return true;
  }
  if (/Gallows[/\\]Leagues[/\\]Sanctum[/\\]/i.test(path)) {
    if (SANCTUM_BENIGN_OBJECT_RX.test(path)) return false;
    return SANCTUM_TRAP_INDICATOR_RX.test(path);
  }
  return false;
}

export default {
  VAULT_CHEST_PRIORITY_ORDER,
  isInSekhemaTrial,
  hasGhastlyScythe,
  readHonourStruct,
  resolveSanctumHonourStruct,
  readHonourHudPct,
  getHonourState,
  readSekhemaResources,
  parseVaultChest,
  isSekhemaVaultChest,
  vaultChestPriority,
  isSekhemaShrineUnsafe,
  isSekhemaLever,
  isSekhemaPortalHazard,
  isSekhemaTrapHazard,
  resetSekhemaGuardCache,
};
