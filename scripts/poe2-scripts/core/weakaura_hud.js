import { POE2Cache } from '../poe2_cache.js';
import { Settings } from '../Settings.js';
import { isNonMapArea } from '../generated/world_areas_db.js';
import { POE2_STAT_IDS } from '../generated/poe2_stat_ids.js';
import { readCombatStat } from './action_queue_model.js';
import { groupDeployedTotems } from './combat_predictors.js';
import {
  isInGameMemorySafe,
  isUserPtr,
  readActorFreezeBuildup,
  readDeployedEntities,
  readFlaskCharges,
  readLifeExtended,
  readLifeReservations,
} from './offsets.js';
import { PALETTE, colorToU32, withAlphaU32, lerpOklabU32, animFloat, rawDrawText } from './imgui_theme.js';
import { computeEffectiveFlaskPerUse, hasFreezeImmunityBuff, hasFreezeImmunityStat } from './trigger_engine.js';
import { onSessionReset } from './unified_menu_host.js';

const _RX_H0 = /_/g;
const _RX_H1 = /\b\w/g;
const _RX_H2 = /consume_?all|all_?charges|flicker_?strike|falling_?thunder|discharge|snipe/;
const _RX_H3 = /consume_?one|single_?charge|barrage|combat_?frenzy/;
const _RX_H4 = /charge/;
const _RX_H5 = /(?:^|[\s_-])vaal(?:[\s_-]|[A-Z]|$)/;
const _RX_H6 = /charm/i;
const _RX_H7 = /life/i;
const _RX_H8 = /mana/i;
const _RX_H9 = /DarknessDaemon|BitterGuyWifeChasingDaemon|DeliriumSkillDaemonMonster/i;
const _RX_H10 = /\bTotem\b/gi;

export const CUSTOM_RULE_TYPES = Object.freeze([
  'buff_active',
  'buff_missing',
  'buff_stacks_gte',
  'buff_time_left_lt',
  'hp_below_pct',
  'es_below_pct',
  'mana_below_pct',
  'spirit_below_pct',
  'rage_gte',
  'weapon_set_is',
  'crossbow_low_ammo',
  'life_flask_low_uses',
  'mana_flask_low_uses',
  'charm_empty',
  'charm_low_uses',
  'deployed_below',
  'totem_family_below',
  'ailment_or_curse_active',
  'skill_cooldown_ready',
  'boss_nearby',
  'player_freeze_buildup_gte',
  'boss_freeze_buildup_gte',
  'boss_primed_for_stun',
  'player_shapeshift_active',
]);

export const RULE_TYPE_META = Object.freeze({
  buff_active: Object.freeze({
    label: 'Buff Active',
    short: 'Buff On',
    needsTarget: true,
    needsThreshold: false,
    unit: '',
    desc: 'Triggers while the specified buff is active on your character.',
  }),
  buff_missing: Object.freeze({
    label: 'Buff Missing',
    short: 'No Buff',
    needsTarget: true,
    needsThreshold: false,
    unit: '',
    desc: 'Warns whenever the specified buff is not currently active.',
  }),
  buff_stacks_gte: Object.freeze({
    label: 'Buff Stacks >= N',
    short: 'Stacks >=',
    needsTarget: true,
    needsThreshold: true,
    unit: 'stacks',
    desc: 'Triggers when buff stack count reaches or exceeds the threshold.',
  }),
  buff_time_left_lt: Object.freeze({
    label: 'Buff Time Left <= Sec',
    short: 'Time <=',
    needsTarget: true,
    needsThreshold: true,
    unit: 's',
    desc: 'Triggers when a timed buff is missing or has <= threshold seconds remaining.',
  }),
  hp_below_pct: Object.freeze({
    label: 'Unreserved Life <= %',
    short: 'HP <=',
    needsTarget: false,
    needsThreshold: true,
    unit: '%',
    desc: 'Triggers when unreserved Life % drops to or below the threshold.',
  }),
  es_below_pct: Object.freeze({
    label: 'Energy Shield <= %',
    short: 'ES <=',
    needsTarget: false,
    needsThreshold: true,
    unit: '%',
    desc: 'Triggers when Energy Shield % drops to or below the threshold.',
  }),
  mana_below_pct: Object.freeze({
    label: 'Unreserved Mana <= %',
    short: 'Mana <=',
    needsTarget: false,
    needsThreshold: true,
    unit: '%',
    desc: 'Triggers when unreserved Mana % drops to or below the threshold.',
  }),
  spirit_below_pct: Object.freeze({
    label: 'Unreserved Spirit <= %',
    short: 'Spirit <=',
    needsTarget: false,
    needsThreshold: true,
    unit: '%',
    desc: 'Triggers when unreserved Spirit % drops to or below the threshold.',
  }),
  rage_gte: Object.freeze({
    label: 'Rage >= N',
    short: 'Rage >=',
    needsTarget: false,
    needsThreshold: true,
    unit: 'rage',
    desc: 'Triggers when current Rage reaches or exceeds the threshold.',
  }),
  weapon_set_is: Object.freeze({
    label: 'Weapon Set Active',
    short: 'WS ==',
    needsTarget: false,
    needsThreshold: true,
    unit: 'set',
    desc: 'Triggers when Weapon Set I (1) or Weapon Set II (2) is active.',
  }),
  crossbow_low_ammo: Object.freeze({
    label: 'Crossbow Bolts <= N',
    short: 'Bolts <=',
    needsTarget: false,
    needsThreshold: true,
    unit: 'bolts',
    desc: 'Warns when loaded Crossbow bolts drop to or below the threshold.',
  }),
  life_flask_low_uses: Object.freeze({
    label: 'Life Flask Uses <= N',
    short: 'Flask <=',
    needsTarget: false,
    needsThreshold: true,
    unit: 'uses',
    desc: 'Warns when Life Flask remaining uses drop to or below the threshold (e.g. <= 1).',
  }),
  mana_flask_low_uses: Object.freeze({
    label: 'Mana Flask Uses <= N',
    short: 'MFlask <=',
    needsTarget: false,
    needsThreshold: true,
    unit: 'uses',
    desc: 'Warns when Mana Flask remaining uses drop to or below the threshold (e.g. <= 1).',
  }),
  charm_empty: Object.freeze({
    label: 'Belt Charm Empty (0 uses)',
    short: 'Charm 0',
    needsTarget: true,
    needsThreshold: false,
    unit: '',
    desc: 'Warns when an equipped Belt Charm (optional name filter, blank = any) has 0 uses left.',
  }),
  charm_low_uses: Object.freeze({
    label: 'Belt Charm Uses <= N',
    short: 'Charm <=',
    needsTarget: true,
    needsThreshold: true,
    unit: 'uses',
    desc: 'Warns when an equipped Belt Charm (optional name filter, blank = any) drops to <= N uses.',
  }),
  deployed_below: Object.freeze({
    label: 'Totems / Minions < N',
    short: 'Dep <',
    needsTarget: false,
    needsThreshold: true,
    unit: 'units',
    desc: 'Triggers when deployed Totems, Ballistas, or Minions drop below the threshold.',
  }),
  totem_family_below: Object.freeze({
    label: 'Totem Family Count < N',
    short: 'Totem <',
    needsTarget: true,
    needsThreshold: true,
    unit: 'totems',
    desc: 'Triggers when a deployed totem family (e.g. ballista, ancestral, shockwave; blank = all totems) drops below N.',
  }),
  ailment_or_curse_active: Object.freeze({
    label: 'Ailment / Curse Active',
    short: 'Debuff',
    needsTarget: true,
    needsThreshold: false,
    unit: '',
    desc: 'Warns when a dangerous ailment or curse (bleed, corrupted_blood, ignite, poison, shock, chill, freeze, temporal_chains, etc.; blank = any) is active.',
  }),
  skill_cooldown_ready: Object.freeze({
    label: 'Skill Cooldown Ready',
    short: 'CD Ready',
    needsTarget: true,
    needsThreshold: false,
    unit: '',
    desc: 'Lights up when a named skill (e.g. Hammer, Blink, Tempest Bell) is off cooldown and ready to cast.',
  }),
  boss_nearby: Object.freeze({
    label: 'Unique Boss Within N u',
    short: 'Boss <=',
    needsTarget: false,
    needsThreshold: true,
    unit: 'u',
    desc: 'Triggers when a live hostile Unique boss is within the specified grid radius.',
  }),
  player_freeze_buildup_gte: Object.freeze({
    label: 'Player Freeze Buildup >= %',
    short: 'Frz >=',
    needsTarget: false,
    needsThreshold: true,
    unit: '%',
    desc: 'Warns when your live Freeze buildup reaches or exceeds the threshold.',
  }),
  boss_freeze_buildup_gte: Object.freeze({
    label: 'Boss Freeze Buildup >= %',
    short: 'BFrz >=',
    needsTarget: false,
    needsThreshold: true,
    unit: '%',
    desc: 'Lights up when a nearby Unique Boss hits high Freeze buildup (e.g. >= 80% Primed for Freeze).',
  }),
  boss_primed_for_stun: Object.freeze({
    label: 'Boss Primed for Stun',
    short: 'BStun',
    needsTarget: false,
    needsThreshold: false,
    unit: '',
    desc: 'Lights up when a nearby Unique Boss is Primed for Stun (Boneshatter / Heavy Stun payoff window).',
  }),
  player_shapeshift_active: Object.freeze({
    label: 'Shapeshift Form Active',
    short: 'Form',
    needsTarget: true,
    needsThreshold: false,
    unit: '',
    desc: 'Triggers while in Demon/Bear/Wolf/Wyvern form (leave target blank for any shifted form).',
  }),
});

export function getRuleTypeLabel(type) {
  const key = String(type || '');
  const meta = Object.prototype.hasOwnProperty.call(RULE_TYPE_META, key) ? RULE_TYPE_META[key] : null;
  if (meta) return meta.label;
  return String(type || 'Unknown')
    .replace(_RX_H0, ' ')
    .replace(_RX_H1, (m) => m.toUpperCase());
}

export function formatRuleSummary(rule) {
  if (!rule || typeof rule !== 'object') return 'Invalid Rule';
  const type = String(rule.type || 'buff_active');
  const meta = Object.prototype.hasOwnProperty.call(RULE_TYPE_META, type) ? RULE_TYPE_META[type] : null;
  const target = String(rule.target || '').trim();
  const prettyTarget = target ? _formatBuffDisplayLabel(target) : 'Any Buff';
  const thresh = Number.isFinite(Number(rule.threshold)) ? Math.round(Number(rule.threshold)) : 0;

  switch (type) {
    case 'buff_active':
      return `Active: ${prettyTarget}`;
    case 'buff_missing':
      return `Missing: ${prettyTarget}`;
    case 'buff_stacks_gte':
      return `${prettyTarget} >= ${Math.max(1, thresh)} stacks`;
    case 'buff_time_left_lt':
      return `${prettyTarget} <= ${Number(rule.threshold) || 2}s`;
    case 'hp_below_pct':
      return `Life <= ${thresh}%`;
    case 'es_below_pct':
      return `ES <= ${thresh}%`;
    case 'mana_below_pct':
      return `Mana <= ${thresh}%`;
    case 'spirit_below_pct':
      return `Spirit <= ${thresh}%`;
    case 'rage_gte':
      return `Rage >= ${thresh}`;
    case 'weapon_set_is':
      return `Weapon Set ${thresh === 2 ? 'II' : 'I'}`;
    case 'crossbow_low_ammo':
      return `Crossbow Bolts <= ${thresh}`;
    case 'life_flask_low_uses':
      return `Life Flask <= ${Math.max(0, thresh)} use${thresh === 1 ? '' : 's'}`;
    case 'mana_flask_low_uses':
      return `Mana Flask <= ${Math.max(0, thresh)} use${thresh === 1 ? '' : 's'}`;
    case 'charm_empty':
      return target ? `Charm Empty (${prettyTarget})` : 'Any Belt Charm Empty';
    case 'charm_low_uses':
      return `${target ? `Charm (${prettyTarget})` : 'Any Charm'} <= ${Math.max(0, thresh)}u`;
    case 'deployed_below':
      return `Deployed < ${Math.max(1, thresh)}`;
    case 'totem_family_below':
      return `${target ? prettyTarget : 'Totems'} < ${Math.max(1, thresh)}`;
    case 'ailment_or_curse_active':
      return target ? `Debuff: ${prettyTarget}` : 'Any Ailment / Curse Active';
    case 'skill_cooldown_ready':
      return target ? `Ready: ${prettyTarget}` : 'Skill Ready (Set Target)';
    case 'boss_nearby':
      return `Unique Boss <= ${Math.max(10, thresh)}u`;
    case 'player_freeze_buildup_gte':
      return `Player Freeze >= ${Math.round(thresh)}%`;
    case 'boss_freeze_buildup_gte':
      return `Boss Freeze >= ${Math.round(thresh)}%`;
    case 'boss_primed_for_stun':
      return 'Unique Boss Primed for Stun';
    case 'player_shapeshift_active':
      return target ? `Shapeshift: ${prettyTarget}` : 'Any Shapeshift Form';
    default:
      return meta ? meta.label : getRuleTypeLabel(type);
  }
}

export const DEFAULT_CUSTOM_RULES = Object.freeze([
  Object.freeze({
    id: 'rule_low_hp',
    enabled: false,
    label: 'LOW HP',
    type: 'hp_below_pct',
    target: '',
    threshold: 55,
    tone: 'crit',
    warn: true,
    showWhenInactive: false,
  }),
  Object.freeze({
    id: 'rule_missing_surge',
    enabled: false,
    label: 'NO SURGE',
    type: 'buff_missing',
    target: 'arcane_surge',
    threshold: 1,
    tone: 'warn',
    warn: true,
    showWhenInactive: false,
  }),
  Object.freeze({
    id: 'rule_xbow_reload',
    enabled: false,
    label: 'RELOAD',
    type: 'crossbow_low_ammo',
    target: '',
    threshold: 1,
    tone: 'crit',
    warn: true,
    showWhenInactive: false,
  }),
  Object.freeze({
    id: 'rule_low_life_flask',
    enabled: false,
    label: 'LOW FLASK',
    type: 'life_flask_low_uses',
    target: '',
    threshold: 1,
    tone: 'crit',
    warn: true,
    showWhenInactive: false,
  }),
  Object.freeze({
    id: 'rule_low_mana_flask',
    enabled: false,
    label: 'LOW MANA FL',
    type: 'mana_flask_low_uses',
    target: '',
    threshold: 1,
    tone: 'warn',
    warn: true,
    showWhenInactive: false,
  }),
  Object.freeze({
    id: 'rule_ailment_curse',
    enabled: false,
    label: 'DEBUFF',
    type: 'ailment_or_curse_active',
    target: '',
    threshold: 0,
    tone: 'crit',
    warn: true,
    showWhenInactive: false,
  }),
  Object.freeze({
    id: 'rule_cd_ready',
    enabled: false,
    label: 'CD READY',
    type: 'skill_cooldown_ready',
    target: 'Hammer',
    threshold: 0,
    tone: 'emerald',
    warn: false,
    showWhenInactive: true,
  }),
  Object.freeze({
    id: 'rule_totem_upkeep',
    enabled: false,
    label: 'RECAST TOTEM',
    type: 'totem_family_below',
    target: 'ballista',
    threshold: 2,
    tone: 'amber',
    warn: true,
    showWhenInactive: false,
  }),
  Object.freeze({
    id: 'rule_boss_near',
    enabled: false,
    label: 'BOSS',
    type: 'boss_nearby',
    target: '',
    threshold: 65,
    tone: 'gold',
    warn: false,
    showWhenInactive: false,
  }),
  Object.freeze({
    id: 'rule_player_freeze',
    enabled: false,
    label: 'FRZ RISK',
    type: 'player_freeze_buildup_gte',
    target: '',
    threshold: 60,
    tone: 'crit',
    warn: true,
    showWhenInactive: false,
  }),
]);

