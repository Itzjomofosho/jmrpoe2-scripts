import {
  OFFSETS,
  isInGameMemorySafe,
  isUserPtr,
  r64,
  ri32,
  rf32,
  ru8,
  ru32,
  getGameUi,
  readAtlasNode,
  verifyAtlasNodeOffsets,
} from './offsets.js';
import { POE2_STAT_IDS, MAP_CONTENT_STATS, getAtlasContentTokenName } from '../generated/poe2_stat_ids.js';
import {
  ENDGAME_CONTENT_BY_ROW,
  ENDGAME_CONTENT_STAT_ROWS_BY_WEIGHT,
  isSimulacrumEndgameMapRow,
} from '../generated/endgame_map_content.js';
import { isExcludedAtlasMap } from '../generated/world_areas_db.js';
import { POE2Cache } from '../poe2_cache.js';

function isLoadingForApi(poe2Api) {
  if (poe2Api && !isInGameMemorySafe(poe2Api)) return true;
  if (!POE2Cache) return false;
  const raw = typeof POE2Cache.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() : null;
  const isLive = !raw || poe2Api === raw;
  if (isLive) {
    if (POE2Cache.inLoadingTransition === true) return true;
    const ai = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
    if (ai && (ai.isLoaded === false || ai.isValid === false)) return true;
  }
  return false;
}

export const MAP_LAYOUT_RATINGS = Object.freeze({
  'Alpine Ridge': 3,
  'Arid Plains': 1,
  Augury: 4,
  'Azmerian Ranges': 4,
  Backwash: 2,
  Bastille: 2,
  Bloodwood: 3,
  'Blooming Field': 3,
  Bluff: 2,
  'Burial Bog': 3,
  Caldera: 1,
  Canyon: 2,
  Cenotes: 3,
  Channel: 1,
  Cliffside: 6,
  Confluence: 1,
  Creek: 0,
  'Crimson Shores': 3,
  Crypt: 5,
  Decay: 4,
  Deforestation: 0,
  Deserted: 2,
  Digsite: 4,
  Epitaph: 0,
  Flotsam: 3,
  Forge: 5,
  Fortress: 3,
  'Frozen Falls': 2,
  Greenhouse: 4,
  Grimhaven: 2,
  Headland: 2,
  'Hidden Grotto': 3,
  Hive: 2,
  'Ice Cave': 6,
  'Lofty Summit': 3,
  'Lost Towers': 3,
  Marrow: 5,
  Mesa: 3,
  Mineshaft: 5,
  Mire: 4,
  'Molten Vault': 9,
  Necropolis: 2,
  Oasis: 1,
  'Ornate Chambers': 4,
  Overgrown: 1,
  Penitentiary: 1,
  Pit: 3,
  Plantation: 1,
  Port: 5,
  Ravine: 3,
  'Razed Fields': 5,
  Reservoir: 4,
  Riverhold: 3,
  Riverside: 4,
  Rockpools: 2,
  Rugosa: 6,
  Rupture: 2,
  Rustbowl: 0,
  Sanctuary: 2,
  Sandspit: 0,
  Savannah: 0,
  Seepage: 5,
  Sinkhole: 6,
  'Sinking Spire': 3,
  'Sinter Rift': 2,
  Slash: 0,
  Slick: 2,
  Snowfall: 6,
  'Spider Woods': 1,
  Spring: 3,
  'Steaming Springs': 2,
  Steppe: 0,
  Stronghold: 5,
  'Sulphuric Caverns': 5,
  Sump: 3,
  'Sun Temple': 10,
  'The Assembly': 5,
  Trenches: 5,
  'Vaal City': 4,
  'Wayward Isle': 1,
  Wetlands: 0,
  Willow: 0,
  Woodland: 1,
});

const RATINGS_LOWER = Object.freeze(
  Object.keys(MAP_LAYOUT_RATINGS).reduce((acc, k) => {
    acc[k.toLowerCase()] = MAP_LAYOUT_RATINGS[k];
    return acc;
  }, {})
);

function makeWordBoundaryKeyEntries(keys) {
  return Object.freeze(
    keys.map((key) => ({
      key,
      rx: new RegExp(`(?:^|[^a-z])${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|[^a-z])`),
    }))
  );
}

const RATINGS_KEYS_BY_LEN = Object.freeze(
  Object.keys(RATINGS_LOWER)
    .slice()
    .sort((a, b) => b.length - a.length)
);
const RATINGS_WORD_RXS = makeWordBoundaryKeyEntries(RATINGS_KEYS_BY_LEN);

const AREA_ID_ALIASES = Object.freeze({
  mapsavanna: 'Savannah',
  mapexcavation: 'Digsite',
  mapsevenwaters: 'Confluence',
  mapvaalfactory: 'The Assembly',
  mapvaalfoundry: 'Molten Vault',
  mapswamptower: 'Sinking Spire',
  mapbluff: 'Bluff',
  mapmesa: 'Mesa',
  mapalpineridge: 'Alpine Ridge',
  maplosttowers: 'Lost Towers',
});

const TOWER_AREA_IDS = new Set(['MapLostTowers', 'MapSwampTower', 'MapBluff', 'MapMesa', 'MapAlpineRidge']);

const CHANNEL_B_BIOME_INFLUENCE = Object.freeze({
  25704: 'water',
  25705: 'mountain',
  25706: 'grass',
  25707: 'forest',
  25708: 'swamp',
  25709: 'desert',
});

const STAT_ENERGIZED_LEY_LINES = 19822;
const STAT_GIVES_ATLAS_POINT = 25967;
const BREACH_CITY_BIOME_ID = 9;

function resolveAreaIdAlias(rawId) {
  const k = String(rawId || '')
    .trim()
    .toLowerCase();
  if (!k) return '';
  return Object.prototype.hasOwnProperty.call(AREA_ID_ALIASES, k) ? AREA_ID_ALIASES[k] : '';
}

export function getMapLayoutRating(name, worldAreaId = '') {
  const aliased = resolveAreaIdAlias(worldAreaId) || resolveAreaIdAlias(name);
  const clean = String(aliased || name || '')
    .trim()
    .toLowerCase();
  if (!clean) return { tier: 5, quality: 50, known: false };
  if (Object.prototype.hasOwnProperty.call(RATINGS_LOWER, clean)) {
    const tier = RATINGS_LOWER[clean];
    return { tier, quality: (10 - tier) * 10, known: true };
  }
  for (let i = 0; i < RATINGS_WORD_RXS.length; i++) {
    const entry = RATINGS_WORD_RXS[i];
    if (entry.rx.test(clean)) {
      const tier = RATINGS_LOWER[entry.key];
      return { tier, quality: (10 - tier) * 10, known: true };
    }
  }
  for (let i = 0; i < RATINGS_KEYS_BY_LEN.length; i++) {
    const k = RATINGS_KEYS_BY_LEN[i];
    if (k.length >= 5 && clean.includes(k)) {
      const tier = RATINGS_LOWER[k];
      return { tier, quality: (10 - tier) * 10, known: true };
    }
  }
  return { tier: 5, quality: 50, known: false };
}

export const ATLAS_BIOME_CATALOG = Object.freeze({
  desert: Object.freeze({
    id: 'desert',
    label: 'Desert',
    shortTag: 'DES',
    tone: 'gold',
    rgba: Object.freeze([0.95, 0.76, 0.22, 0.95]),
    note: 'Copper Citadel / Faridun Desert passives',
  }),
  forest: Object.freeze({
    id: 'forest',
    label: 'Forest',
    shortTag: 'FOR',
    tone: 'emerald',
    rgba: Object.freeze([0.22, 0.82, 0.42, 0.95]),
    note: 'Ezomyte Woods / Forest passives',
  }),
  grass: Object.freeze({
    id: 'grass',
    label: 'Grass',
    shortTag: 'GRS',
    tone: 'ok',
    rgba: Object.freeze([0.56, 0.88, 0.24, 0.95]),
    note: 'Iron Citadel / Grassland passives',
  }),
  swamp: Object.freeze({
    id: 'swamp',
    label: 'Swamp',
    shortTag: 'SWP',
    tone: 'violet',
    rgba: Object.freeze([0.72, 0.42, 0.96, 0.95]),
    note: 'Swamp / Bog monster pack passives',
  }),
  mountain: Object.freeze({
    id: 'mountain',
    label: 'Mountain',
    shortTag: 'MTN',
    tone: 'secondary',
    rgba: Object.freeze([0.68, 0.76, 0.86, 0.95]),
    note: 'Alpine / Cavern Mountain passives',
  }),
  water: Object.freeze({
    id: 'water',
    label: 'Water',
    shortTag: 'WAT',
    tone: 'cyan',
    rgba: Object.freeze([0.24, 0.78, 0.98, 0.95]),
    note: 'Coastal / River Water passives',
  }),
  vaal: Object.freeze({
    id: 'vaal',
    label: 'Vaal / Citadel',
    shortTag: 'VAL',
    tone: 'crimson',
    rgba: Object.freeze([0.96, 0.34, 0.42, 0.95]),
    note: 'Stone Citadel / Vaal & Ruin passives',
  }),
});

const MAP_BIOME_MAP_RAW = Object.freeze({
  savannah: 'desert',
  'arid plains': 'desert',
  oasis: 'desert',
  deserted: 'desert',
  sandspit: 'desert',
  rustbowl: 'desert',
  mesa: 'desert',
  canyon: 'desert',
  'sun temple': 'desert',
  bastille: 'desert',
  'sinking spire': 'desert',
  'copper citadel': 'desert',
  woodland: 'forest',
  bloodwood: 'forest',
  'spider woods': 'forest',
  willow: 'forest',
  deforestation: 'forest',
  inferno: 'forest',
  greenhouse: 'forest',
  overgrown: 'forest',
  plantation: 'forest',
  'blooming field': 'grass',
  steppe: 'grass',
  creek: 'grass',
  'razed fields': 'grass',
  headland: 'grass',
  grimhaven: 'grass',
  'wayward isle': 'grass',
  penitentiary: 'grass',
  epitaph: 'grass',
  'iron citadel': 'grass',
  mire: 'swamp',
  'burial bog': 'swamp',
  wetlands: 'swamp',
  backwash: 'swamp',
  sump: 'swamp',
  decay: 'swamp',
  seepage: 'swamp',
  cenotes: 'swamp',
  augury: 'swamp',
  marrow: 'swamp',
  'alpine ridge': 'mountain',
  cliffside: 'mountain',
  'lofty summit': 'mountain',
  'frozen falls': 'mountain',
  snowfall: 'mountain',
  'ice cave': 'mountain',
  caldera: 'mountain',
  ravine: 'mountain',
  mineshaft: 'mountain',
  forge: 'mountain',
  'sulphuric caverns': 'mountain',
  'molten vault': 'mountain',
  'azmerian ranges': 'mountain',
  'hidden grotto': 'mountain',
  sinkhole: 'mountain',
  pit: 'mountain',
  'crimson shores': 'water',
  'steaming springs': 'water',
  spring: 'water',
  rockpools: 'water',
  flotsam: 'water',
  channel: 'water',
  confluence: 'water',
  port: 'water',
  reservoir: 'water',
  riverhold: 'water',
  riverside: 'water',
  bluff: 'water',
  slick: 'water',
  'sinter rift': 'water',
  rupture: 'water',
  rugosa: 'water',
  'vaal city': 'vaal',
  'vaal factory': 'vaal',
  'the assembly': 'vaal',
  sanctuary: 'vaal',
  'ornate chambers': 'vaal',
  fortress: 'vaal',
  stronghold: 'vaal',
  necropolis: 'vaal',
  crypt: 'vaal',
  trenches: 'vaal',
  digsite: 'vaal',
  hive: 'vaal',
  'lost towers': 'vaal',
  'stone citadel': 'vaal',
  'burning monolith': 'vaal',
});

