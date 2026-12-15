import { POE2Cache, poe2 as cachedPoe2, isPassiveBoneWallEntity, isEncounterDaemonEntity } from './poe2_cache.js';
import { Settings } from './Settings.js';
import { OFFSETS, isUserPtr, isInGameMemorySafe, r64, ru32 } from './core/offsets.js';
import { getMapBossInfo, getMapBossNames, isNonMapArea } from './generated/world_areas_db.js';
import { lookupLineageAnomalyMap } from './core/poe2_intel_catalogs.js';
import { SessionLedger } from './core/session_ledger.js';
import { getZoneGuide } from './core/zone_guide.js';
import {
  PALETTE,
  escImGui,
  rawDrawText,
  colorToU32,
  getCachedMV,
  getPersistentMV,
  reserveHudSlot,
  withTheme,
  withWindow,
  setStandaloneWindowHints,
  withTable,
  withCard,
  sectionHeader,
  statusBadge,
  dockButton,
  uiButton,
  uiToggle,
  uiSearchBox,
  uiKpiStrip,
  uiChipGroup,
  uiSortableTableHeader,
  uiHelpMarker,
  uiTooltip,
  uiEmptyState,
  segmentedTabs,
  gradientDivider,
  gradientHeaderBar,
  infoCard,
  pushToast,
} from './core/imgui_theme.js';
import {
  isEmbeddedWindowMode,
  hasSuiteModule,
  isSuiteModuleEnabled,
  onSessionReset,
} from './core/unified_menu_host.js';
import { getComponent } from './ui_tree.js';

const _RX_H0 = /[\s_-]+/g;
const _RX_H1 = /(?:^|\/)Monsters\//i;
const _RX_H2 = /Pinnacle/i;

const PLUGIN_NAME = 'map_content';

const BUCKET = 8;
const OBJ_POLL_MS = 1000;

const DEFAULT_SETTINGS = Object.freeze({
  hudShowBanner: true,
  hudShowZoneSummary: false,
});

export const MARKERS = [
  ['Breach', /breach_attachment|BreachEncounter/i, 'base'],
  ['Delirium', /DeliriumInitiator/i, 'name'],
  ['Abyss', /AbyssCrack|AbyssNode/i, 'name'],
  ['Expedition', /Expedition2?Encounter|ExpeditionDetonator|ExpeditionRelic/i, 'name'],
  ['Ritual', /RitualRune|RitualAltar|RitualEncounter/i, 'name'],
  ['Shrine', /Shrines\/|Shrine_/i, 'name'],
  ['Strongbox', /StrongBoxes\/|Strongbox/i, 'name'],
  ['Essence', /EssenceMonolith|EssenceCrystal|Essence/i, 'name'],
  ['Azmeri', /AzmeriSpirit|AzmeriWisp|WispEncounter|TormentedSpiritofthe/i, 'name'],
  ['Incursion', /IncursionEncounter|Incursion|VaalBeacon|VaalTemplePortal|PrecursorBeaconAc(?:t)?ive/i, 'name'],
  ['RogueExile', /Monsters\/Exiles\/|RogueExile/i, 'name'],
  ['SummoningCircle', /SummoningCircle|StoneCircle|RuneStation|Runeshape/i, 'name'],
  ['Brequel', /Brequel\/BrequelInitiator|Brequel(?:Expanding|SkyHive|Hive)Encounter/i, 'name'],
  ['Conquerors', /Conqueror.*(?:Cache|Supply|Fortification|Stronghold)/i, 'name'],
  ['Checkpoint', /Checkpoint_Endgame/i, 'name'],
];

const NOISE = /Intro|Spawner|Scatter|Decal/i;

const OBJ_NAMES = Object.freeze([
  'MapBoss',
  'CorruptedNexus',
  'Checkpoints',
  'RareMonsters',
  'Breach',
  'Expedition',
  'Delirium',
  'Ritual',
  'Abyss',
  'AbyssDepths',
  'Shrines',
  'Strongboxes',
  'Essences',
  'RogueExiles',
  'AzmeriSpirits',
  'StoneCircles',
  'Incursion',
  'Expedition2',
  'Breach2',
]);

const MAP_CONTENT_TYPE_CANONICAL = Object.freeze({
  breach: 'Breach',
  expedition: 'Expedition',
  expedition2: 'Expedition',
  ritual: 'Ritual',
  delirium: 'Delirium',
  shrine: 'Shrine',
  shrines: 'Shrine',
  strongbox: 'Strongbox',
  strongboxes: 'Strongbox',
  essence: 'Essence',
  essences: 'Essence',
  abyss: 'Abyss',
  incursion: 'Incursion',
  rogueexile: 'RogueExile',
  rogueexiles: 'RogueExile',
  azmeri: 'Azmeri',
  azmerispirits: 'Azmeri',
  summoningcircle: 'SummoningCircle',
  stonecircles: 'SummoningCircle',
  leaguecontent: 'LeagueContent',
  mapboss: 'MapBoss',
  checkpoint: 'Checkpoint',
  checkpoints: 'Checkpoint',
  conquerors: 'Conquerors',
  brequel: 'Brequel',
});

const MECH_TO_OBJ = Object.freeze({
  Breach: Object.freeze(['Breach', 'Breach2']),
  Delirium: 'Delirium',
  Abyss: 'Abyss',
  Expedition: Object.freeze(['Expedition', 'Expedition2']),
  Ritual: 'Ritual',
  Shrine: 'Shrines',
  Strongbox: 'Strongboxes',
  Essence: 'Essences',
  Azmeri: 'AzmeriSpirits',
  Incursion: 'Incursion',
  RogueExile: 'RogueExiles',
  SummoningCircle: 'StoneCircles',
  MapBoss: 'MapBoss',
  Checkpoint: 'Checkpoints',
  Conquerors: null,
  Brequel: null,
  LeagueContent: null,
});

const MECH_ORDER = Object.freeze([
  'MapBoss',
  'Ritual',
  'Breach',
  'Delirium',
  'Abyss',
  'Expedition',
  'Incursion',
  'Shrine',
  'Strongbox',
  'Essence',
  'Azmeri',
  'RogueExile',
  'SummoningCircle',
  'Conquerors',
  'Brequel',
  'LeagueContent',
  'Checkpoint',
]);

const BOSS_FILTER_CHIPS = [
  { id: 'ALL', label: 'ALL', tone: 'gold', tooltip: 'Show every cataloged boss encounter.' },
  { id: 'EXTREME', label: 'EXTREME', tone: 'crimson', tooltip: 'Filter to EXTREME danger lethal encounters.' },
  { id: 'PINNACLE', label: 'PINNACLE', tone: 'violet', tooltip: 'Filter to endgame Pinnacle boss encounters.' },
];

const PRELOAD_NOISE_WARMUP_ZONES = 4;
const PRELOAD_NOISE_THRESHOLD = 0.75;

export function computeWaystoneAreaLevel(tier) {
  const t = Math.max(1, Math.min(16, Math.trunc(Number(tier) || 1)));
  return 64 + t;
}

export function summarizeWaystoneRun(tier, stats) {
  const clampedTier = Math.max(1, Math.min(16, Math.trunc(Number(tier) || 1)));
  let itemQuantity = 0;
  let itemRarity = 0;
  let packSize = 0;
  let magicPacks = 0;
  let rarePacks = 0;
  let waystoneChance = 0;
  let monsterPotency = 0;

  if (Array.isArray(stats)) {
    for (let i = 0; i < stats.length; i++) {
      const entry = stats[i];
      if (!entry) continue;
      const stat = Array.isArray(entry) ? String(entry[0] || '') : String(entry.stat || entry.id || '');
      const val = Number(Array.isArray(entry) ? entry[1] : entry.value) || 0;
      if (!stat || !Number.isFinite(val)) continue;
      if (stat.startsWith('map_item_drop_quantity_+%')) itemQuantity += val;
      else if (stat.startsWith('map_item_drop_rarity_+%')) itemRarity += val;
      else if (stat.startsWith('map_pack_size_+%')) packSize += val;
      else if (stat.startsWith('map_number_of_magic_and_rare_packs_+%')) {
        magicPacks += val;
        rarePacks += val;
      } else if (stat.startsWith('map_number_of_magic_packs_+%')) magicPacks += val;
      else if (stat.startsWith('map_number_of_rare_packs_+%')) rarePacks += val;
      else if (stat.startsWith('map_map_item_drop_chance_+%')) waystoneChance += val;
      else if (stat.startsWith('map_monster_potency_+%')) monsterPotency += val;
    }
  }
  return {
    tier: clampedTier,
    areaLevel: 64 + clampedTier,
    itemQuantity,
    itemRarity,
    packSize,
    magicPacks,
    rarePacks,
    waystoneChance,
    monsterPotency,
  };
}
const PRELOAD_NOISE_MAP_CAP = 2048;
const PRELOAD_PROP_EXCLUSION_RX =
  /(?:^|\/)(?:NPCs?|Props?|Doodads?|Decals?|Effects?|Audio|Particles?|Waypoints?|Checkpoints?|Stairs?|Lifts?|Elevators?|Spawners?)\/|Zana|BurningMonolith.*(?:Lift|Stair|Door)/i;

let _preloadZoneCount = 0;
const _preloadPathZoneFreq = new Map();
const _preloadZonesCounted = new Set();

export function recordAreaPreloadPaths(paths, zoneKey = 0) {
  if (!Array.isArray(paths) || paths.length === 0) return;
  if (zoneKey) {
    if (_preloadZonesCounted.has(zoneKey)) return;
    if (_preloadZonesCounted.size >= 256) _preloadZonesCounted.clear();
    _preloadZonesCounted.add(zoneKey);
  }
  _preloadZoneCount++;
  const seenInZone = new Set();
  for (let i = 0; i < paths.length; i++) {
    const raw = String(paths[i] || '')
      .trim()
      .toLowerCase();
    if (!raw || seenInZone.has(raw)) continue;
    seenInZone.add(raw);
    if (_preloadPathZoneFreq.size >= PRELOAD_NOISE_MAP_CAP && !_preloadPathZoneFreq.has(raw)) continue;
    _preloadPathZoneFreq.set(raw, (_preloadPathZoneFreq.get(raw) || 0) + 1);
  }
}

export function isCommonPreloadNoise(path) {
  if (_preloadZoneCount < PRELOAD_NOISE_WARMUP_ZONES) return false;
  const key = String(path || '')
    .trim()
    .toLowerCase();
  if (!key) return false;
  const hits = _preloadPathZoneFreq.get(key) || 0;
  return hits / _preloadZoneCount >= PRELOAD_NOISE_THRESHOLD;
}

export function resetPreloadNoiseTracker() {
  _preloadZoneCount = 0;
  _preloadPathZoneFreq.clear();
  _preloadZonesCounted.clear();
}

