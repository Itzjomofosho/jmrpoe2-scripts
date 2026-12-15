import { fullPresetPatch } from './core/preset_keys.js';
import { POE2Cache, poe2 as _cachedPoe2 } from './poe2_cache.js';
import { Settings } from './Settings.js';
import {
  OFFSETS,
  isUserPtr,
  isInGameMemorySafe,
  r64,
  ru32,
  ri32,
  ru8,
  getGameUi,
  findControlByName,
  readControlName,
  readStdWString,
  resolveComponent,
  readStateMachineStates,
  readStateMachineLegacyCurrent,
} from './core/offsets.js';
import { isValidServerEntityId } from './core/packets.js';
import {
  isInSekhemaTrial,
  getHonourState,
  readSekhemaResources,
  isSekhemaVaultChest,
  parseVaultChest,
  isSekhemaCrystalOrHourglass,
  vaultChestPriority,
  isSekhemaShrineUnsafe,
  isSekhemaLever,
  isSekhemaPortalHazard,
  isSekhemaTrapHazard,
  VAULT_CHEST_PRIORITY_ORDER,
} from './core/sekhema_guard.js';
import { POE2_STAT_IDS } from './generated/poe2_stat_ids.js';
import { setExternalCapsule, clearExternalCapsule } from './core/weakaura_hud.js';
import { isEmbeddedWindowMode, onSessionReset } from './core/unified_menu_host.js';
import {
  PALETTE,
  escImGui,
  rawDrawText,
  colorToU32,
  getCachedMV,
  getEffectiveAvailWidth,
  withTheme,
  withWindow,
  setStandaloneWindowHints,
  withChild,
  withTabBar,
  withTabItem,
  withTable,
  withCard,
  withDisabled,
  withAccordion,
  infoCard,
  statusBadge,
  hudGaugeBar,
  uiToggle,
  uiSliderInt,
  uiButton,
  uiConfirmButton,
  uiKpiStrip,
  uiPresetStrip,
  uiEmptyState,
  uiHelpMarker,
  uiWrappedText,
  uiSortableTableHeader,
  fitTextToWidth,
  drawDashedPolylineAA,
  drawChevrons,
  isCircleContains,
  gradientDivider,
  gradientHeaderBar,
  segmentedTabs,
  dockButton,
  reserveHudSlot,
  safeInvisibleButton,
  pushToast,
} from './core/imgui_theme.js';

const PLUGIN_NAME = 'sekhema_helper';
const TILE_TO_GRID = 23.0;
const GRID_TO_WORLD = 250.0 / 23.0;
const CRYSTAL_CLUSTER_ID_GAP = 200;
const CRYSTAL_ROOM_MARGIN = 30;
const MAX_KNOWN_ROOMS_CACHE = 128;
const SCAN_INTERVAL_MS = 200;
const UI_VISIBLE_MASK = 1 << OFFSETS.UI.VisibleBit;
const HONOUR_RES_MAX_CAP = 90;
const HONOUR_RES_MAX_BONUS_CAP = 15;

function getPoe2Api() {
  return POE2Cache.getRawPOE2() || _cachedPoe2 || null;
}

const DEFAULT_SETTINGS = Object.freeze({
  enabled: true,
  drawOverlay: true,
  drawTrapCircles: true,
  drawCrystalTsp: true,
  drawVaultOptimizer: true,
  drawShrineWarnings: true,
  drawOfferOverlays: true,
  drawPlotOverlay: false,
  avoidUnknownSmoke: false,
  syncWeakAuraCapsule: true,
  scoringProfile: 'balanced',
  afflictionScalePct: 100,
  defenseAfflictionPenalty: 65,
  honourAfflictionPenalty: 40,
  smokePenalty: 25,
});

export const SEKHEMA_SCORING_PROFILES = Object.freeze([
  Object.freeze({
    id: 'balanced',
    label: 'Balanced',
    tone: 'gold',
    icon: 'sekhema',
    desc: 'Balanced Honour safety, Merchants/Fountains, and Vault Key rewards.',
    afflictionMul: 1.0,
    honourMul: 1.0,
    bonuses: Object.freeze({}),
  }),
  Object.freeze({
    id: 'no_hit',
    label: 'No-Hit',
    tone: 'crimson',
    icon: 'warning',
    desc: 'Maximizes Fountains/Boons/Shrines, severely penalizes Traps, Gauntlets, and all Afflictions.',
    afflictionMul: 1.45,
    honourMul: 1.6,
    bonuses: Object.freeze({
      radiantfountain: 28,
      fountain: 24,
      boon: 22,
      shrine: 18,
      merchant: 12,
      gauntlet: -28,
      trap: -30,
      chalice: -18,
      hourglasstrial: -16,
      hourglass: -16,
    }),
  }),
  Object.freeze({
    id: 'relic_farm',
    label: 'Relic Farm',
    tone: 'emerald',
    icon: 'chest',
    desc: 'Prioritizes Relics, Merchants, Treasure, Gold Keys, and Caches for maximum Trial loot.',
    afflictionMul: 0.85,
    honourMul: 0.9,
    bonuses: Object.freeze({
      relic: 32,
      merchant: 26,
      treasure: 24,
      goldkey: 24,
      cache: 20,
      silverkey: 14,
    }),
  }),
]);

const SEKHEMA_OVERLAY_PRESETS = Object.freeze([
  Object.freeze({
    id: 'safe_honour',
    label: 'Safe Honour',
    tone: 'gold',
    desc: 'All safety overlays active: Traps, Portal Hazards, Unsafe Shrines, Crystal TSP, Vault Budget, and WeakAura sync.',
    patch: Object.freeze({
      drawOverlay: true,
      drawTrapCircles: true,
      drawCrystalTsp: true,
      drawVaultOptimizer: true,
      drawShrineWarnings: true,
      avoidUnknownSmoke: true,
      syncWeakAuraCapsule: true,
    }),
  }),
  Object.freeze({
    id: 'speed_farm',
    label: 'Speed Farm',
    tone: 'cyan',
    desc: 'Focus on Crystal 2-Opt TSP, Vault Key Optimizer, and WeakAura HUD with minimal clutter.',
    patch: Object.freeze({
      drawOverlay: true,
      drawTrapCircles: false,
      drawCrystalTsp: true,
      drawVaultOptimizer: true,
      drawShrineWarnings: true,
      drawPlotOverlay: false,
      avoidUnknownSmoke: false,
      syncWeakAuraCapsule: true,
    }),
  }),
  Object.freeze({
    id: 'minimal_hud',
    label: 'Minimal HUD',
    tone: 'muted',
    desc: 'Keep only Honour bar and WeakAura capsules without world circles.',
    patch: Object.freeze({
      drawOverlay: true,
      drawTrapCircles: false,
      drawCrystalTsp: false,
      drawVaultOptimizer: false,
      drawShrineWarnings: false,
      drawPlotOverlay: false,
      syncWeakAuraCapsule: true,
    }),
  }),
]);

let currentSettings = { ...DEFAULT_SETTINGS };
let currentPlayerName = null;
let _activeOverlayPresetId = '';

function u32(rgba) {
  return colorToU32(rgba[0], rgba[1], rgba[2], rgba[3]);
}

const knownRoomsCache = new Map();
let _knownRoomsFloorKey = '';
let _areaUnsub = null;
let _lastScanAt = 0;
let _vaultPlanVersion = 0;
let _vaultCacheVersion = -1;
let _vaultCacheSortKey = '';
let _vaultCachedRows = [];
let _vaultCachedSorted = [];
let _dagCanvasCache = null;

function createEmptyState() {
  return {
    inTrial: false,
    areaName: '',
    floor: 0,
    honour: { current: 0, max: 0, pct: 100, isLow: false, hasGhastlyScythe: false, hasCostlyAid: false },
    resources: { bronzeKeys: 0, silverKeys: 0, goldKeys: 0, sacredWater: -1, keysReadable: true },
    dag: {
      layers: [],
      currentLayer: -1,
      currentRoom: -1,
      choices: [],
      counter: 0,
    },
    bestPath: null,
    defense: { armour: 0, evasion: 0, es: 0, life: 0 },
    plots: [],
    crystals: [],
    crystalRoute: [],
    chests: [],
    chestPlan: { selected: [], skipped: [] },
    unsafeShrines: [],
    levers: [],
    traps: [],
    portals: [],
    relicSummary: null,
  };
}

let _state = createEmptyState();

function loadPlayerSettings() {
  const player = POE2Cache.getLocalPlayer();
  const pName = Settings.getValidPlayerName(player);
  if (!pName) return;
  if (currentPlayerName !== pName) {
    currentPlayerName = pName;
    currentSettings = { ...DEFAULT_SETTINGS, ...Settings.get(PLUGIN_NAME, DEFAULT_SETTINGS) };
  }
}

function saveSetting(key, value) {
  currentSettings[key] = value;
  Settings.set(PLUGIN_NAME, key, value);
}

function buildScoringContext(overrides = {}) {
  return {
    honour: _state.honour,
    sacredWater: _state.resources.sacredWater,
    defense: _state.defense,
    avoidUnknownSmoke: currentSettings.avoidUnknownSmoke,
    scoringProfile: currentSettings.scoringProfile,
    afflictionScalePct: currentSettings.afflictionScalePct,
    defenseAfflictionPenalty: currentSettings.defenseAfflictionPenalty,
    honourAfflictionPenalty: currentSettings.honourAfflictionPenalty,
    smokePenalty: currentSettings.smokePenalty,
    floor: _state.floor || 1,
    ...overrides,
  };
}

function recomputeBestPathNow() {
  if (!_state.dag || !Array.isArray(_state.dag.layers) || _state.dag.layers.length === 0) {
    _state.bestPath = null;
    return;
  }
  _state.bestPath = findBestSekhemaPath(
    _state.dag.layers,
    buildScoringContext({
      currentLayer: _state.dag.currentLayer,
      currentRoom: _state.dag.currentRoom,
    })
  );
}

export function applySekhemaProfile(profileId) {
  const prof = SEKHEMA_SCORING_PROFILES.find((p) => p.id === profileId);
  if (!prof) return false;
  saveSetting('scoringProfile', prof.id);
  recomputeBestPathNow();
  pushToast(`Sekhema Profile: ${prof.label}`, prof.desc, prof.tone || 'gold', 3.0);
  return true;
}

export function getSekhemaSnapshot() {
  return _state;
}

export const HONOUR_RESISTANCE_CAP = 75;
const RELIC_CLASS_OR_PATH_RX = /\b(?:sanctumrelic|relic)\b|\/(?:sanctum\/)?relics?\//i;
const RELIC_BASE_WORD_RX = /\b(?:relic|sanctumrelic|amphora|urn|incense|tapestry|coffer|seal|vase)\b/i;
const NON_RELIC_CLASS_OR_PATH_RX =
  /\b(?:lifeflask|manaflask|hybridflask|utilityflask|charm|ring|amulet|belt|helmet|bodyarmour|boots|gloves|shield|quiver|focus|bow|crossbow|wand|staff|sceptre|mace|sword|axe|claw|dagger|spear|flail|quarterstaff|talisman|waystone|map|currency|gem|jewel|omen|tablet|soulcore|rune)\b|Metadata\/Items\/(?:Weapons|Armours|Rings|Amulets|Belts|Flasks|Charms|Currency|Gems|Jewels|Maps|Waystones|TowerAugment|SoulCores|Runes|Omens)\//i;

export function isSekhemaRelicItem(it) {
  if (!it || typeof it !== 'object') return false;
  const pathVal = it.itemPath || it.path || it.metadataPath || it.metadata || '';
  const classAndPath = `${String(it.itemClass || '')} ${String(pathVal)}`;
  if (RELIC_CLASS_OR_PATH_RX.test(classAndPath)) return true;
  if (NON_RELIC_CLASS_OR_PATH_RX.test(classAndPath)) return false;
  const names = `${String(it.baseName || it.base || '')} ${String(it.fullName || '')} ${String(it.name || '')}`;
  return RELIC_BASE_WORD_RX.test(names);
}

function _extractModNameAndValue(mod) {
  if (!mod) return { name: '', val: 0 };
  if (typeof mod === 'string') {
    const mNum = mod.match(/([+-]?\d+(?:\.\d+)?)/);
    return { name: mod, val: mNum ? Number(mNum[1]) : 0 };
  }
  const name = String(mod.name || mod.displayName || mod.id || mod.text || '');
  const rawVal =
    mod.value0 !== undefined && mod.value0 !== null
      ? mod.value0
      : Array.isArray(mod.statValues) && mod.statValues.length > 0
        ? mod.statValues[0]
        : mod.value;
  let v0 = rawVal !== undefined && rawVal !== null ? Number(rawVal) : NaN;
  if (!Number.isFinite(v0) || v0 === 0) {
    const textSrc = String(mod.displayName || mod.text || '');
    const mNum = textSrc.match(/([+-]?\d+(?:\.\d+)?)/);
    if (mNum) v0 = Number(mNum[1]);
  }
  return { name, val: Number.isFinite(v0) ? v0 : 0 };
}

function _signedPositiveStatDelta(name, val) {
  if (val > 0 && /\b(?:reduced|less)\b/i.test(name) && !/\b(?:increased|more|additional)\b/i.test(name)) {
    return -val;
  }
  return val;
}

function _reductionStatDelta(name, val) {
  if (/\b(?:increased|more)\b/i.test(name) && !/\b(?:reduced|less|discount)\b/i.test(name)) {
    return -Math.abs(val);
  }
  return Math.abs(val);
}

function _firstNonEmptyList(...lists) {
  for (let i = 0; i < lists.length; i++) {
    if (Array.isArray(lists[i]) && lists[i].length > 0) return lists[i];
  }
  return [];
}

function _collectRelicMods(it, modsInfo) {
  const modObj = it.mods && !Array.isArray(it.mods) && typeof it.mods === 'object' ? it.mods : null;
  const explicitList = _firstNonEmptyList(modsInfo?.explicitMods, it.explicitMods, modObj?.explicitMods);
  const implicitList = _firstNonEmptyList(modsInfo?.implicitMods, it.implicitMods, modObj?.implicitMods);
  const enchantList = _firstNonEmptyList(modsInfo?.enchantMods, it.enchantMods, modObj?.enchantMods);
  const fallbackFlatMods =
    explicitList.length === 0 && implicitList.length === 0 && Array.isArray(it.mods) ? it.mods : [];
  return explicitList.concat(implicitList, enchantList, fallbackFlatMods);
}

