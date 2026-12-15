import { POE2Cache, isPassiveBoneWallEntity, isEncounterDaemonEntity } from './poe2_cache.js';
import { isInGameMemorySafe, isLoggedOutState } from './core/offsets.js';
import {
  isEmbeddedWindowMode,
  hasSuiteModule,
  isSuiteModuleEnabled,
  onSessionReset,
} from './core/unified_menu_host.js';
import { isPlayerFrozenEffective } from './core/trigger_engine.js';
import { targetSetAside } from './core/combat/target_set_aside.js';
import { buildInteractPacket, normalizeSkillBytes, sendPacketSafe, isValidServerEntityId } from './core/packets.js';
import { isSekhemaTrapHazard, isSekhemaPortalHazard } from './core/sekhema_guard.js';
import { isNonMapArea } from './generated/world_areas_db.js';
import {
  AUTO_DODGE_DEFAULTS,
  runAutoDodge,
  executeStandaloneWalkEgress,
  updateAutoDodgeConfig,
  getAutoDodgeTelemetry,
  resetCatchallPromotions,
  noteBossEngaged,
  drawDangerZones,
  detectBoneWallTrap,
  isHardCCBuff,
  filterTargetsFromShelter,
} from './auto_dodge_core.js';
import {
  PALETTE,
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
  withCombo,
  withTable,
  withCard,
  withAccordion,
  infoCard,
  sectionHeader,
  statusBadge,
  segmentedTabs,
  uiKpiStrip,
  uiPresetStrip,
  uiChipGroup,
  uiButton,
  uiToggle,
  uiSliderInt,
  uiSearchBox,
  uiTextInput,
  uiHelpMarker,
  uiTooltip,
  uiExpertToggle,
  isExpertMode,
  keyBadge,
  hotkeyPill,
  gradientDivider,
  gradientHeaderBar,
  settingsRow,
  dockButton,
} from './core/imgui_theme.js';
import {
  drawRotationTab,
  drawSmartAutoFlowStrip,
  executeRotationOnTarget,
  initialize as initializeRotations,
  buildTargetPacket,
  buildSelfPacket,
  buildDirectionalPacket,
  sendStopAction,
  testCastSkill,
  directGridDeltas,
  projectCursorToGridDeltas,
  findSkillByName,
  getActiveSkills,
  findNearestDeadEntity,
  findAliveEntityNearestToCursor,
  findDeadEntityNearestToCursor,
  markCorpseConsumed,
  lastNoFireReason,
  channelArbiterTick,
  resetChannel,
  recordBackwardLeapCast,
  _isOnCd,
} from './rotation_builder.js';
import { Settings } from './Settings.js';
import {
  ORB_WALKER_DEFAULTS,
  defaultOrbKey,
  tickOrbWalker,
  drawOrbWalkerOverlay,
  drawOrbWalkerTab,
  getOrbWalkerTelemetry,
  resetOrbWalkerState,
  isGameChatInputActive,
} from './core/orb_walker.js';

const _RX_H0 = /MiscellaneousObjects[/\\]Monolith/i;
const _RX_H1 = /\/Shrines?\//i;

const PLUGIN_NAME = 'entity_actions';
const _EA_NO_HOSTILE_OPTS = Object.freeze({ hostileNearby: false });

function getApi() {
  return POE2Cache.getRawPOE2();
}

function defaultAttackKey() {
  return typeof ImGui !== 'undefined' && ImGui.Key && ImGui.Key.E ? ImGui.Key.E : 0;
}

function hasValidGrid(entity) {
  return Boolean(entity && Number.isFinite(entity.gridX) && Number.isFinite(entity.gridY));
}

const DEFAULT_SETTINGS = {
  maxDistance: 500,
  maxEntities: 10,
  filterMonsters: false,
  filterChests: false,
  filterNPCs: false,
  filterWorldItems: false,
  autoAttackEnabled: false,
  autoAttackDistance: 100,
  bossTargetPriority: false,
  autoAttackKey: defaultAttackKey(),
  autoAttackKeyCtrl: false,
  autoAttackKeyShift: false,
  autoAttackKeyAlt: false,
  autoAttackPriority: 0,
  autoAttackRarityPriority: 0,
  autoAttackToggleMode: false,
  autoAttackAlwaysActive: false,
  autoAttackVisibilityMode: 1,
  useAttackExclusions: true,
  postSuccessLockMs: 250,
  quickActions: [],
  autoDodgeEnabled: false,
  dangerOverlayEnabled: false,
  autoDodgeMode: 'boss',
  autoDodgeDangerShadowLog: false,
  autoDodgeRollDist: AUTO_DODGE_DEFAULTS.estimatedRollDist,
  autoDodgeCooldownMs: AUTO_DODGE_DEFAULTS.minIntervalMs,
  autoDodgeLookaheadMs: AUTO_DODGE_DEFAULTS.lookaheadMs,
  autoDodgeBossTelegraphs: AUTO_DODGE_DEFAULTS.catBossTelegraphs,
  autoDodgeRareTelegraphs: AUTO_DODGE_DEFAULTS.catRareEliteTelegraphs,
  autoDodgeProjectiles: AUTO_DODGE_DEFAULTS.catProjectiles,
  autoDodgeGroundEffects: AUTO_DODGE_DEFAULTS.catGroundEffects,
  autoDodgeMeleeSwings: AUTO_DODGE_DEFAULTS.catMeleeSwings,
  autoDodgeHazardMonsters: AUTO_DODGE_DEFAULTS.catHazardMonsters,
  autoDodgeHpGateEnabled: AUTO_DODGE_DEFAULTS.hpGateEnabled,
  autoDodgeHpGatePct: AUTO_DODGE_DEFAULTS.hpGatePercent,
  autoDodgeUseBlink: AUTO_DODGE_DEFAULTS.useBlink,
  autoDodgePerpendicular: AUTO_DODGE_DEFAULTS.perpendicularDodge,
  ...ORB_WALKER_DEFAULTS,
};

const QUICK_ACTION_MODES = {
  TARGET: 'target',
  DEAD_TARGET: 'dead_target',
  CURSOR_TARGET: 'cursor_tgt',
  DEAD_CURSOR_TARGET: 'dead_cursor_tgt',
  SELF: 'self',
  DIRECTION_TO_TARGET: 'dir_target',
  CURSOR: 'cursor',
};

const QUICK_ACTION_MODE_LIST = [
  { id: QUICK_ACTION_MODES.TARGET, label: 'Target' },
  { id: QUICK_ACTION_MODES.DEAD_TARGET, label: 'Corpse' },
  { id: QUICK_ACTION_MODES.CURSOR_TARGET, label: 'Cursor Tgt' },
  { id: QUICK_ACTION_MODES.DEAD_CURSOR_TARGET, label: 'Cursor Corpse' },
  { id: QUICK_ACTION_MODES.SELF, label: 'Self' },
  { id: QUICK_ACTION_MODES.DIRECTION_TO_TARGET, label: 'Dir->Tgt' },
  { id: QUICK_ACTION_MODES.CURSOR, label: 'Cursor Dir' },
];

const QUICK_ACTION_MODE_CHIPS = QUICK_ACTION_MODE_LIST.map((m, idx) => ({ id: String(idx), label: m.label }));

const RARITY = {
  NORMAL: 0,
  MAGIC: 1,
  RARE: 2,
  UNIQUE: 3,
};

const TARGET_PRIORITY = {
  CLOSEST: 0,
  FURTHEST: 1,
  HIGHEST_MAX_HP: 2,
  HIGHEST_CURRENT_HP: 3,
  LOWEST_CURRENT_HP: 4,
};

const TARGET_PRIORITY_NAMES = {
  [TARGET_PRIORITY.CLOSEST]: 'Closest',
  [TARGET_PRIORITY.FURTHEST]: 'Furthest',
  [TARGET_PRIORITY.HIGHEST_MAX_HP]: 'Highest Max HP',
  [TARGET_PRIORITY.HIGHEST_CURRENT_HP]: 'Highest Current HP',
  [TARGET_PRIORITY.LOWEST_CURRENT_HP]: 'Lowest Current HP',
};

const AUTO_ATTACK_VISIBILITY_MODE = {
  OFF: 0,
  LINE_OF_FIRE: 1,
  LINE_OF_SIGHT: 2,
};

const RARITY_PRIORITY = {
  NONE: 0,
  UNIQUE_FIRST: 1,
  RARE_FIRST: 2,
  MAGIC_FIRST: 3,
  NORMAL_FIRST: 4,
};

const RARITY_PRIORITY_NAMES = {
  [RARITY_PRIORITY.NONE]: 'None (ignore rarity)',
  [RARITY_PRIORITY.UNIQUE_FIRST]: 'Unique first',
  [RARITY_PRIORITY.RARE_FIRST]: 'Rare first',
  [RARITY_PRIORITY.MAGIC_FIRST]: 'Magic first',
  [RARITY_PRIORITY.NORMAL_FIRST]: 'Normal first (clear trash)',
};

const COMBAT_DODGE_PRESETS = [
  {
    id: 'boss_killer',
    label: 'Boss Killer',
    tone: 'gold',
    desc: 'Focuses Unique bosses with Line-of-Fire + crisp Boss-only Auto-Dodge (1200ms CD, 550ms lookahead)',
    patch: {
      autoAttackEnabled: true,
      bossTargetPriority: true,
      autoAttackPriority: TARGET_PRIORITY.CLOSEST,
      autoAttackRarityPriority: RARITY_PRIORITY.UNIQUE_FIRST,
      autoAttackVisibilityMode: AUTO_ATTACK_VISIBILITY_MODE.LINE_OF_FIRE,
      postSuccessLockMs: 250,
      autoDodgeEnabled: true,
      dangerOverlayEnabled: true,
      autoDodgeMode: 'boss',
      autoDodgeCooldownMs: 1200,
      autoDodgeLookaheadMs: 550,
      autoDodgeBossTelegraphs: true,
      autoDodgeRareTelegraphs: true,
      autoDodgeProjectiles: true,
      autoDodgeGroundEffects: true,
      autoDodgeMeleeSwings: false,
      autoDodgeHazardMonsters: true,
      autoDodgeHpGateEnabled: false,
      autoDodgePerpendicular: false,
    },
  },
  {
    id: 'speed_mapper',
    label: 'Speed Mapper',
    tone: 'cyan',
    desc: 'Fast 4.0 casts/s pack clearing (Rare-first) + Rare+Boss Auto-Dodge with volatile/detonator guard',
    patch: {
      autoAttackEnabled: true,
      bossTargetPriority: false,
      autoAttackPriority: TARGET_PRIORITY.CLOSEST,
      autoAttackRarityPriority: RARITY_PRIORITY.RARE_FIRST,
      autoAttackVisibilityMode: AUTO_ATTACK_VISIBILITY_MODE.LINE_OF_FIRE,
      postSuccessLockMs: 250,
      autoDodgeEnabled: true,
      dangerOverlayEnabled: true,
      autoDodgeMode: 'rare',
      autoDodgeCooldownMs: 1600,
      autoDodgeLookaheadMs: 500,
      autoDodgeBossTelegraphs: true,
      autoDodgeRareTelegraphs: true,
      autoDodgeProjectiles: true,
      autoDodgeGroundEffects: true,
      autoDodgeMeleeSwings: false,
      autoDodgeHazardMonsters: true,
      autoDodgeHpGateEnabled: false,
      autoDodgePerpendicular: false,
    },
  },
  {
    id: 'pure_dodge',
    label: 'Pure Dodge',
    tone: 'emerald',
    desc: 'Manual combat (Auto-Attack OFF) with full Rare+Boss Auto-Dodge & World Danger Overlay active',
    patch: {
      autoAttackEnabled: false,
      bossTargetPriority: false,
      autoAttackPriority: TARGET_PRIORITY.CLOSEST,
      autoAttackRarityPriority: RARITY_PRIORITY.NONE,
      autoAttackVisibilityMode: AUTO_ATTACK_VISIBILITY_MODE.LINE_OF_FIRE,
      postSuccessLockMs: 250,
      autoDodgeEnabled: true,
      dangerOverlayEnabled: true,
      autoDodgeMode: 'rare',
      autoDodgeCooldownMs: 1400,
      autoDodgeLookaheadMs: 550,
      autoDodgeBossTelegraphs: true,
      autoDodgeRareTelegraphs: true,
      autoDodgeProjectiles: true,
      autoDodgeGroundEffects: true,
      autoDodgeMeleeSwings: false,
      autoDodgeHazardMonsters: true,
      autoDodgeHpGateEnabled: false,
      autoDodgePerpendicular: false,
    },
  },
  {
    id: 'safe_hc',
    label: 'Safe HC',
    tone: 'crimson',
    desc: 'Ultra-defensive HC profile: aggressive 900ms dodge CD, 700ms lookahead, all hazard categories ON',
    patch: {
      autoAttackEnabled: true,
      bossTargetPriority: true,
      autoAttackPriority: TARGET_PRIORITY.CLOSEST,
      autoAttackRarityPriority: RARITY_PRIORITY.UNIQUE_FIRST,
      autoAttackVisibilityMode: AUTO_ATTACK_VISIBILITY_MODE.LINE_OF_FIRE,
      postSuccessLockMs: 250,
      autoDodgeEnabled: true,
      dangerOverlayEnabled: true,
      autoDodgeMode: 'rare',
      autoDodgeCooldownMs: 900,
      autoDodgeLookaheadMs: 700,
      autoDodgeBossTelegraphs: true,
      autoDodgeRareTelegraphs: true,
      autoDodgeProjectiles: true,
      autoDodgeGroundEffects: true,
      autoDodgeMeleeSwings: true,
      autoDodgeHazardMonsters: true,
      autoDodgeHpGateEnabled: false,
      autoDodgePerpendicular: true,
    },
  },
];

const VISIBILITY_CHIPS = [
  { id: String(AUTO_ATTACK_VISIBILITY_MODE.OFF), label: 'Off', tooltip: 'No terrain visibility raycast' },
  {
    id: String(AUTO_ATTACK_VISIBILITY_MODE.LINE_OF_FIRE),
    label: 'LoF',
    tooltip: 'Checks projectile Line-of-Fire clearance',
  },
  {
    id: String(AUTO_ATTACK_VISIBILITY_MODE.LINE_OF_SIGHT),
    label: 'LoS',
    tooltip: 'Strict Line-of-Sight raycast',
  },
];

const DODGE_MODE_CHIPS = [
  { id: 'boss', label: 'Boss', tone: 'gold', tooltip: 'Dodge Unique boss telegraphs, slams, traps & volatiles' },
  { id: 'rare', label: 'Rare + Boss', tone: 'cyan', tooltip: 'Dodge rare packs, volatiles, ground pools & bosses' },
  { id: 'off', label: 'Off', tone: 'muted', tooltip: 'Disable auto-dodge detection' },
];

const NEARBY_FILTER_CHIPS = [
  { id: 'filterMonsters', label: 'Monsters', tone: 'crimson' },
  { id: 'filterChests', label: 'Chests', tone: 'gold' },
  { id: 'filterNPCs', label: 'NPCs', tone: 'cyan' },
  { id: 'filterWorldItems', label: 'Items', tone: 'emerald' },
];

const ATTACK_EXCLUSION_LIST = ['CurseZones', 'TormentedSpirits', 'BossCannon', 'SkitterMine', 'Metadata/NPC/'];
const HIGHLIGHTABLE_OVERRIDE_LIST = ['TitanBoss/TitanBoss', 'Zalmarath'];
const GROUND_EFFECT_PATH_RX = /ground_effect|GroundEffect/i;

const NON_OBJECTIVE_UNIQUE_RX =
  /RogueExile|TormentedSpirit|AbyssalSpirit|Azmeri|Expedition.*Unique|Essence|Totem|Minion|Summoned|Clone|Illusion|Mirage|Mercenary|Decoy|CurseZone|BossCannon|SkitterMine|Shrine|Turret|Trap|Familiar|Spectre/i;