const BIOME_KEYS_BY_LEN = Object.freeze(
  Object.keys(MAP_BIOME_MAP_RAW)
    .slice()
    .sort((a, b) => b.length - a.length)
);
const BIOME_WORD_RXS = makeWordBoundaryKeyEntries(BIOME_KEYS_BY_LEN);

const NUMERIC_BIOME_FALLBACK = Object.freeze([
  'water',
  'mountain',
  'grass',
  'forest',
  'swamp',
  'desert',
  'grass',
  'desert',
  'vaal',
  'vaal',
  'water',
  'water',
  'grass',
  'forest',
  'desert',
  'forest',
]);
const BIOME_CLASSIFY_CACHE = new Map();
const MAX_BIOME_CACHE = 2048;

function _lookupExactBiomeName(raw) {
  if (!raw) return null;
  const k = String(raw).trim().toLowerCase();
  if (!k) return null;
  if (Object.prototype.hasOwnProperty.call(MAP_BIOME_MAP_RAW, k)) {
    return ATLAS_BIOME_CATALOG[MAP_BIOME_MAP_RAW[k]];
  }
  return null;
}

export function classifyNodeBiome(nodeOrName) {
  const isStr = typeof nodeOrName === 'string';
  const areaIdRaw = isStr ? '' : String(nodeOrName?.worldAreaId || '');
  const aliasedName = resolveAreaIdAlias(areaIdRaw) || (isStr ? resolveAreaIdAlias(nodeOrName) : '');
  const shortRaw = isStr ? aliasedName || nodeOrName : aliasedName || String(nodeOrName?.shortName || '');
  const fullRaw = isStr ? '' : String(nodeOrName?.fullName || '');
  const nameRaw = isStr ? '' : String(nodeOrName?.name || '');
  const numId = !isStr && nodeOrName ? Number(nodeOrName.biomeId) : NaN;
  const numKey = Number.isInteger(numId) && numId >= 0 && numId < NUMERIC_BIOME_FALLBACK.length ? numId : -1;
  const cacheKey = `${areaIdRaw.trim().toLowerCase()}|${shortRaw.trim().toLowerCase()}|${fullRaw.trim().toLowerCase()}|${nameRaw.trim().toLowerCase()}|${numKey}`;

  if (BIOME_CLASSIFY_CACHE.has(cacheKey)) {
    return BIOME_CLASSIFY_CACHE.get(cacheKey);
  }

  let resolved =
    _lookupExactBiomeName(shortRaw) || _lookupExactBiomeName(fullRaw) || _lookupExactBiomeName(nameRaw) || null;

  if (!resolved) {
    const clean = `${shortRaw} ${fullRaw} ${nameRaw}`.trim().toLowerCase();
    if (clean) {
      if (Object.prototype.hasOwnProperty.call(MAP_BIOME_MAP_RAW, clean)) {
        resolved = ATLAS_BIOME_CATALOG[MAP_BIOME_MAP_RAW[clean]];
      }
      if (!resolved) {
        for (let i = 0; i < BIOME_WORD_RXS.length; i++) {
          const entry = BIOME_WORD_RXS[i];
          if (entry.rx.test(clean)) {
            resolved = ATLAS_BIOME_CATALOG[MAP_BIOME_MAP_RAW[entry.key]];
            break;
          }
        }
      }
      if (!resolved) {
        for (let i = 0; i < BIOME_KEYS_BY_LEN.length; i++) {
          const k = BIOME_KEYS_BY_LEN[i];
          if (k.length >= 5 && clean.includes(k)) {
            resolved = ATLAS_BIOME_CATALOG[MAP_BIOME_MAP_RAW[k]];
            break;
          }
        }
      }
    }
  }

  if (!resolved && numKey >= 0) {
    resolved = ATLAS_BIOME_CATALOG[NUMERIC_BIOME_FALLBACK[numKey]];
  }

  if (BIOME_CLASSIFY_CACHE.size >= MAX_BIOME_CACHE) {
    BIOME_CLASSIFY_CACHE.clear();
  }
  BIOME_CLASSIFY_CACHE.set(cacheKey, resolved);
  return resolved;
}

export function summarizeAtlasBiomes(nodes, opts = null) {
  const openOnly = Boolean(opts && opts.openOnly);
  const counts = {
    desert: 0,
    forest: 0,
    grass: 0,
    swamp: 0,
    mountain: 0,
    water: 0,
    vaal: 0,
    unknown: 0,
  };
  let total = 0;
  const list = Array.isArray(nodes) ? nodes : [];
  for (let i = 0; i < list.length; i++) {
    const n = list[i];
    if (!n || n.isNonMapWidget) continue;
    if (openOnly && (n.isCompleted || n.isFailed)) continue;
    total++;
    const b = Object.prototype.hasOwnProperty.call(n, 'biome') ? n.biome : classifyNodeBiome(n);
    if (b && Object.prototype.hasOwnProperty.call(counts, b.id)) {
      counts[b.id]++;
    } else {
      counts.unknown++;
    }
  }
  let richestBiome = null;
  let maxCount = 0;
  const biomeIds = ['desert', 'water', 'forest', 'grass', 'swamp', 'mountain', 'vaal'];
  for (let i = 0; i < biomeIds.length; i++) {
    const id = biomeIds[i];
    if (counts[id] > maxCount) {
      maxCount = counts[id];
      richestBiome = ATLAS_BIOME_CATALOG[id];
    }
  }
  return { total, counts, richestBiome };
}

const STAT_ID_SETS = Object.freeze({
  delirium: new Set(MAP_CONTENT_STATS.DELIRIUM),
  abyss: new Set(MAP_CONTENT_STATS.ABYSS),
  ritual: new Set(MAP_CONTENT_STATS.RITUAL),
  incursion: new Set(MAP_CONTENT_STATS.INCURSION),
  breach: new Set(MAP_CONTENT_STATS.BREACH),
  expedition: new Set(MAP_CONTENT_STATS.EXPEDITION),
  irradiated: new Set(MAP_CONTENT_STATS.IRRADIATED),
  boss: new Set(MAP_CONTENT_STATS.POWERFUL_BOSS),
});

const DELIRIUM_MIRROR_STAT_IDS = new Set([
  POE2_STAT_IDS.DELIRIUM_MIRROR,
  POE2_STAT_IDS.DELIRIUM_EXTRA,
  POE2_STAT_IDS.DELIRIUM_GRAND_MIRROR,
]);

const UI_VIS_MASK = 1 << OFFSETS.UI.VisibleBit;
const UI_FLAGS_MASK = ~UI_VIS_MASK >>> 0;
const COMPLETED_BRIDGE_COST = 0.0001;
const COORD_KEY_BIAS = 0x400000;
const COORD_KEY_SPAN = 0x800000;

let _atlasCachePanelAddr = 0;
let _atlasCacheApi = null;
let _atlasVerifiedOffsetsCache = null;
const _atlasNodeMetaCache = new Map();
let _oceanButtonsCache = { panelAddr: 0, childCount: -1, api: null, buttons: [] };

export function clearAtlasGraphCache() {
  _atlasCachePanelAddr = 0;
  _atlasCacheApi = null;
  _atlasVerifiedOffsetsCache = null;
  _atlasNodeMetaCache.clear();
  _oceanButtonsCache = { panelAddr: 0, childCount: -1, api: null, buttons: [] };
}

function coordKey(x, y) {
  if (Math.abs(x) < COORD_KEY_BIAS && Math.abs(y) < COORD_KEY_BIAS) {
    return (x + COORD_KEY_BIAS) * COORD_KEY_SPAN + (y + COORD_KEY_BIAS);
  }
  return `${x},${y}`;
}

function hasAnyStat(stats, set) {
  for (let i = 0; i < stats.length; i++) {
    if (set.has(stats[i].statId)) return true;
  }
  return false;
}

function classifyAtlasWidgetFlags(poe2Api, nodeAddr) {
  const out = { isPlayerMarker: false, isMistNode: false, isMapNode: false, flags: 0, isLegacyVtableTag: false };
  if (!poe2Api || !isUserPtr(nodeAddr)) return out;
  const mapTag = ((OFFSETS.ATLAS_NODE.MapNodeFlagsTag ?? 0x542ef3) & UI_FLAGS_MASK) >>> 0;
  const mistTag = ((OFFSETS.ATLAS_NODE.MistFlagsTag ?? OFFSETS.ATLAS_NODE.MistVtableTag) & UI_FLAGS_MASK) >>> 0;
  const markerTag =
    ((OFFSETS.ATLAS_NODE.PlayerMarkerFlagsTag ?? OFFSETS.ATLAS_NODE.PlayerMarkerTag) & UI_FLAGS_MASK) >>> 0;

  const flags = ru32(poe2Api, nodeAddr + OFFSETS.UI.Flags);
  if (flags !== null && flags !== 0) {
    out.flags = flags >>> 0;
    const masked = (flags & UI_FLAGS_MASK) >>> 0;
    if (masked === markerTag) {
      out.isPlayerMarker = true;
      return out;
    }
    if (masked === mistTag) {
      out.isMistNode = true;
      return out;
    }
    if (masked === mapTag) {
      out.isMapNode = true;
      return out;
    }
  }

  const vt = r64(poe2Api, nodeAddr);
  if (isUserPtr(vt)) {
    const lo24 = vt & 0xffffff;
    if (lo24 === OFFSETS.ATLAS_NODE.PlayerMarkerTag) {
      out.isPlayerMarker = true;
      out.isLegacyVtableTag = true;
    } else if (lo24 === OFFSETS.ATLAS_NODE.MistVtableTag) {
      out.isMistNode = true;
      out.isLegacyVtableTag = true;
    }
  }
  return out;
}

function decodeNodeStatus(decoded, rawNode) {
  const statusByte =
    decoded && decoded.statusByte !== null
      ? decoded.statusByte
      : typeof rawNode.stateFlags === 'number'
        ? rawNode.stateFlags
        : 0xff;
  const isUnset = statusByte === null || statusByte === 0xff;
  const bossBit = OFFSETS.ATLAS_NODE.StatusBossBit ?? 0x10;
  return {
    statusByte,
    isUnset,
    isFailed: !isUnset && (statusByte & 0x04) !== 0,
    isCompleted: !isUnset && (statusByte & 0x02) !== 0,
    isSelectable: !isUnset && (statusByte & 0x07) === 0x01,
    hasBossBit: !isUnset && (statusByte & bossBit) !== 0,
  };
}

