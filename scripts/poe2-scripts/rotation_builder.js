import { POE2Cache, isPassiveBoneWallEntity, isEncounterDaemonEntity } from './poe2_cache.js';
import { coerceScalarToDefaultType } from './Settings.js';
import {
  buildTargetPacket as pktBuildTargetPacket,
  buildSelfPacket as pktBuildSelfPacket,
  buildDirectionalPacket as pktBuildDirectionalPacket,
  buildContinuationPacket as pktBuildContinuationPacket,
  buildMoveHeadingPacket,
  buildStopMovementPacket,
  buildStopActionPacket,
  normalizeSkillBytes,
  sendPacketSafe,
  isValidServerEntityId,
} from './core/packets.js';
import {
  OFFSETS,
  r64,
  isUserPtr,
  isInGameMemorySafe,
  readActorBuildupBars,
  readActorChannelState,
  readActorFreezeBuildup,
  readAnimationStage,
  isUsableCorpse,
} from './core/offsets.js';
import { createSafeStore, deepClone } from './core/safe_store.js';
import { isEmbeddedWindowMode, onSessionReset } from './core/unified_menu_host.js';
import { POE2_STAT_IDS } from './generated/poe2_stat_ids.js';
import { readCombatStat } from './core/action_queue_model.js';
import { computeCooldownWallClock } from './core/weakaura_hud.js';
import { createComboLedger } from './core/combat_predictors.js';
import { targetSetAside } from './core/combat/target_set_aside.js';
import { inferBuildArchetype } from './core/combat/range_bands.js';
import {
  WHY,
  liveHostileReason,
  findLiveHostile,
  isOffensiveStep,
  createStepReasonTracker,
  createChargeCooldownTracker,
} from './core/combat/hostile_gate.js';
import {
  computeEffectiveVitals,
  matchesBuffCondition,
  hasFreezeImmunityBuff,
  hasFreezeImmunityStat,
} from './core/trigger_engine.js';
import { hasCursorItem } from './inventory.js';
import { searchBuffCatalog, lookupBuffInfo } from './generated/poe2_buff_catalog.js';
import {
  PALETTE,
  escImGui,
  rawDrawText,
  colorToU32,
  getCachedMV,
  getEffectiveAvailWidth,
  withChild,
  withCard,
  withAccordion,
  sectionHeader,
  statusBadge,
  segmentedTabs,
  uiToggle,
  uiSliderInt,
  uiSliderFloat,
  uiSearchBox,
  uiTextInput,
  uiButton,
  uiConfirmButton,
  safeInvisibleButton,
  safeDummy,
  uiChipGroup,
  uiPresetStrip,
  uiHelpMarker,
  uiEmptyState,
  uiExpertToggle,
  isExpertMode,
  drawCircularGraduation,
  keyBadge,
  gradientDivider,
  settingsRow,
  uiWrappedText,
} from './core/imgui_theme.js';

const _RX_H0 = /Player$/i;
const _RX_H1 = /([a-z])([A-Z])/g;
const _RX_H2 = /[_-]+/g;
const _RX_H3 = /\s+/g;
const _RX_H4 = /\bsnipe\b/i;
const _RX_H5 = /[^a-z0-9]+/g;
const _RX_H6 = /spell|curse|nova|spark|arc|fireball|comet|frostbolt|essence|contagion/i;
const _RX_H7 = /^[\x20-\x7E]+$/;
const _RX_H8 = /[A-Za-z]/;

const G2W = 250.0 / 23.0;
const ROTATIONS_FILE = 'rotations_v2.json';
const GLOBAL_MIN_CAST_GAP_MS = 250;
export const DEFAULT_CAST_GAP_MS = 110;
const CONSUMED_CORPSE_TTL_MS = 8000;

const STALL_WAKE_ON = true;
const STALL_WAKE_GAP_MS = 600;
const STALL_WAKE_HOLD_MS = 1500;
const STALL_WAKE_HP_FRAC = 0.9;
const STALL_WAKE_MIN_HP_DROP_PCT = 10;
const STALL_WAKE_COOLDOWN_MS = 3000;

const CHANNEL_THREAT_INTERRUPT_ON = true;
const CHANNEL_THREAT_R = 35;
const CHANNEL_THREAT_FRESH_MS = 250;
const _CHANNEL_STALE_MS = 5000;
const _CHANNEL_TIMEOUT_CAP_MS = 3000;
const _CHANNEL_TIMEOUT_DEFAULT_MS = 1700;
const _CHANNEL_TIMEOUT_JITTER_MS = 100;

export const SKILL_RENAME_MIGRATION_MAP = Object.freeze({
  'mirage archer': 'Projected Mirage',
  blink: 'Sand Blink',
  electromagnetism: 'Shocking Rift',
  'cold snap': 'Snap',
  'charge infusion': 'Charge Regulation',
  'chaotic infusion': 'Chaotic Surge',
  'flame effigy': 'Burning Effigy',
  'poisonous concoction': 'Acidic Concoction',
  'infuse weapon': 'Elemental Surge',
  'abyssal living bomb': 'Untether',
  'sigil of life': 'Rite of Restoration',
  'encased in jade': 'Encase in Jade',
  'shield block': 'Raise Shield',
  'corpse cloud': 'Decompose',
});

const SWAPPED_SKILL_ALIASES = Object.freeze({
  'galvanic shards': ['Shockburst Shards', 'Galvanic Rounds'],
  'shockburst rounds': ['Galvanic Rounds', 'Shockburst Shards'],
  'artillery ballista': ['Siege Ballista', 'Artillery Ballista'],
  'ripwire ballista': ['Artillery Ballista', 'Siege Ballista'],
});

const TARGET_MODES = [
  { id: 'target', label: 'Target', desc: 'Attack the auto-attack target (alive)' },
  { id: 'dead_target', label: 'Corpse', desc: 'Target nearest usable corpse' },
  { id: 'cursor_target', label: 'Cursor Tgt', desc: 'Target alive hostile nearest to cursor' },
  { id: 'dead_cursor_target', label: 'Cursor Corpse', desc: 'Target usable corpse nearest to cursor' },
  { id: 'self', label: 'Self', desc: 'Cast on self (no target ID)' },
  { id: 'direction', label: 'Direction', desc: 'Cast in a fixed direction (angle + distance)' },
  { id: 'cursor', label: 'Cursor Pos', desc: 'Cast at exact cursor ground position' },
];

const CONDITION_TYPES = [
  { id: 'always', label: 'Always (no condition)', unit: 'none' },
  { id: 'distance', label: 'Distance to target', unit: 'units' },
  { id: 'monster_health_pct', label: 'Monster Health %', unit: '%' },
  { id: 'monster_max_health', label: 'Monster Max HP', unit: 'hp' },
  { id: 'monster_current_health', label: 'Monster Current HP', unit: 'hp' },
  { id: 'monster_rarity', label: 'Monster Rarity', unit: 'rarity' },
  { id: 'monster_has_buff', label: 'Monster has buff', unit: 'buff_name' },
  { id: 'monster_missing_buff', label: 'Monster missing buff', unit: 'buff_name' },
  { id: 'monster_debuff_time_left', label: 'Monster debuff time left (sec)', unit: 'buff_time' },
  { id: 'player_health', label: 'Player Health %', unit: '%' },
  { id: 'player_mana', label: 'Player Mana', unit: 'points' },
  { id: 'player_mana_pct', label: 'Player Mana %', unit: '%' },
  { id: 'player_es', label: 'Player ES %', unit: '%' },
  { id: 'player_spirit_pct', label: 'Player Spirit %', unit: '%' },
  { id: 'player_rage', label: 'Player Rage', unit: 'points' },
  { id: 'player_rage_pct', label: 'Player Rage %', unit: '%' },
  { id: 'player_power_charges', label: 'Player Power Charges', unit: 'count' },
  { id: 'player_frenzy_charges', label: 'Player Frenzy Charges', unit: 'count' },
  { id: 'player_endurance_charges', label: 'Player Endurance Charges', unit: 'count' },
  { id: 'player_combo_stacks', label: 'Player Combo Stacks (Tempest Bell / Culmination)', unit: 'count' },
  { id: 'player_has_buff', label: 'Player has buff', unit: 'buff_name' },
  { id: 'player_missing_buff', label: 'Player missing buff', unit: 'buff_name' },
  { id: 'player_buff_stacks', label: 'Player buff stacks (name)', unit: 'buff_stacks' },
  { id: 'player_buff_time_left', label: 'Player buff time left (sec)', unit: 'buff_time' },
  { id: 'player_shapeshift_form', label: 'Player shapeshift form is', unit: 'buff_name' },
  { id: 'player_not_shapeshift_form', label: 'Player shapeshift form is NOT', unit: 'buff_name' },
  { id: 'player_weapon_set', label: 'Player active Weapon Set (1 or 2)', unit: 'count' },
  { id: 'crossbow_ammo_loaded', label: 'Crossbow ammo loaded is (name)', unit: 'buff_name' },
  { id: 'crossbow_ammo_not_loaded', label: 'Crossbow ammo loaded is NOT (name)', unit: 'buff_name' },
  { id: 'crossbow_bolts', label: 'Crossbow bolts left (loaded ammo)', unit: 'count' },
  { id: 'monster_cullable', label: 'Monster is cullable', unit: 'bool' },
  { id: 'monster_stunnable', label: 'Monster is stunnable (stagger)', unit: 'bool' },
  { id: 'monster_freeze_buildup_pct', label: 'Monster Freeze buildup % (100=Frozen)', unit: '%' },
  { id: 'monster_primed_for_freeze', label: 'Monster is Primed for Freeze (>=80%)', unit: 'bool' },
  { id: 'cast_interval_ms', label: 'Cast interval (min ms between casts)', unit: 'ms' },
  { id: 'nearby_monster_count', label: 'Nearby monster count (radius)', unit: 'count' },
  { id: 'nearby_deployable_count', label: 'Nearby deployable count (by path, radius)', unit: 'count' },
  { id: 'perfectWindow', label: 'Perfect Window release (channelled - Snipe)', unit: 'none' },
];

const CONDITION_PRESETS = [
  {
    id: 'boss_only',
    label: 'Boss Only',
    tone: 'gold',
    desc: 'Only cast on Unique bosses (monster_rarity >= 3)',
    cond: { type: 'monster_rarity', operator: '>=', value: 3, stringValue: '' },
  },
  {
    id: 'refresh_buff_15',
    label: 'Refresh Buff <1.5s',
    tone: 'emerald',
    desc: 'Pre-refresh a timed player buff before it expires (or cast when missing)',
    cond: { type: 'player_buff_time_left', operator: '<', value: 1.5, stringValue: 'charged_staff_stack' },
  },
  {
    id: 'refresh_curse_20',
    label: 'Refresh Curse <2.0s',
    tone: 'violet',
    desc: 'Pre-refresh a curse/mark/exposure debuff on target before it drops',
    cond: { type: 'monster_debuff_time_left', operator: '<', value: 2.0, stringValue: 'curse' },
  },
  {
    id: 'pack_4',
    label: 'Pack >= 4',
    tone: 'cyan',
    desc: 'Only cast when 4+ monsters are within 40u',
    cond: { type: 'nearby_monster_count', operator: '>=', value: 4, radius: 40, stringValue: '' },
  },
  {
    id: 'missing_buff',
    label: 'Missing Buff',
    tone: 'emerald',
    desc: 'Cast when a required player buff is missing (edit buff name below)',
    cond: { type: 'player_missing_buff', operator: '==', value: 0, stringValue: 'arcane_surge' },
  },
  {
    id: 'low_life',
    label: 'Low Life',
    tone: 'crimson',
    desc: 'Cast when player guarded Health % <= 50%',
    cond: { type: 'player_health', operator: '<=', value: 50, stringValue: '' },
  },
  {
    id: 'ammo_empty',
    label: 'Ammo Empty',
    tone: 'amber',
    desc: 'Cast reload/bolt skill when crossbow bolts <= 0',
    cond: { type: 'crossbow_bolts', operator: '<=', value: 0, stringValue: '' },
  },
  {
    id: 'parried_target',
    label: 'Parried Tgt',
    tone: 'cyan',
    desc: 'PoE2 1.0 Huntress payoff: cast when target has parried debuff',
    cond: { type: 'monster_has_buff', operator: '==', value: 0, stringValue: 'parried' },
  },
  {
    id: 'heavy_stunned',
    label: 'Heavy Stun',
    tone: 'gold',
    desc: 'PoE2 1.0 Boneshatter / slam payoff: cast when target has stun_display_buff',
    cond: { type: 'monster_has_buff', operator: '==', value: 0, stringValue: 'stun_display_buff' },
  },
  {
    id: 'in_shapeshift',
    label: 'Shapeshifted',
    tone: 'violet',
    desc: 'PoE2 1.0 Druid / Infernalist: cast only while shifted (bear/wolf/wyvern/demon)',
    cond: { type: 'player_shapeshift_form', operator: '==', value: 0, stringValue: 'any_shifted' },
  },
  {
    id: 'primed_freeze',
    label: 'Primed Frz',
    tone: 'cyan',
    desc: 'PoE2 1.0 Cold payoff: cast when target Freeze buildup >= 80% or Frozen',
    cond: { type: 'monster_freeze_buildup_pct', operator: '>=', value: 80, stringValue: '' },
  },
  {
    id: 'ws2_only',
    label: 'WS 2 Only',
    tone: 'amber',
    desc: 'PoE2 1.0 Dual Weapon Set: cast only when Weapon Set 2 is active',
    cond: { type: 'player_weapon_set', operator: '==', value: 2, stringValue: '' },
  },
];

const RARITY_LABELS = ['Normal', 'Magic', 'Rare', 'Unique'];
const OPERATORS = ['>', '<', '>=', '<=', '==', '!='];

const DIRECTION_PRESETS = [
  { angle: 0, label: 'E' },
  { angle: 45, label: 'NE' },
  { angle: 90, label: 'N' },
  { angle: 135, label: 'NW' },
  { angle: 180, label: 'W' },
  { angle: 225, label: 'SW' },
  { angle: 270, label: 'S' },
  { angle: 315, label: 'SE' },
];

const TEST_MODE_CHIPS = [
  { id: '0', label: 'Target' },
  { id: '1', label: 'Corpse' },
  { id: '2', label: 'Cursor Tgt' },
  { id: '3', label: 'Cursor Corpse' },
  { id: '4', label: 'Self' },
  { id: '5', label: 'Direction' },
];

const _RB_OP_CHIPS = OPERATORS.map((op, idx) => ({ id: String(idx), label: op }));
const _RB_RARITY_CHIPS = RARITY_LABELS.map((lbl, r) => ({ id: String(r), label: lbl }));
const _RB_STUDIO_TABS = [
  { label: 'Pipeline', badge: 0 },
  { label: 'Add Skill' },
  { label: 'Profiles' },
  { label: 'Sandbox' },
];
const _RB_PIPE_WS_CHIPS = [
  { id: 'all', label: 'All', badge: 0, tone: 'gold' },
  { id: 'ws1', label: 'WS I', badge: 0, tone: 'gold' },
  { id: 'ws2', label: 'WS II', badge: 0, tone: 'info' },
];
const _RB_AUTOFLOW_PROFILE_CHIPS = [
  {
    id: 'balanced',
    label: 'Balanced',
    tone: 'emerald',
    tooltip: 'Marks & nukes on Rare/Boss, primers & buffs on cadence, continuous clear & fallback',
  },
  {
    id: 'speed_clear',
    label: 'Speed Clear',
    tone: 'cyan',
    tooltip: 'Fastest pack clearing: saves marks for Unique bosses and prioritizes primary AoE clear',
  },
  {
    id: 'boss_melter',
    label: 'Boss Melter',
    tone: 'gold',
    tooltip: 'Aggressive debuffs, warcries, totems & burst nukes on every pack and boss',
  },
];

const AF_SKIP_NONCOMBAT_RX =
  /^(?:move|player\s*move|interact|portal|town\s*portal|inspect|identify|default\s*walk|sprint|raise\s*shield|active\s*block|parry|tame\s*beast|bind\s*spectre|raise\s*spectre|summon\s*infernal\s*hound|skeletal\s+(?:warrior|arsonist|sniper|cleric|reaver|brute|frost\s*mage|storm\s*mage)|empty_action)$/i;
const AF_SKIP_RESERVATION_RX =
  /(?:^|[\s_/-])(?:herald\s+of|blasphemy|cast\s+on|cast\s+when|archmage|grim\s+feast|wind\s+dancer|ghost\s+dance|combat\s+frenzy|lingering\s+illusion|withering\s+presence|raging\s+spirits|scavenged\s+plating|time\s+of\s+need|overwhelming\s+presence|berserk|alchemist'?s\s+boon|attrition|magma\s+barrier|arctic\s+armour|tempest\s+shield|vitality|clarity|precision|cannibalism|herbalism|petrified\s+blood|demon\s+form|bear\s+form|wolf\s+form|wyvern\s+form|shapeshift|blink|sand\s+blink)(?:$|[\s_/-])|(?:^meta|reservation|blasphemy|_ammo$|ammoplayer$|\bammo\b)/i;
const AF_MOBILITY_RX =
  /\b(?:escape\s*shot|disengage|wave\s+of\s+frost|frozen\s+locus|wing\s+blast|cross\s+slash|leap\s+slam|shield\s+charge|vaulting\s+impact|thunderous\s+leap)\b/i;
const AF_GUARD_RX =
  /\b(?:convalescence|rite\s+of\s+restoration|sigil\s+of\s+life|encase\s+in\s+jade|bone\s+armour|molten\s+shell|steelskin|immortal\s+call|arcane\s+cloak|time\s+freeze)\b/i;
const AF_DEBUFF_RX =
  /\b(?:mark|flammability|conductivity|hypothermia|elemental\s+weakness|despair|enfeeble|temporal\s+chains|vulnerability|curse)\b/i;
const AF_PRIMER_RX =
  /\b(?:lightning\s+rod|frost\s+bomb|solar\s+orb|orb\s+of\s+storms|flame\s+wall|contagion|gas\s+arrow|vine\s+arrow|oil\s+grenade|voltaic\s+grenade|gas\s+grenade|flash\s+grenade|freezing\s+salvo|stormcaller\s+arrow|electrocuting\s+arrow|explosive\s+spear)\b/i;
const AF_BUFF_RX =
  /\b(?:infernal\s+cry|seismic\s+cry|ancestral\s+cry|fortifying\s+cry|arctic\s+howl|warcry|barrage|charged\s+staff|mana\s+tempest|sigil\s+of\s+power|blood\s+rage|unbound\s+avatar|elemental\s+surge|chaotic\s+surge|pain\s+offering|soul\s+offering|bone\s+offering)\b/i;
const AF_CORPSE_RX = /\b(?:detonate\s+dead|profane\s+ritual|unearth|decompose|corpse\s+cloud|raise\s+zombie)\b/i;
const AF_TOTEM_RX = /\b(?:ballista|totem|dark\s+effigy|burning\s+effigy|flame\s+effigy|mortar\s+cannon)\b/i;
const AF_STUN_PAYOFF_RX = /\b(?:boneshatter|crushing\s+blow)\b/i;
const AF_FREEZE_PAYOFF_RX = /^(?:snap|cold\s+snap)$/i;
const AF_COMBO_PAYOFF_RX = /\b(?:tempest\s+bell)\b/i;
const AF_BOSS_NUKE_RX =
  /\b(?:hammer\s+of\s+the\s+gods|supercharged\s+slam|sunder|comet|meteor|plasma\s+blast|snipe|perfect\s+strike|spiral\s+volley|falling\s+thunder|flameblast|hexblast|conductive\s+runes)\b/i;
const AF_AOE_PAYOFF_RX =
  /\b(?:rain\s+of\s+arrows|firestorm|eye\s+of\s+winter|explosive\s+grenade|cluster\s+grenade|whirling\s+assault|command[:\s])/i;
const AF_BASIC_RX =
  /^(?:bow\s*shot|crossbow\s*shot|mace\s*strike|quarterstaff\s*strike|spear\s*(?:stab|throw)|wand\s*shot|firebolt|chaos\s*bolt|freezing\s*shards|power\s*siphon|bone\s*blast|unarmed\s*strike|basic\s*attack|melee|default\s*attack)$/i;

const AF_ROLE_META = Object.freeze({
  guard: { tier: 10, label: 'GUARD', tone: 'emerald' },
  debuff: { tier: 20, label: 'MARK/CURSE', tone: 'violet' },
  primer: { tier: 25, label: 'PRIMER', tone: 'cyan' },
  buff: { tier: 30, label: 'BUFF', tone: 'gold' },
  corpse: { tier: 40, label: 'CORPSE', tone: 'amber' },
  totem: { tier: 50, label: 'TOTEM', tone: 'info' },
  payoff: { tier: 60, label: 'PAYOFF', tone: 'crimson' },
  clear: { tier: 70, label: 'CLEAR', tone: 'ok' },
  mobility: { tier: 75, label: 'MOBILITY', tone: 'muted' },
  basic: { tier: 80, label: 'BASIC', tone: 'muted' },
});

const DEPLOYABLE_ALIASES = Object.freeze({
  orbofstorms: 'OrbOfStorms',
  sigilofpower: 'CircleOfPower',
  mortarcannon: 'GrenadeTotem',
  whirlingslash: 'SandstormSwipeStorm',
  vinearrow: 'VineArrow',
  darkeffigy: 'DarkEffigy',
  tempestbell: 'TempestBell',
  frostbomb: 'FrostBomb',
  flamewall: 'FlameWall',
  solarorb: 'SolarOrb',
  ballista: 'Ballista',
  totem: 'Totem',
});

const TARGET_INVULN_BUFF_RX =
  /(?:^|[/_])(?:invulnerable|immune_to_damage|divine_shrine|phase_immune|abyss_lightless_well_immune|shrine_godmode|cannot_be_damaged)(?:$|[/_])/i;
const BUFF_POSITIVE_EXCLUDE_RX = /(?:^|[_/])(?:was_just_|immun|prevent|detection|avoid_)/i;
const NEEDLE_ALLOWS_META_RX = /(?:immun|was_just_|prevent|detection|avoid_)/i;

let rotations = [];
let _rotationsLoaded = false;
let currentRotationName = 'default';
let availableRotations = [];

let _autoFlowConfig = {
  enabled: true,
  profile: 'balanced',
  preferActiveWeaponSet: true,
  excluded: Object.create(null),
  included: Object.create(null),
};
let _autoFlowCacheSig = '';
let _autoFlowSkillsRef = null;
let _autoFlowWsRef = -1;
let _autoFlowCacheResult = {
  profile: 'balanced',
  steps: [],
  detected: [],
  skippedCount: 0,
  summary: '',
};

let activeSubTab = 0;
let pipelineSearchText = '';
let pipelineWsFilter = 'all';
let addSkillWsFilter = 'all';
let condSearchText = '';
let rotationNameText = 'default';

let editingIndex = -1;
let editChannelTimeoutVal = _CHANNEL_TIMEOUT_DEFAULT_MS;
let editChannelBuffText = '';
let editChannelTimeoutSkillIdx = -1;

let entitySkillsRangeVal = 500;
let _entitySkillsCacheAt = 0;
let _entitySkillsCache = [];

let searchSkillText = '';
let manualSkillNameText = 'New Skill';
let manualPacketText = '86 06 00 40';
let selectedActiveSkill = -1;
let selectedTargetMode = 0;
let directionAngleVal = 0;
let directionDistanceVal = 200;
let addChanneledVal = false;
let addChannelUntilBuffText = '';
let addChannelTimeoutVal = _CHANNEL_TIMEOUT_DEFAULT_MS;

let testSkillIndex = -1;
let testTargetModeVal = 0;
let testDirectionVal = 0;
let testDistanceVal = 200;
let testChanneledVal = false;
let testUseCursorVal = false;

let selectedConditionType = 0;
let selectedOperator = 0;
let conditionValueNum = 0;
let conditionStringText = '';
let conditionRadiusNum = 30;

const _lastCastAt = Object.create(null);
let _lastCastFrame = -1;
let _lastGlobalCastAt = 0;
const _consumedCorpseIds = new Map();

let _rotTickAt = 0;
let _rotTickGapEwma = 50;
let _rotLastVitalPct = 100;
let _rotLastStallWakeAt = 0;
let _rotStallHoldUntil = 0;
let _rotStallLogAt = 0;
let _rotStallWakeFrame = -1;
let _lastNoFireReason = '';
const _stepWhyLogAt = new Array(32).fill(0);
const _stepWhy = createStepReasonTracker(32, (idx, name, code) => {
  if (code === WHY.CAST || code === WHY.INTERVAL || code === WHY.COOLDOWN || code === WHY.CHARGES) return;
  const now = Date.now();
  if (now - _stepWhyLogAt[idx] < 2000) return;
  _stepWhyLogAt[idx] = now;
  console.log(`[Rotation] step ${idx + 1} ${name}: why-not=${code}`);
});
const _chargeCd = createChargeCooldownTracker(64);
const CHANNEL_REPRESS_MAX = 3;
const CHANNEL_REPRESS_WINDOW_MS = 5000;
let _channelRepressCount = 0;
let _channelRepressWindowAt = 0;

let _buffAcQuery = null;
let _buffAcHits = [];

const DODGE_ROLL_SKILL_NAME_RX = /^dodge[\s_]*roll(?:player)?$/i;
let _dodgeRollSkipLogged = false;

export function isBuiltInDodgeRollSkill(skill, packetBytes = null) {
  const pb = Array.isArray(packetBytes) ? packetBytes : Array.isArray(skill?.packetBytes) ? skill.packetBytes : null;
  if (pb && pb.length >= 4) {
    if ((pb[0] & 0xff) === 0x80 && (pb[1] & 0xff) === 0x00 && (pb[2] & 0xff) === 0x00 && (pb[3] & 0xfe) === 0x40) {
      return true;
    }
  }
  if (!skill || typeof skill !== 'object') return false;
  const fields = [skill.skillName, skill.resolvedName, skill.grantedEffect, skill.name];
  for (let i = 0; i < fields.length; i++) {
    const raw = typeof fields[i] === 'string' ? fields[i].trim() : '';
    if (raw && DODGE_ROLL_SKILL_NAME_RX.test(raw)) return true;
  }
  return false;
}

function shouldSkipBuiltInDodgeRoll(skill, packetBytes) {
  if (!skill || skill.allowDodgeRollInRotation === true) return false;
  if (!isBuiltInDodgeRollSkill(skill, packetBytes)) return false;
  if (!_dodgeRollSkipLogged) {
    _dodgeRollSkipLogged = true;
    console.warn('[Rotation] Skipping innate DodgeRoll step in rotation (prevents nonstop dodge rolling)');
  }
  return true;
}

let _activeChannel = null;
let _activeSkillsCache = null;
let _activeSkillsCacheFrame = -1;
let _nativeSkillsCache = null;
let _nativeSkillsCacheFrame = -1;
const _skillLookupCache = new Map();
let _skillLookupCacheFrame = -1;
let _skillSlotIndexFrame = -1;
let _skillSlotIndexSrc = null;
let _adaptSig = '';
const _NO_SKILLS = Object.freeze([]);
let _adaptOut = null;
let _skillSlotIndexCount = -1;
const _skillSlotNames = new Map();
const _skillMinionSlots = new Set();
let _cooldownsCache = null;
let _cooldownsCacheFrame = -1;

let _nearbyMonsCacheFrame = -1;
let _nearbyMonsCache = [];
let _nearbyDepsCacheFrame = -1;
let _nearbyDepsCache = [];

const rotationStore = createSafeStore({
  path: ROTATIONS_FILE,
  defaults: { default: [] },
  debounceMs: 500,
  validate: (v) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
    for (const key of Object.keys(v)) {
      const list = v[key];
      if (!Array.isArray(list)) continue;
      for (const sk of list) {
        if (sk && typeof sk === 'object' && 'enabled' in sk) sk.enabled = coerceScalarToDefaultType(sk.enabled, true);
      }
    }
    return v;
  },
});

function _publishChannelHold(untilMs) {
  try {
    POE2Cache.channelHoldActive = untilMs > 0;
    POE2Cache.channelHoldUntil = untilMs || 0;
  } catch (_) {}
}

const _rotationComboLedger = createComboLedger(4);

export function getRotationComboLedger() {
  return _rotationComboLedger;
}

const _lastRotationCastMeta = {
  skillName: '',
  skillKind: '',
  useTimeMs: 0,
  isSpell: false,
  isChannel: false,
  castAt: 0,
  targetId: 0,
};

export function getLastRotationCastMeta() {
  return _lastRotationCastMeta;
}

function resetPerMapTransientState() {
  _consumedCorpseIds.clear();
  _lastRotationCastMeta.skillName = '';
  _lastRotationCastMeta.skillKind = '';
  _lastRotationCastMeta.useTimeMs = 0;
  _lastRotationCastMeta.isSpell = false;
  _lastRotationCastMeta.isChannel = false;
  _lastRotationCastMeta.castAt = 0;
  _lastRotationCastMeta.targetId = 0;
  if (_activeChannel) {
    try {
      sendStopAction();
    } catch (_) {}
    _activeChannel = null;
  }
  _publishChannelHold(0);
  _activeSkillsCache = null;
  _activeSkillsCacheFrame = -1;
  _nativeSkillsCache = null;
  _nativeSkillsCacheFrame = -1;
  _adaptSig = '';
  _adaptOut = null;
  _skillSlotIndexSrc = null;
  _cooldownsCache = null;
  _cooldownsCacheFrame = -1;
  _skillLookupCache.clear();
  _skillLookupCacheFrame = -1;
  _skillSlotIndexFrame = -1;
  _nearbyMonsCache = [];
  _nearbyMonsCacheFrame = -1;
  _nearbyDepsCache = [];
  _nearbyDepsCacheFrame = -1;
  _entitySkillsCache = [];
  _entitySkillsCacheAt = 0;
  _buffAcQuery = null;
  _buffAcHits = [];
  _lastCastFrame = -1;
  _lastGlobalCastAt = 0;
  _rotStallHoldUntil = 0;
  _rotStallWakeFrame = -1;
  _rotTickAt = 0;
  _rotTickGapEwma = 50;
  _rotLastVitalPct = 100;
  _rotLastStallWakeAt = 0;
  _dodgeRollSkipLogged = false;
  _autoFlowCacheSig = '';
  resetBackwardLeapState();
  _rotationComboLedger.reset();
  const keys = Object.keys(_lastCastAt);
  for (let i = 0; i < keys.length; i++) delete _lastCastAt[keys[i]];
}