export function summarizeSekhemaRelics(items, getModsFn = null) {
  const totals = {
    relicCount: 0,
    honourResPct: 0,
    uncappedHonourResPct: 0,
    maxHonourResBonus: 0,
    honourResCap: HONOUR_RESISTANCE_CAP,
    honourResGap: HONOUR_RESISTANCE_CAP,
    honourResCapped: false,
    maxHonourPct: 0,
    sacredWaterPct: 0,
    merchantChoices: 0,
    merchantDiscountPct: 0,
    bossDamagePct: 0,
    moveSpeedPct: 0,
    roomsRevealed: 0,
    relicQuantityPct: 0,
    defencesPct: 0,
    trapDamageReducedPct: 0,
    honourRestoredPct: 0,
  };
  if (!Array.isArray(items) || items.length === 0) return totals;

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!isSekhemaRelicItem(it)) continue;
    totals.relicCount++;

    let modsInfo = null;
    const addr = Number(it.itemAddress || it.address || 0) || 0;
    if (typeof getModsFn === 'function' && addr > 0) {
      try {
        const m = getModsFn(addr);
        if (m && m.isValid !== false) modsInfo = m;
      } catch (_) {}
    }
    const allMods = _collectRelicMods(it, modsInfo);

    for (let j = 0; j < allMods.length; j++) {
      const { name, val } = _extractModNameAndValue(allMods[j]);
      if (!name || val === 0) continue;
      if (/Max(?:imum)?\s*Honour\s*Resist|Max(?:imum)?\s*Resolve\s*Resist/i.test(name)) {
        totals.maxHonourResBonus += _signedPositiveStatDelta(name, val);
      } else if (/Honour\s*Resist|Honour.*Resist|Resolve\s*Resist/i.test(name)) {
        totals.uncappedHonourResPct += _signedPositiveStatDelta(name, val);
      } else if (/Max(?:imum)?\s*Honour|Max(?:imum)?\s*Resolve/i.test(name)) {
        totals.maxHonourPct += _signedPositiveStatDelta(name, val);
      } else if (
        /Sacred\s*Water|Fountain\s*Water|Sanctum\s*Gold|Sanctum(?:Fountain|Monsters)DoubleGoldChance|SanctumStartingGold|SanctumGoldOnRoomCompletion/i.test(
          name
        )
      ) {
        totals.sacredWaterPct += _signedPositiveStatDelta(name, val);
      } else if (
        /Merchant\s*Choice|Additional\s*Merchant|Merchant\s*Option|SanctumMerchantExtraOptions|choices?\s+at\s+Merchant|Merchant.*choices?/i.test(
          name
        )
      ) {
        totals.merchantChoices += _signedPositiveStatDelta(name, val);
      } else if (
        /Merchant\s*Price|Merchant\s*Discount|Merchant\s*Cost|SanctumMerchantReducedCosts|reduced.*Merchant/i.test(name)
      ) {
        totals.merchantDiscountPct += _reductionStatDelta(name, val);
      } else if (
        /Boss\s*Damage|Damage\s*Against\s*Boss|Unique\s*Enemy\s*Damage|Boss\s*Taken|Boss(?:es)?\s*Take.*Damage|SanctumBossIncreasedDamageTaken/i.test(
          name
        )
      ) {
        totals.bossDamagePct += _signedPositiveStatDelta(name, val);
      } else if (/Movement\s*Speed|Movement\s*Velocity/i.test(name)) {
        totals.moveSpeedPct += _signedPositiveStatDelta(name, val);
      } else if (/Rooms?\s*Revealed|Additional\s*Rooms?|Map\s*Reveal|SanctumRevealExtraRoom/i.test(name)) {
        totals.roomsRevealed += _signedPositiveStatDelta(name, val);
      } else if (/Relic\s*Quantity|Quantity\s*of\s*Relics?|Relic\s*Drop/i.test(name)) {
        totals.relicQuantityPct += _signedPositiveStatDelta(name, val);
      } else if (/Increased\s*Defences|\bDefences\b|SanctumDefences/i.test(name)) {
        totals.defencesPct += _signedPositiveStatDelta(name, val);
      } else if (/Trap\s*Damage|Damage\s*(?:Taken\s*)?from\s*Traps?/i.test(name)) {
        totals.trapDamageReducedPct += _reductionStatDelta(name, val);
      } else if (/Honour\s*Restored|Restored\s*Honour|SanctumResolveRecovery/i.test(name)) {
        totals.honourRestoredPct += _signedPositiveStatDelta(name, val);
      }
    }
  }

  totals.maxHonourResBonus = Math.min(HONOUR_RES_MAX_BONUS_CAP, Math.max(0, Math.round(totals.maxHonourResBonus)));
  totals.honourResCap = Math.min(HONOUR_RES_MAX_CAP, HONOUR_RESISTANCE_CAP + totals.maxHonourResBonus);
  totals.uncappedHonourResPct = Math.round(totals.uncappedHonourResPct);
  totals.honourResPct = Math.min(totals.honourResCap, totals.uncappedHonourResPct);
  totals.honourResGap = Math.max(0, totals.honourResCap - totals.honourResPct);
  totals.honourResCapped = totals.honourResPct >= totals.honourResCap;
  return totals;
}

export function scanVisibleSekhemaRelics(rawPoe = null) {
  const api = rawPoe || getPoe2Api();
  if (!api || POE2Cache.inLoadingTransition || !isInGameMemorySafe(api)) return summarizeSekhemaRelics([]);
  const seenAddrs = new Set();
  const relicItems = [];
  const collect = (items) => {
    if (!Array.isArray(items)) return;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!isSekhemaRelicItem(it)) continue;
      const addr = Number(it.itemAddress || it.address || 0) || 0;
      if (addr > 0 && seenAddrs.has(addr)) continue;
      if (addr > 0) seenAddrs.add(addr);
      relicItems.push(it);
    }
  };
  try {
    if (typeof api.getVisibleInventories === 'function') {
      const vis = api.getVisibleInventories({ includeHidden: false }) || [];
      const altarInvs = vis.filter(
        (v) => v && v.isVisible !== false && /relic|altar|sanctum/i.test(String(v.uiPath || v.name || ''))
      );
      const srcInvs = altarInvs.length > 0 ? altarInvs : vis.filter((v) => v && v.isVisible !== false);
      for (let i = 0; i < srcInvs.length; i++) collect(srcInvs[i]?.items);
    }
    if (relicItems.length === 0) {
      if (typeof api.getMainInventory === 'function') {
        collect(api.getMainInventory()?.items);
      } else if (typeof api.getInventory === 'function') {
        collect(api.getInventory(1)?.items);
      }
    }
  } catch (_) {}
  const getMods = typeof api.getItemMods === 'function' ? (addr) => api.getItemMods(addr) : null;
  const summary = summarizeSekhemaRelics(relicItems, getMods);
  _state.relicSummary = summary;
  return summary;
}

const ROOM_BASE_WEIGHT_ENTRIES = Object.freeze([
  ['affliction', -35],
  ['trap', -25],
  ['boss', 100],
  ['radiantfountain', 60],
  ['merchant', 55],
  ['treasure', 50],
  ['fountain', 45],
  ['goldkey', 42],
  ['shrine', 40],
  ['boon', 38],
  ['relic', 36],
  ['cache', 32],
  ['silverkey', 30],
  ['escape', 26],
  ['ritual', 22],
  ['hourglasstrial', 20],
  ['hourglass', 20],
  ['bronzekey', 18],
  ['chalice', 16],
  ['gauntlet', 15],
  ['unknown', -12],
]);

const MONSTER_DEFENSE_AFF_RX =
  /(?:monsters?|enemies)\s+(?:have|gain|get|with)\b[^,;.]*(?:armour|evasion|energy\s*shield)/i;

function getPlayerDefenseProfile(player) {
  const statMap = typeof POE2Cache.getStatMap === 'function' ? POE2Cache.getStatMap() : null;
  const readStat = (name, fallbackId) => {
    const liveId =
      typeof POE2Cache.resolveStatId === 'function' ? POE2Cache.resolveStatId(name, fallbackId) : fallbackId;
    const lookup = (id) => {
      if (statMap instanceof Map) {
        const v = statMap.get(id);
        if (Number.isFinite(v)) return v;
      } else if (statMap && typeof statMap === 'object' && !Array.isArray(statMap)) {
        const v = Number(statMap[id]);
        if (Number.isFinite(v)) return v;
      }
      if (player && player.stats && !Array.isArray(player.stats)) {
        const v = Number(player.stats[id]);
        if (Number.isFinite(v)) return v;
      }
      return undefined;
    };
    const v1 = lookup(liveId);
    if (v1 !== undefined) return v1;
    if (liveId !== fallbackId) {
      const v2 = lookup(fallbackId);
      if (v2 !== undefined) return v2;
    }
    return 0;
  };
  return {
    armour: readStat('armour', POE2_STAT_IDS.ARMOUR),
    evasion: readStat('evasion_rating', POE2_STAT_IDS.EVASION),
    es: readStat('maximum_energy_shield', POE2_STAT_IDS.MAX_ES) || Number(player?.esMax) || 0,
    life: readStat('maximum_life', POE2_STAT_IDS.MAX_LIFE) || Number(player?.healthMax) || 0,
  };
}

function resolveScoringProfile(profileId) {
  const id = String(profileId || currentSettings.scoringProfile || 'balanced').toLowerCase();
  return SEKHEMA_SCORING_PROFILES.find((p) => p.id === id) || SEKHEMA_SCORING_PROFILES[0];
}

const SEKHEMA_NAMED_AFFLICTION_PENALTIES = Object.freeze({
  "orbala's leathers": 0,
  'glass shard': 400,
  'ghastly scythe': 400,
  'veiled sight': 350,
  'myriad aspersions': 350,
  'deceptive mirror': 400,
  'purple smoke': 300,
  'golden smoke': 55,
  'red smoke': 300,
  'black smoke': 300,
  'rapid quicksand': 110,
  'deadly snare': 100,
  'forgotten traditions': 95,
  'season of famine': 95,
  'orb of negation': 95,
  'winter drought': 95,
  'branded balbalakh': 90,
  'chiselled stone': 90,
  'weakened flesh': 30,
  untouchable: 100,
  'costly aid': 95,
  'blunt sword': 95,
  'spiked shell': 95,
  'suspected sympathiser': 40,
  haemorrhage: 35,
  'unquenched thirst': 50,
  'unassuming brick': 90,
  "tradition's demand": 80,
  'fiendish wings': 55,
  'hungry fangs': 70,
  'worn sandals': 55,
  'trade tariff': 45,
  'death toll': 65,
  'spiked exit': 55,
  'exhausted wells': 35,
  'gate toll': 25,
  'leaking waterskin': 25,
  'low rivers': 25,
  'rusted mallet': 15,
  'chains of binding': 15,
  'dishonoured tattoo': 15,
  'tattered blindfold': 15,
  'dark pit': 15,
  'honed claws': 15,
});

const SEKHEMA_NO_HIT_LETHAL_AFFLICTIONS = Object.freeze({
  'death toll': 600,
  'spiked exit': 650,
  'deceptive mirror': 500,
  'glass shard': 450,
  'myriad aspersions': 450,
});

export const SEKHEMA_BOON_CATALOG = Object.freeze({
  'hare foot': Object.freeze({
    tier: 'S+',
    score: 95,
    note: '+40% Movement Speed (massive for Escape/Gauntlet/Zarokh)',
  }),
  'all-seeing eye': Object.freeze({
    tier: 'S+',
    score: 98,
    note: 'Reveals entire Trial Map (counters Smoke afflictions)',
  }),
  'silver tongue': Object.freeze({
    tier: 'S+',
    score: 94,
    note: '50% Merchant discount (snowballs all subsequent Boons)',
  }),
  'moment of peace': Object.freeze({
    tier: 'S+',
    score: 92,
    note: 'Cannot take Damage in next room (clutch for Boss/No-Hit)',
  }),
  'ornate dagger': Object.freeze({ tier: 'S', score: 85, note: '+50% More Damage' }),
  'sacred flame': Object.freeze({ tier: 'S', score: 82, note: '+30% More Damage + faster boss kills' }),
  'holy water': Object.freeze({ tier: 'S', score: 80, note: 'Gain extra Sacred Water on room completion' }),
  'scrying crystal': Object.freeze({ tier: 'S', score: 84, note: 'Reveals +1 room ahead on the Trial Map' }),
  "merchant's greed": Object.freeze({ tier: 'A', score: 74, note: 'Extra choices at Balbala Merchant' }),
  'crystal chalice': Object.freeze({ tier: 'A', score: 72, note: 'Major Honour & recovery boost' }),
  'golden chalice': Object.freeze({ tier: 'A', score: 70, note: 'Boosts Honour recovery & Sacred Water' }),
  'serrated arrowhead': Object.freeze({ tier: 'A', score: 68, note: 'Monsters take increased Damage' }),
  'blessed urn': Object.freeze({ tier: 'A', score: 65, note: 'Extra Relic effect / drop scaling' }),
  'mirror of fortune': Object.freeze({ tier: 'A', score: 76, note: 'Doubles next Boon / reward pickup' }),
  'fountain of youth': Object.freeze({ tier: 'B', score: 58, note: 'Restores Honour each room' }),
  'bronze bell': Object.freeze({ tier: 'B', score: 52, note: 'Reduces Monster Life' }),
});

export function gradeSekhemaBoon(nameOrText, context = {}) {
  const low = String(nameOrText || '')
    .trim()
    .toLowerCase();
  if (!low) return { tier: 'C', score: 25, verdict: 'SKIP', note: 'Unknown boon' };
  const profile = resolveScoringProfile(context.scoringProfile);
  for (const key of Object.keys(SEKHEMA_BOON_CATALOG)) {
    if (low.includes(key)) {
      const entry = SEKHEMA_BOON_CATALOG[key];
      let score = entry.score;
      if (profile.id === 'no_hit' && (key === 'hare foot' || key === 'moment of peace' || key === 'all-seeing eye')) {
        score += 15;
      }
      if (key === 'silver tongue' && Number(context.floor || 1) >= 4) {
        score = Math.round(score * 0.45);
      }
      const verdict = score >= 85 ? 'BUY S+' : score >= 65 ? 'BUY' : 'OPTIONAL';
      return { key, tier: entry.tier, score, verdict, note: entry.note };
    }
  }
  if (/more damage|movement speed|cannot take damage|reveal.*map|discount/i.test(low)) {
    return { key: 'generic_strong', tier: 'A', score: 72, verdict: 'BUY', note: 'High-impact combat/speed/map boon' };
  }
  return { key: 'generic', tier: 'B', score: 45, verdict: 'OPTIONAL', note: 'Situational boon' };
}

export function evaluateAccursedPact(benefitText, costText, context = {}) {
  const ben = String(benefitText || '').toLowerCase();
  const cost = String(costText || '').toLowerCase();
  const profile = resolveScoringProfile(context.scoringProfile);
  const def = context.defense || { armour: 0, evasion: 0, es: 0, life: 0 };
  const hasScythe = Boolean(context.honour && context.honour.hasGhastlyScythe);

  let gain = 0;
  const reasons = [];
  if (/remove.*affliction|purge.*affliction|lose.*affliction/i.test(ben)) {
    const purgedPen = evaluateAfflictionPenalty(ben, def, hasScythe, profile, context, []);
    const purgeVal = purgedPen > 0 ? purgedPen : 140;
    gain += purgeVal;
    reasons.push(`Purge Affliction +${Math.round(purgeVal)}`);
  }
  if (/major boon|gain.*boon/i.test(ben)) {
    const boonEval = gradeSekhemaBoon(ben, context);
    const boonVal = /major boon/i.test(ben) ? Math.max(95, boonEval.score) : boonEval.score;
    gain += boonVal;
    reasons.push(`Boon +${boonVal}`);
  }
  if (/restore.*honour|maximum honour/i.test(ben) && !hasScythe) {
    const hPct = Number(context.honour?.pct ?? 100);
    const hVal = hPct < 60 ? 85 : 35;
    gain += hVal;
    reasons.push(`Honour +${hVal}`);
  }
  if (/sacred water/i.test(ben)) {
    gain += 30;
    reasons.push('Sacred Water +30');
  }

  let loss = 0;
  const costAffPen = evaluateAfflictionPenalty(cost, def, hasScythe, profile, context, []);
  if (costAffPen > 0) {
    loss += costAffPen;
    reasons.push(`Affliction Cost -${Math.round(costAffPen)}`);
  } else if (/random.*minor affliction|gain.*affliction/i.test(cost)) {
    const randPen = Math.round(90 * (profile.afflictionMul || 1));
    loss += randPen;
    reasons.push(`Random Affliction -${randPen}`);
  }
  if (/lose.*all.*sacred water|lose.*sacred water/i.test(cost)) {
    const wPen = /all/i.test(cost) ? 55 : 25;
    loss += wPen;
    reasons.push(`Water Cost -${wPen}`);
  }
  if (/lose.*honour|maximum honour/i.test(cost)) {
    const hPen = hasScythe || context.hasScythe ? 450 : profile.id === 'no_hit' ? 180 : 65;
    loss += hPen;
    reasons.push(`Honour Cost -${hPen}`);
  }

  const netEv = Math.round(gain - loss);
  const verdict = netEv >= 40 ? 'TAKE PACT' : netEv >= -10 ? 'SITUATIONAL' : 'SKIP TRAP';
  return { netEv, gain: Math.round(gain), loss: Math.round(loss), verdict, reasons };
}

function evaluateNamedAfflictionPenalty(aff, def, hasScythe, profile, defPenHigh, affMul, breakdown) {
  let pen = 0;
  let matchedNamed = false;
  const esHigh = Math.round(defPenHigh * 1.3);

  if (aff.includes('sharpened arrowhead')) {
    const p = Math.round((def.armour > 1500 ? defPenHigh : 15) * affMul);
    pen += p;
    matchedNamed = true;
    breakdown.push(`Sharpened Arrowhead (Armour) -${p}`);
  }
  if (aff.includes('iron manacles')) {
    const p = Math.round((def.evasion > 1500 ? defPenHigh : 15) * affMul);
    pen += p;
    matchedNamed = true;
    breakdown.push(`Iron Manacles (Evasion) -${p}`);
  }
  if (aff.includes('shattered shield')) {
    const p = Math.round((def.es > 400 ? esHigh : 10) * affMul);
    pen += p;
    matchedNamed = true;
    breakdown.push(`Shattered Shield (ES) -${p}`);
  }
  if (aff.includes('corrosive concoction')) {
    const base =
      (def.armour > 1500 ? defPenHigh : 0) + (def.evasion > 1500 ? defPenHigh : 0) + (def.es > 400 ? esHigh : 0);
    const p = Math.round(Math.max(20, base) * affMul);
    pen += p;
    matchedNamed = true;
    breakdown.push(`Corrosive Concoction (All Def) -${p}`);
  }

  const isNoHit = profile.id === 'no_hit' || hasScythe;
  for (const name of Object.keys(SEKHEMA_NAMED_AFFLICTION_PENALTIES)) {
    if (!aff.includes(name)) continue;
    matchedNamed = true;
    const rawW =
      isNoHit && Object.prototype.hasOwnProperty.call(SEKHEMA_NO_HIT_LETHAL_AFFLICTIONS, name)
        ? SEKHEMA_NO_HIT_LETHAL_AFFLICTIONS[name]
        : SEKHEMA_NAMED_AFFLICTION_PENALTIES[name];
    if (rawW > 0) {
      const p = Math.round(rawW * affMul);
      pen += p;
      breakdown.push(`Affliction (${name}) -${p}`);
    }
  }
  return { pen, matchedNamed };
}

