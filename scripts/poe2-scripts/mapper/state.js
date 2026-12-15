import { POE2Cache, poe2 } from '../poe2_cache.js';
import { Settings } from '../Settings.js';
import { isInGameMemorySafe } from '../core/offsets.js';
import { onSessionReset } from '../core/unified_menu_host.js';
import { createSafeStore, bigIntSafeReplacer } from '../core/safe_store.js';
import { isNonMapArea } from '../generated/world_areas_db.js';
import { goalArbiter, GOAL_BANDS } from '../core/goal_arbiter.js';
import { MB } from '../movement_broker.js';
import { MI, miOwner } from '../movement_intents.js';
import { AUTO_DODGE_DEFAULTS, resetCatchallPromotions } from '../auto_dodge_core.js';
import { navReset, navSerialize, navRestore } from '../navigator.js';
import { trailReset, trailSerialize, trailRestore } from '../visited_trail.js';
import { serializeOpenBlacklist, restoreOpenBlacklist } from '../opener.js';

export const PLUGIN_NAME = 'mapper';
export const MAP_STATE_FILE = '../../data/map_state.json';
export const GRID_TO_WORLD = 250.0 / 23.0;

export const STATE = Object.freeze({
  IDLE: 'IDLE',
  HIDEOUT_CHECK_PORTALS: 'HIDEOUT_CHECK_PORTALS',
  HIDEOUT_OPEN_MAP_DEVICE: 'HIDEOUT_OPEN_MAP_DEVICE',
  HIDEOUT_WAIT_ATLAS: 'HIDEOUT_WAIT_ATLAS',
  HIDEOUT_SELECT_MAP: 'HIDEOUT_SELECT_MAP',
  HIDEOUT_WAIT_TPM: 'HIDEOUT_WAIT_TPM',
  HIDEOUT_PLACE_WAYSTONE: 'HIDEOUT_PLACE_WAYSTONE',
  HIDEOUT_PLACE_PRECURSORS: 'HIDEOUT_PLACE_PRECURSORS',
  HIDEOUT_ACTIVATE_MAP: 'HIDEOUT_ACTIVATE_MAP',
  HIDEOUT_WAIT_PORTAL: 'HIDEOUT_WAIT_PORTAL',
  HIDEOUT_ENTER_PORTAL: 'HIDEOUT_ENTER_PORTAL',
  HIDEOUT_SUSPENDED: 'HIDEOUT_SUSPENDED',
  FINDING_TEMPLE: 'FINDING_TEMPLE',
  WALKING_TO_TEMPLE: 'WALKING_TO_TEMPLE',
  CLEARING_TEMPLE: 'CLEARING_TEMPLE',
  FINDING_BOSS: 'FINDING_BOSS',
  WALKING_TO_UTILITY: 'WALKING_TO_UTILITY',
  WALKING_TO_BOSS_CHECKPOINT: 'WALKING_TO_BOSS_CHECKPOINT',
  WALKING_TO_BOSS_MELEE: 'WALKING_TO_BOSS_MELEE',
  WALKING_TO_WAYPOINT: 'WALKING_TO_WAYPOINT',
  WALKING_TO_TRANSITION: 'WALKING_TO_TRANSITION',
  FIGHTING_BOSS: 'FIGHTING_BOSS',
  MAP_COMPLETE: 'MAP_COMPLETE',
});

export const HIDEOUT_SUSPEND_REASON = Object.freeze({
  NO_UNCOMPLETED_MAPS: 'NO_UNCOMPLETED_MAPS',
  OPEN_TRAVERSE_PANEL_FAILED: 'OPEN_TRAVERSE_PANEL_FAILED',
  NO_WAYSTONE_MATCH: 'NO_WAYSTONE_MATCH',
  CTRLCLICK_FAILED: 'CTRLCLICK_FAILED',
  TPM_SLOT_NOT_DETECTED: 'TPM_SLOT_NOT_DETECTED',
  TRAVERSE_VALIDATE_FAILED: 'TRAVERSE_VALIDATE_FAILED',
  TRAVERSE_PACKET_FAILED: 'TRAVERSE_PACKET_FAILED',
  PORTAL_NOT_SPAWNED: 'PORTAL_NOT_SPAWNED',
  WAYSTONE_BREAKER: 'WAYSTONE_BREAKER',
});

export const DEFAULT_SETTINGS = Object.freeze({
  enabled: false,
  hotkey: 'F7',
  hotkeyCtrl: false,
  hotkeyShift: false,
  hotkeyAlt: false,
  moveIntervalMs: 140,
  repathIntervalMs: 3000,
  waypointThreshold: 8,
  arrivalThreshold: 20,
  stuckTimeoutMs: 3000,
  stuckMoveDistance: 50,
  maxMoveDistance: 400,
  templeClearRadius: 60,
  templeClearTimeMs: 3000,
  bossSearchRadius: 60,
  bossFightRadius: 80,
  fightEntityScanIntervalMs: 360,
  fightUseWideOrbit: false,
  fightActivateDormantBoss: true,
  kiteBoss: false,
  bossKiteRange: 75,
  fightArenaShell: 'on',
  objBroker: true,
  autoDodgeEnabled: true,
  clickToMove: false,
  deliriumMirrorEnabled: true,
  bossDodgeRollEnabled: false,
  bossDodgeRollIntervalMs: 800,
  bossDodgeRollDistance: 46,
  bossDodgeBehindMinDeg: 6,
  bossDodgeBehindMaxDeg: 20,
  walkToOpenablesEnabled: true,
  walkToLootEnabled: true,
  walkToNormalChestsEnabled: false,
  openableWalkRadius: 160,
  lootWalkRadius: 180,
  utilityNoPathBlacklistThreshold: 4,
  utilityBlacklistMergeRadius: 38,
  hideoutFlowEnabled: true,
  releaseOnDeath: true,
  waystoneMinTier: 1,
  waystoneMaxTier: 16,
  waystoneRarityNormal: true,
  waystoneRarityMagic: true,
  waystoneRarityRare: true,
  waystoneRarityUnique: true,
  waystoneCorruptedOnly: false,
  waystoneNonCorruptedOnly: false,
  waystoneIdentifiedOnly: true,
  waystoneMinRevives: 2,
  waystoneRiskAuditEnabled: true,
  avoidPowerfulMapBoss: false,
  runDeliriumMaps: true,
  clearIncursion: true,
  clearRares: true,
  clearBreach: true,
  clearAbyss: true,
  clearRitual: true,
  clearAzmeriSpirits: true,
  clearVerisiumRemnants: true,
  doAbyssalDepths: false,
  objectiveGoalMode: true,
  bossReachV2: true,
  stopWhenInventoryFull: true,
  inventoryFullStopFreeCells: 2,
  drawLines: true,
  drawContentMarkers: true,
  drawDangerZones: false,
  showDebugTools: false,
  enablePrecursors: false,
  activatePrecursorBeacon: true,
  autoRollTablets: false,
  tabletRollTargetRarity: 2,
  tabletRollUseExalt: false,
  autoReforgeTablets3to1: false,
  autoRestockWaystones: true,
  waystoneRestockMinCount: 2,
  waystoneRestockTargetCount: 6,
  precursorRarityNormal: true,
  precursorRarityMagic: true,
  precursorRarityRare: true,
  precursorRarityUnique: true,
  hideoutPortalEnterMaxAttempts: 4,
  hideoutPortalEnterDelayMs: 1200,
  mapCompleteRetreatDistance: 36,
  mapCompleteRetreatDurationMs: 10000,
  mapCompleteLootDelayMs: 0,
  mapCompleteUtilityDelayMs: 10000,
  mapCompleteAutoReturnToHideout: true,
  mapCompleteUseOpenTownPortalPacket: true,
  mapCompletePortalSearchRadius: 140,
  allowIncompleteMapLeave: false,
  allowMapAbandon: false,
  mapMaxDurationMs: 720000,
  ritualEnabled: true,
  azmeriWispEnabled: true,
  openChestsEnabled: true,
  openablesWalkRadius: 160,
  abyssalDepthsEnabled: false,
  lightlessVoidEnabled: true,
  minWaystoneTier: 1,
  maxWaystoneTier: 16,
  minWaystoneRevives: 2,
  hideoutAutoEnabled: true,
  hideoutHealingWell: true,
  hideoutSalvageBench: false,
  autoTravelToHideout: true,
  autoActivateWaypoints: true,
  targetAreaId: '',
  hideoutStashDump: true,
  stashDumpFreeThreshold: 18,
  bossMeleeRange: 38,
  kiteDuringBossFight: false,
  drawOverlay: true,
  showPath: true,
  atlasPreferBoss: true,
  atlasPreferBreach: true,
  atlasPreferRitual: true,
  atlasPreferDelirium: true,
  atlasPreferIrradiated: true,
  utilityMaxSessionMs: 15000,
  utilityIgnoreMs: 15000,
  utilityArriveDist: 20,
  uiAdvancedMode: false,
});