if (POE2Cache && typeof POE2Cache.onAreaChange === 'function') {
  POE2Cache.onAreaChange(() => {
    resetPerMapTransientState();
  });
}
onSessionReset(() => {
  resetPerMapTransientState();
});

function resolveWeaponSetOf(skill) {
  if (!skill) return 0;
  if (skill.weaponSet === 1 || skill.weaponSet === 2) return skill.weaponSet;
  if (Array.isArray(skill.packetBytes) && skill.packetBytes.length >= 4 && (skill.packetBytes[3] & 0xfe) === 0x40) {
    return (skill.packetBytes[3] & 1) + 1;
  }
  return 0;
}

function _skillKey(skill) {
  const base = (skill && (skill.grantedEffect || skill.skillName || skill.resolvedName || skill.name)) || '?';
  const ws = resolveWeaponSetOf(skill);
  return ws ? `${base}#ws${ws}` : base;
}

const CAST_SLOT_MIN_DURATION_SEC = 0.45;
const CAST_SLOT_QUEUE_PROGRESS = 0.72;
const CAST_SLOT_EXEMPT_ANIM_RX = /^(?:move|walk|run|idle|dodge|roll|movedaemon)|channel/i;

export function ownLookup(map, key) {
  return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined;
}

export const BACKWARD_LEAP_SKILL_ANIMATIONS = Object.freeze({
  disengageplayer: 'HookOut',
  disengage: 'HookOut',
  escapeshotplayer: 'EscapeShot',
  'escape shot': 'EscapeShot',
  waveoffrostplayer: 'FreezingBackflip',
  'wave of frost': 'FreezingBackflip',
  frozenlocusplayer: 'OrbOfIce',
  'frozen locus': 'OrbOfIce',
  wingblastplayer: 'WingBlast',
  'wing blast': 'WingBlast',
  wolfcrossslashplayer: 'CrossSlash',
  'cross slash': 'CrossSlash',
});
const BACKWARD_LEAP_ANIM_SET = new Set(Object.values(BACKWARD_LEAP_SKILL_ANIMATIONS).map((a) => a.toLowerCase()));
const BACKWARD_LEAP_START_GRACE_MS = 260;
const BACKWARD_LEAP_COMMIT_MAX_MS = 950;
const BACKWARD_LEAP_LAND_QUEUE_MS = 120;
const BACKWARD_LEAP_ABORT_ANIM_RX = /^(?:dodge|roll|takehit)/i;

export const BACKWARD_LEAP_MIN_POOLED_PCT = 70;
export const BACKWARD_LEAP_DROP_ABORT_PCT = 12;
const BACKWARD_LEAP_CC_BUFF_IDS = new Set([
  'frozen',
  'cold_damage_and_freeze',
  'sanctum_frozen',
  'stun_display_buff',
  'heavy_stun',
  'heavy_stunned',
  'petrified',
  'petrification_statue_gaze',
  'electrocuted',
  'electrocute_display_buff',
  'pinned',
]);

let _backwardLeapState = {
  action: '',
  pressAt: 0,
  seenAt: 0,
  lastLateAt: 0,
  landedAt: 0,
  pressPoolPct: -1,
};

function computePlayerPooledPct(player) {
  if (!player) return -1;
  const hpMax = Math.max(0, Number(player.healthMax) || 0);
  const esMax = Math.max(0, Number(player.esMax) || 0);
  const totalMax = hpMax + esMax;
  if (totalMax <= 0) return -1;
  const hpCur = Math.max(0, Number(player.healthCurrent ?? hpMax) || 0);
  const esCur = Math.max(0, Number(player.esCurrent ?? esMax) || 0);
  return ((hpCur + esCur) / totalMax) * 100;
}

function isRotationWorldSafe() {
  if (POE2Cache.inLoadingTransition) return false;
  const api = POE2Cache.getRawPOE2();
  if (api && !isInGameMemorySafe(api)) return false;
  const areaInfo = POE2Cache.getAreaInfo();
  if (areaInfo && areaInfo.isLoaded === false) return false;
  return true;
}

function hasPlayerCrowdControlBuff(player) {
  const buffs = Array.isArray(player?.buffs) ? player.buffs : null;
  if (!buffs || buffs.length === 0) return false;
  const freezeImmune = hasFreezeImmunityStat(player, POE2Cache) || hasFreezeImmunityBuff(buffs);
  for (let i = 0; i < buffs.length; i++) {
    const entry = buffs[i];
    if (entry && entry.buffType === 4) continue;
    const raw = String(entry?.name || entry?.id || '')
      .trim()
      .toLowerCase();
    if (!raw) continue;
    const slashIdx = Math.max(raw.lastIndexOf('/'), raw.lastIndexOf('\\'));
    const base = slashIdx >= 0 ? raw.slice(slashIdx + 1) : raw;
    if (freezeImmune && (base === 'frozen' || base === 'cold_damage_and_freeze' || base === 'sanctum_frozen')) {
      continue;
    }
    if (BACKWARD_LEAP_CC_BUFF_IDS.has(base)) return true;
  }
  return false;
}

function _isPlayerActionBlocked(player) {
  if (!player) return 'gated';
  if (
    player.isAlive === false ||
    player.isDead === true ||
    (Number.isFinite(player.healthMax) &&
      player.healthMax > 0 &&
      player.healthCurrent != null &&
      Number(player.healthCurrent) <= 0)
  ) {
    return 'dead';
  }
  if (hasCursorItem()) return 'cursor-held';
  if (hasPlayerCrowdControlBuff(player)) return 'hard-cc';
  return '';
}

function _isTargetInvulnerable(target) {
  if (!target) return false;
  if (target.cannotBeDamaged === true || target.cannotBeDamagedByNonPlayer === true || target.isTargetable === false) {
    return true;
  }
  const buffs = Array.isArray(target.buffs) ? target.buffs : null;
  if (!buffs || buffs.length === 0) return false;
  for (let i = 0; i < buffs.length; i++) {
    const entry = buffs[i];
    if (entry && entry.buffType === 4) continue;
    const bn = String(typeof entry === 'string' ? entry : entry?.name || '');
    if (bn && TARGET_INVULN_BUFF_RX.test(bn)) return true;
  }
  return false;
}

export function resetBackwardLeapState() {
  _backwardLeapState = { action: '', pressAt: 0, seenAt: 0, lastLateAt: 0, landedAt: 0, pressPoolPct: -1 };
}

export function matchBackwardLeapSkill(skillOrName) {
  if (!skillOrName) return '';
  if (typeof skillOrName === 'string') {
    const key = skillOrName.trim().toLowerCase();
    return key ? ownLookup(BACKWARD_LEAP_SKILL_ANIMATIONS, key) || '' : '';
  }
  const fields = [skillOrName.grantedEffect, skillOrName.skillName, skillOrName.resolvedName, skillOrName.name];
  for (let i = 0; i < fields.length; i++) {
    const raw = fields[i];
    if (typeof raw !== 'string') continue;
    const key = raw.trim().toLowerCase();
    if (key && ownLookup(BACKWARD_LEAP_SKILL_ANIMATIONS, key)) {
      return ownLookup(BACKWARD_LEAP_SKILL_ANIMATIONS, key);
    }
  }
  return '';
}

export function recordBackwardLeapCast(skillOrName, now = Date.now(), player = null) {
  const anim = matchBackwardLeapSkill(skillOrName);
  if (!anim) return false;
  const p = player || (typeof POE2Cache?.getLocalPlayer === 'function' ? POE2Cache.getLocalPlayer() : null);
  _backwardLeapState = {
    action: anim,
    pressAt: Number.isFinite(now) ? now : Date.now(),
    seenAt: 0,
    lastLateAt: 0,
    landedAt: 0,
    pressPoolPct: computePlayerPooledPct(p),
  };
  return true;
}

export function isBackwardLeapHoldingMove(player, now = Date.now()) {
  if (!player) return false;
  if (POE2Cache?.inLoadingTransition) {
    resetBackwardLeapState();
    return false;
  }
  const hpMax = Number(player.healthMax) || 0;
  const hpCur = player.healthCurrent == null ? NaN : Number(player.healthCurrent);
  if (player.isAlive === false || player.isDead === true || (hpMax > 0 && Number.isFinite(hpCur) && hpCur <= 0)) {
    resetBackwardLeapState();
    return false;
  }
  const pooledPct = computePlayerPooledPct(player);
  if (
    pooledPct >= 0 &&
    (pooledPct < BACKWARD_LEAP_MIN_POOLED_PCT ||
      (_backwardLeapState.pressPoolPct > 0 &&
        _backwardLeapState.pressPoolPct - pooledPct >= BACKWARD_LEAP_DROP_ABORT_PCT))
  ) {
    resetBackwardLeapState();
    return false;
  }
  if (hasPlayerCrowdControlBuff(player)) {
    resetBackwardLeapState();
    return false;
  }
  const rawAct = String(player.actionSkillName || player.currentActionName || player.animationName || '').trim();
  const actLow = rawAct.toLowerCase();
  const casting = player.hasActiveAction === true;
  const dur = Number(player.animationDuration);
  const prog = Number(player.animationProgress);
  const hasFrac = Number.isFinite(dur) && dur > 0 && Number.isFinite(prog) && prog >= 0;
  const frac = hasFrac ? prog / dur : 0;

  if (actLow && BACKWARD_LEAP_ABORT_ANIM_RX.test(actLow)) {
    resetBackwardLeapState();
    return false;
  }

  const st = _backwardLeapState;
  if (st.action) {
    const age = now - st.pressAt;
    if (age < 0 || age >= BACKWARD_LEAP_START_GRACE_MS + BACKWARD_LEAP_COMMIT_MAX_MS) {
      resetBackwardLeapState();
    } else if (st.landedAt > 0) {
      if (!casting && (!actLow || actLow === 'idle') && now - st.landedAt < BACKWARD_LEAP_LAND_QUEUE_MS) {
        return true;
      }
      resetBackwardLeapState();
    } else if (casting && actLow === st.action.toLowerCase()) {
      st.seenAt = now;
      if (hasFrac && frac >= CAST_SLOT_QUEUE_PROGRESS && frac <= 1.05) {
        st.lastLateAt = now;
      }
      return true;
    } else if (st.seenAt > 0) {
      if (
        !casting &&
        (!actLow || actLow === 'idle') &&
        st.lastLateAt > 0 &&
        now - st.seenAt <= BACKWARD_LEAP_START_GRACE_MS
      ) {
        st.landedAt = now;
        return true;
      }
      resetBackwardLeapState();
    } else if (age < BACKWARD_LEAP_START_GRACE_MS) {
      return true;
    } else {
      resetBackwardLeapState();
    }
  }

  if (casting && actLow && BACKWARD_LEAP_ANIM_SET.has(actLow)) {
    if (!hasFrac || frac < 0.96) return true;
  }
  return false;
}

export function isCastSlotBusy(player, queueProgress = CAST_SLOT_QUEUE_PROGRESS) {
  if (!player || player.hasActiveAction !== true) return false;
  const dur = Number(player.animationDuration);
  const prog = Number(player.animationProgress);
  if (!Number.isFinite(dur) || dur < CAST_SLOT_MIN_DURATION_SEC) return false;
  if (!Number.isFinite(prog) || prog < 0) return false;
  const act = String(player.actionSkillName || player.currentActionName || player.animationName || '');
  if (act && CAST_SLOT_EXEMPT_ANIM_RX.test(act)) return false;
  const threshold = Number.isFinite(Number(queueProgress))
    ? Math.max(0.3, Math.min(0.95, Number(queueProgress)))
    : CAST_SLOT_QUEUE_PROGRESS;
  const frac = prog / dur;
  return frac >= 0 && frac < threshold;
}

function _skillIntervalMs(skill, baseMinGapMs = GLOBAL_MIN_CAST_GAP_MS) {
  const c = skill && skill.conditions && skill.conditions.find((x) => x && x.type === 'cast_interval_ms');
  const v = c ? parseFloat(c.value) : 0;
  const castMs = Number(skill?.spellCastTimeMs) || 0;
  const castFloor = castMs > 0 ? Math.round(castMs * CAST_SLOT_QUEUE_PROGRESS) : 0;
  return Math.max(baseMinGapMs, v || 0, castFloor);
}

export function markCorpseConsumed(entityId, now = Date.now()) {
  if (!entityId) return;
  _consumedCorpseIds.set(entityId, now + CONSUMED_CORPSE_TTL_MS);
  if (_consumedCorpseIds.size > 256) {
    for (const [id, exp] of _consumedCorpseIds) {
      if (exp <= now) _consumedCorpseIds.delete(id);
    }
    if (_consumedCorpseIds.size > 256) {
      for (const id of _consumedCorpseIds.keys()) {
        _consumedCorpseIds.delete(id);
        if (_consumedCorpseIds.size <= 256) break;
      }
    }
  }
}

export function isCorpseConsumed(entityId, now = Date.now()) {
  const exp = _consumedCorpseIds.get(entityId);
  if (!exp) return false;
  if (exp <= now) {
    _consumedCorpseIds.delete(entityId);
    return false;
  }
  return true;
}

export function lastNoFireReason() {
  return _lastNoFireReason;
}

function isValidHostileMonsterTarget(e) {
  if (!e || e.isLocalPlayer) return false;
  if (e.entityType && e.entityType !== 'Monster') return false;
  if (e.isAlive === false || e.isDead === true) return false;
  if (
    e.isTargetable === false ||
    e.isFriendly === true ||
    e.isHostile === false ||
    e.isAllied === true ||
    e.isMine === true ||
    e.entityType === 'MonsterFriendly' ||
    e.entitySubtype === 'MonsterFriendly' ||
    e.reaction === 1 ||
    e.cannotBeDamaged === true ||
    e.cannotBeDamagedByNonPlayer === true ||
    e.isHiddenMonster === true
  ) {
    return false;
  }
  if (isPassiveBoneWallEntity(e)) return false;
  if (isEncounterDaemonEntity(e)) return false;
  if (Number.isFinite(e.healthMax) && e.healthMax > 0 && Number.isFinite(e.healthCurrent) && e.healthCurrent <= 0) {
    return false;
  }
  return true;
}

function getNearbyMonsters() {
  const frame = POE2Cache.getFrameNumber();
  if (frame > 0 && _nearbyMonsCacheFrame === frame) return _nearbyMonsCache;
  const player = POE2Cache.getLocalPlayer();
  if (!player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) return [];
  const hostiles = typeof POE2Cache.getHostileMonsters === 'function' ? POE2Cache.getHostileMonsters(250) : null;
  const shared = !hostiles || hostiles.length === 0 ? POE2Cache.getSharedEntities() || [] : [];
  const source =
    hostiles && hostiles.length > 0
      ? hostiles
      : (shared.length >= 128 || shared.length === 0) && typeof POE2Cache.getEntities === 'function'
        ? POE2Cache.getEntities({ monstersOnly: true, aliveOnly: true, lightweight: true, maxDistance: 250 }) || shared
        : shared;
  const r2 = 250 * 250;
  const out = [];
  for (let i = 0; i < source.length; i++) {
    const e = source[i];
    if (!e || e.entityType !== 'Monster' || !e.isAlive || e.isDead === true || !e.isHostile) continue;
    if (isPassiveBoneWallEntity(e)) continue;
    if (
      e.isTargetable === false ||
      e.isFriendly === true ||
      e.isAllied === true ||
      e.isMine === true ||
      e.entityType === 'MonsterFriendly' ||
      e.entitySubtype === 'MonsterFriendly' ||
      e.reaction === 1
    ) {
      continue;
    }
    if (e.cannotBeDamaged === true || e.cannotBeDamagedByNonPlayer === true || e.isHiddenMonster === true) continue;
    if (isEncounterDaemonEntity(e)) continue;
    if (Number.isFinite(e.healthMax) && e.healthMax > 0 && Number.isFinite(e.healthCurrent) && e.healthCurrent <= 0) {
      continue;
    }
    if (!Number.isFinite(e.gridX) || !Number.isFinite(e.gridY)) continue;
    const dx = e.gridX - player.gridX;
    const dy = e.gridY - player.gridY;
    if (dx * dx + dy * dy <= r2) out.push(e);
  }
  _nearbyMonsCache = out;
  _nearbyMonsCacheFrame = frame;
  return out;
}

function getNearbyDeployables() {
  const frame = POE2Cache.getFrameNumber();
  if (frame > 0 && _nearbyDepsCacheFrame === frame) return _nearbyDepsCache;
  const shared = POE2Cache.getSharedEntities() || [];
  const player = POE2Cache.getLocalPlayer();
  if (!player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) return [];
  const r2 = 200 * 200;
  const out = [];
  for (let i = 0; i < shared.length; i++) {
    const e = shared[i];
    if (!e || e.isLocalPlayer) continue;
    if (!Number.isFinite(e.gridX) || !Number.isFinite(e.gridY)) continue;
    const dx = e.gridX - player.gridX;
    const dy = e.gridY - player.gridY;
    if (dx * dx + dy * dy <= r2) out.push(e);
  }
  _nearbyDepsCache = out;
  _nearbyDepsCacheFrame = frame;
  return out;
}

function _nativeSkillSig(list) {
  let sig = '';
  for (let i = 0; i < list.length; i++) {
    const s = list[i];
    if (!s) {
      sig += '~';
      continue;
    }
    const pb = s.packetBytes;
    sig +=
      (s.skillPtr || s.ptr || 0) +
      ',' +
      (s.skillInfoPtr || 0) +
      ',' +
      s.typeId +
      ',' +
      s.packetData +
      ',' +
      s.packetId +
      ',' +
      s.skillSlot +
      ',' +
      s.slot +
      ',' +
      s.skillLevel +
      ',' +
      s.weaponSet +
      ',' +
      s.hasSkillInfo +
      ',' +
      s.skillName +
      ',' +
      s.name +
      ',' +
      s.resolvedName +
      ',' +
      s.grantedEffect +
      ',' +
      s.skillType +
      ',' +
      s.kind +
      ',' +
      s.typeMarker +
      ',' +
      (Array.isArray(pb) ? pb[0] + '.' + pb[1] + '.' + pb[2] + '.' + pb[3] + '.' + pb.length : '-') +
      ',' +
      s.useTime +
      ',' +
      s.isReady +
      ',' +
      s.canUse +
      ',' +
      s.isBlocked +
      ',' +
      s.isDisabled +
      ';';
  }
  return sig;
}

export function adaptNativeSkillsCached(nativeList) {
  if (!Array.isArray(nativeList)) return adaptNativeSkills(nativeList);
  const sig = _nativeSkillSig(nativeList);
  if (_adaptOut !== null && sig === _adaptSig) return _adaptOut;
  _adaptOut = adaptNativeSkills(nativeList);
  _adaptSig = sig;
  return _adaptOut;
}

export function adaptNativeSkills(nativeList) {
  const out = [];
  if (!Array.isArray(nativeList)) return out;
  for (let i = 0; i < nativeList.length; i++) {
    const s = nativeList[i];
    if (!s) continue;
    const hasExistingPb = Array.isArray(s.packetBytes) && s.packetBytes.length >= 4;
    const rawPd = s.packetData !== undefined && s.packetData !== null ? s.packetData : s.packetId;
    const hasPd = rawPd !== undefined && rawPd !== null && Number.isFinite(Number(rawPd));
    const pd = hasPd ? Number(rawPd) >>> 0 : 0;
    const slotNum = s.skillSlot !== undefined ? Number(s.skillSlot) : s.slot !== undefined ? Number(s.slot) : undefined;
    const hasSlot = slotNum !== undefined && Number.isFinite(slotNum);
    let b0;
    let b1;
    let b2;
    let b3;
    let ws;
    if (hasExistingPb) {
      const ex0 = Number(s.packetBytes[0]) & 0xff;
      b0 = ex0 === 0x85 ? 0x86 : ex0;
      b1 = Number(s.packetBytes[1]) & 0xff;
      b2 = Number(s.packetBytes[2]) & 0xff;
      b3 = Number(s.packetBytes[3]) & 0xff;
      ws = s.weaponSet === 1 || s.weaponSet === 2 ? s.weaponSet : (b3 & 0xfe) === 0x40 ? (b3 & 1) + 1 : 1;
    } else {
      const rawB0 = hasPd ? (pd >>> 24) & 0xff : (s.typeMarker !== undefined ? Number(s.typeMarker) : 0x86) & 0xff;
      b0 = rawB0 === 0x85 ? 0x86 : rawB0 === 0 && !hasPd ? 0x86 : rawB0;
      b1 = hasPd ? (pd >>> 16) & 0xff : (hasSlot ? slotNum : 0) & 0xff;
      b2 = hasPd ? (pd >>> 8) & 0xff : 0x00;
      const rawB3 = hasPd ? pd & 0xff : undefined;
      ws =
        s.weaponSet === 1 || s.weaponSet === 2
          ? s.weaponSet
          : rawB3 !== undefined && (rawB3 & 0xfe) === 0x40
            ? (rawB3 & 1) + 1
            : 1;
      b3 = rawB3 !== undefined ? rawB3 : 0x40 | ((ws - 1) & 1);
    }
    const primaryName = String(s.skillName || s.name || s.resolvedName || '');
    const resolvedName = String(s.resolvedName || s.skillName || s.name || '');
    const grantedEffect = String(s.grantedEffect || '');
    out.push({
      skillPtr: s.skillPtr || s.ptr || 0,
      skillInfoPtr: s.skillInfoPtr || 0,
      typeId: Number(s.typeId) || 0,
      packetId: hasPd ? pd : ((b0 << 24) | (b1 << 16) | (b2 << 8) | b3) >>> 0,
      skillSlot: hasSlot ? slotNum : b1,
      skillLevel: Number.isFinite(Number(s.skillLevel)) ? Number(s.skillLevel) : 0,
      weaponSet: ws,
      hasSkillInfo: Boolean(primaryName || grantedEffect || s.hasSkillInfo),
      skillName: primaryName,
      skillType: String(s.skillType || s.kind || ''),
      grantedEffect,
      resolvedName,
      packetBytes: [b0, b1, b2, b3],
      useTime: Number.isFinite(Number(s.useTime)) && Number(s.useTime) > 0 ? Number(s.useTime) : 0,
      isReady: s.isReady,
      canUse: s.canUse,
      isBlocked: s.isBlocked,
      isDisabled: s.isDisabled,
    });
  }
  return out;
}

function _getNativeSkills(player = null) {
  if (POE2Cache.inLoadingTransition) return [];
  const api = POE2Cache.getRawPOE2();
  if (!api || !isInGameMemorySafe(api)) return [];
  const areaInfo = POE2Cache.getAreaInfo();
  if (areaInfo && areaInfo.isLoaded === false) return [];
  const frame = POE2Cache.getFrameNumber();
  if (frame > 0 && _nativeSkillsCacheFrame === frame && _nativeSkillsCache !== null) {
    return _nativeSkillsCache;
  }
  const pl = player || POE2Cache.getLocalPlayer();
  if (!pl) return [];
  const actorPtr = Number(pl.actorComponentPtr) || 0;
  if (!isUserPtr(actorPtr)) return [];
  let adapted = _NO_SKILLS;
  try {
    const raw =
      typeof POE2Cache.getActorSkills === 'function'
        ? POE2Cache.getActorSkills(actorPtr)
        : typeof api.getSkills === 'function'
          ? api.getSkills(actorPtr)
          : [];
    if (Array.isArray(raw) && raw.length > 0) {
      adapted = adaptNativeSkillsCached(raw);
    }
  } catch (_) {
    adapted = _NO_SKILLS;
  }
  _nativeSkillsCache = adapted;
  _nativeSkillsCacheFrame = frame;
  return adapted;
}

function getActiveSkills() {
  if (!isRotationWorldSafe()) return [];
  const frame = POE2Cache.getFrameNumber();
  if (frame > 0 && _activeSkillsCacheFrame === frame && _activeSkillsCache !== null) {
    return _activeSkillsCache;
  }
  const player = POE2Cache.getLocalPlayer();
  let skills =
    player && Array.isArray(player.activeSkills) && player.activeSkills.length > 0 ? player.activeSkills : null;

  if (skills) {
    let needsAdapt = false;
    for (let i = 0; i < skills.length; i++) {
      const s = skills[i];
      if (s && (!Array.isArray(s.packetBytes) || s.packetBytes.length < 4)) {
        needsAdapt = true;
        break;
      }
    }
    if (needsAdapt) {
      skills = adaptNativeSkillsCached(skills);
    }
  }

  if (!skills && player) {
    const nativeAdapted = _getNativeSkills(player);
    if (nativeAdapted.length > 0) skills = nativeAdapted;
  }

  _activeSkillsCache = skills || _NO_SKILLS;
  _activeSkillsCacheFrame = frame;
  return _activeSkillsCache;
}

function getActiveWeaponSetHint(player) {
  if (!player && !isRotationWorldSafe()) return 0;
  const pl = player || POE2Cache.getLocalPlayer();
  if (pl && Number.isFinite(pl.currentWeaponIndex)) {
    return (pl.currentWeaponIndex & 1) + 1;
  }
  if (pl && (pl.activeWeaponSet === 1 || pl.activeWeaponSet === 2)) {
    return pl.activeWeaponSet;
  }
  const skills = getActiveSkills();
  let hasWs1 = false;
  let hasWs2 = false;
  for (let i = 0; i < skills.length; i++) {
    const ws = resolveWeaponSetOf(skills[i]);
    if (ws === 1) hasWs1 = true;
    else if (ws === 2) hasWs2 = true;
  }
  if (hasWs1 && !hasWs2) return 1;
  if (hasWs2 && !hasWs1) return 2;
  return 0;
}

export function migrateSkillEntry(entry) {
  if (!entry || typeof entry !== 'object') return entry;
  const out = { ...entry };
  if (Array.isArray(out.packetBytes) && out.packetBytes.length >= 4) {
    const wsIdx = (out.weaponSet ? out.weaponSet - 1 : out.packetBytes[3] & 1) & 1;
    out.packetBytes = normalizeSkillBytes(out.packetBytes, wsIdx);
  }
  if (!out.schemaVersion || out.schemaVersion < 2) {
    const sn = String(out.skillName || '').trim();
    const rn = String(out.resolvedName || '').trim();
    const key = (sn || rn).toLowerCase();
    if (key && ownLookup(SKILL_RENAME_MIGRATION_MAP, key)) {
      out.legacySkillName = sn || rn;
      out.skillName = ownLookup(SKILL_RENAME_MIGRATION_MAP, key);
      out.name = out.name === out.legacySkillName ? out.skillName : out.name;
    }
    if (key && ownLookup(SWAPPED_SKILL_ALIASES, key) && !out.grantedEffect) {
      out.needsConfirm1_0 = true;
    }
    out.schemaVersion = 2;
  }
  return out;
}

function ensureSkillSlotIndex(skills, frame) {
  if (
    _skillSlotIndexCount === skills.length &&
    ((frame > 0 && _skillSlotIndexFrame === frame) || (skills === _skillSlotIndexSrc && skills === _adaptOut))
  ) {
    _skillSlotIndexFrame = frame;
    return;
  }
  _skillSlotIndexSrc = skills;
  for (const set of _skillSlotNames.values()) set.clear();
  if (_skillSlotNames.size > 64) _skillSlotNames.clear();
  _skillMinionSlots.clear();
  for (let i = 0; i < skills.length; i++) {
    const s = skills[i];
    if (!s) continue;
    const slotKey = `${resolveWeaponSetOf(s) || s.weaponSet || 1}:${s.skillSlot}`;
    const isHotbar = s.packetBytes && (s.packetBytes[0] === 0x86 || s.packetBytes[0] === 0x85);
    const nm = (s.skillName || s.resolvedName || '').toLowerCase();
    if (isHotbar) {
      let set = _skillSlotNames.get(slotKey);
      if (!set) {
        set = new Set();
        _skillSlotNames.set(slotKey, set);
      }
      set.add(nm);
    }
    if (nm.startsWith('meta') || nm.includes('mirage') || nm.endsWith('spawn')) {
      _skillMinionSlots.add(slotKey);
    }
  }
  _skillSlotIndexFrame = frame;
  _skillSlotIndexCount = skills.length;
}

const _FSB_GE = 0;
const _FSB_SKILLNAME = 1;
const _FSB_RESOLVED = 2;
const _FSB_EITHER = 3;
const _FSB_PREFIX = 4;
const _FSB_TYPEID = 5;
const _fsbMatches = [];
const _fsbExactWs = [];

function _fsbMatch(s, mode, arg) {
  if (!s) return false;
  switch (mode) {
    case _FSB_GE:
      return !!s.grantedEffect && s.grantedEffect.toLowerCase() === arg;
    case _FSB_SKILLNAME:
      return !!s.skillName && s.skillName.toLowerCase() === arg;
    case _FSB_RESOLVED:
      return !!s.resolvedName && s.resolvedName.toLowerCase() === arg;
    case _FSB_EITHER:
      return (
        (!!s.skillName && s.skillName.toLowerCase() === arg) ||
        (!!s.resolvedName && s.resolvedName.toLowerCase() === arg)
      );
    case _FSB_PREFIX:
      return (
        (!!s.skillName && s.skillName.toLowerCase().startsWith(arg)) ||
        (!!s.resolvedName && s.resolvedName.toLowerCase().startsWith(arg))
      );
    case _FSB_TYPEID:
      return s.typeId === arg;
    default:
      return false;
  }
}

function _fsbIsHotbar(s) {
  return !!(s && s.packetBytes && (s.packetBytes[0] === 0x86 || s.packetBytes[0] === 0x85));
}

function _fsbSlotKey(s) {
  return `${resolveWeaponSetOf(s) || s.weaponSet || 1}:${s.skillSlot}`;
}