export const DEFAULT_WEAKAURA_CONFIG = Object.freeze({
  enabled: true,
  showWhenUiHidden: true,
  hideInTownOrHideout: false,
  anchorMode: 'fixed_screen',
  offsetX: 0,
  offsetY: 130,
  hudScale: 1.0,
  showCrossbowPips: true,
  showCharges: true,
  showInactiveCharges: false,
  showWeaponSet: true,
  showFlasks: true,
  showCooldowns: true,
  showDeployed: true,
  showBuffTimers: true,
  showWardRegen: false,
  showXpRate: false,
  showCustomRules: true,
  showExternalCapsules: true,
  inactiveGhostAlpha: 0.28,
  watchedBuffs: ['arcane_surge', 'onslaught', 'tailwind', 'unholy_might', 'infused_channeling'],
  customRules: [],
});

const CHARGE_DEFS = Object.freeze([
  {
    id: 'power_charge',
    short: 'PWR',
    tone: 'info',
    curStat: 7,
    maxStat: POE2_STAT_IDS.MAX_POWER_CHARGES,
    durStat: POE2_STAT_IDS.POWER_CHARGE_DURATION_PCT,
  },
  {
    id: 'frenzy_charge',
    short: 'FRZ',
    tone: 'ok',
    curStat: 6,
    maxStat: POE2_STAT_IDS.MAX_FRENZY_CHARGES,
    durStat: POE2_STAT_IDS.FRENZY_CHARGE_DURATION_PCT,
  },
  {
    id: 'endurance_charge',
    short: 'END',
    tone: 'err',
    curStat: 5,
    maxStat: POE2_STAT_IDS.MAX_ENDURANCE_CHARGES,
    durStat: POE2_STAT_IDS.ENDURANCE_CHARGE_DURATION_PCT,
  },
]);

export const POE2_CHARGE_BASE_DURATION_SEC = 15;

export function computeCooldownWallClock(cdGroup, recoveryPct = 0, maxUsesOverride = 0) {
  const timers = Array.isArray(cdGroup?.timers) ? cdGroup.timers : [];
  let headRem = 0;
  let headMax = 0;
  let headSpeed = NaN;
  let totalRem = 0;
  let activeCount = 0;
  for (let j = 0; j < timers.length; j++) {
    const tm = timers[j];
    const rem = Number(tm?.remaining) || 0;
    if (rem <= 0) continue;
    if (activeCount === 0) {
      headRem = rem;
      headMax = Math.max(0.1, Number(tm?.max) || rem);
      if (tm && typeof tm.speed === 'number' && Number.isFinite(tm.speed) && tm.speed > 0) {
        headSpeed = tm.speed;
      }
    }
    totalRem += rem;
    activeCount++;
  }
  const rawRec = Number(recoveryPct);
  const recProvided = Number.isFinite(rawRec) && rawRec !== 0;
  const rate = recProvided ? Math.max(0, (100 + rawRec) / 100) : Number.isFinite(headSpeed) ? headSpeed : 1;
  const rawMaxUses =
    Number(maxUsesOverride) ||
    Number(cdGroup?.maxUses ?? cdGroup?.totalUses ?? cdGroup?.maxCharges ?? cdGroup?.uses) ||
    1;
  const maxUses = Math.max(1, Math.trunc(rawMaxUses));
  const availableUses = Math.max(0, maxUses - activeCount);
  if (activeCount === 0) {
    return {
      onCooldown: false,
      nextReadySec: 0,
      fullReadySec: 0,
      headMaxSec: 0,
      activeCount: 0,
      maxUses,
      availableUses: maxUses,
      stalled: false,
      rate,
    };
  }
  const stalled = rate <= 0;
  const nextReadySec = stalled ? Infinity : headRem / rate;
  const fullReadySec = stalled ? Infinity : totalRem / rate;
  const headMaxSec = stalled ? headMax : headMax / Math.max(0.01, rate);
  return {
    onCooldown: availableUses <= 0 && (stalled || nextReadySec > 0.05),
    nextReadySec,
    fullReadySec,
    headMaxSec,
    activeCount,
    maxUses,
    availableUses,
    stalled,
    rate,
  };
}

export function computeLiveChargeLimits(player, statSource = null) {
  const maxAll = readCombatStat(player, POE2_STAT_IDS.MAX_ALL_CHARGES, statSource);
  const durAll = readCombatStat(player, POE2_STAT_IDS.CHARGE_DURATION_PCT, statSource);
  const out = {};
  for (let i = 0; i < CHARGE_DEFS.length; i++) {
    const def = CHARGE_DEFS[i];
    const maxType = readCombatStat(player, def.maxStat, statSource);
    const durType = readCombatStat(player, def.durStat, statSource);
    out[def.id] = {
      maxCount: Math.max(0, 3 + maxType + maxAll),
      durationSec: POE2_CHARGE_BASE_DURATION_SEC * Math.max(0.1, (100 + durAll + durType) / 100),
    };
  }
  return out;
}

export function classifyChargeConsumption(skillMeta) {
  if (!skillMeta || typeof skillMeta !== 'object') return 'none';
  const raw = String(
    skillMeta.chargeMode || skillMeta.consumeCharges || skillMeta.name || skillMeta.id || ''
  ).toLowerCase();
  if (skillMeta.consumesAllCharges || _RX_H2.test(raw)) {
    return 'all';
  }
  if (skillMeta.consumesSingleCharge || _RX_H3.test(raw)) {
    return 'single';
  }
  if (skillMeta.chargeCost > 0 || _RX_H4.test(String(skillMeta.chargeMode || ''))) {
    return 'per_skill';
  }
  return 'none';
}

export function evaluateVaalSoulBudget(skillMeta, currentSouls = 0, opts = null) {
  if (!skillMeta || typeof skillMeta !== 'object') {
    return { isVaal: false, soulCost: 0, currentSouls: 0, ready: false, missingSouls: 0 };
  }
  const isVaal =
    Boolean(skillMeta.isVaal) ||
    readCombatStat(skillMeta, POE2_STAT_IDS.SKILL_IS_VAAL_SKILL, opts?.statSource) > 0 ||
    _RX_H5.test(String(skillMeta.name || skillMeta.id || ''));
  if (!isVaal) {
    return { isVaal: false, soulCost: 0, currentSouls: Number(currentSouls) || 0, ready: false, missingSouls: 0 };
  }
  const baseCost = Math.max(1, Number(skillMeta.baseSoulCost ?? skillMeta.soulCost ?? opts?.baseSoulCost) || 30);
  const costPct = readCombatStat(skillMeta, POE2_STAT_IDS.VAAL_SKILL_SOUL_COST_PCT, opts?.statSource);
  const soulCost = Math.max(1, Math.round(baseCost * Math.max(0.1, (100 + costPct) / 100)));
  const cur = Math.max(0, Number(currentSouls) || 0);
  return {
    isVaal: true,
    soulCost,
    currentSouls: cur,
    ready: cur >= soulCost,
    missingSouls: Math.max(0, soulCost - cur),
  };
}

const TONE_PALETTE_MAP = {
  ok: () => PALETTE.emerald,
  good: () => PALETTE.emerald,
  emerald: () => PALETTE.emerald,
  warn: () => PALETTE.amber,
  amber: () => PALETTE.amber,
  err: () => PALETTE.crimson,
  crit: () => PALETTE.crimson,
  danger: () => PALETTE.crimson,
  crimson: () => PALETTE.crimson,
  info: () => PALETTE.cyan,
  cyan: () => PALETTE.cyan,
  teal: () => PALETTE.teal,
  violet: () => PALETTE.violet,
  chaos: () => PALETTE.violet,
  gold: () => PALETTE.gold,
  goldBright: () => PALETTE.goldBright,
  muted: () => PALETTE.textMuted,
};

function _toneU32(tone, fallback = PALETTE.gold) {
  if (typeof tone === 'number' && Number.isFinite(tone)) return tone >>> 0;
  if (Array.isArray(tone)) return colorToU32(tone);
  const getter =
    typeof tone === 'string' && Object.prototype.hasOwnProperty.call(TONE_PALETTE_MAP, tone)
      ? TONE_PALETTE_MAP[tone]
      : null;
  return colorToU32(getter ? getter() : fallback);
}

const _measureScratch = { x: 0, y: 14 };
const _EMPTY_OBJ = Object.freeze({});
const _EMPTY_ARR = Object.freeze([]);
const _HUD_SNAP_OPTS = Object.freeze({ useCache: true, _reuseScratch: true });
const _FALLBACK_WORK_POS = Object.freeze({ x: 0, y: 0 });
const _FALLBACK_WORK_SIZE = Object.freeze({ x: 1280, y: 720 });
const _cdNameByWsSlot = new Map();
const _cdNameBySlot = new Map();
const _cdNameByType = new Map();
const _extCapsulesScratch = [];
const _indexBuffsOut = { buffMap: null, buffMapLow: null, flaskBuffBySlot: null };
const _chargesScratch = [];
const _flasksSnapScratch = [];
const _flasksSnapPool = [];
const _watchedSnapScratch = [];
const _watchedSnapPool = [];
const _customRuleResScratch = [];
const _snapScratch = {};
const _corePillsBuf = [];
const _corePillPool = [];
const _buffCdPillsBuf = [];
const _buffCdPillPool = [];
const _dynPillsBuf = [];
const _dynPillPool = [];
const _pillWidthsScratch = [];
const _rowStartScratch = [];
const _rowEndScratch = [];
const _rowTotalWScratch = [];

function _pushPooledPill(buf, pool, key, text, active, frac, warn, col, hasArc = false) {
  const idx = buf.length;
  let obj = pool[idx];
  if (!obj) {
    obj = { key, text, active, frac, warn, col, hasArc };
    pool[idx] = obj;
  } else {
    if (obj.key !== key) obj.key = key;
    if (obj.text !== text) obj.text = text;
    obj.active = active;
    obj.frac = frac;
    obj.warn = warn;
    obj.col = col;
    obj.hasArc = hasArc;
  }
  buf.push(obj);
}

function _measureRaw(ImGuiObj, text) {
  const s = rawDrawText(text);
  if (ImGuiObj && typeof ImGuiObj.calcTextSize === 'function') {
    const sz = ImGuiObj.calcTextSize(s);
    if (sz && Number.isFinite(sz.x)) return sz;
  }
  _measureScratch.x = s.length * 7.0;
  _measureScratch.y = 14;
  return _measureScratch;
}

function _clampHudScale(val, minScale = 0.75) {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return 1.0;
  return Math.max(minScale, Math.min(1.5, n));
}

const _watchedLabelCache = new Map();
const MAX_WATCHED_LABEL_CACHE = 512;

function _formatBuffDisplayLabel(rawName) {
  const key = String(rawName || '').trim();
  if (!key) return '';
  let cached = _watchedLabelCache.get(key);
  if (cached !== undefined) return cached;
  cached = key
    .replace(_RX_H0, ' ')
    .replace(_RX_H1, (m) => m.toUpperCase())
    .slice(0, 14);
  if (_watchedLabelCache.size >= MAX_WATCHED_LABEL_CACHE) {
    const oldest = _watchedLabelCache.keys().next().value;
    if (oldest !== undefined) _watchedLabelCache.delete(oldest);
  }
  _watchedLabelCache.set(key, cached);
  return cached;
}

const MAX_EXTERNAL_CAPSULES = 64;
const _externalCapsules = new Map();

export function setExternalCapsule(id, data) {
  const key = String(id || '').trim();
  if (!key) return;
  if (!data || typeof data !== 'object') {
    _externalCapsules.delete(key);
    return;
  }
  const now = Date.now();
  const ttlMs = Number(data.ttlMs) > 0 ? Number(data.ttlMs) : 5000;
  if (!_externalCapsules.has(key) && _externalCapsules.size >= MAX_EXTERNAL_CAPSULES) {
    let evicted = false;
    for (const [k, cap] of _externalCapsules.entries()) {
      if (now > cap.expiresAt) {
        _externalCapsules.delete(k);
        evicted = true;
        break;
      }
    }
    if (!evicted) {
      const oldest = _externalCapsules.keys().next().value;
      if (oldest !== undefined) _externalCapsules.delete(oldest);
    }
  }
  const valRaw = data.value !== undefined && data.value !== null ? data.value : data.valueText;
  const fracRaw = data.frac !== undefined ? data.frac : data.pct;
  _externalCapsules.set(key, {
    id: key,
    label: String(data.label ?? key),
    value: valRaw !== undefined && valRaw !== null ? String(valRaw) : '',
    frac: Number.isFinite(Number(fracRaw)) ? Math.max(0, Math.min(1, Number(fracRaw))) : 1,
    tone: data.tone || 'gold',
    warn: !!data.warn,
    priority: Number.isFinite(Number(data.priority)) ? Number(data.priority) : 50,
    expiresAt: now + ttlMs,
    updatedAt: now,
  });
}

export function clearExternalCapsule(id) {
  if (!id) {
    _externalCapsules.clear();
    return;
  }
  _externalCapsules.delete(String(id));
}

export function clearExternalCapsules() {
  _externalCapsules.clear();
}

export function getExternalCapsules(nowMs = Date.now(), outBuf = null) {
  const out = Array.isArray(outBuf) ? outBuf : [];
  out.length = 0;
  for (const [k, cap] of _externalCapsules.entries()) {
    if (nowMs > cap.expiresAt) {
      _externalCapsules.delete(k);
    } else {
      out.push(cap);
    }
  }
  if (out.length > 1) {
    out.sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));
  }
  return out;
}

let _customRuleSeq = 1;

export function createCustomRule(partial = {}) {
  const p = partial && typeof partial === 'object' ? partial : {};
  const type = CUSTOM_RULE_TYPES.includes(p.type) ? p.type : 'buff_active';
  return {
    id: String(p.id || `rule_${Date.now()}_${_customRuleSeq++}`),
    enabled: p.enabled !== false,
    label: String(p.label || 'Custom Aura').slice(0, 22),
    type,
    target: String(p.target || '').trim(),
    threshold: Number.isFinite(Number(p.threshold)) ? Number(p.threshold) : 1,
    tone: String(p.tone || 'gold'),
    warn: !!p.warn,
    showWhenInactive: !!p.showWhenInactive,
  };
}

const _buffNeedleCache = new Map();
function _buffNeedles(target) {
  let n = _buffNeedleCache.get(target);
  if (n === undefined) {
    const low = String(target).toLowerCase();
    n = { low, pre: `${low}_`, suf: `_${low}`, mid: `_${low}_`, wantsCooldown: low.includes('cooldown') };
    if (_buffNeedleCache.size >= 1024) _buffNeedleCache.clear();
    _buffNeedleCache.set(target, n);
  }
  return n;
}

function _findBuffInMap(buffMap, target, buffMapLow = null) {
  if (!buffMap || !target) return null;
  if (buffMap.has(target)) return buffMap.get(target);
  const nd = _buffNeedles(target);
  const low = nd.low;
  const wantsCooldown = nd.wantsCooldown;

  if (buffMapLow) {
    if (buffMapLow.has(low)) return buffMapLow.get(low);
    for (const kl of buffMapLow.keys()) {
      if (!wantsCooldown && kl.includes('cooldown')) continue;
      if (kl.startsWith(nd.pre) || kl.endsWith(nd.suf) || kl.includes(nd.mid)) return buffMapLow.get(kl);
    }
    for (const kl of buffMapLow.keys()) {
      if (!wantsCooldown && kl.includes('cooldown')) continue;
      if (kl.includes(low)) return buffMapLow.get(kl);
    }
    return null;
  }

  for (const [k, b] of buffMap.entries()) {
    if (k.toLowerCase() === low) return b;
  }
  for (const [k, b] of buffMap.entries()) {
    const kl = k.toLowerCase();
    if (!wantsCooldown && kl.includes('cooldown')) continue;
    if (kl.startsWith(`${low}_`) || kl.endsWith(`_${low}`) || kl.includes(`_${low}_`)) return b;
  }
  for (const [k, b] of buffMap.entries()) {
    const kl = k.toLowerCase();
    if (!wantsCooldown && kl.includes('cooldown')) continue;
    if (kl.includes(low)) return b;
  }
  return null;
}