export const MOV = Object.freeze({
  boss: miOwner('boss', GOAL_BANDS.BOSS_SUBAREA),
  depths: miOwner('depths', GOAL_BANDS.BOSS_SUBAREA),
  void: miOwner('void', GOAL_BANDS.BOSS_SUBAREA),
  rare: miOwner('rare', GOAL_BANDS.ENGAGED_MECH),
  breach: miOwner('breach', GOAL_BANDS.ENGAGED_MECH),
  abyss: miOwner('abyss', GOAL_BANDS.ENGAGED_MECH),
  verisium: miOwner('verisium', GOAL_BANDS.ENGAGED_MECH),
  ritual: miOwner('ritual', GOAL_BANDS.ENGAGED_MECH),
  azmeri: miOwner('azmeri', GOAL_BANDS.ENGAGED_MECH),
  incursion: miOwner('incursion', GOAL_BANDS.ENGAGED_MECH),
  delirium: miOwner('delirium', GOAL_BANDS.ENGAGED_MECH),
  temple: miOwner('temple', GOAL_BANDS.ENGAGED_MECH),
  utility: miOwner('utility', GOAL_BANDS.MAINT_LOOT),
  hideout: miOwner('hideout', GOAL_BANDS.MAINT_LOOT),
  complete: miOwner('complete', GOAL_BANDS.MAINT_LOOT),
  stash: miOwner('stash', GOAL_BANDS.MAINT_LOOT),
  bossWalk: miOwner('boss-walk', GOAL_BANDS.PROGRESSION),
  nav: miOwner('nav', GOAL_BANDS.PROGRESSION),
});

export function getAreaDisplayName(areaInfo) {
  if (typeof POE2Cache?.getAreaDisplayName === 'function') {
    const cached = POE2Cache.getAreaDisplayName(areaInfo);
    if (cached) return cached;
  }
  if (!areaInfo || typeof areaInfo !== 'object') return '';
  return String(areaInfo.areaName || areaInfo.name || areaInfo.areaId || '');
}

