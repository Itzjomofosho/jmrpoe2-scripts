import { Settings } from './Settings.js';
import { POE2Cache, MOVEMENT_LOCK_PRIORITY } from './poe2_cache.js';
import { MB } from './movement_broker.js';
import { isInGameMemorySafe, isUserPtr, readLifeReservations, readFlaskCharges } from './core/offsets.js';
import {
  createTriggerEngine,
  computeEffectiveVitals,
  getLifeFlaskWasteBlockReason,
  hasAilmentGroup,
  isLifeFlaskEffectivelyInstant,
  isManaFlaskEffectivelyInstant,
  isPlayerCiEbMom,
  isLifeFlaskSafeForMana,
  isManaFlaskSafeForVitals,
  resetTriggerEngineCaches,
  STATUS_EFFECT_GROUPS,
} from './core/trigger_engine.js';
import {
  evaluateChaosTrialState,
  MAX_RUIN_STACKS,
  DEFAULT_RUIN_CHICKEN_THRESHOLD,
  getSharedRuinThreshold,
  setSharedRuinThreshold,
  evaluateRuinAlert,
  publishChaosTrialState,
  getSharedChaosTrialState,
} from './core/chaos_trial_guard.js';
import { lookupBuffInfo, isRuinBuff } from './generated/poe2_buff_catalog.js';
import {
  buildFlaskPacket,
  buildStopActionPacket,
  buildExitToCharSelectPacket,
  sendPacketSafe,
} from './core/packets.js';
import { stopMovement } from './movement.js';
import {
  createExitBreaker,
  shouldBlindLifeTap,
  EXIT_BREAKER_LIMIT,
  EXIT_BREAKER_PAUSE_MS,
} from './core/combat/survival_breakers.js';
import { sampleFrame, getLastWipeReport, getRecentSnapshots, resetWipeForensics } from './core/wipe_forensics.js';
import { isNonMapArea } from './generated/world_areas_db.js';
import { SessionLedger } from './core/session_ledger.js';
import {
  isEmbeddedWindowMode,
  onSessionReset,
  claimSuiteAction,
  SUITE_ACTION_BANDS,
} from './core/unified_menu_host.js';
import {
  PALETTE,
  escImGui,
  getCachedMV,
  withTheme,
  withWindow,
  setStandaloneWindowHints,
  withTabBar,
  withTabItem,
  withTable,
  withCard,
  withAccordion,
  segmentedTabs,
  infoCard,
  statusBadge,
  progressMeter,
  uiArcGauge,
  uiToggle,
  uiSliderInt,
  uiSliderN,
  uiSparkline,
  uiPresetStrip,
  uiButton,
  uiConfirmButton,
  uiHelpMarker,
  uiTooltip,
  uiWrappedText,
  uiEmptyState,
  uiExpertToggle,
  isExpertMode,
  colorToU32,
  gradientDivider,
  gradientHeaderBar,
  pushToast,
  dockButton,
} from './core/imgui_theme.js';

const PLUGIN_NAME = 'chicken';
const CHAOS_EVAL_THROTTLE_MS = 250;
const PORTAL_GRACE_MOVE_GRID = 4;
const AREA_GRACE_SETTLE_MS = 250;
const EMERGENCY_LIFE_FLASK_MIN_CD_MS = 180;
const GRACE_BUFF_RX = /grace_period|invulnerab|area_transition_grace/i;

const STATUS_GROUP_KEYS = Object.keys(STATUS_EFFECT_GROUPS);
const _singleBuffScratch = [null];

const DEFAULT_SETTINGS = {
  potionEnabled: true,
  manaPotionEnabled: true,
  disconnectEnabled: false,
  threshold: 75,
  manaThreshold: 30,
  panicThreshold: 20,
  slamMode: true,
  potionCooldown: 1500,
  manaPotionCooldown: 1500,
  exitCooldown: 5000,
  usePooledEhp: true,
  honourExitEnabled: true,
  honourExitThreshold: 12,
  ghastlyScytheInstantExit: true,
  scytheExitThreshold: 85,
  chaosRuinExitEnabled: true,
  chaosRuinExitThreshold: DEFAULT_RUIN_CHICKEN_THRESHOLD,
  preFreezeExitEnabled: false,
  preFreezeExitThreshold: 85,
  flaskCureBleed: false,
  flaskCurePoison: false,
  flaskCureFreeze: false,
  flaskCureCurse: false,
  ailmentFlaskMaxHpPct: 75,
  gracePeriodMs: 1500,
  wipeForensicsEnabled: true,
};

export const SURVIVAL_PRESETS = [
  {
    id: 'hc',
    label: 'HC / Ultra-Safe',
    tone: 'crimson',
    desc: 'Hardcore safety: Exit 35%, Life Flask 80%, Mana 35%, Honour 20%, Ruin 4/7, 1s grace.',
    values: {
      disconnectEnabled: true,
      potionEnabled: true,
      manaPotionEnabled: true,
      usePooledEhp: true,
      slamMode: true,
      panicThreshold: 35,
      threshold: 80,
      manaThreshold: 35,
      honourExitEnabled: true,
      honourExitThreshold: 20,
      ghastlyScytheInstantExit: true,
      chaosRuinExitEnabled: true,
      chaosRuinExitThreshold: 4,
      preFreezeExitEnabled: true,
      preFreezeExitThreshold: 85,
      gracePeriodMs: 1000,
    },
  },
  {
    id: 'sc',
    label: 'SC Balanced',
    tone: 'gold',
    desc: 'Softcore mapping: Exit 20%, Life Flask 70%, Mana 30%, Honour 12%, Ruin 5/7, 1.5s grace.',
    values: {
      disconnectEnabled: true,
      potionEnabled: true,
      manaPotionEnabled: true,
      usePooledEhp: true,
      slamMode: true,
      panicThreshold: 20,
      threshold: 70,
      manaThreshold: 30,
      honourExitEnabled: true,
      honourExitThreshold: 12,
      ghastlyScytheInstantExit: true,
      chaosRuinExitEnabled: true,
      chaosRuinExitThreshold: 5,
      preFreezeExitEnabled: false,
      preFreezeExitThreshold: 85,
      gracePeriodMs: 1500,
    },
  },
  {
    id: 'ci',
    label: 'CI ES',
    tone: 'info',
    desc: 'Chaos Inoculation: Life Flask OFF, ES Exit 28%, Mana 30%, Honour 15%, Ruin 5/7.',
    values: {
      disconnectEnabled: true,
      potionEnabled: false,
      manaPotionEnabled: true,
      usePooledEhp: true,
      slamMode: false,
      panicThreshold: 28,
      threshold: 75,
      manaThreshold: 30,
      honourExitEnabled: true,
      honourExitThreshold: 15,
      ghastlyScytheInstantExit: true,
      chaosRuinExitEnabled: true,
      chaosRuinExitThreshold: 5,
      preFreezeExitEnabled: false,
      preFreezeExitThreshold: 85,
      gracePeriodMs: 1500,
    },
  },
  {
    id: 'trial',
    label: 'Trial Push',
    tone: 'amber',
    desc: 'Sekhema & Chaos Trials: Exit 25%, Life Flask 75%, Honour 18%, Instant Scythe, Ruin 4/7.',
    values: {
      disconnectEnabled: true,
      potionEnabled: true,
      manaPotionEnabled: true,
      usePooledEhp: true,
      slamMode: true,
      panicThreshold: 25,
      threshold: 75,
      manaThreshold: 30,
      honourExitEnabled: true,
      honourExitThreshold: 18,
      ghastlyScytheInstantExit: true,
      chaosRuinExitEnabled: true,
      chaosRuinExitThreshold: 4,
      preFreezeExitEnabled: true,
      preFreezeExitThreshold: 85,
      gracePeriodMs: 1000,
    },
  },
];

const BUFF_FILTER_TABS = [
  { id: 'all', label: 'All' },
  { id: 'debuff', label: 'Debuffs & Ruin' },
  { id: 'buff', label: 'Buffs & Charms' },
];

const BUFF_CATEGORY_TONE = Object.freeze({
  Ruin: 'crimson',
  Debuff: 'err',
  Hex: 'amber',
  Mark: 'amber',
  Charm: 'info',
  Flask: 'emerald',
  Shrine: 'gold',
  Herald: 'info',
  Charge: 'gold',
  Buff: 'ok',
  Active: 'info',
  Aspect: 'info',
  Link: 'info',
  Stolen: 'gold',
});

let currentSettings = { ...DEFAULT_SETTINGS };
let currentPlayerName = null;
let lastAreaKey = '';
let areaTransitionGraceUntil = 0;
let _areaGraceEnteredAt = 0;
let _graceStartPos = null;
let _graceStartHp = -1;
let _graceStartEs = -1;

let lastHonourPct = -1;
let lastVitals = null;
const _lastVitalsHold = {};
let lastChaosState = null;
let _lastChaosEvalAt = 0;
let _lastPublishedRuin = -1;
let _lastSyncedSharedRuin = getSharedRuinThreshold();
let lastTriggerStatus = 'Idle';
let lastPotionTime = 0;
let lastManaPotionTime = 0;
let lastExitTime = 0;
let flaskTriggeredCount = 0;
let exitTriggeredCount = 0;
const _exitBreaker = createExitBreaker();
let _lastBlindLifeTapAt = 0;
let _lastEvaluatedFrame = -1;
let _lastZeroTickAt = 0;
let _activeTab = 'survival';
let _pendingSelectTab = '';
let _buffFilterTab = 'all';

let _ehpSeriesCache = [];
let _bufferedFrameCount = 0;
let _ehpSeriesAt = 0;

const _triggerEngine = createTriggerEngine([]);
let _rulesDirty = true;

function numSetting(val, fallback) {
  const n = Number(val);
  return val !== undefined && val !== null && Number.isFinite(n) ? n : fallback;
}

function clampRuinThresh(val) {
  return Math.max(1, Math.min(MAX_RUIN_STACKS, Math.trunc(numSetting(val, DEFAULT_RUIN_CHICKEN_THRESHOLD))));
}

function syncSharedRuinThreshold() {
  const shared = getSharedRuinThreshold();
  if (shared !== _lastSyncedSharedRuin) {
    _lastSyncedSharedRuin = shared;
    if (currentSettings.chaosRuinExitThreshold !== shared) {
      currentSettings.chaosRuinExitThreshold = shared;
      _rulesDirty = true;
    }
  }
  return clampRuinThresh(currentSettings.chaosRuinExitThreshold);
}

let _chaosAlertCacheKey = '';
let _chaosAlertCacheVal = null;

function resetAreaRuntimeState(now) {
  const graceMs = Math.max(0, numSetting(currentSettings.gracePeriodMs, DEFAULT_SETTINGS.gracePeriodMs));
  _areaGraceEnteredAt = now;
  areaTransitionGraceUntil = now + graceMs;
  _graceStartPos = null;
  _graceStartHp = -1;
  _graceStartEs = -1;
  lastPotionTime = 0;
  lastManaPotionTime = 0;
  lastExitTime = 0;
  lastVitals = null;
  lastHonourPct = -1;
  lastChaosState = null;
  _chaosAlertCacheKey = '';
  _chaosAlertCacheVal = null;
  _lastChaosEvalAt = 0;
  _lastPublishedRuin = -1;
  _triggerEngine.reset();
}

if (POE2Cache && typeof POE2Cache.onAreaChange === 'function') {
  POE2Cache.onAreaChange(() => {
    lastAreaKey = '';
    resetAreaRuntimeState(Date.now());
  });
}