function _isBetterBuffInstance(next, prev) {
  if (!prev) return true;
  const nCharges = Number(next?.charges) || 0;
  const pCharges = Number(prev?.charges) || 0;
  if (nCharges !== pCharges) return nCharges > pCharges;
  if (Boolean(next?.isInfinite) !== Boolean(prev?.isInfinite)) return Boolean(next?.isInfinite);
  return (Number(next?.timeLeft) || 0) > (Number(prev?.timeLeft) || 0);
}

function _computeSnapVitalsPcts(player, lifeRes) {
  const hasPlayerHpResPct = player.healthReservedPct !== undefined && player.healthReservedPct !== null;
  const hasPlayerManaResPct = player.manaReservedPct !== undefined && player.manaReservedPct !== null;
  const spMax = Number(player.spiritMax ?? lifeRes?.spiritMax ?? 0);
  const spCur = Number(player.spiritCurrent ?? lifeRes?.spiritCur ?? 0);
  return {
    hpPct: _computeEffectivePoolPct(
      player.healthCurrent,
      player.healthMax,
      player.healthReservedFlat ?? lifeRes?.healthReservedFlat,
      hasPlayerHpResPct ? player.healthReservedPct : lifeRes?.healthReservedPct,
      !hasPlayerHpResPct
    ),
    esPct:
      Number(player.esMax) > 0
        ? Math.max(0, Math.min(100, ((Number(player.esCurrent) || 0) / Number(player.esMax)) * 100))
        : 0,
    manaPct: _computeEffectivePoolPct(
      player.manaCurrent,
      player.manaMax,
      player.manaReservedFlat ?? lifeRes?.manaReservedFlat,
      hasPlayerManaResPct ? player.manaReservedPct : lifeRes?.manaReservedPct,
      !hasPlayerManaResPct
    ),
    spiritMax: spMax,
    spiritCurrent: spCur,
    spiritPct: spMax > 0 ? _computeEffectivePoolPct(spCur, spMax, player.spiritReservedFlat, 0) : 100,
  };
}

function _buildPlayerXpSnapshot(c, player, nowMs) {
  if (!c.showXpRate) return { xpPerHour: 0, xpProgress: null };
  const xpPerHour = _updateXpRate(player, nowMs);
  const rawXp = Number(player?.xp ?? player?.experience);
  const xpProgress =
    Number(player?.level) >= 1 && Number.isFinite(rawXp) && rawXp > 0
      ? computeXpLevelProgress(player.level, rawXp, xpPerHour)
      : null;
  return { xpPerHour, xpProgress };
}

function _computeEffectivePoolPct(current, maxVal, reservedFlat, reservedPct, isBps = false) {
  const maxN = Number(maxVal) || 0;
  if (maxN <= 0) return 100;
  const curN = Math.max(0, Number(current) || 0);
  const resF = Math.max(0, Number(reservedFlat) || 0);
  const rawPct = Number(reservedPct) || 0;
  const resP =
    rawPct < 0 || rawPct >= 10000 ? 0 : isBps || rawPct > 100 ? Math.min(99, rawPct / 100) : Math.min(99, rawPct);
  const unreserved = maxN - resF - maxN * (resP / 100);
  const denom = unreserved >= 1 ? unreserved : maxN;
  return Math.max(0, Math.min(100, (curN / denom) * 100));
}

function _evalBuffRule(type, rule, snap, thresh) {
  const targetClean = String(rule.target || '').trim();
  if ((type === 'buff_missing' || type === 'buff_time_left_lt') && !targetClean) {
    return { triggered: false, valueText: 'NO TARGET', frac: 0, warn: false };
  }
  const b = _findBuffInMap(snap.buffMap, targetClean, snap.buffMapLow || null);
  if (type === 'buff_active') {
    if (!b) return { triggered: false, valueText: 'OFF', frac: 0, warn: !!rule.warn };
    const rawTl = Number(b.timeLeft) || 0;
    const rate = Number(b.rate);
    const tl = rawTl > 0 && Number.isFinite(rate) && rate > 0.05 && rate !== 1 ? rawTl / rate : rawTl;
    const tt = Math.max(0.1, Number(b.totalTime) || 8);
    return {
      triggered: true,
      valueText: tl > 0 ? `${tl.toFixed(1)}s` : Number(b.charges) > 0 ? `x${b.charges}` : 'ON',
      frac: rawTl > 0 ? Math.max(0, Math.min(1, rawTl / tt)) : 1,
      warn: !!rule.warn || (tl > 0 && tl < 2.0),
    };
  }
  if (type === 'buff_missing') {
    const triggered = !b;
    return { triggered, valueText: triggered ? 'MISSING' : 'OK', frac: triggered ? 1 : 0, warn: !!rule.warn };
  }
  if (type === 'buff_time_left_lt') {
    const limitSec = Math.max(0.1, Number(thresh) || 2);
    if (!b) {
      return { triggered: true, valueText: 'MISSING', frac: 1, warn: true };
    }
    const rawTl = Number(b.timeLeft) || 0;
    const rate = Number(b.rate);
    const tl = rawTl > 0 && Number.isFinite(rate) && rate > 0.05 && rate !== 1 ? rawTl / rate : rawTl;
    if (!(tl > 0)) {
      return { triggered: false, valueText: 'ON', frac: 0, warn: false };
    }
    return {
      triggered: tl <= limitSec,
      valueText: `${tl.toFixed(1)}s`,
      frac: Math.max(0, Math.min(1, tl / Math.max(limitSec, Number(b.totalTime) || limitSec))),
      warn: !!rule.warn || tl <= limitSec,
    };
  }
  const stacks = Number(b?.charges) || 0;
  const need = Math.max(1, thresh);
  return {
    triggered: stacks >= need,
    valueText: `${stacks}/${Math.round(need)}`,
    frac: Math.max(0, Math.min(1, stacks / need)),
    warn: !!rule.warn,
  };
}

function _evalCharmResourceRule(type, rule, snap, thresh, warn) {
  const flasks = Array.isArray(snap.flasks) ? snap.flasks : [];
  const filterLow = String(rule.target || '')
    .trim()
    .toLowerCase();
  const limit = type === 'charm_empty' ? 0 : Math.max(0, Math.round(thresh));
  let matchedAny = false;
  let worstUses = Number.POSITIVE_INFINITY;
  let worstLabel = '';
  for (let i = 0; i < flasks.length; i++) {
    const fl = flasks[i];
    if (!fl || fl.chargesKnown === false) continue;
    const isCharm = fl.isCharm === true || fl.slot >= 2 || _RX_H6.test(String(fl.name || ''));
    if (!isCharm) continue;
    const nm = String(fl.name || `Charm ${fl.slot}`);
    if (filterLow && !nm.toLowerCase().includes(filterLow)) continue;
    matchedAny = true;
    const perUse = Number(fl.perUse);
    const uses = perUse === 0 ? 99 : Math.max(0, Math.floor((Number(fl.charges) || 0) / Math.max(1, perUse || 10)));
    if (uses < worstUses) {
      worstUses = uses;
      worstLabel = nm;
    }
  }
  if (!matchedAny) return { triggered: false, valueText: 'NO CHARM', frac: 1, warn: false };
  const triggered = worstUses <= limit;
  return {
    triggered,
    valueText: worstUses === 0 ? `0u ${worstLabel.slice(0, 12)}` : `${worstUses}u`,
    frac: Math.max(0, Math.min(1, worstUses / Math.max(1, limit + 2))),
    warn: warn || worstUses === 0,
  };
}

function _evalCombatResourceRule(type, rule, snap, thresh) {
  const warn = !!rule.warn;
  if (type === 'life_flask_low_uses') {
    const flasks = Array.isArray(snap.flasks) ? snap.flasks : [];
    const lifeFl =
      flasks.find((fl) => fl && _RX_H7.test(String(fl.name || ''))) || flasks.find((fl) => fl && fl.slot === 0);
    if (!lifeFl || lifeFl.chargesKnown === false) return { triggered: false, valueText: '', frac: 1, warn };
    const perUse = Math.max(1, Number(lifeFl.perUse) || 10);
    const uses = Math.max(0, Math.floor((Number(lifeFl.charges) || 0) / perUse));
    const limit = Math.max(0, Math.round(thresh));
    return {
      triggered: uses <= limit,
      valueText: `${uses}u`,
      frac: Math.max(0, Math.min(1, uses / Math.max(1, limit + 2))),
      warn: warn || uses === 0,
    };
  }
  if (type === 'charm_empty' || type === 'charm_low_uses') {
    return _evalCharmResourceRule(type, rule, snap, thresh, warn);
  }
  if (type === 'deployed_below') {
    const cur = Math.max(0, Number(snap.deployedCount) || 0);
    const minNeed = Math.max(1, Math.round(thresh));
    return { triggered: cur < minNeed, valueText: `${cur}/${minNeed}`, frac: Math.min(1, cur / minNeed), warn };
  }
  if (type === 'boss_nearby') {
    const boss = snap.nearestBoss;
    const maxD = Math.max(10, Number(thresh) || 65);
    if (!boss || !Number.isFinite(Number(boss.dist))) {
      return { triggered: false, valueText: 'NONE', frac: 0, warn };
    }
    const d = Math.max(0, Number(boss.dist));
    return { triggered: d <= maxD, valueText: `${Math.round(d)}u`, frac: Math.max(0, Math.min(1, 1 - d / maxD)), warn };
  }
  if (type === 'player_freeze_buildup_gte') {
    const pct = Math.max(0, Math.min(100, Number(snap.playerFreezePct) || 0));
    const need = Math.max(1, Math.min(100, Number(thresh) || 60));
    return {
      triggered: pct >= need,
      valueText: pct >= 100 ? 'FROZEN' : `${Math.round(pct)}%`,
      frac: pct / 100,
      warn: warn || pct >= 80,
    };
  }
  if (type === 'boss_freeze_buildup_gte') {
    const boss = snap.nearestBoss;
    const need = Math.max(1, Math.min(100, Number(thresh) || 80));
    if (!boss) return { triggered: false, valueText: 'NONE', frac: 0, warn };
    const pct = Math.max(0, Math.min(100, Number(boss.freezePct) || 0));
    return {
      triggered: pct >= need,
      valueText: pct >= 100 ? 'FROZEN' : `${Math.round(pct)}%`,
      frac: pct / 100,
      warn,
    };
  }
  if (type === 'boss_primed_for_stun') {
    const boss = snap.nearestBoss;
    if (!boss) return { triggered: false, valueText: 'NONE', frac: 0, warn };
    const primed = Boolean(boss.primedForStun);
    const stagPct = Math.max(0, Math.min(100, Math.round(Number(boss.staggerPct) || 0)));
    return {
      triggered: primed,
      valueText: primed ? 'PRIMED' : `${stagPct}%`,
      frac: primed ? 1 : stagPct / 100,
      warn: warn && primed,
    };
  }
  if (type === 'player_shapeshift_active') {
    const form = _detectPlayerShapeshiftForm(snap.buffMapLow || snap.buffMap, Boolean(snap.buffMapLow));
    const rawWant = String(rule.target || '')
      .trim()
      .toLowerCase();
    const want = _normalizeShapeshiftTarget(rawWant);
    const matched = !want || want === 'any' || want === 'shifted' ? form !== 'human' : form === want;
    return {
      triggered: matched,
      valueText: form === 'human' ? 'HUMAN' : form.toUpperCase(),
      frac: matched ? 1 : 0,
      warn: warn && matched,
    };
  }
  const loaded = snap.crossbow?.loaded;
  if (!loaded) return { triggered: false, valueText: '', frac: 1, warn };
  const bolts = Number(loaded.bolts) || 0;
  const maxB = Math.max(1, Number(loaded.maxBolts) || 1);
  return {
    triggered: bolts <= thresh,
    valueText: `${bolts}/${maxB}`,
    frac: Math.max(0, Math.min(1, bolts / maxB)),
    warn,
  };
}

const AILMENT_OR_CURSE_RX =
  /(?:bleed|corrupted_blood|poison|ignite|burning|shock(?:ed)?|chill(?:ed)?|frozen|freeze|electrocute|pinned|hinder|maim|malediction|curse_|temporal_chains|elemental_weakness|vulnerability|enfeeble|despair|flammability|frostbite|conductivity|hypothermia)/i;

function _evalCombatReadinessRule(type, rule, snap, thresh) {
  const warn = !!rule.warn;
  if (type === 'mana_flask_low_uses') {
    const flasks = Array.isArray(snap.flasks) ? snap.flasks : [];
    const manaFl =
      flasks.find((fl) => fl && _RX_H8.test(String(fl.name || ''))) || flasks.find((fl) => fl && fl.slot === 1);
    if (!manaFl || manaFl.chargesKnown === false) return { triggered: false, valueText: '', frac: 1, warn };
    const perUse = Math.max(1, Number(manaFl.perUse) || 10);
    const uses = Math.max(0, Math.floor((Number(manaFl.charges) || 0) / perUse));
    const limit = Math.max(0, Math.round(thresh));
    return {
      triggered: uses <= limit,
      valueText: `${uses}u`,
      frac: Math.max(0, Math.min(1, uses / Math.max(1, limit + 2))),
      warn: warn || uses === 0,
    };
  }
  if (type === 'ailment_or_curse_active') {
    const filterLow = String(rule.target || '')
      .trim()
      .toLowerCase();
    const map = snap.buffMapLow || snap.buffMap;
    let hitName = '';
    let hitBuff = null;
    if (map && typeof map.entries === 'function') {
      for (const [k, b] of map.entries()) {
        const keyLow = String(k || '').toLowerCase();
        if (!keyLow) continue;
        if (filterLow) {
          if (!keyLow.includes(filterLow)) continue;
        } else if (!AILMENT_OR_CURSE_RX.test(keyLow)) {
          continue;
        }
        hitName = keyLow;
        hitBuff = b;
        break;
      }
    }
    if (!hitBuff) return { triggered: false, valueText: 'CLEAR', frac: 0, warn: false };
    const tl = Number(hitBuff.timeLeft) || 0;
    const stacks = Number(hitBuff.charges) || 0;
    const shortLbl = _formatBuffDisplayLabel(hitName).slice(0, 10).toUpperCase();
    const detail = stacks > 1 ? ` x${stacks}` : tl > 0 ? ` ${tl.toFixed(1)}s` : '';
    return {
      triggered: true,
      valueText: `${shortLbl}${detail}`,
      frac: 1,
      warn: true,
    };
  }
  if (type === 'skill_cooldown_ready') {
    const targetLow = String(rule.target || '')
      .trim()
      .toLowerCase();
    if (!targetLow) return { triggered: false, valueText: 'NO TARGET', frac: 0, warn: false };
    const cds = Array.isArray(snap.cooldowns) ? snap.cooldowns : [];
    let activeCd = null;
    for (let i = 0; i < cds.length; i++) {
      const cd = cds[i];
      if (!cd) continue;
      const hay = `${cd.fullName || ''} ${cd.label || ''} ${cd.name || ''} ${cd.id || ''}`.toLowerCase();
      if (!hay.includes(targetLow)) continue;
      if (Number(cd.availableUses) > 0) continue;
      if ((Number(cd.remaining) || 0) > 0.05 || cd.stalled) {
        activeCd = cd;
        break;
      }
    }
    if (!activeCd) {
      return { triggered: true, valueText: 'READY', frac: 1, warn };
    }
    const rem = Math.max(0, Number(activeCd.remaining) || 0);
    const maxDur = Math.max(0.1, Number(activeCd.max) || rem || 1);
    return {
      triggered: false,
      valueText: activeCd.stalled ? 'HOLD' : `${rem.toFixed(1)}s`,
      frac: Math.max(0, Math.min(1, 1 - rem / maxDur)),
      warn: false,
    };
  }
  const filterLow = String(rule.target || '')
    .trim()
    .toLowerCase();
  const groups = Array.isArray(snap.totemGroups) ? snap.totemGroups : [];
  let count = 0;
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    if (!g) continue;
    if (!filterLow) {
      count += Number(g.count) || 0;
    } else {
      const hay = `${g.id || ''} ${g.displayName || ''}`.toLowerCase();
      if (hay.includes(filterLow)) count += Number(g.count) || 0;
    }
  }
  const minNeed = Math.max(1, Math.round(thresh));
  return {
    triggered: count < minNeed,
    valueText: `${count}/${minNeed}`,
    frac: Math.max(0, Math.min(1, count / minNeed)),
    warn: warn || count === 0,
  };
}