function decodeNodeDelirium(channelBStats) {
  if (!hasAnyStat(channelBStats, STAT_ID_SETS.delirium)) return null;
  let fogEntry = null;
  for (let i = 0; i < channelBStats.length; i++) {
    if (channelBStats[i].statId === POE2_STAT_IDS.DELIRIUM_FOG) {
      fogEntry = channelBStats[i];
      break;
    }
  }
  const fogRaw = fogEntry ? fogEntry.value >>> 0 : 0;
  const fogPct = fogEntry ? (fogRaw > 2000 ? fogRaw >>> 6 : fogRaw) : 0;
  const fogBank = fogEntry ? fogRaw & 0x3f : -1;
  return { mirror: true, fogPct, fogBank };
}

function collectNodeMechanics(channelBStats, delirium) {
  const mechanics = [];
  if (delirium) mechanics.push('Delirium');
  if (hasAnyStat(channelBStats, STAT_ID_SETS.ritual)) mechanics.push('Ritual');
  if (hasAnyStat(channelBStats, STAT_ID_SETS.breach)) mechanics.push('Breach');
  if (hasAnyStat(channelBStats, STAT_ID_SETS.abyss)) mechanics.push('Abyss');
  if (hasAnyStat(channelBStats, STAT_ID_SETS.incursion)) mechanics.push('Vaal Beacons');
  if (hasAnyStat(channelBStats, STAT_ID_SETS.expedition)) mechanics.push('Expedition');
  if (hasAnyStat(channelBStats, STAT_ID_SETS.irradiated)) mechanics.push('Irradiated');
  if (hasAnyStat(channelBStats, STAT_ID_SETS.boss)) mechanics.push('Powerful Map Boss');
  return mechanics;
}

