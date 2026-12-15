import { POE2Cache, poe2 as _cachedPoe2, entityHasWorldItem } from './poe2_cache.js';
import { Settings } from './Settings.js';
import {
  getSharedHazardRevision,
  patchSharedHazardOverrides,
  resetSharedHazardToAuto,
  resolveUnifiedBuildHazardProfile,
} from './core/build_hazard_profile.js';
import { SessionLedger } from './core/session_ledger.js';
import { POE2_STAT_IDS } from './generated/poe2_stat_ids.js';
import {
  OFFSETS,
  getGameUi,
  isUserPtr,
  isInGameMemorySafe,
  findControlByName,
  readStdWString,
  r64,
  ru32,
} from './core/offsets.js';
import {
  MAX_RUIN_STACKS,
  DEFAULT_RUIN_CHICKEN_THRESHOLD,
  ULTIMATUM_TRIBULATIONS,
  evaluateChaosTrialState,
  matchTribulationEntry,
  rankUltimatumTribulations,
  getSharedRuinThreshold,
  setSharedRuinThreshold,
  publishChaosTrialState,
} from './core/chaos_trial_guard.js';
import { setExternalCapsule, clearExternalCapsule } from './core/weakaura_hud.js';
import { isEmbeddedWindowMode, onSessionReset } from './core/unified_menu_host.js';
import {
  PALETTE,
  escImGui,
  rawDrawText,
  fitTextToWidth,
  colorToU32,
  getCachedMV,
  getPersistentMV,
  getEffectiveAvailWidth,
  withTheme,
  withWindow,
  setStandaloneWindowHints,
  withTable,
  withCombo,
  withCard,
  withDisabled,
  withAccordion,
  infoCard,
  statusBadge,
  uiToggle,
  uiSliderInt,
  uiSearchBox,
  uiButton,
  uiConfirmButton,
  uiKpiStrip,
  uiPresetStrip,
  uiChipGroup,
  uiEmptyState,
  uiHelpMarker,
  uiWrappedText,
  uiSortableTableHeader,
  segmentedTabs,
  drawVectorIcon,
  gradientDivider,
  gradientHeaderBar,
  dockButton,
  reserveHudSlot,
  safeDummy,
  pushToast,
} from './core/imgui_theme.js';

const PLUGIN_NAME = 'chaos_trial_helper';
const SCAN_INTERVAL_MS = 200;
const ALTAR_SCAN_TTL_MS = 500;
const ALTAR_SCAN_MISS_TTL_MS = 1400;
const MAX_CHAOS_ROOMS = 10;
const UI_VISIBLE_MASK = 1 << OFFSETS.UI.VisibleBit;

function getPoe2Api() {
  return POE2Cache.getRawPOE2() || _cachedPoe2 || null;
}

const DEFAULT_SETTINGS = Object.freeze({
  enabled: true,
  drawOverlay: true,
  drawRuinHud: true,
  drawHazardMarkers: true,
  drawAltarCardOverlay: true,
  drawSoulCoreGuide: true,
  syncWeakAuraCapsule: true,
  chickenAtRuin: DEFAULT_RUIN_CHICKEN_THRESHOLD,
  hazardRadius: 160,
  autoSyncBuildProfile: true,
  buildMelee: false,
  buildLowMobility: false,
  buildEsBuild: false,
  buildCI: false,
  buildMoM: false,
  buildArmour: false,
  buildEvasion: false,
  buildLowChaosRes: false,
  buildMinion: false,
});

export const CHAOS_BUILD_PRESETS = Object.freeze([
  Object.freeze({
    id: 'auto_detect',
    label: 'Auto-Detect',
    tone: 'cyan',
    icon: 'star',
    desc: 'Read live character stats and shared Build Hazard Profile to auto-configure all build flags.',
  }),
  Object.freeze({
    id: 'ci_es',
    label: 'CI / ES',
    tone: 'cyan',
    icon: 'chaos',
    desc: 'Chaos Inoculation + Energy Shield (immune to Choking Miasma chaos DoT, sensitive to Siphoning Ring).',
    flags: Object.freeze({
      buildCI: true,
      buildEsBuild: true,
      buildLowChaosRes: false,
      buildMelee: false,
      buildLowMobility: false,
      buildArmour: false,
      buildEvasion: false,
      buildMoM: false,
      buildMinion: false,
    }),
  }),
  Object.freeze({
    id: 'melee_armour',
    label: 'Melee Armour',
    tone: 'amber',
    icon: 'boss',
    desc: 'Close-range Armour fighter (mitigates Sawblades, penalizes Stalking Shade & Ruinous Monsters).',
    flags: Object.freeze({
      buildMelee: true,
      buildArmour: true,
      buildLowMobility: false,
      buildLowChaosRes: false,
      buildCI: false,
      buildEsBuild: false,
      buildEvasion: false,
      buildMoM: false,
      buildMinion: false,
    }),
  }),
  Object.freeze({
    id: 'evasion_ranged',
    label: 'Evasion Ranged',
    tone: 'emerald',
    icon: 'waystone',
    desc: 'High-mobility Evasion build (mitigates Ruin-on-hit attacks, sensitive to Reduced Defences).',
    flags: Object.freeze({
      buildEvasion: true,
      buildMelee: false,
      buildLowMobility: false,
      buildLowChaosRes: false,
      buildCI: false,
      buildEsBuild: false,
      buildArmour: false,
      buildMoM: false,
      buildMinion: false,
    }),
  }),
  Object.freeze({
    id: 'minion',
    label: 'Minion / Summoner',
    tone: 'gold',
    icon: 'shrine',
    desc: 'Minion army build (reduces Ruinous Monster hit exposure, sensitive to arena AoE/Miasma/Fiends).',
    flags: Object.freeze({
      buildMinion: true,
      buildMelee: false,
      buildLowMobility: false,
      buildLowChaosRes: false,
      buildCI: false,
      buildEsBuild: false,
      buildArmour: false,
      buildEvasion: false,
      buildMoM: false,
    }),
  }),
]);

let currentSettings = { ...DEFAULT_SETTINGS };
let currentPlayerName = null;
let _activePresetId = 'auto_detect';

function u32(rgba) {
  return colorToU32(rgba[0], rgba[1], rgba[2], rgba[3]);
}

const TRIBULATION_NAMES = Object.freeze(Object.values(ULTIMATUM_TRIBULATIONS).map((t) => t.name));

const _offerSlots = [
  { name: TRIBULATION_NAMES[0] || 'Stalking Shade', tier: 1 },
  { name: TRIBULATION_NAMES[1] || 'Impending Doom', tier: 1 },
  { name: TRIBULATION_NAMES[2] || 'Escalating Damage', tier: 1 },
];

let _offerRankCacheKey = '';
let _offerRankCacheRes = [];
let _altarRankCacheKey = '';
let _altarRankCacheRes = [];
let _catalogRankCacheKey = '';
let _catalogRankCacheRes = [];
let _catalogSortCacheKey = '';
let _catalogSortCacheRes = [];
let _hazardsSortCacheKey = '';
let _hazardsSortCacheRes = [];
let _rankerComputeCount = 0;
let _lastSyncedSharedRuin = getSharedRuinThreshold();

let _altarChoicesCache = [];
let _altarScanAt = 0;
let _altarLastMissed = false;
let _altarPanelPtr = 0;
let _soulCoreGuideCache = { carryingCore: false, cores: [], pedestals: [], target: null };
let _soulCoreScanAt = 0;
let _chaosHaulCache = null;
let _chaosHaulScanAt = 0;

function createEmptyChaosState() {
  return {
    active: false,
    areaId: '',
    areaName: '',
    ruinStacks: 0,
    maxRuin: MAX_RUIN_STACKS,
    chickenThreshold: currentSettings.chickenAtRuin || DEFAULT_RUIN_CHICKEN_THRESHOLD,
    shouldChicken: false,
    dangerLevel: 'safe',
    round: 0,
    fateCount: 0,
    trialmasterActive: false,
    hazards: [],
  };
}

let _state = createEmptyChaosState();
let _lastScanAt = 0;
let _lastWarnedRuin = 0;
let _trialmasterToasted = false;
let _areaUnsub = null;

function invalidateRankerCaches() {
  _offerRankCacheKey = '';
  _offerRankCacheRes = [];
  _altarRankCacheKey = '';
  _altarRankCacheRes = [];
  _catalogRankCacheKey = '';
  _catalogRankCacheRes = [];
  _catalogSortCacheKey = '';
  _catalogSortCacheRes = [];
  _hazardsSortCacheKey = '';
  _hazardsSortCacheRes = [];
}

function syncSharedRuinThreshold() {
  const shared = getSharedRuinThreshold();
  if (shared !== _lastSyncedSharedRuin) {
    _lastSyncedSharedRuin = shared;
    if (currentSettings.chickenAtRuin !== shared) {
      currentSettings.chickenAtRuin = shared;
    }
  }
  return currentSettings.chickenAtRuin || DEFAULT_RUIN_CHICKEN_THRESHOLD;
}

function isChaosWorldReadable() {
  if (POE2Cache.inLoadingTransition) return false;
  const api = getPoe2Api();
  if (api && !isInGameMemorySafe(api)) return false;
  const areaInfo = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  if (areaInfo && (areaInfo.isLoaded === false || areaInfo.isValid === false)) return false;
  return true;
}

function loadPlayerSettings() {
  if (!isChaosWorldReadable()) return;
  const player = POE2Cache.getLocalPlayer();
  const pName = Settings.getValidPlayerName(player);
  if (!pName) return;
  if (currentPlayerName !== pName) {
    currentPlayerName = pName;
    const saved = Settings.get(PLUGIN_NAME, DEFAULT_SETTINGS);
    const hasSavedRuin = Boolean(saved && typeof saved === 'object' && saved.chickenAtRuin !== undefined);
    const sharedBefore = getSharedRuinThreshold();
    currentSettings = { ...DEFAULT_SETTINGS, ...(saved && typeof saved === 'object' ? saved : {}) };
    if (sharedBefore !== DEFAULT_RUIN_CHICKEN_THRESHOLD) {
      currentSettings.chickenAtRuin = sharedBefore;
      _lastSyncedSharedRuin = sharedBefore;
    } else if (hasSavedRuin) {
      const clamped = setSharedRuinThreshold(currentSettings.chickenAtRuin);
      currentSettings.chickenAtRuin = clamped;
      _lastSyncedSharedRuin = clamped;
    } else {
      _lastSyncedSharedRuin = sharedBefore;
    }
    invalidateRankerCaches();
  }
}

function saveSetting(key, value) {
  let finalVal = value;
  if (key === 'chickenAtRuin') {
    const clamped = setSharedRuinThreshold(value);
    _lastSyncedSharedRuin = clamped;
    finalVal = clamped;
  }
  currentSettings[key] = finalVal;
  Settings.set(PLUGIN_NAME, key, finalVal);
  if (key.startsWith('build') || key === 'autoSyncBuildProfile') {
    invalidateRankerCaches();
  }
}

