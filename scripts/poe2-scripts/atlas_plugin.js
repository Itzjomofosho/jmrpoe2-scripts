import { POE2Cache, poe2 as cachedPoe2 } from './poe2_cache.js';
import { Settings } from './Settings.js';
import {
  OFFSETS,
  isInGameMemorySafe,
  isUserPtr,
  isPlacedUiRect,
  ri32,
  readAtlasPlayerHideout,
  readAtlasRitualLine,
} from './core/offsets.js';
import { buildTraversePacket, sendPacketSafe } from './core/packets.js';
import { getMapBossNames, MAP_BOSS_BY_AREA_ID } from './generated/world_areas_db.js';
import { lookupIslandRumour, lookupBossEncounter, lookupLineageAnomalyMap } from './core/poe2_intel_catalogs.js';
import { isEmbeddedWindowMode, onSessionReset } from './core/unified_menu_host.js';
import {
  PALETTE,
  MOUSE_BTN,
  escImGui,
  rawDrawText,
  colorToU32,
  getCachedMV,
  getPersistentMV,
  getEffectiveAvailWidth,
  installFormatFirewall,
  clampWindowToViewport,
  withTheme,
  withWindow,
  setStandaloneWindowHints,
  withChild,
  withTable,
  withAccordion,
  sectionHeader,
  statusBadge,
  dockButton,
  animatedToggle,
  uiToggle,
  uiSliderFloat,
  uiSearchBox,
  uiTextInput,
  uiButton,
  uiConfirmButton,
  uiKpiStrip,
  uiPresetStrip,
  uiChipGroup,
  uiEmptyState,
  uiHelpMarker,
  uiWrappedText,
  fitTextToWidth,
  uiSortableTableHeader,
  drawVectorIcon,
  drawEdgePointer,
  drawChevrons,
  isCircleContains,
  gradientDivider,
  gradientHeaderBar,
  withCard,
  infoCard,
  sidebarNav,
  safeInvisibleButton,
  pushToast,
} from './core/imgui_theme.js';
import * as AtlasGraph from './core/atlas_graph.js';
import {
  RITUAL_LINE_MOD_POOL,
  readAtlasRitualLineDetails,
  readAtlasRitualCandidateTable,
  predictRitualFrontier,
  summarizeRitualFrontierJackpots,
  predictRiteMods,
  buildActiveRitualPool,
} from './core/ritual_rite_predictor.js';

function getPoe2() {
  return POE2Cache.getRawPOE2() || cachedPoe2 || null;
}

const PLUGIN_ID = 'atlas_explorer';
const BASE_SQUARE_SIZE = 37.03703703704;
const GRAPH_REFRESH_VISIBLE_MS = 500;
const GRAPH_REFRESH_HIDDEN_MS = 1500;
const HIDEOUT_SCAN_TTL_MS = 1000;
const RITUAL_READ_TTL_MS = 500;
const MAX_TOUR_STOPS = 5;

const DEFAULT_SETTINGS = Object.freeze({
  highlightAll: true,
  highlightSelected: true,
  drawRoute: true,
  drawWebEdges: false,
  drawCitadelCompass: true,
  drawBiomeBorders: false,
  biomeHighlightFilter: 'all',
  frontierStart: true,
  routeFromCurrent: false,
  preferMechanicsInTransit: false,
  mechanicWeights: { ...AtlasGraph.DEFAULT_MECHANIC_WEIGHTS },
  bookmarks: [],
  showOnlyVisible: false,
  selectableOnly: false,
  sortByDistance: false,
});

const BIOME_FILTER_CHIPS = Object.freeze([
  { id: 'all', label: 'All Biomes', tone: 'muted' },
  { id: 'desert', label: 'Desert', tone: 'gold' },
  { id: 'water', label: 'Water', tone: 'cyan' },
  { id: 'forest', label: 'Forest', tone: 'emerald' },
  { id: 'grass', label: 'Grass', tone: 'ok' },
  { id: 'swamp', label: 'Swamp', tone: 'violet' },
  { id: 'mountain', label: 'Mountain', tone: 'info' },
  { id: 'vaal', label: 'Vaal', tone: 'crimson' },
]);

let _settings = { ...DEFAULT_SETTINGS };
let _loadedPlayerName = null;

function loadAtlasSettings() {
  if (!isAtlasApiReady(getPoe2())) return;
  const player = typeof POE2Cache.getLocalPlayer === 'function' ? POE2Cache.getLocalPlayer() : null;
  const pName = Settings.getValidPlayerName(player);
  if (!pName || pName === _loadedPlayerName) return;
  if (_loadedPlayerName !== null) {
    resetAtlasSessionState();
  }
  _loadedPlayerName = pName;
  const loaded = Settings.get(PLUGIN_ID, DEFAULT_SETTINGS) || {};
  _settings = {
    ...DEFAULT_SETTINGS,
    ...loaded,
    mechanicWeights: {
      ...AtlasGraph.DEFAULT_MECHANIC_WEIGHTS,
      ...(loaded.mechanicWeights && typeof loaded.mechanicWeights === 'object' ? loaded.mechanicWeights : {}),
    },
    bookmarks: Array.isArray(loaded.bookmarks) ? loaded.bookmarks.slice(0, 32) : [],
  };
}

export function getAtlasBookmarks() {
  return Array.isArray(_settings.bookmarks) ? _settings.bookmarks.map((b) => ({ ...b })) : [];
}

export function addAtlasBookmark(node, label = '') {
  if (!node || !Number.isFinite(node.gridX) || !Number.isFinite(node.gridY)) return null;
  const id = `bm_${Math.round(node.gridX)}_${Math.round(node.gridY)}`;
  const list = Array.isArray(_settings.bookmarks) ? _settings.bookmarks.slice() : [];
  const cleanLabel = String(label || node.shortName || node.fullName || 'Atlas Pin').trim();
  const entry = {
    id,
    label: cleanLabel,
    gridX: Math.round(node.gridX),
    gridY: Math.round(node.gridY),
    shortName: String(node.shortName || node.fullName || ''),
    areaId: String(node.worldAreaId || ''),
    createdAt: Date.now(),
  };
  const existingIdx = list.findIndex((b) => b && b.id === id);
  if (existingIdx >= 0) list[existingIdx] = entry;
  else list.unshift(entry);
  saveAtlasSetting('bookmarks', list.slice(0, 32));
  return entry;
}

export function removeAtlasBookmark(id) {
  const list = Array.isArray(_settings.bookmarks) ? _settings.bookmarks : [];
  const next = list.filter((b) => b && b.id !== id);
  if (next.length !== list.length) {
    saveAtlasSetting('bookmarks', next);
    return true;
  }
  return false;
}

function saveAtlasSetting(key, val) {
  _settings[key] = val;
  Settings.set(PLUGIN_ID, key, val);
}

export const ATLAS_ROUTE_PRESETS = Object.freeze([
  Object.freeze({
    id: 'nearest_citadel',
    label: 'Nearest Citadel',
    tone: 'gold',
    icon: 'citadel',
    desc: 'Route directly to the closest uncompleted Citadel via multi-source frontier Dijkstra.',
    query: 'citadel',
  }),
  Object.freeze({
    id: 'breach_ritual',
    label: 'Breach / Ritual',
    tone: 'crimson',
    icon: 'ritual',
    desc: 'Prioritize nearby uncompleted Breach or Ritual mechanic nodes.',
    query: 'breach|ritual',
  }),
  Object.freeze({
    id: 'boss_rush',
    label: 'Boss Rush',
    tone: 'amber',
    icon: 'boss',
    desc: 'Target Powerful Map Boss nodes for Atlas progression and Waystone sustain.',
    query: 'boss',
  }),
  Object.freeze({
    id: 'open_layouts',
    label: 'S-Tier Open',
    tone: 'emerald',
    icon: 'waystone',
    desc: 'Route to the best uncompleted S-tier open layout (layoutTier <= 1: Savannah, Sandspit, Steppe, Creek, Willow, etc.).',
    query: '',
  }),
  Object.freeze({
    id: 'corrupted_nexus',
    label: 'Corrupted Nexus',
    tone: 'violet',
    icon: 'chaos',
    desc: 'Route to the nearest reachable uncompleted Corrupted Nexus or densest Cleansed map cluster.',
    query: 'nexus|cleansed',
  }),
]);

const _bossNamesByLowerName = new Map();
for (const areaId of Object.keys(MAP_BOSS_BY_AREA_ID)) {
  const entry = MAP_BOSS_BY_AREA_ID[areaId];
  if (entry && entry.name && Array.isArray(entry.bosses) && entry.bosses.length > 0) {
    const k = entry.name.toLowerCase();
    if (!_bossNamesByLowerName.has(k)) _bossNamesByLowerName.set(k, entry.bosses);
  }
}

let lastGraph = null;
let lastGraphSig = '';
let lastPopupRect = null;
let _lastPopupPollAt = 0;
let lastRefreshAt = 0;
let lastAtlasVisible = false;
let selectedNodeIndex = -1;
let selectedNodeKey = null;
let _activePresetId = '';

let lastActivationResult = null;
let lastActivationTime = 0;
let lastProbeResult = null;
let lastProbeTime = 0;

let _hideoutCache = [];
let _hideoutCacheAt = 0;
let _hideoutCacheSig = '';

let _ritualDetailsCache = null;
let _ritualDetailsPanel = 0;
let _ritualDetailsAt = 0;
let _ritualLineBasicCache = null;
let _ritualLineBasicPanel = 0;
let _ritualLineBasicAt = 0;

let _ritualCacheKey = '';
let _ritualCacheAt = 0;
let _ritualCachePreds = new Map();

let _ritualPreviewKey = '';
let _ritualPreviewPool = null;
let _ritualPreviewRolls = [];
let _ritualMatrixKey = '';
let _ritualMatrixRows = [];

const _miniAtlas = {
  panX: 0,
  panY: 0,
  zoom: 1.0,
  dragging: false,
  pressedOnCanvas: false,
  wasDrag: false,
  pressMouseX: 0,
  pressMouseY: 0,
  dragStartMouseX: 0,
  dragStartMouseY: 0,
  dragStartPanX: 0,
  dragStartPanY: 0,
};
const INSPECTOR_PAGE_SIZE = 150;
let _inspectorMemoKey = '';
let _inspectorMemoData = null;
let _inspectorMemoGraph = null;
let _inspectorRowCap = INSPECTOR_PAGE_SIZE;
let _ritualPreviewSeed = 1337;
let _ritualPreviewSecondChance = 25;

let route = null;
let routeGoalAddr = 0;
let routeGoalGridKey = null;
let _routeNodeSet = new Set();
let _graphStatsGraph = null;
let _graphStatsCache = { validCount: 0, completedCount: 0, selectableCount: 0, openBiomeSummary: null };
let _miniLayoutGraph = null;
let _miniLayoutValidIndices = [];
let _miniLayoutBounds = { minX: 0, maxX: 0, minY: 0, maxY: 0 };
let _miniPosKey = '';
const _miniPosByIdx = new Map();
let _ritualTopPredsMap = null;
let _ritualTopPredsList = [];
let _ritualJackSum = null;

const ROUTE_FLAG_CHIPS = Object.freeze([
  Object.freeze({
    id: 'frontierStart',
    label: 'Frontier Start',
    tone: 'ok',
    tooltip: 'Start routing from nearest selectable frontier map',
  }),
  Object.freeze({
    id: 'routeFromCurrent',
    label: 'From Current',
    tone: 'cyan',
    tooltip: 'Anchor route start at your resolved current Atlas node (0x502EF3 marker)',
  }),
  Object.freeze({
    id: 'drawRoute',
    label: 'Chevron Route',
    tone: 'gold',
    tooltip: 'Render animated route chevrons on the live Atlas',
  }),
  Object.freeze({
    id: 'drawWebEdges',
    label: 'Web Edges',
    tone: 'cyan',
    tooltip: 'Overlay raw adjacency graph links on the live Atlas',
  }),
]);

const INSPECTOR_FLAG_CHIPS = Object.freeze([
  Object.freeze({ id: 'showOnlyVisible', label: 'Visible Only', tone: 'gold' }),
  Object.freeze({ id: 'selectableOnly', label: 'Selectable Only', tone: 'ok' }),
  Object.freeze({ id: 'sortByDistance', label: 'Sort Distance', tone: 'amber' }),
]);

const INSPECTOR_QUERY_CHIPS = Object.freeze([
  Object.freeze({ id: '', label: 'All', tone: 'muted' }),
  Object.freeze({ id: 'breach', label: 'Breach', tone: 'violet', icon: 'breach' }),
  Object.freeze({ id: 'ritual', label: 'Ritual', tone: 'crimson', icon: 'ritual' }),
  Object.freeze({ id: 'delirium', label: 'Delirium', tone: 'cyan', icon: 'delirium' }),
  Object.freeze({ id: 'citadel', label: 'Citadel', tone: 'gold', icon: 'citadel' }),
]);

const _stopIndexMap = new Map();
let _citSortMemo = { src: null, len: -1, colIdx: -1, asc: true, rows: [] };
let _hoSortMemo = { src: null, len: -1, q: '', colIdx: -1, asc: true, rows: [] };
let _ritSortMemo = { src: null, len: -1, colIdx: -1, asc: true, rows: [] };

function setRouteGoalNode(node) {
  routeGoalAddr = node ? node.address || 0 : 0;
  routeGoalGridKey = node ? gridKey(node) : null;
}

function clearRouteGoal() {
  routeGoalAddr = 0;
  routeGoalGridKey = null;
  _routeNodeSet = new Set();
}

function getGraphStatsCached(graph) {
  if (!graph || !graph.isValid || !Array.isArray(graph.nodes)) {
    return { validCount: 0, completedCount: 0, selectableCount: 0, openBiomeSummary: null };
  }
  if (_graphStatsGraph === graph) return _graphStatsCache;
  let validCount = 0;
  let completedCount = 0;
  let selectableCount = 0;
  const nodes = graph.nodes;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (!n || n.isNonMapWidget) continue;
    validCount++;
    if (n.isCompleted) completedCount++;
    if (n.isSelectable) selectableCount++;
  }
  _graphStatsGraph = graph;
  _graphStatsCache = {
    validCount,
    completedCount,
    selectableCount,
    openBiomeSummary: AtlasGraph.summarizeAtlasBiomes(nodes, { openOnly: true }),
  };
  return _graphStatsCache;
}
let citadelsCache = [];
const _seenCitadelKeys = new Set();

let tourStops = [];
let tourRoute = null;

const COLOR_DEFAULT = colorToU32(0.18, 0.8, 0.45, 0.9);
const COLOR_SELECTED = colorToU32(0.95, 0.78, 0.25, 1.0);
const COLOR_UNIQUE = colorToU32(0.95, 0.3, 0.9, 0.95);
const COLOR_BOSS = colorToU32(0.95, 0.35, 0.2, 0.95);
const COLOR_ABYSS = colorToU32(0.25, 0.9, 0.4, 0.95);
const COLOR_RITUAL = colorToU32(0.92, 0.28, 0.32, 0.95);
const COLOR_BREACH = colorToU32(0.65, 0.45, 1.0, 1.0);
const COLOR_DELIRIUM = colorToU32(0.75, 0.85, 1.0, 0.95);
const COLOR_CITADEL = colorToU32(1.0, 0.82, 0.18, 1.0);
const COLOR_TOUR = colorToU32(0.22, 0.88, 0.98, 1.0);
const COLOR_ARROW = colorToU32(0.95, 0.78, 0.25, 1.0);

export function getLayoutTierTone(layoutTier) {
  const t = Number(layoutTier);
  if (!Number.isFinite(t)) return 'gold';
  if (t <= 2) return 'ok';
  if (t <= 4) return 'gold';
  if (t <= 6) return 'warn';
  return 'err';
}

export function getLayoutTierRank(layoutTier) {
  const t = Number(layoutTier);
  if (!Number.isFinite(t)) return '?';
  if (t <= 1) return 'S';
  if (t <= 3) return 'A';
  if (t <= 5) return 'B';
  if (t <= 7) return 'C';
  return 'D';
}

export function getNodeBossNames(node) {
  if (!node) return [];
  const direct = getMapBossNames(node);
  if (Array.isArray(direct) && direct.length > 0) return Array.from(direct);
  const shortLow = String(node.shortName || node.name || '')
    .trim()
    .toLowerCase();
  if (shortLow && _bossNamesByLowerName.has(shortLow)) {
    return Array.from(_bossNamesByLowerName.get(shortLow));
  }
  return [];
}

export function resolveLiveCitadelPos(cit, nodes) {
  if (!cit) return { x: 0, y: 0, zoomX: 1 };
  let live = null;
  if (Array.isArray(nodes)) {
    if (Number.isInteger(cit.nodeIdx) && cit.nodeIdx >= 0 && cit.nodeIdx < nodes.length) {
      const cand = nodes[cit.nodeIdx];
      if (cand && cand.gridX === cit.gridX && cand.gridY === cit.gridY) {
        live = cand;
      }
    }
    if (!live && Number.isFinite(cit.gridX) && Number.isFinite(cit.gridY)) {
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        if (n && n.gridX === cit.gridX && n.gridY === cit.gridY) {
          live = n;
          break;
        }
      }
    }
  }
  const src = live || cit;
  return {
    x: Number(src.screenX) || 0,
    y: Number(src.screenY) || 0,
    zoomX: Number(src.zoomX) || 1,
  };
}

export function computeGraphStateSignature(graph) {
  if (!graph || !Array.isArray(graph.nodes)) return '';
  const nodes = graph.nodes;
  let completed = 0;
  let failed = 0;
  let selectable = 0;
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (!n) continue;
    const bits = (n.isCompleted ? 1 : 0) | (n.isFailed ? 2 : 0) | (n.isSelectable ? 4 : 0) | (n.isUnset ? 8 : 0);
    if (n.isCompleted) completed++;
    if (n.isFailed) failed++;
    if (n.isSelectable) selectable++;
    hash ^= ((i & 0xff) << 4) | bits;
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return `${nodes.length}:${completed}:${failed}:${selectable}:${hash.toString(16)}`;
}

