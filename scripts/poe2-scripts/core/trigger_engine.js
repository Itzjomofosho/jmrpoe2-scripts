import {
  OFFSETS,
  ri32,
  isUserPtr,
  isInGameMemorySafe,
  readLifeReservations,
  readLifeWard,
  readFlaskCharges,
  readActorFreezeBuildup,
} from './offsets.js';
import { isInSekhemaTrial, getHonourState } from './sekhema_guard.js';
import { isInChaosTrial, readRuinStacksFromBuffs, MAX_RUIN_STACKS } from './chaos_trial_guard.js';
import { isNonMapArea } from '../generated/world_areas_db.js';
import { POE2_STAT_IDS } from '../generated/poe2_stat_ids.js';
import { deepClone } from './safe_store.js';
import { POE2Cache } from '../poe2_cache.js';
import { onSessionReset } from './unified_menu_host.js';

const _RX_H0 = /\bseething\b/i;
const _RX_H1 = /\b(?:panicked|cautious)\b/i;
const _RX_H2 = /\b(?:bubbling|simmering)\b/i;
const _RX_H3 = /[\s-]+/g;
const _RX_H4 = /[^a-z0-9]+/g;

export const FLASKS_INVENTORY_ID = 12;
export const BELT_SLOT_COUNT = 8;

export const FLASK_CHARGES_ON_KILL_BY_RARITY = Object.freeze([0.5, 2, 10, 40]);
export const CHARM_CHARGES_ON_KILL_BY_RARITY = Object.freeze([0.5, 1, 2.5, 10]);

export const CHARM_IMMUNITY_BUFF_MAP = Object.freeze({
  utility_charm_freeze_immunity: Object.freeze(['frozen']),
  utility_charm_chill_immunity: Object.freeze(['chilled']),
  utility_charm_bleeding_immunity: Object.freeze(['bleeding']),
  utility_charm_poison_immunity: Object.freeze(['poisoned']),
  utility_charm_ignite_immunity: Object.freeze(['ignited']),
  utility_charm_burning_immunity: Object.freeze(['ignited']),
  utility_charm_shock_immunity: Object.freeze(['shocked']),
  utility_charm_stun_immunity: Object.freeze(['stun', 'heavy_stun']),
  utility_charm_slow_immunity: Object.freeze(['slowed']),
  utility_charm_curse_immunity: Object.freeze(['cursed']),
});

export const CHARM_TRIGGER_IMPLICIT_MAP = Object.freeze({
  local_flask_use_on_affected_by_freeze: 'frozen',
  local_flask_use_on_affected_by_bleed: 'bleeding',
  local_flask_use_on_affected_by_poison: 'poisoned',
  local_flask_use_on_affected_by_ignite: 'ignited',
  local_flask_use_on_affected_by_shock: 'shocked',
  local_flask_use_on_stunned: 'stunned',
  local_flask_use_on_affected_by_slow: 'slowed',
  local_charm_trigger_when_cursed: 'cursed',
  local_flask_use_on_fire_damage_taken: 'fire_damage',
  local_flask_use_on_cold_damage_taken: 'cold_damage',
  local_flask_use_on_lightning_damage_taken: 'lightning_damage',
  local_flask_use_on_chaos_damage_taken: 'chaos_damage',
  local_flask_use_on_killing_rare_or_unique_enemy: 'killed_rare_or_unique',
});

const _NO_IMMUNITIES = Object.freeze([]);
const _NO_HONOUR = Object.freeze({ current: -1, max: -1, pct: -1, isLow: false, hasGhastlyScythe: false });

export function getActiveCharmImmunities(buffs) {
  if (!Array.isArray(buffs) || buffs.length === 0) return _NO_IMMUNITIES;
  let out = null;
  for (let i = 0; i < buffs.length; i++) {
    const b = buffs[i];
    if (!b) continue;
    const id = String(b.name || b.id || '')
      .trim()
      .toLowerCase();
    const list = CHARM_IMMUNITY_BUFF_MAP[id];
    if (!list) continue;
    if (!out) out = [];
    for (let j = 0; j < list.length; j++) {
      if (!out.includes(list[j])) out.push(list[j]);
    }
  }
  return out || _NO_IMMUNITIES;
}

export function hasCharmImmunityForAilment(buffs, ailment) {
  const want = String(ailment || '')
    .trim()
    .toLowerCase();
  if (!want || !Array.isArray(buffs) || buffs.length === 0) return false;
  for (let i = 0; i < buffs.length; i++) {
    const b = buffs[i];
    if (!b) continue;
    const id = String(b.name || b.id || '')
      .trim()
      .toLowerCase();
    const list = CHARM_IMMUNITY_BUFF_MAP[id];
    if (list && list.includes(want)) return true;
  }
  return false;
}

const BUFF_TYPE_FLASK = 4;
const IMMUNITY_OR_POSITIVE_BUFF_RX =
  /immune_to_|_immunity|immunity_|_prevention|^herald_|^charm_|^flask_effect_|^shrine_|_damage_buff$|^petrified_blood$|^unique_flask_|^(?!monster_)[a-z0-9_]+_aura$/i;
const CURSE_OR_MARK_RX = /(?:^|[/\\])curse_|(?:^|[/\\])mark_|_mark$/i;
const FREEZE_IMMUNITY_BUFF_RX =
  /freeze_immunity|freeze_prevention|utility_charm_freeze_immunity|flask_bonus_freeze_and_chill_immunity|immune_to_freez|cannot_be_frozen/i;

export const CANONICAL_SKILL_BUFF_IDS = Object.freeze({
  unboundavatar: 'ailment_bearer_buff',
  sigilofpower: 'circle_of_power_buff',
  circleofpower: 'circle_of_power_buff',
  essencedrain: 'siphon_damage',
  manatempest: 'mana_tempest_buff',
  chargedstaff: 'charged_staff_stack',
  whirlingslash: 'spear_sandstorm',
  freezingsalvo: 'skill_seals',
  mantraofdestruction: 'mantra_of_destruction',
  tempestbell: 'tempest_bell_active',
  wyverndevour: 'wyvern_devour_empowered',
  devour: 'wyvern_devour_empowered',
  parry: 'have_successfully_parried_recently',
  seismiccry: 'have_used_a_warcry_recently',
  ferociousroar: 'have_used_a_warcry_recently',
  fortifyingcry: 'have_used_a_warcry_recently',
  wolfarctichowl: 'wolf_warcry_buff',
  arctichowl: 'wolf_warcry_buff',
  shieldblock: 'have_blocked_with_active_block_recently',
  raiseshield: 'have_blocked_with_active_block_recently',
  resonatingshield: 'have_blocked_with_active_block_recently',
  runicreprieve: 'have_blocked_with_active_block_recently',
  barrage: 'empower_barrage_visual',
  encaseinjade: 'jade_armour_visual',
  wolflunarblessing: 'wolf_lunar_blessing',
  lunarblessing: 'wolf_lunar_blessing',
  demonform: 'demon_form_buff',
});

const WHOLE_ID_BUFF_EXACT_MAPS = Object.freeze({
  frozen: Object.freeze(['frozen', 'cold_damage_and_freeze', 'sanctum_frozen']),
  heavy_stun: Object.freeze(['stun_display_buff', 'was_just_heavy_stunned']),
  heavy_stunned: Object.freeze(['stun_display_buff', 'was_just_heavy_stunned']),
  stun_display_buff: Object.freeze(['stun_display_buff', 'was_just_heavy_stunned']),
  primed: Object.freeze(['primed', 'primed_for_stun', 'primed_for_heavy_stun']),
  primed_for_stun: Object.freeze(['primed', 'primed_for_stun', 'primed_for_heavy_stun']),
  primed_for_heavy_stun: Object.freeze(['primed', 'primed_for_stun', 'primed_for_heavy_stun']),
});

const SUBSTRING_BUFF_ALIAS_MAPS = Object.freeze({
  have_used_a_warcry_recently: Object.freeze([
    'have_used_a_warcry_recently',
    'display_num_empowered_attacks',
    'warcry_duration_tracker',
    'seismic_cry',
  ]),
  empower_barrage_visual: Object.freeze(['empower_barrage_visual', 'barrage']),
  wolf_lunar_blessing: Object.freeze(['wolf_lunar_blessing', 'lunar_blessing']),
  demon_form_buff: Object.freeze(['demon_form_buff', 'demon_form']),
});

const CHARM_FLASK_RX = /fourcharm|charm/i;
const LIFE_FLASK_RX = /lifeflask|life[\s_-]*flask|fourflasklife|flasklife/i;
const MANA_FLASK_RX = /manaflask|mana[\s_-]*flask|fourflaskmana|flaskmana/i;

const MANA_FLASK_BASE_RECOVERY = Object.freeze({
  fourflaskmana1: 50,
  'lesser mana flask': 50,
  fourflaskmana2: 70,
  'medium mana flask': 70,
  fourflaskmana3: 90,
  'greater mana flask': 90,
  fourflaskmana4: 110,
  'grand mana flask': 110,
  fourflaskmana5: 165,
  'giant mana flask': 165,
  fourflaskmana6: 165,
  'colossal mana flask': 165,
  fourflaskmana7: 185,
  'gargantuan mana flask': 185,
  fourflaskmana8: 285,
  'transcendent mana flask': 285,
  fourflaskmana9: 310,
  'ultimate mana flask': 310,
  fourflaskmanaunique1: 333,
  'anemic flask': 333,
});

const CAUSTIC_MANA_MOD_TIERS = Object.freeze({
  flaskextramanacostslife1: Object.freeze({ lifePct: 15, maxRoll: 68 }),
  flaskextramanacostslife2: Object.freeze({ lifePct: 15, maxRoll: 76 }),
  flaskextramanacostslife3_: Object.freeze({ lifePct: 15, maxRoll: 84 }),
  flaskextramanacostslife3: Object.freeze({ lifePct: 15, maxRoll: 84 }),
  flaskextramanacostslife4: Object.freeze({ lifePct: 15, maxRoll: 92 }),
  flaskextramanacostslife5_: Object.freeze({ lifePct: 15, maxRoll: 100 }),
  flaskextramanacostslife5: Object.freeze({ lifePct: 15, maxRoll: 100 }),
});

const SAPPING_LIFE_MOD_TIERS = Object.freeze({
  flaskextralifecostsmana1: Object.freeze({ manaPct: 15, maxRoll: 68 }),
  flaskextralifecostsmana2: Object.freeze({ manaPct: 15, maxRoll: 76 }),
  flaskextralifecostsmana3: Object.freeze({ manaPct: 15, maxRoll: 84 }),
  flaskextralifecostsmana4: Object.freeze({ manaPct: 15, maxRoll: 92 }),
  flaskextralifecostsmana5_: Object.freeze({ manaPct: 15, maxRoll: 100 }),
  flaskextralifecostsmana5: Object.freeze({ manaPct: 15, maxRoll: 100 }),
});

const LIFE_FLASK_BASE_RECOVERY = Object.freeze({
  fourflasklife1: 50,
  'lesser life flask': 50,
  fourflasklife2: 90,
  'medium life flask': 90,
  fourflasklife3: 150,
  'greater life flask': 150,
  fourflasklife4: 260,
  'grand life flask': 260,
  fourflasklife5: 340,
  'giant life flask': 340,
  fourflasklife6: 450,
  'colossal life flask': 450,
  fourflasklife7: 710,
  'gargantuan life flask': 710,
  fourflasklife8: 840,
  'transcendent life flask': 840,
  fourflasklife9: 920,
  'ultimate life flask': 920,
});

const CAUSTIC_MANA_TEXT_RX = /removes?\s+(\d+)%\s+of\s+mana\s+recover\w*\s+from\s+life/i;
const CAUSTIC_MANA_STAT_RX = /local_flask_removes_%_of_mana_recovery_from_life_on_use/i;
const LIFE_FLASK_MANA_COST_TEXT_RX = /removes?\s+(\d+)%\s+of\s+life\s+recover\w*\s+from\s+mana/i;
const LIFE_FLASK_MANA_COST_STAT_RX = /local_flask_removes_%_of_life_recovery_from_mana_on_use/i;
const FLASK_CHARGES_USED_STAT_RX = /local_charges_used_\+%|flaskchargesused/i;
const FLASK_CHARGES_USED_TEXT_RX = /(\d+)%\s+(increased|reduced)\s+charges\s+used/i;
const FLASK_RECOVERY_INC_RX = /(\d+)%\s+increased\s+amount\s+recovered/i;

export function extractLocalChargesUsedPct(item, modsInfo = null) {
  const entries = collectFlaskModEntries(item, modsInfo);
  let pct = 0;
  for (let i = 0; i < entries.length; i++) {
    const m = entries[i];
    const idRaw = typeof m === 'string' ? m : String(m.name || m.id || '');
    const txtRaw = typeof m === 'string' ? m : String(m.displayName || m.text || m.rawName || '');
    const tm = FLASK_CHARGES_USED_TEXT_RX.exec(txtRaw);
    if (tm) {
      const mag = parseInt(tm[1], 10) || 0;
      pct += tm[2].toLowerCase() === 'reduced' ? -mag : mag;
      continue;
    }
    if (FLASK_CHARGES_USED_STAT_RX.test(idRaw) || FLASK_CHARGES_USED_STAT_RX.test(txtRaw)) {
      const vals = typeof m === 'object' && m !== null && Array.isArray(m.statValues) ? m.statValues : null;
      const v =
        vals && vals.length > 0
          ? Number(vals[0])
          : typeof m === 'object' && m !== null
            ? Number(m.value0 ?? m.value ?? NaN)
            : NaN;
      if (Number.isFinite(v)) pct += v;
    }
  }
  return pct;
}

export function computeEffectiveFlaskPerUse(basePerUse, localPct = 0, playerPct = 0, noCharges = false) {
  if (noCharges) return 0;
  const base = Number(basePerUse);
  if (!Number.isFinite(base) || base <= 0) return 0;
  const loc = Number.isFinite(Number(localPct)) ? Number(localPct) : 0;
  const ply = Number.isFinite(Number(playerPct)) ? Number(playerPct) : 0;
  return Math.max(1, Math.floor((base * Math.max(0, 100 + loc + ply)) / 100));
}

export const INSTANT_FLASK_DELAY_MS = 50;
export const CRITICAL_LIFE_FLASK_INTERVAL_MS = 450;
export const EMERGENCY_RESIP_DELAY_MS = 600;
const FLASK_INSTANT_FULL_RX = /local_flask_recovers_instantly|flaskfullinstantrecovery|seething|instant\s+recovery/i;
const FLASK_INSTANT_LOW_LIFE_RX =
  /when\s+on\s+low\s+(?:life|mana).*instant|instant.*when\s+on\s+low\s+(?:life|mana)|flaskinstantrecoveryonlow(?:life|mana)|panicked|cautious/i;
const FLASK_INSTANT_PARTIAL_RX =
  /local_flask_recovery_amount_%_to_recover_instantly|flaskpartialinstantrecovery|bubbling|simmering|(\d+)%\s+of\s+recovery\s+applied\s+instantly/i;