function evaluateGenericAfflictionClause(seg, def, hasScythe, defPenHigh, affMul, honMul, honPenBase, breakdown) {
  let pen = 0;
  const isMonsterDef = MONSTER_DEFENSE_AFF_RX.test(seg);
  if (!isMonsterDef && (seg.includes('no armour') || seg.includes('less armour') || /\barmour\b/.test(seg))) {
    const p = Math.round((def.armour > 1500 ? defPenHigh : 15) * affMul);
    pen += p;
    breakdown.push(`Armour affliction -${p}`);
  }
  if (!isMonsterDef && (seg.includes('no evasion') || seg.includes('less evasion') || /\bevasion\b/.test(seg))) {
    const p = Math.round((def.evasion > 1500 ? defPenHigh : 15) * affMul);
    pen += p;
    breakdown.push(`Evasion affliction -${p}`);
  }
  if (
    !isMonsterDef &&
    (seg.includes('no energy shield') || seg.includes('less energy shield') || /energy\s*shield/.test(seg))
  ) {
    const esHigh = Math.round(defPenHigh * 1.3);
    const p = Math.round((def.es > 400 ? esHigh : 10) * affMul);
    pen += p;
    breakdown.push(`ES affliction -${p}`);
  }
  if (seg.includes('random') || seg.includes('obscured') || seg.includes('smoke')) {
    const p = Math.round(45 * affMul);
    pen += p;
    breakdown.push(`Obscured/Random -${p}`);
  }
  if (seg.includes('less damage') || seg.includes('more monster life')) {
    const p = Math.round(30 * affMul);
    pen += p;
    breakdown.push(`DPS/Monster Life -${p}`);
  }
  if (seg.includes('honour') || seg.includes('more damage taken') || seg.includes('monsters deal')) {
    const p = Math.round((hasScythe ? 5 : honPenBase) * honMul);
    pen += p;
    breakdown.push(`Honour/Damage Taken -${p}`);
  }
  return pen;
}

function evaluateAfflictionPenalty(aff, def, hasScythe, profile, context, breakdown) {
  if (!aff) return 0;
  const scalePct = Number.isFinite(Number(context.afflictionScalePct))
    ? Math.max(0, Number(context.afflictionScalePct)) / 100
    : 1.0;
  const affMul = (profile.afflictionMul || 1.0) * scalePct;
  const honMul = (profile.honourMul || 1.0) * scalePct;
  const defPenHigh = Number.isFinite(Number(context.defenseAfflictionPenalty))
    ? Number(context.defenseAfflictionPenalty)
    : 65;
  const honPenBase = Number.isFinite(Number(context.honourAfflictionPenalty))
    ? Number(context.honourAfflictionPenalty)
    : 40;

  const segments = String(aff)
    .split(/[\r\n;|]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  let totalPen = 0;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const namedRes = evaluateNamedAfflictionPenalty(seg, def, hasScythe, profile, defPenHigh, affMul, breakdown);
    totalPen += namedRes.pen;
    if (namedRes.pen > 0) continue;
    totalPen += evaluateGenericAfflictionClause(seg, def, hasScythe, defPenHigh, affMul, honMul, honPenBase, breakdown);
  }
  return totalPen;
}

function resolveRoomChallengeKey(normChallenge) {
  if (!normChallenge) return '';
  for (let i = 0; i < ROOM_BASE_WEIGHT_ENTRIES.length; i++) {
    const [k] = ROOM_BASE_WEIGHT_ENTRIES[i];
    if (normChallenge.includes(k)) return k;
  }
  if (normChallenge.includes('gauntlet')) return 'gauntlet';
  if (normChallenge.includes('chalice')) return 'chalice';
  if (normChallenge.includes('hourglass')) return 'hourglass';
  if (normChallenge.includes('escape')) return 'escape';
  if (normChallenge.includes('ritual')) return 'ritual';
  return '';
}

export function scoreRoomDetailed(room, context = {}) {
  if (!room) {
    return {
      total: -999,
      base: -999,
      matchedKey: 'none',
      survival: 0,
      profileBonus: 0,
      affliction: 0,
      smoke: 0,
      custom: 0,
      breakdown: ['Invalid room'],
    };
  }
  const rawReward = String(room.rewardType || room.roomType || room.name || 'unknown').toLowerCase();
  const normReward = rawReward.replace(/[\s_-]+/g, '');
  const rawChallenge = String(room.roomType || room.challengeType || room.name || '').toLowerCase();
  const normChallenge = rawChallenge.replace(/[\s_-]+/g, '');
  const normKind = `${normReward} ${normChallenge}`.trim();
  const aff = String(room.affliction || '').toLowerCase();
  const honourPct = context.honour && typeof context.honour.pct === 'number' ? context.honour.pct : 100;
  const hasScythe = Boolean(context.honour && context.honour.hasGhastlyScythe);
  const def = context.defense || { armour: 0, evasion: 0, es: 0, life: 0 };
  const profile = resolveScoringProfile(context.scoringProfile);

  let base = 10;
  let matchedKey = 'default';
  for (let i = 0; i < ROOM_BASE_WEIGHT_ENTRIES.length; i++) {
    const [k, val] = ROOM_BASE_WEIGHT_ENTRIES[i];
    if (normReward.includes(k)) {
      base = val;
      matchedKey = k;
      break;
    }
  }
  const challengeKey = resolveRoomChallengeKey(normChallenge);

  const breakdown = [`Base (${matchedKey}): ${base >= 0 ? '+' : ''}${base}`];

  let profileBonus = 0;
  if (profile.bonuses && Object.prototype.hasOwnProperty.call(profile.bonuses, matchedKey)) {
    const pb = Number(profile.bonuses[matchedKey]) || 0;
    profileBonus += pb;
    if (pb !== 0) {
      breakdown.push(`${profile.label} reward (${matchedKey}): ${pb > 0 ? '+' : ''}${pb}`);
    }
  }
  if (
    challengeKey &&
    challengeKey !== matchedKey &&
    profile.bonuses &&
    Object.prototype.hasOwnProperty.call(profile.bonuses, challengeKey)
  ) {
    const cb = Number(profile.bonuses[challengeKey]) || 0;
    profileBonus += cb;
    if (cb !== 0) {
      breakdown.push(`${profile.label} challenge (${challengeKey}): ${cb > 0 ? '+' : ''}${cb}`);
    }
  }

  let survival = 0;
  const isNegRoom = matchedKey === 'affliction' || matchedKey === 'trap';
  const isHonourShrineRoom =
    !isNegRoom &&
    !normKind.includes('fountain') &&
    (normKind.includes('honour') ||
      (normKind.includes('shrine') && !normKind.includes('boon') && !normKind.includes('benevolent')));
  const hasKnownHonour = context.honour && typeof context.honour.pct === 'number' && context.honour.pct >= 0;
  if (isHonourShrineRoom && hasKnownHonour && !hasScythe) {
    if (honourPct < 60) {
      survival += 35;
      breakdown.push('Low Honour recovery +35');
    } else if (honourPct >= 80) {
      survival -= 25;
      breakdown.push('High Honour (>=80%) shrine suppressed -25');
    }
  }
  if (normKind.includes('merchant') && Number.isFinite(context.sacredWater) && context.sacredWater >= 0) {
    if (context.sacredWater >= 250) {
      survival += 25;
      breakdown.push('Sacred Water Merchant +25');
    } else {
      survival -= 30;
      breakdown.push('Low Sacred Water (<250) Merchant -30');
    }
  }

  let smoke = 0;
  if (room.isUnknownSmoke && context.avoidUnknownSmoke) {
    smoke = -(Number.isFinite(Number(context.smokePenalty)) ? Number(context.smokePenalty) : 25);
    breakdown.push(`Unknown Smoke ${smoke}`);
  }

  const affliction = -evaluateAfflictionPenalty(aff, def, hasScythe, profile, context, breakdown);
  const custom = typeof room.customBonus === 'number' ? room.customBonus : 0;
  if (custom !== 0) breakdown.push(`Custom ${custom > 0 ? '+' : ''}${custom}`);

  const total = Math.round(base + profileBonus + survival + smoke + affliction + custom);
  return { total, base, matchedKey, survival, profileBonus, affliction, smoke, custom, breakdown };
}

export function scoreRoom(room, context = {}) {
  return scoreRoomDetailed(room, context).total;
}

export function findBestSekhemaPath(layers, options = {}) {
  if (!Array.isArray(layers) || layers.length === 0) return null;

  const startLayer = Math.max(0, Math.min(layers.length - 1, options.currentLayer ?? 0));
  const memo = new Map();

  function solve(li, ri) {
    const key = `${li}:${ri}`;
    if (memo.has(key)) return memo.get(key);

    const layer = layers[li];
    const room = layer && layer[ri];
    if (!room) {
      const empty = { weight: -1e9, conn: -1e9, path: [] };
      memo.set(key, empty);
      return empty;
    }

    const w = scoreRoom(room, options);
    const conns = Array.isArray(room.connections) ? room.connections : [];
    const ownConn = conns.length;

    if (li === layers.length - 1 || conns.length === 0) {
      const leaf = { weight: w, conn: ownConn, path: [{ layer: li, roomIdx: ri, room, weight: w }] };
      memo.set(key, leaf);
      return leaf;
    }

    let bestSub = null;
    const nextLayer = layers[li + 1];
    for (const nextIdx of conns) {
      if (!nextLayer || !nextLayer[nextIdx]) continue;
      const sub = solve(li + 1, nextIdx);
      if (sub.path.length === 0) continue;
      if (!bestSub || sub.weight > bestSub.weight || (sub.weight === bestSub.weight && sub.conn > bestSub.conn)) {
        bestSub = sub;
      }
    }

    const combined = {
      weight: w + (bestSub ? bestSub.weight : 0),
      conn: ownConn + (bestSub ? bestSub.conn : 0),
      path: [{ layer: li, roomIdx: ri, room, weight: w }, ...(bestSub ? bestSub.path : [])],
    };
    memo.set(key, combined);
    return combined;
  }

  let bestRoot = null;
  if (
    typeof options.currentRoom === 'number' &&
    options.currentRoom >= 0 &&
    layers[startLayer]?.[options.currentRoom]
  ) {
    const curRoom = layers[startLayer][options.currentRoom];
    const conns = Array.isArray(curRoom.connections) && curRoom.connections.length ? curRoom.connections : [];
    const nextLayer = layers[startLayer + 1];
    if (nextLayer && conns.length) {
      for (const nextIdx of conns) {
        if (!nextLayer[nextIdx]) continue;
        const sub = solve(startLayer + 1, nextIdx);
        if (sub.path.length === 0) continue;
        if (!bestRoot || sub.weight > bestRoot.weight || (sub.weight === bestRoot.weight && sub.conn > bestRoot.conn)) {
          bestRoot = sub;
        }
      }
    }
    if (!bestRoot) {
      bestRoot = solve(startLayer, options.currentRoom);
    }
  } else {
    const firstLayer = layers[startLayer] || [];
    for (let ri = 0; ri < firstLayer.length; ri++) {
      const sub = solve(startLayer, ri);
      if (!bestRoot || sub.weight > bestRoot.weight || (sub.weight === bestRoot.weight && sub.conn > bestRoot.conn)) {
        bestRoot = sub;
      }
    }
  }

  if (!bestRoot || bestRoot.path.length === 0) return null;
  return {
    nodes: bestRoot.path,
    totalWeight: bestRoot.weight,
    totalConnectivity: bestRoot.conn,
  };
}

function distGrid(a, b) {
  return Math.hypot((a.gridX || 0) - (b.gridX || 0), (a.gridY || 0) - (b.gridY || 0));
}

function twoOptRoute(startPos, points) {
  if (points.length <= 1) return points.slice();
  if (points.length === 2) {
    return distGrid(startPos, points[0]) <= distGrid(startPos, points[1])
      ? [points[0], points[1]]
      : [points[1], points[0]];
  }
  const remaining = points.slice();
  const route = [];
  let cur = startPos;

  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestD = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const d = distGrid(cur, remaining[i]);
      if (d < bestD) {
        bestD = d;
        bestIdx = i;
      }
    }
    cur = remaining.splice(bestIdx, 1)[0];
    route.push(cur);
  }

  let improved = true;
  let guard = 0;
  const n = route.length;
  while (improved && guard++ < 64) {
    improved = false;
    for (let i = 0; i < n - 1; i++) {
      const prev = i === 0 ? startPos : route[i - 1];
      for (let j = i + 1; j < n; j++) {
        const oldLeft = distGrid(prev, route[i]);
        const newLeft = distGrid(prev, route[j]);
        let delta = newLeft - oldLeft;
        if (j < n - 1) {
          const next = route[j + 1];
          delta += distGrid(route[i], next) - distGrid(route[j], next);
        }
        if (delta < -1e-6) {
          let l = i;
          let r = j;
          while (l < r) {
            const tmp = route[l];
            route[l] = route[r];
            route[r] = tmp;
            l++;
            r--;
          }
          improved = true;
          break;
        }
      }
      if (improved) break;
    }
  }
  return route;
}

export function computeCrystalRoute(playerPos, crystals, opts = {}) {
  if (!playerPos || !Array.isArray(crystals) || crystals.length === 0) return [];
  const valid = crystals.filter((c) => Boolean(c));
  if (valid.length === 0) return [];

  const gapLimit = Number.isFinite(opts.idGap) ? opts.idGap : CRYSTAL_CLUSTER_ID_GAP;
  const sortedById = valid.slice().sort((a, b) => (a.id || 0) - (b.id || 0));
  const clusters = [];
  let curCluster = [sortedById[0]];
  for (let i = 1; i < sortedById.length; i++) {
    const gap = Math.abs((sortedById[i].id || 0) - (sortedById[i - 1].id || 0));
    if (gap > gapLimit) {
      clusters.push(curCluster);
      curCluster = [];
    }
    curCluster.push(sortedById[i]);
  }
  clusters.push(curCluster);

  let bestCluster = clusters[0];
  let bestDist = Infinity;
  for (const cl of clusters) {
    for (const c of cl) {
      const d = distGrid(playerPos, c);
      if (d < bestDist) {
        bestDist = d;
        bestCluster = cl;
      }
    }
  }

  if (Number.isFinite(opts.roomMargin) && opts.roomMargin > 0 && bestCluster.length > 0) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const c of bestCluster) {
      const x = c.gridX || 0;
      const y = c.gridY || 0;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const m = opts.roomMargin;
    const px = playerPos.gridX || 0;
    const py = playerPos.gridY || 0;
    if (px < minX - m || px > maxX + m || py < minY - m || py > maxY + m) {
      return [];
    }
  }

  const activeInRoom = bestCluster.filter((c) => !(c.deactivated === true || c.stateMachineVal === 1 || c.state === 1));
  if (activeInRoom.length === 0) return [];

  return twoOptRoute(playerPos, activeInRoom);
}

function isChestAlreadyOpened(ch) {
  if (!ch) return true;
  if (ch.chestIsOpened === true || ch.isOpened === true || ch.opened === true) return true;
  if (ch.isTargetable === false) return true;
  return false;
}

export function selectVaultChestsByBudget(chests, keyCounts = {}) {
  const rawB = Number(keyCounts.bronzeKeys ?? keyCounts.bronze);
  const rawS = Number(keyCounts.silverKeys ?? keyCounts.silver);
  const rawG = Number(keyCounts.goldKeys ?? keyCounts.gold);
  const keysReadable = keyCounts.keysReadable !== false && !(rawB < 0 && rawS < 0 && rawG < 0);

  const budget = {
    bronze: Math.max(0, Number.isFinite(rawB) ? rawB : 0),
    silver: Math.max(0, Number.isFinite(rawS) ? rawS : 0),
    gold: Math.max(0, Number.isFinite(rawG) ? rawG : 0),
  };

  const buckets = { bronze: [], silver: [], gold: [] };
  const selected = [];
  const skipped = [];
  for (const ch of chests || []) {
    if (isChestAlreadyOpened(ch)) continue;
    const parsed = parseVaultChest(ch);
    const nameLow =
      `${String(ch.baseEntityPath || '')} ${String(ch.path || '')} ${String(ch.name || '')}`.toLowerCase();
    const tier = (
      (parsed && parsed.tier) ||
      (nameLow.includes('gold') ? 'gold' : nameLow.includes('silver') ? 'silver' : 'bronze')
    ).toLowerCase();
    const category = (parsed && parsed.content) || ch.name || 'Generic';
    let prio;
    if (parsed) {
      const rawPrio = vaultChestPriority(ch);
      prio = rawPrio >= 100 ? rawPrio : 0;
    } else if (/grandspectrum|grand spectrum/i.test(`${category} ${nameLow}`)) {
      prio = 1000;
    } else if (/radius\s*jewels?/i.test(nameLow)) {
      prio = 800;
    } else if (/large\s*relic/i.test(nameLow)) {
      prio = 700;
    } else if (/jewels?/i.test(nameLow)) {
      prio = 600;
    } else if (/currency/i.test(nameLow)) {
      prio = 500;
    } else if (/medium\s*relic/i.test(nameLow)) {
      prio = 400;
    } else if (/small\s*relic/i.test(nameLow)) {
      prio = 300;
    } else if (/maps?/i.test(nameLow)) {
      prio = 200;
    } else if (/generic/i.test(nameLow)) {
      prio = 100;
    } else {
      prio = 0;
    }
    const entry = {
      entity: ch,
      id: ch.id || 0,
      name: ch.name || category,
      tier,
      category,
      priority: prio,
      gridX: ch.gridX || 0,
      gridY: ch.gridY || 0,
      distance: Number(ch.distToPlayer ?? ch.distance) || 0,
    };
    if (prio <= 0) {
      skipped.push(entry);
    } else if (buckets[tier]) {
      buckets[tier].push(entry);
    } else {
      buckets.bronze.push(entry);
    }
  }

  for (const tier of ['gold', 'silver', 'bronze']) {
    buckets[tier].sort((a, b) => b.priority - a.priority || a.distance - b.distance);
    const cap = budget[tier];
    for (let i = 0; i < buckets[tier].length; i++) {
      if (i < cap) selected.push(buckets[tier][i]);
      else skipped.push(buckets[tier][i]);
    }
  }

  selected.sort((a, b) => b.priority - a.priority);
  return { selected, skipped, budget, keysReadable };
}

