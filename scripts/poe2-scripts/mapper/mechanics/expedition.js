import {
  poe2,
  POE2Cache,
  isPassiveBoneWallEntity,
  isEncounterDaemonEntity,
  isFriendlyMonsterNpcEntity,
  isMonsterEmergingEntity,
} from '../../poe2_cache.js';
import { getComponent } from '../../ui_tree.js';
import {
  OFFSETS,
  getGameUi,
  isUserPtr,
  isInGameMemorySafe,
  isUiElementPlacedForClick,
  r64,
  ru32,
  ri32,
  readStdWString,
  readControlName,
  readAreaMapMods,
} from '../../core/offsets.js';
import {
  computeExpeditionGeometry,
  oilWellEffectiveRadius,
  isInsideDetonatorExclusion,
  matchChainExplosive,
  classifyExpeditionRelicMods,
  getCachedExpeditionGeodesicModel,
} from '../../core/expedition_geodesic.js';
import { PALETTE, colorToU32, rawDrawText } from '../../core/imgui_theme.js';
import {
  PACKET_CAPS,
  buildInteractPacket,
  buildVerisiumSelectPacket,
  buildVerisiumCommitPacket,
  buildVerisiumCraftPacket,
  sendPacketSafe,
  isValidServerEntityId,
} from '../../core/packets.js';
import { SessionLedger } from '../../core/session_ledger.js';
import { hasCursorItem } from '../../inventory.js';
import { hasFreezeImmunityBuff } from '../../core/trigger_engine.js';
import { MI } from '../../movement_intents.js';
import { S, MOV, getAreaDisplayName, log, registerResetHook } from '../state.js';
import { registerDeadlineShift, shiftTime } from '../../core/session/clock.js';

export const EXP2_REACH = 20;
export const EXP2_ACT_REACH = 60;
export const EXP2_FIGHT_RADIUS = 95;
export const EXP2_WIDE_FIGHT_RADIUS = 200;
export const EXP2_TOTAL_TIMEOUT = 180000;
export const VERISIUM_PANEL_SETTLE_MS = 2000;
const VERISIUM_SELECT_RTT_MS = 280;
const EXPLOSIVE_PLAN_THROTTLE_MS = 3500;
const RELIC_MODS_REFRESH_MS = 4000;
const EXP2_WALK_REISSUE_MS = 450;
const EXP2_FIGHT_CALM_MS = 2500;
const EXP2_FIGHT_GRACE_MS = 3000;
const EXP2_FIGHT_CAP_MS = 25000;
const EXP2_UI_POLL_MS = 150;
const EXP_HARD_CC_BUFF_IDS = new Set([
  'frozen',
  'cold_damage_and_freeze',
  'sanctum_frozen',
  'stun_display_buff',
  'heavy_stun',
  'heavy_stunned',
  'petrified',
  'petrification_statue_gaze',
]);

let _exp2WalkAt = 0;
let _exp2FightCalmAt = 0;
let _exp2UiPollAt = 0;
let _exp2BestDist = Infinity;
let _exp2BestAt = 0;
let _grandExpCacheKey = '';
let _grandExpCacheVal = false;
let _relicModsCacheArea = -1;
let _relicModsCacheAt = 0;
const _relicModsById = new Map();
let _lastPlanSig = '';
const EXP2_WALK_STALL_MS = 10000;
const EXP2_WALK_HARD_CAP_MS = 30000;

function isExpeditionWorldSafe() {
  return !POE2Cache.inLoadingTransition && (!poe2 || isInGameMemorySafe(poe2));
}

function isExpeditionPlayerAliveFinite(player) {
  if (!player) return false;
  if (
    player.isAlive === false ||
    player.isDead === true ||
    (Number.isFinite(player.healthMax) && player.healthMax > 0 && (Number(player.healthCurrent) || 0) <= 0)
  ) {
    return false;
  }
  return Number.isFinite(player.gridX) && Number.isFinite(player.gridY);
}

function isExpeditionPlayerHardCC(player) {
  const buffs = Array.isArray(player?.buffs) ? player.buffs : null;
  if (!buffs || buffs.length === 0) return false;
  const freezeImmune = hasFreezeImmunityBuff(buffs);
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
    if (EXP_HARD_CC_BUFF_IDS.has(base)) return true;
  }
  return false;
}

function resetExpeditionRuntimeCaches() {
  _exp2WalkAt = 0;
  _exp2FightCalmAt = 0;
  _exp2UiPollAt = 0;
  _exp2BestDist = Infinity;
  _exp2BestAt = 0;
  _grandExpCacheKey = '';
  _grandExpCacheVal = false;
  _relicModsCacheArea = -1;
  _relicModsCacheAt = 0;
  _relicModsById.clear();
  _lastPlanSig = '';
}
registerResetHook(resetExpeditionRuntimeCaches);

registerDeadlineShift('expedition', (gap) => {
  S.exp2StartAt = shiftTime(S.exp2StartAt, gap);
  S.exp2OpenedAt = shiftTime(S.exp2OpenedAt, gap);
  S.exp2SelSentAt = shiftTime(S.exp2SelSentAt, gap);
  S.exp2FightStartAt = shiftTime(S.exp2FightStartAt, gap);
  _exp2BestAt = shiftTime(_exp2BestAt, gap);
  _exp2FightCalmAt = shiftTime(_exp2FightCalmAt, gap);
});

export const EXPEDITION_MUST_AVOID_MODS = Object.freeze([
  { id: 'ImmunePhysicalDamage', rx: /immune\s+to\s+physical/i, category: 'immune_phys', severity: 'build' },
  { id: 'ImmuneFireDamage', rx: /immune\s+to\s+fire/i, category: 'immune_fire', severity: 'build' },
  { id: 'ImmuneColdDamage', rx: /immune\s+to\s+cold/i, category: 'immune_cold', severity: 'build' },
  { id: 'ImmuneLightningDamage', rx: /immune\s+to\s+lightning/i, category: 'immune_lightning', severity: 'build' },
  { id: 'ImmuneChaosDamage', rx: /immune\s+to\s+chaos/i, category: 'immune_chaos', severity: 'build' },
  { id: 'ImmuneToPoison', rx: /immune\s+to\s+poison/i, category: 'ailment', severity: 'soft' },
  { id: 'ImmuneToBleed', rx: /immune\s+to\s+bleed/i, category: 'ailment', severity: 'soft' },
  { id: 'ImmuneToIgnite', rx: /immune\s+to\s+ignite/i, category: 'ailment', severity: 'soft' },
  { id: 'ImmuneToFreeze', rx: /immune\s+to\s+freeze/i, category: 'ailment', severity: 'soft' },
  { id: 'ImmuneToChill', rx: /immune\s+to\s+chill/i, category: 'ailment', severity: 'soft' },
  { id: 'ImmuneToShock', rx: /immune\s+to\s+shock/i, category: 'ailment', severity: 'soft' },
  { id: 'ImmuneToElectrocute', rx: /immune\s+to\s+electrocute/i, category: 'ailment', severity: 'soft' },
  {
    id: 'CannotBeCrit',
    rx: /cannot\s+(?:receive|be).*critical|take\s+no\s+extra\s+damage\s+from\s+critical/i,
    category: 'crit',
    severity: 'build',
  },
  {
    id: 'CannotBeLeechedFrom',
    rx: /cannot\s+be\s+leeched|life\s+and\s+mana\s+cannot\s+be\s+leeched/i,
    category: 'leech',
    severity: 'hard',
  },
  { id: 'ImmuneToCurses', rx: /unaffected\s+by\s+curses|immune\s+to\s+curses/i, category: 'curse', severity: 'soft' },
  {
    id: 'CullPlayersOnHit',
    rx: /kill\s+players.*(?:below|under)\s+\d+%\s+life|\bcull(?:ing|ed|s)?\b/i,
    category: 'cull',
    severity: 'hard',
  },
  { id: 'MonstersAlwaysCrit', rx: /hits\s+are\s+always\s+critical/i, category: 'crit_taken', severity: 'hard' },
  {
    id: 'MonstersOverwhelmPhysical',
    rx: /overwhelm.*physical\s+damage\s+reduction/i,
    category: 'overwhelm',
    severity: 'hard',
  },
  {
    id: 'MonstersIgnoreArmour',
    rx: /ignore\s+armour|hits\s+pierce\s+armour/i,
    category: 'armour_pierce',
    severity: 'soft',
  },
  {
    id: 'CannotRecoverLife',
    rx: /cannot\s+regenerate\s+life|no\s+life\s+recovery/i,
    category: 'recovery',
    severity: 'hard',
  },
  {
    id: 'CannotRegenerateEnergyShield',
    rx: /cannot\s+regenerate\s+energy\s+shield/i,
    category: 'es_recovery',
    severity: 'build',
  },
  {
    id: 'ReducedFlaskCharges',
    rx: /reduced\s+flask\s+charges\s+gained|cannot\s+gain\s+flask\s+charges/i,
    category: 'flask',
    severity: 'soft',
  },
  {
    id: 'StealChargesOnHit',
    rx: /steal\s+power,\s+frenzy.*charges|remove.*charges\s+on\s+hit/i,
    category: 'charges',
    severity: 'hard',
  },
  {
    id: 'MonstersBlockSpellsAndAttacks',
    rx: /block\s+spell\s+and\s+attack|\+\d+%\s+chance\s+to\s+block/i,
    category: 'block',
    severity: 'soft',
  },
  { id: 'AvoidAllElementalAilments', rx: /avoid\s+elemental\s+ailments/i, category: 'ailment', severity: 'soft' },
  { id: 'MonstersHinderOnHit', rx: /hinder\s+on\s+hit/i, category: 'cc', severity: 'soft' },
  { id: 'MonstersPoisonOnHit', rx: /poison\s+on\s+hit/i, category: 'chaos_dot', severity: 'soft' },
  { id: 'MonstersBleedOnHit', rx: /inflict\s+bleeding\s+on\s+hit/i, category: 'phys_dot', severity: 'soft' },
  { id: 'MonstersCorruptedBlood', rx: /corrupted\s+blood\s+on\s+hit/i, category: 'phys_dot', severity: 'soft' },
  { id: 'MonstersGainLifeOnHit', rx: /gain.*life\s+on\s+hit/i, category: 'sustain', severity: 'soft' },
  {
    id: 'MonstersRegenLifePercent',
    rx: /regenerate\s+\d+(?:\.\d+)?%\s+of\s+life\s+per\s+second/i,
    category: 'regen',
    severity: 'hard',
  },
  {
    id: 'PlayersTakeExtraChaosDamage',
    rx: /gain\s+\d+%\s+of\s+.*damage\s+as\s+extra\s+chaos/i,
    category: 'chaos_burst',
    severity: 'soft',
  },
]);