export function classifyFlaskRecoveryMode(item, modsInfo = null) {
  let instant = false;
  let partialInstant = false;
  let allowLowLifeInstant = false;
  const entries = collectFlaskModEntries(item, modsInfo);
  for (let i = 0; i < entries.length; i++) {
    const m = entries[i];
    const raw =
      typeof m === 'string' ? m : `${m.name || m.id || ''} ${m.displayName || m.text || m.rawName || ''}`.trim();
    if (!raw) continue;
    if (FLASK_INSTANT_LOW_LIFE_RX.test(raw)) {
      allowLowLifeInstant = true;
      continue;
    }
    if (FLASK_INSTANT_FULL_RX.test(raw)) {
      instant = true;
      continue;
    }
    const pm = FLASK_INSTANT_PARTIAL_RX.exec(raw);
    if (pm) {
      const pct = pm[1] ? parseInt(pm[1], 10) : Number(typeof m === 'object' ? m.value0 : 50);
      if (Number.isFinite(pct) && pct >= 100) instant = true;
      else partialInstant = true;
    }
  }
  const nameProbe = `${item?.name || ''} ${item?.baseName || ''}`;
  if (!instant && _RX_H0.test(nameProbe)) instant = true;
  if (!allowLowLifeInstant && _RX_H1.test(nameProbe)) allowLowLifeInstant = true;
  if (!instant && !partialInstant && _RX_H2.test(nameProbe)) partialInstant = true;
  return { instant, partialInstant, allowLowLifeInstant };
}

export function computeFlaskRttJitterMs(latencyMs) {
  const rtt = Number(latencyMs);
  if (!Number.isFinite(rtt) || rtt <= 0) return 0;
  return Math.min(400, Math.round(rtt + 60));
}

function resolveObsLowLifePct(obs) {
  const custom = Number(obs?.lowLifeThresholdPct);
  return Number.isFinite(custom) && custom > 0 && custom < 100 ? custom : 35;
}

function resolveLifeFlaskVitalCurrent(obs) {
  return obs?.hasEternalYouth === true ? Number(obs?.esCurrent) : Number(obs?.hpCurrent);
}

export function isLifeFlaskEffectivelyInstant(obs) {
  if (!obs) return false;
  if (obs.lifeFlaskInstant === true) return true;
  if (obs.lifeFlaskLowLifeInstant === true) {
    const llPct = resolveObsLowLifePct(obs);
    if (Number.isFinite(obs.hpMax) && obs.hpMax > 0 && Number.isFinite(obs.hpCurrent)) {
      return obs.hpCurrent <= obs.hpMax * (llPct / 100);
    }
    if (Number.isFinite(obs.hpPct)) {
      return obs.hpPct <= llPct;
    }
  }
  return false;
}

export function isManaFlaskEffectivelyInstant(obs) {
  if (!obs) return false;
  if (obs.manaFlaskInstant === true) return true;
  if (obs.manaFlaskLowManaInstant === true) {
    const lmPct = resolveObsLowLifePct(obs);
    if (Number.isFinite(obs.manaMax) && obs.manaMax > 0 && Number.isFinite(obs.manaCurrent)) {
      return obs.manaCurrent <= obs.manaMax * (lmPct / 100);
    }
    if (Number.isFinite(obs.manaPct)) {
      return obs.manaPct <= lmPct;
    }
  }
  return false;
}

export function getLifeFlaskWasteBlockReason(obs) {
  if (!obs) return '';
  const hasEy = obs.hasEternalYouth === true;
  if (obs.lifeFlaskRecoveryBlocked === true && !hasEy) {
    return 'life_flasks_blocked_by_stat';
  }
  const vitalPct = hasEy ? Number(obs.esPct) : Number(obs.hpPct);
  const capPct = Number(obs.recoveryCapPct);
  if (Number.isFinite(capPct) && capPct > 0 && capPct < 100 && Number.isFinite(vitalPct) && vitalPct >= capPct - 0.5) {
    return `recovery_cap_${Math.round(capPct)}pct`;
  }
  const buffs = Array.isArray(obs.buffs) ? obs.buffs : null;
  if (!buffs || buffs.length === 0) return '';
  for (let i = 0; i < buffs.length; i++) {
    const b = buffs[i];
    if (!b) continue;
    const id = String(b.name || b.id || '')
      .trim()
      .toLowerCase();
    if (!id) continue;
    if (id === 'unable_to_recover') return 'unable_to_recover';
    if (!hasEy && id === 'cannot_recover_life') return 'cannot_recover_life';
    if (id === 'monster_aura_executioner' && Number.isFinite(vitalPct) && vitalPct >= 49.5) {
      return 'executioner_aura_50pct_cap';
    }
  }
  return '';
}

export function resolveEmergencyLifeFlaskCooldownMs(baseCdMs, obs, vitalDroppedSinceSip) {
  const base = Math.max(0, Number(baseCdMs) || 350);
  if (obs?.lifeFlaskInstant === true) return Math.min(base, INSTANT_FLASK_DELAY_MS);
  if (obs?.lifeFlaskLowLifeInstant === true) {
    const llFrac = resolveObsLowLifePct(obs) / 100;
    const hasLiveHp = Number.isFinite(obs.hpMax) && obs.hpMax > 0 && Number.isFinite(obs.hpCurrent);
    if (hasLiveHp) {
      if (obs.hpCurrent <= obs.hpMax * llFrac) {
        return Math.min(base, INSTANT_FLASK_DELAY_MS);
      }
      return obs.lifeFlaskActive === true && !vitalDroppedSinceSip ? Math.max(base, EMERGENCY_RESIP_DELAY_MS) : base;
    }
    return vitalDroppedSinceSip ? Math.min(base, INSTANT_FLASK_DELAY_MS) : Math.max(base, EMERGENCY_RESIP_DELAY_MS);
  }
  if (obs?.lifeFlaskPartialInstant === true) {
    return vitalDroppedSinceSip
      ? Math.min(Math.max(base, CRITICAL_LIFE_FLASK_INTERVAL_MS), EMERGENCY_RESIP_DELAY_MS)
      : Math.max(base, EMERGENCY_RESIP_DELAY_MS);
  }
  if (obs?.lifeFlaskActive === true && !vitalDroppedSinceSip) {
    return Math.max(base, EMERGENCY_RESIP_DELAY_MS);
  }
  return base;
}

const _flaskLifeCostCache = new Map();
const _flaskModMetaCache = new Map();
let _flaskLifeCostApi = null;

const LIFE_FLASK_AILMENT_IDS = new Set([
  'life_flask',
  'ailment_bleed_flask',
  'ailment_poison_flask',
  'ailment_freeze_flask',
  'ailment_curse_flask',
]);

const EXIT_ACTION_IDS = new Set(['exit_char_select', 'exit_to_char_select']);

export const STATUS_EFFECT_GROUPS = Object.freeze({
  bleeding: Object.freeze([
    'bleeding',
    'bleeding_stack',
    'bleeding_moving',
    'physical_damage_and_bleed',
    'ruptured_bleeding',
    'puncture',
    'puncture_moving',
  ]),
  corrupted_blood: Object.freeze(['corrupted_blood', 'corrupted_blood_rain']),
  bleeding_or_corruption: Object.freeze([
    'bleeding',
    'bleeding_stack',
    'bleeding_moving',
    'physical_damage_and_bleed',
    'ruptured_bleeding',
    'puncture',
    'puncture_moving',
    'corrupted_blood',
    'corrupted_blood_rain',
  ]),
  poisoned: Object.freeze([
    'poison',
    'stacking_poison',
    'gas_cloud_poison',
    'viper_strike_orb',
    'ground_desecration',
    'caustic_cloud',
    'poison_cloud',
    'chaos_bond_in_beam',
  ]),
  frozen: Object.freeze(['frozen', 'cold_damage_and_freeze', 'sanctum_frozen']),
  chilled: Object.freeze([
    'chilled',
    'additional_chill',
    'chilled_ground',
    'ground_ice_chill',
    'chilling_bond_in_beam',
    'yugul_pool_chilled',
  ]),
  burning: Object.freeze([
    'ignited',
    'additional_ignite',
    'ignited_ground',
    'ground_fire_burn',
    'searing_bond_in_beam',
    'fire_damage_and_ignite',
  ]),
  shocked: Object.freeze([
    'shocked',
    'additional_shock',
    'shocked_ground',
    'ground_lightning_shock',
    'lightning_damage_and_shock',
    'seawitch_lightning_beam',
  ]),
  exposed: Object.freeze(['exposed', 'fire_exposure', 'cold_exposure', 'lightning_exposure']),
  no_recovery: Object.freeze(['unable_to_recover']),
  electrocuted: Object.freeze(['electrocute_display_buff']),
  stunned: Object.freeze(['stun_display_buff', 'dazed']),
  pinned: Object.freeze(['pinned', 'pinned_rain_of_arrows', 'trap_pinned']),
  petrified: Object.freeze(['petrified']),
  cursed: Object.freeze([
    'curse_temporal_chains',
    'curse_elemental_weakness',
    'curse_cold_weakness',
    'curse_lightning_weakness',
    'curse_fire_weakness',
    'curse_chaos_weakness',
    'curse_enfeeble',
    'curse_vulnerability',
    'curse_despair',
    'curse_punishment',
    'curse_newpunishment',
    'curse_flammability',
    'curse_frostbite',
    'curse_conductivity',
    'mark_sniper',
    'mark_assassin',
    'mark_warlord',
    'mark_poacher',
    'mark_alchemist',
    'mark_bloodhound',
    'freezing_mark',
  ]),
});

export const STATUS_GROUP_ALIASES = Object.freeze({
  bleed: 'bleeding',
  cb: 'corrupted_blood',
  corrupting_blood: 'corrupted_blood',
  poison: 'poisoned',
  freeze: 'frozen',
  chill: 'chilled',
  ignited: 'burning',
  ignite: 'burning',
  burn: 'burning',
  shock: 'shocked',
  exposure: 'exposed',
  electrocute: 'electrocuted',
  stun: 'stunned',
  pin: 'pinned',
  petrify: 'petrified',
  curse: 'cursed',
});

function resolveApi(poe2Api) {
  if (poe2Api && typeof poe2Api === 'object') return poe2Api;
  if (POE2Cache && typeof POE2Cache.getRawPOE2 === 'function') {
    return POE2Cache.getRawPOE2();
  }
  return null;
}

function normalizeGroupName(name) {
  const raw = String(name || '')
    .trim()
    .toLowerCase()
    .replace(_RX_H3, '_');
  if (!raw) return '';
  if (Object.prototype.hasOwnProperty.call(STATUS_GROUP_ALIASES, raw)) {
    return STATUS_GROUP_ALIASES[raw];
  }
  return raw;
}

function isTokenBoundaryChar(ch) {
  return !ch || ch === '/' || ch === '\\' || ch === '_' || ch === '-' || ch === ' ';
}

function buffMatchesToken(buffName, token, strictBoundary = false) {
  const b = String(buffName || '')
    .toLowerCase()
    .trim();
  const t = String(token || '')
    .toLowerCase()
    .trim();
  if (!b || !t) return false;
  if (b === t) return true;
  if (b.endsWith(`/${t}`) || b.endsWith(`\\${t}`)) return true;
  if (!strictBoundary) return b.includes(t);
  let pos = b.indexOf(t);
  while (pos >= 0) {
    const before = pos > 0 ? b.charAt(pos - 1) : '';
    const after = pos + t.length < b.length ? b.charAt(pos + t.length) : '';
    if (isTokenBoundaryChar(before) && isTokenBoundaryChar(after)) {
      return true;
    }
    pos = b.indexOf(t, pos + 1);
  }
  return false;
}

function buffMatchesExactId(buffName, exactId) {
  const b = String(buffName || '')
    .toLowerCase()
    .trim();
  const t = String(exactId || '')
    .toLowerCase()
    .trim();
  if (!b || !t) return false;
  return b === t || b.endsWith(`/${t}`) || b.endsWith(`\\${t}`);
}

export function resolveCanonicalSkillBuffId(skillOrAlias) {
  const compact = String(skillOrAlias || '')
    .trim()
    .toLowerCase()
    .replace(_RX_H4, '');
  if (!compact) return '';
  return Object.prototype.hasOwnProperty.call(CANONICAL_SKILL_BUFF_IDS, compact)
    ? CANONICAL_SKILL_BUFF_IDS[compact]
    : '';
}

const FREEZE_IMMUNITY_STATS = Object.freeze([
  Object.freeze({ name: 'cannot_be_frozen', fallbackId: POE2_STAT_IDS.CANNOT_BE_FROZEN }),
  Object.freeze({ name: 'base_cannot_be_frozen', fallbackId: POE2_STAT_IDS.BASE_CANNOT_BE_FROZEN }),
  Object.freeze({ name: 'unaffected_by_freeze', fallbackId: POE2_STAT_IDS.UNAFFECTED_BY_FREEZE }),
  Object.freeze({ name: 'virtual_unaffected_by_freeze', fallbackId: POE2_STAT_IDS.VIRTUAL_UNAFFECTED_BY_FREEZE }),
  Object.freeze({
    name: 'base_cannot_be_chilled_or_frozen',
    fallbackId: POE2_STAT_IDS.BASE_CANNOT_BE_CHILLED_OR_FROZEN,
  }),
]);

function lookupPlayerStatInCollection(col, statId) {
  if (!col) return null;
  if (col instanceof Map) {
    if (!col.has(statId)) return null;
    const v = Number(col.get(statId));
    return Number.isFinite(v) ? v : null;
  }
  if (Array.isArray(col)) {
    for (let i = 0; i < col.length; i++) {
      const e = col[i];
      if (!e) continue;
      if (Number(e.key ?? e.statId ?? e.id) === statId) {
        const v = Number(e.value);
        return Number.isFinite(v) ? v : null;
      }
    }
    return null;
  }
  if (typeof col === 'object') {
    const keyStr = String(statId);
    if (!Object.prototype.hasOwnProperty.call(col, statId) && !Object.prototype.hasOwnProperty.call(col, keyStr)) {
      return null;
    }
    const raw = col[statId] ?? col[keyStr];
    if (raw !== undefined && raw !== null) {
      const v = Number(raw);
      return Number.isFinite(v) ? v : null;
    }
  }
  return null;
}

function isNonEmptyStatCollection(col) {
  if (!col || typeof col !== 'object') return false;
  if (col instanceof Map) return col.size > 0;
  for (const k in col) {
    if (Object.prototype.hasOwnProperty.call(col, k)) return true;
  }
  return false;
}