export const S = {
  currentSettings: { ...DEFAULT_SETTINGS },
  get settings() {
    return this.currentSettings;
  },
  set settings(v) {
    this.currentSettings = v;
  },
  get pathIndex() {
    return this.currentWaypointIndex;
  },
  set pathIndex(v) {
    this.currentWaypointIndex = v;
  },
  get _subAreaStack() {
    return this.subAreaStack;
  },
  set _subAreaStack(v) {
    this.subAreaStack = v;
  },
  currentPlayerName: null,
  settingsLoaded: false,
  enabledFlag: false,
  navConfigured: false,

  currentState: STATE.IDLE,
  stateStartTime: 0,
  statusMessage: 'Idle',

  currentPath: [],
  currentWaypointIndex: 0,
  targetGridX: 0,
  targetGridY: 0,
  targetName: '',
  targetPathType: '',
  currentPathOwner: null,
  lastMoveTime: 0,
  lastRepathTime: 0,
  lastMovePacketTime: 0,
  lastStopPacketTime: 0,
  fogCache: null,

  lastAreaChangeCount: -1,
  lastAreaId: '',
  previousAreaId: '',
  _lastAreaHash: '',
  _lastTerrainW: 0,
  _lastTerrainH: 0,
  lastAreaName: '',
  _patrolAng: 0,
  _patrolLastRotateAt: 0,
  _bossDeadFrontierExhaustAt: 0,
  _mapperEgressMoving: false,
  mapStartWallAt: 0,
  mapBossKilledAt: 0,
  _mapTag: '',
  _auditStartPending: true,
  _auditOpen: false,
  _auditStartArea: '',
  _mapStateWroteAt: 0,
  _mapStateResumedArea: '',
  _hideoutMapStateCleared: false,
  _clearedMapStateForNewWaystone: false,

  subAreaStack: [],
  subAreaEnterPendingUntil: 0,
  subAreaRoundTripAt: 0,
  depthsDescendedInst: 0,
  depthsCompletedInst: 0,
  depthsInAt: 0,
  depthsTries: 0,
  depthsPendingUntil: 0,
  depthsClearSince: 0,
  depthsBanUntil: 0,
  depthsParentName: '',
  depthsExit: null,
  depthsExitScanAt: 0,
  depthsExitWarned: false,
  depthsMoveAt: 0,
  depthsMoveX: 0,
  depthsMoveY: 0,
  depthsLeaveTryAt: 0,
  depthsLeaveTries: 0,
  depthsScanAt: 0,
  depthsScan2At: 0,
  depthsLadder: null,
  depthsFinalReg: new Map(),
  depthsChestReg: new Map(),
  depthsCkSeen: new Map(),
  depthsCkVisited: new Set(),
  depthsDoodads: [],
  depthsDoodadVisited: new Set(),
  depthsGoal: null,
  depthsGoalBestD: 1e9,
  depthsGoalBestAt: 0,
  depthsGoalStandAt: 0,
  depthsChestInteractAt: 0,
  depthsBans: new Map(),
  depthsDoneAt: 0,
  depthsDonePendingAt: 0,
  depthsNoTargetLogAt: 0,
  depthsRtsAt: 0,
  depthsRtsTries: 0,
  depthsLeaveMode: false,
  depthsLeavePendingUntil: 0,
  depthsWalkAt: 0,
  depthsDoodadScanTries: 0,
  depthsSweepLootLogKey: '',
  depthsObjConfirmAt: 0,
  depthsHostAt: 0,
  depthsHostile: false,

  voidInAt: 0,
  voidSavedState: null,
  voidScanAt: 0,
  voidBossSeen: false,
  voidBossDead: false,
  voidHandedOff: false,
  voidMoveAt: 0,
  voidMoveX: NaN,
  voidMoveY: NaN,
  voidWalkAt: 0,
  voidNoTargetLogAt: 0,
  voidDoneAt: 0,
  voidSweepLootLogKey: '',
  voidRtsAt: 0,
  voidRtsTries: 0,
  voidLeaveMode: false,
  voidLeavePendingUntil: 0,
  voidExit: null,
  voidExitScanAt: 0,
  voidExitWarned: false,
  voidLeaveTryAt: 0,
  voidLeaveTries: 0,
  voidDoodads: [],
  voidDoodadVisited: new Set(),
  voidDoodadScanTries: 0,
  voidGoal: null,
  voidGoalBestD: 1e9,
  voidGoalBestAt: 0,
  voidBans: new Map(),
  voidCompletedInst: 0,
  voidDescendedInst: 0,
  voidBossId: 0,
  voidBossLastSeenAt: 0,
  voidScan2At: 0,
  voidPortal: null,
  voidClearSince: 0,
  voidTries: 0,
  voidBanUntil: 0,
  voidPendingUntil: 0,
  voidObjConfirmAt: 0,

  templeGridX: NaN,
  templeGridY: NaN,
  templeFound: false,
  templeClearStartTime: 0,
  templeNoHostilesSince: 0,
  templeCleared: false,
  _templeAccessInteracted: false,
  _templeAccessInteractAt: 0,
  _templeGrid: null,
  _templeLastPlan: null,
  _templeCards: null,

  bossGridX: 0,
  bossGridY: 0,
  bossTgtFound: false,
  bossEntityId: 0,
  bossFound: false,
  bossDead: false,
  bossScanLastSeenAt: 0,
  bossArenaScanAt: 0,
  bossArenaRetryAt: 0,
  checkpointReached: false,
  abandonedBossTargets: [],
  bossCandidateId: 0,
  bossTargetSource: '',
  bossOrbitDir: 1,
  bossFightRecentWaypoints: [],
  bossFightLastOrbitAt: 0,
  bossFightLastOrbitWp: null,
  bossFightEngagedAt: 0,
  bossDmgEngageId: 0,
  bossDmgEngageHp: NaN,
  bossDmgLastProgressAt: 0,
  bossDmgProven: false,
  _bossInvulnStartAt: 0,
  _bossOpeningScene: null,
  lastBossDodgeRollTime: 0,
  lastBossEmergencyRollTime: 0,
  bossDodgeLandingX: 0,
  bossDodgeLandingY: 0,
  bossDodgeLandingTime: 0,
  dodgeMoveSuppressUntil: 0,
  arenaShell: null,
  arenaShellNoGo: [],
  bossArenaSealed: false,
  arenaSealLatchedAt: 0,
  lastRespawnAt: 0,
  _bossArenaSealScanAt: 0,
  bossCkptX: NaN,
  bossCkptY: NaN,
  _bossArenaCentroid: null,
  _bossArenaArea: -1,
  _exLmKey: null,
  _exLmX: NaN,
  _exLmY: NaN,
  _exLmBestD: Infinity,
  _exLmProgAt: 0,
  _exLmCallAt: 0,
  _exLmDirX: NaN,
  _exLmDirY: NaN,
  _exLmSeen: new Set(),

  exp2CurId: 0,
  exp2Phase: 'idle',
  exp2OpenedAt: 0,
  exp2CatalogAlive: false,
  exp2StartAt: 0,
  exp2CurX: NaN,
  exp2CurY: NaN,
  exp2Done: new Map(),
  exp2Candidates: null,
  exp2SelectedIdx: -1,
  exp2SelSentAt: 0,
  exp2FightStartAt: 0,
  exp2LastExplosivePlan: null,
  exp2ExplosivePlanAt: 0,

  contentQueue: new Map(),
  revisitSkip: new Map(),
  _beaconIconSeen: new Set(),
  abyssId: 0,
  abyssStartAt: 0,
  abyssDwell: 0,
  abyssBlacklist: new Map(),
  abyssLootDwellAt: 0,
  abyssNodeX: NaN,
  abyssNodeY: NaN,
  abyssEssenceUnlockId: 0,
  abyssEssenceUnlockAt: 0,
  abyssEssenceInteractAt: 0,
  abyssSweepSites: [],
  abyssSweepLooted: new Set(),
  abyssSweepCnt: { d: 0, t: 0 },
  abyssSweepDone: false,
  abyssBestDist: Infinity,
  abyssBestAt: 0,
  abyssNoMobAt: 0,
  _sawNotDoneIds: new Set(),
  _verisiumDisabledLogged: false,
  _arbRecord: null,
  rotRareId: 0,
  rotRareStart: 0,
  rotRareHp: NaN,
  rotRareLastDmgAt: 0,
  rotRareBlacklist: new Map(),
  rotBreachBlacklist: new Map(),
  breachWalkId: 0,
  breachWalkBestD: Infinity,
  breachWalkBestAt: 0,
  breachActiveCenter: null,
  breachActiveStartAt: 0,
  breachNoHostilesAt: 0,
  deliriumBlacklist: new Set(),
  deliriumTargetKey: '',
  deliriumTargetStart: 0,
  deliriumBestD: Infinity,
  deliriumLastSeenAt: 0,
  deliriumTargetX: NaN,
  deliriumTargetY: NaN,
  incursionRecentlyDone: new Set(),
  incBeaconId: 0,
  incBeaconStartAt: 0,
  incBeaconDwell: 0,
  incBeaconInteractAt: 0,
  incBeaconBlacklist: new Map(),
  energisedBeacons: [],
  beaconChestDwellDone: new Set(),
  stoneBlacklist: new Map(),
  _breachRegSeen: new Map(),

  ritualAltarId: 0,
  ritualAnchorX: NaN,
  ritualAnchorY: NaN,
  ritualActive: false,
  ritualDoneIds: new Set(),
  ritualBlacklist: new Map(),
  ritualShopDone: false,
  ritualRerollsAttempted: 0,
  ritualLastTribute: 0,
  ritualLastActions: [],
  ritualLastShopExecutedAt: 0,
  azmeriWispId: 0,
  azmeriWispX: NaN,
  azmeriWispY: NaN,
  azmeriWispLastSeenAt: 0,
  azmeriActiveKey: '',
  azmeriDoneIds: new Set(),
  azmeriDoneKeys: new Set(),
  azmeriBlacklist: new Map(),
  azmeriStartAt: 0,
  azmeriArrivedAt: 0,
  azmeriBestD: Infinity,
  azmeriBestAt: 0,

  ignoredUtilityTargets: new Map(),
  utilityActiveTarget: null,
  utilityNoPathCount: 0,
  utilityArrivalWaitStart: 0,
  utilityResumeState: STATE.IDLE,
  utilitySessionStartTime: 0,
  utilitySessionGiveUpUntil: 0,
  utilityLastServicedAt: 0,
  utilityLastInteractAt: 0,
  utilityStats: {
    openableCandidates: 0,
    lootCandidates: 0,
    totalCandidates: 0,
    blacklistedCount: 0,
  },

  hideoutMapDeviceId: 0,
  hideoutSelectedNodeIndex: -1,
  hideoutSuspendReason: '',
  hideoutLastActionTime: 0,
  hideoutMapDeviceInteractAt: 0,
  hideoutWaystonePlaced: false,
  hideoutPrecursorsPlaced: 0,
  _lastClickedTabletHandle: '',
  _confirmedPlacedTablets: new Set(),
  hideoutWaystoneMoveAttempts: 0,
  hideoutTraverseAttempts: 0,
  hideoutPortalEnterAttempts: 0,
  hideoutFailedNodeBlacklist: new Set(),
  hideoutFailedNodeCoords: new Set(),
  hideoutTabletRetryCounts: new Map(),
  hideoutSkipExistingPortalUntil: 0,
  _preexistingPortalsCaptured: false,
  _wsActivationAt: 0,
  _wsPreexistingPortalIds: new Set(),
  _stashDump: null,
  _stashOpenAt: 0,
  _lastWaystoneAudit: null,
  _lastBuildFingerprint: null,
  _selectedAtlasNode: null,
  _hideoutTargetPortal: null,
  _leavingToHideoutViaPortal: false,
  _doryaniIdDoneThisCycle: false,
  _doryaniInteractAt: 0,
  _doryaniLastClickAt: 0,
  _tabletCraftLastAt: 0,
  _wsRestockDoneThisCycle: false,
  uiAtlasCache: null,

  deathHealthZeroAt: 0,
  deathReturnTriggeredAt: 0,
  deathPendingHideoutReset: false,
  mapCompletePortalInteractLastAt: 0,
  mapCompletePortalInteractAttempts: 0,
  mapCompleteOpenPortalLastAt: 0,
  mapCompleteOpenPortalAttempts: 0,
  _mapCompleteStallCasts: 0,
  _refillTripToHideout: false,
  mapCompleteFlowStartTime: 0,
  mapCompleteFailedAt: 0,
  _mapCompleteWalkStartAt: 0,
  _mapCompleteWalkMinDist: Infinity,
  _mapCompleteWalkPortalId: 0,

  debugLog: [],
  lastLogMsg: '',
  lastLogTime: 0,
  autoDodgeCfg: { ...AUTO_DODGE_DEFAULTS, minIntervalMs: 1100 },
  _explicitAutoDodgeMode: '',
  _mapObjDone: {},
  _mapObjDoneAt: -99999,
};

let _lastSyncedEaDodgeRev = -1;

