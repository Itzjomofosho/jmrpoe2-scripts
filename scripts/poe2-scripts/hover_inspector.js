import { POE2Cache, poe2, entityHasWorldItem } from './poe2_cache.js';
import { Settings } from './Settings.js';
import {
  patchSharedHazardOverrides,
  resetSharedHazardToAuto,
  resolveUnifiedBuildHazardProfile,
} from './core/build_hazard_profile.js';
import { INV, invName } from './inventory.js';
import { POE2_STAT_IDS } from './generated/poe2_stat_ids.js';
import {
  readMouseOverEntity,
  readHoveredUiItemEntity,
  unwrapWorldItemEntity,
  readItemQuality,
  readItemSockets,
  isInGameMemorySafe,
} from './core/offsets.js';
import { isEmbeddedWindowMode, onSessionReset } from './core/unified_menu_host.js';
import { SessionLedger } from './core/session_ledger.js';
import {
  lookupModInfo,
  classifyModSlot,
  WAYSTONE_OR_TABLET_PATH_RX,
  evaluateWaystoneModHazards,
} from './generated/poe2_mod_index.js';
import {
  resolveUniqueByArtKey,
  resolveUniqueCandidates,
  getUniquesByBaseType,
} from './generated/poe2_uniques_index.js';
import { lookupAugment } from './generated/poe2_augments_index.js';
import { evaluateTabletItem, evaluateWaystoneLethalCombos } from './core/poe2_intel_catalogs.js';
import { isTabletItem, classifyAugment, getAugmentSubtypeLabel } from './generated/item_taxonomy.js';
import {
  PALETTE,
  rawDrawText,
  colorToU32,
  withAlphaU32,
  getCachedMV,
  getEffectiveAvailWidth,
  clampWindowToViewport,
  withTheme,
  withWindow,
  setStandaloneWindowHints,
  withCard,
  withAccordion,
  withTable,
  infoCard,
  gradientHeaderBar,
  gradientDivider,
  uiBadge,
  uiToggle,
  uiSliderInt,
  uiPresetStrip,
  uiChipGroup,
  uiButton,
  uiConfirmButton,
  uiExpertToggle,
  uiHelpMarker,
  uiTwoColumn,
  uiWrappedText,
  isExpertMode,
  drawAffixPips,
  drawVectorIcon,
  drawDropShadow,
  dockButton,
  safeDummy,
} from './core/imgui_theme.js';

const _RX_H0 = /\d$/;
const _RX_H1 = /\s/;
const _RX_H2 = /([+-]?\d+(?:\.\d+)?)\s*%?/;
const _RX_H3 = /waystone.*drop|mapwaystonedrop/i;
const _RX_H4 = /itemquantity|quantity\s+of\s+items|\biiq\b/i;
const _RX_H5 = /itemrarity|rarity\s+of\s+items|\biir\b/i;
const _RX_H6 = /packsize|pack\s+size/i;
const _RX_H7 = /raremonsters|rare\s+monsters/i;
const _RX_H8 = /deliri(?:ous|um)/i;
const _RX_H9 = /\b(?:flask|charm)\b|fourflask|fourcharm/i;
const _RX_H10 = /tablet|toweraugment/i;
const _RX_H11 = /jewel/i;
const _RX_H12 = /penumbra\s*ring/i;
const _RX_H13 =
  /currency|waystone|tablet|gem|jewel|ring|amulet|belt|quiver|relic|omen|rune|soulcore|expedition|logbook/;
const _RX_H14 = /flask|charm/;
const _RX_H15 = /\b(?:wand|sceptre)\b|(?:^|[^a-z])staff(?:$|[^a-z])/;
const _RX_H16 = /quarterstaff/;
const _RX_H17 = /\b(?:bow|crossbow|sword|axe|mace|spear|flail|claw|dagger|quarterstaff|talisman|weapon)\b/;
const _RX_H18 = /uncut\s+(?:skill|spirit|support)\s+gem|\/gems?\/.*uncut/i;
const _RX_H19 = /\blevel\s*(\d+)\b/i;
const _RX_H20 = /\bliquid\s+(ire|guilt|greed|paranoia|envy|disgust|despair|fear|suffering|isolation)\b/i;
const _RX_H21 = /\b(jawbone|collarbone|cranium|vertebrae|rib)\b/i;
const _RX_H22 = /preserved|ancient|gnawed|abyss/i;
const _RX_H23 = /ancient/i;
const _RX_H24 = /penetration|exposure|enemy|monster/i;
const _RX_H25 = /reduced|lower|minus/i;
const _RX_H26 = /all(?:elemental)?resist/i;
const _RX_H27 = /fire/;
const _RX_H28 = /cold/;
const _RX_H29 = /lightning/;
const _RX_H30 = /resist/;
const _RX_H31 = /chaos/;
const _RX_H32 = /movement(?:velocity|speed)/i;
const _RX_H33 = /enemy|monster/i;
const _RX_H34 = /reduced|less|slow/i;
const _RX_H35 = /(?:flat|base|maximum|increased)life/i;
const _RX_H36 = /percent|regen|leech|recoup|kill|hit|minion|flask|cost|reserve|convert/i;
const _RX_H37 = /increasedmaximumlife/i;
const _RX_H38 = /energyshield/i;
const _RX_H39 = /percent|increased|recharge|delay|regen|recoup|leech|kill|start|bypass/i;
const _RX_H40 = /requirement|reduced|percent|increased|per\d/i;
const _RX_H41 = /allattributes/i;
const _RX_H42 = /\bstrength|strength/;
const _RX_H43 = /\bdexterity|dexterity/;
const _RX_H44 = /\bintelligence|intelligence/;
const _RX_H45 = /SkillGemLevel|AllSpellSkill|AllMeleeSkill|AllProjectileSkill|AllMinionSkill|GemLevel/i;
const _RX_H46 = /MovementVelocity|MovementSpeed/i;
const _RX_H47 = /EnergyShield/i;
const _RX_H48 = /IncreasedLife|MaximumLife/i;
const _RX_H49 = /Spirit/i;
const _RX_H50 =
  /IncreasedPhysicalDamage|AddedPhysicalDamage|AddedFireDamage|AddedColdDamage|AddedLightningDamage|AddedChaosDamage|WeaponElementalDamage|ElementalDamageWithAttacks|DamageAsExtra|AttackSpeed|CastSpeed|CriticalStrike|SpellDamage/i;
const _RX_H51 = /MaximumMana|IncreasedMana|BaseMaximumMana/i;
const _RX_H52 = /MinionDamage|MinionLife|MinionAttackAndCastSpeed/i;
const _RX_H53 = /AllResistances|AllElementalResistances/i;
const _RX_H54 = /ChaosResistance/i;
const _RX_H55 = /FireResistance|ColdResistance|LightningResistance/i;
const _RX_H56 = /Armour|Evasion|Defences/i;
const _RX_H57 = /AllAttributes/i;
const _RX_H58 = /Rarity/i;
const _RX_H59 = /Strength|Dexterity|Intelligence/i;
const _RX_H60 = /FireResistance|ColdResistance|LightningResistance|ChaosResistance/i;
const _RX_H61 =
  /twohand|two[\s_-]*hand|\b2h\b|bow|crossbow|quarterstaff|warstaff|\bstaff\b|talisman|greatsword|greataxe|greatmace|greatclub|maul/i;
const _RX_H62 = /onehand|one[\s_-]*hand|\b1h\b/i;
const _RX_H63 = /bodyarmour|body\s*armour|\/bodyarmours\//i;
const _RX_H64 = /helmet|\/helmets\//i;
const _RX_H65 = /gloves?|\/gloves\//i;
const _RX_H66 = /boots?|\/boots\//i;
const _RX_H67 = /\/rings\/|\bring\b/i;
const _RX_H68 = /\/amulets\/|\bamulet\b/i;
const _RX_H69 = /\/belts\/|\bbelt\b/i;
const _RX_H70 = /sceptre/i;
const _RX_H71 = /shield|buckler|quiver|\bfocus\b|\bfocii?\b|\/shields\/|\/quivers\/|\/focii?\//i;
const _RX_H72 =
  /\/weapons\/|bow|crossbow|wand|quarterstaff|staff|mace|maul|greatclub|sword|axe|spear|sceptre|claw|dagger|flail|talisman|weapon/i;
const _RX_H73 = /^(Local|Monster|Map|Player|Weapon|Armour|Jewellery)/;
const _RX_H74 = /([a-z])([A-Z])/g;
const _RX_H75 = /\d+$/;
const _RX_H76 = /jewel|abyssjewel/;
const _RX_H77 = /ring|amulet|belt|trinket/;
const _RX_H78 = /waystone|map|tablet|toweraugment/;
const _RX_H79 = /bow|crossbow|wand|staff|quarterstaff|mace|sword|axe|spear|sceptre|claw|dagger|flail|talisman|weapon/;
const _RX_H80 = /body|helmet|glove|boot|shield|buckler|quiver|focus|armour/;
const _RX_H81 = /_/g;
const _RX_H82 = /\s+/g;
const _RX_H83 = /^juice\b/i;

export const PLUGIN_NAME = 'hover_inspector';

export const DEFAULT_HOVER_SETTINGS = Object.freeze({
  enabled: true,
  showWhenUiHidden: true,
  showPriceBadge: true,
  priceQuoteCurrency: 'auto',
  showAffixCounter: true,
  showIlvlVerdict: true,
  showWaystoneVeto: true,
  showCraftAdvisor: true,
  showGearCompare: true,
  showModsBreakdown: true,
  maxModsShown: 6,
  cursorOffsetX: 22,
  cursorOffsetY: 16,
  highValueChaos: 20,
  hazardPreset: 'auto',
  syncBuildProfile: true,
  buildIsCI: false,
  vetoEleReflect: true,
  vetoPhysReflect: false,
  vetoNoRegen: true,
  vetoNoLeech: false,
  vetoMinusMaxRes: true,
  vetoElePen: true,
  vetoTempChains: false,
  vetoEnfeeble: false,
  vetoLessCooldown: false,
  vetoBurningGround: false,
  vetoChaosDmg: false,
  minWaystoneIIQ: 15,
  minWaystoneIIR: 60,
  minWaystonePackSize: 20,
  minWaystoneDropPct: 200,
});

const RARITY_NAMES = Object.freeze(['Normal', 'Magic', 'Rare', 'Unique']);

const RARITY_COLORS = Object.freeze([
  Object.freeze([0.86, 0.84, 0.78, 1.0]),
  Object.freeze([0.46, 0.64, 1.0, 1.0]),
  Object.freeze([0.96, 0.82, 0.34, 1.0]),
  Object.freeze([0.94, 0.5, 0.18, 1.0]),
]);

const SUFFIX_MOD_FALLBACK_RX =
  /suffix|ofthe|resist|attackspeed|castspeed|critical|strength|dexterity|intelligence|attribute|accuracy|rarity|stunrecovery|regeneration|lightradius|reducedattribute|manakill|lifekill|flaskcharges|cooldown|ailment|chaosresist|suppression|block/i;
const PREFIX_MOD_FALLBACK_RX =
  /prefix|increasedlife|flatlife|maximumlife|physicaldamage|addedfire|addedcold|addedlightning|addedchaos|energyshield|armour|evasion|movementvelocity|spelldamage|elementaldamage|gemlevel|manacost|hybridlife|localincreased/i;

const NON_ITEM_PATH_RX =
  /^Metadata\/(Monsters|Characters|NPC|Chests|Terrain|Effects|Projectiles|MiscellaneousObjects|Shrines|Pet)\//i;
const TABLET_PATH_RX = /TowerAugment|PrecursorTablet|Tablet/i;

const QUOTE_CHIPS = Object.freeze([
  { id: 'auto', label: 'Auto' },
  { id: 'exalt', label: 'Exalt' },
  { id: 'chaos', label: 'Chaos' },
  { id: 'divine', label: 'Divine' },
]);

const MOCK_PREVIEW_CHIPS = Object.freeze([
  { id: 'rare', label: 'T1 Rare Gear' },
  { id: 'waystone', label: 'T15 Waystone' },
  { id: 'unid_unique', label: 'UnID Unique' },
]);

const BUILD_HAZARD_PRESETS = Object.freeze([
  {
    id: 'auto',
    label: 'Auto-Detect',
    desc: 'Syncs with live character stats & shared Build Hazard Profile',
    tone: 'cyan',
  },
  { id: 'ci_es', label: 'CI / ES', desc: 'Chaos damage free; vetoes No Regen, -Max Res, Ele Pen', tone: 'violet' },
  { id: 'phys_atk', label: 'Phys Attack', desc: 'Vetoes Phys Reflect, No Leech, Enfeeble, -Max Res', tone: 'amber' },
  {
    id: 'hc_safe',
    label: 'HC Safe',
    desc: 'Strict survivability: vetoes -Max Res, Ele Pen, No Regen, Chaos, Enfeeble',
    tone: 'crimson',
  },
]);

let cfg = { ...DEFAULT_HOVER_SETTINGS };
let _loadedPlayer = null;
let _mockSampleId = 'rare';

const HOVER_CACHE_TTL_MS = 100;
const VIS_INV_SCAN_COOLDOWN_MS = 500;
const EQUIPPED_CACHE_TTL_MS = 1500;
let _lastHoverAddr = 0;
let _lastHoverAt = 0;
let _lastNonItemAddr = 0;
let _lastVisInvScanAddr = 0;
let _lastVisInvScanAt = 0;
let _lastVisInvItem = null;
let _lastAnalysis = null;
let _lastDebugStatus = 'Idle (hover any world or inventory item)';
const _equippedSlotCache = new Map();
let _equippedCacheApi = null;
let _mockPreviewMemoKey = '';
let _mockPreviewMemoVal = null;

function _computeModsRevision(mods) {
  if (!mods || typeof mods !== 'object') return '0';
  const exp = Array.isArray(mods.explicitMods) ? mods.explicitMods.length : 0;
  const frac = Array.isArray(mods.fracturedMods) ? mods.fracturedMods.length : 0;
  const imp = Array.isArray(mods.implicitMods) ? mods.implicitMods.length : 0;
  const enc = Array.isArray(mods.enchantMods) ? mods.enchantMods.length : 0;
  const cor = mods.corrupted ? 1 : 0;
  const idf = mods.identified !== false ? 1 : 0;
  const rar = Number(mods.rarity) || 0;
  const f0 = exp > 0 ? String(mods.explicitMods[0]?.name || mods.explicitMods[0] || '') : '';
  const v0 = exp > 0 ? String(_readModVal(mods.explicitMods[0], 0)) : '';
  return `${idf}:${cor}:${rar}:${exp}:${frac}:${imp}:${enc}:${f0}:${v0}`;
}

export function clearEquippedCompareCache() {
  _equippedSlotCache.clear();
  _equippedCacheApi = null;
}

function resetHoverInspectorState(clearPlayer = false) {
  _lastHoverAddr = 0;
  _lastHoverAt = 0;
  _lastNonItemAddr = 0;
  _lastVisInvScanAddr = 0;
  _lastVisInvScanAt = 0;
  _lastVisInvItem = null;
  _lastAnalysis = null;
  _lastDebugStatus = 'Idle (hover any world or inventory item)';
  _mockPreviewMemoKey = '';
  _mockPreviewMemoVal = null;
  if (clearPlayer) _loadedPlayer = null;
  clearEquippedCompareCache();
}

if (POE2Cache && typeof POE2Cache.onAreaChange === 'function') {
  POE2Cache.onAreaChange(() => {
    resetHoverInspectorState(false);
  });
}

onSessionReset(() => {
  resetHoverInspectorState(true);
});

function isHoverWorldSafe(rawPoeOverride = null) {
  if (POE2Cache.inLoadingTransition) return false;
  const api = rawPoeOverride || POE2Cache.getRawPOE2?.() || poe2;
  if (api && typeof api.getGameStateIndex === 'function' && !isInGameMemorySafe(api)) return false;
  const areaInfo = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  if (areaInfo && areaInfo.isLoaded === false) return false;
  return true;
}

function syncSettingsIfNeeded() {
  if (!isHoverWorldSafe()) return;
  const player = POE2Cache.getLocalPlayer?.();
  const pName = Settings.getValidPlayerName(player);
  if (!pName || pName === _loadedPlayer) return;
  _loadedPlayer = pName;
  try {
    const saved = Settings.get(PLUGIN_NAME, DEFAULT_HOVER_SETTINGS);
    if (saved && typeof saved === 'object') {
      cfg = { ...DEFAULT_HOVER_SETTINGS, ...saved };
    }
  } catch (e) {
    console.warn('[hover_inspector] Settings load failed:', e?.message || e);
  }
}

function saveOpt(key, value) {
  cfg[key] = value;
  try {
    Settings.set(PLUGIN_NAME, key, value);
  } catch (e) {
    console.warn(`[hover_inspector] Settings.set(${key}) failed:`, e?.message || e);
  }
}

function resetAllSettings() {
  cfg = { ...DEFAULT_HOVER_SETTINGS };
  try {
    if (typeof Settings.setMultiple === 'function') {
      Settings.setMultiple(PLUGIN_NAME, { ...DEFAULT_HOVER_SETTINGS });
    } else {
      for (const [k, v] of Object.entries(DEFAULT_HOVER_SETTINGS)) {
        Settings.set(PLUGIN_NAME, k, v);
      }
    }
  } catch (e) {
    console.warn('[hover_inspector] Settings reset failed:', e?.message || e);
  }
}

function applyBuildHazardPreset(presetId) {
  const patch = { hazardPreset: presetId };
  if (presetId === 'auto') {
    patch.syncBuildProfile = true;
    resetSharedHazardToAuto();
    const live = POE2Cache.getBuildHazardProfile?.();
    if (live) {
      patch.buildIsCI = !!live.isCI;
      patch.vetoChaosDmg = !!live.isLowChaosRes && !live.isCI;
      patch.vetoNoRegen = true;
      patch.vetoMinusMaxRes = true;
      patch.vetoElePen = true;
    }
  } else {
    patch.syncBuildProfile = false;
    if (presetId === 'ci_es') {
      patch.buildIsCI = true;
      patch.vetoNoRegen = true;
      patch.vetoMinusMaxRes = true;
      patch.vetoElePen = true;
      patch.vetoChaosDmg = false;
      patch.vetoPhysReflect = false;
      patch.vetoEleReflect = true;
      patch.vetoBurningGround = true;
    } else if (presetId === 'phys_atk') {
      patch.buildIsCI = false;
      patch.vetoPhysReflect = true;
      patch.vetoEleReflect = false;
      patch.vetoNoLeech = true;
      patch.vetoEnfeeble = true;
      patch.vetoMinusMaxRes = true;
      patch.vetoElePen = false;
    } else if (presetId === 'hc_safe') {
      patch.buildIsCI = false;
      patch.vetoEleReflect = true;
      patch.vetoPhysReflect = true;
      patch.vetoNoRegen = true;
      patch.vetoNoLeech = true;
      patch.vetoMinusMaxRes = true;
      patch.vetoElePen = true;
      patch.vetoEnfeeble = true;
      patch.vetoTempChains = true;
      patch.vetoLessCooldown = true;
      patch.vetoBurningGround = true;
      patch.vetoChaosDmg = true;
    }
    patchSharedHazardOverrides(patch, { mode: 'preset', presetId });
  }
  Object.assign(cfg, patch);
  try {
    Settings.setMultiple(PLUGIN_NAME, patch);
  } catch (e) {
    console.warn(`[hover_inspector] applyBuildHazardPreset(${presetId}) failed:`, e?.message || e);
  }
}