const LIFE_FLASK_INSTANT_STATS = Object.freeze([
  Object.freeze({ name: 'life_flask_recovery_is_instant', fallbackId: 19786 }),
  Object.freeze({ name: 'virtual_life_flask_recovery_is_instant', fallbackId: 19828 }),
]);
const LIFE_FLASK_LOW_LIFE_INSTANT_STATS = Object.freeze([
  Object.freeze({ name: 'life_flask_recovery_is_instant_while_on_low_life', fallbackId: 19830 }),
]);
const MANA_FLASK_INSTANT_STATS = Object.freeze([
  Object.freeze({ name: 'virtual_mana_flask_recovery_is_instant', fallbackId: 19829 }),
]);
const MANA_FLASK_LOW_MANA_INSTANT_STATS = Object.freeze([
  Object.freeze({ name: 'mana_flask_recovery_is_instant_while_on_low_mana', fallbackId: 19831 }),
]);
const LIFE_FLASK_NO_RECOVERY_STATS = Object.freeze([
  Object.freeze({ name: 'base_life_flasks_do_not_recover_life', fallbackId: 19989 }),
  Object.freeze({ name: 'life_flasks_do_not_recover_life', fallbackId: 19333 }),
  Object.freeze({ name: 'cannot_recover_life', fallbackId: 1881 }),
]);
const RECOVERY_CAP_PCT_STATS = Object.freeze([
  Object.freeze({ name: 'cannot_recover_life_or_energy_shield_above_%', fallbackId: 14816 }),
]);
const LOW_LIFE_THRESHOLD_OVERRIDE_STATS = Object.freeze([
  Object.freeze({ name: 'low_life_threshold_%_override', fallbackId: 17045 }),
]);
const LOW_LIFE_THRESHOLD_PCT_STATS = Object.freeze([
  Object.freeze({ name: 'low_life_threshold_%', fallbackId: 17050 }),
]);
const ETERNAL_YOUTH_STATS = Object.freeze([
  Object.freeze({ name: 'keystone_eternal_youth', fallbackId: 9016 }),
  Object.freeze({ name: 'life_flasks_recover_energy_shield', fallbackId: 9244 }),
]);
const ELDRITCH_BATTERY_STATS = Object.freeze([Object.freeze({ name: 'keystone_eldritch_battery', fallbackId: 5224 })]);
const MIND_OVER_MATTER_STATS = Object.freeze([
  Object.freeze({ name: 'virtual_keystone_mind_over_matter', fallbackId: 7937 }),
]);
const FLASK_CHARGES_USED_STATS = Object.freeze([Object.freeze({ name: 'flask_charges_used_+%', fallbackId: 762 })]);
const MANA_FLASK_CHARGES_USED_STATS = Object.freeze([
  Object.freeze({ name: 'flask_mana_charges_used_+%', fallbackId: 9586 }),
]);
const CHARM_CHARGES_USED_STATS = Object.freeze([Object.freeze({ name: 'charm_charges_used_+%', fallbackId: 20284 })]);
const CHARMS_NO_CHARGES_STATS = Object.freeze([Object.freeze({ name: 'charms_use_no_charges', fallbackId: 20895 })]);
const FLASK_BOTH_RECOVERY_STATS = Object.freeze([
  Object.freeze({ name: 'flask_life_and_mana_to_recover_+%', fallbackId: 10940 }),
]);
const FLASK_LIFE_RECOVERY_STATS = Object.freeze([Object.freeze({ name: 'flask_life_to_recover_+%', fallbackId: 387 })]);
const FLASK_MANA_RECOVERY_STATS = Object.freeze([Object.freeze({ name: 'flask_mana_to_recover_+%', fallbackId: 388 })]);

function lookupSingleStatIdForPlayer(player, id, useLiveStatMapFastPath, liveStatMap) {
  if (useLiveStatMapFastPath) {
    return lookupPlayerStatInCollection(liveStatMap, id);
  }
  const fromItems = lookupPlayerStatInCollection(player.statsFromItems, id);
  const fromBuffs = lookupPlayerStatInCollection(player.statsFromBuffs, id);
  if (fromItems !== null || fromBuffs !== null) {
    return (fromItems ?? 0) + (fromBuffs ?? 0);
  }
  return lookupPlayerStatInCollection(player.stats, id) ?? lookupPlayerStatInCollection(liveStatMap, id);
}

const _statLookupCtx = { resolvedCache: null, liveStatMap: null, useLiveStatMapFastPath: false };

function resolveStatLookupContext(player, cacheApi) {
  const resolvedCache = cacheApi || POE2Cache;
  let liveStatMap = null;
  let useLiveStatMapFastPath = false;
  if (resolvedCache && typeof resolvedCache.getStatMap === 'function') {
    const livePl = typeof resolvedCache.getLocalPlayer === 'function' ? resolvedCache.getLocalPlayer() : null;
    if (!livePl || player === livePl || (player.address && player.address === livePl.address)) {
      liveStatMap = resolvedCache.getStatMap();
      if (livePl && player === livePl && isNonEmptyStatCollection(liveStatMap)) {
        useLiveStatMapFastPath = true;
      }
    }
  }
  const ctx = _statLookupCtx;
  ctx.resolvedCache = resolvedCache;
  ctx.liveStatMap = liveStatMap;
  ctx.useLiveStatMapFastPath = useLiveStatMapFastPath;
  return ctx;
}

function readSingleStatDefValue(player, def, resolvedCache, useLiveStatMapFastPath, liveStatMap) {
  const { name, fallbackId } = def;
  const liveId =
    resolvedCache && typeof resolvedCache.resolveStatId === 'function'
      ? resolvedCache.resolveStatId(name, fallbackId)
      : fallbackId;
  const vLive = lookupSingleStatIdForPlayer(player, liveId, useLiveStatMapFastPath, liveStatMap);
  if (vLive !== null) return vLive;
  if (liveId !== fallbackId) {
    return lookupSingleStatIdForPlayer(player, fallbackId, useLiveStatMapFastPath, liveStatMap);
  }
  return null;
}

function readPlayerStatSum(player, cacheApi, statDefs) {
  if (!player || typeof player !== 'object' || Array.isArray(player)) return 0;
  const { resolvedCache, liveStatMap, useLiveStatMapFastPath } = resolveStatLookupContext(player, cacheApi);
  let sum = 0;
  for (let i = 0; i < statDefs.length; i++) {
    const found = readSingleStatDefValue(player, statDefs[i], resolvedCache, useLiveStatMapFastPath, liveStatMap);
    if (found !== null) sum += found;
  }
  return sum;
}

function hasAnyPositivePlayerStat(player, cacheApi, statDefs) {
  if (!player || typeof player !== 'object' || Array.isArray(player)) return false;
  const { resolvedCache, liveStatMap, useLiveStatMapFastPath } = resolveStatLookupContext(player, cacheApi);
  for (let i = 0; i < statDefs.length; i++) {
    const found = readSingleStatDefValue(player, statDefs[i], resolvedCache, useLiveStatMapFastPath, liveStatMap);
    if (found !== null && found > 0) return true;
  }
  return false;
}

export function isPlayerCiEbMom(player, cacheApi = POE2Cache) {
  if (!player || typeof player !== 'object') return false;
  if (Number(player.healthMax) !== 1 || Number(player.esMax) > 0 || !(Number(player.manaMax) > 0)) {
    return false;
  }
  return (
    hasAnyPositivePlayerStat(player, cacheApi, ELDRITCH_BATTERY_STATS) &&
    hasAnyPositivePlayerStat(player, cacheApi, MIND_OVER_MATTER_STATS)
  );
}

export function hasFreezeImmunityStat(player, cacheApi = POE2Cache) {
  return hasAnyPositivePlayerStat(player, cacheApi, FREEZE_IMMUNITY_STATS);
}

export function hasFreezeImmunityBuff(buffs) {
  if (!Array.isArray(buffs) || buffs.length === 0) return false;
  for (let i = 0; i < buffs.length; i++) {
    const entry = buffs[i];
    const raw = typeof entry === 'string' ? entry : entry?.name;
    if (raw && FREEZE_IMMUNITY_BUFF_RX.test(String(raw))) return true;
  }
  return false;
}

export function isPlayerFrozenEffective(playerOrBuffs, cacheApi = POE2Cache) {
  const isPlayerObj = Boolean(playerOrBuffs && typeof playerOrBuffs === 'object' && !Array.isArray(playerOrBuffs));
  if (isPlayerObj && hasFreezeImmunityStat(playerOrBuffs, cacheApi)) return false;
  const buffs = Array.isArray(playerOrBuffs)
    ? playerOrBuffs
    : Array.isArray(playerOrBuffs?.buffs)
      ? playerOrBuffs.buffs
      : [];
  if (buffs.length === 0 || hasFreezeImmunityBuff(buffs)) return false;
  return matchesBuffCondition(buffs, 'frozen');
}

export function matchesBuffCondition(buffs, needleRaw) {
  if (!Array.isArray(buffs) || buffs.length === 0) return false;
  const trimmed = String(needleRaw || '')
    .trim()
    .toLowerCase();
  if (!trimmed) return false;
  const norm = trimmed.replace(_RX_H3, '_');

  const exactList = Object.prototype.hasOwnProperty.call(WHOLE_ID_BUFF_EXACT_MAPS, norm)
    ? WHOLE_ID_BUFF_EXACT_MAPS[norm]
    : null;
  if (exactList) {
    for (let i = 0; i < buffs.length; i++) {
      const entry = buffs[i];
      const isObj = entry !== null && typeof entry === 'object';
      if (isObj && entry.buffType === BUFF_TYPE_FLASK) continue;
      const raw = typeof entry === 'string' ? entry : entry?.name;
      if (!raw) continue;
      const lower = String(raw).toLowerCase();
      if (IMMUNITY_OR_POSITIVE_BUFF_RX.test(lower)) continue;
      for (let j = 0; j < exactList.length; j++) {
        if (buffMatchesExactId(lower, exactList[j])) return true;
      }
    }
    return false;
  }

  const canonical = resolveCanonicalSkillBuffId(trimmed);
  const subKey = canonical || norm;
  const expanded = Object.prototype.hasOwnProperty.call(SUBSTRING_BUFF_ALIAS_MAPS, subKey)
    ? SUBSTRING_BUFF_ALIAS_MAPS[subKey]
    : canonical
      ? [canonical, trimmed]
      : [trimmed];

  for (let i = 0; i < buffs.length; i++) {
    const entry = buffs[i];
    const raw = typeof entry === 'string' ? entry : entry?.name;
    if (!raw) continue;
    const lower = String(raw).toLowerCase();
    for (let j = 0; j < expanded.length; j++) {
      if (buffMatchesToken(lower, expanded[j], false)) return true;
    }
  }
  return false;
}

export function hasAilmentGroup(buffs, groupOrBuff, playerOrObs = null) {
  if (!Array.isArray(buffs) || buffs.length === 0) return false;
  const key = normalizeGroupName(groupOrBuff);
  if (!key) return false;

  if (key === 'ruin' || key === 'chaos_ruin') {
    return readRuinStacksFromBuffs(buffs) > 0;
  }

  if (key === 'frozen') {
    if (playerOrObs && playerOrObs.freezeImmune === true) return false;
    return isPlayerFrozenEffective(
      playerOrObs?.player ||
        (playerOrObs && !Array.isArray(playerOrObs) && Array.isArray(playerOrObs.buffs) ? playerOrObs : buffs)
    );
  }

  const groupIds = Object.prototype.hasOwnProperty.call(STATUS_EFFECT_GROUPS, key) ? STATUS_EFFECT_GROUPS[key] : null;
  if (!groupIds) {
    return matchesBuffCondition(buffs, groupOrBuff);
  }
  for (let i = 0; i < buffs.length; i++) {
    const entry = buffs[i];
    const isObj = entry !== null && typeof entry === 'object';
    const raw = typeof entry === 'string' ? entry : entry?.name;
    if (!raw) continue;
    const lower = String(raw).toLowerCase();

    if (isObj && entry.buffType === BUFF_TYPE_FLASK) continue;
    if (IMMUNITY_OR_POSITIVE_BUFF_RX.test(lower)) continue;

    if (key === 'cursed') {
      if (isObj && entry.buffType === 5) return true;
      if (CURSE_OR_MARK_RX.test(lower)) return true;
    }
    for (let j = 0; j < groupIds.length; j++) {
      if (buffMatchesToken(lower, groupIds[j], true)) return true;
    }
  }
  return false;
}

function compareOp(actual, op, target) {
  if (!Number.isFinite(actual) || !Number.isFinite(target)) return false;
  switch (op) {
    case '<':
      return actual < target;
    case '<=':
      return actual <= target;
    case '>':
      return actual > target;
    case '>=':
      return actual >= target;
    case '==':
      return Math.abs(actual - target) < 0.001;
    case '!=':
      return Math.abs(actual - target) >= 0.001;
    default:
      return actual < target;
  }
}

let _beltCacheFrame = -1;
let _beltCacheApi = null;
let _beltCacheResult = null;
const _lastKnownFlaskCharges = new Map();
const _beltStaticKindCache = new Map();
let _lastKnownChargesApi = null;

let _vitalsCacheFrame = -1;
let _vitalsCacheApi = null;
let _vitalsCachePlayer = null;
let _vitalsCacheAreaKey = '';
let _vitalsCacheCacheApi = null;
let _vitalsCacheSig = '';
let _vitalsCacheResult = null;
let _lastPopulatedBeltResult = null;
let _lastPopulatedBeltApi = null;
let _emptyBeltStreak = 0;
let _emptyBeltFrame = -1;

export function resetTriggerEngineCaches() {
  _beltCacheFrame = -1;
  _beltCacheApi = null;
  _beltCacheResult = null;
  _lastPopulatedBeltResult = null;
  _lastPopulatedBeltApi = null;
  _emptyBeltStreak = 0;
  _emptyBeltFrame = -1;
  _lastKnownFlaskCharges.clear();
  _beltStaticKindCache.clear();
  _lastKnownChargesApi = null;
  _flaskLifeCostCache.clear();
  _flaskModMetaCache.clear();
  _flaskLifeCostApi = null;
  _vitalsCacheFrame = -1;
  _vitalsCacheApi = null;
  _vitalsCachePlayer = null;
  _vitalsCacheAreaKey = '';
  _vitalsCacheCacheApi = null;
  _vitalsCacheSig = '';
  _vitalsCacheResult = null;
}

if (POE2Cache && typeof POE2Cache.onAreaChange === 'function') {
  POE2Cache.onAreaChange(() => {
    resetTriggerEngineCaches();
  });
}

onSessionReset(() => {
  resetTriggerEngineCaches();
});

const _emptyBeltStates = [null, null];

function makeEmptyBeltState(verifiedEmpty = false) {
  const i = verifiedEmpty ? 1 : 0;
  if (!_emptyBeltStates[i]) _emptyBeltStates[i] = Object.freeze(_buildEmptyBeltState(verifiedEmpty));
  return _emptyBeltStates[i];
}

function _buildEmptyBeltState(verifiedEmpty) {
  return {
    valid: verifiedEmpty,
    hasLiveBelt: verifiedEmpty,
    slots: Object.freeze(new Array(BELT_SLOT_COUNT).fill(null)),
    lifeFlaskSlot: 0,
    manaFlaskSlot: 1,
    lifeFlaskUsable: !verifiedEmpty,
    manaFlaskUsable: !verifiedEmpty,
    lifeFlaskTotalUses: verifiedEmpty ? 0 : -1,
    manaFlaskTotalUses: verifiedEmpty ? 0 : -1,
    lifeFlaskSpendsMana: false,
    lifeFlaskManaCost: 0,
    lifeFlaskInstant: false,
    lifeFlaskPartialInstant: false,
    lifeFlaskLowLifeInstant: false,
    manaFlaskSpendsLife: false,
    manaFlaskLifeCost: 0,
    manaFlaskInstant: false,
    manaFlaskPartialInstant: false,
    manaFlaskLowManaInstant: false,
    charmSlots: Object.freeze([]),
    usableCharmCount: 0,
    emptyCharmCount: 0,
  };
}

function readItemFlaskCharges(poe2Api, it) {
  let charges = null;
  const itemAddr = it.itemAddress ?? it.address;
  if (isUserPtr(itemAddr)) {
    charges = readFlaskCharges(poe2Api, itemAddr);
  }
  if (!charges && it.charges !== null && it.charges !== undefined && Number.isFinite(Number(it.charges))) {
    const cur = Number(it.charges);
    const rawPerUse = it.perUse ?? it.chargesPerUse;
    const perUse =
      rawPerUse !== null && rawPerUse !== undefined && Number.isFinite(Number(rawPerUse)) ? Number(rawPerUse) : 0;
    const rawMax = it.maxCharges ?? it.chargesMax;
    const max = rawMax !== null && rawMax !== undefined && Number.isFinite(Number(rawMax)) ? Number(rawMax) : 0;
    charges = { current: cur, perUse, max, canUse: cur > 0 && (perUse <= 0 || cur >= perUse) };
  }
  return charges;
}

function shouldPreferFlask(found, curUsable, curCharges, nextUsable, nextCharges) {
  if (!found) return true;
  if (!curUsable && nextUsable) return true;
  if (curUsable && nextUsable && (nextCharges ?? -1) > (curCharges ?? -1)) return true;
  return false;
}