function loadPlayerSettings() {
  const player = POE2Cache.getLocalPlayer();
  const pName = Settings.getValidPlayerName(player);
  if (!pName) return false;
  if (currentPlayerName !== pName) {
    currentPlayerName = pName;
    const saved = Settings.get(PLUGIN_NAME, DEFAULT_SETTINGS);
    const hasSavedRuin = Boolean(saved && typeof saved === 'object' && saved.chaosRuinExitThreshold !== undefined);
    const sharedBefore = getSharedRuinThreshold();
    currentSettings = {
      ...DEFAULT_SETTINGS,
      ...(saved && typeof saved === 'object' ? saved : {}),
    };
    if (sharedBefore !== DEFAULT_RUIN_CHICKEN_THRESHOLD) {
      currentSettings.chaosRuinExitThreshold = sharedBefore;
      _lastSyncedSharedRuin = sharedBefore;
    } else if (hasSavedRuin) {
      const clamped = setSharedRuinThreshold(currentSettings.chaosRuinExitThreshold);
      currentSettings.chaosRuinExitThreshold = clamped;
      _lastSyncedSharedRuin = clamped;
    } else {
      _lastSyncedSharedRuin = sharedBefore;
    }
    _triggerEngine.reset();
    lastPotionTime = 0;
    lastManaPotionTime = 0;
    lastExitTime = 0;
    lastAreaKey = '';
    areaTransitionGraceUntil = 0;
    _areaGraceEnteredAt = 0;
    _graceStartPos = null;
    _graceStartHp = -1;
    _graceStartEs = -1;
    lastVitals = null;
    lastChaosState = null;
    _lastChaosEvalAt = 0;
    _lastPublishedRuin = -1;
    lastHonourPct = -1;
    _rulesDirty = true;
    return true;
  }
  return false;
}

function saveSetting(key, value) {
  let finalVal = value;
  if (key === 'chaosRuinExitThreshold') {
    const clamped = setSharedRuinThreshold(value);
    _lastSyncedSharedRuin = clamped;
    finalVal = clamped;
  }
  currentSettings[key] = finalVal;
  Settings.set(PLUGIN_NAME, key, finalVal);
  _rulesDirty = true;
}

export function applySurvivalPreset(presetId) {
  const preset = SURVIVAL_PRESETS.find((p) => p.id === presetId);
  if (!preset) return false;
  const keys = Object.keys(preset.values);
  const patch = {};
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    let finalVal = preset.values[k];
    if (k === 'chaosRuinExitThreshold') {
      const clamped = setSharedRuinThreshold(finalVal);
      _lastSyncedSharedRuin = clamped;
      finalVal = clamped;
    }
    currentSettings[k] = finalVal;
    patch[k] = finalVal;
  }
  Settings.setMultiple(PLUGIN_NAME, patch);
  _rulesDirty = true;
  pushToast('Chicken Preset', `Applied ${preset.label}`, 'ok', 2.5);
  return true;
}

function detectActivePresetId() {
  for (let i = 0; i < SURVIVAL_PRESETS.length; i++) {
    const p = SURVIVAL_PRESETS[i];
    const keys = Object.keys(p.values);
    let matches = true;
    for (let k = 0; k < keys.length; k++) {
      const key = keys[k];
      if (currentSettings[key] !== p.values[key]) {
        matches = false;
        break;
      }
    }
    if (matches) return p.id;
  }
  return '';
}

function fireHealthFlask(slot = 0, reason = 'low life', opts = null) {
  if (!currentSettings.potionEnabled) return false;
  const now = Date.now();
  const baseCd = numSetting(currentSettings.potionCooldown, DEFAULT_SETTINGS.potionCooldown);
  const emergency = Boolean(opts && opts.emergency);
  const minEmergencyCd = opts && opts.instant === true ? 50 : EMERGENCY_LIFE_FLASK_MIN_CD_MS;
  const effectiveCd = emergency ? Math.max(minEmergencyCd, Math.min(baseCd, Number(opts.cooldownMs) || 350)) : baseCd;
  if (now - lastPotionTime < effectiveCd) return false;
  const pkt = buildFlaskPacket(Number(slot) || 0);
  const ok = sendPacketSafe(POE2Cache.getRawPOE2(), pkt);
  if (ok) {
    claimSuiteAction('chicken', SUITE_ACTION_BANDS.SURVIVAL, 0, now);
    lastPotionTime = now;
    flaskTriggeredCount++;
    lastTriggerStatus = `Life Flask (${reason})`;
    pushToast('Chicken: Life Flask', reason, 'ok', 2.5);
  }
  return ok;
}

function fireManaFlask(slot = 1, reason = 'low mana', opts = null) {
  if (!currentSettings.manaPotionEnabled) return false;
  const now = Date.now();
  const baseCd = numSetting(currentSettings.manaPotionCooldown, DEFAULT_SETTINGS.manaPotionCooldown);
  const isInstant = Boolean(opts && opts.instant === true);
  const effectiveCd = isInstant ? Math.min(baseCd, Math.max(50, Number(opts.cooldownMs) || 50)) : baseCd;
  if (now - lastManaPotionTime < effectiveCd) return false;
  const pkt = buildFlaskPacket(Number(slot ?? 1));
  const ok = sendPacketSafe(POE2Cache.getRawPOE2(), pkt);
  if (ok) {
    lastManaPotionTime = now;
    flaskTriggeredCount++;
    lastTriggerStatus = `Mana Flask (${reason})`;
    pushToast('Chicken: Mana Flask', reason, 'info', 2.5);
  }
  return ok;
}

function fireEmergencyExit(reason = 'panic') {
  if (!currentSettings.disconnectEnabled) return false;
  const now = Date.now();
  const cd = numSetting(currentSettings.exitCooldown, DEFAULT_SETTINGS.exitCooldown);
  if (now - lastExitTime < cd) return false;

  const rawApi = POE2Cache.getRawPOE2();
  if (!rawApi || !isInGameMemorySafe(rawApi) || POE2Cache.inLoadingTransition) return false;
  try {
    if (typeof POE2Cache.stopAction === 'function') {
      POE2Cache.stopAction();
    } else if (POE2Cache.channelHoldActive) {
      sendPacketSafe(rawApi, buildStopActionPacket(), { bypassRateLimit: true });
      POE2Cache.channelHoldActive = false;
    }
    stopMovement();
    if (MB && typeof MB.gate === 'function') {
      MB.gate('chicken', 0);
    }
    if (typeof POE2Cache.requestMovementLock === 'function') {
      POE2Cache.requestMovementLock('chicken', 1200, MOVEMENT_LOCK_PRIORITY.chicken);
    }
  } catch (e) {
    console.warn(`[Chicken] Pre-exit cleanup warning: ${e?.message || e}`);
  }

  const pkt = buildExitToCharSelectPacket();
  const ok = sendPacketSafe(rawApi, pkt, { bypassRateLimit: true });
  if (ok) {
    POE2Cache.emergencyExitUntil = now + 1500;
    claimSuiteAction('chicken', SUITE_ACTION_BANDS.SURVIVAL, 1500, now);
    lastExitTime = now;
    exitTriggeredCount++;
    const sg = POE2Cache.sessionGuard;
    if (sg && typeof sg.noteRecoveredExit === 'function') {
      try {
        sg.noteRecoveredExit(now);
      } catch (_) {}
    }
    lastTriggerStatus = `EXIT (${reason})`;
    pushToast('Chicken: EMERGENCY EXIT', reason, 'err', 5.0);
    if (_exitBreaker.note(now)) {
      POE2Cache.chickenExitBreakerUntil = now + EXIT_BREAKER_PAUSE_MS;
      lastTriggerStatus = `EXIT BREAKER (${EXIT_BREAKER_LIMIT} exits in 5 min) - automation paused`;
      pushToast('Chicken: exit breaker', 'Repeated emergency exits - pausing automation 5 min', 'err', 8.0);
    }
  } else {
    if (MB && typeof MB.release === 'function') MB.release('chicken');
    if (typeof POE2Cache.releaseMovementLock === 'function') POE2Cache.releaseMovementLock('chicken');
  }
  console.log(`[Chicken] EMERGENCY EXIT (${reason}) ok=${ok}`);
  return ok;
}

function buildAilmentCureRules(lifeCd) {
  const maxHp = Math.max(40, Math.min(95, Number(currentSettings.ailmentFlaskMaxHpPct) || 75));
  const specs = [
    ['ailment_bleed_flask', 'Bleed / CB Cure Flask', 'flaskCureBleed', 70, 'bleeding_or_corruption'],
    ['ailment_poison_flask', 'Poison Cure Flask', 'flaskCurePoison', 69, 'poisoned'],
    ['ailment_freeze_flask', 'Freeze Cure Flask', 'flaskCureFreeze', 68, 'frozen'],
    ['ailment_curse_flask', 'Curse Cure Flask', 'flaskCureCurse', 67, 'cursed'],
  ];
  const out = [];
  for (let i = 0; i < specs.length; i++) {
    const [id, name, settingKey, priority, target] = specs[i];
    out.push({
      id,
      name,
      enabled: !!(currentSettings.potionEnabled && currentSettings[settingKey]),
      priority,
      cooldownMs: Math.max(150, lifeCd),
      sharedActionCooldown: true,
      reserveLastChargeEmergencyHp: 45,
      logic: 'all',
      action: 'use_life_flask',
      conditions: [
        { kind: 'flask_usable', field: 'life' },
        { kind: 'vital', field: 'life_flask_vital_pct', op: '<=', value: maxHp },
        { kind: 'ailment', target },
      ],
    });
  }
  return out;
}

