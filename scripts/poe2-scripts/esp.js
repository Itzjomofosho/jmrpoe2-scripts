import { POE2Cache, poe2, isEncounterDaemonEntity, isPassiveBoneWallEntity } from './poe2_cache.js';
import { Settings, coerceScalarToDefaultType } from './Settings.js';
import {
  OFFSETS,
  getGameUi,
  readStdWString,
  readEntityFacingYaw,
  readActorFreezeBuildup,
  isUserPtr,
  isInGameMemorySafe,
  readCheckpointState,
  readWorldItemMetadata,
} from './core/offsets.js';
import { isSanctumArea } from './generated/world_areas_db.js';
import {
  isEmbeddedWindowMode,
  hasSuiteModule,
  isSuiteModuleEnabled,
  onSessionReset,
} from './core/unified_menu_host.js';
import {
  PALETTE,
  escImGui,
  rawDrawText,
  getCachedMV,
  getPersistentMV,
  getEffectiveAvailWidth,
  clampWindowToViewport,
  reserveHudSlot,
  withTheme,
  withWindow,
  setStandaloneWindowHints,
  withTable,
  withCard,
  withAccordion,
  dockButton,
  statusBadge,
  uiBadge,
  uiButton,
  uiConfirmButton,
  uiToggle,
  uiToggleWithColor,
  uiColorSwatchPopover,
  uiSliderFloat,
  uiSliderInt,
  uiRangeSliderInt,
  uiSearchBox,
  uiTextInput,
  uiSparkline,
  uiKpiStrip,
  uiPresetStrip,
  uiChipGroup,
  uiExpertToggle,
  uiHelpMarker,
  uiTwoColumn,
  uiEmptyState,
  isExpertMode,
  settingsRow,
  gradientDivider,
  gradientHeaderBar,
  infoCard,
  sidebarNav,
  hudGaugeBar,
  drawDashedPolylineAA,
  drawChevrons,
  drawLinearGraduation,
  drawVectorIcon,
  drawEdgePointer,
  makeLargeMapProjector,
  lerpOklabU32,
  safeDummy,
} from './core/imgui_theme.js';
import { uiNav, uiText } from './ui_tree.js';
import { POE2_STAT_IDS } from './generated/poe2_stat_ids.js';
import {
  selectMonsterThreatBadges,
  getMonsterNotableBuffAlerts,
  lookupBossEncounter,
  classifyAzmeriSpirit,
  classifyGroundEffect,
  MONSTER_AFFIX_TIERS,
} from './core/poe2_intel_catalogs.js';
import { isSekhemaTrapHazard } from './core/sekhema_guard.js';
import { BOSS_PHASE_HP_THRESHOLDS } from './core/geometry_attack_math.js';
import { deriveMonsterAnimSpeed } from './auto_dodge_core.js';
import { matchBossArenaTiles, getAreaLandmarkBundle } from './core/tgt_radar.js';
import { resolveUniqueByArtKey } from './generated/poe2_uniques_index.js';

const _RX_H0 = /ShardPack/i;
const _RX_H1 = /DeathCrystal/i;
const _RX_H2 = /Sanctum.*Lever/i;
const _RX_H3 = /Sanctum/i;
const _RX_H4 = /Chest|Vault|Relic|Jewel/i;
const _RX_H5 = /^Sanctum/i;
const _RX_H6 = /Trial of the Sekhemas/i;
const _RX_H7 = /,/g;
const _RX_H8 = /Expedition2\/Expedition2Encounter/i;
const _RX_H9 = /BreachHive|GenesisTree|Hiveblood/i;
const _RX_H10 = /SupplyCache|SiegeCache/i;
const _RX_H11 = /Fortification/i;
const _RX_H12 = /Volatile/i;
const _RX_H13 = /CorruptedBlood/i;
const _RX_H14 = /Amanamu/i;
const _RX_H15 = /^frozen\b/;
const _RX_H16 = /Breach\/BreachObject|BreachBoxChest/i;
const _RX_H17 = /RitualRuneInteractable|RitualAltar/i;
const _RX_H18 = /ExpeditionDetonator|Expedition2Encounter|ExpeditionOlroth/i;
const _RX_H19 = /RuneStation|Runeshape|SummoningCircle/i;
const _RX_H20 = /AbyssCrack|AbyssNode|AbyssalDepths/i;
const _RX_H21 = /VaalBeacon|VaalTemplePortal|IncursionAltar/i;
const _RX_H22 = /EssenceMonolith|EssenceCrystal/i;
const _RX_H23 = /StrongBoxes\//i;
const _RX_H24 = /Metadata\/Shrines\//i;
const _RX_H25 = /Waypoints?\//i;
const _RX_H26 = /Checkpoints?\//i;
const _RX_H27 = /AreaTransition/i;
const _RX_H28 = /MapBoss|RogueExile/i;
const _RX_H29 = /(?:^|\/)Monsters\//i;

const PLUGIN_NAME = 'esp';

const actionNameCache = new Map();

function getCachedActionName(typeId) {
  const n = Number(typeId);
  if (!Number.isInteger(n) || n <= 0 || n > 0xffff) return null;
  let name = actionNameCache.get(n);
  if (name === undefined) {
    const api = typeof POE2Cache.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() || poe2 : poe2;
    if (!isInGameMemorySafe(api) || typeof api?.getActionTypeName !== 'function') return null;
    name = api.getActionTypeName(n) || null;
    if (actionNameCache.size > 512) actionNameCache.clear();
    actionNameCache.set(n, name);
  }
  return name;
}

const GRID_TO_WORLD_RATIO = 250.0 / 23.0;

const RENDER = {
  NONE: 0,
  CIRCLE_2D: 1,
  CIRCLE_3D: 2,
  CIRCLE_3D_FILLED: 3,
  BOX_3D: 4,
  BOX_2D: 5,
  DOT: 6,
  HP_BAR_ONLY: 7,
};

const RENDER_NAMES = [
  'None',
  'Circle (2D)',
  'Circle (3D)',
  'Circle (3D Filled)',
  'Box (3D)',
  'Box (2D)',
  'Dot',
  'HP Bar Only',
];

const CATEGORIES = {
  effects: { label: 'Effects', defaultColor: [0.8, 0.8, 0.2, 0.7] },
  monsters: { label: 'Monsters', defaultColor: [1.0, 0.3, 0.3, 0.9] },
  monstersMagic: { label: 'Monsters (Magic)', defaultColor: [0.3, 0.5, 1.0, 0.9] },
  monstersRare: { label: 'Monsters (Rare)', defaultColor: [1.0, 0.8, 0.2, 0.9] },
  monstersUnique: { label: 'Monsters (Unique)', defaultColor: [1.0, 0.5, 0.0, 0.9] },
  monstersFriendly: { label: 'Monsters (Friendly)', defaultColor: [0.2, 0.8, 0.2, 0.7] },
  players: { label: 'Players', defaultColor: [0.2, 0.8, 1.0, 0.9] },
  npcs: { label: 'NPCs', defaultColor: [0.6, 0.6, 0.9, 0.7] },
  chests: { label: 'Chests (Normal)', defaultColor: [0.9, 0.7, 0.2, 0.8] },
  chestsMagic: { label: 'Chests (Magic)', defaultColor: [0.3, 0.5, 1.0, 0.9] },
  chestsRare: { label: 'Chests (Rare)', defaultColor: [1.0, 0.8, 0.2, 0.9] },
  chestsUnique: { label: 'Chests (Unique)', defaultColor: [1.0, 0.5, 0.0, 1.0] },
  strongboxes: { label: 'Strongboxes', defaultColor: [1.0, 0.4, 0.1, 1.0] },
  shrines: { label: 'Shrines', defaultColor: [0.5, 1.0, 0.5, 0.9] },
  items: { label: 'Items', defaultColor: [1.0, 1.0, 1.0, 0.8] },
  other: { label: 'Other', defaultColor: [0.5, 0.5, 0.5, 0.5] },
};

const ANIM_DISPLAY = {
  NONE: 0,
  NAME_ONLY: 1,
  ID_ONLY: 2,
  NAME_AND_ID: 3,
  PROGRESS_BAR: 4,
};

const ANIM_DISPLAY_NAMES = ['None', 'Name Only', 'ID Only', 'Name + ID', 'Progress Bar'];

function mergeSavedCategorySettings(cat, savedCat) {
  const catDefaults = getDefaultCategorySettings(cat);
  const merged = { ...catDefaults, ...savedCat };
  for (const ck of Object.keys(catDefaults)) merged[ck] = coerceScalarToDefaultType(merged[ck], catDefaults[ck]);
  return merged;
}

function getDefaultCategorySettings(cat) {
  const CATEGORY_DEFAULTS = {
    effects: {
      enabled: true,
      renderMode: RENDER.CIRCLE_3D_FILLED,
      opacity: 0.1,
      color: [0.8, 0.8, 0.2, 0.27],
      showName: true,
      showHealth: false,
      showES: false,
      showMana: false,
      showRage: false,
      showDistance: false,
      onlyAlive: false,
      onlyUnopened: false,
      onlyTargetable: false,
      useTerrainHeight: false,
      groundZOffset: 0,
      sizeMultiplier: 17.0,
      showLine: false,
      lineColor: [0.8, 0.8, 0.2, 0.5],
      includeFilter: 'chill, frozen, burning, igni, shock, caus',
      excludeFilter: '',
      colorHP: [0.2, 0.9, 0.2, 1.0],
      colorES: [0.3, 0.6, 1.0, 1.0],
      colorMana: [0.2, 0.3, 0.9, 1.0],
      colorRage: [1.0, 0.5, 0.2, 1.0],
      colorBarBg: [0.1, 0.1, 0.1, 0.8],
      showAnimation: ANIM_DISPLAY.NONE,
      colorAnimation: [0.9, 0.7, 0.3, 1.0],
    },
    monsters: {
      enabled: true,
      renderMode: RENDER.HP_BAR_ONLY,
      opacity: 1.0,
      color: [1.0, 0.3, 0.3, 0.9],
      showName: true,
      showHealth: true,
      showES: true,
      showMana: true,
      showRage: false,
      showDistance: false,
      onlyAlive: true,
      onlyUnopened: false,
      onlyTargetable: true,
      useTerrainHeight: true,
      groundZOffset: 0,
      showLine: false,
      lineColor: [1.0, 0.3, 0.3, 0.6],
      includeFilter: '',
      excludeFilter: '',
      colorHP: [1.0, 0.58, 0.49, 0.74],
      colorES: [1.0, 1.0, 1.0, 0.75],
      colorMana: [0.2, 0.3, 0.9, 1.0],
      colorRage: [1.0, 0.5, 0.2, 1.0],
      colorBarBg: [0.1, 0.1, 0.1, 0.8],
      showAnimation: ANIM_DISPLAY.NONE,
      colorAnimation: [0.9, 0.7, 0.3, 1.0],
    },
    monstersMagic: {
      enabled: true,
      renderMode: RENDER.HP_BAR_ONLY,
      opacity: 1.0,
      color: [0.3, 0.5, 1.0, 0.9],
      showName: true,
      showHealth: true,
      showES: true,
      showMana: false,
      showRage: false,
      showDistance: false,
      onlyAlive: true,
      onlyUnopened: false,
      onlyTargetable: true,
      useTerrainHeight: true,
      groundZOffset: 0,
      showLine: false,
      lineColor: [0.3, 0.5, 1.0, 0.7],
      includeFilter: '',
      excludeFilter: '',
      colorHP: [0.9, 0.27, 0.2, 0.69],
      colorES: [0.7, 0.82, 0.98, 0.69],
      colorMana: [0.2, 0.3, 0.9, 1.0],
      colorRage: [1.0, 0.5, 0.2, 1.0],
      colorBarBg: [0.1, 0.1, 0.1, 0.8],
      showAnimation: ANIM_DISPLAY.NONE,
      colorAnimation: [0.9, 0.7, 0.3, 1.0],
    },
    monstersRare: {
      enabled: true,
      renderMode: RENDER.HP_BAR_ONLY,
      opacity: 1.0,
      color: [1.0, 0.8, 0.2, 0.9],
      showName: true,
      showHealth: true,
      showES: true,
      showMana: false,
      showRage: false,
      showDistance: false,
      onlyAlive: true,
      onlyUnopened: false,
      onlyTargetable: true,
      useTerrainHeight: true,
      groundZOffset: 0,
      showLine: true,
      lineColor: [1.0, 0.8, 0.2, 0.8],
      includeFilter: '',
      excludeFilter: '',
      colorHP: [0.82, 0.17, 0.17, 0.83],
      colorES: [0.63, 0.78, 0.98, 0.83],
      colorMana: [0.2, 0.3, 0.9, 1.0],
      colorRage: [1.0, 0.5, 0.2, 1.0],
      colorBarBg: [0.1, 0.1, 0.1, 0.8],
      showAnimation: ANIM_DISPLAY.NONE,
      colorAnimation: [0.9, 0.7, 0.3, 1.0],
    },
    monstersUnique: {
      enabled: true,
      renderMode: RENDER.HP_BAR_ONLY,
      opacity: 1.0,
      color: [1.0, 0.5, 0.0, 0.9],
      showName: true,
      showHealth: true,
      showES: true,
      showMana: false,
      showRage: false,
      showDistance: false,
      onlyAlive: true,
      onlyUnopened: false,
      onlyTargetable: true,
      useTerrainHeight: true,
      groundZOffset: 0,
      showLine: true,
      lineColor: [1.0, 0.5, 0.0, 1.0],
      includeFilter: '',
      excludeFilter: '',
      colorHP: [1.0, 0.0, 0.0, 1.0],
      colorES: [0.58, 0.75, 0.97, 1.0],
      colorMana: [0.2, 0.3, 0.9, 1.0],
      colorRage: [1.0, 0.5, 0.2, 1.0],
      colorBarBg: [0.1, 0.1, 0.1, 0.8],
      showAnimation: ANIM_DISPLAY.NAME_ONLY,
      colorAnimation: [0.9, 0.7, 0.3, 1.0],
    },
    monstersFriendly: {
      enabled: false,
      renderMode: RENDER.HP_BAR_ONLY,
      opacity: 1.0,
      color: [0.2, 0.8, 0.2, 0.7],
      showName: true,
      showHealth: true,
      showES: false,
      showMana: false,
      showRage: false,
      showDistance: false,
      onlyAlive: true,
      onlyUnopened: false,
      onlyTargetable: false,
      useTerrainHeight: true,
      groundZOffset: 0,
      showLine: false,
      lineColor: [0.2, 0.8, 0.2, 0.5],
      includeFilter: '',
      excludeFilter: '',
      colorHP: [0.2, 0.9, 0.2, 0.36],
      colorES: [0.3, 0.6, 1.0, 1.0],
      colorMana: [0.2, 0.3, 0.9, 1.0],
      colorRage: [1.0, 0.5, 0.2, 1.0],
      colorBarBg: [0.1, 0.1, 0.1, 0.8],
      showAnimation: ANIM_DISPLAY.NONE,
      colorAnimation: [0.9, 0.7, 0.3, 1.0],
    },
    players: {
      enabled: false,
      renderMode: RENDER.HP_BAR_ONLY,
      opacity: 0.67,
      color: [0.2, 0.8, 1.0, 0.9],
      showName: true,
      showHealth: true,
      showES: true,
      showMana: true,
      showRage: true,
      showDistance: false,
      onlyAlive: false,
      onlyUnopened: false,
      onlyTargetable: false,
      useTerrainHeight: true,
      groundZOffset: 0,
      showLine: false,
      lineColor: [0.2, 0.8, 1.0, 0.6],
      includeFilter: '',
      excludeFilter: '',
      colorHP: [0.2, 0.9, 0.2, 1.0],
      colorES: [1.0, 1.0, 1.0, 1.0],
      colorMana: [0.2, 0.3, 0.9, 1.0],
      colorRage: [1.0, 0.5, 0.2, 1.0],
      colorBarBg: [0.1, 0.1, 0.1, 0.8],
      showAnimation: ANIM_DISPLAY.NAME_AND_ID,
      colorAnimation: [0.9, 0.7, 0.3, 1.0],
    },
    npcs: {
      enabled: false,
      renderMode: RENDER.CIRCLE_3D_FILLED,
      opacity: 0.3,
      color: [0.71, 1.0, 0.33, 0.14],
      showName: false,
      showHealth: false,
      showES: true,
      showMana: true,
      showRage: false,
      showDistance: false,
      onlyAlive: false,
      onlyUnopened: false,
      onlyTargetable: false,
      useTerrainHeight: true,
      groundZOffset: 0,
      showLine: false,
      lineColor: [0.71, 1.0, 0.33, 0.16],
      includeFilter: '',
      excludeFilter: '',
      colorHP: [0.59, 0.9, 0.2, 0.34],
      colorES: [0.3, 0.6, 1.0, 1.0],
      colorMana: [0.2, 0.3, 0.9, 1.0],
      colorRage: [1.0, 0.5, 0.2, 1.0],
      colorBarBg: [0.1, 0.1, 0.1, 0.8],
      showAnimation: ANIM_DISPLAY.NONE,
      colorAnimation: [0.9, 0.7, 0.3, 1.0],
    },
    chests: {
      enabled: false,
      renderMode: RENDER.CIRCLE_3D,
      opacity: 0.14,
      color: [1.0, 1.0, 1.0, 0.9],
      showName: true,
      showHealth: false,
      showES: false,
      showMana: false,
      showRage: false,
      showDistance: false,
      onlyAlive: false,
      onlyUnopened: true,
      onlyTargetable: true,
      useTerrainHeight: false,
      groundZOffset: 0,
      showLine: false,
      lineColor: [1.0, 1.0, 1.0, 0.4],
      includeFilter: '',
      excludeFilter: '',
      colorHP: [0.2, 0.9, 0.2, 1.0],
      colorES: [0.3, 0.6, 1.0, 1.0],
      colorMana: [0.2, 0.3, 0.9, 1.0],
      colorRage: [1.0, 0.5, 0.2, 1.0],
      colorBarBg: [0.1, 0.1, 0.1, 0.8],
      showAnimation: ANIM_DISPLAY.NONE,
      colorAnimation: [0.9, 0.7, 0.3, 1.0],
    },
    chestsMagic: {
      enabled: false,
      renderMode: RENDER.BOX_3D,
      opacity: 0.82,
      color: [0.3, 0.5, 1.0, 0.9],
      showName: true,
      showHealth: false,
      showES: false,
      showMana: false,
      showRage: false,
      showDistance: false,
      onlyAlive: false,
      onlyUnopened: true,
      onlyTargetable: true,
      useTerrainHeight: false,
      groundZOffset: 0,
      showLine: true,
      lineColor: [0.3, 0.5, 1.0, 0.5],
      includeFilter: '',
      excludeFilter: '',
      colorHP: [0.2, 0.9, 0.2, 1.0],
      colorES: [0.3, 0.6, 1.0, 1.0],
      colorMana: [0.2, 0.3, 0.9, 1.0],
      colorRage: [1.0, 0.5, 0.2, 1.0],
      colorBarBg: [0.1, 0.1, 0.1, 0.8],
      showAnimation: ANIM_DISPLAY.NONE,
      colorAnimation: [0.9, 0.7, 0.3, 1.0],
    },
    chestsRare: {
      enabled: true,
      renderMode: RENDER.BOX_3D,
      opacity: 1.0,
      color: [1.0, 0.8, 0.2, 0.9],
      showName: true,
      showHealth: false,
      showES: false,
      showMana: false,
      showRage: false,
      showDistance: false,
      onlyAlive: false,
      onlyUnopened: true,
      onlyTargetable: true,
      useTerrainHeight: false,
      groundZOffset: 0,
      showLine: true,
      lineColor: [1.0, 0.8, 0.2, 0.6],
      includeFilter: '',
      excludeFilter: '',
      colorHP: [0.2, 0.9, 0.2, 1.0],
      colorES: [0.3, 0.6, 1.0, 1.0],
      colorMana: [0.2, 0.3, 0.9, 1.0],
      colorRage: [1.0, 0.5, 0.2, 1.0],
      colorBarBg: [0.1, 0.1, 0.1, 0.8],
      showAnimation: ANIM_DISPLAY.NONE,
      colorAnimation: [0.9, 0.7, 0.3, 1.0],
    },
    chestsUnique: {
      enabled: true,
      renderMode: RENDER.BOX_3D,
      opacity: 1.0,
      color: [1.0, 0.5, 0.0, 1.0],
      showName: true,
      showHealth: false,
      showES: false,
      showMana: false,
      showRage: false,
      showDistance: false,
      onlyAlive: false,
      onlyUnopened: true,
      onlyTargetable: true,
      useTerrainHeight: false,
      groundZOffset: 0,
      showLine: true,
      lineColor: [1.0, 0.5, 0.0, 0.8],
      includeFilter: '',
      excludeFilter: '',
      colorHP: [0.2, 0.9, 0.2, 1.0],
      colorES: [0.3, 0.6, 1.0, 1.0],
      colorMana: [0.2, 0.3, 0.9, 1.0],
      colorRage: [1.0, 0.5, 0.2, 1.0],
      colorBarBg: [0.1, 0.1, 0.1, 0.8],
      showAnimation: ANIM_DISPLAY.NONE,
      colorAnimation: [0.9, 0.7, 0.3, 1.0],
    },
    strongboxes: {
      enabled: true,
      renderMode: RENDER.CIRCLE_3D_FILLED,
      opacity: 1.0,
      color: [1.0, 0.4, 0.1, 1.0],
      showName: true,
      showHealth: false,
      showES: false,
      showMana: false,
      showRage: false,
      showDistance: false,
      onlyAlive: false,
      onlyUnopened: true,
      onlyTargetable: false,
      useTerrainHeight: true,
      groundZOffset: 0,
      showLine: true,
      lineColor: [1.0, 0.4, 0.1, 0.8],
      includeFilter: '',
      excludeFilter: '',
      colorHP: [0.2, 0.9, 0.2, 1.0],
      colorES: [0.3, 0.6, 1.0, 1.0],
      colorMana: [0.2, 0.3, 0.9, 1.0],
      colorRage: [1.0, 0.5, 0.2, 1.0],
      colorBarBg: [0.1, 0.1, 0.1, 0.8],
      showAnimation: ANIM_DISPLAY.NONE,
      colorAnimation: [0.9, 0.7, 0.3, 1.0],
    },
    shrines: {
      enabled: false,
      renderMode: RENDER.CIRCLE_3D,
      opacity: 1.0,
      color: [0.5, 1.0, 0.5, 0.9],
      showName: true,
      showHealth: false,
      showES: false,
      showMana: false,
      showRage: false,
      showDistance: false,
      onlyAlive: false,
      onlyUnopened: false,
      onlyTargetable: true,
      useTerrainHeight: true,
      groundZOffset: 0,
      showLine: false,
      lineColor: [0.5, 1.0, 0.5, 0.7],
      includeFilter: '',
      excludeFilter: '',
      colorHP: [0.2, 0.9, 0.2, 1.0],
      colorES: [0.3, 0.6, 1.0, 1.0],
      colorMana: [0.2, 0.3, 0.9, 1.0],
      colorRage: [1.0, 0.5, 0.2, 1.0],
      colorBarBg: [0.1, 0.1, 0.1, 0.8],
      showAnimation: ANIM_DISPLAY.NONE,
      colorAnimation: [0.9, 0.7, 0.3, 1.0],
    },
    items: {
      enabled: false,
      renderMode: RENDER.DOT,
      opacity: 1.0,
      color: [1.0, 1.0, 1.0, 0.8],
      showName: false,
      showHealth: false,
      showES: false,
      showMana: false,
      showRage: false,
      showDistance: false,
      onlyAlive: false,
      onlyUnopened: false,
      onlyTargetable: false,
      useTerrainHeight: true,
      groundZOffset: 0,
      showLine: false,
      lineColor: [1.0, 1.0, 1.0, 0.4],
      includeFilter: '',
      excludeFilter: '',
      colorHP: [0.2, 0.9, 0.2, 1.0],
      colorES: [0.3, 0.6, 1.0, 1.0],
      colorMana: [0.2, 0.3, 0.9, 1.0],
      colorRage: [1.0, 0.5, 0.2, 1.0],
      colorBarBg: [0.1, 0.1, 0.1, 0.8],
      showAnimation: ANIM_DISPLAY.NONE,
      colorAnimation: [0.9, 0.7, 0.3, 1.0],
    },
    other: {
      enabled: true,
      renderMode: RENDER.CIRCLE_3D,
      opacity: 1.0,
      color: [0.93, 0.0, 1.0, 0.36],
      showName: true,
      showHealth: false,
      showES: false,
      showMana: false,
      showRage: false,
      showDistance: false,
      onlyAlive: false,
      onlyUnopened: false,
      onlyTargetable: false,
      useTerrainHeight: false,
      groundZOffset: 0,
      showLine: true,
      lineColor: [0.93, 0.0, 1.0, 0.35],
      includeFilter: 'vaal, breach, incursionpedestalencounter',
      excludeFilter: '',
      colorHP: [0.2, 0.9, 0.2, 1.0],
      colorES: [0.3, 0.6, 1.0, 1.0],
      colorMana: [0.2, 0.3, 0.9, 1.0],
      colorRage: [1.0, 0.5, 0.2, 1.0],
      colorBarBg: [0.1, 0.1, 0.1, 0.8],
      showAnimation: ANIM_DISPLAY.NONE,
      colorAnimation: [0.9, 0.7, 0.3, 1.0],
    },
  };

  if (CATEGORY_DEFAULTS[cat]) {
    return { ...CATEGORY_DEFAULTS[cat] };
  }

  return {
    enabled: false,
    renderMode: RENDER.CIRCLE_3D,
    opacity: 1.0,
    color: [...CATEGORIES[cat].defaultColor],
    showName: false,
    showHealth: false,
    showES: false,
    showMana: false,
    showRage: false,
    showDistance: false,
    onlyAlive: false,
    onlyUnopened: false,
    onlyTargetable: false,
    useTerrainHeight: true,
    groundZOffset: 0,
    colorHP: [0.2, 0.9, 0.2, 1.0],
    colorES: [0.3, 0.6, 1.0, 1.0],
    colorMana: [0.2, 0.3, 0.9, 1.0],
    colorRage: [1.0, 0.5, 0.2, 1.0],
    colorBarBg: [0.1, 0.1, 0.1, 0.8],
    showAnimation: ANIM_DISPLAY.NONE,
    colorAnimation: [0.9, 0.7, 0.3, 1.0],
  };
}

function getAnimationText(entity, mode) {
  if (!entity.hasActor && !isUserPtr(entity.actorComponentPtr) && !entity.hasAnimated) return null;

  const animatedId = entity.animatedAnimId || 0;
  const actorId = entity.currentAnimationId || 0;

  const animatedValid = animatedId > 0;
  const actorValid = actorId > 0;

  let animId;
  if (animatedValid) {
    animId = animatedId;
  } else if (actorValid) {
    animId = actorId;
  } else {
    return null;
  }

  const animName = entity.animationName || `Anim_${animId}`;

  switch (mode) {
    case ANIM_DISPLAY.NAME_ONLY:
      return animName;
    case ANIM_DISPLAY.ID_ONLY:
      return `${animId}`;
    case ANIM_DISPLAY.NAME_AND_ID:
      return `${animName} (${animId})`;
    default:
      return null;
  }
}

function buildDefaultSettings() {
  const settings = {
    enabled: true,
    activeVisualPreset: 'custom',
    minDistance: 0,
    maxDistance: 205,

    includeFilters: '',
    excludeFilters: '',
    filterMode: 0,

    circleRadius: 32,
    circleSegments: 16,
    boxHeight: 80,
    lineThickness: 1,
    useBoundsForSize: true,
    useRotation: true,
    useTerrainHeight: true,

    healthBarWidth: 50,
    healthBarHeight: 6,
    showCullThreshold: true,
    showCullFlash: true,
    declusterLabels: true,
    showSekhemaOverlay: true,
    colorHealthBar: [0.08, 0.52, 0.08, 0.52],
    colorHealthBarBg: [0.2, 0.2, 0.2, 0.35],
    colorEnergyShield: [0.59, 0.77, 1.0, 0.28],
    colorMana: [0.2, 0.3, 0.9, 0.3],

    showLocalPlayerBars: true,
    localPlayerBarX: 700,
    localPlayerBarY: 900,
    localPlayerBarWidth: 500,
    localPlayerBarHeight: 16,
    showLocalHP: true,
    showLocalES: true,
    showLocalMana: true,
    showLocalRage: true,

    showLocalPlayerWorldBars: true,
    localWorldBarWidth: 60,
    localWorldBarHeight: 8,
    localWorldShowHP: true,
    localWorldShowES: true,
    localWorldShowMana: true,
    localWorldShowRage: true,
    localWorldUseTerrainHeight: true,
    localWorldZOffset: 80,
    colorLocalHP: [0.2, 0.9, 0.2, 1.0],
    colorLocalES: [0.59, 0.77, 1.0, 0.28],
    colorLocalMana: [0.2, 0.3, 0.9, 0.3],
    colorLocalRage: [1.0, 0.5, 0.2, 1.0],

    showLocalAnimation: true,
    localAnimationMode: ANIM_DISPLAY.NAME_AND_ID,
    colorLocalAnimation: [0.9, 0.7, 0.3, 1.0],
    showLocalActionTarget: false,
    showLocalActionTargetLine: false,
    showActionAoE: true,
    showActionRange: false,
    aoeScaleFactor: 1.0,

    showEnemyTargetingLines: false,
    showEnemyActionNames: false,
    enemyTargetLineThickness: 2.0,
    enemyTargetLineOpacity: 0.7,
    colorEnemyTargetingYou: [1.0, 0.0, 1.0, 1.0],
    colorEnemyTargetingGround: [0.0, 1.0, 0.0, 1.0],
    colorEnemyActionText: [1.0, 0.8, 0.3, 1.0],

    lineEnabled: true,
    espLineThickness: 0.8,
    lineFadeStart: 10,
    lineFadeEnd: 5000,
    lineStartOffset: 14,
    lineArrowSize: 13,
    lineShowOffscreen: true,
    lineOffscreenLength: 200,
    lineStyle: 0,

    filterDaemons: true,
    combineLifeAndEs: false,
    showChunkTicks: true,
    showLiveDps: true,
    showPredictivePaths: true,
    showMeleeDangerArcs: true,
    showPinnedBossHud: true,
    showLargeMapOverlay: true,
    hideWorldBarsWhenLargeMapOpen: false,
    autoRevealLargeMapBorders: false,
    showGroundItemPrices: true,
    groundLabelMinChaos: 5,
    groundLabelHighChaos: 50,
    showEliteBuffNameplates: true,
    showWorldObjectivePath: true,
    cullBonusPct: 0,

    categories: {},
  };

  for (const cat of Object.keys(CATEGORIES)) {
    settings.categories[cat] = getDefaultCategorySettings(cat);
  }

  return settings;
}

const DEFAULT_SETTINGS = buildDefaultSettings();
let currentSettings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
let currentPlayerName = null;
let _catColorVersion = 1;

export const ESP_VISUAL_PRESETS = Object.freeze([
  Object.freeze({
    id: 'clean_minimal',
    label: 'Clean Minimal',
    tone: 'cyan',
    icon: 'star',
    desc: 'Rares & Uniques HP bars, Culling Strike ticks & Boss HUD; hides normal trash and snapline clutter.',
  }),
  Object.freeze({
    id: 'boss_hazards',
    label: 'Boss & Hazards',
    tone: 'crimson',
    icon: 'boss',
    desc: 'Boss & Rare focus with ground effects, enemy action names, targeting vectors, AoE telegraphs & Boss HUD.',
  }),
  Object.freeze({
    id: 'speed_mapper',
    label: 'Speed Mapper',
    tone: 'gold',
    icon: 'waystone',
    desc: 'Rares, Uniques, Strongboxes, Shrines & mechanics with snaplines, TAB Large-Map radar & daemon filter.',
  }),
  Object.freeze({
    id: 'full_loot_radar',
    label: 'Full Loot + Radar',
    tone: 'emerald',
    icon: 'chest',
    desc: 'Combat + all Chest tiers, Strongboxes, Shrines, Items, TAB Large-Map radar & offscreen pointers.',
  }),
  Object.freeze({
    id: 'stream_minimal',
    label: 'Stream / Minimal',
    tone: 'violet',
    icon: 'portal',
    desc: 'Ultra-lightweight subtle HP bars & TAB map icons only; disables 3D boxes, snaplines & heavy labels.',
  }),
]);

export function applyEspVisualPreset(presetId) {
  const enableSet = (cats, on) => {
    for (let i = 0; i < cats.length; i++) {
      if (currentSettings.categories[cats[i]]) currentSettings.categories[cats[i]].enabled = on;
    }
  };
  const allCats = Object.keys(CATEGORIES);
  currentSettings.activeVisualPreset = presetId;
  currentSettings.filterDaemons = true;
  currentSettings.showCullThreshold = true;
  currentSettings.showCullFlash = true;

  if (presetId === 'clean_minimal') {
    enableSet(allCats, false);
    enableSet(['monstersRare', 'monstersUnique', 'strongboxes'], true);
    currentSettings.minDistance = 0;
    currentSettings.maxDistance = 190;
    currentSettings.lineEnabled = false;
    currentSettings.showEnemyTargetingLines = false;
    currentSettings.showEnemyActionNames = false;
    currentSettings.showPredictivePaths = true;
    currentSettings.showMeleeDangerArcs = true;
    currentSettings.showPinnedBossHud = true;
    currentSettings.showLargeMapOverlay = true;
  } else if (presetId === 'boss_hazards') {
    enableSet(allCats, false);
    enableSet(['effects', 'monstersRare', 'monstersUnique'], true);
    currentSettings.minDistance = 0;
    currentSettings.maxDistance = 240;
    currentSettings.lineEnabled = true;
    currentSettings.showEnemyTargetingLines = true;
    currentSettings.showEnemyActionNames = true;
    currentSettings.showActionAoE = true;
    currentSettings.showPredictivePaths = true;
    currentSettings.showMeleeDangerArcs = true;
    currentSettings.showPinnedBossHud = true;
    currentSettings.showLargeMapOverlay = true;
  } else if (presetId === 'speed_mapper') {
    enableSet(allCats, false);
    enableSet(
      [
        'effects',
        'monstersMagic',
        'monstersRare',
        'monstersUnique',
        'chestsRare',
        'chestsUnique',
        'strongboxes',
        'shrines',
        'other',
      ],
      true
    );
    currentSettings.minDistance = 0;
    currentSettings.maxDistance = 230;
    currentSettings.lineEnabled = true;
    currentSettings.lineShowOffscreen = true;
    currentSettings.showEnemyTargetingLines = false;
    currentSettings.showPredictivePaths = true;
    currentSettings.showPinnedBossHud = true;
    currentSettings.showLargeMapOverlay = true;
  } else if (presetId === 'full_loot_radar') {
    enableSet(allCats, false);
    enableSet(
      [
        'effects',
        'monsters',
        'monstersMagic',
        'monstersRare',
        'monstersUnique',
        'chests',
        'chestsMagic',
        'chestsRare',
        'chestsUnique',
        'strongboxes',
        'shrines',
        'items',
        'other',
      ],
      true
    );
    currentSettings.minDistance = 0;
    currentSettings.maxDistance = 260;
    currentSettings.lineEnabled = true;
    currentSettings.lineShowOffscreen = true;
    currentSettings.showPredictivePaths = true;
    currentSettings.showPinnedBossHud = true;
    currentSettings.showLargeMapOverlay = true;
  } else if (presetId === 'stream_minimal') {
    enableSet(allCats, false);
    enableSet(['monstersRare', 'monstersUnique'], true);
    currentSettings.categories.monstersRare.renderMode = RENDER.HP_BAR_ONLY;
    currentSettings.categories.monstersRare.showLine = false;
    currentSettings.categories.monstersRare.showName = false;
    currentSettings.categories.monstersUnique.renderMode = RENDER.HP_BAR_ONLY;
    currentSettings.categories.monstersUnique.showLine = false;
    currentSettings.minDistance = 0;
    currentSettings.maxDistance = 175;
    currentSettings.lineEnabled = false;
    currentSettings.showEnemyTargetingLines = false;
    currentSettings.showEnemyActionNames = false;
    currentSettings.showPredictivePaths = false;
    currentSettings.showMeleeDangerArcs = false;
    currentSettings.showPinnedBossHud = true;
    currentSettings.showLargeMapOverlay = true;
  }
  _catColorVersion++;
  markEspSettingsDirty();
}

let includeFilterBuffer = '';
let excludeFilterBuffer = '';
const FILTER_MODE_NAMES = ['Disabled', 'Include Only', 'Exclude Only', 'Include + Exclude'];

const debugStats = { total: 0, filtered: 0, drawn: 0, lastRenderMs: 0, types: {}, errors: [] };
let frameCount = 0;
const MAX_ESP_SPARK_SAMPLES = 60;
const _drawnEntitiesRing = new Array(MAX_ESP_SPARK_SAMPLES).fill(0);
const _renderBudgetMsRing = new Array(MAX_ESP_SPARK_SAMPLES).fill(0);
let _sparkRingCount = 0;
let _sparkRingHead = 0;
const _drawnEntitiesHistory = [];
const _renderBudgetMsHistory = [];

let _settingsDirty = false;
let _settingsDirtyAt = 0;
const SETTINGS_SAVE_DEBOUNCE_MS = 220;

let _catSearchQuery = '';
let _catQuickScope = 'all';
let _previewCat = 'monstersRare';
let _previewHpPct = 36;
let _previewEsPct = 55;
let _previewAutoPulse = false;

const U32_SHADOW = colorToU32([0, 0, 0, 0.8]);
const U32_WHITE = colorToU32([1, 1, 1, 1]);
const U32_WHITE_96 = colorToU32([1, 1, 1, 0.96]);
const U32_GRAY_60 = colorToU32([0.6, 0.6, 0.6, 1]);
const U32_GRAY_70 = colorToU32([0.7, 0.7, 0.7, 1]);
const U32_GRAY_80 = colorToU32([0.8, 0.8, 0.8, 1]);
const U32_GRAY_50 = colorToU32([0.5, 0.5, 0.5, 1]);
const U32_GREEN_PLAY = colorToU32([0.3, 1.0, 0.3, 1.0]);
const U32_LIGHT_GREEN = colorToU32([0.7, 1.0, 0.7, 1.0]);
const U32_ACTION_STATE = colorToU32([1.0, 0.8, 0.3, 1.0]);
const U32_TARGET_ENT = colorToU32([1.0, 0.5, 0.5, 1.0]);
const U32_TARGET_ENT_LINE = colorToU32([1.0, 0.4, 0.4, 0.6]);
const U32_TARGET_ENT_X = colorToU32([1.0, 0.4, 0.4, 0.9]);
const U32_TARGET_LOC = colorToU32([0.5, 0.8, 1.0, 1.0]);
const U32_TARGET_LOC_LINE = colorToU32([0.5, 0.8, 1.0, 0.6]);
const U32_TARGET_LOC_CIRC = colorToU32([0.5, 0.8, 1.0, 0.8]);
const U32_LOC_AOE_STROKE = colorToU32([1.0, 0.7, 0.2, 0.6]);
const U32_LOC_AOE_FILL = colorToU32([1.0, 0.7, 0.2, 0.15]);
const U32_LOC_RANGE = colorToU32([0.3, 0.7, 1.0, 0.3]);
const U32_BORDER_30 = colorToU32([0.3, 0.3, 0.3, 1]);
const U32_BORDER_40 = colorToU32([0.4, 0.4, 0.4, 1]);
const U32_BAR_BG_DARK = colorToU32([0.1, 0.1, 0.1, 0.8]);
const U32_ANIM_OK = colorToU32([0.2, 0.8, 0.2, 1.0]);
const U32_ACTION_ORANGE = colorToU32([1.0, 0.7, 0.2, 1.0]);
const U32_ACTION_TIMER = colorToU32([1.0, 0.9, 0.5, 0.9]);
const U32_ACTION_BAR_FILL = colorToU32([0.9, 0.5, 0.1, 1.0]);
const U32_AOE_STROKE = colorToU32([1.0, 0.3, 0.1, 0.7]);
const U32_AOE_FILL = colorToU32([1.0, 0.3, 0.1, 0.2]);
const U32_BOSS_BG = colorToU32([0.05, 0.05, 0.08, 0.88]);
const U32_BOSS_BORDER = colorToU32([0.88, 0.68, 0.25, 0.82]);
const U32_BOSS_HP_OK = colorToU32([0.24, 0.85, 0.45, 0.96]);
const U32_BOSS_HP_CRIT = colorToU32([0.92, 0.22, 0.22, 0.96]);
const U32_BOSS_ES = colorToU32([0.36, 0.72, 1.0, 0.92]);
const U32_BOSS_CAST = colorToU32([1.0, 0.56, 0.14, 0.94]);
const U32_BOSS_NAME = colorToU32([0.98, 0.86, 0.54, 1.0]);
const U32_BOSS_PCT = colorToU32([0.92, 0.92, 0.95, 0.95]);
const U32_BOSS_WELL = colorToU32([0.12, 0.12, 0.16, 0.95]);
const U32_BOSS_CULL = colorToU32([1.0, 0.88, 0.25, 1.0]);
const U32_BOSS_CAST_WELL = colorToU32([0.14, 0.1, 0.08, 0.95]);
const U32_PATH_RARE = colorToU32([1.0, 0.78, 0.22, 0.86]);
const U32_PATH_UNIQ = colorToU32([1.0, 0.32, 0.24, 0.92]);
const U32_MOD_ALERT = colorToU32([1.0, 0.22, 0.42, 0.95]);
const U32_WISP = colorToU32([0.28, 0.95, 0.88, 0.92]);
const U32_WISP_TOUCHED = colorToU32([0.18, 1.0, 0.74, 0.96]);
const U32_VOID_IMMUNE = colorToU32([0.74, 0.32, 1.0, 0.96]);
const U32_VOID_OUTSIDE = colorToU32([0.32, 1.0, 0.52, 0.92]);
const U32_MONOLITH = colorToU32([0.96, 0.8, 0.26, 0.94]);
const U32_HIVE = colorToU32([0.82, 0.38, 1.0, 0.94]);
const U32_CONQUEROR = colorToU32([1.0, 0.44, 0.18, 0.96]);
const U32_LM_BREACH = colorToU32([0.94, 0.39, 1.0, 0.96]);
const U32_LM_RITUAL = colorToU32([0.96, 0.28, 0.34, 0.96]);
const U32_LM_EXP = colorToU32([0.36, 0.88, 1.0, 0.96]);
const U32_LM_MONOLITH = colorToU32([1.0, 0.86, 0.26, 0.98]);
const U32_LM_ABYSS = colorToU32([0.22, 0.95, 0.56, 0.96]);
const U32_LM_TEMPLE = colorToU32([1.0, 0.36, 0.42, 0.98]);
const U32_LM_ESSENCE = colorToU32([0.46, 0.92, 1.0, 0.96]);
const U32_LM_BOX = colorToU32([1.0, 0.55, 0.14, 0.96]);
const U32_LM_SHRINE = colorToU32([0.4, 1.0, 0.52, 0.95]);
const U32_LM_UNIQ = colorToU32([1.0, 0.52, 0.12, 0.98]);
const U32_LM_RARE = colorToU32([1.0, 0.84, 0.22, 0.95]);
const U32_LM_MAGIC = colorToU32([0.42, 0.62, 1.0, 0.85]);
const U32_LM_EXIT = colorToU32([0.36, 0.94, 1.0, 0.96]);
const U32_LM_WAYPOINT = colorToU32([0.28, 0.78, 1.0, 0.98]);
const U32_LM_CHECKPT = colorToU32([0.42, 0.98, 0.72, 0.92]);
const U32_LM_LANDMARK = colorToU32([1.0, 0.74, 0.28, 0.94]);

const _espPtA = { x: 0, y: 0 };
const _espPtB = { x: 0, y: 0 };
const _espLabelPos = { x: 0, y: 0 };
const _lineFarTarget = { x: 0, y: 0 };
const _lineViewportRect = { x: 0, y: 0, w: 0, h: 0 };
const _lineEdgeOpts = { margin: 22, size: 8, icon: 'boss' };
const _eliteBuffSeen = new Set();
const _eliteBuffOut = [];
const _eliteBuffPool = [
  { text: '', tone: '' },
  { text: '', tone: '' },
  { text: '', tone: '' },
  { text: '', tone: '' },
];
const _circlePtsScratch = [];
let _frameHasMatrix = false;
let _frameHasMouse = false;
let _frameMouseX = -99999;
let _frameMouseY = -99999;
let _frameNowMs = 0;
let _frameNowSec = 0;

const _scratchCullColor = [1.0, 0.4, 0.1, 1.0];
const _scratchTickColor = [0.05, 0.05, 0.08, 0.72];
const _scratchCullTick = [0.96, 0.8, 0.25, 0.95];
const _scratchCullBorder = [1.0, 0.84, 0.2, 1.0];
const _scratchNormBorder = [0.3, 0.3, 0.3, 1.0];
const _scratchDpsDmg = [1.0, 0.42, 0.36, 1.0];
const _scratchDpsHeal = [0.32, 0.95, 0.58, 1.0];
const _scratchEsTmp = [0, 0, 0, 1];
const _scratchSekCol = [0, 0, 0, 1];
const _CHUNK_TICKS = Object.freeze([0.25, 0.5, 0.75]);

function getTimeSec() {
  return typeof ImGui !== 'undefined' && typeof ImGui?.getTime === 'function' ? ImGui.getTime() : Date.now() * 0.001;
}

const FALLBACK_RAGE_COLOR = Object.freeze([1.0, 0.5, 0.2, 1.0]);
const FALLBACK_ANIM_COLOR = Object.freeze([0.9, 0.7, 0.3, 1.0]);
const FALLBACK_TARGET_YOU_COLOR = Object.freeze([1.0, 0.0, 1.0, 1.0]);
const FALLBACK_TARGET_GROUND_COLOR = Object.freeze([0.0, 1.0, 0.0, 1.0]);
const FALLBACK_ACTION_TEXT_COLOR = Object.freeze([1.0, 0.8, 0.3, 1.0]);

function getEspRawApi() {
  return typeof POE2Cache.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() || poe2 : poe2;
}

function isEspWorldReadable() {
  if (POE2Cache.inLoadingTransition) return false;
  const api = getEspRawApi();
  if (!isInGameMemorySafe(api)) return false;
  const areaInfo = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  if (areaInfo && areaInfo.isLoaded === false) return false;
  return true;
}

function loadSettings() {
  if (!isEspWorldReadable()) return false;
  const player = POE2Cache.getLocalPlayer();
  const rawName = Settings.getValidPlayerName(player);
  if (!rawName) return false;

  if (currentPlayerName !== rawName) {
    persistDirtyEspSettingsToOwner();
    currentPlayerName = rawName;
    _settingsDirty = false;

    currentSettings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));

    try {
      const saved = Settings.get(PLUGIN_NAME, null);
      if (saved && typeof saved === 'object') {
        for (const key of Object.keys(saved)) {
          if (key !== 'categories' && key in DEFAULT_SETTINGS) {
            currentSettings[key] = coerceScalarToDefaultType(saved[key], DEFAULT_SETTINGS[key]);
          }
        }
        if (saved.categories && typeof saved.categories === 'object') {
          for (const cat of Object.keys(CATEGORIES)) {
            if (saved.categories[cat]) {
              currentSettings.categories[cat] = mergeSavedCategorySettings(cat, saved.categories[cat]);
            }
          }
        }
      }
    } catch (e) {
      console.log(`[ESP] Error loading settings: ${e}`);
    }

    includeFilterBuffer = currentSettings.includeFilters || '';
    excludeFilterBuffer = currentSettings.excludeFilters || '';
    invalidateParsedFilterCaches();
    _catColorVersion++;
    console.log(`[ESP] Loaded settings for: ${rawName}`);
    console.log(
      `[ESP] Categories enabled: ${Object.keys(CATEGORIES)
        .filter((c) => getCategorySettings(c).enabled)
        .join(', ')}`
    );
    return true;
  }
  return false;
}

function persistDirtyEspSettingsToOwner() {
  if (!_settingsDirty) return;
  _settingsDirty = false;
  if (!currentPlayerName) return;
  try {
    Settings.setSettingsForPlayer(currentPlayerName, PLUGIN_NAME, currentSettings);
  } catch (e) {
    debugStats.errors.push(`Settings save failed: ${e?.message || e}`);
    if (debugStats.errors.length > 8) debugStats.errors.shift();
  }
}

function markEspSettingsDirty() {
  _settingsDirty = true;
  _settingsDirtyAt = Date.now();
}

function flushEspSettingsIfIdle(force = false) {
  if (!_settingsDirty) return;
  if (!force) {
    const anyActive =
      typeof ImGui !== 'undefined' && typeof ImGui?.isAnyItemActive === 'function' ? ImGui.isAnyItemActive() : false;
    if (anyActive) return;
    if (Date.now() - _settingsDirtyAt < SETTINGS_SAVE_DEBOUNCE_MS) return;
  }
  _settingsDirty = false;
  try {
    Settings.setMultiple(PLUGIN_NAME, currentSettings);
  } catch (e) {
    debugStats.errors.push(`Settings save failed: ${e?.message || e}`);
    if (debugStats.errors.length > 8) debugStats.errors.shift();
  }
}

const parsedFiltersCache = new Map();

function saveSetting(key, value) {
  currentSettings[key] = value;
  if (key === 'includeFilters' || key === 'excludeFilters') invalidateParsedFilterCaches();
  markEspSettingsDirty();
}

function saveCategorySetting(cat, key, value) {
  if (!currentSettings.categories[cat]) {
    currentSettings.categories[cat] = getDefaultCategorySettings(cat);
  }
  currentSettings.categories[cat][key] = value;
  if (key === 'includeFilter' || key === 'excludeFilter') parsedFiltersCache.delete(cat);
  _catColorVersion++;
  markEspSettingsDirty();
}

function getCategorySettings(cat) {
  return currentSettings.categories[cat] || getDefaultCategorySettings(cat);
}

const _EMPTY_FILTER_ARR = Object.freeze([]);
let _cachedGlobalIncStr = '';
let _cachedGlobalExcStr = '';
let _cachedGlobalIncArr = _EMPTY_FILTER_ARR;
let _cachedGlobalExcArr = _EMPTY_FILTER_ARR;

function parseFilters(str) {
  if (!str || typeof str !== 'string') return _EMPTY_FILTER_ARR;
  const trimmed = str.trim();
  if (!trimmed) return _EMPTY_FILTER_ARR;
  return trimmed
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length > 0);
}

function getCachedGlobalFilters() {
  const incStr = currentSettings.includeFilters || '';
  const excStr = currentSettings.excludeFilters || '';
  if (incStr !== _cachedGlobalIncStr) {
    _cachedGlobalIncStr = incStr;
    _cachedGlobalIncArr = parseFilters(incStr);
  }
  if (excStr !== _cachedGlobalExcStr) {
    _cachedGlobalExcStr = excStr;
    _cachedGlobalExcArr = parseFilters(excStr);
  }
  return { inc: _cachedGlobalIncArr, exc: _cachedGlobalExcArr };
}

function invalidateParsedFilterCaches() {
  _cachedGlobalIncStr = '\x00';
  _cachedGlobalExcStr = '\x00';
  parsedFiltersCache.clear();
}

function getFilterableName(entity) {
  if (entity.groundEffectName) return entity.groundEffectName.toLowerCase();
  if (entity.playerName) return entity.playerName.toLowerCase();
  if (entity.renderName) return entity.renderName.toLowerCase();
  return (entity.baseEntityPath || entity.path || entity.name || '').toLowerCase();
}

function getMetadataPathLower(entity) {
  return (entity.baseEntityPath || entity.path || entity.name || '').toLowerCase();
}

function matchesAnyFilter(entity, filters) {
  if (filters.length === 0) return false;
  const bestName = getFilterableName(entity);
  const metadataPath = getMetadataPathLower(entity);
  for (let i = 0; i < filters.length; i++) {
    const f = filters[i];
    if (bestName.includes(f) || metadataPath.includes(f)) return true;
  }
  return false;
}

function matchesBestNameFilter(entity, filters) {
  if (filters.length === 0) return false;
  const bestName = getFilterableName(entity);
  for (let i = 0; i < filters.length; i++) {
    if (bestName.includes(filters[i])) return true;
  }
  return false;
}

function getParsedFilters(cat, catSettings) {
  const inc = catSettings.includeFilter || '';
  const exc = catSettings.excludeFilter || '';
  let entry = parsedFiltersCache.get(cat);
  if (!entry || entry.incStr !== inc || entry.excStr !== exc) {
    entry = {
      incStr: inc,
      excStr: exc,
      includes: inc ? parseFilters(inc) : null,
      excludes: exc ? parseFilters(exc) : null,
    };
    parsedFiltersCache.set(cat, entry);
  }
  return entry;
}

export function passesCategoryFilter(entity, catSettings, cat) {
  const includeStr = catSettings.includeFilter || '';
  const excludeStr = catSettings.excludeFilter || '';
  if (!includeStr && !excludeStr) return true;

  const { includes, excludes } = getParsedFilters(cat, catSettings);
  const bestName = getFilterableName(entity);
  const metadataPath = getMetadataPathLower(entity);

  if (includes && includes.length > 0) {
    let matchedInclude = false;
    for (let i = 0; i < includes.length; i++) {
      const f = includes[i];
      if (bestName.includes(f) || metadataPath.includes(f)) {
        matchedInclude = true;
        break;
      }
    }
    if (!matchedInclude) return false;
  }

  if (excludes && excludes.length > 0) {
    for (let i = 0; i < excludes.length; i++) {
      const f = excludes[i];
      if (bestName.includes(f) || metadataPath.includes(f)) return false;
    }
  }
  return true;
}

const DAEMON_NOISE_RX =
  /^Metadata\/Monsters\/Daemon|Invisible(?:Fire|Curse|Aura)\/|LeagueAffliction\/DoodadDaemons\/|LeagueRitual\/.*Daemon|VolatileCore\/|traps\/Monster.*Trap|LeagueExpeditionNew\/(?:RuneEncounterController|ExpeditionRuneElementalTornado)$|\/attachments|microtransactions|\/timelines\/|stashskins|hairstyles|\/outfits\/|\/fx\/|\/mat\/|\/epk\/|\/audio\/|\/environment\/|monstermods|essencemoddaemons|\/daemon\/|\/pet\/|\/clone\/|playersummoned|bossroomminimapicon|\/runemarked/i;
const DELIRIUM_DAEMON_RX = /LeagueDelirium\/DoodadDaemons/i;
const DANGEROUS_STAGES_RX =
  /\b(contact|slam|teleport|small_beam_blast|medium_beam_blast|large_beam_blast|clone_beam_blast|beam_l|beam_r|clap|stab|slash|ice_shard|wind_force|wave|explode|nova|detonate)\b/i;
const MOD_ALERT_RX =
  /MonsterExplodesOnDeath|MonsterNemesisCorruptedBlood|Thorns|MonsterAffliction(?:Volatile|Anomaly|HasTeleportAndExplode)OnDeath|Amanamu/i;

const _entityMetaCache = new Map();
const ENTITY_META_CACHE_MAX = 1024;

const AMBIENT_WEATHER_EFFECT_RX =
  /weather_attachments|screenfog|\/effects\/(?:environment|ambient|weather|microtransactions|mtx|character|items|weapon|armour)\/|footprint|decorat|aggroaudio|\/monsterspawn\/|blank\.ao$/i;

function isEntityDaemonRaw(metaPath) {
  if (!metaPath) return false;
  if (DAEMON_NOISE_RX.test(metaPath)) return true;
  if (DELIRIUM_DAEMON_RX.test(metaPath) && !_RX_H0.test(metaPath)) return true;
  if (AMBIENT_WEATHER_EFFECT_RX.test(metaPath)) return true;
  return false;
}

function getEntityStaticMeta(entity) {
  const key = entity.id || entity.address || 0;
  const metaPath = entity.baseEntityPath || entity.path || entity.name || '';
  const etype = entity.entityType || '';
  const rar = entity.rarity || 0;
  const friendlyFlag =
    entity.entitySubtype === 'MonsterFriendly' ||
    entity.reaction === 1 ||
    entity.isFriendly === true ||
    entity.isAllied === true ||
    entity.isMine === true ||
    entity.isHostile === false;
  if (key) {
    const cached = _entityMetaCache.get(key);
    if (
      cached &&
      cached.metaPath === metaPath &&
      cached.etype === etype &&
      cached.rar === rar &&
      cached.friendlyFlag === friendlyFlag &&
      cached.strongbox === Boolean(entity.chestIsStrongbox) &&
      cached.ge === (entity.groundEffectName || '') &&
      cached.pn === (entity.playerName || '') &&
      cached.rn === (entity.renderName || '')
    ) {
      return cached;
    }
  }
  const metaLower = metaPath ? metaPath.toLowerCase() : '';
  const filterName = entity.groundEffectName
    ? entity.groundEffectName.toLowerCase()
    : entity.playerName
      ? entity.playerName.toLowerCase()
      : entity.renderName
        ? entity.renderName.toLowerCase()
        : metaLower;
  const isDaemon = isEntityDaemonRaw(metaPath) || isEncounterDaemonEntity(entity);
  const effectFlag =
    Boolean(entity.groundEffectName) || metaLower.includes('effect') || metaLower.includes('projectile');
  let displayName = '?';
  if (entity.groundEffectName) displayName = entity.groundEffectName;
  else if (entity.playerName) displayName = entity.playerName;
  else if (entity.renderName) displayName = entity.renderName;
  else if (metaPath) {
    const slash = metaPath.lastIndexOf('/');
    displayName = slash >= 0 && slash + 1 < metaPath.length ? metaPath.slice(slash + 1) : metaPath;
  }
  const cat = effectFlag ? 'effects' : classifyEntityTypeCategory(entity, etype, rar, friendlyFlag);
  const groundEffectFlag = isGroundEffect(entity);
  const rec = {
    metaPath,
    metaLower,
    filterName,
    displayName,
    isDaemon,
    isEffect: effectFlag,
    isGroundEffect: groundEffectFlag,
    cat,
    etype,
    rar,
    friendlyFlag,
    strongbox: Boolean(entity.chestIsStrongbox),
    ge: entity.groundEffectName || '',
    pn: entity.playerName || '',
    rn: entity.renderName || '',
  };
  if (key) {
    if (_entityMetaCache.size >= ENTITY_META_CACHE_MAX) _entityMetaCache.clear();
    _entityMetaCache.set(key, rec);
  }
  return rec;
}

function classifyEntityTypeCategory(entity, etype, rar, friendlyFlag) {
  switch (etype) {
    case 'MonsterFriendly':
      return 'monstersFriendly';
    case 'Monster':
      if (friendlyFlag) return 'monstersFriendly';
      if (rar === 3) return 'monstersUnique';
      if (rar === 2) return 'monstersRare';
      if (rar === 1) return 'monstersMagic';
      return 'monsters';
    case 'Player':
      return 'players';
    case 'NPC':
      return 'npcs';
    case 'Chest':
      if (entity.chestIsStrongbox) return 'strongboxes';
      if (rar === 3) return 'chestsUnique';
      if (rar === 2) return 'chestsRare';
      if (rar === 1) return 'chestsMagic';
      return 'chests';
    case 'Shrine':
      return 'shrines';
    case 'Item':
    case 'WorldItem':
      return 'items';
    default:
      return 'other';
  }
}

export function isDaemonNoiseEntity(entity) {
  if (!entity || currentSettings.filterDaemons === false) return false;
  if (isEncounterDaemonEntity(entity)) return true;
  const p = String(entity.baseEntityPath || entity.path || entity.name || '');
  return isEntityDaemonRaw(p);
}

function passesMetadataFilter(entity) {
  if (isDaemonNoiseEntity(entity)) return false;
  const mode = currentSettings.filterMode;
  if (mode === 0) return true;

  const { inc, exc } = getCachedGlobalFilters();

  if (mode === 1) return inc.length === 0 || matchesAnyFilter(entity, inc);
  if (mode === 2) return exc.length === 0 || !matchesAnyFilter(entity, exc);

  if (mode === 3) {
    const hasSpecificName = !!entity.groundEffectName || !!entity.playerName || !!entity.renderName;
    if (inc.length > 0) {
      if (matchesBestNameFilter(entity, inc)) return true;
      if (!hasSpecificName && !matchesAnyFilter(entity, inc)) return false;
    }
    if (exc.length > 0) {
      if (hasSpecificName) {
        if (matchesBestNameFilter(entity, exc)) return false;
      } else if (matchesAnyFilter(entity, exc)) {
        return false;
      }
    }
    return true;
  }

  return true;
}

function isEffect(entity) {
  if (!entity) return false;
  if (entity.groundEffectName) return true;
  const path = getMetadataPathLower(entity);
  return path.includes('effect') || path.includes('projectile');
}

function getEntityDisplayName(entity) {
  if (entity.groundEffectName) return entity.groundEffectName;
  if (entity.playerName) return entity.playerName;
  if (entity.renderName) return entity.renderName;
  const metaPath = entity.baseEntityPath || entity.path || entity.name || '';
  if (metaPath) {
    const parts = metaPath.split('/');
    return parts[parts.length - 1] || metaPath;
  }
  return '?';
}

export function getEntityCategory(entity) {
  if (!entity) return 'other';
  if (isEffect(entity)) return 'effects';

  switch (entity.entityType) {
    case 'MonsterFriendly':
      return 'monstersFriendly';
    case 'Monster':
      if (
        entity.entitySubtype === 'MonsterFriendly' ||
        entity.reaction === 1 ||
        entity.isFriendly === true ||
        entity.isAllied === true ||
        entity.isMine === true ||
        entity.isHostile === false
      ) {
        return 'monstersFriendly';
      }
      switch (entity.rarity) {
        case 3:
          return 'monstersUnique';
        case 2:
          return 'monstersRare';
        case 1:
          return 'monstersMagic';
        default:
          return 'monsters';
      }
    case 'Player':
      return 'players';
    case 'NPC':
      return 'npcs';
    case 'Chest':
      if (entity.chestIsStrongbox) return 'strongboxes';
      switch (entity.rarity) {
        case 3:
          return 'chestsUnique';
        case 2:
          return 'chestsRare';
        case 1:
          return 'chestsMagic';
        default:
          return 'chests';
      }
    case 'Shrine':
      return 'shrines';
    case 'Item':
    case 'WorldItem':
      return 'items';
    default:
      return 'other';
  }
}

let _screenW = 1920;
let _screenH = 1080;
function refreshScreenSize() {
  const vp = ImGui.getMainViewport();
  if (vp && vp.size && vp.size.x > 0) {
    _screenW = vp.size.x;
    _screenH = vp.size.y;
  }
}

function w2s(x, y, z, out = null) {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  let r;
  if (_frameHasMatrix && typeof POE2Cache.projectWorldToScreen === 'function') {
    r = POE2Cache.projectWorldToScreen(x, y, z, out);
  } else {
    const api = getEspRawApi();
    if (typeof api?.worldToScreen !== 'function') return null;
    try {
      r = api.worldToScreen(x, y, z);
    } catch (_) {
      return null;
    }
  }
  if (!r || !Number.isFinite(r.x) || !Number.isFinite(r.y)) return null;
  if (r.visible === false) return null;
  if (r.w !== undefined && (!Number.isFinite(r.w) || r.w <= 0)) return null;
  const m = 500;
  if (r.x < -m || r.x > _screenW + m || r.y < -m || r.y > _screenH + m) return null;
  return r;
}

function colorToU32(rgba, opacityMult = 1.0) {
  const r = rgba && rgba[0] !== undefined ? rgba[0] : 1.0;
  const g = rgba && rgba[1] !== undefined ? rgba[1] : 1.0;
  const b = rgba && rgba[2] !== undefined ? rgba[2] : 1.0;
  const a = (rgba && rgba[3] !== undefined ? rgba[3] : 1.0) * opacityMult;
  const rb = Math.max(0, Math.min(255, Math.round(r * 255))) & 0xff;
  const gb = Math.max(0, Math.min(255, Math.round(g * 255))) & 0xff;
  const bb = Math.max(0, Math.min(255, Math.round(b * 255))) & 0xff;
  const ab = Math.max(0, Math.min(255, Math.round(a * 255))) & 0xff;
  return (rb | (gb << 8) | (bb << 16) | (ab << 24)) >>> 0;
}

const _SLOT_CELL_W = 56;
const _SLOT_CELL_H = 15;
const _occupiedSlots = new Set();

function resetLabelSlots() {
  _occupiedSlots.clear();
}

const _labelSlotPos = { x: 0, y: 0 };

function claimLabelSlot(x, y) {
  if (currentSettings.declusterLabels === false) return _setV2(_labelSlotPos, x, y);
  const col = Math.round(x / _SLOT_CELL_W);
  const row = Math.round(y / _SLOT_CELL_H);
  for (let step = 0; step < 5; step++) {
    const key = (col + 1000) * 4096 + (row - step + 1000);
    if (!_occupiedSlots.has(key)) {
      _occupiedSlots.add(key);
      return _setV2(_labelSlotPos, x, y - step * _SLOT_CELL_H);
    }
  }
  return _setV2(_labelSlotPos, x, y);
}

function getEntityZ(entity, catSettings = null) {
  const useTerrain = catSettings ? catSettings.useTerrainHeight : currentSettings.useTerrainHeight;
  const zOffset = catSettings ? catSettings.groundZOffset || 0 : 0;

  let baseZ;

  if (useTerrain && typeof entity.terrainHeight === 'number') {
    baseZ = entity.terrainHeight;
  } else {
    baseZ = entity.worldZ || 0;
  }

  return baseZ + zOffset;
}

function isGroundEffect(entity) {
  if ((Number(entity?.groundEffectRadiusGrid) || 0) > 0 || Boolean(entity?.groundEffectName)) return true;
  const name =
    entity.groundEffectName || entity.renderName || entity.name || entity.baseEntityPath || entity.path || '';
  if (!name) return false;
  if (classifyGroundEffect(name)) return true;
  return name.toLowerCase().includes('ground');
}

const _scratchGroundCol = [0, 0, 0, 0.5];
const _boxFlat = new Array(24);
const _boxBottom = new Array(4);
const _boxTop = new Array(4);

function getGroundEffectColor(entity, catSettings = null) {
  const rawName =
    entity.groundEffectName || entity.renderName || entity.name || entity.baseEntityPath || entity.path || '';
  const baseAlpha = catSettings?.color?.[3] ?? 0.5;
  const catalogHit = classifyGroundEffect(rawName);
  if (catalogHit && catalogHit.rgb) {
    _scratchGroundCol[0] = catalogHit.rgb[0];
    _scratchGroundCol[1] = catalogHit.rgb[1];
    _scratchGroundCol[2] = catalogHit.rgb[2];
    _scratchGroundCol[3] = baseAlpha;
    return _scratchGroundCol;
  }
  const name = rawName.toLowerCase();
  let r = -1;
  let g = 0;
  let b = 0;

  if (name.includes('chill')) {
    r = 0.0;
    g = 0.75;
    b = 1.0;
  } else if (name.includes('burn') || name.includes('fire') || name.includes('ignit')) {
    r = 1.0;
    g = 0.5;
    b = 0.0;
  } else if (name.includes('shock') || name.includes('lightning')) {
    r = 1.0;
    g = 1.0;
    b = 0.0;
  } else if (name.includes('poison') || name.includes('caustic')) {
    r = 0.0;
    g = 0.8;
    b = 0.2;
  } else if (name.includes('consecrat')) {
    r = 1.0;
    g = 1.0;
    b = 1.0;
  } else if (name.includes('desecrat')) {
    r = 0.5;
    g = 0.0;
    b = 0.5;
  }
  if (r < 0) return null;
  _scratchGroundCol[0] = r;
  _scratchGroundCol[1] = g;
  _scratchGroundCol[2] = b;
  _scratchGroundCol[3] = baseAlpha;
  return _scratchGroundCol;
}

const _circleProjPool = Array.from({ length: 64 }, () => ({ x: 0, y: 0, visible: false, w: 1 }));
const _boxBottomPool = Array.from({ length: 4 }, () => ({ x: 0, y: 0, visible: false, w: 1 }));
const _boxTopPool = Array.from({ length: 4 }, () => ({ x: 0, y: 0, visible: false, w: 1 }));
const _meleeConeProj = { x: 0, y: 0, visible: false, w: 1 };
const _meleeConePts = Array.from({ length: 8 }, () => ({ x: 0, y: 0 }));
const _bossHudP0 = { x: 0, y: 0 };
const _bossHudP1 = { x: 0, y: 0 };
const _espEntityProjPool = [];

function _setV2(buf, x, y) {
  buf.x = x;
  buf.y = y;
  return buf;
}

const _w227CircleAnchor = { x: 0, y: 0, visible: false, w: 1 };
const _W227_DEST_ANY_DIST = Object.freeze({ minDistW: 0 });
function draw3DCircle(dl, entity, color, opacity, filled = false, catSettings = null, cachedIsGe = null) {
  const api = getEspRawApi();
  const useMat = _frameHasMatrix && typeof POE2Cache.projectWorldToScreen === 'function';
  if (!useMat && typeof api?.projectWorldCircle !== 'function') return null;
  const wx = entity.worldX,
    wy = entity.worldY,
    wz = getEntityZ(entity, catSettings);
  if (!Number.isFinite(wx) || !Number.isFinite(wy) || !Number.isFinite(wz)) return null;
  const isGe = cachedIsGe !== null ? cachedIsGe : getEntityStaticMeta(entity).isGroundEffect;
  const sizeMultiplier = isGe ? catSettings?.sizeMultiplier || 1.0 : 1.0;
  const geRadW = Number(entity.groundEffectRadiusGrid) > 0 ? Number(entity.groundEffectRadiusGrid) * (250.0 / 23.0) : 0;
  let radius =
    geRadW > 0
      ? geRadW
      : currentSettings.useBoundsForSize && entity.boundsX > 0
        ? Math.max(entity.boundsX, entity.boundsY) / 2
        : currentSettings.circleRadius;
  if (!(geRadW > 0)) radius *= sizeMultiplier;
  if (!Number.isFinite(radius) || radius <= 0) return null;

  const segments = Math.max(3, Math.min(64, currentSettings.circleSegments | 0 || 16));
  const m = 500;
  _circlePtsScratch.length = 0;
  if (useMat) {
    const step = (Math.PI * 2) / segments;
    for (let i = 0; i < segments; i++) {
      const a = i * step;
      const p = POE2Cache.projectWorldToScreen(
        wx + Math.cos(a) * radius,
        wy + Math.sin(a) * radius,
        wz,
        _circleProjPool[i]
      );
      if (
        p &&
        p.visible !== false &&
        Number.isFinite(p.x) &&
        Number.isFinite(p.y) &&
        p.x >= -m &&
        p.x <= _screenW + m &&
        p.y >= -m &&
        p.y <= _screenH + m
      ) {
        _circlePtsScratch.push(p);
      }
    }
  } else {
    let rawPts;
    try {
      rawPts = api.projectWorldCircle(wx, wy, wz, radius, segments);
    } catch (_) {
      return null;
    }
    if (!rawPts || rawPts.length < 3) return null;
    for (let i = 0; i < rawPts.length; i++) {
      const p = rawPts[i];
      if (
        p &&
        Number.isFinite(p.x) &&
        Number.isFinite(p.y) &&
        p.x >= -m &&
        p.x <= _screenW + m &&
        p.y >= -m &&
        p.y <= _screenH + m
      ) {
        _circlePtsScratch.push(p);
      }
    }
  }
  const pts = _circlePtsScratch;
  if (pts.length < 3) return null;
  const col = colorToU32(color, opacity);

  if (filled) {
    dl.pathClear();
    for (let i = 0; i < pts.length; i++) dl.pathLineTo(pts[i]);
    dl.pathFillConvex(col);
  } else {
    for (let i = 0; i < pts.length; i++) {
      dl.addLine(pts[i], pts[(i + 1) % pts.length], col, currentSettings.lineThickness);
    }
  }

  return w2s(wx, wy, wz + (entity.boundsZ || currentSettings.boxHeight), _w227CircleAnchor);
}

function isValidProjectedPt(p) {
  const m = 500;
  return (
    p &&
    p.visible !== false &&
    Number.isFinite(p.x) &&
    Number.isFinite(p.y) &&
    (p.w === undefined || (Number.isFinite(p.w) && p.w > 0)) &&
    p.x >= -m &&
    p.x <= _screenW + m &&
    p.y >= -m &&
    p.y <= _screenH + m
  );
}

function draw3DBox(dl, entity, color, opacity, catSettings = null, cachedIsGe = null) {
  const api = getEspRawApi();
  const useMat = _frameHasMatrix && typeof POE2Cache.projectWorldToScreen === 'function';
  if (!useMat && typeof api?.worldToScreenBatch !== 'function') return null;
  const wx = entity.worldX,
    wy = entity.worldY,
    wz = getEntityZ(entity, catSettings);
  if (!Number.isFinite(wx) || !Number.isFinite(wy) || !Number.isFinite(wz)) return null;
  const isGe = cachedIsGe !== null ? cachedIsGe : getEntityStaticMeta(entity).isGroundEffect;
  const sizeMultiplier = isGe ? catSettings?.sizeMultiplier || 1.0 : 1.0;
  const hw = (currentSettings.useBoundsForSize && entity.boundsX > 0 ? entity.boundsX / 2 : 15) * sizeMultiplier;
  const hd = (currentSettings.useBoundsForSize && entity.boundsY > 0 ? entity.boundsY / 2 : 15) * sizeMultiplier;
  const h =
    (currentSettings.useBoundsForSize && entity.boundsZ > 0 ? entity.boundsZ : currentSettings.boxHeight) *
    sizeMultiplier;
  const rot = currentSettings.useRotation ? entity.rotationZ || 0 : 0;
  const cosR = Math.cos(rot);
  const sinR = Math.sin(rot);

  for (let i = 0; i < 4; i++) {
    const cx = i === 1 || i === 2 ? hw : -hw;
    const cy = i >= 2 ? hd : -hd;
    const rx = wx + cx * cosR - cy * sinR;
    const ry = wy + cx * sinR + cy * cosR;
    const bi = i * 3;
    const ti = (i + 4) * 3;
    _boxFlat[bi] = rx;
    _boxFlat[bi + 1] = ry;
    _boxFlat[bi + 2] = wz;
    _boxFlat[ti] = rx;
    _boxFlat[ti + 1] = ry;
    _boxFlat[ti + 2] = wz + h;
  }

  let anchor = null;
  if (useMat) {
    for (let i = 0; i < 4; i++) {
      const bi = i * 3;
      const ti = (i + 4) * 3;
      const bp = POE2Cache.projectWorldToScreen(_boxFlat[bi], _boxFlat[bi + 1], _boxFlat[bi + 2], _boxBottomPool[i]);
      const tp = POE2Cache.projectWorldToScreen(_boxFlat[ti], _boxFlat[ti + 1], _boxFlat[ti + 2], _boxTopPool[i]);
      _boxBottom[i] = isValidProjectedPt(bp) ? bp : null;
      _boxTop[i] = isValidProjectedPt(tp) ? tp : null;
      if (!anchor && _boxTop[i]) anchor = _boxTop[i];
    }
  } else {
    let proj;
    try {
      proj = api.worldToScreenBatch(_boxFlat);
    } catch (_) {
      return null;
    }
    if (!proj) return null;
    for (let i = 0; i < 4; i++) {
      _boxBottom[i] = isValidProjectedPt(proj[i]) ? proj[i] : null;
      _boxTop[i] = isValidProjectedPt(proj[i + 4]) ? proj[i + 4] : null;
      if (!anchor && _boxTop[i]) anchor = _boxTop[i];
    }
  }
  if (!anchor) {
    for (let i = 0; i < 4; i++) {
      if (_boxBottom[i]) {
        anchor = _boxBottom[i];
        break;
      }
    }
  }

  const col = colorToU32(color, opacity);
  const thick = currentSettings.lineThickness;
  for (let i = 0; i < 4; i++) {
    const nxt = (i + 1) & 3;
    if (_boxBottom[i] && _boxBottom[nxt]) dl.addLine(_boxBottom[i], _boxBottom[nxt], col, thick);
    if (_boxTop[i] && _boxTop[nxt]) dl.addLine(_boxTop[i], _boxTop[nxt], col, thick);
    if (_boxBottom[i] && _boxTop[i]) dl.addLine(_boxBottom[i], _boxTop[i], col, thick);
  }
  return anchor;
}

function draw2DCircle(dl, pos, entity, color, opacity) {
  let r = currentSettings.circleRadius;
  if (currentSettings.useBoundsForSize && entity.boundsZ > 0) {
    r = Math.max(8, Math.min(50, entity.boundsZ * 0.4));
  }
  dl.addCircle(pos, r, colorToU32(color, opacity), 16, currentSettings.lineThickness);
  return _setV2(_espLabelPos, pos.x, pos.y - r - 5);
}

function draw2DBox(dl, pos, entity, color, opacity) {
  const w = currentSettings.circleRadius * 2;
  const h =
    currentSettings.useBoundsForSize && entity.boundsZ > 0
      ? Math.max(30, Math.min(150, entity.boundsZ * 1.5))
      : currentSettings.boxHeight;

  dl.addRect(
    _setV2(_espPtA, pos.x - w / 2, pos.y - h),
    _setV2(_espPtB, pos.x + w / 2, pos.y),
    colorToU32(color, opacity),
    0,
    0,
    currentSettings.lineThickness
  );
  return _setV2(_espLabelPos, pos.x, pos.y - h - 5);
}

function drawDot(dl, pos, color, opacity) {
  dl.addCircleFilled(pos, 5, colorToU32(color, opacity), 8);
  return _setV2(_espLabelPos, pos.x, pos.y - 10);
}

function drawLineToEntity(dl, player, entity, catSettings, cachedPlayerPos = null, preprojectedPos = undefined) {
  if (!currentSettings.lineEnabled || !catSettings.showLine) return;

  const lineColor = catSettings.lineColor || catSettings.color;
  const playerPos = cachedPlayerPos || w2s(player.worldX, player.worldY, player.worldZ || player.terrainHeight || 0);
  if (!playerPos) return;

  const screenW = _screenW;
  const screenH = _screenH;
  const margin = 50;

  const entityScreenPos =
    preprojectedPos !== undefined
      ? preprojectedPos
      : w2s(entity.worldX, entity.worldY, getEntityZ(entity, catSettings));

  const dx = entity.worldX - player.worldX;
  const dy = entity.worldY - player.worldY;
  const worldDist = Math.sqrt(dx * dx + dy * dy);

  const fadeStart = Number(currentSettings.lineFadeStart) || 0;
  const fadeEnd = Math.max(fadeStart + 1, Number(currentSettings.lineFadeEnd) || fadeStart + 100);
  let fadeMult = 1.0;
  if (worldDist > fadeStart) {
    fadeMult = Math.max(0, 1.0 - (worldDist - fadeStart) / (fadeEnd - fadeStart));
  }
  if (fadeMult <= 0.01) return;

  const thickness = currentSettings.espLineThickness || 1.5;
  const startOffset = currentSettings.lineStartOffset;

  const isOffscreen =
    !entityScreenPos ||
    entityScreenPos.x < margin ||
    entityScreenPos.x > screenW - margin ||
    entityScreenPos.y < margin ||
    entityScreenPos.y > screenH - margin;

  if (isOffscreen && currentSettings.lineShowOffscreen) {
    const angle = Math.atan2(dy, dx);
    const lineLen = currentSettings.lineOffscreenLength;
    const testWorld = w2s(
      player.worldX + Math.cos(angle) * 50,
      player.worldY + Math.sin(angle) * 50,
      player.worldZ || player.terrainHeight || 0
    );

    if (testWorld) {
      const screenDirX = testWorld.x - playerPos.x;
      const screenDirY = testWorld.y - playerPos.y;
      const screenDirLen = Math.sqrt(screenDirX * screenDirX + screenDirY * screenDirY);
      if (screenDirLen > 0) {
        const normX = screenDirX / screenDirLen;
        const normY = screenDirY / screenDirLen;
        const startX = playerPos.x + normX * startOffset;
        const startY = playerPos.y + normY * startOffset;
        const endX = playerPos.x + normX * (startOffset + lineLen);
        const endY = playerPos.y + normY * (startOffset + lineLen);
        const col = colorToU32(lineColor, fadeMult);

        dl.addLine(_setV2(_espPtA, startX, startY), _setV2(_espPtB, endX, endY), col, thickness);
        const arrowSize = Number(currentSettings.lineArrowSize ?? 0);
        if (arrowSize > 0) {
          const arrowAngle = 0.5;
          dl.addLine(
            _setV2(_espPtA, endX, endY),
            _setV2(
              _espPtB,
              endX - normX * arrowSize + normY * arrowSize * arrowAngle,
              endY - normY * arrowSize - normX * arrowSize * arrowAngle
            ),
            col,
            thickness
          );
          dl.addLine(
            _setV2(_espPtA, endX, endY),
            _setV2(
              _espPtB,
              endX - normX * arrowSize - normY * arrowSize * arrowAngle,
              endY - normY * arrowSize + normX * arrowSize * arrowAngle
            ),
            col,
            thickness
          );
        }
        dl.addText(Math.round(worldDist).toString(), _setV2(_espPtA, endX + 10, endY - 5), col);

        if ((entity.rarity || 0) >= 3 || entity.chestIsStrongbox) {
          _lineFarTarget.x = playerPos.x + normX * screenW;
          _lineFarTarget.y = playerPos.y + normY * screenH;
          _lineViewportRect.w = screenW;
          _lineViewportRect.h = screenH;
          _lineEdgeOpts.icon = entity.chestIsStrongbox ? 'chest' : 'boss';
          drawEdgePointer(dl, playerPos, _lineFarTarget, _lineViewportRect, col, _lineEdgeOpts);
        }
      }
    }
  } else if (entityScreenPos) {
    const sdx = entityScreenPos.x - playerPos.x;
    const sdy = entityScreenPos.y - playerPos.y;
    const screenDist = Math.sqrt(sdx * sdx + sdy * sdy);

    if (screenDist > startOffset + 10) {
      const normX = sdx / screenDist;
      const normY = sdy / screenDist;

      const startX = playerPos.x + normX * startOffset;
      const startY = playerPos.y + normY * startOffset;

      const col = colorToU32(lineColor, fadeMult);

      if (currentSettings.lineStyle === 1) {
        const segments = 8;
        for (let i = 0; i < segments; i++) {
          const t1 = i / segments;
          const t2 = (i + 1) / segments;
          const x1 = startX + (entityScreenPos.x - startX) * t1;
          const y1 = startY + (entityScreenPos.y - startY) * t1;
          const x2 = startX + (entityScreenPos.x - startX) * t2;
          const y2 = startY + (entityScreenPos.y - startY) * t2;
          const segAlpha = 1.0 - t1 * 0.7;
          const segCol = colorToU32(lineColor, fadeMult * segAlpha);
          dl.addLine(_setV2(_espPtA, x1, y1), _setV2(_espPtB, x2, y2), segCol, thickness);
        }
      } else if (currentSettings.lineStyle === 2) {
        const dashLen = 10;
        const gapLen = 5;
        let pos = 0;
        let drawing = true;
        while (pos < screenDist - startOffset) {
          const len = drawing ? dashLen : gapLen;
          const nextPos = Math.min(pos + len, screenDist - startOffset);
          if (drawing) {
            const x1 = startX + normX * pos;
            const y1 = startY + normY * pos;
            const x2 = startX + normX * nextPos;
            const y2 = startY + normY * nextPos;
            dl.addLine(_setV2(_espPtA, x1, y1), _setV2(_espPtB, x2, y2), col, thickness);
          }
          pos = nextPos;
          drawing = !drawing;
        }
      } else {
        dl.addLine(_setV2(_espPtA, startX, startY), entityScreenPos, col, thickness);
      }
    }
  }
}

const CULL_THRESHOLDS = [0.3, 0.2, 0.1, 0.05];

const _dpsTrack = new Map();
const _outOfBubbleCache = new Map();
const OUT_OF_BUBBLE_CACHE_MAX = 256;
function _evictOldestOutOfBubble() {
  if (_outOfBubbleCache.size < OUT_OF_BUBBLE_CACHE_MAX) return;
  const oldest = _outOfBubbleCache.keys().next().value;
  if (oldest !== undefined) _outOfBubbleCache.delete(oldest);
}
const _rareMonsterModsCache = new Map();
const _rareAlertMemo = new Map();
const _bossTrailState = new Map();
const _bossIntelCache = new Map();
const _bossFreezeCache = new Map();
const _bossHudTextCache = new Map();
const _animLabelCache = new Map();
const _rareBadgeTextCache = new Map();
let _rareModScanAt = 0;
let _sekHudFrame = -100;
let _sekHonourText = '';
let _sekKeysText = '';
let _areaStaticPois = [];
let _completedPoiCells = [];
let _areaPoisKey = '';
let _areaPoisLoadedAt = 0;
let _areaPoisAttempts = 0;
let _areaPoisForcedOnTab = false;
let _minimapIconsForcedOnTab = false;
let _areaBordersRevealed = false;
let _areaBordersRevealAt = 0;
let _areaBordersRevealAttempts = 0;
let _minimapIconsCache = [];
let _minimapIconsFrame = -100;
let _lastOutOfBubbleIngestFrame = -100;
const _lmDrawList = [];
const _lmSeenIds = new Set();
function _pushUnseenOutOfBubble(cached, id) {
  if (!_lmSeenIds.has(id)) _lmDrawList.push(cached);
}
const _espBatchCoords = [];
const _catPackedColors = new WeakMap();
const _groundItemLabelCache = new Map();
const _groundItemLabelMisses = new Map();
const GROUND_LABEL_RETRY_MS = 1000;
const GROUND_LABEL_MAX_TRIES = 3;
const U32_LOOT_BG = colorToU32([0.05, 0.06, 0.09, 0.9]);
const U32_LOOT_GOLD = colorToU32([0.98, 0.8, 0.24, 0.98]);
const U32_LOOT_UNIQ = colorToU32([0.98, 0.56, 0.16, 0.98]);
const U32_LOOT_CYAN = colorToU32([0.36, 0.84, 0.98, 0.95]);
const U32_BUFF_BG = colorToU32([0.06, 0.05, 0.09, 0.88]);
const U32_BUFF_CRIT = colorToU32([1.0, 0.34, 0.34, 0.96]);
const U32_BUFF_WARN = colorToU32([0.98, 0.76, 0.22, 0.96]);
const U32_BUFF_VIOLET = colorToU32([0.76, 0.52, 1.0, 0.96]);
const U32_PATH_GOLD = colorToU32([0.96, 0.8, 0.28, 0.76]);
const U32_PATH_CYAN = colorToU32([0.32, 0.86, 0.98, 0.72]);
const U32_PATH_EMERALD = colorToU32([0.28, 0.92, 0.62, 0.78]);
let _pinnedObjectiveId = null;

function getPackedCatColors(catSettings) {
  let rec = _catPackedColors.get(catSettings);
  if (rec && rec.ver === _catColorVersion) return rec;
  rec = {
    ver: _catColorVersion,
    barBg: colorToU32(catSettings.colorBarBg),
    barBgDim: colorToU32(catSettings.colorBarBg, 0.45),
    hp: colorToU32(catSettings.colorHP),
    hpDim: colorToU32(catSettings.colorHP, 0.45),
    es: colorToU32(catSettings.colorES),
    esDim: colorToU32(catSettings.colorES, 0.45),
    esStrip: colorToU32(catSettings.colorES, 0.92),
    esStripDim: colorToU32(catSettings.colorES, 0.45 * 0.92),
    mana: colorToU32(catSettings.colorMana),
    rage: colorToU32(catSettings.colorRage || FALLBACK_RAGE_COLOR),
    tick: colorToU32(_scratchTickColor),
    tickDim: colorToU32(_scratchTickColor, 0.45),
    cullTick: colorToU32(_scratchCullTick),
    cullTickDim: colorToU32(_scratchCullTick, 0.45),
    cullBorder: colorToU32(_scratchCullBorder),
    cullBorderDim: colorToU32(_scratchCullBorder, 0.45),
    normBorder: colorToU32(_scratchNormBorder),
    normBorderDim: colorToU32(_scratchNormBorder, 0.45),
    dpsDmg: colorToU32(_scratchDpsDmg),
    dpsDmgDim: colorToU32(_scratchDpsDmg, 0.45),
    dpsHeal: colorToU32(_scratchDpsHeal),
    dpsHealDim: colorToU32(_scratchDpsHeal, 0.45),
  };
  _catPackedColors.set(catSettings, rec);
  return rec;
}

const U32_BOSS_FRZ_ACTIVE = colorToU32([0.45, 0.92, 1.0, 0.96]);
const U32_BOSS_FRZ_PRIMED = colorToU32([0.62, 0.85, 1.0, 0.92]);
const U32_BOSS_FRZ_BUILD = colorToU32([0.28, 0.72, 0.95, 0.85]);
const U32_BOSS_TRAIL = colorToU32([0.98, 0.72, 0.62, 0.78]);

const _checkpointStateCache = new Map();
const _lmItemPool = [];
let _objTargetsMemoKey = '';
let _objTargetsMemoRows = [];

export function clearEspAreaCaches() {
  _dpsTrack.clear();
  _outOfBubbleCache.clear();
  _checkpointStateCache.clear();
  _rareMonsterModsCache.clear();
  _rareAlertMemo.clear();
  _bossTrailState.clear();
  _bossIntelCache.clear();
  _bossFreezeCache.clear();
  _bossHudTextCache.clear();
  _animLabelCache.clear();
  _rareBadgeTextCache.clear();
  _entityMetaCache.clear();
  _groundItemLabelCache.clear();
  _groundItemLabelMisses.clear();
  _areaStaticPois = [];
  _completedPoiCells = [];
  _areaPoisKey = '';
  _areaPoisLoadedAt = 0;
  _areaPoisAttempts = 0;
  _areaPoisForcedOnTab = false;
  _minimapIconsForcedOnTab = false;
  _areaBordersRevealed = false;
  _areaBordersRevealAt = 0;
  _areaBordersRevealAttempts = 0;
  _pinnedObjectiveId = null;
  _objTargetsMemoKey = '';
  _objTargetsMemoRows = [];
  _minimapIconsCache = [];
  _minimapIconsFrame = -100;
  _lastOutOfBubbleIngestFrame = -100;
  _rareModScanAt = 0;
  _sekHonourText = '';
  _sekKeysText = '';
  _sekHudFrame = -100;
}

if (typeof POE2Cache.onAreaChange === 'function') {
  if (typeof globalThis.__poe2EspAreaUnsub === 'function') {
    try {
      globalThis.__poe2EspAreaUnsub();
    } catch (_) {}
  }
  globalThis.__poe2EspAreaUnsub = POE2Cache.onAreaChange(() => {
    clearEspAreaCaches();
  });
}

export function markPoiCellCompleted(gx, gy, label = '') {
  if (!Number.isFinite(gx) || !Number.isFinite(gy)) return;
  for (let i = 0; i < _completedPoiCells.length; i++) {
    const c = _completedPoiCells[i];
    if ((!label || !c.label || c.label === label) && (c.gx - gx) * (c.gx - gx) + (c.gy - gy) * (c.gy - gy) <= 64) {
      return;
    }
  }
  if (_completedPoiCells.length < 256) {
    _completedPoiCells.push({ gx, gy, label: String(label || '') });
  }
}

export function isPoiCellCompleted(gx, gy, label = '') {
  if (_completedPoiCells.length === 0 || !Number.isFinite(gx) || !Number.isFinite(gy)) return false;
  for (let i = 0; i < _completedPoiCells.length; i++) {
    const c = _completedPoiCells[i];
    if (label && c.label && c.label !== label) continue;
    const dx = c.gx - gx;
    const dy = c.gy - gy;
    if (dx * dx + dy * dy <= 64) return true;
  }
  return false;
}

onSessionReset(() => {
  clearEspAreaCaches();
  actionNameCache.clear();
  persistDirtyEspSettingsToOwner();
  currentPlayerName = '';
  _settingsDirty = false;
  _frameHasMouse = false;
  _frameNowSec = 0;
  _frameNowMs = 0;
  debugStats.total = 0;
  debugStats.filtered = 0;
  debugStats.errors.length = 0;
});

const DPS_RING = 16;
function updateAndReadEntityDps(entity, nowMs) {
  if (!entity || entity.isPreview || !entity.id || (entity.rarity || 0) < 2) return 0;
  const ehp = Math.max(0, (entity.healthCurrent || 0) + (entity.esCurrent || 0));
  let rec = _dpsTrack.get(entity.id);
  if (!rec) {
    if (_dpsTrack.size > 256) _dpsTrack.clear();
    rec = { t: new Float64Array(DPS_RING), e: new Float64Array(DPS_RING), head: 0, len: 1, lastSample: nowMs, dps: 0 };
    rec.t[0] = nowMs;
    rec.e[0] = ehp;
    _dpsTrack.set(entity.id, rec);
    return 0;
  }
  if (nowMs - rec.lastSample >= 200) {
    rec.lastSample = nowMs;
    if (rec.len === DPS_RING) {
      rec.head = (rec.head + 1) % DPS_RING;
      rec.len--;
    }
    const w = (rec.head + rec.len) % DPS_RING;
    rec.t[w] = nowMs;
    rec.e[w] = ehp;
    rec.len++;
    const cutoff = nowMs - 2000;
    while (rec.len > 2 && rec.t[rec.head] < cutoff) {
      rec.head = (rec.head + 1) % DPS_RING;
      rec.len--;
    }
    const lastIdx = (rec.head + rec.len - 1) % DPS_RING;
    const dt = (rec.t[lastIdx] - rec.t[rec.head]) * 0.001;
    rec.dps = dt >= 0.2 ? (rec.e[rec.head] - rec.e[lastIdx]) / dt : 0;
  }
  return rec.dps;
}

function formatCompactDps(dps) {
  const abs = Math.abs(dps);
  if (abs < 10) return '';
  const sign = dps >= 0 ? '-' : '+';
  if (abs >= 1e6) return `${sign}${(abs / 1e6).toFixed(1)}M/s`;
  if (abs >= 1e3) return `${sign}${(abs / 1e3).toFixed(1)}k/s`;
  return `${sign}${Math.round(abs)}/s`;
}

function isEntityDeadOrZeroHp(e) {
  if (!e || typeof e !== 'object') return true;
  if (e.isDead === true) return true;
  if (e.entityType === 'Monster' && e.healthMax > 0 && (e.healthCurrent ?? 1) <= 0) return true;
  return false;
}

function isFriendlyOrHiddenMonster(e) {
  if (!e || typeof e !== 'object') return true;
  if (
    e.entityType === 'MonsterFriendly' ||
    e.entitySubtype === 'MonsterFriendly' ||
    e.reaction === 1 ||
    e.isFriendly === true ||
    e.isAllied === true ||
    e.isMine === true ||
    e.isHostile === false
  ) {
    return true;
  }
  if (e.isHiddenMonster === true) return true;
  return false;
}

function getCullThreshold(entity) {
  if (
    entity.entityType !== 'Monster' ||
    isFriendlyOrHiddenMonster(entity) ||
    !entity.isAlive ||
    isEntityDeadOrZeroHp(entity)
  ) {
    return 0;
  }
  const r = entity.rarity !== undefined ? entity.rarity : 0;
  const base =
    r >= 3 ? CULL_THRESHOLDS[3] : r === 2 ? CULL_THRESHOLDS[2] : r === 1 ? CULL_THRESHOLDS[1] : CULL_THRESHOLDS[0];
  const bonus = Math.max(0, Number(currentSettings.cullBonusPct) || 0);
  return Math.min(0.95, base * (1 + bonus / 100));
}

function drawEntitySecondaryBars(dl, x, currentY, w, h, barSpacing, entity, catSettings, pc) {
  let y = currentY;
  if (catSettings.showMana && entity.manaMax > 0) {
    const manaPct = Math.max(0, Math.min(1, (entity.manaCurrent || 0) / entity.manaMax));
    const manaH = h * 0.6;
    _espPtA.x = x;
    _espPtA.y = y;
    _espPtB.x = x + w;
    _espPtB.y = y + manaH;
    dl.addRectFilled(_espPtA, _espPtB, pc.barBg);
    _espPtB.x = x + w * manaPct;
    dl.addRectFilled(_espPtA, _espPtB, pc.mana);
    _espPtB.x = x + w;
    dl.addRect(_espPtA, _espPtB, U32_BORDER_30, 0, 0, 1);
    y += manaH + barSpacing;
  }

  if (catSettings.showRage && entity.rageMax > 0) {
    const ragePct = Math.max(0, Math.min(1, (entity.rageCurrent || 0) / entity.rageMax));
    const rageH = h * 0.6;
    _espPtA.x = x;
    _espPtA.y = y;
    _espPtB.x = x + w;
    _espPtB.y = y + rageH;
    dl.addRectFilled(_espPtA, _espPtB, pc.barBg);
    _espPtB.x = x + w * ragePct;
    dl.addRectFilled(_espPtA, _espPtB, pc.rage);
    _espPtB.x = x + w;
    dl.addRect(_espPtA, _espPtB, U32_BORDER_30, 0, 0, 1);
    y += rageH + barSpacing;
  }
  return y;
}

const _chunkTickP0 = { x: 0, y: 0 };
const _chunkTickP1 = { x: 0, y: 0 };
const _chunkTickOpts = { ticks: _CHUNK_TICKS, majorCol: 0, thickness: 1.0 };
const _distLabelCache = [];
function _distLabel(d) {
  const n = Math.round(d);
  if (n >= 0 && n < 2048) {
    let s = _distLabelCache[n];
    if (s === undefined) {
      s = String(n);
      _distLabelCache[n] = s;
    }
    return s;
  }
  return d.toFixed(0);
}

function _w227CullTickX(x, w, cullThresh, hpMax, esMax) {
  const lifeShare = currentSettings.combineLifeAndEs && esMax > 0 ? hpMax / (hpMax + esMax) : 1;
  return x + w * cullThresh * lifeShare;
}

function drawEntityBars(dl, x, y, w, h, entity, catSettings) {
  let currentY = y;
  const barSpacing = 2;
  const isHovered = _frameHasMouse
    ? _frameMouseX >= x && _frameMouseX <= x + w && _frameMouseY >= y && _frameMouseY <= y + h + 4
    : typeof ImGui.isMouseHoveringRect === 'function' &&
      ImGui.isMouseHoveringRect({ x, y }, { x: x + w, y: y + h + 4 });
  const hoverDim = isHovered ? 0.45 : 1.0;
  const pc = getPackedCatColors(catSettings);

  if (catSettings.showHealth && entity.healthMax > 0) {
    const hpCur = Math.max(0, entity.healthCurrent || 0);
    const hpMax = Math.max(1, entity.healthMax);
    const esCur = catSettings.showES && entity.esMax > 0 ? Math.max(0, entity.esCurrent || 0) : 0;
    const esMax = catSettings.showES && entity.esMax > 0 ? Math.max(0, entity.esMax) : 0;
    const hpPct = Math.max(0, Math.min(1, hpCur / hpMax));
    const cullThresh = getCullThreshold(entity);
    const inCullRange = cullThresh > 0 && hpPct > 0 && hpPct <= cullThresh;

    _espPtA.x = x;
    _espPtA.y = currentY;
    _espPtB.x = x + w;
    _espPtB.y = currentY + h;
    dl.addRectFilled(_espPtA, _espPtB, isHovered ? pc.barBgDim : pc.barBg);

    let hpColU32 = isHovered ? pc.hpDim : pc.hp;
    if (inCullRange && currentSettings.showCullFlash !== false) {
      const tSec = _frameNowSec > 0 ? _frameNowSec : getTimeSec();
      const pulse = 0.5 + 0.5 * Math.sin(tSec * 14.0);
      _scratchCullColor[1] = 0.2 + 0.65 * pulse;
      _scratchCullColor[3] = Math.max(0.85, catSettings.colorHP?.[3] ?? 1.0);
      hpColU32 = colorToU32(_scratchCullColor, hoverDim);
    }

    if (currentSettings.combineLifeAndEs && esMax > 0) {
      const totalMax = hpMax + esMax;
      const hpW = w * (hpCur / totalMax);
      const esW = w * (esCur / totalMax);
      if (hpW > 0.5) {
        _espPtB.x = x + hpW;
        dl.addRectFilled(_espPtA, _espPtB, hpColU32);
      }
      if (esW > 0.5) {
        _espPtA.x = x + hpW;
        _espPtB.x = x + hpW + esW;
        dl.addRectFilled(_espPtA, _espPtB, isHovered ? pc.esDim : pc.es);
        _espPtA.x = x;
      }
    } else {
      _espPtB.x = x + w * hpPct;
      dl.addRectFilled(_espPtA, _espPtB, hpColU32);
      if (esMax > 0 && esCur > 0) {
        const esPct = Math.min(1, esCur / esMax);
        const esH = Math.max(2, Math.round(h * 0.36));
        _espPtB.x = x + w * esPct;
        _espPtB.y = currentY + esH;
        dl.addRectFilled(_espPtA, _espPtB, isHovered ? pc.esStripDim : pc.esStrip);
        _espPtB.y = currentY + h;
      }
    }

    if (currentSettings.showChunkTicks !== false && (entity.rarity || 0) >= 2 && w >= 40) {
      _chunkTickOpts.majorCol = isHovered ? pc.tickDim : pc.tick;
      drawLinearGraduation(
        dl,
        _setV2(_chunkTickP0, x, currentY + Math.floor(h * 0.45)),
        _setV2(_chunkTickP1, x + w, currentY + h),
        _chunkTickOpts
      );
    }

    if (cullThresh > 0 && currentSettings.showCullThreshold !== false) {
      const tickX = _w227CullTickX(x, w, cullThresh, hpMax, esMax);
      _espPtA.x = tickX;
      _espPtB.x = tickX;
      dl.addLine(_espPtA, _espPtB, isHovered ? pc.cullTickDim : pc.cullTick, 1.5);
      _espPtA.x = x;
    }

    const borderCol =
      inCullRange && currentSettings.showCullFlash !== false
        ? isHovered
          ? pc.cullBorderDim
          : pc.cullBorder
        : isHovered
          ? pc.normBorderDim
          : pc.normBorder;
    _espPtB.x = x + w;
    dl.addRect(_espPtA, _espPtB, borderCol, 0, 0, inCullRange ? 1.5 : 1);
    if (inCullRange && currentSettings.showCullFlash !== false) {
      _espPtA.x = x + w + 3;
      _espPtA.y = currentY - 2;
      dl.addText('CULL', _espPtA, isHovered ? pc.cullBorderDim : pc.cullBorder);
    } else if (currentSettings.showLiveDps !== false && (entity.rarity || 0) >= 2 && !entity.isPreview) {
      const dps = updateAndReadEntityDps(entity, _frameNowMs > 0 ? _frameNowMs : Date.now());
      const dpsTxt = formatCompactDps(dps);
      if (dpsTxt) {
        const dpsCol = dps >= 0 ? (isHovered ? pc.dpsDmgDim : pc.dpsDmg) : isHovered ? pc.dpsHealDim : pc.dpsHeal;
        _espPtA.x = x + w + 4;
        _espPtA.y = currentY - 2;
        dl.addText(rawDrawText(dpsTxt), _espPtA, dpsCol);
      }
    }
    currentY += h + barSpacing;
  } else if (catSettings.showES && entity.esMax > 0) {
    const esPct = Math.max(0, Math.min(1, (entity.esCurrent || 0) / entity.esMax));
    _espPtA.x = x;
    _espPtA.y = currentY;
    _espPtB.x = x + w;
    _espPtB.y = currentY + h;
    dl.addRectFilled(_espPtA, _espPtB, pc.barBg);
    _espPtB.x = x + w * esPct;
    dl.addRectFilled(_espPtA, _espPtB, pc.es);
    _espPtB.x = x + w;
    dl.addRect(_espPtA, _espPtB, U32_BORDER_30, 0, 0, 1);
    currentY += h + barSpacing;
  }

  return drawEntitySecondaryBars(dl, x, currentY, w, h, barSpacing, entity, catSettings, pc);
}

function drawEntityShape(dl, entity, screenPos, color, opacity, mode, catSettings, isGe = false) {
  switch (mode) {
    case RENDER.CIRCLE_3D:
      return draw3DCircle(dl, entity, color, opacity, false, catSettings, isGe) || screenPos;
    case RENDER.CIRCLE_3D_FILLED:
      return draw3DCircle(dl, entity, color, opacity, true, catSettings, isGe) || screenPos;
    case RENDER.BOX_3D:
      return draw3DBox(dl, entity, color, opacity, catSettings, isGe) || screenPos;
    case RENDER.BOX_2D:
      return draw2DBox(dl, screenPos, entity, color, opacity);
    case RENDER.CIRCLE_2D:
      return draw2DCircle(dl, screenPos, entity, color, opacity);
    case RENDER.DOT:
      return drawDot(dl, screenPos, color, opacity);
    case RENDER.HP_BAR_ONLY:
      return _setV2(_espLabelPos, screenPos.x, screenPos.y - 20);
    default:
      return screenPos;
  }
}

const _animLabelScratch = {
  mode: -1,
  animId: 0,
  name: null,
  base: '',
  cs: -1,
  hasRem: false,
  disp: '',
  act: null,
  actStr: '',
};
function _animLabelRec(entity) {
  const key = entity.id || 0;
  if (!key) {
    _animLabelScratch.mode = -1;
    _animLabelScratch.act = null;
    return _animLabelScratch;
  }
  let rec = _animLabelCache.get(key);
  if (rec === undefined) {
    if (_animLabelCache.size >= 512) _animLabelCache.clear();
    rec = { mode: -1, animId: 0, name: null, base: '', cs: -1, hasRem: false, disp: '', act: null, actStr: '' };
    _animLabelCache.set(key, rec);
  }
  return rec;
}

function drawEntityAnimLabel(dl, entity, screenPos, labelPos, catSettings, entityActionName) {
  const animMode = catSettings.showAnimation;
  if (
    !animMode ||
    animMode === ANIM_DISPLAY.NONE ||
    (!entity.hasActor && !isUserPtr(entity.actorComponentPtr) && !entity.hasAnimated)
  )
    return;

  const animColor = catSettings.colorAnimation || FALLBACK_ANIM_COLOR;
  const animatedId = entity.animatedAnimId || 0;
  const actorId = entity.currentAnimationId || 0;

  let animId = 0;
  let animProgress = 0;
  let animDuration = 0;
  if (animatedId > 0) {
    animId = animatedId;
    animProgress = entity.animatedProgress || 0;
    animDuration = entity.animatedDuration || 0;
  } else if (actorId > 0) {
    animId = actorId;
    animProgress = entity.animCtrlElapsed !== undefined ? entity.animCtrlElapsed : entity.animationProgress || 0;
    animDuration = entity.animationDuration || 0;
  }
  if (animId <= 0) return;

  const rec = _animLabelRec(entity);
  const rawName = entity.animationName || null;

  if (animMode === ANIM_DISPLAY.PROGRESS_BAR) {
    const barW = 50;
    const barH = 4;
    const barX = screenPos.x - barW * 0.5;
    const barY = labelPos.y - 28;
    const barPct = animDuration > 0 ? Math.max(0, Math.min(1, animProgress / animDuration)) : 0;
    dl.addRectFilled(_setV2(_espPtA, barX, barY), _setV2(_espPtB, barX + barW, barY + barH), U32_BAR_BG_DARK);
    dl.addRectFilled(
      _espPtA,
      _setV2(_espPtB, barX + barW * barPct, barY + barH),
      animDuration > 0 ? U32_ANIM_OK : colorToU32(animColor)
    );
    dl.addRect(_espPtA, _setV2(_espPtB, barX + barW, barY + barH), U32_BORDER_30, 0, 0, 1);

    const remaining = entity.animCtrlRemaining || 0;
    const hasRem = animDuration > 0;
    const cs = hasRem ? Math.round(remaining * 100) : -1;
    if (rec.mode !== animMode || rec.animId !== animId || rec.name !== rawName) {
      rec.mode = animMode;
      rec.animId = animId;
      rec.name = rawName;
      rec.base = rawName || `Anim_${animId}`;
      rec.cs = NaN;
    }
    if (rec.cs !== cs || rec.hasRem !== hasRem) {
      rec.cs = cs;
      rec.hasRem = hasRem;
      rec.disp = hasRem ? `${rec.base} (${remaining.toFixed(2)}s)` : rec.base;
    }
    const displayText = rec.disp;
    dl.addText(displayText, _setV2(_espPtA, screenPos.x - displayText.length * 2.5, barY - 12), colorToU32(animColor));
    return;
  }

  if (rec.mode !== animMode || rec.animId !== animId || rec.name !== rawName) {
    rec.mode = animMode;
    rec.animId = animId;
    rec.name = rawName;
    rec.base = getAnimationText(entity, animMode) || '';
    rec.cs = NaN;
  }
  const animText = rec.base;
  if (!animText) return;
  const remaining = entity.animCtrlRemaining || 0;
  const hasRem = entity.animationDuration > 0 && remaining > 0;
  const cs = hasRem ? Math.round(remaining * 100) : -1;
  if (rec.cs !== cs || rec.hasRem !== hasRem) {
    rec.cs = cs;
    rec.hasRem = hasRem;
    rec.disp = hasRem ? `${animText} ${remaining.toFixed(2)}s` : animText;
  }
  const displayText = rec.disp;
  const textY = catSettings.showName ? labelPos.y - 26 : labelPos.y - 14;
  dl.addText(displayText, _setV2(_espPtA, screenPos.x - displayText.length * 2.5, textY), colorToU32(animColor));
  if (entityActionName) {
    if (rec.act !== entityActionName) {
      rec.act = entityActionName;
      rec.actStr = `[${entityActionName}]`;
    }
    const actionText = rec.actStr;
    dl.addText(actionText, _setV2(_espPtA, screenPos.x - actionText.length * 2.5, textY + 10), U32_ACTION_ORANGE);
  }
}

function drawEnemyActionReadout(dl, entity, screenPos, entityActionName) {
  if (
    !currentSettings.showEnemyActionNames ||
    isFriendlyOrHiddenMonster(entity) ||
    !entity.hasActiveAction ||
    !entityActionName
  )
    return;
  const actionY = screenPos.y + 25;
  const actionColor = currentSettings.colorEnemyActionText || FALLBACK_ACTION_TEXT_COLOR;
  dl.addText(
    entityActionName,
    _setV2(_espPtA, screenPos.x - entityActionName.length * 3, actionY),
    colorToU32(actionColor)
  );

  const duration = Number(entity.animationDuration || entity.animatedDuration || 0);
  const elapsed =
    entity.animCtrlElapsed !== undefined
      ? Number(entity.animCtrlElapsed) || 0
      : Number(entity.animatedProgress ?? entity.animationProgress ?? 0) || 0;
  if (!(duration > 0)) return;

  const remaining =
    entity.animCtrlRemaining !== undefined ? Number(entity.animCtrlRemaining) || 0 : Math.max(0, duration - elapsed);
  const timerText = `${remaining.toFixed(2)}s / ${duration.toFixed(2)}s`;
  dl.addText(timerText, _setV2(_espPtA, screenPos.x - timerText.length * 2.5, actionY + 11), U32_ACTION_TIMER);

  const barW = 50;
  const barH = 3;
  const barX = screenPos.x - barW * 0.5;
  const barY = actionY + 24;
  const pct = Math.max(0, Math.min(1, elapsed / duration));
  dl.addRectFilled(_setV2(_espPtA, barX, barY), _setV2(_espPtB, barX + barW, barY + barH), U32_BAR_BG_DARK);
  dl.addRectFilled(_espPtA, _setV2(_espPtB, barX + barW * pct, barY + barH), U32_ACTION_BAR_FILL);
  dl.addRect(_espPtA, _setV2(_espPtB, barX + barW, barY + barH), U32_BORDER_30, 0, 0, 1);
}

function drawEnemyTargetingVector(dl, entity, player, screenPos, wz, cachedPlayerPos) {
  if (!currentSettings.showEnemyTargetingLines || isFriendlyOrHiddenMonster(entity) || !entity.hasActiveAction) return;
  if (!isValidActionDestination(entity, entity.actionTargetX, entity.actionTargetY, _W227_DEST_ANY_DIST)) return;

  const lineThickness = currentSettings.enemyTargetLineThickness || 2.0;
  const lineOpacity = currentSettings.enemyTargetLineOpacity || 0.7;
  const targetWorldX = entity.actionTargetX * GRID_TO_WORLD_RATIO;
  const targetWorldY = entity.actionTargetY * GRID_TO_WORLD_RATIO;
  const isTargetingPlayer =
    Math.abs(player.worldX - targetWorldX) < 100 && Math.abs(player.worldY - targetWorldY) < 100;

  if (isTargetingPlayer) {
    const playerScreenPos = cachedPlayerPos || w2s(player.worldX, player.worldY, player.worldZ || 0);
    if (!playerScreenPos) return;
    const baseColor = currentSettings.colorEnemyTargetingYou || FALLBACK_TARGET_YOU_COLOR;
    dl.addLine(screenPos, playerScreenPos, colorToU32(baseColor, lineOpacity), lineThickness);
    return;
  }

  const targetScreenPos = w2s(targetWorldX, targetWorldY, wz);
  if (!targetScreenPos) return;
  const baseColor = currentSettings.colorEnemyTargetingGround || FALLBACK_TARGET_GROUND_COLOR;
  dl.addLine(screenPos, targetScreenPos, colorToU32(baseColor, lineOpacity), lineThickness);
  dl.addCircleFilled(targetScreenPos, 5, colorToU32(baseColor, lineOpacity * 0.6));

  if (!currentSettings.showActionAoE || !(entity.actionSkillAoE > 0)) return;
  const aoeWorldRadius = entity.actionSkillAoE * (currentSettings.aoeScaleFactor || 1.0);
  const edgeScreenPos = w2s(targetWorldX + aoeWorldRadius, targetWorldY, wz);
  if (!edgeScreenPos) return;
  const screenRadius = Math.abs(edgeScreenPos.x - targetScreenPos.x);
  if (screenRadius > 5 && screenRadius < 500) {
    dl.addCircle(targetScreenPos, screenRadius, U32_AOE_STROKE, 32, 2);
    dl.addCircleFilled(targetScreenPos, screenRadius, U32_AOE_FILL, 32);
  }
}

function drawEntityESPFast(
  entity,
  player,
  dl,
  catSettings,
  cachedPlayerPos = null,
  preprojectedPos = undefined,
  cachedDisplayName = null
) {
  const isGe = getEntityStaticMeta(entity).isGroundEffect;
  const groundColor = isGe ? getGroundEffectColor(entity, catSettings) : null;
  const color = groundColor || catSettings.color;
  const wz = getEntityZ(entity, catSettings);
  const screenPos = preprojectedPos !== undefined ? preprojectedPos : w2s(entity.worldX, entity.worldY, wz);
  if (!screenPos) return;

  let labelPos = drawEntityShape(
    dl,
    entity,
    screenPos,
    color,
    catSettings.opacity,
    catSettings.renderMode,
    catSettings,
    isGe
  );

  const hasBars = catSettings.showHealth || catSettings.showES || catSettings.showMana || catSettings.showRage;
  if (hasBars && (entity.healthMax > 0 || entity.esMax > 0 || entity.manaMax > 0 || entity.rageMax > 0)) {
    const barW = currentSettings.healthBarWidth;
    const barH = currentSettings.healthBarHeight;
    const barX = screenPos.x - barW * 0.5;
    const barY = labelPos.y - barH - 2;
    drawEntityBars(dl, barX, barY, barW, barH, entity, catSettings);
    labelPos = _setV2(_espLabelPos, labelPos.x, barY - 2);
  }

  if (catSettings.showName) {
    const name = cachedDisplayName || getEntityDisplayName(entity);
    const slot = claimLabelSlot(screenPos.x - name.length * 3, labelPos.y - 14);
    dl.addText(name, slot, U32_WHITE);
  }

  const needAction =
    entity.hasActiveAction &&
    entity.currentActionTypeId &&
    (currentSettings.showEnemyActionNames ||
      (catSettings.showAnimation && catSettings.showAnimation !== ANIM_DISPLAY.NONE));
  const entityActionName = needAction ? getCachedActionName(entity.currentActionTypeId) : null;

  drawEntityAnimLabel(dl, entity, screenPos, labelPos, catSettings, entityActionName);

  if (catSettings.showDistance && Number.isFinite(player.gridX) && Number.isFinite(entity.gridX)) {
    const dist = _distLabel(Math.hypot(entity.gridX - player.gridX, entity.gridY - player.gridY));
    dl.addText(dist, _setV2(_espPtA, screenPos.x + 30, screenPos.y), U32_GRAY_70);
  }

  drawEnemyActionReadout(dl, entity, screenPos, entityActionName);
  drawEnemyTargetingVector(dl, entity, player, screenPos, wz, cachedPlayerPos);
  if (
    currentSettings.showEliteBuffNameplates !== false &&
    entity.entityType === 'Monster' &&
    (entity.rarity || 0) >= 2
  ) {
    drawEliteBuffNameplates(dl, entity, screenPos);
  }
}

const ELITE_BUFF_RULES = Object.freeze([
  { rx: /soul_eater|souleater/i, label: 'Soul Eater', tone: 'crit', stacks: true },
  { rx: /shroud_walker|shroudwalker/i, label: 'Shroud', tone: 'violet', stacks: false },
  { rx: /mana_siphon|manasiphon|mana_drain_ring/i, label: 'Mana Siphon', tone: 'violet', stacks: false },
  { rx: /archnemesis_time_bubble/i, label: 'Temp Bubble', tone: 'crit', stacks: false },
  { rx: /monster_aura_executioner/i, label: 'No Recovery', tone: 'crit', stacks: false },
  { rx: /monster_flask_drain_aura/i, label: 'Flask Drain', tone: 'crit', stacks: false },
  {
    rx: /proximity_shield|temporal_bubble|cannot_be_damaged_outside/i,
    label: 'Prox Shield',
    tone: 'warn',
    stacks: false,
  },
  {
    rx: /invulnerab|cannot_be_damaged|lightless_well_immune|immune_to_damage/i,
    label: 'Invuln',
    tone: 'crit',
    stacks: false,
  },
  { rx: /volatile|living_bomb/i, label: 'Volatile', tone: 'crit', stacks: false },
  {
    rx: /monster_mod_speed|monster_aura_haste|haste_aura|onslaught|frenzy_aura/i,
    label: 'Haste',
    tone: 'warn',
    stacks: false,
  },
  { rx: /generic_buff_aura/i, label: 'Hinder', tone: 'warn', stacks: false },
]);

export function extractEliteBuffBadges(entity, outBuf = null) {
  const useBuf = Array.isArray(outBuf);
  const out = useBuf ? outBuf : [];
  if (useBuf) out.length = 0;
  if (!entity || !Array.isArray(entity.buffs) || entity.buffs.length === 0) return out;
  const usePoolEntries = out === _eliteBuffOut;
  _eliteBuffSeen.clear();
  for (let i = 0; i < entity.buffs.length && out.length < 4; i++) {
    const b = entity.buffs[i];
    if (!b) continue;
    const raw = typeof b === 'string' ? b : String(b.name || b.id || b.displayName || '');
    if (!raw) continue;
    for (let r = 0; r < ELITE_BUFF_RULES.length; r++) {
      const rule = ELITE_BUFF_RULES[r];
      if (!rule.rx.test(raw)) continue;
      if (_eliteBuffSeen.has(rule.label)) break;
      _eliteBuffSeen.add(rule.label);
      const stacks =
        rule.stacks && typeof b === 'object'
          ? Math.max(0, Math.round(Number(b.charges ?? b.stacks ?? b.count) || 0))
          : 0;
      const rem = typeof b === 'object' ? Number(b.timeLeft ?? b.remaining ?? b.timer ?? b.durationRemaining) : NaN;
      let text = stacks > 0 ? `${rule.label}[${stacks}]` : rule.label;
      if (Number.isFinite(rem) && rem > 0.1 && rem < 120) {
        text += ` ${rem.toFixed(1)}s`;
      }
      if (usePoolEntries) {
        const slot = _eliteBuffPool[out.length];
        slot.text = text;
        slot.tone = rule.tone;
        out.push(slot);
      } else {
        out.push({ text, tone: rule.tone });
      }
      break;
    }
  }
  return out;
}

function drawEliteBuffNameplates(dl, entity, screenPos) {
  const badges = extractEliteBuffBadges(entity, _eliteBuffOut);
  if (badges.length === 0) return;
  let totalW = 0;
  for (let i = 0; i < badges.length; i++) {
    totalW += badges[i].text.length * 6.2 + 10 + (i > 0 ? 4 : 0);
  }
  let x = screenPos.x - totalW * 0.5;
  const y = screenPos.y + 12;
  for (let i = 0; i < badges.length; i++) {
    const b = badges[i];
    const bw = Math.round(b.text.length * 6.2 + 10);
    const col = b.tone === 'crit' ? U32_BUFF_CRIT : b.tone === 'violet' ? U32_BUFF_VIOLET : U32_BUFF_WARN;
    _espPtA.x = x;
    _espPtA.y = y;
    _espPtB.x = x + bw;
    _espPtB.y = y + 15;
    dl.addRectFilled(_espPtA, _espPtB, U32_BUFF_BG, 3);
    if (typeof dl.addRect === 'function') dl.addRect(_espPtA, _espPtB, col, 3, 0, 1.0);
    dl.addText(rawDrawText(b.text), _setV2(_espPtA, x + 5, y + 1), col);
    x += bw + 4;
  }
}

function formatGroundChaosPrice(chaos, divRate) {
  if (!Number.isFinite(chaos) || chaos <= 0) return '';
  if (Number.isFinite(divRate) && divRate >= 10 && chaos >= divRate) {
    return `${(chaos / divRate).toFixed(1)} Div`;
  }
  return `${Math.round(chaos)}c`;
}

function evaluateUnidUniqueGroundLabel(rawArt, baseName, priceFn, highChaos, divRate) {
  const candidates = rawArt ? resolveUniqueByArtKey(rawArt) : [];
  let bestChaos = 0;
  let labelCore = baseName || 'Unique';
  if (Array.isArray(candidates) && candidates.length > 0) {
    for (let i = 0; i < candidates.length; i++) {
      const cVal = Number(priceFn({ name: candidates[i], uniqueName: candidates[i], rarity: 3 })) || 0;
      if (cVal > bestChaos) bestChaos = cVal;
    }
    labelCore = candidates.length <= 2 ? candidates.join(' / ') : `${candidates[0]} (+${candidates.length - 1})`;
  } else if (baseName) {
    bestChaos = Number(priceFn({ name: baseName, baseName, rarity: 3 })) || 0;
  }
  const priceTag = bestChaos > 0 ? ` (~${formatGroundChaosPrice(bestChaos, divRate)})` : '';
  const isHigh = bestChaos >= highChaos || (Array.isArray(candidates) && candidates.length > 0 && bestChaos === 0);
  return {
    text: `UNID: ${labelCore}${priceTag}`,
    chaos: bestChaos,
    tier: isHigh ? 'unique_high' : 'unique',
  };
}

function resolveGroundItemDisplayName(entity, rarity, rawArt) {
  if (rarity >= 3) {
    const dispU = String(entity.worldItemDisplayName || '').trim();
    if (dispU) return dispU;
    if (rawArt) {
      const byArt = resolveUniqueByArtKey(rawArt);
      if (Array.isArray(byArt) && byArt.length === 1 && typeof byArt[0] === 'string') {
        return byArt[0];
      }
    }
  }
  return String(
    entity.worldItemDisplayName ||
      entity.worldItemUniqueName ||
      entity.worldItemName ||
      entity.itemUniqueName ||
      entity.itemName ||
      entity.renderName ||
      entity.worldItemBaseName ||
      entity.baseName ||
      ''
  ).trim();
}

function hydrateGroundWorldItem(entity, opts) {
  const hasNativeItemFields = Boolean(
    entity.worldItemBaseName || entity.itemBaseType || entity.baseName || entity.worldItemName || entity.itemName
  );
  if (hasNativeItemFields || !isUserPtr(entity.address)) return null;
  const rawApi = opts?.api || getEspRawApi();
  if (!rawApi || !isInGameMemorySafe(rawApi)) return null;
  try {
    return readWorldItemMetadata(rawApi, entity);
  } catch (_) {
    return null;
  }
}

function extractGroundItemProps(entity, hydrated) {
  const rarity = Number(entity.worldItemRarity ?? entity.itemRarity ?? entity.rarity ?? hydrated?.rarity) || 0;
  const isUnid =
    entity.worldItemIdentified === false ||
    entity.isIdentified === false ||
    entity.itemIsIdentified === false ||
    hydrated?.isIdentified === false;
  const stack = Math.max(
    1,
    Number(
      entity.worldItemStackSize ?? entity.stackSize ?? entity.itemStackSize ?? entity.quantity ?? hydrated?.stackSize
    ) || 1
  );
  const rawArt = String(
    entity.uniqueArt ||
      entity.artKey ||
      entity.itemArt ||
      entity.renderArt ||
      entity.worldItemUniqueName ||
      entity.itemUniqueName ||
      hydrated?.uniqueName ||
      ''
  ).trim();
  const baseName = String(
    entity.worldItemBaseName ||
      entity.itemBaseType ||
      entity.baseName ||
      entity.worldItemName ||
      entity.itemName ||
      hydrated?.baseName ||
      entity.renderName ||
      ''
  ).trim();
  const effEntity = hydrated
    ? {
        ...entity,
        baseName: baseName || hydrated.baseName || '',
        worldItemBaseName: entity.worldItemBaseName || hydrated.baseName || '',
        worldItemUniqueName: entity.worldItemUniqueName || hydrated.uniqueName || '',
        path: entity.path || hydrated.path || '',
        rarity,
      }
    : entity;
  return { rarity, isUnid, stack, rawArt, baseName, effEntity };
}

export function evaluateGroundItemLabel(entity, opts = null) {
  if (!entity || typeof entity !== 'object') return null;
  if (entity.entityType !== 'WorldItem' && entity.entityType !== 'Item') return null;
  const minChaos = Math.max(0, Number(opts?.minChaos ?? currentSettings.groundLabelMinChaos ?? 5));
  const highChaos = Math.max(minChaos, Number(opts?.highChaos ?? currentSettings.groundLabelHighChaos ?? 50));
  const prices = typeof POE2Cache.getMarketPrices === 'function' ? POE2Cache.getMarketPrices() : null;
  const divRate = Math.max(20, Number(opts?.divRate ?? prices?.divineChaos) || 120);
  const priceFn =
    typeof opts?.priceFn === 'function'
      ? opts.priceFn
      : typeof POE2Cache.getItemPriceChaos === 'function'
        ? (it) => POE2Cache.getItemPriceChaos(it)
        : () => 0;

  const hydrated = hydrateGroundWorldItem(entity, opts);
  const { rarity, isUnid, stack, rawArt, baseName, effEntity } = extractGroundItemProps(entity, hydrated);

  if (rarity >= 3 && isUnid) {
    return evaluateUnidUniqueGroundLabel(rawArt, baseName, priceFn, highChaos, divRate);
  }

  const itemName = resolveGroundItemDisplayName(effEntity, rarity, rawArt);
  if (!itemName) return null;
  const unitChaos = Number(priceFn({ ...effEntity, name: itemName, baseName: baseName || itemName, rarity })) || 0;
  const totalChaos = unitChaos * stack;
  if (totalChaos < minChaos) return null;
  const qtyPrefix = stack > 1 ? `${stack}x ` : '';
  const priceTag = formatGroundChaosPrice(totalChaos, divRate);
  return {
    text: `${qtyPrefix}${itemName} (${priceTag})`,
    chaos: totalChaos,
    tier: totalChaos >= highChaos ? 'high' : 'value',
  };
}

function drawPricedGroundItemLabels(dl, entities) {
  if (!Array.isArray(entities) || entities.length === 0) return;
  let drawn = 0;
  for (let i = 0; i < entities.length && drawn < 28; i++) {
    const e = entities[i];
    if (!e || (e.entityType !== 'WorldItem' && e.entityType !== 'Item')) continue;
    if (!Number.isFinite(e.worldX) || !Number.isFinite(e.worldY)) continue;
    const eid = e.id || 0;
    let info = eid ? _groundItemLabelCache.get(eid) : undefined;
    if (typeof info === 'number') {
      if (_frameNowMs < info) continue;
      info = undefined;
    }
    if (info === undefined) {
      info = evaluateGroundItemLabel(e);
      if (eid) {
        if (_groundItemLabelCache.size > 512) _groundItemLabelCache.clear();
        if (info) _groundItemLabelCache.set(eid, info);
        else {
          const misses = (_groundItemLabelMisses.get(eid) || 0) + 1;
          if (_groundItemLabelMisses.size > 512) _groundItemLabelMisses.clear();
          _groundItemLabelMisses.set(eid, misses);
          _groundItemLabelCache.set(
            eid,
            misses >= GROUND_LABEL_MAX_TRIES ? null : (_frameNowMs || Date.now()) + GROUND_LABEL_RETRY_MS
          );
        }
      }
    }
    if (!info) continue;
    const sp = w2s(e.worldX, e.worldY, Number.isFinite(e.worldZ) ? e.worldZ + 18 : 18);
    if (!sp) continue;
    const bw = Math.round(info.text.length * 6.4 + 12);
    const slot = claimLabelSlot(sp.x - bw * 0.5, sp.y - 26);
    const col =
      info.tier === 'high'
        ? U32_LOOT_GOLD
        : info.tier === 'unique_high' || info.tier === 'unique'
          ? U32_LOOT_UNIQ
          : U32_LOOT_CYAN;
    _espPtA.x = slot.x;
    _espPtA.y = slot.y;
    _espPtB.x = slot.x + bw;
    _espPtB.y = slot.y + 17;
    dl.addRectFilled(_espPtA, _espPtB, U32_LOOT_BG, 4);
    if (typeof dl.addRect === 'function') {
      dl.addRect(_espPtA, _espPtB, col, 4, 0, info.tier === 'high' || info.tier === 'unique_high' ? 1.5 : 1.0);
    }
    dl.addText(rawDrawText(info.text), _setV2(_espPtA, slot.x + 6, slot.y + 2), col);
    drawn++;
  }
}

export function cycleObjectiveTargetId(rankedIds, currentId, delta = 1) {
  if (!Array.isArray(rankedIds) || rankedIds.length === 0) return null;
  const n = rankedIds.length;
  const idx = currentId != null ? rankedIds.indexOf(String(currentId)) : -1;
  const step = Number.isFinite(delta) ? Math.trunc(delta) : 1;
  if (step === 0) return idx >= 0 ? rankedIds[idx] : rankedIds[0];
  if (step > 0) return idx < 0 ? rankedIds[0] : rankedIds[(idx + step) % n];
  if (idx < 0) return rankedIds[n - 1];
  return rankedIds[(((idx + step) % n) + n) % n];
}

function resolveObjectiveTone(poi) {
  const lbl = String(poi?.label || '').toLowerCase();
  if (lbl.includes('boss') || lbl.includes('arena') || (Number(poi?.prio) || 0) >= 5) return 'gold';
  if (lbl.includes('exit') || lbl.includes('waypoint') || lbl.includes('portal')) return 'emerald';
  return 'cyan';
}

function appendObjectiveCandidate(out, normLabels, raw, px, py) {
  if (!raw || !Number.isFinite(raw.gridX) || !Number.isFinite(raw.gridY)) return;
  const prio = Number.isFinite(raw.prio) ? raw.prio : 3;
  if (prio < 3) return;
  const rawLabel = String(raw.label || raw.name || '').trim();
  if (!rawLabel) return;
  const id = String(raw.id || `${rawLabel}_${Math.round(raw.gridX)}_${Math.round(raw.gridY)}`);
  const normLbl = rawLabel.toLowerCase();
  for (let i = 0; i < out.length; i++) {
    const ex = out[i];
    if (ex.id === id) return;
    const dx = ex.gridX - raw.gridX;
    const dy = ex.gridY - raw.gridY;
    if (dx * dx + dy * dy <= 100 && normLabels[i] === normLbl) return;
  }
  const dist = Math.hypot(raw.gridX - px, raw.gridY - py);
  normLabels.push(normLbl);
  out.push({
    id,
    label: rawLabel,
    gridX: raw.gridX,
    gridY: raw.gridY,
    dist: Math.round(dist),
    prio,
    tone: resolveObjectiveTone(raw),
  });
}

export function listZoneObjectiveTargets(player, areaInfo, opts = null) {
  if (!player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) return [];
  if (areaInfo && (areaInfo.isTown || areaInfo.isHideout) && !opts?.allowTown) return [];
  const px = player.gridX;
  const py = player.gridY;
  const useCustomPois = Array.isArray(opts?.pois);
  let memoKey = '';
  if (!useCustomPois) {
    const areaKey = areaInfo ? `${areaInfo.areaId || areaInfo.areaName || ''}:${areaInfo.areaInstance || 0}` : '';
    memoKey = `${areaKey}|${_areaStaticPois.length}|${_completedPoiCells.length}|${_outOfBubbleCache.size}|${_minimapIconsCache.length}|${Math.floor(px / 4)},${Math.floor(py / 4)}`;
    if (memoKey === _objTargetsMemoKey) return _objTargetsMemoRows;
  }
  const out = [];
  const normLabels = [];
  if (useCustomPois) {
    for (let i = 0; i < opts.pois.length && out.length < 32; i++) {
      const cp = opts.pois[i];
      if (!cp?.isCompleted && !isPoiCellCompleted(cp?.gridX, cp?.gridY, cp?.label)) {
        appendObjectiveCandidate(out, normLabels, cp, px, py);
      }
    }
  } else {
    for (let i = 0; i < _areaStaticPois.length && out.length < 32; i++) {
      const sp = _areaStaticPois[i];
      if (!isPoiCellCompleted(sp.gridX, sp.gridY, sp.label)) {
        appendObjectiveCandidate(out, normLabels, sp, px, py);
      }
    }
    for (const cached of _outOfBubbleCache.values()) {
      if (out.length >= 32) break;
      appendObjectiveCandidate(out, normLabels, cached, px, py);
    }
    for (let i = 0; i < _minimapIconsCache.length && out.length < 32; i++) {
      const mi = _minimapIconsCache[i];
      if (!isPoiCellCompleted(mi.gridX, mi.gridY, mi.label)) {
        appendObjectiveCandidate(out, normLabels, mi, px, py);
      }
    }
  }
  out.sort((a, b) => b.prio - a.prio || a.dist - b.dist || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const trimmed = out.slice(0, 16);
  if (!useCustomPois) {
    _objTargetsMemoKey = memoKey;
    _objTargetsMemoRows = trimmed;
  }
  return trimmed;
}

export function cycleObjectiveTarget(delta = 1, player = null, areaInfo = null, opts = null) {
  const canProbe = isEspWorldReadable();
  const p = player || (canProbe && typeof POE2Cache.getLocalPlayer === 'function' ? POE2Cache.getLocalPlayer() : null);
  const a = areaInfo || (canProbe && typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null);
  const targets = listZoneObjectiveTargets(p, a, opts);
  if (targets.length === 0) {
    _pinnedObjectiveId = null;
    return { active: null, index: -1, count: 0, mode: 'idle' };
  }
  const ids = targets.map((t) => t.id);
  const nextId = cycleObjectiveTargetId(ids, _pinnedObjectiveId, delta);
  _pinnedObjectiveId = nextId;
  const idx = nextId ? ids.indexOf(nextId) : -1;
  const active = idx >= 0 ? targets[idx] : null;
  return { active, index: idx, count: targets.length, mode: active ? 'pinned' : 'auto' };
}

export function resetObjectiveTarget() {
  _pinnedObjectiveId = null;
}

export function getActiveObjectiveSummary(player = null, areaInfo = null, opts = null) {
  const canProbe = isEspWorldReadable();
  const p = player || (canProbe && typeof POE2Cache.getLocalPlayer === 'function' ? POE2Cache.getLocalPlayer() : null);
  const a = areaInfo || (canProbe && typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null);
  const targets = listZoneObjectiveTargets(p, a, opts);
  if (_pinnedObjectiveId) {
    const idx = targets.findIndex((t) => t.id === _pinnedObjectiveId);
    if (idx >= 0) {
      return { mode: 'pinned', active: targets[idx], index: idx, count: targets.length, targets };
    }
  }
  const nav = POE2Cache.navPlan;
  const navPts = nav ? (Array.isArray(nav.legs) ? nav.legs : Array.isArray(nav.path) ? nav.path : null) : null;
  if (navPts && navPts.length >= 1) {
    const lastWp = navPts[navPts.length - 1];
    const gx = Number.isFinite(lastWp?.x) ? lastWp.x : Number(lastWp?.gridX);
    const gy = Number.isFinite(lastWp?.y) ? lastWp.y : Number(lastWp?.gridY);
    const dist =
      p && Number.isFinite(p.gridX) && Number.isFinite(gx) && Number.isFinite(gy)
        ? Math.round(Math.hypot(gx - p.gridX, gy - p.gridY))
        : 0;
    return {
      mode: 'nav',
      active: { id: 'nav_plan', label: String(nav.goalName || nav.kind || 'Objective'), dist, tone: 'gold' },
      index: 0,
      count: targets.length,
      targets,
    };
  }
  if (targets.length > 0) {
    return { mode: 'auto', active: targets[0], index: 0, count: targets.length, targets };
  }
  return { mode: 'idle', active: null, index: -1, count: 0, targets: [] };
}

function buildLinearGuidePoints(px, py, gx, gy, dist) {
  const steps = Math.min(8, Math.max(3, Math.floor(Math.min(dist, 96) / 14)));
  const pts = [];
  for (let s = 1; s <= steps; s++) {
    const frac = (s / steps) * Math.min(1, 96 / dist);
    pts.push({ gx: px + (gx - px) * frac, gy: py + (gy - py) * frac });
  }
  return pts;
}

export function collectWorldObjectiveWaypoints(player, areaInfo, opts = null) {
  if (!player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) return null;
  const targets = listZoneObjectiveTargets(player, areaInfo, opts);

  if (_pinnedObjectiveId) {
    const idx = targets.findIndex((t) => t.id === _pinnedObjectiveId);
    if (idx < 0) {
      _pinnedObjectiveId = null;
    } else {
      const target = targets[idx];
      const dist = Math.hypot(target.gridX - player.gridX, target.gridY - player.gridY);
      if (dist < 20) {
        _pinnedObjectiveId = null;
      } else {
        return {
          id: target.id,
          label: target.label === 'Boss' ? 'Boss Arena' : target.label,
          dist: Math.round(dist),
          pinned: true,
          index: idx,
          count: targets.length,
          points: buildLinearGuidePoints(player.gridX, player.gridY, target.gridX, target.gridY, dist),
          tone: target.tone,
        };
      }
    }
  }

  const nav = POE2Cache.navPlan;
  const navPts = nav ? (Array.isArray(nav.legs) ? nav.legs : Array.isArray(nav.path) ? nav.path : null) : null;
  if (navPts && navPts.length >= 1) {
    const startIdx = Math.max(0, Math.min(navPts.length - 1, Number(nav.legIdx ?? nav.index) || 0));
    const pts = [];
    const stride = Math.max(1, Math.floor((navPts.length - startIdx) / 18));
    for (let i = startIdx; i < navPts.length && pts.length < 18; i += stride) {
      const wp = navPts[i];
      const gx = Number.isFinite(wp?.x) ? wp.x : Number(wp?.gridX);
      const gy = Number.isFinite(wp?.y) ? wp.y : Number(wp?.gridY);
      if (!Number.isFinite(gx) || !Number.isFinite(gy)) continue;
      if (Math.hypot(gx - player.gridX, gy - player.gridY) <= 125) {
        pts.push({ gx, gy });
      }
    }
    if (pts.length === 1) {
      pts.unshift({ gx: player.gridX, gy: player.gridY });
    }
    if (pts.length >= 2) {
      const endPt = pts[pts.length - 1];
      return {
        id: 'nav_plan',
        label: String(nav.goalName || nav.kind || 'Objective'),
        dist: Math.round(Math.hypot(endPt.gx - player.gridX, endPt.gy - player.gridY)),
        pinned: false,
        points: pts,
        tone: 'gold',
      };
    }
  }

  for (let i = 0; i < targets.length; i++) {
    const poi = targets[i];
    const dist = Math.hypot(poi.gridX - player.gridX, poi.gridY - player.gridY);
    if (dist < 28) continue;
    return {
      id: poi.id,
      label: poi.label === 'Boss' ? 'Boss Arena' : poi.label,
      dist: Math.round(dist),
      pinned: false,
      index: i,
      count: targets.length,
      points: buildLinearGuidePoints(player.gridX, player.gridY, poi.gridX, poi.gridY, dist),
      tone: poi.label === 'Boss' ? 'cyan' : poi.tone,
    };
  }
  return null;
}

function drawWorldObjectivePath(dl, player, areaInfo) {
  const plan = collectWorldObjectiveWaypoints(player, areaInfo);
  if (!plan || plan.points.length < 2) return;
  const wz = Number.isFinite(player.worldZ)
    ? player.worldZ
    : Number.isFinite(player.terrainHeight)
      ? player.terrainHeight
      : 0;
  const col = plan.tone === 'gold' ? U32_PATH_GOLD : plan.tone === 'emerald' ? U32_PATH_EMERALD : U32_PATH_CYAN;
  let prev = null;
  let tipScr = null;
  for (let i = 0; i < plan.points.length; i++) {
    const p = plan.points[i];
    const scr = w2s(p.gx * GRID_TO_WORLD_RATIO, p.gy * GRID_TO_WORLD_RATIO, wz + 6);
    if (!scr) {
      prev = null;
      continue;
    }
    if (prev) {
      _espPtA.x = prev.x;
      _espPtA.y = prev.y;
      _espPtB.x = scr.x;
      _espPtB.y = scr.y;
      dl.addLine(_espPtA, _espPtB, col, 2.0);
    }
    if (i === plan.points.length - 1 || i % 3 === 0) {
      _espPtA.x = scr.x;
      _espPtA.y = scr.y;
      dl.addCircleFilled(_espPtA, i === plan.points.length - 1 ? 4.0 : 2.5, col, 10);
    }
    prev = scr;
    tipScr = scr;
  }
  if (tipScr && typeof dl.addText === 'function') {
    const slotTag = plan.pinned && plan.count > 1 ? ` [${plan.index + 1}/${plan.count}]` : '';
    const distTag = Number.isFinite(plan.dist) && plan.dist > 0 ? ` (${plan.dist}u)` : '';
    const badge = `${plan.label}${slotTag}${distTag}`;
    const bw = Math.max(46, Math.round(badge.length * 6.5 + 10));
    const bx = Math.max(6, Math.min(_screenW - bw - 6, Math.round(tipScr.x - bw * 0.5)));
    const by = Math.max(6, Math.min(_screenH - 22, Math.round(tipScr.y - 22)));
    _espPtA.x = bx;
    _espPtA.y = by;
    _espPtB.x = bx + bw;
    _espPtB.y = by + 16;
    dl.addRectFilled(_espPtA, _espPtB, U32_LOOT_BG, 4);
    dl.addText(rawDrawText(badge), _setV2(_espPtA, bx + 5, by + 2), col);
  }
}

const _w227ShadowPos = { x: 0, y: 0 };
function drawTextWithShadow(dl, text, x, y, color) {
  dl.addText(text, _setV2(_w227ShadowPos, x + 1, y + 1), U32_SHADOW);
  dl.addText(text, _setV2(_w227ShadowPos, x, y), typeof color === 'number' ? color : colorToU32(color));
}

const _w227HudLbl = {
  HP: { c: NaN, m: NaN, s: '' },
  ES: { c: NaN, m: NaN, s: '' },
  Mana: { c: NaN, m: NaN, s: '' },
  Rage: { c: NaN, m: NaN, s: '' },
};
function _w227HudLabel(prefix, cur, max) {
  const slot = _w227HudLbl[prefix];
  if (slot.c !== cur || slot.m !== max) {
    slot.c = cur;
    slot.m = max;
    slot.s = `${prefix}: ${cur}/${max}`;
  }
  return slot.s;
}

function _w227DrawBar(dl, x, y, w, h, pct, bgCol, fillCol, borderCol) {
  _espPtA.x = x;
  _espPtA.y = y;
  _espPtB.x = x + w;
  _espPtB.y = y + h;
  dl.addRectFilled(_espPtA, _espPtB, bgCol);
  _espPtB.x = x + w * pct;
  dl.addRectFilled(_espPtA, _espPtB, fillCol);
  _espPtB.x = x + w;
  dl.addRect(_espPtA, _espPtB, borderCol, 0, 0, 1);
}

function drawLocalPlayerBars(player, dl) {
  if (!currentSettings.showLocalPlayerBars) return;

  const x = currentSettings.localPlayerBarX;
  let y = currentSettings.localPlayerBarY;
  const w = currentSettings.localPlayerBarWidth;
  const h = Math.max(15, Number(currentSettings.localPlayerBarHeight) || 16);
  const lineH =
    typeof ImGui !== 'undefined' && typeof ImGui?.getTextLineHeight === 'function' ? ImGui.getTextLineHeight() : 13;
  const textOffY = Math.max(0, Math.floor((h - lineH) * 0.5));
  const bgCol = colorToU32(currentSettings.colorHealthBarBg);

  if (currentSettings.showLocalHP && player.healthMax > 0) {
    const hpPct = Math.max(0, Math.min(1, (player.healthCurrent || 0) / player.healthMax));
    _w227DrawBar(dl, x, y, w, h, hpPct, bgCol, colorToU32(currentSettings.colorHealthBar), U32_BORDER_40);
    drawTextWithShadow(
      dl,
      _w227HudLabel('HP', player.healthCurrent || 0, player.healthMax),
      x + 6,
      y + textOffY,
      U32_WHITE
    );
    y += h + 4;
  }

  if (currentSettings.showLocalES && player.esMax > 0) {
    const esPct = Math.max(0, Math.min(1, (player.esCurrent || 0) / player.esMax));
    _w227DrawBar(dl, x, y, w, h, esPct, bgCol, colorToU32(currentSettings.colorEnergyShield), U32_BORDER_40);
    drawTextWithShadow(dl, _w227HudLabel('ES', player.esCurrent || 0, player.esMax), x + 6, y + textOffY, U32_WHITE);
    y += h + 4;
  }

  if (currentSettings.showLocalMana && player.manaMax > 0) {
    const manaPct = Math.max(0, Math.min(1, (player.manaCurrent || 0) / player.manaMax));
    _w227DrawBar(dl, x, y, w, h, manaPct, bgCol, colorToU32(currentSettings.colorMana), U32_BORDER_40);
    drawTextWithShadow(
      dl,
      _w227HudLabel('Mana', player.manaCurrent || 0, player.manaMax),
      x + 6,
      y + textOffY,
      U32_WHITE
    );
    y += h + 4;
  }

  if (currentSettings.showLocalRage && player.rageMax > 0) {
    const ragePct = Math.max(0, Math.min(1, (player.rageCurrent || 0) / player.rageMax));
    const rageCol = colorToU32(currentSettings.colorLocalRage || FALLBACK_RAGE_COLOR);
    _w227DrawBar(dl, x, y, w, h, ragePct, bgCol, rageCol, U32_BORDER_40);
    drawTextWithShadow(
      dl,
      _w227HudLabel('Rage', player.rageCurrent || 0, player.rageMax),
      x + 6,
      y + textOffY,
      U32_WHITE
    );
  }
}

const _w227LocalWorldProj = { x: 0, y: 0, visible: false, w: 1 };
function drawLocalPlayerWorldBars(player, dl) {
  if (!currentSettings.showLocalPlayerWorldBars) return;
  if (!Number.isFinite(player.worldX) || !Number.isFinite(player.worldY)) return;

  let wz;
  if (currentSettings.localWorldUseTerrainHeight && typeof player.terrainHeight === 'number') {
    wz = player.terrainHeight;
  } else {
    wz = player.worldZ || 0;
  }
  wz += currentSettings.localWorldZOffset;

  const screenPos = w2s(player.worldX, player.worldY, wz, _w227LocalWorldProj);
  if (!screenPos) return;

  const w = currentSettings.localWorldBarWidth;
  const h = currentSettings.localWorldBarHeight;
  const x = screenPos.x - w / 2;
  let y = screenPos.y;
  const barSpacing = 2;
  const bgCol = colorToU32(currentSettings.colorHealthBarBg);

  if (currentSettings.localWorldShowHP && player.healthMax > 0) {
    const hpPct = Math.max(0, Math.min(1, (player.healthCurrent || 0) / player.healthMax));
    _espPtA.x = x;
    _espPtA.y = y;
    _espPtB.x = x + w;
    _espPtB.y = y + h;
    dl.addRectFilled(_espPtA, _espPtB, bgCol);
    _espPtB.x = x + w * hpPct;
    dl.addRectFilled(_espPtA, _espPtB, colorToU32(currentSettings.colorLocalHP));

    if (currentSettings.localWorldShowES && player.esMax > 0 && player.esCurrent > 0) {
      const esPct = Math.max(0, Math.min(1, player.esCurrent / player.esMax));
      const srcEs = currentSettings.colorLocalES;
      _scratchEsTmp[0] = srcEs[0];
      _scratchEsTmp[1] = srcEs[1];
      _scratchEsTmp[2] = srcEs[2];
      _scratchEsTmp[3] = (srcEs[3] || 1.0) * 0.7;
      _espPtB.x = x + w * esPct;
      dl.addRectFilled(_espPtA, _espPtB, colorToU32(_scratchEsTmp));
    }

    _espPtB.x = x + w;
    dl.addRect(_espPtA, _espPtB, U32_BORDER_30, 0, 0, 1);
    y += h + barSpacing;
  } else if (currentSettings.localWorldShowES && player.esMax > 0) {
    const esPct = Math.max(0, Math.min(1, (player.esCurrent || 0) / player.esMax));
    _w227DrawBar(dl, x, y, w, h, esPct, bgCol, colorToU32(currentSettings.colorLocalES), U32_BORDER_30);
    y += h + barSpacing;
  }

  if (currentSettings.localWorldShowMana && player.manaMax > 0) {
    const manaPct = Math.max(0, Math.min(1, (player.manaCurrent || 0) / player.manaMax));
    const manaH = h * 0.6;
    _w227DrawBar(dl, x, y, w, manaH, manaPct, bgCol, colorToU32(currentSettings.colorLocalMana), U32_BORDER_30);
    y += manaH + barSpacing;
  }

  if (currentSettings.localWorldShowRage && player.rageMax > 0) {
    const ragePct = Math.max(0, Math.min(1, (player.rageCurrent || 0) / player.rageMax));
    const rageH = h * 0.6;
    const rageCol = colorToU32(currentSettings.colorLocalRage || FALLBACK_RAGE_COLOR);
    _w227DrawBar(dl, x, y, w, rageH, ragePct, bgCol, rageCol, U32_BORDER_30);
  }
}

function resolveLocalAnimState(player) {
  const animatedId = player.animatedAnimId || 0;
  const actorId = player.currentAnimationId || 0;
  const animatedValid = animatedId > 0 && animatedId !== 954;
  const actorValid = actorId > 0 && actorId !== 954;

  let animId = animatedId || actorId || 954;
  let animProgress = player.animatedProgress || player.animationProgress || 0;
  let animDuration = player.animatedDuration || player.animationDuration || 0;
  const animCtrlElapsed = player.animCtrlElapsed || 0;
  const animCtrlRemaining = player.animCtrlRemaining || 0;
  const animCtrlSpeedMult = player.animCtrlSpeedMult || 1.0;
  let source = animatedId > 0 ? '[Animated]' : '[Actor]';

  if (animatedValid) {
    animId = animatedId;
    animProgress = player.animatedProgress || 0;
    animDuration = player.animatedDuration || 0;
    source = '[Animated]';
  } else if (actorValid) {
    animId = actorId;
    animProgress = animCtrlElapsed > 0 ? animCtrlElapsed : player.animationProgress || 0;
    animDuration = player.animationDuration || 0;
    source = '[Actor]';
  }

  const isIdle = animId === 954 || animId === 0 || animId === -1;
  return {
    animId,
    animName: player.animationName || `Anim_${animId}`,
    animProgress,
    animDuration,
    animCtrlElapsed,
    animCtrlRemaining,
    animCtrlSpeedMult,
    source,
    isIdle,
  };
}

function resolveLocalActionTarget(player, entities) {
  if (!player.hasActiveAction) return { targetType: 'none', targetEntity: null, targetText: '' };
  if (isValidActionDestination(player, player.actionTargetX, player.actionTargetY, _W227_DEST_ANY_DIST)) {
    const targetWorldX = player.actionTargetX * GRID_TO_WORLD_RATIO;
    const targetWorldY = player.actionTargetY * GRID_TO_WORLD_RATIO;
    let matched = null;
    if (entities && entities.length > 0) {
      for (let i = 0; i < entities.length; i++) {
        const ent = entities[i];
        if (!ent || ent.address === player.address) continue;
        if (Math.abs(ent.worldX - targetWorldX) < 100 && Math.abs(ent.worldY - targetWorldY) < 100) {
          matched = ent;
          break;
        }
      }
    }
    if (matched) {
      return {
        targetType: 'entity',
        targetEntity: matched,
        targetText: `Target: ${matched.renderName || matched.name || 'Unknown'}`,
      };
    }
    return {
      targetType: 'location',
      targetEntity: null,
      targetText: `Target: Ground (${Math.round(targetWorldX)}, ${Math.round(targetWorldY)})`,
    };
  }
  if (
    player.actionTargetEntityPtr &&
    player.actionTargetEntityPtr !== player.address &&
    String(player.actionTargetEntityPtr) !== String(player.address)
  ) {
    let matched = null;
    if (entities && entities.length > 0) {
      const ptrStr = String(player.actionTargetEntityPtr);
      for (let i = 0; i < entities.length; i++) {
        if (String(entities[i].address) === ptrStr) {
          matched = entities[i];
          break;
        }
      }
    }
    return {
      targetType: 'entity',
      targetEntity: matched,
      targetText: matched ? `Target: ${matched.renderName || matched.name || 'Unknown'}` : 'Target: Entity',
    };
  }
  return { targetType: 'none', targetEntity: null, targetText: '' };
}

function drawLocalActionTargetOverlay(dl, player, targetInfo, cachedPlayerPos) {
  if (!currentSettings.showLocalActionTargetLine) return;
  const playerScreenPos = cachedPlayerPos || w2s(player.worldX, player.worldY, player.worldZ || 0);
  if (!playerScreenPos) return;

  if (targetInfo.targetType === 'location') {
    const targetWorldX = player.actionTargetX * GRID_TO_WORLD_RATIO;
    const targetWorldY = player.actionTargetY * GRID_TO_WORLD_RATIO;
    const targetZ = player.worldZ || 0;
    const targetScreenPos = w2s(targetWorldX, targetWorldY, targetZ);
    if (!targetScreenPos) return;

    dl.addLine(playerScreenPos, targetScreenPos, U32_TARGET_LOC_LINE, 2);
    dl.addCircle(targetScreenPos, 8, U32_TARGET_LOC_CIRC, 16, 2);

    const aoeScale = currentSettings.aoeScaleFactor || 1.0;
    if (currentSettings.showActionAoE && player.actionSkillAoE > 0) {
      const edgeScreenPos = w2s(targetWorldX + player.actionSkillAoE * aoeScale, targetWorldY, targetZ);
      const r = edgeScreenPos ? Math.abs(edgeScreenPos.x - targetScreenPos.x) : 0;
      if (r > 5 && r < 500) {
        dl.addCircle(targetScreenPos, r, U32_LOC_AOE_STROKE, 32, 2);
        dl.addCircleFilled(targetScreenPos, r, U32_LOC_AOE_FILL, 32);
      }
    }
    if (currentSettings.showActionRange && player.actionSkillRange > 0) {
      const rangeEdge = w2s(
        player.worldX + player.actionSkillRange * GRID_TO_WORLD_RATIO * aoeScale,
        player.worldY,
        targetZ
      );
      const rr = rangeEdge ? Math.abs(rangeEdge.x - playerScreenPos.x) : 0;
      if (rr > 5 && rr < 800) dl.addCircle(playerScreenPos, rr, U32_LOC_RANGE, 48, 1);
    }
    return;
  }

  if (targetInfo.targetType === 'entity' && targetInfo.targetEntity) {
    const te = targetInfo.targetEntity;
    const esp = w2s(te.worldX, te.worldY, te.worldZ || player.worldZ || 0);
    if (!esp) return;
    dl.addLine(playerScreenPos, esp, U32_TARGET_ENT_LINE, 2);
    const ms = 6;
    dl.addLine(_setV2(_espPtA, esp.x - ms, esp.y - ms), _setV2(_espPtB, esp.x + ms, esp.y + ms), U32_TARGET_ENT_X, 2);
    dl.addLine(_setV2(_espPtA, esp.x + ms, esp.y - ms), _setV2(_espPtB, esp.x - ms, esp.y + ms), U32_TARGET_ENT_X, 2);
  }
}

function drawLocalPlayerAnimation(player, dl, entities = null, cachedPlayerPos = null) {
  if (!currentSettings.showLocalAnimation) return;
  if (
    !Number.isFinite(player.worldX) ||
    !Number.isFinite(player.worldY) ||
    (!player.hasActor && !isUserPtr(player.actorComponentPtr) && !player.hasAnimated)
  )
    return;

  const baseZ =
    currentSettings.localWorldUseTerrainHeight && typeof player.terrainHeight === 'number'
      ? player.terrainHeight
      : player.worldZ || 0;
  const screenPos = w2s(player.worldX, player.worldY, baseZ + (currentSettings.localWorldZOffset ?? 80) + 30);
  if (!screenPos) return;

  const animColor = currentSettings.colorLocalAnimation || FALLBACK_ANIM_COLOR;
  const animMode = currentSettings.localAnimationMode ?? ANIM_DISPLAY.NAME_AND_ID;
  const st = resolveLocalAnimState(player);
  const hasAction = !!player.hasActiveAction;
  const currentActionName =
    hasAction && player.currentActionTypeId ? getCachedActionName(player.currentActionTypeId) : null;

  const displayAnimName = st.isIdle ? 'Idle' : st.animName;
  let displayText;
  if (animMode === ANIM_DISPLAY.NAME_ONLY || animMode === ANIM_DISPLAY.PROGRESS_BAR) displayText = displayAnimName;
  else if (animMode === ANIM_DISPLAY.ID_ONLY) displayText = st.isIdle ? 'Idle' : `${st.animId}`;
  else if (animMode === ANIM_DISPLAY.NAME_AND_ID)
    displayText = st.isIdle ? 'Idle' : `${displayAnimName} (${st.animId})`;
  else return;

  let timingText;
  if (st.isIdle) {
    timingText = currentActionName ? `Action: ${currentActionName}` : hasAction ? '(has action)' : '';
  } else if (st.animDuration > 0) {
    const speedInfo = st.animCtrlSpeedMult !== 1.0 ? ` x${st.animCtrlSpeedMult.toFixed(2)}` : '';
    if (st.animProgress > st.animDuration) {
      const cyclePos = st.animProgress % st.animDuration;
      timingText = `Looping: ${cyclePos.toFixed(2)}s / ${st.animDuration.toFixed(2)}s${speedInfo}`;
    } else {
      const rem = Math.max(0, st.animCtrlRemaining > 0 ? st.animCtrlRemaining : st.animDuration - st.animProgress);
      timingText = `${rem.toFixed(2)}s left (${st.animProgress.toFixed(2)}/${st.animDuration.toFixed(2)}s)${speedInfo}`;
    }
  } else {
    timingText = `${st.animProgress.toFixed(2)}s`;
  }

  const fullDisplayText = `${displayText} ${st.source}`;
  drawTextWithShadow(
    dl,
    fullDisplayText,
    screenPos.x - fullDisplayText.length * 3,
    screenPos.y,
    st.isIdle ? U32_GRAY_60 : animColor
  );

  let currentY = screenPos.y + 14;
  if (timingText) {
    drawTextWithShadow(dl, timingText, screenPos.x - timingText.length * 3, currentY, U32_GRAY_80);
    currentY += 14;
  }
  if (!st.isIdle && currentActionName) {
    const actionText = `Action: ${currentActionName}`;
    drawTextWithShadow(dl, actionText, screenPos.x - actionText.length * 3, currentY, U32_ACTION_ORANGE);
    currentY += 14;
  }
  if (hasAction && st.animDuration > 0 && st.animCtrlElapsed > 0) {
    const timerText = `Elapsed: ${st.animCtrlElapsed.toFixed(2)}s / Remaining: ${st.animCtrlRemaining.toFixed(2)}s`;
    drawTextWithShadow(dl, timerText, screenPos.x - timerText.length * 3, currentY, U32_ACTION_TIMER);
    currentY += 14;
  }

  const targetInfo = resolveLocalActionTarget(player, entities);
  if (targetInfo.targetText && currentSettings.showLocalActionTarget) {
    drawTextWithShadow(
      dl,
      targetInfo.targetText,
      screenPos.x - targetInfo.targetText.length * 3,
      currentY,
      targetInfo.targetType === 'entity' ? U32_TARGET_ENT : U32_TARGET_LOC
    );
    currentY += 14;
    if (player.actionHasSkillStats) {
      const statsText = `AoE: ${player.actionSkillAoE || 0}, Range: ${player.actionSkillRange || 0}`;
      drawTextWithShadow(dl, statsText, screenPos.x - statsText.length * 3, currentY, U32_LIGHT_GREEN);
      currentY += 14;
    }
    drawLocalActionTargetOverlay(dl, player, targetInfo, cachedPlayerPos);
  }

  if (!st.isIdle || hasAction) {
    const stateText = !st.isIdle ? '[PLAYING]' : hasAction ? '[ACTION]' : '[IDLE]';
    const stateCol = !st.isIdle ? U32_GREEN_PLAY : hasAction ? U32_ACTION_STATE : U32_GRAY_50;
    drawTextWithShadow(dl, stateText, screenPos.x - stateText.length * 3, currentY, stateCol);
    currentY += 14;
  }

  if (!st.isIdle && (animMode === ANIM_DISPLAY.PROGRESS_BAR || st.animProgress > 0)) {
    const barW = 80;
    const barH = 6;
    const barX = screenPos.x - barW * 0.5;
    const barProg =
      st.animDuration > 0 && st.animProgress > st.animDuration ? st.animProgress % st.animDuration : st.animProgress;
    const barPct = Math.min(1, barProg / (st.animDuration > 0 ? st.animDuration : 5.0));
    dl.addRectFilled({ x: barX, y: currentY }, { x: barX + barW, y: currentY + barH }, U32_BAR_BG_DARK);
    dl.addRectFilled(
      { x: barX, y: currentY },
      { x: barX + barW * barPct, y: currentY + barH },
      st.animDuration > 0 ? U32_ANIM_OK : colorToU32(animColor)
    );
    dl.addRect({ x: barX, y: currentY }, { x: barX + barW, y: currentY + barH }, U32_BORDER_30, 0, 0, 1);
  }
}

const categorySettingsCache = new Map();
let cacheFrame = -1;

function getCachedCategorySettings(cat) {
  if (cacheFrame !== frameCount) {
    categorySettingsCache.clear();
    cacheFrame = frameCount;
  }
  let settings = categorySettingsCache.get(cat);
  if (!settings) {
    settings = getCategorySettings(cat);
    categorySettingsCache.set(cat, settings);
  }
  return settings;
}

export function filterEntities(entities, player) {
  return _filterEntitiesInto([], entities, player, false);
}

const _espFilteredScratch = [];
const _espFilteredSlotPool = [];
const _EMPTY_FILTERED = Object.freeze([]);

function _filterEntitiesInto(filtered, entities, player, pooled) {
  filtered.length = 0;
  if (!Array.isArray(entities) || !player) return filtered;
  const playerAddr = player.address;
  const minDist = Math.max(0, Number(currentSettings.minDistance) || 0);
  const maxDist = Math.max(minDist + 1, Number(currentSettings.maxDistance) || 205);
  const minDistSq = minDist * minDist;
  const maxDistSq = maxDist * maxDist;
  const pgx = player.gridX;
  const pgy = player.gridY;
  const filterDaemons = currentSettings.filterDaemons !== false;

  for (let i = 0, len = entities.length; i < len; i++) {
    const e = entities[i];
    if (!e || !Number.isFinite(e.worldX) || !Number.isFinite(e.worldY)) continue;
    if (e.isLocalPlayer || e.address === playerAddr) continue;

    if (Number.isFinite(pgx) && Number.isFinite(pgy) && Number.isFinite(e.gridX) && Number.isFinite(e.gridY)) {
      const dx = e.gridX - pgx;
      const dy = e.gridY - pgy;
      const distSq = dx * dx + dy * dy;
      if (distSq < minDistSq || distSq > maxDistSq) continue;
    }

    const meta = getEntityStaticMeta(e);
    if (filterDaemons && meta.isDaemon) continue;
    if (currentSettings.filterMode !== 0 && !passesMetadataFilter(e)) continue;

    const cat = meta.cat;
    const catSettings = getCachedCategorySettings(cat);

    if (!catSettings.enabled) continue;
    if (catSettings.renderMode === RENDER.NONE) continue;
    if (catSettings.onlyAlive && (!e.isAlive || isEntityDeadOrZeroHp(e))) continue;
    if (catSettings.onlyUnopened && e.chestIsOpened === true) continue;
    if (catSettings.onlyTargetable && e.isTargetable === false) continue;
    if (!passesCategoryFilter(e, catSettings, cat)) continue;

    if (pooled) {
      const idx = filtered.length;
      let slot = _espFilteredSlotPool[idx];
      if (!slot) {
        slot = { entity: null, cat: null, catSettings: null, displayName: '', screenPos: null };
        _espFilteredSlotPool[idx] = slot;
      }
      slot.entity = e;
      slot.cat = cat;
      slot.catSettings = catSettings;
      slot.displayName = meta.displayName;
      slot.screenPos = null;
      filtered.push(slot);
    } else {
      filtered.push({ entity: e, cat, catSettings, displayName: meta.displayName, screenPos: null });
    }
  }
  if (pooled) {
    for (let i = filtered.length; i < _espFilteredSlotPool.length; i++) {
      const s = _espFilteredSlotPool[i];
      if (s.entity === null) break;
      s.entity = null;
      s.catSettings = null;
      s.screenPos = null;
    }
  }

  return filtered;
}

function _sekSpec(tag, color, radius) {
  return Object.freeze({ tag, color: Object.freeze(color), radius });
}
const SEK_SPEC_CRYSTAL = _sekSpec('DEATH CRYSTAL', [1.0, 0.18, 0.22, 0.95], 42);
const SEK_SPEC_LEVER = _sekSpec('LEVER', [0.22, 0.88, 1.0, 0.92], 34);
const SEK_SPEC_VAULT = _sekSpec('VAULT CHEST', [0.92, 0.78, 0.25, 0.95], 36);
const SEK_SPEC_VAULT_GRAND = _sekSpec('VAULT: GRAND SPECTRUM', [1.0, 0.55, 0.12, 1.0], 36);
const SEK_SPEC_VAULT_RADIUS = _sekSpec('VAULT: RADIUS JEWEL', [1.0, 0.65, 0.18, 1.0], 36);
const SEK_SPEC_VAULT_RELIC = _sekSpec('VAULT: LARGE RELIC', [0.95, 0.82, 0.25, 1.0], 36);
const SEK_SPEC_VAULT_JEWEL = _sekSpec('VAULT: JEWEL', [0.45, 0.85, 1.0, 0.95], 36);
const SEK_SPEC_VAULT_CURRENCY = _sekSpec('VAULT: CURRENCY', [0.95, 0.85, 0.45, 0.95], 36);
const SEK_SPEC_TRAP = _sekSpec('TRAP', [1.0, 0.52, 0.15, 0.82], 28);

export function classifySekhemaEntity(e) {
  if (!e || typeof e !== 'object') return null;
  const m = String(e.baseEntityPath || e.path || e.name || '');
  if (!m) return null;
  if (m.includes('HourglassLethal') || _RX_H1.test(m)) {
    if (e.isTargetable === false || e.isDead === true || e.stateMachineVal === 1) return null;
    return SEK_SPEC_CRYSTAL;
  }
  if (m.includes('SanctumGenericLever') || _RX_H2.test(m)) {
    if (e.isTargetable === false) return null;
    return SEK_SPEC_LEVER;
  }
  if (
    _RX_H3.test(m) &&
    (e.entityType === 'Chest' || e.chestIsOpened !== undefined || _RX_H4.test(m)) &&
    e.chestIsOpened !== true &&
    e.isTargetable !== false
  ) {
    if (m.includes('GrandSpectrum')) return SEK_SPEC_VAULT_GRAND;
    if (m.includes('RadiusJewels')) return SEK_SPEC_VAULT_RADIUS;
    if (m.includes('LargeRelic')) return SEK_SPEC_VAULT_RELIC;
    if (m.includes('Jewels')) return SEK_SPEC_VAULT_JEWEL;
    if (m.includes('Currency')) return SEK_SPEC_VAULT_CURRENCY;
    return SEK_SPEC_VAULT;
  }
  if (isSekhemaTrapHazard(e) && e.entityType !== 'Monster' && e.entityType !== 'Chest') {
    return SEK_SPEC_TRAP;
  }
  return null;
}

function readSekhemaHudState() {
  const api = getEspRawApi();
  if (POE2Cache.inLoadingTransition || !isInGameMemorySafe(api)) {
    return { honour: _sekHonourText, keys: _sekKeysText };
  }
  if (frameCount - _sekHudFrame < 10) {
    return { honour: _sekHonourText, keys: _sekKeysText };
  }
  _sekHudFrame = frameCount;
  try {
    const gui = getGameUi(api);
    if (gui && OFFSETS.SEKHEMA) {
      if (Array.isArray(OFFSETS.SEKHEMA.HonourHudPath)) {
        const el = uiNav(api, gui, OFFSETS.SEKHEMA.HonourHudPath);
        if (el) {
          const txt = uiText(api, el) || readStdWString(api, el + OFFSETS.UI.StdWString);
          if (txt && txt.trim()) _sekHonourText = txt.trim();
        }
      }
      if (Number.isFinite(OFFSETS.SEKHEMA.KeysHudBase)) {
        const labels = ['B', 'S', 'G'];
        const parts = [];
        for (let k = 1; k <= 3; k++) {
          const kel = uiNav(api, gui, [OFFSETS.SEKHEMA.KeysHudBase, k, 1]);
          if (!kel) continue;
          const ktxt = uiText(api, kel) || readStdWString(api, kel + OFFSETS.UI.StdWString);
          if (ktxt && ktxt.trim()) parts.push(`${labels[k - 1]}:${ktxt.trim()}`);
        }
        _sekKeysText = parts.join(' ');
      }
    }
  } catch {}
  return { honour: _sekHonourText, keys: _sekKeysText };
}

function _pickHonourStat(src, id) {
  if (!src) return 0;
  if (Array.isArray(src)) {
    for (let i = 0; i < src.length; i++) {
      const s = src[i];
      if (s && (s.key === id || s.id === id) && Number.isFinite(s.value)) return s.value;
    }
    return 0;
  }
  if (src instanceof Map) {
    const v = src.get(id);
    return Number.isFinite(v) ? v : 0;
  }
  if (typeof src === 'object') {
    const v = src[id];
    return Number.isFinite(v) ? v : 0;
  }
  return 0;
}
function _readHonourAny(src, liveId, fallbackId) {
  const v = _pickHonourStat(src, liveId);
  if (v > 0) return v;
  return liveId !== fallbackId ? _pickHonourStat(src, fallbackId) : 0;
}

function readMaxHonourStat(player) {
  const liveId =
    typeof POE2Cache.resolveStatId === 'function'
      ? POE2Cache.resolveStatId('sanctum_maximum_honour', POE2_STAT_IDS.MAX_HONOUR)
      : POE2_STAT_IDS.MAX_HONOUR;
  const fallbackId = POE2_STAT_IDS.MAX_HONOUR;
  try {
    const cached = typeof POE2Cache.getStats === 'function' ? POE2Cache.getStats() : null;
    const v1 = _readHonourAny(cached, liveId, fallbackId);
    if (v1 > 0) return v1;
  } catch {}
  const v2 = _readHonourAny(player?.statsFromItems, liveId, fallbackId);
  if (v2 > 0) return v2;
  return _readHonourAny(player?.statsFromBuffs, liveId, fallbackId);
}

function drawSekhemaOverlay(dl, player, entities) {
  if (currentSettings.showSekhemaOverlay === false) return;
  let area = null;
  const api = getEspRawApi();
  try {
    area =
      (typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null) ||
      (api && isInGameMemorySafe(api) ? api.getAreaInfo?.() : null) ||
      null;
  } catch {}
  const areaId = area?.areaId || area?.id || '';
  const areaName = area?.areaName || area?.name || '';
  if (!isSanctumArea(area) && !_RX_H5.test(areaId) && !_RX_H6.test(areaName)) return;

  const sekHelperActive = isSuiteModuleEnabled('sekhema_helper');
  if (sekHelperActive) return;

  const hud = readSekhemaHudState();
  const maxHonour = readMaxHonourStat(player);

  if (hud.honour || hud.keys || maxHonour > 0) {
    const keyPart = hud.keys ? ` | Keys ${hud.keys}` : '';
    const banner = `SEKHEMA HONOUR: ${hud.honour || '?'} (Max ${maxHonour || '?'})${keyPart}`;
    const width = Math.max(320, banner.length * 7 + 28);
    const slot = reserveHudSlot(ImGui, 'top_left', 'esp_sekhema_honour', width, 26);
    const curVal = parseFloat(String(hud.honour || '').replace(_RX_H7, ''));
    if (Number.isFinite(curVal) && maxHonour > 0) {
      const frac = Math.max(0, Math.min(1, curVal / maxHonour));
      hudGaugeBar(
        dl,
        { x: slot.x, y: slot.y },
        { x: slot.x + width, y: slot.y + 26 },
        frac,
        banner,
        frac < 0.35 ? 'err' : 'gold'
      );
    } else {
      dl.addRectFilled({ x: slot.x, y: slot.y }, { x: slot.x + width, y: slot.y + 26 }, U32_BOSS_BG);
      dl.addRect({ x: slot.x, y: slot.y }, { x: slot.x + width, y: slot.y + 26 }, U32_BOSS_BORDER, 3, 0, 1.5);
      dl.addText(banner, { x: slot.x + 8, y: slot.y + 6 }, U32_BOSS_NAME);
    }
  }

  const pulse = 0.65 + 0.35 * Math.sin(getTimeSec() * 11.0);
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!e || !Number.isFinite(e.worldX) || !Number.isFinite(e.worldY)) continue;
    const spec = classifySekhemaEntity(e);
    if (!spec) continue;
    const wz = Number.isFinite(e.terrainHeight) ? e.terrainHeight : e.worldZ || 0;
    const sp = w2s(e.worldX, e.worldY, wz);
    if (!sp) continue;
    _scratchSekCol[0] = spec.color[0];
    _scratchSekCol[1] = spec.color[1];
    _scratchSekCol[2] = spec.color[2];
    _scratchSekCol[3] = Math.min(1, spec.color[3] * (spec.tag === 'DEATH CRYSTAL' ? pulse : 1));
    const colU32 = colorToU32(_scratchSekCol);
    dl.addCircle(sp, spec.radius * 0.45, colU32, 20, 2);
    const slot = claimLabelSlot(sp.x - spec.tag.length * 3, sp.y - 24);
    dl.addText(spec.tag, slot, colU32);
  }
}

function recordEspTelemetry(drawnCount, renderMs) {
  debugStats.drawn = drawnCount;
  debugStats.lastRenderMs = renderMs;
  if (frameCount % 3 !== 0 && _sparkRingCount >= 4) return;
  _drawnEntitiesRing[_sparkRingHead] = drawnCount;
  _renderBudgetMsRing[_sparkRingHead] = renderMs;
  _sparkRingHead = (_sparkRingHead + 1) % MAX_ESP_SPARK_SAMPLES;
  if (_sparkRingCount < MAX_ESP_SPARK_SAMPLES) _sparkRingCount++;
  const start = _sparkRingCount < MAX_ESP_SPARK_SAMPLES ? 0 : _sparkRingHead;
  _drawnEntitiesHistory.length = _sparkRingCount;
  _renderBudgetMsHistory.length = _sparkRingCount;
  for (let i = 0; i < _sparkRingCount; i++) {
    const idx = (start + i) % MAX_ESP_SPARK_SAMPLES;
    _drawnEntitiesHistory[i] = _drawnEntitiesRing[idx];
    _renderBudgetMsHistory[i] = _renderBudgetMsRing[idx];
  }
}

export function getEntityModStrings(entity) {
  if (typeof POE2Cache.getEntityModStrings === 'function') {
    const shared = POE2Cache.getEntityModStrings(entity);
    if (shared && shared.length > 0) return shared;
  }
  if (!entity || typeof entity !== 'object') return _EMPTY_FILTER_ARR;
  if (entity.id && _rareMonsterModsCache.has(entity.id)) {
    return _rareMonsterModsCache.get(entity.id);
  }
  return _EMPTY_FILTER_ARR;
}

function refreshRareMonsterModsCacheIfNeeded(entities) {
  if (typeof POE2Cache.refreshRareMonsterModsCache === 'function') {
    try {
      POE2Cache.refreshRareMonsterModsCache(entities, Math.min(220, Number(currentSettings.maxDistance) || 205));
    } catch (e) {
      debugStats.errors.push(`Rare mod scan failed: ${e?.message || e}`);
      if (debugStats.errors.length > 8) debugStats.errors.shift();
    }
    return;
  }
  const nowMs = Date.now();
  if (nowMs - _rareModScanAt < 500) return;
  _rareModScanAt = nowMs;
}

const VOID_ST_NONE = Object.freeze({ isLightless: false, insideCloudImmune: false });
const VOID_ST_OUTSIDE = Object.freeze({ isLightless: true, insideCloudImmune: false });
const VOID_ST_IMMUNE = Object.freeze({ isLightless: true, insideCloudImmune: true });

export function getEntityVoidImmunityState(entity, precomputedMods = null) {
  if (!entity || !entity.isAlive || isEntityDeadOrZeroHp(entity) || isFriendlyOrHiddenMonster(entity)) {
    return VOID_ST_NONE;
  }
  let isLightless = false;
  let insideCloudImmune = false;
  const p = String(entity.baseEntityPath || entity.path || '');
  if (p.includes('LightlessWells')) isLightless = true;

  const mods = Array.isArray(precomputedMods) ? precomputedMods : getEntityModStrings(entity);
  for (let i = 0; i < mods.length; i++) {
    const mn = mods[i];
    if (mn.includes('MonsterAbyssLightlessFaction1') || mn.includes('LightlessWells')) {
      isLightless = true;
      break;
    }
  }

  const buffs = Array.isArray(entity.buffs) ? entity.buffs : _EMPTY_FILTER_ARR;
  for (let i = 0; i < buffs.length; i++) {
    const bn = String(buffs[i]?.name || buffs[i] || '').toLowerCase();
    if (!bn) continue;
    if (bn.includes('abyss_lightless_well_immune')) {
      isLightless = true;
      insideCloudImmune = true;
      break;
    }
    if (bn.includes('abyss_lightless_well')) {
      isLightless = true;
    }
  }
  return insideCloudImmune ? VOID_ST_IMMUNE : isLightless ? VOID_ST_OUTSIDE : VOID_ST_NONE;
}

const _DEST_OPTS_ANY_8 = Object.freeze({ requireActiveAction: false, minDistW: 8 });
const _DEST_OPTS_ANY_40 = Object.freeze({ requireActiveAction: false, minDistW: 40 });
const _espSegPair = [null, null];
const WISP_ENTITY_RX = /Ritual.*Wisp|Azmeri.*(?:Spirit|Wisp)|Wildwood.*Wisp|TormentedSpiritofthe/i;
const WISP_BUFF_RX = /azmeri|wisp|spirit_touched|possessed|tormented_spirit_power|spirit_boost_tracker/i;
const CONQUEROR_PIN_RX = /Conqueror|Stronghold|SupplyCache|Fortification|SiegeCache/i;

export function classifyAzmeriWildwoodPoi(pStr) {
  if (!pStr || typeof pStr !== 'string') return null;
  if (pStr.includes('Azmeri/OmenChest') || pStr.includes('LeagueAzmeri/OmenChest')) {
    return { label: 'OMEN CHEST', icon: 'chest', color: U32_CONQUEROR };
  }
  if (pStr.includes('Azmeri/UniqueDealer')) {
    return { label: 'WILDWOOD DEALER', icon: 'star', color: U32_CONQUEROR };
  }
  if (pStr.includes('VoodooKingBoss')) {
    return { label: 'KING IN THE MISTS', icon: 'boss', color: U32_MOD_ALERT };
  }
  if (pStr.includes('Azmeri/SacrificeAltarObjects')) {
    return { label: 'SACRIFICE ALTAR', icon: 'ritual', color: U32_HIVE };
  }
  if (pStr.includes('Azmeri/AzmeriDustConverter')) {
    return { label: 'DUST CONVERTER', icon: 'star', color: U32_WISP };
  }
  if (pStr.includes('Azmeri/AzmeriLightBomb')) {
    return { label: 'LIGHT BOMB', icon: 'star', color: U32_WISP };
  }
  if (pStr.includes('Azmeri/AzmeriFuelResupply')) {
    return { label: 'WISP FUEL', icon: 'star', color: U32_WISP_TOUCHED };
  }
  if (pStr.includes('Azmeri/AzmeriFlaskRefill')) {
    return { label: 'FLASK WELL', icon: 'shrine', color: U32_WISP };
  }
  return null;
}

const _poiPinClassCache = new Map();
const _POI_PIN_NONE = Object.freeze({
  any: false,
  wild: null,
  exp: false,
  hive: false,
  conq: false,
  conqTag: '',
  wisp: false,
});
function _classifyPoiPinPath(pStr) {
  let c = _poiPinClassCache.get(pStr);
  if (c !== undefined) return c;
  const wild = classifyAzmeriWildwoodPoi(pStr);
  const exp = _RX_H8.test(pStr);
  const hive = _RX_H9.test(pStr);
  const conq = CONQUEROR_PIN_RX.test(pStr);
  const conqTag = conq
    ? _RX_H10.test(pStr)
      ? 'SUPPLY CACHE'
      : _RX_H11.test(pStr)
        ? 'FORTIFICATION'
        : 'STRONGHOLD'
    : '';
  const wisp = WISP_ENTITY_RX.test(pStr);
  c = wild || exp || hive || conq || wisp ? { any: true, wild, exp, hive, conq, conqTag, wisp } : _POI_PIN_NONE;
  if (_poiPinClassCache.size >= 4096) _poiPinClassCache.clear();
  _poiPinClassCache.set(pStr, c);
  return c;
}

function drawWorldPoiPin(dl, e, pStr, nowSec, dashOffset, chevronPhase) {
  if (!Number.isFinite(e.worldX)) return false;

  const pin = _classifyPoiPinPath(pStr);
  if (!pin.any) return false;
  const wildwood = pin.wild;
  if (wildwood && e.chestIsOpened !== true) {
    const s = w2s(e.worldX, e.worldY, (e.worldZ || 0) + 60);
    if (s && s.visible) {
      drawVectorIcon(dl, wildwood.icon, s, 11, wildwood.color);
      dl.addText(rawDrawText(wildwood.label), { x: s.x - wildwood.label.length * 3.3, y: s.y - 26 }, wildwood.color);
    }
    return true;
  }

  if (pin.exp) {
    const s = w2s(e.worldX, e.worldY, (e.worldZ || 0) + 65);
    if (s && s.visible) {
      drawVectorIcon(dl, 'expedition', s, 12, U32_MONOLITH);
      dl.addText(rawDrawText('RUNEFORGE MONOLITH'), { x: s.x - 54, y: s.y - 28 }, U32_MONOLITH);
    }
    return true;
  }
  if (pin.hive) {
    const s = w2s(e.worldX, e.worldY, (e.worldZ || 0) + 70);
    if (s && s.visible) {
      drawVectorIcon(dl, 'breach', s, 13, U32_HIVE);
      dl.addText(rawDrawText('BREACH HIVE'), { x: s.x - 36, y: s.y - 30 }, U32_HIVE);
    }
    return true;
  }
  if (pin.conq && e.chestIsOpened !== true) {
    const s = w2s(e.worldX, e.worldY, (e.worldZ || 0) + 65);
    if (s && s.visible) {
      const tag = pin.conqTag;
      drawVectorIcon(dl, 'citadel', s, 12, U32_CONQUEROR);
      dl.addText(rawDrawText(tag), { x: s.x - tag.length * 3.2, y: s.y - 28 }, U32_CONQUEROR);
    }
    return true;
  }
  if (pin.wisp && e.isAlive !== false && e.isDead !== true) {
    const spiritInfo = classifyAzmeriSpirit(pStr, null, e.buffs);
    if (spiritInfo && spiritInfo.isDaemonDuplicate) return true;
    const s = w2s(e.worldX, e.worldY, e.worldZ || 0);
    if (s && s.visible) {
      const col = spiritInfo?.highValue ? U32_CONQUEROR : U32_WISP;
      const lbl = spiritInfo?.label || 'AZMERI WISP';
      if (typeof dl.addCircle === 'function') dl.addCircle(s, 22 + 3 * Math.sin(nowSec * 6.0), col, 20, 2.0);
      drawVectorIcon(dl, 'star', s, 8, col);
      dl.addText(rawDrawText(lbl), { x: s.x - lbl.length * 3.3, y: s.y - 34 }, col);
      if (isValidActionDestination(e, e.actionTargetX, e.actionTargetY, _DEST_OPTS_ANY_40)) {
        const dst = w2s(e.actionTargetX * GRID_TO_WORLD_RATIO, e.actionTargetY * GRID_TO_WORLD_RATIO, e.worldZ || 0);
        if (dst && dst.visible) {
          _espSegPair[0] = s;
          _espSegPair[1] = dst;
          drawDashedPolylineAA(dl, _espSegPair, col, 1.8, 8, 5, dashOffset, false);
          _espSegPair[0] = null;
          _espSegPair[1] = null;
          drawChevrons(dl, s, dst, col, 6, 22, chevronPhase, 1.8);
        }
      }
    }
    return true;
  }
  return false;
}

const HIDDEN_LEAPING_BOSS_RX = /leap|slam|drop|land|impact|emerge|dive|crash/i;

function isFriendlyMonsterEntity(e) {
  if (!e || typeof e !== 'object') return true;
  return Boolean(
    e.entityType === 'MonsterFriendly' ||
    e.entitySubtype === 'MonsterFriendly' ||
    e.reaction === 1 ||
    e.isFriendly === true ||
    e.isAllied === true ||
    e.isMine === true ||
    e.isHostile === false
  );
}

export function computeMeleeDangerConeSpec(e) {
  if (
    !e ||
    !e.isAlive ||
    isEntityDeadOrZeroHp(e) ||
    isFriendlyMonsterEntity(e) ||
    isEncounterDaemonEntity(e) ||
    isPassiveBoneWallEntity(e)
  ) {
    return null;
  }
  const rarity = Number(e.rarity) || 0;
  const animName = String(e.animationName || e.currentActionName || e.actionSkillName || '');
  const hiddenLeapingBoss = e.isHiddenMonster === true && rarity >= 3 && HIDDEN_LEAPING_BOSS_RX.test(animName);
  if (e.isHiddenMonster === true && !hiddenLeapingBoss) return null;
  if (rarity < 2 || !Number.isFinite(e.worldX) || !Number.isFinite(e.worldY)) return null;
  const isAttacking = Boolean(e.hasActiveAction) || DANGEROUS_STAGES_RX.test(animName) || hiddenLeapingBoss;
  if (!isAttacking) return null;

  let angleRad = null;
  const destGX = e.actionTargetX;
  const destGY = e.actionTargetY;
  if (isValidActionDestination(e, destGX, destGY, _DEST_OPTS_ANY_8)) {
    const dx = destGX * GRID_TO_WORLD_RATIO - e.worldX;
    const dy = destGY * GRID_TO_WORLD_RATIO - e.worldY;
    if (dx * dx + dy * dy >= 64) {
      angleRad = Math.atan2(dy, dx);
    }
  }
  if (angleRad === null) {
    const yaw = readEntityFacingYaw(e);
    if (yaw !== null && Number.isFinite(yaw)) {
      angleRad = yaw;
    }
  }
  if (angleRad === null) return null;

  const isBoss = rarity >= 3;
  const baseReach = isBoss ? 290 : 185;
  const boundsW = Math.max(Number(e.boundsX) || 0, Number(e.boundsY) || 0);
  const boundsReach = boundsW > 0 ? Math.round(boundsW * 2.4 + 120) : 0;
  const skillReach = Number(e.actionSkillRange) > 0 ? Math.round(Number(e.actionSkillRange) * GRID_TO_WORLD_RATIO) : 0;
  const reachWorld = Math.max(baseReach, Math.min(isBoss ? 540 : 340, Math.max(boundsReach, skillReach)));
  return {
    active: true,
    isBoss,
    angleRad,
    halfArcRad: isBoss ? (52 * Math.PI) / 180 : (40 * Math.PI) / 180,
    reachWorld,
    originX: e.worldX,
    originY: e.worldY,
    originZ: Number(e.worldZ) || 0,
  };
}

const _CONE_BOSS_FILL = Object.freeze([0.95, 0.2, 0.22, 1]);
const _CONE_RARE_FILL = Object.freeze([0.98, 0.62, 0.16, 1]);
const _CONE_BOSS_STROKE = Object.freeze([0.98, 0.28, 0.3, 1]);
const _CONE_RARE_STROKE = Object.freeze([0.98, 0.72, 0.24, 1]);

function drawMeleeDangerCone(dl, e, nowSec) {
  if (currentSettings.showMeleeDangerArcs === false) return;
  const spec = computeMeleeDangerConeSpec(e);
  if (!spec) return;
  const sOrigin = w2s(spec.originX, spec.originY, spec.originZ, _meleeConeProj);
  if (!sOrigin?.visible) return;

  const SEGMENTS = 6;
  _meleeConePts[0].x = sOrigin.x;
  _meleeConePts[0].y = sOrigin.y;
  for (let i = 0; i <= SEGMENTS; i++) {
    const t = i / SEGMENTS;
    const a = spec.angleRad - spec.halfArcRad + t * spec.halfArcRad * 2;
    const wx = spec.originX + Math.cos(a) * spec.reachWorld;
    const wy = spec.originY + Math.sin(a) * spec.reachWorld;
    const sp = w2s(wx, wy, spec.originZ, _meleeConeProj);
    if (!sp?.visible) return;
    _meleeConePts[i + 1].x = sp.x;
    _meleeConePts[i + 1].y = sp.y;
  }
  const pts = _meleeConePts;

  const pulse = 0.72 + 0.28 * Math.sin(nowSec * 9.5);
  const fillCol = spec.isBoss ? colorToU32(_CONE_BOSS_FILL, 0.16 * pulse) : colorToU32(_CONE_RARE_FILL, 0.12 * pulse);
  const strokeCol = spec.isBoss
    ? colorToU32(_CONE_BOSS_STROKE, 0.85 * pulse)
    : colorToU32(_CONE_RARE_STROKE, 0.72 * pulse);

  if (typeof dl.addTriangleFilled === 'function') {
    for (let i = 1; i < pts.length - 1; i++) {
      dl.addTriangleFilled(pts[0], pts[i], pts[i + 1], fillCol);
    }
  }
  if (typeof dl.addLine === 'function') {
    const strokeW = spec.isBoss ? 2.0 : 1.4;
    for (let i = 0; i < pts.length; i++) {
      dl.addLine(pts[i], pts[(i + 1) % pts.length], strokeCol, strokeW);
    }
  }
}

export function isValidActionDestination(e, destGX, destGY, opts = null) {
  const requireActive = !opts || opts.requireActiveAction !== false;
  if (!e || (requireActive && !e.hasActiveAction)) return false;
  if (!Number.isFinite(destGX) || !Number.isFinite(destGY)) return false;
  if (destGX <= 0 || destGY <= 0 || destGX >= 16384 || destGY >= 16384) return false;
  const minDistW = opts && Number.isFinite(opts.minDistW) ? opts.minDistW : 40;
  const maxDistW = opts && Number.isFinite(opts.maxDistW) ? opts.maxDistW : 2500;
  const destWX = destGX * GRID_TO_WORLD_RATIO;
  const destWY = destGY * GRID_TO_WORLD_RATIO;
  if (!Number.isFinite(e.worldX) || !Number.isFinite(e.worldY)) return false;
  const distW = Math.hypot(destWX - e.worldX, destWY - e.worldY);
  return distW >= minDistW && distW <= maxDistW;
}

function getMemoizedRareAffixAlert(entityId, mods) {
  if (!mods || mods.length === 0) return null;
  const m0 = mods[0] || '';
  const memo = entityId ? _rareAlertMemo.get(entityId) : undefined;
  if (memo && memo.len === mods.length && memo.m0 === m0) return memo.result;
  const threats = selectMonsterThreatBadges(mods, { minTier: MONSTER_AFFIX_TIERS.NOTABLE, maxLines: 2 });
  let alertTag = '';
  let isDeadly = false;
  if (threats.length > 0) {
    isDeadly = threats[0].tier >= MONSTER_AFFIX_TIERS.DEADLY;
    alertTag = threats.map((t) => t.name).join(' | ');
  } else {
    for (let m = 0; m < mods.length; m++) {
      const mn = mods[m];
      if (MOD_ALERT_RX.test(mn)) {
        isDeadly = true;
        alertTag = _RX_H12.test(mn) ? 'VOLATILE' : _RX_H13.test(mn) ? 'CB' : _RX_H14.test(mn) ? 'AMANAMU' : 'ON-DEATH';
        break;
      }
    }
  }
  const result = alertTag ? { alertTag, isDeadly } : null;
  if (entityId) {
    if (memo) {
      memo.len = mods.length;
      memo.m0 = m0;
      memo.result = result;
    } else {
      if (_rareAlertMemo.size > 256) _rareAlertMemo.clear();
      _rareAlertMemo.set(entityId, { len: mods.length, m0, result });
    }
  }
  return result;
}

const _rareBadgeScratch = { affix: null, b0: '', b1: '', deadly: false, str: '' };
function _rareBadgeText(e, affixAlert, buffAlerts) {
  const key = e.id || 0;
  let rec = key ? _rareBadgeTextCache.get(key) : undefined;
  if (rec === undefined) {
    if (key) {
      if (_rareBadgeTextCache.size >= 256) _rareBadgeTextCache.clear();
      rec = { affix: undefined, b0: '', b1: '', deadly: false, str: '' };
      _rareBadgeTextCache.set(key, rec);
    } else {
      rec = _rareBadgeScratch;
      rec.affix = undefined;
    }
  }
  const nb = buffAlerts ? buffAlerts.length : 0;
  const b0 = nb > 0 ? String(buffAlerts[0].label) : '';
  const b1 = nb > 1 ? String(buffAlerts[1].label) : '';
  let isDeadly = Boolean(affixAlert?.isDeadly);
  if (nb > 0 && buffAlerts[0].severity === 'deadly') isDeadly = true;
  if (rec.affix !== affixAlert || rec.b0 !== b0 || rec.b1 !== b1 || rec.deadly !== isDeadly) {
    rec.affix = affixAlert;
    rec.b0 = b0;
    rec.b1 = b1;
    rec.deadly = isDeadly;
    let tagText = affixAlert ? affixAlert.alertTag : '';
    if (nb > 0) {
      const bTag = nb === 1 ? b0 : `${b0} | ${b1}`;
      tagText = tagText ? `${tagText} | ${bTag}` : bTag;
    }
    rec.str = rawDrawText(`${isDeadly ? '!' : '*'} ${tagText}`);
  }
  if (rec === _rareBadgeScratch) rec.affix = null;
  return rec;
}

function _drawRareAffixAndBuffBadge(dl, e, mods, buffs, voidSt, headScreen) {
  const affixAlert = getMemoizedRareAffixAlert(e.id || 0, mods);
  const buffAlerts = buffs && buffs.length > 0 ? getMonsterNotableBuffAlerts(e, 2) : null;
  if (!affixAlert && (!buffAlerts || buffAlerts.length === 0)) return;
  const s = headScreen || w2s(e.worldX, e.worldY, (e.worldZ || 0) + 95);
  if (!s?.visible) return;
  const badge = _rareBadgeText(e, affixAlert, buffAlerts);
  const badgeCol = badge.deadly ? U32_MOD_ALERT : U32_CONQUEROR;
  const badgeY = voidSt.isLightless ? s.y - 58 : s.y - 18;
  drawVectorIcon(dl, 'warning', _setV2(_espPtA, s.x - 32, badgeY + 6), 6, badgeCol);
  dl.addText(badge.str, _setV2(_espPtA, s.x - 22, badgeY), badgeCol);
}

function drawRareMonsterAlerts(dl, e, nowSec, dashOffset) {
  if (!Number.isFinite(e.worldX)) return;
  drawMeleeDangerCone(dl, e, nowSec);

  const mods = getEntityModStrings(e);
  const buffs = Array.isArray(e.buffs) ? e.buffs : null;
  const hostSpirit = classifyAzmeriSpirit('', mods, buffs || _EMPTY_FILTER_ARR);
  let wispLabel = hostSpirit?.label || '';
  if (!wispLabel && buffs && buffs.length > 0) {
    for (let b = 0; b < buffs.length; b++) {
      if (WISP_BUFF_RX.test(String(buffs[b]?.name || buffs[b] || ''))) {
        wispLabel = 'WISP-TOUCHED';
        break;
      }
    }
  }
  if (wispLabel) {
    const s = w2s(e.worldX, e.worldY, (e.worldZ || 0) + 55);
    if (s && s.visible) {
      const col = hostSpirit?.highValue ? U32_CONQUEROR : U32_WISP_TOUCHED;
      if (typeof dl.addCircle === 'function') dl.addCircle(s, 28 + 3 * Math.sin(nowSec * 7.0), col, 22, 2.4);
      dl.addText(rawDrawText(wispLabel), { x: s.x - wispLabel.length * 3.3, y: s.y - 42 }, col);
    }
  }

  const voidSt = getEntityVoidImmunityState(e, mods);
  let headScreen = null;
  if (voidSt.isLightless) {
    headScreen = w2s(e.worldX, e.worldY, (e.worldZ || 0) + 95);
    const col = voidSt.insideCloudImmune ? U32_VOID_IMMUNE : U32_VOID_OUTSIDE;
    const pulseR = 26 + (voidSt.insideCloudImmune ? 4 * Math.sin(nowSec * 9.0) : 0);
    if (headScreen && headScreen.visible) {
      if (typeof dl.addCircle === 'function') {
        dl.addCircle(headScreen, pulseR, col, 22, voidSt.insideCloudImmune ? 3.0 : 2.0);
      }
      const lbl = voidSt.insideCloudImmune ? 'VOID IMMUNE - PULL OUT' : 'LIGHTLESS (VULNERABLE)';
      dl.addText(rawDrawText(lbl), { x: headScreen.x - lbl.length * 3.3, y: headScreen.y - pulseR - 14 }, col);
    }
  }

  const destGX = e.actionTargetX;
  const destGY = e.actionTargetY;
  if (isValidActionDestination(e, destGX, destGY)) {
    const destWX = destGX * GRID_TO_WORLD_RATIO;
    const destWY = destGY * GRID_TO_WORLD_RATIO;
    const s0 = w2s(e.worldX, e.worldY, e.worldZ || 0);
    const s1 = w2s(destWX, destWY, e.worldZ || 0);
    if (s0?.visible && s1?.visible) {
      const col = (e.rarity || 0) >= 3 ? U32_PATH_UNIQ : U32_PATH_RARE;
      _espSegPair[0] = s0;
      _espSegPair[1] = s1;
      drawDashedPolylineAA(dl, _espSegPair, col, (e.rarity || 0) >= 3 ? 2.4 : 1.8, 9, 5, dashOffset, false);
      _espSegPair[0] = null;
      _espSegPair[1] = null;
      if (typeof dl.addCircle === 'function') dl.addCircle(s1, 6, col, 12, 1.8);
    }
  }

  _drawRareAffixAndBuffBadge(dl, e, mods, buffs, voidSt, headScreen);
}

const _espFreezeScratch = {};

function drawPredictivePathsAndModAlerts(dl, entities) {
  if (!dl || !Array.isArray(entities) || currentSettings.showPredictivePaths === false) return;
  refreshRareMonsterModsCacheIfNeeded(entities);
  const nowSec = getTimeSec();
  const dashOffset = nowSec * 44;
  const chevronPhase = (nowSec * 1.4) % 1;

  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!e || e.isLocalPlayer) continue;
    const pStr = String(e.baseEntityPath || e.path || e.name || '');
    if (drawWorldPoiPin(dl, e, pStr, nowSec, dashOffset, chevronPhase)) continue;
    if (
      !e.isAlive ||
      isEntityDeadOrZeroHp(e) ||
      isFriendlyMonsterEntity(e) ||
      isEncounterDaemonEntity(e) ||
      isPassiveBoneWallEntity(e)
    ) {
      continue;
    }
    if (e.entityType !== 'Monster' || (e.rarity || 0) < 2) continue;
    if (e.isHiddenMonster === true) {
      drawMeleeDangerCone(dl, e, nowSec);
      continue;
    }
    drawRareMonsterAlerts(dl, e, nowSec, dashOffset);
  }
}

function formatBossIntelCue(intel) {
  if (!intel) return '';
  const dm = intel.damageMix || {};
  const parts = [];
  if (dm.phys >= 0.15) parts.push(`Phys ${Math.round(dm.phys * 100)}%`);
  if (dm.fire >= 0.15) parts.push(`Fire ${Math.round(dm.fire * 100)}%`);
  if (dm.cold >= 0.15) parts.push(`Cold ${Math.round(dm.cold * 100)}%`);
  if (dm.lightning >= 0.15) parts.push(`Light ${Math.round(dm.lightning * 100)}%`);
  if (dm.chaos >= 0.15) parts.push(`Chaos ${Math.round(dm.chaos * 100)}%`);
  return parts.length > 0 ? parts.slice(0, 3).join(' | ') : intel.tier || 'BOSS';
}

export function formatBossTtk(remEhp, dps) {
  const ehp = Number(remEhp);
  const rate = Number(dps);
  if (!Number.isFinite(ehp) || ehp <= 0 || !Number.isFinite(rate) || rate < 10) return '';
  const sec = Math.round(ehp / rate);
  if (sec <= 0 || sec > 3600) return '';
  if (sec >= 60) return `${Math.floor(sec / 60)}m${sec % 60 < 10 ? '0' : ''}${sec % 60}s`;
  return `${sec}s`;
}

export function updateBossDamageTrail(bossId, hpFrac, nowMs = Date.now()) {
  const f = Math.max(0, Math.min(1, Number(hpFrac) || 0));
  const id = Number(bossId) || 0;
  if (!id) return f;
  let rec = _bossTrailState.get(id);
  if (!rec) {
    if (_bossTrailState.size > 64) _bossTrailState.clear();
    rec = { trail: f, lastMs: nowMs };
    _bossTrailState.set(id, rec);
    return f;
  }
  const dtSec = Math.max(0, Math.min(0.5, (nowMs - rec.lastMs) * 0.001));
  rec.lastMs = nowMs;
  if (f >= rec.trail) {
    rec.trail = f;
  } else {
    rec.trail = Math.max(f, rec.trail - dtSec * 0.42);
  }
  return rec.trail;
}

export function resolveBossFreezeState(entity, poe2Api = null) {
  if (!entity) return { activeFrozen: false, buildupPct: 0, primed: false, label: '', show: false };
  const buffs = Array.isArray(entity.buffs) ? entity.buffs : [];
  let activeFrozen = false;
  for (let i = 0; i < buffs.length; i++) {
    const nm = String(buffs[i]?.name || '').toLowerCase();
    if (nm === 'frozen' || nm === 'freeze' || nm.includes('frozen_ailment') || _RX_H15.test(nm)) {
      activeFrozen = true;
      break;
    }
  }
  if (activeFrozen) {
    return { activeFrozen: true, buildupPct: 100, primed: false, label: 'FROZEN', show: true };
  }
  const actorPtr = Number(entity.actorComponentPtr || 0);
  const api = poe2Api || (typeof POE2Cache.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() : poe2);
  if (!isUserPtr(actorPtr) || !api || POE2Cache.inLoadingTransition || !isInGameMemorySafe(api)) {
    return { activeFrozen: false, buildupPct: 0, primed: false, label: '', show: false };
  }
  const frz = readActorFreezeBuildup(api, actorPtr, _espFreezeScratch);
  if (!frz.isValid || frz.buildupPct === null || frz.buildupPct < 5) {
    return { activeFrozen: false, buildupPct: 0, primed: false, label: '', show: false };
  }
  const label = frz.primed ? `PRIMED FRZ ${frz.buildupPct}%` : `FRZ ${frz.buildupPct}%`;
  return { activeFrozen: false, buildupPct: frz.buildupPct, primed: frz.primed, label, show: true };
}

function drawPinnedBossFreezeBar(dl, bx0, fy0, bw, freeze) {
  if (!freeze || !freeze.show) return;
  const fFrac = Math.max(0, Math.min(1, freeze.buildupPct / 100));
  const fCol = freeze.activeFrozen ? U32_BOSS_FRZ_ACTIVE : freeze.primed ? U32_BOSS_FRZ_PRIMED : U32_BOSS_FRZ_BUILD;
  dl.addRectFilled(_setV2(_bossHudP0, bx0, fy0), _setV2(_bossHudP1, bx0 + bw, fy0 + 9), U32_BOSS_WELL, 2);
  dl.addRectFilled(_setV2(_bossHudP0, bx0, fy0), _setV2(_bossHudP1, bx0 + bw * fFrac, fy0 + 9), fCol, 2);
  dl.addText(rawDrawText(freeze.label), _setV2(_bossHudP0, bx0 + 4, fy0 - 2), U32_WHITE_96);
}

export function isBossPrimedForStun(entity) {
  if (
    !entity ||
    !entity.isAlive ||
    isEntityDeadOrZeroHp(entity) ||
    isFriendlyOrHiddenMonster(entity) ||
    isEncounterDaemonEntity(entity) ||
    isPassiveBoneWallEntity(entity)
  ) {
    return false;
  }
  if (entity.isStunnable === true) return true;
  if (
    (entity.rarity || 0) >= 3 &&
    Number(entity.staggerMax) > 0 &&
    (Number(entity.staggerCurrent) || 0) / Number(entity.staggerMax) >= 0.8
  ) {
    return true;
  }
  const buffs = Array.isArray(entity.buffs) ? entity.buffs : [];
  for (let i = 0; i < buffs.length; i++) {
    const nm = String(buffs[i]?.name || buffs[i] || '').toLowerCase();
    if (nm.includes('primed_for_stun') || nm.includes('primed_stun') || nm === 'stunnable') return true;
  }
  return false;
}

export function selectPinnedBosses(entities, limit = 4) {
  if (!Array.isArray(entities) || entities.length === 0) return [];
  return _selectPinnedBossesInto(entities, limit, []);
}

function _comparePinnedBossId(a, b) {
  return (a.id || 0) - (b.id || 0);
}

function _selectPinnedBossesInto(entities, limit, out) {
  out.length = 0;
  if (!Array.isArray(entities)) return out;
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (
      !e ||
      e.entityType !== 'Monster' ||
      !e.isAlive ||
      isEntityDeadOrZeroHp(e) ||
      isFriendlyOrHiddenMonster(e) ||
      (e.rarity || 0) < 3
    ) {
      continue;
    }
    if (!(e.healthMax > 0) || isDaemonNoiseEntity(e) || isEncounterDaemonEntity(e) || isPassiveBoneWallEntity(e)) {
      continue;
    }
    if (e.id !== undefined && Number(e.id) >= OFFSETS.ENTITY.VisualIdThreshold) continue;
    out.push(e);
  }
  out.sort(_comparePinnedBossId);
  const cap = Math.max(1, Number(limit) || 4);
  if (out.length > cap) out.length = cap;
  return out;
}

function resolveBossPhaseThresholds(intel, metaPath) {
  const m = String(metaPath || '').toLowerCase();
  if (m.includes('baronbosshumanform')) return BOSS_PHASE_HP_THRESHOLDS.geonor_human;
  if (m.includes('baronbosscorruptedwolfform')) return BOSS_PHASE_HP_THRESHOLDS.geonor_wolf;
  const key = String(intel?.key || '');
  if (key === 'arbiter_of_ash') return BOSS_PHASE_HP_THRESHOLDS.arbiter;
  if (key === 'count_geonor') return BOSS_PHASE_HP_THRESHOLDS.geonor;
  if (key && Object.prototype.hasOwnProperty.call(BOSS_PHASE_HP_THRESHOLDS, key)) {
    return BOSS_PHASE_HP_THRESHOLDS[key];
  }
  if (m.includes('ketzuli')) return BOSS_PHASE_HP_THRESHOLDS.ketzuli;
  if (m.includes('xyclucian') || m.includes('chimerawetlandsboss')) return BOSS_PHASE_HP_THRESHOLDS.xyclucian;
  if (m.includes('yama')) return BOSS_PHASE_HP_THRESHOLDS.yama;
  return null;
}

const _pinnedBossShown = [];
const _pinnedBossEntries = Array.from({ length: 4 }, () => ({
  hasWindup: false,
  animName: '',
  animProg: 0,
  animDur: 0,
  animSpeed: 1,
  animRemSec: 0,
  intel: null,
  freeze: null,
  primedStun: false,
  phaseMarks: null,
  cardH: 0,
  text: null,
}));
function _bossHudTextRec(b) {
  const key = b.id || Number(b.actorComponentPtr || 0) || 0;
  let rec = _bossHudTextCache.get(key);
  if (rec === undefined) {
    if (_bossHudTextCache.size >= 64) _bossHudTextCache.clear();
    rec = {
      intelArea: null,
      intelMeta: null,
      intelName: null,
      intel: null,
      nameSrc: null,
      nameStr: '',
      pct: -1,
      dpsKey: NaN,
      ttkKey: NaN,
      pctStr: '',
      castName: null,
      castCs: -1,
      castStr: '',
      footIntel: undefined,
      footPrimed: false,
      footStr: '',
      phaseIntel: undefined,
      phaseMeta: null,
      phaseMarks: null,
    };
    _bossHudTextCache.set(key, rec);
  }
  return rec;
}

function _compactDpsKey(dps) {
  const abs = Math.abs(dps);
  if (!(abs >= 10)) return 0;
  const sign = dps >= 0 ? 1 : -1;
  if (abs >= 1e6) return sign * (3e9 + Math.round(abs / 1e5));
  if (abs >= 1e3) return sign * (2e9 + Math.round(abs / 100));
  return sign * (1e9 + Math.round(abs));
}

function _bossTtkKey(remEhp, dps) {
  if (!Number.isFinite(remEhp) || remEhp <= 0 || !Number.isFinite(dps) || dps < 10) return 0;
  const sec = Math.round(remEhp / dps);
  return sec <= 0 || sec > 3600 ? 0 : sec;
}

function collectPinnedBossEntry(b, areaId, rawApi, nowMs, out = null) {
  const entry = out || {};
  const animName = String(b.animationName || b.currentActionName || '');
  const animProg =
    Number(b.animCtrlElapsed !== undefined ? b.animCtrlElapsed : (b.animatedProgress ?? b.animationProgress ?? 0)) || 0;
  const animDur = Number(b.animatedDuration || b.animationDuration || 0) || 0;
  const hasWindup =
    animDur > 0 && animProg > 0 && animProg < animDur && (DANGEROUS_STAGES_RX.test(animName) || !!b.hasActiveAction);
  const metaPath = String(b.baseEntityPath || b.path || b.name || '');
  const dispName = getEntityDisplayName(b) || '';
  const text = _bossHudTextRec(b);
  let intel;
  if (text.intelArea === areaId && text.intelMeta === metaPath && text.intelName === dispName) {
    intel = text.intel;
  } else {
    const intelKey = `${areaId}|${metaPath}|${dispName}`;
    intel = _bossIntelCache.get(intelKey);
    if (intel === undefined) {
      intel = lookupBossEncounter({ areaId, metadata: metaPath, name: dispName }) || null;
      if (_bossIntelCache.size > 64) _bossIntelCache.clear();
      _bossIntelCache.set(intelKey, intel);
    }
    text.intelArea = areaId;
    text.intelMeta = metaPath;
    text.intelName = dispName;
    text.intel = intel;
  }
  const actorKey = b.id || Number(b.actorComponentPtr || 0);
  let freeze;
  const cachedFrz = actorKey ? _bossFreezeCache.get(actorKey) : null;
  if (cachedFrz && nowMs >= cachedFrz.at && nowMs - cachedFrz.at < 150) {
    freeze = cachedFrz.val;
  } else {
    freeze = resolveBossFreezeState(b, rawApi);
    if (actorKey) {
      if (cachedFrz) {
        cachedFrz.at = nowMs;
        cachedFrz.val = freeze;
      } else {
        if (_bossFreezeCache.size > 32) _bossFreezeCache.clear();
        _bossFreezeCache.set(actorKey, { at: nowMs, val: freeze });
      }
    }
  }
  const primedStun = isBossPrimedForStun(b);
  if (text.phaseIntel !== intel || text.phaseMeta !== metaPath) {
    text.phaseIntel = intel;
    text.phaseMeta = metaPath;
    text.phaseMarks = resolveBossPhaseThresholds(intel, metaPath);
  }
  const phaseMarks = text.phaseMarks;
  const rawSpeed = Number(deriveMonsterAnimSpeed(b));
  const animSpeed = Number.isFinite(rawSpeed) && rawSpeed > 0 ? rawSpeed : 1;
  const animRemSec = hasWindup ? Math.max(0, (animDur - animProg) / animSpeed) : 0;
  const cardH = (hasWindup ? 54 : 38) + (freeze.show ? 13 : 0) + (intel || primedStun ? 16 : 0);
  entry.hasWindup = hasWindup;
  entry.animName = animName;
  entry.animProg = animProg;
  entry.animDur = animDur;
  entry.animSpeed = animSpeed;
  entry.animRemSec = animRemSec;
  entry.intel = intel;
  entry.freeze = freeze;
  entry.primedStun = primedStun;
  entry.phaseMarks = phaseMarks;
  entry.cardH = cardH;
  entry.text = text;
  return entry;
}

function _bossHudNameStr(text, b) {
  const src = getEntityDisplayName(b) || 'Unique Boss';
  if (text.nameSrc !== src) {
    text.nameSrc = src;
    text.nameStr = rawDrawText(src.slice(0, 20));
  }
  return text.nameStr;
}

function _bossHudPctStr(text, hpFrac, dps, remEhp) {
  const pct = Math.round(hpFrac * 100);
  const dpsKey = _compactDpsKey(dps);
  const ttkKey = dps > 0 ? _bossTtkKey(remEhp, dps) : 0;
  if (text.pct !== pct || text.dpsKey !== dpsKey || text.ttkKey !== ttkKey) {
    text.pct = pct;
    text.dpsKey = dpsKey;
    text.ttkKey = ttkKey;
    const dpsTxt = formatCompactDps(dps);
    const ttkTxt = dps > 0 ? formatBossTtk(remEhp, dps) : '';
    text.pctStr = rawDrawText(`${pct}%${dpsTxt ? ` ${dpsTxt}` : ''}${ttkTxt ? ` ~${ttkTxt}` : ''}`);
  }
  return text.pctStr;
}

function _bossHudCastStr(text, animName, animRemSec) {
  const ds = Math.round(animRemSec * 10);
  if (text.castName !== animName || text.castCs !== ds) {
    text.castName = animName;
    text.castCs = ds;
    text.castStr = rawDrawText(`${animName || 'CAST'} ${animRemSec.toFixed(1)}s`);
  }
  return text.castStr;
}

function _bossHudFooterStr(text, intel, primedStun) {
  if (text.footIntel !== intel || text.footPrimed !== primedStun) {
    text.footIntel = intel;
    text.footPrimed = primedStun;
    const footerLine = primedStun
      ? intel
        ? `[PRIMED STUN] ${formatBossIntelCue(intel)}`
        : '[PRIMED STUN] Heavy Stun Ready'
      : `INTEL: ${formatBossIntelCue(intel)}`;
    text.footStr = rawDrawText(footerLine);
  }
  return text.footStr;
}

function drawPinnedBossOverlayHud(dl, entities) {
  if (!dl || !Array.isArray(entities) || currentSettings.showPinnedBossHud === false) return;
  const shown = _selectPinnedBossesInto(entities, 4, _pinnedBossShown);
  if (shown.length === 0) return;

  const nowMs = Date.now();
  const rawApi = getEspRawApi();

  const areaInfo = POE2Cache.getAreaInfo?.() || null;
  const areaId = String(areaInfo?.areaId || '');
  const cardW = 268;
  let totalH = 0;
  for (let i = 0; i < shown.length; i++) {
    const entry = collectPinnedBossEntry(shown[i], areaId, rawApi, nowMs, _pinnedBossEntries[i]);
    totalH += entry.cardH + (i > 0 ? 6 : 0);
  }

  const slot = reserveHudSlot(ImGui, 'top_left', 'esp_boss_hud', cardW, totalH);
  const x0 = slot.x;
  let y0 = slot.y;

  for (let i = 0; i < shown.length; i++) {
    const b = shown[i];
    const entry = _pinnedBossEntries[i];
    const { hasWindup, animName, animProg, animDur, animRemSec, intel, freeze, primedStun, phaseMarks, cardH, text } =
      entry;

    dl.addRectFilled(_setV2(_bossHudP0, x0, y0), _setV2(_bossHudP1, x0 + cardW, y0 + cardH), U32_BOSS_BG, 5);
    if (typeof dl.addRect === 'function')
      dl.addRect(_setV2(_bossHudP0, x0, y0), _setV2(_bossHudP1, x0 + cardW, y0 + cardH), U32_BOSS_BORDER, 5);

    const hpFrac = Math.max(0, Math.min(1, (b.healthCurrent || 0) / Math.max(1, b.healthMax)));
    const esFrac = b.esMax > 0 ? Math.max(0, Math.min(1, (b.esCurrent || 0) / b.esMax)) : 0;
    const nameStr = _bossHudNameStr(text, b);
    const dps = updateAndReadEntityDps(b, nowMs);
    const remEhp = Math.max(0, (b.healthCurrent || 0) + (b.esCurrent || 0));
    drawVectorIcon(dl, 'boss', _setV2(_bossHudP0, x0 + 14, y0 + 11), 5.5, U32_BOSS_NAME);
    dl.addText(nameStr, _setV2(_bossHudP0, x0 + 24, y0 + 4), U32_BOSS_NAME);
    const pctStr = _bossHudPctStr(text, hpFrac, dps, remEhp);
    dl.addText(pctStr, _setV2(_bossHudP0, x0 + cardW - Math.min(132, pctStr.length * 6.8 + 8), y0 + 4), U32_BOSS_PCT);

    const bx0 = x0 + 8;
    const by0 = y0 + 21;
    const bw = cardW - 16;
    const bh = 10;
    dl.addRectFilled(_setV2(_bossHudP0, bx0, by0), _setV2(_bossHudP1, bx0 + bw, by0 + bh), U32_BOSS_WELL, 2);
    const trailFrac = updateBossDamageTrail(b.id, hpFrac, nowMs);
    if (trailFrac > hpFrac + 0.005) {
      dl.addRectFilled(
        _setV2(_bossHudP0, bx0 + bw * hpFrac, by0),
        _setV2(_bossHudP1, bx0 + bw * trailFrac, by0 + bh),
        U32_BOSS_TRAIL,
        2
      );
    }
    const hpCol = lerpOklabU32(U32_BOSS_HP_CRIT, U32_BOSS_HP_OK, hpFrac);
    dl.addRectFilled(_setV2(_bossHudP0, bx0, by0), _setV2(_bossHudP1, bx0 + bw * hpFrac, by0 + bh), hpCol, 2);
    if (esFrac > 0) {
      dl.addRectFilled(_setV2(_bossHudP0, bx0, by0), _setV2(_bossHudP1, bx0 + bw * esFrac, by0 + 3), U32_BOSS_ES, 1);
    }
    const cullT = getCullThreshold(b);
    if (cullT > 0) {
      const cx = bx0 + bw * cullT;
      dl.addLine(_setV2(_bossHudP0, cx, by0), _setV2(_bossHudP1, cx, by0 + bh), U32_BOSS_CULL, 1.6);
    }
    if (Array.isArray(phaseMarks) && phaseMarks.length > 0 && typeof dl.addLine === 'function') {
      for (let pi = 0; pi < phaseMarks.length; pi++) {
        const pf = phaseMarks[pi] / 100;
        if (pf > 0.02 && pf < 0.98) {
          const px = bx0 + bw * pf;
          dl.addLine(_setV2(_bossHudP0, px, by0), _setV2(_bossHudP1, px, by0 + bh), U32_CONQUEROR, 1.4);
        }
      }
    }

    if (hasWindup) {
      const cFrac = Math.max(0, Math.min(1, animProg / Math.max(0.01, animDur)));
      const cy0 = y0 + 36;
      dl.addRectFilled(_setV2(_bossHudP0, bx0, cy0), _setV2(_bossHudP1, bx0 + bw, cy0 + 11), U32_BOSS_CAST_WELL, 2);
      dl.addRectFilled(_setV2(_bossHudP0, bx0, cy0), _setV2(_bossHudP1, bx0 + bw * cFrac, cy0 + 11), U32_BOSS_CAST, 2);
      dl.addText(_bossHudCastStr(text, animName, animRemSec), _setV2(_bossHudP0, bx0 + 4, cy0 - 1), U32_WHITE_96);
    }

    drawPinnedBossFreezeBar(dl, bx0, y0 + (hasWindup ? 51 : 35), bw, freeze);

    if (intel || primedStun) {
      const iy0 = y0 + (hasWindup ? 51 : 35) + (freeze.show ? 13 : 0);
      dl.addText(
        _bossHudFooterStr(text, intel, primedStun),
        _setV2(_bossHudP0, bx0, iy0),
        primedStun ? U32_BOSS_CULL : U32_CONQUEROR
      );
    }

    y0 += cardH + 6;
    entry.intel = null;
    entry.freeze = null;
    entry.phaseMarks = null;
    entry.text = null;
  }
  shown.length = 0;
}

const CHECKPOINT_STATE_TTL_MS = 250;

function getCachedCheckpointState(api, e, nowMs) {
  const key = e.id || e.address;
  if (!key) return readCheckpointState(api, e);
  const now = nowMs > 0 ? nowMs : Date.now();
  const hit = _checkpointStateCache.get(key);
  if (hit && hit.api === api && now >= hit.at && now - hit.at < CHECKPOINT_STATE_TTL_MS) {
    return hit.val;
  }
  const val = readCheckpointState(api, e);
  if (_checkpointStateCache.size >= 128 && !hit) {
    const oldest = _checkpointStateCache.keys().next().value;
    if (oldest !== undefined) _checkpointStateCache.delete(oldest);
  }
  if (hit) {
    hit.api = api;
    hit.at = now;
    hit.val = val;
  } else {
    _checkpointStateCache.set(key, { api, at: now, val });
  }
  return val;
}

const LM_MK_BREACH = Object.freeze({
  prio: 4,
  icon: 'breach',
  shape: 'diamond',
  col: U32_LM_BREACH,
  r: 7,
  label: 'Breach',
  persist: true,
});
const LM_MK_RITUAL = Object.freeze({
  prio: 4,
  icon: 'ritual',
  shape: 'diamond',
  col: U32_LM_RITUAL,
  r: 7,
  label: 'Ritual',
  persist: true,
});
const LM_MK_EXP = Object.freeze({
  prio: 5,
  icon: 'expedition',
  shape: 'diamond',
  col: U32_LM_EXP,
  r: 7,
  label: 'Exp',
  persist: true,
});
const LM_MK_MONOLITH = Object.freeze({
  prio: 5,
  icon: 'star',
  shape: 'diamond',
  col: U32_LM_MONOLITH,
  r: 7.5,
  label: 'Monolith',
  persist: true,
});
const LM_MK_ABYSS = Object.freeze({
  prio: 4,
  icon: 'breach',
  shape: 'diamond',
  col: U32_LM_ABYSS,
  r: 7,
  label: 'Abyss',
  persist: true,
});
const LM_MK_TEMPLE = Object.freeze({
  prio: 5,
  icon: 'citadel',
  shape: 'diamond',
  col: U32_LM_TEMPLE,
  r: 7.5,
  label: 'Temple',
  persist: true,
});
const LM_MK_ESSENCE = Object.freeze({
  prio: 4,
  icon: 'star',
  shape: 'diamond',
  col: U32_LM_ESSENCE,
  r: 6.5,
  label: 'Essence',
  persist: true,
});
const LM_MK_CACHE = Object.freeze({
  prio: 5,
  icon: 'citadel',
  shape: 'hex',
  col: U32_CONQUEROR,
  r: 7.5,
  label: 'Cache',
  persist: true,
});
const LM_MK_STRONGHOLD = Object.freeze({
  prio: 5,
  icon: 'citadel',
  shape: 'hex',
  col: U32_CONQUEROR,
  r: 7.5,
  label: 'Stronghold',
  persist: true,
});
const LM_MK_WISP = Object.freeze({
  prio: 4,
  icon: 'star',
  shape: 'circle',
  col: U32_WISP,
  r: 6,
  label: 'Wisp',
  persist: false,
});
const LM_MK_BOX = Object.freeze({
  prio: 4,
  icon: 'chest',
  shape: 'square',
  col: U32_LM_BOX,
  r: 6.5,
  label: 'Box',
  persist: true,
});
const LM_MK_SHRINE = Object.freeze({
  prio: 4,
  icon: 'shrine',
  shape: 'circle',
  col: U32_LM_SHRINE,
  r: 6.5,
  label: 'Shrine',
  persist: true,
});
const LM_MK_WAYPOINT = Object.freeze({
  prio: 4,
  icon: 'portal',
  shape: 'diamond',
  col: U32_LM_WAYPOINT,
  r: 7,
  label: 'Waypoint',
  persist: true,
});
const LM_MK_BOSS_CKPT_LIT = Object.freeze({
  prio: 4,
  icon: 'boss',
  shape: 'circle',
  col: U32_LM_CHECKPT,
  r: 6.5,
  label: 'Boss Ckpt (Lit)',
  persist: true,
});
const LM_MK_BOSS_CKPT = Object.freeze({
  prio: 4,
  icon: 'boss',
  shape: 'circle',
  col: U32_LM_UNIQ,
  r: 6.5,
  label: 'Boss Ckpt',
  persist: true,
});
const LM_MK_CKPT_LIT = Object.freeze({
  prio: 3,
  icon: 'star',
  shape: 'circle',
  col: U32_LM_CHECKPT,
  r: 5.5,
  label: 'Ckpt (Lit)',
  persist: true,
});
const LM_MK_CKPT = Object.freeze({
  prio: 3,
  icon: 'star',
  shape: 'circle',
  col: U32_LM_CHECKPT,
  r: 5.5,
  label: 'Checkpt',
  persist: true,
});
const LM_MK_EXIT = Object.freeze({
  prio: 4,
  icon: 'portal',
  shape: 'diamond',
  col: U32_LM_EXIT,
  r: 6.5,
  label: 'Exit',
  persist: true,
});
const LM_MK_UNIQ = Object.freeze({
  prio: 5,
  icon: 'boss',
  shape: 'hex',
  col: U32_LM_UNIQ,
  r: 7.5,
  label: '',
  persist: false,
});
const LM_MK_RARE = Object.freeze({
  prio: 3,
  icon: '',
  shape: 'circle',
  col: U32_LM_RARE,
  r: 4.5,
  label: '',
  persist: false,
});
const LM_MK_MAGIC = Object.freeze({
  prio: 2,
  icon: '',
  shape: 'circle',
  col: U32_LM_MAGIC,
  r: 3.2,
  label: '',
  persist: false,
});

function writeLmMarkerRecord(dst, eid, e, mk) {
  dst.id = eid;
  dst.gridX = e.gridX;
  dst.gridY = e.gridY;
  dst.worldZ = Number.isFinite(e.worldZ) ? e.worldZ : null;
  dst.prio = mk.prio;
  dst.icon = mk.icon;
  dst.shape = mk.shape;
  dst.col = mk.col;
  dst.r = mk.r;
  dst.label = mk.label;
  dst.persist = mk.persist;
  return dst;
}

const LMB_BREACH = 1;
const LMB_RITUAL = 2;
const LMB_EXP = 4;
const LMB_MONOLITH = 8;
const LMB_ABYSS = 16;
const LMB_TEMPLE = 32;
const LMB_ESSENCE = 64;
const LMB_CONQ = 128;
const LMB_CACHE = 256;
const LMB_WISP = 512;
const LMB_BOX = 1024;
const LMB_SHRINE = 2048;
const LMB_WAYPOINT = 4096;
const LMB_CKPT = 8192;
const LMB_EXIT = 16384;
const _lmPathBitsCache = new Map();
function _lmPathBits(p) {
  let bits = _lmPathBitsCache.get(p);
  if (bits !== undefined) return bits;
  bits = 0;
  if (_RX_H16.test(p)) bits |= LMB_BREACH;
  if (_RX_H17.test(p)) bits |= LMB_RITUAL;
  if (_RX_H18.test(p)) bits |= LMB_EXP;
  if (_RX_H19.test(p)) bits |= LMB_MONOLITH;
  if (_RX_H20.test(p)) bits |= LMB_ABYSS;
  if (_RX_H21.test(p)) bits |= LMB_TEMPLE;
  if (_RX_H22.test(p)) bits |= LMB_ESSENCE;
  if (CONQUEROR_PIN_RX.test(p)) bits |= LMB_CONQ;
  if (_RX_H10.test(p)) bits |= LMB_CACHE;
  if (WISP_ENTITY_RX.test(p)) bits |= LMB_WISP;
  if (_RX_H23.test(p)) bits |= LMB_BOX;
  if (_RX_H24.test(p)) bits |= LMB_SHRINE;
  if (_RX_H25.test(p)) bits |= LMB_WAYPOINT;
  if (_RX_H26.test(p)) bits |= LMB_CKPT;
  if (_RX_H27.test(p)) bits |= LMB_EXIT;
  if (_lmPathBitsCache.size >= 4096) _lmPathBitsCache.clear();
  _lmPathBitsCache.set(p, bits);
  return bits;
}

export function classifyLargeMapMarker(e) {
  if (!e || e.isLocalPlayer || !Number.isFinite(e.gridX) || !Number.isFinite(e.gridY)) return null;
  const p = String(e.baseEntityPath || e.path || e.name || '');
  const pb = _lmPathBits(p);
  if (pb & LMB_BREACH && e.chestIsOpened !== true) {
    return LM_MK_BREACH;
  }
  if (pb & LMB_RITUAL && e.isTargetable !== false) {
    return LM_MK_RITUAL;
  }
  if (pb & LMB_EXP) {
    return LM_MK_EXP;
  }
  if (pb & LMB_MONOLITH && e.isTargetable !== false) {
    return LM_MK_MONOLITH;
  }
  if (pb & LMB_ABYSS && e.isTargetable !== false) {
    return LM_MK_ABYSS;
  }
  if (pb & LMB_TEMPLE && e.isTargetable !== false) {
    return LM_MK_TEMPLE;
  }
  if (pb & LMB_ESSENCE && e.isTargetable !== false) {
    return LM_MK_ESSENCE;
  }
  if (pb & LMB_CONQ && e.chestIsOpened !== true) {
    return pb & LMB_CACHE ? LM_MK_CACHE : LM_MK_STRONGHOLD;
  }
  if (pb & LMB_WISP && e.isAlive !== false && e.isDead !== true) {
    return LM_MK_WISP;
  }
  if ((e.chestIsStrongbox || pb & LMB_BOX) && e.chestIsOpened !== true) {
    return LM_MK_BOX;
  }
  if ((e.entityType === 'Shrine' || pb & LMB_SHRINE) && e.isTargetable !== false) {
    return LM_MK_SHRINE;
  }
  if (pb & LMB_WAYPOINT || e.entityType === 'Waypoint') {
    return LM_MK_WAYPOINT;
  }
  if (pb & LMB_CKPT || e.entityType === 'Checkpoint') {
    const ck = getCachedCheckpointState(POE2Cache.getRawPOE2?.(), e, _frameNowMs);
    if (ck.isBossCheckpoint) {
      return ck.isLit ? LM_MK_BOSS_CKPT_LIT : LM_MK_BOSS_CKPT;
    }
    return ck.isLit ? LM_MK_CKPT_LIT : LM_MK_CKPT;
  }
  if ((e.entityType === 'AreaTransition' || pb & LMB_EXIT) && e.isTargetable !== false) {
    return LM_MK_EXIT;
  }
  if (
    e.entityType === 'Monster' &&
    e.isAlive &&
    !isEntityDeadOrZeroHp(e) &&
    !isFriendlyOrHiddenMonster(e) &&
    !isDaemonNoiseEntity(e) &&
    !isEncounterDaemonEntity(e) &&
    !isPassiveBoneWallEntity(e)
  ) {
    const r = e.rarity || 0;
    if (r >= 3) return LM_MK_UNIQ;
    if (r === 2) return LM_MK_RARE;
    if (r === 1) return LM_MK_MAGIC;
  }
  return null;
}

function ingestOutOfBubbleMarkers(entities) {
  if (!Array.isArray(entities)) return;
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!e || e.isLocalPlayer) continue;
    const eid =
      e.id ||
      (Number.isFinite(e.gridX) && Number.isFinite(e.gridY) ? `g_${Math.round(e.gridX)}_${Math.round(e.gridY)}` : null);
    const mk = classifyLargeMapMarker(e);
    if (!mk) {
      if (eid !== null && _outOfBubbleCache.has(eid)) {
        const prev = _outOfBubbleCache.get(eid);
        if (prev) markPoiCellCompleted(prev.gridX, prev.gridY, prev.label);
        _outOfBubbleCache.delete(eid);
      }
      continue;
    }
    if (mk.persist && eid !== null) {
      const existing = _outOfBubbleCache.get(eid);
      if (existing) {
        writeLmMarkerRecord(existing, eid, e, mk);
      } else {
        _evictOldestOutOfBubble();
        _outOfBubbleCache.set(eid, writeLmMarkerRecord({}, eid, e, mk));
      }
    }
  }
}

export function classifyMapContentPoi(item) {
  if (!item || !Number.isFinite(item.gridX) || !Number.isFinite(item.gridY)) return null;
  if (item.gridX === 0 && item.gridY === 0) return null;
  const rawType = String(item.type || '');
  const rawPath = String(item.path || '');
  if (!_RX_H28.test(rawType) && _RX_H29.test(rawPath)) return null;
  const t = `${rawType} ${rawPath}`.toLowerCase();
  if (t.includes('boss')) return { prio: 5, icon: 'boss', col: U32_LM_UNIQ, r: 7.5, label: 'Boss' };
  if (t.includes('rogueexile') || t.includes('exile')) {
    return { prio: 5, icon: 'boss', col: U32_LM_UNIQ, r: 7, label: 'Exile' };
  }
  if (t.includes('breach')) return { prio: 4, icon: 'breach', col: U32_LM_BREACH, r: 7, label: 'Breach' };
  if (t.includes('delirium')) return { prio: 4, icon: 'star', col: U32_LM_BREACH, r: 7, label: 'Delirium' };
  if (t.includes('azmeri') || t.includes('wisp'))
    return { prio: 4, icon: 'star', col: U32_WISP, r: 6.5, label: 'Wisp' };
  if (t.includes('ritual')) return { prio: 4, icon: 'ritual', col: U32_LM_RITUAL, r: 7, label: 'Ritual' };
  if (t.includes('expedition')) return { prio: 5, icon: 'expedition', col: U32_LM_EXP, r: 7, label: 'Exp' };
  if (t.includes('abyss')) return { prio: 4, icon: 'breach', col: U32_LM_ABYSS, r: 7, label: 'Abyss' };
  if (t.includes('incursion') || t.includes('temple') || t.includes('vaalbeacon')) {
    return { prio: 5, icon: 'citadel', col: U32_LM_TEMPLE, r: 7.5, label: 'Temple' };
  }
  if (t.includes('summoningcircle') || t.includes('monolith') || t.includes('runestation')) {
    return { prio: 5, icon: 'star', col: U32_LM_MONOLITH, r: 7.5, label: 'Monolith' };
  }
  if (t.includes('essence')) return { prio: 4, icon: 'star', col: U32_LM_ESSENCE, r: 6.5, label: 'Essence' };
  if (t.includes('strongbox')) return { prio: 4, icon: 'chest', col: U32_LM_BOX, r: 6.5, label: 'Box' };
  if (t.includes('shrine')) return { prio: 4, icon: 'shrine', col: U32_LM_SHRINE, r: 6.5, label: 'Shrine' };
  if (t.includes('checkpoint')) return { prio: 3, icon: 'star', col: U32_LM_CHECKPT, r: 5.5, label: 'Checkpt' };
  return null;
}

export function classifyMinimapIconPoi(ic, api = null) {
  if (!ic || ic.hidden === true || ic.isCompleted === true || ic.completed === true) return null;
  if (!Number.isFinite(ic.gridX) || !Number.isFinite(ic.gridY)) return null;
  if (ic.gridX === 0 && ic.gridY === 0) return null;
  if (ic.hasEntity && ic.address && typeof api?.minimapIconDone === 'function') {
    try {
      if (api.minimapIconDone(ic.address)) return null;
    } catch (_) {}
  }
  const it = Number(ic.iconType) || 0;
  if (it === 30) return null;
  const p = String(ic.path || '').toLowerCase();
  if (it === 631 || p.includes('bossroom') || p.includes('bossarena') || p.includes('mapboss')) {
    return { prio: 5, icon: 'boss', col: U32_LM_UNIQ, r: 7.5, label: 'Boss' };
  }
  if (p.includes('rogueexile')) {
    return { prio: 5, icon: 'boss', col: U32_LM_UNIQ, r: 7, label: 'Exile' };
  }
  if (it === 10 || p.includes('waypoint')) {
    return { prio: 4, icon: 'portal', col: U32_LM_WAYPOINT, r: 7, label: 'Waypoint' };
  }
  if (it === 19 || p.includes('areatransition')) {
    return { prio: 4, icon: 'portal', col: U32_LM_EXIT, r: 6.8, label: 'Exit' };
  }
  if (p.includes('checkpoint')) return { prio: 3, icon: 'star', col: U32_LM_CHECKPT, r: 5.5, label: 'Checkpt' };
  if (it === 779 || p.includes('shrine')) {
    return { prio: 4, icon: 'shrine', col: U32_LM_SHRINE, r: 6.5, label: 'Shrine' };
  }
  if (it === 888 || it === 889) {
    return { prio: 3, icon: 'star', col: U32_LM_ABYSS, r: 4.8, label: 'AbyssTrail', abyssTrailStep: it };
  }
  if (it === 891 || p.includes('abyss')) {
    return { prio: 4, icon: 'breach', col: U32_LM_ABYSS, r: 7, label: 'Abyss', abyssTrailStep: 891 };
  }
  if (it === 837 || p.includes('azmeri') || p.includes('wisp')) {
    return { prio: 4, icon: 'star', col: U32_WISP, r: 6, label: 'Wisp' };
  }
  if (p.includes('delirium')) return { prio: 4, icon: 'star', col: U32_LM_BREACH, r: 7, label: 'Delirium' };
  if (p.includes('essence')) return { prio: 4, icon: 'star', col: U32_LM_ESSENCE, r: 6.5, label: 'Essence' };
  if (p.includes('incursion') || p.includes('vaalbeacon') || p.includes('temple')) {
    return { prio: 5, icon: 'citadel', col: U32_LM_TEMPLE, r: 7.5, label: 'Temple' };
  }
  if (p.includes('monolith') || p.includes('runestation') || p.includes('summoningcircle')) {
    return { prio: 5, icon: 'star', col: U32_LM_MONOLITH, r: 7.5, label: 'Monolith' };
  }
  if (p.includes('breach')) return { prio: 4, icon: 'breach', col: U32_LM_BREACH, r: 7, label: 'Breach' };
  if (p.includes('ritual')) return { prio: 4, icon: 'ritual', col: U32_LM_RITUAL, r: 7, label: 'Ritual' };
  if (p.includes('expedition')) return { prio: 5, icon: 'expedition', col: U32_LM_EXP, r: 7, label: 'Exp' };
  if (p.includes('strongbox')) return { prio: 4, icon: 'chest', col: U32_LM_BOX, r: 6.5, label: 'Box' };
  return null;
}

function buildLocalTgtIndex(tgt) {
  if (!tgt || !tgt.isValid || !tgt.locations) return null;
  const keys = Object.keys(tgt.locations);
  return { tgt, keys, keysLower: keys.map((k) => k.toLowerCase()) };
}

function appendAreaLandmarksFromTgt(api, areaId, out) {
  if (!areaId || typeof api?.getTgtLocations !== 'function') return;
  const bundle = getAreaLandmarkBundle(areaId);
  if (!bundle || !Array.isArray(bundle.tgts) || bundle.tgts.length === 0) return;
  let index;
  try {
    index =
      typeof POE2Cache?.getTgtIndexForArea === 'function'
        ? POE2Cache.getTgtIndexForArea(api)
        : buildLocalTgtIndex(api.getTgtLocations());
  } catch (_) {
    return;
  }
  if (!index) return;
  const tgt = index.tgt;
  const keys = index.keys;
  const keysLower = index.keysLower;
  for (let i = 0; i < bundle.tgts.length && out.length < 48; i++) {
    const lm = bundle.tgts[i];
    if (!lm || !lm.path) continue;
    const needle = String(lm.path).toLowerCase();
    let sx = 0;
    let sy = 0;
    let cnt = 0;
    for (let k = 0; k < keys.length; k++) {
      if (!keysLower[k].includes(needle)) continue;
      const arr = tgt.locations[keys[k]];
      if (!Array.isArray(arr)) continue;
      for (let j = 0; j < arr.length; j++) {
        const pt = arr[j];
        const px = Number.isFinite(pt?.gridX) ? pt.gridX : pt?.x;
        const py = Number.isFinite(pt?.gridY) ? pt.gridY : pt?.y;
        if (!Number.isFinite(px) || !Number.isFinite(py) || (px === 0 && py === 0)) continue;
        sx += px;
        sy += py;
        cnt++;
      }
    }
    if (cnt > 0) {
      out.push({
        id: `lm_${i}`,
        gridX: sx / cnt,
        gridY: sy / cnt,
        worldZ: null,
        prio: 4,
        icon: 'star',
        col: U32_LM_LANDMARK,
        r: 6.5,
        label: String(lm.label || 'POI').slice(0, 16),
      });
    }
  }
}

function tryRevealAreaBorderTiles(api, nowMs) {
  if (
    currentSettings.autoRevealLargeMapBorders !== true ||
    _areaBordersRevealed ||
    _areaBordersRevealAttempts >= 3 ||
    typeof api?.revealBorderTiles !== 'function'
  ) {
    return;
  }
  if (_areaBordersRevealAt > 0 && nowMs >= _areaBordersRevealAt && nowMs - _areaBordersRevealAt < 2000) {
    return;
  }
  _areaBordersRevealAt = nowMs;
  _areaBordersRevealAttempts++;
  try {
    const revealed = api.revealBorderTiles();
    if (typeof revealed === 'number' && revealed >= 0) {
      _areaBordersRevealed = true;
    }
  } catch (_) {}
}

let _areaPoisPartGen = -1;
let _areaPoisPartId = '';
let _areaPoisPartInst = '';

function refreshLargeMapAreaPois(api, areaInfo, nowMs, forceOnEmpty = false) {
  const areaId = String(areaInfo?.areaId || '');
  const areaInstRaw = areaInfo?.areaInstance ?? areaInfo?.areaHash ?? '';
  const areaGen = typeof POE2Cache.getAreaChangeCount === 'function' ? POE2Cache.getAreaChangeCount() : 0;
  const partsChanged =
    _areaPoisKey === '' ||
    areaGen !== _areaPoisPartGen ||
    areaId !== _areaPoisPartId ||
    areaInstRaw !== _areaPoisPartInst;
  const key = partsChanged ? `${areaGen}|${areaId}|${String(areaInstRaw)}` : _areaPoisKey;
  if (partsChanged) {
    _areaPoisPartGen = areaGen;
    _areaPoisPartId = areaId;
    _areaPoisPartInst = areaInstRaw;
  }

  if (key !== _areaPoisKey) {
    _areaPoisKey = key;
    _areaStaticPois = [];
    _completedPoiCells = [];
    _areaPoisLoadedAt = 0;
    _areaPoisAttempts = 0;
    _areaPoisForcedOnTab = false;
    _areaBordersRevealed = false;
    _areaBordersRevealAt = 0;
    _areaBordersRevealAttempts = 0;
    _pinnedObjectiveId = null;
  }

  if (_areaStaticPois.length > 0) return;
  const allowFirstTabBypass = forceOnEmpty && !_areaPoisForcedOnTab;
  if (allowFirstTabBypass) {
    _areaPoisForcedOnTab = true;
  } else {
    const maxAttempts = forceOnEmpty ? 4 : 3;
    if (_areaPoisAttempts >= maxAttempts) return;
    if (_areaPoisLoadedAt > 0 && nowMs >= _areaPoisLoadedAt && nowMs - _areaPoisLoadedAt < 2000) return;
  }
  _areaPoisLoadedAt = nowMs;
  _areaPoisAttempts++;

  const out = [];
  try {
    const arena = matchBossArenaTiles(api, { areaId });
    if (arena && Number.isFinite(arena.gx) && Number.isFinite(arena.gy)) {
      out.push({
        id: 'tgt_boss_arena',
        gridX: arena.gx,
        gridY: arena.gy,
        worldZ: null,
        prio: 5,
        icon: 'boss',
        col: U32_LM_UNIQ,
        r: 7.5,
        label: arena.label || 'Arena',
      });
    }
  } catch (_) {}

  appendAreaLandmarksFromTgt(api, areaId, out);

  if (typeof api?.getAreaTransitions === 'function') {
    try {
      const trans = api.getAreaTransitions() || [];
      for (let i = 0; i < trans.length && out.length < 96; i++) {
        const tr = trans[i];
        if (!tr || !Number.isFinite(tr.gridX) || !Number.isFinite(tr.gridY)) continue;
        if (tr.gridX === 0 && tr.gridY === 0) continue;
        const kind = String(tr.kind || 'transition').toLowerCase();
        if (kind === 'door') continue;
        const isWp = kind === 'waypoint';
        const isCp = kind === 'checkpoint';
        out.push({
          id: `tr_${tr.address || i}`,
          gridX: tr.gridX,
          gridY: tr.gridY,
          worldZ: null,
          prio: isCp ? 3 : 4,
          icon: isCp ? 'star' : 'portal',
          col: isWp ? U32_LM_WAYPOINT : isCp ? U32_LM_CHECKPT : U32_LM_EXIT,
          r: isCp ? 5.5 : 6.8,
          label: isWp ? 'Waypoint' : isCp ? 'Checkpt' : 'Exit',
        });
      }
    } catch (_) {}
  }

  if (typeof api?.getMapContent === 'function') {
    try {
      const content = api.getMapContent() || [];
      for (let i = 0; i < content.length && out.length < 128; i++) {
        const item = content[i];
        const mk = classifyMapContentPoi(item);
        if (!mk) continue;
        out.push({
          id: `mc_${item.address || i}`,
          gridX: item.gridX,
          gridY: item.gridY,
          worldZ: null,
          ...mk,
        });
      }
    } catch (_) {}
  }

  _areaStaticPois = out;
}

function refreshLargeMapMinimapIcons(api, forceOnEmpty = false) {
  if (
    !(forceOnEmpty && _minimapIconsCache.length === 0 && !_minimapIconsForcedOnTab) &&
    frameCount >= _minimapIconsFrame &&
    frameCount - _minimapIconsFrame < 30
  ) {
    return;
  }
  if (forceOnEmpty && _minimapIconsCache.length === 0) _minimapIconsForcedOnTab = true;
  _minimapIconsFrame = frameCount;
  if (typeof api?.getMinimapIcons !== 'function') {
    _minimapIconsCache = [];
    return;
  }
  const out = [];
  try {
    const icons = api.getMinimapIcons() || [];
    for (let i = 0; i < icons.length && out.length < 96; i++) {
      const ic = icons[i];
      const mk = classifyMinimapIconPoi(ic, api);
      if (!mk) continue;
      out.push({
        id: `mi_${ic.address || `${Math.round(ic.gridX)}_${Math.round(ic.gridY)}`}`,
        gridX: ic.gridX,
        gridY: ic.gridY,
        worldZ: null,
        ...mk,
      });
    }
  } catch (_) {}
  _minimapIconsCache = out;
}

function hasNearbyPoi(list, gx, gy, radSq, label = '') {
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    if (label && m.label && m.label !== label) continue;
    const dx = m.gridX - gx;
    const dy = m.gridY - gy;
    if (dx * dx + dy * dy <= radSq) return true;
  }
  return false;
}

const _abyssTrailScratch = [];
const _abyssPitScratch = [];
function _cmpAbyssStep(a, b) {
  return (a.abyssTrailStep || 0) - (b.abyssTrailStep || 0);
}
function _cmpLmPrio(a, b) {
  return a.prio - b.prio;
}
const _lmVpRect = { x: 0, y: 0, w: 0, h: 0 };

function drawLargeMapAbyssTrailVectors(dl, proj, list) {
  if (!dl || typeof dl.addLine !== 'function' || !Array.isArray(list)) return;
  const trails = _abyssTrailScratch;
  const pits = _abyssPitScratch;
  trails.length = 0;
  pits.length = 0;
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    if (m.abyssTrailStep === 888 || m.abyssTrailStep === 889) trails.push(m);
    else if (m.abyssTrailStep === 891 || m.label === 'Abyss') pits.push(m);
  }
  if (trails.length === 0) {
    pits.length = 0;
    return;
  }
  const ordered = trails.sort(_cmpAbyssStep);
  if (pits.length > 0) {
    const tail = ordered[ordered.length - 1];
    let bestPit = pits[0];
    let bestD = Infinity;
    for (let i = 0; i < pits.length; i++) {
      const d = Math.hypot(pits[i].gridX - tail.gridX, pits[i].gridY - tail.gridY);
      if (d < bestD) {
        bestD = d;
        bestPit = pits[i];
      }
    }
    if (bestD <= 260) ordered.push(bestPit);
  }
  for (let i = 0; i + 1 < ordered.length; i++) {
    const a = ordered[i];
    const b = ordered[i + 1];
    if (Math.hypot(b.gridX - a.gridX, b.gridY - a.gridY) > 260) continue;
    const pA = proj.project(a.gridX, a.gridY, a.worldZ);
    const pB = proj.project(b.gridX, b.gridY, b.worldZ);
    if (pA && pB) {
      dl.addLine(pA, pB, U32_LM_ABYSS, 1.8);
    }
  }
  trails.length = 0;
  pits.length = 0;
}

function drawCalibratedLargeMapOverlay(dl, player, entities, areaInfo, nowMs) {
  if (!dl || !player || currentSettings.showLargeMapOverlay === false) return false;
  const api = getEspRawApi();
  const largeMap = typeof api?.getLargeMap === 'function' ? api.getLargeMap() : null;
  if (!largeMap || !largeMap.isValid || !largeMap.isVisible) return false;

  const proj = makeLargeMapProjector(largeMap, player, { viewportWidth: _screenW, viewportHeight: _screenH });
  if (!proj.isValid) return false;

  refreshLargeMapAreaPois(api, areaInfo, nowMs, true);
  tryRevealAreaBorderTiles(api, nowMs);
  refreshLargeMapMinimapIcons(api, true);

  _lmDrawList.length = 0;
  _lmSeenIds.clear();
  let poolIdx = 0;
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!e || e.isLocalPlayer) continue;
    const eid =
      e.id ||
      (Number.isFinite(e.gridX) && Number.isFinite(e.gridY) ? `g_${Math.round(e.gridX)}_${Math.round(e.gridY)}` : null);
    const mk = classifyLargeMapMarker(e);
    if (!mk) {
      if (eid !== null && _outOfBubbleCache.has(eid)) {
        const prev = _outOfBubbleCache.get(eid);
        if (prev) markPoiCellCompleted(prev.gridX, prev.gridY, prev.label);
        _outOfBubbleCache.delete(eid);
      }
      continue;
    }
    let item;
    if (mk.persist && eid !== null) {
      const existing = _outOfBubbleCache.get(eid);
      if (existing) {
        item = writeLmMarkerRecord(existing, eid, e, mk);
      } else {
        _evictOldestOutOfBubble();
        item = writeLmMarkerRecord({}, eid, e, mk);
        _outOfBubbleCache.set(eid, item);
      }
    }
    if (!item) {
      let slot = _lmItemPool[poolIdx];
      if (!slot) {
        slot = {};
        _lmItemPool[poolIdx] = slot;
      }
      poolIdx++;
      item = writeLmMarkerRecord(slot, eid, e, mk);
    }
    _lmDrawList.push(item);
    _lmSeenIds.add(eid);
  }

  _outOfBubbleCache.forEach(_pushUnseenOutOfBubble);
  for (let i = 0; i < _areaStaticPois.length; i++) {
    const sp = _areaStaticPois[i];
    if (isPoiCellCompleted(sp.gridX, sp.gridY, sp.label)) continue;
    if (!hasNearbyPoi(_lmDrawList, sp.gridX, sp.gridY, 64, sp.label)) {
      _lmDrawList.push(sp);
    }
  }
  for (let i = 0; i < _minimapIconsCache.length; i++) {
    const mi = _minimapIconsCache[i];
    if (isPoiCellCompleted(mi.gridX, mi.gridY, mi.label)) continue;
    if (!hasNearbyPoi(_lmDrawList, mi.gridX, mi.gridY, 64, mi.label)) {
      _lmDrawList.push(mi);
    }
  }

  _lmDrawList.sort(_cmpLmPrio);
  drawLargeMapAbyssTrailVectors(dl, proj, _lmDrawList);
  const playerMapPt = proj.project(player.gridX, player.gridY, player.worldZ || 0) || {
    x: _screenW * 0.5,
    y: _screenH * 0.5,
  };
  const vpRect = _lmVpRect;
  vpRect.w = _screenW;
  vpRect.h = _screenH;

  for (let i = 0; i < _lmDrawList.length; i++) {
    const m = _lmDrawList[i];
    const pt = proj.project(m.gridX, m.gridY, m.worldZ);
    if (!pt) continue;
    const offscreen = pt.x < 8 || pt.y < 8 || pt.x > _screenW - 8 || pt.y > _screenH - 8;
    if (offscreen) {
      if (m.prio >= 4) {
        drawEdgePointer(dl, playerMapPt, pt, vpRect, m.col, {
          margin: 18,
          size: 7.5,
          icon: m.icon || undefined,
          label: m.label || undefined,
        });
      }
      continue;
    }
    if (m.icon) {
      drawVectorIcon(dl, m.icon, pt, m.r, m.col);
    } else if (typeof dl.addCircleFilled === 'function') {
      dl.addCircleFilled(pt, m.r, m.col, 12);
    }
    if (m.label && typeof dl.addText === 'function') {
      _espPtA.x = pt.x + m.r + 3;
      _espPtA.y = pt.y - 6;
      dl.addText(rawDrawText(m.label), _espPtA, m.col);
    }
  }
  return true;
}

function preprojectFilteredEntities(filtered, rawApi) {
  const n = filtered.length;
  if (n === 0) return;
  if (_frameHasMatrix && typeof POE2Cache.projectWorldToScreen === 'function') {
    while (_espEntityProjPool.length < n) _espEntityProjPool.push({ x: 0, y: 0, visible: false, w: 1 });
    for (let i = 0; i < n; i++) {
      const slot = filtered[i];
      const wz = getEntityZ(slot.entity, slot.catSettings);
      slot.screenPos = w2s(slot.entity.worldX, slot.entity.worldY, wz, _espEntityProjPool[i]);
    }
    return;
  }
  if (typeof rawApi?.worldToScreenBatch === 'function') {
    _espBatchCoords.length = n * 3;
    for (let i = 0; i < n; i++) {
      const slot = filtered[i];
      const base = i * 3;
      _espBatchCoords[base] = slot.entity.worldX;
      _espBatchCoords[base + 1] = slot.entity.worldY;
      _espBatchCoords[base + 2] = getEntityZ(slot.entity, slot.catSettings);
    }
    let batch;
    try {
      batch = rawApi.worldToScreenBatch(_espBatchCoords);
    } catch (_) {
      batch = null;
    }
    if (Array.isArray(batch) && batch.length >= n) {
      while (_espEntityProjPool.length < n) _espEntityProjPool.push({ x: 0, y: 0, visible: false, w: 1 });
      for (let i = 0; i < n; i++) {
        const b = batch[i];
        if (isValidProjectedPt(b)) {
          const pt = _espEntityProjPool[i];
          pt.x = b.x;
          pt.y = b.y;
          pt.visible = b.visible;
          pt.w = b.w;
          filtered[i].screenPos = pt;
        } else {
          filtered[i].screenPos = null;
        }
      }
      return;
    }
  }
  while (_espEntityProjPool.length < n) _espEntityProjPool.push({ x: 0, y: 0, visible: false, w: 1 });
  for (let i = 0; i < n; i++) {
    const slot = filtered[i];
    const r = w2s(slot.entity.worldX, slot.entity.worldY, getEntityZ(slot.entity, slot.catSettings));
    if (r) {
      const pt = _espEntityProjPool[i];
      pt.x = r.x;
      pt.y = r.y;
      pt.visible = r.visible;
      pt.w = r.w;
      slot.screenPos = pt;
    } else {
      slot.screenPos = null;
    }
  }
}

function drawESP() {
  frameCount++;
  flushEspSettingsIfIdle(false);

  if (!currentSettings.enabled) return;
  if (POE2Cache.inLoadingTransition) return;
  const rawApi = getEspRawApi();
  if (!isInGameMemorySafe(rawApi)) return;
  const areaInfo = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  if (areaInfo && areaInfo.isLoaded === false) return;
  const hasNowMicros = typeof rawApi?.nowMicros === 'function';
  const t0 = hasNowMicros ? rawApi.nowMicros() : Date.now();

  refreshScreenSize();
  resetLabelSlots();

  const player = POE2Cache.getLocalPlayer();
  if (!player || !Number.isFinite(player.worldX) || !Number.isFinite(player.worldY)) return;

  _frameNowMs = Date.now();
  _frameNowSec = getTimeSec();
  _frameHasMatrix =
    typeof POE2Cache.getVerifiedProjectionMatrix === 'function' && Boolean(POE2Cache.getVerifiedProjectionMatrix());
  if (typeof ImGui !== 'undefined' && typeof ImGui.getMousePos === 'function') {
    const mp = ImGui.getMousePos();
    if (mp && Number.isFinite(mp.x) && Number.isFinite(mp.y)) {
      _frameHasMouse = true;
      _frameMouseX = mp.x;
      _frameMouseY = mp.y;
    } else {
      _frameHasMouse = false;
    }
  } else {
    _frameHasMouse = false;
  }

  const entities = POE2Cache.getSharedEntities();
  if (!entities || entities.length === 0) {
    debugStats.total = 0;
    debugStats.filtered = 0;
    const emptyMs = hasNowMicros ? Math.max(0, (rawApi.nowMicros() - t0) / 1000.0) : Math.max(0, Date.now() - t0);
    recordEspTelemetry(0, emptyMs);
    return;
  }

  const dl = ImGui.getBackgroundDrawList();
  if (!dl) return;

  const cachedPlayerPos = w2s(player.worldX, player.worldY, player.worldZ || player.terrainHeight || 0);

  drawLocalPlayerBars(player, dl);
  drawLocalPlayerWorldBars(player, dl);
  drawLocalPlayerAnimation(player, dl, entities, cachedPlayerPos);
  drawSekhemaOverlay(dl, player, entities);

  const largeMapOpen = drawCalibratedLargeMapOverlay(dl, player, entities, areaInfo, _frameNowMs);
  if (
    !largeMapOpen &&
    currentSettings.showLargeMapOverlay !== false &&
    (frameCount < _lastOutOfBubbleIngestFrame || frameCount - _lastOutOfBubbleIngestFrame >= 10)
  ) {
    _lastOutOfBubbleIngestFrame = frameCount;
    ingestOutOfBubbleMarkers(entities);
  }
  const suppressWorld = largeMapOpen && currentSettings.hideWorldBarsWhenLargeMapOpen;

  const filtered = suppressWorld ? _EMPTY_FILTERED : _filterEntitiesInto(_espFilteredScratch, entities, player, true);
  const filteredLen = filtered.length;
  if (filteredLen > 0) {
    preprojectFilteredEntities(filtered, rawApi);
  }

  if (!suppressWorld && currentSettings.lineEnabled) {
    for (let i = 0; i < filteredLen; i++) {
      const slot = filtered[i];
      if (slot.catSettings.showLine) {
        drawLineToEntity(dl, player, slot.entity, slot.catSettings, cachedPlayerPos, slot.screenPos);
      }
    }
  }

  if (!suppressWorld) {
    if (!largeMapOpen && currentSettings.showWorldObjectivePath !== false) {
      refreshLargeMapAreaPois(rawApi, areaInfo, _frameNowMs);
      refreshLargeMapMinimapIcons(rawApi);
      drawWorldObjectivePath(dl, player, areaInfo);
    }
    drawPredictivePathsAndModAlerts(dl, entities);
  }

  for (let i = 0; i < filteredLen; i++) {
    const slot = filtered[i];
    drawEntityESPFast(slot.entity, player, dl, slot.catSettings, cachedPlayerPos, slot.screenPos, slot.displayName);
  }

  if (!suppressWorld && currentSettings.showGroundItemPrices !== false) {
    drawPricedGroundItemLabels(dl, entities);
  }

  drawPinnedBossOverlayHud(dl, entities);

  const elapsedMs = hasNowMicros ? Math.max(0, (rawApi.nowMicros() - t0) / 1000.0) : Math.max(0, Date.now() - t0);
  debugStats.total = entities.length;
  debugStats.filtered = filteredLen;
  recordEspTelemetry(filteredLen, elapsedMs);

  if (frameCount % 30 === 0) {
    const types = debugStats.types;
    for (const k in types) types[k] = 0;
    for (let i = 0, len = entities.length; i < len; i++) {
      const ent = entities[i];
      if (!ent) continue;
      const t = ent.entityType || 'Unknown';
      debugStats.types[t] = (debugStats.types[t] || 0) + 1;
    }
  }
}

const DEFAULT_WHITE_COLOR = Object.freeze([1.0, 1.0, 1.0, 1.0]);
const LINE_STYLE_NAMES = ['Solid', 'Gradient Fade', 'Dashed'];
const CATEGORY_KEYS = Object.keys(CATEGORIES);
const CATEGORY_LABELS = CATEGORY_KEYS.map((k) => CATEGORIES[k].label);
const CAT_SCOPE_TABS = [
  { id: 'all', label: 'All (16)' },
  { id: 'enabled', label: 'Active' },
  { id: 'monsters', label: 'Monsters' },
  { id: 'loot', label: 'Chests & Loot' },
];

const _previewEllipsePts = new Array(24);
for (let i = 0; i < 24; i++) _previewEllipsePts[i] = { x: 0, y: 0 };

function colorToArray(val) {
  if (!val) return null;
  if (Array.isArray(val)) {
    return [val[0], val[1], val[2], val[3] !== undefined ? val[3] : 1.0];
  }
  if (typeof val === 'object') {
    if ('r' in val) return [val.r, val.g, val.b, val.a !== undefined ? val.a : 1.0];
    if ('x' in val) return [val.x, val.y, val.z, val.w !== undefined ? val.w : 1.0];
  }
  if (typeof val === 'number') {
    const conv = ImGui.colorConvertU32ToFloat4(val);
    if (conv) return [conv.r, conv.g, conv.b, conv.a];
  }
  return null;
}

function drawColorSwatchRow(label, id, color, onColorSave, tooltip = '') {
  const colorVar = getCachedMV(ImGui, id, color);
  settingsRow(
    ImGui,
    label,
    () => {
      if (
        uiColorSwatchPopover(ImGui, id, colorVar, {
          width: 28,
          height: 18,
          tooltip: tooltip || `${label} - click to open Runic color wheel`,
        })
      ) {
        const next = colorToArray(colorVar.value);
        if (next) onColorSave(next);
      }
    },
    { labelRatio: 0.65 }
  );
}

function drawColorPicker(label, settingKey, fallback = DEFAULT_WHITE_COLOR) {
  const color = currentSettings[settingKey] || fallback;
  drawColorSwatchRow(label, `esp_col_${settingKey}`, color, (next) => saveSetting(settingKey, next));
}

function drawCatColorPicker(label, cat, propKey, fallback = DEFAULT_WHITE_COLOR) {
  const catSettings = getCategorySettings(cat);
  const color = catSettings[propKey] || fallback;
  drawColorSwatchRow(label, `esp_catcol_${cat}_${propKey}`, color, (next) => saveCategorySetting(cat, propKey, next));
}

function categoryMatchesScopeAndQuery(cat) {
  const info = CATEGORIES[cat];
  const catSettings = getCategorySettings(cat);

  if (_catQuickScope === 'enabled' && !catSettings.enabled) return false;
  if (_catQuickScope === 'monsters' && !cat.startsWith('monsters')) return false;
  if (
    _catQuickScope === 'loot' &&
    !(cat.startsWith('chests') || cat === 'strongboxes' || cat === 'shrines' || cat === 'items')
  ) {
    return false;
  }

  const q = _catSearchQuery.trim().toLowerCase();
  if (!q) return true;
  const modeName = RENDER_NAMES[catSettings.renderMode] || '';
  return cat.toLowerCase().includes(q) || info.label.toLowerCase().includes(q) || modeName.toLowerCase().includes(q);
}

function resolvePreviewMockEntityType(cat) {
  if (cat.startsWith('monsters')) return 'Monster';
  if (cat.startsWith('chests') || cat === 'strongboxes') return 'Chest';
  if (cat === 'shrines') return 'Shrine';
  if (cat === 'items') return 'Item';
  if (cat === 'players') return 'Player';
  if (cat === 'npcs') return 'NPC';
  return 'Effect';
}

function drawPreviewSnapline(dl, playerAnchor, mobFoot, catSettings, shapeColor) {
  if (!currentSettings.lineEnabled || !catSettings.showLine) return;
  const lCol = catSettings.lineColor || shapeColor;
  const lThick = Math.max(0.5, Number(currentSettings.espLineThickness) || 1.2);
  const dx = mobFoot.x - playerAnchor.x;
  const dy = mobFoot.y - playerAnchor.y;
  const dist = Math.hypot(dx, dy);
  if (dist <= 16) return;

  const nx = dx / dist;
  const ny = dy / dist;
  const prevOff = Math.max(0, Math.min(24, Number(currentSettings.lineStartOffset ?? 14)));
  const sx = playerAnchor.x + nx * prevOff;
  const sy = playerAnchor.y + ny * prevOff;

  if (currentSettings.lineStyle === 1) {
    for (let i = 0; i < 8; i++) {
      const t1 = i / 8;
      const t2 = (i + 1) / 8;
      dl.addLine(
        { x: sx + (mobFoot.x - sx) * t1, y: sy + (mobFoot.y - sy) * t1 },
        { x: sx + (mobFoot.x - sx) * t2, y: sy + (mobFoot.y - sy) * t2 },
        colorToU32(lCol, 1.0 - t1 * 0.68),
        lThick
      );
    }
  } else if (currentSettings.lineStyle === 2) {
    let curD = 0;
    const totalD = Math.hypot(mobFoot.x - sx, mobFoot.y - sy);
    let drawSeg = true;
    while (curD < totalD) {
      const nextD = Math.min(totalD, curD + (drawSeg ? 9 : 5));
      if (drawSeg) {
        dl.addLine(
          { x: sx + nx * curD, y: sy + ny * curD },
          { x: sx + nx * nextD, y: sy + ny * nextD },
          colorToU32(lCol, 0.92),
          lThick
        );
      }
      curD = nextD;
      drawSeg = !drawSeg;
    }
  } else {
    dl.addLine({ x: sx, y: sy }, mobFoot, colorToU32(lCol, 0.92), lThick);
  }

  const arrSz = Math.min(16, Math.max(0, Number(currentSettings.lineArrowSize ?? 10)));
  if (arrSz > 2) {
    const aCol = colorToU32(lCol, 0.95);
    dl.addLine(
      mobFoot,
      { x: mobFoot.x - nx * arrSz + ny * arrSz * 0.5, y: mobFoot.y - ny * arrSz - nx * arrSz * 0.5 },
      aCol,
      lThick
    );
    dl.addLine(
      mobFoot,
      { x: mobFoot.x - nx * arrSz - ny * arrSz * 0.5, y: mobFoot.y - ny * arrSz + nx * arrSz * 0.5 },
      aCol,
      lThick
    );
  }
}

function drawPreviewGeometryAndSilhouette(
  dl,
  mobFoot,
  mobCenter,
  mode,
  shapeColor,
  opacity,
  shapeThick,
  radScale,
  boxH,
  boxHalfW
) {
  const rx = radScale * 1.15;
  const ry = radScale * 0.44;
  for (let i = 0; i < 24; i++) {
    const ang = (i / 24) * Math.PI * 2;
    _previewEllipsePts[i].x = mobFoot.x + Math.cos(ang) * rx;
    _previewEllipsePts[i].y = mobFoot.y + Math.sin(ang) * ry;
  }

  if (mode === RENDER.CIRCLE_3D || mode === RENDER.CIRCLE_3D_FILLED) {
    if (mode === RENDER.CIRCLE_3D_FILLED && typeof dl.addTriangleFilled === 'function') {
      const fillCol = colorToU32(shapeColor, opacity * 0.42);
      for (let i = 0; i < 24; i++) {
        dl.addTriangleFilled(mobFoot, _previewEllipsePts[i], _previewEllipsePts[(i + 1) % 24], fillCol);
      }
    }
    const ringCol = colorToU32(shapeColor, opacity);
    for (let i = 0; i < 24; i++) {
      dl.addLine(_previewEllipsePts[i], _previewEllipsePts[(i + 1) % 24], ringCol, shapeThick);
    }
  } else if (typeof dl.addTriangleFilled === 'function') {
    const shadowCol = colorToU32([0, 0, 0, 0.35]);
    for (let i = 0; i < 24; i++) {
      dl.addTriangleFilled(mobFoot, _previewEllipsePts[i], _previewEllipsePts[(i + 1) % 24], shadowCol);
    }
  }

  const silFill = colorToU32([0.16, 0.18, 0.23, 0.92]);
  const silRim = colorToU32([0.48, 0.42, 0.32, 0.65]);
  if (typeof dl.addTriangleFilled === 'function') {
    dl.addTriangleFilled(
      { x: mobFoot.x - 18, y: mobFoot.y - 46 },
      { x: mobFoot.x + 18, y: mobFoot.y - 46 },
      { x: mobFoot.x, y: mobFoot.y - 4 },
      silFill
    );
    dl.addTriangleFilled(
      { x: mobFoot.x - 7, y: mobFoot.y - 60 },
      { x: mobFoot.x - 16, y: mobFoot.y - 74 },
      { x: mobFoot.x - 2, y: mobFoot.y - 63 },
      silRim
    );
    dl.addTriangleFilled(
      { x: mobFoot.x + 7, y: mobFoot.y - 60 },
      { x: mobFoot.x + 16, y: mobFoot.y - 74 },
      { x: mobFoot.x + 2, y: mobFoot.y - 63 },
      silRim
    );
  }
  dl.addRectFilled({ x: mobFoot.x - 11, y: mobFoot.y - 46 }, { x: mobFoot.x + 11, y: mobFoot.y - 12 }, silFill, 4);
  dl.addCircleFilled({ x: mobFoot.x, y: mobFoot.y - 56 }, 9, silFill, 16);
  dl.addCircle({ x: mobFoot.x, y: mobFoot.y - 56 }, 9, silRim, 16, 1.2);
  const eyeCol = colorToU32(PALETTE.goldBright);
  dl.addCircleFilled({ x: mobFoot.x - 3.5, y: mobFoot.y - 57 }, 1.6, eyeCol, 8);
  dl.addCircleFilled({ x: mobFoot.x + 3.5, y: mobFoot.y - 57 }, 1.6, eyeCol, 8);

  const sCol = colorToU32(shapeColor, opacity);
  if (mode === RENDER.BOX_3D) {
    const b0 = { x: mobFoot.x - boxHalfW, y: mobFoot.y + 4 };
    const b1 = { x: mobFoot.x + boxHalfW, y: mobFoot.y + 4 };
    const b2 = { x: b1.x + 10, y: b1.y - 7 };
    const b3 = { x: b0.x + 10, y: b0.y - 7 };
    const t0 = { x: b0.x, y: b0.y - boxH };
    const t1 = { x: b1.x, y: b1.y - boxH };
    const t2 = { x: b2.x, y: b2.y - boxH };
    const t3 = { x: b3.x, y: b3.y - boxH };
    const edges = [
      [b0, b1],
      [b1, b2],
      [b2, b3],
      [b3, b0],
      [t0, t1],
      [t1, t2],
      [t2, t3],
      [t3, t0],
      [b0, t0],
      [b1, t1],
      [b2, t2],
      [b3, t3],
    ];
    for (let i = 0; i < edges.length; i++) dl.addLine(edges[i][0], edges[i][1], sCol, shapeThick);
  } else if (mode === RENDER.BOX_2D) {
    dl.addRect(
      { x: mobFoot.x - boxHalfW, y: mobFoot.y - boxH },
      { x: mobFoot.x + boxHalfW, y: mobFoot.y + 2 },
      sCol,
      2,
      0,
      shapeThick
    );
  } else if (mode === RENDER.CIRCLE_2D) {
    dl.addCircle(mobCenter, radScale * 0.75, sCol, 24, shapeThick);
  } else if (mode === RENDER.DOT) {
    dl.addCircleFilled(mobCenter, 5.5, sCol, 12);
  }
}

function drawPreviewMockOverlay(dl, mobFoot, mobCenter, mobHead, boxH, boxHalfW, catSettings) {
  const mockRarity =
    _previewCat === 'monstersUnique' || _previewCat === 'chestsUnique'
      ? 3
      : _previewCat === 'monstersRare' || _previewCat === 'chestsRare' || _previewCat === 'strongboxes'
        ? 2
        : _previewCat === 'monstersMagic' || _previewCat === 'chestsMagic'
          ? 1
          : 0;
  const mockEntity = {
    isPreview: true,
    entityType: resolvePreviewMockEntityType(_previewCat),
    chestIsStrongbox: _previewCat === 'strongboxes',
    isFriendly: _previewCat === 'monstersFriendly',
    isAlive: true,
    rarity: mockRarity,
    healthCurrent: _previewHpPct * 10,
    healthMax: 1000,
    esCurrent: _previewEsPct * 6,
    esMax: 600,
    manaCurrent: 240,
    manaMax: 400,
    rageCurrent: 35,
    rageMax: 50,
  };

  const barW = Math.max(36, Math.min(160, Number(currentSettings.healthBarWidth) || 50));
  const barH = Math.max(4, Math.min(20, Number(currentSettings.healthBarHeight) || 6));
  let topAnchorY = Math.min(mobHead.y - 8, mobFoot.y - boxH - 8);
  if (catSettings.showHealth || catSettings.showES || catSettings.showMana || catSettings.showRage) {
    const barX = mobFoot.x - barW * 0.5;
    const barY = topAnchorY - barH;
    drawEntityBars(dl, barX, barY, barW, barH, mockEntity, catSettings);
    topAnchorY = barY - 3;
  }

  if (catSettings.showName) {
    const mockTitle =
      mockEntity.entityType === 'Monster' && mockRarity === 3
        ? 'Xesht, Breachlord [Unique]'
        : mockEntity.entityType === 'Monster' && mockRarity === 2
          ? 'Dread Vanguard [Rare]'
          : CATEGORIES[_previewCat]?.label || 'Entity';
    const tSz =
      typeof ImGui.calcTextSize === 'function' ? ImGui.calcTextSize(mockTitle) : { x: mockTitle.length * 6.8, y: 13 };
    dl.addText(mockTitle, { x: mobFoot.x - tSz.x * 0.5, y: topAnchorY - 14 }, U32_WHITE);
    topAnchorY -= 15;
  }

  if (catSettings.showAnimation && catSettings.showAnimation !== ANIM_DISPLAY.NONE) {
    const animTxt = catSettings.showAnimation === ANIM_DISPLAY.ID_ONLY ? '142' : 'GroundSlam (0.42s)';
    const aCol = catSettings.colorAnimation || FALLBACK_ANIM_COLOR;
    const aSz =
      typeof ImGui.calcTextSize === 'function' ? ImGui.calcTextSize(animTxt) : { x: animTxt.length * 6.5, y: 13 };
    dl.addText(animTxt, { x: mobFoot.x - aSz.x * 0.5, y: topAnchorY - 13 }, colorToU32(aCol));
  }

  if (catSettings.showDistance) {
    dl.addText('24m', { x: mobFoot.x + boxHalfW + 8, y: mobCenter.y - 4 }, U32_GRAY_80);
  }
}

function drawLiveEspPreviewCard(cardId = 'esp_sticky_preview') {
  withCard(ImGui, cardId, { title: 'Sticky Live ESP Preview', tone: 'gold' }, () => {
    const curCatIdx = Math.max(0, CATEGORY_KEYS.indexOf(_previewCat));
    const catMv = getCachedMV(ImGui, `${cardId}_cat_idx`, curCatIdx);
    settingsRow(
      ImGui,
      'Channel',
      () => {
        if (ImGui.combo(`##prev_cat_${cardId}`, catMv, CATEGORY_LABELS)) {
          _previewCat = CATEGORY_KEYS[catMv.value] || 'monstersRare';
        }
      },
      { labelRatio: 0.34 }
    );

    if (_previewAutoPulse) {
      const t = typeof ImGui.getTime === 'function' ? ImGui.getTime() : Date.now() * 0.001;
      _previewHpPct = Math.max(3, Math.min(100, Math.round(52 + 46 * Math.sin(t * 1.4))));
    }

    const availW = getEffectiveAvailWidth(ImGui, 240);
    const sideBySide = availW >= 210;
    const halfW = sideBySide ? Math.max(68, Math.floor((availW - 8) * 0.48)) : Math.max(110, Math.floor(availW));
    uiSliderInt(ImGui, `HP##prev_hp_${cardId}`, _previewHpPct, 1, 100, {
      width: halfW,
      suffix: '%',
      compact: true,
      tone: _previewHpPct <= 10 ? 'crimson' : 'emerald',
      onChange: (v) => {
        _previewAutoPulse = false;
        _previewHpPct = v;
      },
    });
    if (sideBySide) ImGui.sameLine(0, 6);
    uiSliderInt(ImGui, `ES##prev_es_${cardId}`, _previewEsPct, 0, 100, {
      width: halfW,
      suffix: '%',
      compact: true,
      tone: 'cyan',
      onChange: (v) => {
        _previewEsPct = v;
      },
    });

    const pulseMv = getCachedMV(ImGui, `${cardId}_pulse`, _previewAutoPulse);
    if (uiToggle(ImGui, `Pulse HP (Test Cull)##prev_pls_${cardId}`, pulseMv, { tone: 'gold', height: 16 })) {
      _previewAutoPulse = !!pulseMv.value;
    }

    const dl = typeof ImGui.getWindowDrawList === 'function' ? ImGui.getWindowDrawList() : null;
    if (!dl || typeof ImGui.getCursorScreenPos !== 'function' || typeof ImGui.dummy !== 'function') return;

    const canvasW = Math.max(180, getEffectiveAvailWidth(ImGui, 260));
    const canvasH = 200;
    const pos = ImGui.getCursorScreenPos();
    safeDummy(ImGui, canvasW, canvasH);

    const x0 = pos.x;
    const y0 = pos.y;
    const x1 = x0 + canvasW;
    const y1 = y0 + canvasH;

    dl.addRectFilled({ x: x0, y: y0 }, { x: x1, y: y1 }, colorToU32([0.032, 0.039, 0.052, 0.98]), 6);
    dl.addRect({ x: x0, y: y0 }, { x: x1, y: y1 }, colorToU32(PALETTE.border), 6);

    const canClip = typeof dl.pushClipRect === 'function' && typeof dl.popClipRect === 'function';
    if (canClip) dl.pushClipRect({ x: x0 + 2, y: y0 + 2 }, { x: x1 - 2, y: y1 - 2 }, true);
    try {
      const gridCol = colorToU32([0.28, 0.32, 0.4, 0.14]);
      for (let gx = x0 + 24; gx < x1; gx += 32)
        dl.addLine({ x: gx, y: y0 + 18 }, { x: gx - 18, y: y1 - 6 }, gridCol, 1);
      for (let gy = y0 + 44; gy < y1; gy += 28) dl.addLine({ x: x0 + 6, y: gy }, { x: x1 - 6, y: gy }, gridCol, 1);

      const catSettings = getCategorySettings(_previewCat);
      const shapeColor = catSettings.color || DEFAULT_WHITE_COLOR;
      const opacity = catSettings.opacity ?? 1.0;
      const shapeThick = Math.max(1, Number(currentSettings.lineThickness) || 1);
      const mode = catSettings.renderMode;
      const radScale = Math.max(18, Math.min(54, Number(currentSettings.circleRadius) || 32));
      const boxH = Math.max(46, Math.min(86, (Number(currentSettings.boxHeight) || 80) * 0.85));
      const boxHalfW = Math.max(18, Math.min(36, radScale * 0.78));

      const playerAnchor = { x: x0 + 34, y: y1 - 24 };
      const mobFoot = { x: x0 + canvasW * 0.58, y: y0 + canvasH * 0.75 };
      const mobCenter = { x: mobFoot.x, y: mobFoot.y - 36 };
      const mobHead = { x: mobFoot.x, y: mobFoot.y - 72 };

      dl.addCircleFilled(playerAnchor, 5, colorToU32(PALETTE.emerald), 14);
      dl.addCircle(playerAnchor, 9, colorToU32([0.24, 0.85, 0.55, 0.45]), 16, 1.2);
      dl.addText('YOU', { x: playerAnchor.x - 11, y: playerAnchor.y + 8 }, colorToU32(PALETTE.textMuted));

      drawPreviewSnapline(dl, playerAnchor, mobFoot, catSettings, shapeColor);
      drawPreviewGeometryAndSilhouette(
        dl,
        mobFoot,
        mobCenter,
        mode,
        shapeColor,
        opacity,
        shapeThick,
        radScale,
        boxH,
        boxHalfW
      );
      drawPreviewMockOverlay(dl, mobFoot, mobCenter, mobHead, boxH, boxHalfW, catSettings);

      const modeLabel = `${CATEGORIES[_previewCat]?.label || _previewCat} | ${RENDER_NAMES[mode] || 'None'}${catSettings.enabled ? '' : ' (OFF)'}`;
      dl.addText(
        rawDrawText(modeLabel),
        { x: x0 + 10, y: y0 + 7 },
        colorToU32(catSettings.enabled ? PALETTE.gold : PALETTE.textMuted)
      );
    } finally {
      if (canClip) dl.popClipRect();
    }
  });
}

function drawCategorySettings(cat) {
  const info = CATEGORIES[cat];
  const catSettings = getCategorySettings(cat);
  const isAdvanced = isExpertMode();
  const editCatSetting = (key, val) => {
    saveCategorySetting(cat, key, val);
    _previewCat = cat;
  };

  const enabledVar = getCachedMV(ImGui, `esp_en_${cat}`, !!catSettings.enabled);
  const colVar = getCachedMV(ImGui, `esp_sw_${cat}`, catSettings.color || info.defaultColor);
  const rowRes = uiToggleWithColor(ImGui, `cat_row_${cat}`, enabledVar, colVar, {
    label: info.label,
    tone: catSettings.enabled ? 'emerald' : 'muted',
    height: 16,
    colorTooltip: `${info.label} shape color`,
  });
  if (rowRes.toggled) editCatSetting('enabled', !!enabledVar.value);
  if (rowRes.colorChanged) {
    const nextCol = colorToArray(colVar.value);
    if (nextCol) editCatSetting('color', nextCol);
  }

  if (!catSettings.enabled) return;

  const modeBadge = RENDER_NAMES[catSettings.renderMode] || 'None';
  withAccordion(
    ImGui,
    `esp_acc_${cat}`,
    `${info.label} Options`,
    () => {
      const innerW = getEffectiveAvailWidth(ImGui, 300);
      const halfW = Math.max(96, Math.floor((innerW - 10) * 0.48));

      settingsRow(
        ImGui,
        'Render Shape',
        () => {
          const modeVar = getCachedMV(ImGui, `esp_mode_${cat}`, catSettings.renderMode);
          if (ImGui.combo(`##mode_${cat}`, modeVar, RENDER_NAMES)) editCatSetting('renderMode', modeVar.value);
        },
        { labelRatio: 0.4 }
      );

      uiSliderFloat(ImGui, `Opacity##op_${cat}`, catSettings.opacity, 0.05, 1.0, {
        decimals: 2,
        tone: 'gold',
        defaultVal: 1.0,
        compact: true,
        onChange: (v) => editCatSetting('opacity', v),
      });

      if (isAdvanced) {
        const terrainVar = getCachedMV(ImGui, `esp_trn_${cat}`, !!catSettings.useTerrainHeight);
        if (uiToggle(ImGui, `Project at Terrain Height##ground_${cat}`, terrainVar, { tone: 'cyan', height: 16 })) {
          editCatSetting('useTerrainHeight', !!terrainVar.value);
        }
        uiSliderFloat(ImGui, `Z Offset##zoff_${cat}`, catSettings.groundZOffset || 0, -60, 120, {
          width: halfW,
          decimals: 0,
          tone: 'cyan',
          defaultVal: 0,
          compact: true,
          onChange: (v) => editCatSetting('groundZOffset', v),
        });
        ImGui.sameLine(0, 6);
        uiSliderFloat(ImGui, `Scale##sz_${cat}`, catSettings.sizeMultiplier || 1.0, 0.2, 25.0, {
          width: halfW,
          decimals: 1,
          suffix: 'x',
          tone: 'amber',
          defaultVal: 1.0,
          compact: true,
          onChange: (v) => editCatSetting('sizeMultiplier', Math.max(0.1, v)),
        });
      }

      gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 4 });

      withTable(ImGui, `esp_vis_tbl_${cat}`, 2, ImGui.TableFlags?.NoSavedSettings ?? 16, innerW, 0, () => {
        ImGui.tableNextColumn();
        const nameVar = getCachedMV(ImGui, `esp_nm_${cat}`, !!catSettings.showName);
        if (uiToggle(ImGui, `Show Name##nm_${cat}`, nameVar, { tone: 'gold', height: 16 }))
          editCatSetting('showName', !!nameVar.value);
        ImGui.tableNextColumn();
        const distVar = getCachedMV(ImGui, `esp_dst_${cat}`, !!catSettings.showDistance);
        if (uiToggle(ImGui, `Distance##dst_${cat}`, distVar, { tone: 'cyan', height: 16 }))
          editCatSetting('showDistance', !!distVar.value);
        ImGui.tableNextColumn();
        const tgtVar = getCachedMV(ImGui, `esp_tgt_${cat}`, !!catSettings.onlyTargetable);
        if (uiToggle(ImGui, `Targetable##tgt_${cat}`, tgtVar, { tone: 'gold', height: 16 }))
          editCatSetting('onlyTargetable', !!tgtVar.value);
        ImGui.tableNextColumn();
        if (cat.startsWith('monsters')) {
          const aliveVar = getCachedMV(ImGui, `esp_alv_${cat}`, !!catSettings.onlyAlive);
          if (uiToggle(ImGui, `Only Alive##alv_${cat}`, aliveVar, { tone: 'emerald', height: 16 }))
            editCatSetting('onlyAlive', !!aliveVar.value);
        } else if (cat.startsWith('chests') || cat === 'strongboxes') {
          const unopVar = getCachedMV(ImGui, `esp_unop_${cat}`, !!catSettings.onlyUnopened);
          if (uiToggle(ImGui, `Unopened##unop_${cat}`, unopVar, { tone: 'amber', height: 16 }))
            editCatSetting('onlyUnopened', !!unopVar.value);
        }
      });

      gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 4 });

      const hpVar = getCachedMV(ImGui, `esp_hp_${cat}`, !!catSettings.showHealth);
      const hpColVar = getCachedMV(ImGui, `esp_hpc_${cat}`, catSettings.colorHP || DEFAULT_WHITE_COLOR);
      const hpRes = uiToggleWithColor(ImGui, `bar_hp_${cat}`, hpVar, hpColVar, {
        label: 'HP Bar',
        tone: 'crimson',
        height: 16,
      });
      if (hpRes.toggled) editCatSetting('showHealth', !!hpVar.value);
      if (hpRes.colorChanged) {
        const c = colorToArray(hpColVar.value);
        if (c) editCatSetting('colorHP', c);
      }

      const esVar = getCachedMV(ImGui, `esp_es_${cat}`, !!catSettings.showES);
      const esColVar = getCachedMV(ImGui, `esp_esc_${cat}`, catSettings.colorES || DEFAULT_WHITE_COLOR);
      const esRes = uiToggleWithColor(ImGui, `bar_es_${cat}`, esVar, esColVar, {
        label: 'ES Bar',
        tone: 'cyan',
        height: 16,
      });
      if (esRes.toggled) editCatSetting('showES', !!esVar.value);
      if (esRes.colorChanged) {
        const c = colorToArray(esColVar.value);
        if (c) editCatSetting('colorES', c);
      }

      if (isAdvanced) {
        const mpVar = getCachedMV(ImGui, `esp_mp_${cat}`, !!catSettings.showMana);
        const mpColVar = getCachedMV(ImGui, `esp_mpc_${cat}`, catSettings.colorMana || DEFAULT_WHITE_COLOR);
        const mpRes = uiToggleWithColor(ImGui, `bar_mp_${cat}`, mpVar, mpColVar, {
          label: 'Mana Bar',
          tone: 'info',
          height: 16,
        });
        if (mpRes.toggled) editCatSetting('showMana', !!mpVar.value);
        if (mpRes.colorChanged) {
          const c = colorToArray(mpColVar.value);
          if (c) editCatSetting('colorMana', c);
        }

        const rgVar = getCachedMV(ImGui, `esp_rg_${cat}`, !!catSettings.showRage);
        const rgColVar = getCachedMV(ImGui, `esp_rgc_${cat}`, catSettings.colorRage || FALLBACK_RAGE_COLOR);
        const rgRes = uiToggleWithColor(ImGui, `bar_rg_${cat}`, rgVar, rgColVar, {
          label: 'Rage Bar',
          tone: 'amber',
          height: 16,
        });
        if (rgRes.toggled) editCatSetting('showRage', !!rgVar.value);
        if (rgRes.colorChanged) {
          const c = colorToArray(rgColVar.value);
          if (c) editCatSetting('colorRage', c);
        }
        drawCatColorPicker(`Bar Background`, cat, 'colorBarBg');
      }

      gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 4 });

      const lineVar = getCachedMV(ImGui, `esp_shline_${cat}`, !!catSettings.showLine);
      const lineColVar = getCachedMV(ImGui, `esp_lncol_${cat}`, catSettings.lineColor || catSettings.color);
      const lineRes = uiToggleWithColor(ImGui, `line_${cat}`, lineVar, lineColVar, {
        label: 'Draw Snapline',
        tone: 'amber',
        height: 16,
      });
      if (lineRes.toggled) editCatSetting('showLine', !!lineVar.value);
      if (lineRes.colorChanged) {
        const c = colorToArray(lineColVar.value);
        if (c) editCatSetting('lineColor', c);
      }

      if (isAdvanced) {
        settingsRow(
          ImGui,
          'Actor Animation',
          () => {
            const animModeVar = getCachedMV(ImGui, `esp_anim_${cat}`, catSettings.showAnimation || ANIM_DISPLAY.NONE);
            if (ImGui.combo(`##anim_${cat}`, animModeVar, ANIM_DISPLAY_NAMES))
              editCatSetting('showAnimation', animModeVar.value);
          },
          { labelRatio: 0.42 }
        );
        if (catSettings.showAnimation && catSettings.showAnimation !== ANIM_DISPLAY.NONE) {
          drawCatColorPicker('Animation Color', cat, 'colorAnimation', FALLBACK_ANIM_COLOR);
        }
        ImGui.textDisabled('Category Substring Filters (CSV):');
        const incRes = uiTextInput(ImGui, `##inc_${cat}`, catSettings.includeFilter || '', 'Include substrings...');
        if (incRes.changed) editCatSetting('includeFilter', incRes.value);
        const excRes = uiTextInput(ImGui, `##exc_${cat}`, catSettings.excludeFilter || '', 'Exclude substrings...');
        if (excRes.changed) editCatSetting('excludeFilter', excRes.value);
      }
    },
    {
      badge: modeBadge,
      tone: 'gold',
      compact: true,
      onToggle: (open) => {
        if (open) _previewCat = cat;
      },
    }
  );
}

function drawEspEntitiesAndFiltersTab() {
  const isAdvanced = isExpertMode();

  withCard(ImGui, 'esp_cats_card', { title: 'Entity Channels (16 Categories)', tone: 'gold' }, () => {
    const distRange = uiRangeSliderInt(
      ImGui,
      'Draw Distance Bounds (u)##esp_dist_rng',
      currentSettings.minDistance || 0,
      currentSettings.maxDistance || 205,
      0,
      1000,
      { suffix: 'u', tone: 'gold', width: Math.max(120, getEffectiveAvailWidth(ImGui, 240) - 28) }
    );
    if (distRange.changed) {
      saveSetting('minDistance', distRange.min);
      saveSetting('maxDistance', Math.max(distRange.min + 10, distRange.max));
    }
    uiHelpMarker(ImGui, 'Only entities whose grid distance from you falls within [Min..Max] are rendered.', {
      sameLine: true,
    });

    const srch = uiSearchBox(
      ImGui,
      '##esp_cat_search',
      _catSearchQuery,
      'Search 16 categories (e.g. Rare, Unique, Strongbox, Effects)...'
    );
    if (srch.changed) _catSearchQuery = srch.value;

    const scopeRes = uiChipGroup(ImGui, 'esp_cat_scope', CAT_SCOPE_TABS, _catQuickScope, {
      tone: 'gold',
      width: getEffectiveAvailWidth(ImGui, 340),
    });
    if (scopeRes.changed && scopeRes.toggledId) _catQuickScope = scopeRes.toggledId;

    ImGui.spacing();

    let shownCount = 0;
    for (let i = 0; i < CATEGORY_KEYS.length; i++) {
      const cat = CATEGORY_KEYS[i];
      if (!categoryMatchesScopeAndQuery(cat)) continue;
      drawCategorySettings(cat);
      shownCount++;
    }
    if (shownCount === 0) {
      uiEmptyState(ImGui, 'No Categories Match', `No channels matched "${_catSearchQuery}".`, {
        icon: 'star',
        actionLabel: 'Clear Filter',
        onAction: () => {
          _catSearchQuery = '';
          _catQuickScope = 'all';
        },
        height: 86,
      });
    }
  });

  if (isAdvanced) {
    gradientDivider(ImGui, { tone: 'cyan', spacingY: 5 });

    withCard(ImGui, 'esp_meta_card', { title: 'Global Metadata Filters', tone: 'cyan' }, () => {
      settingsRow(
        ImGui,
        'Global Filter Mode',
        () => {
          const modeVar = getCachedMV(ImGui, 'esp_global_filter_mode', currentSettings.filterMode || 0);
          if (ImGui.combo('##filterMode', modeVar, FILTER_MODE_NAMES)) saveSetting('filterMode', modeVar.value);
        },
        { labelRatio: 0.42 }
      );

      const mode = currentSettings.filterMode;
      if (mode === 1 || mode === 3) {
        ImGui.textColored(PALETTE.emerald, 'Global Include (CSV):');
        const incRes = uiTextInput(ImGui, '##esp_glob_inc', includeFilterBuffer, 'Include entity names/paths...');
        if (incRes.changed) {
          includeFilterBuffer = incRes.value;
          saveSetting('includeFilters', incRes.value);
        }
      }
      if (mode === 2 || mode === 3) {
        ImGui.textColored(PALETTE.crimson, 'Global Exclude (CSV):');
        const excRes = uiTextInput(ImGui, '##esp_glob_exc', excludeFilterBuffer, 'Exclude entity names/paths...');
        if (excRes.changed) {
          excludeFilterBuffer = excRes.value;
          saveSetting('excludeFilters', excRes.value);
        }
      }
    });
  }

  gradientDivider(ImGui, { tone: 'gold', spacingY: 5 });

  withCard(ImGui, 'esp_line_card', { title: 'Snapline & Offscreen Indicator Studio', tone: 'amber' }, () => {
    const lineEnVar = getCachedMV(ImGui, 'esp_line_en', !!currentSettings.lineEnabled);
    if (
      uiToggle(ImGui, 'Enable Master Snapline ESP##esp_ln', lineEnVar, {
        tone: 'amber',
        maxWidth: Math.max(120, getEffectiveAvailWidth(ImGui, 260) - 28),
      })
    ) {
      saveSetting('lineEnabled', !!lineEnVar.value);
    }
    uiHelpMarker(ImGui, 'Draws directional tracers and DearWidgets edge pointers to categories with Snapline ON.', {
      sameLine: true,
    });

    if (currentSettings.lineEnabled) {
      settingsRow(
        ImGui,
        'Snapline Style',
        () => {
          const styleVar = getCachedMV(ImGui, 'esp_line_style', currentSettings.lineStyle || 0);
          if (ImGui.combo('##line_style', styleVar, LINE_STYLE_NAMES)) saveSetting('lineStyle', styleVar.value);
        },
        { labelRatio: 0.42 }
      );

      uiSliderFloat(ImGui, 'Line Thickness##line_th', currentSettings.espLineThickness || 1.2, 0.5, 5.0, {
        decimals: 1,
        suffix: 'px',
        tone: 'amber',
        defaultVal: 0.8,
        compact: true,
        onChange: (v) => saveSetting('espLineThickness', v),
      });

      if (isAdvanced) {
        const fadeRng = uiRangeSliderInt(
          ImGui,
          'Snapline Fade Range##line_fade_rng',
          currentSettings.lineFadeStart ?? 10,
          currentSettings.lineFadeEnd || 5000,
          0,
          8000,
          { suffix: 'u', tone: 'gold' }
        );
        if (fadeRng.changed) {
          saveSetting('lineFadeStart', fadeRng.min);
          saveSetting('lineFadeEnd', Math.max(fadeRng.min + 10, fadeRng.max));
        }

        const innerW = getEffectiveAvailWidth(ImGui, 300);
        const halfW = Math.max(96, Math.floor((innerW - 8) * 0.48));
        uiSliderInt(ImGui, 'Origin Offset##line_so', currentSettings.lineStartOffset ?? 14, 0, 100, {
          width: halfW,
          suffix: 'px',
          tone: 'cyan',
          compact: true,
          onChange: (v) => saveSetting('lineStartOffset', v),
        });
        ImGui.sameLine(0, 6);
        uiSliderInt(ImGui, 'Arrowhead##line_ar', currentSettings.lineArrowSize ?? 13, 0, 24, {
          width: halfW,
          suffix: 'px',
          tone: 'cyan',
          compact: true,
          onChange: (v) => saveSetting('lineArrowSize', v),
        });
      }

      const offscreenVar = getCachedMV(ImGui, 'esp_line_off', !!currentSettings.lineShowOffscreen);
      if (uiToggle(ImGui, 'Offscreen Arrows & Edge Pointers##esp_off', offscreenVar, { tone: 'gold' })) {
        saveSetting('lineShowOffscreen', !!offscreenVar.value);
      }
      if (currentSettings.lineShowOffscreen && isAdvanced) {
        uiSliderInt(ImGui, 'Offscreen Line Length##off_len', currentSettings.lineOffscreenLength || 200, 30, 320, {
          suffix: 'px',
          tone: 'gold',
          compact: true,
          onChange: (v) => saveSetting('lineOffscreenLength', v),
        });
      }
    }
  });
}

function drawEspHealthBarsTab() {
  withCard(ImGui, 'esp_hb_v5_card', { title: 'Entity HealthBars & Culling Strike', tone: 'crimson' }, () => {
    const innerW = getEffectiveAvailWidth(ImGui, 320);
    if (innerW < 420) {
      statusBadge(ImGui, 'CULL: N 30% | M 20% | R 10% | U 5%', 'gold');
    } else {
      statusBadge(ImGui, 'CULL THRESHOLDS: Normal 30% | Magic 20% | Rare 10% | Unique 5%', 'gold');
    }
    const halfW = Math.max(96, Math.floor((innerW - 8) * 0.48));
    uiSliderInt(ImGui, 'Bar Width##hbw', currentSettings.healthBarWidth || 50, 24, 180, {
      width: halfW,
      suffix: 'px',
      tone: 'crimson',
      defaultVal: 50,
      compact: true,
      onChange: (v) => saveSetting('healthBarWidth', v),
    });
    ImGui.sameLine(0, 6);
    uiSliderInt(ImGui, 'Bar Height##hbh', currentSettings.healthBarHeight || 6, 3, 22, {
      width: halfW,
      suffix: 'px',
      tone: 'crimson',
      defaultVal: 6,
      compact: true,
      onChange: (v) => saveSetting('healthBarHeight', v),
    });

    withTable(ImGui, 'esp_cull_togs', 2, ImGui.TableFlags?.NoSavedSettings ?? 16, innerW, 0, () => {
      ImGui.tableNextColumn();
      const cullTickMv = getCachedMV(ImGui, 'esp_cull_tick', currentSettings.showCullThreshold !== false);
      if (uiToggle(ImGui, 'Cull Tick##cullT', cullTickMv, { tone: 'gold', height: 16 })) {
        saveSetting('showCullThreshold', !!cullTickMv.value);
      }
      ImGui.tableNextColumn();
      const cullFlashMv = getCachedMV(ImGui, 'esp_cull_flash', currentSettings.showCullFlash !== false);
      if (uiToggle(ImGui, 'Cull Flash##cullF', cullFlashMv, { tone: 'err', height: 16 })) {
        saveSetting('showCullFlash', !!cullFlashMv.value);
      }
    });

    uiSliderInt(ImGui, 'Culling Bonus %##esp_cull_b2', currentSettings.cullBonusPct || 0, 0, 100, {
      suffix: '%',
      defaultVal: 0,
      tone: 'gold',
      compact: true,
      width: Math.max(120, getEffectiveAvailWidth(ImGui, 240) - 28),
      onChange: (v) => saveSetting('cullBonusPct', v),
    });
    uiHelpMarker(ImGui, 'Increases Culling Strike threshold markers (e.g. Witchhunter / tree passive bonus).', {
      sameLine: true,
    });

    gradientDivider(ImGui, { tone: 'crimson', spacingY: 4 });
    drawColorPicker('HUD HP Fill', 'colorHealthBar');
    drawColorPicker('HUD ES Fill', 'colorEnergyShield');
    drawColorPicker('HUD Mana Fill', 'colorMana');
    drawColorPicker('Bar Background', 'colorHealthBarBg');
  });

  gradientDivider(ImGui, { tone: 'gold', spacingY: 5 });

  withCard(ImGui, 'esp_local_overlay_card', { title: 'Local Player HUD & Combat Telegraphs', tone: 'emerald' }, () => {
    const showBarsVar = getCachedMV(ImGui, 'esp_lpb_en', !!currentSettings.showLocalPlayerBars);
    if (
      uiToggle(ImGui, 'Screen-Space HUD Bars##esp_lpb', showBarsVar, {
        tone: 'emerald',
        maxWidth: Math.max(120, getEffectiveAvailWidth(ImGui, 260) - 28),
      })
    ) {
      saveSetting('showLocalPlayerBars', !!showBarsVar.value);
    }
    uiHelpMarker(ImGui, 'Fixed screen-space HP / ES / Mana / Rage bars for your character.', { sameLine: true });

    if (currentSettings.showLocalPlayerBars) {
      const innerW = getEffectiveAvailWidth(ImGui, 320);
      withTable(ImGui, 'esp_hud_bar_togs', 4, ImGui.TableFlags?.NoSavedSettings ?? 16, innerW, 0, () => {
        ImGui.tableNextColumn();
        const hpMv = getCachedMV(ImGui, 'esp_hud_hp', !!currentSettings.showLocalHP);
        if (uiToggle(ImGui, 'HP##hud', hpMv, { tone: 'emerald', height: 16 })) saveSetting('showLocalHP', !!hpMv.value);
        ImGui.tableNextColumn();
        const esMv = getCachedMV(ImGui, 'esp_hud_es', !!currentSettings.showLocalES);
        if (uiToggle(ImGui, 'ES##hud', esMv, { tone: 'cyan', height: 16 })) saveSetting('showLocalES', !!esMv.value);
        ImGui.tableNextColumn();
        const mpMv = getCachedMV(ImGui, 'esp_hud_mp', !!currentSettings.showLocalMana);
        if (uiToggle(ImGui, 'Mana##hud', mpMv, { tone: 'info', height: 16 }))
          saveSetting('showLocalMana', !!mpMv.value);
        ImGui.tableNextColumn();
        const rgMv = getCachedMV(ImGui, 'esp_hud_rg', !!currentSettings.showLocalRage);
        if (uiToggle(ImGui, 'Rage##hud', rgMv, { tone: 'amber', height: 16 }))
          saveSetting('showLocalRage', !!rgMv.value);
      });

      const halfW = Math.max(96, Math.floor((innerW - 8) * 0.48));
      uiSliderInt(ImGui, 'HUD X##hudX', currentSettings.localPlayerBarX ?? 700, 0, Math.max(1920, _screenW), {
        width: halfW,
        tone: 'gold',
        compact: true,
        onChange: (v) => saveSetting('localPlayerBarX', v),
      });
      ImGui.sameLine(0, 6);
      uiSliderInt(ImGui, 'HUD Y##hudY', currentSettings.localPlayerBarY ?? 900, 0, Math.max(1080, _screenH), {
        width: halfW,
        tone: 'gold',
        compact: true,
        onChange: (v) => saveSetting('localPlayerBarY', v),
      });

      uiSliderInt(ImGui, 'HUD W##hudW', currentSettings.localPlayerBarWidth || 500, 80, 900, {
        width: halfW,
        suffix: 'px',
        tone: 'emerald',
        compact: true,
        onChange: (v) => saveSetting('localPlayerBarWidth', v),
      });
      ImGui.sameLine(0, 6);
      uiSliderInt(ImGui, 'HUD H##hudH', Math.max(15, currentSettings.localPlayerBarHeight || 16), 15, 36, {
        width: halfW,
        suffix: 'px',
        tone: 'emerald',
        compact: true,
        defaultVal: 16,
        onChange: (v) => saveSetting('localPlayerBarHeight', Math.max(15, v)),
      });
    }

    gradientDivider(ImGui, { tone: 'cyan', spacingY: 4 });

    const showWorldVar = getCachedMV(ImGui, 'esp_lwb_en', !!currentSettings.showLocalPlayerWorldBars);
    if (uiToggle(ImGui, 'Overhead World-Space Bars##esp_lwb', showWorldVar, { tone: 'cyan' })) {
      saveSetting('showLocalPlayerWorldBars', !!showWorldVar.value);
    }

    if (currentSettings.showLocalPlayerWorldBars) {
      const innerW = getEffectiveAvailWidth(ImGui, 320);
      withTable(ImGui, 'esp_w_bar_togs', 4, ImGui.TableFlags?.NoSavedSettings ?? 16, innerW, 0, () => {
        ImGui.tableNextColumn();
        const whpMv = getCachedMV(ImGui, 'esp_w_hp', !!currentSettings.localWorldShowHP);
        if (uiToggle(ImGui, 'HP##world', whpMv, { tone: 'emerald', height: 16 }))
          saveSetting('localWorldShowHP', !!whpMv.value);
        ImGui.tableNextColumn();
        const wesMv = getCachedMV(ImGui, 'esp_w_es', !!currentSettings.localWorldShowES);
        if (uiToggle(ImGui, 'ES##world', wesMv, { tone: 'cyan', height: 16 }))
          saveSetting('localWorldShowES', !!wesMv.value);
        ImGui.tableNextColumn();
        const wmpMv = getCachedMV(ImGui, 'esp_w_mp', !!currentSettings.localWorldShowMana);
        if (uiToggle(ImGui, 'Mana##world', wmpMv, { tone: 'info', height: 16 }))
          saveSetting('localWorldShowMana', !!wmpMv.value);
        ImGui.tableNextColumn();
        const wrgMv = getCachedMV(ImGui, 'esp_w_rg', !!currentSettings.localWorldShowRage);
        if (uiToggle(ImGui, 'Rage##world', wrgMv, { tone: 'amber', height: 16 }))
          saveSetting('localWorldShowRage', !!wrgMv.value);
      });

      const halfW = Math.max(96, Math.floor((innerW - 8) * 0.48));
      uiSliderInt(ImGui, 'World W##worldW', currentSettings.localWorldBarWidth || 60, 24, 180, {
        width: halfW,
        suffix: 'px',
        tone: 'cyan',
        compact: true,
        onChange: (v) => saveSetting('localWorldBarWidth', v),
      });
      ImGui.sameLine(0, 6);
      uiSliderInt(ImGui, 'World H##worldH', currentSettings.localWorldBarHeight || 8, 4, 24, {
        width: halfW,
        suffix: 'px',
        tone: 'cyan',
        compact: true,
        onChange: (v) => saveSetting('localWorldBarHeight', v),
      });
      uiSliderFloat(ImGui, 'Overhead Z Offset##worldZ', currentSettings.localWorldZOffset ?? 80, 0, 200, {
        decimals: 0,
        tone: 'cyan',
        defaultVal: 80,
        compact: true,
        onChange: (v) => saveSetting('localWorldZOffset', v),
      });

      if (isExpertMode()) {
        drawColorPicker('World HP Color', 'colorLocalHP');
        drawColorPicker('World ES Color', 'colorLocalES');
        drawColorPicker('World Mana Color', 'colorLocalMana');
        drawColorPicker('World Rage Color', 'colorLocalRage', FALLBACK_RAGE_COLOR);
      }
    }

    gradientDivider(ImGui, { tone: 'crimson', spacingY: 4 });

    const showActionNamesVar = getCachedMV(ImGui, 'esp_enm_act_nm', !!currentSettings.showEnemyActionNames);
    if (uiToggle(ImGui, 'Enemy Active Action Names & Timers##enm_act', showActionNamesVar, { tone: 'amber' })) {
      saveSetting('showEnemyActionNames', !!showActionNamesVar.value);
    }
    if (currentSettings.showEnemyActionNames) {
      drawColorPicker('Enemy Action Color', 'colorEnemyActionText', FALLBACK_ACTION_TEXT_COLOR);
    }

    const showEnemyTargetVar = getCachedMV(ImGui, 'esp_enm_tgt_ln', !!currentSettings.showEnemyTargetingLines);
    if (uiToggle(ImGui, 'Enemy Targeting Vectors & Telegraph AoE##enm_tgt', showEnemyTargetVar, { tone: 'crimson' })) {
      saveSetting('showEnemyTargetingLines', !!showEnemyTargetVar.value);
    }
    if (currentSettings.showEnemyTargetingLines) {
      uiSliderFloat(ImGui, 'Vector Thickness##enm_tl_th', currentSettings.enemyTargetLineThickness || 2.0, 0.5, 5.0, {
        decimals: 1,
        suffix: 'px',
        tone: 'crimson',
        defaultVal: 2.0,
        compact: true,
        onChange: (v) => saveSetting('enemyTargetLineThickness', v),
      });
      uiSliderFloat(ImGui, 'Vector Opacity##enm_tl_op', currentSettings.enemyTargetLineOpacity || 0.7, 0.1, 1.0, {
        decimals: 2,
        tone: 'crimson',
        defaultVal: 0.7,
        compact: true,
        onChange: (v) => saveSetting('enemyTargetLineOpacity', v),
      });
      drawColorPicker('Targeting You', 'colorEnemyTargetingYou', FALLBACK_TARGET_YOU_COLOR);
      drawColorPicker('Targeting Ground', 'colorEnemyTargetingGround', FALLBACK_TARGET_GROUND_COLOR);
    }

    if (isExpertMode()) {
      withAccordion(ImGui, 'esp_loc_anim_acc', 'Local Animation & Action Diagnostics', () => {
        const showLocalAnimVar = getCachedMV(ImGui, 'esp_loc_anim', !!currentSettings.showLocalAnimation);
        if (uiToggle(ImGui, 'Show Local Animation Telemetry##localAnim', showLocalAnimVar, { tone: 'amber' })) {
          saveSetting('showLocalAnimation', !!showLocalAnimVar.value);
        }
        if (currentSettings.showLocalAnimation) {
          settingsRow(
            ImGui,
            'Display Mode',
            () => {
              const localAnimModeVar = getCachedMV(
                ImGui,
                'esp_loc_anim_m',
                currentSettings.localAnimationMode ?? ANIM_DISPLAY.NAME_AND_ID
              );
              if (ImGui.combo('##localAnimMode', localAnimModeVar, ANIM_DISPLAY_NAMES)) {
                saveSetting('localAnimationMode', localAnimModeVar.value);
              }
            },
            { labelRatio: 0.44 }
          );
          drawColorPicker('Animation Color', 'colorLocalAnimation', FALLBACK_ANIM_COLOR);
          const showTargetVar = getCachedMV(ImGui, 'esp_loc_tgt', !!currentSettings.showLocalActionTarget);
          if (uiToggle(ImGui, 'Show Action Target Coords##loc_tgt', showTargetVar, { tone: 'cyan' })) {
            saveSetting('showLocalActionTarget', !!showTargetVar.value);
          }
          if (currentSettings.showLocalActionTarget) {
            const showTargetLineVar = getCachedMV(ImGui, 'esp_loc_tgt_ln', !!currentSettings.showLocalActionTargetLine);
            if (uiToggle(ImGui, 'Draw Target Line & AoE##loc_tgt_ln', showTargetLineVar, { tone: 'cyan' })) {
              saveSetting('showLocalActionTargetLine', !!showTargetLineVar.value);
            }
            uiSliderFloat(ImGui, 'AoE Scale##loc_aoe_sc', currentSettings.aoeScaleFactor || 1.0, 0.1, 5.0, {
              decimals: 1,
              suffix: 'x',
              tone: 'gold',
              defaultVal: 1.0,
              compact: true,
              onChange: (v) => saveSetting('aoeScaleFactor', v),
            });
          }
        }
      });
    }
  });
}

function drawEspGroundAndSekhemaTab() {
  withCard(ImGui, 'esp_w23_card', { title: 'Tactical Radar, Boss HUD & Daemon Filtering', tone: 'emerald' }, () => {
    const toggles = [
      [
        'filterDaemons',
        'Filter Invisible Daemons & Controllers',
        'Always active (even at filterMode=0): hides InvisibleFire/Curse/VolatileCore & Expedition controllers.',
      ],
      [
        'showPredictivePaths',
        'Predictive Vectors, Wisps & Mod Alerts',
        'Animated dashed monster paths, Azmeri Wisp trails, Amanamu Void Immunity & rareMods alerts.',
      ],
      [
        'showMeleeDangerArcs',
        'Rare & Boss Melee Cleave Danger Cones',
        'Projects translucent frontal cleave/slam arcs in front of attacking Rare & Unique monsters (exCore2/MeleeZones).',
      ],
      [
        'showPinnedBossHud',
        'Pinned Top-Left Boss Overlay HUD',
        'Pins up to 4 Unique Bosses with Oklab HP/ES bar, Culling tick, live DPS & AnimController windup bar.',
      ],
      [
        'showLargeMapOverlay',
        'TAB Large-Map Vector Radar & Edge Signets',
        'Projects crisp vector icons onto TAB LargeMap with out-of-bubble persistence & off-canvas edge pointers.',
      ],
      [
        'declusterLabels',
        'De-clutter World Labels (ScreenSlotGrid)',
        'Prevents overlapping monster/item tags in dense packs via 56x15px spatial slots.',
      ],
      [
        'combineLifeAndEs',
        'Proportional Combined EHP Bar [Life | ES]',
        'Splits monster bars proportionally by Life vs ES instead of top 1/3 ES strip.',
      ],
      ['showChunkTicks', 'Chunked 25% HP Segment Notches', 'Draws graduation ticks on Rare & Unique health bars.'],
      ['showLiveDps', 'Live Rolling 2s DPS / Heal Readout', 'Computes 200ms-sampled EHP delta/sec on Rares/Uniques.'],
      [
        'hideWorldBarsWhenLargeMapOpen',
        'Hide World Bars When TAB Map Is Open',
        'Keeps full-screen TAB map uncluttered while navigating.',
      ],
      [
        'autoRevealLargeMapBorders',
        'Auto-Reveal Native Map Border Tiles (Opt-In)',
        'Calls revealBorderTiles() once per area when TAB Large Map opens.',
      ],
      [
        'showGroundItemPrices',
        'Priced Ground-Item & UnID-Unique Labels',
        'Floats Chaos/Divine EV pills over valuable drops & resolves UnID Unique art keys at 0 extra FFI.',
      ],
      [
        'showEliteBuffNameplates',
        'Elite Timed Buff Nameplates (Soul Eater / Prox)',
        'Shows high-impact timed monster buffs below Rare & Unique health bars from cached buffs.',
      ],
      [
        'showWorldObjectivePath',
        'World-Space Ground Objective Path Chevrons',
        'Projects active navPlan or Boss Arena ground guide chevrons at 0 FFI when TAB map is closed.',
      ],
      [
        'showSekhemaOverlay',
        'Sekhema Overlay (Helper Fallback)',
        'Highlights HourglassLethal crystals, levers, traps & tiered Vault chests in Sanctum.',
      ],
    ];
    const togMaxW = Math.max(120, getEffectiveAvailWidth(ImGui, 260) - 28);
    for (let i = 0; i < toggles.length; i++) {
      const [key, label, tip] = toggles[i];
      const defOn =
        key !== 'combineLifeAndEs' && key !== 'hideWorldBarsWhenLargeMapOpen' && key !== 'autoRevealLargeMapBorders';
      const mv = getCachedMV(
        ImGui,
        `esp_w23_${key}`,
        currentSettings[key] !== undefined ? !!currentSettings[key] : defOn
      );
      if (
        uiToggle(ImGui, `${label}##esp_w23_${key}`, mv, {
          tone: i < 4 ? 'emerald' : 'cyan',
          height: 16,
          maxWidth: togMaxW,
        })
      ) {
        saveSetting(key, !!mv.value);
      }
      uiHelpMarker(ImGui, tip, { sameLine: true });
    }
    if (currentSettings.showWorldObjectivePath !== false) {
      const objSum = getActiveObjectiveSummary();
      const objBadgeText =
        objSum.active && objSum.mode === 'pinned'
          ? `PIN [${objSum.index + 1}/${objSum.count}]: ${objSum.active.label} (${objSum.active.dist}u)`
          : objSum.active
            ? `${objSum.mode.toUpperCase()}: ${objSum.active.label}${objSum.active.dist > 0 ? ` (${objSum.active.dist}u)` : ''}`
            : 'No Zone Objectives';
      ImGui.spacing();
      uiBadge(ImGui, objBadgeText, objSum.mode === 'pinned' ? 'gold' : objSum.active ? 'cyan' : 'muted', {
        inline: false,
      });
      if (uiButton(ImGui, '< Prev##esp_obj_prev', { variant: 'secondary', tone: 'cyan', height: 20, compact: true })) {
        cycleObjectiveTarget(-1);
      }
      ImGui.sameLine(0, 6);
      if (uiButton(ImGui, 'Auto##esp_obj_auto', { variant: 'secondary', tone: 'gold', height: 20, compact: true })) {
        resetObjectiveTarget();
      }
      ImGui.sameLine(0, 6);
      if (uiButton(ImGui, 'Next >##esp_obj_next', { variant: 'secondary', tone: 'cyan', height: 20, compact: true })) {
        cycleObjectiveTarget(1);
      }
      ImGui.sameLine(0, 8);
      ImGui.textDisabled(escImGui(`${objSum.count} POI(s)`));
    }
    if (currentSettings.showGroundItemPrices !== false) {
      const thHalf = Math.max(96, Math.floor((getEffectiveAvailWidth(ImGui, 300) - 10) * 0.48));
      uiSliderInt(ImGui, 'Min Label EV##esp_gl_min', Number(currentSettings.groundLabelMinChaos) || 5, 1, 100, {
        width: thHalf,
        suffix: 'c',
        defaultVal: 5,
        tone: 'cyan',
        compact: true,
        onChange: (v) => {
          _groundItemLabelCache.clear();
          _groundItemLabelMisses.clear();
          saveSetting('groundLabelMinChaos', v);
        },
      });
      ImGui.sameLine(0, 6);
      uiSliderInt(ImGui, 'Gold Tier EV##esp_gl_hi', Number(currentSettings.groundLabelHighChaos) || 50, 10, 500, {
        width: thHalf,
        suffix: 'c',
        defaultVal: 50,
        tone: 'gold',
        compact: true,
        onChange: (v) => {
          _groundItemLabelCache.clear();
          _groundItemLabelMisses.clear();
          saveSetting('groundLabelHighChaos', v);
        },
      });
    }
  });

  gradientDivider(ImGui, { tone: 'gold', spacingY: 5 });

  withCard(ImGui, 'esp_vis_card', { title: '3D Geometry & Ground Projection', tone: 'cyan' }, () => {
    const innerW = getEffectiveAvailWidth(ImGui, 320);
    withTable(ImGui, 'esp_geo_togs', 2, ImGui.TableFlags?.NoSavedSettings ?? 16, innerW, 0, () => {
      ImGui.tableNextColumn();
      const boundsVar = getCachedMV(ImGui, 'esp_geo_bounds', !!currentSettings.useBoundsForSize);
      if (uiToggle(ImGui, 'Scale to Bounds##geo_bnd', boundsVar, { tone: 'cyan', height: 16 })) {
        saveSetting('useBoundsForSize', !!boundsVar.value);
      }
      ImGui.tableNextColumn();
      const rotVar = getCachedMV(ImGui, 'esp_geo_rot', !!currentSettings.useRotation);
      if (uiToggle(ImGui, 'Rotate 3D Boxes##geo_rot', rotVar, { tone: 'gold', height: 16 })) {
        saveSetting('useRotation', !!rotVar.value);
      }
    });

    const terrainVar = getCachedMV(ImGui, 'esp_geo_trn', !!currentSettings.useTerrainHeight);
    if (
      uiToggle(ImGui, 'Default Ground-Level Terrain Projection##geo_trn', terrainVar, { tone: 'emerald', height: 16 })
    ) {
      saveSetting('useTerrainHeight', !!terrainVar.value);
    }

    const halfW = Math.max(96, Math.floor((innerW - 8) * 0.48));
    uiSliderInt(ImGui, 'Circle Radius##geo_rad', currentSettings.circleRadius || 32, 8, 150, {
      width: halfW,
      tone: 'cyan',
      defaultVal: 32,
      compact: true,
      onChange: (v) => saveSetting('circleRadius', v),
    });
    ImGui.sameLine(0, 6);
    uiSliderInt(ImGui, 'Segments##geo_seg', currentSettings.circleSegments || 16, 6, 64, {
      width: halfW,
      tone: 'cyan',
      defaultVal: 16,
      compact: true,
      onChange: (v) => saveSetting('circleSegments', v),
    });

    uiSliderInt(ImGui, '3D Box Height##geo_bxh', currentSettings.boxHeight || 80, 20, 240, {
      width: halfW,
      tone: 'gold',
      defaultVal: 80,
      compact: true,
      onChange: (v) => saveSetting('boxHeight', v),
    });
    ImGui.sameLine(0, 6);
    uiSliderInt(ImGui, 'Stroke Width##geo_lt', Math.max(1, Math.round(currentSettings.lineThickness) || 1), 1, 6, {
      width: halfW,
      suffix: 'px',
      tone: 'gold',
      defaultVal: 1,
      compact: true,
      onChange: (v) => saveSetting('lineThickness', v),
    });
  });
}

function drawEspPerformanceTab() {
  withCard(
    ImGui,
    'esp_perf_spark_card',
    { title: 'Live Drawn Entities & Render Budget Telemetry', tone: 'cyan' },
    () => {
      const innerW = getEffectiveAvailWidth(ImGui, 360);
      const halfW = Math.max(115, Math.floor((innerW - 10) * 0.48));

      uiSparkline(ImGui, 'esp_drawn_spark', _drawnEntitiesHistory, {
        width: halfW,
        height: 54,
        tone: 'emerald',
        label: 'Drawn Entities',
        unit: ' ent',
        decimals: 0,
        min: 0,
      });
      ImGui.sameLine(0, 8);
      uiSparkline(ImGui, 'esp_budget_spark', _renderBudgetMsHistory, {
        width: halfW,
        height: 54,
        tone: debugStats.lastRenderMs <= 2.5 ? 'cyan' : 'amber',
        label: 'ESP Render Budget',
        unit: 'ms',
        decimals: 2,
        min: 0,
        thresholds: [{ value: 4.0, tone: 'amber', label: '4ms' }],
      });
    }
  );

  gradientDivider(ImGui, { tone: 'gold', spacingY: 5 });

  const enabledCats = CATEGORY_KEYS.filter((c) => getCategorySettings(c).enabled);
  infoCard(
    ImGui,
    'ESP Pipeline Telemetry',
    [
      ['Frame Counter', `${frameCount}`],
      ['Entities Scanned', `${debugStats.total}`],
      ['Passed Filter / Drawn', `${debugStats.filtered} / ${debugStats.drawn}`, debugStats.drawn > 0 ? 'ok' : 'muted'],
      [
        'Last Render Cost',
        `${(debugStats.lastRenderMs || 0).toFixed(2)} ms`,
        debugStats.lastRenderMs <= 2.5 ? 'emerald' : 'amber',
      ],
      ['Out-of-Bubble Pins', `${_outOfBubbleCache.size} cached`, 'cyan'],
      [
        'Rare Mod Cache',
        `${typeof POE2Cache.getRareMonsterModsCacheSize === 'function' ? POE2Cache.getRareMonsterModsCacheSize() : _rareMonsterModsCache.size} monsters`,
        'gold',
      ],
      ['Enabled Channels', `${enabledCats.length}/16`, 'gold'],
      ['Viewport', `${_screenW}x${_screenH}`],
    ],
    { id: 'esp_perf_info', tone: 'gold' }
  );

  gradientDivider(ImGui, { tone: 'cyan', spacingY: 5 });

  withCard(ImGui, 'esp_debug_card', { title: 'Entity Breakdown & Local Player Diagnostics', tone: 'muted' }, () => {
    const typeEntries = Object.entries(debugStats.types).filter((te) => te[1] > 0);
    if (typeEntries.length > 0) {
      ImGui.textColored(PALETTE.gold, 'Scanned Entity Types:');
      for (let i = 0; i < typeEntries.length; i++) {
        const [t, c] = typeEntries[i];
        ImGui.text(`  ${escImGui(t)}: ${c}`);
      }
    }
    if (debugStats.errors.length > 0) {
      ImGui.separator();
      ImGui.textColored(PALETTE.crimson, 'Recent Pipeline Warnings:');
      for (const err of debugStats.errors.slice(0, 5)) ImGui.text(`  ${escImGui(err)}`);
    }
    const player = isEspWorldReadable() ? POE2Cache.getLocalPlayer() : null;
    if (player) {
      ImGui.separator();
      ImGui.text(`Player: ${escImGui(player.playerName || player.name || '?')}`);
      ImGui.textWrapped(
        escImGui(
          `World: ${(player.worldX || 0).toFixed(0)}, ${(player.worldY || 0).toFixed(0)}, ${(player.worldZ || 0).toFixed(0)}  (Terrain H: ${(player.terrainHeight || 0).toFixed(0)})`
        )
      );
      ImGui.text(
        `HP: ${player.healthCurrent ?? 0}/${player.healthMax ?? 0} | ES: ${player.esCurrent ?? 0}/${player.esMax ?? 0}`
      );
    } else {
      ImGui.textColored(PALETTE.crimson, 'No local player in world.');
    }
  });
}

function resetEspDefaults() {
  currentSettings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  _groundItemLabelCache.clear();
  _groundItemLabelMisses.clear();
  includeFilterBuffer = '';
  excludeFilterBuffer = '';
  invalidateParsedFilterCaches();
  _settingsDirty = false;
  try {
    Settings.setMultiple(PLUGIN_NAME, currentSettings);
  } catch (e) {
    console.warn('[ESP] Reset defaults save failed:', e?.message || e);
  }
}

function drawSettingsUI() {
  flushEspSettingsIfIdle(false);

  const initPos = clampWindowToViewport(ImGui, { x: 14, y: 120 }, { x: 880, y: 690 }, 8);
  setStandaloneWindowHints(ImGui, {
    size: { x: 880, y: 690 },
    pos: initPos,
    cond: ImGui.Cond?.FirstUseEver ?? 4,
  });

  withTheme(ImGui, () => {
    withWindow(ImGui, 'ESP Visual Studio##ESPSettings', null, ImGui.WindowFlags?.None ?? 0, () => {
      const embedded = isEmbeddedWindowMode();
      if (!embedded) {
        gradientHeaderBar(ImGui, 'ESP Visual Studio', {
          tone: currentSettings.enabled ? 'gold' : 'muted',
          badge: currentSettings.enabled ? `${debugStats.drawn} DRAWN` : 'DISABLED',
          badgeTone: currentSettings.enabled ? 'ok' : 'warn',
        });
      }

      const activeChans = CATEGORY_KEYS.filter((c) => getCategorySettings(c).enabled).length;
      uiKpiStrip(
        ImGui,
        'esp_hdr_kpi',
        [
          {
            label: 'Drawn',
            value: `${debugStats.drawn}`,
            sub: `/${debugStats.total} seen`,
            tone: 'emerald',
            icon: 'star',
          },
          {
            label: 'Budget',
            value: `${(debugStats.lastRenderMs || 0).toFixed(2)}ms`,
            tone: debugStats.lastRenderMs <= 2.5 ? 'cyan' : 'amber',
            icon: 'waystone',
          },
          {
            label: 'Channels',
            value: `${activeChans}/16`,
            sub: `${currentSettings.minDistance || 0}-${currentSettings.maxDistance}u`,
            tone: 'gold',
            icon: 'boss',
          },
          { label: 'Radar Pins', value: `${_outOfBubbleCache.size}`, sub: 'TAB map', tone: 'violet', icon: 'citadel' },
        ],
        { width: getEffectiveAvailWidth(ImGui, 820) }
      );

      ImGui.spacing();

      const hdrAvailW = getEffectiveAvailWidth(ImGui, 820);
      const showInnerMaster = !embedded || !currentSettings.enabled;
      if (showInnerMaster) {
        const espEnabledMv = getCachedMV(ImGui, 'esp_master_en', !!currentSettings.enabled);
        if (uiToggle(ImGui, 'ESP Enabled##esp_master', espEnabledMv, { tone: 'emerald' })) {
          saveSetting('enabled', !!espEnabledMv.value);
        }
      }
      if (!embedded) {
        if (showInnerMaster) ImGui.sameLine(0, 10);
        uiExpertToggle(ImGui, 'esp_mode_sw');
      }
      if (showInnerMaster && hdrAvailW >= 580) ImGui.sameLine(0, 10);
      else if (showInnerMaster && embedded && hdrAvailW >= 320) ImGui.sameLine(0, 10);
      if (uiConfirmButton(ImGui, 'Reset Defaults##esp_rst', { variant: 'danger', width: 118, height: 22 })) {
        resetEspDefaults();
      }
      if (!embedded && typeof Plugins !== 'undefined' && typeof Plugins.dock === 'function') {
        ImGui.sameLine(0, 8);
        const docked = typeof Plugins.isDocked === 'function' && Plugins.isDocked(PLUGIN_NAME);
        if (dockButton(ImGui, docked ? 'Undock' : 'Dock', docked, 68, 22)) {
          try {
            if (docked && typeof Plugins.undock === 'function') Plugins.undock(PLUGIN_NAME);
            else Plugins.dock(PLUGIN_NAME);
          } catch (e) {
            console.warn('[ESP] Dock toggle failed:', e?.message || e);
          }
        }
      }

      const pickedPreset = uiPresetStrip(
        ImGui,
        'esp_vis_presets',
        ESP_VISUAL_PRESETS,
        currentSettings.activeVisualPreset || '',
        {
          label: 'Visual Presets',
          width: getEffectiveAvailWidth(ImGui, 820),
        }
      );
      if (pickedPreset) applyEspVisualPreset(pickedPreset);

      gradientDivider(ImGui, { tone: 'gold', spacingY: 4 });

      const espViews = [
        { section: 'Visuals', label: 'Entities & Filters', badge: `${debugStats.filtered}`, tone: 'cyan' },
        { section: 'Visuals', label: 'HealthBars & Local', tone: 'crimson' },
        { section: 'World', label: 'Radar & Geometry', tone: 'gold' },
        {
          section: 'Telemetry',
          label: 'Performance',
          badge: `${(debugStats.lastRenderMs || 0).toFixed(1)}ms`,
          tone: 'emerald',
        },
      ];
      const espTabMv = getPersistentMV(ImGui, 'esp_sb_tab_idx', 0);
      sidebarNav(
        ImGui,
        'esp_sb',
        espViews,
        espTabMv,
        (_item, idx) => {
          if (idx === 3) {
            drawEspPerformanceTab();
            return;
          }
          const espBodyW = getEffectiveAvailWidth(ImGui, 640);
          if (embedded && espBodyW < 620) {
            withAccordion(
              ImGui,
              'esp_narrow_preview_acc',
              'Live ESP Preview',
              { defaultOpen: false, tone: 'cyan' },
              () => {
                drawLiveEspPreviewCard('esp_sticky_preview');
              }
            );
            ImGui.spacing();
            if (idx === 0) drawEspEntitiesAndFiltersTab();
            else if (idx === 1) drawEspHealthBarsTab();
            else drawEspGroundAndSekhemaTab();
          } else {
            uiTwoColumn(
              ImGui,
              'esp_master_detail',
              () => {
                if (idx === 0) drawEspEntitiesAndFiltersTab();
                else if (idx === 1) drawEspHealthBarsTab();
                else drawEspGroundAndSekhemaTab();
              },
              () => {
                drawLiveEspPreviewCard('esp_sticky_preview');
              },
              { ratio: 0.6, minSplitW: 620, gap: 10 }
            );
          }
        },
        { sidebarWidth: 172, tone: 'gold', title: 'ESP VISUAL STUDIO' }
      );
    });
  });
}

function onDraw() {
  loadSettings();
  drawESP();
}

function onDrawUI() {
  if (typeof Plugins !== 'undefined' && typeof Plugins.isUiVisible === 'function' && !Plugins.isUiVisible()) {
    return;
  }
  loadSettings();
  drawSettingsUI();
  const isPreviewOff = isEmbeddedWindowMode() && hasSuiteModule(PLUGIN_NAME) && !isSuiteModuleEnabled(PLUGIN_NAME);
  if (isPreviewOff && _settingsDirty) {
    const anyActive =
      typeof ImGui !== 'undefined' && typeof ImGui?.isAnyItemActive === 'function' ? ImGui.isAnyItemActive() : false;
    if (!anyActive) {
      flushEspSettingsIfIdle(true);
    }
  }
}

export const espPlugin = {
  onDraw,
  onDrawUI,
  onDisable() {
    _frameHasMouse = false;
    _frameHasMatrix = false;
    _frameNowSec = 0;
    _frameNowMs = 0;
    clearEspAreaCaches();
    flushEspSettingsIfIdle(true);
  },
};

console.log('[ESP] Runic Visual Studio v5 loaded');