const KILL_FIRST_ENTITY_RX = /VoodooKingDeathEffigy/i;
const BONE_PITS_AREA_RX = /^g2_5_2\b/i;
const IKTAB_BOSS_RX = /iktab/i;
const EKBAB_BOSS_RX = /ekbab/i;
const AA_LOCK_DWELL_MS = 900;
const AA_UNDER_FIRE_WINDOW_MS = 3000;
const AA_UNDER_FIRE_DROP_PCT = 10;
const AA_UNDER_FIRE_MIN_RANGE = 85;
const AA_LOW_HP_FLASK_FINISH_PCT = 50;
const AA_LOW_HP_FLASK_FINISH_DIST = 14;

const INVULN_GATE_ON = true;
const INVULN_IMMUNITY_BUFF = 'no_players_in_range_immunity';
const ENCOUNTER_DAEMON_PATH_RX =
  /ReaperBoss[/\\]Objects[/\\]DarknessDaemon|BitterGuyWifeChasingDaemon|DeliriumSkillDaemonMonster/i;
const IDLE_DETECT_BUS_ON = true;
const AUTO_ATTACK_COOLDOWN_MS = 100;
const MIN_POST_SUCCESS_LOCK_MS = 250;
const LOS_CACHE_TTL_MS = 500;
const AA_STALE_WINDOW_MS = 5000;
const AA_STALE_MIN_CASTS = 2;
const AA_STALE_REPEAT_TTL_MS = 90000;

let _initialized = false;
let _pluginDisabled = false;
let _lastTickFrame = -1;
let _lastZeroFrameTickAt = 0;
let _qaSeq = 0;

let currentSettings = { ...DEFAULT_SETTINGS };
let currentPlayerName = null;
let _activePresetId = '';
let quickActions = [];
const quickActionCooldowns = new Map();
const _qaBindStates = new Map();
const _aaBindState = {
  key: DEFAULT_SETTINGS.autoAttackKey,
  ctrl: false,
  shift: false,
  alt: false,
  listening: false,
};

let lastAutoAttackTime = 0;
let lastTargetName = '';
let lastTargetHP = 0;
let lastTargetMaxHP = 0;
let lastTargetRarity = 0;
let wasAttackKeyDown = false;
let _aaWasForcedActive = false;
let autoAttackToggleActive = false;
let autoAttackHadTargetLastTick = false;
let idleStopSent = false;
let stopResendAt = 0;

const losCache = new Map();
const aaStaleBL = new Map();
const aaStaleRepeat = new Map();
let aaStaleTid = 0;
let aaStaleSince = 0;
let aaStaleHp = 0;
let aaStaleCasts = 0;
let _staleNoCastLogAt = 0;
let _hpFrozenBanId = 0;
let _hpFrozenBanConsec = 0;
let _invulnHoldLast = 0;
const _invulnWatch = new Set();
const _engagedBossIds = new Set();
let _aaLockedTargetId = 0;
let _aaLockedAt = 0;
const AA_HP_HIST_CAP = 256;
const _aaHpHistPct = new Float64Array(AA_HP_HIST_CAP);
const _aaHpHistAt = new Float64Array(AA_HP_HIST_CAP);
let _aaHpHistHead = 0;
let _aaHpHistLen = 0;
const _aaUnderFireResult = { hpPct: 100, underFire: false };

let _essMonoCache = [];
let _essMonoAt = -1e9;
const _essSkipSince = new Map();

let qaSelectedSkillIndex = -1;
let qaSelectedMode = 0;

let _nearbyCacheAt = 0;
let _nearbyCacheKey = '';
let _nearbyCacheRows = [];

function resetRuntimeState(reason) {
  autoAttackToggleActive = false;
  wasAttackKeyDown = false;
  _aaWasForcedActive = false;
  autoAttackHadTargetLastTick = false;
  idleStopSent = false;
  stopResendAt = 0;
  lastTargetName = '';
  lastTargetHP = 0;
  lastTargetMaxHP = 0;
  lastTargetRarity = 0;
  aaStaleBL.clear();
  aaStaleRepeat.clear();
  _invulnWatch.clear();
  _engagedBossIds.clear();
  _aaLockedTargetId = 0;
  _aaLockedAt = 0;
  _aaHpHistHead = 0;
  _aaHpHistLen = 0;
  _essSkipSince.clear();
  _essMonoCache = [];
  _essMonoAt = -1e9;
  losCache.clear();
  quickActionCooldowns.clear();
  _aaBindState.listening = false;
  for (const st of _qaBindStates.values()) {
    if (st) st.listening = false;
  }
  _nearbyCacheAt = 0;
  _nearbyCacheRows = [];
  aaStaleTid = 0;
  aaStaleSince = 0;
  aaStaleHp = 0;
  aaStaleCasts = 0;
  _hpFrozenBanId = 0;
  _hpFrozenBanConsec = 0;
  try {
    resetOrbWalkerState(true);
  } catch (_) {}
  try {
    resetChannel(reason);
  } catch (_) {}
}

function stopActionAndResetChannel() {
  const hadChannel = POE2Cache.channelHoldActive === true;
  try {
    resetChannel('external-stop');
  } catch (_) {}
  if (!hadChannel) {
    sendStopAction();
  }
}

function ensureInitialized() {
  if (_initialized) return;
  _initialized = true;
  try {
    initializeRotations();
  } catch (_) {}
  try {
    POE2Cache.stopAction = stopActionAndResetChannel;
  } catch (_) {}
  if (typeof POE2Cache.onAreaChange === 'function') {
    POE2Cache.onAreaChange(() => {
      resetRuntimeState('area-change');
    });
  }
}

function getRarityName(rarity) {
  switch (rarity) {
    case RARITY.UNIQUE:
      return 'Unique';
    case RARITY.RARE:
      return 'Rare';
    case RARITY.MAGIC:
      return 'Magic';
    case RARITY.NORMAL:
      return 'Normal';
    default:
      return 'Unknown';
  }
}

export function isEntityLikelyMainObjectiveBoss(entity) {
  if (!entity || entity.isAlive === false || entity.isDead === true || entity.isLocalPlayer) return false;
  if (
    Number.isFinite(entity.healthMax) &&
    entity.healthMax > 0 &&
    Number.isFinite(entity.healthCurrent) &&
    entity.healthCurrent <= 0
  ) {
    return false;
  }
  if ((entity.rarity || 0) !== RARITY.UNIQUE) return false;
  if (
    entity.isFriendly ||
    entity.isAllied === true ||
    entity.isMine === true ||
    entity.isHostile === false ||
    entity.isHiddenMonster === true ||
    entity.entityType === 'MonsterFriendly' ||
    entity.entitySubtype === 'MonsterFriendly' ||
    entity.reaction === 1 ||
    entity.isMinion === true
  ) {
    return false;
  }
  if (entity.entityType && entity.entityType !== 'Monster') return false;
  if (isEncounterDaemonEntity(entity) || isPassiveBoneWallEntity(entity)) return false;
  const fullId = `${entity.name || ''} ${entity.baseEntityPath || ''} ${entity.renderName || ''}`;
  if (KILL_FIRST_ENTITY_RX.test(fullId)) return true;
  return !NON_OBJECTIVE_UNIQUE_RX.test(fullId);
}

export function isKillFirstEntity(entity) {
  if (!entity || typeof entity !== 'object') return false;
  const hay = `${entity.baseEntityPath || ''} ${entity.path || ''} ${entity.name || ''} ${entity.renderName || ''}`;
  return KILL_FIRST_ENTITY_RX.test(hay);
}

function ensureQuickActionIds(list) {
  let mutated = false;
  const out = [];
  if (!Array.isArray(list)) return { list: out, mutated: false };
  const seen = new Set();
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (!item || typeof item !== 'object') continue;
    let id = typeof item.id === 'string' && item.id ? item.id : '';
    if (!id || seen.has(id)) {
      _qaSeq += 1;
      id = `qa_${Date.now().toString(36)}_${_qaSeq}`;
      item.id = id;
      mutated = true;
    }
    seen.add(id);
    out.push(item);
  }
  return { list: out, mutated };
}

function buildAutoDodgePatch() {
  const dodgeOn = !!currentSettings.autoDodgeEnabled;
  const overlayOn = !!currentSettings.dangerOverlayEnabled;
  const rawMode = String(currentSettings.autoDodgeMode || 'boss');
  const activeMode = dodgeOn ? rawMode : overlayOn ? (rawMode === 'off' ? 'boss' : rawMode) : 'off';
  return {
    enabled: dodgeOn,
    mode: activeMode,
    scanForOverlayOnly: !dodgeOn && overlayOn,
    autoExecuteWalkEgress: dodgeOn,
    overlayEnabled: overlayOn,
    dangerShadowLog: !!currentSettings.autoDodgeDangerShadowLog,
    showDebug: overlayOn,
    estimatedRollDist: Number(currentSettings.autoDodgeRollDist) || AUTO_DODGE_DEFAULTS.estimatedRollDist,
    minIntervalMs: Number(currentSettings.autoDodgeCooldownMs) || AUTO_DODGE_DEFAULTS.minIntervalMs,
    lookaheadMs: Number(currentSettings.autoDodgeLookaheadMs) || AUTO_DODGE_DEFAULTS.lookaheadMs,
    catBossTelegraphs: currentSettings.autoDodgeBossTelegraphs !== false,
    catRareEliteTelegraphs: currentSettings.autoDodgeRareTelegraphs !== false,
    catProjectiles: currentSettings.autoDodgeProjectiles !== false,
    catGroundEffects: currentSettings.autoDodgeGroundEffects !== false,
    catMeleeSwings: currentSettings.autoDodgeMeleeSwings !== false,
    catHazardMonsters: currentSettings.autoDodgeHazardMonsters !== false,
    hpGateEnabled: currentSettings.autoDodgeHpGateEnabled === true,
    hpGatePercent: Number(currentSettings.autoDodgeHpGatePct) || AUTO_DODGE_DEFAULTS.hpGatePercent,
    useBlink: currentSettings.autoDodgeUseBlink === true,
    perpendicularDodge: currentSettings.autoDodgePerpendicular !== false,
  };
}

function syncAutoDodgeConfigToCore() {
  if (typeof POE2Cache.isAutoDodgeHost === 'function' && !POE2Cache.isAutoDodgeHost(PLUGIN_NAME)) {
    return;
  }
  try {
    updateAutoDodgeConfig(buildAutoDodgePatch());
  } catch (_) {}
}

let _lastSettingsRevision = -1;

onSessionReset(() => {
  POE2Cache.releaseAutoDodgeHost?.(PLUGIN_NAME);
  currentPlayerName = '';
  _lastSettingsRevision = -1;
  resetRuntimeState('session-reset');
});

function detectMatchingCombatPreset(settings) {
  if (!settings) return '';
  for (let i = 0; i < COMBAT_DODGE_PRESETS.length; i++) {
    const p = COMBAT_DODGE_PRESETS[i];
    let ok = true;
    for (const [k, v] of Object.entries(p.patch)) {
      if (settings[k] !== v) {
        ok = false;
        break;
      }
    }
    if (ok) return p.id;
  }
  return '';
}

function loadPlayerSettings(syncDodgeCore = true) {
  const rev = typeof Settings.getRevision === 'function' ? Settings.getRevision(PLUGIN_NAME) : 0;
  const player = POE2Cache.getLocalPlayer();
  const pName = Settings.getValidPlayerName(player);
  if (!pName) {
    if (rev !== _lastSettingsRevision && typeof Settings.peek === 'function') {
      const peekAa = Settings.peek(PLUGIN_NAME, 'autoAttackEnabled', undefined);
      if (typeof peekAa === 'boolean') currentSettings.autoAttackEnabled = peekAa;
      const peekAlways = Settings.peek(PLUGIN_NAME, 'autoAttackAlwaysActive', undefined);
      if (typeof peekAlways === 'boolean') currentSettings.autoAttackAlwaysActive = peekAlways;
      const peekVis = Settings.peek(PLUGIN_NAME, 'autoAttackVisibilityMode', undefined);
      if (Number.isFinite(Number(peekVis))) currentSettings.autoAttackVisibilityMode = Number(peekVis);
      const peekOrb = Settings.peek(PLUGIN_NAME, 'orbWalkerEnabled', undefined);
      if (typeof peekOrb === 'boolean') currentSettings.orbWalkerEnabled = peekOrb;
      const peekDz = Settings.peek(PLUGIN_NAME, 'orbWalkerDeadzonePx', undefined);
      if (Number.isFinite(Number(peekDz))) currentSettings.orbWalkerDeadzonePx = Number(peekDz);
      const peekKite = Settings.peek(PLUGIN_NAME, 'orbWalkerKiteMode', undefined);
      if (typeof peekKite === 'string') currentSettings.orbWalkerKiteMode = peekKite;
      const peekPrio = Settings.peek(PLUGIN_NAME, 'orbWalkerTargetPriority', undefined);
      if (typeof peekPrio === 'string') currentSettings.orbWalkerTargetPriority = peekPrio;
      _lastSettingsRevision = rev;
    }
    return false;
  }

  if (currentPlayerName !== pName || rev !== _lastSettingsRevision) {
    currentPlayerName = pName;
    const loaded = Settings.get(PLUGIN_NAME, DEFAULT_SETTINGS);
    currentSettings = { ...DEFAULT_SETTINGS, ...(loaded || {}) };
    _activePresetId = '';

    if (typeof loaded?.autoAttackVisibilityMode !== 'number' && typeof loaded?.autoAttackRequireLoS === 'boolean') {
      currentSettings.autoAttackVisibilityMode = loaded.autoAttackRequireLoS
        ? AUTO_ATTACK_VISIBILITY_MODE.LINE_OF_FIRE
        : AUTO_ATTACK_VISIBILITY_MODE.OFF;
    }

    currentSettings.postSuccessLockMs = Math.max(
      MIN_POST_SUCCESS_LOCK_MS,
      Number(currentSettings.postSuccessLockMs) || MIN_POST_SUCCESS_LOCK_MS
    );
    currentSettings.useAttackExclusions = currentSettings.useAttackExclusions !== false;
    currentSettings.bossTargetPriority = currentSettings.bossTargetPriority === true;
    _activePresetId = detectMatchingCombatPreset(currentSettings);

    if (
      typeof ImGui !== 'undefined' &&
      ImGui.Key?.Space &&
      currentSettings.orbWalkerKey === ImGui.Key.Space &&
      !currentSettings.orbWalkerKeyCtrl &&
      !currentSettings.orbWalkerKeyShift &&
      !currentSettings.orbWalkerKeyAlt &&
      currentSettings.orbWalkerAllowSpaceKey !== true
    ) {
      const safeKey = defaultOrbKey();
      currentSettings.orbWalkerKey = safeKey;
      Settings.set(PLUGIN_NAME, 'orbWalkerKey', safeKey);
      console.log('[OrbWalker] Migrated legacy Space hotkey -> F (avoids PoE2 Dodge Roll conflict)');
    }

    const migrated = ensureQuickActionIds(currentSettings.quickActions);
    quickActions = migrated.list;
    currentSettings.quickActions = quickActions;
    if (migrated.mutated) {
      Settings.set(PLUGIN_NAME, 'quickActions', quickActions);
    }
    _lastSettingsRevision = typeof Settings.getRevision === 'function' ? Settings.getRevision(PLUGIN_NAME) : rev;

    if (syncDodgeCore) {
      syncAutoDodgeConfigToCore();
    }
    return true;
  }
  return false;
}

function saveSetting(key, value) {
  currentSettings[key] = value;
  _activePresetId = '';
  Settings.set(PLUGIN_NAME, key, value);
  if (typeof Settings.getRevision === 'function') {
    _lastSettingsRevision = Settings.getRevision(PLUGIN_NAME);
  }
}

