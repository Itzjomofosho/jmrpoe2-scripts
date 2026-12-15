import { POE2Cache } from '../poe2_cache.js';
import { Settings, coerceScalarToDefaultType } from '../Settings.js';
import { onSessionReset } from '../core/unified_menu_host.js';
import { createSafeStore, ensureParentDir } from '../core/safe_store.js';
import { GOAL_BANDS } from '../core/goal_arbiter.js';
import { miOwner } from '../movement_intents.js';
import { getLearnedAreaHash16Map, learnAreaHash16 } from '../core/world_navigator.js';
import { noteRealProgress } from '../core/nav/progress_feed.js';

export const PLUGIN_NAME = 'quest_automator';
export const QUEST_STATE_FILE = '../../data/quest_state.json';

export const QUEST_STATE = Object.freeze({
  IDLE: 'IDLE',
  PLANNING: 'PLANNING',
  TRAVELING_WORLD: 'TRAVELING_WORLD',
  EXPLORING_ZONE: 'EXPLORING_ZONE',
  APPROACHING_TARGET: 'APPROACHING_TARGET',
  TALKING_NPC: 'TALKING_NPC',
  INTERACTING_OBJECT: 'INTERACTING_OBJECT',
  WAITING_SUMMON: 'WAITING_SUMMON',
  WAITING_BLOCKER: 'WAITING_BLOCKER',
  FIGHTING_BOSS: 'FIGHTING_BOSS',
  CLEARING_PATH: 'CLEARING_PATH',
  LOOTING_QUEST_ITEM: 'LOOTING_QUEST_ITEM',
  USING_QUEST_ITEM: 'USING_QUEST_ITEM',
  TOWN_SERVICE: 'TOWN_SERVICE',
  DEATH_RECOVERY: 'DEATH_RECOVERY',
  SUSPENDED: 'SUSPENDED',
  COMPLETE: 'COMPLETE',
});

export const QUEST_MOV = Object.freeze({
  dodge: miOwner('quest-dodge', GOAL_BANDS.SURVIVAL),
  boss: miOwner('quest-boss', GOAL_BANDS.BOSS_SUBAREA),
  interact: miOwner('quest-interact', GOAL_BANDS.ENGAGED_MECH),
  npc: miOwner('quest-npc', GOAL_BANDS.ENGAGED_MECH),
  loot: miOwner('quest-loot', GOAL_BANDS.MAINT_LOOT),
  travel: miOwner('quest-travel', GOAL_BANDS.PROGRESSION),
  explore: miOwner('quest-explore', GOAL_BANDS.PROGRESSION),
});

export const DEFAULT_CHOICES = Object.freeze({
  act1Charm: 'thawing',
  act2Relic: 'charm_charges',
  act3Venom: 'stun_threshold',
  act4PrisonFlask: 'life_flask',
  act4Tattoos: 'resistances',
  act4SharkFin: 'skill_gem',
});

export const DEFAULT_SETTINGS = Object.freeze({
  enabled: false,
  questNavGoTo: true,
  hotkey: 'F8',
  hotkeyCtrl: false,
  hotkeyShift: false,
  hotkeyAlt: false,
  mode: 'full_rewards',
  includePassives: true,
  includeSpirit: true,
  includeResistances: true,
  includeLife: true,
  includePermanentBuffs: true,
  includeTrials: true,
  includeBenches: true,
  autoConsumeQuestBooks: true,
  autoPickupQuestItems: true,
  autoActivateWaypoints: true,
  autoActivateCheckpoints: true,
  autoUseHealingWell: true,
  autoTownMaintenance: true,
  autoTownTripOnFullBag: true,
  townTripFreeSlots: 8,
  autoIdentifyAtHoodedOne: true,
  autoSalvageBench: true,
  autoDisenchant: true,
  autoVendorSell: true,
  autoStashItems: true,
  autoSpendPassives: false,
  escalatingGoalBans: false,
  useExtractedQuestStates: false,
  autoIdentifyWithWisdomScroll: true,
  autoGrind: true,
  protectUniques: true,
  protectRares: false,
  protectValuableChaosThreshold: 2,
  keepWisdomScrolls: true,
  autoReviveOnDeath: true,
  autoDodgeEnabled: true,
  clearBlockingMonsters: true,
  combatEngageRadius: 72,
  bossEngageRange: 38,
  kiteBoss: false,
  useCheckpointQuickTravel: true,
  autoTownPortalReturn: true,
  autoFallbackAttack: true,
  useDialoguePacketFallback: true,
  driveNativeRadarGps: true,
  drawWorldOverlay: true,
  handoffToMapperAtEndgame: false,
  minQuestBagFreeCells: 4,
  moveIntervalMs: 140,
  repathIntervalMs: 2500,
  stuckTimeoutMs: 3500,
  stuckMoveDistance: 40,
  choices: DEFAULT_CHOICES,
});

