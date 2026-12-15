import { POE2Cache } from './poe2_cache.js';
import { Settings, coerceScalarToDefaultType } from './Settings.js';
import { getGameUi, findControlByName, isInGameMemorySafe } from './core/offsets.js';
import {
  isEmbeddedWindowMode,
  hasSuiteModule,
  isSuiteModuleEnabled,
  consumePendingSuiteModuleTab,
  onSessionReset,
} from './core/unified_menu_host.js';
import {
  INV,
  POE2_PLAYER_INVENTORY_COUNT,
  buildOccupancyFromInv,
  readInventory,
  getStashTabs,
  moveByHandle,
  requestStashTab,
  unloadedTabs,
  hasCursorItem,
  recoverCursorToBackpack,
  isSafeDepositTab,
} from './inventory.js';
import { createSafeStore } from './core/safe_store.js';
import { bindStashRunImpl } from './core/session/stash_run.js';
import {
  INV_COLS,
  INV_ROWS,
  isItemInLockedCell,
  renderLockedSlotsGrid,
  getLockedCellCount,
  lockColumn,
  clearAllLockedCells,
  isTransferAbortRequested,
  getSharedStashMoveDelayMs,
  setSharedStashMoveDelayMs,
} from './core/inventory_locks.js';
import { isNonMapArea } from './generated/world_areas_db.js';
import {
  isTabletItem,
  isLogbookItem,
  isCharmItem,
  classifyAugment,
  getWaystoneTier,
  WAYSTONE_CLASSES,
  TABLET_CLASSES,
  SANCTUM_COIN_CLASSES,
  INCURSION_LIMB_CLASSES,
} from './generated/item_taxonomy.js';
import { resolveUniqueByArtKey } from './generated/poe2_uniques_index.js';
import {
  PALETTE,
  escImGui,
  rawDrawText,
  fitTextToWidth,
  getCachedMV,
  getEffectiveAvailWidth,
  withTheme,
  withWindow,
  setStandaloneWindowHints,
  withChild,
  withTable,
  withCombo,
  statusBadge,
  progressMeter,
  dockButton,
  uiButton,
  uiConfirmButton,
  uiToggle,
  uiSliderInt,
  uiSearchBox,
  uiTextInput,
  uiSpinner,
  uiKpiStrip,
  uiChipGroup,
  uiStackedBar,
  uiSortableTableHeader,
  uiHelpMarker,
  uiTooltip,
  uiWrappedText,
  uiEmptyState,
  segmentedTabs,
  gradientDivider,
  gradientHeaderBar,
  withCard,
  pushToast,
} from './core/imgui_theme.js';

const PLUGIN_NAME = 'stash_sorter';
const DATA_FILE = '../../data/stash_sorter.json';
const VERIFY_POLL_MS = 160;
const VERIFY_TIMEOUT_MS = 800;
const TAB_LOAD_WAIT_MS = 650;
const MAX_TAB_LOAD_RETRIES = 4;
const MAX_CONSECUTIVE_FAILURES = 3;
const MAX_BAG_READ_DEFERS = 3;
const LOAD_DELAY = 450;

const _cellStateGrid = [];
for (let y = 0; y < INV_ROWS; y++) {
  _cellStateGrid.push(new Array(INV_COLS).fill(''));
}

let _activeTabIdx = 0;
let _moveDelayMs = 300;
let _quoteCurrency = 'c';
let _stashSearchQuery = '';
let _fLabelVal = '';
let _fPathVal = '';
let _fNameVal = '';
let _fMinEvVal = 0;
let _unsubAreaChange = null;

const _searchSortState = { colIdx: 3, colId: 'ev', asc: false };

export function defaultRules() {
  return [
    {
      id: 5,
      label: 'High-EV Sales (>= 10c)',
      tab: 'Sales',
      tabId: null,
      enabled: false,
      pathContains: [],
      nameContains: [],
      minRarity: -1,
      maxRarity: -1,
      minChaosEv: 10,
    },
    {
      id: 1,
      label: 'Skill / Support / Uncut Gems',
      tab: 'Gem',
      tabId: null,
      enabled: true,
      pathContains: ['/Gem/', '/Gems/', 'SkillGem', 'SupportGem', 'Uncut'],
      nameContains: [],
      minRarity: -1,
      maxRarity: -1,
      minChaosEv: 0,
    },
    {
      id: 2,
      label: 'Currency, Cores, Runes, Liquids & Bones',
      tab: 'Currency',
      tabId: null,
      enabled: true,
      pathContains: [
        '/Currency/',
        '/SoulCores/',
        '/Augments/',
        '/Expedition/',
        '/Pinnacle/',
        'VaultKey',
        '/AssassinCoins/',
        '/Brequel/',
        '/Incursion/',
        'DeliriumLiquid',
        'CurrencyDistilled',
        'LiquidIre',
        'LiquidGuilt',
        'LiquidGreed',
        'LiquidParanoia',
        'LiquidEnvy',
        'LiquidDisgust',
        'LiquidDespair',
        'LiquidFear',
        'LiquidSuffering',
        'LiquidIsolation',
        'Jawbone',
        'GnawedRib',
        'PreservedRib',
        'AncientRib',
        'AbyssalRib',
        'Collarbone',
        'Cranium',
        'Vertebrae',
        'AbyssalEye',
        'Idol',
        'CongealedMist',
        'AugmentAnoint',
        'SacredBloom',
        'Rune',
      ],
      nameContains: [],
      minRarity: -1,
      maxRarity: -1,
      minChaosEv: 0,
    },
    {
      id: 7,
      label: 'Map Fragments & Breachstones',
      tab: 'Fragment',
      tabId: null,
      enabled: false,
      pathContains: [
        '/MapFragments/',
        'Breachstone',
        'AtlasCurrency',
        'Simulacrum',
        'PinnacleKey',
        'DeadlyFate',
        'VictoriousFate',
        'CowardlyFate',
        'UltimatumFate',
      ],
      nameContains: [],
      minRarity: -1,
      maxRarity: -1,
      minChaosEv: 0,
    },
    {
      id: 3,
      label: 'Precursor Tablets',
      tab: 'Tablets',
      tabId: null,
      enabled: false,
      pathContains: ['/TowerAugment/', 'TowerAugmentation', 'PrecursorTablet'],
      nameContains: [],
      minRarity: -1,
      maxRarity: -1,
      minChaosEv: 0,
    },
    {
      id: 4,
      label: 'Trial Items & Relics',
      tab: 'Sanctum',
      tabId: null,
      enabled: false,
      pathContains: ['/Sanctum/', '/Ultimatum/', '/Relics/', 'ItemisedSanctum'],
      nameContains: [],
      minRarity: -1,
      maxRarity: -1,
      minChaosEv: 0,
    },
    {
      id: 6,
      label: 'Waystones',
      tab: 'Maps',
      tabId: null,
      enabled: false,
      pathContains: ['Waystone', '/Maps/', 'MapKey'],
      nameContains: [],
      minRarity: -1,
      maxRarity: -1,
      minChaosEv: 0,
    },
  ];
}

const safeStore = createSafeStore({
  path: DATA_FILE,
  defaults: {
    rules: [],
    index: {},
    useTabTypeAffinity: true,
    highEvHoistedV2: true,
    moveDelayMs: 300,
    quoteCurrency: 'c',
  },
  debounceMs: 500,
  validate: (v) => {
    const out = v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    if (!Array.isArray(out.rules)) out.rules = [];
    if (!out.index || typeof out.index !== 'object' || Array.isArray(out.index)) out.index = {};
    if (out.useTabTypeAffinity === undefined) out.useTabTypeAffinity = true;
    if (!Number.isFinite(Number(out.moveDelayMs))) out.moveDelayMs = 300;
    if (out.quoteCurrency !== 'c' && out.quoteCurrency !== 'ex' && out.quoteCurrency !== 'div') {
      out.quoteCurrency = 'c';
    }
    if (typeof out.overflowTabName !== 'string') out.overflowTabName = '';
    out.useTabTypeAffinity = coerceScalarToDefaultType(out.useTabTypeAffinity, true);
    out.highEvHoistedV2 = coerceScalarToDefaultType(out.highEvHoistedV2, true);
    for (const r of out.rules) {
      if (r && typeof r === 'object') r.enabled = coerceScalarToDefaultType(r.enabled, true);
    }
    return out;
  },
});

let storeInitialized = false;
let _indexVersion = 0;

function getStore() {
  const s = safeStore.get();
  if (!storeInitialized) {
    storeInitialized = true;
    const savedDelay = Number(s.moveDelayMs);
    if (Number.isFinite(savedDelay) && savedDelay >= 120 && savedDelay <= 1000) {
      _moveDelayMs = Math.round(savedDelay);
    }
    if (s.quoteCurrency === 'c' || s.quoteCurrency === 'ex' || s.quoteCurrency === 'div') {
      _quoteCurrency = s.quoteCurrency;
    }
    if (!s.rules || s.rules.length === 0) {
      s.rules = defaultRules();
      s.highEvHoistedV2 = true;
      safeStore.markDirty();
    } else if (!s.highEvHoistedV2) {
      const evIdx = s.rules.findIndex((r) => r && r.id === 5 && Number(r.minChaosEv) > 0);
      const catchAllIdx = s.rules.findIndex((r) => r && (r.id === 1 || r.id === 2));
      if (evIdx > 0 && catchAllIdx >= 0 && evIdx > catchAllIdx) {
        const [evRule] = s.rules.splice(evIdx, 1);
        s.rules.unshift(evRule);
      }
      s.highEvHoistedV2 = true;
      safeStore.markDirty();
    }
  }
  return s;
}

const QUOTE_RATES_TTL_MS = 5000;
let _quoteRatesCache = null;

function getQuoteRates(now = Date.now()) {
  if (_quoteRatesCache && now - _quoteRatesCache.ts < QUOTE_RATES_TTL_MS) {
    return _quoteRatesCache;
  }
  const div = Number(POE2Cache.getItemPriceChaos('Divine Orb')) || 0;
  const ex = Number(POE2Cache.getItemPriceChaos('Exalted Orb')) || 0;
  _quoteRatesCache = {
    ts: now,
    div: div > 0 ? div : 120,
    ex: ex > 0 ? ex : 1,
  };
  return _quoteRatesCache;
}

function formatEv(chaosVal) {
  const c = Number(chaosVal) || 0;
  if (c <= 0) return '-';
  const rates = getQuoteRates();
  if (_quoteCurrency === 'div') {
    const d = c / rates.div;
    return d >= 0.05 ? `${d.toFixed(2)}d` : `${c.toFixed(1)}c`;
  }
  if (_quoteCurrency === 'ex') {
    const e = c / rates.ex;
    return `${e.toFixed(1)}ex`;
  }
  return `${c.toFixed(1)}c`;
}

function nextRuleId() {
  const s = getStore();
  let m = 0;
  for (const r of s.rules) if (r && r.id > m) m = r.id;
  return m + 1;
}