function lookupFlaskBaseRecovery(item, table) {
  if (!item || typeof item !== 'object') return 0;
  const rawPath = String(item.itemPath || item.path || item.metadataPath || '')
    .trim()
    .toLowerCase();
  if (rawPath) {
    const leaf = rawPath.slice(rawPath.lastIndexOf('/') + 1);
    if (Object.prototype.hasOwnProperty.call(table, leaf)) {
      return table[leaf];
    }
  }
  const names = [item.baseName, item.base, item.name];
  for (let i = 0; i < names.length; i++) {
    const low = String(names[i] || '')
      .trim()
      .toLowerCase();
    if (!low) continue;
    if (Object.prototype.hasOwnProperty.call(table, low)) {
      return table[low];
    }
    for (const key in table) {
      if (key.includes(' ') && low.includes(key)) {
        return table[key];
      }
    }
  }
  return 0;
}

function lookupManaFlaskBaseRecovery(item) {
  return lookupFlaskBaseRecovery(item, MANA_FLASK_BASE_RECOVERY);
}

function lookupLifeFlaskBaseRecovery(item) {
  return lookupFlaskBaseRecovery(item, LIFE_FLASK_BASE_RECOVERY);
}

function collectFlaskModEntries(item, modsInfo) {
  const out = [];
  const pushList = (arr) => {
    if (!Array.isArray(arr)) return;
    for (let i = 0; i < arr.length; i++) {
      if (arr[i]) out.push(arr[i]);
    }
  };
  if (modsInfo && typeof modsInfo === 'object') {
    pushList(modsInfo.explicitMods);
    pushList(modsInfo.implicitMods);
    pushList(modsInfo.enchantMods);
  }
  if (out.length === 0 && item && typeof item === 'object') {
    pushList(item.explicitMods);
    pushList(item.implicitMods);
    pushList(item.mods);
    pushList(item.modStrings);
  }
  return out;
}

export function estimateManaFlaskLifeCost(item, modsInfo = null, opts = null) {
  const entries = collectFlaskModEntries(item, modsInfo);
  if (entries.length === 0) return { spendsLife: false, lifeCost: 0 };

  let lifePct = 0;
  let manaRollPct = 0;
  for (let i = 0; i < entries.length; i++) {
    const m = entries[i];
    const idRaw = typeof m === 'string' ? m : String(m.name || m.id || '');
    const txtRaw = typeof m === 'string' ? m : String(m.displayName || m.text || m.rawName || '');
    const idLow = idRaw.trim().toLowerCase().split('=')[0];

    if (Object.prototype.hasOwnProperty.call(CAUSTIC_MANA_MOD_TIERS, idLow)) {
      const tier = CAUSTIC_MANA_MOD_TIERS[idLow];
      lifePct = Math.max(lifePct, tier.lifePct);
      const v0 =
        typeof m === 'object' && m !== null
          ? Number(m.value0 ?? (Array.isArray(m.statValues) ? m.statValues[0] : NaN))
          : NaN;
      const roll = Number.isFinite(v0) && v0 > 0 && v0 <= 200 ? v0 : tier.maxRoll;
      manaRollPct += roll;
      continue;
    }

    if (CAUSTIC_MANA_STAT_RX.test(idRaw) || CAUSTIC_MANA_STAT_RX.test(txtRaw)) {
      const vals = typeof m === 'object' && m !== null && Array.isArray(m.statValues) ? m.statValues : null;
      const pctCandidate =
        vals && vals.length > 0 ? Number(vals[vals.length - 1]) : Number(typeof m === 'object' ? m.value0 : 15);
      lifePct = Math.max(lifePct, Number.isFinite(pctCandidate) && pctCandidate > 0 ? pctCandidate : 15);
      continue;
    }

    const tm = CAUSTIC_MANA_TEXT_RX.exec(txtRaw);
    if (tm) {
      lifePct = Math.max(lifePct, parseInt(tm[1], 10) || 15);
    }
    const rm = FLASK_RECOVERY_INC_RX.exec(txtRaw);
    if (rm) {
      manaRollPct += parseInt(rm[1], 10) || 0;
    }
  }

  if (lifePct <= 0) return { spendsLife: false, lifeCost: 0 };

  const baseMana = lookupManaFlaskBaseRecovery(item);
  const rawQual =
    item && item.quality !== undefined && item.quality !== null
      ? Number(item.quality)
      : opts?.conservativeQuality === true
        ? 20
        : 0;
  if (baseMana <= 0 || !Number.isFinite(rawQual) || rawQual < 0 || rawQual > 100) {
    return { spendsLife: true, lifeCost: -1 };
  }
  const playerInc = Number(opts?.playerRecoveryIncPct) || 0;
  const lowManaBonus = opts?.lowMana === true ? Number(opts?.lowManaIncPct) || 0 : 0;
  const totalPct = Math.max(0, 100 + rawQual + manaRollPct + playerInc + lowManaBonus);
  const lifeCost = Math.ceil((baseMana * totalPct * lifePct) / 10000);
  return { spendsLife: true, lifeCost };
}

export function estimateLifeFlaskManaCost(item, modsInfo = null, opts = null) {
  const entries = collectFlaskModEntries(item, modsInfo);
  if (entries.length === 0) return { spendsMana: false, manaCost: 0 };

  let manaPct = 0;
  let lifeRollPct = 0;
  for (let i = 0; i < entries.length; i++) {
    const m = entries[i];
    const idRaw = typeof m === 'string' ? m : String(m.name || m.id || '');
    const txtRaw = typeof m === 'string' ? m : String(m.displayName || m.text || m.rawName || '');
    const idLow = idRaw.trim().toLowerCase().split('=')[0];

    if (Object.prototype.hasOwnProperty.call(SAPPING_LIFE_MOD_TIERS, idLow)) {
      const tier = SAPPING_LIFE_MOD_TIERS[idLow];
      manaPct = Math.max(manaPct, tier.manaPct);
      const v0 =
        typeof m === 'object' && m !== null
          ? Number(m.value0 ?? (Array.isArray(m.statValues) ? m.statValues[0] : NaN))
          : NaN;
      const roll = Number.isFinite(v0) && v0 > 0 && v0 <= 200 ? v0 : tier.maxRoll;
      lifeRollPct += roll;
      continue;
    }

    if (LIFE_FLASK_MANA_COST_STAT_RX.test(idRaw) || LIFE_FLASK_MANA_COST_STAT_RX.test(txtRaw)) {
      const vals = typeof m === 'object' && m !== null && Array.isArray(m.statValues) ? m.statValues : null;
      const pctCandidate =
        vals && vals.length > 0 ? Number(vals[vals.length - 1]) : Number(typeof m === 'object' ? m.value0 : 15);
      manaPct = Math.max(manaPct, Number.isFinite(pctCandidate) && pctCandidate > 0 ? pctCandidate : 15);
      continue;
    }
    const tm = LIFE_FLASK_MANA_COST_TEXT_RX.exec(txtRaw);
    if (tm) {
      manaPct = Math.max(manaPct, parseInt(tm[1], 10) || 15);
    }
    const rm = FLASK_RECOVERY_INC_RX.exec(txtRaw);
    if (rm) {
      lifeRollPct += parseInt(rm[1], 10) || 0;
    }
  }
  if (manaPct <= 0) return { spendsMana: false, manaCost: 0 };

  const baseLife = lookupLifeFlaskBaseRecovery(item);
  const rawQual =
    item && item.quality !== undefined && item.quality !== null
      ? Number(item.quality)
      : opts?.conservativeQuality === true
        ? 20
        : 0;
  if (baseLife <= 0 || !Number.isFinite(rawQual) || rawQual < 0 || rawQual > 100) {
    return { spendsMana: true, manaCost: -1 };
  }
  const playerInc = Number(opts?.playerRecoveryIncPct) || 0;
  const lowLifeBonus = opts?.lowLife === true ? Number(opts?.lowLifeIncPct) || 0 : 0;
  const totalPct = Math.max(0, 100 + rawQual + lifeRollPct + playerInc + lowLifeBonus);
  return { spendsMana: true, manaCost: Math.ceil((baseLife * totalPct * manaPct) / 10000) };
}

export function isManaFlaskSafeForVitals(vitals, lifeThresholdPct = 0, emergencyLifePct = 0) {
  if (!vitals || !vitals.manaFlaskSpendsLife) return true;
  if (vitals.isCI) return false;
  const cost = Number(vitals.manaFlaskLifeCost);
  if (!Number.isFinite(cost) || cost < 0) return false;
  const hpCur = Number(vitals.hpCurrent);
  if (!Number.isFinite(hpCur) || hpCur - cost <= 0) return false;
  const unresMax =
    Number.isFinite(vitals.unreservedMaxLife) && vitals.unreservedMaxLife > 0
      ? vitals.unreservedMaxLife
      : Number(vitals.hpMax) || 0;
  const floorPct = Math.max(0, Number(lifeThresholdPct) || 0, Number(emergencyLifePct) || 0);
  if (unresMax > 0 && floorPct > 0 && (hpCur - cost) * 100 <= floorPct * unresMax) {
    return false;
  }
  return true;
}

export function isLifeFlaskSafeForMana(vitals, manaFloorPct = 0, isEmergency = false) {
  if (isEmergency || !vitals || !vitals.lifeFlaskSpendsMana) return true;
  const cost = Number(vitals.lifeFlaskManaCost);
  if (!Number.isFinite(cost) || cost <= 0) return true;
  const manaCur = Number(vitals.manaCurrent);
  const unresMana =
    Number.isFinite(vitals.unreservedMaxMana) && vitals.unreservedMaxMana > 0
      ? vitals.unreservedMaxMana
      : Number(vitals.manaMax) || 0;
  if (!Number.isFinite(manaCur) || unresMana <= 0) return true;
  if (manaCur < cost) return false;
  const floorPct = Math.max(0, Number(manaFloorPct) || 0);
  if (floorPct > 0 && (manaCur - cost) * 100 < floorPct * unresMana) {
    return false;
  }
  return true;
}

function getCachedFlaskModMeta(poe2Api, it, addrNum, isLife, isMana, isCharm = false) {
  if (_flaskLifeCostApi !== poe2Api) {
    _flaskLifeCostCache.clear();
    _flaskModMetaCache.clear();
    _flaskLifeCostApi = poe2Api;
  }
  const hasInlineMods =
    Array.isArray(it.explicitMods) ||
    Array.isArray(it.implicitMods) ||
    Array.isArray(it.mods) ||
    Array.isArray(it.modStrings);
  if (hasInlineMods) {
    return {
      modsInfo: null,
      localChargesUsedPct: extractLocalChargesUsedPct(it, null),
      lifeCostInfo: isMana ? estimateManaFlaskLifeCost(it, null) : { spendsLife: false, lifeCost: 0 },
      manaCostInfo: isLife ? estimateLifeFlaskManaCost(it, null) : { spendsMana: false, manaCost: 0 },
      recMode:
        isLife || isMana
          ? classifyFlaskRecoveryMode(it, null)
          : { instant: false, partialInstant: false, allowLowLifeInstant: false },
    };
  }
  if (addrNum > 0 && _flaskModMetaCache.has(addrNum)) {
    return _flaskModMetaCache.get(addrNum);
  }
  let modsInfo = null;
  if ((isLife || isMana || isCharm) && isUserPtr(addrNum) && poe2Api && typeof poe2Api.getItemMods === 'function') {
    try {
      modsInfo = poe2Api.getItemMods(addrNum);
    } catch (_) {
      modsInfo = null;
    }
  }
  const res = {
    modsInfo,
    localChargesUsedPct: extractLocalChargesUsedPct(it, modsInfo),
    lifeCostInfo: isMana ? estimateManaFlaskLifeCost(it, modsInfo) : { spendsLife: false, lifeCost: 0 },
    manaCostInfo: isLife ? estimateLifeFlaskManaCost(it, modsInfo) : { spendsMana: false, manaCost: 0 },
    recMode:
      isLife || isMana
        ? classifyFlaskRecoveryMode(it, modsInfo)
        : { instant: false, partialInstant: false, allowLowLifeInstant: false },
  };
  if (addrNum > 0 && modsInfo && modsInfo.isValid !== false) {
    if (_flaskModMetaCache.size >= 64) {
      const oldest = _flaskModMetaCache.keys().next().value;
      if (oldest !== undefined) _flaskModMetaCache.delete(oldest);
    }
    _flaskModMetaCache.set(addrNum, res);
  }
  return res;
}

function resolveEffectiveSlotCharges(charges, localChargesUsedPct, playerStats, isCharm, isMana) {
  const playerChargePct = playerStats
    ? isCharm
      ? Number(playerStats.charmChargesUsedPct) || 0
      : (Number(playerStats.flaskChargesUsedPct) || 0) + (isMana ? Number(playerStats.manaFlaskChargesUsedPct) || 0 : 0)
    : 0;
  const useNoCharges = Boolean(isCharm && playerStats?.charmsUseNoCharges === true);
  const curVal = charges ? charges.current : null;
  const basePerUse = charges ? charges.perUse : null;
  const effPerUse =
    charges && basePerUse !== null && basePerUse > 0
      ? computeEffectiveFlaskPerUse(basePerUse, localChargesUsedPct, playerChargePct, useNoCharges)
      : useNoCharges
        ? 0
        : basePerUse;
  const canUse = charges
    ? useNoCharges
      ? true
      : effPerUse !== null && effPerUse > 0
        ? charges.current >= effPerUse
        : charges.current > 0
    : true;
  return { curVal, effPerUse, canUse };
}

function shouldSelectBeltFlask(found, curUsable, curCharges, curHasPenalty, nextUsable, nextCharges, nextHasPenalty) {
  if (found && curUsable && curHasPenalty && nextUsable && !nextHasPenalty) return true;
  if (found && curUsable && !curHasPenalty && nextHasPenalty) return false;
  return shouldPreferFlask(found, curUsable, curCharges, nextUsable, nextCharges);
}

function resolveLowLifeThresholdPct(player, resolvedCache) {
  const ovr = readPlayerStatSum(player, resolvedCache, LOW_LIFE_THRESHOLD_OVERRIDE_STATS);
  if (ovr > 0 && ovr < 100) return ovr;
  const pct = readPlayerStatSum(player, resolvedCache, LOW_LIFE_THRESHOLD_PCT_STATS);
  if (pct > 0 && pct < 100) return pct;
  return 35;
}

function collectBeltPlayerStats(player, resolvedCache, hpCur, hpMax, manaCur, manaMax) {
  const bothFlaskRecPct = readPlayerStatSum(player, resolvedCache, FLASK_BOTH_RECOVERY_STATS);
  const lowLifeThresholdPct = resolveLowLifeThresholdPct(player, resolvedCache);
  const lowFrac = lowLifeThresholdPct / 100;
  return {
    flaskChargesUsedPct: readPlayerStatSum(player, resolvedCache, FLASK_CHARGES_USED_STATS),
    manaFlaskChargesUsedPct: readPlayerStatSum(player, resolvedCache, MANA_FLASK_CHARGES_USED_STATS),
    charmChargesUsedPct: readPlayerStatSum(player, resolvedCache, CHARM_CHARGES_USED_STATS),
    charmsUseNoCharges: hasAnyPositivePlayerStat(player, resolvedCache, CHARMS_NO_CHARGES_STATS),
    playerLifeRecoveryIncPct: bothFlaskRecPct + readPlayerStatSum(player, resolvedCache, FLASK_LIFE_RECOVERY_STATS),
    playerManaRecoveryIncPct: bothFlaskRecPct + readPlayerStatSum(player, resolvedCache, FLASK_MANA_RECOVERY_STATS),
    lowLifeThresholdPct,
    lowLife: hpMax > 0 && hpCur <= hpMax * lowFrac,
    lowMana: manaMax > 0 && manaCur <= manaMax * lowFrac,
  };
}