function _fsbPickCore(arr) {
  for (let i = 0; i < arr.length; i++) {
    const s = arr[i];
    if (!_fsbIsHotbar(s)) continue;
    const set = _skillSlotNames.get(_fsbSlotKey(s));
    if (set && set.size === 1) return s;
  }
  for (let i = 0; i < arr.length; i++) {
    const s = arr[i];
    if (_fsbIsHotbar(s) && !_skillMinionSlots.has(_fsbSlotKey(s))) return s;
  }
  for (let i = 0; i < arr.length; i++) if (_fsbIsHotbar(arr[i])) return arr[i];
  return arr[0] || null;
}

function _fsbPick(skills, desiredWs, mode, arg) {
  const arr = _fsbMatches;
  arr.length = 0;
  for (let i = 0; i < skills.length; i++) if (_fsbMatch(skills[i], mode, arg)) arr.push(skills[i]);
  if (arr.length === 0) return null;
  let found = null;
  if (desiredWs === 1 || desiredWs === 2) {
    const ex = _fsbExactWs;
    ex.length = 0;
    for (let i = 0; i < arr.length; i++) if (resolveWeaponSetOf(arr[i]) === desiredWs) ex.push(arr[i]);
    if (ex.length > 0) found = _fsbPickCore(ex);
    ex.length = 0;
  }
  if (!found) found = _fsbPickCore(arr);
  arr.length = 0;
  return found;
}

function findSkillByName(skillName, skillMeta = null) {
  const desiredWs = resolveWeaponSetOf(skillMeta);
  const baseKey =
    skillMeta && skillMeta.grantedEffect
      ? `ge:${skillMeta.grantedEffect}`
      : skillName || (skillMeta && skillMeta.typeId ? `tid:${skillMeta.typeId}` : '');
  if (!baseKey) return null;
  const cacheKey = `${baseKey}|ws:${desiredWs}`;

  const frame = POE2Cache.getFrameNumber();
  if (frame === 0 || _skillLookupCacheFrame !== frame) {
    _skillLookupCache.clear();
    _skillLookupCacheFrame = frame;
  }
  if (frame > 0 && _skillLookupCache.has(cacheKey)) {
    return _skillLookupCache.get(cacheKey);
  }

  const skills = getActiveSkills();
  if (skills.length === 0) {
    if (frame > 0) _skillLookupCache.set(cacheKey, null);
    return null;
  }
  ensureSkillSlotIndex(skills, frame);

  let found = null;
  if (skillMeta && skillMeta.grantedEffect) {
    found = _fsbPick(skills, desiredWs, _FSB_GE, String(skillMeta.grantedEffect).toLowerCase());
  }

  if (!found && skillName) {
    const searchLower = String(skillName).toLowerCase();
    found = _fsbPick(skills, desiredWs, _FSB_SKILLNAME, searchLower);
    if (!found) found = _fsbPick(skills, desiredWs, _FSB_RESOLVED, searchLower);
    if (!found && ownLookup(SKILL_RENAME_MIGRATION_MAP, searchLower)) {
      const migratedLower = ownLookup(SKILL_RENAME_MIGRATION_MAP, searchLower).toLowerCase();
      found = _fsbPick(skills, desiredWs, _FSB_EITHER, migratedLower);
    }
    if (!found && ownLookup(SWAPPED_SKILL_ALIASES, searchLower)) {
      const aliases = ownLookup(SWAPPED_SKILL_ALIASES, searchLower);
      for (let a = 0; a < aliases.length && !found; a++) {
        found = _fsbPick(skills, desiredWs, _FSB_EITHER, aliases[a].toLowerCase());
      }
    }
    if (!found) {
      found = _fsbPick(skills, desiredWs, _FSB_PREFIX, `${searchLower} `);
    }
  }

  if (!found && skillMeta && skillMeta.typeId) {
    found = _fsbPick(skills, desiredWs, _FSB_TYPEID, skillMeta.typeId);
  }

  const result = found || null;
  if (frame > 0) _skillLookupCache.set(cacheKey, result);
  return result;
}

export function checkEntityCorpseUsable(entity) {
  if (!entity || (entity.isAlive !== false && entity.isDead !== true)) return false;
  if (isCorpseConsumed(entity.id)) return false;
  const api = POE2Cache.getRawPOE2();
  const hasAddrProp = entity.address !== undefined && entity.address !== null;
  if (hasAddrProp) {
    if (!isUserPtr(entity.address)) return false;
    if (api && typeof api.readMemory === 'function') {
      if (POE2Cache.inLoadingTransition || !isInGameMemorySafe(api)) return false;
      try {
        const ed = r64(api, entity.address + OFFSETS.ENTITY.EntityData);
        if (!isUserPtr(ed)) return false;
        if (!isUsableCorpse(api, entity.address)) return false;
      } catch (_) {
        return false;
      }
    }
  }
  return true;
}

function findNearestDeadEntity(maxDistance = 300) {
  const player = POE2Cache.getLocalPlayer();
  if (!player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) return null;

  const entities = POE2Cache.getEntities({ maxDistance, type: 'Monster', lightweight: true }) || [];
  const candidates = [];
  for (let i = 0; i < entities.length; i++) {
    const entity = entities[i];
    if (
      !entity ||
      entity.isLocalPlayer ||
      entity.isHiddenMonster === true ||
      !isValidServerEntityId(entity.id) ||
      (entity.isAlive !== false && entity.isDead !== true)
    ) {
      continue;
    }
    if (isCorpseConsumed(entity.id)) continue;
    if (!Number.isFinite(entity.gridX) || !Number.isFinite(entity.gridY)) continue;
    const dx = entity.gridX - player.gridX;
    const dy = entity.gridY - player.gridY;
    candidates.push({ entity, distSq: dx * dx + dy * dy });
  }
  candidates.sort((a, b) => a.distSq - b.distSq);

  for (let i = 0; i < candidates.length; i++) {
    if (checkEntityCorpseUsable(candidates[i].entity)) {
      return candidates[i].entity;
    }
  }
  return null;
}

const _rbProjOut = { x: 0, y: 0, visible: false };
const _rbProj0 = { x: 0, y: 0, visible: false };
const _rbProjX = { x: 0, y: 0, visible: false };
const _rbProjY = { x: 0, y: 0, visible: false };

function safeWorldToScreen(api, wx, wy, wz, out = null) {
  if (!api || typeof api.worldToScreen !== 'function') return null;
  if (POE2Cache.inLoadingTransition || !isInGameMemorySafe(api)) return null;
  if (
    typeof POE2Cache.projectWorldToScreen === 'function' &&
    typeof POE2Cache.getRawPOE2 === 'function' &&
    api === POE2Cache.getRawPOE2()
  ) {
    const hasMatrix =
      typeof POE2Cache.getVerifiedProjectionMatrix === 'function' && Boolean(POE2Cache.getVerifiedProjectionMatrix());
    if (hasMatrix) {
      return out ? POE2Cache.projectWorldToScreen(wx, wy, wz, out) : POE2Cache.projectWorldToScreen(wx, wy, wz);
    }
  }
  try {
    return api.worldToScreen(wx, wy, wz);
  } catch (_) {
    return null;
  }
}

function findEntityNearestToCursor(maxDistance = 500) {
  const player = POE2Cache.getLocalPlayer();
  if (!player || !Number.isFinite(player.worldX) || !Number.isFinite(player.worldY)) return null;
  if (typeof ImGui === 'undefined' || typeof ImGui.getMousePos !== 'function') return null;
  const mousePos = ImGui.getMousePos();
  if (!mousePos || !Number.isFinite(mousePos.x) || !Number.isFinite(mousePos.y)) return null;

  const api = POE2Cache.getRawPOE2();
  const entities =
    maxDistance <= 220 && typeof POE2Cache.getHostileMonsters === 'function'
      ? POE2Cache.getHostileMonsters(maxDistance) || []
      : POE2Cache.getEntities({ maxDistance, monstersOnly: true, aliveOnly: true, lightweight: true }) || [];
  let nearest = null;
  let nearestScreenDist = Infinity;

  for (let i = 0; i < entities.length; i++) {
    const entity = entities[i];
    if (!entity || !isValidServerEntityId(entity.id) || !isValidHostileMonsterTarget(entity)) continue;
    if (!Number.isFinite(entity.worldX) || !Number.isFinite(entity.worldY)) continue;
    const entityScreen = safeWorldToScreen(api, entity.worldX, entity.worldY, Number(entity.worldZ) || 0, _rbProjOut);
    if (!entityScreen || !entityScreen.visible) continue;
    const screenDist = Math.hypot(mousePos.x - entityScreen.x, mousePos.y - entityScreen.y);
    if (screenDist < nearestScreenDist) {
      nearestScreenDist = screenDist;
      nearest = entity;
    }
  }
  return nearest;
}

function findAliveEntityNearestToCursor(maxDistance = 500, cursorPosOverride = null) {
  const player = POE2Cache.getLocalPlayer();
  if (!player || !Number.isFinite(player.worldX) || !Number.isFinite(player.worldY)) return null;
  const mousePos =
    cursorPosOverride ||
    (typeof ImGui !== 'undefined' && typeof ImGui.getMousePos === 'function' ? ImGui.getMousePos() : null);
  if (!mousePos || !Number.isFinite(mousePos.x) || !Number.isFinite(mousePos.y)) return null;

  const api = POE2Cache.getRawPOE2();
  const entities =
    maxDistance <= 220 && typeof POE2Cache.getHostileMonsters === 'function'
      ? POE2Cache.getHostileMonsters(maxDistance) || []
      : POE2Cache.getEntities({ maxDistance, monstersOnly: true, aliveOnly: true, lightweight: true }) || [];
  let nearest = null;
  let nearestScreenDist = Infinity;

  for (let i = 0; i < entities.length; i++) {
    const entity = entities[i];
    if (!entity || entity.isLocalPlayer || !isValidServerEntityId(entity.id)) continue;
    if (!Number.isFinite(entity.worldX) || !Number.isFinite(entity.worldY)) continue;
    if (
      entity.isAlive === false ||
      entity.isDead === true ||
      isPassiveBoneWallEntity(entity) ||
      entity.isTargetable === false ||
      entity.isFriendly === true ||
      entity.isHostile === false ||
      entity.isAllied === true ||
      entity.isMine === true ||
      entity.entityType === 'MonsterFriendly' ||
      entity.entitySubtype === 'MonsterFriendly' ||
      entity.reaction === 1 ||
      entity.cannotBeDamaged === true ||
      entity.cannotBeDamagedByNonPlayer === true ||
      entity.isHiddenMonster === true ||
      isEncounterDaemonEntity(entity)
    ) {
      continue;
    }
    if (
      Number.isFinite(entity.healthMax) &&
      entity.healthMax > 0 &&
      Number.isFinite(entity.healthCurrent) &&
      entity.healthCurrent <= 0
    ) {
      continue;
    }
    const entityScreen = safeWorldToScreen(api, entity.worldX, entity.worldY, Number(entity.worldZ) || 0, _rbProjOut);
    if (!entityScreen || !entityScreen.visible) continue;
    const screenDist = Math.hypot(mousePos.x - entityScreen.x, mousePos.y - entityScreen.y);
    if (screenDist < nearestScreenDist) {
      nearestScreenDist = screenDist;
      nearest = entity;
    }
  }
  return nearest;
}

function findDeadEntityNearestToCursor(maxDistance = 500, cursorPosOverride = null) {
  const player = POE2Cache.getLocalPlayer();
  if (!player || !Number.isFinite(player.worldX) || !Number.isFinite(player.worldY)) return null;
  const mousePos =
    cursorPosOverride ||
    (typeof ImGui !== 'undefined' && typeof ImGui.getMousePos === 'function' ? ImGui.getMousePos() : null);
  if (!mousePos || !Number.isFinite(mousePos.x) || !Number.isFinite(mousePos.y)) return null;

  const api = POE2Cache.getRawPOE2();
  const entities = POE2Cache.getEntities({ maxDistance, type: 'Monster', lightweight: true }) || [];
  const candidates = [];

  for (let i = 0; i < entities.length; i++) {
    const entity = entities[i];
    if (
      !entity ||
      entity.isLocalPlayer ||
      entity.isHiddenMonster === true ||
      !isValidServerEntityId(entity.id) ||
      (entity.isAlive !== false && entity.isDead !== true)
    ) {
      continue;
    }
    if (isCorpseConsumed(entity.id)) continue;
    if (!Number.isFinite(entity.worldX) || !Number.isFinite(entity.worldY)) continue;
    const entityScreen = safeWorldToScreen(api, entity.worldX, entity.worldY, Number(entity.worldZ) || 0, _rbProjOut);
    if (!entityScreen || !entityScreen.visible) continue;
    const screenDist = Math.hypot(mousePos.x - entityScreen.x, mousePos.y - entityScreen.y);
    candidates.push({ entity, screenDist });
  }
  candidates.sort((a, b) => a.screenDist - b.screenDist);

  for (let i = 0; i < candidates.length; i++) {
    if (checkEntityCorpseUsable(candidates[i].entity)) {
      return candidates[i].entity;
    }
  }
  return null;
}

export function getSkillPacketInfo(skill) {
  if (!skill) return null;
  const hasLookupId = Boolean(skill.grantedEffect || skill.skillName || skill.resolvedName || skill.typeId);
  let matched = null;
  if (hasLookupId) {
    matched = findSkillByName(skill.skillName || skill.resolvedName, skill);
  }
  if (matched && matched.packetBytes && matched.packetBytes.length >= 4) {
    if (matched.grantedEffect && !skill.grantedEffect) {
      skill.grantedEffect = matched.grantedEffect;
    }
    const explicitWs = skill.weaponSet === 1 || skill.weaponSet === 2 ? (skill.weaponSet - 1) & 1 : null;
    const wsIdx =
      explicitWs !== null ? explicitWs : matched.weaponSet ? (matched.weaponSet - 1) & 1 : matched.packetBytes[3] & 1;
    return {
      packetBytes: normalizeSkillBytes(matched.packetBytes, wsIdx),
      weaponIdx: wsIdx,
      matched,
    };
  }
  if ((!hasLookupId || skill.useRawBytes === true) && skill.packetBytes && skill.packetBytes.length >= 4) {
    const wsIdx = skill.weaponSet ? (skill.weaponSet - 1) & 1 : skill.packetBytes[3] & 1;
    return {
      packetBytes: normalizeSkillBytes(skill.packetBytes, wsIdx),
      weaponIdx: wsIdx,
      matched: null,
    };
  }
  return null;
}

function buildTargetPacket(packetBytes, targetId, gridX, gridY, weaponIdx = 0) {
  return pktBuildTargetPacket(packetBytes, targetId, gridX, gridY, weaponIdx);
}

function buildSelfPacket(packetBytes, weaponIdx = 0) {
  return pktBuildSelfPacket(packetBytes, weaponIdx);
}

function buildDirectionalPacket(packetBytes, deltaX, deltaY, weaponIdx = 0) {
  return pktBuildDirectionalPacket(packetBytes, deltaX, deltaY, weaponIdx);
}

function buildContinuationPacket(packetBytes, deltaX, deltaY, weaponIdx = 0) {
  return pktBuildContinuationPacket(packetBytes, deltaX, deltaY, weaponIdx);
}

function sendChannelStart() {
  return false;
}

function sendChannelEnd() {
  return false;
}

function sendStopAction() {
  return sendPacketSafe(POE2Cache.getRawPOE2(), buildStopActionPacket(), { bypassRateLimit: true });
}

function buildMovementPacket(deltaX, deltaY) {
  return buildMoveHeadingPacket(deltaX, deltaY);
}

function buildMovementStop() {
  return buildStopMovementPacket();
}

function executeChanneledSkill(packetBytes, deltaX, deltaY, _continuationCount = 0, weaponIdx = 0) {
  const pkt = buildDirectionalPacket(packetBytes, deltaX, deltaY, weaponIdx);
  if (!pkt) return false;
  return sendPacketSafe(POE2Cache.getRawPOE2(), pkt);
}

function angleToDeltas(angleDegrees, distance) {
  if (!Number.isFinite(distance) || distance === 0) return { dx: 0, dy: 0 };
  const radians = ((Number(angleDegrees) || 0) * Math.PI) / 180;
  const screenX = Math.cos(radians);
  const screenY = Math.sin(radians);
  const isoX = screenX + screenY * 2;
  const isoY = -screenX + screenY * 2;
  const magnitude = Math.hypot(isoX, isoY) || 1;
  return {
    dx: Math.round((isoX / magnitude) * distance),
    dy: Math.round((isoY / magnitude) * distance),
  };
}

function directGridDeltas(gdx, gdy, distance) {
  const mag = Math.hypot(gdx, gdy);
  if (!Number.isFinite(mag) || mag < 1e-6) return { dx: Math.round(distance), dy: 0 };
  return {
    dx: Math.round((gdx / mag) * distance),
    dy: Math.round((gdy / mag) * distance),
  };
}

function _clampGridDeltaResult(gridDx, gridDy, cap) {
  const gridLen = Math.hypot(gridDx, gridDy);
  if (!(gridLen > 1e-4)) return null;
  if (Number.isFinite(cap) && cap > 0 && gridLen > cap) {
    const scale = cap / gridLen;
    return { dx: gridDx * scale, dy: gridDy * scale, exact: true };
  }
  return { dx: gridDx, dy: gridDy, exact: true };
}

function _alignMouseToProjectionSpace(mousePos, refScreen = null) {
  if (!mousePos || !Number.isFinite(mousePos.x) || !Number.isFinite(mousePos.y)) return mousePos;
  if (typeof ImGui === 'undefined' || !ImGui || typeof ImGui.getMainViewport !== 'function') return mousePos;
  try {
    const vp = ImGui.getMainViewport();
    const ox = Number(vp?.pos?.x) || 0;
    const oy = Number(vp?.pos?.y) || 0;
    const w = Number(vp?.size?.x) || 0;
    const h = Number(vp?.size?.y) || 0;
    if ((ox === 0 && oy === 0) || !(w > 16 && h > 16)) return mousePos;
    const refIsClient =
      !refScreen || (refScreen.x >= -100 && refScreen.x <= w + 100 && refScreen.y >= -100 && refScreen.y <= h + 100);
    const mouseOutsideClient = mousePos.x < 0 || mousePos.y < 0 || mousePos.x > w || mousePos.y > h;
    const mouseInsideVp = mousePos.x >= ox && mousePos.x <= ox + w && mousePos.y >= oy && mousePos.y <= oy + h;
    if (refIsClient && mouseOutsideClient && mouseInsideVp) {
      return { x: mousePos.x - ox, y: mousePos.y - oy };
    }
  } catch (_) {}
  return mousePos;
}

function _projectCursorViaMatrix(api, wx, wy, wz, mousePos, cap) {
  const isLiveApi = typeof POE2Cache.getRawPOE2 === 'function' && api === POE2Cache.getRawPOE2();
  if (
    !isLiveApi ||
    typeof POE2Cache.getVerifiedProjectionMatrix !== 'function' ||
    typeof POE2Cache.unprojectScreenToWorldPlane !== 'function'
  ) {
    return null;
  }
  const proj = POE2Cache.getVerifiedProjectionMatrix(wx, wy, wz);
  if (!proj) return null;
  const alignedMouse =
    proj.ox === 0 && proj.oy === 0 ? _alignMouseToProjectionSpace(mousePos, proj.refScreen) : mousePos;
  const hit = POE2Cache.unprojectScreenToWorldPlane(alignedMouse.x, alignedMouse.y, wz);
  if (!hit || !Number.isFinite(hit.x) || !Number.isFinite(hit.y)) return null;
  const gridDx = (hit.x - wx) / G2W;
  const gridDy = (hit.y - wy) / G2W;
  if (Math.hypot(gridDx, gridDy) < 1e-4) return { dx: 0, dy: 0, exact: true };
  return _clampGridDeltaResult(gridDx, gridDy, cap);
}

function _probeJacobianBasis(api, wx, wy, wz, step) {
  if (typeof api.worldToScreenBatch === 'function' && !POE2Cache.inLoadingTransition && isInGameMemorySafe(api)) {
    try {
      const batch = api.worldToScreenBatch([wx, wy, wz, wx + step, wy, wz, wx, wy + step, wz]);
      if (Array.isArray(batch) && batch.length >= 3 && batch[0]) {
        return { p0: batch[0], px: batch[1], py: batch[2] };
      }
    } catch (_) {}
  }
  const p0 = safeWorldToScreen(api, wx, wy, wz, _rbProj0);
  if (!p0) return null;
  return {
    p0,
    px: safeWorldToScreen(api, wx + step, wy, wz, _rbProjX),
    py: safeWorldToScreen(api, wx, wy + step, wz, _rbProjY),
  };
}

function _solveJacobianProjection(api, wx, wy, wz, p0, px, py, mousePos, step, cap) {
  if (
    !px ||
    !py ||
    px.visible === false ||
    py.visible === false ||
    !Number.isFinite(px.x) ||
    !Number.isFinite(px.y) ||
    !Number.isFinite(py.x) ||
    !Number.isFinite(py.y)
  ) {
    return null;
  }
  let ux = px.x - p0.x;
  let uy = px.y - p0.y;
  let vx = py.x - p0.x;
  let vy = py.y - p0.y;
  let det = ux * vy - vx * uy;
  if (!(Math.abs(det) > 1e-4)) return null;
  const sdx = mousePos.x - p0.x;
  const sdy = mousePos.y - p0.y;
  let worldDx = ((vy * sdx - vx * sdy) / det) * step;
  let worldDy = ((-uy * sdx + ux * sdy) / det) * step;

  const maxIter = Math.hypot(worldDx, worldDy) > 40 ? 3 : 0;
  let prevErr = Infinity;
  let reprobedLocal = false;
  for (let iter = 0; iter < maxIter; iter++) {
    const pEst = safeWorldToScreen(api, wx + worldDx, wy + worldDy, wz, _rbProjOut);
    if (!pEst || pEst.visible === false || !Number.isFinite(pEst.x) || !Number.isFinite(pEst.y)) break;
    const errX = mousePos.x - pEst.x;
    const errY = mousePos.y - pEst.y;
    const errMag = Math.hypot(errX, errY);
    if (errMag <= 1.5) break;
    if (iter > 0 && errMag > prevErr * 1.15) break;
    prevErr = errMag;

    if (!reprobedLocal && errMag > 10) {
      reprobedLocal = true;
      const locBasis = _probeJacobianBasis(api, wx + worldDx, wy + worldDy, wz, step);
      if (
        locBasis?.p0 &&
        locBasis.px &&
        locBasis.py &&
        locBasis.px.visible !== false &&
        locBasis.py.visible !== false
      ) {
        const lux = locBasis.px.x - locBasis.p0.x;
        const luy = locBasis.px.y - locBasis.p0.y;
        const lvx = locBasis.py.x - locBasis.p0.x;
        const lvy = locBasis.py.y - locBasis.p0.y;
        const ldet = lux * lvy - lvx * luy;
        if (Math.abs(ldet) > 1e-4) {
          ux = lux;
          uy = luy;
          vx = lvx;
          vy = lvy;
          det = ldet;
        }
      }
    }

    const corrX = ((vy * errX - vx * errY) / det) * step;
    const corrY = ((-uy * errX + ux * errY) / det) * step;
    if (!Number.isFinite(corrX) || !Number.isFinite(corrY)) break;
    worldDx += corrX;
    worldDy += corrY;
  }
  return _clampGridDeltaResult(worldDx / G2W, worldDy / G2W, cap);
}

export function projectCursorToGridDeltas(api, player, mousePos, maxDistance = 200) {
  if (!api || typeof api.worldToScreen !== 'function' || !player || !mousePos) return null;
  if (!Number.isFinite(mousePos.x) || !Number.isFinite(mousePos.y)) return null;
  const hasWorld = Number.isFinite(player.worldX) && Number.isFinite(player.worldY);
  const hasGrid = Number.isFinite(player.gridX) && Number.isFinite(player.gridY);
  if (!hasWorld && !hasGrid) return null;
  const wx = hasWorld ? player.worldX : player.gridX * G2W;
  const wy = hasWorld ? player.worldY : player.gridY * G2W;
  const wz = Number.isFinite(player.worldZ)
    ? player.worldZ
    : Number.isFinite(player.terrainHeight)
      ? player.terrainHeight
      : 0;
  const cap = Number(maxDistance);

  const matrixRes = _projectCursorViaMatrix(api, wx, wy, wz, mousePos, cap);
  if (matrixRes) return matrixRes;

  const STEP = 100;
  const basis = _probeJacobianBasis(api, wx, wy, wz, STEP);
  const p0 = basis?.p0;
  if (!p0 || p0.visible === false || !Number.isFinite(p0.x) || !Number.isFinite(p0.y)) return null;

  const alignedMouse = _alignMouseToProjectionSpace(mousePos, p0);
  const sdx = alignedMouse.x - p0.x;
  const sdy = alignedMouse.y - p0.y;
  const screenDist = Math.hypot(sdx, sdy);
  if (screenDist < 1e-3) return { dx: 0, dy: 0, exact: true };

  const jacRes = _solveJacobianProjection(api, wx, wy, wz, p0, basis.px, basis.py, alignedMouse, STEP, cap);
  if (jacRes) return jacRes;

  let cursorAngle = Math.round((Math.atan2(p0.y - alignedMouse.y, sdx) * 180) / Math.PI);
  if (cursorAngle < 0) cursorAngle += 360;
  const fallbackLim = Number.isFinite(cap) && cap > 0 ? cap : 200;
  const scaledDist = Math.min(fallbackLim, Math.max(12, Math.round(screenDist * 0.14)));
  const fallback = angleToDeltas(cursorAngle, scaledDist);
  return { dx: fallback.dx, dy: fallback.dy, exact: false };
}

function normalizeAutoFlowProfile(profile) {
  const p = String(profile || '')
    .trim()
    .toLowerCase();
  if (p === 'speed_clear' || p === 'boss_melter' || p === 'balanced') return p;
  return 'balanced';
}

function normalizeBoolMap(raw) {
  const out = Object.create(null);
  if (raw && typeof raw === 'object') {
    const keys = Object.keys(raw);
    for (let i = 0; i < keys.length; i++) {
      const k = String(keys[i] || '')
        .trim()
        .toLowerCase();
      if (k && raw[keys[i]] === true) out[k] = true;
    }
  }
  return out;
}

function normalizeAutoFlowConfig(raw) {
  const cfg = raw && typeof raw === 'object' ? raw : {};
  return {
    enabled: cfg.enabled !== false,
    profile: normalizeAutoFlowProfile(cfg.profile),
    preferActiveWeaponSet: cfg.preferActiveWeaponSet !== false,
    excluded: normalizeBoolMap(cfg.excluded),
    included: normalizeBoolMap(cfg.included),
  };
}

function normalizeSkillMatchLabel(skill) {
  const raw = String(skill?.skillName || skill?.resolvedName || skill?.name || skill?.grantedEffect || '').trim();
  if (!raw) return '';
  return raw.replace(_RX_H0, '').replace(_RX_H1, '$1 $2').replace(_RX_H2, ' ').replace(_RX_H3, ' ').trim();
}

function getAutoFlowSkillKey(skill) {
  const base = String(skill?.grantedEffect || skill?.skillName || skill?.resolvedName || skill?.name || '')
    .trim()
    .toLowerCase();
  if (base) return base;
  return skill?.typeId ? `tid:${skill.typeId}` : '';
}

function _resolveAutoFlowPacketBytes(skill) {
  if (Array.isArray(skill.packetBytes) && skill.packetBytes.length >= 4) return skill.packetBytes;
  if (skill.packetData !== undefined || skill.packetId !== undefined) {
    const adapted = adaptNativeSkills([skill])[0];
    if (adapted && Array.isArray(adapted.packetBytes) && adapted.packetBytes.length >= 4) {
      return adapted.packetBytes;
    }
  }
  return null;
}

function _classifyUnnamedAutoFlowSkill(skill, pb, key, skipRes) {
  const tid = Number(skill.typeId) || 0;
  if (!(tid > 0 && (pb[0] === 0x86 || pb[0] === 0x85))) return skipRes;
  const isBasicTid = tid === 0xb188;
  const role = isBasicTid ? 'basic' : 'clear';
  const meta = AF_ROLE_META[role] || AF_ROLE_META.clear;
  return {
    role,
    tier: meta.tier,
    label: meta.label,
    tone: meta.tone,
    subtype: role,
    displayName: isBasicTid ? 'Basic Attack' : `Skill #${tid}`,
    key,
    autoExcluded: false,
  };
}

function _resolveNamedAutoFlowRole(skill, cleanName, displayName, combined) {
  if (AF_MOBILITY_RX.test(cleanName) || AF_MOBILITY_RX.test(combined) || matchBackwardLeapSkill(skill)) {
    return { role: 'mobility', subtype: 'mobility' };
  }
  if (AF_GUARD_RX.test(cleanName) || AF_GUARD_RX.test(combined)) return { role: 'guard', subtype: 'guard' };
  if (AF_CORPSE_RX.test(cleanName) || AF_CORPSE_RX.test(combined)) return { role: 'corpse', subtype: 'corpse' };
  if (AF_DEBUFF_RX.test(cleanName) || AF_DEBUFF_RX.test(combined)) return { role: 'debuff', subtype: 'debuff' };
  if (AF_PRIMER_RX.test(cleanName) || AF_PRIMER_RX.test(combined)) return { role: 'primer', subtype: 'primer' };
  if (AF_BUFF_RX.test(cleanName) || AF_BUFF_RX.test(combined)) return { role: 'buff', subtype: 'buff' };
  if (AF_TOTEM_RX.test(cleanName) || AF_TOTEM_RX.test(combined)) return { role: 'totem', subtype: 'totem' };
  if (AF_STUN_PAYOFF_RX.test(cleanName)) return { role: 'payoff', subtype: 'stun_payoff' };
  if (AF_FREEZE_PAYOFF_RX.test(cleanName)) return { role: 'payoff', subtype: 'freeze_payoff' };
  if (AF_COMBO_PAYOFF_RX.test(cleanName)) return { role: 'payoff', subtype: 'combo_payoff' };
  if (AF_BOSS_NUKE_RX.test(cleanName)) {
    return { role: 'payoff', subtype: _RX_H4.test(cleanName) ? 'snipe_nuke' : 'boss_nuke' };
  }
  if (AF_AOE_PAYOFF_RX.test(cleanName)) return { role: 'payoff', subtype: 'aoe_payoff' };
  if (AF_BASIC_RX.test(cleanName) || AF_BASIC_RX.test(displayName)) return { role: 'basic', subtype: 'basic' };
  return { role: 'clear', subtype: 'clear' };
}