function splitCsv(s) {
  return String(s || '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
}

function resolveUniqueDisplayName(it) {
  const raw = String(it?.unique || it?.uniqueName || '').trim();
  if (!raw) return '';
  const resolved = resolveUniqueByArtKey(raw);
  if (Array.isArray(resolved) && resolved.length === 1) return resolved[0];
  return raw;
}

function getItemChaosEv(it) {
  if (!it) return 0;
  const uniqueDisplay = resolveUniqueDisplayName(it);
  const unitEv =
    POE2Cache.getItemPriceChaos({
      uniqueName: uniqueDisplay || it.unique,
      name: uniqueDisplay || it.unique || it.fullName || it.base || it.baseName || it.name,
      baseName: it.base || it.baseName,
    }) || 0;
  return unitEv * Math.max(1, it.stack || it.stackSize || 1);
}

export function ruleMatches(rule, it) {
  if (!rule || !rule.enabled || !it) return false;
  const minEv = Number(rule.minChaosEv || 0);
  const hasCrit =
    (rule.pathContains && rule.pathContains.length > 0) ||
    (rule.nameContains && rule.nameContains.length > 0) ||
    rule.minRarity >= 0 ||
    rule.maxRarity >= 0 ||
    minEv > 0;
  if (!hasCrit) return false;

  const path =
    `${it.path || ''} ${it.itemPath || ''} ${it.metadataPath || ''} ${it.metadata || ''} ${it.itemClass || ''}`.toLowerCase();
  const uniqueDisplay = resolveUniqueDisplayName(it);
  const name =
    `${uniqueDisplay} ${it.unique || ''} ${it.fullName || ''} ${it.base || ''} ${it.baseName || ''} ${it.name || ''}`.toLowerCase();

  if (
    rule.pathContains &&
    rule.pathContains.length > 0 &&
    !rule.pathContains.some((s) => s && path.includes(s.toLowerCase()))
  ) {
    return false;
  }
  if (
    rule.nameContains &&
    rule.nameContains.length > 0 &&
    !rule.nameContains.some((s) => s && name.includes(s.toLowerCase()))
  ) {
    return false;
  }
  if (rule.minRarity >= 0 && (it.rarity || 0) < rule.minRarity) return false;
  if (rule.maxRarity >= 0 && (it.rarity || 0) > rule.maxRarity) return false;
  if (minEv > 0 && getItemChaosEv(it) < minEv) return false;

  return true;
}

function ruleForItem(it) {
  const s = getStore();
  for (let i = 0; i < s.rules.length; i++) {
    const r = s.rules[i];
    if (ruleMatches(r, it)) return r;
  }
  return null;
}

const TAB_TYPE_CODE_MAP = Object.freeze({
  0: 'Normal',
  1: 'Premium',
  2: 'Trade',
  3: 'Currency',
  4: 'Unique',
  5: 'Maps',
  6: 'Divination',
  7: 'Quad',
  8: 'Essence',
  9: 'Fragment',
  10: 'Premium',
  15: 'Delirium',
  16: 'Folder',
  17: 'Flask',
  18: 'Gem',
  19: 'Socketable',
  20: 'Expedition',
  21: 'Ritual',
  22: 'Breach',
  23: 'Abyss',
  24: 'Sanctum',
  25: 'Tablets',
});

const AFFINITY_TONES = Object.freeze({
  Currency: 'gold',
  Fragment: 'violet',
  Maps: 'emerald',
  Tablets: 'cyan',
  Socketable: 'cyan',
  Gem: 'emerald',
  Unique: 'amber',
  Essence: 'info',
  Delirium: 'violet',
  Breach: 'crimson',
  Ritual: 'crimson',
  Expedition: 'cyan',
  Abyss: 'emerald',
  Sanctum: 'gold',
  Flask: 'emerald',
  Quad: 'gold',
  Premium: 'info',
  Trade: 'crimson',
});

export function normalizeTabAffinity(tab) {
  if (!tab) return '';
  const raw = tab.type ?? tab.affinity;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return TAB_TYPE_CODE_MAP[raw] || '';
  }
  if (typeof raw === 'string' && raw.trim()) {
    const s = raw.trim().toLowerCase();
    if (s.includes('trade') || s.includes('merchant')) return 'Trade';
    if (s.includes('folder')) return 'Folder';
    if (s.includes('currency')) return 'Currency';
    if (s.includes('gem')) return 'Gem';
    if (s.includes('delirium')) return 'Delirium';
    if (s.includes('breach')) return 'Breach';
    if (s.includes('ritual')) return 'Ritual';
    if (s.includes('expedition')) return 'Expedition';
    if (s.includes('abyss')) return 'Abyss';
    if (s.includes('essence')) return 'Essence';
    if (s.includes('unique')) return 'Unique';
    if (s.includes('quad')) return 'Quad';
    if (s.includes('premium')) return 'Premium';
    if (s.includes('tablet') || s.includes('toweraugment')) return 'Tablets';
    if (s.includes('socket') || s.includes('rune') || s.includes('soulcore')) return 'Socketable';
    if (s.includes('flask') || s.includes('charm')) return 'Flask';
    if (s.includes('sanctum') || s.includes('trial') || s.includes('relic')) return 'Sanctum';
    if (s.includes('map') || s.includes('waystone')) return 'Maps';
    if (s.includes('fragment')) return 'Fragment';
  }
  return '';
}

const EQUIPPABLE_GEAR_PATH_RX =
  /\/(?:Weapons?|Armours?|Rings?|Amulets?|Belts?|Quivers?|Shields?|Focus|Bucklers?|Jewels?|Talismans?)\//i;
const EQUIPPABLE_GEAR_CLASS_RX =
  /^(?:One\s*Hand|Two\s*Hand|Bow|Crossbow|Wand|Staff|Quarterstaff|Sceptre|Spear|Flail|Trap|Talisman|Claw|Dagger|Sword|Axe|Mace|Helmet|Body\s*Armour|Gloves|Boots|Shield|Focus|Buckler|Quiver|Ring|Amulet|Belt|Jewel|FishingRod)/i;
const EQUIPPABLE_BASE_NAME_RX =
  /\b(?:Ring|Amulet|Belt|Quiver|Helmet|Boots|Gloves|Armour|Shield|Focus|Buckler|Bow|Crossbow|Wand|Staff|Sceptre|Spear|Mace|Sword|Axe|Dagger|Claw|Talisman|Jewel)\b/i;
const SPECIALTY_NON_GEAR_RX =
  /\b(?:Tablet|Waystone|Relic|Barya|Ultimatum|Logbook|Flask|Charm|Rune|Core|Idol|Eye|Essence|Catalyst|Omen|Splinter|Orb|Shard|Fragment|Key|Coin|Artifact|Jawbone|Rib|Collarbone|Cranium|Vertebrae)\b/i;

export function inferItemAffinity(it) {
  if (!it) return '';
  const itemClass = String(it.itemClass || '');
  const taxItem = {
    metadata: it.metadata || it.metadataPath || it.itemPath || it.path || '',
    baseName: it.baseName || it.base || '',
    fullName: it.fullName || it.unique || it.name || '',
    itemClass,
  };
  const hasStructInfo = Boolean(taxItem.metadata || taxItem.baseName);
  const structProbe = `${taxItem.metadata} ${taxItem.baseName} ${itemClass}`;
  const probe = hasStructInfo ? structProbe : `${structProbe} ${taxItem.fullName}`;

  if (TABLET_CLASSES.has(itemClass) || isTabletItem(taxItem)) return 'Tablets';
  if (
    itemClass !== 'MapFragment' &&
    !/(?:Deadly|Victorious|Cowardly)\s*Fate|UltimatumFate/i.test(probe) &&
    (SANCTUM_COIN_CLASSES.has(itemClass) ||
      /\/Sanctum\/|\/Ultimatum\/|\/Relics\/|Djinn Barya|Inscribed Ultimatum/i.test(probe))
  ) {
    return 'Sanctum';
  }
  if ((it.rarity || 0) === 3) return 'Unique';
  if (WAYSTONE_CLASSES.has(itemClass) || getWaystoneTier(taxItem) > 0 || /Waystone|MapKeyTier/i.test(probe)) {
    return 'Maps';
  }
  if (isCharmItem(taxItem) || /\/Flasks?\//i.test(probe)) return 'Flask';

  if (
    EQUIPPABLE_GEAR_PATH_RX.test(taxItem.metadata) ||
    EQUIPPABLE_GEAR_CLASS_RX.test(itemClass) ||
    (taxItem.baseName &&
      EQUIPPABLE_BASE_NAME_RX.test(taxItem.baseName) &&
      !SPECIALTY_NON_GEAR_RX.test(taxItem.baseName))
  ) {
    return '';
  }

  if (/Essence/i.test(probe)) return 'Essence';
  if (
    /Delirium|Affliction|Simulacrum|Distilled|\b(?:Diluted\s*)?Liquid\s*(?:Ire|Guilt|Greed|Paranoia|Envy|Disgust|Despair|Fear|Suffering|Isolation)\b/i.test(
      probe
    )
  ) {
    return 'Delirium';
  }
  if (
    /Breachstone|\/MapFragments?\/|AtlasCurrency|PinnacleKey|MapFragment|Deadly\s*Fate|Victorious\s*Fate|Cowardly\s*Fate|UltimatumFate/i.test(
      probe
    )
  ) {
    return 'Fragment';
  }
  if (/Breach|Catalyst/i.test(probe)) return 'Breach';
  if (
    isLogbookItem(taxItem) ||
    /ExpeditionLogbook|\bLogbook\b|ExpeditionArtifact|ExpeditionSaga|ExoticCoinage|Astragali|BurialMedallion|ScrapMetal/i.test(
      probe
    )
  ) {
    return 'Expedition';
  }
  if (
    /\/Currency\/Abyss|OmenOnAbyss|Abyssal\s*(?:Bone|Rib|Jawbone|Collarbone|Cranium|Vertebrae)|(?:Gnawed|Preserved|Ancient)\s*(?:Jawbone|Rib|Collarbone|Cranium|Vertebrae)\b/i.test(
      probe
    )
  ) {
    return 'Abyss';
  }
  if (/Ritual|Omen|Audience/i.test(probe)) return 'Ritual';
  if (/\/Gems?\/|SkillGem|SupportGem|Uncut/i.test(probe)) return 'Gem';
  if (
    classifyAugment(taxItem) ||
    /\/SoulCores?\/|\bSoul\s*Core\b|\bIdol\b|Abyssal\s*Eye|Congealed\s*Mist|AugmentAnoint/i.test(probe)
  ) {
    return 'Socketable';
  }
  if (INCURSION_LIMB_CLASSES.has(itemClass)) return 'Currency';
  if (/\/Currency\/|VaultKey|Pinnacle|AssassinCoins?|Brequel|Incursion|Sacred\s*Bloom|SacredBloom/i.test(probe)) {
    return 'Currency';
  }
  return '';
}

function candidateAffinitiesForRule(rule, it) {
  const out = [];
  const pushUnique = (a) => {
    if (a && !out.includes(a)) out.push(a);
  };
  const itemAff = inferItemAffinity(it);
  const tag = `${rule?.tab || ''} ${rule?.label || ''}`.toLowerCase();

  if (Number(rule?.minChaosEv) > 0 || /sale|dump|quad|market/i.test(tag)) {
    pushUnique('Quad');
    pushUnique('Premium');
  }
  if (tag.includes('tablet')) pushUnique('Tablets');
  if (tag.includes('map') || tag.includes('waystone')) pushUnique('Maps');
  if (tag.includes('fragment')) pushUnique('Fragment');
  if (tag.includes('sanctum') || tag.includes('trial') || tag.includes('relic')) pushUnique('Sanctum');
  if (tag.includes('socket') || tag.includes('rune') || tag.includes('core')) pushUnique('Socketable');
  if (tag.includes('flask') || tag.includes('charm')) pushUnique('Flask');
  if (tag.includes('essence')) pushUnique('Essence');
  if (tag.includes('delirium')) pushUnique('Delirium');
  if (tag.includes('breach')) pushUnique('Breach');
  if (tag.includes('ritual')) pushUnique('Ritual');
  if (tag.includes('expedition')) pushUnique('Expedition');
  if (tag.includes('abyss')) pushUnique('Abyss');
  if (tag.includes('unique')) pushUnique('Unique');
  if (tag.includes('gem')) pushUnique('Gem');
  if (tag.includes('currency')) {
    if (itemAff && itemAff !== 'Unique') pushUnique(itemAff);
    pushUnique('Currency');
  }
  if (itemAff) {
    pushUnique(itemAff);
    if (itemAff === 'Socketable' || itemAff === 'Abyss') pushUnique('Currency');
    if (itemAff === 'Expedition') pushUnique('Fragment');
  }
  return out;
}

function findTabByAffinities(tabs, affinities) {
  if (!Array.isArray(tabs) || !Array.isArray(affinities)) return null;
  for (let a = 0; a < affinities.length; a++) {
    const want = affinities[a];
    if (!want) continue;
    const hit = tabs.find((t) => t && isSafeDepositTab(t, tabs).safe && normalizeTabAffinity(t) === want);
    if (hit) return hit;
  }
  return null;
}

function findExactTabInSnapshot(tabs, tabName, rejectDuplicateName = true) {
  const needle = String(tabName || '')
    .trim()
    .toLowerCase();
  if (!needle || !Array.isArray(tabs)) return null;
  let match = null;
  for (let i = 0; i < tabs.length; i++) {
    const t = tabs[i];
    if (
      t &&
      String(t.name || '')
        .trim()
        .toLowerCase() === needle
    ) {
      if (!isSafeDepositTab(t, tabs, { rejectDuplicateName }).safe) return null;
      if (match) return null;
      match = t;
    }
  }
  return match;
}

function resolveRuleTab(rule, tabs, it = null) {
  const s = getStore();
  const allowAffinity = s.useTabTypeAffinity !== false;

  if (rule) {
    const isPinned = rule.tabId != null || rule.tabKey != null;

    if (allowAffinity && !isPinned && String(rule.tab || '').toLowerCase() === 'currency') {
      const subAff = inferItemAffinity(it);
      if (
        subAff === 'Essence' ||
        subAff === 'Delirium' ||
        subAff === 'Breach' ||
        subAff === 'Ritual' ||
        subAff === 'Socketable' ||
        subAff === 'Fragment' ||
        subAff === 'Expedition' ||
        subAff === 'Abyss'
      ) {
        const subTab = findTabByAffinities(tabs, [subAff]);
        if (subTab) {
          const aff = normalizeTabAffinity(subTab) || subAff;
          return {
            tabId: subTab.tabId,
            tabInvId: subTab.invId ?? null,
            tabName: subTab.name || subAff,
            tabAffinity: aff,
            viaAffinity: subAff,
          };
        }
      }
    }

    if (rule.tabKey != null) {
      const byKey = tabs.find((t) => t && getTabIndexKey(t) === rule.tabKey);
      if (byKey && isSafeDepositTab(byKey, tabs).safe) {
        if (byKey.name && byKey.name !== rule.tab) {
          rule.tab = byKey.name;
          safeStore.markDirty();
        }
        return {
          tabId: byKey.tabId,
          tabInvId: byKey.invId ?? null,
          tabName: byKey.name || rule.tab,
          tabAffinity: normalizeTabAffinity(byKey),
          viaAffinity: '',
        };
      }
    }
    if (rule.tabId != null) {
      const byId = tabs.find((t) => t && t.tabId === rule.tabId);
      if (byId && isSafeDepositTab(byId, tabs).safe) {
        if (byId.name && byId.name !== rule.tab) {
          rule.tab = byId.name;
          rule.tabKey = getTabIndexKey(byId);
          safeStore.markDirty();
        }
        return {
          tabId: byId.tabId,
          tabInvId: byId.invId ?? null,
          tabName: byId.name || rule.tab,
          tabAffinity: normalizeTabAffinity(byId),
          viaAffinity: '',
        };
      }
    }
    const exactTab = findExactTabInSnapshot(tabs, rule.tab, !isPinned);
    if (exactTab && exactTab.tabId != null) {
      return {
        tabId: exactTab.tabId,
        tabInvId: exactTab.invId ?? null,
        tabName: exactTab.name || rule.tab,
        tabAffinity: normalizeTabAffinity(exactTab),
        viaAffinity: '',
      };
    }

    if (isPinned) {
      return null;
    }

    if (allowAffinity) {
      const candidates = candidateAffinitiesForRule(rule, it);
      const affTab = findTabByAffinities(tabs, candidates);
      if (affTab) {
        const aff = normalizeTabAffinity(affTab);
        return {
          tabId: affTab.tabId,
          tabInvId: affTab.invId ?? null,
          tabName: affTab.name || aff,
          tabAffinity: aff,
          viaAffinity: aff,
        };
      }
    }
    return null;
  }

  if (allowAffinity && it) {
    const itemAff = inferItemAffinity(it);
    if (itemAff) {
      const affTab = findTabByAffinities(tabs, itemAff === 'Socketable' ? ['Socketable', 'Currency'] : [itemAff]);
      if (affTab) {
        const aff = normalizeTabAffinity(affTab) || itemAff;
        return {
          tabId: affTab.tabId,
          tabInvId: affTab.invId ?? null,
          tabName: affTab.name || aff,
          tabAffinity: aff,
          viaAffinity: aff,
        };
      }
    }
  }
  return null;
}

let _visInvCacheAt = 0;
let _visInvStashOpen = false;

function isSafeStashArea() {
  const area = POE2Cache.getAreaInfo();
  if (!area || (!area.areaId && !area.name && !area.areaName)) return false;
  return isNonMapArea(area);
}

function isInGameState() {
  const api = POE2Cache.getRawPOE2();
  if (POE2Cache.inLoadingTransition || !isInGameMemorySafe(api)) return false;
  const area = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  if (area && area.isLoaded === false) return false;
  return true;
}

function isStashPanelOpen(tabs) {
  if (!isInGameState()) return false;
  if (!Array.isArray(tabs) || tabs.length === 0) return false;
  const hasExplicitVis = tabs.some((t) => t && typeof t.isVisible === 'boolean');
  if (hasExplicitVis) {
    if (tabs.some((t) => t && t.isVisible === true)) return true;
  }
  const api = POE2Cache.getRawPOE2();
  if (typeof api?.getVisibleInventories === 'function') {
    const now = Date.now();
    if (now - _visInvCacheAt >= 250) {
      _visInvCacheAt = now;
      _visInvStashOpen = false;
      try {
        const vis = api.getVisibleInventories({ includeHidden: false }) || [];
        const tabInvIds = new Set();
        for (let i = 0; i < tabs.length; i++) {
          if (tabs[i]?.invId != null) tabInvIds.add(tabs[i].invId);
        }
        _visInvStashOpen = vis.some(
          (v) =>
            v && v.isVisible !== false && (v.inventoryId > POE2_PLAYER_INVENTORY_COUNT || tabInvIds.has(v.inventoryId))
        );
        if (!_visInvStashOpen) {
          const uiRoot = getGameUi(api);
          if (uiRoot) {
            _visInvStashOpen = Boolean(
              findControlByName(api, uiRoot, /StashWindow|StashPanel|StashTab/i, { visibleOnly: true, maxNodes: 320 })
            );
          }
        }
      } catch (_) {
        _visInvStashOpen = false;
      }
    }
    return _visInvStashOpen;
  }
  return !hasExplicitVis;
}

let _stashCursorRecoverAt = 0;
let _stashCursorRecoverTries = 0;

export function getTabIndexKey(tab) {
  if (!tab) return '';
  if (tab.id != null && tab.id !== '') return String(tab.id);
  if (tab.invId != null && tab.invId > 0) return `inv:${tab.invId}`;
  if (tab.tabId != null) return `tab:${tab.tabId}`;
  return String(tab.name || '');
}

export function computeItemsFingerprint(items) {
  if (!Array.isArray(items) || items.length === 0) return '';
  let h = 0x811c9dc5 | 0;
  const mix = (v) => {
    h ^= Number(v) | 0;
    h = Math.imul(h, 0x01000193);
  };
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!it) {
      mix(-1);
      continue;
    }
    mix(it.handle ?? 0);
    mix(it.stack ?? 0);
    mix(it.x ?? 0);
    mix(it.y ?? 0);
  }
  mix(items.length);
  return `${items.length}:${(h >>> 0).toString(16)}`;
}