export function computeFrontierBfsHops(graph) {
  if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.adj)) return new Int32Array(0);
  const nodes = graph.nodes;
  const N = nodes.length;
  const dist = new Int32Array(N);
  dist.fill(-1);
  const queue = new Int32Array(N);
  let head = 0;
  let tail = 0;

  for (let i = 0; i < N; i++) {
    const n = nodes[i];
    if (!n || n.isNonMapWidget || n.isFailed || n.isUnset) continue;
    if (n.isSelectable && !n.isCompleted) {
      dist[i] = 0;
      queue[tail++] = i;
    }
  }
  if (tail === 0) {
    for (let i = 0; i < N; i++) {
      const n = nodes[i];
      if (n && !n.isNonMapWidget && !n.isFailed && !n.isUnset && n.isSelectable) {
        dist[i] = 0;
        queue[tail++] = i;
      }
    }
  }

  while (head < tail) {
    const u = queue[head++];
    const nextDist = dist[u] + 1;
    const nbrs = graph.adj[u];
    if (!Array.isArray(nbrs)) continue;
    for (let k = 0; k < nbrs.length; k++) {
      const v = nbrs[k];
      if (v < 0 || v >= N || dist[v] !== -1) continue;
      const vn = nodes[v];
      if (!vn || vn.isNonMapWidget || vn.isFailed || vn.isUnset) continue;
      dist[v] = nextDist;
      queue[tail++] = v;
    }
  }
  return dist;
}

export function getOfflineRitualPreviewCached(seed, secondChancePct) {
  const key = `${seed >>> 0}:${Math.round(secondChancePct)}`;
  if (_ritualPreviewKey === key && _ritualPreviewRolls.length === 4) {
    return _ritualPreviewRolls;
  }
  if (!_ritualPreviewPool) {
    _ritualPreviewPool = buildActiveRitualPool(null);
  }
  const rolls = [];
  for (let c = 0; c < 4; c++) {
    rolls.push(predictRiteMods(seed >>> 0, 1, c, _ritualPreviewPool, Math.round(secondChancePct)));
  }
  _ritualPreviewKey = key;
  _ritualPreviewRolls = rolls;
  return rolls;
}

export function getOfflineRitualMatrixCached(seed, secondChancePct, maxDepth = 4) {
  const depthCap = Math.max(1, Math.min(4, Number(maxDepth) || 4));
  const key = `${seed >>> 0}:${Math.round(secondChancePct)}:${depthCap}`;
  if (_ritualMatrixKey === key && _ritualMatrixRows.length === 4) {
    return _ritualMatrixRows;
  }
  if (!_ritualPreviewPool) {
    _ritualPreviewPool = buildActiveRitualPool(null);
  }
  const rows = [];
  for (let opt = 0; opt < 4; opt++) {
    const depths = [];
    for (let d = 1; d <= depthCap; d++) {
      depths.push(predictRiteMods(seed >>> 0, d, opt, _ritualPreviewPool, Math.round(secondChancePct)));
    }
    rows.push({ optionIndex: opt, depths });
  }
  _ritualMatrixKey = key;
  _ritualMatrixRows = rows;
  return rows;
}

const RITUAL_TIER_RANK = Object.freeze({ jackpot: 3, high: 2, good: 1, common: 0 });

export function selectTopRitualPredictions(preds, limit = 14) {
  const cap = Math.max(1, Number(limit) || 14);
  const items = preds instanceof Map ? Array.from(preds.values()) : Array.isArray(preds) ? preds.slice() : [];
  const valid = items.filter((r) => r && typeof r === 'object');
  valid.sort((a, b) => {
    const tr = (RITUAL_TIER_RANK[b.tier] ?? 0) - (RITUAL_TIER_RANK[a.tier] ?? 0);
    if (tr !== 0) return tr;
    const ad = Number.isFinite(a.depth) ? a.depth : Number.isFinite(a.step) ? a.step : 99;
    const bd = Number.isFinite(b.depth) ? b.depth : Number.isFinite(b.step) ? b.step : 99;
    if (ad !== bd) return ad - bd;
    return (Number(a.candIdx) || 0) - (Number(b.candIdx) || 0);
  });
  return valid.slice(0, cap);
}

function getPanelAddr(graph) {
  if (!graph) return 0;
  return graph.panelAddr || graph.rawAtlas?.panelAddress || 0;
}

function isAtlasVisible(graph) {
  if (!graph || !graph.isValid) return false;
  if (graph.rawAtlas && typeof graph.rawAtlas.isVisible === 'boolean') {
    return graph.rawAtlas.isVisible;
  }
  if (Array.isArray(graph.nodes) && graph.nodes.length > 0) {
    for (let i = 0; i < graph.nodes.length; i++) {
      if (graph.nodes[i] && !graph.nodes[i].isNonMapWidget && graph.nodes[i].isVisible) return true;
    }
  }
  return false;
}

const VIS_CITADEL = Object.freeze({ label: 'Citadel', icon: 'citadel', color: PALETTE.gold, u32: COLOR_CITADEL });
const VIS_DELIRIUM = Object.freeze({
  label: 'Delirium',
  icon: 'delirium',
  color: Object.freeze([0.75, 0.85, 1.0, 1.0]),
  u32: COLOR_DELIRIUM,
});
const VIS_BREACH = Object.freeze({
  label: 'Breach',
  icon: 'breach',
  color: Object.freeze([0.65, 0.45, 1.0, 1.0]),
  u32: COLOR_BREACH,
});
const VIS_RITUAL = Object.freeze({ label: 'Ritual', icon: 'ritual', color: PALETTE.crimson, u32: COLOR_RITUAL });
const VIS_ABYSS = Object.freeze({ label: 'Abyss', icon: 'abyss', color: PALETTE.emerald, u32: COLOR_ABYSS });
const VIS_BOSS = Object.freeze({ label: 'Boss', icon: 'boss', color: PALETTE.amber, u32: COLOR_BOSS });
const VIS_UNIQUE = Object.freeze({
  label: 'Unique',
  icon: 'star',
  color: Object.freeze([0.95, 0.35, 0.95, 1.0]),
  u32: COLOR_UNIQUE,
});
const _visDynCache = new Map();
const VIS_DYN_CACHE_MAX = 64;
function visDynCachePut(key, val) {
  if (_visDynCache.size >= VIS_DYN_CACHE_MAX) _visDynCache.clear();
  _visDynCache.set(key, val);
}

function classifyNodeVisual(node) {
  if (!node) return null;
  if (node.isCitadel) return VIS_CITADEL;
  if (node.delirium) return VIS_DELIRIUM;
  if (Array.isArray(node.mechanics)) {
    if (node.mechanics.includes('Breach')) return VIS_BREACH;
    if (node.mechanics.includes('Ritual')) return VIS_RITUAL;
    if (node.mechanics.includes('Abyss')) return VIS_ABYSS;
    if (node.mechanics.includes('Powerful Map Boss')) return VIS_BOSS;
  }
  if (node.contentSet && /unique/i.test(node.contentSet)) {
    return VIS_UNIQUE;
  }
  if (Array.isArray(node.mechanics) && node.mechanics.length > 0) {
    const key = `m:${node.mechanics[0]}`;
    let cached = _visDynCache.get(key);
    if (!cached) {
      cached = Object.freeze({ label: node.mechanics[0], icon: 'waystone', color: PALETTE.cyan, u32: COLOR_DEFAULT });
      visDynCachePut(key, cached);
    }
    return cached;
  }
  if (Array.isArray(node.contentTraits) && node.contentTraits.length > 0) {
    const key = `t:${node.contentTraits[0]}`;
    let cached = _visDynCache.get(key);
    if (!cached) {
      cached = Object.freeze({
        label: node.contentTraits[0],
        icon: 'waystone',
        color: PALETTE.emerald,
        u32: COLOR_DEFAULT,
      });
      visDynCachePut(key, cached);
    }
    return cached;
  }
  return null;
}

function gridKey(node) {
  if (!node) return null;
  if (Number.isFinite(node.gridX) && Number.isFinite(node.gridY)) {
    return `${node.gridX},${node.gridY}`;
  }
  return null;
}

function syncSelection() {
  if (selectedNodeKey == null || !lastGraph || !lastGraph.nodes) return;
  const nodes = lastGraph.nodes;
  if (
    selectedNodeIndex >= 0 &&
    selectedNodeIndex < nodes.length &&
    gridKey(nodes[selectedNodeIndex]) === selectedNodeKey
  ) {
    return;
  }
  for (let i = 0; i < nodes.length; i++) {
    if (gridKey(nodes[i]) === selectedNodeKey) {
      selectedNodeIndex = i;
      return;
    }
  }
}

function buildBlockedGridSet(graph) {
  const blocked = new Set();
  if (!graph || !Array.isArray(graph.nodes)) return blocked;
  for (let i = 0; i < graph.nodes.length; i++) {
    const n = graph.nodes[i];
    if (!n || !Number.isFinite(n.gridX) || !Number.isFinite(n.gridY)) continue;
    if (n.isNonMapWidget || n.isFailed || n.isUnset || n.isCompleted) {
      blocked.add(`${n.gridX},${n.gridY}`);
    }
  }
  return blocked;
}

function getRitualDetailsCached(p, panelAddr) {
  const now = Date.now();
  if (!p || !panelAddr || POE2Cache.inLoadingTransition || !isInGameMemorySafe(p)) return null;
  if (_ritualDetailsPanel === panelAddr && now - _ritualDetailsAt < RITUAL_READ_TTL_MS) {
    return _ritualDetailsCache;
  }
  _ritualDetailsPanel = panelAddr;
  _ritualDetailsAt = now;
  try {
    _ritualDetailsCache = readAtlasRitualLineDetails(p, panelAddr);
  } catch (_) {
    _ritualDetailsCache = null;
  }
  return _ritualDetailsCache;
}

function getRitualLineBasicCached(p, panelAddr) {
  const now = Date.now();
  if (!p || !panelAddr || POE2Cache.inLoadingTransition || !isInGameMemorySafe(p)) return null;
  if (_ritualLineBasicPanel === panelAddr && now - _ritualLineBasicAt < RITUAL_READ_TTL_MS) {
    return _ritualLineBasicCache;
  }
  _ritualLineBasicPanel = panelAddr;
  _ritualLineBasicAt = now;
  try {
    _ritualLineBasicCache = readAtlasRitualLine(p, panelAddr);
  } catch (_) {
    _ritualLineBasicCache = null;
  }
  return _ritualLineBasicCache;
}

function isAtlasApiReady(p) {
  if (!p || POE2Cache.inLoadingTransition || !isInGameMemorySafe(p)) return false;
  const ai = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  if (ai && (ai.isLoaded === false || ai.isValid === false)) return false;
  return true;
}

const MAX_SEEN_CITADEL_KEYS = 256;
let _atlasAreaSub = null;

function invalidateAtlasRuntimeCaches() {
  lastGraph = null;
  lastGraphSig = '';
  lastPopupRect = null;
  _lastPopupPollAt = 0;
  lastAtlasVisible = false;
  citadelsCache = [];
  selectedNodeIndex = -1;
  selectedNodeKey = null;
  lastActivationResult = null;
  lastProbeResult = null;
  _hideoutCache = [];
  _hideoutCacheAt = 0;
  _hideoutCacheSig = '';
  _ritualDetailsCache = null;
  _ritualDetailsPanel = 0;
  _ritualDetailsAt = 0;
  _ritualLineBasicCache = null;
  _ritualLineBasicPanel = 0;
  _ritualLineBasicAt = 0;
  _ritualCachePreds = new Map();
  _ritualCacheKey = '';
  _ritualCacheAt = 0;
  _ritualPreviewKey = '';
  _ritualPreviewRolls = [];
  _ritualMatrixKey = '';
  _ritualMatrixRows = [];
  _inspectorMemoKey = '';
  _inspectorMemoData = null;
  _inspectorMemoGraph = null;
  _inspectorRowCap = INSPECTOR_PAGE_SIZE;
  route = null;
  clearRouteGoal();
  tourRoute = null;
  _graphStatsGraph = null;
  _miniLayoutGraph = null;
  _miniPosKey = '';
  _miniPosByIdx.clear();
  _ritualTopPredsMap = null;
  _ritualTopPredsList = [];
  _ritualJackSum = null;
  _citSortMemo = { src: null, len: -1, colIdx: -1, asc: true, rows: [] };
  _hoSortMemo = { src: null, len: -1, q: '', colIdx: -1, asc: true, rows: [] };
  _ritSortMemo = { src: null, len: -1, colIdx: -1, asc: true, rows: [] };
  AtlasGraph.clearAtlasGraphCache();
}

function resetAtlasSessionState() {
  _seenCitadelKeys.clear();
  tourStops = [];
  invalidateAtlasRuntimeCaches();
}

onSessionReset(() => {
  resetAtlasSessionState();
  _loadedPlayerName = null;
});

function ensureAtlasAreaSub() {
  if (_atlasAreaSub || typeof POE2Cache.onAreaChange !== 'function') return;
  _atlasAreaSub = POE2Cache.onAreaChange(() => {
    invalidateAtlasRuntimeCaches();
  });
}

function teardownAtlasAreaSub() {
  if (typeof _atlasAreaSub === 'function') {
    try {
      _atlasAreaSub();
    } catch (_) {}
  } else if (_atlasAreaSub && typeof _atlasAreaSub.dispose === 'function') {
    try {
      _atlasAreaSub.dispose();
    } catch (_) {}
  }
  _atlasAreaSub = null;
}

function rememberCitadelKey(key) {
  if (_seenCitadelKeys.has(key)) return;
  if (_seenCitadelKeys.size >= MAX_SEEN_CITADEL_KEYS) {
    const oldest = _seenCitadelKeys.keys().next().value;
    if (oldest !== undefined) _seenCitadelKeys.delete(oldest);
  }
  _seenCitadelKeys.add(key);
}

function refreshAtlasGraph(force = false) {
  const p = getPoe2();
  if (!isAtlasApiReady(p)) return;
  const now = Date.now();
  const minInterval = lastAtlasVisible ? GRAPH_REFRESH_VISIBLE_MS : GRAPH_REFRESH_HIDDEN_MS;
  if (!force && now - lastRefreshAt < minInterval) return;

  lastRefreshAt = now;

  if (!force && !lastAtlasVisible && typeof p.getAtlasNodes === 'function') {
    let visProbe;
    try {
      visProbe = p.getAtlasNodes({ includeHidden: false });
    } catch (_) {
      visProbe = null;
    }
    if (!visProbe || !visProbe.isValid || visProbe.isVisible === false) {
      lastAtlasVisible = false;
      return;
    }
  }

  const prevVisible = lastAtlasVisible;
  const graph = AtlasGraph.readAtlasGraph(p, { includeHidden: true, force });
  if (graph && graph.isValid) {
    lastAtlasVisible = isAtlasVisible(graph);
    const sig = computeGraphStateSignature(graph);
    const stateChanged = !lastGraph || sig !== lastGraphSig;
    const hadExplicitGoal = Boolean(routeGoalAddr || routeGoalGridKey);
    if (stateChanged) {
      route = null;
      _routeNodeSet = new Set();
      tourRoute = null;
      _hideoutCacheAt = 0;
      _inspectorMemoKey = '';
      _inspectorMemoData = null;
      lastGraphSig = sig;
    } else if (route && Array.isArray(route.path)) {
      for (const idx of route.path) {
        if (idx < 0 || idx >= graph.nodes.length || graph.nodes[idx]?.isFailed) {
          route = null;
          break;
        }
      }
    }
    lastGraph = graph;
    if (stateChanged && hadExplicitGoal) {
      let resolvedGoal = null;
      if (routeGoalAddr) {
        const targetAddr = Math.floor(routeGoalAddr);
        resolvedGoal = graph.nodes.find((n) => n.address === targetAddr) || null;
      }
      if (!resolvedGoal && routeGoalGridKey) {
        resolvedGoal = graph.nodes.find((n) => !n.isNonMapWidget && gridKey(n) === routeGoalGridKey) || null;
        if (resolvedGoal) routeGoalAddr = resolvedGoal.address || 0;
      }
      if (!resolvedGoal || resolvedGoal.isCompleted || resolvedGoal.isFailed) {
        clearRouteGoal();
      } else {
        computeCurrentRoute();
      }
    }
    if (stateChanged && tourStops.length > 0) {
      recomputeTour();
    }
    if (force || stateChanged || (!prevVisible && lastAtlasVisible) || citadelsCache.length === 0) {
      const avoidText =
        typeof ImGui !== 'undefined' && ImGui
          ? String(getPersistentMV(ImGui, 'atlas:avoidVar', 'Sun Temple, Molten Vault').value || '')
          : 'Sun Temple, Molten Vault';
      citadelsCache = AtlasGraph.triangulateCitadels(graph, {
        avoidText,
        preferMechanicsInTransit: Boolean(_settings.preferMechanicsInTransit),
        mechanicWeights: _settings.mechanicWeights,
      });
      for (let i = 0; i < citadelsCache.length; i++) {
        const c = citadelsCache[i];
        const key = `${c.name}@${c.gridX},${c.gridY}`;
        if (!c.isCompleted && !_seenCitadelKeys.has(key)) {
          rememberCitadelKey(key);
          pushToast('Citadel Discovered', `${c.name} (${Math.round(c.gridDistance)}u)`, 'gold', 5.0);
        } else {
          rememberCitadelKey(key);
        }
      }
    }
  } else {
    lastAtlasVisible = false;
  }
}