function rebuildTriggerRules() {
  const panicVitalField = currentSettings.usePooledEhp ? 'guarded_ehp_pct' : 'effective_hp_pct';
  const instantScythe = currentSettings.ghastlyScytheInstantExit !== false;
  const honourEnabled = currentSettings.honourExitEnabled !== false;
  const chaosRuinEnabled = currentSettings.chaosRuinExitEnabled !== false;

  const exitCd = Math.max(250, numSetting(currentSettings.exitCooldown, DEFAULT_SETTINGS.exitCooldown));
  const lifeCd = Math.max(100, numSetting(currentSettings.potionCooldown, DEFAULT_SETTINGS.potionCooldown));
  const manaCd = Math.max(100, numSetting(currentSettings.manaPotionCooldown, DEFAULT_SETTINGS.manaPotionCooldown));
  const panicThresh = numSetting(currentSettings.panicThreshold, DEFAULT_SETTINGS.panicThreshold);
  const honourThresh = numSetting(currentSettings.honourExitThreshold, DEFAULT_SETTINGS.honourExitThreshold);
  const scytheThresh = numSetting(currentSettings.scytheExitThreshold, DEFAULT_SETTINGS.scytheExitThreshold);
  const ruinThresh = syncSharedRuinThreshold();
  const preFreezeEnabled = Boolean(currentSettings.preFreezeExitEnabled);
  const preFreezeThresh = Math.max(
    50,
    Math.min(100, numSetting(currentSettings.preFreezeExitThreshold, DEFAULT_SETTINGS.preFreezeExitThreshold))
  );
  const lifeThresh = numSetting(currentSettings.threshold, DEFAULT_SETTINGS.threshold);
  const manaThresh = numSetting(currentSettings.manaThreshold, DEFAULT_SETTINGS.manaThreshold);

  const rules = [
    {
      id: 'panic_exit',
      name: 'Emergency Panic Exit',
      enabled: !!currentSettings.disconnectEnabled,
      priority: 100,
      cooldownMs: exitCd,
      sharedActionCooldown: true,
      logic: 'all',
      action: 'exit_char_select',
      conditions: [{ kind: 'vital', field: panicVitalField, op: '<', value: panicThresh }],
    },
    {
      id: 'chaos_ruin_exit',
      name: 'Trial of Chaos Ruin Exit',
      enabled: !!(currentSettings.disconnectEnabled && chaosRuinEnabled),
      priority: 96,
      cooldownMs: exitCd,
      sharedActionCooldown: true,
      logic: 'all',
      action: 'exit_char_select',
      conditions: [
        { kind: 'in_chaos_trial', value: true },
        { kind: 'chaos_ruin', op: '>=', value: ruinThresh },
      ],
    },
    {
      id: 'pre_freeze_exit',
      name: 'Pre-Freeze Buildup Exit',
      enabled: !!(currentSettings.disconnectEnabled && preFreezeEnabled),
      priority: 94,
      cooldownMs: exitCd,
      sharedActionCooldown: true,
      logic: 'all',
      action: 'exit_char_select',
      conditions: [{ kind: 'freeze_buildup', op: '>=', value: preFreezeThresh }],
    },
    {
      id: 'sekhema_honour_exit',
      name: 'Sekhema Honour Exit',
      enabled: !!(currentSettings.disconnectEnabled && honourEnabled),
      priority: 95,
      cooldownMs: exitCd,
      sharedActionCooldown: true,
      logic: 'all',
      action: 'exit_char_select',
      conditions: [
        { kind: 'in_sekhema', value: true },
        { kind: 'vital', field: 'honour_pct', op: '<', value: honourThresh },
      ],
    },
    {
      id: 'sekhema_scythe_exit',
      name: 'Ghastly Scythe / 1-Honour Guard',
      enabled: !!(currentSettings.disconnectEnabled && honourEnabled),
      priority: 94,
      cooldownMs: exitCd,
      sharedActionCooldown: true,
      logic: 'all',
      action: 'exit_char_select',
      conditions: [
        { kind: 'in_sekhema', value: true },
        { kind: 'vital', field: 'ghastly_scythe' },
        ...(instantScythe ? [] : [{ kind: 'vital', field: 'guarded_ehp_pct', op: '<', value: scytheThresh }]),
      ],
    },
    {
      id: 'life_flask_critical',
      name: 'Critical Life Flask (<35% Emergency Bypass)',
      enabled: !!currentSettings.potionEnabled,
      priority: 85,
      cooldownMs: Math.min(lifeCd, 350),
      sharedActionCooldown: true,
      logic: 'all',
      action: 'use_life_flask',
      conditions: [
        { kind: 'flask_usable', field: 'life' },
        { kind: 'vital', field: 'life_flask_vital_pct', op: '<', value: Math.min(lifeThresh, 35) },
      ],
    },
    {
      id: 'life_flask_emergency_inactive',
      name: 'Emergency Inactive Life Flask (<=45%)',
      enabled: !!currentSettings.potionEnabled,
      priority: 83,
      cooldownMs: Math.min(lifeCd, 400),
      sharedActionCooldown: true,
      logic: 'all',
      action: 'use_life_flask',
      conditions: [
        { kind: 'flask_usable', field: 'life' },
        { kind: 'flask_active', field: 'life', value: false },
        { kind: 'vital', field: 'life_flask_vital_pct', op: '<=', value: Math.min(lifeThresh, 45) },
      ],
    },
    {
      id: 'life_flask',
      name: 'Life Flask',
      enabled: !!currentSettings.potionEnabled,
      priority: 80,
      cooldownMs: lifeCd,
      sharedActionCooldown: true,
      applyRttJitter: true,
      reserveLastChargeEmergencyHp: 45,
      logic: 'all',
      action: 'use_life_flask',
      conditions: [
        { kind: 'flask_usable', field: 'life' },
        ...(currentSettings.slamMode === false ? [{ kind: 'flask_active', field: 'life', value: false }] : []),
        { kind: 'vital', field: 'life_flask_vital_pct', op: '<', value: lifeThresh },
      ],
    },
    ...buildAilmentCureRules(lifeCd),
    {
      id: 'mana_flask',
      name: 'Mana Flask (Unreserved)',
      enabled: !!currentSettings.manaPotionEnabled,
      priority: 60,
      cooldownMs: manaCd,
      sharedActionCooldown: true,
      logic: 'all',
      action: 'use_mana_flask',
      conditions: [
        { kind: 'flask_usable', field: 'mana' },
        { kind: 'flask_active', field: 'mana', value: false },
        { kind: 'vital', field: 'mana_pct', op: '<', value: manaThresh },
      ],
    },
  ];

  _triggerEngine.setRules(rules);
  _rulesDirty = false;
}

function recordWipeForensicsSample(api, player, areaInfo, honourPct, now) {
  if (currentSettings.wipeForensicsEnabled === false || !player) return;
  const wipe = sampleFrame(api, POE2Cache, {
    player,
    areaInfo,
    honourPct,
    flaskSlots: lastVitals?.flaskSlots,
  });
  if (wipe && (wipe.event === 'player_wipe' || wipe.died)) {
    try {
      SessionLedger.recordDeath(now);
    } catch (_) {}
  }
}

function mergeCachedChaosAlert(baseState, stacks, ruinThresh) {
  const hazCount = Array.isArray(baseState.hazards) ? baseState.hazards.length : 0;
  const tmActive = Boolean(baseState.trialmasterActive);
  const key = `${stacks}|${ruinThresh}|${baseState.updatedAt || 0}|${hazCount}|${tmActive ? 1 : 0}`;
  if (_chaosAlertCacheVal && key === _chaosAlertCacheKey) return _chaosAlertCacheVal;
  const alert = evaluateRuinAlert(stacks, ruinThresh, {
    hazardCount: hazCount,
    trialmasterActive: tmActive,
  });
  _chaosAlertCacheKey = key;
  _chaosAlertCacheVal = { ...baseState, ...alert };
  return _chaosAlertCacheVal;
}

function readChaosRuinState(api, player, areaInfo, vitals, now, ruinThresh) {
  try {
    const sharedState = getSharedChaosTrialState();
    const cached = sharedState || POE2Cache.chaosTrialState;
    const cacheFresh = Boolean(
      cached && cached.active && (!cached.updatedAt || now - cached.updatedAt <= CHAOS_EVAL_THROTTLE_MS)
    );
    if (cacheFresh && typeof cached.ruinStacks === 'number') {
      const stacks = Math.max(vitals?.chaosRuin || 0, cached.ruinStacks);
      return mergeCachedChaosAlert(cached, stacks, ruinThresh);
    }

    if (!vitals?.inChaosTrial) {
      return null;
    }

    const liveStacks = Number.isFinite(vitals.chaosRuin) ? vitals.chaosRuin : 0;
    const shouldRefresh =
      !lastChaosState ||
      !lastChaosState.active ||
      liveStacks !== _lastPublishedRuin ||
      now - _lastChaosEvalAt >= CHAOS_EVAL_THROTTLE_MS;

    if (!shouldRefresh && lastChaosState) {
      return mergeCachedChaosAlert(lastChaosState, liveStacks, ruinThresh);
    }

    const st = evaluateChaosTrialState(api, {
      areaInfo,
      player,
      chickenAtRuin: ruinThresh,
      ruinStacks: liveStacks,
      entities: [],
      fateCount: 0,
      publish: false,
    });
    _lastChaosEvalAt = now;
    if (st && st.active) {
      const hasHelperState = Boolean(cached && cached.active);
      const helperAgeMs = hasHelperState && cached.updatedAt ? now - cached.updatedAt : Infinity;
      const merged = hasHelperState
        ? {
            ...st,
            hazards: Array.isArray(cached.hazards) ? cached.hazards : st.hazards,
            fateCount: Number.isFinite(cached.fateCount) ? cached.fateCount : st.fateCount,
            round: Number.isFinite(cached.round) && cached.round > 0 ? cached.round : st.round,
            trialmasterActive: Boolean(cached.trialmasterActive || st.trialmasterActive),
          }
        : st;
      const alert = evaluateRuinAlert(merged.ruinStacks, ruinThresh, {
        hazardCount: Array.isArray(merged.hazards) ? merged.hazards.length : 0,
        trialmasterActive: Boolean(merged.trialmasterActive),
      });
      const finalState = { ...merged, ...alert };
      _lastPublishedRuin = finalState.ruinStacks;
      if (!hasHelperState || helperAgeMs > 1500) {
        publishChaosTrialState(finalState);
      }
      return finalState;
    }
    return null;
  } catch (e) {
    console.warn(`[Chicken] Chaos Ruin evaluation warning: ${e?.message || e}`);
    return null;
  }
}

function resolveAreaInfoSafe(api) {
  const cached = POE2Cache.getAreaInfo();
  if (cached) return cached;
  if (api && typeof api.getAreaInfo === 'function') {
    try {
      return api.getAreaInfo();
    } catch (_) {
      return null;
    }
  }
  return null;
}

function isClientInGame(api) {
  if (!api) return false;
  return isInGameMemorySafe(api);
}

function hasPortalGraceBuff(player) {
  const buffs = player && Array.isArray(player.buffs) ? player.buffs : null;
  if (!buffs) return false;
  for (let i = 0; i < buffs.length; i++) {
    const nm = String(buffs[i]?.name || '');
    if (nm && GRACE_BUFF_RX.test(nm)) return true;
  }
  return false;
}

function resolveUnreservedMaxLifeForGrace(api, player, maxHp) {
  if (maxHp <= 1) return maxHp;
  if (api && isUserPtr(player?.address)) {
    const res = readLifeReservations(api, player.address);
    const flat = Math.max(0, Number(res?.healthReservedFlat) || 0);
    const bps = Number(res?.healthReservedPct) || 0;
    const pctRes = bps > 0 && bps < 10000 ? Math.floor(maxHp * (bps / 10000)) : 0;
    const totalRes = Math.floor(flat) + pctRes;
    if (totalRes > 0 && totalRes < maxHp) return maxHp - totalRes;
  }
  const legacyRes = Math.max(0, Number(player?.healthReserved) || 0);
  return legacyRes > 0 && legacyRes < maxHp ? maxHp - legacyRes : maxHp;
}

function checkAreaGraceActive(api, player, now) {
  if (now >= areaTransitionGraceUntil) return false;
  const curHp = Number(player.healthCurrent) || 0;
  const maxHp = Number(player.healthMax) || 0;
  const curEs = Number(player.esCurrent) || 0;
  const maxEs = Number(player.esMax) || 0;

  if (!_graceStartPos) {
    _graceStartPos = { x: player.gridX, y: player.gridY };
    _graceStartHp = curHp;
    _graceStartEs = curEs;
    return true;
  }

  if (hasPortalGraceBuff(player)) return true;

  const movedDist = Math.hypot(player.gridX - _graceStartPos.x, player.gridY - _graceStartPos.y);
  if (movedDist > PORTAL_GRACE_MOVE_GRID) {
    areaTransitionGraceUntil = 0;
    return false;
  }

  if (now - _areaGraceEnteredAt >= AREA_GRACE_SETTLE_MS) {
    const takingDamage = (_graceStartHp > 0 && curHp < _graceStartHp) || (_graceStartEs > 0 && curEs < _graceStartEs);
    const effMaxHp = resolveUnreservedMaxLifeForGrace(api, player, maxHp);
    const belowFullLife = maxHp > 1 && curHp / Math.max(1, effMaxHp) < 0.98;
    const belowFullEs = maxEs > 0 && curEs / maxEs < 0.98;
    if (takingDamage || belowFullLife || belowFullEs) {
      areaTransitionGraceUntil = 0;
      return false;
    }
  }
  return true;
}