function readDagString(p, ptr) {
  if (!isUserPtr(ptr)) return '';
  const stdStr = readStdWString(p, ptr + 0x10);
  if (stdStr) return stdStr;
  if (typeof p.readWideStringPtr === 'function') {
    try {
      const s = p.readWideStringPtr(ptr + 0x10);
      if (s) return s;
    } catch (_) {}
  }
  if (typeof p.readWideString === 'function') {
    try {
      const s = p.readWideString(ptr + 0x10);
      if (s) return s;
    } catch (_) {}
  }
  return '';
}

function isDagElementVisible(p, el) {
  if (!p || !isUserPtr(el)) return false;
  const flags = ru32(p, el + OFFSETS.UI.Flags);
  if (flags === null) return false;
  return (flags & UI_VISIBLE_MASK) !== 0;
}

function readDagRoomConnections(p, roomPtr) {
  const cFirst = r64(p, roomPtr);
  const cLast = r64(p, roomPtr + 8);
  const connections = [];
  if (!isUserPtr(cFirst) || !isUserPtr(cLast) || cLast <= cFirst) return connections;
  const span = cLast - cFirst;
  if (span > 32) return connections;
  const cCount = Math.min(16, span);
  for (let ci = 0; ci < cCount; ci++) {
    const targetIdx = ru8(p, cFirst + ci);
    if (targetIdx !== null && targetIdx < 24) connections.push(targetIdx);
  }
  return connections;
}

function readDagRoom(p, roomPtr, li, ri) {
  const connections = readDagRoomConnections(p, roomPtr);
  const rawType = readDagString(p, r64(p, roomPtr + 0x18));
  const rawAff = readDagString(p, r64(p, roomPtr + 0x28));
  const cacheKey = `${_knownRoomsFloorKey || 'f0'}:${li}:${ri}`;
  const isSmoke = /unknown|obscur/i.test(rawType);

  let rewardType = rawType || 'Room';
  let affliction = rawAff || '';
  let fromAntiSmoke = false;
  if (!isSmoke && rawType) {
    if (knownRoomsCache.size >= MAX_KNOWN_ROOMS_CACHE && !knownRoomsCache.has(cacheKey)) {
      const oldest = knownRoomsCache.keys().next().value;
      if (oldest !== undefined) knownRoomsCache.delete(oldest);
    }
    knownRoomsCache.set(cacheKey, { rewardType, affliction });
  } else if (isSmoke && knownRoomsCache.has(cacheKey)) {
    const cached = knownRoomsCache.get(cacheKey);
    rewardType = cached.rewardType;
    affliction = affliction || cached.affliction;
    fromAntiSmoke = true;
  }

  return {
    layer: li,
    roomIdx: ri,
    rewardType,
    affliction,
    connections,
    isUnknownSmoke: isSmoke && !fromAntiSmoke,
    fromAntiSmoke,
  };
}

function readDagChoices(p, floorObj) {
  const choices = [];
  const chFirst = r64(p, floorObj + 0x38);
  const chLast = r64(p, floorObj + 0x40);
  if (isUserPtr(chFirst) && isUserPtr(chLast) && chLast >= chFirst && chLast - chFirst <= 64) {
    const cnt = Math.min(8, Math.floor((chLast - chFirst) / 4));
    for (let i = 0; i < cnt; i++) {
      const idx = ri32(p, chFirst + i * 4);
      if (idx !== null && idx >= 0 && idx < 24) choices.push(idx);
    }
    return { choices, counter: choices.length };
  }
  if (chFirst >= 0x10000000 && chLast >= 0x10000000 && isUserPtr(chFirst) && isUserPtr(chLast) && chFirst % 4 === 0) {
    return { choices, counter: 0 };
  }
  const rawCounter = ru32(p, floorObj + 0x40);
  const counter = rawCounter !== null ? rawCounter & 7 : 0;
  for (let i = 0; i < counter; i++) {
    const idx = ru8(p, floorObj + 0x38 + i);
    if (idx !== null && idx < 24) choices.push(idx);
  }
  return { choices, counter };
}

export function readFloorMapDag(p = getPoe2Api()) {
  const empty = { layers: [], currentLayer: -1, currentRoom: -1, choices: [], counter: 0 };
  if (POE2Cache.inLoadingTransition || !p || !isInGameMemorySafe(p) || typeof p.readMemory !== 'function') return empty;

  try {
    const gameUi = getGameUi(p);
    if (!isUserPtr(gameUi)) return empty;

    const first = r64(p, gameUi + OFFSETS.UI.ChildrenFirst);
    const last = r64(p, gameUi + OFFSETS.UI.ChildrenLast);
    if (!isUserPtr(first) || !isUserPtr(last) || last <= first || (last - first) % 8 !== 0) return empty;
    const childCount = (last - first) / 8;
    if (childCount > 512 || OFFSETS.SEKHEMA.MapPanelIdx >= childCount) return empty;

    const mapHost = r64(p, first + OFFSETS.SEKHEMA.MapPanelIdx * 8);
    if (!isUserPtr(mapHost)) return empty;
    const hFirst = r64(p, mapHost + OFFSETS.UI.ChildrenFirst);
    const hLast = r64(p, mapHost + OFFSETS.UI.ChildrenLast);
    if (
      !isUserPtr(hFirst) ||
      !isUserPtr(hLast) ||
      hLast <= hFirst ||
      (hLast - hFirst) % 8 !== 0 ||
      hLast - hFirst > 4096
    ) {
      return empty;
    }
    const mapPanel = r64(p, hFirst);
    if (!isUserPtr(mapPanel) || !isDagElementVisible(p, mapPanel)) return empty;

    const floorObj = r64(p, mapPanel + OFFSETS.SEKHEMA.FloorObjOff);
    if (!isUserPtr(floorObj)) return empty;

    const flag = ru8(p, floorObj + 0x25a);
    if (flag === null) return empty;
    const vecBase = floorObj + (flag ? 0x1f8 : 0x1b0);
    const lFirst = r64(p, vecBase);
    const lLast = r64(p, vecBase + 8);
    if (
      !isUserPtr(lFirst) ||
      !isUserPtr(lLast) ||
      lLast <= lFirst ||
      (lLast - lFirst) % 0x20 !== 0 ||
      lLast - lFirst > 64 * 0x20
    ) {
      return empty;
    }
    const layerCount = Math.min(32, Math.floor((lLast - lFirst) / 0x20));

    const layers = [];
    for (let li = 0; li < layerCount; li++) {
      const layerPtr = lFirst + li * 0x20;
      const rFirst = r64(p, layerPtr);
      const rLast = r64(p, layerPtr + 8);
      const roomArr = [];
      if (
        isUserPtr(rFirst) &&
        isUserPtr(rLast) &&
        rLast > rFirst &&
        (rLast - rFirst) % 0x38 === 0 &&
        rLast - rFirst <= 64 * 0x38
      ) {
        const roomCount = Math.min(24, Math.floor((rLast - rFirst) / 0x38));
        for (let ri = 0; ri < roomCount; ri++) {
          roomArr.push(readDagRoom(p, rFirst + ri * 0x38, li, ri));
        }
      }
      layers.push(roomArr);
    }

    const { choices, counter } = readDagChoices(p, floorObj);
    const currentLayer =
      layers.length > 0 ? (choices.length > 0 ? Math.min(layers.length - 1, choices.length - 1) : 0) : -1;
    const currentRoom = choices.length > 0 ? choices[choices.length - 1] : -1;

    return { layers, currentLayer, currentRoom, choices, counter };
  } catch (_) {
    return empty;
  }
}

export function readPlotRecords(p = getPoe2Api()) {
  const plots = [];
  if (POE2Cache.inLoadingTransition || !p || !isInGameMemorySafe(p) || typeof p.readMemory !== 'function') return plots;
  try {
    let areaInst = typeof p.getAreaInstance === 'function' ? p.getAreaInstance() : 0;
    if (!isUserPtr(areaInst)) {
      const igs = typeof p.getInGameState === 'function' ? p.getInGameState() : 0;
      if (!isUserPtr(igs)) return plots;
      areaInst = r64(p, igs + OFFSETS.IGS.AreaInstance);
    }
    if (!isUserPtr(areaInst)) return plots;

    const pFirst = r64(p, areaInst + OFFSETS.AREA.PlotRecordVec);
    const pLast = r64(p, areaInst + OFFSETS.AREA.PlotRecordVec + 8);
    const pStride = OFFSETS.AREA.PlotRecordStride;
    if (
      isUserPtr(pFirst) &&
      isUserPtr(pLast) &&
      pLast > pFirst &&
      (pLast - pFirst) % pStride === 0 &&
      pLast - pFirst <= 1024 * pStride
    ) {
      const count = Math.min(256, Math.floor((pLast - pFirst) / pStride));
      for (let i = 0; i < count; i++) {
        const base = pFirst + i * OFFSETS.AREA.PlotRecordStride;
        const tx = ri32(p, base + 0x40);
        const ty = ri32(p, base + 0x44);
        const tw = ri32(p, base + 0x48);
        const th = ri32(p, base + 0x4c);
        if (tx === null || ty === null || tw === null || th === null) continue;
        if (tw <= 0 || th <= 0 || tw > 512 || th > 512) continue;
        plots.push({
          gx: tx * TILE_TO_GRID,
          gy: ty * TILE_TO_GRID,
          gw: tw * TILE_TO_GRID,
          gh: th * TILE_TO_GRID,
        });
      }
    }
  } catch (_) {}
  return plots;
}

const SHRINE_ENTITY_RX = /shrine|altar|offering|fountain/i;

export function sekhemaFloorFromAreaId(areaInfoOrId) {
  const id = typeof areaInfoOrId === 'string' ? areaInfoOrId : String(areaInfoOrId?.areaId || areaInfoOrId?.id || '');
  const m = /^Sanctum_([1-4])(?:_|$)/i.exec(id.trim());
  return m ? Number(m[1]) : 0;
}

function extractSanctumFloorKey(areaInfo) {
  const id = String(areaInfo?.areaId || areaInfo?.id || '').trim();
  const m = id.match(/^(Sanctum_\d+)/i);
  return m ? m[1].toLowerCase() : '';
}

function clearRoomEntityState() {
  _state.traps = [];
  _state.portals = [];
  _state.crystals = [];
  _state.crystalRoute = [];
  _state.chests = [];
  _state.chestPlan = { selected: [], skipped: [] };
  _state.unsafeShrines = [];
  _state.levers = [];
  _vaultPlanVersion++;
}

function ensureAreaHook() {
  if (_areaUnsub) return;
  if (typeof POE2Cache.onAreaChange === 'function') {
    const unsub = POE2Cache.onAreaChange((nextArea) => {
      const targetArea =
        nextArea?.areaInfo ||
        nextArea ||
        (typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null);
      const stillInTrial = Boolean(targetArea && isInSekhemaTrial(targetArea));
      const nextFloorKey = stillInTrial ? extractSanctumFloorKey(targetArea) : '';
      if (!stillInTrial || (nextFloorKey && _knownRoomsFloorKey && nextFloorKey !== _knownRoomsFloorKey)) {
        knownRoomsCache.clear();
        _knownRoomsFloorKey = nextFloorKey;
      } else if (nextFloorKey && !_knownRoomsFloorKey) {
        _knownRoomsFloorKey = nextFloorKey;
      }
      _state.dag = { layers: [], currentLayer: -1, currentRoom: -1, choices: [], counter: 0 };
      _state.bestPath = null;
      _state.plots = [];
      if (!stillInTrial) {
        const fresh = createEmptyState();
        _state.resources = fresh.resources;
        _state.honour = fresh.honour;
      }
      clearRoomEntityState();
      _dagCanvasCache = null;
      _lastScanAt = 0;
    });
    _areaUnsub = typeof unsub === 'function' ? unsub : () => {};
  }
}

function readCrystalStateMachineInfo(api, entity) {
  const explicitVal = Number.isFinite(entity?.stateMachineVal) ? entity.stateMachineVal : null;
  const explicitTerm = Number(entity?.stateMachineTerminalByte) > 0;
  if (!api || !isUserPtr(entity?.address)) {
    return { smVal: explicitVal, termActive: explicitTerm };
  }
  const smPtr = resolveComponent(api, entity.address, 'StateMachine');
  if (!isUserPtr(smPtr)) {
    return { smVal: explicitVal, termActive: explicitTerm };
  }
  let smVal = explicitVal;
  const sm = readStateMachineStates(api, smPtr, { max: 32 });
  if (smVal === null && !sm) {
    const readSm = readStateMachineLegacyCurrent(api, smPtr, 63);
    if (readSm !== null) smVal = readSm;
  }
  let termActive = explicitTerm;
  if (!termActive && sm && sm.named) {
    if (sm.named.deactivated !== undefined) termActive = sm.named.deactivated !== 0;
    else if (sm.named.targetable !== undefined) termActive = sm.named.targetable === 0;
  }
  if (!termActive) {
    const qwordAt10 = r64(api, smPtr + 0x10);
    if (!isUserPtr(qwordAt10)) {
      const termByte = ru8(api, smPtr + 0x10);
      if (termByte === 1) termActive = true;
    }
  }
  return { smVal, termActive };
}

export function readCrystalStateMachineVal(api, entity) {
  return readCrystalStateMachineInfo(api, entity).smVal;
}

function isCrystalDeactivated(api, e, smVal, termActive = null, isZarokhHourglass = false) {
  if ((!isZarokhHourglass && e.isTargetable === false) || e.isDead === true || smVal === 1) return true;
  if (termActive === true || Number(e.stateMachineTerminalByte) > 0) return true;
  if (e.states && typeof e.states === 'object') {
    if (Number(e.states.deactivated) > 0) return true;
    if (
      !isZarokhHourglass &&
      Object.prototype.hasOwnProperty.call(e.states, 'targetable') &&
      Number(e.states.targetable) === 0
    ) {
      return true;
    }
  }
  return false;
}

const TRIAL_TILE_SCAN_MS = 250;
const _trialTileScan = { at: 0, area: -1, list: [] };
const _trialSeenIds = new Set();
const _trialSeenTileKeys = new Set();

function getTrialTileEntities() {
  const now = Date.now();
  const area = typeof POE2Cache.getAreaChangeCount === 'function' ? POE2Cache.getAreaChangeCount() : 0;
  if (_trialTileScan.area === area && now >= _trialTileScan.at && now - _trialTileScan.at < TRIAL_TILE_SCAN_MS) {
    return _trialTileScan.list;
  }
  const list = POE2Cache.getEntities({ maxDistance: 200, lightweight: true, includeTileEntities: true }) || [];
  _trialTileScan.at = now;
  _trialTileScan.area = area;
  _trialTileScan.list = list;
  return list;
}