export function classifySkillForAutoFlow(skill) {
  const skipRes = {
    role: 'skip',
    tier: 999,
    label: 'SKIP',
    tone: 'muted',
    subtype: 'skip',
    displayName: '',
    key: '',
    autoExcluded: true,
  };
  if (!skill || typeof skill !== 'object') return skipRes;
  if (isPlaceholderSkill(skill) || skill.isDisabled === true) return skipRes;

  const pb = _resolveAutoFlowPacketBytes(skill);
  const isValidMarker = pb && pb.length >= 4 && (pb[0] === 0x86 || pb[0] === 0x85 || pb[0] === 0x84 || pb[0] === 0x80);
  if (!isValidMarker || shouldSkipBuiltInDodgeRoll(skill, pb)) return skipRes;

  const displayName = String(skill.skillName || skill.resolvedName || skill.name || '').trim();
  const cleanName = normalizeSkillMatchLabel(skill);
  const rawGe = String(skill.grantedEffect || '').trim();
  const combined = `${cleanName} ${displayName} ${rawGe}`.trim();
  const key = getAutoFlowSkillKey(skill);
  if (!key) return skipRes;
  if (!combined) return _classifyUnnamedAutoFlowSkill(skill, pb, key, skipRes);

  const kind = String(skill.skillType || skill.kind || '').toLowerCase();
  if (kind.includes('aura') || kind.includes('reservation') || kind.includes('passive') || kind.includes('meta')) {
    return skipRes;
  }
  if (AF_SKIP_NONCOMBAT_RX.test(cleanName) || AF_SKIP_NONCOMBAT_RX.test(displayName)) return skipRes;
  if (AF_SKIP_RESERVATION_RX.test(combined)) return skipRes;

  const { role, subtype } = _resolveNamedAutoFlowRole(skill, cleanName, displayName, combined);
  const meta = AF_ROLE_META[role] || AF_ROLE_META.clear;
  return {
    role,
    tier: meta.tier,
    label: meta.label,
    tone: meta.tone,
    subtype,
    displayName: displayName || cleanName,
    key,
    autoExcluded: role === 'mobility',
  };
}

function buildAutoFlowStepConditions(cls, profile, hasPrimaryClear) {
  const conds = [];
  const p = normalizeAutoFlowProfile(profile);
  const { role, subtype } = cls;

  if (role === 'guard') {
    conds.push({ type: 'player_health', operator: '<=', value: 65, stringValue: '' });
    conds.push({ type: 'cast_interval_ms', operator: '>=', value: 4000, stringValue: '' });
  } else if (role === 'debuff') {
    const minRarity = p === 'speed_clear' ? 3 : p === 'boss_melter' ? 1 : 2;
    const interval = p === 'boss_melter' ? 4000 : p === 'speed_clear' ? 6000 : 5000;
    conds.push({ type: 'monster_rarity', operator: '>=', value: minRarity, stringValue: '' });
    conds.push({ type: 'cast_interval_ms', operator: '>=', value: interval, stringValue: '' });
  } else if (role === 'primer') {
    const interval = p === 'boss_melter' ? 2200 : p === 'speed_clear' ? 3800 : 2800;
    if (p === 'speed_clear' && hasPrimaryClear) {
      conds.push({ type: 'monster_rarity', operator: '>=', value: 2, stringValue: '' });
    }
    if (hasPrimaryClear) {
      conds.push({ type: 'cast_interval_ms', operator: '>=', value: interval, stringValue: '' });
    }
  } else if (role === 'buff') {
    const interval = p === 'boss_melter' ? 2800 : p === 'speed_clear' ? 6000 : 4200;
    conds.push({ type: 'cast_interval_ms', operator: '>=', value: interval, stringValue: '' });
  } else if (role === 'corpse') {
    conds.push({ type: 'cast_interval_ms', operator: '>=', value: 1200, stringValue: '' });
  } else if (role === 'totem') {
    const interval = p === 'boss_melter' ? 3800 : p === 'speed_clear' ? 6000 : 4800;
    if (hasPrimaryClear && p !== 'boss_melter') {
      conds.push({ type: 'monster_rarity', operator: '>=', value: 2, stringValue: '' });
    }
    conds.push({ type: 'cast_interval_ms', operator: '>=', value: interval, stringValue: '' });
  } else if (role === 'payoff') {
    if (subtype === 'stun_payoff') {
      conds.push({ type: 'monster_stunnable', operator: '==', value: 1, stringValue: '' });
      conds.push({ type: 'cast_interval_ms', operator: '>=', value: 800, stringValue: '' });
    } else if (subtype === 'freeze_payoff') {
      conds.push({ type: 'monster_primed_for_freeze', operator: '==', value: 1, stringValue: '' });
      conds.push({ type: 'cast_interval_ms', operator: '>=', value: 1200, stringValue: '' });
    } else if (subtype === 'combo_payoff') {
      conds.push({ type: 'player_combo_stacks', operator: '>=', value: 4, stringValue: '' });
      conds.push({ type: 'cast_interval_ms', operator: '>=', value: 2200, stringValue: '' });
    } else if (subtype === 'boss_nuke' || subtype === 'snipe_nuke') {
      const interval = p === 'boss_melter' ? 2000 : p === 'speed_clear' ? 4500 : 3200;
      if (hasPrimaryClear && p !== 'boss_melter') {
        conds.push({ type: 'monster_rarity', operator: '>=', value: 2, stringValue: '' });
      }
      conds.push({ type: 'cast_interval_ms', operator: '>=', value: interval, stringValue: '' });
      if (subtype === 'snipe_nuke') {
        conds.push({ type: 'perfectWindow', operator: '==', value: 1, stringValue: '' });
      }
    } else if (hasPrimaryClear) {
      const interval = p === 'boss_melter' ? 2200 : p === 'speed_clear' ? 3600 : 2800;
      conds.push({ type: 'cast_interval_ms', operator: '>=', value: interval, stringValue: '' });
    }
  } else if (role === 'mobility') {
    conds.push({ type: 'cast_interval_ms', operator: '>=', value: 3000, stringValue: '' });
  }
  return conds;
}

function _autoFlowStepBytes(skill, wsIdx) {
  const pb = Array.isArray(skill.packetBytes) ? skill.packetBytes : _resolveAutoFlowPacketBytes(skill);
  if (!pb) return [];
  return normalizeSkillBytes(pb, wsIdx) || Array.from(pb);
}

function buildAutoFlowStepFromSkill(skill, cls, profile, hasPrimaryClear) {
  const ws = resolveWeaponSetOf(skill) || 1;
  const wsIdx = (ws - 1) & 1;
  const targetMode =
    cls.role === 'guard' || cls.role === 'buff' ? 'self' : cls.role === 'corpse' ? 'dead_target' : 'target';
  const step = {
    schemaVersion: 2,
    autoGenerated: true,
    autoRole: cls.role,
    autoRoleLabel: cls.label,
    autoRoleTone: cls.tone,
    enabled: true,
    name: cls.displayName,
    skillName: skill.skillName || null,
    resolvedName: skill.resolvedName || null,
    grantedEffect: skill.grantedEffect || null,
    skillId: skill.typeId || null,
    packetBytes: _autoFlowStepBytes(skill, wsIdx),
    typeId: skill.typeId || 0,
    weaponSet: ws,
    targetMode,
    conditions: buildAutoFlowStepConditions(cls, profile, hasPrimaryClear),
  };
  if (cls.subtype === 'snipe_nuke') {
    step.channeled = true;
    step.channelTimeoutMs = 1800;
  }
  return step;
}

export function autoBuildSmartRotation(skills, opts = {}) {
  const profile = normalizeAutoFlowProfile(opts?.profile);
  const excludedKeys = opts?.excludedKeys && typeof opts.excludedKeys === 'object' ? opts.excludedKeys : {};
  const includedKeys = opts?.includedKeys && typeof opts.includedKeys === 'object' ? opts.includedKeys : {};
  const preferWs = opts?.preferActiveWeaponSet !== false;
  const activeWs = opts?.activeWeaponSet === 1 || opts?.activeWeaponSet === 2 ? opts.activeWeaponSet : 0;

  if (!Array.isArray(skills) || skills.length === 0) {
    return { profile, steps: [], detected: [], skippedCount: 0, summary: '' };
  }

  let skippedCount = 0;
  const rawCandidates = [];
  for (let i = 0; i < skills.length; i++) {
    const s = skills[i];
    const cls = classifySkillForAutoFlow(s);
    if (cls.role === 'skip') {
      skippedCount++;
      continue;
    }
    rawCandidates.push({ skill: s, cls, ws: resolveWeaponSetOf(s) || 1, order: i });
  }

  let pool = rawCandidates;
  if (preferWs && activeWs > 0) {
    const onActiveWs = rawCandidates.filter((c) => c.ws === activeWs);
    if (onActiveWs.length > 0) pool = onActiveWs;
  }

  const byKey = new Map();
  for (let i = 0; i < pool.length; i++) {
    const item = pool[i];
    const prev = byKey.get(item.cls.key);
    const curUsable = item.skill.canUse !== false && item.skill.isBlocked !== true;
    const prevUsable = prev ? prev.skill.canUse !== false && prev.skill.isBlocked !== true : false;
    if (!prev || (curUsable && !prevUsable)) {
      byKey.set(item.cls.key, item);
    }
  }

  const deduped = Array.from(byKey.values());
  deduped.sort((a, b) => {
    if (a.cls.tier !== b.cls.tier) return a.cls.tier - b.cls.tier;
    const sa = Number.isFinite(Number(a.skill.skillSlot)) ? Number(a.skill.skillSlot) : a.order;
    const sb = Number.isFinite(Number(b.skill.skillSlot)) ? Number(b.skill.skillSlot) : b.order;
    if (sa !== sb) return sa - sb;
    return a.order - b.order;
  });

  let hasPrimaryClear = false;
  for (let i = 0; i < deduped.length; i++) {
    const item = deduped[i];
    const isIncluded = item.cls.autoExcluded
      ? includedKeys[item.cls.key] === true
      : excludedKeys[item.cls.key] !== true;
    if (isIncluded && item.cls.role === 'clear') {
      hasPrimaryClear = true;
      break;
    }
  }

  const steps = [];
  const detected = [];
  for (let i = 0; i < deduped.length; i++) {
    const item = deduped[i];
    const isIncluded = item.cls.autoExcluded
      ? includedKeys[item.cls.key] === true
      : excludedKeys[item.cls.key] !== true;
    const step = isIncluded ? buildAutoFlowStepFromSkill(item.skill, item.cls, profile, hasPrimaryClear) : null;
    if (step) steps.push(step);
    detected.push({
      key: item.cls.key,
      name: item.cls.displayName,
      role: item.cls.role,
      roleLabel: item.cls.label,
      roleTone: item.cls.tone,
      weaponSet: item.ws,
      included: isIncluded,
      autoExcluded: item.cls.autoExcluded,
      step,
    });
  }

  const summary = steps.map((st) => st.name).join(' -> ');
  return { profile, steps, detected, skippedCount, summary };
}

function computeAutoFlowSignature(skills, activeWs, cfg) {
  let sig = `${cfg.enabled ? 1 : 0}|${cfg.profile}|${cfg.preferActiveWeaponSet ? 1 : 0}|ws${activeWs}|`;
  if (Array.isArray(skills)) {
    for (let i = 0; i < skills.length; i++) {
      const s = skills[i];
      if (!s) continue;
      const pb = Array.isArray(s.packetBytes) ? `${s.packetBytes[0]},${s.packetBytes[1]},${s.packetBytes[3]}` : '';
      sig += `${s.grantedEffect || s.skillName || s.resolvedName || s.typeId || ''}:${pb}:${s.isDisabled ? 0 : 1};`;
    }
  }
  const ex = Object.keys(cfg.excluded || {});
  if (ex.length > 0) sig += `|ex:${ex.sort().join(',')}`;
  const inc = Object.keys(cfg.included || {});
  if (inc.length > 0) sig += `|in:${inc.sort().join(',')}`;
  return sig;
}

function getCachedAutoFlowResult(player = null) {
  const skills = getActiveSkills();
  const ws = _autoFlowConfig.preferActiveWeaponSet ? getActiveWeaponSetHint(player) : 0;
  if (_autoFlowCacheSig !== '' && skills === _autoFlowSkillsRef && skills === _adaptOut && ws === _autoFlowWsRef) {
    return _autoFlowCacheResult;
  }
  _autoFlowSkillsRef = skills;
  _autoFlowWsRef = ws;
  const sig = computeAutoFlowSignature(skills, ws, _autoFlowConfig);
  if (sig !== _autoFlowCacheSig) {
    _autoFlowCacheSig = sig;
    _autoFlowCacheResult = autoBuildSmartRotation(skills, {
      profile: _autoFlowConfig.profile,
      activeWeaponSet: ws,
      preferActiveWeaponSet: _autoFlowConfig.preferActiveWeaponSet,
      excludedKeys: _autoFlowConfig.excluded,
      includedKeys: _autoFlowConfig.included,
    });
  }
  return _autoFlowCacheResult;
}

function getEffectiveRotationSteps(player = null) {
  if (!_autoFlowConfig.enabled) return rotations;
  return getCachedAutoFlowResult(player).steps;
}

export function getAutoFlowState(player = null) {
  if (!_rotationsLoaded && rotations.length === 0) {
    loadRotations();
  }
  const res = getCachedAutoFlowResult(player);
  return {
    enabled: !!_autoFlowConfig.enabled,
    profile: _autoFlowConfig.profile,
    preferActiveWeaponSet: _autoFlowConfig.preferActiveWeaponSet !== false,
    customStepCount: rotations.length,
    stepCount: res.steps.length,
    steps: res.steps,
    detected: res.detected,
    skippedCount: res.skippedCount,
    summary: res.summary,
  };
}

export function setAutoFlowEnabled(on) {
  _autoFlowConfig.enabled = Boolean(on);
  _autoFlowCacheSig = '';
  saveRotations();
  return _autoFlowConfig.enabled;
}

export function setAutoFlowProfile(profile) {
  _autoFlowConfig.profile = normalizeAutoFlowProfile(profile);
  _autoFlowCacheSig = '';
  saveRotations();
  return _autoFlowConfig.profile;
}

export function toggleAutoFlowSkillExcluded(skillKey, autoExcludedByDefault = false) {
  const k = String(skillKey || '')
    .trim()
    .toLowerCase();
  if (!k) return false;
  if (autoExcludedByDefault) {
    if (_autoFlowConfig.included[k]) delete _autoFlowConfig.included[k];
    else _autoFlowConfig.included[k] = true;
  } else {
    if (_autoFlowConfig.excluded[k]) delete _autoFlowConfig.excluded[k];
    else _autoFlowConfig.excluded[k] = true;
  }
  _autoFlowCacheSig = '';
  saveRotations();
  return true;
}

export function convertAutoFlowToCustomPipeline(player = null) {
  const res = getCachedAutoFlowResult(player);
  if (!res.steps || res.steps.length === 0) return 0;
  rotations = res.steps.map((st) => {
    const copy = deepClone(st);
    delete copy.autoGenerated;
    delete copy.autoRole;
    delete copy.autoRoleLabel;
    delete copy.autoRoleTone;
    return migrateSkillEntry(copy);
  });
  _autoFlowConfig.enabled = false;
  _autoFlowCacheSig = '';
  editingIndex = -1;
  editChannelTimeoutSkillIdx = -1;
  saveRotations();
  return rotations.length;
}

function loadRotations() {
  _rotationsLoaded = true;
  try {
    const parsed = rotationStore.reload();
    if (parsed && typeof parsed === 'object') {
      availableRotations = Object.keys(parsed).filter((k) => !k.startsWith('_'));
      const rawList = Array.isArray(parsed[currentRotationName]) ? parsed[currentRotationName] : [];
      rotations = rawList.map(migrateSkillEntry);
      if (parsed._autoFlow && typeof parsed._autoFlow === 'object') {
        _autoFlowConfig = normalizeAutoFlowConfig(parsed._autoFlow);
      } else {
        _autoFlowConfig = normalizeAutoFlowConfig({ enabled: rotations.length === 0 });
      }
      _autoFlowCacheSig = '';
      return;
    }
  } catch (_) {
    console.log('[Rotation] No saved rotations, starting fresh');
  }
  rotations = [];
  availableRotations = [];
  _autoFlowConfig = normalizeAutoFlowConfig({ enabled: true });
  _autoFlowCacheSig = '';
}

function saveRotations() {
  try {
    const data = rotationStore.get();
    data[currentRotationName] = rotations.map(migrateSkillEntry);
    data._autoFlow = {
      enabled: !!_autoFlowConfig.enabled,
      profile: _autoFlowConfig.profile,
      preferActiveWeaponSet: _autoFlowConfig.preferActiveWeaponSet !== false,
      excluded: { ..._autoFlowConfig.excluded },
      included: { ..._autoFlowConfig.included },
    };
    if (!availableRotations.includes(currentRotationName)) {
      availableRotations.push(currentRotationName);
    }
    rotationStore.setData(data);
    rotationStore.flush(true);
  } catch (e) {
    console.error('[Rotation] Failed to save:', e);
  }
}

function switchRotation(rotationName) {
  saveRotations();
  currentRotationName = rotationName || 'default';
  rotationNameText = currentRotationName;
  editingIndex = -1;
  editChannelTimeoutSkillIdx = -1;
  loadRotations();
}

function deleteRotationProfile(rotName) {
  if (!rotName || rotName === 'default') return;
  try {
    const data = rotationStore.get();
    delete data[rotName];
    rotationStore.setData(data);
    rotationStore.flush(true);
    availableRotations = Object.keys(data).filter((k) => !k.startsWith('_'));
    if (currentRotationName === rotName) {
      currentRotationName = 'default';
      rotationNameText = 'default';
      editingIndex = -1;
      editChannelTimeoutSkillIdx = -1;
      loadRotations();
    }
  } catch (e) {
    console.error('[Rotation] Failed to delete profile:', e);
  }
}

const DEMON_FORM_SKILL_RX = /\bdemon[\s_]*form\b/i;

export function deriveShapeshiftForm(player) {
  const buffs = Array.isArray(player?.buffs) ? player.buffs : [];
  for (let i = 0; i < buffs.length; i++) {
    const bn = String(buffs[i]?.name || buffs[i] || '').toLowerCase();
    if (!bn) continue;
    if (bn.includes('demon_form') || bn === 'demonform') return 'demon';
    if (bn.includes('shapeshift_bear') || bn.includes('bear_form') || bn === 'werebear') return 'bear';
    if (bn.includes('shapeshift_wolf') || bn.includes('wolf_form') || bn.includes('werewolf')) return 'wolf';
    if (bn.includes('shapeshift_wyvern') || bn.includes('wyvern_form')) return 'wyvern';
  }
  return 'human';
}

export function isDemonFormRetoggleBlocked(skill, player) {
  if (!skill || skill.allowDemonUntoggle === true) return false;
  const nm = `${skill.name || ''} ${skill.skillName || ''}`;
  if (!DEMON_FORM_SKILL_RX.test(nm)) return false;
  return deriveShapeshiftForm(player) === 'demon';
}

function matchesShapeshiftFormTarget(actualForm, wantedRaw) {
  const wanted = String(wantedRaw || '')
    .trim()
    .toLowerCase();
  if (!wanted) return false;
  if (wanted === 'any' || wanted === 'any_shifted' || wanted === 'shifted') {
    return actualForm !== 'human';
  }
  return actualForm === wanted;
}

const _singleBuffBuf = [null];

function hasBuffCaseInsensitive(buffs, needleRaw) {
  if (!Array.isArray(buffs) || buffs.length === 0) return false;
  const needle = String(needleRaw || '').trim();
  if (!needle) return false;
  if (NEEDLE_ALLOWS_META_RX.test(needle)) {
    return matchesBuffCondition(buffs, needle);
  }
  for (let i = 0; i < buffs.length; i++) {
    const entry = buffs[i];
    if (!entry) continue;
    const raw = typeof entry === 'string' ? entry : entry.name;
    if (raw && BUFF_POSITIVE_EXCLUDE_RX.test(String(raw))) continue;
    _singleBuffBuf[0] = entry;
    const ok = matchesBuffCondition(_singleBuffBuf, needle);
    _singleBuffBuf[0] = null;
    if (ok) return true;
  }
  return false;
}

function readBuffTimeLeftSec(entity, needleRaw) {
  const buffs = Array.isArray(entity?.buffs) ? entity.buffs : [];
  const needle = String(needleRaw || '').trim();
  if (!needle || buffs.length === 0) return 0;
  const allowMeta = NEEDLE_ALLOWS_META_RX.test(needle);
  let bestSec = -1;
  for (let i = 0; i < buffs.length; i++) {
    const b = buffs[i];
    if (!b) continue;
    if (!allowMeta) {
      const raw = typeof b === 'string' ? b : b.name;
      if (raw && BUFF_POSITIVE_EXCLUDE_RX.test(String(raw))) continue;
    }
    _singleBuffBuf[0] = b;
    const matched = matchesBuffCondition(_singleBuffBuf, needle);
    _singleBuffBuf[0] = null;
    if (!matched) continue;
    const rawTl = Number(b.timeLeft);
    const totalT = Number(b.totalTime);
    if (b.isInfinite === true || (!(rawTl > 0) && !(totalT > 0))) {
      return Number.POSITIVE_INFINITY;
    }
    const rate = Number(b.rate);
    const effSec = rawTl > 0 && Number.isFinite(rate) && rate > 0.05 && rate !== 1 ? rawTl / rate : Math.max(0, rawTl);
    if (effSec > bestSec) bestSec = effSec;
  }
  return bestSec >= 0 ? bestSec : 0;
}

function readBuffStacks(player, needleRaw) {
  const buffs = Array.isArray(player?.buffs) ? player.buffs : [];
  const needle = String(needleRaw || '').trim();
  if (!needle || buffs.length === 0) return 0;
  const allowMeta = NEEDLE_ALLOWS_META_RX.test(needle);
  let maxStacks = 0;
  for (let i = 0; i < buffs.length; i++) {
    const b = buffs[i];
    if (!b) continue;
    if (!allowMeta) {
      const raw = typeof b === 'string' ? b : b.name;
      if (raw && BUFF_POSITIVE_EXCLUDE_RX.test(String(raw))) continue;
    }
    _singleBuffBuf[0] = b;
    const matched = matchesBuffCondition(_singleBuffBuf, needle);
    _singleBuffBuf[0] = null;
    if (matched) {
      const rawN = Number(b.charges ?? b.stacks);
      const n = Number.isFinite(rawN) && rawN > 0 ? rawN : 1;
      if (n > maxStacks) maxStacks = n;
    }
  }
  return maxStacks;
}

function readComboStacks(player) {
  const fromBuff = Math.max(
    readBuffStacks(player, 'tempest_bell'),
    readBuffStacks(player, 'combo_stacks'),
    readBuffStacks(player, 'combo')
  );
  const fromLedger = _rotationComboLedger.built(Date.now());
  return Math.max(fromBuff, fromLedger);
}

const CHARGE_CUR_STAT_ID = Object.freeze({
  endurance: 5,
  frenzy: 6,
  power: 7,
});

function readChargeCount(player, chargeName) {
  const buffs = Array.isArray(player?.buffs) ? player.buffs : [];
  const needle = chargeName.toLowerCase();
  let total = 0;
  for (let i = 0; i < buffs.length; i++) {
    const b = buffs[i];
    if (b && b.name && String(b.name).toLowerCase().includes(needle)) {
      total = Math.max(total, Number(b.charges ?? b.stacks ?? 1) || 0);
    }
  }
  if (total <= 0) {
    const statId = needle.includes('endurance')
      ? CHARGE_CUR_STAT_ID.endurance
      : needle.includes('frenzy')
        ? CHARGE_CUR_STAT_ID.frenzy
        : needle.includes('power')
          ? CHARGE_CUR_STAT_ID.power
          : 0;
    if (statId > 0) {
      const statMap = typeof POE2Cache.getStatMap === 'function' ? POE2Cache.getStatMap() : null;
      const fromStat = Math.max(0, Math.trunc(readCombatStat(player, statId, statMap)));
      if (fromStat > total) total = fromStat;
    }
  }
  return total;
}

function compareNumeric(actual, operator, threshold) {
  if (!Number.isFinite(threshold)) return false;
  if (actual === Number.POSITIVE_INFINITY) {
    return operator === '>' || operator === '>=' || operator === '!=';
  }
  if (!Number.isFinite(actual)) return false;
  switch (operator) {
    case '>':
      return actual > threshold;
    case '<':
      return actual < threshold;
    case '>=':
      return actual >= threshold;
    case '<=':
      return actual <= threshold;
    case '==':
      return Math.abs(actual - threshold) < 0.01;
    case '!=':
      return Math.abs(actual - threshold) >= 0.01;
    default:
      return false;
  }
}

const _rbFreezeScratch = {};
const _rbBarsScratch = {};
const _rbChanReleaseScratch = {};
const _rbChanArbiterScratch = {};

export function readTargetFreezePct(target, poe2Api = null) {
  if (!target) return 0;
  const buffs = Array.isArray(target.buffs) ? target.buffs : [];
  if (hasBuffCaseInsensitive(buffs, 'frozen')) return 100;
  const actorPtr = Number(target.actorComponentPtr || 0);
  const api = poe2Api || (typeof POE2Cache.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() : null);
  if (!api || !isUserPtr(actorPtr)) return 0;
  if (POE2Cache.inLoadingTransition || !isInGameMemorySafe(api)) return 0;
  const frz = readActorFreezeBuildup(api, actorPtr, _rbFreezeScratch);
  return frz.isValid && frz.buildupPct !== null ? frz.buildupPct : 0;
}

function evalMonsterCondition(type, condition, target) {
  if (!target) return _condHandled(false);
  if (type === 'monster_health_pct') {
    const mh = Number(target.healthMax);
    const ch = Number(target.healthCurrent);
    if (!Number.isFinite(mh) || mh <= 0 || !Number.isFinite(ch)) return _condHandled(false);
    return _condActual((ch / mh) * 100);
  }
  if (type === 'monster_max_health') return _condActual(Number(target.healthMax) || 0);
  if (type === 'monster_current_health') return _condActual(Number(target.healthCurrent) || 0);
  if (type === 'monster_rarity') return _condActual(Number(target.rarity) || 0);
  if (type === 'monster_has_buff' || type === 'monster_missing_buff') {
    const needle = String(condition.stringValue || '').trim();
    if (!needle) return _condHandled(false);
    const buffs = Array.isArray(target.buffs) ? target.buffs : [];
    const present = hasBuffCaseInsensitive(buffs, needle);
    return _condHandled(type === 'monster_has_buff' ? present : !present);
  }
  if (type === 'monster_debuff_time_left') {
    const needle = String(condition.stringValue || '').trim();
    if (!needle) return _condHandled(false);
    return _condActual(readBuffTimeLeftSec(target, needle));
  }
  if (type === 'monster_cullable') {
    const mh = Number(target.healthMax);
    const ch = Number(target.healthCurrent);
    if (!Number.isFinite(mh) || mh <= 0 || !Number.isFinite(ch) || ch <= 0) return _condHandled(false);
    const cullThresh = [0.3, 0.2, 0.1, 0.05];
    const r = Math.max(0, Math.min(3, Number(target.rarity) || 0));
    return _condHandled(ch / mh <= cullThresh[r]);
  }
  if (type === 'monster_stunnable') {
    if (target.isPrimedForStun === true) return _condHandled(true);
    const buffs = Array.isArray(target.buffs) ? target.buffs : [];
    if (hasBuffCaseInsensitive(buffs, 'primed_for_stun')) return _condHandled(true);
    const r = Math.max(0, Math.min(3, Number(target.rarity) || 0));
    if (Number.isFinite(target.staggerCurrent) && Number.isFinite(target.staggerMax) && target.staggerMax > 0) {
      const stunThresh = [0.4, 0.5, 0.6, 0.7];
      return _condHandled(target.staggerCurrent / target.staggerMax >= stunThresh[r]);
    }
    const actorPtr = Number(target.actorComponentPtr || 0);
    const api = typeof POE2Cache.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() : null;
    if (api && isUserPtr(actorPtr) && !POE2Cache.inLoadingTransition && isInGameMemorySafe(api)) {
      const bars = readActorBuildupBars(api, actorPtr, r, _rbBarsScratch);
      if (bars.heavyStun.isValid) {
        return _condHandled(Boolean(bars.heavyStun.primed));
      }
    }
    return _condHandled(false);
  }
  if (type === 'monster_freeze_buildup_pct') {
    return _condActual(readTargetFreezePct(target));
  }
  if (type === 'monster_primed_for_freeze') {
    const buffs = Array.isArray(target.buffs) ? target.buffs : [];
    if (hasBuffCaseInsensitive(buffs, 'frozen')) return _condHandled(false);
    if (hasBuffCaseInsensitive(buffs, 'primed_for_freeze')) return _condHandled(true);
    const pct = readTargetFreezePct(target);
    return _condHandled(pct >= 80 && pct < 100);
  }
  return null;
}

const _condRes = { handled: false, actual: 0, result: false };
function _condActual(actual) {
  _condRes.handled = false;
  _condRes.actual = actual;
  _condRes.result = false;
  return _condRes;
}
function _condHandled(result) {
  _condRes.handled = true;
  _condRes.actual = 0;
  _condRes.result = result;
  return _condRes;
}