function clearLiveTelemetry(statusText) {
  lastVitals = null;
  lastChaosState = null;
  lastHonourPct = -1;
  lastTriggerStatus = statusText;
}

function hasAnyDepletedFlaskInTown(api) {
  if (!api || typeof api.getFlaskInventory !== 'function') return true;
  try {
    const finv = api.getFlaskInventory();
    const items = finv && Array.isArray(finv.items) ? finv.items : [];
    if (items.length === 0) return true;
    for (let i = 0; i < items.length; i++) {
      const f = items[i];
      if (!f) continue;
      let cur = Number(f.chargesCurrent ?? f.currentCharges);
      let max = Number(f.chargesMax ?? f.maxCharges);
      if ((!Number.isFinite(cur) || !Number.isFinite(max) || max <= 0) && isUserPtr(f.itemAddress)) {
        const ch = readFlaskCharges(api, f.itemAddress);
        if (ch && ch.max > 0) {
          cur = ch.current;
          max = ch.max;
        }
      }
      if (Number.isFinite(cur) && Number.isFinite(max) && max > 0 && cur < Math.max(1, max * 0.2)) {
        return true;
      }
    }
    return false;
  } catch (_) {
    return true;
  }
}

function checkPreEvalPause(api, player, areaInfo, now) {
  if (!isClientInGame(api)) {
    clearLiveTelemetry('Paused (not in-game)');
    return true;
  }
  if (areaInfo?.isLoaded === false || POE2Cache.inLoadingTransition) {
    clearLiveTelemetry('Paused (loading transition)');
    return true;
  }
  if (!player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) {
    clearLiveTelemetry('Paused (no player)');
    return true;
  }
  const rawHpMax = Number(player.healthMax) || 0;
  const rawEsMax = Number(player.esMax) || 0;
  if (rawHpMax <= 0 || (rawHpMax === 1 && rawEsMax <= 0 && !isPlayerCiEbMom(player, POE2Cache))) {
    recordWipeForensicsSample(api, player, areaInfo, lastHonourPct, now);
    lastTriggerStatus = 'Paused (vitals loading)';
    return true;
  }
  if (player.isAlive === false || player.isDead === true || (player.healthCurrent || 0) <= 0) {
    recordWipeForensicsSample(api, player, areaInfo, lastHonourPct, now);
    lastVitals = null;
    lastChaosState = null;
    lastTriggerStatus = 'Paused (dead)';
    return true;
  }
  if (checkAreaGraceActive(api, player, now)) {
    recordWipeForensicsSample(api, player, areaInfo, lastHonourPct, now);
    lastTriggerStatus = 'Paused (area grace)';
    return true;
  }
  if (areaInfo && isNonMapArea(areaInfo)) {
    if (POE2Cache.flasksDepleted === true) {
      const wellUsedAt = Number(POE2Cache.lastHealingWellUsedAt) || 0;
      const usedWellRecently = wellUsedAt > 0 && now >= wellUsedAt && now - wellUsedAt < 45000;
      if (usedWellRecently || !hasAnyDepletedFlaskInTown(api)) {
        POE2Cache.flasksDepleted = false;
      }
    }
    POE2Cache.lifeFlaskEmpty = false;
    updateFlaskRefillRequest(false, now);
    recordWipeForensicsSample(api, player, areaInfo, lastHonourPct, now);
    clearLiveTelemetry('Paused (peaceful area)');
    return true;
  }
  return false;
}

function dispatchTriggerMatches(matches, vitals, now) {
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const why = (m.details || []).join(', ');
    if (m.action === 'exit_char_select') {
      const sent = fireEmergencyExit(why || m.id);
      if (sent) {
        _triggerEngine.commitCooldown(m.id, now);
        break;
      }
    } else if (m.action === 'use_life_flask') {
      if (vitals.isCI && vitals.hasEternalYouth !== true) continue;
      const wasteReason = getLifeFlaskWasteBlockReason(vitals);
      if (wasteReason) {
        lastTriggerStatus = `Blocked Life Flask (${wasteReason})`;
        continue;
      }
      const isEmergencyLife = m.id === 'life_flask_critical' || m.id === 'life_flask_emergency_inactive';
      const manaFloorPct = currentSettings.manaPotionEnabled ? currentSettings.manaThreshold : 0;
      if (!isEmergencyLife && !isLifeFlaskSafeForMana(vitals, manaFloorPct, false)) {
        lastTriggerStatus = 'Blocked Sapping Life Flask (Mana safety)';
        continue;
      }
      const isInstantEmerg = isEmergencyLife && isLifeFlaskEffectivelyInstant(vitals);
      const sent = fireHealthFlask(vitals.lifeFlaskSlot, why || m.id, {
        emergency: isEmergencyLife,
        instant: isInstantEmerg,
        cooldownMs: isInstantEmerg ? 50 : m.rule?.cooldownMs,
      });
      if (sent) {
        _triggerEngine.commitCooldown(m.id, now, vitals);
        const lIdx = Number.isInteger(vitals.lifeFlaskSlot) ? vitals.lifeFlaskSlot : 0;
        const lifeSlot = Array.isArray(vitals.flaskSlots) ? vitals.flaskSlots[lIdx] || vitals.flaskSlots[0] : null;
        if (lifeSlot && lifeSlot.chargesKnown === true && lifeSlot.chargesStale !== true) {
          const ch = lifeSlot.current ?? lifeSlot.charges;
          const vitalCur = vitals.hasEternalYouth === true ? vitals.esCurrent : vitals.hpCurrent;
          _triggerEngine.recordPendingFlaskTap(m.id, 'life', ch, now, vitalCur, vitals.lifeFlaskActive === true);
        }
      }
    } else if (m.action === 'use_mana_flask') {
      const lifeFloorPct = currentSettings.potionEnabled ? currentSettings.threshold : 0;
      const emergFloorPct = currentSettings.disconnectEnabled ? currentSettings.panicThreshold : 0;
      if (!isManaFlaskSafeForVitals(vitals, lifeFloorPct, emergFloorPct)) {
        lastTriggerStatus = 'Blocked Caustic Mana Flask (Life safety)';
        continue;
      }
      const isInstantMana = isManaFlaskEffectivelyInstant(vitals);
      const sent = fireManaFlask(vitals.manaFlaskSlot, why || m.id, {
        instant: isInstantMana,
        cooldownMs: isInstantMana ? 50 : m.rule?.cooldownMs,
      });
      if (sent) {
        if (isInstantMana) {
          lastTriggerStatus = `Mana Flask (instant) [${why || m.id}]`;
        }
        _triggerEngine.commitCooldown(m.id, now, vitals);
        const mIdx = Number.isInteger(vitals.manaFlaskSlot) ? vitals.manaFlaskSlot : 1;
        const manaSlot = Array.isArray(vitals.flaskSlots) ? vitals.flaskSlots[mIdx] || vitals.flaskSlots[1] : null;
        if (manaSlot && manaSlot.chargesKnown === true && manaSlot.chargesStale !== true) {
          const ch = manaSlot.current ?? manaSlot.charges;
          const manaOn = vitals.manaFlaskActive === true;
          _triggerEngine.recordPendingFlaskTap(m.id, 'mana', ch, now, vitals.manaCurrent, manaOn);
        }
      }
    }
  }
}

const _flaskRefillRequest = { active: false, reason: '', since: 0, ackBy: '', clearedAt: 0, count: 0 };
POE2Cache.flaskRefillRequest = _flaskRefillRequest;

export function getFlaskRefillRequest() {
  return _flaskRefillRequest;
}

export function acknowledgeFlaskRefillRequest(source = '') {
  if (!_flaskRefillRequest.active) return false;
  if (!_flaskRefillRequest.ackBy) _flaskRefillRequest.ackBy = String(source || 'unknown');
  return true;
}

function updateFlaskRefillRequest(lifeEmpty, now) {
  const area = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  const safeArea = Boolean(area && (area.isTown === true || area.isHideout === true));
  const want = lifeEmpty === true && !safeArea;
  if (want && !_flaskRefillRequest.active) {
    _flaskRefillRequest.active = true;
    _flaskRefillRequest.reason = 'life_flask_empty';
    _flaskRefillRequest.since = now;
    _flaskRefillRequest.ackBy = '';
    _flaskRefillRequest.count++;
    console.log('[Chicken] flask refill requested: life flask empty');
  } else if (!want && _flaskRefillRequest.active) {
    _flaskRefillRequest.active = false;
    _flaskRefillRequest.reason = '';
    _flaskRefillRequest.since = 0;
    _flaskRefillRequest.ackBy = '';
    _flaskRefillRequest.clearedAt = now;
  }
}

function publishFlasksDepletedSignal(vitals) {
  if (!Array.isArray(vitals?.flaskSlots) || vitals.flaskSlots.length === 0) return;
  const lifeSlot = vitals.flaskSlots[Number.isInteger(vitals.lifeFlaskSlot) ? vitals.lifeFlaskSlot : 0];
  const manaSlot = vitals.flaskSlots[Number.isInteger(vitals.manaFlaskSlot) ? vitals.manaFlaskSlot : 1];
  const checkLife = currentSettings.potionEnabled === true && (!vitals.isCI || vitals.hasEternalYouth === true);
  const checkMana = currentSettings.manaPotionEnabled === true;
  const lifeStale = Boolean(checkLife && lifeSlot && lifeSlot.chargesStale === true);
  const manaStale = Boolean(checkMana && manaSlot && manaSlot.chargesStale === true);
  if (lifeStale || manaStale) return;
  const lifeEmpty = Boolean(
    checkLife &&
    lifeSlot &&
    lifeSlot.chargesKnown === true &&
    (lifeSlot.current ?? lifeSlot.charges ?? 1) < Math.max(1, lifeSlot.perUse || 10)
  );
  const manaEmpty = Boolean(
    checkMana &&
    manaSlot &&
    manaSlot.chargesKnown === true &&
    (manaSlot.current ?? manaSlot.charges ?? 1) < Math.max(1, manaSlot.perUse || 10)
  );
  POE2Cache.flasksDepleted = lifeEmpty || manaEmpty;
  POE2Cache.lifeFlaskEmpty = lifeEmpty;
  updateFlaskRefillRequest(lifeEmpty, Date.now());
}

