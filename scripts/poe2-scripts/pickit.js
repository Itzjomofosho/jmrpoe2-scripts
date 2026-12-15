import { POE2Cache, isPassiveBoneWallEntity, isEncounterDaemonEntity, entityHasWorldItem } from './poe2_cache.js';
import { MB } from './movement_broker.js';
import { noteRealProgress } from './core/nav/progress_feed.js';
import { stopMovement } from './movement.js';
import { Settings, coerceScalarToDefaultType } from './Settings.js';
import {
  readInventory,
  buildOccupancyFromInv,
  stacksIntoExistingBag,
  hasCursorItem,
  INV,
  EXPANDED_GRID_W,
  EXPANDED_GRID_H,
} from './inventory.js';
import {
  isInGameMemorySafe,
  isUserPtr,
  unwrapWorldItemEntity,
  readItemQuality,
  readItemSockets,
  readWorldItemMetadata,
} from './core/offsets.js';
import {
  isEmbeddedWindowMode,
  hasSuiteModule,
  isSuiteModuleEnabled,
  requestOpenSuiteModule,
  onSessionReset,
  claimSuiteAction,
  SUITE_ACTION_BANDS,
} from './core/unified_menu_host.js';
import { buildInteractPacket, sendPacketSafe, isValidServerEntityId } from './core/packets.js';
import { createSafeStore, deepClone } from './core/safe_store.js';
import { SessionLedger } from './core/session_ledger.js';
import { computeEffectiveVitals } from './core/trigger_engine.js';
import {
  PALETTE,
  colorToU32,
  escImGui,
  rawDrawText,
  fitTextToWidth,
  getCachedMV,
  getEffectiveAvailWidth,
  withTheme,
  withWindow,
  withChild,
  withTable,
  withCombo,
  withAccordion,
  statusBadge,
  progressMeter,
  dockButton,
  uiButton,
  uiConfirmButton,
  uiToggle,
  uiSliderInt,
  uiRangeSliderInt,
  uiSearchBox,
  uiTextInput,
  uiSparkline,
  uiKpiStrip,
  uiPresetStrip,
  uiChipGroup,
  uiSortableTableHeader,
  uiHelpMarker,
  uiWrappedText,
  uiEmptyState,
  isExpertMode,
  segmentedTabs,
  gradientDivider,
  gradientHeaderBar,
  withCard,
  safeInvisibleButton,
  setStandaloneWindowHints,
  pushToast,
} from './core/imgui_theme.js';
import {
  isGoldCoinItem,
  isWaystoneT15Plus,
  getWaystoneTier,
  isTabletItem,
  isLogbookItem,
  isCharmItem,
  classifyAugment,
  getAugmentSubtypeLabel,
  WAYSTONE_CLASSES,
  TABLET_CLASSES,
  LOGBOOK_CLASSES,
} from './generated/item_taxonomy.js';
import {
  resolveUniqueByArtKey,
  getUniquesByBaseType,
  resolveUniqueCandidates,
} from './generated/poe2_uniques_index.js';
import { isInSekhemaTrial } from './core/sekhema_guard.js';
import { isNonMapArea } from './generated/world_areas_db.js';
import {
  isCellLocked,
  isItemInLockedCell,
  toggleCellLocked,
  lockColumn,
  getLockedCellCount,
} from './core/inventory_locks.js';

const _RX_H0 = /^\/(.+)\/([gimsuy]+)$/;
const _RX_H1 = /^BaseType\s*(==|=)?\s*(.+)$/i;
const _RX_H2 = /[.*+?^${}()|[\]\\]/g;
const _RX_H3 = /^Class\s*(?:==|=)?\s*(.+)$/i;
const _RX_H4 = /^Rarity\s*(>=|<=|==|=|>|<)?\s*(Normal|Magic|Rare|Unique)/i;
const _RX_H5 = /^StackSize\s*(>=|<=|==|=|>|<)?\s*(\d+)/i;
const _RX_H6 = /^WaystoneTier\s*(>=|<=|==|=|>|<)?\s*(\d+)/i;
const _RX_H7 = /^Width\s*(>=|<=|==|=|>|<)?\s*(\d+)/i;
const _RX_H8 = /^Height\s*(>=|<=|==|=|>|<)?\s*(\d+)/i;
const _RX_H9 = /^ItemLevel\s*(>=|<=|==|=|>|<)?\s*(\d+)/i;
const _RX_H10 = /^UnidentifiedItemTier\s*(>=|<=|==|=|>|<)?\s*(\d+)/i;
const _RX_H11 = /^Quality\s*(>=|<=|==|=|>|<)?\s*(\d+)/i;
const _RX_H12 = /^Sockets\s*(>=|<=|==|=|>|<)?\s*(\d+)/i;
const _RX_H13 = /^Corrupted\s+(True|False|1|0)/i;
const _RX_H14 = /^(?:true|1)$/i;
const _RX_H15 = /^Identified\s+(True|False|1|0)/i;
const _RX_H16 = /^SetFontSize\s+(\d+)/i;
const _RX_H17 = /\r?\n/;
const _RX_H18 = /#.*$/;
const _RX_H19 = /^Show\b/i;
const _RX_H20 = /^Hide\b/i;
const _RX_H21 = /\/TowerAugment\//i;
const _RX_H22 = /\/Maps\/|Waystone|MapKeyTier/i;
const _RX_H23 = /\/Sanctum\/|Djinn\s*Barya|ItemisedSanctum/i;
const _RX_H24 = /Breachstone/i;
const _RX_H25 = /Simulacrum|Sacred\s*Bloom|AtlasCurrency/i;
const _RX_H26 = /IncursionArm|Transcendent.*Arm/i;
const _RX_H27 = /IncursionLeg|Transcendent.*Leg/i;
const _RX_H28 = /\/MapFragments?\//i;
const _RX_H29 = /\/SoulCores?\//i;
const _RX_H30 = /\/Currency\//i;
const _RX_H31 = /\/Gems?\//i;
const _RX_H32 = /\/Jewels?\//i;
const _RX_H33 = /WorldItem/i;
const _RX_H34 = /gold/i;

const PLUGIN_NAME = 'pickit';
const FILTERS_FILE = 'pickit_filters.json';
const MOUSE_BTN_LEFT = 0;
const MOUSE_BTN_RIGHT = 1;

const RARITY = Object.freeze({
  NORMAL: 0,
  MAGIC: 1,
  RARE: 2,
  UNIQUE: 3,
});

const RARITY_LABELS = ['Normal', 'Magic', 'Rare', 'Unique'];
const RARITY_COLORS = [
  [0.82, 0.84, 0.88, 1.0],
  [0.38, 0.56, 1.0, 1.0],
  [0.98, 0.85, 0.25, 1.0],
  [0.98, 0.52, 0.14, 1.0],
];

const QUOTE_CHIPS = [
  { id: 'c', label: 'Chaos', tone: 'gold', tooltip: 'Display EV in Chaos Orbs' },
  { id: 'ex', label: 'Exalt', tone: 'cyan', tooltip: 'Display EV in Exalted Orbs' },
  { id: 'div', label: 'Divine', tone: 'amber', tooltip: 'Display EV in Divine Orbs' },
];

const CONDITION_TYPES = [
  { id: 'path_contains', label: 'Path contains', valueType: 'string', hint: '/SoulCores/, /Pinnacle/' },
  { id: 'path_not_contains', label: 'Path NOT contains', valueType: 'string', hint: 'GoldCoin, flask' },
  { id: 'path_regex', label: 'Path regex', valueType: 'string', hint: '/(Sanctum|Ultimatum|Relics)/' },
  { id: 'item_class', label: 'Item Class (1.0)', valueType: 'string', hint: 'TowerAugmentation, Map, Breachstone' },
  { id: 'augment_subtype', label: 'Augment Subtype', valueType: 'string', hint: 'Rune, SoulCore, Idol, AbyssalEye' },
  { id: 'base_name_contains', label: 'Base name contains', valueType: 'string', hint: 'Uncut, Ring' },
  { id: 'base_name_exact', label: 'Base name exact ==', valueType: 'string', hint: 'Heavy Belt' },
  { id: 'base_name_not_contains', label: 'Base name NOT contains', valueType: 'string', hint: 'Crude, Rusted' },
  { id: 'base_name_regex', label: 'Base name regex', valueType: 'string', hint: '\\bTier\\s*(?:1[5-9]|[2-9]\\d)\\b' },
  { id: 'unique_name_contains', label: 'Unique name contains', valueType: 'string', hint: 'Temporalis, Headhunter' },
  { id: 'name_contains', label: 'Item name contains (ID)', valueType: 'string', hint: 'Anguish Panorama' },
  { id: 'rarity', label: 'Rarity ==', valueType: 'rarity', hint: '' },
  { id: 'rarity_min', label: 'Rarity at least', valueType: 'rarity', hint: '' },
  { id: 'rarity_max', label: 'Rarity at most', valueType: 'rarity', hint: '' },
  { id: 'stack_size_min', label: 'Stack size >=', valueType: 'number', hint: '5' },
  { id: 'stack_size_max', label: 'Stack size <=', valueType: 'number', hint: '10' },
  { id: 'stack_size_eq', label: 'Stack size ==', valueType: 'number', hint: '1' },
  { id: 'grid_size_max', label: 'Grid size <= (w*h)', valueType: 'number', hint: '4' },
  { id: 'grid_width_min', label: 'Grid width >=', valueType: 'number', hint: '1' },
  { id: 'grid_width_max', label: 'Grid width <=', valueType: 'number', hint: '2' },
  { id: 'grid_height_min', label: 'Grid height >=', valueType: 'number', hint: '1' },
  { id: 'grid_height_max', label: 'Grid height <=', valueType: 'number', hint: '2' },
  { id: 'waystone_tier_min', label: 'Waystone Tier >=', valueType: 'number', hint: '15' },
  { id: 'waystone_tier_max', label: 'Waystone Tier <=', valueType: 'number', hint: '14' },
  { id: 'waystone_tier_eq', label: 'Waystone Tier ==', valueType: 'number', hint: '15' },
  { id: 'ilvl_range', label: 'Item Level Range', valueType: 'range_ilvl', hint: '75..84' },
  { id: 'ilvl_min', label: 'Item Level >=', valueType: 'number', hint: '80' },
  { id: 'ilvl_max', label: 'Item Level <=', valueType: 'number', hint: '84' },
  { id: 'ev_chaos_range', label: 'Market EV Range (c)', valueType: 'range_ev', hint: '5..500' },
  { id: 'ev_chaos_min', label: 'Market EV >= (chaos)', valueType: 'number', hint: '5' },
  { id: 'ev_chaos_max', label: 'Market EV <= (chaos)', valueType: 'number', hint: '100' },
  { id: 'ev_per_cell_min', label: 'Market EV/cell >= (c)', valueType: 'number', hint: '2' },
  { id: 'unid_tier', label: 'Unid tier ==', valueType: 'number', hint: '5' },
  { id: 'unid_tier_min', label: 'Unid tier >=', valueType: 'number', hint: '5' },
  { id: 'unid_tier_max', label: 'Unid tier <=', valueType: 'number', hint: '2' },
  { id: 'quality_min', label: 'Quality >= (%)', valueType: 'number', hint: '10' },
  { id: 'quality_max', label: 'Quality <= (%)', valueType: 'number', hint: '20' },
  { id: 'sockets_min', label: 'Sockets >=', valueType: 'number', hint: '1' },
  { id: 'sockets_max', label: 'Sockets <=', valueType: 'number', hint: '2' },
  { id: 'identified', label: 'Identified (0=no, 1=yes)', valueType: 'number', hint: '0' },
  { id: 'corrupted', label: 'Corrupted (0=no, 1=yes)', valueType: 'number', hint: '1' },
];

const FILTER_CLASS_PATH_MAP = Object.freeze({
  'stackable currency': '/Currency/|AtlasCurrency',
  currency: '/Currency/|AtlasCurrency',
  'atlas currency': 'AtlasCurrency|Simulacrum|SacredBloom',
  waystones: '/Maps/|Waystone|MapKey',
  maps: '/Maps/|Waystone|MapKey',
  map: '/Maps/|Waystone|MapKey',
  'skill gems': '/Gems?/|SkillGem',
  'support gems': '/Gems?/|SupportGem',
  'spirit gems': '/Gems?/|SpiritGem',
  'uncut skill gems': '/Gems?/.*UncutSkill|UncutSkillGem',
  'uncut support gems': '/Gems?/.*UncutSupport|UncutSupportGem',
  'uncut spirit gems': '/Gems?/.*UncutSpirit|UncutSpiritGem',
  'body armours': '/Armours/BodyArmours/',
  helmets: '/Armours/Helmets/',
  gloves: '/Armours/Gloves/',
  boots: '/Armours/Boots/',
  shields: '/Armours/Shields/',
  bucklers: '/Armours/Shields/.*Buckler|/Armours/Bucklers/',
  foci: '/Armours/Focus/|/Armours/Foci/',
  quivers: '/Quivers/',
  bows: '/Weapons/TwoHandWeapons/Bows/|/Bows/',
  crossbows: '/Weapons/TwoHandWeapons/Crossbows/|Crossbow',
  wands: '/Weapons/OneHandWeapons/Wands/|/Wands/',
  staves: '/Weapons/TwoHandWeapons/Staves/|/Staves/',
  quarterstaves: '/Weapons/TwoHandWeapons/Quarterstaves/|Quarterstaff',
  sceptres: '/Weapons/OneHandWeapons/Sceptres/|Sceptre',
  'one hand maces': '/Weapons/OneHandWeapons/OneHandMaces/',
  'two hand maces': '/Weapons/TwoHandWeapons/TwoHandMaces/',
  'one hand swords': '/Weapons/OneHandWeapons/OneHandSwords/',
  'two hand swords': '/Weapons/TwoHandWeapons/TwoHandSwords/',
  'one hand axes': '/Weapons/OneHandWeapons/OneHandAxes/',
  'two hand axes': '/Weapons/TwoHandWeapons/TwoHandAxes/',
  spears: '/Weapons/.*Spears?|/Spears/',
  flails: '/Weapons/.*Flails?|/Flails/',
  claws: '/Weapons/.*Claws?|/Claws/',
  daggers: '/Weapons/.*Daggers?|/Daggers/',
  talismans: '/Weapons/.*Talismans?|Talisman',
  'life flasks': '/Flasks/.*Life|LifeFlask',
  'mana flasks': '/Flasks/.*Mana|ManaFlask',
  rings: '/Rings/',
  amulets: '/Amulets/',
  belts: '/Belts/',
  jewels: '/Jewels/',
  relics: '/Relics/|/Sanctum/|ItemisedSanctum',
  'trial coins': '/Sanctum/|ItemisedSanctum|DjinnBarya',
  'itemised sanctum': '/Sanctum/|ItemisedSanctum',
  'soul cores': '/SoulCores?/|\\bSoulCore\\b',
  runes: '/SoulCores?/|Rune',
  socketables: '/SoulCores?/|\\bSoulCore\\b|Rune|Idol|AbyssalEye|CongealedMist|AugmentAnoint',
  augments: '/SoulCores?/|\\bSoulCore\\b|Rune|Idol|AbyssalEye|CongealedMist|AugmentAnoint',
  'congealed mist': 'CongealedMist|AugmentAnoint|Raven-Touched',
  'inscribed fates': '(?:Deadly|Victorious|Cowardly).*Fate|UltimatumFate|InscribedFate|/Ultimatum/',
  'delirium liquids':
    'Liquid(?:Ire|Guilt|Greed|Paranoia|Envy|Disgust|Despair|Fear|Suffering|Isolation)|DeliriumLiquid|DistilledEmotion',
  'distilled emotions':
    'Liquid(?:Ire|Guilt|Greed|Paranoia|Envy|Disgust|Despair|Fear|Suffering|Isolation)|DeliriumLiquid|DistilledEmotion',
  'abyssal bones': 'Jawbone|Collarbone|Cranium|Vertebrae|AbyssalBone|Abyss.*Rib',
  tablets: '/TowerAugment/|TowerAugmentation',
  'precursor tablets': '/TowerAugment/|TowerAugmentation',
  'tower augmentation': '/TowerAugment/|TowerAugmentation',
  'map fragments': '/MapFragments?|Breachstone|AtlasCurrency',
  breachstones: 'Breachstone|/MapFragments?',
  'pinnacle keys': '/Pinnacle/|PinnacleKey',
  'expedition logbooks': '/Expedition/|Expedition2Logbook',
  'incursion limbs': '/Incursion/|IncursionArm|IncursionLeg|IncursionLimb',
  'incursion limb': '/Incursion/|IncursionArm|IncursionLeg|IncursionLimb',
  omens: '/Currency/|Omen',
  charms: '/Flasks/|Charm|UtilityFlask',
  'utility flasks': '/Flasks/|Charm|UtilityFlask',
});

const DEFAULT_SETTINGS = Object.freeze({
  enabled: false,
  minDistance: 0,
  maxDistance: 50,
  retryDelayMs: 2000,
  maxAttempts: 3,
  checkInventorySpace: true,
  showDebugInfo: false,
  useLineOfFireReachability: false,
  prioritizeByEv: true,
  goldMinStack: 1,
  rangeByTier: false,
  priceFloorChaos: 0,
  portalExclusionRadius: 12,
  noLootWhileEnemyWithin: 0,
  minLootEhpPct: 55,
  lazyLootMode: false,
  filterSetName: 'default',
  strictnessPreset: 'regular',
  uiAdvancedMode: false,
});

const INV_FULL_HOLD_ON = true;
const INV_FREE_TTL_MS = 600;
let _invSnapCache = null;
let _invSnapAt = -99999;
let _invFullHoldLogAt = 0;

let currentSettings = deepClone(DEFAULT_SETTINGS);
let currentPlayerName = null;
let settingsLoaded = false;
let _unsubAreaChange = null;
let _quoteCurrency = 'c';

let filterRules = getDefaultFilters();
let currentFilterSetName = 'default';
let availableFilterSets = ['default'];

let activeTabIdx = 0;
let editingRuleIndex = -1;
let selectedConditionType = 0;
let selectedRarityValue = 0;
let newRuleNameText = 'New Rule';
let conditionStringText = '';
let conditionNumberVal = 1;
let conditionRangeMin = 75;
let conditionRangeMax = 84;
let conditionEvRangeMin = 5;
let conditionEvRangeMax = 250;
let filterSetNameText = 'default';
let ruleSearchText = '';
let groundSearchText = '';
let dslImportText = '';

const _radarSortState = { colIdx: 3, colId: 'ev', asc: false };

let _radarCacheAt = 0;
let _radarCacheQuery = '';
let _radarCacheRows = [];
let _radarSortedMemo = null;

const NATIVE_TRANSITIONS_TTL_MS = 1000;
let _nativeTransCacheAt = 0;
let _nativeTransAreaKey = '';
let _nativeTransApi = null;
let _nativeTransCache = [];

const QUOTE_RATES_TTL_MS = 5000;
let _quoteRatesCache = null;

const _regexCache = new Map();
export function getCachedRegex(pattern) {
  const key = String(pattern || '');
  if (!key) return null;
  let rx = _regexCache.get(key);
  if (rx !== undefined) return rx;
  try {
    let body = key;
    let flags = 'i';
    const lit = _RX_H0.exec(key);
    if (lit) {
      body = lit[1];
      flags = lit[2].includes('i') ? lit[2] : lit[2] + 'i';
      flags = flags.replace(/[gy]/g, '');
    }
    rx = new RegExp(body, flags);
  } catch (_) {
    rx = null;
  }
  if (_regexCache.size > 256) _regexCache.clear();
  _regexCache.set(key, rx);
  return rx;
}

const INTERACT_PACE_MS = 120;
const STALE_CLEANUP_MS = 4500;
const BAN_TTL_MS = 120000;
const HIGH_EV_BAN_TTL_MS = 20000;
const PENDING_CONFIRM_TIMEOUT_MS = 8000;
const PENDING_CONFIRM_ABSENT_TICKS = 2;
const pickupAttempts = new Map();
const pendingPickups = new Map();
const fullBlockedLoggedIds = new Set();

const NO_ROOM_MAX = 24;
const NO_ROOM_TTL_MS = 20 * 60 * 1000;
const _noRoomDrops = new Map();

function noRoomKey(areaKey, path, gx, gy) {
  return `${areaKey}|${path || ''}|${Math.round(Number(gx) || 0)},${Math.round(Number(gy) || 0)}`;
}

export function rememberNoRoomDrop(areaKey, entity, itemData, chaosEv = 0, now = Date.now()) {
  if (!entity || !itemData) return '';
  const key = noRoomKey(areaKey, itemData.path, entity.gridX, entity.gridY);
  const prev = _noRoomDrops.get(key);
  if (prev) {
    prev.seenAt = now;
    return key;
  }
  if (_noRoomDrops.size >= NO_ROOM_MAX) {
    let worstKey = '';
    let worstEv = Infinity;
    for (const [k, v] of _noRoomDrops) {
      if (v.chaosEv < worstEv) {
        worstEv = v.chaosEv;
        worstKey = k;
      }
    }
    if (worstKey && worstEv <= (Number(chaosEv) || 0)) _noRoomDrops.delete(worstKey);
    else return '';
  }
  _noRoomDrops.set(key, {
    areaKey,
    path: itemData.path || '',
    name: getItemDisplayName(itemData),
    gx: Number(entity.gridX) || 0,
    gy: Number(entity.gridY) || 0,
    w: Math.max(1, itemData.gridWidth | 0),
    h: Math.max(1, itemData.gridHeight | 0),
    chaosEv: Number(chaosEv) || 0,
    seenAt: now,
  });
  return key;
}