function saveSettingsBatch(patch) {
  if (!patch || typeof patch !== 'object') return;
  Object.assign(currentSettings, patch);
  _activePresetId = '';
  Settings.setMultiple(PLUGIN_NAME, patch);
  if (typeof Settings.getRevision === 'function') {
    _lastSettingsRevision = Settings.getRevision(PLUGIN_NAME);
  }
}

function saveAutoDodgeSetting(key, value) {
  saveSetting(key, value);
  if (key === 'autoDodgeEnabled') {
    Settings.set('mapper', 'autoDodgeEnabled', Boolean(value));
  } else if (key === 'dangerOverlayEnabled') {
    Settings.set('mapper', 'drawDangerZones', Boolean(value));
  }
  syncAutoDodgeConfigToCore();
}

function applyCombatDodgePreset(presetId) {
  const preset = COMBAT_DODGE_PRESETS.find((p) => p.id === presetId);
  if (!preset) return;
  const entries = Object.entries(preset.patch);
  for (let i = 0; i < entries.length; i++) {
    currentSettings[entries[i][0]] = entries[i][1];
  }
  Settings.setMultiple(PLUGIN_NAME, preset.patch);
  if (typeof Settings.getRevision === 'function') {
    _lastSettingsRevision = Settings.getRevision(PLUGIN_NAME);
  }
  if (Object.prototype.hasOwnProperty.call(preset.patch, 'autoDodgeEnabled')) {
    Settings.set('mapper', 'autoDodgeEnabled', Boolean(preset.patch.autoDodgeEnabled));
  }
  if (Object.prototype.hasOwnProperty.call(preset.patch, 'dangerOverlayEnabled')) {
    Settings.set('mapper', 'drawDangerZones', Boolean(preset.patch.dangerOverlayEnabled));
  }
  _activePresetId = preset.id;
  losCache.clear();
  syncAutoDodgeConfigToCore();
}

function saveQuickActions() {
  currentSettings.quickActions = quickActions;
  Settings.set(PLUGIN_NAME, 'quickActions', quickActions);
  if (typeof Settings.getRevision === 'function') {
    _lastSettingsRevision = Settings.getRevision(PLUGIN_NAME);
  }
}

function sendMoveTo(entityId, gridX, gridY) {
  const api = getApi();
  if (!api) return false;
  return sendPacketSafe(api, buildInteractPacket(entityId, gridX, gridY));
}

function isUiCapturingKeyboard() {
  if (_aaBindState.listening) return true;
  for (const st of _qaBindStates.values()) {
    if (st && st.listening) return true;
  }
  try {
    if (typeof ImGui !== 'undefined' && ImGui.io && ImGui.io.wantCaptureKeyboard) return true;
  } catch (_) {}
  return false;
}

function hasBuffContaining(entity, buffNamePart) {
  if (!entity || !Array.isArray(entity.buffs) || entity.buffs.length === 0) return false;
  for (let i = 0; i < entity.buffs.length; i++) {
    const b = entity.buffs[i];
    if (b && b.name && b.name.includes(buffNamePart)) return true;
  }
  return false;
}

function hasInvulnImmunity(entity) {
  if (!entity || !Array.isArray(entity.buffs) || entity.buffs.length === 0) return false;
  for (let i = 0; i < entity.buffs.length; i++) {
    const nm = String(entity.buffs[i]?.name || '').toLowerCase();
    if (nm === INVULN_IMMUNITY_BUFF || nm.includes('abyss_lightless_well_immune')) return true;
  }
  return false;
}

function hasCannotDieBuff(entity) {
  if (!entity) return false;
  if (entity.cannotBeDamaged || entity.cannotBeDamagedByNonPlayer) return true;
  if (!Array.isArray(entity.buffs) || entity.buffs.length === 0) return false;
  for (let i = 0; i < entity.buffs.length; i++) {
    const bn = String(entity.buffs[i]?.name || '').toLowerCase();
    if (!bn) continue;
    if (
      bn.includes('cannot_die') ||
      bn.includes('cannotdie') ||
      bn.includes('invulnerable') ||
      bn.includes('shrine_invulnerability') ||
      bn === 'immortal'
    ) {
      return true;
    }
  }
  return false;
}

function isGroundEffectEntity(entity) {
  if (!entity) return false;
  if (entity.groundEffectName || entity.groundEffectShader || (Number(entity.groundEffectRadiusGrid) || 0) > 0) {
    return true;
  }
  const ep = String(entity.baseEntityPath || entity.path || entity.name || '');
  return GROUND_EFFECT_PATH_RX.test(ep);
}

function checkVisibilityForAttack(player, entity, maxDist, visibilityMode) {
  if (visibilityMode === AUTO_ATTACK_VISIBILITY_MODE.OFF) return true;
  if (!hasValidGrid(player) || !hasValidGrid(entity) || !entity.id) return true;

  const fromX = Math.floor(player.gridX);
  const fromY = Math.floor(player.gridY);
  const toX = Math.floor(entity.gridX);
  const toY = Math.floor(entity.gridY);
  const now = Date.now();
  const cacheKey = `${entity.id}:${visibilityMode}:${fromX >> 1},${fromY >> 1}:${toX >> 1},${toY >> 1}`;
  const cached = losCache.get(cacheKey);
  if (cached && now - cached.timestamp < LOS_CACHE_TTL_MS) {
    return cached.result;
  }

  if (losCache.size > 120) {
    for (const [k, entry] of losCache) {
      if (now - entry.timestamp > LOS_CACHE_TTL_MS * 2) losCache.delete(k);
    }
    if (losCache.size > 240) losCache.clear();
  }

  const api = getApi();
  if (!api || POE2Cache.inLoadingTransition || !isInGameMemorySafe(api)) return true;

  try {
    const distance = maxDist || 300;
    let result = true;
    if (visibilityMode === AUTO_ATTACK_VISIBILITY_MODE.LINE_OF_FIRE) {
      if (typeof api.hasLineOfFire === 'function') {
        result = api.hasLineOfFire(fromX, fromY, toX, toY, distance);
      } else if (typeof api.isWithinLineOfSight === 'function') {
        result = api.isWithinLineOfSight(fromX, fromY, toX, toY, distance);
      }
    } else if (visibilityMode === AUTO_ATTACK_VISIBILITY_MODE.LINE_OF_SIGHT) {
      if (typeof api.isWithinLineOfSight === 'function') {
        result = api.isWithinLineOfSight(fromX, fromY, toX, toY, distance);
      } else if (typeof api.hasLineOfFire === 'function') {
        result = api.hasLineOfFire(fromX, fromY, toX, toY, distance);
      }
    }
    losCache.set(cacheKey, { result, timestamp: now });
    return result;
  } catch (_) {
    return true;
  }
}

const NON_ESSENCE_MONOLITH_RX = /runestation|runeshape|runed\s*monolith|burning\s*monolith|stonecircle|atlasmonolith/i;

function essenceMonolithsUnstarted() {
  const now = Date.now();
  if (now - _essMonoAt < 1200) return _essMonoCache;
  _essMonoAt = now;
  const out = [];
  const seen = new Set();
  const scan = (list) => {
    if (!Array.isArray(list)) return;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e || !hasValidGrid(e)) continue;
      const key = e.id ? `id:${e.id}` : `${Math.round(e.gridX)}:${Math.round(e.gridY)}`;
      if (seen.has(key)) continue;
      const hay = `${e.baseEntityPath || e.path || ''} ${e.name || ''} ${e.renderName || ''}`;
      if (!_RX_H0.test(hay)) continue;
      if (NON_ESSENCE_MONOLITH_RX.test(hay)) continue;
      if (e.isTargetable === false) continue;
      seen.add(key);
      out.push({ x: e.gridX, y: e.gridY });
    }
  };
  try {
    scan(POE2Cache.getEntities({ lightweight: true, includeTileEntities: true, maxDistance: 220 }));
    scan(POE2Cache.getSharedEntities());
  } catch (_) {}
  _essMonoCache = out;
  return out;
}

function isEssenceImprisoned(entity) {
  const monos = essenceMonolithsUnstarted();
  if (!monos.length) {
    if (_essSkipSince.size) _essSkipSince.clear();
    return false;
  }
  let near = false;
  for (let i = 0; i < monos.length; i++) {
    if (Math.hypot(monos[i].x - entity.gridX, monos[i].y - entity.gridY) <= 32) {
      near = true;
      break;
    }
  }
  if (!near) {
    _essSkipSince.delete(entity.id);
    return false;
  }
  const now = Date.now();
  const since = _essSkipSince.get(entity.id);
  if (!since) {
    _essSkipSince.set(entity.id, now);
    return true;
  }
  return now - since <= 25000;
}

function isNonAttackableMonster(entity) {
  if (
    entity.isFriendly ||
    entity.isHostile === false ||
    entity.isAllied === true ||
    entity.isMine === true ||
    entity.isHiddenMonster === true ||
    entity.entityType === 'MonsterFriendly' ||
    entity.entitySubtype === 'MonsterFriendly' ||
    entity.reaction === 1
  ) {
    return true;
  }
  const daemonHay = `${entity.baseEntityPath || entity.path || ''} ${entity.name || ''}`;
  if (daemonHay.trim() && ENCOUNTER_DAEMON_PATH_RX.test(daemonHay)) return true;
  if (isPassiveBoneWallEntity(entity)) return true;
  if (hasBuffContaining(entity, 'hidden_monster')) return true;
  if (_RX_H1.test(daemonHay)) return true;
  return isSekhemaPortalHazard(entity) || isSekhemaTrapHazard(entity);
}

function evaluateCombatMonsterDistance(entity, player, maxDist, now, respectStaleBlacklist) {
  if (
    !entity ||
    entity.entityType !== 'Monster' ||
    !entity.isAlive ||
    entity.isDead === true ||
    entity.isLocalPlayer ||
    !isValidServerEntityId(entity.id)
  ) {
    return -1;
  }
  if (
    Number.isFinite(entity.healthMax) &&
    entity.healthMax > 0 &&
    Number.isFinite(entity.healthCurrent) &&
    entity.healthCurrent <= 0
  ) {
    return -1;
  }
  if (!hasValidGrid(entity)) return -1;

  if (respectStaleBlacklist && (aaStaleBL.get(entity.id) || 0) > now) {
    if (INVULN_GATE_ON && hasInvulnImmunity(entity)) {
      _invulnWatch.add(entity.id);
      return -1;
    }
    if (INVULN_GATE_ON && _invulnWatch.has(entity.id)) {
      aaStaleBL.delete(entity.id);
      aaStaleRepeat.delete(entity.id);
      _invulnWatch.delete(entity.id);
    } else {
      return -1;
    }
  }

  const dist = Math.hypot(entity.gridX - player.gridX, entity.gridY - player.gridY);
  if (dist > maxDist) return -1;

  if (isNonAttackableMonster(entity)) return -1;
  if ((entity.rarity || 0) >= RARITY.RARE && isEssenceImprisoned(entity)) return -1;

  if (entity.isTargetable === false) return -1;
  const fullMetaPath = `${entity.baseEntityPath || entity.path || ''}|${entity.name || ''}|${entity.renderName || ''}`;
  if ((entity.rarity || 0) === RARITY.UNIQUE && entity.isTargetable !== true) {
    if (!HIGHLIGHTABLE_OVERRIDE_LIST.some((p) => fullMetaPath.includes(p))) return -1;
  }
  if (
    (entity.rarity || 0) === RARITY.UNIQUE &&
    entity.hasActiveAction !== true &&
    entity.healthCurrent === entity.healthMax &&
    Array.isArray(entity.buffs) &&
    entity.buffs.some((b) => b && b.name === 'phasing_no_visual')
  ) {
    return -1;
  }
  if (entity.isHighlightable === false) {
    if (!(entity.rarity === RARITY.UNIQUE && HIGHLIGHTABLE_OVERRIDE_LIST.some((p) => fullMetaPath.includes(p))))
      return -1;
  }

  if (entity.hiddenFromPlayer === true || isGroundEffectEntity(entity)) return -1;
  if (entity.healthMax <= 1 && entity.isTargetable !== true) return -1;
  if (entity.cannotBeDamaged || entity.isHiddenMonster || entity.cannotBeDamagedByNonPlayer) return -1;

  if (currentSettings.useAttackExclusions && ATTACK_EXCLUSION_LIST.length > 0) {
    const entityPath = `${entity.baseEntityPath || entity.path || ''} ${entity.name || ''}`;
    if (ATTACK_EXCLUSION_LIST.some((pattern) => entityPath.includes(pattern))) return -1;
  }

  return dist;
}

export { evaluateCombatMonsterDistance };

function findBestQuickActionTarget(player, maxDist, now) {
  const shared = POE2Cache.getSharedEntities() || [];
  let bestDamageable = null;
  let bestDamageableDist = Infinity;
  let bestFallback = null;
  let bestFallbackDist = Infinity;

  for (let i = 0; i < shared.length; i++) {
    const entity = shared[i];
    const dist = evaluateCombatMonsterDistance(entity, player, maxDist, now, false);
    if (dist < 0) continue;
    if (INVULN_GATE_ON && hasInvulnImmunity(entity)) continue;
    const isProtected = hasCannotDieBuff(entity);
    if (!isProtected) {
      if (dist < bestDamageableDist) {
        bestDamageableDist = dist;
        bestDamageable = entity;
      }
    } else if (dist < bestFallbackDist) {
      bestFallbackDist = dist;
      bestFallback = entity;
    }
  }
  return bestDamageable || bestFallback;
}

function processAutoDodge() {
  const rawApi = POE2Cache.getRawPOE2?.() || null;
  if (POE2Cache.inLoadingTransition || (rawApi && !isInGameMemorySafe(rawApi))) {
    return;
  }
  if (!currentSettings.autoDodgeEnabled && !currentSettings.dangerOverlayEnabled) {
    if (typeof POE2Cache.isAutoDodgeHost === 'function' && POE2Cache.isAutoDodgeHost(PLUGIN_NAME)) {
      try {
        runAutoDodge({ enabled: false, scanForOverlayOnly: false });
      } catch (_) {}
    }
    POE2Cache.releaseAutoDodgeHost?.(PLUGIN_NAME);
    return;
  }
  try {
    const area = POE2Cache.getAreaInfo();
    if (area && isNonMapArea(area)) {
      if (typeof POE2Cache.isAutoDodgeHost === 'function' && POE2Cache.isAutoDodgeHost(PLUGIN_NAME)) {
        runAutoDodge({ enabled: false, scanForOverlayOnly: false });
        POE2Cache.releaseAutoDodgeHost?.(PLUGIN_NAME);
      }
      return;
    }
  } catch (_) {}

  if (
    Settings.peek('mapper', 'enabled') === true ||
    Settings.peek('quest_automator', 'enabled') === true ||
    (typeof POE2Cache.isAutoDodgeHost === 'function' && !POE2Cache.isAutoDodgeHost(PLUGIN_NAME))
  ) {
    return;
  }
  if (typeof POE2Cache.claimAutoDodgeHost === 'function' && !POE2Cache.claimAutoDodgeHost(PLUGIN_NAME, 450)) {
    return;
  }

  try {
    const dodged = runAutoDodge(buildAutoDodgePatch());
    if (!dodged && currentSettings.autoDodgeEnabled) {
      executeStandaloneWalkEgress();
    }
  } catch (_) {}
}