export function pruneStaleIndexEntries(index, tabs) {
  if (!index || !Array.isArray(tabs) || tabs.length === 0) return 0;
  const liveKeys = new Set();
  const liveTabIds = new Set();
  for (let i = 0; i < tabs.length; i++) {
    const t = tabs[i];
    if (!t) continue;
    const k = getTabIndexKey(t);
    if (k) liveKeys.add(k);
    if (t.tabId != null) liveTabIds.add(t.tabId);
  }
  let n = 0;
  for (const key of Object.keys(index)) {
    const e = index[key];
    if (liveKeys.has(key)) continue;
    if (e && e.tabId != null && liveTabIds.has(e.tabId)) continue;
    delete index[key];
    n++;
  }
  return n;
}

let lastIndexTime = 0;
function indexLoadedTabs(forceFromUi = false) {
  if (!isInGameState()) return;
  if (!forceFromUi && !isSafeStashArea()) return;
  const now = Date.now();
  if (now - lastIndexTime < 1500) return;
  lastIndexTime = now;

  const s = getStore();
  const tabs = getStashTabs();
  if (!Array.isArray(tabs) || tabs.length === 0) return;
  let dirty = pruneStaleIndexEntries(s.index, tabs) > 0;

  for (let i = 0; i < tabs.length; i++) {
    const t = tabs[i];
    if (!t || !t.loaded || t.tabId == null) continue;
    const inv = readInventory(t.invId);
    if (!inv) continue;

    const tabKey = getTabIndexKey(t);
    if (!tabKey) continue;

    for (const existingKey of Object.keys(s.index)) {
      if (existingKey === tabKey) continue;
      const oldEntry = s.index[existingKey];
      if (!oldEntry) continue;
      if ((t.invId != null && oldEntry.invId === t.invId) || (t.tabId != null && oldEntry.tabId === t.tabId)) {
        delete s.index[existingKey];
        dirty = true;
      }
    }

    const fp = computeItemsFingerprint(inv.items);
    const prev = s.index[tabKey];

    if (prev && prev.fingerprint === fp && prev.tabId === t.tabId && prev.name === t.name) {
      prev.updated = now;
      continue;
    }

    s.index[tabKey] = {
      id: t.id ?? null,
      tabKey,
      name: t.name || `Tab ${t.tabId}`,
      tabId: t.tabId,
      invId: t.invId,
      affinity: normalizeTabAffinity(t),
      count: inv.items.length,
      fingerprint: fp,
      updated: now,
      items: inv.items.map((it) => ({
        name: resolveUniqueDisplayName(it) || it.unique || it.base,
        base: it.base,
        unique: it.unique,
        path: it.path,
        itemClass: it.itemClass || '',
        rarity: it.rarity,
        stack: it.stack,
        w: it.baseGridWidth ?? it.w,
        h: it.baseGridHeight ?? it.h,
        x: it.x,
        y: it.y,
        handle: it.handle,
      })),
    };
    dirty = true;
  }

  if (dirty) {
    _indexVersion++;
    safeStore.markDirty();
  }
}

let depositQueue = [];
let lastMoveTime = 0;
let depositLog = [];
let depositActive = false;
let pendingVerifies = [];
let depositTotalJobs = 0;
let depositVerifiedOk = 0;
let depositFailedCount = 0;
let depositDeferredCount = 0;
let consecutiveFailures = 0;
let depositCompletionPending = false;
const deferredTabIds = new Set();

function releaseStashLocks() {
  if (typeof POE2Cache.releaseStashTransferLock === 'function') {
    POE2Cache.releaseStashTransferLock(PLUGIN_NAME);
  }
  POE2Cache.releaseInteraction(PLUGIN_NAME);
}

export function verifyDepositMove(prevStack, handle, currentInvItems) {
  if (!Array.isArray(currentInvItems)) return false;
  const cur = currentInvItems.find((it) => it && it.handle === handle);
  if (!cur) return true;
  const curStack = Math.max(1, Number(cur.stack ?? cur.stackSize ?? 1) || 1);
  const basePrev = Math.max(1, Number(prevStack) || 1);
  if (curStack < basePrev) return true;
  return false;
}

export function resolveOverflowDumpTab(tabs, excludeTabId, overflowTabName = '') {
  const want = String(overflowTabName || '')
    .trim()
    .toLowerCase();
  if (!want || !Array.isArray(tabs)) return null;
  for (let i = 0; i < tabs.length; i++) {
    const t = tabs[i];
    if (!t || t.tabId == null || t.tabId === excludeTabId) continue;
    if (
      String(t.name || '')
        .trim()
        .toLowerCase() !== want
    )
      continue;
    if (!isSafeDepositTab(t, tabs).safe) continue;
    return t;
  }
  return null;
}

export function autoRankDumpTab(tabs, excludeTabId, allowGeneral = false) {
  if (!Array.isArray(tabs)) return null;
  let best = null;
  let bestScore = 0;
  for (let i = 0; i < tabs.length; i++) {
    const t = tabs[i];
    if (!t || t.tabId == null || t.tabId === excludeTabId) continue;
    const aff = normalizeTabAffinity(t);
    if (aff && aff !== 'Normal' && aff !== 'Quad' && aff !== 'Premium') continue;
    const name = String(t.name || '')
      .trim()
      .toLowerCase();
    let score = 0;
    if (name === 'dump') score = 4;
    else if (name.includes('dump')) score = 3;
    else if (allowGeneral) score = aff === 'Quad' ? 2 : 1;
    if (score <= bestScore) continue;
    if (!isSafeDepositTab(t, tabs).safe) continue;
    best = t;
    bestScore = score;
  }
  return best;
}

function tryRerouteRejectedTabToOverflow(pv, tabs) {
  if (!pv || pv.isOverflowAttempt) return false;
  const store = getStore();
  const overflowName = String(store.overflowTabName || '').trim();
  const ovTab = overflowName
    ? resolveOverflowDumpTab(tabs, pv.tabId, overflowName)
    : autoRankDumpTab(tabs, pv.tabId, store.autoDumpAnyGeneralTab === true);
  if (!ovTab) return false;

  const ovInvId = ovTab.invId != null && ovTab.invId > 0 ? ovTab.invId : null;
  let redirected = 0;
  for (let i = 0; i < depositQueue.length; i++) {
    const qj = depositQueue[i];
    if (qj && qj.tabId === pv.tabId && !qj.isOverflowAttempt) {
      qj.tabId = ovTab.tabId;
      qj.tabInvId = ovInvId;
      qj.tabName = ovTab.name || overflowName;
      qj.tabAffinity = '';
      qj.isOverflowAttempt = true;
      qj._tabReqAt = 0;
      qj._tabRetries = 0;
      redirected++;
    }
  }
  depositQueue.unshift({
    handle: pv.handle,
    stack: pv.prevStack || 1,
    tabId: ovTab.tabId,
    tabInvId: ovInvId,
    tabName: ovTab.name || overflowName,
    tabAffinity: '',
    itemName: pv.itemName,
    rule: `Overflow (${ovTab.name || overflowName})`,
    viaAffinity: '',
    chaosEv: 0,
    isOverflowAttempt: true,
  });
  depositLog.unshift({
    itemName: pv.itemName,
    tabName: ovTab.name || overflowName,
    ok: false,
    note: `overflow reroute (+${redirected} queued)`,
  });
  if (depositLog.length > 50) depositLog.length = 50;
  return true;
}

function recordDepositFailure(itemName, tabName, note) {
  depositFailedCount++;
  consecutiveFailures++;
  depositLog.unshift({ itemName, tabName, ok: false, note });
  if (depositLog.length > 50) depositLog.length = 50;
  if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES && depositActive) {
    stopDeposit();
    pushToast(
      'Stash Sorter',
      `Deposit halted after ${MAX_CONSECUTIVE_FAILURES} consecutive failures (check stash open / tab space)`,
      'crimson',
      3.5
    );
    return true;
  }
  return false;
}