function buildBeltSlotEntry(poe2Api, it, slotIdx, playerStats = null) {
  if (_lastKnownChargesApi !== poe2Api) {
    _lastKnownFlaskCharges.clear();
    _beltStaticKindCache.clear();
    _lastKnownChargesApi = poe2Api;
  }
  const addrNum = Number(it.itemAddress ?? it.address ?? 0) || 0;
  let staticInfo = addrNum > 0 ? _beltStaticKindCache.get(addrNum) : null;
  if (!staticInfo) {
    const cls = String(it.itemClass || '').trim();
    const rawPath = String(it.itemPath || it.path || it.metadataPath || '');
    const rawBase = String(it.baseName || it.base || it.name || '');
    const path = rawPath || rawBase;
    const key = `${rawPath} ${rawBase}`.toLowerCase();
    const isCharm = cls === 'UtilityFlask' || CHARM_FLASK_RX.test(key);
    const isLife = !isCharm && (cls === 'LifeFlask' || LIFE_FLASK_RX.test(key));
    const isMana = !isCharm && (cls === 'ManaFlask' || MANA_FLASK_RX.test(key));
    staticInfo = { path, baseName: String(it.baseName || ''), isCharm, isLife, isMana };
    if (addrNum > 0) {
      if (_beltStaticKindCache.size >= 64) _beltStaticKindCache.clear();
      _beltStaticKindCache.set(addrNum, staticInfo);
    }
  }
  const { path, isCharm, isLife, isMana } = staticInfo;

  let charges = readItemFlaskCharges(poe2Api, it);
  let chargesStale = false;
  const slotKey = `${slotIdx}:${addrNum}`;
  if (charges) {
    if (addrNum > 0) {
      if (_lastKnownFlaskCharges.size >= 64 && !_lastKnownFlaskCharges.has(slotKey)) {
        const oldestKey = _lastKnownFlaskCharges.keys().next().value;
        if (oldestKey !== undefined) _lastKnownFlaskCharges.delete(oldestKey);
      }
      _lastKnownFlaskCharges.set(slotKey, charges);
    }
  } else if (addrNum > 0 && _lastKnownFlaskCharges.has(slotKey)) {
    charges = _lastKnownFlaskCharges.get(slotKey);
    chargesStale = true;
  }
  const modMeta =
    isLife || isMana || isCharm
      ? getCachedFlaskModMeta(poe2Api, it, addrNum, isLife, isMana, isCharm)
      : {
          modsInfo: null,
          localChargesUsedPct: 0,
          lifeCostInfo: { spendsLife: false, lifeCost: 0 },
          manaCostInfo: { spendsMana: false, manaCost: 0 },
          recMode: { instant: false, partialInstant: false, allowLowLifeInstant: false },
        };
  const { recMode, localChargesUsedPct } = modMeta;
  const { curVal, effPerUse, canUse } = resolveEffectiveSlotCharges(
    charges,
    localChargesUsedPct,
    playerStats,
    isCharm,
    isMana
  );
  const lifeCostInfo =
    isMana && modMeta.lifeCostInfo.spendsLife
      ? estimateManaFlaskLifeCost(it, modMeta.modsInfo, {
          playerRecoveryIncPct: Number(playerStats?.playerManaRecoveryIncPct) || 0,
          lowMana: Boolean(playerStats?.lowMana),
          conservativeQuality: true,
        })
      : modMeta.lifeCostInfo;
  const manaCostInfo =
    isLife && modMeta.manaCostInfo.spendsMana
      ? estimateLifeFlaskManaCost(it, modMeta.modsInfo, {
          playerRecoveryIncPct: Number(playerStats?.playerLifeRecoveryIncPct) || 0,
          lowLife: Boolean(playerStats?.lowLife),
          conservativeQuality: true,
        })
      : modMeta.manaCostInfo;
  const memMax = charges && Number.isFinite(Number(charges.max)) && Number(charges.max) > 0 ? Number(charges.max) : 0;
  const maxVal =
    memMax > 0
      ? memMax
      : it.maxCharges !== undefined && it.maxCharges !== null && Number.isFinite(Number(it.maxCharges))
        ? Number(it.maxCharges)
        : 0;
  return {
    slot: slotIdx,
    kind: isLife ? 'life' : isMana ? 'mana' : isCharm ? 'charm' : 'other',
    itemPath: path,
    baseName: String(it.baseName || ''),
    isLife,
    isMana,
    isCharm,
    current: curVal,
    charges: curVal,
    perUse: effPerUse,
    chargesPerUse: effPerUse,
    maxCharges: maxVal,
    chargesKnown: Boolean(charges),
    chargesStale,
    canUse,
    spendsLife: lifeCostInfo.spendsLife,
    lifeCost: lifeCostInfo.lifeCost,
    spendsMana: manaCostInfo.spendsMana,
    manaCost: manaCostInfo.manaCost,
    instant: recMode.instant,
    partialInstant: recMode.partialInstant,
    allowLowLifeInstant: recMode.allowLowLifeInstant,
  };
}

function cacheBeltResult(frameNum, poe2Api, result) {
  if (frameNum > 0) {
    _beltCacheFrame = frameNum;
    _beltCacheApi = poe2Api;
    _beltCacheResult = result;
  }
  return result;
}

function readBeltFlasks(poe2Api, frameNum, playerStats = null) {
  if (frameNum > 0 && frameNum === _beltCacheFrame && poe2Api === _beltCacheApi && _beltCacheResult) {
    return _beltCacheResult;
  }

  if (!poe2Api || typeof poe2Api.getInventory !== 'function') {
    return cacheBeltResult(frameNum, poe2Api, makeEmptyBeltState(false));
  }

  let inv;
  try {
    inv = poe2Api.getInventory(FLASKS_INVENTORY_ID);
  } catch (_) {
    inv = null;
  }

  if (!inv || !inv.isValid || !Array.isArray(inv.items)) {
    return cacheBeltResult(frameNum, poe2Api, makeEmptyBeltState(false));
  }
  if (inv.items.length === 0) {
    if (_lastPopulatedBeltResult && _lastPopulatedBeltApi === poe2Api) {
      if (frameNum <= 0 || frameNum !== _emptyBeltFrame) {
        _emptyBeltStreak++;
        _emptyBeltFrame = frameNum;
      }
      if (_emptyBeltStreak < 2) {
        return cacheBeltResult(frameNum, poe2Api, _lastPopulatedBeltResult);
      }
      _lastPopulatedBeltResult = null;
      _lastPopulatedBeltApi = null;
    }
    return cacheBeltResult(frameNum, poe2Api, makeEmptyBeltState(true));
  }
  _emptyBeltStreak = 0;
  _emptyBeltFrame = -1;

  const slots = new Array(BELT_SLOT_COUNT).fill(null);
  const charmSlots = [];
  let usableCharmCount = 0;
  let emptyCharmCount = 0;
  let lifeFlaskSlot = 0;
  let manaFlaskSlot = 1;
  let lifeFlaskUsable = false;
  let manaFlaskUsable = false;
  let lifeFlaskCharges = -1;
  let manaFlaskCharges = -1;
  let lifeFlaskTotalUses = 0;
  let manaFlaskTotalUses = 0;
  let lifeFlaskSpendsMana = false;
  let lifeFlaskManaCost = 0;
  let lifeFlaskInstant = false;
  let lifeFlaskPartialInstant = false;
  let lifeFlaskLowLifeInstant = false;
  let manaFlaskSpendsLife = false;
  let manaFlaskLifeCost = 0;
  let manaFlaskInstant = false;
  let manaFlaskPartialInstant = false;
  let manaFlaskLowManaInstant = false;
  let lifeUsesKnown = false;
  let manaUsesKnown = false;
  let foundLife = false;
  let foundMana = false;

  for (let i = 0; i < inv.items.length; i++) {
    const it = inv.items[i];
    if (!it) continue;

    const hasSlotX =
      it.slotX !== null && it.slotX !== undefined && it.slotX !== '' && Number.isFinite(Number(it.slotX));
    const slotIdx = hasSlotX ? Math.trunc(Number(it.slotX)) : i;
    if (slotIdx < 0 || slotIdx >= BELT_SLOT_COUNT) continue;

    const entry = buildBeltSlotEntry(poe2Api, it, slotIdx, playerStats);
    const { isCharm, isLife, isMana, canUse } = entry;
    slots[slotIdx] = entry;

    if (isCharm) {
      charmSlots.push(entry);
      if (canUse) usableCharmCount++;
      else emptyCharmCount++;
    } else if (isLife) {
      const uses = computeFlaskUsesRemaining(entry);
      if (uses >= 0) {
        lifeUsesKnown = true;
        lifeFlaskTotalUses += uses;
      }
      if (
        shouldSelectBeltFlask(
          foundLife,
          lifeFlaskUsable,
          lifeFlaskCharges,
          lifeFlaskSpendsMana,
          canUse,
          entry.current,
          Boolean(entry.spendsMana)
        )
      ) {
        foundLife = true;
        lifeFlaskSlot = slotIdx;
        lifeFlaskUsable = canUse;
        lifeFlaskCharges = entry.current ?? -1;
        lifeFlaskSpendsMana = Boolean(entry.spendsMana);
        lifeFlaskManaCost = Number(entry.manaCost) || 0;
        lifeFlaskInstant = Boolean(entry.instant);
        lifeFlaskPartialInstant = Boolean(entry.partialInstant);
        lifeFlaskLowLifeInstant = Boolean(entry.allowLowLifeInstant);
      }
    } else if (isMana) {
      const uses = computeFlaskUsesRemaining(entry);
      if (uses >= 0) {
        manaUsesKnown = true;
        manaFlaskTotalUses += uses;
      }
      if (
        shouldSelectBeltFlask(
          foundMana,
          manaFlaskUsable,
          manaFlaskCharges,
          manaFlaskSpendsLife,
          canUse,
          entry.current,
          Boolean(entry.spendsLife)
        )
      ) {
        foundMana = true;
        manaFlaskSlot = slotIdx;
        manaFlaskUsable = canUse;
        manaFlaskCharges = entry.current ?? -1;
        manaFlaskSpendsLife = Boolean(entry.spendsLife);
        manaFlaskLifeCost = Number(entry.lifeCost) || 0;
        manaFlaskInstant = Boolean(entry.instant);
        manaFlaskPartialInstant = Boolean(entry.partialInstant);
        manaFlaskLowManaInstant = Boolean(entry.allowLowLifeInstant);
      }
    }
  }

  if (!foundLife && slots[0] && !slots[0].isMana && !slots[0].isCharm) {
    lifeFlaskSlot = 0;
    lifeFlaskUsable = slots[0].canUse;
    lifeFlaskSpendsMana = Boolean(slots[0].spendsMana);
    lifeFlaskManaCost = Number(slots[0].manaCost) || 0;
    lifeFlaskInstant = Boolean(slots[0].instant);
    lifeFlaskPartialInstant = Boolean(slots[0].partialInstant);
    lifeFlaskLowLifeInstant = Boolean(slots[0].allowLowLifeInstant);
    const uses = computeFlaskUsesRemaining(slots[0]);
    if (uses >= 0) {
      lifeUsesKnown = true;
      lifeFlaskTotalUses = uses;
    }
  }

  if (!foundMana && slots[1] && !slots[1].isLife && !slots[1].isCharm) {
    manaFlaskSlot = 1;
    manaFlaskUsable = slots[1].canUse;
    manaFlaskSpendsLife = Boolean(slots[1].spendsLife);
    manaFlaskLifeCost = Number(slots[1].lifeCost) || 0;
    manaFlaskInstant = Boolean(slots[1].instant);
    manaFlaskPartialInstant = Boolean(slots[1].partialInstant);
    manaFlaskLowManaInstant = Boolean(slots[1].allowLowLifeInstant);
    const uses = computeFlaskUsesRemaining(slots[1]);
    if (uses >= 0) {
      manaUsesKnown = true;
      manaFlaskTotalUses = uses;
    }
  }

  const result = {
    valid: true,
    hasLiveBelt: true,
    slots,
    lifeFlaskSlot,
    manaFlaskSlot,
    lifeFlaskUsable,
    manaFlaskUsable,
    lifeFlaskTotalUses: lifeUsesKnown ? lifeFlaskTotalUses : -1,
    manaFlaskTotalUses: manaUsesKnown ? manaFlaskTotalUses : -1,
    lifeFlaskSpendsMana,
    lifeFlaskManaCost,
    lifeFlaskInstant,
    lifeFlaskPartialInstant,
    lifeFlaskLowLifeInstant,
    manaFlaskSpendsLife,
    manaFlaskLifeCost,
    manaFlaskInstant,
    manaFlaskPartialInstant,
    manaFlaskLowManaInstant,
    charmSlots,
    usableCharmCount,
    emptyCharmCount,
  };
  _lastPopulatedBeltResult = result;
  _lastPopulatedBeltApi = poe2Api;
  return cacheBeltResult(frameNum, poe2Api, result);
}

function computeUnreservedLife(hpMax, isCI, reservations) {
  if (hpMax <= 0) return 0;
  if (isCI) return 1;
  const rawFlat = Number(reservations.healthReservedFlat || 0);
  const rawPct = Number(reservations.healthReservedPct || 0);
  if (!Number.isFinite(rawFlat) || !Number.isFinite(rawPct)) return hpMax;
  if (rawFlat < 0 || rawFlat >= hpMax) return hpMax;
  if (rawPct < 0 || rawPct >= 10000) return hpMax;
  const totalRes = Math.floor(rawFlat) + Math.floor(hpMax * (rawPct / 10000));
  if (totalRes >= hpMax) return hpMax;
  return hpMax - totalRes;
}

function computeUnreservedMana(manaMax, reservations) {
  if (manaMax <= 0) return 0;
  const rawFlat = Number(reservations.manaReservedFlat || 0);
  const rawPct = Number(reservations.manaReservedPct || 0);
  if (!Number.isFinite(rawFlat) || !Number.isFinite(rawPct)) return manaMax;
  if (rawFlat < 0 || rawFlat > manaMax) return manaMax;
  if (rawPct < 0 || rawPct > 10000) return manaMax;
  const totalRes = Math.floor(rawFlat) + Math.floor(manaMax * (rawPct / 10000));
  if (totalRes >= manaMax) return 0;
  return manaMax - totalRes;
}

const _poolScratch = {
  hpPct: 100,
  manaPct: 100,
  esPct: 100,
  ehpCurrent: 0,
  ehpMax: 0,
  ehpPct: 100,
  guardedEhpPct: 100,
  spiritCur: 0,
  spiritMax: 0,
  spiritPct: 100,
};
const _wardScratch = { wardCur: 0, wardMax: 0 };
const _flaskBuffScratch = { lifeFlaskActive: false, manaFlaskActive: false };
const _vitalsSnapReuse = {};
function makeEmptyReservations() {
  return {
    healthReservedFlat: 0,
    healthReservedPct: 0,
    manaReservedFlat: 0,
    manaReservedPct: 0,
    spiritCur: 0,
    spiritMax: 0,
  };
}
const _vitalsResReuse = makeEmptyReservations();
function clearReservations(o) {
  o.healthReservedFlat = 0;
  o.healthReservedPct = 0;
  o.manaReservedFlat = 0;
  o.manaReservedPct = 0;
  o.spiritCur = 0;
  o.spiritMax = 0;
  return o;
}