function flattenRelicModsInput(modsInput) {
  if (!modsInput) return [];
  const out = [];
  const pushEntry = (entry) => {
    if (!entry) return;
    if (typeof entry === 'string') {
      const parts = entry.split(/\r?\n/);
      for (let i = 0; i < parts.length; i++) {
        const t = parts[i].trim();
        if (t) out.push(t);
      }
      return;
    }
    if (typeof entry === 'object') {
      const primary = String(entry.name || entry.id || '').trim();
      const display = String(entry.displayName || entry.text || entry.description || '').trim();
      if (primary) out.push(primary);
      if (display && display !== primary) {
        const parts = display.split(/\r?\n/);
        for (let i = 0; i < parts.length; i++) {
          const t = parts[i].trim();
          if (t && t !== primary) out.push(t);
        }
      }
    }
  };

  if (typeof modsInput === 'string') {
    pushEntry(modsInput);
    return out;
  }
  if (Array.isArray(modsInput)) {
    for (let i = 0; i < modsInput.length; i++) pushEntry(modsInput[i]);
    return out;
  }
  if (typeof modsInput === 'object') {
    const buckets = [
      modsInput.implicitMods,
      modsInput.explicitMods,
      modsInput.enchantMods,
      modsInput.hellscapeMods,
      modsInput.rareMods,
    ];
    for (let bi = 0; bi < buckets.length; bi++) {
      const arr = buckets[bi];
      if (!Array.isArray(arr)) continue;
      for (let i = 0; i < arr.length; i++) pushEntry(arr[i]);
    }
  }
  return out;
}

export function checkExpeditionRelicMods(modsInput, buildFingerprint = null) {
  const lines = flattenRelicModsInput(modsInput);

  const blocked = [];
  const dmgTypes = buildFingerprint?.damageTypes || null;
  const isCI = Boolean(buildFingerprint?.ci || buildFingerprint?.isCI);
  const isES = Boolean(buildFingerprint?.esRecovery || buildFingerprint?.isES);

  for (let li = 0; li < lines.length; li++) {
    const trimmed = lines[li];
    for (let ri = 0; ri < EXPEDITION_MUST_AVOID_MODS.length; ri++) {
      const rule = EXPEDITION_MUST_AVOID_MODS[ri];
      if (!rule.rx.test(trimmed)) continue;

      if (rule.severity === 'hard') {
        blocked.push(rule.id);
        continue;
      }
      if (rule.id === 'CannotRegenerateEnergyShield' && (isCI || isES)) {
        blocked.push(rule.id);
        continue;
      }
      if (rule.category.startsWith('immune_')) {
        const elem = rule.category.slice('immune_'.length);
        if (!dmgTypes || dmgTypes.length === 0 || dmgTypes.includes(elem)) {
          blocked.push(rule.id);
        }
        continue;
      }
      if (rule.id === 'CannotBeCrit' && (buildFingerprint?.crit || buildFingerprint?.isCrit)) {
        blocked.push(rule.id);
      }
      if (
        rule.id === 'PlayersTakeExtraChaosDamage' &&
        !isCI &&
        (buildFingerprint?.lowChaosRes || buildFingerprint?.isLowChaosRes)
      ) {
        blocked.push(rule.id);
      }
    }
  }

  const vetoTags = new Set(['cull_20', 'no_leech', 'always_crit', 'elite_regen']);
  if (!dmgTypes || dmgTypes.length === 0) {
    vetoTags.add('immune_phys');
    vetoTags.add('immune_fire');
    vetoTags.add('immune_cold');
    vetoTags.add('immune_lightning');
    vetoTags.add('immune_chaos');
  } else {
    for (let i = 0; i < dmgTypes.length; i++) vetoTags.add(`immune_${dmgTypes[i]}`);
  }
  if (buildFingerprint?.crit || buildFingerprint?.isCrit) vetoTags.add('no_crit');
  if (buildFingerprint?.evasion || buildFingerprint?.isEvasion) vetoTags.add('cannot_evade');
  if (!isCI && (buildFingerprint?.lowChaosRes || buildFingerprint?.isLowChaosRes)) {
    vetoTags.add('extra_chaos');
    vetoTags.add('added_chaos');
    vetoTags.add('pen_chaos');
  }
  const keyClass = classifyExpeditionRelicMods(lines, vetoTags);
  if (keyClass.veto) {
    for (let i = 0; i < keyClass.matchedKeys.length; i++) blocked.push(keyClass.matchedKeys[i]);
  }

  return {
    safe: blocked.length === 0,
    blocked: [...new Set(blocked)],
    isDoubledMonsters: keyClass.isDoubledMonsters,
    riskScore: keyClass.riskScore,
    upsideScore: keyClass.upsideScore || 0,
    upsideKeys: Array.isArray(keyClass.upsideKeys) ? keyClass.upsideKeys : [],
  };
}

export function parseExpeditionPlacementHud(hudLines) {
  const out = {
    toggleVisible: false,
    open: false,
    placed: 0,
    maxExplosives: 0,
    remaining: 0,
    countValid: false,
  };
  if (!Array.isArray(hudLines) || hudLines.length === 0) return out;
  for (let i = 0; i < hudLines.length; i++) {
    const clean = String(hudLines[i] || '')
      .replace(/<[^>]+>\{([^}]*)\}/g, '$1')
      .replace(/<[^>]+>/g, '')
      .trim();
    if (!clean) continue;
    const low = clean.toLowerCase();
    if (low === 'place explosives') {
      out.toggleVisible = true;
      continue;
    }
    if (low.includes('placing explosives') || low.includes('undo placement')) {
      out.open = true;
    }
    const m = clean.match(/explosives\s+placed\s*:\s*(-?\d+)\s*\/\s*(-?\d+)/i);
    if (m) {
      const p = Number(m[1]);
      const mx = Number(m[2]);
      if (Number.isFinite(p) && Number.isFinite(mx) && p >= 0 && mx > 0 && p <= mx) {
        out.placed = p;
        out.maxExplosives = mx;
        out.remaining = Math.max(0, mx - p);
        out.countValid = true;
        out.open = true;
      } else {
        out.countValid = false;
        out.remaining = 0;
      }
    }
  }
  return out;
}

export const EXP2_VALUE = Object.freeze({
  'Mirror of Kalandra': 43000,
  "Hinekora's Lock": 8400,
  "Aldur's Saga": 340,
  'Perfect Flux': 290,
  'Perfect Chaos Orb': 158,
  "Kolr's Hunt": 156,
  'Thaumaturgic Flux (Level 20)': 113,
  'Divine Orb': 100,
  'Perfect Exalted Orb': 92,
  "Olroth's Saga": 80,
  'Transcendent Alloy': 80,
  "Astrid's Creativity": 65,
  "Uhtred's Sidereus": 54,
  'Sovereign Alloy': 53,
  "Hedgewitch Assandra's Rune of Wisdom": 38,
  'Void Flux': 37,
  "Medved's Tending": 33,
  "Vorana's Carnage": 31,
  "Farrul's Rune of the Chase": 28,
  "The Runebinder's Alloy": 28,
  "Serle's Triumph": 22,
  "Perfect Jeweller's Orb": 20,
  'Celestial Alloy': 18,
  'Blazing Flux': 13,
  'Chilling Flux': 12,
  "Medved's Saga": 12,
  "Vorana's Saga": 12,
  "The Runefather's Alloy": 12,
  "Countess Seske's Rune of Archery": 11,
  'Ire of Aldur': 10,
  'Crackling Flux': 9,
  "Saqawal's Rune of Memory": 8,
  'Betrayal of Aldur': 8,
  "Courtesan Mannan's Rune of Cruelty": 7,
  'Orb of Annulment': 7,
  'Breath of Aldur': 5,
  'Greater Chaos Orb': 3,
  'Passion of Aldur': 3,
  "Thane Girt's Rune of Wildness": 2.5,
  "Gemcutter's Prism": 2,
  'Uncut Spirit Gem': 1.5,
  'Vaal Orb': 1,
  'Chaos Orb': 1,
  'Exalted Orb': 1,
  'Greater Exalted Orb': 1,
  "Greater Jeweller's Orb": 1,
  "Artificer's Orb": 1,
  "Arcanist's Etcher": 1,
  "Glassblower's Bauble": 1,
  'Orb of Chance': 1,
  'Orb of Alchemy': 0.6,
  'Regal Orb': 0.5,
  "Lesser Jeweller's Orb": 0.5,
  'Orb of Transmutation': 0.1,
  'Orb of Augmentation': 0.1,
  "Blacksmith's Whetstone": 0.1,
});

const EXP2_VERISIUM = new Set([
  'Verisium Pile',
  'Powered by Verisium',
  'Verisium Manifestations',
  'Remnants of Kalguur',
]);

export function parseOfferStack(rawName) {
  const s = String(rawName || '').trim();
  const m = s.match(/^(\d+)\s*[xX]\s+(.+)$/);
  if (m) {
    return {
      count: Math.max(1, parseInt(m[1], 10) || 1),
      baseName: m[2].trim(),
    };
  }
  return { count: 1, baseName: s };
}

export function exp2BaseValue(baseName) {
  const name = String(baseName || '').trim();
  if (!name) return 0.2;

  try {
    if (typeof POE2Cache?.getItemPriceChaos === 'function') {
      const liveChaos = Number(POE2Cache.getItemPriceChaos(name));
      if (Number.isFinite(liveChaos) && liveChaos > 0) {
        return liveChaos;
      }
    }
  } catch (_) {}

  if (Object.prototype.hasOwnProperty.call(EXP2_VALUE, name)) {
    return EXP2_VALUE[name];
  }
  if (/\[Rarity\|Unique\]|Very Rare Unique/i.test(name)) return 15;
  if (/Uncut (Skill|Support) Gem/i.test(name)) return 3;
  if (/\bRune\b/i.test(name)) return 3;
  if (/\bFlux\b/i.test(name)) return 0.8;
  if (EXP2_VERISIUM.has(name)) return 0.01;
  return 0.2;
}