export function forgetNoRoomDrop(areaKey, path, gx, gy) {
  return _noRoomDrops.delete(noRoomKey(areaKey === undefined ? getPickupAreaKey() : areaKey, path, gx, gy));
}

export function getRememberedNoRoomDrops(areaKey = getPickupAreaKey(), snap = null, now = Date.now()) {
  const out = [];
  for (const [k, v] of _noRoomDrops) {
    if (now - v.seenAt > NO_ROOM_TTL_MS) {
      _noRoomDrops.delete(k);
      continue;
    }
    if (v.areaKey !== areaKey) continue;
    if (snap && !canFitInSnapshot(snap, v.w, v.h)) continue;
    out.push(v);
  }
  out.sort((a, b) => b.chaosEv - a.chaosEv);
  return out;
}

export function clearNoRoomDrops() {
  _noRoomDrops.clear();
}

export const PICKUP_PROGRESS_CELLS = 2;
export const PICKUP_TRY_GAP_RESET_MS = 30000;

export function notePickupProgress(rec, dist, now, maxAtt) {
  if (!rec || !Number.isFinite(dist) || rec.attempts >= maxAtt) return false;
  const best = Number.isFinite(rec.bestDist) ? rec.bestDist : Infinity;
  if (dist + PICKUP_PROGRESS_CELLS <= best) {
    rec.bestDist = dist;
    if (rec.attempts > 0) {
      rec.attempts = 0;
      return true;
    }
    return false;
  }
  if (rec.attempts > 0 && rec.lastAttemptTime > 0 && now - rec.lastAttemptTime > PICKUP_TRY_GAP_RESET_MS) {
    rec.attempts = 0;
    return true;
  }
  return false;
}

export const LEASH_GOLD_SMALL = 18;
export const LEASH_GOLD_LARGE = 35;
export const LEASH_LOW_VALUE = 65;
const QUEST_ITEM_RX = /\/Quest|QuestItem/i;
const UNCUT_GEM_RX = /Uncut|UncutSkillGem|UncutSupportGem|UncutReservationGem/i;

export function pickupLeashCells(itemData, chaosEv) {
  if (!itemData) return Infinity;
  const path = String(itemData.path || '');
  if (QUEST_ITEM_RX.test(path) || UNCUT_GEM_RX.test(path) || UNCUT_GEM_RX.test(String(itemData.baseName || ''))) {
    return Infinity;
  }
  if (isGoldCoinItem({ metadata: path, baseName: itemData.baseName, itemClass: itemData.itemClass })) {
    return (Number(itemData.stackSize) || 0) < 20 ? LEASH_GOLD_SMALL : LEASH_GOLD_LARGE;
  }
  if ((Number(chaosEv) || 0) < 1) return LEASH_LOW_VALUE;
  return Infinity;
}

function failsTierLeash(itemData, chaosEv, dist) {
  return currentSettings.rangeByTier === true && dist > pickupLeashCells(itemData, chaosEv);
}

function passesLeashAndProgress(itemData, chaosEv, dist, attemptData, now, maxAtt) {
  if (failsTierLeash(itemData, chaosEv, dist)) return false;
  if (attemptData) notePickupProgress(attemptData, dist, now, maxAtt);
  return true;
}

export function priceFloorOverride(result, chaosEv, floor) {
  const f = Number(floor) || 0;
  if (f <= 0 || (result && result.matches)) return false;
  return (Number(chaosEv) || 0) >= f;
}

const NO_ROOM_ARRIVE_CELLS = 14;
const NO_ROOM_GONE_RADIUS = 6;
const NO_ROOM_ARRIVED_GIVEUP_MS = 20000;
export const NO_ROOM_CHASE_STALL_MS = 6000;
export const NO_ROOM_CHASE_GAIN_CELLS = 8;
export const NO_ROOM_CHASE_TICK_CAP_MS = 500;
export const NO_ROOM_CHASE_BAN_MS = 5 * 60 * 1000;

export function advanceNoRoomChase(v, d, now) {
  if (!v) return false;
  if (!Number.isFinite(v.chaseBest) || d + NO_ROOM_CHASE_GAIN_CELLS <= v.chaseBest) {
    v.chaseBest = d;
    v.chaseMs = 0;
    v.chaseAt = now;
    return false;
  }
  const dt =
    typeof v.chaseAt === 'number' && now > v.chaseAt ? Math.min(NO_ROOM_CHASE_TICK_CAP_MS, now - v.chaseAt) : 0;
  v.chaseAt = now;
  v.chaseMs = (v.chaseMs || 0) + dt;
  if (v.chaseMs < NO_ROOM_CHASE_STALL_MS) return false;
  v.chaseBannedUntil = now + NO_ROOM_CHASE_BAN_MS;
  v.chaseBest = NaN;
  v.chaseMs = 0;
  return true;
}

export function getNoRoomReturnTarget(player, now = Date.now(), snapOverride = null) {
  if (!currentSettings.enabled || _noRoomDrops.size === 0) return null;
  if (!player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) return null;
  if (POE2Cache.inLoadingTransition || hasCursorItem()) return null;
  const areaKey = getPickupAreaKey();
  const list = getRememberedNoRoomDrops(areaKey, snapOverride || invSnapshot(), now);
  let best = null;
  let bestD = Infinity;
  let nearItems = null;
  for (let i = 0; i < list.length; i++) {
    const v = list[i];
    if (v.chaseBannedUntil && now < v.chaseBannedUntil) continue;
    const d = Math.hypot(v.gx - player.gridX, v.gy - player.gridY);
    if (d <= NO_ROOM_ARRIVE_CELLS) {
      if (!nearItems) {
        try {
          nearItems =
            POE2Cache.getEntities({
              type: 'Item',
              maxDistance: NO_ROOM_ARRIVE_CELLS * 3,
              includeBuffs: false,
              includeTileEntities: true,
            }) || [];
        } catch (_) {
          nearItems = [];
        }
      }
      let present = false;
      for (let j = 0; j < nearItems.length; j++) {
        const it = nearItems[j];
        if (it && Math.hypot(it.gridX - v.gx, it.gridY - v.gy) <= NO_ROOM_GONE_RADIUS) {
          present = true;
          break;
        }
      }
      if (!present) forgetNoRoomDrop(areaKey, v.path, v.gx, v.gy);
      else if (!v.arrivedAt) v.arrivedAt = now;
      else if (now - v.arrivedAt > NO_ROOM_ARRIVED_GIVEUP_MS) forgetNoRoomDrop(areaKey, v.path, v.gx, v.gy);
      continue;
    }
    if (d < bestD) {
      bestD = d;
      best = v;
    }
  }
  if (best && advanceNoRoomChase(best, bestD, now)) {
    console.log(`[Pickit] chase stalled -> setting aside ${best.name} for 5 min`);
    return null;
  }
  return best ? { x: best.gx, y: best.gy, name: best.name, path: best.path, chaosEv: best.chaosEv, d: bestD } : null;
}

let _areaKeyName = null;
let _areaKeyInst = null;
let _areaKeyStr = 'a0';

function getPickupAreaKey() {
  const ai = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  if (!ai) return 'a0';
  const inst = ai.areaHash ?? ai.areaInstance ?? ai.instanceHash ?? 0;
  const name = ai.areaId || ai.areaName || ai.name || '';
  if (name !== _areaKeyName || inst !== _areaKeyInst) {
    _areaKeyName = name;
    _areaKeyInst = inst;
    _areaKeyStr = `${name}:${inst}`;
  }
  return _areaKeyStr;
}

const _pickupKeyMemo = new Map();
const PICKUP_KEY_MEMO_CAP = 512;

export function makePickupKey(entity) {
  if (!entity) return '';
  const id = Number(entity.id) || 0;
  const rawAddr = entity.address ?? entity.entityAddress ?? 0;
  const areaKey = getPickupAreaKey();
  const memo = typeof rawAddr === 'bigint' ? null : _pickupKeyMemo.get(id);
  if (memo && memo.addr === rawAddr && memo.area === areaKey) return memo.key;
  const addrStr =
    typeof rawAddr === 'bigint'
      ? rawAddr.toString(16)
      : Number.isFinite(Number(rawAddr)) && Number(rawAddr) > 0
        ? Math.trunc(Number(rawAddr)).toString(16)
        : '0';
  const key = `${areaKey}|${id}|${addrStr}`;
  if (typeof rawAddr !== 'bigint') {
    if (memo) {
      memo.addr = rawAddr;
      memo.area = areaKey;
      memo.key = key;
    } else {
      if (_pickupKeyMemo.size >= PICKUP_KEY_MEMO_CAP) _pickupKeyMemo.clear();
      _pickupKeyMemo.set(id, { addr: rawAddr, area: areaKey, key });
    }
  }
  return key;
}

function evSortBucket(evPerCell) {
  const v = Number(evPerCell) || 0;
  return v >= 5 ? Math.floor(v / 2) : 0;
}

export function compareLootCandidates(a, b, useEv = true) {
  if (useEv) {
    const bDiff = evSortBucket(b?.evPerCell) - evSortBucket(a?.evPerCell);
    if (bDiff !== 0) return bDiff;
  }
  const dDiff = (Number(a?.distance) || 0) - (Number(b?.distance) || 0);
  if (Math.abs(dDiff) > 1e-6) return dDiff;
  const evDiff = (Number(b?.chaosEv) || 0) - (Number(a?.chaosEv) || 0);
  if (Math.abs(evDiff) > 1e-6) return evDiff;
  return (Number(a?.entity?.id) || 0) - (Number(b?.entity?.id) || 0);
}
let lastPickupScanTime = 0;
let lastInteractAt = 0;
let lastCleanupScanMs = 0;

let lastPickupInfo = {
  name: '',
  path: '',
  id: 0,
  distance: 0,
  attempt: 0,
  time: 0,
  ruleName: '',
  blocked: false,
  blockReason: '',
  chaosEv: 0,
};

let stats = {
  itemsPickedUp: 0,
  goldPickedUp: 0,
  inventoryFullCount: 0,
  totalChaosPicked: 0,
};

const MAX_SPARK_SAMPLES = 36;
const SPARK_SAMPLE_MS = 2500;
let evSparkHistory = [0, 0];
let pickupSparkHistory = [0, 0];
let lastSparkSampleAt = 0;
const recentPickups = [];

function getQuoteRates(now = Date.now()) {
  if (_quoteRatesCache && now - _quoteRatesCache.ts < QUOTE_RATES_TTL_MS) {
    return _quoteRatesCache;
  }
  const div = Number(POE2Cache.getItemPriceChaos('Divine Orb')) || 0;
  const ex = Number(POE2Cache.getItemPriceChaos('Exalted Orb')) || 0;
  _quoteRatesCache = { ts: now, div: div > 0 ? div : 120, ex: ex > 0 ? ex : 1 };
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
    return `${(c / rates.ex).toFixed(1)}ex`;
  }
  return `${c.toFixed(1)}c`;
}

function recordTelemetrySample(now = Date.now(), force = false) {
  if (!force && now - lastSparkSampleAt < SPARK_SAMPLE_MS) return;
  lastSparkSampleAt = now;
  evSparkHistory.push(Number(stats.totalChaosPicked) || 0);
  if (evSparkHistory.length > MAX_SPARK_SAMPLES) evSparkHistory.shift();
  pickupSparkHistory.push(Number(stats.itemsPickedUp) || 0);
  if (pickupSparkHistory.length > MAX_SPARK_SAMPLES) pickupSparkHistory.shift();
}

function pushRecentPickup(entry) {
  recentPickups.unshift(entry);
  if (recentPickups.length > 16) recentPickups.length = 16;
  recordTelemetrySample(Date.now(), true);
}

function releasePickitLocks(haltMotion = false) {
  const heldMove =
    haltMotion &&
    POE2Cache._movementLockSource === PLUGIN_NAME &&
    (typeof POE2Cache.isMovementLocked !== 'function' || POE2Cache.isMovementLocked());
  if (heldMove) {
    try {
      stopMovement();
    } catch (_) {}
  }
  POE2Cache.releaseInteraction(PLUGIN_NAME);
  if (typeof POE2Cache.releaseMovementLock === 'function') {
    POE2Cache.releaseMovementLock(PLUGIN_NAME);
  } else if (POE2Cache._movementLockSource === PLUGIN_NAME) {
    POE2Cache.clearAllMovementLocks();
  }
}

export function getDefaultFilters() {
  return [
    {
      enabled: true,
      action: 'show',
      name: 'Campaign Quest Items',
      conditions: [{ type: 'path_contains', value: '/QuestItems/' }],
    },
    {
      enabled: true,
      action: 'show',
      name: 'Gold Piles',
      conditions: [
        { type: 'path_contains', value: 'GoldCoin' },
        { type: 'stack_size_min', value: 1 },
      ],
    },
    {
      enabled: true,
      action: 'show',
      name: 'Currency (Orbs & Omens)',
      conditions: [
        { type: 'path_contains', value: '/Currency/' },
        { type: 'path_not_contains', value: 'GoldCoin' },
      ],
    },
    {
      enabled: true,
      action: 'show',
      name: 'Runes, Soul Cores, Idols & Abyssal Eyes (1.0 Augments)',
      conditions: [
        {
          type: 'path_regex',
          value:
            '/SoulCores?/|\\bSoulCore\\b|/Runes?/|\\bRune\\b|/(?:Augments|Currency)/Talismans?/|Idol|AbyssalEye|CongealedMist|AugmentAnoint',
        },
      ],
    },
    {
      enabled: true,
      action: 'show',
      name: 'Uncut Skill / Spirit / Support Gems',
      conditions: [{ type: 'path_regex', value: '/Gems?/.*Uncut' }],
    },
    {
      enabled: true,
      action: 'show',
      name: 'Pinnacle Keys & Fragments',
      conditions: [{ type: 'path_contains', value: '/Pinnacle/' }],
    },
    {
      enabled: true,
      action: 'show',
      name: 'Reliquary Vault Keys',
      conditions: [{ type: 'path_contains', value: 'VaultKey' }],
    },
    {
      enabled: true,
      action: 'show',
      name: 'Expedition Logbooks & Saga Omens',
      conditions: [{ type: 'path_contains', value: '/Expedition/' }],
    },
    {
      enabled: true,
      action: 'show',
      name: 'Precursor Tablets (TowerAugmentation)',
      conditions: [{ type: 'item_class', value: 'TowerAugmentation' }],
    },
    {
      enabled: true,
      action: 'show',
      name: 'Breachstones, Atlas Currency & Map Fragments',
      conditions: [{ type: 'path_regex', value: '/MapFragments?|Breachstone|AtlasCurrency|Simulacrum' }],
    },
    {
      enabled: true,
      action: 'show',
      name: 'Sekhema & Ultimatum Trial Items',
      conditions: [{ type: 'path_regex', value: '/(Sanctum|Ultimatum|Relics)/|ItemisedSanctum|DjinnBarya' }],
    },
    {
      enabled: true,
      action: 'show',
      name: '1.0 League Drops (Liquids / Abyssal Bones / Coins / Wombgifts / Incursion Limbs)',
      conditions: [
        {
          type: 'path_regex',
          value:
            '/(AssassinCoins|Brequel|Incursion|Delirium)/|Incursion(?:Arm|Leg|Limb)|Liquid(?:Ire|Guilt|Greed|Paranoia|Envy|Disgust|Despair|Fear|Suffering|Isolation)|Jawbone|Collarbone|Cranium|Vertebrae',
        },
      ],
    },
    {
      enabled: false,
      action: 'show',
      name: 'Waystones T15+ Only',
      conditions: [
        { type: 'item_class', value: 'Map' },
        { type: 'waystone_tier_min', value: 15 },
      ],
    },
    {
      enabled: false,
      action: 'show',
      name: 'Waystones (Any)',
      conditions: [{ type: 'item_class', value: 'Map' }],
    },
    {
      enabled: true,
      action: 'show',
      name: 'High EV Market Items (>= 5c)',
      conditions: [{ type: 'ev_chaos_min', value: 5 }],
    },
    {
      enabled: false,
      action: 'show',
      name: 'Tier 4+ UnID Rares',
      conditions: [
        { type: 'rarity_min', value: RARITY.RARE },
        { type: 'identified', value: 0 },
        { type: 'unid_tier_min', value: 4 },
      ],
    },
    {
      enabled: false,
      action: 'show',
      name: 'Salvage Gear (Quality >= 10%)',
      conditions: [{ type: 'quality_min', value: 10 }],
    },
    {
      enabled: false,
      action: 'show',
      name: 'Salvage Gear (Sockets >= 1)',
      conditions: [{ type: 'sockets_min', value: 1 }],
    },
    {
      enabled: false,
      action: 'show',
      name: 'Rare+ Items',
      conditions: [{ type: 'rarity_min', value: RARITY.RARE }],
    },
    {
      enabled: true,
      action: 'show',
      name: 'Unique Items',
      conditions: [{ type: 'rarity', value: RARITY.UNIQUE }],
    },
  ];
}

const STRICTNESS_PRESETS = [
  {
    id: 'campaign_leveling',
    label: 'Campaign',
    tone: 'cyan',
    desc: 'Unattended Acts 1-6 leveling: Quest Items, Gold, Currency, Runes, Uncut Gems, Uniques, Rares & Salvage Gear (Quality/Sockets).',
    goldMinStack: 1,
    buildRules: () => {
      const rules = getDefaultFilters();
      for (let i = 0; i < rules.length; i++) {
        if (
          rules[i].name === 'Rare+ Items' ||
          rules[i].name === 'Salvage Gear (Quality >= 10%)' ||
          rules[i].name === 'Salvage Gear (Sockets >= 1)'
        ) {
          rules[i].enabled = true;
        }
      }
      return rules;
    },
  },
  {
    id: 'league_start',
    label: 'League Start',
    tone: 'emerald',
    desc: 'Broad pickup: Gold, all Currency, Cores/Runes, Uncut Gems, all Waystones, Tablets, Rares & Uniques (EV >= 1c).',
    goldMinStack: 1,
    buildRules: () => {
      const rules = getDefaultFilters();
      for (let i = 0; i < rules.length; i++) {
        if (rules[i].name === 'Waystones (Any)' || rules[i].name === 'Rare+ Items') rules[i].enabled = true;
        if (rules[i].name === 'High EV Market Items (>= 5c)') {
          rules[i].name = 'Market EV (>= 1c)';
          rules[i].conditions = [{ type: 'ev_chaos_min', value: 1 }];
        }
      }
      return rules;
    },
  },
  {
    id: 'regular',
    label: 'Regular',
    tone: 'gold',
    desc: 'Balanced mapping: Gold >= 25, Currency, Cores/Runes, Uncut Gems, Tablets, Fragments, T11+ Waystones, Tier 4+ UnID Rares, Uniques & EV >= 3c.',
    goldMinStack: 25,
    buildRules: () => {
      const rules = getDefaultFilters();
      for (let i = 0; i < rules.length; i++) {
        if (rules[i].name === 'Tier 4+ UnID Rares') rules[i].enabled = true;
        if (rules[i].name === 'Waystones T15+ Only') {
          rules[i].enabled = true;
          rules[i].name = 'Waystones T11+';
          rules[i].conditions = [
            { type: 'item_class', value: 'Map' },
            { type: 'waystone_tier_min', value: 11 },
          ];
        }
        if (rules[i].name === 'High EV Market Items (>= 5c)') {
          rules[i].name = 'High EV Market Items (>= 3c)';
          rules[i].conditions = [{ type: 'ev_chaos_min', value: 3 }];
        }
      }
      return rules;
    },
  },
  {
    id: 'strict_endgame',
    label: 'Strict Endgame',
    tone: 'amber',
    desc: 'Fast T15+ mapping: Gold >= 100, Currency, Cores/Runes, Tablets, Pinnacle/Breachstones, T15+ Waystones, Tier 5 UnID Rares, Uniques & EV >= 8c.',
    goldMinStack: 100,
    buildRules: () => {
      const rules = getDefaultFilters();
      for (let i = 0; i < rules.length; i++) {
        if (rules[i].name === 'Waystones T15+ Only') rules[i].enabled = true;
        if (rules[i].name === 'Tier 4+ UnID Rares') {
          rules[i].enabled = true;
          rules[i].name = 'Tier 5 UnID Rares';
          rules[i].conditions = [
            { type: 'rarity_min', value: RARITY.RARE },
            { type: 'identified', value: 0 },
            { type: 'unid_tier_min', value: 5 },
          ];
        }
        if (rules[i].name === 'Rare+ Items' || rules[i].name === 'Waystones (Any)') rules[i].enabled = false;
        if (rules[i].name === 'High EV Market Items (>= 5c)') {
          rules[i].name = 'High EV Market Items (>= 8c)';
          rules[i].conditions = [{ type: 'ev_chaos_min', value: 8 }];
        }
      }
      return rules;
    },
  },
  {
    id: 'uber_divs',
    label: 'Uber Currency+Divs',
    tone: 'crimson',
    desc: 'Ultra-strict juice: Gold >= 250, EV >= 20c, Pinnacle/Vault/Breachstones, Tablets, Tier 5 UnID Rares & T15+ Waystones only.',
    goldMinStack: 250,
    buildRules: () => [
      {
        enabled: true,
        action: 'show',
        name: 'Gold Piles (>= 250)',
        conditions: [
          { type: 'path_contains', value: 'GoldCoin' },
          { type: 'stack_size_min', value: 250 },
        ],
      },
      {
        enabled: true,
        action: 'show',
        name: 'Uber Market EV (>= 20c)',
        conditions: [{ type: 'ev_chaos_min', value: 20 }],
      },
      {
        enabled: true,
        action: 'show',
        name: 'Pinnacle, Vault Keys & Breachstones',
        conditions: [{ type: 'path_regex', value: '/Pinnacle/|VaultKey|Breachstone|AtlasCurrency' }],
      },
      {
        enabled: true,
        action: 'show',
        name: '1.0 High-Tier Liquids, Ancient Bones & Fates',
        conditions: [
          {
            type: 'path_regex',
            value:
              'Liquid(?:Fear|Suffering|Isolation)|Ancient.*(?:Jawbone|Rib|Collarbone|Cranium|Vertebrae)|(?:Deadly|Victorious|Cowardly).*Fate|UltimatumFate|InscribedFate|Simulacrum|SacredBloom|CongealedMist|AugmentAnoint',
          },
        ],
      },
      {
        enabled: true,
        action: 'show',
        name: 'Precursor Tablets',
        conditions: [{ type: 'item_class', value: 'TowerAugmentation' }],
      },
      {
        enabled: true,
        action: 'show',
        name: 'Tier 5 UnID Rares',
        conditions: [
          { type: 'rarity_min', value: RARITY.RARE },
          { type: 'identified', value: 0 },
          { type: 'unid_tier_min', value: 5 },
        ],
      },
      {
        enabled: true,
        action: 'show',
        name: 'Waystones T15+ Only',
        conditions: [
          { type: 'item_class', value: 'Map' },
          { type: 'waystone_tier_min', value: 15 },
        ],
      },
    ],
  },
];