function makeInactiveVitals(now, isPeaceful, inSekhema, inChaosTrial) {
  return {
    now,
    inGame: false,
    isAlive: false,
    isPeaceful,
    inSekhema,
    inChaosTrial,
    chaosRuin: 0,
    maxChaosRuin: MAX_RUIN_STACKS,
    freezeBuildupPct: 0,
    heavyStunBuildupPct: 0,
    freezeImmune: false,
    isCI: false,
    vitalsValid: false,
    hpCurrent: 0,
    hpMax: 0,
    unreservedMaxLife: 0,
    hpPct: 100,
    manaCurrent: 0,
    manaMax: 0,
    unreservedMaxMana: 0,
    manaPct: 100,
    esCurrent: 0,
    esMax: 0,
    esPct: 100,
    wardCurrent: 0,
    wardMax: 0,
    ehpCurrent: 0,
    ehpMax: 0,
    ehpPct: 100,
    guardedEhpPct: 100,
    spiritCur: 0,
    spiritMax: 0,
    spiritPct: 100,
    honour: { current: -1, max: -1, pct: -1, isLow: false, hasGhastlyScythe: false },
    flaskSlots: new Array(BELT_SLOT_COUNT).fill(null),
    charmSlots: [],
    charmImmunities: [],
    usableCharmCount: 0,
    emptyCharmCount: 0,
    lifeFlaskSlot: 0,
    manaFlaskSlot: 1,
    lifeFlaskUsable: false,
    lifeFlaskUsesLeft: -1,
    lifeFlaskTotalUses: -1,
    lifeFlaskSpendsMana: false,
    lifeFlaskManaCost: 0,
    lifeFlaskInstant: false,
    lifeFlaskPartialInstant: false,
    lifeFlaskLowLifeInstant: false,
    lifeFlaskRecoveryBlocked: false,
    recoveryCapPct: 0,
    lowLifeThresholdPct: 35,
    manaFlaskUsable: false,
    manaFlaskTotalUses: -1,
    manaFlaskSpendsLife: false,
    manaFlaskLifeCost: 0,
    manaFlaskInstant: false,
    manaFlaskLowManaInstant: false,
    lifeFlaskActive: false,
    manaFlaskActive: false,
    buffs: [],
    reservations: {
      healthReservedFlat: 0,
      healthReservedPct: 0,
      manaReservedFlat: 0,
      manaReservedPct: 0,
      spiritCur: 0,
      spiritMax: 0,
    },
  };
}

function resolveFrameNum(cacheApi) {
  if (cacheApi && typeof cacheApi.getFrameNumber === 'function') return cacheApi.getFrameNumber();
  if (POE2Cache && typeof POE2Cache.getFrameNumber === 'function') return POE2Cache.getFrameNumber();
  return 0;
}

function buildVitalsSig(player) {
  if (!player) return '';
  const buffLen = Array.isArray(player.buffs) ? player.buffs.length : -1;
  return `${player.healthCurrent ?? ''}|${player.healthMax ?? ''}|${player.manaCurrent ?? ''}|${player.manaMax ?? ''}|${player.esCurrent ?? ''}|${player.esMax ?? ''}|${player.wardCurrent ?? ''}|${player.wardMax ?? ''}|${player.isAlive ?? ''}|${player.isDead ?? ''}|${buffLen}`;
}

function resolveAreaNormalized(api, resolvedCache, areaInfo) {
  if (areaInfo) return areaInfo;
  if (resolvedCache && typeof resolvedCache.getAreaInfo === 'function') {
    const cachedArea = resolvedCache.getAreaInfo();
    if (cachedArea) return cachedArea;
  }
  if (api && typeof api.getAreaInfo === 'function') {
    try {
      return api.getAreaInfo();
    } catch (_) {
      return null;
    }
  }
  return null;
}

function buildAreaCacheKey(area) {
  if (!area || typeof area !== 'object') return '';
  return `${area.areaId || area.id || ''}|${area.areaName || area.name || ''}|${area.isTown ? 1 : 0}|${area.isHideout ? 1 : 0}`;
}

function isApiInGameSafe(api) {
  if (!api) return false;
  return isInGameMemorySafe(api);
}

function detectActiveFlaskBuffs(buffs) {
  let lifeFlaskActive = false;
  let manaFlaskActive = false;
  for (let i = 0; i < buffs.length; i++) {
    const bn = String(buffs[i]?.name || '');
    if (bn === 'flask_effect_life' || bn === 'flask_effect_life_not_removed_when_full') {
      lifeFlaskActive = true;
    } else if (bn === 'flask_effect_mana' || bn === 'flask_effect_mana_not_removed_when_full') {
      manaFlaskActive = true;
    }
  }
  _flaskBuffScratch.lifeFlaskActive = lifeFlaskActive;
  _flaskBuffScratch.manaFlaskActive = manaFlaskActive;
  return _flaskBuffScratch;
}

function isLoadingForVitals(api, resolvedCache, player, area) {
  if (area && (area.isLoaded === false || area.isValid === false)) return true;
  if (resolvedCache && resolvedCache.inLoadingTransition === true) {
    const liveRaw = typeof POE2Cache?.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() : null;
    const livePl = typeof resolvedCache.getLocalPlayer === 'function' ? resolvedCache.getLocalPlayer() : null;
    if ((!liveRaw || api === liveRaw) && (!player || player === livePl)) {
      return true;
    }
  }
  return false;
}

function resolvePlayerHeavyStunBuildupPct(api, player) {
  const actorPtr = player?.actorComponentPtr;
  if (!isUserPtr(actorPtr) || !isInGameMemorySafe(api)) return 0;
  const threshold = ri32(api, actorPtr + OFFSETS.ACTOR.HeavyStunThreshold);
  const current = ri32(api, actorPtr + OFFSETS.ACTOR.HeavyStunBuildup);
  if (threshold === null || current === null || threshold <= 0 || threshold > 100000000 || current < 0) return 0;
  return Math.max(0, Math.min(100, Math.trunc((100 * current) / threshold)));
}

const _teFreezeScratch = {};
const _teWardReadScratch = {};

function resolvePlayerFreezeBuildupPct(api, player, buffs, cacheApi = POE2Cache, knownFreezeImmune = null) {
  if (knownFreezeImmune === true) return 0;
  if (knownFreezeImmune === null && (hasFreezeImmunityBuff(buffs) || hasFreezeImmunityStat(player, cacheApi))) return 0;
  if (hasAilmentGroup(buffs, 'frozen')) return 100;
  if (isUserPtr(player?.actorComponentPtr)) {
    const frz = readActorFreezeBuildup(api, player.actorComponentPtr, _teFreezeScratch);
    if (frz.isValid && frz.buildupPct !== null) return frz.buildupPct;
  }
  return 0;
}

function readPlayerWard(api, player) {
  let wardMax = Number(player?.wardMax);
  let wardCur = Number(player?.wardCurrent);
  const hasDirectWard = Number.isFinite(wardMax) && wardMax > 0 && Number.isFinite(wardCur);
  if (!hasDirectWard && api && isUserPtr(player?.address)) {
    const ward = readLifeWard(api, player.address, _teWardReadScratch);
    if (ward && Number.isFinite(ward.wardMax) && ward.wardMax > 0) {
      wardMax = ward.wardMax;
      wardCur = Number.isFinite(ward.wardCur) ? ward.wardCur : 0;
    }
  }
  const o = _wardScratch;
  const bad =
    !Number.isFinite(wardMax) ||
    wardMax <= 0 ||
    wardMax > 1000000 ||
    !Number.isFinite(wardCur) ||
    wardCur < 0 ||
    wardCur > wardMax;
  o.wardCur = bad ? 0 : wardCur;
  o.wardMax = bad ? 0 : wardMax;
  return o;
}

function computeFlaskUsesRemaining(slot) {
  if (!slot || !slot.chargesKnown) return -1;
  if (!Number.isFinite(slot.current) || !Number.isFinite(slot.perUse) || slot.perUse <= 0) return -1;
  return Math.floor(slot.current / slot.perUse);
}

function computePoolRatios(
  vitalsValid,
  isCI,
  hpCur,
  unreservedMaxLife,
  manaCur,
  unreservedMaxMana,
  esCur,
  esMax,
  wardCur,
  wardMax,
  reservations,
  isCiEbMom = false
) {
  const hpPct = !vitalsValid ? 100 : unreservedMaxLife > 0 ? Math.min(100, (hpCur / unreservedMaxLife) * 100) : 100;
  const manaPct = !vitalsValid ? 100 : unreservedMaxMana > 0 ? Math.min(100, (manaCur / unreservedMaxMana) * 100) : 100;
  const esPct = !vitalsValid ? 100 : esMax > 0 ? Math.min(100, (esCur / esMax) * 100) : 100;
  const ehpCurrent = isCiEbMom ? manaCur + wardCur : isCI ? esCur + wardCur : hpCur + esCur + wardCur;
  const ehpMax = isCiEbMom
    ? unreservedMaxMana + wardMax
    : isCI
      ? esMax > 0
        ? esMax + wardMax
        : 0
      : unreservedMaxLife + esMax + wardMax;
  const ehpPct = !vitalsValid || ehpMax <= 0 ? 100 : Math.min(100, (ehpCurrent / ehpMax) * 100);
  const guardedEhpPct = !vitalsValid ? 100 : isCI ? ehpPct : Math.min(hpPct, ehpPct);
  const spiritMax = reservations.spiritMax || 0;
  const spiritCur = reservations.spiritCur || 0;
  const spiritPct = !vitalsValid ? 100 : spiritMax > 0 ? Math.min(100, (spiritCur / spiritMax) * 100) : 100;
  const o = _poolScratch;
  o.hpPct = hpPct;
  o.manaPct = manaPct;
  o.esPct = esPct;
  o.ehpCurrent = ehpCurrent;
  o.ehpMax = ehpMax;
  o.ehpPct = ehpPct;
  o.guardedEhpPct = guardedEhpPct;
  o.spiritCur = spiritCur;
  o.spiritMax = spiritMax;
  o.spiritPct = spiritPct;
  return o;
}

export function computeEffectiveVitals(poe2Api, player, areaInfo = null, cacheApi = null) {
  const api = resolveApi(poe2Api);
  const resolvedCache = cacheApi || POE2Cache;
  const frameNum = resolveFrameNum(resolvedCache);
  const area = resolveAreaNormalized(api, resolvedCache, areaInfo);
  if (isLoadingForVitals(api, resolvedCache, player, area)) {
    return makeInactiveVitals(Date.now(), isNonMapArea(area), isInSekhemaTrial(area), isInChaosTrial(area));
  }
  const areaKey = buildAreaCacheKey(area);
  const sig = buildVitalsSig(player);

  if (
    frameNum > 0 &&
    frameNum === _vitalsCacheFrame &&
    api === _vitalsCacheApi &&
    player === _vitalsCachePlayer &&
    areaKey === _vitalsCacheAreaKey &&
    resolvedCache === _vitalsCacheCacheApi &&
    sig === _vitalsCacheSig &&
    _vitalsCacheResult
  ) {
    return _vitalsCacheResult;
  }

  const now = Date.now();
  const isPeaceful = isNonMapArea(area);
  const inSekhema = isInSekhemaTrial(area);
  const inChaosTrial = isInChaosTrial(area);
  const inGame = isApiInGameSafe(api) && Boolean(player) && Number.isFinite(player.gridX);
  const isAlive = Boolean(
    player && player.isAlive !== false && player.isDead !== true && (!player.healthMax || player.healthCurrent > 0)
  );

  if (!player || !inGame) {
    return makeInactiveVitals(now, isPeaceful, inSekhema, inChaosTrial);
  }

  const hpMax = Math.max(0, Number(player.healthMax) || 0);
  const hpCur = Math.max(0, Number(player.healthCurrent) || 0);
  const manaMax = Math.max(0, Number(player.manaMax) || 0);
  const manaCur = Math.max(0, Number(player.manaCurrent) || 0);
  const esMax = Math.max(0, Number(player.esMax) || 0);
  const esCur = Math.max(0, Number(player.esCurrent) || 0);

  const isCI = hpMax === 1;
  const isCiEbMom = isCI && esMax <= 0 && manaMax > 0 && isPlayerCiEbMom(player, resolvedCache);
  const vitalsValid = hpMax > 0 && (!isCI || esMax > 0 || isCiEbMom);
  const resOut = frameNum > 0 ? _vitalsResReuse : makeEmptyReservations();
  const reservations = isUserPtr(player.address)
    ? readLifeReservations(api, player.address, resOut)
    : clearReservations(resOut);

  const unreservedMaxLife = computeUnreservedLife(hpMax, isCI, reservations);
  const unreservedMaxMana = computeUnreservedMana(manaMax, reservations);
  readPlayerWard(api, player);
  const wardCur = _wardScratch.wardCur;
  const wardMax = _wardScratch.wardMax;
  computePoolRatios(
    vitalsValid,
    isCI,
    hpCur,
    unreservedMaxLife,
    manaCur,
    unreservedMaxMana,
    esCur,
    esMax,
    wardCur,
    wardMax,
    reservations,
    isCiEbMom
  );
  const pr = _poolScratch;
  const hpPct = pr.hpPct;
  const manaPct = pr.manaPct;
  const esPct = pr.esPct;
  const ehpCurrent = pr.ehpCurrent;
  const ehpMax = pr.ehpMax;
  const ehpPct = pr.ehpPct;
  const guardedEhpPct = pr.guardedEhpPct;
  const spiritCur = pr.spiritCur;
  const spiritMax = pr.spiritMax;
  const spiritPct = pr.spiritPct;

  const buffs = Array.isArray(player.buffs)
    ? player.buffs
    : resolvedCache && typeof resolvedCache._getBuffs === 'function'
      ? resolvedCache._getBuffs()
      : [];

  detectActiveFlaskBuffs(buffs);
  const lifeFlaskActive = _flaskBuffScratch.lifeFlaskActive;
  const manaFlaskActive = _flaskBuffScratch.manaFlaskActive;
  const beltPlayerStats = collectBeltPlayerStats(player, resolvedCache, hpCur, hpMax, manaCur, manaMax);
  const hasEternalYouth = hasAnyPositivePlayerStat(player, resolvedCache, ETERNAL_YOUTH_STATS);
  const belt = readBeltFlasks(api, frameNum, beltPlayerStats);
  const honour = inSekhema ? getHonourState(api, player) : _NO_HONOUR;
  const chaosRuin = inChaosTrial ? readRuinStacksFromBuffs(buffs) : 0;
  const freezeImmune = hasFreezeImmunityBuff(buffs) || hasFreezeImmunityStat(player, resolvedCache);
  const freezeBuildupPct = freezeImmune ? 0 : resolvePlayerFreezeBuildupPct(api, player, buffs, resolvedCache, false);
  const heavyStunBuildupPct = resolvePlayerHeavyStunBuildupPct(api, player);
  const lifeFlaskUsesLeft = computeFlaskUsesRemaining(belt.slots[belt.lifeFlaskSlot]);
  const liveLatencyMs =
    Number.isFinite(Number(resolvedCache?.rttEmaMs)) && Number(resolvedCache.rttEmaMs) > 0
      ? Number(resolvedCache.rttEmaMs)
      : 0;

  const snapshot = frameNum > 0 ? _vitalsSnapReuse : {};
  snapshot.now = now;
  snapshot.latencyMs = liveLatencyMs;
  snapshot.inGame = inGame;
  snapshot.isAlive = isAlive;
  snapshot.isPeaceful = isPeaceful;
  snapshot.inSekhema = inSekhema;
  snapshot.inChaosTrial = inChaosTrial;
  snapshot.chaosRuin = chaosRuin;
  snapshot.maxChaosRuin = MAX_RUIN_STACKS;
  snapshot.freezeImmune = freezeImmune;
  snapshot.freezeBuildupPct = freezeBuildupPct;
  snapshot.heavyStunBuildupPct = heavyStunBuildupPct;
  snapshot.isCI = isCI;
  snapshot.isCiEbMom = isCiEbMom;
  snapshot.hasEternalYouth = hasEternalYouth;
  snapshot.lifeFlaskVitalPct = hasEternalYouth ? esPct : hpPct;
  snapshot.lifeFlaskVitalCurrent = hasEternalYouth ? esCur : hpCur;
  snapshot.vitalsValid = vitalsValid;
  snapshot.hpCurrent = hpCur;
  snapshot.hpMax = hpMax;
  snapshot.unreservedMaxLife = unreservedMaxLife;
  snapshot.hpPct = hpPct;
  snapshot.manaCurrent = manaCur;
  snapshot.manaMax = manaMax;
  snapshot.unreservedMaxMana = unreservedMaxMana;
  snapshot.manaPct = manaPct;
  snapshot.esCurrent = esCur;
  snapshot.esMax = esMax;
  snapshot.esPct = esPct;
  snapshot.wardCurrent = wardCur;
  snapshot.wardMax = wardMax;
  snapshot.ehpCurrent = ehpCurrent;
  snapshot.ehpMax = ehpMax;
  snapshot.ehpPct = ehpPct;
  snapshot.guardedEhpPct = guardedEhpPct;
  snapshot.spiritCur = spiritCur;
  snapshot.spiritMax = spiritMax;
  snapshot.spiritPct = spiritPct;
  snapshot.honour = honour;
  snapshot.flaskSlots = belt.slots;
  snapshot.charmSlots = belt.charmSlots;
  snapshot.charmImmunities = getActiveCharmImmunities(buffs);
  snapshot.usableCharmCount = belt.usableCharmCount;
  snapshot.emptyCharmCount = belt.emptyCharmCount;
  snapshot.lifeFlaskSlot = belt.lifeFlaskSlot;
  snapshot.manaFlaskSlot = belt.manaFlaskSlot;
  snapshot.lifeFlaskUsable = belt.lifeFlaskUsable;
  snapshot.lifeFlaskUsesLeft = lifeFlaskUsesLeft;
  snapshot.lifeFlaskTotalUses = belt.lifeFlaskTotalUses;
  snapshot.lifeFlaskSpendsMana = Boolean(belt.lifeFlaskSpendsMana);
  snapshot.lifeFlaskManaCost = Number(belt.lifeFlaskManaCost) || 0;
  snapshot.lifeFlaskInstant =
    Boolean(belt.lifeFlaskInstant) || hasAnyPositivePlayerStat(player, resolvedCache, LIFE_FLASK_INSTANT_STATS);
  snapshot.lifeFlaskPartialInstant = Boolean(belt.lifeFlaskPartialInstant);
  snapshot.lifeFlaskLowLifeInstant =
    Boolean(belt.lifeFlaskLowLifeInstant) ||
    hasAnyPositivePlayerStat(player, resolvedCache, LIFE_FLASK_LOW_LIFE_INSTANT_STATS);
  snapshot.lifeFlaskRecoveryBlocked =
    !hasEternalYouth && hasAnyPositivePlayerStat(player, resolvedCache, LIFE_FLASK_NO_RECOVERY_STATS);
  snapshot.recoveryCapPct = readPlayerStatSum(player, resolvedCache, RECOVERY_CAP_PCT_STATS);
  snapshot.lowLifeThresholdPct = beltPlayerStats.lowLifeThresholdPct;
  snapshot.manaFlaskUsable = belt.manaFlaskUsable;
  snapshot.manaFlaskTotalUses = belt.manaFlaskTotalUses;
  snapshot.manaFlaskSpendsLife = Boolean(belt.manaFlaskSpendsLife);
  snapshot.manaFlaskLifeCost = Number(belt.manaFlaskLifeCost) || 0;
  snapshot.manaFlaskInstant =
    Boolean(belt.manaFlaskInstant) || hasAnyPositivePlayerStat(player, resolvedCache, MANA_FLASK_INSTANT_STATS);
  snapshot.manaFlaskPartialInstant = Boolean(belt.manaFlaskPartialInstant);
  snapshot.manaFlaskLowManaInstant =
    Boolean(belt.manaFlaskLowManaInstant) ||
    hasAnyPositivePlayerStat(player, resolvedCache, MANA_FLASK_LOW_MANA_INSTANT_STATS);
  snapshot.lifeFlaskActive = lifeFlaskActive;
  snapshot.manaFlaskActive = manaFlaskActive;
  snapshot.buffs = buffs;
  snapshot.reservations = reservations;

  if (frameNum > 0) {
    _vitalsCacheFrame = frameNum;
    _vitalsCacheApi = api;
    _vitalsCachePlayer = player;
    if (_vitalsCacheAreaKey !== areaKey) _vitalsCacheAreaKey = areaKey;
    _vitalsCacheCacheApi = resolvedCache;
    if (_vitalsCacheSig !== sig) _vitalsCacheSig = sig;
    _vitalsCacheResult = snapshot;
  }

  return snapshot;
}