export const PRELOAD_RULES = [
  {
    id: 'NamelessSeer',
    label: 'Nameless Seer',
    severity: 'HIGH',
    tone: 'gold',
    re: /NamelessSeer|TheSeer/i,
    color: PALETTE.gold,
  },
  {
    id: 'RogueExile',
    label: 'Rogue Exile',
    severity: 'WARN',
    tone: 'warn',
    re: /Monsters\/Exiles\/|RogueExile/i,
    color: PALETTE.amber,
  },
  {
    id: 'UniqueStrongbox',
    label: 'Unique Strongbox',
    severity: 'HIGH',
    tone: 'gold',
    re: /StrongBoxes\/.*Unique|StrongboxUnique/i,
    color: PALETTE.gold,
  },
  {
    id: 'EssenceHorror',
    label: 'Essence Horror',
    severity: 'WARN',
    tone: 'err',
    re: /Essence.*(Horror|Hysteria|Delirium|Insanity)/i,
    color: PALETTE.crimson,
  },
  {
    id: 'ConquerorStronghold',
    label: 'Conquerors Stronghold / Cache',
    severity: 'HIGH',
    tone: 'gold',
    re: /Conqueror(?:Stronghold|Siege|SupplyCache|Fortification)/i,
    color: PALETTE.gold,
  },
  {
    id: 'CitadelClue',
    label: 'Citadel / Pinnacle',
    severity: 'INFO',
    tone: 'ok',
    re: /Pinnacle|IronCitadel|CopperCitadel|StoneCitadel|DarkDomain|VaalTemple/i,
    color: PALETTE.emerald,
  },
  {
    id: 'RuneshapeMonolith',
    label: 'Runeshape Monolith',
    severity: 'HIGH',
    tone: 'gold',
    re: /RuneStation|Runeshape|RuneRock|Expedition2\/Expedition2Encounter|Expedition2Runeshape/i,
    color: PALETTE.gold,
  },
  {
    id: 'AzmeriSpiritHigh',
    label: 'Azmeri Spirit (S/A-Tier)',
    severity: 'HIGH',
    tone: 'cyan',
    re: /(?:TormentedSpiritofthe|Azmeri(?:Spirit|Wisp)[^/\\]*?)(?:Rabbit|Fox|Cat|Owl|Stag)/i,
    color: PALETTE.cyan,
  },
  {
    id: 'AbyssalDepths',
    label: 'Abyssal Depths / Lightless Well',
    severity: 'WARN',
    tone: 'violet',
    re: /AbyssDepths|AbyssLightlessWell|DarkDomain/i,
    color: PALETTE.violet,
  },
];

export const BOSS_ENCOUNTER_CATALOG = [
  {
    id: 'arbiter_ash',
    name: 'The Arbiter of Ash',
    zoneRe: /Pinnacle|BurningMonolith|Arbiter/i,
    entityRe: /ArbiterOfAsh|PinnacleBoss/i,
    tier: 'Pinnacle',
    danger: 'EXTREME',
    telegraphs: 'Flame corridor waves (hide in safe gaps), Fireball nova, Falling meteor slam.',
  },
  {
    id: 'atziri',
    name: 'Atziri, Queen of the Vaal',
    zoneRe: /VaalTemple|Atziri|TempleOfAtzoatl|IncursionBoss/i,
    entityRe: /Atziri|VaalQueen|TemplePinnacleBoss/i,
    tier: 'Vaal Temple Pinnacle',
    danger: 'EXTREME',
    telegraphs: 'Double Flameblast rings, Storm Call grid, Split-phase mirror reflect clone (avoid mirror!).',
  },
  {
    id: 'vessel_of_kulemak',
    name: 'Vessel of Kulemak',
    zoneRe: /Abyss_Boss2|DarkDomain|Kulemak/i,
    entityRe: /VesselOfKulemak|Kulemak|Abyss_?Boss2|DarkDomainBoss/i,
    tier: 'Abyss Pinnacle (Dark Domain)',
    danger: 'EXTREME',
    telegraphs: 'Abyssal fissure slam cones, bone-spire nova, dark void-beam sweep (dodge behind boss).',
  },
  {
    id: 'kosis',
    name: 'Kosis, The Revelation',
    zoneRe: /Simulacrum|DeliriumArena/i,
    entityRe: /Kosis|DeliriumDemonBossFinal|DeliriumBoss1/i,
    tier: 'Delirium Simulacrum Pinnacle',
    danger: 'EXTREME',
    telegraphs: 'Jumping chaos slam + expanding black orbs (trigger early), sweeping void beam.',
  },
  {
    id: 'omniphobia',
    name: 'Omniphobia, Fear Manifest',
    zoneRe: /Simulacrum|DeliriumArena/i,
    entityRe: /Omniphobia|DeliriumDemonBossPhysical|DeliriumBoss2/i,
    tier: 'Delirium Simulacrum',
    danger: 'HIGH',
    telegraphs: 'Leap slam shockwave, directional bone-spear volley, enrage lunge cleave.',
  },
  {
    id: 'conqueror_stronghold',
    name: 'Conquerors Stronghold Warlord',
    zoneRe: /ConquerorStronghold|Conquerors.*Siege|Stronghold_/i,
    entityRe: /Conqueror.*Boss|StrongholdWarlord|SiegeCommander|IronBaron/i,
    tier: 'Conquerors 1.0 Stronghold',
    danger: 'HIGH',
    telegraphs: 'Siege artillery barrage markers, fortified shield charge, banner buff aura (kill banners first).',
  },
  {
    id: 'xesht',
    name: 'Xesht, We That Are One',
    zoneRe: /TwistedDomain|BreachDomain/i,
    entityRe: /Xesht|ItThatReturned|BreachOverseerBoss|AtlasBosses\/BreachBoss/i,
    tier: 'Breach Pinnacle',
    danger: 'EXTREME',
    telegraphs: 'Giant hand slam (dodge-roll perpendicular), rotating purple beam sweep, grasping hands.',
  },
  {
    id: 'king_mists',
    name: 'The King in the Mists',
    zoneRe: /CruxOfNothingness|RitualPinnacle/i,
    entityRe: /KingInTheMists|ForestBoss/i,
    tier: 'Ritual Pinnacle',
    danger: 'HIGH',
    telegraphs: 'Purple/Red ritual debuff (move vs stand still rule), maze phase totem path.',
  },
  {
    id: 'olroth',
    name: 'Olroth, Origin of the Fall',
    zoneRe: /Expedition.*Logbook|ExpeditionLeagueBoss|ExpeditionSubArea_Olroth/i,
    entityRe: /LeagueExpeditionNew\/Olroth|\/Olroth\/Olroth|\bOlroth\b/i,
    tier: 'Expedition Pinnacle',
    danger: 'HIGH',
    telegraphs: 'Runic sword sweep + shockwave cones; break ward crystals quickly.',
  },
  {
    id: 'azmadi',
    name: 'Azmadi, the Faridun Prince',
    zoneRe: /Interlude_Faridun|G_Int2/i,
    entityRe: /FaridunOlroth|Azmadi/i,
    tier: 'Interlude Boss',
    danger: 'HIGH',
    telegraphs: '75% Clone Split + Empowered Repeat Throw; 60% Many-Sided Strike (Omnislash).',
  },
  {
    id: 'zarokh',
    name: 'Zarokh, the Temporal',
    zoneRe: /Sanctum_4|Sekhema.*Floor4/i,
    entityRe: /Zarokh|TemporalBoss/i,
    tier: 'Sekhema Pinnacle',
    danger: 'EXTREME',
    telegraphs: 'Time-stop hourglass collection phase (MUST pick up orbs), sweeping time beams, lightning traps.',
  },
  {
    id: 'trialmaster',
    name: 'The Trialmaster',
    zoneRe: /Ultimatum.*Boss|ChaosTrialBoss|TrialOfChaos/i,
    entityRe: /Trialmaster/i,
    tier: 'Ultimatum Pinnacle',
    danger: 'EXTREME',
    telegraphs: 'Time-stop Tether + Blood arena slam, rotating chaos blades, Ruin stacks.',
  },
  {
    id: 'geonor',
    name: 'Count Geonor (The Putrid Wolf)',
    zoneRe: /OghamManor|IronCitadel/i,
    entityRe: /CountGeonor|PutridWolf/i,
    tier: 'Citadel / Act 1',
    danger: 'HIGH',
    telegraphs: 'Mist wolf charges (listen & dodge-roll at bark), ice pillar shatter lines.',
  },
  {
    id: 'jamanra',
    name: 'Jamanra, the Abomination',
    zoneRe: /Dreadnought|CopperCitadel/i,
    entityRe: /Jamanra/i,
    tier: 'Citadel / Act 2',
    danger: 'HIGH',
    telegraphs: 'Sandstorm shield phase (stand inside Asala dome), Twin Thunder Pillars, Sword cleave.',
  },
  {
    id: 'doryani',
    name: 'Doryani, Royal Thaumaturge',
    zoneRe: /BlackChambers|StoneCitadel/i,
    entityRe: /Doryani/i,
    tier: 'Citadel / Act 3',
    danger: 'HIGH',
    telegraphs: 'Rotating laser cruciform, mechanical detonate slam, blood orb beams.',
  },
  {
    id: 'napuatzi',
    name: 'Viper Napuatzi',
    zoneRe: /Utzaal|Viper/i,
    entityRe: /Napuatzi/i,
    tier: 'Map / Act 3',
    danger: 'HIGH',
    telegraphs: 'Shrinking spear soldier arena, chaos volley waves (roll out of gap openings).',
  },
  {
    id: 'tavakai',
    name: 'Tavakai, the Chieftain',
    zoneRe: /g4_11_2|Ngakanu|Tavakai/i,
    entityRe: /Tavakai|KaruiChieftain/i,
    tier: 'Act 4 / Endgame Boss',
    danger: 'HIGH',
    telegraphs: 'Volcanic fissure slam chains, ancestral totem barrage, sweeping cleave lunge.',
  },
  {
    id: 'the_prisoner',
    name: 'The Prisoner',
    zoneRe: /g4_5_2|SolitaryConfinement|Prisoner/i,
    entityRe: /ThePrisoner|SolitaryBoss/i,
    tier: 'Act 4 / Map Boss',
    danger: 'HIGH',
    telegraphs: 'Ballista bolt salvos (use pillars for LoS), chained anchor sweep, slam shockwave.',
  },
];

const acc = new Map();
let areaGen = 0;
let areaFullScanned = false;
let areaFullRows = [];
let areaPreloadHits = [];
let lastPollAt = 0;
let objs = [];
let objDone = {};
let objSrc = 'idle';
let rareSeen = 0;
let serverIconCount = 0;
let preloadAlerts = [];
let preloadStatus = 'idle';
let preloadScanCount = 0;
let activeBossMatches = [];
let activeDbBossNames = [];
let _areaSub = null;
let _hudShowBanner = true;
let _hudShowZoneSummary = false;
let _settingsLoadedFor = null;
let _bossSearchQuery = '';
let _bossDangerFilter = 'ALL';
const _seenPreloadToasts = new Set();
let _pollVersion = 0;
let _objSortKey = '';
let _objSortRows = [];
let _instCacheKey = '';
let _instCacheRows = [];
let _instSortKey = '';
let _instSortRows = [];
let _bossFilterCacheKey = '';
let _bossFilterCacheRows = [];
let _bossSortCacheKey = '';
let _bossSortCacheRows = [];
let _preloadSortKey = '';
let _preloadSortRows = [];
let _zoneHudCacheKey = '';
let _zoneHudCache = null;

function isMechObjectiveDone(mech) {
  const mapped = MECH_TO_OBJ[mech];
  if (!mapped) return false;
  if (Array.isArray(mapped)) {
    for (let i = 0; i < mapped.length; i++) {
      if (objDone[mapped[i]] === 1) return true;
    }
    return false;
  }
  return objDone[mapped] === 1;
}

function getPoe2() {
  return POE2Cache.getRawPOE2() || cachedPoe2;
}

function getCurrentPlayerKey() {
  try {
    const p = POE2Cache.getLocalPlayer();
    return Settings.getValidPlayerName(p);
  } catch (_) {
    return null;
  }
}