export function isConfirmedItemEntity(ent) {
  if (!ent || typeof ent !== 'object') return false;

  const hasExplicitItemHandle = Boolean(
    entityHasWorldItem(ent) ||
    ent.entityType === 'Item' ||
    ent.itemAddress ||
    ent.invItemStructAddr ||
    ent.worldItemBaseName ||
    ent.worldItemName
  );
  if (hasExplicitItemHandle) return true;

  if (ent.entityType && ent.entityType !== 'Item') return false;
  if (ent.isMonster === true || ent.isNpc === true || ent.isPlayer === true) return false;
  if (typeof ent.isAlive === 'boolean' || Number(ent.healthMax) > 0) return false;

  const rawPath = String(ent.itemPath || ent.baseEntityPath || ent.name || '').trim();
  if (rawPath && NON_ITEM_PATH_RX.test(rawPath)) return false;

  return Boolean(ent.itemPath || ent.baseName || ent.uniqueName || ent.itemClass);
}

function resolveModMetadata(modName) {
  const s = String(modName || '').trim();
  if (!s) return null;
  const direct = lookupModInfo(s);
  if (direct) return direct;
  if (!_RX_H0.test(s)) {
    const t1 = lookupModInfo(`${s}1`);
    if (t1) return { ...t1, tier: 0, maxTier: t1.maxTier };
  }
  return null;
}

export function classifyAffixSlot(modName) {
  const s = String(modName || '').trim();
  if (!s) return 'unknown';

  const indexed = classifyModSlot(s);
  if (indexed === 'prefix' || indexed === 'suffix') return indexed;

  if (!_RX_H0.test(s)) {
    const familySlot = classifyModSlot(`${s}1`);
    if (familySlot === 'prefix' || familySlot === 'suffix') return familySlot;
  }

  if (SUFFIX_MOD_FALLBACK_RX.test(s)) return 'suffix';
  if (PREFIX_MOD_FALLBACK_RX.test(s)) return 'prefix';
  return 'unknown';
}

function resolveEffectiveHazardProfile(explicitProfile) {
  if (explicitProfile && typeof explicitProfile === 'object') {
    return explicitProfile;
  }
  const unified = resolveUnifiedBuildHazardProfile({ localFallback: cfg });
  if (!cfg.syncBuildProfile && !unified.hasOverrides) return cfg;
  return {
    ...cfg,
    buildIsCI: unified.hasOverrides ? unified.buildIsCI : cfg.hazardPreset === 'auto' ? unified.isCI : !!cfg.buildIsCI,
    vetoNoRegen: unified.hasOverrides ? unified.vetoNoRegen : cfg.hazardPreset === 'auto' ? true : !!cfg.vetoNoRegen,
    vetoMinusMaxRes: unified.hasOverrides ? unified.vetoMinusMaxRes : !!cfg.vetoMinusMaxRes,
    vetoElePen: unified.hasOverrides ? unified.vetoElePen : !!cfg.vetoElePen,
    vetoBurningGround: unified.hasOverrides ? unified.vetoBurningGround : !!cfg.vetoBurningGround,
    vetoChaosDmg: unified.hasOverrides
      ? unified.vetoChaosDmg
      : cfg.hazardPreset === 'auto'
        ? !unified.isCI && unified.isLowChaosRes
        : !!cfg.vetoChaosDmg,
    vetoEnfeeble: unified.hasOverrides ? unified.vetoEnfeeble : !!cfg.vetoEnfeeble,
    vetoTempChains: unified.hasOverrides ? unified.vetoTempChains : !!cfg.vetoTempChains,
    vetoLessCooldown: unified.hasOverrides ? unified.vetoLessCooldown : !!cfg.vetoLessCooldown,
    vetoEleReflect: unified.hasOverrides ? unified.vetoEleReflect : !!cfg.vetoEleReflect,
    vetoPhysReflect: unified.hasOverrides ? unified.vetoPhysReflect : !!cfg.vetoPhysReflect,
    vetoNoLeech: unified.hasOverrides ? unified.vetoNoLeech : !!cfg.vetoNoLeech,
    isES: unified.isES,
    isMinion: unified.isMinion,
  };
}

export function evaluateIlvlBreakpoint(ilvl, itemPath = '', baseName = '') {
  const lvl = Number(ilvl) || 0;
  if (lvl <= 0) return { label: '', tone: 'muted' };
  const hay = `${itemPath} ${baseName}`;
  if (WAYSTONE_OR_TABLET_PATH_RX.test(hay)) {
    if (TABLET_PATH_RX.test(hay)) {
      return { label: `Tablet ilvl ${lvl}`, tone: lvl >= 79 ? 'goldBright' : 'cyan' };
    }
    const tier = Math.max(1, Math.min(16, lvl - 64));
    return {
      label: lvl >= 79 ? `T${tier} Endgame (ilvl ${lvl})` : `T${tier} (ilvl ${lvl})`,
      tone: lvl >= 79 ? 'goldBright' : 'cyan',
    };
  }
  if (lvl >= 82) return { label: `ilvl ${lvl} | T1 Pool`, tone: 'goldBright' };
  if (lvl >= 79) return { label: `ilvl ${lvl} | High Pool`, tone: 'emerald' };
  if (lvl >= 75) return { label: `ilvl ${lvl} | Mid Pool`, tone: 'cyan' };
  if (lvl >= 65) return { label: `ilvl ${lvl} | Early Maps`, tone: 'secondary' };
  return { label: `ilvl ${lvl} | Low Pool`, tone: 'muted' };
}

export function evaluateWaystoneHazards(itemMeta, modsInfo, profile = null) {
  const hay = `${itemMeta?.itemPath || ''} ${itemMeta?.baseName || ''} ${itemMeta?.title || ''}`;
  const tabletFlag = isTabletItem(itemMeta) || TABLET_PATH_RX.test(hay);
  const isMapOrTablet = tabletFlag || WAYSTONE_OR_TABLET_PATH_RX.test(hay);
  if (!isMapOrTablet) {
    return { isMapOrTablet: false, isTablet: false, verdict: 'PASS', score: 0, hazards: [] };
  }

  const p = resolveEffectiveHazardProfile(profile);
  const allMods = []
    .concat(Array.isArray(modsInfo?.explicitMods) ? modsInfo.explicitMods : [])
    .concat(Array.isArray(modsInfo?.fracturedMods) ? modsInfo.fracturedMods : [])
    .concat(Array.isArray(modsInfo?.implicitMods) ? modsInfo.implicitMods : [])
    .concat(Array.isArray(modsInfo?.enchantMods) ? modsInfo.enchantMods : []);

  const res = evaluateWaystoneModHazards(allMods, p);
  const comboEval = tabletFlag
    ? { combos: [], comboBonus: 0, hasLethalCombo: false }
    : evaluateWaystoneLethalCombos(allMods);
  let verdict = res.verdict;
  if (comboEval.hasLethalCombo) verdict = 'VETO';
  else if (comboEval.combos.length > 0 && verdict === 'PASS') verdict = 'CAUTION';

  return {
    isMapOrTablet: true,
    isTablet: tabletFlag,
    verdict,
    score: res.score + comboEval.comboBonus,
    vetoCount: res.vetoCount + (comboEval.hasLethalCombo ? comboEval.combos.length : 0),
    cautionCount: res.cautionCount + (!comboEval.hasLethalCombo ? comboEval.combos.length : 0),
    hazards: res.hazards,
    combos: comboEval.combos,
    comboBonus: comboEval.comboBonus,
  };
}

function _readModVal(m, idx = 0) {
  if (!m || typeof m !== 'object') return NaN;
  const legacyKey = idx === 0 ? 'value0' : idx === 1 ? 'value1' : null;
  if (legacyKey && m[legacyKey] !== undefined && m[legacyKey] !== null) {
    return Number(m[legacyKey]);
  }
  if (Array.isArray(m.statValues) && m.statValues[idx] !== undefined && m.statValues[idx] !== null) {
    return Number(m.statValues[idx]);
  }
  if (idx === 0 && m.value !== undefined && m.value !== null) {
    return Number(m.value);
  }
  return NaN;
}

function _extractSignedModNumericValue(m, name) {
  const rawV0 = _readModVal(m, 0);
  if (Number.isFinite(rawV0) && rawV0 !== 0) return rawV0;
  if (!_RX_H1.test(name)) return 0;
  const numM = _RX_H2.exec(name);
  return numM ? Number(numM[1]) || 0 : 0;
}

function _extractModNumericValue(m, name) {
  const signed = _extractSignedModNumericValue(m, name);
  return signed !== 0 ? Math.abs(signed) : 0;
}

function _accumulateWaystoneJuiceMod(acc, m) {
  const name = String(typeof m === 'string' ? m : m?.name || m?.displayName || m?.text || '');
  if (!name) return;
  const val = _extractModNumericValue(m, name);
  if (!(val > 0)) return;
  if (_RX_H3.test(name)) acc.waystoneDropPct += val;
  else if (_RX_H4.test(name)) acc.iiq += val;
  else if (_RX_H5.test(name)) acc.iir += val;
  else if (_RX_H6.test(name)) acc.packSize += val;
  else if (_RX_H7.test(name)) acc.rareMonsters += val;
  else if (_RX_H8.test(name)) acc.deliriousPct += val;
}

export function summarizeWaystoneJuice(modsInfo, thresholds = null) {
  const th = thresholds && typeof thresholds === 'object' ? thresholds : cfg;
  const minIIQ = Math.max(0, Number(th.minWaystoneIIQ ?? 15) || 0);
  const minIIR = Math.max(0, Number(th.minWaystoneIIR ?? 60) || 0);
  const minPack = Math.max(0, Number(th.minWaystonePackSize ?? 20) || 0);
  const minWsDrop = Math.max(0, Number(th.minWaystoneDropPct ?? 200) || 0);

  const allMods = []
    .concat(Array.isArray(modsInfo?.explicitMods) ? modsInfo.explicitMods : [])
    .concat(Array.isArray(modsInfo?.fracturedMods) ? modsInfo.fracturedMods : [])
    .concat(Array.isArray(modsInfo?.implicitMods) ? modsInfo.implicitMods : [])
    .concat(Array.isArray(modsInfo?.enchantMods) ? modsInfo.enchantMods : []);

  const acc = { iiq: 0, iir: 0, packSize: 0, rareMonsters: 0, waystoneDropPct: 0, deliriousPct: 0 };
  for (let i = 0; i < allMods.length; i++) _accumulateWaystoneJuiceMod(acc, allMods[i]);

  const iiq = Math.round(acc.iiq);
  const iir = Math.round(acc.iir);
  const packSize = Math.round(acc.packSize);
  const rareMonsters = Math.round(acc.rareMonsters);
  const waystoneDropPct = Math.round(acc.waystoneDropPct);
  const deliriousPct = Math.round(acc.deliriousPct);

  const hasAny = iiq > 0 || iir > 0 || packSize > 0 || rareMonsters > 0 || waystoneDropPct > 0 || deliriousPct > 0;
  const juiceScore = Math.round(
    iiq * 2.2 + iir * 0.55 + packSize * 1.8 + rareMonsters * 0.9 + waystoneDropPct * 0.08 + deliriousPct * 0.6
  );

  const meetsThresholds = iiq >= minIIQ && iir >= minIIR && packSize >= minPack && waystoneDropPct >= minWsDrop;

  let grade = 'LOW';
  let tone = 'secondary';
  if (meetsThresholds || juiceScore >= 90) {
    grade = 'S-TIER';
    tone = 'goldBright';
  } else if (juiceScore >= 45 || (minIIQ > 0 && iiq >= minIIQ) || (minPack > 0 && packSize >= minPack)) {
    grade = 'GOOD';
    tone = 'emerald';
  }

  const parts = [];
  if (iiq > 0) parts.push(`IIQ +${iiq}%`);
  if (iir > 0) parts.push(`IIR +${iir}%`);
  if (packSize > 0) parts.push(`Pack +${packSize}%`);
  if (rareMonsters > 0) parts.push(`Rare +${rareMonsters}%`);
  if (waystoneDropPct > 0) parts.push(`WS +${waystoneDropPct}%`);
  if (deliriousPct > 0) parts.push(`Deli ${deliriousPct}%`);

  return {
    hasAny,
    iiq,
    iir,
    packSize,
    rareMonsters,
    waystoneDropPct,
    deliriousPct,
    juiceScore,
    grade,
    tone,
    meetsThresholds,
    summaryLine: hasAny ? `JUICE [${grade}]: ${parts.join(' | ')}` : '',
  };
}

function _formatEvShort(analysis, quoteMode = cfg.priceQuoteCurrency) {
  if (!analysis || !(analysis.chaosEv > 0)) return '';
  const mode = String(quoteMode || 'auto').toLowerCase();
  if (mode === 'divine') {
    return `${analysis.divineEv >= 10 ? analysis.divineEv.toFixed(1) : analysis.divineEv.toFixed(2)} Div`;
  }
  if (mode === 'exalt') {
    const ex = Number(analysis.exaltEv) || 0;
    return `${ex >= 10 ? Math.round(ex) : ex.toFixed(1)} Ex`;
  }
  if (mode === 'chaos') {
    return `${analysis.chaosEv >= 10 ? Math.round(analysis.chaosEv) : analysis.chaosEv.toFixed(1)} c`;
  }
  if (analysis.divineEv >= 0.5) return `${analysis.divineEv.toFixed(2)} Div`;
  const ex = Number(analysis.exaltEv) || 0;
  if (ex >= 1 && analysis.exaltEv !== undefined) {
    return `${ex >= 10 ? Math.round(ex) : ex.toFixed(1)} Ex`;
  }
  return `${analysis.chaosEv >= 10 ? Math.round(analysis.chaosEv) : analysis.chaosEv.toFixed(1)} c`;
}

function _buildMapOrTabletAdvice(analysis, hints) {
  const isTablet = !!analysis.waystone?.isTablet;
  const verdict = analysis.waystone?.verdict || 'PASS';
  const combos = Array.isArray(analysis.waystone?.combos) ? analysis.waystone.combos : [];
  if (combos.length > 0) {
    hints.push({
      text: `LETHAL COMBO (+${analysis.waystone.comboBonus}): ${combos[0].label}`,
      tone: 'crimson',
    });
  }
  if (verdict === 'VETO') {
    hints.push({
      text: isTablet
        ? 'VETO Tablet mod - stash or swap before slotting into Tower'
        : 'VETO mod detected - Chaos reroll or stash for another build',
      tone: 'crimson',
    });
    return hints;
  }
  const openTotal = (analysis.openPrefixes || 0) + (analysis.openSuffixes || 0);
  if (isTablet) {
    if (openTotal > 0) {
      hints.push({
        text: `Safe Precursor Tablet (${openTotal} open mod) - Augment before Tower slotting`,
        tone: 'emerald',
      });
    } else {
      hints.push({ text: 'Precursor Tablet PASS - ready to slot into Atlas Tower', tone: 'emerald' });
    }
    return hints;
  }
  if (openTotal > 0) {
    hints.push({
      text: `Safe Waystone (${openTotal} open mod${openTotal === 1 ? '' : 's'}) - Exalt before Vaaling`,
      tone: 'emerald',
    });
  } else {
    hints.push({ text: 'Full 6-mod Waystone PASS - ready to run or Vaal for T16', tone: 'emerald' });
  }
  return hints;
}

export function resolveTieredCurrencyEligibility(ilvl = 0) {
  const lv = Math.max(0, Number(ilvl) || 0);
  return {
    greaterTransmuteAug: lv >= 44,
    perfectTransmuteAug: lv >= 70,
    greaterRegalExaltChaos: lv >= 35,
    perfectRegalExaltChaos: lv >= 50,
    bestTransmuteLabel: lv >= 70 ? 'Perfect Transmute' : lv >= 44 ? 'Greater Transmute' : 'Transmute',
    bestAugLabel: lv >= 70 ? 'Perfect Augment' : lv >= 44 ? 'Greater Augment' : 'Augment',
    bestRegalLabel: lv >= 50 ? 'Perfect Regal' : lv >= 35 ? 'Greater Regal' : 'Regal Orb',
    bestExaltLabel: lv >= 50 ? 'Greater/Perfect Exalt' : lv >= 35 ? 'Greater Exalt' : 'Exalt',
  };
}

export function resolveItemAffixLimits(ent, mods, rarity, baseName = '', itemPath = '') {
  if (rarity !== 1 && rarity !== 2) return { maxPrefixes: 0, maxSuffixes: 0 };
  const hay = `${baseName || ''} ${itemPath || ''} ${ent?.itemClass || ''} ${ent?.name || ''}`.toLowerCase();
  if (_RX_H9.test(hay)) {
    return { maxPrefixes: 1, maxSuffixes: 1 };
  }
  const isTablet = _RX_H10.test(hay);
  const isJewel = !isTablet && _RX_H11.test(hay);
  let maxP = rarity === 1 ? 1 : isJewel || isTablet ? 2 : 3;
  let maxS = rarity === 1 ? 1 : isJewel || isTablet ? 2 : 3;

  const itemStats = ent?.stats || mods?.stats || null;
  let deltaP = 0;
  let deltaS = 0;
  if (itemStats && typeof itemStats === 'object') {
    const rawP = Number(
      itemStats[POE2_STAT_IDS.LOCAL_MAX_PREFIXES_ADD] ?? itemStats[String(POE2_STAT_IDS.LOCAL_MAX_PREFIXES_ADD)]
    );
    const rawS = Number(
      itemStats[POE2_STAT_IDS.LOCAL_MAX_SUFFIXES_ADD] ?? itemStats[String(POE2_STAT_IDS.LOCAL_MAX_SUFFIXES_ADD)]
    );
    if (Number.isFinite(rawP) && rawP !== 0) deltaP = Math.trunc(rawP);
    if (Number.isFinite(rawS) && rawS !== 0) deltaS = Math.trunc(rawS);
  }
  if (deltaP === 0 && deltaS === 0 && _RX_H12.test(hay)) {
    deltaP = 2;
    deltaS = -2;
  }
  maxP = Math.max(0, maxP + deltaP);
  maxS = Math.max(0, maxS + deltaS);
  return { maxPrefixes: maxP, maxSuffixes: maxS };
}