export function nameAtlasContentTokens(channelBStats) {
  if (!Array.isArray(channelBStats) || channelBStats.length === 0) return [];
  const left = new Map();
  for (let i = 0; i < channelBStats.length; i++) {
    const st = channelBStats[i];
    if (!st) continue;
    const id = Number(st.statId) & 0xffff;
    const mag = Math.max(Number(st.value) || 0, 1);
    left.set(id, (left.get(id) || 0) + mag);
  }

  const want = (row, k) => (k < row.values.length && row.values[k] > 1 ? row.values[k] : 1);
  const rowsOf = new Map();
  for (let rIdx = 0; rIdx < ENDGAME_CONTENT_STAT_ROWS_BY_WEIGHT.length; rIdx++) {
    const row = ENDGAME_CONTENT_STAT_ROWS_BY_WEIGHT[rIdx];
    let ok = row.stats.length > 0;
    for (let k = 0; k < row.stats.length; k++) {
      const sid = row.stats[k] & 0xffff;
      if ((left.get(sid) || 0) < want(row, k)) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    for (let k = 0; k < row.stats.length; k++) {
      const sid = row.stats[k] & 0xffff;
      left.set(sid, (left.get(sid) || 0) - want(row, k));
      let arr = rowsOf.get(sid);
      if (!arr) {
        arr = [];
        rowsOf.set(sid, arr);
      }
      arr.push(row.name);
    }
  }

  const out = [];
  const seen = new Set();
  const add = (label) => {
    if (!label) return;
    const low = String(label).toLowerCase();
    if (!seen.has(low)) {
      seen.add(low);
      out.push(String(label));
    }
  };

  for (let i = 0; i < channelBStats.length; i++) {
    const st = channelBStats[i];
    if (!st) continue;
    const id = Number(st.statId) & 0xffff;
    if (id === POE2_STAT_IDS.OVERRIDE_MAP_TYPE) {
      if (isSimulacrumEndgameMapRow(Number(st.value))) {
        add('Simulacrum');
      } else {
        add(getAtlasContentTokenName(id));
      }
      continue;
    }
    const matched = rowsOf.get(id);
    if (matched && matched.length > 0) {
      for (let j = 0; j < matched.length; j++) add(matched[j]);
    } else {
      add(getAtlasContentTokenName(id));
    }
  }
  return out;
}

function collectNodeTokensAndTraits(channelBStats, channelAContent) {
  const contentTraits = new Array(channelAContent.length);
  for (let i = 0; i < channelAContent.length; i++) {
    const rowIdx = channelAContent[i];
    const row = ENDGAME_CONTENT_BY_ROW[rowIdx];
    contentTraits[i] = row ? row.name : `#${rowIdx}`;
  }
  const tokenLabels = nameAtlasContentTokens(channelBStats);
  return { contentTraits, tokenLabels };
}

function scanChannelBFlags(channelBStats, isFortressTowerRow) {
  const secondaryBiomes = [];
  let hasEnergizedLeyLines = false;
  let givesAtlasPoint = Boolean(isFortressTowerRow);
  let overrideMapRowIdx = -1;
  for (let i = 0; i < channelBStats.length; i++) {
    const sid = channelBStats[i].statId;
    if (Object.prototype.hasOwnProperty.call(CHANNEL_B_BIOME_INFLUENCE, sid)) {
      const bTag = CHANNEL_B_BIOME_INFLUENCE[sid];
      if (!secondaryBiomes.includes(bTag)) secondaryBiomes.push(bTag);
    } else if (sid === STAT_ENERGIZED_LEY_LINES) {
      hasEnergizedLeyLines = true;
    } else if (sid === STAT_GIVES_ATLAS_POINT) {
      givesAtlasPoint = true;
    } else if (sid === POE2_STAT_IDS.OVERRIDE_MAP_TYPE) {
      const ov = Number(channelBStats[i].value);
      if (Number.isInteger(ov) && ov >= 0) overrideMapRowIdx = ov;
    }
  }
  const hasMapTypeOverride = overrideMapRowIdx >= 0;
  const isSimulacrumOverride = hasMapTypeOverride && isSimulacrumEndgameMapRow(overrideMapRowIdx);
  return {
    secondaryBiomes,
    hasEnergizedLeyLines,
    givesAtlasPoint,
    overrideMapRowIdx,
    hasMapTypeOverride,
    isSimulacrumOverride,
  };
}

const EMPTY_WIDGET_CLS = Object.freeze({
  isPlayerMarker: false,
  isMistNode: false,
  isMapNode: false,
  flags: 0,
  isLegacyVtableTag: false,
});

function readNodeDetailsCached(poe2Api, addr, preDecoded, useNodeCache) {
  if (!isUserPtr(addr)) {
    return { widgetCls: EMPTY_WIDGET_CLS, decoded: preDecoded };
  }
  const cached = useNodeCache && preDecoded === null ? _atlasNodeMetaCache.get(addr) : null;
  if (cached) {
    const curStatus = ru8(poe2Api, addr + OFFSETS.ATLAS_NODE.StatusByte);
    const curBFirst = r64(poe2Api, addr + OFFSETS.ATLAS_NODE.ChannelBFirst);
    const curBLast = r64(poe2Api, addr + OFFSETS.ATLAS_NODE.ChannelBLast);
    if (curStatus === cached.statusByte && curBFirst === cached.chBFirst && curBLast === cached.chBLast) {
      return { widgetCls: cached.widgetCls, decoded: cached.decoded };
    }
    const widgetCls = classifyAtlasWidgetFlags(poe2Api, addr);
    const decoded = readAtlasNode(poe2Api, addr);
    _atlasNodeMetaCache.set(addr, {
      widgetCls,
      decoded,
      statusByte: decoded ? decoded.statusByte : curStatus,
      chBFirst: curBFirst,
      chBLast: curBLast,
    });
    return { widgetCls, decoded };
  }
  const widgetCls = classifyAtlasWidgetFlags(poe2Api, addr);
  const decoded = preDecoded !== null ? preDecoded : readAtlasNode(poe2Api, addr);
  if (useNodeCache) {
    const chBFirst = r64(poe2Api, addr + OFFSETS.ATLAS_NODE.ChannelBFirst);
    const chBLast = r64(poe2Api, addr + OFFSETS.ATLAS_NODE.ChannelBLast);
    _atlasNodeMetaCache.set(addr, {
      widgetCls,
      decoded,
      statusByte: decoded ? decoded.statusByte : null,
      chBFirst,
      chBLast,
    });
  }
  return { widgetCls, decoded };
}

function decodeNodeDetails(poe2Api, rawNode, index, preDecoded = null, useNodeCache = false) {
  const raw = rawNode || {};
  const addr = raw.address ? Math.floor(raw.address) : 0;
  const { widgetCls, decoded } = readNodeDetailsCached(poe2Api, addr, preDecoded, useNodeCache);

  const st = decodeNodeStatus(decoded, raw);
  const gridX =
    decoded && Number.isFinite(decoded.gridX) ? decoded.gridX : Number.isFinite(raw.activationX) ? raw.activationX : 0;
  const gridY =
    decoded && Number.isFinite(decoded.gridY) ? decoded.gridY : Number.isFinite(raw.activationY) ? raw.activationY : 0;

  const channelBStats = decoded ? decoded.channelBStats : [];
  const channelAContent = decoded ? decoded.channelAContent : [];
  const { contentTraits, tokenLabels } = collectNodeTokensAndTraits(channelBStats, channelAContent);
  const delirium = decodeNodeDelirium(channelBStats);
  const mechanics = collectNodeMechanics(channelBStats, delirium);

  const shortName = raw.shortName || '';
  const fullName = raw.fullName || '';
  const worldAreaId = (decoded && decoded.worldAreaId) || raw.worldAreaRef || '';
  if ((st.hasBossBit || /^ExpeditionSubArea/i.test(worldAreaId)) && !mechanics.includes('Powerful Map Boss')) {
    mechanics.push('Powerful Map Boss');
  }
  if (/^ExpeditionLogbook/i.test(worldAreaId) && !mechanics.includes('Expedition')) {
    mechanics.push('Expedition');
  }
  const contentSet = decoded ? decoded.contentSet : null;
  const rawSpecCat = decoded && Number.isFinite(decoded.specialCategoryId) ? decoded.specialCategoryId : 0;
  const specialCategoryId = rawSpecCat >= 0 && rawSpecCat <= 32 ? rawSpecCat : 0;
  const isLogbook = Boolean(decoded && decoded.isLogbook);

  const isFortressTowerRow = channelAContent.includes(109);
  const isCitadel = /citadel/i.test(`${worldAreaId} ${shortName} ${fullName} ${contentSet || ''}`);
  const isTower =
    isFortressTowerRow ||
    TOWER_AREA_IDS.has(worldAreaId) ||
    /^MapPrecursorTower/i.test(worldAreaId) ||
    /tower/i.test(contentSet || '') ||
    contentTraits.some((t) => /tower/i.test(String(t)));
  const isNonMapWidget =
    widgetCls.isPlayerMarker ||
    (widgetCls.isMistNode && st.isUnset) ||
    (!shortName && !fullName && !worldAreaId && st.isUnset);
  const layout = getMapLayoutRating(shortName || fullName, worldAreaId);
  const {
    secondaryBiomes,
    hasEnergizedLeyLines,
    givesAtlasPoint,
    overrideMapRowIdx,
    hasMapTypeOverride,
    isSimulacrumOverride,
  } = scanChannelBFlags(channelBStats, isFortressTowerRow);
  if (isSimulacrumOverride) {
    mechanics.push('Simulacrum');
  }

  const excluded = isExcludedAtlasMap({
    specialCategoryId,
    areaId: worldAreaId,
    areaName: shortName || fullName,
    isTower,
    isUniqueMap: /unique/i.test(contentSet || ''),
  });

  const primaryBiome =
    classifyNodeBiome({ worldAreaId, shortName, fullName, biomeId: decoded ? decoded.biomeId : null }) ||
    (secondaryBiomes.length > 0 ? ATLAS_BIOME_CATALOG[secondaryBiomes[0]] : null);

  return {
    index,
    raw,
    address: addr,
    isVisible: Boolean(raw.isVisible),
    screenX: Number.isFinite(raw.screenX) ? raw.screenX : 0,
    screenY: Number.isFinite(raw.screenY) ? raw.screenY : 0,
    zoomX: Number.isFinite(raw.zoomX) && raw.zoomX > 0 ? raw.zoomX : 1,
    shortName,
    fullName,
    worldAreaId,
    contentSet,
    specialCategoryId,
    isLogbook,
    isCitadel,
    isTower,
    isMistNode: widgetCls.isMistNode,
    isCurrent: false,
    hasBossBit: st.hasBossBit,
    hasMapTypeOverride,
    overrideMapRowIdx,
    isSimulacrumOverride,
    hasEnergizedLeyLines,
    givesAtlasPoint,
    secondaryBiomes,
    isNonMapWidget,
    isNormalMap: !isNonMapWidget && !isLogbook && specialCategoryId === 0 && !excluded,
    gridX,
    gridY,
    biomeId: decoded ? decoded.biomeId : null,
    biome: primaryBiome,
    statusByte: st.statusByte,
    isUnset: st.isUnset,
    isFailed: st.isFailed,
    isCompleted: st.isCompleted,
    isSelectable: st.isSelectable,
    channelBStats,
    channelAContent,
    contentTraits,
    mechanics,
    tokenLabels,
    delirium,
    layoutTier: layout.tier,
    layoutQuality: layout.quality,
    neighbors: Array.isArray(raw.neighbors) ? raw.neighbors.slice() : [],
  };
}

function checkAtlasStatsCanary(nodes) {
  let withChB = 0;
  let anyKnown = false;
  for (let i = 0; i < nodes.length; i++) {
    const chB = nodes[i].channelBStats;
    if (!chB || chB.length === 0) continue;
    withChB++;
    if (nodes[i].mechanics.length > 0 || nodes[i].tokenLabels.length > 0) {
      anyKnown = true;
    }
    let hasFog = false;
    for (let j = 0; j < chB.length; j++) {
      if (chB[j].statId === POE2_STAT_IDS.DELIRIUM_FOG) {
        hasFog = true;
        break;
      }
    }
    if (hasFog && !hasAnyStat(chB, DELIRIUM_MIRROR_STAT_IDS)) {
      return `Delirium fog stat ${POE2_STAT_IDS.DELIRIUM_FOG} without mirror stat`;
    }
  }
  if (withChB > 100 && !anyKnown) {
    return 'No node carries any known PoE2 1.0 mechanic stat (possible Stats.dat shift)';
  }
  return '';
}

function hasValidVectorSpan(poe2Api, vecAddr, stride, maxCount) {
  const first = r64(poe2Api, vecAddr);
  const last = r64(poe2Api, vecAddr + 8);
  if (!isUserPtr(first) || !isUserPtr(last) || last <= first) return false;
  const span = last - first;
  return span % stride === 0 && span <= maxCount * stride;
}

function isLikelyAtlasPanel(poe2Api, addr) {
  if (!poe2Api || !isUserPtr(addr)) return false;
  if (
    hasValidVectorSpan(
      poe2Api,
      addr + OFFSETS.ATLAS_PANEL.ConnectionsVector,
      OFFSETS.ATLAS_PANEL.ConnectionStride,
      16384
    )
  ) {
    return true;
  }
  if (
    hasValidVectorSpan(poe2Api, addr + OFFSETS.ATLAS_PANEL.CandTableBegin, OFFSETS.ATLAS_PANEL.CandTableStride, 65536)
  ) {
    return true;
  }
  const lineMode = ru8(poe2Api, addr + OFFSETS.ATLAS_PANEL.LineMode);
  if (lineMode === 6) {
    if (
      hasValidVectorSpan(poe2Api, addr + OFFSETS.ATLAS_PANEL.CommittedVec, 8, 64) ||
      hasValidVectorSpan(poe2Api, addr + OFFSETS.ATLAS_PANEL.PendingVec, 8, 64)
    ) {
      return true;
    }
  }
  return false;
}

function getUiChildAt(poe2Api, parentAddr, childIdx) {
  if (!isUserPtr(parentAddr) || childIdx < 0) return 0;
  const first = r64(poe2Api, parentAddr + OFFSETS.UI.ChildrenFirst);
  const last = r64(poe2Api, parentAddr + OFFSETS.UI.ChildrenLast);
  if (!isUserPtr(first) || !isUserPtr(last) || last <= first) return 0;
  const span = last - first;
  if (span % 8 !== 0 || span > 8192 * 8) return 0;
  const count = span / 8;
  if (childIdx >= count) return 0;
  const child = r64(poe2Api, first + childIdx * 8);
  return isUserPtr(child) ? child : 0;
}

function probePanelFromParentDiagnostic(poe2Api) {
  if (typeof poe2Api.probeAtlasParent !== 'function') return { validated: 0, fallback: 0 };
  let probed;
  try {
    probed = poe2Api.probeAtlasParent();
  } catch (_) {
    probed = null;
  }
  if (!probed || typeof probed !== 'object') return { validated: 0, fallback: 0 };
  const keys = [
    'panelAddress',
    'panelAddr',
    'atlasPanel',
    'parentAddress',
    'parentAddr',
    'address',
    'parent',
    'grandParent',
    'root',
  ];
  let fallback = 0;
  for (let i = 0; i < keys.length; i++) {
    const val = Number(probed[keys[i]]);
    if (!isUserPtr(val)) continue;
    if (isLikelyAtlasPanel(poe2Api, val)) return { validated: val, fallback: 0 };
    if (!fallback && i < 3) fallback = val;
  }
  return { validated: 0, fallback };
}

function probePanelFromNodeAncestors(poe2Api, rawNodes) {
  if (!Array.isArray(rawNodes) || rawNodes.length === 0) return 0;
  const visited = new Set();
  let sampled = 0;
  for (let i = 0; i < rawNodes.length && sampled < 3; i++) {
    const raw = rawNodes[i];
    if (!raw || !isUserPtr(raw.address)) continue;
    sampled++;
    let cur = r64(poe2Api, raw.address + OFFSETS.UI.Parent);
    for (let depth = 0; depth < 6 && isUserPtr(cur); depth++) {
      if (visited.has(cur)) break;
      visited.add(cur);
      if (isLikelyAtlasPanel(poe2Api, cur)) return cur;
      cur = r64(poe2Api, cur + OFFSETS.UI.Parent);
    }
  }
  return 0;
}

function probePanelFromGameUi(poe2Api) {
  const root = getGameUi(poe2Api);
  if (!isUserPtr(root)) return 0;

  const candidates = [];
  const c23 = getUiChildAt(poe2Api, root, 23);
  if (isUserPtr(c23)) candidates.push(c23);
  const c1 = getUiChildAt(poe2Api, root, 1);
  if (isUserPtr(c1)) {
    const c1_22 = getUiChildAt(poe2Api, c1, 22);
    if (isUserPtr(c1_22)) candidates.push(c1_22);
  }

  for (let i = 0; i < candidates.length; i++) {
    const cand = candidates[i];
    if (isLikelyAtlasPanel(poe2Api, cand)) return cand;
    const first = r64(poe2Api, cand + OFFSETS.UI.ChildrenFirst);
    const last = r64(poe2Api, cand + OFFSETS.UI.ChildrenLast);
    if (!isUserPtr(first) || !isUserPtr(last) || last <= first) continue;
    const span = last - first;
    if (span % 8 !== 0 || span > 8192 * 8) continue;
    const count = Math.min(32, span / 8);
    for (let j = 0; j < count; j++) {
      const sub = r64(poe2Api, first + j * 8);
      if (isLikelyAtlasPanel(poe2Api, sub)) return sub;
    }
  }
  return 0;
}

export function resolveAtlasPanelAddr(poe2Api, atlas = null, rawNodes = null) {
  if (!poe2Api || isLoadingForApi(poe2Api)) return 0;
  if (atlas) {
    if (isUserPtr(atlas.panelAddress)) return atlas.panelAddress;
    if (isUserPtr(atlas.panelAddr)) return atlas.panelAddr;
  }

  const fromProbe = probePanelFromParentDiagnostic(poe2Api);
  if (isUserPtr(fromProbe.validated)) return fromProbe.validated;

  const nodesList = Array.isArray(rawNodes) ? rawNodes : atlas && Array.isArray(atlas.nodes) ? atlas.nodes : null;
  const fromAncestors = probePanelFromNodeAncestors(poe2Api, nodesList);
  if (isUserPtr(fromAncestors)) return fromAncestors;

  const fromGameUi = probePanelFromGameUi(poe2Api);
  if (isUserPtr(fromGameUi)) return fromGameUi;

  return isUserPtr(fromProbe.fallback) ? fromProbe.fallback : 0;
}

function readPanelConnections(poe2Api, panelAddr, nodes) {
  if (!poe2Api || isLoadingForApi(poe2Api) || !isUserPtr(panelAddr) || !Array.isArray(nodes) || nodes.length === 0) {
    return [];
  }
  const vecAddr = panelAddr + OFFSETS.ATLAS_PANEL.ConnectionsVector;
  const first = r64(poe2Api, vecAddr);
  const last = r64(poe2Api, vecAddr + 8);
  const stride = OFFSETS.ATLAS_PANEL.ConnectionStride;
  if (!isUserPtr(first) || !isUserPtr(last) || last <= first) return [];
  const span = last - first;
  if (span % stride !== 0 || span > 16384 * stride) return [];

  const byCoord = new Map();
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (n.isNonMapWidget) continue;
    if (n.gridX === 0 && n.gridY === 0 && n.isUnset) continue;
    const key = coordKey(n.gridX, n.gridY);
    if (!byCoord.has(key)) byCoord.set(key, i);
  }

  const pairs = [];
  const count = Math.floor(span / stride);
  const BATCH_ENTRIES = 256;
  const rawLive = typeof POE2Cache?.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() : null;
  const isLiveRaw = !rawLive || poe2Api === rawLive;
  const readChunkBuf = (addr, len) => {
    if (isLiveRaw && typeof Memory !== 'undefined' && typeof Memory?.read === 'function') {
      try {
        const b = Memory.read(addr, len);
        if (b && b.byteLength >= len) return b;
      } catch (_) {}
    }
    return null;
  };
  let idx = 0;
  while (idx < count) {
    const chunkEntries = Math.min(BATCH_ENTRIES, count - idx);
    const chunkAddr = first + idx * stride;
    const buf = readChunkBuf(chunkAddr, chunkEntries * stride);
    if (buf) {
      const dv = ArrayBuffer.isView(buf) ? new DataView(buf.buffer, buf.byteOffset, buf.byteLength) : new DataView(buf);
      for (let e = 0; e < chunkEntries; e++) {
        const off = e * stride;
        const sx = dv.getInt32(off + 4, true);
        const sy = dv.getInt32(off + 8, true);
        const dx = dv.getInt32(off + 12, true);
        const dy = dv.getInt32(off + 16, true);
        const a = byCoord.get(coordKey(sx, sy));
        const b = byCoord.get(coordKey(dx, dy));
        if (a !== undefined && b !== undefined && a !== b) {
          pairs.push([a, b]);
        }
      }
    } else {
      for (let e = 0; e < chunkEntries; e++) {
        const base = chunkAddr + e * stride;
        const sx = ri32(poe2Api, base + 4);
        const sy = ri32(poe2Api, base + 8);
        const dx = ri32(poe2Api, base + 12);
        const dy = ri32(poe2Api, base + 16);
        if (sx === null || sy === null || dx === null || dy === null) continue;
        const a = byCoord.get(coordKey(sx, sy));
        const b = byCoord.get(coordKey(dx, dy));
        if (a !== undefined && b !== undefined && a !== b) {
          pairs.push([a, b]);
        }
      }
    }
    idx += chunkEntries;
  }
  return pairs;
}