function scanTrialWorld(player) {
  const api = getPoe2Api();
  const liveEntities = POE2Cache.getEntities({ maxDistance: 200, lightweight: true, includeTileEntities: false }) || [];
  const tileEntities = getTrialTileEntities();
  const seenIds = _trialSeenIds;
  const seenTileKeys = _trialSeenTileKeys;
  seenIds.clear();
  seenTileKeys.clear();
  const entities = [];
  for (let pass = 0; pass < 2; pass++) {
    const src = pass === 0 ? liveEntities : tileEntities;
    for (let i = 0; i < src.length; i++) {
      const e = src[i];
      if (!e || e.isLocalPlayer) continue;
      if (e.id !== undefined && e.id !== 0) {
        if (!isValidServerEntityId(e.id) || seenIds.has(e.id)) continue;
        seenIds.add(e.id);
      } else if (e.id === 0) {
        const tileKey = isUserPtr(e.address)
          ? `ptr:${e.address}`
          : `pos:${Math.round(Number(e.gridX) || 0)},${Math.round(Number(e.gridY) || 0)}:${e.baseEntityPath || e.path || e.name || ''}`;
        if (seenTileKeys.has(tileKey)) continue;
        seenTileKeys.add(tileKey);
      }
      entities.push(e);
    }
  }
  const crystals = [];
  const chests = [];
  const unsafeShrines = [];
  const levers = [];
  const traps = [];
  const portals = [];

  for (const e of entities) {
    const p = (e.baseEntityPath || e.path || e.name || '').toLowerCase();

    const isZarokhHourglass =
      /timetrial.*hourglass|zarokh.*hourglass|temporal.*hourglass|apparition.*hourglass|hourglass.*(?:orb|collect|trial)/i.test(
        p
      );
    if (isSekhemaCrystalOrHourglass(e)) {
      if (!Number.isFinite(e.gridX) || !Number.isFinite(e.gridY)) continue;
      const smInfo = readCrystalStateMachineInfo(api, e);
      crystals.push({
        id: e.id || 0,
        name: e.name || (isZarokhHourglass ? 'Temporal Hourglass' : 'Death Crystal'),
        isZarokhHourglass,
        gridX: e.gridX,
        gridY: e.gridY,
        worldX: Number.isFinite(e.worldX) ? e.worldX : 0,
        worldY: Number.isFinite(e.worldY) ? e.worldY : 0,
        worldZ: Number.isFinite(e.worldZ) ? e.worldZ : (player.worldZ ?? 0),
        stateMachineVal: smInfo.smVal,
        deactivated: isCrystalDeactivated(api, e, smInfo.smVal, smInfo.termActive, isZarokhHourglass),
      });
      continue;
    }
    if (isSekhemaPortalHazard(e)) {
      portals.push(e);
      continue;
    }
    if (isSekhemaTrapHazard(e)) {
      traps.push(e);
      continue;
    }
    if (isSekhemaLever(e)) {
      if (e.isTargetable !== false) levers.push(e);
      continue;
    }
    if (isSekhemaVaultChest(e)) {
      if (!isChestAlreadyOpened(e)) chests.push(e);
      continue;
    }
    if (
      e.isTargetable !== false &&
      (SHRINE_ENTITY_RX.test(p) || e.entityType === 'Shrine') &&
      isSekhemaShrineUnsafe(e, _state.honour)
    ) {
      unsafeShrines.push(e);
    }
  }

  _state.crystals = crystals;
  _state.crystalRoute = computeCrystalRoute({ gridX: player.gridX || 0, gridY: player.gridY || 0 }, crystals, {
    roomMargin: CRYSTAL_ROOM_MARGIN,
  });
  _state.chests = chests;
  _state.chestPlan = selectVaultChestsByBudget(chests, _state.resources);
  _vaultPlanVersion++;
  _state.unsafeShrines = unsafeShrines;
  _state.levers = levers;
  _state.traps = traps;
  _state.portals = portals;
}

function syncWeakAuraCapsules() {
  if (!currentSettings.syncWeakAuraCapsule || !_state.inTrial) {
    clearExternalCapsule('sekhema_honour');
    clearExternalCapsule('sekhema_keys');
    return;
  }
  const h = _state.honour;
  const r = _state.resources;
  const honourKnown = Boolean(h.hasGhastlyScythe || h.pct >= 0 || h.max > 0);
  if (honourKnown) {
    const safePct = Number.isFinite(h.pct) && h.pct >= 0 ? Math.max(0, Math.min(100, h.pct)) : -1;
    setExternalCapsule('sekhema_honour', {
      label: h.hasGhastlyScythe ? 'SCYTHE' : 'HONOUR',
      value: h.hasGhastlyScythe ? '1 MAX' : safePct >= 0 ? `${Math.round(safePct)}%` : '?',
      frac: h.hasGhastlyScythe ? 1 : safePct >= 0 ? safePct / 100 : 0,
      tone: h.isLow ? 'crimson' : 'gold',
      warn: Boolean(h.isLow || h.hasGhastlyScythe),
      priority: 90,
      ttlMs: 3000,
    });
  } else {
    clearExternalCapsule('sekhema_honour');
  }
  if (!r.keysReadable || r.goldKeys > 0 || r.silverKeys > 0 || r.bronzeKeys > 0 || r.sacredWater > 0) {
    setExternalCapsule('sekhema_keys', {
      label: 'KEYS',
      value: r.keysReadable ? `${r.goldKeys}G/${r.silverKeys}S/${r.bronzeKeys}B` : 'UNREAD',
      frac: 1,
      tone: !r.keysReadable ? 'amber' : r.goldKeys > 0 ? 'gold' : 'cyan',
      warn: !r.keysReadable,
      priority: 70,
      ttlMs: 3000,
    });
  } else {
    clearExternalCapsule('sekhema_keys');
  }
}

function refreshTrialState(now = Date.now()) {
  if (POE2Cache.inLoadingTransition) return;
  if (now - _lastScanAt < SCAN_INTERVAL_MS) return;
  _lastScanAt = now;

  ensureAreaHook();
  loadPlayerSettings();
  if (!currentSettings.enabled) {
    _state.inTrial = false;
    syncWeakAuraCapsules();
    return;
  }

  const api = getPoe2Api();
  if (api && !isInGameMemorySafe(api)) {
    _state.inTrial = false;
    syncWeakAuraCapsules();
    return;
  }
  const areaInfo =
    (typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null) ||
    (api && typeof api.getAreaInfo === 'function' ? api.getAreaInfo() : null);
  if (areaInfo && (areaInfo.isLoaded === false || areaInfo.isValid === false)) {
    _state.inTrial = false;
    clearRoomEntityState();
    syncWeakAuraCapsules();
    return;
  }

  const inTrial = areaInfo ? isInSekhemaTrial(areaInfo) : POE2Cache.sekhemaActive === true;
  _state.inTrial = inTrial;
  _state.areaName = areaInfo ? String(areaInfo.areaName || areaInfo.areaId || '') : '';
  if (inTrial) {
    const floorNum = sekhemaFloorFromAreaId(areaInfo);
    if (floorNum > 0) _state.floor = floorNum;
  } else {
    _state.floor = 0;
  }
  if (!inTrial) {
    clearRoomEntityState();
    syncWeakAuraCapsules();
    return;
  }

  const player = POE2Cache.getLocalPlayer();
  if (!player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) {
    syncWeakAuraCapsules();
    return;
  }

  _state.honour = getHonourState(api, player);
  const rawRes = readSekhemaResources(api);
  const keysReadable = rawRes.bronzeKeys >= 0 || rawRes.silverKeys >= 0 || rawRes.goldKeys >= 0;
  _state.resources = {
    bronzeKeys: keysReadable ? Math.max(0, rawRes.bronzeKeys) : _state.resources.bronzeKeys,
    silverKeys: keysReadable ? Math.max(0, rawRes.silverKeys) : _state.resources.silverKeys,
    goldKeys: keysReadable ? Math.max(0, rawRes.goldKeys) : _state.resources.goldKeys,
    sacredWater: rawRes.water >= 0 ? rawRes.water : _state.resources.sacredWater,
    keysReadable: keysReadable || _state.resources.keysReadable,
  };
  _state.defense = getPlayerDefenseProfile(player);
  const freshDag = readFloorMapDag(api);
  if (freshDag && Array.isArray(freshDag.layers) && freshDag.layers.length > 0) {
    _state.dag = freshDag;
    recomputeBestPathNow();
  }
  _state.plots = currentSettings.drawPlotOverlay ? readPlotRecords(api) : [];

  scanTrialWorld(player);
  syncWeakAuraCapsules();
}

function drawPlotEdgeIfNear(dl, a, b, col) {
  if (!a || !b) return;
  if (!Number.isFinite(a.x) || !Number.isFinite(a.y) || !Number.isFinite(b.x) || !Number.isFinite(b.y)) return;
  if (a.visible || b.visible) dl.addLine(a, b, col, 1.5);
}

const _shPlotC0 = { x: 0, y: 0, visible: false };
const _shPlotC1 = { x: 0, y: 0, visible: false };
const _shPlotC2 = { x: 0, y: 0, visible: false };
const _shPlotC3 = { x: 0, y: 0, visible: false };
const _shProjScratch = { x: 0, y: 0, visible: false };
const _shTxtPos = { x: 0, y: 0 };
const _shGaugeP0 = { x: 0, y: 0 };
const _shGaugeP1 = { x: 0, y: 0 };

function projectTrialWorld(api, wx, wy, wz, hasMatrix, out = null) {
  if (hasMatrix && typeof POE2Cache.projectWorldToScreen === 'function') {
    return out ? POE2Cache.projectWorldToScreen(wx, wy, wz, out) : POE2Cache.projectWorldToScreen(wx, wy, wz);
  }
  return api.worldToScreen(wx, wy, wz);
}

function drawPlotOverlay(dl, api, player, playerZ, hasMatrix) {
  if (!currentSettings.drawPlotOverlay || _state.plots.length === 0) return;
  const colPlot = colorToU32(PALETTE.cyan[0], PALETTE.cyan[1], PALETTE.cyan[2], 0.55);
  const G2W = 250.0 / 23.0;
  const pgx = Number.isFinite(player?.gridX) ? player.gridX : NaN;
  const pgy = Number.isFinite(player?.gridY) ? player.gridY : NaN;
  const hasPlayerGrid = Number.isFinite(pgx) && Number.isFinite(pgy);
  for (const pl of _state.plots) {
    if (hasPlayerGrid) {
      const cx = pl.gx + pl.gw * 0.5;
      const cy = pl.gy + pl.gh * 0.5;
      const maxR = Math.max(pl.gw, pl.gh) * 0.65 + 160;
      if (Math.abs(cx - pgx) > maxR || Math.abs(cy - pgy) > maxR) continue;
    }
    const c0 = projectTrialWorld(api, pl.gx * G2W, pl.gy * G2W, playerZ, hasMatrix, _shPlotC0);
    const c1 = projectTrialWorld(api, (pl.gx + pl.gw) * G2W, pl.gy * G2W, playerZ, hasMatrix, _shPlotC1);
    const c2 = projectTrialWorld(api, (pl.gx + pl.gw) * G2W, (pl.gy + pl.gh) * G2W, playerZ, hasMatrix, _shPlotC2);
    const c3 = projectTrialWorld(api, pl.gx * G2W, (pl.gy + pl.gh) * G2W, playerZ, hasMatrix, _shPlotC3);
    drawPlotEdgeIfNear(dl, c0, c1, colPlot);
    drawPlotEdgeIfNear(dl, c1, c2, colPlot);
    drawPlotEdgeIfNear(dl, c2, c3, colPlot);
    drawPlotEdgeIfNear(dl, c3, c0, colPlot);
  }
}

function projectEntityToScreen(api, e, playerZ, hasMatrix, out = null) {
  if (!e) return null;
  const hasWorld = Number.isFinite(e.worldX) && Number.isFinite(e.worldY) && (e.worldX !== 0 || e.worldY !== 0);
  const hasGrid = Number.isFinite(e.gridX) && Number.isFinite(e.gridY);
  if (!hasWorld && !hasGrid) return null;
  const wx = hasWorld ? e.worldX : e.gridX * GRID_TO_WORLD;
  const wy = hasWorld ? e.worldY : e.gridY * GRID_TO_WORLD;
  const wz = Number.isFinite(e.worldZ) && e.worldZ !== 0 ? e.worldZ : playerZ;
  const s = projectTrialWorld(api, wx, wy, wz, hasMatrix, out);
  return s && s.visible && Number.isFinite(s.x) && Number.isFinite(s.y) ? s : null;
}

function drawWorldTrapsAndShrines(dl, api, playerZ, hasMatrix) {
  const colCrit = u32(PALETTE.crimson);
  const colWarn = u32(PALETTE.amber);
  const colOk = u32(PALETTE.emerald);

  if (currentSettings.drawTrapCircles) {
    for (const t of _state.traps) {
      const s = projectEntityToScreen(api, t, playerZ, hasMatrix, _shProjScratch);
      if (s) {
        dl.addCircle(s, 18, colCrit, 16, 2.0);
        _shTxtPos.x = s.x - 16;
        _shTxtPos.y = s.y - 28;
        dl.addText('TRAP', _shTxtPos, colCrit);
      }
    }
    for (const pr of _state.portals) {
      const s = projectEntityToScreen(api, pr, playerZ, hasMatrix, _shProjScratch);
      if (s) {
        dl.addCircle(s, 22, colWarn, 16, 2.0);
        _shTxtPos.x = s.x - 24;
        _shTxtPos.y = s.y - 30;
        dl.addText('PORTAL HAZ', _shTxtPos, colWarn);
      }
    }
  }

  if (currentSettings.drawShrineWarnings) {
    for (const sh of _state.unsafeShrines) {
      const s = projectEntityToScreen(api, sh, playerZ, hasMatrix, _shProjScratch);
      if (s) {
        dl.addCircle(s, 22, colCrit, 16, 2.5);
        _shTxtPos.x = s.x - 36;
        _shTxtPos.y = s.y - 34;
        dl.addText('UNSAFE SHRINE', _shTxtPos, colCrit);
      }
    }
    for (const lv of _state.levers) {
      const s = projectEntityToScreen(api, lv, playerZ, hasMatrix, _shProjScratch);
      if (s) {
        dl.addCircle(s, 16, colOk, 14, 2.0);
        _shTxtPos.x = s.x - 16;
        _shTxtPos.y = s.y - 26;
        dl.addText('LEVER', _shTxtPos, colOk);
      }
    }
  }
}

const _shTspPool = [];
const _shTspPts = [];

function drawWorldCrystalsAndVaults(dl, api, player, playerZ, hasMatrix) {
  const colGold = u32(PALETTE.gold);
  const colDim = u32(PALETTE.textMuted);

  if (currentSettings.drawCrystalTsp && _state.crystalRoute.length > 0) {
    _shTspPts.length = 0;
    const allocPt = (idx) => {
      if (!_shTspPool[idx]) _shTspPool[idx] = { x: 0, y: 0 };
      return _shTspPool[idx];
    };
    const startPt = projectEntityToScreen(api, player, playerZ, hasMatrix, allocPt(0));
    if (startPt) _shTspPts.push(startPt);
    for (let i = 0; i < _state.crystalRoute.length; i++) {
      const c = _state.crystalRoute[i];
      const sc = projectEntityToScreen(api, c, playerZ, hasMatrix, allocPt(_shTspPts.length));
      if (!sc) continue;
      _shTspPts.push(sc);
      dl.addCircleFilled(sc, 8, colGold, 12);
      _shTxtPos.x = sc.x + 10;
      _shTxtPos.y = sc.y - 8;
      dl.addText(rawDrawText(`#${i + 1} ${c.isZarokhHourglass ? 'Hourglass' : 'Crystal'}`), _shTxtPos, colGold);
    }
    if (_shTspPts.length >= 2) {
      const dashOff = (typeof ImGui.getTime === 'function' ? ImGui.getTime() : 0) * 32;
      drawDashedPolylineAA(dl, _shTspPts, colGold, 2.5, 10, 6, dashOff, false);
    }
  }

  if (currentSettings.drawVaultOptimizer) {
    for (const ch of _state.chestPlan.selected) {
      const s = projectEntityToScreen(api, ch.entity, playerZ, hasMatrix, _shProjScratch);
      if (s) {
        dl.addCircle(s, 20, colGold, 16, 2.5);
        _shTxtPos.x = s.x - 28;
        _shTxtPos.y = s.y - 32;
        dl.addText(rawDrawText(`PICK [${ch.tier.toUpperCase()}] ${ch.category}`), _shTxtPos, colGold);
      }
    }
    for (const ch of _state.chestPlan.skipped) {
      const s = projectEntityToScreen(api, ch.entity, playerZ, hasMatrix, _shProjScratch);
      if (s) {
        _shTxtPos.x = s.x - 16;
        _shTxtPos.y = s.y - 22;
        dl.addText(rawDrawText(`SKIP ${ch.category}`), _shTxtPos, colDim);
      }
    }
  }
}

const OFFER_SCAN_OPEN_MS = 500;
const OFFER_SCAN_MISS_MS = 1400;
let _offerScanAt = 0;
let _offerScanMissed = false;
let _offerCardsCache = [];
const _shOfferP0 = { x: 0, y: 0 };
const _shOfferP1 = { x: 0, y: 0 };

function readSekhemaUiElementText(api, el) {
  try {
    let txt = readStdWString(api, el + OFFSETS.UI.StdWString) || '';
    if (!txt && typeof api.readWideStringPtr === 'function') {
      txt = api.readWideStringPtr(el + OFFSETS.UI.TextElement) || '';
    }
    return String(txt || '').trim();
  } catch (_) {
    return '';
  }
}