export function computeSalvageYield(item, opts = null) {
  if (!item || typeof item !== 'object') return null;
  const hay =
    `${item.rawBaseName || item.baseName || ''} ${item.title || item.name || ''} ${item.itemPath || ''} ${item.itemClass || ''}`.toLowerCase();
  if (_RX_H13.test(hay)) {
    return null;
  }
  const quality = Math.max(0, Math.min(30, Number(item.quality ?? item.itemQuality ?? opts?.quality ?? 0) || 0));
  const sockObj = item.socketInfo || opts?.socketInfo || null;
  const sockets = Math.max(
    0,
    Math.trunc(
      Number(sockObj?.totalSockets ?? sockObj?.sockets ?? item.sockets ?? item.socketCount ?? opts?.sockets ?? 0) || 0
    )
  );
  if (quality <= 0 && sockets <= 0) return null;

  let qualityMatName = '';
  if (quality > 0) {
    if (_RX_H14.test(hay)) {
      qualityMatName = "Glassblower's Bauble";
    } else if (_RX_H15.test(hay) && !_RX_H16.test(hay)) {
      qualityMatName = "Arcanist's Etcher";
    } else if (_RX_H17.test(hay)) {
      qualityMatName = "Blacksmith's Whetstone";
    } else {
      qualityMatName = "Armourer's Scrap";
    }
  }

  const expectedQualityMats = quality > 0 ? quality / 5 : 0;
  const expectedArtificerShards = sockets;
  const priceLookup = opts?.priceFn || ((it) => POE2Cache.getItemPriceChaos?.(it) || 0);
  const { exaltRate } = _resolveCurrencyRates(opts || {});
  const qUnitChaos = qualityMatName ? Number(priceLookup({ name: qualityMatName }) || 0) : 0;
  let shardUnitChaos = expectedArtificerShards > 0 ? Number(priceLookup({ name: "Artificer's Shard" }) || 0) : 0;
  if (expectedArtificerShards > 0 && !(shardUnitChaos > 0)) {
    const orbChaos = Number(priceLookup({ name: "Artificer's Orb" }) || 0);
    if (orbChaos > 0) shardUnitChaos = orbChaos / 10;
  }
  const chaosEv = expectedQualityMats * qUnitChaos + expectedArtificerShards * shardUnitChaos;
  const exaltEv = chaosEv / exaltRate;
  const parts = [];
  if (expectedQualityMats > 0) parts.push(`${expectedQualityMats.toFixed(1)}x ${qualityMatName}`);
  if (expectedArtificerShards > 0) {
    parts.push(`${expectedArtificerShards}x Artificer's Shard`);
  }
  return {
    salvageable: true,
    worthSalvaging: expectedQualityMats > 0 || expectedArtificerShards > 0,
    quality,
    sockets,
    qualityMatName,
    expectedQualityMats,
    expectedArtificerShards,
    chaosEv,
    exaltEv,
    summary: parts.join(' + '),
  };
}
const LIQUID_TIER_MAP = Object.freeze({
  ire: { tier: 1, tone: 'secondary' },
  guilt: { tier: 2, tone: 'secondary' },
  greed: { tier: 3, tone: 'cyan' },
  paranoia: { tier: 4, tone: 'cyan' },
  envy: { tier: 5, tone: 'emerald' },
  disgust: { tier: 6, tone: 'emerald' },
  despair: { tier: 7, tone: 'gold' },
  fear: { tier: 8, tone: 'goldBright' },
  suffering: { tier: 9, tone: 'goldBright' },
  isolation: { tier: 10, tone: 'goldBright' },
});

const ABYSSAL_BONE_TARGETS = Object.freeze({
  jawbone: 'Weapons (Desecrate at Well of Souls)',
  rib: 'Body / Helm / Gloves / Boots / Shield / Focus',
  collarbone: 'Rings / Amulets / Belts',
  cranium: 'Jewels',
  vertebrae: 'Waystones / Precursor Tablets',
});

export function classifyPoE2ConsumableHint(analysis) {
  if (!analysis || typeof analysis !== 'object') return null;
  const hay = `${analysis.title || ''} ${analysis.baseName || ''} ${analysis.itemPath || ''} ${analysis.itemClass || ''}`;
  if (!hay.trim()) return null;

  if (_RX_H18.test(hay)) {
    const lvlMatch = _RX_H19.exec(hay);
    const lvl = lvlMatch ? Number(lvlMatch[1]) : Number(analysis.ilvl || analysis.requiredLevel || 0);
    if (lvl >= 20) {
      return { text: 'Lv 20 Uncut Gem - JACKPOT endgame gem, high trade value!', tone: 'goldBright' };
    }
    if (lvl >= 19) {
      return { text: 'Lv 19 Uncut Gem - Endgame tier, keep or trade on Exchange', tone: 'gold' };
    }
    if (lvl >= 18) {
      return { text: `Lv ${lvl} Uncut Gem - Useful endgame upgrade / Vaal 21 target`, tone: 'emerald' };
    }
    return { text: 'Uncut Gem - right-click to engrave Skill/Spirit/Support gem', tone: 'cyan' };
  }

  const liqM = _RX_H20.exec(hay);
  if (liqM) {
    const key = liqM[1].toLowerCase();
    const info = LIQUID_TIER_MAP[key];
    const cap = key[0].toUpperCase() + key.slice(1);
    if (info && info.tier >= 8) {
      return {
        text: `Delirium Liquid ${cap} (T${info.tier}/10) - High-tier Anoint / Waystone Instill jackpot!`,
        tone: info.tone,
      };
    }
    return {
      text: `Delirium Liquid ${cap} (T${info ? info.tier : '?'}/10) - Instill Waystones or Anoint Amulets (3-to-1 upgrade)`,
      tone: info ? info.tone : 'cyan',
    };
  }

  const boneM = _RX_H21.exec(hay);
  if (boneM && _RX_H22.test(hay)) {
    const bk = boneM[1].toLowerCase();
    const slotHint = ABYSSAL_BONE_TARGETS[bk] || 'Equipment';
    const isAncient = _RX_H23.test(hay);
    return {
      text: `Abyssal ${boneM[1]} (${isAncient ? 'Ancient high-roll' : 'Desecration'}) -> ${slotHint}`,
      tone: isAncient ? 'goldBright' : 'violet',
    };
  }

  return null;
}

function getAnalysisBaseName(itemMeta) {
  return String(itemMeta?.rawBaseName || itemMeta?.baseName || itemMeta?.title || '');
}

export function buildCraftAdvice(analysis) {
  const hints = [];
  if (!analysis) return hints;

  if (analysis.chaosEv >= (Number(cfg.highValueChaos) || 20)) {
    hints.push({
      text: `High-EV item (~${_formatEvShort(analysis, cfg.priceQuoteCurrency)}) - verify rolls before crafting`,
      tone: 'goldBright',
    });
  }

  if (analysis.corrupted || analysis.duplicated) {
    const lockBase = analysis.duplicated ? 'Mirrored' : 'Corrupted';
    if (analysis.waystone?.isMapOrTablet) {
      const kind = analysis.waystone.isTablet ? 'Tablet' : 'Waystone';
      if (analysis.waystone.verdict === 'VETO') {
        hints.push({ text: `${lockBase} ${kind} VETO - craft-locked, do not run!`, tone: 'crimson' });
      } else {
        hints.push({ text: `${lockBase} ${kind} PASS - craft-locked, ready to run`, tone: 'amber' });
      }
    } else {
      hints.push({ text: `${lockBase} item - permanently craft-locked`, tone: 'crimson' });
    }
    return hints;
  }

  if (!analysis.identified) {
    if (analysis.rarity === 3 && analysis.uniqueDisambig?.names?.length > 0) {
      const names = analysis.uniqueDisambig.names.slice(0, 3).join(' / ');
      hints.push({
        text: analysis.uniqueDisambig.ambiguous
          ? `UnID Unique candidates: ${names} - ID or price-check`
          : `UnID Unique match: ${names} - ID to verify rolls`,
        tone: 'goldBright',
      });
    } else if (analysis.unidentifiedTier > 0) {
      hints.push({
        text: `Unidentified Tier ${analysis.unidentifiedTier} - high mod roll floor, ID immediately!`,
        tone: 'goldBright',
      });
    } else if (analysis.waystone?.isMapOrTablet) {
      const kind = analysis.waystone.isTablet ? 'Precursor Tablet' : 'Waystone';
      hints.push({ text: `Unidentified ${kind} - identify before crafting or running`, tone: 'secondary' });
    } else {
      hints.push({ text: 'Unidentified item - identify to inspect affixes & craft paths', tone: 'secondary' });
    }
    return hints;
  }

  if (analysis.waystone?.isMapOrTablet) {
    return _buildMapOrTabletAdvice(analysis, hints);
  }

  const consumableHint = classifyPoE2ConsumableHint(analysis);
  if (consumableHint) {
    hints.push(consumableHint);
    return hints;
  }

  if (analysis.rarity === 3) {
    hints.push({ text: 'Unique item - Vaal Orb or Omen of Corruption for extra implicit/socket', tone: 'amber' });
    _pushSocketCraftHint(analysis, hints);
    return hints;
  }

  const tierGates = resolveTieredCurrencyEligibility(analysis.ilvl);
  const craftHay =
    `${analysis.itemClass || ''} ${analysis.itemPath || ''} ${getAnalysisBaseName(analysis)}`.toLowerCase();
  const isFlaskOrCharm = _RX_H9.test(craftHay);

  if (isFlaskOrCharm) {
    if (analysis.rarity === 0) {
      hints.push({
        text: `Normal Flask/Charm - ${tierGates.bestTransmuteLabel} to Magic (cannot use Alchemy/Chance/Essence)`,
        tone: 'secondary',
      });
    } else {
      const total = (analysis.prefixCount || 0) + (analysis.suffixCount || 0);
      hints.push(
        total < 2
          ? {
              text: `${total}-mod Magic Flask/Charm - ${tierGates.bestAugLabel} to fill 1P/1S (cannot Regal to Rare)`,
              tone: 'cyan',
            }
          : {
              text: '2-mod Magic Flask/Charm (1P/1S cap) - max affixes (cannot Regal or Essence to Rare)',
              tone: 'emerald',
            }
      );
    }
    return hints;
  }

  if (analysis.rarity === 0) {
    hints.push(
      analysis.ilvl >= 82
        ? {
            text: `ilvl 82+ Normal base - ${tierGates.bestTransmuteLabel} / Orb of Alchemy / Chance (Essences require Magic/Rare)`,
            tone: 'gold',
          }
        : {
            text: `Normal base - ${tierGates.bestTransmuteLabel} / Alchemy / Chance to start craft`,
            tone: 'secondary',
          }
    );
    _pushSocketCraftHint(analysis, hints);
    return hints;
  }

  if (analysis.rarity === 1) {
    const maxP = Number(analysis.maxPrefixes ?? 1);
    const maxS = Number(analysis.maxSuffixes ?? 1);
    const maxMagicTotal = maxP + maxS;
    const total = (analysis.prefixCount || 0) + (analysis.suffixCount || 0);
    hints.push(
      total < maxMagicTotal
        ? {
            text: `${total}-mod Magic - ${tierGates.bestAugLabel} before ${tierGates.bestRegalLabel} / Lesser-Greater Essence`,
            tone: 'cyan',
          }
        : {
            text: `${total}-mod Magic - ${tierGates.bestRegalLabel} or Lesser/Normal/Greater Essence to promote to Rare`,
            tone: 'cyan',
          }
    );
    _pushSocketCraftHint(analysis, hints);
    return hints;
  }

  _appendRareCraftHints(analysis, tierGates, hints);
  _pushSocketCraftHint(analysis, hints);
  return hints;
}

function _formatCraftCurrencyGuard(currencyName, baseEvChaos) {
  let cost;
  try {
    cost = Number(POE2Cache.getItemPriceChaos?.({ name: currencyName }) || 0);
  } catch (_) {
    cost = 0;
  }
  if (!(cost > 0)) return { tag: '', overpriced: false, cost: 0 };
  const overpriced = Number.isFinite(baseEvChaos) && baseEvChaos > 0 && cost > baseEvChaos * 1.5;
  return {
    tag: overpriced ? ` (~${Math.round(cost)}c - COST > BASE EV!)` : ` (~${Math.round(cost)}c)`,
    overpriced,
    cost,
  };
}

function _appendRareCraftHints(analysis, tierGates, hints) {
  const maxP = Number(analysis.maxPrefixes ?? 3);
  const maxS = Number(analysis.maxSuffixes ?? 3);
  const totalMax = maxP + maxS;
  const totalMods = (analysis.prefixCount || 0) + (analysis.suffixCount || 0);
  const baseEvChaos = Number(analysis.chaosEv ?? analysis.price?.chaos ?? analysis.marketEvChaos ?? 0) || 0;
  if (analysis.openPrefixes > 0 && analysis.openSuffixes > 0) {
    hints.push({
      text: `Open ${analysis.openPrefixes}P / ${analysis.openSuffixes}S - ${tierGates.bestExaltLabel} or Omen of Greater Exaltation`,
      tone: 'emerald',
    });
  } else if (analysis.openPrefixes > 0) {
    hints.push({
      text: `Open Prefix (${analysis.prefixCount}/${maxP}) - ${tierGates.bestExaltLabel} + Omen of Sinistral Exaltation`,
      tone: 'emerald',
    });
  } else if (analysis.openSuffixes > 0) {
    hints.push({
      text: `Open Suffix (${analysis.suffixCount}/${maxS}) - ${tierGates.bestExaltLabel} + Omen of Dextral Exaltation`,
      tone: 'cyan',
    });
  } else {
    hints.push({
      text: `Full ${totalMax}-mod Rare (${maxP}P/${maxS}S) - Omen of Whittling, Perfect/Corrupted Essence + Crystallisation, or Erasure Annul`,
      tone: 'amber',
    });
  }

  const whittle = computeWhittlingTarget(analysis);
  if (whittle && analysis.t1Count >= 1 && !whittle.hitsT1 && whittle.reqLvl <= 65) {
    const unkNote = whittle.hasUnknownReqLvl ? ` (${whittle.unknownReqLvlCount} unindexed mod - verify!)` : '';
    const wGuard = _formatCraftCurrencyGuard('Omen of Whittling', baseEvChaos);
    if (whittle.tiedCount > 1) {
      hints.push({
        text: `Whittling tie (Lv${whittle.reqLvl}): ${whittle.label} (${Math.round(100 / whittle.tiedCount)}% each)${unkNote}${wGuard.tag}`,
        tone: 'amber',
      });
    } else {
      hints.push({
        text: `Omen of Whittling target: ${whittle.label} (Lv${whittle.reqLvl})${unkNote}${wGuard.tag}`,
        tone: whittle.hasUnknownReqLvl || wGuard.overpriced ? 'amber' : 'cyan',
      });
    }
  }

  if (totalMods >= 4 && analysis.t1Count >= 1 && analysis.ilvl >= 75 && !analysis.fractured) {
    const fGuard = _formatCraftCurrencyGuard('Fracturing Orb', baseEvChaos);
    hints.push({
      text: `Fracturing Orb ready: ${analysis.t1Count}/${totalMods} odds to lock T1 mod${fGuard.tag}`,
      tone: fGuard.overpriced ? 'amber' : 'gold',
    });
  }

  if (analysis.ilvl >= 82 && (analysis.openPrefixes > 0 || analysis.openSuffixes > 0)) {
    const bone = classifyDesecrateBone(
      analysis.itemClass,
      `${analysis.itemPath || ''} ${getAnalysisBaseName(analysis)}`.trim(),
      analysis.ilvl
    );
    hints.push({
      text: bone
        ? `ilvl ${analysis.ilvl} T1 base - ${bone.tierLabel} ${bone.bone} Desecrate preserves T1 pool`
        : 'ilvl 82+ T1 base - Abyssal Bone Desecrate preserves T1 pool',
      tone: 'gold',
    });
  }
  if (analysis.t1Count >= 2 && analysis.avgT1RollPct !== null && analysis.avgT1RollPct <= 45) {
    const dGuard = _formatCraftCurrencyGuard('Divine Orb', baseEvChaos);
    hints.push({
      text: `Divine Orb candidate: ${analysis.t1Count}x T1 rolls avg ${analysis.avgT1RollPct}% perfection${dGuard.tag}`,
      tone: dGuard.overpriced ? 'amber' : 'gold',
    });
  }
  if (analysis.gearScore && analysis.gearScore.isWearable && analysis.gearScore.score >= 55) {
    hints.push({
      text: `Build Gear Score: ${analysis.gearScore.score}/100 (${analysis.gearScore.grade})`,
      tone: analysis.gearScore.score >= 80 ? 'goldBright' : 'emerald',
    });
  }
}

function _pushSocketCraftHint(analysis, hints) {
  const si = analysis.socketInfo;
  if (!si || !si.hasSocketComponent || !si.socketCountKnown || analysis.corrupted) return;
  if (si.socketsMax > 0 && si.sockets < si.socketsMax) {
    hints.push({
      text: `Artificer's Orb - add socket (${si.sockets}/${si.socketsMax} verified)`,
      tone: 'cyan',
    });
  }
}

function _pushSocketMetaChip(analysis, metaChips) {
  const si = analysis.socketInfo;
  if (!si || !si.hasSocketComponent || !(si.socketsMax > 0)) return;
  if (si.socketCountKnown) {
    const filledTag = si.filledSockets > 0 ? ` (${si.filledSockets}R)` : '';
    metaChips.push({
      text: `SOCK ${si.sockets}/${si.socketsMax}${filledTag}`,
      tone: si.sockets >= si.socketsMax ? 'emerald' : 'cyan',
    });
  } else {
    metaChips.push({ text: `SOCK ?/${si.socketsMax}`, tone: 'amber' });
  }
}

const WEARABLE_SLOT_RX =
  /body|armour|helmet|glove|boot|shield|buckler|quiver|focus|ring|amulet|belt|bow|crossbow|wand|staff|quarterstaff|mace|sword|axe|spear|sceptre|claw|dagger|flail|talisman|weapon/i;
const NON_EQUIP_SLOT_RX =
  /flask|charm|jewel|currency|gem|waystone|mapkey|tablet|toweraugment|quest|rune|soulcore|omen|relic|splinter|catalyst|essence|distilled/i;

function _accumulateGearPseudoMod(acc, mod) {
  const name = String(typeof mod === 'string' ? mod : mod?.name || mod?.displayName || mod?.text || '');
  if (!name) return;
  const val = _extractSignedModNumericValue(mod, name);
  if (val === 0) return;
  const low = name.toLowerCase();

  if (!_RX_H24.test(low)) {
    const negKeyword = _RX_H25.test(low);
    const signedResVal = negKeyword && val > 0 ? -val : val;
    if (_RX_H26.test(low)) {
      acc.eleRes += signedResVal * 3;
      return;
    }
    const hasFire = _RX_H27.test(low);
    const hasCold = _RX_H28.test(low);
    const hasLight = _RX_H29.test(low);
    if (_RX_H30.test(low)) {
      if (_RX_H31.test(low)) {
        acc.chaosRes += signedResVal;
        return;
      }
      const eleCnt = (hasFire ? 1 : 0) + (hasCold ? 1 : 0) + (hasLight ? 1 : 0);
      if (eleCnt > 0) {
        acc.eleRes += signedResVal * eleCnt;
        return;
      }
    }
  }

  if (_RX_H32.test(low) && !_RX_H33.test(low)) {
    const signedMs = _RX_H34.test(low) && val > 0 ? -val : val;
    acc.moveSpeed += signedMs;
    return;
  }

  if (_RX_H35.test(low) && !_RX_H36.test(low) && !_RX_H37.test(low)) {
    acc.flatLife += val;
    return;
  }

  if (_RX_H38.test(low) && !_RX_H39.test(low)) {
    acc.flatEs += val;
    return;
  }

  if (!_RX_H40.test(low)) {
    if (_RX_H41.test(low)) {
      acc.totalAttrs += val * 3;
      return;
    }
    const hasStr = _RX_H42.test(low);
    const hasDex = _RX_H43.test(low);
    const hasInt = _RX_H44.test(low);
    const attrCnt = (hasStr ? 1 : 0) + (hasDex ? 1 : 0) + (hasInt ? 1 : 0);
    if (attrCnt > 0) {
      acc.totalAttrs += val * attrCnt;
    }
  }
}