export function computeMultiStopTour(graph, stopIndices, opts = {}) {
  if (!graph || !graph.isValid || !Array.isArray(stopIndices) || stopIndices.length === 0) return null;
  const uniqueStops = [];
  for (let i = 0; i < stopIndices.length; i++) {
    const idx = stopIndices[i];
    if (Number.isInteger(idx) && idx >= 0 && idx < graph.nodes.length && !uniqueStops.includes(idx)) {
      uniqueStops.push(idx);
    }
  }
  if (uniqueStops.length === 0) return null;

  const frontierStart = opts.frontierStart !== false;
  const avoidText = String(opts.avoidText || '');
  const transitOpts = {
    avoidText,
    preferMechanicsInTransit:
      opts.preferMechanicsInTransit !== undefined
        ? Boolean(opts.preferMechanicsInTransit)
        : Boolean(_settings.preferMechanicsInTransit),
    mechanicWeights: opts.mechanicWeights || _settings.mechanicWeights,
  };
  const hasExplicitStart = Number.isInteger(opts.startIdx) && opts.startIdx >= 0 && opts.startIdx < graph.nodes.length;

  if (typeof AtlasGraph.planMultiStopTour === 'function') {
    const startArg = hasExplicitStart ? opts.startIdx : frontierStart ? true : uniqueStops[0];
    const coreRes = AtlasGraph.planMultiStopTour(graph, startArg, uniqueStops, transitOpts);
    const corePath = coreRes && (Array.isArray(coreRes.fullPath) ? coreRes.fullPath : coreRes.path);
    if (coreRes && Array.isArray(corePath) && corePath.length > 0) {
      const coreOrder = Array.isArray(coreRes.order)
        ? coreRes.order
        : Array.isArray(coreRes.stopOrder)
          ? coreRes.stopOrder
          : uniqueStops;
      const coreDisconnected =
        typeof coreRes.disconnected === 'boolean'
          ? coreRes.disconnected
          : Array.isArray(coreRes.unreachable) && coreRes.unreachable.length > 0;
      return {
        path: corePath,
        totalHops: Number.isFinite(coreRes.totalHops) ? coreRes.totalHops : Math.max(0, corePath.length - 1),
        totalCost: Number(coreRes.totalCost ?? coreRes.cost ?? Math.max(0, corePath.length - 1)),
        stopOrder: coreOrder,
        disconnected: coreDisconnected,
      };
    }
  }

  const remaining = uniqueStops.slice();
  const fullPath = [];
  const stopOrder = [];
  let totalCost = 0;
  let curStart = hasExplicitStart ? opts.startIdx : frontierStart;
  let disconnected = false;

  while (remaining.length > 0) {
    let bestLeg = null;
    let bestRemIdx = -1;
    for (let i = 0; i < remaining.length; i++) {
      const leg = AtlasGraph.computeAtlasRoute(graph, curStart, remaining[i], transitOpts);
      if (leg && !leg.disconnected && Array.isArray(leg.path) && leg.path.length > 0) {
        if (!bestLeg || leg.cost < bestLeg.cost) {
          bestLeg = leg;
          bestRemIdx = i;
        }
      }
    }
    if (!bestLeg || bestRemIdx < 0) {
      disconnected = true;
      break;
    }
    const chosenStop = remaining.splice(bestRemIdx, 1)[0];
    stopOrder.push(chosenStop);
    totalCost += Number(bestLeg.cost) || 0;
    for (let k = 0; k < bestLeg.path.length; k++) {
      const nodeIdx = bestLeg.path[k];
      if (fullPath.length > 0 && fullPath[fullPath.length - 1] === nodeIdx) continue;
      fullPath.push(nodeIdx);
    }
    curStart = chosenStop;
  }

  return {
    path: fullPath,
    totalHops: Math.max(0, fullPath.length - 1),
    totalCost,
    stopOrder,
    disconnected,
  };
}

function togglePinTourStop(nodeIdx) {
  if (!lastGraph || !lastGraph.nodes || !lastGraph.nodes[nodeIdx]) return;
  const n = lastGraph.nodes[nodeIdx];
  const key = gridKey(n) || String(nodeIdx);
  const existing = tourStops.findIndex((s) => s.key === key);
  if (existing >= 0) {
    tourStops.splice(existing, 1);
    pushToast('Tour Stop Removed', n.shortName || `Node #${nodeIdx}`, 'info', 2.0);
  } else {
    if (tourStops.length >= MAX_TOUR_STOPS) {
      pushToast('Tour Full', `Max ${MAX_TOUR_STOPS} stops pinned (remove one first)`, 'warn', 2.2);
      return;
    }
    tourStops.push({
      key,
      nodeIdx,
      address: n.address || 0,
      name: n.shortName || n.fullName || `Node #${nodeIdx}`,
      gridX: n.gridX,
      gridY: n.gridY,
    });
    pushToast('Tour Stop Pinned', `#${tourStops.length}: ${n.shortName || `Node #${nodeIdx}`}`, 'cyan', 2.0);
  }
  recomputeTour();
}

function resolveTourStopIndices() {
  if (!lastGraph || !Array.isArray(lastGraph.nodes)) return [];
  const out = [];
  for (let i = 0; i < tourStops.length; i++) {
    const st = tourStops[i];
    let idx = st.nodeIdx;
    if (!lastGraph.nodes[idx] || gridKey(lastGraph.nodes[idx]) !== st.key) {
      idx = lastGraph.nodes.findIndex((n) => gridKey(n) === st.key);
      st.nodeIdx = idx;
    }
    if (idx >= 0) out.push(idx);
  }
  return out;
}

function recomputeTour() {
  const indices = resolveTourStopIndices();
  if (indices.length === 0 || !lastGraph || !lastGraph.isValid) {
    tourRoute = null;
    return null;
  }
  const avoidText =
    typeof ImGui !== 'undefined' && ImGui
      ? String(getPersistentMV(ImGui, 'atlas:avoidVar', 'Sun Temple, Molten Vault').value || '')
      : 'Sun Temple, Molten Vault';
  const startIdx =
    _settings.routeFromCurrent && Number.isInteger(lastGraph.currentNodeIdx) && lastGraph.currentNodeIdx >= 0
      ? lastGraph.currentNodeIdx
      : null;
  tourRoute = computeMultiStopTour(lastGraph, indices, {
    frontierStart: Boolean(_settings.frontierStart),
    startIdx,
    avoidText,
    preferMechanicsInTransit: Boolean(_settings.preferMechanicsInTransit),
    mechanicWeights: _settings.mechanicWeights,
  });
  return tourRoute;
}

function nodeMatchesOrQuery(node, query) {
  const raw = String(query || '').trim();
  if (!raw) return true;
  if (!raw.includes('|')) return AtlasGraph.nodeMatchesText(node, raw);
  const parts = raw.split('|');
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i].trim();
    if (part && AtlasGraph.nodeMatchesText(node, part)) return true;
  }
  return false;
}

function rectsOverlap(r1, r2) {
  return !(r1.x + r1.width < r2.x || r2.x + r2.width < r1.x || r1.y + r1.height < r2.y || r2.y + r2.height < r1.y);
}

function nodeCenterInto(n, out) {
  const h = BASE_SQUARE_SIZE * (n.zoomX || 1) * 0.5;
  out.x = (n.screenX || 0) + h;
  out.y = (n.screenY || 0) + h;
  return out;
}
const _routeCenterA = { x: 0, y: 0 };
const _routeCenterB = { x: 0, y: 0 };
const COLOR_TOUR_LINE = colorToU32(0.22, 0.88, 0.98, 0.6);
const COLOR_ROUTE_LINE = colorToU32(0.95, 0.72, 0.25, 0.55);
const COLOR_ROUTE_GOAL_RING = colorToU32(0.2, 0.9, 0.4, 1.0);
const COLOR_ROUTE_GOAL_TEXT = colorToU32(0.2, 0.95, 0.45, 1.0);
const COLOR_ROUTE_START = colorToU32(0.25, 0.85, 0.95, 1.0);

function findGoalIndex(nodes) {
  if (typeof ImGui === 'undefined' || !ImGui) return -1;
  const q = String(getPersistentMV(ImGui, 'atlas:desiredVar', '').value || '').trim();
  if (!q) return -1;
  const vp =
    typeof ImGui !== 'undefined' && typeof ImGui.getMainViewport === 'function' ? ImGui.getMainViewport() : null;
  const cx = (vp?.size?.x || 1920) / 2;
  const cy = (vp?.size?.y || 1080) / 2;
  let best = -1;
  let bestScore = -Infinity;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (n.isNonMapWidget || n.isCompleted || n.isFailed || n.isUnset) continue;
    if (!nodeMatchesOrQuery(n, q)) continue;
    const dist = Math.hypot((n.screenX || 0) - cx, (n.screenY || 0) - cy);
    const sc =
      AtlasGraph.scoreAtlasNode(n, {
        allowCompleted: false,
        preferredBiome: _settings.biomeHighlightFilter,
        mechanicWeights: _settings.mechanicWeights,
      }) -
      dist * 0.05;
    if (sc > bestScore) {
      bestScore = sc;
      best = i;
    }
  }
  return best;
}

function computeCurrentRoute() {
  if (!lastGraph || !lastGraph.isValid) {
    route = null;
    _routeNodeSet = new Set();
    return null;
  }
  const nodes = lastGraph.nodes;
  let goal = -1;
  let explicit = false;

  if (routeGoalAddr || routeGoalGridKey) {
    if (routeGoalAddr) {
      const targetAddr = Math.floor(routeGoalAddr);
      goal = nodes.findIndex((n) => n.address === targetAddr);
    }
    if (goal < 0 && routeGoalGridKey) {
      goal = nodes.findIndex((n) => !n.isNonMapWidget && gridKey(n) === routeGoalGridKey);
      if (goal >= 0) routeGoalAddr = nodes[goal].address || 0;
    }
    explicit = true;
  } else {
    goal = findGoalIndex(nodes);
  }

  if (goal < 0 || goal >= nodes.length) {
    route = null;
    _routeNodeSet = new Set();
    return null;
  }
  if (!explicit && nodes[goal].isCompleted) {
    route = null;
    _routeNodeSet = new Set();
    return null;
  }

  const avoidText =
    typeof ImGui !== 'undefined' && ImGui
      ? String(getPersistentMV(ImGui, 'atlas:avoidVar', 'Sun Temple, Molten Vault').value || '')
      : 'Sun Temple, Molten Vault';
  const startArg =
    _settings.routeFromCurrent && Number.isInteger(lastGraph.currentNodeIdx) && lastGraph.currentNodeIdx >= 0
      ? lastGraph.currentNodeIdx
      : Boolean(_settings.frontierStart);
  const res = AtlasGraph.computeAtlasRoute(lastGraph, startArg, goal, {
    avoidText,
    preferMechanicsInTransit: Boolean(_settings.preferMechanicsInTransit),
    mechanicWeights: _settings.mechanicWeights,
  });
  route = res;
  _routeNodeSet = new Set(Array.isArray(res?.path) ? res.path : []);
  return res;
}

export function selectBestPresetGoalNode(
  graph,
  presetId,
  citadels = citadelsCache,
  preferredBiome = _settings.biomeHighlightFilter
) {
  if (!graph || !Array.isArray(graph.nodes) || graph.nodes.length === 0) return null;
  if (presetId === 'nearest_citadel' && Array.isArray(citadels) && citadels.length > 0) {
    const nextCit =
      citadels.find((c) => !c.isCompleted && c.hops !== null) || citadels.find((c) => !c.isCompleted) || null;
    return nextCit ? graph.nodes[nextCit.nodeIdx] || null : null;
  }
  if (presetId === 'corrupted_nexus') {
    const clusters = AtlasGraph.findCorruptedAndCleansedClusters(graph);
    if (clusters.nexuses.length > 0) return clusters.nexuses[0].node || null;
    if (clusters.cleansedClusters.length > 0) return clusters.cleansedClusters[0].node || null;
    return null;
  }
  if (presetId !== 'breach_ritual' && presetId !== 'open_layouts') return null;

  const hops =
    Array.isArray(graph.adj) && graph.adj.length === graph.nodes.length
      ? AtlasGraph.computeFrontierBfsHops(graph)
      : null;
  let hasFrontier = false;
  if (hops) {
    for (let i = 0; i < hops.length; i++) {
      if (hops[i] >= 0) {
        hasFrontier = true;
        break;
      }
    }
  }

  let bestReachable = null;
  let bestReachableScore = -Infinity;
  let bestFallback = null;
  let bestFallbackScore = -Infinity;

  for (let i = 0; i < graph.nodes.length; i++) {
    const n = graph.nodes[i];
    if (!n || n.isNonMapWidget || n.isCompleted || n.isFailed || n.isUnset) continue;
    let sc;
    if (presetId === 'breach_ritual') {
      if (!AtlasGraph.nodeMatchesText(n, 'breach') && !AtlasGraph.nodeMatchesText(n, 'ritual')) continue;
      sc = AtlasGraph.scoreAtlasNode(n, {
        allowCompleted: false,
        preferredBiome,
        mechanicWeights: _settings.mechanicWeights,
      });
    } else {
      if (!Number.isFinite(n.layoutTier) || n.layoutTier > 1) continue;
      sc =
        AtlasGraph.scoreAtlasNode(n, {
          allowCompleted: false,
          preferredBiome,
          mechanicWeights: _settings.mechanicWeights,
        }) + (n.layoutTier === 0 ? 25 : 0);
    }
    const h = hops ? hops[i] : -1;
    if (hasFrontier && h >= 0) {
      const adjScore = sc - h * 15;
      if (adjScore > bestReachableScore) {
        bestReachableScore = adjScore;
        bestReachable = n;
      }
    } else if (sc > bestFallbackScore) {
      bestFallbackScore = sc;
      bestFallback = n;
    }
  }
  return bestReachable || bestFallback;
}

function applyRoutePreset(presetId) {
  const preset = ATLAS_ROUTE_PRESETS.find((p) => p.id === presetId);
  if (!preset) return;
  _activePresetId = preset.id;
  const desiredMV = getPersistentMV(ImGui, 'atlas:desiredVar', '');
  desiredMV.value = preset.query;
  clearRouteGoal();
  const directGoal = selectBestPresetGoalNode(lastGraph, preset.id, citadelsCache);
  if (directGoal) {
    setRouteGoalNode(directGoal);
    if (!preset.query && directGoal.shortName) desiredMV.value = directGoal.shortName;
  }
  const r = computeCurrentRoute();
  pushToast(
    `Preset: ${preset.label}`,
    r && !r.disconnected ? `Armed (${r.hops ?? 0} hops)` : 'No matching uncompleted map found',
    r && !r.disconnected ? preset.tone || 'gold' : 'warn',
    2.5
  );
}

function drawArrowToTarget(dl, screenCenter, targetPos, screenWidth, screenHeight, color) {
  const dx = targetPos.x - screenCenter.x;
  const dy = targetPos.y - screenCenter.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 1) return;

  const dirX = dx / dist;
  const dirY = dy / dist;
  const margin = 40;
  let t = 10000;

  if (Math.abs(dirX) > 0.001) {
    const tx1 = (margin - screenCenter.x) / dirX;
    const tx2 = (screenWidth - margin - screenCenter.x) / dirX;
    if (tx1 > 0) t = Math.min(t, tx1);
    if (tx2 > 0) t = Math.min(t, tx2);
  }
  if (Math.abs(dirY) > 0.001) {
    const ty1 = (margin - screenCenter.y) / dirY;
    const ty2 = (screenHeight - margin - screenCenter.y) / dirY;
    if (ty1 > 0) t = Math.min(t, ty1);
    if (ty2 > 0) t = Math.min(t, ty2);
  }

  const tipX = screenCenter.x + dirX * t;
  const tipY = screenCenter.y + dirY * t;
  dl.addLine({ x: screenCenter.x + dirX * 50, y: screenCenter.y + dirY * 50 }, { x: tipX, y: tipY }, color, 3);

  const arrowSize = 15;
  const perpX = -dirY;
  const perpY = dirX;
  dl.addTriangleFilled(
    { x: tipX, y: tipY },
    { x: tipX - dirX * arrowSize + perpX * arrowSize * 0.5, y: tipY - dirY * arrowSize + perpY * arrowSize * 0.5 },
    { x: tipX - dirX * arrowSize - perpX * arrowSize * 0.5, y: tipY - dirY * arrowSize - perpY * arrowSize * 0.5 },
    color
  );
}

const _atlasP0 = { x: 0, y: 0 };
const _atlasP1 = { x: 0, y: 0 };
const _atlasBox = { x: 0, y: 0, width: 0, height: 0 };
const _atlasEdgeA = { x: 0, y: 0 };
const _atlasEdgeB = { x: 0, y: 0 };
const COLOR_ATLAS_FAILED = colorToU32(0.85, 0.2, 0.2, 0.55);
const COLOR_ATLAS_DIM_BIOME = colorToU32(0.42, 0.42, 0.46, 0.32);
const COLOR_ATLAS_HIDDEN = colorToU32(0.5, 0.5, 0.5, 0.45);
const COLOR_ATLAS_CURRENT = colorToU32(PALETTE.cyan[0], PALETTE.cyan[1], PALETTE.cyan[2], 0.96);
const COLOR_ATLAS_SUB_TEXT = colorToU32(0.55, 0.85, 1.0, 1.0);
const COLOR_ATLAS_EDGE = colorToU32(0.7, 0.7, 0.7, 0.35);