function syncSettingsIfNeeded() {
  const playerKey = getCurrentPlayerKey();
  if (!playerKey || _settingsLoadedFor === playerKey) return;
  try {
    const loaded = Settings.get(PLUGIN_NAME, DEFAULT_SETTINGS);
    if (loaded && typeof loaded === 'object') {
      _hudShowBanner = loaded.hudShowBanner !== false;
      _hudShowZoneSummary = loaded.hudShowZoneSummary === true;
    }
    _settingsLoadedFor = playerKey;
  } catch (_) {}
}

function setHudShowBanner(enabled) {
  _hudShowBanner = !!enabled;
  try {
    Settings.set(PLUGIN_NAME, 'hudShowBanner', _hudShowBanner);
  } catch (_) {}
}

function setHudShowZoneSummary(enabled) {
  _hudShowZoneSummary = !!enabled;
  try {
    Settings.set(PLUGIN_NAME, 'hudShowZoneSummary', _hudShowZoneSummary);
  } catch (_) {}
}

function copyTextSafe(text, label = 'Copied') {
  try {
    if (typeof ImGui !== 'undefined' && typeof ImGui.setClipboardText === 'function') {
      ImGui.setClipboardText(String(text || ''));
      pushToast(label, String(text || '').slice(0, 72), 'gold', 2.2);
      return true;
    }
  } catch (_) {}
  return false;
}

function resolveObjectiveName(c, fallbackIdx) {
  if (c && typeof c.id === 'string' && c.id.trim()) return c.id.trim();
  if (c && typeof c.name === 'string' && c.name.trim()) return c.name.trim();
  if (Number.isInteger(fallbackIdx) && fallbackIdx >= 0 && fallbackIdx < OBJ_NAMES.length) {
    return OBJ_NAMES[fallbackIdx];
  }
  return `Obj_${fallbackIdx}`;
}

function normalizeMapContentType(rawType) {
  if (typeof rawType !== 'string') return null;
  const compact = rawType.trim().toLowerCase().replace(_RX_H0, '');
  if (!compact) return null;
  if (Object.prototype.hasOwnProperty.call(MAP_CONTENT_TYPE_CANONICAL, compact)) {
    return MAP_CONTENT_TYPE_CANONICAL[compact];
  }
  return rawType.trim();
}

function mechOf(e) {
  if (!e) return null;
  const nm = e.name || '';
  const bp = e.baseEntityPath || e.path || '';
  const fromType = normalizeMapContentType(e.type);
  if (fromType) {
    if (fromType !== 'MapBoss' && fromType !== 'RogueExile' && (_RX_H1.test(bp) || _RX_H1.test(nm))) {
      return null;
    }
    return fromType;
  }
  if (NOISE.test(nm) || NOISE.test(bp)) return null;
  for (let i = 0; i < MARKERS.length; i++) {
    const t = MARKERS[i][2] === 'base' ? bp || nm : nm || bp;
    if (MARKERS[i][1].test(t)) return MARKERS[i][0];
  }
  return null;
}

function keyFor(mech, gx, gy) {
  return `${mech}@${Math.round(gx / BUCKET)},${Math.round(gy / BUCKET)}`;
}

const MOVING_MECHS = new Set(['MapBoss', 'RogueExile']);
export function accKeyFor(mech, e, gx, gy) {
  const id = Number(e?.id) || 0;
  if (id > 0 && (MOVING_MECHS.has(mech) || e.entityType === 'Monster' || e.isMonster === true)) {
    return `${mech}#${id >>> 0}`;
  }
  return keyFor(mech, gx, gy);
}

let _areaDiscoveryAttempts = 0;
let _areaDiscoveryNextRetryAt = 0;
let _bannerCacheDirty = true;
let _bannerCacheRows = [];
let _bannerCacheMaxW = 262;

const _liveEntityAddrs = new Set();
const _bossPoolBuf = [];
let _nativeMapInfoAt = 0;
let _nativeMapHookActive = false;
let _nativeMapMarkersQueuedPrev = 0;
const NATIVE_MAP_GRID_TO_WORLD = 10.87;

const NATIVE_MECH_ICON_IDS = Object.freeze({
  Boss: 631,
  MapBoss: 631,
  RogueExile: 631,
  Shrine: 779,
  Abyss: 891,
  Azmeri: 837,
  Wisp: 837,
  Waypoint: 10,
  Exit: 19,
  Transition: 19,
  Breach: 779,
  Ritual: 779,
  Expedition: 779,
  Strongbox: 779,
  Essence: 779,
  Delirium: 779,
  Monolith: 779,
  Incursion: 631,
});

const NATIVE_MECH_PRIORITY = Object.freeze({
  Boss: 5,
  MapBoss: 5,
  RogueExile: 5,
  Incursion: 5,
  Expedition: 5,
  Monolith: 5,
  Breach: 4,
  Ritual: 4,
  Abyss: 4,
  Delirium: 4,
  Azmeri: 4,
  Essence: 4,
  Strongbox: 4,
  Shrine: 4,
});

export function resolveNativeMapIconId(mech) {
  const key = String(mech || '').trim();
  if (!key) return 0;
  if (Object.prototype.hasOwnProperty.call(NATIVE_MECH_ICON_IDS, key)) {
    return NATIVE_MECH_ICON_IDS[key];
  }
  const lo = key.toLowerCase();
  if (lo.includes('boss') || lo.includes('exile') || lo.includes('incursion') || lo.includes('temple')) return 631;
  if (lo.includes('abyss')) return 891;
  if (lo.includes('wisp') || lo.includes('azmeri')) return 837;
  if (lo.includes('waypoint')) return 10;
  if (lo.includes('exit') || lo.includes('transition')) return 19;
  return 779;
}

const _nativeMarkerUsedKeys = new Set();
let _nmQueued = 0;
let _nmBestFound = false;
let _nmBestPrio = -1;
let _nmBestWx = 0;
let _nmBestWy = 0;
let _nmBestIcon = 0;

function _queueNativeMarkerRecord(rawApi, r, liveSet, usedKeys) {
  if (!r || r.complete === 1 || isMechObjectiveDone(r.mech)) return;
  const wx = Number.isFinite(r.worldX) ? r.worldX : Number(r.gridX) * NATIVE_MAP_GRID_TO_WORLD;
  const wy = Number.isFinite(r.worldY) ? r.worldY : Number(r.gridY) * NATIVE_MAP_GRID_TO_WORLD;
  if (!Number.isFinite(wx) || !Number.isFinite(wy) || (wx === 0 && wy === 0)) return;
  const iconId = resolveNativeMapIconId(r.mech);
  if (iconId <= 0) return;

  if (isUserPtr(r.address) && liveSet.has(r.address) && !usedKeys.has(r.address)) {
    usedKeys.add(r.address);
    if (_nmQueued === 0 && typeof rawApi.clearMapMarkers === 'function') {
      try {
        rawApi.clearMapMarkers();
      } catch (_) {}
    }
    try {
      if (rawApi.queueMapMarker(r.address, Math.trunc(wx), Math.trunc(wy), 0, iconId, 0)) {
        _nmQueued++;
      }
    } catch (_) {}
  } else {
    const prio = NATIVE_MECH_PRIORITY[r.mech] || 3;
    if (prio > _nmBestPrio) {
      _nmBestPrio = prio;
      _nmBestFound = true;
      _nmBestWx = wx;
      _nmBestWy = wy;
      _nmBestIcon = iconId;
    }
  }
}

export function syncNativeMapContentMarkers(rawApi, player, opts = null) {
  if (!rawApi || typeof rawApi.getNativeMapInfo !== 'function' || typeof rawApi.queueMapMarker !== 'function') {
    return 0;
  }
  const now = Number.isFinite(opts?.now) ? opts.now : Date.now();
  if (opts?.forceCheck || _nativeMapInfoAt === 0 || now < _nativeMapInfoAt || now - _nativeMapInfoAt >= 2000) {
    _nativeMapInfoAt = now;
    try {
      const info = rawApi.getNativeMapInfo();
      _nativeMapHookActive = Boolean(info && info.hookActive === true);
    } catch (_) {
      _nativeMapHookActive = false;
    }
  }
  if (!_nativeMapHookActive) return 0;

  const records = Array.isArray(opts?.records) ? opts.records : null;
  const liveSet = opts?.liveAddrs instanceof Set ? opts.liveAddrs : _liveEntityAddrs;
  const usedKeys = _nativeMarkerUsedKeys;
  usedKeys.clear();
  _nmQueued = 0;
  _nmBestFound = false;
  _nmBestPrio = -1;
  if (records) {
    for (let i = 0; i < records.length; i++) _queueNativeMarkerRecord(rawApi, records[i], liveSet, usedKeys);
  } else {
    for (const r of acc.values()) _queueNativeMarkerRecord(rawApi, r, liveSet, usedKeys);
  }
  let queued = _nmQueued;

  if (_nmBestFound && player && isUserPtr(player.address) && !usedKeys.has(player.address)) {
    if (queued === 0 && typeof rawApi.clearMapMarkers === 'function') {
      try {
        rawApi.clearMapMarkers();
      } catch (_) {}
    }
    try {
      if (rawApi.queueMapMarker(player.address, Math.trunc(_nmBestWx), Math.trunc(_nmBestWy), 0, _nmBestIcon, 0)) {
        queued++;
      }
    } catch (_) {}
  }
  usedKeys.clear();

  if (queued === 0 && _nativeMapMarkersQueuedPrev > 0 && typeof rawApi.clearMapMarkers === 'function') {
    try {
      rawApi.clearMapMarkers();
    } catch (_) {}
  }
  _nativeMapMarkersQueuedPrev = queued;
  return queued;
}

const INSTANCE_STASH_CAP = 4;
const _instanceStash = new Map();

function stashInstanceState(gen) {
  if (!gen || (acc.size === 0 && rareSeen === 0)) return;
  const recs = [];
  acc.forEach((r) => recs.push({ ...r, address: 0 }));
  _instanceStash.delete(gen);
  _instanceStash.set(gen, { acc: recs, rareSeen, toasts: Array.from(_seenPreloadToasts) });
  while (_instanceStash.size > INSTANCE_STASH_CAP) _instanceStash.delete(_instanceStash.keys().next().value);
}

function restoreInstanceState(gen) {
  const snap = gen ? _instanceStash.get(gen) : null;
  if (!snap) return false;
  for (let i = 0; i < snap.acc.length; i++) acc.set(snap.acc[i].key, { ...snap.acc[i] });
  rareSeen = snap.rareSeen || 0;
  for (let i = 0; i < snap.toasts.length; i++) _seenPreloadToasts.add(snap.toasts[i]);
  return true;
}

export function clearInstanceStash() {
  _instanceStash.clear();
}

function resetAllState(newGen = 0) {
  if (areaGen && newGen !== areaGen) stashInstanceState(areaGen);
  if (!newGen) _instanceStash.clear();
  acc.clear();
  _liveEntityAddrs.clear();
  _nativeMapInfoAt = 0;
  _nativeMapHookActive = false;
  _nativeMapMarkersQueuedPrev = 0;
  areaGen = newGen;
  areaFullScanned = false;
  _areaDiscoveryAttempts = 0;
  _areaDiscoveryNextRetryAt = 0;
  areaFullRows = [];
  areaPreloadHits = [];
  lastPollAt = 0;
  objs = [];
  objDone = {};
  objSrc = 'idle';
  rareSeen = 0;
  serverIconCount = 0;
  preloadAlerts = [];
  preloadStatus = 'idle';
  preloadScanCount = 0;
  activeBossMatches = [];
  activeDbBossNames = [];
  _seenPreloadToasts.clear();
  _bannerCacheDirty = true;
  _bannerCacheRows = [];
  _bannerCacheMaxW = 262;
  _pollVersion++;
  _objSortKey = '';
  _objSortRows = [];
  _instCacheKey = '';
  _instCacheRows = [];
  _instSortKey = '';
  _instSortRows = [];
  _preloadSortKey = '';
  _preloadSortRows = [];
  _zoneHudCacheKey = '';
  _zoneHudCache = null;
  if (newGen) restoreInstanceState(newGen);
}

