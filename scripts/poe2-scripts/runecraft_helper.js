import { POE2Cache, poe2 } from './poe2_cache.js';
import { coerceScalarToDefaultType } from './Settings.js';
import { isEmbeddedWindowMode, onSessionReset } from './core/unified_menu_host.js';
import {
  OFFSETS,
  isUserPtr,
  isInGameMemorySafe,
  getGameUi,
  findControlByName,
  r64,
  ru32,
  readStdWString,
  readAreaLevel,
  readRuneStationMonolith,
} from './core/offsets.js';
import { AUGMENT_CATALOG_COUNT, lookupAugment, searchAugments } from './generated/poe2_augments_index.js';
import {
  RUNESHAPE_RUNE_NAMES,
  RUNESHAPE_RECIPE_COUNT,
  getRuneshapeRuneName,
  predictMonolithOffers,
} from './generated/poe2_runeshape_recipes.js';
import { parseRuneshapeRowText, classifyRuneshapeValueTier } from './core/poe2_intel_catalogs.js';
import { SessionLedger } from './core/session_ledger.js';
import { createSafeStore } from './core/safe_store.js';
import {
  PALETTE,
  colorToU32,
  escImGui,
  rawDrawText,
  getCachedMV,
  getPersistentMV,
  getEffectiveAvailWidth,
  clampWindowToViewport,
  withTheme,
  withWindow,
  setStandaloneWindowHints,
  withChild,
  withCard,
  withTable,
  sectionHeader,
  statusBadge,
  segmentedTabs,
  uiKpiStrip,
  uiChipGroup,
  uiToggle,
  uiSliderInt,
  fitTextToWidth,
  uiSearchBox,
  uiButton,
  uiEmptyState,
  uiHelpMarker,
  uiTooltip,
  uiWrappedText,
  gradientDivider,
  gradientHeaderBar,
  dockButton,
  reserveHudSlot,
} from './core/imgui_theme.js';

const _RX_H0 = /(?:skill|spirit)\s*gem|\/gems?\//i;
const _RX_H1 = /uncut|support\s*gem/i;
const _RX_H2 = /\b(?:ring|amulet|belt)\b/;
const _RX_H3 = /\b(?:jewel|charm|flask|waystone|tablet|quiver|currency|relic|omen)\b/;
const _RX_H4 = /\b(?:two[\s_-]*hand|bow|crossbow|quarterstaff|warstaff|talisman|greatclub|greataxe|greatsword|maul)\b/;
const _RX_H5 = /(?:^|[^a-z])staff(?:$|[^a-z])/;
const _RX_H6 = /quarterstaff/;
const _RX_H7 = /\bbody[\s_-]*armou?rs?\b/;
const _RX_H8 =
  /\b(?:helmet|greathelm|helm|hood|crown|circlet|mask|cap|gloves|gauntlets|mitts|bracers|wraps|cuffs|boots|greaves|shoes|sabatons|slippers|sandals|shield|buckler|focus|wand|sceptre|sword|axe|mace|spear|flail|claw|dagger)\b/;
const _RX_H9 =
  /\b(?:body|armour|armor|chest|robe|vestment|cuirass|plate|brigandine|coat|jacket|tunic|garb|regalia|raiment|mantle|doublet|jerkin|hauberk)\b/;
const _RX_H10 = /^\d+\s*[xX]\s+\S+/;
const _RX_H11 = /[:\n\r]/;

const PLUGIN_NAME = 'runecraft_helper';
const PRICE_CACHE_PATHS = ['../../data/poe2_price_cache.json', 'scripts/data/poe2_price_cache.json'];
const SCAN_INTERVAL_MS = 220;
const SCAN_MISS_INTERVAL_MS = 1000;
const EQUIPMENT_RUNE_COLLISIONS = Object.freeze(new Set(['vision', 'rebirth', 'stone', 'ward']));

const DEFAULT_CFG = Object.freeze({
  overlayEnabled: true,
  monolithWorldOverlay: true,
  pricingMode: 'relative',
  jackpotEx: 80,
  highEx: 20,
  midEx: 5,
  showBestBanner: true,
  sortByValue: true,
});

const _store = createSafeStore({
  path: '../../data/runecraft_helper.json',
  debounceMs: 400,
  defaults: { ...DEFAULT_CFG },
});

let _cfg = { ...DEFAULT_CFG };
let _initialized = false;
let _priceMap = Object.create(null);
let _priceLoadedAt = 0;
let _priceCacheRev = 0;
let _lastScanAt = 0;
let _lastScanMissed = false;
let _lastMonolithScanAt = 0;
let _panelOpen = false;
let _liveRows = [];
let _liveMonoliths = [];
const _monolithStationCache = new Map();
let _simMemoKey = '';
let _simMemoEval = null;
let _augMemoKey = '';
let _augMemoRows = [];

export function resetRunecraftAreaState() {
  _panelOpen = false;
  _liveRows = [];
  _liveMonoliths = [];
  _monolithStationCache.clear();
  _lastScanAt = 0;
  _lastScanMissed = false;
  _lastMonolithScanAt = 0;
  _simMemoKey = '';
  _simMemoEval = null;
}

if (POE2Cache && typeof POE2Cache.onAreaChange === 'function') {
  POE2Cache.onAreaChange(() => {
    resetRunecraftAreaState();
  });
}

onSessionReset(() => {
  resetRunecraftAreaState();
  _augMemoKey = '';
  _augMemoRows = [];
});

const TYPE_CHIPS = [
  { id: 'All', label: 'All (318)', tone: 'gold' },
  { id: 'Rune', label: 'Runes (226)', tone: 'cyan' },
  { id: 'SoulCore', label: 'Soul Cores (52)', tone: 'violet' },
  { id: 'Idol', label: 'Idols (35)', tone: 'emerald' },
  { id: 'AbyssalEye', label: 'Abyssal Eyes (4)', tone: 'crimson' },
  { id: 'CongealedMist', label: 'Mist (1)', tone: 'amber' },
];

const PRICING_MODE_CHIPS = [
  {
    id: 'relative',
    label: 'Relative (Median)',
    tone: 'cyan',
    tooltip: 'Color-codes rows relative to median visible reward',
  },
  { id: 'absolute', label: 'Absolute (Exalt)', tone: 'gold', tooltip: 'Color-codes rows by fixed Exalt thresholds' },
];

export const JEWELLER_ORB_SOCKET_TIERS = Object.freeze({
  lesser: Object.freeze({ name: "Lesser Jeweller's Orb", targetSockets: 3, requiresSockets: 2 }),
  greater: Object.freeze({ name: "Greater Jeweller's Orb", targetSockets: 4, requiresSockets: 3 }),
  perfect: Object.freeze({ name: "Perfect Jeweller's Orb", targetSockets: 5, requiresSockets: 4 }),
});