function evalPlayerVitalCondition(type, condition, player) {
  if (!player) return _condHandled(false);
  if (type === 'player_health') {
    const v = computeEffectiveVitals(POE2Cache.getRawPOE2(), player, null, POE2Cache);
    if (!v.vitalsValid) return _condHandled(false);
    return _condActual(v.isCiEbMom ? v.manaPct : v.isCI ? v.esPct : v.hpPct);
  }
  if (type === 'player_mana') return _condActual(player.manaCurrent || 0);
  if (type === 'player_mana_pct') {
    const v = computeEffectiveVitals(POE2Cache.getRawPOE2(), player, null, POE2Cache);
    if (!v.vitalsValid || v.manaMax <= 0) return _condHandled(false);
    return _condActual(v.manaPct);
  }
  if (type === 'player_es') {
    const esm = Number(player.esMax);
    const esc = Number(player.esCurrent);
    if (!Number.isFinite(esm) || esm <= 0 || !Number.isFinite(esc)) return _condHandled(false);
    return _condActual((esc / esm) * 100);
  }
  if (type === 'player_spirit_pct') {
    const v = computeEffectiveVitals(POE2Cache.getRawPOE2(), player, null, POE2Cache);
    if (!(v.spiritMax > 0)) return _condHandled(false);
    return _condActual(v.spiritPct);
  }
  if (type === 'player_rage') return _condActual(Number(player.rageCurrent) || 0);
  if (type === 'player_rage_pct') {
    const rm = Number(player.rageMax);
    const rc = Number(player.rageCurrent);
    if (!Number.isFinite(rm) || rm <= 0 || !Number.isFinite(rc)) return _condHandled(false);
    return _condActual((rc / rm) * 100);
  }
  if (type === 'player_power_charges') return _condActual(readChargeCount(player, 'power_charge'));
  if (type === 'player_frenzy_charges') return _condActual(readChargeCount(player, 'frenzy_charge'));
  if (type === 'player_endurance_charges') {
    return _condActual(readChargeCount(player, 'endurance_charge'));
  }
  if (type === 'player_combo_stacks') {
    return _condActual(readComboStacks(player));
  }
  if (type === 'player_has_buff' || type === 'player_missing_buff') {
    const needle = String(condition.stringValue || '').trim();
    if (!needle) return _condHandled(false);
    const buffs = Array.isArray(player.buffs) ? player.buffs : [];
    const present = hasBuffCaseInsensitive(buffs, needle);
    return _condHandled(type === 'player_has_buff' ? present : !present);
  }
  if (type === 'player_buff_stacks') {
    const needle = String(condition.stringValue || '').trim();
    if (!needle) return _condHandled(false);
    return _condActual(readBuffStacks(player, needle));
  }
  if (type === 'player_buff_time_left') {
    const needle = String(condition.stringValue || '').trim();
    if (!needle) return _condHandled(false);
    return _condActual(readBuffTimeLeftSec(player, needle));
  }
  if (type === 'player_shapeshift_form' || type === 'player_not_shapeshift_form') {
    const wanted = String(condition.stringValue || '').trim();
    if (!wanted) return _condHandled(false);
    const form = deriveShapeshiftForm(player);
    const matched = matchesShapeshiftFormTarget(form, wanted);
    return _condHandled(type === 'player_shapeshift_form' ? matched : !matched);
  }
  if (type === 'player_weapon_set') {
    const activeWs = getActiveWeaponSetHint(player);
    if (activeWs !== 1 && activeWs !== 2) return _condHandled(false);
    return _condActual(activeWs);
  }
  return null;
}