function readUiElementCenter(poe2Api, elemAddr) {
  if (!poe2Api || !isUserPtr(elemAddr)) return null;
  const relOff = OFFSETS.UI.RelativePos ?? 0x100;
  const sizeOff = OFFSETS.UI.Size ?? 0x270;
  const px = rf32(poe2Api, elemAddr + relOff);
  const py = rf32(poe2Api, elemAddr + relOff + 4);
  const sw = rf32(poe2Api, elemAddr + sizeOff);
  const sh = rf32(poe2Api, elemAddr + sizeOff + 4);
  if (
    px === null ||
    py === null ||
    sw === null ||
    sh === null ||
    !Number.isFinite(px) ||
    !Number.isFinite(py) ||
    !Number.isFinite(sw) ||
    !Number.isFinite(sh)
  ) {
    return null;
  }
  if (Math.abs(px) > 1e6 || Math.abs(py) > 1e6 || sw < 0 || sh < 0 || sw > 1e5 || sh > 1e5) {
    return null;
  }
  if (px === 0 && py === 0 && sw === 0 && sh === 0) return null;
  return { cx: px + sw * 0.5, cy: py + sh * 0.5 };
}

function readAtlasPanelChildren(poe2Api, panelAddr, maxCount = 8192) {
  if (!poe2Api || !isUserPtr(panelAddr)) return [];
  const first = r64(poe2Api, panelAddr + OFFSETS.UI.ChildrenFirst);
  const last = r64(poe2Api, panelAddr + OFFSETS.UI.ChildrenLast);
  if (!isUserPtr(first) || !isUserPtr(last) || last <= first) return [];
  const span = last - first;
  if (span % 8 !== 0 || span > maxCount * 8) return [];
  const count = span / 8;
  const out = [];
  const rawLive = typeof POE2Cache?.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() : null;
  const canBulk =
    (!rawLive || poe2Api === rawLive) && typeof Memory !== 'undefined' && typeof Memory?.read === 'function';
  const BATCH = 512;
  let i = 0;
  while (i < count) {
    const n = Math.min(BATCH, count - i);
    let bulkOk = false;
    if (canBulk) {
      try {
        const buf = Memory.read(first + i * 8, n * 8);
        if (buf && buf.byteLength >= n * 8) {
          const dv = ArrayBuffer.isView(buf)
            ? new DataView(buf.buffer, buf.byteOffset, n * 8)
            : new DataView(buf, 0, n * 8);
          for (let j = 0; j < n; j++) {
            const ch = dv.getUint32(j * 8, true) + dv.getUint32(j * 8 + 4, true) * 0x100000000;
            if (isUserPtr(ch)) out.push(ch);
          }
          bulkOk = true;
        }
      } catch (_) {}
    }
    if (!bulkOk) {
      for (let j = 0; j < n; j++) {
        const ch = r64(poe2Api, first + (i + j) * 8);
        if (isUserPtr(ch)) out.push(ch);
      }
    }
    i += n;
  }
  return out;
}

export function resolveCurrentAtlasNode(poe2Api, panelAddr, nodes, panelChildren = null, childFlagsOut = null) {
  if (!poe2Api || isLoadingForApi(poe2Api) || !Array.isArray(nodes) || nodes.length === 0) return -1;
  const nodeIdxByAddr = new Map();
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (n && !n.isNonMapWidget && !n.isUnset && isUserPtr(n.address)) {
      nodeIdxByAddr.set(n.address, i);
    }
  }

  const children = Array.isArray(panelChildren) ? panelChildren : readAtlasPanelChildren(poe2Api, panelAddr);
  const markerTag =
    ((OFFSETS.ATLAS_NODE.PlayerMarkerFlagsTag ?? OFFSETS.ATLAS_NODE.PlayerMarkerTag) & UI_FLAGS_MASK) >>> 0;
  const ptrOffs = OFFSETS.ATLAS_NODE.CurrentMarkerNodePtrs || [0x328, 0x300, 0x2e8];
  const visibleMarkers = [];

  for (let i = 0; i < children.length; i++) {
    const ch = children[i];
    if (nodeIdxByAddr.has(ch)) continue;
    const flags = ru32(poe2Api, ch + OFFSETS.UI.Flags);
    if (childFlagsOut instanceof Map) childFlagsOut.set(ch, flags);
    const isMarker = flags !== null && (flags & UI_FLAGS_MASK) >>> 0 === markerTag;
    if (isMarker) {
      if ((flags & UI_VIS_MASK) !== 0) visibleMarkers.push(ch);
      for (let p = 0; p < ptrOffs.length; p++) {
        const target = r64(poe2Api, ch + ptrOffs[p]);
        if (isUserPtr(target) && nodeIdxByAddr.has(target)) {
          return nodeIdxByAddr.get(target);
        }
      }
    }
  }

  const curFlagOff = OFFSETS.ATLAS_NODE.CurrentFlag ?? 0x35c;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (!n || n.isNonMapWidget || n.isUnset || !isUserPtr(n.address)) continue;
    if (ru8(poe2Api, n.address + curFlagOff) === 1) {
      return i;
    }
  }

  if (visibleMarkers.length > 0) {
    const yShift = Number(OFFSETS.ATLAS_NODE.MarkerYOffsetPx) || 100.0;
    const markerCenters = [];
    for (let m = 0; m < visibleMarkers.length; m++) {
      const mc = readUiElementCenter(poe2Api, visibleMarkers[m]);
      if (mc) markerCenters.push({ mx: mc.cx, my: mc.cy + yShift });
    }
    if (markerCenters.length > 0) {
      let bestIdx = -1;
      let bestDistSq = Infinity;
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        if (!n || n.isNonMapWidget || n.isUnset || !isUserPtr(n.address)) continue;
        const nc =
          readUiElementCenter(poe2Api, n.address) ||
          (Number.isFinite(n.raw?.relX) && Number.isFinite(n.raw?.relY) ? { cx: n.raw.relX, cy: n.raw.relY } : null);
        if (!nc) continue;
        for (let m = 0; m < markerCenters.length; m++) {
          const dx = nc.cx - markerCenters[m].mx;
          const dy = nc.cy - markerCenters[m].my;
          const d2 = dx * dx + dy * dy;
          if (d2 < bestDistSq) {
            bestDistSq = d2;
            bestIdx = i;
          }
        }
      }
      if (bestIdx >= 0) return bestIdx;
    }
  }

  return -1;
}

export function readAtlasOceanButtons(
  poe2Api,
  panelAddr,
  nodes = [],
  panelChildren = null,
  childFlagsCache = null,
  opts = null
) {
  if (!poe2Api || isLoadingForApi(poe2Api) || !isUserPtr(panelAddr)) return [];
  const children = Array.isArray(panelChildren) ? panelChildren : readAtlasPanelChildren(poe2Api, panelAddr);
  if (
    !opts?.force &&
    _oceanButtonsCache.panelAddr === panelAddr &&
    _oceanButtonsCache.api === poe2Api &&
    _oceanButtonsCache.childCount === children.length
  ) {
    return _oceanButtonsCache.buttons;
  }
  const nodeAddrs = new Set();
  for (let i = 0; i < nodes.length; i++) {
    if (nodes[i] && isUserPtr(nodes[i].address)) nodeAddrs.add(nodes[i].address);
  }
  const cfg = OFFSETS.ATLAS_OCEAN_BUTTON || {};
  const oceanRow = cfg.OceanRowIdx ?? 2;
  const triplets = [
    [cfg.RowPtrOff10 ?? 0x330, cfg.GridOff10 ?? 0x340, cfg.RowIdxOff10 ?? 0x348],
    [cfg.RowPtrOff ?? 0x308, cfg.GridOff ?? 0x318, cfg.RowIdxOff ?? 0x320],
  ];
  const out = [];
  const seenKeys = new Set();

  for (let i = 0; i < children.length; i++) {
    const ch = children[i];
    if (nodeAddrs.has(ch)) continue;
    const flags =
      childFlagsCache instanceof Map && childFlagsCache.has(ch)
        ? childFlagsCache.get(ch)
        : ru32(poe2Api, ch + OFFSETS.UI.Flags);
    const isVisible = flags !== null ? (flags & UI_VIS_MASK) !== 0 : true;
    for (let t = 0; t < triplets.length; t++) {
      const [rowPtrOff, gridOff, rowIdxOff] = triplets[t];
      const rowIdx = ri32(poe2Api, ch + rowIdxOff);
      if (rowIdx !== oceanRow) continue;
      const rowPtr = r64(poe2Api, ch + rowPtrOff);
      if (!isUserPtr(rowPtr)) continue;
      const gx = ri32(poe2Api, ch + gridOff);
      const gy = ri32(poe2Api, ch + gridOff + 4);
      if (gx === null || gy === null) continue;
      if (Math.abs(gx) > 0x80000 || Math.abs(gy) > 0x80000 || (gx === 0 && gy === 0)) continue;
      const key = `${gx},${gy}`;
      if (seenKeys.has(key)) break;
      seenKeys.add(key);
      out.push({
        address: ch,
        rowPtr,
        gridX: gx,
        gridY: gy,
        chunkX: gx >> 4,
        chunkY: gy >> 4,
        rowIdx,
        isVisible,
      });
      break;
    }
  }
  _oceanButtonsCache = { panelAddr, childCount: children.length, api: poe2Api, buttons: out };
  return out;
}