function readSekhemaUiChildren(api, el, maxKids = 32) {
  if (!isUserPtr(el)) return [];
  const first = r64(api, el + OFFSETS.UI.ChildrenFirst);
  const last = r64(api, el + OFFSETS.UI.ChildrenLast);
  if (!isUserPtr(first) || !isUserPtr(last) || last <= first) return [];
  const span = last - first;
  if (span % 8 !== 0 || span > 2048 * 8) return [];
  const count = Math.min(maxKids, Math.floor(span / 8));
  const out = [];
  for (let i = 0; i < count; i++) {
    const c = r64(api, first + i * 8);
    if (isUserPtr(c)) out.push(c);
  }
  return out;
}

function collectSubtreeTextLines(api, rootEl, maxNodes = 48) {
  const lines = [];
  const queue = [rootEl];
  const seen = new Set([rootEl]);
  let head = 0;
  while (head < queue.length && seen.size < maxNodes && lines.length < 16) {
    const el = queue[head++];
    const flags = ru32(api, el + OFFSETS.UI.Flags);
    if (flags !== null && (flags & UI_VISIBLE_MASK) === 0) continue;
    const t = readSekhemaUiElementText(api, el);
    if (t && !lines.includes(t)) lines.push(t);
    const kids = readSekhemaUiChildren(api, el, 16);
    for (let i = 0; i < kids.length; i++) {
      if (!seen.has(kids[i])) {
        seen.add(kids[i]);
        queue.push(kids[i]);
      }
    }
  }
  return lines;
}

export function scanSekhemaOfferCards(api, now = Date.now(), force = false) {
  if (!api || POE2Cache.inLoadingTransition || !isInGameMemorySafe(api)) {
    _offerCardsCache = [];
    return _offerCardsCache;
  }
  const interval = _offerScanMissed ? OFFER_SCAN_MISS_MS : OFFER_SCAN_OPEN_MS;
  if (!force && now >= _offerScanAt && now - _offerScanAt < interval) {
    return _offerCardsCache;
  }
  _offerScanAt = now;

  const root = getGameUi(api);
  if (!isUserPtr(root)) {
    _offerScanMissed = true;
    _offerCardsCache = [];
    return _offerCardsCache;
  }
  const panel = findControlByName(
    api,
    root,
    /SanctumMerchant|SanctumBoon|SanctumPact|AccursedPact|BalbalaShop|SanctumReward/i,
    { visibleOnly: true, maxNodes: 384, maxDepth: 6 }
  );
  if (!isUserPtr(panel)) {
    _offerScanMissed = true;
    _offerCardsCache = [];
    return _offerCardsCache;
  }

  _offerScanMissed = false;
  const panelName = String(readControlName(api, panel) || '');
  const isPactPanel = /pact/i.test(panelName);
  const cards = [];
  const kids = readSekhemaUiChildren(api, panel, 24);
  const candidates = kids.length > 0 ? kids : [panel];
  for (let i = 0; i < candidates.length && cards.length < 12; i++) {
    const cAddr = candidates[i];
    const flags = ru32(api, cAddr + OFFSETS.UI.Flags);
    if (flags !== null && (flags & UI_VISIBLE_MASK) === 0) continue;
    const lines = collectSubtreeTextLines(api, cAddr, 32);
    if (lines.length === 0) continue;
    const joined = lines.join(' | ');
    if (isPactPanel || (/gain|receive|remove/i.test(joined) && /affliction|lose|cost|minor/i.test(joined))) {
      const benefit = lines[0] || joined;
      const cost = lines.slice(1).join('; ') || joined;
      cards.push({ kind: 'pact', cardAddr: cAddr, text: joined, benefit, cost });
    } else if (lines.some((ln) => ln.length >= 4 && !/^\d+$/.test(ln))) {
      cards.push({ kind: 'boon', cardAddr: cAddr, text: joined });
    }
  }
  _offerCardsCache = cards;
  return _offerCardsCache;
}

export function drawSekhemaOfferOverlays(dl, api, cards = _offerCardsCache, context = null) {
  if (!dl || !api || typeof api.getUiElementRectByAddress !== 'function') return 0;
  if (!Array.isArray(cards) || cards.length === 0) return 0;
  const ctx = context || buildScoringContext({ floor: _state.floor || 1 });

  let painted = 0;
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    if (!c || !isUserPtr(c.cardAddr)) continue;
    let rect;
    try {
      rect = api.getUiElementRectByAddress(c.cardAddr);
    } catch (_) {
      rect = null;
    }
    if (!rect || rect.isVisible === false || !(rect.width > 16) || !(rect.height > 16)) continue;

    let label;
    let col;
    if (c.kind === 'pact') {
      const ev = evaluateAccursedPact(c.benefit || c.text, c.cost || '', ctx);
      const sign = ev.netEv >= 0 ? '+' : '';
      label = `${ev.verdict} (${sign}${ev.netEv})`;
      col =
        ev.verdict === 'TAKE PACT'
          ? u32(PALETTE.emerald)
          : ev.verdict === 'SITUATIONAL'
            ? u32(PALETTE.amber)
            : u32(PALETTE.crimson);
    } else {
      const g = gradeSekhemaBoon(c.text, ctx);
      label = `${g.tier}-TIER (${g.score})`;
      col =
        g.tier === 'S+' || g.tier === 'S'
          ? u32(PALETTE.goldBright)
          : g.tier === 'A'
            ? u32(PALETTE.emerald)
            : g.tier === 'B'
              ? u32(PALETTE.cyan)
              : u32(PALETTE.textMuted);
    }

    _shOfferP0.x = rect.x;
    _shOfferP0.y = rect.y;
    _shOfferP1.x = rect.x + rect.width;
    _shOfferP1.y = rect.y + rect.height;
    if (typeof dl.addRect === 'function') {
      dl.addRect(_shOfferP0, _shOfferP1, col, 4, 0, 2.0);
    }
    const bh = 20;
    const by0 = Math.max(4, rect.y - bh - 3);
    _shOfferP0.x = rect.x;
    _shOfferP0.y = by0;
    _shOfferP1.x = rect.x + Math.max(rect.width, label.length * 6.8 + 14);
    _shOfferP1.y = by0 + bh;
    dl.addRectFilled(_shOfferP0, _shOfferP1, colorToU32(0.05, 0.06, 0.09, 0.92), 4);
    if (typeof dl.addRect === 'function') {
      dl.addRect(_shOfferP0, _shOfferP1, col, 4, 0, 1.3);
    }
    _shOfferP0.x = rect.x + 6;
    _shOfferP0.y = by0 + 3;
    dl.addText(rawDrawText(label), _shOfferP0, col);
    painted++;
  }
  return painted;
}

function drawWorldOverlays(player) {
  if (!currentSettings.drawOverlay) return;
  const api = getPoe2Api();
  if (!api || !isInGameMemorySafe(api) || typeof ImGui.getBackgroundDrawList !== 'function') {
    return;
  }
  const hasMatrix = Boolean(
    typeof POE2Cache.getVerifiedProjectionMatrix === 'function' &&
    typeof POE2Cache.projectWorldToScreen === 'function' &&
    POE2Cache.getVerifiedProjectionMatrix()
  );
  if (!hasMatrix && typeof api.worldToScreen !== 'function') return;
  const dl = ImGui.getBackgroundDrawList();
  if (!dl) return;

  const playerZ = Number(player.worldZ) || 0;
  drawPlotOverlay(dl, api, player, playerZ, hasMatrix);
  drawWorldTrapsAndShrines(dl, api, playerZ, hasMatrix);
  drawWorldCrystalsAndVaults(dl, api, player, playerZ, hasMatrix);
  if (currentSettings.drawOfferOverlays) {
    const cards = scanSekhemaOfferCards(api, Date.now(), false);
    if (cards.length > 0) {
      drawSekhemaOfferOverlays(dl, api, cards);
    }
  }

  if (_state.honour.hasGhastlyScythe || _state.honour.pct >= 0 || _state.honour.max > 0) {
    const slot = reserveHudSlot(ImGui, 'top_left', 'sekhema_honour_bar', 228, 26);
    const safePct = Number.isFinite(_state.honour.pct) && _state.honour.pct >= 0 ? _state.honour.pct : -1;
    const frac = _state.honour.hasGhastlyScythe ? 1 : safePct >= 0 ? Math.max(0, Math.min(1, safePct / 100)) : 0;
    const keysTxt = _state.resources.keysReadable
      ? `${_state.resources.goldKeys}G ${_state.resources.silverKeys}S ${_state.resources.bronzeKeys}B`
      : 'Keys Unread';
    const lbl = _state.honour.hasGhastlyScythe
      ? 'Sekhema: SCYTHE (1 MAX)'
      : `Honour ${safePct >= 0 ? `${Math.round(safePct)}%` : '?'} | ${keysTxt}`;
    _shGaugeP0.x = slot.x;
    _shGaugeP0.y = slot.y;
    _shGaugeP1.x = slot.x + 228;
    _shGaugeP1.y = slot.y + 22;
    hudGaugeBar(dl, _shGaugeP0, _shGaugeP1, frac, lbl, _state.honour.isLow ? 'err' : 'gold');
  }
}

function onTick() {
  loadPlayerSettings();
  if (!currentSettings.enabled || POE2Cache.inLoadingTransition) return;
  const api = getPoe2Api();
  if (api && !isInGameMemorySafe(api)) return;
  refreshTrialState(Date.now());
}

function onDraw() {
  loadPlayerSettings();
  if (!currentSettings.enabled) return;
  if (POE2Cache.inLoadingTransition) return;
  const api = getPoe2Api();
  if (api && !isInGameMemorySafe(api)) return;
  const areaInfo = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  if (areaInfo && (areaInfo.isLoaded === false || areaInfo.isValid === false)) return;

  const now = Date.now();
  if (now - _lastScanAt >= SCAN_INTERVAL_MS) {
    refreshTrialState(now);
  }
  if (!_state.inTrial) return;

  const player = POE2Cache.getLocalPlayer();
  if (!player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) return;
  drawWorldOverlays(player);
}

function classifyDagRoomVisual(room) {
  const kind = String(room?.rewardType || room?.roomType || room?.name || 'unknown')
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
  if (kind.includes('affliction') || kind.includes('trap')) {
    return { shape: 'circle', tag: 'AFFL', fill: PALETTE.crimson, rim: PALETTE.amber };
  }
  if (kind.includes('boss')) return { shape: 'octagon', tag: 'BOSS', fill: PALETTE.gold, rim: PALETTE.goldBright };
  if (kind.includes('merchant')) {
    return { shape: 'diamond', tag: 'SHOP', fill: PALETTE.emerald, rim: PALETTE.goldBright };
  }
  if (kind.includes('radiantfountain') || kind.includes('fountain')) {
    return { shape: 'circle', tag: 'FNTN', fill: PALETTE.cyan, rim: PALETTE.textPrimary };
  }
  if (kind.includes('shrine') || kind.includes('boon')) {
    return { shape: 'circle', tag: 'SHRN', fill: PALETTE.cyan, rim: PALETTE.gold };
  }
  if (kind.includes('goldkey') || kind.includes('treasure') || kind.includes('relic')) {
    return { shape: 'diamond', tag: 'LOOT', fill: PALETTE.amber, rim: PALETTE.goldBright };
  }
  if (room?.isUnknownSmoke || kind.includes('unknown')) {
    return { shape: 'circle', tag: '?', fill: PALETTE.violet, rim: PALETTE.textMuted };
  }
  return {
    shape: 'circle',
    tag: kind.slice(0, 4).toUpperCase() || 'ROOM',
    fill: PALETTE.bgElevated,
    rim: PALETTE.border,
  };
}

function drawDagEdges(dl, layers, coords, bestEdgeSet, nowSec) {
  const edgeColDim = colorToU32(PALETTE.textMuted[0], PALETTE.textMuted[1], PALETTE.textMuted[2], 0.34);
  const edgeColOpt = u32(PALETTE.goldBright);
  const optPolylines = [];

  for (let li = 0; li < layers.length - 1; li++) {
    const layer = Array.isArray(layers[li]) ? layers[li] : [];
    for (let ri = 0; ri < layer.length; ri++) {
      const fromKey = `${li}:${ri}`;
      const fromPt = coords.get(fromKey);
      const room = layer[ri];
      if (!fromPt || !room || !Array.isArray(room.connections)) continue;
      for (const nextIdx of room.connections) {
        const toKey = `${li + 1}:${nextIdx}`;
        const toPt = coords.get(toKey);
        if (!toPt) continue;
        if (bestEdgeSet.has(`${fromKey}->${toKey}`)) {
          optPolylines.push([fromPt, toPt]);
        } else if (typeof dl.addBezierCubic === 'function') {
          const ctrlX = (toPt.x - fromPt.x) * 0.45;
          dl.addBezierCubic(
            { x: fromPt.x, y: fromPt.y },
            { x: fromPt.x + ctrlX, y: fromPt.y },
            { x: toPt.x - ctrlX, y: toPt.y },
            { x: toPt.x, y: toPt.y },
            edgeColDim,
            1.4,
            14
          );
        } else {
          dl.addLine(fromPt, toPt, edgeColDim, 1.4);
        }
      }
    }
  }

  const phaseFrac = (nowSec * 0.85) % 1;
  for (let i = 0; i < optPolylines.length; i++) {
    const [a, b] = optPolylines[i];
    const ctrlX = (b.x - a.x) * 0.45;
    if (typeof dl.addBezierCubic === 'function') {
      dl.addBezierCubic(
        { x: a.x, y: a.y },
        { x: a.x + ctrlX, y: a.y },
        { x: b.x - ctrlX, y: b.y },
        { x: b.x, y: b.y },
        colorToU32(PALETTE.gold[0], PALETTE.gold[1], PALETTE.gold[2], 0.32),
        6.0,
        16
      );
      dl.addBezierCubic(
        { x: a.x, y: a.y },
        { x: a.x + ctrlX, y: a.y },
        { x: b.x - ctrlX, y: b.y },
        { x: b.x, y: b.y },
        edgeColOpt,
        2.4,
        16
      );
    } else {
      dl.addLine(a, b, edgeColOpt, 2.4);
    }
    drawChevrons(dl, a, b, edgeColOpt, 5.5, 24, phaseFrac, 1.8);
  }
}

function drawDagNodes(dl, dag, coords, bestSet, nodeR, canvasHovered, mouse, nowSec) {
  let hovered = null;
  const pulse = 0.5 + 0.5 * Math.sin(nowSec * 5.0);

  for (const [k, pt] of coords.entries()) {
    const room = pt.room;
    const vis = pt.vis || classifyDagRoomVisual(room);
    const isCurrent = pt.layer === dag.currentLayer && pt.roomIdx === dag.currentRoom;
    const isBest = bestSet.has(k);
    const hasAff = Boolean(room?.affliction);
    const isHit = canvasHovered && isCircleContains(mouse.x, mouse.y, pt.x, pt.y, nodeR + 4);
    if (isHit) hovered = pt;

    if (isCurrent) {
      dl.addCircle(
        pt,
        nodeR + 4 + pulse * 3,
        colorToU32(PALETTE.cyan[0], PALETTE.cyan[1], PALETTE.cyan[2], 0.75),
        18,
        2.0
      );
    } else if (isBest) {
      dl.addCircle(
        pt,
        nodeR + 3,
        colorToU32(PALETTE.goldBright[0], PALETTE.goldBright[1], PALETTE.goldBright[2], 0.65),
        16,
        1.8
      );
    }

    const fillCol = colorToU32(vis.fill[0], vis.fill[1], vis.fill[2], isBest || isCurrent || isHit ? 0.96 : 0.72);
    const rimCol = hasAff ? u32(PALETTE.crimson) : isBest ? u32(PALETTE.goldBright) : u32(vis.rim);

    if (vis.shape === 'octagon' && typeof dl.addNgonFilled === 'function') {
      dl.addNgonFilled(pt, nodeR + 1, fillCol, 8);
      if (typeof dl.addNgon === 'function') dl.addNgon(pt, nodeR + 1, rimCol, 8, isBest ? 2.2 : 1.5);
    } else if (vis.shape === 'diamond' && typeof dl.addNgonFilled === 'function') {
      dl.addNgonFilled(pt, nodeR + 1, fillCol, 4);
      if (typeof dl.addNgon === 'function') dl.addNgon(pt, nodeR + 1, rimCol, 4, isBest ? 2.2 : 1.5);
    } else {
      dl.addCircleFilled(pt, nodeR, fillCol, 16);
      dl.addCircle(pt, nodeR, rimCol, 16, isBest ? 2.2 : 1.4);
    }

    dl.addText(
      rawDrawText(vis.tag),
      { x: pt.x - vis.tag.length * 3.1, y: pt.y + nodeR + 2 },
      isBest ? u32(PALETTE.goldBright) : u32(PALETTE.textSecondary)
    );
  }
  return hovered;
}