onSessionReset(() => {
  resetAllState(0);
  resetPreloadNoiseTracker();
  _settingsLoadedFor = null;
});

function ensureAreaSub() {
  if (_areaSub) return;
  if (typeof POE2Cache.onAreaChange === 'function') {
    _areaSub = POE2Cache.onAreaChange(() => {
      lastPollAt = 0;
      _nativeMapInfoAt = 0;
      _liveEntityAddrs.clear();
      _bossPoolBuf.length = 0;
    });
  }
}

function syncCurrentArea() {
  ensureAreaSub();
  syncSettingsIfNeeded();
  let info;
  try {
    info = POE2Cache.getAreaInfo();
  } catch (_) {
    return null;
  }
  const ai = Number(info?.areaInstance || 0);
  if (!ai) return null;
  if (info?.isLoaded === false) return null;
  if (ai !== areaGen) {
    resetAllState(ai);
  }
  return info;
}

function makeABGR(rgba) {
  return colorToU32(rgba[0] ?? 1, rgba[1] ?? 1, rgba[2] ?? 1, rgba[3] ?? 1);
}

function readEntityCompletion(addr, mech) {
  if (!addr || !isUserPtr(addr)) return null;
  const api = getPoe2();
  if (!api || !isInGameMemorySafe(api)) return null;
  try {
    if (typeof api.isObjectiveDone === 'function' && api.isObjectiveDone(addr)) return 1;
    if (typeof api.minimapIconDone === 'function' && api.minimapIconDone(addr)) return 1;
  } catch (_) {}

  try {
    const mmComp = getComponent(api, addr, 'MinimapIcon');
    if (mmComp && isUserPtr(mmComp)) {
      const done = ru32(api, mmComp + OFFSETS.ENTITY.MinimapIconCompleted);
      if (done === 1) return 1;
      if (done === 0) return 0;
    }
  } catch (_) {}

  return mech === 'Brequel' || mech === 'Conquerors' ? 0 : null;
}

function matchPreloadPath(path, seenIds, out) {
  if (!path) return;
  if (isCommonPreloadNoise(path)) return;
  const isPropNoise = PRELOAD_PROP_EXCLUSION_RX.test(path);
  for (let r = 0; r < PRELOAD_RULES.length; r++) {
    const rule = PRELOAD_RULES[r];
    if (seenIds.has(rule.id)) continue;
    if (
      isPropNoise &&
      rule.id !== 'NamelessSeer' &&
      rule.id !== 'UniqueStrongbox' &&
      rule.id !== 'RuneshapeMonolith' &&
      rule.id !== 'AbyssalDepths'
    ) {
      continue;
    }
    if (rule.re.test(path)) {
      seenIds.add(rule.id);
      out.push({
        id: rule.id,
        label: rule.label,
        severity: rule.severity,
        tone: rule.tone,
        path,
        color: rule.color,
      });
      if (
        (rule.id === 'NamelessSeer' ||
          rule.id === 'RogueExile' ||
          rule.id === 'UniqueStrongbox' ||
          rule.id === 'ConquerorStronghold' ||
          rule.id === 'RuneshapeMonolith' ||
          rule.id === 'AzmeriSpiritHigh') &&
        !_seenPreloadToasts.has(rule.id)
      ) {
        _seenPreloadToasts.add(rule.id);
        pushToast(`PreloadAlert: ${rule.label}`, path, rule.tone, 5.0);
      }
    }
  }
}

function scanMapContentFullOnce(api) {
  areaFullRows = [];
  if (typeof api.getMapContentFull !== 'function') return;
  try {
    const full = api.getMapContentFull();
    const rows = Array.isArray(full) ? full : full && Array.isArray(full.content) ? full.content : null;
    if (!rows || rows.length === 0) return;
    for (let i = 0; i < rows.length; i++) {
      const c = rows[i];
      if (!c) continue;
      const idx = Number.isFinite(c.index) ? c.index : Number.isFinite(c.idx) ? c.idx : i;
      const name = resolveObjectiveName(c, idx);
      areaFullRows.push({
        idx,
        name,
        displayName: typeof c.name === 'string' && c.name.trim() ? c.name.trim() : name,
        active: c.active !== false,
        hidden: !!c.hidden,
        complete: c.isCompleted ? 1 : 0,
      });
    }
  } catch (_) {}
}

function scanMapContentEntitiesOnce(api) {
  if (typeof api.getMapContent !== 'function') return;
  try {
    const list = api.getMapContent();
    if (!Array.isArray(list)) return;
    const now = Date.now();
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      if (!m) continue;
      const mech = mechOf({
        type: m.type,
        name: m.path || m.name || '',
        baseEntityPath: m.path || '',
        path: m.path || '',
      });
      if (!mech) continue;
      const gx = Number.isFinite(m.gridX) ? m.gridX : 0;
      const gy = Number.isFinite(m.gridY) ? m.gridY : 0;
      const k = accKeyFor(mech, m, gx, gy);
      if (!acc.has(k)) {
        acc.set(k, {
          key: k,
          mech,
          path: m.path || '',
          gridX: gx,
          gridY: gy,
          id: m.id || 0,
          address: Number(m.address) || 0,
          complete: 0,
          lastSeen: now,
        });
      }
    }
  } catch (_) {}
}

function scanTgtPreloadsOnce(api) {
  const seenIds = new Set();
  const hits = [];
  let scanned = 0;
  try {
    const tIdx = typeof POE2Cache.getTgtIndexForArea === 'function' ? POE2Cache.getTgtIndexForArea(api) : null;
    if (tIdx) {
      const t = tIdx.tgt;
      if (t && t.isValid && t.locations) {
        const keys = tIdx.keys;
        if (keys.length > 0) {
          const ai = POE2Cache.getAreaInfo?.();
          if (ai && !isNonMapArea(ai)) recordAreaPreloadPaths(keys, areaGen || 0);
        }
        scanned = keys.length;
        for (let i = 0; i < keys.length; i++) {
          matchPreloadPath(keys[i], seenIds, hits);
        }
      }
    }
    preloadScanCount = scanned;
    preloadStatus = scanned > 0 ? 'tgt+entities' : 'entities';
  } catch (_) {
    preloadStatus = 'entities';
  }
  areaPreloadHits = hits;
}

function runOncePerAreaDiscovery() {
  const now = Date.now();
  if (
    areaFullScanned &&
    (_areaDiscoveryNextRetryAt === 0 || (now < _areaDiscoveryNextRetryAt && _areaDiscoveryNextRetryAt - now <= 10000))
  ) {
    return;
  }
  const api = getPoe2();
  if (!api) return;
  areaFullScanned = true;
  _areaDiscoveryAttempts++;
  scanMapContentFullOnce(api);
  scanMapContentEntitiesOnce(api);
  scanTgtPreloadsOnce(api);
  const area = POE2Cache.getAreaInfo?.();
  const isTownOrHideout = Boolean(area && isNonMapArea(area));
  if (!isTownOrHideout && areaFullRows.length === 0 && preloadScanCount === 0 && _areaDiscoveryAttempts < 3) {
    _areaDiscoveryNextRetryAt = now + (_areaDiscoveryAttempts === 1 ? 2000 : 5000);
  } else {
    _areaDiscoveryNextRetryAt = 0;
  }
}

function pollMapObjectives() {
  const api = getPoe2();
  if (!api) return null;

  try {
    if (typeof api.getMapObjectives === 'function') {
      const mo = api.getMapObjectives();
      if (mo && Array.isArray(mo.content) && mo.content.length > 0) {
        objSrc = areaFullRows.length > 0 ? 'getMapObjectives+Full' : 'getMapObjectives';
        const byName = new Map();
        const out = [];
        for (let i = 0; i < mo.content.length; i++) {
          const c = mo.content[i];
          if (!c) continue;
          const idx = Number.isFinite(c.idx) ? c.idx : Number.isFinite(c.index) ? c.index : i;
          const name = resolveObjectiveName(c, idx);
          const row = {
            idx,
            name,
            displayName: typeof c.name === 'string' && c.name.trim() ? c.name.trim() : name,
            hidden: false,
            complete: c.isCompleted ? 1 : 0,
          };
          byName.set(name, row);
          out.push(row);
        }
        for (let i = 0; i < areaFullRows.length; i++) {
          const f = areaFullRows[i];
          if (byName.has(f.name)) {
            continue;
          }
          out.push({
            idx: f.idx,
            name: f.name,
            displayName: f.displayName || f.name,
            hidden: !!f.hidden,
            complete: f.complete ? 1 : 0,
          });
        }
        return out;
      }
    }
  } catch (_) {}

  if (areaFullRows.length > 0) {
    objSrc = 'getMapContentFull';
    return areaFullRows.map((r) => ({
      idx: r.idx,
      name: r.name,
      displayName: r.displayName || r.name,
      hidden: !!r.hidden,
      complete: r.complete ? 1 : 0,
    }));
  }

  return null;
}

function readServerMinimapIconCount() {
  const api = getPoe2();
  if (!api || !isInGameMemorySafe(api)) return 0;
  try {
    if (typeof api.getMinimapIcons === 'function') {
      const icons = api.getMinimapIcons();
      if (Array.isArray(icons)) return icons.length;
    }
  } catch (_) {}
  try {
    const areaInst = typeof api.getAreaInstance === 'function' ? Number(api.getAreaInstance()) : 0;
    if (!isUserPtr(areaInst)) return 0;
    const serverData = r64(api, areaInst + OFFSETS.AREA.ServerData);
    if (!isUserPtr(serverData)) return 0;
    const vecBase = serverData + OFFSETS.SERVER_DATA.MinimapIconsVec;
    const beg = r64(api, vecBase);
    const end = r64(api, vecBase + 8);
    const stride = OFFSETS.SERVER_DATA.MinimapIconStride;
    if (!isUserPtr(beg) || !isUserPtr(end) || end <= beg) return 0;
    const span = end - beg;
    if (span % stride !== 0 || span > 4096 * stride) return 0;
    return Math.min(256, Math.floor(span / stride));
  } catch (_) {
    return 0;
  }
}

function computeHpPct(e) {
  if (!e || !Number.isFinite(e.healthMax) || e.healthMax <= 0) return null;
  return Math.max(0, Math.min(100, Math.round(((e.healthCurrent || 0) / e.healthMax) * 100)));
}

function isEntityDefeated(e) {
  if (!e) return false;
  if (e.isAlive === false || e.isDead === true) return true;
  return Number.isFinite(e.healthMax) && e.healthMax > 0 && Number.isFinite(e.healthCurrent) && e.healthCurrent <= 0;
}

function isHostileBossMonsterCandidate(e) {
  if (!e || e.isLocalPlayer) return false;
  if (
    e.entityType === 'WorldItem' ||
    e.entityType === 'Item' ||
    e.entityType === 'NPC' ||
    e.entityType === 'Player' ||
    e.entityType === 'Chest'
  ) {
    return false;
  }
  if (
    e.isFriendly === true ||
    e.isAllied === true ||
    e.isMine === true ||
    e.isHostile === false ||
    e.entityType === 'MonsterFriendly' ||
    e.entitySubtype === 'MonsterFriendly' ||
    e.reaction === 1 ||
    isPassiveBoneWallEntity(e) ||
    isEncounterDaemonEntity(e)
  ) {
    return false;
  }
  return true;
}