function applyStrictnessPreset(presetId) {
  const pr = STRICTNESS_PRESETS.find((p) => p.id === presetId);
  if (!pr) return false;
  filterRules = pr.buildRules();
  editingRuleIndex = -1;
  saveSettingsBatch({
    goldMinStack: pr.goldMinStack,
    strictnessPreset: pr.id,
  });
  saveFilterRules(true);
  pushToast('Pickit Strictness', `Applied "${pr.label}" (${filterRules.length} rules)`, pr.tone || 'gold', 2.4);
  return true;
}

const filterStore = createSafeStore({
  path: FILTERS_FILE,
  defaults: { default: getDefaultFilters() },
  debounceMs: 500,
  validate: (obj) => {
    const out = obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : {};
    if (!Array.isArray(out.default) || out.default.length === 0) {
      out.default = getDefaultFilters();
    }
    for (const key of Object.keys(out)) {
      if (!Array.isArray(out[key])) continue;
      for (const r of out[key]) {
        if (r && typeof r === 'object' && 'enabled' in r) r.enabled = coerceScalarToDefaultType(r.enabled, true);
      }
    }
    return out;
  },
});

function loadFilterRules() {
  try {
    const parsed = filterStore.load();
    availableFilterSets = Object.keys(parsed);
    const setRules = parsed[currentFilterSetName];
    if (Array.isArray(setRules) && setRules.length > 0) {
      filterRules = deepClone(setRules);
    } else {
      filterRules = getDefaultFilters();
    }
  } catch (_) {
    filterRules = getDefaultFilters();
    availableFilterSets = ['default'];
  }
}

function saveFilterRules(immediate = false) {
  try {
    const all = filterStore.get();
    all[currentFilterSetName] = deepClone(filterRules);
    filterStore.markDirty();
    filterStore.flush(immediate);
    availableFilterSets = Object.keys(all);
  } catch (e) {
    console.error('[Pickit] Failed to save filters:', e);
  }
}

function switchFilterSet(setName) {
  saveFilterRules(true);
  currentFilterSetName = (setName || '').trim() || 'default';
  filterSetNameText = currentFilterSetName;
  saveSetting('filterSetName', currentFilterSetName);
  const all = filterStore.get();
  availableFilterSets = Object.keys(all);
  filterRules = Array.isArray(all[currentFilterSetName]) ? deepClone(all[currentFilterSetName]) : getDefaultFilters();
}

function pushNumericDslCondition(conditions, op, rawVal, types) {
  const n = parseInt(rawVal, 10);
  if (!Number.isFinite(n)) return;
  const normOp = op || '==';
  if (normOp === '>=') {
    conditions.push({ type: types.min, value: n });
  } else if (normOp === '>') {
    conditions.push({ type: types.min, value: n + 1 });
  } else if (normOp === '<=') {
    conditions.push({ type: types.max, value: n });
  } else if (normOp === '<') {
    conditions.push({ type: types.max, value: Math.max(0, n - 1) });
  } else if (types.eq) {
    conditions.push({ type: types.eq, value: n });
  } else {
    conditions.push({ type: types.min, value: n });
    conditions.push({ type: types.max, value: n });
  }
}

function extractQuotedOrTokens(rest) {
  const tokens = [];
  const rx = /"([^"]+)"|(\S+)/g;
  let m;
  while ((m = rx.exec(rest)) !== null) {
    const tok = (m[1] || m[2] || '').trim();
    if (tok && tok !== '==' && tok !== '=' && tok !== '>=' && tok !== '<=' && tok !== '>' && tok !== '<') {
      tokens.push(tok);
    }
  }
  return tokens;
}

const DSL_STYLE_DIRECTIVE_RX =
  /^(?:SetFontSize|SetTextColor|SetBorderColor|SetBackgroundColor|PlayAlertSound|PlayAlertSoundPositional|CustomAlertSound|DisableDropSound|EnableDropSound|MinimapIcon|PlayEffect|Continue)\b/i;

function parseDslClauseLine(raw, cur) {
  const mBase = raw.match(_RX_H1);
  if (mBase) {
    const exact = mBase[1] === '==';
    const bases = extractQuotedOrTokens(mBase[2]);
    if (bases.length === 1) {
      cur.name = `${cur.show ? '' : '[Hide] '}${bases[0]}`;
      cur.conditions.push({ type: exact ? 'base_name_exact' : 'base_name_contains', value: bases[0] });
    } else if (bases.length > 1) {
      cur.name = `${cur.show ? '' : '[Hide] '}${bases[0]} (+${bases.length - 1})`;
      const escaped = bases.map((b) => b.replace(_RX_H2, '\\$&')).join('|');
      cur.conditions.push({ type: 'base_name_regex', value: exact ? `^(?:${escaped})$` : `(${escaped})` });
    }
    return true;
  }

  const mClass = raw.match(_RX_H3);
  if (mClass) {
    const classes = extractQuotedOrTokens(mClass[1]);
    if (classes.length > 0) {
      const patterns = classes.map((c) => FILTER_CLASS_PATH_MAP[c.toLowerCase()] || c.replace(_RX_H2, '\\$&'));
      cur.conditions.push({ type: 'path_regex', value: `(${patterns.join('|')})` });
    }
    return true;
  }

  const mRar = raw.match(_RX_H4);
  if (mRar) {
    const rarMap = { normal: 0, magic: 1, rare: 2, unique: 3 };
    const rVal = rarMap[mRar[2].toLowerCase()];
    if (rVal !== undefined) {
      pushNumericDslCondition(cur.conditions, mRar[1] || '==', String(rVal), {
        min: 'rarity_min',
        max: 'rarity_max',
        eq: 'rarity',
      });
    }
    return true;
  }

  const mStack = raw.match(_RX_H5);
  if (mStack) {
    pushNumericDslCondition(cur.conditions, mStack[1] || '>=', mStack[2], {
      min: 'stack_size_min',
      max: 'stack_size_max',
      eq: 'stack_size_eq',
    });
    return true;
  }

  const mTier = raw.match(_RX_H6);
  if (mTier) {
    pushNumericDslCondition(cur.conditions, mTier[1] || '>=', mTier[2], {
      min: 'waystone_tier_min',
      max: 'waystone_tier_max',
      eq: 'waystone_tier_eq',
    });
    return true;
  }

  const mWidth = raw.match(_RX_H7);
  if (mWidth) {
    pushNumericDslCondition(cur.conditions, mWidth[1] || '<=', mWidth[2], {
      min: 'grid_width_min',
      max: 'grid_width_max',
    });
    return true;
  }

  const mHeight = raw.match(_RX_H8);
  if (mHeight) {
    pushNumericDslCondition(cur.conditions, mHeight[1] || '<=', mHeight[2], {
      min: 'grid_height_min',
      max: 'grid_height_max',
    });
    return true;
  }

  const mIlvl = raw.match(_RX_H9);
  if (mIlvl) {
    pushNumericDslCondition(cur.conditions, mIlvl[1] || '>=', mIlvl[2], {
      min: 'ilvl_min',
      max: 'ilvl_max',
    });
    return true;
  }

  const mUnidTier = raw.match(_RX_H10);
  if (mUnidTier) {
    pushNumericDslCondition(cur.conditions, mUnidTier[1] || '>=', mUnidTier[2], {
      min: 'unid_tier_min',
      max: 'unid_tier_max',
      eq: 'unid_tier',
    });
    return true;
  }

  const mQual = raw.match(_RX_H11);
  if (mQual) {
    pushNumericDslCondition(cur.conditions, mQual[1] || '>=', mQual[2], {
      min: 'quality_min',
      max: 'quality_max',
    });
    return true;
  }

  const mSock = raw.match(_RX_H12);
  if (mSock) {
    pushNumericDslCondition(cur.conditions, mSock[1] || '>=', mSock[2], {
      min: 'sockets_min',
      max: 'sockets_max',
    });
    return true;
  }

  const mCorr = raw.match(_RX_H13);
  if (mCorr) {
    cur.conditions.push({ type: 'corrupted', value: _RX_H14.test(mCorr[1]) ? 1 : 0 });
    return true;
  }

  const mIdent = raw.match(_RX_H15);
  if (mIdent) {
    cur.conditions.push({ type: 'identified', value: _RX_H14.test(mIdent[1]) ? 1 : 0 });
    return true;
  }

  const mFont = raw.match(_RX_H16);
  if (mFont) {
    cur.fontSize = parseInt(mFont[1], 10) || 0;
    return true;
  }

  return DSL_STYLE_DIRECTIVE_RX.test(raw);
}

export function parseLootFilterDsl(text) {
  const lines = String(text || '').split(_RX_H17);
  const rules = [];
  let cur = null;

  const flushBlock = () => {
    if (!cur) return;
    if (cur.conditions.length > 0 && (!cur.hasUnsupportedClause || cur.show)) {
      const rule = {
        enabled: true,
        action: cur.show ? 'show' : 'hide',
        name: cur.name,
        conditions: cur.conditions,
      };
      if (cur.fontSize > 0) rule.fontSize = cur.fontSize;
      rules.push(rule);
    }
    cur = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].replace(_RX_H18, '').trim();
    if (!raw) continue;

    if (_RX_H19.test(raw)) {
      flushBlock();
      cur = {
        show: true,
        name: `Imported Show #${rules.length + 1}`,
        conditions: [],
        fontSize: 0,
        hasUnsupportedClause: false,
      };
      continue;
    }
    if (_RX_H20.test(raw)) {
      flushBlock();
      cur = {
        show: false,
        name: `Imported Hide #${rules.length + 1}`,
        conditions: [],
        fontSize: 0,
        hasUnsupportedClause: false,
      };
      continue;
    }
    if (!cur) continue;

    if (!parseDslClauseLine(raw, cur)) {
      cur.hasUnsupportedClause = true;
    }
  }

  flushBlock();
  return rules;
}

function isPickitWorldSafe() {
  if (POE2Cache.inLoadingTransition) return false;
  const api = POE2Cache.getRawPOE2();
  if (api && !isInGameMemorySafe(api)) return false;
  const areaInfo = POE2Cache.getAreaInfo();
  if (areaInfo && areaInfo.isLoaded === false) return false;
  return true;
}

function loadPlayerSettings() {
  if (!isPickitWorldSafe()) return false;
  const player = POE2Cache.getLocalPlayer();
  const pName = Settings.getValidPlayerName(player);
  if (!pName) return false;

  if (currentPlayerName !== pName) {
    currentPlayerName = pName;
    const saved = Settings.get(PLUGIN_NAME, DEFAULT_SETTINGS);
    currentSettings = {
      ...deepClone(DEFAULT_SETTINGS),
      ...(saved && typeof saved === 'object' ? saved : {}),
    };
    currentFilterSetName = String(currentSettings.filterSetName || 'default').trim() || 'default';
    filterSetNameText = currentFilterSetName;
    loadFilterRules();
    settingsLoaded = true;
    return true;
  }
  return false;
}

function saveSetting(key, value) {
  currentSettings[key] = value;
  Settings.set(PLUGIN_NAME, key, value);
}

const QOL_KEYS = Object.freeze(['rangeByTier', 'priceFloorChaos']);
export function setPickitQolSetting(key, value) {
  if (!QOL_KEYS.includes(key)) return false;
  saveSetting(key, key === 'rangeByTier' ? value === true : Math.max(0, Number(value) || 0));
  return true;
}

export function getPickitQolSetting(key) {
  return QOL_KEYS.includes(key) ? currentSettings[key] : undefined;
}

function saveSettingsBatch(patch) {
  if (!patch || typeof patch !== 'object') return;
  const keys = Object.keys(patch);
  if (keys.length === 0) return;
  for (let i = 0; i < keys.length; i++) {
    currentSettings[keys[i]] = patch[keys[i]];
  }
  if (typeof Settings.setMultiple === 'function') {
    Settings.setMultiple(PLUGIN_NAME, patch);
  } else {
    for (let i = 0; i < keys.length; i++) {
      Settings.set(PLUGIN_NAME, keys[i], patch[keys[i]]);
    }
  }
}

const _groundDetailCache = new Map();
const MAX_GROUND_DETAIL_CACHE = 256;

function handleAreaChange() {
  pickupAttempts.clear();
  pendingPickups.clear();
  fullBlockedLoggedIds.clear();
  _groundDetailCache.clear();
  _invSnapCache = null;
  _radarCacheRows = [];
  _radarCacheAt = 0;
  _radarSortedMemo = null;
  _nativeTransCacheAt = 0;
  _nativeTransAreaKey = '';
  _nativeTransApi = null;
  _nativeTransCache = [];
  _quoteRatesCache = null;
  releasePickitLocks(true);
}

onSessionReset(() => {
  handleAreaChange();
  clearNoRoomDrops();
  currentPlayerName = null;
  settingsLoaded = false;
  stats = {
    itemsPickedUp: 0,
    goldPickedUp: 0,
    inventoryFullCount: 0,
    totalChaosPicked: 0,
  };
  recentPickups.length = 0;
  evSparkHistory = [0, 0];
  pickupSparkHistory = [0, 0];
  lastSparkSampleAt = 0;
  lastPickupInfo = {
    name: '',
    path: '',
    id: 0,
    distance: 0,
    attempt: 0,
    time: 0,
    ruleName: '',
    blocked: false,
    blockReason: '',
    chaosEv: 0,
  };
});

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

const ITEM_CLASS_ALIASES = Object.freeze({
  waystone: 'Map',
  waystones: 'Map',
  map: 'Map',
  maps: 'Map',
  toweraugment: 'TowerAugmentation',
  toweraugmentation: 'TowerAugmentation',
  tablet: 'TowerAugmentation',
  tablets: 'TowerAugmentation',
  expeditionlogbook: 'Expedition2Logbooks',
  expedition2logbooks: 'Expedition2Logbooks',
  logbook: 'Expedition2Logbooks',
  logbooks: 'Expedition2Logbooks',
  mapfragments: 'MapFragment',
  mapfragment: 'MapFragment',
});

function normalizeItemClassAlias(rawClass) {
  const trimmed = String(rawClass || '').trim();
  if (!trimmed) return '';
  if (WAYSTONE_CLASSES.has(trimmed)) return 'Map';
  if (TABLET_CLASSES.has(trimmed)) return 'TowerAugmentation';
  if (LOGBOOK_CLASSES.has(trimmed)) return 'Expedition2Logbooks';
  return ITEM_CLASS_ALIASES[trimmed.toLowerCase()] || trimmed;
}

function inferItemClass1_0(path, baseName, displayName, explicitClass) {
  const normalizedExplicit = normalizeItemClassAlias(explicitClass);
  if (normalizedExplicit) return normalizedExplicit;
  const probe = `${path || ''} ${baseName || ''} ${displayName || ''}`;
  const itemLike = { metadata: path, baseName, fullName: displayName };

  if (isTabletItem(itemLike) || _RX_H21.test(path)) return 'TowerAugmentation';
  if (getWaystoneTier(itemLike) > 0 || _RX_H22.test(probe)) return 'Map';
  if (_RX_H23.test(probe)) return 'ItemisedSanctum';
  if (_RX_H24.test(probe)) return 'Breachstone';
  if (_RX_H25.test(probe)) return 'AtlasCurrency';
  if (_RX_H26.test(probe)) return 'IncursionArm';
  if (_RX_H27.test(probe)) return 'IncursionLeg';
  if (isLogbookItem(itemLike)) return 'Expedition2Logbooks';
  if (isCharmItem(itemLike)) return 'UtilityFlask';
  if (_RX_H28.test(path)) return 'MapFragment';
  if (classifyAugment(itemLike) || _RX_H29.test(path)) return 'SoulCore';
  if (_RX_H30.test(path)) return 'Currency';
  if (_RX_H31.test(path)) return 'Gem';
  if (_RX_H32.test(path)) return 'Jewel';
  return '';
}

function getEnabledGroundProbeNeeds() {
  const rules = filterRules;
  let needQuality = false;
  let needSockets = false;
  let needMods = false;
  if (!Array.isArray(rules)) return { needQuality, needSockets, needMods };
  for (let i = 0; i < rules.length; i++) {
    const r = rules[i];
    if (!r || !r.enabled || !Array.isArray(r.conditions)) continue;
    for (let c = 0; c < r.conditions.length; c++) {
      const t = r.conditions[c]?.type;
      if (t === 'quality_min' || t === 'quality_max') needQuality = true;
      else if (t === 'sockets_min' || t === 'sockets_max') needSockets = true;
      else if (
        t === 'ilvl_min' ||
        t === 'ilvl_max' ||
        t === 'ilvl_range' ||
        t === 'corrupted' ||
        t === 'identified' ||
        t === 'unid_tier' ||
        t === 'unid_tier_min' ||
        t === 'unid_tier_max'
      ) {
        needMods = true;
      }
    }
  }
  return { needQuality, needSockets, needMods };
}

function probeGroundWorldItemDetails(entity, needs) {
  if (!entity || !isUserPtr(entity.address)) return null;
  if (!needs.needQuality && !needs.needSockets && !needs.needMods) return null;
  const rawPoe = POE2Cache.getRawPOE2?.() || null;
  if (!rawPoe || POE2Cache.inLoadingTransition || !isInGameMemorySafe(rawPoe)) return null;

  const key = `${entity.id || 0}:${entity.address}`;
  let rec = _groundDetailCache.get(key) || null;
  if (
    rec &&
    (!needs.needQuality || rec.probedQuality) &&
    (!needs.needSockets || rec.probedSockets) &&
    (!needs.needMods || rec.probedMods)
  ) {
    return rec;
  }

  const inner = unwrapWorldItemEntity(rawPoe, entity.address);
  const target = isUserPtr(inner) ? inner : entity.address;
  if (!rec) {
    if (_groundDetailCache.size >= MAX_GROUND_DETAIL_CACHE) {
      const oldest = _groundDetailCache.keys().next().value;
      if (oldest !== undefined) _groundDetailCache.delete(oldest);
    }
    rec = {
      quality: 0,
      sockets: 0,
      itemLevel: 0,
      corrupted: false,
      identified: null,
      unidentifiedTier: 0,
      probedMods: false,
      probedQuality: false,
      probedSockets: false,
    };
    _groundDetailCache.set(key, rec);
  }

  if (needs.needQuality && !rec.probedQuality) {
    rec.probedQuality = true;
    try {
      rec.quality = readItemQuality(rawPoe, target) || 0;
    } catch (_) {
      rec.quality = 0;
    }
  }
  if (needs.needSockets && !rec.probedSockets) {
    rec.probedSockets = true;
    try {
      const sk = readItemSockets(rawPoe, target);
      if (sk && sk.hasSocketComponent && sk.socketCountKnown) {
        rec.sockets = Number(sk.totalSockets ?? sk.sockets ?? 0) || 0;
      }
    } catch (_) {
      rec.sockets = 0;
    }
  }
  if (needs.needMods && !rec.probedMods) {
    rec.probedMods = true;
    if (typeof rawPoe.getItemMods === 'function') {
      try {
        const m = rawPoe.getItemMods(target);
        if (m && m.isValid) {
          rec.itemLevel = Number(m.generationLevel || 0) || 0;
          rec.corrupted = Boolean(m.corrupted || m.twiceCorrupted);
          rec.identified = m.identified !== false;
          rec.unidentifiedTier = Number(m.unidentifiedTier || 0) || 0;
        }
      } catch (_) {}
    }
  }
  return rec;
}