function countNearbyDeployables(condition, player, target) {
  const rawNeedle = String(condition.stringValue || '').trim();
  if (!rawNeedle) return _condHandled(false);
  const needle = rawNeedle.toLowerCase();
  const compactNeedle = needle.replace(_RX_H5, '');
  const aliasToken = Object.prototype.hasOwnProperty.call(DEPLOYABLE_ALIASES, compactNeedle)
    ? DEPLOYABLE_ALIASES[compactNeedle]
    : '';
  const aliasLower = aliasToken ? aliasToken.toLowerCase() : '';
  const radius = parseFloat(condition.radius) || 60;
  const cx = target && Number.isFinite(target.gridX) ? target.gridX : player ? player.gridX : undefined;
  const cy = target && Number.isFinite(target.gridY) ? target.gridY : player ? player.gridY : undefined;
  if (!Number.isFinite(cx) || !Number.isFinite(cy)) return _condHandled(false);
  const r2 = radius * radius;
  const deps = getNearbyDeployables();
  const sharedLen = (POE2Cache.getSharedEntities() || []).length;
  const candidates =
    sharedLen >= 128 && typeof POE2Cache.getEntities === 'function'
      ? deps.concat(
          POE2Cache.getEntities({
            nameContains: aliasToken || rawNeedle,
            maxDistance: Math.min(300, radius + 40),
            lightweight: true,
          }) || []
        )
      : deps;
  const seen = sharedLen >= 128 ? new Set() : null;
  let cnt = 0;
  for (let i = 0; i < candidates.length; i++) {
    const e = candidates[i];
    if (!e || e.isLocalPlayer || !Number.isFinite(e.gridX) || !Number.isFinite(e.gridY)) continue;
    if (seen) {
      const dedupKey = e.id !== undefined ? `id:${e.id}` : `${Math.round(e.gridX)},${Math.round(e.gridY)},${e.name}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);
    }
    const hay = String(e.baseEntityPath || e.path || e.name || '').toLowerCase();
    const hayCompact = hay.replace(_RX_H5, '');
    const matched =
      hay.includes(needle) ||
      (compactNeedle.length >= 3 && hayCompact.includes(compactNeedle)) ||
      (aliasLower && hay.includes(aliasLower));
    if (!matched) continue;
    const dx = e.gridX - cx;
    const dy = e.gridY - cy;
    if (dx * dx + dy * dy <= r2) cnt++;
  }
  return _condActual(cnt);
}

function evalSpatialOrAmmoCondition(type, condition, player, target) {
  if (type === 'crossbow_ammo_loaded') {
    const t = String(condition.stringValue || '').trim();
    return _condHandled(t.length > 0 && POE2Cache.isCrossbowAmmoLoaded(t));
  }
  if (type === 'crossbow_ammo_not_loaded') {
    const ammo = POE2Cache.getCrossbowAmmo();
    const t = String(condition.stringValue || '').trim();
    return _condHandled(Boolean(ammo && t.length > 0 && !POE2Cache.isCrossbowAmmoLoaded(t)));
  }
  if (type === 'crossbow_bolts') {
    const ammo = POE2Cache.getCrossbowAmmo();
    if (!ammo) return _condHandled(false);
    return _condActual(ammo.loaded ? Number(ammo.loaded.bolts) || 0 : 0);
  }
  if (type === 'nearby_monster_count') {
    const radius = parseFloat(condition.radius) || 30;
    const cx = target && Number.isFinite(target.gridX) ? target.gridX : player ? player.gridX : undefined;
    const cy = target && Number.isFinite(target.gridY) ? target.gridY : player ? player.gridY : undefined;
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) return _condHandled(false);
    const r2 = radius * radius;
    let cnt = 0;
    const mons = getNearbyMonsters();
    for (let i = 0; i < mons.length; i++) {
      const m = mons[i];
      if (!m.isAlive || !Number.isFinite(m.gridX) || !Number.isFinite(m.gridY)) continue;
      const dx = m.gridX - cx;
      const dy = m.gridY - cy;
      if (dx * dx + dy * dy <= r2) cnt++;
    }
    return _condActual(cnt);
  }
  if (type === 'nearby_deployable_count') {
    return countNearbyDeployables(condition, player, target);
  }
  return null;
}

function evaluateCondition(condition, player, target, distance, skill, now) {
  if (!condition || !condition.type) return false;
  const { type, operator, value } = condition;
  if (now === undefined) now = Date.now();
  if (type === 'always' || type === 'perfectWindow') return true;

  if (type === 'cast_interval_ms') {
    const intervalMs = parseFloat(value) || 0;
    if (!skill) return true;
    return now - (_lastCastAt[_skillKey(skill)] || 0) >= intervalMs;
  }

  let res;
  if (type === 'distance') {
    res = _condActual(distance);
  } else if (type.startsWith('monster_')) {
    res = evalMonsterCondition(type, condition, target);
  } else if (type.startsWith('player_')) {
    res = evalPlayerVitalCondition(type, condition, player);
  } else {
    res = evalSpatialOrAmmoCondition(type, condition, player, target);
  }

  if (!res) return false;
  if (res.handled) return Boolean(res.result);
  return compareNumeric(res.actual, operator, parseFloat(value) || 0);
}

function checkConditions(skill, player, target, distance) {
  if (!skill.conditions || skill.conditions.length === 0) return true;
  const now = Date.now();
  for (let i = 0; i < skill.conditions.length; i++) {
    if (!evaluateCondition(skill.conditions[i], player, target, distance, skill, now)) return false;
  }
  return true;
}

function _channelThreatNear() {
  if (!CHANNEL_THREAT_INTERRUPT_ON) return false;
  try {
    if (Date.now() - (POE2Cache.channelThreatAt || 0) > CHANNEL_THREAT_FRESH_MS) return false;
    const d = POE2Cache.channelThreatD;
    return typeof d === 'number' && d <= CHANNEL_THREAT_R;
  } catch (_) {
    return false;
  }
}

function _perfectWindowOpen(player, ch) {
  try {
    if (!player) return false;
    const api = POE2Cache.getRawPOE2();
    const anim =
      api && !POE2Cache.inLoadingTransition && isInGameMemorySafe(api) ? readAnimationStage(api, player) : null;
    if (anim && typeof anim.stage === 'number' && anim.stage > (ch.stageThreshold || 20)) {
      return true;
    }
    if (
      typeof player.animationProgress === 'number' &&
      typeof player.animationDuration === 'number' &&
      player.animationDuration > 0
    ) {
      const frac = player.animationProgress / player.animationDuration;
      if (frac >= 0.85 && frac <= 0.99) return true;
    }
    return false;
  } catch (_) {
    return false;
  }
}

function _hasPerfectWindowCond(skill) {
  return !!(skill && skill.conditions && skill.conditions.some((c) => c && c.type === 'perfectWindow'));
}

function _isChannelTargetDead(e) {
  if (e.isAlive === false || e.isDead === true) return true;
  const maxHp = Number(e.healthMax);
  const maxEs = Number(e.esMax);
  const hasPool = (Number.isFinite(maxHp) && maxHp > 0) || (Number.isFinite(maxEs) && maxEs > 0);
  if (hasPool) {
    const hp = (Number(e.healthCurrent) || 0) + (Number(e.esCurrent) || 0);
    return hp <= 0;
  }
  return false;
}

function _findTargetInList(list, targetId) {
  if (!Array.isArray(list)) return null;
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (e && e.id === targetId) return e;
  }
  return null;
}

function _channelTargetGone(targetId) {
  if (!targetId) return false;
  try {
    const cachedHit =
      (typeof POE2Cache.getHostileMonsters === 'function' &&
        _findTargetInList(POE2Cache.getHostileMonsters(300), targetId)) ||
      (typeof POE2Cache.getSharedEntities === 'function' && _findTargetInList(POE2Cache.getSharedEntities(), targetId));
    if (cachedHit) {
      if (_activeChannel) _activeChannel.missFrames = 0;
      return _isChannelTargetDead(cachedHit);
    }
    const allMons = POE2Cache.getEntities({ type: 'Monster', maxDistance: 300, lightweight: true }) || [];
    const allHit = _findTargetInList(allMons, targetId);
    if (allHit) {
      if (_activeChannel) _activeChannel.missFrames = 0;
      return _isChannelTargetDead(allHit);
    }
    if (_activeChannel) {
      _activeChannel.missFrames = (_activeChannel.missFrames || 0) + 1;
      return _activeChannel.missFrames >= 2;
    }
    return true;
  } catch (_) {
    return false;
  }
}

function _hasChannelBuff(player, buffNeedle) {
  if (!player || !buffNeedle || !Array.isArray(player.buffs)) return false;
  return hasBuffCaseInsensitive(player.buffs, buffNeedle);
}

function _releaseChannel(player, reason) {
  const name = _activeChannel ? _activeChannel.skillName : '?';
  const api = POE2Cache.getRawPOE2();
  const memOk = !POE2Cache.inLoadingTransition && api && isInGameMemorySafe(api);
  const actorState =
    memOk && isUserPtr(player?.actorComponentPtr)
      ? readActorChannelState(api, player.actorComponentPtr, _rbChanReleaseScratch)
      : null;
  sendStopAction();
  console.log(
    `[Rotation] Channel released: ${name} (${reason}, stop sent, actorUsing=${!!actorState?.isUsingAbility})`
  );
  _activeChannel = null;
  _publishChannelHold(0);
}

function _maybeArmChannelRepress(key, targetId) {
  if (!key) return false;
  const now = Date.now();
  if (now - _channelRepressWindowAt > CHANNEL_REPRESS_WINDOW_MS) {
    _channelRepressWindowAt = now;
    _channelRepressCount = 0;
  }
  if (_channelRepressCount >= CHANNEL_REPRESS_MAX) return false;
  const player = POE2Cache.getLocalPlayer();
  const live = targetId ? !_channelTargetGone(targetId) : _hasLiveHostileNear(player, 120);
  if (!live) return false;
  _channelRepressCount++;
  _lastCastAt[key] = 0;
  console.log(`[Rotation] channel dropped early -> re-press armed (${_channelRepressCount}/${CHANNEL_REPRESS_MAX})`);
  return true;
}

export function resetChannel(reason = 'reset') {
  _rotStallHoldUntil = 0;
  _rotStallWakeFrame = -1;
  _rotTickAt = 0;
  if (_activeChannel) {
    _releaseChannel(POE2Cache.getLocalPlayer(), reason);
  } else {
    _publishChannelHold(0);
  }
}

try {
  if (typeof POE2Cache.stopAction !== 'function') {
    POE2Cache.stopAction = () => {
      const hadChannel = Boolean(_activeChannel) || POE2Cache.channelHoldActive === true;
      resetChannel('external-stop');
      if (!hadChannel) sendStopAction();
    };
  }
} catch (_) {}

export function channelArbiterTick() {
  if (STALL_WAKE_ON && isRotationWorldSafe()) {
    const swFrame = POE2Cache.getFrameNumber();
    if (!(swFrame > 0 && swFrame === _rotStallWakeFrame)) {
      _rotStallWakeFrame = swFrame;
      const swNow = Date.now();
      const swGap = _rotTickAt ? swNow - _rotTickAt : 0;
      _rotTickAt = swNow;
      const swP = POE2Cache.getLocalPlayer();
      const vit = swP ? computeEffectiveVitals(POE2Cache.getRawPOE2(), swP, null, POE2Cache) : null;
      if (vit && vit.vitalsValid) {
        const curPct = vit.guardedEhpPct;
        const hpDrop = _rotLastVitalPct - curPct;
        const gapThresh = Math.max(STALL_WAKE_GAP_MS, 2 * _rotTickGapEwma);
        if (
          swGap > gapThresh &&
          curPct / 100 < STALL_WAKE_HP_FRAC &&
          hpDrop >= STALL_WAKE_MIN_HP_DROP_PCT &&
          swNow - _rotLastStallWakeAt >= STALL_WAKE_COOLDOWN_MS
        ) {
          _rotStallHoldUntil = swNow + STALL_WAKE_HOLD_MS;
          _rotLastStallWakeAt = swNow;
          if (swNow - _rotStallLogAt > 5000) {
            _rotStallLogAt = swNow;
            console.log(`[Rotation] stall-wake ${swGap}ms (hp -${Math.round(hpDrop)}%) -> casts held 1.5s`);
          }
        }
        _rotLastVitalPct = curPct;
      }
      if (swGap > 0) {
        _rotTickGapEwma = 0.85 * _rotTickGapEwma + 0.15 * Math.min(swGap, 500);
      }
    }
  }
  if (!_activeChannel) return false;

  if (POE2Cache.inLoadingTransition) {
    sendStopAction();
    _activeChannel = null;
    _publishChannelHold(0);
    return false;
  }

  const elapsed = Date.now() - _activeChannel.startedAt;
  const player = POE2Cache.getLocalPlayer();
  if (!player) {
    if (elapsed > 500 || elapsed > _CHANNEL_STALE_MS) {
      _activeChannel = null;
      _publishChannelHold(0);
      return false;
    }
    return true;
  }

  if (
    player.isAlive === false ||
    player.isDead === true ||
    (player.healthMax > 0 && (player.healthCurrent || 0) <= 0)
  ) {
    _releaseChannel(player, 'player-dead');
    return false;
  }
  if (hasPlayerCrowdControlBuff(player)) {
    _releaseChannel(player, 'hard-cc');
    return false;
  }
  if (_activeChannel.channelUntilBuff && _activeChannel.channelUntilBuff !== true && elapsed > 120) {
    if (_hasChannelBuff(player, _activeChannel.channelUntilBuff)) {
      _releaseChannel(player, `buff "${_activeChannel.channelUntilBuff}" @${elapsed}ms`);
      return false;
    }
  }
  if (_activeChannel.targetId && elapsed > 300 && _channelTargetGone(_activeChannel.targetId)) {
    _releaseChannel(player, `target gone@${elapsed}ms`);
    return false;
  }
  if (elapsed > 350 && player.hasActiveAction === false) {
    const api = POE2Cache.getRawPOE2();
    const actorState =
      api && isInGameMemorySafe(api) && isUserPtr(player.actorComponentPtr)
        ? readActorChannelState(api, player.actorComponentPtr, _rbChanArbiterScratch)
        : null;
    if (!actorState || actorState.isUsingAbility === false) {
      const early = elapsed < _activeChannel.timeoutMs * 0.8;
      const tgtId = _activeChannel.targetId;
      const repressKey = _activeChannel.repressKey || '';
      _releaseChannel(player, `server-ended@${elapsed}ms`);
      if (early) _maybeArmChannelRepress(repressKey, tgtId);
      return false;
    }
  }
  if (elapsed > _CHANNEL_STALE_MS) {
    _releaseChannel(player, `stale ${elapsed}ms`);
    return false;
  }
  if (_activeChannel.perfectWindow && elapsed > 300 && _perfectWindowOpen(player, _activeChannel)) {
    _releaseChannel(player, `PERFECT WINDOW @${elapsed}ms`);
    return false;
  }
  if (CHANNEL_THREAT_INTERRUPT_ON && elapsed > 300 && _channelThreatNear()) {
    let thD;
    try {
      thD = Math.round(POE2Cache.channelThreatD || 0);
    } catch (_) {
      thD = 0;
    }
    _releaseChannel(player, `threat at ${thD}u`);
    return false;
  }
  if (elapsed >= _activeChannel.timeoutMs) {
    _releaseChannel(player, `timeout@${elapsed}ms`);
    return false;
  }
  return true;
}

function _getCooldowns(player) {
  if (POE2Cache.inLoadingTransition) return [];
  const api = POE2Cache.getRawPOE2();
  if (!api || !isInGameMemorySafe(api)) return [];
  const areaInfo = POE2Cache.getAreaInfo();
  if (areaInfo && areaInfo.isLoaded === false) return [];
  const pl = player || POE2Cache.getLocalPlayer();
  const cdsFrame = POE2Cache.getFrameNumber();
  if (cdsFrame > 0 && _cooldownsCacheFrame === cdsFrame && _cooldownsCache !== null) {
    return _cooldownsCache;
  }
  let cds = [];
  if (typeof api.getCooldowns === 'function') {
    try {
      const actorPtr = Number(pl?.actorComponentPtr) || 0;
      cds = (isUserPtr(actorPtr) ? api.getCooldowns(actorPtr) : api.getCooldowns()) || [];
    } catch (_) {
      cds = [];
    }
  }
  _cooldownsCache = cds;
  _cooldownsCacheFrame = cdsFrame;
  return cds;
}

function _hasReliableReadinessFlags(skills) {
  if (!Array.isArray(skills) || skills.length === 0) return false;
  let withFlags = 0;
  let anyTrue = false;
  for (let i = 0; i < skills.length; i++) {
    const s = skills[i];
    if (!s || (s.canUse === undefined && s.isReady === undefined)) continue;
    withFlags++;
    if (s.canUse === true || s.isReady === true || s.isDisabled === true || s.isBlocked === true) {
      anyTrue = true;
      break;
    }
  }
  if (withFlags >= 2 && !anyTrue) return false;
  return withFlags > 0;
}

function _scanSkillListReadiness(skills, normMarker, normSlot, expectedWs, subByte = -1) {
  if (!_hasReliableReadinessFlags(skills)) return null;
  let fallback = null;
  for (let i = 0; i < skills.length; i++) {
    const s = skills[i];
    if (!s || !Array.isArray(s.packetBytes) || s.packetBytes.length < 4) continue;
    const sm = s.packetBytes[0] === 0x85 ? 0x86 : s.packetBytes[0];
    if (sm !== normMarker || (s.packetBytes[1] & 0xff) !== normSlot) continue;
    const sws = resolveWeaponSetOf(s);
    if (sws && sws !== expectedWs) continue;
    if (s.canUse === undefined && s.isReady === undefined) continue;
    const rec = {
      canUse: s.canUse !== false,
      isReady: s.isReady !== false,
      blocked: s.isBlocked === true || s.isDisabled === true,
    };
    if (subByte >= 0 && (s.packetBytes[2] & 0xff) === subByte) return rec;
    if (!fallback || (fallback.blocked && !rec.blocked)) fallback = rec;
  }
  return fallback;
}

function _findMatchingNativeSkillReadiness(normMarker, normSlot, expectedWs, player = null, subByte = -1) {
  const fromActive = _scanSkillListReadiness(getActiveSkills(), normMarker, normSlot, expectedWs, subByte);
  if (fromActive) return fromActive;
  return _scanSkillListReadiness(_getNativeSkills(player), normMarker, normSlot, expectedWs, subByte);
}

function _isOnCd(pb, weaponIdx = 0, player = null) {
  const norm = normalizeSkillBytes(pb, weaponIdx);
  if (!norm) return false;
  const cds = _getCooldowns(player);
  const normMarker = norm[0] & 0xff;
  const normSlot = norm[1] & 0xff;
  const expectedWs = (weaponIdx & 1) + 1;
  const activeWs = player ? getActiveWeaponSetHint(player) : 0;
  const isInactiveWeaponSet = activeWs > 0 && expectedWs !== activeWs;
  const nativeReady = _findMatchingNativeSkillReadiness(normMarker, normSlot, expectedWs, player, norm[2] & 0xff);
  if (!isInactiveWeaponSet && nativeReady && (!nativeReady.canUse || !nativeReady.isReady || nativeReady.blocked)) {
    return true;
  }

  const statMap = typeof POE2Cache.getStatMap === 'function' ? POE2Cache.getStatMap() : null;
  const virtCdPct = readCombatStat(player, POE2_STAT_IDS.VIRTUAL_COOLDOWN_SPEED_PCT, statMap);
  const baseCdPct = readCombatStat(player, POE2_STAT_IDS.COOLDOWN_RECOVERY_PCT, statMap);
  const recoveryPct = virtCdPct !== 0 ? virtCdPct : baseCdPct;

  for (let i = 0; i < cds.length; i++) {
    const g = cds[i];
    if (!g) continue;

    const rawPd = g.packetData !== undefined ? g.packetData : g.packetId;
    let matchesKey;
    if (rawPd !== undefined) {
      let gMarker = (rawPd >>> 24) & 0xff;
      if (gMarker === 0x85) gMarker = 0x86;
      const gSlot = (rawPd >>> 16) & 0xff;
      matchesKey = gMarker === normMarker && gSlot === normSlot;
    } else {
      const slotVal = g.slot !== undefined ? g.slot : g.skillSlot;
      let gMarker = g.marker !== undefined ? Number(g.marker) & 0xff : normMarker;
      if (gMarker === 0x85) gMarker = 0x86;
      matchesKey = slotVal !== undefined && Number(slotVal) === normSlot && gMarker === normMarker;
    }
    if (!matchesKey) continue;

    if (rawPd !== undefined && (rawPd & 0xfe) === 0x40 && (rawPd & 1) !== (weaponIdx & 1)) continue;
    if (g.weaponSet !== undefined) {
      const rawWs = Number(g.weaponSet);
      const normWs = (rawWs & 0xfe) === 0x40 ? (rawWs & 1) + 1 : rawWs;
      if (normWs !== expectedWs) continue;
    }

    if (Array.isArray(g.timers) && g.timers.length > 0) {
      const wc = computeCooldownWallClock(g, recoveryPct);
      if (wc.onCooldown) {
        if (nativeReady && nativeReady.canUse && nativeReady.isReady && !nativeReady.blocked) {
          return false;
        }
        return true;
      }
      if (wc.activeCount > 0 && wc.availableUses > 0) {
        return false;
      }
    }
  }
  return false;
}

function buildRotationStepPacket(api, player, skill, packetBytes, weaponIdx, targetEntity, opts = null) {
  let targetMode = skill.targetMode || 'target';
  const forceCursor = !!(opts && opts.forceCursorAim);
  const cursorAimMode = (opts && opts.cursorAimMode) || 'cursor_cone';
  const cursorPos = (opts && opts.cursorPos) || null;
  const cursorDist = (opts && Number(opts.castRange)) || skill.directionDistance || 200;

  if (forceCursor && targetMode !== 'self' && targetMode !== 'dead_target' && targetMode !== 'dead_cursor_target') {
    const validTarget = Boolean(targetEntity && isValidServerEntityId(targetEntity.id));
    if (cursorAimMode === 'cursor_exact' || cursorAimMode === 'cursor_always') {
      targetMode = 'cursor';
    } else if (cursorAimMode === 'cursor_cone') {
      targetMode = validTarget ? 'target' : 'cursor';
    } else if (cursorAimMode === 'cursor_target_only') {
      targetMode = validTarget ? 'target' : 'cursor_target';
    }
  }

  switch (targetMode) {
    case 'self':
      return { pkt: buildSelfPacket(packetBytes, weaponIdx), castTargetId: 0, isCorpseCast: false };
    case 'direction': {
      const { dx, dy } = angleToDeltas(skill.directionAngle || 0, skill.directionDistance || 200);
      return { pkt: buildDirectionalPacket(packetBytes, dx, dy, weaponIdx), castTargetId: 0, isCorpseCast: false };
    }
    case 'cursor': {
      const mousePos =
        cursorPos ||
        (typeof ImGui !== 'undefined' && typeof ImGui.getMousePos === 'function' ? ImGui.getMousePos() : null);
      if (mousePos) {
        const cursorDeltas = projectCursorToGridDeltas(api, player, mousePos, cursorDist);
        if (cursorDeltas) {
          return {
            pkt: buildDirectionalPacket(packetBytes, cursorDeltas.dx, cursorDeltas.dy, weaponIdx),
            castTargetId: 0,
            isCorpseCast: false,
          };
        }
      }
      return { pkt: null, castTargetId: 0, isCorpseCast: false };
    }
    case 'dead_target': {
      const deadTarget = findNearestDeadEntity(skill.directionDistance || 300);
      if (deadTarget && deadTarget.id) {
        return {
          pkt: buildTargetPacket(packetBytes, deadTarget.id, deadTarget.gridX, deadTarget.gridY, weaponIdx),
          castTargetId: deadTarget.id,
          isCorpseCast: true,
        };
      }
      return { pkt: null, castTargetId: 0, isCorpseCast: false };
    }
    case 'cursor_target': {
      const cursorTarget = findAliveEntityNearestToCursor(skill.directionDistance || 500, cursorPos);
      if (cursorTarget && cursorTarget.id) {
        return {
          pkt: buildTargetPacket(packetBytes, cursorTarget.id, cursorTarget.gridX, cursorTarget.gridY, weaponIdx),
          castTargetId: cursorTarget.id,
          isCorpseCast: false,
        };
      }
      return { pkt: null, castTargetId: 0, isCorpseCast: false };
    }
    case 'dead_cursor_target': {
      const deadCursor = findDeadEntityNearestToCursor(skill.directionDistance || 500, cursorPos);
      if (deadCursor && deadCursor.id) {
        return {
          pkt: buildTargetPacket(packetBytes, deadCursor.id, deadCursor.gridX, deadCursor.gridY, weaponIdx),
          castTargetId: deadCursor.id,
          isCorpseCast: true,
        };
      }
      return { pkt: null, castTargetId: 0, isCorpseCast: false };
    }
    case 'target':
    default:
      if (targetEntity && isValidServerEntityId(targetEntity.id)) {
        return {
          pkt: buildTargetPacket(packetBytes, targetEntity.id, targetEntity.gridX, targetEntity.gridY, weaponIdx),
          castTargetId: targetEntity.id,
          isCorpseCast: false,
        };
      }
      return { pkt: null, castTargetId: 0, isCorpseCast: false };
  }
}

function armActiveChannel(skill, castTargetId, overrideTimeoutMs = 0) {
  const base =
    overrideTimeoutMs > 0
      ? overrideTimeoutMs
      : skill.channelTimeoutMs > 0
        ? skill.channelTimeoutMs
        : _CHANNEL_TIMEOUT_DEFAULT_MS;
  const capped = Math.min(base, _CHANNEL_TIMEOUT_CAP_MS);
  const jitter =
    overrideTimeoutMs > 0
      ? 0
      : Math.floor(Math.random() * (2 * _CHANNEL_TIMEOUT_JITTER_MS + 1)) - _CHANNEL_TIMEOUT_JITTER_MS;
  _activeChannel = {
    startedAt: Date.now(),
    timeoutMs: Math.max(150, capped + jitter),
    skillName: skill.name || skill.skillName || 'Channeled Skill',
    targetId: castTargetId,
    missFrames: 0,
    perfectWindow: _hasPerfectWindowCond(skill),
    channelUntilBuff: skill.channelUntilBuff || null,
    stageThreshold: skill.perfectWindowStage > 0 ? skill.perfectWindowStage : 20,
  };
  _publishChannelHold(_activeChannel.startedAt + _activeChannel.timeoutMs);
}

function _resolveRotationExecContext(opts) {
  const rawMinGap = Number(opts?.minCastGapMs);
  const effectiveMinGapMs =
    Number.isFinite(rawMinGap) && rawMinGap > 0
      ? Math.max(55, Math.min(GLOBAL_MIN_CAST_GAP_MS, Math.round(rawMinGap)))
      : DEFAULT_CAST_GAP_MS;
  const selfOnly = Boolean(opts && opts.selfOnly === true);
  const forceCursorExact = Boolean(
    opts && opts.forceCursorAim && (opts.cursorAimMode === 'cursor_exact' || opts.cursorAimMode === 'cursor_always')
  );
  return { effectiveMinGapMs, selfOnly, forceCursorExact };
}

function lookupNativeSkillUseTime(player, matched, skill) {
  if (!player) return 0;
  const nativeList = _getNativeSkills(player);
  if (!Array.isArray(nativeList) || nativeList.length === 0) return 0;
  const wantTypeId = Number(matched?.typeId ?? skill?.typeId ?? 0) || 0;
  const wantSlot = Number(matched?.skillSlot ?? skill?.skillSlot ?? -1);
  const wantName = String(matched?.skillName || matched?.resolvedName || skill?.skillName || skill?.name || '')
    .trim()
    .toLowerCase();
  for (let i = 0; i < nativeList.length; i++) {
    const ns = nativeList[i];
    if (!ns) continue;
    const ut = Number(ns.useTime);
    if (!Number.isFinite(ut) || ut <= 0) continue;
    if (wantTypeId > 0 && Number(ns.typeId) === wantTypeId) return ut;
    if (wantSlot >= 0 && Number(ns.skillSlot) === wantSlot) return ut;
    if (wantName) {
      const n1 = String(ns.skillName || '').toLowerCase();
      const n2 = String(ns.resolvedName || '').toLowerCase();
      if (n1 === wantName || n2 === wantName) return ut;
    }
  }
  return 0;
}

const COMBO_SPENDER_SKILL_RX = /tempest_?bell|culmination/i;

function recordLastRotationCastMeta(skill, matched, isChanneledHold, targetId, castAt, player = null) {
  let rawUt = Number(matched?.useTime ?? skill?.useTime ?? 0);
  if (!Number.isFinite(rawUt) || rawUt <= 0) {
    rawUt = lookupNativeSkillUseTime(player, matched, skill);
  }
  const useTimeMs =
    Number.isFinite(rawUt) && rawUt > 0 ? (rawUt <= 15 ? Math.round(rawUt * 1000) : Math.round(rawUt)) : 0;
  const kind = String(matched?.skillType || skill?.skillType || '').toLowerCase();
  const nm = String(matched?.skillName || matched?.resolvedName || skill?.skillName || skill?.name || '');
  _lastRotationCastMeta.skillName = nm;
  _lastRotationCastMeta.skillKind = kind;
  _lastRotationCastMeta.useTimeMs = useTimeMs;
  _lastRotationCastMeta.isSpell = kind.includes('spell') || _RX_H6.test(nm);
  _lastRotationCastMeta.isChannel = Boolean(isChanneledHold);
  _lastRotationCastMeta.castAt = castAt;
  _lastRotationCastMeta.targetId = Number(targetId) || 0;

  if (COMBO_SPENDER_SKILL_RX.test(nm)) {
    _rotationComboLedger.notePress(castAt);
  } else if (!_lastRotationCastMeta.isSpell && !isChanneledHold && Number(targetId) > 0) {
    _rotationComboLedger.noteStrike(castAt);
  }
}

function _noteSetAsidePress(built, targetEntity, now) {
  if (!built.castTargetId || !targetEntity || targetEntity.id !== built.castTargetId) return;
  targetSetAside.syncArea(POE2Cache.areaChangeCount);
  targetSetAside.notePress(targetEntity, now);
}

const CAST_LOG_GAP_MS = 3000;
const _castLogAt = new Map();
export function shouldLogCast(name, now) {
  const key = String(name || '?');
  const last = _castLogAt.get(key);
  if (last !== undefined && now >= last && now - last < CAST_LOG_GAP_MS) return false;
  if (last === undefined && _castLogAt.size >= 64) _castLogAt.clear();
  _castLogAt.set(key, now);
  return true;
}

function _commitRotationCastSuccess(skill, pktInfo, built, isChanneledHold, cdsFrame, player) {
  _lastCastFrame = cdsFrame;
  _lastGlobalCastAt = Date.now();
  recordLastRotationCastMeta(skill, pktInfo.matched, isChanneledHold, built.castTargetId, _lastGlobalCastAt, player);
  recordBackwardLeapCast(skill, _lastGlobalCastAt, player);
  try {
    POE2Cache.lastRotationCastAt = _lastGlobalCastAt;
  } catch (_) {}
  if (built.isCorpseCast && built.castTargetId) {
    markCorpseConsumed(built.castTargetId, _lastGlobalCastAt);
  }
  const targetMode = skill.targetMode || 'target';
  if (shouldLogCast(skill.name, _lastGlobalCastAt)) {
    console.log(`[Rotation] Used ${skill.name} (${targetMode}${skill.channeled ? ', channeled' : ''}) - success=true`);
  }
  if (isChanneledHold) {
    armActiveChannel(skill, built.castTargetId);
  }
  _lastNoFireReason = '';
}

const _SKIP_SILENT = '-';
const _stepCtx = {
  targetEntity: null,
  distance: 0,
  opts: null,
  selfOnly: false,
  forceCursorExact: false,
  effectiveMinGapMs: 0,
  hostileCtx: false,
  hostileScanned: false,
  targetInvuln: false,
  pktInfo: null,
  skKey: '',
  fbCdMs: 0,
  isChanneledHold: false,
  now: 0,
  api: null,
  losChecked: false,
  losOk: true,
};

const LOS_CACHE_MS = 100;
const _losCache = { id: 0, at: 0, ok: true };
function _stepTargetLosOk(player, ctx) {
  if (ctx.losChecked) return ctx.losOk;
  ctx.losChecked = true;
  ctx.losOk = true;
  const api = ctx.api;
  const t = ctx.targetEntity;
  if (!api || typeof api.hasLineOfFire !== 'function' || !player || !t) return true;
  if (!Number.isFinite(t.gridX) || !Number.isFinite(t.gridY)) return true;
  const now = Date.now();
  if (_losCache.id === t.id && now - _losCache.at < LOS_CACHE_MS) {
    ctx.losOk = _losCache.ok;
    return ctx.losOk;
  }
  try {
    const range = Math.max(25, Number(ctx.opts?.castRange) || 160);
    ctx.losOk = api.hasLineOfFire(player.gridX, player.gridY, t.gridX, t.gridY, range) !== false;
  } catch (_) {
    ctx.losOk = true;
  }
  _losCache.id = t.id;
  _losCache.at = now;
  _losCache.ok = ctx.losOk;
  return ctx.losOk;
}

function _stepManaShort(skill, player) {
  if (!player) return false;
  const max = Number(player.manaMax);
  const cur = Number(player.manaCurrent);
  if (!(max > 0) || !Number.isFinite(cur)) return false;
  const cost = Number(skill?.manaCost);
  if (cost > 0) return cur < cost;
  return false;
}

function _manaNearlyEmpty(player) {
  const max = Number(player?.manaMax);
  const cur = Number(player?.manaCurrent);
  return max > 0 && Number.isFinite(cur) && cur < max * 0.05;
}

function _mergeBlockHint(prev, why) {
  if (why === WHY.NO_TARGET) return prev || 'no-target';
  if (why === WHY.INVULNERABLE) return !prev || prev === 'no-target' ? 'target-invuln' : prev;
  if (why === WHY.COOLDOWN || why === WHY.CHARGES || why === WHY.MANA) {
    return !prev || prev === 'target-invuln' || prev === 'no-target' ? 'on-cooldown' : prev;
  }
  if (why === WHY.LOS) return !prev || prev === 'no-target' ? 'no-los' : prev;
  if (why === WHY.INTERVAL) return !prev || prev === 'target-invuln' || prev === 'no-target' ? 'interval-wait' : prev;
  return prev;
}

function _gateRotationStep(skill, player, ctx) {
  const stepMode = skill.targetMode || 'target';
  if (ctx.selfOnly && stepMode !== 'self') return _SKIP_SILENT;
  if (isOffensiveStep(skill) && !ctx.hostileCtx) {
    if (!ctx.hostileScanned) {
      ctx.hostileScanned = true;
      ctx.hostileCtx = _hasLiveHostileNear(player, Number(ctx.opts?.castRange) || 120);
    }
    if (!ctx.hostileCtx) return WHY.NO_TARGET;
  }
  if (ctx.targetInvuln && stepMode === 'target' && !ctx.forceCursorExact) return WHY.INVULNERABLE;
  if (isDemonFormRetoggleBlocked(skill, player)) return WHY.GATED;
  if (!checkConditions(skill, player, ctx.targetEntity, ctx.distance)) return WHY.CONDITION;
  if (ctx.targetEntity && Number(skill.maxRange) > 0 && ctx.distance > Number(skill.maxRange)) return WHY.RANGE;
  if (
    ctx.targetEntity &&
    stepMode === 'target' &&
    !ctx.forceCursorExact &&
    skill.ignoreLos !== true &&
    !_stepTargetLosOk(player, ctx)
  ) {
    return WHY.LOS;
  }
  if (_stepManaShort(skill, player)) return WHY.MANA;
  const pktInfo = getSkillPacketInfo(skill);
  if (!pktInfo || !pktInfo.packetBytes) return WHY.NO_PACKET;
  const { packetBytes, weaponIdx } = pktInfo;
  if (shouldSkipBuiltInDodgeRoll(skill, packetBytes)) return _SKIP_SILENT;
  if (_isOnCd(packetBytes, weaponIdx, player)) return _manaNearlyEmpty(player) ? WHY.MANA : WHY.COOLDOWN;
  const isChanneledHold = !!(skill.channeled || skill.channelUntilBuff || _hasPerfectWindowCond(skill));
  if (CHANNEL_THREAT_INTERRUPT_ON && isChanneledHold && _channelThreatNear()) return WHY.CHANNEL;
  const skKey = _skillKey(skill);
  const now = Date.now();
  const fbCdMs = Number(skill.cooldownMs) || 0;
  if (fbCdMs > 0 && !_hasNativeReadiness(packetBytes, weaponIdx, player)) {
    const rd = _chargeCd.readiness(skKey, fbCdMs, skill.maxCharges, now);
    if (!rd.ready) return rd.reason;
  }
  if (now - (_lastCastAt[skKey] || 0) < _skillIntervalMs(skill, ctx.effectiveMinGapMs)) return WHY.INTERVAL;
  ctx.pktInfo = pktInfo;
  ctx.skKey = skKey;
  ctx.fbCdMs = fbCdMs;
  ctx.isChanneledHold = isChanneledHold;
  ctx.now = now;
  return WHY.OK;
}

function executeRotation(targetEntity, distance, opts = null) {
  if (!_rotationsLoaded && rotations.length === 0) {
    loadRotations();
  }
  const api = POE2Cache.getRawPOE2();
  const areaInfo = POE2Cache.getAreaInfo();
  if (POE2Cache.inLoadingTransition || (api && !isInGameMemorySafe(api)) || (areaInfo && areaInfo.isLoaded === false)) {
    if (_activeChannel) {
      sendStopAction();
      _activeChannel = null;
      _publishChannelHold(0);
    }
    _lastNoFireReason = 'loading';
    return false;
  }

  const player = POE2Cache.getLocalPlayer();
  if (!player) {
    if (_activeChannel) {
      _activeChannel = null;
      _publishChannelHold(0);
    }
    _lastNoFireReason = 'gated';
    return false;
  }

  if (channelArbiterTick()) {
    _lastNoFireReason = 'channeling';
    return false;
  }
  const blockReason = _isPlayerActionBlocked(player);
  if (blockReason) {
    _lastNoFireReason = blockReason;
    return false;
  }
  if (POE2Cache.isActionBusy?.('rotation_builder')) {
    _lastNoFireReason = 'action-busy';
    return false;
  }

  if (STALL_WAKE_ON && Date.now() < _rotStallHoldUntil) {
    const vit = computeEffectiveVitals(api, player, null, POE2Cache);
    if (vit.vitalsValid && vit.guardedEhpPct / 100 < STALL_WAKE_HP_FRAC) {
      _lastNoFireReason = 'stall-wake';
      return false;
    }
    _rotStallHoldUntil = 0;
  }

  const cdsFrame = POE2Cache.getFrameNumber();
  const { effectiveMinGapMs, selfOnly, forceCursorExact } = _resolveRotationExecContext(opts);
  _getCooldowns(player);
  if ((cdsFrame > 0 && cdsFrame === _lastCastFrame) || Date.now() - _lastGlobalCastAt < effectiveMinGapMs) {
    _lastNoFireReason = 'gated';
    return false;
  }
  if (!opts?.ignoreCastSlot && isCastSlotBusy(player)) {
    _lastNoFireReason = 'cast-slot-busy';
    return false;
  }

  const activeSteps = getEffectiveRotationSteps(player);
  if (targetEntity && liveHostileReason(targetEntity) !== WHY.OK) {
    targetEntity = null;
    distance = 0;
  }
  _stepCtx.targetEntity = targetEntity;
  _stepCtx.distance = distance;
  _stepCtx.opts = opts;
  _stepCtx.selfOnly = selfOnly;
  _stepCtx.forceCursorExact = forceCursorExact;
  _stepCtx.effectiveMinGapMs = effectiveMinGapMs;
  _stepCtx.hostileCtx = Boolean(targetEntity) || opts?.hostileNearby === true;
  _stepCtx.hostileScanned = _stepCtx.hostileCtx || opts?.hostileNearby === false;
  _stepCtx.targetInvuln = Boolean(targetEntity && _isTargetInvulnerable(targetEntity));
  _stepCtx.api = api;
  _stepCtx.losChecked = false;
  _stepCtx.losOk = true;
  let anyReady = false;
  let blockHint = '';

  for (let i = 0; i < activeSteps.length; i++) {
    const skill = activeSteps[i];
    if (!skill || !skill.enabled) continue;
    const stepName = skill.name || skill.skillName || '';
    const why = _gateRotationStep(skill, player, _stepCtx);
    if (why === _SKIP_SILENT) continue;
    if (why !== WHY.OK) {
      _stepWhy.note(i, stepName, why);
      blockHint = _mergeBlockHint(blockHint, why);
      continue;
    }
    const { pktInfo, skKey, fbCdMs, isChanneledHold, now } = _stepCtx;
    const { packetBytes, weaponIdx } = pktInfo;
    const built = buildRotationStepPacket(api, player, skill, packetBytes, weaponIdx, targetEntity, opts);
    if (!built.pkt) {
      const mode = skill.targetMode || 'target';
      _stepWhy.note(i, stepName, mode === 'target' || mode === 'cursor_target' ? WHY.NO_TARGET : WHY.NO_PACKET);
      continue;
    }

    anyReady = true;
    const prevCast = _lastCastAt[skKey] || 0;
    _lastCastAt[skKey] = now;
    const success = sendPacketSafe(api, built.pkt);
    if (!success) {
      _lastCastAt[skKey] = prevCast;
      _stepWhy.note(i, stepName, WHY.SEND_FAILED);
      continue;
    }

    if (fbCdMs > 0) _chargeCd.noteCast(skKey, fbCdMs, skill.maxCharges, now);
    _stepWhy.note(i, stepName, WHY.CAST);
    _commitRotationCastSuccess(skill, pktInfo, built, isChanneledHold, cdsFrame, player);
    if (isChanneledHold && _activeChannel) _activeChannel.repressKey = skKey;
    _noteSetAsidePress(built, targetEntity, now);
    return true;
  }

  _lastNoFireReason = anyReady ? 'ready-gated' : blockHint || 'no-skill-eligible';
  return false;
}

function _hasLiveHostileNear(player, range) {
  if (!player || typeof POE2Cache.getHostileMonsters !== 'function') return false;
  let list;
  try {
    list = POE2Cache.getHostileMonsters(Math.max(25, range));
  } catch (_) {
    return false;
  }
  return Boolean(findLiveHostile(list, { player, maxDist: Math.max(25, range) }));
}

function _hasNativeReadiness(packetBytes, weaponIdx, player) {
  const norm = normalizeSkillBytes(packetBytes, weaponIdx);
  if (!norm) return false;
  return Boolean(
    _findMatchingNativeSkillReadiness(norm[0] & 0xff, norm[1] & 0xff, (weaponIdx & 1) + 1, player, norm[2] & 0xff)
  );
}

export function _testChannelRepress(key, targetId) {
  return _maybeArmChannelRepress(key, targetId);
}

let _archAt = 0;
let _archValue = '';
export function getRotationArchetype(now = Date.now()) {
  if (now - _archAt < 2000 && _archAt !== 0) return _archValue;
  _archAt = now;
  try {
    _archValue = inferBuildArchetype(getEffectiveRotationSteps(POE2Cache.getLocalPlayer()));
  } catch (_) {
    _archValue = '';
  }
  return _archValue;
}

export function getRotationStepReasons() {
  return _stepWhy;
}

export function testCastSkill(skill, targetMode, angle, distance, targetEntity, channeled = false, exactDeltas = null) {
  const packetBytes = skill && skill.packetBytes;
  if (!packetBytes) {
    console.error('[Rotation] No packet bytes for test skill');
    return false;
  }
  const api = POE2Cache.getRawPOE2();
  const areaInfo = POE2Cache.getAreaInfo();
  if (POE2Cache.inLoadingTransition || (api && !isInGameMemorySafe(api)) || (areaInfo && areaInfo.isLoaded === false)) {
    return false;
  }
  const player = POE2Cache.getLocalPlayer();
  if (player && _isPlayerActionBlocked(player)) return false;
  const weaponIdx = skill.weaponSet ? (skill.weaponSet - 1) & 1 : packetBytes[3] & 1;

  if (targetMode === 1) {
    return sendPacketSafe(api, buildSelfPacket(packetBytes, weaponIdx));
  }
  if (targetMode === 2) {
    const { dx, dy } = exactDeltas || angleToDeltas(angle, distance);
    const ok = channeled
      ? executeChanneledSkill(packetBytes, dx, dy, 0, weaponIdx)
      : sendPacketSafe(api, buildDirectionalPacket(packetBytes, dx, dy, weaponIdx));
    if (ok && channeled) {
      armActiveChannel(skill, 0, 800);
    }
    return ok;
  }
  if (!targetEntity || !targetEntity.id) {
    console.error('[Rotation] No target for test skill');
    return false;
  }
  const targetPacket = buildTargetPacket(
    packetBytes,
    targetEntity.id,
    targetEntity.gridX,
    targetEntity.gridY,
    weaponIdx
  );
  if (!targetPacket) {
    console.error('[Rotation] Target missing finite gridX/gridY for 23B packet');
    return false;
  }
  const ok = sendPacketSafe(api, targetPacket);
  if (ok && channeled) {
    armActiveChannel(skill, targetEntity.id, 800);
  }
  return ok;
}

function parsePacketString(str) {
  const hex = String(str || '').replace(_RX_H3, '');
  const bytes = [];
  for (let i = 0; i < hex.length && bytes.length < 4; i += 2) {
    const byte = parseInt(hex.slice(i, i + 2), 16);
    if (!Number.isNaN(byte)) bytes.push(byte);
  }
  return bytes;
}

function _rbLooksName(s) {
  return !!s && s.length >= 2 && s.length <= 80 && _RX_H7.test(s) && _RX_H8.test(s);
}

function _rbNameAt(api, inst, off, derefs) {
  if (!api || typeof api.readMemory !== 'function') return null;
  if (POE2Cache.inLoadingTransition || !isInGameMemorySafe(api)) return null;
  let p = isUserPtr(inst) ? r64(api, inst + off) || 0 : 0;
  for (let d = 0; d < derefs && isUserPtr(p); d++) {
    p = r64(api, p) || 0;
  }
  if (!isUserPtr(p) || typeof api.readWideString !== 'function') return null;
  try {
    const s = api.readWideString(p);
    return _rbLooksName(s) ? s : null;
  } catch (_) {
    return null;
  }
}

function dumpSkillStructs() {
  const api = POE2Cache.getRawPOE2();
  const skills = getActiveSkills();
  console.log(`[SkillFinder] activeSkills count: ${skills.length}`);
  for (let i = 0; i < skills.length; i++) {
    const s = skills[i];
    const inst = s.skillPtr || 0;
    const best =
      _rbNameAt(api, inst, 0x58, 2) ||
      _rbNameAt(api, inst, 0x70, 2) ||
      _rbNameAt(api, inst, 0x48, 1) ||
      s.resolvedName ||
      null;
    const tid = '0x' + (s.typeId || 0).toString(16).toUpperCase().padStart(4, '0');
    console.log(
      `[SkillFinder] [${i}] tid=${tid} ws${s.weaponSet}/sl${s.skillSlot} best=${JSON.stringify(best)} ge=${JSON.stringify(s.grantedEffect || '')}`
    );
  }
}

function isPlaceholderSkill(skill) {
  if (!skill) return true;
  if (skill.skillName === 'Unusable' || skill.skillName === 'DoNothing') return true;
  return isBuiltInDodgeRollSkill(skill);
}

function drawDirectionAimDial(ImGuiObj, id, angleVar, radius = 44) {
  if (!ImGuiObj || typeof ImGuiObj.getWindowDrawList !== 'function') return false;
  const dl = ImGuiObj.getWindowDrawList();
  if (!dl || typeof ImGuiObj.getCursorScreenPos !== 'function' || typeof ImGuiObj.invisibleButton !== 'function') {
    return false;
  }

  let changed = false;
  const pad = 12;
  const boxSize = (radius + pad) * 2;
  const pos = ImGuiObj.getCursorScreenPos();
  safeInvisibleButton(ImGuiObj, `##aim_dial_${id}`, boxSize, boxSize);
  const active = typeof ImGuiObj.isItemActive === 'function' ? !!ImGuiObj.isItemActive() : false;
  const hovered = typeof ImGuiObj.isItemHovered === 'function' ? !!ImGuiObj.isItemHovered() : false;

  const cx = pos.x + boxSize * 0.5;
  const cy = pos.y + boxSize * 0.5;
  let deg = Number(angleVar?.value ?? angleVar ?? 0) || 0;
  deg = ((Math.round(deg) % 360) + 360) % 360;

  if (active && typeof ImGuiObj.getMousePos === 'function') {
    const mp = ImGuiObj.getMousePos();
    if (mp && Number.isFinite(mp.x) && Number.isFinite(mp.y)) {
      const dx = mp.x - cx;
      const dy = cy - mp.y;
      if (Math.hypot(dx, dy) > 2) {
        let nextDeg = Math.round((Math.atan2(dy, dx) * 180) / Math.PI);
        if (nextDeg < 0) nextDeg += 360;
        if (nextDeg !== deg) {
          deg = nextDeg;
          if (angleVar && typeof angleVar === 'object') angleVar.value = deg;
          changed = true;
        }
      }
    }
  }

  const colWell = colorToU32(PALETTE.bgWell);
  const colRing = colorToU32(active || hovered ? PALETTE.gold : PALETTE.border);
  const colGold = colorToU32(PALETTE.goldBright);
  const colGoldGlow = colorToU32(PALETTE.gold[0], PALETTE.gold[1], PALETTE.gold[2], 0.25);
  const colMuted = colorToU32(PALETTE.textMuted);
  const colText = colorToU32(PALETTE.textPrimary);

  if (typeof dl.addCircleFilled === 'function') dl.addCircleFilled({ x: cx, y: cy }, radius, colWell, 32);
  if (typeof dl.addCircle === 'function') dl.addCircle({ x: cx, y: cy }, radius, colRing, 32, active ? 2.0 : 1.4);

  drawCircularGraduation(dl, { x: cx, y: cy }, radius - 7, radius, 0, Math.PI * 2, {
    majorDiv: 4,
    mediumDiv: 2,
    minorDiv: 2,
    majorCol: colGold,
    mediumCol: colMuted,
    minorCol: colorToU32(PALETTE.border[0], PALETTE.border[1], PALETTE.border[2], 0.7),
  });

  if (typeof dl.addText === 'function') {
    const cardinals = [
      [0, 'E'],
      [90, 'N'],
      [180, 'W'],
      [270, 'S'],
    ];
    for (let i = 0; i < cardinals.length; i++) {
      const a = (Number(cardinals[i][0]) * Math.PI) / 180;
      dl.addText(
        String(cardinals[i][1]),
        { x: cx + Math.cos(a) * (radius + 6) - 3, y: cy - Math.sin(a) * (radius + 6) - 6 },
        colMuted
      );
    }
  }

  const aimRad = (deg * Math.PI) / 180;
  const tipX = cx + Math.cos(aimRad) * (radius - 6);
  const tipY = cy - Math.sin(aimRad) * (radius - 6);
  if (typeof dl.addLine === 'function') dl.addLine({ x: cx, y: cy }, { x: tipX, y: tipY }, colGold, 2.4);
  if (typeof dl.addCircleFilled === 'function') {
    dl.addCircleFilled({ x: tipX, y: tipY }, 6.0, colGoldGlow, 14);
    dl.addCircleFilled({ x: tipX, y: tipY }, 3.2, colGold, 12);
    dl.addCircleFilled({ x: cx, y: cy }, 2.5, colMuted, 10);
  }
  if (typeof dl.addText === 'function') {
    dl.addText(`${deg} deg`, { x: cx - 18, y: cy + radius * 0.28 }, colText);
  }
  return changed;
}

function drawVectorPipelineConnector(ImGuiObj) {
  const dl = typeof ImGuiObj.getWindowDrawList === 'function' ? ImGuiObj.getWindowDrawList() : null;
  if (!dl || typeof ImGuiObj.getCursorScreenPos !== 'function' || typeof ImGuiObj.dummy !== 'function') return;
  const pos = ImGuiObj.getCursorScreenPos();
  safeDummy(ImGuiObj, 120, 12);
  const cx = pos.x + 22;
  const col = colorToU32(PALETTE.gold[0], PALETTE.gold[1], PALETTE.gold[2], 0.55);
  if (typeof dl.addLine === 'function') {
    dl.addLine({ x: cx, y: pos.y + 1 }, { x: cx, y: pos.y + 8 }, col, 1.4);
  }
  if (typeof dl.addTriangleFilled === 'function') {
    dl.addTriangleFilled({ x: cx - 4, y: pos.y + 6 }, { x: cx + 4, y: pos.y + 6 }, { x: cx, y: pos.y + 11 }, col);
  }
  if (typeof dl.addText === 'function') {
    dl.addText('fallback', { x: cx + 10, y: pos.y - 1 }, colorToU32(PALETTE.textMuted));
  }
}

function drawBuffAutocomplete(ImGuiObj, id, queryText, onPick) {
  const q = String(queryText || '').trim();
  const suggestions = [];
  const seen = new Set();

  const player = isRotationWorldSafe() ? POE2Cache.getLocalPlayer() : null;
  if (player && Array.isArray(player.buffs)) {
    const qLow = q.toLowerCase();
    for (let i = 0; i < player.buffs.length && suggestions.length < 3; i++) {
      const bn = String(player.buffs[i]?.name || '').trim();
      if (!bn || seen.has(bn.toLowerCase())) continue;
      if (qLow && !bn.toLowerCase().includes(qLow)) continue;
      const meta = lookupBuffInfo(bn);
      seen.add(bn.toLowerCase());
      suggestions.push({
        id: bn,
        label: meta ? `${meta.name} [LIVE]` : `${bn} [LIVE]`,
        tone: 'emerald',
        tooltip: meta?.description ? `${bn} (${meta.category}): ${meta.description}` : `Active buff ID: ${bn}`,
      });
    }
  }

  const acKey = q || 'charge';
  if (_buffAcQuery !== acKey) {
    _buffAcQuery = acKey;
    _buffAcHits = searchBuffCatalog(acKey, { limit: 6 }) || [];
  }
  const catalogHits = _buffAcHits;
  for (let i = 0; i < catalogHits.length && suggestions.length < 6; i++) {
    const b = catalogHits[i];
    if (!b || seen.has(b.id.toLowerCase())) continue;
    seen.add(b.id.toLowerCase());
    suggestions.push({
      id: b.id,
      label: `${b.name} (${b.category})`,
      tone: b.category === 'Debuff' || b.category === 'Hex' ? 'crimson' : b.category === 'Charge' ? 'gold' : 'cyan',
      tooltip: b.description ? `${b.id}: ${b.description}` : `Buff ID: ${b.id}`,
    });
  }
  if (suggestions.length === 0) return;

  const res = uiChipGroup(ImGuiObj, `buff_ac_${id}`, suggestions, '', { multi: false, height: 20 });
  if (res.changed && res.toggledId && typeof onPick === 'function') {
    onPick(res.toggledId);
  }
}

export function buildAddSkillPacketBytes(skill, wsIdx) {
  if (!skill) return null;
  const norm = normalizeSkillBytes(skill.packetBytes, wsIdx);
  if (norm) return norm;
  return Array.isArray(skill.packetBytes) && skill.packetBytes.length >= 4 ? [...skill.packetBytes] : null;
}

export function formatConditionSummary(cond) {
  const condType = CONDITION_TYPES.find((t) => t.id === cond.type);
  const label = condType ? condType.label : cond.type;
  if (cond.type === 'cast_interval_ms') return `IF ${cond.value}ms since last cast`;
  if (cond.type === 'nearby_monster_count') {
    return `IF monsters ${cond.operator} ${cond.value} within ${cond.radius || 30}u`;
  }
  if (cond.type === 'nearby_deployable_count') {
    return `IF "${cond.stringValue}" ${cond.operator} ${cond.value} within ${cond.radius || 60}u`;
  }
  if (cond.type === 'player_buff_stacks') {
    return `IF "${cond.stringValue}" stacks ${cond.operator} ${cond.value}`;
  }
  if (cond.type === 'player_buff_time_left') {
    return `IF player "${cond.stringValue}" time ${cond.operator} ${cond.value}s`;
  }
  if (cond.type === 'monster_debuff_time_left') {
    return `IF target "${cond.stringValue}" time ${cond.operator} ${cond.value}s`;
  }
  if (cond.type === 'crossbow_ammo_loaded') return `IF crossbow ammo is "${cond.stringValue}"`;
  if (cond.type === 'crossbow_ammo_not_loaded') return `IF crossbow ammo NOT "${cond.stringValue}"`;
  if (condType?.unit === 'bool' || condType?.unit === 'none') return `IF ${label}`;
  if (condType?.unit === 'buff_name') {
    const meta = lookupBuffInfo(cond.stringValue);
    const disp = meta ? `${meta.name} (${cond.stringValue})` : cond.stringValue || '';
    return `IF ${label}: "${disp}"`;
  }
  const valueStr =
    condType?.unit === 'rarity'
      ? RARITY_LABELS[cond.value] || cond.value
      : conditionUsesString(condType) && cond.stringValue
        ? cond.stringValue
        : cond.value;
  return `IF ${label} ${cond.operator} ${valueStr}`;
}

const STRING_CONDITION_TYPES = new Set([
  'nearby_deployable_count',
  'player_buff_stacks',
  'player_buff_time_left',
  'monster_debuff_time_left',
]);
export function conditionUsesString(condType) {
  if (!condType) return false;
  const id = typeof condType === 'string' ? condType : condType.id;
  if (STRING_CONDITION_TYPES.has(id)) return true;
  const t = typeof condType === 'string' ? CONDITION_TYPES.find((c) => c.id === condType) : condType;
  return Boolean(t && t.unit === 'buff_name');
}

function drawStepConditionsList(skill, player, previewTarget, previewDist, now) {
  if (!skill.conditions || skill.conditions.length === 0) {
    ImGui.textColored(PALETTE.textMuted, '   Unconditional fallback (always ready)');
    return;
  }
  for (let c = 0; c < skill.conditions.length; c++) {
    const cond = skill.conditions[c];
    const pass = player ? evaluateCondition(cond, player, previewTarget, previewDist, skill, now) : true;
    ImGui.pushID(`cond${c}`);
    let removed = false;
    try {
      if (uiButton(ImGui, 'x##rmc', { variant: 'ghost', tone: 'crimson', compact: true, width: 22, height: 18 })) {
        skill.conditions.splice(c, 1);
        saveRotations();
        removed = true;
      }
    } finally {
      ImGui.popID();
    }
    if (removed) {
      c--;
      continue;
    }
    ImGui.sameLine(0, 4);
    statusBadge(ImGui, pass ? 'PASS' : 'WAIT', pass ? 'ok' : 'muted');
    uiWrappedText(ImGui, formatConditionSummary(cond), pass ? PALETTE.textSecondary : PALETTE.textMuted);
  }
}

function drawStepEditorBody(skill, idx) {
  gradientDivider(ImGui, { tone: 'gold', thickness: 1, spacingY: 4 });
  ImGui.indent(6);
  try {
    if (editChannelTimeoutSkillIdx !== idx) {
      editChannelTimeoutSkillIdx = idx;
      editChannelTimeoutVal = skill.channelTimeoutMs || _CHANNEL_TIMEOUT_DEFAULT_MS;
      editChannelBuffText = typeof skill.channelUntilBuff === 'string' ? skill.channelUntilBuff : '';
    }
    const mvChTmo = getCachedMV(ImGui, `rb_ed_chtmo_${idx}`, editChannelTimeoutVal);
    const mvChBuf = getCachedMV(ImGui, `rb_ed_chbuf_${idx}`, editChannelBuffText);

    const holdEnabled = !!skill.channelUntilBuff;
    if (
      uiButton(ImGui, holdEnabled ? `Hold-Channel: ON##hc_${idx}` : `Hold-Channel: OFF##hc_${idx}`, {
        variant: holdEnabled ? 'primary' : 'secondary',
        tone: holdEnabled ? 'amber' : 'muted',
        compact: true,
        tooltip: 'Hold channel active until timeout or target buff appears on player',
      })
    ) {
      if (holdEnabled) {
        delete skill.channelUntilBuff;
      } else {
        skill.channelUntilBuff = editChannelBuffText.trim() || true;
        skill.channelTimeoutMs = skill.channelTimeoutMs || _CHANNEL_TIMEOUT_DEFAULT_MS;
      }
      saveRotations();
    }
    uiHelpMarker(
      ImGui,
      'Keeps channelled skills held until a buff appears or timeout expires, then sends 0x01BE stop.',
      {
        sameLine: true,
      }
    );

    if (skill.channelUntilBuff) {
      if (
        uiSliderInt(ImGui, `Hold Timeout##chTmo${idx}`, mvChTmo, 150, _CHANNEL_TIMEOUT_CAP_MS, {
          suffix: 'ms',
          defaultVal: _CHANNEL_TIMEOUT_DEFAULT_MS,
          tone: 'amber',
          compact: true,
        })
      ) {
        editChannelTimeoutVal = mvChTmo.value;
        skill.channelTimeoutMs = mvChTmo.value;
        saveRotations();
      }
      const bufRes = uiTextInput(ImGui, `rb_chbuf_${idx}`, mvChBuf, 'Buff ID to release on (optional)...', {
        label: 'Release on Buff',
        clearable: true,
      });
      if (bufRes.changed) {
        editChannelBuffText = bufRes.value;
        const txt = bufRes.value.trim();
        skill.channelUntilBuff = txt || true;
        saveRotations();
      }
      drawBuffAutocomplete(ImGui, `ed_ch_${idx}`, editChannelBuffText, (pickedId) => {
        editChannelBuffText = pickedId;
        mvChBuf.value = pickedId;
        skill.channelUntilBuff = pickedId;
        saveRotations();
      });
    }
    drawConditionEditor(skill, idx);
  } finally {
    ImGui.unindent(6);
  }
}

function computeStepRuntimeState(skill, pktInfo, player, previewTarget, previewDist) {
  const onCd = pktInfo && pktInfo.packetBytes ? _isOnCd(pktInfo.packetBytes, pktInfo.weaponIdx, player) : false;
  const condOk = player ? checkConditions(skill, player, previewTarget, previewDist) : true;
  const isLive =
    !!_activeChannel &&
    (_activeChannel.skillName === skill.name || (skill.skillName && _activeChannel.skillName === skill.skillName));

  if (!skill.enabled) return { label: 'OFF', tone: 'muted' };
  if (isLive) return { label: 'LIVE', tone: 'info' };
  if (!pktInfo) return { label: 'UNBOUND', tone: 'err' };
  if (onCd) return { label: 'CD', tone: 'warn' };
  if (!condOk) return { label: 'COND', tone: 'amber' };
  return { label: 'READY', tone: 'ok' };
}

function swapStepIndices(a, b) {
  [rotations[a], rotations[b]] = [rotations[b], rotations[a]];
  if (editingIndex === a) editingIndex = b;
  else if (editingIndex === b) editingIndex = a;
  if (editChannelTimeoutSkillIdx === a) editChannelTimeoutSkillIdx = b;
  else if (editChannelTimeoutSkillIdx === b) editChannelTimeoutSkillIdx = a;
  saveRotations();
}

function drawPipelineStepActions(skill, i, resolvedWs, weaponSetStr, isEditing) {
  if (
    uiButton(ImGui, isEditing ? `Close##ed_${i}` : `Edit##ed_${i}`, {
      variant: isEditing ? 'primary' : 'secondary',
      tone: 'gold',
      compact: true,
      width: 48,
    })
  ) {
    editingIndex = isEditing ? -1 : i;
  }
  ImGui.sameLine(0, 4);
  if (
    uiButton(ImGui, `Dup##dup_${i}`, {
      variant: 'secondary',
      tone: 'cyan',
      compact: true,
      width: 42,
      tooltip: 'Duplicate this rotation step right below',
    })
  ) {
    rotations.splice(i + 1, 0, deepClone(skill));
    if (editingIndex > i) editingIndex++;
    if (editChannelTimeoutSkillIdx > i) editChannelTimeoutSkillIdx++;
    saveRotations();
    return 'dup';
  }
  ImGui.sameLine(0, 4);
  if (
    uiButton(ImGui, `${weaponSetStr}##ws_${i}`, {
      variant: 'ghost',
      tone: resolvedWs === 2 ? 'info' : 'gold',
      compact: true,
      width: 44,
      tooltip: 'Toggle Weapon Set I / II',
    })
  ) {
    skill.weaponSet = resolvedWs === 2 ? 1 : 2;
    if (Array.isArray(skill.packetBytes) && skill.packetBytes.length >= 4) {
      skill.packetBytes = normalizeSkillBytes(skill.packetBytes, skill.weaponSet - 1);
    }
    saveRotations();
  }
  if (i > 0) {
    ImGui.sameLine(0, 4);
    if (uiButton(ImGui, `Up##up_${i}`, { variant: 'ghost', compact: true, width: 32 })) {
      swapStepIndices(i, i - 1);
    }
  }
  if (i < rotations.length - 1) {
    ImGui.sameLine(0, 4);
    if (uiButton(ImGui, `Dn##dn_${i}`, { variant: 'ghost', compact: true, width: 32 })) {
      swapStepIndices(i, i + 1);
    }
  }
  ImGui.sameLine(0, 4);
  if (uiButton(ImGui, `Del##del_${i}`, { variant: 'danger', compact: true, width: 38 })) {
    rotations.splice(i, 1);
    if (editingIndex === i) editingIndex = -1;
    else if (editingIndex > i) editingIndex--;
    if (editChannelTimeoutSkillIdx === i) editChannelTimeoutSkillIdx = -1;
    else if (editChannelTimeoutSkillIdx > i) editChannelTimeoutSkillIdx--;
    saveRotations();
    return 'del';
  }
  return 'none';
}

function _stepWhyFor(skill, i) {
  const nm = skill?.name || skill?.skillName || '';
  if (_stepWhy.names[i] === nm) return _stepWhy.codes[i];
  for (let k = 0; k < _stepWhy.size; k++) {
    if (_stepWhy.names[k] === nm) return _stepWhy.codes[k];
  }
  return '';
}

function drawPipelineSkillCard(skill, i, pktInfo, resolvedWs, player, previewTarget, previewDist, now) {
  const st = computeStepRuntimeState(skill, pktInfo, player, previewTarget, previewDist);
  const cardTone = skill.needsConfirm1_0 ? 'warn' : st.tone;
  const isEditing = editingIndex === i;
  let mutated = 'none';

  withCard(ImGui, `rot_sk_${i}`, { tone: cardTone, paddingX: 9, paddingY: 6 }, () => {
    const togVar = getCachedMV(ImGui, `rb_en_${i}`, !!skill.enabled);
    if (uiToggle(ImGui, `##rot_en_${i}`, togVar, { tone: 'ok' })) {
      skill.enabled = togVar.value;
      saveRotations();
    }
    ImGui.sameLine(0, 6);
    ImGui.textColored(skill.enabled ? PALETTE.textPrimary : PALETTE.textMuted, `#${i + 1} ${escImGui(skill.name)}`);
    const weaponSetStr = resolvedWs === 2 ? 'WS II' : 'WS I';
    const compactCard = isEmbeddedWindowMode() || getEffectiveAvailWidth(ImGui, 440) < 560;
    if (!compactCard) ImGui.sameLine(0, 6);
    keyBadge(ImGui, weaponSetStr, resolvedWs === 2 ? 'info' : 'gold');
    ImGui.sameLine(0, 4);
    statusBadge(ImGui, st.label, st.tone, { pulseDot: st.label === 'READY' || st.label === 'LIVE' });
    ImGui.sameLine(0, 4);
    const targetLabel = TARGET_MODES.find((m) => m.id === (skill.targetMode || 'target'))?.label || 'Target';
    statusBadge(ImGui, targetLabel, 'info');
    if (skill.conditions && skill.conditions.length > 0) {
      ImGui.sameLine(0, 4);
      statusBadge(ImGui, `${skill.conditions.length}C`, 'gold');
    }
    const why = _stepWhyFor(skill, i);
    if (why && why !== WHY.CAST) {
      ImGui.sameLine(0, 4);
      statusBadge(ImGui, why, 'muted');
    }
    if (skill.channeled || skill.channelUntilBuff || _hasPerfectWindowCond(skill)) {
      ImGui.sameLine(0, 4);
      statusBadge(ImGui, _hasPerfectWindowCond(skill) ? 'SNIPE' : 'HOLD', 'amber');
    }

    mutated = drawPipelineStepActions(skill, i, resolvedWs, weaponSetStr, isEditing);
    if (mutated !== 'none') return;

    if (skill.needsConfirm1_0 === true) {
      statusBadge(ImGui, '1.0 SWAPPED SKILL NAME', 'warn');
      ImGui.sameLine(0, 6);
      if (uiButton(ImGui, `Confirm 1.0 Skill##cfm10_${i}`, { variant: 'gold', tone: 'amber', compact: true })) {
        const liveMatch = findSkillByName(skill.skillName || skill.resolvedName, skill);
        if (liveMatch && liveMatch.grantedEffect) skill.grantedEffect = liveMatch.grantedEffect;
        skill.needsConfirm1_0 = false;
        skill.confirmed1_0 = true;
        saveRotations();
      }
    }

    const lookupName = skill.skillName || skill.resolvedName;
    if (!pktInfo && (lookupName || skill.grantedEffect)) {
      ImGui.textColored(
        PALETTE.crimson,
        `   Unbound: ${escImGui(lookupName || skill.grantedEffect)} (missing on ${weaponSetStr})`
      );
    } else if (isExpertMode() && pktInfo && pktInfo.packetBytes) {
      const hex = pktInfo.packetBytes.map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');
      ImGui.textColored(
        pktInfo.matched ? PALETTE.emerald : PALETTE.textMuted,
        `   ${pktInfo.matched ? 'Bound' : 'Raw'}: ${escImGui(pktInfo.matched?.skillName || lookupName || skill.name)} [${hex}]`
      );
    }

    if (isEditing || (skill.conditions && skill.conditions.length > 0 && isExpertMode())) {
      drawStepConditionsList(skill, player, previewTarget, previewDist, now);
    }
    if (isEditing) {
      drawStepEditorBody(skill, i);
    }
  });

  return mutated;
}

function drawSmartAutoFlowCard(player, previewTarget, previewDist) {
  const af = getAutoFlowState(player);
  const afEnMV = getCachedMV(ImGui, 'rb_af_enabled', af.enabled);
  const afWsMV = getCachedMV(ImGui, 'rb_af_pref_ws', af.preferActiveWeaponSet);

  withCard(
    ImGui,
    'rb_autoflow_card',
    { tone: af.enabled ? 'ok' : 'muted', title: 'Smart Combat Auto-Flow (Zero Setup)' },
    () => {
      if (
        uiToggle(ImGui, 'Auto-Build Combat Rotation from Hotbar##rb_af_tog', afEnMV, {
          tone: 'ok',
          desc: 'Automatically prioritizes Guards, Marks/Curses, Primers, Buffs, Totems, Payoffs, and Clear skills',
        })
      ) {
        setAutoFlowEnabled(!!afEnMV.value);
      }

      if (af.enabled) {
        statusBadge(
          ImGui,
          af.stepCount > 0 ? `LIVE (${af.stepCount} SKILLS)` : 'WAITING FOR SKILLS',
          af.stepCount > 0 ? 'ok' : 'warn',
          {
            pulseDot: af.stepCount > 0,
          }
        );
        ImGui.sameLine(0, 6);
        const profPick = uiChipGroup(ImGui, 'rb_af_prof', _RB_AUTOFLOW_PROFILE_CHIPS, af.profile, {
          multi: false,
          height: 21,
        });
        if (profPick.changed && profPick.selected) {
          setAutoFlowProfile(profPick.selected);
        }

        if (af.detected.length === 0) {
          uiWrappedText(
            ImGui,
            'Enter the world with combat skills equipped on your hotbar. Auto-Flow skips Dodge Roll, Auras, and Heralds automatically.',
            PALETTE.textMuted
          );
        } else {
          const flowOrder = af.summary || 'All detected skills skipped';
          uiWrappedText(
            ImGui,
            `Live Flow: ${rawDrawText(flowOrder)}`,
            af.stepCount > 0 ? PALETTE.emerald : PALETTE.amber
          );

          const listH = Math.min(185, Math.max(62, af.detected.length * 26 + 12));
          withChild(ImGui, 'AutoFlowDetectedList', 0, listH, ImGui.ChildFlags?.Border ?? 1, 0, () => {
            let activeRank = 0;
            for (let i = 0; i < af.detected.length; i++) {
              const item = af.detected[i];
              if (item.included) activeRank++;
              ImGui.pushID(`af_sk_${i}`);
              try {
                const btnLbl = item.included ? 'ON##af_t' : 'SKIP##af_t';
                if (
                  uiButton(ImGui, btnLbl, {
                    variant: item.included ? 'primary' : 'ghost',
                    tone: item.included ? 'emerald' : 'muted',
                    compact: true,
                    width: 44,
                    height: 20,
                    tooltip: item.included ? 'Click to exclude from Auto-Flow' : 'Click to include in Auto-Flow',
                  })
                ) {
                  toggleAutoFlowSkillExcluded(item.key, item.autoExcluded);
                }
                ImGui.sameLine(0, 6);
                statusBadge(ImGui, item.roleLabel, item.included ? item.roleTone : 'muted');
                ImGui.sameLine(0, 6);
                const rankPrefix = item.included ? `#${activeRank} ` : '';
                ImGui.textColored(
                  item.included ? PALETTE.textPrimary : PALETTE.textMuted,
                  `${rankPrefix}${escImGui(item.name)}`
                );
                if (item.step && player) {
                  const pktInfo = getSkillPacketInfo(item.step);
                  const st = computeStepRuntimeState(item.step, pktInfo, player, previewTarget, previewDist);
                  ImGui.sameLine(0, 6);
                  statusBadge(ImGui, st.label, st.tone);
                } else if (item.autoExcluded && !item.included) {
                  ImGui.sameLine(0, 6);
                  ImGui.textColored(PALETTE.textMuted, '(opt-in mobility)');
                }
              } finally {
                ImGui.popID();
              }
            }
          });

          if (
            uiButton(ImGui, 'Save as Custom Pipeline##rb_af_conv', {
              variant: 'secondary',
              tone: 'gold',
              compact: true,
              tooltip: 'Copies this Auto-Flow into editable custom steps and switches to Custom Pipeline mode',
            })
          ) {
            convertAutoFlowToCustomPipeline(player);
          }
          ImGui.sameLine(0, 6);
          if (
            uiButton(ImGui, 'Refresh Skills##rb_af_ref', {
              variant: 'ghost',
              tone: 'cyan',
              compact: true,
            })
          ) {
            _autoFlowCacheSig = '';
          }
          if (isExpertMode()) {
            ImGui.sameLine(0, 6);
            if (uiToggle(ImGui, 'Active WS Only##rb_af_ws', afWsMV, { tone: 'cyan' })) {
              _autoFlowConfig.preferActiveWeaponSet = !!afWsMV.value;
              _autoFlowCacheSig = '';
              saveRotations();
            }
          }
        }
      } else {
        uiWrappedText(
          ImGui,
          `Using Custom Pipeline (${rotations.length} steps). Enable Smart Auto-Flow above for automatic zero-setup combat.`,
          PALETTE.textMuted
        );
      }
    }
  );
}

export function drawSmartAutoFlowStrip(ImGuiObj, idPrefix = 'af') {
  if (!ImGuiObj) return;
  const worldSafe = isRotationWorldSafe();
  const player = worldSafe ? POE2Cache.getLocalPlayer() : null;
  const af = getAutoFlowState(player);
  const enMV = getCachedMV(ImGuiObj, `${idPrefix}_af_en`, af.enabled);

  gradientDivider(ImGuiObj, { tone: 'muted', thickness: 1, spacingY: 4 });
  if (
    uiToggle(ImGuiObj, `Smart Combat Auto-Flow (Zero Setup)##${idPrefix}_af_tog`, enMV, {
      tone: 'ok',
      help: 'Auto-builds a prioritized PoE2 1.0 skill rotation from your equipped hotbar skills (skips Dodge Roll & Auras).',
    })
  ) {
    setAutoFlowEnabled(!!enMV.value);
  }
  if (af.enabled) {
    const profRes = uiChipGroup(ImGuiObj, `${idPrefix}_af_prof`, _RB_AUTOFLOW_PROFILE_CHIPS, af.profile, {
      label: 'Flow Style:',
      multi: false,
      height: 20,
    });
    if (profRes.changed && profRes.selected) {
      setAutoFlowProfile(profRes.selected);
    }
    if (af.stepCount > 0) {
      const shortFlow = af.summary.length > 74 ? `${af.summary.slice(0, 72)}..` : af.summary;
      uiWrappedText(ImGuiObj, `Auto-Flow (${af.stepCount}): ${rawDrawText(shortFlow)}`, PALETTE.emerald);
    } else {
      uiWrappedText(ImGuiObj, 'Auto-Flow ready (waiting for equipped hotbar skills in-world).', PALETTE.textMuted);
    }
  } else {
    statusBadge(
      ImGuiObj,
      rotations.length > 0 ? `CUSTOM PIPELINE (${rotations.length})` : 'CUSTOM PIPELINE EMPTY',
      rotations.length > 0 ? 'gold' : 'warn'
    );
  }
}

function drawRotationBuilder() {
  if (!_rotationsLoaded && rotations.length === 0) {
    loadRotations();
  }
  const unconfirmedCount = rotations.filter((r) => r && r.needsConfirm1_0).length;
  const wsHint = getActiveWeaponSetHint(isRotationWorldSafe() ? POE2Cache.getLocalPlayer() : null);
  const wsLabel = wsHint === 1 ? 'WS I' : wsHint === 2 ? 'WS II' : 'WS I/II';
  const afState = getAutoFlowState(isRotationWorldSafe() ? POE2Cache.getLocalPlayer() : null);

  _RB_STUDIO_TABS[0].badge = afState.enabled ? afState.stepCount : rotations.length;
  const mvTab = getCachedMV(ImGui, 'rb_active_subtab', activeSubTab);
  const availW = getEffectiveAvailWidth(ImGui, 440);
  const embedded = isEmbeddedWindowMode();
  const tabW = embedded ? Math.max(220, availW) : Math.max(220, availW - 146);
  activeSubTab = segmentedTabs(ImGui, 'RotationSubTabs', _RB_STUDIO_TABS, mvTab, {
    tone: 'gold',
    width: tabW,
    height: 25,
  });
  if (!embedded) {
    ImGui.sameLine(0, 6);
    uiExpertToggle(ImGui, 'rb_expert_mode', { width: 134, height: 25 });
  }

  statusBadge(
    ImGui,
    afState.enabled ? `AUTO: ${afState.profile.toUpperCase()}` : currentRotationName,
    afState.enabled ? 'ok' : 'gold',
    {
      pulseDot: afState.enabled && afState.stepCount > 0,
    }
  );
  ImGui.sameLine(0, 4);
  keyBadge(ImGui, wsLabel, wsHint === 2 ? 'info' : 'gold');
  if (_activeChannel) {
    ImGui.sameLine(0, 4);
    statusBadge(ImGui, `CH: ${_activeChannel.skillName}`, 'info', { pulseDot: true });
  }
  if (unconfirmedCount > 0) {
    ImGui.sameLine(0, 4);
    statusBadge(ImGui, `${unconfirmedCount} VERIFY 1.0`, 'warn');
  }
  gradientDivider(ImGui, { tone: 'gold', thickness: 1, spacingY: 4 });

  if (activeSubTab === 0) drawRotationList();
  else if (activeSubTab === 1) drawAddSkillUI();
  else if (activeSubTab === 2) drawManageUI();
  else drawSandboxAndInspectUI();
}

function drawCustomRotationPipelineSection(player, previewTarget, previewDist) {
  if (rotations.length === 0) {
    uiEmptyState(
      ImGui,
      'No Custom Pipeline Steps',
      'Smart Auto-Flow handles combat automatically, or add custom skills for fine-grained condition control.',
      {
        actionLabel: 'Add First Custom Skill##rb_empty_add',
        onAction: () => {
          activeSubTab = 1;
          const mvTab = getCachedMV(ImGui, 'rb_active_subtab', activeSubTab);
          mvTab.value = 1;
        },
        tone: 'gold',
      }
    );
    return;
  }

  let ws1Count = 0;
  let ws2Count = 0;
  for (let i = 0; i < rotations.length; i++) {
    if ((resolveWeaponSetOf(rotations[i]) || 1) === 2) ws2Count++;
    else ws1Count++;
  }

  _RB_PIPE_WS_CHIPS[0].badge = rotations.length;
  _RB_PIPE_WS_CHIPS[1].badge = ws1Count;
  _RB_PIPE_WS_CHIPS[2].badge = ws2Count;
  const wsChips = uiChipGroup(ImGui, 'rb_pipe_ws_chips', _RB_PIPE_WS_CHIPS, pipelineWsFilter, {
    multi: false,
    height: 22,
  });
  if (wsChips.changed) pipelineWsFilter = wsChips.selected;

  const mvSearch = getCachedMV(ImGui, 'rb_pipe_search', pipelineSearchText);
  const pSrch = uiSearchBox(ImGui, '##rot_pipe_search', mvSearch, 'Filter pipeline skills or conditions...');
  if (pSrch && pSrch.changed) pipelineSearchText = pSrch.value;
  const filterQ = String(pipelineSearchText || '')
    .trim()
    .toLowerCase();
  const now = Date.now();
  const availY = typeof ImGui.getContentRegionAvail === 'function' ? ImGui.getContentRegionAvail()?.y : 340;
  const listH = Math.max(160, Math.min(340, Number.isFinite(availY) && availY > 60 ? availY - 8 : 340));

  withChild(ImGui, 'RotationList', 0, listH, ImGui.ChildFlags?.Border ?? 1, 0, () => {
    for (let i = 0; i < rotations.length; i++) {
      const skill = rotations[i];
      if (!skill) continue;

      const pktInfo = getSkillPacketInfo(skill);
      const resolvedWs = skill.weaponSet || (pktInfo ? (pktInfo.weaponIdx & 1) + 1 : 1);
      if (pipelineWsFilter === 'ws1' && resolvedWs !== 1) continue;
      if (pipelineWsFilter === 'ws2' && resolvedWs !== 2) continue;

      if (filterQ) {
        const hay =
          `${skill.name || ''} ${skill.skillName || ''} ${skill.targetMode || ''} ws${resolvedWs} ${(skill.conditions || []).map((c) => `${c.type} ${c.stringValue || ''}`).join(' ')}`.toLowerCase();
        if (!hay.includes(filterQ)) continue;
      }

      ImGui.pushID(`step_${i}`);
      let mutated;
      try {
        mutated = drawPipelineSkillCard(skill, i, pktInfo, resolvedWs, player, previewTarget, previewDist, now);
        if (mutated === 'none' && i < rotations.length - 1 && !filterQ && pipelineWsFilter === 'all') {
          drawVectorPipelineConnector(ImGui);
        }
      } finally {
        ImGui.popID();
      }
      if (mutated === 'del') i--;
      else if (mutated === 'dup') i++;
    }
  });
}

function drawRotationList() {
  const worldSafe = isRotationWorldSafe();
  const player = worldSafe ? POE2Cache.getLocalPlayer() : null;
  const mons = worldSafe ? getNearbyMonsters() : [];
  let previewTarget = null;
  let previewDist = 0;
  if (player && mons.length > 0) {
    let bestD = Infinity;
    for (let m = 0; m < mons.length; m++) {
      const d = Math.hypot((mons[m].gridX || 0) - player.gridX, (mons[m].gridY || 0) - player.gridY);
      if (d < bestD) {
        bestD = d;
        previewTarget = mons[m];
      }
    }
    previewDist = Number.isFinite(bestD) ? bestD : 0;
  }

  drawSmartAutoFlowCard(player, previewTarget, previewDist);
  gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 4 });

  if (_autoFlowConfig.enabled) {
    withAccordion(
      ImGui,
      'rb_custom_pipe_acc',
      `Custom Manual Pipeline (Advanced - ${rotations.length} steps)`,
      { tone: 'gold', defaultOpen: false },
      () => {
        drawCustomRotationPipelineSection(player, previewTarget, previewDist);
      }
    );
  } else {
    drawCustomRotationPipelineSection(player, previewTarget, previewDist);
  }
}