export function drawSekhemaDagCanvas(dag, bestPath, opts = {}) {
  if (typeof ImGui === 'undefined' || !ImGui) return { hovered: null, nodeCount: 0 };
  const dl = typeof ImGui.getWindowDrawList === 'function' ? ImGui.getWindowDrawList() : null;
  if (!dl || typeof ImGui.getCursorScreenPos !== 'function') return { hovered: null, nodeCount: 0 };

  const layers = Array.isArray(dag?.layers) ? dag.layers : [];
  const effW = getEffectiveAvailWidth(ImGui, 520);
  const width = Math.max(240, Number(opts.width) || effW || 520);
  const height = Math.max(150, Number(opts.height) || 210);
  const origin = ImGui.getCursorScreenPos();
  const pMax = { x: origin.x + width, y: origin.y + height };

  safeInvisibleButton(ImGui, opts.id || '##sh_dag_canvas', width, height);
  const canvasHovered = typeof ImGui.isItemHovered === 'function' ? ImGui.isItemHovered() : false;
  const mouse = typeof ImGui.getMousePos === 'function' ? ImGui.getMousePos() : { x: -9999, y: -9999 };
  const nowSec = typeof ImGui.getTime === 'function' ? ImGui.getTime() : Date.now() * 0.001;

  dl.addRectFilled(origin, pMax, colorToU32(PALETTE.bgWell[0], PALETTE.bgWell[1], PALETTE.bgWell[2], 0.94), 6);
  if (typeof dl.addRect === 'function') {
    dl.addRect(origin, pMax, colorToU32(PALETTE.goldDim[0], PALETTE.goldDim[1], PALETTE.goldDim[2], 0.55), 6, 0, 1.2);
  }

  if (layers.length === 0) {
    const emptyMsg = fitTextToWidth(
      ImGui,
      'Trial Map DAG Canvas - Enter Trial or open Trial Map to visualize rooms',
      Math.max(120, width - 24)
    );
    const hasClip = typeof dl.pushClipRect === 'function' && typeof dl.popClipRect === 'function';
    if (hasClip) dl.pushClipRect(origin, pMax, true);
    try {
      dl.addText(rawDrawText(emptyMsg), { x: origin.x + 12, y: origin.y + height * 0.5 - 8 }, u32(PALETTE.textMuted));
    } finally {
      if (hasClip) dl.popClipRect();
    }
    return { hovered: null, nodeCount: 0 };
  }

  const padX = 28;
  const padY = 26;
  const usableW = Math.max(40, width - padX * 2);
  const usableH = Math.max(40, height - padY * 2 - 14);
  const colStep = layers.length > 1 ? usableW / (layers.length - 1) : 0;

  let cached = _dagCanvasCache;
  const cacheHit = Boolean(
    cached &&
    cached.dag === dag &&
    cached.bestPath === bestPath &&
    cached.ox === origin.x &&
    cached.oy === origin.y &&
    cached.w === width &&
    cached.h === height &&
    cached.layerCount === layers.length &&
    cached.curLayer === dag.currentLayer &&
    cached.curRoom === dag.currentRoom &&
    cached.counter === dag.counter
  );
  if (!cacheHit) {
    const bestSet = new Set();
    const bestEdgeSet = new Set();
    if (bestPath && Array.isArray(bestPath.nodes)) {
      for (let i = 0; i < bestPath.nodes.length; i++) {
        const n = bestPath.nodes[i];
        bestSet.add(`${n.layer}:${n.roomIdx}`);
        if (i > 0) {
          const prev = bestPath.nodes[i - 1];
          bestEdgeSet.add(`${prev.layer}:${prev.roomIdx}->${n.layer}:${n.roomIdx}`);
        }
      }
      if (dag.currentLayer >= 0 && dag.currentRoom >= 0 && bestPath.nodes.length > 0) {
        const first = bestPath.nodes[0];
        if (first.layer !== dag.currentLayer || first.roomIdx !== dag.currentRoom) {
          bestEdgeSet.add(`${dag.currentLayer}:${dag.currentRoom}->${first.layer}:${first.roomIdx}`);
        }
      }
    }

    const coords = new Map();
    const colXs = [];
    let nodeCount = 0;
    for (let li = 0; li < layers.length; li++) {
      const layer = Array.isArray(layers[li]) ? layers[li] : [];
      const x = origin.x + padX + (layers.length > 1 ? li * colStep : usableW * 0.5);
      colXs.push(x);
      for (let ri = 0; ri < layer.length; ri++) {
        const frac = layer.length > 1 ? (ri + 0.5) / layer.length : 0.5;
        coords.set(`${li}:${ri}`, {
          x,
          y: origin.y + padY + 10 + frac * usableH,
          room: layer[ri],
          vis: classifyDagRoomVisual(layer[ri]),
          layer: li,
          roomIdx: ri,
        });
        nodeCount++;
      }
    }
    cached = {
      dag,
      bestPath,
      ox: origin.x,
      oy: origin.y,
      w: width,
      h: height,
      layerCount: layers.length,
      curLayer: dag.currentLayer,
      curRoom: dag.currentRoom,
      counter: dag.counter,
      bestSet,
      bestEdgeSet,
      coords,
      colXs,
      nodeCount,
      nodeR: Math.max(8, Math.min(13, colStep > 0 ? colStep * 0.16 : 12)),
    };
    _dagCanvasCache = cached;
  }

  const colLineU32 = colorToU32(PALETTE.border[0], PALETTE.border[1], PALETTE.border[2], 0.22);
  const mutedU32 = u32(PALETTE.textMuted);
  for (let li = 0; li < cached.colXs.length; li++) {
    const x = cached.colXs[li];
    dl.addLine({ x, y: origin.y + 18 }, { x, y: pMax.y - 10 }, colLineU32, 1);
    dl.addText(rawDrawText(`L${li + 1}`), { x: x - 7, y: origin.y + 4 }, mutedU32);
  }

  const { bestSet, bestEdgeSet, coords, nodeCount, nodeR } = cached;
  drawDagEdges(dl, layers, coords, bestEdgeSet, nowSec);
  const hovered = drawDagNodes(dl, dag, coords, bestSet, nodeR, canvasHovered, mouse, nowSec);

  if (hovered && typeof ImGui.setTooltip === 'function') {
    const r = hovered.room || {};
    const detail = scoreRoomDetailed(r, buildScoringContext());
    const inPath = bestSet.has(`${hovered.layer}:${hovered.roomIdx}`);
    const isCur = hovered.layer === dag.currentLayer && hovered.roomIdx === dag.currentRoom;
    const conns = Array.isArray(r.connections) ? r.connections.length : 0;
    const tipLines = [
      `Layer ${hovered.layer + 1} | Room #${hovered.roomIdx + 1}${isCur ? ' [CURRENT]' : ''}${inPath ? ' [OPTIMAL PATH]' : ''}`,
      `Reward: ${r.rewardType || r.roomType || 'Unknown'}${r.fromAntiSmoke ? ' (Anti-Smoke Cached)' : ''}`,
      r.affliction ? `Affliction: ${r.affliction}` : 'Affliction: None',
      `Links Out: ${conns} | Profile: ${resolveScoringProfile(currentSettings.scoringProfile).label}`,
      `--- Score Breakdown (Total: ${detail.total}) ---`,
      ...detail.breakdown.map((b) => `  - ${b}`),
    ];
    ImGui.setTooltip(escImGui(tipLines.join('\n')));
  }

  return { hovered, nodeCount };
}

function drawRadarAndCrystalsTab() {
  infoCard(
    ImGui,
    'Nearby Entities & Hazards',
    [
      ['Traps', `${_state.traps.length}`, _state.traps.length ? 'err' : 'muted'],
      ['Portal Hazards', `${_state.portals.length}`, _state.portals.length ? 'warn' : 'muted'],
      ['Unsafe Shrines', `${_state.unsafeShrines.length}`, _state.unsafeShrines.length ? 'err' : 'muted'],
      ['Gauntlet Levers', `${_state.levers.length}`, _state.levers.length ? 'ok' : 'muted'],
      [
        'Defense Profile',
        `AR ${_state.defense.armour} | EV ${_state.defense.evasion} | ES ${_state.defense.es}`,
        'cyan',
      ],
    ],
    { tone: 'warn', id: 'sh_radar_info' }
  );

  ImGui.spacing();

  withCard(ImGui, 'sh_tsp_card', { tone: 'gold', title: 'Death Crystal Optimal Route' }, () => {
    ImGui.text(escImGui(`Detected Crystals: ${_state.crystals.length} | Active Route: ${_state.crystalRoute.length}`));
    uiHelpMarker(ImGui, 'Groups active Death Crystals and computes the shortest click order across the room.', {
      sameLine: true,
      tone: 'gold',
    });
    if (_state.crystalRoute.length) {
      const renderCrystalRows = () => {
        for (let i = 0; i < _state.crystalRoute.length; i++) {
          const c = _state.crystalRoute[i];
          ImGui.textColored(
            PALETTE.gold,
            escImGui(`#${i + 1} Crystal (${Math.round(c.gridX)}, ${Math.round(c.gridY)})`)
          );
        }
      };
      if (isEmbeddedWindowMode()) {
        renderCrystalRows();
      } else {
        withChild(ImGui, 'sh_tsp_list', 0, 165, ImGui.ChildFlags?.Border ?? 1, 0, renderCrystalRows);
      }
    } else {
      uiEmptyState(
        ImGui,
        'No Active Death Crystals',
        'Enter an Hourglass Trial room to generate the shortest Death Crystal route.',
        {
          icon: 'sekhema',
          height: 82,
        }
      );
    }
  });
}

function drawFloorDagTab() {
  uiPresetStrip(ImGui, 'sh_score_profiles', SEKHEMA_SCORING_PROFILES, currentSettings.scoringProfile, {
    label: 'Route Strategy:',
    onSelect: (id) => applySekhemaProfile(id),
  });
  uiHelpMarker(
    ImGui,
    'Switch between Balanced, No-Hit (maximizes safety & fountains), and Relic Farm (maximizes loot rooms).',
    {
      sameLine: true,
      tone: 'gold',
    }
  );

  ImGui.spacing();

  withCard(
    ImGui,
    'sh_dag_canvas_card',
    { tone: 'gold', title: 'Interactive Floor Map (Hover Rooms for Score Breakdown)' },
    () => {
      drawSekhemaDagCanvas(_state.dag, _state.bestPath, { height: 205 });
    }
  );

  ImGui.spacing();

  withAccordion(
    ImGui,
    'sh_aff_weights_acc',
    'Tunable Affliction Weight Overrides',
    { defaultOpen: false, tone: 'amber', badge: `${currentSettings.afflictionScalePct}%` },
    () => {
      uiSliderInt(ImGui, 'Affliction Penalty Scale##sh_aff_sc', currentSettings.afflictionScalePct, 0, 200, {
        suffix: '%',
        defaultVal: 100,
        compact: true,
        tone: 'amber',
        onChange: (v) => {
          saveSetting('afflictionScalePct', v);
          recomputeBestPathNow();
        },
      });
      uiSliderInt(
        ImGui,
        'Defense-Layer Affliction Penalty##sh_def_pen',
        currentSettings.defenseAfflictionPenalty,
        10,
        150,
        {
          defaultVal: 65,
          compact: true,
          tone: 'crimson',
          onChange: (v) => {
            saveSetting('defenseAfflictionPenalty', v);
            recomputeBestPathNow();
          },
        }
      );
      uiSliderInt(
        ImGui,
        'Honour-Loss Affliction Penalty##sh_hon_pen',
        currentSettings.honourAfflictionPenalty,
        10,
        120,
        {
          defaultVal: 40,
          compact: true,
          tone: 'crimson',
          onChange: (v) => {
            saveSetting('honourAfflictionPenalty', v);
            recomputeBestPathNow();
          },
        }
      );
      uiSliderInt(ImGui, 'Unknown Smoke Penalty##sh_smk_pen', currentSettings.smokePenalty, 0, 80, {
        defaultVal: 25,
        compact: true,
        tone: 'warn',
        onChange: (v) => {
          saveSetting('smokePenalty', v);
          recomputeBestPathNow();
        },
      });
    }
  );

  ImGui.spacing();

  withAccordion(
    ImGui,
    'sh_dp_route_acc',
    'Lexicographic DP Recommended Route',
    { defaultOpen: true, tone: 'ok', badge: _state.bestPath ? `${_state.bestPath.nodes.length} rooms` : '0' },
    () => {
      if (_state.bestPath && _state.bestPath.nodes.length) {
        const dpFlags =
          (ImGui.TableFlags?.BordersInnerH ?? 128) |
          (ImGui.TableFlags?.RowBg ?? 64) |
          (ImGui.TableFlags?.SizingStretchProp ?? 24576) |
          (ImGui.TableFlags?.NoSavedSettings ?? 16);
        const colFixed = ImGui.TableColumnFlags?.WidthFixed ?? 16;
        const colStretch = ImGui.TableColumnFlags?.WidthStretch ?? 8;
        withTable(ImGui, 'sh_dp_tbl', 4, dpFlags, 0, 0, () => {
          ImGui.tableSetupColumn('Layer', colFixed, 50);
          ImGui.tableSetupColumn('Room Reward', colStretch, 1.35);
          ImGui.tableSetupColumn('Affliction', colStretch, 1.15);
          ImGui.tableSetupColumn('Score', colFixed, 48);
          ImGui.tableHeadersRow();
          for (const node of _state.bestPath.nodes) {
            ImGui.tableNextRow();
            ImGui.tableNextColumn();
            ImGui.text(escImGui(`L${node.layer + 1}#${node.roomIdx + 1}`));
            ImGui.tableNextColumn();
            const tag = node.room.fromAntiSmoke ? ' [CACHED]' : node.room.isUnknownSmoke ? ' [SMOKE]' : '';
            uiWrappedText(
              ImGui,
              `${node.room.rewardType}${tag}`,
              node.room.fromAntiSmoke ? PALETTE.gold : PALETTE.textPrimary
            );
            ImGui.tableNextColumn();
            uiWrappedText(ImGui, node.room.affliction || '-', node.room.affliction ? PALETTE.amber : PALETTE.textMuted);
            ImGui.tableNextColumn();
            ImGui.textColored(node.weight >= 0 ? PALETTE.emerald : PALETTE.crimson, escImGui(`${node.weight}`));
          }
        });
      } else {
        uiEmptyState(
          ImGui,
          'Trial Map DAG Unavailable',
          'Walk near the Trial Map or enter a Sekhema floor to compute the DP path.',
          {
            icon: 'sekhema',
            height: 82,
          }
        );
      }
    }
  );
}