export const QUEST_PRESETS = Object.freeze([
  Object.freeze({
    id: 'full_rewards',
    label: 'Full + Rewards',
    tone: 'gold',
    desc: 'Runs Acts 1-6 mainline plus all permanent +Passives, +Spirit, +Res, +Life, Buffs, Trials & Benches.',
    patch: {
      mode: 'full_rewards',
      includePassives: true,
      includeSpirit: true,
      includeResistances: true,
      includeLife: true,
      includePermanentBuffs: true,
      includeTrials: true,
      includeBenches: true,
      autoConsumeQuestBooks: true,
    },
  }),
  Object.freeze({
    id: 'speed_mainline',
    label: 'Speed Mainline',
    tone: 'cyan',
    desc: 'Fastest Act 1 -> Endgame route; skips optional side quests except +Spirit and +Passives.',
    patch: {
      mode: 'speed_mainline',
      includePassives: true,
      includeSpirit: true,
      includeResistances: false,
      includeLife: false,
      includePermanentBuffs: false,
      includeTrials: false,
      includeBenches: false,
      autoConsumeQuestBooks: true,
    },
  }),
  Object.freeze({
    id: 'rewards_sweep',
    label: 'Rewards Sweep',
    tone: 'emerald',
    desc: 'Sweeps all missed permanent campaign upgrades (+Passives, +Spirit, +Res, +Life, Buffs, Trials).',
    patch: {
      mode: 'rewards_sweep',
      includePassives: true,
      includeSpirit: true,
      includeResistances: true,
      includeLife: true,
      includePermanentBuffs: true,
      includeTrials: true,
      includeBenches: true,
      autoConsumeQuestBooks: true,
    },
  }),
]);

const questStateStore = createSafeStore({ path: QUEST_STATE_FILE, defaults: {}, debounceMs: 250 });

const MAX_LOG_LINES = 60;
const _resetHooks = [];

export function registerQuestResetHook(fn) {
  if (typeof fn === 'function') _resetHooks.push(fn);
}