function evaluateSurvivalFrame(source = 'draw') {
  const now = Date.now();
  const frameNum = POE2Cache.getFrameNumber();
  if (frameNum > 0) {
    if (frameNum === _lastEvaluatedFrame) return;
    _lastEvaluatedFrame = frameNum;
  } else if (source === 'draw' && now - _lastZeroTickAt < 8) {
    return;
  } else if (source === 'tick') {
    _lastZeroTickAt = now;
  }

  const api = POE2Cache.getRawPOE2();
  if (!isClientInGame(api)) {
    clearLiveTelemetry('Paused (not in-game)');
    return;
  }

  loadPlayerSettings();
  const ruinThresh = syncSharedRuinThreshold();
  if (_rulesDirty) rebuildTriggerRules();

  const player = POE2Cache.getLocalPlayer();
  const areaInfo = resolveAreaInfoSafe(api);

  if (areaInfo?.isLoaded === false || POE2Cache.inLoadingTransition) {
    clearLiveTelemetry('Paused (loading transition)');
    return;
  }

  const areaKey = areaInfo
    ? `${areaInfo.areaId || areaInfo.id || ''}:${areaInfo.areaName || areaInfo.name || ''}:${areaInfo.areaInstance ?? ''}`
    : '';
  if (areaKey && areaKey !== lastAreaKey) {
    lastAreaKey = areaKey;
    resetAreaRuntimeState(now);
  }

  if (checkPreEvalPause(api, player, areaInfo, now)) return;

  try {
    const vitals = computeEffectiveVitals(api, player, areaInfo, POE2Cache);
    if (!vitals || vitals.vitalsValid === false) {
      recordWipeForensicsSample(api, player, areaInfo, lastHonourPct, now);
      lastTriggerStatus = 'Paused (vitals loading)';
      return;
    }

    lastVitals = Object.assign(_lastVitalsHold, vitals);
    lastHonourPct = vitals.honour && typeof vitals.honour.pct === 'number' ? vitals.honour.pct : -1;

    publishFlasksDepletedSignal(vitals);

    recordWipeForensicsSample(api, player, areaInfo, lastHonourPct, now);

    lastChaosState = readChaosRuinState(api, player, areaInfo, vitals, now, ruinThresh);

    if (!currentSettings.potionEnabled && !currentSettings.manaPotionEnabled && !currentSettings.disconnectEnabled) {
      lastTriggerStatus = 'All triggers disabled';
      return;
    }

    let evalObs = vitals;
    if (
      lastChaosState &&
      lastChaosState.active &&
      (!vitals.inChaosTrial || lastChaosState.ruinStacks > (vitals.chaosRuin || 0))
    ) {
      evalObs = {
        ...vitals,
        inChaosTrial: true,
        chaosRuin: Math.max(vitals.chaosRuin || 0, lastChaosState.ruinStacks || 0),
      };
    }

    const rolledBack = _triggerEngine.verifyPendingFlaskTaps(evalObs);
    if (rolledBack.length > 0) {
      for (let i = 0; i < rolledBack.length; i++) {
        if (rolledBack[i].slotKey === 'life') lastPotionTime = 0;
        else if (rolledBack[i].slotKey === 'mana') lastManaPotionTime = 0;
      }
      lastTriggerStatus = `Flask retry (${rolledBack[0].slotKey} tap swallowed)`;
    }

    const res = _triggerEngine.evaluate(evalObs, false, { collectTraces: false });
    if (res && res.matches && res.matches.length) {
      dispatchTriggerMatches(res.matches, evalObs, now);
    }
    if (
      currentSettings.potionEnabled &&
      lastPotionTime !== now &&
      shouldBlindLifeTap(
        evalObs,
        numSetting(currentSettings.threshold, DEFAULT_SETTINGS.threshold),
        _lastBlindLifeTapAt,
        now
      )
    ) {
      if (
        fireHealthFlask(Number.isInteger(evalObs.lifeFlaskSlot) ? evalObs.lifeFlaskSlot : 0, 'blind (belt unreadable)')
      ) {
        _lastBlindLifeTapAt = now;
      }
    }
  } catch (e) {
    console.error('[Chicken] Evaluation error:', e);
  }
}

function onTick() {
  evaluateSurvivalFrame('tick');
}

function onDraw() {
  evaluateSurvivalFrame('draw');
}

function getRecentEhpTelemetryCached(limit = 90) {
  const now = Date.now();
  if (now - _ehpSeriesAt < 150 && (_ehpSeriesCache.length > 0 || _bufferedFrameCount === 0)) {
    return { series: _ehpSeriesCache, bufferedCount: _bufferedFrameCount };
  }
  _ehpSeriesAt = now;
  const allSnaps = getRecentSnapshots(180);
  _bufferedFrameCount = allSnaps.length;
  const start = Math.max(0, allSnaps.length - limit);
  const series = [];
  for (let i = start; i < allSnaps.length; i++) {
    const s = allSnaps[i];
    if (!s) continue;
    const isSnapCI = s.maxHp === 1;
    const cur = isSnapCI ? s.es || 0 : (s.hp || 0) + (s.es || 0);
    const mx = isSnapCI ? Math.max(1, s.maxEs || 0) : Math.max(1, (s.maxHp || 0) + (s.maxEs || 0));
    series.push(Math.max(0, Math.min(100, (cur / mx) * 100)));
  }
  _ehpSeriesCache = series;
  return { series, bufferedCount: _bufferedFrameCount };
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

function resolveBuffPresentation(buff) {
  const rawId = String(buff?.name || '');
  const info = lookupBuffInfo(rawId);
  const ruin = Boolean(info?.isRuin || isRuinBuff(buff));
  _singleBuffScratch[0] = buff;
  let isAilment = ruin;
  if (!isAilment) {
    for (let g = 0; g < STATUS_GROUP_KEYS.length; g++) {
      if (hasAilmentGroup(_singleBuffScratch, STATUS_GROUP_KEYS[g])) {
        isAilment = true;
        break;
      }
    }
  }
  _singleBuffScratch[0] = null;

  const category = ruin ? 'Ruin' : info?.category || (isAilment ? 'Debuff' : 'Buff');
  const tone = BUFF_CATEGORY_TONE[category] || (isAilment ? 'amber' : 'muted');
  const displayName = info?.name || rawId;
  const description = info?.description || '';
  const charges = Number(buff?.charges) || 0;
  return { rawId, displayName, category, tone, description, isAilment, charges };
}

function drawVitalsCockpit(v, cs) {
  if (!v) return;
  const guardPct = v.guardedEhpPct ?? v.ehpPct;
  const lifeTone = guardPct < 35 ? 'err' : guardPct < 70 ? 'warn' : 'ok';
  withCard(ImGui, 'chk_dial_card', { tone: lifeTone, title: 'Live Vitals Cockpit', paddingX: 12, paddingY: 8 }, () => {
    const innerLifeFrac = v.isCI ? v.esPct / 100 : v.hpPct / 100;
    const outerEsFrac = v.esMax > 0 ? v.esPct / 100 : 0;
    const dualDisp = v.isCI ? '1/1 CI' : `${Math.round(v.hpPct)}%`;
    uiArcGauge(ImGui, v.isCI ? 'CI + ES' : 'Life + ES', innerLifeFrac, dualDisp, 'crimson', 25, {
      outerFraction: outerEsFrac,
      outerTone: 'info',
    });
    ImGui.sameLine(0, 14);
    uiArcGauge(ImGui, 'Pooled EHP', v.ehpPct / 100, `${Math.round(v.ehpPct)}%`, lifeTone, 25);
    ImGui.sameLine(0, 14);
    uiArcGauge(ImGui, 'Mana', v.manaPct / 100, `${Math.round(v.manaPct)}%`, 'info', 25);
    ImGui.sameLine(0, 14);

    if (cs && cs.active) {
      const ruinFrac = Math.max(0, Math.min(1, cs.ruinStacks / MAX_RUIN_STACKS));
      const ruinTone = cs.ruinStacks >= (cs.chickenThreshold || 5) ? 'err' : cs.ruinStacks >= 3 ? 'warn' : 'gold';
      uiArcGauge(ImGui, 'Ruin', ruinFrac, `${cs.ruinStacks}/${MAX_RUIN_STACKS}`, ruinTone, 25);
    } else {
      const hasHonour = Boolean(v.inSekhema && v.honour && (v.honour.pct >= 0 || v.honour.hasGhastlyScythe));
      const hFrac = hasHonour ? (v.honour.hasGhastlyScythe ? 1 : Math.max(0, v.honour.pct) / 100) : 0;
      const hDisp = hasHonour
        ? v.honour.hasGhastlyScythe
          ? 'SCYTHE'
          : `${Math.round(Math.max(0, v.honour.pct))}%`
        : 'N/A';
      uiArcGauge(
        ImGui,
        hasHonour && v.honour.hasGhastlyScythe ? 'Scythe' : 'Honour',
        hFrac,
        hDisp,
        hasHonour && v.honour.isLow ? 'err' : hasHonour ? 'gold' : 'muted',
        25
      );
    }

    ImGui.spacing();
    progressMeter(
      ImGui,
      v.ehpPct / 100,
      `Effective Pool ${Math.round(v.ehpCurrent)} / ${Math.round(v.ehpMax)} (${Math.round(v.ehpPct)}%)`,
      lifeTone
    );
  });
}

function drawAdvancedTuningAccordion(lifeVal, panicVal, ruinThresh) {
  withAccordion(
    ImGui,
    'chk_adv_acc',
    'Advanced Tuning & Cooldowns',
    () => {
      uiSliderInt(ImGui, 'Life Flask Threshold##chk_lth', lifeVal, 5, 95, {
        suffix: '%',
        defaultVal: DEFAULT_SETTINGS.threshold,
        tone: 'crimson',
        onChange: (val) => saveSetting('threshold', val),
      });
      uiSliderInt(
        ImGui,
        'Mana Flask Threshold##chk_mth',
        numSetting(currentSettings.manaThreshold, DEFAULT_SETTINGS.manaThreshold),
        5,
        95,
        {
          suffix: '%',
          defaultVal: DEFAULT_SETTINGS.manaThreshold,
          tone: 'info',
          onChange: (val) => saveSetting('manaThreshold', val),
        }
      );
      uiSliderInt(ImGui, 'Emergency Exit Threshold##chk_pth', panicVal, 5, 95, {
        suffix: '%',
        defaultVal: DEFAULT_SETTINGS.panicThreshold,
        tone: 'err',
        onChange: (val) => saveSetting('panicThreshold', val),
      });
      uiSliderInt(
        ImGui,
        'Sekhema Honour Exit##chk_hth',
        numSetting(currentSettings.honourExitThreshold, DEFAULT_SETTINGS.honourExitThreshold),
        2,
        50,
        {
          suffix: '%',
          defaultVal: DEFAULT_SETTINGS.honourExitThreshold,
          tone: 'gold',
          onChange: (val) => saveSetting('honourExitThreshold', val),
        }
      );
      uiSliderInt(ImGui, 'Trial of Chaos Ruin Exit##chk_rth', ruinThresh, 1, MAX_RUIN_STACKS, {
        suffix: `/${MAX_RUIN_STACKS}`,
        defaultVal: DEFAULT_SETTINGS.chaosRuinExitThreshold,
        tone: 'err',
        onChange: (val) => saveSetting('chaosRuinExitThreshold', val),
      });
      if (currentSettings.ghastlyScytheInstantExit === false) {
        uiSliderInt(
          ImGui,
          'Ghastly Scythe EHP Guard##chk_sth',
          numSetting(currentSettings.scytheExitThreshold, DEFAULT_SETTINGS.scytheExitThreshold),
          10,
          100,
          {
            suffix: '%',
            defaultVal: DEFAULT_SETTINGS.scytheExitThreshold,
            tone: 'warn',
            onChange: (val) => saveSetting('scytheExitThreshold', val),
          }
        );
      }

      gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 6 });

      uiSliderInt(
        ImGui,
        'Life Flask Cooldown##chk_pcd',
        numSetting(currentSettings.potionCooldown, DEFAULT_SETTINGS.potionCooldown),
        100,
        10000,
        {
          suffix: 'ms',
          defaultVal: DEFAULT_SETTINGS.potionCooldown,
          tone: 'ok',
          onChange: (val) => saveSetting('potionCooldown', val),
        }
      );
      uiSliderInt(
        ImGui,
        'Mana Flask Cooldown##chk_mcd',
        numSetting(currentSettings.manaPotionCooldown, DEFAULT_SETTINGS.manaPotionCooldown),
        100,
        10000,
        {
          suffix: 'ms',
          defaultVal: DEFAULT_SETTINGS.manaPotionCooldown,
          tone: 'info',
          onChange: (val) => saveSetting('manaPotionCooldown', val),
        }
      );
      uiSliderInt(
        ImGui,
        'Emergency Exit Cooldown##chk_ecd',
        numSetting(currentSettings.exitCooldown, DEFAULT_SETTINGS.exitCooldown),
        500,
        30000,
        {
          suffix: 'ms',
          defaultVal: DEFAULT_SETTINGS.exitCooldown,
          tone: 'err',
          onChange: (val) => saveSetting('exitCooldown', val),
        }
      );
      uiSliderInt(
        ImGui,
        'Area Transition Grace##chk_grace',
        numSetting(currentSettings.gracePeriodMs, DEFAULT_SETTINGS.gracePeriodMs),
        0,
        5000,
        {
          suffix: 'ms',
          defaultVal: DEFAULT_SETTINGS.gracePeriodMs,
          tone: 'muted',
          onChange: (val) => saveSetting('gracePeriodMs', val),
        }
      );
    },
    { defaultOpen: isExpertMode(), tone: 'gold', badge: 'TUNING' }
  );
}