function readStatSafe(statMap, statId) {
  if (!statMap) return 0;
  if (statMap instanceof Map) {
    const v = statMap.get(statId);
    return Number.isFinite(v) ? v : 0;
  }
  const v = Number(statMap[statId]);
  return Number.isFinite(v) ? v : 0;
}

export function syncBuildProfileFromCache(opts = {}) {
  const persist = opts.persist !== false;
  if (!isChaosWorldReadable()) return buildCurrentProfile();
  let hazardProf = null;
  try {
    if (typeof POE2Cache.getBuildHazardProfile === 'function') {
      hazardProf = POE2Cache.getBuildHazardProfile();
    }
  } catch (_) {
    hazardProf = null;
  }
  const statMap = typeof POE2Cache.getStatMap === 'function' ? POE2Cache.getStatMap() : null;
  const armour =
    typeof POE2Cache.readStatValue === 'function'
      ? POE2Cache.readStatValue('armour', POE2_STAT_IDS.ARMOUR, statMap)
      : readStatSafe(statMap, POE2_STAT_IDS.ARMOUR);
  const evasion =
    typeof POE2Cache.readStatValue === 'function'
      ? POE2Cache.readStatValue('evasion_rating', POE2_STAT_IDS.EVASION, statMap)
      : readStatSafe(statMap, POE2_STAT_IDS.EVASION);

  const isCi = Boolean(hazardProf?.isCI ?? hazardProf?.ci);
  const detected = {
    buildCI: isCi,
    buildEsBuild: Boolean(hazardProf?.isES ?? hazardProf?.esRecovery),
    buildLowChaosRes: !isCi && Boolean(hazardProf?.isLowChaosRes),
    buildMinion: Boolean(hazardProf?.isMinion),
    buildArmour: armour >= 2500,
    buildEvasion: evasion >= 2500,
  };

  Object.assign(currentSettings, detected);
  if (persist) {
    Settings.setMultiple(PLUGIN_NAME, detected);
  }
  invalidateRankerCaches();
  return buildCurrentProfile();
}

export function applyChaosBuildPreset(presetId) {
  const preset = CHAOS_BUILD_PRESETS.find((p) => p.id === presetId);
  if (!preset) return false;
  _activePresetId = preset.id;
  if (preset.id === 'auto_detect') {
    resetSharedHazardToAuto();
    saveSetting('autoSyncBuildProfile', true);
    syncBuildProfileFromCache({ persist: true });
    pushToast('Build Auto-Detected', 'Synced flags from live character build profile', 'cyan', 2.8);
    return true;
  }
  const patch = { autoSyncBuildProfile: false, buildStationary: false, buildLowMoveSpeed: false };
  if (preset.flags) {
    for (const [k, v] of Object.entries(preset.flags)) {
      patch[k] = Boolean(v);
    }
  }
  Object.assign(currentSettings, patch);
  Settings.setMultiple(PLUGIN_NAME, patch);
  patchSharedHazardOverrides(
    {
      isCI: Boolean(patch.buildCI),
      isES: Boolean(patch.buildEsBuild),
      isLowChaosRes: Boolean(patch.buildLowChaosRes),
      isMinion: Boolean(patch.buildMinion),
    },
    { mode: 'preset', presetId: preset.id }
  );
  invalidateRankerCaches();
  pushToast(`Build Preset: ${preset.label}`, preset.desc, preset.tone || 'gold', 2.8);
  return true;
}

export function buildCurrentProfile() {
  let shared = null;
  let hasLiveStats = false;
  let liveArmour = 0;
  let liveEvasion = 0;
  if (currentSettings.autoSyncBuildProfile && isChaosWorldReadable()) {
    if (typeof POE2Cache.getBuildHazardProfile === 'function') {
      try {
        shared = POE2Cache.getBuildHazardProfile();
      } catch (_) {
        shared = null;
      }
    }
    const statMap = typeof POE2Cache.getStatMap === 'function' ? POE2Cache.getStatMap() : null;
    if (statMap && (statMap instanceof Map ? statMap.size > 0 : Object.keys(statMap).length > 0)) {
      hasLiveStats = true;
      liveArmour =
        typeof POE2Cache.readStatValue === 'function'
          ? POE2Cache.readStatValue('armour', POE2_STAT_IDS.ARMOUR, statMap)
          : readStatSafe(statMap, POE2_STAT_IDS.ARMOUR);
      liveEvasion =
        typeof POE2Cache.readStatValue === 'function'
          ? POE2Cache.readStatValue('evasion_rating', POE2_STAT_IDS.EVASION, statMap)
          : readStatSafe(statMap, POE2_STAT_IDS.EVASION);
    }
  }

  const unified = resolveUnifiedBuildHazardProfile({ liveProfile: shared });
  const useUnified = Boolean(
    unified.hasOverrides || (currentSettings.autoSyncBuildProfile && shared && typeof shared === 'object')
  );
  const isCI = useUnified ? Boolean(unified.isCI) : Boolean(currentSettings.buildCI);
  const isES = useUnified ? Boolean(unified.isES) : Boolean(currentSettings.buildEsBuild);
  const isLowChaosRes =
    !isCI && (useUnified ? Boolean(unified.isLowChaosRes) : Boolean(currentSettings.buildLowChaosRes));
  const isMinion = useUnified ? Boolean(unified.isMinion) : Boolean(currentSettings.buildMinion);
  const isArmour = hasLiveStats ? liveArmour >= 2500 : Boolean(currentSettings.buildArmour);
  const isEvasion = hasLiveStats ? liveEvasion >= 2500 : Boolean(currentSettings.buildEvasion);

  return {
    isMelee: Boolean(currentSettings.buildMelee),
    isLowMobility: Boolean(
      currentSettings.buildLowMobility || currentSettings.buildStationary || currentSettings.buildLowMoveSpeed
    ),
    isES,
    isCI,
    isMoM: Boolean(currentSettings.buildMoM),
    isArmour,
    isEvasion,
    isLowChaosRes,
    isMinion,
    currentRuin: _state.ruinStacks,
    round: _state.round,
    sharedHazardRev: getSharedHazardRevision(),
  };
}

function buildProfileSignature(prof) {
  return [
    prof.isMelee ? 1 : 0,
    prof.isLowMobility ? 1 : 0,
    prof.isES ? 1 : 0,
    prof.isCI ? 1 : 0,
    prof.isMoM ? 1 : 0,
    prof.isArmour ? 1 : 0,
    prof.isEvasion ? 1 : 0,
    prof.isLowChaosRes ? 1 : 0,
    prof.isMinion ? 1 : 0,
    prof.currentRuin || 0,
    prof.round || 0,
  ].join(':');
}

export function setChaosRuinThreshold(threshold) {
  const clamped = Math.max(
    1,
    Math.min(MAX_RUIN_STACKS, Math.round(Number(threshold) || DEFAULT_RUIN_CHICKEN_THRESHOLD))
  );
  saveSetting('chickenAtRuin', clamped);
  return clamped;
}

export function getChaosTrialSnapshot() {
  return _state;
}

export function getRankedTribulations(choices, profileOverride) {
  return rankUltimatumTribulations(choices, profileOverride || buildCurrentProfile());
}

export function getCachedOfferRanking(slots = _offerSlots, profileOverride = null) {
  const prof = profileOverride || buildCurrentProfile();
  const slotSig = slots.map((s) => `${s.name}@${s.tier}`).join('|');
  const key = `${slotSig}#${buildProfileSignature(prof)}`;
  if (_offerRankCacheKey === key && _offerRankCacheRes.length > 0) {
    return _offerRankCacheRes;
  }
  _offerRankCacheKey = key;
  _offerRankCacheRes = rankUltimatumTribulations(slots, prof);
  _rankerComputeCount++;
  return _offerRankCacheRes;
}

function getCachedAltarRanking(slots, profileOverride = null) {
  const prof = profileOverride || buildCurrentProfile();
  let slotSig = '';
  for (let i = 0; i < slots.length; i++) slotSig += `${i ? '|' : ''}${slots[i].name}@${slots[i].tier}`;
  const key = `${slotSig}#${buildProfileSignature(prof)}`;
  if (_altarRankCacheKey === key && _altarRankCacheRes.length > 0) return _altarRankCacheRes;
  _altarRankCacheKey = key;
  _altarRankCacheRes = rankUltimatumTribulations(slots, prof);
  _rankerComputeCount++;
  return _altarRankCacheRes;
}

export function getCachedCatalogRanking(query = '', profileOverride = null) {
  const prof = profileOverride || buildCurrentProfile();
  const q = String(query || '')
    .trim()
    .toLowerCase();
  const key = `${q}#${buildProfileSignature(prof)}`;
  if (_catalogRankCacheKey === key) {
    return _catalogRankCacheRes;
  }
  const rankedAll = rankUltimatumTribulations(Array.from(TRIBULATION_NAMES), prof);
  _catalogRankCacheKey = key;
  _catalogRankCacheRes = q
    ? rankedAll.filter((r) => r.name.toLowerCase().includes(q) || r.reason.toLowerCase().includes(q))
    : rankedAll;
  _rankerComputeCount++;
  return _catalogRankCacheRes;
}

export function getRankerComputeCount() {
  return _rankerComputeCount;
}

function readAltarNodeText(api, el) {
  const stdText =
    readStdWString(api, el + OFFSETS.UI.StdWString) || readStdWString(api, el + OFFSETS.UI.TextElement) || '';
  if (stdText) return stdText;
  if (typeof api.readWideStringPtr === 'function') {
    try {
      return api.readWideStringPtr(el + OFFSETS.UI.TextElement) || '';
    } catch (_) {
      return '';
    }
  }
  return '';
}