export const Q = {
  settings: {
    ...DEFAULT_SETTINGS,
    choices: { ...DEFAULT_CHOICES },
  },
  currentPlayerName: null,
  settingsLoaded: false,
  enabledFlag: false,

  state: QUEST_STATE.IDLE,
  stateSince: 0,
  statusText: 'Idle',
  suspendReason: '',

  activeStepId: '',
  activeStepTitle: '',
  activeStepAreaId: '',
  manualStepOverrideId: '',
  activeRoute: null,
  activeHop: null,
  completedStepIds: new Set(),
  skippedStepIds: new Set(),
  visitedAreaIds: new Set(),
  unlockedWaypoints: new Set(),
  activatedCheckpoints: new Set(),
  learnedAreaHashes: {},
  killedBossKeys: new Set(),
  stepProgressCounts: {},
  interactedObjectIds: new Set(),
  highestAreaRank: -1,
  cursorOrdinal: -1,
  cursorReconciled: false,
  completedReasons: new Map(),
  areaDeaths: [],
  playerLevel: 0,
  grind: {
    area: '',
    untilLevel: 0,
    stepId: '',
    since: 0,
    cooldownUntil: 0,
  },
  titanSealTypes: new Set(),
  titanSealHash: 0,

  questFlagStatus: 'unknown',
  questFlagChunkCount: 0,
  hudQuests: [],
  heldQuestItems: [],
  lastPlanAt: 0,
  lastFlagReadAt: 0,

  currentPath: [],
  currentPathIdx: 0,
  targetGridX: 0,
  targetGridY: 0,
  targetLabel: '',
  lastMoveAt: 0,
  lastRepathAt: 0,
  lastInteractAt: 0,
  lastDialogueActionAt: 0,
  lastUseItemAt: 0,
  lastCaravanAt: 0,
  lastCaravanStopKey: '',
  lastWaypointTravelAt: 0,
  lastCheckpointTravelAt: 0,
  lastCaravanStopSends: 0,
  questFlagA2KingSlain: -1,
  lastPortalAt: 0,
  lastReviveAt: 0,
  lastCombatCastAt: 0,
  lastDodgeAt: 0,
  lastRadarSig: '',
  isMoving: false,

  summonWaitUntil: 0,
  summonSpecId: '',
  blockerWaitUntil: 0,
  blockerWaitAreaId: '',
  dialogueOpenSince: 0,
  dialogueStepCount: 0,
  dialogueWasOpen: false,
  dialogueClosedAt: 0,
  bagLowSpaceWarning: false,
  lastTalkedNpcId: 0,
  lastTalkedNpcAt: 0,
  lastTalkedStepId: '',
  bossIntroUntil: 0,
  bossIntroKey: '',
  bossTargetId: 0,
  bossTargetName: '',
  bossLastSeenAt: 0,
  bossFirstSeenAt: 0,

  lastAreaId: '',
  lastAreaName: '',
  lastAreaChangeCount: -1,
  stuckAnchorX: 0,
  stuckAnchorY: 0,
  stuckAnchorAt: 0,
  unstuckCount: 0,
  exploreAngle: 0,
  fogCache: null,
  fogCacheAreaId: '',

  townReturnAreaId: '',
  townMaintPhase: '',
  townMaintState: null,
  townMaintCompletedAt: 0,
  townMaintCompletedVisitKey: '',
  lastFullBagTripAt: 0,

  stepsCompletedSession: 0,
  bossesKilledSession: 0,
  itemsConsumedSession: 0,
  npcsTalkedSession: 0,
  itemsIdentifiedSession: 0,
  itemsSalvagedSession: 0,
  itemsDisenchantedSession: 0,
  itemsVendoredSession: 0,
  itemsStashedSession: 0,
  passivesAllocatedSession: 0,
  townTripsSession: 0,
  sessionStartAt: 0,
  logs: [],
};

export function qLog(msg) {
  const clean = String(msg || '').replace(/[^\x20-\x7e]/g, '?');
  if (!clean) return;
  const ts = Date.now();
  Q.logs.push({ ts, msg: clean });
  if (Q.logs.length > MAX_LOG_LINES) {
    Q.logs.splice(0, Q.logs.length - MAX_LOG_LINES);
  }
  appendDecisionLine(ts, 'log', { msg: clean });
}

export const QUEST_DECISION_LOG_FILE = '../../logs/quest_decisions.jsonl';
const DECISION_LOG_MAX_LINES = 4000;
const DECISION_DEDUPE_MS = 5000;
let _decisionLines = 0;
let _decisionDirEnsured = false;
let _decisionLastKey = '';
let _decisionLastAt = 0;
let _decisionSink = null;

export function setQuestDecisionSink(fn) {
  _decisionSink = typeof fn === 'function' ? fn : null;
  _decisionLastKey = '';
  _decisionLastAt = 0;
}