export function exp2OfferValue(offer) {
  const raw = typeof offer === 'string' ? offer : offer?.uiName || offer?.name || '';
  const parsed = parseOfferStack(raw);
  const explicitCount = typeof offer === 'object' && offer ? Number(offer.stackCount || offer.count || 0) : 0;
  const count = explicitCount > 1 ? explicitCount : parsed.count;
  const cleanName =
    typeof offer === 'object' && offer?.name && !/^\d+\s*[xX]\s+/.test(offer.name)
      ? offer.name.trim()
      : parsed.baseName;
  return exp2BaseValue(cleanName) * count;
}

export function rankVerisiumOffers(offers, maxRunes = 0) {
  const list = Array.isArray(offers) ? offers.slice() : [];
  const filtered = maxRunes > 0 ? list.filter((o) => !o.runeCount || o.runeCount <= maxRunes) : list;
  const pool = filtered.length > 0 ? filtered : list;

  return pool
    .map((o) => {
      const parsed = parseOfferStack(o.uiName || o.name || '');
      const explicitCount = Number(o.stackCount || o.count || 0);
      const count = explicitCount > 1 ? explicitCount : parsed.count;
      const ev = exp2OfferValue({ ...o, stackCount: count });
      return {
        ...o,
        baseName: parsed.baseName,
        stackCount: count,
        ev,
      };
    })
    .sort((a, b) => b.ev - a.ev || (b.runeCount || 0) - (a.runeCount || 0));
}

function matchesGrandExpeditionObjective(obj) {
  if (!obj || typeof obj !== 'object') return false;
  if (Array.isArray(obj)) {
    return obj.some(
      (o) =>
        String(o?.key || o?.id || o?.name || o?.type || '') === 'GrandExpedition' ||
        /Grand\s*Expedition/i.test(String(o?.text || ''))
    );
  }
  if (Array.isArray(obj.content)) {
    if (
      obj.content.some(
        (c) =>
          String(c?.id || c?.key || c?.name || '') === 'GrandExpedition' ||
          /Grand\s*Expedition/i.test(String(c?.text || ''))
      )
    ) {
      return true;
    }
  }
  if (obj.mainObjective) {
    const m = obj.mainObjective;
    if (
      String(m.id || m.name || '') === 'GrandExpedition' ||
      /Grand\s*Expedition/i.test(String(m.text || m.objective || ''))
    ) {
      return true;
    }
  }
  return Object.prototype.hasOwnProperty.call(obj, 'GrandExpedition');
}

export function grandExpeditionMap(objectivesOverride) {
  try {
    if (objectivesOverride && typeof objectivesOverride === 'object') {
      return matchesGrandExpeditionObjective(objectivesOverride);
    }
    if (!isExpeditionWorldSafe()) return false;
    const ai = POE2Cache.getArea
      ? POE2Cache.getArea()
      : typeof poe2?.getAreaInfo === 'function'
        ? poe2.getAreaInfo()
        : null;
    if (ai && /Grand\s*Expedition/i.test(`${ai.areaId || ''} ${getAreaDisplayName(ai)}`)) return true;
    const ac = typeof POE2Cache.getAreaChangeCount === 'function' ? POE2Cache.getAreaChangeCount() : 0;
    const cacheKey = `${ac}:${ai?.areaId || ''}:${ai?.areaInstance ?? ''}`;
    if (_grandExpCacheKey === cacheKey) return _grandExpCacheVal;
    let res = false;
    if (typeof poe2?.getMapObjectives === 'function') {
      res = matchesGrandExpeditionObjective(poe2.getMapObjectives());
    }
    _grandExpCacheKey = cacheKey;
    _grandExpCacheVal = res;
    return res;
  } catch (_) {
    return false;
  }
}

function readUiKids(el) {
  const out = [];
  if (!isUserPtr(el)) return out;
  const f = r64(poe2, el + OFFSETS.UI.ChildrenFirst);
  const l = r64(poe2, el + OFFSETS.UI.ChildrenLast);
  if (!isUserPtr(f) || !isUserPtr(l) || l <= f) return out;
  const span = l - f;
  if (span % 8 !== 0 || span > 8192 * 8) return out;
  const n = Math.min(2048, Math.floor(span / 8));
  for (let i = 0; i < n; i++) {
    const c = r64(poe2, f + i * 8);
    if (isUserPtr(c)) out.push(c);
  }
  return out;
}

function uiIsVisible(el) {
  const flags = ru32(poe2, el + OFFSETS.UI.Flags);
  if (flags === null) return false;
  return ((flags >>> 0) & (1 << OFFSETS.UI.VisibleBit)) !== 0;
}

function uiIsInteractive(el) {
  const flags = ru32(poe2, el + OFFSETS.UI.Flags);
  if (flags === null) return false;
  return ((flags >>> 0) & 0x40000) !== 0;
}

export function findExpedition2Window() {
  try {
    if (POE2Cache.inLoadingTransition || (poe2 && !isInGameMemorySafe(poe2))) return 0;
    if (typeof poe2?.readMemory !== 'function') return 0;
    const root = getGameUi(poe2);
    if (!isUserPtr(root)) return 0;
    const queue = readUiKids(root);
    const seen = new Set(queue);
    let head = 0;
    let visited = 0;
    while (head < queue.length && visited < 1024) {
      visited++;
      const el = queue[head++];
      if (!isUserPtr(el) || !uiIsVisible(el)) continue;
      const nm = readControlName(poe2, el);
      if (nm && /Expedition2Window|Runeshape/i.test(nm)) return el;
      const kids = readUiKids(el);
      for (let i = 0; i < kids.length; i++) {
        if (!seen.has(kids[i])) {
          seen.add(kids[i]);
          queue.push(kids[i]);
        }
      }
    }
  } catch (_) {
    return 0;
  }
  return 0;
}

export function closeExpedition2Window() {
  const win = findExpedition2Window();
  if (!isUserPtr(win)) return false;

  try {
    let closeBtn = 0;
    const queue = readUiKids(win);
    const seen = new Set(queue);
    let head = 0;
    let visited = 0;
    while (head < queue.length && visited < 200) {
      visited++;
      const el = queue[head++];
      if (!isUserPtr(el) || !uiIsVisible(el)) continue;
      const nm = readControlName(poe2, el);
      if (nm && /Close|Exit|Cancel|Dismiss/i.test(nm)) {
        closeBtn = el;
        break;
      }
      if (!closeBtn && uiIsInteractive(el)) {
        const txt = readStdWString(poe2, el + OFFSETS.UI.StdWString);
        if (txt && /^(?:x|close|cancel|exit)$/i.test(txt.trim())) {
          closeBtn = el;
          break;
        }
      }
      const kids = readUiKids(el);
      for (let i = 0; i < kids.length; i++) {
        if (!seen.has(kids[i])) {
          seen.add(kids[i]);
          queue.push(kids[i]);
        }
      }
    }

    if (isUserPtr(closeBtn) && isUiElementPlacedForClick(poe2, closeBtn)) {
      if (typeof poe2?.clickUiElementBg === 'function' && poe2.clickUiElementBg(closeBtn)) {
        return true;
      }
      if (typeof poe2?.clickUiElement === 'function' && poe2.clickUiElement(closeBtn)) {
        return true;
      }
    }
  } catch (_) {
    return false;
  }

  return false;
}

export function exp2OfferedFromUI() {
  S.exp2CatalogAlive = false;
  if (POE2Cache.inLoadingTransition || (poe2 && !isInGameMemorySafe(poe2))) return null;

  try {
    if (typeof poe2?.getExpedition2Offered === 'function') {
      const raw = poe2.getExpedition2Offered();
      if (Array.isArray(raw) && raw.length > 0) {
        S.exp2CatalogAlive = true;
        return raw.map((o) => {
          const uiName = String(o.uiName || o.name || '');
          const parsed = parseOfferStack(uiName);
          const explicitCount = Number(o.stackCount || o.count || 0);
          const count = explicitCount > 1 ? explicitCount : parsed.count;
          return {
            name: parsed.baseName,
            uiName,
            stackCount: count,
            catalogIdx: Number.isInteger(o.index) && o.index >= 0 ? o.index : -1,
            runeCount: o.runeCount || 0,
            recipePtr: o.address ?? o.recipePtr ?? 0,
            computed: true,
          };
        });
      }
    }
  } catch (_) {}

  if (typeof poe2?.readMemory !== 'function') return null;
  let catalog = [];
  try {
    const raw = typeof poe2?.getExpedition2Recipes === 'function' ? poe2.getExpedition2Recipes() : null;
    if (Array.isArray(raw)) catalog = raw;
  } catch (_) {
    catalog = [];
  }
  if (catalog.length > 0) S.exp2CatalogAlive = true;

  const win = findExpedition2Window();
  if (!isUserPtr(win)) return null;

  let rows = [];
  const bfs = [win];
  const seen = new Set(bfs);
  let head = 0;
  let visited = 0;
  while (head < bfs.length && visited < 200) {
    visited++;
    const cur = bfs[head++];
    const kids = readUiKids(cur);
    if (kids.length >= 1 && kids.length <= 1024) {
      const candidateRows = kids.filter((k) => {
        if (!uiIsVisible(k)) return false;
        const tk = readUiKids(k);
        if (tk.length === 0) return false;
        const txt = readStdWString(poe2, tk[0] + OFFSETS.UI.StdWString);
        const p528 = r64(poe2, k + OFFSETS.EXPEDITION2.RecipeRowPtr);
        const rowPtr = isUserPtr(p528) ? p528 : r64(poe2, k + (OFFSETS.EXPEDITION2.RecipeRowPtrLegacy ?? 0x530));
        return Boolean(txt) || isUserPtr(rowPtr);
      });
      if (candidateRows.length > rows.length) {
        rows = candidateRows;
      }
    }
    for (let i = 0; i < kids.length; i++) {
      if (!seen.has(kids[i])) {
        seen.add(kids[i]);
        bfs.push(kids[i]);
      }
    }
  }

  if (rows.length === 0) return null;

  const byName = new Map();
  for (const r of catalog) {
    if (!r || !r.name) continue;
    const k = String(r.name).trim().toLowerCase();
    if (!byName.has(k)) byName.set(k, []);
    byName.get(k).push(r);
  }

  const offered = [];
  for (const row of rows) {
    const tk = readUiKids(row);
    const nameEl = tk[0];
    if (!isUserPtr(nameEl)) continue;
    const uiName = readStdWString(poe2, nameEl + OFFSETS.UI.StdWString);
    if (!uiName) continue;

    const p528 = r64(poe2, row + OFFSETS.EXPEDITION2.RecipeRowPtr);
    const rowPtr = isUserPtr(p528) ? p528 : r64(poe2, row + (OFFSETS.EXPEDITION2.RecipeRowPtrLegacy ?? 0x530));
    const parsed = parseOfferStack(uiName);
    const tileRunes = Math.max(0, tk.length - 1);

    let cands = byName.get(parsed.baseName.toLowerCase()) || [];
    if (cands.length > 1 && isUserPtr(rowPtr)) {
      const byPtr = cands.filter((r) => r.address === rowPtr || r.rowPtr === rowPtr);
      if (byPtr.length > 0) cands = byPtr;
    }
    if (cands.length > 1 && tileRunes > 0) {
      const byRune = cands.filter((r) => r.runeCount === tileRunes);
      if (byRune.length > 0) cands = byRune;
    }
    const cat = cands[0] || null;
    offered.push({
      name: cat ? cat.name : parsed.baseName,
      uiName,
      stackCount: parsed.count,
      catalogIdx: cat ? cat.index : -1,
      runeCount: cat ? cat.runeCount : tileRunes,
      recipePtr: isUserPtr(rowPtr) ? rowPtr : 0,
    });
  }

  return offered.length > 0 ? offered : null;
}