export function readAtlasGraph(poe2Api, opts = {}) {
  const empty = {
    isValid: false,
    panelAddr: 0,
    nodes: [],
    adj: [],
    edges: 0,
    exactGraph: false,
    citadels: [],
    currentNodeIdx: -1,
    currentNode: null,
    oceanButtons: [],
    statsCanary: '',
    verifiedOffsets: null,
  };
  if (!poe2Api || typeof poe2Api.getAtlasNodes !== 'function' || isLoadingForApi(poe2Api)) {
    return empty;
  }

  let atlas;
  try {
    atlas = poe2Api.getAtlasNodes({ includeHidden: opts.includeHidden !== false });
  } catch (_) {
    atlas = null;
  }

  if (!atlas || !atlas.isValid || !Array.isArray(atlas.nodes)) {
    return empty;
  }

  const panelAddr = resolveAtlasPanelAddr(poe2Api, atlas, atlas.nodes);
  const useNodeCache = isUserPtr(panelAddr) && opts.noCache !== true;
  if (useNodeCache) {
    if (panelAddr !== _atlasCachePanelAddr || poe2Api !== _atlasCacheApi || opts.force === true) {
      _atlasCachePanelAddr = panelAddr;
      _atlasCacheApi = poe2Api;
      _atlasVerifiedOffsetsCache = null;
      _atlasNodeMetaCache.clear();
      _oceanButtonsCache = { panelAddr: 0, childCount: -1, api: null, buttons: [] };
    }
  }
  const nodes = new Array(atlas.nodes.length);
  let verifiedOffsets = useNodeCache ? _atlasVerifiedOffsetsCache : null;
  for (let i = 0; i < atlas.nodes.length; i++) {
    const raw = atlas.nodes[i];
    let preDecoded = null;
    if (!verifiedOffsets && raw && isUserPtr(raw.address) && Number.isFinite(raw.activationX)) {
      const check = verifyAtlasNodeOffsets(poe2Api, raw);
      if (check && check.decoded) {
        preDecoded = check.decoded;
        verifiedOffsets = check;
        if (useNodeCache) _atlasVerifiedOffsetsCache = check;
      }
    }
    nodes[i] = decodeNodeDetails(poe2Api, raw, i, preDecoded, useNodeCache);
  }

  const N = nodes.length;
  const adj = Array.from({ length: N }, () => []);
  let edges = 0;
  let exactGraph = Boolean((atlas.meta && atlas.meta.exactGraph) || atlas.exactGraph);

  const link = (i, j) => {
    if (!Number.isInteger(i) || !Number.isInteger(j) || i < 0 || i >= N || j < 0 || j >= N || i === j) return;
    if (nodes[i].isNonMapWidget || nodes[j].isNonMapWidget) return;
    if (adj[i].indexOf(j) < 0) {
      adj[i].push(j);
      edges++;
    }
    if (adj[j].indexOf(i) < 0) {
      adj[j].push(i);
      edges++;
    }
  };

  if (exactGraph) {
    for (let i = 0; i < N; i++) {
      const nb = nodes[i].neighbors;
      for (let k = 0; k < nb.length; k++) link(i, nb[k]);
    }
  }

  if (edges === 0 && isUserPtr(panelAddr)) {
    const panelPairs = readPanelConnections(poe2Api, panelAddr, nodes);
    if (panelPairs.length > 0) {
      exactGraph = true;
      for (let i = 0; i < panelPairs.length; i++) {
        link(panelPairs[i][0], panelPairs[i][1]);
      }
    }
  }

  if (edges === 0) {
    for (let i = 0; i < N; i++) {
      const nb = nodes[i].neighbors;
      for (let k = 0; k < nb.length; k++) link(i, nb[k]);
    }
  }

  const citadels = [];
  for (let i = 0; i < N; i++) {
    if (nodes[i].isCitadel && !nodes[i].isNonMapWidget) {
      citadels.push(nodes[i]);
    }
  }

  const statsCanary = checkAtlasStatsCanary(nodes);
  const panelChildren = isUserPtr(panelAddr) ? readAtlasPanelChildren(poe2Api, panelAddr) : [];
  const childFlagsCache = new Map();
  const currentNodeIdx = resolveCurrentAtlasNode(poe2Api, panelAddr, nodes, panelChildren, childFlagsCache);
  if (currentNodeIdx >= 0 && currentNodeIdx < N) {
    nodes[currentNodeIdx].isCurrent = true;
  }
  const oceanButtons = isUserPtr(panelAddr)
    ? readAtlasOceanButtons(poe2Api, panelAddr, nodes, panelChildren, childFlagsCache, opts)
    : [];

  return {
    isValid: true,
    panelAddr,
    rawAtlas: atlas,
    nodes,
    adj,
    edges,
    exactGraph,
    citadels,
    currentNodeIdx,
    currentNode: currentNodeIdx >= 0 ? nodes[currentNodeIdx] : null,
    oceanButtons,
    statsCanary,
    verifiedOffsets,
  };
}

function nodeTextCorpus(node) {
  const parts = [
    node.shortName,
    node.fullName,
    node.worldAreaId,
    node.contentSet,
    node.biome && node.biome.id ? node.biome.id : '',
    ...(Array.isArray(node.mechanics) ? node.mechanics : []),
    ...(Array.isArray(node.contentTraits) ? node.contentTraits : []),
    ...(Array.isArray(node.tokenLabels) ? node.tokenLabels : []),
  ];
  if (node.delirium) parts.push('delirium mirror');
  return parts.filter(Boolean).join(' ').toLowerCase();
}

export function nodeMatchesText(node, query) {
  if (!query) return true;
  const q = String(query).trim().toLowerCase();
  if (!q) return true;
  if (nodeTextCorpus(node).includes(q)) return true;
  const traits = node.raw && Array.isArray(node.raw.traits) ? node.raw.traits : [];
  for (let i = 0; i < traits.length; i++) {
    if ((traits[i].name || '').toLowerCase().includes(q)) return true;
  }
  return false;
}

export const DEFAULT_MECHANIC_WEIGHTS = Object.freeze({
  Breach: 45,
  Ritual: 35,
  Delirium: 40,
  Abyss: 35,
  Expedition: 30,
  Irradiated: 25,
  'Powerful Map Boss': 35,
  'Vaal Beacons': 25,
});

function scoreNodeTraitsAndBiome(node, prefs) {
  let bonus = 0;
  if (node.isTower) bonus += Number.isFinite(prefs.towerBonus) ? prefs.towerBonus : 20;
  if (node.hasEnergizedLeyLines) bonus += 30;
  if (node.givesAtlasPoint) bonus += 65;

  const traits = Array.isArray(node.contentTraits) ? node.contentTraits : [];
  for (let i = 0; i < traits.length; i++) {
    const tr = String(traits[i] || '').toLowerCase();
    if (tr.includes('corrupted') && tr.includes('nexus')) bonus += 35;
    else if (tr.includes('cleansed')) bonus += 25;
  }

  const wantBiome = String(prefs.preferredBiome || '')
    .trim()
    .toLowerCase();
  if (wantBiome && wantBiome !== 'all') {
    const nodeBiome = node.biome || classifyNodeBiome(node);
    const matchesSecondary = Array.isArray(node.secondaryBiomes) && node.secondaryBiomes.includes(wantBiome);
    if ((nodeBiome && nodeBiome.id === wantBiome) || matchesSecondary) {
      bonus += Number.isFinite(Number(prefs.biomeBonus)) ? Number(prefs.biomeBonus) : 45;
    }
  }
  return bonus;
}

export function scoreAtlasNode(node, prefs = {}) {
  if (!node || node.isNonMapWidget || node.isFailed || node.isUnset) return -Infinity;
  if (!prefs.allowCompleted && node.isCompleted) return -Infinity;
  if (prefs.requireNormalMap && !node.isNormalMap) return -Infinity;

  const avoid = String(prefs.avoidText || '')
    .trim()
    .toLowerCase();
  if (avoid) {
    const tokens = avoid
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const corpus = nodeTextCorpus(node);
    for (let i = 0; i < tokens.length; i++) {
      if (corpus.includes(tokens[i])) return -Infinity;
    }
  }

  const quality = Number.isFinite(node.layoutQuality) ? node.layoutQuality : (10 - (node.layoutTier ?? 5)) * 10;
  let score = quality * (prefs.layoutWeight ?? 1.0);
  if (node.isSelectable) score += 25;
  if (node.isCitadel) score += prefs.citadelBonus ?? 120;
  score += scoreNodeTraitsAndBiome(node, prefs);

  const weights = prefs.mechanicWeights || DEFAULT_MECHANIC_WEIGHTS;
  const mechs = Array.isArray(node.mechanics) ? node.mechanics : [];
  for (let i = 0; i < mechs.length; i++) {
    const m = mechs[i];
    let w = Number.isFinite(weights[m]) ? weights[m] : 15;
    if (m === 'Powerful Map Boss' && prefs.preferBoss !== undefined) w += prefs.preferBoss ? 55 : -15;
    else if (m === 'Breach' && prefs.preferBreach !== undefined) w += prefs.preferBreach ? 55 : -15;
    else if (m === 'Ritual' && prefs.preferRitual !== undefined) w += prefs.preferRitual ? 55 : -15;
    else if (m === 'Delirium' && prefs.preferDelirium !== undefined) w += prefs.preferDelirium ? 55 : -15;
    else if (m === 'Irradiated' && prefs.preferIrradiated !== undefined) w += prefs.preferIrradiated ? 45 : -10;
    score += w;
  }
  if (node.delirium && node.delirium.fogPct > 0) {
    score += Math.min(40, node.delirium.fogPct * 0.4);
  }
  if (node.specialCategoryId > 0) {
    score -= 50;
  }
  return score;
}

class AtlasMinHeap {
  constructor(initialCap = 256) {
    const cap = Math.max(64, initialCap | 0);
    this._nodes = new Int32Array(cap);
    this._dists = new Float64Array(cap);
    this._len = 0;
    this.lastDist = 0;
  }

  get size() {
    return this._len;
  }

  clear() {
    this._len = 0;
    this.lastDist = 0;
  }