function appendDecisionLine(ts, kind, data) {
  try {
    let text;
    try {
      text = JSON.stringify({ ts, kind, area: Q.lastAreaId || '', step: Q.activeStepId || '', ...data });
    } catch (_) {
      return false;
    }
    text = String(text).replace(/[^\x20-\x7e]/g, '?');
    if (_decisionSink) {
      _decisionSink(QUEST_DECISION_LOG_FILE, text + '\n');
      return true;
    }
    if (typeof fs === 'undefined') return false;
    if (!_decisionDirEnsured) {
      ensureParentDir(QUEST_DECISION_LOG_FILE);
      _decisionDirEnsured = true;
    }
    if (_decisionLines >= DECISION_LOG_MAX_LINES && typeof fs.writeFile === 'function') {
      fs.writeFile(QUEST_DECISION_LOG_FILE, text + '\n');
      _decisionLines = 1;
      return true;
    }
    if (typeof fs.appendFile === 'function') {
      fs.appendFile(QUEST_DECISION_LOG_FILE, text + '\n');
      _decisionLines += 1;
      return true;
    }
  } catch (_) {}
  return false;
}

export function logQuestDecision(now, kind, data = {}) {
  let key;
  try {
    key = `${kind}|${JSON.stringify(data)}`;
  } catch (_) {
    key = String(kind);
  }
  const t = Number.isFinite(now) ? now : Date.now();
  if (key === _decisionLastKey && t >= _decisionLastAt && t - _decisionLastAt < DECISION_DEDUPE_MS) return false;
  _decisionLastKey = key;
  _decisionLastAt = t;
  return appendDecisionLine(t, String(kind || 'decision'), data || {});
}

export function setQuestState(nextState, statusText, now = Date.now()) {
  if (Q.state !== nextState) {
    Q.state = nextState;
    Q.stateSince = now;
  }
  if (typeof statusText === 'string' && statusText.length > 0 && Q.statusText !== statusText) {
    Q.statusText = statusText;
  }
}

function resolvePlayerName() {
  const p = POE2Cache && typeof POE2Cache.getLocalPlayer === 'function' ? POE2Cache.getLocalPlayer() : null;
  if (!p) return '';
  const valid = Settings.getValidPlayerName(p);
  if (valid) return valid;
  return typeof p.name === 'string' ? p.name.trim() : '';
}

export function loadQuestSettings(force = false) {
  const pName = resolvePlayerName();
  if (!force && Q.settingsLoaded && pName && pName === Q.currentPlayerName) {
    return Q.settings;
  }
  if (pName) Q.currentPlayerName = pName;
  const saved = Settings.get(PLUGIN_NAME, null);
  const mergedChoices = {
    ...DEFAULT_CHOICES,
    ...(saved && saved.choices && typeof saved.choices === 'object' ? saved.choices : {}),
  };
  Q.settings = {
    ...DEFAULT_SETTINGS,
    ...(saved && typeof saved === 'object' ? saved : {}),
    choices: mergedChoices,
  };
  let repaired = null;
  for (const k of Object.keys(DEFAULT_SETTINGS)) {
    const fixed = coerceScalarToDefaultType(Q.settings[k], DEFAULT_SETTINGS[k]);
    if (fixed !== Q.settings[k]) {
      Q.settings[k] = fixed;
      if (!repaired) repaired = {};
      repaired[k] = fixed;
    }
  }
  if (repaired) {
    try {
      Settings.setMultiple(PLUGIN_NAME, repaired);
    } catch (_) {}
  }
  Q.enabledFlag = Boolean(Q.settings.enabled);
  Q.settingsLoaded = true;
  restoreQuestProgress(pName || 'default');
  return Q.settings;
}

export function saveQuestSetting(key, val) {
  if (!key) return;
  Q.settings[key] = val;
  if (key === 'enabled') Q.enabledFlag = Boolean(val);
  try {
    Settings.set(PLUGIN_NAME, key, val);
  } catch (_) {}
}

export function applyQuestPreset(patch) {
  if (!patch || typeof patch !== 'object') return;
  const keys = Object.keys(patch);
  for (let i = 0; i < keys.length; i++) {
    saveQuestSetting(keys[i], patch[keys[i]]);
  }
}