function drawOverlayNodes(dl, nodes, screenCenter, screenWidth, screenHeight) {
  const highlightAll = Boolean(_settings.highlightAll);
  const highlightSelected = Boolean(_settings.highlightSelected);
  const drawBiomeBorders = Boolean(_settings.drawBiomeBorders);
  const biomeFilter = String(_settings.biomeHighlightFilter || 'all');
  const biomeFilterActive = biomeFilter !== 'all';
  const margin = 50;

  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (node.isNonMapWidget) continue;

    const px = node.screenX || 0;
    const py = node.screenY || 0;
    const isSelected = i === selectedNodeIndex;
    const isOnScreen = px > -margin && py > -margin && px < screenWidth + margin && py < screenHeight + margin;

    if (!isOnScreen && !isSelected) continue;
    if (isSelected && !isOnScreen) {
      if (highlightAll || highlightSelected) {
        _atlasP0.x = px;
        _atlasP0.y = py;
        drawArrowToTarget(dl, screenCenter, _atlasP0, screenWidth, screenHeight, COLOR_ARROW);
      }
      continue;
    }

    const squareSize = BASE_SQUARE_SIZE * (node.zoomX || 1);
    const vis = classifyNodeVisual(node);
    const biomeInfo = Object.prototype.hasOwnProperty.call(node, 'biome')
      ? node.biome
      : AtlasGraph.classifyNodeBiome(node);
    const matchesBiome = Boolean(biomeInfo && biomeInfo.id === biomeFilter);

    if (!(highlightAll || (highlightSelected && isSelected) || Boolean(vis) || matchesBiome)) continue;

    if (lastPopupRect && lastPopupRect.isVisible) {
      _atlasBox.x = px;
      _atlasBox.y = py;
      _atlasBox.width = squareSize;
      _atlasBox.height = squareSize;
      if (rectsOverlap(_atlasBox, lastPopupRect)) continue;
    }

    let color = vis ? vis.u32 : COLOR_DEFAULT;
    let thickness = vis ? 2 : 1;
    if (node.isFailed) {
      color = COLOR_ATLAS_FAILED;
      thickness = 1;
    } else if (biomeFilterActive && !matchesBiome && !isSelected) {
      color = COLOR_ATLAS_DIM_BIOME;
      thickness = 1;
    } else if (!node.isVisible && !vis && !matchesBiome) {
      color = COLOR_ATLAS_HIDDEN;
    }

    if (isSelected) {
      color = COLOR_SELECTED;
      thickness = 3;
    }

    _atlasP0.x = px;
    _atlasP0.y = py;
    _atlasP1.x = px + squareSize;
    _atlasP1.y = py + squareSize;
    dl.addRect(_atlasP0, _atlasP1, color, 0, 0, thickness);

    if (biomeInfo && (matchesBiome || (drawBiomeBorders && !biomeFilterActive && !node.isFailed))) {
      const bCol = colorToU32(biomeInfo.rgba[0], biomeInfo.rgba[1], biomeInfo.rgba[2], matchesBiome ? 1.0 : 0.78);
      const pad = matchesBiome ? 3 : 2;
      _atlasP0.x = px - pad;
      _atlasP0.y = py - pad;
      _atlasP1.x = px + squareSize + pad;
      _atlasP1.y = py + squareSize + pad;
      dl.addRect(_atlasP0, _atlasP1, bCol, 3, 0, matchesBiome ? 2.6 : 1.5);
      if (matchesBiome) {
        _atlasP0.x = px + 2;
        _atlasP0.y = py - 14;
        dl.addText(rawDrawText(biomeInfo.shortTag), _atlasP0, bCol);
      }
    }

    if (node.isCurrent) {
      _atlasP0.x = px - 4;
      _atlasP0.y = py - 4;
      _atlasP1.x = px + squareSize + 4;
      _atlasP1.y = py + squareSize + 4;
      dl.addRect(_atlasP0, _atlasP1, COLOR_ATLAS_CURRENT, 4, 0, 2.5);
      _atlasP0.x = px + 2;
      _atlasP0.y = py + squareSize + 5;
      dl.addText(rawDrawText('YOU'), _atlasP0, COLOR_ATLAS_CURRENT);
    }

    if (isSelected) {
      _atlasP0.x = px + squareSize + 5;
      _atlasP0.y = py;
      dl.addText(rawDrawText(`[${i}] ${node.shortName || 'Node ' + i}`), _atlasP0, COLOR_SELECTED);
      if (node.mechanics.length > 0 || node.contentTraits.length > 0) {
        const sub = rawDrawText(node.mechanics.concat(node.contentTraits).slice(0, 3).join(', '));
        _atlasP0.y = py + 16;
        dl.addText(sub, _atlasP0, COLOR_ATLAS_SUB_TEXT);
      }
    }
  }
}

function drawOverlayCitadelsAndEdges(dl, nodes, screenCenter, screenWidth, screenHeight) {
  if (_settings.drawCitadelCompass && citadelsCache.length > 0) {
    for (let i = 0; i < citadelsCache.length; i++) {
      const cit = citadelsCache[i];
      const livePos = resolveLiveCitadelPos(cit, nodes);
      const onScr = livePos.x > 0 && livePos.y > 0 && livePos.x < screenWidth && livePos.y < screenHeight;
      if (!onScr) {
        drawArrowToTarget(dl, screenCenter, livePos, screenWidth, screenHeight, COLOR_CITADEL);
      } else {
        const half = BASE_SQUARE_SIZE * livePos.zoomX * 0.5;
        dl.addCircle({ x: livePos.x + half, y: livePos.y + half }, 24, COLOR_CITADEL, 24, 2.5);
      }
    }
  }

  if (_settings.drawWebEdges && lastGraph.adj) {
    const onScr = (x, y) =>
      Number.isFinite(x) && Number.isFinite(y) && x > -40 && y > -40 && x < screenWidth + 40 && y < screenHeight + 40;
    for (let i = 0; i < nodes.length; i++) {
      const na = nodes[i];
      if (!na || na.isNonMapWidget) continue;
      const halfA = BASE_SQUARE_SIZE * (na.zoomX || 1) * 0.5;
      _atlasEdgeA.x = (na.screenX || 0) + halfA;
      _atlasEdgeA.y = (na.screenY || 0) + halfA;
      if (!Number.isFinite(_atlasEdgeA.x) || !Number.isFinite(_atlasEdgeA.y)) continue;
      const aOn = onScr(_atlasEdgeA.x, _atlasEdgeA.y);
      for (const j of lastGraph.adj[i]) {
        if (j <= i) continue;
        const nb = nodes[j];
        if (!nb || nb.isNonMapWidget) continue;
        const halfB = BASE_SQUARE_SIZE * (nb.zoomX || 1) * 0.5;
        _atlasEdgeB.x = (nb.screenX || 0) + halfB;
        _atlasEdgeB.y = (nb.screenY || 0) + halfB;
        if (!Number.isFinite(_atlasEdgeB.x) || !Number.isFinite(_atlasEdgeB.y)) continue;
        if (!aOn && !onScr(_atlasEdgeB.x, _atlasEdgeB.y)) continue;
        dl.addLine(_atlasEdgeA, _atlasEdgeB, COLOR_ATLAS_EDGE, 1);
      }
    }
  }
}

function drawOverlayRoute(dl, nodes) {
  if (!_settings.drawRoute) return;
  const phaseFrac = ((typeof ImGui.getTime === 'function' ? ImGui.getTime() : 0) * 0.85) % 1;

  if (tourRoute && Array.isArray(tourRoute.path) && tourRoute.path.length >= 2) {
    let prev = null;
    let c = _routeCenterA;
    for (const idx of tourRoute.path) {
      const node = nodes[idx];
      if (!node) continue;
      nodeCenterInto(node, c);
      if (prev) {
        dl.addLine(prev, c, COLOR_TOUR_LINE, 2.5);
        drawChevrons(dl, prev, c, COLOR_TOUR, 7, 26, phaseFrac, 2.0);
      }
      prev = c;
      c = c === _routeCenterA ? _routeCenterB : _routeCenterA;
    }
    for (let s = 0; s < tourRoute.stopOrder.length; s++) {
      const n = nodes[tourRoute.stopOrder[s]];
      if (!n) continue;
      const sp = nodeCenterInto(n, _routeCenterA);
      dl.addCircle(sp, BASE_SQUARE_SIZE * (n.zoomX || 1) * 0.5 + 6, COLOR_TOUR, 20, 2.6);
      dl.addText(rawDrawText(`STOP #${s + 1}: ${n.shortName || ''}`), { x: sp.x + 10, y: sp.y - 18 }, COLOR_TOUR);
    }
    return;
  }

  if (route && Array.isArray(route.path) && route.path.length > 0) {
    let prev = null;
    let c = _routeCenterA;
    for (const idx of route.path) {
      const node = nodes[idx];
      if (!node) continue;
      nodeCenterInto(node, c);
      if (prev) {
        dl.addLine(prev, c, COLOR_ROUTE_LINE, 2.5);
        drawChevrons(dl, prev, c, COLOR_CITADEL, 8, 26, phaseFrac, 2.2);
      }
      prev = c;
      c = c === _routeCenterA ? _routeCenterB : _routeCenterA;
    }
    const g = nodes[route.goalIdx];
    if (g) {
      const gp = nodeCenterInto(g, _routeCenterA);
      dl.addCircle(gp, BASE_SQUARE_SIZE * (g.zoomX || 1) * 0.5 + 6, COLOR_ROUTE_GOAL_RING, 20, 3);
      dl.addText(
        rawDrawText(`GOAL: ${g.shortName || g.fullName || ''}${route.hops ? ` (${route.hops} hops)` : ''}`),
        { x: gp.x + 10, y: gp.y - 18 },
        COLOR_ROUTE_GOAL_TEXT
      );
    }
    if (route.startIdx >= 0 && nodes[route.startIdx]) {
      const s = nodes[route.startIdx];
      const sp = nodeCenterInto(s, _routeCenterA);
      dl.addCircle(sp, BASE_SQUARE_SIZE * (s.zoomX || 1) * 0.5 + 6, COLOR_ROUTE_START, 20, 3);
      dl.addText(
        rawDrawText(`START: ${s.shortName || s.fullName || ''}`),
        { x: sp.x + 10, y: sp.y - 18 },
        COLOR_ROUTE_START
      );
    }
  }
}

function drawOverlays(screenWidth, screenHeight) {
  if (!lastGraph || !lastGraph.isValid || !lastAtlasVisible) return;
  const dl = ImGui.getBackgroundDrawList();
  if (!dl) return;

  const nodes = lastGraph.nodes;
  const screenCenter = { x: screenWidth / 2, y: screenHeight / 2 };
  drawOverlayNodes(dl, nodes, screenCenter, screenWidth, screenHeight);
  drawOverlayCitadelsAndEdges(dl, nodes, screenCenter, screenWidth, screenHeight);
  drawOverlayRoute(dl, nodes);
}

export function sendSafeAtlasTraverse(node, opts = {}) {
  const p = getPoe2();
  if (!isAtlasApiReady(p)) {
    return { ok: false, error: 'Blocked during loading or non-InGame state' };
  }
  if (!node || !isUserPtr(node.address)) {
    return { ok: false, error: 'Invalid or null node address' };
  }
  if (!opts.skipVisibilityCheck && !lastAtlasVisible) {
    return { ok: false, error: 'Atlas panel is not visible' };
  }
  if (node.isFailed) {
    return { ok: false, error: 'Cannot traverse to a failed node' };
  }
  if (node.isCompleted) {
    return { ok: false, error: 'Node is already completed' };
  }
  if (!node.isSelectable) {
    return { ok: false, error: 'Node is not currently selectable on frontier' };
  }

  const addr = Math.floor(node.address);
  const gx = ri32(p, addr + OFFSETS.ATLAS_NODE.GridX);
  const gy = ri32(p, addr + OFFSETS.ATLAS_NODE.GridY);
  const coordX = Number.isFinite(gx) ? gx : node.gridX;
  const coordY = Number.isFinite(gy) ? gy : node.gridY;

  const pkt = buildTraversePacket(coordX, coordY);
  if (!pkt) {
    return { ok: false, error: `Invalid atlas grid coords (${coordX}, ${coordY})` };
  }
  const ok = sendPacketSafe(p, pkt);
  return { ok, a: coordX, b: coordY, pkt };
}

function onTick() {
  ensureAtlasAreaSub();
  if (POE2Cache.inLoadingTransition) return;
  loadAtlasSettings();
  refreshAtlasGraph(false);
}

function onDraw() {
  ensureAtlasAreaSub();
  const p = getPoe2();
  if (!isAtlasApiReady(p)) return;
  refreshAtlasGraph(false);
  if (!lastGraph || !lastGraph.isValid || !lastAtlasVisible) return;

  syncSelection();
  const popupNow = Date.now();
  if (popupNow - _lastPopupPollAt >= 60) {
    _lastPopupPollAt = popupNow;
    try {
      const rawPopup = typeof p.getAtlasPopupRect === 'function' ? p.getAtlasPopupRect() : null;
      lastPopupRect = rawPopup && isPlacedUiRect(rawPopup) ? rawPopup : null;
    } catch (_) {
      lastPopupRect = null;
    }
  }

  const vp = ImGui.getMainViewport();
  const screenWidth = vp && vp.size ? vp.size.x : 1920;
  const screenHeight = vp && vp.size ? vp.size.y : 1080;
  drawOverlays(screenWidth, screenHeight);
}

function clampZoom(z) {
  return Math.max(0.4, Math.min(5.0, Math.round(z * 10) / 10));
}

function handleMiniAtlasInteraction(hovered, active, mouse) {
  if (hovered && typeof ImGui.isKeyPressed === 'function') {
    const keyEq = ImGui.Key?.Equal;
    const keyAdd = ImGui.Key?.KeypadAdd;
    const keyMinus = ImGui.Key?.Minus;
    const keySub = ImGui.Key?.KeypadSubtract;
    if ((keyEq !== undefined && ImGui.isKeyPressed(keyEq)) || (keyAdd !== undefined && ImGui.isKeyPressed(keyAdd))) {
      _miniAtlas.zoom = clampZoom(_miniAtlas.zoom + 0.25);
    } else if (
      (keyMinus !== undefined && ImGui.isKeyPressed(keyMinus)) ||
      (keySub !== undefined && ImGui.isKeyPressed(keySub))
    ) {
      _miniAtlas.zoom = clampZoom(_miniAtlas.zoom - 0.25);
    }
  }

  if (hovered && typeof ImGui.isMouseClicked === 'function' && ImGui.isMouseClicked(MOUSE_BTN.LEFT)) {
    _miniAtlas.pressedOnCanvas = true;
    _miniAtlas.wasDrag = false;
    _miniAtlas.pressMouseX = mouse.x;
    _miniAtlas.pressMouseY = mouse.y;
  }

  if (active && typeof ImGui.isMouseDragging === 'function' && ImGui.isMouseDragging(MOUSE_BTN.LEFT, 4)) {
    _miniAtlas.wasDrag = true;
    if (!_miniAtlas.dragging) {
      _miniAtlas.dragging = true;
      _miniAtlas.dragStartMouseX = mouse.x;
      _miniAtlas.dragStartMouseY = mouse.y;
      _miniAtlas.dragStartPanX = _miniAtlas.panX;
      _miniAtlas.dragStartPanY = _miniAtlas.panY;
    } else {
      _miniAtlas.panX = _miniAtlas.dragStartPanX + (mouse.x - _miniAtlas.dragStartMouseX);
      _miniAtlas.panY = _miniAtlas.dragStartPanY + (mouse.y - _miniAtlas.dragStartMouseY);
    }
  } else {
    _miniAtlas.dragging = false;
  }
}

function drawMiniAtlasEdgesAndRoutes(dl, graph, validIndices, posByIdx, origin, pMax, nowSec) {
  const edgeCol = colorToU32(PALETTE.textMuted[0], PALETTE.textMuted[1], PALETTE.textMuted[2], 0.24);
  const near = (pt) => pt.x >= origin.x - 32 && pt.x <= pMax.x + 32 && pt.y >= origin.y - 32 && pt.y <= pMax.y + 32;

  if (Array.isArray(graph.adj)) {
    for (const i of validIndices) {
      const p1 = posByIdx.get(i);
      const nbrs = graph.adj[i];
      if (!p1 || !Array.isArray(nbrs)) continue;
      const aNear = near(p1);
      for (let j = 0; j < nbrs.length; j++) {
        const ni = nbrs[j];
        if (ni <= i) continue;
        const p2 = posByIdx.get(ni);
        if (!p2 || (!aNear && !near(p2))) continue;
        dl.addLine(p1, p2, edgeCol, 1.0);
      }
    }
  }

  const activeRoute = tourRoute && Array.isArray(tourRoute.path) && tourRoute.path.length >= 2 ? tourRoute : route;
  const isTourDraw = activeRoute === tourRoute && tourRoute != null;
  if (activeRoute && Array.isArray(activeRoute.path) && activeRoute.path.length >= 2) {
    const rPts = [];
    for (let k = 0; k < activeRoute.path.length; k++) {
      const p = posByIdx.get(activeRoute.path[k]);
      if (p) rPts.push(p);
    }
    if (rPts.length >= 2) {
      const routeCol = isTourDraw ? COLOR_TOUR : COLOR_SELECTED;
      const phaseFrac = (nowSec * 0.9) % 1;
      for (let k = 0; k < rPts.length - 1; k++) {
        dl.addLine(rPts[k], rPts[k + 1], routeCol, 2.6);
        drawChevrons(dl, rPts[k], rPts[k + 1], routeCol, 5.0, 26, phaseFrac, 1.8);
      }
    }
  }
}