function maybeEmitCompletionToast() {
  if (!depositCompletionPending) return;
  if (depositQueue.length > 0 || pendingVerifies.length > 0) return;
  depositCompletionPending = false;
  depositActive = false;
  releaseStashLocks();
  const tone =
    depositVerifiedOk === 0 && depositFailedCount > 0 && depositDeferredCount === 0
      ? 'crimson'
      : depositFailedCount > 0 || depositDeferredCount > 0
        ? 'amber'
        : 'emerald';
  const extras = [];
  if (depositFailedCount > 0) extras.push(`${depositFailedCount} failed`);
  if (depositDeferredCount > 0) extras.push(`${depositDeferredCount} deferred`);
  pushToast(
    'Stash Sorter',
    `Deposit settled: ${depositVerifiedOk}/${depositTotalJobs} verified${extras.length ? `, ${extras.join(', ')}` : ''}`,
    tone,
    3.5
  );
}

function deferUnreadableTabJobs(tabId, tabName, reason = 'tab unloaded (deferred)') {
  deferredTabIds.add(tabId);
  let deferredNow = 0;
  const kept = [];
  for (let i = 0; i < depositQueue.length; i++) {
    const qj = depositQueue[i];
    if (qj && qj.tabId === tabId) {
      deferredNow++;
      depositDeferredCount++;
      depositLog.unshift({ itemName: qj.itemName, tabName: qj.tabName || tabName, ok: false, note: reason });
    } else if (qj) {
      kept.push(qj);
    }
  }
  depositQueue = kept;
  if (depositLog.length > 50) depositLog.length = 50;
  if (deferredNow > 0) {
    pushToast(
      'Stash Sorter',
      `Deferred ${deferredNow} item(s) for unreadable tab (${tabName || tabId}); continuing other tabs`,
      'amber',
      3.0
    );
  }
  return deferredNow;
}

function snapshotDestTabTotals(tabInvId) {
  if (tabInvId == null || tabInvId <= 0) return null;
  const inv = readInventory(tabInvId);
  if (!inv || !Array.isArray(inv.items)) return null;
  let totalStacks = 0;
  for (let i = 0; i < inv.items.length; i++) {
    const it = inv.items[i];
    if (it) totalStacks += Math.max(1, Number(it.stack ?? it.stackSize ?? 1) || 1);
  }
  return { count: inv.items.length, totalStacks };
}

function didDestTabReceiveItem(pv) {
  if (!pv || !pv.prevDestSnap || pv.tabInvId == null) return false;
  const after = snapshotDestTabTotals(pv.tabInvId);
  if (!after) return false;
  return after.count > pv.prevDestSnap.count || after.totalStacks > pv.prevDestSnap.totalStacks;
}

function settlePendingVerify(now) {
  if (pendingVerifies.length === 0) {
    maybeEmitCompletionToast();
    return;
  }
  const due = pendingVerifies.some((p) => now - p.sentAt >= VERIFY_POLL_MS);
  if (!due) return;

  const bag = readInventory(INV.MAIN);
  if (!bag) {
    for (let i = 0; i < pendingVerifies.length; i++) {
      const pv = pendingVerifies[i];
      if (now - pv.sentAt < VERIFY_POLL_MS) continue;
      if (didDestTabReceiveItem(pv)) {
        pendingVerifies.splice(i, 1);
        i--;
        depositVerifiedOk++;
        consecutiveFailures = 0;
        depositLog.unshift({ itemName: pv.itemName, tabName: pv.tabName, ok: true, note: 'verified (dest tab)' });
        if (depositLog.length > 50) depositLog.length = 50;
        continue;
      }
      pv.nullRetries = (pv.nullRetries || 0) + 1;
      if (now - pv.sentAt >= VERIFY_TIMEOUT_MS && pv.nullRetries >= 3) {
        pendingVerifies.splice(i, 1);
        i--;
        depositDeferredCount++;
        depositLog.unshift({
          itemName: pv.itemName,
          tabName: pv.tabName,
          ok: false,
          note: 'bag unreadable (deferred)',
        });
        if (depositLog.length > 50) depositLog.length = 50;
      }
    }
    maybeEmitCompletionToast();
    return;
  }

  for (let i = 0; i < pendingVerifies.length; i++) {
    const pv = pendingVerifies[i];
    if (now - pv.sentAt < VERIFY_POLL_MS) continue;
    const bagMoved = verifyDepositMove(pv.prevStack, pv.handle, bag.items);
    const destMoved = !bagMoved && didDestTabReceiveItem(pv);
    if (bagMoved || destMoved) {
      pendingVerifies.splice(i, 1);
      i--;
      depositVerifiedOk++;
      consecutiveFailures = 0;
      depositLog.unshift({
        itemName: pv.itemName,
        tabName: pv.tabName,
        ok: true,
        note: bagMoved ? 'verified' : 'verified (dest tab)',
      });
      if (depositLog.length > 50) depositLog.length = 50;
      continue;
    }
    if (now - pv.sentAt < VERIFY_TIMEOUT_MS) continue;

    pendingVerifies.splice(i, 1);
    i--;
    if (pv.tabAffinity === 'Unique') {
      depositDeferredCount++;
      depositLog.unshift({
        itemName: pv.itemName,
        tabName: pv.tabName,
        ok: false,
        note: 'unique duplicate/slot occupied (skipped)',
      });
      if (depositLog.length > 50) depositLog.length = 50;
      continue;
    }
    if (tryRerouteRejectedTabToOverflow(pv, getStashTabs() || [])) {
      continue;
    }
    if (recordDepositFailure(pv.itemName, pv.tabName, `unconfirmed (>${VERIFY_TIMEOUT_MS}ms)`)) {
      return;
    }
  }
  maybeEmitCompletionToast();
}

const FIT_CHECK_AFFINITIES = new Set(['Normal', 'Premium', 'Quad']);
const FIT_CHECK_GRID_CELLS = new Set([144, 576]);

export function findTabFreeCell(occ, W, H, w, h) {
  if (!occ || w > W || h > H) return null;
  for (let y = 0; y + h <= H; y++) {
    for (let x = 0; x + w <= W; x++) {
      let ok = true;
      for (let yy = y; yy < y + h && ok; yy++) {
        const row = yy * W;
        for (let xx = x; xx < x + w; xx++) {
          if (occ[row + xx]) {
            ok = false;
            break;
          }
        }
      }
      if (ok) return { x, y };
    }
  }
  return null;
}

export function tabHasRoomForItem(fitState, tabInvId, affinity, item, gw, gh) {
  if (tabInvId == null || tabInvId <= 0 || !FIT_CHECK_AFFINITIES.has(affinity || '')) return true;
  let st = fitState.get(tabInvId);
  if (st === undefined) {
    st = null;
    const inv = readInventory(tabInvId);
    const grid = inv ? buildOccupancyFromInv(inv) : null;
    if (grid && FIT_CHECK_GRID_CELLS.has(grid.width * grid.height)) {
      const paths = new Set();
      const items = Array.isArray(inv.items) ? inv.items : [];
      for (let i = 0; i < items.length; i++) if (items[i] && items[i].path) paths.add(items[i].path);
      st = { occ: grid.occupied, W: grid.width, H: grid.height, paths };
    }
    fitState.set(tabInvId, st);
  }
  if (!st) return true;
  if (item && item.path && Number(item.stack) > 1 && st.paths.has(item.path)) return true;
  const cell = findTabFreeCell(st.occ, st.W, st.H, Math.max(1, gw | 0), Math.max(1, gh | 0));
  if (!cell) return false;
  for (let y = cell.y; y < cell.y + gh; y++) for (let x = cell.x; x < cell.x + gw; x++) st.occ[y * st.W + x] = true;
  if (item && item.path) st.paths.add(item.path);
  return true;
}

function planDeposit() {
  const bag = readInventory(INV.MAIN);
  const out = {
    jobs: [],
    unmatched: 0,
    unknownTab: 0,
    tabFull: 0,
    locked: 0,
    byTab: {},
    byTabEv: {},
    unmatchedItems: [],
    totalChaosEv: 0,
  };
  if (!bag) return out;
  const tabs = getStashTabs() || [];
  const fitState = new Map();

  for (let i = 0; i < bag.items.length; i++) {
    const it = bag.items[i];
    if (!it || it.handle == null) continue;
    const gw = it.baseGridWidth ?? it.w ?? 1;
    const gh = it.baseGridHeight ?? it.h ?? 1;
    if (
      isItemInLockedCell({ slotX: it.x, slotY: it.y, baseGridWidth: gw, baseGridHeight: gh, width: gw, height: gh })
    ) {
      out.locked++;
      continue;
    }
    const r = ruleForItem(it);
    const resolved = resolveRuleTab(r, tabs, it);
    if (!r && !resolved) {
      out.unmatched++;
      out.unmatchedItems.push({ x: it.x, y: it.y, w: gw, h: gh });
      continue;
    }
    if (!resolved || resolved.tabId == null) {
      out.unknownTab++;
      out.unmatchedItems.push({ x: it.x, y: it.y, w: gw, h: gh });
      continue;
    }

    if (!tabHasRoomForItem(fitState, resolved.tabInvId ?? null, resolved.tabAffinity || '', it, gw, gh)) {
      out.tabFull++;
      out.unmatchedItems.push({ x: it.x, y: it.y, w: gw, h: gh });
      continue;
    }

    const chaosEv = getItemChaosEv(it);
    const destName = resolved.tabName || (r ? r.tab : `Tab ${resolved.tabId}`);
    out.totalChaosEv += chaosEv;
    out.jobs.push({
      handle: it.handle,
      stack: it.stack || 1,
      x: it.x,
      y: it.y,
      w: gw,
      h: gh,
      tabId: resolved.tabId,
      tabInvId: resolved.tabInvId ?? null,
      tabName: destName,
      tabAffinity: resolved.tabAffinity || '',
      itemName: resolveUniqueDisplayName(it) || it.unique || it.base || '(item)',
      rule: r ? r.label : `Affinity (${resolved.viaAffinity})`,
      viaAffinity: resolved.viaAffinity || '',
      chaosEv,
    });
    out.byTab[destName] = (out.byTab[destName] || 0) + 1;
    out.byTabEv[destName] = (out.byTabEv[destName] || 0) + chaosEv;
  }
  return out;
}

let _planCache = null;
let _planTime = 0;
function planDepositCached() {
  const now = Date.now();
  if (_planCache && now - _planTime < 250) return _planCache;
  _planCache = planDeposit();
  _planTime = now;
  return _planCache;
}

function startDeposit() {
  if (!isInGameState() || !isSafeStashArea()) {
    pushToast('Stash Sorter', 'Deposit blocked: enter Hideout or Town first', 'amber', 2.5);
    return false;
  }
  const tabs = getStashTabs(true) || [];
  if (!isStashPanelOpen(tabs)) {
    pushToast('Stash Sorter', 'Open your Stash before depositing', 'amber', 2.5);
    return false;
  }
  if (typeof POE2Cache.isStashTransferLocked === 'function' && POE2Cache.isStashTransferLocked(PLUGIN_NAME)) {
    pushToast('Stash Sorter', 'Another stash transfer is currently active', 'amber', 2.5);
    return false;
  }
  const plan = planDeposit();
  depositQueue = plan.jobs;
  depositTotalJobs = depositQueue.length;
  depositVerifiedOk = 0;
  depositFailedCount = 0;
  depositDeferredCount = 0;
  consecutiveFailures = 0;
  lastMoveTime = 0;
  deferredTabIds.clear();
  depositActive = depositQueue.length > 0;
  depositCompletionPending = depositQueue.length > 0;
  depositLog = [];
  pendingVerifies = [];
  if (depositActive && typeof POE2Cache.requestStashTransferLock === 'function') {
    POE2Cache.requestStashTransferLock(PLUGIN_NAME, 3000);
  }
  return depositActive;
}

function stopDeposit() {
  depositQueue = [];
  depositActive = false;
  depositCompletionPending = false;
  pendingVerifies = [];
  consecutiveFailures = 0;
  lastMoveTime = 0;
  deferredTabIds.clear();
  releaseStashLocks();
}

function ensureTargetTabLoaded(nextJob, now) {
  if (deferredTabIds.has(nextJob.tabId)) {
    deferUnreadableTabJobs(nextJob.tabId, nextJob.tabName);
    lastMoveTime = 0;
    maybeEmitCompletionToast();
    return 'deferred';
  }
  if (nextJob._tabReqAt && now - nextJob._tabReqAt < TAB_LOAD_WAIT_MS) {
    return 'wait';
  }
  const tabs = getStashTabs(Boolean(nextJob._tabReqAt)) || [];
  if (!isStashPanelOpen(tabs)) {
    stopDeposit();
    pushToast('Stash Sorter', 'Deposit paused: Stash panel closed', 'amber', 2.5);
    return 'aborted';
  }
  const targetTab = tabs.find((t) => t && t.tabId === nextJob.tabId);
  if (!targetTab || !isSafeDepositTab(targetTab, tabs).safe) {
    deferUnreadableTabJobs(
      nextJob.tabId,
      nextJob.tabName,
      !targetTab ? 'tab unavailable (deferred)' : 'unsafe target tab (deferred)'
    );
    lastMoveTime = 0;
    maybeEmitCompletionToast();
    return 'deferred';
  }
  if (targetTab.loaded !== false) {
    if (targetTab.invId != null && targetTab.invId > 0) {
      nextJob.tabInvId = targetTab.invId;
    }
    return 'ready';
  }

  if (!nextJob._tabReqAt) {
    let sentReq;
    try {
      sentReq = Boolean(requestStashTab(nextJob.tabId));
    } catch (_) {
      sentReq = false;
    }
    if (!sentReq) {
      deferUnreadableTabJobs(nextJob.tabId, nextJob.tabName);
      lastMoveTime = 0;
      maybeEmitCompletionToast();
      return 'deferred';
    }
    nextJob._tabReqAt = now;
    nextJob._tabRetries = 0;
    lastMoveTime = now;
    return 'wait';
  }

  nextJob._tabRetries = (nextJob._tabRetries || 0) + 1;
  if (nextJob._tabRetries <= MAX_TAB_LOAD_RETRIES) {
    let sentRetry;
    try {
      sentRetry = Boolean(requestStashTab(nextJob.tabId));
    } catch (_) {
      sentRetry = false;
    }
    if (!sentRetry) {
      deferUnreadableTabJobs(nextJob.tabId, nextJob.tabName);
      lastMoveTime = 0;
      maybeEmitCompletionToast();
      return 'deferred';
    }
    nextJob._tabReqAt = now;
    lastMoveTime = now;
    return 'wait';
  }

  deferUnreadableTabJobs(nextJob.tabId, nextJob.tabName);
  lastMoveTime = 0;
  maybeEmitCompletionToast();
  return 'deferred';
}