export function evaluateSocketCraftCompatibility(item, opts = null) {
  if (!item || typeof item !== 'object') {
    return {
      slotClass: 'unknown',
      maxBaseSockets: 0,
      maxCorruptedSockets: 0,
      currentSockets: 0,
      canArtificerAddSocket: false,
      nextJewellerTier: null,
      canSocketAugment: false,
      reason: 'invalid_item',
    };
  }
  const hay =
    `${item.rawBaseName || item.baseName || ''} ${item.title || item.name || ''} ${item.itemPath || ''} ${item.itemClass || ''}`.toLowerCase();
  const isCorrupted = Boolean(item.corrupted);
  const isMirrored = Boolean(item.mirrored);
  const isUnique = Number(item.rarity) === 3;
  const curSockets = Math.max(
    0,
    Math.trunc(
      Number(
        item.socketInfo?.totalSockets ??
          item.socketInfo?.sockets ??
          item.sockets ??
          item.socketCount ??
          opts?.sockets ??
          0
      ) || 0
    )
  );

  if (_RX_H0.test(hay) && !_RX_H1.test(hay)) {
    const nextJewellerTier =
      isCorrupted || isMirrored
        ? null
        : curSockets <= 2
          ? JEWELLER_ORB_SOCKET_TIERS.lesser
          : curSockets === 3
            ? JEWELLER_ORB_SOCKET_TIERS.greater
            : curSockets === 4
              ? JEWELLER_ORB_SOCKET_TIERS.perfect
              : null;
    return {
      slotClass: 'skill_gem',
      maxBaseSockets: 5,
      maxCorruptedSockets: 5,
      currentSockets: curSockets,
      canArtificerAddSocket: false,
      nextJewellerTier,
      canSocketAugment: false,
      reason: isCorrupted ? 'corrupted' : nextJewellerTier ? 'jeweller_upgrade_available' : 'max_gem_sockets',
    };
  }

  if (_RX_H2.test(hay)) {
    if (isCorrupted && !isMirrored && curSockets > 0) {
      return {
        slotClass: 'corrupted_jewellery',
        maxBaseSockets: 0,
        maxCorruptedSockets: Math.max(1, curSockets),
        currentSockets: curSockets,
        canArtificerAddSocket: false,
        nextJewellerTier: null,
        canSocketAugment: true,
        reason: 'corrupted_jewellery_socket',
      };
    }
    return {
      slotClass: 'non_socketable',
      maxBaseSockets: 0,
      maxCorruptedSockets: 1,
      currentSockets: curSockets,
      canArtificerAddSocket: false,
      nextJewellerTier: null,
      canSocketAugment: false,
      reason: 'non_socketable_slot',
    };
  }

  if (_RX_H3.test(hay)) {
    return {
      slotClass: 'non_socketable',
      maxBaseSockets: 0,
      maxCorruptedSockets: 0,
      currentSockets: curSockets,
      canArtificerAddSocket: false,
      nextJewellerTier: null,
      canSocketAugment: false,
      reason: 'non_socketable_slot',
    };
  }

  const isTwoHand = _RX_H4.test(hay) || (_RX_H5.test(hay) && !_RX_H6.test(hay));
  const isExplicitBodyArmour = _RX_H7.test(hay);
  const isOneHandOrSmallArmour = _RX_H8.test(hay);
  const isBodyArmour = _RX_H9.test(hay);

  let maxBaseSockets = 0;
  let slotClass = 'unknown';
  if (isTwoHand) {
    maxBaseSockets = 2;
    slotClass = 'two_hand_weapon';
  } else if (isExplicitBodyArmour) {
    maxBaseSockets = 2;
    slotClass = 'body_armour';
  } else if (isOneHandOrSmallArmour) {
    maxBaseSockets = 1;
    slotClass = 'one_hand_or_armour';
  } else if (isBodyArmour) {
    maxBaseSockets = 2;
    slotClass = 'body_armour';
  }

  const maxCorruptedSockets = maxBaseSockets > 0 ? maxBaseSockets + 1 : 0;
  const canArtificerAddSocket = !isCorrupted && !isMirrored && maxBaseSockets > 0 && curSockets < maxBaseSockets;
  const requireNonUnique = Boolean(opts?.requireNonUnique);
  const canSocketAugment = !isMirrored && curSockets > 0 && !(requireNonUnique && isUnique);
  const reason = isMirrored
    ? 'mirrored'
    : requireNonUnique && isUnique
      ? 'unique_incompatible'
      : isCorrupted
        ? canSocketAugment
          ? 'corrupted_augment_socketable'
          : 'corrupted'
        : maxBaseSockets === 0
          ? 'unknown_slot'
          : canArtificerAddSocket
            ? 'artificer_socket_available'
            : 'at_base_socket_cap';

  return {
    slotClass,
    maxBaseSockets,
    maxCorruptedSockets,
    currentSockets: curSockets,
    canArtificerAddSocket,
    nextJewellerTier: null,
    canSocketAugment,
    reason,
  };
}

function ensureInit() {
  if (_initialized) return;
  _initialized = true;
  try {
    const loaded = _store.load();
    if (loaded && typeof loaded === 'object') {
      _cfg = { ...DEFAULT_CFG, ...loaded };
      for (const k of Object.keys(DEFAULT_CFG)) _cfg[k] = coerceScalarToDefaultType(_cfg[k], DEFAULT_CFG[k]);
    }
  } catch (_) {
    _cfg = { ...DEFAULT_CFG };
  }
  loadPriceCache(true);
}

function saveCfg(key, val) {
  _cfg[key] = val;
  try {
    _store.save({ ..._cfg });
  } catch (_) {}
}

function resolveExaltChaosRate(items, keys) {
  for (let k = 0; k < keys.length; k++) {
    if (keys[k].toLowerCase() === 'exalted orb') {
      const ev = items[keys[k]];
      const c = Number(typeof ev === 'object' && ev ? ev.chaosValue : 0);
      if (Number.isFinite(c) && c > 0.01) return c;
      break;
    }
  }
  if (POE2Cache && typeof POE2Cache.getItemPriceChaos === 'function') {
    try {
      const c = Number(POE2Cache.getItemPriceChaos('Exalted Orb'));
      if (Number.isFinite(c) && c > 0.01) return c;
    } catch (_) {}
  }
  return 0.5;
}

function parsePriceMapItems(items) {
  const map = Object.create(null);
  if (!items || typeof items !== 'object') return map;
  const keys = Object.keys(items);
  const exaltChaos = resolveExaltChaosRate(items, keys);
  for (let k = 0; k < keys.length; k++) {
    const rawKey = keys[k];
    const v = items[rawKey];
    let ex = 0;
    if (typeof v === 'number') {
      ex = v;
    } else if (v && typeof v === 'object') {
      const directEx = Number(v.exalt ?? v.exaltedValue ?? 0);
      const chaosVal = Number(v.chaosValue ?? 0);
      if (Number.isFinite(directEx) && directEx > 0) {
        ex = directEx;
      } else if (Number.isFinite(chaosVal) && chaosVal > 0) {
        ex = Math.round((chaosVal / exaltChaos) * 100) / 100;
      }
    }
    if (Number.isFinite(ex) && ex > 0) {
      map[rawKey.toLowerCase()] = ex;
    }
  }
  return map;
}

export function loadPriceCache(force = false) {
  const now = Date.now();
  if (!force && now - _priceLoadedAt < 60000) return _priceMap;
  _priceLoadedAt = now;
  if (typeof fs === 'undefined' || !fs || typeof fs.readFile !== 'function') return _priceMap;
  for (let i = 0; i < PRICE_CACHE_PATHS.length; i++) {
    try {
      const txt = fs.readFile(PRICE_CACHE_PATHS[i]);
      if (!txt) continue;
      const parsed = JSON.parse(txt);
      const items = parsed?.items || parsed?.prices || parsed;
      _priceMap = parsePriceMapItems(items);
      _priceCacheRev++;
      break;
    } catch (_) {}
  }
  return _priceMap;
}

export function getDivineExaltRate() {
  if (_priceMap['divine orb'] > 0) return Math.max(1, _priceMap['divine orb']);
  if (POE2Cache && typeof POE2Cache.getItemPriceChaos === 'function') {
    try {
      const divChaos = Number(POE2Cache.getItemPriceChaos('Divine Orb'));
      const exChaos = Number(POE2Cache.getItemPriceChaos('Exalted Orb'));
      if (Number.isFinite(divChaos) && divChaos > 0) {
        const effExChaos = Number.isFinite(exChaos) && exChaos > 0.01 ? exChaos : 0.5;
        return Math.max(1, Math.round((divChaos / effExChaos) * 100) / 100);
      }
    } catch (_) {}
  }
  const divChaosFallback = Number(SessionLedger.getDivineRate?.()) || 100;
  return Math.max(1, Math.round((divChaosFallback / 0.5) * 100) / 100);
}