export function summarizeGearPseudoStats(itemMeta, modsInfo) {
  if (!itemMeta || itemMeta.identified === false) return null;
  if (itemMeta.waystone?.isMapOrTablet) return null;
  const pathCls = `${String(itemMeta.itemPath || '')} ${String(itemMeta.itemClass || '')}`;
  const slotHay = `${pathCls} ${String(itemMeta.baseName || '')}`;
  if (NON_EQUIP_SLOT_RX.test(pathCls) || !WEARABLE_SLOT_RX.test(slotHay)) return null;

  const allMods = []
    .concat(Array.isArray(modsInfo?.implicitMods) ? modsInfo.implicitMods : [])
    .concat(Array.isArray(modsInfo?.fracturedMods) ? modsInfo.fracturedMods : [])
    .concat(Array.isArray(modsInfo?.explicitMods) ? modsInfo.explicitMods : [])
    .concat(Array.isArray(modsInfo?.enchantMods) ? modsInfo.enchantMods : []);
  if (allMods.length === 0) return null;

  const acc = { eleRes: 0, chaosRes: 0, flatLife: 0, flatEs: 0, totalAttrs: 0, moveSpeed: 0 };
  for (let i = 0; i < allMods.length; i++) _accumulateGearPseudoMod(acc, allMods[i]);

  const eleRes = Math.round(acc.eleRes);
  const chaosRes = Math.round(acc.chaosRes);
  const flatLife = Math.round(acc.flatLife);
  const flatEs = Math.round(acc.flatEs);
  const totalAttrs = Math.round(acc.totalAttrs);
  const moveSpeed = Math.round(acc.moveSpeed);
  const hasAny =
    eleRes !== 0 || chaosRes !== 0 || flatLife !== 0 || flatEs !== 0 || totalAttrs !== 0 || moveSpeed !== 0;
  if (!hasAny) return null;

  const fmtSigned = (n, suffix = '') => `${n > 0 ? '+' : ''}${n}${suffix}`;
  const parts = [];
  if (eleRes !== 0) parts.push(`EleRes ${fmtSigned(eleRes, '%')}`);
  if (chaosRes !== 0) parts.push(`Chaos ${fmtSigned(chaosRes, '%')}`);
  if (flatLife !== 0) parts.push(`Life ${fmtSigned(flatLife)}`);
  if (flatEs !== 0) parts.push(`ES ${fmtSigned(flatEs)}`);
  if (totalAttrs !== 0) parts.push(`Attr ${fmtSigned(totalAttrs)}`);
  if (moveSpeed !== 0) parts.push(`MS ${fmtSigned(moveSpeed, '%')}`);

  return {
    hasAny,
    eleRes,
    chaosRes,
    flatLife,
    flatEs,
    totalAttrs,
    moveSpeed,
    summaryLine: parts.join(' | '),
  };
}

function _computeGearAffixWeight(nm, profile) {
  const isCI = Boolean(profile?.buildIsCI || profile?.ci);
  const isES = Boolean(profile?.isES);
  const isMinion = Boolean(profile?.isMinion);

  if (_RX_H45.test(nm)) return 26;
  if (_RX_H46.test(nm)) return 24;
  if (_RX_H47.test(nm)) return isCI ? 24 : isES ? 22 : 15;
  if (_RX_H48.test(nm)) return isCI ? 2 : 22;
  if (_RX_H49.test(nm)) return 22;
  if (_RX_H50.test(nm)) {
    return 20;
  }
  if (_RX_H51.test(nm)) return isCI || isES ? 20 : 16;
  if (_RX_H52.test(nm)) return isMinion ? 22 : 12;
  if (_RX_H53.test(nm)) return 20;
  if (_RX_H54.test(nm)) return 18;
  if (_RX_H55.test(nm)) return 14;
  if (_RX_H56.test(nm)) return 16;
  if (_RX_H57.test(nm)) return 16;
  if (_RX_H58.test(nm)) return 14;
  if (_RX_H59.test(nm)) return 13;
  return 8;
}

function _computeResContribution(nm, slot) {
  const v0 = Number(slot?.val0);
  const hasVal = Number.isFinite(v0) && v0 !== 0;
  if (_RX_H53.test(nm)) {
    return hasVal ? v0 * 3 : slot.tier === 1 ? 48 : slot.tier === 2 ? 39 : 30;
  }
  if (_RX_H60.test(nm)) {
    return hasVal ? v0 : slot.tier === 1 ? 42 : slot.tier === 2 ? 34 : 24;
  }
  return 0;
}

export function scoreGearForBuild(analysis, profile = null) {
  if (!analysis || !analysis.identified || (analysis.rarity !== 1 && analysis.rarity !== 2)) {
    return { isWearable: false, score: 0, isGodRoll: false, grade: 'N/A', totalRes: 0, breakdown: [] };
  }
  const pathCls = `${String(analysis.itemPath || '')} ${String(analysis.itemClass || '')}`;
  const slotHay = `${pathCls} ${getAnalysisBaseName(analysis)}`;
  if (NON_EQUIP_SLOT_RX.test(pathCls) || !WEARABLE_SLOT_RX.test(slotHay) || analysis.waystone?.isMapOrTablet) {
    return { isWearable: false, score: 0, isGodRoll: false, grade: 'N/A', totalRes: 0, breakdown: [] };
  }

  const allSlots = []
    .concat(Array.isArray(analysis.prefixSlots) ? analysis.prefixSlots : [])
    .concat(Array.isArray(analysis.suffixSlots) ? analysis.suffixSlots : []);
  let pts = 0;
  let totalRes = 0;
  const breakdown = [];

  for (let i = 0; i < allSlots.length; i++) {
    const s = allSlots[i];
    if (!s || !s.name || s.name === 'unknown') continue;
    const nm = String(s.name);
    const tierMul = s.tier === 1 ? 1.0 : s.tier === 2 ? 0.78 : s.tier === 3 ? 0.56 : s.tier > 0 ? 0.32 : 0.45;
    const weight = _computeGearAffixWeight(nm, profile);
    totalRes += _computeResContribution(nm, s);
    const gained = Math.round(weight * tierMul);
    pts += gained;
    breakdown.push({ name: nm, gained, tier: s.tier || 0 });
  }

  if (Number.isFinite(analysis.avgT1RollPct) && analysis.t1Count > 0) {
    pts += Math.round((analysis.avgT1RollPct / 100) * 10);
  }
  const score = Math.max(0, Math.min(100, pts));
  const grade = score >= 82 ? 'BIS' : score >= 65 ? 'GREAT' : score >= 45 ? 'SOLID' : 'WEAK';
  return { isWearable: true, score, isGodRoll: score >= 85, grade, totalRes, breakdown };
}

function _isTwoHandedWeaponMeta(itemMeta) {
  const hay = `${String(itemMeta?.itemPath || '')} ${String(itemMeta?.itemClass || '')} ${getAnalysisBaseName(itemMeta)}`;
  return _RX_H61.test(hay) && !_RX_H62.test(hay);
}

export function resolveWearableEquipSlots(itemMeta, weaponSetIndex = 0) {
  if (!itemMeta || typeof itemMeta !== 'object') return null;
  if (itemMeta.waystone?.isMapOrTablet) return null;
  const pathCls = `${String(itemMeta.itemPath || '')} ${String(itemMeta.itemClass || '')}`.trim();
  const hay = `${pathCls} ${getAnalysisBaseName(itemMeta)}`.trim();
  if (!hay || NON_EQUIP_SLOT_RX.test(pathCls)) return null;

  const ws2 = (Number(weaponSetIndex) & 1) === 1;
  if (_RX_H63.test(hay)) {
    return { slotLabel: 'Body', invIds: [INV.BODY] };
  }
  if (_RX_H64.test(hay)) {
    return { slotLabel: 'Helm', invIds: [INV.HELM] };
  }
  if (_RX_H65.test(hay)) {
    return { slotLabel: 'Gloves', invIds: [INV.GLOVES] };
  }
  if (_RX_H66.test(hay)) {
    return { slotLabel: 'Boots', invIds: [INV.BOOTS] };
  }
  if (_RX_H67.test(hay)) {
    return { slotLabel: 'Ring', invIds: [INV.RING1, INV.RING2] };
  }
  if (_RX_H68.test(hay)) {
    return { slotLabel: 'Amulet', invIds: [INV.AMULET] };
  }
  if (_RX_H69.test(hay)) {
    return { slotLabel: 'Belt', invIds: [INV.BELT] };
  }
  if (_RX_H70.test(hay)) {
    return {
      slotLabel: ws2 ? 'Offhand II' : 'Offhand',
      invIds: [ws2 ? INV.OFFHAND2 : INV.OFFHAND1, ws2 ? INV.WEAPON2 : INV.WEAPON1],
    };
  }
  if (_RX_H71.test(hay)) {
    return { slotLabel: ws2 ? 'Offhand II' : 'Offhand', invIds: [ws2 ? INV.OFFHAND2 : INV.OFFHAND1] };
  }
  if (_RX_H72.test(hay)) {
    return { slotLabel: ws2 ? 'Weapon II' : 'Weapon', invIds: [ws2 ? INV.WEAPON2 : INV.WEAPON1] };
  }
  return null;
}

export function compareGearUpgrade(candidateAnalysis, equippedAnalysis, profile = null) {
  const cand = scoreGearForBuild(candidateAnalysis, profile);
  if (!cand.isWearable) return { comparable: false, verdict: 'N/A', deltaPct: 0, resLossWarning: false };
  if (!equippedAnalysis) {
    return {
      comparable: true,
      verdict: 'EMPTY_SLOT',
      deltaPct: 100,
      candScore: cand.score,
      eqScore: 0,
      resLossWarning: false,
    };
  }
  if (equippedAnalysis.rarity === 3) {
    return {
      comparable: false,
      verdict: 'UNIQUE_EQUIPPED',
      deltaPct: 0,
      candScore: cand.score,
      eqScore: 0,
      resLoss: 0,
      resLossWarning: false,
    };
  }
  const eq = scoreGearForBuild(equippedAnalysis, profile);
  if (!eq.isWearable && equippedAnalysis.rarity !== 0) {
    return {
      comparable: false,
      verdict: 'N/A',
      deltaPct: 0,
      candScore: cand.score,
      eqScore: 0,
      resLoss: 0,
      resLossWarning: false,
    };
  }
  const base = Math.max(10, eq.score);
  const deltaPct = Math.round(((cand.score - eq.score) / base) * 100);
  const verdict = deltaPct >= 8 ? 'UPGRADE' : deltaPct <= -8 ? 'DOWNGRADE' : 'SIDEGRADE';
  const resLoss = Math.max(0, eq.totalRes - cand.totalRes);
  return {
    comparable: true,
    verdict,
    deltaPct,
    candScore: cand.score,
    eqScore: eq.score,
    resLoss,
    resLossWarning: resLoss >= 25,
  };
}

export function computeWhittlingTarget(analysis, side = 'any') {
  if (!analysis || analysis.rarity !== 2) return null;
  const all = [];
  let unknownReqLvlCount = 0;
  const pSlots = Array.isArray(analysis.prefixSlots) ? analysis.prefixSlots : [];
  const sSlots = Array.isArray(analysis.suffixSlots) ? analysis.suffixSlots : [];
  if (side !== 'suffix') {
    for (let i = 0; i < pSlots.length; i++) {
      const m = pSlots[i];
      if (!m || m.isFractured) continue;
      if (m.reqLvl > 0) all.push({ ...m, side: 'P' });
      else unknownReqLvlCount++;
    }
  }
  if (side !== 'prefix') {
    for (let i = 0; i < sSlots.length; i++) {
      const m = sSlots[i];
      if (!m || m.isFractured) continue;
      if (m.reqLvl > 0) all.push({ ...m, side: 'S' });
      else unknownReqLvlCount++;
    }
  }
  if (all.length === 0) return null;
  let minLvl = Infinity;
  for (let i = 0; i < all.length; i++) {
    if (all[i].reqLvl < minLvl) minLvl = all[i].reqLvl;
  }
  const lowest = all.filter((m) => m.reqLvl === minLvl);
  const hitsT1 = lowest.some((m) => m.isT1);
  const cleanName = (raw) =>
    String(raw || '')
      .replace(_RX_H73, '')
      .replace(_RX_H74, '$1 $2')
      .replace(_RX_H75, '')
      .trim();
  const label = lowest
    .slice(0, 2)
    .map((m) => `[${m.side}${m.tier > 0 ? `:T${m.tier}` : ''}] ${cleanName(m.name)}`)
    .join(' / ');
  return {
    reqLvl: minLvl,
    tiedCount: lowest.length,
    hitsT1,
    targets: lowest,
    label,
    side,
    unknownReqLvlCount,
    hasUnknownReqLvl: unknownReqLvlCount > 0,
  };
}

export function classifyDesecrateBone(itemClass, itemPath = '', ilvl = 80) {
  const s = `${String(itemClass || '')} ${String(itemPath || '')}`.toLowerCase();
  if (!s.trim()) return null;
  let bone = null;
  if (_RX_H76.test(s)) bone = 'Cranium';
  else if (_RX_H77.test(s)) bone = 'Collarbone';
  else if (_RX_H78.test(s)) bone = 'Vertebrae';
  else if (_RX_H79.test(s)) {
    bone = 'Jawbone';
  } else if (_RX_H80.test(s)) {
    bone = 'Rib';
  }
  if (!bone) return null;
  const lv = Number(ilvl) || 0;
  const tierLabel = lv > 0 && lv <= 64 ? 'Gnawed (ilvl<=64)' : 'Ancient/Preserved';
  return { bone, tierLabel, isLowTier: lv > 0 && lv <= 64 };
}

function _formatModName(mod, modMeta = null) {
  const raw = String(mod?.name || mod || '');
  if (!raw) return '';
  const clean = raw
    .replace(_RX_H73, '')
    .replace(_RX_H74, '$1 $2')
    .replace(_RX_H81, ' ')
    .replace(_RX_H75, '')
    .replace(_RX_H82, ' ')
    .trim();
  const v0Num = _readModVal(mod, 0);
  const v1Num = _readModVal(mod, 1);
  const hasV0 = Number.isFinite(v0Num) && v0Num !== 0;
  const hasV1 = Number.isFinite(v1Num) && v1Num !== 0 && v1Num !== v0Num;
  const valPart = hasV0 && hasV1 ? ` (${v0Num}-${v1Num})` : hasV0 ? ` (${v0Num})` : '';
  let pctTag = '';
  if (hasV0 && modMeta && modMeta.min0 !== null && modMeta.max0 !== null) {
    const lo = Math.min(modMeta.min0, modMeta.max0);
    const hi = Math.max(modMeta.min0, modMeta.max0);
    if (hi > lo) {
      const pct = Math.max(0, Math.min(100, Math.round(((v0Num - lo) / (hi - lo)) * 100)));
      pctTag = ` ${pct}%`;
    }
  }
  if (modMeta && (modMeta.genType === 'prefix' || modMeta.genType === 'suffix')) {
    const side = modMeta.genType === 'prefix' ? 'P' : 'S';
    const tTag = modMeta.tier > 0 ? `T${modMeta.tier}` : side;
    return `[${side}:${tTag}${pctTag}] ${clean}${valPart}`;
  }
  return `${clean}${valPart}`;
}

function _collectAffixBreakdown(explicitRaw, maxPrefixes, maxSuffixes, fracturedRaw = []) {
  const maxP = Math.max(0, Math.trunc(Number(maxPrefixes) || 0));
  const maxS = Math.max(0, Math.trunc(Number(maxSuffixes) || 0));
  const hasAffixCaps = maxP > 0 || maxS > 0;
  const prefixSlots = [];
  const suffixSlots = [];
  const explicitMods = [];
  const fracturedMods = [];
  let unknownCount = 0;
  let t1Count = 0;
  let t1PctSum = 0;
  let t1PctCount = 0;

  const processList = (list, isFractured) => {
    for (let i = 0; i < list.length; i++) {
      const rawMod = list[i];
      const modId = String(rawMod?.name || rawMod || '');
      const meta = resolveModMetadata(modId);
      const formatted = _formatModName(rawMod, meta);
      if (isFractured) fracturedMods.push(formatted);
      else explicitMods.push(formatted);
      if (meta && meta.tier === 1) {
        t1Count++;
        const v0 = _readModVal(rawMod, 0);
        if (Number.isFinite(v0) && meta.min0 !== null && meta.max0 !== null) {
          const lo = Math.min(meta.min0, meta.max0);
          const hi = Math.max(meta.min0, meta.max0);
          if (hi > lo) {
            t1PctSum += Math.max(0, Math.min(100, Math.round(((v0 - lo) / (hi - lo)) * 100)));
            t1PctCount++;
          }
        }
      }

      if (!hasAffixCaps) continue;
      const slot =
        meta && (meta.genType === 'prefix' || meta.genType === 'suffix') ? meta.genType : classifyAffixSlot(modId);
      const tier = meta && meta.tier > 0 ? meta.tier : 0;
      const rawVal0 = _readModVal(rawMod, 0);
      const pipEntry = {
        name: modId,
        tier,
        maxTier: meta?.maxTier || 0,
        isT1: tier === 1,
        reqLvl: meta?.reqLvl || 0,
        val0: Number.isFinite(rawVal0) && rawVal0 !== 0 ? rawVal0 : undefined,
        isEssence: !!meta?.isEssence,
        isDesecrated: !!meta?.isDesecrated,
        isFractured,
      };
      if (slot === 'prefix') prefixSlots.push(pipEntry);
      else if (slot === 'suffix') suffixSlots.push(pipEntry);
      else unknownCount++;
    }
  };

  processList(fracturedRaw, true);
  processList(explicitRaw, false);

  if (hasAffixCaps) {
    while (unknownCount > 0) {
      const remP = maxP - prefixSlots.length;
      const remS = maxS - suffixSlots.length;
      if (remP <= 0 && remS <= 0) break;
      if (remP >= remS && remP > 0) {
        prefixSlots.push({ name: 'unknown', tier: 0, isT1: false });
      } else if (remS > 0) {
        suffixSlots.push({ name: 'unknown', tier: 0, isT1: false });
      } else {
        break;
      }
      unknownCount--;
    }
  }

  const prefixCount = maxP > 0 ? Math.min(maxP, prefixSlots.length) : 0;
  const suffixCount = maxS > 0 ? Math.min(maxS, suffixSlots.length) : 0;
  return {
    prefixSlots: prefixSlots.slice(0, maxP),
    suffixSlots: suffixSlots.slice(0, maxS),
    prefixCount,
    suffixCount,
    openPrefixes: Math.max(0, maxP - prefixCount),
    openSuffixes: Math.max(0, maxS - suffixCount),
    explicitMods: explicitMods.filter(Boolean),
    fracturedMods: fracturedMods.filter(Boolean),
    t1Count,
    avgT1RollPct: t1PctCount > 0 ? Math.round(t1PctSum / t1PctCount) : null,
  };
}

function _resolveCurrencyRates(opts) {
  const ledgerDivRate =
    typeof SessionLedger.getDivineRate === 'function'
      ? SessionLedger.getDivineRate()
      : SessionLedger.getSummary?.()?.divineChaosRate;
  const divRate = Math.max(1, Number(opts?.divineRate || ledgerDivRate || 100));

  let exaltRate = Number(opts?.exaltRate) || 0;
  if (!(exaltRate > 0)) {
    const mp = POE2Cache.getMarketPrices?.();
    const mpEx = Number(mp?.chaosByName?.['Exalted Orb'] || 0);
    if (mpEx > 0) exaltRate = mpEx;
  }
  if (!(exaltRate > 0) && typeof POE2Cache.getItemPriceChaos === 'function') {
    const exChaos = Number(POE2Cache.getItemPriceChaos({ name: 'Exalted Orb' }) || 0);
    if (exChaos > 0) exaltRate = exChaos;
  }
  if (!(exaltRate > 0)) exaltRate = 0.5;
  return { divRate, exaltRate };
}