function getRaritySortValue(entity, rarityMode) {
  const rarity = entity.rarity || 0;
  switch (rarityMode) {
    case RARITY_PRIORITY.UNIQUE_FIRST:
      return rarity;
    case RARITY_PRIORITY.RARE_FIRST:
      return rarity === RARITY.RARE ? 3 : rarity === RARITY.UNIQUE ? 2 : rarity === RARITY.MAGIC ? 1 : 0;
    case RARITY_PRIORITY.MAGIC_FIRST:
      return rarity === RARITY.MAGIC ? 3 : rarity === RARITY.RARE ? 2 : rarity === RARITY.UNIQUE ? 1 : 0;
    case RARITY_PRIORITY.NORMAL_FIRST:
      return 3 - rarity;
    default:
      return 0;
  }
}

function compareByPriority(a, b, priority) {
  switch (priority) {
    case TARGET_PRIORITY.CLOSEST:
      return a.distance - b.distance;
    case TARGET_PRIORITY.FURTHEST:
      return b.distance - a.distance;
    case TARGET_PRIORITY.HIGHEST_MAX_HP:
      return (b.entity.healthMax || 0) - (a.entity.healthMax || 0);
    case TARGET_PRIORITY.HIGHEST_CURRENT_HP:
      return (b.entity.healthCurrent || 0) - (a.entity.healthCurrent || 0);
    case TARGET_PRIORITY.LOWEST_CURRENT_HP:
      return (a.entity.healthCurrent || 0) - (b.entity.healthCurrent || 0);
    default:
      return a.distance - b.distance;
  }
}

function sendDeferredIdleStop(now) {
  if (autoAttackHadTargetLastTick || POE2Cache.channelHoldActive === true) {
    stopActionAndResetChannel();
    stopResendAt = now + 300;
    autoAttackHadTargetLastTick = false;
  } else if (stopResendAt && now >= stopResendAt) {
    stopActionAndResetChannel();
    stopResendAt = 0;
  }
}

function isAutonomousCombatDriverActive(now = Date.now()) {
  const ts = Number(POE2Cache?.autonomousDriverActiveAt) || 0;
  return ts > 0 && now >= ts && now - ts < 1500;
}

function readAutoAttackInputActive() {
  if (currentSettings.autoAttackAlwaysActive || isAutonomousCombatDriverActive()) {
    _aaWasForcedActive = true;
    return true;
  }
  if (_aaWasForcedActive) {
    _aaWasForcedActive = false;
    stopActionAndResetChannel();
  }
  const keyboardBusy = isUiCapturingKeyboard();
  const ctrlDown = ImGui.isKeyDown(ImGui.Key.LeftCtrl) || ImGui.isKeyDown(ImGui.Key.RightCtrl);
  const shiftDown = ImGui.isKeyDown(ImGui.Key.LeftShift) || ImGui.isKeyDown(ImGui.Key.RightShift);
  const altDown = ImGui.isKeyDown(ImGui.Key.LeftAlt) || ImGui.isKeyDown(ImGui.Key.RightAlt);
  const modifiersOk =
    (!currentSettings.autoAttackKeyCtrl || ctrlDown) &&
    (!currentSettings.autoAttackKeyShift || shiftDown) &&
    (!currentSettings.autoAttackKeyAlt || altDown);

  if (currentSettings.autoAttackToggleMode) {
    if (
      !keyboardBusy &&
      modifiersOk &&
      currentSettings.autoAttackKey &&
      ImGui.isKeyPressed(currentSettings.autoAttackKey, false) &&
      !isGameChatInputActive(getApi())
    ) {
      autoAttackToggleActive = !autoAttackToggleActive;
      if (!autoAttackToggleActive) stopActionAndResetChannel();
    }
    return autoAttackToggleActive;
  }

  const isKeyDown =
    !keyboardBusy &&
    modifiersOk &&
    !!currentSettings.autoAttackKey &&
    ImGui.isKeyDown(currentSettings.autoAttackKey) &&
    !isGameChatInputActive(getApi());
  if (wasAttackKeyDown && !isKeyDown) {
    stopActionAndResetChannel();
    wasAttackKeyDown = false;
    return false;
  }
  wasAttackKeyDown = isKeyDown;
  return isKeyDown;
}

function computePlayerPooledHpPct(player) {
  if (!player) return 100;
  const hpCur = Math.max(0, Number(player.healthCurrent) || 0);
  const hpMax = Math.max(0, Number(player.healthMax) || 0);
  const esCur = Math.max(0, Number(player.esCurrent) || 0);
  const esMax = Math.max(0, Number(player.esMax) || 0);
  if (hpMax === 1 && esMax > 0) return Math.max(0, Math.min(100, (esCur / esMax) * 100));
  const totalMax = hpMax + esMax;
  if (totalMax <= 0) return 100;
  return Math.max(0, Math.min(100, ((hpCur + esCur) / totalMax) * 100));
}

function updateAndCheckUnderFire(player, now) {
  const hpPct = computePlayerPooledHpPct(player);
  return underFireStep(hpPct, now);
}

export function underFireStep(hpPct, now) {
  const idx = (_aaHpHistHead + _aaHpHistLen) % AA_HP_HIST_CAP;
  _aaHpHistPct[idx] = hpPct;
  _aaHpHistAt[idx] = now;
  if (_aaHpHistLen < AA_HP_HIST_CAP) _aaHpHistLen++;
  else _aaHpHistHead = (_aaHpHistHead + 1) % AA_HP_HIST_CAP;
  while (_aaHpHistLen > 0 && now - _aaHpHistAt[_aaHpHistHead] > AA_UNDER_FIRE_WINDOW_MS) {
    _aaHpHistHead = (_aaHpHistHead + 1) % AA_HP_HIST_CAP;
    _aaHpHistLen--;
  }
  let peak = hpPct;
  for (let i = 0; i < _aaHpHistLen; i++) {
    const p = _aaHpHistPct[(_aaHpHistHead + i) % AA_HP_HIST_CAP];
    if (p > peak) peak = p;
  }
  const r = _aaUnderFireResult;
  r.hpPct = hpPct;
  r.underFire = peak - hpPct >= AA_UNDER_FIRE_DROP_PCT;
  return r;
}

function isIktabVsEkbabOrder(areaId, aEntity, bEntity) {
  if (!BONE_PITS_AREA_RX.test(areaId)) return 0;
  const ha = `${aEntity.renderName || ''} ${aEntity.name || ''} ${aEntity.baseEntityPath || ''}`;
  const hb = `${bEntity.renderName || ''} ${bEntity.name || ''} ${bEntity.baseEntityPath || ''}`;
  const aIktab = IKTAB_BOSS_RX.test(ha);
  const bIktab = IKTAB_BOSS_RX.test(hb);
  const aEkbab = EKBAB_BOSS_RX.test(ha);
  const bEkbab = EKBAB_BOSS_RX.test(hb);
  if (aIktab && bEkbab) return -1;
  if (bIktab && aEkbab) return 1;
  return 0;
}

function buildAutoAttackScanPool(shared, effMaxDist) {
  const hostiles =
    typeof POE2Cache.getHostileMonsters === 'function' ? POE2Cache.getHostileMonsters(effMaxDist) || [] : [];
  if (hostiles.length === 0) return shared;
  const scanPool = hostiles.slice();
  const seenIds = new Set();
  for (let i = 0; i < scanPool.length; i++) {
    if (scanPool[i]?.id) seenIds.add(scanPool[i].id);
  }
  for (let i = 0; i < shared.length; i++) {
    const s = shared[i];
    if (!s || (s.id && seenIds.has(s.id))) continue;
    scanPool.push(s);
  }
  return scanPool;
}

function combatDistanceUnlessSetAside(entity, player, candRange, now, killFirst) {
  if (!killFirst && targetSetAside.isSetAside(entity, now)) return -1;
  return evaluateCombatMonsterDistance(entity, player, candRange, now, !killFirst);
}

function shelterReachCells(maxDist) {
  return Math.min(60, Math.max(10, Number(maxDist) || 0));
}

function getWrappedEntity(t) {
  return t.entity;
}

export function selectAutoAttackTarget(player, maxDist, visibilityMode, now, areaIdOverride = null) {
  const shared = POE2Cache.getSharedEntities() || [];
  const { hpPct, underFire } = updateAndCheckUnderFire(player, now);
  const effMaxDist = underFire ? Math.max(maxDist, AA_UNDER_FIRE_MIN_RANGE) : maxDist;
  const areaId =
    areaIdOverride !== null && areaIdOverride !== undefined
      ? String(areaIdOverride)
      : String(POE2Cache.getAreaInfo?.()?.areaId || '');

  const boneTrap = detectBoneWallTrap(shared, player);
  if (boneTrap.trapped && boneTrap.targetSegment && isValidServerEntityId(boneTrap.targetSegment.id)) {
    const bw = boneTrap.targetSegment;
    const bwDist = hasValidGrid(bw) ? Math.hypot(bw.gridX - player.gridX, bw.gridY - player.gridY) : 10;
    const wrapped = {
      entity: bw,
      distance: bwDist,
      isObjectiveBoss: false,
      isKillFirst: true,
      needsLoF: false,
      cannotDie: false,
    };
    _aaLockedTargetId = bw.id;
    _aaLockedAt = now;
    return { target: wrapped, pool: [wrapped], lofPasses: () => true };
  }

  const targets = [];
  const scanPool = buildAutoAttackScanPool(shared, effMaxDist);

  for (let i = 0; i < scanPool.length; i++) {
    const entity = scanPool[i];
    const killFirst = isKillFirstEntity(entity);
    const candRange = killFirst ? Math.max(effMaxDist, 180) : effMaxDist;
    const dist = combatDistanceUnlessSetAside(entity, player, candRange, now, killFirst);
    if (dist < 0) continue;
    const isObjectiveBoss = (entity.rarity || 0) === RARITY.UNIQUE && isEntityLikelyMainObjectiveBoss(entity);
    targets.push({
      entity,
      distance: dist,
      isObjectiveBoss,
      isKillFirst: killFirst,
      needsLoF: visibilityMode !== AUTO_ATTACK_VISIBILITY_MODE.OFF && dist > 28 && !isObjectiveBoss && !killFirst,
      cannotDie: hasCannotDieBuff(entity),
    });
  }
  if (targets.length === 0) {
    _aaLockedTargetId = 0;
    return { target: null, pool: [] };
  }

  const shelterTargets = filterTargetsFromShelter(targets, shelterReachCells(maxDist), now, getWrappedEntity);
  const damageableTargets = shelterTargets.filter((t) => !t.cannotDie);
  const pool = damageableTargets.length > 0 ? damageableTargets : shelterTargets;
  const rarityMode = Number(currentSettings.autoAttackRarityPriority) || RARITY_PRIORITY.NONE;
  const priority = Number(currentSettings.autoAttackPriority) || TARGET_PRIORITY.CLOSEST;

  pool.sort((a, b) => {
    if (a.cannotDie !== b.cannotDie) return a.cannotDie ? 1 : -1;
    if (a.isKillFirst !== b.isKillFirst) return a.isKillFirst ? -1 : 1;
    const bonePitsCmp = isIktabVsEkbabOrder(areaId, a.entity, b.entity);
    if (bonePitsCmp !== 0) return bonePitsCmp;
    if (rarityMode !== RARITY_PRIORITY.NONE) {
      const rarityA = getRaritySortValue(a.entity, rarityMode);
      const rarityB = getRaritySortValue(b.entity, rarityMode);
      if (rarityA !== rarityB) return rarityB - rarityA;
    }
    return compareByPriority(a, b, priority);
  });

  const lofPasses = (t) => {
    if (visibilityMode === AUTO_ATTACK_VISIBILITY_MODE.OFF || !t.needsLoF) return true;
    if (t._lofOk === undefined) {
      t._lofOk = checkVisibilityForAttack(player, t.entity, effMaxDist, visibilityMode);
    }
    return t._lofOk;
  };

  let target = null;
  for (let i = 0; i < pool.length; i++) {
    if (pool[i].isKillFirst && lofPasses(pool[i])) {
      target = pool[i];
      break;
    }
  }
  if (!target && hpPct <= AA_LOW_HP_FLASK_FINISH_PCT) {
    let weakest = null;
    let weakestHp = Infinity;
    for (let i = 0; i < pool.length; i++) {
      const t = pool[i];
      if (t.distance > AA_LOW_HP_FLASK_FINISH_DIST || (t.entity.rarity || 0) >= RARITY.UNIQUE) continue;
      const curHp = (Number(t.entity.healthCurrent) || 0) + (Number(t.entity.esCurrent) || 0);
      if (curHp > 0 && curHp < weakestHp && lofPasses(t)) {
        weakestHp = curHp;
        weakest = t;
      }
    }
    if (weakest) target = weakest;
  }
  if (!target && _aaLockedTargetId && now - _aaLockedAt < AA_LOCK_DWELL_MS) {
    for (let i = 0; i < pool.length; i++) {
      if (pool[i].entity.id === _aaLockedTargetId && lofPasses(pool[i])) {
        target = pool[i];
        break;
      }
    }
  }
  if (!target && currentSettings.bossTargetPriority) {
    let bestBoss = null;
    for (let i = 0; i < pool.length; i++) {
      const t = pool[i];
      if (!t.isObjectiveBoss || !lofPasses(t)) continue;
      if (!bestBoss) {
        bestBoss = t;
        continue;
      }
      const bp = isIktabVsEkbabOrder(areaId, t.entity, bestBoss.entity);
      if (bp < 0 || (bp === 0 && t.distance < bestBoss.distance)) {
        bestBoss = t;
      }
    }
    target = bestBoss;
  }
  if (!target) {
    for (let i = 0; i < pool.length; i++) {
      if (lofPasses(pool[i])) {
        target = pool[i];
        break;
      }
    }
  }
  if (target && target.entity.id !== _aaLockedTargetId) {
    _aaLockedTargetId = target.entity.id;
    _aaLockedAt = now;
  }
  return { target, pool, lofPasses };
}

function updateStaleTargetWatchdog(target, now) {
  if (target?.isKillFirst || isKillFirstEntity(target?.entity)) return false;
  const tid = target.entity.id;
  const thp = (target.entity.healthCurrent || 0) + (target.entity.esCurrent || 0);
  if (aaStaleTid !== tid) {
    aaStaleTid = tid;
    aaStaleSince = now;
    aaStaleCasts = 0;
  } else if (thp < aaStaleHp - 1) {
    aaStaleSince = now;
    aaStaleCasts = 0;
    if (tid === _hpFrozenBanId) _hpFrozenBanConsec = 0;
  } else if (thp > aaStaleHp + 1) {
    aaStaleSince = now;
  } else if (now - aaStaleSince > AA_STALE_WINDOW_MS && aaStaleCasts < AA_STALE_MIN_CASTS) {
    if (now - _staleNoCastLogAt > 2000) {
      _staleNoCastLogAt = now;
      let nfr;
      try {
        nfr = lastNoFireReason() || '?';
      } catch (_) {
        nfr = '?';
      }
      console.log(
        `[Rotation] hp flat on ${(target.entity.renderName || target.entity.name || '?').split('/').pop()} (${aaStaleCasts} casts, ${nfr}) -> NO ban`
      );
    }
    aaStaleSince = now;
  } else if (now - aaStaleSince > AA_STALE_WINDOW_MS) {
    const prevRep = aaStaleRepeat.get(tid);
    const repCount = (prevRep && now - prevRep.at < AA_STALE_REPEAT_TTL_MS ? prevRep.n : 0) + 1;
    aaStaleRepeat.set(tid, { n: repCount, at: now });
    const isRarePlus = (target.entity.rarity || 0) >= RARITY.RARE;
    const isUniquePlus = (target.entity.rarity || 0) >= RARITY.UNIQUE;
    const consecNext = tid === _hpFrozenBanId ? _hpFrozenBanConsec + 1 : 1;
    const banMs = isUniquePlus ? 4000 : isRarePlus ? (consecNext >= 4 ? 30000 : 4000) : repCount >= 2 ? 30000 : 5000;
    aaStaleBL.set(tid, now + banMs);
    _hpFrozenBanConsec = consecNext;
    _hpFrozenBanId = tid;
    try {
      POE2Cache.rotationBan = { id: tid, until: now + banMs, at: now, consec: _hpFrozenBanConsec, rare: isRarePlus };
    } catch (_) {}
    stopActionAndResetChannel();
    autoAttackHadTargetLastTick = false;
    aaStaleTid = 0;
    return true;
  }
  aaStaleHp = thp;
  return false;
}