export function parseAltarChoiceTier(rawText, tribulationName = '') {
  const s = String(rawText || '');
  if (!s) return 1;
  const nm = String(tribulationName || '').trim();
  if (nm) {
    const idx = s.toLowerCase().indexOf(nm.toLowerCase());
    if (idx >= 0) {
      const tail = s.slice(idx + nm.length, idx + nm.length + 24);
      if (/^[\s:\-(]*(?:iii|tier\s*3|rank\s*3|3)\b/i.test(tail)) return 3;
      if (/^[\s:\-(]*(?:ii|tier\s*2|rank\s*2|2)\b/i.test(tail)) return 2;
      if (/^[\s:\-(]*(?:i|tier\s*1|rank\s*1|1)\b/i.test(tail)) return 1;
    }
  }
  if (/\b(?:tier\s*3|rank\s*3|iii)\b/i.test(s)) return 3;
  if (/\b(?:tier\s*2|rank\s*2|ii)\b/i.test(s)) return 2;
  return 1;
}

const SOUL_CORE_RX = /soul\s*core|\/soulcores\//i;
const FATE_FRAGMENT_RX = /\b(?:deadly|victorious|cowardly)\s+fate\b|ultimatum.*fate|trialmaster.*fragment/i;

export function summarizeChaosBagRewards(items, opts = {}) {
  const list = Array.isArray(items) ? items : [];
  const priceFn =
    typeof opts.priceFn === 'function' ? opts.priceFn : (it) => Number(POE2Cache.getItemPriceChaos?.(it) || 0);
  const divRate = Math.max(
    1,
    Number(
      opts.divineRate ||
        (typeof SessionLedger.getDivineRate === 'function' ? SessionLedger.getDivineRate() : 100) ||
        100
    )
  );

  let soulCoreCount = 0;
  let fateCount = 0;
  let totalChaos = 0;
  let topItem = null;

  for (let i = 0; i < list.length; i++) {
    const it = list[i];
    if (!it) continue;
    const name = String(
      it.uniqueName || it.fullName || it.name || it.baseName || it.base || it.displayName || ''
    ).trim();
    const path = String(it.itemPath || it.metadataPath || it.path || it.metadata || '');
    const hay = `${name} ${path}`;
    const isCore = SOUL_CORE_RX.test(hay);
    const isFate = FATE_FRAGMENT_RX.test(hay);
    if (!isCore && !isFate) continue;

    const stack = Math.max(1, Number(it.stackSize || it.stack || it.count || 1) || 1);
    if (isCore) soulCoreCount += stack;
    if (isFate) fateCount += stack;

    const unitChaos = Math.max(
      0,
      Number(priceFn({ ...it, name, baseName: it.baseName || it.base || name, itemPath: path })) || 0
    );
    const ev = unitChaos * stack;
    totalChaos += ev;
    if (!topItem || ev > topItem.chaosEv) {
      topItem = { name: name || 'Chaos Reward', count: stack, chaosEv: Math.round(ev * 10) / 10 };
    }
  }

  const totalDiv = totalChaos / divRate;
  const parts = [];
  if (soulCoreCount > 0) parts.push(`${soulCoreCount} Soul Core${soulCoreCount === 1 ? '' : 's'}`);
  if (fateCount > 0) parts.push(`${fateCount} Fate${fateCount === 1 ? '' : 's'}`);
  const valStr = totalDiv >= 0.5 ? `${totalDiv.toFixed(2)} Div` : `${Math.round(totalChaos)} c`;
  const summaryText =
    parts.length > 0 ? `${parts.join(' + ')} (~${valStr}${topItem ? `, top: ${topItem.name}` : ''})` : 'None in bag';

  return {
    soulCoreCount,
    fateCount,
    totalChaos: Math.round(totalChaos * 10) / 10,
    totalDiv: Math.round(totalDiv * 100) / 100,
    topItem,
    summaryText,
  };
}

function isAltarElementVisible(api, el) {
  if (!api || !isUserPtr(el)) return false;
  const flags = ru32(api, el + OFFSETS.UI.Flags);
  if (flags === null) return false;
  return (flags & UI_VISIBLE_MASK) !== 0;
}

function getCachedChaosBagHaul(now = Date.now()) {
  if (_chaosHaulCache && now - _chaosHaulScanAt < 1000) return _chaosHaulCache;
  _chaosHaulScanAt = now;
  const api = getPoe2Api();
  if (
    POE2Cache.inLoadingTransition ||
    !api ||
    !isInGameMemorySafe(api) ||
    (typeof api.getInventory !== 'function' && typeof api.getMainInventory !== 'function')
  ) {
    _chaosHaulCache = summarizeChaosBagRewards([]);
    return _chaosHaulCache;
  }
  try {
    let inv = typeof api.getInventory === 'function' ? api.getInventory(1) : null;
    if ((!inv || !Array.isArray(inv.items)) && typeof api.getMainInventory === 'function') {
      inv = api.getMainInventory();
    }
    _chaosHaulCache = summarizeChaosBagRewards(inv?.items || []);
  } catch (_) {
    _chaosHaulCache = summarizeChaosBagRewards([]);
  }
  return _chaosHaulCache;
}

function resolveAltarCardAddr(api, el) {
  if (!api || !isUserPtr(el)) return 0;
  if (typeof api.getUiElementRectByAddress !== 'function') return el;
  let cur = el;
  for (let hop = 0; hop < 3 && isUserPtr(cur); hop++) {
    let rect;
    try {
      rect = api.getUiElementRectByAddress(cur);
    } catch (_) {
      rect = null;
    }
    if (
      rect &&
      rect.isVisible !== false &&
      rect.width >= 110 &&
      rect.width <= 560 &&
      rect.height >= 80 &&
      rect.height <= 640
    ) {
      return cur;
    }
    const parent = r64(api, cur + OFFSETS.UI.Parent);
    if (!isUserPtr(parent) || parent === cur) break;
    cur = parent;
  }
  return 0;
}

function tryCollectAltarChoice(txt, el, api, seen, found) {
  if (!txt) return;
  const matchedEntry = matchTribulationEntry(txt);
  if (matchedEntry && !seen.has(matchedEntry.name)) {
    seen.add(matchedEntry.name);
    found.push({
      name: matchedEntry.name,
      tier: parseAltarChoiceTier(txt, matchedEntry.name),
      cardAddr: resolveAltarCardAddr(api, el),
    });
    return;
  }
  const low = txt.toLowerCase();
  for (let i = 0; i < TRIBULATION_NAMES.length; i++) {
    const nm = TRIBULATION_NAMES[i];
    if (!seen.has(nm) && low.includes(nm.toLowerCase())) {
      seen.add(nm);
      found.push({ name: nm, tier: parseAltarChoiceTier(txt, nm), cardAddr: resolveAltarCardAddr(api, el) });
      break;
    }
  }
}

function scanLiveAltarChoices(api, now) {
  if (POE2Cache.inLoadingTransition || !api || !isInGameMemorySafe(api)) {
    _altarChoicesCache = [];
    _altarPanelPtr = 0;
    return _altarChoicesCache;
  }
  const ttl = _altarLastMissed ? ALTAR_SCAN_MISS_TTL_MS : ALTAR_SCAN_TTL_MS;
  if (typeof api.readMemory !== 'function' || (now >= _altarScanAt && now - _altarScanAt < ttl)) {
    return _altarChoicesCache;
  }
  _altarScanAt = now;
  const found = [];
  try {
    let panel = isUserPtr(_altarPanelPtr) && isAltarElementVisible(api, _altarPanelPtr) ? _altarPanelPtr : 0;
    if (!panel) {
      const gameUi = getGameUi(api);
      if (!isUserPtr(gameUi)) {
        _altarChoicesCache = [];
        _altarLastMissed = true;
        return _altarChoicesCache;
      }
      panel = findControlByName(api, gameUi, /ultimatum|chaos.*choice|tribulation/i, {
        maxDepth: 3,
        maxNodes: 192,
        visibleOnly: true,
      });
      _altarPanelPtr = isUserPtr(panel) ? panel : 0;
    }
    if (isUserPtr(panel) && isAltarElementVisible(api, panel)) {
      const queue = [panel];
      let qHead = 0;
      const visitedAddrs = new Set([panel]);
      let visited = 0;
      const seen = new Set();
      while (qHead < queue.length && visited++ < 160 && found.length < 3) {
        const el = queue[qHead++];
        if (!isAltarElementVisible(api, el)) continue;
        tryCollectAltarChoice(readAltarNodeText(api, el), el, api, seen, found);
        const cFirst = r64(api, el + OFFSETS.UI.ChildrenFirst);
        const cLast = r64(api, el + OFFSETS.UI.ChildrenLast);
        if (isUserPtr(cFirst) && isUserPtr(cLast) && cLast > cFirst && (cLast - cFirst) % 8 === 0) {
          const cnt = Math.min(24, (cLast - cFirst) / 8);
          for (let c = 0; c < cnt; c++) {
            const ch = r64(api, cFirst + c * 8);
            if (isUserPtr(ch) && !visitedAddrs.has(ch)) {
              visitedAddrs.add(ch);
              queue.push(ch);
            }
          }
        }
      }
      _altarLastMissed = found.length === 0;
    } else {
      _altarPanelPtr = 0;
      _altarLastMissed = true;
    }
  } catch (_) {
    _altarPanelPtr = 0;
    _altarLastMissed = true;
  }
  _altarChoicesCache = found;
  return _altarChoicesCache;
}

function syncWeakAuraCapsules() {
  if (!currentSettings.syncWeakAuraCapsule || !_state.active) {
    clearExternalCapsule('chaos_ruin');
    clearExternalCapsule('chaos_fates');
    return;
  }
  const frac = Math.max(0, Math.min(1, _state.ruinStacks / Math.max(1, _state.maxRuin)));
  setExternalCapsule('chaos_ruin', {
    label: 'RUIN',
    value: `${_state.ruinStacks}/${_state.maxRuin}`,
    frac,
    tone: _state.shouldChicken ? 'crimson' : _state.ruinStacks >= 4 ? 'amber' : 'gold',
    warn: _state.shouldChicken || _state.ruinStacks >= 4,
    priority: 95,
    ttlMs: 3000,
  });
  if (_state.fateCount > 0 || _state.trialmasterActive || _state.round > 0) {
    setExternalCapsule('chaos_fates', {
      label: _state.trialmasterActive ? 'TRIALMASTER' : 'CHAOS',
      value: _state.trialmasterActive
        ? 'BOSS ACTIVE'
        : `R${_state.round || '?'} | ${Math.min(3, _state.fateCount)}/3 Fates`,
      frac: Math.min(1, _state.fateCount / 3),
      tone: _state.trialmasterActive ? 'crimson' : _state.fateCount >= 3 ? 'gold' : 'cyan',
      warn: _state.trialmasterActive,
      priority: 75,
      ttlMs: 3000,
    });
  } else {
    clearExternalCapsule('chaos_fates');
  }
}

function ensureAreaHook() {
  if (_areaUnsub) return;
  if (typeof POE2Cache.onAreaChange === 'function') {
    const unsub = POE2Cache.onAreaChange(() => {
      _lastScanAt = 0;
      _lastWarnedRuin = 0;
      _trialmasterToasted = false;
      _altarChoicesCache = [];
      _altarScanAt = 0;
      _altarPanelPtr = 0;
      _altarLastMissed = false;
      _soulCoreGuideCache = { carryingCore: false, cores: [], pedestals: [], target: null };
      _soulCoreScanAt = 0;
      _chaosHaulCache = null;
      _chaosHaulScanAt = 0;
      _hazardsSortCacheKey = '';
      _hazardsSortCacheRes = [];
      _state.active = false;
      _state.ruinStacks = 0;
      _state.shouldChicken = false;
      _state.dangerLevel = 'safe';
      _state.round = 0;
      _state.fateCount = 0;
      _state.hazards = [];
      _state.trialmasterActive = false;
      publishChaosTrialState(null);
      clearExternalCapsule('chaos_ruin');
      clearExternalCapsule('chaos_fates');
    });
    _areaUnsub = typeof unsub === 'function' ? unsub : () => {};
  }
}

function refreshChaosState(now = Date.now()) {
  if (now - _lastScanAt < SCAN_INTERVAL_MS) return;
  _lastScanAt = now;

  ensureAreaHook();
  const worldReady = isChaosWorldReadable();
  if (worldReady) {
    loadPlayerSettings();
  }
  const ruinThresh = syncSharedRuinThreshold();

  if (!currentSettings.enabled || !worldReady) {
    const wasActive = Boolean(_state && _state.active);
    _state = createEmptyChaosState();
    if (wasActive) publishChaosTrialState(null);
    syncWeakAuraCapsules();
    return;
  }

  const api = getPoe2Api();
  _state = evaluateChaosTrialState(api, {
    chickenAtRuin: ruinThresh,
    hazardRadius: currentSettings.hazardRadius,
    publish: true,
  });

  if (_state.active) {
    scanLiveAltarChoices(api, now);
    if (_state.ruinStacks < _lastWarnedRuin) {
      _lastWarnedRuin = _state.ruinStacks;
    }
    if (_state.ruinStacks > _lastWarnedRuin && _state.ruinStacks >= Math.max(3, currentSettings.chickenAtRuin - 1)) {
      _lastWarnedRuin = _state.ruinStacks;
      pushToast(
        'Trial of Chaos: RUIN',
        `Ruin ${_state.ruinStacks}/${_state.maxRuin}${_state.shouldChicken ? ' - CHICKEN GUARD ARMED!' : ''}`,
        _state.shouldChicken ? 'err' : 'warn',
        3.5
      );
    }
    if (_state.trialmasterActive && !_trialmasterToasted) {
      _trialmasterToasted = true;
      pushToast('Trialmaster Active', 'Pinnacle Chaos boss engaged!', 'gold', 4.0);
    }
  } else {
    _lastWarnedRuin = 0;
    _trialmasterToasted = false;
    _altarChoicesCache = [];
  }

  syncWeakAuraCapsules();
}

const _ctProjOut = { x: 0, y: 0, visible: false };
const _ctVecA = { x: 0, y: 0 };
const _ctVecB = { x: 0, y: 0 };

export function drawRuinHudBar(dl, st) {
  if (!dl || typeof ImGui === 'undefined') return;
  const barW = 248;
  const barH = 38;
  const slot = reserveHudSlot(ImGui, 'top_left', 'chaos_ruin_hud', barW, barH);
  const x0 = slot.x;
  const y0 = slot.y;
  const x1 = x0 + barW;
  const y1 = y0 + barH;

  const borderCol = st.shouldChicken
    ? u32(PALETTE.crimson)
    : st.ruinStacks >= 4
      ? u32(PALETTE.amber)
      : u32(PALETTE.gold);

  _ctVecA.x = x0;
  _ctVecA.y = y0;
  _ctVecB.x = x1;
  _ctVecB.y = y1;
  dl.addRectFilled(_ctVecA, _ctVecB, colorToU32(0.06, 0.06, 0.08, 0.9), 5);
  dl.addRect(_ctVecA, _ctVecB, borderCol, 5, 0, 1.5);

  const headerText = st.shouldChicken
    ? `RUIN ${st.ruinStacks}/${st.maxRuin} [CHICKEN!]`
    : `CHAOS RUIN ${st.ruinStacks}/${st.maxRuin} | R${st.round || '-'} | Fates ${Math.min(3, st.fateCount)}/3`;
  _ctVecA.x = x0 + 8;
  _ctVecA.y = y0 + 4;
  dl.addText(rawDrawText(headerText), _ctVecA, st.shouldChicken ? u32(PALETTE.crimson) : u32(PALETTE.goldBright));

  const maxPips = Math.max(1, st.maxRuin || MAX_RUIN_STACKS);
  const padX = 8;
  const gap = 4;
  const pipW = (barW - padX * 2 - gap * (maxPips - 1)) / maxPips;
  const pipY0 = y0 + 21;
  const pipY1 = y0 + 32;
  for (let i = 0; i < maxPips; i++) {
    const px0 = x0 + padX + i * (pipW + gap);
    const px1 = px0 + pipW;
    const filled = i < st.ruinStacks;
    const pipCol = !filled
      ? colorToU32(0.18, 0.18, 0.22, 0.85)
      : i >= 5
        ? u32(PALETTE.crimson)
        : i >= 3
          ? u32(PALETTE.amber)
          : u32(PALETTE.gold);
    _ctVecA.x = px0;
    _ctVecA.y = pipY0;
    _ctVecB.x = px1;
    _ctVecB.y = pipY1;
    dl.addRectFilled(_ctVecA, _ctVecB, pipCol, 2);
  }
}

const CHAOS_SOUL_CORE_ENT_RX = /SoulCore|Ultimatum.*Core|Chaos.*Core/i;
const CHAOS_PEDESTAL_ENT_RX =
  /Ultimatum.*(?:Pedestal|Socket|Receptacle|StoneAltar)|SoulCore.*(?:Pedestal|Socket|Receptacle|StoneAltar)|Chaos.*Pedestal|StoneAltar/i;
const CHAOS_CARRY_BUFF_RX = /soul_?core|ultimatum_?core|carrying_?core|chaos_?core/i;

export function scanChaosSoulCoreGuidance(api, player, now = Date.now(), force = false) {
  if (!api || !player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) {
    _soulCoreGuideCache = { carryingCore: false, cores: [], pedestals: [], target: null };
    return _soulCoreGuideCache;
  }
  if (!force && now >= _soulCoreScanAt && now - _soulCoreScanAt < 250) {
    return _soulCoreGuideCache;
  }
  _soulCoreScanAt = now;

  const buffs = Array.isArray(player.buffs) ? player.buffs : [];
  let carryingCore = false;
  for (let i = 0; i < buffs.length; i++) {
    const bName = String(buffs[i]?.name || buffs[i]?.id || '');
    if (bName && CHAOS_CARRY_BUFF_RX.test(bName)) {
      carryingCore = true;
      break;
    }
  }

  const seenIds = new Set();
  const cores = [];
  const pedestals = [];
  const probes = ['SoulCore', 'Pedestal', 'Socket', 'Ultimatum'];
  for (let pIdx = 0; pIdx < probes.length; pIdx++) {
    let list;
    try {
      list =
        POE2Cache.getEntities?.({
          nameContains: probes[pIdx],
          lightweight: true,
          includeTileEntities: true,
          maxDistance: 240,
        }) || null;
    } catch (_) {
      list = null;
    }
    if (!Array.isArray(list)) continue;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e || e.isTargetable === false || e.chestIsOpened === true) continue;
      if (!Number.isFinite(e.gridX) || !Number.isFinite(e.gridY)) continue;
      const eid = e.id || `${Math.round(e.gridX)},${Math.round(e.gridY)}`;
      if (seenIds.has(eid)) continue;
      const hay = `${e.baseEntityPath || ''} ${e.path || ''} ${e.name || ''} ${e.renderName || ''}`;
      if (CHAOS_PEDESTAL_ENT_RX.test(hay)) {
        seenIds.add(eid);
        pedestals.push({
          id: eid,
          kind: 'pedestal',
          gridX: e.gridX,
          gridY: e.gridY,
          worldX: Number.isFinite(e.worldX) && e.worldX !== 0 ? e.worldX : e.gridX * (250 / 23),
          worldY: Number.isFinite(e.worldY) && e.worldY !== 0 ? e.worldY : e.gridY * (250 / 23),
          worldZ: Number.isFinite(e.worldZ) ? e.worldZ : Number(player.worldZ) || 0,
          dist: Math.hypot(e.gridX - player.gridX, e.gridY - player.gridY),
        });
      } else if (
        CHAOS_SOUL_CORE_ENT_RX.test(hay) &&
        e.entityType !== 'Item' &&
        e.entityType !== 'WorldItem' &&
        !entityHasWorldItem(e)
      ) {
        seenIds.add(eid);
        cores.push({
          id: eid,
          kind: 'core',
          gridX: e.gridX,
          gridY: e.gridY,
          worldX: Number.isFinite(e.worldX) && e.worldX !== 0 ? e.worldX : e.gridX * (250 / 23),
          worldY: Number.isFinite(e.worldY) && e.worldY !== 0 ? e.worldY : e.gridY * (250 / 23),
          worldZ: Number.isFinite(e.worldZ) ? e.worldZ : Number(player.worldZ) || 0,
          dist: Math.hypot(e.gridX - player.gridX, e.gridY - player.gridY),
        });
      }
    }
  }
  cores.sort((a, b) => a.dist - b.dist);
  pedestals.sort((a, b) => a.dist - b.dist);
  const target = carryingCore ? pedestals[0] || null : cores[0] || pedestals[0] || null;
  _soulCoreGuideCache = { carryingCore, cores, pedestals, target };
  return _soulCoreGuideCache;
}

export function drawAltarCardOverlays(dl, api, choices = _altarChoicesCache, profileOverride = null) {
  if (!dl || !api || typeof api.getUiElementRectByAddress !== 'function') return 0;
  if (!Array.isArray(choices) || choices.length === 0) return 0;
  const ranked = getCachedAltarRanking(choices, profileOverride);
  if (!Array.isArray(ranked) || ranked.length === 0) return 0;

  let painted = 0;
  for (let i = 0; i < choices.length; i++) {
    const ch = choices[i];
    if (!ch || !isUserPtr(ch.cardAddr)) continue;
    let rank = 0;
    for (let r = 0; r < ranked.length; r++) {
      if (ranked[r].name === ch.name) {
        rank = r + 1;
        break;
      }
    }
    if (!rank) continue;
    const rec = ranked[rank - 1];
    let rect;
    try {
      rect = api.getUiElementRectByAddress(ch.cardAddr);
    } catch (_) {
      rect = null;
    }
    if (!rect || rect.isVisible === false || !(rect.width > 20) || !(rect.height > 20)) continue;

    const riskScore = Number(rec.score ?? rec.riskScore ?? 0);
    const col =
      rank === 1
        ? riskScore >= 75
          ? u32(PALETTE.amber)
          : u32(PALETTE.emerald)
        : rank === 2
          ? u32(PALETTE.amber)
          : u32(PALETTE.crimson);
    const verdict =
      rank === 1
        ? riskScore >= 75
          ? '#1 LEAST BAD'
          : '#1 SAFEST'
        : rank === 2
          ? '#2 CAUTION'
          : rec.appliesRuin
            ? '#3 RUIN AVOID'
            : '#3 AVOID';

    _ctVecA.x = rect.x;
    _ctVecA.y = rect.y;
    _ctVecB.x = rect.x + rect.width;
    _ctVecB.y = rect.y + rect.height;
    if (typeof dl.addRect === 'function') {
      dl.addRect(_ctVecA, _ctVecB, col, 6, 0, rank === 1 ? 3.0 : 2.2);
    }

    const bannerH = 22;
    const by0 = Math.max(4, rect.y - bannerH - 4);
    _ctVecA.x = rect.x;
    _ctVecA.y = by0;
    _ctVecB.x = rect.x + Math.max(rect.width, 130);
    _ctVecB.y = by0 + bannerH;
    dl.addRectFilled(_ctVecA, _ctVecB, colorToU32(0.05, 0.05, 0.08, 0.92), 4);
    if (typeof dl.addRect === 'function') {
      dl.addRect(_ctVecA, _ctVecB, col, 4, 0, 1.5);
    }
    const label = `${verdict} | Risk ${Math.round(riskScore)} | T${ch.tier || 1}`;
    _ctVecA.x = rect.x + 7;
    _ctVecA.y = by0 + 4;
    dl.addText(rawDrawText(label), _ctVecA, col);
    painted++;
  }
  return painted;
}

const _ctProjPlayer = { x: 0, y: 0, visible: false };
const _ctProjTarget = { x: 0, y: 0, visible: false };

function projectChaosWorldPt(api, wx, wy, wz, canFastProj, hasProjMatrix, out = _ctProjOut) {
  if (canFastProj && hasProjMatrix) {
    return POE2Cache.projectWorldToScreen(wx, wy, wz, out);
  }
  if (typeof api.worldToScreen === 'function') {
    try {
      return api.worldToScreen(wx, wy, wz);
    } catch (_) {
      return null;
    }
  }
  return null;
}

function drawSoulCoreGuidance(dl, api, player, now, canFastProj, hasProjMatrix) {
  if (currentSettings.drawSoulCoreGuide === false || !player) return;
  const guide = scanChaosSoulCoreGuidance(api, player, now, false);
  if (!guide || (!guide.cores.length && !guide.pedestals.length)) return;

  const pWx = Number.isFinite(player.worldX) && player.worldX !== 0 ? player.worldX : player.gridX * (250 / 23);
  const pWy = Number.isFinite(player.worldY) && player.worldY !== 0 ? player.worldY : player.gridY * (250 / 23);
  const pWz = Number(player.worldZ) || 0;
  const pScr = projectChaosWorldPt(api, pWx, pWy, pWz, canFastProj, hasProjMatrix, _ctProjPlayer);

  const drawNode = (node, col, label) => {
    const scr = projectChaosWorldPt(api, node.worldX, node.worldY, node.worldZ, canFastProj, hasProjMatrix);
    if (!scr || !scr.visible || !Number.isFinite(scr.x) || !Number.isFinite(scr.y)) return null;
    if (typeof dl.addNgonFilled === 'function') {
      dl.addNgonFilled(scr, 11, colorToU32(0.06, 0.08, 0.12, 0.85), 4);
      if (typeof dl.addNgon === 'function') dl.addNgon(scr, 11, col, 4, 2.2);
    } else {
      dl.addCircle(scr, 11, col, 12, 2.2);
    }
    _ctVecA.x = scr.x - label.length * 3.1;
    _ctVecA.y = scr.y - 24;
    dl.addText(rawDrawText(label), _ctVecA, col);
    return scr;
  };

  for (let i = 0; i < guide.cores.length && i < 3; i++) {
    drawNode(guide.cores[i], u32(PALETTE.goldBright), `SOUL CORE (${Math.round(guide.cores[i].dist)}u)`);
  }
  for (let i = 0; i < guide.pedestals.length && i < 3; i++) {
    const lbl = guide.carryingCore ? 'DEPOSIT CORE HERE' : `PEDESTAL (${Math.round(guide.pedestals[i].dist)}u)`;
    drawNode(guide.pedestals[i], u32(PALETTE.emerald), lbl);
  }
  if (guide.target && pScr && pScr.visible) {
    const tScr = projectChaosWorldPt(
      api,
      guide.target.worldX,
      guide.target.worldY,
      guide.target.worldZ,
      canFastProj,
      hasProjMatrix,
      _ctProjTarget
    );
    if (tScr && tScr.visible && typeof dl.addLine === 'function') {
      const lineCol = guide.carryingCore ? u32(PALETTE.emerald) : u32(PALETTE.goldBright);
      dl.addLine(pScr, tScr, lineCol, 2.2);
    }
  }
}

function drawWorldOverlays(player) {
  if (!currentSettings.drawOverlay) return;
  const dl = typeof ImGui.getBackgroundDrawList === 'function' ? ImGui.getBackgroundDrawList() : null;
  if (!dl) return;

  if (currentSettings.drawRuinHud) {
    drawRuinHudBar(dl, _state);
  }

  const api = getPoe2Api();
  if (!api || !isInGameMemorySafe(api)) return;

  if (currentSettings.drawAltarCardOverlay !== false && _altarChoicesCache.length > 0) {
    drawAltarCardOverlays(dl, api, _altarChoicesCache);
  }

  const hasProjMatrix =
    typeof POE2Cache.getVerifiedProjectionMatrix === 'function' && Boolean(POE2Cache.getVerifiedProjectionMatrix());
  const canFastProj = typeof POE2Cache.projectWorldToScreen === 'function';
  if (typeof api.worldToScreen === 'function' || (canFastProj && hasProjMatrix)) {
    drawSoulCoreGuidance(dl, api, player, Date.now(), canFastProj, hasProjMatrix);
  }

  if (
    !currentSettings.drawHazardMarkers ||
    (typeof api.worldToScreen !== 'function' && !(canFastProj && hasProjMatrix))
  ) {
    return;
  }

  const playerZ = Number(player?.worldZ) || 0;
  const nowSec = typeof ImGui.getTime === 'function' ? ImGui.getTime() : Date.now() * 0.001;
  const pulse = 0.5 + 0.5 * Math.sin(nowSec * 7.0);
  for (let i = 0; i < _state.hazards.length; i++) {
    const h = _state.hazards[i];
    if (!h) continue;
    const hasWorld =
      h.worldX !== null &&
      h.worldY !== null &&
      Number.isFinite(h.worldX) &&
      Number.isFinite(h.worldY) &&
      (h.worldX !== 0 || h.worldY !== 0);
    const hasGrid = Number.isFinite(h.gridX) && Number.isFinite(h.gridY);
    if (!hasWorld && !hasGrid) continue;
    const wx = hasWorld ? h.worldX : h.gridX * (250 / 23);
    const wy = hasWorld ? h.worldY : h.gridY * (250 / 23);
    const wz = h.worldZ !== null && Number.isFinite(h.worldZ) && h.worldZ !== 0 ? Number(h.worldZ) : playerZ;
    let scr = null;
    if (canFastProj && hasProjMatrix) {
      scr = POE2Cache.projectWorldToScreen(wx, wy, wz, _ctProjOut);
    } else if (typeof api.worldToScreen === 'function') {
      try {
        scr = api.worldToScreen(wx, wy, wz);
      } catch (_) {
        scr = null;
      }
    }
    if (!scr || !scr.visible || !Number.isFinite(scr.x) || !Number.isFinite(scr.y)) continue;

    let col = u32(PALETTE.amber);
    let radius = 20;
    let tag = String(h.label || h.kind || 'HAZARD').toUpperCase();

    if (h.appliesRuin || h.kind === 'stalking_shade') {
      col = u32(PALETTE.crimson);
      radius = 24 + pulse * 4;
      tag = `${tag} [RUIN]`;
      dl.addCircle(
        scr,
        radius + 6,
        colorToU32(PALETTE.crimson[0], PALETTE.crimson[1], PALETTE.crimson[2], 0.55),
        20,
        1.8
      );
    } else if (h.kind === 'impending_doom') {
      col = colorToU32(0.85, 0.25, 0.95, 0.95);
      radius = 28 + pulse * 5;
    } else if (h.kind === 'petrification_statue' || h.kind === 'petrification_statues') {
      col = u32(PALETTE.cyan);
      radius = 22;
    }

    dl.addCircle(scr, radius, col, 20, 2.4);
    _ctVecA.x = scr.x - tag.length * 3.2;
    _ctVecA.y = scr.y - radius - 14;
    dl.addText(rawDrawText(tag), _ctVecA, col);
  }
}

function onTick() {
  if (POE2Cache.inLoadingTransition) return;
  const api = getPoe2Api();
  if (api && !isInGameMemorySafe(api)) return;
  const areaInfo = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  if (areaInfo && (areaInfo.isLoaded === false || areaInfo.isValid === false)) return;
  refreshChaosState(Date.now());
}

function onDraw() {
  if (!currentSettings.enabled || POE2Cache.inLoadingTransition) return;
  const api = getPoe2Api();
  if (api && !isInGameMemorySafe(api)) return;
  const areaInfo = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  if (areaInfo && (areaInfo.isLoaded === false || areaInfo.isValid === false)) return;

  const now = Date.now();
  if (now - _lastScanAt >= SCAN_INTERVAL_MS) {
    refreshChaosState(now);
  }
  if (!_state.active) return;

  const player = POE2Cache.getLocalPlayer();
  drawWorldOverlays(player);
}

function drawChaosRoomStepperBand(dl, origin, pMax, width, curRound, fates, trialmasterActive, pulse) {
  const padX = 22;
  const stepY = origin.y + 34;
  const railSpan = Math.max(120, width - padX * 2 - 72);
  const stepGap = railSpan / (MAX_CHAOS_ROOMS - 1);

  const headerTitle = fitTextToWidth(
    ImGui,
    trialmasterActive ? '10-ROOM STEPPER | TRIALMASTER ACTIVE' : `10-ROOM INSCRIBED STEPPER (R${curRound || '-'}/10)`,
    Math.max(80, width - 86)
  );
  dl.addText(
    rawDrawText(headerTitle),
    { x: origin.x + 10, y: origin.y + 6 },
    trialmasterActive ? u32(PALETTE.crimson) : u32(PALETTE.goldBright)
  );
  dl.addText(
    rawDrawText(`FATES ${fates}/3`),
    { x: pMax.x - 68, y: origin.y + 6 },
    fates >= 3 ? u32(PALETTE.emerald) : u32(PALETTE.gold)
  );

  const railStart = { x: origin.x + padX, y: stepY };
  const railEnd = { x: origin.x + padX + railSpan, y: stepY };
  dl.addLine(railStart, railEnd, colorToU32(PALETTE.border[0], PALETTE.border[1], PALETTE.border[2], 0.6), 2.0);
  if (curRound > 1) {
    dl.addLine(railStart, { x: origin.x + padX + (curRound - 1) * stepGap, y: stepY }, u32(PALETTE.emerald), 2.6);
  }

  for (let r = 1; r <= MAX_CHAOS_ROOMS; r++) {
    const cx = origin.x + padX + (r - 1) * stepGap;
    const pt = { x: cx, y: stepY };
    const isBossRoom = r === 4 || r === 7 || r === 10;
    const isDone = curRound > r;
    const isCur = curRound === r;
    const rad = isBossRoom ? 8.5 : 6.2;

    if (isCur) {
      dl.addCircle(
        pt,
        rad + 3 + pulse * 2.5,
        colorToU32(PALETTE.goldBright[0], PALETTE.goldBright[1], PALETTE.goldBright[2], 0.8),
        16,
        1.8
      );
    }

    const fill = isDone
      ? u32(PALETTE.emerald)
      : isCur
        ? u32(PALETTE.goldBright)
        : isBossRoom
          ? colorToU32(PALETTE.amber[0], PALETTE.amber[1], PALETTE.amber[2], 0.45)
          : colorToU32(PALETTE.bgElevated[0], PALETTE.bgElevated[1], PALETTE.bgElevated[2], 0.95);
    const rim = isCur ? u32(PALETTE.textPrimary) : isDone ? u32(PALETTE.emerald) : u32(PALETTE.goldDim);

    if (r === 10) {
      drawVectorIcon(dl, 'boss', pt, rad, isDone || isCur ? u32(PALETTE.crimson) : u32(PALETTE.gold));
    } else if (isBossRoom && typeof dl.addNgonFilled === 'function') {
      dl.addNgonFilled(pt, rad, fill, 4);
      if (typeof dl.addNgon === 'function') dl.addNgon(pt, rad, rim, 4, 1.4);
    } else {
      dl.addCircleFilled(pt, rad, fill, 12);
      dl.addCircle(pt, rad, rim, 12, 1.2);
    }
    dl.addText(
      rawDrawText(`${r}`),
      { x: cx - (r >= 10 ? 6 : 3), y: stepY + rad + 2 },
      isCur ? u32(PALETTE.goldBright) : isDone ? u32(PALETTE.emerald) : u32(PALETTE.textMuted)
    );
  }

  for (let f = 0; f < 3; f++) {
    const fx = pMax.x - 56 + f * 18;
    drawVectorIcon(dl, 'chaos', { x: fx, y: stepY }, 6.5, f < fates ? u32(PALETTE.goldBright) : u32(PALETTE.border));
  }
}

function drawChaosRuinPipsBand(dl, origin, pMax, width, divY, ruinStacks, chickenAt, shouldChicken) {
  dl.addLine(
    { x: origin.x + 10, y: divY },
    { x: pMax.x - 10, y: divY },
    colorToU32(PALETTE.border[0], PALETTE.border[1], PALETTE.border[2], 0.45),
    1.0
  );
  const ruinHdr = fitTextToWidth(
    ImGui,
    `7-PIP RUIN TIMELINE (${ruinStacks}/${MAX_RUIN_STACKS} | Chicken Guard @ ${chickenAt})`,
    Math.max(100, width - 20)
  );
  dl.addText(
    rawDrawText(ruinHdr),
    { x: origin.x + 10, y: divY + 5 },
    shouldChicken ? u32(PALETTE.crimson) : u32(PALETTE.textSecondary)
  );

  const pipPadX = 12;
  const pipGap = 6;
  const pipW = (width - pipPadX * 2 - pipGap * (MAX_RUIN_STACKS - 1)) / MAX_RUIN_STACKS;
  const pipY0 = divY + 23;
  const pipY1 = pMax.y - 10;

  for (let i = 0; i < MAX_RUIN_STACKS; i++) {
    const px0 = origin.x + pipPadX + i * (pipW + pipGap);
    const px1 = px0 + pipW;
    const pipNum = i + 1;
    const filled = pipNum <= ruinStacks;
    const isChickenStart = pipNum === chickenAt;
    const isFatalPip = pipNum === MAX_RUIN_STACKS;

    const bgCol = !filled
      ? colorToU32(0.14, 0.14, 0.18, 0.9)
      : pipNum >= chickenAt
        ? u32(PALETTE.crimson)
        : pipNum >= 4
          ? u32(PALETTE.amber)
          : u32(PALETTE.gold);

    dl.addRectFilled({ x: px0, y: pipY0 }, { x: px1, y: pipY1 }, bgCol, 3);
    if (typeof dl.addRect === 'function') {
      dl.addRect(
        { x: px0, y: pipY0 },
        { x: px1, y: pipY1 },
        pipNum >= chickenAt
          ? colorToU32(PALETTE.crimson[0], PALETTE.crimson[1], PALETTE.crimson[2], 0.85)
          : u32(PALETTE.border),
        3,
        0,
        isChickenStart ? 1.8 : 1.0
      );
    }

    if (isChickenStart) {
      dl.addLine({ x: px0 - 3, y: pipY0 - 4 }, { x: px0 - 3, y: pipY1 + 3 }, u32(PALETTE.crimson), 2.0);
    }

    const lbl = isFatalPip
      ? pipW < 58
        ? '7!'
        : '7 FAIL'
      : isChickenStart
        ? pipW < 58
          ? 'EXIT'
          : `${pipNum} EXIT`
        : `${pipNum}`;
    dl.addText(
      rawDrawText(lbl),
      { x: px0 + 4, y: pipY0 + Math.max(1, (pipY1 - pipY0 - 13) * 0.5) },
      filled ? colorToU32(PALETTE.bgObsidian) : u32(PALETTE.textSecondary)
    );
  }
}

export function drawChaosTrialTimelineCanvas(st = _state, opts = {}) {
  if (typeof ImGui === 'undefined' || !ImGui) return { rendered: false };
  const dl = typeof ImGui.getWindowDrawList === 'function' ? ImGui.getWindowDrawList() : null;
  if (!dl || typeof ImGui.getCursorScreenPos !== 'function') return { rendered: false };

  const effW = getEffectiveAvailWidth(ImGui, 520);
  const width = Math.max(260, Number(opts.width) || effW || 520);
  const height = Math.max(108, Number(opts.height) || 118);
  const origin = ImGui.getCursorScreenPos();
  const pMax = { x: origin.x + width, y: origin.y + height };

  safeDummy(ImGui, width, height);

  const nowSec = typeof ImGui.getTime === 'function' ? ImGui.getTime() : Date.now() * 0.001;
  const pulse = 0.5 + 0.5 * Math.sin(nowSec * 5.0);
  const curRound = Math.max(0, Math.min(MAX_CHAOS_ROOMS, Number(st?.round) || 0));
  const ruinStacks = Math.max(0, Math.min(MAX_RUIN_STACKS, Number(st?.ruinStacks) || 0));
  const chickenAt = Math.max(
    1,
    Math.min(MAX_RUIN_STACKS, Number(opts.chickenAtRuin ?? currentSettings.chickenAtRuin) || 5)
  );
  const fates = Math.max(0, Math.min(3, Number(st?.fateCount) || 0));

  dl.addRectFilled(origin, pMax, colorToU32(PALETTE.bgWell[0], PALETTE.bgWell[1], PALETTE.bgWell[2], 0.96), 6);
  if (typeof dl.addRect === 'function') {
    const borderCol = st?.shouldChicken
      ? u32(PALETTE.crimson)
      : st?.trialmasterActive
        ? u32(PALETTE.goldBright)
        : colorToU32(PALETTE.goldDim[0], PALETTE.goldDim[1], PALETTE.goldDim[2], 0.65);
    dl.addRect(origin, pMax, borderCol, 6, 0, st?.shouldChicken ? 1.8 : 1.2);
  }

  const clipped = typeof dl.pushClipRect === 'function' && typeof dl.popClipRect === 'function';
  if (clipped) dl.pushClipRect(origin, pMax, true);
  try {
    drawChaosRoomStepperBand(dl, origin, pMax, width, curRound, fates, Boolean(st?.trialmasterActive), pulse);
    drawChaosRuinPipsBand(dl, origin, pMax, width, origin.y + 62, ruinStacks, chickenAt, Boolean(st?.shouldChicken));
  } finally {
    if (clipped) dl.popClipRect();
  }

  return { rendered: true, round: curRound, ruinStacks, chickenAt, fates };
}

function drawLiveTrialTab() {
  withCard(
    ImGui,
    'ct_timeline_card',
    {
      title: '10-Room Stepper & 7-Pip Ruin Timeline',
      subtitle: _state.trialmasterActive ? 'TRIALMASTER ENGAGED' : 'Shared Chicken Guard Active',
      tone: _state.shouldChicken ? 'err' : 'gold',
    },
    () => {
      drawChaosTrialTimelineCanvas(_state);
    }
  );

  ImGui.spacing();

  const fates = Math.min(3, _state.fateCount);
  const haul = getCachedChaosBagHaul();
  infoCard(
    ImGui,
    'Trial & 3-Fate Pinnacle Telemetry',
    [
      [
        'Danger Level',
        _state.dangerLevel.toUpperCase(),
        _state.dangerLevel === 'critical' ? 'err' : _state.dangerLevel === 'high' ? 'warn' : 'ok',
      ],
      [
        'Shared Chicken Guard',
        `${currentSettings.chickenAtRuin} / ${MAX_RUIN_STACKS} Ruin (synced -> chicken.js)`,
        _state.shouldChicken ? 'err' : 'ok',
      ],
      [
        'Inscribed Fates Held',
        `${fates} / 3 (${fates >= 3 ? 'TRIALMASTER DOOR READY' : `need ${3 - fates} more`})`,
        fates >= 3 ? 'ok' : 'gold',
      ],
      [
        'Bag Soul Core / Fate EV',
        haul.summaryText,
        haul.totalChaos >= 50 ? 'gold' : haul.soulCoreCount + haul.fateCount > 0 ? 'ok' : 'muted',
      ],
      [
        'Trialmaster Boss',
        _state.trialmasterActive ? 'ACTIVE' : 'Not Engaged',
        _state.trialmasterActive ? 'err' : 'muted',
      ],
    ],
    { id: 'ct_status_info', tone: 'gold' }
  );

  ImGui.spacing();

  withAccordion(
    ImGui,
    'ct_haz_acc',
    'Nearby Chaos Hazards (Stalking Shade / Doom / Petrify)',
    { defaultOpen: true, tone: 'crimson', icon: 'warning', badge: `${_state.hazards.length}` },
    () => {
      if (_state.hazards.length === 0) {
        uiEmptyState(
          ImGui,
          'No Active Chaos Hazards In Range',
          'Stalking Shades, Impending Doom rings & Petrification Statues appear here live.',
          {
            icon: 'chaos',
            height: 82,
          }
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
      withTable(ImGui, 'CtHazTbl', 3, tblFlags, 0, 155, () => {
        const sorter = uiSortableTableHeader(ImGui, 'ct_haz_sort', [
          { id: 'label', label: 'Hazard', flags: colStretch, width: 1.2 },
          { id: 'danger', label: 'Risk', flags: colFixed, width: 102 },
          { id: 'coords', label: 'Coords', flags: colFixed, width: 76, sortable: false },
        ]);
        const hazKey = `${_lastScanAt}|${_state.hazards.length}|${sorter.colId}|${sorter.asc ? 1 : 0}`;
        let sorted = _hazardsSortCacheRes;
        if (_hazardsSortCacheKey !== hazKey) {
          sorted = sorter.sort(_state.hazards, {
            label: (h) => h.label || h.kind || 'Hazard',
            danger: (h) => (h.appliesRuin ? 999 : Number(h.danger) || 0),
          });
          _hazardsSortCacheKey = hazKey;
          _hazardsSortCacheRes = sorted;
        }

        for (let i = 0; i < sorted.length; i++) {
          const h = sorted[i];
          ImGui.tableNextRow();
          ImGui.tableNextColumn();
          ImGui.text(escImGui(h.label || h.kind || 'Hazard'));
          ImGui.tableNextColumn();
          const dangerNum = Number(h.danger);
          const sevLabel = h.appliesRuin
            ? 'APPLIES RUIN'
            : Number.isFinite(dangerNum)
              ? dangerNum >= 85
                ? `FATAL (${dangerNum})`
                : dangerNum >= 70
                  ? `HIGH (${dangerNum})`
                  : `MED (${dangerNum})`
              : String(h.severity || 'HIGH').toUpperCase();
          const sevTone =
            h.appliesRuin || (Number.isFinite(dangerNum) && dangerNum >= 85)
              ? 'err'
              : Number.isFinite(dangerNum) && dangerNum >= 70
                ? 'warn'
                : 'info';
          statusBadge(ImGui, sevLabel, sevTone);
          ImGui.tableNextColumn();
          ImGui.textDisabled(`(${Math.round(h.gridX || 0)}, ${Math.round(h.gridY || 0)})`);
        }
      });
    }
  );
}

function drawTribulationRankerTab() {
  const mvCatalogSearch = getPersistentMV(ImGui, 'chaos:catSearch', '');
  const curProf = buildCurrentProfile();

  withCard(ImGui, 'ct_build_prof', { title: 'Build Vulnerability Profile', tone: 'cyan' }, () => {
    uiPresetStrip(ImGui, 'ct_build_presets', CHAOS_BUILD_PRESETS, _activePresetId, {
      label: '1-Click Build Presets:',
      onSelect: (id) => applyChaosBuildPreset(id),
    });
    uiHelpMarker(ImGui, 'Auto-Detect reads CI, ES, Low Chaos Res, and Minion traits from your live character.', {
      sameLine: true,
      tone: 'cyan',
    });

    ImGui.spacing();

    const flagState = {
      buildMelee: Boolean(curProf.isMelee),
      buildLowMobility: Boolean(curProf.isLowMobility),
      buildEsBuild: Boolean(curProf.isES),
      buildCI: Boolean(curProf.isCI),
      buildMoM: Boolean(curProf.isMoM),
      buildArmour: Boolean(curProf.isArmour),
      buildEvasion: Boolean(curProf.isEvasion),
      buildLowChaosRes: Boolean(curProf.isLowChaosRes),
      buildMinion: Boolean(curProf.isMinion),
    };
    const chips = [
      { id: 'buildMelee', label: 'Melee', tone: 'amber' },
      { id: 'buildLowMobility', label: 'Low Mobility', tone: 'amber' },
      { id: 'buildEsBuild', label: 'Energy Shield', tone: 'cyan' },
      { id: 'buildCI', label: 'CI', tone: 'ok' },
      { id: 'buildMoM', label: 'MoM', tone: 'crimson' },
      { id: 'buildArmour', label: 'Armour', tone: 'gold' },
      { id: 'buildEvasion', label: 'Evasion', tone: 'emerald' },
      {
        id: 'buildLowChaosRes',
        label: 'Low Chaos Res',
        tone: 'crimson',
        disabled: flagState.buildCI,
        tooltip: 'Auto-suppressed when Chaos Inoculation (CI) is active',
      },
      {
        id: 'buildMinion',
        label: 'Minion',
        tone: 'gold',
        tooltip: 'Minion / Summoner build (penalizes AoE/Miasma, reduces Ruin hits)',
      },
    ];
    const res = uiChipGroup(ImGui, 'ct_build_chips', chips, flagState, { multi: true });
    if (res.changed && res.toggledId) {
      const k = res.toggledId;
      const nextVal = Boolean(flagState[k]);
      const patch = { ...flagState, autoSyncBuildProfile: false, [k]: nextVal };
      if (k === 'buildLowMobility') {
        patch.buildStationary = false;
        patch.buildLowMoveSpeed = false;
      }
      if (k === 'buildCI' && nextVal) {
        patch.buildLowChaosRes = false;
      }
      Object.assign(currentSettings, patch);
      Settings.setMultiple(PLUGIN_NAME, patch);
      if (k === 'buildCI' || k === 'buildEsBuild' || k === 'buildLowChaosRes' || k === 'buildMinion') {
        patchSharedHazardOverrides(
          {
            buildCI: Boolean(patch.buildCI),
            buildEsBuild: Boolean(patch.buildEsBuild),
            buildLowChaosRes: Boolean(patch.buildLowChaosRes),
            buildMinion: Boolean(patch.buildMinion),
          },
          { mode: 'custom', presetId: 'custom' }
        );
      }
      _activePresetId = '';
      invalidateRankerCaches();
    }
  });

  ImGui.spacing();

  withCard(
    ImGui,
    'ct_card_cmp',
    { title: '3-Choice Tribulation Card Risk Ranker (Safest First)', tone: 'gold' },
    () => {
      if (_altarChoicesCache.length > 0) {
        statusBadge(ImGui, `LIVE ALTAR: ${_altarChoicesCache.length} DETECTED`, 'ok');
        ImGui.sameLine();
        if (uiButton(ImGui, 'Apply Detected##ct_apply_live', { variant: 'primary', tone: 'emerald', compact: true })) {
          for (let s = 0; s < Math.min(3, _altarChoicesCache.length); s++) {
            _offerSlots[s].name = _altarChoicesCache[s].name;
            _offerSlots[s].tier = _altarChoicesCache[s].tier || 1;
          }
          invalidateRankerCaches();
        }
        ImGui.spacing();
      }

      const choiceComboW = Math.max(120, Math.min(235, Math.round(getEffectiveAvailWidth(ImGui, 340) - 125)));
      for (let s = 0; s < _offerSlots.length; s++) {
        const slot = _offerSlots[s];
        ImGui.setNextItemWidth(choiceComboW);
        withCombo(ImGui, `Choice #${s + 1}##ct_ch_${s}`, slot.name, ImGui.ComboFlags?.None ?? 0, () => {
          for (let i = 0; i < TRIBULATION_NAMES.length; i++) {
            const nm = TRIBULATION_NAMES[i];
            if (ImGui.selectable(`${rawDrawText(nm)}##ct_opt_${s}_${i}`, slot.name === nm)) {
              slot.name = nm;
              invalidateRankerCaches();
            }
          }
        });
        ImGui.sameLine();
        if (
          uiButton(ImGui, `T${slot.tier}##ct_tier_${s}`, {
            variant: 'secondary',
            tone: 'gold',
            compact: true,
            width: 38,
          })
        ) {
          slot.tier = (slot.tier % 3) + 1;
          invalidateRankerCaches();
        }
      }

      const ranked = getCachedOfferRanking(_offerSlots, curProf);
      gradientDivider(ImGui, { tone: 'gold', spacingY: 4 });

      const ctRankFlags =
        (ImGui.TableFlags?.BordersInnerH ?? 128) |
        (ImGui.TableFlags?.RowBg ?? 64) |
        (ImGui.TableFlags?.NoSavedSettings ?? 16) |
        (ImGui.TableFlags?.SizingStretchProp ?? 24576);
      const colFixed = ImGui.TableColumnFlags?.WidthFixed ?? 16;
      const colStretch = ImGui.TableColumnFlags?.WidthStretch ?? 8;
      withTable(ImGui, 'CtRankTbl', 4, ctRankFlags, 0, 0, () => {
        ImGui.tableSetupColumn('Rank', colFixed, 58);
        ImGui.tableSetupColumn('Tribulation', colStretch, 1.1);
        ImGui.tableSetupColumn('Verdict', colFixed, 76);
        ImGui.tableSetupColumn('Reasoning', colStretch, 1.35);
        ImGui.tableHeadersRow();

        for (let i = 0; i < ranked.length; i++) {
          const r = ranked[i];
          const tierNum = r.tier != null ? r.tier : 1;
          const tone = r.verdict === 'PICK' ? 'ok' : r.verdict === 'CAUTION' ? 'warn' : 'err';
          ImGui.tableNextRow();
          ImGui.tableNextColumn();
          ImGui.textColored(i === 0 ? PALETTE.emerald : PALETTE.textMuted, `#${i + 1} (${r.score})`);
          ImGui.tableNextColumn();
          uiWrappedText(ImGui, `${r.name} T${tierNum}${r.appliesRuin ? ' [RUIN]' : ''}`, PALETTE.textPrimary);
          ImGui.tableNextColumn();
          statusBadge(ImGui, r.verdict, tone);
          ImGui.tableNextColumn();
          ImGui.textWrapped(escImGui(r.reason));
        }
      });
    }
  );

  ImGui.spacing();

  withAccordion(
    ImGui,
    'ct_all_cat_acc',
    `Full Tribulation Risk Catalog (${TRIBULATION_NAMES.length})`,
    { defaultOpen: false, tone: 'cyan' },
    () => {
      uiSearchBox(ImGui, '##ct_cat_q', mvCatalogSearch, 'Filter tribulations by name or tag...', { tone: 'gold' });
      const allRanked = getCachedCatalogRanking(String(mvCatalogSearch.value || ''), curProf);
      const tblFlags =
        (ImGui.TableFlags?.BordersInnerH ?? 128) |
        (ImGui.TableFlags?.RowBg ?? 64) |
        (ImGui.TableFlags?.NoSavedSettings ?? 16) |
        (ImGui.TableFlags?.ScrollY ?? 33554432) |
        (ImGui.TableFlags?.SizingStretchProp ?? 24576);
      const colFixed = ImGui.TableColumnFlags?.WidthFixed ?? 16;
      const colStretch = ImGui.TableColumnFlags?.WidthStretch ?? 8;
      withTable(ImGui, 'CtCatalogTbl', 4, tblFlags, 0, 175, () => {
        const sorter = uiSortableTableHeader(ImGui, 'ct_cat_sort', [
          { id: 'score', label: 'Score', flags: colFixed, width: 52 },
          { id: 'name', label: 'Name', flags: colStretch, width: 1.05 },
          { id: 'verdict', label: 'Verdict', flags: colFixed, width: 76 },
          { id: 'notes', label: 'Notes', flags: colStretch, width: 1.35, sortable: false },
        ]);
        const sortKey = `${_catalogRankCacheKey}|${sorter.colId}|${sorter.asc ? 1 : 0}`;
        let sorted = _catalogSortCacheRes;
        if (_catalogSortCacheKey !== sortKey) {
          sorted = sorter.sort(allRanked, {
            score: (r) => r.score,
            name: (r) => r.name,
            verdict: (r) => r.verdict,
          });
          _catalogSortCacheKey = sortKey;
          _catalogSortCacheRes = sorted;
        }
        for (let i = 0; i < sorted.length; i++) {
          const r = sorted[i];
          const tone = r.verdict === 'PICK' ? 'ok' : r.verdict === 'CAUTION' ? 'warn' : 'err';
          ImGui.tableNextRow();
          ImGui.tableNextColumn();
          ImGui.text(String(r.score));
          ImGui.tableNextColumn();
          uiWrappedText(ImGui, `${r.name}${r.appliesRuin ? ' [RUIN]' : ''}`, PALETTE.textPrimary);
          ImGui.tableNextColumn();
          statusBadge(ImGui, r.verdict, tone);
          ImGui.tableNextColumn();
          uiWrappedText(ImGui, r.reason, PALETTE.textMuted);
        }
      });
    }
  );
}

function drawChaosSettingsTab() {
  withAccordion(ImGui, 'ct_set_guard', 'Shared Chicken Guard & Overlays', { defaultOpen: true, tone: 'gold' }, () => {
    uiToggle(ImGui, 'Draw Overlays (Always Live on F12)##ct', Boolean(currentSettings.drawOverlay), {
      tone: 'gold',
      onChange: (v) => saveSetting('drawOverlay', Boolean(v)),
    });
    uiToggle(ImGui, 'Draw Top-Left Ruin 0..7 HUD Bar##ct', Boolean(currentSettings.drawRuinHud), {
      tone: 'amber',
      onChange: (v) => saveSetting('drawRuinHud', Boolean(v)),
    });
    uiToggle(ImGui, 'Draw World Hazard Markers##ct', Boolean(currentSettings.drawHazardMarkers), {
      tone: 'err',
      onChange: (v) => saveSetting('drawHazardMarkers', Boolean(v)),
    });
    uiToggle(ImGui, 'Draw Altar Card Risk Overlay##ct_altar', currentSettings.drawAltarCardOverlay !== false, {
      tone: 'gold',
      onChange: (v) => saveSetting('drawAltarCardOverlay', Boolean(v)),
    });
    uiToggle(ImGui, 'Draw Soul Core & Pedestal Guide##ct_core', currentSettings.drawSoulCoreGuide !== false, {
      tone: 'ok',
      onChange: (v) => saveSetting('drawSoulCoreGuide', Boolean(v)),
    });
    uiToggle(ImGui, 'Sync Ruin & Fates to WeakAura HUD##ct', Boolean(currentSettings.syncWeakAuraCapsule), {
      tone: 'cyan',
      onChange: (v) => saveSetting('syncWeakAuraCapsule', Boolean(v)),
    });
    uiToggle(ImGui, 'Auto-Sync Live Build Profile##ct', Boolean(currentSettings.autoSyncBuildProfile), {
      tone: 'ok',
      onChange: (v) => saveSetting('autoSyncBuildProfile', Boolean(v)),
    });

    gradientDivider(ImGui, { tone: 'crimson', spacingY: 4 });

    const sliderW = Math.max(120, getEffectiveAvailWidth(ImGui, 240) - 24);
    uiSliderInt(
      ImGui,
      'Chicken Exit at Ruin Stacks##ct_chk',
      Number(currentSettings.chickenAtRuin) || 5,
      1,
      MAX_RUIN_STACKS,
      {
        width: sliderW,
        suffix: ` / ${MAX_RUIN_STACKS}`,
        defaultVal: DEFAULT_RUIN_CHICKEN_THRESHOLD,
        compact: true,
        tone: 'crimson',
        onChange: (v) => saveSetting('chickenAtRuin', Math.round(v)),
      }
    );
    uiHelpMarker(ImGui, 'Synced live with Chicken Emergency Exit so you disconnect safely before hitting 7/7 Ruin.', {
      sameLine: true,
      tone: 'crimson',
    });

    uiSliderInt(ImGui, 'Hazard Scan Radius##ct_rad', Number(currentSettings.hazardRadius) || 160, 60, 220, {
      width: sliderW,
      suffix: ' u',
      defaultVal: 160,
      compact: true,
      tone: 'gold',
      onChange: (v) => saveSetting('hazardRadius', Math.round(v)),
    });
  });

  ImGui.spacing();

  if (
    uiConfirmButton(ImGui, 'Reset Chaos Trial Defaults##ct_rst', {
      confirmLabel: 'Confirm Reset?',
      variant: 'danger',
      tooltip: 'Restore all Trial of Chaos settings, build flags, and Ruin chicken threshold to defaults',
    })
  ) {
    const resetPatch = {
      ...DEFAULT_SETTINGS,
      buildStationary: false,
      buildLowMoveSpeed: false,
    };
    Object.assign(currentSettings, resetPatch);
    Settings.setMultiple(PLUGIN_NAME, resetPatch);
    resetSharedHazardToAuto();
    _lastSyncedSharedRuin = setSharedRuinThreshold(DEFAULT_SETTINGS.chickenAtRuin);
    _activePresetId = 'auto_detect';
    invalidateRankerCaches();
    pushToast(
      'Chaos Defaults Restored',
      `Chicken threshold reset to ${DEFAULT_SETTINGS.chickenAtRuin}/7 Ruin`,
      'info',
      2.5
    );
  }
}

function warmChaosMVs() {
  getCachedMV(ImGui, 'chaos:enabled', Boolean(currentSettings.enabled));
  getPersistentMV(ImGui, 'chaos:activeTab', 0);
  getPersistentMV(ImGui, 'chaos:catSearch', '');
}

function onDrawUI() {
  if (typeof Plugins !== 'undefined' && typeof Plugins.isUiVisible === 'function' && !Plugins.isUiVisible()) return;
  loadPlayerSettings();
  syncSharedRuinThreshold();
  warmChaosMVs();
  const masterMV = getCachedMV(ImGui, 'chaos:enabled', Boolean(currentSettings.enabled));
  const activeTabMV = getPersistentMV(ImGui, 'chaos:activeTab', 0);

  withTheme(ImGui, () => {
    setStandaloneWindowHints(ImGui, {
      size: { x: 600, y: 615 },
      pos: { x: 680, y: 140 },
      cond: ImGui.Cond?.FirstUseEver ?? 4,
    });

    withWindow(ImGui, 'Trial of Chaos Helper##ct_win', null, ImGui.WindowFlags.None, () => {
      const embedded = isEmbeddedWindowMode();
      if (!embedded) {
        gradientHeaderBar(ImGui, 'Trial of Chaos (Ultimatum) Helper', {
          tone: !currentSettings.enabled ? 'muted' : _state.shouldChicken ? 'err' : _state.active ? 'gold' : 'muted',
          badge: !currentSettings.enabled
            ? 'DISABLED'
            : _state.shouldChicken
              ? 'RUIN CRITICAL'
              : _state.active
                ? 'IN TRIAL'
                : 'STANDBY',
          badgeTone: !currentSettings.enabled ? 'err' : _state.shouldChicken ? 'err' : _state.active ? 'ok' : 'muted',
          subtitle: _state.areaName || 'Temple of Chaos | Shared Ruin Guard & Tribulation Ranker',
        });
      }

      if (!embedded || !currentSettings.enabled) {
        uiToggle(ImGui, 'Enable Chaos Trial Helper##ct_master', masterMV, {
          tone: 'ok',
          onChange: (v) => saveSetting('enabled', Boolean(v)),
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

      const ruinFrac = Math.min(1, _state.ruinStacks / Math.max(1, _state.maxRuin));
      const fateFrac = Math.min(1, _state.fateCount / 3);
      const roundFrac = Math.min(1, _state.round / MAX_CHAOS_ROOMS);

      uiKpiStrip(ImGui, 'ct_kpi_strip', [
        {
          label: 'Ruin',
          value: `${_state.ruinStacks}/${_state.maxRuin}`,
          sub: `Exit @${currentSettings.chickenAtRuin}`,
          ratio: ruinFrac,
          tone: _state.shouldChicken ? 'err' : _state.ruinStacks >= 4 ? 'warn' : 'gold',
          icon: 'warning',
        },
        {
          label: 'Room',
          value: _state.round > 0 ? `${_state.round}/10` : '-',
          ratio: roundFrac,
          tone: 'cyan',
        },
        {
          label: '3-Fates',
          value: `${Math.min(3, _state.fateCount)}/3`,
          ratio: fateFrac,
          tone: _state.fateCount >= 3 ? 'ok' : 'gold',
          icon: 'chaos',
        },
        {
          label: 'Hazards',
          value: `${_state.hazards.length}`,
          sub: _state.trialmasterActive ? 'BOSS' : '',
          tone: _state.trialmasterActive ? 'err' : _state.hazards.length > 0 ? 'warn' : 'muted',
        },
      ]);

      gradientDivider(ImGui, { tone: 'gold', thickness: 1.5, spacingY: 5 });

      withDisabled(ImGui, !currentSettings.enabled, () => {
        const tabIdx = segmentedTabs(
          ImGui,
          'ct_seg_tabs',
          ['Live Trial & Fates', 'Tribulation Ranker', 'Settings'],
          activeTabMV,
          { height: 26, tone: 'gold' }
        );
        ImGui.spacing();

        if (tabIdx === 0) drawLiveTrialTab();
        else if (tabIdx === 1) drawTribulationRankerTab();
        else drawChaosSettingsTab();
      });
    });
  });
}

function resetChaosSessionState() {
  clearExternalCapsule('chaos_ruin');
  clearExternalCapsule('chaos_fates');
  publishChaosTrialState(null);
  _state = createEmptyChaosState();
  _altarChoicesCache = [];
  _altarScanAt = 0;
  _altarLastMissed = false;
  _altarPanelPtr = 0;
  _soulCoreGuideCache = { carryingCore: false, cores: [], pedestals: [], target: null };
  _soulCoreScanAt = 0;
  _chaosHaulCache = null;
  _chaosHaulScanAt = 0;
  currentPlayerName = null;
  _lastSyncedSharedRuin = DEFAULT_RUIN_CHICKEN_THRESHOLD;
  invalidateRankerCaches();
  _lastScanAt = 0;
  _lastWarnedRuin = 0;
  _trialmasterToasted = false;
}

onSessionReset(() => {
  resetChaosSessionState();
});

function onEnable() {
  ensureAreaHook();
  loadPlayerSettings();
  syncSharedRuinThreshold();
}

function onDisable() {
  if (_areaUnsub) {
    try {
      _areaUnsub();
    } catch (_) {}
    _areaUnsub = null;
  }
  resetChaosSessionState();
}

export const chaosTrialHelperPlugin = {
  onEnable,
  onDisable,
  onTick,
  onDraw,
  onDrawUI,
};