function _resolveUnidUniqueInfo(ent, rarity, identified, baseName, itemPath, priceLookup) {
  if (rarity !== 3 || identified) return { uniqueDisambig: null, fallbackChaos: 0 };
  const res = resolveUniqueCandidates(
    {
      baseName,
      itemPath,
      worldItemUniqueName: ent.worldItemUniqueName || ent.uniqueName || '',
      artPath: ent.artPath || ent.iconPath || ent.renderArt || ent.worldItemUniqueName || itemPath,
      itemClass: ent.itemClass || '',
    },
    { allowClassFallback: false }
  );
  if (!res || !Array.isArray(res.names) || res.names.length === 0) {
    return { uniqueDisambig: null, fallbackChaos: 0 };
  }
  let maxCandidateChaos = 0;
  for (let i = 0; i < res.names.length; i++) {
    const p = Number(priceLookup({ name: res.names[i], uniqueName: res.names[i], baseName }) || 0);
    if (p > maxCandidateChaos) maxCandidateChaos = p;
  }
  return {
    uniqueDisambig: {
      matchedBy: res.matchedBy,
      names: res.names,
      ambiguous: res.ambiguous,
      baseType: res.baseType || baseName,
      maxCandidateChaos,
    },
    fallbackChaos: res.ambiguous ? 0 : maxCandidateChaos,
  };
}

function _resolveSingleUniqueName(ent, rawUnique, baseName) {
  const artProbe = rawUnique || String(ent.artPath || ent.iconPath || ent.renderArt || '').trim();
  if (!artProbe) return '';
  const byArt = resolveUniqueByArtKey(artProbe);
  if (Array.isArray(byArt) && byArt.length === 1 && typeof byArt[0] === 'string') {
    return byArt[0];
  }
  if (Array.isArray(byArt) && byArt.length > 1 && baseName) {
    const byBase = getUniquesByBaseType(baseName);
    if (Array.isArray(byBase) && byBase.length > 0) {
      const baseSet = new Set(byBase);
      const narrow = byArt.filter((nm) => baseSet.has(nm));
      if (narrow.length === 1) return narrow[0];
    }
  }
  if (!rawUnique) {
    const cand = resolveUniqueCandidates(
      {
        artPath: artProbe,
        baseName,
        itemClass: ent.itemClass || '',
      },
      { allowClassFallback: false }
    );
    if (cand && !cand.ambiguous && Array.isArray(cand.names) && cand.names.length === 1) {
      return String(cand.names[0] || '');
    }
  }
  return '';
}

function _extractItemIdentity(ent, mods) {
  const baseName = String(ent.worldItemBaseName || ent.baseName || ent.worldItemName || '').trim();
  const rawUnique = String(ent.uniqueName || ent.worldItemUniqueName || '').trim();
  const resolvedUnique = _resolveSingleUniqueName(ent, rawUnique, baseName);
  const uniqueName = resolvedUnique || rawUnique;
  const rawDisp = String(ent.worldItemDisplayName || '').trim();
  const displayName = String(
    (rawDisp && (!resolvedUnique || rawDisp !== rawUnique) ? rawDisp : '') ||
      uniqueName ||
      ent.name ||
      ent.renderName ||
      ''
  ).trim();
  const itemPath = String(ent.itemPath || ent.baseEntityPath || ent.name || '').trim();
  const title =
    displayName && displayName !== itemPath ? displayName : baseName || itemPath.split('/').pop() || 'Hovered Item';

  const rarity = Math.max(0, Math.min(3, Number(mods?.rarity ?? ent.worldItemRarity ?? ent.rarity ?? 0) || 0));
  const rarityName = String(mods?.rarityName || RARITY_NAMES[rarity] || 'Normal');
  const ilvl = Number(mods?.generationLevel ?? ent.itemLevel ?? ent.ilvl ?? 0) || 0;
  const requiredLevel = Number(mods?.requiredLevel ?? ent.requiredLevel ?? 0) || 0;
  const stackSize = Math.max(1, Number(ent.worldItemStackSize ?? ent.stackSize ?? 1) || 1);
  const identified = mods
    ? mods.identified !== false
    : ent.isIdentified !== undefined
      ? !!ent.isIdentified
      : ent.worldItemIdentified !== false;

  return {
    baseName,
    uniqueName,
    displayName,
    itemPath,
    title,
    rarity,
    rarityName,
    ilvl,
    requiredLevel,
    stackSize,
    identified,
    unidentifiedTier: Number(mods?.unidentifiedTier ?? ent.worldItemUnidentifiedTier ?? 0) || 0,
    corrupted: !!(mods?.corrupted || ent.corrupted),
    twiceCorrupted: !!mods?.twiceCorrupted,
    duplicated: !!mods?.duplicated,
    split: !!mods?.split,
  };
}

function _computeHoveredItemPricing(ent, id, priceLookup, o) {
  const { uniqueDisambig, fallbackChaos } = _resolveUnidUniqueInfo(
    ent,
    id.rarity,
    id.identified,
    id.baseName,
    id.itemPath,
    priceLookup
  );
  const directChaos =
    Number(
      priceLookup({
        name: id.uniqueName || id.title,
        fullName: id.displayName,
        baseName: id.baseName,
        uniqueName: id.uniqueName,
        renderName: ent.renderName,
      })
    ) || 0;
  const unitChaos = directChaos > 0 ? directChaos : fallbackChaos;
  const chaosEv = unitChaos * id.stackSize;
  const { divRate, exaltRate } = _resolveCurrencyRates(o);
  return {
    uniqueDisambig,
    chaosEv,
    divRate,
    exaltRate,
    divineEv: chaosEv / divRate,
    exaltEv: chaosEv / exaltRate,
  };
}

export function analyzeHoveredItem(entityOrItem, modsInfo, opts = {}) {
  const ent = entityOrItem && typeof entityOrItem === 'object' ? entityOrItem : null;
  if (!isConfirmedItemEntity(ent)) return null;

  const mods = modsInfo && typeof modsInfo === 'object' && modsInfo.isValid !== false ? modsInfo : null;
  const o = opts && typeof opts === 'object' ? opts : {};
  const id = _extractItemIdentity(ent, mods);

  const explicitRaw = Array.isArray(mods?.explicitMods) ? mods.explicitMods : [];
  const fracturedRaw = Array.isArray(mods?.fracturedMods) ? mods.fracturedMods : [];
  const implicitRaw = Array.isArray(mods?.implicitMods) ? mods.implicitMods : [];
  const enchantRaw = Array.isArray(mods?.enchantMods) ? mods.enchantMods : [];
  const hellscapeRaw = Array.isArray(mods?.hellscapeMods) ? mods.hellscapeMods : [];

  const { maxPrefixes, maxSuffixes } = resolveItemAffixLimits(ent, mods, id.rarity, id.baseName, id.itemPath);
  const affixes = _collectAffixBreakdown(explicitRaw, maxPrefixes, maxSuffixes, fracturedRaw);
  const fractured = Boolean(mods?.fractured || ent.fractured || fracturedRaw.length > 0);

  const priceLookup = o.priceFn || ((it) => POE2Cache.getItemPriceChaos?.(it) || 0);
  const { uniqueDisambig, chaosEv, divRate, exaltRate, divineEv, exaltEv } = _computeHoveredItemPricing(
    ent,
    id,
    priceLookup,
    o
  );

  const augSubtype = classifyAugment(ent);
  const augSubtypeLabel = augSubtype ? getAugmentSubtypeLabel(augSubtype) : '';
  const augmentInfo = lookupAugment(ent) || lookupAugment(id.baseName) || lookupAugment(id.title);

  const ilvlInfo = evaluateIlvlBreakpoint(id.ilvl, id.itemPath, id.baseName);
  const waystone = evaluateWaystoneHazards(
    { itemPath: id.itemPath, baseName: id.baseName, title: id.title, itemClass: ent.itemClass },
    mods,
    o.profile || null
  );
  const waystoneJuice = waystone && waystone.isMapOrTablet ? summarizeWaystoneJuice(mods, o.thresholds || cfg) : null;
  const tabletIntel =
    waystone && waystone.isTablet
      ? evaluateTabletItem(
          { ...ent, itemPath: id.itemPath, baseName: id.baseName, name: id.title },
          [...explicitRaw, ...implicitRaw, ...enchantRaw],
          0
        )
      : null;

  const pseudoStats = summarizeGearPseudoStats(
    {
      identified: id.identified,
      itemPath: id.itemPath,
      itemClass: ent.itemClass || '',
      baseName: id.baseName,
      waystone,
    },
    mods
  );

  const quality = Math.max(0, Math.min(30, Number(o.quality ?? ent.quality ?? ent.itemQuality ?? 0) || 0));

  const analysis = {
    isItem: true,
    address: Number(ent.address || ent.itemAddress || ent.invItemStructAddr || 0) || 0,
    title: id.title,
    rawBaseName: id.baseName || '',
    baseName: id.baseName && id.baseName !== id.title ? id.baseName : '',
    itemPath: id.itemPath,
    itemClass: String(ent.itemClass || ''),
    augmentSubtype: augSubtypeLabel,
    augmentInfo,
    tabletIntel,
    waystoneJuice,
    pseudoStats,
    gearScore: null,
    upgradeComparison: null,
    rarity: id.rarity,
    rarityName: id.rarityName,
    ilvl: id.ilvl,
    requiredLevel: id.requiredLevel,
    quality,
    stackSize: id.stackSize,
    identified: id.identified,
    unidentifiedTier: id.unidentifiedTier,
    corrupted: id.corrupted,
    twiceCorrupted: id.twiceCorrupted,
    duplicated: id.duplicated,
    split: id.split,
    fractured,
    chaosEv,
    exaltEv,
    divineEv,
    prefixCount: affixes.prefixCount,
    suffixCount: affixes.suffixCount,
    prefixSlots: affixes.prefixSlots,
    suffixSlots: affixes.suffixSlots,
    maxPrefixes,
    maxSuffixes,
    openPrefixes: affixes.openPrefixes,
    openSuffixes: affixes.openSuffixes,
    t1Count: affixes.t1Count,
    avgT1RollPct: affixes.avgT1RollPct,
    implicitMods: implicitRaw.map((m) => _formatModName(m, null)).filter(Boolean),
    enchantMods: enchantRaw.map((m) => _formatModName(m, null)).filter(Boolean),
    fracturedMods: affixes.fracturedMods,
    explicitMods: affixes.explicitMods,
    hellscapeMods: hellscapeRaw.map((m) => _formatModName(m, null)).filter(Boolean),
    ilvlVerdict: ilvlInfo.label,
    ilvlTone: ilvlInfo.tone,
    waystone,
    uniqueDisambig,
    socketInfo: o.socketInfo || ent.socketInfo || null,
    salvageYield: computeSalvageYield(
      {
        ...ent,
        quality,
        rawBaseName: id.baseName,
        title: id.title,
        itemPath: id.itemPath,
        socketInfo: o.socketInfo || ent.socketInfo || null,
      },
      { priceFn: priceLookup, divineRate: divRate, exaltRate }
    ),
    craftHints: [],
  };
  const effProfile = o.profile || resolveEffectiveHazardProfile(null);
  analysis.gearScore = scoreGearForBuild(analysis, effProfile);
  if (o.equippedAnalysis !== undefined && analysis.gearScore?.isWearable) {
    const cmp = compareGearUpgrade(analysis, o.equippedAnalysis, effProfile);
    if (cmp.comparable) {
      analysis.upgradeComparison = {
        ...cmp,
        isEquipped: false,
        slotLabel: String(o.equippedSlotLabel || resolveWearableEquipSlots(analysis)?.slotLabel || 'Equipped'),
        equippedTitle: String(o.equippedAnalysis?.title || ''),
      };
    }
  }
  analysis.craftHints = buildCraftAdvice(analysis);
  return analysis;
}

function _readCachedEquippedSlot(rawPoe, invId, profile, nowMs) {
  if (_equippedCacheApi !== rawPoe) {
    _equippedSlotCache.clear();
    _equippedCacheApi = rawPoe;
  }
  const hit = _equippedSlotCache.get(invId);
  if (hit && nowMs - hit.at < EQUIPPED_CACHE_TTL_MS) return hit;

  let entry = {
    at: nowMs,
    itemAddr: 0,
    hasItem: false,
    unidentified: false,
    title: '',
    modRev: '',
    analysis: null,
    invValid: false,
  };
  if (POE2Cache.inLoadingTransition || !isInGameMemorySafe(rawPoe)) {
    return entry;
  }
  try {
    const inv = rawPoe.getInventory(invId);
    if (inv && inv.isValid !== false) {
      entry.invValid = true;
      const items = Array.isArray(inv.items) ? inv.items.filter(Boolean) : [];
      if (items.length > 0) {
        const it = items[0];
        const itemAddr = Number(it.itemAddress || it.address || it.invItemStructAddr || 0) || 0;
        let eqMods = null;
        if (itemAddr > 0 && typeof rawPoe.getItemMods === 'function') {
          try {
            const m = rawPoe.getItemMods(itemAddr);
            if (m && m.isValid) eqMods = m;
          } catch (_) {}
        }
        const eqAnalysis = analyzeHoveredItem(it, eqMods, { profile, skipEquippedCompare: true });
        const unid = Boolean(
          it.isIdentified === false ||
          it.worldItemIdentified === false ||
          eqMods?.identified === false ||
          eqAnalysis?.identified === false
        );
        entry = {
          at: nowMs,
          itemAddr,
          hasItem: true,
          unidentified: unid,
          title: String(eqAnalysis?.title || it.uniqueName || it.baseName || 'Equipped Item'),
          modRev: _computeModsRevision(eqMods),
          invValid: true,
          analysis: eqAnalysis,
        };
      }
    }
  } catch (_) {}
  _equippedSlotCache.set(invId, entry);
  return entry;
}

export function resolveEquippedComparison(rawPoe, analysis, profile = null, nowMs = Date.now()) {
  if (!rawPoe || typeof rawPoe.getInventory !== 'function') return null;
  if (!analysis || !analysis.gearScore?.isWearable) return null;
  if (!isHoverWorldSafe(rawPoe)) return null;

  const player = POE2Cache.getLocalPlayer?.();
  const wsIdx = Number(player?.currentWeaponIndex) || 0;
  const slotSpec = resolveWearableEquipSlots(analysis, wsIdx);
  if (!slotSpec || !slotSpec.invIds.length) return null;

  const effProfile = profile || resolveEffectiveHazardProfile(null);
  let validSlotCount = 0;
  let emptyInvId = 0;
  let incompleteSlot = null;
  let weakest = null;

  for (let i = 0; i < slotSpec.invIds.length; i++) {
    const invId = slotSpec.invIds[i];
    const eq = _readCachedEquippedSlot(rawPoe, invId, effProfile, nowMs);
    if (!eq.invValid) continue;
    validSlotCount++;

    if (analysis.address > 0 && eq.itemAddr > 0 && analysis.address === eq.itemAddr) {
      return {
        isEquipped: true,
        comparable: false,
        verdict: 'EQUIPPED',
        deltaPct: 0,
        resLoss: 0,
        resLossWarning: false,
        slotLabel: invName(invId),
        equippedTitle: analysis.title || '',
      };
    }

    if (eq.hasItem && (eq.unidentified || !eq.analysis)) {
      if (!incompleteSlot) {
        incompleteSlot = { invId, title: eq.title || 'Unidentified Equipped Item' };
      }
      continue;
    }

    if (!eq.hasItem || !eq.analysis) {
      if (!emptyInvId) emptyInvId = invId;
      continue;
    }

    if (eq.analysis.rarity === 3) {
      continue;
    }

    const eqScore = Number(eq.analysis.gearScore?.score) || 0;
    if (!weakest || eqScore < weakest.score) {
      weakest = { invId, analysis: eq.analysis, score: eqScore };
    }
  }

  if (validSlotCount === 0) return null;
  if (emptyInvId) {
    const cmp = compareGearUpgrade(analysis, null, effProfile);
    return { ...cmp, isEquipped: false, slotLabel: invName(emptyInvId), equippedTitle: '' };
  }
  if (!weakest && incompleteSlot) {
    return {
      comparable: true,
      verdict: 'INCOMPLETE_EQUIPPED',
      deltaPct: 0,
      candScore: Number(analysis.gearScore?.score) || 0,
      eqScore: 0,
      resLoss: 0,
      resLossWarning: false,
      isEquipped: false,
      slotLabel: invName(incompleteSlot.invId),
      equippedTitle: incompleteSlot.title,
    };
  }
  if (!weakest) return null;

  const cmp = compareGearUpgrade(analysis, weakest.analysis, effProfile);
  if (!cmp.comparable) return null;

  const offhandInvId = (wsIdx & 1) === 1 ? INV.OFFHAND2 : INV.OFFHAND1;
  if (_isTwoHandedWeaponMeta(analysis)) {
    const offEq = _readCachedEquippedSlot(rawPoe, offhandInvId, effProfile, nowMs);
    if (offEq.invValid && offEq.hasItem && offEq.analysis) {
      const offRes = Number(offEq.analysis.gearScore?.totalRes) || 0;
      if (offRes > 0) {
        const totalResLoss = Math.max(0, (Number(cmp.resLoss) || 0) + offRes);
        cmp.resLoss = totalResLoss;
        cmp.resLossWarning = totalResLoss >= 25;
      }
    }
  }

  return {
    ...cmp,
    isEquipped: false,
    slotLabel: invName(weakest.invId),
    equippedTitle: weakest.analysis.title || '',
  };
}

function _findEntityByAddr(list, addr) {
  if (!Array.isArray(list)) return null;
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (e && e.address === addr) return e;
  }
  return null;
}

function _findInventoryItemByAddr(items, addr) {
  if (!Array.isArray(items)) return null;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it && (it.itemAddress === addr || it.invItemStructAddr === addr)) return it;
  }
  return null;
}

const EQUIPPED_HOVER_INV_IDS = Object.freeze([
  INV.BODY,
  INV.WEAPON1,
  INV.OFFHAND1,
  INV.HELM,
  INV.AMULET,
  INV.RING1,
  INV.RING2,
  INV.GLOVES,
  INV.BOOTS,
  INV.BELT,
  INV.FLASK,
  INV.WEAPON2,
  INV.OFFHAND2,
]);

const HOVER_PROBE_INV_IDS = Object.freeze(EQUIPPED_HOVER_INV_IDS.concat([INV.EXPANDED]));

function _getUiPanelOpenState(rawPoe, fromUiHover = false) {
  if (fromUiHover) return 'open';
  if (typeof rawPoe.getGameCull !== 'function') return 'unknown';
  try {
    const cull = rawPoe.getGameCull();
    if (cull && cull.isValid) {
      return Number(cull.cullX) === 0 && Number(cull.cullY) === 0 ? 'closed' : 'unknown';
    }
  } catch (_) {}
  return 'unknown';
}