function drawSurvivalTab(v, cs, mvs) {
  const ruinThresh = syncSharedRuinThreshold();
  const panicVal = numSetting(currentSettings.panicThreshold, DEFAULT_SETTINGS.panicThreshold);
  const lifeVal = numSetting(currentSettings.threshold, DEFAULT_SETTINGS.threshold);

  withCard(ImGui, 'chk_presets_card', { tone: 'gold', title: '1-Click Survival Presets', paddingY: 6 }, () => {
    const activePreset = detectActivePresetId();
    const picked = uiPresetStrip(ImGui, 'chk_presets', SURVIVAL_PRESETS, activePreset, {
      tone: 'gold',
    });
    if (picked) {
      applySurvivalPreset(picked);
    }
  });

  withCard(ImGui, 'chk_core_card', { tone: 'gold', title: 'Core Toggles' }, () => {
    ImGui.textColored(PALETTE.textMuted, 'Core Toggles: Hybrid Life + Energy Shield protection');
    uiHelpMarker(
      ImGui,
      'Hybrid Pooled Guard checks BOTH raw Life (protects against ES-bypassing Bleed/Poison) and pooled Life+ES.',
      { sameLine: true }
    );
    if (
      uiToggle(ImGui, 'Auto Life Flask##chk', mvs.potion, {
        tone: 'crimson',
        desc: 'Fires belt Life Flask when raw unreserved Life drops below threshold (skipped on CI)',
      })
    ) {
      saveSetting('potionEnabled', mvs.potion.value);
    }
    if (
      uiToggle(ImGui, 'Auto Mana Flask##chk', mvs.mana, {
        tone: 'info',
        desc: 'Fires belt Mana Flask when unreserved Mana drops below threshold',
      })
    ) {
      saveSetting('manaPotionEnabled', mvs.mana.value);
    }
    if (
      uiToggle(ImGui, 'Emergency Exit##chk', mvs.exit, {
        tone: 'err',
        desc: 'Instantly exits to character select on critical EHP, raw Life, Sekhema Honour, or Chaos Ruin',
      })
    ) {
      saveSetting('disconnectEnabled', mvs.exit.value);
    }
    if (
      uiToggle(ImGui, 'Hybrid Pooled Life + ES Guard##chk', mvs.pooledEhp, {
        tone: 'gold',
        desc: 'Monitors BOTH raw Life (ES-bypassing Bleed/Poison) and pooled Life+ES simultaneously',
      })
    ) {
      saveSetting('usePooledEhp', mvs.pooledEhp.value);
    }

    gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 5 });

    const railVals = [Math.min(panicVal, lifeVal - 5), Math.max(lifeVal, panicVal + 5)];
    ImGui.textColored(PALETTE.textSecondary, 'Drag Exit (crimson) & Flask (amber):');
    uiHelpMarker(ImGui, 'Red handle sets Emergency Exit %. Amber handle sets Auto Life Flask %.', {
      sameLine: true,
    });
    if (
      uiSliderN(ImGui, 'chk_survival_rail', railVals, 5, 95, {
        labels: ['Exit', 'Flask'],
        colors: [colorToU32(PALETTE.crimson), colorToU32(PALETTE.amber), colorToU32(PALETTE.emerald)],
        step: 1,
        minGap: 5,
        format: (val) => `${Math.round(val)}%`,
      })
    ) {
      const nextPanic = Math.round(railVals[0]);
      const nextThresh = Math.round(railVals[1]);
      currentSettings.panicThreshold = nextPanic;
      currentSettings.threshold = nextThresh;
      Settings.setMultiple(PLUGIN_NAME, { panicThreshold: nextPanic, threshold: nextThresh });
      _rulesDirty = true;
    }
    uiWrappedText(
      ImGui,
      `Exit: ${panicVal}% | Life: ${lifeVal}% | Mana: ${numSetting(currentSettings.manaThreshold, DEFAULT_SETTINGS.manaThreshold)}% | Honour: ${numSetting(currentSettings.honourExitThreshold, DEFAULT_SETTINGS.honourExitThreshold)}% | Ruin: ${ruinThresh}/${MAX_RUIN_STACKS}`,
      PALETTE.textMuted
    );
  });

  withCard(ImGui, 'chk_guards_card', { tone: 'amber', title: 'Trial & Flask Safety Guards' }, () => {
    if (
      !currentSettings.disconnectEnabled &&
      (currentSettings.honourExitEnabled !== false || currentSettings.chaosRuinExitEnabled !== false)
    ) {
      statusBadge(ImGui, 'ENABLE EMERGENCY EXIT TO ARM TRIAL EXITS', 'warn');
      ImGui.spacing();
    }
    if (
      uiToggle(ImGui, 'Slam Mode (ignore active flask)##chk', mvs.slam, {
        tone: 'gold',
        desc: 'Re-fires Life Flask immediately after cooldown even while flask recovery buff is active',
      })
    ) {
      saveSetting('slamMode', mvs.slam.value);
    }
    if (
      uiToggle(ImGui, 'Sekhema Honour Exit##chk', mvs.honourExit, {
        tone: 'warn',
        desc: 'Exits Trial of the Sekhemas before fatal Honour depletion (requires Emergency Exit)',
      })
    ) {
      saveSetting('honourExitEnabled', mvs.honourExit.value);
    }
    const scythePctLabel = numSetting(currentSettings.scytheExitThreshold, DEFAULT_SETTINGS.scytheExitThreshold);
    if (
      uiToggle(ImGui, 'Instant Ghastly Scythe / 1-Honour Exit##chk', mvs.scytheInstant, {
        tone: 'err',
        desc: `Exits immediately if Ghastly Scythe or 1 Max Honour is active without waiting for EHP < ${scythePctLabel}%`,
      })
    ) {
      saveSetting('ghastlyScytheInstantExit', mvs.scytheInstant.value);
    }
    if (
      uiToggle(ImGui, 'Trial of Chaos Ruin Exit Veto##chk', mvs.chaosRuin, {
        tone: 'err',
        desc: `Synced live with Chaos Trial Helper (currently exits at ${ruinThresh}/${MAX_RUIN_STACKS} Ruin stacks)`,
      })
    ) {
      saveSetting('chaosRuinExitEnabled', mvs.chaosRuin.value);
    }
    const preFrzVal = Math.max(
      50,
      Math.min(100, numSetting(currentSettings.preFreezeExitThreshold, DEFAULT_SETTINGS.preFreezeExitThreshold))
    );
    if (
      uiToggle(ImGui, 'Pre-Freeze Buildup Exit (HC Guard)##chk', mvs.preFreezeExit, {
        tone: 'info',
        desc: `Exits immediately when live Freeze buildup reaches ${preFrzVal}%`,
      })
    ) {
      saveSetting('preFreezeExitEnabled', mvs.preFreezeExit.value);
    }
    if (mvs.preFreezeExit.value) {
      uiSliderInt(ImGui, 'Pre-Freeze Exit Threshold##chk_pfrz', preFrzVal, 50, 100, {
        suffix: '%',
        defaultVal: DEFAULT_SETTINGS.preFreezeExitThreshold,
        tone: 'info',
        compact: true,
        onChange: (val) => saveSetting('preFreezeExitThreshold', val),
      });
    }
  });

  if (v) {
    const rows = [
      [
        'Effective HP',
        `${Math.round(v.ehpCurrent)} / ${Math.round(v.ehpMax)} (${Math.round(v.ehpPct)}%)`,
        v.ehpPct < 35 ? 'err' : 'ok',
      ],
      [
        'Unreserved Life',
        v.isCI
          ? '1 / 1 (Chaos Inoculation)'
          : `${Math.round(v.hpCurrent)} / ${Math.round(v.unreservedMaxLife)} (${Math.round(v.hpPct)}%)`,
        v.isCI ? 'info' : 'crimson',
      ],
      ['Energy Shield', `${Math.round(v.esCurrent)} / ${Math.round(v.esMax)} (${Math.round(v.esPct)}%)`, 'info'],
      [
        'Unreserved Mana',
        `${Math.round(v.manaCurrent)} / ${Math.round(v.unreservedMaxMana)} (${Math.round(v.manaPct)}%)`,
        'info',
      ],
      ['Flask / Exit Counts', `${flaskTriggeredCount} Flask / ${exitTriggeredCount} Exit`, 'gold'],
    ];
    if (v.spiritMax > 0) {
      rows.push([
        'Spirit Pool',
        `${Math.round(v.spiritCur)} / ${Math.round(v.spiritMax)} (${Math.round(v.spiritPct)}%)`,
        'gold',
      ]);
    }
    if (v.freezeBuildupPct > 0) {
      rows.push([
        'Freeze Buildup',
        v.freezeBuildupPct >= 100 ? 'FROZEN (100%)' : `${Math.round(v.freezeBuildupPct)}%`,
        v.freezeBuildupPct >= 75 ? 'err' : 'info',
      ]);
    }
    if (cs && cs.active) {
      rows.push([
        'Chaos Trial Ruin',
        `${cs.ruinStacks} / ${MAX_RUIN_STACKS} (Chicken @ ${cs.chickenThreshold})`,
        cs.ruinStacks >= cs.chickenThreshold ? 'err' : 'warn',
      ]);
    }
    infoCard(ImGui, 'Live Survival Telemetry', rows, { tone: 'info', id: 'chk_telem_info' });
  } else {
    uiEmptyState(ImGui, 'Awaiting Combat Area', 'Enter a map or trial zone to stream live vitals telemetry.', {
      tone: 'muted',
    });
  }

  drawAdvancedTuningAccordion(lifeVal, panicVal, ruinThresh);
}

