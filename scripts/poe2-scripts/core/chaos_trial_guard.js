import { POE2Cache } from '../poe2_cache.js';
import { OFFSETS, isInGameMemorySafe, isUserPtr, readGroundEffect, readAreaMapMods } from './offsets.js';
import { isValidServerEntityId } from './packets.js';
import { isNonMapArea } from '../generated/world_areas_db.js';
import { onSessionReset } from './unified_menu_host.js';

export const MAX_RUIN_STACKS = 7;
export const DEFAULT_RUIN_CHICKEN_THRESHOLD = 5;

export const CHAOS_BUILD_FLAG_KEYS = Object.freeze([
  'isMelee',
  'isLowMobility',
  'isES',
  'isCI',
  'isMoM',
  'isArmour',
  'isEvasion',
  'isLowChaosRes',
  'isMinion',
]);

const BUFF_TYPE_FLASK = 4;
const POSITIVE_OR_IMMUNITY_BUFF_RX = /immune_to_|_immunity|immunity_|^flask_effect_|^charm_|^herald_|^shrine_/i;

const CHAOS_TRIAL_AREA_ID_RX = /^(?:Ultimatum|ChaosTrial|TempleOfChaos|TrialOfChaos|G3_10(?=$|_(?!Airlock)))/i;
const CHAOS_TRIAL_AREA_NAME_RX = /Trial of Chaos|Temple of Chaos|Ultimatum|Trialmaster/i;
const CHAOS_SAFE_HUB_ID_RX =
  /^(?:UltimatumHub|ChaosTrialHub|TempleOfChaosHub|G3_10_Airlock|Hideout.*)$|(?:Hub|Airlock|Town|Hideout|Refuge|Encampment)$/i;
const CHAOS_SAFE_HUB_NAME_RX = /\b(?:Hub|Airlock|Town|Hideout|Refuge|Encampment)\b/i;
const KNOWN_NON_CHAOS_AREA_ID_RX =
  /^(?:G[1-6]_(?!10(?:$|_))|C[1-6]_|Map|Sanctum|Expedition|Abyss|Ritual|Delirium|Conquerors)/i;

export const RUIN_BUFF_RX =
  /ult?imatum_.*ruin|ulimatum_daemon_beam_.*_and_ruin|ultimatum_?ruin|chaos_?trial_?ruin|ruin_?stack|ground_vortex_.*ruin|(?:^|[/_-])ruin(?:$|[/_-])/i;

const FATE_ITEM_RX = /(?:Cowardly|Deadly|Victorious)\s*Fate|UltimatumFate/i;
const TRIALMASTER_RX = /Trialmaster|BossUltimatum|ChaosMaster/i;

const MAX_HAZARDS_COLLECTED = 24;
const FATE_CACHE_FRAME_TTL = 24;

function freezeDeep(obj) {
  if (obj && typeof obj === 'object' && !Object.isFrozen(obj)) {
    Object.freeze(obj);
    const keys = Object.keys(obj);
    for (let i = 0; i < keys.length; i++) {
      freezeDeep(obj[keys[i]]);
    }
  }
  return obj;
}