export function persistQuestProgress() {
  const key = Q.currentPlayerName || resolvePlayerName() || 'default';
  const existing = questStateStore.load() || {};
  const next = typeof existing === 'object' && existing !== null ? { ...existing } : {};
  next[key] = {
    updatedAt: Date.now(),
    completedStepIds: Array.from(Q.completedStepIds),
    skippedStepIds: Array.from(Q.skippedStepIds),
    visitedAreaIds: Array.from(Q.visitedAreaIds),
    unlockedWaypoints: Array.from(Q.unlockedWaypoints),
    learnedAreaHashes: { ...Q.learnedAreaHashes },
    learnedAreaHash16: getLearnedAreaHash16Map(),
    killedBossKeys: Array.from(Q.killedBossKeys),
    stepProgressCounts: { ...Q.stepProgressCounts },
    highestAreaRank: Q.highestAreaRank,
    manualStepOverrideId: Q.manualStepOverrideId || '',
    cursorOrdinal: Q.cursorOrdinal,
    areaDeaths: Q.areaDeaths.slice(-64),
    grind: { ...Q.grind },
  };
  questStateStore.save(next);
}

let _restoredProgressKey = '';

function clearPersistedProgressFields() {
  Q.completedStepIds.clear();
  Q.skippedStepIds.clear();
  Q.visitedAreaIds.clear();
  Q.unlockedWaypoints.clear();
  Q.activatedCheckpoints.clear();
  Q.killedBossKeys.clear();
  Q.stepProgressCounts = {};
  Q.highestAreaRank = -1;
  Q.manualStepOverrideId = '';
  Q.cursorOrdinal = -1;
  Q.cursorReconciled = false;
  Q.completedReasons.clear();
  Q.areaDeaths = [];
  resetGrindState();
}

export function restoreQuestProgress(charKey = '') {
  const key = charKey || Q.currentPlayerName || resolvePlayerName() || 'default';
  const all = questStateStore.load();
  const data = all && typeof all === 'object' ? all[key] : null;
  if (!data || typeof data !== 'object') {
    if (_restoredProgressKey && _restoredProgressKey !== 'default' && _restoredProgressKey !== key) {
      clearPersistedProgressFields();
    }
    _restoredProgressKey = key;
    return false;
  }
  _restoredProgressKey = key;
  Q.completedStepIds = new Set(Array.isArray(data.completedStepIds) ? data.completedStepIds : []);
  Q.skippedStepIds = new Set(Array.isArray(data.skippedStepIds) ? data.skippedStepIds : []);
  Q.visitedAreaIds = new Set(Array.isArray(data.visitedAreaIds) ? data.visitedAreaIds : []);
  Q.unlockedWaypoints = new Set(Array.isArray(data.unlockedWaypoints) ? data.unlockedWaypoints : []);
  Q.learnedAreaHashes = {};
  const learned16 = data.learnedAreaHash16;
  if (learned16 && typeof learned16 === 'object') {
    for (const id of Object.keys(learned16)) {
      try {
        learnAreaHash16(id, learned16[id]);
      } catch (_) {}
    }
  }
  Q.killedBossKeys = new Set(Array.isArray(data.killedBossKeys) ? data.killedBossKeys : []);
  Q.stepProgressCounts =
    data.stepProgressCounts && typeof data.stepProgressCounts === 'object' ? { ...data.stepProgressCounts } : {};
  Q.highestAreaRank = Number.isFinite(data.highestAreaRank) ? Number(data.highestAreaRank) : -1;
  Q.manualStepOverrideId = typeof data.manualStepOverrideId === 'string' ? data.manualStepOverrideId : '';
  Q.cursorOrdinal = Number.isFinite(data.cursorOrdinal) ? Number(data.cursorOrdinal) : -1;
  Q.cursorReconciled = false;
  Q.completedReasons.clear();
  Q.areaDeaths = Array.isArray(data.areaDeaths)
    ? data.areaDeaths
        .filter((d) => d && typeof d.area === 'string' && Number.isFinite(d.lvl))
        .slice(-64)
        .map((d) => ({ area: String(d.area), lvl: Number(d.lvl), ts: Number(d.ts) || 0 }))
    : [];
  resetGrindState();
  const g = data.grind;
  if (g && typeof g === 'object' && typeof g.area === 'string') {
    Q.grind.area = g.area;
    Q.grind.untilLevel = Number(g.untilLevel) || 0;
    Q.grind.stepId = typeof g.stepId === 'string' ? g.stepId : '';
    Q.grind.since = Number(g.since) || 0;
    Q.grind.cooldownUntil = Number(g.cooldownUntil) || 0;
  }
  return true;
}