function resolveExpedition2CompBase(entityAddr) {
  if (POE2Cache.inLoadingTransition || (poe2 && !isInGameMemorySafe(poe2)) || !isUserPtr(entityAddr)) return 0;
  try {
    const c1 = getComponent(poe2, entityAddr, 'Expedition2');
    if (isUserPtr(c1)) return c1;
    const c2 = getComponent(poe2, entityAddr, 'Expedition2Station');
    if (isUserPtr(c2)) return c2;
  } catch (_) {
    return 0;
  }
  return 0;
}

export function verifySelectedRecipe(stationEntity, expectedIdx) {
  if (POE2Cache.inLoadingTransition || (poe2 && !isInGameMemorySafe(poe2))) return false;
  try {
    if (typeof poe2?.getExpedition2Selected === 'function') {
      const selInfo = poe2.getExpedition2Selected();
      if (selInfo && typeof selInfo === 'object' && selInfo.selected !== undefined && selInfo.selected !== null) {
        if (typeof selInfo.selected === 'number' && selInfo.selected >= 0) return selInfo.selected === expectedIdx;
        if (
          typeof selInfo.selected === 'object' &&
          Number.isInteger(selInfo.selected.index) &&
          selInfo.selected.index >= 0
        ) {
          return selInfo.selected.index === expectedIdx;
        }
      }
    }
  } catch (_) {}

  if (!stationEntity || !isUserPtr(stationEntity.address) || typeof poe2?.readMemory !== 'function') {
    return true;
  }
  const base = resolveExpedition2CompBase(stationEntity.address);
  if (!isUserPtr(base)) return false;
  const sel = ri32(poe2, base + OFFSETS.EXPEDITION2.SelectedRecipe);
  return sel === expectedIdx;
}

export function solveRuneChainOrder(monoliths, playerPos = { x: 0, y: 0 }) {
  if (!Array.isArray(monoliths) || monoliths.length <= 1) {
    return Array.isArray(monoliths) ? monoliths.slice() : [];
  }

  const normalized = monoliths.map((m, idx) => {
    let holes = Number(m.holes || m.socketCount || 0);
    if (
      !holes &&
      isUserPtr(m.address) &&
      !POE2Cache.inLoadingTransition &&
      (!poe2 || isInGameMemorySafe(poe2)) &&
      typeof poe2?.readMemory === 'function'
    ) {
      const base = resolveExpedition2CompBase(m.address);
      if (isUserPtr(base)) {
        const raw = ru32(poe2, base + OFFSETS.EXPEDITION2.StationHoles);
        if (raw !== null) holes = raw & 0xff;
      }
    }
    return {
      ...m,
      _idx: idx,
      holes,
      x: Number.isFinite(m.gridX) ? m.gridX : Number(m.x || 0),
      y: Number.isFinite(m.gridY) ? m.gridY : Number(m.y || 0),
    };
  });

  const prefixPool = normalized.filter((m) => m.holes < 7);
  const pinnedTail = normalized.filter((m) => m.holes >= 7).sort((a, b) => a.holes - b.holes);

  const ordered = [];
  const rem = prefixPool.slice();
  let cx = Number(playerPos.x || playerPos.gridX || 0);
  let cy = Number(playerPos.y || playerPos.gridY || 0);
  while (rem.length > 0) {
    let bestIdx = 0;
    let bestD = Infinity;
    for (let i = 0; i < rem.length; i++) {
      const d = Math.hypot(rem[i].x - cx, rem[i].y - cy);
      if (d < bestD) {
        bestD = d;
        bestIdx = i;
      }
    }
    const next = rem.splice(bestIdx, 1)[0];
    ordered.push(next);
    cx = next.x;
    cy = next.y;
  }

  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  let improved = true;
  let guard = 0;
  while (improved && ordered.length >= 4 && guard < 32) {
    improved = false;
    guard++;
    for (let i = 0; i < ordered.length - 2; i++) {
      for (let j = i + 2; j < ordered.length - 1; j++) {
        const curCost = dist(ordered[i], ordered[i + 1]) + dist(ordered[j], ordered[j + 1]);
        const newCost = dist(ordered[i], ordered[j]) + dist(ordered[i + 1], ordered[j + 1]);
        if (newCost + 1e-3 < curCost) {
          const rev = ordered.slice(i + 1, j + 1).reverse();
          ordered.splice(i + 1, j - i, ...rev);
          improved = true;
        }
      }
    }
  }

  return [...ordered, ...pinnedTail];
}

const EXPEDITION_G2W = 250.0 / 23.0;

export function classifyExpeditionMarkerTarget(rawPath) {
  const nm = String(rawPath || '');
  if (/ExpeditionBoss|Olroth|Vorana|Medved|Uhtred|Underground/i.test(nm)) {
    return { kind: 'boss_or_underground', isRunicMonster: true, isChest: false, weight: 26 };
  }
  const chain = matchChainExplosive(nm);
  if (chain?.grantsRadiusBonus) {
    return { kind: 'oil_well', isRunicMonster: false, isChest: false, weight: 22, chainRule: chain };
  }
  if (/ArtifactChest|CurrencyChest|ExpeditionChest/i.test(nm)) {
    return { kind: 'artifact_chest', isRunicMonster: false, isChest: true, weight: 9 };
  }
  if (/Chest/i.test(nm)) {
    return { kind: 'chest', isRunicMonster: false, isChest: true, weight: 5 };
  }
  if (/RunicMonster|ExpeditionMarker|SkullPole|LargeSkull/i.test(nm)) {
    return { kind: 'runic_monster', isRunicMonster: true, isChest: false, weight: 14 };
  }
  return { kind: 'marker', isRunicMonster: false, isChest: false, weight: 7, chainRule: chain || null };
}

function deriveRemnantTemporalMultipliers(verdict, lines = null) {
  const keys = Array.isArray(verdict?.upsideKeys) ? verdict.upsideKeys : [];
  let runicGain = verdict?.isDoubledMonsters ? 0.65 : 0;
  let chestGain = 0;
  for (let i = 0; i < keys.length; i++) {
    const k = String(keys[i] || '').toLowerCase();
    if (/logbook|runic|pack_size|monster_quant|monster_rarity|monster_artifact|duplicated/.test(k)) {
      runicGain += /logbook|runic|duplicated/.test(k) ? 0.35 : 0.18;
    } else if (/chest|currency|artifact|stack/.test(k)) {
      chestGain += 0.2;
    }
  }
  if (Array.isArray(lines)) {
    for (let i = 0; i < lines.length; i++) {
      const s = String(lines[i] || '');
      if (/runic.*doubled|elites.*duplicated/i.test(s)) runicGain = Math.max(runicGain, 0.7);
      if (/logbook|pack\s+size|quantity.*monsters|runic\s+monsters/i.test(s)) runicGain += 0.3;
      if (/quantity.*chests|artifacts.*chests|expedition\s+chests/i.test(s)) chestGain += 0.22;
    }
  }
  if (runicGain === 0 && chestGain === 0 && (verdict?.upsideScore || 0) > 0) {
    runicGain = Math.min(0.4, (verdict.upsideScore || 0) / 150);
  }
  return { runicGain: Math.min(1.5, runicGain), chestGain: Math.min(1.0, chestGain) };
}

function partitionExpeditionTargets(targets, buildFp) {
  const list = Array.isArray(targets) ? targets : [];
  const avoided = [];
  const validTargets = [];

  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    if (!t || !Number.isFinite(t.x) || !Number.isFinite(t.y)) continue;
    if (t.mods) {
      const verdict = checkExpeditionRelicMods(t.mods, buildFp);
      if (!verdict.safe) {
        avoided.push({ x: t.x, y: t.y, blocked: verdict.blocked });
        continue;
      }
      const baseW = Number(t.weight || 12);
      const upsideBonus = Math.min(40, (verdict.upsideScore || 0) * 0.6);
      const doubledBonus = verdict.isDoubledMonsters ? 12 : 0;
      const riskPenalty = Math.min(8, (verdict.riskScore || 0) * 0.35);
      const tempMult = deriveRemnantTemporalMultipliers(verdict, flattenRelicModsInput(t.mods));
      validTargets.push({
        ...t,
        isRelic: true,
        isDoubledMonsters: verdict.isDoubledMonsters,
        upsideKeys: verdict.upsideKeys,
        runicMultGain: tempMult.runicGain,
        chestMultGain: tempMult.chestGain,
        weight: Math.max(4, baseW + upsideBonus + doubledBonus - riskPenalty),
      });
      continue;
    }
    if (t.isRelic && t.modsUnverified === true && !t.mods) {
      avoided.push({ x: t.x, y: t.y, blocked: ['unverified_relic_mods'] });
      continue;
    }
    const cls = classifyExpeditionMarkerTarget(t.path || t.metadata || '');
    const chain = cls.chainRule || matchChainExplosive(t.path || t.metadata || '');
    const isRunic = t.isRunicMonster === true || (!t.isRelic && !t.isChest && cls.isRunicMonster);
    const isChest = t.isChest === true || (!t.isRelic && !isRunic && cls.isChest);
    validTargets.push({
      ...t,
      chainRule: chain,
      isRunicMonster: isRunic,
      isChest,
      weight: Number(t.weight || (t.isRelic ? 12 : cls.weight)),
    });
  }
  return { avoided, validTargets };
}