function readFiniteOpt(val) {
  if (val === null || val === undefined || val === '' || typeof val === 'boolean') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function clampRuinThreshold(val, fallback = DEFAULT_RUIN_CHICKEN_THRESHOLD) {
  const parsed = readFiniteOpt(val);
  const raw = parsed !== null ? parsed : fallback;
  return Math.max(1, Math.min(MAX_RUIN_STACKS, Math.trunc(raw)));
}

let _sharedRuinThreshold = DEFAULT_RUIN_CHICKEN_THRESHOLD;
let _sharedChaosState = null;

let _fateCacheFrame = -1;
let _fateCacheApi = null;
let _fateCacheAreaId = '';
let _fateCacheValue = 0;

export function resetChaosTrialCache() {
  _fateCacheFrame = -1;
  _fateCacheApi = null;
  _fateCacheAreaId = '';
  _fateCacheValue = 0;
  _sharedChaosState = null;
  if (POE2Cache && typeof POE2Cache === 'object') {
    POE2Cache.chaosTrialState = null;
  }
}

if (POE2Cache && typeof POE2Cache.onAreaChange === 'function') {
  POE2Cache.onAreaChange(() => {
    resetChaosTrialCache();
  });
}
onSessionReset(() => {
  _sharedRuinThreshold = DEFAULT_RUIN_CHICKEN_THRESHOLD;
  resetChaosTrialCache();
});

export function getSharedRuinThreshold() {
  return _sharedRuinThreshold;
}

export function setSharedRuinThreshold(threshold) {
  _sharedRuinThreshold = clampRuinThreshold(threshold, _sharedRuinThreshold);
  return _sharedRuinThreshold;
}

export function evaluateRuinAlert(ruinStacks, threshold = _sharedRuinThreshold, ctx = {}) {
  const stacksRaw = readFiniteOpt(ruinStacks);
  const stacks = stacksRaw !== null ? Math.max(0, Math.min(MAX_RUIN_STACKS, Math.trunc(stacksRaw))) : 0;
  const chickenThreshold = clampRuinThreshold(threshold, _sharedRuinThreshold);
  const warnAt = Math.max(1, Math.min(chickenThreshold, Math.max(3, chickenThreshold - 1)));
  const shouldChicken = stacks >= chickenThreshold;
  const shouldWarn = stacks >= warnAt;
  const hazardCount = Math.max(0, readFiniteOpt(ctx?.hazardCount) ?? 0);
  const trialmasterActive = Boolean(ctx?.trialmasterActive);

  let dangerLevel = 'safe';
  if (stacks >= 6 || shouldChicken) {
    dangerLevel = 'critical';
  } else if (stacks >= 4 || hazardCount >= 3 || trialmasterActive) {
    dangerLevel = 'high';
  } else if (stacks >= 2 || hazardCount > 0) {
    dangerLevel = 'elevated';
  }

  return {
    ruinStacks: stacks,
    maxRuin: MAX_RUIN_STACKS,
    chickenThreshold,
    warnAt,
    shouldChicken,
    shouldWarn,
    dangerLevel,
    ruinPct: (stacks / MAX_RUIN_STACKS) * 100,
  };
}

export function publishChaosTrialState(state) {
  if (!state || typeof state !== 'object') {
    _sharedChaosState = null;
    if (POE2Cache && typeof POE2Cache === 'object') {
      POE2Cache.chaosTrialState = null;
    }
    return null;
  }
  const frameNumber = POE2Cache && typeof POE2Cache.getFrameNumber === 'function' ? POE2Cache.getFrameNumber() : 0;
  const stamped = {
    ...state,
    updatedAt: Date.now(),
    frameNumber,
  };
  _sharedChaosState = stamped;
  if (POE2Cache && typeof POE2Cache === 'object') {
    POE2Cache.chaosTrialState = stamped;
  }
  return stamped;
}

export function getSharedChaosTrialState() {
  return _sharedChaosState ? { ..._sharedChaosState } : null;
}

export const ULTIMATUM_TRIBULATIONS = freezeDeep({
  stalking_shade: {
    id: 'stalking_shade',
    name: 'Stalking Shade',
    aliases: ['stalking shade', 'stalking_shade', 'ruin shade', 'shade'],
    baseRisk: 92,
    tier: 'fatal',
    appliesRuin: true,
    tags: ['ruin', 'chase', 'untargetable'],
    summary: 'Invulnerable shade chases player and applies Ruin on hit',
    buildPenalties: { isMelee: 15, isLowMobility: 20 },
  },
  impending_doom: {
    id: 'impending_doom',
    name: 'Impending Doom',
    aliases: ['impending doom', 'impending_doom', 'doom ring', 'expanding ring'],
    baseRisk: 82,
    tier: 'fatal',
    appliesRuin: false,
    tags: ['arena_denial', 'burst', 'chaos'],
    summary: 'Expanding dark rings detonate for massive area burst',
    buildPenalties: { isLowMobility: 18, isMelee: 10, isLowChaosRes: 14, isMinion: 8 },
  },
  petrification_statues: {
    id: 'petrification_statues',
    name: 'Petrification Statues',
    aliases: ['petrification statues', 'petrification_statues', 'petrifying gaze', 'stone gaze'],
    baseRisk: 80,
    tier: 'high',
    appliesRuin: false,
    tags: ['cc', 'petrify', 'cone'],
    summary: 'Statues petrify player if caught in gaze cone',
    buildPenalties: { isLowMobility: 15, isMelee: 12 },
  },
  ruinous_monsters: {
    id: 'ruinous_monsters',
    name: 'Ruinous Monsters',
    aliases: ['ruinous monsters', 'ruinous_monsters', 'monsters apply ruin', 'ruin on hit'],
    baseRisk: 88,
    tier: 'fatal',
    appliesRuin: true,
    tags: ['ruin', 'hit'],
    summary: 'Special monster attacks apply Ruin stacks directly',
    buildPenalties: { isMelee: 18, isEvasion: -8, isMinion: -6 },
  },
  volatile_fiends: {
    id: 'volatile_fiends',
    name: 'Volatile Fiends',
    aliases: ['volatile fiends', 'volatile_fiends', 'volatile dead', 'corpse explode'],
    baseRisk: 72,
    tier: 'high',
    appliesRuin: false,
    tags: ['on_death', 'fire', 'burst'],
    summary: 'Slain enemies spawn high-damage homing volatile explosions',
    buildPenalties: { isMelee: 16, isLowMobility: 12, isMinion: 8 },
  },
  blood_globules: {
    id: 'blood_globules',
    name: 'Blood Globules',
    aliases: ['blood globules', 'blood_globules', 'crimson orbs', 'blood orbs'],
    baseRisk: 68,
    tier: 'high',
    appliesRuin: false,
    tags: ['chase', 'physical', 'bleed'],
    summary: 'Pulsing blood orbs pursue player and explode in physical/bleed AoE',
    buildPenalties: { isLowMobility: 14, isMelee: 8, isMinion: 6 },
  },
  choking_miasma: {
    id: 'choking_miasma',
    name: 'Choking Miasma',
    aliases: ['choking miasma', 'choking_miasma', 'miasma', 'caustic cloud'],
    baseRisk: 66,
    tier: 'high',
    appliesRuin: false,
    tags: ['dot', 'chaos', 'no_recovery'],
    summary: 'Toxic ground clouds suppress recovery and deal sustained chaos DoT',
    buildPenalties: { isCI: -30, isES: 10, isMelee: 10, isLowChaosRes: 18, isMinion: 10 },
  },
  escalating_damage: {
    id: 'escalating_damage',
    name: 'Escalating Damage',
    aliases: ['escalating damage', 'escalating_damage', 'escalating damage taken'],
    baseRisk: 64,
    tier: 'high',
    appliesRuin: false,
    tags: ['damage_taken', 'scaling'],
    summary: 'Player takes progressively more damage over the duration of each trial',
    buildPenalties: { isLowMobility: 8, isLowChaosRes: 6 },
  },
  stormcaller_runes: {
    id: 'stormcaller_runes',
    name: 'Stormcaller Runes',
    aliases: ['stormcaller runes', 'stormcaller_runes', 'lightning runes', 'lightning storm'],
    baseRisk: 58,
    tier: 'medium',
    appliesRuin: false,
    tags: ['ground_aoe', 'lightning', 'shock'],
    summary: 'Delayed lightning circles erupt underfoot and apply Shock',
    buildPenalties: { isLowMobility: 14, isMinion: 8 },
  },
  turrets: {
    id: 'turrets',
    name: 'Turrets',
    aliases: ['turrets', 'vaal turrets', 'fire turrets', 'arrow turrets', 'pyramids'],
    baseRisk: 54,
    tier: 'medium',
    appliesRuin: false,
    tags: ['projectile', 'beam'],
    summary: 'Arena turrets fire periodic projectile volleys or sweeping beams',
    buildPenalties: { isLowMobility: 10, isMinion: 6 },
  },
  heart_tethers: {
    id: 'heart_tethers',
    name: 'Heart Tethers',
    aliases: ['heart tethers', 'heart_tethers', 'grasping vines', 'tethers'],
    baseRisk: 62,
    tier: 'high',
    appliesRuin: false,
    tags: ['slow', 'cc'],
    summary: 'Tethers slow movement speed and increase incoming damage until broken',
    buildPenalties: { isLowMobility: 18, isMelee: 8 },
  },
  siphoning_ring: {
    id: 'siphoning_ring',
    name: 'Siphoning Ring',
    aliases: ['siphoning ring', 'siphoning_ring', 'mana drain', 'flask drain'],
    baseRisk: 60,
    tier: 'medium',
    appliesRuin: false,
    tags: ['drain', 'mana', 'es'],
    summary: 'Drain rings sap mana, flasks, and prevent ES recharge',
    buildPenalties: { isMoM: 25, isCI: 20, isES: 15, isMinion: 6 },
  },
  sawblades: {
    id: 'sawblades',
    name: 'Sawblades',
    aliases: ['sawblades', 'razor dance', 'razor_dance', 'razor blades', 'spinning blades', 'blades'],
    baseRisk: 50,
    tier: 'medium',
    appliesRuin: false,
    tags: ['physical', 'bleed', 'hazard'],
    summary: 'Travelling sawblades cross the arena inflicting heavy physical/bleed hits',
    buildPenalties: { isArmour: -8, isLowMobility: 10, isMinion: 8 },
  },
  reduced_defences: {
    id: 'reduced_defences',
    name: 'Reduced Defences',
    aliases: ['reduced defences', 'reduced_defences', 'less armour', 'less evasion', 'less energy shield'],
    baseRisk: 52,
    tier: 'medium',
    appliesRuin: false,
    tags: ['defence_shred'],
    summary: 'Reduces player Armour, Evasion, or Energy Shield',
    buildPenalties: { isCI: 22, isES: 14, isArmour: 12, isEvasion: 12 },
  },
  lethal_rare: {
    id: 'lethal_rare',
    name: 'Lethal Rare Monsters',
    aliases: [
      'lethal rare',
      'lethal_rare',
      'deadly rares',
      'monster crit',
      'monster_crit',
      'monster crits',
      'always crit',
    ],
    baseRisk: 56,
    tier: 'medium',
    appliesRuin: false,
    tags: ['crit', 'burst'],
    summary: 'Rare monsters gain extra dangerous modifiers or critical strikes',
    buildPenalties: { isMelee: 10, isLowChaosRes: 8, isMinion: 6 },
  },
  monster_speed: {
    id: 'monster_speed',
    name: 'Monster Speed',
    aliases: ['monster speed', 'monster_speed', 'monster haste', 'monster_haste', 'hasted monsters', 'increased speed'],
    baseRisk: 46,
    tier: 'medium',
    appliesRuin: false,
    tags: ['speed'],
    summary: 'Monsters gain attack, cast, and movement speed',
    buildPenalties: { isLowMobility: 10 },
  },
  monster_resistances: {
    id: 'monster_resistances',
    name: 'Monster Resistances',
    aliases: ['monster resistances', 'monster_resistances', 'elemental resistances', 'resistant monsters'],
    baseRisk: 26,
    tier: 'low',
    appliesRuin: false,
    tags: ['tanky'],
    summary: 'Monsters take reduced elemental/chaos damage without adding lethality',
    buildPenalties: {},
  },
  random_curses: {
    id: 'random_curses',
    name: 'Cursed Arena',
    aliases: ['cursed arena', 'random curses', 'temporal chains', 'enfeeble', 'vulnerability', 'despair'],
    baseRisk: 42,
    tier: 'medium',
    appliesRuin: false,
    tags: ['curse'],
    summary: 'Applies periodic curses inside the arena',
    buildPenalties: { isLowMobility: 8, isLowChaosRes: 10 },
  },
  volatile_cores: {
    id: 'volatile_cores',
    name: 'Volatile Cores',
    aliases: ['volatile cores', 'volatile_cores'],
    baseRisk: 75,
    tier: 'high',
    appliesRuin: false,
    tags: ['on_death', 'burst', 'fire'],
    summary: 'Volatile cores erupt on detonation for lethal area damage',
    buildPenalties: { isMelee: 14, isLowMobility: 14, isMinion: 8 },
  },
  no_regen: {
    id: 'no_regen',
    name: 'No Regeneration',
    aliases: ['no regen', 'no_regen', 'no regeneration', 'cannot regenerate'],
    baseRisk: 70,
    tier: 'high',
    appliesRuin: false,
    tags: ['no_recovery', 'sustain'],
    summary: 'Disables life, energy shield, and mana regeneration',
    buildPenalties: { isES: 14, isMoM: 16, isMelee: 10 },
  },
  less_recovery: {
    id: 'less_recovery',
    name: 'Reduced Recovery',
    aliases: ['less recovery', 'less_recovery', 'reduced recovery', 'reduced_recovery'],
    baseRisk: 65,
    tier: 'high',
    appliesRuin: false,
    tags: ['no_recovery', 'sustain'],
    summary: 'Reduces life, energy shield, and mana recovery rate',
    buildPenalties: { isES: 12, isMoM: 12, isMelee: 8 },
  },
  minus_max_res: {
    id: 'minus_max_res',
    name: 'Reduced Resistances',
    aliases: ['minus max res', 'minus_max_res', 'less resistances', 'less_resistances', 'reduced resistances'],
    baseRisk: 65,
    tier: 'high',
    appliesRuin: false,
    tags: ['defence_shred', 'elemental'],
    summary: 'Lowers player maximum elemental and chaos resistances',
    buildPenalties: { isLowChaosRes: 12, isMelee: 8 },
  },
  elemental_penetration: {
    id: 'elemental_penetration',
    name: 'Elemental Penetration',
    aliases: ['elemental penetration', 'elemental_penetration', 'monster elemental penetration'],
    baseRisk: 65,
    tier: 'high',
    appliesRuin: false,
    tags: ['elemental', 'burst'],
    summary: 'Monster elemental hits penetrate player resistances',
    buildPenalties: { isMelee: 10 },
  },
  less_cooldown: {
    id: 'less_cooldown',
    name: 'Reduced Cooldown Recovery',
    aliases: ['less cooldown', 'less_cooldown', 'reduced cooldown', 'reduced_cooldown'],
    baseRisk: 55,
    tier: 'medium',
    appliesRuin: false,
    tags: ['debuff', 'cooldown'],
    summary: 'Slows skill cooldown recovery rate inside the arena',
    buildPenalties: { isLowMobility: 10 },
  },
  corrupted_blood: {
    id: 'corrupted_blood',
    name: 'Corrupted Blood',
    aliases: ['corrupted blood', 'corrupted_blood'],
    baseRisk: 55,
    tier: 'medium',
    appliesRuin: false,
    tags: ['dot', 'physical', 'bleed'],
    summary: 'Inflicts stacking Corrupted Blood physical DoT',
    buildPenalties: { isES: 10, isMelee: 10 },
  },
  extra_chaos: {
    id: 'extra_chaos',
    name: 'Extra Chaos Damage',
    aliases: ['extra chaos', 'extra_chaos', 'monsters deal extra chaos'],
    baseRisk: 50,
    tier: 'medium',
    appliesRuin: false,
    tags: ['chaos', 'burst'],
    summary: 'Monsters deal a portion of physical damage as extra Chaos damage',
    buildPenalties: { isCI: -35, isLowChaosRes: 22, isMelee: 8 },
  },
  fiery_death: {
    id: 'fiery_death',
    name: 'Fiery Death',
    aliases: ['fiery death', 'fiery_death'],
    baseRisk: 45,
    tier: 'medium',
    appliesRuin: false,
    tags: ['on_death', 'fire'],
    summary: 'Slain enemies trigger delayed fire explosions',
    buildPenalties: { isMelee: 12, isLowMobility: 8 },
  },
  flame_turret: {
    id: 'flame_turret',
    name: 'Flame Turrets',
    aliases: ['flame turret', 'flame_turret', 'flame turrets'],
    baseRisk: 45,
    tier: 'medium',
    appliesRuin: false,
    tags: ['projectile', 'fire'],
    summary: 'Arena flame turrets sweep fire projectiles across the floor',
    buildPenalties: { isLowMobility: 10 },
  },
  chaos_turret: {
    id: 'chaos_turret',
    name: 'Chaos Turrets',
    aliases: ['chaos turret', 'chaos_turret', 'chaos turrets'],
    baseRisk: 35,
    tier: 'low',
    appliesRuin: false,
    tags: ['projectile', 'chaos'],
    summary: 'Arena chaos turrets fire periodic chaos bolts',
    buildPenalties: { isCI: -20, isLowChaosRes: 14 },
  },
  less_flask: {
    id: 'less_flask',
    name: 'Reduced Flask Charges',
    aliases: ['less flask', 'less_flask', 'reduced flask charges'],
    baseRisk: 30,
    tier: 'low',
    appliesRuin: false,
    tags: ['sustain', 'flask'],
    summary: 'Reduces flask charges gained inside the Trial of Chaos',
    buildPenalties: {},
  },
  chilling_turret: {
    id: 'chilling_turret',
    name: 'Chilling Turrets',
    aliases: ['chilling turret', 'chilling_turret', 'chilling turrets'],
    baseRisk: 25,
    tier: 'low',
    appliesRuin: false,
    tags: ['projectile', 'cold', 'slow'],
    summary: 'Arena chilling turrets slow movement with cold projectiles',
    buildPenalties: { isLowMobility: 8 },
  },
  chilled_ground: {
    id: 'chilled_ground',
    name: 'Chilled Ground',
    aliases: ['chilled ground', 'chilled_ground'],
    baseRisk: 25,
    tier: 'low',
    appliesRuin: false,
    tags: ['ground_aoe', 'cold', 'slow'],
    summary: 'Patches of chilled ground slow player movement speed',
    buildPenalties: { isLowMobility: 8 },
  },
  monster_life: {
    id: 'monster_life',
    name: 'Monster Life',
    aliases: ['monster life', 'monster_life', 'more monster life'],
    baseRisk: 20,
    tier: 'low',
    appliesRuin: false,
    tags: ['tanky'],
    summary: 'Monsters gain increased maximum life without extra damage',
    buildPenalties: {},
  },
  monster_es: {
    id: 'monster_es',
    name: 'Monster Energy Shield',
    aliases: ['monster es', 'monster_es', 'monsters gain energy shield'],
    baseRisk: 20,
    tier: 'low',
    appliesRuin: false,
    tags: ['tanky'],
    summary: 'Monsters gain extra maximum energy shield',
    buildPenalties: {},
  },
  armoured_monsters: {
    id: 'armoured_monsters',
    name: 'Armoured Monsters',
    aliases: ['armoured monsters', 'armoured_monsters', 'armored monsters'],
    baseRisk: 20,
    tier: 'low',
    appliesRuin: false,
    tags: ['tanky'],
    summary: 'Monsters gain extra armour mitigating physical hits',
    buildPenalties: {},
  },
});

const TRIBULATION_LIST = Object.freeze(Object.values(ULTIMATUM_TRIBULATIONS));

const SORTED_TRIBULATION_ALIASES = Object.freeze(
  TRIBULATION_LIST.flatMap((entry) =>
    entry.aliases.map((alias) => Object.freeze({ alias, isSingleWord: !/[\s_-]/.test(alias), entry }))
  ).sort((a, b) => b.alias.length - a.alias.length)
);

const HAZARD_RULES = Object.freeze([
  Object.freeze({
    kind: 'stalking_shade',
    label: 'Stalking Shade',
    danger: 100,
    ruin: true,
    rx: /StalkingShade|RuinShade|Ult?imatum.*Shade/i,
  }),
  Object.freeze({
    kind: 'impending_doom',
    label: 'Impending Doom',
    danger: 90,
    ruin: false,
    rx: /ImpendingDoom|Ult?imatum.*DoomRing|ChaosDoom/i,
  }),
  Object.freeze({
    kind: 'petrification_statue',
    label: 'Petrify Statue',
    danger: 85,
    ruin: false,
    rx: /PetrificationStatue|GorgonStatue|StoneGaze/i,
  }),
  Object.freeze({
    kind: 'blood_globule',
    label: 'Blood Globule',
    danger: 75,
    ruin: false,
    rx: /BloodGlobule|Ult?imatum.*BloodOrb|VolatileFiend/i,
  }),
  Object.freeze({
    kind: 'stormcaller_rune',
    label: 'Stormcaller Rune',
    danger: 68,
    ruin: false,
    rx: /StormcallerRune|Ult?imatum.*LightningRune/i,
  }),
  Object.freeze({
    kind: 'turret',
    label: 'Chaos Turret',
    danger: 62,
    ruin: false,
    rx: /Ult?imatum.*Turret|VaalTurret|FlameTurret|ChaosTurret|ChillingTurret|Sawblade|SpinningBlade/i,
  }),
  Object.freeze({
    kind: 'volatile_core',
    label: 'Volatile Core',
    danger: 80,
    ruin: false,
    rx: /VolatileCore|Ult?imatum.*Volatile/i,
  }),
  Object.freeze({
    kind: 'siphoning_ring',
    label: 'Siphoning Ring',
    danger: 72,
    ruin: false,
    rx: /SiphoningRing|HeartTether|Ult?imatum.*Tether/i,
  }),
  Object.freeze({
    kind: 'choking_miasma',
    label: 'Choking Miasma',
    danger: 65,
    ruin: false,
    rx: /ChokingMiasma|Ult?imatum.*Miasma/i,
  }),
]);

function resolveApi(poe2Api) {
  if (poe2Api && typeof poe2Api === 'object') return poe2Api;
  if (POE2Cache && typeof POE2Cache.getRawPOE2 === 'function') {
    return POE2Cache.getRawPOE2();
  }
  return null;
}

export function isInChaosTrial(areaInfo) {
  const target =
    areaInfo || (POE2Cache && typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null);
  if (!target) return false;
  if (target.isLoaded === false || target.isValid === false) return false;
  if (target.isTown === true || target.isHideout === true || isNonMapArea(target)) return false;

  const areaId = String(target.areaId || target.id || '').trim();
  const areaName = String(target.areaName || target.name || '').trim();
  if (!areaId && !areaName) return false;

  if (areaId) {
    if (CHAOS_SAFE_HUB_ID_RX.test(areaId)) return false;
    if (CHAOS_TRIAL_AREA_ID_RX.test(areaId)) {
      return !CHAOS_SAFE_HUB_NAME_RX.test(areaName);
    }
    if (KNOWN_NON_CHAOS_AREA_ID_RX.test(areaId)) return false;
  }

  if (CHAOS_SAFE_HUB_NAME_RX.test(areaName)) return false;
  return CHAOS_TRIAL_AREA_NAME_RX.test(areaName);
}

export function classifyChaosHazard(entity) {
  if (!entity) return null;
  if (entity.id !== undefined && Number(entity.id) >= OFFSETS.ENTITY.VisualIdThreshold) return null;
  const path = String(entity.baseEntityPath || entity.path || entity.name || '');
  const rname = String(entity.renderName || '');
  if (!path && !rname) return null;
  const combined = rname ? `${path} ${rname}` : path;

  for (let i = 0; i < HAZARD_RULES.length; i++) {
    const rule = HAZARD_RULES[i];
    if (rule.rx.test(combined)) {
      return {
        id: entity.id || 0,
        kind: rule.kind,
        label: rule.label,
        danger: rule.danger,
        appliesRuin: rule.ruin,
        gridX: Number.isFinite(entity.gridX) ? entity.gridX : 0,
        gridY: Number.isFinite(entity.gridY) ? entity.gridY : 0,
        worldX: Number.isFinite(entity.worldX) ? entity.worldX : null,
        worldY: Number.isFinite(entity.worldY) ? entity.worldY : null,
        worldZ: Number.isFinite(entity.worldZ) ? entity.worldZ : null,
        distToPlayer: Number.isFinite(entity.distToPlayer) ? entity.distToPlayer : null,
      };
    }
  }
  return null;
}

export function readRuinStacksFromBuffs(buffs) {
  if (!Array.isArray(buffs) || buffs.length === 0) return 0;
  let stacksByName = null;
  let maxStacks = 0;
  for (let i = 0; i < buffs.length; i++) {
    const b = buffs[i];
    if (!b) continue;
    const isObj = typeof b === 'object';
    if (isObj && b.buffType === BUFF_TYPE_FLASK) continue;
    const name = typeof b === 'string' ? b : String(b.name || '');
    if (!name || POSITIVE_OR_IMMUNITY_BUFF_RX.test(name) || !RUIN_BUFF_RX.test(name)) continue;

    const rawCharges = isObj ? (b.charges ?? b.stacks) : null;
    const parsedCharges = readFiniteOpt(rawCharges);
    const charges = parsedCharges !== null && parsedCharges > 0 ? Math.trunc(parsedCharges) : 1;
    const key = name.trim().toLowerCase();
    if (!stacksByName) stacksByName = new Map();
    const merged = (stacksByName.get(key) || 0) + charges;
    stacksByName.set(key, merged);
    if (merged > maxStacks) maxStacks = merged;
  }
  return Math.min(MAX_RUIN_STACKS, maxStacks);
}

function isLoadingForChaosApi(api, areaInfo) {
  if (api && !isInGameMemorySafe(api)) return true;
  if (areaInfo && (areaInfo.isLoaded === false || areaInfo.isValid === false)) return true;
  if (!POE2Cache || POE2Cache.inLoadingTransition !== true) return false;
  const raw = typeof POE2Cache.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() : null;
  return !raw || api === raw;
}

function countInscribedFates(api, opts, areaId, areaInfo = null) {
  const explicit = readFiniteOpt(opts?.fateCount);
  if (explicit !== null) {
    return Math.max(0, Math.min(3, Math.trunc(explicit)));
  }
  if (opts?.skipInventory === true || opts?.lightweight === true || isLoadingForChaosApi(api, areaInfo)) {
    return _fateCacheAreaId === areaId ? _fateCacheValue : 0;
  }
  if (Array.isArray(opts?.entities) && opts.entities.length === 0 && opts?.includeFates !== true) {
    return _fateCacheAreaId === areaId ? _fateCacheValue : 0;
  }
  if (!api || (typeof api.getMainInventory !== 'function' && typeof api.getInventory !== 'function')) return 0;

  const frameNum = POE2Cache && typeof POE2Cache.getFrameNumber === 'function' ? POE2Cache.getFrameNumber() : 0;
  if (
    opts?.forceRefresh !== true &&
    frameNum > 0 &&
    _fateCacheFrame > 0 &&
    frameNum >= _fateCacheFrame &&
    frameNum - _fateCacheFrame < FATE_CACHE_FRAME_TTL &&
    api === _fateCacheApi &&
    areaId === _fateCacheAreaId
  ) {
    return _fateCacheValue;
  }

  try {
    let inv = typeof api.getMainInventory === 'function' ? api.getMainInventory() : null;
    if ((!inv || inv.isValid === false || !Array.isArray(inv.items)) && typeof api.getInventory === 'function') {
      inv = api.getInventory(1);
    }
    if (!inv || inv.isValid === false || !Array.isArray(inv.items)) return 0;
    const seen = new Set();
    for (let i = 0; i < inv.items.length; i++) {
      const it = inv.items[i];
      if (!it) continue;
      const base = it.baseName || it.base || '';
      const path = it.itemPath || it.metadataPath || it.path || it.metadata || '';
      const text = `${base} ${it.uniqueName || ''} ${it.fullName || ''} ${it.name || ''} ${path}`;
      if (!FATE_ITEM_RX.test(text)) continue;
      const key = String(base || it.name || path || i).toLowerCase();
      seen.add(key);
    }
    const count = Math.min(3, seen.size);
    if (frameNum > 0) {
      _fateCacheFrame = frameNum;
      _fateCacheApi = api;
      _fateCacheAreaId = areaId;
      _fateCacheValue = count;
    }
    return count;
  } catch (_) {
    return 0;
  }
}

function inferRound(areaId, areaName, opts, api = null) {
  const explicit = readFiniteOpt(opts?.round);
  if (explicit !== null && explicit >= 0) {
    return Math.max(0, Math.min(10, Math.trunc(explicit)));
  }
  const source = `${areaId || ''} ${areaName || ''}`;
  const m = source.match(/(?:round|stage|room|floor|arena|trial)[_\s-]?(\d+)/i);
  if (m) return Math.max(1, Math.min(10, parseInt(m[1], 10) || 1));
  if (Array.isArray(opts?.activeMods) && opts.activeMods.length > 0) {
    return Math.max(1, Math.min(10, opts.activeMods.length + 1));
  }
  if (api && /^G3_10$/i.test(String(areaId || '')) && isInGameMemorySafe(api)) {
    try {
      const res = readAreaMapMods(api);
      const mods = Array.isArray(res) ? res : res?.list;
      if (Array.isArray(mods) && mods.length > 0) {
        let ultCount = 0;
        for (let i = 0; i < mods.length; i++) {
          const mod = mods[i];
          let idStr = typeof mod === 'string' ? mod : String(mod?.id || mod?.name || '');
          if (!idStr && Number.isInteger(mod?.statId) && typeof POE2Cache?.getStatName === 'function') {
            idStr = POE2Cache.getStatName(mod.statId) || '';
          }
          if (/ultimatum|chaos.*trial|tribulation/i.test(idStr)) ultCount++;
        }
        if (ultCount > 0) return Math.max(1, Math.min(10, ultCount));
      }
    } catch (_) {}
  }
  return 0;
}

function resolveAreaAndPlayer(api, opts) {
  const liveRaw = POE2Cache && typeof POE2Cache.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() : null;
  const useCache = !api || !liveRaw || api === liveRaw;
  const canQueryRaw = !isLoadingForChaosApi(api, opts.areaInfo || null);
  let areaInfo = opts.areaInfo || null;
  if (!areaInfo && useCache && canQueryRaw && POE2Cache && typeof POE2Cache.getAreaInfo === 'function') {
    areaInfo = POE2Cache.getAreaInfo();
  }
  if (!areaInfo && canQueryRaw && api && typeof api.getAreaInfo === 'function') {
    try {
      areaInfo = api.getAreaInfo();
    } catch (_) {
      areaInfo = null;
    }
  }

  let player = opts.player || null;
  const canQueryPlayer = !isLoadingForChaosApi(api, areaInfo);
  if (!player && useCache && canQueryPlayer && POE2Cache && typeof POE2Cache.getLocalPlayer === 'function') {
    player = POE2Cache.getLocalPlayer();
  }
  if (!player && canQueryPlayer && api && typeof api.getLocalPlayer === 'function') {
    try {
      player = api.getLocalPlayer();
    } catch (_) {
      player = null;
    }
  }
  return { areaInfo, player };
}

function collectChaosEntityPasses(api, maxDistance) {
  const liveRaw = POE2Cache && typeof POE2Cache.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() : null;
  const useCache = !api || !liveRaw || api === liveRaw;
  const fetchPass = (includeTileEntities) => {
    const qOpts = { lightweight: true, includeTileEntities, maxDistance };
    if (useCache && POE2Cache && typeof POE2Cache.getEntities === 'function') {
      return POE2Cache.getEntities(qOpts) || [];
    }
    if (api && typeof api.getEntities === 'function') {
      try {
        return api.getEntities(qOpts) || [];
      } catch (_) {
        return [];
      }
    }
    return [];
  };
  const livePass = fetchPass(false);
  const tilePass = fetchPass(true);
  const merged = [];
  const seenIds = new Set();
  const seenAddrs = new Set();
  for (let pass = 0; pass < 2; pass++) {
    const src = pass === 0 ? livePass : tilePass;
    for (let i = 0; i < src.length; i++) {
      const e = src[i];
      if (!e) continue;
      const addr = Number(e.address) || 0;
      const eid = Number(e.id) || 0;
      if (isUserPtr(addr)) {
        if (seenAddrs.has(addr) || (eid > 0 && seenIds.has(eid))) continue;
        seenAddrs.add(addr);
        if (eid > 0) seenIds.add(eid);
      } else if (eid > 0) {
        if (seenIds.has(eid)) continue;
        seenIds.add(eid);
      }
      merged.push(e);
    }
  }
  return merged;
}

function scanChaosEntities(api, opts, areaInfo = null) {
  let entities = Array.isArray(opts.entities) ? opts.entities : null;
  if (!entities) {
    if (isLoadingForChaosApi(api, areaInfo)) {
      entities = [];
    } else {
      const maxDistance = readFiniteOpt(opts.hazardRadius) ?? 160;
      entities = collectChaosEntityPasses(api, maxDistance);
    }
  }

  const hazards = [];
  let trialmasterActive = false;
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!e || e.isLocalPlayer) continue;
    const isDeadOrInactive =
      e.isDead === true ||
      e.isAlive === false ||
      e.isHiddenMonster === true ||
      (Number.isFinite(Number(e.healthMax)) && Number(e.healthMax) > 0 && Number(e.healthCurrent ?? 1) <= 0);
    const isFriendlyOrAllied =
      e.isFriendly === true ||
      e.isAllied === true ||
      e.isMine === true ||
      e.entityType === 'MonsterFriendly' ||
      e.entitySubtype === 'MonsterFriendly' ||
      e.reaction === 1;
    const validServerId = e.id === undefined || isValidServerEntityId(e.id);
    const path = String(e.baseEntityPath || e.path || e.name || '');
    const rname = String(e.renderName || '');
    const hasHostilityMeta = e.isHostile !== undefined || e.reaction !== undefined || e.healthMax !== undefined;
    const passesHostility = !hasHostilityMeta || e.isHostile === true || e.reaction === 2 || Number(e.healthMax) > 0;
    const isLiveBossTrialmaster =
      validServerId &&
      (!e.entityType || e.entityType === 'Monster') &&
      !isDeadOrInactive &&
      !isFriendlyOrAllied &&
      e.isHostile !== false &&
      e.isTargetable !== false &&
      passesHostility;
    if (!trialmasterActive && isLiveBossTrialmaster && TRIALMASTER_RX.test(rname ? `${path} ${rname}` : path)) {
      trialmasterActive = true;
    }
    const isVisualMirage = e.id !== undefined && Number(e.id) >= OFFSETS.ENTITY.VisualIdThreshold;
    let geExpired = e.groundEffectState === OFFSETS.GROUND_EFFECT.ExpiredState;
    if (
      hazards.length < MAX_HAZARDS_COLLECTED &&
      !isVisualMirage &&
      !isDeadOrInactive &&
      !isFriendlyOrAllied &&
      !geExpired
    ) {
      const haz = classifyChaosHazard(e);
      if (haz) {
        if (
          e.groundEffectState === undefined &&
          api &&
          (e.groundEffectName || e.groundEffectAddress || isUserPtr(e.address))
        ) {
          try {
            const ge = readGroundEffect(api, e);
            if (ge && (ge.expired === true || ge.state === OFFSETS.GROUND_EFFECT.ExpiredState)) {
              geExpired = true;
            }
          } catch (_) {}
        }
        if (!geExpired) hazards.push(haz);
      }
    }
  }
  return { hazards, trialmasterActive };
}