function recordAutoAttackFired(now) {
  if (IDLE_DETECT_BUS_ON) {
    try {
      POE2Cache.lastRotationCastAt = now;
    } catch (_) {}
  }
  idleStopSent = false;
  stopResendAt = 0;
  const lockMs = Math.max(
    AUTO_ATTACK_COOLDOWN_MS,
    Number(currentSettings.postSuccessLockMs) || 0,
    MIN_POST_SUCCESS_LOCK_MS
  );
  lastAutoAttackTime = now - AUTO_ATTACK_COOLDOWN_MS + lockMs;
}

function isPlayerHardCc(player) {
  if (!player) return false;
  if (isPlayerFrozenEffective(player)) return true;
  const buffs = Array.isArray(player.buffs) ? player.buffs : null;
  if (!buffs || buffs.length === 0) return false;
  for (let i = 0; i < buffs.length; i++) {
    const b = buffs[i];
    if (b && typeof b === 'object' && b.buffType === 4) continue;
    const nm = typeof b === 'string' ? b : b?.name || b?.id || '';
    if (!nm) continue;
    const low = String(nm).toLowerCase();
    if (low === 'frozen' || low === 'sanctum_frozen') continue;
    if (isHardCCBuff(low)) return true;
  }
  return false;
}

function processAutoAttack() {
  const dodgeUntil = POE2Cache.dodgeRollUntil || 0;
  if (dodgeUntil && Date.now() < dodgeUntil) return;

  if (!currentSettings.autoAttackEnabled) {
    if (autoAttackHadTargetLastTick) {
      stopActionAndResetChannel();
      autoAttackHadTargetLastTick = false;
    }
    wasAttackKeyDown = false;
    autoAttackToggleActive = false;
    aaStaleBL.clear();
    aaStaleRepeat.clear();
    _invulnWatch.clear();
    aaStaleTid = 0;
    return;
  }

  const rawApi = POE2Cache.getRawPOE2?.() || null;
  const inGameSafe = !rawApi || isInGameMemorySafe(rawApi);
  if (POE2Cache.inLoadingTransition || !inGameSafe) {
    if (!inGameSafe) {
      autoAttackToggleActive = false;
      wasAttackKeyDown = false;
    }
    if (isLoggedOutState(rawApi) !== true) {
      sendDeferredIdleStop(Date.now());
    }
    return;
  }
  if (!readAutoAttackInputActive()) {
    autoAttackHadTargetLastTick = false;
    return;
  }

  const now = Date.now();
  if (now - lastAutoAttackTime < AUTO_ATTACK_COOLDOWN_MS) return;
  lastAutoAttackTime = now;

  const player = POE2Cache.getLocalPlayer();
  if (!hasValidGrid(player)) return;
  if (
    player.isAlive === false ||
    player.isDead === true ||
    (Number.isFinite(player.healthMax) &&
      player.healthMax > 0 &&
      Number.isFinite(player.healthCurrent) &&
      player.healthCurrent <= 0)
  ) {
    autoAttackToggleActive = false;
    sendDeferredIdleStop(now);
    return;
  }
  if (isPlayerHardCc(player)) {
    sendDeferredIdleStop(now);
    return;
  }
  try {
    const area = POE2Cache.getAreaInfo();
    if (area && (area.isLoaded === false || isNonMapArea(area))) {
      sendDeferredIdleStop(now);
      return;
    }
  } catch (_) {}

  const visibilityMode = Number(currentSettings.autoAttackVisibilityMode) || AUTO_ATTACK_VISIBILITY_MODE.OFF;
  const maxDist = Number(currentSettings.autoAttackDistance) || 100;
  const sel = selectAutoAttackTarget(player, maxDist, visibilityMode, now);
  let target = sel.target;

  if (!target) {
    const firedUntargeted = executeRotationOnTarget(null, 0, _EA_NO_HOSTILE_OPTS);
    if (firedUntargeted) {
      recordAutoAttackFired(now);
      return;
    }
    if (lastNoFireReason() !== 'channeling' && !POE2Cache.channelHoldActive) {
      sendDeferredIdleStop(now);
    }
    return;
  }

  if (INVULN_GATE_ON && hasInvulnImmunity(target.entity)) {
    let altTarget = null;
    for (let i = 0; i < sel.pool.length; i++) {
      const t = sel.pool[i];
      if (t.entity.id !== target.entity.id && !hasInvulnImmunity(t.entity) && sel.lofPasses(t)) {
        altTarget = t;
        break;
      }
    }
    if (altTarget) {
      target = altTarget;
    } else {
      aaStaleTid = target.entity.id;
      aaStaleSince = now;
      aaStaleHp = (target.entity.healthCurrent || 0) + (target.entity.esCurrent || 0);
      aaStaleCasts = 0;
      if (now - _invulnHoldLast > 5000) {
        _invulnHoldLast = now;
        console.log(
          `[Rotation] hold: ${(target.entity.renderName || target.entity.name || '?').split('/').pop()} invulnerable`
        );
      }
      sendDeferredIdleStop(now);
      return;
    }
  }

  if (target.isObjectiveBoss && target.entity.id && !_engagedBossIds.has(target.entity.id)) {
    _engagedBossIds.add(target.entity.id);
    noteBossEngaged(target.entity.gridX, target.entity.gridY, target.entity.id);
  }

  autoAttackHadTargetLastTick = true;
  lastTargetName =
    target.entity.renderName || target.entity.name || target.entity.baseEntityPath || target.entity.path || 'Unknown';
  lastTargetHP = target.entity.healthCurrent || 0;
  lastTargetMaxHP = target.entity.healthMax || 0;
  lastTargetRarity = target.entity.rarity || 0;

  if (updateStaleTargetWatchdog(target, now)) return;

  const fired = executeRotationOnTarget(target.entity, target.distance);
  if (fired) {
    aaStaleCasts += 1;
    recordAutoAttackFired(now);
  } else if (!idleStopSent && lastNoFireReason() === 'no-skill-eligible') {
    stopActionAndResetChannel();
    idleStopSent = true;
  }
}

function dispatchQuickAction(api, player, qa, skill, packetBytes, wsIdx, now) {
  switch (qa.mode) {
    case QUICK_ACTION_MODES.SELF:
      if (qa.channeled) {
        return testCastSkill({ ...skill, packetBytes, weaponSet: wsIdx + 1 }, 0, 0, 0, null, true);
      }
      return sendPacketSafe(api, buildSelfPacket(packetBytes, wsIdx));
    case QUICK_ACTION_MODES.DIRECTION_TO_TARGET: {
      const target = findBestQuickActionTarget(player, qa.distance || 300, now);
      if (!target) return false;
      const deltas = directGridDeltas(target.gridX - player.gridX, target.gridY - player.gridY, qa.distance || 200);
      if (qa.channeled) {
        return testCastSkill(
          { ...skill, packetBytes, weaponSet: wsIdx + 1 },
          2,
          0,
          qa.distance || 200,
          null,
          true,
          deltas
        );
      }
      return sendPacketSafe(api, buildDirectionalPacket(packetBytes, deltas.dx, deltas.dy, wsIdx));
    }
    case QUICK_ACTION_MODES.CURSOR: {
      const mousePos = ImGui.getMousePos();
      const deltas = projectCursorToGridDeltas(api, player, mousePos, qa.distance || 200);
      if (!deltas) return false;
      if (qa.channeled) {
        return testCastSkill(
          { ...skill, packetBytes, weaponSet: wsIdx + 1 },
          2,
          0,
          qa.distance || 200,
          null,
          true,
          deltas
        );
      }
      return sendPacketSafe(api, buildDirectionalPacket(packetBytes, deltas.dx, deltas.dy, wsIdx));
    }
    case QUICK_ACTION_MODES.DEAD_TARGET: {
      const deadTarget = findNearestDeadEntity(qa.distance || 300);
      if (!deadTarget || !isValidServerEntityId(deadTarget.id) || !hasValidGrid(deadTarget)) return false;
      const ok = sendPacketSafe(
        api,
        buildTargetPacket(packetBytes, deadTarget.id, deadTarget.gridX, deadTarget.gridY, wsIdx)
      );
      if (ok) markCorpseConsumed(deadTarget.id, now);
      return ok;
    }
    case QUICK_ACTION_MODES.CURSOR_TARGET: {
      const cursorTarget = findAliveEntityNearestToCursor(qa.distance || 500);
      if (!cursorTarget || !isValidServerEntityId(cursorTarget.id) || !hasValidGrid(cursorTarget)) return false;
      if (qa.channeled) {
        return testCastSkill(
          { ...skill, packetBytes, weaponSet: wsIdx + 1 },
          0,
          0,
          qa.distance || 500,
          cursorTarget,
          true
        );
      }
      return sendPacketSafe(
        api,
        buildTargetPacket(packetBytes, cursorTarget.id, cursorTarget.gridX, cursorTarget.gridY, wsIdx)
      );
    }
    case QUICK_ACTION_MODES.DEAD_CURSOR_TARGET: {
      const deadCursorTarget = findDeadEntityNearestToCursor(qa.distance || 500);
      if (!deadCursorTarget || !isValidServerEntityId(deadCursorTarget.id) || !hasValidGrid(deadCursorTarget)) {
        return false;
      }
      const ok = sendPacketSafe(
        api,
        buildTargetPacket(packetBytes, deadCursorTarget.id, deadCursorTarget.gridX, deadCursorTarget.gridY, wsIdx)
      );
      if (ok) markCorpseConsumed(deadCursorTarget.id, now);
      return ok;
    }
    case QUICK_ACTION_MODES.TARGET:
    default: {
      const target = findBestQuickActionTarget(player, qa.distance || 300, now);
      if (!target) return false;
      if (qa.channeled) {
        return testCastSkill({ ...skill, packetBytes, weaponSet: wsIdx + 1 }, 0, 0, qa.distance || 300, target, true);
      }
      return sendPacketSafe(api, buildTargetPacket(packetBytes, target.id, target.gridX, target.gridY, wsIdx));
    }
  }
}

function processQuickActions() {
  if (!quickActions || quickActions.length === 0) return;
  const rawApi = POE2Cache.getRawPOE2?.() || null;
  const inGameSafe = !rawApi || isInGameMemorySafe(rawApi);
  if (POE2Cache.inLoadingTransition || !inGameSafe) {
    if (!inGameSafe) {
      autoAttackToggleActive = false;
      wasAttackKeyDown = false;
    }
    if (isLoggedOutState(rawApi) !== true) {
      sendDeferredIdleStop(Date.now());
    }
    return;
  }
  if (isUiCapturingKeyboard()) return;

  const now = Date.now();
  if ((POE2Cache.dodgeRollUntil || 0) > now) return;
  if (POE2Cache.isActionBusy?.(PLUGIN_NAME)) return;

  const player = POE2Cache.getLocalPlayer();
  if (!hasValidGrid(player)) return;
  if (
    player.isAlive === false ||
    player.isDead === true ||
    (Number.isFinite(player.healthMax) &&
      player.healthMax > 0 &&
      Number.isFinite(player.healthCurrent) &&
      player.healthCurrent <= 0)
  ) {
    autoAttackToggleActive = false;
    sendDeferredIdleStop(now);
    return;
  }
  if (isPlayerHardCc(player)) {
    return;
  }
  try {
    const area = POE2Cache.getAreaInfo();
    if (area && (area.isLoaded === false || isNonMapArea(area))) {
      sendDeferredIdleStop(now);
      return;
    }
  } catch (_) {}
  const api = getApi();
  if (!api) return;

  const ctrlDown = ImGui.isKeyDown(ImGui.Key.LeftCtrl) || ImGui.isKeyDown(ImGui.Key.RightCtrl);
  const shiftDown = ImGui.isKeyDown(ImGui.Key.LeftShift) || ImGui.isKeyDown(ImGui.Key.RightShift);
  const altDown = ImGui.isKeyDown(ImGui.Key.LeftAlt) || ImGui.isKeyDown(ImGui.Key.RightAlt);

  for (let i = 0; i < quickActions.length; i++) {
    const qa = quickActions[i];
    if (!qa || !qa.enabled || !qa.key) continue;

    const modifiersOk = (!qa.keyCtrl || ctrlDown) && (!qa.keyShift || shiftDown) && (!qa.keyAlt || altDown);
    if (!modifiersOk || !ImGui.isKeyPressed(qa.key, false)) continue;
    if (isGameChatInputActive(rawApi)) return;

    const qaKey = qa.id || String(i);
    if (now - (quickActionCooldowns.get(qaKey) || 0) < (qa.cooldown || 100)) continue;

    let skill = qa.skillName ? findSkillByName(qa.skillName, qa) : null;
    if (!skill && !qa.skillName && qa.packetBytes && qa.packetBytes.length >= 4) {
      skill = { packetBytes: qa.packetBytes, weaponSet: qa.weaponSet || 1 };
    }
    if (!skill || !skill.packetBytes) continue;

    const wsIdx = skill.weaponSet ? (skill.weaponSet - 1) & 1 : skill.packetBytes[3] & 1;
    const packetBytes = normalizeSkillBytes(skill.packetBytes, wsIdx);
    if (!packetBytes || _isOnCd(packetBytes, wsIdx, player)) continue;

    if (dispatchQuickAction(api, player, qa, skill, packetBytes, wsIdx, now)) {
      quickActionCooldowns.set(qaKey, now);
      recordBackwardLeapCast(skill, now, player);
      try {
        POE2Cache.lastRotationCastAt = now;
      } catch (_) {}
    }
  }
}

function runCombatTick() {
  if (_pluginDisabled) return;
  ensureInitialized();
  const curFrame = POE2Cache.frameNumber || 0;
  const now = Date.now();
  if (curFrame > 0 && _lastTickFrame === curFrame) return;
  if (curFrame === 0 && now - _lastZeroFrameTickAt < 12) return;
  _lastTickFrame = curFrame;
  _lastZeroFrameTickAt = now;

  loadPlayerSettings();
  const rawApi = POE2Cache.getRawPOE2?.() || null;
  const inGameSafe = !rawApi || isInGameMemorySafe(rawApi);
  if (POE2Cache.inLoadingTransition || !inGameSafe) {
    if (!inGameSafe) {
      autoAttackToggleActive = false;
      wasAttackKeyDown = false;
    }
    if (isLoggedOutState(rawApi) !== true) {
      sendDeferredIdleStop(now);
    }
    tickOrbWalker(currentSettings, now);
    return;
  }
  channelArbiterTick();
  processAutoDodge();
  const orbRes = tickOrbWalker(currentSettings, now);
  if (!orbRes.active && !orbRes.preempted) {
    processAutoAttack();
  }
  processQuickActions();
}

function syncAutoAttackBindState() {
  if (!_aaBindState.listening) {
    _aaBindState.key = currentSettings.autoAttackKey || 0;
    _aaBindState.ctrl = !!currentSettings.autoAttackKeyCtrl;
    _aaBindState.shift = !!currentSettings.autoAttackKeyShift;
    _aaBindState.alt = !!currentSettings.autoAttackKeyAlt;
  }
  return _aaBindState;
}

function getQaBindState(qa) {
  const qaKey = qa.id;
  let st = _qaBindStates.get(qaKey);
  if (!st) {
    st = { key: qa.key || 0, ctrl: !!qa.keyCtrl, shift: !!qa.keyShift, alt: !!qa.keyAlt, listening: false };
    _qaBindStates.set(qaKey, st);
  } else if (!st.listening) {
    st.key = qa.key || 0;
    st.ctrl = !!qa.keyCtrl;
    st.shift = !!qa.keyShift;
    st.alt = !!qa.keyAlt;
  }
  return st;
}