const _condScratch = { matched: false, detail: '' };
const _evalRuleScratch = { ruleMatched: false, condDetails: null };

function condResult(matched, detail, wantDetail) {
  if (!wantDetail) {
    _condScratch.matched = matched;
    _condScratch.detail = '';
    return _condScratch;
  }
  return { matched, detail };
}

function evalVitalCondition(cond, obs, wantDetail = true) {
  const field = cond.field || 'hp_pct';
  const op =
    cond.op ||
    (field === 'chaos_ruin' ||
    field === 'ruin_stacks' ||
    field === 'freeze_buildup_pct' ||
    field === 'heavy_stun_buildup_pct'
      ? '>='
      : '<');
  const val = Number(cond.value ?? 0);
  let actual = NaN;

  if (field === 'hp_pct') actual = obs.hpPct;
  else if (field === 'life_flask_vital_pct') {
    actual = obs.hasEternalYouth === true ? obs.esPct : obs.hpPct;
  } else if (field === 'ehp_pct') actual = obs.ehpPct;
  else if (field === 'guarded_ehp_pct' || field === 'hybrid_ehp_pct') {
    actual = Number.isFinite(obs.guardedEhpPct)
      ? obs.guardedEhpPct
      : obs.isCI
        ? obs.ehpPct
        : Math.min(obs.hpPct, obs.ehpPct);
  } else if (field === 'effective_hp_pct') actual = obs.isCiEbMom ? obs.manaPct : obs.isCI ? obs.esPct : obs.hpPct;
  else if (field === 'es_pct') actual = obs.esPct;
  else if (field === 'mana_pct') actual = obs.manaPct;
  else if (field === 'spirit_pct') actual = obs.spiritPct;
  else if (field === 'freeze_buildup_pct') {
    actual = Number.isFinite(obs.freezeBuildupPct) ? obs.freezeBuildupPct : 0;
  } else if (field === 'heavy_stun_buildup_pct') {
    actual = Number.isFinite(obs.heavyStunBuildupPct) ? obs.heavyStunBuildupPct : 0;
  } else if (field === 'honour_pct') {
    if (!obs.inSekhema || !obs.honour || obs.honour.pct < 0) {
      return condResult(false, wantDetail ? 'honour unavailable' : '', wantDetail);
    }
    actual = obs.honour.pct;
  } else if (field === 'ghastly_scythe') {
    const hasScythe = Boolean(obs.inSekhema && obs.honour && (obs.honour.hasGhastlyScythe || obs.honour.max === 1));
    return condResult(hasScythe, wantDetail ? `ghastlyScythe=${hasScythe}` : '', wantDetail);
  } else if (field === 'chaos_ruin' || field === 'ruin_stacks') {
    const stacks = Number.isFinite(obs.chaosRuin) ? obs.chaosRuin : readRuinStacksFromBuffs(obs.buffs);
    if (!obs.inChaosTrial && stacks <= 0) {
      return condResult(false, wantDetail ? 'chaos_ruin unavailable' : '', wantDetail);
    }
    actual = stacks;
  }

  const ok = compareOp(actual, op, val);
  return condResult(
    ok,
    wantDetail ? `${field}=${Number.isFinite(actual) ? actual.toFixed(1) : '?'} ${op} ${val}` : '',
    wantDetail
  );
}

function evalCondition(cond, obs, wantDetail = true) {
  if (!cond || !cond.kind) return condResult(false, wantDetail ? 'invalid condition' : '', wantDetail);

  switch (cond.kind) {
    case 'vital':
      return evalVitalCondition(cond, obs, wantDetail);
    case 'chaos_ruin': {
      const op = cond.op || '>=';
      const val = Number(cond.value ?? 5);
      const stacks = Number.isFinite(obs.chaosRuin) ? obs.chaosRuin : readRuinStacksFromBuffs(obs.buffs);
      if (!obs.inChaosTrial && stacks <= 0) {
        return condResult(false, wantDetail ? 'chaos_ruin unavailable' : '', wantDetail);
      }
      const ok = compareOp(stacks, op, val);
      return condResult(ok, wantDetail ? `chaos_ruin=${stacks} ${op} ${val}` : '', wantDetail);
    }
    case 'in_chaos_trial': {
      const want = cond.value === undefined ? true : Boolean(cond.value);
      const inChaos = Boolean(obs.inChaosTrial);
      return condResult(inChaos === want, wantDetail ? `inChaosTrial=${inChaos}` : '', wantDetail);
    }
    case 'ailment': {
      const hit = hasAilmentGroup(obs.buffs, cond.target || cond.field || '', obs);
      return condResult(hit, wantDetail ? `ailment(${cond.target || cond.field})=${hit}` : '', wantDetail);
    }
    case 'buff_present': {
      const hit = hasAilmentGroup(obs.buffs, cond.target || '');
      return condResult(hit, wantDetail ? `buffPresent(${cond.target})=${hit}` : '', wantDetail);
    }
    case 'buff_missing': {
      const hit = !hasAilmentGroup(obs.buffs, cond.target || '');
      return condResult(hit, wantDetail ? `buffMissing(${cond.target})=${hit}` : '', wantDetail);
    }
    case 'flask_usable': {
      const slot = cond.field || 'life';
      const usable =
        slot === 'mana'
          ? Boolean(obs.manaFlaskUsable)
          : slot === 'charm'
            ? (obs.usableCharmCount || 0) > 0
            : Boolean(obs.lifeFlaskUsable);
      return condResult(usable, wantDetail ? `flaskUsable(${slot})=${usable}` : '', wantDetail);
    }
    case 'flask_active': {
      const slot = cond.field || 'life';
      const active = slot === 'mana' ? Boolean(obs.manaFlaskActive) : Boolean(obs.lifeFlaskActive);
      const want = cond.value === undefined ? true : Boolean(cond.value);
      return condResult(active === want, wantDetail ? `flaskActive(${slot})=${active}` : '', wantDetail);
    }
    case 'in_sekhema': {
      const want = cond.value === undefined ? true : Boolean(cond.value);
      return condResult(obs.inSekhema === want, wantDetail ? `inSekhema=${obs.inSekhema}` : '', wantDetail);
    }
    case 'is_ci': {
      const want = cond.value === undefined ? true : Boolean(cond.value);
      const isCi = Boolean(obs.isCI);
      return condResult(isCi === want, wantDetail ? `isCI=${isCi}` : '', wantDetail);
    }
    case 'freeze_buildup': {
      const op = cond.op || '>=';
      const val = Number(cond.value ?? 70);
      const pct = Number.isFinite(obs.freezeBuildupPct) ? obs.freezeBuildupPct : 0;
      const ok = compareOp(pct, op, val);
      return condResult(ok, wantDetail ? `freezeBuildup=${pct.toFixed(0)}% ${op} ${val}%` : '', wantDetail);
    }
    default:
      return condResult(false, wantDetail ? `unknown kind ${cond.kind}` : '', wantDetail);
  }
}

const _TE_NO_ITEMS = Object.freeze([]);
const _TE_NO_MATCH_RESULT = Object.freeze({
  triggered: false,
  winningRule: null,
  matches: _TE_NO_ITEMS,
  traces: _TE_NO_ITEMS,
});

function getRuleKey(rule, index) {
  return rule && rule.id ? rule.id : `rule_${index}`;
}

function readSlotChargeCount(slot) {
  if (!slot || slot.chargesKnown !== true) return NaN;
  const raw = slot.current !== null && slot.current !== undefined ? slot.current : slot.charges;
  if (raw === null || raw === undefined) return NaN;
  const n = Number(raw);
  return Number.isFinite(n) ? n : NaN;
}

function resolveObsFlaskSlot(obs, slotKey) {
  const slots = Array.isArray(obs?.flaskSlots) ? obs.flaskSlots : [];
  if (slotKey === 'mana') {
    const idx = Number.isInteger(obs?.manaFlaskSlot) ? obs.manaFlaskSlot : 1;
    return slots[idx] || slots.find((s) => s && (s.isMana || s.kind === 'mana')) || slots[1] || null;
  }
  const idx = Number.isInteger(obs?.lifeFlaskSlot) ? obs.lifeFlaskSlot : 0;
  return slots[idx] || slots.find((s) => s && (s.isLife || s.kind === 'life')) || slots[0] || null;
}

const FLASK_TAP_VERIFY_MIN_MS = 350;
const FLASK_TAP_VERIFY_MAX_MS = 1800;
const FLASK_TAP_ROLLBACK_COOLDOWN_MS = 1200;

export class TriggerEngine {
  constructor(rules = []) {
    this._rules = [];
    this._lastFiredAt = new Map();
    this._lastActionAt = new Map();
    this._prevFiredAt = new Map();
    this._prevActionAt = new Map();
    this._holdSince = new Map();
    this._pendingFlaskTaps = new Map();
    this._lastFlaskRollbackAt = new Map();
    this._lastUsedVitalByAction = new Map();
    this._lifeFlaskBuffSeenSinceTap = false;
    this.setRules(rules);
  }

  setRules(rules) {
    const cloned = Array.isArray(rules) ? deepClone(rules) : [];
    cloned.sort((a, b) => (Number(b?.priority) || 0) - (Number(a?.priority) || 0));
    this._rules = cloned;
  }

  getRules() {
    return deepClone(this._rules);
  }

  reset() {
    this._lastFiredAt.clear();
    this._lastActionAt.clear();
    this._prevFiredAt.clear();
    this._prevActionAt.clear();
    this._holdSince.clear();
    this._pendingFlaskTaps.clear();
    this._lastFlaskRollbackAt.clear();
    this._lastUsedVitalByAction.clear();
    this._lifeFlaskBuffSeenSinceTap = false;
  }

  _clearRuleHolds(ruleKey, condCount, startIdx = 0) {
    if (this._holdSince.size === 0) return;
    for (let i = startIdx; i < condCount; i++) {
      this._holdSince.delete(`${ruleKey}:${i}`);
    }
  }

  clearActionCooldown(action) {
    if (!action) return;
    this._lastActionAt.delete(action);
    this._prevActionAt.delete(action);
    for (let i = 0; i < this._rules.length; i++) {
      if (this._rules[i]?.action === action) {
        const key = getRuleKey(this._rules[i], i);
        this._lastFiredAt.delete(key);
        this._prevFiredAt.delete(key);
      }
    }
  }