function _lookupHoveredWorldOrInventoryEntity(rawPoe, hoverAddr, nowMs, fromUiHover = false) {
  if (_lastVisInvItem && _lastVisInvItem.addr === hoverAddr) {
    return { entity: _lastVisInvItem.entity, rejectedNonItem: false, throttled: false };
  }

  if (typeof rawPoe.getMainInventory === 'function') {
    try {
      const mainInv = rawPoe.getMainInventory();
      const invHit = _findInventoryItemByAddr(mainInv?.items, hoverAddr);
      if (invHit) return { entity: invHit, rejectedNonItem: false, throttled: false };
    } catch (_) {}
  }

  if (!fromUiHover) {
    const worldHit = _findEntityByAddr(POE2Cache.getSharedEntities?.(), hoverAddr);
    if (worldHit) return { entity: worldHit, rejectedNonItem: !isConfirmedItemEntity(worldHit), throttled: false };

    if (typeof POE2Cache.getEntities === 'function') {
      try {
        const itemHit = _findEntityByAddr(
          POE2Cache.getEntities({ type: 'Item', includeTileEntities: true, lightweight: true, includeBuffs: false }),
          hoverAddr
        );
        if (itemHit) return { entity: itemHit, rejectedNonItem: !isConfirmedItemEntity(itemHit), throttled: false };
      } catch (_) {}
    }
  }

  const panelState = _getUiPanelOpenState(rawPoe, fromUiHover);
  const canScanVisible =
    typeof rawPoe.getVisibleInventories === 'function' && panelState !== 'closed' && hoverAddr !== _lastVisInvScanAddr;

  if (canScanVisible && panelState !== 'open' && nowMs - _lastVisInvScanAt < VIS_INV_SCAN_COOLDOWN_MS) {
    return { entity: null, rejectedNonItem: false, throttled: true };
  }

  if (canScanVisible) {
    _lastVisInvScanAt = nowMs;
    try {
      const visInvs = rawPoe.getVisibleInventories() || [];
      for (let v = 0; v < visInvs.length; v++) {
        const invHit = _findInventoryItemByAddr(visInvs[v]?.items, hoverAddr);
        if (invHit) {
          _lastVisInvItem = { addr: hoverAddr, entity: invHit };
          _lastVisInvScanAddr = 0;
          return { entity: invHit, rejectedNonItem: false, throttled: false };
        }
      }
      _lastVisInvScanAddr = hoverAddr;
    } catch (_) {}
  }

  if (fromUiHover && typeof rawPoe.getInventory === 'function') {
    for (let i = 0; i < HOVER_PROBE_INV_IDS.length; i++) {
      try {
        const inv = rawPoe.getInventory(HOVER_PROBE_INV_IDS[i]);
        const eqHit = _findInventoryItemByAddr(inv?.items, hoverAddr);
        if (eqHit) {
          _lastVisInvItem = { addr: hoverAddr, entity: eqHit };
          _lastVisInvScanAddr = 0;
          return { entity: eqHit, rejectedNonItem: false, throttled: false };
        }
      } catch (_) {}
    }
  }

  return { entity: null, rejectedNonItem: false, throttled: false };
}

function resolveHoveredAnalysis(nowMs) {
  const rawPoe = POE2Cache.getRawPOE2?.() || poe2;
  if (!rawPoe || POE2Cache.inLoadingTransition || !isInGameMemorySafe(rawPoe)) {
    _lastHoverAddr = 0;
    _lastAnalysis = null;
    return null;
  }
  const areaInfo = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  if (areaInfo && areaInfo.isLoaded === false) {
    _lastHoverAddr = 0;
    _lastAnalysis = null;
    return null;
  }

  const uiHoverAddr = readHoveredUiItemEntity(rawPoe);
  const fromUiHover = uiHoverAddr > 0;
  const hoverAddr = fromUiHover ? uiHoverAddr : readMouseOverEntity(rawPoe);
  if (!hoverAddr) {
    _lastHoverAddr = 0;
    _lastNonItemAddr = 0;
    _lastVisInvScanAddr = 0;
    _lastVisInvItem = null;
    _lastAnalysis = null;
    _lastDebugStatus = 'Idle (no hovered world/item entity)';
    return null;
  }

  if (hoverAddr === _lastNonItemAddr) {
    return null;
  }

  if (hoverAddr === _lastHoverAddr && nowMs - _lastHoverAt < HOVER_CACHE_TTL_MS) {
    return _lastAnalysis;
  }
  _lastHoverAddr = hoverAddr;
  _lastHoverAt = nowMs;

  const {
    entity: matchedEnt,
    rejectedNonItem,
    throttled,
  } = _lookupHoveredWorldOrInventoryEntity(rawPoe, hoverAddr, nowMs, fromUiHover);
  if (throttled) {
    _lastHoverAddr = 0;
    _lastHoverAt = 0;
    _lastAnalysis = null;
    _lastDebugStatus = 'Waiting for inventory scan cooldown';
    return null;
  }
  if (rejectedNonItem || !matchedEnt) {
    _lastNonItemAddr = hoverAddr;
    _lastAnalysis = null;
    _lastDebugStatus = rejectedNonItem
      ? `Ignored non-item entity (${matchedEnt?.entityType || 'World'})`
      : `Hovered non-item entity (0x${hoverAddr.toString(16)})`;
    return null;
  }

  const rawTargetAddr = matchedEnt.itemAddress || hoverAddr;
  const unwrappedAddr = rawTargetAddr > 0 ? unwrapWorldItemEntity(rawPoe, rawTargetAddr) : 0;
  const modsTargetAddr = unwrappedAddr || rawTargetAddr;
  let modsInfo = null;
  if (typeof rawPoe.getItemMods === 'function') {
    try {
      const m = rawPoe.getItemMods(modsTargetAddr);
      if (m && m.isValid) modsInfo = m;
    } catch (_) {}
  }

  let socketInfo = null;
  let itemQuality = Number(matchedEnt.quality ?? matchedEnt.itemQuality ?? 0) || 0;
  if (modsTargetAddr > 0) {
    try {
      const sk = readItemSockets(rawPoe, modsTargetAddr);
      if (sk && sk.hasSocketComponent) socketInfo = sk;
    } catch (_) {}
    if (!(itemQuality > 0)) {
      try {
        const q = readItemQuality(rawPoe, modsTargetAddr);
        if (q > 0) itemQuality = q;
      } catch (_) {}
    }
  }

  const analysis = analyzeHoveredItem(matchedEnt, modsInfo, {
    socketInfo,
    quality: itemQuality > 0 ? itemQuality : undefined,
  });
  if (analysis && cfg.showGearCompare !== false && analysis.gearScore?.isWearable && !analysis.upgradeComparison) {
    analysis.upgradeComparison = resolveEquippedComparison(
      rawPoe,
      analysis,
      resolveEffectiveHazardProfile(null),
      nowMs
    );
  }
  _lastAnalysis = analysis;
  _lastDebugStatus = analysis
    ? `Inspecting: ${analysis.title} (${analysis.rarityName}, ilvl ${analysis.ilvl || '?'})`
    : `Hovered non-item entity (0x${hoverAddr.toString(16)})`;
  return analysis;
}

function _toneColorU32(tone) {
  switch (tone) {
    case 'goldBright':
      return colorToU32(PALETTE.goldBright);
    case 'gold':
      return colorToU32(PALETTE.gold);
    case 'emerald':
    case 'ok':
      return colorToU32(PALETTE.emerald);
    case 'amber':
    case 'warn':
      return colorToU32(PALETTE.amber);
    case 'crimson':
    case 'err':
    case 'crit':
      return colorToU32(PALETTE.crimson);
    case 'cyan':
    case 'info':
      return colorToU32(PALETTE.cyan);
    case 'violet':
      return colorToU32(PALETTE.violet);
    case 'secondary':
      return colorToU32(PALETTE.textSecondary);
    default:
      return colorToU32(PALETTE.textMuted);
  }
}

function _collectHoverMetaChips(analysis, o) {
  const metaChips = [];
  if (o.showIlvlVerdict !== false && analysis.ilvlVerdict) {
    metaChips.push({ text: analysis.ilvlVerdict, tone: analysis.ilvlTone });
  }
  if (analysis.augmentSubtype) {
    metaChips.push({ text: analysis.augmentSubtype, tone: 'violet' });
  }
  if (analysis.tabletIntel && analysis.tabletIntel.grade) {
    const grade = analysis.tabletIntel.grade;
    metaChips.push({
      text: `${analysis.tabletIntel.tabletType || 'Tablet'} | ${grade}`,
      tone: grade === 'S-TIER' ? 'goldBright' : grade === 'A-TIER' ? 'emerald' : 'cyan',
    });
  }
  if (!analysis.identified) {
    metaChips.push({
      text: analysis.unidentifiedTier > 0 ? `UNID T${analysis.unidentifiedTier}` : 'UNID',
      tone: analysis.unidentifiedTier > 0 ? 'goldBright' : 'crimson',
    });
  }
  if (analysis.corrupted) {
    metaChips.push({ text: analysis.twiceCorrupted ? '2x CORRUPT' : 'CORRUPTED', tone: 'crimson' });
  }
  if (analysis.quality > 0) {
    metaChips.push({ text: `Q${analysis.quality}%`, tone: analysis.quality >= 15 ? 'gold' : 'cyan' });
  }
  _pushSocketMetaChip(analysis, metaChips);
  if (o.showGearCompare !== false && analysis.upgradeComparison?.isEquipped) {
    metaChips.push({ text: `EQUIPPED (${analysis.upgradeComparison.slotLabel || 'Worn'})`, tone: 'cyan' });
  }
  return metaChips;
}

let _cardMemoAnalysis = null;
let _cardMemoOpts = null;
let _cardMemoContent = null;
const _cardMemoVals = new Array(11);

function _cardOptsSame(o, store) {
  let same = true;
  for (let i = 0; i < 11; i++) {
    let v;
    switch (i) {
      case 0:
        v = o.showIlvlVerdict;
        break;
      case 1:
        v = o.showGearCompare;
        break;
      case 2:
        v = o.showPriceBadge;
        break;
      case 3:
        v = o.priceQuoteCurrency;
        break;
      case 4:
        v = cfg.priceQuoteCurrency;
        break;
      case 5:
        v = o.showAffixCounter;
        break;
      case 6:
        v = o.showModsBreakdown;
        break;
      case 7:
        v = o.maxModsShown;
        break;
      case 8:
        v = o.showWaystoneVeto;
        break;
      case 9:
        v = o.showCraftAdvisor;
        break;
      default:
        v = o.highValueChaos;
    }
    if (_cardMemoVals[i] !== v) {
      same = false;
      if (!store) return false;
    }
    if (store) _cardMemoVals[i] = v;
  }
  return same;
}

function _buildHoverCardContent(analysis, o) {
  if (analysis === _cardMemoAnalysis && o === _cardMemoOpts && _cardMemoContent && _cardOptsSame(o, false)) {
    return _cardMemoContent;
  }
  _cardOptsSame(o, true);
  _cardMemoAnalysis = analysis;
  _cardMemoOpts = o;
  _cardMemoContent = _buildHoverCardContentUncached(analysis, o);
  return _cardMemoContent;
}

function _buildHoverCardContentUncached(analysis, o) {
  const titleText = rawDrawText(analysis.stackSize > 1 ? `${analysis.title} x${analysis.stackSize}` : analysis.title);
  const evText =
    o.showPriceBadge !== false && analysis.chaosEv > 0
      ? rawDrawText(_formatEvShort(analysis, o.priceQuoteCurrency || cfg.priceQuoteCurrency))
      : '';

  const metaChips = _collectHoverMetaChips(analysis, o);

  const showPips = o.showAffixCounter !== false && analysis.maxPrefixes > 0 && analysis.identified;
  const showPseudoStats = Boolean(
    analysis.pseudoStats && analysis.pseudoStats.hasAny && analysis.pseudoStats.summaryLine
  );
  const showSalvage = Boolean(
    analysis.salvageYield &&
    (analysis.salvageYield.worthSalvaging || analysis.salvageYield.salvageable) &&
    analysis.salvageYield.summary &&
    !analysis.waystone?.isMapOrTablet
  );
  const showUnidDisambig = !analysis.identified && analysis.rarity === 3 && analysis.uniqueDisambig?.names?.length > 0;
  const showGearCompare =
    o.showGearCompare !== false && !!analysis.upgradeComparison?.comparable && !analysis.upgradeComparison?.isEquipped;

  const modRows = [];
  if (o.showModsBreakdown !== false) {
    const rawMaxM = o.maxModsShown !== undefined && o.maxModsShown !== null ? Number(o.maxModsShown) : 6;
    const maxM = Math.max(0, Math.min(10, Number.isFinite(rawMaxM) ? rawMaxM : 6));
    const pushMods = (arr, prefix, col) => {
      for (let i = 0; i < arr.length && modRows.length < maxM; i++) {
        modRows.push({ text: `${prefix}${arr[i]}`, col });
      }
    };
    pushMods(analysis.enchantMods || [], '[E] ', colorToU32(PALETTE.cyan));
    pushMods(analysis.implicitMods || [], '[I] ', colorToU32(PALETTE.textSecondary));
    pushMods(analysis.fracturedMods || [], '[F] ', colorToU32(PALETTE.goldBright));
    pushMods(analysis.explicitMods || [], '- ', colorToU32(PALETTE.textPrimary));
    pushMods(analysis.hellscapeMods || [], '[C] ', colorToU32(PALETTE.crimson));
    if (analysis.tabletIntel && Array.isArray(analysis.tabletIntel.matchedBonuses)) {
      for (let i = 0; i < analysis.tabletIntel.matchedBonuses.length && modRows.length < maxM; i++) {
        const tb = analysis.tabletIntel.matchedBonuses[i];
        modRows.push({
          text: `[TAB ${tb.tier}] ${tb.label}`,
          col: colorToU32(tb.tier === 'S' ? PALETTE.gold : tb.tier === 'F' ? PALETTE.crimson : PALETTE.emerald),
        });
      }
    }
    if (analysis.augmentInfo && Array.isArray(analysis.augmentInfo.slots)) {
      for (let i = 0; i < analysis.augmentInfo.slots.length && modRows.length < maxM; i++) {
        const sl = analysis.augmentInfo.slots[i];
        modRows.push({ text: `[${sl.slot}] ${sl.text}`, col: colorToU32(PALETTE.violet) });
      }
    }
  }

  const showWaystone = o.showWaystoneVeto !== false && !!analysis.waystone?.isMapOrTablet;
  const craftHints =
    o.showCraftAdvisor !== false && Array.isArray(analysis.craftHints) ? analysis.craftHints.slice(0, 2) : [];

  return {
    titleText,
    evText,
    metaChips,
    showPips,
    showPseudoStats,
    showSalvage,
    showUnidDisambig,
    showGearCompare,
    modRows,
    showWaystone,
    craftHints,
  };
}

function _computeHoverCardOrigin(ImGuiObj, cursorPos, cardW, cardH, o) {
  if (o.fixedOrigin && Number.isFinite(o.fixedOrigin.x) && Number.isFinite(o.fixedOrigin.y)) {
    return { x: o.fixedOrigin.x, y: o.fixedOrigin.y };
  }
  const mx = Number(cursorPos?.x) || 200;
  const my = Number(cursorPos?.y) || 200;
  const offX = Number(o.cursorOffsetX) || 22;
  const offY = Number(o.cursorOffsetY) || 16;

  const vp = typeof ImGuiObj.getMainViewport === 'function' ? ImGuiObj.getMainViewport() : null;
  const workPos = vp?.workPos || { x: 0, y: 0 };
  const workSize = vp?.workSize || { x: 1920, y: 1080 };
  let rawX = mx + offX;
  let rawY = my + offY;
  if (rawX + cardW + 8 > workPos.x + workSize.x) rawX = mx - cardW - 14;
  if (rawY + cardH + 8 > workPos.y + workSize.y) rawY = my - cardH - 12;
  return clampWindowToViewport(ImGuiObj, { x: rawX, y: rawY }, { x: cardW, y: cardH }, 8);
}

function _drawHoverCardHeader(ImGuiObj, dl, analysis, content, geom, o) {
  const { x0, x1, padX, lineH, rowStep, rarU32 } = geom;
  let cy = geom.cy;
  let titleMaxChars = Math.max(18, Math.floor((x1 - x0 - padX * 2) / 7));

  if (content.evText) {
    const isHigh = analysis.chaosEv >= (Number(o.highValueChaos) || 20);
    const evCol = isHigh ? colorToU32(PALETTE.goldBright) : colorToU32(PALETTE.emerald);
    const evSz =
      typeof ImGuiObj.calcTextSize === 'function'
        ? ImGuiObj.calcTextSize(content.evText)
        : { x: content.evText.length * 7, y: lineH };
    const pillW = Math.ceil(evSz.x + 12);
    const pillH = lineH + 4;
    const px = x1 - padX - pillW;
    dl.addRectFilled({ x: px, y: cy - 1 }, { x: px + pillW, y: cy - 1 + pillH }, withAlphaU32(evCol, 0.2), pillH * 0.5);
    if (typeof dl.addRect === 'function') {
      dl.addRect(
        { x: px, y: cy - 1 },
        { x: px + pillW, y: cy - 1 + pillH },
        withAlphaU32(evCol, 0.78),
        pillH * 0.5,
        0,
        1
      );
    }
    dl.addText(content.evText, { x: px + 6, y: cy + 1 }, evCol);
    titleMaxChars = Math.max(14, Math.floor((px - (x0 + padX) - 6) / 7));
  }

  const fitTitle =
    content.titleText.length > titleMaxChars ? `${content.titleText.slice(0, titleMaxChars - 2)}..` : content.titleText;
  dl.addText(fitTitle, { x: x0 + padX, y: cy }, rarU32);
  cy += rowStep;

  if (analysis.baseName) {
    dl.addText(rawDrawText(analysis.baseName.slice(0, 42)), { x: x0 + padX, y: cy - 1 }, colorToU32(PALETTE.textMuted));
    cy += rowStep - 1;
  }

  if (typeof dl.addLine === 'function') {
    dl.addLine({ x: x0 + padX, y: cy + 1 }, { x: x1 - padX, y: cy + 1 }, withAlphaU32(rarU32, 0.35), 1.0);
  }
  return cy + 4;
}

function _drawHoverCardAffixRow(dl, analysis, geom) {
  const { x0, x1, padX, rowStep } = geom;
  const cy = geom.cy;
  const pSlots =
    Array.isArray(analysis.prefixSlots) && analysis.prefixSlots.length > 0
      ? analysis.prefixSlots
      : analysis.prefixCount;
  const sSlots =
    Array.isArray(analysis.suffixSlots) && analysis.suffixSlots.length > 0
      ? analysis.suffixSlots
      : analysis.suffixCount;
  const pipRes = drawAffixPips(dl, { x: x0 + padX, y: cy + 3 }, pSlots, sSlots, {
    maxPrefixes: analysis.maxPrefixes || 3,
    maxSuffixes: analysis.maxSuffixes || 3,
    pipWidth: 11,
    pipHeight: 8,
  });
  const labelText = rawDrawText(
    `P ${analysis.prefixCount}/${analysis.maxPrefixes}  S ${analysis.suffixCount}/${analysis.maxSuffixes}`
  );
  const openTone = analysis.openPrefixes + analysis.openSuffixes > 0 ? 'emerald' : 'amber';
  const lx = Math.min(x1 - padX - 88, x0 + padX + (pipRes?.width || 88) + 10);
  dl.addText(labelText, { x: lx, y: cy }, _toneColorU32(openTone));
  return cy + rowStep + 2;
}