function drawVaultBudgetTab() {
  withCard(ImGui, 'sh_vault_card', { tone: 'gold', title: 'Vault Key-Budget Optimizer (Unopened Chests Only)' }, () => {
    if (!_state.resources.keysReadable) {
      statusBadge(ImGui, 'KEYS UNREAD - HUD NOT DETECTED', 'warn');
      uiHelpMarker(
        ImGui,
        'Vault key counts could not be read from HUD memory (-1). Open the Sekhema UI once or verify keys manually.',
        {
          sameLine: true,
          tone: 'warn',
        }
      );
    }
    uiWrappedText(ImGui, `Priority: ${VAULT_CHEST_PRIORITY_ORDER.join(' > ')}`, PALETTE.textMuted);

    if (_vaultCacheVersion !== _vaultPlanVersion) {
      _vaultCachedRows = [
        ..._state.chestPlan.selected.map((c) => ({ ...c, decision: 'PICK' })),
        ..._state.chestPlan.skipped.map((c) => ({ ...c, decision: 'SKIP' })),
      ];
      _vaultCacheVersion = _vaultPlanVersion;
      _vaultCacheSortKey = '';
    }
    const rows = _vaultCachedRows;
    if (rows.length === 0) {
      uiEmptyState(
        ImGui,
        'No Unopened Vault Chests In Range',
        'Opened chests are automatically excluded from key budget calculations.',
        {
          icon: 'chest',
          height: 92,
        }
      );
      return;
    }

    const tblFlags =
      (ImGui.TableFlags?.BordersInnerH ?? 128) |
      (ImGui.TableFlags?.RowBg ?? 64) |
      (ImGui.TableFlags?.SizingStretchProp ?? 24576) |
      (ImGui.TableFlags?.NoSavedSettings ?? 16);
    const colFixed = ImGui.TableColumnFlags?.WidthFixed ?? 16;
    const colStretch = ImGui.TableColumnFlags?.WidthStretch ?? 8;
    withTable(ImGui, 'sh_chest_tbl', 4, tblFlags, 0, 0, () => {
      const sorter = uiSortableTableHeader(ImGui, 'sh_vault_sort', [
        { id: 'decision', label: 'Decision', flags: colFixed, width: 62 },
        { id: 'tier', label: 'Tier', flags: colFixed, width: 68 },
        { id: 'category', label: 'Category', flags: colStretch, width: 1.0 },
        { id: 'priority', label: 'Priority', flags: colFixed, width: 56 },
      ]);
      const sortKey = `${sorter.colId || ''}:${sorter.asc ? 1 : 0}`;
      if (sortKey !== _vaultCacheSortKey) {
        _vaultCachedSorted = sorter.sort(rows, {
          decision: (c) => (c.decision === 'PICK' ? 0 : 1),
          tier: (c) => c.tier,
          category: (c) => c.category,
          priority: (c) => c.priority,
        });
        _vaultCacheSortKey = sortKey;
      }
      const sorted = _vaultCachedSorted;
      for (const ch of sorted) {
        const isPick = ch.decision === 'PICK';
        ImGui.tableNextRow();
        ImGui.tableNextColumn();
        statusBadge(ImGui, ch.decision, isPick ? 'gold' : 'muted');
        ImGui.tableNextColumn();
        ImGui.textColored(isPick ? PALETTE.textPrimary : PALETTE.textMuted, escImGui(ch.tier.toUpperCase()));
        ImGui.tableNextColumn();
        ImGui.textColored(isPick ? PALETTE.goldBright : PALETTE.textMuted, escImGui(ch.category));
        ImGui.tableNextColumn();
        ImGui.textColored(isPick ? PALETTE.emerald : PALETTE.textMuted, escImGui(`${ch.priority}`));
      }
    });
  });

  ImGui.spacing();

  const rs = _state.relicSummary;
  const hrCap = rs?.honourResCap || HONOUR_RESISTANCE_CAP;
  withAccordion(
    ImGui,
    'sh_relic_agg_acc',
    `Relic Loadout & ${hrCap}% Honour Resistance Cap`,
    {
      defaultOpen: false,
      tone: rs && rs.relicCount > 0 ? (rs.honourResCapped ? 'emerald' : 'amber') : 'cyan',
      badge: rs && rs.relicCount > 0 ? `${rs.honourResPct}/${hrCap}% HR` : 'SCAN',
    },
    () => {
      if (uiButton(ImGui, 'Scan Visible Relics (Altar / Bag)##sh_scan_rel', { tone: 'gold', height: 22 })) {
        const res = scanVisibleSekhemaRelics();
        const resCap = res.honourResCap || HONOUR_RESISTANCE_CAP;
        pushToast(
          'Sekhema Relics Scanned',
          res.relicCount > 0
            ? `${res.relicCount} relics | Honour Res ${res.honourResPct}/${resCap}%`
            : 'No Relics found in open Relic Altar or Backpack',
          res.honourResCapped ? 'emerald' : 'amber',
          3.0
        );
      }
      uiHelpMarker(
        ImGui,
        'Open the Relic Altar before Floor 1 and click Scan to verify you hit the Honour Resistance cap (75%, up to 90% with +Max Honour Res relics).',
        { sameLine: true, tone: 'gold' }
      );
      if (rs && rs.relicCount > 0) {
        ImGui.spacing();
        statusBadge(
          ImGui,
          rs.honourResCapped
            ? `HONOUR RES CAPPED (${rs.honourResPct}% / ${hrCap}%, +${Math.max(0, rs.uncappedHonourResPct - hrCap)}% over)`
            : `HONOUR RES ${rs.honourResPct}% / ${hrCap}% (MISSING -${rs.honourResGap}%!)`,
          rs.honourResCapped ? 'ok' : 'err'
        );
        infoCard(
          ImGui,
          `Relic Mod Totals (${rs.relicCount} Relics)`,
          [
            ['Honour Resistance', `${rs.honourResPct}% / ${hrCap}%`, rs.honourResCapped ? 'ok' : 'err'],
            ['Max Honour', `+${rs.maxHonourPct}%`, rs.maxHonourPct > 0 ? 'gold' : 'muted'],
            ['Sacred Water', `+${rs.sacredWaterPct}%`, rs.sacredWaterPct > 0 ? 'cyan' : 'muted'],
            ['Merchant Choices', `+${rs.merchantChoices}`, rs.merchantChoices > 0 ? 'emerald' : 'muted'],
            ['Merchant Discount', `${rs.merchantDiscountPct}%`, rs.merchantDiscountPct > 0 ? 'emerald' : 'muted'],
            ['Boss Damage', `+${rs.bossDamagePct}%`, rs.bossDamagePct > 0 ? 'amber' : 'muted'],
            ['Move Speed', `+${rs.moveSpeedPct}%`, rs.moveSpeedPct > 0 ? 'cyan' : 'muted'],
            ['Rooms Revealed', `+${rs.roomsRevealed}`, rs.roomsRevealed > 0 ? 'gold' : 'muted'],
            ['Relic Quantity', `+${rs.relicQuantityPct}%`, rs.relicQuantityPct > 0 ? 'gold' : 'muted'],
            [
              'Trap Dmg Reduced',
              `-${rs.trapDamageReducedPct || 0}%`,
              rs.trapDamageReducedPct > 0 ? 'emerald' : 'muted',
            ],
            ['Honour Restored', `+${rs.honourRestoredPct || 0}%`, rs.honourRestoredPct > 0 ? 'cyan' : 'muted'],
          ],
          { id: 'sh_relic_totals', tone: rs.honourResCapped ? 'ok' : 'amber' }
        );
      } else {
        uiWrappedText(ImGui, 'Open the Relic Altar or carry Relics in Backpack, then click Scan.', PALETTE.textMuted);
      }
    }
  );
}

function drawSettingsTab() {
  uiPresetStrip(ImGui, 'sh_ov_presets', SEKHEMA_OVERLAY_PRESETS, _activeOverlayPresetId, {
    label: 'Quick Overlay Presets:',
    onSelect: (id) => {
      const p = SEKHEMA_OVERLAY_PRESETS.find((x) => x.id === id);
      if (!p) return;
      _activeOverlayPresetId = p.id;
      const patch = fullPresetPatch(SEKHEMA_OVERLAY_PRESETS, p.patch, DEFAULT_SETTINGS, 'patch', ['avoidUnknownSmoke']);
      for (const [k, v] of Object.entries(patch)) saveSetting(k, v);
      pushToast(`Overlay Preset: ${p.label}`, p.desc, p.tone || 'gold', 2.5);
    },
  });

  ImGui.spacing();

  withAccordion(ImGui, 'sh_set_core', 'World Overlays & Anti-Smoke', { defaultOpen: true, tone: 'gold' }, () => {
    uiToggle(ImGui, 'Draw World Overlays##sh', Boolean(currentSettings.drawOverlay), {
      tone: 'gold',
      desc: 'Keep world circles, TSP routes, and Honour bar visible even when F12 hides config UI',
      onChange: (v) => saveSetting('drawOverlay', Boolean(v)),
    });
    uiToggle(ImGui, 'Sync Honour/Keys to WeakAura HUD##sh', Boolean(currentSettings.syncWeakAuraCapsule), {
      tone: 'cyan',
      desc: 'Publish live Honour & Vault Key capsules to WeakAura HUD',
      onChange: (v) => saveSetting('syncWeakAuraCapsule', Boolean(v)),
    });
    uiToggle(ImGui, 'Highlight Traps & Portals##sh', Boolean(currentSettings.drawTrapCircles), {
      tone: 'err',
      desc: 'Mark Spike/Dart traps and portal platform danger zones',
      onChange: (v) => saveSetting('drawTrapCircles', Boolean(v)),
    });
    uiToggle(ImGui, 'Draw Crystal Route##sh', Boolean(currentSettings.drawCrystalTsp), {
      tone: 'gold',
      desc: 'Animated route across active Hourglass Death Crystals',
      onChange: (v) => saveSetting('drawCrystalTsp', Boolean(v)),
    });
    uiToggle(ImGui, 'Highlight Vault Key-Budget Chests##sh', Boolean(currentSettings.drawVaultOptimizer), {
      tone: 'gold',
      desc: 'Tag highest-value unopened Grand Spectrum / Relic chests within your key budget',
      onChange: (v) => saveSetting('drawVaultOptimizer', Boolean(v)),
    });
    uiToggle(ImGui, 'Highlight Unsafe Shrines & Levers##sh', Boolean(currentSettings.drawShrineWarnings), {
      tone: 'warn',
      desc: 'Warn on Costly Aid / affliction shrines and highlight Gauntlet levers',
      onChange: (v) => saveSetting('drawShrineWarnings', Boolean(v)),
    });
    uiToggle(ImGui, 'Grade Merchant Boons & Accursed Pacts##sh_offers', Boolean(currentSettings.drawOfferOverlays), {
      tone: 'gold',
      desc: 'Paint S/A/B Boon tiers and TAKE/SKIP Accursed Pact EV badges directly on live offer cards',
      onChange: (v) => saveSetting('drawOfferOverlays', Boolean(v)),
    });
    uiToggle(ImGui, 'Draw Floor Grid Overlay##sh', Boolean(currentSettings.drawPlotOverlay), {
      tone: 'info',
      desc: 'Outline room floor grid cells in world space',
      onChange: (v) => saveSetting('drawPlotOverlay', Boolean(v)),
    });
    uiToggle(ImGui, 'Penalize Unknown Smoke Rooms##sh', Boolean(currentSettings.avoidUnknownSmoke), {
      tone: 'warn',
      desc: 'Down-rank hidden fogged rooms when planning optimal routes',
      onChange: (v) => {
        saveSetting('avoidUnknownSmoke', Boolean(v));
        recomputeBestPathNow();
      },
    });
  });

  ImGui.spacing();

  if (
    uiConfirmButton(ImGui, 'Reset Sekhema Defaults##sh_rst', {
      confirmLabel: 'Confirm Reset?',
      variant: 'danger',
      tooltip: 'Restore all Sekhema overlays, scoring profile, and affliction weights to defaults',
    })
  ) {
    Object.assign(currentSettings, DEFAULT_SETTINGS);
    Settings.setMultiple(PLUGIN_NAME, { ...DEFAULT_SETTINGS });
    _activeOverlayPresetId = '';
    recomputeBestPathNow();
    pushToast('Sekhema Defaults Restored', 'All weights and overlays reset to factory defaults', 'info', 2.5);
  }
}

let _shEmbTabIdx = 0;

function onDrawUI() {
  if (typeof Plugins !== 'undefined' && typeof Plugins.isUiVisible === 'function' && !Plugins.isUiVisible()) return;
  loadPlayerSettings();
  const masterMV = getCachedMV(ImGui, 'sekhema:enabled', Boolean(currentSettings.enabled));

  withTheme(ImGui, () => {
    setStandaloneWindowHints(ImGui, {
      size: { x: 600, y: 610 },
      pos: { x: 660, y: 120 },
      cond: ImGui.Cond?.FirstUseEver ?? 4,
    });

    withWindow(ImGui, 'Sekhema Trial Helper##sh_win', null, ImGui.WindowFlags.None, () => {
      const embedded = isEmbeddedWindowMode();
      if (!embedded) {
        gradientHeaderBar(ImGui, 'Sekhema Trial Helper', {
          tone: !currentSettings.enabled ? 'muted' : _state.honour.isLow ? 'err' : _state.inTrial ? 'gold' : 'muted',
          badge: !currentSettings.enabled ? 'DISABLED' : _state.inTrial ? 'IN TRIAL' : 'STANDBY',
          badgeTone: !currentSettings.enabled ? 'err' : _state.inTrial ? 'ok' : 'muted',
          subtitle: _state.areaName || 'Trial of the Sekhemas | Optimal Route & Vault Planner',
        });
      }

      if (!embedded || !currentSettings.enabled) {
        uiToggle(ImGui, 'Enable Sekhema Helper##sh_master', masterMV, {
          tone: 'ok',
          onChange: (v) => {
            const next = Boolean(v);
            saveSetting('enabled', next);
            if (!next) {
              _state.inTrial = false;
              clearRoomEntityState();
              syncWeakAuraCapsules();
            }
          },
        });
      }
      if (!embedded) {
        ImGui.sameLine();
        const isDocked =
          typeof Plugins !== 'undefined' && typeof Plugins.isDocked === 'function' && Plugins.isDocked(PLUGIN_NAME);
        if (dockButton(ImGui, isDocked ? 'Undock' : 'Dock', isDocked, 82, 24)) {
          if (typeof Plugins !== 'undefined') {
            if (isDocked && typeof Plugins.undock === 'function') Plugins.undock(PLUGIN_NAME);
            else if (!isDocked && typeof Plugins.dock === 'function') Plugins.dock(PLUGIN_NAME);
          }
        }
      }

      ImGui.spacing();

      const h = _state.honour;
      const r = _state.resources;
      const bp = _state.bestPath;
      const totalLayers = _state.dag.layers.length;
      const curLayer = Math.max(0, _state.dag.currentLayer || 0);
      const roomFrac = totalLayers > 0 ? Math.min(1, (curLayer + 1) / totalLayers) : 0;

      const honourReadable = Boolean(h.hasGhastlyScythe || h.pct >= 0);
      const compactKpi = getEffectiveAvailWidth(ImGui) < 580;
      const roomStr = totalLayers > 0 ? `Rm ${curLayer + 1}/${totalLayers}` : '';
      const kpiCards = [
        {
          label: h.hasGhastlyScythe ? 'Scythe' : 'Honour',
          value: h.hasGhastlyScythe ? '1 MAX' : honourReadable ? `${Math.round(h.pct)}%` : '-',
          sub: compactKpi ? roomStr : undefined,
          ratio: h.hasGhastlyScythe ? 1 : honourReadable ? Math.max(0, Math.min(1, h.pct / 100)) : 0,
          tone: h.isLow ? 'err' : 'gold',
          icon: 'sekhema',
        },
        ...(compactKpi
          ? []
          : [
              {
                label: 'Floor Room',
                value: totalLayers > 0 ? `${curLayer + 1}/${totalLayers}` : '-',
                ratio: roomFrac,
                tone: 'cyan',
              },
            ]),
        {
          label: 'Keys G/S/B',
          value: r.keysReadable ? `${r.goldKeys}/${r.silverKeys}/${r.bronzeKeys}` : 'UNREAD',
          tone: !r.keysReadable ? 'warn' : r.goldKeys > 0 ? 'gold' : 'cyan',
          icon: 'chest',
        },
        { label: 'Water', value: r.sacredWater >= 0 ? `${r.sacredWater}` : '?', tone: 'info' },
        {
          label: 'Route Score',
          value: bp ? `${bp.totalWeight}` : '-',
          sub: resolveScoringProfile(currentSettings.scoringProfile).label,
          tone: bp ? 'ok' : 'muted',
        },
      ];
      uiKpiStrip(ImGui, 'sh_kpi_strip', kpiCards);

      gradientDivider(ImGui, { tone: 'gold', thickness: 1.5, spacingY: 5 });

      withDisabled(ImGui, !currentSettings.enabled, () => {
        if (embedded) {
          const tabMv = getCachedMV(ImGui, 'sh_emb_tab', _shEmbTabIdx);
          _shEmbTabIdx = segmentedTabs(ImGui, 'sh_seg_tabs', ['Radar', 'Floor Map', 'Vault', 'Settings'], tabMv, {
            tone: 'gold',
            height: 24,
          });
          ImGui.spacing();
          if (_shEmbTabIdx === 0) drawRadarAndCrystalsTab();
          else if (_shEmbTabIdx === 1) drawFloorDagTab();
          else if (_shEmbTabIdx === 2) drawVaultBudgetTab();
          else drawSettingsTab();
        } else {
          withTabBar(ImGui, 'sh_tabs', 0, () => {
            withTabItem(ImGui, 'Radar & Crystals', null, 0, () => {
              drawRadarAndCrystalsTab();
            });
            withTabItem(ImGui, 'Floor Map', null, 0, () => {
              drawFloorDagTab();
            });
            withTabItem(ImGui, 'Vault Budget', null, 0, () => {
              drawVaultBudgetTab();
            });
            withTabItem(ImGui, 'Settings', null, 0, () => {
              drawSettingsTab();
            });
          });
        }
      });
    });
  });
}

function resetSekhemaSessionState() {
  _shEmbTabIdx = 0;
  knownRoomsCache.clear();
  _knownRoomsFloorKey = '';
  currentPlayerName = null;
  currentSettings = { ...DEFAULT_SETTINGS };
  _activeOverlayPresetId = '';
  clearExternalCapsule('sekhema_honour');
  clearExternalCapsule('sekhema_keys');
  _state = createEmptyState();
  _dagCanvasCache = null;
  _lastScanAt = 0;
  _offerScanAt = 0;
  _offerScanMissed = false;
  _offerCardsCache = [];
  _vaultPlanVersion++;
  _vaultCacheVersion = -1;
  _vaultCachedRows = [];
  _vaultCachedSorted = [];
}

onSessionReset(() => {
  resetSekhemaSessionState();
});

function onEnable() {
  ensureAreaHook();
  loadPlayerSettings();
}

function onDisable() {
  if (_areaUnsub) {
    try {
      _areaUnsub();
    } catch (_) {}
    _areaUnsub = null;
  }
  resetSekhemaSessionState();
}

export const sekhemaHelperPlugin = {
  onTick,
  onDraw,
  onDrawUI,
  onEnable,
  onDisable,
};