function hitsAnyAvoided(x, y, radius, avoided) {
  for (let i = 0; i < avoided.length; i++) {
    if (Math.hypot(avoided[i].x - x, avoided[i].y - y) <= radius) return true;
  }
  return false;
}

function evaluateExplosiveCandidate(cand, ctx) {
  const {
    anchorX,
    anchorY,
    detX,
    detY,
    detYaw,
    wireReach,
    radius,
    effRadius,
    opts,
    geoModel,
    avoided,
    validTargets,
    covered,
    runicMult = 1,
    chestMult = 1,
    remainingRatio = 0,
    remRunicPool = 0,
    remChestPool = 0,
  } = ctx;

  let px = cand.x;
  let py = cand.y;
  if (Math.hypot(px - anchorX, py - anchorY) > wireReach + 6) return null;
  if (geoModel && !geoModel.canPlaceChainStep(anchorX, anchorY, px, py, wireReach).ok) {
    let snapped = null;
    if (typeof opts.isWalkable === 'function') {
      const radii = [2, 4, 6];
      const dirs = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
        [0.7071, 0.7071],
        [-0.7071, 0.7071],
        [0.7071, -0.7071],
        [-0.7071, -0.7071],
      ];
      for (let ri = 0; ri < radii.length && !snapped; ri++) {
        const rr = radii[ri];
        for (let di = 0; di < dirs.length; di++) {
          const sx = Math.round(px + dirs[di][0] * rr);
          const sy = Math.round(py + dirs[di][1] * rr);
          if (Math.hypot(sx - anchorX, sy - anchorY) > wireReach) continue;
          if (!opts.isWalkable(sx, sy)) continue;
          if (opts.enforceDetonatorExclusion && isInsideDetonatorExclusion(sx, sy, detX, detY, detYaw)) continue;
          if (geoModel.canPlaceChainStep(anchorX, anchorY, sx, sy, wireReach).ok) {
            snapped = { x: sx, y: sy };
            break;
          }
        }
      }
    }
    if (!snapped) return null;
    px = snapped.x;
    py = snapped.y;
  } else {
    if (Math.hypot(px - anchorX, py - anchorY) > wireReach) return null;
    if (opts.enforceDetonatorExclusion && isInsideDetonatorExclusion(px, py, detX, detY, detYaw)) {
      return null;
    }
  }
  if (hitsAnyAvoided(px, py, Math.max(radius, effRadius), avoided)) {
    return null;
  }

  let score = 0;
  const hitSet = new Set();
  let triggeredWellsHere = 0;
  let addedRunicMult = 0;
  let addedChestMult = 0;
  const chainCenters = [];

  const scoreTarget = (vt) => {
    if (vt.isRunicMonster) return vt.weight * runicMult;
    if (vt.isChest) return vt.weight * chestMult;
    return vt.weight;
  };

  for (let i = 0; i < validTargets.length; i++) {
    if (covered.has(i)) continue;
    if (Math.hypot(validTargets[i].x - px, validTargets[i].y - py) <= effRadius) {
      const vt = validTargets[i];
      score += scoreTarget(vt);
      hitSet.add(i);
      if (vt.runicMultGain > 0) addedRunicMult += vt.runicMultGain;
      if (vt.chestMultGain > 0) addedChestMult += vt.chestMultGain;
      if (vt.chainRule) {
        chainCenters.push(vt);
        if (vt.chainRule.grantsRadiusBonus) triggeredWellsHere++;
      }
    }
  }

  for (let ci = 0; ci < chainCenters.length; ci++) {
    const ch = chainCenters[ci];
    const cr = ch.chainRule.radius;
    if (hitsAnyAvoided(ch.x, ch.y, cr, avoided)) return null;
    for (let i = 0; i < validTargets.length; i++) {
      if (covered.has(i) || hitSet.has(i) || validTargets[i].chainRule) continue;
      if (Math.hypot(validTargets[i].x - ch.x, validTargets[i].y - ch.y) <= cr) {
        const vt = validTargets[i];
        score += scoreTarget(vt);
        hitSet.add(i);
        if (vt.runicMultGain > 0) addedRunicMult += vt.runicMultGain;
        if (vt.chestMultGain > 0) addedChestMult += vt.chestMultGain;
      }
    }
  }

  if (remainingRatio > 0 && (addedRunicMult > 0 || addedChestMult > 0)) {
    score += (addedRunicMult * remRunicPool + addedChestMult * remChestPool) * remainingRatio;
  }

  return score > 0
    ? {
        x: Math.round(px),
        y: Math.round(py),
        score: Math.round(score * 10) / 10,
        hitSet,
        triggeredWellsHere,
        addedRunicMult,
        addedChestMult,
        effRadius,
      }
    : null;
}

export function solveExplosivePlacement(targets, opts = {}) {
  let maxExplosives = Math.max(1, Number(opts.maxExplosives || 5));

  let radiusPct = Number(opts.radiusPct);
  let reachPct = Number(opts.reachPct);
  if (!opts.ignoreAreaMods && isExpeditionWorldSafe()) {
    const areaMods = readAreaMapMods(poe2);
    const readExpStat = (statName, fallbackId) => {
      const liveId =
        typeof POE2Cache?.resolveStatId === 'function' ? POE2Cache.resolveStatId(statName, fallbackId) : fallbackId;
      const v = areaMods.map.get(liveId);
      if (v !== undefined) return v;
      return liveId !== fallbackId ? areaMods.map.get(fallbackId) || 0 : 0;
    };
    if (!Number.isFinite(radiusPct)) {
      radiusPct =
        readExpStat('expedition_explosives_radius_+%', 13234) +
        readExpStat('map_expedition_explosion_radius_+%', 13750);
    }
    if (!Number.isFinite(reachPct)) {
      reachPct =
        readExpStat('expedition_detonator_wire_length_+%', 13448) +
        readExpStat('map_expedition_maximum_placement_distance_+%', 13999);
    }
    const onlyOneExplosive = readExpStat('map_expedition_only_one_explosive', 20935);
    if (onlyOneExplosive > 0) {
      maxExplosives = 1;
    } else {
      const extraExpPct = readExpStat('map_expedition_explosives_+%', 13751);
      if (extraExpPct !== 0) {
        maxExplosives = Math.max(1, Math.round(maxExplosives * (1 + extraExpPct / 100)));
      }
    }
  }
  const geo = computeExpeditionGeometry({ isLogbook: !!opts.isLogbook, radiusPct, reachPct });
  const rawOptRadius = Number(opts.radius);
  const radius = opts.radius !== undefined && Number.isFinite(rawOptRadius) ? Math.max(15, rawOptRadius) : geo.radius;
  const rawOptReach = Number(opts.wireReach);
  const wireReach =
    opts.wireReach !== undefined && Number.isFinite(rawOptReach) ? Math.max(radius, rawOptReach) : geo.range;
  const origin = opts.detonator || { x: 0, y: 0 };
  const rawDetX = Number(origin.x ?? 0);
  const rawDetY = Number(origin.y ?? 0);
  const rawDetYaw = Number(origin.yaw ?? origin.rotationZ ?? opts.detonatorYaw ?? 0);
  const detX = Number.isFinite(rawDetX) ? rawDetX : 0;
  const detY = Number.isFinite(rawDetY) ? rawDetY : 0;
  const detYaw = Number.isFinite(rawDetYaw) ? rawDetYaw : 0;
  const buildFp = opts.buildFingerprint || null;

  let geoModel = opts.geodesicModel || null;
  if (!geoModel && typeof opts.isWalkable === 'function') {
    const reach = Math.min(260, wireReach * Math.min(3, maxExplosives) + radius);
    geoModel = getCachedExpeditionGeodesicModel(detX, detY, reach, opts.isWalkable, {
      landmarks: 4,
      landmarkBudgetMs: 4,
    });
  }

  const { avoided, validTargets } = partitionExpeditionTargets(targets, buildFp);

  const placements = [];
  const covered = new Set();
  let anchorX = detX;
  let anchorY = detY;
  if (geoModel && typeof geoModel.isReachable === 'function' && !geoModel.isReachable(detX, detY)) {
    const seed = typeof geoModel.getSeedGridPos === 'function' ? geoModel.getSeedGridPos() : null;
    if (seed && Number.isFinite(seed.x) && Number.isFinite(seed.y)) {
      anchorX = seed.x;
      anchorY = seed.y;
    }
  }
  let wellsTriggered = 0;
  let runicMult = 1.0;
  let chestMult = 1.0;

  for (let step = 0; step < maxExplosives; step++) {
    const effRadius = oilWellEffectiveRadius(geo.baseRadius, radius, wellsTriggered);
    let remRunicPool = 0;
    let remChestPool = 0;
    for (let i = 0; i < validTargets.length; i++) {
      if (covered.has(i)) continue;
      if (validTargets[i].isRunicMonster) remRunicPool += validTargets[i].weight;
      else if (validTargets[i].isChest) remChestPool += validTargets[i].weight;
    }
    const remainingRatio = maxExplosives > 1 ? Math.max(0, maxExplosives - 1 - step) / maxExplosives : 0;
    let bestSpot = null;
    let bestScore = 0;

    const evalCtx = {
      anchorX,
      anchorY,
      detX,
      detY,
      detYaw,
      wireReach,
      radius,
      effRadius,
      opts,
      geoModel,
      avoided,
      validTargets,
      covered,
      runicMult,
      chestMult,
      remainingRatio,
      remRunicPool,
      remChestPool,
    };

    for (let i = 0; i < validTargets.length; i++) {
      const spot = evaluateExplosiveCandidate(validTargets[i], evalCtx);
      if (spot && spot.score > bestScore) {
        bestScore = spot.score;
        bestSpot = spot;
      }
    }

    if (!bestSpot) break;
    for (const idx of bestSpot.hitSet) covered.add(idx);
    wellsTriggered += bestSpot.triggeredWellsHere || 0;
    runicMult = Math.min(4.0, runicMult + (bestSpot.addedRunicMult || 0));
    chestMult = Math.min(3.5, chestMult + (bestSpot.addedChestMult || 0));
    placements.push({
      x: bestSpot.x,
      y: bestSpot.y,
      score: bestSpot.score,
      radius: Math.round(bestSpot.effRadius),
      runicMult: Math.round(runicMult * 100) / 100,
    });
    anchorX = bestSpot.x;
    anchorY = bestSpot.y;
  }

  const safeRemnants = [];
  for (let i = 0; i < validTargets.length; i++) {
    const vt = validTargets[i];
    if (vt.isRelic && (vt.isDoubledMonsters || (Array.isArray(vt.upsideKeys) && vt.upsideKeys.length > 0))) {
      safeRemnants.push({
        x: vt.x,
        y: vt.y,
        isDoubledMonsters: Boolean(vt.isDoubledMonsters),
        upsideKeys: vt.upsideKeys || [],
      });
    }
  }
  const totalScore = Math.round(placements.reduce((acc, p) => acc + (p.score || 0), 0) * 10) / 10;
  return {
    placements,
    avoided,
    safeRemnants,
    avoidedCount: avoided.length,
    coveredCount: covered.size,
    totalScore,
    radius,
    wireReach,
    wellsTriggered,
    finalRunicMult: Math.round(runicMult * 100) / 100,
  };
}