export function evaluateCustomRule(rule, snap) {
  if (!rule || rule.enabled === false || !snap) return null;
  const thresh = Number(rule.threshold) || 0;
  let evalRes = null;

  if (
    rule.type === 'buff_active' ||
    rule.type === 'buff_missing' ||
    rule.type === 'buff_stacks_gte' ||
    rule.type === 'buff_time_left_lt'
  ) {
    evalRes = _evalBuffRule(rule.type, rule, snap, thresh);
  } else if (
    rule.type === 'mana_flask_low_uses' ||
    rule.type === 'ailment_or_curse_active' ||
    rule.type === 'skill_cooldown_ready' ||
    rule.type === 'totem_family_below'
  ) {
    evalRes = _evalCombatReadinessRule(rule.type, rule, snap, thresh);
  } else if (
    rule.type === 'crossbow_low_ammo' ||
    rule.type === 'life_flask_low_uses' ||
    rule.type === 'charm_empty' ||
    rule.type === 'charm_low_uses' ||
    rule.type === 'deployed_below' ||
    rule.type === 'boss_nearby' ||
    rule.type === 'player_freeze_buildup_gte' ||
    rule.type === 'boss_freeze_buildup_gte' ||
    rule.type === 'boss_primed_for_stun' ||
    rule.type === 'player_shapeshift_active'
  ) {
    evalRes = _evalCombatResourceRule(rule.type, rule, snap, thresh);
  } else if (rule.type === 'hp_below_pct') {
    const pct = Number(snap.hpPct) || 0;
    evalRes = {
      triggered: snap.player?.healthMax > 0 && pct <= thresh,
      valueText: `${Math.round(pct)}%`,
      frac: Math.max(0, Math.min(1, pct / 100)),
      warn: !!rule.warn,
    };
  } else if (rule.type === 'es_below_pct') {
    const pct = Number(snap.esPct) || 0;
    evalRes = {
      triggered: snap.player?.esMax > 0 && pct <= thresh,
      valueText: `${Math.round(pct)}%`,
      frac: Math.max(0, Math.min(1, pct / 100)),
      warn: !!rule.warn,
    };
  } else if (rule.type === 'mana_below_pct') {
    const pct = Number(snap.manaPct) || 0;
    evalRes = {
      triggered: snap.player?.manaMax > 0 && pct <= thresh,
      valueText: `${Math.round(pct)}%`,
      frac: Math.max(0, Math.min(1, pct / 100)),
      warn: !!rule.warn,
    };
  } else if (rule.type === 'spirit_below_pct') {
    const spMax = Number(snap.spiritMax ?? snap.player?.spiritMax) || 0;
    const spCur = Number(snap.spiritCurrent ?? snap.player?.spiritCurrent) || 0;
    const pct = Number.isFinite(Number(snap.spiritPct))
      ? Number(snap.spiritPct)
      : spMax > 0
        ? _computeEffectivePoolPct(spCur, spMax, snap.player?.spiritReservedFlat, 0)
        : 100;
    evalRes = {
      triggered: spMax > 0 && pct <= thresh,
      valueText: `${Math.round(pct)}%`,
      frac: Math.max(0, Math.min(1, pct / 100)),
      warn: !!rule.warn,
    };
  } else if (rule.type === 'rage_gte') {
    const r = Number(snap.rageCur) || 0;
    evalRes = {
      triggered: r >= thresh,
      valueText: `${Math.round(r)}`,
      frac: Math.max(0, Math.min(1, r / Math.max(1, Number(snap.rageMax) || 30))),
      warn: !!rule.warn,
    };
  } else if (rule.type === 'weapon_set_is') {
    const ws = Number(snap.weaponSet) || 1;
    const triggered = ws === (Math.round(thresh) === 2 ? 2 : 1);
    evalRes = { triggered, valueText: ws === 2 ? 'II' : 'I', frac: triggered ? 1 : 0, warn: !!rule.warn };
  }

  if (!evalRes) return null;
  return {
    id: rule.id,
    label: rule.label,
    value: evalRes.valueText,
    text: evalRes.valueText ? `${rule.label} ${evalRes.valueText}` : rule.label,
    triggered: evalRes.triggered,
    active: evalRes.triggered,
    frac: evalRes.frac,
    tone: rule.tone || 'gold',
    warn: evalRes.triggered && evalRes.warn,
    showWhenInactive: !!rule.showWhenInactive,
  };
}

const HEAVY_CACHE_TTL_MS = 150;
const _seenChargeIds = new Set();
let _lastPlayerIdentity = '';

const _heavyCache = {
  at: 0,
  playerAddr: 0,
  rawPoe: null,
  areaChangeCount: -1,
  deployedCount: 0,
  totemGroups: _EMPTY_ARR,
  flasksRaw: [],
  cooldownsRaw: [],
  lifeExt: null,
  lifeRes: null,
  nearestBoss: null,
  playerFreezePct: 0,
};
const _scratchFlaskBuffBySlot = new Map();
const _scratchBuffMap = new Map();
const _scratchBuffMapLow = new Map();
const _waProjScratch = { x: 0, y: 0, visible: false };
const _waP0 = { x: 0, y: 0 };
const _waP1 = { x: 0, y: 0 };
const _waCtr = { x: 0, y: 0 };

function _setV2(out, x, y) {
  out.x = x;
  out.y = y;
  return out;
}

const _PREVIEW_MOCK_BUFF_MAP = new Map([
  ['arcane_surge', { name: 'arcane_surge', timeLeft: 4.8, totalTime: 8, charges: 1, flaskSlot: -1 }],
  ['onslaught', { name: 'onslaught', timeLeft: 1.6, totalTime: 6, charges: 1, flaskSlot: -1 }],
  ['power_charge', { name: 'power_charge', timeLeft: 7.5, totalTime: 10, charges: 3, flaskSlot: -1 }],
  ['frenzy_charge', { name: 'frenzy_charge', timeLeft: 6.2, totalTime: 10, charges: 2, flaskSlot: -1 }],
]);
const _PREVIEW_MOCK_BUFF_MAP_LOW = _PREVIEW_MOCK_BUFF_MAP;
const _PREVIEW_PLAYER = Object.freeze({
  healthCurrent: 1200,
  healthMax: 2400,
  esCurrent: 800,
  esMax: 1600,
  manaCurrent: 450,
  manaMax: 900,
  spiritCurrent: 40,
  spiritMax: 100,
});
const _PREVIEW_CHARGES = Object.freeze([
  Object.freeze({
    id: 'power_charge',
    short: 'PWR',
    tone: 'info',
    count: 3,
    timeLeft: 7.5,
    totalTime: 10,
    active: true,
    seenBefore: true,
  }),
  Object.freeze({
    id: 'frenzy_charge',
    short: 'FRZ',
    tone: 'ok',
    count: 2,
    timeLeft: 6.2,
    totalTime: 10,
    active: true,
    seenBefore: true,
  }),
  Object.freeze({
    id: 'endurance_charge',
    short: 'END',
    tone: 'err',
    count: 0,
    timeLeft: 0,
    totalTime: 10,
    active: false,
    seenBefore: true,
  }),
]);
const _PREVIEW_FLASKS = Object.freeze([
  Object.freeze({
    slot: 0,
    name: 'Life',
    charges: 40,
    perUse: 15,
    canUse: true,
    chargesKnown: true,
    active: true,
    timeLeft: 2.8,
    totalTime: 4,
  }),
  Object.freeze({
    slot: 1,
    name: 'Mana',
    charges: 35,
    perUse: 12,
    canUse: true,
    chargesKnown: true,
    active: false,
    timeLeft: 0,
    totalTime: 4,
  }),
]);
const _PREVIEW_COOLDOWNS = Object.freeze([
  Object.freeze({ id: 'cd_prev_1', slot: 2, label: 'Blink', remaining: 1.8, max: 3.5, frac: 0.51 }),
]);
const _PREVIEW_EXT_CAPSULES = Object.freeze([
  Object.freeze({ id: 'prev_honour', label: 'Honour', value: '86%', frac: 0.86, tone: 'gold', warn: false }),
]);

const _xpTracker = {
  playerName: '',
  startXp: 0,
  startAt: 0,
  lastXp: 0,
  xpPerHour: 0,
};

export function resetWeakAuraCache() {
  _heavyCache.at = 0;
  _heavyCache.playerAddr = 0;
  _heavyCache.rawPoe = null;
  _heavyCache.areaChangeCount = -1;
  _heavyCache.deployedCount = 0;
  _heavyCache.totemGroups = _EMPTY_ARR;
  _heavyCache.flasksRaw = [];
  _heavyCache.cooldownsRaw = [];
  _heavyCache.lifeExt = null;
  _heavyCache.lifeRes = null;
  _heavyCache.nearestBoss = null;
  _heavyCache.playerFreezePct = 0;
  _seenChargeIds.clear();
  _scratchFlaskBuffBySlot.clear();
  _scratchBuffMap.clear();
  _scratchBuffMapLow.clear();
  _lastPlayerIdentity = '';
  _xpTracker.playerName = '';
  _xpTracker.startXp = 0;
  _xpTracker.startAt = 0;
  _xpTracker.lastXp = 0;
  _xpTracker.xpPerHour = 0;
}

onSessionReset(() => {
  clearExternalCapsules();
  resetWeakAuraCache();
});

function _updateXpRate(player, nowMs) {
  const xp = Number(player?.xp ?? player?.experience);
  if (!Number.isFinite(xp) || xp <= 0) return 0;
  const validName = Settings.getValidPlayerName(player);
  const pName = validName || _xpTracker.playerName || 'player';
  if (_xpTracker.playerName !== pName || _xpTracker.startAt <= 0) {
    _xpTracker.playerName = pName;
    _xpTracker.startXp = xp;
    _xpTracker.startAt = nowMs;
    _xpTracker.lastXp = xp;
    _xpTracker.xpPerHour = 0;
    return 0;
  }
  if (xp < _xpTracker.lastXp) {
    const dropRatio = (_xpTracker.lastXp - xp) / Math.max(1, _xpTracker.lastXp);
    if (dropRatio > 0.25) {
      _xpTracker.startXp = xp;
      _xpTracker.startAt = nowMs;
      _xpTracker.lastXp = xp;
      _xpTracker.xpPerHour = 0;
      return 0;
    }
    _xpTracker.lastXp = xp;
    return _xpTracker.xpPerHour;
  }
  _xpTracker.lastXp = xp;
  const elapsedSec = (nowMs - _xpTracker.startAt) * 0.001;
  if (elapsedSec >= 5) {
    _xpTracker.xpPerHour = Math.max(0, ((xp - _xpTracker.startXp) / elapsedSec) * 3600);
  }
  return _xpTracker.xpPerHour;
}

export const POE2_XP_CURVE = Object.freeze([
  0, 525, 1760, 3781, 7184, 12186, 19324, 29377, 43181, 61693, 85990, 117506, 157384, 207736, 269997, 346462, 439268,
  551295, 685171, 843709, 1030734, 1249629, 1504995, 1800847, 2142652, 2535122, 2984677, 3496798, 4080655, 4742836,
  5490247, 6334393, 7283446, 8348398, 9541110, 10874351, 12361842, 14018289, 15859432, 17905634, 20171471, 22679999,
  25456123, 28517857, 31897771, 35621447, 39721017, 44225461, 49176560, 54607467, 60565335, 67094245, 74247659,
  82075627, 90631041, 99984974, 110197515, 121340161, 133497202, 146749362, 161191120, 176922628, 194049893, 212684946,
  232956711, 255001620, 278952403, 304972236, 333233648, 363906163, 397194041, 433312945, 472476370, 514937180,
  560961898, 610815862, 664824416, 723298169, 786612664, 855129128, 929261318, 1009443795, 1096169525, 1189918242,
  1291270350, 1400795257, 1519130326, 1646943474, 1784977296, 1934009687, 2094900291, 2268549086, 2455921256,
  2658074992, 2876116901, 3111280300, 3364828162, 3638186694, 3932818530, 4250334444,
]);

export function formatLevelEta(seconds) {
  const s = Number(seconds);
  if (!Number.isFinite(s) || s < 0) return '';
  if (s < 60) return '<1m';
  const totalMin = Math.round(s / 60);
  if (totalMin < 60) return `${totalMin}m`;
  const hrs = Math.floor(totalMin / 60);
  if (hrs > 99) return '>99h';
  const remMin = totalMin % 60;
  return remMin > 0 ? `${hrs}h ${remMin}m` : `${hrs}h`;
}

export function computeXpLevelProgress(level, currentXp, xpPerHour = 0) {
  const lvl = Math.trunc(Number(level));
  const xp = Number(currentXp);
  if (!Number.isFinite(lvl) || lvl < 1 || !Number.isFinite(xp) || xp < 0) {
    return null;
  }
  if (lvl >= POE2_XP_CURVE.length) {
    return {
      level: lvl,
      isMax: true,
      levelPct: 100,
      xpToNext: 0,
      etaSec: 0,
      etaText: 'MAX',
    };
  }
  const floorXp = POE2_XP_CURVE[lvl - 1];
  const nextXp = POE2_XP_CURVE[lvl];
  const span = Math.max(1, nextXp - floorXp);
  const gained = Math.max(0, Math.min(span, xp - floorXp));
  const xpToNext = Math.max(0, nextXp - xp);
  const levelPct = Math.round((gained / span) * 1000) / 10;
  const rate = Number(xpPerHour);
  let etaSec = -1;
  let etaText = '';
  if (Number.isFinite(rate) && rate > 0) {
    etaSec = (xpToNext / rate) * 3600;
    etaText = formatLevelEta(etaSec);
  }
  return {
    level: lvl,
    isMax: false,
    levelPct,
    xpToNext,
    etaSec,
    etaText,
  };
}