function drawMiniAtlasNodesAndSignets(dl, nodes, validIndices, posByIdx, ctx) {
  const { origin, pMax, canvasCenter, vpRect, nodeR, hovered, mouse } = ctx;
  const mouseReleased = typeof ImGui.isMouseReleased === 'function' && ImGui.isMouseReleased(MOUSE_BTN.LEFT);
  const dragDist = Math.hypot(mouse.x - _miniAtlas.pressMouseX, mouse.y - _miniAtlas.pressMouseY);
  const clicked = hovered && _miniAtlas.pressedOnCanvas && !_miniAtlas.wasDrag && mouseReleased && dragDist < 4;
  if (mouseReleased) {
    _miniAtlas.pressedOnCanvas = false;
    _miniAtlas.wasDrag = false;
  }
  const shiftHeld =
    typeof ImGui.isKeyDown === 'function' &&
    ((ImGui.Key?.LeftShift !== undefined && ImGui.isKeyDown(ImGui.Key.LeftShift)) ||
      (ImGui.Key?.RightShift !== undefined && ImGui.isKeyDown(ImGui.Key.RightShift)));

  _stopIndexMap.clear();
  if (tourRoute && Array.isArray(tourRoute.stopOrder)) {
    for (let s = 0; s < tourRoute.stopOrder.length; s++) _stopIndexMap.set(tourRoute.stopOrder[s], s + 1);
  } else if (tourStops.length > 0) {
    for (let s = 0; s < tourStops.length; s++) _stopIndexMap.set(tourStops[s].nodeIdx, s + 1);
  }
  const stopIndexMap = _stopIndexMap;

  let hoveredIdx = -1;
  let edgeSignets = 0;
  for (const i of validIndices) {
    const n = nodes[i];
    const pt = posByIdx.get(i);
    if (!pt) continue;
    const inside = pt.x >= origin.x - 10 && pt.x <= pMax.x + 10 && pt.y >= origin.y - 10 && pt.y <= pMax.y + 10;

    if (!inside) {
      if (n.isCitadel && edgeSignets < 6) {
        drawEdgePointer(dl, canvasCenter, pt, vpRect, COLOR_CITADEL, {
          margin: 14,
          size: 8.5,
          icon: 'citadel',
          label: n.shortName || 'Citadel',
        });
        edgeSignets++;
      } else if (route && route.goalIdx === i && edgeSignets < 6) {
        drawEdgePointer(dl, canvasCenter, pt, vpRect, COLOR_SELECTED, {
          margin: 14,
          size: 7.5,
          icon: 'star',
          label: 'GOAL',
        });
        edgeSignets++;
      }
      continue;
    }

    const vis = classifyNodeVisual(n);
    const isSel = i === selectedNodeIndex;
    const fillCol = vis
      ? vis.u32
      : n.isFailed
        ? colorToU32(PALETTE.crimson)
        : n.isCompleted
          ? colorToU32(PALETTE.emerald)
          : n.isSelectable
            ? COLOR_SELECTED
            : colorToU32(PALETTE.textMuted);

    if (hovered && isCircleContains(mouse.x, mouse.y, pt.x, pt.y, nodeR + 4)) {
      hoveredIdx = i;
      if (clicked) {
        if (shiftHeld) togglePinTourStop(i);
        else {
          selectedNodeIndex = i;
          selectedNodeKey = gridKey(n);
        }
      }
    }

    if (vis && vis.icon) {
      drawVectorIcon(dl, vis.icon, pt, n.isCitadel ? nodeR + 2.5 : nodeR + 1.2, fillCol);
    } else {
      dl.addCircleFilled(pt, isSel ? nodeR + 2 : nodeR, fillCol, 12);
    }

    if (n.isCurrent) {
      dl.addCircle(pt, nodeR + 6, colorToU32(PALETTE.cyan), 18, 2.4);
    }
    if (stopIndexMap.has(i)) {
      dl.addCircle(pt, nodeR + 5, COLOR_TOUR, 16, 2.2);
    } else if (isSel || i === hoveredIdx) {
      dl.addCircle(pt, nodeR + 4, COLOR_SELECTED, 16, 2.0);
    }

    const stopNum = stopIndexMap.get(i) || 0;
    if (stopNum || n.isCurrent || n.isCitadel || isSel || i === hoveredIdx) {
      const baseLbl = n.shortName || n.fullName || `#${i}`;
      const lbl = stopNum ? `#${stopNum} ${baseLbl}` : n.isCurrent ? `YOU: ${baseLbl}` : baseLbl;
      const lblCol = stopNum
        ? COLOR_TOUR
        : n.isCurrent
          ? colorToU32(PALETTE.cyan)
          : n.isCitadel
            ? COLOR_CITADEL
            : COLOR_SELECTED;
      dl.addText(rawDrawText(lbl), { x: pt.x + nodeR + 5, y: pt.y - 6 }, lblCol);
    }
  }
  return hoveredIdx;
}

export function drawMiniAtlasCanvas(graph, opts = {}) {
  if (typeof ImGui === 'undefined' || !ImGui) return { hoveredIdx: -1, nodeCount: 0 };
  const dl = typeof ImGui.getWindowDrawList === 'function' ? ImGui.getWindowDrawList() : null;
  if (!dl || typeof ImGui.getCursorScreenPos !== 'function') return { hoveredIdx: -1, nodeCount: 0 };

  const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
  const effW = getEffectiveAvailWidth(ImGui, 520);
  const width = Math.max(240, Number(opts.width) || effW || 520);
  const height = Math.max(190, Number(opts.height) || 295);
  const origin = ImGui.getCursorScreenPos();
  const pMax = { x: origin.x + width, y: origin.y + height };
  const canvasCenter = { x: origin.x + width * 0.5, y: origin.y + height * 0.5 };
  const vpRect = { minX: origin.x, minY: origin.y, maxX: pMax.x, maxY: pMax.y };

  safeInvisibleButton(ImGui, opts.id || '##atlas_mini_canvas', width, height);
  const hovered = typeof ImGui.isItemHovered === 'function' ? ImGui.isItemHovered() : false;
  const active = typeof ImGui.isItemActive === 'function' ? ImGui.isItemActive() : false;
  const mouse = typeof ImGui.getMousePos === 'function' ? ImGui.getMousePos() : { x: -9999, y: -9999 };
  const nowSec = typeof ImGui.getTime === 'function' ? ImGui.getTime() : Date.now() * 0.001;

  handleMiniAtlasInteraction(hovered, active, mouse);

  dl.addRectFilled(origin, pMax, colorToU32(PALETTE.bgWell[0], PALETTE.bgWell[1], PALETTE.bgWell[2], 0.96), 6);
  if (typeof dl.addRect === 'function') {
    dl.addRect(origin, pMax, colorToU32(PALETTE.goldDim[0], PALETTE.goldDim[1], PALETTE.goldDim[2], 0.6), 6, 0, 1.2);
  }

  if (_miniLayoutGraph !== graph) {
    const valid = [];
    let bMinX = Infinity;
    let bMaxX = -Infinity;
    let bMinY = Infinity;
    let bMaxY = -Infinity;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (!n || n.isNonMapWidget || !Number.isFinite(n.gridX) || !Number.isFinite(n.gridY)) continue;
      valid.push(i);
      if (n.gridX < bMinX) bMinX = n.gridX;
      if (n.gridX > bMaxX) bMaxX = n.gridX;
      if (n.gridY < bMinY) bMinY = n.gridY;
      if (n.gridY > bMaxY) bMaxY = n.gridY;
    }
    _miniLayoutGraph = graph;
    _miniLayoutValidIndices = valid;
    _miniLayoutBounds = { minX: bMinX, maxX: bMaxX, minY: bMinY, maxY: bMaxY };
    _miniPosKey = '';
  }
  const validIndices = _miniLayoutValidIndices;
  const { minX, maxX, minY, maxY } = _miniLayoutBounds;

  if (validIndices.length === 0) {
    const emptyMsg = fitTextToWidth(
      ImGui,
      'Open the in-game Atlas once to cache nodes for offline pan/zoom exploration.',
      Math.max(120, width - 24)
    );
    const hasEmptyClip = typeof dl.pushClipRect === 'function' && typeof dl.popClipRect === 'function';
    if (hasEmptyClip) dl.pushClipRect(origin, pMax, true);
    try {
      dl.addText(
        rawDrawText(emptyMsg),
        { x: origin.x + 12, y: origin.y + height * 0.5 - 8 },
        colorToU32(PALETTE.textMuted)
      );
    } finally {
      if (hasEmptyClip) dl.popClipRect();
    }
    return { hoveredIdx: -1, nodeCount: 0 };
  }

  const spanX = Math.max(10, maxX - minX);
  const spanY = Math.max(10, maxY - minY);
  const midX = (minX + maxX) * 0.5;
  const midY = (minY + maxY) * 0.5;
  const baseScale = Math.min((width - 48) / spanX, (height - 48) / spanY);
  const scale = baseScale * Math.max(0.35, Math.min(6.0, _miniAtlas.zoom));
  const cx = canvasCenter.x + _miniAtlas.panX;
  const cy = canvasCenter.y + _miniAtlas.panY;

  const posKey = `${Math.round(cx * 2)}:${Math.round(cy * 2)}:${Math.round(scale * 1000)}:${validIndices.length}`;
  if (posKey !== _miniPosKey) {
    _miniPosByIdx.clear();
    for (let k = 0; k < validIndices.length; k++) {
      const i = validIndices[k];
      const n = nodes[i];
      _miniPosByIdx.set(i, { x: cx + (n.gridX - midX) * scale, y: cy - (n.gridY - midY) * scale });
    }
    _miniPosKey = posKey;
  }
  const posByIdx = _miniPosByIdx;

  const hasClip = typeof dl.pushClipRect === 'function' && typeof dl.popClipRect === 'function';
  if (hasClip) dl.pushClipRect(origin, pMax, true);

  let hoveredIdx;
  try {
    drawMiniAtlasEdgesAndRoutes(dl, graph, validIndices, posByIdx, origin, pMax, nowSec);
    const nodeR = Math.max(3.8, Math.min(8.5, 4.6 * Math.sqrt(_miniAtlas.zoom)));
    hoveredIdx = drawMiniAtlasNodesAndSignets(dl, nodes, validIndices, posByIdx, {
      origin,
      pMax,
      canvasCenter,
      vpRect,
      nodeR,
      hovered,
      mouse,
    });
    const rawFooter =
      isEmbeddedWindowMode() || width < 580
        ? `Nodes: ${validIndices.length} | ${_miniAtlas.zoom.toFixed(1)}x (+/-) | Drag:Pan | Shift+Click:Tour`
        : `Nodes: ${validIndices.length} | Zoom: ${_miniAtlas.zoom.toFixed(1)}x (+/-) | Drag: Pan | Click: Select | Shift+Click: Pin Tour`;
    dl.addText(
      rawDrawText(fitTextToWidth(ImGui, rawFooter, Math.max(120, width - 16))),
      { x: origin.x + 8, y: pMax.y - 17 },
      colorToU32(PALETTE.textSecondary)
    );
  } finally {
    if (hasClip) dl.popClipRect();
  }

  if (hoveredIdx >= 0 && nodes[hoveredIdx] && typeof ImGui.setTooltip === 'function') {
    const hn = nodes[hoveredIdx];
    const bosses = getNodeBossNames(hn);
    const enc = lookupBossEncounter({
      areaId: hn.worldAreaId || hn.areaId || hn.fullName || '',
      name: bosses[0] || hn.shortName || hn.fullName || '',
    });
    const lineage = lookupLineageAnomalyMap(hn);
    const lines = [
      `${hn.shortName || hn.fullName || `Node #${hoveredIdx}`} (${getLayoutTierRank(hn.layoutTier)}-Tier | Layout ${hn.layoutTier}/10)`,
      `Grid: (${hn.gridX}, ${hn.gridY}) | Status: ${hn.isFailed ? 'FAILED' : hn.isCompleted ? 'DONE' : hn.isSelectable ? 'SELECTABLE' : 'LOCKED'}`,
      hn.mechanics.length ? `Mechanics: ${hn.mechanics.join(', ')}` : 'Mechanics: Standard',
    ];
    if (lineage) {
      lines.push(`LINEAGE ANOMALY (${lineage.boss}): ${lineage.gems.join(', ')}`);
    }
    if (bosses.length > 0) lines.push(`Map Boss: ${bosses.join(', ')}`);
    if (enc) {
      lines.push(`Pinnacle Intel: ${enc.label}`);
      if (enc.flaskNotes) lines.push(`Prep: ${enc.flaskNotes}`);
      if (Array.isArray(enc.oneShots) && enc.oneShots.length > 0) {
        lines.push(`1-Shot: ${enc.oneShots[0]}`);
      }
    }
    lines.push('Click: Select | Shift+Click: Pin/Unpin Tour Stop');
    ImGui.setTooltip(escImGui(lines.join('\n')));
  }

  return { hoveredIdx, nodeCount: validIndices.length };
}

function drawAtlasAndRouterPanel() {
  const desiredVar = getPersistentMV(ImGui, 'atlas:desiredVar', '');
  const avoidVar = getPersistentMV(ImGui, 'atlas:avoidVar', 'Sun Temple, Molten Vault');

  const stats = getGraphStatsCached(lastGraph);
  const completed = stats.completedCount;
  const selectable = stats.selectableCount;
  const total = Math.max(1, stats.validCount);

  uiKpiStrip(ImGui, 'atlas_kpi_strip', [
    {
      label: 'Completed',
      value: `${completed}/${stats.validCount}`,
      ratio: completed / total,
      tone: 'ok',
      icon: 'waystone',
    },
    { label: 'Frontier', value: `${selectable}`, sub: 'Selectable', ratio: selectable / total, tone: 'gold' },
    {
      label: 'Citadels',
      value: `${citadelsCache.length}`,
      sub: citadelsCache[0]?.hops != null ? `${citadelsCache[0].hops}h near` : '',
      tone: citadelsCache.length ? 'amber' : 'muted',
      icon: 'citadel',
    },
    {
      label: 'Active Route',
      value: tourRoute ? `Tour ${tourRoute.totalHops}h` : route && !route.disconnected ? `${route.hops} hops` : 'None',
      sub: tourStops.length ? `${tourStops.length} stops` : '',
      tone: tourRoute ? 'cyan' : route && !route.disconnected ? 'gold' : 'muted',
    },
  ]);

  ImGui.spacing();

  uiPresetStrip(ImGui, 'atlas_route_presets', ATLAS_ROUTE_PRESETS, _activePresetId, {
    label: '1-Click Route Presets:',
    onSelect: (id) => applyRoutePreset(id),
  });

  gradientDivider(ImGui, { tone: 'gold', spacingY: 5 });

  withCard(ImGui, 'atlas_router_card', { title: 'Weighted Atlas Router & Multi-Stop Tour', tone: 'cyan' }, () => {
    const oceanCount = Array.isArray(lastGraph.oceanButtons) ? lastGraph.oceanButtons.length : 0;
    const curTag = lastGraph.currentNode
      ? ` | You: ${lastGraph.currentNode.shortName || `#${lastGraph.currentNodeIdx}`}`
      : '';
    const oceanTag = oceanCount > 0 ? ` | Ocean: ${oceanCount}` : '';
    ImGui.textDisabled(
      escImGui(`Graph: ${lastGraph.edges} edges (${lastGraph.exactGraph ? 'exact' : 'fallback'})${curTag}${oceanTag}`)
    );
    uiHelpMarker(ImGui, 'Weighted Dijkstra prefers S/A-tier open layouts (tier 0..3) and penalizes Avoid CSV maps.', {
      sameLine: true,
      tone: 'cyan',
    });

    uiSearchBox(ImGui, '##rp_des', desiredVar, 'Desired map name or mechanic (e.g. Breach, Citadel)...', {
      tone: 'gold',
    });
    uiTextInput(ImGui, '##rp_av', avoidVar, 'Avoid intermediate maps (CSV)...', {
      tone: 'amber',
      help: 'Comma-separated map names to heavily penalize during Dijkstra pathing.',
    });

    const routeFlagState = {
      frontierStart: Boolean(_settings.frontierStart),
      routeFromCurrent: Boolean(_settings.routeFromCurrent),
      drawRoute: Boolean(_settings.drawRoute),
      drawWebEdges: Boolean(_settings.drawWebEdges),
    };
    const rfRes = uiChipGroup(ImGui, 'atlas_route_flags', ROUTE_FLAG_CHIPS, routeFlagState, {
      multi: true,
    });
    if (rfRes.changed && rfRes.toggledId) {
      saveAtlasSetting(rfRes.toggledId, Boolean(routeFlagState[rfRes.toggledId]));
    }

    if (uiButton(ImGui, 'Find Best Route##rp_go', { variant: 'primary', tone: 'gold', icon: 'star' })) {
      clearRouteGoal();
      const r = computeCurrentRoute();
      pushToast(
        r && !r.disconnected ? 'Route Found' : 'Route Unavailable',
        r ? `${r.hops ?? 0} hops` : 'No matching goal',
        r && !r.disconnected ? 'ok' : 'warn',
        2.5
      );
    }
    ImGui.sameLine();
    if (uiButton(ImGui, 'Clear Route##rp_clr', { variant: 'secondary', tone: 'amber' })) {
      route = null;
      clearRouteGoal();
    }

    if (tourStops.length > 0) {
      gradientDivider(ImGui, { tone: 'cyan', spacingY: 4 });
      ImGui.textColored(PALETTE.cyan, escImGui(`Multi-Stop Tour (${tourStops.length}/${MAX_TOUR_STOPS} stops):`));
      ImGui.sameLine();
      if (uiButton(ImGui, 'Compute Tour##rp_tour_go', { variant: 'primary', tone: 'cyan', compact: true })) {
        const tr = recomputeTour();
        pushToast(
          tr && !tr.disconnected ? 'Multi-Stop Tour Ready' : 'Tour Incomplete',
          tr ? `${tr.stopOrder.length} stops | ${tr.totalHops} hops` : 'No connected tour',
          tr && !tr.disconnected ? 'cyan' : 'warn',
          2.5
        );
      }
      ImGui.sameLine();
      if (
        uiConfirmButton(ImGui, 'Clear Tour##rp_tour_clr', {
          confirmLabel: 'Clear?',
          variant: 'danger',
          compact: true,
        })
      ) {
        tourStops = [];
        tourRoute = null;
      }
      let removeStopIdx = -1;
      for (let i = 0; i < tourStops.length; i++) {
        const st = tourStops[i];
        ImGui.bulletText(escImGui(`Stop #${i + 1}: ${st.name} (${st.gridX},${st.gridY})`));
        ImGui.sameLine();
        if (
          uiButton(ImGui, `X##tour_rm_${st.key || st.nodeIdx}_${i}`, {
            variant: 'ghost',
            tone: 'crimson',
            compact: true,
            width: 24,
          })
        ) {
          removeStopIdx = i;
        }
      }
      if (removeStopIdx >= 0) {
        tourStops.splice(removeStopIdx, 1);
        recomputeTour();
      }
      if (tourRoute) {
        statusBadge(
          ImGui,
          tourRoute.disconnected ? 'TOUR PARTIAL' : `TOUR: ${tourRoute.totalHops} HOPS`,
          tourRoute.disconnected ? 'warn' : 'cyan'
        );
      }
    }

    if (route) {
      gradientDivider(ImGui, { tone: 'gold', spacingY: 4 });
      const g = lastGraph.nodes[route.goalIdx];
      statusBadge(ImGui, route.disconnected ? 'DISCONNECTED' : `${route.hops} HOPS`, route.disconnected ? 'err' : 'ok');
      ImGui.sameLine();
      ImGui.textColored(PALETTE.gold, escImGui(`Goal: ${g ? g.shortName || g.fullName || '?' : '?'}`));
      if (route.disconnected) {
        ImGui.textColored(PALETTE.crimson, escImGui('No connected path from an available frontier node.'));
      } else {
        ImGui.textColored(PALETTE.emerald, escImGui(`Weighted Cost: ${route.cost.toFixed(1)}`));
        for (let i = 0; i < Math.min(route.path.length, 10); i++) {
          const step = lastGraph.nodes[route.path[i]];
          if (!step) continue;
          const rank = getLayoutTierRank(step.layoutTier);
          ImGui.bulletText(
            escImGui(`${i + 1}. ${step.shortName || step.fullName || '?'} (${step.gridX},${step.gridY}) [${rank}]`)
          );
        }
      }
    }
  });

  ImGui.spacing();

  withAccordion(
    ImGui,
    'atlas_mini_acc',
    'Interactive Pan/Zoom Mini-Atlas & Off-Canvas Citadel Signets',
    { defaultOpen: true, tone: 'gold', icon: 'citadel', badge: `${_miniAtlas.zoom.toFixed(1)}x` },
    () => {
      uiSliderFloat(ImGui, 'Zoom##at_mini_z', _miniAtlas.zoom, 0.4, 5.0, {
        decimals: 1,
        suffix: 'x',
        defaultVal: 1.0,
        compact: true,
        tone: 'gold',
        onChange: (val) => {
          _miniAtlas.zoom = clampZoom(val);
        },
      });
      if (uiButton(ImGui, '-##at_mini_zm', { variant: 'secondary', compact: true, width: 28 })) {
        _miniAtlas.zoom = clampZoom(_miniAtlas.zoom - 0.3);
      }
      ImGui.sameLine();
      if (uiButton(ImGui, '+##at_mini_zp', { variant: 'secondary', compact: true, width: 28 })) {
        _miniAtlas.zoom = clampZoom(_miniAtlas.zoom + 0.3);
      }
      ImGui.sameLine();
      if (uiButton(ImGui, 'Recenter##at_mini_rst', { variant: 'secondary', tone: 'gold', compact: true })) {
        _miniAtlas.panX = 0;
        _miniAtlas.panY = 0;
        _miniAtlas.zoom = 1.0;
      }
      if (selectedNodeIndex >= 0 && lastGraph.nodes[selectedNodeIndex]) {
        const sn = lastGraph.nodes[selectedNodeIndex];
        const toolbarW = getEffectiveAvailWidth(ImGui, 460);
        if (!isEmbeddedWindowMode() && toolbarW >= 560) ImGui.sameLine();
        if (
          uiButton(ImGui, `Route -> ${rawDrawText(sn.shortName || `#${selectedNodeIndex}`)}##at_mini_rt`, {
            variant: 'primary',
            tone: 'gold',
            compact: true,
          })
        ) {
          setRouteGoalNode(sn);
          computeCurrentRoute();
        }
        ImGui.sameLine();
        const pinned = tourStops.some((st) => st.key === gridKey(sn));
        if (
          uiButton(ImGui, `${pinned ? 'Unpin' : '+Pin'} Stop##at_mini_pin`, {
            variant: 'secondary',
            tone: 'cyan',
            compact: true,
          })
        ) {
          togglePinTourStop(selectedNodeIndex);
        }
      }
      drawMiniAtlasCanvas(lastGraph, { height: 290 });
    }
  );
}