export function evaluateChaosTrialState(poe2Api, opts = {}) {
  const api = resolveApi(poe2Api);
  const { areaInfo, player } = resolveAreaAndPlayer(api, opts);
  const areaId = String(areaInfo?.areaId || areaInfo?.id || '');
  const areaName = String(areaInfo?.areaName || areaInfo?.name || '');
  const loading = opts.forceActive !== true && isLoadingForChaosApi(api, areaInfo);
  const active = !loading && (opts.forceActive === true || isInChaosTrial(areaInfo));
  const chickenThreshold = clampRuinThreshold(opts.chickenAtRuin ?? opts.ruinChickenThreshold, _sharedRuinThreshold);

  if (!active) {
    const inactive = {
      active: false,
      areaId,
      areaName,
      ruinStacks: 0,
      maxRuin: MAX_RUIN_STACKS,
      chickenThreshold,
      warnAt: Math.max(1, Math.min(chickenThreshold, Math.max(3, chickenThreshold - 1))),
      shouldChicken: false,
      shouldWarn: false,
      dangerLevel: 'safe',
      ruinPct: 0,
      round: 0,
      fateCount: 0,
      trialmasterActive: false,
      hazards: [],
    };
    if (opts.publish === true) publishChaosTrialState(inactive);
    return inactive;
  }

  const buffs = Array.isArray(opts.buffs) ? opts.buffs : Array.isArray(player?.buffs) ? player.buffs : [];
  const ruinOpt = readFiniteOpt(opts.ruinStacks);
  const ruinStacks =
    ruinOpt !== null ? Math.max(0, Math.min(MAX_RUIN_STACKS, Math.trunc(ruinOpt))) : readRuinStacksFromBuffs(buffs);

  const { hazards, trialmasterActive } = scanChaosEntities(api, opts, areaInfo);
  const alert = evaluateRuinAlert(ruinStacks, chickenThreshold, {
    hazardCount: hazards.length,
    trialmasterActive,
  });

  const result = {
    active: true,
    areaId,
    areaName,
    ruinStacks: alert.ruinStacks,
    maxRuin: alert.maxRuin,
    chickenThreshold: alert.chickenThreshold,
    warnAt: alert.warnAt,
    shouldChicken: alert.shouldChicken,
    shouldWarn: alert.shouldWarn,
    dangerLevel: alert.dangerLevel,
    ruinPct: alert.ruinPct,
    round: inferRound(areaId, areaName, opts, api),
    fateCount: countInscribedFates(api, opts, areaId, areaInfo),
    trialmasterActive,
    hazards,
  };

  if (opts.publish === true) {
    publishChaosTrialState(result);
  }
  return result;
}