export function lookupItemExaltPrice(name) {
  const raw = String(name || '').trim();
  const k = raw.toLowerCase();
  if (!k) return 0;
  if (_priceMap[k] > 0) return _priceMap[k];

  if (POE2Cache && typeof POE2Cache.getItemPriceChaos === 'function') {
    try {
      const liveChaos = Number(POE2Cache.getItemPriceChaos(raw));
      if (Number.isFinite(liveChaos) && liveChaos > 0) {
        const exChaosRaw = Number(POE2Cache.getItemPriceChaos('Exalted Orb'));
        const exChaos = Number.isFinite(exChaosRaw) && exChaosRaw > 0.01 ? exChaosRaw : 0.5;
        return Math.round((liveChaos / exChaos) * 100) / 100;
      }
    } catch (_) {}
  }

  const divRate = getDivineExaltRate();
  if (k === 'divine orb') return divRate;
  if (k === 'exalted orb') return 1;
  if (k === 'mirror of kalandra') return divRate * 500;
  if (k === 'orb of annulment') return 4;
  if (k === 'chaos orb') return 2;
  if (k === 'vaal orb') return 0.5;
  return 0;
}

function isElementVisible(api, el) {
  if (!isUserPtr(el)) return false;
  const flags = ru32(api, el + OFFSETS.UI.Flags);
  return ((flags >>> OFFSETS.UI.VisibleBit) & 1) === 1;
}

export function isElementVisibleInTree(api, el, root = 0) {
  if (!isUserPtr(el)) return false;
  let cur = el;
  const seen = new Set();
  for (let hop = 0; hop < 16 && isUserPtr(cur); hop++) {
    if (hop > 0 && root && cur === root) break;
    if (seen.has(cur)) break;
    seen.add(cur);
    if (!isElementVisible(api, cur)) return false;
    const parent = r64(api, cur + OFFSETS.UI.Parent);
    if (!isUserPtr(parent) || parent === cur) break;
    cur = parent;
  }
  return true;
}

function readElementKids(api, el, maxKids = 64) {
  if (!isUserPtr(el)) return [];
  const first = r64(api, el + OFFSETS.UI.ChildrenFirst);
  const last = r64(api, el + OFFSETS.UI.ChildrenLast);
  if (!isUserPtr(first) || !isUserPtr(last) || last < first) return [];
  const span = last - first;
  if (span <= 0 || span % 8 !== 0) return [];
  const count = Math.min(maxKids, Math.floor(span / 8));
  const out = [];
  for (let i = 0; i < count; i++) {
    const k = r64(api, first + i * 8);
    if (isUserPtr(k)) out.push(k);
  }
  return out;
}

function findRuneshapePanel(api) {
  const root = getGameUi(api);
  if (!isUserPtr(root)) return 0;
  const panel = findControlByName(api, root, /Runeshape|Runeforge|Expedition2Window/i, {
    visibleOnly: true,
    maxNodes: 1024,
  });
  if (!panel || !isElementVisibleInTree(api, panel, root)) return 0;
  return panel;
}

export function evaluateRuneshapeRows(rawRowTexts, cfg = _cfg) {
  const parsed = [];
  const totals = [];
  for (let i = 0; i < rawRowTexts.length; i++) {
    const rawItem = rawRowTexts[i];
    const entry =
      typeof rawItem === 'string'
        ? parseRuneshapeRowText(rawItem)
        : rawItem && typeof rawItem.text === 'string' && !rawItem.name
          ? { ...rawItem, ...parseRuneshapeRowText(rawItem.text) }
          : rawItem;
    if (!entry || !entry.name) continue;
    const count = Math.max(1, Number(entry.count) || 1);
    const unitEx = Number.isFinite(Number(entry.unitEx)) ? Number(entry.unitEx) : lookupItemExaltPrice(entry.name);
    const totalEx = unitEx > 0 ? unitEx * count : 0;
    const inputCostEx = Number.isFinite(Number(entry.inputCostEx)) ? Math.max(0, Number(entry.inputCostEx)) : 0;
    const netProfitEx = totalEx > 0 ? Math.round((totalEx - inputCostEx) * 100) / 100 : 0;
    const aug = lookupAugment(entry.name);
    totals.push(totalEx);
    parsed.push({
      raw: `${count}x ${entry.name}`,
      count,
      name: entry.name,
      unitEx,
      totalEx,
      inputCostEx,
      netProfitEx,
      rowAddr: Number(entry.rowAddr) || 0,
      augment: aug,
      tier: 'unknown',
    });
  }

  for (let i = 0; i < parsed.length; i++) {
    parsed[i].tier = classifyRuneshapeValueTier(parsed[i].totalEx, totals, cfg.pricingMode || 'relative', cfg);
  }
  if (cfg.sortByValue !== false) {
    parsed.sort((a, b) => b.totalEx - a.totalEx || a.name.localeCompare(b.name));
  }
  return parsed;
}

function isRunecraftAreaLoaded() {
  const area = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  return !(area && (area.isLoaded === false || area.isValid === false));
}

function collectStructuredExpedition2Rows(api) {
  if (typeof api.getExpedition2Offered !== 'function') return [];
  let offered;
  try {
    offered = api.getExpedition2Offered();
  } catch (_) {
    offered = null;
  }
  if (!Array.isArray(offered) || offered.length === 0) return [];
  const rows = [];
  for (let i = 0; i < offered.length; i++) {
    const o = offered[i];
    const name = String(o?.name || '').trim();
    if (!name) continue;
    rows.push({
      name,
      count: Math.max(1, Number(o.count) || 1),
      rowAddr: isUserPtr(o.address) ? o.address : 0,
    });
  }
  return rows;
}

function scanLiveRuneshapePanel(now) {
  const api = POE2Cache.getRawPOE2();
  if (POE2Cache.inLoadingTransition || !api || !isInGameMemorySafe(api) || !isRunecraftAreaLoaded()) {
    _panelOpen = false;
    _liveRows = [];
    return;
  }
  const area = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  if (!_panelOpen && area && (area.isTown || area.isHideout)) {
    return;
  }
  const interval = _lastScanMissed && !_panelOpen ? SCAN_MISS_INTERVAL_MS : SCAN_INTERVAL_MS;
  if (now >= _lastScanAt && now - _lastScanAt < interval) return;
  _lastScanAt = now;
  const panel = findRuneshapePanel(api);
  if (!panel) {
    _panelOpen = false;
    _lastScanMissed = true;
    _liveRows = [];
    return;
  }
  _panelOpen = true;
  _lastScanMissed = false;
  const foundTexts = [];
  const queue = [panel];
  const visited = new Set([panel]);
  let head = 0;
  while (head < queue.length && visited.size < 384 && foundTexts.length < 64) {
    const el = queue[head++];
    if (!isElementVisible(api, el)) continue;
    let txt;
    try {
      txt = readStdWString(api, el + OFFSETS.UI.StdWString) || '';
      if (!txt && typeof api.readWideStringPtr === 'function') {
        txt = api.readWideStringPtr(el + OFFSETS.UI.TextElement) || '';
      }
    } catch (_) {
      txt = '';
    }
    const trimmed = txt ? txt.trim() : '';
    if (trimmed) {
      if (_RX_H10.test(trimmed)) {
        foundTexts.push({ text: trimmed, rowAddr: el });
      } else if (
        trimmed.length >= 3 &&
        trimmed.length <= 64 &&
        !_RX_H11.test(trimmed) &&
        (lookupItemExaltPrice(trimmed) > 0 || Boolean(lookupAugment(trimmed)))
      ) {
        foundTexts.push({ text: `1x ${trimmed}`, rowAddr: el });
      }
    }
    const kids = readElementKids(api, el, 64);
    for (let i = 0; i < kids.length; i++) {
      const k = kids[i];
      if (isUserPtr(k) && !visited.has(k)) {
        visited.add(k);
        queue.push(k);
      }
    }
  }
  const rowInputs = foundTexts.length > 0 ? foundTexts : collectStructuredExpedition2Rows(api);
  _liveRows = evaluateRuneshapeRows(rowInputs, _cfg);
}