export function syncAutoDodgeFromSharedSettings(force = false) {
  const eaRev = typeof Settings.getRevision === 'function' ? Settings.getRevision('entity_actions') : 0;
  if (!force && eaRev === _lastSyncedEaDodgeRev) return false;
  _lastSyncedEaDodgeRev = eaRev;

  if (typeof Settings.peek !== 'function') return false;
  if (eaRev > 0) {
    const eaDodge = Settings.peek('entity_actions', 'autoDodgeEnabled', undefined);
    if (typeof eaDodge === 'boolean') S.currentSettings.autoDodgeEnabled = eaDodge;
    const eaOverlay = Settings.peek('entity_actions', 'dangerOverlayEnabled', undefined);
    if (typeof eaOverlay === 'boolean') S.currentSettings.drawDangerZones = eaOverlay;
  }

  const rollDist = Number(Settings.peek('entity_actions', 'autoDodgeRollDist', undefined));
  if (Number.isFinite(rollDist) && rollDist > 0) S.autoDodgeCfg.estimatedRollDist = rollDist;
  const cdMs = Number(Settings.peek('entity_actions', 'autoDodgeCooldownMs', undefined));
  if (Number.isFinite(cdMs) && cdMs > 0) S.autoDodgeCfg.minIntervalMs = cdMs;
  const laMs = Number(Settings.peek('entity_actions', 'autoDodgeLookaheadMs', undefined));
  if (Number.isFinite(laMs) && laMs > 0) S.autoDodgeCfg.lookaheadMs = laMs;

  const boolPairs = [
    ['autoDodgeBossTelegraphs', 'catBossTelegraphs'],
    ['autoDodgeRareTelegraphs', 'catRareEliteTelegraphs'],
    ['autoDodgeProjectiles', 'catProjectiles'],
    ['autoDodgeGroundEffects', 'catGroundEffects'],
    ['autoDodgeMeleeSwings', 'catMeleeSwings'],
    ['autoDodgeHazardMonsters', 'catHazardMonsters'],
    ['autoDodgeHpGateEnabled', 'hpGateEnabled'],
    ['autoDodgeUseBlink', 'useBlink'],
    ['autoDodgePerpendicular', 'perpendicularDodge'],
  ];
  for (let i = 0; i < boolPairs.length; i++) {
    const raw = Settings.peek('entity_actions', boolPairs[i][0], undefined);
    if (typeof raw === 'boolean') S.autoDodgeCfg[boolPairs[i][1]] = raw;
  }
  const hpPct = Number(Settings.peek('entity_actions', 'autoDodgeHpGatePct', undefined));
  if (Number.isFinite(hpPct) && hpPct > 0) S.autoDodgeCfg.hpGatePercent = hpPct;

  const mode = Settings.peek('entity_actions', 'autoDodgeMode', undefined);
  if (mode === 'boss' || mode === 'rare' || mode === 'all' || mode === 'off') {
    S._explicitAutoDodgeMode = mode === 'off' ? '' : mode;
  }
  return true;
}