function isWordBoundaryChar(ch) {
  return !ch || !/[a-z0-9]/i.test(ch);
}

function matchesBoundedWord(haystack, needle) {
  let pos = haystack.indexOf(needle);
  while (pos >= 0) {
    const before = pos > 0 ? haystack.charAt(pos - 1) : '';
    const after = pos + needle.length < haystack.length ? haystack.charAt(pos + needle.length) : '';
    if (isWordBoundaryChar(before) && isWordBoundaryChar(after)) return true;
    pos = haystack.indexOf(needle, pos + 1);
  }
  return false;
}

export function matchTribulationEntry(rawName) {
  const clean = String(rawName || '')
    .trim()
    .toLowerCase();
  if (!clean) return null;
  const stripped = clean.replace(/\s+(?:i{1,3}|[1-3])$/i, '').trim();
  const norm = stripped.replace(/[\s-]+/g, '_');
  if (Object.prototype.hasOwnProperty.call(ULTIMATUM_TRIBULATIONS, norm)) {
    return ULTIMATUM_TRIBULATIONS[norm];
  }
  for (let i = 0; i < TRIBULATION_LIST.length; i++) {
    const entry = TRIBULATION_LIST[i];
    if (entry.name.toLowerCase() === stripped || entry.name.toLowerCase() === clean) return entry;
  }
  for (let i = 0; i < SORTED_TRIBULATION_ALIASES.length; i++) {
    const item = SORTED_TRIBULATION_ALIASES[i];
    if (item.isSingleWord) {
      if (matchesBoundedWord(clean, item.alias)) return item.entry;
    } else if (clean.includes(item.alias)) {
      return item.entry;
    }
  }
  return null;
}