function getModeLabel(mode) {
  const found = QUICK_ACTION_MODE_LIST.find((m) => m.id === mode);
  return found ? found.label : mode || 'Target';
}

function drawQuickActionsUI() {
  const activeSkills = getActiveSkills();
  const qaNameMV = getPersistentMV(ImGui, 'ea_qa_name', 'New Action');
  const qaDistMV = getPersistentMV(ImGui, 'ea_qa_dist', 200);
  const qaCdMV = getPersistentMV(ImGui, 'ea_qa_cd', 100);
  const qaChanMV = getPersistentMV(ImGui, 'ea_qa_chan', false);

  if (quickActions.length === 0) {
    ImGui.textColored(PALETTE.textMuted, 'No quick actions configured yet.');
  } else {
    let deleteIndex = -1;
    const compactQa = getEffectiveAvailWidth(ImGui, 520) < 460;
    const tblFlags =
      (ImGui.TableFlags?.RowBg ?? 0) |
      (ImGui.TableFlags?.BordersInnerH ?? 0) |
      (ImGui.TableFlags?.NoSavedSettings ?? 16) |
      (ImGui.TableFlags?.SizingStretchProp ?? 24576);
    const qaCols = compactQa ? 3 : 4;
    withTable(ImGui, `ea_qa_tbl_${qaCols}`, qaCols, tblFlags, 0, 0, () => {
      ImGui.tableSetupColumn('Action', ImGui.TableColumnFlags?.WidthStretch ?? 8, 1.5);
      if (!compactQa) {
        ImGui.tableSetupColumn('Mode', ImGui.TableColumnFlags?.WidthFixed ?? 16, 104);
      }
      ImGui.tableSetupColumn('Hotkey', ImGui.TableColumnFlags?.WidthFixed ?? 16, compactQa ? 84 : 96);
      ImGui.tableSetupColumn('', ImGui.TableColumnFlags?.WidthFixed ?? 16, compactQa ? 48 : 56);
      ImGui.tableHeadersRow();

      for (let i = 0; i < quickActions.length; i++) {
        const qa = quickActions[i];
        ImGui.tableNextRow();
        ImGui.pushID(String(qa.id || `qa_${i}`));
        try {
          ImGui.tableNextColumn();
          const enMV = getCachedMV(ImGui, `ea_qa_en_${qa.id || i}`, !!qa.enabled);
          if (uiToggle(ImGui, `##qaen_${i}`, enMV, { tone: 'ok' })) {
            qa.enabled = !!enMV.value;
            saveQuickActions();
          }
          ImGui.sameLine();
          ImGui.textColored(qa.enabled ? PALETTE.emerald : PALETTE.textMuted, escImGui(qa.name || 'Action'));
          if (compactQa && typeof ImGui.isItemHovered === 'function' && ImGui.isItemHovered()) {
            uiTooltip(ImGui, `${qa.name || 'Action'} | Mode: ${rawDrawText(getModeLabel(qa.mode))}`);
          }

          if (!compactQa) {
            ImGui.tableNextColumn();
            keyBadge(ImGui, rawDrawText(getModeLabel(qa.mode)), 'info');
          }

          ImGui.tableNextColumn();
          const bindState = getQaBindState(qa);
          hotkeyPill(ImGui, `qa_hk_${qa.id || i}`, bindState, {
            width: compactQa ? 80 : 90,
            height: 22,
            onChange: (nb) => {
              qa.key = nb.key;
              qa.keyCtrl = nb.ctrl;
              qa.keyShift = nb.shift;
              qa.keyAlt = nb.alt;
              saveQuickActions();
            },
          });

          ImGui.tableNextColumn();
          if (uiButton(ImGui, `Del##qad_${i}`, { variant: 'danger', compact: true, width: compactQa ? 42 : 48 })) {
            deleteIndex = i;
          }
        } finally {
          ImGui.popID();
        }
      }
    });

    if (deleteIndex >= 0 && deleteIndex < quickActions.length) {
      const removed = quickActions.splice(deleteIndex, 1)[0];
      if (removed && removed.id) {
        quickActionCooldowns.delete(removed.id);
        _qaBindStates.delete(removed.id);
      }
      saveQuickActions();
    }
  }

  gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 6 });
  sectionHeader(ImGui, 'Add Quick Action');

  settingsRow(
    ImGui,
    'Label',
    () => {
      uiTextInput(ImGui, '##ea_qaname', qaNameMV, 'Action label...', { width: 190 });
    },
    { labelRatio: 0.3 }
  );

  if (activeSkills.length > 0) {
    settingsRow(
      ImGui,
      'Skill',
      () => {
        const preview =
          qaSelectedSkillIndex >= 0 && qaSelectedSkillIndex < activeSkills.length
            ? rawDrawText(
                activeSkills[qaSelectedSkillIndex].skillName ||
                  activeSkills[qaSelectedSkillIndex].resolvedName ||
                  'Skill'
              )
            : 'Select a skill...';
        withCombo(ImGui, '##ea_qaskill', preview, 0, () => {
          for (let s = 0; s < activeSkills.length; s++) {
            const sk = activeSkills[s];
            const wsTag = `WS${sk.weaponSet || (sk.packetBytes && (sk.packetBytes[3] & 1) + 1) || 1}`;
            const nm = sk.skillName || sk.resolvedName || `TypeID 0x${(sk.typeId || 0).toString(16)}`;
            if (ImGui.selectable(`[${wsTag}] ${rawDrawText(nm)}##qs${s}`, qaSelectedSkillIndex === s)) {
              qaSelectedSkillIndex = s;
            }
          }
        });
      },
      { labelRatio: 0.3 }
    );
  } else {
    ImGui.textColored(PALETTE.textMuted, 'No active hotbar skills detected yet.');
  }

  const modeRes = uiChipGroup(ImGui, 'ea_qa_mode_chips', QUICK_ACTION_MODE_CHIPS, String(qaSelectedMode), {
    multi: false,
    tone: 'gold',
    height: 21,
  });
  if (modeRes.changed) qaSelectedMode = Number(modeRes.selected) || 0;

  if (qaSelectedMode === 5 || qaSelectedMode === 6) {
    uiSliderInt(ImGui, 'Distance##qadist', qaDistMV, 0, 500, {
      suffix: 'u',
      defaultVal: 200,
      tone: 'cyan',
      compact: true,
    });
    uiToggle(ImGui, 'Channeled (auto-releases @800ms)##qachan', qaChanMV, { tone: 'info' });
  }
  uiSliderInt(ImGui, 'Cooldown##qacd', qaCdMV, 0, 2000, { suffix: 'ms', defaultVal: 100, tone: 'gold', compact: true });

  if (qaSelectedSkillIndex >= 0 && qaSelectedSkillIndex < activeSkills.length) {
    if (uiButton(ImGui, 'Add Quick Action##ea_addqa', { variant: 'primary', tone: 'emerald', width: 164 })) {
      const skill = activeSkills[qaSelectedSkillIndex];
      const wsIdx = skill.weaponSet ? (skill.weaponSet - 1) & 1 : 0;
      const isDirMode = qaSelectedMode === 5 || qaSelectedMode === 6;
      _qaSeq += 1;
      quickActions.push({
        id: `qa_${Date.now().toString(36)}_${_qaSeq}`,
        enabled: true,
        name: String(qaNameMV.value || '').trim() || 'Quick Action',
        skillName: skill.skillName || skill.resolvedName || null,
        grantedEffect: skill.grantedEffect || null,
        packetBytes: normalizeSkillBytes(skill.packetBytes, wsIdx),
        typeId: skill.typeId,
        weaponSet: skill.weaponSet || 1,
        mode: QUICK_ACTION_MODE_LIST[qaSelectedMode].id,
        distance: isDirMode ? Number(qaDistMV.value) || 200 : 0,
        cooldown: Number(qaCdMV.value) || 100,
        channeled: isDirMode && !!qaChanMV.value,
        key: 0,
        keyCtrl: false,
        keyShift: false,
        keyAlt: false,
      });
      saveQuickActions();
      qaNameMV.value = 'New Action';
      qaSelectedSkillIndex = -1;
      qaChanMV.value = false;
    }
  }
}

function drawCombatTab(isExpert) {
  const aaEnabledMV = getCachedMV(ImGui, 'ea_aa_enabled', !!currentSettings.autoAttackEnabled);
  const aaToggleMV = getCachedMV(ImGui, 'ea_aa_toggle', !!currentSettings.autoAttackToggleMode);
  const aaAlwaysMV = getCachedMV(ImGui, 'ea_aa_always', !!currentSettings.autoAttackAlwaysActive);
  const aaDistMV = getCachedMV(ImGui, 'ea_aa_dist', Number(currentSettings.autoAttackDistance) || 100);
  const aaBossMV = getCachedMV(ImGui, 'ea_aa_boss', !!currentSettings.bossTargetPriority);
  const aaExclMV = getCachedMV(ImGui, 'ea_aa_excl', currentSettings.useAttackExclusions !== false);
  const aaLockMV = getCachedMV(
    ImGui,
    'ea_aa_lock',
    Math.max(MIN_POST_SUCCESS_LOCK_MS, Number(currentSettings.postSuccessLockMs) || 250)
  );

  withCard(
    ImGui,
    'ea_aa_card',
    { tone: currentSettings.autoAttackEnabled ? 'ok' : 'muted', title: 'Auto-Attack & Targeting' },
    () => {
      if (
        uiToggle(ImGui, 'Enable Auto-Attack##ea_aa', aaEnabledMV, {
          tone: 'ok',
          desc: 'Executes Rotation Builder pipeline while hotkey is held/toggled',
          help: 'Runs your Rotation Builder pipeline against hostiles (and self/corpse/cursor steps when clear).',
        })
      ) {
        saveSetting('autoAttackEnabled', !!aaEnabledMV.value);
      }
      if (currentSettings.autoAttackEnabled && currentSettings.orbWalkerEnabled) {
        statusBadge(ImGui, 'ORB WALKER ARMED', 'cyan');
        ImGui.textWrapped('Orb Walker owns cursor combat while its hold key is active.');
      }

      drawSmartAutoFlowStrip(ImGui, 'ea_cmb');

      const aaBind = syncAutoAttackBindState();
      settingsRow(
        ImGui,
        'Auto-Attack Hotkey',
        () => {
          hotkeyPill(ImGui, 'ea_aa_hk', aaBind, {
            width: 136,
            height: 22,
            onChange: (nb) => {
              saveSetting('autoAttackKey', nb.key);
              saveSetting('autoAttackKeyCtrl', nb.ctrl);
              saveSetting('autoAttackKeyShift', nb.shift);
              saveSetting('autoAttackKeyAlt', nb.alt);
            },
          });
        },
        { labelRatio: 0.44 }
      );

      if (currentSettings.autoAttackEnabled) {
        if (
          uiToggle(ImGui, 'Always Active (No Key Hold)##ea_always', aaAlwaysMV, {
            tone: 'emerald',
            desc: 'Fires rotation automatically whenever hostiles are in range (auto-enabled during Mapper/Quest)',
          })
        ) {
          saveSetting('autoAttackAlwaysActive', !!aaAlwaysMV.value);
        }
        if (uiToggle(ImGui, 'Toggle Mode (tap to latch)##ea_tog', aaToggleMV, { tone: 'gold' })) {
          autoAttackToggleActive = false;
          saveSetting('autoAttackToggleMode', !!aaToggleMV.value);
        }

        settingsRow(
          ImGui,
          'Target Priority',
          () => {
            const curPrio = Number(currentSettings.autoAttackPriority) || 0;
            const curPrioName = TARGET_PRIORITY_NAMES[curPrio] || 'Closest';
            withCombo(ImGui, '##ea_target_prio', rawDrawText(curPrioName), 0, () => {
              for (const [valStr, pName] of Object.entries(TARGET_PRIORITY_NAMES)) {
                const pVal = Number(valStr);
                if (ImGui.selectable(`${rawDrawText(pName)}##ea_tp_${pVal}`, curPrio === pVal)) {
                  saveSetting('autoAttackPriority', pVal);
                }
              }
            });
          },
          { labelRatio: 0.4 }
        );

        if (
          uiSliderInt(ImGui, 'Attack Distance##aadist', aaDistMV, 50, 1000, {
            suffix: 'u',
            defaultVal: 100,
            tone: 'cyan',
            compact: true,
          })
        ) {
          saveSetting('autoAttackDistance', Number(aaDistMV.value) || 100);
        }

        if (uiToggle(ImGui, 'Boss Target Priority##ea_boss', aaBossMV, { tone: 'gold' })) {
          saveSetting('bossTargetPriority', !!aaBossMV.value);
        }
        uiHelpMarker(ImGui, 'Prioritizes main map objective Unique bosses whenever in range and Line of Fire.', {
          sameLine: true,
        });

        if (isExpert) {
          gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 4 });
          sectionHeader(ImGui, 'Expert Combat Filtering');

          settingsRow(
            ImGui,
            'Rarity Priority',
            () => {
              const curRar = Number(currentSettings.autoAttackRarityPriority) || 0;
              const curRarName = RARITY_PRIORITY_NAMES[curRar] || 'None (ignore rarity)';
              withCombo(ImGui, '##ea_rarity_prio', rawDrawText(curRarName), 0, () => {
                for (const [valStr, rName] of Object.entries(RARITY_PRIORITY_NAMES)) {
                  const rVal = Number(valStr);
                  if (ImGui.selectable(`${rawDrawText(rName)}##ea_rp_${rVal}`, curRar === rVal)) {
                    saveSetting('autoAttackRarityPriority', rVal);
                  }
                }
              });
            },
            { labelRatio: 0.4 }
          );

          const curVis = Number(currentSettings.autoAttackVisibilityMode) || 0;
          settingsRow(
            ImGui,
            'Visibility Filter',
            () => {
              const visRes = uiChipGroup(ImGui, 'ea_vis_chips', VISIBILITY_CHIPS, String(curVis), {
                multi: false,
                tone: 'cyan',
                height: 22,
              });
              if (visRes.changed) {
                saveSetting('autoAttackVisibilityMode', Number(visRes.selected) || 0);
                losCache.clear();
              }
            },
            { labelRatio: 0.36 }
          );

          ImGui.textColored(PALETTE.textSecondary, 'Post-Success Lock');
          uiHelpMarker(ImGui, 'Minimum pause after a confirmed cast (250ms = 4.0 casts/sec max cadence).', {
            sameLine: true,
          });
          if (
            uiSliderInt(ImGui, '##postLock', aaLockMV, 250, 1000, {
              suffix: 'ms',
              defaultVal: 250,
              tone: 'gold',
              compact: true,
            })
          ) {
            saveSetting('postSuccessLockMs', Math.max(MIN_POST_SUCCESS_LOCK_MS, Number(aaLockMV.value) || 250));
          }

          if (uiToggle(ImGui, 'Use Exclusion List##ea_excl', aaExclMV, { tone: 'warn' })) {
            saveSetting('useAttackExclusions', !!aaExclMV.value);
          }

          if (
            uiButton(ImGui, 'Clear LoS & Stale Caches##ea_clr_cache', {
              variant: 'secondary',
              tone: 'gold',
              width: 210,
            })
          ) {
            losCache.clear();
            aaStaleBL.clear();
            aaStaleRepeat.clear();
            _invulnWatch.clear();
            aaStaleTid = 0;
          }
        }

        if (lastTargetName) {
          const shortName = rawDrawText(lastTargetName.split('/').pop() || lastTargetName);
          const hpPct = lastTargetMaxHP > 0 ? `${((lastTargetHP / lastTargetMaxHP) * 100).toFixed(0)}%` : '-';
          infoCard(
            ImGui,
            'Active Combat Target',
            [
              ['Target', `${getRarityName(lastTargetRarity)} ${shortName}`, 'gold'],
              ['Health', hpPct, 'err'],
            ],
            { tone: 'gold', id: 'ea_tgt_info' }
          );
        }
      }
    }
  );

  gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 4 });
  withCard(ImGui, 'ea_qa_host_card', { tone: 'info', title: `Custom Quick Actions (${quickActions.length})` }, () => {
    drawQuickActionsUI();
  });
}