function getExpeditionEntityKey(e) {
  if (!e) return '';
  if (Number(e.id) > 0) return `id:${e.id}`;
  if (e.address) return `addr:${e.address}`;
  if (Number.isFinite(e.gridX) && Number.isFinite(e.gridY)) {
    return `pos:${Math.round(e.gridX)},${Math.round(e.gridY)}`;
  }
  return '';
}

function getExpeditionPosKey(e) {
  if (!e || !Number.isFinite(e.gridX) || !Number.isFinite(e.gridY)) return '';
  return `pos:${Math.round(e.gridX)},${Math.round(e.gridY)}`;
}

function refreshLiveRelicModsCache(now) {
  const ac = POE2Cache.getAreaChangeCount ? POE2Cache.getAreaChangeCount() : 0;
  if (_relicModsCacheArea === ac && _relicModsCacheAt && now - _relicModsCacheAt < RELIC_MODS_REFRESH_MS) {
    return;
  }
  _relicModsCacheArea = ac;
  _relicModsCacheAt = now;
  _relicModsById.clear();

  try {
    const relics =
      POE2Cache.getEntities({
        nameContains: 'ExpeditionRelic',
        lightweight: false,
        includeTileEntities: true,
        maxDistance: 260,
      }) || [];
    for (let i = 0; i < relics.length; i++) {
      const r = relics[i];
      if (!r) continue;
      const key = getExpeditionEntityKey(r);
      if (!key) continue;
      const mods = flattenRelicModsInput(r.mods || r.rareMods);
      if (mods.length > 0) {
        _relicModsById.set(key, mods);
        const posKey = getExpeditionPosKey(r);
        if (posKey && posKey !== key) _relicModsById.set(posKey, mods);
      }
    }
  } catch (_) {}
}

function _safeExpeditionWalkProbe(qx, qy) {
  if (!isExpeditionWorldSafe() || !Number.isFinite(qx) || !Number.isFinite(qy)) return false;
  try {
    return Boolean(poe2.isWalkable(qx, qy));
  } catch (_) {
    return false;
  }
}

function makeFastWalkableFn(player) {
  const hasNative = typeof poe2?.isWalkable === 'function';
  if (!hasNative) return undefined;
  const cache = S.fogCache && S.fogCache !== POE2Cache.sharedFogWalkCache ? S.fogCache : null;
  if (cache && typeof cache.isWalkable === 'function') {
    return (gx, gy) => {
      if (!Number.isFinite(gx) || !Number.isFinite(gy) || !isExpeditionWorldSafe()) return false;
      const fx = Math.floor(gx);
      const fy = Math.floor(gy);
      const px = Number.isFinite(player?.gridX) ? player.gridX : fx;
      const py = Number.isFinite(player?.gridY) ? player.gridY : fy;
      try {
        return Boolean(cache.isWalkable(fx, fy, px, py, _safeExpeditionWalkProbe));
      } catch (_) {
        return false;
      }
    };
  }
  return (gx, gy) => {
    if (!Number.isFinite(gx) || !Number.isFinite(gy) || !isExpeditionWorldSafe()) return false;
    if (typeof POE2Cache.isWalkableCached === 'function') {
      return Boolean(POE2Cache.isWalkableCached(gx, gy, poe2));
    }
    return _safeExpeditionWalkProbe(Math.floor(gx), Math.floor(gy));
  };
}

export function planLiveExpeditionExplosives(player, now = Date.now()) {
  if (!isExpeditionWorldSafe() || !isExpeditionPlayerAliveFinite(player)) return null;
  if (
    S.exp2ExplosivePlanAt > 0 &&
    now >= S.exp2ExplosivePlanAt &&
    now - S.exp2ExplosivePlanAt < EXPLOSIVE_PLAN_THROTTLE_MS
  ) {
    return S.exp2LastExplosivePlan || null;
  }
  S.exp2ExplosivePlanAt = now;

  try {
    const ents =
      POE2Cache.getEntities({
        nameContains: 'Expedition',
        lightweight: true,
        includeTileEntities: true,
        maxDistance: 260,
      }) || [];
    if (ents.length === 0) {
      S.exp2LastExplosivePlan = null;
      return null;
    }

    let detonator = null;
    const rawRelics = [];
    const targets = [];
    const seenKeys = new Set();
    const ingestEntity = (e) => {
      if (!e || !Number.isFinite(e.gridX) || !Number.isFinite(e.gridY)) return;
      const key = getExpeditionEntityKey(e);
      if (!key || seenKeys.has(key)) return;
      seenKeys.add(key);
      const stableId = Number(e.id) > 0 ? e.id : key;
      const nm = String(e.baseEntityPath || e.path || e.name || '');
      if (/ExpeditionDetonator|Detonator/i.test(nm)) {
        if (e.isTargetable === false || e.chestIsOpened === true || e.isOpened === true) return;
        const dd = Math.hypot(e.gridX - player.gridX, e.gridY - player.gridY);
        if (!detonator || dd < detonator.dist) {
          detonator = { x: e.gridX, y: e.gridY, yaw: Number(e.rotationZ || 0), id: stableId, dist: dd };
        }
        return;
      }
      if (/ExpeditionRelic/i.test(nm)) {
        rawRelics.push(e);
      } else if (
        /ExpeditionMarker|RunicMonster|ExpeditionChest|ExpeditionBoss|Underground|OilWell|ExplosiveBarrel|FaridunExplosive|BoomBarrel/i.test(
          nm
        )
      ) {
        const cls = classifyExpeditionMarkerTarget(nm);
        targets.push({
          id: stableId,
          x: e.gridX,
          y: e.gridY,
          path: nm,
          isChest: cls.isChest,
          isRunicMonster: cls.isRunicMonster,
          weight: cls.weight,
        });
      }
    };
    for (let i = 0; i < ents.length; i++) ingestEntity(ents[i]);
    if (detonator) {
      const chainTokens = ['OilWell', 'FaridunExplosive', 'BoomBarrel'];
      for (let t = 0; t < chainTokens.length; t++) {
        const extra =
          POE2Cache.getEntities({
            nameContains: chainTokens[t],
            lightweight: true,
            includeTileEntities: true,
            maxDistance: 260,
          }) || [];
        for (let j = 0; j < extra.length; j++) ingestEntity(extra[j]);
      }
    }

    if (!detonator || (rawRelics.length === 0 && targets.length === 0)) {
      S.exp2LastExplosivePlan = null;
      return null;
    }

    let relicModsCount = 0;
    if (rawRelics.length > 0) {
      refreshLiveRelicModsCache(now);
      for (let i = 0; i < rawRelics.length; i++) {
        const e = rawRelics[i];
        const key = getExpeditionEntityKey(e);
        const posKey = getExpeditionPosKey(e);
        const inlineMods = flattenRelicModsInput(e.mods || e.rareMods);
        const cachedMods = _relicModsById.get(key) || (posKey ? _relicModsById.get(posKey) : null) || [];
        const mods = inlineMods.length > 0 ? inlineMods : cachedMods.length > 0 ? cachedMods : null;
        if (mods) relicModsCount += mods.length;
        targets.push({
          id: Number(e.id) > 0 ? e.id : key,
          x: e.gridX,
          y: e.gridY,
          path: String(e.baseEntityPath || e.path || e.name || ''),
          isRelic: true,
          mods,
          modsUnverified: mods === null,
          unverifiedHint: mods === null,
        });
      }
    }

    const ac = POE2Cache.getAreaChangeCount ? POE2Cache.getAreaChangeCount() : 0;
    const fp = S._lastBuildFingerprint;
    const fpSig = fp
      ? `${Array.isArray(fp.damageTypes) ? fp.damageTypes.join(',') : ''}|${fp.crit || fp.isCrit ? 1 : 0}|${fp.ci || fp.isCI ? 1 : 0}|${fp.esRecovery || fp.isES ? 1 : 0}|${fp.evasion || fp.isEvasion ? 1 : 0}|${fp.lowChaosRes || fp.isLowChaosRes ? 1 : 0}`
      : '';
    const sig = `${ac}:${detonator.id}:${targets.length}:${rawRelics.length}:${relicModsCount}:${fpSig}`;
    if (S.exp2LastExplosivePlan && _lastPlanSig === sig && now - (S.exp2LastExplosivePlan.computedAt || 0) < 12000) {
      return S.exp2LastExplosivePlan;
    }

    const ai = POE2Cache.getArea ? POE2Cache.getArea() : POE2Cache.getAreaInfo ? POE2Cache.getAreaInfo() : null;
    const isLogbook = Boolean(ai && /Logbook|ExpeditionArea/i.test(String(ai.areaId || '')));
    const isGrand = isLogbook || grandExpeditionMap();
    const plan = solveExplosivePlacement(targets, {
      detonator,
      isLogbook: isGrand,
      maxExplosives: isGrand ? 15 : 5,
      enforceDetonatorExclusion: true,
      buildFingerprint: S._lastBuildFingerprint,
      isWalkable: makeFastWalkableFn(player),
    });
    _lastPlanSig = sig;
    S.exp2LastExplosivePlan = { ...plan, detonator, computedAt: now };
    return S.exp2LastExplosivePlan;
  } catch (_) {
    return null;
  }
}