function resolveWorldUniqueName(uniqueArtKey, baseName = '') {
  const raw = String(uniqueArtKey || '').trim();
  if (!raw) return '';
  const resolved = resolveUniqueByArtKey(raw);
  if (Array.isArray(resolved) && resolved.length === 1) return resolved[0];
  if (Array.isArray(resolved) && resolved.length > 1 && baseName) {
    const byBase = getUniquesByBaseType(baseName);
    if (Array.isArray(byBase) && byBase.length > 0) {
      const baseSet = new Set(byBase);
      const narrow = resolved.filter((nm) => baseSet.has(nm));
      if (narrow.length === 1) return narrow[0];
    }
  }
  if (baseName) {
    const cand = resolveUniqueCandidates({ artPath: raw, baseName }, { allowClassFallback: false });
    if (cand && !cand.ambiguous && Array.isArray(cand.names) && cand.names.length === 1) {
      return cand.names[0];
    }
  }
  return raw;
}

function resolveGroundDynamicFields(entity) {
  let identified = Boolean(entity.worldItemIdentified ?? entity.mods?.identified);
  let corrupted = Boolean(
    entity.worldItemCorrupted || entity.corrupted || entity.mods?.corrupted || entity.mods?.twiceCorrupted
  );
  let itemLevel = Number(entity.worldItemLevel ?? entity.itemLevel ?? entity.mods?.generationLevel ?? 0) || 0;
  let unidentifiedTier = Number(entity.worldItemUnidentifiedTier ?? entity.mods?.unidentifiedTier ?? 0) || 0;
  let quality = Number(entity.worldItemQuality ?? entity.quality ?? entity.itemQuality ?? 0) || 0;
  let sockets =
    Number(entity.worldItemSockets ?? entity.sockets ?? entity.socketCount ?? entity.socketInfo?.totalSockets ?? 0) ||
    0;

  const needs = getEnabledGroundProbeNeeds();
  const missingProbeField =
    (needs.needQuality && quality <= 0) ||
    (needs.needSockets && sockets <= 0) ||
    (needs.needMods && itemLevel <= 0 && !entity.mods);
  if (missingProbeField && isUserPtr(entity.address)) {
    const probed = probeGroundWorldItemDetails(entity, needs);
    if (probed) {
      if (quality <= 0 && probed.quality > 0) quality = probed.quality;
      if (sockets <= 0 && probed.sockets > 0) sockets = probed.sockets;
      if (itemLevel <= 0 && probed.itemLevel > 0) itemLevel = probed.itemLevel;
      if (!corrupted && probed.corrupted) corrupted = true;
      if (entity.worldItemIdentified === undefined && !entity.mods && probed.identified !== null) {
        identified = probed.identified;
      }
      if (unidentifiedTier <= 0 && probed.unidentifiedTier > 0) unidentifiedTier = probed.unidentifiedTier;
    }
  }
  return { identified, corrupted, itemLevel, unidentifiedTier, quality, sockets };
}

function _hydrateWorldItemLiveMeta(entity, path, baseName, hasWorldItem) {
  if (path || baseName || !isUserPtr(entity.address)) return null;
  const isGroundWrapper =
    hasWorldItem ||
    entity.entityType === 'Item' ||
    entity.entityType === 'WorldItem' ||
    _RX_H33.test(String(entity.baseEntityPath || entity.path || entity.name || ''));
  if (!isGroundWrapper) return null;
  const rawPoe = POE2Cache.getRawPOE2?.() || null;
  if (!rawPoe || POE2Cache.inLoadingTransition || !isInGameMemorySafe(rawPoe)) return null;
  return readWorldItemMetadata(rawPoe, entity);
}

function getItemData(entity) {
  let path = entity.worldItemName || entity.itemPath || entity.metadataPath || '';
  let baseName = entity.worldItemBaseName || '';
  let uniqueArtKey = entity.worldItemUniqueName || '';
  let rarity = entity.worldItemRarity !== undefined ? entity.worldItemRarity : -1;
  let stackSize = entity.worldItemStackSize || 0;
  let hasWorldItem = entityHasWorldItem(entity);
  const hydratedMeta = _hydrateWorldItemLiveMeta(entity, path, baseName, hasWorldItem);
  if (hydratedMeta) {
    hasWorldItem = true;
    path = hydratedMeta.path || path;
    baseName = hydratedMeta.baseName || baseName;
    uniqueArtKey = uniqueArtKey || hydratedMeta.uniqueArtKey || '';
    if (rarity < 0 && hydratedMeta.rarity >= 0) rarity = hydratedMeta.rarity;
    if (stackSize <= 0 && hydratedMeta.stackSize > 0) stackSize = hydratedMeta.stackSize;
  }

  const uniqueDisplayName = resolveWorldUniqueName(uniqueArtKey, baseName);
  const displayName = entity.worldItemDisplayName || uniqueDisplayName || baseName || '';
  const rawW = Number(entity.worldItemGridWidth ?? entity.baseGridWidth ?? 1);
  const rawH = Number(entity.worldItemGridHeight ?? entity.baseGridHeight ?? 1);
  const gridWidth = Number.isFinite(rawW) && rawW >= 1 && rawW <= 4 ? Math.trunc(rawW) : 1;
  const gridHeight = Number.isFinite(rawH) && rawH >= 1 && rawH <= 6 ? Math.trunc(rawH) : 1;
  const inferredTier = getWaystoneTier({ metadata: path, baseName, fullName: displayName });
  const itemClass = inferItemClass1_0(path, baseName, displayName, entity.worldItemClass || entity.itemClass);
  const augmentSubtype = classifyAugment({ metadata: path, baseName, fullName: displayName, itemClass }) || '';
  const dyn = resolveGroundDynamicFields(entity);
  const identified =
    entity.worldItemIdentified !== undefined || entity.mods
      ? dyn.identified
      : hydratedMeta && hydratedMeta.identified !== null
        ? hydratedMeta.identified
        : dyn.identified;
  const corrupted = dyn.corrupted || Boolean(hydratedMeta?.corrupted);
  const itemLevel = dyn.itemLevel > 0 ? dyn.itemLevel : Number(hydratedMeta?.itemLevel || 0) || 0;
  const unidentifiedTier =
    dyn.unidentifiedTier > 0 ? dyn.unidentifiedTier : Number(hydratedMeta?.unidentifiedTier || 0) || 0;

  return {
    path,
    entityPath: entity.baseEntityPath || entity.path || entity.name || '',
    baseName,
    uniqueName: uniqueDisplayName || uniqueArtKey,
    uniqueArtKey,
    rarity,
    stackSize,
    gridWidth,
    gridHeight,
    identified,
    corrupted,
    itemLevel,
    unidentifiedTier,
    quality: dyn.quality,
    sockets: dyn.sockets,
    displayName,
    hasWorldItem,
    itemClass,
    augmentSubtype,
    mapTier: inferredTier > 0 ? inferredTier : 0,
  };
}

function getItemChaosEv(item) {
  if (!item) return 0;
  const uniqName = item.uniqueName || resolveWorldUniqueName(item.uniqueArtKey);
  const unitEv =
    POE2Cache.getItemPriceChaos({
      uniqueName: uniqName,
      name: item.displayName || uniqName || item.baseName,
      fullName: item.displayName || uniqName,
      baseName: item.baseName,
      worldItemName: item.path,
      worldItemBaseName: item.baseName,
      worldItemDisplayName: item.displayName || uniqName,
    }) || 0;
  if (unitEv <= 0) return 0;
  const stack = Math.max(1, item.stackSize || 1);
  return unitEv * stack;
}

function resolveItemWaystoneTier(item) {
  return getWaystoneTier({
    metadata: item.path,
    baseName: item.baseName,
    fullName: item.displayName,
    mapTier: item.mapTier,
    itemClass: item.itemClass,
  });
}

function evalNumericRangeCondition(actual, value) {
  if (value && typeof value === 'object') {
    const lo = Number(value.min);
    const hi = Number(value.max);
    if (Number.isFinite(lo) && actual < lo) return false;
    if (Number.isFinite(hi) && hi > 0 && actual > hi) return false;
    return true;
  }
  return actual >= (Number(value) || 0);
}

const CONDITION_EVALUATORS = Object.freeze({
  path_contains: (item, _val, str) =>
    Boolean(str) && `${item.path || ''} ${item.itemClass || ''}`.toLowerCase().includes(str),
  path_not_contains: (item, _val, str) =>
    !str || !`${item.path || ''} ${item.itemClass || ''}`.toLowerCase().includes(str),
  path_regex: (item, val) => {
    const rx = getCachedRegex(val);
    return rx ? rx.test(`${item.path || ''} ${item.itemClass || ''}`) : false;
  },
  item_class: (item, _val, str) => {
    const itemCls = normalizeItemClassAlias(item.itemClass).toLowerCase();
    const targetCls = normalizeItemClassAlias(str).toLowerCase();
    return Boolean(targetCls) && itemCls === targetCls;
  },
  augment_subtype: (item, _val, str) =>
    Boolean(str.trim()) &&
    (String(item.augmentSubtype || '').toLowerCase() === str ||
      String(getAugmentSubtypeLabel(item.augmentSubtype) || '').toLowerCase() === str),
  base_name_contains: (item, _val, str) => Boolean(str) && (item.baseName || '').toLowerCase().includes(str),
  base_name_exact: (item, _val, str) =>
    Boolean(str.trim()) && (item.baseName || '').trim().toLowerCase() === str.trim(),
  base_name_not_contains: (item, _val, str) => !str || !(item.baseName || '').toLowerCase().includes(str),
  base_name_regex: (item, val) => {
    const rx = getCachedRegex(val);
    return rx ? rx.test(item.baseName || item.displayName || '') : false;
  },
  unique_name_contains: (item, _val, str) =>
    Boolean(str) &&
    `${item.uniqueName || ''} ${item.uniqueArtKey || ''} ${item.displayName || ''}`.toLowerCase().includes(str),
  name_contains: (item, _val, str) => Boolean(str) && (item.displayName || '').toLowerCase().includes(str),
  rarity: (item, val) => item.rarity === val,
  rarity_min: (item, val) => item.rarity >= val,
  rarity_max: (item, val) => item.rarity >= 0 && item.rarity <= val,
  unid_tier: (item, val) => (item.unidentifiedTier || 0) === Number(val),
  unid_tier_min: (item, val) => (item.unidentifiedTier || 0) >= Number(val),
  unid_tier_max: (item, val) => (item.unidentifiedTier || 0) <= Number(val),
  quality_min: (item, val) => (item.quality || 0) >= Number(val),
  quality_max: (item, val) => (item.quality || 0) <= Number(val),
  sockets_min: (item, val) => (item.sockets || 0) >= Number(val),
  sockets_max: (item, val) => (item.sockets || 0) <= Number(val),
  identified: (item, val) => (item.identified ? 1 : 0) === (val ? 1 : 0),
  corrupted: (item, val) => (item.corrupted ? 1 : 0) === (val ? 1 : 0),
  stack_size_min: (item, val) => (item.stackSize || 0) >= Number(val),
  stack_size_max: (item, val) => (item.stackSize || 0) <= Number(val),
  stack_size_eq: (item, val) => (item.stackSize || 0) === Number(val),
  grid_size_max: (item, val) => (item.gridWidth || 1) * (item.gridHeight || 1) <= Number(val),
  grid_width_min: (item, val) => (item.gridWidth || 1) >= Number(val),
  grid_width_max: (item, val) => (item.gridWidth || 1) <= Number(val),
  grid_height_min: (item, val) => (item.gridHeight || 1) >= Number(val),
  grid_height_max: (item, val) => (item.gridHeight || 1) <= Number(val),
  waystone_tier_min: (item, val) => {
    const minT = Number(val) || 15;
    if (minT === 15) {
      return isWaystoneT15Plus({
        metadata: item.path,
        baseName: item.baseName,
        fullName: item.displayName,
        mapTier: item.mapTier,
        itemClass: item.itemClass,
      });
    }
    return resolveItemWaystoneTier(item) >= minT;
  },
  waystone_tier_max: (item, val) => {
    const tier = resolveItemWaystoneTier(item);
    return tier > 0 && tier <= Number(val);
  },
  waystone_tier_eq: (item, val) => {
    const tier = resolveItemWaystoneTier(item);
    return tier > 0 && tier === Number(val);
  },
  ilvl_min: (item, val) => (item.itemLevel || 0) >= Number(val),
  ilvl_max: (item, val) => (item.itemLevel || 0) > 0 && (item.itemLevel || 0) <= Number(val),
  ilvl_range: (item, val) => (item.itemLevel || 0) > 0 && evalNumericRangeCondition(item.itemLevel || 0, val),
  ev_chaos_min: (item, val) => getItemChaosEv(item) >= (Number(val) || 0),
  ev_chaos_max: (item, val) => getItemChaosEv(item) <= (Number(val) || 0),
  ev_chaos_range: (item, val) => evalNumericRangeCondition(getItemChaosEv(item), val),
  ev_per_cell_min: (item, val) => {
    const cells = Math.max(1, (item.gridWidth || 1) * (item.gridHeight || 1));
    return getItemChaosEv(item) / cells >= (Number(val) || 0);
  },
});

const LARGE_RULESET_WARN = 400;

function ruleImportKey(r) {
  try {
    return JSON.stringify([r && r.action, r && r.conditions, (r && r.fontSize) || 0]);
  } catch (_) {
    return null;
  }
}

export function appendNewRules(target, incoming) {
  const seen = new Set();
  for (let i = 0; i < target.length; i++) {
    const k = ruleImportKey(target[i]);
    if (k) seen.add(k);
  }
  let added = 0;
  for (let i = 0; i < incoming.length; i++) {
    const k = ruleImportKey(incoming[i]);
    if (k && seen.has(k)) continue;
    if (k) seen.add(k);
    target.push(incoming[i]);
    added++;
  }
  return added;
}

export function evaluateCondition(condition, item) {
  if (!condition || !item) return false;
  const fn = Object.prototype.hasOwnProperty.call(CONDITION_EVALUATORS, condition.type)
    ? CONDITION_EVALUATORS[condition.type]
    : null;
  if (!fn) return false;
  return Boolean(fn(item, condition.value, (condition.value ?? '').toString().toLowerCase()));
}

export function isGoldTargetingRule(rule) {
  if (!rule) return false;
  if (_RX_H34.test(String(rule.name || ''))) return true;
  if (Array.isArray(rule.conditions)) {
    for (let i = 0; i < rule.conditions.length; i++) {
      const c = rule.conditions[i];
      if (!c) continue;
      if (
        (c.type === 'path_contains' ||
          c.type === 'path_regex' ||
          c.type === 'base_name_contains' ||
          c.type === 'base_name_exact' ||
          c.type === 'base_name_regex') &&
        _RX_H34.test(String(c.value || ''))
      ) {
        return true;
      }
    }
  }
  return false;
}

function matchesFilterRules(item) {
  if (!item) return { matches: false };
  const isWorldItem =
    (item.entityPath || '').toLowerCase().includes('worlditem') ||
    item.hasWorldItem ||
    (item.path && item.path.length > 0);
  if (!isWorldItem) return { matches: false };

  const itemIsGold = isGoldCoinItem({ metadata: item.path, baseName: item.baseName, itemClass: item.itemClass });
  const minGold = Math.max(1, (currentSettings.goldMinStack ?? DEFAULT_SETTINGS.goldMinStack) | 0);
  if (itemIsGold && (item.stackSize || 0) < minGold) {
    return { matches: false };
  }

  for (let i = 0; i < filterRules.length; i++) {
    const rule = filterRules[i];
    if (!rule || !rule.enabled) continue;
    if (!Array.isArray(rule.conditions) || rule.conditions.length === 0) continue;
    if (itemIsGold && !isGoldTargetingRule(rule)) continue;

    let allMatch = true;
    for (let c = 0; c < rule.conditions.length; c++) {
      if (!evaluateCondition(rule.conditions[c], item)) {
        allMatch = false;
        break;
      }
    }

    if (allMatch) {
      if (rule.action === 'hide') {
        return { matches: false, hidden: true, ruleName: rule.name };
      }
      return { matches: true, ruleName: rule.name };
    }
  }

  return { matches: false };
}

function matchFilterOrPriceFloor(itemData) {
  const result = matchesFilterRules(itemData);
  if (!result.matches) applyPriceFloor(result, itemData);
  return result;
}

function applyPriceFloor(result, itemData) {
  const floor = Number(currentSettings.priceFloorChaos) || 0;
  if (floor <= 0 || !result || result.matches || !itemData) return false;
  if (isGoldCoinItem({ metadata: itemData.path, baseName: itemData.baseName, itemClass: itemData.itemClass })) {
    return false;
  }
  if (!priceFloorOverride(result, getItemChaosEv(itemData), floor)) return false;
  result.matches = true;
  result.ruleName = 'price floor';
  return true;
}

function buildBagSignature(items) {
  if (!Array.isArray(items) || items.length === 0) return { handles: new Set(), totalStacks: 0, count: 0 };
  const handles = new Set();
  let totalStacks = 0;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!it) continue;
    if (it.handle != null) handles.add(it.handle);
    totalStacks += Math.max(1, Number(it.stack ?? it.stackSize ?? 1) || 1);
  }
  return { handles, totalStacks, count: items.length };
}

function invSnapshot(force = false) {
  const now = Date.now();
  if (!force && _invSnapCache && now - _invSnapAt < INV_FREE_TTL_MS) return _invSnapCache;
  _invSnapAt = now;
  let snap = { width: 12, height: 5, free: 0, occ: new Uint8Array(60), items: [], readable: false };
  try {
    const inv = readInventory(INV.MAIN);
    if (inv) {
      const grid = buildOccupancyFromInv(inv);
      const W = grid ? grid.width : 12;
      const H = grid ? grid.height : 5;
      const occ = new Uint8Array(W * H);
      let free = 0;
      for (let i = 0; i < occ.length; i++) {
        if (grid && grid.occupied[i]) {
          occ[i] = 1;
        } else {
          free++;
        }
      }
      snap = {
        width: W,
        height: H,
        free,
        occ,
        items: Array.isArray(inv.items) ? inv.items : [],
        readable: true,
        extra: null,
      };
      const ext = readExpandedGridSnapshot();
      if (ext) {
        snap.extra = ext;
        snap.free += ext.free;
        if (ext.items.length > 0) snap.items = snap.items.concat(ext.items);
      }
    }
  } catch (_) {
    snap = { width: 12, height: 5, free: 0, occ: new Uint8Array(60), items: [], readable: false };
  }
  _invSnapCache = snap;
  return snap;
}

export function canFitInSnapshot(snap, w, h) {
  if (!snap || !snap.readable || !snap.occ) return false;
  const iw = Math.max(1, w | 0);
  const ih = Math.max(1, h | 0);
  if (snap.free < iw * ih) return false;
  if (_fitsInGrid(snap.occ, snap.width || 12, snap.height || 5, iw, ih)) return true;
  const ext = snap.extra;
  return Boolean(ext && ext.occ && _fitsInGrid(ext.occ, ext.width, ext.height, iw, ih));
}

function readExpandedGridSnapshot() {
  let inv;
  try {
    inv = readInventory(INV.EXPANDED);
  } catch (_) {
    inv = null;
  }
  if (!inv || inv.rawBoxesX !== EXPANDED_GRID_W || inv.rawBoxesY !== EXPANDED_GRID_H) return null;
  const grid = buildOccupancyFromInv(inv);
  if (!grid) return null;
  const occ = new Uint8Array(grid.width * grid.height);
  let free = 0;
  for (let i = 0; i < occ.length; i++) {
    if (grid.occupied[i]) occ[i] = 1;
    else free++;
  }
  const items = Array.isArray(inv.items) ? inv.items : [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it && typeof it === 'object' && it._invId !== INV.EXPANDED && Object.isExtensible(it)) {
      try {
        it._invId = INV.EXPANDED;
      } catch (_) {}
    }
  }
  return { width: grid.width, height: grid.height, occ, free, items };
}

function snapshotTotalCells(snap) {
  const base = (snap.width || 12) * (snap.height || 5);
  const ext = snap.extra;
  return Math.max(1, base + (ext && ext.width > 0 && ext.height > 0 ? ext.width * ext.height : 0));
}

function _fitsInGrid(occ, W, H, iw, ih) {
  if (!occ || iw > W || ih > H) return false;
  const maxX = W - iw;
  const maxY = H - ih;
  for (let y = 0; y <= maxY; y++) {
    for (let x = 0; x <= maxX; x++) {
      let fits = true;
      for (let dy = 0; dy < ih && fits; dy++) {
        const rowOff = (y + dy) * W + x;
        for (let dx = 0; dx < iw; dx++) {
          if (occ[rowOff + dx] !== 0) {
            fits = false;
            break;
          }
        }
      }
      if (fits) return true;
    }
  }
  return false;
}

const GOLD_VACUUM_ON = true;
const WALK_THROUGH_RANGE = 24;

function isWalkThroughLoot(itemData) {
  if (!itemData) return false;
  return isGoldCoinItem({
    metadata: itemData.path,
    baseName: itemData.baseName || itemData.uniqueName,
    itemClass: itemData.itemClass,
  });
}

function ensurePickitReadyForMapper() {
  if (!settingsLoaded) {
    loadPlayerSettings();
  }
  if (!Array.isArray(filterRules) || filterRules.length === 0) {
    loadFilterRules();
  }
}