export function evaluateMonolithOffers(state, areaLevel = 80, cfg = _cfg) {
  if (!state || !state.resolved || !(state.holeCount > 0)) {
    return { offers: [], topOffer: null, topTier: 'unknown', topEx: 0 };
  }
  if (!state.isUnique && !(Number(state.anchorIdx) >= 0)) {
    return { offers: [], topOffer: null, topTier: 'unknown', topEx: 0 };
  }
  const rawOffers = predictMonolithOffers({
    anchorIdx: state.anchorIdx,
    anchorPos: state.anchorPos,
    holeCount: state.holeCount,
    isUnique: Boolean(state.isUnique),
    areaLevel,
  });
  const priced = [];
  const allValues = [];
  const anchorPos = !state.isUnique ? Number(state.anchorPos) : -1;
  for (let i = 0; i < rawOffers.length; i++) {
    const o = rawOffers[i];
    const unitEx = lookupItemExaltPrice(o.rewardName || o.name);
    const totalEx = unitEx * Math.max(1, o.count);
    let inputCostEx = 0;
    if (Array.isArray(o.runes)) {
      for (let r = 0; r < o.runes.length; r++) {
        if (!state.isUnique && r === anchorPos) continue;
        const rName = String(o.runes[r] || '').trim();
        if (!rName) continue;
        if (EQUIPMENT_RUNE_COLLISIONS.has(rName.toLowerCase()) || lookupAugment(`${rName} Rune`)) {
          continue;
        }
        const rPrice = lookupItemExaltPrice(`${rName} Rune`) || lookupItemExaltPrice(rName);
        if (rPrice > 0) inputCostEx += rPrice;
      }
    }
    inputCostEx = Math.round(inputCostEx * 100) / 100;
    const netEx = totalEx > 0 ? Math.round((totalEx - inputCostEx) * 100) / 100 : 0;
    const rankEx = inputCostEx > 0 ? Math.max(0, netEx) : totalEx;
    allValues.push(rankEx);
    priced.push({ ...o, unitEx, totalEx, inputCostEx, netEx, tier: 'unknown' });
  }
  const tierOpts = {
    mode: 'absolute',
    jackpotEx: Number(cfg?.jackpotEx) || 80,
    highEx: Number(cfg?.highEx) || 20,
    midEx: Number(cfg?.midEx) || 5,
  };
  for (let i = 0; i < priced.length; i++) {
    const rankEx = priced[i].inputCostEx > 0 ? Math.max(0, priced[i].netEx) : priced[i].totalEx;
    priced[i].tier = classifyRuneshapeValueTier(rankEx, allValues, 'absolute', tierOpts);
  }
  priced.sort((a, b) => {
    const ae = a.inputCostEx > 0 ? a.netEx : a.totalEx;
    const be = b.inputCostEx > 0 ? b.netEx : b.totalEx;
    return be - ae || b.totalEx - a.totalEx || b.size - a.size || a.name.localeCompare(b.name);
  });
  const topOffer = priced[0] || null;
  const topEx = topOffer ? (topOffer.inputCostEx > 0 ? topOffer.netEx : topOffer.totalEx) : 0;
  return {
    offers: priced,
    topOffer,
    topTier: topOffer ? topOffer.tier : 'unknown',
    topEx,
  };
}

function computeEntityGridDist(e, player) {
  if (
    !player ||
    !Number.isFinite(e?.gridX) ||
    !Number.isFinite(e?.gridY) ||
    !Number.isFinite(player.gridX) ||
    !Number.isFinite(player.gridY)
  ) {
    return 0;
  }
  return Math.hypot(e.gridX - player.gridX, e.gridY - player.gridY);
}

function isMonolithScanBlocked(api, areaInfo) {
  if (POE2Cache.inLoadingTransition || !api || !isInGameMemorySafe(api)) return true;
  return Boolean(areaInfo && (areaInfo.isLoaded === false || areaInfo.isHideout === true || areaInfo.isTown === true));
}

export function scanLiveMonoliths(now = Date.now()) {
  const api = POE2Cache.getRawPOE2?.() || poe2 || null;
  const areaInfo = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  if (isMonolithScanBlocked(api, areaInfo)) {
    _liveMonoliths = [];
    return _liveMonoliths;
  }
  const scanInterval = _liveMonoliths.length > 0 ? 300 : 1000;
  if (now >= _lastMonolithScanAt && now - _lastMonolithScanAt < scanInterval) return _liveMonoliths;
  _lastMonolithScanAt = now;
  const queryOpts = {
    nameContains: 'Expedition2Encounter',
    lightweight: true,
    includeBuffs: false,
    includeTileEntities: true,
    maxDistance: 240,
  };
  const entities = POE2Cache.getEntities?.(queryOpts) || api?.getEntities?.(queryOpts) || [];
  if (!Array.isArray(entities) || entities.length === 0) {
    _liveMonoliths = [];
    return _liveMonoliths;
  }

  const player = POE2Cache.getLocalPlayer?.() || api.getLocalPlayer?.() || null;
  const areaLevel = Math.max(0, Number(readAreaLevel(api)) || Number(POE2Cache.getAreaInfo?.()?.areaLevel) || 0);
  const found = [];

  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!e) continue;
    const pathStr = String(e.baseEntityPath || e.path || e.name || '');
    if (!pathStr.includes('Expedition2/Expedition2Encounter')) continue;

    const addr = Number(e.address || e.entityAddress || e.ptr || 0);
    const cacheKey = addr > 0 ? `${addr}|${Number(e.id) || 0}` : '';
    let st = null;
    const cached = cacheKey ? _monolithStationCache.get(cacheKey) : null;
    const live = readRuneStationMonolith(api, e);
    if (live && live.resolved) {
      st = live;
      if (cacheKey) {
        if (_monolithStationCache.size > 128) _monolithStationCache.clear();
        _monolithStationCache.set(cacheKey, { ...live });
      }
    } else if (cached) {
      st = { ...cached, collected: live ? live.collected : cached.collected };
    }
    if (!st || !st.resolved) continue;

    const evalRes = evaluateMonolithOffers(st, areaLevel, _cfg);
    const dist = computeEntityGridDist(e, player);

    found.push({
      id: e.id || addr,
      address: addr,
      worldX: Number(e.worldX) || 0,
      worldY: Number(e.worldY) || 0,
      worldZ: Number(e.worldZ) || 0,
      gridX: Number(e.gridX) || 0,
      gridY: Number(e.gridY) || 0,
      dist,
      holeCount: st.holeCount,
      anchorIdx: st.anchorIdx,
      anchorPos: st.anchorPos,
      anchorName: st.isUnique ? 'UNIQUE' : st.anchorIdx >= 0 ? getRuneshapeRuneName(st.anchorIdx) : '?',
      isUnique: st.isUnique,
      collected: st.collected,
      offerCount: evalRes.offers.length,
      topOffer: evalRes.topOffer,
      topEx: evalRes.topEx,
      topTier: evalRes.topTier,
      offers: evalRes.offers,
    });
  }

  found.sort((a, b) => b.topEx - a.topEx || a.dist - b.dist);
  _liveMonoliths = found;
  return _liveMonoliths;
}

function tierTone(tier) {
  if (tier === 'jackpot') return 'gold';
  if (tier === 'high') return 'ok';
  if (tier === 'mid') return 'info';
  if (tier === 'low') return 'muted';
  return 'muted';
}

function formatPriceTag(exVal, divRate) {
  if (!Number.isFinite(exVal) || exVal <= 0) return '--';
  if (divRate > 0 && exVal >= divRate * 0.8) {
    return `${(exVal / divRate).toFixed(2)} Div (${Math.round(exVal)} Ex)`;
  }
  return `${exVal >= 10 ? Math.round(exVal) : exVal.toFixed(1)} Ex`;
}