function processQueue(delayMs, now = Date.now()) {
  if ((depositActive || pendingVerifies.length > 0) && (!isInGameState() || !isSafeStashArea())) {
    stopDeposit();
    pushToast('Stash Sorter', 'Deposit aborted: left safe hideout/town area', 'amber', 2.5);
    return;
  }
  if (
    (depositActive || pendingVerifies.length > 0) &&
    typeof ImGui !== 'undefined' &&
    isTransferAbortRequested(ImGui)
  ) {
    stopDeposit();
    pushToast('Stash Sorter', 'Deposit aborted (RMB / ESC)', 'amber', 2.4);
    return;
  }
  settlePendingVerify(now);
  if (!depositActive || depositQueue.length === 0) {
    if (depositQueue.length === 0 && pendingVerifies.length === 0 && depositActive) {
      depositActive = false;
      releaseStashLocks();
    }
    return;
  }
  if (hasCursorItem()) {
    if (now - _stashCursorRecoverAt >= 500) {
      _stashCursorRecoverAt = now;
      _stashCursorRecoverTries += 1;
      const rec = recoverCursorToBackpack({ preferGridPlace: true });
      if (!rec.ok && _stashCursorRecoverTries >= 3) {
        _stashCursorRecoverTries = 0;
        stopDeposit();
        pushToast('Stash Sorter', 'Deposit paused: stuck item on cursor', 'amber', 2.6);
      }
    }
    return;
  }
  _stashCursorRecoverTries = 0;
  if (pendingVerifies.length > 0) return;
  if (now - lastMoveTime < delayMs) return;

  if (
    typeof POE2Cache.requestStashTransferLock === 'function' &&
    !POE2Cache.requestStashTransferLock(PLUGIN_NAME, Math.max(2000, delayMs * 4))
  ) {
    return;
  }

  const nextJob = depositQueue[0];
  if (!nextJob) {
    depositQueue.shift();
    return;
  }

  const tabState = ensureTargetTabLoaded(nextJob, now);
  if (tabState !== 'ready') return;

  const bagBefore = readInventory(INV.MAIN);
  if (!bagBefore) {
    nextJob._bagReadDefers = (nextJob._bagReadDefers || 0) + 1;
    lastMoveTime = now;
    if (nextJob._bagReadDefers >= MAX_BAG_READ_DEFERS) {
      depositQueue.shift();
      depositDeferredCount++;
      depositLog.unshift({
        itemName: nextJob.itemName,
        tabName: nextJob.tabName,
        ok: false,
        note: 'bag unreadable (deferred)',
      });
      if (depositLog.length > 50) depositLog.length = 50;
      maybeEmitCompletionToast();
    }
    return;
  }

  const prevItem = bagBefore.items.find((it) => it && it.handle === nextJob.handle);
  if (!prevItem) {
    lastMoveTime = now;
    const staleJob = depositQueue.shift();
    if (!recordDepositFailure(staleJob.itemName, staleJob.tabName, 'stale handle (missing in bag)')) {
      maybeEmitCompletionToast();
    }
    return;
  }

  if (
    typeof POE2Cache.claimInteraction === 'function' &&
    !POE2Cache.claimInteraction(PLUGIN_NAME, nextJob.handle, Math.max(800, delayMs * 2))
  ) {
    return;
  }

  lastMoveTime = now;
  const job = depositQueue.shift();

  const prevStack = prevItem.stack || 1;
  const prevDestSnap = snapshotDestTabTotals(job.tabInvId);
  let ok;
  try {
    ok = moveByHandle('in', job.tabId, job.handle);
  } catch (_) {
    ok = false;
  }

  if (ok) {
    pendingVerifies.push({
      handle: job.handle,
      prevStack,
      tabId: job.tabId,
      tabInvId: job.tabInvId ?? null,
      tabAffinity: job.tabAffinity || '',
      isOverflowAttempt: Boolean(job.isOverflowAttempt),
      prevDestSnap,
      itemName: job.itemName,
      tabName: job.tabName,
      sentAt: now,
      nullRetries: 0,
    });
  } else if (!recordDepositFailure(job.itemName, job.tabName, 'send failed')) {
    maybeEmitCompletionToast();
  }
}

let loadQueue = [];
let loadActive = false;
let lastLoadReq = 0;
let loadTotalCount = 0;
let loadRequestedTabIds = [];

function startLoadAll() {
  if (!isInGameState() || !isSafeStashArea()) {
    pushToast('Stash Sorter', 'Tab loading blocked outside Hideout/Town', 'amber', 2.5);
    return false;
  }
  const tabs = getStashTabs(true) || [];
  if (!isStashPanelOpen(tabs)) {
    pushToast('Stash Sorter', 'Open Stash before loading tabs', 'amber', 2.5);
    return false;
  }
  if (typeof POE2Cache.isStashTransferLocked === 'function' && POE2Cache.isStashTransferLocked(PLUGIN_NAME)) {
    pushToast('Stash Sorter', 'Another stash transfer is currently active', 'amber', 2.5);
    return false;
  }
  loadQueue = unloadedTabs();
  loadTotalCount = loadQueue.length;
  loadRequestedTabIds = loadQueue.map((t) => t.tabId);
  loadActive = loadQueue.length > 0;
  if (loadActive && typeof POE2Cache.requestStashTransferLock === 'function') {
    POE2Cache.requestStashTransferLock(PLUGIN_NAME, 3000);
  }
  return loadActive;
}

function stopLoadAll() {
  loadQueue = [];
  loadRequestedTabIds = [];
  loadActive = false;
  loadTotalCount = 0;
  if (!depositActive && pendingVerifies.length === 0) {
    releaseStashLocks();
  }
}

function processLoadQueue() {
  if (!loadActive || loadQueue.length === 0) {
    loadActive = loadQueue.length > 0;
    return;
  }
  if (!isInGameState() || !isSafeStashArea()) {
    stopLoadAll();
    return;
  }
  const now = Date.now();
  if (now - lastLoadReq < LOAD_DELAY) {
    const cachedTabs = getStashTabs(false) || [];
    if (!isStashPanelOpen(cachedTabs)) stopLoadAll();
    return;
  }
  const freshTabs = getStashTabs(true) || [];
  if (!isStashPanelOpen(freshTabs)) {
    stopLoadAll();
    return;
  }
  if (
    typeof POE2Cache.requestStashTransferLock === 'function' &&
    !POE2Cache.requestStashTransferLock(PLUGIN_NAME, 3000)
  ) {
    return;
  }
  lastLoadReq = now;
  const t = loadQueue.shift();
  try {
    requestStashTab(t.tabId);
  } catch (_) {}
  if (loadQueue.length === 0) {
    loadActive = false;
    const tabsNow = getStashTabs(true) || [];
    let loadedNow = 0;
    for (let i = 0; i < loadRequestedTabIds.length; i++) {
      const hit = tabsNow.find((x) => x && x.tabId === loadRequestedTabIds[i]);
      if (hit && hit.loaded) loadedNow++;
    }
    pushToast(
      'Stash Sorter',
      `Requested ${loadTotalCount} tab(s) (${loadedNow} loaded; indexing on server reply)`,
      'info',
      3.0
    );
    loadRequestedTabIds = [];
    if (!depositActive && pendingVerifies.length === 0) {
      releaseStashLocks();
    }
  }
}

function handleAreaChange() {
  if (depositActive || depositQueue.length > 0 || pendingVerifies.length > 0) {
    stopDeposit();
  }
  if (loadActive || loadQueue.length > 0) {
    stopLoadAll();
  }
  _planCache = null;
  _visInvCacheAt = 0;
  releaseStashLocks();
}

function ensureAreaChangeSubscription() {
  if (!_unsubAreaChange && typeof POE2Cache.onAreaChange === 'function') {
    _unsubAreaChange = POE2Cache.onAreaChange(handleAreaChange);
  }
}

function teardownAreaChangeSubscription() {
  if (typeof _unsubAreaChange === 'function') {
    _unsubAreaChange();
  }
  _unsubAreaChange = null;
}

const RARITY_NAMES = ['Normal', 'Magic', 'Rare', 'Unique'];
const RARITY_COLORS = [
  [0.82, 0.84, 0.88, 1.0],
  [0.38, 0.56, 1.0, 1.0],
  [0.98, 0.85, 0.25, 1.0],
  [0.98, 0.52, 0.14, 1.0],
];
const RARITY_FILTER = ['Any', 'Normal+', 'Magic+', 'Rare+', 'Unique'];

const QUOTE_CHIPS = [
  { id: 'c', label: 'Chaos', tone: 'gold', tooltip: 'Quote item values in Chaos Orbs' },
  { id: 'ex', label: 'Exalt', tone: 'cyan', tooltip: 'Quote item values in Exalted Orbs' },
  { id: 'div', label: 'Divine', tone: 'amber', tooltip: 'Quote item values in Divine Orbs' },
];

let fTabName = '';
let fTabId = null;
let fTabKey = null;
let fRarity = 0;
let editingId = null;

function loadFormFromRule(r) {
  editingId = r.id;
  _fLabelVal = r.label || '';
  _fPathVal = (r.pathContains || []).join(', ');
  _fNameVal = (r.nameContains || []).join(', ');
  _fMinEvVal = Number(r.minChaosEv || 0);
  fTabName = r.tab || '';
  fTabId = r.tabId ?? null;
  fTabKey = r.tabKey ?? null;
  fRarity = r.minRarity >= 0 ? r.minRarity + 1 : 0;
}

function clearForm() {
  editingId = null;
  _fLabelVal = '';
  _fPathVal = '';
  _fNameVal = '';
  _fMinEvVal = 0;
  fTabName = '';
  fTabId = null;
  fTabKey = null;
  fRarity = 0;
}

function saveForm() {
  const pathList = splitCsv(_fPathVal);
  const nameList = splitCsv(_fNameVal);
  const minEv = Math.max(0, Number(_fMinEvVal) || 0);
  const minRarity = fRarity > 0 ? fRarity - 1 : -1;

  if (!fTabName) {
    pushToast('Stash Sorter', 'Select a destination tab before saving the rule', 'amber', 2.5);
    return false;
  }
  if (pathList.length === 0 && nameList.length === 0 && minRarity < 0 && minEv <= 0) {
    pushToast('Stash Sorter', 'Specify at least one criterion (path, name, rarity, or Min EV)', 'amber', 2.8);
    return false;
  }

  const s = getStore();
  const existingIdx = editingId != null ? s.rules.findIndex((r) => r && r.id === editingId) : -1;
  const existing = existingIdx >= 0 ? s.rules[existingIdx] : null;
  const rule = {
    id: editingId != null ? editingId : nextRuleId(),
    label: _fLabelVal.trim() || `${fTabName} Rule`,
    tab: fTabName,
    tabId: fTabId,
    tabKey: fTabKey,
    enabled: existing ? Boolean(existing.enabled) : true,
    pathContains: pathList,
    nameContains: nameList,
    minRarity,
    maxRarity: existing && Number.isInteger(existing.maxRarity) ? existing.maxRarity : -1,
    minChaosEv: minEv,
  };
  if (existingIdx >= 0) s.rules[existingIdx] = rule;
  else s.rules.push(rule);
  editingId = rule.id;
  _planCache = null;
  safeStore.markDirty();
  safeStore.flush(true);
  pushToast('Stash Sorter', `Saved rule: ${rule.label}`, 'emerald', 2.0);
  return true;
}

function clampWindowPos(x, y, winW, winH) {
  const vp =
    typeof ImGui !== 'undefined' && typeof ImGui.getMainViewport === 'function' ? ImGui.getMainViewport() : null;
  if (!vp || !vp.workPos || !vp.workSize) return { x, y };
  const minX = vp.workPos.x + 12;
  const minY = vp.workPos.y + 12;
  const maxX = Math.max(minX, vp.workPos.x + vp.workSize.x - winW - 12);
  const maxY = Math.max(minY, vp.workPos.y + vp.workSize.y - winH - 12);
  return {
    x: Math.max(minX, Math.min(maxX, x)),
    y: Math.max(minY, Math.min(maxY, y)),
  };
}

