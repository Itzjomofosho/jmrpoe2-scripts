import {
  buildDirectionalPacket,
  buildDodgeRollPacket,
  buildRollKeyPacket,
  buildStopActionPacket,
  buildStopMovementPacket,
  normalizeSkillBytes,
  sendPacketSafe,
} from './core/packets.js';
import {
  OFFSETS,
  ru32,
  ri32,
  resolveComponent,
  readActorBuildupBars,
  readActorChannelState,
  readEntityFacingYaw,
  readGroundEffect,
  isUserPtr,
  isInGameMemorySafe,
} from './core/offsets.js';
import { classifyGroundEffect, POE2_MONSTER_AURA_BUFFS } from './core/poe2_intel_catalogs.js';
import { isInSekhemaTrial, isSekhemaTrapHazard, isSekhemaPortalHazard } from './core/sekhema_guard.js';
import { collectUnionZones, unionExitDistance } from './core/combat/union_exit.js';
import { isInChaosTrial, classifyChaosHazard } from './core/chaos_trial_guard.js';
import { computeEffectiveVitals, isPlayerFrozenEffective } from './core/trigger_engine.js';
import { POE2_STAT_IDS } from './generated/poe2_stat_ids.js';
import { isUnrollableSkill } from './generated/poe2_skill_combat_catalog.js';
import {
  DODGE_ROLL_DURATION_SEC,
  computeLiveRollDistanceCells,
  evaluateRollQueueWindow,
  evaluateSprintHeavyStunRisk,
  isActiveBlockHeavyStunnable,
  raycastRollEndpoint,
  readCombatStat,
} from './core/action_queue_model.js';
import {
  PLAYER_BODY_SIZE_WORLD,
  PLAYER_TARGETING_CELLS,
  PLAYER_TARGETING_WORLD,
  classifyBossBasicActionId,
  computeGeometrySweepBands,
  computeProjectileFanDirections,
  computeProjectileMaxRangeCells,
  computeProjectileTouchRadiusWorld,
  inGeometrySector,
  matchBossGeometrySpec,
  matchOnDeathExploderRule,
  predictBossDashDestination,
  predictShieldChargeSegment,
  testGeometryRectangleSAT,
  testGeometryRingSector,
} from './core/geometry_attack_math.js';
import {
  createMortarClockRegistry,
  computeSlamTurnPenalty,
  evaluatePackSwingsBurst,
  applyLowLifeSwingProtection,
} from './core/combat_predictors.js';
import { POE2Cache, MOVEMENT_LOCK_PRIORITY, isPassiveBoneWallEntity } from './poe2_cache.js';
import { MB } from './movement_broker.js';
import { sendSmoothMoveDir, stopMovement } from './movement.js';
import { PALETTE, colorToU32 } from './core/imgui_theme.js';
import { onSessionReset } from './core/unified_menu_host.js';
import { recordPacket } from './core/wipe_forensics.js';
import { publishHazard } from './core/combat/hazard_registry.js';
import { standInLedger, standInKey } from './core/combat/stand_in_ledger.js';
import { requestSxDanger, effectTimingMs, releaseSxDangerForArea } from './core/combat/danger_data.js';

const STAND_IN_SETTLE_MS = 900;
const _standInKeyByName = new Map();
const _standInPending = { key: '', at: 0, hpAtPct: 100, minHpPct: 100 };
function _standInKeyFor(name) {
  if (!name) return '';
  let k = _standInKeyByName.get(name);
  if (k === undefined) {
    if (_standInKeyByName.size >= 256) _standInKeyByName.clear();
    k = standInKey(name, 'proj');
    _standInKeyByName.set(name, k);
  }
  return k;
}
function _noteToleratedThreat(key, now, hpPct) {
  if (!key || _standInPending.key) return;
  _standInPending.key = key;
  _standInPending.at = now;
  _standInPending.hpAtPct = hpPct;
  _standInPending.minHpPct = hpPct;
}
function _settleStandIn(hpPct, now) {
  if (!_standInPending.key) return;
  if (hpPct < _standInPending.minHpPct) _standInPending.minHpPct = hpPct;
  if (now - _standInPending.at < STAND_IN_SETTLE_MS) return;
  const loss = Math.max(0, _standInPending.hpAtPct - _standInPending.minHpPct);
  if (standInLedger.record(_standInPending.key, loss, now) && loss > 0) {
    logMsg('[AutoDodge] stand-in ledger: now evading ' + _standInPending.key + ' (lost ' + Math.round(loss) + '%)');
  }
  _standInPending.key = '';
}

const _effectFirstSeen = new Map();
function _groundEffectEtaMs(e, now) {
  if (requestSxDanger() !== 'ready') return 0;
  const path = e.baseEntityPath || e.path || '';
  const ms = effectTimingMs(path);
  if (!(ms > 0) || !e.id) return 0;
  const seen = _effectFirstSeen.get(e.id);
  if (seen === undefined) return 0;
  return Math.max(0, ms - (now - seen));
}
function _noteEffectSeen(e, now) {
  if (!e || !e.id || _effectFirstSeen.has(e.id)) return;
  if (_effectFirstSeen.size >= 256) _effectFirstSeen.delete(_effectFirstSeen.keys().next().value);
  _effectFirstSeen.set(e.id, now);
}

const _lcCache = new Map();
function lowerCached(s) {
  if (typeof s !== 'string') return String(s ?? '').toLowerCase();
  let v = _lcCache.get(s);
  if (v === undefined) {
    v = s.toLowerCase();
    if (_lcCache.size >= 4096) _lcCache.clear();
    _lcCache.set(s, v);
  }
  return v;
}

const _RX_H0 = /(?:monster_mod_speed|haste|quick|turbo|swift|monster_aura_speed|speed_aura)/;
const _RX_H1 = /temporal_?chains/;
const _RX_H2 = /of_freedom|slow_potency|cannot_be_slowed/;
const _RX_H3 = /GroundTrail|ground_trail/i;
const _RX_H4 = /burning|heated|GroundFire|FireGround/i;
const _RX_H5 = /shock/i;
const _RX_H6 = /[\n,]+/;
const _RX_H7 = /minion/i;
const _RX_H8 = /^metadata\/npc\//i;
const _RX_H9 = /^unknown/i;
const _RX_H10 = /not a function|undefined/i;
const _RX_H11 = /tornadoshottornado/i;
const _RX_H12 = /mortar|lob|meteor|boulder|artillery|bomb/i;
const _RX_H13 = /invisiblefire|lasertarget/i;
const _RX_H14 = /fungalburst/i;
const _RX_H15 = /bosstargetmarker/i;
const _RX_H16 = /VisibleServerGroundEffect|monster_mods|monsters?_?effects/i;
const _RX_H17 =
  /chill|coldsnap|shock|ignit|burn|caustic|abysscrack|blood|bleed|desecrat|tar|oil|sludge|spore|temporal_?anomaly|quicksand|sulphite|lightning_?vortex|cold_?vortex|ground_?vortex|vortex_?ground|scorched|sanctum_?fire|spider_?web|blizzard|wither|poison_?cloud|toxic_?cloud|briar|jagged|brittle|sapp(?:ed|ing)|profane/i;
const _RX_H18 = /metadata\/projectiles\//i;
const _RX_H19 = /beam|laser|ray/i;
const _RX_H20 = /deton|explo/i;
const _RX_H21 = /frostborn|frost.?born fiend|greatsnakeskeleton|bone tyrant|zar wali/i;
const _RX_H22 = /idle|walk|run|move|turn|stand|death|spawn|emerge|taunt/;
const _RX_H23 = /anim_1086|anim_1087/;
const _RX_H24 = /EnrageSlam/i;
const _RX_H25 = /ChargeStart/i;
const _RX_H26 = /flurry|enrage_movement/i;
const _RX_H27 = /ChangeToStance2/i;
const _RX_H28 = /PerennialKing/i;
const _RX_H29 = /GABaronBossFogDash|TCBaronBossHowlChargeOut/i;
const _RX_H30 = /Empowered/i;
const _RX_H31 = /groundslam_01/i;
const _RX_H32 = /RARESlam/i;
const _RX_H33 = /baron_fog_deathnut/i;
const _RX_H34 = /EASBaronBossHowlFogFade/i;
const _RX_H35 = /howl_01/i;
const _RX_H36 = /idle/i;
const _RX_H37 = /SweepLeft/i;
const _RX_H38 = /HusbandDash/i;
const _RX_H39 = /Crowbell/i;
const _RX_H40 = /CorruptWolfJump/i;
const _RX_H41 = /CrowbellBellCharge/i;
const _RX_H42 = /Far|Enraged/i;
const _RX_H43 = /RightStart/i;
const _RX_H44 = /tracking|homing/i;
const _RX_H45 = /^(?:stand|turn|taunt|spawn|emerge|death|buff|stance|summon|emptyaction)/i;
const _RX_H46 = /^TakeHit/i;
const _RX_H47 = /deton|mortar|volatile|explode|blast/i;

export const BLIND_DRAIN_CAP_WINDOW_MS = 8000;
export const BLIND_DRAIN_MAX_IN_WINDOW = 2;
export const BLIND_DRAIN_BURST_EXEMPT_PCT = 25;
const MAX_ROLL_NO_MOVE_RECEIPTS = 16;

const cacheBus = POE2Cache;
const _mortarClockRegistry = createMortarClockRegistry();

const G2W = 250.0 / 23.0;
const TWO_PI = Math.PI * 2;
const HARD_CC_BUFF_NAMES = new Set([
  'frozen',
  'sanctum_frozen',
  'electrocute_display_buff',
  'stun_display_buff',
  'stunned',
  'heavy_stun',
  'pinned',
  'petrified',
  'electrocuted',
]);

export function isHardCCBuff(name) {
  if (!name) return false;
  return HARD_CC_BUFF_NAMES.has(String(name).toLowerCase());
}

function isPlayerHardCc(player) {
  if (!player) return false;
  if (isPlayerFrozenEffective(player)) return true;
  const statMap = typeof POE2Cache.getStatMap === 'function' ? POE2Cache.getStatMap() : null;
  if (
    readCombatStat(player, POE2_STAT_IDS.IS_LIGHT_STUNNED, statMap) > 0 ||
    readCombatStat(player, POE2_STAT_IDS.IS_HEAVY_STUNNED, statMap) > 0 ||
    readCombatStat(player, POE2_STAT_IDS.IS_ELECTROCUTED, statMap) > 0
  ) {
    return true;
  }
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

const RARITY_NORMAL = 0;
const RARITY_MAGIC = 1;
const RARITY_RARE = 2;
const RARITY_UNIQUE = 3;

const PROJECTILE_KEYWORDS = [
  'projectile',
  'missile',
  'metadata/projectiles',
  'arrow',
  'bolt',
  'spear',
  'spike',
  'shot',
  'fireball',
  'iceshot',
  'lightning_arrow',
  'cannonball',
  'throwingknife',
  'thrown',
  'spike_projectile',
  'ranged_attack',
];

const SLAM_KEYWORDS = ['slam', 'smash', 'stomp', 'crush', 'cleave', 'sweep', 'overhead', 'pound', 'groundslam'];
const CHARGE_KEYWORDS = ['charge', 'driveby', 'rush', 'leap', 'dash', 'lunge', 'gapclose'];
const DANGER_KEYWORDS = [
  'detonate',
  'deadarea',
  'corpseexplo',
  'corpsedetonat',
  'selfdestruct',
  'suicide',
  'skittermine',
];

const BEAM_HALF_WIDTH_RULES = [
  { re: /laser|deathray|beam|sear|shaper|annihilat/i, halfWidth: 65 },
  { re: /charge|rush|dash|leap|dive|lunge/i, halfWidth: 85 },
  { re: /line|wave|fissure|slam|cleave|sunder/i, halfWidth: 90 },
];

const DONUT_INNER_SAFE_RULES = [
  { re: /ring|donut|annul|outer_?ring|hollow|shockwave_?ring|nova_?ring/i, ratio: 0.42 },
  { re: /sanctum.*ring|zarokh.*ring|arbiter.*ring|xesh.*ring|olroth.*ring/i, ratio: 0.45 },
];

const DODGE_ROLL_BYTES = [0x80, 0x00, 0x00, 0x40];

const SCAN_INTERVAL_MS = 100;
const RARE_SCAN_INTERVAL_MS = 160;

const DANGEROUS_EFFECT_RX =
  /tornado|cyclone|storm|whirl|twister|vortex|hurricane|maelstrom|tempest|firestorm|meteor|comet|magma|lava|ember|ignit|burning|cinder|flame|pyroclast|scorch|caustic|poison|toxic|corrosive|plague|blight|desecrat|contagi|blizzard|glacial|frostbolt|icestorm|shockground|lightningground|thunder|beam|laser|deathray|nova|shockwave|quake|tremor|eruption|cloud|miasma|spore|gascloud|noxious|degen|hazard|damagezone|deathzone|explos/i;
const PLAYER_OR_AMBIENT_EFFECT_RX =
  /^metadata\/effects\/(?:microtransactions|mtx|environment|ambient|weather|character|items|weapon|armour|portal|player)|\/player(?:_|\/|$)|player_effect|microtransaction/i;
const HOSTILE_DEPLOYABLE_EFFECT_RX =
  /monsters?_?effects|monster_mods|boss|hazard|strongbox|ritual|sanctum|ultimatum|chaos_trial|abyss|breach|delirium|expedition|volcano|meteor|mortar|detonat|volatile/i;
const SPELL_FIELD_RENDERABLE_ON = true;
const SPELL_FIELD_RENDERABLE_RX = /^metadata\/effects\/spells\/monsters_effects\//i;
const TELE_AWAY_ON = true;
const TELE_AWAY_W = 34;
const DODGE_CLAIM_ON = true;
const DODGE_CLAIM_MS = 900;
const DOUBLE_DODGE_ON = true;
const DOUBLE_DODGE_WINDOW_MS = 2600;
const FRIENDLY_SOURCE_EXEMPT_ON = true;
const ROLL_RESERVE_ON = true;
const MONSTER_TYPED_EFFECT_ON = true;
const MONSTER_EFFECT_PATH_RX = /^metadata\/effects\//i;
const PROJ_HISTORY_TTL = 2000;
const DODGED_ACTION_TTL_MS = 1500;
const PLAYER_BODY_WORLD = PLAYER_BODY_SIZE_WORLD + 14;

const PROJ_FALLBACK_NEEDS_SHOOTER = true;
const PROJ_SHOOTER_RANGE_GRID = 120;
const PROJ_SHOOTER_RANGE_SQ = PROJ_SHOOTER_RANGE_GRID * G2W * (PROJ_SHOOTER_RANGE_GRID * G2W);

const LOCOMOTION_GUARD_ON = true;
const SOFT_GROUND_BLEED_ON = true;
const ARENA_INTERIOR_PREF_ON = true;
const DLL_ACTION_RECOVER_ON = true;
const DLL_ACTION_RECOVER_RANGE_WORLD = 1600;
const DLL_ACTION_DEDUP_TTL_MS = 30000;

const ANIM_ADV_EPS = 0.04;
const ANIM_ADV_WINDOW_MS = 250;
const ANIM_ADV_PRUNE_MS = 5000;

const CATCHALL_TAME_ON = true;
const CATCHALL_BUDGET_N = 2;
const CATCHALL_BUDGET_WINDOW_MS = 10000;
const CATCHALL_MUTE_MS = 8000;
const CATCHALL_UNMUTE_HP_DROP = 8;
const CATCHALL_HOLD_HP_FLOOR = 70;
const CC_BUFF_TTL_MS = 50;

const CATCHALL_PROMOTE_ON = true;
const CATCHALL_MUTE_BOSS_MS = 3000;

const CATCHALL_ROLL_CD_ON = true;
const CATCHALL_ROLL_CD_MS = 4000;

const ROLL_WALL_FEEDBACK_ON = true;
const ROLL_WALL_MEASURE_MS = 400;
const ROLL_SWALLOW_MEASURE_MS = 320;
const ROLL_NO_MOVE_WORLD = 16.5;
const ROLL_WALL_EARLY_ANIM_MAX_PROG = 0.12;
const ROLL_WALL_EARLY_ANIM_GRACE_MS = 150;
const ROLL_WALL_EARLY_STALL_MS = 80;
const ROLL_WALL_MAX_MEASURE_MS = 1200;
const ROLL_WALL_MOVE_FRAC = 0.4;
const ROLL_WALL_BAN_MS = 15000;
const ROLL_WALL_BAN_HALF_DEG = 45;
const ROLL_WALL_POS_BAN_HALF_DEG = 15;
const ROLL_WALL_POS_BAN_RADIUS_W = 35;
const ROLL_WALL_UNWALK_PEN = 200;
const ROLL_WALL_SECTOR_PEN = 260;

const EVADE_WALK_COMMIT_TTL_MS = 600;
const EVADE_WALK_MAX_SECTOR_RAD = Math.PI / 3;
const EVADE_WALK_MIN_CLEAR_U = 3;

const ESCAPE_STALL_WINDOW_MS = 2500;
const ESCAPE_STALL_DISPLACE_W = 16.5;
const ESCAPE_STALL_HOLD_MS = 3000;
const PACK_PIN_HOLD_MS = 1500;
const PACK_PIN_RANGE_W = 130;
const CROWD_SLIDE_PAIR_WINDOW_MS = 3000;
const PAIRED_PLAYBACK_MIN_SPAN_MS = 120;
const PAIRED_PLAYBACK_MAX_SPAN_MS = 250;
const HEAVY_CHARGED_SHOT_RX =
  /(?:snipe|charged_?shot|heavy_?bolt|crossbow_?snipe|piercing_?shot|rail_?shot|spear_?throw|javelin|ballista|sniper)/i;
const SLOWING_BOLT_MIN_DISPLACE_W = 2.5 * G2W;

const KING_PUNISHMENT_ACT_SEC = 2.0;
const DODGE_BLOCKED_ANIM_STALE_MS = 700;
const STALL_WAKE_MIN_HP_DROP_PCT = 10;
const STALL_WAKE_COOLDOWN_MS = 3000;

const BLIND_EGRESS_ON = true;
const BLIND_EGRESS_DROP_PCT = 15;
const BLIND_EGRESS_WINDOW_MS = 2500;
const BLIND_EGRESS_HOLD_MS = 1500;
const BLIND_GROUND_DUMP_ON = true;
const BLIND_GROUND_DUMP_RANGE_U = 30;
const BLIND_GROUND_DUMP_THROTTLE_MS = 5000;

const PANIC_EGRESS_ON = true;
const PANIC_DROP_PCT = 25;
const PANIC_WINDOW_MS = 2000;
const PANIC_HOLD_MS = 1500;
const VOLLEY_EGRESS_ON = true;
const VOLLEY_BALL_RX = /cannonball/i;
const VOLLEY_FLEE_COUNT = 4;
const VOLLEY_RANGE_U = 38;
const STALL_WAKE_ON = true;
const STALL_WAKE_GAP_MS = 600;
const STALL_WAKE_HP_FRAC = 0.75;

const CHANNEL_THREAT_INTERRUPT_ON = true;
const CHANNEL_THREAT_PROBE_U = 50;

const GROUND_CLASSIFY_ON = true;
const GROUND_CLASSIFY_RANGE_U = 45;
const GROUND_LETHAL_MARGIN_U = 15;
const GROUND_CLASS_FLOOR_W = 12 * G2W;
const GROUND_CLASS_CAP_W = 350;
const SERVER_GROUND_HAZARD_ON = true;
const TABLE_TRUMPS_HOSTILITY_ON = true;
const CALM_TIER_GROUND_ON = true;
const CALM_MAX_GROUND = 4;
const CALM_MAX_PACK = 4;

const HAZARD_HABIT_ON = true;
const SELF_EFFECT_ON = true;
const BOSS_ROLL_RADIAL_ON = true;
const BOSS_KITE_RESUME_ON = true;
const BOSS_KITE_STALE_MS = 1500;
const BOSS_RADIAL_BIAS_W = 26;
const STANDALONE_EGRESS_INTERVAL_MS = 120;

const GROUND_CLASS_TABLE = [
  { re: /monster_mods\/(fire|ice|lightning|cold|chaos)\/explode_on_death\//i, sev: 2, radiusMul: 1.5 },
  { re: /Spells\/monsters_effects\/.*flameblast/i, sev: 1, radiusMul: 1.0 },
  { re: /Spells\/monsters_effects\/.*mortar/i, sev: 2, radiusMul: 1.5 },
  { re: /Spells\/monsters_effects\/.*(?:delayed_blast|_blast_|delayed_detonation)/i, sev: 2, radiusMul: 1.5 },
  {
    re: /Spells\/monsters_effects\/.*(?:_slam|slam_|head_slam|flamewave|flame_wave|shockwave|shock_wave)/i,
    sev: 1,
    radiusMul: 1.2,
  },
  { re: /grd_Zones\/grd_/i, sev: 1, radiusMul: 1.0 },
  { re: /acidic_ground/i, sev: 1, radiusMul: 1.0 },
  { re: /quillSpike_poison/i, sev: 1, radiusMul: 1.0 },
  { re: /VaalZealotSpearCold\/ao\/ice_proj/i, sev: 1, radiusMul: 1.0 },
  { re: /MeleeSpider\/puddle/i, sev: 1, radiusMul: 1.0 },
  { re: /shrine\/lightning\/lightningstorm/i, sev: 1, radiusMul: 1.0 },
  { re: /GSStrongboxLightning|lightningstorm_trackingbolt/i, sev: 2, radiusMul: 1.35 },
  { re: /bloodpop|crimsonwolf/i, sev: 2, radiusMul: 1.3 },
  { re: /chaos_wave|Incursion\/raising_smoke/i, sev: 1, radiusMul: 1.15 },
  ...(SERVER_GROUND_HAZARD_ON
    ? [{ re: /ground_effects\/VisibleServerGroundEffect/i, sev: 1, radiusMul: 1.0, requiresHostile: true }]
    : []),
  ...(SERVER_GROUND_HAZARD_ON
    ? [{ re: /monster_mods\/(fire|lightning|cold|chaos)\/[^/]*ground/i, sev: 1, radiusMul: 1.0 }]
    : []),
];

export const AUTO_DODGE_DEFAULTS = {
  enabled: true,
  overlayEnabled: true,
  scanForOverlayOnly: false,
  autoExecuteWalkEgress: false,
  catBossTelegraphs: true,
  catRareEliteTelegraphs: true,
  catProjectiles: true,
  catGroundEffects: true,
  reachHoldActive: false,
  catMeleeSwings: false,
  minSourceRarity: RARITY_NORMAL,
  bossMinRarity: RARITY_UNIQUE,
  rareEliteMinRarity: RARITY_RARE,
  meleeMinRarity: RARITY_RARE,
  meleeRangeWorld: 300,
  catNamedMelee: true,
  slamBaseReachWorld: 150,
  chargeHalfAngleDeg: 22,
  chargeHalfWidthWorld: 85,
  slamBoundsK: 2.0,
  slamBoundsFloorWorld: 60,
  meleeReachCapWorld: 900,
  genericMeleeMinRarity: RARITY_RARE,
  genericMeleeOnSight: false,
  catMoveDaemonDive: false,
  moveDaemonDiveRangeWorld: 520,
  moveDaemonDiveSpeed: 700,
  catDangerSkills: true,
  dangerReachFloorWorld: 250,
  minRadiusWorld: 0,
  minDurationMs: 0,
  lookaheadMs: 500,
  projLookaheadMs: 950,
  minIntervalMs: 1800,
  postDodgeLockoutMs: 800,
  estimatedRollDist: 46,
  hpGateEnabled: false,
  dangerShadowLog: false,
  hpGatePercent: 80,
  useBlink: false,
  perpendicularDodge: true,
  scanRangeWorld: 2500,
  showDebug: false,
  debug: false,
  allowList: '',
  denyList: '',
  mode: 'boss',
  catHazardMonsters: true,
  hazardMonsterRadius: 90,
  hazardMonsterKeywords: 'fungalburst,volatile,detonat,suicide,bomb,kamikaze,skittermine,explod',
  bossAreaTreatNormalAsHazard: true,
  arenaCX: null,
  arenaCY: null,
  arenaR: null,
  arenaEnforce: false,
  bossFightActive: false,
  bossEngaged: false,
  goalX: null,
  goalY: null,
  goalBiasWeight: 16,
  interactLockHeld: false,
  holdSoftRisks: false,
  log: null,
};

let CFG = { ...AUTO_DODGE_DEFAULTS };

const _ddFp = new Map();
let _satWasOn = false;
let _prevPassHostileNear = 0;

const projHistory = new Map();
const dodgedActions = new Map();
const dllActionDodged = new Map();
const dllActionTypeNames = new Map();
let _dllActionApiOff = false;
let _dllActionLogAt = 0;
const animCastDodged = new Map();
const _animCastTrack = new Map();
const movePosHistory = new Map();
const _animAdv = new Map();

const _ccVerdicts = new Map();
const _catchallDodges = new Map();
let _chHoldActive = false;
let _playerHpPct = 100;
let _ccLogAt = 0;
let _chHoldLogAt = 0;

const _catchallPromoted = new Set();
const _catchallRollAt = new Map();
let _cdSuppressN = 0;
let _cdSuppressLogAt = 0;
let _cdSuppressName = '';

let _dodgeTickAt = 0;
let _dodgeTickGapEwma = 100;
let _dodgeLastVitalPct = 100;
let _dodgeLastStallWakeAt = 0;
let _lifeFlaskActiveInDodge = false;
let _stallWakeLogAt = 0;
let _blockedAnimName = '';
let _blockedAnimSince = 0;
let _lastDodgeTrigger = null;
const _evadeWalkHyst = { hasCommit: false, angle: 0, commitAt: 0 };
const _escapeStallState = {
  attempts: [],
  holdUntil: 0,
  packPinCount: 0,
  packPinAt: 0,
  rollHatchUsedAt: 0,
  slides: { fromX: NaN, fromY: NaN, firstAt: 0, holdUntil: 0 },
};
const _escStallOpts = { walkBlocked: false, lethalEtaMs: Infinity };
const _pairedPlaybackTrack = new Map();
let _lastHpEgressAt = 0;
let _lastEgressAt = 0;
let _lastStandaloneEgressAt = 0;
let _calmWasStripping = false;

const _groundClassCache = new Map();
const _groundEffectCompCache = new Map();
const _hazHabit = new Map();
const _selfFx = new Map();

let lastDodgeAt = 0;
let _activeRollStartMs = 0;
const _sprintStunState = { wasSprinting: false, sprintEndedAt: 0 };
let _sprintHeavyStunVulnerable = false;
let _sprintCancelSentAt = 0;
let _blockAbortSentAt = 0;
let lastScanAt = 0;
let lastHazards = [];
let _lastHazardsAt = 0;
let lastDecision = '';
let lastChosenDir = null;
let walkEgress = null;
let _egressHoldAt = 0;
let _egActiveSince = 0;
let _egProgAt = 0;
let _egPX = 0;
let _egPY = 0;
let _egCoolUntil = 0;
let _egStartX = 0;
let _egStartY = 0;
let _egCycleWhy = '';
let _egCycleN = 0;
let _egArmLogAt = 0;
let _reachHeldSince = 0;
let _reachHoldCool = 0;
let _rollFails = 0;
let _lastRollPX = NaN;
let _lastRollPY = NaN;
let _lastRollT = 0;
let _rollWallBans = [];
let _pendRoll = null;
const _rollNoMoveReceipts = [];
const _blindTriggerTimes = [];

let _bkrLast = null;
let blinkSkillCache = null;
let blinkLastCheck = 0;
let _dbgActions = [];
let _dbgAt = 0;
let _arenaShadowLogAt = 0;
const _blindHpHist = [];
const _blindHpPool = [];
const _GROUND_HAZ_OUT = [];
const _GROUND_HAZ_POOL = [];
let _blindEgressUntil = 0;
let _blindGroundDumpAt = 0;
let _blindKillZone = null;
let _panicUntil = 0;
let _volleyZone = null;

let _openerGuardUntil = 0;
let _openerX = 0;
let _openerY = 0;
let _openerLastAt = 0;
const _engagedBossIds = new Set();

let _lastDangerDrawFrame = -1;
let _overlayColorTheme = '';
let _overlayColors = null;
let _wasDeadInDodge = false;

const _volatileWatchMap = new Map();
const _volatileDeathMap = new Map();
const _activeHazardCirclesBuf = [];
const _activeBossConesBuf = [];
const VOLATILE_MOD_RX = /volatile|detonate|on_?death|crystal|explosive/i;
const BONE_WALL_RX = /WifeMonsterBoneWall|VampireQueenBoneWall/i;
const DECEL_DETONATOR_RX = /DeceleratingProjectileSerpentClanBoss|decel_proj\.ao/i;
const HIDDEN_BOSS_LEAP_RX = /leap|slam|drop|land|impact|emerge|dive|crash/i;
const RUDJA_FLURRY_RX = /flurry/i;

const POE2_ZERO_BOUNDS_HAZARDS = [
  { re: /xbow_marker\.ao/i, radius: 170, sev: 2, tag: 'DETONATE' },
  {
    re: /monster_mods\/(?:fire|ice|lightning|cold|chaos)\/explode_on_death\/ao\/(?:fire|ice|lightning|cold|chaos)_beacons\.ao/i,
    radius: Math.round(20 * G2W),
    sev: 2,
    tag: 'DETONATE',
    delayMs: 3750,
  },
  { re: /ice_pepperoni_01\.ao|BaronCorruptWolfFormIcicle/i, radius: 120, sev: 1, tag: 'SLAM' },
  { re: /necromancer_stormcall_idle\.ao|StormcallArenaMarker/i, radius: 150, sev: 2, tag: 'DETONATE' },
  { re: /BoneCultist_NecromancerBossSoulOrb|MastodonNecroBossBall/i, radius: 350, sev: 2, tag: 'NOVA' },
  { re: /seed_Thorn|BloomPod|SporePod/i, radius: 150, sev: 1, tag: 'DETONATE' },
  { re: /ForsakenSon[/\\]burnt_ground\.ao/i, radius: 575, sev: 1, tag: 'GROUND' },
  { re: /VoodooKingBugRend/i, radius: 165, sev: 2, tag: 'DETONATE' },
  {
    re: /UrchinCollector_Blast_02\.ao|UrchinCollectorDelayedBlast/i,
    radius: Math.round(20 * G2W),
    sev: 2,
    tag: 'DETONATE',
  },
  {
    re: /HagDelayedBlast/i,
    radius: Math.round(27.6 * G2W),
    sev: 2,
    tag: 'DETONATE',
  },
  {
    re: /guillotine_drop_marker\.ao/i,
    radius: Math.round(18 * G2W),
    sev: 2,
    tag: 'GUILLOTINE',
    unavoidableRoll: true,
  },
];

export function matchPoe2ZeroBoundsHazard(rawPath) {
  if (typeof rawPath !== 'string' || !rawPath) return null;
  for (let i = 0; i < POE2_ZERO_BOUNDS_HAZARDS.length; i++) {
    if (POE2_ZERO_BOUNDS_HAZARDS[i].re.test(rawPath)) {
      return POE2_ZERO_BOUNDS_HAZARDS[i];
    }
  }
  return null;
}

export const WALK_EVADE_MIN_TIME_TO_HIT_MS = 600;
export const ROLL_EVADE_URGENT_TTH_MS = 450;
export const WALK_EVADE_SAFETY_LEAD_MS = 150;
export const WALK_OR_ROLL_MIN_TIME_TO_HIT_MS = 280;
export const WALK_OR_ROLL_SAFETY_LEAD_MS = 140;

export function computeDeathBeaconWalkLeadMs(radiusGrid = 20, walkSpeedCells = 35, startOffsetMs = 0) {
  const r = Number.isFinite(Number(radiusGrid)) && Number(radiusGrid) > 0 ? Number(radiusGrid) : 20;
  const spd = Number.isFinite(Number(walkSpeedCells)) && Number(walkSpeedCells) > 0 ? Number(walkSpeedCells) : 35;
  const start = Number.isFinite(Number(startOffsetMs)) ? Math.max(0, Number(startOffsetMs)) : 0;
  const travelMs = Math.ceil(((r + 3) / spd) * 1000);
  return start + travelMs + WALK_EVADE_SAFETY_LEAD_MS + ROLL_EVADE_URGENT_TTH_MS;
}

const _deathBeaconSeenAt = new Map();
const DEATH_BEACON_SEEN_MAX = 64;

export function resolveDeathBeaconEtaMs(entityId, delayMs, legacyEtaMs, now = Date.now()) {
  const legacy = Number(legacyEtaMs) || 0;
  const delay = Number(delayMs);
  const id = Number(entityId) || 0;
  if (!(delay > 0) || id <= 0) return legacy;
  let seen = _deathBeaconSeenAt.get(id);
  if (seen === undefined) {
    if (_deathBeaconSeenAt.size >= DEATH_BEACON_SEEN_MAX) {
      _deathBeaconSeenAt.delete(_deathBeaconSeenAt.keys().next().value);
    }
    seen = now;
    _deathBeaconSeenAt.set(id, seen);
  }
  const remaining = Math.max(0, delay - (now - seen));
  return Math.min(legacy, remaining);
}

export function isDeceleratingDetonator(rawPath) {
  return typeof rawPath === 'string' && rawPath.length > 0 && DECEL_DETONATOR_RX.test(rawPath);
}

export const BOUNCE_ROLL_LEAD_MS = 450;
export const BOUNCE_WALK_LEAD_MS = 700;

const BOUNCING_BOSS_PROJECTILES = Object.freeze([
  Object.freeze({
    re: /titanbossflamewalk/i,
    spell: 'MPSTitanBossFlameWalkFire',
    speedWorld: 525,
  }),
]);

export function matchBouncingBossProjectile(rawPath) {
  if (typeof rawPath !== 'string' || !rawPath) return null;
  for (let i = 0; i < BOUNCING_BOSS_PROJECTILES.length; i++) {
    if (BOUNCING_BOSS_PROJECTILES[i].re.test(rawPath)) {
      return BOUNCING_BOSS_PROJECTILES[i];
    }
  }
  return null;
}

export function computeBounceTimeScale(h) {
  if (!h || h.kind !== 'projectile') return 0;
  const spec =
    h.bounceNominalSpeed > 0 ? { speedWorld: h.bounceNominalSpeed } : matchBouncingBossProjectile(h.name || '');
  if (!spec || !(spec.speedWorld > 0)) return 0;
  if (!(Number(h.entityId) > 0) || (Number(h.sourceRarity) || 0) < RARITY_UNIQUE) return 0;
  if (h.aimedBolt || h.fanFlight) return 0;
  const speed = Math.hypot(Number(h.vx) || 0, Number(h.vy) || 0);
  if (!Number.isFinite(speed) || speed <= 0) return 0;
  return Math.max(1, spec.speedWorld / speed);
}

function _bouncingEdgeArrivalInfo(h, px, py, maxLeadMs) {
  const scale = computeBounceTimeScale(h);
  if (!(scale > 0)) return null;
  const vx = Number(h.vx) || 0;
  const vy = Number(h.vy) || 0;
  const speed = Math.hypot(vx, vy);
  if (!Number.isFinite(speed) || speed <= 0) return null;
  const sx = Number(h.startX);
  const sy = Number(h.startY);
  if (!Number.isFinite(sx) || !Number.isFinite(sy)) return null;
  const r = Math.max(0, Number(h.radius) || 30) + PLAYER_BODY_WORLD;
  const dx = px - sx;
  const dy = py - sy;
  const forward = (dx * vx + dy * vy) / speed;
  if (forward < -r) return null;
  const side = (dx * vy - dy * vx) / speed;
  if (Math.abs(side) >= r) return null;
  const leadSec = (maxLeadMs / 1000) * scale;
  const endX = sx + vx * leadSec;
  const endY = sy + vy * leadSec;
  if (!segmentIntersectsCircle(sx, sy, endX, endY, px, py, r)) return null;
  const edgeDist = Math.max(0, forward - Math.sqrt(Math.max(0, r * r - side * side)));
  const arrivalMs = (edgeDist / (speed * scale)) * 1000;
  return { scale, speed, vx, vy, side, arrivalMs };
}

export function shouldHoldBouncingBossProjectile(h, px, py, pooledHpPct = 100, hasBurstOrPanic = false) {
  if (hasBurstOrPanic) return false;
  if (!Number.isFinite(Number(pooledHpPct)) || Number(pooledHpPct) < 50) return false;
  const scale = computeBounceTimeScale(h);
  if (!(scale > 0)) return false;
  const rollInfo = _bouncingEdgeArrivalInfo(h, px, py, BOUNCE_ROLL_LEAD_MS);
  if (rollInfo && rollInfo.arrivalMs <= BOUNCE_ROLL_LEAD_MS) {
    return false;
  }
  return true;
}

export function evaluateBouncingShotWalkEgress(h, px, py, lookaheadMs = 1200) {
  if (!h || h.kind !== 'projectile' || h.seededOnly || h.measuredMotion === false || h.friendly) return null;
  const spec =
    h.bounceNominalSpeed > 0
      ? { spell: h.bounceSpell || 'BouncingShot', speedWorld: h.bounceNominalSpeed }
      : matchBouncingBossProjectile(h.name || '');
  if (!spec) return null;
  const scale = computeBounceTimeScale(h);
  if (!(scale > 0)) return null;
  const horizonMs = Math.max(100, Number(lookaheadMs) || 1200);
  const walkLeadEff = Math.min(BOUNCE_WALK_LEAD_MS * scale, horizonMs);
  if (walkLeadEff <= BOUNCE_ROLL_LEAD_MS * scale) return null;
  const info = _bouncingEdgeArrivalInfo(h, px, py, walkLeadEff / scale);
  if (!info || !(info.arrivalMs > BOUNCE_ROLL_LEAD_MS)) return null;
  const perpX = info.side >= 0 ? info.vy / info.speed : -info.vy / info.speed;
  const perpY = info.side >= 0 ? -info.vx / info.speed : info.vx / info.speed;
  return {
    dx: perpX,
    dy: perpY,
    altDx: -perpX,
    altDy: -perpY,
    arrivalMs: info.arrivalMs,
    scale: info.scale,
    spellName: spec.spell,
  };
}

const _EMPTY_ANIM_LIST = Object.freeze([]);
const _animTok = {
  hasHaste: false,
  hasOnslaught: false,
  hasChill: false,
  hasTempChains: false,
  hasHexproof: false,
  hasFreedomSlowMod: false,
  frenzyStacks: 0,
};
function inspectAnimToken(st, raw, stacksHint = 1) {
  const s = lowerCached(String(raw || ''));
  if (!s) return;
  if (!st.hasHaste && _RX_H0.test(s)) {
    st.hasHaste = true;
  }
  if (!st.hasOnslaught && s.includes('onslaught')) st.hasOnslaught = true;
  if (s.includes('frenzy')) {
    st.frenzyStacks = Math.max(st.frenzyStacks, Math.min(10, Math.max(1, Number(stacksHint) || 1)));
  }
  if (!st.hasChill && s.includes('chill')) st.hasChill = true;
  if (!st.hasTempChains && _RX_H1.test(s)) st.hasTempChains = true;
  if (!st.hasHexproof && s.includes('hexproof')) st.hasHexproof = true;
  if (!st.hasFreedomSlowMod && _RX_H2.test(s)) st.hasFreedomSlowMod = true;
}

export function deriveMonsterAnimSpeed(entity) {
  if (!entity || typeof entity !== 'object') return 1.0;
  if (readCombatStat(entity, POE2_STAT_IDS.ZERO_ACTION_SPEED) > 0) return 0.5;
  const liveActPct = readCombatStat(entity, POE2_STAT_IDS.VIRTUAL_ACTION_SPEED_PCT);
  if (liveActPct !== 0) {
    return Math.max(0.5, Math.min(3.0, 1 + liveActPct / 100));
  }
  let speed = 1.0;
  const st = _animTok;
  st.hasHaste = false;
  st.hasOnslaught = false;
  st.hasChill = false;
  st.hasTempChains = false;
  st.hasHexproof = readCombatStat(entity, POE2_STAT_IDS.HEXPROOF) > 0;
  st.hasFreedomSlowMod = false;
  st.frenzyStacks = 0;

  const buffs = Array.isArray(entity.buffs) ? entity.buffs : _EMPTY_ANIM_LIST;
  for (let i = 0; i < buffs.length; i++) {
    const b = buffs[i];
    if (typeof b === 'string') inspectAnimToken(st, b, 1);
    else if (b) inspectAnimToken(st, b.name || b.id, b.stacks ?? b.charges ?? 1);
  }
  const mods =
    typeof POE2Cache.getEntityModStrings === 'function'
      ? POE2Cache.getEntityModStrings(entity)
      : Array.isArray(entity.mods)
        ? entity.mods
        : Array.isArray(entity.affixes)
          ? entity.affixes
          : _EMPTY_ANIM_LIST;
  for (let i = 0; i < mods.length; i++) {
    const m = mods[i];
    if (typeof m === 'string') inspectAnimToken(st, m, 1);
    else if (m) inspectAnimToken(st, m.name || m.id || m.displayName, 1);
  }
  const hasHaste = st.hasHaste;
  const hasOnslaught = st.hasOnslaught;
  const hasChill = st.hasChill;
  const hasTempChains = st.hasTempChains;
  const hasHexproof = st.hasHexproof;
  const hasFreedomSlowMod = st.hasFreedomSlowMod;
  const frenzyStacks = st.frenzyStacks;

  if (hasHaste) speed *= 1.3;
  if (hasOnslaught) speed *= 1.2;
  if (frenzyStacks > 0) speed *= Math.pow(1.05, frenzyStacks);
  const rarity = getEntityRarity(entity);
  if (hasChill) {
    const statSlowRarity = readCombatStat(entity, POE2_STAT_IDS.SLOW_POTENCY_FINAL_FROM_RARITY);
    const statSlowMon = readCombatStat(entity, POE2_STAT_IDS.MONSTER_SLOW_POTENCY_FINAL);
    const rarityPot =
      statSlowRarity !== 0
        ? Math.max(0, 1 + statSlowRarity / 100)
        : rarity >= RARITY_UNIQUE
          ? 0.5
          : rarity === RARITY_RARE
            ? 0.7
            : 1.0;
    const monPot = statSlowMon !== 0 ? Math.max(0, 1 + statSlowMon / 100) : hasFreedomSlowMod ? 0.5 : 1.0;
    const effChillReduction = 0.3 * rarityPot * monPot;
    speed *= Math.max(0.5, 1 - effChillReduction);
  }
  if (hasTempChains && !hasHexproof) {
    const statCurse = readCombatStat(entity, POE2_STAT_IDS.CURSE_EFFECT_ON_SELF_FINAL_FROM_RARITY);
    const curseMult =
      statCurse !== 0
        ? Math.max(0, 1 + statCurse / 100)
        : rarity >= RARITY_UNIQUE
          ? 0.5
          : rarity === RARITY_RARE
            ? 0.7
            : rarity === 1
              ? 0.85
              : 1.0;
    speed *= Math.max(0.5, 1 - 0.25 * curseMult);
  }
  return Math.max(0.5, Math.min(3.0, speed));
}

const RARE_ON_DEATH_GROUND_MOD_RX =
  /Monster(?:(?:Burning|Chilled|Shocked)Ground(?:OnDeath|Trail)\d*|Ground(?:Fire|Ice)OnDeath1?|FireGroundTrail1?|IceGroundTrail1?|LightningGroundTrail1?|CausticGroundTrail1?)|(?:burning|chilled|shocked)_ground_(?:on_death|trail)/i;

function matchRareOnDeathGroundRule(e) {
  if (!e || getEntityRarity(e) < RARITY_RARE) return null;
  const mods =
    typeof POE2Cache.getEntityModStrings === 'function'
      ? POE2Cache.getEntityModStrings(e)
      : Array.isArray(e.mods)
        ? e.mods
        : Array.isArray(e.affixes)
          ? e.affixes
          : [];
  for (let i = 0; i < mods.length; i++) {
    const m = mods[i];
    const s = typeof m === 'string' ? m : String(m?.name || m?.id || m?.displayName || '');
    if (!s || !RARE_ON_DEATH_GROUND_MOD_RX.test(s)) continue;
    const isTrail = _RX_H3.test(s);
    const isBurning = _RX_H4.test(s);
    return {
      skill: isTrail
        ? 'GroundTrailOnDeath'
        : isBurning
          ? 'IgnitedGroundOnDeath'
          : _RX_H5.test(s)
            ? 'ShockedGroundOnDeath'
            : 'ChilledGroundOnDeath',
      radiusG: isTrail ? 7.36 : 14.7,
      durationMs: isTrail ? 4000 : 6000,
      sev: isBurning && !isTrail ? 2 : 1,
    };
  }
  return null;
}

function isEntityVolatileCandidate(e) {
  if (!e) return false;
  if (matchOnDeathExploderRule(e)) return true;
  if (getEntityRarity(e) < RARITY_RARE) return false;
  const hay = `${e.name || ''} ${e.renderName || ''} ${e.baseEntityPath || ''} ${e.path || ''}`;
  if (VOLATILE_MOD_RX.test(hay)) return true;
  const mods =
    typeof POE2Cache.getEntityModStrings === 'function'
      ? POE2Cache.getEntityModStrings(e)
      : Array.isArray(e.mods)
        ? e.mods
        : Array.isArray(e.affixes)
          ? e.affixes
          : [];
  for (let i = 0; i < mods.length; i++) {
    const m = mods[i];
    const s = typeof m === 'string' ? m : String(m?.name || m?.id || m?.displayName || '');
    if (s && VOLATILE_MOD_RX.test(s)) return true;
  }
  return false;
}

const _volatileSeenIds = new Set();

function _recordVolatileWatch(e, ewx, ewy, deathRule, now) {
  _volatileSeenIds.add(e.id);
  const radiusW = deathRule ? deathRule.radiusG * G2W + PLAYER_TARGETING_WORLD : 135;
  const durationMs = deathRule && 'durationMs' in deathRule ? deathRule.durationMs : 4000;
  const existing = _volatileWatchMap.get(e.id);
  if (existing) {
    existing.wx = ewx;
    existing.wy = ewy;
    existing.radiusW = radiusW;
    existing.durationMs = durationMs;
    existing.seenAt = now;
    return;
  }
  if (_volatileWatchMap.size >= 64) {
    const oldestKey = _volatileWatchMap.keys().next().value;
    if (oldestKey !== undefined) _volatileWatchMap.delete(oldestKey);
  }
  _volatileWatchMap.set(e.id, {
    wx: ewx,
    wy: ewy,
    radiusW,
    durationMs,
    name: String(deathRule?.skill || e.renderName || e.name || 'VolatileCorpse'),
    rarity: getEntityRarity(e),
    seenAt: now,
  });
}

const _volatileArmedIds = new Set();
const VOLATILE_ARMED_MAX = 256;

function _armVolatileDeath(id, wx, wy, radiusW, durationMs, name, rarity, now) {
  if (_volatileDeathMap.has(id) || _volatileArmedIds.has(id)) return;
  if (_volatileArmedIds.size >= VOLATILE_ARMED_MAX) _volatileArmedIds.delete(_volatileArmedIds.values().next().value);
  _volatileArmedIds.add(id);
  if (_volatileDeathMap.size >= 64) {
    const oldestKey = _volatileDeathMap.keys().next().value;
    if (oldestKey !== undefined) _volatileDeathMap.delete(oldestKey);
  }
  const dur = durationMs || 4000;
  _volatileDeathMap.set(id, {
    wx,
    wy,
    radiusW: radiusW || 135,
    exp: now + dur,
    totalDurMs: dur,
    name,
    rarity,
  });
}

export function updateVolatileDeathTracker(entities, now, out) {
  _volatileSeenIds.clear();
  if (Array.isArray(entities)) {
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      if (!e || !e.id || e.isLocalPlayer || isExplicitlyFriendlyToPlayer(e, null)) continue;
      const ewx = Number.isFinite(e.worldX) ? e.worldX : Number.isFinite(e.gridX) ? e.gridX * G2W : NaN;
      const ewy = Number.isFinite(e.worldY) ? e.worldY : Number.isFinite(e.gridY) ? e.gridY * G2W : NaN;
      if (!Number.isFinite(ewx) || !Number.isFinite(ewy)) continue;
      const dead = isDeadOrZeroHpActor(e);
      const deathRule = matchOnDeathExploderRule(e) || matchRareOnDeathGroundRule(e);
      if (!dead && (deathRule || isEntityVolatileCandidate(e))) {
        _recordVolatileWatch(e, ewx, ewy, deathRule, now);
      } else if (dead && (_volatileWatchMap.has(e.id) || deathRule || isEntityVolatileCandidate(e))) {
        const watched = _volatileWatchMap.get(e.id);
        _volatileWatchMap.delete(e.id);
        const radiusW = deathRule ? deathRule.radiusG * G2W + PLAYER_TARGETING_WORLD : watched?.radiusW || 135;
        const expMs =
          (deathRule && 'durationMs' in deathRule ? deathRule.durationMs : 0) || watched?.durationMs || 4000;
        const name = String(deathRule?.skill || watched?.name || e.renderName || e.name || 'VolatileDeath');
        _armVolatileDeath(e.id, ewx, ewy, radiusW, expMs, name, getEntityRarity(e), now);
      }
    }
  }
  for (const [id, w] of _volatileWatchMap) {
    if (_volatileSeenIds.has(id)) continue;
    _volatileWatchMap.delete(id);
    if (now - w.seenAt <= 2500) {
      _armVolatileDeath(id, w.wx, w.wy, w.radiusW, w.durationMs, w.name, w.rarity, now);
    }
  }
  for (const [id, d] of _volatileDeathMap) {
    if (now >= d.exp) {
      _volatileDeathMap.delete(id);
      continue;
    }
    if (Array.isArray(out)) {
      out.push({
        kind: 'ground',
        tag: 'DETONATE',
        impactX: d.wx,
        impactY: d.wy,
        radius: d.radiusW || 135,
        etaMs: Math.max(0, d.exp - now),
        totalDurMs: d.totalDurMs || 4000,
        score: 14,
        sev: 2,
        name: `volatile:${d.name}`,
        sourceRarity: d.rarity || RARITY_RARE,
        entityId: id,
      });
    }
  }
  return _volatileDeathMap.size;
}

function _hasGridLineOfSight(walkFn, x0, y0, x1, y1) {
  if (typeof walkFn !== 'function') return true;
  let cx = Math.floor(x0);
  let cy = Math.floor(y0);
  const tx = Math.floor(x1);
  const ty = Math.floor(y1);
  const dx = Math.abs(tx - cx);
  const dy = Math.abs(ty - cy);
  const sx = cx < tx ? 1 : -1;
  const sy = cy < ty ? 1 : -1;
  let err = dx - dy;
  let steps = Math.min(96, dx + dy);
  while (steps-- > 0) {
    if (cx === tx && cy === ty) return true;
    const e2 = err * 2;
    if (e2 > -dy) {
      err -= dy;
      cx += sx;
    }
    if (e2 < dx) {
      err += dx;
      cy += sy;
    }
    if (!walkFn(cx, cy)) return false;
  }
  return true;
}

export function detectBoneWallTrap(entities, player, walkFn = null) {
  if (!Array.isArray(entities) || !player) {
    return { trapped: false, segments: [], targetSegment: null, gapAngleRad: null, centerWx: NaN, centerWy: NaN };
  }
  const px = Number.isFinite(player.worldX) ? player.worldX : Number.isFinite(player.gridX) ? player.gridX * G2W : NaN;
  const py = Number.isFinite(player.worldY) ? player.worldY : Number.isFinite(player.gridY) ? player.gridY * G2W : NaN;
  if (!Number.isFinite(px) || !Number.isFinite(py)) {
    return { trapped: false, segments: [], targetSegment: null, gapAngleRad: null, centerWx: NaN, centerWy: NaN };
  }
  const segments = [];
  let loX = Infinity;
  let loY = Infinity;
  let hiX = -Infinity;
  let hiY = -Infinity;
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!e || isDeadOrZeroHpActor(e)) continue;
    const hay = `${e.baseEntityPath || ''} ${e.path || ''} ${e.name || ''}`;
    if (!isPassiveBoneWallEntity(e) && !BONE_WALL_RX.test(hay)) continue;
    const ewx = Number.isFinite(e.worldX) ? e.worldX : Number.isFinite(e.gridX) ? e.gridX * G2W : NaN;
    const ewy = Number.isFinite(e.worldY) ? e.worldY : Number.isFinite(e.gridY) ? e.gridY * G2W : NaN;
    if (!Number.isFinite(ewx) || !Number.isFinite(ewy)) continue;
    const d = Math.hypot(ewx - px, ewy - py);
    if (d > 420) continue;
    if (ewx < loX) loX = ewx;
    if (ewx > hiX) hiX = ewx;
    if (ewy < loY) loY = ewy;
    if (ewy > hiY) hiY = ewy;
    const curHp = Number.isFinite(e.healthCurrent)
      ? e.healthCurrent
      : Number.isFinite(e.healthMax)
        ? e.healthMax
        : Infinity;
    const maxHp =
      Number.isFinite(e.healthMax) && e.healthMax > 0 ? e.healthMax : curHp > 0 && Number.isFinite(curHp) ? curHp : 1;
    segments.push({
      entity: e,
      wx: ewx,
      wy: ewy,
      dist: d,
      ang: Math.atan2(ewy - py, ewx - px),
      hp: curHp,
      hpFrac: Number.isFinite(curHp) && maxHp > 0 ? Math.max(0, Math.min(1, curHp / maxHp)) : 1,
    });
  }
  if (segments.length < 6) {
    return { trapped: false, segments: [], targetSegment: null, gapAngleRad: null, centerWx: NaN, centerWy: NaN };
  }
  const centerWx = (loX + hiX) * 0.5;
  const centerWy = (loY + hiY) * 0.5;
  const cageRadiusW = Math.max(26 * G2W, Math.hypot(hiX - loX, hiY - loY) * 0.5);
  segments.sort((a, b) => a.ang - b.ang);
  let maxGap = -1;
  let gapAngleRad = 0;
  for (let i = 0; i < segments.length; i++) {
    const cur = segments[i];
    const nxt = segments[(i + 1) % segments.length];
    let gap = nxt.ang - cur.ang;
    if (i === segments.length - 1) gap += TWO_PI;
    if (gap > maxGap) {
      maxGap = gap;
      gapAngleRad = cur.ang + gap * 0.5;
    }
  }

  const probeWalk =
    typeof walkFn === 'function'
      ? walkFn
      : typeof POE2Cache?.isWalkableCached === 'function'
        ? (gx, gy) => POE2Cache.isWalkableCached(gx, gy)
        : null;
  const pgx = px / G2W;
  const pgy = py / G2W;
  const cgx = centerWx / G2W;
  const cgy = centerWy / G2W;
  const outReachG = cageRadiusW / G2W + 10;

  let bestTarget = segments[0];
  let bestScore = Infinity;
  let bestOutwardClear = true;
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    if (s.entity.isTargetable === false || s.entity.cannotBeDamaged === true || s.entity.cannotDie === true) continue;
    const sgx = s.wx / G2W;
    const sgy = s.wy / G2W;
    let cost = s.dist / G2W + 12 * s.hpFrac;
    let outwardClear = true;
    if (probeWalk) {
      const dx = sgx - cgx;
      const dy = sgy - cgy;
      const rad = Math.max(1, Math.hypot(dx, dy));
      const outX = cgx + (dx / rad) * outReachG;
      const outY = cgy + (dy / rad) * outReachG;
      if (!_hasGridLineOfSight(probeWalk, pgx, pgy, sgx, sgy)) cost += 80;
      if (!_hasGridLineOfSight(probeWalk, sgx, sgy, outX, outY)) {
        cost += 55;
        outwardClear = false;
      }
    }
    if (cost < bestScore) {
      bestScore = cost;
      bestTarget = s;
      bestOutwardClear = outwardClear;
    }
  }
  return {
    trapped: true,
    segments,
    targetSegment: bestTarget.entity,
    gapAngleRad,
    centerWx,
    centerWy,
    cageRadiusW,
    outwardClear: bestOutwardClear,
  };
}

export function shouldWalkOutInsteadOfRoll(distToExitWorld, etaMs, playerSpeedWps = 380) {
  const dist = Number(distToExitWorld);
  const eta = Number(etaMs);
  if (!Number.isFinite(dist) || !Number.isFinite(eta) || dist <= 0 || eta <= WALK_OR_ROLL_MIN_TIME_TO_HIT_MS) {
    return false;
  }
  const spd = Math.max(180, Number(playerSpeedWps) || 380);
  const walkMs = (dist / spd) * 1000;
  return walkMs <= eta - WALK_OR_ROLL_SAFETY_LEAD_MS;
}

export function entersPackOnRoll(px, py, landWx, landWy, enemies, radiusW = 140) {
  if (!Array.isArray(enemies) || enemies.length < 3) return false;
  let closeLand = 0;
  let newlyClose = 0;
  for (let i = 0; i < enemies.length; i++) {
    const en = enemies[i];
    if (!en || !Number.isFinite(en.wx) || !Number.isFinite(en.wy)) continue;
    const dLand = Math.hypot(en.wx - landWx, en.wy - landWy);
    if (dLand <= radiusW) {
      closeLand++;
      if (Math.hypot(en.wx - px, en.wy - py) > radiusW * 1.15) newlyClose++;
    }
  }
  return closeLand >= 3 && newlyClose >= 2;
}

export function crossesClosePack(px, py, landWx, landWy, enemies, corridorW = 90) {
  if (!Array.isArray(enemies) || enemies.length < 2) return false;
  let hits = 0;
  for (let i = 0; i < enemies.length; i++) {
    const en = enemies[i];
    if (!en || !Number.isFinite(en.wx) || !Number.isFinite(en.wy)) continue;
    const r = Math.max(corridorW, (Number(en.radius) || 30) + 25);
    if (segmentIntersectsCircle(px, py, landWx, landWy, en.wx, en.wy, r)) {
      hits++;
      if (hits >= 2) return true;
    }
  }
  return false;
}

function resolveEffectiveRollDistGrid(player) {
  const baseCfg = CFG.estimatedRollDist || AUTO_DODGE_DEFAULTS.estimatedRollDist;
  const statMap = typeof POE2Cache.getStatMap === 'function' ? POE2Cache.getStatMap() : null;
  return computeLiveRollDistanceCells(player, statMap, baseCfg);
}

export function projectileMeritsEvasion(h, pooledHpPct = 100, bossEngaged = false, sprintVulnerable = false) {
  if (!h) return false;
  if (
    sprintVulnerable ||
    bossEngaged ||
    (Number(h.sourceRarity) || 0) >= RARITY_UNIQUE ||
    h.tag === 'SEEK' ||
    h.sev === 2
  ) {
    return true;
  }
  const hp = Number.isFinite(Number(pooledHpPct)) ? Number(pooledHpPct) : 100;
  const eta = Number.isFinite(Number(h.etaMs)) ? Number(h.etaMs) : 9999;
  return hp < 35 && eta <= 450;
}

const HAZARD_REGISTRY_HOLD_MS = 700;
function publishHazardsToRegistry(hazards, now) {
  for (let i = 0; i < hazards.length; i++) {
    const h = hazards[i];
    if (!h || h.kind === 'projectile' || !Number.isFinite(h.impactX) || !Number.isFinite(h.impactY)) continue;
    const radW = Number(h.radius) || 0;
    if (radW <= 0) continue;
    const eta = Math.max(0, Number(h.etaMs) || 0);
    publishHazard(
      h.impactX / G2W,
      h.impactY / G2W,
      radW / G2W,
      now + eta + HAZARD_REGISTRY_HOLD_MS,
      h.sev || (h.kind === 'boss_telegraph' ? 2 : 1),
      h.kind || 'ground',
      now
    );
  }
}

export function getActiveHazardCircles(outBuf = null) {
  const buf = Array.isArray(outBuf) ? outBuf : _activeHazardCirclesBuf;
  const now = Date.now();
  if (now - _lastHazardsAt > 1500 || !Array.isArray(lastHazards) || lastHazards.length === 0) {
    buf.length = 0;
    return buf;
  }
  let write = 0;
  for (let i = 0; i < lastHazards.length; i++) {
    const h = lastHazards[i];
    if (!h || h.kind === 'projectile' || !Number.isFinite(h.impactX) || !Number.isFinite(h.impactY)) continue;
    const radW = Number(h.radius) || 0;
    if (radW <= 0) continue;
    const gx = h.impactX / G2W;
    const gy = h.impactY / G2W;
    const rg = radW / G2W;
    const sev = h.sev || (h.kind === 'boss_telegraph' ? 2 : 1);
    if (write < buf.length && buf[write]) {
      buf[write].x = gx;
      buf[write].y = gy;
      buf[write].r = rg;
      buf[write].sev = sev;
    } else {
      buf[write] = { x: gx, y: gy, r: rg, sev };
    }
    write++;
  }
  buf.length = write;
  return buf;
}

export function getActiveBossCones(outBuf = null) {
  const buf = Array.isArray(outBuf) ? outBuf : _activeBossConesBuf;
  const now = Date.now();
  if (now - _lastHazardsAt > 1500 || !Array.isArray(lastHazards) || lastHazards.length === 0) {
    buf.length = 0;
    return buf;
  }
  let write = 0;
  for (let i = 0; i < lastHazards.length; i++) {
    const h = lastHazards[i];
    if (
      !h ||
      h.coneOriginX === undefined ||
      !Number.isFinite(h.coneOriginX) ||
      !Number.isFinite(h.coneOriginY) ||
      !Number.isFinite(h.coneDirX) ||
      !Number.isFinite(h.coneDirY) ||
      !Number.isFinite(h.coneHalfAngle)
    ) {
      continue;
    }
    if (h.kind !== 'boss_telegraph' && (h.sourceRarity || 0) < RARITY_UNIQUE) continue;
    const radW = Number(h.radius) || 0;
    if (radW <= 0) continue;
    const ox = h.coneOriginX / G2W;
    const oy = h.coneOriginY / G2W;
    const r = radW / G2W;
    if (write < buf.length && buf[write]) {
      buf[write].ox = ox;
      buf[write].oy = oy;
      buf[write].dx = h.coneDirX;
      buf[write].dy = h.coneDirY;
      buf[write].r = r;
      buf[write].halfAngle = h.coneHalfAngle;
    } else {
      buf[write] = { ox, oy, dx: h.coneDirX, dy: h.coneDirY, r, halfAngle: h.coneHalfAngle };
    }
    write++;
  }
  buf.length = write;
  return buf;
}

let _lastScannedEntities = null;

function dist2d(ax, ay, bx, by) {
  const dx = ax - bx;
  const dy = ay - by;
  return Math.sqrt(dx * dx + dy * dy);
}

function logMsg(msg) {
  const fn = typeof CFG.log === 'function' ? CFG.log : console.log;
  fn(msg);
}

function computeGuardedHpPct(player) {
  if (!player) return 100;
  try {
    const vitals = computeEffectiveVitals(POE2Cache.getRawPOE2(), player, null, POE2Cache);
    if (vitals && vitals.vitalsValid && Number.isFinite(vitals.guardedEhpPct)) {
      return Math.max(0, Math.min(100, vitals.guardedEhpPct));
    }
  } catch (_) {}
  const hpCur = Math.max(0, Number(player.healthCurrent) || 0);
  const hpMax = Math.max(0, Number(player.healthMax) || 0);
  const esCur = Math.max(0, Number(player.esCurrent) || 0);
  const esMax = Math.max(0, Number(player.esMax) || 0);
  if (hpMax === 1 && esMax > 0) return Math.max(0, Math.min(100, (esCur / esMax) * 100));
  const pooledMax = hpMax + esMax;
  const pooledPct = pooledMax > 0 ? ((hpCur + esCur) / pooledMax) * 100 : 100;
  if (hpMax > 1 && esMax > 0) {
    return Math.max(0, Math.min(100, Math.min(pooledPct, (hpCur / hpMax) * 100)));
  }
  return Math.max(0, Math.min(100, pooledPct));
}

function animIsAdvancing(id, dur, prog) {
  const now = Date.now();
  const prev = _animAdv.get(id);
  if (!prev) {
    for (const [k, v] of _animAdv) if (now - v.seen > ANIM_ADV_PRUNE_MS) _animAdv.delete(k);
    _animAdv.set(id, { dur, prog, at: now, seen: now });
    return true;
  }
  prev.seen = now;
  if (prev.dur !== dur || Math.abs(prog - prev.prog) >= ANIM_ADV_EPS) {
    prev.dur = dur;
    prev.prog = prog;
    prev.at = now;
    return true;
  }
  return now - prev.at < ANIM_ADV_WINDOW_MS;
}

function getMonotonicAnimCastKey(entityId, anm, aprog, adur, now) {
  const key = `${entityId}|${anm}`;
  let st = _animCastTrack.get(key);
  if (!st) {
    if (_animCastTrack.size > 128) _animCastTrack.clear();
    st = { seq: 1, lastProg: aprog, lastDur: adur, lastAt: now };
    _animCastTrack.set(key, st);
  } else {
    const restarted = aprog + 0.12 < st.lastProg || now - st.lastAt > Math.max(2500, adur * 1200);
    if (restarted) st.seq += 1;
    st.lastProg = aprog;
    st.lastDur = adur;
    st.lastAt = now;
  }
  return `${entityId}_anim_${anm || 'cast'}_${st.seq}`;
}

function isExplicitlyFriendlyToPlayer(ent, player) {
  if (!ent) return false;
  if (
    ent.isFriendly === true ||
    ent.isAllied === true ||
    ent.isMine === true ||
    ent.entitySubtype === 'MonsterFriendly' ||
    ent.entityType === 'MonsterFriendly'
  ) {
    return true;
  }
  if (ent.reaction === 1) return true;
  const pTeam = Number(player?.teamId) || 0;
  const eTeam = Number(ent.teamId);
  if (pTeam > 0 && Number.isFinite(eTeam) && eTeam === pTeam) return true;
  if (pTeam === 0 && eTeam === 1) return true;
  if (ent.ownerId && player?.id && ent.ownerId === player.id) return true;
  return false;
}

function resolveGroundEffectCompAddr(e) {
  if (!e || !isUserPtr(e.address)) return 0;
  const cacheKey = `${e.address}:${e.id || 0}`;
  if (_groundEffectCompCache.has(cacheKey)) return _groundEffectCompCache.get(cacheKey);
  let compAddr = 0;
  const api = POE2Cache.getRawPOE2();
  try {
    if (api) {
      compAddr = resolveComponent(api, Number(e.address), 'GroundEffect');
      if (
        !isUserPtr(compAddr) &&
        typeof api.readCString !== 'function' &&
        typeof api.dumpEntityComponents === 'function'
      ) {
        const dumped = api.dumpEntityComponents(Number(e.address));
        if (dumped && typeof dumped === 'object' && isUserPtr(dumped.GroundEffect)) {
          compAddr = Number(dumped.GroundEffect);
        }
      }
    }
  } catch (_) {
    compAddr = 0;
  }
  if (!isUserPtr(compAddr)) compAddr = 0;
  if (_groundEffectCompCache.size > 4096) _groundEffectCompCache.clear();
  _groundEffectCompCache.set(cacheKey, compAddr);
  return compAddr;
}

function readGroundEffectState(e) {
  if (!e) return null;
  if (typeof e.groundEffectState === 'number') return e.groundEffectState;
  const rawApi = POE2Cache.getRawPOE2();
  if (!rawApi || POE2Cache.inLoadingTransition || !isInGameMemorySafe(rawApi)) return null;
  const addr = isUserPtr(e.groundEffectAddress) ? e.groundEffectAddress : resolveGroundEffectCompAddr(e);
  return isUserPtr(addr) ? ru32(rawApi, addr + OFFSETS.GROUND_EFFECT.State) : null;
}

function _selfAttached(id, name, hwx, hwy, pwx, pwy, now) {
  if (!SELF_EFFECT_ON || !id) return false;
  const s = _selfFx.get(id);
  if (!s) {
    if (_selfFx.size > 512) _selfFx.clear();
    _selfFx.set(id, { hx: hwx, hy: hwy, px: pwx, py: pwy, at: now, n: 0, attached: false, logged: false });
    return false;
  }
  if (s.attached) return true;
  if (now - s.at < 300) return false;
  const offNow = dist2d(hwx, hwy, pwx, pwy);
  const playerMoved = dist2d(pwx, pwy, s.px, s.py);
  if (offNow < 100 && playerMoved > 70) s.n++;
  else if (offNow >= 160) s.n = 0;
  s.hx = hwx;
  s.hy = hwy;
  s.px = pwx;
  s.py = pwy;
  s.at = now;
  if (s.n >= 3) {
    s.attached = true;
    if (!s.logged) {
      s.logged = true;
      logMsg('[AutoDodge] self-attached effect: ' + name + ' follows the player -> not a hazard');
    }
    return true;
  }
  return false;
}

function _habitMuted(id, name, outside, hpFrac, now) {
  if (!HAZARD_HABIT_ON || !id) return false;
  let h = _hazHabit.get(id);
  if (!h) {
    if (_hazHabit.size > 512) _hazHabit.clear();
    h = { firstAt: now, hpPeak: hpFrac, muteUntil: 0, logged: false };
    _hazHabit.set(id, h);
  }
  if (hpFrac > h.hpPeak) h.hpPeak = hpFrac;
  if (hpFrac < h.hpPeak - 0.05) {
    _hazHabit.clear();
    return false;
  }
  if (!outside) {
    h.muteUntil = 0;
    return false;
  }
  if (now < h.muteUntil) return true;
  if (now - h.firstAt > 20000) {
    h.muteUntil = now + 60000;
    if (!h.logged) {
      h.logged = true;
      logMsg('[AutoDodge] habituated: ' + name + ' (static 20s, no damage) -> ignoring while outside its radius');
    }
    return true;
  }
  return false;
}

let _dangerMod = null;
let _dangerLoading = false;
const _dangerChecked = new Set();
const DANGER_CHECKED_CAP = 2048;

export function noteUnclassifiedDanger(rawPath) {
  if (!rawPath || _dangerChecked.has(rawPath)) return false;
  if (!_dangerMod) {
    if (!_dangerLoading) {
      _dangerLoading = true;
      import('./generated/sx_danger.js')
        .then((m) => {
          _dangerMod = m;
        })
        .catch(() => {
          _dangerMod = null;
        });
    }
    return false;
  }
  if (_dangerChecked.size >= DANGER_CHECKED_CAP) return false;
  _dangerChecked.add(rawPath);
  const base = String(rawPath).split('@')[0];
  const aoPath = /\.ao$/i.test(base) ? base : base + '.ao';
  let kind = _dangerMod.groundEffectKind(aoPath);
  if (kind) {
    const gc = classifyGroundEffect(kind);
    if (gc && gc.isBenign) kind = '';
  }
  const skills = kind ? null : _dangerMod.markerSkills(aoPath);
  const contactMs = _dangerMod.effectContactMs(aoPath);
  if (!kind && !(skills && skills.length > 0) && !contactMs) return false;
  logMsg(
    '[DangerShadow] unclassified ' +
      (kind ? 'ground=' + kind : skills && skills.length ? 'marker=' + skills.slice(0, 3).join('|') : 'contact') +
      (contactMs ? ' contactMs=' + contactMs : '') +
      ' path=' +
      rawPath
  );
  return true;
}

export function releaseDangerShadow() {
  if (_dangerMod && typeof _dangerMod.releaseDanger === 'function') _dangerMod.releaseDanger();
  _dangerMod = null;
  _dangerLoading = false;
  _dangerChecked.clear();
}

onSessionReset(releaseDangerShadow);

export function classifyGroundPath(path) {
  if (!path) return 0;
  for (let i = 0; i < GROUND_CLASS_TABLE.length; i++) {
    if (GROUND_CLASS_TABLE[i].re.test(path)) return GROUND_CLASS_TABLE[i];
  }
  return 0;
}

const ENCOUNTER_HAZARD_DAEMON_RX =
  /ReaperBoss[/\\]Objects[/\\]DarknessDaemon|BitterGuyWifeChasingDaemon|DeliriumSkillDaemonMonster/i;

export function isEncounterHazardDaemon(rawPath) {
  return typeof rawPath === 'string' && rawPath.length > 0 && ENCOUNTER_HAZARD_DAEMON_RX.test(rawPath);
}

function _ownerHardCCd(entityId, entitiesOverride = null) {
  if (!entityId) return false;
  const now = Date.now();
  const c = _ccVerdicts.get(entityId);
  if (c && now - c.at < CC_BUFF_TTL_MS) return c.cc;
  let cc = false;
  try {
    const list = Array.isArray(entitiesOverride)
      ? entitiesOverride
      : Array.isArray(_lastScannedEntities)
        ? _lastScannedEntities
        : POE2Cache.getSharedEntities();
    if (list) {
      for (let i = 0; i < list.length; i++) {
        const se = list[i];
        if (!se || (se.id || 0) !== entityId) continue;
        if (se.buffs) {
          for (let j = 0; j < se.buffs.length; j++) {
            if (isHardCCBuff(se.buffs[j] && se.buffs[j].name)) {
              cc = true;
              break;
            }
          }
        }
        break;
      }
    }
  } catch (_) {
    cc = false;
  }
  if (_ccVerdicts.size > 64) {
    for (const [k, v] of _ccVerdicts) if (now - v.at > 1000) _ccVerdicts.delete(k);
  }
  _ccVerdicts.set(entityId, { at: now, cc });
  return cc;
}

function _catchallSuppressed(entityId, hazardName, entities) {
  const now = Date.now();
  const key = entityId + '|' + hazardName;
  if (CATCHALL_PROMOTE_ON && _catchallPromoted.has(key)) {
    if (CATCHALL_ROLL_CD_ON) {
      const lr = _catchallRollAt.get(key) || 0;
      if (now - lr < CATCHALL_ROLL_CD_MS) {
        _cdSuppressN++;
        _cdSuppressName = hazardName.split(':').pop();
        if (now - _cdSuppressLogAt > 10000) {
          _cdSuppressLogAt = now;
          logMsg('[AutoDodge] catchall ' + _cdSuppressName + ' on cooldown (' + _cdSuppressN + 'x suppressed)');
          _cdSuppressN = 0;
        }
        return true;
      }
    }
    return false;
  }
  if (_chHoldActive && _playerHpPct >= CATCHALL_HOLD_HP_FLOOR) {
    if (now - _chHoldLogAt > 2000) {
      _chHoldLogAt = now;
      logMsg('[AutoDodge] catchall held (channel active, hp ' + Math.round(_playerHpPct) + '%)');
    }
    return true;
  }
  const st = _catchallDodges.get(key);
  if (st && st.muteUntil > now) {
    if (_playerHpPct <= st.hpAtMute - CATCHALL_UNMUTE_HP_DROP) {
      st.muteUntil = 0;
      st.times.length = 0;
      if (CATCHALL_PROMOTE_ON && !_catchallPromoted.has(key)) {
        if (_catchallPromoted.size > 128) _catchallPromoted.clear();
        _catchallPromoted.add(key);
        logMsg('[AutoDodge] catchall ' + hazardName.split(':').pop() + ' promoted (it hit us)');
      }
      logMsg(
        '[AutoDodge] catchall ' +
          hazardName.split(':').pop() +
          ' unmuted (hp ' +
          Math.round(st.hpAtMute) +
          '% -> ' +
          Math.round(_playerHpPct) +
          '%)'
      );
    } else {
      return true;
    }
  }
  if (_ownerHardCCd(entityId, entities)) {
    if (now - _ccLogAt > 2000) {
      _ccLogAt = now;
      logMsg('[AutoDodge] catchall skipped (owner frozen/electrocuted)');
    }
    return true;
  }
  return false;
}

function _noteCatchallDodge(h, now) {
  if (h.kind !== 'boss_telegraph' || !h.name || h.name.indexOf('~catchall') < 0) return;
  const k = (h.entityId || 0) + '|' + h.name;
  if (CATCHALL_ROLL_CD_ON) {
    _catchallRollAt.set(k, now);
    if (_catchallRollAt.size > 128) {
      for (const [rk, rv] of _catchallRollAt) if (now - rv > 30000) _catchallRollAt.delete(rk);
    }
  }
  if (CATCHALL_PROMOTE_ON && _catchallPromoted.has(k)) return;
  let st = _catchallDodges.get(k);
  if (!st) {
    if (_catchallDodges.size > 128) {
      for (const [dk, dv] of _catchallDodges) {
        if (dv.muteUntil < now && (!dv.times.length || now - dv.times[dv.times.length - 1] > 30000)) {
          _catchallDodges.delete(dk);
        }
      }
    }
    st = { times: [], muteUntil: 0, hpAtMute: 100 };
    _catchallDodges.set(k, st);
  }
  while (st.times.length && now - st.times[0] > CATCHALL_BUDGET_WINDOW_MS) st.times.shift();
  st.times.push(now);
  if (st.times.length >= CATCHALL_BUDGET_N && st.muteUntil <= now) {
    const muteMs =
      CATCHALL_PROMOTE_ON && (h.sourceRarity || 0) >= RARITY_UNIQUE ? CATCHALL_MUTE_BOSS_MS : CATCHALL_MUTE_MS;
    st.muteUntil = now + muteMs;
    st.hpAtMute = _playerHpPct;
    logMsg(
      '[AutoDodge] catchall ' +
        h.name.split(':').pop() +
        ' x' +
        st.times.length +
        ' in 10s -> muted ' +
        muteMs / 1000 +
        's'
    );
  }
}

const _parsedListCache = new Map();
const _EMPTY_LIST = Object.freeze([]);
function parseList(text) {
  if (!text) return _EMPTY_LIST;
  const key = String(text);
  const cached = _parsedListCache.get(key);
  if (cached) return cached;
  const out = key
    .split(_RX_H6)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length > 0);
  if (_parsedListCache.size > 64) _parsedListCache.clear();
  _parsedListCache.set(key, out);
  return out;
}

function nameMatches(name, list) {
  if (!name || !list || !list.length) return false;
  const lower = lowerCached(name);
  for (let i = 0; i < list.length; i++) {
    if (lower.includes(list[i])) return true;
  }
  return false;
}

function isLocomotionActionName(skillName) {
  const s = (skillName || '').toLowerCase();
  if (!s) return true;
  return (
    s === 'move' ||
    s === 'movedaemon' ||
    s === 'walk' ||
    s === 'run' ||
    s === 'idle' ||
    s.includes('flee') ||
    s.includes('face') ||
    s.includes('turn')
  );
}

function hasEntityActor(e) {
  return Boolean(e && (e.hasActor || isUserPtr(e.actorComponentPtr)));
}

function isProjectileEntity(e) {
  const p = lowerCached(e.baseEntityPath || e.path || e.name || '');
  const n = lowerCached(e.name || '');
  for (let i = 0; i < PROJECTILE_KEYWORDS.length; i++) {
    const kw = PROJECTILE_KEYWORDS[i];
    if (p.indexOf(kw) >= 0 || n.indexOf(kw) >= 0) return true;
  }
  const hasLife = (Number(e.healthMax) || 0) > 0 || e.isAlive !== undefined;
  const isPlayer = e.entityType === 'Player' || Boolean(e.playerName);
  if (!hasLife && !hasEntityActor(e) && !isPlayer) {
    const bx = e.boundsX || 0;
    const by = e.boundsY || 0;
    if (bx > 0 && bx < 60 && by > 0 && by < 60 && p.indexOf('metadata/effects') >= 0) return true;
  }
  return false;
}

function getEntityRarity(e) {
  if (typeof e.rarity === 'number') return e.rarity;
  const sub = (e.entitySubtype || '').toString();
  if (sub.includes('Unique')) return RARITY_UNIQUE;
  if (sub.includes('Rare')) return RARITY_RARE;
  if (sub.includes('Magic')) return RARITY_MAGIC;
  return RARITY_NORMAL;
}

function meleeReachWorld(e, aoe) {
  const boundsR = Math.max(e.boundsX || 0, e.boundsY || 0);
  const scaled = boundsR * (CFG.slamBoundsK || 2.0) + (CFG.slamBoundsFloorWorld || 60);
  const r = Math.max(
    e.actionSkillRange > 0 ? e.actionSkillRange * G2W : 0,
    aoe || 0,
    scaled,
    CFG.slamBaseReachWorld || 150
  );
  return Math.min(r, CFG.meleeReachCapWorld || 900);
}

function resolveBeamHalfWidth(skillName, e) {
  const name = String(skillName || e.name || '');
  for (let i = 0; i < BEAM_HALF_WIDTH_RULES.length; i++) {
    if (BEAM_HALF_WIDTH_RULES[i].re.test(name)) {
      return Math.max(BEAM_HALF_WIDTH_RULES[i].halfWidth, Math.min(180, Math.max(e.boundsX || 0, e.boundsY || 0)));
    }
  }
  const boundsR = Math.max(e.boundsX || 0, e.boundsY || 0);
  return Math.max(45, Math.min(180, boundsR > 0 ? boundsR : 70));
}

function resolveDonutInnerSafeRadius(skillName, effectiveRadius, e) {
  if (!(effectiveRadius >= 160)) return 0;
  const name = String(skillName || e.baseEntityPath || e.name || '');
  for (let i = 0; i < DONUT_INNER_SAFE_RULES.length; i++) {
    if (DONUT_INNER_SAFE_RULES[i].re.test(name)) {
      const inner = effectiveRadius * DONUT_INNER_SAFE_RULES[i].ratio;
      return inner > 30 && inner < effectiveRadius * 0.85 ? inner : 0;
    }
  }
  return 0;
}

function normalizeSkillWeaponSet(rawWs) {
  const n = Number(rawWs);
  if (!Number.isFinite(n) || n <= 0) return 0;
  if (n === 0x40) return 1;
  if (n === 0x41) return 2;
  return n;
}

function isHostAllFalseReadinessList(list) {
  if (!Array.isArray(list) || list.length === 0) return false;
  let validSkills = 0;
  for (let i = 0; i < list.length; i++) {
    const s0 = list[i];
    if (!s0) continue;
    validSkills++;
    if (s0.canUse !== false || s0.isReady !== false) return false;
  }
  return validSkills > 0;
}

function adaptNativeBlinkEntry(ns, ignoreHostFalseFlags = false) {
  if (!ns) return null;
  const pd = Number(ns.packetData);
  const rawMarker = Number.isFinite(pd) && pd > 0 ? (pd >>> 24) & 0xff : Number(ns.typeMarker ?? 0x86) & 0xff;
  const marker = rawMarker === 0x85 ? 0x86 : rawMarker || 0x86;
  const slot = Number.isFinite(pd) && pd > 0 ? (pd >>> 16) & 0xff : Number(ns.skillSlot ?? ns.slot ?? 0) & 0xff;
  const b2 = Number.isFinite(pd) && pd > 0 ? (pd >>> 8) & 0xff : 0x00;
  const normWs = normalizeSkillWeaponSet(ns.weaponSet);
  const ws = normWs === 2 ? 2 : 1;
  const b3 = Number.isFinite(pd) && pd > 0 ? pd & 0xff : 0x40 | ((ws - 1) & 1);
  return {
    skillName: ns.name || 'Blink',
    resolvedName: ns.name || 'Blink',
    skillSlot: slot,
    slot,
    typeId: Number(ns.typeId) || 0,
    weaponSet: ws,
    packetData: pd,
    packetBytes: [marker, slot, b2, b3],
    isReady: ignoreHostFalseFlags ? true : ns.isReady,
    canUse: ignoreHostFalseFlags ? true : ns.canUse,
    isBlocked: ns.isBlocked,
    isDisabled: ns.isDisabled,
  };
}

function detectBlinkSkill(activeWeaponIdx = 0) {
  const now = Date.now();
  const wantedWs = (activeWeaponIdx & 1) + 1;
  if (blinkSkillCache && now - blinkLastCheck < 1500 && blinkSkillCache._wantedWs === wantedWs) {
    return blinkSkillCache.skill;
  }
  blinkLastCheck = now;
  const player = POE2Cache.getLocalPlayer();
  if (!player) {
    blinkSkillCache = { _wantedWs: wantedWs, skill: null };
    return null;
  }

  let fallback = null;
  const matchFromList = (list, isNative) => {
    if (!Array.isArray(list)) return null;
    const ignoreHostFalseFlags = isHostAllFalseReadinessList(list);
    for (let i = 0; i < list.length; i++) {
      const raw = list[i];
      if (!raw) continue;
      const n = String(raw.skillName || raw.resolvedName || raw.name || raw.skillType || '').toLowerCase();
      if (!n.includes('blink')) continue;
      const skill = isNative
        ? adaptNativeBlinkEntry(raw, ignoreHostFalseFlags)
        : ignoreHostFalseFlags
          ? { ...raw, isReady: true, canUse: true }
          : raw;
      if (!skill) continue;
      const normWs = normalizeSkillWeaponSet(skill.weaponSet);
      const sws =
        normWs === 1 || normWs === 2
          ? normWs
          : Array.isArray(skill.packetBytes) && skill.packetBytes.length >= 4 && (skill.packetBytes[3] & 0xfe) === 0x40
            ? (skill.packetBytes[3] & 1) + 1
            : 1;
      if (sws === wantedWs) return skill;
      if (!fallback) fallback = skill;
    }
    return null;
  };

  const fromActive = matchFromList(player.activeSkills, false);
  if (fromActive) {
    blinkSkillCache = { _wantedWs: wantedWs, skill: fromActive };
    return fromActive;
  }

  const api = POE2Cache.getRawPOE2();
  const actorPtr = Number(player.actorComponentPtr) || 0;
  if (isUserPtr(actorPtr) && !POE2Cache.inLoadingTransition && (!api || isInGameMemorySafe(api))) {
    try {
      const nativeSkills =
        typeof POE2Cache.getActorSkills === 'function'
          ? POE2Cache.getActorSkills(actorPtr)
          : api && typeof api.getSkills === 'function'
            ? api.getSkills(actorPtr)
            : [];
      const fromNative = matchFromList(nativeSkills, true);
      if (fromNative) {
        blinkSkillCache = { _wantedWs: wantedWs, skill: fromNative };
        return fromNative;
      }
    } catch (_) {}
  }

  blinkSkillCache = { _wantedWs: wantedWs, skill: fallback };
  return fallback;
}

function readNativeBlinkReadiness(api, actorPtr, normMarker, normSlot, expectedWs) {
  if (!isUserPtr(actorPtr) || POE2Cache.inLoadingTransition || (api && !isInGameMemorySafe(api))) return null;
  try {
    const list =
      typeof POE2Cache.getActorSkills === 'function'
        ? POE2Cache.getActorSkills(actorPtr)
        : api && typeof api.getSkills === 'function'
          ? api.getSkills(actorPtr)
          : null;
    if (!Array.isArray(list)) return null;
    const ignoreHostFalseFlags = isHostAllFalseReadinessList(list);

    for (let i = 0; i < list.length; i++) {
      const ns = list[i];
      if (!ns) continue;
      const nm = String(ns.name || '').toLowerCase();
      const pd = Number(ns.packetData) || 0;
      const m = ((pd >>> 24) & 0xff) === 0x85 ? 0x86 : (pd >>> 24) & 0xff;
      const s = pd > 0 ? (pd >>> 16) & 0xff : Number(ns.skillSlot ?? ns.slot ?? -1);
      const slotMatch = (m === normMarker && s === normSlot) || (nm.includes('blink') && s === normSlot);
      if (!slotMatch) continue;
      const nsWs = normalizeSkillWeaponSet(ns.weaponSet);
      if (nsWs > 0 && nsWs !== expectedWs) continue;
      const blocked = ns.isBlocked === true || ns.isDisabled === true;
      if (ignoreHostFalseFlags && !blocked) return null;
      return {
        canUse: ns.canUse !== false,
        isReady: ns.isReady !== false,
        blocked,
      };
    }
  } catch (_) {
    return null;
  }
  return null;
}

const BLINK_LOCAL_COOLDOWN_MS = 2000;
let _lastBlinkSentMs = 0;

function isBlinkOnCooldown(blink, skillBytes, blinkWeaponIdx, player, api) {
  if (!blink) return true;
  if (_lastBlinkSentMs > 0 && Date.now() - _lastBlinkSentMs < BLINK_LOCAL_COOLDOWN_MS) return true;
  if (blink.canUse === false || blink.isReady === false || blink.isBlocked === true || blink.isDisabled === true) {
    return true;
  }
  const norm = normalizeSkillBytes(skillBytes, blinkWeaponIdx);
  if (!norm) return true;
  const normMarker = norm[0] & 0xff;
  const normSlot = norm[1] & 0xff;
  const expectedWs = (blinkWeaponIdx & 1) + 1;
  const actorPtr = Number(player?.actorComponentPtr) || 0;

  const nativeState = readNativeBlinkReadiness(api, actorPtr, normMarker, normSlot, expectedWs);
  if (nativeState && (!nativeState.canUse || !nativeState.isReady || nativeState.blocked)) {
    return true;
  }

  if (!api || typeof api.getCooldowns !== 'function') return false;
  if (POE2Cache.inLoadingTransition || !isInGameMemorySafe(api)) return false;
  let cds;
  try {
    cds = (isUserPtr(actorPtr) ? api.getCooldowns(actorPtr) : api.getCooldowns()) || [];
  } catch (_) {
    cds = [];
  }
  if (!Array.isArray(cds) || cds.length === 0) return false;

  for (let i = 0; i < cds.length; i++) {
    const g = cds[i];
    if (!g) continue;
    const rawPd = g.packetData !== undefined ? g.packetData : g.packetId;
    let matched;
    if (rawPd !== undefined) {
      let gMarker = (rawPd >>> 24) & 0xff;
      if (gMarker === 0x85) gMarker = 0x86;
      const gSlot = (rawPd >>> 16) & 0xff;
      matched = gMarker === normMarker && gSlot === normSlot;
    } else {
      const slotVal = g.slot !== undefined ? g.slot : g.skillSlot;
      let gMarker = g.marker !== undefined ? Number(g.marker) & 0xff : normMarker;
      if (gMarker === 0x85) gMarker = 0x86;
      matched = slotVal !== undefined && Number(slotVal) === normSlot && gMarker === normMarker;
    }
    if (!matched) continue;
    if (rawPd !== undefined && (rawPd & 0xfe) === 0x40 && (rawPd & 1) !== (blinkWeaponIdx & 1)) {
      continue;
    }
    const gWs = normalizeSkillWeaponSet(g.weaponSet);
    if (g.weaponSet !== undefined && gWs !== expectedWs) {
      continue;
    }
    if (Array.isArray(g.timers) && g.timers.length > 0) {
      let anyActive = false;
      for (let t = 0; t < g.timers.length; t++) {
        if (g.timers[t] && Number(g.timers[t].remaining) > 0.05) {
          anyActive = true;
          break;
        }
      }
      if (anyActive) {
        if (nativeState && nativeState.canUse && nativeState.isReady && !nativeState.blocked) {
          return false;
        }
        return true;
      }
    }
  }
  return false;
}

function isNonHostileOrHiddenMonster(e) {
  if (!e) return true;
  return Boolean(
    e.isFriendly === true ||
    e.isAllied === true ||
    e.isMine === true ||
    e.isHostile === false ||
    e.isHiddenMonster === true ||
    e.entityType === 'MonsterFriendly' ||
    e.entitySubtype === 'MonsterFriendly' ||
    e.reaction === 1
  );
}

function isDeadOrZeroHpActor(e) {
  if (!e) return true;
  if (e.isAlive === false || e.isDead === true) return true;
  if (Number.isFinite(e.healthMax) && e.healthMax > 0 && Number.isFinite(e.healthCurrent) && e.healthCurrent <= 0) {
    return true;
  }
  return false;
}

function isMinionOrNpcPath(e) {
  const base = e?.baseEntityPath || e?.path || '';
  const name = e?.name || '';
  return _RX_H7.test(`${base} ${name}`) || _RX_H8.test(base || name);
}

const SERPENT_SUMMON_BOSS_RX =
  /SerpentClanCasterBoss|SerpentCasterBoss|GSSerpentCasterBossSnakeSwarm|SerpentCaster|Kabala|ConstrictorQueen/i;
const SERPENT_SUMMON_NONBATTLE_RX = /NonBattle/i;
const SERPENT_SAFE_CHANNEL_MIN_GRID = 15;
const SERPENT_SAFE_CHANNEL_HP_FLOOR = 70;
const SERPENT_RELEASE_ACTION_RX = /release|unleash|end|strike|slam|nova|spit|beam|cone|barrage|projectile|lance|lash/i;
const SERPENT_SUMMON_ACTION_RX = /channel|summon|snakeswarm|emptyaction/i;

export function isDistantSafeSerpentSummonChannel(e, distWorld, opts = null) {
  if (!e || getEntityRarity(e) < RARITY_UNIQUE) return false;
  const hay = `${e.baseEntityPath || ''} ${e.path || ''} ${e.name || ''} ${e.renderName || ''} ${e.actionSkillName || ''} ${e.currentActionName || ''}`;
  if (!SERPENT_SUMMON_BOSS_RX.test(hay) || SERPENT_SUMMON_NONBATTLE_RX.test(hay)) return false;
  const anm = String(e.animationName || '')
    .trim()
    .toLowerCase();
  if (anm !== 'channel') return false;
  const dur = Number(e.animationDuration);
  const prog = Number(e.animationProgress);
  if (!Number.isFinite(dur) || dur <= 0 || !Number.isFinite(prog) || prog < 0 || prog >= dur) return false;
  if (e.hasActiveAction) {
    const actName = String(e.currentActionName || e.actionSkillName || '').trim();
    if (actName && (SERPENT_RELEASE_ACTION_RX.test(actName) || !SERPENT_SUMMON_ACTION_RX.test(actName))) {
      return false;
    }
  }
  const hpPct =
    opts && opts.playerHpPct !== undefined && opts.playerHpPct !== null ? Number(opts.playerHpPct) : _playerHpPct;
  const burstActive = opts && typeof opts.burstActive === 'boolean' ? opts.burstActive : _egActiveSince > 0;
  if (!Number.isFinite(hpPct) || hpPct < SERPENT_SAFE_CHANNEL_HP_FLOOR || burstActive) return false;
  const distGrid = Number(distWorld) / G2W;
  return Number.isFinite(distGrid) && distGrid >= SERPENT_SAFE_CHANNEL_MIN_GRID;
}

const MAX_ACTION_TARGET_GRID_COORD = 16384;
const MAX_ACTION_TARGET_DIST_GRID = 400;

export function isValidActionTargetGrid(e, tx, ty) {
  if (!Number.isFinite(tx) || !Number.isFinite(ty)) return false;
  if (tx <= 0 || ty <= 0 || tx >= MAX_ACTION_TARGET_GRID_COORD || ty >= MAX_ACTION_TARGET_GRID_COORD) return false;
  if (!e) return true;
  const gx = Number.isFinite(e.gridX) ? e.gridX : Number.isFinite(e.worldX) ? e.worldX / G2W : NaN;
  const gy = Number.isFinite(e.gridY) ? e.gridY : Number.isFinite(e.worldY) ? e.worldY / G2W : NaN;
  if (Number.isFinite(gx) && Number.isFinite(gy) && Math.hypot(tx - gx, ty - gy) > MAX_ACTION_TARGET_DIST_GRID) {
    return false;
  }
  return true;
}

function _readDllActionTargetGrid(api, action, e) {
  let atx = Number(action.targetX || 0);
  let aty = Number(action.targetY || 0);
  if ((atx === 0 || aty === 0) && isUserPtr(action.ptr) && typeof api.readMemory === 'function') {
    if (atx === 0) {
      const memTx = ri32(api, action.ptr + OFFSETS.ACTOR.ActionTargetX);
      if (memTx !== null && memTx !== 0) atx = memTx;
    }
    if (aty === 0) {
      const memTy = ri32(api, action.ptr + OFFSETS.ACTOR.ActionTargetY);
      if (memTy !== null && memTy !== 0) aty = memTy;
    }
  }
  if (!isValidActionTargetGrid(e, atx, aty)) return { atx: 0, aty: 0 };
  return { atx, aty };
}

function recoverDllCurrentAction(e, now, mode, px, py) {
  if (!DLL_ACTION_RECOVER_ON || _dllActionApiOff) return e;
  if (mode !== 'boss' && mode !== 'rare') return e;
  if (
    e.hasActiveAction ||
    !hasEntityActor(e) ||
    !e.isAlive ||
    isDeadOrZeroHpActor(e) ||
    isNonHostileOrHiddenMonster(e) ||
    !isUserPtr(e.actorComponentPtr)
  ) {
    return e;
  }
  const ewx = Number.isFinite(e.worldX) ? e.worldX : (e.gridX || 0) * G2W;
  const ewy = Number.isFinite(e.worldY) ? e.worldY : (e.gridY || 0) * G2W;
  if (dist2d(px, py, ewx, ewy) > DLL_ACTION_RECOVER_RANGE_WORLD) return e;
  if (getEntityRarity(e) < RARITY_RARE) return e;

  const api = POE2Cache.getRawPOE2();
  if (!api || !isInGameMemorySafe(api) || typeof api.getActionManagerState !== 'function') return e;

  try {
    const state = api.getActionManagerState(e.actorComponentPtr);
    if (!state) return e;
    const action =
      (state.hasCurrentAction && state.currentAction) ||
      (state.hasAction && state.actionPtr ? { ptr: state.actionPtr, typeId: state.actionTypeId } : null);
    if (!action || (!action.ptr && action.typeId == null)) return e;

    const typeId = action.typeId === null ? NaN : Number(action.typeId);
    if (!Number.isInteger(typeId) || typeId < 0 || typeId > 0xffff) return e;
    let typeName = dllActionTypeNames.get(typeId);
    if (typeName === undefined) {
      typeName = typeof api.getActionTypeName === 'function' ? String(api.getActionTypeName(typeId) || '') : '';
      if (dllActionTypeNames.size >= 512) dllActionTypeNames.clear();
      dllActionTypeNames.set(typeId, typeName);
    }
    if (!typeName || _RX_H9.test(typeName)) return e;

    const seq = Number(state.sequenceCounter || 0);
    const actionKey = 'dll:' + String(action.ptr || typeId) + ':' + seq;
    const fp = (e.id || 0) + '_' + actionKey;
    const { atx, aty } = _readDllActionTargetGrid(api, action, e);
    if (CFG.debug && now - _dllActionLogAt > 2000) {
      _dllActionLogAt = now;
      logMsg('[AutoDodge] recovered action ' + typeName + ' seq=' + seq + (state.hasQueuedAction ? ' queued=1' : ''));
    }
    return {
      ...e,
      hasActiveAction: true,
      actionPtr: actionKey,
      currentActionTypeId: typeId,
      currentActionName: typeName,
      actionTargetX: atx,
      actionTargetY: aty,
      _dllActionFp: fp,
    };
  } catch (err) {
    const msg = String((err && (err.message || err)) || '');
    if (_RX_H10.test(msg)) _dllActionApiOff = true;
    if (now - _dllActionLogAt > 5000) {
      _dllActionLogAt = now;
      logMsg('[AutoDodge] action recovery unavailable: ' + msg);
    }
    return e;
  }
}

function tryCollectSekhemaHazard(e, ewx, ewy, ctx) {
  if (!ctx.inSekhema || (!isSekhemaTrapHazard(e) && !isSekhemaPortalHazard(e))) return false;
  const bw = Math.max(e.boundsX || 0, e.boundsY || 0);
  const radius = Math.min(Math.max(bw > 0 ? bw : 14 * G2W, 12 * G2W), 350);
  const td = dist2d(ctx.px, ctx.py, ewx, ewy);
  if (td <= radius + ctx.rollDistGrid * G2W + 40) {
    if (e.id) ctx.seenHazardEntityIds.add(e.id);
    ctx.out.push({
      kind: 'sekhema_trap',
      tag: 'TRAP',
      impactX: ewx,
      impactY: ewy,
      radius,
      etaMs: 0,
      score: 13,
      sev: 2,
      name: ((e.baseEntityPath || e.path || e.name || 'sekhema_trap') + '').split('/').pop(),
      sourceRarity: RARITY_NORMAL,
      entityId: e.id || 0,
    });
  }
  return true;
}

function tryCollectChaosHazard(e, ewx, ewy, ctx) {
  if (!ctx.inChaos || e.isDead === true) return false;
  const haz = classifyChaosHazard(e);
  if (!haz) return false;
  const bw = Math.max(e.boundsX || 0, e.boundsY || 0);
  const radius = Math.min(Math.max(bw > 0 ? bw * 1.1 : 14 * G2W, 13 * G2W), 340);
  const td = dist2d(ctx.px, ctx.py, ewx, ewy);
  if (td <= radius + ctx.rollDistGrid * G2W + 60) {
    if (e.id) ctx.seenHazardEntityIds.add(e.id);
    const isSevere = Boolean(haz.appliesRuin || (Number(haz.danger) || 0) >= 75);
    ctx.out.push({
      kind: 'chaos_hazard',
      tag:
        haz.kind === 'impending_doom' || haz.kind === 'blood_globule' || haz.kind === 'stormcaller_rune'
          ? 'DETONATE'
          : 'TRAP',
      impactX: ewx,
      impactY: ewy,
      radius,
      etaMs: 0,
      score: isSevere ? 14 : 11,
      sev: isSevere ? 2 : 1,
      name: haz.label || ((e.baseEntityPath || e.name || 'chaos_hazard') + '').split('/').pop(),
      sourceRarity: RARITY_NORMAL,
      entityId: e.id || 0,
    });
  }
  return true;
}

export function observePairedPlayback(entityId, animKey, rawElapsedMs, nowMs = Date.now(), paused = false) {
  if (!entityId || !Number.isFinite(rawElapsedMs) || !Number.isFinite(nowMs)) return false;
  const key = `${entityId}|${String(animKey || '')}`;
  const prev = _pairedPlaybackTrack.get(key);
  if (
    !prev ||
    paused ||
    nowMs < prev.at ||
    nowMs - prev.at > PAIRED_PLAYBACK_MAX_SPAN_MS ||
    rawElapsedMs < prev.rawMs
  ) {
    if (_pairedPlaybackTrack.size >= 64 && !prev) {
      const oldest = _pairedPlaybackTrack.keys().next().value;
      if (oldest !== undefined) _pairedPlaybackTrack.delete(oldest);
    }
    _pairedPlaybackTrack.set(key, { at: nowMs, rawMs: rawElapsedMs, quick: false, sustained: false });
    return false;
  }
  const span = nowMs - prev.at;
  if (span < PAIRED_PLAYBACK_MIN_SPAN_MS) {
    return prev.sustained;
  }
  const quick = rawElapsedMs - prev.rawMs > 1.5 * span;
  const sustained = prev.quick && quick;
  prev.at = nowMs;
  prev.rawMs = rawElapsedMs;
  prev.sustained = sustained;
  prev.quick = quick;
  return sustained;
}

export function shouldHoldLaunchFrameSlowingBolt(h, pooledHpPct = 100, hasBurstOrPanic = false) {
  if (!h || h.isSlowingBolt !== true || h.seededOnly !== true) return false;
  const hp = Number.isFinite(Number(pooledHpPct)) ? Number(pooledHpPct) : 100;
  return hp >= 50 && !hasBurstOrPanic;
}

export function buildNonBossChargedShotHazard(e, ewx, ewy, px, py, rollDistGrid = 46) {
  if (!hasEntityActor(e) || !e.hasActiveAction || !e.isAlive || isDeadOrZeroHpActor(e)) return null;
  if (isNonHostileOrHiddenMonster(e) || isMinionOrNpcPath(e)) return null;
  const rarity = getEntityRarity(e);
  if (rarity >= RARITY_UNIQUE) return null;
  const skillName = String(e.actionSkillName || e.currentActionName || e.animationName || '');
  if (!HEAVY_CHARGED_SHOT_RX.test(skillName)) return null;
  const yaw = readEntityFacingYaw(e);
  if (yaw === null) return null;
  const animSpd = deriveMonsterAnimSpeed(e);
  const animDur = (Number(e.animationDuration) || 0) / animSpd;
  const animProg = (Number(e.animationProgress) || 0) / animSpd;
  if (animDur < 0.85 || animProg < 0.08 || animProg >= animDur) return null;
  const distW = dist2d(ewx, ewy, px, py);
  const maxRangeW = Math.max(60 * G2W, (rollDistGrid + 25) * G2W);
  if (distW > maxRangeW) return null;
  const ux = Math.cos(yaw);
  const uy = Math.sin(yaw);
  const laneLen = Math.min(maxRangeW, Math.max(distW + 160, 42 * G2W));
  const remainWindupMs = Math.max(0, (animDur - animProg) * 1000);
  const travelMs = (distW / 950) * 1000;
  return {
    kind: 'rare_telegraph',
    tag: 'BEAM',
    geometryShape: 3,
    walkFirst: true,
    name: `${skillName}~charged`,
    beamStartX: ewx,
    beamStartY: ewy,
    beamEndX: ewx + ux * laneLen,
    beamEndY: ewy + uy * laneLen,
    beamDirX: ux,
    beamDirY: uy,
    beamHalfWidth: 55,
    impactX: ewx + ux * laneLen * 0.5,
    impactY: ewy + uy * laneLen * 0.5,
    radius: laneLen,
    etaMs: remainWindupMs + travelMs,
    totalDurMs: animDur * 1000,
    score: 9,
    sourceRarity: rarity,
    entityId: e.id || 0,
    fingerprint: `${e.id || 0}_charged_${e.actionPtr || skillName}`,
  };
}

const _TPV_OUT = {
  vx: 0,
  vy: 0,
  speed: 0,
  rawSpeed: 0,
  hadMotion: false,
  hadDisplacement: false,
  seededOnly: false,
  originX: 0,
  originY: 0,
  preservePrevTime: false,
};

function _trackProjectileVelocity(e, ewx, ewy, prev, now) {
  let vx = 0;
  let vy = 0;
  let rawSpeed = 0;
  let hadMotion = Boolean(prev && prev.hadMotion);
  let hadDisplacement = Boolean(prev && prev.hadDisplacement);
  let seededOnly = false;
  let preservePrevTime = false;
  const originX = prev && Number.isFinite(prev.originX) ? prev.originX : ewx;
  const originY = prev && Number.isFinite(prev.originY) ? prev.originY : ewy;
  if (Math.hypot(ewx - originX, ewy - originY) >= SLOWING_BOLT_MIN_DISPLACE_W) {
    hadDisplacement = true;
  }
  if (prev) {
    const dtMs = now - prev.time;
    const dt = dtMs / 1000;
    if (dtMs >= 0 && dtMs <= 45 && ewx === prev.wx && ewy === prev.wy) {
      vx = prev.vx || 0;
      vy = prev.vy || 0;
      rawSpeed = Math.sqrt(vx * vx + vy * vy);
      preservePrevTime = true;
    } else if (dt > 0.001 && dt < 1.0) {
      const rvx = (ewx - prev.wx) / dt;
      const rvy = (ewy - prev.wy) / dt;
      rawSpeed = Math.sqrt(rvx * rvx + rvy * rvy);
      vx = prev.vx !== 0 || prev.vy !== 0 ? rvx * 0.6 + prev.vx * 0.4 : rvx;
      vy = prev.vx !== 0 || prev.vy !== 0 ? rvy * 0.6 + prev.vy * 0.4 : rvy;
    }
  }
  let speed = Math.sqrt(vx * vx + vy * vy);
  if (rawSpeed >= 120 || speed >= 120) hadMotion = true;
  if (speed < 50 && (!prev || preservePrevTime) && typeof e.rotationZ === 'number') {
    if (!PROJ_FALLBACK_NEEDS_SHOOTER || _prevPassHostileNear >= 1) {
      vx = Math.cos(e.rotationZ) * 800;
      vy = Math.sin(e.rotationZ) * 800;
      speed = 800;
      seededOnly = !hadDisplacement;
    }
  } else if (!hadDisplacement && prev && prev.seededOnly) {
    seededOnly = true;
  }
  const out = _TPV_OUT;
  out.vx = vx;
  out.vy = vy;
  out.speed = speed;
  out.rawSpeed = rawSpeed;
  out.hadMotion = hadMotion;
  out.hadDisplacement = hadDisplacement;
  out.seededOnly = seededOnly;
  out.originX = originX;
  out.originY = originY;
  out.preservePrevTime = preservePrevTime;
  return out;
}

function _putProjRec(id, prev, wx, wy, originX, originY, time, vx, vy, cvg, hadMotion, hadDisplacement, seededOnly) {
  let r = prev;
  if (!r) {
    r = {
      wx,
      wy,
      originX,
      originY,
      time,
      vx,
      vy,
      cvg,
      hadMotion,
      hadDisplacement,
      seededOnly,
    };
    projHistory.set(id, r);
    return r;
  }
  r.wx = wx;
  r.wy = wy;
  r.originX = originX;
  r.originY = originY;
  r.time = time;
  r.vx = vx;
  r.vy = vy;
  r.cvg = cvg;
  r.hadMotion = hadMotion;
  r.hadDisplacement = hadDisplacement;
  r.seededOnly = seededOnly;
  return r;
}

function isFriendlyProjectileEntity(e, player) {
  const playerTeam = Number(player?.teamId) || 0;
  const pStr = String(e.baseEntityPath || e.name || e.path || '');
  return Boolean(
    e.isFriendly ||
    e.isAllied ||
    e.isMine ||
    (e.isHostile === false && e.reaction !== 2) ||
    e.entityType === 'MonsterFriendly' ||
    e.entitySubtype === 'MonsterFriendly' ||
    e.reaction === 1 ||
    (playerTeam > 0 && Number(e.teamId) === playerTeam) ||
    (e.ownerId && player?.id && e.ownerId === player.id) ||
    _RX_H11.test(pStr) ||
    PLAYER_OR_AMBIENT_EFFECT_RX.test(pStr)
  );
}

function _tryPushBossMortarHazard(e, ewx, ewy, nameForFilter, ctx) {
  if (!(e.isHostile === true || e.reaction === 2 || ctx.mode === 'boss') || !_RX_H12.test(nameForFilter)) {
    return false;
  }
  const colCells = Math.max(0, Math.round((Number(e.boundsX) || 0) / G2W));
  const mortarHaz = observeBossMortarHazard(
    e.id,
    nameForFilter,
    ctx.now,
    ewx,
    ewy,
    colCells,
    nameForFilter.split('/').pop() || 'BossMortar'
  );
  if (!mortarHaz) return false;
  ctx.seenHazardEntityIds.add(e.id);
  ctx.out.push(mortarHaz);
  return true;
}

function tryCollectProjectileHazard(e, ewx, ewy, ctx) {
  if ((ctx.mode !== 'boss' && ctx.mode !== 'rare') || !CFG.catProjectiles || !isProjectileEntity(e) || !e.id) {
    return false;
  }
  if (isFriendlyProjectileEntity(e, ctx.player)) {
    return true;
  }
  ctx.seenProjIds.add(e.id);
  const nameForFilter = e.baseEntityPath || e.name || e.path || '';
  if (_RX_H7.test(nameForFilter)) return true;
  if (ctx.denyList.length && nameMatches(nameForFilter, ctx.denyList)) return true;
  if (ctx.allowList.length && !nameMatches(nameForFilter, ctx.allowList)) return true;

  if (_tryPushBossMortarHazard(e, ewx, ewy, nameForFilter, ctx)) return true;

  const prev = projHistory.get(e.id);
  const spawnDistW = dist2d(ctx.px, ctx.py, ewx, ewy);
  if (!prev && e.isHostile !== true && e.reaction !== 2 && spawnDistW <= 16 * G2W) {
    _putProjRec(e.id, null, ewx, ewy, ewx, ewy, ctx.now, 0, 0, 0, false, false, false);
    return true;
  }
  const { vx, vy, speed, rawSpeed, hadMotion, hadDisplacement, seededOnly, originX, originY, preservePrevTime } =
    _trackProjectileVelocity(e, ewx, ewy, prev, ctx.now);
  const isSlowingBolt = isDeceleratingDetonator(nameForFilter);
  const bounceSpec = matchBouncingBossProjectile(nameForFilter);

  if (isSlowingBolt && hadMotion && !preservePrevTime && rawSpeed < 80) {
    _putProjRec(e.id, prev, ewx, ewy, originX, originY, ctx.now, 0, 0, 0, true, true, false);
    ctx.seenHazardEntityIds.add(e.id);
    ctx.out.push({
      kind: 'ground',
      tag: 'NOVA',
      impactX: ewx,
      impactY: ewy,
      radius: 17 * G2W,
      etaMs: 350,
      totalDurMs: 900,
      score: 14,
      sev: 2,
      name: (e.name || nameForFilter.split('/').pop() || 'decel_detonator') + '~nova',
      sourceRarity: RARITY_UNIQUE,
      entityId: e.id,
    });
    return true;
  }

  if (speed < 50 && prev && !preservePrevTime) {
    _putProjRec(e.id, prev, ewx, ewy, originX, originY, ctx.now, 0, 0, 0, hadMotion, hadDisplacement, seededOnly);
    return true;
  }
  const rec = _putProjRec(
    e.id,
    prev,
    ewx,
    ewy,
    originX,
    originY,
    preservePrevTime && prev ? prev.time : ctx.now,
    vx,
    vy,
    (prev && prev.cvg) || 0,
    hadMotion,
    hadDisplacement,
    seededOnly
  );
  if (speed < 50) return true;

  const toPlayerX = ctx.px - ewx;
  const toPlayerY = ctx.py - ewy;
  const distToPlayer = Math.sqrt(toPlayerX * toPlayerX + toPlayerY * toPlayerY);
  if (distToPlayer < 1) return true;
  const dotPerSpeed = (vx * toPlayerX + vy * toPlayerY) / (speed * distToPlayer);
  rec.cvg = dotPerSpeed > 0.85 ? rec.cvg + 1 : 0;
  const homing = rec.cvg >= 3;
  if (dotPerSpeed < 0.3) return true;

  const eta = (distToPlayer / speed) * 1000;
  const maxProjEta = bounceSpec
    ? Math.max(ctx.lookahead * 2, BOUNCE_WALK_LEAD_MS + 350)
    : Math.max(ctx.lookahead * 2, 600);
  if (eta > maxProjEta) return true;

  const radius = homing ? Math.max(e.boundsX || 0, e.boundsY || 0, 80) : Math.max(e.boundsX || 0, e.boundsY || 0, 30);
  const t = Math.max(0, Math.min(1, eta / 1000));
  ctx.seenHazardEntityIds.add(e.id);
  ctx.out.push({
    kind: 'projectile',
    tag: homing ? 'SEEK' : bounceSpec ? 'BNCE' : 'PROJ',
    startX: ewx,
    startY: ewy,
    vx,
    vy,
    measuredMotion: hadDisplacement,
    seededOnly,
    isSlowingBolt,
    bounceSpell: bounceSpec ? bounceSpec.spell : '',
    bounceNominalSpeed: bounceSpec ? bounceSpec.speedWorld : 0,
    impactX: homing ? ctx.px : ewx + vx * t,
    impactY: homing ? ctx.py : ewy + vy * t,
    radius,
    etaMs: eta,
    score: homing ? 14 : 10,
    name: (e.name || e.path || 'projectile') + (homing ? '~seek' : ''),
    sourceRarity: isSlowingBolt || bounceSpec ? RARITY_UNIQUE : RARITY_NORMAL,
    entityId: e.id,
  });
  return true;
}

function tryCollectSpecialMarkerHazard(e, ewx, ewy, ctx) {
  if (ctx.mode !== 'boss' && ctx.mode !== 'rare') return false;
  const nm = e.name || '';
  const fullPath = String(e.baseEntityPath || e.path || nm);
  if (isEncounterHazardDaemon(fullPath)) {
    const dr = Math.max((e.boundsX || 0) * 1.35, CFG.hazardMonsterRadius || 90, 115);
    if (e.id) ctx.seenHazardEntityIds.add(e.id);
    ctx.out.push({
      kind: 'hazard_monster',
      tag: 'DAEMON',
      impactX: ewx,
      impactY: ewy,
      radius: dr,
      etaMs: 0,
      score: 14,
      name: fullPath.split('/').pop() || 'encounter_daemon',
      entityId: e.id || 0,
    });
    return true;
  }
  if (e.isAlive !== false && e.isDead !== true && _RX_H13.test(fullPath)) {
    const lr = Math.max(CFG.hazardMonsterRadius || 90, 120);
    if (e.id) ctx.seenHazardEntityIds.add(e.id);
    ctx.out.push({
      kind: 'hazard_monster',
      tag: 'BEAM',
      impactX: ewx,
      impactY: ewy,
      radius: lr,
      etaMs: 0,
      score: 12,
      name: nm || fullPath.split('/').pop() || 'laser_target',
      entityId: e.id || 0,
    });
    return true;
  }
  if (_RX_H14.test(fullPath)) {
    const fr = Math.max((e.boundsX || 0) * 1.2, CFG.hazardMonsterRadius || 90);
    if (e.id) ctx.seenHazardEntityIds.add(e.id);
    ctx.out.push({
      kind: 'hazard_monster',
      tag: 'DETONATE',
      impactX: ewx,
      impactY: ewy,
      radius: fr,
      etaMs: 0,
      score: 11,
      name: nm || fullPath.split('/').pop() || 'fungal_burst',
      entityId: e.id || 0,
    });
    return true;
  }
  const zb = matchPoe2ZeroBoundsHazard(fullPath);
  if (zb) {
    const zRadius = Math.max(e.boundsX || 0, e.boundsY || 0, zb.radius);
    if (dist2d(ctx.px, ctx.py, ewx, ewy) <= zRadius + ctx.rollDistGrid * G2W + 120) {
      if (e.id) ctx.seenHazardEntityIds.add(e.id);
      ctx.out.push({
        kind: zb.sev === 2 ? 'boss_telegraph' : 'ground',
        tag: zb.tag,
        impactX: ewx,
        impactY: ewy,
        radius: zRadius,
        etaMs: zb.delayMs ? resolveDeathBeaconEtaMs(e.id, zb.delayMs, 400) : zb.sev === 2 ? 400 : 0,
        walkLeadMs: zb.delayMs ? computeDeathBeaconWalkLeadMs(zRadius / G2W) : undefined,
        score: zb.sev === 2 ? 14 : 10,
        sev: zb.sev,
        unavoidableRoll: zb.unavoidableRoll === true,
        name: nm || fullPath.split('/').pop() || 'zero_bounds_hazard',
        sourceRarity: zb.sev === 2 ? RARITY_UNIQUE : RARITY_NORMAL,
        entityId: e.id || 0,
      });
    }
    return true;
  }
  if (_RX_H15.test(fullPath)) {
    const mr = Math.max(CFG.hazardMonsterRadius || 90, 100);
    if (e.id) ctx.seenHazardEntityIds.add(e.id);
    ctx.out.push({
      kind: 'hazard_monster',
      tag: 'SLAM',
      impactX: ewx,
      impactY: ewy,
      radius: mr,
      etaMs: 0,
      score: 12,
      name: nm || fullPath.split('/').pop() || 'boss_target_marker',
      entityId: e.id || 0,
    });
    return true;
  }
  return false;
}

function tryCollectHazardMonster(e, ewx, ewy, ctx) {
  if ((ctx.mode !== 'boss' && ctx.mode !== 'rare') || !CFG.catHazardMonsters) return false;
  if (!hasEntityActor(e) || !e.isAlive || isDeadOrZeroHpActor(e) || isNonHostileOrHiddenMonster(e)) return false;
  const checkStr = lowerCached(e.name || e.baseEntityPath || e.path || '');
  if (!nameMatches(checkStr, ctx.hazardMonsterKeywords)) return false;

  const radius = Math.max(e.boundsX || 0, e.boundsY || 0, CFG.hazardMonsterRadius || 90);
  if (dist2d(ctx.px, ctx.py, ewx, ewy) > Math.max(radius + 14 * G2W, 28 * G2W)) return false;
  if (e.id) ctx.seenHazardEntityIds.add(e.id);
  ctx.out.push({
    kind: 'hazard_monster',
    tag: 'DETONATE',
    impactX: ewx,
    impactY: ewy,
    radius,
    etaMs: 0,
    score: 11,
    sev: 2,
    name: e.name || 'hazard_monster',
    sourceRarity: RARITY_NORMAL,
    entityId: e.id || 0,
    fingerprint: e.id,
  });
  return true;
}

const NON_GROUND_ACTOR_TYPES = Object.freeze(
  new Set(['Monster', 'Player', 'NPC', 'Chest', 'Item', 'WorldItem', 'Shrine'])
);

const _GE_CAND_REAL = Object.freeze({ matched: true, hasRealGfxFields: true });
const _GE_CAND_PATH = Object.freeze({ matched: true, hasRealGfxFields: false });
const _GE_CAND_NONE = Object.freeze({ matched: false, hasRealGfxFields: false });

function classifyGroundEffectCandidate(e, ep) {
  const hasRealGfxFields = Boolean(
    e.groundEffectName ||
    (Number(e.groundEffectRadiusGrid) || 0) > 0 ||
    e.groundEffectShader ||
    isUserPtr(e.groundEffectAddress)
  );
  if (hasRealGfxFields) return _GE_CAND_REAL;
  if (NON_GROUND_ACTOR_TYPES.has(e.entityType)) return _GE_CAND_NONE;
  const isGfxPath = Boolean(
    ep && (ep.includes('ground_effect') || ep.includes('GroundEffect') || ep.includes('VisibleServerGroundEffect'))
  );
  return isGfxPath ? _GE_CAND_PATH : _GE_CAND_NONE;
}

function tryCollectGroundEffectHazard(e, ewx, ewy, ctx) {
  if ((ctx.mode !== 'boss' && ctx.mode !== 'rare' && !ctx.inSekhema) || !CFG.catGroundEffects) return false;
  const ep = String(e.baseEntityPath || e.path || e.name || '');
  const cand = classifyGroundEffectCandidate(e, ep);
  if (!cand.matched) return false;
  _noteEffectSeen(e, Date.now());

  if (isExplicitlyFriendlyToPlayer(e, ctx.player)) return true;
  if (PLAYER_OR_AMBIENT_EFFECT_RX.test(ep) || isBenignCosmeticEffect(ep, ep)) return true;
  if (e.isHostile === false && e.reaction !== 2 && !cand.hasRealGfxFields && !_RX_H16.test(ep)) {
    return true;
  }

  const rawApi = POE2Cache.getRawPOE2();
  const liveGe = rawApi ? readGroundEffect(rawApi, e) : null;
  const geExpired = liveGe
    ? liveGe.expired || liveGe.state === OFFSETS.GROUND_EFFECT.ExpiredState
    : readGroundEffectState(e) === OFFSETS.GROUND_EFFECT.ExpiredState;
  if (geExpired) return true;
  if (liveGe && liveGe.remaining >= 0 && liveGe.remaining <= 0.15) return true;

  const gname = liveGe?.name || e.groundEffectName || e.name || ep || '';
  const gClass = classifyGroundEffect(gname);
  if (gClass && gClass.isBenign) return true;
  if (ctx.denyList.length && nameMatches(gname, ctx.denyList)) return true;
  if (ctx.allowList.length && !nameMatches(gname, ctx.allowList)) return true;

  const liveRadiusG =
    liveGe && liveGe.radiusGrid > 0 ? liveGe.radiusGrid : e.groundEffectRadiusGrid > 0 ? e.groundEffectRadiusGrid : 0;
  const radius = Math.min(Math.max(liveRadiusG * G2W, e.boundsX || 0, e.boundsY || 0, 40), 350);
  const d = dist2d(ctx.px, ctx.py, ewx, ewy);
  if (d > radius + ctx.rollDistGrid * G2W + 30) return true;
  if (e.id) ctx.seenHazardEntityIds.add(e.id);
  const score = gClass ? gClass.score : 8;
  const isSoftCarpet = _RX_H17.test(gname);
  const sev = cand.hasRealGfxFields && !isSoftCarpet ? 2 : 1;
  ctx.out.push({
    kind: 'ground',
    tag: isSoftCarpet || gClass?.isDoT ? 'DOTGND' : 'GROUND',
    impactX: ewx,
    impactY: ewy,
    radius,
    etaMs: _groundEffectEtaMs(e, Date.now()),
    score,
    sev,
    name: gname,
    sourceRarity: RARITY_NORMAL,
    entityId: e.id || 0,
  });
  return true;
}

export function predictMonsterVolleyFanHazards(e, originWx, originWy, targetWx, targetWy, opts = null) {
  if (
    !Number.isFinite(originWx) ||
    !Number.isFinite(originWy) ||
    !Number.isFinite(targetWx) ||
    !Number.isFinite(targetWy)
  ) {
    return [];
  }
  const baseProj = Math.max(
    1,
    Number(opts?.count) || 1 + Math.max(0, readCombatStat(e, POE2_STAT_IDS.NUMBER_OF_ADDITIONAL_PROJECTILES))
  );
  const dx = targetWx - originWx;
  const dy = targetWy - originWy;
  const distW = Math.hypot(dx, dy);
  if (distW < 1) return [];
  const speedGps = Math.max(15, Number(opts?.speedCellsPerSec) || 65);
  const maxRangeG = computeProjectileMaxRangeCells(speedGps, opts);
  const maxRangeW = maxRangeG * G2W;
  const projRadiusW = Number(opts?.projRadiusWorld) || 30;
  const fan = computeProjectileFanDirections(dx / distW, dy / distW, baseProj, distW / G2W, opts);
  const etaMs = Math.max(0, Number(opts?.etaMs) || 350);
  const out = [];
  for (let i = 0; i < fan.length; i++) {
    const f = fan[i];
    out.push({
      kind: 'projectile',
      tag: 'VOLLEYFAN',
      startX: originWx,
      startY: originWy,
      impactX: originWx + f.dx * maxRangeW,
      impactY: originWy + f.dy * maxRangeW,
      radius: projRadiusW,
      etaMs,
      score: opts?.isBoss ? 12 : 9,
      sev: opts?.isBoss ? 2 : 1,
      name: String(opts?.skillName || e?.currentActionName || 'MonsterVolley'),
      sourceRarity: getEntityRarity(e),
      entityId: e?.id || 0,
    });
  }
  return out;
}

const BENIGN_COSMETIC_EFFECT_RX =
  /blank\.ao|root_spider\/emerge|\/rig\.ao|ambient_|footprint|weather\/|mist_ambient|decorat|serpentclanboss\/pot[124]\.ao|serpentclanmonster\/objects\/(?:snakepot|ground_rune)|vulnerabilityrune\/rune\.ao|hyenamonster\/effects\/ao\/strike_decal\.ao|league_ritual\/woods\/bloodpool\.ao|\/chests\/|\/terrain\/|\/effects\/environment\/|inert\.ao|aggroaudio|\/monsterspawn\//i;

export function isBenignCosmeticEffect(artPath, metaPath = '') {
  if (typeof metaPath === 'string' && metaPath) {
    if (_RX_H18.test(metaPath) || matchPoe2ZeroBoundsHazard(metaPath)) return false;
  }
  if (typeof artPath !== 'string' || !artPath) return false;
  if (_RX_H18.test(artPath) || matchPoe2ZeroBoundsHazard(artPath)) return false;
  return BENIGN_COSMETIC_EFFECT_RX.test(artPath);
}

function isFriendlyGroundOrDeployable(e, player) {
  if (!e) return false;
  const playerTeam = Number(player?.teamId) || 0;
  return Boolean(
    e.isFriendly === true ||
    e.isAllied === true ||
    e.isMine === true ||
    e.entityType === 'MonsterFriendly' ||
    e.entitySubtype === 'MonsterFriendly' ||
    e.reaction === 1 ||
    (playerTeam > 0 && Number(e.teamId) === playerTeam) ||
    (e.ownerId && player?.id && e.ownerId === player.id)
  );
}

function tryCollectClassifiedGroundHazard(e, ewx, ewy, rawPath, ctx) {
  if (!GROUND_CLASSIFY_ON || (ctx.mode !== 'boss' && ctx.mode !== 'rare' && !ctx.inSekhema) || !rawPath) return false;
  if (isFriendlyGroundOrDeployable(e, ctx.player)) return false;
  if (isBenignCosmeticEffect(rawPath, e.baseEntityPath || e.path || '')) return false;
  const sid = e.id || 0;
  if (sid && ctx.seenHazardEntityIds.has(sid)) return false;
  const vetoed = e.entityType === 'Monster' || !e.isHostile;
  if (vetoed && !TABLE_TRUMPS_HOSTILITY_ON) return false;

  const d = dist2d(ctx.px, ctx.py, ewx, ewy);
  if (d > GROUND_CLASSIFY_RANGE_U * G2W) return false;

  let cls = sid ? _groundClassCache.get(sid) : undefined;
  if (cls === undefined) {
    cls = classifyGroundPath(rawPath);
    if (sid) {
      if (_groundClassCache.size > 8192) _groundClassCache.clear();
      _groundClassCache.set(sid, cls);
    }
  }
  if (!cls) {
    if (CFG.dangerShadowLog) noteUnclassifiedDanger(rawPath);
    return false;
  }
  if (cls.requiresHostile && e.isHostile !== true) return false;
  if (vetoed && e.entityType === 'Monster' && !MONSTER_EFFECT_PATH_RX.test(rawPath)) return false;
  if (readGroundEffectState(e) === OFFSETS.GROUND_EFFECT.ExpiredState) return false;

  const bw = Math.max(e.boundsX || 0, e.boundsY || 0);
  const radius = Math.min(Math.max(bw * 0.5 * cls.radiusMul, GROUND_CLASS_FLOOR_W), GROUND_CLASS_CAP_W);
  const shortNm = rawPath.split('/').pop();
  if (_selfAttached(sid, shortNm, ewx, ewy, ctx.px, ctx.py, ctx.now)) return false;
  if (!ctx.inSekhema && _habitMuted(sid, shortNm, d > radius, ctx.habHpFrac, ctx.now)) return false;

  if (sid) ctx.seenHazardEntityIds.add(sid);
  ctx.out.push({
    kind: 'ground',
    tag: cls.sev === 2 ? 'DETONATE' : 'GROUND',
    impactX: ewx,
    impactY: ewy,
    radius,
    etaMs: 0,
    score: cls.sev === 2 ? 13 : 8,
    name: shortNm,
    sev: cls.sev,
    sourceRarity: RARITY_NORMAL,
    entityId: sid,
  });
  return true;
}

function tryCollectDeployableFieldHazard(e, ewx, ewy, rawPath, ctx) {
  if (ctx.mode !== 'boss' && ctx.mode !== 'rare') return;
  if (!rawPath || PLAYER_OR_AMBIENT_EFFECT_RX.test(rawPath)) return;
  if (isBenignCosmeticEffect(rawPath, e.baseEntityPath || e.path || '')) return;
  const validType =
    e.entityType === 'NPC' ||
    e.entityType === 'Effect' ||
    (SPELL_FIELD_RENDERABLE_ON && e.entityType === 'Renderable' && SPELL_FIELD_RENDERABLE_RX.test(rawPath)) ||
    (MONSTER_TYPED_EFFECT_ON && e.entityType === 'Monster' && MONSTER_EFFECT_PATH_RX.test(rawPath));
  if (!validType || isFriendlyGroundOrDeployable(e, ctx.player)) {
    return;
  }
  const hostileProvenance = e.isHostile === true || e.reaction === 2 || HOSTILE_DEPLOYABLE_EFFECT_RX.test(rawPath);
  if (!hostileProvenance) return;
  if (!DANGEROUS_EFFECT_RX.test(rawPath) || (ctx.denyList.length && nameMatches(rawPath, ctx.denyList))) return;

  const radius = Math.min(Math.max(e.boundsX || 0, e.boundsY || 0, 90), 350);
  const d = dist2d(ctx.px, ctx.py, ewx, ewy);
  const shortNm = rawPath.split('/').pop();
  if (
    d > radius + ctx.rollDistGrid * G2W + 30 ||
    _selfAttached(e.id || 0, shortNm, ewx, ewy, ctx.px, ctx.py, ctx.now) ||
    _habitMuted(e.id || 0, shortNm, d > radius, ctx.habHpFrac, ctx.now)
  ) {
    return;
  }
  if (e.id) ctx.seenHazardEntityIds.add(e.id);
  ctx.out.push({
    kind: 'ground',
    tag: _RX_H19.test(shortNm) ? 'BEAM' : _RX_H20.test(shortNm) ? 'DETONATE' : 'GROUND',
    impactX: ewx,
    impactY: ewy,
    radius,
    etaMs: 0,
    score: 9,
    name: shortNm,
    sourceRarity: RARITY_NORMAL,
    entityId: e.id || 0,
  });
}

function tryCollectBossAnimCatchall(e, ewx, ewy, bossCatchallArmed, ctx) {
  if ((ctx.mode !== 'boss' && ctx.mode !== 'rare') || !bossCatchallArmed || !CFG.catBossTelegraphs) return;
  if (!hasEntityActor(e) || e.hasActiveAction || !e.isAlive || isDeadOrZeroHpActor(e) || isNonHostileOrHiddenMonster(e))
    return;
  const engagedOrDamaged =
    CFG.bossFightActive === true ||
    CFG.bossEngaged === true ||
    ctx.now < _openerGuardUntil ||
    (e.healthCurrent || 0) < (e.healthMax || 1);
  if (!engagedOrDamaged) return;
  const abDist = dist2d(ctx.px, ctx.py, ewx, ewy);
  if (abDist > 1400 || getEntityRarity(e) !== RARITY_UNIQUE) return;
  if (isMinionOrNpcPath(e)) return;
  if (isDistantSafeSerpentSummonChannel(e, abDist)) return;

  const adur = e.animationDuration || 0;
  const aprog = e.animationProgress || 0;
  const anm = (e.animationName || '').toLowerCase();
  const slamAnim1087 = _RX_H21.test(`${e.renderName || ''}|${e.name || ''}|${e.baseEntityPath || e.path || ''}`);
  if (adur < 1.5 || aprog < 0.25 || adur - aprog <= 0.35) return;
  if (anm && (_RX_H22.test(anm) || (!slamAnim1087 && _RX_H23.test(anm)))) {
    return;
  }
  if (!animIsAdvancing(e.id || 0, adur, aprog)) return;

  const nowA = Date.now();
  const abFp = getMonotonicAnimCastKey(e.id || 0, anm, aprog, adur, nowA);
  for (const [k3, exp3] of animCastDodged) if (exp3 < nowA) animCastDodged.delete(k3);
  if (dodgedActions.has(abFp)) animCastDodged.set(abFp, nowA + Math.max(0, adur - aprog) * 1000 + 2000);
  const abName = 'boss-anim~catchall' + (anm ? ':' + anm : '');
  if (
    animCastDodged.has(abFp) ||
    dodgedActions.has(abFp) ||
    (CATCHALL_TAME_ON && _catchallSuppressed(e.id || 0, abName, ctx.entities))
  ) {
    return;
  }
  const abRadius = Math.max(240, Math.min(620, abDist + 90));
  const acceleratedPlayback = observePairedPlayback(
    e.id || 0,
    anm,
    aprog * 1000,
    nowA,
    _ownerHardCCd(e.id || 0, ctx.entities)
  );
  ctx.out.push({
    kind: 'boss_telegraph',
    tag: 'SLAM',
    impactX: ewx,
    impactY: ewy,
    radius: abRadius,
    etaMs: Math.min((adur - aprog) * 1000, 900),
    totalDurMs: adur * 1000,
    score: 11,
    acceleratedPlayback,
    name: abName,
    sourceRarity: RARITY_UNIQUE,
    entityId: e.id || 0,
    fingerprint: abFp,
  });
}

function isMoveDaemonDive(e, ewx, ewy, skl, rarity, ctx) {
  if (
    (skl !== 'move' && skl !== 'movedaemon') ||
    !CFG.catMoveDaemonDive ||
    (ctx.mode !== 'boss' && ctx.mode !== 'rare') ||
    rarity < RARITY_RARE
  ) {
    return false;
  }
  const dNow = dist2d(ewx, ewy, ctx.px, ctx.py);
  if (dNow > (CFG.moveDaemonDiveRangeWorld || 520)) return false;
  const prev = movePosHistory.get(e.id || 0);
  let closeSpeed = -Infinity;
  if (prev && ctx.now > prev.time && ctx.now - prev.time <= 500) {
    closeSpeed = (prev.d - dNow) / ((ctx.now - prev.time) / 1000);
  }
  if (prev) {
    prev.d = dNow;
    prev.time = ctx.now;
  } else {
    movePosHistory.set(e.id || 0, { d: dNow, time: ctx.now });
  }
  return closeSpeed >= (CFG.moveDaemonDiveSpeed || 700);
}

function pushNamedChargeBeam(e, act, namedFp, ctx) {
  const { ewx, ewy, twx, twy, hasTarget, animDur, remainMs, rarity, isBoss, skillName } = act;
  const cdx = (hasTarget ? twx : ctx.px) - ewx;
  const cdy = (hasTarget ? twy : ctx.py) - ewy;
  const cl = Math.sqrt(cdx * cdx + cdy * cdy) || 1;
  const ux = cdx / cl;
  const uy = cdy / cl;
  const laneLen =
    (hasTarget ? dist2d(ewx, ewy, twx, twy) : dist2d(ewx, ewy, ctx.px, ctx.py)) + ctx.rollDistGrid * G2W + 120;
  const halfW = Math.max(55, e.boundsX || 0, CFG.chargeHalfWidthWorld || 85);
  ctx.out.push({
    kind: isBoss ? 'boss_telegraph' : 'rare_telegraph',
    tag: 'BEAM',
    geometryShape: 3,
    name: skillName,
    beamStartX: ewx,
    beamStartY: ewy,
    beamEndX: ewx + ux * laneLen,
    beamEndY: ewy + uy * laneLen,
    beamDirX: ux,
    beamDirY: uy,
    beamHalfWidth: halfW,
    impactX: ewx + ux * laneLen * 0.5,
    impactY: ewy + uy * laneLen * 0.5,
    radius: laneLen,
    etaMs: Math.max(0, remainMs),
    totalDurMs: animDur * 1000,
    score: isBoss ? 12 : 8,
    sourceRarity: rarity,
    entityId: e.id || 0,
    fingerprint: namedFp,
  });
}

function tryCollectNamedMeleeOrCharge(e, act, ctx) {
  const { ewx, ewy, twx, twy, hasTarget, aoe, animDur, remainMs, hasGeo, rarity, isBoss, skillName } = act;
  const isCharge = nameMatches(skillName, CHARGE_KEYWORDS);
  const isDanger = CFG.catDangerSkills && nameMatches(skillName, DANGER_KEYWORDS);
  const isSlam = !isCharge && !isDanger && nameMatches(skillName, SLAM_KEYWORDS);
  const isMove = isLocomotionActionName(skillName);
  const genericMelee = aoe <= 0 && !hasGeo;
  const fireOnSight =
    CFG.genericMeleeOnSight &&
    genericMelee &&
    rarity >= (CFG.genericMeleeMinRarity != null ? CFG.genericMeleeMinRarity : RARITY_RARE);

  const isDive = isMoveDaemonDive(e, ewx, ewy, (skillName || '').toLowerCase(), rarity, ctx);
  if (LOCOMOTION_GUARD_ON && isMove && !isDive) return 'skip';

  const namedFp = (e.id || 0) + '_' + (e.actionPtr || 0);
  const windupOk = !(animDur > 0) || remainMs <= ctx.lookahead || fireOnSight;
  const fpAllowed = !dodgedActions.has(namedFp) || ctx.inDoubleDodgeWindow;
  if (
    !(isSlam || isCharge || isDive || isDanger) ||
    (isMove && !isDive) ||
    !CFG.catNamedMelee ||
    (ctx.mode !== 'boss' && ctx.mode !== 'rare') ||
    (rarity < (CFG.meleeMinRarity || 0) && !isDanger) ||
    !fpAllowed ||
    !windupOk
  ) {
    return 'none';
  }

  const reachWorld = isDanger
    ? Math.max(meleeReachWorld(e, aoe), CFG.dangerReachFloorWorld || 250)
    : meleeReachWorld(e, aoe);

  if (isCharge || isDive) {
    pushNamedChargeBeam(e, act, namedFp, ctx);
    return 'pushed';
  }

  if (genericMelee && !isDanger) {
    if (dist2d(ewx, ewy, ctx.px, ctx.py) > reachWorld + ctx.rollDistGrid * G2W) return 'none';
    const sdx = (hasTarget ? twx : ctx.px) - ewx;
    const sdy = (hasTarget ? twy : ctx.py) - ewy;
    const sl = Math.sqrt(sdx * sdx + sdy * sdy) || 1;
    ctx.out.push({
      kind: isBoss ? 'boss_telegraph' : 'rare_telegraph',
      tag: 'SLAM',
      name: skillName,
      impactX: ewx + (sdx / sl) * reachWorld * 0.5,
      impactY: ewy + (sdy / sl) * reachWorld * 0.5,
      radius: reachWorld,
      coneOriginX: ewx,
      coneOriginY: ewy,
      coneDirX: sdx / sl,
      coneDirY: sdy / sl,
      coneHalfAngle: Math.PI / 3,
      etaMs: Math.max(0, remainMs),
      totalDurMs: animDur * 1000,
      score: isBoss ? 12 : 7,
      sourceRarity: rarity,
      entityId: e.id || 0,
      fingerprint: namedFp,
    });
    return 'pushed';
  }

  const ix = hasTarget ? twx : ctx.px;
  const iy = hasTarget ? twy : ctx.py;
  if (dist2d(ix, iy, ctx.px, ctx.py) > reachWorld + ctx.rollDistGrid * G2W) return 'none';
  ctx.out.push({
    kind: isBoss ? 'boss_telegraph' : 'rare_telegraph',
    tag: isDanger ? 'DETONATE' : 'SLAM',
    name: skillName,
    impactX: ix,
    impactY: iy,
    radius: reachWorld,
    etaMs: Math.max(0, remainMs),
    totalDurMs: animDur * 1000,
    score: isBoss ? 12 : 7,
    sev: isDanger ? 2 : undefined,
    sourceRarity: rarity,
    entityId: e.id || 0,
    fingerprint: namedFp,
  });
  return 'pushed';
}

function tryCollectMeleeSwing(e, act, ctx) {
  const { ewx, ewy, twx, twy, aoe, animDur, remainMs, rarity, isBoss, skillName } = act;
  if ((ctx.mode !== 'boss' && ctx.mode !== 'rare') || !CFG.catMeleeSwings) return false;
  if (rarity < (CFG.meleeMinRarity || 0) || (animDur > 0 && remainMs > ctx.lookahead)) return false;
  if (isLocomotionActionName(skillName)) return false;
  const meleeFp = (e.id || 0) + '_' + (e.actionPtr || 0);
  const distToPlayer = dist2d(ctx.px, ctx.py, ewx, ewy);
  const meleeReach = meleeReachWorld(e, aoe);
  if ((dodgedActions.has(meleeFp) && distToPlayer > meleeReach) || distToPlayer > meleeReach + ctx.rollDistGrid * G2W) {
    return false;
  }
  const dirX = twx - ewx;
  const dirY = twy - ewy;
  const dirLen = Math.sqrt(dirX * dirX + dirY * dirY);
  if (dirLen < 1) return false;
  ctx.out.push({
    kind: 'melee',
    tag: 'CONE',
    impactX: ewx + (dirX / dirLen) * meleeReach * 0.5,
    impactY: ewy + (dirY / dirLen) * meleeReach * 0.5,
    radius: meleeReach,
    coneOriginX: ewx,
    coneOriginY: ewy,
    coneDirX: dirX / dirLen,
    coneDirY: dirY / dirLen,
    coneHalfAngle: Math.PI / 3,
    etaMs: Math.max(0, remainMs),
    totalDurMs: animDur * 1000,
    score: isBoss ? 9 : 6,
    name: skillName,
    sourceRarity: rarity,
    entityId: e.id || 0,
    fingerprint: meleeFp,
  });
  return true;
}

function tryPushBossCastCatchall(e, act, ctx) {
  const { ewx, ewy, twx, twy, animDur, remainMs, rarity, skillName } = act;
  if (isLocomotionActionName(skillName)) return;
  if (isDistantSafeSerpentSummonChannel(e, dist2d(ctx.px, ctx.py, ewx, ewy))) return;
  const bcFp = (e.id || 0) + '_' + (e.actionPtr || 0);
  const bcName = (skillName || 'boss-cast') + '~catchall';
  const bcR = Math.max(ctx.minRadius, 240);
  const bcCover = dist2d(ctx.px, ctx.py, twx, twy) <= bcR;
  if (
    (!dodgedActions.has(bcFp) || bcCover) &&
    !(animDur > 0 && remainMs > ctx.lookahead) &&
    !(CATCHALL_TAME_ON && _catchallSuppressed(e.id || 0, bcName, ctx.entities))
  ) {
    ctx.out.push({
      kind: 'boss_telegraph',
      tag: 'SLAM',
      impactX: twx,
      impactY: twy,
      radius: bcR,
      etaMs: Math.max(0, remainMs),
      totalDurMs: animDur * 1000,
      score: 11,
      name: bcName,
      sourceRarity: rarity,
      entityId: e.id || 0,
      fingerprint: bcFp,
    });
  }
}

function tryPushDirectionalGeoTelegraph(e, act, treatAsBoss, aoeFp, ctx) {
  const { ewx, ewy, twx, twy, animDur, remainMs, geoShape, effectiveRadius, rarity, skillName } = act;
  if (geoShape === 3) {
    let dirX = twx - ewx;
    let dirY = twy - ewy;
    let dirLen = Math.sqrt(dirX * dirX + dirY * dirY);
    if (dirLen < 1 && typeof e.rotationZ === 'number') {
      dirX = Math.cos(e.rotationZ);
      dirY = Math.sin(e.rotationZ);
      dirLen = 1;
    }
    if (dirLen < 1) return true;
    const ux = dirX / dirLen;
    const uy = dirY / dirLen;
    ctx.out.push({
      kind: treatAsBoss ? 'boss_telegraph' : 'rare_telegraph',
      tag: 'BEAM',
      geometryShape: 3,
      useExactSat: true,
      beamStartX: ewx,
      beamStartY: ewy,
      beamEndX: ewx + ux * effectiveRadius,
      beamEndY: ewy + uy * effectiveRadius,
      beamDirX: ux,
      beamDirY: uy,
      beamHalfWidth: resolveBeamHalfWidth(skillName, e),
      impactX: ewx + ux * effectiveRadius * 0.5,
      impactY: ewy + uy * effectiveRadius * 0.5,
      radius: effectiveRadius,
      etaMs: Math.max(0, remainMs),
      totalDurMs: animDur * 1000,
      score: treatAsBoss ? 12 : 7,
      name: skillName,
      sourceRarity: rarity,
      entityId: e.id || 0,
      fingerprint: aoeFp,
    });
    return true;
  }

  if (geoShape === 2) {
    const dirX = twx - ewx;
    const dirY = twy - ewy;
    const dirLen = Math.sqrt(dirX * dirX + dirY * dirY);
    if (dirLen < 1) return true;
    const halfAngle = (((e.geometryAngle > 0 ? e.geometryAngle : 120) / 2) * Math.PI) / 180;
    ctx.out.push({
      kind: treatAsBoss ? 'boss_telegraph' : 'rare_telegraph',
      tag: 'CONE',
      geometryShape: geoShape,
      impactX: ewx + (dirX / dirLen) * effectiveRadius * 0.5,
      impactY: ewy + (dirY / dirLen) * effectiveRadius * 0.5,
      radius: effectiveRadius,
      coneOriginX: ewx,
      coneOriginY: ewy,
      coneDirX: dirX / dirLen,
      coneDirY: dirY / dirLen,
      coneHalfAngle: halfAngle,
      etaMs: Math.max(0, remainMs),
      totalDurMs: animDur * 1000,
      score: treatAsBoss ? 12 : 7,
      name: skillName,
      sourceRarity: rarity,
      entityId: e.id || 0,
      fingerprint: aoeFp,
    });
    return true;
  }
  return false;
}

function tryCollectGeometryTelegraph(e, act, bossCatchallArmed, ctx) {
  const {
    ewx,
    ewy,
    twx,
    twy,
    hasTarget,
    animDur,
    remainMs,
    hasGeo,
    geoShape,
    effectiveRadius,
    rarity,
    isBoss,
    isRareElite,
    skillName,
  } = act;

  if (effectiveRadius <= 0 || effectiveRadius < ctx.minRadius) {
    if (isBoss && (ctx.mode === 'boss' || ctx.mode === 'rare') && bossCatchallArmed && CFG.catBossTelegraphs) {
      tryPushBossCastCatchall(e, act, ctx);
    }
    return;
  }

  let treatAsBoss = false;
  if (isBoss) {
    if (!CFG.catBossTelegraphs || rarity < (CFG.bossMinRarity ?? RARITY_UNIQUE)) return;
    treatAsBoss = true;
  } else if (isRareElite) {
    if (!CFG.catRareEliteTelegraphs || rarity < (CFG.rareEliteMinRarity ?? RARITY_MAGIC)) return;
  } else if (ctx.mode === 'boss' && CFG.bossAreaTreatNormalAsHazard && rarity === RARITY_NORMAL) {
    treatAsBoss = true;
  } else {
    return;
  }
  if (remainMs > ctx.lookahead && animDur > 0) return;
  const aoeFp = (e.id || 0) + '_' + (e.actionPtr || 0);
  if (dodgedActions.has(aoeFp) && !ctx.inDoubleDodgeWindow) return;

  if (hasGeo && tryPushDirectionalGeoTelegraph(e, act, treatAsBoss, aoeFp, ctx)) return;

  const innerSafeRadius = hasGeo && geoShape === 4 ? resolveDonutInnerSafeRadius(skillName, effectiveRadius, e) : 0;
  const isSelfCentered = hasGeo && (e.geometryCentreType === 2 || (geoShape === 4 && !hasTarget));
  ctx.out.push({
    kind: treatAsBoss ? 'boss_telegraph' : 'rare_telegraph',
    tag: geoShape === 4 ? 'NOVA' : 'SLAM',
    ...(hasGeo ? { geometryShape: geoShape } : {}),
    ...(innerSafeRadius > 0 ? { innerSafeRadius } : {}),
    impactX: isSelfCentered ? ewx : twx,
    impactY: isSelfCentered ? ewy : twy,
    radius: effectiveRadius,
    etaMs: Math.max(0, remainMs),
    totalDurMs: animDur * 1000,
    score: treatAsBoss ? 12 : 7,
    name: skillName,
    sourceRarity: rarity,
    entityId: e.id || 0,
    fingerprint: aoeFp,
  });
}

function isHiddenLeapingBoss(e) {
  if (!e || e.isHiddenMonster !== true) return false;
  if (
    e.isFriendly === true ||
    e.isAllied === true ||
    e.isMine === true ||
    e.isHostile === false ||
    e.entityType === 'MonsterFriendly' ||
    e.entitySubtype === 'MonsterFriendly' ||
    e.reaction === 1
  ) {
    return false;
  }
  if (getEntityRarity(e) < RARITY_UNIQUE) return false;
  const anim = `${e.animationName || ''} ${e.currentActionName || ''} ${e.actionSkillName || ''}`;
  return HIDDEN_BOSS_LEAP_RX.test(anim);
}

function _pushHiddenLeapTelegraph(e, ewx, ewy, ctx) {
  const ltx = Number(e.actionTargetX);
  const lty = Number(e.actionTargetY);
  const validLeapTarget = isValidActionTargetGrid(e, ltx, lty);
  const landX = validLeapTarget ? ltx * G2W : ewx;
  const landY = validLeapTarget ? lty * G2W : ewy;
  const leapR = 33 * G2W;
  if (dist2d(ctx.px, ctx.py, landX, landY) > leapR + ctx.rollDistGrid * G2W + 140) return;
  const animSpd = deriveMonsterAnimSpeed(e);
  const aDur = Number(e.animationDuration) || 0;
  const aProg = Number(e.animationProgress) || 0;
  const eta = aDur > 0 ? Math.max(120, ((aDur - aProg) * 1000) / animSpd) : 450;
  ctx.out.push({
    kind: 'boss_telegraph',
    tag: 'SLAM',
    impactX: landX,
    impactY: landY,
    radius: leapR,
    etaMs: eta,
    totalDurMs: aDur > 0 ? (aDur * 1000) / animSpd : 900,
    score: 14,
    sev: 2,
    name: (e.actionSkillName || e.animationName || 'boss_leap_slam') + '~leap',
    sourceRarity: RARITY_UNIQUE,
    entityId: e.id || 0,
    fingerprint: (e.id || 0) + '_leap_' + (e.actionPtr || e.animationName || 0),
  });
}

const TITAN_PALM_SLAM_RX = /EASTitanFissueSlam|GATitanBossSlap/i;
const TITAN_MEGA_BLAST_RX = /GSTitanBossMegaBlast/i;
const RUDJA_FLAMETHROWER_RX = /EASRudjaFlamethrower(?:Left|Right)|GSRudja(?:Inner)?Flamethrower/i;
const EXECUTIONER_GUILLOTINE_RX = /EASExecutionerGuillotineDrop/i;
const EXECUTIONER_MEGA_SLAM_RX = /GAExecutionerMegaSlam|ExecutionerGATriggered[123]/i;
const VALEN_CHARGED_SLAM_RX = /GATwilightExecutionerConquerorsChargedSlam/i;
const PERENNIAL_SWORD_SLAM_RX = /GAPerennialKingSwordSlam(?:Cascade)?/i;
const RATHBREAKER_SLAM_RX = /EAARathbreakerLacerateSlam|GARathbreaker(?:Slam|EnrageSlam)/i;
const EXECUTIONER_SCALED_SLAM_RX = /MAASExecutionerBossTriggerSlam|GAExecutionerSlam/i;
const BARON_HUMAN_THRUST_RX = /(?:GA|MPA)BaronHumanEpicThrust(?:Proj)?/i;
const MASTODON_CHARGE_RX = /MastodonCharge|GAMastodonChargeShape/i;
const PERENNIAL_DOUBLE_DASH_RX = /DTTPerennialKingDash|GAPerennialKingDashSlash2?/i;
const LACHLANN_RETURN_SLAM_RX = /BitterGuySlam(?:Back)?|GABitterGuyConquerorsLightningSlam/i;
const DEVOURER_BURROW_RX = /MudBurrowerEpicBurrow(?:NoRetarget|TriggerGA)/i;
const RUDJA_META_RX = /RudjaDreadEngineer/i;
const RUDJA_ENRAGE_PURSUIT_RX = /(?:EAA|MAA)SRudjaEnragedAttacks|GSRudjaSuicideExplode/i;
const PERENNIAL_BIG_BEAM_INTRO_RX = /CTSPerennialKingStance2|GSPerennialKingBigBeamIntro|ChangeToStance2/i;
const PERENNIAL_BIG_BEAM_RX = /GSPerennialKingBigBeam(?!Intro)/i;
const ASINIA_DELAYED_BLAST_RX = /EASWifeMonsterDelayedBlast|GSWifeMonsterDelayedBlast(?:Large)?/i;
const ASINIA_APPARITION_META_RX = /WifeMonsterApparition/i;
const BARON_FOG_SKILL_RX = /EASBaronBossHowlFogFade|TCBaronBossHowlChargeOut|GABaronBossFogDash/i;
const BARON_WOLF_FORM_RX = /BaronBossCorruptedWolfForm/i;
const BARON_FOG_BORDER_RX = /fog_border\.ao|BaronBossCorruptedWolfFogDaemon/i;
const BARON_FOG_CLONE_RX = /BaronPhase3FogClone/i;
const DRAVEN_CLEAVE_FAN_RX = /HusbandMonsterCleave(?:Empowered)?/i;
const DRAVEN_APPARITION_META_RX = /HusbandMonsterApparition/i;
const VINE_CASCADE_RX = /GTVoodooKingVineCascade/i;
const FARIDUN_SPEAR_THROW_RX = /(?:EAA|MPW|GA)FarudinSpearThrow(?:Impact)?/i;
const RAM_GIANT_WHEEL_SLAM_RX = /RamGiantWheelSlam(?:Impact)?/i;
const FROST_WRAITH_EXPLODE_RX = /GraveyardSpookyGhostExplode/i;
const FUNGUS_VINE_SLAM_RX = /GAFungusBehemothVine(?:RARE)?Slam/i;
const TITAN_ARM_SWEEP_STAB_RX = /MAASTitanBossArmSweepSlamLeft|TitanBossArmSweepStabImpact/i;
const BARON_ICICLE_STAB_RX = /GTBaronBossIcicles|GABaronBossIciclesStab/i;
const BARON_MOONBEAMS_RX = /EASBaronCorruptWolfMoonbeams(?:Red)?/i;
const RUST_KING_COMBO_RX = /RustKingMeleeCombo|RustKingCombo(?:GT|EDS)(?:Near|Medium|Far|Extended)/i;
const RUST_KING_CASCADE_RX = /RustKingClawCascade(?:GA|EAA|GTMedium|GTFar|EDSMedium|EDSFar)?/i;
const SWEEPING_FLAME_BREATH_RX = /GiantSnakeBossFlameBreath/i;
const TITAN_CHISEL_SLAM_RX = /GATitanBossChiselSlam/i;
const TITAN_ARM_SLAM_WAVE_RX = /GATitanArmSlam[23]/i;
const FORSAKEN_CYCLONE_RX = /ForsakenCyclone/i;
const GIANT_SNAKE_ARM_SWEEP_RX = /MAASGiantSnakeBossSweep(?:Left|Right)/i;
const PERENNIAL_KING_BEACON_TOSS_RX = /EASPerennialKingBeaconToss/i;
const PERENNIAL_KING_BEACON_BOLTS_RX = /EASPerennialKingBeaconBolts|EDSPerennialKingBeaconLightningBolt/i;
const PERENNIAL_KING_BEACON_ENTITY_RX = /PerennialKingStage2\/PerennialKingBeacon/i;
const VRIL_WISP_SUICIDE_RX = /TitanGrottoWispSuicideExplode/i;
const VRIL_WISP_MONSTER_RX = /Monsters\/Wisp\/(?:TitanBossWisp|TitanGrottoWisp_)/i;
const FORSAKEN_DOUBLE_LACERATE_RX = /EASForsakenSonDoubleLacerate/i;
const FORSAKEN_GROUND_SLAM_RX = /(?:ForsakenSon|Azarian).*GroundSlam/i;
const EKBAB_HEAVY_STRIKE_RX = /(?:EAS|GA)Ekbab.*HeavyStrike/i;
const NON_DAMAGE_BOSS_EMPTY_ACTION_RX =
  /EASVoodooKingSummon(?:DeathAura)?Effigy|EASVoodooKingHexNo(?:Movement|Standing)Allowed|EASFungusBehemoth(?:Backup|Teleport)|EASBaronBossHowl|EASCrowbellRoar|EASPerennialKingIntro|EASDoryaniMount|EASExecuteStance|EASVoodooKingPhaseTransition|EASBalbalaVanish|EASArbiterPhaseIdle|EASXeshtOpenPortals|EASFaridunOlrothCloneSplit|EASOlrothCloneSplit/i;

export function isNonDamageBossEmptyAction(skillName) {
  return typeof skillName === 'string' && skillName.length > 0 && NON_DAMAGE_BOSS_EMPTY_ACTION_RX.test(skillName);
}

const BOSS_DASH_TO_TARGET_RX = /^(?:DTT|Dash(?:Attack)?ToTarget)/i;
const BOSS_TELEPORT_TO_TARGET_RX = /^(?:Teleport|Blink|PhaseRunTeleport)(?:ToTarget)?/i;
const BOSS_SHIELD_TABLE_CHARGE_RX =
  /^(?:TC(?:Rathbreaker|Ignaduk|SwollenMiller|BaronBoss)|RathbreakerCharge|SwollenMillerCharge|CrowbellBellCharge|PaleFrogShieldCharge|BrambleRhoaTableCharge)/i;
const MONSTER_VOLLEY_SKILL_RX = /(?:Projectile|Barrage|Volley|Salvo|Spray|Shot|Spit|Arrow|Bolt|Shard|Spark|Spike)/i;

function isBossSpecialTelegraphSkill(skillName) {
  if (!skillName) return false;
  return (
    TITAN_PALM_SLAM_RX.test(skillName) ||
    TITAN_MEGA_BLAST_RX.test(skillName) ||
    RUDJA_FLAMETHROWER_RX.test(skillName) ||
    EXECUTIONER_GUILLOTINE_RX.test(skillName) ||
    EXECUTIONER_MEGA_SLAM_RX.test(skillName) ||
    VALEN_CHARGED_SLAM_RX.test(skillName) ||
    PERENNIAL_SWORD_SLAM_RX.test(skillName) ||
    RATHBREAKER_SLAM_RX.test(skillName) ||
    EXECUTIONER_SCALED_SLAM_RX.test(skillName) ||
    BARON_HUMAN_THRUST_RX.test(skillName) ||
    MASTODON_CHARGE_RX.test(skillName) ||
    PERENNIAL_DOUBLE_DASH_RX.test(skillName) ||
    LACHLANN_RETURN_SLAM_RX.test(skillName) ||
    DEVOURER_BURROW_RX.test(skillName) ||
    RUDJA_ENRAGE_PURSUIT_RX.test(skillName) ||
    PERENNIAL_BIG_BEAM_INTRO_RX.test(skillName) ||
    PERENNIAL_BIG_BEAM_RX.test(skillName) ||
    BARON_FOG_SKILL_RX.test(skillName) ||
    DRAVEN_CLEAVE_FAN_RX.test(skillName) ||
    VINE_CASCADE_RX.test(skillName) ||
    TITAN_ARM_SWEEP_STAB_RX.test(skillName) ||
    BARON_ICICLE_STAB_RX.test(skillName) ||
    BARON_MOONBEAMS_RX.test(skillName) ||
    RUST_KING_COMBO_RX.test(skillName) ||
    RUST_KING_CASCADE_RX.test(skillName) ||
    SWEEPING_FLAME_BREATH_RX.test(skillName) ||
    TITAN_CHISEL_SLAM_RX.test(skillName) ||
    TITAN_ARM_SLAM_WAVE_RX.test(skillName) ||
    FORSAKEN_CYCLONE_RX.test(skillName) ||
    GIANT_SNAKE_ARM_SWEEP_RX.test(skillName) ||
    PERENNIAL_KING_BEACON_TOSS_RX.test(skillName) ||
    PERENNIAL_KING_BEACON_BOLTS_RX.test(skillName) ||
    FORSAKEN_DOUBLE_LACERATE_RX.test(skillName) ||
    FORSAKEN_GROUND_SLAM_RX.test(skillName) ||
    EKBAB_HEAVY_STRIKE_RX.test(skillName) ||
    Boolean(matchBossGeometrySpec(skillName)) ||
    BOSS_DASH_TO_TARGET_RX.test(skillName) ||
    BOSS_TELEPORT_TO_TARGET_RX.test(skillName) ||
    BOSS_SHIELD_TABLE_CHARGE_RX.test(skillName)
  );
}

function isEliteSpecialTelegraphSkill(skillName) {
  if (!skillName) return false;
  return (
    FARIDUN_SPEAR_THROW_RX.test(skillName) ||
    RAM_GIANT_WHEEL_SLAM_RX.test(skillName) ||
    FROST_WRAITH_EXPLODE_RX.test(skillName) ||
    FUNGUS_VINE_SLAM_RX.test(skillName)
  );
}

function _resolveActorActionTarget(e, ewx, ewy, ctx) {
  const tx = Number(e.actionTargetX);
  const ty = Number(e.actionTargetY);
  if (isValidActionTargetGrid(e, tx, ty)) {
    return { hasTarget: true, twx: tx * G2W, twy: ty * G2W };
  }
  const rar = getEntityRarity(e);
  const sn = e.actionSkillName || e.currentActionName || e.name || '';
  if (rar >= RARITY_UNIQUE && isBossSpecialTelegraphSkill(sn)) {
    const specialMaxG =
      PERENNIAL_BIG_BEAM_INTRO_RX.test(sn) || PERENNIAL_BIG_BEAM_RX.test(sn) || BARON_FOG_SKILL_RX.test(sn) ? 205 : 160;
    if (dist2d(ewx, ewy, ctx.px, ctx.py) > specialMaxG * G2W) return null;
    return { hasTarget: false, twx: ctx.px, twy: ctx.py };
  }
  if (isEliteSpecialTelegraphSkill(sn)) {
    if (dist2d(ewx, ewy, ctx.px, ctx.py) > 90 * G2W) return null;
    return { hasTarget: false, twx: ctx.px, twy: ctx.py };
  }
  const gate =
    rar >= RARITY_RARE && (nameMatches(sn, SLAM_KEYWORDS) || nameMatches(sn, CHARGE_KEYWORDS))
      ? meleeReachWorld(e, e.actionSkillAoE || 0) + ctx.rollDistGrid * G2W
      : CFG.meleeRangeWorld || AUTO_DODGE_DEFAULTS.meleeRangeWorld;
  if (dist2d(ewx, ewy, ctx.px, ctx.py) > gate) return null;
  return { hasTarget: false, twx: ctx.px, twy: ctx.py };
}

function _recordDebugActorAction(e, ewx, ewy, ctx) {
  if (!CFG.debug) return;
  _dbgActions.push({
    n: (e.name || '').split('/').pop(),
    sk: e.actionSkillName || e.currentActionName || '?',
    aoe: e.actionSkillAoE || 0,
    geo: e.hasGeometryAttack ? e.geometryShape || 0 : 0,
    gr: Math.round(e.geometryRadius || 0),
    tgt: e.actionTargetX || e.actionTargetY ? 1 : 0,
    rar: getEntityRarity(e),
    d: Math.round(dist2d(ctx.px, ctx.py, ewx, ewy) / G2W),
  });
}

function _deriveBossSizeScale(e) {
  const explicitPct = Number(e.modelSizePct);
  if (Number.isFinite(explicitPct) && explicitPct > 0) {
    return Math.max(0.75, Math.min(2.2, explicitPct / 100));
  }
  const bMax = Math.max(Number(e.boundsX) || 0, Number(e.boundsY) || 0);
  if (bMax > 0) return Math.max(0.75, Math.min(2.2, bMax / 45));
  return 1.0;
}

function _buildBossLaneTelegraphHazard(e, act, skillName, ewx, ewy, facing, animSpd, rawDur, rawProg, ctx) {
  const padG = 4.5;

  if (TITAN_CHISEL_SLAM_RX.test(skillName)) {
    const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : 4200;
    const elapsedMs = rawDur > 0 ? (rawProg * 1000) / animSpd : Math.max(0, clipMs - (Number(act.remainMs) || 0));
    const firstMs = clipMs * (1267 / 4200);
    const lastMs = clipMs * (1284 / 4200) + 490;
    if (elapsedMs <= 0 || firstMs - elapsedMs > 1000 || lastMs - elapsedMs <= 0) return null;
    const bearing = facing - 0.55;
    const ux = Math.cos(bearing);
    const uy = Math.sin(bearing);
    const startOffW = Math.max(0, 18 * _deriveBossSizeScale(e) - padG) * G2W;
    const lenW = (70 + 2 * padG) * G2W;
    const halfW = (20 + padG) * G2W;
    const bx = ewx + ux * startOffW;
    const by = ewy + uy * startOffW;
    const ex = bx + ux * lenW;
    const ey = by + uy * lenW;
    return {
      kind: 'boss_telegraph',
      tag: 'CHISEL',
      name: skillName,
      beamStartX: bx,
      beamStartY: by,
      beamEndX: ex,
      beamEndY: ey,
      beamHalfWidth: halfW,
      beamDirX: ux,
      beamDirY: uy,
      impactX: (bx + ex) * 0.5,
      impactY: (by + ey) * 0.5,
      radius: halfW,
      etaMs: Math.max(0, firstMs - elapsedMs),
      totalDurMs: clipMs,
      score: 14,
      sev: 2,
      sourceRarity: act.rarity ?? RARITY_UNIQUE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_chisel_${e.actionPtr || 0}`,
    };
  }

  if (TITAN_ARM_SLAM_WAVE_RX.test(skillName)) {
    const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : 3600;
    const elapsedMs = rawDur > 0 ? (rawProg * 1000) / animSpd : Math.max(0, clipMs - (Number(act.remainMs) || 0));
    const firstMs = clipMs * (1638 / 3600);
    const lastMs = clipMs * (1643 / 3600) + 1140;
    if (elapsedMs <= 0 || lastMs - elapsedMs <= 0) return null;
    const bearing = facing + 0.48;
    const ux = Math.cos(bearing);
    const uy = Math.sin(bearing);
    const startOffW = Math.max(0, 20 * _deriveBossSizeScale(e) - padG) * G2W;
    const lenW = (90 + 2 * padG) * G2W;
    const halfW = (45 + padG) * G2W;
    const bx = ewx + ux * startOffW;
    const by = ewy + uy * startOffW;
    const ex = bx + ux * lenW;
    const ey = by + uy * lenW;
    return {
      kind: 'boss_telegraph',
      tag: 'ARMWAVE',
      name: skillName,
      beamStartX: bx,
      beamStartY: by,
      beamEndX: ex,
      beamEndY: ey,
      beamHalfWidth: halfW,
      beamDirX: ux,
      beamDirY: uy,
      impactX: (bx + ex) * 0.5,
      impactY: (by + ey) * 0.5,
      radius: halfW,
      etaMs: Math.max(0, firstMs - elapsedMs),
      totalDurMs: clipMs,
      score: 14,
      sev: 2,
      sourceRarity: act.rarity ?? RARITY_UNIQUE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_armwave_${e.actionPtr || 0}`,
    };
  }

  if (FORSAKEN_CYCLONE_RX.test(skillName)) {
    const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : 3566;
    const elapsedMs = rawDur > 0 ? (rawProg * 1000) / animSpd : Math.max(0, clipMs - (Number(act.remainMs) || 0));
    const lockMs = clipMs * (800 / 3566);
    const endMs = clipMs * (2422 / 3566);
    if (elapsedMs < lockMs || elapsedMs >= endMs) return null;
    const remainMs = endMs - elapsedMs;
    const ux = Math.cos(facing);
    const uy = Math.sin(facing);
    const lenW = (23 + Math.min(23, remainMs * 0.04)) * G2W;
    const halfW = 14 * G2W;
    const ex = ewx + ux * lenW;
    const ey = ewy + uy * lenW;
    return {
      kind: 'boss_telegraph',
      tag: 'CYCLONE',
      name: skillName,
      beamStartX: ewx,
      beamStartY: ewy,
      beamEndX: ex,
      beamEndY: ey,
      beamHalfWidth: halfW,
      beamDirX: ux,
      beamDirY: uy,
      impactX: (ewx + ex) * 0.5,
      impactY: (ewy + ey) * 0.5,
      radius: halfW,
      etaMs: Math.max(0, remainMs),
      totalDurMs: clipMs,
      unavoidableRoll: true,
      score: 11,
      sev: 1,
      sourceRarity: act.rarity ?? RARITY_UNIQUE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_cyclone_${e.actionPtr || 0}_${Math.floor(elapsedMs / 250)}`,
    };
  }

  return _buildBossSweepAndComboTelegraph(e, act, skillName, ewx, ewy, facing, animSpd, rawDur, rawProg, ctx);
}

function _buildMoonbeamAndRustKingTelegraph(e, act, skillName, ewx, ewy, facing, animSpd, rawDur, rawProg, ctx) {
  const padG = 4.5;

  if (BARON_MOONBEAMS_RX.test(skillName)) {
    const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : 6833;
    const elapsedMs = rawDur > 0 ? (rawProg * 1000) / animSpd : Math.max(0, clipMs - (Number(act.remainMs) || 0));
    if (elapsedMs < 0 || elapsedMs >= clipMs) return null;
    const pulseFracs = [0.16, 0.36, 0.56, 0.76];
    let pulseIdx = -1;
    let strikeMs = 0;
    for (let i = 0; i < pulseFracs.length; i++) {
      const t = clipMs * pulseFracs[i];
      if (elapsedMs <= t + 140) {
        pulseIdx = i;
        strikeMs = t;
        break;
      }
    }
    if (pulseIdx < 0 || strikeMs - elapsedMs > 1100) return null;
    const tx = act.hasTarget && Number.isFinite(act.twx) ? act.twx : Number.isFinite(ctx?.px) ? ctx.px : ewx;
    const ty = act.hasTarget && Number.isFinite(act.twy) ? act.twy : Number.isFinite(ctx?.py) ? ctx.py : ewy;
    return {
      kind: 'boss_telegraph',
      tag: 'MOONBEAM',
      name: skillName,
      impactX: tx,
      impactY: ty,
      radius: (14 + padG) * G2W,
      etaMs: Math.max(0, strikeMs - elapsedMs),
      totalDurMs: clipMs,
      score: 15,
      sev: 2,
      sourceRarity: act.rarity ?? RARITY_UNIQUE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_moonbeam_${e.actionPtr || 0}_${pulseIdx}`,
    };
  }

  if (RUST_KING_COMBO_RX.test(skillName) || RUST_KING_CASCADE_RX.test(skillName)) {
    const isCombo = RUST_KING_COMBO_RX.test(skillName);
    const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : isCombo ? 3600 : 3000;
    const elapsedMs = rawDur > 0 ? (rawProg * 1000) / animSpd : Math.max(0, clipMs - (Number(act.remainMs) || 0));
    const endMs = clipMs * 0.92 + 100;
    if (elapsedMs <= 0 || elapsedMs >= endMs) return null;
    const firstMs = clipMs * (isCombo ? 0.32 : 0.35);
    const circleMs = clipMs * (isCombo ? 0.65 : 0.68);
    const ux = Math.cos(facing);
    const uy = Math.sin(facing);
    const lenW = 75 * G2W;
    const halfW = (15 + padG) * G2W;
    const ex = ewx + ux * lenW;
    const ey = ewy + uy * lenW;
    const circleOffW = 32.5 * _deriveBossSizeScale(e) * G2W;
    return {
      kind: 'boss_telegraph',
      tag: 'RUSTSTRIKE',
      name: skillName,
      beamStartX: ewx,
      beamStartY: ewy,
      beamEndX: ex,
      beamEndY: ey,
      beamHalfWidth: halfW,
      beamDirX: ux,
      beamDirY: uy,
      impactX: (ewx + ex) * 0.5,
      impactY: (ewy + ey) * 0.5,
      radius: halfW,
      etaMs: Math.max(0, firstMs - elapsedMs),
      totalDurMs: clipMs,
      unavoidableRoll: true,
      score: 15,
      sev: 2,
      sourceRarity: act.rarity ?? RARITY_UNIQUE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_ruststrike_${e.actionPtr || 0}`,
      secondaryHazard: {
        kind: 'boss_telegraph',
        tag: 'RUSTSLAM',
        name: isCombo ? 'RustKingMeleeComboTriggerGA' : 'RustKingClawCascadeGA',
        impactX: ewx + ux * circleOffW,
        impactY: ewy + uy * circleOffW,
        radius: (15 + padG) * G2W,
        etaMs: Math.max(0, circleMs - elapsedMs),
        totalDurMs: clipMs,
        score: 14,
        sev: 2,
        sourceRarity: act.rarity ?? RARITY_UNIQUE,
        entityId: e.id || 0,
        fingerprint: `${e.id || 0}_rustslam_${e.actionPtr || 0}`,
      },
    };
  }

  return _buildTitanBlastAndStreamTelegraph(e, act, skillName, ewx, ewy, facing, animSpd, rawDur, rawProg, ctx);
}

function _buildTitanBlastAndStreamTelegraph(e, act, skillName, ewx, ewy, facing, animSpd, rawDur, rawProg, ctx) {
  const padG = 4.5;

  if (TITAN_MEGA_BLAST_RX.test(skillName)) {
    const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : 11166;
    const elapsedMs = rawDur > 0 ? (rawProg * 1000) / animSpd : Math.max(0, clipMs - (Number(act.remainMs) || 0));
    const windMs = clipMs * (3700 / 11166);
    const firstMs = clipMs * (5767 / 11166);
    const lastMs = clipMs * (6900 / 11166) + 250;
    if (elapsedMs < windMs || elapsedMs >= lastMs) return null;
    const etaMs = Math.max(0, firstMs - elapsedMs);
    const lenW = 150 * G2W;
    const ux = Math.cos(facing);
    const uy = Math.sin(facing);
    return {
      kind: 'boss_telegraph',
      tag: 'MEGABLAST',
      geometryShape: 2,
      name: skillName,
      impactX: ewx + ux * lenW * 0.5,
      impactY: ewy + uy * lenW * 0.5,
      radius: lenW,
      coneOriginX: ewx,
      coneOriginY: ewy,
      coneDirX: ux,
      coneDirY: uy,
      coneHalfAngle: (45 * Math.PI) / 180,
      etaMs,
      totalDurMs: clipMs,
      unavoidableRoll: etaMs > 450,
      score: 16,
      sev: 2,
      sourceRarity: act.rarity ?? RARITY_UNIQUE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_megablast_${e.actionPtr || 0}`,
    };
  }

  if (RUDJA_FLAMETHROWER_RX.test(skillName)) {
    const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : 3400;
    const elapsedMs = rawDur > 0 ? (rawProg * 1000) / animSpd : Math.max(0, clipMs - (Number(act.remainMs) || 0));
    const firstMs = clipMs * 0.28;
    const lastMs = clipMs * 0.88 + 120;
    if (elapsedMs <= 0 || firstMs - elapsedMs > 850 || elapsedMs >= lastMs) return null;
    const ux = Math.cos(facing);
    const uy = Math.sin(facing);
    const lenW = (52 + padG) * G2W;
    const halfW = (14 + padG) * G2W;
    const ex = ewx + ux * lenW;
    const ey = ewy + uy * lenW;
    const etaMs = Math.max(0, firstMs - elapsedMs);
    return {
      kind: 'boss_telegraph',
      tag: 'FLAMESTREAM',
      name: skillName,
      beamStartX: ewx,
      beamStartY: ewy,
      beamEndX: ex,
      beamEndY: ey,
      beamHalfWidth: halfW,
      beamDirX: ux,
      beamDirY: uy,
      impactX: (ewx + ex) * 0.5,
      impactY: (ewy + ey) * 0.5,
      radius: halfW,
      etaMs,
      totalDurMs: clipMs,
      unavoidableRoll: etaMs > 450,
      score: 14,
      sev: 2,
      sourceRarity: act.rarity ?? RARITY_UNIQUE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_flamestream_${e.actionPtr || 0}_${Math.floor(elapsedMs / 250)}`,
    };
  }

  if (EXECUTIONER_GUILLOTINE_RX.test(skillName)) {
    const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : 3200;
    const elapsedMs = rawDur > 0 ? (rawProg * 1000) / animSpd : Math.max(0, clipMs - (Number(act.remainMs) || 0));
    const strikeMs = clipMs * 0.62;
    if (elapsedMs <= 0 || elapsedMs > strikeMs + 350) return null;
    const tx = act.hasTarget && Number.isFinite(act.twx) ? act.twx : Number.isFinite(ctx?.px) ? ctx.px : ewx;
    const ty = act.hasTarget && Number.isFinite(act.twy) ? act.twy : Number.isFinite(ctx?.py) ? ctx.py : ewy;
    return {
      kind: 'boss_telegraph',
      tag: 'GUILLOTINE',
      name: skillName,
      impactX: tx,
      impactY: ty,
      radius: (18 + padG) * G2W,
      etaMs: Math.max(0, strikeMs - elapsedMs),
      totalDurMs: clipMs,
      unavoidableRoll: true,
      score: 16,
      sev: 2,
      sourceRarity: act.rarity ?? RARITY_UNIQUE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_guillotine_${e.actionPtr || 0}`,
    };
  }

  return (
    _buildProgressiveAndChargedSlamTelegraph(e, act, skillName, ewx, ewy, facing, animSpd, rawDur, rawProg) ||
    _buildScaledAxeAndExecSlamTelegraph(e, act, skillName, ewx, ewy, facing, animSpd, rawDur, rawProg) ||
    _buildGeonorThrustAndChargeTelegraph(e, act, skillName, ewx, ewy, facing, animSpd, rawDur, rawProg) ||
    _buildReturnSlamAndBurrowTelegraph(e, act, skillName, ewx, ewy, facing, animSpd, rawDur, rawProg) ||
    _buildRudjaEnrageAndBigBeamTelegraph(e, act, skillName, ewx, ewy, facing, animSpd, rawDur, rawProg) ||
    _buildDravenFanAndVineCascadeTelegraph(e, act, skillName, ewx, ewy, facing, animSpd, rawDur, rawProg)
  );
}

function _buildProgressiveAndChargedSlamTelegraph(e, act, skillName, ewx, ewy, facing, animSpd, rawDur, rawProg) {
  const padG = 4.5;
  const ux = Math.cos(facing);
  const uy = Math.sin(facing);

  if (EXECUTIONER_MEGA_SLAM_RX.test(skillName)) {
    const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : 4366;
    const elapsedMs = rawDur > 0 ? (rawProg * 1000) / animSpd : Math.max(0, clipMs - (Number(act.remainMs) || 0));
    const contactMs = clipMs * (2968 / 4366);
    const endMs = clipMs * (3404 / 4366) + 140;
    if (elapsedMs <= 0 || contactMs - elapsedMs > 2250 || elapsedMs > endMs) return null;
    const targetUntilMs = clipMs * (1947 / 4366);
    const scaleRatio = _deriveBossSizeScale(e) / 1.6;
    const fwdG = 37.7 * scaleRatio;
    const planted = elapsedMs >= targetUntilMs;
    const ix = planted ? ewx + ux * fwdG * G2W : ewx;
    const iy = planted ? ewy + uy * fwdG * G2W : ewy;
    const radW = (planted ? 44 + padG : 22 + fwdG + padG) * G2W;
    let innerSafeW = 0;
    if (planted) {
      if (elapsedMs > clipMs * (3258 / 4366) + 80) innerSafeW = (36 - padG) * G2W;
      else if (elapsedMs > clipMs * (3121 / 4366) + 80) innerSafeW = (28 - padG) * G2W;
      else if (elapsedMs > contactMs + 80) innerSafeW = (22 - padG) * G2W;
    }
    return {
      kind: 'boss_telegraph',
      tag: 'MEGASLAM',
      geometryShape: innerSafeW > 0 ? 4 : 0,
      name: skillName,
      impactX: ix,
      impactY: iy,
      radius: radW,
      innerSafeRadius: innerSafeW,
      etaMs: Math.max(0, contactMs - elapsedMs),
      totalDurMs: clipMs,
      unavoidableRoll: true,
      score: 16,
      sev: 2,
      sourceRarity: act.rarity ?? RARITY_UNIQUE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_megaslam_${e.actionPtr || 0}_${innerSafeW > 0 ? Math.round(innerSafeW) : 0}`,
    };
  }

  if (VALEN_CHARGED_SLAM_RX.test(skillName)) {
    const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : 4366;
    const elapsedMs = rawDur > 0 ? (rawProg * 1000) / animSpd : Math.max(0, clipMs - (Number(act.remainMs) || 0));
    const contactMs = clipMs * (2968 / 4366);
    const endMs = contactMs + 540;
    if (elapsedMs <= 0 || contactMs - elapsedMs > 2250 || elapsedMs > endMs) return null;
    const targetUntilMs = clipMs * (1947 / 4366);
    const fwdG = 37.7 * (_deriveBossSizeScale(e) / 1.6);
    const planted = elapsedMs >= targetUntilMs;
    return {
      kind: 'boss_telegraph',
      tag: 'CHARGEDSLAM',
      name: skillName,
      impactX: planted ? ewx + ux * fwdG * G2W : ewx,
      impactY: planted ? ewy + uy * fwdG * G2W : ewy,
      radius: (planted ? 50 + padG : 50 + fwdG + padG) * G2W,
      etaMs: Math.max(0, contactMs - elapsedMs),
      totalDurMs: clipMs,
      unavoidableRoll: false,
      score: 16,
      sev: 2,
      sourceRarity: act.rarity ?? RARITY_UNIQUE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_chargedslam_${e.actionPtr || 0}`,
    };
  }

  if (PERENNIAL_SWORD_SLAM_RX.test(skillName)) {
    const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : 6900;
    const elapsedMs = rawDur > 0 ? (rawProg * 1000) / animSpd : Math.max(0, clipMs - (Number(act.remainMs) || 0));
    const stage1Ms = clipMs * (2130 / 6900);
    const stage1End = stage1Ms + 140;
    const stage2Ms = clipMs * (5333 / 6900);
    const stage2End = stage2Ms + 140;
    if (elapsedMs <= 0 || elapsedMs > stage2End) return null;
    const fwdG = 16.1 * (_deriveBossSizeScale(e) / 1.15);
    const planted = elapsedMs >= clipMs * (1652 / 6900);
    const ix = planted ? ewx + ux * fwdG * G2W : ewx;
    const iy = planted ? ewy + uy * fwdG * G2W : ewy;
    if (elapsedMs <= stage1End) {
      if (stage1Ms - elapsedMs > 1500) return null;
      return {
        kind: 'boss_telegraph',
        tag: 'SWORDSLAM',
        name: skillName,
        impactX: ix,
        impactY: iy,
        radius: 28 * G2W,
        etaMs: Math.max(0, stage1Ms - elapsedMs),
        totalDurMs: clipMs,
        unavoidableRoll: true,
        score: 16,
        sev: 2,
        sourceRarity: act.rarity ?? RARITY_UNIQUE,
        entityId: e.id || 0,
        fingerprint: `${e.id || 0}_swordslam_${e.actionPtr || 0}`,
      };
    }
    return {
      kind: 'boss_telegraph',
      tag: 'SWORDRING',
      geometryShape: 4,
      name: 'GAPerennialKingSwordSlamCascade',
      impactX: ix,
      impactY: iy,
      radius: (70 + padG) * G2W,
      innerSafeRadius: (20 - padG) * G2W,
      etaMs: Math.max(0, stage2Ms - elapsedMs),
      totalDurMs: clipMs,
      unavoidableRoll: true,
      score: 16,
      sev: 2,
      sourceRarity: act.rarity ?? RARITY_UNIQUE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_swordring_${e.actionPtr || 0}`,
    };
  }

  return null;
}

function _buildScaledAxeAndExecSlamTelegraph(e, act, skillName, ewx, ewy, facing, animSpd, rawDur, rawProg) {
  const padG = 4.5;
  const ux = Math.cos(facing);
  const uy = Math.sin(facing);

  if (RATHBREAKER_SLAM_RX.test(skillName)) {
    const isEnrage = _RX_H24.test(skillName);
    const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : isEnrage ? 2000 : 7000;
    const elapsedMs = rawDur > 0 ? (rawProg * 1000) / animSpd : Math.max(0, clipMs - (Number(act.remainMs) || 0));
    if (isEnrage) {
      const contactMs = clipMs * (1234 / 2000);
      if (elapsedMs <= 0 || contactMs - elapsedMs > 1200 || elapsedMs > contactMs + 470) return null;
      const lenW = 75 * G2W;
      const halfW = (13 + padG) * G2W;
      const ex = ewx + ux * lenW;
      const ey = ewy + uy * lenW;
      return {
        kind: 'boss_telegraph',
        tag: 'AXESLAM',
        name: skillName,
        beamStartX: ewx,
        beamStartY: ewy,
        beamEndX: ex,
        beamEndY: ey,
        beamHalfWidth: halfW,
        beamDirX: ux,
        beamDirY: uy,
        impactX: (ewx + ex) * 0.5,
        impactY: (ewy + ey) * 0.5,
        radius: halfW,
        etaMs: Math.max(0, contactMs - elapsedMs),
        totalDurMs: clipMs,
        unavoidableRoll: true,
        score: 16,
        sev: 2,
        sourceRarity: act.rarity ?? RARITY_UNIQUE,
        entityId: e.id || 0,
        fingerprint: `${e.id || 0}_axeslam_${e.actionPtr || 0}`,
      };
    }
    const openEndMs = clipMs * (3589 / 7000);
    const slamMs = clipMs * (5500 / 7000);
    if (elapsedMs <= 0 || elapsedMs > slamMs + 470) return null;
    if (elapsedMs < openEndMs) {
      const lac1 = clipMs * (2496 / 7000);
      const lac2 = clipMs * (3224 / 7000);
      const nextLac = elapsedMs <= lac1 + 225 ? lac1 : lac2;
      if (nextLac - elapsedMs > 1100) return null;
      const lenW = 100 * G2W;
      const halfW = (3 + padG) * G2W;
      const ex = ewx + ux * lenW;
      const ey = ewy + uy * lenW;
      return {
        kind: 'boss_telegraph',
        tag: 'LACERATE',
        name: skillName,
        beamStartX: ewx,
        beamStartY: ewy,
        beamEndX: ex,
        beamEndY: ey,
        beamHalfWidth: halfW,
        beamDirX: ux,
        beamDirY: uy,
        impactX: (ewx + ex) * 0.5,
        impactY: (ewy + ey) * 0.5,
        radius: halfW,
        etaMs: Math.max(0, nextLac - elapsedMs),
        totalDurMs: clipMs,
        unavoidableRoll: false,
        score: 14,
        sev: 2,
        sourceRarity: act.rarity ?? RARITY_UNIQUE,
        entityId: e.id || 0,
        fingerprint: `${e.id || 0}_rathlac_${e.actionPtr || 0}_${nextLac === lac1 ? 1 : 2}`,
      };
    }
    const lenW = 82 * G2W;
    const halfW = (13 + padG) * G2W;
    const ex = ewx + ux * lenW;
    const ey = ewy + uy * lenW;
    return {
      kind: 'boss_telegraph',
      tag: 'AXESLAM',
      name: 'GARathbreakerSlam',
      beamStartX: ewx,
      beamStartY: ewy,
      beamEndX: ex,
      beamEndY: ey,
      beamHalfWidth: halfW,
      beamDirX: ux,
      beamDirY: uy,
      impactX: (ewx + ex) * 0.5,
      impactY: (ewy + ey) * 0.5,
      radius: halfW,
      etaMs: Math.max(0, slamMs - elapsedMs),
      totalDurMs: clipMs,
      unavoidableRoll: true,
      score: 16,
      sev: 2,
      sourceRarity: act.rarity ?? RARITY_UNIQUE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_rathslam_${e.actionPtr || 0}`,
    };
  }

  if (EXECUTIONER_SCALED_SLAM_RX.test(skillName)) {
    const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : 2766;
    const elapsedMs = rawDur > 0 ? (rawProg * 1000) / animSpd : Math.max(0, clipMs - (Number(act.remainMs) || 0));
    const contactMs = clipMs * (1332 / 2766);
    if (elapsedMs <= 0 || elapsedMs > contactMs + 569) return null;
    const lenW = (94.5 + padG) * G2W;
    const halfW = (20 + padG) * G2W;
    const ex = ewx + ux * lenW;
    const ey = ewy + uy * lenW;
    return {
      kind: 'boss_telegraph',
      tag: 'EXECSLAM',
      name: skillName,
      beamStartX: ewx,
      beamStartY: ewy,
      beamEndX: ex,
      beamEndY: ey,
      beamHalfWidth: halfW,
      beamDirX: ux,
      beamDirY: uy,
      impactX: (ewx + ex) * 0.5,
      impactY: (ewy + ey) * 0.5,
      radius: halfW,
      etaMs: Math.max(0, contactMs - elapsedMs),
      totalDurMs: clipMs,
      unavoidableRoll: true,
      score: 16,
      sev: 2,
      sourceRarity: act.rarity ?? RARITY_UNIQUE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_execslam_${e.actionPtr || 0}`,
    };
  }

  return null;
}

function _buildGeonorThrustAndChargeTelegraph(e, act, skillName, ewx, ewy, facing, animSpd, rawDur, rawProg) {
  const ux = Math.cos(facing);
  const uy = Math.sin(facing);

  if (BARON_HUMAN_THRUST_RX.test(skillName)) {
    const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : 2800;
    const elapsedMs = rawDur > 0 ? (rawProg * 1000) / animSpd : Math.max(0, clipMs - (Number(act.remainMs) || 0));
    const warnMs = clipMs * (1009 / 2800);
    const endMs = clipMs * (1532 / 2800) + 170;
    if (elapsedMs < warnMs || elapsedMs > endMs) return null;
    const strikeMs = clipMs * (1484 / 2800);
    const projMs = clipMs * (1532 / 2800);
    const sLenW = 28.5 * G2W;
    const sHalfW = 11.5 * G2W;
    const sEx = ewx + ux * sLenW;
    const sEy = ewy + uy * sLenW;
    const pStartW = 1.9 * G2W;
    const pLenW = 149 * G2W;
    const pHalfW = 8.5 * G2W;
    const pBx = ewx + ux * pStartW;
    const pBy = ewy + uy * pStartW;
    const pEx = pBx + ux * pLenW;
    const pEy = pBy + uy * pLenW;
    return {
      kind: 'boss_telegraph',
      tag: 'THRUST',
      name: 'GABaronHumanEpicThrust',
      beamStartX: ewx,
      beamStartY: ewy,
      beamEndX: sEx,
      beamEndY: sEy,
      beamHalfWidth: sHalfW,
      beamDirX: ux,
      beamDirY: uy,
      impactX: (ewx + sEx) * 0.5,
      impactY: (ewy + sEy) * 0.5,
      radius: sHalfW,
      etaMs: Math.max(0, strikeMs - elapsedMs),
      totalDurMs: clipMs,
      unavoidableRoll: true,
      score: 16,
      sev: 2,
      sourceRarity: act.rarity ?? RARITY_UNIQUE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_baronthrust_${e.actionPtr || 0}`,
      secondaryHazard: {
        kind: 'boss_telegraph',
        tag: 'GIGASTAB',
        name: 'MPABaronHumanEpicThrustProj',
        beamStartX: pBx,
        beamStartY: pBy,
        beamEndX: pEx,
        beamEndY: pEy,
        beamHalfWidth: pHalfW,
        beamDirX: ux,
        beamDirY: uy,
        impactX: (pBx + pEx) * 0.5,
        impactY: (pBy + pEy) * 0.5,
        radius: pHalfW,
        etaMs: Math.max(0, projMs - elapsedMs),
        totalDurMs: clipMs,
        unavoidableRoll: true,
        score: 16,
        sev: 2,
        sourceRarity: act.rarity ?? RARITY_UNIQUE,
        entityId: e.id || 0,
        fingerprint: `${e.id || 0}_gigastab_${e.actionPtr || 0}`,
      },
    };
  }

  if (MASTODON_CHARGE_RX.test(skillName)) {
    const isPrep = _RX_H25.test(String(e.animationName || '')) || (rawDur > 0 && rawDur >= 0.75);
    const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : isPrep ? 933 : 533;
    const elapsedMs = rawDur > 0 ? (rawProg * 1000) / animSpd : Math.max(0, clipMs - (Number(act.remainMs) || 0));
    if (elapsedMs < 0 || elapsedMs > clipMs + 100) return null;
    const lenW = (isPrep ? 80 : 40) * G2W;
    const halfW = 20 * G2W;
    const ex = ewx + ux * lenW;
    const ey = ewy + uy * lenW;
    return {
      kind: 'boss_telegraph',
      tag: 'TRAMPLE',
      name: skillName,
      beamStartX: ewx,
      beamStartY: ewy,
      beamEndX: ex,
      beamEndY: ey,
      beamHalfWidth: halfW,
      beamDirX: ux,
      beamDirY: uy,
      impactX: (ewx + ex) * 0.5,
      impactY: (ewy + ey) * 0.5,
      radius: halfW,
      etaMs: isPrep ? Math.max(0, clipMs - elapsedMs) : 0,
      totalDurMs: clipMs,
      unavoidableRoll: true,
      score: 15,
      sev: 2,
      sourceRarity: act.rarity ?? RARITY_UNIQUE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_trample_${e.actionPtr || 0}_${isPrep ? 'prep' : Math.floor(elapsedMs / 150)}`,
    };
  }

  if (PERENNIAL_DOUBLE_DASH_RX.test(skillName)) {
    const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : 2333;
    const elapsedMs = rawDur > 0 ? (rawProg * 1000) / animSpd : Math.max(0, clipMs - (Number(act.remainMs) || 0));
    const s1Ms = clipMs * (829 / 2333);
    const s2Ms = clipMs * (1442 / 2333);
    const inS1 = elapsedMs >= s1Ms - 700 && elapsedMs <= s1Ms + 90;
    const inS2 = elapsedMs >= s2Ms - 700 && elapsedMs <= s2Ms + 90;
    if (!inS1 && !inS2) return null;
    const mkSlash = (idx, strikeMs, radG, halfDeg) => {
      const lenW = radG * G2W;
      return {
        kind: 'boss_telegraph',
        tag: 'DASHSLASH',
        geometryShape: 2,
        name: idx === 1 ? 'GAPerennialKingDashSlash' : 'GAPerennialKingDashSlash2',
        impactX: ewx + ux * lenW * 0.5,
        impactY: ewy + uy * lenW * 0.5,
        radius: lenW,
        coneOriginX: ewx,
        coneOriginY: ewy,
        coneDirX: ux,
        coneDirY: uy,
        coneHalfAngle: (halfDeg * Math.PI) / 180,
        etaMs: Math.max(0, strikeMs - elapsedMs),
        totalDurMs: clipMs,
        unavoidableRoll: false,
        score: 15,
        sev: 2,
        sourceRarity: act.rarity ?? RARITY_UNIQUE,
        entityId: e.id || 0,
        fingerprint: `${e.id || 0}_dashslash${idx}_${e.actionPtr || 0}`,
      };
    };
    if (inS1) {
      const h1 = mkSlash(1, s1Ms, 33.6, 103);
      if (inS2) h1.secondaryHazard = mkSlash(2, s2Ms, 35.6, 105.5);
      return h1;
    }
    return mkSlash(2, s2Ms, 35.6, 105.5);
  }

  return null;
}

function _buildReturnSlamAndBurrowTelegraph(e, act, skillName, ewx, ewy, facing, animSpd, rawDur, rawProg) {
  const padG = 4.5;
  const ux = Math.cos(facing);
  const uy = Math.sin(facing);

  if (LACHLANN_RETURN_SLAM_RX.test(skillName)) {
    const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : 3166;
    const elapsedMs = rawDur > 0 ? (rawProg * 1000) / animSpd : Math.max(0, clipMs - (Number(act.remainMs) || 0));
    const frontMs = clipMs * (1037 / 3166);
    const backMs = clipMs * (2116 / 3166);
    if (elapsedMs <= 0 || elapsedMs > backMs + 150) return null;
    const mkBack = () => ({
      kind: 'boss_telegraph',
      tag: 'BACKSLAM',
      name: 'BitterGuySlamBack',
      impactX: ewx - ux * 17.4 * G2W,
      impactY: ewy - uy * 17.4 * G2W,
      radius: 27 * G2W,
      etaMs: Math.max(0, backMs - elapsedMs),
      totalDurMs: clipMs,
      unavoidableRoll: false,
      score: 16,
      sev: 2,
      sourceRarity: act.rarity ?? RARITY_UNIQUE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_backslam_${e.actionPtr || 0}`,
    });
    if (elapsedMs <= frontMs + 150) {
      const front = {
        kind: 'boss_telegraph',
        tag: 'RETURNSLAM',
        name: skillName,
        impactX: ewx + ux * 30.4 * G2W,
        impactY: ewy + uy * 30.4 * G2W,
        radius: 24.5 * G2W,
        etaMs: Math.max(0, frontMs - elapsedMs),
        totalDurMs: clipMs,
        unavoidableRoll: false,
        score: 16,
        sev: 2,
        sourceRarity: act.rarity ?? RARITY_UNIQUE,
        entityId: e.id || 0,
        fingerprint: `${e.id || 0}_returnslam_${e.actionPtr || 0}`,
      };
      if (backMs - elapsedMs <= 1050) front.secondaryHazard = mkBack();
      return front;
    }
    return backMs - elapsedMs <= 1050 ? mkBack() : null;
  }

  if (DEVOURER_BURROW_RX.test(skillName)) {
    const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : 4500;
    const elapsedMs = rawDur > 0 ? (rawProg * 1000) / animSpd : Math.max(0, clipMs - (Number(act.remainMs) || 0));
    const arriveMs = clipMs * (1200 / 4500);
    const hitMs = clipMs * (3000 / 4500);
    if (elapsedMs < arriveMs || elapsedMs > hitMs + 140) return null;
    return {
      kind: 'boss_telegraph',
      tag: 'BURROWLAND',
      name: skillName,
      impactX: ewx,
      impactY: ewy,
      radius: (30 + padG) * G2W,
      etaMs: Math.max(0, hitMs - elapsedMs),
      totalDurMs: clipMs,
      unavoidableRoll: false,
      score: 15,
      sev: 2,
      sourceRarity: act.rarity ?? RARITY_UNIQUE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_burrowland_${e.actionPtr || 0}`,
    };
  }

  return null;
}

function _buildRudjaEnrageAndBigBeamTelegraph(e, act, skillName, ewx, ewy, facing, animSpd, rawDur, rawProg) {
  const padG = 4.5;
  const ux = Math.cos(facing);
  const uy = Math.sin(facing);
  const meta = String(e.baseEntityPath || e.path || e.name || '');
  const animName = String(e.animationName || '');

  if (RUDJA_ENRAGE_PURSUIT_RX.test(skillName) || (RUDJA_META_RX.test(meta) && _RX_H26.test(animName))) {
    return {
      kind: 'boss_telegraph',
      tag: 'RUDJABOMB',
      name: 'GSRudjaSuicideExplode',
      impactX: ewx,
      impactY: ewy,
      radius: (18 + padG) * G2W,
      etaMs: 0,
      totalDurMs: 1200,
      unavoidableRoll: true,
      score: 15,
      sev: 2,
      sourceRarity: act.rarity ?? RARITY_UNIQUE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_rudjabomb_${e.actionPtr || 0}`,
    };
  }

  const isIntroBeam =
    PERENNIAL_BIG_BEAM_INTRO_RX.test(skillName) && (!_RX_H27.test(skillName) || _RX_H28.test(meta || skillName));
  const isRegBeam = !isIntroBeam && PERENNIAL_BIG_BEAM_RX.test(skillName);
  if (isIntroBeam || isRegBeam) {
    const defClip = isIntroBeam ? 2200 : 2500;
    const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : defClip;
    const elapsedMs = rawDur > 0 ? (rawProg * 1000) / animSpd : Math.max(0, clipMs - (Number(act.remainMs) || 0));
    const contactMs = clipMs * (isIntroBeam ? 1000 / 2200 : 1367 / 2500);
    const throughMs = clipMs * (isIntroBeam ? 1122 / 2200 : 1455 / 2500);
    const leadMs = isIntroBeam ? 1000 : 850;
    if (elapsedMs <= 0 || contactMs - elapsedMs > leadMs || elapsedMs > throughMs + 100) return null;
    const lenW = (200 + padG) * G2W;
    const halfW = (17 + padG) * G2W;
    const ex = ewx + ux * lenW;
    const ey = ewy + uy * lenW;
    return {
      kind: 'boss_telegraph',
      tag: 'BIGBEAM',
      name: isIntroBeam ? 'GSPerennialKingBigBeamIntro' : 'GSPerennialKingBigBeam',
      beamStartX: ewx,
      beamStartY: ewy,
      beamEndX: ex,
      beamEndY: ey,
      beamHalfWidth: halfW,
      beamDirX: ux,
      beamDirY: uy,
      impactX: (ewx + ex) * 0.5,
      impactY: (ewy + ey) * 0.5,
      radius: halfW,
      etaMs: Math.max(0, contactMs - elapsedMs),
      totalDurMs: clipMs,
      unavoidableRoll: elapsedMs >= contactMs,
      score: isIntroBeam ? 16 : 15,
      sev: 2,
      sourceRarity: act.rarity ?? RARITY_UNIQUE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_bigbeam_${isIntroBeam ? 'intro' : 'reg'}_${e.actionPtr || 0}`,
    };
  }

  if (_RX_H29.test(skillName)) {
    const lenW = 191 * G2W;
    const halfW = 23 * G2W;
    const ex = ewx + ux * lenW;
    const ey = ewy + uy * lenW;
    const remMs = Number(act.remainMs);
    return {
      kind: 'boss_telegraph',
      tag: 'FOGDASH',
      name: 'GABaronBossFogDash',
      beamStartX: ewx,
      beamStartY: ewy,
      beamEndX: ex,
      beamEndY: ey,
      beamHalfWidth: halfW,
      beamDirX: ux,
      beamDirY: uy,
      impactX: (ewx + ex) * 0.5,
      impactY: (ewy + ey) * 0.5,
      radius: halfW,
      etaMs: Number.isFinite(remMs) && remMs >= 0 ? Math.min(1100, remMs) : 650,
      totalDurMs: 1100,
      unavoidableRoll: false,
      score: 16,
      sev: 2,
      sourceRarity: act.rarity ?? RARITY_UNIQUE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_fogdash_${e.actionPtr || 0}`,
    };
  }

  return null;
}

function _buildDravenFanAndVineCascadeTelegraph(e, act, skillName, ewx, ewy, facing, animSpd, rawDur, rawProg) {
  const meta = String(e.baseEntityPath || e.path || e.name || '');

  if (DRAVEN_CLEAVE_FAN_RX.test(skillName)) {
    const isEmp = _RX_H30.test(skillName);
    const isApp = !isEmp && (DRAVEN_APPARITION_META_RX.test(meta) || rawDur >= 5.0);
    const defClip = isEmp ? 3066 : isApp ? 6233 : 2666;
    const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : defClip;
    const elapsedMs = rawDur > 0 ? (rawProg * 1000) / animSpd : Math.max(0, clipMs - (Number(act.remainMs) || 0));
    const scale = clipMs / defClip;
    const firstMs = (isApp ? 4900 : 1350) * scale;
    const lastMs = (isEmp ? 2200 : isApp ? 5070 : 1500) * scale;
    if (elapsedMs <= 0 || firstMs - elapsedMs > 850 || elapsedMs > lastMs + 100) return null;
    const offDeg = isEmp ? 5 : -54;
    const halfDeg = isEmp ? 110 : 105;
    const dirAng = facing + (offDeg * Math.PI) / 180;
    const dx = Math.cos(dirAng);
    const dy = Math.sin(dirAng);
    const reachW = 44.9 * G2W;
    return {
      kind: 'boss_telegraph',
      tag: 'CLEAVEFAN',
      geometryShape: 2,
      name: skillName,
      impactX: ewx + dx * reachW * 0.5,
      impactY: ewy + dy * reachW * 0.5,
      radius: reachW,
      coneOriginX: ewx,
      coneOriginY: ewy,
      coneDirX: dx,
      coneDirY: dy,
      coneHalfAngle: (halfDeg * Math.PI) / 180,
      etaMs: Math.max(0, firstMs - elapsedMs),
      totalDurMs: clipMs,
      unavoidableRoll: false,
      score: isEmp ? 16 : 15,
      sev: 2,
      sourceRarity: act.rarity ?? RARITY_UNIQUE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_cleavefan_${isEmp ? 'emp' : 'std'}_${e.actionPtr || 0}`,
    };
  }

  if (VINE_CASCADE_RX.test(skillName)) {
    const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : 1866;
    const elapsedMs = rawDur > 0 ? (rawProg * 1000) / animSpd : Math.max(0, clipMs - (Number(act.remainMs) || 0));
    const scale = clipMs / 1866;
    const targetMs = 549 * scale;
    const releaseMs = 1004 * scale;
    if (elapsedMs <= 0 || elapsedMs > clipMs + 120) return null;
    if (targetMs - elapsedMs > 250 && releaseMs - elapsedMs > 700) return null;
    const ux = Math.cos(facing);
    const uy = Math.sin(facing);
    const bx = ewx - ux * 4.5 * G2W;
    const by = ewy - uy * 4.5 * G2W;
    const lenW = 129 * G2W;
    const halfW = 24.5 * G2W;
    const ex = bx + ux * lenW;
    const ey = by + uy * lenW;
    return {
      kind: 'boss_telegraph',
      tag: 'VINECASCADE',
      name: skillName,
      beamStartX: bx,
      beamStartY: by,
      beamEndX: ex,
      beamEndY: ey,
      beamHalfWidth: halfW,
      beamDirX: ux,
      beamDirY: uy,
      impactX: (bx + ex) * 0.5,
      impactY: (by + ey) * 0.5,
      radius: halfW,
      etaMs: Math.max(0, releaseMs - elapsedMs),
      totalDurMs: clipMs,
      unavoidableRoll: false,
      score: 12,
      sev: 1,
      sourceRarity: act.rarity ?? RARITY_UNIQUE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_vinecascade_${e.actionPtr || 0}`,
    };
  }

  return null;
}

function _buildFaridunAndRamSlamHazard(e, act, skillName, ewx, ewy, px, py, facing, ux, uy, animSpd, rawDur, rawProg) {
  if (FARIDUN_SPEAR_THROW_RX.test(skillName)) {
    const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : 3000;
    const elapsedMs = rawDur > 0 ? (rawProg * 1000) / animSpd : Math.max(0, clipMs - (Number(act.remainMs) || 0));
    const contactMs = clipMs * (2158 / 3000);
    const releaseLeft = contactMs - elapsedMs;
    const distG = dist2d(ewx, ewy, px, py) / G2W;
    if (distG < 30 || distG > 80 || releaseLeft < 350 || releaseLeft > 600) return null;
    const toPlayerAng = Math.atan2(py - ewy, px - ewx);
    const angDiff = Math.abs(Math.atan2(Math.sin(toPlayerAng - facing), Math.cos(toPlayerAng - facing)));
    if (angDiff > (8 * Math.PI) / 180) return null;
    const travelG = distG + 15;
    const flightMs = (travelG / 368) * 1000;
    const ex = ewx + ux * travelG * G2W;
    const ey = ewy + uy * travelG * G2W;
    return {
      kind: 'boss_telegraph',
      tag: 'SPEARIMPACT',
      name: 'GAFarudinSpearThrowImpact',
      impactX: ex,
      impactY: ey,
      radius: 27.5 * G2W,
      etaMs: Math.max(0, releaseLeft + flightMs),
      totalDurMs: clipMs,
      unavoidableRoll: true,
      score: 14,
      sev: 2,
      sourceRarity: act.rarity ?? RARITY_RARE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_spearimp_${e.actionPtr || 0}`,
      secondaryHazard: {
        kind: 'boss_telegraph',
        tag: 'SPEARTHROW',
        name: 'MPWFarudinSpearThrow',
        beamStartX: ewx,
        beamStartY: ewy,
        beamEndX: ex,
        beamEndY: ey,
        beamHalfWidth: 6.5 * G2W,
        beamDirX: ux,
        beamDirY: uy,
        impactX: (ewx + ex) * 0.5,
        impactY: (ewy + ey) * 0.5,
        radius: 6.5 * G2W,
        etaMs: Math.max(0, releaseLeft),
        totalDurMs: clipMs,
        unavoidableRoll: true,
        score: 12,
        sev: 1,
        sourceRarity: act.rarity ?? RARITY_RARE,
        entityId: e.id || 0,
        fingerprint: `${e.id || 0}_spearlane_${e.actionPtr || 0}`,
      },
    };
  }

  if (RAM_GIANT_WHEEL_SLAM_RX.test(skillName)) {
    const anim = String(e.animationName || '');
    if (_RX_H31.test(anim) || (rawDur > 0 && rawDur < 2.25)) return null;
    const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : 2500;
    const elapsedMs = rawDur > 0 ? (rawProg * 1000) / animSpd : Math.max(0, clipMs - (Number(act.remainMs) || 0));
    const contactMs = clipMs * (1209 / 2500);
    if (elapsedMs <= 0 || contactMs - elapsedMs > 700 || elapsedMs > contactMs + 80) return null;
    const fwdW = 12.19 * G2W;
    return {
      kind: 'boss_telegraph',
      tag: 'WHEELSLAM',
      name: 'RamGiantWheelSlamImpact',
      impactX: ewx + ux * fwdW,
      impactY: ewy + uy * fwdW,
      radius: 17.5 * G2W,
      etaMs: Math.max(0, contactMs - elapsedMs),
      totalDurMs: clipMs,
      unavoidableRoll: elapsedMs >= contactMs,
      score: 16,
      sev: 2,
      sourceRarity: act.rarity ?? RARITY_RARE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_wheelslam_${e.actionPtr || 0}`,
    };
  }

  return null;
}

function _buildFrostWraithAndFungusVineHazard(e, act, skillName, ewx, ewy, ux, uy, animSpd, rawDur, rawProg) {
  if (FROST_WRAITH_EXPLODE_RX.test(skillName)) {
    const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : 2100;
    const elapsedMs = rawDur > 0 ? (rawProg * 1000) / animSpd : Math.max(0, clipMs - (Number(act.remainMs) || 0));
    const contactMs = clipMs * (1190 / 2100);
    if (elapsedMs <= 0 || contactMs - elapsedMs > 800 || elapsedMs > contactMs + 100) return null;
    return {
      kind: 'boss_telegraph',
      tag: 'FREEZEBURST',
      name: skillName,
      impactX: ewx + ux * 5 * G2W,
      impactY: ewy + uy * 5 * G2W,
      radius: 26.5 * G2W,
      etaMs: Math.max(0, contactMs - elapsedMs),
      totalDurMs: clipMs,
      unavoidableRoll: elapsedMs >= contactMs,
      score: 16,
      sev: 2,
      sourceRarity: act.rarity ?? RARITY_RARE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_freezeburst_${e.actionPtr || 0}`,
    };
  }

  if (FUNGUS_VINE_SLAM_RX.test(skillName)) {
    const isRare = _RX_H32.test(skillName);
    const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : 1200;
    const elapsedMs = rawDur > 0 ? (rawProg * 1000) / animSpd : Math.max(0, clipMs - (Number(act.remainMs) || 0));
    const contactMs = 733;
    if (elapsedMs < 0 || elapsedMs > contactMs + 120) return null;
    if (isRare) {
      return {
        kind: 'boss_telegraph',
        tag: 'VINESLAM',
        name: skillName,
        impactX: ewx,
        impactY: ewy,
        radius: 19.5 * G2W,
        etaMs: Math.max(0, contactMs - elapsedMs),
        totalDurMs: clipMs,
        unavoidableRoll: false,
        score: 14,
        sev: 2,
        sourceRarity: act.rarity ?? RARITY_RARE,
        entityId: e.id || 0,
        fingerprint: `${e.id || 0}_vineslam_rare_${e.actionPtr || 0}`,
      };
    }
    const lenW = 30 * G2W;
    const halfW = 10 * G2W;
    const ex = ewx + ux * lenW;
    const ey = ewy + uy * lenW;
    return {
      kind: 'boss_telegraph',
      tag: 'VINESLAM',
      name: skillName,
      beamStartX: ewx,
      beamStartY: ewy,
      beamEndX: ex,
      beamEndY: ey,
      beamHalfWidth: halfW,
      beamDirX: ux,
      beamDirY: uy,
      impactX: (ewx + ex) * 0.5,
      impactY: (ewy + ey) * 0.5,
      radius: halfW,
      etaMs: Math.max(0, contactMs - elapsedMs),
      totalDurMs: clipMs,
      unavoidableRoll: false,
      score: 14,
      sev: 2,
      sourceRarity: act.rarity ?? RARITY_RARE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_vineslam_${e.actionPtr || 0}`,
    };
  }

  return null;
}

export function buildEliteMonsterSpecialHazard(e, act, ctx = null) {
  if (!e || !act) return null;
  const skillName = String(act.skillName || e.actionSkillName || e.currentActionName || '');
  if (!skillName || !isEliteSpecialTelegraphSkill(skillName)) return null;
  const ewx = Number.isFinite(act.ewx) ? act.ewx : Number(e.worldX);
  const ewy = Number.isFinite(act.ewy) ? act.ewy : Number(e.worldY);
  if (!Number.isFinite(ewx) || !Number.isFinite(ewy)) return null;

  const animSpd = deriveMonsterAnimSpeed(e);
  const rawDur = Number(e.animationDuration) || 0;
  const rawProg = Number(e.animationProgress) || 0;
  const yaw = readEntityFacingYaw(e);
  const px = Number.isFinite(ctx?.px) ? ctx.px : ewx + 20 * G2W;
  const py = Number.isFinite(ctx?.py) ? ctx.py : ewy;
  const facing = Number.isFinite(yaw) ? yaw : Math.atan2(py - ewy, px - ewx);
  const ux = Math.cos(facing);
  const uy = Math.sin(facing);

  return (
    _buildFaridunAndRamSlamHazard(e, act, skillName, ewx, ewy, px, py, facing, ux, uy, animSpd, rawDur, rawProg) ||
    _buildFrostWraithAndFungusVineHazard(e, act, skillName, ewx, ewy, ux, uy, animSpd, rawDur, rawProg)
  );
}

const ASINIA_MAIN_PULSES = Object.freeze([
  { idx: 0, ms: 448, r: 24 },
  { idx: 1, ms: 1194, r: 24 },
  { idx: 2, ms: 1876, r: 24 },
  { idx: 3, ms: 3106, r: 35 },
]);
const ASINIA_APPARITION_PULSES = Object.freeze([
  { idx: 0, ms: 4363, r: 24 },
  { idx: 1, ms: 4890, r: 24 },
  { idx: 2, ms: 5924, r: 24 },
  { idx: 3, ms: 7128, r: 35 },
]);
const _asiniaBlastCasts = new Map();
const _ASINIA_ACTIVE_KEYS = new Set();
const _asiniaPlacedZones = [];

function _isEntityFrozenBuffed(e) {
  const buffs = Array.isArray(e?.buffs) ? e.buffs : null;
  if (!buffs) return false;
  for (let i = 0; i < buffs.length; i++) {
    const b = buffs[i];
    if (b && b.buffType === 4) continue;
    const n = String(b?.name || b?.id || '').toLowerCase();
    if (n === 'frozen' || n === 'freeze' || n === 'cold_damage_and_freeze') return true;
  }
  return false;
}

export function updateAsiniaPlacedBlasts(entities, player, now, out) {
  if (!Array.isArray(out) || !player || !Number.isFinite(player.worldX) || !Number.isFinite(player.worldY)) return;
  const px = player.worldX;
  const py = player.worldY;
  const activeCastKeys = _ASINIA_ACTIVE_KEYS;
  activeCastKeys.clear();

  if (Array.isArray(entities)) {
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      if (!e || e.isLocalPlayer || e.isAlive === false || e.isDead === true) continue;
      const sn = String(e.actionSkillName || e.currentActionName || '');
      if (!sn || !ASINIA_DELAYED_BLAST_RX.test(sn)) continue;
      const meta = String(e.baseEntityPath || e.path || e.name || '');
      const animSpd = deriveMonsterAnimSpeed(e);
      const rawDur = Number(e.animationDuration) || 0;
      const rawProg = Number(e.animationProgress) || 0;
      const isApparition = ASINIA_APPARITION_META_RX.test(meta) || rawDur >= 7.0;
      const baseClip = isApparition ? 8733 : 5166;
      const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : baseClip;
      const clockMs = rawDur > 0 ? (rawProg * 1000) / animSpd : Math.max(0, clipMs - (Number(e.actionRemainMs) || 0));
      const castKey = `${e.id || 0}_${e.actionPtr || 0}`;
      activeCastKeys.add(castKey);

      const pulses = isApparition ? ASINIA_APPARITION_PULSES : ASINIA_MAIN_PULSES;
      const scale = clipMs / baseClip;
      let tr = _asiniaBlastCasts.get(castKey);
      if (!tr) {
        tr = { lastClockMs: clockMs, released: new Set(), prevPx: px, prevPy: py };
        for (let k = 0; k < pulses.length; k++) {
          if (pulses[k].ms * scale < clockMs - 400) tr.released.add(pulses[k].idx);
        }
        _asiniaBlastCasts.set(castKey, tr);
      }

      if (!_isEntityFrozenBuffed(e)) {
        const spanClock = Math.max(1, clockMs - tr.lastClockMs);
        for (let k = 0; k < pulses.length; k++) {
          const ev = pulses[k];
          if (tr.released.has(ev.idx)) continue;
          const evMs = ev.ms * scale;
          if (clockMs >= evMs) {
            tr.released.add(ev.idx);
            const frac = clockMs > tr.lastClockMs ? Math.max(0, Math.min(1, (evMs - tr.lastClockMs) / spanClock)) : 1;
            const ix = tr.prevPx + (px - tr.prevPx) * frac;
            const iy = tr.prevPy + (py - tr.prevPy) * frac;
            const driftG = Math.min(5.0, dist2d(ix, iy, px, py) / G2W);
            const rW = (ev.r + 4.5 + driftG) * G2W;
            _asiniaPlacedZones.push({
              x: ix,
              y: iy,
              rW,
              landsAt: now + 1550,
              expiresAt: now + 1800,
              fp: `${castKey}_asinia_${ev.idx}`,
              entityId: e.id || 0,
              large: ev.idx === 3,
            });
          }
        }
      }
      tr.lastClockMs = clockMs;
      tr.prevPx = px;
      tr.prevPy = py;
    }
  }

  for (const k of _asiniaBlastCasts.keys()) {
    if (!activeCastKeys.has(k)) _asiniaBlastCasts.delete(k);
  }
  for (let i = _asiniaPlacedZones.length - 1; i >= 0; i--) {
    const z = _asiniaPlacedZones[i];
    if (now > z.expiresAt) {
      _asiniaPlacedZones.splice(i, 1);
      continue;
    }
    if (dodgedActions.has(z.fp)) continue;
    out.push({
      kind: 'boss_telegraph',
      tag: 'PLACEDBLAST',
      name: z.large ? 'GSWifeMonsterDelayedBlastLarge' : 'GSWifeMonsterDelayedBlast',
      impactX: z.x,
      impactY: z.y,
      radius: z.rW,
      etaMs: Math.max(0, z.landsAt - now),
      totalDurMs: 1550,
      unavoidableRoll: now >= z.landsAt,
      score: 16,
      sev: 2,
      sourceRarity: RARITY_UNIQUE,
      entityId: z.entityId,
      fingerprint: z.fp,
    });
  }
}

const _wolfFogState = {
  active: false,
  centerX: 0,
  centerY: 0,
  startAt: 0,
  sawHowlHigh: false,
  seenCloneIds: new Set(),
  waves: [],
};

function _resetWolfFogState() {
  _wolfFogState.active = false;
  _wolfFogState.centerX = 0;
  _wolfFogState.centerY = 0;
  _wolfFogState.startAt = 0;
  _wolfFogState.sawHowlHigh = false;
  _wolfFogState.seenCloneIds.clear();
  _wolfFogState.waves.length = 0;
}

function _hasBaronFogDebuff(player) {
  const buffs = Array.isArray(player?.buffs) ? player.buffs : null;
  if (!buffs) return false;
  for (let i = 0; i < buffs.length; i++) {
    const b = buffs[i];
    if (b && b.buffType === 4) continue;
    if (_RX_H33.test(String(b?.name || b?.id || ''))) return true;
  }
  return false;
}

function _observeWolfFogEntities(entities, px, py, now) {
  let sawMarker = false;
  let bossVisibleActive = false;
  if (!Array.isArray(entities)) return { sawMarker, bossVisibleActive };
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!e || e.isLocalPlayer) continue;
    const meta = String(e.baseEntityPath || e.path || e.name || '');
    const ewx = Number.isFinite(e.worldX) ? e.worldX : Number.isFinite(e.gridX) ? e.gridX * G2W : NaN;
    const ewy = Number.isFinite(e.worldY) ? e.worldY : Number.isFinite(e.gridY) ? e.gridY * G2W : NaN;
    if (!Number.isFinite(ewx) || !Number.isFinite(ewy)) continue;

    if (BARON_FOG_BORDER_RX.test(meta)) {
      sawMarker = true;
      _wolfFogState.active = true;
      _wolfFogState.centerX = ewx;
      _wolfFogState.centerY = ewy;
      continue;
    }

    if (BARON_FOG_CLONE_RX.test(meta)) {
      const cid = e.id || `${Math.round(ewx)}_${Math.round(ewy)}`;
      if (!_wolfFogState.seenCloneIds.has(cid)) {
        _wolfFogState.seenCloneIds.add(cid);
        const cx = _wolfFogState.active ? _wolfFogState.centerX : px;
        const cy = _wolfFogState.active ? _wolfFogState.centerY : py;
        _wolfFogState.waves.push({
          waveAt: now,
          marked: true,
          aimLocked: true,
          aim: Math.atan2(cy - ewy, cx - ewx),
          fp: `wolffog_clone_${cid}`,
        });
        if (!_wolfFogState.active) {
          _wolfFogState.active = true;
          _wolfFogState.centerX = cx;
          _wolfFogState.centerY = cy;
        }
      }
      continue;
    }

    if (BARON_WOLF_FORM_RX.test(meta)) {
      const sn = String(e.actionSkillName || e.currentActionName || '');
      const anim = String(e.animationName || '');
      const rawDur = Number(e.animationDuration) || 0;
      const rawProg = Number(e.animationProgress) || 0;
      const frac = rawDur > 0 ? rawProg / rawDur : rawProg;
      if (_RX_H34.test(sn) || _RX_H35.test(anim)) {
        if (frac >= 0.94) _wolfFogState.sawHowlHigh = true;
      } else if (
        _wolfFogState.sawHowlHigh &&
        (_RX_H36.test(anim) || !sn) &&
        frac <= 0.15 &&
        (e.isHiddenMonster === true || e.cannotBeDamaged === true || e.isTargetable === false)
      ) {
        _wolfFogState.sawHowlHigh = false;
        _wolfFogState.active = true;
        if (!sawMarker && _wolfFogState.centerX === 0 && _wolfFogState.centerY === 0) {
          _wolfFogState.centerX = ewx;
          _wolfFogState.centerY = ewy;
        }
        _wolfFogState.startAt = now;
        _wolfFogState.waves.length = 0;
        for (let n = 1; n <= 5; n++) {
          _wolfFogState.waves.push({
            waveAt: now + n * 4000 + 300,
            marked: false,
            aimLocked: false,
            aim: 0,
            fp: `wolffog_wave_${now}_${n}`,
          });
        }
      } else if (
        _wolfFogState.active &&
        !sawMarker &&
        e.isHiddenMonster !== true &&
        e.cannotBeDamaged !== true &&
        e.isTargetable !== false &&
        now - _wolfFogState.startAt > 2000
      ) {
        bossVisibleActive = true;
      }
    }
  }
  return { sawMarker, bossVisibleActive };
}

export function updateWolfFogPhaseHazards(entities, player, now, out) {
  if (!Array.isArray(out) || !player || !Number.isFinite(player.worldX) || !Number.isFinite(player.worldY)) return;
  const px = player.worldX;
  const py = player.worldY;
  const { sawMarker, bossVisibleActive } = _observeWolfFogEntities(entities, px, py, now);

  if (bossVisibleActive && !sawMarker && _wolfFogState.waves.length === 0) {
    _resetWolfFogState();
    return;
  }
  if (!_wolfFogState.active) return;

  const cx = _wolfFogState.centerX;
  const cy = _wolfFogState.centerY;
  const rimW = 50 * G2W;
  const lenW = 191 * G2W;
  const halfW = 23 * G2W;
  let urgentCrossing = false;

  for (let i = _wolfFogState.waves.length - 1; i >= 0; i--) {
    const w = _wolfFogState.waves[i];
    if (!w.aimLocked && now >= w.waveAt) {
      w.aim = Math.atan2(py - cy, px - cx);
      w.aimLocked = true;
    }
    const aim = w.aimLocked ? w.aim : Math.atan2(py - cy, px - cx);
    const ux = Math.cos(aim);
    const uy = Math.sin(aim);
    const dxG = (px - cx) / G2W;
    const dyG = (py - cy) / G2W;
    const fwdG = 50 + dxG * ux + dyG * uy;
    const arrivalAt = w.waveAt + (Math.max(0, fwdG) / 191) * 1100;
    const expiresAt = arrivalAt + 150;
    if (now > expiresAt) {
      _wolfFogState.waves.splice(i, 1);
      continue;
    }
    if (!w.marked && now < w.waveAt && now < arrivalAt - 600) continue;
    const etaMs = Math.max(0, arrivalAt - now);
    if (etaMs <= 500) urgentCrossing = true;
    const offAxisG = Math.abs(dxG * uy - dyG * ux);
    const walkOnly = offAxisG >= 17 || now > arrivalAt + 40;
    const bx = cx - ux * rimW;
    const by = cy - uy * rimW;
    const ex = bx + ux * lenW;
    const ey = by + uy * lenW;
    if (!dodgedActions.has(w.fp)) {
      out.push({
        kind: 'boss_telegraph',
        tag: 'FOGDASH',
        name: 'GABaronBossFogDash',
        beamStartX: bx,
        beamStartY: by,
        beamEndX: ex,
        beamEndY: ey,
        beamHalfWidth: halfW,
        beamDirX: ux,
        beamDirY: uy,
        impactX: (bx + ex) * 0.5,
        impactY: (by + ey) * 0.5,
        radius: halfW,
        etaMs,
        totalDurMs: 1100,
        unavoidableRoll: walkOnly,
        score: 16,
        sev: 2,
        sourceRarity: RARITY_UNIQUE,
        entityId: 0,
        fingerprint: w.fp,
      });
    }
  }

  const hasDebuff = _hasBaronFogDebuff(player);
  const distFromCenterG = dist2d(px, py, cx, cy) / G2W;
  const hpLow = computeGuardedHpPct(player) < 70;
  if (hasDebuff || distFromCenterG > 45 || hpLow) {
    const innerSafeG = urgentCrossing ? 54.5 : 45;
    out.push({
      kind: 'boss_telegraph',
      tag: 'WOLFFOG',
      geometryShape: 4,
      name: 'BaronLostInFogRing',
      impactX: cx,
      impactY: cy,
      radius: 180 * G2W,
      innerSafeRadius: innerSafeG * G2W,
      etaMs: 0,
      totalDurMs: 4000,
      unavoidableRoll: true,
      score: hasDebuff || hpLow ? 15 : 10,
      sev: hasDebuff || hpLow ? 2 : 1,
      sourceRarity: RARITY_UNIQUE,
      entityId: 0,
      fingerprint: `wolffog_ring_${Math.round(cx)}_${Math.round(cy)}`,
    });
  }
}

const STORM_ARENA_ART_RX = /perennialking[\\/]ao[\\/]sand_storm_arena\.ao/i;
const STORM_SHELTER_ART_RX = /perennialking[\\/]ao[\\/]sand_storm_barrier\.ao/i;
const STORM_ANY_ART_RX = /sand_storm_(?:arena|barrier)\.ao/i;
const STORM_SHELTER_RADIUS_G = 23;
const STORM_SHELTER_INWARD_G = 8;
const STORM_SHELTER_APART_G = 42;
const STORM_ASIDE_G = 22;
const STORM_UP_G = 10.5;
const STORM_LEAD_MS = 3200;
const STORM_SHELTER_MARGIN_G = 5;
const STORM_SHELTER_SETTLE_G = 11;
const STORM_SHELTER_GUESS_G = 8;
const STORM_ARENA_REACH_G = 70;
const STORM_FORGET_MS = 500;

const _stormShelter = {
  seenAt: 0,
  beganAt: 0,
  stormId: 0,
  stormX: 0,
  stormY: 0,
  shelterId: 0,
  shelterX: 0,
  shelterY: 0,
  side: 0,
  chosen: false,
  settled: false,
  zone: null,
};

function _resetStormShelterState() {
  _stormShelter.seenAt = 0;
  _stormShelter.beganAt = 0;
  _stormShelter.stormId = 0;
  _stormShelter.stormX = 0;
  _stormShelter.stormY = 0;
  _stormShelter.shelterId = 0;
  _stormShelter.shelterX = 0;
  _stormShelter.shelterY = 0;
  _stormShelter.side = 0;
  _stormShelter.chosen = false;
  _stormShelter.settled = false;
  _stormShelter.zone = null;
  if (POE2Cache) POE2Cache.stormShelterZone = null;
}

export function getActiveStormShelterZone(now = Date.now()) {
  const z = _stormShelter.zone;
  return z && now <= z.until ? z : null;
}

export function filterTargetsFromShelter(list, reachCells, now = Date.now(), getEntity = null) {
  const z = getActiveStormShelterZone(now);
  if (!z || !Array.isArray(list) || list.length === 0) return list;
  const reach = z.inner + Math.max(0, Number(reachCells) || 0);
  const inside = [];
  for (let i = 0; i < list.length; i++) {
    const e = getEntity ? getEntity(list[i]) : list[i];
    if (!e || !Number.isFinite(e.gridX) || !Number.isFinite(e.gridY)) continue;
    if (Math.hypot(e.gridX - z.x, e.gridY - z.y) <= reach) inside.push(list[i]);
  }
  return inside.length > 0 ? inside : list;
}

export function observeStormShelter(now, gx, gy, marks) {
  const s = _stormShelter;
  const stale = s.seenAt === 0 || now < s.seenAt || now - s.seenAt > STORM_FORGET_MS;
  if (!marks || !marks.stormId) {
    if (stale) {
      _resetStormShelterState();
      return null;
    }
  } else {
    if (stale) {
      _resetStormShelterState();
      s.beganAt = marks.shelterId ? now - STORM_LEAD_MS : now;
    }
    s.seenAt = now;
    s.stormId = marks.stormId;
    s.stormX = marks.stormX;
    s.stormY = marks.stormY;
    if (marks.shelterId) {
      s.shelterId = marks.shelterId;
      s.shelterX = marks.shelterX;
      s.shelterY = marks.shelterY;
    }
  }
  const r = STORM_SHELTER_RADIUS_G;
  let inner = r - STORM_SHELTER_MARGIN_G;
  let midX = s.stormX;
  let a0x;
  let a0y;
  let a1x;
  let a1y;
  const toward = s.stormX - s.shelterX;
  if (!s.shelterId) {
    a0x = s.stormX - STORM_SHELTER_APART_G / 2;
    a1x = s.stormX + STORM_SHELTER_APART_G / 2;
    a0y = s.stormY + STORM_UP_G;
    a1y = a0y;
    inner = STORM_SHELTER_GUESS_G;
  } else if (Math.abs(Math.abs(toward) - STORM_ASIDE_G) <= 4) {
    const d = toward < 0 ? -STORM_SHELTER_INWARD_G : STORM_SHELTER_INWARD_G;
    const apart = toward < 0 ? -STORM_SHELTER_APART_G : STORM_SHELTER_APART_G;
    a0x = s.shelterX + d;
    a1x = s.shelterX + d + apart;
    a0y = s.shelterY;
    a1y = s.shelterY;
    if (toward < 0) {
      const t = a0x;
      a0x = a1x;
      a1x = t;
    }
    midX = (a0x + a1x) / 2;
  } else {
    a0x = s.shelterX;
    a1x = s.shelterX;
    a0y = s.shelterY;
    a1y = s.shelterY;
    inner -= STORM_SHELTER_INWARD_G;
  }
  if (Math.hypot(gx - midX, gy - (s.stormY + STORM_UP_G)) > STORM_ARENA_REACH_G) {
    s.zone = null;
    POE2Cache.stormShelterZone = null;
    return null;
  }
  const away0 = Math.hypot(gx - a0x, gy - a0y);
  const away1 = Math.hypot(gx - a1x, gy - a1y);
  const awayOf = (i) => (i === 0 ? away0 : away1);
  const near = 1 - s.side;
  if (!s.chosen || awayOf(near) + 12 < awayOf(s.side)) {
    if (awayOf(near) < awayOf(s.side)) s.side = near;
    s.chosen = true;
  }
  const d = awayOf(s.side);
  if (!s.shelterId || d > inner) s.settled = false;
  else if (d <= r - STORM_SHELTER_SETTLE_G) s.settled = true;
  if (s.shelterId && !s.settled) inner = Math.min(inner, r - STORM_SHELTER_SETTLE_G);
  let hitAt = s.beganAt + STORM_LEAD_MS;
  if (hitAt <= now) hitAt = now + 50;
  const originX = s.side === 0 ? a0x : a1x;
  const originY = s.side === 0 ? a0y : a1y;
  s.zone = { x: originX, y: originY, inner, until: hitAt + 250 };
  POE2Cache.stormShelterZone = s.zone;
  return { originX, originY, inner, hitAt };
}

const _stormMarksScratch = { stormId: 0, stormX: 0, stormY: 0, shelterId: 0, shelterX: 0, shelterY: 0 };

export function updateStormShelterHazards(entities, player, now, out) {
  if (!Array.isArray(out) || !player || !Number.isFinite(player.worldX) || !Number.isFinite(player.worldY)) return;
  const marks = _stormMarksScratch;
  marks.stormId = 0;
  marks.shelterId = 0;
  if (Array.isArray(entities)) {
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      if (!e || e.isLocalPlayer) continue;
      const meta = String(e.baseEntityPath || e.path || e.name || '');
      if (!STORM_ANY_ART_RX.test(meta)) continue;
      const ewx = Number.isFinite(e.worldX) ? e.worldX : Number.isFinite(e.gridX) ? e.gridX * G2W : NaN;
      const ewy = Number.isFinite(e.worldY) ? e.worldY : Number.isFinite(e.gridY) ? e.gridY * G2W : NaN;
      if (!Number.isFinite(ewx) || !Number.isFinite(ewy)) continue;
      if (STORM_ARENA_ART_RX.test(meta)) {
        marks.stormId = Number(e.id) || 1;
        marks.stormX = ewx / G2W;
        marks.stormY = ewy / G2W;
      } else if (STORM_SHELTER_ART_RX.test(meta)) {
        marks.shelterId = Number(e.id) || 1;
        marks.shelterX = ewx / G2W;
        marks.shelterY = ewy / G2W;
      }
    }
  }
  if (!marks.stormId && _stormShelter.seenAt === 0) return;
  const z = observeStormShelter(now, player.worldX / G2W, player.worldY / G2W, marks);
  if (!z) return;
  out.push({
    kind: 'boss_telegraph',
    tag: 'SANDSTORM',
    geometryShape: 4,
    name: 'GSPerennialKingAsalaSandstorm',
    impactX: z.originX * G2W,
    impactY: z.originY * G2W,
    radius: 2 * STORM_ARENA_REACH_G * G2W,
    innerSafeRadius: z.inner * G2W,
    etaMs: 0,
    stormHitAt: z.hitAt,
    totalDurMs: STORM_LEAD_MS,
    unavoidableRoll: true,
    score: 16,
    sev: 2,
    sourceRarity: RARITY_UNIQUE,
    entityId: 0,
    fingerprint: `sandstorm_${_stormShelter.stormId}_${_stormShelter.side}`,
  });
}

function _buildTitanAndBaronContactTelegraph(e, act, skillName, ewx, ewy, facing, animSpd, rawDur, rawProg) {
  const padG = 4.5;

  if (TITAN_ARM_SWEEP_STAB_RX.test(skillName)) {
    const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : 6600;
    const elapsedMs = rawDur > 0 ? (rawProg * 1000) / animSpd : Math.max(0, clipMs - (Number(act.remainMs) || 0));
    const contactMs = clipMs * (3260 / 6600);
    if (elapsedMs <= 0 || elapsedMs > contactMs + 160 || contactMs - elapsedMs > 1800) return null;
    const bearing = facing - 0.35;
    const offsetW = 36 * _deriveBossSizeScale(e) * G2W;
    return {
      kind: 'boss_telegraph',
      tag: 'TITANSTAB',
      name: skillName,
      impactX: ewx + Math.cos(bearing) * offsetW,
      impactY: ewy + Math.sin(bearing) * offsetW,
      radius: (17 + padG) * G2W,
      etaMs: Math.max(0, contactMs - elapsedMs),
      totalDurMs: clipMs,
      score: 15,
      sev: 2,
      sourceRarity: act.rarity ?? RARITY_UNIQUE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_titanstab_${e.actionPtr || 0}`,
    };
  }

  if (BARON_ICICLE_STAB_RX.test(skillName)) {
    const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : 2400;
    const elapsedMs = rawDur > 0 ? (rawProg * 1000) / animSpd : Math.max(0, clipMs - (Number(act.remainMs) || 0));
    const contactMs = clipMs * 0.45;
    if (elapsedMs <= 0 || elapsedMs > contactMs + 800) return null;
    const offsetW = 10 * _deriveBossSizeScale(e) * G2W;
    return {
      kind: 'boss_telegraph',
      tag: 'ICICLESTAB',
      name: skillName,
      impactX: ewx + Math.cos(facing) * offsetW,
      impactY: ewy + Math.sin(facing) * offsetW,
      radius: (12 + padG) * G2W,
      etaMs: Math.max(0, contactMs - elapsedMs),
      totalDurMs: clipMs,
      score: 14,
      sev: 2,
      sourceRarity: act.rarity ?? RARITY_UNIQUE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_iciclestab_${e.actionPtr || 0}`,
    };
  }

  return null;
}

function _buildBossSweepAndComboTelegraph(e, act, skillName, ewx, ewy, facing, animSpd, rawDur, rawProg, ctx) {
  const titanOrBaron =
    _buildTitanAndBaronContactTelegraph(e, act, skillName, ewx, ewy, facing, animSpd, rawDur, rawProg) ||
    _buildMoonbeamAndRustKingTelegraph(e, act, skillName, ewx, ewy, facing, animSpd, rawDur, rawProg, ctx);
  if (titanOrBaron) return titanOrBaron;
  const padG = 4.5;

  if (GIANT_SNAKE_ARM_SWEEP_RX.test(skillName)) {
    const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : 5333;
    const elapsedMs = rawDur > 0 ? (rawProg * 1000) / animSpd : Math.max(0, clipMs - (Number(act.remainMs) || 0));
    const firstMs = clipMs * 0.28;
    const endMs = clipMs * 0.85 + 100;
    if (elapsedMs <= 0 || elapsedMs >= endMs) return null;
    const arcDeg = _RX_H37.test(skillName) ? 207 : 206;
    const lenW = (78 + padG) * G2W;
    return {
      kind: 'boss_telegraph',
      tag: 'ARMSWEEP',
      geometryShape: 2,
      name: skillName,
      impactX: ewx + Math.cos(facing) * lenW * 0.5,
      impactY: ewy + Math.sin(facing) * lenW * 0.5,
      radius: lenW,
      coneOriginX: ewx,
      coneOriginY: ewy,
      coneDirX: Math.cos(facing),
      coneDirY: Math.sin(facing),
      coneHalfAngle: (arcDeg * 0.5 * Math.PI) / 180,
      etaMs: Math.max(0, firstMs - elapsedMs),
      totalDurMs: clipMs,
      unavoidableRoll: true,
      score: 15,
      sev: 2,
      sourceRarity: act.rarity ?? RARITY_UNIQUE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_armsweep_${e.actionPtr || 0}`,
    };
  }

  if (FORSAKEN_DOUBLE_LACERATE_RX.test(skillName)) {
    const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : 2200;
    const elapsedMs = rawDur > 0 ? (rawProg * 1000) / animSpd : Math.max(0, clipMs - (Number(act.remainMs) || 0));
    const releaseMs = clipMs * (1502 / 2200);
    const endMs = releaseMs + 260;
    if (elapsedMs <= 0 || elapsedMs >= endMs || releaseMs - elapsedMs > 1100) return null;
    const ux = Math.cos(facing);
    const uy = Math.sin(facing);
    const lenW = (72 + padG) * G2W;
    const halfW = (10 + padG) * G2W;
    const ex = ewx + ux * lenW;
    const ey = ewy + uy * lenW;
    return {
      kind: 'boss_telegraph',
      tag: 'LACERATE',
      name: skillName,
      beamStartX: ewx,
      beamStartY: ewy,
      beamEndX: ex,
      beamEndY: ey,
      beamHalfWidth: halfW,
      beamDirX: ux,
      beamDirY: uy,
      impactX: (ewx + ex) * 0.5,
      impactY: (ewy + ey) * 0.5,
      radius: halfW,
      etaMs: Math.max(0, releaseMs - elapsedMs),
      totalDurMs: clipMs,
      score: 14,
      sev: 2,
      sourceRarity: act.rarity ?? RARITY_UNIQUE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_lacerate_${e.actionPtr || 0}`,
    };
  }

  if (FORSAKEN_GROUND_SLAM_RX.test(skillName)) {
    const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : 2400;
    const elapsedMs = rawDur > 0 ? (rawProg * 1000) / animSpd : Math.max(0, clipMs - (Number(act.remainMs) || 0));
    const hitMs = clipMs * 0.58;
    if (elapsedMs <= 0 || elapsedMs > hitMs + 180) return null;
    const lenW = (65 + padG) * G2W;
    return {
      kind: 'boss_telegraph',
      tag: 'AZARIANSLAM',
      geometryShape: 2,
      name: skillName,
      impactX: ewx + Math.cos(facing) * lenW * 0.5,
      impactY: ewy + Math.sin(facing) * lenW * 0.5,
      radius: lenW,
      coneOriginX: ewx,
      coneOriginY: ewy,
      coneDirX: Math.cos(facing),
      coneDirY: Math.sin(facing),
      coneHalfAngle: (42 * Math.PI) / 180,
      etaMs: Math.max(0, hitMs - elapsedMs),
      totalDurMs: clipMs,
      score: 14,
      sev: 2,
      sourceRarity: act.rarity ?? RARITY_UNIQUE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_azarianslam_${e.actionPtr || 0}`,
    };
  }

  if (EKBAB_HEAVY_STRIKE_RX.test(skillName)) {
    const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : 2100;
    const elapsedMs = rawDur > 0 ? (rawProg * 1000) / animSpd : Math.max(0, clipMs - (Number(act.remainMs) || 0));
    const contactMs = clipMs * 0.52;
    if (elapsedMs <= 0 || elapsedMs > contactMs + 420) return null;
    const fwdW = 18.75 * G2W;
    const impactX = ewx + Math.cos(facing) * fwdW;
    const impactY = ewy + Math.sin(facing) * fwdW;
    const coneLenW = 46 * G2W;
    return {
      kind: 'boss_telegraph',
      tag: 'HEAVYSTRIKE',
      name: skillName,
      impactX,
      impactY,
      radius: (18.75 + padG) * G2W,
      etaMs: Math.max(0, contactMs - elapsedMs),
      totalDurMs: clipMs,
      score: 14,
      sev: 2,
      sourceRarity: act.rarity ?? RARITY_UNIQUE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_ekbab_heavy_${e.actionPtr || 0}`,
      secondaryHazard: {
        kind: 'boss_telegraph',
        tag: 'HEAVYCONE',
        geometryShape: 2,
        name: `${skillName}~cone`,
        impactX: impactX + Math.cos(facing) * coneLenW * 0.5,
        impactY: impactY + Math.sin(facing) * coneLenW * 0.5,
        radius: coneLenW,
        coneOriginX: impactX,
        coneOriginY: impactY,
        coneDirX: Math.cos(facing),
        coneDirY: Math.sin(facing),
        coneHalfAngle: (50 * Math.PI) / 180,
        etaMs: Math.max(0, contactMs + 330 - elapsedMs),
        totalDurMs: clipMs + 330,
        score: 13,
        sev: 2,
        sourceRarity: act.rarity ?? RARITY_UNIQUE,
        entityId: e.id || 0,
        fingerprint: `${e.id || 0}_ekbab_cone_${e.actionPtr || 0}`,
      },
    };
  }

  return null;
}

function _getLiveWalkableFn() {
  const fc = POE2Cache.sharedFogWalkCache;
  if (fc && typeof fc.isWalkable === 'function') {
    const raw = POE2Cache.getRawPOE2?.();
    const probe = raw && typeof raw.isWalkable === 'function' ? (cx, cy) => raw.isWalkable(cx, cy) : null;
    if (probe) return (cx, cy) => fc.isWalkable(cx, cy, cx, cy, probe);
  }
  const raw = POE2Cache.getRawPOE2?.();
  return raw && typeof raw.isWalkable === 'function' ? (cx, cy) => raw.isWalkable(cx, cy) : null;
}

function _buildBossBodyMoveHazard(e, act, skillName, ewx, ewy, etaMs, clipMs) {
  if (!Number.isFinite(act.twx) || !Number.isFinite(act.twy)) return null;
  if (BOSS_DASH_TO_TARGET_RX.test(skillName)) {
    const isHusband = _RX_H38.test(skillName);
    const isCrowbell = _RX_H39.test(skillName);
    const isWolf = _RX_H40.test(skillName);
    const dest = predictBossDashDestination(ewx / G2W, ewy / G2W, act.twx / G2W, act.twy / G2W, {
      minDist: isHusband ? 20 : isWolf ? 25 : 0,
      maxTravel: isHusband ? 64 : 0,
      extraDist: isHusband ? -11 : isCrowbell ? -7 : isWolf ? -15 : 0,
      isWalkableFn: _getLiveWalkableFn(),
    });
    const dashRadG = isCrowbell ? 12 : isWolf ? 15 : isHusband ? 14 : 16;
    return {
      kind: 'boss_telegraph',
      tag: 'DASHDEST',
      geometryShape: 1,
      name: skillName,
      impactX: dest.x * G2W,
      impactY: dest.y * G2W,
      radius: dashRadG * G2W + PLAYER_TARGETING_WORLD,
      etaMs,
      totalDurMs: clipMs,
      score: 12,
      sev: 2,
      sourceRarity: act.rarity ?? RARITY_UNIQUE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_dashdest_${e.actionPtr || 0}`,
    };
  }

  if (BOSS_TELEPORT_TO_TARGET_RX.test(skillName)) {
    const dest = predictBossDashDestination(ewx / G2W, ewy / G2W, act.twx / G2W, act.twy / G2W, {
      maxTravel: 75,
      isWalkableFn: _getLiveWalkableFn(),
    });
    return {
      kind: 'boss_telegraph',
      tag: 'TELEPORT',
      geometryShape: 1,
      name: skillName,
      impactX: dest.x * G2W,
      impactY: dest.y * G2W,
      radius: 12 * G2W + PLAYER_TARGETING_WORLD,
      etaMs,
      totalDurMs: clipMs,
      score: 11,
      sev: 2,
      sourceRarity: act.rarity ?? RARITY_UNIQUE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_tpdest_${e.actionPtr || 0}`,
    };
  }

  if (BOSS_SHIELD_TABLE_CHARGE_RX.test(skillName)) {
    const extraG = _RX_H41.test(skillName) ? 30 : _RX_H42.test(skillName) ? 40 : 25;
    const seg = predictShieldChargeSegment(ewx / G2W, ewy / G2W, act.twx / G2W, act.twy / G2W, extraG);
    if (seg) {
      return {
        kind: 'boss_telegraph',
        tag: 'CHARGE',
        geometryShape: 3,
        useExactSat: true,
        name: skillName,
        beamStartX: seg.startX * G2W,
        beamStartY: seg.startY * G2W,
        beamEndX: seg.endX * G2W,
        beamEndY: seg.endY * G2W,
        beamDirX: seg.dirX,
        beamDirY: seg.dirY,
        beamHalfWidth: 10 * G2W,
        impactX: (seg.startX + seg.endX) * 0.5 * G2W,
        impactY: (seg.startY + seg.endY) * 0.5 * G2W,
        radius: seg.lengthCells * G2W,
        etaMs,
        totalDurMs: clipMs,
        score: 12,
        sev: 2,
        sourceRarity: act.rarity ?? RARITY_UNIQUE,
        entityId: e.id || 0,
        fingerprint: `${e.id || 0}_charge_${e.actionPtr || 0}`,
      };
    }
  }
  return null;
}

function _buildBossGeometryHazard(e, act, skillName, ewx, ewy, facing, animSpd, rawDur, rawProg) {
  if (classifyBossBasicActionId(e.activeSkillId || e.currentActionTypeId || 0)) return null;
  const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : 1500;
  const elapsedMs = rawDur > 0 ? (rawProg * 1000) / animSpd : Math.max(0, clipMs - (Number(act.remainMs) || 0));
  const etaMs = Math.max(0, clipMs - elapsedMs);
  const spec = matchBossGeometrySpec(skillName);
  if (spec) {
    let effFacing = facing;
    let effArcDeg = Number(spec.arcDeg) || (spec.shape === 2 ? 75 : 360);
    let effRadiusG = Number(spec.radiusG) || 0;
    let effInnerG = Number(spec.innerG) || 0;
    if (spec.expandMs > 0 && spec.stepMs > 0) {
      const sweepMode = Number(spec.sweep) || 1;
      const bands = computeGeometrySweepBands(
        spec.expandMs,
        spec.stepMs,
        spec.radiusG,
        Boolean(spec.expandIsSpeed),
        spec.followsSpeed !== false,
        animSpd,
        sweepMode,
        spec.shape
      );
      if (bands.length > 1) {
        const elapsedSec = Math.max(0, elapsedMs / 1000);
        let activeBand = bands[bands.length - 1];
        for (let bi = 0; bi < bands.length; bi++) {
          if (elapsedSec <= bands[bi].atSec) {
            activeBand = bands[bi];
            break;
          }
        }
        if (activeBand.angular) {
          const fullArc = !(spec.arcDeg > 0) || spec.arcDeg >= 359.9;
          const totalDeg = fullArc ? 360 : spec.arcDeg;
          const turnRad = (activeBand.from + activeBand.to - 1) * ((totalDeg * Math.PI) / 180) * 0.5;
          effFacing = facing + turnRad;
          effArcDeg = Math.max(5, (activeBand.to - activeBand.from) * totalDeg);
        } else if (spec.shape === 4) {
          const inner0 = Math.max(0, Number(spec.innerG) || 0);
          const outer0 = Math.max(inner0, Number(spec.radiusG) || inner0);
          effInnerG = inner0 + (outer0 - inner0) * activeBand.from;
          effRadiusG = inner0 + (outer0 - inner0) * activeBand.to;
        } else {
          effRadiusG = Math.max(spec.innerG || 6, spec.radiusG * activeBand.to);
        }
      }
    }
    const ux = Math.cos(effFacing);
    const uy = Math.sin(effFacing);
    const rW = effRadiusG * G2W;
    const base = {
      kind: 'boss_telegraph',
      tag: spec.tag,
      geometryShape: spec.shape,
      name: skillName,
      etaMs,
      totalDurMs: clipMs,
      score: 13,
      sev: spec.sev || 2,
      unavoidableRoll: isUnrollableSkill(skillName),
      sourceRarity: act.rarity ?? RARITY_UNIQUE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_le2geo_${e.actionPtr || 0}`,
    };
    if (spec.shape === 4) {
      return {
        ...base,
        impactX: ewx,
        impactY: ewy,
        radius: rW + PLAYER_TARGETING_WORLD,
        innerSafeRadius: Math.max(0, (effInnerG || 8) * G2W - PLAYER_TARGETING_WORLD),
        coneOriginX: ewx,
        coneOriginY: ewy,
        coneDirX: ux,
        coneDirY: uy,
        coneHalfAngle: (effArcDeg * 0.5 * Math.PI) / 180,
      };
    }
    if (spec.shape === 3) {
      const halfW = (spec.widthG || 14) * 0.5 * G2W;
      return {
        ...base,
        useExactSat: true,
        beamStartX: ewx,
        beamStartY: ewy,
        beamEndX: ewx + ux * rW,
        beamEndY: ewy + uy * rW,
        beamDirX: ux,
        beamDirY: uy,
        beamHalfWidth: halfW,
        impactX: ewx + ux * rW * 0.5,
        impactY: ewy + uy * rW * 0.5,
        radius: rW,
      };
    }
    if (spec.shape === 2) {
      return {
        ...base,
        impactX: ewx + ux * rW * 0.5,
        impactY: ewy + uy * rW * 0.5,
        radius: rW + PLAYER_TARGETING_WORLD,
        coneOriginX: ewx,
        coneOriginY: ewy,
        coneDirX: ux,
        coneDirY: uy,
        coneHalfAngle: (effArcDeg * 0.5 * Math.PI) / 180,
      };
    }
    return {
      ...base,
      impactX: Number.isFinite(act.twx) ? act.twx : ewx,
      impactY: Number.isFinite(act.twy) ? act.twy : ewy,
      radius: rW + PLAYER_TARGETING_WORLD,
    };
  }
  return _buildBossBodyMoveHazard(e, act, skillName, ewx, ewy, etaMs, clipMs);
}

export function buildBossSpecialTelegraphHazard(e, act, ctx) {
  if (!e || !act || !act.isBoss) return null;
  const skillName = String(act.skillName || e.actionSkillName || e.currentActionName || '');
  if (!skillName) return null;
  const ewx = act.ewx;
  const ewy = act.ewy;
  if (!Number.isFinite(ewx) || !Number.isFinite(ewy)) return null;

  const animSpd = deriveMonsterAnimSpeed(e);
  const rawDur = Number(e.animationDuration) || 0;
  const rawProg = Number(e.animationProgress) || 0;
  const yaw = readEntityFacingYaw(e);
  const fallbackAng = Math.atan2((ctx?.py ?? ewy) - ewy, (ctx?.px ?? ewx) - ewx);
  const facing = Number.isFinite(yaw) ? yaw : fallbackAng;

  if (TITAN_PALM_SLAM_RX.test(skillName)) {
    const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : 4000;
    const contactMs = clipMs * (1804 / 4000);
    const elapsedMs = rawDur > 0 ? (rawProg * 1000) / animSpd : Math.max(0, clipMs - (Number(act.remainMs) || 0));
    const etaMs = contactMs - elapsedMs;
    if (etaMs > 1050 || etaMs < -60) return null;
    const sizeScale = _deriveBossSizeScale(e);
    const palmOffsetW = 24 * G2W * sizeScale;
    const palmAng = facing - 0.42;
    const impactX = ewx + Math.cos(palmAng) * palmOffsetW;
    const impactY = ewy + Math.sin(palmAng) * palmOffsetW;
    const radiusW = 15.2 * G2W;
    return {
      kind: 'boss_telegraph',
      tag: 'PALM',
      name: skillName,
      impactX,
      impactY,
      radius: radiusW,
      etaMs: Math.max(0, etaMs),
      totalDurMs: clipMs,
      unavoidableRoll: true,
      score: 14,
      sev: 2,
      sourceRarity: act.rarity ?? RARITY_UNIQUE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_palm_${e.actionPtr || 0}`,
    };
  }

  if (SWEEPING_FLAME_BREATH_RX.test(skillName)) {
    const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : 4500;
    const firstMs = clipMs * (1090 / 4500);
    const elapsedMs = rawDur > 0 ? (rawProg * 1000) / animSpd : Math.max(0, clipMs - (Number(act.remainMs) || 0));
    if (elapsedMs >= clipMs || elapsedMs < firstMs - 550) return null;
    const sign = _RX_H43.test(skillName) ? -1 : 1;
    const spanMs = Math.max(1, clipMs - firstMs);
    const fracNow = Math.max(0, Math.min(1, (elapsedMs - firstMs) / spanMs));
    const fracAhead = Math.max(0, Math.min(1, (elapsedMs + 350 - firstMs) / spanMs));
    const sweepSpanRad = (105 * Math.PI) / 180;
    const startOff = -sign * (sweepSpanRad * 0.5);
    const curOff = startOff + sign * sweepSpanRad * ((fracNow + fracAhead) * 0.5);
    const dirAng = facing + curOff;
    const lengthW = 100 * G2W;
    const halfAngle = (((25 + 14) / 2) * Math.PI) / 180;
    return {
      kind: 'boss_telegraph',
      tag: 'BREATH',
      geometryShape: 2,
      name: skillName,
      impactX: ewx + Math.cos(dirAng) * lengthW * 0.5,
      impactY: ewy + Math.sin(dirAng) * lengthW * 0.5,
      radius: lengthW,
      coneOriginX: ewx,
      coneOriginY: ewy,
      coneDirX: Math.cos(dirAng),
      coneDirY: Math.sin(dirAng),
      coneHalfAngle: halfAngle,
      etaMs: Math.max(0, elapsedMs < firstMs ? firstMs - elapsedMs : 80),
      totalDurMs: clipMs,
      score: 13,
      sev: 2,
      sourceRarity: act.rarity ?? RARITY_UNIQUE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_breath_${e.actionPtr || 0}_${Math.floor(elapsedMs / 250)}`,
    };
  }

  if (PERENNIAL_KING_BEACON_TOSS_RX.test(skillName)) {
    const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : 1800;
    const elapsedMs = rawDur > 0 ? (rawProg * 1000) / animSpd : Math.max(0, clipMs - (Number(act.remainMs) || 0));
    const leftMs = clipMs * (700 / 1800) - elapsedMs;
    if (leftMs > 145 || leftMs <= -560) return null;
    const tx = Number.isFinite(ctx?.px) ? ctx.px : ewx + Math.cos(facing) * 35 * G2W;
    const ty = Number.isFinite(ctx?.py) ? ctx.py : ewy + Math.sin(facing) * 35 * G2W;
    const dx = tx - ewx;
    const dy = ty - ewy;
    const distG = Math.hypot(dx, dy) / G2W;
    if (!(distG >= 8 && distG <= 80)) return null;
    const padG = 4.5;
    const lenG = distG + 7;
    const lenW = lenG * G2W;
    const ux = dx / (distG * G2W);
    const uy = dy / (distG * G2W);
    const ex = ewx + ux * lenW;
    const ey = ewy + uy * lenW;
    const beaconHalfW = (4 + padG) * G2W;
    return {
      kind: 'boss_telegraph',
      tag: 'BEACON',
      name: 'GAPerennialKingBeaconSpearStab',
      beamStartX: ewx,
      beamStartY: ewy,
      beamEndX: ex,
      beamEndY: ey,
      beamHalfWidth: beaconHalfW,
      beamDirX: ux,
      beamDirY: uy,
      impactX: (ewx + ex) * 0.5,
      impactY: (ewy + ey) * 0.5,
      radius: beaconHalfW,
      etaMs: Math.max(0, leftMs + 66),
      totalDurMs: clipMs,
      score: 12,
      sev: 2,
      sourceRarity: act.rarity ?? RARITY_UNIQUE,
      entityId: e.id || 0,
      fingerprint: `${e.id || 0}_beacon_lane_${e.actionPtr || 0}`,
      secondaryHazard: {
        kind: 'boss_telegraph',
        tag: 'BEACONIMP',
        name: 'GAPerennialKingBeaconSpearImpact',
        impactX: ex,
        impactY: ey,
        radius: (11 + padG) * G2W,
        etaMs: Math.max(0, leftMs + 220),
        totalDurMs: clipMs,
        score: 13,
        sev: 2,
        sourceRarity: act.rarity ?? RARITY_UNIQUE,
        entityId: e.id || 0,
        fingerprint: `${e.id || 0}_beacon_imp_${e.actionPtr || 0}`,
      },
    };
  }

  const laneHaz = _buildBossLaneTelegraphHazard(e, act, skillName, ewx, ewy, facing, animSpd, rawDur, rawProg, ctx);
  if (laneHaz) return laneHaz;
  return _buildBossGeometryHazard(e, act, skillName, ewx, ewy, facing, animSpd, rawDur, rawProg);
}

function _pushSpecialWithSecondary(special, out) {
  if (!special) return false;
  let pushed = false;
  if (!dodgedActions.has(special.fingerprint)) {
    out.push(special);
    pushed = true;
  }
  if (special.secondaryHazard && !dodgedActions.has(special.secondaryHazard.fingerprint)) {
    out.push(special.secondaryHazard);
    pushed = true;
  }
  return pushed;
}

function _emitActorTelegraphOrChargedShot(e, act, bossCatchallArmed, ctx) {
  if (act.isBoss && CFG.catBossTelegraphs) {
    const special = buildBossSpecialTelegraphHazard(e, act, ctx);
    if (special) {
      _pushSpecialWithSecondary(special, ctx.out);
      return;
    }
  }
  const beforeLen = ctx.out.length;
  tryCollectGeometryTelegraph(e, act, bossCatchallArmed, ctx);
  if (ctx.out.length > beforeLen) {
    const pushed = ctx.out[ctx.out.length - 1];
    if (isUnrollableSkill(act.skillName)) {
      pushed.unavoidableRoll = true;
      pushed.sev = Math.max(pushed.sev || 1, 2);
    }
    if (act.acceleratedPlayback) {
      pushed.acceleratedPlayback = true;
      return;
    }
  }
  if (ctx.out.length === beforeLen && !act.hasGeo) {
    const addProj = readCombatStat(e, POE2_STAT_IDS.NUMBER_OF_ADDITIONAL_PROJECTILES);
    const isVolleyCast =
      CFG.catProjectiles &&
      act.rarity >= RARITY_RARE &&
      (addProj > 0 || MONSTER_VOLLEY_SKILL_RX.test(String(act.skillName || '')));
    if (isVolleyCast && Number.isFinite(act.twx) && Number.isFinite(act.twy)) {
      const fanHazards = predictMonsterVolleyFanHazards(e, act.ewx, act.ewy, act.twx, act.twy, {
        count: Math.max(1, 1 + Math.max(0, addProj)),
        etaMs: Math.max(80, Number(act.remainMs) || 350),
        skillName: act.skillName,
        isBoss: act.isBoss,
      });
      for (let fi = 0; fi < fanHazards.length; fi++) {
        ctx.out.push(fanHazards[fi]);
      }
      if (fanHazards.length > 0) return;
    }
    if (act.rarity < RARITY_UNIQUE) {
      const charged = buildNonBossChargedShotHazard(e, act.ewx, act.ewy, ctx.px, ctx.py, ctx.rollDistGrid);
      if (charged && !dodgedActions.has(charged.fingerprint)) {
        ctx.out.push(charged);
      }
    }
  }
}

function _isActorSkillFilteredOut(skillName, rarity, ctx) {
  if (rarity >= RARITY_UNIQUE && isNonDamageBossEmptyAction(skillName)) return true;
  if (ctx.denyList.length && nameMatches(skillName, ctx.denyList)) return true;
  if (ctx.allowList.length && !nameMatches(skillName, ctx.allowList)) return true;
  return false;
}

export function buildWispSuicideBurstHazard(e, act) {
  if (!e || !act || act.isBoss) return null;
  const skillName = String(act.skillName || e.actionSkillName || e.currentActionName || '');
  if (!VRIL_WISP_SUICIDE_RX.test(skillName)) return null;
  const meta = `${e.baseEntityPath || e.path || ''} ${e.name || ''}`;
  if (!VRIL_WISP_MONSTER_RX.test(meta)) return null;
  if (!Number.isFinite(act.ewx) || !Number.isFinite(act.ewy)) return null;

  const animSpd = deriveMonsterAnimSpeed(e);
  const rawDur = Number(e.animationDuration) || 0;
  const rawProg = Number(e.animationProgress) || 0;
  const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : 1500;
  const contactMs = clipMs * (991 / 1500);
  const elapsedMs = rawDur > 0 ? (rawProg * 1000) / animSpd : Math.max(0, clipMs - (Number(act.remainMs) || 0));
  const lingerEndMs = contactMs + 100;
  if (elapsedMs > lingerEndMs) return null;

  const firstEtaMs = contactMs - elapsedMs;
  return {
    kind: 'boss_telegraph',
    tag: 'VRILBURST',
    name: skillName,
    impactX: act.ewx,
    impactY: act.ewy,
    radius: 18 * G2W,
    etaMs: Math.max(0, firstEtaMs),
    totalDurMs: clipMs,
    unavoidableRoll: firstEtaMs <= 0,
    score: 12,
    sev: 2,
    sourceRarity: act.rarity ?? 0,
    entityId: e.id || 0,
    fingerprint: `${e.id || 0}_vrilburst_${e.actionPtr || 0}`,
  };
}

export function buildPerennialKingBeaconBoltHazards(boss, entities, act = null) {
  if (!boss || !Array.isArray(entities) || entities.length < 2) return null;
  const bwx = Number.isFinite(act?.ewx)
    ? act.ewx
    : Number.isFinite(boss.worldX)
      ? boss.worldX
      : Number.isFinite(boss.gridX)
        ? boss.gridX * G2W
        : NaN;
  const bwy = Number.isFinite(act?.ewy)
    ? act.ewy
    : Number.isFinite(boss.worldY)
      ? boss.worldY
      : Number.isFinite(boss.gridY)
        ? boss.gridY * G2W
        : NaN;
  if (!Number.isFinite(bwx) || !Number.isFinite(bwy)) return null;

  const animSpd = deriveMonsterAnimSpeed(boss);
  const rawDur = Number(boss.animationDuration) || 0;
  const rawProg = Number(boss.animationProgress) || 0;
  const progFrac = rawDur > 0 ? rawProg / rawDur : rawProg;
  if (!Number.isFinite(progFrac) || progFrac < 0.5 || progFrac > 1.05) return null;

  const pair = [];
  for (let i = 0; i < entities.length; i++) {
    const o = entities[i];
    if (
      !o ||
      o.isLocalPlayer ||
      o.isFriendly === true ||
      o.reaction === 1 ||
      o.isAllied === true ||
      o.isMine === true
    ) {
      continue;
    }
    const meta = String(o.baseEntityPath || o.path || o.name || '');
    if (!PERENNIAL_KING_BEACON_ENTITY_RX.test(meta)) continue;
    const ox = Number.isFinite(o.worldX) ? o.worldX : Number.isFinite(o.gridX) ? o.gridX * G2W : NaN;
    const oy = Number.isFinite(o.worldY) ? o.worldY : Number.isFinite(o.gridY) ? o.gridY * G2W : NaN;
    if (!Number.isFinite(ox) || !Number.isFinite(oy)) continue;
    if (
      pair.length === 1 &&
      ((o.id && pair[0].id && o.id === pair[0].id) || (o.address && o.address === pair[0].address))
    ) {
      continue;
    }
    pair.push({ id: o.id || 0, address: o.address || 0, wx: ox, wy: oy });
    if (pair.length > 2) return null;
  }
  if (pair.length !== 2) return null;

  const pairSepG = dist2d(pair[0].wx, pair[0].wy, pair[1].wx, pair[1].wy) / G2W;
  if (pairSepG < 38 || pairSepG > 77) return null;
  for (let i = 0; i < 2; i++) {
    const dBossG = dist2d(pair[i].wx, pair[i].wy, bwx, bwy) / G2W;
    if (dBossG < 35 || dBossG > 66) return null;
  }

  const clipMs = rawDur > 0 ? (rawDur * 1000) / animSpd : 3466;
  const remainMs = Math.max(50, (1 - Math.min(1, progFrac)) * clipMs + 100);
  const radW = 24 * G2W;
  const out = [];
  for (let i = 0; i < 2; i++) {
    out.push({
      kind: 'boss_telegraph',
      tag: 'BEACONBOLT',
      name: 'EDSPerennialKingBeaconLightningBolt',
      impactX: pair[i].wx,
      impactY: pair[i].wy,
      radius: radW,
      etaMs: remainMs,
      totalDurMs: clipMs,
      unavoidableRoll: true,
      score: 16,
      sev: 2,
      sourceRarity: act?.rarity ?? RARITY_UNIQUE,
      entityId: boss.id || 0,
      fingerprint: `${boss.id || 0}_beaconbolt_${boss.actionPtr || 0}_${i}`,
    });
  }
  return out;
}

function _tryPushSpecialOrBurstTelegraph(e, act, ctx) {
  const skillName = act.skillName;
  if (act.isBoss && CFG.catBossTelegraphs && PERENNIAL_KING_BEACON_BOLTS_RX.test(skillName)) {
    const pairHazards = buildPerennialKingBeaconBoltHazards(e, ctx.entities, act);
    if (pairHazards) {
      for (let i = 0; i < pairHazards.length; i++) {
        if (!dodgedActions.has(pairHazards[i].fingerprint)) ctx.out.push(pairHazards[i]);
      }
      return true;
    }
    return true;
  }
  if (act.isBoss && CFG.catBossTelegraphs && isBossSpecialTelegraphSkill(skillName)) {
    const special = buildBossSpecialTelegraphHazard(e, act, ctx);
    if (special) {
      _pushSpecialWithSecondary(special, ctx.out);
    }
    return true;
  }
  if (!act.isBoss && VRIL_WISP_SUICIDE_RX.test(skillName)) {
    const burst = buildWispSuicideBurstHazard(e, act);
    if (burst && !dodgedActions.has(burst.fingerprint)) {
      ctx.out.push(burst);
      return true;
    }
  }
  if (isEliteSpecialTelegraphSkill(skillName)) {
    const eliteHaz = buildEliteMonsterSpecialHazard(e, act, ctx);
    if (eliteHaz) {
      _pushSpecialWithSecondary(eliteHaz, ctx.out);
      return true;
    }
  }
  return false;
}

function processActiveActorEntity(e, ewx, ewy, bossCatchallArmed, ctx) {
  const hiddenLeap = isHiddenLeapingBoss(e);
  if (
    !hasEntityActor(e) ||
    (!e.hasActiveAction && !hiddenLeap) ||
    !e.isAlive ||
    isDeadOrZeroHpActor(e) ||
    (!hiddenLeap && isNonHostileOrHiddenMonster(e))
  ) {
    return;
  }
  if (e._dllActionFp && dllActionDodged.has(e._dllActionFp) && !ctx.inDoubleDodgeWindow) return;
  if (isMinionOrNpcPath(e)) return;

  if (hiddenLeap) {
    _pushHiddenLeapTelegraph(e, ewx, ewy, ctx);
    return;
  }

  _recordDebugActorAction(e, ewx, ewy, ctx);

  const resolvedTarget = _resolveActorActionTarget(e, ewx, ewy, ctx);
  if (!resolvedTarget) return;
  const { hasTarget, twx, twy } = resolvedTarget;

  const aoe = e.actionSkillAoE || 0;
  const animSpd = deriveMonsterAnimSpeed(e);
  const animDur = (e.animationDuration || 0) / animSpd;
  const animProg = (e.animationProgress || 0) / animSpd;
  const skillName = e.actionSkillName || e.currentActionName || e.name || '';
  const isLoopingFlurry =
    RUDJA_FLURRY_RX.test(`${skillName} ${e.animationName || ''}`) &&
    (e.animationDuration || 0) > 0 &&
    (e.animationProgress || 0) >= (e.animationDuration || 0) - 0.05;
  let remainMs = (animDur - animProg) * 1000;
  if (isLoopingFlurry) {
    remainMs = Math.max(80, remainMs);
  } else if (animDur > 0 && (remainMs < 50 || animDur * 1000 < ctx.minDurMs)) {
    return;
  }

  const hasGeo = !!e.hasGeometryAttack;
  const geoRadiusGrid = e.geometryRadius || 0;
  const geoShape = hasGeo ? e.geometryShape || 0 : 0;
  const effectiveRadius = hasGeo
    ? geoRadiusGrid > 0
      ? geoRadiusGrid * G2W
      : aoe > 0
        ? aoe
        : dist2d(ewx, ewy, twx, twy)
    : aoe;

  const rarity = getEntityRarity(e);
  if (_isActorSkillFilteredOut(skillName, rarity, ctx)) return;

  const rawElapsedMs = (Number(e.animationProgress) || 0) * 1000;
  const acceleratedPlayback =
    rarity >= RARITY_UNIQUE && (Number(e.animationDuration) || 0) > 0
      ? observePairedPlayback(
          e.id || 0,
          skillName || e.animationName || 'act',
          rawElapsedMs,
          ctx.now,
          _ownerHardCCd(e.id || 0, ctx.entities)
        )
      : false;
  const act = {
    ewx,
    ewy,
    twx,
    twy,
    hasTarget,
    aoe,
    animDur,
    remainMs,
    hasGeo,
    geoShape,
    effectiveRadius,
    rarity,
    isBoss: rarity === RARITY_UNIQUE,
    isRareElite: rarity === RARITY_RARE || rarity === RARITY_MAGIC,
    skillName,
    acceleratedPlayback,
  };

  if (_tryPushSpecialOrBurstTelegraph(e, act, ctx)) return;

  const namedResult = tryCollectNamedMeleeOrCharge(e, act, ctx);
  if (namedResult === 'pushed' || namedResult === 'skip') return;

  const isMelee = !hasGeo && !act.isBoss && aoe <= 0 && dist2d(ewx, ewy, twx, twy) < (CFG.meleeRangeWorld || 300);
  if (isMelee && tryCollectMeleeSwing(e, act, ctx)) {
    return;
  }
  _emitActorTelegraphOrChargedShot(e, act, bossCatchallArmed, ctx);
}

function applyCalmTierAndSaturation(out, enemies, px, py, mode, inSekhema) {
  if (out.length) {
    const soft = SOFT_GROUND_BLEED_ON
      ? /chill|coldsnap|shock|ignit|burn|abysscrack|blood|bleed/i
      : /chill|coldsnap|shock|ignit|burn|abysscrack/i;
    const r70sq = 70 * G2W * (70 * G2W);
    const calmEligible = CALM_TIER_GROUND_ON && mode !== 'boss' && !inSekhema;
    let hostileNear = false;
    let eliteNear = false;
    let packNear = 0;
    for (let i = 0; i < enemies.length; i++) {
      const en = enemies[i];
      const dx = en.wx - px;
      const dy = en.wy - py;
      if (dx * dx + dy * dy <= r70sq) {
        hostileNear = true;
        packNear++;
        if (calmEligible && en.rarity >= RARITY_RARE) eliteNear = true;
      }
    }
    let groundStrip = 0;
    for (let i = 0; i < out.length; i++) {
      const h = out[i];
      if (h.kind === 'ground' && h.sev !== 2 && !_RX_H44.test(h.name || '')) groundStrip++;
    }
    const saturated = groundStrip >= CALM_MAX_GROUND || packNear >= CALM_MAX_PACK;
    let calm = calmEligible && !eliteNear && !saturated;
    if (calm) {
      for (let i = 0; i < out.length; i++) {
        if (out[i].kind !== 'ground') {
          calm = false;
          break;
        }
      }
    }
    if (calm) {
      let stripped = 0;
      for (let i = out.length - 1; i >= 0; i--) {
        if (out[i].kind === 'ground' && out[i].sev !== 2 && !_RX_H44.test(out[i].name || '')) {
          out.splice(i, 1);
          stripped++;
        }
      }
      if (stripped > 0 && !_calmWasStripping) {
        logMsg(
          `[Dodge] calm-tier: walking through ${stripped} ground hazard(s) (no rare/unique <=70u, no live threat)`
        );
      }
      _calmWasStripping = stripped > 0;
    } else {
      _calmWasStripping = false;
      if (!hostileNear) {
        for (let i = out.length - 1; i >= 0; i--) {
          if (out[i].kind === 'ground' && out[i].sev !== 2 && soft.test(out[i].name || '')) out.splice(i, 1);
        }
      }
    }
  }

  const ARENA_SATURATION_N = 8;
  if ((mode === 'boss' || mode === 'rare') && out.length >= ARENA_SATURATION_N) {
    const kept = [];
    const satBufSev2 = 15 * G2W;
    const satBufGround = 3.5 * G2W;
    for (let i = 0; i < out.length; i++) {
      const h = out[i];
      if (h.kind !== 'ground') {
        kept.push(h);
        continue;
      }
      const hd = dist2d(px, py, h.impactX, h.impactY);
      if (h.sev === 2) {
        if (hd <= h.radius + satBufSev2) kept.push(h);
        continue;
      }
      if (hd <= h.radius + satBufGround) kept.push(h);
    }
    if (kept.length !== out.length) {
      if (!_satWasOn) {
        _satWasOn = true;
        logMsg(`[Dodge] arena saturated (${out.length} hazards) -> positional mode (kept ${kept.length})`);
      }
      out.length = 0;
      for (let i = 0; i < kept.length; i++) out.push(kept[i]);
    }
  } else if (_satWasOn && out.length < ARENA_SATURATION_N - 2) {
    _satWasOn = false;
  }
}

function pruneScanHistories(seenProjIds, now) {
  for (const [id, entry] of projHistory) {
    if (!seenProjIds.has(id) && now - entry.time > PROJ_HISTORY_TTL) projHistory.delete(id);
  }
  for (const [fp, t] of dodgedActions) {
    if (now - t > DODGED_ACTION_TTL_MS) dodgedActions.delete(fp);
  }
  for (const [fp, t] of dllActionDodged) {
    if (now - t > DLL_ACTION_DEDUP_TTL_MS) dllActionDodged.delete(fp);
  }
  for (const [id, entry] of movePosHistory) {
    if (now - entry.time > PROJ_HISTORY_TTL) movePosHistory.delete(id);
  }
}

const _enemyRecPool = [];
const _enemiesScratch = [];
const _collectResult = { hazards: null, enemies: null };

function recordNearbyHostile(e, ewx, ewy, px, py, enemyRangeSq, enemies) {
  if (!hasEntityActor(e) || !e.isAlive || isDeadOrZeroHpActor(e) || isNonHostileOrHiddenMonster(e)) return;
  if (isPassiveBoneWallEntity(e)) return;
  const metaPath = e.baseEntityPath || e.path || e.name || '';
  if (isEncounterHazardDaemon(metaPath)) return;
  if (_RX_H8.test(metaPath)) return;
  const ddx = ewx - px;
  const ddy = ewy - py;
  if (ddx * ddx + ddy * ddy > enemyRangeSq) return;
  const eAct = lowerCached(e.actionSkillName || e.currentActionName || '');
  const isNonThreatAct =
    !eAct ||
    eAct === 'move' ||
    eAct === 'walk' ||
    eAct === 'run' ||
    eAct === 'idle' ||
    _RX_H45.test(eAct) ||
    isNonDamageBossEmptyAction(eAct);
  let rec = _enemyRecPool[enemies.length];
  if (rec === undefined) {
    rec = { id: 0, wx: 0, wy: 0, radius: 0, rarity: 0, acting: false };
    if (_enemyRecPool.length < 1024) _enemyRecPool.push(rec);
  }
  rec.id = e.id || 0;
  rec.wx = ewx;
  rec.wy = ewy;
  rec.radius = Math.max(e.boundsX || 0, e.boundsY || 0, 30);
  rec.rarity = getEntityRarity(e);
  rec.acting = !!e.hasActiveAction && !isNonThreatAct;
  enemies.push(rec);
}
function _collectRet(out, enemies) {
  _collectResult.hazards = out;
  _collectResult.enemies = enemies;
  return _collectResult;
}

const _trialFlagsScratch = { inSekhema: false, inChaos: false };
const _scanCtx = {
  player: null,
  entities: null,
  now: 0,
  px: 0,
  py: 0,
  out: null,
  allowList: null,
  denyList: null,
  mode: 'boss',
  rollDistGrid: 0,
  habHpFrac: 1,
  minRadius: 0,
  minDurMs: 0,
  lookahead: 0,
  hazardMonsterKeywords: null,
  seenProjIds: null,
  seenHazardEntityIds: null,
  inSekhema: false,
  inChaos: false,
  inDoubleDodgeWindow: false,
};

function resolveTrialZoneFlags() {
  let inSekhema = POE2Cache.sekhemaActive === true;
  let inChaos = false;
  try {
    const areaInfo = POE2Cache.getAreaInfo();
    if (!inSekhema) inSekhema = isInSekhemaTrial(areaInfo);
    inChaos = isInChaosTrial(areaInfo);
  } catch (_) {}
  _trialFlagsScratch.inSekhema = inSekhema;
  _trialFlagsScratch.inChaos = inChaos;
  return _trialFlagsScratch;
}

function _appendBoneWallAndVolleyState(entities, player, out, px, py, vN, vSX, vSY, vRangeSqW, now) {
  const boneTrap = detectBoneWallTrap(entities, player);
  if (boneTrap.trapped) {
    for (let bi = 0; bi < boneTrap.segments.length; bi++) {
      const seg = boneTrap.segments[bi];
      out.push({
        kind: 'ground',
        tag: 'WALL',
        impactX: seg.wx,
        impactY: seg.wy,
        radius: Math.max(seg.entity.boundsX || 0, seg.entity.boundsY || 0, 55),
        etaMs: 0,
        score: 18,
        sev: 1,
        name: 'BoneWall',
        sourceRarity: RARITY_NORMAL,
        entityId: seg.entity.id || 0,
      });
    }
  }
  if (!VOLLEY_EGRESS_ON) {
    _volleyZone = null;
    return;
  }
  if (vN < VOLLEY_FLEE_COUNT) {
    let pN = 0;
    let pSX = 0;
    let pSY = 0;
    for (let i = 0; i < out.length; i++) {
      const h = out[i];
      if (!h || h.kind !== 'projectile' || h.startX === undefined) continue;
      const pdx = h.startX - px;
      const pdy = h.startY - py;
      if (pdx * pdx + pdy * pdy <= vRangeSqW && projectileThreatensPlayer(px, py, h)) {
        pN++;
        pSX += h.startX;
        pSY += h.startY;
      }
    }
    if (pN >= VOLLEY_FLEE_COUNT) {
      vN = pN;
      vSX = pSX;
      vSY = pSY;
    }
  }
  _volleyZone = vN >= VOLLEY_FLEE_COUNT ? { x: vSX / vN, y: vSY / vN, count: vN, at: now } : null;
}

let _hasHostileBossNear = false;

function _inferProjectileCasterContext(enemies, out) {
  let bossNear = false;
  for (let i = 0; i < enemies.length; i++) {
    if ((enemies[i].rarity || 0) >= RARITY_UNIQUE) {
      bossNear = true;
      break;
    }
  }
  _hasHostileBossNear = bossNear;
  if (enemies.length === 0) return;
  const casterMaxSq = 65 * G2W * (65 * G2W);
  for (let i = 0; i < out.length; i++) {
    const h = out[i];
    if (!h || h.kind !== 'projectile' || (h.sourceRarity || 0) >= RARITY_UNIQUE) continue;
    if (bossNear) {
      h.sourceRarity = RARITY_UNIQUE;
      continue;
    }
    const sx = Number.isFinite(h.startX) ? h.startX : h.impactX;
    const sy = Number.isFinite(h.startY) ? h.startY : h.impactY;
    let bestRar = h.sourceRarity || RARITY_NORMAL;
    for (let j = 0; j < enemies.length; j++) {
      const en = enemies[j];
      if ((en.rarity || 0) <= bestRar) continue;
      const dx = en.wx - sx;
      const dy = en.wy - sy;
      if (dx * dx + dy * dy <= casterMaxSq) {
        bestRar = en.rarity;
        if (bestRar >= RARITY_UNIQUE) break;
      }
    }
    h.sourceRarity = bestRar;
  }
}

const _scanSeenProjIds = new Set();
const _scanSeenHazardEntityIds = new Set();

const ENEMY_PROX_AURA_KEYS = Object.freeze([
  'archnemesis_time_bubble',
  'monster_aura_executioner',
  'monster_flask_drain_aura',
  'generic_buff_aura',
]);

function tryCollectEnemyProximityAuraHazards(e, ewx, ewy, ctx) {
  if (!CFG.catGroundEffects || !e || e.isHostile === false || e.isAlive === false || e.isDead === true) return;
  if (getEntityRarity(e) < RARITY_RARE) return;
  const buffs = Array.isArray(e.buffs) ? e.buffs : null;
  if (!buffs || buffs.length === 0) return;
  for (let i = 0; i < buffs.length; i++) {
    const raw = typeof buffs[i] === 'string' ? buffs[i] : String(buffs[i]?.name || buffs[i]?.id || '');
    if (!raw) continue;
    const low = raw.trim().toLowerCase();
    const slash = Math.max(low.lastIndexOf('/'), low.lastIndexOf('\\'));
    const key = slash >= 0 ? low.slice(slash + 1) : low;
    if (!ENEMY_PROX_AURA_KEYS.includes(key)) continue;
    const meta = POE2_MONSTER_AURA_BUFFS[key];
    if (!meta || !(meta.radiusGrid > 0)) continue;
    const radW = meta.radiusGrid * G2W;
    if (dist2d(ctx.px, ctx.py, ewx, ewy) > radW + ctx.rollDistGrid * G2W + 40) continue;
    ctx.out.push({
      kind: 'ground',
      tag: 'AURA',
      impactX: ewx,
      impactY: ewy,
      radius: radW,
      etaMs: 0,
      score: meta.severity === 'deadly' ? 9 : 6,
      sev: 1,
      name: meta.id,
      sourceRarity: getEntityRarity(e),
      entityId: e.id || 0,
    });
  }
}

function collectHazardsAndEnemies(player, now, allowList, denyList, effectiveMode) {
  const out = [];
  const enemies = _enemiesScratch;
  enemies.length = 0;
  const px = player.worldX;
  const py = player.worldY;
  const maxRangeGrid = (CFG.scanRangeWorld || AUTO_DODGE_DEFAULTS.scanRangeWorld) / G2W;

  let entities;
  try {
    entities = POE2Cache.getEntities({ maxDistance: maxRangeGrid, lightweight: true, includeBuffs: true });
  } catch (_) {
    return _collectRet(out, enemies);
  }
  if (!entities) return _collectRet(out, enemies);
  _lastScannedEntities = entities;
  if (typeof POE2Cache.refreshRareMonsterModsCache === 'function') {
    try {
      POE2Cache.refreshRareMonsterModsCache(entities, maxRangeGrid);
    } catch (_) {}
  }

  const rollDistGrid = resolveEffectiveRollDistGrid(player);
  const enemyRangeWorld = (rollDistGrid * 2 + 20) * G2W;
  const enemyRangeSq = enemyRangeWorld * enemyRangeWorld;
  const trial = resolveTrialZoneFlags();
  const inSekhema = trial.inSekhema;

  const ctx = _scanCtx;
  ctx.player = player;
  ctx.entities = entities;
  ctx.now = now;
  ctx.px = px;
  ctx.py = py;
  ctx.out = out;
  ctx.allowList = allowList;
  ctx.denyList = denyList;
  ctx.mode = effectiveMode || CFG.mode || 'boss';
  ctx.rollDistGrid = rollDistGrid;
  ctx.habHpFrac = computeGuardedHpPct(player) / 100;
  ctx.minRadius = Number(CFG.minRadiusWorld) || 0;
  ctx.minDurMs = Number(CFG.minDurationMs) || 0;
  ctx.lookahead = Number(CFG.lookaheadMs) || AUTO_DODGE_DEFAULTS.lookaheadMs;
  ctx.hazardMonsterKeywords = parseList(CFG.hazardMonsterKeywords);
  _scanSeenProjIds.clear();
  ctx.seenProjIds = _scanSeenProjIds;
  _scanSeenHazardEntityIds.clear();
  ctx.seenHazardEntityIds = _scanSeenHazardEntityIds;
  ctx.inSekhema = inSekhema;
  ctx.inChaos = trial.inChaos;
  ctx.inDoubleDodgeWindow = DOUBLE_DODGE_ON && now - lastDodgeAt < DOUBLE_DODGE_WINDOW_MS;
  if (CFG.debug) _dbgActions = [];

  let vN = 0;
  let vSX = 0;
  let vSY = 0;
  const vRangeSqW = VOLLEY_RANGE_U * G2W * (VOLLEY_RANGE_U * G2W);

  for (let idx = 0; idx < entities.length; idx++) {
    let e = entities[idx];
    if (!e || e.isLocalPlayer) continue;
    if (FRIENDLY_SOURCE_EXEMPT_ON && isExplicitlyFriendlyToPlayer(e, player)) continue;

    const ewx = Number.isFinite(e.worldX) ? e.worldX : Number.isFinite(e.gridX) ? e.gridX * G2W : NaN;
    const ewy = Number.isFinite(e.worldY) ? e.worldY : Number.isFinite(e.gridY) ? e.gridY * G2W : NaN;
    if (!Number.isFinite(ewx) || !Number.isFinite(ewy)) continue;

    if (VOLLEY_EGRESS_ON && VOLLEY_BALL_RX.test(e.baseEntityPath || e.name || '')) {
      const bdx = ewx - px;
      const bdy = ewy - py;
      if (bdx * bdx + bdy * bdy <= vRangeSqW) {
        vN++;
        vSX += ewx;
        vSY += ewy;
      }
    }

    e = recoverDllCurrentAction(e, now, ctx.mode, px, py);

    if (tryCollectSekhemaHazard(e, ewx, ewy, ctx)) continue;
    if (tryCollectChaosHazard(e, ewx, ewy, ctx)) continue;

    recordNearbyHostile(e, ewx, ewy, px, py, enemyRangeSq, enemies);
    tryCollectEnemyProximityAuraHazards(e, ewx, ewy, ctx);

    if (tryCollectProjectileHazard(e, ewx, ewy, ctx)) continue;
    if (tryCollectSpecialMarkerHazard(e, ewx, ewy, ctx)) continue;
    if (tryCollectHazardMonster(e, ewx, ewy, ctx)) continue;
    if (tryCollectGroundEffectHazard(e, ewx, ewy, ctx)) continue;

    const rawPath = (e.baseEntityPath || e.path || e.name || '') + '';
    if (tryCollectClassifiedGroundHazard(e, ewx, ewy, rawPath, ctx)) continue;
    tryCollectDeployableFieldHazard(e, ewx, ewy, rawPath, ctx);

    const bossCatchallArmed =
      CFG.bossFightActive === true ||
      CFG.bossEngaged === true ||
      now < _openerGuardUntil ||
      ((e.healthCurrent || 0) > 0 && (e.healthCurrent || 0) < (e.healthMax || 1));

    tryCollectBossAnimCatchall(e, ewx, ewy, bossCatchallArmed, ctx);
    processActiveActorEntity(e, ewx, ewy, bossCatchallArmed, ctx);
  }

  updateVolatileDeathTracker(entities, now, out);
  if (CFG.catBossTelegraphs) {
    updateAsiniaPlacedBlasts(entities, player, now, out);
    updateWolfFogPhaseHazards(entities, player, now, out);
    updateStormShelterHazards(entities, player, now, out);
  }
  _appendBoneWallAndVolleyState(entities, player, out, px, py, vN, vSX, vSY, vRangeSqW, now);
  _inferProjectileCasterContext(enemies, out);

  pruneScanHistories(ctx.seenProjIds, now);
  _mortarClockRegistry.finishDisappeared(ctx.seenProjIds, now);
  applyCalmTierAndSaturation(out, enemies, px, py, ctx.mode, inSekhema);

  if (PROJ_FALLBACK_NEEDS_SHOOTER) {
    let near = 0;
    for (let i = 0; i < enemies.length; i++) {
      const dx = enemies[i].wx - px;
      const dy = enemies[i].wy - py;
      if (dx * dx + dy * dy <= PROJ_SHOOTER_RANGE_SQ) near++;
    }
    _prevPassHostileNear = near;
  }

  return _collectRet(out, enemies);
}

export function observeBossMortarHazard(entityId, sourceKey, nowMs, wx, wy, collisionCells = 0, name = 'BossMortar') {
  if (!entityId || !sourceKey || !Number.isFinite(wx) || !Number.isFinite(wy)) return null;
  const res = _mortarClockRegistry.observe(entityId, sourceKey, nowMs, wx / G2W, wy / G2W, collisionCells);
  if (!res.handled || res.early || !res.zone) return null;
  const z = res.zone;
  return {
    kind: 'ground',
    tag: 'MORTAR_LAND',
    impactX: z.originGx * G2W,
    impactY: z.originGy * G2W,
    radius: z.radiusG * G2W,
    etaMs: z.etaMs,
    score: 14,
    sev: 2,
    name: String(name || 'BossMortar'),
    sourceRarity: RARITY_UNIQUE,
    entityId,
  };
}

export function getMortarClockDurationMs(sourceKey) {
  return _mortarClockRegistry.getDurationMs(sourceKey);
}

export function finishDisappearedBossMortars(seenProjIds, nowMs) {
  return _mortarClockRegistry.finishDisappeared(seenProjIds, nowMs);
}

export function resetMortarClockRegistry() {
  _mortarClockRegistry.reset();
}

export function collectPackSwingHazards(rawContacts, nowMs, playerWx, playerWy, playerPoolPct = 100, out = null) {
  const gx = playerWx / G2W;
  const gy = playerWy / G2W;
  const pressure = evaluatePackSwingsBurst(rawContacts, nowMs, gx, gy);
  applyLowLifeSwingProtection(pressure, nowMs, gx, gy, playerPoolPct);
  if (Array.isArray(out)) {
    for (let i = 0; i < pressure.zones.length; i++) {
      const z = pressure.zones[i];
      out.push({
        kind: 'melee',
        tag: z.heavyRareSwing ? 'HEAVY_RARE' : z.lowLifeUrgent ? 'LOWLIFE_SWING' : 'PACK_BURST',
        impactX: z.originGx * G2W,
        impactY: z.originGy * G2W,
        radius: (z.radiusG || z.lengthG || 12) * G2W,
        etaMs: Math.max(0, z.nextHitAtMs - nowMs),
        score: z.heavyRareSwing || z.lowLifeUrgent ? 14 : 11,
        sev: z.heavyRareSwing || z.lowLifeUrgent ? 2 : 1,
        name: String(z.skillName || z.sourceId || 'PackSwing'),
        sourceRarity: z.heavyRareSwing ? RARITY_RARE : RARITY_NORMAL,
      });
    }
  }
  return pressure;
}

function distPointToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  let t = lenSq > 0 ? ((px - ax) * dx + (py - ay) * dy) / lenSq : 0;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function _beamHazardPenalty(wx, wy, h, baseScore, includeTurnExtra = true) {
  if (
    !Number.isFinite(h.beamStartX) ||
    !Number.isFinite(h.beamStartY) ||
    !Number.isFinite(h.beamEndX) ||
    !Number.isFinite(h.beamEndY)
  ) {
    return 0;
  }
  const hw = Math.max(35, Number(h.beamHalfWidth) || Number(h.radius) || 35);
  let turnExtra = 0;
  if (
    includeTurnExtra &&
    Number.isFinite(h.slamTurnRad) &&
    Math.abs(h.slamTurnRad) > 1e-4 &&
    Number.isFinite(h.beamDirX) &&
    Number.isFinite(h.beamDirY)
  ) {
    const lenG = Math.hypot(h.beamEndX - h.beamStartX, h.beamEndY - h.beamStartY) / G2W;
    const widthG = (hw * 2) / G2W;
    turnExtra =
      computeSlamTurnPenalty(
        h.slamTurnRad,
        h.beamStartX / G2W,
        h.beamStartY / G2W,
        h.beamDirX,
        h.beamDirY,
        lenG,
        widthG,
        (Number.isFinite(h.playerStartX) ? h.playerStartX : wx) / G2W,
        (Number.isFinite(h.playerStartY) ? h.playerStartY : wy) / G2W,
        wx / G2W,
        wy / G2W,
        Number(h.rollReachG) || 46,
        (Number(h.etaMs) || 400) * 0.001,
        h.evalAsWalk !== true
      ) * 0.1;
  }
  if (h.useExactSat === true && Number.isFinite(h.beamDirX) && Number.isFinite(h.beamDirY)) {
    const lenW = Math.hypot(h.beamEndX - h.beamStartX, h.beamEndY - h.beamStartY);
    const hitSat = testGeometryRectangleSAT(
      (wx - h.beamStartX) / G2W,
      (wy - h.beamStartY) / G2W,
      h.beamDirX,
      h.beamDirY,
      lenW / G2W,
      (hw * 2) / G2W,
      PLAYER_TARGETING_CELLS
    );
    if (!hitSat) return turnExtra;
    const dSat = distPointToSegment(wx, wy, h.beamStartX, h.beamStartY, h.beamEndX, h.beamEndY);
    return baseScore * Math.max(0.25, 1 - dSat / (hw + PLAYER_TARGETING_WORLD)) + turnExtra;
  }
  const d = distPointToSegment(wx, wy, h.beamStartX, h.beamStartY, h.beamEndX, h.beamEndY);
  if (!Number.isFinite(d) || d >= hw) return turnExtra;
  return baseScore * Math.max(0.25, 1 - d / hw) + turnExtra;
}

function _ringSectorHazardPenalty(wx, wy, h, baseScore) {
  const cx = Number.isFinite(h.coneOriginX) ? h.coneOriginX : h.impactX;
  const cy = Number.isFinite(h.coneOriginY) ? h.coneOriginY : h.impactY;
  if (!Number.isFinite(cx) || !Number.isFinite(cy)) return 0;
  const hitRing = testGeometryRingSector(
    (wx - cx) / G2W,
    (wy - cy) / G2W,
    h.coneDirX,
    h.coneDirY,
    h.innerSafeRadius / G2W,
    h.radius / G2W,
    h.coneHalfAngle * 2,
    0
  );
  if (!hitRing) return 0;
  const d = Math.hypot(wx - cx, wy - cy);
  const midR = (h.innerSafeRadius + h.radius) * 0.5;
  const halfBand = Math.max(1, (h.radius - h.innerSafeRadius) * 0.5);
  return baseScore * Math.max(0.2, 1 - Math.abs(d - midR) / halfBand);
}

export function hazardPenalty(wx, wy, h, includeTurnExtra = true) {
  if (!h || !Number.isFinite(wx) || !Number.isFinite(wy)) return 0;
  const baseScore = Number.isFinite(h.score) && h.score > 0 ? h.score : 0;
  if (baseScore <= 0 && h.kind !== 'projectile') return 0;

  if (h.beamStartX !== undefined && h.beamEndX !== undefined) {
    return _beamHazardPenalty(wx, wy, h, baseScore, includeTurnExtra);
  }

  const hasDonut =
    Number.isFinite(h.innerSafeRadius) &&
    h.innerSafeRadius > 0 &&
    Number.isFinite(h.radius) &&
    h.innerSafeRadius < h.radius;
  if (
    hasDonut &&
    h.coneDirX !== undefined &&
    h.coneDirY !== undefined &&
    Number.isFinite(h.coneHalfAngle) &&
    h.coneHalfAngle < Math.PI - 1e-4
  ) {
    return _ringSectorHazardPenalty(wx, wy, h, baseScore);
  }

  if (h.coneOriginX !== undefined && !hasDonut) {
    const rad = Number(h.radius);
    if (
      !Number.isFinite(h.coneOriginX) ||
      !Number.isFinite(h.coneOriginY) ||
      !Number.isFinite(h.coneDirX) ||
      !Number.isFinite(h.coneDirY) ||
      !Number.isFinite(h.coneHalfAngle) ||
      !Number.isFinite(rad) ||
      rad <= 0
    ) {
      return 0;
    }
    const dx = wx - h.coneOriginX;
    const dy = wy - h.coneOriginY;
    const len = Math.sqrt(dx * dx + dy * dy);
    if (!Number.isFinite(len) || len > rad) return 0;
    if (len < 1) return baseScore;
    if (!inGeometrySector(dx, dy, h.coneDirX, h.coneDirY, h.coneHalfAngle * 2)) return 0;
    return baseScore * (1 - len / rad);
  }

  if (h.kind === 'projectile' && h.startX !== undefined && h.startY !== undefined) {
    if (
      !Number.isFinite(h.startX) ||
      !Number.isFinite(h.startY) ||
      !Number.isFinite(h.impactX) ||
      !Number.isFinite(h.impactY)
    ) {
      return 0;
    }
    const fdx = h.impactX - h.startX;
    const fdy = h.impactY - h.startY;
    const flen = Math.hypot(fdx, fdy);
    if (flen > 1e-3) {
      const dirX = fdx / flen;
      const dirY = fdy / flen;
      const rayEndX = h.impactX + dirX * 260;
      const rayEndY = h.impactY + dirY * 260;
      const d = distPointToSegment(wx, wy, h.startX, h.startY, rayEndX, rayEndY);
      const rVal = Number.isFinite(h.radius) && h.radius > 0 ? h.radius : 30;
      const corridor = Math.max(computeProjectileTouchRadiusWorld(rVal, 14), 85);
      if (!Number.isFinite(d) || d >= corridor) return 0;
      return Math.max((baseScore || 10) * 3.5, 35) * (1 - d / corridor);
    }
  }

  const rad = Number(h.radius);
  if (!Number.isFinite(rad) || rad <= 0 || !Number.isFinite(h.impactX) || !Number.isFinite(h.impactY)) {
    return 0;
  }

  if (Number.isFinite(h.innerSafeRadius) && h.innerSafeRadius > 0 && h.innerSafeRadius < rad) {
    const d = Math.hypot(wx - h.impactX, wy - h.impactY);
    if (!Number.isFinite(d) || d < h.innerSafeRadius || d >= rad) return 0;
    const midR = (h.innerSafeRadius + rad) * 0.5;
    const halfBand = Math.max(1, (rad - h.innerSafeRadius) * 0.5);
    return baseScore * Math.max(0.2, 1 - Math.abs(d - midR) / halfBand);
  }

  const dx = wx - h.impactX;
  const dy = wy - h.impactY;
  const d = Math.sqrt(dx * dx + dy * dy);
  if (!Number.isFinite(d) || d >= rad) return 0;
  return baseScore * (1 - d / rad);
}

function pointInHazard(wx, wy, h) {
  return hazardPenalty(wx, wy, h, false) > 0;
}

function segmentIntersectsCircle(ax, ay, bx, by, cx, cy, r) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  let t = lenSq > 0 ? ((cx - ax) * dx + (cy - ay) * dy) / lenSq : 0;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const px = ax + t * dx;
  const py = ay + t * dy;
  const ddx = px - cx;
  const ddy = py - cy;
  return ddx * ddx + ddy * ddy < r * r;
}

function projectileThreatensPlayer(px, py, h) {
  if (h.startX === undefined) return true;
  return segmentIntersectsCircle(
    h.startX,
    h.startY,
    h.impactX,
    h.impactY,
    px,
    py,
    (h.radius || 30) + PLAYER_BODY_WORLD
  );
}

function playerAtRisk(px, py, hazards, effectiveMode = CFG.mode) {
  const isBossContext =
    effectiveMode === 'boss' || CFG.bossFightActive === true || CFG.bossEngaged === true || _hasHostileBossNear;
  const now = Date.now();
  const hasBurstOrPanic = now < _panicUntil || now < _blindEgressUntil;
  for (let i = 0; i < hazards.length; i++) {
    const h = hazards[i];
    if (h.kind === 'projectile') {
      if (shouldHoldLaunchFrameSlowingBolt(h, _playerHpPct, hasBurstOrPanic)) {
        continue;
      }
      if (shouldHoldBouncingBossProjectile(h, px, py, _playerHpPct, hasBurstOrPanic)) {
        continue;
      }
      const rareMerits = effectiveMode === 'rare' && (Number(h.sourceRarity) || 0) >= RARITY_RARE;
      if (h.etaMs <= (CFG.projLookaheadMs || CFG.lookaheadMs || 500) && projectileThreatensPlayer(px, py, h)) {
        if (projectileMeritsEvasion(h, _playerHpPct, isBossContext || rareMerits, _sprintHeavyStunVulnerable)) {
          return true;
        }
        const sk = _standInKeyFor(h.name);
        if (sk && standInLedger.mustEvade(sk, now)) return true;
        if (hazards.length === 1) _noteToleratedThreat(sk, now, _dodgeLastVitalPct);
      }
      continue;
    }
    if (pointInHazard(px, py, h)) return true;
  }
  return false;
}

export function hazardSeverityRank(h) {
  if (!h || typeof h !== 'object') return 0;
  if (h.sev === 2 || h.kind === 'sekhema_trap' || h.kind === 'chaos_hazard') return 4;
  if (
    h.kind === 'boss_telegraph' ||
    h.kind === 'rare_telegraph' ||
    h.beamStartX !== undefined ||
    h.coneOriginX !== undefined ||
    h.kind === 'melee'
  ) {
    return 3;
  }
  if (h.kind === 'projectile' || h.kind === 'hazard_monster') return 2;
  return 1;
}

function hazardSeverityWeight(h) {
  const rank = hazardSeverityRank(h);
  if (rank >= 4) return 1.8;
  if (rank === 3) return 1.5;
  if (rank === 2) return 1.15;
  return 1.0;
}

function scoreCandidatePos(wx, wy, hazards) {
  let score = 0;
  for (let i = 0; i < hazards.length; i++) {
    const h = hazards[i];
    score += hazardPenalty(wx, wy, h) * hazardSeverityWeight(h);
  }
  return score;
}

function enemyPenalty(wx, wy, enemies) {
  let total = 0;
  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    const d = Math.hypot(wx - e.wx, wy - e.wy);
    const buffer = e.radius + 50;
    if (d < buffer) total += 20 * (1 - d / buffer);
  }
  return total;
}

export function freshPackLandingPenalty(px, py, landWx, landWy, enemies) {
  if (!Array.isArray(enemies) || enemies.length === 0) return 0;
  const farPlayerThresh = 28 * G2W;
  const closeLandThresh = 22 * G2W;
  const gapThresh = 30 * G2W;
  const bossLocalThresh = 55 * G2W;
  let freshCount = 0;
  let nearGapCount = 0;
  let preserveGap = enemies.length >= 3;
  let newInGap = 0;
  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    if (!e || !Number.isFinite(e.wx) || !Number.isFinite(e.wy)) continue;
    const rarity = Number(e.rarity) || 0;
    const dPlayer = Math.hypot(e.wx - px, e.wy - py);
    const dLand = Math.hypot(e.wx - landWx, e.wy - landWy);
    if (dPlayer > farPlayerThresh && dLand <= closeLandThresh) {
      freshCount++;
    }
    if (!preserveGap) continue;
    if (rarity >= 3 && dPlayer <= bossLocalThresh) {
      preserveGap = false;
      continue;
    }
    if (dPlayer <= gapThresh) {
      nearGapCount++;
      if (nearGapCount > 1 || dPlayer <= closeLandThresh) preserveGap = false;
    } else if (rarity < 3 && dLand <= gapThresh) {
      newInGap++;
    }
  }
  let pen = freshCount > 0 ? Math.min(64, freshCount * 16) + (freshCount >= 3 ? 24 : 0) : 0;
  if (preserveGap && newInGap >= 3) {
    pen = Math.max(pen, 36);
  }
  return pen;
}

function pathEnemyPenalty(ax, ay, bx, by, enemies) {
  let total = 0;
  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    if (segmentIntersectsCircle(ax, ay, bx, by, e.wx, e.wy, e.radius + 20)) total += 50;
  }
  return total;
}

function directionalBias(dx, dy, px, py, hazards, enemies) {
  let bias = 0;
  for (let i = 0; i < hazards.length; i++) {
    const h = hazards[i];
    if (h.kind === 'projectile' && h.startX !== undefined && h.startY !== undefined) {
      const fdx = h.impactX - h.startX;
      const fdy = h.impactY - h.startY;
      const fl = Math.hypot(fdx, fdy);
      if (fl > 1) {
        bias += Math.abs((dx * fdx + dy * fdy) / fl) * (h.score || 10) * 2.2;
        continue;
      }
    }
    if (h.beamDirX !== undefined && h.beamDirY !== undefined) {
      bias += Math.abs(dx * h.beamDirX + dy * h.beamDirY) * (h.score || 10) * 1.8;
      continue;
    }
    if (h.innerSafeRadius > 0 && h.innerSafeRadius < h.radius) continue;
    const tx = (h.coneOriginX !== undefined ? h.coneOriginX : h.impactX) - px;
    const ty = (h.coneOriginY !== undefined ? h.coneOriginY : h.impactY) - py;
    const mag = Math.sqrt(tx * tx + ty * ty);
    if (mag < 1) continue;
    const dot = (dx * tx + dy * ty) / mag;
    if (dot > 0) bias += dot * h.score * 0.6;
  }
  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    const tx = e.wx - px;
    const ty = e.wy - py;
    const mag = Math.sqrt(tx * tx + ty * ty);
    if (mag < 1) continue;
    const dot = (dx * tx + dy * ty) / mag;
    if (dot > 0) bias += dot * 8;
  }
  return bias;
}

function probeCachedWalk(api, gx, gy) {
  if (typeof POE2Cache.isWalkableCached === 'function') {
    return POE2Cache.isWalkableCached(gx, gy, api);
  }
  if (!api || typeof api.isWalkable !== 'function') return true;
  return Boolean(api.isWalkable(Math.floor(gx), Math.floor(gy)));
}

export function isPathWalkable(pgx, pgy, dx, dy, gridDist) {
  const api = POE2Cache.getRawPOE2();
  if (!api || typeof api.isWalkable !== 'function') return true;
  const dist = Math.max(0, Number(gridDist) || 0);
  if (dist <= 0) return true;
  try {
    for (let s = 2; s < dist; s += 2) {
      if (!probeCachedWalk(api, pgx + dx * s, pgy + dy * s)) return false;
    }
    if (!probeCachedWalk(api, pgx + dx * dist, pgy + dy * dist)) return false;
  } catch (_) {
    return true;
  }
  return true;
}

function clearancePenalty(pgx, pgy, dx, dy, rollGrid) {
  const api = POE2Cache.getRawPOE2();
  if (!api || typeof api.isWalkable !== 'function') return 0;
  const gx = Math.floor(pgx + dx * rollGrid);
  const gy = Math.floor(pgy + dy * rollGrid);
  let blocked = 0;
  const step = 12;
  for (let a = 0; a < 8; a++) {
    const ang = (a / 8) * TWO_PI;
    try {
      if (!probeCachedWalk(api, gx + Math.cos(ang) * step, gy + Math.sin(ang) * step)) blocked++;
    } catch (_) {}
  }
  return blocked * 16;
}

function arenaShellPenalty(pgx, pgy, dx, dy, rollGrid) {
  if (!Number.isFinite(CFG.arenaCX) || !Number.isFinite(CFG.arenaCY) || !(CFG.arenaR > 0)) return 0;
  const d = Math.hypot(pgx + dx * rollGrid - CFG.arenaCX, pgy + dy * rollGrid - CFG.arenaCY);
  const edge = CFG.arenaR - 4;
  const outside = ARENA_INTERIOR_PREF_ON ? 220 : 140;
  const band = ARENA_INTERIOR_PREF_ON ? 22 : 10;
  const rim = ARENA_INTERIOR_PREF_ON ? 140 : 80;
  if (d > edge) return outside;
  if (d > edge - band) return ((d - (edge - band)) / band) * rim;
  return 0;
}

function _rollSectorBanned(ang, now, px = NaN, py = NaN) {
  if (!_rollWallBans.length) return false;
  const globalHalf = (ROLL_WALL_BAN_HALF_DEG * Math.PI) / 180;
  const localHalf = (ROLL_WALL_POS_BAN_HALF_DEG * Math.PI) / 180;
  const hasPos = Number.isFinite(px) && Number.isFinite(py);
  for (let i = 0; i < _rollWallBans.length; i++) {
    const b = _rollWallBans[i];
    if (b.until <= now) continue;
    const isScoped = Number.isFinite(b.px) && Number.isFinite(b.py);
    if (isScoped && hasPos) {
      if (Math.hypot(px - b.px, py - b.py) > ROLL_WALL_POS_BAN_RADIUS_W) continue;
    }
    let d = Math.abs(ang - b.ang) % TWO_PI;
    if (d > Math.PI) d = TWO_PI - d;
    const half = isScoped ? localHalf : globalHalf;
    if (d <= half) return true;
  }
  return false;
}

function rollWallPenalty(pgx, pgy, dx, dy, rollGrid, now, px = NaN, py = NaN) {
  if (!ROLL_WALL_FEEDBACK_ON) return 0;
  let pen = 0;
  const api = POE2Cache.getRawPOE2();
  if (api && typeof api.isWalkable === 'function') {
    try {
      if (!probeCachedWalk(api, pgx + dx * rollGrid, pgy + dy * rollGrid)) pen += ROLL_WALL_UNWALK_PEN;
    } catch (_) {}
  }
  if (_rollSectorBanned(Math.atan2(dy, dx), now, px, py)) pen += ROLL_WALL_SECTOR_PEN;
  return pen;
}

export function rangedClearLanePenalty(px, py, endX, endY, enemies) {
  if (!Array.isArray(enemies) || enemies.length === 0) return 0;
  let pen = 0;
  let freshCount = 0;
  let primary = null;
  let primaryScore = Infinity;
  const landSq = 240 * 240;
  const origSq = 220 * 220;
  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    if (!e || !Number.isFinite(e.wx) || !Number.isFinite(e.wy)) continue;
    const ex = e.wx - endX;
    const ey = e.wy - endY;
    const dLandSq = ex * ex + ey * ey;
    if (dLandSq <= landSq) {
      const ox = e.wx - px;
      const oy = e.wy - py;
      if (ox * ox + oy * oy >= origSq) freshCount++;
    }
    if (dLandSq <= 650 * 650) {
      const rarityBonus = (Number(e.rarity) || 0) >= 2 ? 0.55 : 1.0;
      const sc = dLandSq * rarityBonus;
      if (sc < primaryScore) {
        primaryScore = sc;
        primary = e;
      }
    }
  }
  if (freshCount >= 3) {
    pen += 18 + (freshCount - 3) * 6;
  }
  if (primary) {
    const api = POE2Cache.getRawPOE2();
    if (api && typeof api.isWalkable === 'function') {
      const gx0 = endX / G2W;
      const gy0 = endY / G2W;
      const gx1 = primary.wx / G2W;
      const gy1 = primary.wy / G2W;
      const distG = Math.hypot(gx1 - gx0, gy1 - gy0);
      if (distG >= 8) {
        try {
          if (
            !probeCachedWalk(api, gx0 + (gx1 - gx0) * 0.25, gy0 + (gy1 - gy0) * 0.25) ||
            !probeCachedWalk(api, gx0 + (gx1 - gx0) * 0.5, gy0 + (gy1 - gy0) * 0.5) ||
            !probeCachedWalk(api, gx0 + (gx1 - gx0) * 0.75, gy0 + (gy1 - gy0) * 0.75)
          ) {
            pen += 18;
          }
        } catch (_) {}
      }
    }
  }
  return pen;
}

function _bossKiteRadial(pgx, pgy, now) {
  if (CFG.mode !== 'boss' && CFG.mode !== 'rare') return null;
  let bk;
  try {
    bk = cacheBus.bossKite;
  } catch (_) {
    return null;
  }
  if (!bk || !Number.isFinite(bk.x) || !Number.isFinite(bk.y) || !Number.isFinite(bk.floor)) return null;
  if (now - (bk.at || 0) > BOSS_KITE_STALE_MS) return null;
  const dx = pgx - bk.x;
  const dy = pgy - bk.y;
  const d = Math.hypot(dx, dy);
  if (d >= bk.floor || d < 0.5) return null;
  return { bx: bk.x, by: bk.y, d, ax: dx / d, ay: dy / d };
}

export function evaluateBlindDrainCap(triggerTimestamps, dropPct, nowMs, hasBurstAlert = false) {
  const arr = Array.isArray(triggerTimestamps) ? triggerTimestamps : [];
  while (arr.length > 0 && nowMs - arr[0] > BLIND_DRAIN_CAP_WINDOW_MS) {
    arr.shift();
  }
  const pct = Number(dropPct) || 0;
  if (hasBurstAlert || pct >= BLIND_DRAIN_BURST_EXEMPT_PCT) {
    return { allowed: true, exempt: true, recentCount: arr.length, reason: 'burst_exempt' };
  }
  if (arr.length >= BLIND_DRAIN_MAX_IN_WINDOW) {
    return { allowed: false, exempt: false, recentCount: arr.length, reason: 'blind_drain_cap' };
  }
  return { allowed: true, exempt: false, recentCount: arr.length, reason: 'within_cap' };
}

export function recordRollNoMoveReceipt(player, movedWorld, expectedWorld, bearing, nowMs = Date.now()) {
  const movedGrid = Math.round(((Number(movedWorld) || 0) / G2W) * 10) / 10;
  const expectedGrid = Math.round(((Number(expectedWorld) || 0) / G2W) * 10) / 10;
  const playerAnim = String(player?.currentActionName || player?.animationName || player?.actionName || '');
  const rawBuffs = Array.isArray(player?.buffs) ? player.buffs : [];
  const activeBuffs = [];
  for (let i = 0; i < rawBuffs.length && activeBuffs.length < 8; i++) {
    const bn = String(rawBuffs[i]?.name || rawBuffs[i] || '').trim();
    if (bn) activeBuffs.push(bn);
  }
  const receipt = {
    at: nowMs,
    movedGrid,
    expectedGrid,
    bearing,
    playerAnim,
    activeBuffs,
  };
  _rollNoMoveReceipts.push(receipt);
  if (_rollNoMoveReceipts.length > MAX_ROLL_NO_MOVE_RECEIPTS) {
    _rollNoMoveReceipts.shift();
  }
  try {
    recordPacket('dodge_roll_no_move', [
      bearing & 0xff,
      Math.max(0, Math.min(255, Math.round(movedGrid))),
      Math.max(0, Math.min(255, Math.round(expectedGrid))),
    ]);
  } catch (_) {}
  return receipt;
}

export function getRollNoMoveReceipts() {
  return _rollNoMoveReceipts.slice();
}

export function shouldDeferOpeningRollWallCheck(player, pendRoll, ageMs, nowMs = Date.now()) {
  if (!player || !pendRoll) return false;
  if (!Number.isFinite(ageMs) || ageMs < ROLL_WALL_MEASURE_MS) return false;
  if (ageMs >= ROLL_WALL_MEASURE_MS + ROLL_WALL_EARLY_ANIM_GRACE_MS) return false;

  const animStr = String(player.animationName || '').toLowerCase();
  const inRollAnim =
    isPlayerAlreadyDodging(player) ||
    (player.isAnimationPlaying === true && (animStr.includes('dodge') || animStr.includes('roll')));
  if (!inRollAnim) return false;

  const rawProg = Number.isFinite(player.animationProgress)
    ? Number(player.animationProgress)
    : Number.isFinite(player.animatedProgress)
      ? Number(player.animatedProgress)
      : NaN;
  const animDur =
    Number.isFinite(player.animationDuration) && Number(player.animationDuration) > 0.01
      ? Number(player.animationDuration)
      : 0;
  const normProg = animDur > 0 ? rawProg / animDur : rawProg;
  if (!Number.isFinite(normProg) || normProg <= 0 || normProg > ROLL_WALL_EARLY_ANIM_MAX_PROG) {
    return false;
  }

  if (pendRoll.lastEarlyProg === undefined || normProg > pendRoll.lastEarlyProg + 1e-4) {
    pendRoll.lastEarlyProg = normProg;
    pendRoll.lastEarlyProgAt = nowMs;
    return true;
  }
  if (nowMs - (pendRoll.lastEarlyProgAt || nowMs) >= ROLL_WALL_EARLY_STALL_MS) {
    return false;
  }
  return true;
}

function _checkRollWall(player, now) {
  if (_rollWallBans.length) {
    let write = 0;
    for (let i = 0; i < _rollWallBans.length; i++) {
      if (_rollWallBans[i].until > now) _rollWallBans[write++] = _rollWallBans[i];
    }
    _rollWallBans.length = write;
  }
  if (!ROLL_WALL_FEEDBACK_ON || !_pendRoll) return;
  if (isPlayerAlreadyDodging(player)) {
    _pendRoll.sawRollClip = true;
  }
  const age = now - _pendRoll.at;
  if (age < ROLL_SWALLOW_MEASURE_MS) return;
  if (age > ROLL_WALL_MAX_MEASURE_MS) {
    _pendRoll = null;
    return;
  }
  const moved = Math.hypot(player.worldX - _pendRoll.px, player.worldY - _pendRoll.py);
  if (moved >= ROLL_WALL_MOVE_FRAC * _pendRoll.expDist) {
    if (moved < PACK_PIN_RANGE_W) {
      recordCrowdSlideRoll(_escapeStallState, _pendRoll.px, _pendRoll.py, player.worldX, player.worldY, now);
    }
    _pendRoll = null;
    return;
  }
  const animStr = String(player.animationName || player.currentActionName || '');
  const isTakeHit = _RX_H46.test(animStr);
  if (!_pendRoll.sawRollClip && moved < ROLL_NO_MOVE_WORLD && player.hasActiveAction && !isTakeHit) {
    _pendRoll = null;
    lastDodgeAt = 0;
    lastDecision = 'roll swallowed (cd cleared)';
    logMsg('[AutoDodge] roll swallowed by active action -> cooldown cleared (no wall ban)');
    return;
  }
  if (age < ROLL_WALL_MEASURE_MS) return;
  if (shouldDeferOpeningRollWallCheck(player, _pendRoll, age, now)) {
    return;
  }
  const pr = _pendRoll;
  _pendRoll = null;
  _rollWallBans.push({ ang: pr.ang, px: pr.px, py: pr.py, until: now + ROLL_WALL_BAN_MS });
  if (_rollWallBans.length > 12) _rollWallBans.shift();
  const dirN = ((Math.round(pr.ang / (Math.PI / 4)) % 8) + 8) % 8;
  recordRollNoMoveReceipt(player, moved, pr.expDist, dirN, now);
  _recordEscapeAttempt(_escapeStallState, player, now, true);
  logMsg(
    '[AutoDodge] dodge_roll_no_move bearing ' +
      dirN +
      ' (moved ' +
      Math.round(moved / G2W) +
      'u) -> local +/-15deg sector banned 15s'
  );
}

function _donutInnerHoleBonus(px, py, endX, endY, hazards) {
  let bonus = 0;
  for (let hi = 0; hi < hazards.length; hi++) {
    const hz = hazards[hi];
    if (!hz || !(hz.innerSafeRadius > 0) || !(hz.innerSafeRadius < hz.radius)) continue;
    const dNow = Math.hypot(px - hz.impactX, py - hz.impactY);
    if (
      dNow >= hz.innerSafeRadius &&
      dNow < hz.radius &&
      (dNow - hz.innerSafeRadius < hz.radius - dNow || hz.innerSafeRadius > 4 * G2W)
    ) {
      if (Math.hypot(endX - hz.impactX, endY - hz.impactY) < hz.innerSafeRadius * 0.92) bonus += 42;
    }
  }
  return bonus;
}

function _resolveDodgeHeadingSteps(hazards, now) {
  if (_volleyZone && now - _volleyZone.at <= 300) return 16;
  let projCount = 0;
  for (let i = 0; i < hazards.length; i++) {
    const hz = hazards[i];
    if (!hz) continue;
    if (hz.kind === 'projectile') projCount++;
    if (hz.beamStartX !== undefined || hz.coneOriginX !== undefined || projCount >= 3) return 16;
  }
  return 8;
}

function _injectDonutInnerCandidates(px, py, hazards, evaluateCandidate, candidates) {
  for (let i = 0; i < hazards.length; i++) {
    const hz = hazards[i];
    if (!hz || !(hz.innerSafeRadius > 0) || !(hz.innerSafeRadius < hz.radius)) continue;
    const toCx = hz.impactX - px;
    const toCy = hz.impactY - py;
    const dNow = Math.hypot(toCx, toCy);
    if (
      dNow > 1 &&
      dNow >= hz.innerSafeRadius &&
      dNow < hz.radius &&
      (dNow - hz.innerSafeRadius < hz.radius - dNow || hz.innerSafeRadius > 4 * G2W)
    ) {
      const ux = toCx / dNow;
      const uy = toCy / dNow;
      candidates.push(evaluateCandidate(ux, uy, Math.atan2(uy, ux)));
    }
  }
}

export const ROLL_MIN_GAIN_CELLS = 4.0;

export function shouldRejectLowGainUnavoidableRoll(px, py, endX, endY, hazards) {
  if (!Array.isArray(hazards) || hazards.length === 0) return false;
  const minGainW = ROLL_MIN_GAIN_CELLS * G2W;
  for (let i = 0; i < hazards.length; i++) {
    const h = hazards[i];
    if (!h || !h.unavoidableRoll || !(h.radius > 0) || h.beamStartX !== undefined || h.coneOriginX !== undefined) {
      continue;
    }
    if (h.innerSafeRadius > 0) continue;
    const dStart = dist2d(px, py, h.impactX, h.impactY);
    const dEnd = dist2d(endX, endY, h.impactX, h.impactY);
    if (dStart < h.radius && dEnd < h.radius && dEnd - dStart < minGainW) {
      return true;
    }
  }
  return false;
}

function _escapeGeometryAlignmentPenalty(px, py, dx, dy, endX, endY, rollWorld, hazards) {
  let pen = 0;
  for (let i = 0; i < hazards.length; i++) {
    const h = hazards[i];
    if (!h) continue;
    if (h.tag === 'CLEAVEFAN' && h.coneOriginX !== undefined && Number.isFinite(h.coneDirX)) {
      const sx = px - h.coneOriginX;
      const sy = py - h.coneOriginY;
      const dStart = Math.hypot(sx, sy);
      if (dStart > 1 && dStart <= h.radius) {
        const angStart = Math.acos(Math.max(-1, Math.min(1, (sx * h.coneDirX + sy * h.coneDirY) / dStart)));
        if (angStart <= (h.coneHalfAngle || 1.5)) {
          const ex = endX - h.coneOriginX;
          const ey = endY - h.coneOriginY;
          const dEnd = Math.hypot(ex, ey);
          if (dEnd > 1 && dEnd <= h.radius + rollWorld) {
            const angEnd = Math.acos(Math.max(-1, Math.min(1, (ex * h.coneDirX + ey * h.coneDirY) / dEnd)));
            if (angEnd <= (h.coneHalfAngle || 1.5)) pen += 55;
          }
          const midD = distPointToSegment(h.coneOriginX, h.coneOriginY, px, py, endX, endY);
          if (midD < dStart / 3) pen += 40;
        }
      }
      continue;
    }
    if (
      (h.tag === 'RETURNSLAM' || h.tag === 'BIGBEAM' || h.tag === 'THRUST' || h.tag === 'FOGDASH') &&
      hazardPenalty(px, py, h) > 0
    ) {
      let ax = h.beamDirX;
      let ay = h.beamDirY;
      if (!Number.isFinite(ax) || !Number.isFinite(ay)) {
        const vx = h.impactX - px;
        const vy = h.impactY - py;
        const vl = Math.hypot(vx, vy);
        if (vl > 1) {
          ax = vx / vl;
          ay = vy / vl;
        }
      }
      if (Number.isFinite(ax) && Number.isFinite(ay)) {
        const flankAlign = Math.abs(dx * -ay + dy * ax);
        if (flankAlign < 0.9) pen += (0.9 - flankAlign) * 65;
      }
    }
  }
  return pen;
}

export function computeRollProjectileMinDist(px, py, endX, endY, h, rollDurSec = 0.65, delaySec = 0.17) {
  if (
    !h ||
    !Number.isFinite(h.startX) ||
    !Number.isFinite(h.startY) ||
    !Number.isFinite(h.vx) ||
    !Number.isFinite(h.vy)
  ) {
    return Infinity;
  }
  const evalForDelay = (delay) => {
    const dur = Math.max(0.1, Number(rollDurSec) || 0.65);
    const pvx = (endX - px) / dur;
    const pvy = (endY - py) / dur;
    const dpx = h.startX + h.vx * delay - px;
    const dpy = h.startY + h.vy * delay - py;
    const dvx = h.vx - pvx;
    const dvy = h.vy - pvy;
    const dv2 = dvx * dvx + dvy * dvy;
    let tStar = dv2 > 1e-6 ? -(dpx * dvx + dpy * dvy) / dv2 : 0;
    if (tStar < 0) tStar = 0;
    else if (tStar > dur) tStar = dur;
    return Math.hypot(dpx + dvx * tStar, dpy + dvy * tStar);
  };
  return Math.min(evalForDelay(delaySec), evalForDelay(0.17), evalForDelay(0.23));
}

function spaceTimeProjCrossingPenalty(px, py, endX, endY, hazards) {
  let pen = 0;
  for (let i = 0; i < hazards.length; i++) {
    const h = hazards[i];
    if (!h || h.kind !== 'projectile' || h.measuredMotion === false) continue;
    if (!Number.isFinite(h.vx) || !Number.isFinite(h.vy)) continue;
    const hitRad = (Number(h.radius) || 30) + PLAYER_BODY_WORLD;
    const minDist = computeRollProjectileMinDist(px, py, endX, endY, h, DODGE_ROLL_DURATION_SEC);
    if (minDist < hitRad) {
      pen += 180 * Math.max(0.2, 1 - minDist / hitRad);
    }
  }
  return pen;
}

const _clippedRollBuf = { x: 0, y: 0, distCells: 0, clipped: false };

function _findClippedCorridorFallback(
  candidates,
  pgx,
  pgy,
  rollGrid,
  hazards,
  enemies,
  currentPosScore,
  now = Date.now(),
  px = pgx * G2W,
  py = pgy * G2W
) {
  const api = POE2Cache.getRawPOE2();
  const walkFn = api && typeof api.isWalkable === 'function' ? (gx, gy) => probeCachedWalk(api, gx, gy) : () => true;
  let bestClipped = null;
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    if (_rollSectorBanned(c.angle, now, px, py)) continue;
    const clipped = raycastRollEndpoint(pgx, pgy, c.dx, c.dy, rollGrid, walkFn, _clippedRollBuf);
    const traveled = Number(clipped?.distCells) || 0;
    if (!clipped || traveled < 10) continue;
    const endX = clipped.x * G2W;
    const endY = clipped.y * G2W;
    const endHaz = scoreCandidatePos(endX, endY, hazards);
    if (endHaz > currentPosScore + 6) continue;
    const clipPen = (1 - traveled / Math.max(1, rollGrid)) * 18;
    const clipScore = endHaz + clipPen + enemyPenalty(endX, endY, enemies);
    if (!bestClipped || clipScore < bestClipped.score) {
      bestClipped = {
        ...c,
        endHaz,
        score: clipScore,
        clippedTraveled: traveled,
      };
    }
  }
  return bestClipped;
}

export function chooseDodgeDirection(player, hazards, enemies) {
  if (!player || !Number.isFinite(player.worldX) || !Number.isFinite(player.worldY)) return null;
  const now = Date.now();
  const rollGrid = resolveEffectiveRollDistGrid(player);
  const rollWorld = rollGrid * G2W;
  const px = player.worldX;
  const py = player.worldY;
  const pgx = Number.isFinite(player.gridX) ? player.gridX : px / G2W;
  const pgy = Number.isFinite(player.gridY) ? player.gridY : py / G2W;
  const currentPosScore = scoreCandidatePos(px, py, hazards);

  let goalNX = 0;
  let goalNY = 0;
  let goalActive = false;
  if (Number.isFinite(CFG.goalX) && Number.isFinite(CFG.goalY)) {
    const gdx = CFG.goalX - pgx;
    const gdy = CFG.goalY - pgy;
    const gl = Math.hypot(gdx, gdy);
    if (gl > 70) {
      goalNX = gdx / gl;
      goalNY = gdy / gl;
      goalActive = true;
    }
  }

  const bkr = BOSS_ROLL_RADIAL_ON ? _bossKiteRadial(pgx, pgy, now) : null;
  _bkrLast = bkr;

  let tele = null;
  if (TELE_AWAY_ON) {
    let td = Infinity;
    for (let i = 0; i < hazards.length; i++) {
      const h = hazards[i];
      if (!h || (h.kind !== 'boss_telegraph' && h.kind !== 'rare_telegraph')) continue;
      if (h.beamStartX !== undefined || h.innerSafeRadius > 0) continue;
      if (Number.isFinite(h.coneHalfAngle) && h.coneHalfAngle < 0.7) continue;
      const owx = Number.isFinite(h.coneOriginX) ? h.coneOriginX : h.impactX;
      const owy = Number.isFinite(h.coneOriginY) ? h.coneOriginY : h.impactY;
      if (!Number.isFinite(owx) || !Number.isFinite(owy)) continue;
      const ogx = owx / G2W;
      const ogy = owy / G2W;
      const d = Math.hypot(pgx - ogx, pgy - ogy);
      const rG = (h.radius || 0) / G2W;
      if (d <= rG + rollGrid + 8 && d < td) {
        td = d;
        tele = { gx: ogx, gy: ogy, d, ax: 0, ay: 0 };
      }
    }
    if (tele && tele.d > 0.5) {
      tele.ax = (pgx - tele.gx) / tele.d;
      tele.ay = (pgy - tele.gy) / tele.d;
    }
  }

  const evaluateCandidate = (dx, dy, angle) => {
    const p25X = px + dx * (rollWorld * 0.25);
    const p25Y = py + dy * (rollWorld * 0.25);
    const midX = px + dx * (rollWorld * 0.5);
    const midY = py + dy * (rollWorld * 0.5);
    const p75X = px + dx * (rollWorld * 0.75);
    const p75Y = py + dy * (rollWorld * 0.75);
    const endX = px + dx * rollWorld;
    const endY = py + dy * rollWorld;
    const endHaz = scoreCandidatePos(endX, endY, hazards);
    const h25 = scoreCandidatePos(p25X, p25Y, hazards);
    const midHaz = scoreCandidatePos(midX, midY, hazards);
    const h75 = scoreCandidatePos(p75X, p75Y, hazards);
    let score = endHaz + h75 * 0.35 + midHaz * 0.35 + h25 * 0.2;
    score += spaceTimeProjCrossingPenalty(px, py, endX, endY, hazards);
    score += _escapeGeometryAlignmentPenalty(px, py, dx, dy, endX, endY, rollWorld, hazards);
    if (shouldRejectLowGainUnavoidableRoll(px, py, endX, endY, hazards)) score += 260;
    if (endHaz > currentPosScore + 6) score += 500;
    score += enemyPenalty(endX, endY, enemies) + enemyPenalty(midX, midY, enemies) * 0.5;
    score += freshPackLandingPenalty(px, py, endX, endY, enemies);
    score += rangedClearLanePenalty(px, py, endX, endY, enemies);
    if (entersPackOnRoll(px, py, endX, endY, enemies)) score += 32;
    if (crossesClosePack(px, py, endX, endY, enemies)) score += 38;
    score += pathEnemyPenalty(px, py, endX, endY, enemies);
    score += directionalBias(dx, dy, px, py, hazards, enemies);
    score += clearancePenalty(pgx, pgy, dx, dy, rollGrid);
    score += rollWallPenalty(pgx, pgy, dx, dy, rollGrid, now, px, py);
    if (goalActive) score -= (dx * goalNX + dy * goalNY) * (CFG.goalBiasWeight || 16);
    const arenaPen = arenaShellPenalty(pgx, pgy, dx, dy, rollGrid);
    if (CFG.arenaEnforce) score += arenaPen;
    score -= _donutInnerHoleBonus(px, py, endX, endY, hazards);
    let inward = false;
    if (bkr) {
      score -= (dx * bkr.ax + dy * bkr.ay) * BOSS_RADIAL_BIAS_W;
      inward = Math.hypot(pgx + dx * rollGrid - bkr.bx, pgy + dy * rollGrid - bkr.by) < bkr.d - 1;
    }
    let inwardTele = false;
    if (tele) {
      score -= (dx * tele.ax + dy * tele.ay) * TELE_AWAY_W;
      inwardTele = Math.hypot(pgx + dx * rollGrid - tele.gx, pgy + dy * rollGrid - tele.gy) < tele.d - 1;
    }
    return { dx, dy, score, endHaz, angle, arenaPen, inward, inwardTele };
  };

  const headingSteps = _resolveDodgeHeadingSteps(hazards, now);
  const candidates = [];
  for (let i = 0; i < headingSteps; i++) {
    const angle = (i / headingSteps) * TWO_PI;
    candidates.push(evaluateCandidate(Math.cos(angle), Math.sin(angle), angle));
  }
  _injectDonutInnerCandidates(px, py, hazards, evaluateCandidate, candidates);
  if (CFG.perpendicularDodge) {
    for (let i = 0; i < hazards.length; i++) {
      const h = hazards[i];
      let axX;
      let axY;
      if (h.beamDirX !== undefined) {
        axX = h.beamDirX;
        axY = h.beamDirY;
      } else if (h.coneDirX !== undefined) {
        axX = h.coneDirX;
        axY = h.coneDirY;
      } else if (h.startX !== undefined && h.impactX !== undefined) {
        axX = h.impactX - h.startX;
        axY = h.impactY - h.startY;
        const l = Math.hypot(axX, axY);
        if (l < 1) continue;
        axX /= l;
        axY /= l;
      } else {
        continue;
      }
      candidates.push(evaluateCandidate(-axY, axX, Math.atan2(axX, -axY)));
      candidates.push(evaluateCandidate(axY, -axX, Math.atan2(-axX, axY)));
    }
  }
  candidates.sort((a, b) => a.score - b.score);

  let winner = null;
  if (bkr || tele) {
    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      if (c.inward || c.inwardTele || _rollSectorBanned(c.angle, now, px, py)) continue;
      if (isPathWalkable(pgx, pgy, c.dx, c.dy, rollGrid)) {
        winner = c;
        break;
      }
    }
  }
  if (!winner) {
    for (let i = 0; i < candidates.length; i++) {
      if (isPathWalkable(pgx, pgy, candidates[i].dx, candidates[i].dy, rollGrid)) {
        winner = candidates[i];
        break;
      }
    }
  }
  if (!winner) {
    winner = _findClippedCorridorFallback(
      candidates,
      pgx,
      pgy,
      rollGrid,
      hazards,
      enemies,
      currentPosScore,
      now,
      px,
      py
    );
  }
  if (!winner || winner.endHaz > currentPosScore + 6) return null;

  if (Number.isFinite(CFG.arenaR) && !CFG.arenaEnforce && winner.arenaPen > 0) {
    const n = Date.now();
    if (n - _arenaShadowLogAt > 2000) {
      _arenaShadowLogAt = n;
      const dirN = ((Math.round(Math.atan2(winner.dy, winner.dx) / (Math.PI / 4)) % 8) + 8) % 8;
      logMsg(`[ArenaShell] dodge would-penalize dir=${dirN} p=${Math.round(winner.arenaPen)} (shadow)`);
    }
  }
  return winner;
}

function shouldRespectHpGate(player) {
  if (!CFG.hpGateEnabled) return true;
  return computeGuardedHpPct(player) <= (CFG.hpGatePercent ?? 80);
}

function releaseAutoDodgeLock() {
  try {
    POE2Cache.dodgeRollUntil = 0;
  } catch (_) {}
  try {
    if (typeof POE2Cache.releaseMovementLock === 'function') {
      POE2Cache.releaseMovementLock('auto_dodge');
      POE2Cache.releaseMovementLock('walk_egress');
    } else if (POE2Cache._movementLockSource === 'auto_dodge' || POE2Cache._movementLockSource === 'walk_egress') {
      POE2Cache.clearAllMovementLocks();
    }
  } catch (_) {}
  try {
    MB.release('dodge');
  } catch (_) {}
}

let _standaloneWalkEgressActive = false;

function _clearWalkEgress(emitStop = true) {
  walkEgress = null;
  if (_standaloneWalkEgressActive) {
    _standaloneWalkEgressActive = false;
    if (emitStop) {
      try {
        stopMovement('walk_egress');
      } catch (_) {}
    }
    try {
      POE2Cache.releaseMovementLock?.('walk_egress');
    } catch (_) {}
    try {
      MB.release('dodge');
    } catch (_) {}
  }
}

export function executeStandaloneWalkEgress() {
  if (!walkEgress || POE2Cache.inLoadingTransition) return false;
  const rawApi = POE2Cache.getRawPOE2();
  if (rawApi && !isInGameMemorySafe(rawApi)) return false;
  const player = POE2Cache.getLocalPlayer?.();
  if (_isDodgePlayerDead(player) || isPlayerHardCc(player)) {
    _clearWalkEgress(true);
    releaseAutoDodgeLock();
    return false;
  }
  if (!Number.isFinite(walkEgress.dx) || !Number.isFinite(walkEgress.dy)) return false;
  const now = Date.now();
  if (now - _lastStandaloneEgressAt < STANDALONE_EGRESS_INTERVAL_MS) return false;
  const lockPrio = Math.min(95, (MOVEMENT_LOCK_PRIORITY.walk_egress ?? 100) - 5);
  if (typeof POE2Cache.isMovementLocked === 'function' && POE2Cache.isMovementLocked('walk_egress', lockPrio)) {
    return false;
  }
  try {
    if (POE2Cache.channelHoldActive) {
      if (typeof cacheBus.stopAction === 'function') {
        cacheBus.stopAction();
      } else {
        sendPacketSafe(POE2Cache.getRawPOE2(), buildStopActionPacket(), { bypassRateLimit: true });
        POE2Cache.channelHoldActive = false;
      }
    }
  } catch (_) {}
  POE2Cache.requestMovementLock?.('walk_egress', 260, lockPrio);
  MB.gate('dodge', 1);
  const ok = sendSmoothMoveDir(walkEgress.dx, walkEgress.dy);
  if (ok) {
    _standaloneWalkEgressActive = true;
    _lastStandaloneEgressAt = now;
  } else {
    POE2Cache.releaseMovementLock?.('walk_egress');
    if (MB.getOwner() === 'dodge') MB.release('dodge');
  }
  return ok;
}

const POE2_ROLL_CLIP_RX = /^(?:Cannon)?(?:Float)?DodgeRoll(?:Back)?$/i;
const DODGE_BLOCKED_ANIM_RX = /^(?:TakeHit|Stunned|(?:Cannon)?(?:Float)?DodgeRoll)/i;

export function isPoE2RollAnimation(animName) {
  if (!animName) return false;
  return POE2_ROLL_CLIP_RX.test(String(animName).trim());
}

export function isPlayerInDodgeBlockedAnim(player, nowMs = Date.now()) {
  if (!player || typeof player !== 'object') {
    _blockedAnimName = '';
    _blockedAnimSince = 0;
    return false;
  }
  const anim = String(player.animationName || player.currentActionName || '').trim();
  if (!anim || !DODGE_BLOCKED_ANIM_RX.test(anim)) {
    _blockedAnimName = '';
    _blockedAnimSince = 0;
    return false;
  }
  if (_blockedAnimName !== anim || _blockedAnimSince <= 0 || nowMs < _blockedAnimSince) {
    _blockedAnimName = anim;
    _blockedAnimSince = nowMs;
    return true;
  }
  return nowMs - _blockedAnimSince < DODGE_BLOCKED_ANIM_STALE_MS;
}

function _wrappedAngleDiffRad(a, b) {
  let d = (a - b + Math.PI) % TWO_PI;
  if (d < 0) d += TWO_PI;
  return Math.abs(d - Math.PI);
}

export function applyEvadeWalkHysteresis(state, nowMs, pgx, pgy, candDx, candDy, isPathClearFn, isSafeFn) {
  const st = state || _evadeWalkHyst;
  const candMag = Math.hypot(candDx, candDy);
  const ux = candMag > 1e-6 ? candDx / candMag : 1;
  const uy = candMag > 1e-6 ? candDy / candMag : 0;
  const candAng = Math.atan2(uy, ux);

  if (st.hasCommit && st.commitAt > 0 && nowMs - st.commitAt < EVADE_WALK_COMMIT_TTL_MS && nowMs >= st.commitAt) {
    const cdx = Math.cos(st.angle);
    const cdy = Math.sin(st.angle);
    const clearOk =
      typeof isPathClearFn === 'function' ? Boolean(isPathClearFn(pgx, pgy, cdx, cdy, EVADE_WALK_MIN_CLEAR_U)) : true;
    const safeOk = typeof isSafeFn === 'function' ? Boolean(isSafeFn(cdx, cdy)) : true;
    if (clearOk && safeOk) {
      if (_wrappedAngleDiffRad(candAng, st.angle) > EVADE_WALK_MAX_SECTOR_RAD) {
        return { dx: cdx, dy: cdy, keptCommitted: true };
      }
      return { dx: ux, dy: uy, keptCommitted: false };
    }
  }

  st.hasCommit = true;
  st.angle = candAng;
  st.commitAt = nowMs;
  return { dx: ux, dy: uy, keptCommitted: false };
}

function _recordEscapeAttempt(state, player, nowMs, isShortRoll = false) {
  if (!state || !player || !Number.isFinite(player.worldX) || !Number.isFinite(player.worldY)) return;
  const arr = state.attempts;
  while (arr.length > 0 && nowMs - arr[0].at > ESCAPE_STALL_WINDOW_MS) arr.shift();
  arr.push({ at: nowMs, wx: player.worldX, wy: player.worldY });
  if (arr.length > 8) arr.shift();
  if (isShortRoll) {
    if (nowMs - state.packPinAt <= 3000) state.packPinCount += 1;
    else state.packPinCount = 1;
    state.packPinAt = nowMs;
  }
}

export function recordCrowdSlideRoll(state, originX, originY, landX, landY, nowMs = Date.now()) {
  const st = state || _escapeStallState;
  if (!st.slides) st.slides = { fromX: NaN, fromY: NaN, firstAt: 0, holdUntil: 0 };
  const sl = st.slides;
  if (
    sl.firstAt > 0 &&
    sl.holdUntil === 0 &&
    nowMs > sl.firstAt &&
    nowMs - sl.firstAt <= CROWD_SLIDE_PAIR_WINDOW_MS &&
    Math.hypot(originX - sl.fromX, originY - sl.fromY) < PACK_PIN_RANGE_W &&
    Math.hypot(landX - sl.fromX, landY - sl.fromY) < PACK_PIN_RANGE_W
  ) {
    sl.holdUntil = nowMs + PACK_PIN_HOLD_MS;
    return true;
  }
  sl.fromX = originX;
  sl.fromY = originY;
  sl.firstAt = nowMs;
  sl.holdUntil = 0;
  return false;
}

export function evaluateEscapeStall(state, player, enemies, hasImminentUniqueTelegraph, nowMs, opts = null) {
  const st = state || _escapeStallState;
  if (!player || !Number.isFinite(player.worldX) || !Number.isFinite(player.worldY)) {
    return { held: false, reason: '' };
  }
  const arr = st.attempts;
  while (arr.length > 0 && nowMs - arr[0].at > ESCAPE_STALL_WINDOW_MS) arr.shift();

  if (arr.length > 0) {
    const dMoved = Math.hypot(player.worldX - arr[0].wx, player.worldY - arr[0].wy);
    if (dMoved > ESCAPE_STALL_DISPLACE_W) {
      arr.length = 0;
      st.packPinCount = 0;
      st.holdUntil = 0;
    }
  }

  let closeNonUnique = 0;
  let hasUniqueBossNear = false;
  const bossNearRangeW = 55 * G2W;
  if (Array.isArray(enemies)) {
    for (let i = 0; i < enemies.length; i++) {
      const en = enemies[i];
      if (!en) continue;
      const d = Math.hypot((en.wx || 0) - player.worldX, (en.wy || 0) - player.worldY);
      if ((en.rarity || 0) >= RARITY_UNIQUE) {
        if (d <= bossNearRangeW) hasUniqueBossNear = true;
        continue;
      }
      if (d <= PACK_PIN_RANGE_W) {
        closeNonUnique++;
      }
    }
  }

  let slideHeld = false;
  if (st.slides && st.slides.firstAt > 0) {
    const sl = st.slides;
    const crowdOk = closeNonUnique >= 3 && !hasUniqueBossNear;
    const withinRadius = Math.hypot(player.worldX - sl.fromX, player.worldY - sl.fromY) < PACK_PIN_RANGE_W;
    const expired =
      (sl.holdUntil === 0 && (nowMs < sl.firstAt || nowMs - sl.firstAt > CROWD_SLIDE_PAIR_WINDOW_MS)) ||
      (sl.holdUntil > 0 && nowMs >= sl.holdUntil);
    if (!crowdOk || !withinRadius || expired) {
      sl.fromX = NaN;
      sl.fromY = NaN;
      sl.firstAt = 0;
      sl.holdUntil = 0;
    } else if (sl.holdUntil > nowMs) {
      slideHeld = true;
    }
  }

  if (st.holdUntil <= nowMs) {
    if (arr.length >= 2) {
      const spanDist = Math.hypot(player.worldX - arr[0].wx, player.worldY - arr[0].wy);
      if (spanDist <= ESCAPE_STALL_DISPLACE_W) {
        st.holdUntil = nowMs + ESCAPE_STALL_HOLD_MS;
        arr.length = 0;
      }
    } else if (st.packPinCount >= 2 && nowMs - st.packPinAt <= 3000 && closeNonUnique >= 2) {
      st.holdUntil = nowMs + PACK_PIN_HOLD_MS;
      st.packPinCount = 0;
    }
  }

  if (!hasImminentUniqueTelegraph) {
    const wouldHold = st.holdUntil > nowMs || slideHeld;
    if (wouldHold) {
      if (
        opts &&
        opts.walkBlocked === true &&
        Number.isFinite(opts.lethalEtaMs) &&
        opts.lethalEtaMs <= 500 &&
        (!st.rollHatchUsedAt || nowMs - st.rollHatchUsedAt > ESCAPE_STALL_HOLD_MS)
      ) {
        st.rollHatchUsedAt = nowMs;
        return { held: false, reason: '', rollHatch: true };
      }
      if (st.holdUntil > nowMs) {
        return { held: true, reason: closeNonUnique >= 2 ? 'pack_pin_fight_out' : 'escape_stall_fight_out' };
      }
      return { held: true, reason: 'crowd_slide_fight_out' };
    }
  }
  return { held: false, reason: '' };
}

export function evaluateKingInMistsPunishment(player) {
  const buffs = Array.isArray(player?.buffs) ? player.buffs : [];
  for (let i = 0; i < buffs.length; i++) {
    const b = buffs[i];
    const nm = String(b?.name || b || '').toLowerCase();
    if (!nm) continue;
    const rawLeft = Number(b?.timeLeft);
    const timeLeft = Number.isFinite(rawLeft) && rawLeft > 0 ? rawLeft : 0;
    if (nm === 'voodoo_king_punishment_moving' && timeLeft <= KING_PUNISHMENT_ACT_SEC) {
      return { mode: 'hold_still', timeLeft };
    }
    if (nm === 'voodoo_king_punishment_stationary' && timeLeft <= KING_PUNISHMENT_ACT_SEC) {
      return { mode: 'keep_moving', timeLeft };
    }
  }
  return null;
}

function performDodge(worldDx, worldDy, label) {
  const lockPrio = MOVEMENT_LOCK_PRIORITY.auto_dodge ?? 100;
  if (typeof POE2Cache.isMovementLocked === 'function' && POE2Cache.isMovementLocked('auto_dodge', lockPrio)) {
    lastDecision = 'blocked by Band-1 survival lock';
    return false;
  }

  let mag = Math.sqrt(worldDx * worldDx + worldDy * worldDy);
  if (mag < 0.001) {
    worldDx = 1;
    worldDy = 0;
    mag = 1;
  }
  const ux = worldDx / mag;
  const uy = worldDy / mag;
  const api = POE2Cache.getRawPOE2();
  const player = POE2Cache.getLocalPlayer();
  const gridDist = Math.max(10, Math.min(90, resolveEffectiveRollDistGrid(player)));
  const deltas = {
    dx: Math.round(ux * gridDist),
    dy: Math.round(uy * gridDist),
  };
  const weaponIdx = player ? (Number(player.currentWeaponIndex) || 0) & 1 : 0;
  const detectedBlink = CFG.useBlink ? detectBlinkSkill(weaponIdx) : null;

  let blinkWeaponIdx = weaponIdx;
  let skillBytes = DODGE_ROLL_BYTES;
  let useBlinkNow = false;
  if (detectedBlink && Array.isArray(detectedBlink.packetBytes) && detectedBlink.packetBytes.length >= 4) {
    blinkWeaponIdx =
      detectedBlink.weaponSet === 1 || detectedBlink.weaponSet === 2
        ? (detectedBlink.weaponSet - 1) & 1
        : detectedBlink.packetBytes[3] & 1;
    const candidateBytes = normalizeSkillBytes(detectedBlink.packetBytes, blinkWeaponIdx);
    if (candidateBytes && !isBlinkOnCooldown(detectedBlink, candidateBytes, blinkWeaponIdx, player, api)) {
      skillBytes = candidateBytes;
      useBlinkNow = true;
    }
  }

  const nowRollMs = Date.now();
  const animStr = String(player?.animationName || player?.currentActionName || '').trim();
  const inRollChainWindow =
    !useBlinkNow &&
    isPoE2RollAnimation(animStr) &&
    evaluateRollQueueWindow(_activeRollStartMs, nowRollMs).inQueueWindow;
  if (isPlayerHardCc(player) || (!inRollChainWindow && isPlayerInDodgeBlockedAnim(player, nowRollMs))) {
    lastDecision = 'deferred: player CC or hit-reaction/roll animation';
    return false;
  }
  if (_standaloneWalkEgressActive) {
    _clearWalkEgress(false);
  }

  if (DODGE_CLAIM_ON) {
    try {
      if (player?.hasActiveAction || POE2Cache.channelHoldActive) {
        if (typeof cacheBus.stopAction === 'function') {
          cacheBus.stopAction();
        } else if (POE2Cache.channelHoldActive) {
          sendPacketSafe(api, buildStopActionPacket(), { bypassRateLimit: true });
          POE2Cache.channelHoldActive = false;
        }
      }
    } catch (_) {}
    try {
      POE2Cache.dodgeRollUntil = Date.now() + DODGE_CLAIM_MS;
    } catch (_) {}
    try {
      POE2Cache.requestMovementLock?.('auto_dodge', DODGE_CLAIM_MS, lockPrio);
      MB.gate('dodge', 1);
    } catch (_) {}
  }

  let ok;
  try {
    if (!useBlinkNow) {
      sendPacketSafe(api, buildStopMovementPacket(), { bypassRateLimit: true });
    }
    const pkt = useBlinkNow
      ? buildDirectionalPacket(skillBytes, deltas.dx, deltas.dy, blinkWeaponIdx)
      : buildDodgeRollPacket(deltas.dx, deltas.dy, weaponIdx);
    const rollKeyDown = !useBlinkNow && sendPacketSafe(api, buildRollKeyPacket(true), { bypassRateLimit: true });
    try {
      ok = sendPacketSafe(api, pkt);
    } finally {
      if (rollKeyDown) sendPacketSafe(api, buildRollKeyPacket(false), { bypassRateLimit: true });
    }
    if (ok && !useBlinkNow) {
      _activeRollStartMs = Date.now();
    }
    if (ok && useBlinkNow) {
      _lastBlinkSentMs = Date.now();
    }
  } catch (_) {
    ok = false;
  }

  if (!ok && DODGE_CLAIM_ON) {
    releaseAutoDodgeLock();
  }

  const blinkFallbackNote = detectedBlink && !useBlinkNow ? ' [blink-cd->roll]' : '';
  lastDecision = ok
    ? (useBlinkNow ? 'BLINK ' : 'ROLL ') + label + blinkFallbackNote + ' d=' + deltas.dx + ',' + deltas.dy
    : 'roll failed';
  if (ok) logMsg('[AutoDodge] ' + lastDecision);
  return ok;
}

const _BLIND_COMPASS = ['E', 'NE', 'N', 'NW', 'W', 'SW', 'S', 'SE'];
function _blindDirName(dx, dy) {
  return _BLIND_COMPASS[((Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) % 8) + 8) % 8];
}

function chooseBlindEgressHeading(player, awayX, awayY) {
  const rollGrid = resolveEffectiveRollDistGrid(player);
  const pgx = player.gridX || 0;
  const pgy = player.gridY || 0;
  let best = null;
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * TWO_PI;
    const dx = Math.cos(ang);
    const dy = Math.sin(ang);
    let score = clearancePenalty(pgx, pgy, dx, dy, rollGrid);
    if (!isPathWalkable(pgx, pgy, dx, dy, rollGrid)) score += 1000;
    score -= (dx * awayX + dy * awayY) * 8;
    if (!best || score < best.score) best = { dx, dy, score };
  }
  return best || { dx: awayX || 1, dy: awayY || 0 };
}

function _dumpBlindGround(player, now) {
  if (now - _blindGroundDumpAt < BLIND_GROUND_DUMP_THROTTLE_MS) return;
  _blindGroundDumpAt = now;
  const shared = Array.isArray(_lastScannedEntities) ? _lastScannedEntities : [];
  if (!shared.length) return;
  const pgx = player.gridX || 0;
  const pgy = player.gridY || 0;
  const rSq = BLIND_GROUND_DUMP_RANGE_U * BLIND_GROUND_DUMP_RANGE_U;
  const found = [];
  for (let i = 0; i < shared.length; i++) {
    const se = shared[i];
    if (!se || se.isLocalPlayer) continue;
    if (hasEntityActor(se) && se.isAlive && (se.healthMax || 0) > 0) continue;
    const ddx = (se.gridX || 0) - pgx;
    const ddy = (se.gridY || 0) - pgy;
    const dSq = ddx * ddx + ddy * ddy;
    if (dSq > rSq) continue;
    found.push({ se, d: Math.sqrt(dSq) });
  }
  if (!found.length) {
    logMsg('[BlindGround] no non-monster entities within ' + BLIND_GROUND_DUMP_RANGE_U + 'u');
    return;
  }
  found.sort((a, b) => a.d - b.d);
  logMsg('[BlindGround] ' + found.length + ' non-monster within ' + BLIND_GROUND_DUMP_RANGE_U + 'u (nearest first):');
  for (let i = 0, n = Math.min(found.length, 12); i < n; i++) {
    const se = found[i].se;
    logMsg(
      '[BlindGround]   ' +
        (se.baseEntityPath || se.name || '?') +
        ' type=' +
        (se.entityType || '?') +
        '/' +
        (se.entitySubtype || '?') +
        ' host=' +
        (se.isHostile ? 1 : 0) +
        ' b=' +
        Math.round(se.boundsX || 0) +
        'x' +
        Math.round(se.boundsY || 0) +
        ' id=0x' +
        ((se.id || 0) >>> 0).toString(16) +
        ' d=' +
        Math.round(found[i].d) +
        'u'
    );
  }
}

function _tryBlindEgress(player, now, enemies = [], hazards = []) {
  if ((!Array.isArray(enemies) || enemies.length === 0) && (!Array.isArray(hazards) || hazards.length === 0)) {
    _blindEgressUntil = 0;
    return false;
  }
  const active = now < _blindEgressUntil;
  let drop = 0;
  if (_blindHpHist.length) {
    const cur = _blindHpHist[_blindHpHist.length - 1].pct;
    let mx = cur;
    for (let i = 0; i < _blindHpHist.length; i++) if (_blindHpHist[i].pct > mx) mx = _blindHpHist[i].pct;
    drop = mx - cur;
  }
  const effThresh =
    _playerHpPct > 70
      ? 20
      : _lifeFlaskActiveInDodge && _playerHpPct >= 50
        ? Math.max(BLIND_EGRESS_DROP_PCT, 12)
        : BLIND_EGRESS_DROP_PCT;
  const triggered = drop >= effThresh;
  if (!triggered && !active) return false;

  if ((_chHoldActive && _playerHpPct >= CATCHALL_HOLD_HP_FLOOR) || CFG.reachHoldActive === true || now < _egCoolUntil) {
    _blindEgressUntil = 0;
    _egActiveSince = 0;
    return false;
  }

  let awayX = 0;
  let awayY = 0;
  if (_blindKillZone && now - _blindKillZone.at <= BLIND_EGRESS_WINDOW_MS) {
    const kx = player.worldX - _blindKillZone.x;
    const ky = player.worldY - _blindKillZone.y;
    const kl = Math.hypot(kx, ky);
    if (kl > 1) {
      awayX = kx / kl;
      awayY = ky / kl;
    }
  }

  if (!active || !walkEgress) {
    const capCheck = evaluateBlindDrainCap(_blindTriggerTimes, drop, now, false);
    if (!capCheck.allowed) {
      lastDecision = 'blind egress capped (2/8s)';
      return false;
    }
    _blindTriggerTimes.push(now);
    _blindHpHist.length = 0;
    _recordEscapeAttempt(_escapeStallState, player, now, false);
    const h = chooseBlindEgressHeading(player, awayX, awayY);
    walkEgress = { dx: h.dx, dy: h.dy };
    _egActiveSince = now;
    _egProgAt = now;
    _egPX = player.worldX;
    _egPY = player.worldY;
    _egStartX = player.worldX;
    _egStartY = player.worldY;
    logMsg(
      '[AutoDodge] blind egress: hp -' +
        Math.round(drop) +
        '% in ' +
        BLIND_EGRESS_WINDOW_MS / 1000 +
        's, no visible hazard -> walking out ' +
        _blindDirName(h.dx, h.dy)
    );
    if (BLIND_GROUND_DUMP_ON) _dumpBlindGround(player, now);
  }
  if (triggered && _egActiveSince && Math.hypot(player.worldX - _egStartX, player.worldY - _egStartY) > 250) {
    _clearWalkEgress(true);
    _egCoolUntil = now + 8000;
    _egActiveSince = 0;
    _blindEgressUntil = 0;
    logMsg('[AutoDodge] blind egress: still draining after moving out -> DoT on player, stand-down 8s');
    lastDecision = 'blind egress DoT stand-down';
    return false;
  }
  if (triggered) _blindEgressUntil = now + BLIND_EGRESS_HOLD_MS;

  if (Math.hypot(player.worldX - _egPX, player.worldY - _egPY) > 15) {
    _egPX = player.worldX;
    _egPY = player.worldY;
    _egProgAt = now;
  } else if (now - _egProgAt > 2200 && walkEgress) {
    walkEgress = { dx: -walkEgress.dy, dy: walkEgress.dx };
    _egProgAt = now;
  }
  if (now - _egActiveSince > 14000) {
    _clearWalkEgress(true);
    _egCoolUntil = now + 4000;
    _egActiveSince = 0;
    _blindEgressUntil = 0;
    lastDecision = 'blind egress stand-down';
    return false;
  }

  _lastEgressAt = now;
  _lastHpEgressAt = now;
  lastDecision = 'blind egress (hp -' + Math.round(drop) + '%)';
  if (CFG.autoExecuteWalkEgress === true) executeStandaloneWalkEgress();
  return true;
}

function _tryPanicEgress(player, now, enemies = [], hazards = []) {
  if ((!Array.isArray(enemies) || enemies.length === 0) && (!Array.isArray(hazards) || hazards.length === 0)) {
    _panicUntil = 0;
    return false;
  }
  const active = now < _panicUntil;
  let drop = 0;
  if (_blindHpHist.length) {
    const cur = _blindHpHist[_blindHpHist.length - 1].pct;
    let mx = cur;
    for (let i = 0; i < _blindHpHist.length; i++) {
      if (now - _blindHpHist[i].at <= PANIC_WINDOW_MS && _blindHpHist[i].pct > mx) mx = _blindHpHist[i].pct;
    }
    drop = mx - cur;
  }
  const volleyArmed =
    VOLLEY_EGRESS_ON && _volleyZone && now - _volleyZone.at <= 300 && _volleyZone.count >= VOLLEY_FLEE_COUNT;
  if (active && !volleyArmed && _playerHpPct >= 85 && drop < PANIC_DROP_PCT) {
    _panicUntil = 0;
    _clearWalkEgress(true);
    return false;
  }
  const triggered = drop >= PANIC_DROP_PCT || volleyArmed;
  if (!triggered && !active) return false;
  if (now < _egCoolUntil) {
    _panicUntil = 0;
    return false;
  }

  let awayX = 0;
  let awayY = 0;
  if (volleyArmed) {
    const vx = player.worldX - _volleyZone.x;
    const vy = player.worldY - _volleyZone.y;
    const vl = Math.hypot(vx, vy);
    if (vl > 1) {
      awayX = vx / vl;
      awayY = vy / vl;
    }
  } else if (_blindKillZone && now - _blindKillZone.at <= BLIND_EGRESS_WINDOW_MS) {
    const kx = player.worldX - _blindKillZone.x;
    const ky = player.worldY - _blindKillZone.y;
    const kl = Math.hypot(kx, ky);
    if (kl > 1) {
      awayX = kx / kl;
      awayY = ky / kl;
    }
  }

  if (!active || !walkEgress) {
    _blindHpHist.length = 0;
    _recordEscapeAttempt(_escapeStallState, player, now, false);
    const h = chooseBlindEgressHeading(player, awayX, awayY);
    walkEgress = { dx: h.dx, dy: h.dy };
    _egActiveSince = now;
    _egProgAt = now;
    _egPX = player.worldX;
    _egPY = player.worldY;
    logMsg(
      '[AutoDodge] PANIC egress: ' +
        (volleyArmed
          ? 'cannonball volley x' + _volleyZone.count
          : 'hp -' + Math.round(drop) + '% in ' + PANIC_WINDOW_MS / 1000 + 's') +
        ' -> leaving the fight'
    );
    if (BLIND_GROUND_DUMP_ON) _dumpBlindGround(player, now);
  }
  if (triggered) _panicUntil = now + PANIC_HOLD_MS;

  if (Math.hypot(player.worldX - _egPX, player.worldY - _egPY) > 15) {
    _egPX = player.worldX;
    _egPY = player.worldY;
    _egProgAt = now;
  } else if (now - _egProgAt > 2200 && walkEgress) {
    walkEgress = { dx: -walkEgress.dy, dy: walkEgress.dx };
    _egProgAt = now;
  }
  if (now - _egActiveSince > 14000) {
    _clearWalkEgress(true);
    _egCoolUntil = now + 4000;
    _egActiveSince = 0;
    _panicUntil = 0;
    lastDecision = 'panic egress stand-down';
    return false;
  }

  _lastEgressAt = now;
  _lastHpEgressAt = now;
  lastDecision = volleyArmed
    ? 'PANIC egress (cannonball volley x' + _volleyZone.count + ')'
    : 'PANIC egress (hp -' + Math.round(drop) + '%)';
  if (CFG.autoExecuteWalkEgress === true) executeStandaloneWalkEgress();
  return true;
}

function updateChannelThreatAndTelemetry(player, hazards, enemies, now, effectiveMode) {
  if ((BLIND_EGRESS_ON || PANIC_EGRESS_ON) && enemies.length) {
    let sx = 0;
    let sy = 0;
    for (let i = 0; i < enemies.length; i++) {
      sx += enemies[i].wx;
      sy += enemies[i].wy;
    }
    if (_blindKillZone) {
      _blindKillZone.x = sx / enemies.length;
      _blindKillZone.y = sy / enemies.length;
      _blindKillZone.at = now;
    } else {
      _blindKillZone = { x: sx / enemies.length, y: sy / enemies.length, at: now };
    }
  }

  if (CHANNEL_THREAT_INTERRUPT_ON) {
    let td = Infinity;
    for (let i = 0; i < enemies.length; i++) {
      const d = Math.hypot(enemies[i].wx - player.worldX, enemies[i].wy - player.worldY) / G2W;
      if (d >= td) continue;
      if (d > CHANNEL_THREAT_PROBE_U || !_ownerHardCCd(enemies[i].id, _lastScannedEntities)) {
        td = d;
      }
    }
    try {
      cacheBus.channelThreatD = td;
      cacheBus.channelThreatAt = now;
    } catch (_) {}
  }

  if (now < _openerGuardUntil) {
    hazards.push({
      kind: 'boss_telegraph',
      tag: 'SLAM',
      impactX: _openerX,
      impactY: _openerY,
      radius: 300,
      etaMs: 200,
      score: 15,
      name: 'BossOpener',
      sourceRarity: RARITY_UNIQUE,
    });
  }
  lastHazards = hazards;
  _lastHazardsAt = now;
  publishHazardsToRegistry(hazards, now);

  if (GROUND_CLASSIFY_ON) {
    const gh = _GROUND_HAZ_OUT;
    let n = 0;
    for (let i = 0; i < hazards.length; i++) {
      const h = hazards[i];
      if (!h.sev) continue;
      let g = _GROUND_HAZ_POOL[n];
      if (!g) {
        g = { gx: 0, gy: 0, r: 0, sev: 0, cls: '' };
        _GROUND_HAZ_POOL[n] = g;
      }
      gh[n] = g;
      g.gx = h.impactX / G2W;
      g.gy = h.impactY / G2W;
      g.r = h.radius / G2W;
      g.sev = h.sev;
      g.cls = h.name;
      n++;
    }
    gh.length = n;
    try {
      cacheBus.groundHazards = gh;
      cacheBus.groundHazardsAt = now;
    } catch (_) {}
  }

  if (CFG.debug && now - _dbgAt > 400 && (_dbgActions.length || hazards.length)) {
    _dbgAt = now;
    const acts =
      _dbgActions
        .slice(0, 5)
        .map((a) => `${a.n}/${a.sk}[r${a.rar} aoe${a.aoe} geo${a.geo}gr${a.gr} tgt${a.tgt} ${a.d}u]`)
        .join(' ') || 'nothing';
    const haz =
      hazards.map((h) => `${h.kind}:${(h.name || '').split('/').pop()}@eta${Math.round(h.etaMs || 0)}`).join(' ') ||
      'NONE';
    logMsg(`[Dodge] mode=${effectiveMode} | BOSS-DOING: ${acts} | DODGE-SEES: ${haz}`);
  }
}

function _pointWithinLethalMargin(px, py, h, lm) {
  if (!h) return false;
  if (h.beamStartX !== undefined && h.beamEndX !== undefined) {
    if (
      !Number.isFinite(h.beamStartX) ||
      !Number.isFinite(h.beamStartY) ||
      !Number.isFinite(h.beamEndX) ||
      !Number.isFinite(h.beamEndY)
    ) {
      return false;
    }
    const hw = Math.max(35, Number(h.beamHalfWidth) || Number(h.radius) || 35);
    return distPointToSegment(px, py, h.beamStartX, h.beamStartY, h.beamEndX, h.beamEndY) <= hw + lm;
  }
  const hasDonut =
    Number.isFinite(h.innerSafeRadius) &&
    h.innerSafeRadius > 0 &&
    Number.isFinite(h.radius) &&
    h.innerSafeRadius < h.radius;
  if (hasDonut) {
    const cx = Number.isFinite(h.coneOriginX) ? h.coneOriginX : h.impactX;
    const cy = Number.isFinite(h.coneOriginY) ? h.coneOriginY : h.impactY;
    if (Number.isFinite(cx) && Number.isFinite(cy)) {
      const innerCut = Math.max(0, h.innerSafeRadius - Math.min(lm, 3 * G2W));
      if (dist2d(px, py, cx, cy) < innerCut) return false;
    }
  }
  if (h.coneOriginX !== undefined) {
    if (pointInHazard(px, py, h)) return true;
    const rad = Number(h.radius);
    if (
      !Number.isFinite(h.coneOriginX) ||
      !Number.isFinite(h.coneOriginY) ||
      !Number.isFinite(h.coneDirX) ||
      !Number.isFinite(h.coneDirY) ||
      !Number.isFinite(h.coneHalfAngle) ||
      !Number.isFinite(rad) ||
      rad <= 0
    ) {
      return false;
    }
    const dx = px - h.coneOriginX;
    const dy = py - h.coneOriginY;
    const len = Math.hypot(dx, dy);
    if (len > rad + lm) return false;
    if (len < 1) return !hasDonut;
    const dot = (dx * h.coneDirX + dy * h.coneDirY) / len;
    const ang = Math.acos(Math.max(-1, Math.min(1, dot)));
    const padAng = Math.min(0.18, lm / Math.max(len, 60));
    return ang <= Math.min(Math.PI * 0.95, h.coneHalfAngle + padAng);
  }
  if (h.kind === 'projectile') {
    return projectileThreatensPlayer(px, py, h);
  }
  return Number.isFinite(h.impactX) && Number.isFinite(h.impactY) && Number.isFinite(h.radius)
    ? dist2d(px, py, h.impactX, h.impactY) <= h.radius + lm
    : false;
}

function evaluatePlayerRiskState(player, hazards, enemies, now, effectiveMode) {
  let atRisk = playerAtRisk(player.worldX, player.worldY, hazards, effectiveMode);
  let hardRisk = atRisk;
  let lethalHaz = null;

  if (GROUND_CLASSIFY_ON) {
    const lm = GROUND_LETHAL_MARGIN_U * G2W;
    for (let i = 0; i < hazards.length; i++) {
      const h = hazards[i];
      if (h.sev === 2 && _pointWithinLethalMargin(player.worldX, player.worldY, h, lm)) {
        lethalHaz = h;
        break;
      }
    }
    if (lethalHaz) {
      atRisk = true;
      hardRisk = true;
    }
  }

  if (
    !atRisk &&
    (effectiveMode === 'boss' || effectiveMode === 'rare') &&
    (CFG.bossEngaged || CFG.bossFightActive || now < _openerGuardUntil)
  ) {
    const closeSq = 22 * G2W * (22 * G2W);
    for (let i = 0; i < enemies.length; i++) {
      const en = enemies[i];
      if (en.rarity !== RARITY_UNIQUE || !en.acting) continue;
      const ddx = en.wx - player.worldX;
      const ddy = en.wy - player.worldY;
      if (ddx * ddx + ddy * ddy <= closeSq) {
        atRisk = true;
        break;
      }
    }
  }

  if (!atRisk && effectiveMode === 'rare') {
    const strikeSq = 18 * G2W * (18 * G2W);
    const pointBlankSq = 16 * G2W * (16 * G2W);
    const rsvSq = 65 * G2W * (65 * G2W);
    let meleeCount = 0;
    let elitePointBlank = false;
    let uniqueClose = false;
    for (let i = 0; i < enemies.length; i++) {
      const en = enemies[i];
      if (!en.acting) continue;
      const ddx = en.wx - player.worldX;
      const ddy = en.wy - player.worldY;
      const dSq = ddx * ddx + ddy * ddy;
      if (ROLL_RESERVE_ON && en.rarity === RARITY_UNIQUE && dSq <= rsvSq) uniqueClose = true;
      if (dSq <= strikeSq) meleeCount++;
      if (
        en.rarity >= RARITY_RARE &&
        !(ROLL_RESERVE_ON && en.rarity === RARITY_UNIQUE) &&
        dSq <= pointBlankSq &&
        _playerHpPct < 85
      ) {
        elitePointBlank = true;
      }
    }
    if (!uniqueClose && (meleeCount >= 4 || elitePointBlank)) {
      atRisk = true;
      lastDecision = 'rare surround (' + meleeCount + ' melee)';
    }
  }

  return { atRisk, hardRisk, lethalHaz };
}

const _adChanScratch = {};
const _adBarsScratch = {};

function isSoftRiskHeld(player, atRisk, hardRisk, lethalHaz, now) {
  if (atRisk && !hardRisk) {
    let channelling = !!(POE2Cache.channelHoldActive === true && now <= (POE2Cache.channelHoldUntil || 0));
    if (!channelling && Array.isArray(player.buffs)) {
      for (let i = 0; i < player.buffs.length; i++) {
        if ((player.buffs[i]?.name ? String(player.buffs[i].name) : '').toLowerCase().includes('channel')) {
          channelling = true;
          break;
        }
      }
    }
    if (!channelling && isUserPtr(player.actorComponentPtr)) {
      const rawApi = POE2Cache.getRawPOE2();
      if (rawApi && isInGameMemorySafe(rawApi)) {
        try {
          const ch = readActorChannelState(rawApi, player.actorComponentPtr, _adChanScratch);
          if (ch && ch.isUsingAbility) channelling = true;
        } catch (_) {}
      }
    }
    if (channelling) {
      lastDecision = 'channelling -> hold (soft risk only)';
      return true;
    }
    if (CFG.interactLockHeld || CFG.holdSoftRisks) {
      lastDecision = (CFG.interactLockHeld ? 'interact lock' : 'combat hold') + ' -> hold (soft risk)';
      return true;
    }
  }

  if (atRisk && !lethalHaz && CFG.reachHoldActive === true && now >= _reachHoldCool) {
    if (!_reachHeldSince) _reachHeldSince = now;
    if (now - _reachHeldSince <= 5000) {
      _clearWalkEgress(true);
      lastDecision = 'opener-reach hold';
      return true;
    }
    _reachHoldCool = now + 1500;
    _reachHeldSince = 0;
  } else if (!(atRisk && CFG.reachHoldActive === true)) {
    _reachHeldSince = 0;
  }
  return false;
}

export function selectHighestPriorityRiskHazard(player, hazards, lethalHaz = null) {
  if (lethalHaz) return lethalHaz;
  if (!player || !Array.isArray(hazards) || hazards.length === 0) return null;
  const px = player.worldX;
  const py = player.worldY;
  const projHorizon = CFG.projLookaheadMs || CFG.lookaheadMs || 500;
  let best = null;
  let bestRank = -1;
  let bestEta = Infinity;
  let bestScore = -1;

  for (let i = 0; i < hazards.length; i++) {
    const h = hazards[i];
    if (!h) continue;
    const hitsPlayer =
      h.kind === 'projectile'
        ? (Number(h.etaMs) || 0) <= projHorizon && projectileThreatensPlayer(px, py, h)
        : pointInHazard(px, py, h);
    if (!hitsPlayer) continue;

    const rank = hazardSeverityRank(h);
    const eta = Number.isFinite(Number(h.etaMs)) ? Number(h.etaMs) : 9999;
    const sc = Number(h.score) || 0;
    if (
      rank > bestRank ||
      (rank === bestRank && eta < bestEta) ||
      (rank === bestRank && eta === bestEta && sc > bestScore)
    ) {
      best = h;
      bestRank = rank;
      bestEta = eta;
      bestScore = sc;
    }
  }
  return best;
}

function describeRiskReason(player, hazards, hardRisk, lethalHaz) {
  if (!hardRisk) {
    return lastDecision && lastDecision.includes('surround') ? lastDecision : 'proximity-net';
  }
  if (lethalHaz) return 'lethal:' + (lethalHaz.name || '?').split('/').pop();
  const top = selectHighestPriorityRiskHazard(player, hazards, null);
  if (!top || top.kind === 'projectile') return 'projectile-path';
  return top.kind + ':' + (top.name || '?').split('/').pop();
}

function updateFieldWalkEgress(player, hazards, choice, rollReady, riskWhy, dotGroundRisk, now, walkOnlyRisk = false) {
  const liveRollGrid = resolveEffectiveRollDistGrid(player);
  const rollW = liveRollGrid * G2W;
  const ex = player.worldX + choice.dx * rollW;
  const ey = player.worldY + choice.dy * rollW;
  const exitHystW = walkEgress ? 3.5 * G2W : 0;
  let endIn = false;
  let plyIn = false;
  for (let i = 0; i < hazards.length; i++) {
    const h = hazards[i];
    if (h.kind === 'projectile') continue;
    if (!endIn && pointInHazard(ex, ey, h)) endIn = true;
    if (
      !plyIn &&
      (pointInHazard(player.worldX, player.worldY, h) ||
        (exitHystW > 0 &&
          h.kind === 'ground' &&
          dist2d(player.worldX, player.worldY, h.impactX, h.impactY) < h.radius + exitHystW))
    ) {
      plyIn = true;
    }
    if (endIn && plyIn) break;
  }

  const insideField = endIn || plyIn;
  const dotCalm = dotGroundRisk && _playerHpPct >= 80;
  if (!dotCalm && (endIn || walkOnlyRisk || (plyIn && (!rollReady || dotGroundRisk)))) {
    if (!walkEgress || now - _egressHoldAt > 2500) {
      let egDx = choice.dx;
      let egDy = choice.dy;
      if (BOSS_KITE_RESUME_ON) {
        const bk = _bossKiteRadial(player.gridX || 0, player.gridY || 0, now);
        if (bk && isPathWalkable(player.gridX || 0, player.gridY || 0, bk.ax, bk.ay, liveRollGrid)) {
          const bkScore = scoreCandidatePos(player.worldX + bk.ax * rollW, player.worldY + bk.ay * rollW, hazards);
          const chScore = scoreCandidatePos(ex, ey, hazards);
          if (bkScore <= chScore + 4) {
            egDx = bk.ax;
            egDy = bk.ay;
          }
        }
      }
      const pgx = Number.isFinite(player.gridX) ? player.gridX : player.worldX / G2W;
      const pgy = Number.isFinite(player.gridY) ? player.gridY : player.worldY / G2W;
      const hyst = applyEvadeWalkHysteresis(
        _evadeWalkHyst,
        now,
        pgx,
        pgy,
        egDx,
        egDy,
        (ox, oy, dx, dy, dist) => isPathWalkable(ox, oy, dx, dy, dist),
        (dx, dy) => {
          const sx = player.worldX + dx * (EVADE_WALK_MIN_CLEAR_U * G2W);
          const sy = player.worldY + dy * (EVADE_WALK_MIN_CLEAR_U * G2W);
          for (let i = 0; i < hazards.length; i++) {
            const hz = hazards[i];
            if (hz && (hz.sev === 2 || hz.kind === 'boss_telegraph') && pointInHazard(sx, sy, hz)) return false;
          }
          return true;
        }
      );
      walkEgress = { dx: hyst.dx, dy: hyst.dy };
      _egressHoldAt = now;
      _lastEgressAt = now;
      if (now - _egArmLogAt > 8000) {
        _egArmLogAt = now;
        logMsg('[AutoDodge] field walk-out: ' + riskWhy + (dotGroundRisk ? ' (DoT carpet)' : ''));
      }
    }
    if (!_egActiveSince) {
      _egActiveSince = now;
      _egProgAt = now;
      _egPX = player.worldX;
      _egPY = player.worldY;
    }
    if (Math.hypot(player.worldX - _egPX, player.worldY - _egPY) > 15) {
      _egPX = player.worldX;
      _egPY = player.worldY;
      _egProgAt = now;
    } else if (now - _egProgAt > 2200 && walkEgress) {
      walkEgress = { dx: -walkEgress.dy, dy: walkEgress.dx };
      _egressHoldAt = now;
      _egProgAt = now;
      lastDecision = 'egress rotate (heading blocked)';
    }
    if (now - _egActiveSince > 14000) {
      _clearWalkEgress(true);
      _egActiveSince = 0;
      _egCycleN = _egCycleWhy === riskWhy ? _egCycleN + 1 : 1;
      _egCycleWhy = riskWhy;
      _egCoolUntil = now + (_egCycleN >= 3 ? 20000 : 4000);
      if (_egCycleN >= 3) {
        logMsg(
          '[AutoDodge] field walk-out CYCLING vs "' +
            riskWhy +
            '" (' +
            _egCycleN +
            'x14s, still inside) -> stand down 20s (pathfinder owns)'
        );
      }
    }
  } else {
    _clearWalkEgress(true);
    _egActiveSince = 0;
    _egCycleN = 0;
    _egCycleWhy = '';
  }
  if (walkEgress && now < _egCoolUntil) _clearWalkEgress(true);
  return { insideField, rollW };
}

function tryArmDoubleDodge(player, hazards, now) {
  if (!DOUBLE_DODGE_ON || now - lastDodgeAt >= DOUBLE_DODGE_WINDOW_MS) return false;
  const rq = evaluateRollQueueWindow(_activeRollStartMs, now);
  if (rq.rolling && !rq.inQueueWindow) return false;
  for (const [f, t] of _ddFp) if (now - t > 6000) _ddFp.delete(f);
  for (let i = 0; i < hazards.length; i++) {
    const h = hazards[i];
    if (h.kind !== 'melee' && h.kind !== 'boss_telegraph') continue;
    if ((h.sourceRarity || 0) < RARITY_RARE) continue;
    if (!h.fingerprint || !dodgedActions.has(h.fingerprint) || _ddFp.has(h.fingerprint)) continue;
    if (pointInHazard(player.worldX, player.worldY, h)) {
      _ddFp.set(h.fingerprint, now);
      logMsg(
        '[AutoDodge] DOUBLE DODGE: ' +
          ((h.name || h.kind) + '').split('/').pop() +
          ' tracked through roll #1 -> chained re-roll'
      );
      return true;
    }
  }
  return false;
}

function updateVitalsAndStallWake(player, swGap, now) {
  const guardedHpPct = computeGuardedHpPct(player);
  const buffs = Array.isArray(player?.buffs) ? player.buffs : [];
  let lifeActive = false;
  for (let i = 0; i < buffs.length; i++) {
    const bn = String(buffs[i]?.name || '');
    if (bn === 'flask_effect_life' || bn === 'flask_effect_life_not_removed_when_full') {
      lifeActive = true;
      break;
    }
  }
  _lifeFlaskActiveInDodge = lifeActive;

  const hpDrop = _dodgeLastVitalPct - guardedHpPct;
  const gapThresh = Math.max(STALL_WAKE_GAP_MS, 2 * _dodgeTickGapEwma);
  if (
    STALL_WAKE_ON &&
    swGap > gapThresh &&
    guardedHpPct / 100 < STALL_WAKE_HP_FRAC &&
    hpDrop >= STALL_WAKE_MIN_HP_DROP_PCT &&
    now - _dodgeLastStallWakeAt >= STALL_WAKE_COOLDOWN_MS
  ) {
    _blindHpHist.length = 0;
    _panicUntil = now + PANIC_HOLD_MS;
    _dodgeLastStallWakeAt = now;
    _lastEgressAt = now;
    _lastHpEgressAt = now;
    if (now - _stallWakeLogAt > 3000) {
      _stallWakeLogAt = now;
      logMsg(
        '[AutoDodge] stall-wake ' +
          swGap +
          'ms at ' +
          Math.round(guardedHpPct) +
          '% (-' +
          Math.round(hpDrop) +
          '%) -> PANIC egress'
      );
    }
  }
  _dodgeLastVitalPct = guardedHpPct;
  _settleStandIn(guardedHpPct, now);
  if (swGap > 0) {
    _dodgeTickGapEwma = 0.85 * _dodgeTickGapEwma + 0.15 * Math.min(swGap, 500);
  }

  if (CATCHALL_TAME_ON) {
    _playerHpPct = guardedHpPct;
    _chHoldActive = POE2Cache.channelHoldActive === true && now <= (POE2Cache.channelHoldUntil || 0);
  }
  if (BLIND_EGRESS_ON || PANIC_EGRESS_ON) {
    while (_blindHpHist.length && now - _blindHpHist[0].at > BLIND_EGRESS_WINDOW_MS) {
      const old = _blindHpHist.shift();
      if (_blindHpPool.length < 256) _blindHpPool.push(old);
    }
    const rec = _blindHpPool.length ? _blindHpPool.pop() : { pct: 0, at: 0 };
    rec.pct = guardedHpPct;
    rec.at = now;
    _blindHpHist.push(rec);
  }
}

function recordDodgeOutcome(player, hazards, rdx, rdy, rollW, now) {
  if (
    Number.isFinite(_lastRollPX) &&
    now - _lastRollT < 4000 &&
    Math.hypot(player.worldX - _lastRollPX, player.worldY - _lastRollPY) < 12
  ) {
    _rollFails++;
  } else {
    _rollFails = 0;
  }
  _lastRollPX = player.worldX;
  _lastRollPY = player.worldY;
  _lastRollT = now;
  if (ROLL_WALL_FEEDBACK_ON) {
    _pendRoll = {
      ang: Math.atan2(rdy, rdx),
      px: player.worldX,
      py: player.worldY,
      at: now,
      expDist: rollW,
      sawRollClip: isPlayerAlreadyDodging(player),
    };
  }
  _recordEscapeAttempt(_escapeStallState, player, now, false);
  lastDodgeAt = now;
  for (let i = 0; i < hazards.length; i++) {
    const h = hazards[i];
    if (!h.fingerprint || h.kind === 'projectile') continue;
    if (pointInHazard(player.worldX, player.worldY, h)) {
      dodgedActions.set(h.fingerprint, now);
      if (String(h.fingerprint).includes('_dll:')) dllActionDodged.set(h.fingerprint, now);
      if (CATCHALL_TAME_ON) _noteCatchallDodge(h, now);
    }
  }
}

function isPlayerAlreadyDodging(player) {
  if (!player) return false;
  if (isPoE2RollAnimation(player.animationName) || isPoE2RollAnimation(player.currentActionName)) {
    return true;
  }
  if (!player.hasActiveAction) return false;
  const ps = (player.actionSkillName || player.currentActionName || '').toLowerCase();
  return ps.includes('dodge') || ps.includes('roll') || ps.includes('blink');
}

function resetDamageHistoryForRespawn() {
  _blindHpHist.length = 0;
  _blindTriggerTimes.length = 0;
  _blindEgressUntil = 0;
  _panicUntil = 0;
  _blindKillZone = null;
  _volleyZone = null;
  _pendRoll = null;
  _rollFails = 0;
  _egActiveSince = 0;
  _egProgAt = 0;
  _egCoolUntil = 0;
  _clearWalkEgress(true);
  _evadeWalkHyst.hasCommit = false;
  _evadeWalkHyst.commitAt = 0;
  _escapeStallState.attempts.length = 0;
  _escapeStallState.holdUntil = 0;
  _escapeStallState.packPinCount = 0;
  _escapeStallState.packPinAt = 0;
  _escapeStallState.rollHatchUsedAt = 0;
  _escapeStallState.slides.fromX = NaN;
  _escapeStallState.slides.fromY = NaN;
  _escapeStallState.slides.firstAt = 0;
  _escapeStallState.slides.holdUntil = 0;
  _pairedPlaybackTrack.clear();
  _blockedAnimName = '';
  _blockedAnimSince = 0;
  _dodgeLastVitalPct = 100;
  _engagedBossIds.clear();
  _volatileWatchMap.clear();
  _volatileDeathMap.clear();
  _volatileArmedIds.clear();
  _rollWallBans.length = 0;
  _lastRollPX = NaN;
  _lastRollPY = NaN;
  _lastRollT = 0;
  _activeRollStartMs = 0;
  releaseAutoDodgeLock();
}

function _tryBouncingShotWalkEgress(player, hazards, now) {
  if (now < _egCoolUntil) return false;
  let bestBounce = null;
  const lookMs = Math.max(1200, (CFG.projLookaheadMs || CFG.lookaheadMs || 500) * 2);
  for (let i = 0; i < hazards.length; i++) {
    const bw = evaluateBouncingShotWalkEgress(hazards[i], player.worldX, player.worldY, lookMs);
    if (bw && (!bestBounce || bw.arrivalMs < bestBounce.arrivalMs)) {
      bestBounce = bw;
    }
  }
  if (!bestBounce) return false;
  const pgx = Number.isFinite(player.gridX) ? player.gridX : player.worldX / G2W;
  const pgy = Number.isFinite(player.gridY) ? player.gridY : player.worldY / G2W;
  const flankOk = (dx, dy) => {
    if (!isPathWalkable(pgx, pgy, dx, dy, EVADE_WALK_MIN_CLEAR_U)) return false;
    const sx = player.worldX + dx * (EVADE_WALK_MIN_CLEAR_U * G2W);
    const sy = player.worldY + dy * (EVADE_WALK_MIN_CLEAR_U * G2W);
    for (let j = 0; j < hazards.length; j++) {
      const hz = hazards[j];
      if (
        hz &&
        hz.kind !== 'projectile' &&
        (hz.sev === 2 || hz.kind === 'boss_telegraph') &&
        pointInHazard(sx, sy, hz)
      ) {
        return false;
      }
    }
    return true;
  };
  const usePrimary = flankOk(bestBounce.dx, bestBounce.dy);
  const useAlt = !usePrimary && flankOk(bestBounce.altDx, bestBounce.altDy);
  if (!usePrimary && !useAlt) return false;
  walkEgress = {
    dx: usePrimary ? bestBounce.dx : bestBounce.altDx,
    dy: usePrimary ? bestBounce.dy : bestBounce.altDy,
  };
  _egressHoldAt = now;
  _lastEgressAt = now;
  lastDecision = `bounce walk-egress (${bestBounce.spellName}, ${Math.round(bestBounce.arrivalMs)}ms)`;
  if (CFG.autoExecuteWalkEgress === true) executeStandaloneWalkEgress();
  return true;
}

function _handleKingPunishmentAction(player, now) {
  const kingPun = evaluateKingInMistsPunishment(player);
  if (!kingPun) return false;
  if (kingPun.mode === 'hold_still') {
    _clearWalkEgress(false);
    try {
      stopMovement();
    } catch (_) {}
    lastDecision = `king punishment: hold still (${kingPun.timeLeft.toFixed(1)}s)`;
    return true;
  }
  const h = chooseBlindEgressHeading(player, 1, 0);
  walkEgress = { dx: h.dx, dy: h.dy };
  _lastEgressAt = now;
  lastDecision = `king punishment: keep moving (${kingPun.timeLeft.toFixed(1)}s)`;
  if (CFG.autoExecuteWalkEgress === true) executeStandaloneWalkEgress();
  return true;
}

function getAutoDodgeSkipReason(overlayScanOnly) {
  if (!overlayScanOnly && (CFG.enabled === false || CFG.mode === 'off')) return 'disabled';
  if (!overlayScanOnly && (POE2Cache.emergencyExitUntil || 0) > Date.now()) return 'chicken exit';
  if (POE2Cache.inLoadingTransition) return 'loading transition';
  const rawApi = POE2Cache.getRawPOE2();
  if (rawApi && !isInGameMemorySafe(rawApi)) return 'not in-game';
  const areaInfo = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  if (areaInfo && areaInfo.isLoaded === false) return 'loading transition';
  return '';
}

function _canSaveRollByWalkingOut(player, hazards, lethalHaz, requireWalkEgress = true) {
  if (requireWalkEgress && !walkEgress) return false;
  const h = selectHighestPriorityRiskHazard(player, hazards, lethalHaz);
  if (
    !h ||
    h.sev === 2 ||
    h.kind === 'projectile' ||
    !Number.isFinite(h.etaMs) ||
    h.etaMs <= WALK_OR_ROLL_MIN_TIME_TO_HIT_MS
  ) {
    return false;
  }
  if (h.acceleratedPlayback === true && h.etaMs <= 400) {
    return false;
  }
  if (h.beamStartX !== undefined && h.beamEndX !== undefined) {
    if (h.walkFirst !== true) return false;
    const perpDist = distPointToSegment(
      player.worldX,
      player.worldY,
      h.beamStartX,
      h.beamStartY,
      h.beamEndX,
      h.beamEndY
    );
    const distToExit = Math.max(0, (Number(h.beamHalfWidth) || 55) - perpDist + 22);
    return shouldWalkOutInsteadOfRoll(distToExit, h.etaMs);
  }
  if (h.coneOriginX !== undefined || !Number.isFinite(h.radius)) {
    return false;
  }
  let distToExit = Math.max(0, h.radius - dist2d(player.worldX, player.worldY, h.impactX, h.impactY) + 22);
  const unionZones = collectUnionZones(h, hazards, player.worldX, player.worldY);
  if (unionZones.length > 1) {
    distToExit = Math.max(distToExit, unionExitDistance(player.worldX, player.worldY, unionZones, 40 * G2W, G2W, 22));
    if (!Number.isFinite(distToExit)) return false;
  }
  return shouldWalkOutInsteadOfRoll(distToExit, h.etaMs);
}

function _isWalkOnlyUnavoidableRisk(player, hazards, lethalHaz) {
  if (!player || !Array.isArray(hazards) || hazards.length === 0) return false;
  if (lethalHaz && lethalHaz.unavoidableRoll !== true) return false;
  const px = player.worldX;
  const py = player.worldY;
  const projHorizon = CFG.projLookaheadMs || CFG.lookaheadMs || 500;
  let sawUnavoidable = Boolean(lethalHaz && lethalHaz.unavoidableRoll === true);
  for (let i = 0; i < hazards.length; i++) {
    const h = hazards[i];
    if (!h) continue;
    const hits =
      h.kind === 'projectile'
        ? (Number(h.etaMs) || 0) <= projHorizon && projectileThreatensPlayer(px, py, h)
        : pointInHazard(px, py, h);
    if (!hits) continue;
    if (h.unavoidableRoll === true) {
      sawUnavoidable = true;
    } else if (
      h.sev === 2 ||
      h.kind === 'projectile' ||
      h.kind === 'boss_telegraph' ||
      h.kind === 'sekhema_trap' ||
      h.kind === 'chaos_hazard'
    ) {
      return false;
    }
  }
  return sawUnavoidable;
}

function _isDodgePlayerDead(player) {
  return Boolean(
    player &&
    (player.isAlive === false ||
      player.isDead === true ||
      (Number(player.healthMax) > 0 && Number(player.healthCurrent || 0) <= 0))
  );
}

function _resolveDodgePlayerOrReset(now) {
  const player = POE2Cache.getLocalPlayer();
  if (_isDodgePlayerDead(player)) {
    if (!_wasDeadInDodge) {
      _wasDeadInDodge = true;
      resetDamageHistoryForRespawn();
    }
    lastDecision = 'player dead';
    _clearWalkEgress(true);
    return null;
  }
  if (!player || !Number.isFinite(player.worldX) || !Number.isFinite(player.worldY)) {
    lastDecision = 'no player';
    _clearWalkEgress(true);
    releaseAutoDodgeLock();
    return null;
  }
  if (_wasDeadInDodge) {
    _wasDeadInDodge = false;
    resetDamageHistoryForRespawn();
  }
  if (isPlayerHardCc(player)) {
    _clearWalkEgress(true);
    releaseAutoDodgeLock();
    lastDecision = isPlayerFrozenEffective(player) ? 'player frozen (action gated)' : 'player hard-CC (action gated)';
    return null;
  }
  _checkRollWall(player, now);
  return player;
}

function _evaluateLiveEscapeStall(player, hazards, enemies, now) {
  let hasUniqueLethal = false;
  let minClockedLethalEtaMs = Infinity;
  for (let i = 0; i < hazards.length; i++) {
    const h = hazards[i];
    if (!h) continue;
    if (h.sev === 2 || (h.kind === 'boss_telegraph' && (h.sourceRarity || 0) >= RARITY_UNIQUE)) {
      hasUniqueLethal = true;
    }
    if (
      Number.isFinite(h.etaMs) &&
      h.etaMs >= 0 &&
      h.etaMs < minClockedLethalEtaMs &&
      hazardPenalty(player.worldX, player.worldY, h) > 0
    ) {
      minClockedLethalEtaMs = h.etaMs;
    }
  }
  _escStallOpts.walkBlocked = _escapeStallState.holdUntil > now || _escapeStallState.packPinCount >= 2;
  _escStallOpts.lethalEtaMs = minClockedLethalEtaMs;
  return evaluateEscapeStall(_escapeStallState, player, enemies, hasUniqueLethal, now, _escStallOpts);
}

export function shouldAbortActiveBlockForHeavyStun(player, api = null, thresholdPct = 75) {
  if (!player || !isUserPtr(player.actorComponentPtr)) return false;
  const skillName = String(player.currentActionName || player.animationName || '');
  const elapsedSec = Number(player.animationProgress) || 0;
  if (!isActiveBlockHeavyStunnable(skillName, elapsedSec)) return false;
  const raw = api || POE2Cache.getRawPOE2();
  if (!raw) return false;
  const bars = readActorBuildupBars(raw, player.actorComponentPtr, 3, _adBarsScratch);
  return Boolean(
    bars.heavyStun.isValid && bars.heavyStun.buildupPct !== null && bars.heavyStun.buildupPct >= thresholdPct
  );
}

function _updateSprintHeavyStunGuard(player, hazards, now) {
  const api = POE2Cache.getRawPOE2();
  if (api && now - _blockAbortSentAt >= 200 && shouldAbortActiveBlockForHeavyStun(player, api, 75)) {
    sendPacketSafe(api, buildStopActionPacket(), { bypassRateLimit: true });
    _blockAbortSentAt = now;
  }
  const statMap = typeof POE2Cache.getStatMap === 'function' ? POE2Cache.getStatMap() : null;
  const risk = evaluateSprintHeavyStunRisk(player, now, _sprintStunState, statMap);
  _sprintHeavyStunVulnerable = risk.vulnerable;
  if (
    !risk.sprinting ||
    !risk.vulnerable ||
    now - _sprintCancelSentAt < 250 ||
    !Array.isArray(hazards) ||
    hazards.length === 0
  ) {
    return;
  }
  const px = player.worldX;
  const py = player.worldY;
  let imminentHit = false;
  for (let i = 0; i < hazards.length; i++) {
    const h = hazards[i];
    if (!h) continue;
    const eta = Number(h.etaMs);
    if (Number.isFinite(eta) && eta >= 220 && eta <= 650) {
      if (h.kind === 'projectile' ? projectileThreatensPlayer(px, py, h) : pointInHazard(px, py, h)) {
        imminentHit = true;
        break;
      }
    }
  }
  if (imminentHit && api) {
    sendPacketSafe(api, buildStopMovementPacket(), { bypassRateLimit: true });
    sendPacketSafe(api, buildRollKeyPacket(false), { bypassRateLimit: true });
    _sprintCancelSentAt = now;
  }
}

function isDotGroundRisk(topRiskHaz, riskWhy) {
  if (
    topRiskHaz &&
    topRiskHaz.kind === 'ground' &&
    topRiskHaz.sev !== 2 &&
    (topRiskHaz.tag === 'DOTGND' || topRiskHaz.tag === 'AURA')
  ) {
    return true;
  }
  if (!riskWhy.startsWith('ground:')) return false;
  const rx = SOFT_GROUND_BLEED_ON
    ? /chill|coldsnap|shock|ignit|burn|caustic|abysscrack|blood|bleed|desecrat|vortex|tar|oil|sludge|spore|quicksand|sulphite|scorched|sanctum_?fire|spider_?web|blizzard|temporal_?anomaly|archnemesis_time_bubble|monster_aura_executioner|monster_flask_drain_aura|generic_buff_aura/i
    : /chill|coldsnap|shock|ignit|burn|caustic|abysscrack/i;
  return rx.test(riskWhy);
}

function recordLastDodgeTrigger(topRiskHaz, riskWhy, now) {
  _lastDodgeTrigger = {
    at: now,
    why: riskWhy,
    kind: topRiskHaz ? String(topRiskHaz.kind || '') : 'proximity',
    name: topRiskHaz
      ? String(topRiskHaz.name || '')
          .split('/')
          .pop() || ''
      : riskWhy,
    entityId: topRiskHaz ? Number(topRiskHaz.entityId) || 0 : 0,
    sev: topRiskHaz ? Number(topRiskHaz.sev) || 1 : 1,
  };
}

export function shouldSuppressRepeatRoll(fails, insideField, now, lastRollT, movedW) {
  if (!(fails >= 2) || !insideField) return false;
  if (movedW > 40) return false;
  if (!(now - lastRollT < 4000)) return false;
  return true;
}

export function runAutoDodge(cfg) {
  if (cfg && typeof cfg === 'object') {
    Object.assign(CFG, cfg);
    if (CFG.mode === 'all') CFG.mode = 'rare';
  }
  const overlayScanOnly = CFG.scanForOverlayOnly === true;
  const skipReason = getAutoDodgeSkipReason(overlayScanOnly);
  if (skipReason) {
    _clearWalkEgress(true);
    releaseAutoDodgeLock();
    lastDecision = skipReason;
    return false;
  }
  const rawMode = CFG.mode === 'all' ? 'rare' : CFG.mode || 'boss';
  const effectiveMode = overlayScanOnly && rawMode === 'off' ? 'boss' : rawMode;

  const now = Date.now();
  const scanGate = effectiveMode === 'boss' ? SCAN_INTERVAL_MS : RARE_SCAN_INTERVAL_MS;
  if (now - lastScanAt < scanGate) return false;
  const swGap = _dodgeTickAt ? now - _dodgeTickAt : 0;
  _dodgeTickAt = now;
  lastScanAt = now;

  const player = _resolveDodgePlayerOrReset(now);
  if (!player) return false;

  if (!overlayScanOnly && _handleKingPunishmentAction(player, now)) {
    return false;
  }

  const rollQueue = evaluateRollQueueWindow(_activeRollStartMs, now);
  if (isPlayerAlreadyDodging(player) && !rollQueue.inQueueWindow) {
    lastDecision = 'already dodging';
    return false;
  }
  if (!shouldRespectHpGate(player)) {
    lastDecision = 'hp gate blocked';
    _clearWalkEgress(true);
    return false;
  }

  updateVitalsAndStallWake(player, swGap, now);

  const { hazards, enemies } = collectHazardsAndEnemies(
    player,
    now,
    parseList(CFG.allowList),
    parseList(CFG.denyList),
    effectiveMode
  );
  updateChannelThreatAndTelemetry(player, hazards, enemies, now, effectiveMode);

  if (overlayScanOnly) {
    _clearWalkEgress(true);
    lastDecision = hazards.length ? `overlay (${hazards.length} hazards)` : 'overlay (clear)';
    return false;
  }

  _updateSprintHeavyStunGuard(player, hazards, now);

  const escStall = _evaluateLiveEscapeStall(player, hazards, enemies, now);
  if (escStall.held) {
    _clearWalkEgress(true);
    lastDecision = `escape stall hold (${escStall.reason})`;
    return false;
  }

  const { atRisk, hardRisk, lethalHaz } = evaluatePlayerRiskState(player, hazards, enemies, now, effectiveMode);
  if (PANIC_EGRESS_ON && !lethalHaz && !hardRisk && _tryPanicEgress(player, now, enemies, hazards)) return false;

  if (isSoftRiskHeld(player, atRisk, hardRisk, lethalHaz, now)) return false;

  if (hazards.length === 0 && !atRisk) {
    if (BLIND_EGRESS_ON) {
      if (_tryBlindEgress(player, now, enemies, hazards)) return false;
      _blindEgressUntil = 0;
      _egActiveSince = 0;
    }
    lastDecision = 'no hazards';
    _clearWalkEgress(true);
    return false;
  }
  if (!atRisk) {
    if (_tryBouncingShotWalkEgress(player, hazards, now)) return false;
    lastDecision = 'not at risk (' + hazards.length + ' hazards)';
    _clearWalkEgress(true);
    return false;
  }

  const riskWhy = describeRiskReason(player, hazards, hardRisk, lethalHaz);
  const topRiskHaz = selectHighestPriorityRiskHazard(player, hazards, lethalHaz);
  const dotGroundRisk = isDotGroundRisk(topRiskHaz, riskWhy);

  const choice = chooseDodgeDirection(player, hazards, enemies);
  if (!choice) {
    _clearWalkEgress(true);
    return false;
  }
  lastChosenDir = choice;

  const walkOnlyRisk = _isWalkOnlyUnavoidableRisk(player, hazards, lethalHaz);
  const saveRollWalk = !walkOnlyRisk && _canSaveRollByWalkingOut(player, hazards, lethalHaz, false);
  const rollReady = now - lastDodgeAt >= (CFG.minIntervalMs ?? AUTO_DODGE_DEFAULTS.minIntervalMs);
  const { insideField, rollW } = updateFieldWalkEgress(
    player,
    hazards,
    choice,
    rollReady,
    riskWhy,
    dotGroundRisk,
    now,
    walkOnlyRisk || saveRollWalk
  );

  if (walkOnlyRisk) {
    lastDecision = 'walk-out ' + riskWhy + ' (unavoidable roll)';
    if (CFG.autoExecuteWalkEgress === true && walkEgress) executeStandaloneWalkEgress();
    return false;
  }

  if (saveRollWalk && walkEgress) {
    lastDecision = 'walk-out ' + riskWhy + ' (roll saved)';
    if (CFG.autoExecuteWalkEgress === true) executeStandaloneWalkEgress();
    return false;
  }

  if (dotGroundRisk && insideField) {
    lastDecision = 'walk-out ' + riskWhy + ' (no roll)';
    if (CFG.autoExecuteWalkEgress === true && walkEgress) executeStandaloneWalkEgress();
    return false;
  }

  if (!rollReady && !tryArmDoubleDodge(player, hazards, now)) {
    if (CFG.autoExecuteWalkEgress === true && walkEgress) executeStandaloneWalkEgress();
    return false;
  }

  if (_rollFails >= 2 && insideField) {
    const movedW = Number.isFinite(_lastRollPX)
      ? Math.hypot(player.worldX - _lastRollPX, player.worldY - _lastRollPY)
      : NaN;
    if (!shouldSuppressRepeatRoll(_rollFails, insideField, now, _lastRollT, movedW)) {
      _rollFails = 0;
    } else {
      lastDecision = 'roll suppressed (no displacement)';
      return false;
    }
  }

  const rdx = choice.dx;
  const rdy = choice.dy;
  const ok = performDodge(
    rdx,
    rdy,
    'angle=' + (((Math.atan2(rdy, rdx) * 180) / Math.PI) | 0) + ' why=' + riskWhy + (_bkrLast ? ' kite-radial' : '')
  );
  if (ok) {
    recordLastDodgeTrigger(topRiskHaz, riskWhy, now);
    const expectedRollW =
      Number.isFinite(choice.clippedTraveled) && choice.clippedTraveled > 0 ? choice.clippedTraveled * G2W : rollW;
    recordDodgeOutcome(player, hazards, rdx, rdy, expectedRollW, now);
  }
  return ok;
}

export function autoDodgeStatus() {
  return {
    lastDecision,
    hazards: lastHazards.length,
    walkEgress,
    lastEgressAt: _lastEgressAt,
    lastHpEgressAt: _lastHpEgressAt,
    rollNoMoveCount: _rollNoMoveReceipts.length,
  };
}

export function getAutoDodgeConfig() {
  return { ...CFG };
}

export function updateAutoDodgeConfig(patch) {
  if (!patch || typeof patch !== 'object') return getAutoDodgeConfig();
  CFG = { ...CFG, ...patch };
  return getAutoDodgeConfig();
}

function classifyHazardTag(h) {
  if (!h) return '';
  if (h.tag) return h.tag;
  if (h.beamStartX !== undefined) return 'BEAM';
  if (h.coneOriginX !== undefined) return 'CONE';
  if (h.kind === 'projectile') return 'PROJ';
  if (h.sev === 2 || _RX_H47.test(String(h.name || ''))) return 'DETONATE';
  if (h.innerSafeRadius > 0 || h.geometryShape === 4) return 'NOVA';
  if (h.kind === 'boss_telegraph' || h.kind === 'rare_telegraph') return 'SLAM';
  return 'HAZARD';
}

let _telemCacheKey = '';
let _telemCacheVal = null;

export function getAutoDodgeTelemetry() {
  const now = Date.now();
  const activeHazards = now - _lastHazardsAt <= 1500 ? lastHazards : [];
  const panicActive = now < _panicUntil;
  const blindEgressActive = now < _blindEgressUntil;
  const enabled = CFG.enabled !== false && CFG.mode !== 'off';
  const overlayEnabled = CFG.overlayEnabled !== false;
  const mode = CFG.mode || 'boss';
  const decision = lastDecision || 'Idle';
  const rollDist = resolveEffectiveRollDistGrid(POE2Cache.getLocalPlayer());
  const cooldownMs = CFG.minIntervalMs ?? AUTO_DODGE_DEFAULTS.minIntervalMs;
  const key = `${_lastHazardsAt}|${activeHazards.length}|${decision}|${panicActive ? 1 : 0}|${blindEgressActive ? 1 : 0}|${enabled ? 1 : 0}|${overlayEnabled ? 1 : 0}|${mode}|${lastDodgeAt}|${lastScanAt}|${_rollWallBans.length}|${_rollNoMoveReceipts.length}|${rollDist}|${cooldownMs}|${walkEgress ? 1 : 0}`;
  if (_telemCacheVal && key === _telemCacheKey) {
    return _telemCacheVal;
  }
  const cap = Math.min(activeHazards.length, 12);
  const items = new Array(cap);
  for (let i = 0; i < cap; i++) {
    const h = activeHazards[i];
    items[i] = {
      kind: h.kind || 'ground',
      tag: classifyHazardTag(h),
      name: String(h.name || '?')
        .split('/')
        .pop(),
      etaMs: Math.round(Number(h.etaMs) || 0),
      radiusU: Math.round((Number(h.radius) || 0) / G2W),
      sev: h.sev || (h.kind === 'boss_telegraph' ? 2 : 1),
    };
  }
  _telemCacheKey = key;
  _telemCacheVal = {
    enabled,
    overlayEnabled,
    mode,
    lastDecision: decision,
    hazardCount: activeHazards.length,
    hazards: items,
    walkEgress,
    lastDodgeAt,
    lastScanAt,
    rollWallBans: _rollWallBans.length,
    rollNoMoveCount: _rollNoMoveReceipts.length,
    panicActive,
    blindEgressActive,
    rollDist,
    cooldownMs,
    lastDodgeTrigger: _lastDodgeTrigger,
  };
  return _telemCacheVal;
}

export function getCatchallCcVerdict(entityId) {
  const c = _ccVerdicts.get(entityId);
  if (!c) return null;
  return { cc: c.cc, ageMs: Date.now() - c.at };
}

export function resetCatchallPromotions() {
  _hazHabit.clear();
  _selfFx.clear();
  _catchallPromoted.clear();
  _groundClassCache.clear();
  _groundEffectCompCache.clear();
  projHistory.clear();
  dodgedActions.clear();
  animCastDodged.clear();
  _animCastTrack.clear();
  movePosHistory.clear();
  _animAdv.clear();
  _ccVerdicts.clear();
  _catchallDodges.clear();
  _catchallRollAt.clear();
  _ddFp.clear();
  dllActionDodged.clear();
  _engagedBossIds.clear();
  _volatileWatchMap.clear();
  _volatileDeathMap.clear();
  _volatileArmedIds.clear();
  _deathBeaconSeenAt.clear();
  _asiniaBlastCasts.clear();
  _asiniaPlacedZones.length = 0;
  _resetWolfFogState();
  _resetStormShelterState();
  _activeHazardCirclesBuf.length = 0;
  _activeBossConesBuf.length = 0;
  _rollWallBans = [];
  _pendRoll = null;
  _rollNoMoveReceipts.length = 0;
  _blindTriggerTimes.length = 0;
  _blindHpHist.length = 0;
  _clearWalkEgress(true);
  _egActiveSince = 0;
  _egProgAt = 0;
  _egCoolUntil = 0;
  _egCycleN = 0;
  _egCycleWhy = '';
  _blindEgressUntil = 0;
  _panicUntil = 0;
  _volleyZone = null;
  _blindKillZone = null;
  _openerGuardUntil = 0;
  _openerX = 0;
  _openerY = 0;
  _openerLastAt = 0;
  lastHazards = [];
  _lastHazardsAt = 0;
  lastDodgeAt = 0;
  _lastDodgeTrigger = null;
  _activeRollStartMs = 0;
  _sprintStunState.wasSprinting = false;
  _sprintStunState.sprintEndedAt = 0;
  _sprintHeavyStunVulnerable = false;
  _sprintCancelSentAt = 0;
  _blockAbortSentAt = 0;
  lastScanAt = 0;
  _prevPassHostileNear = 0;
  _rollFails = 0;
  _lastRollPX = NaN;
  _lastRollPY = NaN;
  _lastRollT = 0;
  _dodgeTickAt = 0;
  _dodgeTickGapEwma = 100;
  _dodgeLastVitalPct = 100;
  _dodgeLastStallWakeAt = 0;
  _lifeFlaskActiveInDodge = false;
  _blockedAnimName = '';
  _blockedAnimSince = 0;
  _evadeWalkHyst.hasCommit = false;
  _evadeWalkHyst.commitAt = 0;
  _escapeStallState.attempts.length = 0;
  _escapeStallState.holdUntil = 0;
  _escapeStallState.packPinCount = 0;
  _escapeStallState.packPinAt = 0;
  _escapeStallState.rollHatchUsedAt = 0;
  _escapeStallState.slides.fromX = NaN;
  _escapeStallState.slides.fromY = NaN;
  _escapeStallState.slides.firstAt = 0;
  _escapeStallState.slides.holdUntil = 0;
  _pairedPlaybackTrack.clear();
  _lastStandaloneEgressAt = 0;
  _lastScannedEntities = null;
  blinkSkillCache = null;
  blinkLastCheck = 0;
  _satWasOn = false;
  _calmWasStripping = false;
  lastDecision = '';
  lastChosenDir = null;
  _lastDangerDrawFrame = -1;
  _wasDeadInDodge = false;
  _hasHostileBossNear = false;
  _telemCacheKey = '';
  _telemCacheVal = null;
  releaseAutoDodgeLock();
}

if (POE2Cache && typeof POE2Cache.onAreaChange === 'function') {
  POE2Cache.onAreaChange(() => {
    resetCatchallPromotions();
    releaseSxDangerForArea();
    _effectFirstSeen.clear();
    _standInPending.key = '';
    _mortarClockRegistry.reset();
    CFG.bossFightActive = false;
    CFG.bossEngaged = false;
    CFG.arenaCX = null;
    CFG.arenaCY = null;
    CFG.arenaR = null;
    CFG.arenaEnforce = false;
    CFG.goalX = null;
    CFG.goalY = null;
    CFG.interactLockHeld = false;
    CFG.holdSoftRisks = false;
    CFG.reachHoldActive = false;
  });
}

onSessionReset(() => {
  resetCatchallPromotions();
  _mortarClockRegistry.reset();
  CFG.bossFightActive = false;
  CFG.bossEngaged = false;
  CFG.arenaCX = null;
  CFG.arenaCY = null;
  CFG.arenaR = null;
  CFG.arenaEnforce = false;
});

export function noteBossEngaged(gridX, gridY, bossId = 0) {
  if (!Number.isFinite(gridX) || !Number.isFinite(gridY)) return false;
  const now = Date.now();
  const id = Number(bossId) || 0;
  if (id > 0) {
    if (_engagedBossIds.has(id)) return false;
    _engagedBossIds.add(id);
  } else {
    const wx = gridX * G2W;
    const wy = gridY * G2W;
    if (now - _openerLastAt < 8000 && dist2d(wx, wy, _openerX, _openerY) < 400) {
      return false;
    }
  }
  _openerGuardUntil = now + 2200;
  _openerLastAt = now;
  _openerX = gridX * G2W;
  _openerY = gridY * G2W;
  return true;
}

function getCachedOverlayColors() {
  const themeKey = `${PALETTE.crimson[0]}|${PALETTE.amber[0]}|${PALETTE.gold[0]}|${PALETTE.bgObsidian[0]}`;
  if (_overlayColors && _overlayColorTheme === themeKey) return _overlayColors;
  _overlayColorTheme = themeKey;
  _overlayColors = {
    crimson: colorToU32(PALETTE.crimson[0], PALETTE.crimson[1], PALETTE.crimson[2], 0.94),
    crimsonFill: colorToU32(PALETTE.crimson[0], PALETTE.crimson[1], PALETTE.crimson[2], 0.16),
    crimsonGlow: colorToU32(PALETTE.crimson[0], PALETTE.crimson[1], PALETTE.crimson[2], 0.34),
    amber: colorToU32(PALETTE.amber[0], PALETTE.amber[1], PALETTE.amber[2], 0.9),
    amberFill: colorToU32(PALETTE.amber[0], PALETTE.amber[1], PALETTE.amber[2], 0.13),
    gold: colorToU32(PALETTE.gold[0], PALETTE.gold[1], PALETTE.gold[2], 0.95),
    emerald: colorToU32(PALETTE.emerald[0], PALETTE.emerald[1], PALETTE.emerald[2], 0.92),
    emeraldFill: colorToU32(PALETTE.emerald[0], PALETTE.emerald[1], PALETTE.emerald[2], 0.14),
    pillBg: colorToU32(PALETTE.bgObsidian[0], PALETTE.bgObsidian[1], PALETTE.bgObsidian[2], 0.86),
    pillTxt: colorToU32(PALETTE.textPrimary[0], PALETTE.textPrimary[1], PALETTE.textPrimary[2], 0.98),
  };
  return _overlayColors;
}

function getViewportBounds() {
  const vp =
    typeof ImGui !== 'undefined' && typeof ImGui.getMainViewport === 'function' ? ImGui.getMainViewport() : null;
  if (vp && vp.pos && vp.size && vp.size.x > 0 && vp.size.y > 0) {
    return {
      minX: vp.pos.x - 160,
      minY: vp.pos.y - 160,
      maxX: vp.pos.x + vp.size.x + 160,
      maxY: vp.pos.y + vp.size.y + 160,
    };
  }
  return { minX: -200, minY: -200, maxX: 4200, maxY: 2600 };
}

function isPointInBounds(pt, bounds) {
  return (
    pt !== null &&
    pt !== undefined &&
    Number.isFinite(pt.x) &&
    Number.isFinite(pt.y) &&
    pt.x >= bounds.minX &&
    pt.x <= bounds.maxX &&
    pt.y >= bounds.minY &&
    pt.y <= bounds.maxY
  );
}

const _dzBatchOut = [];
const _dzBatchOutPool = [];

function projectPointsBatch(api, flatCoords) {
  if (!api || flatCoords.length < 3) return [];
  const isLive = typeof POE2Cache.getRawPOE2 === 'function' && api === POE2Cache.getRawPOE2();
  if (
    isLive &&
    typeof POE2Cache.getVerifiedProjectionMatrix === 'function' &&
    typeof POE2Cache.projectWorldToScreen === 'function' &&
    POE2Cache.getVerifiedProjectionMatrix()
  ) {
    const count = Math.floor(flatCoords.length / 3);
    while (_dzBatchOutPool.length < count) _dzBatchOutPool.push({ x: 0, y: 0, visible: false });
    _dzBatchOut.length = count;
    for (let i = 0, j = 0; j < count; i += 3, j++) {
      _dzBatchOut[j] = POE2Cache.projectWorldToScreen(
        flatCoords[i],
        flatCoords[i + 1],
        flatCoords[i + 2],
        _dzBatchOutPool[j]
      );
    }
    return _dzBatchOut;
  }
  if (typeof api.worldToScreenBatch === 'function') {
    try {
      const res = api.worldToScreenBatch(flatCoords);
      if (Array.isArray(res)) return res;
    } catch (_) {}
  }
  const out = [];
  if (typeof api.worldToScreen === 'function') {
    for (let i = 0; i < flatCoords.length; i += 3) {
      try {
        out.push(api.worldToScreen(flatCoords[i], flatCoords[i + 1], flatCoords[i + 2]));
      } catch (_) {
        out.push(null);
      }
    }
  }
  return out;
}

const _projOut = { x: 0, y: 0, visible: false };
const _dzCirclePts = [];
const _dzCirclePool = [];
const _dzQuadPts = [];
const _dzQuadPool = [
  { x: 0, y: 0 },
  { x: 0, y: 0 },
  { x: 0, y: 0 },
  { x: 0, y: 0 },
];
const _dzConePts = [];
const _dzConePool = [];
const _dzFlatBuf = [];
const _dzVecA = { x: 0, y: 0 };
const _dzVecB = { x: 0, y: 0 };

function projectCircleScreen(api, cx, cy, z, radius, segments) {
  _dzCirclePts.length = 0;
  if (!(radius > 0) || !api) return _dzCirclePts;
  const isLive = typeof POE2Cache.getRawPOE2 === 'function' && api === POE2Cache.getRawPOE2();
  if (
    isLive &&
    typeof POE2Cache.getVerifiedProjectionMatrix === 'function' &&
    typeof POE2Cache.projectWorldToScreen === 'function' &&
    POE2Cache.getVerifiedProjectionMatrix()
  ) {
    const step = TWO_PI / segments;
    for (let i = 0; i < segments; i++) {
      const a = i * step;
      const p = POE2Cache.projectWorldToScreen(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius, z, _projOut);
      if (p && p.visible !== false && Number.isFinite(p.x) && Number.isFinite(p.y)) {
        const idx = _dzCirclePts.length;
        let slot = _dzCirclePool[idx];
        if (!slot) {
          slot = { x: p.x, y: p.y };
          _dzCirclePool[idx] = slot;
        } else {
          slot.x = p.x;
          slot.y = p.y;
        }
        _dzCirclePts.push(slot);
      }
    }
    return _dzCirclePts;
  }
  if (typeof api.projectWorldCircle === 'function') {
    try {
      const pts = api.projectWorldCircle(cx, cy, z, radius, segments);
      if (Array.isArray(pts) && pts.length >= 3) {
        for (let i = 0; i < pts.length; i++) {
          const p = pts[i];
          if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) {
            const idx = _dzCirclePts.length;
            let slot = _dzCirclePool[idx];
            if (!slot) {
              slot = { x: p.x, y: p.y };
              _dzCirclePool[idx] = slot;
            } else {
              slot.x = p.x;
              slot.y = p.y;
            }
            _dzCirclePts.push(slot);
          }
        }
        return _dzCirclePts;
      }
    } catch (_) {}
  }
  _dzFlatBuf.length = 0;
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * TWO_PI;
    _dzFlatBuf.push(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius, z);
  }
  const proj = projectPointsBatch(api, _dzFlatBuf);
  for (let i = 0; i < proj.length; i++) {
    const p = proj[i];
    if (p && p.visible !== false && Number.isFinite(p.x) && Number.isFinite(p.y)) {
      const idx = _dzCirclePts.length;
      let slot = _dzCirclePool[idx];
      if (!slot) {
        slot = { x: p.x, y: p.y };
        _dzCirclePool[idx] = slot;
      } else {
        slot.x = p.x;
        slot.y = p.y;
      }
      _dzCirclePts.push(slot);
    }
  }
  return _dzCirclePts;
}

function drawProjectedRing(dl, pts, strokeCol, fillCol, thickness) {
  if (!pts || pts.length < 3) return;
  if (fillCol && typeof dl.addTriangleFilled === 'function') {
    const origin = pts[0];
    for (let i = 1; i + 1 < pts.length; i++) {
      dl.addTriangleFilled(origin, pts[i], pts[i + 1], fillCol);
    }
  }
  if (typeof dl.addLine === 'function') {
    for (let i = 0; i < pts.length; i++) {
      dl.addLine(pts[i], pts[(i + 1) % pts.length], strokeCol, thickness);
    }
  }
}

function drawHazardTagPill(dl, pt, tag, accentCol, etaMs, cols) {
  if (!pt || !tag || typeof dl.addText !== 'function') return;
  const label = etaMs > 40 && etaMs < 4000 ? `${tag} ${(etaMs / 1000).toFixed(1)}s` : tag;
  const estW = Math.max(38, label.length * 6.8 + 10);
  const h = 16;
  const x0 = Math.round(pt.x - estW * 0.5);
  const y0 = Math.round(pt.y - h * 0.5);
  _dzVecA.x = x0;
  _dzVecA.y = y0;
  _dzVecB.x = x0 + estW;
  _dzVecB.y = y0 + h;
  if (typeof dl.addRectFilled === 'function') {
    dl.addRectFilled(_dzVecA, _dzVecB, cols.pillBg, 4);
  }
  if (typeof dl.addRect === 'function') {
    dl.addRect(_dzVecA, _dzVecB, accentCol, 4, 0, 1.2);
  }
  _dzVecA.x = x0 + 5;
  _dzVecA.y = y0 + 1;
  dl.addText(label, _dzVecA, cols.pillTxt);
}

function drawBeamHazard(dl, api, h, z, vpBounds, primaryCol, fillCol, strokeW, tag, cols) {
  const hw = Math.max(35, Number(h.beamHalfWidth) || Number(h.radius) || 35);
  let bdx = Number(h.beamDirX);
  let bdy = Number(h.beamDirY);
  if (!Number.isFinite(bdx) || !Number.isFinite(bdy) || (bdx === 0 && bdy === 0)) {
    const sdx = h.beamEndX - h.beamStartX;
    const sdy = h.beamEndY - h.beamStartY;
    const slen = Math.hypot(sdx, sdy) || 1;
    bdx = sdx / slen;
    bdy = sdy / slen;
  }
  const nx = -bdy * hw;
  const ny = bdx * hw;
  _dzFlatBuf.length = 0;
  _dzFlatBuf.push(
    h.beamStartX + nx,
    h.beamStartY + ny,
    z,
    h.beamEndX + nx,
    h.beamEndY + ny,
    z,
    h.beamEndX - nx,
    h.beamEndY - ny,
    z,
    h.beamStartX - nx,
    h.beamStartY - ny,
    z,
    h.beamStartX,
    h.beamStartY,
    z,
    h.beamEndX,
    h.beamEndY,
    z,
    h.impactX,
    h.impactY,
    z
  );
  const pts = projectPointsBatch(api, _dzFlatBuf);
  _dzQuadPts.length = 0;
  let anyInVp = false;
  for (let q = 0; q < 4; q++) {
    const p = pts[q];
    if (p && p.visible !== false && Number.isFinite(p.x) && Number.isFinite(p.y)) {
      if (isPointInBounds(p, vpBounds)) anyInVp = true;
      const slot = _dzQuadPool[_dzQuadPts.length];
      slot.x = p.x;
      slot.y = p.y;
      _dzQuadPts.push(slot);
    }
  }
  if (_dzQuadPts.length === 4 && anyInVp) {
    drawProjectedRing(dl, _dzQuadPts, primaryCol, fillCol, strokeW);
  }
  const c0 = pts[4];
  const c1 = pts[5];
  if (
    c0 &&
    c1 &&
    c0.visible !== false &&
    c1.visible !== false &&
    (isPointInBounds(c0, vpBounds) || isPointInBounds(c1, vpBounds))
  ) {
    _dzVecA.x = c0.x;
    _dzVecA.y = c0.y;
    _dzVecB.x = c1.x;
    _dzVecB.y = c1.y;
    dl.addLine(_dzVecA, _dzVecB, cols.crimsonGlow, 1.8);
  }
  const mid = pts[6];
  if (mid && mid.visible !== false && isPointInBounds(mid, vpBounds)) {
    drawHazardTagPill(dl, mid, tag, primaryCol, h.etaMs || 0, cols);
  }
}

function drawConeHazard(dl, api, h, z, vpBounds, primaryCol, fillCol, strokeW, tag, cols) {
  const baseA = Math.atan2(h.coneDirY, h.coneDirX);
  const N = 16;
  _dzFlatBuf.length = 0;
  _dzFlatBuf.push(h.coneOriginX, h.coneOriginY, z);
  for (let k = 0; k <= N; k++) {
    const a = baseA - h.coneHalfAngle + 2 * h.coneHalfAngle * (k / N);
    _dzFlatBuf.push(h.coneOriginX + Math.cos(a) * h.radius, h.coneOriginY + Math.sin(a) * h.radius, z);
  }
  _dzFlatBuf.push(h.impactX, h.impactY, z);
  const pts = projectPointsBatch(api, _dzFlatBuf);
  _dzConePts.length = 0;
  let anyVisible = false;
  for (let k = 0; k <= N + 1; k++) {
    const p = pts[k];
    if (p && p.visible !== false && Number.isFinite(p.x) && Number.isFinite(p.y)) {
      if (isPointInBounds(p, vpBounds)) anyVisible = true;
      const idx = _dzConePts.length;
      let slot = _dzConePool[idx];
      if (!slot) {
        slot = { x: p.x, y: p.y };
        _dzConePool[idx] = slot;
      } else {
        slot.x = p.x;
        slot.y = p.y;
      }
      _dzConePts.push(slot);
    }
  }
  if (anyVisible && _dzConePts.length >= 3) {
    drawProjectedRing(dl, _dzConePts, primaryCol, fillCol, strokeW);
    const tagPt = pts[N + 2];
    if (tagPt && tagPt.visible !== false && isPointInBounds(tagPt, vpBounds)) {
      drawHazardTagPill(dl, tagPt, tag, primaryCol, h.etaMs || 0, cols);
    }
  }
}

function drawProjectileHazard(dl, api, h, z, vpBounds, cols) {
  const fdx = h.impactX - h.startX;
  const fdy = h.impactY - h.startY;
  const fl = Math.hypot(fdx, fdy) || 1;
  _dzFlatBuf.length = 0;
  _dzFlatBuf.push(
    h.startX,
    h.startY,
    z,
    h.impactX + (fdx / fl) * 260,
    h.impactY + (fdy / fl) * 260,
    z,
    h.impactX,
    h.impactY,
    z
  );
  const pts = projectPointsBatch(api, _dzFlatBuf);
  const pStart = pts[0];
  const pEnd = pts[1];
  const pImp = pts[2];
  if (
    pStart &&
    pEnd &&
    pStart.visible !== false &&
    pEnd.visible !== false &&
    (isPointInBounds(pStart, vpBounds) || isPointInBounds(pEnd, vpBounds))
  ) {
    _dzVecA.x = pStart.x;
    _dzVecA.y = pStart.y;
    _dzVecB.x = pEnd.x;
    _dzVecB.y = pEnd.y;
    dl.addLine(_dzVecA, _dzVecB, cols.amber, 2.0);
  }
  if (pImp && pImp.visible !== false && isPointInBounds(pImp, vpBounds)) {
    const ringPts = projectCircleScreen(api, h.impactX, h.impactY, z, Math.max(h.radius || 30, 36), 16);
    drawProjectedRing(dl, ringPts, cols.amber, cols.amberFill, 1.8);
  }
}

function drawCircleHazard(dl, api, h, z, vpBounds, isLethal, primaryCol, fillCol, strokeW, tag, cols) {
  _dzFlatBuf.length = 0;
  _dzFlatBuf.push(h.impactX, h.impactY, z);
  const centerArr = projectPointsBatch(api, _dzFlatBuf);
  const centerPt = centerArr[0];
  const ringPts = projectCircleScreen(api, h.impactX, h.impactY, z, h.radius, 24);
  let anyInVp = centerPt && centerPt.visible !== false && isPointInBounds(centerPt, vpBounds);
  if (!anyInVp) {
    for (let r = 0; r < ringPts.length; r++) {
      if (isPointInBounds(ringPts[r], vpBounds)) {
        anyInVp = true;
        break;
      }
    }
  }
  if (!anyInVp) return;

  drawProjectedRing(dl, ringPts, primaryCol, fillCol, strokeW);

  const maxDur = h.totalDurMs > 100 ? h.totalDurMs : Math.max(CFG.lookaheadMs || 500, 900);
  if (isLethal && h.etaMs > 0 && h.etaMs < maxDur) {
    const frac = Math.max(0.12, Math.min(0.96, 1 - h.etaMs / maxDur));
    const progPts = projectCircleScreen(api, h.impactX, h.impactY, z, h.radius * frac, 20);
    drawProjectedRing(dl, progPts, cols.gold, 0, 2.2);
  } else if (isLethal && h.radius > 20) {
    const glowPts = projectCircleScreen(api, h.impactX, h.impactY, z, h.radius - 10, 20);
    drawProjectedRing(dl, glowPts, cols.crimsonGlow, 0, 2.6);
  }

  if (h.innerSafeRadius > 0 && h.innerSafeRadius < h.radius) {
    const safePts = projectCircleScreen(api, h.impactX, h.impactY, z, h.innerSafeRadius, 20);
    drawProjectedRing(dl, safePts, cols.emerald, cols.emeraldFill, 2.0);
  }

  if (centerPt && centerPt.visible !== false && isPointInBounds(centerPt, vpBounds)) {
    drawHazardTagPill(dl, centerPt, tag, primaryCol, h.etaMs || 0, cols);
  }
}

function drawEscapeVectorArrow(dl, api, player, z, vpBounds, now, cols) {
  const escDir = walkEgress || (now - lastDodgeAt < 1200 ? lastChosenDir : null);
  if (!escDir || !player || !Number.isFinite(player.worldX) || !Number.isFinite(player.worldY)) return;
  const rollW = resolveEffectiveRollDistGrid(player) * G2W;
  _dzFlatBuf.length = 0;
  _dzFlatBuf.push(
    player.worldX,
    player.worldY,
    z,
    player.worldX + escDir.dx * rollW,
    player.worldY + escDir.dy * rollW,
    z
  );
  const pts = projectPointsBatch(api, _dzFlatBuf);
  const p0 = pts[0];
  const p1 = pts[1];
  if (
    !p0 ||
    !p1 ||
    p0.visible === false ||
    p1.visible === false ||
    (!isPointInBounds(p0, vpBounds) && !isPointInBounds(p1, vpBounds))
  ) {
    return;
  }
  const arrowCol = walkEgress ? cols.gold : cols.emerald;
  _dzVecA.x = p0.x;
  _dzVecA.y = p0.y;
  _dzVecB.x = p1.x;
  _dzVecB.y = p1.y;
  dl.addLine(_dzVecA, _dzVecB, arrowCol, 2.6);
  const sdx = p1.x - p0.x;
  const sdy = p1.y - p0.y;
  if (Math.hypot(sdx, sdy) > 10) {
    const ang = Math.atan2(sdy, sdx);
    const wingLen = 10;
    _dzVecA.x = p1.x;
    _dzVecA.y = p1.y;
    _dzVecB.x = p1.x - Math.cos(ang - 0.5) * wingLen;
    _dzVecB.y = p1.y - Math.sin(ang - 0.5) * wingLen;
    dl.addLine(_dzVecA, _dzVecB, arrowCol, 2.4);
    _dzVecB.x = p1.x - Math.cos(ang + 0.5) * wingLen;
    _dzVecB.y = p1.y - Math.sin(ang + 0.5) * wingLen;
    dl.addLine(_dzVecA, _dzVecB, arrowCol, 2.4);
  }
}

export function drawDangerZones(playerWorldZ) {
  if (CFG.overlayEnabled === false || POE2Cache.inLoadingTransition) return;
  const curFrame = POE2Cache.frameNumber || 0;
  if (curFrame > 0 && _lastDangerDrawFrame === curFrame) return;
  const now = Date.now();
  if (now - _lastHazardsAt > 1500) return;

  let dl;
  try {
    dl =
      (typeof ImGui.getBackgroundDrawList === 'function' && ImGui.getBackgroundDrawList()) ||
      (typeof ImGui.getForegroundDrawList === 'function' && ImGui.getForegroundDrawList());
  } catch (_) {
    return;
  }
  if (!dl || !lastHazards || !lastHazards.length) return;
  _lastDangerDrawFrame = curFrame;

  const api = POE2Cache.getRawPOE2();
  if (!api || !isInGameMemorySafe(api)) return;
  const vpBounds = getViewportBounds();
  const cols = getCachedOverlayColors();
  const player = POE2Cache.getLocalPlayer();
  const z = Number.isFinite(playerWorldZ) ? playerWorldZ : Number(player?.worldZ) || 0;

  for (let i = 0; i < lastHazards.length; i++) {
    const h = lastHazards[i];
    if (!h) continue;
    try {
      const isLethal =
        h.sev === 2 || h.kind === 'boss_telegraph' || h.kind === 'sekhema_trap' || h.kind === 'chaos_hazard';
      const primaryCol = isLethal ? cols.crimson : cols.amber;
      const fillCol = isLethal ? cols.crimsonFill : cols.amberFill;
      const strokeW = isLethal ? 2.4 : 1.8;
      const tag = classifyHazardTag(h);

      if (h.beamStartX !== undefined && h.beamEndX !== undefined) {
        drawBeamHazard(dl, api, h, z, vpBounds, primaryCol, fillCol, strokeW, tag, cols);
      } else if (h.coneOriginX !== undefined) {
        drawConeHazard(dl, api, h, z, vpBounds, primaryCol, fillCol, strokeW, tag, cols);
      } else if (h.kind === 'projectile' && h.startX !== undefined && h.startY !== undefined) {
        drawProjectileHazard(dl, api, h, z, vpBounds, cols);
      } else {
        drawCircleHazard(dl, api, h, z, vpBounds, isLethal, primaryCol, fillCol, strokeW, tag, cols);
      }
    } catch (_) {}
  }

  try {
    drawEscapeVectorArrow(dl, api, player, z, vpBounds, now, cols);
  } catch (_) {}
}