export function formatBestRuneshapeSummary(rows, divRate = 100) {
  if (!Array.isArray(rows) || rows.length === 0) return 'Runeshape: no live offers';
  const sorted = rows.slice().sort((a, b) => (Number(b?.totalEx) || 0) - (Number(a?.totalEx) || 0));
  const top = sorted[0];
  return `Best Runeshape: ${top.count || 1}x ${top.name || 'Offer'} = ${formatPriceTag(top.totalEx || 0, divRate)} [${String(top.tier || 'mid').toUpperCase()}]`;
}

function drawLivePanelTab(divRate) {
  const ovMV = getCachedMV(ImGui, 'rc_ov_en', _cfg.overlayEnabled !== false);
  const sortMV = getCachedMV(ImGui, 'rc_sort_val', _cfg.sortByValue !== false);
  const jackMV = getCachedMV(ImGui, 'rc_jack_ex', Number(_cfg.jackpotEx) || 80);
  const highMV = getCachedMV(ImGui, 'rc_high_ex', Number(_cfg.highEx) || 20);
  const midMV = getCachedMV(ImGui, 'rc_mid_ex', Number(_cfg.midEx) || 5);

  withCard(
    ImGui,
    'rc_live_card',
    { tone: _panelOpen ? 'ok' : 'cyan', title: 'Live Runeshape Combinations Pricer' },
    () => {
      if (
        uiToggle(ImGui, 'Enable Live Panel Price Overlay##rc_ov', ovMV, {
          tone: 'ok',
          help: 'Scans the open Runeshape Combinations panel and highlights highest-Exalt reward rows.',
        })
      ) {
        saveCfg('overlayEnabled', !!ovMV.value);
      }

      const modePick = uiChipGroup(ImGui, 'rc_mode', PRICING_MODE_CHIPS, _cfg.pricingMode || 'relative', {
        label: 'Color Mode:',
        height: 21,
      });
      if (modePick.changed && modePick.selected) saveCfg('pricingMode', modePick.selected);

      if (uiToggle(ImGui, 'Sort Live Rows by Exalt Value##rc_sort', sortMV, { tone: 'gold' })) {
        saveCfg('sortByValue', !!sortMV.value);
      }

      if (_cfg.pricingMode === 'absolute') {
        if (
          uiSliderInt(ImGui, 'Jackpot Threshold##rc_jack', jackMV, 20, 500, {
            suffix: ' Ex',
            defaultVal: 80,
            tone: 'gold',
            compact: true,
          })
        ) {
          saveCfg('jackpotEx', Number(jackMV.value) || 80);
        }
        if (
          uiSliderInt(ImGui, 'High Value Threshold##rc_high', highMV, 5, 200, {
            suffix: ' Ex',
            defaultVal: 20,
            tone: 'emerald',
            compact: true,
          })
        ) {
          saveCfg('highEx', Number(highMV.value) || 20);
        }
        if (
          uiSliderInt(ImGui, 'Mid Value Threshold##rc_mid', midMV, 1, 50, {
            suffix: ' Ex',
            defaultVal: 5,
            tone: 'cyan',
            compact: true,
          })
        ) {
          saveCfg('midEx', Number(midMV.value) || 5);
        }
      }

      gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 5 });

      if (!_panelOpen || _liveRows.length === 0) {
        uiEmptyState(
          ImGui,
          'Runeshape Panel Not Open',
          'Interact with a Runeshape Monolith or open Runeshape Combinations to auto-price every reward row.'
        );
        return;
      }

      const tblFlags =
        (ImGui.TableFlags?.RowBg ?? 0) |
        (ImGui.TableFlags?.BordersInnerH ?? 0) |
        (ImGui.TableFlags?.SizingStretchProp ?? 24576) |
        (ImGui.TableFlags?.NoSavedSettings ?? 16);
      withTable(ImGui, 'rc_live_tbl', 3, tblFlags, 0, 0, () => {
        ImGui.tableSetupColumn('Reward', ImGui.TableColumnFlags?.WidthStretch ?? 8, 2.2);
        ImGui.tableSetupColumn('Value', ImGui.TableColumnFlags?.WidthStretch ?? 8, 1.1);
        ImGui.tableSetupColumn('Tier', ImGui.TableColumnFlags?.WidthFixed ?? 16, 74);
        ImGui.tableHeadersRow();

        for (let i = 0; i < _liveRows.length; i++) {
          const row = _liveRows[i];
          ImGui.tableNextRow();
          ImGui.tableSetColumnIndex(0);
          ImGui.text(escImGui(`${row.count}x ${row.name}`));
          ImGui.tableSetColumnIndex(1);
          ImGui.textColored(
            row.tier === 'jackpot' ? PALETTE.gold : PALETTE.emerald,
            escImGui(formatPriceTag(row.totalEx, divRate))
          );
          ImGui.tableSetColumnIndex(2);
          statusBadge(ImGui, row.tier.toUpperCase(), tierTone(row.tier));
        }
      });

      ImGui.spacing();
      if (
        uiButton(ImGui, 'Copy Best Offer##rc_copy_best', {
          variant: 'secondary',
          tone: 'gold',
          height: 20,
          compact: true,
        })
      ) {
        const txt = formatBestRuneshapeSummary(_liveRows, divRate);
        if (typeof ImGui.setClipboardText === 'function') ImGui.setClipboardText(txt);
      }
    }
  );
}

let _simShowAll = false;
let _augShowLimit = 25;