export function redoQuestStep(stepId) {
  if (!stepId) return false;
  const had = Q.completedStepIds.delete(stepId);
  Q.skippedStepIds.delete(stepId);
  Q.killedBossKeys.delete(stepId);
  Q.completedReasons.delete(stepId);
  delete Q.stepProgressCounts[stepId];
  qLog(`Redo ${stepId}`);
  persistQuestProgress();
  return had;
}

export function markStepCompleted(stepId, reason = '') {
  if (!stepId) return false;
  const isNew = !Q.completedStepIds.has(stepId);
  Q.completedStepIds.add(stepId);
  Q.skippedStepIds.delete(stepId);
  if (Q.manualStepOverrideId === stepId) Q.manualStepOverrideId = '';
  if (isNew) {
    if (Q.completedReasons.size >= 256) Q.completedReasons.clear();
    Q.completedReasons.set(stepId, { reason: String(reason || ''), at: Date.now() });
    Q.stepsCompletedSession += 1;
    noteRealProgress('objective');
    qLog(`Completed ${stepId}${reason ? ` (${reason})` : ''}`);
    persistQuestProgress();
  }
  return isNew;
}

export function uncreditStep(stepId, why = '') {
  if (!stepId || !Q.completedStepIds.has(stepId)) return false;
  Q.completedStepIds.delete(stepId);
  Q.killedBossKeys.delete(stepId);
  Q.completedReasons.delete(stepId);
  qLog(`Un-credited ${stepId}${why ? ` (${why})` : ''}`);
  persistQuestProgress();
  return true;
}

export function incrementStepCount(stepId, delta = 1) {
  if (!stepId) return 0;
  const cur = Number(Q.stepProgressCounts[stepId]) || 0;
  const next = Math.max(0, cur + delta);
  Q.stepProgressCounts[stepId] = next;
  persistQuestProgress();
  return next;
}

export function noteTitanSealInstance(hash) {
  const h = Number(hash) || 0;
  if (h && h !== Q.titanSealHash) {
    Q.titanSealHash = h;
    Q.titanSealTypes.clear();
  }
}

export function resetGrindState() {
  Q.grind.area = '';
  Q.grind.untilLevel = 0;
  Q.grind.stepId = '';
  Q.grind.since = 0;
  Q.grind.cooldownUntil = 0;
}

export function clearAreaTransientState() {
  Q.currentPath = [];
  Q.currentPathIdx = 0;
  Q.targetGridX = 0;
  Q.targetGridY = 0;
  Q.targetLabel = '';
  Q.isMoving = false;
  Q.interactedObjectIds.clear();
  Q.summonWaitUntil = 0;
  Q.summonSpecId = '';
  Q.blockerWaitUntil = 0;
  Q.blockerWaitAreaId = '';
  Q.dialogueOpenSince = 0;
  Q.dialogueStepCount = 0;
  Q.dialogueWasOpen = false;
  Q.dialogueClosedAt = 0;
  Q.bagLowSpaceWarning = false;
  Q.lastTalkedNpcId = 0;
  Q.lastTalkedNpcAt = 0;
  Q.lastTalkedStepId = '';
  Q.bossIntroUntil = 0;
  Q.bossIntroKey = '';
  Q.bossTargetId = 0;
  Q.bossTargetName = '';
  Q.bossLastSeenAt = 0;
  Q.bossFirstSeenAt = 0;
  Q.stuckAnchorX = 0;
  Q.stuckAnchorY = 0;
  Q.stuckAnchorAt = 0;
  Q.unstuckCount = 0;
  Q.fogCache = null;
  Q.fogCacheAreaId = '';
  Q.townMaintPhase = '';
  Q.townMaintState = null;
  Q.townMaintCompletedVisitKey = '';
  Q.lastCaravanStopKey = '';
  Q.lastCaravanStopSends = 0;
}