function formatLogTime(ms) {
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function log(msg) {
  const now = Date.now();
  if (msg === S.lastLogMsg && now - S.lastLogTime < 1200) return;
  S.lastLogMsg = msg;
  S.lastLogTime = now;
  const ts = formatLogTime(now);
  const entry = `[${ts}] ${msg}`;
  S.debugLog.push(entry);
  if (S.debugLog.length > 60) S.debugLog.shift();
  try {
    console.log(`[Mapper]${S._mapTag ? ` [M:${S._mapTag}]` : ''} ${msg}`);
  } catch (_) {}
}

export function setState(nextState) {
  if (S.currentState !== nextState) {
    log(`State: ${S.currentState} -> ${nextState}`);
    S.currentState = nextState;
    S.stateStartTime = Date.now();
  }
}

const SETTING_ALIAS_PAIRS = Object.freeze([
  ['waystoneMinRevives', 'minWaystoneRevives'],
  ['waystoneMinTier', 'minWaystoneTier'],
  ['waystoneMaxTier', 'maxWaystoneTier'],
  ['clearRitual', 'ritualEnabled'],
  ['clearAzmeriSpirits', 'azmeriWispEnabled'],
  ['walkToOpenablesEnabled', 'openChestsEnabled'],
  ['openableWalkRadius', 'openablesWalkRadius'],
  ['doAbyssalDepths', 'abyssalDepthsEnabled'],
  ['hideoutFlowEnabled', 'hideoutAutoEnabled'],
  ['kiteBoss', 'kiteDuringBossFight'],
  ['drawLines', 'drawOverlay'],
]);

function syncLoadedSettingAliases(cfg, rawSaved) {
  if (!cfg || typeof cfg !== 'object') return cfg;
  for (const [primary, alias] of SETTING_ALIAS_PAIRS) {
    const hasPrimary = Boolean(rawSaved && Object.prototype.hasOwnProperty.call(rawSaved, primary));
    const hasAlias = Boolean(rawSaved && Object.prototype.hasOwnProperty.call(rawSaved, alias));
    if (hasAlias && !hasPrimary) {
      cfg[primary] = cfg[alias];
    } else if (hasPrimary && !hasAlias) {
      cfg[alias] = cfg[primary];
    } else if (!hasPrimary && !hasAlias) {
      cfg[alias] = cfg[primary];
    } else {
      cfg[alias] = cfg[primary];
    }
  }
  return cfg;
}

function resolveValidPlayerName(player) {
  if (!player) return null;
  const raw = POE2Cache.getRawPOE2 ? POE2Cache.getRawPOE2() : poe2;
  if (raw && !isInGameMemorySafe(raw)) return null;
  return Settings.getValidPlayerName(player);
}

export function loadPlayerSettings() {
  const player = POE2Cache.getLocalPlayer();
  const name = resolveValidPlayerName(player);
  if (!name) return false;
  if (S.currentPlayerName !== name) {
    const wasUnbound = S.currentPlayerName === null;
    const prevInMemoryEnabled = Boolean(S.currentSettings?.enabled);
    let rawSaved = null;
    try {
      rawSaved = Settings.getAllSettings?.()?.players?.[name]?.[PLUGIN_NAME] || null;
    } catch (_) {}
    S.currentPlayerName = name;
    const loaded = Settings.get(PLUGIN_NAME, DEFAULT_SETTINGS);
    syncLoadedSettingAliases(loaded, rawSaved);
    if (
      wasUnbound &&
      prevInMemoryEnabled &&
      (!rawSaved || !Object.prototype.hasOwnProperty.call(rawSaved, 'enabled'))
    ) {
      loaded.enabled = true;
    }
    S.currentSettings = loaded;
    S.enabledFlag = !!S.currentSettings.enabled;
    S.settingsLoaded = true;
    log(`Loaded settings for player: ${name}`);
    return true;
  }
  return false;
}

export function saveSetting(key, value) {
  const patch = { [key]: value };
  S.currentSettings[key] = value;
  for (const [primary, alias] of SETTING_ALIAS_PAIRS) {
    if (key === primary) {
      S.currentSettings[alias] = value;
      patch[alias] = value;
    } else if (key === alias) {
      S.currentSettings[primary] = value;
      patch[primary] = value;
    }
  }
  if (key === 'drawOverlay' || key === 'drawLines') {
    const boolVal = Boolean(value);
    S.currentSettings.showPath = boolVal;
    patch.showPath = boolVal;
  }
  const keys = Object.keys(patch);
  if (keys.length > 1 && typeof Settings.setMultiple === 'function') {
    Settings.setMultiple(PLUGIN_NAME, patch);
  } else {
    Settings.set(PLUGIN_NAME, key, value);
  }
  if (key === 'autoDodgeEnabled') {
    Settings.set('entity_actions', 'autoDodgeEnabled', Boolean(value));
    if (typeof Settings.getRevision === 'function') {
      _lastSyncedEaDodgeRev = Settings.getRevision('entity_actions');
    }
  } else if (key === 'drawDangerZones') {
    Settings.set('entity_actions', 'dangerOverlayEnabled', Boolean(value));
    if (typeof Settings.getRevision === 'function') {
      _lastSyncedEaDodgeRev = Settings.getRevision('entity_actions');
    }
  }
}

export const mapStateStore = createSafeStore({
  path: MAP_STATE_FILE,
  defaults: {},
  debounceMs: 4000,
  compact: true,
});

let _lastMapStatePayloadJson = '';

const _resetHooks = new Set();
export function registerResetHook(fn) {
  if (typeof fn === 'function') _resetHooks.add(fn);
}

function _msMapToArr(m) {
  const a = [];
  try {
    for (const [k, v] of m) a.push([k, v]);
  } catch (_) {}
  return a;
}

function _msArrToMap(a, target) {
  if (!Array.isArray(a)) return;
  for (const p of a) {
    if (Array.isArray(p) && p.length >= 2) target.set(p[0], p[1]);
  }
}

export function serializeMapState() {
  let openBl = [];
  try {
    openBl = serializeOpenBlacklist() || [];
  } catch (_) {}
  let navData = null;
  try {
    navData = navSerialize();
  } catch (_) {}
  return {
    trail: trailSerialize(),
    energisedBeacons: S.energisedBeacons.map((b) => ({ x: b.x, y: b.y })),
    beaconChestDwellDone: Array.from(S.beaconChestDwellDone),
    abyssSweepSites: S.abyssSweepSites.map((s) => ({ x: s.x, y: s.y, key: s.key, startAt: 0, arriveAt: 0 })),
    abyssSweepLooted: Array.from(S.abyssSweepLooted),
    abyssSweepCnt: { d: S.abyssSweepCnt.d || 0, t: S.abyssSweepCnt.t || 0 },
    abyssSweepDone: !!S.abyssSweepDone,
    stoneBlacklist: _msMapToArr(S.stoneBlacklist),
    ignoredUtilityTargets: _msMapToArr(S.ignoredUtilityTargets),
    deliriumBlacklist: Array.from(S.deliriumBlacklist),
    breachReg: _msMapToArr(S._breachRegSeen),
    abyssBlacklist: _msMapToArr(S.abyssBlacklist),
    rotBreachBlacklist: _msMapToArr(S.rotBreachBlacklist),
    bossDead: !!S.bossDead,
    mapBossKilledAt: Number(S.mapBossKilledAt || 0),
    bossGridX: Number(S.bossGridX || 0),
    bossGridY: Number(S.bossGridY || 0),
    bossTgtFound: !!S.bossTgtFound,
    templeCleared: !!S.templeCleared,
    templeFound: !!S.templeFound,
    templeGridX: Number.isFinite(S.templeGridX) ? S.templeGridX : 0,
    templeGridY: Number.isFinite(S.templeGridY) ? S.templeGridY : 0,
    ritualDoneIds: Array.from(S.ritualDoneIds),
    ritualBlacklist: _msMapToArr(S.ritualBlacklist),
    azmeriDoneIds: Array.from(S.azmeriDoneIds),
    azmeriDoneKeys: Array.from(S.azmeriDoneKeys),
    azmeriBlacklist: _msMapToArr(S.azmeriBlacklist),
    exp2Done: _msMapToArr(S.exp2Done),
    abandonedBossTargets: Array.isArray(S.abandonedBossTargets) ? S.abandonedBossTargets.slice() : [],
    incBeaconBlacklist: _msMapToArr(S.incBeaconBlacklist),
    depthsCompletedInst: Number(S.depthsCompletedInst || 0),
    voidCompletedInst: Number(S.voidCompletedInst || 0),
    incursionRecentlyDone: Array.from(S.incursionRecentlyDone),
    openBlacklist: openBl,
    nav: navData,
  };
}

function isLiveCombatMapArea(ai) {
  if (!ai || typeof ai !== 'object') return false;
  if (ai.isHideout === true || ai.isTown === true) return false;
  const areaId = String(ai.areaId || '').trim();
  if (!areaId) return false;
  return !isNonMapArea(ai);
}

export function writeMapStateNow(now = Date.now(), forceFlush = false) {
  if (S.subAreaStack.length > 0) return false;
  try {
    const ai = POE2Cache.getAreaInfo
      ? POE2Cache.getAreaInfo()
      : typeof poe2?.getAreaInfo === 'function'
        ? poe2.getAreaInfo()
        : null;
    if (!isLiveCombatMapArea(ai)) return false;
    const ti = POE2Cache.getTerrainInfo
      ? POE2Cache.getTerrainInfo()
      : typeof poe2?.getTerrainInfo === 'function'
        ? poe2.getTerrainInfo()
        : null;
    const areaId = (ai && ai.areaId) || S._auditStartArea || '';
    const tw = (ti && ti.width) || 0;
    const th = (ti && ti.height) || 0;
    if (!areaId || !tw || !th) return false;
    const payload = serializeMapState();
    const sigObj = { areaId, terrainW: tw, terrainH: th, ...payload };
    const payloadJson = JSON.stringify(sigObj, bigIntSafeReplacer);
    if (!forceFlush && payloadJson === _lastMapStatePayloadJson) {
      return true;
    }
    _lastMapStatePayloadJson = payloadJson;
    const env = { areaId, terrainW: tw, terrainH: th, savedAt: now, ...payload };
    mapStateStore.setData(env);
    if (forceFlush) {
      mapStateStore.flush(true);
    }
    S._mapStateWroteAt = now;
    S._hideoutMapStateCleared = false;
    return true;
  } catch (_) {
    return false;
  }
}

export function clearMapStateFile() {
  _lastMapStatePayloadJson = '';
  try {
    mapStateStore.setData({});
    mapStateStore.flush(true);
  } catch (_) {}
  S._mapStateWroteAt = 0;
  S._mapStateResumedArea = '';
}

export function applyMapState(env) {
  if (!env || typeof env !== 'object') return '';
  const nTrail = trailRestore(env.trail);
  if (Array.isArray(env.energisedBeacons)) {
    const seenBeacons = new Set(S.energisedBeacons.map((b) => `${Math.round(b.x)}:${Math.round(b.y)}`));
    for (const b of env.energisedBeacons) {
      if (b && Number.isFinite(b.x) && Number.isFinite(b.y)) {
        const bk = `${Math.round(b.x)}:${Math.round(b.y)}`;
        if (!seenBeacons.has(bk)) {
          seenBeacons.add(bk);
          S.energisedBeacons.push({ x: b.x, y: b.y });
        }
      }
    }
  }
  if (Array.isArray(env.beaconChestDwellDone)) {
    for (const k of env.beaconChestDwellDone) S.beaconChestDwellDone.add(k);
  }
  if (Array.isArray(env.abyssSweepSites)) {
    const liveKeys = new Set(S.abyssSweepSites.map((s) => s.key));
    for (const s of env.abyssSweepSites) {
      if (s && Number.isFinite(s.x) && Number.isFinite(s.y) && !liveKeys.has(s.key)) {
        S.abyssSweepSites.push({ x: s.x, y: s.y, key: s.key, startAt: 0, arriveAt: 0 });
      }
    }
  }
  if (Array.isArray(env.abyssSweepLooted)) {
    for (const k of env.abyssSweepLooted) S.abyssSweepLooted.add(k);
  }
  if (env.abyssSweepCnt && typeof env.abyssSweepCnt === 'object') {
    S.abyssSweepCnt = { d: env.abyssSweepCnt.d || 0, t: env.abyssSweepCnt.t || 0 };
  }
  if (typeof env.abyssSweepDone === 'boolean') S.abyssSweepDone = env.abyssSweepDone;
  _msArrToMap(env.stoneBlacklist, S.stoneBlacklist);
  _msArrToMap(env.ignoredUtilityTargets, S.ignoredUtilityTargets);
  if (Array.isArray(env.deliriumBlacklist)) {
    for (const k of env.deliriumBlacklist) S.deliriumBlacklist.add(k);
  }
  _msArrToMap(env.breachReg, S._breachRegSeen);
  _msArrToMap(env.abyssBlacklist, S.abyssBlacklist);
  _msArrToMap(env.rotBreachBlacklist, S.rotBreachBlacklist);
  if (typeof env.bossDead === 'boolean') S.bossDead = env.bossDead;
  if (Number.isFinite(env.mapBossKilledAt)) S.mapBossKilledAt = env.mapBossKilledAt;
  if (Number.isFinite(env.bossGridX)) S.bossGridX = env.bossGridX;
  if (Number.isFinite(env.bossGridY)) S.bossGridY = env.bossGridY;
  if (typeof env.bossTgtFound === 'boolean') S.bossTgtFound = env.bossTgtFound;
  if (typeof env.templeCleared === 'boolean') S.templeCleared = env.templeCleared;
  if (typeof env.templeFound === 'boolean') S.templeFound = env.templeFound;
  if (env.templeFound && Number.isFinite(env.templeGridX)) S.templeGridX = env.templeGridX;
  if (env.templeFound && Number.isFinite(env.templeGridY)) S.templeGridY = env.templeGridY;
  if (Array.isArray(env.ritualDoneIds)) {
    for (const id of env.ritualDoneIds) S.ritualDoneIds.add(id);
  }
  _msArrToMap(env.ritualBlacklist, S.ritualBlacklist);
  if (Array.isArray(env.azmeriDoneIds)) {
    for (const id of env.azmeriDoneIds) S.azmeriDoneIds.add(id);
  }
  if (Array.isArray(env.azmeriDoneKeys)) {
    for (const k of env.azmeriDoneKeys) S.azmeriDoneKeys.add(k);
  }
  _msArrToMap(env.azmeriBlacklist, S.azmeriBlacklist);
  _msArrToMap(env.exp2Done, S.exp2Done);
  if (Array.isArray(env.abandonedBossTargets)) {
    const existing = new Set(S.abandonedBossTargets);
    for (const t of env.abandonedBossTargets) {
      if (!existing.has(t)) {
        existing.add(t);
        S.abandonedBossTargets.push(t);
      }
    }
  }
  _msArrToMap(env.incBeaconBlacklist, S.incBeaconBlacklist);
  if (Number.isFinite(env.depthsCompletedInst) && env.depthsCompletedInst > 0) {
    S.depthsCompletedInst = env.depthsCompletedInst;
  }
  if (Number.isFinite(env.voidCompletedInst) && env.voidCompletedInst > 0) {
    S.voidCompletedInst = env.voidCompletedInst;
  }
  if (Array.isArray(env.incursionRecentlyDone)) {
    for (const id of env.incursionRecentlyDone) S.incursionRecentlyDone.add(id);
  }
  try {
    restoreOpenBlacklist(env.openBlacklist);
  } catch (_) {}
  try {
    navRestore(env.nav);
  } catch (_) {}
  return `trail=${nTrail}, beacons=${S.energisedBeacons.length}`;
}

const MAX_SUBAREA_STACK_DEPTH = 4;

function normalizeAreaInstanceKey(v) {
  if (v === null || v === undefined || v === '' || v === 0) return '';
  return String(v);
}

export function shouldKeepParentFogCache(ctx) {
  const fc = ctx?.fogCache;
  if (!fc) return false;
  const curAc = POE2Cache.getAreaChangeCount ? POE2Cache.getAreaChangeCount() : 0;
  if (fc._areaChangeCount !== undefined && fc._areaChangeCount === curAc) return true;
  const parentInst = normalizeAreaInstanceKey(ctx.parentAreaInstance);
  const parentId = String(ctx.parentAreaId || '');
  if (!parentInst || !parentId) return false;
  let ai;
  try {
    ai = POE2Cache.getAreaInfo ? POE2Cache.getAreaInfo() : null;
  } catch (_) {
    return false;
  }
  if (!ai || String(ai.areaId || '') !== parentId) return false;
  return normalizeAreaInstanceKey(ai.areaInstance ?? ai.areaHash ?? ai.hash) === parentInst;
}

export function pushSubAreaContext(subAreaId) {
  if (S.subAreaStack.length >= MAX_SUBAREA_STACK_DEPTH) {
    log(`[SubArea] Stack depth cap (${MAX_SUBAREA_STACK_DEPTH}) reached; dropping oldest context`);
    S.subAreaStack.shift();
  }
  let navSnapshot = null;
  try {
    navSnapshot = navSerialize();
  } catch (_) {}
  const snapshot = {
    subAreaId: String(subAreaId || ''),
    enteredAt: Date.now(),
    currentState: S.currentState,
    stateStartTime: S.stateStartTime,
    bossGridX: S.bossGridX,
    bossGridY: S.bossGridY,
    bossTgtFound: S.bossTgtFound,
    bossEntityId: S.bossEntityId,
    bossFound: S.bossFound,
    bossDead: S.bossDead,
    mapBossKilledAt: S.mapBossKilledAt,
    checkpointReached: S.checkpointReached,
    bossCandidateId: S.bossCandidateId,
    bossTargetSource: S.bossTargetSource,
    bossFightEngagedAt: S.bossFightEngagedAt,
    bossScanLastSeenAt: S.bossScanLastSeenAt,
    bossArenaScanAt: S.bossArenaScanAt,
    bossDmgEngageId: S.bossDmgEngageId,
    bossDmgEngageHp: S.bossDmgEngageHp,
    bossDmgLastProgressAt: S.bossDmgLastProgressAt,
    bossDmgProven: S.bossDmgProven,
    _bossInvulnStartAt: S._bossInvulnStartAt || 0,
    _bossOpeningScene: S._bossOpeningScene ? { ...S._bossOpeningScene } : null,
    _bossArenaCentroid: S._bossArenaCentroid ? { ...S._bossArenaCentroid } : S._bossArenaCentroid,
    _bossArenaArea: S._bossArenaArea,
    fogCache: S.fogCache,
    parentAreaId: S.lastAreaId && S.lastAreaId !== String(subAreaId || '') ? String(S.lastAreaId) : '',
    parentAreaInstance:
      S.lastAreaId && S.lastAreaId !== String(subAreaId || '') ? normalizeAreaInstanceKey(S._lastAreaHash) : '',
    arenaShell: S.arenaShell ? { ...S.arenaShell } : null,
    arenaShellNoGo: S.arenaShellNoGo.slice(),
    bossArenaSealed: Boolean(S.bossArenaSealed),
    arenaSealLatchedAt: S.arenaSealLatchedAt || 0,
    lastRespawnAt: S.lastRespawnAt || 0,
    abandonedBossTargets: S.abandonedBossTargets.slice(),
    visitedTrailSnapshot: trailSerialize(),
    navSnapshot,
    targetGridX: S.targetGridX,
    targetGridY: S.targetGridY,
    targetName: S.targetName,
    targetPathType: S.targetPathType,
    currentPath: S.currentPath.slice(),
    currentWaypointIndex: S.currentWaypointIndex,
  };
  S.subAreaStack.push(snapshot);
  S.bossGridX = 0;
  S.bossGridY = 0;
  S.bossTgtFound = false;
  S.bossEntityId = 0;
  S.bossFound = false;
  S.bossDead = false;
  S.mapBossKilledAt = 0;
  S.checkpointReached = false;
  S.bossCandidateId = 0;
  S.bossTargetSource = '';
  S.bossFightEngagedAt = 0;
  S.bossScanLastSeenAt = 0;
  S.bossArenaScanAt = 0;
  S.bossDmgEngageId = 0;
  S.bossDmgEngageHp = NaN;
  S.bossDmgLastProgressAt = 0;
  S.bossDmgProven = false;
  S._bossInvulnStartAt = 0;
  S._bossOpeningScene = null;
  S._bossArenaCentroid = null;
  S._bossArenaArea = -1;
  S.fogCache = null;
  S.arenaShell = null;
  S.arenaShellNoGo = [];
  S.bossArenaSealed = false;
  S.arenaSealLatchedAt = 0;
  S.lastRespawnAt = 0;
  S._bossArenaSealScanAt = 0;
  S.abandonedBossTargets = [];
  S.currentPath = [];
  S.currentWaypointIndex = 0;
  trailReset();
  try {
    navReset('subarea-push');
  } catch (_) {}
  log(`[SubArea] Pushed parent context for ${snapshot.subAreaId} (depth=${S.subAreaStack.length})`);
  return snapshot;
}

export function popSubAreaContext() {
  if (S.subAreaStack.length === 0) return null;
  const ctx = S.subAreaStack.pop();
  S.currentState = ctx.currentState;
  S.stateStartTime = ctx.stateStartTime;
  S.bossGridX = ctx.bossGridX;
  S.bossGridY = ctx.bossGridY;
  S.bossTgtFound = ctx.bossTgtFound;
  S.bossEntityId = ctx.bossEntityId;
  S.bossFound = ctx.bossFound;
  S.bossDead = ctx.bossDead;
  S.mapBossKilledAt = ctx.mapBossKilledAt || 0;
  S.checkpointReached = ctx.checkpointReached;
  S.bossCandidateId = ctx.bossCandidateId;
  S.bossTargetSource = ctx.bossTargetSource || '';
  S.bossFightEngagedAt = ctx.bossFightEngagedAt || 0;
  S.bossScanLastSeenAt = ctx.bossScanLastSeenAt || 0;
  S.bossArenaScanAt = ctx.bossArenaScanAt || 0;
  S.bossDmgEngageId = ctx.bossDmgEngageId || 0;
  S.bossDmgEngageHp = Number.isFinite(ctx.bossDmgEngageHp) ? ctx.bossDmgEngageHp : NaN;
  S.bossDmgLastProgressAt = ctx.bossDmgLastProgressAt || 0;
  S.bossDmgProven = Boolean(ctx.bossDmgProven);
  S._bossInvulnStartAt = ctx._bossInvulnStartAt || 0;
  S._bossOpeningScene = ctx._bossOpeningScene ? { ...ctx._bossOpeningScene } : null;
  S._bossArenaCentroid = ctx._bossArenaCentroid ?? null;
  S._bossArenaArea = ctx._bossArenaArea ?? -1;
  S.fogCache = shouldKeepParentFogCache(ctx) ? ctx.fogCache : null;
  if (S.fogCache) {
    const curAc = POE2Cache.getAreaChangeCount ? POE2Cache.getAreaChangeCount() : 0;
    S.fogCache._areaChangeCount = curAc;
    POE2Cache.sharedFogWalkCache = S.fogCache;
  }
  S.arenaShell = ctx.arenaShell;
  S.arenaShellNoGo = ctx.arenaShellNoGo || [];
  S.bossArenaSealed = Boolean(ctx.bossArenaSealed);
  S.arenaSealLatchedAt = ctx.arenaSealLatchedAt || 0;
  S.lastRespawnAt = ctx.lastRespawnAt || 0;
  S._bossArenaSealScanAt = 0;
  S.abandonedBossTargets = ctx.abandonedBossTargets || [];
  S.targetGridX = ctx.targetGridX;
  S.targetGridY = ctx.targetGridY;
  S.targetName = ctx.targetName;
  S.targetPathType = ctx.targetPathType;
  S.currentPath = ctx.currentPath || [];
  S.currentWaypointIndex = ctx.currentWaypointIndex || 0;
  trailReset();
  trailRestore(ctx.visitedTrailSnapshot);
  try {
    if (ctx.navSnapshot) navRestore(ctx.navSnapshot);
  } catch (_) {}
  log(`[SubArea] Restored parent context from ${ctx.subAreaId} (bossDead=${S.bossDead}, state=${S.currentState})`);
  return ctx;
}

function resetSubAreaGlobals() {
  S.subAreaStack = [];
  S.subAreaEnterPendingUntil = 0;
  S.subAreaRoundTripAt = 0;
  S.depthsDescendedInst = 0;
  S.depthsCompletedInst = 0;
  S.depthsInAt = 0;
  S.depthsTries = 0;
  S.depthsPendingUntil = 0;
  S.depthsClearSince = 0;
  S.depthsBanUntil = 0;
  S.depthsParentName = '';
  S.depthsExit = null;
  S.depthsExitScanAt = 0;
  S.depthsExitWarned = false;
  S.depthsMoveAt = 0;
  S.depthsMoveX = 0;
  S.depthsMoveY = 0;
  S.depthsLeaveTryAt = 0;
  S.depthsLeaveTries = 0;
  S.depthsScanAt = 0;
  S.depthsScan2At = 0;
  S.depthsLadder = null;
  S.depthsFinalReg.clear();
  S.depthsChestReg.clear();
  S.depthsCkSeen.clear();
  S.depthsCkVisited.clear();
  S.depthsDoodads = [];
  S.depthsDoodadVisited.clear();
  S.depthsGoal = null;
  S.depthsGoalBestD = 1e9;
  S.depthsGoalBestAt = 0;
  S.depthsGoalStandAt = 0;
  S.depthsChestInteractAt = 0;
  S.depthsBans.clear();
  S.depthsDoneAt = 0;
  S.depthsDonePendingAt = 0;
  S.depthsNoTargetLogAt = 0;
  S.depthsRtsAt = 0;
  S.depthsRtsTries = 0;
  S.depthsLeaveMode = false;
  S.depthsLeavePendingUntil = 0;
  S.depthsWalkAt = 0;
  S.depthsDoodadScanTries = 0;
  S.depthsSweepLootLogKey = '';
  S.depthsObjConfirmAt = 0;
  S.depthsHostAt = 0;
  S.depthsHostile = false;

  S.voidInAt = 0;
  S.voidSavedState = null;
  S.voidScanAt = 0;
  S.voidBossSeen = false;
  S.voidBossDead = false;
  S.voidHandedOff = false;
  S.voidMoveAt = 0;
  S.voidMoveX = NaN;
  S.voidMoveY = NaN;
  S.voidWalkAt = 0;
  S.voidNoTargetLogAt = 0;
  S.voidDoneAt = 0;
  S.voidSweepLootLogKey = '';
  S.voidRtsAt = 0;
  S.voidRtsTries = 0;
  S.voidLeaveMode = false;
  S.voidLeavePendingUntil = 0;
  S.voidExit = null;
  S.voidExitScanAt = 0;
  S.voidExitWarned = false;
  S.voidLeaveTryAt = 0;
  S.voidLeaveTries = 0;
  S.voidDoodads = [];
  if (S.voidDoodadVisited instanceof Set) S.voidDoodadVisited.clear();
  else S.voidDoodadVisited = new Set();
  S.voidDoodadScanTries = 0;
  S.voidGoal = null;
  S.voidGoalBestD = 1e9;
  S.voidGoalBestAt = 0;
  if (S.voidBans instanceof Map) S.voidBans.clear();
  else S.voidBans = new Map();
  S.voidCompletedInst = 0;
  S.voidDescendedInst = 0;
  S.voidBossId = 0;
  S.voidBossLastSeenAt = 0;
  S.voidScan2At = 0;
  S.voidPortal = null;
  S.voidClearSince = 0;
  S.voidTries = 0;
  S.voidBanUntil = 0;
  S.voidPendingUntil = 0;
  S.voidObjConfirmAt = 0;
}

function resetExp2Globals() {
  S.exp2CurId = 0;
  S.exp2Phase = 'idle';
  S.exp2OpenedAt = 0;
  S.exp2CatalogAlive = false;
  S.exp2StartAt = 0;
  S.exp2CurX = NaN;
  S.exp2CurY = NaN;
  S.exp2Done.clear();
  S.exp2Candidates = null;
  S.exp2SelectedIdx = -1;
  S.exp2SelSentAt = 0;
  S.exp2FightStartAt = 0;
  S.exp2LastExplosivePlan = null;
  S.exp2ExplosivePlanAt = 0;
}

export function resetMapper(reason = 'unspecified') {
  if (S.currentState !== STATE.IDLE) {
    log(`Mapper RESET (${reason}) from state ${S.currentState}`);
  }
  const preserveForResume =
    (reason === 'death-hideout' && !S.bossDead) ||
    (reason === 'map-complete-hideout' && !S.bossDead && !S._leavingToHideoutViaPortal);

  if (preserveForResume && S.subAreaStack.length === 0) {
    const now = Date.now();
    if (!writeMapStateNow(now, true)) {
      try {
        const staged = mapStateStore.get ? mapStateStore.get() : null;
        const stagedAreaId = staged && typeof staged.areaId === 'string' ? staged.areaId : '';
        if (stagedAreaId && !isNonMapArea({ areaId: stagedAreaId })) {
          mapStateStore.setData({
            ...staged,
            ...serializeMapState(),
            areaId: stagedAreaId,
            terrainW: staged.terrainW,
            terrainH: staged.terrainH,
            savedAt: now,
          });
          mapStateStore.flush(true);
        }
      } catch (_) {}
    }
  }

  const leftMap =
    !preserveForResume &&
    (reason === 'arrive-hideout' ||
      reason === 'death-hideout' ||
      reason === 'map-complete-hideout' ||
      reason === 'hideout-entry-stale' ||
      reason === 'town-arrival' ||
      reason === 'non-map-area' ||
      reason === 'area-change' ||
      reason === 'map-reenter-stale' ||
      reason === 'resurrect-hideout');

  if (leftMap) {
    clearMapStateFile();
  }
  S._clearedMapStateForNewWaystone = false;
  if (leftMap || reason === 'master-toggle-off-hideout') {
    S._mapTag = '';
  }

  S._auditOpen = false;
  S._auditStartPending = true;
  S._auditStartArea = '';
  S.currentState = STATE.IDLE;
  S.stateStartTime = Date.now();
  S.statusMessage = 'Idle';

  S.currentPath = [];
  S.currentWaypointIndex = 0;
  S.targetGridX = 0;
  S.targetGridY = 0;
  S.targetName = '';
  S.targetPathType = '';
  S.currentPathOwner = null;
  S.lastRepathTime = 0;
  S._patrolAng = 0;
  S._patrolLastRotateAt = 0;
  S._bossDeadFrontierExhaustAt = 0;
  S._mapperEgressMoving = false;
  if (S.fogCache) {
    try {
      S.fogCache.clear();
    } catch (_) {}
  }

  goalArbiter.reset();
  try {
    MI.reset();
  } catch (_) {}
  try {
    MB.clear();
  } catch (_) {}
  try {
    navReset(reason);
  } catch (_) {}
  try {
    trailReset();
  } catch (_) {}
  try {
    resetCatchallPromotions();
  } catch (_) {}
  try {
    if (typeof poe2?.setRadarPaths === 'function') poe2.setRadarPaths([]);
  } catch (_) {}

  resetSubAreaGlobals();
  resetExp2Globals();

  S._beaconIconSeen.clear();
  S.contentQueue.clear();
  S.revisitSkip.clear();
  S.abyssId = 0;
  S.abyssStartAt = 0;
  S.abyssDwell = 0;
  S.abyssBlacklist.clear();
  S.abyssLootDwellAt = 0;
  S.abyssNodeX = NaN;
  S.abyssNodeY = NaN;
  S.abyssEssenceUnlockId = 0;
  S.abyssEssenceUnlockAt = 0;
  S.abyssEssenceInteractAt = 0;
  S.abyssSweepSites = [];
  S.abyssSweepLooted.clear();
  S.abyssSweepCnt = { d: 0, t: 0 };
  S.abyssSweepDone = false;
  S.abyssBestDist = Infinity;
  S.abyssBestAt = 0;
  S.abyssNoMobAt = 0;
  S._sawNotDoneIds.clear();
  S._verisiumDisabledLogged = false;
  S._arbRecord = null;

  S.rotRareId = 0;
  S.rotRareStart = 0;
  S.rotRareHp = NaN;
  S.rotRareLastDmgAt = 0;
  S.rotRareBlacklist.clear();
  S.rotBreachBlacklist.clear();
  S.breachWalkId = 0;
  S.breachWalkBestD = Infinity;
  S.breachWalkBestAt = 0;
  S.breachActiveCenter = null;
  S.breachActiveStartAt = 0;
  S.breachNoHostilesAt = 0;

  S.deliriumBlacklist.clear();
  S.deliriumTargetKey = '';
  S.deliriumTargetStart = 0;
  S.deliriumBestD = Infinity;
  S.deliriumLastSeenAt = 0;
  S.deliriumTargetX = NaN;
  S.deliriumTargetY = NaN;

  S.incursionRecentlyDone.clear();
  S.incBeaconId = 0;
  S.incBeaconStartAt = 0;
  S.incBeaconDwell = 0;
  S.incBeaconInteractAt = 0;
  S.incBeaconBlacklist.clear();
  S.energisedBeacons = [];
  S.beaconChestDwellDone.clear();
  S.stoneBlacklist.clear();
  S._breachRegSeen.clear();

  S.ritualAltarId = 0;
  S.ritualAnchorX = NaN;
  S.ritualAnchorY = NaN;
  S.ritualActive = false;
  S.ritualDoneIds.clear();
  S.ritualBlacklist.clear();
  S.ritualShopDone = false;
  S.ritualRerollsAttempted = 0;
  S.ritualLastTribute = 0;
  S.ritualLastActions = [];
  S.ritualLastShopExecutedAt = 0;

  S.azmeriWispId = 0;
  S.azmeriWispX = NaN;
  S.azmeriWispY = NaN;
  S.azmeriWispLastSeenAt = 0;
  S.azmeriActiveKey = '';
  S.azmeriDoneIds.clear();
  S.azmeriDoneKeys.clear();
  S.azmeriBlacklist.clear();
  S.azmeriStartAt = 0;
  S.azmeriArrivedAt = 0;
  S.azmeriBestD = Infinity;
  S.azmeriBestAt = 0;

  S.templeGridX = NaN;
  S.templeGridY = NaN;
  S.templeFound = false;
  S.templeCleared = false;
  S.templeClearStartTime = 0;
  S.templeNoHostilesSince = 0;
  S._templeAccessInteracted = false;
  S._templeAccessInteractAt = 0;

  S.bossGridX = 0;
  S.bossGridY = 0;
  S.bossTgtFound = false;
  S.bossFound = false;
  S.bossDead = false;
  S.mapBossKilledAt = 0;
  S.checkpointReached = false;
  S.bossEntityId = 0;
  S.bossScanLastSeenAt = 0;
  S.bossArenaScanAt = 0;
  S.bossArenaRetryAt = 0;
  S.bossCandidateId = 0;
  S.bossTargetSource = '';
  S.abandonedBossTargets = [];
  S.bossFightRecentWaypoints = [];
  S.bossFightLastOrbitAt = 0;
  S.bossFightLastOrbitWp = null;
  S.bossFightEngagedAt = 0;
  S.bossDmgEngageId = 0;
  S.bossDmgEngageHp = NaN;
  S.bossDmgLastProgressAt = 0;
  S.bossDmgProven = false;
  S._bossInvulnStartAt = 0;
  S._bossOpeningScene = null;
  S.lastBossDodgeRollTime = 0;
  S.lastBossEmergencyRollTime = 0;
  S.bossDodgeLandingX = 0;
  S.bossDodgeLandingY = 0;
  S.bossDodgeLandingTime = 0;
  S.dodgeMoveSuppressUntil = 0;
  S.arenaShell = null;
  S.arenaShellNoGo = [];
  S.bossArenaSealed = false;
  S.arenaSealLatchedAt = 0;
  S.lastRespawnAt = 0;
  S._bossArenaSealScanAt = 0;
  S.bossCkptX = NaN;
  S.bossCkptY = NaN;
  S._bossArenaCentroid = null;
  S._bossArenaArea = -1;
  S._exLmKey = null;
  S._exLmX = NaN;
  S._exLmY = NaN;
  S._exLmBestD = Infinity;
  S._exLmProgAt = 0;
  S._exLmCallAt = 0;
  S._exLmDirX = NaN;
  S._exLmDirY = NaN;
  S._exLmSeen.clear();

  S.ignoredUtilityTargets.clear();
  S.utilityActiveTarget = null;
  S.utilityNoPathCount = 0;
  S.utilityArrivalWaitStart = 0;
  S.utilityResumeState = STATE.IDLE;
  S.utilitySessionStartTime = 0;
  S.utilitySessionGiveUpUntil = 0;
  S.utilityLastServicedAt = 0;
  S.utilityLastInteractAt = 0;

  S.hideoutMapDeviceId = 0;
  S.hideoutSelectedNodeIndex = -1;
  S.hideoutSuspendReason = '';
  S.hideoutLastActionTime = 0;
  S.hideoutMapDeviceInteractAt = 0;
  S.hideoutWaystonePlaced = false;
  S.hideoutPrecursorsPlaced = 0;
  S._lastClickedTabletHandle = '';
  if (S._confirmedPlacedTablets) S._confirmedPlacedTablets.clear();
  S.hideoutWaystoneMoveAttempts = 0;
  S.hideoutTraverseAttempts = 0;
  S.hideoutPortalEnterAttempts = 0;
  S.hideoutFailedNodeBlacklist.clear();
  S.hideoutFailedNodeCoords.clear();
  S.hideoutTabletRetryCounts.clear();
  S.hideoutSkipExistingPortalUntil = 0;
  S._preexistingPortalsCaptured = false;
  S._wsActivationAt = 0;
  S._wsPreexistingPortalIds.clear();
  S._stashDump = null;
  S._hideoutSalvage = null;
  S._hideoutWellDone = false;
  S._stashOpenAt = 0;
  S._selectedAtlasNode = null;
  S._hideoutTargetPortal = null;
  S._leavingToHideoutViaPortal = false;
  S._doryaniIdDoneThisCycle = false;
  S._doryaniInteractAt = 0;
  S._doryaniLastClickAt = 0;
  S._tabletCraftLastAt = 0;
  S._wsRestockDoneThisCycle = false;

  S.deathHealthZeroAt = 0;
  S.deathReturnTriggeredAt = 0;
  S.deathPendingHideoutReset = false;
  S.mapCompletePortalInteractLastAt = 0;
  S.mapCompletePortalInteractAttempts = 0;
  S.mapCompleteOpenPortalLastAt = 0;
  S.mapCompleteOpenPortalAttempts = 0;
  S._mapCompleteStallCasts = 0;
  S.mapCompleteFlowStartTime = 0;
  S.mapCompleteFailedAt = 0;
  S._mapCompleteWalkStartAt = 0;
  S._mapCompleteWalkMinDist = Infinity;
  S._mapCompleteWalkPortalId = 0;

  S.mapStartWallAt = 0;
  S._mapStateResumedArea = '';
  S._mapObjDone = {};
  S._mapObjDoneAt = -99999;

  for (const hook of _resetHooks) {
    try {
      hook(reason);
    } catch (_) {}
  }
}

onSessionReset(() => {
  _lastSyncedEaDodgeRev = -1;
  S._explicitAutoDodgeMode = '';
  resetMapper('session-reset');
  S.currentPlayerName = null;
  S.settingsLoaded = false;
  S.lastAreaChangeCount = -1;
  S.lastAreaId = '';
  S._lastAreaHash = '';
  S._lastTerrainW = 0;
  S._lastTerrainH = 0;
});

export default {
  PLUGIN_NAME,
  MAP_STATE_FILE,
  GRID_TO_WORLD,
  STATE,
  HIDEOUT_SUSPEND_REASON,
  DEFAULT_SETTINGS,
  MOV,
  S,
  getAreaDisplayName,
  mapStateStore,
  registerResetHook,
  log,
  setState,
  loadPlayerSettings,
  saveSetting,
  syncAutoDodgeFromSharedSettings,
  serializeMapState,
  writeMapStateNow,
  clearMapStateFile,
  applyMapState,
  pushSubAreaContext,
  popSubAreaContext,
  resetMapper,
};