  push(nodeIdx, distVal) {
    let i = this._len;
    if (i >= this._nodes.length) {
      const nextCap = this._nodes.length * 2;
      const nextNodes = new Int32Array(nextCap);
      const nextDists = new Float64Array(nextCap);
      nextNodes.set(this._nodes);
      nextDists.set(this._dists);
      this._nodes = nextNodes;
      this._dists = nextDists;
    }
    this._len = i + 1;
    const nodes = this._nodes;
    const dists = this._dists;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (dists[p] <= distVal) break;
      nodes[i] = nodes[p];
      dists[i] = dists[p];
      i = p;
    }
    nodes[i] = nodeIdx;
    dists[i] = distVal;
  }

  popNode() {
    if (this._len <= 0) {
      this.lastDist = Infinity;
      return -1;
    }
    const nodes = this._nodes;
    const dists = this._dists;
    const topNode = nodes[0];
    this.lastDist = dists[0];
    const n = --this._len;
    if (n > 0) {
      const lastNode = nodes[n];
      const lastDist = dists[n];
      let i = 0;
      const half = n >> 1;
      while (i < half) {
        let c = (i << 1) + 1;
        const r = c + 1;
        if (r < n && dists[r] < dists[c]) c = r;
        if (lastDist <= dists[c]) break;
        nodes[i] = nodes[c];
        dists[i] = dists[c];
        i = c;
      }
      nodes[i] = lastNode;
      dists[i] = lastDist;
    }
    return topNode;
  }
}

function parseAvoidTokens(avoidText) {
  const raw = String(avoidText || '').trim();
  if (!raw) return [];
  const parts = raw.split(',');
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    const tok = parts[i].trim().toLowerCase();
    if (tok) out.push(tok);
  }
  return out;
}

function computeTransitMechanicDiscount(node, opts) {
  if (!opts || !opts.preferMechanicsInTransit || !Array.isArray(node.mechanics) || node.mechanics.length === 0) {
    return 0;
  }
  const weights = opts.mechanicWeights || DEFAULT_MECHANIC_WEIGHTS;
  let bonus = 0;
  for (let i = 0; i < node.mechanics.length; i++) {
    const w = Number(weights[node.mechanics[i]]);
    if (Number.isFinite(w) && w > 0) bonus += w;
  }
  return Math.min(0.45, bonus / 220);
}

function buildStepCosts(nodes, goalIdxOrSet, avoidText, completedCost = COMPLETED_BRIDGE_COST, opts = null) {
  const N = nodes.length;
  const costs = new Float64Array(N);
  const avoidTokens = parseAvoidTokens(avoidText);
  const hasAvoid = avoidTokens.length > 0;
  const isGoalSet = goalIdxOrSet instanceof Set;

  for (let i = 0; i < N; i++) {
    const n = nodes[i];
    if (!n || n.isNonMapWidget || n.isUnset || n.isFailed) {
      costs[i] = Infinity;
      continue;
    }
    const isGoal = isGoalSet ? goalIdxOrSet.has(i) : i === goalIdxOrSet;
    if (!isGoal) {
      if (n.isVisible === false && n.biomeId === BREACH_CITY_BIOME_ID) {
        costs[i] = Infinity;
        continue;
      }
      if (/^Conquerors_/i.test(String(n.worldAreaId || '')) && !n.isCompleted) {
        costs[i] = Infinity;
        continue;
      }
    }
    if (!isGoal && hasAvoid) {
      const corpus = nodeTextCorpus(n);
      let avoided = false;
      for (let t = 0; t < avoidTokens.length; t++) {
        if (corpus.includes(avoidTokens[t])) {
          avoided = true;
          break;
        }
      }
      if (avoided) {
        costs[i] = 1000;
        continue;
      }
    }
    if (n.isCompleted) {
      costs[i] = Math.max(0, Number.isFinite(completedCost) ? completedCost : COMPLETED_BRIDGE_COST);
    } else {
      const tier = Number.isFinite(n.layoutTier) ? Math.max(0, Math.min(10, n.layoutTier)) : 5;
      const discount = computeTransitMechanicDiscount(n, opts);
      costs[i] = Math.max(0.45, 1 + tier * 0.05 - discount);
    }
  }
  return costs;
}

function runForwardDijkstra(nodes, adj, sources, stepCosts, seedWithStepCost = false) {
  const N = nodes.length;
  const dist = new Float64Array(N);
  const prev = new Int32Array(N);
  const srcRoot = new Int32Array(N);
  const vis = new Uint8Array(N);
  dist.fill(Infinity);
  prev.fill(-1);
  srcRoot.fill(-1);

  const heap = new AtlasMinHeap(Math.min(N, 1024));
  for (let i = 0; i < sources.length; i++) {
    const s = sources[i];
    if (s < 0 || s >= N) continue;
    const n = nodes[s];
    if (!n || n.isNonMapWidget || n.isFailed || n.isUnset) continue;
    const initCost = seedWithStepCost ? stepCosts[s] : 0;
    if (!Number.isFinite(initCost)) continue;
    if (initCost < dist[s]) {
      dist[s] = initCost;
      srcRoot[s] = s;
      heap.push(s, initCost);
    }
  }

  while (heap.size > 0) {
    const u = heap.popNode();
    const bd = heap.lastDist;
    if (vis[u] || bd > dist[u]) continue;
    vis[u] = 1;

    const nb = adj[u];
    if (!nb) continue;
    for (let k = 0; k < nb.length; k++) {
      const v = nb[k];
      if (v < 0 || v >= N || vis[v]) continue;
      const w = stepCosts[v];
      if (!Number.isFinite(w)) continue;
      const alt = bd + w;
      if (alt < dist[v]) {
        dist[v] = alt;
        prev[v] = u;
        srcRoot[v] = srcRoot[u];
        heap.push(v, alt);
      }
    }
  }

  return { dist, prev, srcRoot };
}

export function computeFrontierBfsHops(graph) {
  if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.adj)) return new Int32Array(0);
  const nodes = graph.nodes;
  const adj = graph.adj;
  const N = nodes.length;
  const hops = new Int32Array(N);
  hops.fill(-1);
  if (N === 0) return hops;

  const queue = new Int32Array(N);
  let head = 0;
  let tail = 0;
  for (let i = 0; i < N; i++) {
    const n = nodes[i];
    if (!n || n.isNonMapWidget || n.isFailed || n.isUnset) continue;
    if (n.isSelectable) {
      hops[i] = 0;
      queue[tail++] = i;
    }
  }
  if (tail === 0 && Number.isInteger(graph.currentNodeIdx) && graph.currentNodeIdx >= 0 && graph.currentNodeIdx < N) {
    const cur = nodes[graph.currentNodeIdx];
    if (cur && !cur.isNonMapWidget && !cur.isFailed && !cur.isUnset) {
      hops[graph.currentNodeIdx] = 0;
      queue[tail++] = graph.currentNodeIdx;
    }
  }

  while (head < tail) {
    const u = queue[head++];
    const nextHops = hops[u] + 1;
    const nb = adj[u];
    if (!Array.isArray(nb)) continue;
    for (let k = 0; k < nb.length; k++) {
      const v = nb[k];
      if (v < 0 || v >= N || hops[v] >= 0) continue;
      const nv = nodes[v];
      if (!nv || nv.isNonMapWidget || nv.isFailed || nv.isUnset) continue;
      if (nv.isVisible === false && nv.biomeId === BREACH_CITY_BIOME_ID) continue;
      hops[v] = nextHops;
      if (/^Conquerors_/i.test(String(nv.worldAreaId || '')) && !nv.isCompleted) continue;
      queue[tail++] = v;
    }
  }
  return hops;
}

const CORRUPTED_NEXUS_RX = /corrupted\s*nexus|corruption.*nexus|nexus.*corrupt/i;
const CLEANSED_NODE_RX = /\bcleansed\b/i;
const CORRUPTED_NODE_RX = /\bcorrupt(?:ed|ion)?\b/i;

export function findCorruptedAndCleansedClusters(graph) {
  const empty = { nexuses: [], cleansedClusters: [], corruptedCount: 0, cleansedCount: 0 };
  if (!graph || !Array.isArray(graph.nodes) || graph.nodes.length === 0) return empty;
  const nodes = graph.nodes;
  const adj = Array.isArray(graph.adj) ? graph.adj : [];
  const hops = adj.length === nodes.length ? computeFrontierBfsHops(graph) : null;
  const cleansedSet = new Set();
  const nexuses = [];
  let corruptedCount = 0;

  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (!n || n.isNonMapWidget || n.isCompleted || n.isFailed || n.isUnset) continue;
    const rawTraits = Array.isArray(n.raw?.traits) ? n.raw.traits.map((t) => t?.name || '').join(' ') : '';
    const corpus = `${nodeTextCorpus(n)} ${rawTraits.toLowerCase()}`;
    const isNexus = CORRUPTED_NEXUS_RX.test(corpus);
    const isCleansed = CLEANSED_NODE_RX.test(corpus);
    const isCorrupted = !isCleansed && CORRUPTED_NODE_RX.test(corpus);
    const h = hops && hops[i] >= 0 ? hops[i] : null;
    if (isNexus) {
      nexuses.push({
        nodeIdx: i,
        node: n,
        name: n.shortName || n.fullName || 'Corrupted Nexus',
        hops: h,
        isSelectable: Boolean(n.isSelectable),
      });
    }
    if (isCorrupted) corruptedCount++;
    if (isCleansed) cleansedSet.add(i);
  }

  const cleansedClusters = [];
  for (const idx of cleansedSet) {
    const n = nodes[idx];
    const seen = new Set([idx]);
    const nb1 = Array.isArray(adj[idx]) ? adj[idx] : [];
    for (let k = 0; k < nb1.length; k++) {
      const v1 = nb1[k];
      if (cleansedSet.has(v1)) seen.add(v1);
      const nb2 = Array.isArray(adj[v1]) ? adj[v1] : [];
      for (let m = 0; m < nb2.length; m++) {
        if (cleansedSet.has(nb2[m])) seen.add(nb2[m]);
      }
    }
    const h = hops && hops[idx] >= 0 ? hops[idx] : null;
    cleansedClusters.push({
      nodeIdx: idx,
      node: n,
      name: n.shortName || n.fullName || 'Cleansed Map',
      clusterSize: seen.size,
      hops: h,
      isSelectable: Boolean(n.isSelectable),
    });
  }

  nexuses.sort((a, b) => (a.hops ?? 9999) - (b.hops ?? 9999));
  cleansedClusters.sort((a, b) => b.clusterSize - a.clusterSize || (a.hops ?? 9999) - (b.hops ?? 9999));
  return {
    nexuses,
    cleansedClusters,
    corruptedCount,
    cleansedCount: cleansedSet.size,
  };
}