function drawBeltFlasksAndCharms(v) {
  withCard(ImGui, 'chk_flasks_card', { tone: 'info', title: 'Live Belt Flasks & PoE2 Charms' }, () => {
    const slots = ((v && v.flaskSlots) || []).filter(Boolean);
    const charms = (v && Array.isArray(v.charmSlots) ? v.charmSlots : []).filter(Boolean);

    if (charms.length > 0) {
      const usable = v.usableCharmCount || 0;
      const empty = v.emptyCharmCount || 0;
      statusBadge(ImGui, `BELT CHARMS ${usable}/${charms.length} READY`, empty > 0 ? 'warn' : 'ok');
      uiHelpMarker(ImGui, 'PoE2 Belt Charms automatically trigger on Freeze, Bleed, Stun, Poison & Curses.', {
        sameLine: true,
      });
      ImGui.spacing();
    }

    if (slots.length) {
      const flTblFlags =
        (ImGui.TableFlags?.BordersInnerV ?? 512) |
        (ImGui.TableFlags?.SizingStretchProp ?? 24576) |
        (ImGui.TableFlags?.NoSavedSettings ?? 16);
      const colStretch = ImGui.TableColumnFlags?.WidthStretch ?? 8;
      withTable(ImGui, 'chk_flask_tbl', 4, flTblFlags, 0, 0, () => {
        ImGui.tableSetupColumn('Slot', colStretch, 2.4);
        ImGui.tableSetupColumn('Charges', colStretch, 0.8);
        ImGui.tableSetupColumn('Per Use', colStretch, 0.8);
        ImGui.tableSetupColumn('Status', colStretch, 0.9);
        ImGui.tableHeadersRow();
        for (let i = 0; i < slots.length; i++) {
          const fl = slots[i];
          ImGui.tableNextRow();
          ImGui.tableNextColumn();
          const kindLbl = fl.isCharm ? 'Charm' : fl.isLife ? 'Life' : fl.isMana ? 'Mana' : 'Util';
          ImGui.text(escImGui(`${fl.isCharm ? 'Charm' : 'Flask'} ${fl.slot + 1} (${fl.baseName || kindLbl})`));
          ImGui.tableNextColumn();
          ImGui.text(escImGui(fl.current !== null ? `${fl.current}` : '-'));
          ImGui.tableNextColumn();
          ImGui.text(escImGui(fl.perUse !== null ? `${fl.perUse}` : '-'));
          ImGui.tableNextColumn();
          statusBadge(ImGui, fl.canUse ? 'READY' : 'EMPTY', fl.canUse ? 'ok' : 'err');
        }
      });
    } else {
      ImGui.textColored(PALETTE.textMuted, 'No live belt flask or charm charges read yet.');
    }
  });
}

function drawActiveBuffsCard(player) {
  withCard(ImGui, 'chk_buffs_card', { tone: 'gold', title: 'Active Player Buffs & Debuffs (PoE2 1.0 Catalog)' }, () => {
    const nextFilter = segmentedTabs(ImGui, 'chk_buff_filter', BUFF_FILTER_TABS, _buffFilterTab, {
      tone: 'gold',
      height: 24,
    });
    if (typeof nextFilter === 'string') {
      _buffFilterTab = nextFilter;
    }
    ImGui.spacing();

    const buffs = player && Array.isArray(player.buffs) ? player.buffs : [];
    if (!buffs.length) {
      ImGui.textColored(PALETTE.textMuted, 'No active player buffs or debuffs.');
      return;
    }
    const negRows = [];
    const posRows = [];
    for (let i = 0; i < buffs.length; i++) {
      const b = buffs[i];
      if (!b || !b.name) continue;
      const pres = resolveBuffPresentation(b);
      const isNeg = pres.category === 'Ruin' || pres.category === 'Debuff' || pres.category === 'Hex' || pres.isAilment;
      if (_buffFilterTab === 'debuff' && !isNeg) continue;
      if (_buffFilterTab === 'buff' && isNeg) continue;
      if (isNeg) negRows.push(pres);
      else posRows.push(pres);
    }
    const ordered = negRows.length > 0 ? negRows.concat(posRows) : posRows;
    const shownLimit = Math.min(20, ordered.length);
    for (let i = 0; i < shownLimit; i++) {
      const pres = ordered[i];
      statusBadge(ImGui, pres.category.toUpperCase(), pres.tone);
      ImGui.sameLine(0, 6);
      const rawLbl = `${pres.displayName}${pres.charges > 1 ? ` x${pres.charges}` : ''}`;
      const label = rawLbl.length > 42 ? `${rawLbl.slice(0, 40)}..` : rawLbl;
      const col = pres.category === 'Ruin' ? PALETTE.crimson : pres.isAilment ? PALETTE.amber : PALETTE.textPrimary;
      ImGui.textColored(col, escImGui(label));
      if (typeof ImGui.isItemHovered === 'function' && ImGui.isItemHovered()) {
        const tip = pres.description ? `${pres.displayName}\n${pres.description}\nID: ${pres.rawId}` : pres.rawId;
        uiTooltip(ImGui, tip);
      }
    }
    if (shownLimit === 0) {
      ImGui.textColored(PALETTE.textMuted, 'No matching buffs in selected filter.');
    } else if (ordered.length > shownLimit) {
      ImGui.textColored(PALETTE.textMuted, escImGui(`+${ordered.length - shownLimit} more matching buffs...`));
    }
  });
}

function drawFlasksCharmsBuffsTab(v, player, mvs) {
  drawBeltFlasksAndCharms(v);
  drawActiveBuffsCard(player);

  withAccordion(
    ImGui,
    'chk_ail_acc',
    'Legacy Ailment Life-Flask Overrides',
    () => {
      uiWrappedText(
        ImGui,
        'PoE2 1.0 uses Belt Charms for ailments by default. Enable below only if using a unique/custom curing Life Flask.',
        PALETTE.textMuted
      );
      if (v && v.isCI) {
        statusBadge(ImGui, 'CI ACTIVE - LIFE FLASK AILMENT RULES AUTO-BYPASSED', 'info');
        ImGui.spacing();
      }
      if (
        uiToggle(ImGui, 'Cure Bleeding / Corrupted Blood##chk', mvs.cureBleed, {
          tone: 'err',
          desc: 'Triggers Life Flask on bleeding, ruptured_bleeding, or corrupted_blood',
        })
      ) {
        saveSetting('flaskCureBleed', mvs.cureBleed.value);
      }
      if (
        uiToggle(ImGui, 'Cure Poison / Gas Cloud##chk', mvs.curePoison, {
          tone: 'ok',
          desc: 'Triggers Life Flask on poison stacks, caustic_cloud, or ground_desecration',
        })
      ) {
        saveSetting('flaskCurePoison', mvs.curePoison.value);
      }
      if (
        uiToggle(ImGui, 'Cure Freeze / Sanctum Frozen##chk', mvs.cureFreeze, {
          tone: 'info',
          desc: 'Triggers Life Flask on frozen or sanctum_frozen immobilize debuffs',
        })
      ) {
        saveSetting('flaskCureFreeze', mvs.cureFreeze.value);
      }
      if (
        uiToggle(ImGui, 'Cure Hex / Mark Curses##chk', mvs.cureCurse, {
          tone: 'warn',
          desc: 'Triggers Life Flask when cursed by Temporal Chains, Vulnerability, or Marks',
        })
      ) {
        saveSetting('flaskCureCurse', mvs.cureCurse.value);
      }
    },
    { defaultOpen: isExpertMode(), tone: 'muted', badge: 'POE2 CHARMS' }
  );
}

export function formatChickenWipeReport(report) {
  if (!report || typeof report !== 'object') return 'No wipe report recorded.';
  const lines = [
    `[Chicken Wipe Forensics] Killer: ${report.probableKiller || 'Unknown'}`,
    `Area: ${report.areaName || report.areaId || 'unknown'} | Goal: ${report.goalOwner || '-'} | Frames: ${report.frameCount || 0}`,
  ];
  const peakFrz = Number(report.peakFreezePct) || 0;
  if (report.killedWhileFrozen || peakFrz > 0) {
    lines.push(`Freeze: ${report.killedWhileFrozen ? 'FROZEN (100%)' : `${Math.round(peakFrz)}% peak`}`);
  }
  const fl = report.lastLivingFlaskState;
  if (fl && fl.lifeKnown) {
    lines.push(
      `Last Living Life Flask (${fl.ageMs ?? 0}ms): ${fl.lifeEmpty ? 'EMPTY' : `${fl.lifeUsesLeft} uses`} (${fl.lifeCharges}/${fl.lifeMaxCharges})`
    );
  }
  if (Array.isArray(report.bossActions10s) && report.bossActions10s.length > 0) {
    const trail = report.bossActions10s
      .slice(-3)
      .map((b) => `${b.bossName}:${b.actionName || b.animationName}(${b.agoMs}ms)`)
      .join(' -> ');
    lines.push(`Boss Trail (10s): ${trail}`);
  }
  return lines.join('\n');
}

function drawWipeForensicsTab(mvs) {
  const { series: ehpSeries, bufferedCount } = getRecentEhpTelemetryCached(90);
  const panicVal = numSetting(currentSettings.panicThreshold, DEFAULT_SETTINGS.panicThreshold);
  const lifeVal = numSetting(currentSettings.threshold, DEFAULT_SETTINGS.threshold);

  withCard(ImGui, 'chk_wf_card', { tone: 'err', title: 'Death Replay & Wipe Forensics (Last 3s)' }, () => {
    if (
      uiToggle(ImGui, 'Enable Death Replay Log##chk', mvs.forensics, {
        tone: 'gold',
        desc: 'Saves the last 3 seconds of vitals, buffs, hazards, and actions to a replay log on death',
      })
    ) {
      saveSetting('wipeForensicsEnabled', mvs.forensics.value);
    }
    if (
      uiConfirmButton(ImGui, 'Clear Forensics Ring##chk', {
        id: 'chk_clear_ring',
        confirmLabel: 'Confirm Clear?',
        width: 170,
        height: 24,
        tooltip: 'Clears the 180-frame in-memory forensics ring buffer.',
      })
    ) {
      resetWipeForensics();
      _ehpSeriesCache = [];
      _bufferedFrameCount = 0;
      _ehpSeriesAt = 0;
    }
    ImGui.sameLine(0, 10);
    ImGui.textColored(PALETTE.textMuted, escImGui(`Buffered Frames: ${bufferedCount} / 180`));
    uiHelpMarker(ImGui, 'Hover the graph to scrub frame-by-frame. Dashed lines show Exit & Life Flask thresholds.', {
      sameLine: true,
    });

    ImGui.spacing();
    uiSparkline(ImGui, 'chk_wf_ehp_spark', ehpSeries, {
      height: 68,
      min: 0,
      max: 100,
      tone: 'err',
      unit: '%',
      decimals: 1,
      label: '3-Second EHP Forensics Trace (last 90 frames)',
      thresholds: [
        { value: panicVal, tone: 'crimson', label: `Exit ${panicVal}%` },
        { value: lifeVal, tone: 'amber', label: `Flask ${lifeVal}%` },
      ],
    });
  });

  const report = getLastWipeReport();
  if (report) {
    const fl = report.lastLivingFlaskState;
    const peakFrz = Number(report.peakFreezePct) || 0;
    const wipeRows = [
      ['Probable Killer', report.probableKiller || 'Unknown', 'err'],
      ['Timestamp', report.timestampIso || '?', 'warn'],
      ['Area', report.areaName || report.areaId || 'unknown', 'warn'],
      ['Goal Owner', report.goalOwner || '-', 'info'],
      ['Frames / Packets', `${report.frameCount || 0} / ${(report.lastPackets || []).length}`, 'gold'],
      ['Final Buffs / Hazards', `${(report.finalBuffs || []).length} / ${(report.finalHazards || []).length}`, 'warn'],
    ];
    if (report.killedWhileFrozen || peakFrz > 0) {
      wipeRows.push([
        'Freeze Peak',
        report.killedWhileFrozen ? 'FROZEN (100%)' : `${Math.round(peakFrz)}%`,
        report.killedWhileFrozen ? 'err' : 'warn',
      ]);
    }
    if (fl && fl.lifeKnown) {
      wipeRows.push([
        'Last Living Life Flask',
        fl.lifeEmpty
          ? `EMPTY (${fl.lifeCharges}/${fl.lifeMaxCharges})`
          : `${fl.lifeUsesLeft} uses (${fl.lifeCharges}/${fl.lifeMaxCharges})`,
        fl.lifeEmpty ? 'err' : 'ok',
      ]);
    }
    if (Array.isArray(report.bossActions10s) && report.bossActions10s.length > 0) {
      const trail = report.bossActions10s
        .slice(-3)
        .map((b) => `${b.bossName}:${b.actionName || b.animationName}`)
        .join(' -> ');
      wipeRows.push(['Boss Trail (10s)', trail, 'gold']);
    }
    infoCard(ImGui, 'Last Wipe Report', wipeRows, { tone: 'err', id: 'chk_wipe_info' });
    if (
      uiButton(ImGui, 'Copy Wipe Forensics Report##chk_copy_wf', {
        variant: 'secondary',
        tone: 'gold',
        height: 22,
        compact: true,
      })
    ) {
      if (typeof ImGui.setClipboardText === 'function') {
        ImGui.setClipboardText(formatChickenWipeReport(report));
        pushToast('Wipe Forensics', 'Copied death report to clipboard.', 'gold', 2.4);
      }
    }
    if (Array.isArray(report.lastPackets) && report.lastPackets.length) {
      withCard(ImGui, 'chk_wipe_pkts', { tone: 'muted', title: 'Final Outgoing Packets' }, () => {
        for (let i = 0; i < report.lastPackets.length; i++) {
          const pk = report.lastPackets[i];
          uiWrappedText(ImGui, `[${pk.tag}] (${pk.len}B) ${pk.hex}`, PALETTE.textMuted);
        }
      });
    }
  } else {
    uiEmptyState(ImGui, 'No Wipe Recorded', 'Death forensics reports will appear here automatically on player death.', {
      tone: 'ok',
    });
  }
}