function paintRectState(x0, y0, w, h, state) {
  if (!Number.isFinite(x0) || !Number.isFinite(y0)) return;
  const sx = Math.floor(x0);
  const sy = Math.floor(y0);
  if (sx < 0 || sy < 0 || sx >= INV_COLS || sy >= INV_ROWS) return;
  const xe = Math.min(INV_COLS, sx + Math.max(1, Math.floor(Number(w) || 1)));
  const ye = Math.min(INV_ROWS, sy + Math.max(1, Math.floor(Number(h) || 1)));
  for (let y = sy; y < ye; y++) {
    for (let x = sx; x < xe; x++) {
      _cellStateGrid[y][x] = state;
    }
  }
}

function buildCellOverlayMatrix(plan) {
  for (let y = 0; y < INV_ROWS; y++) {
    for (let x = 0; x < INV_COLS; x++) {
      _cellStateGrid[y][x] = '';
    }
  }
  if (plan && Array.isArray(plan.unmatchedItems)) {
    for (let i = 0; i < plan.unmatchedItems.length; i++) {
      const u = plan.unmatchedItems[i];
      paintRectState(u.x, u.y, u.w, u.h, 'unmatched');
    }
  }
  const sourceJobs = depositActive && depositQueue.length > 0 ? depositQueue : plan?.jobs || [];
  for (let i = sourceJobs.length - 1; i >= 0; i--) {
    const j = sourceJobs[i];
    if (!j) continue;
    paintRectState(j.x, j.y, j.w, j.h, depositActive && i === 0 ? 'active' : 'queued');
  }
  return _cellStateGrid;
}

function tabNameCombo(label, tabs) {
  withCombo(ImGui, label, fTabName || '(pick tab or type affinity)', ImGui.ComboFlags?.None ?? 0, () => {
    for (let i = 0; i < tabs.length; i++) {
      const t = tabs[i];
      if (!t) continue;
      const nm = rawDrawText(t.name || `Tab ${t.tabId}`);
      const aff = normalizeTabAffinity(t);
      const tag = aff ? `${nm} [${aff}]` : nm;
      if (ImGui.selectable(`${tag}##t${t.tabId}`, (t.name || `Tab ${t.tabId}`) === fTabName && t.tabId === fTabId)) {
        fTabName = t.name || `Tab ${t.tabId}`;
        fTabId = t.tabId;
        fTabKey = getTabIndexKey(t);
      }
    }
  });
}

function drawDepositAndQueueTab(plan, unloadedCount, isPreviewOff = false) {
  const effectiveDelay = getSharedStashMoveDelayMs(_moveDelayMs);
  _moveDelayMs = effectiveDelay;
  const vDelay = getCachedMV(ImGui, 'ss_vDelay', effectiveDelay);

  withCard(ImGui, 'ss_load', { title: 'Force-Load Unopened Tabs', tone: 'info' }, () => {
    if (isPreviewOff) {
      statusBadge(ImGui, 'MODULE OFF (PREVIEW)', 'muted');
      uiWrappedText(ImGui, 'Enable Stash Sorter in the sidebar to index & load live tabs.', PALETTE.textMuted);
    } else if (loadActive) {
      const done = Math.max(0, loadTotalCount - loadQueue.length);
      const frac = loadTotalCount > 0 ? done / loadTotalCount : 0;
      const barW = Math.max(80, getEffectiveAvailWidth(ImGui, 360) - 108);
      uiSpinner(ImGui, 'ss_load_spin', { radius: 8, thickness: 2, tone: 'info', inline: true });
      progressMeter(ImGui, frac, `Loading ${done}/${loadTotalCount}`, 'info', barW);
      ImGui.sameLine();
      if (uiButton(ImGui, 'Stop##load', { variant: 'danger', compact: true })) stopLoadAll();
    } else if (unloadedCount > 0) {
      if (
        uiButton(ImGui, `Load ${unloadedCount} Unopened Tab(s)##ss_load_all`, {
          variant: 'secondary',
          tone: 'cyan',
          tooltip: 'Paced 0x00F4 tab load requests (Hideout/Town with open stash only).',
        })
      ) {
        startLoadAll();
      }
      uiHelpMarker(
        ImGui,
        'Requests unloaded stash tabs at 450ms pacing so Cross-Tab Search and affinity routing can inspect their contents.',
        { sameLine: true }
      );
    } else {
      statusBadge(ImGui, 'ALL LOADED', 'ok');
      ImGui.sameLine();
      ImGui.textColored(PALETTE.textMuted, 'Full stash readable and indexed.');
    }
  });

  withCard(
    ImGui,
    'ss_deposit',
    { title: 'Rule & Affinity Deposit Lanes', tone: plan.jobs.length > 0 ? 'emerald' : 'gold' },
    () => {
      const tabKeys = Object.keys(plan.byTab);
      if (tabKeys.length > 0) {
        const laneSegments = [];
        for (let i = 0; i < tabKeys.length; i++) {
          const tk = tabKeys[i];
          const cnt = plan.byTab[tk];
          const ev = plan.byTabEv[tk] || 0;
          laneSegments.push({
            label: tk,
            value: cnt,
            valueText: ev > 0 ? `${cnt} (${formatEv(ev)})` : `${cnt} item${cnt === 1 ? '' : 's'}`,
          });
        }
        uiStackedBar(ImGui, 'ss_deposit_lanes', laneSegments, { height: 18, showLegend: true });
      } else {
        ImGui.textColored(PALETTE.textMuted, 'No matching backpack items queued for deposit.');
      }

      if (!isPreviewOff) {
        if (hasCursorItem()) {
          statusBadge(ImGui, 'CURSOR HELD (PAUSED)', 'amber');
        }
        if (!isSafeStashArea()) {
          statusBadge(ImGui, 'COMBAT MAP (LOCKED)', 'crimson');
        }
      }
      if (plan.unmatched > 0 || plan.unknownTab > 0 || plan.tabFull > 0) {
        ImGui.textColored(
          PALETTE.textMuted,
          `Unmatched: ${plan.unmatched}  |  Missing tab: ${plan.unknownTab}  |  Tab full: ${plan.tabFull || 0}`
        );
      }

      uiSliderInt(ImGui, 'Move Delay##ss_delay', vDelay, 40, 1000, {
        suffix: ' ms',
        defaultVal: 300,
        tone: 'gold',
        width: Math.max(120, getEffectiveAvailWidth(ImGui, 240) - 26),
        onChange: (v) => {
          _moveDelayMs = v;
          setSharedStashMoveDelayMs(v);
          const st = getStore();
          st.moveDelayMs = v;
          safeStore.markDirty();
        },
      });
      uiHelpMarker(
        ImGui,
        'Pacing between stash deposit moves. Shared stash safety lock prevents collisions with Inventory Viewer; 3 consecutive failures auto-halt.',
        { sameLine: true }
      );

      if (isPreviewOff) {
        ImGui.textColored(PALETTE.textMuted, 'Enable Stash Sorter to run live backpack deposit actions.');
      } else if (!depositActive) {
        if (plan.jobs.length > 0) {
          if (
            uiButton(ImGui, `Deposit Now (${plan.jobs.length})##ss_dep_now`, {
              variant: 'emerald',
              tone: 'emerald',
              width: 200,
              height: 28,
              badge: plan.totalChaosEv > 0 ? formatEv(plan.totalChaosEv) : '',
              tooltip: `Deposit all unlocked matched items in Hideout/Town with ${VERIFY_TIMEOUT_MS}ms handle/stack verification.`,
            })
          ) {
            startDeposit();
          }
        }
      } else {
        const done = Math.max(0, depositTotalJobs - depositQueue.length);
        const frac = depositTotalJobs > 0 ? done / depositTotalJobs : 0;
        const barW = Math.max(80, getEffectiveAvailWidth(ImGui, 360) - 108);
        uiSpinner(ImGui, 'ss_dep_spin', { radius: 8, thickness: 2, tone: 'emerald', inline: true });
        progressMeter(ImGui, frac, `Depositing ${done}/${depositTotalJobs}`, 'ok', barW);
        ImGui.sameLine();
        if (uiButton(ImGui, 'Stop##dep', { variant: 'danger', compact: true })) stopDeposit();
      }

      if (plan.jobs.length > 0 && !depositActive) {
        gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 4 });
        const tblFlags =
          (ImGui.TableFlags?.BordersInnerH ?? 128) |
          (ImGui.TableFlags?.RowBg ?? 64) |
          (ImGui.TableFlags?.ScrollY ?? 33554432) |
          (ImGui.TableFlags?.SizingStretchProp ?? 24576) |
          (ImGui.TableFlags?.NoSavedSettings ?? 16);
        const colFixed = ImGui.TableColumnFlags?.WidthFixed ?? 16;
        const colStretch = ImGui.TableColumnFlags?.WidthStretch ?? 8;
        withTable(ImGui, 'SsPlannedJobsTbl', 3, tblFlags, 0, 130, () => {
          ImGui.tableSetupColumn('Backpack Item', colStretch, 1.0);
          ImGui.tableSetupColumn('Target Tab', colFixed, 108);
          ImGui.tableSetupColumn('Value', colFixed, 62);
          ImGui.tableHeadersRow();
          for (let i = 0; i < plan.jobs.length; i++) {
            const j = plan.jobs[i];
            ImGui.tableNextRow();
            ImGui.tableNextColumn();
            ImGui.text(escImGui(`${j.itemName}${j.stack > 1 ? ` x${j.stack}` : ''}`));
            ImGui.tableNextColumn();
            statusBadge(ImGui, j.tabName, j.viaAffinity ? 'cyan' : 'gold');
            ImGui.tableNextColumn();
            if (j.chaosEv > 0) ImGui.textColored(PALETTE.gold, formatEv(j.chaosEv));
            else ImGui.textDisabled('-');
          }
        });
      }

      if (depositLog.length > 0) {
        gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 4 });
        ImGui.textColored(
          PALETTE.gold,
          `Recent Deposit Verification (${depositLog.length}, ${VERIFY_TIMEOUT_MS}ms timeout)`
        );
        withChild(ImGui, '##deplog', -1, 110, ImGui.ChildFlags?.Border ?? 1, 0, () => {
          for (let i = 0; i < depositLog.length; i++) {
            const e = depositLog[i];
            uiWrappedText(
              ImGui,
              `${e.ok ? 'OK' : 'FAIL'} ${e.itemName} -> ${e.tabName} (${e.note || ''})`,
              e.ok ? PALETTE.emerald : PALETTE.crimson
            );
          }
        });
      }
    }
  );

  const lockedN = getLockedCellCount();
  withCard(
    ImGui,
    'ss_locks_card',
    { title: `Protected Bag Matrix (12x5 - ${lockedN} locked)`, tone: lockedN > 0 ? 'amber' : 'muted' },
    () => {
      const cellStates = buildCellOverlayMatrix(plan);
      if (renderLockedSlotsGrid(ImGui, 'ss_lock_grid', { cellSize: 18, cellStates })) {
        _planCache = null;
      }
      uiWrappedText(
        ImGui,
        'Amber = Locked | Violet = Queued | Emerald = Active | L-Click cell / R-Click col',
        PALETTE.textMuted
      );
      const narrowLocks = getEffectiveAvailWidth(ImGui, 460) < 435;
      if (
        uiButton(ImGui, 'Lock Col 12##ss_l12', {
          variant: 'secondary',
          compact: true,
          tooltip: 'Protect the rightmost backpack column (scrolls, portal/crafting tools).',
        })
      ) {
        lockColumn(11, true);
        _planCache = null;
      }
      ImGui.sameLine();
      if (uiButton(ImGui, 'Lock Col 11##ss_l11', { variant: 'secondary', compact: true })) {
        lockColumn(10, true);
        _planCache = null;
      }
      if (!narrowLocks) ImGui.sameLine();
      if (
        uiConfirmButton(ImGui, 'Clear Locks##ss_lclr', {
          confirmLabel: 'Confirm Unlock All?',
          compact: true,
          tooltip: 'Unlock all 60 shared backpack cells.',
        })
      ) {
        clearAllLockedCells();
        _planCache = null;
      }
      if (plan.locked > 0) {
        if (!narrowLocks) ImGui.sameLine();
        statusBadge(ImGui, `${plan.locked} PROTECTED`, 'amber');
      }
    }
  );
}