function drawAutoDodgeAdvancedFilters() {
  const bossTeleMV = getCachedMV(ImGui, 'ea_ad_boss_t', currentSettings.autoDodgeBossTelegraphs !== false);
  const rareTeleMV = getCachedMV(ImGui, 'ea_ad_rare_t', currentSettings.autoDodgeRareTelegraphs !== false);
  const projMV = getCachedMV(ImGui, 'ea_ad_proj', currentSettings.autoDodgeProjectiles !== false);
  const groundMV = getCachedMV(ImGui, 'ea_ad_ground', currentSettings.autoDodgeGroundEffects !== false);
  const meleeMV = getCachedMV(ImGui, 'ea_ad_melee', currentSettings.autoDodgeMeleeSwings !== false);
  const hazMonMV = getCachedMV(ImGui, 'ea_ad_hazmon', currentSettings.autoDodgeHazardMonsters !== false);
  const hpGateMV = getCachedMV(ImGui, 'ea_ad_hpgate', currentSettings.autoDodgeHpGateEnabled === true);
  const hpGatePctMV = getCachedMV(
    ImGui,
    'ea_ad_hppct',
    Number(currentSettings.autoDodgeHpGatePct) || AUTO_DODGE_DEFAULTS.hpGatePercent
  );
  const blinkMV = getCachedMV(ImGui, 'ea_ad_blink', currentSettings.autoDodgeUseBlink === true);
  const perpMV = getCachedMV(ImGui, 'ea_ad_perp', currentSettings.autoDodgePerpendicular !== false);

  const catTblW = getEffectiveAvailWidth(ImGui, 480);
  const catColMaxW = Math.max(110, Math.floor((catTblW - 22) * 0.5));
  withTable(
    ImGui,
    'ea_ad_cat_tbl',
    2,
    (ImGui.TableFlags?.NoSavedSettings ?? 16) | (ImGui.TableFlags?.SizingStretchSame ?? 32768),
    catTblW,
    0,
    () => {
      ImGui.tableNextRow();
      ImGui.tableNextColumn();
      if (uiToggle(ImGui, 'Boss Telegraphs##ad_bt', bossTeleMV, { tone: 'err', maxWidth: catColMaxW })) {
        saveAutoDodgeSetting('autoDodgeBossTelegraphs', !!bossTeleMV.value);
      }
      ImGui.tableNextColumn();
      if (uiToggle(ImGui, 'Rare Telegraphs##ad_rt', rareTeleMV, { tone: 'amber', maxWidth: catColMaxW })) {
        saveAutoDodgeSetting('autoDodgeRareTelegraphs', !!rareTeleMV.value);
      }

      ImGui.tableNextRow();
      ImGui.tableNextColumn();
      if (uiToggle(ImGui, 'Projectiles##ad_pr', projMV, { tone: 'cyan', maxWidth: catColMaxW })) {
        saveAutoDodgeSetting('autoDodgeProjectiles', !!projMV.value);
      }
      ImGui.tableNextColumn();
      if (uiToggle(ImGui, 'Ground Effects##ad_gr', groundMV, { tone: 'warn', maxWidth: catColMaxW })) {
        saveAutoDodgeSetting('autoDodgeGroundEffects', !!groundMV.value);
      }

      ImGui.tableNextRow();
      ImGui.tableNextColumn();
      if (uiToggle(ImGui, 'Melee Swings##ad_ml', meleeMV, { tone: 'gold', maxWidth: catColMaxW })) {
        saveAutoDodgeSetting('autoDodgeMeleeSwings', !!meleeMV.value);
      }
      ImGui.tableNextColumn();
      if (uiToggle(ImGui, 'Hazard Monsters##ad_hm', hazMonMV, { tone: 'err', maxWidth: catColMaxW })) {
        saveAutoDodgeSetting('autoDodgeHazardMonsters', !!hazMonMV.value);
      }
    }
  );

  const dangerShadowMV = getCachedMV(ImGui, 'ad_danger_shadow', !!currentSettings.autoDodgeDangerShadowLog);
  if (uiToggle(ImGui, 'Log Unhandled Ground Hazards (Experimental)##ad_dsh', dangerShadowMV, { tone: 'muted' })) {
    saveAutoDodgeSetting('autoDodgeDangerShadowLog', !!dangerShadowMV.value);
  }
  uiHelpMarker(
    ImGui,
    'Log-only. Logs ground effects that extracted game data rates as damaging but Auto-Dodge does not react to. Never changes dodging.',
    { sameLine: true }
  );
  if (uiToggle(ImGui, 'HP Gate (only dodge below HP%)##ad_hpg', hpGateMV, { tone: 'warn' })) {
    saveAutoDodgeSetting('autoDodgeHpGateEnabled', !!hpGateMV.value);
  }
  uiHelpMarker(ImGui, 'Uses CI/Low-Life unreserved guarded HP%. Keeps dodging disabled while safely above threshold.', {
    sameLine: true,
  });
  if (currentSettings.autoDodgeHpGateEnabled) {
    if (
      uiSliderInt(ImGui, 'HP Gate Threshold##ad_hpt', hpGatePctMV, 15, 100, {
        suffix: '%',
        defaultVal: AUTO_DODGE_DEFAULTS.hpGatePercent,
        tone: 'err',
        compact: true,
      })
    ) {
      saveAutoDodgeSetting('autoDodgeHpGatePct', Number(hpGatePctMV.value) || AUTO_DODGE_DEFAULTS.hpGatePercent);
    }
  }

  if (uiToggle(ImGui, 'Prefer Blink (auto-fallback to Roll on CD)##ad_bl', blinkMV, { tone: 'info' })) {
    saveAutoDodgeSetting('autoDodgeUseBlink', !!blinkMV.value);
  }
  if (uiToggle(ImGui, 'Prefer Perpendicular Escape##ad_pp', perpMV, { tone: 'gold' })) {
    saveAutoDodgeSetting('autoDodgePerpendicular', !!perpMV.value);
  }

  if (uiButton(ImGui, 'Reset Zone Hazard Memory##ad_rst', { variant: 'secondary', tone: 'amber', width: 210 })) {
    resetCatchallPromotions();
  }
}

function drawAutoDodgeTab(isExpert, telemetry) {
  const adEnabledMV = getCachedMV(ImGui, 'ea_ad_enabled', !!currentSettings.autoDodgeEnabled);
  const adOverlayMV = getCachedMV(ImGui, 'ea_ad_overlay', !!currentSettings.dangerOverlayEnabled);
  const adRollDistMV = getCachedMV(
    ImGui,
    'ea_ad_rolldist',
    Number(currentSettings.autoDodgeRollDist) || AUTO_DODGE_DEFAULTS.estimatedRollDist
  );
  const adCooldownMV = getCachedMV(
    ImGui,
    'ea_ad_cd',
    Number(currentSettings.autoDodgeCooldownMs) || AUTO_DODGE_DEFAULTS.minIntervalMs
  );
  const adLookaheadMV = getCachedMV(
    ImGui,
    'ea_ad_look',
    Number(currentSettings.autoDodgeLookaheadMs) || AUTO_DODGE_DEFAULTS.lookaheadMs
  );

  const cardTone = currentSettings.autoDodgeEnabled ? 'ok' : currentSettings.dangerOverlayEnabled ? 'info' : 'muted';

  withCard(ImGui, 'ea_ad_ctrl_card', { tone: cardTone, title: 'Auto-Dodge & World Danger Overlay' }, () => {
    if (uiToggle(ImGui, 'Enable Auto-Dodge##ea_ad_en', adEnabledMV, { tone: 'ok' })) {
      saveAutoDodgeSetting('autoDodgeEnabled', !!adEnabledMV.value);
    }
    uiHelpMarker(
      ImGui,
      'Automatically rolls or blinks out of slams, beams, cones, volatiles, Sekhema traps & Chaos hazards.',
      {
        sameLine: true,
      }
    );

    if (uiToggle(ImGui, 'Danger-Zone World Overlay##ea_ad_ov', adOverlayMV, { tone: 'cyan' })) {
      saveAutoDodgeSetting('dangerOverlayEnabled', !!adOverlayMV.value);
    }
    uiHelpMarker(
      ImGui,
      'Projects world-space danger rings, countdown arcs & SLAM/BEAM/DETONATE tags even if Auto-Dodge is off.',
      {
        sameLine: true,
      }
    );

    const curMode = String(currentSettings.autoDodgeMode || 'boss');
    settingsRow(
      ImGui,
      'Detection Mode',
      () => {
        const mRes = uiChipGroup(ImGui, 'ea_ad_mode_chips', DODGE_MODE_CHIPS, curMode, {
          multi: false,
          tone: 'gold',
          height: 22,
        });
        if (mRes.changed) saveAutoDodgeSetting('autoDodgeMode', mRes.selected);
      },
      { labelRatio: 0.34 }
    );

    if (
      uiSliderInt(ImGui, 'Roll Distance##ad_rdist', adRollDistMV, 18, 90, {
        suffix: 'u',
        defaultVal: AUTO_DODGE_DEFAULTS.estimatedRollDist,
        tone: 'cyan',
        compact: true,
      })
    ) {
      saveAutoDodgeSetting('autoDodgeRollDist', Number(adRollDistMV.value) || AUTO_DODGE_DEFAULTS.estimatedRollDist);
    }
    if (
      uiSliderInt(ImGui, 'Roll Cooldown##ad_cd', adCooldownMV, 250, 4000, {
        suffix: 'ms',
        defaultVal: AUTO_DODGE_DEFAULTS.minIntervalMs,
        tone: 'gold',
        compact: true,
      })
    ) {
      saveAutoDodgeSetting('autoDodgeCooldownMs', Number(adCooldownMV.value) || AUTO_DODGE_DEFAULTS.minIntervalMs);
    }
    if (
      uiSliderInt(ImGui, 'Telegraph Lookahead##ad_look', adLookaheadMV, 100, 1200, {
        suffix: 'ms',
        defaultVal: AUTO_DODGE_DEFAULTS.lookaheadMs,
        tone: 'amber',
        compact: true,
      })
    ) {
      saveAutoDodgeSetting('autoDodgeLookaheadMs', Number(adLookaheadMV.value) || AUTO_DODGE_DEFAULTS.lookaheadMs);
    }

    withAccordion(
      ImGui,
      'ea_ad_adv_acc',
      'Hazard Categories & Evasion Tuning',
      { tone: 'gold', defaultOpen: isExpert },
      () => {
        drawAutoDodgeAdvancedFilters();
      }
    );
  });

  gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 4 });
  const hazCount = telemetry.hazardCount || 0;
  const telTone = telemetry.panicActive || hazCount > 0 ? 'err' : telemetry.enabled ? 'ok' : 'info';

  withCard(ImGui, 'ea_ad_tel_card', { tone: telTone, title: 'Live Hazard Telemetry' }, () => {
    const statusStr = telemetry.enabled
      ? `ACTIVE (${String(telemetry.mode || 'boss').toUpperCase()})`
      : telemetry.overlayEnabled
        ? 'OVERLAY ONLY'
        : 'DISABLED';
    const egressStr = telemetry.panicActive
      ? 'PANIC ESCAPE'
      : telemetry.blindEgressActive
        ? 'BLIND EGRESS'
        : telemetry.walkEgress
          ? 'WALK EGRESS'
          : 'Clear';
    const lastTrig = telemetry.lastDodgeTrigger;
    const lastTrigStr =
      lastTrig && lastTrig.why ? `${lastTrig.why} [${lastTrig.kind || 'haz'} sev=${lastTrig.sev ?? 1}]` : 'None yet';
    infoCard(
      ImGui,
      'Auto-Dodge Engine',
      [
        ['Status', statusStr, telemetry.enabled ? 'ok' : telemetry.overlayEnabled ? 'info' : 'muted'],
        ['Active Hazards', String(hazCount), hazCount > 0 ? 'err' : 'ok'],
        ['Last Decision', rawDrawText(telemetry.lastDecision || 'Idle'), 'gold'],
        ['Last Roll Trigger', rawDrawText(lastTrigStr), lastTrig && lastTrig.why ? 'warn' : 'muted'],
        [
          'Egress / Bans',
          `${egressStr} (${telemetry.rollWallBans || 0} wall bans)`,
          telemetry.panicActive ? 'err' : 'info',
        ],
      ],
      { tone: telTone, id: 'ea_ad_info' }
    );

    const hazards = Array.isArray(telemetry.hazards) ? telemetry.hazards : [];
    if (hazards.length === 0) {
      ImGui.textColored(PALETTE.textMuted, 'No active hazards in range.');
    } else {
      const hFlags =
        (ImGui.TableFlags?.RowBg ?? 0) |
        (ImGui.TableFlags?.BordersInnerH ?? 0) |
        (ImGui.TableFlags?.NoSavedSettings ?? 16) |
        (ImGui.TableFlags?.SizingStretchProp ?? 24576);
      const hazTblW = getEffectiveAvailWidth(ImGui, 480);
      const hazNameMax = Math.max(16, Math.min(34, Math.floor((hazTblW - 208) / 6.8)));
      withTable(ImGui, 'ea_ad_haz_tbl', 4, hFlags, hazTblW, 0, () => {
        ImGui.tableSetupColumn('Tag', ImGui.TableColumnFlags?.WidthFixed ?? 16, 72);
        ImGui.tableSetupColumn('Hazard', ImGui.TableColumnFlags?.WidthStretch ?? 8, 1.5);
        ImGui.tableSetupColumn('Radius', ImGui.TableColumnFlags?.WidthFixed ?? 16, 52);
        ImGui.tableSetupColumn('ETA', ImGui.TableColumnFlags?.WidthFixed ?? 16, 52);
        ImGui.tableHeadersRow();

        const maxRows = Math.min(hazards.length, 10);
        for (let i = 0; i < maxRows; i++) {
          const h = hazards[i];
          ImGui.tableNextRow();
          ImGui.tableNextColumn();
          const tagTone = h.sev === 2 || h.kind === 'boss_telegraph' ? 'err' : 'warn';
          statusBadge(ImGui, rawDrawText(h.tag || 'HAZARD'), tagTone);
          ImGui.tableNextColumn();
          const fullName = String(h.name || h.kind || 'Unknown');
          const shownName = fullName.length > hazNameMax ? `${fullName.slice(0, hazNameMax - 2)}..` : fullName;
          ImGui.textColored(PALETTE.textPrimary, escImGui(shownName));
          if (fullName.length > hazNameMax && typeof ImGui.isItemHovered === 'function' && ImGui.isItemHovered()) {
            uiTooltip(ImGui, fullName);
          }
          ImGui.tableNextColumn();
          ImGui.textColored(PALETTE.cyan, `${h.radiusU || 0}u`);
          ImGui.tableNextColumn();
          const etaLabel = h.etaMs > 0 ? `${(h.etaMs / 1000).toFixed(1)}s` : 'NOW';
          ImGui.textColored(h.etaMs <= 350 ? PALETTE.crimson : PALETTE.amber, etaLabel);
        }
      });
    }
  });
}