const PORTAL_HAZARD_RX = /AreaTransition|TownPortal|MultiplexPortal/i;
const PORTAL_HAZARD_DECOR_RX = /\/effects\/|\\effects\\|portal\s*blocker|portal\s*platform|portalfx/i;
const LOOT_BLOCK_DAEMON_RX =
  /DarknessDaemon|BitterGuyWifeChasingDaemon|DeliriumSkillDaemonMonster|CurseZone|SkitterMine|BossCannon/i;

export function isPortalHazardEntity(we) {
  if (!we || !Number.isFinite(we.gridX) || !Number.isFinite(we.gridY)) return false;
  if (we.isTargetable === false) return false;
  const hay = `${we.baseEntityPath || we.path || ''} ${we.name || ''} ${we.renderName || ''}`;
  if (!hay.trim() || PORTAL_HAZARD_DECOR_RX.test(hay)) return false;
  return PORTAL_HAZARD_RX.test(hay);
}

function collectNearbyPortalHazards(maxDist, portalExcl) {
  const hazards = [];
  if (portalExcl <= 0) return hazards;
  const seen = new Set();
  const addIfHazard = (we) => {
    if (!isPortalHazardEntity(we)) return;
    const key = we.id
      ? `id:${we.id}`
      : `pos:${Math.round(we.gridX)},${Math.round(we.gridY)}:${we.baseEntityPath || we.name || ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    hazards.push(we);
  };
  const scanDist = maxDist * 1.5;
  const portals =
    POE2Cache.getEntities({
      nameContains: 'Portal',
      maxDistance: scanDist,
      lightweight: true,
      includeTileEntities: true,
    }) || [];
  for (let i = 0; i < portals.length; i++) addIfHazard(portals[i]);

  const transitions =
    POE2Cache.getEntities({
      nameContains: 'AreaTransition',
      maxDistance: scanDist,
      lightweight: true,
      includeTileEntities: true,
    }) || [];
  for (let i = 0; i < transitions.length; i++) addIfHazard(transitions[i]);

  const api = POE2Cache.getRawPOE2();
  if (api && typeof api.getAreaTransitions === 'function') {
    const nowMs = Date.now();
    const areaKey = getPickupAreaKey();
    let nativeTrans = _nativeTransCache;
    if (
      _nativeTransApi !== api ||
      _nativeTransAreaKey !== areaKey ||
      nowMs - _nativeTransCacheAt >= NATIVE_TRANSITIONS_TTL_MS
    ) {
      try {
        const raw = api.getAreaTransitions();
        nativeTrans = Array.isArray(raw) ? raw : [];
      } catch (_) {
        nativeTrans = [];
      }
      _nativeTransCache = nativeTrans;
      _nativeTransCacheAt = nowMs;
      _nativeTransAreaKey = areaKey;
      _nativeTransApi = api;
    }
    for (let i = 0; i < nativeTrans.length; i++) {
      const nt = nativeTrans[i];
      if (!nt || !Number.isFinite(nt.gridX) || !Number.isFinite(nt.gridY)) continue;
      addIfHazard({
        ...nt,
        baseEntityPath: nt.baseEntityPath || nt.path || nt.name || 'AreaTransition',
      });
    }
  }
  return hazards;
}

function isNearPortalHazard(entity, portalHazards, portalExcl) {
  if (portalExcl <= 0 || portalHazards.length === 0) return false;
  for (let i = 0; i < portalHazards.length; i++) {
    const ph = portalHazards[i];
    if (Math.hypot(entity.gridX - ph.gridX, entity.gridY - ph.gridY) <= portalExcl) {
      return true;
    }
  }
  return false;
}

function failsLazyLootCylinder(player, entity, dist) {
  if (!currentSettings.lazyLootMode) return false;
  const dz = Math.abs((Number(entity.worldZ) || 0) - (Number(player.worldZ) || 0));
  const dxyWorld =
    Number.isFinite(entity.worldX) && Number.isFinite(player.worldX)
      ? Math.hypot(entity.worldX - player.worldX, (entity.worldY || 0) - (player.worldY || 0))
      : dist * (250 / 23);
  return dz > 50 || dxyWorld > 275;
}

export function isBlockingLootHostile(e) {
  if (!e || e.isLocalPlayer === true) return false;
  if (e.isAlive === false || e.isDead === true) return false;
  if (
    e.isHostile === false ||
    e.isFriendly === true ||
    e.isAllied === true ||
    e.isMine === true ||
    e.entityType === 'MonsterFriendly' ||
    e.entitySubtype === 'MonsterFriendly' ||
    e.reaction === 1
  ) {
    return false;
  }
  if (e.isTargetable === false || e.isHiddenMonster === true) return false;
  if (e.cannotBeDamaged === true || e.cannotBeDamagedByNonPlayer === true) return false;
  if (Number.isFinite(e.healthMax) && e.healthMax > 0 && Number.isFinite(e.healthCurrent) && e.healthCurrent <= 0) {
    return false;
  }
  const hay = `${e.baseEntityPath || e.path || e.name || ''}`;
  if (hay && LOOT_BLOCK_DAEMON_RX.test(hay)) return false;
  if (isEncounterDaemonEntity(e)) return false;
  if (isPassiveBoneWallEntity(e)) return false;
  return true;
}

function hasBlockingEnemyNearby() {
  const enemyGuardDist = Math.max(0, Number(currentSettings.noLootWhileEnemyWithin) || 0);
  if (enemyGuardDist <= 0) return false;
  const hostiles =
    typeof POE2Cache.getHostileMonsters === 'function'
      ? POE2Cache.getHostileMonsters(enemyGuardDist) || []
      : POE2Cache.getEntities({
          monstersOnly: true,
          aliveOnly: true,
          lightweight: true,
          maxDistance: enemyGuardDist,
        }) || [];
  for (let i = 0; i < hostiles.length; i++) {
    if (isBlockingLootHostile(hostiles[i])) return true;
  }
  return false;
}

let _lootScanPinLogAt = 0;

function _recordNotableGroundDrop(entity, itemData, chaosEv, now) {
  if (typeof SessionLedger.recordTimelineDrop !== 'function') return;
  if (!itemData || (itemData.rarity !== 3 && !(chaosEv >= 5))) return;
  const areaNow = POE2Cache.getAreaInfo?.();
  SessionLedger.recordTimelineDrop(
    {
      entityId: entity?.id || 0,
      name: itemData.uniqueName || itemData.displayName || itemData.baseName || itemData.name,
      rarity: itemData.rarity,
      areaCode: areaNow?.areaId || '',
      areaName: areaNow?.areaName || areaNow?.name || '',
      chaosEv,
      stackSize: itemData.stackSize || 1,
      source: 'ground',
    },
    now
  );
}

function getLootCandidatesForMapper(arg0, arg1) {
  ensurePickitReadyForMapper();

  const api = POE2Cache.getRawPOE2();
  if ((api && !isInGameMemorySafe(api)) || POE2Cache.inLoadingTransition) return [];
  const areaInfo = POE2Cache.getAreaInfo();
  if (areaInfo && areaInfo.isLoaded === false) return [];
  if (hasCursorItem()) return [];

  const player = POE2Cache.getLocalPlayer();
  if (
    !player ||
    !Number.isFinite(player.gridX) ||
    !Number.isFinite(player.gridY) ||
    player.isAlive === false ||
    player.isDead === true ||
    (Number.isFinite(player.healthMax) &&
      player.healthMax > 0 &&
      Number.isFinite(player.healthCurrent) &&
      player.healthCurrent <= 0)
  ) {
    return [];
  }
  if (hasBlockingEnemyNearby()) return [];

  const rawDist =
    typeof arg0 === 'number' ? arg0 : typeof arg1 === 'number' ? arg1 : (currentSettings.maxDistance ?? 200);
  const parsed = Number(rawDist);
  const fallback = Number.isFinite(Number(currentSettings.maxDistance)) ? Number(currentSettings.maxDistance) : 200;
  const effectiveDist = Math.max(20, Math.floor(Number.isFinite(parsed) && parsed > 0 ? parsed : fallback));
  const minDist = Math.max(0, Number(currentSettings.minDistance) || 0);

  const allEntities =
    POE2Cache.getEntities({
      type: 'Item',
      maxDistance: effectiveDist * 1.5,
      includeBuffs: false,
      includeTileEntities: true,
    }) || [];
  if (allEntities.length === 0) return [];

  if (allEntities.length >= 128) {
    const now = Date.now();
    if (now - _lootScanPinLogAt > 5000) {
      _lootScanPinLogAt = now;
      console.log('[Pickit] loot scan PINNED at the 128-item cap -- distant drops may be invisible');
    }
  }

  const checkSpace = currentSettings.checkInventorySpace !== false;
  const snap = checkSpace ? invSnapshot() : null;
  const maxAtt = Math.max(1, currentSettings.maxAttempts || DEFAULT_SETTINGS.maxAttempts);
  const retryMs = Math.max(200, Number(currentSettings.retryDelayMs) || DEFAULT_SETTINGS.retryDelayMs);
  const portalExcl = Math.max(0, Number(currentSettings.portalExclusionRadius) || 0);
  let portalHazards = null;
  const now = Date.now();
  const items = [];

  for (let i = 0; i < allEntities.length; i++) {
    const entity = allEntities[i];
    if (!entity || !isValidServerEntityId(entity.id) || entity.isTargetable !== true) continue;
    if (!Number.isFinite(entity.gridX) || !Number.isFinite(entity.gridY)) continue;

    const itemData = getItemData(entity);
    if (GOLD_VACUUM_ON && isWalkThroughLoot(itemData)) continue;

    const result = matchFilterOrPriceFloor(itemData);
    if (!result.matches) continue;

    const dist = Math.hypot(entity.gridX - player.gridX, entity.gridY - player.gridY);
    if (dist > effectiveDist || dist < minDist) continue;
    if (failsLazyLootCylinder(player, entity, dist)) continue;
    if (portalExcl > 0) {
      if (portalHazards === null) {
        portalHazards = collectNearbyPortalHazards(effectiveDist, portalExcl);
      }
      if (isNearPortalHazard(entity, portalHazards, portalExcl)) continue;
    }

    const chaosEv = getItemChaosEv(itemData);
    const pKey = makePickupKey(entity);
    const attemptData = pickupAttempts.get(pKey);
    if (!passesLeashAndProgress(itemData, chaosEv, dist, attemptData, now, maxAtt)) continue;
    _recordNotableGroundDrop(entity, itemData, chaosEv, now);
    if (attemptData && attemptData.attempts >= maxAtt) {
      if (!shouldReplayBlockedDrop(attemptData, dist, chaosEv, now, maxAtt, retryMs)) {
        continue;
      }
    }

    if (
      snapItemToWalkable(
        api,
        Math.round(player.gridX),
        Math.round(player.gridY),
        Math.round(entity.gridX),
        Math.round(entity.gridY)
      ) === null
    ) {
      continue;
    }

    if (checkSpace) {
      if (!snap || !snap.readable) continue;
      const canStack = stacksIntoExistingBag(itemData, snap.items);
      if (!canStack && !canFitInSnapshot(snap, itemData.gridWidth, itemData.gridHeight)) {
        continue;
      }
    }

    const cells = Math.max(1, (itemData.gridWidth || 1) * (itemData.gridHeight || 1));

    items.push({
      entity,
      itemData,
      distance: dist,
      ruleName: result.ruleName || '',
      chaosEv,
      evPerCell: chaosEv / cells,
    });
  }

  const useEv = currentSettings.prioritizeByEv !== false;
  items.sort((a, b) => compareLootCandidates(a, b, useEv));
  return items;
}

function getPickitCooldownMs() {
  ensurePickitReadyForMapper();
  const v = Math.floor(currentSettings.retryDelayMs || DEFAULT_SETTINGS.retryDelayMs || 2000);
  return Math.max(0, v);
}

function getItemDisplayName(item) {
  if (item.displayName) return item.displayName;
  if (item.uniqueName) return item.uniqueName;
  if (item.baseName) {
    if (item.stackSize > 1) return `${item.stackSize}x ${item.baseName}`;
    return item.baseName;
  }
  const parts = (item.path || 'Unknown').split('/');
  return parts[parts.length - 1];
}

function isEntityStillValid(entity) {
  if (!entity || !entity.id || entity.id === 0) return false;
  if (!Number.isFinite(entity.gridX) || !Number.isFinite(entity.gridY)) return false;
  if (entity.isTargetable === false) return false;
  if (entity.address === 0 || entity.address === undefined) return false;
  return true;
}

function snapItemToWalkable(api, px, py, tx, ty) {
  if (typeof POE2Cache.snapToWalkableTowardPlayer === 'function') {
    return POE2Cache.snapToWalkableTowardPlayer(px, py, tx, ty, 3);
  }
  if (!api || typeof api.isWalkable !== 'function') return { x: tx, y: ty };
  if (api.isWalkable(tx, ty)) return { x: tx, y: ty };
  for (let r = 1; r <= 3; r++) {
    let best = null;
    let bestDistSq = Infinity;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const nx = tx + dx;
        const ny = ty + dy;
        if (!api.isWalkable(nx, ny)) continue;
        const dpx = nx - px;
        const dpy = ny - py;
        const dSq = dpx * dpx + dpy * dpy;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          best = { x: nx, y: ny };
        }
      }
    }
    if (best) return best;
  }
  return null;
}

function isItemReachable(player, entity, maxDist) {
  const api = POE2Cache.getRawPOE2();
  const preferLineOfFire = currentSettings.useLineOfFireReachability === true;
  const hasLoF = typeof api?.hasLineOfFire === 'function';
  const hasLoS = typeof api?.isWithinLineOfSight === 'function';

  if (hasLoF || hasLoS) {
    try {
      const px = Math.floor(player.gridX);
      const py = Math.floor(player.gridY);
      const ex = Math.floor(entity.gridX);
      const ey = Math.floor(entity.gridY);
      const snap = snapItemToWalkable(api, px, py, ex, ey);
      const tx = snap ? snap.x : ex;
      const ty = snap ? snap.y : ey;
      const d = Math.hypot(tx - px, ty - py);
      if (snap !== null && d <= 12) return true;

      if (preferLineOfFire && hasLoF) {
        return (
          api.hasLineOfFire(px, py, ex, ey, maxDist) || (snap !== null && api.hasLineOfFire(px, py, tx, ty, maxDist))
        );
      }
      if (hasLoS) {
        if (!snap) return false;
        return api.isWithinLineOfSight(px, py, tx, ty, maxDist);
      }
      return api.hasLineOfFire(px, py, tx, ty, maxDist);
    } catch (e) {
      if (currentSettings.showDebugInfo) console.log(`[Pickit] Reachability check failed: ${e}`);
      return true;
    }
  }
  return true;
}

function sendPickupPacket(entityId, gridX, gridY) {
  const pkt = buildInteractPacket(entityId, Math.round(gridX), Math.round(gridY));
  return sendPacketSafe(POE2Cache.getRawPOE2(), pkt);
}

function isPlayerHealthyEnoughToLoot(api, player, areaInfo) {
  if (!player || player.isAlive === false || player.isDead === true) return false;
  const minPct = Math.max(10, Math.min(95, Number(currentSettings.minLootEhpPct) || DEFAULT_SETTINGS.minLootEhpPct));
  try {
    const vitals = computeEffectiveVitals(api, player, areaInfo, POE2Cache);
    if (vitals) {
      if (vitals.isAlive === false) return false;
      if (vitals.vitalsValid !== false) {
        const pct = Number.isFinite(vitals.guardedEhpPct) ? vitals.guardedEhpPct : vitals.ehpPct;
        return pct >= minPct;
      }
    }
  } catch (_) {}

  const hpMax = Number(player.healthMax) || 0;
  const esMax = Number(player.esMax) || 0;
  const hpCur = Number(player.healthCurrent) || 0;
  const esCur = Number(player.esCurrent) || 0;
  if (hpMax > 0 && hpCur <= 0) return false;
  const frac = minPct / 100;
  if (hpMax === 1 && esMax > 0) return esCur / esMax >= frac;
  const poolMax = hpMax + esMax;
  if (poolMax > 0) return (hpCur + esCur) / poolMax >= frac;
  return true;
}

export function didBagReceiveItem(beforeSig, afterSnap) {
  if (!beforeSig || !afterSnap || !afterSnap.readable) return false;
  const afterSig = buildBagSignature(afterSnap.items);
  if (afterSig.count > beforeSig.count || afterSig.totalStacks > beforeSig.totalStacks) return true;
  for (const h of afterSig.handles) {
    if (!beforeSig.handles.has(h)) return true;
  }
  return false;
}

function reconcilePendingPickups(currentEntityKeys, player, maxDist, now) {
  if (pendingPickups.size === 0) return;
  for (const [pKey, pending] of pendingPickups) {
    if (now - pending.sentAt > PENDING_CONFIRM_TIMEOUT_MS) {
      pendingPickups.delete(pKey);
      releasePickitLocks();
      continue;
    }
    if (currentEntityKeys.has(pKey)) {
      pending.absentTicks = 0;
      continue;
    }
    pending.absentTicks = (pending.absentTicks || 0) + 1;
    if (pending.absentTicks < PENDING_CONFIRM_ABSENT_TICKS) {
      continue;
    }
    const distFromLast = Math.hypot((pending.gx || 0) - player.gridX, (pending.gy || 0) - player.gridY);
    const freshSnap = pending.isGold ? null : invSnapshot(true);
    const bagConfirmed = pending.isGold || didBagReceiveItem(pending.bagBeforeSig, freshSnap);
    if (distFromLast <= maxDist * 1.4 && bagConfirmed) {
      stats.itemsPickedUp++;
      noteRealProgress('pickup');
      if (pending.isGold) {
        stats.goldPickedUp += Math.max(1, pending.itemData.stackSize || 1);
      } else {
        stats.totalChaosPicked += pending.chaosEv || 0;
      }
      _invSnapCache = null;
      fullBlockedLoggedIds.clear();
      pushRecentPickup(pending.info);
      try {
        const eid = pending.entityId || pending.info?.id || 0;
        const pickupPayload =
          eid && pending.itemData && !pending.itemData.entityId
            ? { ...pending.itemData, entityId: eid }
            : pending.itemData;
        SessionLedger.recordPickup(pickupPayload, pending.isGold ? 0 : pending.chaosEv || 0, now);
      } catch (_) {}
      if (!pending.isGold && (pending.chaosEv || 0) >= 5) {
        pushToast('High-Value Loot', `${pending.info.name} (${formatEv(pending.chaosEv)})`, 'gold', 3.5);
      }
    }
    pendingPickups.delete(pKey);
    pickupAttempts.delete(pKey);
    releasePickitLocks();
  }
}

function pruneStalePickupAttempts(currentEntityKeys, maxAtt, now) {
  if (now - lastCleanupScanMs < STALE_CLEANUP_MS) return;
  lastCleanupScanMs = now;
  for (const [pKey, rec] of pickupAttempts) {
    if (rec.attempts >= maxAtt) {
      const ttl = (Number(rec.chaosEv) || 0) >= 5 ? HIGH_EV_BAN_TTL_MS : BAN_TTL_MS;
      if (now - rec.lastAttemptTime > ttl) pickupAttempts.delete(pKey);
    } else if (!currentEntityKeys.has(pKey)) {
      pickupAttempts.delete(pKey);
    }
  }
}

export function shouldReplayBlockedDrop(rec, itemDist, chaosEv, now, maxAtt, retryMs) {
  if (!rec || rec.attempts < maxAtt || rec.replayed) return false;
  const cool = Math.max((Number(retryMs) || 500) * 2, 3500);
  if (now - (rec.lastAttemptTime || 0) < cool) return false;
  if (!(itemDist <= 14)) return false;
  return chaosEv >= 5 || (Number(rec.blockedDist) || 0) > 22;
}

function scanGroundLootCandidates(allEntities, player, maxDist, maxAtt, now) {
  const minDist = Math.max(0, Number(currentSettings.minDistance) || 0);
  const retryMs = Math.max(200, Number(currentSettings.retryDelayMs) || DEFAULT_SETTINGS.retryDelayMs);
  const portalExcl = Math.max(0, Number(currentSettings.portalExclusionRadius) || 0);
  let portalHazards = null;
  const itemsToPickup = [];

  for (let i = 0; i < allEntities.length; i++) {
    const entity = allEntities[i];
    if (!entity || !isValidServerEntityId(entity.id) || entity.isLocalPlayer || entity.isTargetable !== true) continue;
    if (!Number.isFinite(entity.gridX) || !Number.isFinite(entity.gridY)) continue;

    const itemData = getItemData(entity);
    const result = matchesFilterRules(itemData);
    if (!result.matches && !applyPriceFloor(result, itemData)) continue;

    const dist = Math.hypot(entity.gridX - player.gridX, entity.gridY - player.gridY);
    if (dist > maxDist || dist < minDist) continue;
    if (failsLazyLootCylinder(player, entity, dist)) continue;
    if (portalExcl > 0) {
      if (portalHazards === null) {
        portalHazards = collectNearbyPortalHazards(maxDist, portalExcl);
      }
      if (isNearPortalHazard(entity, portalHazards, portalExcl)) continue;
    }

    const chaosEv = getItemChaosEv(itemData);
    if (failsTierLeash(itemData, chaosEv, dist)) continue;
    _recordNotableGroundDrop(entity, itemData, chaosEv, now);
    const pKey = makePickupKey(entity);
    const attemptData = pickupAttempts.get(pKey);
    if (attemptData) {
      const prevBest = attemptData.bestDist;
      notePickupProgress(attemptData, dist, now, maxAtt);
      if (attemptData.attempts >= maxAtt) {
        if (shouldReplayBlockedDrop(attemptData, dist, chaosEv, now, maxAtt, retryMs)) {
          attemptData.replayed = true;
          attemptData.attempts = Math.max(0, maxAtt - 1);
        } else {
          continue;
        }
      } else {
        if (Number.isFinite(prevBest) && dist <= 18 && dist + 6 < prevBest) {
          attemptData.bestDist = dist;
          attemptData.attempts = Math.max(0, attemptData.attempts - 1);
          attemptData.lastAttemptTime = 0;
        }
        if (now - attemptData.lastAttemptTime < retryMs) {
          continue;
        }
      }
    }

    const cells = Math.max(1, (itemData.gridWidth || 1) * (itemData.gridHeight || 1));
    itemsToPickup.push({
      entity,
      itemData,
      distance: dist,
      ruleName: result.ruleName,
      chaosEv,
      evPerCell: chaosEv / cells,
    });
  }

  const useEv = currentSettings.prioritizeByEv !== false;
  itemsToPickup.sort((a, b) => compareLootCandidates(a, b, useEv));
  return itemsToPickup;
}

function recordPickupAttempt(pKey, now, dist = 0, chaosEv = 0) {
  let rec = pickupAttempts.get(pKey);
  if (!rec) {
    rec = {
      attempts: 0,
      lastAttemptTime: 0,
      blockedDist: 0,
      bestDist: Number.isFinite(dist) ? dist : Infinity,
      chaosEv: Number(chaosEv) || 0,
      replayed: false,
    };
    pickupAttempts.set(pKey, rec);
  }
  rec.attempts++;
  rec.lastAttemptTime = now;
  if (Number.isFinite(dist) && dist > (rec.blockedDist || 0)) rec.blockedDist = dist;
  if (Number.isFinite(dist) && dist < (rec.bestDist ?? Infinity)) rec.bestDist = dist;
  if ((Number(chaosEv) || 0) > (rec.chaosEv || 0)) rec.chaosEv = Number(chaosEv) || 0;
  return rec;
}

function isPickitBlockedByLocks() {
  return Boolean(
    hasCursorItem() ||
    POE2Cache.isActionBusy?.(PLUGIN_NAME) ||
    POE2Cache.isMovementLocked?.(PLUGIN_NAME) ||
    (typeof MB?.avail === 'function' && !MB.avail(PLUGIN_NAME, 4))
  );
}

function tryVacuumGold(itemsToPickup, currentEntityKeys, player, now) {
  if (!GOLD_VACUUM_ON) return false;
  for (let i = 0; i < itemsToPickup.length; i++) {
    const target = itemsToPickup[i];
    const entity = target.entity;
    const itemId = entity.id;
    const pKey = makePickupKey(entity);
    const itemData = target.itemData;
    if (!isWalkThroughLoot(itemData) || target.distance > WALK_THROUGH_RANGE) continue;
    if (!isEntityStillValid(entity) || !currentEntityKeys.has(pKey)) {
      pickupAttempts.delete(pKey);
      continue;
    }
    if (!isItemReachable(player, entity, WALK_THROUGH_RANGE + 5)) continue;
    if (isPickitBlockedByLocks()) {
      return true;
    }
    if (!POE2Cache.claimInteraction(PLUGIN_NAME, itemId, 200)) return true;

    const attemptData = recordPickupAttempt(pKey, now, target.distance, 0);
    if (sendPickupPacket(itemId, entity.gridX, entity.gridY)) {
      lastInteractAt = now;
      lastPickupInfo = {
        name: getItemDisplayName(itemData),
        path: itemData.path,
        id: itemId,
        distance: target.distance,
        attempt: attemptData.attempts,
        time: now,
        ruleName: target.ruleName,
        blocked: false,
        blockReason: '',
        chaosEv: 0,
        walkThrough: true,
      };
      pendingPickups.set(pKey, {
        entityId: itemId,
        itemData,
        chaosEv: 0,
        isGold: true,
        gx: entity.gridX,
        gy: entity.gridY,
        sentAt: now,
        absentTicks: 0,
        info: lastPickupInfo,
        bagBeforeSig: null,
      });
      if (currentSettings.showDebugInfo) {
        console.log(`[Pickit] Walk-through: ${lastPickupInfo.name} d=${target.distance.toFixed(0)}u`);
      }
      return true;
    }
    POE2Cache.releaseInteraction(PLUGIN_NAME);
  }
  return false;
}

function tryPickupValuableLoot(itemsToPickup, currentEntityKeys, player, invSnap, maxDist, now) {
  const checkSpace = currentSettings.checkInventorySpace !== false;
  for (let i = 0; i < itemsToPickup.length; i++) {
    const target = itemsToPickup[i];
    const entity = target.entity;
    const itemId = entity.id;
    const pKey = makePickupKey(entity);
    const itemData = target.itemData;
    if (GOLD_VACUUM_ON && isWalkThroughLoot(itemData)) continue;
    if (!isEntityStillValid(entity)) {
      pickupAttempts.delete(pKey);
      continue;
    }

    const canStack = Boolean(invSnap && invSnap.readable && stacksIntoExistingBag(itemData, invSnap.items));
    if (INV_FULL_HOLD_ON && invSnap && invSnap.readable && invSnap.free === 0 && !canStack) {
      if (now - _invFullHoldLogAt > 10000) {
        _invFullHoldLogAt = now;
        console.log(`[Pickit] inventory FULL -> holding pickup of ${getItemDisplayName(itemData)}`);
      }
      rememberNoRoomDrop(getPickupAreaKey(), entity, itemData, target.chaosEv || 0, now);
      continue;
    }

    if (!isItemReachable(player, entity, maxDist)) {
      const rec = pickupAttempts.get(pKey) || {
        attempts: 0,
        lastAttemptTime: 0,
        blockedDist: target.distance,
        bestDist: target.distance,
        chaosEv: target.chaosEv || 0,
        replayed: false,
      };
      if (target.distance <= 24 && now - (rec.lastAttemptTime || 0) >= 400) {
        rec.attempts = (rec.attempts || 0) + 1;
      }
      rec.lastAttemptTime = now;
      pickupAttempts.set(pKey, rec);
      continue;
    }

    if (checkSpace && !canStack && !canFitInSnapshot(invSnap, itemData.gridWidth, itemData.gridHeight)) {
      lastPickupInfo = {
        name: getItemDisplayName(itemData),
        path: itemData.path,
        id: itemId,
        distance: target.distance,
        attempt: 0,
        time: now,
        ruleName: target.ruleName,
        blocked: true,
        blockReason:
          invSnap && invSnap.readable
            ? `No space for ${itemData.gridWidth}x${itemData.gridHeight} item`
            : 'Inventory unreadable (fail-closed)',
        chaosEv: target.chaosEv,
      };
      if (!fullBlockedLoggedIds.has(pKey)) {
        fullBlockedLoggedIds.add(pKey);
        stats.inventoryFullCount++;
      }
      if (invSnap && invSnap.readable) {
        rememberNoRoomDrop(getPickupAreaKey(), entity, itemData, target.chaosEv || 0, now);
      }
      continue;
    }

    if (!currentEntityKeys.has(pKey)) continue;
    if (isPickitBlockedByLocks()) return;
    if (!claimSuiteAction(PLUGIN_NAME, SUITE_ACTION_BANDS.LOOT)) return;
    if (_noRoomDrops.size > 0) forgetNoRoomDrop(getPickupAreaKey(), itemData.path, entity.gridX, entity.gridY);
    const claimMs = Math.min(2500, 600 + Math.round(target.distance * 30));
    if (!POE2Cache.claimInteraction(PLUGIN_NAME, itemId, claimMs)) return;
    if (
      typeof POE2Cache.requestMovementLock === 'function' &&
      !POE2Cache.requestMovementLock(PLUGIN_NAME, Math.min(2400, claimMs))
    ) {
      POE2Cache.releaseInteraction(PLUGIN_NAME);
      return;
    }

    const attemptData = recordPickupAttempt(pKey, now, target.distance, target.chaosEv || 0);
    const bagBeforeSig = invSnap && invSnap.readable ? buildBagSignature(invSnap.items) : null;
    if (sendPickupPacket(itemId, entity.gridX, entity.gridY)) {
      lastInteractAt = now;
      _invSnapCache = null;
      lastPickupInfo = {
        name: getItemDisplayName(itemData),
        path: itemData.path,
        id: itemId,
        distance: target.distance,
        attempt: attemptData.attempts,
        time: now,
        ruleName: target.ruleName,
        blocked: false,
        blockReason: '',
        chaosEv: target.chaosEv || 0,
      };
      pendingPickups.set(pKey, {
        entityId: itemId,
        itemData,
        chaosEv: target.chaosEv || 0,
        isGold: false,
        gx: entity.gridX,
        gy: entity.gridY,
        sentAt: now,
        absentTicks: 0,
        info: lastPickupInfo,
        bagBeforeSig,
      });
      if (currentSettings.showDebugInfo) {
        console.log(
          `[Pickit] Picking up: ${lastPickupInfo.name} (Rule: ${target.ruleName}, EV: ${lastPickupInfo.chaosEv.toFixed(1)}c)`
        );
      }
      return;
    }
    releasePickitLocks();
  }
}

function processAutoPickup() {
  ensureAreaChangeSubscription();
  if (!currentSettings.enabled) return;

  const now = Date.now();
  if (now - lastPickupScanTime < 150) return;
  lastPickupScanTime = now;

  const api = POE2Cache.getRawPOE2();
  if ((api && !isInGameMemorySafe(api)) || POE2Cache.inLoadingTransition) {
    releasePickitLocks();
    return;
  }

  const areaInfo = POE2Cache.getAreaInfo();
  if (areaInfo && (areaInfo.isLoaded === false || isNonMapArea(areaInfo))) {
    releasePickitLocks();
    return;
  }

  const player = POE2Cache.getLocalPlayer();
  if (!player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) {
    releasePickitLocks();
    return;
  }

  const pacingBlocked = now - lastInteractAt < INTERACT_PACE_MS;
  const lockBlocked = isPickitBlockedByLocks();
  const claim = POE2Cache.interactionClaim ? POE2Cache.interactionClaim() : null;
  const claimBlocked = Boolean(claim && claim.source !== PLUGIN_NAME);
  const ehpBlocked = !isPlayerHealthyEnoughToLoot(api, player, areaInfo);
  const canLootNew = !pacingBlocked && !lockBlocked && !claimBlocked && !ehpBlocked;

  if (!canLootNew && pendingPickups.size === 0) {
    if (lockBlocked || ehpBlocked) releasePickitLocks();
    return;
  }

  const maxDist = Math.max(10, Number(currentSettings.maxDistance) || DEFAULT_SETTINGS.maxDistance);
  const allEntities =
    POE2Cache.getEntities({
      type: 'Item',
      maxDistance: maxDist * 1.5,
      includeBuffs: false,
      includeTileEntities: true,
    }) || [];

  const currentEntityIds = new Set();
  const currentEntityKeys = new Set();
  for (let i = 0; i < allEntities.length; i++) {
    const e = allEntities[i];
    if (e && e.id && e.id !== 0) {
      currentEntityIds.add(e.id);
      currentEntityKeys.add(makePickupKey(e));
    }
  }

  reconcilePendingPickups(currentEntityKeys, player, maxDist, now);
  if (!canLootNew) {
    if (lockBlocked || ehpBlocked) releasePickitLocks();
    return;
  }
  if (hasBlockingEnemyNearby()) return;

  const maxAtt = Math.max(1, Number(currentSettings.maxAttempts) || DEFAULT_SETTINGS.maxAttempts);
  pruneStalePickupAttempts(currentEntityKeys, maxAtt, now);

  if (claim && claim.source === PLUGIN_NAME) {
    if (currentEntityIds.has(claim.targetId)) return;
    releasePickitLocks();
  }

  const itemsToPickup = scanGroundLootCandidates(allEntities, player, maxDist, maxAtt, now);
  if (itemsToPickup.length === 0) return;

  const checkSpace = currentSettings.checkInventorySpace !== false;
  const invSnap = INV_FULL_HOLD_ON || checkSpace ? invSnapshot() : null;

  if (tryVacuumGold(itemsToPickup, currentEntityKeys, player, now)) return;
  tryPickupValuableLoot(itemsToPickup, currentEntityKeys, player, invSnap, maxDist, now);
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

function drawMiniBackpackGridCells(dl, start, W, H, cellSize, gap, hoveredCellX, hoveredCellY) {
  const freeBg = colorToU32(PALETTE.bgWell);
  const freeBorder = colorToU32(PALETTE.border);
  const lockFill = colorToU32(PALETTE.amber[0], PALETTE.amber[1], PALETTE.amber[2], 0.35);
  const lockBorder = colorToU32(PALETTE.amber);
  const hoverRimCol = colorToU32(PALETTE.goldBright || PALETTE.gold);
  const step = cellSize + gap;

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const px = start.x + x * step;
      const py = start.y + y * step;
      const locked = isCellLocked(x, y);
      const isHov = x === hoveredCellX && y === hoveredCellY;
      dl.addRectFilled({ x: px, y: py }, { x: px + cellSize, y: py + cellSize }, locked ? lockFill : freeBg, 3);
      dl.addRect(
        { x: px, y: py },
        { x: px + cellSize, y: py + cellSize },
        isHov ? hoverRimCol : locked ? lockBorder : freeBorder,
        3,
        0,
        isHov ? 1.8 : 1.0
      );
      if (locked) {
        dl.addRectFilled({ x: px + cellSize - 5, y: py + 1 }, { x: px + cellSize - 1, y: py + 5 }, lockBorder, 1);
      }
    }
  }
}

function drawMiniBackpackItems(dl, snap, start, W, H, cellSize, gap, mouse) {
  const hoverRimCol = colorToU32(PALETTE.goldBright || PALETTE.gold);
  const textCol = colorToU32(PALETTE.textPrimary);
  const step = cellSize + gap;
  let hoveredItem = null;
  const items = Array.isArray(snap?.items) ? snap.items : [];

  if (snap?.readable && items.length > 0) {
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!it) continue;
      const sx = Number(it.x ?? it.slotX ?? -1);
      const sy = Number(it.y ?? it.slotY ?? -1);
      if (!Number.isFinite(sx) || !Number.isFinite(sy) || sx < 0 || sy < 0 || sx >= W || sy >= H) continue;
      const iw = Math.max(1, Math.min(W - sx, Number(it.baseGridWidth ?? it.w ?? it.width ?? 1) || 1));
      const ih = Math.max(1, Math.min(H - sy, Number(it.baseGridHeight ?? it.h ?? it.height ?? 1) || 1));
      const x0 = start.x + sx * step;
      const y0 = start.y + sy * step;
      const x1 = x0 + iw * cellSize + (iw - 1) * gap;
      const y1 = y0 + ih * cellSize + (ih - 1) * gap;
      const isHovered = mouse !== null && mouse.x >= x0 && mouse.x <= x1 && mouse.y >= y0 && mouse.y <= y1;
      if (isHovered) hoveredItem = { item: it, sx, sy, iw, ih };

      const rCol = RARITY_COLORS[Math.min(3, Math.max(0, Number(it.rarity) || 0))] ?? RARITY_COLORS[0];
      dl.addRectFilled(
        { x: x0, y: y0 },
        { x: x1, y: y1 },
        colorToU32(rCol[0] * 0.34, rCol[1] * 0.34, rCol[2] * 0.34, isHovered ? 0.98 : 0.92),
        3
      );
      dl.addRect(
        { x: x0, y: y0 },
        { x: x1, y: y1 },
        isHovered ? hoverRimCol : colorToU32(rCol[0], rCol[1], rCol[2], 0.94),
        3,
        0,
        isHovered ? 2.2 : 1.4
      );
      if (Number(it.stackSize ?? it.stack) > 1 && typeof dl.addText === 'function') {
        dl.addText(String(it.stackSize ?? it.stack), { x: x0 + 2, y: y0 + 1 }, textCol);
      }
    }
  } else if (snap?.readable && snap.occ) {
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const code = snap.occ[y * W + x] || 0;
        if (code === 0) continue;
        const px = start.x + x * step;
        const py = start.y + y * step;
        const rCol = RARITY_COLORS[code - 1] ?? RARITY_COLORS[0];
        dl.addRectFilled(
          { x: px, y: py },
          { x: px + cellSize, y: py + cellSize },
          colorToU32(rCol[0] * 0.34, rCol[1] * 0.34, rCol[2] * 0.34, 0.94),
          3
        );
        dl.addRect(
          { x: px, y: py },
          { x: px + cellSize, y: py + cellSize },
          colorToU32(rCol[0], rCol[1], rCol[2], 0.92),
          3,
          0,
          1.3
        );
      }
    }
  }
  return hoveredItem;
}

function drawMiniBackpackTooltip(hoveredItem, hoveredCellX, hoveredCellY) {
  if (typeof ImGui.beginTooltip !== 'function' || typeof ImGui.endTooltip !== 'function') return;
  if (hoveredItem) {
    const it = hoveredItem.item;
    const rIdx = Math.min(3, Math.max(0, Number(it.rarity) || 0));
    const rCol = RARITY_COLORS[rIdx] ?? RARITY_COLORS[0];
    const title = it.fullName || it.unique || it.name || it.baseName || it.base || 'Item';
    const base = it.baseName || it.base || '';
    const stack = Math.max(1, Number(it.stackSize ?? it.stack) || 1);
    const unitEv = POE2Cache.getItemPriceChaos(it) || 0;
    const totalEv = unitEv * stack;
    const locked = isItemInLockedCell({
      slotX: hoveredItem.sx,
      slotY: hoveredItem.sy,
      baseGridWidth: hoveredItem.iw,
      baseGridHeight: hoveredItem.ih,
      width: hoveredItem.iw,
      height: hoveredItem.ih,
    });
    if (ImGui.beginTooltip()) {
      try {
        ImGui.textColored(rCol, escImGui(title));
        if (base && base !== title) ImGui.textColored(PALETTE.textSecondary, escImGui(base));
        ImGui.textColored(
          PALETTE.textMuted,
          escImGui(
            `${RARITY_LABELS[rIdx] || 'Normal'} | ${hoveredItem.iw}x${hoveredItem.ih} @ (${hoveredItem.sx},${hoveredItem.sy})${stack > 1 ? ` | Stack: ${stack}` : ''}`
          )
        );
        if (totalEv > 0) ImGui.textColored(PALETTE.gold, escImGui(`Est. Value: ${formatEv(totalEv)}`));
        if (locked) ImGui.textColored(PALETTE.amber, 'LOCKED SLOT (Protected from stash dump)');
        ImGui.textDisabled('Click: toggle cell lock | Shift+Click / R-Click: toggle column');
      } finally {
        ImGui.endTooltip();
      }
    }
  } else if (hoveredCellX >= 0 && hoveredCellY >= 0) {
    const locked = isCellLocked(hoveredCellX, hoveredCellY);
    if (ImGui.beginTooltip()) {
      try {
        ImGui.textColored(
          locked ? PALETTE.amber : PALETTE.textMuted,
          `Empty Slot (${hoveredCellX}, ${hoveredCellY})${locked ? ' - LOCKED' : ''}`
        );
        ImGui.textDisabled('Click: toggle cell lock | Shift+Click / R-Click: toggle column');
      } finally {
        ImGui.endTooltip();
      }
    }
  }
}

function drawVisualMiniBackpack(snap) {
  const W = Math.max(1, snap?.width || 12);
  const H = Math.max(1, snap?.height || 5);
  const cellSize = 20;
  const gap = 3;
  const step = cellSize + gap;
  const totalW = W * step - gap;
  const totalH = H * step - gap;

  const dl = typeof ImGui.getWindowDrawList === 'function' ? ImGui.getWindowDrawList() : null;
  if (!dl || typeof ImGui.getCursorScreenPos !== 'function') return;

  const start = ImGui.getCursorScreenPos();
  safeInvisibleButton(ImGui, '##pk_mini_bag_canvas', totalW, totalH);

  const canvasHovered = typeof ImGui.isItemHovered === 'function' ? ImGui.isItemHovered() : false;
  const mouse = canvasHovered && typeof ImGui.getMousePos === 'function' ? ImGui.getMousePos() : null;

  let hoveredCellX = -1;
  let hoveredCellY = -1;
  if (mouse) {
    const cx = Math.floor((mouse.x - start.x) / step);
    const cy = Math.floor((mouse.y - start.y) / step);
    if (cx >= 0 && cx < W && cy >= 0 && cy < H) {
      hoveredCellX = cx;
      hoveredCellY = cy;
    }
  }

  if (canvasHovered && hoveredCellX >= 0 && hoveredCellY >= 0 && typeof ImGui.isMouseClicked === 'function') {
    const shiftHeld =
      typeof ImGui.isKeyDown === 'function' &&
      Boolean(
        (ImGui.Key?.LeftShift !== undefined && ImGui.isKeyDown(ImGui.Key.LeftShift)) ||
        (ImGui.Key?.RightShift !== undefined && ImGui.isKeyDown(ImGui.Key.RightShift))
      );
    const lClick = ImGui.isMouseClicked(MOUSE_BTN_LEFT);
    const rClick = ImGui.isMouseClicked(MOUSE_BTN_RIGHT);
    if (rClick || (lClick && shiftHeld)) {
      lockColumn(hoveredCellX, !isCellLocked(hoveredCellX, hoveredCellY));
    } else if (lClick) {
      toggleCellLocked(hoveredCellX, hoveredCellY);
    }
  }

  drawMiniBackpackGridCells(dl, start, W, H, cellSize, gap, hoveredCellX, hoveredCellY);
  const hoveredItem = drawMiniBackpackItems(dl, snap, start, W, H, cellSize, gap, mouse);
  if (canvasHovered) {
    drawMiniBackpackTooltip(hoveredItem, hoveredCellX, hoveredCellY);
  }
}

function formatConditionSummary(cond) {
  const condType = CONDITION_TYPES.find((t) => t.id === cond.type);
  const label = condType ? condType.label : cond.type;
  let valueStr = cond.value;
  if (cond.type === 'rarity' || cond.type === 'rarity_min' || cond.type === 'rarity_max') {
    valueStr = RARITY_LABELS[cond.value] || cond.value;
  } else if (valueStr && typeof valueStr === 'object') {
    valueStr = `${valueStr.min ?? 0}..${valueStr.max ?? 0}`;
  }
  return `${label}: ${valueStr}`;
}

function drawRuleConditionAdder(rule, ruleIdx) {
  const mvCondStr = getCachedMV(ImGui, 'pk_condval', conditionStringText);
  const mvCondNum = getCachedMV(ImGui, 'pk_condnum', conditionNumberVal);
  const mvIlvlMin = getCachedMV(ImGui, 'pk_ilvl_min', conditionRangeMin);
  const mvIlvlMax = getCachedMV(ImGui, 'pk_ilvl_max', conditionRangeMax);
  const mvEvMin = getCachedMV(ImGui, 'pk_ev_min', conditionEvRangeMin);
  const mvEvMax = getCachedMV(ImGui, 'pk_ev_max', conditionEvRangeMax);

  const selectedType = CONDITION_TYPES[selectedConditionType] || CONDITION_TYPES[0];
  withCombo(ImGui, `Condition##ct_${ruleIdx}`, selectedType.label, ImGui.ComboFlags?.None ?? 0, () => {
    for (let ctIdx = 0; ctIdx < CONDITION_TYPES.length; ctIdx++) {
      const ct = CONDITION_TYPES[ctIdx];
      if (ImGui.selectable(`${rawDrawText(ct.label)}##ct_${ruleIdx}_${ctIdx}`, ctIdx === selectedConditionType)) {
        selectedConditionType = ctIdx;
      }
    }
  });

  const curType = CONDITION_TYPES[selectedConditionType] || CONDITION_TYPES[0];
  if (curType.valueType === 'string') {
    const strRes = uiTextInput(ImGui, `##pk_condval_${ruleIdx}`, mvCondStr, curType.hint || 'Match value...', {
      tone: 'info',
    });
    if (strRes.changed) conditionStringText = strRes.value;
  } else if (curType.valueType === 'rarity') {
    const mvRar = getCachedMV(ImGui, `pk_rar_seg_${ruleIdx}`, selectedRarityValue);
    selectedRarityValue = segmentedTabs(ImGui, `rar_seg_${ruleIdx}`, RARITY_LABELS, mvRar, {
      tone: 'gold',
      height: 24,
    });
  } else if (curType.valueType === 'range_ilvl') {
    const r = uiRangeSliderInt(ImGui, `Item Level##pk_ilvl_rng_${ruleIdx}`, mvIlvlMin, mvIlvlMax, 1, 100, {
      tone: 'gold',
    });
    if (r && r.changed) {
      conditionRangeMin = r.min;
      conditionRangeMax = r.max;
    }
  } else if (curType.valueType === 'range_ev') {
    const r = uiRangeSliderInt(ImGui, `EV Range (c)##pk_ev_rng_${ruleIdx}`, mvEvMin, mvEvMax, 0, 500, {
      suffix: 'c',
      tone: 'gold',
    });
    if (r && r.changed) {
      conditionEvRangeMin = r.min;
      conditionEvRangeMax = r.max;
    }
  } else {
    uiSliderInt(ImGui, `Threshold##condnum_${ruleIdx}`, mvCondNum, 0, 500, {
      defaultVal: 1,
      tone: 'gold',
      onChange: (v) => {
        conditionNumberVal = v;
      },
    });
  }

  if (uiButton(ImGui, `Add Condition##pk_addc_${ruleIdx}`, { variant: 'primary', tone: 'emerald', compact: true })) {
    let value;
    if (curType.valueType === 'string') {
      const trimmedStr = String(conditionStringText || '').trim();
      if (!trimmedStr) return;
      value = trimmedStr;
    } else if (curType.valueType === 'rarity') value = selectedRarityValue;
    else if (curType.valueType === 'range_ilvl') value = { min: conditionRangeMin, max: conditionRangeMax };
    else if (curType.valueType === 'range_ev') value = { min: conditionEvRangeMin, max: conditionEvRangeMax };
    else value = conditionNumberVal;
    if (!rule.conditions) rule.conditions = [];
    rule.conditions.push({ type: curType.id, value });
    saveFilterRules();
  }
}