function drawMonolithRadarTab(divRate) {
  const worldOvMV = getCachedMV(ImGui, 'rc_mono_ov', _cfg.monolithWorldOverlay !== false);
  const simHolesMV = getPersistentMV(ImGui, 'rc_sim_holes', 4);
  const simPosMV = getPersistentMV(ImGui, 'rc_sim_pos', 0);
  const simRuneMV = getPersistentMV(ImGui, 'rc_sim_rune', 12);
  const simUniqMV = getPersistentMV(ImGui, 'rc_sim_uniq', false);
  const simLvlMV = getPersistentMV(ImGui, 'rc_sim_lvl', 80);

  withCard(
    ImGui,
    'rc_mono_live_card',
    { tone: _liveMonoliths.length > 0 ? 'gold' : 'cyan', title: `Pre-Panel Monolith Radar (${_liveMonoliths.length})` },
    () => {
      if (
        uiToggle(ImGui, 'Draw Pre-Panel Monolith EV Badges in World##rc_mono_world_tog', worldOvMV, {
          tone: 'gold',
          help: 'Predicts and prices Runeshape Monolith rewards directly in world space BEFORE opening the panel.',
        })
      ) {
        saveCfg('monolithWorldOverlay', !!worldOvMV.value);
      }

      if (_liveMonoliths.length === 0) {
        uiEmptyState(
          ImGui,
          'No Active Runeshape Monoliths Nearby',
          'Approach a Runeshape Monolith in maps to inspect its anchor rune, hole count & top predicted reward before opening.'
        );
      } else {
        const tblFlags =
          (ImGui.TableFlags?.RowBg ?? 0) |
          (ImGui.TableFlags?.BordersInnerH ?? 0) |
          (ImGui.TableFlags?.SizingStretchProp ?? 24576) |
          (ImGui.TableFlags?.NoSavedSettings ?? 16);
        withTable(ImGui, 'rc_mono_tbl', 4, tblFlags, 0, 0, () => {
          ImGui.tableSetupColumn('Monolith', ImGui.TableColumnFlags?.WidthStretch ?? 8, 1.3);
          ImGui.tableSetupColumn('Top Predicted Reward', ImGui.TableColumnFlags?.WidthStretch ?? 8, 1.8);
          ImGui.tableSetupColumn('Est. Value', ImGui.TableColumnFlags?.WidthFixed ?? 16, 86);
          ImGui.tableSetupColumn('State', ImGui.TableColumnFlags?.WidthFixed ?? 16, 68);
          ImGui.tableHeadersRow();

          const canHover = typeof ImGui.isItemHovered === 'function';
          for (let i = 0; i < _liveMonoliths.length; i++) {
            const m = _liveMonoliths[i];
            const monoLabel = `${m.holeCount}H ${m.anchorName} (${Math.round(m.dist)}u)`;
            const offerLabel = m.topOffer ? `${m.topOffer.count}x ${m.topOffer.name} (${m.offerCount} total)` : '--';
            ImGui.tableNextRow();
            ImGui.tableSetColumnIndex(0);
            uiWrappedText(ImGui, monoLabel, PALETTE.textPrimary);
            if (canHover && ImGui.isItemHovered()) {
              uiTooltip(ImGui, monoLabel);
            }
            ImGui.tableSetColumnIndex(1);
            uiWrappedText(ImGui, offerLabel, PALETTE.textSecondary);
            if (canHover && ImGui.isItemHovered() && offerLabel !== '--') {
              uiTooltip(ImGui, offerLabel);
            }
            ImGui.tableSetColumnIndex(2);
            const hasInputCost = Boolean(m.topOffer && m.topOffer.inputCostEx > 0);
            const valLabel = hasInputCost
              ? `${formatPriceTag(m.topEx, divRate)} net`
              : formatPriceTag(m.topEx, divRate);
            ImGui.textColored(m.topTier === 'jackpot' ? PALETTE.gold : PALETTE.emerald, escImGui(valLabel));
            if (canHover && hasInputCost && ImGui.isItemHovered()) {
              uiTooltip(
                ImGui,
                `Gross: ${formatPriceTag(m.topOffer.totalEx, divRate)} | Runes: -${formatPriceTag(m.topOffer.inputCostEx, divRate)} | Net: ${formatPriceTag(m.topOffer.netEx, divRate)}`
              );
            }
            ImGui.tableSetColumnIndex(3);
            statusBadge(
              ImGui,
              m.collected ? 'DONE' : m.topTier.toUpperCase(),
              m.collected ? 'muted' : tierTone(m.topTier)
            );
          }
        });
      }
    }
  );

  withCard(
    ImGui,
    'rc_mono_sim_card',
    { tone: 'violet', title: `Runeshape Offer Simulator (${RUNESHAPE_RECIPE_COUNT} PoE2 1.0 Recipes)` },
    () => {
      uiSliderInt(ImGui, 'Hole Count##rc_sim_h', simHolesMV, 2, 10, {
        suffix: ' holes',
        defaultVal: 4,
        tone: 'gold',
        compact: true,
      });
      const maxPos = Math.max(0, (Number(simHolesMV.value) || 4) - 1);
      if (Number(simPosMV.value) > maxPos) simPosMV.value = maxPos;

      uiToggle(ImGui, 'Unique Anchor-less Monolith (All Patterns <= Holes)##rc_sim_u', simUniqMV, {
        tone: 'violet',
        maxWidth: getEffectiveAvailWidth(ImGui, 460),
      });

      if (!simUniqMV.value) {
        const runeIdx = Math.max(0, Math.min(RUNESHAPE_RUNE_NAMES.length - 1, Number(simRuneMV.value) || 0));
        uiSliderInt(
          ImGui,
          `Anchor Rune (${getRuneshapeRuneName(runeIdx)})##rc_sim_r`,
          simRuneMV,
          0,
          RUNESHAPE_RUNE_NAMES.length - 1,
          {
            defaultVal: 12,
            tone: 'cyan',
            compact: true,
          }
        );
        uiSliderInt(ImGui, 'Anchor Hole Position##rc_sim_p', simPosMV, 0, Math.max(1, maxPos), {
          defaultVal: 0,
          tone: 'cyan',
          compact: true,
        });
      }

      uiSliderInt(ImGui, 'Area Level##rc_sim_l', simLvlMV, 1, 84, {
        defaultVal: 80,
        tone: 'emerald',
        compact: true,
      });

      const simHoles = Number(simHolesMV.value) || 4;
      const simIsUniq = Boolean(simUniqMV.value);
      const simAnchorIdx = simIsUniq ? -1 : Number(simRuneMV.value) || 0;
      const simAnchorPos = Number(simPosMV.value) || 0;
      const simAreaLvl = Number(simLvlMV.value) || 80;
      const simKey = `${simHoles}|${simIsUniq ? 1 : 0}|${simAnchorIdx}|${simAnchorPos}|${simAreaLvl}|${_priceCacheRev}|${_cfg.jackpotEx}|${_cfg.highEx}|${_cfg.midEx}`;
      let simEval = _simMemoKey === simKey ? _simMemoEval : null;
      if (!simEval) {
        simEval = evaluateMonolithOffers(
          {
            resolved: true,
            holeCount: simHoles,
            anchorIdx: simAnchorIdx,
            anchorPos: simAnchorPos,
            isUnique: simIsUniq,
          },
          simAreaLvl,
          _cfg
        );
        _simMemoKey = simKey;
        _simMemoEval = simEval;
      }

      sectionHeader(ImGui, `Predicted Offers (${simEval.offers.length})`);
      if (simEval.offers.length === 0) {
        uiEmptyState(ImGui, 'No Recipes Match', 'Adjust Hole Count, Anchor Rune, Anchor Position or Area Level.');
        return;
      }

      const embeddedSim = isEmbeddedWindowMode();
      const renderSimOffers = (maxCount) => {
        const narrowSim = embeddedSim || getEffectiveAvailWidth(ImGui, 460) < 460;
        const limit = Math.min(simEval.offers.length, maxCount);
        for (let i = 0; i < limit; i++) {
          const o = simEval.offers[i];
          ImGui.pushID(`rc_${i}`);
          try {
            const nameCol = o.tier === 'jackpot' ? PALETTE.gold : PALETTE.textPrimary;
            if (narrowSim) {
              uiWrappedText(ImGui, `${o.count}x ${o.name}`, nameCol);
            } else {
              ImGui.textColored(nameCol, escImGui(`${o.count}x ${o.name}`));
              ImGui.sameLine(0, 8);
            }
            statusBadge(ImGui, `${o.size}H`, o.size >= 5 ? 'gold' : 'info');
            if (o.totalEx > 0) {
              ImGui.sameLine(0, 8);
              const simValTag =
                o.inputCostEx > 0 ? `${formatPriceTag(o.netEx, divRate)} net` : formatPriceTag(o.totalEx, divRate);
              ImGui.textColored(
                o.inputCostEx > 0 && o.netEx < 0 ? PALETTE.amber : PALETTE.emerald,
                escImGui(simValTag)
              );
            }
            uiWrappedText(ImGui, `  Runes: ${o.runeText}`, PALETTE.textMuted);
          } finally {
            ImGui.popID();
          }
        }
      };
      if (embeddedSim) {
        const cap = _simShowAll ? 40 : 18;
        renderSimOffers(cap);
        if (simEval.offers.length > cap) {
          if (
            uiButton(ImGui, `Show All (${Math.min(40, simEval.offers.length)})##rc_sim_all`, {
              variant: 'ghost',
              compact: true,
            })
          ) {
            _simShowAll = true;
          }
        }
      } else {
        withChild(ImGui, 'rc_sim_results', 0, 195, ImGui.ChildFlags?.Border ?? 1, 0, () => renderSimOffers(40));
      }
    }
  );
}