function drawConditionEditor(skill, stepIdx = 0) {
  ImGui.textColored(PALETTE.gold, 'Quick Condition Presets:');
  uiHelpMarker(ImGui, '1-click adds a pre-configured combat condition directly to this rotation step.', {
    sameLine: true,
  });
  const pickedPreset = uiPresetStrip(ImGui, `rb_cond_pre_${stepIdx}`, CONDITION_PRESETS, '', { height: 22 });
  if (pickedPreset) {
    const preset = CONDITION_PRESETS.find((p) => p.id === pickedPreset);
    if (preset) {
      if (!skill.conditions) skill.conditions = [];
      skill.conditions.push({ ...preset.cond });
      saveRotations();
    }
  }

  gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 4 });
  ImGui.textColored(PALETTE.gold, 'Custom Condition Builder:');
  const mvCondSearch = getCachedMV(ImGui, 'rb_cond_search', condSearchText);
  const cSrch = uiSearchBox(
    ImGui,
    `##cond_type_filter_${stepIdx}`,
    mvCondSearch,
    'Filter condition types (buff, crossbow, charge, spirit)...'
  );
  if (cSrch && cSrch.changed) condSearchText = cSrch.value;
  const cq = String(condSearchText || '')
    .trim()
    .toLowerCase();

  const visibleChips = [];
  for (let ct = 0; ct < CONDITION_TYPES.length; ct++) {
    const item = CONDITION_TYPES[ct];
    if (cq && !item.label.toLowerCase().includes(cq) && !item.id.toLowerCase().includes(cq)) continue;
    visibleChips.push({ id: String(ct), label: item.label });
  }
  withChild(ImGui, `##cond_type_scroll_${stepIdx}`, 0, 108, ImGui.ChildFlags?.Border ?? 1, 0, () => {
    const pickRes = uiChipGroup(ImGui, `rb_ct_${stepIdx}`, visibleChips, String(selectedConditionType), {
      multi: false,
      tone: 'gold',
      height: 21,
    });
    if (pickRes.changed) selectedConditionType = Number(pickRes.selected) || 0;
  });

  const selectedType = CONDITION_TYPES[selectedConditionType] || CONDITION_TYPES[0];
  const needsValue = selectedType.unit !== 'none' && selectedType.unit !== 'bool';
  const needsOperator = needsValue && selectedType.id !== 'cast_interval_ms' && selectedType.unit !== 'buff_name';

  if (needsOperator) {
    const opRes = uiChipGroup(ImGui, `rb_op_${stepIdx}`, _RB_OP_CHIPS, String(selectedOperator), {
      multi: false,
      tone: 'cyan',
      height: 20,
    });
    if (opRes.changed) selectedOperator = Number(opRes.selected) || 0;
  }

  const mvCondStr = getCachedMV(ImGui, 'rb_cond_str', conditionStringText);
  const mvCondVal = getCachedMV(ImGui, 'rb_cond_val', conditionValueNum);
  const mvCondRad = getCachedMV(ImGui, 'rb_cond_rad', conditionRadiusNum);

  if (needsValue) {
    if (selectedType.unit === 'buff_name') {
      const inp = uiTextInput(ImGui, `rb_cond_buff_${stepIdx}`, mvCondStr, 'Buff or ammo name substring...', {
        label: 'Buff / Ammo Name',
        clearable: true,
      });
      if (inp.changed) conditionStringText = inp.value;
      if (!selectedType.id.startsWith('crossbow_')) {
        drawBuffAutocomplete(ImGui, `cond_${stepIdx}`, conditionStringText, (pickedId) => {
          conditionStringText = pickedId;
          mvCondStr.value = pickedId;
        });
      }
    } else if (selectedType.unit === 'rarity') {
      const rRes = uiChipGroup(ImGui, `rb_rar_${stepIdx}`, _RB_RARITY_CHIPS, String(Math.round(conditionValueNum)), {
        multi: false,
        tone: 'amber',
        height: 21,
      });
      if (rRes.changed) conditionValueNum = Number(rRes.selected) || 0;
    } else if (selectedType.unit === '%') {
      if (
        uiSliderFloat(ImGui, `Threshold##condpct_${stepIdx}`, mvCondVal, 0, 100, {
          suffix: '%',
          decimals: 0,
          tone: 'gold',
          compact: true,
        })
      ) {
        conditionValueNum = mvCondVal.value;
      }
    } else if (selectedType.id === 'cast_interval_ms') {
      if (mvCondVal.value < GLOBAL_MIN_CAST_GAP_MS) {
        mvCondVal.value = GLOBAL_MIN_CAST_GAP_MS;
        conditionValueNum = GLOBAL_MIN_CAST_GAP_MS;
      }
      if (
        uiSliderInt(ImGui, `Min Cast Interval##condintv_${stepIdx}`, mvCondVal, GLOBAL_MIN_CAST_GAP_MS, 15000, {
          suffix: 'ms',
          defaultVal: 500,
          tone: 'info',
          compact: true,
        })
      ) {
        conditionValueNum = mvCondVal.value;
      }
    } else {
      const maxLim = selectedType.unit === 'hp' ? 1000000 : selectedType.unit === 'points' ? 10000 : 300;
      if (
        uiSliderFloat(ImGui, `Value##condnum_${stepIdx}`, mvCondVal, 0, maxLim, {
          decimals: 0,
          tone: 'gold',
          compact: true,
        })
      ) {
        conditionValueNum = mvCondVal.value;
      }
    }

    if (
      selectedType.id === 'player_buff_stacks' ||
      selectedType.id === 'player_buff_time_left' ||
      selectedType.id === 'monster_debuff_time_left'
    ) {
      const hintTxt =
        selectedType.id === 'monster_debuff_time_left'
          ? 'Debuff ID (e.g. curse, exposure)...'
          : 'Buff ID (e.g. charged_staff_stack)...';
      const bsInp = uiTextInput(ImGui, `rb_cond_bstk_${stepIdx}`, mvCondStr, hintTxt, {
        label: 'Buff Name',
        clearable: true,
      });
      if (bsInp.changed) conditionStringText = bsInp.value;
      drawBuffAutocomplete(ImGui, `cond_stk_${stepIdx}`, conditionStringText, (pickedId) => {
        conditionStringText = pickedId;
        mvCondStr.value = pickedId;
      });
    }

    if (selectedType.id === 'nearby_deployable_count') {
      const dp = uiTextInput(
        ImGui,
        `rb_dep_path_${stepIdx}`,
        mvCondStr,
        'Deployable metadata substring (e.g. totem)...',
        {
          label: 'Deployable Path',
          clearable: true,
        }
      );
      if (dp.changed) conditionStringText = dp.value;
    }

    if (selectedType.id === 'nearby_monster_count' || selectedType.id === 'nearby_deployable_count') {
      if (
        uiSliderFloat(ImGui, `Search Radius##condrad_${stepIdx}`, mvCondRad, 5, 250, {
          suffix: 'u',
          decimals: 0,
          defaultVal: 30,
          tone: 'cyan',
          compact: true,
        })
      ) {
        conditionRadiusNum = mvCondRad.value;
      }
    }
  }

  if (uiButton(ImGui, `Add Condition##addcond_${stepIdx}`, { variant: 'primary', tone: 'gold', width: 136 })) {
    const newCond = {
      type: selectedType.id,
      operator: OPERATORS[selectedOperator],
      value: conditionValueNum,
      stringValue: conditionUsesString(selectedType) ? conditionStringText : '',
    };
    if (selectedType.id === 'nearby_monster_count' || selectedType.id === 'nearby_deployable_count') {
      newCond.radius = conditionRadiusNum;
    }
    if (!skill.conditions) skill.conditions = [];
    skill.conditions.push(newCond);
    saveRotations();
  }
}