function drawRuleExpandedEditor(rule, i) {
  withCard(
    ImGui,
    `pk_rule_ed_${i}`,
    {
      title: `Edit Conditions (${rule.conditions ? rule.conditions.length : 0})`,
      tone: rule.action === 'hide' ? 'crimson' : 'gold',
    },
    () => {
      if (
        uiButton(ImGui, `${rule.action === 'hide' ? 'Mode: HIDE' : 'Mode: SHOW'}##pk_mode_${i}`, {
          variant: rule.action === 'hide' ? 'danger' : 'emerald',
          compact: true,
        })
      ) {
        rule.action = rule.action === 'hide' ? 'show' : 'hide';
        saveFilterRules();
      }
      if (i > 0) {
        ImGui.sameLine();
        if (uiButton(ImGui, `Up##pk_up_${i}`, { variant: 'secondary', compact: true })) {
          [filterRules[i], filterRules[i - 1]] = [filterRules[i - 1], filterRules[i]];
          editingRuleIndex = i - 1;
          saveFilterRules();
        }
      }
      if (i < filterRules.length - 1) {
        ImGui.sameLine();
        if (uiButton(ImGui, `Dn##pk_dn_${i}`, { variant: 'secondary', compact: true })) {
          [filterRules[i], filterRules[i + 1]] = [filterRules[i + 1], filterRules[i]];
          editingRuleIndex = i + 1;
          saveFilterRules();
        }
      }
      ImGui.sameLine();
      if (uiButton(ImGui, `Close##pk_cls_${i}`, { variant: 'ghost', compact: true })) {
        editingRuleIndex = -1;
      }

      if (rule.conditions && rule.conditions.length > 0) {
        for (let c = 0; c < rule.conditions.length; c++) {
          const summary = formatConditionSummary(rule.conditions[c]);
          if (uiButton(ImGui, `X##pk_rmc_${i}_${c}`, { variant: 'danger', compact: true })) {
            rule.conditions.splice(c, 1);
            saveFilterRules();
            c--;
            continue;
          }
          ImGui.sameLine();
          uiWrappedText(ImGui, summary, PALETTE.textPrimary);
        }
      } else {
        ImGui.textColored(PALETTE.amber, 'Add at least 1 condition (empty rules never match).');
      }

      gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 3 });
      drawRuleConditionAdder(rule, i);
    }
  );
}