function inferCardTier(raw, displayName) {
  if (typeof raw === 'object' && raw !== null) {
    const explicit = readFiniteOpt(raw.tier ?? raw.level);
    if (explicit !== null) return Math.max(1, Math.min(3, Math.trunc(explicit)));
  }
  const m = String(displayName || '').match(/(?:^|\s)(?:tier\s*)?(iii|ii|i|[1-3])$/i);
  if (m) {
    const tok = m[1].toLowerCase();
    if (tok === 'iii' || tok === '3') return 3;
    if (tok === 'ii' || tok === '2') return 2;
    if (tok === 'i' || tok === '1') return 1;
  }
  return 1;
}

export function normalizeBuildProfile(buildProfile) {
  const raw = buildProfile && typeof buildProfile === 'object' ? buildProfile : {};
  const isCI = Boolean(raw.isCI || raw.ci || raw.chaosInoculation || raw.buildCI);
  const currentRuinRaw = readFiniteOpt(raw.currentRuin ?? raw.ruinStacks ?? raw.ruin) ?? 0;
  const roundRaw = readFiniteOpt(raw.round ?? raw.currentRound) ?? 0;
  return {
    ...raw,
    isMelee: Boolean(raw.isMelee || raw.melee || raw.buildMelee),
    isES: Boolean(raw.isES || raw.esBuild || raw.buildEsBuild || raw.es || raw.energyShield),
    isCI,
    isArmour: Boolean(
      raw.isArmour || raw.isArmor || raw.armour || raw.armor || raw.armourBuild || raw.armorBuild || raw.buildArmour
    ),
    isEvasion: Boolean(raw.isEvasion || raw.evasion || raw.evasionBuild || raw.buildEvasion),
    isMoM: Boolean(raw.isMoM || raw.mom || raw.mindOverMatter || raw.buildMoM),
    isLowMobility: Boolean(
      raw.isLowMobility ||
      raw.lowMoveSpeed ||
      raw.buildLowMoveSpeed ||
      raw.buildLowMobility ||
      raw.lowMobility ||
      raw.stationary ||
      raw.buildStationary ||
      raw.channeling
    ),
    isLowChaosRes:
      !isCI &&
      Boolean(
        raw.isLowChaosRes || raw.lowChaosRes || raw.buildLowChaosRes || raw.lowChaosResistance || raw.chaosVulnerable
      ),
    isMinion: Boolean(
      raw.isMinion || raw.minion || raw.buildMinion || raw.minions || raw.minionBuild || raw.summoner || raw.isSummoner
    ),
    currentRuin: Math.max(0, Math.min(MAX_RUIN_STACKS, Math.trunc(currentRuinRaw))),
    round: Math.max(0, Math.trunc(roundRaw)),
  };
}