function drawAddSkillUI() {
  const activeSkills = getActiveSkills();
  const mvSearchSkill = getCachedMV(ImGui, 'rb_searchskill', searchSkillText);
  const mvDirAng = getCachedMV(ImGui, 'rb_dir_ang', directionAngleVal);
  const mvDirDist = getCachedMV(ImGui, 'rb_dir_dist', directionDistanceVal);
  const mvAddChan = getCachedMV(ImGui, 'rb_add_chan', addChanneledVal);
  const mvAddChBuf = getCachedMV(ImGui, 'rb_add_chbuf', addChannelUntilBuffText);
  const mvAddChTmo = getCachedMV(ImGui, 'rb_add_chtmo', addChannelTimeoutVal);
  const mvManName = getCachedMV(ImGui, 'rb_man_name', manualSkillNameText);
  const mvManPkt = getCachedMV(ImGui, 'rb_man_pkt', manualPacketText);

  sectionHeader(ImGui, 'Active Skills Picker');
  if (activeSkills.length === 0) {
    ImGui.textColored(PALETTE.crimson, 'No active skills found (enter game with skills equipped).');
  } else {
    const addWsRes = uiChipGroup(
      ImGui,
      'rb_add_ws_chips',
      [
        { id: 'all', label: 'All Sets', tone: 'gold' },
        { id: 'ws1', label: 'WS I', tone: 'gold' },
        { id: 'ws2', label: 'WS II', tone: 'info' },
      ],
      addSkillWsFilter,
      { multi: false, height: 21 }
    );
    if (addWsRes.changed) addSkillWsFilter = addWsRes.selected;

    const srch = uiSearchBox(
      ImGui,
      '##searchskill',
      mvSearchSkill,
      'Search active skills, grantedEffect, or TypeID...'
    );
    if (srch && srch.changed) searchSkillText = srch.value;

    withChild(ImGui, 'ActiveSkillsList', 0, 170, ImGui.ChildFlags?.Border ?? 1, 0, () => {
      const search = searchSkillText.toLowerCase();
      for (let idx = 0; idx < activeSkills.length; idx++) {
        const skill = activeSkills[idx];
        if (isPlaceholderSkill(skill)) continue;
        const wsNum = resolveWeaponSetOf(skill) || 1;
        if (addSkillWsFilter === 'ws1' && wsNum !== 1) continue;
        if (addSkillWsFilter === 'ws2' && wsNum !== 2) continue;

        const displayName =
          skill.skillName || skill.resolvedName || `TypeID 0x${(skill.typeId || 0).toString(16).toUpperCase()}`;
        const wsTag = wsNum === 2 ? 'WS II' : 'WS I';
        if (search) {
          const hit =
            displayName.toLowerCase().includes(search) ||
            (skill.grantedEffect && skill.grantedEffect.toLowerCase().includes(search)) ||
            (skill.typeId && skill.typeId.toString(16).toLowerCase().includes(search)) ||
            wsTag.toLowerCase().includes(search) ||
            `ws${wsNum}`.includes(search);
          if (!hit) continue;
        }

        ImGui.pushID(`skill${idx}`);
        try {
          const isSelected = selectedActiveSkill === idx;
          const rowLabel = `[${wsTag}] ${rawDrawText(displayName)}`;
          if (ImGui.selectable(`${rowLabel}##sel`, isSelected)) selectedActiveSkill = idx;
          if (ImGui.isItemHovered() && ImGui.beginTooltip()) {
            try {
              if (skill.skillName) ImGui.text(`Name: ${escImGui(skill.skillName)}`);
              if (skill.resolvedName) ImGui.text(`Action: ${escImGui(skill.resolvedName)}`);
              if (skill.grantedEffect) ImGui.text(`GrantedEffect: ${escImGui(skill.grantedEffect)}`);
              ImGui.text(`Slot: ${skill.skillSlot} | WeaponSet: ${wsTag}`);
              if (isExpertMode()) ImGui.text(`TypeID: 0x${(skill.typeId || 0).toString(16).toUpperCase()}`);
            } finally {
              ImGui.endTooltip();
            }
          }
        } finally {
          ImGui.popID();
        }
      }
    });
  }

  gradientDivider(ImGui, { tone: 'gold', thickness: 1, spacingY: 4 });
  ImGui.textColored(PALETTE.gold, 'Targeting Mode:');
  uiHelpMarker(ImGui, TARGET_MODES[selectedTargetMode].desc, { sameLine: true });
  const tmChips = TARGET_MODES.map((m, i) => ({ id: String(i), label: m.label, tooltip: m.desc }));
  const tmRes = uiChipGroup(ImGui, 'rb_tm_chips', tmChips, String(selectedTargetMode), {
    multi: false,
    tone: 'gold',
    height: 22,
  });
  if (tmRes.changed) selectedTargetMode = Number(tmRes.selected) || 0;

  if (selectedTargetMode === 5 || selectedTargetMode === 6) {
    if (selectedTargetMode === 5) {
      withCard(ImGui, 'rot_aim_dial_card', { tone: 'gold', title: '360 deg Directional Aim Dial' }, () => {
        if (drawDirectionAimDial(ImGui, 'add_aim', mvDirAng, 42)) directionAngleVal = mvDirAng.value;
        ImGui.sameLine(0, 14);
        ImGui.beginGroup();
        try {
          const dirChips = DIRECTION_PRESETS.map((p) => ({ id: String(p.angle), label: p.label }));
          const dRes = uiChipGroup(ImGui, 'rb_dir_pre', dirChips, String(directionAngleVal), {
            multi: false,
            tone: 'gold',
            height: 21,
          });
          if (dRes.changed) {
            directionAngleVal = Number(dRes.selected) || 0;
            mvDirAng.value = directionAngleVal;
          }
          if (
            uiSliderInt(ImGui, 'Angle##add_ang', mvDirAng, 0, 359, {
              suffix: ' deg',
              defaultVal: 0,
              tone: 'gold',
              compact: true,
            })
          ) {
            directionAngleVal = mvDirAng.value;
          }
        } finally {
          ImGui.endGroup();
        }
      });
    }
    if (
      uiSliderInt(ImGui, 'Cast Distance##add_dist', mvDirDist, 10, 500, {
        suffix: 'u',
        defaultVal: 200,
        tone: 'cyan',
        compact: true,
      })
    ) {
      directionDistanceVal = mvDirDist.value;
    }
  }

  const canChannelMode =
    selectedTargetMode === 0 || selectedTargetMode === 2 || selectedTargetMode === 5 || selectedTargetMode === 6;
  if (canChannelMode) {
    if (
      uiToggle(ImGui, 'Channeled / Hold Release##add_chan', mvAddChan, {
        tone: 'info',
        desc: 'Starts 0x01B7 channel and releases asynchronously via 0x01BE stop action',
      })
    ) {
      addChanneledVal = mvAddChan.value;
    }
  }

  const addBufRes = uiTextInput(ImGui, 'rb_add_chbuf', mvAddChBuf, 'Release-on-Buff ID (optional)...', {
    label: 'Channel Until Buff',
    clearable: true,
  });
  if (addBufRes.changed) addChannelUntilBuffText = addBufRes.value;
  if (addChannelUntilBuffText.trim().length > 0 || addChanneledVal) {
    drawBuffAutocomplete(ImGui, 'add_ch', addChannelUntilBuffText, (pickedId) => {
      addChannelUntilBuffText = pickedId;
      mvAddChBuf.value = pickedId;
    });
    if (
      uiSliderInt(ImGui, 'Channel Timeout##addChTmo', mvAddChTmo, 200, _CHANNEL_TIMEOUT_CAP_MS, {
        suffix: 'ms',
        defaultVal: _CHANNEL_TIMEOUT_DEFAULT_MS,
        tone: 'amber',
        compact: true,
      })
    ) {
      addChannelTimeoutVal = mvAddChTmo.value;
    }
  }

  if (selectedActiveSkill >= 0 && selectedActiveSkill < activeSkills.length) {
    const skill = activeSkills[selectedActiveSkill];
    const displayName =
      skill.skillName || skill.resolvedName || `TypeID 0x${(skill.typeId || 0).toString(16).toUpperCase()}`;
    if (
      uiButton(ImGui, 'Add to Rotation##rb_add_btn', { variant: 'primary', tone: 'emerald', width: 168, height: 28 })
    ) {
      const wsIdx = skill.weaponSet ? (skill.weaponSet - 1) & 1 : (skill.packetBytes && skill.packetBytes[3] & 1) || 0;
      const isDirMode = selectedTargetMode === 5 || selectedTargetMode === 6;
      const addBytes = buildAddSkillPacketBytes(skill, wsIdx);
      const newSkill = !addBytes
        ? null
        : {
            schemaVersion: 2,
            enabled: true,
            name: displayName,
            skillName: skill.skillName || null,
            resolvedName: skill.resolvedName || null,
            grantedEffect: skill.grantedEffect || null,
            skillId: skill.typeId || null,
            packetBytes: addBytes,
            typeId: skill.typeId,
            weaponSet: skill.weaponSet || wsIdx + 1,
            targetMode: TARGET_MODES[selectedTargetMode].id,
            conditions: [],
          };
      if (!newSkill) {
        console.log('[RotationBuilder] Cannot add ' + displayName + ': no hotbar packet bytes (bind the skill first)');
      } else if (isDirMode) {
        newSkill.directionAngle = directionAngleVal;
        newSkill.directionDistance = directionDistanceVal;
      }
      if (newSkill) {
        if (canChannelMode && addChanneledVal) {
          newSkill.channeled = true;
        }
        const chBuf = addChannelUntilBuffText.trim();
        if (chBuf || (canChannelMode && addChanneledVal)) {
          newSkill.channelUntilBuff = chBuf || true;
          newSkill.channelTimeoutMs = addChannelTimeoutVal;
        }
        rotations.push(newSkill);
        _autoFlowConfig.enabled = false;
        _autoFlowCacheSig = '';
        saveRotations();
        selectedActiveSkill = -1;
      }
    }
  }

  gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 4 });
  withAccordion(ImGui, 'rb_manual_add', 'Manual Add (Raw Hex Override)', { tone: 'muted', defaultOpen: false }, () => {
    const nmRes = uiTextInput(ImGui, 'rb_man_name_in', mvManName, 'Custom Skill Name', { label: 'Skill Name' });
    if (nmRes.changed) manualSkillNameText = nmRes.value;
    const pkRes = uiTextInput(ImGui, 'rb_man_pkt_in', mvManPkt, '86 06 00 40', { label: 'Packet Bytes (hex)' });
    if (pkRes.changed) manualPacketText = pkRes.value;
    if (uiButton(ImGui, 'Add Manual Skill##rb_add_man', { variant: 'secondary', tone: 'gold' })) {
      const bytes = parsePacketString(manualPacketText);
      if (bytes.length === 4) {
        const chBuf = addChannelUntilBuffText.trim();
        const entry = {
          schemaVersion: 2,
          enabled: true,
          useRawBytes: true,
          name: manualSkillNameText,
          skillName: null,
          weaponSet: (bytes[3] & 1) + 1,
          packetBytes: normalizeSkillBytes(bytes, bytes[3] & 1),
          targetMode: TARGET_MODES[selectedTargetMode].id,
          directionAngle: directionAngleVal,
          directionDistance: directionDistanceVal,
          channeled: canChannelMode && addChanneledVal,
          conditions: [],
        };
        if (chBuf || (canChannelMode && addChanneledVal)) {
          entry.channelUntilBuff = chBuf || true;
          entry.channelTimeoutMs = addChannelTimeoutVal;
        }
        rotations.push(migrateSkillEntry(entry));
        _autoFlowConfig.enabled = false;
        _autoFlowCacheSig = '';
        saveRotations();
      }
    }
  });
}

function drawSandboxAndInspectUI() {
  const activeSkills = getActiveSkills();
  const mvTestDir = getCachedMV(ImGui, 'rb_test_dir', testDirectionVal);
  const mvTestDist = getCachedMV(ImGui, 'rb_test_dist', testDistanceVal);
  const mvTestChan = getCachedMV(ImGui, 'rb_test_chan', testChanneledVal);
  const mvTestCur = getCachedMV(ImGui, 'rb_test_cur', testUseCursorVal);
  const mvEntRng = getCachedMV(ImGui, 'rb_ent_rng', entitySkillsRangeVal);

  withCard(ImGui, 'rb_sandbox_card', { title: 'Test Skill Sandbox', tone: 'gold' }, () => {
    if (activeSkills.length === 0) {
      ImGui.textColored(PALETTE.crimson, 'No active skills found!');
      return;
    }
    const listW = getEffectiveAvailWidth(ImGui, 420);
    withChild(ImGui, 'TestSkillList', listW, 120, ImGui.ChildFlags?.Border ?? 1, 0, () => {
      for (let i = 0; i < activeSkills.length; i++) {
        const skill = activeSkills[i];
        if (isPlaceholderSkill(skill)) continue;
        const displayName =
          skill.skillName || skill.resolvedName || `TypeID 0x${(skill.typeId || 0).toString(16).toUpperCase()}`;
        const wsTag = (resolveWeaponSetOf(skill) || 1) === 2 ? 'WS II' : 'WS I';
        if (ImGui.selectable(`[${wsTag}] ${rawDrawText(displayName)}##test${i}`, testSkillIndex === i)) {
          testSkillIndex = i;
        }
      }
    });

    const tModeRes = uiChipGroup(ImGui, 'rb_test_mode', TEST_MODE_CHIPS, String(testTargetModeVal), {
      multi: false,
      tone: 'gold',
      height: 21,
    });
    if (tModeRes.changed) testTargetModeVal = Number(tModeRes.selected) || 0;

    if (testTargetModeVal === 5) {
      if (uiToggle(ImGui, 'Use Live Cursor Direction (Exact Jacobian)##test_cur', mvTestCur, { tone: 'gold' })) {
        testUseCursorVal = mvTestCur.value;
      }
      if (!testUseCursorVal) {
        if (drawDirectionAimDial(ImGui, 'test_aim', mvTestDir, 38)) testDirectionVal = mvTestDir.value;
        ImGui.sameLine(0, 12);
        ImGui.beginGroup();
        try {
          if (uiSliderInt(ImGui, 'Angle##test', mvTestDir, 0, 359, { suffix: ' deg', tone: 'gold', compact: true })) {
            testDirectionVal = mvTestDir.value;
          }
          if (uiSliderInt(ImGui, 'Distance##test', mvTestDist, 10, 500, { suffix: 'u', tone: 'cyan', compact: true })) {
            testDistanceVal = mvTestDist.value;
          }
        } finally {
          ImGui.endGroup();
        }
      } else if (
        uiSliderInt(ImGui, 'Distance##test', mvTestDist, 10, 500, { suffix: 'u', tone: 'cyan', compact: true })
      ) {
        testDistanceVal = mvTestDist.value;
      }
      if (uiToggle(ImGui, 'Channeled (auto-releases @800ms)##test_ch', mvTestChan, { tone: 'info' })) {
        testChanneledVal = mvTestChan.value;
      }
    }

    if (testSkillIndex >= 0 && testSkillIndex < activeSkills.length) {
      const skill = activeSkills[testSkillIndex];
      if (
        uiButton(ImGui, 'CAST TEST SKILL##rb_cast_test', {
          variant: 'primary',
          tone: 'gold',
          width: 170,
          height: 28,
        }) &&
        isRotationWorldSafe()
      ) {
        let target = null;
        if (testTargetModeVal === 0) {
          const pl = POE2Cache.getLocalPlayer();
          const alive =
            POE2Cache.getEntities({ monstersOnly: true, aliveOnly: true, maxDistance: 300, lightweight: true }) || [];
          let bestD = Infinity;
          for (let a = 0; a < alive.length; a++) {
            const m = alive[a];
            if (!m || !pl || !isValidServerEntityId(m.id) || !isValidHostileMonsterTarget(m)) continue;
            const d = Math.hypot((m.gridX || 0) - (pl.gridX || 0), (m.gridY || 0) - (pl.gridY || 0));
            if (d < bestD) {
              bestD = d;
              target = m;
            }
          }
        } else if (testTargetModeVal === 1) {
          target = findNearestDeadEntity(300);
        } else if (testTargetModeVal === 2) {
          target = findAliveEntityNearestToCursor(500);
        } else if (testTargetModeVal === 3) {
          target = findDeadEntityNearestToCursor(500);
        }
        let exactDeltas = null;
        if (testTargetModeVal === 5 && testUseCursorVal && typeof ImGui.getMousePos === 'function') {
          exactDeltas = projectCursorToGridDeltas(
            POE2Cache.getRawPOE2(),
            POE2Cache.getLocalPlayer(),
            ImGui.getMousePos(),
            testDistanceVal
          );
        }
        const castMode = testTargetModeVal <= 3 ? 0 : testTargetModeVal === 4 ? 1 : 2;
        const testChan = testTargetModeVal === 5 && testChanneledVal;
        testCastSkill(skill, castMode, testDirectionVal, testDistanceVal, target, testChan, exactDeltas);
      }
      if (_activeChannel) {
        ImGui.sameLine(0, 8);
        if (uiButton(ImGui, 'Stop Channel##rb_stop_ch', { variant: 'danger', height: 28 })) {
          resetChannel('sandbox-manual-stop');
        }
      }
    }
  });

  withAccordion(ImGui, 'rb_ent_exp', 'Entity Skills Explorer', { tone: 'info', defaultOpen: false }, () => {
    if (
      uiSliderInt(ImGui, 'Search Range##ent_rng', mvEntRng, 50, 2000, {
        suffix: 'u',
        defaultVal: 500,
        tone: 'cyan',
        compact: true,
      })
    ) {
      entitySkillsRangeVal = mvEntRng.value;
      _entitySkillsCacheAt = 0;
    }
    const player = isRotationWorldSafe() ? POE2Cache.getLocalPlayer() : null;
    if (!player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) {
      ImGui.textColored(PALETTE.amber, 'Waiting for player...');
      return;
    }
    const now = Date.now();
    if (now - _entitySkillsCacheAt > 250) {
      _entitySkillsCacheAt = now;
      const allEntities =
        POE2Cache.getEntities({ maxDistance: entitySkillsRangeVal, lightweight: true, includeSkills: true }) || [];
      const found = [];
      for (let i = 0; i < allEntities.length; i++) {
        const e = allEntities[i];
        if (!e || e.isLocalPlayer || !e.activeSkills || e.activeSkills.length === 0) continue;
        found.push({
          entity: e,
          distance: Math.hypot((e.gridX || 0) - player.gridX, (e.gridY || 0) - player.gridY),
        });
      }
      found.sort((a, b) => a.distance - b.distance);
      _entitySkillsCache = found;
    }

    ImGui.text(`Found ${_entitySkillsCache.length} entities with active skills`);
    const listW = getEffectiveAvailWidth(ImGui, 420);
    withChild(ImGui, 'EntitySkillsList', listW, 170, ImGui.ChildFlags?.Border ?? 1, 0, () => {
      for (let i = 0; i < _entitySkillsCache.length; i++) {
        const { entity, distance } = _entitySkillsCache[i];
        const shortName = rawDrawText((entity.name || 'Unknown').split('/').pop());
        withAccordion(
          ImGui,
          `rb_eh_${entity.id ?? i}`,
          `[${distance.toFixed(0)}u] ${shortName}`,
          { badge: `${entity.activeSkills.length}`, tone: 'cyan', height: 24 },
          () => {
            for (let s = 0; s < entity.activeSkills.length; s++) {
              const sk = entity.activeSkills[s];
              const nm = sk.skillName || sk.resolvedName || `0x${(sk.typeId || 0).toString(16)}`;
              ImGui.text(`  ${s + 1}. ${escImGui(nm)}`);
            }
          }
        );
      }
    });
  });

  if (isExpertMode()) {
    withAccordion(
      ImGui,
      'rb_inspect',
      'Skill Struct Inspector (Console Dump)',
      { tone: 'muted', defaultOpen: false },
      () => {
        uiWrappedText(
          ImGui,
          'Dumps active skill TypeIDs, grantedEffect, weaponSet, and packet bytes.',
          PALETTE.textMuted
        );
        if (
          uiButton(ImGui, 'Dump Active Skills -> Console##rb_dump', { variant: 'secondary', tone: 'gold', width: 240 })
        ) {
          try {
            dumpSkillStructs();
          } catch (e) {
            console.log(`[SkillFinder] error: ${e}`);
          }
        }
      }
    );
  }
}

function drawManageUI() {
  const mvRotName = getCachedMV(ImGui, 'rb_rotname', rotationNameText);
  withCard(ImGui, 'rot_manage_card', { tone: 'gold', title: 'Rotation Profile Management' }, () => {
    settingsRow(
      ImGui,
      `Active: ${currentRotationName}`,
      () => {
        const rowAvailW = getEffectiveAvailWidth(ImGui, 220);
        const profInW = Math.max(88, Math.min(160, rowAvailW - 76));
        const nm = uiTextInput(ImGui, 'rb_rotname_in', mvRotName, 'Profile name...', { width: profInW });
        if (nm.changed) rotationNameText = nm.value;
        ImGui.sameLine(0, 6);
        if (uiButton(ImGui, 'Save As##rb_save_prof', { variant: 'primary', tone: 'gold', compact: true })) {
          currentRotationName = (rotationNameText || '').trim() || 'default';
          rotationNameText = currentRotationName;
          saveRotations();
        }
      },
      { labelRatio: 0.36 }
    );

    gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 4 });
    ImGui.textColored(PALETTE.gold, 'Saved Profiles:');
    for (let i = 0; i < availableRotations.length; i++) {
      const rotName = availableRotations[i];
      if (rotName === currentRotationName) {
        statusBadge(ImGui, `> ${rotName} (active)`, 'ok');
      } else {
        if (uiButton(ImGui, `Load: ${rawDrawText(rotName)}##rb_load_${i}`, { variant: 'secondary', compact: true })) {
          switchRotation(rotName);
        }
        if (rotName !== 'default') {
          ImGui.sameLine(0, 6);
          if (
            uiConfirmButton(ImGui, `Delete##rb_delprof_${i}`, {
              id: `rb_delprof_${rotName}`,
              confirmLabel: 'Confirm Del?',
              variant: 'danger',
              compact: true,
            })
          ) {
            deleteRotationProfile(rotName);
          }
        }
      }
    }

    gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 6 });
    if (
      uiConfirmButton(ImGui, 'Clear Current Rotation##rb_clear_rot', {
        id: 'rb_clear_current_rot',
        confirmLabel: 'Confirm Clear All?',
        variant: 'danger',
        tooltip: 'Removes every step from the active rotation profile',
      })
    ) {
      rotations = [];
      editingIndex = -1;
      editChannelTimeoutSkillIdx = -1;
      saveRotations();
    }
  });
}

export function drawRotationTab() {
  drawRotationBuilder();
}

export function executeRotationOnTarget(targetEntity, distance, opts = null) {
  return executeRotation(targetEntity, distance, opts);
}

export {
  buildTargetPacket,
  buildSelfPacket,
  buildDirectionalPacket,
  buildContinuationPacket,
  buildMovementPacket,
  buildMovementStop,
  sendChannelStart,
  sendChannelEnd,
  sendStopAction,
  executeChanneledSkill,
  angleToDeltas,
  directGridDeltas,
  findSkillByName,
  getActiveSkills,
  findNearestDeadEntity,
  findEntityNearestToCursor,
  findAliveEntityNearestToCursor,
  findDeadEntityNearestToCursor,
  evaluateCondition,
  _isOnCd,
};

export function initialize() {
  loadRotations();
}

export default {
  initialize,
  executeRotationOnTarget,
  getLastRotationCastMeta,
  channelArbiterTick,
  resetChannel,
  lastNoFireReason,
  drawRotationTab,
  drawSmartAutoFlowStrip,
  classifySkillForAutoFlow,
  autoBuildSmartRotation,
  getAutoFlowState,
  setAutoFlowEnabled,
  setAutoFlowProfile,
  toggleAutoFlowSkillExcluded,
  convertAutoFlowToCustomPipeline,
  buildTargetPacket,
  buildSelfPacket,
  buildDirectionalPacket,
  buildContinuationPacket,
  buildMovementPacket,
  buildMovementStop,
  sendStopAction,
  executeChanneledSkill,
  angleToDeltas,
  directGridDeltas,
  projectCursorToGridDeltas,
  migrateSkillEntry,
  SKILL_RENAME_MIGRATION_MAP,
};