function findMatchingLiveEntityForBoss(entities, bossName) {
  const needle = String(bossName || '')
    .trim()
    .toLowerCase();
  if (!needle) return null;
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!isHostileBossMonsterCandidate(e)) continue;
    const rn = String(e.renderName || '').toLowerCase();
    const nm = `${e.baseEntityPath || e.path || ''} ${e.name || ''}`.toLowerCase();
    if ((rn && rn.indexOf(needle) >= 0) || (nm && nm.indexOf(needle) >= 0)) {
      return e;
    }
  }
  return null;
}

export function updateBossCatalogMatches(entities, area) {
  const areaText = `${area?.areaId || ''} ${POE2Cache.getAreaDisplayName(area)}`;
  const matched = new Map();

  for (let i = 0; i < BOSS_ENCOUNTER_CATALOG.length; i++) {
    const b = BOSS_ENCOUNTER_CATALOG[i];
    if (b.zoneRe.test(areaText)) {
      matched.set(b.id, { ...b, source: 'Zone', hpPct: null });
    }
  }
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!isHostileBossMonsterCandidate(e)) continue;
    const text = `${e.baseEntityPath || e.path || ''} ${e.name || ''} ${e.renderName || ''}`;
    for (let j = 0; j < BOSS_ENCOUNTER_CATALOG.length; j++) {
      const b = BOSS_ENCOUNTER_CATALOG[j];
      if (b.entityRe.test(text)) {
        const nextSource = isEntityDefeated(e) ? 'Entity (Defeated)' : 'Entity (Live)';
        const prev = matched.get(b.id);
        if (prev && prev.source === 'Entity (Live)' && nextSource === 'Entity (Defeated)') continue;
        matched.set(b.id, {
          ...b,
          source: nextSource,
          hpPct: computeHpPct(e),
        });
      }
    }
  }

  const dbBossInfo = getMapBossInfo(area);
  const dbNames = getMapBossNames(area);
  activeDbBossNames = Array.isArray(dbNames) ? dbNames.slice() : [];
  const existingNamesLow = Array.from(matched.values()).map((m) => String(m.name || '').toLowerCase());

  for (let i = 0; i < activeDbBossNames.length; i++) {
    const bossName = activeDbBossNames[i];
    if (!bossName) continue;
    const low = bossName.toLowerCase();
    const alreadyCataloged = existingNamesLow.some((en) => en.indexOf(low) >= 0 || low.indexOf(en) >= 0);
    if (alreadyCataloged) continue;
    const liveEnt = findMatchingLiveEntityForBoss(entities, bossName);
    const tierLbl = dbBossInfo && dbBossInfo.level ? `Map Boss (L${dbBossInfo.level})` : 'Map Boss';
    matched.set(`worlddb_${i}_${low}`, {
      id: `worlddb_${i}`,
      name: bossName,
      tier: tierLbl,
      danger: 'HIGH',
      source: liveEnt
        ? isEntityDefeated(liveEnt)
          ? 'WorldAreas DB (Defeated)'
          : 'WorldAreas DB (Live)'
        : 'WorldAreas DB',
      hpPct: liveEnt ? computeHpPct(liveEnt) : null,
      telegraphs: `Verified PoE2 1.0 boss for ${dbBossInfo?.name || area?.areaId || 'active area'}.`,
    });
  }

  activeBossMatches = Array.from(matched.values());
  return activeBossMatches;
}

function propagateCompletedHiddenObjectives() {
  for (let i = 0; i < objs.length; i++) {
    const objRow = objs[i];
    if (!objRow || !objRow.hidden || objRow.complete) continue;
    let matched = 0;
    let openCount = 0;
    acc.forEach((r) => {
      if (!r) return;
      const mapped = MECH_TO_OBJ[r.mech];
      const matches =
        r.mech === objRow.name || mapped === objRow.name || (Array.isArray(mapped) && mapped.includes(objRow.name));
      if (!matches) return;
      matched++;
      if (r.complete !== 1) openCount++;
    });
    if (matched > 0 && openCount === 0) {
      objRow.complete = 1;
      objDone[objRow.name] = 1;
      for (let j = 0; j < areaFullRows.length; j++) {
        if (areaFullRows[j] && areaFullRows[j].name === objRow.name) {
          areaFullRows[j].complete = 1;
        }
      }
    }
  }
}

function scanAndMerge(area) {
  runOncePerAreaDiscovery();

  const o = pollMapObjectives();
  if (o) {
    objs = o;
    objDone = {};
    for (let i = 0; i < o.length; i++) objDone[o[i].name] = o[i].complete;
  }

  serverIconCount = readServerMinimapIconCount();

  const monsters =
    POE2Cache.getEntities({ type: 'Monster', aliveOnly: false, lightweight: true, includeBuffs: false }) || [];
  const all = POE2Cache.getEntities({ lightweight: true, includeBuffs: false, includeTileEntities: true }) || [];
  _liveEntityAddrs.clear();
  for (let i = 0; i < monsters.length; i++) {
    const addr = Number(monsters[i]?.address) || 0;
    if (isUserPtr(addr)) _liveEntityAddrs.add(addr);
  }
  for (let i = 0; i < all.length; i++) {
    const addr = Number(all[i]?.address) || 0;
    if (isUserPtr(addr)) _liveEntityAddrs.add(addr);
  }
  let bossPool = all;
  if (monsters.length > 0) {
    _bossPoolBuf.length = 0;
    for (let i = 0; i < monsters.length; i++) _bossPoolBuf.push(monsters[i]);
    for (let i = 0; i < all.length; i++) _bossPoolBuf.push(all[i]);
    bossPool = _bossPoolBuf;
  }
  updateBossCatalogMatches(bossPool, area);

  const seenPreloadIds = new Set(areaPreloadHits.map((h) => h.id));
  const mergedPreloads = areaPreloadHits.slice();
  for (let i = 0; i < bossPool.length; i++) {
    const e = bossPool[i];
    if (!e || e.entityType === 'WorldItem' || e.entityType === 'Item' || e.entityType === 'Player') continue;
    const probe = `${e.name || ''} ${e.baseEntityPath || ''} ${e.renderName || ''}`;
    matchPreloadPath(probe, seenPreloadIds, mergedPreloads);
  }
  preloadAlerts = mergedPreloads;
  _bannerCacheDirty = true;
  _pollVersion++;

  if (!bossPool.length) return;

  let rc = 0;
  const seenRareIds = new Set();
  const countRareMonster = (e) => {
    if (
      !e ||
      !(e.entityType === 'Monster' || e.isMonster) ||
      isEntityDefeated(e) ||
      e.isFriendly === true ||
      e.isAllied === true ||
      e.isMine === true ||
      e.isHostile === false ||
      e.isHiddenMonster === true ||
      e.entityType === 'MonsterFriendly' ||
      e.entitySubtype === 'MonsterFriendly' ||
      e.reaction === 1 ||
      isPassiveBoneWallEntity(e) ||
      isEncounterDaemonEntity(e)
    ) {
      return;
    }
    if (e.entitySubtype === 'MonsterRare' || e.entitySubtype === 'MonsterUnique' || (Number(e.rarity) || 0) >= 2) {
      const rid = e.id || e.address;
      if (rid) {
        if (seenRareIds.has(rid)) return;
        seenRareIds.add(rid);
      }
      rc++;
    }
  };
  for (let i = 0; i < monsters.length; i++) countRareMonster(monsters[i]);
  if (typeof SessionLedger.observeKills === 'function') {
    SessionLedger.observeKills(monsters);
    SessionLedger.observeKills(all);
  }
  if (typeof SessionLedger.observeBossKills === 'function') {
    const bossAreaId = String(area?.areaId || '');
    const bossAreaHash = Number(area?.areaInstance || area?.areaHash || 0) || 0;
    SessionLedger.observeBossKills(monsters, bossAreaId, { areaHash: bossAreaHash });
    SessionLedger.observeBossKills(all, bossAreaId, { areaHash: bossAreaHash });
  }

  const now = Date.now();
  for (let i = 0; i < all.length; i++) {
    const e = all[i];
    if (!e) continue;
    countRareMonster(e);
    const mech = mechOf(e);
    if (!mech) continue;
    const openableDone =
      e.chestIsOpened === true ||
      (e.isTargetable === false && (mech === 'Shrine' || mech === 'Essence' || mech === 'Strongbox'));
    const t = openableDone ? 1 : readEntityCompletion(Number(e.address), mech);
    if (t === null) continue;
    const gx = Number.isFinite(e.gridX) ? e.gridX : 0;
    const gy = Number.isFinite(e.gridY) ? e.gridY : 0;
    const k = accKeyFor(mech, e, gx, gy);
    let r = acc.get(k);
    if (!r) {
      r = {
        key: k,
        mech,
        path: e.baseEntityPath || e.path || e.name || '',
        gridX: gx,
        gridY: gy,
        id: e.id || 0,
        address: Number(e.address) || 0,
        complete: 0,
        lastSeen: now,
      };
      acc.set(k, r);
    }
    r.gridX = gx;
    r.gridY = gy;
    if (Number.isFinite(e.worldX) && Number.isFinite(e.worldY)) {
      r.worldX = e.worldX;
      r.worldY = e.worldY;
    }
    r.id = e.id || r.id;
    if (Number(e.address) > 0) r.address = Number(e.address);
    r.lastSeen = now;
    if (t === 1) r.complete = 1;
    else if (r.complete !== 1) r.complete = 0;
  }

  rareSeen = Math.max(rareSeen, rc);
  acc.forEach((r) => {
    if (isMechObjectiveDone(r.mech)) {
      r.complete = 1;
    }
  });
  propagateCompletedHiddenObjectives();
}

function isLoadingOrNotInGame() {
  if (POE2Cache.inLoadingTransition) return true;
  const raw = POE2Cache.getRawPOE2?.() || null;
  if (raw && !isInGameMemorySafe(raw)) return true;
  const area = POE2Cache.getAreaInfo?.();
  if (area && (area.isLoaded === false || area.isValid === false)) return true;
  return false;
}

function pollIfDue() {
  if (isLoadingOrNotInGame()) return false;
  const area = syncCurrentArea();
  if (!area || area.isLoaded === false) return false;
  const now = Date.now();
  if (lastPollAt === 0 || now < lastPollAt || now - lastPollAt >= OBJ_POLL_MS) {
    lastPollAt = now;
    try {
      scanAndMerge(area);
    } catch (e) {
      console.log(`[MAPC] scan err: ${e}`);
    }
  }
  return true;
}

function measureBannerWidth(text, minWidth = 262) {
  const raw = rawDrawText(text);
  if (typeof ImGui !== 'undefined' && typeof ImGui.calcTextSize === 'function') {
    const sz = ImGui.calcTextSize(raw);
    if (sz && Number.isFinite(sz.x)) {
      return Math.max(minWidth, Math.ceil(sz.x + 24));
    }
  }
  return Math.max(minWidth, Math.ceil(raw.length * 7.2 + 24));
}