function drawAffinityRoutingTab(s, tabs) {
  const mvUseAffinity = getCachedMV(ImGui, 'ss_useAffinity', s.useTabTypeAffinity !== false);
  const mvOverflowName = getCachedMV(ImGui, 'ss_overflowName', String(s.overflowTabName || ''));
  const mvDumpAnyGeneral = getCachedMV(ImGui, 'ss_dumpAnyGeneral', s.autoDumpAnyGeneralTab === true);
  const fLabel = getCachedMV(ImGui, 'ss_fLabel', _fLabelVal);
  const fPath = getCachedMV(ImGui, 'ss_fPath', _fPathVal);
  const fName = getCachedMV(ImGui, 'ss_fName', _fNameVal);
  const fMinEv = getCachedMV(ImGui, 'ss_fMinEv', _fMinEvVal);

  withCard(ImGui, 'ss_aff_cfg', { title: 'PoE2 1.0 Stash Tab Affinity Fallback', tone: 'info' }, () => {
    uiToggle(ImGui, 'Auto-Match Tab Affinities##ss_aff_tog', mvUseAffinity, {
      fullWidth: true,
      desc: 'Routes Currency, Fragment, Maps, Tablets, Socketables, Gems, Essences, Trials & Uniques by tab type',
      tone: 'cyan',
      onChange: (v) => {
        s.useTabTypeAffinity = v;
        _planCache = null;
        safeStore.markDirty();
        safeStore.flush(false);
      },
    });

    const ovRes = uiTextInput(ImGui, '##ss_overflow_name', mvOverflowName, 'Overflow tab name (empty = auto "dump")', {
      tone: 'info',
    });
    if (ovRes.changed) {
      s.overflowTabName = String(ovRes.value || '').trim();
      safeStore.markDirty();
      safeStore.flush(false);
    }
    uiToggle(ImGui, 'Dump Overflow into Any General Tab##ss_dump_any', mvDumpAnyGeneral, {
      fullWidth: true,
      desc: 'With no overflow tab named, rejected items may go to any safe Quad / Normal / Premium tab',
      tone: 'amber',
      onChange: (v) => {
        s.autoDumpAnyGeneralTab = v;
        safeStore.markDirty();
        safeStore.flush(false);
      },
    });

    const affinityChips = [];
    const selectedSet = new Set();
    for (let i = 0; i < tabs.length; i++) {
      const t = tabs[i];
      if (!t) continue;
      const aff = normalizeTabAffinity(t);
      if (!aff) continue;
      const cid = `${t.tabId}_${aff}`;
      affinityChips.push({
        id: cid,
        label: `${t.name || t.tabId}`,
        badge: aff,
        tone: AFFINITY_TONES[aff] || 'info',
        tooltip: `Click to populate "${t.name || t.tabId}" (${aff}) in the Rule Editor below.`,
      });
      if (fTabId === t.tabId) selectedSet.add(cid);
    }
    if (affinityChips.length > 0) {
      const chipRes = uiChipGroup(ImGui, 'ss_aff_chips', affinityChips, selectedSet, { multi: true });
      if (chipRes.changed && chipRes.toggledId) {
        const pickedTabId = Number(chipRes.toggledId.split('_')[0]);
        const hit = tabs.find((t) => t && t.tabId === pickedTabId);
        if (hit) {
          fTabName = hit.name || `Tab ${hit.tabId}`;
          fTabId = hit.tabId;
          fTabKey = getTabIndexKey(hit);
        }
      }
    }
  });

  withCard(ImGui, 'ss_rules', { title: 'Routing Rules (Strict Top-Down Priority)', tone: 'gold' }, () => {
    uiWrappedText(ImGui, 'Rules evaluate strictly top-to-bottom -- use Up / Dn to set priority.', PALETTE.textMuted);
    withChild(ImGui, '##rules', -1, 175, ImGui.ChildFlags?.Border ?? 1, 0, () => {
      for (let i = 0; i < s.rules.length; i++) {
        const r = s.rules[i];
        const enVar = getCachedMV(ImGui, `ss_rule_en_${r.id}`, Boolean(r.enabled));
        uiToggle(ImGui, `##en${r.id}`, enVar, {
          tone: 'emerald',
          height: 18,
          onChange: (v) => {
            r.enabled = v;
            _planCache = null;
            safeStore.markDirty();
            safeStore.flush(false);
          },
        });
        ImGui.sameLine();
        const col = r.enabled ? PALETTE.textPrimary : PALETTE.textMuted;
        const ruleLblMax = Math.max(90, getEffectiveAvailWidth(ImGui, 340) - 125);
        ImGui.textColored(col, escImGui(fitTextToWidth(ImGui, `${r.label} -> `, ruleLblMax)));
        ImGui.sameLine();
        statusBadge(ImGui, r.tab || '?', r.enabled ? 'gold' : 'muted');
        if (ImGui.isItemHovered()) {
          const parts = [];
          if (r.pathContains?.length) parts.push(`path: ${r.pathContains.join(', ')}`);
          if (r.nameContains?.length) parts.push(`name: ${r.nameContains.join(', ')}`);
          if (r.minRarity >= 0) parts.push(`rarity >= ${RARITY_NAMES[r.minRarity] ?? r.minRarity}`);
          if (r.minChaosEv > 0) parts.push(`EV >= ${r.minChaosEv}c`);
          if (parts.length > 0) ImGui.setTooltip(escImGui(parts.join('\n')));
        }
        const wrapActions = isEmbeddedWindowMode() || getEffectiveAvailWidth(ImGui, 560) < 560;
        if (!wrapActions) ImGui.sameLine();
        if (uiButton(ImGui, `Edit##${r.id}`, { variant: 'ghost', compact: true })) loadFormFromRule(r);
        if (i > 0) {
          ImGui.sameLine();
          if (uiButton(ImGui, `Up##${r.id}`, { variant: 'ghost', compact: true })) {
            [s.rules[i], s.rules[i - 1]] = [s.rules[i - 1], s.rules[i]];
            _planCache = null;
            safeStore.markDirty();
            safeStore.flush(false);
          }
        }
        if (i < s.rules.length - 1) {
          ImGui.sameLine();
          if (uiButton(ImGui, `Dn##${r.id}`, { variant: 'ghost', compact: true })) {
            [s.rules[i], s.rules[i + 1]] = [s.rules[i + 1], s.rules[i]];
            _planCache = null;
            safeStore.markDirty();
            safeStore.flush(false);
          }
        }
        ImGui.sameLine();
        if (uiButton(ImGui, `X##${r.id}`, { variant: 'danger', compact: true })) {
          s.rules.splice(i, 1);
          _planCache = null;
          safeStore.markDirty();
          safeStore.flush(true);
          if (editingId === r.id) clearForm();
          i--;
        }
      }
    });

    gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 4 });
    ImGui.textColored(PALETTE.gold, editingId != null ? 'Edit Routing Rule' : 'New Routing Rule');
    uiHelpMarker(
      ImGui,
      'Path & Name fields accept comma-separated case-insensitive substrings. Click any affinity chip above to pick a destination tab quickly.',
      { sameLine: true }
    );
    const lblRes = uiTextInput(ImGui, '##f_lbl', fLabel, 'Rule label (e.g. High-EV Sales)...', { tone: 'gold' });
    if (lblRes.changed) _fLabelVal = lblRes.value;
    const pathRes = uiTextInput(ImGui, '##f_path', fPath, 'Path/Class CSV (e.g. /Currency/, TowerAugmentation)...', {
      tone: 'info',
    });
    if (pathRes.changed) _fPathVal = pathRes.value;
    const nameRes = uiTextInput(ImGui, '##f_name', fName, 'Name contains CSV (optional)...', { tone: 'info' });
    if (nameRes.changed) _fNameVal = nameRes.value;

    uiSliderInt(ImGui, 'Min Chaos EV##f_ev', fMinEv, 0, 500, {
      suffix: 'c',
      defaultVal: 0,
      tone: 'gold',
      onChange: (v) => {
        _fMinEvVal = v;
      },
    });
    tabNameCombo('Destination tab##f', tabs);
    fRarity = segmentedTabs(ImGui, 'SsRaritySeg', RARITY_FILTER, fRarity, { tone: 'gold', height: 24 });

    const ruleBtnAvailW = getEffectiveAvailWidth(ImGui, 420);
    if (
      uiButton(ImGui, `${editingId != null ? 'Save Rule' : 'Add Rule'}##ss_save_rule`, {
        variant: 'primary',
        tone: 'emerald',
      })
    ) {
      saveForm();
    }
    ImGui.sameLine();
    if (uiButton(ImGui, 'New / Clear##ss_clr_form', { variant: 'secondary' })) clearForm();
    if (ruleBtnAvailW >= 395) ImGui.sameLine();
    if (
      uiConfirmButton(ImGui, 'Reset Defaults##ss_reset_rules', {
        confirmLabel: 'Confirm Reset Rules?',
        tooltip: 'Restore default PoE2 1.0 stash routing rules.',
      })
    ) {
      s.rules = defaultRules();
      _planCache = null;
      clearForm();
      safeStore.markDirty();
      safeStore.flush(true);
      pushToast('Stash Sorter', 'Restored default PoE2 1.0 routing rules', 'gold', 2.2);
    }
  });
}

let _searchMemoKey = '';
let _searchMemoResult = null;

function getCrossTabSearchCached(s, indexedKeys, q) {
  const priceEpoch = Math.floor(Date.now() / 2000);
  const key = `${q}|${_indexVersion}|${indexedKeys.length}|${priceEpoch}`;
  if (_searchMemoKey === key && _searchMemoResult) {
    return _searchMemoResult;
  }

  const matches = [];
  let totalStashItems = 0;
  let totalMatchedEv = 0;

  for (let n = 0; n < indexedKeys.length; n++) {
    const entry = s.index[indexedKeys[n]];
    if (!entry || !Array.isArray(entry.items)) continue;
    const tabLabel = entry.name || `Tab ${entry.tabId ?? n}`;
    const tabLower = tabLabel.toLowerCase();
    for (let k = 0; k < entry.items.length; k++) {
      const it = entry.items[k];
      if (!it) continue;
      totalStashItems++;
      if (q) {
        const nStr = String(it.name || '').toLowerCase();
        const bStr = String(it.base || '').toLowerCase();
        const uStr = String(it.unique || '').toLowerCase();
        const pStr = String(it.path || '').toLowerCase();
        if (!nStr.includes(q) && !bStr.includes(q) && !uStr.includes(q) && !pStr.includes(q) && !tabLower.includes(q)) {
          continue;
        }
      }
      const ev = getItemChaosEv(it);
      totalMatchedEv += ev;
      matches.push({
        tabName: tabLabel,
        tabId: entry.tabId,
        item: it,
        ev,
      });
    }
  }

  matches.sort((a, b) => b.ev - a.ev || (b.item.stack || 1) - (a.item.stack || 1));

  _searchMemoKey = key;
  _searchMemoResult = { matches, totalStashItems, totalMatchedEv };
  return _searchMemoResult;
}

let _searchSortedMemo = null;