function isVerisiumStationEntity(e) {
  if (!e || !isValidServerEntityId(e.id) || e.isLocalPlayer) return false;
  if (e.isTargetable === false || e.chestIsOpened === true) return false;
  const eType = String(e.entityType || '');
  if (
    eType === 'Monster' ||
    eType === 'MonsterFriendly' ||
    e.entitySubtype === 'MonsterFriendly' ||
    eType === 'NPC' ||
    eType === 'Npc' ||
    eType === 'Player' ||
    eType === 'WorldItem' ||
    eType === 'Effect' ||
    e.isHostile === true
  ) {
    return false;
  }
  const nm = String(e.baseEntityPath || e.path || e.name || '');
  return /Expedition2.*(?:Station|Remnant|Monolith|Forge|Altar|Crafting)|Verisium(?:Remnant|Monolith|Station)/i.test(
    nm
  );
}

const EXPEDITION_INVULN_BUFF_RX =
  /invulnerab|cannot_be_damaged|abyss_lightless_well_immune|immune_to_damage|essence_trapped/i;

export function isExpeditionCombatHostile(m) {
  if (!m || m.isLocalPlayer || (m.id !== undefined && !isValidServerEntityId(m.id))) return false;
  if (
    !m.isHostile ||
    m.entityType === 'MonsterFriendly' ||
    m.entitySubtype === 'MonsterFriendly' ||
    m.reaction === 1 ||
    m.isFriendly === true ||
    m.isAllied === true ||
    m.isMine === true
  ) {
    return false;
  }
  if (m.isAlive === false || m.isDead === true) return false;
  if (m.healthMax > 0 && (m.healthCurrent ?? 1) <= 0) return false;
  if (m.isTargetable === false || m.isHiddenMonster === true) return false;
  if (m.cannotBeDamaged === true || m.cannotBeDamagedByNonPlayer === true) return false;
  if (
    isPassiveBoneWallEntity(m) ||
    isEncounterDaemonEntity(m) ||
    isFriendlyMonsterNpcEntity(m) ||
    isMonsterEmergingEntity(m)
  ) {
    return false;
  }
  if (Array.isArray(m.buffs)) {
    for (let i = 0; i < m.buffs.length; i++) {
      const b = m.buffs[i];
      const nm = typeof b === 'string' ? b : String(b?.name || b?.id || '');
      if (nm && EXPEDITION_INVULN_BUFF_RX.test(nm)) return false;
    }
  }
  return true;
}

function hasNearbyExpeditionHostiles(maxDist = EXP2_FIGHT_RADIUS) {
  try {
    const mobs =
      typeof POE2Cache.getHostileMonsters === 'function'
        ? POE2Cache.getHostileMonsters(maxDist) || []
        : POE2Cache.getEntities({ type: 'Monster', aliveOnly: true, lightweight: true, maxDistance: maxDist }) || [];
    for (let i = 0; i < mobs.length; i++) {
      if (isExpeditionCombatHostile(mobs[i])) return true;
    }
  } catch (_) {
    return false;
  }
  return false;
}

function finishVerisiumTarget(targetId, cooldownMs, now, markCompleted = false) {
  if (targetId) S.exp2Done.set(targetId, now + cooldownMs);
  S.exp2CurId = 0;
  S.exp2Phase = 'idle';
  _exp2FightCalmAt = 0;
  closeExpedition2Window();
  MI.release('verisium');
  if (markCompleted) {
    try {
      SessionLedger.recordMechanic('Expedition', now);
    } catch (_) {}
  }
}

function stepVerisiumCraftPhases(target, player, now) {
  if (S.exp2Phase === 'walk') {
    MI.hold(MOV.verisium);
    if (hasCursorItem() || isExpeditionPlayerHardCC(player)) return true;
    const pkt = buildInteractPacket(target.id, Math.round(target.gridX), Math.round(target.gridY));
    if (!pkt || !sendPacketSafe(poe2, pkt)) return true;
    S.exp2Phase = 'awaitpick';
    S.exp2OpenedAt = now;
    _exp2UiPollAt = 0;
    return true;
  }

  if (S.exp2Phase === 'awaitpick') {
    MI.hold(MOV.verisium);
    if (now - S.exp2OpenedAt < VERISIUM_PANEL_SETTLE_MS) return true;
    if (_exp2UiPollAt && now - _exp2UiPollAt < EXP2_UI_POLL_MS) return true;
    _exp2UiPollAt = now;
    const offers = exp2OfferedFromUI();
    if (!offers || offers.length === 0) {
      if (now - S.exp2OpenedAt > 8000) {
        finishVerisiumTarget(target.id, 60000, now, false);
        return false;
      }
      return true;
    }

    const ranked = rankVerisiumOffers(offers);
    const best = ranked.find((o) => o.catalogIdx >= 0);
    if (!best) {
      finishVerisiumTarget(target.id, 60000, now, false);
      return false;
    }

    if (hasCursorItem() || isExpeditionPlayerHardCC(player)) return true;
    const selPkt = buildVerisiumSelectPacket(best.catalogIdx, target.id);
    if (!selPkt || !sendPacketSafe(poe2, selPkt)) return true;
    S.exp2SelectedIdx = best.catalogIdx;
    S.exp2SelSentAt = now;
    S.exp2Phase = 'confirmselect';
    S.statusMessage = `Verisium: confirming recipe #${best.catalogIdx}`;
    return true;
  }

  if (S.exp2Phase === 'confirmselect') {
    MI.hold(MOV.verisium);
    if (now - S.exp2SelSentAt > 2500) {
      finishVerisiumTarget(target.id, 60000, now, false);
      return false;
    }
    if (now - S.exp2SelSentAt < VERISIUM_SELECT_RTT_MS) return true;
    if (verifySelectedRecipe(target, S.exp2SelectedIdx)) {
      if (hasCursorItem() || isExpeditionPlayerHardCC(player)) return true;
      const commitPkt = buildVerisiumCommitPacket();
      const craftPkt = buildVerisiumCraftPacket(target.id, 0);
      if (!commitPkt || !craftPkt) {
        finishVerisiumTarget(target.id, 60000, now, false);
        return false;
      }
      const commitOk = sendPacketSafe(poe2, commitPkt);
      const craftOk = commitOk ? sendPacketSafe(poe2, craftPkt) : false;
      if (!commitOk || !craftOk) {
        finishVerisiumTarget(target.id, 60000, now, false);
        return false;
      }
      S.exp2Phase = 'fighting';
      S.exp2FightStartAt = now;
      _exp2FightCalmAt = 0;
      return true;
    }
    return true;
  }

  if (S.exp2Phase === 'fighting') {
    const fightElapsed = now - S.exp2FightStartAt;
    const hostiles = hasNearbyExpeditionHostiles(EXP2_FIGHT_RADIUS);
    if (hostiles) {
      _exp2FightCalmAt = 0;
    } else if (!_exp2FightCalmAt) {
      _exp2FightCalmAt = now;
    }
    const calmDone =
      fightElapsed >= EXP2_FIGHT_GRACE_MS && _exp2FightCalmAt > 0 && now - _exp2FightCalmAt >= EXP2_FIGHT_CALM_MS;
    if (calmDone || fightElapsed > EXP2_FIGHT_CAP_MS) {
      finishVerisiumTarget(target.id, 120000, now, true);
      return false;
    }
    MI.hold(MOV.verisium);
    S.statusMessage = `Verisium: clearing wave (${hostiles ? 'hostiles' : 'settling'})`;
    return true;
  }

  return false;
}

export function clearVerisiumRemnants(player, now, _deps) {
  if (!S.settings.clearVerisiumRemnants) {
    if (S.exp2CurId || S.exp2Phase !== 'idle') {
      finishVerisiumTarget(0, 0, now, false);
    } else {
      MI.release('verisium');
    }
    return false;
  }
  if (!isExpeditionWorldSafe() || !isExpeditionPlayerAliveFinite(player)) {
    if (!isExpeditionPlayerAliveFinite(player)) {
      if (S.exp2CurId || S.exp2Phase !== 'idle') {
        finishVerisiumTarget(0, 0, now, false);
      } else {
        MI.release('verisium');
      }
    } else if (poe2 && !isInGameMemorySafe(poe2)) {
      MI.release('verisium');
    }
    return false;
  }

  if (!PACKET_CAPS.VERISIUM_CRAFT_ENABLED) {
    if (!S._verisiumDisabledLogged) {
      S._verisiumDisabledLogged = true;
      log('[Exp2] PKT-01 guard: VERISIUM_CRAFT_ENABLED=false -> skipping raw 0x0322 craft packets safely');
    }
    if (S.exp2CurId) {
      finishVerisiumTarget(0, 0, now, false);
    }
    return false;
  }

  if (grandExpeditionMap()) return false;

  const remnants = [];
  try {
    const entsPrimary =
      POE2Cache.getEntities({
        nameContains: 'Expedition2',
        lightweight: true,
        includeTileEntities: true,
        maxDistance: 220,
      }) || [];
    const ents =
      entsPrimary.length > 0
        ? entsPrimary
        : POE2Cache.getEntities({
            nameContains: 'Verisium',
            lightweight: true,
            includeTileEntities: true,
            maxDistance: 220,
          }) || [];
    for (let i = 0; i < ents.length; i++) {
      const e = ents[i];
      if (!isVerisiumStationEntity(e) || !Number.isFinite(e.gridX) || !Number.isFinite(e.gridY)) continue;
      if (S.exp2Done.has(e.id) && now < S.exp2Done.get(e.id)) continue;
      remnants.push(e);
    }
  } catch (_) {}

  if (remnants.length === 0) {
    if (S.exp2CurId) finishVerisiumTarget(0, 0, now, false);
    return false;
  }

  let target = S.exp2CurId ? remnants.find((r) => r.id === S.exp2CurId) || null : null;
  if (!target) {
    const ordered = solveRuneChainOrder(remnants, { x: player.gridX, y: player.gridY });
    target = ordered[0];
  }
  const dist = Math.hypot(target.gridX - player.gridX, target.gridY - player.gridY);

  if (S.exp2CurId !== target.id) {
    S.exp2CurId = target.id;
    S.exp2Phase = 'walk';
    S.exp2StartAt = now;
    S.exp2CurX = target.gridX;
    S.exp2CurY = target.gridY;
    S.exp2Candidates = null;
    S.exp2SelectedIdx = -1;
    S.exp2SelSentAt = 0;
    _exp2FightCalmAt = 0;
    _exp2BestDist = dist;
    _exp2BestAt = now;
  }

  if (now - S.exp2StartAt > EXP2_TOTAL_TIMEOUT) {
    finishVerisiumTarget(target.id, 600000, now, false);
    return false;
  }

  if (dist > EXP2_REACH && S.exp2Phase === 'walk') {
    if (dist < _exp2BestDist - 4) {
      _exp2BestDist = dist;
      _exp2BestAt = now;
    }
    if (now - _exp2BestAt > EXP2_WALK_STALL_MS || now - S.exp2StartAt > EXP2_WALK_HARD_CAP_MS) {
      log(`[Exp2] unreachable Verisium remnant id=${target.id} (${Math.round(dist)}u) -> blacklisted for map`);
      finishVerisiumTarget(target.id, 600000, now, false);
      return false;
    }
    if (now >= (S.dodgeMoveSuppressUntil || 0)) {
      if (now - _exp2WalkAt >= EXP2_WALK_REISSUE_MS) {
        _exp2WalkAt = now;
        MI.walkStep(MOV.verisium, target.gridX, target.gridY, 'Verisium Remnant', '');
      } else {
        MI.step(MOV.verisium);
      }
    }
    S.statusMessage = `Verisium: walking to remnant (${Math.round(dist)}u)`;
    return true;
  }

  return stepVerisiumCraftPhases(target, player, now);
}