export function resetQuestSession(reason = 'manual', clearProgress = false) {
  clearAreaTransientState();
  Q.state = QUEST_STATE.IDLE;
  Q.stateSince = Date.now();
  Q.statusText = 'Idle';
  Q.suspendReason = '';
  Q.activeStepId = '';
  Q.activeStepTitle = '';
  Q.activeStepAreaId = '';
  Q.activeRoute = null;
  Q.activeHop = null;
  Q.lastRadarSig = '';
  Q.lastAreaChangeCount = -1;
  Q.townReturnAreaId = '';
  Q.townMaintCompletedAt = 0;
  Q.lastFullBagTripAt = 0;
  if (clearProgress) {
    Q.lastAreaId = '';
    Q.lastAreaName = '';
    Q.lastPlanAt = 0;
    Q.lastFlagReadAt = 0;
    Q.lastMoveAt = 0;
    Q.lastRepathAt = 0;
    Q.lastInteractAt = 0;
    Q.lastDialogueActionAt = 0;
    Q.lastUseItemAt = 0;
    Q.lastCaravanAt = 0;
    Q.lastWaypointTravelAt = 0;
    Q.lastCheckpointTravelAt = 0;
    Q.questFlagA2KingSlain = -1;
    Q.lastPortalAt = 0;
    Q.lastReviveAt = 0;
    Q.lastCombatCastAt = 0;
    Q.completedStepIds.clear();
    Q.skippedStepIds.clear();
    Q.visitedAreaIds.clear();
    Q.unlockedWaypoints.clear();
    Q.activatedCheckpoints.clear();
    Q.killedBossKeys.clear();
    Q.stepProgressCounts = {};
    Q.highestAreaRank = -1;
    Q.manualStepOverrideId = '';
    Q.cursorOrdinal = -1;
    Q.cursorReconciled = false;
    Q.completedReasons.clear();
    Q.areaDeaths = [];
    resetGrindState();
    Q.titanSealTypes.clear();
    Q.titanSealHash = 0;
    Q.stepsCompletedSession = 0;
    Q.bossesKilledSession = 0;
    Q.itemsConsumedSession = 0;
    Q.npcsTalkedSession = 0;
    Q.itemsIdentifiedSession = 0;
    Q.itemsSalvagedSession = 0;
    Q.itemsDisenchantedSession = 0;
    Q.itemsVendoredSession = 0;
    Q.itemsStashedSession = 0;
    Q.passivesAllocatedSession = 0;
    Q.townTripsSession = 0;
    Q.logs = [];
    persistQuestProgress();
  }
  for (let i = 0; i < _resetHooks.length; i++) {
    try {
      _resetHooks[i](reason);
    } catch (_) {}
  }
}

onSessionReset(() => {
  Q.currentPlayerName = null;
  Q.settingsLoaded = false;
  _restoredProgressKey = '';
  Q.completedStepIds.clear();
  Q.skippedStepIds.clear();
  Q.visitedAreaIds.clear();
  Q.unlockedWaypoints.clear();
  Q.activatedCheckpoints.clear();
  Q.killedBossKeys.clear();
  Q.stepProgressCounts = {};
  Q.highestAreaRank = -1;
  Q.manualStepOverrideId = '';
  Q.cursorOrdinal = -1;
  Q.cursorReconciled = false;
  Q.completedReasons.clear();
  Q.areaDeaths = [];
  resetGrindState();
  Q.playerLevel = 0;
  Q.questFlagA2KingSlain = -1;
  resetQuestSession('session-reset', false);
});