function drawCrossTabSearchTab(s, indexedKeys) {
  const mvStashSearch = getCachedMV(ImGui, 'ss_stashSearch', _stashSearchQuery);

  withCard(
    ImGui,
    'ss_search_card',
    { title: `Cross-Tab Stash Search (${indexedKeys.length} Indexed Tabs)`, tone: 'gold' },
    () => {
      const srch = uiSearchBox(
        ImGui,
        '##ss_xsearch',
        mvStashSearch,
        'Search across ALL indexed stash tabs (name, base, path, tab)...',
        { tone: 'gold' }
      );
      if (srch.changed) _stashSearchQuery = srch.value;
      const q = (_stashSearchQuery || '').trim().toLowerCase();

      const { matches, totalStashItems, totalMatchedEv } = getCrossTabSearchCached(s, indexedKeys, q);

      ImGui.textColored(
        PALETTE.textSecondary,
        escImGui(
          `Showing ${Math.min(matches.length, 120)} of ${matches.length} matched (${totalStashItems} total indexed)`
        )
      );
      if (totalMatchedEv > 0) {
        if (getEffectiveAvailWidth(ImGui, 460) >= 430) ImGui.sameLine();
        statusBadge(ImGui, `${formatEv(totalMatchedEv)} Total`, 'gold');
      }

      if (indexedKeys.length === 0) {
        uiEmptyState(
          ImGui,
          'No Stash Tabs Indexed Yet',
          'Open stash tabs in Hideout or click "Load Unopened Tabs" in Deposit & Queue.',
          { icon: 'chest', tone: 'gold', height: 96 }
        );
        return;
      }

      const tblFlags =
        (ImGui.TableFlags?.BordersInnerH ?? 128) |
        (ImGui.TableFlags?.RowBg ?? 64) |
        (ImGui.TableFlags?.ScrollY ?? 33554432) |
        (ImGui.TableFlags?.SizingStretchProp ?? 24576) |
        (ImGui.TableFlags?.NoSavedSettings ?? 16);
      const colFixed = ImGui.TableColumnFlags?.WidthFixed ?? 16;
      const colStretch = ImGui.TableColumnFlags?.WidthStretch ?? 8;

      const tblAvailW = getEffectiveAvailWidth(ImGui, 560);
      const compactSearch = tblAvailW < 460;
      const narrowSearch = isEmbeddedWindowMode() || tblAvailW < 560;
      const searchCols = compactSearch
        ? [
            { id: 'tab', label: 'Tab', flags: colFixed, width: 72 },
            { id: 'item', label: 'Item', flags: colStretch, width: 1.0 },
            { id: 'ev', label: 'Value', flags: colFixed, width: 58, defaultAsc: false },
            { id: 'copy', label: '', flags: colFixed, width: 44, sortable: false },
          ]
        : [
            { id: 'tab', label: 'Tab', flags: colFixed, width: narrowSearch ? 76 : 96 },
            { id: 'item', label: 'Item', flags: colStretch, width: 1.0 },
            { id: 'coords', label: 'Coords', flags: colFixed, width: narrowSearch ? 56 : 68 },
            { id: 'ev', label: 'Value', flags: colFixed, width: narrowSearch ? 60 : 68, defaultAsc: false },
            { id: 'copy', label: '', flags: colFixed, width: narrowSearch ? 44 : 52, sortable: false },
          ];
      withTable(ImGui, `SsCrossTabTbl_${searchCols.length}`, searchCols.length, tblFlags, 0, 285, () => {
        const hdr = uiSortableTableHeader(ImGui, 'ss_xtab_sort', searchCols, _searchSortState);
        const sortKey = `${_searchMemoKey}|${hdr.colId}|${hdr.asc ? 1 : 0}`;
        if (!_searchSortedMemo || _searchSortedMemo.key !== sortKey) {
          _searchSortedMemo = {
            key: sortKey,
            sorted: hdr.sort(matches, {
              tab: (m) => m.tabName,
              item: (m) => String(m.item?.name || m.item?.base || ''),
              coords: (m) => (Number(m.item?.x) || 0) * 100 + (Number(m.item?.y) || 0),
              ev: (m) => Number(m.ev || 0),
            }),
          };
        }
        const sorted = _searchSortedMemo.sorted;

        const limit = Math.min(sorted.length, 120);
        for (let i = 0; i < limit; i++) {
          const m = sorted[i];
          const it = m.item;
          const col = RARITY_COLORS[it.rarity] ?? RARITY_COLORS[0];
          const stackStr = (it.stack || 0) > 1 ? ` x${it.stack}` : '';
          const dispName = `${it.name || it.base || '(item)'}${stackStr}`;

          ImGui.tableNextRow();
          ImGui.tableNextColumn();
          statusBadge(ImGui, m.tabName, 'info');

          ImGui.tableNextColumn();
          ImGui.textColored(col, escImGui(dispName));
          if (compactSearch && typeof ImGui.isItemHovered === 'function' && ImGui.isItemHovered()) {
            uiTooltip(ImGui, `${dispName} | Tab: ${m.tabName} (${it.x ?? 0},${it.y ?? 0})`);
          }

          if (!compactSearch) {
            ImGui.tableNextColumn();
            ImGui.textDisabled(`(${it.x ?? 0},${it.y ?? 0})`);
          }

          ImGui.tableNextColumn();
          if (m.ev > 0) {
            statusBadge(ImGui, formatEv(m.ev), m.ev >= 10 ? 'gold' : 'emerald');
          } else {
            ImGui.textDisabled('-');
          }

          ImGui.tableNextColumn();
          if (
            uiButton(ImGui, `Copy##ss_cp_${i}`, {
              variant: 'ghost',
              compact: true,
              tooltip: 'Copy item name, stash tab, and grid coordinates to clipboard.',
            })
          ) {
            if (typeof ImGui.setClipboardText === 'function') {
              ImGui.setClipboardText(`${dispName} [${m.tabName} (${it.x ?? 0},${it.y ?? 0})]`);
              pushToast('Stash Sorter', `Copied: ${dispName}`, 'info', 1.8);
            }
          }
        }
      });

      if (
        uiConfirmButton(ImGui, 'Clear Stash Index##ss_clr_idx', {
          confirmLabel: 'Confirm Clear Index?',
          compact: true,
          tooltip: 'Clear persisted cross-tab stash index cache.',
        })
      ) {
        s.index = {};
        _indexVersion++;
        _searchMemoResult = null;
        _searchSortedMemo = null;
        safeStore.markDirty();
        safeStore.flush(true);
      }
    }
  );
}

const _SS_EMPTY_PLAN = Object.freeze({
  jobs: Object.freeze([]),
  byTab: Object.freeze({}),
  byTabEv: Object.freeze({}),
  totalChaosEv: 0,
  locked: 0,
  unmatched: 0,
  unknownTab: 0,
});
const _SS_KPI_ITEMS = [
  { label: 'Tabs', value: '', sub: '', tone: 'info', tooltip: 'Loaded stash tabs in memory vs total tabs.' },
  {
    label: 'Indexed',
    value: '0',
    sub: 'Cached',
    tone: 'gold',
    tooltip: 'Persistent indexed tabs searchable in Stash Search.',
  },
  {
    label: 'Deposit',
    value: '0',
    sub: '',
    tone: 'muted',
    icon: 'chest',
    tooltip: 'Unlocked backpack items matching a rule or tab affinity.',
  },
  {
    label: 'Queue EV',
    value: '',
    tone: 'info',
    icon: 'chaos',
    tooltip: 'Estimated market value of items queued for deposit.',
  },
];
const _SS_SEG_TABS = [
  { label: 'Deposit & Queue', badge: '' },
  { label: 'Affinity Routing', badge: '' },
  { label: 'Stash Search', badge: '' },
];
const _ssBadgeMemo = [-1, -1, -1];

function _ssSegTabs(jobs, rules, indexed) {
  if (_ssBadgeMemo[0] !== jobs) {
    _ssBadgeMemo[0] = jobs;
    _SS_SEG_TABS[0].badge = jobs > 0 ? String(jobs) : '';
  }
  if (_ssBadgeMemo[1] !== rules) {
    _ssBadgeMemo[1] = rules;
    _SS_SEG_TABS[1].badge = String(rules);
  }
  if (_ssBadgeMemo[2] !== indexed) {
    _ssBadgeMemo[2] = indexed;
    _SS_SEG_TABS[2].badge = indexed > 0 ? String(indexed) : '';
  }
  return _SS_SEG_TABS;
}

function onDrawUI() {
  if (typeof Plugins !== 'undefined' && typeof Plugins.isUiVisible === 'function' && !Plugins.isUiVisible()) return;
  const embedded = isEmbeddedWindowMode();
  const isPreviewOff = embedded && hasSuiteModule(PLUGIN_NAME) && !isSuiteModuleEnabled(PLUGIN_NAME);
  const s = getStore();
  if (!isPreviewOff) {
    indexLoadedTabs(true);
  }

  withTheme(ImGui, () => {
    const winW = 560;
    const winH = 690;
    const pos = clampWindowPos(340, 40, winW, winH);
    setStandaloneWindowHints(ImGui, {
      pos,
      size: { x: winW, y: winH },
      cond: ImGui.Cond?.FirstUseEver ?? 4,
    });

    withWindow(ImGui, 'Stash Sorter##StashSorterWin', null, ImGui.WindowFlags?.None ?? 0, () => {
      const tabs = isPreviewOff ? [] : getStashTabs() || [];
      let loadedCount = 0;
      let unloadedCount = 0;
      for (let i = 0; i < tabs.length; i++) {
        const t = tabs[i];
        if (!t || t.isFolder === true || t.folder === true || t.type === 16) continue;
        if (t.loaded) loadedCount++;
        else unloadedCount++;
      }
      const indexedKeys = Object.keys(s.index);
      const isBusy = !isPreviewOff && (depositActive || loadActive);

      if (!embedded) {
        gradientHeaderBar(ImGui, 'Stash Indexer & Auto Sorter', {
          tone: isPreviewOff ? 'muted' : isBusy ? 'gold' : 'emerald',
          badge: isPreviewOff ? 'OFF' : depositActive ? 'SORTING' : loadActive ? 'LOADING' : 'READY',
          badgeTone: isPreviewOff ? 'muted' : isBusy ? 'amber' : 'emerald',
        });
      }

      if (isBusy) {
        uiSpinner(ImGui, 'ss_hdr_spin', { radius: 8, thickness: 2, tone: 'gold', inline: true });
      }
      statusBadge(ImGui, `${s.rules.length} RULES`, 'info');
      if (!embedded) {
        ImGui.sameLine();
        const isDocked = typeof Plugins?.isDocked === 'function' && Plugins.isDocked(PLUGIN_NAME);
        if (dockButton(ImGui, isDocked ? 'Undock' : 'Dock', isDocked, 70, 22)) {
          if (isDocked) Plugins.undock(PLUGIN_NAME);
          else Plugins.dock(PLUGIN_NAME);
        }
      }
      const sharedQuote =
        typeof Settings.peek === 'function' ? Settings.peek('command_center', 'quoteCurrency', _quoteCurrency) : null;
      if (sharedQuote === 'c' || sharedQuote === 'ex' || sharedQuote === 'div') {
        _quoteCurrency = sharedQuote;
      }
      ImGui.sameLine();
      const qRes = uiChipGroup(ImGui, 'ss_quote_chips', QUOTE_CHIPS, _quoteCurrency, { multi: false, height: 22 });
      if (qRes.changed && qRes.selected) {
        _quoteCurrency = String(qRes.selected);
        s.quoteCurrency = _quoteCurrency;
        safeStore.markDirty();
        Settings.set('command_center', 'quoteCurrency', _quoteCurrency);
      }

      const plan = isPreviewOff ? _SS_EMPTY_PLAN : planDepositCached();
      let enabledRuleCount = 0;
      for (let i = 0; i < s.rules.length; i++) {
        if (s.rules[i] && s.rules[i].enabled) enabledRuleCount++;
      }

      const kpi = _SS_KPI_ITEMS;
      kpi[0].value = isPreviewOff ? 'OFF' : `${loadedCount}/${tabs.length}`;
      kpi[0].sub = isPreviewOff ? 'Paused' : isStashPanelOpen(tabs) ? 'Open' : 'Closed';
      kpi[0].tone = isPreviewOff ? 'muted' : tabs.length > 0 ? 'info' : 'amber';
      kpi[1].value = String(indexedKeys.length);
      kpi[2].value = String(plan.jobs.length);
      kpi[2].sub = plan.locked > 0 ? `${plan.locked} lock` : isPreviewOff ? 'Paused' : 'Ready';
      kpi[2].tone = plan.jobs.length > 0 ? 'emerald' : 'muted';
      kpi[3].value = formatEv(plan.totalChaosEv);
      kpi[3].tone = plan.totalChaosEv >= 10 ? 'gold' : 'info';
      kpi[3].icon = _quoteCurrency === 'div' ? 'divine' : _quoteCurrency === 'ex' ? 'exalt' : 'chaos';
      uiKpiStrip(ImGui, 'ss_kpi_strip', kpi);

      const pendingTab = consumePendingSuiteModuleTab(PLUGIN_NAME);
      if (pendingTab !== null && pendingTab >= 0 && pendingTab <= 2) {
        _activeTabIdx = pendingTab;
      }
      const mvActiveTab = getCachedMV(ImGui, 'ss_activeTab', _activeTabIdx);
      _activeTabIdx = segmentedTabs(
        ImGui,
        'SsMainSegTabs',
        _ssSegTabs(plan.jobs.length, enabledRuleCount, indexedKeys.length),
        mvActiveTab,
        { tone: 'gold' }
      );

      gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 4 });

      if (_activeTabIdx === 0) {
        drawDepositAndQueueTab(plan, unloadedCount, isPreviewOff);
      } else if (_activeTabIdx === 1) {
        drawAffinityRoutingTab(s, tabs);
      } else {
        drawCrossTabSearchTab(s, indexedKeys);
      }
    });
  });
}

function onEnable() {
  ensureAreaChangeSubscription();
  getStore();
}

function onTick() {
  ensureAreaChangeSubscription();
  getStore();
  indexLoadedTabs(false);
  processQueue(getSharedStashMoveDelayMs(_moveDelayMs || 300));
  processLoadQueue();
}

function onDisable() {
  teardownAreaChangeSubscription();
  stopDeposit();
  stopLoadAll();
  _planCache = null;
  _planTime = 0;
  _visInvCacheAt = 0;
  _visInvStashOpen = false;
  depositLog = [];
  _searchMemoKey = '';
  _searchMemoResult = null;
  _searchSortedMemo = null;
  _quoteRatesCache = null;
  safeStore.flush(true);
}

onSessionReset(() => {
  handleAreaChange();
  _searchMemoKey = '';
  _searchMemoResult = null;
  _searchSortedMemo = null;
  _quoteRatesCache = null;
});

export const stashSorterPlugin = {
  onEnable,
  onTick,
  onDrawUI,
  onDisable,
  startDeposit,
  stopDeposit,
  startLoadAll,
  stopLoadAll,
  isLoadActive: () => loadActive,
  getDepositStats: () => ({
    active: depositActive,
    queued: depositQueue.length,
    total: depositTotalJobs,
    verified: depositVerifiedOk,
    failed: depositFailedCount,
    deferred: depositDeferredCount,
    deferredTabs: Array.from(deferredTabIds),
  }),
  processQueue,
  planDeposit,
  inferItemAffinity,
  resolveRuleTab,
  ruleForItem,
};

const _runStats = { total: 0, verified: 0, failed: 0, deferred: 0 };
bindStashRunImpl({
  isActive: () => depositActive || pendingVerifies.length > 0 || loadActive,
  start: () => startDeposit() === true,
  stopNow: () => {
    stopDeposit();
    stopLoadAll();
  },
  stats: () => {
    _runStats.total = depositTotalJobs;
    _runStats.verified = depositVerifiedOk;
    _runStats.failed = depositFailedCount;
    _runStats.deferred = depositDeferredCount;
    return _runStats;
  },
});