function getHideoutsCached(p) {
  const now = Date.now();
  if (POE2Cache.inLoadingTransition || !p || !isInGameMemorySafe(p)) return [];
  if (now - _hideoutCacheAt < HIDEOUT_SCAN_TTL_MS && _hideoutCacheSig === lastGraphSig) {
    return _hideoutCache;
  }
  const found = [];
  if (p && Array.isArray(lastGraph?.nodes)) {
    const bfsHops = computeFrontierBfsHops(lastGraph);
    for (let i = 0; i < lastGraph.nodes.length; i++) {
      const n = lastGraph.nodes[i];
      if (!n || n.isNonMapWidget || !isUserPtr(n.address)) continue;
      const ho = readAtlasPlayerHideout(p, n.address);
      if (!ho) continue;
      const rawHop = i < bfsHops.length ? bfsHops[i] : -1;
      found.push({
        nodeIdx: i,
        node: n,
        owner: ho.owner || '?',
        reward: ho.rewardName || '?',
        hops: rawHop >= 0 ? rawHop : null,
      });
    }
  }
  _hideoutCache = found;
  _hideoutCacheAt = now;
  _hideoutCacheSig = lastGraphSig;
  return _hideoutCache;
}

function drawCitadelCompassSection() {
  withAccordion(
    ImGui,
    'atlas_cit_acc',
    'Citadel Triangulation',
    { defaultOpen: true, tone: 'gold', icon: 'citadel', badge: `${citadelsCache.length}` },
    () => {
      const ccMv = getCachedMV(ImGui, 'atlas:drawCitadelCompass', Boolean(_settings.drawCitadelCompass));
      ccMv.value = Boolean(_settings.drawCitadelCompass);
      animatedToggle(ImGui, 'Draw Live Citadel Compass Pins##atlas_ccp', ccMv, {
        tone: 'gold',
        onChange: (v) => saveAtlasSetting('drawCitadelCompass', Boolean(v)),
      });
      uiHelpMarker(ImGui, 'Citadel pins track live pan/zoom coordinates in real time.', {
        sameLine: true,
        tone: 'gold',
      });
      gradientDivider(ImGui, { tone: 'gold', spacingY: 4 });

      if (!citadelsCache.length) {
        uiEmptyState(
          ImGui,
          'No Citadels Detected',
          'Explore further on the Atlas to triangulate Iron, Stone & Copper Citadels.',
          {
            icon: 'citadel',
            height: 82,
          }
        );
        return;
      }

      const narrowTbl = getEffectiveAvailWidth(ImGui, 560) < 560;
      const tblFlags =
        (ImGui.TableFlags?.BordersInnerH ?? 128) |
        (ImGui.TableFlags?.RowBg ?? 64) |
        (ImGui.TableFlags?.SizingStretchProp ?? 24576) |
        (ImGui.TableFlags?.NoSavedSettings ?? 16) |
        (narrowTbl ? (ImGui.TableFlags?.ScrollX ?? 16777216) : 0);
      const colFixed = ImGui.TableColumnFlags?.WidthFixed ?? 16;
      const colStretch = ImGui.TableColumnFlags?.WidthStretch ?? 8;
      withTable(ImGui, 'CitadelTable', 4, tblFlags, 0, 0, narrowTbl ? 540 : 0, () => {
        const sorter = uiSortableTableHeader(ImGui, 'atlas_cit_sort', [
          { id: 'name', label: 'Citadel', flags: colStretch, width: 1.25 },
          { id: 'hops', label: 'Hops', flags: colFixed, width: 56 },
          { id: 'dist', label: 'Bearing / Dist', flags: colFixed, width: 102 },
          { id: 'act', label: 'Action', flags: colFixed, width: 112, sortable: false },
        ]);
        if (
          _citSortMemo.src !== citadelsCache ||
          _citSortMemo.len !== citadelsCache.length ||
          _citSortMemo.colIdx !== sorter.colIdx ||
          _citSortMemo.asc !== sorter.asc
        ) {
          _citSortMemo = {
            src: citadelsCache,
            len: citadelsCache.length,
            colIdx: sorter.colIdx,
            asc: sorter.asc,
            rows: sorter.sort(citadelsCache, {
              name: (c) => c.name,
              hops: (c) => (c.hops != null ? c.hops : 9999),
              dist: (c) => c.gridDistance || 9999,
            }),
          };
        }
        const sorted = _citSortMemo.rows;

        for (let i = 0; i < sorted.length; i++) {
          const c = sorted[i];
          const node = lastGraph.nodes[c.nodeIdx];
          const bosses = getNodeBossNames(node);
          const isArmed = Boolean(route && route.goalIdx === c.nodeIdx);
          ImGui.tableNextRow();
          ImGui.tableNextColumn();
          ImGui.textColored(isArmed ? PALETTE.goldBright : PALETTE.textPrimary, escImGui(c.name));
          if (bosses.length > 0) {
            ImGui.textDisabled(escImGui(bosses[0]));
          }
          ImGui.tableNextColumn();
          statusBadge(ImGui, c.hops !== null ? `${c.hops}h` : 'locked', c.hops !== null ? 'gold' : 'muted');
          ImGui.tableNextColumn();
          const deg = Math.round((c.bearingRad * 180) / Math.PI);
          ImGui.text(escImGui(`${deg} deg (${Math.round(c.gridDistance)}u)`));
          ImGui.tableNextColumn();
          if (uiButton(ImGui, `Route##cit_${i}`, { variant: 'primary', tone: 'gold', compact: true })) {
            setRouteGoalNode(node);
            computeCurrentRoute();
            pushToast('Citadel Route Armed', c.name, 'gold', 3.0);
          }
          ImGui.sameLine();
          if (uiButton(ImGui, `+Tour##cit_t_${i}`, { variant: 'secondary', tone: 'cyan', compact: true })) {
            togglePinTourStop(c.nodeIdx);
          }
        }
      });
    }
  );
}

function drawHideoutRewardsSection(p) {
  const hideoutFilterVar = getPersistentMV(ImGui, 'atlas:hideoutFilterVar', '');
  const allHideouts = getHideoutsCached(p);
  withAccordion(
    ImGui,
    'atlas_ho_acc',
    'Player Hideout Rewards Scanner',
    { defaultOpen: true, tone: 'emerald', icon: 'chest', badge: `${allHideouts.length}` },
    () => {
      uiSearchBox(ImGui, '##at_ho_flt', hideoutFilterVar, 'Filter by reward or owner...');
      const q = String(hideoutFilterVar.value || '')
        .trim()
        .toLowerCase();
      if (allHideouts.length === 0) {
        uiEmptyState(
          ImGui,
          'No Player Hideouts Matched',
          'Loaded Atlas region currently contains no matching hideout reward nodes.',
          {
            icon: 'chest',
            height: 82,
          }
        );
        return;
      }

      const routeNodeSet = _routeNodeSet;
      const narrowTbl = getEffectiveAvailWidth(ImGui, 560) < 560;
      const tblFlags =
        (ImGui.TableFlags?.BordersInnerH ?? 128) |
        (ImGui.TableFlags?.RowBg ?? 64) |
        (ImGui.TableFlags?.SizingStretchProp ?? 24576) |
        (ImGui.TableFlags?.NoSavedSettings ?? 16) |
        (narrowTbl ? (ImGui.TableFlags?.ScrollX ?? 16777216) : 0);
      const colFixed = ImGui.TableColumnFlags?.WidthFixed ?? 16;
      const colStretch = ImGui.TableColumnFlags?.WidthStretch ?? 8;
      withTable(ImGui, 'HideoutRewardsTbl', 5, tblFlags, 0, 0, narrowTbl ? 560 : 0, () => {
        const sorter = uiSortableTableHeader(ImGui, 'atlas_ho_sort', [
          { id: 'reward', label: 'Reward', flags: colStretch, width: 1.3 },
          { id: 'owner', label: 'Owner', flags: colStretch, width: 0.9 },
          { id: 'hops', label: 'Hops', flags: colFixed, width: 52 },
          { id: 'grid', label: 'Grid', flags: colFixed, width: 66 },
          { id: 'action', label: 'Act', flags: colFixed, width: 58, sortable: false },
        ]);
        if (
          _hoSortMemo.src !== allHideouts ||
          _hoSortMemo.len !== allHideouts.length ||
          _hoSortMemo.q !== q ||
          _hoSortMemo.colIdx !== sorter.colIdx ||
          _hoSortMemo.asc !== sorter.asc
        ) {
          const filteredHo = q
            ? allHideouts.filter((h) => h.owner.toLowerCase().includes(q) || h.reward.toLowerCase().includes(q))
            : allHideouts;
          _hoSortMemo = {
            src: allHideouts,
            len: allHideouts.length,
            q,
            colIdx: sorter.colIdx,
            asc: sorter.asc,
            rows: sorter.sort(filteredHo, {
              reward: (h) => h.reward,
              owner: (h) => h.owner,
              hops: (h) => (h.hops != null ? h.hops : 9999),
              grid: (h) => `${h.node.gridX},${h.node.gridY}`,
            }),
          };
        }
        const sorted = _hoSortMemo.rows;
        if (sorted.length === 0) {
          ImGui.tableNextRow();
          ImGui.tableNextColumn();
          ImGui.textDisabled('No hideouts match filter.');
          return;
        }

        for (let i = 0; i < Math.min(sorted.length, 25); i++) {
          const h = sorted[i];
          const isRouteTarget =
            (routeGoalAddr && h.node.address === routeGoalAddr) ||
            (route && route.goalIdx === h.nodeIdx) ||
            routeNodeSet.has(h.nodeIdx);
          ImGui.tableNextRow();
          if (isRouteTarget && typeof ImGui.tableSetBgColor === 'function') {
            ImGui.tableSetBgColor(
              ImGui.TableBgTarget?.RowBg1 ?? 2,
              colorToU32(PALETTE.gold[0], PALETTE.gold[1], PALETTE.gold[2], 0.16)
            );
          }
          ImGui.tableNextColumn();
          ImGui.textColored(isRouteTarget ? PALETTE.goldBright : PALETTE.gold, escImGui(h.reward));
          if (isRouteTarget) {
            ImGui.sameLine();
            statusBadge(ImGui, 'ROUTE', 'gold');
          }
          ImGui.tableNextColumn();
          ImGui.textColored(isRouteTarget ? PALETTE.goldBright : PALETTE.textPrimary, escImGui(h.owner));
          ImGui.tableNextColumn();
          statusBadge(
            ImGui,
            h.hops !== null ? `${h.hops}h` : 'N/A',
            isRouteTarget ? 'gold' : h.hops !== null && h.hops <= 3 ? 'ok' : h.hops !== null ? 'cyan' : 'muted'
          );
          ImGui.tableNextColumn();
          ImGui.text(escImGui(`(${h.node.gridX},${h.node.gridY})`));
          ImGui.tableNextColumn();
          if (
            uiButton(ImGui, `Route##ho_${i}`, {
              variant: isRouteTarget ? 'gold' : 'primary',
              tone: 'gold',
              compact: true,
            })
          ) {
            setRouteGoalNode(h.node);
            selectedNodeIndex = h.nodeIdx;
            selectedNodeKey = gridKey(h.node);
            computeCurrentRoute();
            pushToast('Hideout Route Armed', `${h.reward} (${h.owner})`, 'gold', 3.0);
          }
        }
      });
    }
  );
}