function drawFilterRulesUI() {
  const mvFilterName = getCachedMV(ImGui, 'pk_filtername', filterSetNameText);
  const mvDsl = getCachedMV(ImGui, 'pk_dsl_import', dslImportText);
  const mvNewRule = getCachedMV(ImGui, 'pk_newrulename', newRuleNameText);
  const mvRuleSearch = getCachedMV(ImGui, 'pk_rulesearch', ruleSearchText);

  withCard(ImGui, 'pk_strictness', { title: '1-Click Strictness Presets', tone: 'gold' }, () => {
    const clicked = uiPresetStrip(
      ImGui,
      'pk_strict_strip',
      STRICTNESS_PRESETS,
      String(currentSettings.strictnessPreset || ''),
      { label: 'Select a PoE2 1.0 looting profile (hover for details)' }
    );
    if (clicked) applyStrictnessPreset(clicked);
  });

  withCard(ImGui, 'pk_sets', { title: 'Filter Sets & .filter DSL Import', tone: 'gold' }, () => {
    ImGui.text(`Active Set: ${escImGui(currentFilterSetName)}  (${filterRules.length} rules)`);

    const setsAvailW = getEffectiveAvailWidth(ImGui, 460);
    const narrowSets = setsAvailW < 420;
    const fnRes = uiTextInput(ImGui, '##pk_filtername', mvFilterName, 'Filter set name...', {
      width: Math.min(200, Math.max(120, Math.round(setsAvailW - 92))),
      tone: 'gold',
    });
    if (fnRes.changed) filterSetNameText = fnRes.value;
    ImGui.sameLine();
    if (uiButton(ImGui, 'Save Set##pk_save_set', { variant: 'primary', tone: 'emerald', compact: true })) {
      currentFilterSetName = (filterSetNameText || '').trim() || 'default';
      filterSetNameText = currentFilterSetName;
      saveSetting('filterSetName', currentFilterSetName);
      saveFilterRules(true);
      pushToast('Pickit Filters', `Saved filter set "${currentFilterSetName}"`, 'ok', 2.5);
    }
    if (!narrowSets) ImGui.sameLine();
    if (
      uiConfirmButton(ImGui, 'Reset Defaults##pk_reset_def', {
        confirmLabel: 'Confirm Reset?',
        compact: true,
        tooltip: 'Restore default PoE2 1.0 filter rules.',
      })
    ) {
      filterRules = getDefaultFilters();
      editingRuleIndex = -1;
      saveFilterRules(true);
      pushToast('Pickit Filters', 'Restored PoE2 1.0 default rules', 'info', 2.5);
    }

    if (availableFilterSets.length > 0) {
      const setChips = availableFilterSets.map((name) => ({ id: name, label: name, tone: 'gold' }));
      const setRes = uiChipGroup(ImGui, 'pk_set_chips', setChips, currentFilterSetName, { multi: false });
      if (setRes.changed && setRes.selected && setRes.selected !== currentFilterSetName) {
        editingRuleIndex = -1;
        switchFilterSet(String(setRes.selected));
      }
    }

    withAccordion(
      ImGui,
      'pk_dsl_acc',
      'Import FilterBlade .filter Snippet',
      { badge: '<, <=, ==, >=, >', tone: 'info', defaultOpen: false },
      () => {
        const boxW = Math.max(80, Math.round(getEffectiveAvailWidth(ImGui, 460)));
        let dslChanged = false;
        if (typeof ImGui.inputTextMultiline === 'function') {
          try {
            dslChanged = !!ImGui.inputTextMultiline('##dslimport', mvDsl, { x: boxW, y: 74 });
          } catch (_) {
            try {
              dslChanged = !!ImGui.inputTextMultiline('##dslimport', mvDsl);
            } catch (_e2) {
              dslChanged = typeof ImGui.inputText === 'function' ? !!ImGui.inputText('##dslimport', mvDsl) : false;
            }
          }
        } else if (typeof ImGui.inputText === 'function') {
          dslChanged = !!ImGui.inputText('##dslimport', mvDsl);
        }
        if (dslChanged) {
          dslImportText = mvDsl.value;
        }
        if (
          uiButton(ImGui, 'Parse & Append Rules##pk_parse_dsl', {
            variant: 'primary',
            tone: 'emerald',
            compact: true,
            tooltip: 'Parses Show/Hide blocks with full numeric comparison operators and safe Hide guards.',
          })
        ) {
          const parsed = parseLootFilterDsl(dslImportText);
          if (parsed.length > 0) {
            const added = appendNewRules(filterRules, parsed);
            saveFilterRules(true);
            dslImportText = '';
            const dup = parsed.length - added;
            pushToast(
              'Filter Import',
              `Imported ${added} rule(s) from .filter DSL${dup > 0 ? ` (${dup} already present, skipped)` : ''}`,
              'emerald',
              3.5
            );
            if (filterRules.length > LARGE_RULESET_WARN) {
              pushToast(
                'Large Rule Set',
                `${filterRules.length} rules are checked against every ground item. Trim unused rules if pickup feels slow.`,
                'amber',
                5.0
              );
            }
          } else {
            pushToast('Filter Import', 'No valid Show/Hide rules found in snippet', 'warn', 2.5);
          }
        }
      }
    );
  });

  withCard(ImGui, 'pk_rules_card', { title: 'Compact Rule Stack (Click Row to Expand)', tone: 'info' }, () => {
    const ruleAddAvailW = getEffectiveAvailWidth(ImGui, 360);
    const ruleInputW = Math.max(120, ruleAddAvailW - 96);
    const nrRes = uiTextInput(ImGui, '##pk_newrulename', mvNewRule, 'New rule name...', {
      width: ruleInputW,
      tone: 'info',
    });
    if (nrRes.changed) newRuleNameText = nrRes.value;
    ImGui.sameLine();
    if (uiButton(ImGui, 'Add Rule##pk_add_rule', { variant: 'emerald', compact: true })) {
      filterRules.push({
        enabled: false,
        action: 'show',
        name: (newRuleNameText || '').trim() || `Rule ${filterRules.length + 1}`,
        conditions: [],
      });
      editingRuleIndex = filterRules.length - 1;
      saveFilterRules();
      newRuleNameText = 'New Rule';
    }

    const rSrch = uiSearchBox(ImGui, '##rulesearch', mvRuleSearch, 'Search rules by name or condition...', {
      tone: 'gold',
    });
    if (rSrch && rSrch.changed) ruleSearchText = rSrch.value;
    const q = (ruleSearchText || '').trim().toLowerCase();

    const listW = getEffectiveAvailWidth(ImGui, 460);
    const renderRulesListBody = () => {
      for (let i = 0; i < filterRules.length; i++) {
        const rule = filterRules[i];
        if (q) {
          const nameHit = String(rule.name || '')
            .toLowerCase()
            .includes(q);
          const condHit =
            Array.isArray(rule.conditions) &&
            rule.conditions.some(
              (c) =>
                String(c?.type || '')
                  .toLowerCase()
                  .includes(q) ||
                String(c?.value ?? '')
                  .toLowerCase()
                  .includes(q)
            );
          if (!nameHit && !condHit) continue;
        }

        const condCount = Array.isArray(rule.conditions) ? rule.conditions.length : 0;
        const togVar = getCachedMV(ImGui, `pk_rule_on_${i}`, !!rule.enabled);
        uiToggle(ImGui, `##rule_on_${i}`, togVar, {
          tone: rule.action === 'hide' ? 'crimson' : 'emerald',
          height: 18,
          onChange: (v) => {
            rule.enabled = v;
            saveFilterRules();
          },
        });
        ImGui.sameLine();

        const isEditing = editingRuleIndex === i;
        const actionTag = rule.action === 'hide' ? '[HIDE] ' : '';
        if (
          uiButton(ImGui, `${i + 1}. ${actionTag}${rawDrawText(rule.name)}##pk_row_${i}`, {
            variant: isEditing ? 'primary' : 'ghost',
            tone: !rule.enabled ? 'muted' : rule.action === 'hide' ? 'crimson' : 'emerald',
            active: isEditing,
            badge: `${condCount}c`,
            width: Math.max(160, listW - 115),
            compact: true,
            tooltip:
              condCount > 0
                ? rule.conditions.map(formatConditionSummary).join('\n')
                : 'Empty rule (will not match until a condition is added). Click to edit.',
          })
        ) {
          editingRuleIndex = isEditing ? -1 : i;
        }
        ImGui.sameLine();
        if (uiButton(ImGui, `X##pk_del_${i}`, { variant: 'danger', compact: true, width: 26 })) {
          filterRules.splice(i, 1);
          if (editingRuleIndex === i) editingRuleIndex = -1;
          else if (editingRuleIndex > i) editingRuleIndex--;
          saveFilterRules();
          i--;
          continue;
        }

        if (editingRuleIndex === i) {
          drawRuleExpandedEditor(rule, i);
        }
      }
    };
    if (isEmbeddedWindowMode()) {
      renderRulesListBody();
    } else {
      withChild(ImGui, 'RulesList', listW, 285, ImGui.ChildFlags?.Border ?? 1, 0, renderRulesListBody);
    }
  });
}

function getThrottledGroundRadarRows(player, query) {
  const now = Date.now();
  if (now - _radarCacheAt < 250 && _radarCacheQuery === query) {
    return _radarCacheRows;
  }
  _radarCacheAt = now;
  _radarCacheQuery = query;

  const maxDist = Math.max(10, Number(currentSettings.maxDistance) || DEFAULT_SETTINGS.maxDistance);
  const ents =
    POE2Cache.getEntities({
      type: 'Item',
      maxDistance: maxDist * 1.5,
      includeBuffs: false,
      includeTileEntities: true,
    }) || [];
  const rows = [];
  for (let i = 0; i < ents.length; i++) {
    const e = ents[i];
    if (
      !e ||
      !isValidServerEntityId(e.id) ||
      !Number.isFinite(e.gridX) ||
      !Number.isFinite(e.gridY) ||
      e.isTargetable !== true
    )
      continue;
    const item = getItemData(e);
    const match = matchesFilterRules(item);
    if (!match.matches && item.rarity < RARITY.RARE) continue;
    const disp = getItemDisplayName(item);
    if (
      query &&
      !disp.toLowerCase().includes(query) &&
      !String(match.ruleName || '')
        .toLowerCase()
        .includes(query)
    ) {
      continue;
    }
    const dist = Math.hypot(e.gridX - player.gridX, e.gridY - player.gridY);
    const ev = getItemChaosEv(item);
    rows.push({ item, disp, match, dist, ev });
  }
  rows.sort((a, b) => b.ev - a.ev || a.dist - b.dist);
  _radarCacheRows = rows;
  return rows;
}