export function computeAtlasRoute(graph, startIdxOrFlag, goalPredicateOrIdx, opts = {}) {
  if (!graph || !graph.isValid || !Array.isArray(graph.nodes) || graph.nodes.length === 0) {
    return null;
  }

  const nodes = graph.nodes;
  const N = nodes.length;
  const adj = graph.adj;

  let goalIdx = -1;
  if (typeof goalPredicateOrIdx === 'number') {
    goalIdx = goalPredicateOrIdx;
  } else if (typeof goalPredicateOrIdx === 'function') {
    let bestScore = -Infinity;
    for (let i = 0; i < N; i++) {
      if (nodes[i].isNonMapWidget || nodes[i].isFailed || nodes[i].isUnset) continue;
      if (goalPredicateOrIdx(nodes[i], i)) {
        const s = scoreAtlasNode(nodes[i], { ...opts, allowCompleted: true });
        if (s > bestScore) {
          bestScore = s;
          goalIdx = i;
        }
      }
    }
  }

  if (!Number.isInteger(goalIdx) || goalIdx < 0 || goalIdx >= N) return null;
  if (nodes[goalIdx].isNonMapWidget || nodes[goalIdx].isFailed || nodes[goalIdx].isUnset) {
    return {
      startIdx: -1,
      goalIdx,
      path: [goalIdx],
      hops: 0,
      cost: Infinity,
      disconnected: true,
    };
  }

  const completedCost = Number.isFinite(opts.completedBridgeCost) ? opts.completedBridgeCost : COMPLETED_BRIDGE_COST;
  const stepCosts = buildStepCosts(nodes, goalIdx, opts.avoidText, completedCost, opts);

  const dist = new Float64Array(N);
  const prev = new Int32Array(N);
  const vis = new Uint8Array(N);
  dist.fill(Infinity);
  prev.fill(-1);
  dist[goalIdx] = 0;

  const heap = new AtlasMinHeap(Math.min(N, 1024));
  heap.push(goalIdx, 0);
  const explicitStart =
    typeof startIdxOrFlag === 'number' &&
    Number.isInteger(startIdxOrFlag) &&
    startIdxOrFlag >= 0 &&
    startIdxOrFlag < N &&
    nodes[startIdxOrFlag] &&
    !nodes[startIdxOrFlag].isNonMapWidget &&
    !nodes[startIdxOrFlag].isFailed &&
    !nodes[startIdxOrFlag].isUnset
      ? startIdxOrFlag
      : -1;

  while (heap.size > 0) {
    const u = heap.popNode();
    const bd = heap.lastDist;
    if (vis[u] || bd > dist[u]) continue;
    vis[u] = 1;

    const enterCost = stepCosts[u];
    if (!Number.isFinite(enterCost)) continue;
    const nb = adj[u];
    if (!nb) continue;
    for (let k = 0; k < nb.length; k++) {
      const v = nb[k];
      if (v < 0 || v >= N || vis[v]) continue;
      if (!Number.isFinite(stepCosts[v]) && v !== explicitStart) continue;
      const alt = bd + enterCost;
      if (alt < dist[v]) {
        dist[v] = alt;
        prev[v] = u;
        heap.push(v, alt);
      }
    }
  }

  let startIdx = -1;
  if (
    typeof startIdxOrFlag === 'number' &&
    Number.isInteger(startIdxOrFlag) &&
    startIdxOrFlag >= 0 &&
    startIdxOrFlag < N
  ) {
    startIdx = startIdxOrFlag;
  } else {
    const frontierOnly = startIdxOrFlag !== false;
    let bestD = Infinity;
    for (let i = 0; i < N; i++) {
      if (nodes[i].isNonMapWidget || nodes[i].isFailed || nodes[i].isUnset) continue;
      if (frontierOnly && !nodes[i].isSelectable) continue;
      const totalCost = dist[i] + stepCosts[i];
      if (totalCost < bestD) {
        bestD = totalCost;
        startIdx = i;
      }
    }
  }

  if (startIdx < 0 || !Number.isFinite(dist[startIdx])) {
    return {
      startIdx: -1,
      goalIdx,
      path: [goalIdx],
      hops: 0,
      cost: Infinity,
      disconnected: true,
    };
  }

  const path = [];
  for (let c = startIdx; c >= 0; c = prev[c]) {
    path.push(c);
    if (c === goalIdx || path.length > N) break;
  }

  return {
    startIdx,
    goalIdx,
    path,
    hops: Math.max(0, path.length - 1),
    cost: dist[startIdx],
    disconnected: false,
  };
}

export function triangulateCitadels(graph, opts = {}) {
  if (!graph || !graph.isValid || !Array.isArray(graph.nodes) || graph.nodes.length === 0) return [];
  const nodes = graph.nodes;
  const N = nodes.length;
  const adj = graph.adj;

  const citadelIndices = [];
  const citadelSet = new Set();
  for (let i = 0; i < N; i++) {
    const n = nodes[i];
    if (n && n.isCitadel && !n.isNonMapWidget) {
      citadelIndices.push(i);
      citadelSet.add(i);
    }
  }
  if (citadelIndices.length === 0) return [];

  const completedCost = Number.isFinite(opts.completedBridgeCost) ? opts.completedBridgeCost : COMPLETED_BRIDGE_COST;
  const stepCosts = buildStepCosts(nodes, citadelSet, opts.avoidText, completedCost, opts);

  const frontierSources = [];
  for (let i = 0; i < N; i++) {
    const n = nodes[i];
    if (n && !n.isNonMapWidget && !n.isFailed && !n.isUnset && n.isSelectable) {
      frontierSources.push(i);
    }
  }

  const { dist, prev, srcRoot } = runForwardDijkstra(nodes, adj, frontierSources, stepCosts, true);

  const results = [];
  for (let ci = 0; ci < citadelIndices.length; ci++) {
    const idx = citadelIndices[ci];
    const n = nodes[idx];
    const reachable = Number.isFinite(dist[idx]) && srcRoot[idx] >= 0;
    let path = null;
    let startIdx = -1;
    if (reachable) {
      startIdx = srcRoot[idx];
      const rev = [];
      for (let c = idx; c >= 0; c = prev[c]) {
        rev.push(c);
        if (c === startIdx || rev.length > N) break;
      }
      rev.reverse();
      path = rev;
    }

    const startNode = startIdx >= 0 ? nodes[startIdx] : null;
    const dx = startNode ? n.gridX - startNode.gridX : 0;
    const dy = startNode ? n.gridY - startNode.gridY : 0;
    const bearingRad = dx !== 0 || dy !== 0 ? Math.atan2(dy, dx) : 0;
    results.push({
      nodeIdx: idx,
      name: n.shortName || n.fullName || 'Citadel',
      worldAreaId: n.worldAreaId,
      gridX: n.gridX,
      gridY: n.gridY,
      screenX: n.screenX,
      screenY: n.screenY,
      isCompleted: n.isCompleted,
      isSelectable: n.isSelectable,
      hops: path ? Math.max(0, path.length - 1) : null,
      path,
      startIdx,
      bearingRad,
      gridDistance: Math.hypot(dx, dy),
    });
  }

  results.sort((a, b) => (a.hops ?? 9999) - (b.hops ?? 9999));
  return results;
}

export function planMultiStopTour(graph, startId, targetIds = [], opts = {}) {
  const empty = {
    ok: false,
    startIdx: -1,
    order: [],
    segments: [],
    fullPath: [],
    totalHops: 0,
    totalCost: 0,
    unreachable: [],
  };
  if (!graph || !graph.isValid || !Array.isArray(graph.nodes) || !Array.isArray(targetIds)) {
    return empty;
  }

  const nodes = graph.nodes;
  const N = nodes.length;
  const adj = graph.adj;

  const remaining = [];
  const seen = new Set();
  for (let i = 0; i < targetIds.length; i++) {
    const raw = targetIds[i];
    const rawIdx = typeof raw === 'number' ? raw : raw && typeof raw.index === 'number' ? raw.index : -1;
    const idx = Number.isInteger(rawIdx) ? rawIdx : -1;
    if (idx < 0 || idx >= N || seen.has(idx)) continue;
    seen.add(idx);
    remaining.push(idx);
  }
  if (remaining.length === 0) return empty;

  const completedCost = Number.isFinite(opts.completedBridgeCost) ? opts.completedBridgeCost : COMPLETED_BRIDGE_COST;
  const targetSet = new Set(remaining);
  const stepCosts = buildStepCosts(nodes, targetSet, opts.avoidText, completedCost, opts);

  let curStart =
    typeof startId === 'number' && Number.isInteger(startId) && startId >= 0 && startId < N
      ? startId
      : startId !== false;
  let resolvedStartIdx = typeof curStart === 'number' ? curStart : -1;
  const order = [];
  const segments = [];
  const fullPath = [];
  const unreachable = [];
  let totalHops = 0;
  let totalCost = 0;

  while (remaining.length > 0) {
    let sources;
    if (typeof curStart === 'number') {
      sources = [curStart];
    } else {
      const frontierOnly = curStart !== false;
      sources = [];
      for (let i = 0; i < N; i++) {
        const n = nodes[i];
        if (!n || n.isNonMapWidget || n.isFailed || n.isUnset) continue;
        if (frontierOnly && !n.isSelectable) continue;
        sources.push(i);
      }
    }

    const isMultiSource = typeof curStart !== 'number';
    const { dist, prev, srcRoot } = runForwardDijkstra(nodes, adj, sources, stepCosts, isMultiSource);

    let bestPos = -1;
    let bestCost = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const targetIdx = remaining[i];
      const tn = nodes[targetIdx];
      if (!tn || tn.isNonMapWidget || tn.isFailed || tn.isUnset) continue;
      if (Number.isFinite(dist[targetIdx]) && srcRoot[targetIdx] >= 0 && dist[targetIdx] < bestCost) {
        bestCost = dist[targetIdx];
        bestPos = i;
      }
    }

    if (bestPos < 0) {
      for (let i = 0; i < remaining.length; i++) unreachable.push(remaining[i]);
      break;
    }

    const chosenTarget = remaining.splice(bestPos, 1)[0];
    const segStart = srcRoot[chosenTarget];
    const rev = [];
    for (let c = chosenTarget; c >= 0; c = prev[c]) {
      rev.push(c);
      if (c === segStart || rev.length > N) break;
    }
    rev.reverse();

    const segRoute = {
      startIdx: segStart,
      goalIdx: chosenTarget,
      path: rev,
      hops: Math.max(0, rev.length - 1),
      cost: bestCost,
      disconnected: false,
    };

    if (resolvedStartIdx < 0) resolvedStartIdx = segStart;
    order.push(chosenTarget);
    segments.push(segRoute);
    totalHops += segRoute.hops;
    totalCost += segRoute.cost;

    for (let k = 0; k < rev.length; k++) {
      if (fullPath.length > 0 && k === 0 && fullPath[fullPath.length - 1] === rev[0]) {
        continue;
      }
      fullPath.push(rev[k]);
    }
    curStart = chosenTarget;
  }

  return {
    ok: order.length > 0,
    startIdx: resolvedStartIdx,
    order,
    segments,
    fullPath,
    totalHops,
    totalCost,
    unreachable,
  };
}

export default {
  MAP_LAYOUT_RATINGS,
  getMapLayoutRating,
  resolveAtlasPanelAddr,
  readAtlasGraph,
  nodeMatchesText,
  scoreAtlasNode,
  computeAtlasRoute,
  triangulateCitadels,
  planMultiStopTour,
  ATLAS_BIOME_CATALOG,
  classifyNodeBiome,
  summarizeAtlasBiomes,
};