function _drawHoverCardBanners(dl, analysis, content, geom) {
  const { x0, x1, padX, lineH, rowStep } = geom;
  let cy = geom.cy;

  if (content.showPseudoStats && analysis.pseudoStats?.summaryLine) {
    const psCol = colorToU32(PALETTE.cyan);
    const psTxt = rawDrawText(`TOTAL: ${analysis.pseudoStats.summaryLine}`);
    const maxPs = Math.max(28, Math.floor((x1 - x0 - padX * 2 - 8) / 6.7));
    dl.addRectFilled({ x: x0 + padX, y: cy }, { x: x1 - padX, y: cy + lineH + 2 }, withAlphaU32(psCol, 0.12), 3);
    dl.addText(psTxt.length > maxPs ? `${psTxt.slice(0, maxPs - 2)}..` : psTxt, { x: x0 + padX + 4, y: cy + 1 }, psCol);
    cy += rowStep + 2;
  }

  if (content.showSalvage && analysis.salvageYield?.summary) {
    const sv = analysis.salvageYield;
    const svCol = colorToU32(sv.chaosEv >= 2 ? PALETTE.gold : PALETTE.emerald);
    const evTag = sv.chaosEv > 0 ? ` (~${sv.chaosEv >= 10 ? Math.round(sv.chaosEv) : sv.chaosEv.toFixed(1)}c)` : '';
    const svTxt = rawDrawText(`SALVAGE: ${sv.summary}${evTag}`);
    const maxSv = Math.max(28, Math.floor((x1 - x0 - padX * 2 - 8) / 6.7));
    dl.addRectFilled({ x: x0 + padX, y: cy }, { x: x1 - padX, y: cy + lineH + 2 }, withAlphaU32(svCol, 0.14), 3);
    dl.addText(svTxt.length > maxSv ? `${svTxt.slice(0, maxSv - 2)}..` : svTxt, { x: x0 + padX + 4, y: cy + 1 }, svCol);
    cy += rowStep + 2;
  }

  if (content.showUnidDisambig) {
    const names = analysis.uniqueDisambig.names.slice(0, 3).join(' | ');
    const more = analysis.uniqueDisambig.names.length > 3 ? ` +${analysis.uniqueDisambig.names.length - 3}` : '';
    const uCol = colorToU32(PALETTE.goldBright);
    dl.addRectFilled({ x: x0 + padX, y: cy }, { x: x1 - padX, y: cy + lineH + 3 }, withAlphaU32(uCol, 0.18), 3);
    drawVectorIcon(dl, 'star', { x: x0 + padX + 8, y: cy + lineH * 0.5 + 1 }, 5, uCol);
    const disText = rawDrawText(`UNID -> ${names}${more}`);
    dl.addText(disText.length > 42 ? `${disText.slice(0, 40)}..` : disText, { x: x0 + padX + 18, y: cy + 1 }, uCol);
    cy += rowStep + 3;
  }

  if (content.showGearCompare && analysis.upgradeComparison) {
    const cmp = analysis.upgradeComparison;
    const isUp = cmp.verdict === 'UPGRADE' || cmp.verdict === 'EMPTY_SLOT';
    const isDown = cmp.verdict === 'DOWNGRADE';
    const isIncomplete = cmp.verdict === 'INCOMPLETE_EQUIPPED';
    const colTone =
      cmp.resLossWarning || isIncomplete
        ? 'amber'
        : isUp
          ? cmp.deltaPct >= 20
            ? 'goldBright'
            : 'emerald'
          : isDown
            ? 'secondary'
            : 'cyan';
    const cCol = _toneColorU32(colTone);
    const sign = cmp.deltaPct >= 0 ? '+' : '';
    const slotTxt = cmp.slotLabel || 'Slot';
    const baseBanner = isIncomplete
      ? `UNID EQUIPPED (${slotTxt}) | Cand Score ${cmp.candScore || 0}`
      : cmp.verdict === 'EMPTY_SLOT'
        ? `EMPTY SLOT (${slotTxt}) | Score ${cmp.candScore || 0}`
        : cmp.resLossWarning
          ? `${cmp.verdict} ${sign}${cmp.deltaPct}% vs ${slotTxt}`
          : `${cmp.verdict} ${sign}${cmp.deltaPct}% vs ${slotTxt} (${cmp.candScore || 0}/${cmp.eqScore || 0})`;
    const resWarnTxt = cmp.resLossWarning ? ` | ! -${cmp.resLoss}% RES` : '';
    const fullBanner = rawDrawText(`${baseBanner}${resWarnTxt}`);
    dl.addRectFilled({ x: x0 + padX, y: cy }, { x: x1 - padX, y: cy + lineH + 3 }, withAlphaU32(cCol, 0.18), 3);
    drawVectorIcon(
      dl,
      cmp.resLossWarning ? 'warning' : isUp ? 'star' : 'shield',
      { x: x0 + padX + 8, y: cy + lineH * 0.5 + 1 },
      5,
      cCol
    );
    const maxB = Math.max(26, Math.floor((x1 - x0 - padX * 2 - 20) / 6.7));
    dl.addText(
      fullBanner.length > maxB ? `${fullBanner.slice(0, maxB - 2)}..` : fullBanner,
      { x: x0 + padX + 18, y: cy + 1 },
      cCol
    );
    cy += rowStep + 3;
  }

  if (content.showWaystone) {
    const ws = analysis.waystone;
    const vCol =
      ws.verdict === 'VETO'
        ? colorToU32(PALETTE.crimson)
        : ws.verdict === 'CAUTION'
          ? colorToU32(PALETTE.amber)
          : colorToU32(PALETTE.emerald);
    const kindLbl = ws.isTablet ? 'TABLET' : 'WAYSTONE';
    const banner = rawDrawText(
      `${kindLbl}: ${ws.verdict}${ws.hazards.length > 0 ? ` (${ws.hazards.length} alert${ws.hazards.length === 1 ? '' : 's'})` : ' - Clean Mods'}`
    );
    dl.addRectFilled({ x: x0 + padX, y: cy }, { x: x1 - padX, y: cy + lineH + 3 }, withAlphaU32(vCol, 0.22), 3);
    drawVectorIcon(
      dl,
      ws.verdict === 'VETO' ? 'warning' : 'waystone',
      { x: x0 + padX + 8, y: cy + lineH * 0.5 + 1 },
      5,
      vCol
    );
    dl.addText(banner, { x: x0 + padX + 18, y: cy + 1 }, vCol);
    cy += rowStep + 2;

    if (ws.hazards.length > 0) {
      const tagStr = rawDrawText(
        ws.hazards
          .map((h) => h.label)
          .slice(0, 4)
          .join(' | ')
      );
      dl.addText(tagStr.slice(0, 44), { x: x0 + padX + 4, y: cy }, vCol);
      cy += rowStep;
    }

    if (analysis.waystoneJuice && analysis.waystoneJuice.hasAny && analysis.waystoneJuice.summaryLine) {
      const jCol = _toneColorU32(analysis.waystoneJuice.tone || 'emerald');
      const jTxt = rawDrawText(analysis.waystoneJuice.summaryLine);
      const maxJ = Math.max(28, Math.floor((x1 - x0 - padX * 2 - 6) / 6.7));
      dl.addText(jTxt.length > maxJ ? `${jTxt.slice(0, maxJ - 2)}..` : jTxt, { x: x0 + padX + 4, y: cy }, jCol);
      cy += rowStep;
    }
  }

  return cy;
}

export function renderHoverCard(ImGuiObj, analysis, cursorPos, opts = {}) {
  if (!ImGuiObj || !analysis) return false;
  const o = opts && typeof opts === 'object' ? opts : cfg;
  const dl =
    o.drawList || (typeof ImGuiObj.getForegroundDrawList === 'function' ? ImGuiObj.getForegroundDrawList() : null);
  if (!dl || typeof dl.addRectFilled !== 'function' || typeof dl.addText !== 'function') return false;

  const lineH = typeof ImGuiObj.getTextLineHeight === 'function' ? ImGuiObj.getTextLineHeight() : 14;
  const rowStep = lineH + 3;
  const padX = 10;
  const padY = 8;
  const cardW = Math.max(240, Number(o.cardWidth) || 324);
  const content = _buildHoverCardContent(analysis, o);

  let cardH = padY * 2 + rowStep + 4;
  if (analysis.baseName) cardH += rowStep - 1;
  if (content.metaChips.length > 0) cardH += rowStep + 4;
  if (content.showPips) cardH += rowStep + 2;
  if (content.showPseudoStats) cardH += rowStep + 2;
  if (content.showSalvage) cardH += rowStep + 2;
  if (content.showUnidDisambig) cardH += rowStep + 3;
  if (content.showGearCompare) cardH += rowStep + 3;
  if (content.showWaystone) {
    cardH += rowStep + (analysis.waystone.hazards.length > 0 ? rowStep + 2 : 4);
    if (analysis.waystoneJuice && analysis.waystoneJuice.hasAny) cardH += rowStep;
  }
  if (content.modRows.length > 0) cardH += 4 + content.modRows.length * rowStep;
  if (content.craftHints.length > 0) cardH += 6 + content.craftHints.length * rowStep;

  const origin = _computeHoverCardOrigin(ImGuiObj, cursorPos, cardW, cardH, o);
  const x0 = origin.x;
  const y0 = origin.y;
  const x1 = x0 + cardW;
  const y1 = y0 + cardH;

  const rarU32 = colorToU32(RARITY_COLORS[analysis.rarity] || RARITY_COLORS[0]);
  const bgU32 = colorToU32(PALETTE.bgObsidian[0], PALETTE.bgObsidian[1], PALETTE.bgObsidian[2], 0.94);

  drawDropShadow(dl, x0, y0, x1, y1, 6, { layers: 3, spread: 2.5, alpha: 0.34, offsetY: 3 });
  dl.addRectFilled({ x: x0, y: y0 }, { x: x1, y: y1 }, bgU32, 6);
  dl.addRectFilled({ x: x0 + 2, y: y0 }, { x: x1 - 2, y: y0 + 3 }, rarU32, 2);
  if (typeof dl.addRect === 'function') {
    dl.addRect({ x: x0, y: y0 }, { x: x1, y: y1 }, withAlphaU32(rarU32, 0.72), 6, 0, 1.2);
  }

  const geom = { x0, x1, padX, lineH, rowStep, rarU32, cy: y0 + padY };
  geom.cy = _drawHoverCardHeader(ImGuiObj, dl, analysis, content, geom, o);

  if (content.metaChips.length > 0) {
    let cx = x0 + padX;
    for (let i = 0; i < content.metaChips.length; i++) {
      const ch = content.metaChips[i];
      const txt = rawDrawText(ch.text);
      const col = _toneColorU32(ch.tone);
      const tSz =
        typeof ImGuiObj.calcTextSize === 'function' ? ImGuiObj.calcTextSize(txt) : { x: txt.length * 6.8, y: lineH };
      const cw = Math.ceil(tSz.x + 10);
      if (cx + cw > x1 - padX) break;
      dl.addRectFilled({ x: cx, y: geom.cy }, { x: cx + cw, y: geom.cy + lineH + 2 }, withAlphaU32(col, 0.16), 3);
      dl.addText(txt, { x: cx + 5, y: geom.cy + 1 }, col);
      cx += cw + 5;
    }
    geom.cy += rowStep + 4;
  }

  if (content.showPips) {
    geom.cy = _drawHoverCardAffixRow(dl, analysis, geom);
  }

  geom.cy = _drawHoverCardBanners(dl, analysis, content, geom);

  if (content.modRows.length > 0) {
    geom.cy += 2;
    const maxChars = Math.max(28, Math.floor((cardW - padX * 2) / 6.7));
    for (let i = 0; i < content.modRows.length; i++) {
      const m = content.modRows[i];
      const txt = rawDrawText(m.text.length > maxChars ? `${m.text.slice(0, maxChars - 2)}..` : m.text);
      dl.addText(txt, { x: x0 + padX, y: geom.cy }, m.col);
      geom.cy += rowStep;
    }
    geom.cy += 2;
  }

  if (content.craftHints.length > 0) {
    if (typeof dl.addLine === 'function') {
      dl.addLine({ x: x0 + padX, y: geom.cy }, { x: x1 - padX, y: geom.cy }, colorToU32(PALETTE.border), 1.0);
    }
    geom.cy += 4;
    const maxChars = Math.max(28, Math.floor((cardW - padX * 2) / 6.7));
    for (let i = 0; i < content.craftHints.length; i++) {
      const h = content.craftHints[i];
      const hTxt = rawDrawText(`> ${h.text}`);
      const fitH = hTxt.length > maxChars ? `${hTxt.slice(0, maxChars - 2)}..` : hTxt;
      dl.addText(fitH, { x: x0 + padX, y: geom.cy }, _toneColorU32(h.tone));
      geom.cy += rowStep;
    }
  }

  return true;
}

function _buildMockPreviewAnalysis(sampleId) {
  const memoKey = [
    sampleId,
    cfg.hazardPreset,
    cfg.syncBuildProfile ? 1 : 0,
    cfg.buildIsCI ? 1 : 0,
    cfg.vetoMinusMaxRes ? 1 : 0,
    cfg.vetoNoRegen ? 1 : 0,
    cfg.vetoElePen ? 1 : 0,
    cfg.vetoChaosDmg ? 1 : 0,
    cfg.vetoEleReflect ? 1 : 0,
    cfg.vetoPhysReflect ? 1 : 0,
    cfg.vetoLessCooldown ? 1 : 0,
    cfg.vetoBurningGround ? 1 : 0,
    cfg.vetoNoLeech ? 1 : 0,
    cfg.vetoEnfeeble ? 1 : 0,
    cfg.vetoTempChains ? 1 : 0,
    Number(cfg.minWaystoneIIQ) || 0,
    Number(cfg.minWaystoneIIR) || 0,
    Number(cfg.minWaystonePackSize) || 0,
    Number(cfg.minWaystoneDropPct) || 0,
    Number(cfg.highValueChaos) || 0,
    String(cfg.priceQuoteCurrency || 'auto'),
  ].join('|');
  if (_mockPreviewMemoKey === memoKey && _mockPreviewMemoVal) {
    return _mockPreviewMemoVal;
  }
  const mockPriceFn = (it) => {
    const n = String(it?.name || it?.uniqueName || '');
    if (n.includes('Headhunter')) return 6500;
    if (n.includes('Waystone')) return 12;
    if (n.includes('Hexer')) return 240;
    return 45;
  };
  let built;
  if (sampleId === 'waystone') {
    built = analyzeHoveredItem(
      {
        address: 0x1,
        baseName: 'Waystone (Tier 15)',
        itemPath: 'Metadata/Items/Maps/MapKeyTier15',
        rarity: 2,
        itemLevel: 80,
        identified: true,
        corrupted: false,
      },
      {
        isValid: true,
        rarity: 2,
        identified: true,
        generationLevel: 80,
        explicitMods: ['MapPlayerMaxResists1', 'MapPlayerEnfeeble1', 'MapMonsterLifePercent1'],
      },
      { priceFn: mockPriceFn, divineRate: 180, exaltRate: 5 }
    );
  } else if (sampleId === 'unid_unique') {
    built = analyzeHoveredItem(
      {
        address: 0x2,
        baseName: 'Heavy Belt',
        itemPath: 'Metadata/Items/Belts/Belt3',
        rarity: 3,
        itemLevel: 82,
        identified: false,
        corrupted: false,
      },
      { isValid: true, rarity: 3, identified: false, generationLevel: 82, unidentifiedTier: 4 },
      { priceFn: mockPriceFn, divineRate: 180, exaltRate: 5 }
    );
  } else {
    const mockEquippedBody = analyzeHoveredItem(
      {
        address: 0x30,
        baseName: 'Hexer Robe',
        itemPath: 'Metadata/Items/Armours/BodyArmours/BodyInt1',
        rarity: 2,
        itemLevel: 76,
        identified: true,
      },
      {
        isValid: true,
        rarity: 2,
        identified: true,
        generationLevel: 76,
        explicitMods: ['LocalIncreasedEnergyShieldPercent3', 'MaximumLife4', 'ColdResistance3'],
      },
      { priceFn: mockPriceFn, divineRate: 180, exaltRate: 5 }
    );
    built = analyzeHoveredItem(
      {
        address: 0x3,
        baseName: 'Expert Hexer Robe',
        itemPath: 'Metadata/Items/Armours/BodyArmours/BodyInt1',
        rarity: 2,
        itemLevel: 83,
        identified: true,
        corrupted: false,
      },
      {
        isValid: true,
        rarity: 2,
        identified: true,
        generationLevel: 83,
        explicitMods: ['LocalIncreasedEnergyShieldPercent8', 'MaximumLife7', 'FireResistance6', 'Intelligence5'],
      },
      {
        priceFn: mockPriceFn,
        divineRate: 180,
        exaltRate: 5,
        equippedAnalysis: mockEquippedBody,
        equippedSlotLabel: 'Body',
      }
    );
  }
  _mockPreviewMemoKey = memoKey;
  _mockPreviewMemoVal = built;
  return built;
}

function drawLiveMockPreviewPanel(ImGuiObj, colW) {
  withCard(ImGuiObj, 'hi_mock_prev', { title: 'Live Hover Card Preview', tone: 'gold' }, () => {
    const chipRes = uiChipGroup(ImGuiObj, 'hi_mock_sel', MOCK_PREVIEW_CHIPS, _mockSampleId, { tone: 'gold' });
    if (chipRes.changed && chipRes.toggledId) _mockSampleId = chipRes.toggledId;

    const previewW = Math.max(240, Math.min(340, getEffectiveAvailWidth(ImGuiObj, colW || 300)));
    const lineH = typeof ImGuiObj.getTextLineHeight === 'function' ? Number(ImGuiObj.getTextLineHeight()) || 14 : 14;
    const previewH = Math.max(258, Math.ceil(lineH * 18.5));
    const dl = typeof ImGuiObj.getWindowDrawList === 'function' ? ImGuiObj.getWindowDrawList() : null;
    if (dl && typeof ImGuiObj.getCursorScreenPos === 'function' && typeof ImGuiObj.dummy === 'function') {
      const origin = ImGuiObj.getCursorScreenPos();
      safeDummy(ImGuiObj, previewW, previewH);
      const sample = _buildMockPreviewAnalysis(_mockSampleId);
      if (sample) {
        renderHoverCard(ImGuiObj, sample, origin, {
          ...cfg,
          drawList: dl,
          fixedOrigin: { x: origin.x + 2, y: origin.y + 4 },
          cardWidth: Math.max(236, previewW - 6),
        });
      }
    }
  });
}