function drawLiveFeedAndStatsTab(player, isPreviewOff = false) {
  withCard(ImGui, 'pk_spark_card', { title: 'Session EV & Pickup Velocity', tone: 'gold' }, () => {
    withTable(
      ImGui,
      'PkSparkTbl',
      2,
      (ImGui.TableFlags?.SizingStretchSame ?? 32768) | (ImGui.TableFlags?.NoSavedSettings ?? 16),
      0,
      0,
      () => {
        ImGui.tableNextRow();
        ImGui.tableNextColumn();
        uiSparkline(ImGui, 'pk_ev_spark', evSparkHistory, {
          label: 'Session Chaos EV',
          unit: 'c',
          decimals: 1,
          tone: 'gold',
          height: 48,
        });
        ImGui.tableNextColumn();
        uiSparkline(ImGui, 'pk_cnt_spark', pickupSparkHistory, {
          label: 'Items Picked Up',
          decimals: 0,
          tone: 'emerald',
          height: 48,
        });
      }
    );

    if (
      uiConfirmButton(ImGui, 'Clear Retry Cache##pk_clr_retry', {
        confirmLabel: 'Confirm Clear?',
        compact: true,
      })
    ) {
      pickupAttempts.clear();
      pendingPickups.clear();
      fullBlockedLoggedIds.clear();
      releasePickitLocks(false);
    }
    ImGui.sameLine();
    if (
      uiConfirmButton(ImGui, 'Reset Stats##pk_rst_stats', {
        confirmLabel: 'Confirm Reset?',
        compact: true,
      })
    ) {
      stats = { itemsPickedUp: 0, goldPickedUp: 0, inventoryFullCount: 0, totalChaosPicked: 0 };
      evSparkHistory = [0, 0];
      pickupSparkHistory = [0, 0];
      recentPickups.length = 0;
    }
    if (!isPreviewOff && isPickitWorldSafe() && hasCursorItem()) {
      ImGui.sameLine();
      statusBadge(ImGui, 'CURSOR HELD', 'amber');
    }
  });

  withCard(ImGui, 'pk_radar_card', { title: 'Live Ground Loot Radar', tone: 'info' }, () => {
    if (isPreviewOff) {
      uiEmptyState(ImGui, 'Auto Pickit Disabled', 'Enable Auto Pickit in the sidebar to scan nearby ground drops.', {
        icon: 'waystone',
        tone: 'muted',
        height: 82,
      });
      return;
    }
    if (!player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) {
      uiEmptyState(ImGui, 'Waiting For Area', 'Enter a map or town to scan nearby ground drops.', {
        icon: 'waystone',
        tone: 'amber',
        height: 82,
      });
      return;
    }

    const mvGSearch = getCachedMV(ImGui, 'pk_groundsearch', groundSearchText);
    const gSrch = uiSearchBox(ImGui, '##groundsearch', mvGSearch, 'Filter nearby ground items...', { tone: 'info' });
    if (gSrch && gSrch.changed) groundSearchText = gSrch.value;
    const gq = (groundSearchText || '').trim().toLowerCase();

    const rows = getThrottledGroundRadarRows(player, gq);
    if (rows.length === 0) {
      uiEmptyState(ImGui, 'No Matching Ground Loot', 'Nearby drops matching your active rules appear here.', {
        icon: 'divine',
        tone: 'muted',
        height: 82,
      });
      return;
    }

    const tblFlags =
      (ImGui.TableFlags?.Borders ?? 1920) |
      (ImGui.TableFlags?.RowBg ?? 64) |
      (ImGui.TableFlags?.ScrollY ?? 33554432) |
      (ImGui.TableFlags?.SizingStretchProp ?? 24576) |
      (ImGui.TableFlags?.NoSavedSettings ?? 16);
    const colFixed = ImGui.TableColumnFlags?.WidthFixed ?? 16;
    const colStretch = ImGui.TableColumnFlags?.WidthStretch ?? 8;
    const tblW = getEffectiveAvailWidth(ImGui, 460);
    const narrowRadar = isEmbeddedWindowMode() || tblW < 540;
    const ruleMaxPx = Math.max(64, Math.floor((tblW - (narrowRadar ? 110 : 126)) * 0.36));
    withTable(ImGui, 'GroundLootTbl', 4, tblFlags, tblW, 185, () => {
      const hdr = uiSortableTableHeader(
        ImGui,
        'pk_radar_sort',
        [
          { id: 'item', label: 'Item', flags: colStretch, width: 1.25 },
          { id: 'rule', label: 'Rarity / Rule', flags: colStretch, width: 1.0 },
          { id: 'dist', label: 'Dist', flags: colFixed, width: narrowRadar ? 42 : 48 },
          { id: 'ev', label: 'Value', flags: colFixed, width: narrowRadar ? 60 : 68, defaultAsc: false },
        ],
        _radarSortState
      );
      const sortKey = `${_radarCacheAt}|${_radarCacheQuery}|${rows.length}|${hdr.colId}|${hdr.asc ? 1 : 0}`;
      if (!_radarSortedMemo || _radarSortedMemo.key !== sortKey) {
        _radarSortedMemo = {
          key: sortKey,
          sorted: hdr.sort(rows, {
            item: (r) => r.disp,
            rule: (r) => r.match.ruleName || (r.match.hidden ? 'Hidden' : 'Skip'),
            dist: (r) => r.dist,
            ev: (r) => r.ev,
          }),
        };
      }
      const sorted = _radarSortedMemo.sorted;

      const limit = Math.min(sorted.length, 40);
      for (let i = 0; i < limit; i++) {
        const r = sorted[i];
        ImGui.tableNextRow();
        ImGui.tableNextColumn();
        const col = RARITY_COLORS[r.item.rarity] ?? RARITY_COLORS[0];
        ImGui.textColored(col, escImGui(r.disp));
        ImGui.tableNextColumn();
        const rarTone = r.item.rarity >= RARITY.UNIQUE ? 'amber' : r.item.rarity === RARITY.RARE ? 'gold' : 'muted';
        statusBadge(ImGui, RARITY_LABELS[r.item.rarity] || 'Item', rarTone);
        ImGui.sameLine(0, 4);
        const ruleTxt = r.match.matches ? r.match.ruleName : r.match.hidden ? 'Hidden' : 'Skip';
        ImGui.textColored(
          r.match.matches ? PALETTE.emerald : PALETTE.textMuted,
          escImGui(fitTextToWidth(ImGui, ruleTxt, ruleMaxPx))
        );
        ImGui.tableNextColumn();
        ImGui.text(`${r.dist.toFixed(0)}u`);
        ImGui.tableNextColumn();
        if (r.ev > 0) {
          statusBadge(ImGui, formatEv(r.ev), r.ev >= 5 ? 'gold' : 'info');
        } else {
          ImGui.textColored(PALETTE.textMuted, '-');
        }
      }
    });
  });

  if (recentPickups.length > 0 || lastPickupInfo.time > 0) {
    withCard(
      ImGui,
      'pk_last',
      { title: 'Recent Pickups & Telemetry', tone: lastPickupInfo.blocked ? 'crimson' : 'emerald' },
      () => {
        if (lastPickupInfo.blocked) {
          uiWrappedText(ImGui, `BLOCKED: ${lastPickupInfo.name} -- ${lastPickupInfo.blockReason}`, PALETTE.crimson);
        }
        const narrowRec = isEmbeddedWindowMode() || getEffectiveAvailWidth(ImGui, 460) < 540;
        const list = recentPickups.length > 0 ? recentPickups.slice(0, 5) : [lastPickupInfo];
        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          if (!p || !p.name) continue;
          const evVal = Number(p.chaosEv || 0);
          if (narrowRec) {
            const evTxt = evVal > 0 ? ` (${formatEv(evVal)})` : '';
            uiWrappedText(
              ImGui,
              `- ${p.name}${evTxt} [${p.ruleName || 'Rule'} @ ${Number(p.distance || 0).toFixed(0)}u]`,
              evVal >= 5 ? PALETTE.goldBright : PALETTE.textPrimary
            );
          } else {
            ImGui.textColored(PALETTE.textPrimary, `- ${escImGui(p.name)}`);
            ImGui.sameLine();
            ImGui.textColored(
              PALETTE.textMuted,
              `[${escImGui(p.ruleName || 'Rule')} @ ${Number(p.distance || 0).toFixed(0)}u]`
            );
            if (evVal > 0) {
              ImGui.sameLine();
              statusBadge(ImGui, formatEv(evVal), evVal >= 5 ? 'gold' : 'info');
            }
          }
        }
      }
    );
  }
}

function drawPhysicsAndBackpackTab(snap, usedCells, fillFrac) {
  const mvEnabled = getCachedMV(ImGui, 'pk_en', !!currentSettings.enabled);
  const mvCheckInv = getCachedMV(ImGui, 'pk_inv', currentSettings.checkInventorySpace !== false);
  const mvEv = getCachedMV(ImGui, 'pk_ev', currentSettings.prioritizeByEv !== false);
  const mvLof = getCachedMV(ImGui, 'pk_lof', !!currentSettings.useLineOfFireReachability);
  const mvDbg = getCachedMV(ImGui, 'pk_dbg', !!currentSettings.showDebugInfo);
  const mvMinDist = getCachedMV(ImGui, 'pk_min_dist', currentSettings.minDistance ?? DEFAULT_SETTINGS.minDistance);
  const mvMaxDist = getCachedMV(ImGui, 'pk_dist', currentSettings.maxDistance ?? DEFAULT_SETTINGS.maxDistance);
  const mvRetry = getCachedMV(ImGui, 'pk_retry', currentSettings.retryDelayMs ?? DEFAULT_SETTINGS.retryDelayMs);
  const mvMaxAtt = getCachedMV(ImGui, 'pk_att', currentSettings.maxAttempts ?? DEFAULT_SETTINGS.maxAttempts);
  const mvGoldMin = getCachedMV(ImGui, 'pk_gold', currentSettings.goldMinStack ?? DEFAULT_SETTINGS.goldMinStack);
  const mvPortEx = getCachedMV(
    ImGui,
    'pk_port_ex',
    currentSettings.portalExclusionRadius ?? DEFAULT_SETTINGS.portalExclusionRadius
  );
  const mvEnemyGuard = getCachedMV(
    ImGui,
    'pk_enemy_guard',
    currentSettings.noLootWhileEnemyWithin ?? DEFAULT_SETTINGS.noLootWhileEnemyWithin
  );
  const mvMinEhp = getCachedMV(ImGui, 'pk_min_ehp', currentSettings.minLootEhpPct ?? DEFAULT_SETTINGS.minLootEhpPct);
  const mvLazy = getCachedMV(ImGui, 'pk_lazy', !!currentSettings.lazyLootMode);

  withCard(ImGui, 'pk_bag', { title: 'Backpack Occupancy & Protected Slots', tone: 'info' }, () => {
    const lockedCount = getLockedCellCount();
    statusBadge(ImGui, `${lockedCount}/60 PROTECTED`, lockedCount > 0 ? 'amber' : 'muted');
    if (isEmbeddedWindowMode()) {
      ImGui.sameLine(0, 8);
      if (
        uiButton(ImGui, 'Edit Locks ->##pk_jump_locks', {
          variant: 'ghost',
          tone: 'amber',
          compact: true,
          height: 20,
          tooltip: 'Open Stash Sorter to manage 12x5 locked slots and column lock buttons.',
        })
      ) {
        requestOpenSuiteModule('stash_sorter', { tabIndex: 0, autoEnable: true });
      }
    }
    if (snap.readable) {
      const totalCells = snapshotTotalCells(snap);
      progressMeter(
        ImGui,
        fillFrac,
        `${usedCells}/${totalCells} cells occupied (${snap.free} free)`,
        snap.free <= 4 ? 'warn' : 'gold'
      );
      ImGui.spacing();

      const probes = [
        [1, 1, '1x1'],
        [2, 1, '2x1'],
        [1, 2, '1x2'],
        [2, 2, '2x2'],
        [2, 3, '2x3'],
        [2, 4, '2x4'],
      ];
      withTable(
        ImGui,
        'PkFitMatrixTbl',
        3,
        (ImGui.TableFlags?.SizingStretchSame ?? 32768) | (ImGui.TableFlags?.NoSavedSettings ?? 16),
        0,
        0,
        () => {
          for (let i = 0; i < probes.length; i++) {
            if (i % 3 === 0) ImGui.tableNextRow();
            ImGui.tableNextColumn();
            const [w, h, label] = probes[i];
            const ok = canFitInSnapshot(snap, w, h);
            statusBadge(ImGui, `${label} ${ok ? 'OK' : 'FULL'}`, ok ? 'emerald' : 'crimson');
          }
        }
      );

      withAccordion(
        ImGui,
        'pk_bag_grid_acc',
        'Interactive 12x5 Bag & Lock Grid',
        { defaultOpen: !isEmbeddedWindowMode(), badge: `${lockedCount} locked`, tone: 'info' },
        () => {
          drawVisualMiniBackpack(snap);
          uiWrappedText(
            ImGui,
            'Click any cell to toggle shared lock; Shift+Click or Right-Click toggles column.',
            PALETTE.textMuted
          );
        }
      );
    } else {
      uiEmptyState(ImGui, 'Backpack Unreadable', 'Enter an area in-game to inspect live bag occupancy & locks.', {
        icon: 'chest',
        tone: 'amber',
        height: 82,
      });
    }
  });

  withCard(ImGui, 'pk_engine', { title: 'Pickup Engine (Essential)', tone: 'gold' }, () => {
    uiToggle(ImGui, 'Enable Auto-Pickup##pk_en', mvEnabled, {
      fullWidth: true,
      desc: 'Automatically loot matching ground drops with cursor, EHP, priority-lock & dodge guards',
      tone: 'emerald',
      onChange: (v) => saveSetting('enabled', v),
    });

    uiToggle(ImGui, 'Check Bag Space & Stack-Merge##pk_inv', mvCheckInv, {
      fullWidth: true,
      desc: 'Allow partial currency stacks & 0-slot Gold on full bags while blocking non-stackables',
      tone: 'cyan',
      onChange: (v) => saveSetting('checkInventorySpace', v),
    });

    uiToggle(ImGui, 'Prioritize High EV/Cell##pk_ev', mvEv, {
      fullWidth: true,
      desc: 'Sort nearby loot candidates by PoE.ninja Chaos EV per grid cell',
      tone: 'gold',
      onChange: (v) => saveSetting('prioritizeByEv', v),
    });

    gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 4 });

    const distRng = uiRangeSliderInt(ImGui, 'Pickup Distance Range##pk_dist_rng', mvMinDist, mvMaxDist, 0, 150, {
      suffix: 'u',
      tone: 'gold',
      width: Math.max(120, getEffectiveAvailWidth(ImGui, 240) - 26),
    });
    if (distRng && distRng.changed) {
      saveSettingsBatch({
        minDistance: distRng.min,
        maxDistance: Math.max(10, distRng.max),
      });
    }
    uiHelpMarker(ImGui, 'Minimum and maximum grid distance window for looting ground items (default 0u..50u).', {
      sameLine: true,
    });

    uiSliderInt(ImGui, 'Gold Minimum Stack##pk_gold', mvGoldMin, 1, 1000, {
      defaultVal: DEFAULT_SETTINGS.goldMinStack,
      tone: 'gold',
      onChange: (v) => saveSetting('goldMinStack', v),
    });
  });

  withAccordion(
    ImGui,
    'pk_adv_acc',
    'Advanced Physics, Reachability & Safety Tuning',
    { defaultOpen: isExpertMode() || Boolean(currentSettings.uiAdvancedMode), tone: 'amber' },
    () => {
      uiToggle(ImGui, 'Line of Fire Reachability##pk_lof', mvLof, {
        fullWidth: true,
        desc: 'Use Line-of-Fire raycast instead of wall-snapped walkable Line-of-Sight',
        tone: 'amber',
        onChange: (v) => saveSetting('useLineOfFireReachability', v),
      });

      uiToggle(ImGui, 'Close-Range Loot Only##pk_lazy', mvLazy, {
        fullWidth: true,
        desc: 'Restricts auto-loot to close height-matched range around player',
        tone: 'cyan',
        onChange: (v) => saveSetting('lazyLootMode', v),
      });

      uiToggle(ImGui, 'Verbose Console Logs##pk_dbg', mvDbg, {
        fullWidth: true,
        desc: 'Log each pickup packet and reachability skip to console',
        tone: 'muted',
        onChange: (v) => saveSetting('showDebugInfo', v),
      });

      gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 4 });

      uiSliderInt(ImGui, 'Min Guarded EHP to Loot##pk_min_ehp', mvMinEhp, 10, 95, {
        suffix: '%',
        defaultVal: DEFAULT_SETTINGS.minLootEhpPct,
        tone: 'emerald',
        onChange: (v) => saveSetting('minLootEhpPct', v),
      });

      uiSliderInt(ImGui, 'Retry Delay##pk_retry', mvRetry, 500, 5000, {
        suffix: ' ms',
        defaultVal: DEFAULT_SETTINGS.retryDelayMs,
        tone: 'info',
        onChange: (v) => saveSetting('retryDelayMs', v),
      });

      uiSliderInt(ImGui, 'Max Attempts Before Ban##pk_att', mvMaxAtt, 1, 10, {
        defaultVal: DEFAULT_SETTINGS.maxAttempts,
        tone: 'amber',
        onChange: (v) => saveSetting('maxAttempts', v),
      });

      uiSliderInt(ImGui, 'Portal Exclusion Radius##pk_port_ex', mvPortEx, 0, 35, {
        suffix: 'u',
        defaultVal: DEFAULT_SETTINGS.portalExclusionRadius,
        tone: 'amber',
        onChange: (v) => saveSetting('portalExclusionRadius', v),
      });

      uiSliderInt(ImGui, 'Pause Loot Near Monsters##pk_enemy_guard', mvEnemyGuard, 0, 120, {
        suffix: 'u (0=off)',
        defaultVal: DEFAULT_SETTINGS.noLootWhileEnemyWithin,
        tone: 'err',
        onChange: (v) => saveSetting('noLootWhileEnemyWithin', v),
      });
    }
  );
}

function onTick() {
  ensureAreaChangeSubscription();
  loadPlayerSettings();
  recordTelemetrySample();
  processAutoPickup();
}

function onDrawUI() {
  if (!Plugins.isUiVisible()) return;
  const embedded = isEmbeddedWindowMode();
  const isPreviewOff = embedded && hasSuiteModule(PLUGIN_NAME) && !isSuiteModuleEnabled(PLUGIN_NAME);
  loadPlayerSettings();

  withTheme(ImGui, () => {
    const winW = 570;
    const winH = 710;
    const pos = clampWindowPos(720, 40, winW, winH);
    setStandaloneWindowHints(ImGui, {
      size: { x: winW, y: winH },
      pos,
      cond: ImGui.Cond?.FirstUseEver ?? 4,
    });

    withWindow(ImGui, 'Auto Pickit##PickitWin', null, ImGui.WindowFlags?.None ?? 0, () => {
      const worldSafe = !isPreviewOff && isPickitWorldSafe();
      const player = worldSafe ? POE2Cache.getLocalPlayer() : null;
      const areaInfo = worldSafe ? POE2Cache.getAreaInfo() : null;
      const inSekhema = worldSafe && isInSekhemaTrial(areaInfo);

      if (!embedded) {
        gradientHeaderBar(ImGui, 'Auto Pickit & EV Filter', {
          tone: isPreviewOff ? 'muted' : currentSettings.enabled ? 'gold' : 'muted',
          badge: isPreviewOff ? 'OFF' : currentSettings.enabled ? 'ACTIVE' : 'PAUSED',
          badgeTone: isPreviewOff ? 'muted' : currentSettings.enabled ? 'emerald' : 'muted',
        });
      }

      const savedQuote =
        typeof Settings.peek === 'function' ? Settings.peek('command_center', 'quoteCurrency', _quoteCurrency) : null;
      if (savedQuote === 'c' || savedQuote === 'ex' || savedQuote === 'div') {
        _quoteCurrency = savedQuote;
      }

      const mvTopEnabled = getCachedMV(ImGui, 'pk_top_en', !!currentSettings.enabled);
      uiToggle(ImGui, 'Auto-Pickup##pk_top_en', mvTopEnabled, {
        tone: 'emerald',
        height: 18,
        help: 'Arm or pause automatic looting without digging into the Physics tab.',
        onChange: (v) => saveSetting('enabled', v),
      });
      if (inSekhema) {
        ImGui.sameLine(0, 8);
        statusBadge(ImGui, 'SEKHEMA RELICS', 'gold');
      }
      if (!embedded) {
        ImGui.sameLine(0, 8);
        const isDocked = typeof Plugins?.isDocked === 'function' && Plugins.isDocked(PLUGIN_NAME);
        if (dockButton(ImGui, isDocked ? 'Undock' : 'Dock', isDocked, 70, 22)) {
          if (isDocked) Plugins.undock(PLUGIN_NAME);
          else Plugins.dock(PLUGIN_NAME);
        }
      }
      if (getEffectiveAvailWidth(ImGui, 420) >= 340) ImGui.sameLine(0, 8);
      const qRes = uiChipGroup(ImGui, 'pk_quote_chips', QUOTE_CHIPS, _quoteCurrency, { multi: false, height: 22 });
      if (qRes.changed && qRes.selected) {
        _quoteCurrency = String(qRes.selected);
        Settings.set('command_center', 'quoteCurrency', _quoteCurrency);
      }

      const snap = !worldSafe
        ? { readable: false, width: 12, height: 5, free: 0, items: [], occ: null }
        : invSnapshot();
      const totalCells = snapshotTotalCells(snap);
      const usedCells = snap.readable ? Math.max(0, totalCells - snap.free) : 0;
      const fillFrac = snap.readable ? Math.max(0, Math.min(1, usedCells / totalCells)) : 0;

      let enabledRulesCount = 0;
      for (let i = 0; i < filterRules.length; i++) {
        if (filterRules[i] && filterRules[i].enabled) enabledRulesCount++;
      }

      uiKpiStrip(ImGui, 'pk_kpi_strip', [
        {
          label: 'Picked',
          value: String(stats.itemsPickedUp),
          sub: `${stats.goldPickedUp}g`,
          tone: 'emerald',
          icon: 'star',
        },
        {
          label: 'Session EV',
          value: stats.totalChaosPicked > 0 ? formatEv(stats.totalChaosPicked) : '0c',
          tone: 'gold',
          icon: _quoteCurrency === 'div' ? 'divine' : _quoteCurrency === 'ex' ? 'exalt' : 'chaos',
        },
        {
          label: 'Bag Fill',
          value: isPreviewOff ? 'OFF' : snap.readable ? `${Math.round(fillFrac * 100)}%` : '?',
          ratio: fillFrac,
          tone: isPreviewOff ? 'muted' : snap.free <= 4 ? 'crimson' : 'gold',
        },
        {
          label: 'Rules',
          value: `${enabledRulesCount}/${filterRules.length}`,
          sub: String(currentSettings.strictnessPreset || 'custom').slice(0, 8),
          tone: 'cyan',
        },
      ]);

      gradientDivider(ImGui, { tone: 'gold', spacingY: 5 });

      const mvTab = getCachedMV(ImGui, 'pk_active_tab', activeTabIdx);
      activeTabIdx = segmentedTabs(
        ImGui,
        'PickitSegTabs',
        [
          { label: 'Live Feed & Radar' },
          { label: 'Filter Rules', badge: String(enabledRulesCount) },
          { label: 'Physics & Backpack' },
        ],
        mvTab,
        { tone: 'gold' }
      );

      gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 4 });

      if (activeTabIdx === 0) {
        drawLiveFeedAndStatsTab(player, isPreviewOff);
      } else if (activeTabIdx === 1) {
        drawFilterRulesUI();
      } else {
        drawPhysicsAndBackpackTab(snap, usedCells, fillFrac);
      }
    });
  });
}

function onEnable() {
  ensureAreaChangeSubscription();
  loadPlayerSettings();
}

function onDisable() {
  handleAreaChange();
  teardownAreaChangeSubscription();
  releasePickitLocks(true);
  pendingPickups.clear();
  filterStore.flush(true);
}

export const pickitPlugin = {
  onTick,
  onDrawUI,
  onEnable,
  onDisable,
  applyStrictnessPreset,
  getFilterRules() {
    return filterRules;
  },
  setFilterRules(next) {
    if (Array.isArray(next)) filterRules = next;
  },
};

export {
  getItemData,
  matchesFilterRules,
  getLootCandidatesForMapper,
  getPickitCooldownMs,
  isWalkThroughLoot,
  stacksIntoExistingBag,
  hasBlockingEnemyNearby,
};