  commitCooldown(ruleId, now = Date.now(), obs = null) {
    for (let i = 0; i < this._rules.length; i++) {
      const r = this._rules[i];
      const key = getRuleKey(r, i);
      if (key === ruleId) {
        this._prevFiredAt.set(key, this._lastFiredAt.get(key) || 0);
        this._lastFiredAt.set(key, now);
        if (r.action) {
          this._prevActionAt.set(r.action, this._lastActionAt.get(r.action) || 0);
          this._lastActionAt.set(r.action, now);
          if (obs) {
            if (r.action === 'use_life_flask') {
              const lifeVital = resolveLifeFlaskVitalCurrent(obs);
              if (Number.isFinite(lifeVital)) this._lastUsedVitalByAction.set('use_life_flask', lifeVital);
              this._lifeFlaskBuffSeenSinceTap = Boolean(obs.lifeFlaskActive);
            } else if (r.action === 'use_mana_flask' && Number.isFinite(obs.manaCurrent)) {
              this._lastUsedVitalByAction.set('use_mana_flask', obs.manaCurrent);
            }
          }
        }
        return;
      }
    }
  }

  rollbackCooldown(ruleId) {
    for (let i = 0; i < this._rules.length; i++) {
      const r = this._rules[i];
      const key = getRuleKey(r, i);
      if (key === ruleId) {
        const prevRule = this._prevFiredAt.get(key) || 0;
        if (prevRule > 0) this._lastFiredAt.set(key, prevRule);
        else this._lastFiredAt.delete(key);
        this._prevFiredAt.delete(key);
        if (r.action && this._prevActionAt.has(r.action)) {
          const prevAct = this._prevActionAt.get(r.action) || 0;
          if (prevAct > 0) this._lastActionAt.set(r.action, prevAct);
          else this._lastActionAt.delete(r.action);
          this._prevActionAt.delete(r.action);
        }
        return true;
      }
    }
    return false;
  }

  evaluateDryRun(obs) {
    return this.evaluate(obs, false);
  }

  recordPendingFlaskTap(ruleId, slotKey, prevCharges, nowMs = Date.now(), prevVital = NaN, prevBuffActive = false) {
    if (!ruleId || (slotKey !== 'life' && slotKey !== 'mana')) return false;
    const ch = Number(prevCharges);
    if (!Number.isFinite(ch) || ch <= 0) return false;
    this._pendingFlaskTaps.set(slotKey, {
      ruleId,
      slotKey,
      prevCharges: ch,
      prevVital: Number.isFinite(Number(prevVital)) ? Number(prevVital) : NaN,
      prevBuffActive: prevBuffActive === true,
      dispatchedAt: nowMs,
    });
    return true;
  }

  verifyPendingFlaskTaps(obs) {
    let rolledBack = _TE_NO_ITEMS;
    if (!obs) return rolledBack;
    const now = obs.now || Date.now();

    const lastLifeAt = this._lastActionAt.get('use_life_flask') || 0;
    if (lastLifeAt > 0) {
      if (obs.lifeFlaskActive) {
        this._lifeFlaskBuffSeenSinceTap = true;
      } else if (this._lifeFlaskBuffSeenSinceTap && now - lastLifeAt >= FLASK_TAP_VERIFY_MIN_MS) {
        this._lifeFlaskBuffSeenSinceTap = false;
        this.clearActionCooldown('use_life_flask');
        if (rolledBack === _TE_NO_ITEMS) rolledBack = [];
        rolledBack.push({
          ruleId: 'life_flask',
          slotKey: 'life',
          prevCharges: 0,
          curCharges: 0,
          reason: 'buff_dropped',
        });
      }
    }

    if (this._pendingFlaskTaps.size === 0) return rolledBack;

    for (const [slotKey, tap] of this._pendingFlaskTaps.entries()) {
      const age = now - tap.dispatchedAt;
      if (age < 0 || age > FLASK_TAP_VERIFY_MAX_MS) {
        this._pendingFlaskTaps.delete(slotKey);
        continue;
      }
      const slot = resolveObsFlaskSlot(obs, slotKey);
      if (slot && slot.chargesStale === true) continue;
      const buffActive = slotKey === 'mana' ? Boolean(obs.manaFlaskActive) : Boolean(obs.lifeFlaskActive);
      const curCharges = readSlotChargeCount(slot);
      const chargesKnown = Number.isFinite(curCharges);
      const curVital = slotKey === 'mana' ? Number(obs.manaCurrent) : resolveLifeFlaskVitalCurrent(obs);
      const healed = Number.isFinite(tap.prevVital) && Number.isFinite(curVital) && curVital > tap.prevVital;

      const effectProof = !tap.prevBuffActive && (buffActive || healed);
      if (effectProof || (chargesKnown && curCharges < tap.prevCharges)) {
        this._pendingFlaskTaps.delete(slotKey);
        continue;
      }

      if (age >= FLASK_TAP_VERIFY_MIN_MS && chargesKnown && curCharges >= tap.prevCharges) {
        this._pendingFlaskTaps.delete(slotKey);
        const lastRb = this._lastFlaskRollbackAt.get(slotKey) || 0;
        if (now < lastRb || now - lastRb >= FLASK_TAP_ROLLBACK_COOLDOWN_MS) {
          this.rollbackCooldown(tap.ruleId);
          this._lastFlaskRollbackAt.set(slotKey, now);
          if (rolledBack === _TE_NO_ITEMS) rolledBack = [];
          rolledBack.push({
            ruleId: tap.ruleId,
            slotKey,
            prevCharges: tap.prevCharges,
            curCharges,
            reason: 'swallowed',
          });
        }
      }
    }
    return rolledBack;
  }

  _resolveEffectiveRuleCooldownMs(rule, obs) {
    let cdMs = Math.max(0, Number(rule.cooldownMs) || 0);
    if (rule.id === 'life_flask_critical' && rule.action === 'use_life_flask') {
      const lastVital = this._lastUsedVitalByAction.get('use_life_flask') || 0;
      const curVital = obs?.hasEternalYouth === true ? obs?.esCurrent : obs?.hpCurrent;
      const dropped = lastVital > 0 && Number.isFinite(curVital) && curVital < lastVital;
      cdMs = resolveEmergencyLifeFlaskCooldownMs(cdMs, obs, dropped);
    } else if (rule.applyRttJitter === true && obs?.latencyMs > 0) {
      cdMs += computeFlaskRttJitterMs(obs.latencyMs);
    }
    return cdMs;
  }

  evaluateAndDispatch(obs, dispatchFn, opts = null) {
    const rolledBackTaps = this.verifyPendingFlaskTaps(obs);
    const res = this.evaluate(obs, false, opts);
    const dispatched = [];
    if (!res.triggered || typeof dispatchFn !== 'function') {
      return { ...res, dispatched, rolledBackTaps };
    }
    const now = obs?.now || Date.now();
    const ruleByKey = new Map();
    for (let rIdx = 0; rIdx < this._rules.length; rIdx++) {
      const r = this._rules[rIdx];
      if (r) ruleByKey.set(getRuleKey(r, rIdx), r);
    }
    for (let i = 0; i < res.matches.length; i++) {
      const m = res.matches[i];
      const rule = ruleByKey.get(m.id);
      if (rule) {
        const cdMs = this._resolveEffectiveRuleCooldownMs(rule, obs);
        if (cdMs > 0) {
          const lastRuleAt = this._lastFiredAt.get(m.id) || 0;
          const lastActionAt = rule.sharedActionCooldown && rule.action ? this._lastActionAt.get(rule.action) || 0 : 0;
          const lastAt = Math.max(lastRuleAt, lastActionAt);
          const elapsed = now >= lastAt ? now - lastAt : cdMs;
          if (lastAt > 0 && cdMs - elapsed > 0) {
            continue;
          }
        }
      }
      let sent;
      try {
        sent = Boolean(dispatchFn(m, obs));
      } catch (_) {
        sent = false;
      }
      if (sent) {
        this.commitCooldown(m.id, now, obs);
        if (m.action === 'use_life_flask') {
          const lifeCh = readSlotChargeCount(resolveObsFlaskSlot(obs, 'life'));
          const lifeVital = resolveLifeFlaskVitalCurrent(obs);
          if (Number.isFinite(lifeCh)) {
            this.recordPendingFlaskTap(m.id, 'life', lifeCh, now, lifeVital, obs?.lifeFlaskActive === true);
          }
        } else if (m.action === 'use_mana_flask') {
          const manaCh = readSlotChargeCount(resolveObsFlaskSlot(obs, 'mana'));
          if (Number.isFinite(manaCh)) {
            this.recordPendingFlaskTap(m.id, 'mana', manaCh, now, obs?.manaCurrent, obs?.manaFlaskActive === true);
          }
        }
        dispatched.push(m);
        if (EXIT_ACTION_IDS.has(m.action)) break;
      }
    }
    return { ...res, dispatched, rolledBackTaps };
  }

  _checkRuleGate(rule, ruleKey, conds, obs, now, collectTraces, traces) {
    if (
      obs.isCI === true &&
      obs.hasEternalYouth !== true &&
      (rule.action === 'use_life_flask' || LIFE_FLASK_AILMENT_IDS.has(ruleKey))
    ) {
      this._clearRuleHolds(ruleKey, conds.length);
      if (collectTraces) {
        traces.push({ id: ruleKey, action: rule.action, matched: false, detail: 'CI active (life flask skipped)' });
      }
      return false;
    }
    if (rule.action === 'use_life_flask') {
      const wasteReason = getLifeFlaskWasteBlockReason(obs);
      if (wasteReason) {
        this._clearRuleHolds(ruleKey, conds.length);
        if (collectTraces) {
          traces.push({
            id: ruleKey,
            action: rule.action,
            matched: false,
            detail: `life flask blocked (${wasteReason})`,
          });
        }
        return false;
      }
    }
    const reserveHp = Number(rule.reserveLastChargeEmergencyHp);
    const lifeUsesAvailable =
      Number.isFinite(obs.lifeFlaskTotalUses) && obs.lifeFlaskTotalUses >= 0
        ? obs.lifeFlaskTotalUses
        : obs.lifeFlaskUsesLeft;
    const lifeVitalPct = obs.hasEternalYouth === true ? obs.esPct : obs.hpPct;
    if (
      rule.action === 'use_life_flask' &&
      Number.isFinite(reserveHp) &&
      reserveHp > 0 &&
      lifeUsesAvailable === 1 &&
      Number.isFinite(lifeVitalPct) &&
      lifeVitalPct > reserveHp
    ) {
      this._clearRuleHolds(ruleKey, conds.length);
      if (collectTraces) {
        traces.push({
          id: ruleKey,
          action: rule.action,
          matched: false,
          detail: `last charge reserved for <=${reserveHp}% HP`,
        });
      }
      return false;
    }
    if (obs.isPeaceful && !rule.allowInPeacefulArea) {
      this._clearRuleHolds(ruleKey, conds.length);
      if (collectTraces) {
        traces.push({ id: ruleKey, action: rule.action, matched: false, detail: 'peaceful area' });
      }
      return false;
    }

    const cdMs = this._resolveEffectiveRuleCooldownMs(rule, obs);
    const lastRuleAt = this._lastFiredAt.get(ruleKey) || 0;
    const lastActionAt = rule.sharedActionCooldown && rule.action ? this._lastActionAt.get(rule.action) || 0 : 0;
    const lastAt = Math.max(lastRuleAt, lastActionAt);
    const elapsed = now >= lastAt ? now - lastAt : cdMs;
    const remMs = lastAt > 0 ? Math.max(0, cdMs - elapsed) : 0;
    if (remMs > 0) {
      this._clearRuleHolds(ruleKey, conds.length);
      if (collectTraces) {
        traces.push({ id: ruleKey, action: rule.action, matched: false, onCooldown: true, remainingMs: remMs });
      }
      return false;
    }
    return conds.length > 0;
  }

  _evalRuleConditions(rule, ruleKey, conds, obs, now, collectTraces) {
    const logic = String(rule.logic || 'all').toLowerCase();
    let ruleMatched = logic === 'all' || logic === 'not';
    const condDetails = collectTraces ? [] : null;

    for (let cIdx = 0; cIdx < conds.length; cIdx++) {
      const cond = conds[cIdx];
      const res = evalCondition(cond, obs, collectTraces);
      let matched = res.matched;

      if (cond.holdMs > 0) {
        const holdKey = `${ruleKey}:${cIdx}`;
        if (matched) {
          let start = this._holdSince.get(holdKey);
          if (!start || now < start) {
            start = now;
            this._holdSince.set(holdKey, start);
          }
          matched = now - start >= cond.holdMs;
        } else {
          this._holdSince.delete(holdKey);
          matched = false;
        }
      }

      if (condDetails) condDetails.push(res.detail);
      if (logic === 'all' && !matched) {
        ruleMatched = false;
        this._clearRuleHolds(ruleKey, conds.length, cIdx + 1);
        break;
      }
      if (logic === 'any' && matched) {
        ruleMatched = true;
        this._clearRuleHolds(ruleKey, conds.length, cIdx + 1);
        break;
      }
      if (logic === 'not' && matched) {
        ruleMatched = false;
        this._clearRuleHolds(ruleKey, conds.length, cIdx + 1);
        break;
      }
    }
    if (!collectTraces) {
      _evalRuleScratch.ruleMatched = ruleMatched;
      _evalRuleScratch.condDetails = null;
      return _evalRuleScratch;
    }
    return { ruleMatched, condDetails };
  }

  evaluate(obs, commit = true, opts = null) {
    const now = obs?.now || Date.now();
    const collectTraces = opts?.collectTraces !== false;
    const traces = collectTraces ? [] : _TE_NO_ITEMS;
    let matches = collectTraces ? [] : _TE_NO_ITEMS;

    const nonActionableVitals =
      obs?.vitalsValid === false ||
      (obs?.hpMax !== undefined &&
        (Number(obs.hpMax) <= 0 || (obs.isCI && !obs.isCiEbMom && Number(obs.esMax ?? 0) <= 0)));
    if (!obs || !obs.inGame || !obs.isAlive || nonActionableVitals) {
      if (this._holdSince.size > 0) this._holdSince.clear();
      if (!collectTraces) return _TE_NO_MATCH_RESULT;
      return { triggered: false, winningRule: null, matches, traces };
    }

    for (let rIdx = 0; rIdx < this._rules.length; rIdx++) {
      const rule = this._rules[rIdx];
      if (!rule || !rule.enabled) continue;

      const ruleKey = getRuleKey(rule, rIdx);
      const conds = Array.isArray(rule.conditions) ? rule.conditions : [];
      if (!this._checkRuleGate(rule, ruleKey, conds, obs, now, collectTraces, traces)) continue;

      const { ruleMatched, condDetails } = this._evalRuleConditions(rule, ruleKey, conds, obs, now, collectTraces);

      if (collectTraces) {
        traces.push({
          id: ruleKey,
          name: rule.name || ruleKey,
          action: rule.action,
          matched: ruleMatched,
          details: condDetails || [],
        });
      }

      if (ruleMatched) {
        const matchDetails =
          condDetails || conds.map((c) => evalCondition(c, obs, true).detail).filter((d) => Boolean(d));
        if (matches === _TE_NO_ITEMS) matches = [];
        matches.push({ rule, id: ruleKey, action: rule.action, details: matchDetails });
        if (commit) {
          this.commitCooldown(ruleKey, now, obs);
        }
      }
    }

    if (!collectTraces && matches.length === 0) return _TE_NO_MATCH_RESULT;
    return {
      triggered: matches.length > 0,
      winningRule: matches[0] || null,
      matches,
      traces,
    };
  }
}

export function createTriggerEngine(rules = []) {
  return new TriggerEngine(rules);
}

export default {
  FLASKS_INVENTORY_ID,
  STATUS_EFFECT_GROUPS,
  STATUS_GROUP_ALIASES,
  hasAilmentGroup,
  computeEffectiveVitals,
  resetTriggerEngineCaches,
  TriggerEngine,
  createTriggerEngine,
};