function getThrottledNearbyEntities(player, maxDistVal, entityQuery) {
  const rawApi = getApi();
  if (POE2Cache.inLoadingTransition || (rawApi && !isInGameMemorySafe(rawApi))) {
    _nearbyCacheRows = [];
    return _nearbyCacheRows;
  }
  const now = Date.now();
  const filterKey = `${maxDistVal}|${currentSettings.filterMonsters ? 1 : 0}${currentSettings.filterChests ? 1 : 0}${currentSettings.filterNPCs ? 1 : 0}${currentSettings.filterWorldItems ? 1 : 0}|${entityQuery}`;
  if (_nearbyCacheKey === filterKey && now - _nearbyCacheAt < 150) {
    return _nearbyCacheRows;
  }
  _nearbyCacheAt = now;
  _nearbyCacheKey = filterKey;

  const allEntities =
    POE2Cache.getEntities({ lightweight: true, maxDistance: maxDistVal, includeTileEntities: true }) || [];
  const nearbyEntities = [];
  const anyFilter =
    currentSettings.filterMonsters ||
    currentSettings.filterChests ||
    currentSettings.filterNPCs ||
    currentSettings.filterWorldItems;

  for (let i = 0; i < allEntities.length; i++) {
    const entity = allEntities[i];
    if (!entity || !hasValidGrid(entity) || entity.isLocalPlayer) continue;
    const dist = Math.hypot(entity.gridX - player.gridX, entity.gridY - player.gridY);
    if (dist > maxDistVal) continue;
    if (anyFilter) {
      const isWorldItem = Boolean(
        entity.hasWorldItem || entity.entityType === 'Item' || (entity.name && entity.name.includes('WorldItem'))
      );
      const show =
        (currentSettings.filterMonsters && entity.entityType === 'Monster') ||
        (currentSettings.filterChests && entity.entityType === 'Chest') ||
        (currentSettings.filterNPCs && entity.entityType === 'NPC') ||
        (currentSettings.filterWorldItems && isWorldItem);
      if (!show) continue;
    }
    if (entityQuery) {
      const nm = `${entity.name || ''} ${entity.renderName || ''} ${entity.entityType || ''}`.toLowerCase();
      if (!nm.includes(entityQuery)) continue;
    }
    nearbyEntities.push({ entity, distance: dist });
  }
  nearbyEntities.sort((a, b) => a.distance - b.distance);
  _nearbyCacheRows = nearbyEntities;
  return _nearbyCacheRows;
}

function drawNearbyEntitiesTab(player, isPreviewOff = false) {
  if (isPreviewOff) {
    withCard(ImGui, 'ea_ent_card', { tone: 'cyan', title: 'Nearby Entities (Paused)' }, () => {
      ImGui.textWrapped('Enable Entity Actions to scan and interact with live nearby entities.');
    });
    return;
  }
  const entSearchMV = getPersistentMV(ImGui, 'ea_ent_search', '');
  const maxDistMV = getCachedMV(ImGui, 'ea_maxd', Number(currentSettings.maxDistance) || 500);
  const maxEntMV = getCachedMV(ImGui, 'ea_maxe', Number(currentSettings.maxEntities) || 10);

  const maxDistVal = Number(currentSettings.maxDistance) || 500;
  const maxEntVal = Number(currentSettings.maxEntities) || 10;
  const entityQuery = String(entSearchMV.value || '')
    .trim()
    .toLowerCase();
  const nearbyEntities = getThrottledNearbyEntities(player, maxDistVal, entityQuery);
  const displayCount = Math.min(nearbyEntities.length, maxEntVal);

  withCard(ImGui, 'ea_ent_card', { tone: 'cyan', title: `Nearby Entities (${nearbyEntities.length} found)` }, () => {
    uiSearchBox(ImGui, '##ea_ent_search', entSearchMV, 'Filter nearby entities by name or type...');

    const filterState = {
      filterMonsters: !!currentSettings.filterMonsters,
      filterChests: !!currentSettings.filterChests,
      filterNPCs: !!currentSettings.filterNPCs,
      filterWorldItems: !!currentSettings.filterWorldItems,
    };
    const fRes = uiChipGroup(ImGui, 'ea_ent_filters', NEARBY_FILTER_CHIPS, filterState, { multi: true, height: 22 });
    if (fRes.changed && fRes.toggledId) {
      saveSetting(fRes.toggledId, !!filterState[fRes.toggledId]);
      _nearbyCacheAt = 0;
    }

    if (
      uiSliderInt(ImGui, 'Max Distance##ea_maxd', maxDistMV, 100, 2000, {
        suffix: 'u',
        defaultVal: 500,
        tone: 'cyan',
        compact: true,
      })
    ) {
      saveSetting('maxDistance', Number(maxDistMV.value) || 500);
      _nearbyCacheAt = 0;
    }
    if (uiSliderInt(ImGui, 'Max Entities##ea_maxe', maxEntMV, 5, 50, { defaultVal: 10, tone: 'gold', compact: true })) {
      saveSetting('maxEntities', Number(maxEntMV.value) || 10);
    }

    const activeSkills = getActiveSkills();
    const fallbackSkill = activeSkills.find(
      (s) => s && s.packetBytes && (s.packetBytes[0] === 0x86 || s.packetBytes[0] === 0x85)
    );
    const api = getApi();

    withChild(ImGui, 'EntityList', 0, 310, ImGui.ChildFlags?.Border ?? 1, 0, () => {
      for (let i = 0; i < displayCount; i++) {
        const { entity, distance } = nearbyEntities[i];
        ImGui.pushID(`ent_${entity.id ?? i}_${i}`);
        try {
          const shortName = (entity.name || 'Unknown').split('/').pop();
          ImGui.textWrapped(escImGui(`[${distance.toFixed(0)}u] ${shortName} (${entity.entityType || 'Unknown'})`));
          if (isValidServerEntityId(entity.id)) {
            if (uiButton(ImGui, `Interact / Move To##im_${i}`, { variant: 'secondary', tone: 'cyan', compact: true })) {
              sendMoveTo(entity.id, entity.gridX, entity.gridY);
            }
            if (fallbackSkill && api) {
              ImGui.sameLine(0, 6);
              if (uiButton(ImGui, `Cast Skill##cs_${i}`, { variant: 'secondary', tone: 'gold', compact: true })) {
                const wsIdx = fallbackSkill.weaponSet ? (fallbackSkill.weaponSet - 1) & 1 : 0;
                sendPacketSafe(
                  api,
                  buildTargetPacket(fallbackSkill.packetBytes, entity.id, entity.gridX, entity.gridY, wsIdx)
                );
              }
            }
          }
          gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 2 });
        } finally {
          ImGui.popID();
        }
      }
    });
  });
}

function onEnable() {
  _pluginDisabled = false;
  ensureInitialized();
}

function onDisable() {
  _pluginDisabled = true;
  if (autoAttackHadTargetLastTick || autoAttackToggleActive || wasAttackKeyDown || POE2Cache.channelHoldActive) {
    try {
      stopActionAndResetChannel();
    } catch (_) {}
  }
  const ownedDodge = typeof POE2Cache.isAutoDodgeHost === 'function' ? POE2Cache.isAutoDodgeHost(PLUGIN_NAME) : true;
  POE2Cache.releaseAutoDodgeHost?.(PLUGIN_NAME);
  if (ownedDodge) {
    try {
      resetCatchallPromotions();
    } catch (_) {}
    try {
      POE2Cache.releaseMovementLock?.('auto_dodge');
      POE2Cache.releaseMovementLock?.('walk_egress');
    } catch (_) {}
  }
  resetRuntimeState('plugin-disabled');
  _lastTickFrame = -1;
}

function onTick() {
  runCombatTick();
}

function onDraw() {
  if (_pluginDisabled) return;
  ensureInitialized();
  const curFrame = POE2Cache.frameNumber || 0;
  if (curFrame === 0 || _lastTickFrame !== curFrame) {
    runCombatTick();
  }
  const drawApi = POE2Cache.getRawPOE2?.() || null;
  const drawArea = POE2Cache.getAreaInfo?.() || null;
  if (
    currentSettings.dangerOverlayEnabled &&
    !POE2Cache.inLoadingTransition &&
    (!drawApi || isInGameMemorySafe(drawApi)) &&
    (!drawArea || drawArea.isLoaded !== false)
  ) {
    const player = POE2Cache.getLocalPlayer();
    if (player) {
      drawDangerZones(Number.isFinite(player.worldZ) ? player.worldZ : 0);
    }
  }
  drawOrbWalkerOverlay(ImGui, currentSettings);
}

function countEnabledQuickActions() {
  let n = 0;
  for (let i = 0; i < quickActions.length; i++) {
    if (quickActions[i] && quickActions[i].enabled) n++;
  }
  return n;
}

function onDrawUI() {
  if (typeof Plugins !== 'undefined' && typeof Plugins.isUiVisible === 'function' && !Plugins.isUiVisible()) return;
  const embedded = isEmbeddedWindowMode();
  const isPreviewOff = embedded && hasSuiteModule(PLUGIN_NAME) && !isSuiteModuleEnabled(PLUGIN_NAME);
  if (!isPreviewOff) {
    ensureInitialized();
  }
  loadPlayerSettings(!isPreviewOff);

  const winSize = { x: 600, y: 740 };
  const clampedPos = clampWindowToViewport(ImGui, { x: 760, y: 16 }, winSize, 8);
  setStandaloneWindowHints(ImGui, { size: winSize, pos: clampedPos, cond: ImGui.Cond?.FirstUseEver ?? 4 });

  withTheme(ImGui, () => {
    withWindow(ImGui, 'Entity Actions & Combat', null, ImGui.WindowFlags.None, () => {
      const telemetry = getAutoDodgeTelemetry();
      const orbTel = getOrbWalkerTelemetry();
      const headerTone = currentSettings.orbWalkerEnabled
        ? 'ok'
        : currentSettings.autoAttackEnabled
          ? 'ok'
          : currentSettings.autoDodgeEnabled
            ? 'info'
            : 'gold';
      const headerBadge = currentSettings.orbWalkerEnabled
        ? orbTel.active
          ? 'ORB ACTIVE'
          : 'ORB ARMED'
        : currentSettings.autoAttackEnabled
          ? 'ARMED'
          : currentSettings.autoDodgeEnabled
            ? 'DODGE ON'
            : 'STANDBY';
      const dodgeSub = currentSettings.autoDodgeEnabled
        ? `Dodge ${String(currentSettings.autoDodgeMode || 'boss').toUpperCase()}`
        : currentSettings.dangerOverlayEnabled
          ? 'Overlay HUD'
          : 'Dodge Off';

      if (!embedded) {
        gradientHeaderBar(ImGui, 'Entity Actions & Combat', {
          tone: headerTone,
          badge: headerBadge,
          badgeTone: headerTone === 'gold' ? 'muted' : headerTone,
          subtitle: `Cadence ${currentSettings.postSuccessLockMs}ms  |  ${dodgeSub}`,
        });

        const isDocked =
          typeof Plugins !== 'undefined' && typeof Plugins.isDocked === 'function' && Plugins.isDocked(PLUGIN_NAME);
        if (dockButton(ImGui, isDocked ? 'Undock' : 'Dock Panel', isDocked, 108, 24)) {
          if (typeof Plugins !== 'undefined') {
            if (isDocked && typeof Plugins.undock === 'function') Plugins.undock(PLUGIN_NAME);
            else if (!isDocked && typeof Plugins.dock === 'function') Plugins.dock(PLUGIN_NAME);
          }
        }
        ImGui.sameLine(0, 10);
        uiExpertToggle(ImGui, 'ea_expert_toggle', { height: 24 });
      }
      const isExpert = isExpertMode();

      const player = POE2Cache.getLocalPlayer();
      const playerReady = hasValidGrid(player);
      if (embedded) {
        statusBadge(ImGui, headerBadge, headerTone === 'gold' ? 'muted' : headerTone);
        if (!playerReady) {
          ImGui.sameLine(0, 8);
          statusBadge(ImGui, 'STANDBY (ENTER WORLD)', 'warn');
        }
      } else if (!playerReady) {
        ImGui.sameLine(0, 10);
        statusBadge(ImGui, 'STANDBY (ENTER WORLD)', 'warn');
      }

      const tabMV = getPersistentMV(ImGui, 'ea_tab', 0);
      const activeTab = segmentedTabs(
        ImGui,
        'EntityActionsTabs',
        [
          { label: 'Combat' },
          { label: 'Orb Walker', badge: currentSettings.orbWalkerEnabled ? 'ON' : undefined },
          { label: 'Auto-Dodge', badge: telemetry.hazardCount > 0 ? telemetry.hazardCount : undefined },
          { label: 'Rotation' },
          { label: 'Entities' },
        ],
        tabMV,
        { tone: 'gold' }
      );
      gradientDivider(ImGui, { tone: 'gold', thickness: 1.5, spacingY: 5 });

      if (activeTab !== 1) {
        const cps = 1000 / Math.max(250, Number(currentSettings.postSuccessLockMs) || 250);
        const visMode = Number(currentSettings.autoAttackVisibilityMode) || 0;
        const visLabel =
          visMode === AUTO_ATTACK_VISIBILITY_MODE.OFF
            ? 'OFF'
            : visMode === AUTO_ATTACK_VISIBILITY_MODE.LINE_OF_FIRE
              ? 'LoF'
              : 'LoS';
        const enabledQa = countEnabledQuickActions();
        const thirdKpi = currentSettings.orbWalkerEnabled
          ? {
              label: 'Orb Walker',
              value: orbTel.active
                ? `${orbTel.moveTransport === 'click_to_move' ? 'CLICK' : 'WASD'} | ${orbTel.phase.replace('ORBWALK_', '').replace('DEADZONE_', 'DZ ')}`
                : `ARMED (${orbTel.moveTransport === 'click_to_move' ? 'CLICK' : 'WASD'})`,
              tone: orbTel.active ? (orbTel.insideDeadzone ? 'amber' : 'emerald') : 'cyan',
            }
          : { label: 'Visibility', value: visLabel, tone: visMode === 0 ? 'muted' : 'cyan' };
        uiKpiStrip(ImGui, 'ea_kpi_strip', [
          { label: 'Cadence', value: `${cps.toFixed(1)}/s`, tone: 'gold', ratio: Math.min(1, cps / 4.0) },
          {
            label: 'Auto-Dodge',
            value: currentSettings.autoDodgeEnabled
              ? `${telemetry.hazardCount || 0} haz`
              : currentSettings.dangerOverlayEnabled
                ? 'HUD'
                : 'OFF',
            tone: (telemetry.hazardCount || 0) > 0 ? 'crimson' : currentSettings.autoDodgeEnabled ? 'emerald' : 'cyan',
          },
          thirdKpi,
          { label: 'Quick Acts', value: `${enabledQa}/${quickActions.length}`, tone: 'emerald' },
        ]);

        const pickedPreset = uiPresetStrip(ImGui, 'ea_combat_presets', COMBAT_DODGE_PRESETS, _activePresetId, {
          label: 'Combat & Dodge Presets:',
          height: 22,
        });
        if (pickedPreset) applyCombatDodgePreset(pickedPreset);
      }

      if (activeTab === 0) {
        drawCombatTab(isExpert);
      } else if (activeTab === 1) {
        drawOrbWalkerTab(ImGui, currentSettings, saveSetting, isExpert, saveSettingsBatch);
      } else if (activeTab === 2) {
        drawAutoDodgeTab(isExpert, telemetry);
      } else if (activeTab === 3) {
        drawRotationTab();
      } else if (!playerReady) {
        ImGui.textColored(PALETTE.amber, 'Waiting for player in world to inspect nearby entities...');
      } else {
        drawNearbyEntitiesTab(player, isPreviewOff);
      }
    });
  });
}

export const entityActionsPlugin = {
  onEnable,
  onDisable,
  onTick,
  onDraw,
  onDrawUI,
};

export default entityActionsPlugin;