function rebuildBannerCache() {
  const rows = [];
  let maxW = 262;
  const preloadBg = makeABGR([0.07, 0.06, 0.08, 0.88]);
  const bossBg = makeABGR([0.09, 0.06, 0.07, 0.88]);
  const bossBorder = makeABGR(PALETTE.crimson);
  const bossText = makeABGR(PALETTE.gold);
  for (let i = 0; i < preloadAlerts.length; i++) {
    const a = preloadAlerts[i];
    const txt = rawDrawText(`PRELOAD [${a.severity}]: ${a.label}`);
    const w = measureBannerWidth(txt, 262);
    if (w > maxW) maxW = w;
    const colU32 = makeABGR(a.color);
    rows.push({ txt, w, bgU32: preloadBg, borderU32: colU32, textU32: colU32 });
  }
  for (let i = 0; i < activeBossMatches.length; i++) {
    const b = activeBossMatches[i];
    const hpStr = typeof b.hpPct === 'number' ? ` (${b.hpPct}%)` : '';
    const txt = rawDrawText(`BOSS: ${b.name}${hpStr}`);
    const w = measureBannerWidth(txt, 292);
    if (w > maxW) maxW = w;
    rows.push({ txt, w, bgU32: bossBg, borderU32: bossBorder, textU32: bossText });
  }
  _bannerCacheRows = rows;
  _bannerCacheMaxW = maxW;
  _bannerCacheDirty = false;
}

const _mcP0 = { x: 0, y: 0 };
const _mcP1 = { x: 0, y: 0 };
const MC_ZONE_HUD_BG_U32 = colorToU32(0.05, 0.06, 0.09, 0.88);

function drawPreloadAndBossBanner() {
  if (!_hudShowBanner) return;
  if (!preloadAlerts.length && !activeBossMatches.length) return;
  const dl =
    typeof ImGui !== 'undefined' && typeof ImGui.getBackgroundDrawList === 'function'
      ? ImGui.getBackgroundDrawList()
      : null;
  if (!dl) return;

  if (_bannerCacheDirty) {
    rebuildBannerCache();
  }
  const rows = _bannerCacheRows;
  if (!rows.length) return;

  const totalH = rows.length * 26 - 4;
  const slot = reserveHudSlot(ImGui, 'top_left', 'map_content_banner', _bannerCacheMaxW, totalH);
  const bx = slot ? slot.x : 18;
  let y = slot ? slot.y : 116;

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    _mcP0.x = bx;
    _mcP0.y = y;
    _mcP1.x = bx + r.w;
    _mcP1.y = y + 22;
    dl.addRectFilled(_mcP0, _mcP1, r.bgU32, 4);
    dl.addRect(_mcP0, _mcP1, r.borderU32, 4, 0, 1.2);
    _mcP0.x = bx + 8;
    _mcP0.y = y + 4;
    dl.addText(r.txt, _mcP0, r.textU32);
    y += 26;
  }
}

function onTick() {
  if (isLoadingOrNotInGame()) return;
  pollIfDue();
}

export function buildZoneSummaryHudLines(area, player) {
  const areaTitle = String(area?.areaName || area?.name || area?.areaId || 'Active Zone').slice(0, 26);
  const remObjs = objs.filter((o) => o && !o.complete);
  const header = `${areaTitle} [${remObjs.length > 0 ? `${remObjs.length} LEFT` : 'CLEAR'}]`;
  let bossTag = 'NONE';
  if (activeBossMatches.length > 0) {
    const anyLive = activeBossMatches.some((b) => typeof b.hpPct === 'number' && b.hpPct > 0);
    const allDead = activeBossMatches.every((b) => String(b.source || '').includes('Defeated') || b.hpPct === 0);
    bossTag = anyLive ? 'LIVE' : allDead ? 'DEFEATED' : 'PENDING';
  } else if (activeDbBossNames.length > 0) {
    bossTag = objDone.MapBoss ? 'DEFEATED' : 'PENDING';
  }
  const killsZone = typeof SessionLedger.getKillCounts === 'function' ? SessionLedger.getKillCounts().zone : null;
  const killTag =
    killsZone && killsZone.total > 0
      ? ` | Kills: ${killsZone.total}${killsZone.rare || killsZone.unique ? ` (${killsZone.rare}R/${killsZone.unique}U)` : ''}`
      : '';
  const line1 = `Rares: ${rareSeen} | Boss: ${bossTag}${killTag}`;

  const mechCounts = new Map();
  let nearestMech = null;
  let nearestDist = Infinity;
  const hasPl = Boolean(player && Number.isFinite(player.gridX) && Number.isFinite(player.gridY));
  acc.forEach((r) => {
    if (!r || r.complete === 1 || isMechObjectiveDone(r.mech)) return;
    mechCounts.set(r.mech, (mechCounts.get(r.mech) || 0) + 1);
    if (hasPl && Number.isFinite(r.gridX) && Number.isFinite(r.gridY)) {
      const d = Math.hypot(r.gridX - player.gridX, r.gridY - player.gridY);
      if (d < nearestDist) {
        nearestDist = d;
        nearestMech = r.mech;
      }
    }
  });
  const mechParts = [];
  mechCounts.forEach((cnt, name) => {
    if (mechParts.length < 4) mechParts.push(`${name}(${cnt})`);
  });
  const line2 = mechParts.length > 0 ? `Active: ${mechParts.join(' ')}` : 'Active: None remaining';
  const line3 = nearestMech ? `Nearest: ${nearestMech} (${Math.round(nearestDist)}u)` : '';
  const lineage = lookupLineageAnomalyMap(area);
  const line4 = lineage ? `Lineage: ${lineage.gems.slice(0, 2).join(', ')}${lineage.gems.length > 2 ? ' +' : ''}` : '';
  const zg = !lineage ? getZoneGuide(area) : null;
  const line5 = zg && zg.matchedBy !== 'act' && zg.compactHint ? `Tip: ${zg.compactHint}` : '';
  const outLines = [line1, line2];
  if (line3) outLines.push(line3);
  if (line4) outLines.push(line4);
  if (line5) outLines.push(line5);
  return { header, lines: outLines, hasRemaining: remObjs.length > 0, lineage, zoneGuide: zg || null };
}

function drawZoneSummaryCornerHud(area) {
  if (!_hudShowZoneSummary) return;
  if (!area || isNonMapArea(area)) return;
  const dl =
    typeof ImGui !== 'undefined' && typeof ImGui.getBackgroundDrawList === 'function'
      ? ImGui.getBackgroundDrawList()
      : null;
  if (!dl) return;
  const pl = POE2Cache.getLocalPlayer();
  const pxBucket = pl && Number.isFinite(pl.gridX) ? Math.round(pl.gridX / BUCKET) : 'x';
  const pyBucket = pl && Number.isFinite(pl.gridY) ? Math.round(pl.gridY / BUCKET) : 'y';
  const killsZone = typeof SessionLedger.getKillCounts === 'function' ? SessionLedger.getKillCounts().zone : null;
  const zKey = `${_pollVersion}|${areaGen}|${area.areaId || area.name || ''}|${rareSeen}|${killsZone ? `${killsZone.total}/${killsZone.rare}/${killsZone.unique}` : '0'}|${pxBucket},${pyBucket}`;
  let cached = _zoneHudCacheKey === zKey ? _zoneHudCache : null;
  if (!cached) {
    const data = buildZoneSummaryHudLines(area, pl);
    let maxW = measureBannerWidth(data.header, 220);
    for (let i = 0; i < data.lines.length; i++) {
      const w = measureBannerWidth(data.lines[i], 220);
      if (w > maxW) maxW = w;
    }
    const boxH = 22 + data.lines.length * 16 + 6;
    cached = {
      header: rawDrawText(data.header),
      lines: data.lines.map((l) => rawDrawText(l)),
      hasRemaining: data.hasRemaining,
      maxW,
      boxH,
    };
    _zoneHudCacheKey = zKey;
    _zoneHudCache = cached;
  }
  const slot = reserveHudSlot(ImGui, 'top_right', 'map_content_zone_summary', cached.maxW, cached.boxH);
  const bx = slot ? slot.x : 18;
  const by = slot ? slot.y : 18;
  const border = makeABGR(cached.hasRemaining ? PALETTE.gold : PALETTE.emerald);
  const hdrCol = border;
  const txtCol = makeABGR(PALETTE.textPrimary);
  _mcP0.x = bx;
  _mcP0.y = by;
  _mcP1.x = bx + cached.maxW;
  _mcP1.y = by + cached.boxH;
  dl.addRectFilled(_mcP0, _mcP1, MC_ZONE_HUD_BG_U32, 5);
  dl.addRect(_mcP0, _mcP1, border, 5, 0, 1.2);
  _mcP0.x = bx + 8;
  _mcP0.y = by + 4;
  dl.addText(cached.header, _mcP0, hdrCol);
  for (let i = 0; i < cached.lines.length; i++) {
    _mcP0.y = by + 22 + i * 16;
    dl.addText(cached.lines[i], _mcP0, txtCol);
  }
}

function onDraw() {
  if (isLoadingOrNotInGame()) return;
  const area = POE2Cache.getAreaInfo?.();
  if (!area || area.isLoaded === false || area.isValid === false) return;
  drawPreloadAndBossBanner();
  drawZoneSummaryCornerHud(area);
  syncNativeMapContentMarkers(POE2Cache.getRawPOE2?.(), POE2Cache.getLocalPlayer?.());
}

function buildPlacedInstanceRowsCached() {
  const pl = POE2Cache.getLocalPlayer();
  const hasPl = Boolean(pl && Number.isFinite(pl.gridX) && Number.isFinite(pl.gridY));
  const pxBucket = hasPl ? Math.round(pl.gridX / 4) : 0;
  const pyBucket = hasPl ? Math.round(pl.gridY / 4) : 0;
  const key = `${_pollVersion}:${acc.size}:${hasPl ? 1 : 0}:${pxBucket}:${pyBucket}`;
  if (key === _instCacheKey) return _instCacheRows;
  const out = [];
  acc.forEach((r) => {
    const done = r.complete === 1 || isMechObjectiveDone(r.mech);
    const dist = hasPl ? Math.round(Math.hypot((r.gridX || 0) - pl.gridX, (r.gridY || 0) - pl.gridY)) : null;
    out.push({
      key: r.key,
      mech: r.mech,
      done,
      dist: dist !== null ? dist : 999999,
      distText: dist !== null ? `${dist}u` : '-',
      coords: `${Math.round(r.gridX)}, ${Math.round(r.gridY)}`,
      orderRank: MECH_ORDER.indexOf(r.mech) >= 0 ? MECH_ORDER.indexOf(r.mech) : 99,
    });
  });
  _instCacheKey = key;
  _instCacheRows = out;
  _instSortKey = '';
  return out;
}