function _formatRateShort(v) {
  if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B/h`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M/h`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}k/h`;
  return `${Math.round(v)}/h`;
}

function _readActiveCooldowns(rawPoe, player) {
  if (!rawPoe || typeof rawPoe.getCooldowns !== 'function') return [];
  try {
    const actorPtr = isUserPtr(player?.actorComponentPtr) ? player.actorComponentPtr : 0;
    const raw = actorPtr ? rawPoe.getCooldowns(actorPtr) : rawPoe.getCooldowns();
    if (!Array.isArray(raw) || raw.length === 0) return [];
    const activeWs = Number(player?.currentWeaponIndex) === 1 ? 2 : 1;
    _cdNameByWsSlot.clear();
    _cdNameBySlot.clear();
    _cdNameByType.clear();
    const nameByWsSlot = _cdNameByWsSlot;
    const nameBySlot = _cdNameBySlot;
    const nameByType = _cdNameByType;
    const resolveSkillWs = (sk) => {
      if (sk.weaponSet === 1 || sk.weaponSet === 2) return sk.weaponSet;
      if (Array.isArray(sk.packetBytes) && sk.packetBytes.length >= 4 && (sk.packetBytes[3] & 0xfe) === 0x40) {
        return (sk.packetBytes[3] & 1) + 1;
      }
      const pd = Number(sk.packetData ?? sk.packetId);
      if (Number.isFinite(pd) && (pd & 0xfe) === 0x40) return (pd & 1) + 1;
      return 0;
    };
    const indexSkills = (skills) => {
      if (!Array.isArray(skills)) return;
      for (let i = 0; i < skills.length; i++) {
        const sk = skills[i];
        if (!sk) continue;
        const nm = String(sk.displayName || sk.name || sk.resolvedName || sk.skillName || '').trim();
        if (!nm) continue;
        const rawSlot = sk.slot !== undefined && sk.slot !== null ? sk.slot : sk.skillSlot;
        const slotIdx = rawSlot !== undefined && rawSlot !== null && rawSlot !== '' ? Number(rawSlot) : NaN;
        const ws = resolveSkillWs(sk);
        if (Number.isFinite(slotIdx)) {
          if (ws === 1 || ws === 2) {
            nameByWsSlot.set(`${ws}:${slotIdx}`, nm);
          }
          if (!nameBySlot.has(slotIdx) || ws === activeWs) {
            nameBySlot.set(slotIdx, nm);
          }
        }
        const rawType = sk.typeId !== undefined && sk.typeId !== null ? sk.typeId : sk.id;
        const typeId = rawType !== undefined && rawType !== null && rawType !== '' ? Number(rawType) : NaN;
        if (Number.isFinite(typeId) && typeId > 0) nameByType.set(typeId, nm);
      }
    };
    indexSkills(player?.activeSkills);
    if (nameBySlot.size === 0 && nameByType.size === 0 && actorPtr) {
      try {
        if (typeof POE2Cache.getActorSkills === 'function') {
          indexSkills(POE2Cache.getActorSkills(actorPtr));
        } else if (typeof rawPoe.getSkills === 'function') {
          indexSkills(rawPoe.getSkills(actorPtr));
        }
      } catch (_) {}
    }

    const statMap = typeof POE2Cache.getStatMap === 'function' ? POE2Cache.getStatMap() : null;
    const virtCdPct = readCombatStat(player, POE2_STAT_IDS.VIRTUAL_COOLDOWN_SPEED_PCT, statMap);
    const baseCdPct = readCombatStat(player, POE2_STAT_IDS.COOLDOWN_RECOVERY_PCT, statMap);
    const recoveryPct = virtCdPct !== 0 ? virtCdPct : baseCdPct;

    const out = [];
    for (let i = 0; i < raw.length; i++) {
      const cd = raw[i];
      if (!cd || !Array.isArray(cd.timers) || cd.timers.length === 0) continue;
      const wc = computeCooldownWallClock(cd, recoveryPct);
      if (wc.activeCount === 0 || (!wc.stalled && wc.nextReadySec <= 0.05)) continue;
      const rawCdSlot = cd.skillSlot !== undefined && cd.skillSlot !== null ? cd.skillSlot : cd.slot;
      const slot =
        rawCdSlot !== undefined && rawCdSlot !== null && Number.isFinite(Number(rawCdSlot)) ? Number(rawCdSlot) : 0;
      const cdTypeId = Number(cd.typeId);
      const cdPd = Number(cd.packetData ?? cd.packetId);
      const cdWs =
        cd.weaponSet === 1 || cd.weaponSet === 2
          ? cd.weaponSet
          : Number.isFinite(cdPd) && (cdPd & 0xfe) === 0x40
            ? (cdPd & 1) + 1
            : 0;
      const nm =
        (Number.isFinite(cdTypeId) && cdTypeId > 0 ? nameByType.get(cdTypeId) : null) ||
        (cdWs ? nameByWsSlot.get(`${cdWs}:${slot}`) : null) ||
        nameBySlot.get(slot) ||
        `CD S${slot + 1}`;
      const maxDur = Math.max(0.1, wc.headMaxSec || (wc.stalled ? 1 : wc.nextReadySec));
      out.push({
        id: `cd_${slot}_${cd.typeId || i}`,
        slot,
        label: nm.slice(0, 10),
        fullName: nm,
        remaining: wc.stalled ? maxDur : wc.nextReadySec,
        fullRemaining: wc.fullReadySec,
        max: maxDur,
        frac: wc.stalled ? 1 : Math.max(0, Math.min(1, wc.nextReadySec / maxDur)),
        availableUses: wc.availableUses,
        maxUses: wc.maxUses,
        stalled: wc.stalled,
      });
    }
    if (out.length > 1) {
      out.sort((a, b) => b.remaining - a.remaining || a.slot - b.slot);
    }
    return out.length > 6 ? out.slice(0, 6) : out;
  } catch (_) {
    return [];
  }
}

function _detectStealthOrReload(buffMap, buffMapLow, crossbow, player) {
  const stealthBuff =
    _findBuffInMap(buffMap, 'shadow_stealth', buffMapLow) ||
    _findBuffInMap(buffMap, 'stealth', buffMapLow) ||
    _findBuffInMap(buffMap, 'ghost_shroud', buffMapLow);
  if (stealthBuff) {
    const tl = Number(stealthBuff.timeLeft) || 0;
    const tt = Math.max(0.1, Number(stealthBuff.totalTime) || 4);
    return {
      kind: 'stealth',
      label: 'STEALTH',
      frac: tl > 0 ? Math.max(0, Math.min(1, tl / tt)) : 1,
      text: tl > 0 ? `${tl.toFixed(1)}s` : 'ACTIVE',
      tone: 'violet',
    };
  }
  if (crossbow && crossbow.loaded) {
    const animName = String(player.animationName || '').toLowerCase();
    if (animName.includes('reload') && Number(player.animationDuration) > 0) {
      const dur = Number(player.animationDuration) || 1;
      const prog = Number(player.animationProgress) || 0;
      return {
        kind: 'reload',
        label: 'RELOAD',
        frac: Math.max(0, Math.min(1, prog / dur)),
        text: `${Math.max(0, dur - prog).toFixed(1)}s`,
        tone: 'amber',
      };
    }
  }
  return null;
}

function _normalizeShapeshiftTarget(raw) {
  const bn = String(raw || '')
    .trim()
    .toLowerCase();
  if (!bn || bn === 'any' || bn === 'shifted') return bn;
  if (bn === 'demon' || bn.includes('demon_form') || bn === 'demonform') return 'demon';
  if (bn === 'bear' || bn.includes('shapeshift_bear') || bn.includes('bear_form') || bn === 'werebear') return 'bear';
  if (bn === 'wolf' || bn.includes('shapeshift_wolf') || bn.includes('wolf_form') || bn.includes('werewolf')) {
    return 'wolf';
  }
  if (bn === 'wyvern' || bn.includes('shapeshift_wyvern') || bn.includes('wyvern_form')) return 'wyvern';
  return bn;
}

function _detectPlayerShapeshiftForm(buffMap, alreadyLower = false) {
  if (!buffMap) return 'human';
  for (const k of buffMap.keys()) {
    const bn = alreadyLower ? String(k || '') : String(k || '').toLowerCase();
    if (!bn) continue;
    if (bn.includes('demon_form') || bn === 'demonform') return 'demon';
    if (bn.includes('shapeshift_bear') || bn.includes('bear_form') || bn === 'werebear') return 'bear';
    if (bn.includes('shapeshift_wolf') || bn.includes('wolf_form') || bn.includes('werewolf')) return 'wolf';
    if (bn.includes('shapeshift_wyvern') || bn.includes('wyvern_form')) return 'wyvern';
  }
  return 'human';
}

function _hasEnabledCustomRuleType(c, ruleType) {
  if (c.showCustomRules === false || !Array.isArray(c.customRules)) return false;
  for (let i = 0; i < c.customRules.length; i++) {
    const r = c.customRules[i];
    if (r && r.enabled !== false && r.type === ruleType) return true;
  }
  return false;
}

function readWeakAuraFlaskCharges(rawPoe, it) {
  const itemAddr = it.itemAddress ?? it.address;
  const ch = itemAddr && isUserPtr(itemAddr) ? readFlaskCharges(rawPoe, itemAddr) : null;
  if (ch) return ch;
  if (it.charges === null || it.charges === undefined || !Number.isFinite(Number(it.charges))) return null;
  const cur = Number(it.charges);
  const rawPerUse = it.perUse ?? it.chargesPerUse;
  const perUse =
    rawPerUse !== null && rawPerUse !== undefined && Number.isFinite(Number(rawPerUse))
      ? Math.max(1, Number(rawPerUse))
      : 10;
  const rawMax = it.maxCharges ?? it.chargesMax;
  const max = rawMax !== null && rawMax !== undefined && Number.isFinite(Number(rawMax)) ? Number(rawMax) : 0;
  return { current: cur, perUse, max, canUse: cur > 0 && cur >= perUse };
}

function _readBeltFlasksRaw(rawPoe, samePlayer, cacheApi = null) {
  if (!rawPoe || typeof rawPoe.getInventory !== 'function') return [];
  try {
    const inv = rawPoe.getInventory(12);
    if (!inv || inv.isValid === false || !Array.isArray(inv.items)) {
      return samePlayer && Array.isArray(_heavyCache.flasksRaw) ? _heavyCache.flasksRaw : [];
    }
    const statMap = typeof cacheApi?.getStatMap === 'function' ? cacheApi.getStatMap() : null;
    const readStat = (id) => {
      if (!statMap) return 0;
      const v = statMap instanceof Map ? statMap.get(id) : statMap[id];
      return Number.isFinite(Number(v)) ? Number(v) : 0;
    };
    const flaskUsedPct = readStat(762);
    const manaUsedPct = readStat(9586);
    const charmUsedPct = readStat(20284);
    const charmsNoCharges = readStat(20895) > 0;
    const items = inv.items;
    const flasksRaw = [];
    for (let i = 0; i < items.length && flasksRaw.length < 8; i++) {
      const it = items[i];
      if (!it) continue;
      const rawSlot = it.slotX !== undefined && it.slotX !== null && it.slotX !== '' ? Number(it.slotX) : i;
      const slot = Number.isFinite(rawSlot) ? Math.trunc(rawSlot) : i;
      if (slot < 0 || slot >= 8) continue;
      const cls = String(it.itemClass || '');
      const labelProbe = `${it.itemPath || it.path || ''} ${it.baseName || it.base || it.name || ''}`;
      const isCharm = slot >= 2 || cls === 'UtilityFlask' || _RX_H6.test(labelProbe);
      const isMana = !isCharm && (cls === 'ManaFlask' || _RX_H8.test(labelProbe));
      const ch = readWeakAuraFlaskCharges(rawPoe, it);
      const basePerUse = ch ? ch.perUse : 10;
      const plyPct = isCharm ? charmUsedPct : flaskUsedPct + (isMana ? manaUsedPct : 0);
      const effPerUse = computeEffectiveFlaskPerUse(basePerUse, 0, plyPct, isCharm && charmsNoCharges);
      const charges = ch ? ch.current : 0;
      const canUse = ch
        ? isCharm && charmsNoCharges
          ? true
          : effPerUse > 0
            ? charges >= effPerUse
            : charges > 0
        : false;
      flasksRaw.push({
        slot,
        isCharm,
        charmIndex: isCharm ? Math.max(1, slot - 1) : 0,
        name: String(
          it.baseName ||
            it.base ||
            it.name ||
            it.itemPath ||
            it.path ||
            (isCharm ? `Charm ${Math.max(1, slot - 1)}` : `Flask ${slot + 1}`)
        ),
        charges,
        perUse: effPerUse,
        canUse,
        chargesKnown: Boolean(ch),
      });
    }
    if (flasksRaw.length > 1) {
      flasksRaw.sort((a, b) => a.slot - b.slot);
    }
    return flasksRaw;
  } catch (_) {
    return [];
  }
}

function _refreshHeavyCache(c, cacheApi, rawPoe, player, pAddr, nowMs, useCache, buffMapLow) {
  const areaGen = typeof cacheApi?.getAreaChangeCount === 'function' ? cacheApi.getAreaChangeCount() : -1;
  const samePlayer =
    _heavyCache.rawPoe === rawPoe && _heavyCache.playerAddr === pAddr && _heavyCache.areaChangeCount === areaGen;
  const cacheHit = useCache && samePlayer && nowMs >= _heavyCache.at && nowMs - _heavyCache.at < HEAVY_CACHE_TTL_MS;
  if (cacheHit) return;

  _heavyCache.at = nowMs;
  _heavyCache.playerAddr = pAddr;
  _heavyCache.rawPoe = rawPoe;
  _heavyCache.areaChangeCount = areaGen;

  const needDeployed = Boolean(
    c.showDeployed ||
    _hasEnabledCustomRuleType(c, 'deployed_below') ||
    _hasEnabledCustomRuleType(c, 'totem_family_below')
  );
  let deployedCount = 0;
  if (needDeployed && rawPoe && isUserPtr(player.actorComponentPtr)) {
    deployedCount = readDeployedEntities(rawPoe, player.actorComponentPtr).length;
  }
  _heavyCache.deployedCount = deployedCount;

  const needFlasks = Boolean(
    c.showFlasks ||
    _hasEnabledCustomRuleType(c, 'life_flask_low_uses') ||
    _hasEnabledCustomRuleType(c, 'mana_flask_low_uses') ||
    _hasEnabledCustomRuleType(c, 'charm_empty') ||
    _hasEnabledCustomRuleType(c, 'charm_low_uses')
  );
  _heavyCache.flasksRaw = needFlasks ? _readBeltFlasksRaw(rawPoe, samePlayer, cacheApi) : [];
  const needCooldowns = c.showCooldowns !== false || _hasEnabledCustomRuleType(c, 'skill_cooldown_ready');
  _heavyCache.cooldownsRaw = needCooldowns ? _readActiveCooldowns(rawPoe, player) : [];
  _heavyCache.lifeExt =
    c.showWardRegen && rawPoe && player.address && isUserPtr(player.address)
      ? readLifeExtended(rawPoe, player.address)
      : null;
  _heavyCache.lifeRes =
    rawPoe && player.address && isUserPtr(player.address) ? readLifeReservations(rawPoe, player.address) : null;
  _heavyCache.nearestBoss = _findNearestUniqueBoss(cacheApi, rawPoe, player, c);
  if (needDeployed && (deployedCount > 0 || !rawPoe) && typeof cacheApi?.getSharedEntities === 'function') {
    _heavyCache.totemGroups = groupDeployedTotems(cacheApi.getSharedEntities());
  } else {
    _heavyCache.totemGroups = _EMPTY_ARR;
  }
  const hasPlayerFrzRule = _hasEnabledCustomRuleType(c, 'player_freeze_buildup_gte');
  _heavyCache.playerFreezePct = hasPlayerFrzRule ? _readEntityFreezePct(rawPoe, player, buffMapLow) : 0;
}

function _buildFlasksSnapshot(flaskBuffBySlot, buffMap, reuse = false) {
  const src = _heavyCache.flasksRaw;
  const out = reuse ? _flasksSnapScratch : new Array(src.length);
  out.length = src.length;
  for (let i = 0; i < src.length; i++) {
    const fl = src[i];
    const slotBuff = flaskBuffBySlot.get(fl.slot) || null;
    const isLifeName = _RX_H7.test(String(fl.name || ''));
    const isManaName = _RX_H8.test(String(fl.name || ''));
    const fallbackBuff =
      !slotBuff && (isLifeName || (!isManaName && fl.slot === 0))
        ? buffMap.get('flask_effect_life') || buffMap.get('flask_effect_life_not_removed_when_full')
        : !slotBuff && (isManaName || (!isLifeName && fl.slot === 1))
          ? buffMap.get('flask_effect_mana') || buffMap.get('flask_effect_mana_not_removed_when_full')
          : null;
    const activeBuff = slotBuff || fallbackBuff;
    let obj = reuse ? _flasksSnapPool[i] : null;
    if (!obj) {
      obj = {
        slot: fl.slot,
        isCharm: Boolean(fl.isCharm),
        charmIndex: Number(fl.charmIndex) || 0,
        name: fl.name,
        charges: fl.charges,
        perUse: fl.perUse,
        canUse: fl.canUse,
        chargesKnown: fl.chargesKnown,
        active: !!activeBuff,
        timeLeft: Number(activeBuff?.timeLeft) || 0,
        totalTime: Math.max(0.1, Number(activeBuff?.totalTime) || 4),
      };
      if (reuse) _flasksSnapPool[i] = obj;
    } else {
      obj.slot = fl.slot;
      obj.isCharm = Boolean(fl.isCharm);
      obj.charmIndex = Number(fl.charmIndex) || 0;
      obj.name = fl.name;
      obj.charges = fl.charges;
      obj.perUse = fl.perUse;
      obj.canUse = fl.canUse;
      obj.chargesKnown = fl.chargesKnown;
      obj.active = !!activeBuff;
      obj.timeLeft = Number(activeBuff?.timeLeft) || 0;
      obj.totalTime = Math.max(0.1, Number(activeBuff?.totalTime) || 4);
    }
    out[i] = obj;
  }
  return out;
}

function _buildWatchedSnapshot(c, buffMap, buffMapLow = null, reuse = false) {
  const watched = reuse ? _watchedSnapScratch : [];
  watched.length = 0;
  const watchList = Array.isArray(c.watchedBuffs) ? c.watchedBuffs : _EMPTY_ARR;
  for (let i = 0; i < watchList.length; i++) {
    const name = String(watchList[i] || '').trim();
    if (!name) continue;
    const b = _findBuffInMap(buffMap, name, buffMapLow);
    const idx = watched.length;
    let obj = reuse ? _watchedSnapPool[idx] : null;
    if (!obj) {
      obj = {
        name,
        label: _formatBuffDisplayLabel(name),
        active: !!b,
        timeLeft: Number(b?.timeLeft) || 0,
        totalTime: Math.max(0.1, Number(b?.totalTime) || 8),
        charges: Number(b?.charges) || 0,
      };
      if (reuse) _watchedSnapPool[idx] = obj;
    } else {
      obj.name = name;
      obj.label = _formatBuffDisplayLabel(name);
      obj.active = !!b;
      obj.timeLeft = Number(b?.timeLeft) || 0;
      obj.totalTime = Math.max(0.1, Number(b?.totalTime) || 8);
      obj.charges = Number(b?.charges) || 0;
    }
    watched.push(obj);
  }
  return watched;
}

function _hasFrozenBuffLow(buffMapLow) {
  if (!buffMapLow) return false;
  return (
    buffMapLow.has('frozen') ||
    buffMapLow.has('freeze') ||
    buffMapLow.has('cold_damage_and_freeze') ||
    buffMapLow.has('sanctum_frozen') ||
    buffMapLow.has('frozen_ailment')
  );
}

const _waFreezeScratch = {};

function _readEntityFreezePct(rawPoe, entity, buffMapLow = null) {
  if (!entity) return 0;
  if (_hasFrozenBuffLow(buffMapLow)) return 100;
  if (Array.isArray(entity.buffs)) {
    for (let i = 0; i < entity.buffs.length; i++) {
      const b = entity.buffs[i];
      if (b && b.buffType === 4) continue;
      const nm = String(b?.name || '').toLowerCase();
      if (
        nm === 'frozen' ||
        nm === 'freeze' ||
        nm === 'cold_damage_and_freeze' ||
        nm === 'sanctum_frozen' ||
        nm.includes('frozen_ailment')
      ) {
        return 100;
      }
    }
  }
  const actorPtr = Number(entity.actorComponentPtr || 0);
  if (!rawPoe || !isUserPtr(actorPtr)) return 0;
  const frz = readActorFreezeBuildup(rawPoe, actorPtr, _waFreezeScratch);
  return frz.isValid && frz.buildupPct !== null ? frz.buildupPct : 0;
}

function _isBossPrimedForStun(e) {
  if (!e) return { primed: false, staggerPct: 0 };
  const stagMax = Number(e.staggerMax) || 0;
  const stagCur = Number(e.staggerCurrent) || 0;
  const staggerPct = stagMax > 0 ? Math.max(0, Math.min(100, (stagCur / stagMax) * 100)) : 0;
  if (Array.isArray(e.buffs)) {
    for (let i = 0; i < e.buffs.length; i++) {
      const nm = String(e.buffs[i]?.name || '').toLowerCase();
      if (nm.includes('primed_for_stun')) return { primed: true, staggerPct: Math.max(staggerPct, 70) };
    }
  }
  return { primed: staggerPct >= 70, staggerPct };
}

function _findNearestUniqueBoss(cacheApi, rawPoe, player, cfg) {
  const hasBossRule =
    cfg.showCustomRules !== false &&
    Array.isArray(cfg.customRules) &&
    cfg.customRules.some(
      (r) =>
        r &&
        r.enabled !== false &&
        (r.type === 'boss_nearby' || r.type === 'boss_freeze_buildup_gte' || r.type === 'boss_primed_for_stun')
    );
  if (!hasBossRule || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) return null;
  let ents =
    typeof cacheApi.getHostileMonsters === 'function'
      ? cacheApi.getHostileMonsters(220) || []
      : typeof cacheApi.getEntities === 'function'
        ? cacheApi.getEntities({ monstersOnly: true, aliveOnly: true, lightweight: true, includeBuffs: true }) || []
        : [];
  if (ents.length === 0 && typeof cacheApi.getSharedEntities === 'function') {
    ents = cacheApi.getSharedEntities() || [];
  }
  let best = null;
  let bestD = Infinity;
  for (let i = 0; i < ents.length; i++) {
    const e = ents[i];
    const hostile =
      e &&
      e.isDead !== true &&
      e.isTargetable !== false &&
      e.isAllied !== true &&
      e.isMine !== true &&
      e.isHiddenMonster !== true &&
      e.entityType !== 'MonsterFriendly' &&
      e.entitySubtype !== 'MonsterFriendly' &&
      e.reaction !== 1 &&
      (e.isHostile === true || (e.isHostile === undefined && !e.isFriendly));
    if (!e || e.entityType !== 'Monster' || !e.isAlive || !hostile || Number(e.rarity) < 3) continue;
    if (Number.isFinite(e.healthMax) && e.healthMax > 0 && Number.isFinite(e.healthCurrent) && e.healthCurrent <= 0) {
      continue;
    }
    const metaHay = `${e.baseEntityPath || e.path || ''} ${e.name || ''}`;
    if (_RX_H9.test(metaHay)) continue;
    if (!Number.isFinite(e.gridX) || !Number.isFinite(e.gridY)) continue;
    const d = Math.hypot(e.gridX - player.gridX, e.gridY - player.gridY);
    if (d < bestD) {
      bestD = d;
      const stunInfo = _isBossPrimedForStun(e);
      best = {
        id: e.id || 0,
        name: String(e.renderName || e.name || e.baseEntityPath || e.path || 'Boss'),
        dist: d,
        freezePct: _readEntityFreezePct(rawPoe, e),
        primedForStun: stunInfo.primed,
        staggerPct: stunInfo.staggerPct,
      };
    }
  }
  return best;
}

function _indexPlayerBuffs(buffsRaw) {
  _scratchBuffMap.clear();
  _scratchBuffMapLow.clear();
  _scratchFlaskBuffBySlot.clear();
  for (let i = 0; i < buffsRaw.length; i++) {
    const b = buffsRaw[i];
    if (!b || !b.name) continue;
    const key = String(b.name);
    if (_isBetterBuffInstance(b, _scratchBuffMap.get(key))) {
      _scratchBuffMap.set(key, b);
    }
    const lowKey = key.toLowerCase();
    if (_isBetterBuffInstance(b, _scratchBuffMapLow.get(lowKey))) {
      _scratchBuffMapLow.set(lowKey, b);
    }
    if (typeof b.flaskSlot === 'number' && Number.isFinite(b.flaskSlot) && b.flaskSlot >= 0) {
      _scratchFlaskBuffBySlot.set(b.flaskSlot, b);
    }
  }
  _indexBuffsOut.buffMap = _scratchBuffMap;
  _indexBuffsOut.buffMapLow = _scratchBuffMapLow;
  _indexBuffsOut.flaskBuffBySlot = _scratchFlaskBuffBySlot;
  return _indexBuffsOut;
}

function _buildChargesSnapshot(buffMap, reuse, player = null, statMap = null) {
  const out = reuse ? _chargesScratch : new Array(CHARGE_DEFS.length);
  out.length = CHARGE_DEFS.length;
  const maxAll = readCombatStat(player, POE2_STAT_IDS.MAX_ALL_CHARGES, statMap);
  const durAll = readCombatStat(player, POE2_STAT_IDS.CHARGE_DURATION_PCT, statMap);
  for (let i = 0; i < CHARGE_DEFS.length; i++) {
    const def = CHARGE_DEFS[i];
    const b = buffMap.get(def.id);
    const buffCount = Number(b?.charges) || 0;
    const statCount = Math.max(0, Math.trunc(readCombatStat(player, def.curStat, statMap)));
    const count = Math.max(buffCount, statCount);
    const active = count > 0 || (!!b && Number(b.timeLeft) > 0);
    if (active) _seenChargeIds.add(def.id);
    const maxCount = Math.max(0, 3 + readCombatStat(player, def.maxStat, statMap) + maxAll);
    const defaultTotal =
      POE2_CHARGE_BASE_DURATION_SEC *
      Math.max(0.1, (100 + durAll + readCombatStat(player, def.durStat, statMap)) / 100);
    const totalTime = Number(b?.totalTime) > 0 ? Number(b.totalTime) : defaultTotal;
    let obj = reuse ? out[i] : null;
    if (!obj) {
      obj = {
        id: def.id,
        short: def.short,
        tone: def.tone,
        count,
        maxCount,
        timeLeft: Number(b?.timeLeft) || 0,
        totalTime,
        active,
        seenBefore: _seenChargeIds.has(def.id),
      };
      out[i] = obj;
    } else {
      obj.id = def.id;
      obj.short = def.short;
      obj.tone = def.tone;
      obj.count = count;
      obj.maxCount = maxCount;
      obj.timeLeft = Number(b?.timeLeft) || 0;
      obj.totalTime = totalTime;
      obj.active = active;
      obj.seenBefore = _seenChargeIds.has(def.id);
    }
  }
  return out;
}

export function buildAuraSnapshot(cfgOrCache = DEFAULT_WEAKAURA_CONFIG, optsOrCfg = _EMPTY_OBJ) {
  const isCacheArg = Boolean(cfgOrCache && typeof cfgOrCache.getLocalPlayer === 'function');
  const cacheApi = isCacheArg ? cfgOrCache : POE2Cache;
  const cfg = isCacheArg ? optsOrCfg : cfgOrCache;
  const opts = isCacheArg ? _EMPTY_OBJ : optsOrCfg || _EMPTY_OBJ;
  const reuse = opts._reuseScratch === true;

  const c = cfg && typeof cfg === 'object' ? cfg : DEFAULT_WEAKAURA_CONFIG;
  const rawPoe = cacheApi.getRawPOE2?.();
  if (cacheApi.inLoadingTransition === true) return null;
  if (rawPoe && !isInGameMemorySafe(rawPoe)) return null;
  const player = cacheApi.getLocalPlayer?.();
  const areaInfo = cacheApi.getAreaInfo?.();
  if (!player) return null;
  if (areaInfo && areaInfo.isLoaded === false) return null;

  const pIdentity = Settings.getValidPlayerName(player) || '';
  if (_lastPlayerIdentity && pIdentity && pIdentity !== _lastPlayerIdentity) {
    _seenChargeIds.clear();
  }
  if (pIdentity) _lastPlayerIdentity = pIdentity;

  const nowMs = Date.now();
  const isTown = isNonMapArea(areaInfo);
  const buffsRaw = Array.isArray(player.buffs) ? player.buffs : _EMPTY_ARR;
  const { buffMap, buffMapLow, flaskBuffBySlot } = _indexPlayerBuffs(buffsRaw);
  const statMap = typeof cacheApi.getStatMap === 'function' ? cacheApi.getStatMap() : null;
  const charges = _buildChargesSnapshot(buffMap, reuse, player, statMap);

  const needCrossbow = Boolean(c.showCrossbowPips || _hasEnabledCustomRuleType(c, 'crossbow_low_ammo'));
  const crossbow = needCrossbow ? cacheApi.getCrossbowAmmo?.() : null;
  _refreshHeavyCache(c, cacheApi, rawPoe, player, Number(player.address) || 0, nowMs, !!opts?.useCache, buffMapLow);
  const nearestBoss = _heavyCache.nearestBoss;
  const hasPlayerFrzRule = _hasEnabledCustomRuleType(c, 'player_freeze_buildup_gte');
  const playerFreezeImmune = hasPlayerFrzRule
    ? hasFreezeImmunityBuff(buffsRaw) || hasFreezeImmunityStat(player, cacheApi)
    : false;
  const playerFreezePct = playerFreezeImmune
    ? 0
    : hasPlayerFrzRule && _hasFrozenBuffLow(buffMapLow)
      ? 100
      : _heavyCache.playerFreezePct;
  const lifeRes = _heavyCache.lifeRes;
  const vitalsPcts = _computeSnapVitalsPcts(player, lifeRes);
  const { xpPerHour, xpProgress } = _buildPlayerXpSnapshot(c, player, nowMs);

  const customRuleResults = reuse ? _customRuleResScratch : [];
  customRuleResults.length = 0;

  const snap = reuse ? _snapScratch : {};
  snap.player = player;
  snap.areaInfo = areaInfo;
  snap.isTown = isTown;
  snap.hpPct = vitalsPcts.hpPct;
  snap.esPct = vitalsPcts.esPct;
  snap.manaPct = vitalsPcts.manaPct;
  snap.spiritMax = vitalsPcts.spiritMax;
  snap.spiritCurrent = vitalsPcts.spiritCurrent;
  snap.spiritPct = vitalsPcts.spiritPct;
  snap.nearestBoss = nearestBoss;
  snap.playerFreezePct = playerFreezePct;
  snap.weaponSet = Number(player.currentWeaponIndex) === 1 ? 2 : 1;
  snap.charges = charges;
  snap.rageCur = Math.max(Number(player.rageCurrent) || 0, Number(buffMapLow.get('rage')?.charges) || 0);
  snap.rageMax = Number(player.rageMax ?? 30);
  snap.crossbow = crossbow;
  snap.stealthOrReload = _detectStealthOrReload(buffMap, buffMapLow, crossbow, player);
  snap.deployedCount = _heavyCache.deployedCount;
  snap.totemGroups = _heavyCache.totemGroups || _EMPTY_ARR;
  snap.flasks = _buildFlasksSnapshot(flaskBuffBySlot, buffMap, reuse);
  snap.cooldowns = _heavyCache.cooldownsRaw;
  snap.watched = _buildWatchedSnapshot(c, buffMap, buffMapLow, reuse);
  snap.lifeExt = _heavyCache.lifeExt;
  snap.xpPerHour = xpPerHour;
  snap.xpProgress = xpProgress;
  snap.externalCapsules =
    c.showExternalCapsules !== false ? getExternalCapsules(nowMs, reuse ? _extCapsulesScratch : null) : _EMPTY_ARR;
  snap.buffMap = buffMap;
  snap.buffMapLow = buffMapLow;
  snap.customRuleResults = customRuleResults;

  if (c.showCustomRules !== false && Array.isArray(c.customRules) && c.customRules.length > 0) {
    for (let i = 0; i < c.customRules.length; i++) {
      const res = evaluateCustomRule(c.customRules[i], snap);
      if (res) customRuleResults.push(res);
    }
  }

  return snap;
}

export function copyLiveBuffsToClipboard(ImGuiObj) {
  if (!ImGuiObj || typeof ImGuiObj.setClipboardText !== 'function') return '';
  if (POE2Cache.inLoadingTransition) return '';
  const snap = buildAuraSnapshot(DEFAULT_WEAKAURA_CONFIG, { useCache: true });
  if (!snap) return '';
  const text = [...snap.buffMap.keys()].join(', ');
  try {
    ImGuiObj.setClipboardText(text);
  } catch (_) {}
  return text;
}

function _drawMeasuredPillRow(
  ImGuiObj,
  dl,
  anchorX,
  y,
  pills,
  time,
  ghostAlpha,
  boundsPos,
  boundsSize,
  scale,
  animPrefix = 'wa_p_'
) {
  if (!pills || pills.length === 0) return y;
  const sc = scale || 1.0;
  const pillH = Math.round(22 * sc);
  const gap = Math.round(6 * sc);
  const padX = Math.round(8 * sc);
  const rowStep = pillH + Math.round(5 * sc);
  const lineH = typeof ImGuiObj?.getTextLineHeight === 'function' ? ImGuiObj.getTextLineHeight() : 14;
  const textOffY = Math.max(2, Math.round((pillH - lineH) * 0.5));
  const minX = (boundsPos.x ?? 0) + 8;
  const maxRowW = Math.max(120, (boundsSize.x ?? 1280) - 16);

  _pillWidthsScratch.length = pills.length;
  _rowStartScratch.length = 0;
  _rowEndScratch.length = 0;
  _rowTotalWScratch.length = 0;
  let rowStart = 0;
  let curRowW = 0;
  for (let i = 0; i < pills.length; i++) {
    const p = pills[i];
    const tSz = _measureRaw(ImGuiObj, p.text);
    const pw = Math.max(Math.round(46 * sc), Math.ceil(tSz.x + padX * 2 + (p.hasArc ? Math.round(18 * sc) : 0)));
    _pillWidthsScratch[i] = pw;
    const addW = i > rowStart ? gap + pw : pw;
    if (i > rowStart && curRowW + addW > maxRowW) {
      _rowStartScratch.push(rowStart);
      _rowEndScratch.push(i);
      _rowTotalWScratch.push(curRowW);
      rowStart = i;
      curRowW = pw;
    } else {
      curRowW += addW;
    }
  }
  if (rowStart < pills.length) {
    _rowStartScratch.push(rowStart);
    _rowEndScratch.push(pills.length);
    _rowTotalWScratch.push(curRowW);
  }

  let curY = y;
  const rounding = Math.round(4 * sc);
  const barH = Math.max(2, Math.round(2 * sc));

  for (let r = 0; r < _rowStartScratch.length; r++) {
    const rStart = _rowStartScratch[r];
    const rEnd = _rowEndScratch[r];
    const totalW = _rowTotalWScratch[r];
    const maxX = Math.max(minX, (boundsPos.x ?? 0) + (boundsSize.x ?? 1280) - totalW - 8);
    let rx = Math.max(minX, Math.min(maxX, anchorX - totalW * 0.5));

    for (let i = rStart; i < rEnd; i++) {
      const p = pills[i];
      const pw = _pillWidthsScratch[i];
      const alpha = p.active ? (p.warn ? 0.58 + 0.42 * Math.sin(time * 8.5) : 0.94) : ghostAlpha;
      const bgCol = colorToU32(PALETTE.bgObsidian[0], PALETTE.bgObsidian[1], PALETTE.bgObsidian[2], 0.86 * alpha);

      dl.addRectFilled(_setV2(_waP0, rx, curY), _setV2(_waP1, rx + pw, curY + pillH), bgCol, rounding);
      if (p.active && p.frac > 0.01) {
        const smoothF = animFloat(`${animPrefix}${p.key}`, p.frac, 18, ImGuiObj);
        dl.addRectFilled(
          _setV2(_waP0, rx + 2, curY + pillH - barH - 1),
          _setV2(_waP1, rx + 2 + (pw - 4) * smoothF, curY + pillH - 1),
          withAlphaU32(p.col, alpha),
          1
        );
      }
      if (typeof dl.addRect === 'function') {
        dl.addRect(
          _setV2(_waP0, rx, curY),
          _setV2(_waP1, rx + pw, curY + pillH),
          withAlphaU32(p.col, (p.active ? 0.85 : 0.36) * alpha),
          rounding
        );
      }

      let tx = rx + padX;
      if (
        p.hasArc &&
        typeof dl.pathClear === 'function' &&
        typeof dl.pathArcTo === 'function' &&
        typeof dl.pathStroke === 'function'
      ) {
        const ar = Math.max(4, Math.round(6 * sc));
        const acx = rx + padX + ar - 2;
        const acy = curY + pillH * 0.5;
        dl.pathClear();
        dl.pathArcTo(_setV2(_waCtr, acx, acy), ar, 0, Math.PI * 2, 16);
        dl.pathStroke(colorToU32(PALETTE.bgWell), 0, Math.max(1.5, 2.0 * sc));
        if (p.frac > 0.02) {
          dl.pathClear();
          dl.pathArcTo(_setV2(_waCtr, acx, acy), ar, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * p.frac, 16);
          dl.pathStroke(withAlphaU32(p.col, alpha), 0, Math.max(1.5, 2.0 * sc));
        }
        tx += Math.round(14 * sc);
      }

      dl.addText(
        rawDrawText(p.text),
        _setV2(_waP0, tx, curY + textOffY),
        withAlphaU32(p.active ? colorToU32(PALETTE.textPrimary) : p.col, alpha)
      );
      rx += pw + gap;
    }
    curY += rowStep;
  }

  return curY;
}

function _drawCrossbowLayer(ImGuiObj, dl, loaded, anchorX, curY, wx, ww, lineH, sc, time) {
  const maxB = Math.max(1, Math.min(24, Number(loaded.maxBolts) || 1));
  const curB = Math.max(0, Math.min(maxB, Number(loaded.bolts) || 0));
  const pipGap = Math.max(2, Math.round(3 * sc));
  const stripPadX = Math.round(8 * sc);
  const stripH = Math.round(22 * sc);
  const ammoLbl = rawDrawText(`${loaded.name || 'Bolts'} ${curB}/${maxB}`);
  const lblBoxW = Math.ceil(_measureRaw(ImGuiObj, ammoLbl).x + Math.round(14 * sc));
  const availStripW = Math.max(24, ww - lblBoxW - 22);
  const maxPipW = Math.max(2, Math.floor((availStripW - stripPadX * 2 - (maxB - 1) * pipGap) / maxB));
  const idealPipW = Math.max(Math.round(7 * sc), Math.min(Math.round(20 * sc), Math.floor((180 * sc) / maxB)));
  const pipW = Math.max(2, Math.min(idealPipW, maxPipW));
  const stripW = maxB * pipW + (maxB - 1) * pipGap + stripPadX * 2;
  const totalXbowW = stripW + 6 + lblBoxW;

  const x0 = Math.max(wx + 8, Math.min(wx + ww - totalXbowW - 8, anchorX - totalXbowW * 0.5));
  const lowPulse = curB <= 1 ? 0.55 + 0.45 * Math.sin(time * 9.0) : 1.0;
  const pipH = Math.max(8, stripH - Math.round(10 * sc));

  dl.addRectFilled(
    _setV2(_waP0, x0, curY),
    _setV2(_waP1, x0 + stripW, curY + stripH),
    colorToU32(PALETTE.bgObsidian[0], PALETTE.bgObsidian[1], PALETTE.bgObsidian[2], 0.88),
    Math.round(5 * sc)
  );
  if (typeof dl.addRect === 'function') {
    const borderCol =
      curB <= 1
        ? colorToU32(PALETTE.crimson[0], PALETTE.crimson[1], PALETTE.crimson[2], lowPulse)
        : colorToU32(PALETTE.border);
    dl.addRect(_setV2(_waP0, x0, curY), _setV2(_waP1, x0 + stripW, curY + stripH), borderCol, Math.round(5 * sc));
  }
  for (let i = 0; i < maxB; i++) {
    const px = x0 + stripPadX + i * (pipW + pipGap);
    const py = curY + Math.round((stripH - pipH) * 0.5);
    const col = i < curB ? colorToU32(curB <= 1 ? PALETTE.crimson : PALETTE.gold) : colorToU32(PALETTE.bgWell);
    dl.addRectFilled(_setV2(_waP0, px, py), _setV2(_waP1, px + pipW, py + pipH), col, 2);
  }

  const lx0 = x0 + stripW + 6;
  dl.addRectFilled(
    _setV2(_waP0, lx0, curY),
    _setV2(_waP1, lx0 + lblBoxW, curY + stripH),
    colorToU32(PALETTE.bgObsidian[0], PALETTE.bgObsidian[1], PALETTE.bgObsidian[2], 0.88),
    Math.round(4 * sc)
  );
  if (typeof dl.addRect === 'function') {
    dl.addRect(
      _setV2(_waP0, lx0, curY),
      _setV2(_waP1, lx0 + lblBoxW, curY + stripH),
      colorToU32(curB <= 1 ? PALETTE.crimson : PALETTE.border),
      Math.round(4 * sc)
    );
  }
  dl.addText(
    ammoLbl,
    _setV2(_waP0, lx0 + Math.round(7 * sc), curY + Math.max(2, Math.round((stripH - lineH) * 0.5))),
    colorToU32(curB <= 1 ? PALETTE.crimson : PALETTE.goldBright)
  );
  return curY + stripH + Math.round(6 * sc);
}

function _buildCoreStatusPills(c, snap, ghostAlpha) {
  _corePillsBuf.length = 0;
  if (c.showWeaponSet !== false) {
    _pushPooledPill(
      _corePillsBuf,
      _corePillPool,
      'weapon_set',
      snap.weaponSet === 2 ? 'WS II' : 'WS I',
      true,
      1,
      false,
      colorToU32(snap.weaponSet === 2 ? PALETTE.cyan : PALETTE.gold)
    );
  }
  if (snap.stealthOrReload) {
    _pushPooledPill(
      _corePillsBuf,
      _corePillPool,
      `arc_${snap.stealthOrReload.kind}`,
      `${snap.stealthOrReload.label} ${snap.stealthOrReload.text}`,
      true,
      snap.stealthOrReload.frac,
      false,
      _toneU32(snap.stealthOrReload.tone, PALETTE.violet),
      true
    );
  }
  if (c.showCharges && Array.isArray(snap.charges)) {
    const showInactive = !!c.showInactiveCharges;
    for (let i = 0; i < snap.charges.length; i++) {
      const ch = snap.charges[i];
      if (!ch.active && !showInactive && !ch.seenBefore) continue;
      if (!ch.active && ghostAlpha <= 0.1) continue;
      _pushPooledPill(
        _corePillsBuf,
        _corePillPool,
        ch.id,
        `${ch.short} ${ch.count}`,
        ch.active,
        ch.active ? Math.min(1, ch.timeLeft / Math.max(0.1, ch.totalTime)) : 0,
        ch.active && ch.timeLeft > 0 && ch.timeLeft < 2.0,
        colorToU32(ch.tone === 'info' ? PALETTE.cyan : ch.tone === 'ok' ? PALETTE.emerald : PALETTE.crimson)
      );
    }
    if (snap.rageCur > 0) {
      _pushPooledPill(
        _corePillsBuf,
        _corePillPool,
        'rage',
        `RAGE ${snap.rageCur}`,
        true,
        Math.min(1, snap.rageCur / Math.max(1, snap.rageMax)),
        false,
        colorToU32(PALETTE.amber)
      );
    }
  }
  if (c.showDeployed) {
    const tGroups = Array.isArray(snap.totemGroups) ? snap.totemGroups : _EMPTY_ARR;
    if (tGroups.length > 0) {
      const cap = Math.min(3, tGroups.length);
      for (let i = 0; i < cap; i++) {
        const tg = tGroups[i];
        if (!tg || !(tg.count > 0)) continue;
        const shortFam = String(tg.displayName || tg.id || 'TOTEM')
          .replace(_RX_H10, '')
          .trim()
          .slice(0, 10)
          .toUpperCase();
        _pushPooledPill(
          _corePillsBuf,
          _corePillPool,
          `totem_${tg.id || i}`,
          `${shortFam || 'TOTEM'} ${tg.count}`,
          true,
          1,
          false,
          colorToU32(PALETTE.violet)
        );
      }
    } else if (snap.deployedCount > 0) {
      _pushPooledPill(
        _corePillsBuf,
        _corePillPool,
        'deployed',
        `TOT/MIN ${snap.deployedCount}`,
        true,
        1,
        false,
        colorToU32(PALETTE.violet)
      );
    }
  }
  if (c.showWardRegen && snap.lifeExt && snap.lifeExt.wardMax > 0) {
    _pushPooledPill(
      _corePillsBuf,
      _corePillPool,
      'ward',
      `WARD ${snap.lifeExt.wardCur}/${snap.lifeExt.wardMax}`,
      snap.lifeExt.wardCur > 0,
      Math.max(0, Math.min(1, snap.lifeExt.wardCur / Math.max(1, snap.lifeExt.wardMax))),
      false,
      colorToU32(PALETTE.cyan)
    );
  }
  if (c.showXpRate && snap.xpPerHour > 0) {
    const xpProg = snap.xpProgress;
    const detail = xpProg
      ? xpProg.isMax
        ? ' (MAX)'
        : xpProg.etaText
          ? ` (${Math.round(xpProg.levelPct)}% | ${xpProg.etaText})`
          : ` (${Math.round(xpProg.levelPct)}%)`
      : '';
    _pushPooledPill(
      _corePillsBuf,
      _corePillPool,
      'xp_rate',
      `XP ${_formatRateShort(snap.xpPerHour)}${detail}`,
      true,
      xpProg ? Math.max(0.08, Math.min(1, xpProg.levelPct / 100)) : 1,
      false,
      colorToU32(PALETTE.emerald)
    );
  }
  return _corePillsBuf;
}

function _drawFlasksLayer(dl, flasks, anchorX, curY, wx, ww, lineH, sc, ghostAlpha) {
  const gap = Math.round(5 * sc);
  const availW = Math.max(120, ww - 16);
  const maxFw = Math.max(36, Math.floor((availW - Math.max(0, flasks.length - 1) * gap) / Math.max(1, flasks.length)));
  const fw = Math.min(Math.round(54 * sc), maxFw);
  const fh = Math.round(19 * sc);
  const rowW = flasks.length * fw + (flasks.length - 1) * gap;
  let fx = Math.max(wx + 8, Math.min(wx + ww - rowW - 8, anchorX - rowW * 0.5));
  const txtOffY = Math.max(1, Math.round((fh - lineH) * 0.5));

  for (let i = 0; i < flasks.length; i++) {
    const fl = flasks[i];
    const frac = fl.active
      ? Math.max(0, Math.min(1, fl.timeLeft / Math.max(0.1, fl.totalTime)))
      : fl.canUse
        ? 1.0
        : 0.2;
    const barCol = fl.active
      ? colorToU32(PALETTE.emerald)
      : fl.canUse
        ? lerpOklabU32(
            colorToU32(PALETTE.crimson),
            colorToU32(PALETTE.gold),
            Math.min(1, fl.charges / Math.max(1, fl.perUse * 2))
          )
        : colorToU32(PALETTE.crimson);
    const alpha = fl.active ? 0.96 : fl.canUse ? 0.72 : ghostAlpha;

    dl.addRectFilled(
      _setV2(_waP0, fx, curY),
      _setV2(_waP1, fx + fw, curY + fh),
      colorToU32(PALETTE.bgObsidian[0], PALETTE.bgObsidian[1], PALETTE.bgObsidian[2], 0.84 * alpha),
      Math.round(4 * sc)
    );
    dl.addRectFilled(
      _setV2(_waP0, fx + 2, curY + fh - 3),
      _setV2(_waP1, fx + 2 + (fw - 4) * frac, curY + fh - 1),
      withAlphaU32(barCol, alpha),
      1
    );
    if (typeof dl.addRect === 'function') {
      dl.addRect(
        _setV2(_waP0, fx, curY),
        _setV2(_waP1, fx + fw, curY + fh),
        withAlphaU32(barCol, 0.65 * alpha),
        Math.round(4 * sc)
      );
    }
    const slotTag = fl.isCharm ? `C${fl.charmIndex || Math.max(1, fl.slot - 1)}` : `F${fl.slot + 1}`;
    const lbl = fl.active
      ? `${fl.timeLeft.toFixed(1)}s`
      : fl.chargesKnown === false
        ? `${slotTag}:?`
        : `${slotTag}:${fl.charges}`;
    dl.addText(
      rawDrawText(lbl),
      _setV2(_waP0, fx + Math.round(5 * sc), curY + txtOffY),
      withAlphaU32(colorToU32(PALETTE.textPrimary), alpha)
    );
    fx += fw + gap;
  }
  return curY + fh + Math.round(6 * sc);
}

function _buildBuffAndCooldownPills(c, snap, ghostAlpha) {
  _buffCdPillsBuf.length = 0;
  if (c.showBuffTimers && Array.isArray(snap.watched)) {
    for (let i = 0; i < snap.watched.length && _buffCdPillsBuf.length < 8; i++) {
      const w = snap.watched[i];
      if (!w.active && ghostAlpha <= 0.1) continue;
      const warn = w.active && w.timeLeft > 0 && w.timeLeft < 2.0;
      const text =
        w.active && w.timeLeft > 0
          ? `${w.label.slice(0, 9)} ${w.timeLeft.toFixed(0)}s`
          : w.active && w.charges > 0
            ? `${w.label.slice(0, 9)} x${w.charges}`
            : w.label.slice(0, 12);
      const frac = w.active ? (w.timeLeft > 0 ? Math.max(0, Math.min(1, w.timeLeft / w.totalTime)) : 1) : 0;
      _pushPooledPill(
        _buffCdPillsBuf,
        _buffCdPillPool,
        `wb_${w.name}`,
        text,
        w.active,
        frac,
        warn,
        warn ? colorToU32(PALETTE.amber) : w.active ? colorToU32(PALETTE.gold) : colorToU32(PALETTE.border)
      );
    }
  }
  if (c.showCooldowns !== false && Array.isArray(snap.cooldowns)) {
    for (let i = 0; i < snap.cooldowns.length; i++) {
      const cd = snap.cooldowns[i];
      const useTag = cd.maxUses > 1 ? `(${cd.availableUses}/${cd.maxUses}) ` : '';
      const timeTag = cd.stalled ? 'HOLD' : `${cd.remaining.toFixed(1)}s`;
      _pushPooledPill(
        _buffCdPillsBuf,
        _buffCdPillPool,
        cd.id,
        `${cd.label} ${useTag}${timeTag}`,
        true,
        cd.frac,
        !cd.stalled && cd.remaining < 1.0,
        cd.stalled ? colorToU32(PALETTE.amber) : colorToU32(PALETTE.cyan),
        true
      );
    }
  }
  return _buffCdPillsBuf;
}

function _renderWeakAuraLayers(
  ImGuiObj,
  dl,
  c,
  snap,
  anchorX,
  startY,
  boundsPos,
  boundsSize,
  time,
  animPrefix = 'wa_p_',
  minScale = 0.75
) {
  const sc = _clampHudScale(c.hudScale, minScale);
  const rawGhost = Number(c.inactiveGhostAlpha);
  const ghostAlpha = Number.isFinite(rawGhost) ? Math.max(0.0, Math.min(0.8, rawGhost)) : 0.28;
  const wx = Number(boundsPos.x) || 0;
  const ww = Math.max(160, Number(boundsSize.x) || 1280);
  const lineH = typeof ImGuiObj?.getTextLineHeight === 'function' ? ImGuiObj.getTextLineHeight() : 14;
  let curY = startY;

  if (c.showCrossbowPips && snap.crossbow && snap.crossbow.loaded) {
    curY = _drawCrossbowLayer(ImGuiObj, dl, snap.crossbow.loaded, anchorX, curY, wx, ww, lineH, sc, time);
  }

  const corePills = _buildCoreStatusPills(c, snap, ghostAlpha);
  if (corePills.length > 0) {
    curY = _drawMeasuredPillRow(
      ImGuiObj,
      dl,
      anchorX,
      curY,
      corePills,
      time,
      ghostAlpha,
      boundsPos,
      boundsSize,
      sc,
      animPrefix
    );
  }

  _dynPillsBuf.length = 0;
  if (c.showExternalCapsules !== false && Array.isArray(snap.externalCapsules)) {
    for (let i = 0; i < snap.externalCapsules.length; i++) {
      const cap = snap.externalCapsules[i];
      _pushPooledPill(
        _dynPillsBuf,
        _dynPillPool,
        `ext_${cap.id}`,
        cap.value ? `${cap.label} ${cap.value}` : cap.label,
        true,
        cap.frac,
        !!cap.warn,
        _toneU32(cap.tone, PALETTE.gold)
      );
    }
  }
  if (c.showCustomRules !== false && Array.isArray(snap.customRuleResults)) {
    for (let i = 0; i < snap.customRuleResults.length; i++) {
      const rr = snap.customRuleResults[i];
      if (!rr.triggered && !rr.showWhenInactive) continue;
      _pushPooledPill(
        _dynPillsBuf,
        _dynPillPool,
        `cr_${rr.id}`,
        rr.text,
        rr.triggered,
        rr.frac,
        rr.warn,
        _toneU32(rr.tone, PALETTE.gold)
      );
    }
  }
  if (_dynPillsBuf.length > 0) {
    curY = _drawMeasuredPillRow(
      ImGuiObj,
      dl,
      anchorX,
      curY,
      _dynPillsBuf,
      time,
      ghostAlpha,
      boundsPos,
      boundsSize,
      sc,
      animPrefix
    );
  }

  if (c.showFlasks && Array.isArray(snap.flasks) && snap.flasks.length > 0) {
    curY = _drawFlasksLayer(dl, snap.flasks, anchorX, curY, wx, ww, lineH, sc, ghostAlpha);
  }

  const buffAndCdPills = _buildBuffAndCooldownPills(c, snap, ghostAlpha);
  if (buffAndCdPills.length > 0) {
    curY = _drawMeasuredPillRow(
      ImGuiObj,
      dl,
      anchorX,
      curY,
      buffAndCdPills,
      time,
      ghostAlpha,
      boundsPos,
      boundsSize,
      sc,
      animPrefix
    );
  }

  return curY;
}

export function renderWeakAuraPreview(ImGuiObj, dl, cfg = DEFAULT_WEAKAURA_CONFIG, origin = null, size = null) {
  if (!ImGuiObj || !dl || typeof dl.addRectFilled !== 'function' || typeof dl.addText !== 'function') return false;
  const c = cfg && typeof cfg === 'object' ? { ...DEFAULT_WEAKAURA_CONFIG, ...cfg } : DEFAULT_WEAKAURA_CONFIG;
  const orig = origin && Number.isFinite(origin.x) && Number.isFinite(origin.y) ? origin : { x: 0, y: 0 };
  const sz =
    size && Number.isFinite(size.x) && Number.isFinite(size.y)
      ? { x: Math.max(160, size.x), y: Math.max(96, size.y) }
      : { x: 380, y: 156 };
  const pMax = { x: orig.x + sz.x, y: orig.y + sz.y };
  const time = typeof ImGuiObj.getTime === 'function' ? ImGuiObj.getTime() : 1.25;

  dl.addRectFilled(orig, pMax, colorToU32(PALETTE.bgWell), 6);
  if (typeof dl.addLine === 'function') {
    const gridCol = colorToU32(PALETTE.borderSubtle[0], PALETTE.borderSubtle[1], PALETTE.borderSubtle[2], 0.25);
    dl.addLine({ x: orig.x + sz.x * 0.5, y: orig.y + 4 }, { x: orig.x + sz.x * 0.5, y: pMax.y - 4 }, gridCol, 1.0);
    dl.addLine({ x: orig.x + 4, y: orig.y + sz.y * 0.5 }, { x: pMax.x - 4, y: orig.y + sz.y * 0.5 }, gridCol, 1.0);
  }
  if (typeof dl.addRect === 'function') {
    dl.addRect(orig, pMax, colorToU32(PALETTE.border), 6);
  }

  const watchList =
    Array.isArray(c.watchedBuffs) && c.watchedBuffs.length > 0
      ? c.watchedBuffs.slice(0, 4)
      : ['arcane_surge', 'onslaught'];
  const watched = watchList.map((name, idx) => {
    const b = _findBuffInMap(_PREVIEW_MOCK_BUFF_MAP, name, _PREVIEW_MOCK_BUFF_MAP_LOW);
    return {
      name,
      label: _formatBuffDisplayLabel(name),
      active: Boolean(b || idx === 0),
      timeLeft: b ? b.timeLeft : idx === 0 ? 5.2 : 0,
      totalTime: b ? b.totalTime : 8,
      charges: b ? b.charges : 0,
    };
  });

  const mockSnap = {
    player: _PREVIEW_PLAYER,
    hpPct: 50,
    esPct: 50,
    manaPct: 50,
    spiritMax: 100,
    spiritCurrent: 40,
    spiritPct: 40,
    nearestBoss: { id: 99, name: 'Zarokh', dist: 42, freezePct: 72, primedForStun: true, staggerPct: 84 },
    playerFreezePct: 68,
    weaponSet: 2,
    charges: _PREVIEW_CHARGES,
    rageCur: 18,
    rageMax: 30,
    crossbow: { loaded: { name: 'Bolts', bolts: 1, maxBolts: 6 } },
    stealthOrReload: null,
    deployedCount: 2,
    flasks: _PREVIEW_FLASKS,
    cooldowns: _PREVIEW_COOLDOWNS,
    watched,
    lifeExt: { wardCur: 420, wardMax: 420 },
    xpPerHour: 14500000,
    xpProgress: { level: 92, isMax: false, levelPct: 48.2, xpToNext: 96000000, etaSec: 23834, etaText: '6h 37m' },
    externalCapsules: _PREVIEW_EXT_CAPSULES,
    buffMap: _PREVIEW_MOCK_BUFF_MAP,
    buffMapLow: _PREVIEW_MOCK_BUFF_MAP_LOW,
    customRuleResults: [],
  };

  if (c.showCustomRules !== false && Array.isArray(c.customRules) && c.customRules.length > 0) {
    for (let i = 0; i < c.customRules.length; i++) {
      const res = evaluateCustomRule(c.customRules[i], mockSnap);
      if (res) mockSnap.customRuleResults.push(res);
    }
  }

  const rawSc = _clampHudScale(c.hudScale);
  let estRows = 0;
  if (c.showCrossbowPips) estRows += 1;
  if (c.showWeaponSet !== false || c.showCharges || c.showDeployed || c.showWardRegen || c.showXpRate) {
    estRows += sz.x < 480 ? 2 : 1;
  }
  if (
    (c.showExternalCapsules !== false && mockSnap.externalCapsules.length > 0) ||
    (c.showCustomRules !== false && mockSnap.customRuleResults.some((r) => r.triggered || r.showWhenInactive))
  ) {
    estRows += 1;
  }
  if (c.showFlasks) estRows += 1;
  if (c.showBuffTimers || c.showCooldowns !== false) estRows += 1;
  const estBaseH = Math.max(27, estRows * 27);
  const fitSc = Math.min(rawSc, Math.max(0.62, (sz.y - 26) / estBaseH));
  const renderCfg = fitSc < rawSc - 0.02 ? { ...c, hudScale: fitSc } : c;

  const canClip = typeof dl.pushClipRect === 'function' && typeof dl.popClipRect === 'function';
  if (canClip) dl.pushClipRect({ x: orig.x + 2, y: orig.y + 2 }, { x: pMax.x - 2, y: pMax.y - 2 }, true);
  try {
    const tagText =
      fitSc < rawSc - 0.02
        ? `LIVE PREVIEW (${Math.round(rawSc * 100)}% | fit ${Math.round(fitSc * 100)}%)`
        : `LIVE PREVIEW (${Math.round(rawSc * 100)}%)`;
    const tag = rawDrawText(tagText);
    dl.addText(tag, { x: orig.x + 8, y: orig.y + 5 }, colorToU32(PALETTE.textMuted));
    _renderWeakAuraLayers(
      ImGuiObj,
      dl,
      renderCfg,
      mockSnap,
      orig.x + sz.x * 0.5,
      orig.y + 24,
      orig,
      sz,
      time,
      'wa_prev_',
      0.62
    );
  } finally {
    if (canClip) dl.popClipRect();
  }
  return true;
}

function _isHudPlayerDead(player) {
  if (!player) return true;
  if (player.isAlive === false || player.isDead === true) return true;
  return Number(player.healthMax) > 0 && Number(player.healthCurrent) <= 0;
}

function _projectWeakAuraWorldAnchor(player) {
  const rawPoe = POE2Cache.getRawPOE2?.();
  if (
    !rawPoe ||
    POE2Cache.inLoadingTransition ||
    !isInGameMemorySafe(rawPoe) ||
    !Number.isFinite(player?.worldX) ||
    !Number.isFinite(player?.worldY)
  ) {
    return null;
  }
  const baseZ = Number.isFinite(player?.worldZ) ? player.worldZ : 0;
  try {
    const hasMatrix =
      typeof POE2Cache.getVerifiedProjectionMatrix === 'function' && Boolean(POE2Cache.getVerifiedProjectionMatrix());
    const pt =
      hasMatrix && typeof POE2Cache.projectWorldToScreen === 'function'
        ? POE2Cache.projectWorldToScreen(player.worldX, player.worldY, baseZ + 120, _waProjScratch)
        : !hasMatrix && typeof rawPoe.worldToScreen === 'function'
          ? rawPoe.worldToScreen(player.worldX, player.worldY, baseZ + 120)
          : null;
    return pt && pt.visible !== false && Number.isFinite(pt.x) && Number.isFinite(pt.y) ? pt : null;
  } catch (_) {
    return null;
  }
}

export function renderWeakAuraHud(ImGuiObj, cfgOrSnap = DEFAULT_WEAKAURA_CONFIG, maybeCfg = undefined) {
  const hasExplicitSnap = Boolean(
    maybeCfg !== undefined ||
    (cfgOrSnap && typeof cfgOrSnap === 'object' && 'buffMap' in cfgOrSnap && 'player' in cfgOrSnap)
  );
  const c =
    hasExplicitSnap && maybeCfg && typeof maybeCfg === 'object'
      ? maybeCfg
      : !hasExplicitSnap && cfgOrSnap && typeof cfgOrSnap === 'object'
        ? cfgOrSnap
        : DEFAULT_WEAKAURA_CONFIG;
  if (!ImGuiObj || !c.enabled) return false;
  if (c.showWhenUiHidden === false && typeof Plugins !== 'undefined' && typeof Plugins.isUiVisible === 'function') {
    if (!Plugins.isUiVisible()) return false;
  }

  if (!hasExplicitSnap && POE2Cache.inLoadingTransition) return false;
  const snap = hasExplicitSnap ? cfgOrSnap : buildAuraSnapshot(c, _HUD_SNAP_OPTS);
  if (!snap) return false;
  if (c.hideInTownOrHideout && snap.isTown) return false;
  if (_isHudPlayerDead(snap.player)) return false;

  const dl = typeof ImGuiObj.getForegroundDrawList === 'function' ? ImGuiObj.getForegroundDrawList() : null;
  const vp = typeof ImGuiObj.getMainViewport === 'function' ? ImGuiObj.getMainViewport() : null;
  if (!dl || !vp || typeof dl.addRectFilled !== 'function' || typeof dl.addText !== 'function') return false;

  const workPos = vp.workPos || _FALLBACK_WORK_POS;
  const workSize = vp.workSize || _FALLBACK_WORK_SIZE;
  const wx = Number(workPos.x) || 0;
  const wy = Number(workPos.y) || 0;
  const ww = Math.max(320, Number(workSize.x) || 1280);
  const wh = Math.max(240, Number(workSize.y) || 720);
  const sc = _clampHudScale(c.hudScale);

  const rawOffX = Number(c.offsetX);
  const rawOffY = Number(c.offsetY);
  const offX = Number.isFinite(rawOffX) ? rawOffX : 0;
  const offY = Number.isFinite(rawOffY) ? rawOffY : 130;
  let anchorX = wx + ww * 0.5 + offX;
  let anchorY = wy + wh * 0.5 + offY;

  if (String(c.anchorMode || 'fixed_screen') === 'player_world') {
    const pt = _projectWeakAuraWorldAnchor(snap.player);
    if (pt) {
      anchorX = pt.x + offX;
      anchorY = pt.y + (Number.isFinite(rawOffY) ? rawOffY : 0);
    }
  }

  const reserveBottom = Math.round(146 * sc);
  anchorX = Math.max(wx + 80, Math.min(wx + ww - 80, anchorX));
  anchorY = Math.max(wy + 16, Math.min(Math.max(wy + 16, wy + wh - reserveBottom), anchorY));

  const time = typeof ImGuiObj.getTime === 'function' ? ImGuiObj.getTime() : Date.now() * 0.001;
  _renderWeakAuraLayers(ImGuiObj, dl, c, snap, anchorX, anchorY, workPos, workSize, time, 'wa_p_');
  return true;
}

export default {
  DEFAULT_WEAKAURA_CONFIG,
  CUSTOM_RULE_TYPES,
  RULE_TYPE_META,
  DEFAULT_CUSTOM_RULES,
  getRuleTypeLabel,
  formatRuleSummary,
  createCustomRule,
  evaluateCustomRule,
  setExternalCapsule,
  clearExternalCapsule,
  getExternalCapsules,
  resetWeakAuraCache,
  buildAuraSnapshot,
  copyLiveBuffsToClipboard,
  renderWeakAuraPreview,
  renderWeakAuraHud,
};