const _expLineP0 = { x: 0, y: 0 };
const _expLineP1 = { x: 0, y: 0 };

function projectExpeditionWorldPoint(wx, wy, wz) {
  if (typeof POE2Cache.projectWorldToScreen === 'function') {
    const fast = POE2Cache.projectWorldToScreen(wx, wy, wz);
    if (fast && Number.isFinite(fast.x) && Number.isFinite(fast.y)) {
      return fast.visible === false ? null : fast;
    }
    if (fast === null && typeof POE2Cache.getWorldToScreenMatrix === 'function' && POE2Cache.getWorldToScreenMatrix()) {
      return null;
    }
  }
  if (poe2 && typeof poe2.worldToScreen === 'function') {
    const pt = poe2.worldToScreen(wx, wy, wz);
    return pt && pt.visible !== false && Number.isFinite(pt.x) && Number.isFinite(pt.y) ? pt : null;
  }
  return null;
}

function drawWorldProjectedCircle(dl, gx, gy, radiusGrid, worldZ, col, segments = 24) {
  const cx = gx * EXPEDITION_G2W;
  const cy = gy * EXPEDITION_G2W;
  const rw = Math.max(20, radiusGrid * EXPEDITION_G2W);
  let hasPrev = false;
  let prevX = 0;
  let prevY = 0;
  let hasFirst = false;
  let firstX = 0;
  let firstY = 0;
  for (let i = 0; i <= segments; i++) {
    const ang = (i / segments) * Math.PI * 2;
    const pt = projectExpeditionWorldPoint(cx + Math.cos(ang) * rw, cy + Math.sin(ang) * rw, worldZ);
    if (!pt) {
      hasPrev = false;
      continue;
    }
    if (!hasFirst) {
      hasFirst = true;
      firstX = pt.x;
      firstY = pt.y;
    }
    if (hasPrev) {
      _expLineP0.x = prevX;
      _expLineP0.y = prevY;
      _expLineP1.x = pt.x;
      _expLineP1.y = pt.y;
      dl.addLine(_expLineP0, _expLineP1, col, 2.0);
    }
    hasPrev = true;
    prevX = pt.x;
    prevY = pt.y;
  }
  if (hasPrev && hasFirst && (prevX !== firstX || prevY !== firstY)) {
    _expLineP0.x = prevX;
    _expLineP0.y = prevY;
    _expLineP1.x = firstX;
    _expLineP1.y = firstY;
    dl.addLine(_expLineP0, _expLineP1, col, 2.0);
  }
}

export function drawExpeditionOverlay(playerZ = null) {
  if (typeof ImGui === 'undefined' || !ImGui || !isExpeditionWorldSafe()) return;
  if (S.settings.drawOverlay === false && S.settings.drawContentMarkers === false) return;
  const player = POE2Cache.getPlayer ? POE2Cache.getPlayer() : poe2.getLocalPlayer?.();
  if (!player || !Number.isFinite(player.gridX)) return;
  const now = Date.now();
  const plan = planLiveExpeditionExplosives(player, now) || S.exp2LastExplosivePlan;
  if (!plan || !plan.detonator) return;

  const dl = ImGui.getBackgroundDrawList?.();
  const canProject =
    typeof POE2Cache.projectWorldToScreen === 'function' || (poe2 && typeof poe2.worldToScreen === 'function');
  if (!dl || !canProject) return;
  const z = playerZ !== null && Number.isFinite(playerZ) ? playerZ : Number(player.worldZ || 0);

  const ringCol = colorToU32(PALETTE.cyan, 0.8);
  const wireCol = colorToU32(PALETTE.gold, 0.72);
  const vetoBg = colorToU32(PALETTE.crimson, 0.85);
  const upsideBg = colorToU32(PALETTE.gold, 0.82);
  const txtCol = colorToU32(PALETTE.text, 0.98);
  const darkTxt = colorToU32(PALETTE.bgObsidian, 0.98);

  const placements = Array.isArray(plan.placements) ? plan.placements : [];
  const detScr = projectExpeditionWorldPoint(plan.detonator.x * EXPEDITION_G2W, plan.detonator.y * EXPEDITION_G2W, z);
  let prevWireX = detScr ? detScr.x : 0;
  let prevWireY = detScr ? detScr.y : 0;
  let hasPrevWire = Boolean(detScr);
  for (let i = 0; i < placements.length; i++) {
    const p = placements[i];
    drawWorldProjectedCircle(dl, p.x, p.y, p.radius || plan.radius || 32, z, ringCol, 24);
    const scr = projectExpeditionWorldPoint(p.x * EXPEDITION_G2W, p.y * EXPEDITION_G2W, z);
    if (scr) {
      const sx = scr.x;
      const sy = scr.y;
      if (hasPrevWire) {
        _expLineP0.x = prevWireX;
        _expLineP0.y = prevWireY;
        _expLineP1.x = sx;
        _expLineP1.y = sy;
        dl.addLine(_expLineP0, _expLineP1, wireCol, 2.2);
      }
      const badge = `#${i + 1}`;
      _expLineP0.x = sx - 14;
      _expLineP0.y = sy - 10;
      _expLineP1.x = sx + 14;
      _expLineP1.y = sy + 8;
      dl.addRectFilled(_expLineP0, _expLineP1, wireCol, 4);
      if (typeof dl.addText === 'function') {
        _expLineP0.x = sx - 9;
        _expLineP0.y = sy - 8;
        dl.addText(rawDrawText(badge), _expLineP0, darkTxt);
      }
      prevWireX = sx;
      prevWireY = sy;
      hasPrevWire = true;
    } else {
      hasPrevWire = false;
    }
  }

  const avoided = Array.isArray(plan.avoided) ? plan.avoided : [];
  for (let i = 0; i < avoided.length; i++) {
    const av = avoided[i];
    const scr = projectExpeditionWorldPoint(av.x * EXPEDITION_G2W, av.y * EXPEDITION_G2W, z);
    if (!scr) continue;
    const tag = `VETO: ${String(av.blocked?.[0] || 'BRICK').slice(0, 18)}`;
    const w = Math.max(70, tag.length * 6.5 + 10);
    _expLineP0.x = scr.x - w * 0.5;
    _expLineP0.y = scr.y - 24;
    _expLineP1.x = scr.x + w * 0.5;
    _expLineP1.y = scr.y - 6;
    dl.addRectFilled(_expLineP0, _expLineP1, vetoBg, 4);
    if (typeof dl.addText === 'function') {
      _expLineP0.x = scr.x - w * 0.5 + 5;
      _expLineP0.y = scr.y - 22;
      dl.addText(rawDrawText(tag), _expLineP0, txtCol);
    }
  }

  const safeRemnants = Array.isArray(plan.safeRemnants) ? plan.safeRemnants : [];
  for (let i = 0; i < safeRemnants.length; i++) {
    const rm = safeRemnants[i];
    const scr = projectExpeditionWorldPoint(rm.x * EXPEDITION_G2W, rm.y * EXPEDITION_G2W, z);
    if (!scr) continue;
    const tag = rm.isDoubledMonsters ? 'S+: 2x RUNIC' : `REMNANT +${rm.upsideKeys.length}`;
    const w = Math.max(66, tag.length * 6.5 + 10);
    _expLineP0.x = scr.x - w * 0.5;
    _expLineP0.y = scr.y - 24;
    _expLineP1.x = scr.x + w * 0.5;
    _expLineP1.y = scr.y - 6;
    dl.addRectFilled(_expLineP0, _expLineP1, upsideBg, 4);
    if (typeof dl.addText === 'function') {
      _expLineP0.x = scr.x - w * 0.5 + 5;
      _expLineP0.y = scr.y - 22;
      dl.addText(rawDrawText(tag), _expLineP0, darkTxt);
    }
  }
}

export function expeditionTick(player, now, deps) {
  if (
    S.settings.drawContentMarkers !== false ||
    S.settings.drawOverlay !== false ||
    PACKET_CAPS.VERISIUM_CRAFT_ENABLED
  ) {
    planLiveExpeditionExplosives(player, now);
  }
  return clearVerisiumRemnants(player, now, deps);
}

export default {
  EXPEDITION_MUST_AVOID_MODS,
  checkExpeditionRelicMods,
  EXP2_VALUE,
  parseOfferStack,
  exp2BaseValue,
  exp2OfferValue,
  rankVerisiumOffers,
  grandExpeditionMap,
  findExpedition2Window,
  closeExpedition2Window,
  exp2OfferedFromUI,
  verifySelectedRecipe,
  solveRuneChainOrder,
  solveExplosivePlacement,
  classifyExpeditionMarkerTarget,
  planLiveExpeditionExplosives,
  drawExpeditionOverlay,
  clearVerisiumRemnants,
  expeditionTick,
};