function drawRitualPredictorSection(p) {
  const panelAddr = getPanelAddr(lastGraph);
  const ritualDetails = getRitualDetailsCached(p, panelAddr);
  const isLive = Boolean(ritualDetails && ritualDetails.isRitualLine);

  withAccordion(
    ImGui,
    'atlas_rit_acc',
    'PoE2 1.0 TinyMT32 Ritual Line Predictor (Memoized)',
    { defaultOpen: isLive, tone: 'crimson', icon: 'ritual', badge: isLive ? 'LIVE' : 'PREVIEW' },
    () => {
      statusBadge(
        ImGui,
        isLive ? `LIVE RITUAL LINE (seed=${ritualDetails.lineId})` : 'OFFLINE SEED PREVIEW',
        isLive ? 'gold' : 'info'
      );
      ImGui.sameLine();
      ImGui.textDisabled(escImGui(`Pool: ${RITUAL_LINE_MOD_POOL.length} Rite mods`));
      uiHelpMarker(ImGui, 'Live memory reads throttled to 500ms; offline TinyMT32 preview rolls memoized per seed.', {
        sameLine: true,
        tone: 'crimson',
      });

      if (isLive && panelAddr) {
        infoCard(
          ImGui,
          'Live Ritual Line Telemetry',
          [
            ['Seed (LineId)', String(ritualDetails.lineId), 'gold'],
            [
              'Line Length / 2nd Mod %',
              `${ritualDetails.lineLength} maps / ${ritualDetails.secondModChancePct}%`,
              'cyan',
            ],
            ['Committed / Pending', `${ritualDetails.committed.length} / ${ritualDetails.pending.length}`, 'ok'],
          ],
          { id: 'atlas_rit_tel', tone: 'gold' }
        );

        const startChain =
          ritualDetails.committed.length > 0
            ? ritualDetails.committed
            : selectedNodeIndex >= 0 && lastGraph.nodes[selectedNodeIndex]
              ? [{ x: lastGraph.nodes[selectedNodeIndex].gridX, y: lastGraph.nodes[selectedNodeIndex].gridY }]
              : [];
        const cacheKey = `${panelAddr}:${ritualDetails.lineId}:${ritualDetails.lineLength}:${ritualDetails.secondModChancePct}:${lastGraphSig}:${startChain.map((c) => `${c.x},${c.y}`).join(';')}`;
        const now = Date.now();
        if (_ritualCacheKey !== cacheKey || now - _ritualCacheAt > RITUAL_READ_TTL_MS) {
          const candOpts = startChain.length > 0 ? { frontier: startChain[startChain.length - 1] } : null;
          const candMap = readAtlasRitualCandidateTable(p, panelAddr, candOpts);
          const blockedSet = buildBlockedGridSet(lastGraph);
          _ritualCachePreds =
            startChain.length > 0 && candMap.size > 0
              ? predictRitualFrontier({
                  lineId: ritualDetails.lineId,
                  committed: startChain,
                  candMap,
                  blockedSet,
                  statsMap: ritualDetails.stats,
                  lineLengthOverride: ritualDetails.lineLength,
                })
              : new Map();
          _ritualCacheKey = cacheKey;
          _ritualCacheAt = now;
        }

        if (_ritualCachePreds.size > 0) {
          if (_ritualTopPredsMap !== _ritualCachePreds) {
            _ritualTopPredsMap = _ritualCachePreds;
            _ritualJackSum = summarizeRitualFrontierJackpots(_ritualCachePreds);
            _ritualTopPredsList = selectTopRitualPredictions(_ritualCachePreds, 14);
          }
          const jackSum = _ritualJackSum;
          ImGui.textColored(
            jackSum.jackpotCount > 0 ? PALETTE.goldBright : jackSum.highCount > 0 ? PALETTE.emerald : PALETTE.textMuted,
            escImGui(jackSum.summaryText)
          );
          const list = _ritualTopPredsList;
          const narrowTbl = getEffectiveAvailWidth(ImGui, 560) < 560;
          const tblFlags =
            (ImGui.TableFlags?.BordersInnerH ?? 128) |
            (ImGui.TableFlags?.RowBg ?? 64) |
            (ImGui.TableFlags?.SizingStretchProp ?? 24576) |
            (ImGui.TableFlags?.NoSavedSettings ?? 16) |
            (narrowTbl ? (ImGui.TableFlags?.ScrollX ?? 16777216) : 0);
          const colFixed = ImGui.TableColumnFlags?.WidthFixed ?? 16;
          const colStretch = ImGui.TableColumnFlags?.WidthStretch ?? 8;
          withTable(ImGui, 'RitualPredTbl', 4, tblFlags, 0, 0, narrowTbl ? 520 : 0, () => {
            const sorter = uiSortableTableHeader(ImGui, 'atlas_rit_sort', [
              { id: 'grid', label: 'Grid', flags: colFixed, width: 64 },
              { id: 'depth', label: 'Step', flags: colFixed, width: 42 },
              { id: 'tier', label: 'Tier', flags: colFixed, width: 66 },
              { id: 'label', label: 'Predicted Rite Mod(s)', flags: colStretch, width: 1.5 },
            ]);
            if (
              _ritSortMemo.src !== list ||
              _ritSortMemo.len !== list.length ||
              _ritSortMemo.colIdx !== sorter.colIdx ||
              _ritSortMemo.asc !== sorter.asc
            ) {
              _ritSortMemo = {
                src: list,
                len: list.length,
                colIdx: sorter.colIdx,
                asc: sorter.asc,
                rows: sorter.sort(list, {
                  grid: (r) => `${r.x},${r.y}`,
                  depth: (r) => r.depth,
                  tier: (r) => (r.tier === 'jackpot' ? 0 : r.tier === 'high' ? 1 : 2),
                  label: (r) => r.label,
                }),
              };
            }
            const sorted = _ritSortMemo.rows;
            for (const pr of sorted) {
              const col =
                pr.tier === 'jackpot' ? PALETTE.goldBright : pr.tier === 'high' ? PALETTE.emerald : PALETTE.textPrimary;
              ImGui.tableNextRow();
              ImGui.tableNextColumn();
              ImGui.text(escImGui(`(${pr.x},${pr.y})`));
              ImGui.tableNextColumn();
              ImGui.text(escImGui(`+${pr.depth}`));
              ImGui.tableNextColumn();
              ImGui.textColored(col, escImGui(pr.tier.toUpperCase()));
              ImGui.tableNextColumn();
              uiWrappedText(ImGui, pr.label, col);
            }
          });
        } else {
          uiWrappedText(
            ImGui,
            'Hover or select a starting map while in Ritual Line mode to preview deterministic rolls.',
            PALETTE.textMuted
          );
        }
        return;
      }

      uiSliderFloat(ImGui, '2nd Mod Chance##rit_sim_ch', _ritualPreviewSecondChance, 0, 100, {
        decimals: 0,
        suffix: '%',
        defaultVal: 25,
        compact: true,
        tone: 'gold',
        onChange: (v) => {
          _ritualPreviewSecondChance = Math.round(v);
        },
      });
      if (uiButton(ImGui, 'Roll Next Seed##rit_sim_nxt', { variant: 'secondary', tone: 'crimson', compact: true })) {
        _ritualPreviewSeed = (_ritualPreviewSeed + 1) >>> 0;
      }
      ImGui.sameLine();
      ImGui.textDisabled(escImGui(`Preview Seed: ${_ritualPreviewSeed}`));

      const matrix = getOfflineRitualMatrixCached(_ritualPreviewSeed, _ritualPreviewSecondChance, 4);
      const narrowMatrix = getEffectiveAvailWidth(ImGui, 560) < 560;
      const tblFlags =
        (ImGui.TableFlags?.BordersInnerH ?? 128) |
        (ImGui.TableFlags?.BordersInnerV ?? 512) |
        (ImGui.TableFlags?.RowBg ?? 64) |
        (ImGui.TableFlags?.SizingStretchProp ?? 24576) |
        (ImGui.TableFlags?.NoSavedSettings ?? 16) |
        (narrowMatrix ? (ImGui.TableFlags?.ScrollX ?? 16777216) : 0);
      withTable(ImGui, 'ForetoldRitualMatrixTbl', 5, tblFlags, 0, 0, narrowMatrix ? 620 : 0, () => {
        ImGui.tableSetupColumn('Opt', ImGui.TableColumnFlags?.WidthFixed ?? 16, 34);
        ImGui.tableSetupColumn('Depth 1', ImGui.TableColumnFlags?.WidthStretch ?? 8, 1);
        ImGui.tableSetupColumn('Depth 2', ImGui.TableColumnFlags?.WidthStretch ?? 8, 1);
        ImGui.tableSetupColumn('Depth 3', ImGui.TableColumnFlags?.WidthStretch ?? 8, 1);
        ImGui.tableSetupColumn('Depth 4', ImGui.TableColumnFlags?.WidthStretch ?? 8, 1);
        ImGui.tableHeadersRow();
        for (let r = 0; r < matrix.length; r++) {
          const row = matrix[r];
          ImGui.tableNextRow();
          ImGui.tableNextColumn();
          ImGui.textDisabled(escImGui(`#${row.optionIndex + 1}`));
          for (let d = 0; d < row.depths.length; d++) {
            const pr = row.depths[d];
            const col =
              pr.tier === 'jackpot' ? PALETTE.goldBright : pr.tier === 'high' ? PALETTE.emerald : PALETTE.textSecondary;
            ImGui.tableNextColumn();
            const fullLbl = pr.label || 'None';
            ImGui.textColored(col, escImGui(fullLbl.slice(0, 28)));
            if (
              typeof ImGui.isItemHovered === 'function' &&
              ImGui.isItemHovered() &&
              typeof ImGui.setTooltip === 'function'
            ) {
              ImGui.setTooltip(escImGui(`${fullLbl}\nTier: ${String(pr.tier || 'standard').toUpperCase()}`));
            }
          }
        }
      });
    }
  );
}

function drawTargetsAndRewardsPanel() {
  const p = getPoe2();
  drawCitadelCompassSection();
  ImGui.spacing();
  drawHideoutRewardsSection(p);
  ImGui.spacing();
  drawRitualPredictorSection(p);
}

function drawNodeDetailActions(n) {
  gradientDivider(ImGui, { tone: 'gold', spacingY: 5 });
  const p = getPoe2();
  if (uiButton(ImGui, 'Open##atlas_sel', { variant: 'primary', tone: 'gold', compact: true })) {
    try {
      const targetArg = isUserPtr(n.address) ? n.address : selectedNodeIndex;
      const r = isAtlasApiReady(p) && typeof p.selectAtlasNode === 'function' ? p.selectAtlasNode(targetArg) : null;
      const ok = Boolean(r && typeof r === 'object' ? r.success : r);
      lastActivationResult = { index: selectedNodeIndex, success: ok, select: true };
      lastActivationTime = Date.now();
      pushToast(
        ok ? 'Node Selected' : 'Select Failed',
        n.shortName || `#${selectedNodeIndex}`,
        ok ? 'ok' : 'warn',
        2.5
      );
    } catch (e) {
      lastActivationResult = { index: selectedNodeIndex, error: String(e) };
      lastActivationTime = Date.now();
    }
  }
  ImGui.sameLine();
  if (
    uiButton(ImGui, 'Travel to Node##atlas_trav', {
      variant: 'secondary',
      tone: 'emerald',
      compact: true,
      disabled: !lastAtlasVisible || !n.isSelectable || n.isFailed || n.isCompleted,
      tooltip: 'Travel to this Atlas node (requires visible Atlas panel & selectable uncompleted node)',
    })
  ) {
    const res = sendSafeAtlasTraverse(n);
    lastActivationResult = { index: selectedNodeIndex, ...res };
    lastActivationTime = Date.now();
    pushToast(
      res.ok ? 'Atlas Travel Sent' : 'Atlas Travel Blocked',
      res.error || `${n.shortName || 'Node'} @ (${res.a ?? '?'}, ${res.b ?? '?'})`,
      res.ok ? 'ok' : 'err',
      3.5
    );
  }
  const availActW = getEffectiveAvailWidth(ImGui, 460);
  if (!isEmbeddedWindowMode() && availActW >= 560) ImGui.sameLine();
  if (uiButton(ImGui, 'Route Here##atlas_rt', { variant: 'secondary', tone: 'gold', compact: true })) {
    setRouteGoalNode(n);
    computeCurrentRoute();
    pushToast('Atlas Route Computed', n.shortName || `Node #${selectedNodeIndex}`, 'info', 2.5);
  }
  ImGui.sameLine();
  const isPinned = tourStops.some((st) => st.key === gridKey(n));
  if (
    uiButton(ImGui, isPinned ? 'Unpin##atlas_pin' : '+Pin##atlas_pin', {
      variant: 'secondary',
      tone: 'cyan',
      compact: true,
    })
  ) {
    togglePinTourStop(selectedNodeIndex);
  }
  ImGui.sameLine();
  if (uiButton(ImGui, 'Probe##atlas_prb', { variant: 'ghost', tone: 'muted', compact: true })) {
    if (isAtlasApiReady(p) && typeof p.probeAtlasNode === 'function') {
      try {
        lastProbeResult = { index: selectedNodeIndex, data: p.probeAtlasNode(selectedNodeIndex) };
        lastProbeTime = Date.now();
      } catch (e) {
        lastProbeResult = { index: selectedNodeIndex, error: String(e) };
        lastProbeTime = Date.now();
      }
    } else {
      lastProbeResult = { index: selectedNodeIndex, error: 'probeAtlasNode unavailable' };
      lastProbeTime = Date.now();
    }
  }

  if (
    lastActivationResult &&
    lastActivationResult.index === selectedNodeIndex &&
    Date.now() - lastActivationTime < 30000
  ) {
    ImGui.separator();
    if (lastActivationResult.error) {
      ImGui.textColored(PALETTE.crimson, escImGui(`Action error: ${lastActivationResult.error}`));
    } else {
      const coordStr =
        lastActivationResult.a != null && lastActivationResult.b != null
          ? ` (${lastActivationResult.a},${lastActivationResult.b})`
          : '';
      ImGui.textColored(
        lastActivationResult.ok || lastActivationResult.success ? PALETTE.emerald : PALETTE.amber,
        escImGui(`Action: ${lastActivationResult.ok || lastActivationResult.success ? 'SUCCESS' : 'FAILED'}${coordStr}`)
      );
    }
  }

  if (lastProbeResult && lastProbeResult.index === selectedNodeIndex && Date.now() - lastProbeTime < 30000) {
    ImGui.separator();
    if (lastProbeResult.error) {
      ImGui.textColored(PALETTE.crimson, escImGui(`Probe error: ${lastProbeResult.error}`));
    } else {
      ImGui.textWrapped(escImGui(JSON.stringify(lastProbeResult.data || {}).slice(0, 400)));
    }
  }
}

function drawNodeDetailContent(n) {
  const bosses = getNodeBossNames(n);
  const tierTone = getLayoutTierTone(n.layoutTier);
  const tierRank = getLayoutTierRank(n.layoutTier);
  const lineage = lookupLineageAnomalyMap(n);
  const rumour =
    lookupIslandRumour(n.shortName) ||
    lookupIslandRumour(n.fullName) ||
    (Array.isArray(n.contentTraits) ? n.contentTraits.map((t) => lookupIslandRumour(t)).find(Boolean) : null);

  gradientHeaderBar(ImGui, n.shortName || n.fullName || `Node #${selectedNodeIndex}`, {
    tone: n.isCitadel || lineage ? 'gold' : n.isCompleted ? 'ok' : n.isFailed ? 'err' : 'info',
    badge: lineage ? 'LINEAGE ANOMALY' : rumour ? `RUMOUR ${rumour.rating}` : `${tierRank}-TIER (T${n.layoutTier})`,
    badgeTone: lineage
      ? 'gold'
      : rumour
        ? rumour.tone === 'gold'
          ? 'gold'
          : rumour.tone === 'emerald'
            ? 'ok'
            : 'info'
        : tierTone,
  });

  const biomeInfo = n.biome || AtlasGraph.classifyNodeBiome(n);
  const rows = [
    ['Index / Grid', `#${selectedNodeIndex} (${n.gridX}, ${n.gridY})`],
    [
      'Biome / Area',
      `${biomeInfo ? biomeInfo.label : (n.biomeId ?? '?')} / ${n.worldAreaId || '-'}`,
      biomeInfo ? biomeInfo.tone : 'muted',
    ],
    ['Layout Quality', `${n.layoutQuality}% (${tierRank}-Tier | ${n.layoutTier}/10)`, tierTone],
    [
      'Map Boss (PoE2 1.0)',
      bosses.length > 0 ? bosses.join(', ') : lineage ? lineage.boss : 'None / Unknown',
      bosses.length > 0 || lineage ? 'warn' : 'muted',
    ],
    ...(lineage ? [['Lineage Supports', lineage.gems.join(', '), 'gold']] : []),
    [
      'Address / Status',
      `0x${(n.address || 0).toString(16).toUpperCase()} (0x${(n.statusByte ?? 0xff).toString(16).toUpperCase()})`,
    ],
  ];
  if (rumour) {
    rows.splice(3, 0, [
      `Island ${rumour.category}`,
      `${rumour.name} -> ${rumour.mapType} (${rumour.mods}) [${rumour.rating}]`,
      rumour.tone === 'gold' ? 'gold' : rumour.tone === 'crimson' ? 'err' : 'ok',
    ]);
  }
  infoCard(ImGui, 'Node Telemetry', rows, { id: 'atlas_node_tel', tone: 'gold' });

  if (n.isFailed) statusBadge(ImGui, 'FAILED', 'err');
  else if (n.isCompleted) statusBadge(ImGui, 'COMPLETED', 'ok');
  else if (n.isSelectable) statusBadge(ImGui, 'SELECTABLE', 'gold');
  else statusBadge(ImGui, 'LOCKED', 'muted');

  if (n.isNormalMap) {
    ImGui.sameLine();
    statusBadge(ImGui, 'NORMAL MAP', 'info');
  }
  if (biomeInfo) {
    ImGui.sameLine();
    statusBadge(ImGui, `BIOME: ${biomeInfo.label.toUpperCase()}`, biomeInfo.tone || 'cyan');
  } else if (Number.isFinite(n.biomeId)) {
    ImGui.sameLine();
    statusBadge(ImGui, `BIOME ${n.biomeId}`, 'cyan');
  }

  if (n.mechanics.length > 0 || n.delirium) {
    gradientDivider(ImGui, { tone: 'cyan', spacingY: 4 });
    sectionHeader(ImGui, 'Channel B Mechanics');
    if (n.delirium) {
      statusBadge(ImGui, n.delirium.fogPct > 0 ? `DELIRIUM ${n.delirium.fogPct}%` : 'DELIRIUM', 'info');
    }
    let pillCount = n.delirium ? 1 : 0;
    for (const m of n.mechanics) {
      if (m === 'Delirium') continue;
      if (pillCount > 0 && pillCount % 3 !== 0) ImGui.sameLine();
      statusBadge(ImGui, m, m === 'Breach' ? 'cyan' : m === 'Ritual' ? 'err' : 'emerald');
      pillCount++;
    }
  }

  if (n.contentTraits.length > 0) {
    gradientDivider(ImGui, { tone: 'emerald', spacingY: 4 });
    sectionHeader(ImGui, 'Channel A Content');
    for (const t of n.contentTraits) ImGui.bulletText(escImGui(t));
  }

  drawNodeDetailActions(n);
}

function getMemoizedInspectorNodes(nodes, q, screenWidth, screenHeight) {
  const memoKey = `${lastGraphSig}|${nodes.length}|${q}|${_settings.showOnlyVisible ? 1 : 0}|${_settings.selectableOnly ? 1 : 0}|${_settings.sortByDistance ? 1 : 0}|${Math.round(screenWidth)}x${Math.round(screenHeight)}`;
  if (_inspectorMemoData && _inspectorMemoKey === memoKey && _inspectorMemoGraph === lastGraph) {
    return _inspectorMemoData;
  }
  if (_inspectorMemoKey !== memoKey) _inspectorRowCap = INSPECTOR_PAGE_SIZE;
  _inspectorMemoKey = memoKey;
  _inspectorMemoGraph = lastGraph;
  _inspectorRowCap = INSPECTOR_PAGE_SIZE;

  let validCount = 0;
  let visibleCount = 0;
  let textMatchCount = 0;
  const cx = screenWidth / 2;
  const cy = screenHeight / 2;
  const filtered = [];
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (n.isNonMapWidget) continue;
    validCount++;
    if (n.isVisible) visibleCount++;
    const matchesQ = nodeMatchesOrQuery(n, q);
    if (matchesQ) textMatchCount++;
    if (_settings.showOnlyVisible && !n.isVisible) continue;
    if (_settings.selectableOnly && !n.isSelectable) continue;
    if (!matchesQ) continue;
    filtered.push({
      index: i,
      node: n,
      dist: Math.hypot((n.screenX || 0) - cx, (n.screenY || 0) - cy),
      vis: classifyNodeVisual(n),
    });
  }
  if (_settings.sortByDistance) filtered.sort((a, b) => a.dist - b.dist);
  _inspectorMemoData = { validCount, visibleCount, textMatchCount, filtered };
  return _inspectorMemoData;
}