function drawAugmentsBrowserTab(divRate) {
  const searchMV = getPersistentMV(ImGui, 'rc_aug_search', '');
  const typeMV = getPersistentMV(ImGui, 'rc_aug_type', 'All');

  withCard(
    ImGui,
    'rc_aug_card',
    { tone: 'violet', title: `PoE2 1.0 Socketable Augments (${AUGMENT_CATALOG_COUNT})` },
    () => {
      uiSearchBox(ImGui, '##rc_aug_q', searchMV, 'Search Rune, Soul Core, Idol, stat or slot...');

      const pickedType = uiChipGroup(ImGui, 'rc_type_chips', TYPE_CHIPS, String(typeMV.value || 'All'), {
        label: 'Type:',
        height: 21,
      });
      if (pickedType.changed && pickedType.selected) typeMV.value = pickedType.selected;

      const augQ = String(searchMV.value || '');
      const augType = String(typeMV.value || 'All');
      const augKey = `${augQ}|${augType}|${_priceCacheRev}`;
      if (_augMemoKey !== augKey) {
        const rawRes = searchAugments(augQ, augType, 80);
        _augMemoRows = rawRes.map((a) => ({ a, ex: lookupItemExaltPrice(a.name) }));
        _augMemoKey = augKey;
        _augShowLimit = 25;
      }
      const results = _augMemoRows;
      sectionHeader(ImGui, `Matches (${results.length})`);
      uiHelpMarker(ImGui, 'All 318 PoE2 1.0 Runes, Soul Cores, Idols & socketables with live market values.', {
        sameLine: true,
      });

      if (results.length === 0) {
        uiEmptyState(
          ImGui,
          'No Matching Augments',
          'Clear or broaden your search query to browse all 318 socketables.'
        );
        return;
      }

      const embeddedAug = isEmbeddedWindowMode();
      const renderAugRows = (maxRows) => {
        const augAvailW = getEffectiveAvailWidth(ImGui, 420);
        const compactAug = embeddedAug || augAvailW < 480;
        const limit = Math.min(results.length, maxRows);
        for (let i = 0; i < limit; i++) {
          const { a, ex } = results[i];
          ImGui.pushID(`rc_${i}`);
          try {
            const shownName = compactAug ? fitTextToWidth(ImGui, a.name, Math.max(120, augAvailW - 12)) : a.name;
            ImGui.textColored(PALETTE.gold, escImGui(shownName));
            if (!compactAug) ImGui.sameLine(0, 8);
            statusBadge(ImGui, a.typeId, a.typeId === 'AbyssalEye' ? 'err' : a.typeId === 'SoulCore' ? 'info' : 'ok');
            if (a.reqLevel > 0) {
              ImGui.sameLine(0, 6);
              ImGui.textColored(PALETTE.textMuted, `Lv ${a.reqLevel}`);
            }
            if (ex > 0) {
              ImGui.sameLine(0, 8);
              ImGui.textColored(PALETTE.emerald, escImGui(formatPriceTag(ex, divRate)));
            }
            for (let s = 0; s < a.slots.length; s++) {
              uiWrappedText(ImGui, `  [${a.slots[s].slot}] ${a.slots[s].text}`, PALETTE.textSecondary);
            }
            gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 2 });
          } finally {
            ImGui.popID();
          }
        }
      };
      if (embeddedAug) {
        renderAugRows(_augShowLimit);
        if (results.length > _augShowLimit) {
          if (
            uiButton(ImGui, `Show More (+25) [${_augShowLimit}/${results.length}]##rc_aug_more`, {
              variant: 'secondary',
              tone: 'violet',
              compact: true,
            })
          ) {
            _augShowLimit += 25;
          }
        }
      } else {
        withChild(ImGui, 'rc_aug_list', 0, 340, ImGui.ChildFlags?.Border ?? 1, 0, () => renderAugRows(results.length));
      }
    }
  );
}

function onEnable() {
  ensureInit();
}

function onDisable() {
  resetRunecraftAreaState();
  try {
    if (!_store.hadLoadError()) _store.flush(true);
  } catch (_) {}
}

function onTick() {
  ensureInit();
  if (POE2Cache.inLoadingTransition || !isRunecraftAreaLoaded()) return;
  const api = POE2Cache.getRawPOE2?.() || poe2 || null;
  if (api && !isInGameMemorySafe(api)) return;
  const now = Date.now();
  if (_cfg.overlayEnabled !== false) {
    scanLiveRuneshapePanel(now);
  } else if (_panelOpen || _liveRows.length > 0) {
    _panelOpen = false;
    _liveRows = [];
  }
  if (_cfg.monolithWorldOverlay !== false) {
    scanLiveMonoliths(now);
  } else if (_liveMonoliths.length > 0) {
    _liveMonoliths = [];
  }
}

export function findBestLiveRow(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  let best = rows[0];
  let bestVal = Number(best?.totalEx) || 0;
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const v = Number(r?.totalEx) || 0;
    if (v > bestVal) {
      best = r;
      bestVal = v;
    }
  }
  return best || null;
}

const _rcProjScratch = { x: 0, y: 0, visible: false };
const _rcP0 = { x: 0, y: 0 };
const _rcP1 = { x: 0, y: 0 };
const RC_MONO_BG_U32 = colorToU32(0.05, 0.06, 0.09, 0.88);
const RC_MONO_JACKPOT_U32 = colorToU32(0.95, 0.78, 0.22, 0.95);
const RC_MONO_HIGH_U32 = colorToU32(0.28, 0.85, 0.52, 0.9);
const RC_MONO_STD_U32 = colorToU32(0.45, 0.72, 0.95, 0.85);
const RC_BANNER_BG_U32 = colorToU32(0.06, 0.07, 0.1, 0.9);
const RC_BANNER_BORDER_U32 = colorToU32(0.92, 0.74, 0.25, 0.92);
const RC_BANNER_TEXT_U32 = colorToU32(0.98, 0.85, 0.38, 1.0);

export function drawRuneshapeRowOverlays(dl, api, rows = _liveRows, divRate = getDivineExaltRate()) {
  if (!dl || !api || typeof api.getUiElementRectByAddress !== 'function') return 0;
  if (!Array.isArray(rows) || rows.length === 0) return 0;
  const best = findBestLiveRow(rows);
  let painted = 0;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row || !isUserPtr(row.rowAddr)) continue;
    let rect;
    try {
      rect = api.getUiElementRectByAddress(row.rowAddr);
    } catch (_) {
      rect = null;
    }
    if (!rect || rect.isVisible === false || !(rect.width > 12) || !(rect.height > 8)) continue;

    const isBest = Boolean(best && row === best && row.totalEx > 0);
    const col =
      isBest || row.tier === 'jackpot' ? RC_MONO_JACKPOT_U32 : row.tier === 'high' ? RC_MONO_HIGH_U32 : RC_MONO_STD_U32;
    const priceStr = formatPriceTag(row.totalEx, divRate);
    const netStr =
      row.inputCostEx > 0 && row.totalEx > 0
        ? ` (${row.netProfitEx >= 0 ? '+' : ''}${Math.round(row.netProfitEx)} net)`
        : '';
    const pillText = `${isBest ? '#1 BEST ' : ''}${priceStr}${netStr}`;
    const pillW = Math.max(66, pillText.length * 6.8 + 14);
    const pillH = Math.max(18, Math.min(24, rect.height));
    let px0 = rect.x + rect.width + 6;
    if (typeof ImGui !== 'undefined' && typeof ImGui.getMainViewport === 'function') {
      const vp = ImGui.getMainViewport();
      const vpRight = (Number(vp?.workPos?.x) || 0) + (Number(vp?.workSize?.x) || 0);
      if (vpRight > 0 && px0 + pillW + 4 > vpRight) {
        px0 = Math.max(4, vpRight - pillW - 4);
      }
    }
    const py0 = rect.y + Math.max(0, (rect.height - pillH) * 0.5);

    if (isBest && typeof dl.addRect === 'function') {
      _rcP0.x = rect.x;
      _rcP0.y = rect.y;
      _rcP1.x = rect.x + rect.width;
      _rcP1.y = rect.y + rect.height;
      dl.addRect(_rcP0, _rcP1, RC_MONO_JACKPOT_U32, 4, 0, 2.0);
    }

    _rcP0.x = px0;
    _rcP0.y = py0;
    _rcP1.x = px0 + pillW;
    _rcP1.y = py0 + pillH;
    dl.addRectFilled(_rcP0, _rcP1, RC_MONO_BG_U32, 4);
    if (typeof dl.addRect === 'function') {
      dl.addRect(_rcP0, _rcP1, col, 4, 0, isBest ? 1.6 : 1.0);
    }
    _rcP0.x = px0 + 7;
    _rcP0.y = py0 + Math.max(2, (pillH - 13) * 0.5);
    dl.addText(rawDrawText(pillText), _rcP0, col);
    painted++;
  }
  return painted;
}