function getChickenMVs() {
  return {
    potion: getCachedMV(ImGui, 'chk_mv_potion', !!currentSettings.potionEnabled),
    mana: getCachedMV(ImGui, 'chk_mv_mana', !!currentSettings.manaPotionEnabled),
    exit: getCachedMV(ImGui, 'chk_mv_exit', !!currentSettings.disconnectEnabled),
    pooledEhp: getCachedMV(ImGui, 'chk_mv_pooled', !!currentSettings.usePooledEhp),
    slam: getCachedMV(ImGui, 'chk_mv_slam', currentSettings.slamMode !== false),
    honourExit: getCachedMV(ImGui, 'chk_mv_honour', currentSettings.honourExitEnabled !== false),
    scytheInstant: getCachedMV(ImGui, 'chk_mv_scythe', currentSettings.ghastlyScytheInstantExit !== false),
    chaosRuin: getCachedMV(ImGui, 'chk_mv_chaos_ruin', currentSettings.chaosRuinExitEnabled !== false),
    preFreezeExit: getCachedMV(ImGui, 'chk_mv_prefreeze', !!currentSettings.preFreezeExitEnabled),
    cureBleed: getCachedMV(ImGui, 'chk_mv_bleed', !!currentSettings.flaskCureBleed),
    curePoison: getCachedMV(ImGui, 'chk_mv_poison', !!currentSettings.flaskCurePoison),
    cureFreeze: getCachedMV(ImGui, 'chk_mv_freeze', !!currentSettings.flaskCureFreeze),
    cureCurse: getCachedMV(ImGui, 'chk_mv_curse', !!currentSettings.flaskCureCurse),
    forensics: getCachedMV(ImGui, 'chk_mv_forensics', currentSettings.wipeForensicsEnabled !== false),
  };
}

function onDrawUI() {
  if (typeof Plugins !== 'undefined' && typeof Plugins.isUiVisible === 'function' && !Plugins.isUiVisible()) return;

  const mvs = getChickenMVs();

  withTheme(ImGui, () => {
    const winW = 560;
    const winH = 620;
    const pos = clampWindowPos(640, 20, winW, winH);
    setStandaloneWindowHints(ImGui, {
      size: { x: winW, y: winH },
      pos,
      cond: ImGui.Cond?.FirstUseEver ?? 4,
    });

    withWindow(ImGui, 'Chicken - Survival & Forensics', null, ImGui.WindowFlags.None, () => {
      const player = POE2Cache.getLocalPlayer();
      const v = lastVitals;
      const cs = lastChaosState;
      const aliveTone = player ? (player.isAlive ? 'ok' : 'err') : 'warn';
      const aliveText = player ? (player.isAlive ? 'ONLINE' : 'DEAD') : 'WAITING';

      const embedded = isEmbeddedWindowMode();
      if (!embedded) {
        gradientHeaderBar(ImGui, 'Chicken Survival & Forensics', {
          tone: (v && v.ehpPct < 35) || (cs && cs.ruinStacks >= (cs.chickenThreshold || 5)) ? 'err' : 'gold',
          badge: aliveText,
          badgeTone: aliveTone,
          subtitle: (player && player.playerName) || 'Awaiting character',
        });
      }

      statusBadge(ImGui, lastTriggerStatus, v && v.ehpPct < 35 ? 'err' : 'info');
      if (cs && cs.active) {
        ImGui.sameLine(0, 6);
        statusBadge(
          ImGui,
          `RUIN ${cs.ruinStacks}/${cs.maxRuin}`,
          cs.ruinStacks >= (cs.chickenThreshold || 5) ? 'err' : cs.ruinStacks >= 3 ? 'warn' : 'gold'
        );
      }
      if (!embedded) {
        ImGui.sameLine(0, 8);
        uiExpertToggle(ImGui, 'chk_expert', { compact: true });
        ImGui.sameLine(0, 6);
        const isDocked =
          typeof Plugins !== 'undefined' && typeof Plugins.isDocked === 'function' && Plugins.isDocked(PLUGIN_NAME);
        if (dockButton(ImGui, isDocked ? 'Undock' : 'Dock', isDocked, 80, 24)) {
          if (typeof Plugins !== 'undefined') {
            if (isDocked && typeof Plugins.undock === 'function') Plugins.undock(PLUGIN_NAME);
            else if (!isDocked && typeof Plugins.dock === 'function') Plugins.dock(PLUGIN_NAME);
          }
        }
      }

      ImGui.spacing();
      drawVitalsCockpit(v, cs);
      gradientDivider(ImGui, { tone: 'gold', thickness: 1.5, spacingY: 6 });

      const setSelFlag = ImGui.TabItemFlags?.SetSelected ?? 2;
      const wantTab = _pendingSelectTab;
      _pendingSelectTab = '';
      if (embedded) {
        if (wantTab) _activeTab = wantTab;
        const curTab = _activeTab === 'flasks' || _activeTab === 'forensics' ? _activeTab : 'survival';
        _activeTab = segmentedTabs(
          ImGui,
          'chicken_seg_tabs',
          [
            { id: 'survival', label: 'Survival' },
            { id: 'flasks', label: 'Flasks & Buffs' },
            { id: 'forensics', label: 'Forensics' },
          ],
          curTab,
          { tone: 'gold', height: 24 }
        );
        ImGui.spacing();
        if (_activeTab === 'flasks') drawFlasksCharmsBuffsTab(v, player, mvs);
        else if (_activeTab === 'forensics') drawWipeForensicsTab(mvs);
        else drawSurvivalTab(v, cs, mvs);
      } else {
        withTabBar(ImGui, 'chicken_tabs', 0, () => {
          withTabItem(ImGui, 'Survival & Thresholds', null, wantTab === 'survival' ? setSelFlag : 0, () => {
            _activeTab = 'survival';
            drawSurvivalTab(v, cs, mvs);
          });
          withTabItem(ImGui, 'Flasks, Charms & Buffs', null, wantTab === 'flasks' ? setSelFlag : 0, () => {
            _activeTab = 'flasks';
            drawFlasksCharmsBuffsTab(v, player, mvs);
          });
          withTabItem(ImGui, 'Wipe Forensics', null, wantTab === 'forensics' ? setSelFlag : 0, () => {
            _activeTab = 'forensics';
            drawWipeForensicsTab(mvs);
          });
        });
      }
    });
  });
}

function onEnable() {
  loadPlayerSettings();
  syncSharedRuinThreshold();
  _rulesDirty = true;
}

function onDisable() {
  if (MB && typeof MB.release === 'function') MB.release('chicken');
  if (typeof POE2Cache.releaseMovementLock === 'function') POE2Cache.releaseMovementLock('chicken');
  POE2Cache.flasksDepleted = false;
  POE2Cache.lifeFlaskEmpty = false;
  updateFlaskRefillRequest(false, Date.now());
  _exitBreaker.reset();
  _lastBlindLifeTapAt = 0;
  _triggerEngine.reset();
  resetTriggerEngineCaches();
  lastVitals = null;
  lastChaosState = null;
  lastHonourPct = -1;
  lastPotionTime = 0;
  lastManaPotionTime = 0;
  lastExitTime = 0;
  lastAreaKey = '';
  areaTransitionGraceUntil = 0;
  _areaGraceEnteredAt = 0;
  _lastEvaluatedFrame = -1;
  _lastZeroTickAt = 0;
  _lastChaosEvalAt = 0;
  _lastPublishedRuin = -1;
  _graceStartPos = null;
  _graceStartHp = -1;
  _graceStartEs = -1;
  _ehpSeriesCache = [];
  _bufferedFrameCount = 0;
  _ehpSeriesAt = 0;
  _chaosAlertCacheKey = '';
  _chaosAlertCacheVal = null;
}

onSessionReset(() => {
  currentPlayerName = '';
  currentSettings = { ...DEFAULT_SETTINGS };
  _lastSyncedSharedRuin = DEFAULT_RUIN_CHICKEN_THRESHOLD;
  flaskTriggeredCount = 0;
  exitTriggeredCount = 0;
  lastTriggerStatus = 'Idle';
  _rulesDirty = true;
  onDisable();
});

export function setChickenActiveTab(tabId) {
  if (tabId === 'survival' || tabId === 'flasks' || tabId === 'forensics') {
    _activeTab = tabId;
    _pendingSelectTab = tabId;
  }
}

export function getChickenDebugState() {
  return {
    settings: { ...currentSettings },
    activeTab: _activeTab,
    lastTriggerStatus,
    lastChaosState: lastChaosState ? { ...lastChaosState } : null,
    lastVitals: lastVitals ? { ...lastVitals } : null,
    flaskTriggeredCount,
    exitTriggeredCount,
    sharedRuinThreshold: getSharedRuinThreshold(),
  };
}

export const chickenPlugin = {
  onTick,
  onDraw,
  onDrawUI,
  onEnable,
  onDisable,
};

console.log('[Chicken] Loaded PoE2 1.0 survival & forensics plugin');