function drawInspectorModulesCard(ImGuiObj) {
  withCard(ImGuiObj, 'hi_modules', { title: 'Inspector Card Modules', tone: 'cyan' }, () => {
    const toggles = [
      ['showPriceBadge', 'Live EV Price Badge', 'gold', 'Display live Chaos / Exalt / Divine estimate pill on card'],
      [
        'showAffixCounter',
        'Affix Pips (3P / 3S)',
        'emerald',
        'Pure-vector 3+3 Prefix/Suffix pips with T1 gold highlight',
      ],
      [
        'showIlvlVerdict',
        'ilvl Tier Pool Verdict',
        'cyan',
        'Highlight PoE2 1.0 ilvl 82+ T1 / 79+ High tier breakpoints',
      ],
      ['showWaystoneVeto', 'Waystone & Tablet VETO', 'crimson', 'Flag dangerous Waystone / Precursor Tablet mods'],
      [
        'showCraftAdvisor',
        'PoE2 1.0 Craft Advisor',
        'amber',
        'Corruption- and UnID-safe Exalt/Omen/Well of Souls hints',
      ],
      [
        'showGearCompare',
        'Live Equipped-Slot Compare',
        'emerald',
        'Auto-compare hovered wearable gear against equipped slot (rings check weaker slot) + Res Loss alert',
      ],
      ['showModsBreakdown', 'Mod List w/ T1..Tn Tags', 'info', 'Display exact PoE2 1.0 indexed affix slot & tier tags'],
    ];
    const togMaxW = Math.max(120, getEffectiveAvailWidth(ImGuiObj, 260) - 28);
    for (let i = 0; i < toggles.length; i++) {
      const [k, lbl, tone, tip] = toggles[i];
      const mv = getCachedMV(ImGuiObj, `hi_m_${k}`, !!cfg[k]);
      if (uiToggle(ImGuiObj, `${lbl}##hi_t_${k}`, mv, { tone, maxWidth: togMaxW })) {
        saveOpt(k, !!mv.value);
      }
      uiHelpMarker(ImGuiObj, tip, { sameLine: true });
    }

    ImGuiObj.spacing();
    ImGuiObj.textDisabled('EV Quote Currency:');
    uiHelpMarker(ImGuiObj, 'Choose whether item EV pills display Auto (Div/Chaos), Exalted Orbs, Chaos, or Divines.', {
      sameLine: true,
    });
    const qRes = uiChipGroup(ImGuiObj, 'hi_quote', QUOTE_CHIPS, cfg.priceQuoteCurrency || 'auto', { tone: 'gold' });
    if (qRes.changed && qRes.toggledId) saveOpt('priceQuoteCurrency', qRes.toggledId);

    ImGuiObj.spacing();
    uiSliderInt(ImGuiObj, 'High-EV Highlight (Chaos)##hi_ev', cfg.highValueChaos || 20, 1, 200, {
      suffix: ' c',
      defaultVal: 20,
      tone: 'gold',
      compact: true,
      onChange: (v) => saveOpt('highValueChaos', v),
    });
    uiSliderInt(ImGuiObj, 'Max Mods Shown##hi_maxm', cfg.maxModsShown ?? 6, 0, 10, {
      defaultVal: 6,
      tone: 'cyan',
      compact: true,
      onChange: (v) => saveOpt('maxModsShown', v),
    });
  });
}

function drawHazardProfileCard(ImGuiObj) {
  withCard(ImGuiObj, 'hi_veto', { title: 'Waystone Hazard Build Profile', tone: 'crimson' }, () => {
    const picked = uiPresetStrip(ImGuiObj, 'hi_hz_pre', BUILD_HAZARD_PRESETS, cfg.hazardPreset || 'auto', {
      label: 'Profile',
    });
    if (picked) applyBuildHazardPreset(picked);

    const syncMv = getCachedMV(ImGuiObj, 'hi_sync_prof', cfg.syncBuildProfile !== false);
    const syncMaxW = Math.max(120, getEffectiveAvailWidth(ImGuiObj, 260) - 28);
    if (uiToggle(ImGuiObj, 'Sync Shared Build Hazard Profile##hi_sync', syncMv, { tone: 'cyan', maxWidth: syncMaxW })) {
      saveOpt('syncBuildProfile', !!syncMv.value);
    }
    uiHelpMarker(ImGuiObj, 'Automatically detects CI, Energy Shield, and Low Chaos Res from your live character.', {
      sameLine: true,
    });

    const coreToggles = [
      ['buildIsCI', 'Chaos Inoculation (Chaos Free)', 'violet'],
      ['vetoNoRegen', 'Veto No / Less Regen', 'amber'],
      ['vetoMinusMaxRes', 'Veto -Max Resistances', 'crimson'],
      ['vetoElePen', 'Veto Ele Penetration', 'crimson'],
      ['vetoEnfeeble', 'Veto Enfeeble Curse', 'amber'],
      ['vetoTempChains', 'Veto Temporal Chains', 'cyan'],
      ['vetoLessCooldown', 'Veto Less Cooldown Recovery', 'cyan'],
      ['vetoBurningGround', 'Veto Burning Ground', 'amber'],
      ['vetoChaosDmg', 'Veto Extra Chaos Damage', 'violet'],
    ];
    const profTblW = getEffectiveAvailWidth(ImGuiObj, 480);
    const profCols = profTblW < 520 ? 1 : 2;
    const profColMaxW =
      profCols === 1 ? Math.max(160, profTblW - 14) : Math.max(110, Math.floor((profTblW - 22) * 0.5));
    const profTblFlags =
      (profCols === 2 ? (ImGuiObj.TableFlags?.SizingStretchSame ?? 32768) : 0) |
      (ImGuiObj.TableFlags?.NoSavedSettings ?? 16);
    const effProf = resolveEffectiveHazardProfile(null);
    withTable(ImGuiObj, `hi_prof_tbl_${profCols}`, profCols, profTblFlags, profTblW, 0, () => {
      for (let i = 0; i < coreToggles.length; i++) {
        const [k, lbl, tone] = coreToggles[i];
        ImGuiObj.tableNextColumn();
        const mv = getCachedMV(ImGuiObj, `hi_p_${k}`, !!effProf[k]);
        if (uiToggle(ImGuiObj, `${lbl}##hi_pt_${k}`, mv, { tone, maxWidth: profColMaxW })) {
          const val = !!mv.value;
          saveOpt(k, val);
          saveOpt('hazardPreset', 'custom');
          patchSharedHazardOverrides({ [k]: val }, { mode: 'custom', presetId: 'custom' });
        }
      }
    });

    withAccordion(ImGuiObj, 'hi_ws_juice', 'Waystone Juice Thresholds (S-Tier Filter)', () => {
      uiSliderInt(ImGuiObj, 'Min IIQ %##hi_min_iiq', cfg.minWaystoneIIQ ?? 15, 0, 100, {
        suffix: '%',
        defaultVal: 15,
        tone: 'goldBright',
        compact: true,
        onChange: (v) => saveOpt('minWaystoneIIQ', v),
      });
      uiSliderInt(ImGuiObj, 'Min IIR %##hi_min_iir', cfg.minWaystoneIIR ?? 60, 0, 250, {
        suffix: '%',
        defaultVal: 60,
        tone: 'gold',
        compact: true,
        onChange: (v) => saveOpt('minWaystoneIIR', v),
      });
      uiSliderInt(ImGuiObj, 'Min Pack Size %##hi_min_pack', cfg.minWaystonePackSize ?? 20, 0, 100, {
        suffix: '%',
        defaultVal: 20,
        tone: 'emerald',
        compact: true,
        onChange: (v) => saveOpt('minWaystonePackSize', v),
      });
      uiSliderInt(ImGuiObj, 'Min Waystone Drop %##hi_min_wsd', cfg.minWaystoneDropPct ?? 200, 0, 600, {
        suffix: '%',
        defaultVal: 200,
        tone: 'cyan',
        compact: true,
        onChange: (v) => saveOpt('minWaystoneDropPct', v),
      });
    });

    if (isExpertMode()) {
      withAccordion(ImGuiObj, 'hi_expert_adv', 'Expert Positioning & Legacy Hazards', () => {
        const legToggles = [
          ['vetoEleReflect', 'Veto Elemental Reflect (Legacy)', 'crimson'],
          ['vetoPhysReflect', 'Veto Physical Reflect (Legacy)', 'crimson'],
          ['vetoNoLeech', 'Veto Cannot Leech', 'amber'],
          ['showWhenUiHidden', 'Render When F12 UI Hidden', 'emerald'],
        ];
        for (let i = 0; i < legToggles.length; i++) {
          const [k, lbl, tone] = legToggles[i];
          const mv = getCachedMV(ImGuiObj, `hi_exp_${k}`, !!cfg[k]);
          if (uiToggle(ImGuiObj, `${lbl}##hi_et_${k}`, mv, { tone })) saveOpt(k, !!mv.value);
        }
        uiSliderInt(ImGuiObj, 'Cursor Offset X##hi_ox', cfg.cursorOffsetX ?? 22, -60, 80, {
          suffix: ' px',
          defaultVal: 22,
          tone: 'cyan',
          compact: true,
          onChange: (v) => saveOpt('cursorOffsetX', v),
        });
        uiSliderInt(ImGuiObj, 'Cursor Offset Y##hi_oy', cfg.cursorOffsetY ?? 16, -60, 80, {
          suffix: ' px',
          defaultVal: 16,
          tone: 'cyan',
          compact: true,
          onChange: (v) => saveOpt('cursorOffsetY', v),
        });
      });
    }
  });
}

function onDraw() {
  if (typeof ImGui === 'undefined' || !ImGui || !cfg.enabled) return;
  if (POE2Cache.inLoadingTransition) return;
  const rawPoe = POE2Cache.getRawPOE2?.() || poe2;
  if (rawPoe && !isInGameMemorySafe(rawPoe)) return;
  syncSettingsIfNeeded();

  const uiVis =
    typeof Plugins !== 'undefined' && typeof Plugins.isUiVisible === 'function' ? !!Plugins.isUiVisible() : true;
  if (!uiVis && cfg.showWhenUiHidden === false) return;

  const analysis = resolveHoveredAnalysis(Date.now());
  if (!analysis) return;

  const cursor = typeof ImGui.getMousePos === 'function' ? ImGui.getMousePos() : { x: 200, y: 200 };
  renderHoverCard(ImGui, analysis, cursor, cfg);
}

function _formatReportUpgradeTag(analysis) {
  const cmp = analysis.upgradeComparison || analysis.equippedCompare;
  if (!cmp || !cmp.verdict || cmp.verdict === 'EQUIPPED' || cmp.isEquipped) return '';
  const sign = Number.isFinite(cmp.deltaPct) ? (cmp.deltaPct >= 0 ? '+' : '') : '';
  const pct = Number.isFinite(cmp.deltaPct) ? ` ${sign}${cmp.deltaPct}%` : '';
  const slot = cmp.slotLabel ? ` (${cmp.slotLabel})` : '';
  return ` | vs Equipped: ${cmp.verdict}${pct}${slot}`;
}

function _formatReportExplicitModLine(m) {
  if (typeof m === 'string') {
    const trimmed = m.trim();
    return trimmed ? `- ${trimmed}` : '';
  }
  if (!m || typeof m !== 'object') return '';
  const slot = m.slot === 'prefix' ? 'P' : m.slot === 'suffix' ? 'S' : 'M';
  const tierStr = m.tier ? `T${m.tier}` : 'T?';
  const rollStr = Number.isFinite(m.rollPct) ? ` ${Math.round(m.rollPct)}%` : '';
  return `- [${slot}:${tierStr}${rollStr}] ${m.label || m.name || '?'}`;
}

export function formatHoveredItemReport(analysis) {
  if (!analysis || typeof analysis !== 'object') return 'No item inspected.';
  const lines = [
    `${analysis.title || analysis.baseName || 'Unknown Item'} [${analysis.rarityName || 'Normal'}${analysis.ilvl ? ` | ilvl ${analysis.ilvl}` : ''}]`,
  ];
  const chaosEv = Number(analysis.chaosEv) || 0;
  const exaltEv = Number(analysis.exaltEv) || 0;
  const divineEv = Number(analysis.divineEv) || 0;
  if (chaosEv > 0) {
    lines.push(`EV: ${chaosEv.toFixed(1)}c | ${exaltEv.toFixed(1)} Ex | ${divineEv.toFixed(2)} Div`);
  }
  if (analysis.gearScore?.isWearable) {
    const godTag = analysis.gearScore.isGodRoll ? ' [GOD ROLL]' : '';
    const cmpTag = _formatReportUpgradeTag(analysis);
    lines.push(`Gear Score: ${analysis.gearScore.score}/100 (${analysis.gearScore.grade || '?'})${godTag}${cmpTag}`);
  }
  if (analysis.pseudoStats?.hasAny && analysis.pseudoStats.summaryLine) {
    lines.push(`Stats: ${analysis.pseudoStats.summaryLine}`);
  }
  const ws = analysis.waystone;
  if (ws && (ws.isWaystone || (ws.isMapOrTablet && !ws.isTablet))) {
    const reasons =
      Array.isArray(ws.vetoReasons) && ws.vetoReasons.length > 0
        ? ws.vetoReasons
        : Array.isArray(ws.hazards) && ws.hazards.length > 0
          ? ws.hazards.map((h) => h.label || h.id || String(h)).filter(Boolean)
          : [];
    const tierTag = ws.tier ? ` T${ws.tier}` : '';
    const reasonTag = reasons.length > 0 ? ` (${reasons.join(', ')})` : '';
    lines.push(`Waystone${tierTag}: ${ws.verdict || 'PASS'}${reasonTag}`);
    if (analysis.waystoneJuice?.hasAny && analysis.waystoneJuice.summaryLine) {
      const jLine = String(analysis.waystoneJuice.summaryLine);
      lines.push(_RX_H83.test(jLine) ? jLine : `Juice: ${jLine}`);
    }
  }
  if (analysis.tabletIntel && analysis.tabletIntel.grade) {
    const ti = analysis.tabletIntel;
    const bonuses = Array.isArray(ti.matchedBonuses)
      ? ti.matchedBonuses
          .slice(0, 4)
          .map((b) => b.label || b.id)
          .filter(Boolean)
          .join(', ')
      : '';
    const detail = bonuses ? `${ti.tabletType || 'Tablet'} | ${bonuses}` : ti.tabletType || 'Tablet';
    lines.push(`Precursor Tablet: ${ti.grade} (${detail})`);
  } else if (analysis.tablet?.isTablet) {
    lines.push(`Precursor Tablet: ${analysis.tablet.tier || '?'} (${analysis.tablet.label || 'Tablet'})`);
  }
  const mods = Array.isArray(analysis.explicitMods) ? analysis.explicitMods : [];
  for (let i = 0; i < mods.length && i < 8; i++) {
    const line = _formatReportExplicitModLine(mods[i]);
    if (line) lines.push(line);
  }
  return lines.join('\n');
}

function onDrawUI() {
  if (typeof ImGui === 'undefined' || !ImGui) return;
  if (typeof Plugins !== 'undefined' && typeof Plugins.isUiVisible === 'function' && !Plugins.isUiVisible()) {
    return;
  }
  syncSettingsIfNeeded();

  const isDocked =
    typeof Plugins !== 'undefined' && typeof Plugins.isDocked === 'function' ? Plugins.isDocked(PLUGIN_NAME) : false;

  withTheme(ImGui, () => {
    setStandaloneWindowHints(ImGui, {
      size: { x: 640, y: 620 },
      cond: ImGui.Cond?.FirstUseEver ?? 4,
    });
    withWindow(ImGui, 'Runic Hover Inspector##HoverInspector', null, 0, () => {
      const embedded = isEmbeddedWindowMode();
      if (!embedded) {
        gradientHeaderBar(ImGui, 'Runic Hover Item Inspector', {
          tone: cfg.enabled ? 'gold' : 'muted',
          badge: cfg.enabled ? 'LIVE' : 'OFF',
          badgeTone: cfg.enabled ? 'emerald' : 'muted',
        });
      }

      const topAvailW = getEffectiveAvailWidth(ImGui, 500);
      const showDockBtn = !embedded && typeof Plugins !== 'undefined' && typeof Plugins.dock === 'function';
      const showInnerMaster = !embedded || !cfg.enabled;
      if (showInnerMaster) {
        const enMv = getCachedMV(ImGui, 'hi_en', !!cfg.enabled);
        if (uiToggle(ImGui, 'Enable Hover Card##hi_en', enMv, { tone: 'emerald' })) {
          saveOpt('enabled', !!enMv.value);
        }
      }
      if (!embedded) {
        if (showInnerMaster && topAvailW >= (showDockBtn ? 500 : 460)) {
          ImGui.sameLine(0, 8);
        }
        uiExpertToggle(ImGui, 'hi_mode');
        ImGui.sameLine(0, 6);
      } else if (showInnerMaster) {
        ImGui.sameLine(0, 8);
      }
      if (uiConfirmButton(ImGui, 'Reset##hi_rst', { variant: 'danger', width: 76, height: 22 })) {
        resetAllSettings();
      }
      if (showDockBtn) {
        ImGui.sameLine(0, 6);
        if (dockButton(ImGui, isDocked ? 'Undock' : 'Dock', isDocked, 68, 22)) {
          try {
            if (isDocked && typeof Plugins.undock === 'function') Plugins.undock(PLUGIN_NAME);
            else Plugins.dock(PLUGIN_NAME);
          } catch (_) {}
        }
      }

      gradientDivider(ImGui, { tone: 'gold', spacingY: 4 });

      const hiBodyW = getEffectiveAvailWidth(ImGui, 560);
      if (hiBodyW < 540) {
        withAccordion(
          ImGui,
          'hi_narrow_preview_acc',
          'Live Hover Card Preview',
          { defaultOpen: false, tone: 'gold' },
          () => {
            drawLiveMockPreviewPanel(ImGui, Math.max(240, getEffectiveAvailWidth(ImGui, 400)));
          }
        );
        ImGui.spacing();
        drawInspectorModulesCard(ImGui);
      } else {
        uiTwoColumn(
          ImGui,
          'hi_studio_split',
          () => drawInspectorModulesCard(ImGui),
          (rightW) => drawLiveMockPreviewPanel(ImGui, rightW),
          { ratio: 0.48, minSplitW: 540, gap: 10 }
        );
      }

      gradientDivider(ImGui, { tone: 'crimson', spacingY: 4 });
      drawHazardProfileCard(ImGui);

      gradientDivider(ImGui, { tone: 'gold', spacingY: 4 });
      uiBadge(ImGui, _lastAnalysis ? 'HOVER ACTIVE' : 'STANDBY', _lastAnalysis ? 'emerald' : 'muted', { inline: true });
      uiWrappedText(ImGui, _lastDebugStatus, PALETTE.textDim);

      if (_lastAnalysis) {
        infoCard(
          ImGui,
          'Last Inspected Item',
          [
            ['Item', _lastAnalysis.title, 'gold'],
            ['Rarity / ilvl', `${_lastAnalysis.rarityName} | ilvl ${_lastAnalysis.ilvl || '?'}`, 'cyan'],
            [
              'Estimated EV',
              `${_lastAnalysis.chaosEv.toFixed(1)} c | ${_lastAnalysis.exaltEv.toFixed(1)} Ex | ${_lastAnalysis.divineEv.toFixed(2)} Div`,
              'emerald',
            ],
            [
              'Affixes',
              _lastAnalysis.maxPrefixes > 0
                ? `P:${_lastAnalysis.prefixCount}/${_lastAnalysis.maxPrefixes}  S:${_lastAnalysis.suffixCount}/${_lastAnalysis.maxSuffixes}`
                : 'N/A (Unique / Normal)',
              'gold',
            ],
          ],
          { id: 'hi_last_info', tone: 'gold' }
        );
        if (
          uiButton(ImGui, 'Copy Appraisal##hi_copy_app', {
            variant: 'secondary',
            tone: 'gold',
            height: 22,
            compact: true,
          })
        ) {
          if (typeof ImGui.setClipboardText === 'function') {
            ImGui.setClipboardText(formatHoveredItemReport(_lastAnalysis));
          }
        }
      }
    });
  });
}

export const hoverInspectorPlugin = {
  author: 'Jmr',
  description:
    'Click-through Hover Item Inspector: PoE2 1.0 exact affix tiers, UnID Unique disambiguation, EV pricer, Waystone VETO & Craft Advisor.',
  onEnable() {
    syncSettingsIfNeeded();
  },
  onDisable() {
    resetHoverInspectorState(false);
  },
  onTick() {},
  onDraw,
  onDrawUI,
};

export default hoverInspectorPlugin;