function drawObjectivesSection() {
  const TF = ImGui.TableFlags;
  const TCF = ImGui.TableColumnFlags;
  const tblFlags =
    (TF?.Borders ?? 0) |
    (TF?.RowBg ?? 0) |
    (TF?.Resizable ?? 0) |
    (TF?.SizingStretchProp ?? 24576) |
    (TF?.NoSavedSettings ?? 16);

  withCard(ImGui, 'mc_obj_card', { title: `Objectives (${objSrc})`, tone: 'cyan' }, () => {
    if (!objs.length) {
      uiEmptyState(
        ImGui,
        'No Objectives Discovered Yet',
        'Enter an endgame map or click Rescan to inspect mechanics.',
        {
          id: 'mc_obj_empty',
          icon: 'waystone',
          height: 82,
        }
      );
      return;
    }

    withTable(ImGui, 'mc_obj_tbl', 3, tblFlags, 0, 0, () => {
      const sort = uiSortableTableHeader(
        ImGui,
        'mc_obj_sort',
        [
          { id: 'name', label: 'Objective', flags: TCF?.WidthStretch ?? 8 },
          { id: 'vis', label: 'Source', flags: TCF?.WidthFixed ?? 16, width: 84 },
          { id: 'status', label: 'Status', flags: TCF?.WidthFixed ?? 16, width: 78 },
        ],
        null,
        { defaultColIdx: 2, defaultAsc: true }
      );
      const oKey = `${_pollVersion}:${objs.length}:${sort.colIdx}:${sort.asc ? 1 : 0}`;
      if (oKey !== _objSortKey) {
        _objSortRows = sort.sort(objs, {
          name: (r) => r.displayName || r.name,
          vis: (r) => (r.hidden ? 0 : 1),
          status: (r) => (r.complete ? 1 : 0),
        });
        _objSortKey = oKey;
      }
      const sorted = _objSortRows;
      for (let i = 0; i < sorted.length; i++) {
        const o = sorted[i];
        ImGui.tableNextRow();
        ImGui.tableSetColumnIndex(0);
        ImGui.textColored(
          o.complete ? PALETTE.emerald : o.hidden ? PALETTE.violet : PALETTE.textPrimary,
          escImGui(o.displayName || o.name)
        );
        ImGui.tableSetColumnIndex(1);
        statusBadge(ImGui, o.hidden ? 'HIDDEN' : 'PANEL', o.hidden ? 'violet' : 'info');
        ImGui.tableSetColumnIndex(2);
        statusBadge(ImGui, o.complete ? 'DONE' : 'OPEN', o.complete ? 'ok' : 'warn');
      }
    });
  });
}

function drawPlacedInstancesSection() {
  const TF = ImGui.TableFlags;
  const TCF = ImGui.TableColumnFlags;
  const tblFlags =
    (TF?.Borders ?? 0) |
    (TF?.RowBg ?? 0) |
    (TF?.Resizable ?? 0) |
    (TF?.SizingStretchProp ?? 24576) |
    (TF?.NoSavedSettings ?? 16);
  const rows = buildPlacedInstanceRowsCached();

  withCard(
    ImGui,
    'mc_inst_card',
    { title: `Placed Mechanics (${rows.length}) | Server Icons (${serverIconCount})`, tone: 'gold' },
    () => {
      if (!rows.length) {
        uiEmptyState(
          ImGui,
          'No Placed Mechanics Tracked',
          'Walk or load into a map to discover Breach, Ritual, Shrine, Strongbox, Essence & Boss markers.',
          {
            id: 'mc_inst_empty',
            icon: 'ritual',
            height: 82,
          }
        );
        return;
      }

      withTable(ImGui, 'mc_inst_tbl', 4, tblFlags, 0, 0, () => {
        const sort = uiSortableTableHeader(
          ImGui,
          'mc_inst_sort',
          [
            { id: 'mech', label: 'Mechanic', flags: TCF?.WidthStretch ?? 8 },
            { id: 'status', label: 'Status', flags: TCF?.WidthFixed ?? 16, width: 74 },
            { id: 'dist', label: 'Dist', flags: TCF?.WidthFixed ?? 16, width: 64 },
            { id: 'coords', label: 'Grid', flags: TCF?.WidthFixed ?? 16, width: 88 },
          ],
          null,
          { defaultColIdx: 2, defaultAsc: true }
        );
        const iSortKey = `${_instCacheKey}:${sort.colIdx}:${sort.asc ? 1 : 0}`;
        if (iSortKey !== _instSortKey) {
          _instSortRows = sort.sort(rows, {
            mech: (r) => r.mech,
            status: (r) => (r.done ? 1 : 0),
            dist: (r) => r.dist,
            coords: (r) => r.coords,
          });
          _instSortKey = iSortKey;
        }
        const sorted = _instSortRows;
        for (let i = 0; i < sorted.length; i++) {
          const r = sorted[i];
          ImGui.tableNextRow();
          ImGui.tableSetColumnIndex(0);
          ImGui.textColored(r.done ? PALETTE.emerald : PALETTE.gold, escImGui(r.mech));
          ImGui.tableSetColumnIndex(1);
          statusBadge(ImGui, r.done ? 'DONE' : 'OPEN', r.done ? 'ok' : 'warn');
          ImGui.tableSetColumnIndex(2);
          ImGui.text(escImGui(r.distText));
          ImGui.tableSetColumnIndex(3);
          ImGui.textDisabled(escImGui(r.coords));
        }
      });
    }
  );
}

function drawContentTab() {
  const left = [];
  const seenL = {};
  let hiddenCount = 0;
  let doneCount = 0;
  for (let i = 0; i < objs.length; i++) {
    const o = objs[i];
    if (o.hidden) hiddenCount++;
    if (o.complete) doneCount++;
    else if (!seenL[o.name]) {
      seenL[o.name] = 1;
      left.push(o.displayName || o.name);
    }
  }
  acc.forEach((r) => {
    const on = MECH_TO_OBJ[r.mech];
    if (!on && r.complete !== 1 && !seenL[r.mech]) {
      seenL[r.mech] = 1;
      left.push(r.mech);
    }
  });

  uiKpiStrip(ImGui, 'mc_kpi', [
    {
      label: 'Objectives',
      value: objs.length ? `${doneCount}/${objs.length}` : '0',
      tone: objs.length && doneCount === objs.length ? 'ok' : 'gold',
      icon: 'waystone',
      ratio: objs.length ? doneCount / objs.length : 0,
      tooltip: 'Completed vs total discovered map objectives (panel + hidden).',
    },
    {
      label: 'Hidden',
      value: String(hiddenCount),
      tone: hiddenCount > 0 ? 'violet' : 'muted',
      icon: 'abyss',
      tooltip: 'Hidden mechanics revealed by getMapContentFull() that do not show on the default HUD.',
    },
    {
      label: 'Placed',
      value: String(acc.size),
      sub: `${serverIconCount} icons`,
      tone: 'cyan',
      icon: 'ritual',
      tooltip: 'Placed mechanic markers discovered from getMapContent() and live entities.',
    },
    {
      label: 'Rares Seen',
      value: String(rareSeen),
      tone: 'warn',
      icon: 'boss',
      tooltip: 'Peak Rare/Unique monsters observed in this map instance.',
    },
  ]);

  ImGui.spacing();

  withCard(ImGui, 'mc_summary_card', { title: 'Area Status', tone: left.length ? 'warn' : 'ok' }, () => {
    const haveData = objs.length > 0 || acc.size > 0;
    if (!haveData) {
      ImGui.textColored(PALETTE.textMuted, 'Reading... (not in map or awaiting stream)');
    } else {
      statusBadge(ImGui, left.length ? 'REMAINING' : 'CLEAR', left.length ? 'warn' : 'ok');
      ImGui.sameLine();
      const remTxt = left.length ? left.join(', ') : 'All known content complete';
      const remCol = left.length ? PALETTE.gold : PALETTE.emerald;
      if (typeof ImGui.pushStyleColor === 'function' && typeof ImGui.textWrapped === 'function') {
        ImGui.pushStyleColor(ImGui.Col?.Text ?? 0, remCol);
        try {
          ImGui.textWrapped(escImGui(remTxt));
        } finally {
          ImGui.popStyleColor(1);
        }
      } else {
        ImGui.textColored(remCol, escImGui(remTxt));
      }
    }
    if (activeDbBossNames.length > 0) {
      const bossTxt = `Map Boss(es): ${activeDbBossNames.join(', ')}`;
      if (typeof ImGui.pushStyleColor === 'function' && typeof ImGui.textWrapped === 'function') {
        ImGui.pushStyleColor(ImGui.Col?.Text ?? 0, PALETTE.cyan);
        try {
          ImGui.textWrapped(escImGui(bossTxt));
        } finally {
          ImGui.popStyleColor(1);
        }
      } else {
        ImGui.textColored(PALETTE.cyan, escImGui(bossTxt));
      }
    }
    const isPreviewOff = isEmbeddedWindowMode() && hasSuiteModule(PLUGIN_NAME) && !isSuiteModuleEnabled(PLUGIN_NAME);
    if (
      uiButton(ImGui, 'Rescan Area##mc_rescan', {
        variant: 'secondary',
        tone: 'cyan',
        compact: true,
        disabled: isPreviewOff,
        tooltip: isPreviewOff
          ? 'Enable Map Content & Intel above to run live area scans.'
          : 'Force a fresh scan of mechanics, objectives, and preloads for the current zone.',
      })
    ) {
      areaFullScanned = false;
      _areaDiscoveryAttempts = 0;
      _areaDiscoveryNextRetryAt = 0;
      lastPollAt = 0;
    }
    uiHelpMarker(
      ImGui,
      'Hidden map mechanics are scanned once per zone entry and merged alongside live area objectives.',
      { sameLine: true }
    );
  });

  gradientDivider(ImGui, { tone: 'gold', spacingY: 4 });
  drawObjectivesSection();
  gradientDivider(ImGui, { tone: 'gold', spacingY: 4 });
  drawPlacedInstancesSection();
}

function drawPreloadTab() {
  withCard(
    ImGui,
    'mc_preload_cfg',
    { title: `Area Preload Alerts (${preloadStatus}, ${preloadScanCount} entries)`, tone: 'gold' },
    () => {
      const hudBannerVar = getCachedMV(ImGui, 'mc_hud_banner_en', _hudShowBanner);
      if (
        uiToggle(ImGui, 'Show Auto-Sized HUD Preload & Boss Banner##mc_hb', hudBannerVar, {
          desc: 'Saved per character. Renders Nameless Seer, Rogue Exile, Stronghold & Boss banners.',
          tone: 'gold',
          fullWidth: true,
        })
      ) {
        setHudShowBanner(!!hudBannerVar.value);
      }
      const hudSumVar = getCachedMV(ImGui, 'mc_hud_zone_sum_en', _hudShowZoneSummary);
      if (
        uiToggle(ImGui, 'Show Compact Zone Summary Corner HUD (Opt-In)##mc_zs', hudSumVar, {
          desc: 'Pins a compact top-right HUD card showing Rares, Boss status, active mechanics & nearest mechanic distance.',
          tone: 'cyan',
          fullWidth: true,
        })
      ) {
        setHudShowZoneSummary(!!hudSumVar.value);
      }
    }
  );

  gradientDivider(ImGui, { tone: 'gold', spacingY: 4 });

  if (!preloadAlerts.length) {
    uiEmptyState(
      ImGui,
      'No High-Value Preload Alerts',
      'Nameless Seer, Rogue Exiles, Unique Strongboxes, Essence Horrors & Strongholds will appear here.',
      { id: 'mc_preload_empty', icon: 'star', tone: 'gold' }
    );
    return;
  }

  const TF = ImGui.TableFlags;
  const TCF = ImGui.TableColumnFlags;
  const tblFlags =
    (TF?.Borders ?? 0) |
    (TF?.RowBg ?? 0) |
    (TF?.Resizable ?? 0) |
    (TF?.SizingStretchProp ?? 24576) |
    (TF?.NoSavedSettings ?? 16);
  const compactPreload = isEmbeddedWindowMode();
  const canHover = typeof ImGui.isItemHovered === 'function';

  withTable(ImGui, 'mc_preload_tbl', 4, tblFlags, 0, 0, () => {
    const sort = uiSortableTableHeader(ImGui, 'mc_preload_sort', [
      { id: 'sev', label: 'Severity', flags: TCF?.WidthFixed ?? 16, width: 68 },
      { id: 'label', label: 'Alert', flags: TCF?.WidthFixed ?? 16, width: compactPreload ? 115 : 150 },
      { id: 'path', label: 'Matched Path', flags: TCF?.WidthStretch ?? 8 },
      { id: 'act', label: 'Copy', flags: TCF?.WidthFixed ?? 16, width: 54, sortable: false },
    ]);
    const pKey = `${_pollVersion}:${preloadAlerts.length}:${sort.colIdx}:${sort.asc ? 1 : 0}`;
    if (pKey !== _preloadSortKey) {
      _preloadSortRows = sort.sort(preloadAlerts, {
        sev: (a) => a.severity,
        label: (a) => a.label,
        path: (a) => a.path,
      });
      _preloadSortKey = pKey;
    }
    const sorted = _preloadSortRows;
    for (let i = 0; i < sorted.length; i++) {
      const a = sorted[i];
      ImGui.tableNextRow();
      ImGui.tableSetColumnIndex(0);
      statusBadge(ImGui, a.severity, a.tone || 'warn');
      ImGui.tableSetColumnIndex(1);
      ImGui.textColored(a.color || PALETTE.gold, escImGui(a.label));
      ImGui.tableSetColumnIndex(2);
      ImGui.textDisabled(escImGui(a.path));
      if (canHover && ImGui.isItemHovered()) {
        uiTooltip(ImGui, a.path);
      }
      ImGui.tableSetColumnIndex(3);
      if (uiButton(ImGui, `Copy##mc_cp_${i}`, { variant: 'ghost', tone: 'gold', compact: true, width: 46 })) {
        copyTextSafe(a.path, `Copied ${a.label}`);
      }
    }
  });
}