function drawNodeInspectorPanel(screenWidth, screenHeight) {
  const filterVar = getPersistentMV(ImGui, 'atlas:filterVar', '');
  const nodes = lastGraph.nodes;
  const q = String(filterVar.value || '');
  const memo = getMemoizedInspectorNodes(nodes, q, screenWidth, screenHeight);
  const { validCount, visibleCount, textMatchCount, filtered } = memo;

  withCard(ImGui, 'atlas_filter_card', { title: 'Atlas Node Filter & Quick Tags', tone: 'gold' }, () => {
    ImGui.text(
      escImGui(`Maps: ${validCount} valid (${nodes.length} raw), ${visibleCount} visible, ${textMatchCount} match`)
    );
    if (lastGraph.statsCanary) statusBadge(ImGui, `CANARY: ${lastGraph.statsCanary}`, 'err');

    const flagObj = {
      showOnlyVisible: Boolean(_settings.showOnlyVisible),
      selectableOnly: Boolean(_settings.selectableOnly),
      sortByDistance: Boolean(_settings.sortByDistance),
    };
    const flagRes = uiChipGroup(ImGui, 'atlas_insp_flags', INSPECTOR_FLAG_CHIPS, flagObj, {
      multi: true,
    });
    if (flagRes.changed && flagRes.toggledId) {
      saveAtlasSetting(flagRes.toggledId, Boolean(flagObj[flagRes.toggledId]));
    }

    uiSearchBox(ImGui, '##atlas_filter', filterVar, 'Filter map name, mechanic, or boss...', { tone: 'gold' });
    const qChip = uiChipGroup(ImGui, 'atlas_q_chips', INSPECTOR_QUERY_CHIPS, q.toLowerCase(), {
      multi: false,
    });
    if (qChip.changed) filterVar.value = String(qChip.selected || '');
  });

  gradientDivider(ImGui, { tone: 'gold', spacingY: 4 });

  const availW = getEffectiveAvailWidth(ImGui, 560);
  const stackVertical = isEmbeddedWindowMode() || availW < 640;
  const leftW = Math.max(185, Math.floor(availW * 0.42));

  const renderNodeList = () => {
    const shown = Math.min(filtered.length, _inspectorRowCap);
    for (let rowIdx = 0; rowIdx < shown; rowIdx++) {
      const item = filtered[rowIdx];
      const n = item.node;
      const i = item.index;
      let col = null;
      if (item.vis) col = item.vis.color;
      else if (n.isFailed) col = PALETTE.crimson;
      else if (n.isCompleted) col = PALETTE.emerald;
      else if (!n.isSelectable) col = PALETTE.textMuted;

      if (col) ImGui.pushStyleColor(ImGui.Col.Text, col);
      try {
        const name = n.shortName || n.fullName || '<unnamed>';
        const tag = item.vis ? ` <${item.vis.label}>` : '';
        const stateTag = n.isFailed ? ' [FAILED]' : n.isCompleted ? ' [DONE]' : n.isSelectable ? '' : ' [locked]';
        const lbl = `${rawDrawText(`[${i}] ${name}${tag}${stateTag} [${getLayoutTierRank(n.layoutTier)}]`)}##node_${i}`;
        if (ImGui.selectable(lbl, selectedNodeIndex === i)) {
          selectedNodeIndex = i;
          selectedNodeKey = gridKey(n);
        }
      } finally {
        if (col) ImGui.popStyleColor(1);
      }
    }
    if (filtered.length > shown) {
      ImGui.spacing();
      const rem = filtered.length - shown;
      if (
        uiButton(ImGui, `Show +${Math.min(INSPECTOR_PAGE_SIZE, rem)} More (${rem} hidden)##at_insp_more`, {
          variant: 'secondary',
          tone: 'gold',
          compact: true,
        })
      ) {
        _inspectorRowCap += INSPECTOR_PAGE_SIZE;
      }
    }
  };

  const renderNodeDetail = () => {
    if (selectedNodeIndex >= 0 && selectedNodeIndex < nodes.length && !nodes[selectedNodeIndex].isNonMapWidget) {
      drawNodeDetailContent(nodes[selectedNodeIndex]);
    } else {
      uiEmptyState(
        ImGui,
        'No Map Selected',
        stackVertical
          ? 'Select any Atlas node above to inspect PoE2 1.0 bosses, layout rank, and actions.'
          : 'Select any Atlas node on the left to inspect PoE2 1.0 bosses, layout rank, and actions.',
        {
          icon: 'waystone',
          height: 110,
        }
      );
    }
  };

  if (stackVertical) {
    withChild(ImGui, 'AtlasNodeList', 0, 210, ImGui.ChildFlags?.Border ?? 1, 0, renderNodeList);
    ImGui.spacing();
    withChild(ImGui, 'AtlasNodeDetail', 0, 250, ImGui.ChildFlags?.Border ?? 1, 0, renderNodeDetail);
  } else {
    withChild(ImGui, 'AtlasNodeList', leftW, 0, ImGui.ChildFlags?.Border ?? 1, 0, renderNodeList);
    ImGui.sameLine();
    withChild(ImGui, 'AtlasNodeDetail', 0, 0, ImGui.ChildFlags?.Border ?? 1, 0, renderNodeDetail);
  }
}

function drawAtlasSettingsPanel() {
  withAccordion(
    ImGui,
    'atlas_set_ov',
    'Overlay & Graph Rendering (Persisted)',
    { defaultOpen: true, tone: 'amber' },
    () => {
      uiToggle(ImGui, 'Highlight All Valid Nodes##at_ha', Boolean(_settings.highlightAll), {
        tone: 'gold',
        onChange: (v) => saveAtlasSetting('highlightAll', Boolean(v)),
      });
      uiToggle(ImGui, 'Highlight Selected Node##at_hs', Boolean(_settings.highlightSelected), {
        tone: 'emerald',
        onChange: (v) => saveAtlasSetting('highlightSelected', Boolean(v)),
      });
      uiToggle(ImGui, 'Draw Planned Chevron Route##at_dr', Boolean(_settings.drawRoute), {
        tone: 'cyan',
        onChange: (v) => saveAtlasSetting('drawRoute', Boolean(v)),
      });
      uiToggle(ImGui, 'Draw Graph Web Edges##at_dw', Boolean(_settings.drawWebEdges), {
        tone: 'amber',
        onChange: (v) => saveAtlasSetting('drawWebEdges', Boolean(v)),
      });
      uiToggle(ImGui, 'Draw Citadel Compass Pins##at_dc', Boolean(_settings.drawCitadelCompass), {
        tone: 'gold',
        onChange: (v) => saveAtlasSetting('drawCitadelCompass', Boolean(v)),
      });
      uiToggle(ImGui, 'Draw Atlas Biome Borders##at_bb', Boolean(_settings.drawBiomeBorders), {
        tone: 'cyan',
        onChange: (v) => saveAtlasSetting('drawBiomeBorders', Boolean(v)),
      });
      uiToggle(
        ImGui,
        'Weight-Aware Transit (Bend via Juiced Mechanics)##at_wtr',
        Boolean(_settings.preferMechanicsInTransit),
        {
          tone: 'emerald',
          onChange: (v) => {
            saveAtlasSetting('preferMechanicsInTransit', Boolean(v));
            computeCurrentRoute();
          },
        }
      );
      uiHelpMarker(
        ImGui,
        'Color-codes Atlas map borders by PoE2 1.0 Biome (Desert, Water, Forest, Grass, Swamp, Mountain, Vaal).',
        { sameLine: true, tone: 'cyan' }
      );
      ImGui.spacing();
      ImGui.textDisabled('Target Biome Highlighter:');
      const bRes = uiChipGroup(
        ImGui,
        'at_biome_flt',
        BIOME_FILTER_CHIPS,
        String(_settings.biomeHighlightFilter || 'all'),
        { tone: 'gold' }
      );
      if (bRes.changed && bRes.toggledId) {
        saveAtlasSetting('biomeHighlightFilter', bRes.toggledId);
      }
      if (lastGraph && Array.isArray(lastGraph.nodes) && lastGraph.nodes.length > 0) {
        const bSum = getGraphStatsCached(lastGraph).openBiomeSummary;
        if (bSum && bSum.total > 0) {
          const c = bSum.counts;
          uiWrappedText(
            ImGui,
            `Open Biomes (${bSum.total}): DES:${c.desert} WAT:${c.water} FOR:${c.forest} GRS:${c.grass} SWP:${c.swamp} MTN:${c.mountain} VAAL:${c.vaal}`,
            PALETTE.textMuted
          );
        }
      }
    }
  );

  withAccordion(ImGui, 'atlas_set_weights', 'Custom Mechanic Weights (Scoring & Transit)', { tone: 'violet' }, () => {
    const weights = _settings.mechanicWeights || { ...AtlasGraph.DEFAULT_MECHANIC_WEIGHTS };
    const mechKeys = Object.keys(AtlasGraph.DEFAULT_MECHANIC_WEIGHTS);
    for (let i = 0; i < mechKeys.length; i++) {
      const k = mechKeys[i];
      const cur = Number.isFinite(weights[k]) ? weights[k] : AtlasGraph.DEFAULT_MECHANIC_WEIGHTS[k];
      const mv = getCachedMV(ImGui, `atlas:mw_${i}`, cur);
      mv.value = cur;
      if (uiSliderFloat(ImGui, `${k}##at_mw_${i}`, mv, 0, 100, { format: '%.0f', tone: 'gold' })) {
        const nextWeights = { ...weights, [k]: Math.round(Number(mv.value) || 0) };
        saveAtlasSetting('mechanicWeights', nextWeights);
        if (_settings.preferMechanicsInTransit) computeCurrentRoute();
      }
    }
  });

  withAccordion(
    ImGui,
    'atlas_set_bookmarks',
    `Persistent Bookmarks (${Array.isArray(_settings.bookmarks) ? _settings.bookmarks.length : 0})`,
    { tone: 'cyan' },
    () => {
      const selNode =
        lastGraph && selectedNodeIndex >= 0 && selectedNodeIndex < lastGraph.nodes.length
          ? lastGraph.nodes[selectedNodeIndex]
          : null;
      if (
        selNode &&
        !selNode.isNonMapWidget &&
        uiButton(ImGui, `Bookmark "${selNode.shortName || 'Selected'}"##at_bm_add`, {
          variant: 'primary',
          tone: 'cyan',
          compact: true,
        })
      ) {
        const bm = addAtlasBookmark(selNode);
        if (bm) pushToast('Atlas Bookmark', `Pinned ${bm.label} (${bm.gridX}, ${bm.gridY})`, 'cyan', 2.0);
      }
      const bms = Array.isArray(_settings.bookmarks) ? _settings.bookmarks : [];
      if (bms.length === 0) {
        uiWrappedText(ImGui, 'No bookmarks yet. Select any map in Node Inspector to pin it here.', PALETTE.textMuted);
      }
      for (let i = 0; i < bms.length; i++) {
        const bm = bms[i];
        if (!bm) continue;
        ImGui.text(escImGui(`${bm.label} (${bm.gridX}, ${bm.gridY})`));
        ImGui.sameLine();
        if (uiButton(ImGui, `Route##at_bm_go_${i}`, { variant: 'emerald', compact: true })) {
          const target =
            lastGraph?.nodes?.find(
              (n) => !n.isNonMapWidget && Math.round(n.gridX) === bm.gridX && Math.round(n.gridY) === bm.gridY
            ) || null;
          if (target) {
            setRouteGoalNode(target);
            computeCurrentRoute();
          }
        }
        ImGui.sameLine();
        if (uiButton(ImGui, `X##at_bm_rm_${i}`, { variant: 'danger', compact: true })) {
          removeAtlasBookmark(bm.id);
        }
      }
    }
  );

  ImGui.spacing();

  const p = getPoe2();
  const hasGraph = Boolean(lastGraph && lastGraph.isValid && Array.isArray(lastGraph.nodes));
  const panelAddr = hasGraph ? getPanelAddr(lastGraph) : 0;
  const ritualLine = hasGraph ? getRitualLineBasicCached(p, panelAddr) : null;
  const selNode = hasGraph && selectedNodeIndex >= 0 ? lastGraph.nodes[selectedNodeIndex] : null;
  const cachedHideouts = hasGraph ? getHideoutsCached(p) : [];
  const hideoutInfo = selNode ? cachedHideouts.find((h) => h.nodeIdx === selectedNodeIndex) || null : null;

  withAccordion(ImGui, 'atlas_diag_acc', 'Atlas Graph Diagnostics', { defaultOpen: true, tone: 'cyan' }, () => {
    const diagRows = hasGraph
      ? [
          ['Total Nodes', `${lastGraph.nodes.length}`],
          ['Graph Edges', `${lastGraph.edges}`],
          ['Exact Connections', lastGraph.exactGraph ? 'Yes' : 'Fallback', lastGraph.exactGraph ? 'ok' : 'warn'],
          [
            'Ritual Line Mode',
            ritualLine
              ? ritualLine.isRitualLine
                ? `ACTIVE (id=${ritualLine.lineId})`
                : `mode=${ritualLine.lineMode}`
              : 'Idle',
            ritualLine?.isRitualLine ? 'gold' : 'muted',
          ],
          ['Memory Health', lastGraph.statsCanary || 'Clean', lastGraph.statsCanary ? 'err' : 'ok'],
        ]
      : [['Atlas Panel', 'Closed (open Endgame Atlas in-game to scan nodes)', 'muted']];
    if (hideoutInfo) {
      diagRows.push(['Selected Hideout', `${hideoutInfo.owner} (${hideoutInfo.reward})`, 'emerald']);
    }
    infoCard(ImGui, 'Atlas Runtime Snapshot', diagRows, { id: 'atlas_diag_info', tone: 'cyan' });

    if (
      uiConfirmButton(ImGui, 'Reset Routes & Settings##atlas_rst_all', {
        confirmLabel: 'Confirm Reset?',
        variant: 'danger',
        tooltip: 'Clear active routes/tours and restore default Atlas overlay settings',
      })
    ) {
      route = null;
      clearRouteGoal();
      tourStops = [];
      tourRoute = null;
      const keptBookmarks = Array.isArray(_settings.bookmarks) ? _settings.bookmarks : [];
      _settings = {
        ...DEFAULT_SETTINGS,
        mechanicWeights: { ...AtlasGraph.DEFAULT_MECHANIC_WEIGHTS },
        bookmarks: keptBookmarks,
      };
      Settings.setMultiple(PLUGIN_ID, { ...DEFAULT_SETTINGS, bookmarks: keptBookmarks });
      pushToast('Atlas Settings Reset', 'Restored default overlays and cleared routes', 'info', 2.5);
    }
  });
}

function warmAtlasMVs() {
  getCachedMV(ImGui, 'atlas:drawCitadelCompass', Boolean(_settings.drawCitadelCompass));
  getPersistentMV(ImGui, 'atlas:activeTab', 0);
  getPersistentMV(ImGui, 'atlas:desiredVar', '');
  getPersistentMV(ImGui, 'atlas:avoidVar', 'Sun Temple, Molten Vault');
  getPersistentMV(ImGui, 'atlas:filterVar', '');
  getPersistentMV(ImGui, 'atlas:hideoutFilterVar', '');
}

function onDrawUI() {
  if (typeof Plugins !== 'undefined' && typeof Plugins.isUiVisible === 'function' && !Plugins.isUiVisible()) {
    return;
  }
  installFormatFirewall(ImGui);
  warmAtlasMVs();
  loadAtlasSettings();

  const vp = ImGui.getMainViewport();
  const screenWidth = vp && vp.size ? vp.size.x : 1920;
  const screenHeight = vp && vp.size ? vp.size.y : 1080;
  const workW = vp && vp.workSize && vp.workSize.x > 0 ? vp.workSize.x : screenWidth;
  const workH = vp && vp.workSize && vp.workSize.y > 0 ? vp.workSize.y : screenHeight;
  const atlasWinSize = { x: Math.min(800, Math.max(360, workW - 24)), y: Math.min(610, Math.max(320, workH - 24)) };
  const atlasWinPos = clampWindowToViewport(ImGui, { x: 10, y: 250 }, atlasWinSize);
  setStandaloneWindowHints(ImGui, {
    size: atlasWinSize,
    pos: atlasWinPos,
    cond: ImGui.Cond?.FirstUseEver ?? 4,
  });

  const activeTab = getPersistentMV(ImGui, 'atlas:activeTab', 0);

  withTheme(ImGui, () => {
    withWindow(ImGui, 'Atlas Explorer', null, ImGui.WindowFlags.None, () => {
      const embedded = isEmbeddedWindowMode();
      const validCount = getGraphStatsCached(lastGraph).validCount;
      const graphReady = Boolean(lastGraph && lastGraph.isValid);
      if (!embedded) {
        gradientHeaderBar(ImGui, 'Obsidian Atlas Explorer', {
          tone: 'gold',
          badge: graphReady ? `${validCount} MAPS` : 'STANDBY',
          badgeTone: graphReady ? 'ok' : 'warn',
        });
      }

      if (uiButton(ImGui, 'Refresh##atlas_ref', { variant: 'primary', tone: 'gold', icon: 'citadel', height: 24 })) {
        refreshAtlasGraph(true);
      }
      if (!embedded) {
        ImGui.sameLine();
        const docked =
          typeof Plugins !== 'undefined' && typeof Plugins.isDocked === 'function' && Plugins.isDocked(PLUGIN_ID);
        if (dockButton(ImGui, docked ? 'Undock' : 'Dock', docked, 82, 24)) {
          try {
            if (docked) Plugins.undock(PLUGIN_ID);
            else Plugins.dock(PLUGIN_ID);
          } catch (_) {}
        }
      }

      gradientDivider(ImGui, { tone: 'gold', spacingY: 4 });

      if (graphReady) {
        syncSelection();
      }

      const navItems = [
        {
          label: 'Atlas & Router',
          badge: graphReady ? (tourStops.length ? `${tourStops.length}P` : `${validCount}`) : 'OFF',
          tone: graphReady ? (tourStops.length ? 'cyan' : 'gold') : 'muted',
        },
        {
          label: 'Targets & Rewards',
          badge: graphReady ? citadelsCache.length || '' : '',
          tone: graphReady && citadelsCache.length ? 'gold' : 'muted',
        },
        { label: 'Node Inspector', badge: graphReady ? `${validCount}` : '', tone: graphReady ? 'cyan' : 'muted' },
        { label: 'Settings' },
      ];
      sidebarNav(
        ImGui,
        'atlas_sb',
        navItems,
        activeTab,
        (_item, idx) => {
          if (idx === 3) {
            drawAtlasSettingsPanel();
            return;
          }
          if (!graphReady) {
            uiEmptyState(
              ImGui,
              'Atlas Panel Closed',
              'Open the endgame Atlas in-game to populate nodes, bosses, citadels, and hideout rewards. You can still configure Settings anytime.',
              {
                icon: 'citadel',
                actionLabel: 'Retry Scan',
                onAction: () => refreshAtlasGraph(true),
                height: 120,
              }
            );
            return;
          }
          if (idx === 0) drawAtlasAndRouterPanel();
          else if (idx === 1) drawTargetsAndRewardsPanel();
          else drawNodeInspectorPanel(screenWidth, screenHeight);
        },
        { sidebarWidth: 168, tone: 'gold', title: 'Atlas Views' }
      );
    });
  });
}

function onDisable() {
  teardownAtlasAreaSub();
  _seenCitadelKeys.clear();
  invalidateAtlasRuntimeCaches();
  tourStops = [];
  _loadedPlayerName = null;
}

export const atlasPlugin = {
  onTick,
  onDraw,
  onDrawUI,
  onDisable,
};

console.log('[AtlasExplorer] PoE2 1.0 Atlas Explorer (Runic v4) loaded');