export function rankUltimatumTribulations(choices, buildProfile = {}) {
  if (!Array.isArray(choices) || choices.length === 0) return [];
  const profile = normalizeBuildProfile(buildProfile);
  const currentRuin = profile.currentRuin;
  const round = profile.round;

  const ranked = [];
  for (let i = 0; i < choices.length; i++) {
    const raw = choices[i];
    const displayName = typeof raw === 'string' ? raw.trim() : String(raw?.name || raw?.text || '').trim();
    if (!displayName) continue;

    const cardTier = inferCardTier(raw, displayName);
    const entry = matchTribulationEntry(displayName);

    let score = entry ? entry.baseRisk : 45;
    const reasons = [];

    if (entry) {
      reasons.push(entry.summary);
      if (cardTier > 1) {
        const tierAdd = (cardTier - 1) * 14;
        score += tierAdd;
        reasons.push(`Tier ${cardTier} (+${tierAdd})`);
      }
      if (entry.appliesRuin && currentRuin >= 3) {
        const ruinAdd = (currentRuin - 2) * 20;
        score += ruinAdd;
        reasons.push(`High Ruin ${currentRuin}/${MAX_RUIN_STACKS} (+${ruinAdd})`);
      }
      if (entry.id === 'escalating_damage' && round >= 6) {
        score += 12;
        reasons.push(`Late round ${round} (+12)`);
      }
      const penalties = entry.buildPenalties || {};
      const pKeys = Object.keys(penalties);
      for (let k = 0; k < pKeys.length; k++) {
        const pk = pKeys[k];
        if (profile[pk]) {
          const delta = penalties[pk];
          score += delta;
          if (delta > 0) reasons.push(`${pk} (+${delta})`);
          else if (delta < 0) reasons.push(`${pk} (${delta})`);
        }
      }
    } else {
      reasons.push('Unrecognized tribulation (neutral estimate)');
      if (cardTier > 1) score += (cardTier - 1) * 10;
    }

    score = Math.max(0, Math.min(150, Math.round(score)));
    const risk = score >= 85 ? 'fatal' : score >= 65 ? 'high' : score >= 40 ? 'medium' : 'low';
    const verdict = score >= 85 ? 'VETO' : score >= 65 ? 'AVOID' : score >= 40 ? 'CAUTION' : 'PICK';

    ranked.push({
      name: entry ? entry.name : displayName,
      id: entry ? entry.id : displayName.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
      tier: cardTier,
      score,
      risk,
      verdict,
      reason: reasons.join('; '),
      appliesRuin: entry ? entry.appliesRuin : false,
      tags: entry ? entry.tags.slice() : [],
    });
  }

  ranked.sort((a, b) => a.score - b.score || a.name.localeCompare(b.name));
  return ranked;
}

export default {
  MAX_RUIN_STACKS,
  DEFAULT_RUIN_CHICKEN_THRESHOLD,
  CHAOS_BUILD_FLAG_KEYS,
  RUIN_BUFF_RX,
  ULTIMATUM_TRIBULATIONS,
  isInChaosTrial,
  readRuinStacksFromBuffs,
  classifyChaosHazard,
  getSharedRuinThreshold,
  setSharedRuinThreshold,
  evaluateRuinAlert,
  publishChaosTrialState,
  getSharedChaosTrialState,
  resetChaosTrialCache,
  evaluateChaosTrialState,
  normalizeBuildProfile,
  matchTribulationEntry,
  rankUltimatumTribulations,
};