function matchesBossFilter(b, filterId, queryLow) {
  if (filterId === 'EXTREME' && b.danger !== 'EXTREME') return false;
  if (filterId === 'PINNACLE' && !_RX_H2.test(String(b.tier || ''))) return false;
  if (queryLow) {
    const hay = `${b.name} ${b.tier} ${b.danger} ${b.telegraphs}`.toLowerCase();
    if (!hay.includes(queryLow)) return false;
  }
  return true;
}

function drawBossCatalogTab() {
  if (!activeBossMatches.length) {
    withCard(ImGui, 'mc_boss_none', { title: 'Active Area Bosses', tone: 'muted' }, () => {
      ImGui.textColored(PALETTE.textMuted, 'No cataloged or WorldAreas DB boss detected in current area.');
    });
  } else {
    for (let i = 0; i < activeBossMatches.length; i++) {
      const b = activeBossMatches[i];
      const hpStr = typeof b.hpPct === 'number' ? ` (${b.hpPct}% HP)` : '';
      infoCard(
        ImGui,
        b.name,
        [
          ['Tier / Danger', `${b.tier} (${b.danger})`, b.danger === 'EXTREME' ? 'err' : 'gold'],
          ['Detection', `${b.source}${hpStr}`, 'cyan'],
          ['Telegraphs', b.telegraphs, 'warn'],
        ],
        { id: `mc_boss_active_${i}`, tone: b.danger === 'EXTREME' ? 'err' : 'gold' }
      );
    }
  }

  gradientDivider(ImGui, { tone: 'crimson', spacingY: 5 });

  sectionHeader(ImGui, `Boss Encounter Catalog (${BOSS_ENCOUNTER_CATALOG.length})`);
  const chipRes = uiChipGroup(ImGui, 'mc_boss_filter', BOSS_FILTER_CHIPS, _bossDangerFilter, {
    multi: false,
    tone: 'crimson',
  });
  if (chipRes.changed && typeof chipRes.selected === 'string') {
    _bossDangerFilter = chipRes.selected;
  }
  uiHelpMarker(ImGui, 'Filter boss telegraph reference by ALL, EXTREME lethal encounters, or PINNACLE bosses.', {
    sameLine: true,
  });

  const srch = uiSearchBox(
    ImGui,
    '##mc_boss_search',
    _bossSearchQuery,
    'Filter bosses by name, tier, danger, or telegraph mechanic...'
  );
  if (srch.changed) {
    _bossSearchQuery = srch.value;
  }

  const q = _bossSearchQuery.trim().toLowerCase();
  const bfKey = `${_bossDangerFilter}:${q}`;
  if (bfKey !== _bossFilterCacheKey) {
    const nextFiltered = [];
    for (let i = 0; i < BOSS_ENCOUNTER_CATALOG.length; i++) {
      const b = BOSS_ENCOUNTER_CATALOG[i];
      if (matchesBossFilter(b, _bossDangerFilter, q)) nextFiltered.push(b);
    }
    _bossFilterCacheRows = nextFiltered;
    _bossFilterCacheKey = bfKey;
    _bossSortCacheKey = '';
  }
  const filtered = _bossFilterCacheRows;

  if (!filtered.length) {
    uiEmptyState(ImGui, 'No Bosses Match Filter', 'Try switching filter chip to ALL or clearing your search query.', {
      id: 'mc_boss_empty',
      icon: 'boss',
      actionLabel: 'Reset Filter',
      onAction: () => {
        _bossDangerFilter = 'ALL';
        _bossSearchQuery = '';
      },
    });
    return;
  }

  const TF = ImGui.TableFlags;
  const TCF = ImGui.TableColumnFlags;
  const tblFlags =
    (TF?.Borders ?? 0) |
    (TF?.RowBg ?? 0) |
    (TF?.Resizable ?? 0) |
    (TF?.ScrollY ?? 33554432) |
    (TF?.SizingStretchProp ?? 24576) |
    (TF?.NoSavedSettings ?? 16);

  withTable(ImGui, 'BossCatalogTbl', 4, tblFlags, 0, 260, () => {
    if (typeof ImGui.tableSetupScrollFreeze === 'function') {
      ImGui.tableSetupScrollFreeze(0, 1);
    }
    const compactTbl = isEmbeddedWindowMode();
    const sort = uiSortableTableHeader(ImGui, 'mc_boss_tbl_sort', [
      { id: 'name', label: 'Boss', flags: TCF?.WidthFixed ?? 16, width: compactTbl ? 116 : 160 },
      { id: 'danger', label: 'Danger', flags: TCF?.WidthFixed ?? 16, width: compactTbl ? 66 : 76 },
      { id: 'tier', label: 'Tier', flags: TCF?.WidthFixed ?? 16, width: compactTbl ? 88 : 125 },
      { id: 'telegraphs', label: 'Key Telegraphs', flags: TCF?.WidthStretch ?? 8 },
    ]);
    const bsKey = `${bfKey}:${sort.colIdx}:${sort.asc ? 1 : 0}`;
    if (bsKey !== _bossSortCacheKey) {
      _bossSortCacheRows = sort.sort(filtered, {
        name: (b) => b.name,
        danger: (b) => (b.danger === 'EXTREME' ? 0 : 1),
        tier: (b) => b.tier,
        telegraphs: (b) => b.telegraphs,
      });
      _bossSortCacheKey = bsKey;
    }
    const sorted = _bossSortCacheRows;
    const canHover = typeof ImGui.isItemHovered === 'function';
    for (let i = 0; i < sorted.length; i++) {
      const b = sorted[i];
      ImGui.tableNextRow();
      ImGui.tableSetColumnIndex(0);
      ImGui.textColored(b.danger === 'EXTREME' ? PALETTE.crimson : PALETTE.gold, escImGui(b.name));
      if (canHover && ImGui.isItemHovered()) {
        uiTooltip(ImGui, `${b.name} (${b.tier})\n${b.telegraphs}`);
      }
      ImGui.tableSetColumnIndex(1);
      statusBadge(ImGui, b.danger, b.danger === 'EXTREME' ? 'err' : 'warn');
      ImGui.tableSetColumnIndex(2);
      ImGui.text(escImGui(b.tier));
      if (canHover && ImGui.isItemHovered()) {
        uiTooltip(ImGui, b.tier);
      }
      ImGui.tableSetColumnIndex(3);
      ImGui.textWrapped(escImGui(b.telegraphs));
      if (canHover && ImGui.isItemHovered()) {
        uiTooltip(ImGui, b.telegraphs);
      }
    }
  });
}

function onDrawUI() {
  if (typeof Plugins !== 'undefined' && typeof Plugins.isUiVisible === 'function' && !Plugins.isUiVisible()) return;
  syncSettingsIfNeeded();
  setStandaloneWindowHints(ImGui, {
    size: { x: 640, y: 540 },
    pos: { x: 540, y: 20 },
    cond: ImGui.Cond?.FirstUseEver ?? 4,
  });
  withTheme(ImGui, () => {
    withWindow(ImGui, 'Map Content & Intel', null, ImGui.WindowFlags.None, () => {
      if (!isEmbeddedWindowMode()) {
        gradientHeaderBar(ImGui, 'Map Content & Preload Intel', {
          tone: preloadAlerts.length ? 'gold' : 'cyan',
          badge: preloadAlerts.length ? `${preloadAlerts.length} ALERTS` : 'MONITORING',
          badgeTone: preloadAlerts.length ? 'warn' : 'ok',
        });
        const docked =
          typeof Plugins !== 'undefined' && typeof Plugins.isDocked === 'function' && Plugins.isDocked(PLUGIN_NAME);
        if (dockButton(ImGui, docked ? 'Undock' : 'Dock', docked)) {
          try {
            if (docked) Plugins.undock(PLUGIN_NAME);
            else Plugins.dock(PLUGIN_NAME);
          } catch (_) {}
        }
        gradientDivider(ImGui, { tone: 'gold', spacingY: 4 });
      }
      const tabVar = getPersistentMV(ImGui, 'mc_active_tab', 0);
      const activeIdx = segmentedTabs(
        ImGui,
        'mc_tabs',
        [
          { label: 'Content', badge: objs.length || undefined },
          { label: 'PreloadAlert', badge: preloadAlerts.length || undefined },
          { label: 'Boss Catalog', badge: activeBossMatches.length || undefined },
        ],
        tabVar,
        { tone: 'gold' }
      );
      gradientDivider(ImGui, { tone: 'gold', spacingY: 4 });
      if (activeIdx === 0) drawContentTab();
      else if (activeIdx === 1) drawPreloadTab();
      else drawBossCatalogTab();
    });
  });
}

export const mapContentPlugin = {
  onTick,
  onDraw,
  onDrawUI,
  onEnable() {
    resetAllState(0);
    _settingsLoadedFor = null;
    syncSettingsIfNeeded();
    ensureAreaSub();
    console.log('[MAPC] enabled');
  },
  onDisable() {
    if (typeof _areaSub === 'function') {
      try {
        _areaSub();
      } catch (_) {}
    } else if (_areaSub && typeof _areaSub.dispose === 'function') {
      try {
        _areaSub.dispose();
      } catch (_) {}
    }
    _areaSub = null;
    if (_nativeMapMarkersQueuedPrev > 0) {
      try {
        POE2Cache.getRawPOE2?.()?.clearMapMarkers?.();
      } catch (_) {}
    }
    resetAllState(0);
    console.log('[MAPC] disabled');
  },
  _internal: {
    resolveObjectiveName,
    mechOf,
    pollMapObjectives,
    runOncePerAreaDiscovery,
    updateBossCatalogMatches,
    setHudShowBanner,
    setHudShowZoneSummary,
    buildZoneSummaryHudLines,
    getState: () => ({
      objs: objs.slice(),
      areaFullRows: areaFullRows.slice(),
      acc: Array.from(acc.values()),
      activeBossMatches: activeBossMatches.slice(),
      activeDbBossNames: activeDbBossNames.slice(),
      hudShowBanner: _hudShowBanner,
      hudShowZoneSummary: _hudShowZoneSummary,
      bossDangerFilter: _bossDangerFilter,
    }),
    resetAllState,
  },
};

console.log('[MapContent] Plugin loaded (MEM-08 / ARCH-08 / Runic v4)');