function onDraw() {
  ensureInit();
  if (POE2Cache.inLoadingTransition || !isRunecraftAreaLoaded()) return;
  const api = POE2Cache.getRawPOE2?.() || poe2 || null;
  if (api && !isInGameMemorySafe(api)) return;
  const hasMonoliths = _cfg.monolithWorldOverlay !== false && _liveMonoliths.length > 0;
  const hasPanel = _cfg.overlayEnabled !== false && _panelOpen && _liveRows.length > 0;
  if (!hasMonoliths && !hasPanel) return;
  if (typeof ImGui === 'undefined' || typeof ImGui.getForegroundDrawList !== 'function') return;
  const dl = ImGui.getForegroundDrawList();
  if (!dl || typeof dl.addRectFilled !== 'function' || typeof dl.addText !== 'function') return;
  const divRate = getDivineExaltRate();

  const dispW = Number(ImGui?.io?.displaySize?.x) > 0 ? Number(ImGui.io.displaySize.x) : 3840;
  const dispH = Number(ImGui?.io?.displaySize?.y) > 0 ? Number(ImGui.io.displaySize.y) : 2160;
  if (_cfg.monolithWorldOverlay !== false && _liveMonoliths.length > 0) {
    const hasMatrix =
      typeof POE2Cache.getVerifiedProjectionMatrix === 'function' &&
      typeof POE2Cache.projectWorldToScreen === 'function' &&
      Boolean(POE2Cache.getVerifiedProjectionMatrix());
    const canNativeProject = Boolean(api && typeof api.worldToScreen === 'function');
    if (hasMatrix || canNativeProject) {
      for (let i = 0; i < _liveMonoliths.length; i++) {
        const m = _liveMonoliths[i];
        if (!m || m.collected || !Number.isFinite(m.worldX) || !Number.isFinite(m.worldY)) continue;
        const wz = Number.isFinite(m.worldZ) ? m.worldZ : 0;
        const scr = hasMatrix
          ? POE2Cache.projectWorldToScreen(m.worldX, m.worldY, wz, _rcProjScratch)
          : api.worldToScreen(m.worldX, m.worldY, wz);
        if (!scr || scr.visible === false || !Number.isFinite(scr.x) || !Number.isFinite(scr.y)) continue;
        if (scr.x < -80 || scr.y < -40 || scr.x > dispW + 80 || scr.y > dispH + 40) continue;
        const bestLabel = m.topOffer
          ? `${m.topOffer.count}x ${m.topOffer.name}${m.topEx > 0 ? ` (${formatPriceTag(m.topEx, divRate)})` : ''}`
          : `${m.offerCount} offers`;
        const tag = `[${m.holeCount}H ${m.anchorName}] ${bestLabel}`;
        const bw = Math.max(130, tag.length * 6.8 + 16);
        const bx = scr.x - bw * 0.5;
        const by = scr.y - 44;
        const border =
          m.topTier === 'jackpot' ? RC_MONO_JACKPOT_U32 : m.topTier === 'high' ? RC_MONO_HIGH_U32 : RC_MONO_STD_U32;
        _rcP0.x = bx;
        _rcP0.y = by;
        _rcP1.x = bx + bw;
        _rcP1.y = by + 20;
        dl.addRectFilled(_rcP0, _rcP1, RC_MONO_BG_U32, 4);
        if (typeof dl.addRect === 'function') {
          dl.addRect(_rcP0, _rcP1, border, 4, 0, 1.2);
        }
        _rcP0.x = bx + 8;
        _rcP0.y = by + 3;
        dl.addText(rawDrawText(tag), _rcP0, border);
      }
    }
  }

  if (_cfg.overlayEnabled === false || !_panelOpen || _liveRows.length === 0) return;
  drawRuneshapeRowOverlays(dl, api, _liveRows, divRate);
  const best = findBestLiveRow(_liveRows);
  if (!best || !_cfg.showBestBanner) return;
  const label = `BEST RUNESHAPE: ${best.count}x ${best.name} (${formatPriceTag(best.totalEx, divRate)})`;
  const w = Math.max(220, label.length * 7.2 + 20);
  const slot = reserveHudSlot(ImGui, 'top_left', 'runecraft_best_offer', w, 24);
  const x = slot.x;
  const y = slot.y;
  _rcP0.x = x;
  _rcP0.y = y;
  _rcP1.x = x + w;
  _rcP1.y = y + 24;
  dl.addRectFilled(_rcP0, _rcP1, RC_BANNER_BG_U32, 5);
  if (typeof dl.addRect === 'function') {
    dl.addRect(_rcP0, _rcP1, RC_BANNER_BORDER_U32, 5, 0, 1.4);
  }
  _rcP0.x = x + 10;
  _rcP0.y = y + 5;
  dl.addText(rawDrawText(label), _rcP0, RC_BANNER_TEXT_U32);
}

function onDrawUI() {
  if (typeof Plugins !== 'undefined' && typeof Plugins.isUiVisible === 'function' && !Plugins.isUiVisible()) return;
  ensureInit();
  loadPriceCache(false);

  const winSize = { x: 600, y: 660 };
  const clampedPos = clampWindowToViewport(ImGui, { x: 180, y: 40 }, winSize, 8);
  setStandaloneWindowHints(ImGui, { size: winSize, pos: clampedPos, cond: ImGui.Cond?.FirstUseEver ?? 4 });

  const divRate = getDivineExaltRate();

  withTheme(ImGui, () => {
    withWindow(ImGui, 'Runecraft & Augment Studio', null, ImGui.WindowFlags.None, () => {
      if (!isEmbeddedWindowMode()) {
        gradientHeaderBar(ImGui, 'Runecraft & Augment Studio', {
          tone: _panelOpen ? 'ok' : 'violet',
          badge: _panelOpen ? `${_liveRows.length} ROWS` : `${AUGMENT_CATALOG_COUNT} AUGS`,
          badgeTone: _panelOpen ? 'ok' : 'info',
          subtitle: `PoE2 1.0 Runeshape Pricer & Socketable Catalog | 1 Div = ${Math.round(divRate)} Ex`,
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

      const best = findBestLiveRow(_liveRows);
      uiKpiStrip(ImGui, 'rc_kpi', [
        { label: 'Panel', value: _panelOpen ? 'OPEN' : 'IDLE', tone: _panelOpen ? 'emerald' : 'muted' },
        { label: 'Rows', value: String(_liveRows.length), tone: 'cyan' },
        { label: 'Top Value', value: best ? formatPriceTag(best.totalEx, divRate) : '--', tone: 'gold' },
        { label: 'Augments', value: String(AUGMENT_CATALOG_COUNT), tone: 'violet' },
      ]);

      const tabMV = getPersistentMV(ImGui, 'rc_tab', 0);
      const activeTab = segmentedTabs(
        ImGui,
        'RunecraftTabs',
        [
          { label: 'Runeshape Pricer', badge: _liveRows.length > 0 ? _liveRows.length : undefined },
          { label: 'Monolith Radar', badge: _liveMonoliths.length > 0 ? _liveMonoliths.length : undefined },
          { label: 'Augment Browser (318)' },
        ],
        tabMV,
        { tone: 'violet' }
      );
      gradientDivider(ImGui, { tone: 'violet', thickness: 1.5, spacingY: 5 });

      if (activeTab === 0) {
        drawLivePanelTab(divRate);
      } else if (activeTab === 1) {
        drawMonolithRadarTab(divRate);
      } else {
        drawAugmentsBrowserTab(divRate);
      }
    });
  });
}

export const runecraftHelperPlugin = {
  onEnable,
  onDisable,
  onTick,
  onDraw,
  onDrawUI,
};

export default runecraftHelperPlugin;
