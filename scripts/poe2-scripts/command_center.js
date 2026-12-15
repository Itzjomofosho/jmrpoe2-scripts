import { POE2Cache, poe2 } from './poe2_cache.js';
import { Settings } from './Settings.js';
import { PerfProfiler } from './core/perf_profiler.js';
import { SessionLedger, formatSessionDuration } from './core/session_ledger.js';
import { getLastWipeReport, getZoneWipeCount, clearZoneWipeCount } from './core/wipe_forensics.js';
import {
  isUserPtr,
  isInGameMemorySafe,
  readAreaMapMods,
  readAreaLevel,
  runOffsetHealthAudit,
  formatOffsetHealthReport,
} from './core/offsets.js';
import { isNonMapArea } from './generated/world_areas_db.js';
import { lookupBuffInfo, getBuffDisplayName, searchBuffCatalog } from './generated/poe2_buff_catalog.js';
import { getOrbWalkerTelemetry } from './core/orb_walker.js';
import { getGcHookState } from './core/gc_hook.js';
import { statusOf as runStatusOf, requestStop as requestActivityStop } from './core/session/activity_runs.js';
import { listDiagThrottles } from './core/diag_throttle.js';
import { getRotationStepReasons } from './rotation_builder.js';
import { setPickitQolSetting, getPickitQolSetting } from './pickit.js';
import { encodeSuitePreset, decodeSuitePreset } from './core/preset_codec.js';
import { cycleObjectiveTarget, resetObjectiveTarget } from './esp.js';
import { stopMovement } from './movement.js';
import { buildStopActionPacket, sendPacketSafe } from './core/packets.js';
import {
  setUnifiedBoxModeEnabled,
  setUnifiedMenuHostActive,
  getEmbeddedPluginUI,
  runEmbeddedPluginUI,
  listSuiteModules,
  hasSuiteModule,
  getSuiteRevision,
  isSuiteModuleEnabled,
  setSuiteModuleEnabled,
  setSuiteModulesEnabledBatch,
  recordSuiteModuleError,
  getSuiteModuleErrorCount,
  getSuiteModuleHealth,
  clearSuiteModuleError,
  listSuiteModuleErrors,
  clearAllSuiteModuleErrors,
  getSuiteModuleInfo,
  isSuiteHostStarted,
  setSquareDrawerNavigator,
  onSessionReset,
  isOutOfMemoryError,
  signalSuiteOom,
  reEnableSuiteModule,
  registerMemoryPressureClearer,
} from './core/unified_menu_host.js';
import {
  NAV_V2_FLAG_NAMES,
  NAV_V2_DEFAULT_OFF,
  NAV_V2_SETTINGS_PLUGIN,
  navV2Enabled,
  invalidateNavV2FlagCache,
} from './core/nav/flags.js';
import {
  DEFAULT_WEAKAURA_CONFIG,
  CUSTOM_RULE_TYPES,
  RULE_TYPE_META,
  getRuleTypeLabel,
  formatRuleSummary,
  DEFAULT_CUSTOM_RULES,
  createCustomRule,
  renderWeakAuraHud,
  renderWeakAuraPreview,
  computeXpLevelProgress,
  copyLiveBuffsToClipboard,
} from './core/weakaura_hud.js';
import {
  PALETTE,
  THEME_PRESETS,
  setThemePreset,
  getThemePreset,
  listThemePresets,
  escImGui,
  rawDrawText,
  colorToU32,
  getCachedMV,
  getPersistentMV,
  getEffectiveAvailWidth,
  clampWindowToViewport,
  reserveHudSlot,
  resetHudBarPosition,
  withTheme,
  withWindow,
  withChild,
  withTable,
  withCard,
  withAccordion,
  withCombo,
  infoCard,
  gradientHeaderBar,
  gradientDivider,
  sectionHeader,
  sidebarNav,
  segmentedTabs,
  dockButton,
  uiButton,
  uiConfirmButton,
  uiToggle,
  uiSliderFloat,
  uiSliderInt,
  uiSlider2D,
  uiBadge,
  uiArcGauge,
  uiSearchBox,
  uiTextInput,
  uiSparkline,
  uiFlameGraph,
  uiHudBar,
  uiCommandPalette,
  uiKpiStrip,
  uiPresetStrip,
  uiChipGroup,
  uiSortableTableHeader,
  uiStackedBar,
  uiEmptyState,
  uiExpertToggle,
  uiHelpMarker,
  uiTwoColumn,
  uiTooltip,
  uiWrappedText,
  isExpertMode,
  pushToast,
  getRecentToasts,
  renderToastStack,
  clearToasts,
  safeDummy,
} from './core/imgui_theme.js';

const _RX_H0 =
  /Orb|Mirror|Exalt|Divine|Chaos|Regal|Vaal|Alchemy|Annul|Chance|Omen|Shard|Scroll|Bauble|Scrap|Whetstone|Etcher|Prism|Transmutation|Augmentation|Artifact|Coinage/i;
const _RX_H1 = /Waystone|Tablet|Logbook|Barya|Djinn|Simulacrum|Breachstone|Ultimatum/i;
const _RX_H2 = /Soul Core|Rune|Idol|Essence|Catalyst|Distilled|Emotion|Liquid|Gem|Jewel|Jawbone|Collarbone|\bRib\b/i;
const _RX_H3 = /Splinter|Fragment|Key|Invitation|Audience|Crisis|Relic|Limb/i;
const _RX_H4 = /\s+/;

export const PLUGIN_NAME = 'command_center';

const AUTOMATION_PLUGINS = [
  'mapper',
  'quest_automator',
  'pickit',
  'entity_actions',
  'opener',
  'stash_sorter',
  'sekhema_helper',
  'chaos_trial_helper',
  'party_follower',
];
const QUICK_DECK_PLUGINS = [
  'mapper',
  'quest_automator',
  'esp',
  'chicken',
  'pickit',
  'opener',
  'entity_actions',
  'hover_inspector',
  'portal_taker',
];

const PLUGIN_CATALOG = Object.freeze({
  command_center: {
    title: 'Runic Command Center',
    category: 'Overlays & Intel',
    desc: 'Unified Runic cockpit, click-through telemetry HUD bar, presets, WeakAura studio & Ctrl+K palette.',
  },
  hover_inspector: {
    title: 'Hover Item Inspector',
    category: 'Overlays & Intel',
    desc: 'Click-through hover card: live Chaos/Exalt/Div EV, 3+3 affix pips, UnID Unique disambig, Waystone VETO & Craft Advisor.',
  },
  mapper: {
    title: 'Endgame Auto-Mapper',
    category: 'Automation',
    desc: 'Autonomous waystone runner, Octile A* fog explorer, boss arena & league mechanic solver.',
  },
  quest_automator: {
    title: 'Campaign Quest Automator',
    category: 'Automation',
    desc: 'End-to-end Acts 1-6 campaign bot: QuestFlags sync, NPC dialogue & rewards, bosses, Caravan/Waypoint travel & permanent books.',
  },
  sekhema_helper: {
    title: 'Sekhema Trial Helper',
    category: 'Automation',
    desc: 'Trial of the Sekhemas DAG path planner, Honour guard, Death Crystal 2-Opt & Vault solver.',
  },
  chaos_trial_helper: {
    title: 'Trial of Chaos Helper',
    category: 'Automation',
    desc: 'Ultimatum / Trial of Chaos Ruin 0..7 tracker, Trialmaster risk scorer & room solver.',
  },
  runecraft_helper: {
    title: 'Runecraft & Augment Studio',
    category: 'Overlays & Intel',
    desc: 'Live Runeshape Combinations Exalt/Div pricer & searchable 318 PoE2 1.0 socketable augment catalog.',
  },
  party_follower: {
    title: 'Party Follower & Aurabot',
    category: 'Automation',
    desc: 'Follow party leader with safe pacing, stop deadzone, auto-portal follow & aurabot buff upkeep.',
  },
  opener: {
    title: 'Chest & Door Opener',
    category: 'Automation',
    desc: 'Proximity chest, shrine, door & lever opener with Sekhema trap/curse safety vetoes.',
  },
  portal_taker: {
    title: 'Portal Taker',
    category: 'Automation',
    desc: 'Quick town/hideout portal interaction helper and transition assistant.',
  },
  chicken: {
    title: 'Chicken & Survival Guard',
    category: 'Combat & Survival',
    desc: 'Auto-flasks, EHP emergency disconnect/exit triggers & death wipe forensics ring buffer.',
  },
  entity_actions: {
    title: 'Entity Actions, Orb Walker & Combat',
    category: 'Combat & Survival',
    desc: 'Cursor Orb Walker with deadzone ring, Rotation Builder, target prioritization & Auto-Dodge.',
  },
  pickit: {
    title: 'Pickit Loot Engine',
    category: 'Loot & Stash',
    desc: 'Smart loot filter, market chaos EV evaluator & movement-locked ground item pickup.',
  },
  stash_sorter: {
    title: 'Stash Sorter & Dumper',
    category: 'Loot & Stash',
    desc: 'Automated inventory-to-stash affinity sorting and grid organizer.',
  },
  inventory_viewer: {
    title: 'Inventory & Equipment Inspector',
    category: 'Loot & Stash',
    desc: 'Live grid viewer for player inventory, equipped gear, flasks & rolled item mods.',
  },
  esp: {
    title: 'ESP Visual Studio',
    category: 'Overlays & Intel',
    desc: '16-category 2D/3D world overlay, culling-strike health bars, snaplines, Wisps & Conqueror pins.',
  },
  map_content: {
    title: 'Map Content & Preload Intel',
    category: 'Overlays & Intel',
    desc: 'LoadedFiles PreloadAlert scanner, map objective tracker & pinnacle boss telegraph catalog.',
  },
  atlas_explorer: {
    title: 'Atlas Explorer & Planner',
    category: 'Overlays & Intel',
    desc: 'Endgame Atlas graph scanner, Citadel locator, layout tier ratings & node selector.',
  },
  passive_tree_planner: {
    title: 'Passive & Atlas Tree Planner',
    category: 'Overlays & Intel',
    desc: 'PoE2 1.0 PoB2 skill tree URL decoder, allocation checklist & 1,777-node Character/Atlas browser.',
  },
  buff_viewer: {
    title: 'Buff & Stat Inspector',
    category: 'Overlays & Intel',
    desc: 'Real-time active buffs, debuffs, flask uptime & character stat monitor.',
  },
  entity_explorer: {
    title: 'Entity Explorer',
    category: 'Dev & Community',
    desc: 'Live world entity table, LoS/LoF raycast inspector, component & item stat browser.',
  },
  bindings_test: {
    title: 'Bindings & UI Tree Diagnostic',
    category: 'Dev & Community',
    desc: 'Core 1.0.0.2.8 pointer/offset verifier, quest marker & TGT inspector, live UI tree finder.',
  },
  action_test: {
    title: 'Action Hook & Packet Harness',
    category: 'Dev & Community',
    desc: 'C2S packet smoke tester, live packet capture browser & isometric movement pad.',
  },
});

const ACTIVITY_PRESETS = Object.freeze([
  Object.freeze({
    id: 'speed_mapping',
    label: 'Speed Mapping',
    tone: 'gold',
    icon: 'waystone',
    desc: 'Auto-mapper, Pickit, Opener, Combat, Chicken, ESP, Hover Inspector & Map Intel.',
    enable: [
      'command_center',
      'mapper',
      'pickit',
      'chicken',
      'entity_actions',
      'opener',
      'esp',
      'hover_inspector',
      'map_content',
    ],
    disable: ['quest_automator', 'sekhema_helper', 'chaos_trial_helper', 'party_follower'],
  }),
  Object.freeze({
    id: 'bossing',
    label: 'Bossing',
    tone: 'crimson',
    icon: 'boss',
    desc: 'Combat, Chicken survival, ESP boss HUD, Buff Viewer & Hover Inspector (mapper OFF).',
    enable: ['command_center', 'chicken', 'entity_actions', 'esp', 'buff_viewer', 'hover_inspector'],
    disable: ['mapper', 'quest_automator', 'opener', 'sekhema_helper', 'chaos_trial_helper', 'party_follower'],
  }),
  Object.freeze({
    id: 'sekhema',
    label: 'Sekhema Trial',
    tone: 'amber',
    icon: 'sekhema',
    desc: 'Sekhema Route & Honour planner, Chicken, Combat, ESP & Hover Inspector.',
    enable: ['command_center', 'sekhema_helper', 'chicken', 'entity_actions', 'esp', 'hover_inspector'],
    disable: ['mapper', 'quest_automator', 'chaos_trial_helper', 'party_follower'],
  }),
  Object.freeze({
    id: 'chaos_trial',
    label: 'Trial of Chaos',
    tone: 'violet',
    icon: 'ritual',
    desc: 'Chaos Trial Ruin tracker, Chicken, Combat, ESP & Hover Inspector.',
    enable: ['command_center', 'chaos_trial_helper', 'chicken', 'entity_actions', 'esp', 'hover_inspector'],
    disable: ['mapper', 'quest_automator', 'sekhema_helper', 'party_follower'],
  }),
  Object.freeze({
    id: 'auto_campaign',
    label: 'Auto Campaign',
    tone: 'gold',
    icon: 'star',
    desc: 'Full end-to-end Acts 1-6 quest automation with QuestTracker, Combat, Pickit, Opener, Chicken & ESP.',
    enable: [
      'command_center',
      'quest_automator',
      'QuestTracker',
      'entity_actions',
      'chicken',
      'opener',
      'pickit',
      'esp',
      'hover_inspector',
    ],
    disable: ['mapper', 'sekhema_helper', 'chaos_trial_helper', 'party_follower'],
  }),
  Object.freeze({
    id: 'campaign',
    label: 'Campaign',
    tone: 'emerald',
    icon: 'portal',
    desc: 'Manual clearing with QuestTracker, Opener, Pickit, Chicken, ESP & Hover Inspector.',
    enable: ['command_center', 'QuestTracker', 'chicken', 'opener', 'pickit', 'esp', 'hover_inspector'],
    disable: ['mapper', 'quest_automator', 'sekhema_helper', 'chaos_trial_helper', 'party_follower'],
  }),
  Object.freeze({
    id: 'orb_walk_combat',
    label: 'Orb-Walk',
    tone: 'emerald',
    icon: 'star',
    desc: 'Cursor Orb Walker + Rotation + Auto-Dodge, Chicken, ESP, Hover Inspector & Runecraft Studio.',
    enable: ['command_center', 'entity_actions', 'chicken', 'esp', 'hover_inspector', 'pickit', 'runecraft_helper'],
    disable: ['mapper', 'quest_automator', 'party_follower', 'sekhema_helper', 'chaos_trial_helper'],
  }),
  Object.freeze({
    id: 'party_aurabot',
    label: 'Party Follow',
    tone: 'cyan',
    icon: 'portal',
    desc: 'Party Follower & Aurabot with Chicken safety, ESP & Buff Viewer (solo mapper OFF).',
    enable: ['command_center', 'party_follower', 'chicken', 'esp', 'buff_viewer'],
    disable: ['mapper', 'quest_automator', 'opener', 'sekhema_helper', 'chaos_trial_helper'],
  }),
  Object.freeze({
    id: 'clean_manual',
    label: 'Clean Manual',
    tone: 'cyan',
    icon: 'star',
    desc: 'All automation OFF; keeps HUD, ESP, Hover Inspector & Chicken safety active.',
    enable: ['command_center', 'chicken', 'esp', 'hover_inspector'],
    disable: [
      'mapper',
      'quest_automator',
      'pickit',
      'entity_actions',
      'opener',
      'sekhema_helper',
      'chaos_trial_helper',
      'party_follower',
      'stash_sorter',
    ],
  }),
]);

const PM_FILTER_CHIPS = Object.freeze([
  { id: 'all', label: 'All' },
  { id: 'live', label: 'Live', tone: 'emerald' },
  { id: 'Automation', label: 'Auto', tone: 'gold' },
  { id: 'Combat & Survival', label: 'Combat', tone: 'crimson' },
  { id: 'Loot & Stash', label: 'Loot', tone: 'emerald' },
  { id: 'Overlays & Intel', label: 'Overlays', tone: 'cyan' },
  { id: 'Dev & Community', label: 'Dev', tone: 'violet' },
]);

const BUFF_PICKER_CAT_CHIPS = Object.freeze([
  { id: 'all', label: 'All' },
  { id: 'Buff', label: 'Buff', tone: 'emerald' },
  { id: 'Debuff', label: 'Debuff', tone: 'crimson' },
  { id: 'Flask', label: 'Flask', tone: 'gold' },
  { id: 'Charm', label: 'Charm', tone: 'amber' },
  { id: 'Hex', label: 'Hex', tone: 'violet' },
  { id: 'Shrine', label: 'Shrine', tone: 'cyan' },
  { id: 'Herald', label: 'Herald', tone: 'info' },
  { id: 'Charge', label: 'Charge', tone: 'gold' },
]);

const BUFF_CAT_TONES = Object.freeze({
  Buff: 'emerald',
  Debuff: 'crimson',
  Flask: 'gold',
  Charm: 'amber',
  Hex: 'violet',
  Shrine: 'cyan',
  Herald: 'info',
  Mark: 'amber',
  Charge: 'gold',
  Active: 'cyan',
  Aspect: 'violet',
  Link: 'info',
  Stolen: 'gold',
});

const THEME_SHORT_TAGS = Object.freeze({
  runic_obsidian: 'OBSIDIAN',
  vaal_bloodstone: 'BLOODSTONE',
  aether_breach: 'AETHER',
  verdant_abyss: 'ABYSS',
});

const DEFAULT_SETTINGS = Object.freeze({
  unifiedSquareBox: true,
  squareActiveOnly: false,
  squareActiveModule: 'entity_actions',
  squareOpenDrawers: [],
  squarePinnedModules: [],
  themePreset: 'runic_obsidian',
  activeActivityPreset: '',
  showToastsWhenHidden: true,
  showHudBar: true,
  showMapStateStrip: true,
  hudLocked: true,
  hudCustomPos: false,
  hudX: 14,
  hudY: 14,
  hudSegFps: true,
  hudSegArea: true,
  hudSegVitals: true,
  hudSegStatus: true,
  hudSegPlugins: true,
  hudSegWealth: true,
  hudSegXp: true,
  hudSegTheme: true,
  divineRateManual: false,
  divineChaosRate: 100,
  autoSnapshotLoot: false,
  waEnabled: true,
  waHideInTown: false,
  waAnchorMode: 'fixed_screen',
  waHudScale: 1.0,
  waOffsetX: 0,
  waOffsetY: 130,
  waShowCrossbow: true,
  waShowCharges: true,
  waShowInactiveCharges: false,
  waShowWeaponSet: true,
  waShowFlasks: true,
  waShowCooldowns: true,
  waShowDeployed: true,
  waShowBuffs: true,
  waShowWard: false,
  waShowXpRate: false,
  waShowCustomRules: true,
  waGhostAlpha: 0.28,
  waWatchedCsv: DEFAULT_WEAKAURA_CONFIG.watchedBuffs.join(', '),
  waCustomRules: [],
});

let _perfViewMode = 'live';
const PERF_VIEW_TABS = [
  { id: 'live', label: 'Live Frame' },
  { id: 'spike', label: 'Worst Spike (>8ms)' },
];
const WA_ANCHOR_TABS = [
  { id: 'fixed_screen', label: 'Fixed Screen' },
  { id: 'player_world', label: 'Follow Player' },
];
const NAV_TAB_LABELS = [
  'Cockpit & Presets',
  'Wealth & Run Ledger',
  'Plugin Manager & Dock',
  'Weak-Aura HUD',
  'Theme & HUD Studio',
  'Frame Profiler',
  'Alert History',
];

const SQUARE_SHORT_LABELS = Object.freeze({
  esp: 'ESP',
  chicken: 'Chicken',
  portal_taker: 'Portal',
  entity_actions: 'Orb/Combat',
  mapper: 'Auto Mapper',
  quest_automator: 'Auto Quest',
  pickit: 'Pickit',
  opener: 'Opener',
  stash_sorter: 'Stash Sort',
  inventory_viewer: 'Bag & Regex',
  atlas_explorer: 'Atlas',
  sekhema_helper: 'Sekhema',
  chaos_trial_helper: 'Chaos Trial',
  runecraft_helper: 'Runecraft',
  hover_inspector: 'Hover Info',
  party_follower: 'Party Bot',
  passive_tree_planner: 'Skill Tree',
  map_content: 'Map Intel',
  buff_viewer: 'Buffs',
  entity_explorer: 'Entities',
  bindings_test: 'Bindings',
  action_test: 'Actions',
  QuestTracker: 'Quest GPS',
  ExamplePlugin: 'Example',
});

const SQUARE_SEARCH_ALIASES = Object.freeze({
  esp: 'overlay visual radar wisp healthbar boss pin',
  chicken: 'flask life mana escape logout survival forensics',
  portal_taker: 'town hideout tp portal chip',
  entity_actions: 'orb walker rotation dodge skill attack deadzone cursor',
  mapper: 'bot map vaal temple waystone ritual breach abyss expedition',
  quest_automator: 'campaign quest bot leveling act npc dialogue reward boss caravan waypoint',
  pickit: 'loot pickup filter currency item',
  opener: 'chest door lever strongbox shrine',
  stash_sorter: 'dump affinity tab stash',
  inventory_viewer: 'inventory net worth vendor stash regex bag',
  atlas_explorer: 'citadel biome ritual line route atlas',
  sekhema_helper: 'sanctum honour relic room boon affliction',
  chaos_trial_helper: 'ultimatum ruin trialmaster',
  runecraft_helper: 'augment rune idol soul core monolith craft',
  hover_inspector: 'tooltip price mod tier appraisal',
  party_follower: 'follower aurabot leader carry',
  passive_tree_planner: 'pob passive atlas tree skill',
  map_content: 'preload boss alert content',
  buff_viewer: 'debuff flask curse ammo buff',
  entity_explorer: 'debug memory los component entity',
  bindings_test: 'offsets diagnostic tgt quest',
  action_test: 'packet test move',
  QuestTracker: 'campaign leveling act xp reward quest',
});

const SQUARE_PLUGIN_ORDER = Object.freeze([
  'esp',
  'chicken',
  'portal_taker',
  'entity_actions',
  'mapper',
  'quest_automator',
  'pickit',
  'opener',
  'stash_sorter',
  'inventory_viewer',
  'atlas_explorer',
  'sekhema_helper',
  'chaos_trial_helper',
  'runecraft_helper',
  'hover_inspector',
  'party_follower',
  'passive_tree_planner',
  'map_content',
  'buff_viewer',
  'QuestTracker',
  'entity_explorer',
  'bindings_test',
  'action_test',
]);

const _openPluginDrawers = new Set();
const _pinnedSquareModules = new Set();
const _toolDrawers = {
  wealth: { value: false },
  weakaura: { value: false },
  theme: { value: false },
  diagnostics: { value: false },
};

function clearAllToolDrawers() {
  _toolDrawers.wealth.value = false;
  _toolDrawers.weakaura.value = false;
  _toolDrawers.theme.value = false;
  _toolDrawers.diagnostics.value = false;
}
const MAX_PERSISTED_SQUARE_DRAWERS = 6;
const MAX_PINNED_SQUARE_MODULES = 8;
let _lastSyncedNavIdx = 0;
let _squareActiveOnly = false;
let _activeSquareModule = 'entity_actions';
let _activeSquareTool = '';

const SQUARE_RAIL_GROUPS = Object.freeze([
  {
    id: 'combat',
    label: 'COMBAT & CORE',
    items: ['entity_actions', 'esp', 'chicken', 'mapper', 'portal_taker'],
  },
  {
    id: 'loot',
    label: 'LOOT & ECONOMY',
    items: ['pickit', 'opener', 'hover_inspector', 'inventory_viewer', 'stash_sorter', 'atlas_explorer'],
  },
  {
    id: 'trials',
    label: 'CAMPAIGN & TRIALS',
    items: [
      'quest_automator',
      'QuestTracker',
      'sekhema_helper',
      'chaos_trial_helper',
      'runecraft_helper',
      'party_follower',
      'passive_tree_planner',
    ],
  },
  {
    id: 'util',
    label: 'INTEL & DEV',
    items: ['buff_viewer', 'map_content', 'entity_explorer', 'action_test', 'bindings_test'],
  },
]);

const DEV_ONLY_RAIL_MODULES = new Set([
  'entity_explorer',
  'action_test',
  'bindings_test',
  'ExamplePlugin',
  'example_community',
]);

const SQUARE_BUILTIN_TOOLS = Object.freeze([
  {
    id: 'wealth',
    btnId: 'sq_qt_wealth',
    label: 'Wealth & Profit',
    tone: 'gold',
    keywords: 'wealth profit ledger map divine chaos session bag snapshot loot',
  },
  {
    id: 'weakaura',
    btnId: 'sq_qt_wa',
    label: 'WeakAuras HUD',
    tone: 'emerald',
    keywords: 'weakaura weak aura hud buff cooldown flask charge watcher',
  },
  {
    id: 'theme',
    btnId: 'sq_qt_theme',
    label: 'Themes & HUD',
    tone: 'cyan',
    keywords: 'theme color appearance obsidian bloodstone aether abyss hud bar strip',
  },
  {
    id: 'session',
    btnId: 'sq_qt_session',
    label: 'Session & Loot',
    tone: 'emerald',
    keywords: 'session guard relog exit breaker idle watchdog pacing daily log loot tier leash price floor',
  },
  {
    id: 'diagnostics',
    btnId: 'sq_qt_diag',
    label: 'Perf & Alerts',
    tone: 'amber',
    keywords: 'alerts wipe forensics death killer profiler fps spike frame offset health',
  },
]);

function persistSquareOpenDrawers() {
  const list = Array.from(_openPluginDrawers).reverse().slice(0, MAX_PERSISTED_SQUARE_DRAWERS);
  persistSetting('squareOpenDrawers', list);
}

function persistSquarePinnedModules() {
  const list = Array.from(_pinnedSquareModules).slice(0, MAX_PINNED_SQUARE_MODULES);
  persistSetting('squarePinnedModules', list);
}

export function getPinnedSquareModules() {
  return Array.from(_pinnedSquareModules);
}

export function isSquareModulePinned(pluginName) {
  return _pinnedSquareModules.has(String(pluginName || '').trim());
}

export function pinSquareModule(pluginName) {
  const key = String(pluginName || '').trim();
  if (!key || key === PLUGIN_NAME || key === 'toast_hud') return false;
  if (_pinnedSquareModules.has(key)) return true;
  if (_pinnedSquareModules.size >= MAX_PINNED_SQUARE_MODULES) {
    const oldest = _pinnedSquareModules.values().next().value;
    if (oldest) _pinnedSquareModules.delete(oldest);
  }
  _pinnedSquareModules.add(key);
  persistSquarePinnedModules();
  return true;
}

export function unpinSquareModule(pluginName) {
  const key = String(pluginName || '').trim();
  const removed = _pinnedSquareModules.delete(key);
  if (removed) persistSquarePinnedModules();
  return removed;
}

export function togglePinnedSquareModule(pluginName) {
  const key = String(pluginName || '').trim();
  if (!key || key === PLUGIN_NAME || key === 'toast_hud') return false;
  if (_pinnedSquareModules.has(key)) {
    _pinnedSquareModules.delete(key);
    persistSquarePinnedModules();
    return false;
  }
  return pinSquareModule(key);
}

export function getActiveSquareModule() {
  return _activeSquareModule;
}

export function selectSquareModule(pluginName) {
  const key = String(pluginName || '').trim();
  if (!key || key === PLUGIN_NAME || key === 'toast_hud') return false;
  _activeSquareModule = key;
  _activeSquareTool = '';
  persistSetting('squareActiveModule', key);
  return true;
}

export function getSquareActiveOnlyFilter() {
  return _squareActiveOnly;
}

export function setSquareActiveOnlyFilter(enabled) {
  _squareActiveOnly = Boolean(enabled);
  persistSetting('squareActiveOnly', _squareActiveOnly);
  return _squareActiveOnly;
}

export function openPluginDrawer(pluginName, opts = null) {
  const key = String(pluginName || '').trim();
  if (!key || key === PLUGIN_NAME || key === 'toast_hud') return false;
  const doPersist = !opts || opts.persist !== false;
  _activeSquareModule = key;
  _activeSquareTool = '';
  clearAllToolDrawers();
  _openPluginDrawers.delete(key);
  _openPluginDrawers.add(key);
  if (doPersist) {
    persistSetting('squareActiveModule', key);
    persistSquareOpenDrawers();
  }
  return true;
}

setSquareDrawerNavigator((moduleName, opts = null) => {
  const key = String(moduleName || '').trim();
  if (!key) return false;
  if (opts && opts.autoEnable && !isModuleEnabled(key)) {
    setModuleEnabled(key, true);
  }
  if (opts && Number.isInteger(opts.eaTab) && typeof ImGui !== 'undefined' && ImGui) {
    const eaTabMv = getPersistentMV(ImGui, 'ea_tab', 0);
    eaTabMv.value = opts.eaTab;
  }
  return openPluginDrawer(key);
});

export function closePluginDrawer(pluginName) {
  const removed = _openPluginDrawers.delete(String(pluginName || '').trim());
  if (removed) persistSquareOpenDrawers();
  return removed;
}

export function togglePluginDrawer(pluginName) {
  const key = String(pluginName || '').trim();
  if (!key || key === PLUGIN_NAME || key === 'toast_hud') return false;
  if (_openPluginDrawers.has(key)) {
    _openPluginDrawers.delete(key);
    persistSquareOpenDrawers();
    return false;
  }
  _activeSquareModule = key;
  _activeSquareTool = '';
  clearAllToolDrawers();
  persistSetting('squareActiveModule', key);
  _openPluginDrawers.add(key);
  persistSquareOpenDrawers();
  return true;
}

export function getOpenPluginDrawers() {
  return Array.from(_openPluginDrawers).reverse();
}

export function setUnifiedSquareBoxMode(enabled) {
  const next = Boolean(enabled);
  persistSetting('unifiedSquareBox', next);
  setUnifiedBoxModeEnabled(next);
  return next;
}

let cfg = { ...DEFAULT_SETTINGS, waCustomRules: [] };
let _loadedForPlayer = null;
let _lastCcSettingsRev = -1;
const _hudPosState = { x: Number(DEFAULT_SETTINGS.hudX), y: Number(DEFAULT_SETTINGS.hudY) };
let _hudPosDirty = false;
let _hudForceRelocate = false;
let _lastAutoHudX = -1;
let _lastAutoHudY = -1;
let _wasHudLocked = true;
let _pluginSearchQuery = '';
let _pluginCatFilter = 'all';
let _ledgerSearchQuery = '';
let _ratioCalcAmount = '1';
let _spreadBuyInput = '100';
let _spreadSellInput = '108';
let _buffPickerQuery = '';
let _buffPickerCat = 'all';
let _ledgerAreaUnsub = null;
let _lastBagSnapshotAt = 0;
let _lastXpSampleAt = 0;
let _offsetHealthAudit = null;
let _autoOffsetAuditDone = false;
let _ccPmMemo = null;

const _pmSortState = { colIdx: 1, colId: 'title', asc: true };
const _dropsSortState = { colIdx: 2, colId: 'chaosEv', asc: false };
const _runsSortState = { colIdx: 2, colId: 'chaosEv', asc: false };
const _perfSortState = { colIdx: 2, colId: 'p95Ms', asc: false };

let _newRuleLabel = 'ALERT';
let _newRuleTypeIdx = 0;
let _newRuleTarget = '';
let _newRuleThreshold = 40;
let _newRuleToneIdx = 0;
let _newRuleWarn = false;
let _newRuleShowInactive = false;
const RULE_TONE_CHOICES = ['gold', 'ok', 'warn', 'err', 'info', 'violet'];

export function getRuleEditorSpec(ruleType) {
  switch (String(ruleType || '')) {
    case 'weapon_set_is':
      return { min: 1, max: 2, defaultVal: 2, defaultWarn: false, targetPlaceholder: '' };
    case 'crossbow_low_ammo':
      return { min: 0, max: 20, defaultVal: 1, defaultWarn: true, targetPlaceholder: '' };
    case 'life_flask_low_uses':
      return { min: 0, max: 10, defaultVal: 1, defaultWarn: true, targetPlaceholder: '' };
    case 'mana_flask_low_uses':
      return { min: 0, max: 10, defaultVal: 1, defaultWarn: true, targetPlaceholder: '' };
    case 'charm_empty':
      return {
        min: 0,
        max: 5,
        defaultVal: 0,
        defaultWarn: true,
        targetPlaceholder: 'Charm filter (e.g. thawing, staunching; blank = any)',
      };
    case 'charm_low_uses':
      return {
        min: 0,
        max: 10,
        defaultVal: 1,
        defaultWarn: true,
        targetPlaceholder: 'Charm filter (e.g. thawing, staunching; blank = any)',
      };
    case 'buff_time_left_lt':
      return {
        min: 1,
        max: 30,
        defaultVal: 2,
        defaultWarn: true,
        targetPlaceholder: 'Buff ID or name (e.g. charged_staff_stack, onslaught)',
      };
    case 'deployed_below':
      return { min: 1, max: 20, defaultVal: 2, defaultWarn: true, targetPlaceholder: '' };
    case 'totem_family_below':
      return {
        min: 1,
        max: 10,
        defaultVal: 2,
        defaultWarn: true,
        targetPlaceholder: 'Totem family (e.g. ballista, ancestral, shockwave; blank = all)',
      };
    case 'ailment_or_curse_active':
      return {
        min: 0,
        max: 100,
        defaultVal: 0,
        defaultWarn: true,
        targetPlaceholder: 'Ailment/curse filter (e.g. bleed, corrupted_blood, temporal_chains; blank = any)',
      };
    case 'skill_cooldown_ready':
      return {
        min: 0,
        max: 100,
        defaultVal: 0,
        defaultWarn: false,
        targetPlaceholder: 'Skill name (e.g. Hammer, Blink, Tempest Bell)',
      };
    case 'boss_nearby':
      return { min: 10, max: 200, defaultVal: 65, defaultWarn: false, targetPlaceholder: '' };
    case 'buff_stacks_gte':
      return {
        min: 1,
        max: 50,
        defaultVal: 5,
        defaultWarn: false,
        targetPlaceholder: 'Buff ID or name (e.g. rage, frenzy_charge)',
      };
    case 'rage_gte':
      return { min: 1, max: 100, defaultVal: 20, defaultWarn: false, targetPlaceholder: '' };
    case 'player_freeze_buildup_gte':
      return { min: 10, max: 100, defaultVal: 60, defaultWarn: true, targetPlaceholder: '' };
    case 'boss_freeze_buildup_gte':
      return { min: 10, max: 100, defaultVal: 80, defaultWarn: false, targetPlaceholder: '' };
    case 'boss_primed_for_stun':
      return { min: 0, max: 100, defaultVal: 0, defaultWarn: false, targetPlaceholder: '' };
    case 'player_shapeshift_active':
      return {
        min: 0,
        max: 100,
        defaultVal: 0,
        defaultWarn: false,
        targetPlaceholder: 'Form: bear, wolf, wyvern, demon (blank = any)',
      };
    case 'buff_missing':
      return {
        min: 0,
        max: 100,
        defaultVal: 1,
        defaultWarn: true,
        targetPlaceholder: 'Buff ID or name (e.g. onslaught, arcane_surge)',
      };
    case 'buff_active':
      return {
        min: 0,
        max: 100,
        defaultVal: 1,
        defaultWarn: false,
        targetPlaceholder: 'Buff ID or name (e.g. onslaught, arcane_surge)',
      };
    case 'hp_below_pct':
    case 'es_below_pct':
    case 'mana_below_pct':
    case 'spirit_below_pct':
      return { min: 5, max: 95, defaultVal: 40, defaultWarn: true, targetPlaceholder: '' };
    default:
      return {
        min: 0,
        max: 100,
        defaultVal: 40,
        defaultWarn: false,
        targetPlaceholder: 'Buff ID or name (e.g. onslaught, arcane_surge)',
      };
  }
}

function setClipboardSafe(text) {
  try {
    if (typeof ImGui !== 'undefined' && typeof ImGui.setClipboardText === 'function') {
      ImGui.setClipboardText(String(text ?? ''));
      return true;
    }
  } catch (_) {}
  return false;
}

function drawWrappedTextColored(col, text) {
  if (typeof ImGui.textWrapped === 'function') {
    const pushCol =
      col &&
      typeof ImGui.pushStyleColor === 'function' &&
      typeof ImGui.popStyleColor === 'function' &&
      ImGui.Col?.Text !== undefined;
    if (pushCol) ImGui.pushStyleColor(ImGui.Col.Text, col);
    try {
      ImGui.textWrapped(text);
    } finally {
      if (pushCol) ImGui.popStyleColor(1);
    }
    return;
  }
  if (col) ImGui.textColored(col, text);
  else ImGui.text(text);
}

let _cachedWaCfg = null;
let _waCfgDirty = true;
let _ccWatchedMemoCsv = null;
let _ccWatchedMemoList = [];
let _ccWatchedMemoLowSet = new Set();
const _ccWatchedMemoState = { list: _ccWatchedMemoList, lowSet: _ccWatchedMemoLowSet };

function markWaCfgDirty() {
  _waCfgDirty = true;
}

function getWatchedBuffState() {
  const raw = String(cfg.waWatchedCsv || '');
  if (raw === _ccWatchedMemoCsv) return _ccWatchedMemoState;
  const list = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const lowSet = new Set();
  for (let i = 0; i < list.length; i++) lowSet.add(list[i].toLowerCase());
  _ccWatchedMemoCsv = raw;
  _ccWatchedMemoList = list;
  _ccWatchedMemoLowSet = lowSet;
  _ccWatchedMemoState.list = list;
  _ccWatchedMemoState.lowSet = lowSet;
  return _ccWatchedMemoState;
}

function getWatchedBuffList() {
  return getWatchedBuffState().list.slice();
}

function toggleWatchedBuff(buffId) {
  const id = String(buffId || '').trim();
  if (!id) return;
  const cur = getWatchedBuffList();
  const low = id.toLowerCase();
  const idx = cur.findIndex((b) => b.toLowerCase() === low);
  if (idx >= 0) cur.splice(idx, 1);
  else cur.push(id);
  persistSetting('waWatchedCsv', cur.join(', '));
}

export function shouldRenderToastsWhenHidden() {
  return cfg.showToastsWhenHidden !== false;
}

function getCachedWeakAuraCfg() {
  if (!_waCfgDirty && _cachedWaCfg) return _cachedWaCfg;
  const watched = getWatchedBuffList();
  const rawScale = Number(cfg.waHudScale);
  const hudScale = Number.isFinite(rawScale) ? Math.max(0.75, Math.min(1.5, rawScale)) : 1.0;
  const rawOffX = Number(cfg.waOffsetX);
  const rawOffY = Number(cfg.waOffsetY);
  const rawGhost = Number(cfg.waGhostAlpha);
  _cachedWaCfg = {
    enabled: !!cfg.waEnabled,
    showWhenUiHidden: true,
    hideInTownOrHideout: !!cfg.waHideInTown,
    anchorMode: cfg.waAnchorMode === 'player_world' ? 'player_world' : 'fixed_screen',
    hudScale,
    offsetX: Number.isFinite(rawOffX) ? rawOffX : 0,
    offsetY: Number.isFinite(rawOffY) ? rawOffY : 130,
    showCrossbowPips: cfg.waShowCrossbow !== false,
    showCharges: cfg.waShowCharges !== false,
    showInactiveCharges: !!cfg.waShowInactiveCharges,
    showWeaponSet: cfg.waShowWeaponSet !== false,
    showFlasks: cfg.waShowFlasks !== false,
    showCooldowns: cfg.waShowCooldowns !== false,
    showDeployed: cfg.waShowDeployed !== false,
    showBuffTimers: cfg.waShowBuffs !== false,
    showWardRegen: !!cfg.waShowWard,
    showXpRate: !!cfg.waShowXpRate,
    showCustomRules: cfg.waShowCustomRules !== false,
    showExternalCapsules: true,
    inactiveGhostAlpha: Number.isFinite(rawGhost) ? rawGhost : 0.28,
    watchedBuffs: watched,
    customRules: Array.isArray(cfg.waCustomRules) ? cfg.waCustomRules : [],
  };
  _waCfgDirty = false;
  return _cachedWaCfg;
}

let _ledgerCacheAt = 0;
let _ledgerCacheSum = null;
let _ccWealthSegMemo = { src: null, segments: [] };
let _ccDropsSortMemo = { src: null, colIdx: -1, asc: false, sorted: [] };
let _ccRunsSortMemo = { src: null, q: '', colIdx: -1, asc: false, filtered: [], sorted: [] };
let _ccPerfSortMemo = { src: null, colIdx: -1, asc: false, sorted: [] };
let _timelineSearchQuery = '';
let _timelineFilterMode = 'all';
let _ccTimelineMemo = { gen: -1, q: '', mode: '', entries: [], total: 0, uniqueCount: 0 };
const TIMELINE_FILTER_CHIPS = [
  { id: 'all', label: 'All', tone: 'gold', tooltip: 'Show all recorded timeline drops.' },
  { id: 'notable', label: 'Notable (5c+)', tone: 'emerald', tooltip: 'Show drops >= 5c EV or Uniques.' },
  { id: 'uniques', label: 'Uniques', tone: 'amber', tooltip: 'Show Unique drops only (marks first-seen Uniques).' },
];
let _squareToolExclusive = false;
let _squareOrderedRev = -1;
let _squareOrderedSrc = null;
let _squareOrderedList = [];
let _squareRailMemoKey = '';
let _squareRailMemoMatched = [];

function getCachedLedgerSummary(nowMs) {
  if (_ledgerCacheSum && nowMs >= _ledgerCacheAt && nowMs - _ledgerCacheAt < 500) {
    return _ledgerCacheSum;
  }
  _ledgerCacheAt = nowMs;
  _ledgerCacheSum = SessionLedger.getSummary(nowMs, { readonly: true });
  return _ledgerCacheSum;
}

function invalidateLedgerCache() {
  _ledgerCacheAt = 0;
}

const MAP_STATE_TTL_MS = 500;
const EMPTY_MAP_STATE = Object.freeze({
  inCombatMap: false,
  modCount: 0,
  dangerTags: Object.freeze([]),
  juiceTags: Object.freeze([]),
  areaLevel: 0,
  levelText: '',
  modCountText: '',
  juiceText: '',
  juiceTone: 'gold',
  dangerText: '',
  dangerTone: 'amber',
});
let _mapStateAt = 0;
let _mapStateCache = EMPTY_MAP_STATE;

const MAP_DANGER_STAT_TAGS = Object.freeze([
  ['map_monsters_reflect_%_elemental_damage', 1000, 'ELE REFLECT', 'crimson', 'pos'],
  ['map_monsters_reflect_%_physical_damage', 999, 'PHYS REFLECT', 'crimson', 'pos'],
  ['map_player_no_regeneration', 1007, 'NO REGEN', 'crimson', 'any'],
  ['map_players_no_regeneration_including_es', 5261, 'NO REGEN', 'crimson', 'any'],
  ['map_additional_player_maximum_resistances_%', 1014, '-MAX RES', 'crimson', 'neg'],
  ['map_monsters_penetrate_elemental_resistances_%', 8094, 'ELE PEN', 'crimson', 'pos'],
  ['map_players_cannot_gain_flask_charges', 7812, 'NO FLASKS', 'crimson', 'any'],
  ['map_monsters_cannot_be_leeched_from', 14528, 'NO LEECH', 'amber', 'any'],
  ['map_monsters_critical_strike_multiplier_+', 3138, 'CRIT', 'amber', 'pos'],
  ['map_player_has_level_X_elemental_weakness', 1005, 'ELE WEAK', 'amber', 'any'],
  ['map_elemental_weakness_curse_zones', 22893, 'ELE WEAK', 'amber', 'any'],
  ['map_player_has_level_X_temporal_chains', 1006, 'TEMP CHAINS', 'amber', 'any'],
  ['map_temporal_chains_curse_zones', 22892, 'TEMP CHAINS', 'amber', 'any'],
]);

const MAP_JUICE_STAT_TAGS = Object.freeze([
  ['map_item_drop_quantity_+%', 1043, 'IIQ', 'gold'],
  ['map_item_drop_rarity_+%', 1240, 'IIR', 'gold'],
  ['map_pack_size_+%', 1028, 'PACK', 'emerald'],
  ['expedition_explosives_radius_+%', 13234, 'EXP RAD', 'info'],
  ['expedition_detonator_wire_length_+%', 13448, 'EXP WIRE', 'info'],
]);

export function resolveMapModBadges(modsMap, resolveIdFn = null) {
  const dangerTags = [];
  const seenDanger = new Set();
  const juiceTags = [];
  if (!modsMap || typeof modsMap.get !== 'function') {
    return { dangerTags, juiceTags };
  }
  const resolver =
    typeof resolveIdFn === 'function'
      ? resolveIdFn
      : (nm, fb) => (typeof POE2Cache.resolveStatId === 'function' ? POE2Cache.resolveStatId(nm, fb) : fb);

  const lookupMod = (statName, fallbackId) => {
    const liveId = resolver(statName, fallbackId);
    let v = modsMap.get(liveId);
    if (v === undefined && liveId !== fallbackId) {
      v = modsMap.get(fallbackId);
    }
    return v;
  };

  for (let i = 0; i < MAP_DANGER_STAT_TAGS.length; i++) {
    const [statName, fallbackId, tag, tone, mode] = MAP_DANGER_STAT_TAGS[i];
    if (seenDanger.has(tag)) continue;
    const v = lookupMod(statName, fallbackId);
    if (v === undefined || v === 0) continue;
    if (mode === 'pos' && v <= 0) continue;
    if (mode === 'neg' && v >= 0) continue;
    seenDanger.add(tag);
    dangerTags.push({
      tag: statName === 'map_additional_player_maximum_resistances_%' ? `${v}% MAX RES` : tag,
      tone,
    });
  }
  for (let i = 0; i < MAP_JUICE_STAT_TAGS.length; i++) {
    const [statName, fallbackId, tag, tone] = MAP_JUICE_STAT_TAGS[i];
    const v = lookupMod(statName, fallbackId);
    if (v && v > 0) juiceTags.push({ tag: `${tag}+${v}%`, tone });
  }
  return { dangerTags, juiceTags };
}

function getSafeMainInventory() {
  if (POE2Cache.inLoadingTransition) return null;
  const rawPoe = POE2Cache.getRawPOE2?.() || poe2;
  if (!rawPoe || !isInGameMemorySafe(rawPoe) || typeof rawPoe.getInventory !== 'function') return null;
  try {
    const inv = rawPoe.getInventory(1);
    if (!inv || inv.isValid === false || !Array.isArray(inv.items)) return null;
    return inv;
  } catch (_) {
    return null;
  }
}

function getCachedMapState(nowMs) {
  if (POE2Cache.inLoadingTransition) {
    return EMPTY_MAP_STATE;
  }
  const rawPoe = POE2Cache.getRawPOE2?.() || poe2;
  if (rawPoe && !isInGameMemorySafe(rawPoe)) {
    return EMPTY_MAP_STATE;
  }
  if (nowMs >= _mapStateAt && nowMs - _mapStateAt < MAP_STATE_TTL_MS) return _mapStateCache;
  _mapStateAt = nowMs;

  const area = getSafeArea();
  const inCombatMap = !!(
    area &&
    area.isValid !== false &&
    area.isLoaded !== false &&
    (area.areaName || area.areaId) &&
    !isNonMapArea(area)
  );
  if (!inCombatMap) {
    _mapStateCache = EMPTY_MAP_STATE;
    return _mapStateCache;
  }

  let modCount = 0;
  let areaLevel = 0;
  let dangerTags = [];
  let juiceTags = [];

  if (rawPoe && isInGameMemorySafe(rawPoe)) {
    try {
      areaLevel = readAreaLevel(rawPoe);
      const mods = readAreaMapMods(rawPoe);
      modCount = mods.list.length;
      const resolved = resolveMapModBadges(mods.map);
      dangerTags = resolved.dangerTags;
      juiceTags = resolved.juiceTags;
    } catch (e) {
      if (typeof console !== 'undefined') console.warn('[command_center] map state read skipped:', e?.message || e);
    }
  }

  const tier = areaLevel >= 65 ? `T${areaLevel - 64} ` : '';
  const levelText = areaLevel > 0 ? `${tier}Lv${areaLevel}` : '';
  const modCountText = modCount > 0 ? `${modCount}` : '';
  const juiceText =
    juiceTags.length > 0
      ? juiceTags
          .slice(0, 2)
          .map((d) => d.tag)
          .join(' ')
      : '';
  const dangerText =
    dangerTags.length > 0
      ? dangerTags
          .slice(0, 3)
          .map((d) => d.tag)
          .join(' | ')
      : '';

  _mapStateCache = {
    inCombatMap: true,
    modCount,
    dangerTags,
    juiceTags,
    areaLevel,
    levelText,
    modCountText,
    juiceText,
    juiceTone: juiceTags[0]?.tone || 'gold',
    dangerText,
    dangerTone: dangerTags[0]?.tone || 'amber',
  };
  return _mapStateCache;
}

export function getMapStateSnapshot(nowMs = Date.now()) {
  _mapStateAt = 0;
  return getCachedMapState(nowMs);
}

const MAX_SPARK_SAMPLES = 60;
const _fpsRing = new Float64Array(MAX_SPARK_SAMPLES);
const _msRing = new Float64Array(MAX_SPARK_SAMPLES);
let _sparkHead = 0;
let _sparkCount = 0;
let _lastFps = 60;
let _lastFrameMs = 16.6;
const _fpsSparkView = [];
const _msSparkView = [];
let _sampleTick = 0;
const _playerNameScratch = { playerName: '' };

function _linearizeSparkRing(ring, out) {
  out.length = _sparkCount;
  const start = _sparkCount < MAX_SPARK_SAMPLES ? 0 : _sparkHead;
  for (let i = 0; i < _sparkCount; i++) {
    out[i] = ring[(start + i) % MAX_SPARK_SAMPLES];
  }
  return out;
}

const _paletteState = {
  open: false,
  query: '',
  selectedIdx: 0,
  justOpened: false,
};
let _paletteEntriesCache = [];
let _paletteEntriesAt = 0;
let _presetCodeInput = '';
let _presetCodePreview = null;
let _presetCodePreviewRaw = '';

function clearTransientCommandCenterMemos() {
  _mapStateAt = 0;
  _mapStateCache = EMPTY_MAP_STATE;
  _ledgerCacheAt = 0;
  _ledgerCacheSum = null;
  _lastBagSnapshotAt = 0;
  _lastXpSampleAt = 0;
  _hudPosDirty = false;
  _paletteEntriesAt = 0;
  _paletteEntriesCache = [];
  _squareOrderedRev = -1;
  _squareOrderedSrc = null;
  _squareOrderedList = [];
  _squareRailMemoKey = '';
  _squareRailMemoMatched = [];
  _ccWealthSegMemo = { src: null, segments: [] };
  _ccDropsSortMemo = { src: null, colIdx: -1, asc: false, sorted: [] };
  _ccRunsSortMemo = { src: null, q: '', colIdx: -1, asc: false, filtered: [], sorted: [] };
  _ccPerfSortMemo = { src: null, colIdx: -1, asc: false, sorted: [] };
  _ccTimelineMemo = { gen: -1, q: '', mode: '', entries: [], total: 0, uniqueCount: 0 };
  _ccPmMemo = null;
}

registerMemoryPressureClearer(clearTransientCommandCenterMemos);

onSessionReset(() => {
  _loadedForPlayer = null;
  _lastCcSettingsRev = -1;
  cfg = { ...DEFAULT_SETTINGS, waCustomRules: [] };
  _hudPosState.x = Number(DEFAULT_SETTINGS.hudX);
  _hudPosState.y = Number(DEFAULT_SETTINGS.hudY);
  _openPluginDrawers.clear();
  _pinnedSquareModules.clear();
  _activeSquareModule = DEFAULT_SETTINGS.squareActiveModule || 'entity_actions';
  _presetCodeInput = '';
  _presetCodePreview = null;
  _presetCodePreviewRaw = '';
  _paletteState.open = false;
  clearTransientCommandCenterMemos();
  _offsetHealthAudit = null;
  _autoOffsetAuditDone = false;
  _ccWatchedMemoCsv = null;
  _ccWatchedMemoList = [];
  _ccWatchedMemoLowSet = new Set();
  _ccWatchedMemoState.list = _ccWatchedMemoList;
  _ccWatchedMemoState.lowSet = _ccWatchedMemoLowSet;
  markWaCfgDirty();
});

const _hudSegments = [];
let _hudN = 0;
function _hudPush(seg) {
  if (_hudSegments[_hudN] !== seg) _hudSegments[_hudN] = seg;
  _hudN++;
}
function _setSegField(seg, key, v) {
  if (seg[key] !== v) seg[key] = v;
}
const _segPool = [
  { label: 'FPS', value: '60', dotTone: 'emerald', tone: 'emerald' },
  { label: 'ZONE', value: 'Hideout', tone: 'gold' },
  { label: 'HP', value: '100%', ratio: 1, tone: 'emerald' },
  { label: 'ES', value: '100%', ratio: 1, tone: 'cyan' },
  { label: 'STATE', value: 'READY', dotTone: 'info', tone: 'info' },
  { label: 'PLUGINS', value: '0/0', tone: 'cyan' },
  { label: 'THEME', value: 'OBSIDIAN', tone: 'gold' },
  { label: 'DIV/H', value: '0.0', tone: 'gold' },
  { label: 'XP', value: 'L1 0%', tone: 'violet' },
];
const _mapSegments = [];
const _mapSegPool = [
  { label: 'MAP', value: 'Lv79', dotTone: 'gold', tone: 'gold' },
  { label: 'MODS', value: '0', tone: 'amber' },
  { label: 'JUICE', value: '', tone: 'gold' },
  { label: 'HAZARD', value: '', dotTone: 'crimson', tone: 'crimson' },
];

export function resolveSettingsPlayerName(player) {
  if (!player || typeof player !== 'object') return null;
  const direct = Settings.getValidPlayerName(player);
  if (direct) return direct;
  if (typeof player.name === 'string' && player.name) {
    _playerNameScratch.playerName = player.name;
    return Settings.getValidPlayerName(_playerNameScratch) || null;
  }
  return null;
}

function getSafeLocalPlayer() {
  if (POE2Cache.inLoadingTransition) return null;
  const rawPoe = POE2Cache.getRawPOE2?.() || poe2;
  if (rawPoe && !isInGameMemorySafe(rawPoe)) return null;
  const area = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  if (area && area.isLoaded === false) return null;
  return typeof POE2Cache.getLocalPlayer === 'function' ? POE2Cache.getLocalPlayer() : null;
}

function syncSettingsIfNeeded() {
  const rev = typeof Settings.getRevision === 'function' ? Settings.getRevision(PLUGIN_NAME) : 0;
  const player = getSafeLocalPlayer();
  const pName = resolveSettingsPlayerName(player);
  if (!pName || pName === _loadedForPlayer) {
    if (rev !== _lastCcSettingsRev && typeof Settings.peek === 'function') {
      const extWaCsv = Settings.peek(PLUGIN_NAME, 'waWatchedCsv', undefined);
      if (typeof extWaCsv === 'string' && extWaCsv !== cfg.waWatchedCsv) {
        cfg.waWatchedCsv = extWaCsv;
        markWaCfgDirty();
      }
      _lastCcSettingsRev = rev;
    }
    return;
  }
  _loadedForPlayer = pName;
  _lastCcSettingsRev = rev;

  try {
    const saved = Settings.get(PLUGIN_NAME, DEFAULT_SETTINGS);
    if (saved && typeof saved === 'object') {
      cfg = {
        ...DEFAULT_SETTINGS,
        ...saved,
        waCustomRules: Array.isArray(saved.waCustomRules) ? saved.waCustomRules : [],
      };
      _hudPosState.x = Number.isFinite(Number(cfg.hudX)) ? Number(cfg.hudX) : Number(DEFAULT_SETTINGS.hudX);
      _hudPosState.y = Number.isFinite(Number(cfg.hudY)) ? Number(cfg.hudY) : Number(DEFAULT_SETTINGS.hudY);
      _hudPosDirty = false;
      _hudForceRelocate = true;
      _lastAutoHudX = -1;
      _lastAutoHudY = -1;
      if (cfg.themePreset && THEME_PRESETS[cfg.themePreset]) {
        setThemePreset(cfg.themePreset);
      }
      if (cfg.divineRateManual && Number.isFinite(Number(cfg.divineChaosRate)) && Number(cfg.divineChaosRate) > 0) {
        SessionLedger.setDivineRate(Number(cfg.divineChaosRate));
      } else if (typeof SessionLedger.resetDivineRateToMarket === 'function') {
        SessionLedger.resetDivineRateToMarket();
      }
      setUnifiedBoxModeEnabled(cfg.unifiedSquareBox !== false);
      _squareActiveOnly = Boolean(cfg.squareActiveOnly);
      if (typeof cfg.squareActiveModule === 'string' && cfg.squareActiveModule.trim()) {
        const modKey = cfg.squareActiveModule.trim();
        if (modKey !== PLUGIN_NAME && modKey !== 'toast_hud') {
          _activeSquareModule = modKey;
        }
      }
      _openPluginDrawers.clear();
      if (Array.isArray(cfg.squareOpenDrawers)) {
        const cap = Math.min(cfg.squareOpenDrawers.length, MAX_PERSISTED_SQUARE_DRAWERS);
        for (let i = cap - 1; i >= 0; i--) {
          const nm = String(cfg.squareOpenDrawers[i] || '').trim();
          if (nm && nm !== PLUGIN_NAME && nm !== 'toast_hud') {
            _openPluginDrawers.add(nm);
          }
        }
      }
      _pinnedSquareModules.clear();
      if (Array.isArray(cfg.squarePinnedModules)) {
        const pinCap = Math.min(cfg.squarePinnedModules.length, MAX_PINNED_SQUARE_MODULES);
        for (let i = 0; i < pinCap; i++) {
          const nm = String(cfg.squarePinnedModules[i] || '').trim();
          if (nm && nm !== PLUGIN_NAME && nm !== 'toast_hud') {
            _pinnedSquareModules.add(nm);
          }
        }
      }
      markWaCfgDirty();
    }
    if (typeof Settings.getRevision === 'function') {
      _lastCcSettingsRev = Settings.getRevision(PLUGIN_NAME);
    }
  } catch (e) {
    console.warn('[command_center] Failed to load character settings:', e?.message || e);
  }
}

function persistSetting(key, val) {
  cfg[key] = val;
  if (key.startsWith('wa')) markWaCfgDirty();
  try {
    Settings.set(PLUGIN_NAME, key, val);
    if (typeof Settings.getRevision === 'function') {
      _lastCcSettingsRev = Settings.getRevision(PLUGIN_NAME);
    }
  } catch (e) {
    console.warn(`[command_center] Settings.set(${key}) failed:`, e?.message || e);
  }
}

function resetHudToAutoStack() {
  const defX = Number(DEFAULT_SETTINGS.hudX);
  const defY = Number(DEFAULT_SETTINGS.hudY);
  _hudPosState.x = defX;
  _hudPosState.y = defY;
  _hudPosDirty = false;
  _hudForceRelocate = true;
  cfg.hudCustomPos = false;
  cfg.hudX = defX;
  cfg.hudY = defY;
  resetHudBarPosition('cc_main_bar', { x: defX, y: defY });
  try {
    if (typeof Settings.setMultiple === 'function') {
      Settings.setMultiple(PLUGIN_NAME, { hudCustomPos: false, hudX: defX, hudY: defY });
    } else {
      Settings.set(PLUGIN_NAME, 'hudCustomPos', false);
      Settings.set(PLUGIN_NAME, 'hudX', defX);
      Settings.set(PLUGIN_NAME, 'hudY', defY);
    }
    if (typeof Settings.getRevision === 'function') {
      _lastCcSettingsRev = Settings.getRevision(PLUGIN_NAME);
    }
  } catch (e) {
    console.warn('[command_center] HUD reset persistence failed:', e?.message || e);
  }
}

function applyThemePresetAndSave(presetId, notify = true) {
  if (!THEME_PRESETS[presetId]) return false;
  setThemePreset(presetId);
  persistSetting('themePreset', presetId);
  if (notify) {
    const preset = THEME_PRESETS[presetId];
    pushToast('Runic Theme Applied', preset ? preset.name : presetId, 'gold', 2.8);
  }
  return true;
}

function applyNavIdxToDrawers(idx, explicitJump = false) {
  clearAllToolDrawers();
  _squareToolExclusive = Boolean(explicitJump);
  if (idx === 0 && explicitJump) {
    _activeSquareTool = 'cockpit';
  } else if (idx === 1) {
    _toolDrawers.wealth.value = true;
    _activeSquareTool = 'wealth';
  } else if (idx === 2 && explicitJump) {
    _activeSquareTool = 'plugins';
  } else if (idx === 3) {
    _toolDrawers.weakaura.value = true;
    _activeSquareTool = 'weakaura';
  } else if (idx === 4) {
    _toolDrawers.theme.value = true;
    _activeSquareTool = 'theme';
  } else if (idx === 5 || idx === 6) {
    _toolDrawers.diagnostics.value = true;
    _activeSquareTool = 'diagnostics';
  } else {
    _activeSquareTool = '';
    _squareToolExclusive = false;
  }
}

function jumpToTab(tabIdx) {
  const clamped = Math.max(0, Math.min(NAV_TAB_LABELS.length - 1, tabIdx | 0));
  applyNavIdxToDrawers(clamped, true);
  _lastSyncedNavIdx = clamped;
  if (typeof ImGui === 'undefined' || !ImGui) return;
  const mv = getPersistentMV(ImGui, 'cc_sidebar_idx', 0);
  mv.value = clamped;
}

function isModuleEnabled(name) {
  return isSuiteModuleEnabled(name);
}

function setModuleEnabled(name, enabled, opts = null) {
  return setSuiteModuleEnabled(name, enabled, opts);
}

function applyActivityPreset(presetId) {
  const preset = ACTIVITY_PRESETS.find((p) => p.id === presetId);
  if (!preset) return false;

  const registered = new Set(listManageablePlugins());
  const batch = [];
  let changed = 0;

  for (let i = 0; i < preset.enable.length; i++) {
    const name = preset.enable[i];
    if (name === PLUGIN_NAME || !registered.has(name)) continue;
    if (!isModuleEnabled(name)) changed++;
    batch.push([name, true]);
  }
  for (let i = 0; i < preset.disable.length; i++) {
    const name = preset.disable[i];
    if (name === PLUGIN_NAME || !registered.has(name)) continue;
    if (isModuleEnabled(name)) changed++;
    batch.push([name, false]);
  }

  if (batch.length > 0) setSuiteModulesEnabledBatch(batch);
  if (preset.disable.includes('quest_automator') && Settings.get('quest_automator', {})?.enabled === true) {
    Settings.set('quest_automator', 'enabled', false);
  }
  if (preset.disable.includes('mapper') && Settings.get('mapper', {})?.enabled === true) {
    Settings.set('mapper', 'enabled', false);
  }
  if (preset.id === 'auto_campaign') {
    Settings.set('entity_actions', 'autoAttackEnabled', true);
    openPluginDrawer('quest_automator');
  } else if (preset.id === 'speed_mapping') {
    Settings.set('entity_actions', 'autoAttackEnabled', true);
  } else if (preset.id === 'orb_walk_combat') {
    Settings.set('entity_actions', 'orbWalkerEnabled', true);
    if (typeof ImGui !== 'undefined' && ImGui) {
      const eaTabMv = getPersistentMV(ImGui, 'ea_tab', 0);
      eaTabMv.value = 1;
    }
    openPluginDrawer('entity_actions');
  }
  persistSetting('activeActivityPreset', preset.id);
  pushToast(
    `Preset: ${preset.label}`,
    `Applied (${changed} module change${changed === 1 ? '' : 's'}).`,
    preset.tone,
    2.8
  );
  return true;
}

function getSafeArea() {
  if (POE2Cache.inLoadingTransition) return null;
  const rawPoe = POE2Cache.getRawPOE2?.() || poe2;
  if (rawPoe && !isInGameMemorySafe(rawPoe)) return null;
  try {
    if (typeof POE2Cache.getArea === 'function') {
      const a = POE2Cache.getArea();
      if (a) return a;
    }
    if (typeof POE2Cache.getAreaInfo === 'function') {
      const a = POE2Cache.getAreaInfo();
      if (a) return a;
    }
    if (rawPoe && typeof rawPoe.getAreaInfo === 'function') {
      return rawPoe.getAreaInfo() || null;
    }
  } catch (e) {
    if (typeof console !== 'undefined' && e?.message) {
    }
  }
  return null;
}

function normalizePluginNameItem(entry) {
  if (typeof entry === 'string') return entry.trim();
  if (entry && typeof entry === 'object' && typeof entry.name === 'string') return entry.name.trim();
  return '';
}

let _manageableCache = [];
let _manageableCacheRev = -1;
let _manageableCacheAt = 0;
let _manageableEnabledCount = 0;

function listManageablePlugins(forceRefresh = false) {
  const now = Date.now();
  const rev = getSuiteRevision();
  if (!forceRefresh && _manageableCacheRev === rev && now >= _manageableCacheAt && now - _manageableCacheAt < 250) {
    return _manageableCache;
  }
  const seen = new Set();
  const out = [];
  const suiteMods = listSuiteModules();
  for (let i = 0; i < suiteMods.length; i++) {
    const name = normalizePluginNameItem(suiteMods[i]);
    if (!name || name === 'toast_hud' || name === PLUGIN_NAME || seen.has(name)) continue;
    seen.add(name);
    out.push(name);
  }
  if (typeof Plugins !== 'undefined' && typeof Plugins.list === 'function') {
    try {
      const raw = Plugins.list();
      if (Array.isArray(raw)) {
        for (let i = 0; i < raw.length; i++) {
          const name = normalizePluginNameItem(raw[i]);
          if (!name || name === 'toast_hud' || name === PLUGIN_NAME || seen.has(name)) continue;
          seen.add(name);
          out.push(name);
        }
      }
    } catch (_) {}
  }
  let en = 0;
  for (let i = 0; i < out.length; i++) {
    if (isModuleEnabled(out[i])) en++;
  }
  _manageableCache = out;
  _manageableEnabledCount = en;
  _manageableCacheRev = rev;
  _manageableCacheAt = now;
  return out;
}

function getPluginMeta(name) {
  const info = getSuiteModuleInfo(name) || {};
  const catEntry = PLUGIN_CATALOG[name];
  const isCommunity = !!info.community;
  let docked = false;
  if (!hasSuiteModule(name) && typeof Plugins !== 'undefined' && typeof Plugins.isDocked === 'function') {
    try {
      docked = Boolean(Plugins.isDocked(name));
    } catch (_) {
      docked = false;
    }
  }
  return {
    name,
    title: catEntry ? catEntry.title : name,
    category: isCommunity ? 'Dev & Community' : catEntry ? catEntry.category : 'Dev & Community',
    description: info.description || (catEntry ? catEntry.desc : 'Registered PoE2 script module.'),
    author: info.author || '',
    community: isCommunity,
    enabled: isModuleEnabled(name),
    docked,
  };
}

function focusPluginWindow(pluginName) {
  try {
    if (!isModuleEnabled(pluginName)) {
      setModuleEnabled(pluginName, true);
    }
    openPluginDrawer(pluginName);
    pushToast(
      'Focused Inline',
      `${PLUGIN_CATALOG[pluginName]?.title || pluginName} is open inside POE2 Suite.`,
      'cyan',
      2.0
    );
  } catch (e) {
    console.warn(`[command_center] Focus plugin ${pluginName} failed:`, e?.message || e);
  }
}

function isAnyAutomationActive() {
  for (let i = 0; i < AUTOMATION_PLUGINS.length; i++) {
    if (isModuleEnabled(AUTOMATION_PLUGINS[i])) return true;
  }
  return false;
}

export function emergencyDisableAutomation() {
  const batch = [];
  let stopped = 0;
  for (let i = 0; i < AUTOMATION_PLUGINS.length; i++) {
    const name = AUTOMATION_PLUGINS[i];
    if (isModuleEnabled(name)) stopped++;
    batch.push([name, false]);
  }
  if (batch.length > 0) setSuiteModulesEnabledBatch(batch);
  if (Settings.get('quest_automator', {})?.enabled === true) Settings.set('quest_automator', 'enabled', false);
  if (Settings.get('mapper', {})?.enabled === true) Settings.set('mapper', 'enabled', false);
  POE2Cache.clearAllMovementLocks();
  if (typeof POE2Cache.releaseStashTransferLock === 'function') {
    POE2Cache.releaseStashTransferLock();
  }
  if (typeof POE2Cache.releaseInteraction === 'function') {
    POE2Cache.releaseInteraction();
  }
  try {
    stopMovement();
  } catch (_) {}
  try {
    const rawPoe = POE2Cache.getRawPOE2?.() || poe2;
    if (rawPoe) sendPacketSafe(rawPoe, buildStopActionPacket(), { bypassRateLimit: true });
  } catch (_) {}
  POE2Cache.channelHoldActive = false;
  persistSetting('activeActivityPreset', 'clean_manual');
  pushToast(
    'Emergency Automation Pause',
    stopped > 0 ? `Disabled ${stopped} automation module(s).` : 'All automation modules are already disabled.',
    stopped > 0 ? 'crit' : 'warn',
    3.5
  );
  return stopped;
}

function dockAllEnabledPlugins() {
  if (typeof Plugins === 'undefined' || typeof Plugins.dock !== 'function') return;
  const list = listManageablePlugins();
  let count = 0;
  for (let i = 0; i < list.length; i++) {
    const name = list[i];
    if (typeof Plugins.isEnabled === 'function' && Plugins.isEnabled(name)) {
      Plugins.dock(name);
      count++;
    }
  }
  pushToast('Workspace Docked', `Docked ${count} enabled plugin(s) into the unified dock bar.`, 'gold', 2.6);
}

function undockAllPlugins() {
  if (typeof Plugins === 'undefined' || typeof Plugins.undock !== 'function') return;
  const list = listManageablePlugins();
  let count = 0;
  for (let i = 0; i < list.length; i++) {
    const name = list[i];
    if (typeof Plugins.isDocked === 'function' && Plugins.isDocked(name)) {
      Plugins.undock(name);
      count++;
    }
  }
  pushToast('Workspace Undocked', `Floated ${count} docked window(s).`, 'cyan', 2.6);
}

function recordTelemetrySample() {
  if (typeof ImGui === 'undefined' || !ImGui) return;
  _sampleTick = (_sampleTick + 1) | 0;
  if (_sampleTick % 2 !== 0 && _sparkCount >= 4) return;

  const rawDt = Number(ImGui.io?.deltaTime);
  const dt = Number.isFinite(rawDt) && rawDt > 0 ? rawDt : 0.0166;
  const rawFps = Number(ImGui.io?.gameFramerate || ImGui.io?.framerate);
  const fps = Number.isFinite(rawFps) && rawFps > 0 ? rawFps : 1.0 / dt;
  const ms = dt * 1000.0;

  _fpsRing[_sparkHead] = fps;
  _msRing[_sparkHead] = ms;
  _sparkHead = (_sparkHead + 1) % MAX_SPARK_SAMPLES;
  if (_sparkCount < MAX_SPARK_SAMPLES) _sparkCount++;
  _lastFps = fps;
  _lastFrameMs = ms;
}

function openCommandPalette() {
  _paletteState.open = true;
  _paletteState.query = '';
  _paletteState.selectedIdx = 0;
  _paletteState.justOpened = true;
  buildCommandPaletteEntries(true);
}

export function buildCommandPaletteEntries(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && _paletteEntriesCache.length > 0 && now >= _paletteEntriesAt && now - _paletteEntriesAt < 250) {
    return _paletteEntriesCache;
  }
  _paletteEntriesAt = now;
  const entries = [];

  for (let i = 0; i < ACTIVITY_PRESETS.length; i++) {
    const p = ACTIVITY_PRESETS[i];
    entries.push({
      id: `preset_${p.id}`,
      category: 'Preset',
      title: `Apply ${p.label} - ${p.desc}`,
      badge: cfg.activeActivityPreset === p.id ? 'ACTIVE' : 'PRESET',
      tone: p.tone,
      action: () => applyActivityPreset(p.id),
    });
  }

  for (let i = 0; i < NAV_TAB_LABELS.length; i++) {
    const tabIdx = i;
    entries.push({
      id: `jump_tab_${tabIdx}`,
      category: 'Jump',
      title: `Open Tab: ${NAV_TAB_LABELS[tabIdx]}`,
      badge: 'TAB',
      tone: 'cyan',
      action: () => jumpToTab(tabIdx),
    });
  }

  entries.push({
    id: 'cmd_emergency_stop',
    category: 'Safety',
    title: 'Emergency Disable All Automation',
    badge: isAnyAutomationActive() ? 'ACTIVE' : 'SAFE',
    tone: isAnyAutomationActive() ? 'crit' : 'emerald',
    action: () => emergencyDisableAutomation(),
  });

  entries.push({
    id: 'cmd_hud_lock',
    category: 'HUD',
    title: cfg.hudLocked ? 'Unlock In-Game HUD Bar (Allow Dragging)' : 'Lock In-Game HUD Bar (100% Click-Through)',
    badge: cfg.hudLocked ? 'LOCKED' : 'DRAGGABLE',
    tone: cfg.hudLocked ? 'emerald' : 'amber',
    action: () => {
      const next = !cfg.hudLocked;
      persistSetting('hudLocked', next);
      pushToast(
        'In-Game HUD Bar',
        next ? 'Locked (100% click-through).' : 'Unlocked (drag capsule on screen).',
        'gold',
        2.5
      );
    },
  });

  entries.push({
    id: 'cmd_hud_reset',
    category: 'HUD',
    title: 'Reset Floating HUD Bar to Auto-Stack',
    badge: 'RESET',
    tone: 'cyan',
    action: () => {
      resetHudToAutoStack();
      pushToast('HUD Position Reset', 'Snapped telemetry bar back to top-left auto-stack.', 'cyan', 2.4);
    },
  });

  entries.push({
    id: 'cmd_hud_vis',
    category: 'HUD',
    title: cfg.showHudBar ? 'Hide Floating In-Game HUD Bar' : 'Show Floating In-Game HUD Bar',
    badge: cfg.showHudBar ? 'VISIBLE' : 'HIDDEN',
    tone: 'cyan',
    action: () => persistSetting('showHudBar', !cfg.showHudBar),
  });

  entries.push({
    id: 'cmd_map_strip',
    category: 'HUD',
    title: cfg.showMapStateStrip ? 'Hide Live Map-State HUD Strip' : 'Show Live Map-State HUD Strip',
    badge: cfg.showMapStateStrip ? 'ON' : 'OFF',
    tone: 'gold',
    action: () => persistSetting('showMapStateStrip', !cfg.showMapStateStrip),
  });

  entries.push({
    id: 'cmd_expand_active',
    category: 'Workspace',
    title: 'Expand All Active Modules Inline (Stacked View)',
    badge: 'STACK',
    tone: 'emerald',
    action: () => {
      _activeSquareTool = '';
      _squareToolExclusive = false;
      clearAllToolDrawers();
      _openPluginDrawers.clear();
      const list = listManageablePlugins();
      let opened = 0;
      for (let i = 0; i < list.length && opened < MAX_PERSISTED_SQUARE_DRAWERS; i++) {
        if (isModuleEnabled(list[i]) && openPluginDrawer(list[i], { persist: false })) opened++;
      }
      if (opened > 0) {
        if (_activeSquareModule) persistSetting('squareActiveModule', _activeSquareModule);
        persistSquareOpenDrawers();
      }
      pushToast('POE2 Suite', `Expanded ${opened} active module(s) inline.`, 'emerald', 2.2);
    },
  });

  entries.push({
    id: 'cmd_single_view',
    category: 'Workspace',
    title: 'Return to Focused Single-Module View',
    badge: 'FOCUS',
    tone: 'cyan',
    action: () => {
      _openPluginDrawers.clear();
      if (_activeSquareModule) _openPluginDrawers.add(_activeSquareModule);
      persistSquareOpenDrawers();
      _activeSquareTool = '';
      _toolDrawers.wealth.value = false;
      _toolDrawers.weakaura.value = false;
      _toolDrawers.theme.value = false;
      _toolDrawers.diagnostics.value = false;
      pushToast('POE2 Suite', 'Focused on single active module view.', 'cyan', 2.2);
    },
  });

  entries.push({
    id: 'cmd_radar_obj_next',
    category: 'Radar',
    title: 'Next Radar Objective (Cycle Ground Path Guide)',
    badge: 'NEXT',
    tone: 'cyan',
    action: () => {
      const res = cycleObjectiveTarget(1);
      if (res.active) {
        pushToast(
          'Radar Objective',
          `Locked [${res.index + 1}/${res.count}]: ${res.active.label} (${res.active.dist}u).`,
          'cyan',
          2.4
        );
      } else {
        pushToast('Radar Objective', 'No zone objectives discovered yet.', 'muted', 2.0);
      }
    },
  });

  entries.push({
    id: 'cmd_radar_obj_prev',
    category: 'Radar',
    title: 'Previous Radar Objective (Cycle Ground Path Guide)',
    badge: 'PREV',
    tone: 'cyan',
    action: () => {
      const res = cycleObjectiveTarget(-1);
      if (res.active) {
        pushToast(
          'Radar Objective',
          `Locked [${res.index + 1}/${res.count}]: ${res.active.label} (${res.active.dist}u).`,
          'cyan',
          2.4
        );
      } else {
        pushToast('Radar Objective', 'No zone objectives discovered yet.', 'muted', 2.0);
      }
    },
  });

  entries.push({
    id: 'cmd_radar_obj_auto',
    category: 'Radar',
    title: 'Reset Radar Objective Guide to Auto',
    badge: 'AUTO',
    tone: 'gold',
    action: () => {
      resetObjectiveTarget();
      pushToast('Radar Objective', 'Ground path guide resumed Auto tracking.', 'gold', 2.2);
    },
  });

  entries.push({
    id: 'cmd_export_suite_code',
    category: 'Preset',
    title: 'Export & Copy Shareable Suite Preset Code',
    badge: 'SHARE',
    tone: 'gold',
    action: () => {
      const code = exportSuitePresetCode();
      _presetCodeInput = code;
      _presetCodePreviewRaw = '';
      if (typeof ImGui !== 'undefined' && typeof ImGui.setClipboardText === 'function') {
        try {
          ImGui.setClipboardText(code);
        } catch (_) {}
      }
      pushToast('Suite Preset Exported', 'Copied POE2SUITE-v1 share code to clipboard.', 'gold', 2.8);
    },
  });

  const navFlagCount = NAV_V2_FLAG_NAMES.length + NAV_V2_DEFAULT_OFF.length;
  for (let fi = 0; fi < navFlagCount; fi++) {
    const flag =
      fi < NAV_V2_FLAG_NAMES.length ? NAV_V2_FLAG_NAMES[fi] : NAV_V2_DEFAULT_OFF[fi - NAV_V2_FLAG_NAMES.length];
    const on = navV2Enabled(flag);
    entries.push({
      id: `cmd_navv2_${flag}`,
      category: 'Navigation',
      title: `Toggle NavV2 ${flag} (${on ? 'ON' : 'OFF'})`,
      badge: on ? 'ON' : 'OFF',
      tone: on ? 'emerald' : 'muted',
      action: () => {
        const next = !navV2Enabled(flag);
        try {
          Settings.set(NAV_V2_SETTINGS_PLUGIN, flag, next);
          invalidateNavV2FlagCache();
        } catch (e) {
          console.warn(`[command_center] NavV2.${flag} save failed:`, e?.message || e);
        }
        pushToast('NavV2', `${flag}: ${next ? 'ON' : 'OFF (legacy behaviour)'}`, next ? 'emerald' : 'muted', 2.4);
      },
    });
  }

  entries.push({
    id: 'cmd_orb_walker_toggle',
    category: 'Combat',
    title: 'Toggle Cursor Orb Walker (Stutter-Step + Deadzone Ring)',
    badge: getOrbWalkerTelemetry().active ? 'ACTIVE' : 'ORB',
    tone: 'emerald',
    action: () => {
      const curOn =
        typeof Settings.peek === 'function'
          ? Boolean(Settings.peek('entity_actions', 'orbWalkerEnabled', false))
          : Boolean(Settings.get('entity_actions', { orbWalkerEnabled: false })?.orbWalkerEnabled);
      const next = !curOn;
      try {
        Settings.set('entity_actions', 'orbWalkerEnabled', next);
      } catch (e) {
        console.warn('[command_center] orbWalkerEnabled save failed:', e?.message || e);
      }
      if (next) {
        try {
          setModuleEnabled('entity_actions', true);
          if (typeof ImGui !== 'undefined' && ImGui) {
            const eaTabMv = getPersistentMV(ImGui, 'ea_tab', 0);
            eaTabMv.value = 1;
          }
          openPluginDrawer('entity_actions');
        } catch (_) {}
      }
      pushToast(
        'Cursor Orb Walker',
        next ? 'Enabled Cursor Orb Walker + Deadzone Ring.' : 'Disabled Cursor Orb Walker.',
        next ? 'emerald' : 'muted',
        2.4
      );
    },
  });

  entries.push({
    id: 'cmd_rebase_bag',
    category: 'Profit',
    title: 'Rebase Bag Value Snapshot (Profit Baseline)',
    badge: 'BAG',
    tone: 'gold',
    action: () => {
      const inv = getSafeMainInventory();
      if (!inv) {
        pushToast('Bag Snapshot Rebase', 'Inventory unavailable for snapshot.', 'warn', 2.2);
        return;
      }
      const n = SessionLedger.rebaseInventorySnapshot(inv.items);
      pushToast('Bag Snapshot Rebase', `Rebased bag baseline (${n} items).`, 'gold', 2.4);
    },
  });

  entries.push({
    id: 'cmd_wa_toggle',
    category: 'HUD',
    title: cfg.waEnabled ? 'Disable Weak-Aura Vector HUD' : 'Enable Weak-Aura Vector HUD',
    badge: cfg.waEnabled ? 'LIVE' : 'OFF',
    tone: cfg.waEnabled ? 'emerald' : 'muted',
    action: () => {
      const next = !cfg.waEnabled;
      persistSetting('waEnabled', next);
      pushToast(
        'Weak-Aura HUD',
        next ? 'Enabled click-through vector HUD.' : 'Disabled Weak-Aura HUD.',
        next ? 'emerald' : 'muted',
        2.2
      );
    },
  });

  entries.push({
    id: 'cmd_perf_toggle',
    category: 'Diagnostics',
    title: PerfProfiler.enabled ? 'Disable Microsecond Frame Profiler' : 'Enable Microsecond Frame Profiler',
    badge: PerfProfiler.enabled ? 'RECORDING' : 'OFF',
    tone: PerfProfiler.enabled ? 'cyan' : 'muted',
    action: () => {
      PerfProfiler.setUserEnabled(!PerfProfiler.enabled);
      pushToast(
        'Frame Profiler',
        PerfProfiler.enabled ? 'Microsecond profiling active.' : 'Profiling paused.',
        'cyan',
        2.2
      );
    },
  });

  entries.push({
    id: 'cmd_offset_health_audit',
    category: 'Diagnostics',
    title: 'Run PoE2 1.0 Offset & Patch-Drift Health Check',
    badge: _offsetHealthAudit ? _offsetHealthAudit.overall : 'AUDIT',
    tone: _offsetHealthAudit?.overall === 'DRIFT' ? 'crit' : _offsetHealthAudit?.overall === 'OK' ? 'emerald' : 'gold',
    action: () => {
      executeOffsetHealthAudit(true);
      jumpToTab(5);
    },
  });

  entries.push({
    id: 'cmd_clear_toasts',
    category: 'Alerts',
    title: 'Clear Active Toast Notifications',
    badge: 'CLEAR',
    tone: 'muted',
    action: () => clearToasts(),
  });

  entries.push({
    id: 'cmd_new_ledger_session',
    category: 'Wealth',
    title: 'Start New Wealth & Run Session (Archive Current)',
    badge: 'RESET',
    tone: 'gold',
    action: () => {
      SessionLedger.newSession(Date.now());
      invalidateLedgerCache();
      pushToast('Wealth Session Started', 'Previous runs archived to session ledger.', 'gold', 3.0);
    },
  });

  entries.push({
    id: 'cmd_copy_ledger_csv',
    category: 'Wealth',
    title: 'Copy Session Run Ledger CSV to Clipboard',
    badge: 'CSV',
    tone: 'emerald',
    action: () => {
      const csv = SessionLedger.exportCsv(Date.now());
      setClipboardSafe(csv);
      pushToast('Ledger Exported', 'Session run CSV copied to clipboard.', 'emerald', 2.8);
    },
  });

  const presets = listThemePresets();
  const activePreset = getThemePreset();
  for (let i = 0; i < presets.length; i++) {
    const p = presets[i];
    const isCur = p.id === activePreset;
    entries.push({
      id: `theme_${p.id}`,
      category: 'Theme',
      title: `Switch Theme: ${p.name}`,
      badge: isCur ? 'ACTIVE' : 'PRESET',
      tone: isCur ? 'gold' : 'cyan',
      action: () => applyThemePresetAndSave(p.id, true),
    });
  }

  const names = listManageablePlugins();
  for (let i = 0; i < names.length; i++) {
    const meta = getPluginMeta(names[i]);
    entries.push({
      id: `plug_tog_${meta.name}`,
      category: 'Plugin',
      title: `Toggle ${meta.title} (${meta.name})`,
      badge: meta.enabled ? 'LIVE' : 'OFF',
      tone: meta.enabled ? 'emerald' : 'muted',
      action: () => {
        const next = !isModuleEnabled(meta.name);
        setModuleEnabled(meta.name, next);
        _paletteEntriesAt = 0;
        pushToast(meta.title, `${next ? 'Enabled' : 'Disabled'} (${meta.name})`, next ? 'emerald' : 'muted', 2.4);
      },
    });
  }

  _paletteEntriesCache = entries;
  return entries;
}

const _segKeyA = new Array(9).fill(NaN);
const _segKeyB = new Array(9).fill(NaN);
const _segKeyS = new Array(9).fill(null);
function _segKeyChanged(i, a, b = 0, str = null) {
  if (_segKeyA[i] === a && _segKeyB[i] === b && _segKeyS[i] === str) return false;
  _segKeyA[i] = a;
  _segKeyB[i] = b;
  _segKeyS[i] = str;
  return true;
}
const _hudPctStrs = [];
function _hudPctStr(p) {
  let str = _hudPctStrs[p];
  if (str === undefined) {
    str = `${p}%`;
    if (p >= 0 && p <= 100) _hudPctStrs[p] = str;
  }
  return str;
}

function _populateAreaHudSegment(area, player) {
  const s = _segPool[1];
  const rawArea = String(area?.areaName || area?.areaId || (player ? 'In World' : 'Standby'));
  const zoneKey = area?.areaId || area?.areaName || '';
  const wipeCount = zoneKey ? getZoneWipeCount(zoneKey) : 0;
  if (_segKeyChanged(1, wipeCount, 0, rawArea)) {
    const baseTxt = rawArea.length > 20 ? `${rawArea.slice(0, 18)}..` : rawArea;
    _setSegField(s, 'value', wipeCount > 0 ? `${baseTxt} (W:${wipeCount})` : baseTxt);
  }
  s.tone = wipeCount > 0 ? 'crimson' : POE2Cache.sekhemaActive ? 'goldBright' : 'gold';
  _hudPush(s);
}

function _populateMainHudSegments(player, area, nowMs) {
  const fps =
    _sparkCount > 0 ? Math.round(_lastFps) : Math.round(Number(ImGui.io?.gameFramerate || ImGui.io?.framerate) || 60);

  _hudN = 0;

  if (cfg.hudSegFps) {
    const s = _segPool[0];
    if (_segKeyChanged(0, fps)) _setSegField(s, 'value', String(fps));
    const tone = fps >= 55 ? 'emerald' : fps >= 30 ? 'amber' : 'crimson';
    s.dotTone = tone;
    s.tone = tone;
    _hudPush(s);
  }

  if (cfg.hudSegArea) {
    _populateAreaHudSegment(area, player);
  }

  if (cfg.hudSegVitals && player) {
    const hpMax = Number(player.healthMax ?? player.maxHp) || 0;
    const hpCur = Number(player.healthCurrent ?? player.hp) || 0;
    const isPlayerDead = player.isDead === true || (player.isAlive === false && hpMax > 0);
    const hpFrac = isPlayerDead ? 0 : hpMax > 0 ? Math.max(0, Math.min(1, hpCur / hpMax)) : 1;
    const sHp = _segPool[2];
    _setSegField(sHp, 'value', _hudPctStr(Math.round(hpFrac * 100)));
    sHp.ratio = hpFrac;
    sHp.tone = hpFrac < 0.38 ? 'crimson' : hpFrac < 0.68 ? 'amber' : 'emerald';
    _hudPush(sHp);

    const esMax = Number(player.esMax ?? player.maxEs) || 0;
    if (esMax > 0) {
      const esCur = Number(player.esCurrent ?? player.es) || 0;
      const esFrac = Math.max(0, Math.min(1, esCur / esMax));
      const sEs = _segPool[3];
      _setSegField(sEs, 'value', _hudPctStr(Math.round(esFrac * 100)));
      sEs.ratio = esFrac;
      sEs.tone = 'cyan';
      _hudPush(sEs);
    }
  }

  if (cfg.hudSegStatus) {
    const s = _segPool[4];
    if (POE2Cache.sekhemaActive) {
      s.label = 'TRIAL';
      s.value = 'SEKHEMA';
      s.dotTone = 'gold';
      s.tone = 'goldBright';
    } else if (POE2Cache.channelHoldActive) {
      s.label = 'ACT';
      s.value = 'CHANNEL';
      s.dotTone = 'violet';
      s.tone = 'violet';
    } else if (isAnyAutomationActive()) {
      s.label = 'BOT';
      s.value = 'AUTO';
      s.dotTone = 'emerald';
      s.tone = 'emerald';
    } else {
      s.label = 'MODE';
      s.value = 'MANUAL';
      s.dotTone = 'muted';
      s.tone = 'secondary';
    }
    _hudPush(s);
  }

  if (cfg.hudSegPlugins) {
    const list = listManageablePlugins();
    const s = _segPool[5];
    if (_segKeyChanged(5, _manageableEnabledCount, list.length)) {
      _setSegField(s, 'value', `${_manageableEnabledCount}/${list.length}`);
    }
    s.tone = 'cyan';
    _hudPush(s);
  }

  if (cfg.hudSegWealth) {
    const sum = getCachedLedgerSummary(nowMs);
    const s = _segPool[7];
    if (!sum) {
    } else if (sum.divPerHour >= 0.05) {
      s.label = 'DIV/H';
      if (_segKeyChanged(7, 1, Math.round(sum.divPerHour * 100))) _setSegField(s, 'value', sum.divPerHour.toFixed(2));
      s.tone = sum.divPerHour >= 2.0 ? 'goldBright' : 'gold';
    } else {
      s.label = 'C/H';
      const cph = Math.round(sum.chaosPerHour);
      if (_segKeyChanged(7, 2, cph)) _setSegField(s, 'value', cph.toString());
      s.tone = sum.chaosPerHour >= 50 ? 'emerald' : 'secondary';
    }
    if (sum) _hudPush(s);
  }

  if (cfg.hudSegXp) {
    const sum = getCachedLedgerSummary(nowMs);
    const xs = sum?.xpStats;
    if (xs && xs.hasData && xs.level > 0) {
      const s = _segPool[8];
      const lvlPct = Math.floor(xs.levelPct);
      const eta = xs.etaText && xs.etaText !== '--' ? String(xs.etaText) : null;
      if (_segKeyChanged(8, xs.level, lvlPct, eta)) {
        _setSegField(s, 'label', `L${xs.level}`);
        _setSegField(s, 'value', xs.level >= 100 ? 'MAX' : eta ? `${lvlPct}% ${eta}` : _hudPctStr(lvlPct));
      }
      s.tone = xs.xpPerHour > 0 ? 'violet' : 'secondary';
      _hudPush(s);
    }
  }

  if (cfg.hudSegTheme) {
    const s = _segPool[6];
    const presetId = getThemePreset();
    _setSegField(s, 'value', THEME_SHORT_TAGS[presetId] || 'RUNIC');
    s.tone = 'gold';
    _hudPush(s);
  }
}

const _mapStripPos = { x: 0, y: 0 };
const _mapStripOpts = Object.freeze({ id: 'cc_map_strip' });
const _mainHudBarOpts = { id: 'cc_main_bar', forcePos: false, spinner: false, spinnerTone: 'gold' };

function _drawMapStateHudStrip(nowMs, estH) {
  if (cfg.showMapStateStrip === false) return;
  const ms = getCachedMapState(nowMs);
  if (!ms.inCombatMap || (ms.modCount === 0 && ms.areaLevel === 0 && ms.dangerTags.length === 0)) return;

  _mapSegments.length = 0;
  if (ms.areaLevel > 0) {
    _setSegField(_mapSegPool[0], 'value', ms.levelText || `Lv${ms.areaLevel}`);
    _mapSegments.push(_mapSegPool[0]);
  }
  if (ms.modCount > 0) {
    _mapSegPool[1].value = ms.modCountText || `${ms.modCount}`;
    _mapSegPool[1].tone = ms.modCount >= 6 ? 'amber' : 'gold';
    _mapSegments.push(_mapSegPool[1]);
  }
  if (ms.juiceText) {
    _mapSegPool[2].value = ms.juiceText;
    _mapSegPool[2].tone = ms.juiceTone || 'gold';
    _mapSegments.push(_mapSegPool[2]);
  }
  if (ms.dangerText) {
    _mapSegPool[3].value = ms.dangerText;
    const topTone = ms.dangerTone || 'amber';
    _mapSegPool[3].dotTone = topTone;
    _mapSegPool[3].tone = topTone;
    _mapSegments.push(_mapSegPool[3]);
  }
  if (_mapSegments.length > 0) {
    const mapSlot = reserveHudSlot(ImGui, 'top_left', 'cc_map_state', 260, estH);
    _mapStripPos.x = mapSlot.x;
    _mapStripPos.y = mapSlot.y;
    uiHudBar(ImGui, _mapStripPos, true, _mapSegments, _mapStripOpts);
  }
}

function drawFloatingHudBar(uiVis, nowMs) {
  if (POE2Cache.inLoadingTransition) return;
  const rawPoe = POE2Cache.getRawPOE2?.() || poe2;
  if (rawPoe && !isInGameMemorySafe(rawPoe)) return;

  const estH = (typeof ImGui.getTextLineHeight === 'function' ? ImGui.getTextLineHeight() : 14) + 14;
  if (cfg.showHudBar) {
    const player = getSafeLocalPlayer();
    const area = getSafeArea();
    _populateMainHudSegments(player, area, nowMs);
    if (_hudSegments.length !== _hudN) _hudSegments.length = _hudN;
    if (_hudSegments.length > 0) {
      const effectiveLocked = cfg.hudLocked || !uiVis;
      const justUnlocked = _wasHudLocked && !effectiveLocked;
      _wasHudLocked = effectiveLocked;

      let forceRelocateNow = _hudForceRelocate;
      if (!cfg.hudCustomPos) {
        const slot = reserveHudSlot(ImGui, 'top_left', 'cc_hud_bar', 420, estH);
        const slotX = Math.round(slot.x);
        const slotY = Math.round(slot.y);
        if (slotX !== _lastAutoHudX || slotY !== _lastAutoHudY || justUnlocked) {
          forceRelocateNow = true;
          _lastAutoHudX = slotX;
          _lastAutoHudY = slotY;
        }
        _hudPosState.x = slotX;
        _hudPosState.y = slotY;
      }
      _hudForceRelocate = false;

      _mainHudBarOpts.forcePos = forceRelocateNow;
      _mainHudBarOpts.spinner = isAnyAutomationActive();
      const res = uiHudBar(ImGui, _hudPosState, effectiveLocked, _hudSegments, _mainHudBarOpts);

      if (res.moved && !forceRelocateNow) {
        _hudPosState.x = res.x;
        _hudPosState.y = res.y;
        cfg.hudCustomPos = true;
        _hudPosDirty = true;
      }
      if (_hudPosDirty && (typeof ImGui.isAnyMouseDown !== 'function' || !ImGui.isAnyMouseDown())) {
        _hudPosDirty = false;
        cfg.hudX = _hudPosState.x;
        cfg.hudY = _hudPosState.y;
        try {
          Settings.setMultiple(PLUGIN_NAME, { hudX: cfg.hudX, hudY: cfg.hudY, hudCustomPos: true });
          if (typeof Settings.getRevision === 'function') {
            _lastCcSettingsRev = Settings.getRevision(PLUGIN_NAME);
          }
        } catch (e) {
          console.warn('[command_center] HUD position save failed:', e?.message || e);
        }
      }
    }
  }

  _drawMapStateHudStrip(nowMs, estH);
}

function drawCockpitTab() {
  const player = getSafeLocalPlayer();
  const area = getSafeArea();
  const fps = _sparkCount > 0 ? _lastFps : Number(ImGui.io?.gameFramerate || ImGui.io?.framerate) || 60;
  const frameMs = _sparkCount > 0 ? _lastFrameMs : (Number(ImGui.io?.deltaTime) || 0.016) * 1000;
  const autoOn = isAnyAutomationActive();
  const ledgerSum = getCachedLedgerSummary(Date.now());

  const allPlugins = listManageablePlugins();
  let activeCount = 0;
  for (let i = 0; i < allPlugins.length; i++) {
    if (isModuleEnabled(allPlugins[i])) activeCount++;
  }

  uiKpiStrip(
    ImGui,
    'cc_cockpit_kpi',
    [
      {
        label: 'Frame Rate',
        value: `${Math.round(fps)} FPS`,
        sub: `${frameMs.toFixed(1)}ms`,
        tone: fps >= 55 ? 'emerald' : fps >= 30 ? 'amber' : 'crimson',
        icon: 'star',
      },
      {
        label: 'Wealth Rate',
        value:
          ledgerSum.divPerHour >= 0.05
            ? `${ledgerSum.divPerHour.toFixed(2)} Div/h`
            : `${Math.round(ledgerSum.chaosPerHour)} c/h`,
        sub: `${ledgerSum.completedCount} maps`,
        tone: 'gold',
        icon: 'divine',
      },
      {
        label: 'Plugins',
        value: `${activeCount} / ${allPlugins.length}`,
        sub: 'unified box',
        tone: 'cyan',
        icon: 'waystone',
      },
      {
        label: 'Mode',
        value: POE2Cache.sekhemaActive ? 'SEKHEMA' : autoOn ? 'AUTO' : 'MANUAL',
        sub: area?.areaName ? String(area.areaName).slice(0, 14) : 'Standby',
        tone: POE2Cache.sekhemaActive ? 'gold' : autoOn ? 'emerald' : 'secondary',
        icon: POE2Cache.sekhemaActive ? 'sekhema' : 'portal',
      },
    ],
    { width: getEffectiveAvailWidth(ImGui, 540) }
  );

  ImGui.spacing();

  withCard(
    ImGui,
    'cc_quick_actions',
    { title: 'Quick Control Deck & Activity Presets', tone: autoOn ? 'emerald' : 'gold' },
    () => {
      uiBadge(ImGui, autoOn ? 'AUTOMATION LIVE' : 'MANUAL CONTROL', autoOn ? 'emerald' : 'muted', {
        pulseDot: autoOn,
        inline: true,
      });
      if (POE2Cache.sekhemaActive) {
        uiBadge(ImGui, 'SEKHEMA TRIAL', 'gold', { pulseDot: true, inline: true });
      }
      if (POE2Cache.channelHoldActive) {
        uiBadge(ImGui, 'CHANNELING', 'violet', { pulseDot: true, inline: true });
      }
      const orbTel = getOrbWalkerTelemetry();
      if (orbTel.active) {
        uiBadge(
          ImGui,
          orbTel.insideDeadzone ? 'ORB DEADZONE' : 'ORB WALKER',
          orbTel.insideDeadzone ? 'amber' : 'cyan',
          {
            pulseDot: true,
            inline: true,
          }
        );
      }

      const heroActW = getEffectiveAvailWidth(ImGui, 460);
      const heroActX = advanceInlineRow(heroActW, 0, estimateCompactBtnWidth('Command Palette (Ctrl+K)') + 16, 8);
      if (uiButton(ImGui, 'Command Palette (Ctrl+K)##cc_open_pal', { variant: 'primary', tone: 'gold', height: 24 })) {
        openCommandPalette();
      }
      advanceInlineRow(heroActW, heroActX, estimateCompactBtnWidth('Emergency Pause Bots') + 28, 8);
      if (
        uiButton(ImGui, 'Emergency Pause Bots##cc_emg_btn', {
          variant: autoOn ? 'danger' : 'secondary',
          tone: autoOn ? 'crimson' : 'muted',
          icon: 'warning',
          height: 24,
        })
      ) {
        emergencyDisableAutomation();
      }

      gradientDivider(ImGui, { tone: 'gold', spacingY: 5 });

      const picked = uiPresetStrip(ImGui, 'cc_act_presets', ACTIVITY_PRESETS, cfg.activeActivityPreset || '', {
        label: '1-Click Activity Presets',
        width: getEffectiveAvailWidth(ImGui, 520),
      });
      if (picked) applyActivityPreset(picked);

      gradientDivider(ImGui, { tone: 'muted', spacingY: 5 });
      ImGui.textDisabled('Core Suite Switches:');
      uiHelpMarker(ImGui, '1-click enable/disable for the 8 core modules; click [Open] to focus and undock.', {
        sameLine: true,
      });

      const registeredSet = new Set(allPlugins);
      const deckList = QUICK_DECK_PLUGINS.filter((n) => registeredSet.has(n));
      if (deckList.length > 0) {
        const deckW = getEffectiveAvailWidth(ImGui, 520);
        const deckTogMaxW = Math.max(76, Math.floor((deckW - 14) * 0.5) - 58);
        withTable(ImGui, 'cc_deck_tbl', 2, ImGui.TableFlags?.NoSavedSettings ?? 16, deckW, 0, () => {
          for (let i = 0; i < deckList.length; i++) {
            const pName = deckList[i];
            const meta = getPluginMeta(pName);
            ImGui.tableNextColumn();
            const mv = getCachedMV(ImGui, `cc_dk_tog_${pName}`, meta.enabled);
            if (
              uiToggle(ImGui, `${meta.title}##cc_dk_t_${pName}`, mv, {
                tone: meta.enabled ? 'emerald' : 'muted',
                height: 16,
                maxWidth: deckTogMaxW,
              })
            ) {
              setModuleEnabled(pName, !!mv.value);
            }
            ImGui.sameLine(0, 6);
            if (
              uiButton(ImGui, `Open##cc_dk_op_${pName}`, { variant: 'ghost', tone: 'cyan', height: 18, compact: true })
            ) {
              focusPluginWindow(pName);
            }
          }
        });
      }
    }
  );

  gradientDivider(ImGui, { tone: 'gold', spacingY: 5 });

  withCard(ImGui, 'cc_perf_card', { title: 'Live Engine Frame Telemetry', tone: 'cyan' }, () => {
    const availW = getEffectiveAvailWidth(ImGui, 420);
    const halfW = Math.max(110, Math.floor((availW - 12) * 0.5));
    uiSparkline(ImGui, 'cc_fps_spark', _linearizeSparkRing(_fpsRing, _fpsSparkView), {
      width: halfW,
      height: 50,
      tone: fps >= 55 ? 'emerald' : fps >= 30 ? 'amber' : 'crimson',
      label: 'FPS',
      unit: ' fps',
      decimals: 0,
      min: 0,
    });
    ImGui.sameLine(0, 8);
    uiSparkline(ImGui, 'cc_ms_spark', _linearizeSparkRing(_msRing, _msSparkView), {
      width: halfW,
      height: 50,
      tone: frameMs <= 20 ? 'cyan' : 'amber',
      label: 'Frame Time',
      unit: 'ms',
      decimals: 1,
      min: 0,
      thresholds: [{ value: 16.67, tone: 'amber', label: '60fps' }],
    });
  });

  gradientDivider(ImGui, { tone: 'gold', spacingY: 5 });

  withCard(
    ImGui,
    'cc_vitals_card',
    { title: 'Character Vitals & Active Zone', tone: player ? 'emerald' : 'muted' },
    () => {
      const hpMax = Number(player?.healthMax ?? player?.maxHp) || 0;
      const hpCur = Number(player?.healthCurrent ?? player?.hp) || 0;
      const esMax = Number(player?.esMax ?? player?.maxEs) || 0;
      const esCur = Number(player?.esCurrent ?? player?.es) || 0;
      const manaMax = Number(player?.manaMax ?? player?.maxMana) || 0;
      const manaCur = Number(player?.manaCurrent ?? player?.mana) || 0;

      const hpFrac = hpMax > 0 ? Math.max(0, Math.min(1, hpCur / hpMax)) : player ? 1 : 0;
      const esFrac = esMax > 0 ? Math.max(0, Math.min(1, esCur / esMax)) : 0;
      const manaFrac = manaMax > 0 ? Math.max(0, Math.min(1, manaCur / manaMax)) : player ? 1 : 0;

      uiArcGauge(
        ImGui,
        'Life + ES',
        hpFrac,
        player ? `${Math.round(hpFrac * 100)}%` : 'N/A',
        hpFrac < 0.35 ? 'crimson' : 'emerald',
        26,
        { outerFraction: esFrac, outerTone: 'cyan' }
      );
      ImGui.sameLine(0, 16);
      uiArcGauge(ImGui, 'Mana', manaFrac, player ? `${Math.round(manaFrac * 100)}%` : 'N/A', 'info', 26);
      ImGui.sameLine(0, 16);
      if (typeof ImGui.beginGroup === 'function') ImGui.beginGroup();
      try {
        const charName = resolveSettingsPlayerName(player) || 'Not in game';
        const charLvl = player?.level ? ` (Lv ${player.level})` : '';
        ImGui.textColored(PALETTE.goldBright, escImGui(`${charName}${charLvl}`));
        uiWrappedText(ImGui, `Life: ${hpCur}/${hpMax} | ES: ${esCur}/${esMax}`, PALETTE.textPrimary);
        ImGui.textColored(PALETTE.cyan, escImGui(`Mana: ${manaCur}/${manaMax}`));
        const zoneTxt = area?.areaName ? `${area.areaName} (${area.areaId || '-'})` : 'None / Login';
        uiWrappedText(ImGui, `Zone: ${zoneTxt}`, PALETTE.textMuted);
        const rawXp = Number(player?.xp ?? player?.experience);
        if (player && Number(player.level) >= 1 && Number.isFinite(rawXp) && rawXp > 0) {
          const xpProg = computeXpLevelProgress(player.level, rawXp, 0);
          if (xpProg) {
            const xpLine = xpProg.isMax
              ? 'XP: Level 100 (MAX)'
              : `XP: ${xpProg.levelPct.toFixed(1)}% to Lv ${xpProg.level + 1}`;
            ImGui.textColored(PALETTE.emerald, escImGui(xpLine));
          }
        }
      } finally {
        if (typeof ImGui.endGroup === 'function') ImGui.endGroup();
      }
    }
  );
  ImGui.spacing();
  drawRunsPanelCard();
}

const RUNS_PANEL_NAMES = ['quest', 'mapper', 'stash'];
const RUNS_STATUS_REFRESH_MS = 500;
const RUNS_RECEIPTS_REFRESH_MS = 2000;
const RUNS_RECEIPTS_MAX = 5;
const _runsBtnAfter = RUNS_PANEL_NAMES.map((n) => `Stop after run##cc_runs_after_${n}`);
const _runsBtnNow = RUNS_PANEL_NAMES.map((n) => `Stop now##cc_runs_now_${n}`);
const _runsBtnAfterOpts = { variant: 'secondary', tone: 'gold', height: 18, compact: true };
const _runsBtnNowOpts = { variant: 'secondary', tone: 'crimson', height: 18, compact: true };
const _runsCardOpts = { tone: 'gold', title: 'Runs' };
const _runsPanel = {
  statusAt: 0,
  receiptsAt: 0,
  rows: RUNS_PANEL_NAMES.map((name) => ({
    name,
    known: false,
    state: '',
    safe: false,
    stopMode: '',
    reason: '',
    line: '',
    tone: null,
    active: false,
  })),
  receiptLines: [],
  receiptKey: '',
};

function _formatRunsStatusLine(row) {
  let s = row.name + ': ' + row.state + (row.safe ? ' | safe to switch' : ' | busy');
  if (row.stopMode) s += ' | stop pending (' + (row.stopMode === 'now' ? 'now' : 'after run') + ')';
  if (row.reason) s += ' - ' + row.reason;
  return s;
}

function _refreshRunsStatus(now) {
  _runsPanel.statusAt = now;
  const rows = _runsPanel.rows;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const st = runStatusOf(row.name);
    if (!st) {
      if (row.known || row.line === '') {
        row.known = false;
        row.active = false;
        row.line = row.name + ': not registered';
        row.tone = PALETTE.textMuted;
      }
      continue;
    }
    const reason = st.reason || '';
    if (
      row.known &&
      row.state === st.state &&
      row.safe === st.safeToSwitch &&
      row.stopMode === st.stopMode &&
      row.reason === reason
    ) {
      continue;
    }
    row.known = true;
    row.state = st.state;
    row.safe = st.safeToSwitch;
    row.stopMode = st.stopMode || '';
    row.reason = reason;
    row.active = st.state === 'running' || st.state === 'stopping' || st.state === 'busy';
    row.line = _formatRunsStatusLine(row);
    row.tone = row.stopMode
      ? PALETTE.amber
      : st.state === 'running'
        ? PALETTE.emerald
        : st.state === 'failed'
          ? PALETTE.crimson
          : PALETTE.textDim;
  }
}

function _formatRunReceiptLine(r) {
  const sec = Math.round((Number(r.durationMs) || 0) / 1000);
  const dur = sec >= 60 ? Math.floor(sec / 60) + 'm' + (sec % 60) + 's' : sec + 's';
  let s = String(r.kind || 'run') + ' | ' + String(r.cause || '?') + ' | ' + dur;
  if (r.reason && r.reason !== r.cause) s += ' | ' + String(r.reason).slice(0, 40);
  return s;
}

function _refreshRunReceipts(now) {
  _runsPanel.receiptsAt = now;
  let list;
  try {
    list = typeof SessionLedger.getRunReceipts === 'function' ? SessionLedger.getRunReceipts() : null;
  } catch (_) {
    list = null;
  }
  const n = Array.isArray(list) ? Math.min(RUNS_RECEIPTS_MAX, list.length) : 0;
  const key = n > 0 ? n + ':' + list[0].endedAt + ':' + list.length : '0';
  if (key === _runsPanel.receiptKey) return;
  _runsPanel.receiptKey = key;
  const lines = _runsPanel.receiptLines;
  lines.length = n;
  for (let i = 0; i < n; i++) lines[i] = _formatRunReceiptLine(list[i]);
}

function _drawRunsPanelBody() {
  const rows = _runsPanel.rows;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    uiWrappedText(ImGui, row.line, row.tone);
    if (!row.active) continue;
    if (
      row.stopMode !== 'after_run' &&
      row.stopMode !== 'now' &&
      uiButton(ImGui, _runsBtnAfter[i], _runsBtnAfterOpts)
    ) {
      requestActivityStop(row.name, 'after_run', 'user');
      _runsPanel.statusAt = 0;
    }
    if (row.stopMode !== 'now') {
      if (row.stopMode !== 'after_run') ImGui.sameLine(0, 6);
      if (uiButton(ImGui, _runsBtnNow[i], _runsBtnNowOpts)) {
        requestActivityStop(row.name, 'now', 'user');
        _runsPanel.statusAt = 0;
      }
    }
  }
  const lines = _runsPanel.receiptLines;
  ImGui.textColored(PALETTE.gold, lines.length > 0 ? 'Last runs (newest first):' : 'Last runs: none yet');
  for (let i = 0; i < lines.length; i++) uiWrappedText(ImGui, lines[i], PALETTE.textDim);
}

export function isRefreshDue(now, at, ttlMs) {
  return at === 0 || now < at || now - at >= ttlMs;
}

function drawRunsPanelCard(now = Date.now()) {
  if (isRefreshDue(now, _runsPanel.statusAt, RUNS_STATUS_REFRESH_MS)) _refreshRunsStatus(now);
  if (isRefreshDue(now, _runsPanel.receiptsAt, RUNS_RECEIPTS_REFRESH_MS)) _refreshRunReceipts(now);
  withCard(ImGui, 'cc_runs_panel', _runsCardOpts, _drawRunsPanelBody);
}

export function getRunsPanelModel(now = Date.now()) {
  _refreshRunsStatus(now);
  _refreshRunReceipts(now);
  return _runsPanel;
}

export function runsPanelStop(name, mode) {
  const ok = requestActivityStop(name, mode === 'now' ? 'now' : 'after_run', 'user');
  _runsPanel.statusAt = 0;
  return ok;
}

function _buildPluginCpuMap(perfRows) {
  const map = new Map();
  const rows = Array.isArray(perfRows) ? perfRows : [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r && r.plugin) map.set(r.plugin, r);
  }
  return map;
}

function drawPluginManagerTab() {
  withCard(ImGui, 'cc_pm_toolbar', { title: 'Compact Plugin Manager & Unified Dock', tone: 'gold' }, () => {
    const srch = uiSearchBox(
      ImGui,
      '##cc_plugin_filter',
      _pluginSearchQuery,
      'Filter plugins by name, category, or description...'
    );
    if (srch.changed) _pluginSearchQuery = srch.value;

    const chipRes = uiChipGroup(ImGui, 'cc_pm_cat', PM_FILTER_CHIPS, _pluginCatFilter, {
      width: getEffectiveAvailWidth(ImGui, 520),
    });
    if (chipRes.changed && chipRes.toggledId) _pluginCatFilter = chipRes.toggledId;

    const allNames = listManageablePlugins();
    const hasNativeDockable = allNames.some((nm) => !hasSuiteModule(nm));
    ImGui.spacing();
    if (hasNativeDockable) {
      if (
        uiButton(ImGui, 'Dock All Enabled##cc_dock_all', {
          variant: 'secondary',
          tone: 'gold',
          height: 22,
          compact: true,
        })
      ) {
        dockAllEnabledPlugins();
      }
      ImGui.sameLine(0, 6);
      if (
        uiButton(ImGui, 'Float All##cc_float_all', { variant: 'secondary', tone: 'cyan', height: 22, compact: true })
      ) {
        undockAllPlugins();
      }
      ImGui.sameLine(0, 6);
    }
    if (uiConfirmButton(ImGui, 'Stop All Bots##cc_stop_bots', { variant: 'danger', height: 22, width: 112 })) {
      emergencyDisableAutomation();
    }
  });

  gradientDivider(ImGui, { tone: 'gold', spacingY: 4 });

  const perfRows = PerfProfiler.getPluginTable?.() || [];
  const names = listManageablePlugins();
  const suiteRev = getSuiteRevision();
  const q = _pluginSearchQuery.trim().toLowerCase();
  let rows;
  if (
    _ccPmMemo &&
    _ccPmMemo.rev === suiteRev &&
    _ccPmMemo.perfRef === perfRows &&
    _ccPmMemo.cat === _pluginCatFilter &&
    _ccPmMemo.q === q
  ) {
    rows = _ccPmMemo.rows;
  } else {
    const cpuMap = _buildPluginCpuMap(perfRows);
    rows = [];
    for (let i = 0; i < names.length; i++) {
      const meta = getPluginMeta(names[i]);
      if (_pluginCatFilter === 'live' && !meta.enabled) continue;
      if (_pluginCatFilter !== 'all' && _pluginCatFilter !== 'live' && meta.category !== _pluginCatFilter) continue;
      if (q) {
        const hay = `${meta.name} ${meta.title} ${meta.category} ${meta.description} ${meta.author}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      const perf = cpuMap.get(meta.name);
      rows.push({ ...meta, p95Ms: perf ? Number(perf.p95Ms) || 0 : 0, avgMs: perf ? Number(perf.avgMs) || 0 : 0 });
    }
    _ccPmMemo = {
      rev: suiteRev,
      perfRef: perfRows,
      cat: _pluginCatFilter,
      q,
      colId: '',
      asc: false,
      rows,
      sorted: rows,
    };
  }

  if (rows.length === 0) {
    uiEmptyState(ImGui, 'No Plugins Match Filter', `No modules matched "${_pluginSearchQuery || _pluginCatFilter}".`, {
      icon: 'star',
      actionLabel: 'Reset Filter',
      onAction: () => {
        _pluginSearchQuery = '';
        _pluginCatFilter = 'all';
      },
    });
    return;
  }

  const catTones = {
    Automation: 'gold',
    'Combat & Survival': 'crimson',
    'Loot & Stash': 'emerald',
    'Overlays & Intel': 'cyan',
    'Dev & Community': 'violet',
  };

  withCard(ImGui, 'cc_pm_table_card', { title: `Registered Plugins (${rows.length})`, tone: 'cyan' }, () => {
    const tblFlags =
      (ImGui.TableFlags?.BordersInnerH ?? 128) |
      (ImGui.TableFlags?.RowBg ?? 64) |
      (ImGui.TableFlags?.SizingStretchProp ?? 24576) |
      (ImGui.TableFlags?.NoSavedSettings ?? 16);
    const colFixed = ImGui.TableColumnFlags?.WidthFixed ?? 16;
    const colStretch = ImGui.TableColumnFlags?.WidthStretch ?? 8;
    const availW = getEffectiveAvailWidth(ImGui, 520);
    const showCatCol = availW >= 560;
    const descMaxChars = Math.max(24, Math.min(58, Math.floor((availW - (showCatCol ? 320 : 232)) / 6.5)));
    const pmCols = [
      { id: 'enabled', label: 'On', flags: colFixed, width: 48, defaultAsc: false },
      { id: 'title', label: 'Plugin & Role', flags: colStretch, width: 2.6 },
    ];
    if (showCatCol) {
      pmCols.push({ id: 'category', label: 'Category', flags: colFixed, width: 88 });
    }
    pmCols.push(
      { id: 'p95Ms', label: 'CPU', flags: colFixed, width: 64, defaultAsc: false },
      { id: 'actions', label: 'Actions', flags: colFixed, width: 104, sortable: false }
    );

    const syncedColIdx = pmCols.findIndex((c) => c.id === _pmSortState.colId);
    _pmSortState.colIdx = syncedColIdx >= 0 ? syncedColIdx : 1;

    withTable(ImGui, `cc_pm_compact_tbl_${pmCols.length}`, pmCols.length, tblFlags, availW, 0, () => {
      const sorter = uiSortableTableHeader(ImGui, 'cc_pm_sort', pmCols, _pmSortState);

      let sorted;
      if (_ccPmMemo && _ccPmMemo.colId === sorter.colId && _ccPmMemo.asc === sorter.asc) {
        sorted = _ccPmMemo.sorted;
      } else {
        sorted = sorter.sort(rows, {
          enabled: (r) => (r.enabled ? 1 : 0),
          title: (r) => r.title,
          category: (r) => r.category,
          p95Ms: (r) => r.p95Ms,
        });
        if (_ccPmMemo) {
          _ccPmMemo.colId = sorter.colId;
          _ccPmMemo.asc = sorter.asc;
          _ccPmMemo.sorted = sorted;
        }
      }

      for (let i = 0; i < sorted.length; i++) {
        const m = sorted[i];
        const tone = catTones[m.category] || 'gold';
        ImGui.tableNextRow();

        ImGui.tableNextColumn();
        const mv = getCachedMV(ImGui, `cc_plg_en_${m.name}`, m.enabled);
        if (uiToggle(ImGui, `##cc_tog_${m.name}`, mv, { tone, height: 16 })) {
          setModuleEnabled(m.name, !!mv.value);
          pushToast(m.title, `${mv.value ? 'Enabled' : 'Disabled'} module.`, mv.value ? 'emerald' : 'muted', 2.2);
        }

        ImGui.tableNextColumn();
        ImGui.textColored(m.enabled ? PALETTE.textPrimary : PALETTE.textMuted, escImGui(m.title));
        const tip = m.author
          ? `${m.description}\nID: ${m.name} | Author: ${m.author}`
          : `${m.description}\nID: ${m.name}`;
        uiTooltip(ImGui, tip);
        const shortDesc =
          m.description.length > descMaxChars
            ? `${m.description.slice(0, Math.max(12, descMaxChars - 2))}..`
            : m.description;
        ImGui.textDisabled(escImGui(shortDesc));

        if (showCatCol) {
          ImGui.tableNextColumn();
          uiBadge(ImGui, m.category.split(' ')[0].toUpperCase(), tone);
        }

        ImGui.tableNextColumn();
        if (m.p95Ms > 0) {
          const cpuTone = m.p95Ms >= 3.5 ? 'crimson' : m.p95Ms >= 1.2 ? 'amber' : 'emerald';
          uiBadge(ImGui, `${m.p95Ms.toFixed(1)}ms`, cpuTone);
          uiTooltip(ImGui, `Avg: ${m.avgMs.toFixed(2)}ms | P95: ${m.p95Ms.toFixed(2)}ms`);
        } else {
          uiBadge(ImGui, m.enabled ? 'IDLE' : 'OFF', 'muted');
        }

        ImGui.tableNextColumn();
        if (
          uiButton(ImGui, `Focus##cc_fc_${m.name}`, {
            variant: 'ghost',
            tone: 'cyan',
            width: 46,
            height: 20,
            compact: true,
          })
        ) {
          focusPluginWindow(m.name);
        }
        if (!hasSuiteModule(m.name) && typeof Plugins !== 'undefined' && typeof Plugins.dock === 'function') {
          ImGui.sameLine(0, 4);
          if (dockButton(ImGui, `${m.docked ? 'Float' : 'Dock'}##cc_dk_${m.name}`, m.docked, 52, 20)) {
            try {
              if (m.docked && typeof Plugins.undock === 'function') Plugins.undock(m.name);
              else Plugins.dock(m.name);
            } catch (e) {
              console.warn(`[command_center] Dock toggle failed for ${m.name}:`, e?.message || e);
            }
          }
        }
      }
    });
  });

  if (cfg.unifiedSquareBox === false) {
    const validSet = new Set(names);
    const openClassic = getOpenPluginDrawers().filter((nm) => validSet.has(nm));
    if (openClassic.length > 0) {
      gradientDivider(ImGui, { tone: 'gold', spacingY: 6 });
      for (let i = 0; i < openClassic.length; i++) {
        renderEmbeddedModuleCard(openClassic[i], true);
        ImGui.spacing();
      }
    }
  }
}

function drawThemeTile(preset, isActive) {
  withCard(
    ImGui,
    `cc_theme_tile_${preset.id}`,
    {
      title: preset.name,
      tone: isActive ? 'gold' : 'muted',
      badge: isActive ? 'ACTIVE' : undefined,
    },
    () => {
      const dl = typeof ImGui.getWindowDrawList === 'function' ? ImGui.getWindowDrawList() : null;
      if (dl && typeof ImGui.getCursorScreenPos === 'function' && typeof ImGui.dummy === 'function') {
        const pos = ImGui.getCursorScreenPos();
        const swatches = [
          preset.bgObsidian,
          preset.bgElevated,
          preset.gold,
          preset.emerald,
          preset.cyan,
          preset.crimson,
        ];
        const sw = 20;
        const sh = 13;
        const gap = 5;
        for (let i = 0; i < swatches.length; i++) {
          const x0 = pos.x + i * (sw + gap);
          dl.addRectFilled({ x: x0, y: pos.y + 1 }, { x: x0 + sw, y: pos.y + 1 + sh }, colorToU32(swatches[i]), 3);
          if (typeof dl.addRect === 'function') {
            dl.addRect({ x: x0, y: pos.y + 1 }, { x: x0 + sw, y: pos.y + 1 + sh }, colorToU32(PALETTE.border), 3);
          }
        }
        safeDummy(ImGui, swatches.length * (sw + gap), sh + 4);
      }
      uiWrappedText(ImGui, preset.desc, PALETTE.textMuted);
      uiTooltip(ImGui, preset.desc);
      if (
        uiButton(ImGui, isActive ? `Active Theme##cc_act_${preset.id}` : `Apply Theme##cc_apply_${preset.id}`, {
          variant: isActive ? 'primary' : 'secondary',
          tone: isActive ? 'gold' : 'cyan',
          active: isActive,
          fullWidth: true,
          height: 22,
        })
      ) {
        if (!isActive) applyThemePresetAndSave(preset.id, true);
      }
    }
  );
}

export function exportSuitePresetCode() {
  const allNames = listManageablePlugins();
  const enabledModules = [];
  for (let i = 0; i < allNames.length; i++) {
    if (isModuleEnabled(allNames[i])) enabledModules.push(allNames[i]);
  }
  const ea = Settings.get('entity_actions', {}) || {};
  const esp = Settings.get('esp', {}) || {};
  const pk = Settings.get('pickit', {}) || {};
  return encodeSuitePreset({
    themePreset: cfg.themePreset || getThemePreset(),
    activeActivityPreset: cfg.activeActivityPreset || '',
    enabledModules,
    cc: {
      hud: cfg.showHudBar !== false,
      mapStrip: cfg.showMapStateStrip !== false,
      hudLock: cfg.hudLocked !== false,
      toastsHidden: cfg.showToastsWhenHidden !== false,
      wa: cfg.waEnabled !== false,
      waScale: Number(cfg.waHudScale) || 1.0,
      sqBox: cfg.unifiedSquareBox !== false,
    },
    orb: {
      on: Boolean(ea.orbWalkerEnabled),
      aim: ea.orbWalkerAimMode || 'cursor_cone',
      dz: ea.orbWalkerDeadzonePx ?? 75,
      windup: ea.orbWalkerWindupMs ?? 160,
      moveWin: ea.orbWalkerMoveWindowMs ?? 140,
      move: ea.orbWalkerMoveMode || 'auto',
      key: ea.orbWalkerKey !== undefined ? ea.orbWalkerKey : null,
      dzBeh: ea.orbWalkerDeadzoneBehavior || 'stand_and_attack',
      act: ea.orbWalkerActivationMode || 'hold_key',
    },
    esp: {
      preset: esp.activeVisualPreset || '',
      prices: esp.showGroundItemPrices !== false,
      buffs: esp.showEliteBuffNameplates !== false,
      path: esp.showWorldObjectivePath !== false,
      lm: esp.showLargeMapOverlay !== false,
    },
    pk: pk.strictnessPreset ? { strict: pk.strictnessPreset } : null,
  });
}

export function importSuitePresetCode(code) {
  const decoded = decodeSuitePreset(code);
  if (!decoded.ok) return decoded;
  const p = decoded.preset;

  setThemePreset(p.th);
  const ccPatch = {
    themePreset: p.th,
    activeActivityPreset: p.ap || '',
    showHudBar: p.cc.hud,
    showMapStateStrip: p.cc.mapStrip,
    hudLocked: p.cc.hudLock,
    showToastsWhenHidden: p.cc.toastsHidden,
    waEnabled: p.cc.wa,
    waHudScale: p.cc.waScale,
    unifiedSquareBox: p.cc.sqBox,
  };
  Object.assign(cfg, ccPatch);
  setUnifiedBoxModeEnabled(p.cc.sqBox !== false);
  try {
    Settings.setMultiple(PLUGIN_NAME, ccPatch);
    if (typeof Settings.getRevision === 'function') {
      _lastCcSettingsRev = Settings.getRevision(PLUGIN_NAME);
    }
  } catch (e) {
    console.warn('[command_center] importSuitePresetCode cc save failed:', e?.message || e);
  }
  markWaCfgDirty();

  if (Array.isArray(p.en)) {
    const want = new Set(p.en);
    want.add(PLUGIN_NAME);
    const manageable = listManageablePlugins();
    const batch = [];
    for (let i = 0; i < manageable.length; i++) {
      const nm = manageable[i];
      if (nm === PLUGIN_NAME) continue;
      batch.push([nm, want.has(nm)]);
    }
    if (batch.length > 0) setSuiteModulesEnabledBatch(batch);
  }

  if (p.orb) {
    try {
      const orbPatch = {
        orbWalkerEnabled: p.orb.on,
        orbWalkerAimMode: p.orb.aim,
        orbWalkerDeadzonePx: p.orb.dz,
        orbWalkerWindupMs: p.orb.windup,
        orbWalkerMoveWindowMs: p.orb.moveWin,
        orbWalkerMoveMode: p.orb.move,
        orbWalkerDeadzoneBehavior: p.orb.dzBeh,
        orbWalkerActivationMode: p.orb.act || 'hold_key',
      };
      if (p.orb.key !== null && p.orb.key !== undefined) orbPatch.orbWalkerKey = p.orb.key;
      Settings.setMultiple('entity_actions', orbPatch);
    } catch (e) {
      console.warn('[command_center] importSuitePresetCode orb save failed:', e?.message || e);
    }
  }

  if (p.esp) {
    try {
      const espPatch = {
        showGroundItemPrices: p.esp.prices,
        showEliteBuffNameplates: p.esp.buffs,
        showWorldObjectivePath: p.esp.path,
        showLargeMapOverlay: p.esp.lm,
      };
      if (p.esp.preset) espPatch.activeVisualPreset = p.esp.preset;
      Settings.setMultiple('esp', espPatch);
    } catch (e) {
      console.warn('[command_center] importSuitePresetCode esp save failed:', e?.message || e);
    }
  }

  if (p.pk?.strict) {
    try {
      Settings.setMultiple('pickit', { strictnessPreset: p.pk.strict });
    } catch (e) {
      console.warn('[command_center] importSuitePresetCode pickit save failed:', e?.message || e);
    }
  }

  buildCommandPaletteEntries(true);
  return { ok: true, preset: p, summary: decoded.summary };
}

function drawShareablePresetCard() {
  withCard(ImGui, 'cc_preset_codec', { title: 'Shareable Suite Preset Code (Export / Import)', tone: 'gold' }, () => {
    uiWrappedText(
      ImGui,
      'Export or import a verifiable POE2SUITE-v1 code (theme, modules, HUD, Orb Walker, ESP & Pickit).',
      PALETTE.textDim
    );
    ImGui.spacing();
    if (
      uiButton(ImGui, 'Generate & Copy##cc_pre_exp', {
        variant: 'primary',
        tone: 'gold',
        height: 22,
        compact: true,
      })
    ) {
      const code = exportSuitePresetCode();
      _presetCodeInput = code;
      _presetCodePreviewRaw = '';
      if (typeof ImGui.setClipboardText === 'function') {
        try {
          ImGui.setClipboardText(code);
        } catch (_) {}
      }
      pushToast('Suite Code Copied', 'Shareable POE2SUITE-v1 code copied to clipboard.', 'gold', 2.4);
    }
    ImGui.sameLine(0, 6);
    if (
      uiButton(ImGui, 'Paste Clipboard##cc_pre_paste', {
        variant: 'secondary',
        tone: 'cyan',
        height: 22,
        compact: true,
      })
    ) {
      try {
        const clip = typeof ImGui.getClipboardText === 'function' ? String(ImGui.getClipboardText() || '').trim() : '';
        if (clip) {
          _presetCodeInput = clip;
          _presetCodePreviewRaw = '';
        }
      } catch (_) {}
    }

    const inpW = Math.max(180, getEffectiveAvailWidth(ImGui, 460));
    const res = uiTextInput(ImGui, '##cc_preset_code_in', _presetCodeInput, 'Paste POE2SUITE-v1-... code here', {
      width: inpW,
    });
    if (res.changed) {
      _presetCodeInput = res.value;
    }

    const trimmed = _presetCodeInput.trim();
    if (trimmed !== _presetCodePreviewRaw) {
      _presetCodePreviewRaw = trimmed;
      _presetCodePreview = trimmed ? decodeSuitePreset(trimmed) : null;
    }

    if (_presetCodePreview) {
      if (_presetCodePreview.ok) {
        uiBadge(ImGui, 'VALID CODE', 'emerald', { inline: true });
        uiWrappedText(ImGui, _presetCodePreview.summary, PALETTE.textPrimary);
        if (
          uiConfirmButton(ImGui, 'Apply Suite Code##cc_pre_apply', {
            variant: 'primary',
            tone: 'emerald',
            height: 22,
            width: 148,
          })
        ) {
          const applied = importSuitePresetCode(trimmed);
          if (applied.ok) {
            pushToast('Suite Code Applied', applied.summary, 'emerald', 3.0);
          } else {
            pushToast('Suite Code Error', applied.error || 'Import failed.', 'crimson', 3.0);
          }
        }
      } else {
        uiBadge(ImGui, 'INVALID CODE', 'crimson', { inline: true });
        uiWrappedText(ImGui, _presetCodePreview.error || 'Malformed share code.', PALETTE.crimson);
      }
    }
  });
}

function drawThemeAndHudStudioTab() {
  const presets = listThemePresets();
  const activeId = getThemePreset();

  sectionHeader(ImGui, 'Runic Theme Palette (2x2 Live Switcher)');
  const gridW = getEffectiveAvailWidth(ImGui, 520);
  withTable(ImGui, 'cc_theme_grid_2x2', 2, ImGui.TableFlags?.NoSavedSettings ?? 16, gridW, 0, () => {
    for (let i = 0; i < presets.length; i++) {
      ImGui.tableNextColumn();
      drawThemeTile(presets[i], presets[i].id === activeId);
    }
  });

  gradientDivider(ImGui, { tone: 'cyan', spacingY: 5 });

  withCard(ImGui, 'cc_hud_studio', { title: 'Floating Runic Telemetry Bar & Overlay Studio', tone: 'cyan' }, () => {
    const hudToggles = [
      [
        'showHudBar',
        'Show Floating Telemetry Bar',
        'cyan',
        'Translucent capsule with FPS, Zone, Life/ES, Wealth & Plugins.',
      ],
      [
        'showMapStateStrip',
        'Show Live Map-State Strip',
        'gold',
        'Combat-map strip displaying Tier/Lv, Mod Count, IIQ/IIR & Hazards.',
      ],
      [
        'hudLocked',
        'Lock HUD (100% Click-Through)',
        'gold',
        'Unlock while F12 menu is visible to drag the HUD capsule freely.',
      ],
      [
        'showToastsWhenHidden',
        'Critical Toasts When F12 Hidden',
        'emerald',
        'Keeps Chicken, Divine drop & Boss preload toasts visible in combat.',
      ],
    ];
    const hudTogMaxW = Math.max(120, getEffectiveAvailWidth(ImGui, 260) - 28);
    for (let i = 0; i < hudToggles.length; i++) {
      const [key, lbl, tone, tip] = hudToggles[i];
      const defVal = key === 'showMapStateStrip' || key === 'showToastsWhenHidden' ? cfg[key] !== false : !!cfg[key];
      const mv = getCachedMV(ImGui, `cc_hud_t_${key}`, defVal);
      if (uiToggle(ImGui, `${lbl}##cc_ht_${key}`, mv, { tone, maxWidth: hudTogMaxW })) {
        persistSetting(key, !!mv.value);
      }
      uiHelpMarker(ImGui, tip, { sameLine: true });
    }

    gradientDivider(ImGui, { tone: 'cyan', spacingY: 4 });
    sectionHeader(ImGui, 'Telemetry Capsule Segments');

    const segDefs = [
      ['hudSegFps', 'FPS Counter'],
      ['hudSegArea', 'Active Zone'],
      ['hudSegVitals', 'Life & ES Mini-Bars'],
      ['hudSegStatus', 'Sekhema / Channel / Bot State'],
      ['hudSegPlugins', 'Active Plugins Count'],
      ['hudSegWealth', 'Session Div/hr & Chaos/hr'],
      ['hudSegXp', 'Session XP % & Level ETA'],
      ['hudSegTheme', 'Active Theme Tag'],
    ];
    withTable(
      ImGui,
      'cc_hud_segs_tbl',
      2,
      ImGui.TableFlags?.NoSavedSettings ?? 16,
      getEffectiveAvailWidth(ImGui, 480),
      0,
      () => {
        for (let i = 0; i < segDefs.length; i++) {
          const [k, lbl] = segDefs[i];
          ImGui.tableNextColumn();
          const mv = getCachedMV(ImGui, `cc_seg_${k}`, !!cfg[k]);
          if (
            uiToggle(ImGui, `${lbl}##cc_s_${k}`, mv, {
              tone: 'gold',
              maxWidth: Math.max(100, Math.floor(getEffectiveAvailWidth(ImGui, 220))),
            })
          ) {
            persistSetting(k, !!mv.value);
          }
        }
      }
    );

    ImGui.spacing();
    ImGui.textDisabled(
      escImGui(`HUD Anchor: (${_hudPosState.x}, ${_hudPosState.y}) ${cfg.hudCustomPos ? '[Custom]' : '[Auto-Stacked]'}`)
    );
    if (getEffectiveAvailWidth(ImGui, 480) >= 430) ImGui.sameLine(0, 8);
    if (
      uiButton(ImGui, 'Reset Auto-Stack##cc_rst_hud', { variant: 'secondary', tone: 'gold', height: 22, compact: true })
    ) {
      resetHudToAutoStack();
      pushToast('HUD Position Reset', 'Snapped telemetry bar back to top-left auto-stack.', 'cyan', 2.4);
    }
  });

  gradientDivider(ImGui, { tone: 'gold', spacingY: 5 });
  drawShareablePresetCard();
}

function formatToastAge(ts) {
  const sec = Math.max(0, Math.round((Date.now() - Number(ts || 0)) / 1000));
  if (sec < 2) return 'just now';
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  return `${min}m ${sec % 60}s ago`;
}

export function formatWipeForensicsSummary(report) {
  if (!report || typeof report !== 'object') return 'No wipe report recorded.';
  const lines = [
    `[Wipe Forensics] Probable Killer: ${report.probableKiller || 'Unknown'}`,
    `Zone: ${report.areaName || report.areaId || '?'} | Frames: ${report.frameCount || 0} | Ruin: ${report.chaosRuinStacks || 0}/7`,
  ];
  const peakFrz = Number(report.peakFreezePct) || 0;
  if (report.killedWhileFrozen || peakFrz > 0) {
    lines.push(`Freeze: ${report.killedWhileFrozen ? 'FROZEN (100%)' : `${Math.round(peakFrz)}% peak`}`);
  }
  const fl = report.lastLivingFlaskState;
  if (fl && (fl.lifeKnown || fl.manaKnown)) {
    const parts = [];
    if (fl.lifeKnown) {
      parts.push(
        fl.lifeEmpty
          ? `Life: EMPTY (${fl.lifeCharges}/${fl.lifeMaxCharges})`
          : `Life: ${fl.lifeUsesLeft} uses (${fl.lifeCharges}/${fl.lifeMaxCharges})`
      );
    }
    if (fl.manaKnown) parts.push(`Mana: ${fl.manaCharges}/${fl.manaMaxCharges}`);
    lines.push(`Last Living Flasks (${fl.ageMs ?? 0}ms before death): ${parts.join(' | ')}`);
  }
  if (Array.isArray(report.overlappingEffects) && report.overlappingEffects.length > 0) {
    const effs = report.overlappingEffects
      .slice(0, 3)
      .map((e) => `${e.name}(${e.dist}u${e.overlap ? '!' : ''})`)
      .join(', ');
    lines.push(`Nearby Effects: ${effs}`);
  }
  if (Array.isArray(report.bossActions10s) && report.bossActions10s.length > 0) {
    const trail = report.bossActions10s
      .slice(-3)
      .map((b) => `${b.bossName}:${b.actionName || b.animationName}(${b.agoMs}ms)`)
      .join(' -> ');
    lines.push(`Boss Trail (10s): ${trail}`);
  }
  if (Array.isArray(report.nearestHostiles) && report.nearestHostiles.length > 0) {
    const h0 = report.nearestHostiles[0];
    lines.push(`Closest Hostile: ${h0.name || '?'} (${h0.dist}u${h0.actionName ? ` - ${h0.actionName}` : ''})`);
  }
  return lines.join('\n');
}

function drawAlertHistoryTab() {
  const history = getRecentToasts();
  const lastWipe = getLastWipeReport();

  if (lastWipe) {
    withCard(
      ImGui,
      'cc_wipe_forensics_card',
      { title: 'Latest Death Forensics (Wipe Ring Buffer)', tone: 'crimson' },
      () => {
        ImGui.textColored(PALETTE.crimson, escImGui(`Probable Killer: ${lastWipe.probableKiller || 'Unknown'}`));
        const wipeAreaKey = lastWipe.areaId || lastWipe.areaName || '';
        const zoneWipes = Number(lastWipe.zoneWipeCount) || (wipeAreaKey ? getZoneWipeCount(wipeAreaKey) : 0);
        ImGui.textDisabled(
          escImGui(
            `Zone: ${lastWipe.areaName || lastWipe.areaId || '?'} | Frames: ${lastWipe.frameCount || 0} | Ruin: ${lastWipe.chaosRuinStacks || 0}/7${zoneWipes > 0 ? ` | Wiped ${zoneWipes}x here` : ''}`
          )
        );
        const peakFrz = Number(lastWipe.peakFreezePct) || 0;
        const fl = lastWipe.lastLivingFlaskState;
        const wipeAvailW = getEffectiveAvailWidth(ImGui, 460);
        let wipeRowX = 0;
        if (zoneWipes > 0 && wipeAreaKey) {
          const zLbl = `WIPED ${zoneWipes}x`;
          wipeRowX = advanceInlineRow(wipeAvailW, wipeRowX, estimateCompactBtnWidth(zLbl), 6);
          uiBadge(ImGui, zLbl, 'crimson', { inline: false });
          wipeRowX = advanceInlineRow(wipeAvailW, wipeRowX, estimateCompactBtnWidth('Clear Zone Wipes'), 6);
          if (
            uiButton(ImGui, 'Clear Zone Wipes##cc_clr_zwipe', {
              variant: 'ghost',
              tone: 'muted',
              height: 20,
              compact: true,
            })
          ) {
            clearZoneWipeCount(wipeAreaKey);
            lastWipe.zoneWipeCount = 0;
          }
        }
        if (lastWipe.killedWhileFrozen || peakFrz >= 50) {
          const frzLbl = lastWipe.killedWhileFrozen ? 'FROZEN 100%' : `FREEZE ${Math.round(peakFrz)}%`;
          wipeRowX = advanceInlineRow(wipeAvailW, wipeRowX, estimateCompactBtnWidth(frzLbl), 6);
          uiBadge(ImGui, frzLbl, lastWipe.killedWhileFrozen ? 'crimson' : 'amber', { inline: false });
        }
        if (fl && fl.lifeKnown) {
          const flLbl = fl.lifeEmpty
            ? `LIFE FLASK EMPTY (${fl.lifeCharges}/${fl.lifeMaxCharges})`
            : `LIFE FLASK ${fl.lifeUsesLeft} USES (${fl.lifeCharges}/${fl.lifeMaxCharges})`;
          wipeRowX = advanceInlineRow(wipeAvailW, wipeRowX, estimateCompactBtnWidth(flLbl), 6);
          uiBadge(ImGui, flLbl, fl.lifeEmpty ? 'crimson' : 'emerald', { inline: false });
        }
        advanceInlineRow(wipeAvailW, wipeRowX, estimateCompactBtnWidth('Copy Wipe Report'), 8);
        if (
          uiButton(ImGui, 'Copy Wipe Report##cc_copy_wipe', {
            variant: 'secondary',
            tone: 'gold',
            height: 20,
            compact: true,
          })
        ) {
          if (setClipboardSafe(formatWipeForensicsSummary(lastWipe))) {
            pushToast('Wipe Forensics', 'Copied death forensics report to clipboard.', 'gold', 2.4);
          }
        }
        if (Array.isArray(lastWipe.overlappingEffects) && lastWipe.overlappingEffects.length > 0) {
          const effSummary = lastWipe.overlappingEffects
            .slice(0, 3)
            .map((e) => `${e.name}(${e.dist}u${e.overlap ? '!' : ''})`)
            .join(', ');
          drawWrappedTextColored(PALETTE.amber, escImGui(`Nearby Effects: ${effSummary}`));
        }
        if (Array.isArray(lastWipe.bossActions10s) && lastWipe.bossActions10s.length > 0) {
          const trailSummary = lastWipe.bossActions10s
            .slice(-3)
            .map((b) => `${b.bossName}:${b.actionName || b.animationName}(${b.agoMs}ms)`)
            .join(' -> ');
          drawWrappedTextColored(PALETTE.gold, escImGui(`Boss Trail (10s): ${trailSummary}`));
        }
        if (Array.isArray(lastWipe.nearestHostiles) && lastWipe.nearestHostiles.length > 0) {
          const h0 = lastWipe.nearestHostiles[0];
          drawWrappedTextColored(
            PALETTE.textSecondary,
            escImGui(`Closest Hostile: ${h0.name || '?'} (${h0.dist}u${h0.actionName ? ` - ${h0.actionName}` : ''})`)
          );
        }
      }
    );
    ImGui.spacing();
  }

  withCard(ImGui, 'cc_alerts_bar', { title: 'Runic Toast Notification Feed', tone: 'amber' }, () => {
    const alAvailW = getEffectiveAvailWidth(ImGui, 420);
    let alX = advanceInlineRow(alAvailW, 0, estimateCompactBtnWidth('Test Runic Toast') + 14, 8);
    if (uiButton(ImGui, 'Test Runic Toast##cc_test_toast', { variant: 'primary', tone: 'gold', height: 24 })) {
      const preset = THEME_PRESETS[getThemePreset()];
      pushToast(
        'Runic Command Center',
        `Theme: ${preset ? preset.name : getThemePreset()} - Always-on foreground toast stack verified!`,
        'gold',
        4.0
      );
    }
    alX = advanceInlineRow(alAvailW, alX, 114, 8);
    if (uiConfirmButton(ImGui, 'Clear Toasts##cc_clr_toasts', { variant: 'danger', height: 24, width: 108 })) {
      clearToasts();
    }
    advanceInlineRow(alAvailW, alX, 96, 8);
    uiBadge(ImGui, `${history.length} RECORDED`, history.length > 0 ? 'gold' : 'muted');
  });

  gradientDivider(ImGui, { tone: 'gold', spacingY: 5 });

  const childFlags = ImGui.ChildFlags?.Border ?? 1;
  const feedH = cfg.unifiedSquareBox !== false ? 180 : 0;
  withChild(ImGui, '##cc_alert_feed_scroll', 0, feedH, childFlags, 0, () => {
    if (history.length === 0) {
      uiEmptyState(ImGui, 'No Toasts Recorded Yet', 'Click "Test Runic Toast" above or play to capture alerts.', {
        icon: 'star',
        tone: 'amber',
      });
      return;
    }
    for (let i = history.length - 1; i >= 0; i--) {
      const item = history[i];
      if (!item) continue;
      uiBadge(ImGui, String(item.tone || 'info').toUpperCase(), item.tone || 'info', { inline: true });
      ImGui.textColored(PALETTE.goldBright, escImGui(item.title || 'Notice'));
      ImGui.sameLine();
      ImGui.textDisabled(escImGui(`(${formatToastAge(item.ts)})`));
      if (item.body) ImGui.textWrapped(escImGui(`  ${item.body}`));
      if (i > 0) gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 4 });
    }
  });
}

function fmtDuration(sec) {
  return formatSessionDuration(sec);
}

export function classifyDropWealthBucket(dropName) {
  const s = String(dropName || '');
  if (_RX_H0.test(s)) {
    return 'Currency';
  }
  if (_RX_H1.test(s)) return 'Maps & Keys';
  if (_RX_H2.test(s)) {
    return 'Augments & Craft';
  }
  if (_RX_H3.test(s)) return 'Fragments';
  return 'Gear & Uniques';
}

export function computeMarketSpread(buyPrice, sellPrice) {
  const b = Number(buyPrice);
  const s = Number(sellPrice);
  if (!Number.isFinite(b) || !Number.isFinite(s) || b <= 0 || s <= 0) {
    return { valid: false, diff: 0, spreadPct: 0, profitable: false };
  }
  const diff = s - b;
  const spreadPct = (diff / b) * 100;
  return {
    valid: true,
    diff: Math.round(diff * 100) / 100,
    spreadPct: Math.round(spreadPct * 10) / 10,
    profitable: spreadPct >= 2.0,
  };
}

function buildWealthCategorySegments(topDrops) {
  const buckets = {
    Currency: { label: 'Currency', value: 0, tone: 'gold' },
    'Maps & Keys': { label: 'Maps & Keys', value: 0, tone: 'cyan' },
    'Augments & Craft': { label: 'Augments & Craft', value: 0, tone: 'emerald' },
    Fragments: { label: 'Fragments', value: 0, tone: 'violet' },
    'Gear & Uniques': { label: 'Gear & Uniques', value: 0, tone: 'amber' },
  };
  for (let i = 0; i < topDrops.length; i++) {
    const d = topDrops[i];
    const ev = Math.max(0, Number(d?.chaosEv) || 0);
    if (ev <= 0) continue;
    const key = classifyDropWealthBucket(d?.name);
    buckets[key].value += ev;
  }
  return Object.values(buckets)
    .filter((b) => b.value > 0)
    .map((b) => ({ ...b, valueText: `${Math.round(b.value)} c` }));
}

function drawWealthLedgerTab() {
  const now = Date.now();
  const sum = getCachedLedgerSummary(now);
  const availW = getEffectiveAvailWidth(ImGui, 540);

  const hasCost = (Number(sum.totalEntryCostChaos) || 0) > 0;
  const shownDivHr = hasCost ? Number(sum.netDivPerHour) || 0 : sum.divPerHour;
  const shownChaosHr = hasCost ? Number(sum.netChaosPerHour) || 0 : sum.chaosPerHour;

  uiKpiStrip(
    ImGui,
    'cc_ledger_kpi',
    [
      {
        label: hasCost ? 'Net Div / hr' : 'Divine / hr',
        value: `${shownDivHr.toFixed(2)} Div`,
        sub: hasCost ? `${(Number(sum.netDiv) || 0).toFixed(2)} net` : `${sum.totalDiv.toFixed(2)} total`,
        tone: shownDivHr >= 1.5 ? 'gold' : 'info',
        icon: 'divine',
      },
      {
        label: hasCost ? 'Net Chaos / hr' : 'Chaos / hr',
        value: `${Math.round(shownChaosHr)} c`,
        sub: hasCost
          ? `${Math.round(Number(sum.netChaos) || 0)}c (cost ${Math.round(Number(sum.totalEntryCostChaos) || 0)}c)`
          : `${Math.round(sum.totalChaos)} c total`,
        tone: 'emerald',
        icon: 'chaos',
      },
      {
        label: 'Maps / hr',
        value: `${sum.mapsPerHour.toFixed(1)}`,
        sub: `${sum.completedCount} done | ${sum.totalBosses}B`,
        tone: 'cyan',
        icon: 'waystone',
      },
      {
        label: 'Avg Clear',
        value: sum.avgClearText || fmtDuration(sum.avgClearSec),
        sub: sum.activeRun ? `Zone ${sum.activeZoneText} | ${sum.totalDeaths}D` : `${sum.totalDeaths} deaths`,
        tone: sum.totalDeaths > 0 ? 'amber' : 'emerald',
        icon: 'star',
      },
    ],
    { width: availW }
  );

  if (sum.xpStats && sum.xpStats.hasData) {
    const xs = sum.xpStats;
    ImGui.textColored(
      PALETTE.violet,
      escImGui(
        `XP Pace: Lv ${xs.level} (${xs.levelPct.toFixed(1)}%) | ${xs.xpPerHourText} | Next Lv ETA: ${xs.etaText}${xs.xpLost > 0 ? ` | Lost ${xs.xpLost}` : ''}`
      )
    );
  }

  ImGui.spacing();

  withCard(ImGui, 'cc_ledger_ctrl', { tone: 'gold', title: 'Wealth Breakdown & Currency Ratio Converter' }, () => {
    const dropsRef = sum.topDrops || [];
    let segments;
    if (_ccWealthSegMemo.src === dropsRef) {
      segments = _ccWealthSegMemo.segments;
    } else {
      segments = buildWealthCategorySegments(dropsRef);
      _ccWealthSegMemo = { src: dropsRef, segments };
    }
    if (segments.length > 0) {
      ImGui.textDisabled('Session Wealth by Category:');
      uiStackedBar(ImGui, 'cc_wealth_stack', segments, {
        width: getEffectiveAvailWidth(ImGui, 500),
        height: 18,
        unit: 'c',
      });
      ImGui.spacing();
    }

    const shownDivRate = cfg.divineRateManual ? cfg.divineChaosRate || sum.divineChaosRate : sum.divineChaosRate;
    const mpEx = Number(POE2Cache.getMarketPrices?.()?.chaosByName?.['Exalted Orb'] || 5);
    const exRate = mpEx > 0 ? mpEx : 5;

    uiSliderFloat(
      ImGui,
      `Divine Price (${cfg.divineRateManual ? 'Manual' : 'Market Auto'})##cc_div_rate`,
      shownDivRate,
      20,
      400,
      {
        decimals: 0,
        suffix: ' c',
        defaultVal: 100,
        tone: 'gold',
        compact: true,
        onChange: (val) => {
          const rounded = Math.round(val);
          persistSetting('divineRateManual', true);
          persistSetting('divineChaosRate', rounded);
          SessionLedger.setDivineRate(rounded);
          invalidateLedgerCache();
        },
      }
    );

    const wlAvailW = getEffectiveAvailWidth(ImGui, 480);
    const calcRes = uiTextInput(ImGui, '##cc_ratio_qty', _ratioCalcAmount, 'Qty (Div)', {
      width: 78,
      inlineLabel: 'Calc Div:',
    });
    if (calcRes.changed) _ratioCalcAmount = calcRes.value;
    const qty = Math.max(0, Number(_ratioCalcAmount) || 0);
    const eqChaos = qty * shownDivRate;
    const eqExalt = eqChaos / exRate;
    const eqText = `= ${Math.round(eqChaos)} c  |  ${Math.round(eqExalt)} Ex  (1 Ex = ${exRate.toFixed(1)}c)`;
    advanceInlineRow(wlAvailW, 148, Math.ceil(eqText.length * 6.8), 8);
    ImGui.textColored(PALETTE.goldBright, escImGui(eqText));

    let spRowX = 128;
    const buyRes = uiTextInput(ImGui, '##cc_mkt_buy', _spreadBuyInput, 'Buy', { width: 60, inlineLabel: 'Exch Buy:' });
    if (buyRes.changed) _spreadBuyInput = buyRes.value;
    spRowX = advanceInlineRow(wlAvailW, spRowX, 102, 6);
    const sellRes = uiTextInput(ImGui, '##cc_mkt_sell', _spreadSellInput, 'Sell', { width: 60, inlineLabel: 'Sell:' });
    if (sellRes.changed) _spreadSellInput = sellRes.value;
    const sp = computeMarketSpread(_spreadBuyInput, _spreadSellInput);
    if (sp.valid) {
      const spTxt = `${sp.diff >= 0 ? '+' : ''}${sp.spreadPct.toFixed(1)}% (${sp.diff >= 0 ? '+' : ''}${sp.diff})`;
      advanceInlineRow(wlAvailW, spRowX, Math.ceil(spTxt.length * 6.8 + 16), 8);
      uiBadge(ImGui, spTxt, sp.profitable ? 'emerald' : sp.diff >= 0 ? 'amber' : 'crimson');
    }

    ImGui.spacing();
    let costRowX = 136;
    ImGui.textDisabled('Map Investment Cost:');
    costRowX = advanceInlineRow(wlAvailW, costRowX, estimateCompactBtnWidth('+5c'), 6);
    if (uiButton(ImGui, '+5c##cc_cost_5', { variant: 'secondary', tone: 'amber', height: 20, compact: true })) {
      if (SessionLedger.recordEntryCost(5)) {
        invalidateLedgerCache();
        pushToast('Map Cost +5c', 'Recorded 5c Waystone/Tablet investment on active run.', 'amber', 2.0);
      }
    }
    costRowX = advanceInlineRow(wlAvailW, costRowX, estimateCompactBtnWidth('+15c'), 4);
    if (uiButton(ImGui, '+15c##cc_cost_15', { variant: 'secondary', tone: 'amber', height: 20, compact: true })) {
      if (SessionLedger.recordEntryCost(15)) {
        invalidateLedgerCache();
        pushToast('Map Cost +15c', 'Recorded 15c map investment on active run.', 'amber', 2.0);
      }
    }
    costRowX = advanceInlineRow(wlAvailW, costRowX, estimateCompactBtnWidth('+50c'), 4);
    if (uiButton(ImGui, '+50c##cc_cost_50', { variant: 'secondary', tone: 'gold', height: 20, compact: true })) {
      if (SessionLedger.recordEntryCost(50)) {
        invalidateLedgerCache();
        pushToast('Map Cost +50c', 'Recorded 50c juiced map investment on active run.', 'gold', 2.0);
      }
    }
    advanceInlineRow(wlAvailW, costRowX, estimateCompactBtnWidth('Rebase Bag'), 8);
    if (
      uiButton(ImGui, 'Rebase Bag##cc_inv_rebase', { variant: 'secondary', tone: 'cyan', height: 20, compact: true })
    ) {
      const inv = getSafeMainInventory();
      if (inv) {
        const n = SessionLedger.rebaseInventorySnapshot(inv.items);
        pushToast('Bag Snapshot Rebased', `Baseline locked (${n} stacked entries).`, 'cyan', 2.2);
      }
    }
    const autoSnapMV = getCachedMV(ImGui, 'cc_auto_snap_loot', !!cfg.autoSnapshotLoot);
    if (
      uiToggle(ImGui, 'Auto-Snapshot Bag (2.5s)##cc_auto_snap', autoSnapMV, {
        tone: 'cyan',
        help: 'Auto-Snapshot mode: polls player bag every 2.5s in combat maps (auto-rebases on zone entry with 2-tick anti-blip filter). Enable for manual or Orb-Walker looting.',
      })
    ) {
      const next = !!autoSnapMV.value;
      persistSetting('autoSnapshotLoot', next);
      if (next) {
        const inv = getSafeMainInventory();
        if (inv) SessionLedger.rebaseInventorySnapshot(inv.items);
      }
    }

    ImGui.spacing();
    const actAvailW = getEffectiveAvailWidth(ImGui, 460);
    let actRowX = 0;
    if (cfg.divineRateManual) {
      actRowX = advanceInlineRow(actAvailW, actRowX, estimateCompactBtnWidth('Sync Market'), 6);
      if (
        uiButton(ImGui, 'Sync Market##cc_div_auto', { variant: 'secondary', tone: 'cyan', height: 22, compact: true })
      ) {
        persistSetting('divineRateManual', false);
        if (typeof SessionLedger.resetDivineRateToMarket === 'function') SessionLedger.resetDivineRateToMarket();
        invalidateLedgerCache();
        pushToast('Divine Rate Synced', 'Restored live market_prices.json Divine Orb pricing.', 'cyan', 2.4);
      }
    }
    actRowX = advanceInlineRow(actAvailW, actRowX, 102, 6);
    if (uiConfirmButton(ImGui, 'New Session##cc_led_new', { variant: 'danger', height: 22, width: 102 })) {
      SessionLedger.newSession(now);
      invalidateLedgerCache();
      pushToast('New Session Started', 'Previous runs archived to session ledger.', 'gold', 3.0);
    }
    actRowX = advanceInlineRow(actAvailW, actRowX, estimateCompactBtnWidth('Copy CSV'), 6);
    if (uiButton(ImGui, 'Copy CSV##cc_led_csv', { variant: 'secondary', tone: 'emerald', height: 22, compact: true })) {
      const csv = SessionLedger.exportCsv(now);
      setClipboardSafe(csv);
      pushToast('Session CSV Copied', `${sum.totalRunCount} runs copied to clipboard.`, 'emerald', 2.8);
    }
    actRowX = advanceInlineRow(actAvailW, actRowX, estimateCompactBtnWidth('Copy JSON'), 6);
    if (uiButton(ImGui, 'Copy JSON##cc_led_json', { variant: 'secondary', tone: 'cyan', height: 22, compact: true })) {
      const js = SessionLedger.exportJson(now);
      setClipboardSafe(js);
      pushToast('Session JSON Copied', 'Full wealth snapshot copied to clipboard.', 'cyan', 2.8);
    }
    advanceInlineRow(actAvailW, actRowX, estimateCompactBtnWidth('Copy Summary'), 6);
    if (
      uiButton(ImGui, 'Copy Summary##cc_led_sum', { variant: 'secondary', tone: 'gold', height: 22, compact: true })
    ) {
      const txt = SessionLedger.formatSessionSummary(now);
      setClipboardSafe(txt);
      pushToast('Summary Copied', txt.slice(0, 72), 'gold', 2.6);
    }
  });

  if (sum.activeRun) {
    const ar = sum.activeRun;
    infoCard(
      ImGui,
      `Active Map Run - ${ar.areaName}`,
      [
        ['Area / Level', `${ar.areaId || 'map'} (ilvl ${ar.areaLevel || '?'})`, 'gold'],
        [
          'Active Timer',
          `${fmtDuration(ar.liveActiveSec)} ${sum.inMapArea ? '(RUNNING)' : '(PAUSED IN HIDEOUT)'}`,
          sum.inMapArea ? 'ok' : 'warn',
        ],
        [
          'Map Loot EV',
          `${Math.round(ar.chaosEv || 0)} c (${(ar.divEv || 0).toFixed(2)} Div) | ${ar.pickups || 0} drops`,
          'gold',
        ],
        [
          'Objectives',
          `Boss=${ar.bossKilled ? 'SLAIN' : 'ALIVE'} | Deaths=${ar.deaths || 0} | Done=${ar.completed ? 'YES' : 'NO'}`,
          ar.bossKilled ? 'ok' : 'info',
        ],
      ],
      { tone: sum.inMapArea ? 'emerald' : 'amber' }
    );
  }

  withCard(ImGui, 'cc_ledger_drops', { tone: 'gold', title: `Top Drops This Session (${sum.topDrops.length})` }, () => {
    if (sum.topDrops.length === 0) {
      uiEmptyState(ImGui, 'No Loot Pickups Recorded', 'Enable Pickit or run maps to populate session wealth.', {
        icon: 'divine',
        tone: 'gold',
        height: 82,
      });
    } else {
      const flags =
        (ImGui.TableFlags?.BordersInnerH ?? 128) |
        (ImGui.TableFlags?.RowBg ?? 64) |
        (ImGui.TableFlags?.SizingStretchProp ?? 24576) |
        (ImGui.TableFlags?.NoSavedSettings ?? 16);
      const colFixed = ImGui.TableColumnFlags?.WidthFixed ?? 16;
      const colStretch = ImGui.TableColumnFlags?.WidthStretch ?? 8;
      withTable(ImGui, 'cc_top_drops_tbl', 4, flags, getEffectiveAvailWidth(ImGui, 500), 0, () => {
        const sorter = uiSortableTableHeader(
          ImGui,
          'cc_drops_sort',
          [
            { id: 'name', label: 'Item', flags: colStretch, width: 1.0 },
            { id: 'count', label: 'Qty', flags: colFixed, width: 46, defaultAsc: false },
            { id: 'chaosEv', label: 'Chaos EV', flags: colFixed, width: 76, defaultAsc: false },
            { id: 'div', label: 'Divine', flags: colFixed, width: 62, defaultAsc: false },
          ],
          _dropsSortState
        );
        let sorted;
        if (
          _ccDropsSortMemo.src === sum.topDrops &&
          _ccDropsSortMemo.colIdx === sorter.colIdx &&
          _ccDropsSortMemo.asc === sorter.asc
        ) {
          sorted = _ccDropsSortMemo.sorted;
        } else {
          sorted = sorter.sort(sum.topDrops, {
            name: (d) => d.name,
            count: (d) => Number(d.count) || 0,
            chaosEv: (d) => Number(d.chaosEv) || 0,
            div: (d) => (Number(d.chaosEv) || 0) / sum.divineChaosRate,
          });
          _ccDropsSortMemo = { src: sum.topDrops, colIdx: sorter.colIdx, asc: sorter.asc, sorted };
        }
        for (let i = 0; i < Math.min(sorted.length, 15); i++) {
          const d = sorted[i];
          const div = (d.chaosEv || 0) / sum.divineChaosRate;
          const col = div >= 1.0 ? PALETTE.goldBright : d.chaosEv >= 10 ? PALETTE.emerald : PALETTE.textPrimary;
          ImGui.tableNextRow();
          ImGui.tableNextColumn();
          ImGui.textColored(col, escImGui(d.name));
          ImGui.tableNextColumn();
          ImGui.text(escImGui(`x${d.count}`));
          ImGui.tableNextColumn();
          ImGui.textColored(col, escImGui(`${d.chaosEv.toFixed(1)} c`));
          ImGui.tableNextColumn();
          ImGui.text(escImGui(div >= 0.01 ? `${div.toFixed(2)} D` : '-'));
        }
      });
    }
  });

  withCard(ImGui, 'cc_ledger_runs', { tone: 'info', title: `Completed Map Runs (${sum.completedCount})` }, () => {
    const searchRes = uiSearchBox(ImGui, '##cc_led_search', _ledgerSearchQuery, 'Filter maps by name or area ID...');
    if (searchRes && searchRes.changed) _ledgerSearchQuery = String(searchRes.value ?? '');
    const q = _ledgerSearchQuery.trim().toLowerCase();

    let filtered;
    if (_ccRunsSortMemo.src === sum.completedRuns && _ccRunsSortMemo.q === q) {
      filtered = _ccRunsSortMemo.filtered;
    } else {
      filtered = [];
      for (let i = sum.completedRuns.length - 1; i >= 0; i--) {
        const r = sum.completedRuns[i];
        if (
          q &&
          !String(r.areaName || '')
            .toLowerCase()
            .includes(q) &&
          !String(r.areaId || '')
            .toLowerCase()
            .includes(q)
        ) {
          continue;
        }
        filtered.push(r);
      }
      _ccRunsSortMemo = { src: sum.completedRuns, q, colIdx: -1, asc: false, filtered, sorted: filtered };
    }
    if (filtered.length === 0) {
      ImGui.textColored(PALETTE.textMuted, q ? 'No runs match filter.' : 'Complete a map to populate run history.');
    } else {
      const flags =
        (ImGui.TableFlags?.BordersInnerH ?? 128) |
        (ImGui.TableFlags?.RowBg ?? 64) |
        (ImGui.TableFlags?.SizingStretchProp ?? 24576) |
        (ImGui.TableFlags?.NoSavedSettings ?? 16);
      const colFixed = ImGui.TableColumnFlags?.WidthFixed ?? 16;
      const colStretch = ImGui.TableColumnFlags?.WidthStretch ?? 8;
      const runsAvailW = getEffectiveAvailWidth(ImGui, 500);
      const compactRuns = runsAvailW < 460;
      const runsColCount = compactRuns ? 4 : 5;
      const runsCols = compactRuns
        ? [
            { id: 'areaName', label: 'Map', flags: colStretch, width: 1.0 },
            { id: 'activeMs', label: 'Time', flags: colFixed, width: 52, defaultAsc: false },
            { id: 'chaosEv', label: 'EV', flags: colFixed, width: 62, defaultAsc: false },
            { id: 'status', label: 'Status', flags: colFixed, width: 86 },
          ]
        : [
            { id: 'areaName', label: 'Map', flags: colStretch, width: 1.0 },
            { id: 'activeMs', label: 'Time', flags: colFixed, width: 54, defaultAsc: false },
            { id: 'chaosEv', label: 'EV', flags: colFixed, width: 66, defaultAsc: false },
            { id: 'pickups', label: 'Drops', flags: colFixed, width: 48, defaultAsc: false },
            { id: 'status', label: 'Status', flags: colFixed, width: 84 },
          ];
      withTable(ImGui, `cc_runs_tbl_${runsColCount}`, runsColCount, flags, runsAvailW, 0, () => {
        const sorter = uiSortableTableHeader(ImGui, `cc_runs_sort_${runsColCount}`, runsCols, _runsSortState);
        let sorted;
        if (
          _ccRunsSortMemo.src === sum.completedRuns &&
          _ccRunsSortMemo.q === q &&
          _ccRunsSortMemo.colIdx === sorter.colIdx &&
          _ccRunsSortMemo.asc === sorter.asc
        ) {
          sorted = _ccRunsSortMemo.sorted;
        } else {
          sorted = sorter.sort(filtered, {
            areaName: (r) => r.areaName || r.areaId || '',
            activeMs: (r) => Number(r.activeMs) || 0,
            chaosEv: (r) => Number(r.chaosEv) || 0,
            pickups: (r) => Number(r.pickups) || 0,
            status: (r) => (r.bossKilled ? 'BOSS' : r.completed ? 'CLEAR' : 'PARTIAL'),
          });
          _ccRunsSortMemo = {
            src: sum.completedRuns,
            q,
            colIdx: sorter.colIdx,
            asc: sorter.asc,
            filtered,
            sorted,
          };
        }
        for (let i = 0; i < Math.min(sorted.length, 25); i++) {
          const r = sorted[i];
          const sec = (Number(r.activeMs) || 0) / 1000;
          const ev = Number(r.chaosEv) || 0;
          const statusTxt = r.bossKilled ? 'BOSS' : r.completed ? 'CLEAR' : 'PARTIAL';
          const statusCol =
            r.deaths > 0 ? PALETTE.crimson : r.bossKilled || r.completed ? PALETTE.emerald : PALETTE.amber;
          ImGui.tableNextRow();
          ImGui.tableNextColumn();
          ImGui.text(escImGui(r.areaName || r.areaId || '?'));
          ImGui.tableNextColumn();
          ImGui.text(escImGui(fmtDuration(sec)));
          ImGui.tableNextColumn();
          ImGui.textColored(ev >= 20 ? PALETTE.goldBright : PALETTE.textPrimary, escImGui(`${ev.toFixed(1)} c`));
          if (!compactRuns) {
            ImGui.tableNextColumn();
            ImGui.text(escImGui(String(r.pickups || 0)));
          }
          ImGui.tableNextColumn();
          ImGui.textColored(statusCol, escImGui(r.deaths > 0 ? `${statusTxt} (${r.deaths}D)` : statusTxt));
        }
      });
    }
  });

  if (typeof SessionLedger.getDropTimeline === 'function') {
    const tlGen = Number(sum.timelineGeneration) || 0;
    const tlCount = Number(sum.dropTimelineCount) || 0;
    const tlUniques = Number(sum.uniqueDropCount) || 0;
    const tlTitle = tlUniques > 0 ? `Drop Timeline (${tlCount} | ${tlUniques} Uniques)` : `Drop Timeline (${tlCount})`;
    withCard(ImGui, 'cc_ledger_timeline', { tone: 'amber', title: tlTitle }, () => {
      const chipRes = uiChipGroup(ImGui, 'cc_tl_mode', TIMELINE_FILTER_CHIPS, _timelineFilterMode, {
        multi: false,
        tone: 'amber',
      });
      if (chipRes && chipRes.changed) {
        _timelineFilterMode = String(chipRes.selected || 'all');
      }
      const tlSrch = uiSearchBox(ImGui, '##cc_tl_search', _timelineSearchQuery, 'Search drops by item or zone...');
      if (tlSrch && tlSrch.changed) _timelineSearchQuery = String(tlSrch.value ?? '');
      const tq = _timelineSearchQuery.trim().toLowerCase();

      if (_ccTimelineMemo.gen !== tlGen || _ccTimelineMemo.q !== tq || _ccTimelineMemo.mode !== _timelineFilterMode) {
        const snap = SessionLedger.getDropTimeline({
          query: tq,
          uniquesOnly: _timelineFilterMode === 'uniques',
          minChaos: _timelineFilterMode === 'notable' ? 5 : 0,
          limit: 30,
          newestFirst: true,
        });
        _ccTimelineMemo = {
          gen: tlGen,
          q: tq,
          mode: _timelineFilterMode,
          entries: snap.entries || [],
          total: snap.total || 0,
          uniqueCount: snap.uniqueCount || 0,
        };
      }

      if (_ccTimelineMemo.entries.length === 0) {
        ImGui.textColored(
          PALETTE.textMuted,
          tq || _timelineFilterMode !== 'all'
            ? 'No timeline drops match filter.'
            : 'Notable ground drops (>= 5c) and Uniques log here automatically (deduped by entity ID).'
        );
      } else {
        const flags =
          (ImGui.TableFlags?.BordersInnerH ?? 128) |
          (ImGui.TableFlags?.RowBg ?? 64) |
          (ImGui.TableFlags?.SizingStretchProp ?? 24576) |
          (ImGui.TableFlags?.NoSavedSettings ?? 16);
        const colFixed = ImGui.TableColumnFlags?.WidthFixed ?? 16;
        const colStretch = ImGui.TableColumnFlags?.WidthStretch ?? 8;
        withTable(ImGui, 'cc_tl_tbl', 4, flags, getEffectiveAvailWidth(ImGui, 500), 0, () => {
          ImGui.tableSetupColumn('Item', colStretch, 1.0);
          ImGui.tableSetupColumn('Zone', colFixed, 108);
          ImGui.tableSetupColumn('EV', colFixed, 58);
          ImGui.tableSetupColumn('Age', colFixed, 46);
          ImGui.tableHeadersRow();
          for (let i = 0; i < _ccTimelineMemo.entries.length; i++) {
            const d = _ccTimelineMemo.entries[i];
            const isUniq = Number(d.rarity) === 3;
            const col = isUniq
              ? PALETTE.goldBright
              : (Number(d.chaosEv) || 0) >= 20
                ? PALETTE.emerald
                : PALETTE.textPrimary;
            const qtyTag = (Number(d.count) || 1) > 1 ? ` x${d.count}` : '';
            const newTag = d.firstSeenUnique ? '[NEW] ' : '';
            const ageSec = Math.max(0, Math.floor((now - (Number(d.ts) || now)) / 1000));
            const ageTxt =
              ageSec < 60
                ? `${ageSec}s`
                : ageSec < 3600
                  ? `${Math.floor(ageSec / 60)}m`
                  : `${Math.floor(ageSec / 3600)}h`;
            ImGui.tableNextRow();
            ImGui.tableNextColumn();
            ImGui.textColored(col, escImGui(`${newTag}${d.name}${qtyTag}`));
            ImGui.tableNextColumn();
            ImGui.textDisabled(escImGui(d.zone || d.areaCode || '-'));
            ImGui.tableNextColumn();
            ImGui.textColored(col, escImGui((Number(d.chaosEv) || 0) > 0 ? `${Number(d.chaosEv).toFixed(1)}c` : '-'));
            ImGui.tableNextColumn();
            ImGui.textDisabled(escImGui(ageTxt));
          }
        });
      }
    });
  }
}

function maybeRunAutoOffsetAuditOnce() {
  if (_autoOffsetAuditDone || POE2Cache.inLoadingTransition) return;
  const rawPoe = typeof POE2Cache.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() : poe2;
  if (!rawPoe || typeof rawPoe.readMemory !== 'function' || typeof rawPoe.getInGameState !== 'function') return;
  if (!isInGameMemorySafe(rawPoe)) return;
  const area = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  if (area && area.isLoaded === false) return;
  let igs;
  try {
    igs = rawPoe.getInGameState() || 0;
  } catch (_) {
    igs = 0;
  }
  if (!isUserPtr(igs)) return;
  _autoOffsetAuditDone = true;
  const audit = executeOffsetHealthAudit(false);
  if (audit && audit.overall === 'DRIFT') {
    pushToast(
      'PoE2 Patch Drift Detected',
      `${audit.driftCount} offset channel(s) drifted -- open Perf & Alerts to copy audit report.`,
      'crit',
      5.0
    );
  }
}

function drawSuiteModuleErrorsCard(suiteErrors) {
  if (!Array.isArray(suiteErrors) || suiteErrors.length === 0) return;
  let totalHits = 0;
  for (let i = 0; i < suiteErrors.length; i++) totalHits += suiteErrors[i].errorCount;
  withCard(
    ImGui,
    'cc_mod_err_card',
    {
      tone: 'crimson',
      title: 'Module Runtime Errors',
      badge: `${suiteErrors.length} MOD / ${totalHits} HIT${totalHits === 1 ? '' : 'S'}`,
    },
    () => {
      if (
        uiButton(ImGui, 'Clear All Module Errors##cc_clr_all_errs', {
          variant: 'secondary',
          tone: 'amber',
          height: 20,
          compact: true,
        })
      ) {
        clearAllSuiteModuleErrors();
        pushToast('Module Health Cleared', 'Reset runtime error counters for all suite modules.', 'ok', 2.2);
      }
      ImGui.spacing();
      const flags =
        (ImGui.TableFlags?.BordersInnerH ?? 128) |
        (ImGui.TableFlags?.RowBg ?? 64) |
        (ImGui.TableFlags?.SizingStretchProp ?? 24576) |
        (ImGui.TableFlags?.NoSavedSettings ?? 16);
      const colFixed = ImGui.TableColumnFlags?.WidthFixed ?? 16;
      const colStretch = ImGui.TableColumnFlags?.WidthStretch ?? 8;
      withTable(ImGui, 'cc_mod_err_tbl', 4, flags, getEffectiveAvailWidth(ImGui, 500), 0, () => {
        ImGui.tableSetupColumn('Module', colFixed, 108);
        ImGui.tableSetupColumn('Hook', colFixed, 68);
        ImGui.tableSetupColumn('Hits', colFixed, 38);
        ImGui.tableSetupColumn('Last Error', colStretch, 1.0);
        ImGui.tableHeadersRow();
        for (let i = 0; i < suiteErrors.length; i++) {
          const err = suiteErrors[i];
          ImGui.tableNextRow();
          ImGui.tableNextColumn();
          ImGui.textColored(PALETTE.crimson, escImGui(err.name));
          ImGui.tableNextColumn();
          ImGui.text(escImGui(err.lastErrorHook || 'runtime'));
          ImGui.tableNextColumn();
          ImGui.text(String(err.errorCount));
          ImGui.tableNextColumn();
          ImGui.textWrapped(escImGui(err.lastError || 'Unknown error'));
        }
      });
    }
  );
  ImGui.spacing();
}

function executeOffsetHealthAudit(notify = true) {
  const rawPoe = typeof POE2Cache.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() : poe2;
  _offsetHealthAudit = runOffsetHealthAudit(rawPoe || poe2, POE2Cache);
  if (notify && _offsetHealthAudit) {
    const tone =
      _offsetHealthAudit.overall === 'OK' ? 'emerald' : _offsetHealthAudit.overall === 'DRIFT' ? 'crit' : 'amber';
    pushToast(`Offset Health: ${_offsetHealthAudit.overall}`, _offsetHealthAudit.summary, tone, 3.6);
  }
  return _offsetHealthAudit;
}

function statusToTone(status) {
  if (status === 'OK') return 'emerald';
  if (status === 'DRIFT') return 'crimson';
  if (status === 'WARN' || status === 'OFFLINE') return 'amber';
  return 'muted';
}

function drawOffsetHealthCard() {
  const audit = _offsetHealthAudit;
  const cardTone = audit ? statusToTone(audit.overall) : 'gold';
  withCard(
    ImGui,
    'cc_offset_health_card',
    {
      tone: cardTone,
      title: 'PoE2 1.0 Offset & Patch-Drift Health Check',
      badge: audit ? `${audit.overall} (${audit.okCount}/${audit.totalChannels})` : 'ON-DEMAND',
    },
    () => {
      if (
        uiButton(ImGui, 'Run 6-Channel Health Audit##cc_run_oh', {
          variant: 'primary',
          tone: 'gold',
          height: 22,
          compact: true,
        })
      ) {
        executeOffsetHealthAudit(true);
      }
      uiHelpMarker(
        ImGui,
        'Read-only 6-channel probe verifying InGameState, AreaInstance +0x0CC, live Stats.dat, Actor +0x510 Freeze, Life +0x1B0, and GameUi +0x308.',
        { sameLine: true }
      );
      if (audit) {
        if (getEffectiveAvailWidth(ImGui, 480) >= 440) ImGui.sameLine(0, 8);
        if (
          uiButton(ImGui, 'Copy Audit Report##cc_copy_oh', {
            variant: 'secondary',
            tone: 'cyan',
            height: 22,
            compact: true,
          })
        ) {
          const rpt = formatOffsetHealthReport(audit);
          setClipboardSafe(rpt);
          pushToast(
            'Offset Report Copied',
            `${audit.overall}: ${audit.channels.length} channel(s) copied.`,
            'cyan',
            2.4
          );
        }
        ImGui.spacing();
        const sumCol =
          audit.overall === 'OK' ? PALETTE.emerald : audit.overall === 'DRIFT' ? PALETTE.crimson : PALETTE.amber;
        uiWrappedText(ImGui, audit.summary, sumCol);

        const flags =
          (ImGui.TableFlags?.BordersInnerH ?? 128) |
          (ImGui.TableFlags?.RowBg ?? 64) |
          (ImGui.TableFlags?.SizingStretchProp ?? 24576) |
          (ImGui.TableFlags?.NoSavedSettings ?? 16);
        const colFixed = ImGui.TableColumnFlags?.WidthFixed ?? 16;
        const colStretch = ImGui.TableColumnFlags?.WidthStretch ?? 8;
        withTable(ImGui, 'cc_offset_health_tbl', 3, flags, getEffectiveAvailWidth(ImGui, 500), 0, () => {
          ImGui.tableSetupColumn('Channel', colFixed, 145);
          ImGui.tableSetupColumn('Status', colFixed, 64);
          ImGui.tableSetupColumn('Observation', colStretch, 1.0);
          ImGui.tableHeadersRow();
          for (let i = 0; i < audit.channels.length; i++) {
            const c = audit.channels[i];
            ImGui.tableNextRow();
            ImGui.tableNextColumn();
            ImGui.text(escImGui(c.label));
            ImGui.tableNextColumn();
            uiBadge(ImGui, c.status, statusToTone(c.status));
            ImGui.tableNextColumn();
            ImGui.textWrapped(escImGui(c.detail));
          }
        });
      } else {
        ImGui.textDisabled(
          'Click above (or Ctrl+K -> Offset Health Check) after a PoE2 patch to verify live struct reads.'
        );
      }
    }
  );
}

const RUNTIME_DIAG_REFRESH_MS = 1000;
const _rtDiag = { at: 0, gc: '', writers: '', why: '' };
function _refreshRuntimeDiag(now) {
  _rtDiag.at = now;
  const g = getGcHookState();
  const mb = g.heapBytes >= 0 ? (g.heapBytes / 1048576).toFixed(1) + ' MB' : 'n/a';
  _rtDiag.gc =
    'GC hook: gc=' +
    (g.gc ? 'yes' : 'no') +
    ' maybegc=' +
    (g.maybegc ? 'yes' : 'no') +
    ' minorgc=' +
    (g.minorgc ? 'yes' : 'no') +
    ' | full GCs ' +
    g.fullGcs +
    ' | heap ' +
    mb;
  let w = '';
  const pr = typeof PerfProfiler.getPauseReason === 'function' ? PerfProfiler.getPauseReason() : '';
  if (pr) w = 'profiler PAUSED: ' + pr;
  const list = listDiagThrottles();
  for (let i = 0; i < list.length; i++) {
    const s = list[i].state();
    if (s.label === 'profiler') continue;
    w +=
      (w ? ' | ' : '') + s.label + (s.paused ? ' PAUSED: ' + s.reason : ' ok (last ' + s.lastCostMs.toFixed(1) + 'ms)');
  }
  _rtDiag.writers = w ? 'Writers: ' + w : 'Writers: ok';
  const tr = getRotationStepReasons();
  let why = '';
  if (tr) {
    for (let i = 0; i < tr.size && i < 12; i++) {
      if (!tr.names[i]) continue;
      why += (why ? ' | ' : '') + (i + 1) + '.' + String(tr.names[i]).slice(0, 14) + '=' + (tr.codes[i] || '-');
    }
  }
  _rtDiag.why = why ? 'Why-not-cast: ' + why : 'Why-not-cast: (no rotation activity)';
}

const _rtDiagCardOpts = { tone: 'cyan', title: 'Runtime Diagnostics' };
function _drawRtDiagBody() {
  uiWrappedText(ImGui, _rtDiag.gc, PALETTE.textDim);
  uiWrappedText(ImGui, _rtDiag.writers, PALETTE.textDim);
  uiWrappedText(ImGui, _rtDiag.why, PALETTE.textDim);
}

function drawRuntimeDiagCard() {
  const now = Date.now();
  if (isRefreshDue(now, _rtDiag.at, RUNTIME_DIAG_REFRESH_MS)) _refreshRuntimeDiag(now);
  withCard(ImGui, 'cc_rt_diag', _rtDiagCardOpts, _drawRtDiagBody);
}

function drawPerformanceProfilerTab() {
  drawOffsetHealthCard();
  ImGui.spacing();
  drawRuntimeDiagCard();
  ImGui.spacing();

  withCard(ImGui, 'cc_perf_ctrl', { tone: 'cyan', title: 'Microsecond Frame & Plugin Profiler' }, () => {
    const perfAvailW = getEffectiveAvailWidth(ImGui, 420);
    const enMv = getCachedMV(ImGui, 'cc_perf_en', PerfProfiler.enabled);
    const perfRowX = advanceInlineRow(perfAvailW, 0, 158, 12);
    if (uiToggle(ImGui, 'Enable Profiler##cc_perf_en', enMv, { tone: 'cyan' })) {
      PerfProfiler.setUserEnabled(!!enMv.value);
    }
    uiHelpMarker(ImGui, 'Records microsecond spans for every plugin callback (zero overhead when OFF).', {
      sameLine: true,
    });
    advanceInlineRow(perfAvailW, perfRowX, 128, 12);
    const frzMv = getCachedMV(ImGui, 'cc_perf_frz', PerfProfiler.frozen);
    if (uiToggle(ImGui, 'Freeze Ring##cc_perf_frz', frzMv, { tone: 'amber' })) {
      PerfProfiler.frozen = !!frzMv.value;
    }

    _perfViewMode = segmentedTabs(ImGui, 'cc_perf_view', PERF_VIEW_TABS, _perfViewMode, { tone: 'gold' });
    ImGui.spacing();
    if (
      uiButton(ImGui, 'Clear Worst Spike##cc_clr_spk', {
        variant: 'secondary',
        tone: 'amber',
        height: 22,
        compact: true,
      })
    ) {
      PerfProfiler.clearWorstSpike();
    }
    ImGui.sameLine(0, 8);
    if (uiConfirmButton(ImGui, 'Reset Stats##cc_rst_perf', { variant: 'danger', height: 22, width: 96 })) {
      PerfProfiler.reset();
    }
  });

  const frameObj = _perfViewMode === 'spike' ? PerfProfiler.getWorstSpikeFrame() : PerfProfiler.getLatestFrame();

  withCard(
    ImGui,
    'cc_perf_flame',
    { tone: 'gold', title: _perfViewMode === 'spike' ? 'Captured Worst Spike (>8ms)' : 'Live Frame Flame Graph' },
    () => {
      if (frameObj && Array.isArray(frameObj.spans) && frameObj.spans.length > 0) {
        uiFlameGraph(ImGui, 'cc_main_flame', frameObj.spans, {
          title: `Frame #${frameObj.frameNumber} - ${(frameObj.scriptMs ?? frameObj.totalMs).toFixed(2)} ms JS`,
          fitBudget: true,
          budgetUs: 16667,
          rowHeight: 20,
        });
      } else {
        ImGui.textColored(
          PALETTE.textMuted,
          _perfViewMode === 'spike' ? 'No frame spike > 8.0 ms captured yet.' : 'Waiting for profiled frame spans...'
        );
      }

      const hist = PerfProfiler.getFrameTimeHistory(90);
      if (hist.length >= 2) {
        ImGui.spacing();
        uiSparkline(ImGui, 'cc_perf_hist', hist, {
          width: getEffectiveAvailWidth(ImGui, 480),
          height: 46,
          min: 0,
          max: 20,
          tone: 'cyan',
          unit: 'ms',
          decimals: 2,
          label: 'Frame Script Time (last 90 frames)',
          thresholds: [
            { value: 8.0, tone: 'amber', label: '8ms' },
            { value: 16.67, tone: 'crimson', label: '16.7ms' },
          ],
        });
      }
    }
  );

  const rows = PerfProfiler.getPluginTable();
  withCard(
    ImGui,
    'cc_perf_tbl_card',
    { tone: 'info', title: `Per-Plugin Rolling Cost (${rows.length} active)` },
    () => {
      if (rows.length === 0) {
        uiEmptyState(
          ImGui,
          'No Timings Captured Yet',
          'Enable the profiler above to record per-plugin microsecond spans.',
          {
            icon: 'star',
            tone: 'cyan',
            height: 82,
          }
        );
        return;
      }
      const flags =
        (ImGui.TableFlags?.BordersInnerH ?? 128) |
        (ImGui.TableFlags?.RowBg ?? 64) |
        (ImGui.TableFlags?.SizingStretchProp ?? 24576) |
        (ImGui.TableFlags?.NoSavedSettings ?? 16);
      const colFixed = ImGui.TableColumnFlags?.WidthFixed ?? 16;
      const colStretch = ImGui.TableColumnFlags?.WidthStretch ?? 8;
      withTable(ImGui, 'cc_perf_tbl', 5, flags, getEffectiveAvailWidth(ImGui, 500), 0, () => {
        const sorter = uiSortableTableHeader(
          ImGui,
          'cc_perf_sort',
          [
            { id: 'plugin', label: 'Plugin', flags: colStretch, width: 1.0 },
            { id: 'avgMs', label: 'Avg', flags: colFixed, width: 54, defaultAsc: false },
            { id: 'p95Ms', label: 'P95', flags: colFixed, width: 54, defaultAsc: false },
            { id: 'maxMs', label: 'Max', flags: colFixed, width: 54, defaultAsc: false },
            { id: 'budgetPct', label: '% 16.7ms', flags: colFixed, width: 66, defaultAsc: false },
          ],
          _perfSortState
        );
        let sorted;
        if (
          _ccPerfSortMemo.src === rows &&
          _ccPerfSortMemo.colIdx === sorter.colIdx &&
          _ccPerfSortMemo.asc === sorter.asc
        ) {
          sorted = _ccPerfSortMemo.sorted;
        } else {
          sorted = sorter.sort(rows, {
            plugin: (r) => r.plugin,
            avgMs: (r) => Number(r.avgMs) || 0,
            p95Ms: (r) => Number(r.p95Ms) || 0,
            maxMs: (r) => Number(r.maxMs) || 0,
            budgetPct: (r) => Number(r.budgetPct) || 0,
          });
          _ccPerfSortMemo = { src: rows, colIdx: sorter.colIdx, asc: sorter.asc, sorted };
        }
        for (let i = 0; i < Math.min(sorted.length, 20); i++) {
          const r = sorted[i];
          const col = r.p95Ms >= 4.0 ? PALETTE.crimson : r.p95Ms >= 1.5 ? PALETTE.amber : PALETTE.emerald;
          ImGui.tableNextRow();
          ImGui.tableNextColumn();
          ImGui.text(escImGui(r.plugin));
          ImGui.tableNextColumn();
          ImGui.textColored(col, escImGui(`${r.avgMs.toFixed(2)}ms`));
          ImGui.tableNextColumn();
          ImGui.textColored(col, escImGui(`${r.p95Ms.toFixed(2)}ms`));
          ImGui.tableNextColumn();
          ImGui.text(escImGui(`${r.maxMs.toFixed(2)}ms`));
          ImGui.tableNextColumn();
          ImGui.textColored(col, escImGui(`${r.budgetPct.toFixed(1)}%`));
        }
      });
    }
  );
}

let _buffSearchMemoKey = '';
let _buffSearchMemoRows = [];

function getMemoizedBuffSearch(query, cat) {
  const key = `${query}|${cat}`;
  if (key === _buffSearchMemoKey) return _buffSearchMemoRows;
  _buffSearchMemoKey = key;
  _buffSearchMemoRows = searchBuffCatalog(query, {
    category: cat === 'all' ? '' : cat,
    limit: 18,
  });
  return _buffSearchMemoRows;
}

function drawWeakAuraBuffPickerSection() {
  const { list: watched, lowSet: watchedLower } = getWatchedBuffState();

  ImGui.textDisabled(`Watched Buffs (${watched.length}):`);
  uiHelpMarker(
    ImGui,
    'Click any watched pill to remove it, or search the PoE2 1.0 catalog below to add buffs by human name.',
    {
      sameLine: true,
    }
  );

  if (watched.length === 0) {
    ImGui.textDisabled('  (none watched - pick from catalog or active buffs below)');
  } else {
    const availW = getEffectiveAvailWidth(ImGui, 460);
    let rowX = 0;
    for (let i = 0; i < watched.length; i++) {
      const id = watched[i];
      const info = lookupBuffInfo(id);
      const dispName = info?.name || getBuffDisplayName(id);
      const tone = (info?.category && BUFF_CAT_TONES[info.category]) || 'gold';
      const pillW = Math.min(200, Math.max(66, dispName.length * 7 + 26));
      if (i > 0) {
        if (rowX + 6 + pillW <= availW) {
          ImGui.sameLine(0, 6);
          rowX += 6;
        } else {
          rowX = 0;
        }
      }
      if (
        uiButton(ImGui, `${dispName} x##cc_wa_rm_${i}`, {
          variant: 'secondary',
          tone,
          height: 21,
          compact: true,
          tooltip: info
            ? `${info.name} [${info.category}]\nID: ${info.id}${info.description ? `\n${info.description}` : ''}\nClick to stop watching.`
            : `Buff ID: ${id}\nClick to stop watching.`,
        })
      ) {
        toggleWatchedBuff(id);
        break;
      }
      rowX += pillW;
    }
  }

  ImGui.spacing();
  const srch = uiSearchBox(
    ImGui,
    '##cc_wa_bp_q',
    _buffPickerQuery,
    'Search 1,514 PoE2 1.0 buffs (e.g. Arcane Surge, Onslaught, Ruin)...'
  );
  if (srch.changed) _buffPickerQuery = srch.value;

  const catRes = uiChipGroup(ImGui, 'cc_wa_bp_cat', BUFF_PICKER_CAT_CHIPS, _buffPickerCat, {
    width: getEffectiveAvailWidth(ImGui, 460),
  });
  if (catRes.changed && catRes.toggledId) _buffPickerCat = catRes.toggledId;

  const player = getSafeLocalPlayer();
  const liveBuffs = Array.isArray(player?.buffs) ? player.buffs : [];
  const results = getMemoizedBuffSearch(_buffPickerQuery, _buffPickerCat);

  const childFlags = ImGui.ChildFlags?.Border ?? 1;
  withChild(ImGui, '##cc_wa_bp_list', getEffectiveAvailWidth(ImGui, 460), 148, childFlags, 0, () => {
    if (liveBuffs.length > 0 && !_buffPickerQuery.trim()) {
      ImGui.textColored(PALETTE.goldBright, 'Active on Player Now:');
      for (let i = 0; i < Math.min(liveBuffs.length, 6); i++) {
        const b = liveBuffs[i];
        const bid = String(b?.name || '').trim();
        if (!bid) continue;
        const info = lookupBuffInfo(bid);
        const isWatched = watchedLower.has(bid.toLowerCase());
        const tone = (info?.category && BUFF_CAT_TONES[info.category]) || 'emerald';
        if (
          uiButton(ImGui, `${isWatched ? '- Watch' : '+ Watch'}##cc_wa_lv_${i}`, {
            variant: isWatched ? 'primary' : 'secondary',
            tone: isWatched ? 'emerald' : 'gold',
            width: 64,
            height: 20,
            compact: true,
          })
        ) {
          toggleWatchedBuff(bid);
        }
        ImGui.sameLine(0, 6);
        uiBadge(ImGui, String(info?.category || 'LIVE').toUpperCase(), tone, { inline: true });
        ImGui.text(escImGui(info?.name || getBuffDisplayName(bid)));
        if (typeof ImGui.isItemHovered === 'function' && ImGui.isItemHovered()) {
          uiTooltip(ImGui, `${info?.name || bid}\nID: ${bid}${info?.description ? `\n${info.description}` : ''}`);
        }
      }
      gradientDivider(ImGui, { tone: 'muted', spacingY: 3 });
    }

    if (results.length === 0) {
      ImGui.textDisabled('No PoE2 1.0 buffs match this search/category.');
    } else {
      for (let i = 0; i < results.length; i++) {
        const entry = results[i];
        const isWatched = watchedLower.has(entry.id.toLowerCase());
        const tone = BUFF_CAT_TONES[entry.category] || 'info';
        if (
          uiButton(ImGui, `${isWatched ? 'Watched' : '+ Watch'}##cc_wa_cat_${i}`, {
            variant: isWatched ? 'primary' : 'secondary',
            tone: isWatched ? 'emerald' : 'gold',
            width: 68,
            height: 20,
            compact: true,
          })
        ) {
          toggleWatchedBuff(entry.id);
        }
        ImGui.sameLine(0, 6);
        uiBadge(ImGui, entry.category.toUpperCase(), tone, { inline: true });
        ImGui.text(escImGui(entry.name));
        if (typeof ImGui.isItemHovered === 'function' && ImGui.isItemHovered()) {
          const tip = `${entry.name} [${entry.category}]${entry.stackLimit > 0 ? ` (Max ${entry.stackLimit})` : ''}\nID: ${entry.id}${entry.description ? `\n${entry.description}` : ''}`;
          uiTooltip(ImGui, tip);
        }
      }
    }
  });

  if (isExpertMode()) {
    withAccordion(ImGui, 'cc_wa_raw_csv_acc', 'Expert Raw Buff CSV & Clipboard', () => {
      const csvRes = uiTextInput(ImGui, '##cc_wa_csv', cfg.waWatchedCsv || '', 'Comma-separated buff IDs...');
      if (csvRes && csvRes.changed) persistSetting('waWatchedCsv', String(csvRes.value ?? ''));
      if (
        uiButton(ImGui, 'Copy Live Active Buffs##cc_wa_copy', {
          variant: 'secondary',
          tone: 'gold',
          height: 22,
          compact: true,
        })
      ) {
        const copied = copyLiveBuffsToClipboard(ImGui);
        pushToast(
          'Copied Live Buffs',
          copied ? copied.slice(0, 72) : 'No active buffs found on player.',
          copied ? 'gold' : 'muted',
          2.4
        );
      }
    });
  }
}

function drawWeakAuraStudioTab() {
  withCard(ImGui, 'cc_wa_main', { tone: 'gold', title: 'Weak-Aura HUD Studio & Live Preview' }, () => {
    uiTwoColumn(
      ImGui,
      'cc_wa_top_split',
      () => {
        const enMv = getCachedMV(ImGui, 'cc_wa_en', !!cfg.waEnabled);
        if (uiToggle(ImGui, 'Enable Weak-Aura HUD##cc_wa_en', enMv, { tone: 'emerald' })) {
          persistSetting('waEnabled', !!enMv.value);
        }
        const townMv = getCachedMV(ImGui, 'cc_wa_town', !!cfg.waHideInTown);
        if (uiToggle(ImGui, 'Hide in Town & Hideout##cc_wa_town', townMv, { tone: 'muted' })) {
          persistSetting('waHideInTown', !!townMv.value);
        }

        const nextMode = segmentedTabs(ImGui, 'cc_wa_anchor', WA_ANCHOR_TABS, cfg.waAnchorMode || 'fixed_screen', {
          tone: 'gold',
        });
        if (nextMode !== cfg.waAnchorMode) persistSetting('waAnchorMode', nextMode);

        ImGui.spacing();
        uiSliderFloat(ImGui, 'HUD Scale (1440p/4K)##cc_wa_scale', Number(cfg.waHudScale) || 1.0, 0.75, 1.5, {
          decimals: 2,
          suffix: 'x',
          defaultVal: 1.0,
          tone: 'gold',
          compact: true,
          onChange: (val) => persistSetting('waHudScale', val),
        });
        uiSliderFloat(ImGui, 'Ghost Opacity##cc_wa_ghost', cfg.waGhostAlpha, 0.08, 0.8, {
          decimals: 2,
          defaultVal: 0.28,
          tone: 'cyan',
          compact: true,
          onChange: (val) => persistSetting('waGhostAlpha', val),
        });

        const pad = uiSlider2D(ImGui, 'cc_wa_pad', cfg.waOffsetX, cfg.waOffsetY, -450, 450, -300, 350, {
          width: 196,
          height: 88,
          label: 'Anchor Offset',
          defaultX: 0,
          defaultY: 130,
        });
        if (pad.changed) {
          persistSetting('waOffsetX', pad.x);
          persistSetting('waOffsetY', pad.y);
        }
      },
      (rightW) => {
        ImGui.textDisabled('Live Click-Through Preview:');
        const dl = typeof ImGui.getWindowDrawList === 'function' ? ImGui.getWindowDrawList() : null;
        const pw = Math.max(200, Math.min(360, getEffectiveAvailWidth(ImGui, rightW || 260)));
        const ph = 186;
        if (dl && typeof ImGui.getCursorScreenPos === 'function' && typeof ImGui.dummy === 'function') {
          const origin = ImGui.getCursorScreenPos();
          safeDummy(ImGui, pw, ph);
          renderWeakAuraPreview(ImGui, dl, getCachedWeakAuraCfg(), origin, { x: pw, y: ph });
        }
      },
      { ratio: 0.46, minSplitW: 480, gap: 10 }
    );
  });

  withCard(ImGui, 'cc_wa_modules', { tone: 'cyan', title: 'HUD Elements & PoE2 1.0 Buff Picker' }, () => {
    const items = [
      ['waShowCrossbow', 'Crossbow Magazine Pips', 'Segmented bolt counter with reload arc & low-ammo pulse'],
      ['waShowWeaponSet', 'Weapon Set Badge (WS I/II)', 'Active weapon swap set badge with distinct color coding'],
      ['waShowCharges', 'Charges & Rage Orbs', 'Power / Frenzy / Endurance charge timers + Rage bar'],
      ['waShowInactiveCharges', 'Inactive Charge Ghosts', 'Show all 3 charge types even when not generated yet'],
      ['waShowFlasks', 'Belt Flask Timers', 'Live active flask timers & charge gauges'],
      ['waShowCooldowns', 'Skill Cooldown Pills', 'Active skill cooldown trackers'],
      ['waShowDeployed', 'Deployed Totems / Minions', 'Live deployed totem, minion & companion count pill'],
      ['waShowBuffs', 'Watched Buff Timers', 'Ghost-mode & <2s warning pulse for selected PoE2 buffs'],
      ['waShowWard', 'Ward Gauge', 'Displays Ward bar when character has max Ward > 0'],
      ['waShowXpRate', 'XP / Hour Capsule', 'Rolling character experience per hour telemetry pill'],
    ];
    const waTblW = getEffectiveAvailWidth(ImGui, 480);
    const waColMaxW = Math.max(100, Math.floor((waTblW - 12) * 0.5) - 28);
    withTable(ImGui, 'cc_wa_elems_tbl', 2, ImGui.TableFlags?.NoSavedSettings ?? 16, waTblW, 0, () => {
      for (let i = 0; i < items.length; i++) {
        const [key, label, tip] = items[i];
        ImGui.tableNextColumn();
        const mv = getCachedMV(ImGui, `cc_wa_${key}`, !!cfg[key]);
        if (uiToggle(ImGui, `${label}##cc_wa_t_${key}`, mv, { tone: 'gold', height: 16, maxWidth: waColMaxW })) {
          persistSetting(key, !!mv.value);
        }
        uiHelpMarker(ImGui, tip, { sameLine: true });
      }
    });

    gradientDivider(ImGui, { tone: 'cyan', spacingY: 5 });
    drawWeakAuraBuffPickerSection();
  });

  withCard(ImGui, 'cc_wa_rules', { tone: 'gold', title: 'Custom Condition Rules' }, () => {
    const rules = Array.isArray(cfg.waCustomRules) ? cfg.waCustomRules : [];
    const rulesOnMv = getCachedMV(ImGui, 'cc_wa_rules_en', cfg.waShowCustomRules !== false);
    if (uiToggle(ImGui, 'Render Custom Condition Rules##cc_wa_r_en', rulesOnMv, { tone: 'emerald' })) {
      persistSetting('waShowCustomRules', !!rulesOnMv.value);
    }

    ImGui.textDisabled('Quick Preset Rules:');
    const presetAvailW = getEffectiveAvailWidth(ImGui, 460);
    let presetRowX = 0;
    for (let i = 0; i < DEFAULT_CUSTOM_RULES.length; i++) {
      const tpl = DEFAULT_CUSTOM_RULES[i];
      const estW = Math.max(66, (tpl.label.length + 2) * 7.2 + 16);
      if (i > 0) {
        if (presetRowX + 5 + estW <= presetAvailW) {
          ImGui.sameLine(0, 5);
          presetRowX += 5;
        } else {
          presetRowX = 0;
        }
      }
      if (
        uiButton(ImGui, `+ ${tpl.label}##cc_wa_tpl_${i}`, {
          variant: 'secondary',
          tone: tpl.tone || 'gold',
          height: 21,
          compact: true,
        })
      ) {
        const nextRules = rules.concat([createCustomRule({ ...tpl, id: `${tpl.id}_${Date.now()}`, enabled: true })]);
        persistSetting('waCustomRules', nextRules);
      }
      presetRowX += estW;
    }

    gradientDivider(ImGui, { tone: 'muted', spacingY: 4 });
    const lblRes = uiTextInput(ImGui, '##cc_wa_new_lbl', _newRuleLabel, 'Pill Label (e.g. LOW ES)');
    if (lblRes.changed) _newRuleLabel = lblRes.value;

    const curType = CUSTOM_RULE_TYPES[_newRuleTypeIdx] || CUSTOM_RULE_TYPES[0];
    const curMeta = RULE_TYPE_META[curType] || {
      label: getRuleTypeLabel(curType),
      needsTarget: false,
      needsThreshold: true,
    };
    const edSpec = getRuleEditorSpec(curType);
    withCombo(ImGui, 'Condition##cc_wa_new_type', curMeta.label, 0, () => {
      for (let i = 0; i < CUSTOM_RULE_TYPES.length; i++) {
        const t = CUSTOM_RULE_TYPES[i];
        if (ImGui.selectable(getRuleTypeLabel(t), i === _newRuleTypeIdx)) {
          _newRuleTypeIdx = i;
          const nextSpec = getRuleEditorSpec(t);
          _newRuleThreshold = nextSpec.defaultVal;
          _newRuleWarn = nextSpec.defaultWarn;
        }
      }
    });

    if (curMeta.needsTarget) {
      const tgtRes = uiTextInput(
        ImGui,
        '##cc_wa_new_tgt',
        _newRuleTarget,
        edSpec.targetPlaceholder || 'Buff ID or name (e.g. onslaught, arcane_surge)'
      );
      if (tgtRes.changed) _newRuleTarget = tgtRes.value;
    }
    if (curMeta.needsThreshold) {
      const clampedThr = Math.max(edSpec.min, Math.min(edSpec.max, Math.round(_newRuleThreshold)));
      if (clampedThr !== _newRuleThreshold) _newRuleThreshold = clampedThr;
      uiSliderInt(
        ImGui,
        `Threshold${curMeta.unit ? ` (${curMeta.unit})` : ''}##cc_wa_new_thr`,
        _newRuleThreshold,
        edSpec.min,
        edSpec.max,
        {
          compact: true,
          defaultVal: edSpec.defaultVal,
          onChange: (v) => {
            _newRuleThreshold = v;
          },
        }
      );
    }

    const curTone = RULE_TONE_CHOICES[_newRuleToneIdx] || 'gold';
    withCombo(ImGui, 'Color Tone##cc_wa_new_tone', curTone, 0, () => {
      for (let i = 0; i < RULE_TONE_CHOICES.length; i++) {
        if (ImGui.selectable(RULE_TONE_CHOICES[i], i === _newRuleToneIdx)) {
          _newRuleToneIdx = i;
        }
      }
    });

    const waToggleW = getEffectiveAvailWidth(ImGui, 420);
    const waTogX = advanceInlineRow(waToggleW, 0, 118, 12);
    const warnMv = getCachedMV(ImGui, 'cc_wa_new_warn', _newRuleWarn);
    if (uiToggle(ImGui, 'Pulse Alert##cc_wa_new_warn_t', warnMv, { tone: 'crimson', height: 16 })) {
      _newRuleWarn = !!warnMv.value;
    }
    advanceInlineRow(waToggleW, waTogX, 198, 12);
    const ghostMv = getCachedMV(ImGui, 'cc_wa_new_ghost', _newRuleShowInactive);
    if (uiToggle(ImGui, 'Show Ghost When Inactive##cc_wa_new_ghost_t', ghostMv, { tone: 'muted', height: 16 })) {
      _newRuleShowInactive = !!ghostMv.value;
    }

    if (
      uiButton(ImGui, 'Add Custom Rule##cc_wa_add_rule', {
        variant: 'primary',
        tone: 'gold',
        height: 22,
        compact: true,
      })
    ) {
      const added = createCustomRule({
        label: _newRuleLabel || curMeta.label,
        type: curType,
        target: _newRuleTarget,
        threshold: _newRuleThreshold,
        tone: curTone,
        warn: _newRuleWarn,
        showWhenInactive: _newRuleShowInactive,
        enabled: true,
      });
      persistSetting('waCustomRules', rules.concat([added]));
      pushToast('WeakAura Rule Added', formatRuleSummary(added), added.tone, 2.2);
    }

    if (rules.length > 0) {
      gradientDivider(ImGui, { tone: 'gold', spacingY: 4 });
      for (let i = 0; i < rules.length; i++) {
        const r = rules[i];
        const rMv = getCachedMV(ImGui, `cc_wa_rule_en_${r.id}`, r.enabled !== false);
        const summary = formatRuleSummary(r);
        const ruleToggleMaxW = Math.max(120, Math.floor(getEffectiveAvailWidth(ImGui, 340) - 82));
        if (
          uiToggle(ImGui, `${summary}##cc_wa_rt_${i}`, rMv, {
            tone: r.tone || 'gold',
            height: 16,
            maxWidth: ruleToggleMaxW,
          })
        ) {
          const next = rules.slice();
          next[i] = { ...r, enabled: !!rMv.value };
          persistSetting('waCustomRules', next);
        }
        ImGui.sameLine(0, 8);
        if (uiButton(ImGui, `Remove##cc_wa_rdel_${i}`, { variant: 'danger', height: 18, compact: true })) {
          persistSetting(
            'waCustomRules',
            rules.filter((_x, idx) => idx !== i)
          );
          break;
        }
      }
    }
  });
}

function _samplePlayerXpThrottled(nowMs) {
  if (POE2Cache.inLoadingTransition) return;
  if (nowMs >= _lastXpSampleAt && nowMs - _lastXpSampleAt < 2000) return;
  _lastXpSampleAt = nowMs;
  try {
    const pl = getSafeLocalPlayer();
    const plXp = pl ? (pl.xp ?? pl.experience) : undefined;
    if (pl && Number.isFinite(pl.level) && pl.level >= 1 && Number.isFinite(plXp) && plXp >= 0) {
      SessionLedger.observePlayerXp?.(pl.level, plXp, nowMs);
    }
  } catch (_) {}
}

function onDraw() {
  if (typeof ImGui === 'undefined' || !ImGui) return;
  syncSettingsIfNeeded();
  maybeRunAutoOffsetAuditOnce();
  recordTelemetrySample();

  const nowMs = Date.now();
  const uiVis =
    typeof Plugins !== 'undefined' && typeof Plugins.isUiVisible === 'function' ? !!Plugins.isUiVisible() : true;

  const toastHudHandlesUi =
    isSuiteHostStarted() ||
    (uiVis &&
      typeof Plugins !== 'undefined' &&
      typeof Plugins.isEnabled === 'function' &&
      Plugins.isEnabled('toast_hud'));
  if (!toastHudHandlesUi && (uiVis || cfg.showToastsWhenHidden !== false)) {
    try {
      renderToastStack(ImGui);
    } catch (e) {
      if (typeof console !== 'undefined' && e?.message) console.warn('[command_center] toast render error:', e.message);
    }
  }

  try {
    drawFloatingHudBar(uiVis, nowMs);
  } catch (e) {
    console.warn('[command_center] HUD bar error:', e?.message || e);
  }

  _samplePlayerXpThrottled(nowMs);

  if (
    cfg.autoSnapshotLoot &&
    !POE2Cache.inLoadingTransition &&
    (nowMs < _lastBagSnapshotAt || nowMs - _lastBagSnapshotAt >= 2500)
  ) {
    _lastBagSnapshotAt = nowMs;
    try {
      const areaInfo = getSafeArea();
      const areaId = String(areaInfo?.areaId || areaInfo?.areaName || '');
      if (areaInfo && areaInfo.isValid !== false && areaInfo.isLoaded !== false && areaId && !isNonMapArea(areaInfo)) {
        const inv = getSafeMainInventory();
        if (inv) {
          const res = SessionLedger.applyInventorySnapshot(inv.items, null, nowMs);
          if (res && res.added > 0) invalidateLedgerCache();
        }
      }
    } catch (_) {}
  }

  if (cfg.waEnabled) {
    try {
      renderWeakAuraHud(ImGui, getCachedWeakAuraCfg());
    } catch (e) {
      console.warn('[command_center] WeakAura HUD error:', e?.message || e);
    }
  }

  if (uiVis && ImGui.Key && typeof ImGui.isKeyDown === 'function' && typeof ImGui.isKeyPressed === 'function') {
    const ctrlHeld =
      (ImGui.Key.LeftCtrl !== undefined && ImGui.isKeyDown(ImGui.Key.LeftCtrl)) ||
      (ImGui.Key.RightCtrl !== undefined && ImGui.isKeyDown(ImGui.Key.RightCtrl));
    if (ctrlHeld && ImGui.Key.K !== undefined && ImGui.isKeyPressed(ImGui.Key.K, false)) {
      if (_paletteState.open) _paletteState.open = false;
      else openCommandPalette();
    }
  } else if (!uiVis && _paletteState.open) {
    _paletteState.open = false;
  }

  if (uiVis && _paletteState.open) {
    const executed = uiCommandPalette(ImGui, _paletteState, buildCommandPaletteEntries(false), {
      title: 'Runic Command Palette (Ctrl+K)',
    });
    if (executed) _paletteEntriesAt = 0;
  }
}

function sortSquarePlugins(list) {
  const rank = (nm) => {
    const idx = SQUARE_PLUGIN_ORDER.indexOf(nm);
    return idx >= 0 ? idx : 500;
  };
  return list.slice().sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

function matchesSearchTokens(hay, tokens) {
  if (!tokens || tokens.length === 0) return true;
  for (let i = 0; i < tokens.length; i++) {
    if (!hay.includes(tokens[i])) return false;
  }
  return true;
}

function pluginMatchesSquareQuery(name, meta, queryTokens) {
  if (!queryTokens || queryTokens.length === 0) return true;
  const shortLbl = SQUARE_SHORT_LABELS[name] || name;
  const aliases = SQUARE_SEARCH_ALIASES[name] || '';
  const hay = `${name} ${shortLbl} ${meta.title} ${meta.category} ${meta.description} ${aliases}`.toLowerCase();
  return matchesSearchTokens(hay, queryTokens);
}

export function filterSquarePlugins(orderedPlugins, queryTokens, activeOnly = false) {
  const list = Array.isArray(orderedPlugins) ? orderedPlugins : [];
  const matched = [];
  for (let i = 0; i < list.length; i++) {
    const name = list[i];
    const meta = getPluginMeta(name);
    if (activeOnly && !meta.enabled) continue;
    if (pluginMatchesSquareQuery(name, meta, queryTokens)) {
      matched.push({ name, meta });
    }
  }
  return matched;
}

function getMemoizedOrderedSquarePlugins(allPlugins) {
  const rev = getSuiteRevision();
  if (_squareOrderedRev === rev && _squareOrderedSrc === allPlugins) {
    return _squareOrderedList;
  }
  _squareOrderedList = sortSquarePlugins(allPlugins);
  _squareOrderedRev = rev;
  _squareOrderedSrc = allPlugins;
  return _squareOrderedList;
}

function getMemoizedFilteredSquarePlugins(orderedPlugins, queryLow, queryTokens, activeOnly) {
  const rev = getSuiteRevision();
  const key = `${rev}|${activeOnly ? 1 : 0}|${orderedPlugins.length}|${queryLow}`;
  if (key === _squareRailMemoKey) {
    return _squareRailMemoMatched;
  }
  _squareRailMemoMatched = filterSquarePlugins(orderedPlugins, queryTokens, activeOnly);
  _squareRailMemoKey = key;
  return _squareRailMemoMatched;
}

function advanceInlineRow(availW, rowX, itemW, gap = 6) {
  if (rowX > 0 && rowX + gap + itemW <= availW) {
    ImGui.sameLine(0, gap);
    return rowX + gap + itemW;
  }
  return itemW;
}

function estimateCompactBtnWidth(label) {
  return Math.max(46, Math.round(String(label || '').length * 7.2 + 18));
}

function cycleNextThemePreset() {
  const presets = listThemePresets();
  if (!presets.length) return;
  const curId = getThemePreset();
  const idx = presets.findIndex((p) => p.id === curId);
  const next = presets[(idx + 1) % presets.length];
  if (next) applyThemePresetAndSave(next.id, true);
}

function renderEmbeddedModuleCard(name, showFoldBtn = true) {
  const meta = getPluginMeta(name);
  const isOn = Boolean(meta.enabled);
  const embedded = getEmbeddedPluginUI(name);

  const hasId = typeof ImGui.pushID === 'function' && typeof ImGui.popID === 'function';
  if (hasId) ImGui.pushID(`cc_sq_emb_${name}`);
  try {
    const hdrAvailW = getEffectiveAvailWidth(ImGui, 460);
    const titleStr = `${meta.title} [${isOn ? 'ON' : 'OFF'}]`;
    ImGui.textColored(isOn ? PALETTE.emerald : PALETTE.goldBright, escImGui(titleStr));
    let hdrRowX = Math.min(hdrAvailW, titleStr.length * 7.2 + 12);
    const enMv = getCachedMV(ImGui, `sq_card_en_${name}`, isOn);
    hdrRowX = advanceInlineRow(hdrAvailW, hdrRowX, 92, 8);
    if (
      uiToggle(ImGui, isOn ? `Enabled##sq_ce_${name}` : `Enable##sq_ce_${name}`, enMv, {
        tone: isOn ? 'emerald' : 'gold',
        height: 16,
      })
    ) {
      setModuleEnabled(name, !!enMv.value);
    }
    const isPinned = _pinnedSquareModules.has(name);
    const pinLbl = isPinned ? 'Pinned' : 'Pin';
    hdrRowX = advanceInlineRow(hdrAvailW, hdrRowX, estimateCompactBtnWidth(pinLbl), 8);
    if (
      uiButton(ImGui, `${pinLbl}##sq_pin_${name}`, {
        variant: isPinned ? 'primary' : 'ghost',
        tone: isPinned ? 'gold' : 'muted',
        active: isPinned,
        compact: true,
        height: 19,
        tooltip: isPinned
          ? 'Unpin from the top PINNED section of the left feature rail.'
          : 'Pin to the top PINNED section of the left feature rail for 1-click access.',
      })
    ) {
      togglePinnedSquareModule(name);
    }
    if (showFoldBtn && _openPluginDrawers.size > 1) {
      hdrRowX = advanceInlineRow(hdrAvailW, hdrRowX, estimateCompactBtnWidth('Fold'), 6);
      if (
        uiButton(ImGui, `Fold##sq_fold_${name}`, { variant: 'secondary', tone: 'muted', compact: true, height: 19 })
      ) {
        closePluginDrawer(name);
      }
    }
    const health = getSuiteModuleHealth(name);
    if (health && health.errorCount > 0) {
      const errLbl = `ERR ${health.errorCount}`;
      advanceInlineRow(hdrAvailW, hdrRowX, estimateCompactBtnWidth(errLbl), 6);
      if (
        uiButton(ImGui, `${errLbl}##sq_err_${name}`, {
          variant: 'danger',
          tone: 'crimson',
          compact: true,
          height: 19,
          tooltip: `Last runtime error in ${health.lastErrorHook}: ${health.lastError}\nClick to clear badge.`,
        })
      ) {
        clearSuiteModuleError(name);
      }
    }
    if (meta.description) {
      drawWrappedTextColored(PALETTE.textMuted, escImGui(meta.description));
    }
    gradientDivider(ImGui, { tone: isOn ? 'emerald' : 'gold', spacingY: 4 });

    if (health && health.autoDisabled) {
      drawWrappedTextColored(
        PALETTE.crimson,
        escImGui(`Auto-disabled: ${health.autoDisabledReason || health.lastError}`)
      );
      if (
        uiButton(ImGui, `Re-enable##sq_reen_${name}`, {
          variant: 'primary',
          tone: 'emerald',
          compact: true,
          height: 19,
        })
      ) {
        reEnableSuiteModule(name);
        clearSuiteModuleError(name);
      }
      return;
    }
    if (!embedded) {
      ImGui.textDisabled('This module runs in the background with no extra UI panel.');
      return;
    }
    if (!isOn) {
      drawWrappedTextColored(
        PALETTE.amber,
        'Paused (OFF) -- toggle Enable above to activate background ticks & overlays.'
      );
    }
    try {
      runEmbeddedPluginUI(ImGui, name, embedded.drawUI);
    } catch (e) {
      recordSuiteModuleError(name, 'onDrawUI', e);
      renderSquareUiErrorBox(name, e);
    }
  } finally {
    if (hasId) ImGui.popID();
  }
}

const SESSION_LOOT_NS = 'session_guard';
const _SESSION_BOOL_ROWS = Object.freeze([
  ['session_guard', 'exitBreaker', 'Exit breaker (3 chicken exits / 5 min -> stop)', true],
  ['session_guard', 'autoRelog', 'Auto relog (15/30/60/120 s backoff)', false],
  ['session_guard', 'pacing', 'Human pacing breaks', false],
  ['session_guard', 'dailyLog', 'Daily session log file', false],
  ['session_guard', 'stopChord', 'Ctrl+Shift+End stops all bots (works with UI hidden)', false],
  ['pickit', 'rangeByTier', 'Loot: pickup range by tier (leash)', false],
]);
const _SESSION_INT_ROWS = Object.freeze([
  ['session_guard', 'idleLimitSec', 'Idle watchdog (s, 0 = off)', 0, 1800],
  ['session_guard', 'maxSessionSec', 'Max session (s, 0 = off)', 0, 43200],
  ['pickit', 'priceFloorChaos', 'Loot: price floor (chaos, 0 = off)', 0, 200],
]);
const _sessionVals = new Map();
const _pickitQolView = { rangeByTier: undefined, priceFloorChaos: undefined };
let _sessionValsAt = 0;
const _sessionTogOpts = { tone: 'emerald', maxWidth: 320 };

onSessionReset(() => {
  _sessionValsAt = 0;
  _runsPanel.statusAt = 0;
  _runsPanel.receiptsAt = 0;
  _rtDiag.at = 0;
});
const _sessionSliderOpts = [];
function _sessionVal(ns, key, def) {
  const v = _sessionVals.get(ns + '.' + key);
  return v === undefined ? def : v;
}
function _sessionSet(ns, key, val) {
  try {
    if (ns === 'pickit') setPickitQolSetting(key, val);
    else Settings.set(ns, key, val);
  } catch (e) {
    console.warn(`[command_center] ${ns}.${key} save failed:`, e?.message || e);
  }
  _sessionVals.set(ns + '.' + key, val);
}
export function drawSessionLootPanel() {
  const now = Date.now();
  if (now - _sessionValsAt >= 1000 || now < _sessionValsAt) {
    _sessionValsAt = now;
    try {
      const sg = Settings.get(SESSION_LOOT_NS, {}) || {};
      const pk = _pickitQolView;
      pk.rangeByTier = getPickitQolSetting('rangeByTier');
      pk.priceFloorChaos = getPickitQolSetting('priceFloorChaos');
      for (let i = 0; i < _SESSION_BOOL_ROWS.length; i++) {
        const r = _SESSION_BOOL_ROWS[i];
        const src = r[0] === 'pickit' ? pk : sg;
        _sessionVals.set(r[0] + '.' + r[1], src[r[1]] === undefined ? r[3] : src[r[1]] === true);
      }
      for (let i = 0; i < _SESSION_INT_ROWS.length; i++) {
        const r = _SESSION_INT_ROWS[i];
        const src = r[0] === 'pickit' ? pk : sg;
        _sessionVals.set(r[0] + '.' + r[1], Number(src[r[1]]) || 0);
      }
    } catch (_) {}
  }
  sectionHeader(ImGui, 'Session guard / Loot QoL');
  for (let i = 0; i < _SESSION_BOOL_ROWS.length; i++) {
    const r = _SESSION_BOOL_ROWS[i];
    const mv = getCachedMV(ImGui, 'cc_sl_' + r[1], _sessionVal(r[0], r[1], r[3]));
    if (uiToggle(ImGui, r[2] + '##cc_slt_' + r[1], mv, _sessionTogOpts)) _sessionSet(r[0], r[1], !!mv.value);
  }
  for (let i = 0; i < _SESSION_INT_ROWS.length; i++) {
    const r = _SESSION_INT_ROWS[i];
    if (!_sessionSliderOpts[i]) {
      _sessionSliderOpts[i] = {
        compact: true,
        defaultVal: 0,
        onChange: (v) => _sessionSet(r[0], r[1], Math.round(Number(v) || 0)),
      };
    }
    uiSliderInt(ImGui, r[2] + '##cc_sls_' + r[1], _sessionVal(r[0], r[1], 0), r[3], r[4], _sessionSliderOpts[i]);
  }
}

function renderBuiltinToolHeader(toolId, title, tone) {
  ImGui.textColored(tone === 'crimson' ? PALETTE.crimson : PALETTE.goldBright, escImGui(title));
  ImGui.sameLine(0, 10);
  if (uiButton(ImGui, `Close##cc_sq_${toolId}`, { variant: 'secondary', tone: 'muted', compact: true, height: 19 })) {
    if (_activeSquareTool === toolId) {
      _activeSquareTool = '';
      _squareToolExclusive = false;
    }
    if (_toolDrawers[toolId]) _toolDrawers[toolId].value = false;
  }
  gradientDivider(ImGui, { tone: tone || 'gold', spacingY: 4 });
}

function renderBuiltinToolPanel(toolId, ledgerSum, recentToasts, presetObj) {
  if (toolId === 'cockpit') {
    renderBuiltinToolHeader('cockpit', 'Cockpit & Activity Presets', 'gold');
    drawCockpitTab();
    return true;
  }
  if (toolId === 'plugins') {
    renderBuiltinToolHeader('plugins', 'Plugin Manager & Controls', 'cyan');
    drawPluginManagerTab();
    return true;
  }
  if (toolId === 'wealth') {
    const badge =
      ledgerSum.divPerHour >= 0.05 ? `${ledgerSum.divPerHour.toFixed(1)} D/h` : `${ledgerSum.completedCount} maps`;
    renderBuiltinToolHeader('wealth', `Wealth & Bag Profit Ledger (${badge})`, 'gold');
    drawWealthLedgerTab();
    return true;
  }
  if (toolId === 'weakaura') {
    renderBuiltinToolHeader(
      'weakaura',
      `Weak-Aura HUD & Buff Watcher [${cfg.waEnabled ? 'LIVE' : 'OFF'}]`,
      cfg.waEnabled ? 'emerald' : 'gold'
    );
    drawWeakAuraStudioTab();
    return true;
  }
  if (toolId === 'theme') {
    renderBuiltinToolHeader('theme', `Themes & HUD Bar (${presetObj ? presetObj.name : 'Runic'})`, 'cyan');
    drawThemeAndHudStudioTab();
    return true;
  }
  if (toolId === 'session') {
    renderBuiltinToolHeader('session', 'Session Guard & Loot QoL', 'emerald');
    drawSessionLootPanel();
    return true;
  }
  if (toolId === 'diagnostics') {
    const spike = PerfProfiler.getWorstSpikeFrame();
    const lastWipe = getLastWipeReport();
    const suiteErrors = listSuiteModuleErrors();
    const drift = _offsetHealthAudit?.overall === 'DRIFT';
    const diagBadge = drift
      ? 'DRIFT'
      : suiteErrors.length > 0
        ? `${suiteErrors.length} ERR`
        : lastWipe
          ? 'WIPE'
          : spike
            ? 'SPIKE'
            : recentToasts.length > 0
              ? `${recentToasts.length}`
              : 'OK';
    renderBuiltinToolHeader(
      'diagnostics',
      `Alerts, Wipe Forensics & Profiler (${diagBadge})`,
      drift || suiteErrors.length > 0 || lastWipe || spike ? 'crimson' : 'amber'
    );
    drawSuiteModuleErrorsCard(suiteErrors);
    drawAlertHistoryTab();
    gradientDivider(ImGui, { tone: 'cyan', spacingY: 6 });
    drawPerformanceProfilerTab();
    return true;
  }
  return false;
}

const _RAIL_TOGGLE_OPTS_ON = Object.freeze({ tone: 'emerald', height: 16 });
const _RAIL_TOGGLE_OPTS_OFF = Object.freeze({ tone: 'gold', height: 16 });
const _railBtnOpts = {
  variant: 'ghost',
  tone: 'secondary',
  active: false,
  compact: true,
  width: 70,
  height: 21,
  tooltip: '',
};
const _railRowStrCache = new Map();
function _railRowStrings(name, meta, shortLbl) {
  let c = _railRowStrCache.get(name);
  if (!c || c.title !== meta.title || c.desc !== meta.description || c.short !== shortLbl) {
    c = {
      title: meta.title,
      desc: meta.description,
      short: shortLbl,
      enKey: `sq_en_${name}`,
      togLbl: `##sq_t_${name}`,
      btn: `${shortLbl}##sq_o_${name}`,
      btnSel: `${shortLbl} >##sq_o_${name}`,
      tipOn: `${meta.title} (ON)\n${meta.description}\nClick to view full controls on the right.`,
      tipOff: `${meta.title} (OFF)\n${meta.description}\nClick to view full controls on the right.`,
    };
    if (_railRowStrCache.size >= 512) _railRowStrCache.clear();
    _railRowStrCache.set(name, c);
  }
  return c;
}
const _railItemCache = new Map();
function _railItem(name, meta) {
  let it = _railItemCache.get(name);
  if (!it) {
    it = { name, meta };
    if (_railItemCache.size >= 512) _railItemCache.clear();
    _railItemCache.set(name, it);
  }
  it.meta = meta;
  return it;
}
function _shouldShowInRail(showDevTools, nm, meta) {
  return showDevTools || !DEV_ONLY_RAIL_MODULES.has(nm) || Boolean(meta && meta.enabled) || _activeSquareModule === nm;
}

function drawSquareRailModuleRow(name, meta, isSelected, rowW) {
  const isOn = Boolean(meta.enabled);
  const shortLbl = SQUARE_SHORT_LABELS[name] || meta.title.slice(0, 14);
  const errCnt = getSuiteModuleErrorCount(name);
  const hasErr = errCnt > 0;
  const health = hasErr ? getSuiteModuleHealth(name) : null;
  const rs = _railRowStrings(name, meta, shortLbl);
  const enMv = getCachedMV(ImGui, rs.enKey, isOn);
  if (uiToggle(ImGui, rs.togLbl, enMv, isOn ? _RAIL_TOGGLE_OPTS_ON : _RAIL_TOGGLE_OPTS_OFF)) {
    setModuleEnabled(name, !!enMv.value);
  }
  ImGui.sameLine(0, 5);
  const btnW = Math.max(70, rowW - 38);
  const errSuffix = hasErr ? ' !' : '';
  const errTooltip = hasErr
    ? `\nRUNTIME ERR (${health.errorCount}) [${health.lastErrorHook}]: ${health.lastError}`
    : '';
  const btnLabel = hasErr
    ? `${shortLbl}${errSuffix}${isSelected ? ' >' : ''}##sq_o_${name}`
    : isSelected
      ? rs.btnSel
      : rs.btn;
  const tooltip = hasErr
    ? `${meta.title} (${isOn ? 'ON' : 'OFF'})\n${meta.description}${errTooltip}\nClick to view full controls on the right.`
    : isOn
      ? rs.tipOn
      : rs.tipOff;
  const bo = _railBtnOpts;
  bo.variant = isSelected ? 'primary' : hasErr ? 'danger' : isOn ? 'emerald' : 'ghost';
  bo.tone = isSelected ? 'gold' : hasErr ? 'crimson' : isOn ? 'emerald' : 'secondary';
  bo.active = isSelected;
  bo.width = btnW;
  bo.tooltip = tooltip;
  if (uiButton(ImGui, btnLabel, bo)) {
    _activeSquareTool = '';
    _squareToolExclusive = false;
    clearAllToolDrawers();
    _activeSquareModule = name;
    persistSetting('squareActiveModule', name);
    if (_openPluginDrawers.size > 1) {
      openPluginDrawer(name);
    } else {
      _openPluginDrawers.clear();
      _openPluginDrawers.add(name);
      persistSquareOpenDrawers();
    }
  }
}

function renderSquareRailSection(label, items, groupOn, railW, alwaysGold = false) {
  if (items.length === 0) return;
  const hdrTxt = escImGui(`${label} (${groupOn}/${items.length})`);
  if (alwaysGold || groupOn > 0) ImGui.textColored(PALETTE.gold, hdrTxt);
  else ImGui.textDisabled(hdrTxt);
  for (let k = 0; k < items.length; k++) {
    const it = items[k];
    const isSelected = !_activeSquareTool && (_activeSquareModule === it.name || _openPluginDrawers.has(it.name));
    drawSquareRailModuleRow(it.name, it.meta, isSelected, railW);
  }
  ImGui.spacing();
}

const _railMatchedMap = new Map();
const _railAssigned = new Set();
const _railPinnedItems = [];
const _railGroupBuckets = [];
const _railExtras = [];
const _railMatchedTools = [];
const _canvasValidSet = new Set();
let _canvasValidPluginsRef = null;
let _canvasValidPluginsLen = -1;
const _canvasOpenList = [];

function drawSquareFeatureRail(orderedPlugins, queryTokens, railW, preFiltered = null) {
  const matched = Array.isArray(preFiltered)
    ? preFiltered
    : filterSquarePlugins(orderedPlugins, queryTokens, _squareActiveOnly);
  _railMatchedMap.clear();
  for (let i = 0; i < matched.length; i++) {
    _railMatchedMap.set(matched[i].name, matched[i].meta);
  }

  _railAssigned.clear();

  if (_pinnedSquareModules.size > 0) {
    _railPinnedItems.length = 0;
    let pinnedOn = 0;
    for (const nm of _pinnedSquareModules) {
      if (_railMatchedMap.has(nm)) {
        const meta = _railMatchedMap.get(nm);
        _railPinnedItems.push(_railItem(nm, meta));
        if (meta && meta.enabled) pinnedOn++;
        _railAssigned.add(nm);
      }
    }
    renderSquareRailSection('PINNED', _railPinnedItems, pinnedOn, railW, true);
  }

  const showDevTools = isExpertMode() || queryTokens.length > 0;

  while (_railGroupBuckets.length < SQUARE_RAIL_GROUPS.length) {
    _railGroupBuckets.push([]);
  }
  for (let g = 0; g < SQUARE_RAIL_GROUPS.length; g++) {
    const grp = SQUARE_RAIL_GROUPS[g];
    const items = _railGroupBuckets[g];
    items.length = 0;
    let groupOn = 0;
    for (let j = 0; j < grp.items.length; j++) {
      const nm = grp.items[j];
      if (!_railAssigned.has(nm) && _railMatchedMap.has(nm)) {
        const meta = _railMatchedMap.get(nm);
        _railAssigned.add(nm);
        if (!_shouldShowInRail(showDevTools, nm, meta)) continue;
        items.push(_railItem(nm, meta));
        if (meta && meta.enabled) groupOn++;
      }
    }
    renderSquareRailSection(grp.label, items, groupOn, railW, false);
  }

  _railExtras.length = 0;
  let extrasOn = 0;
  for (let i = 0; i < matched.length; i++) {
    const nm = matched[i].name;
    if (!_railAssigned.has(nm)) {
      if (!_shouldShowInRail(showDevTools, nm, matched[i].meta)) continue;
      _railExtras.push(matched[i]);
      if (matched[i].meta && matched[i].meta.enabled) extrasOn++;
    }
  }
  renderSquareRailSection('COMMUNITY & EXTRA', _railExtras, extrasOn, railW, false);

  _railMatchedTools.length = 0;
  for (let i = 0; i < SQUARE_BUILTIN_TOOLS.length; i++) {
    const tl = SQUARE_BUILTIN_TOOLS[i];
    if (matchesSearchTokens(`${tl.label.toLowerCase()} ${tl.keywords}`, queryTokens)) {
      _railMatchedTools.push(tl);
    }
  }
  const matchedTools = _railMatchedTools;
  if (matchedTools.length > 0) {
    gradientDivider(ImGui, { tone: 'gold', thickness: 1, spacingY: 3 });
    ImGui.textDisabled('SUITE STUDIOS');
    const suiteErrCount = listSuiteModuleErrors().length;
    const offsetDrift = _offsetHealthAudit?.overall === 'DRIFT';
    for (let i = 0; i < matchedTools.length; i++) {
      const tl = matchedTools[i];
      const isSel = _activeSquareTool === tl.id || Boolean(_toolDrawers[tl.id]?.value);
      const isDiagAlert = tl.id === 'diagnostics' && (offsetDrift || suiteErrCount > 0);
      const diagTag = offsetDrift ? ' [DRIFT]' : suiteErrCount > 0 ? ` [${suiteErrCount} ERR]` : '';
      const btnLabel = `${tl.label}${tl.id === 'diagnostics' ? diagTag : ''}${isSel ? ' >' : ''}`;
      if (
        uiButton(ImGui, `${btnLabel}##${tl.btnId || `sq_qt_${tl.id}`}`, {
          variant: isSel ? 'primary' : isDiagAlert ? 'danger' : 'ghost',
          tone: isSel ? (isDiagAlert ? 'crimson' : tl.tone) : isDiagAlert ? 'crimson' : 'secondary',
          active: isSel,
          compact: true,
          width: Math.max(90, railW - 6),
          height: 21,
        })
      ) {
        if (_activeSquareTool === tl.id) {
          _activeSquareTool = '';
          _squareToolExclusive = false;
          clearAllToolDrawers();
        } else {
          clearAllToolDrawers();
          _activeSquareTool = tl.id;
          _squareToolExclusive = false;
          if (_toolDrawers[tl.id]) _toolDrawers[tl.id].value = true;
        }
      }
    }
  }

  if (matched.length === 0 && matchedTools.length === 0) {
    ImGui.textDisabled('No matches.');
  }

  return { matched, matchedTools };
}

function drawSquareStudioCanvas(
  orderedPlugins,
  matched,
  matchedTools,
  queryTokens,
  ledgerSum,
  recentToasts,
  presetObj
) {
  const navMv = getPersistentMV(ImGui, 'cc_sidebar_idx', 0);
  const curNavIdx = Number(navMv.value) || 0;
  if (curNavIdx !== _lastSyncedNavIdx) {
    _lastSyncedNavIdx = curNavIdx;
    applyNavIdxToDrawers(curNavIdx);
  }

  if (orderedPlugins !== _canvasValidPluginsRef || orderedPlugins.length !== _canvasValidPluginsLen) {
    _canvasValidSet.clear();
    for (let i = 0; i < orderedPlugins.length; i++) {
      _canvasValidSet.add(orderedPlugins[i]);
    }
    _canvasValidPluginsRef = orderedPlugins;
    _canvasValidPluginsLen = orderedPlugins.length;
  }
  const validSet = _canvasValidSet;

  if (queryTokens.length > 0) {
    const activeModMatches = matched.some((m) => m.name === _activeSquareModule);
    const activeToolMatches = matchedTools.some((t) => t.id === _activeSquareTool);
    const activeMatches = _activeSquareTool ? activeToolMatches : activeModMatches;
    if (!activeMatches) {
      if (matched.length > 0) {
        _activeSquareModule = matched[0].name;
        _activeSquareTool = '';
        _squareToolExclusive = false;
        clearAllToolDrawers();
        _openPluginDrawers.clear();
        _openPluginDrawers.add(_activeSquareModule);
      } else if (matchedTools.length > 0) {
        clearAllToolDrawers();
        _activeSquareTool = matchedTools[0].id;
        _squareToolExclusive = true;
        if (_toolDrawers[_activeSquareTool]) _toolDrawers[_activeSquareTool].value = true;
      }
    }
  }

  let renderedTool = false;
  if (_activeSquareTool) {
    renderedTool = renderBuiltinToolPanel(_activeSquareTool, ledgerSum, recentToasts, presetObj);
    if (renderedTool) ImGui.spacing();
  } else {
    for (let i = 0; i < SQUARE_BUILTIN_TOOLS.length; i++) {
      const id = SQUARE_BUILTIN_TOOLS[i].id;
      if (_toolDrawers[id]?.value) {
        if (renderBuiltinToolPanel(id, ledgerSum, recentToasts, presetObj)) {
          renderedTool = true;
          ImGui.spacing();
        }
      }
    }
  }

  if (renderedTool && _activeSquareTool && _squareToolExclusive) {
    return;
  }

  const rawOpenDrawers = getOpenPluginDrawers();
  _canvasOpenList.length = 0;
  for (let i = 0; i < rawOpenDrawers.length; i++) {
    if (validSet.has(rawOpenDrawers[i])) _canvasOpenList.push(rawOpenDrawers[i]);
  }
  const openList = _canvasOpenList;
  if (openList.length > 1) {
    for (let i = 0; i < openList.length; i++) {
      renderEmbeddedModuleCard(openList[i], true);
      ImGui.spacing();
    }
    return;
  }

  if (renderedTool && _activeSquareTool) {
    return;
  }

  let targetModule = _activeSquareModule || openList[0];
  if (!targetModule || !validSet.has(targetModule)) {
    targetModule = validSet.has('entity_actions')
      ? 'entity_actions'
      : validSet.has('esp')
        ? 'esp'
        : orderedPlugins[0] || '';
    if (targetModule) _activeSquareModule = targetModule;
  }
  if (targetModule) {
    renderEmbeddedModuleCard(targetModule, false);
  } else {
    uiEmptyState(
      ImGui,
      'Suite Modules Loading',
      'Core modules will appear automatically once main.js finishes initialization.',
      { icon: 'star', tone: 'gold', height: 80 }
    );
  }
}

function drawSquareTopControls(allPlugins) {
  const autoOn = isAnyAutomationActive();
  const availW = getEffectiveAvailWidth(ImGui, 740);
  let rowX = 0;

  rowX = advanceInlineRow(availW, rowX, estimateCompactBtnWidth('STOP ALL'), 6);
  if (
    uiButton(ImGui, 'STOP ALL##sq_stop_all', {
      variant: autoOn ? 'danger' : 'secondary',
      tone: autoOn ? 'crimson' : 'muted',
      height: 22,
      compact: true,
      tooltip: 'Immediately disable all automation modules and release held movement/skills.',
    })
  ) {
    emergencyDisableAutomation();
  }

  const eaEnabled = isModuleEnabled('entity_actions');
  const orbTel = eaEnabled ? getOrbWalkerTelemetry() : { active: false };
  const orbEnabledPref =
    typeof Settings.peek === 'function'
      ? Boolean(Settings.peek('entity_actions', 'orbWalkerEnabled', false))
      : Boolean(orbTel.active);
  const orbRadiusPref =
    typeof Settings.peek === 'function'
      ? Settings.peek('entity_actions', 'orbWalkerDeadzonePx', 75)
      : orbTel.deadzonePx || 75;
  const orbOn = eaEnabled && orbEnabledPref;
  const orbRadius = Math.max(25, Math.min(260, Math.round(Number(orbRadiusPref) || 75)));
  const orbLabel = orbTel.active ? `ORB: LIVE ${orbRadius}px` : orbOn ? `ORB: ${orbRadius}px` : 'ORB: OFF';
  rowX = advanceInlineRow(availW, rowX, estimateCompactBtnWidth(orbLabel), 6);
  if (
    uiButton(ImGui, `${orbLabel}##sq_orb_pill`, {
      variant: orbTel.active ? 'emerald' : orbOn ? 'primary' : 'secondary',
      tone: orbTel.active ? 'emerald' : orbOn ? 'cyan' : 'gold',
      height: 22,
      compact: true,
      tooltip: eaEnabled
        ? `Cursor Orb Walker (deadzone ${orbRadius}px). Click to jump straight to Orb Walker & Deadzone Ring.`
        : 'Enable Combat & Orb Walker and jump straight to Orb Walker & Deadzone Ring settings.',
    })
  ) {
    if (!eaEnabled) setModuleEnabled('entity_actions', true);
    const eaTabMv = getPersistentMV(ImGui, 'ea_tab', 0);
    eaTabMv.value = 1;
    openPluginDrawer('entity_actions');
  }

  rowX = advanceInlineRow(availW, rowX, estimateCompactBtnWidth('Expand ON'), 6);
  if (
    uiButton(ImGui, 'Expand ON##sq_exp_on', {
      variant: 'secondary',
      tone: 'emerald',
      height: 22,
      compact: true,
      tooltip: 'Stack every currently enabled module inline in the studio pane.',
    })
  ) {
    _activeSquareTool = '';
    _squareToolExclusive = false;
    clearAllToolDrawers();
    _openPluginDrawers.clear();
    let opened = 0;
    for (let i = 0; i < allPlugins.length && opened < MAX_PERSISTED_SQUARE_DRAWERS; i++) {
      if (isModuleEnabled(allPlugins[i]) && openPluginDrawer(allPlugins[i], { persist: false })) {
        opened++;
      }
    }
    if (opened > 0) {
      if (_activeSquareModule) persistSetting('squareActiveModule', _activeSquareModule);
      persistSquareOpenDrawers();
    }
  }

  rowX = advanceInlineRow(availW, rowX, estimateCompactBtnWidth('Single'), 6);
  if (
    uiButton(ImGui, 'Single##sq_fold_all', {
      variant: 'secondary',
      tone: 'muted',
      height: 22,
      compact: true,
      tooltip: 'Return to clean single-module focused view.',
    })
  ) {
    _openPluginDrawers.clear();
    if (_activeSquareModule) _openPluginDrawers.add(_activeSquareModule);
    persistSquareOpenDrawers();
    _activeSquareTool = '';
    clearAllToolDrawers();
  }

  const hudLabel = cfg.hudLocked ? 'Unlock HUD' : 'Lock HUD';
  rowX = advanceInlineRow(availW, rowX, estimateCompactBtnWidth(hudLabel), 6);
  if (
    uiButton(ImGui, `${hudLabel}##sq_hud_lk`, {
      variant: 'secondary',
      tone: cfg.hudLocked ? 'emerald' : 'amber',
      height: 22,
      compact: true,
    })
  ) {
    persistSetting('hudLocked', !cfg.hudLocked);
  }

  const curThemeTag = THEME_SHORT_TAGS[getThemePreset()] || 'RUNIC';
  const themeLbl = `Theme: ${curThemeTag}`;
  rowX = advanceInlineRow(availW, rowX, estimateCompactBtnWidth(themeLbl), 6);
  if (
    uiButton(ImGui, `${themeLbl}##sq_theme_cyc`, {
      variant: 'ghost',
      tone: 'cyan',
      height: 22,
      compact: true,
      tooltip: 'Click to cycle Runic UI theme (Obsidian / Bloodstone / Aether / Abyss).',
    })
  ) {
    cycleNextThemePreset();
  }

  const curPresetObj = ACTIVITY_PRESETS.find((p) => p.id === (cfg.activeActivityPreset || ''));
  const presetPreview = curPresetObj ? `Preset: ${curPresetObj.label}` : 'Preset: Select...';
  const presetComboW = 148;
  rowX = advanceInlineRow(availW, rowX, presetComboW, 6);
  const hasPushW = typeof ImGui.pushItemWidth === 'function' && typeof ImGui.popItemWidth === 'function';
  if (hasPushW) ImGui.pushItemWidth(presetComboW);
  try {
    withCombo(ImGui, '##sq_preset_cmb', escImGui(presetPreview), 0, () => {
      for (let i = 0; i < ACTIVITY_PRESETS.length; i++) {
        const p = ACTIVITY_PRESETS[i];
        const isSel = p.id === (cfg.activeActivityPreset || '');
        if (ImGui.selectable(`${rawDrawText(p.label)}##sq_pre_${p.id}`, isSel)) {
          applyActivityPreset(p.id);
        }
        if (p.desc && typeof ImGui.isItemHovered === 'function' && ImGui.isItemHovered()) {
          uiTooltip(ImGui, p.desc);
        }
      }
    });
  } finally {
    if (hasPushW) ImGui.popItemWidth();
  }

  advanceInlineRow(availW, rowX, 118, 6);
  uiExpertToggle(ImGui, 'cc_global_mode');
}

let _lastSquareUiErrKey = '';

const OOM_UI_ERROR_TEXT = 'POE2 Suite UI error: out of memory (recovery mode will drop caches)';

function renderSquareUiErrorBox(section, err) {
  if (isOutOfMemoryError(err)) {
    signalSuiteOom();
    try {
      ImGui.textColored(PALETTE.crimson, OOM_UI_ERROR_TEXT);
    } catch (_) {}
    return;
  }
  const msg = String(err?.message || err || 'Unknown UI error');
  const stackLines =
    typeof err?.stack === 'string'
      ? err.stack
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean)
          .slice(0, 4)
      : [];
  const errKey = `${section}:${msg}:${stackLines[0] || ''}`;
  if (errKey !== _lastSquareUiErrKey) {
    _lastSquareUiErrKey = errKey;
    if (typeof console !== 'undefined' && typeof console.error === 'function') {
      console.error(`[POE2 Suite] ${section} error: ${msg}`, stackLines.join(' | '));
    }
  }
  ImGui.textColored(PALETTE.crimson, escImGui(`POE2 Suite UI error (${section}): ${msg}`));
  for (let i = 0; i < stackLines.length; i++) {
    drawWrappedTextColored(PALETTE.textMuted, escImGui(`  ${stackLines[i].slice(0, 110)}`));
  }
  if (typeof ImGui.button === 'function' && ImGui.button(`Copy Error##cc_err_cp_${section}`)) {
    setClipboardSafe(`POE2 Suite UI error (${section}): ${msg}\n${stackLines.join('\n')}`);
  }
}

const SQUARE_BOX_SIZE = Object.freeze({ x: 780, y: 700 });
const SQUARE_BOX_DEFAULT_POS = Object.freeze({ x: 36, y: 36 });

function drawUnifiedSquareBox() {
  const boxSize = SQUARE_BOX_SIZE;
  const clampedPos = clampWindowToViewport(ImGui, SQUARE_BOX_DEFAULT_POS, boxSize, 8);
  const resetPos = consumeSquareBoxWindowReset();
  ImGui.setNextWindowSize(boxSize, resetPos ? (ImGui.Cond?.Always ?? 1) : (ImGui.Cond?.FirstUseEver ?? 4));
  ImGui.setNextWindowPos(clampedPos, resetPos ? (ImGui.Cond?.Always ?? 1) : (ImGui.Cond?.FirstUseEver ?? 4));
  if (resetPos && typeof ImGui.setNextWindowCollapsed === 'function') {
    ImGui.setNextWindowCollapsed(false, ImGui.Cond?.Always ?? 1);
  }

  withWindow(ImGui, 'POE2 Suite##CommandCenter', null, 0, () => {
    try {
      const { fps, allPlugins, livePlugins, recentToasts, ledgerSum, presetObj } = gatherCommandCenterFrameData();
      gradientHeaderBar(ImGui, 'POE2 Suite -- All-in-One Control Box', {
        tone: 'gold',
        badge: `${fps} FPS | ${livePlugins}/${allPlugins.length} ON`,
        badgeTone: fps >= 55 ? 'emerald' : 'amber',
      });

      drawSquareTopControls(allPlugins);

      const orderedPlugins = getMemoizedOrderedSquarePlugins(allPlugins);
      const searchMv = getPersistentMV(ImGui, 'cc_sq_search', '');
      const preQueryLow = String(searchMv.value || '')
        .trim()
        .toLowerCase();
      const preQueryTokens = preQueryLow ? preQueryLow.split(_RX_H4).filter(Boolean) : [];
      const preMatched =
        preQueryTokens.length > 0
          ? getMemoizedFilteredSquarePlugins(orderedPlugins, preQueryLow, preQueryTokens, _squareActiveOnly)
          : null;
      const showOpenMatched = Boolean(preMatched && preMatched.length >= 1 && preMatched.length <= 6);

      const searchRowW = getEffectiveAvailWidth(ImGui, 740);
      const activeBtnW = 94;
      const openMatchedW = showOpenMatched ? 116 : 0;
      const searchW = Math.max(130, searchRowW - activeBtnW - openMatchedW - (showOpenMatched ? 12 : 6));
      const srch = uiSearchBox(
        ImGui,
        '##cc_sq_search',
        searchMv,
        'Search any feature or tool (orb, deadzone, esp, flask, loot, mapper, profit)...',
        { width: searchW }
      );
      ImGui.sameLine(0, 6);
      if (
        uiButton(ImGui, _squareActiveOnly ? 'Active: ON##sq_act_only' : 'Active Only##sq_act_only', {
          variant: _squareActiveOnly ? 'emerald' : 'secondary',
          tone: _squareActiveOnly ? 'emerald' : 'muted',
          width: activeBtnW,
          height: 24,
          compact: true,
          tooltip: 'Filter the left feature rail to show only enabled modules.',
        })
      ) {
        setSquareActiveOnlyFilter(!_squareActiveOnly);
      }
      if (showOpenMatched && preMatched) {
        ImGui.sameLine(0, 6);
        if (
          uiButton(ImGui, `Open (${preMatched.length})##sq_open_matched`, {
            variant: 'primary',
            tone: 'gold',
            width: openMatchedW,
            height: 24,
            compact: true,
            tooltip: 'Stack all matched modules inline in the studio pane.',
          })
        ) {
          _activeSquareTool = '';
          _squareToolExclusive = false;
          clearAllToolDrawers();
          _openPluginDrawers.clear();
          let opened = 0;
          for (let i = 0; i < preMatched.length && opened < MAX_PERSISTED_SQUARE_DRAWERS; i++) {
            if (openPluginDrawer(preMatched[i].name, { persist: false })) opened++;
          }
          if (opened > 0) {
            if (_activeSquareModule) persistSetting('squareActiveModule', _activeSquareModule);
            persistSquareOpenDrawers();
          }
        }
      }
      const queryLow = String(srch.value || '')
        .trim()
        .toLowerCase();
      const queryTokens = queryLow ? queryLow.split(_RX_H4).filter(Boolean) : [];
      const resolvedMatched =
        queryLow === preQueryLow && preMatched
          ? preMatched
          : getMemoizedFilteredSquarePlugins(orderedPlugins, queryLow, queryTokens, _squareActiveOnly);

      gradientDivider(ImGui, { tone: 'gold', centerGlow: true, spacingY: 4 });

      const bodyAvailW = getEffectiveAvailWidth(ImGui, 740);
      const borderFlag = ImGui.ChildFlags?.Border ?? 1;
      const stackedLayout = bodyAvailW < 640;

      if (stackedLayout) {
        let railRes = { matched: [], matchedTools: [] };
        withChild(ImGui, '##cc_sq_rail', 0, 175, borderFlag, 0, () => {
          railRes = drawSquareFeatureRail(orderedPlugins, queryTokens, Math.max(200, bodyAvailW - 18), resolvedMatched);
        });
        ImGui.spacing();
        withChild(ImGui, '##cc_sq_scroll', 0, 0, ImGui.ChildFlags?.None ?? 0, 0, () => {
          drawSquareStudioCanvas(
            orderedPlugins,
            railRes.matched,
            railRes.matchedTools,
            queryTokens,
            ledgerSum,
            recentToasts,
            presetObj
          );
        });
      } else {
        const railW = Math.min(224, Math.max(180, Math.floor(bodyAvailW * 0.29)));
        let railRes = { matched: [], matchedTools: [] };
        withChild(ImGui, '##cc_sq_rail', railW, 0, borderFlag, 0, () => {
          railRes = drawSquareFeatureRail(orderedPlugins, queryTokens, railW - 14, resolvedMatched);
        });
        ImGui.sameLine(0, 8);
        withChild(ImGui, '##cc_sq_scroll', 0, 0, ImGui.ChildFlags?.None ?? 0, 0, () => {
          drawSquareStudioCanvas(
            orderedPlugins,
            railRes.matched,
            railRes.matchedTools,
            queryTokens,
            ledgerSum,
            recentToasts,
            presetObj
          );
        });
      }
    } catch (err) {
      renderSquareUiErrorBox('box', err);
    }
  });
}

function drawClassicCommandCenter() {
  const isDocked =
    typeof Plugins !== 'undefined' && typeof Plugins.isDocked === 'function' ? Plugins.isDocked(PLUGIN_NAME) : false;

  const clampedClassic = clampWindowToViewport(ImGui, { x: 48, y: 54 }, { x: 820, y: 610 });
  ImGui.setNextWindowSize({ x: 820, y: 610 }, ImGui.Cond?.FirstUseEver ?? 4);
  ImGui.setNextWindowPos({ x: clampedClassic.x, y: clampedClassic.y }, ImGui.Cond?.FirstUseEver ?? 4);

  withWindow(ImGui, 'Runic Command Center##CommandCenter', null, 0, () => {
    try {
      const { fps, livePlugins, recentToasts, ledgerSum, presetObj } = gatherCommandCenterFrameData();
      gradientHeaderBar(ImGui, 'Runic Command Center', {
        tone: 'gold',
        badge: presetObj ? presetObj.name.toUpperCase() : 'RUNIC',
        badgeTone: 'gold',
      });

      if (uiButton(ImGui, '1-Box Mode##cc_hdr_1box', { variant: 'primary', tone: 'gold', height: 22, compact: true })) {
        setUnifiedSquareBoxMode(true);
      }
      ImGui.sameLine(0, 6);
      if (
        uiButton(ImGui, 'Ctrl+K Palette##cc_hdr_pal', { variant: 'secondary', tone: 'gold', height: 22, compact: true })
      ) {
        if (_paletteState.open) _paletteState.open = false;
        else openCommandPalette();
      }
      ImGui.sameLine(0, 6);
      if (
        uiButton(ImGui, cfg.hudLocked ? 'Unlock HUD##cc_hdr_lk' : 'Lock HUD##cc_hdr_lk', {
          variant: 'secondary',
          tone: cfg.hudLocked ? 'emerald' : 'amber',
          height: 22,
          compact: true,
        })
      ) {
        persistSetting('hudLocked', !cfg.hudLocked);
      }
      ImGui.sameLine(0, 6);
      uiExpertToggle(ImGui, 'cc_global_mode');
      if (typeof Plugins !== 'undefined' && typeof Plugins.dock === 'function') {
        ImGui.sameLine(0, 6);
        if (dockButton(ImGui, isDocked ? 'Undock' : 'Dock', isDocked, 68, 22)) {
          try {
            if (isDocked && typeof Plugins.undock === 'function') Plugins.undock(PLUGIN_NAME);
            else Plugins.dock(PLUGIN_NAME);
          } catch (e) {
            console.warn('[command_center] Dock toggle failed:', e?.message || e);
          }
        }
      }

      gradientDivider(ImGui, { tone: 'gold', centerGlow: true, spacingY: 5 });

      const navItems = [
        {
          id: 'cockpit',
          section: 'Command',
          label: 'Cockpit & Presets',
          badge: `${fps}`,
          tone: fps >= 55 ? 'emerald' : 'amber',
          statusDot: isAnyAutomationActive() ? 'emerald' : 'gold',
        },
        {
          id: 'ledger',
          section: 'Command',
          label: 'Wealth & Run Ledger',
          badge: ledgerSum.divPerHour >= 0.05 ? `${ledgerSum.divPerHour.toFixed(1)}D` : `${ledgerSum.completedCount}`,
          tone: 'gold',
        },
        {
          id: 'plugins',
          section: 'Command',
          label: 'Plugin Manager & Dock',
          badge: `${livePlugins}`,
          tone: 'gold',
        },
        {
          id: 'weakaura',
          section: 'Studio',
          label: 'Weak-Aura HUD',
          badge: cfg.waEnabled ? 'LIVE' : 'OFF',
          tone: cfg.waEnabled ? 'emerald' : 'muted',
        },
        {
          id: 'theme',
          section: 'Studio',
          label: 'Theme & HUD Studio',
          tone: 'cyan',
        },
        {
          id: 'perf',
          section: 'Diagnostics',
          label: 'Frame Profiler',
          badge: PerfProfiler.getWorstSpikeFrame() ? 'SPIKE' : PerfProfiler.enabled ? 'ON' : '',
          tone: PerfProfiler.getWorstSpikeFrame() ? 'crimson' : 'cyan',
        },
        {
          id: 'alerts',
          section: 'Diagnostics',
          label: 'Alert History',
          badge: recentToasts.length > 0 ? `${recentToasts.length}` : '',
          tone: 'amber',
        },
      ];

      const navMv = getPersistentMV(ImGui, 'cc_sidebar_idx', 0);
      sidebarNav(
        ImGui,
        'cc_main_nav',
        navItems,
        navMv,
        (_item, idx) => {
          if (idx === 0) drawCockpitTab();
          else if (idx === 1) drawWealthLedgerTab();
          else if (idx === 2) drawPluginManagerTab();
          else if (idx === 3) drawWeakAuraStudioTab();
          else if (idx === 4) drawThemeAndHudStudioTab();
          else if (idx === 5) drawPerformanceProfilerTab();
          else drawAlertHistoryTab();
        },
        {
          sidebarWidth: 192,
          tone: 'gold',
          title: 'COMMAND CENTER',
          subtitle: 'Ctrl+K Quick Actions',
        }
      );
    } catch (err) {
      renderSquareUiErrorBox('classic', err);
    }
  });
}

function onDrawUI() {
  if (typeof ImGui === 'undefined' || !ImGui) return;
  if (typeof Plugins !== 'undefined' && typeof Plugins.isUiVisible === 'function' && !Plugins.isUiVisible()) {
    return;
  }

  try {
    syncSettingsIfNeeded();
    setUnifiedMenuHostActive(true);
    setUnifiedBoxModeEnabled(cfg.unifiedSquareBox !== false);
  } catch (e) {
    if (isOutOfMemoryError(e)) throw e;
  }

  withTheme(ImGui, cfg.unifiedSquareBox !== false ? drawUnifiedSquareBox : drawClassicCommandCenter);
}

const _ccFrameData = { fps: 60, allPlugins: [], livePlugins: 0, recentToasts: [], ledgerSum: null, presetObj: null };

function gatherCommandCenterFrameData() {
  const d = _ccFrameData;
  d.fps =
    _sparkCount > 0 ? Math.round(_lastFps) : Math.round(Number(ImGui.io?.gameFramerate || ImGui.io?.framerate) || 60);
  d.allPlugins = listManageablePlugins();
  d.livePlugins = _manageableEnabledCount;
  d.recentToasts = getRecentToasts();
  d.ledgerSum = getCachedLedgerSummary(Date.now());
  d.presetObj = THEME_PRESETS[getThemePreset()] || null;
  return d;
}

let _squareBoxResetPending = false;

export function requestSquareBoxWindowReset() {
  _squareBoxResetPending = true;
}

function consumeSquareBoxWindowReset() {
  if (!_squareBoxResetPending) return false;
  _squareBoxResetPending = false;
  return true;
}

export const commandCenterPlugin = {
  author: 'Jmr',
  description:
    'All-in-One Square Menu Box (zero tabs, zero floating windows): toggle and configure every PoE2 plugin, presets, WeakAuras, ledger & themes in one box.',
  onEnable() {
    syncSettingsIfNeeded();
    setUnifiedBoxModeEnabled(cfg.unifiedSquareBox !== false);
    setUnifiedMenuHostActive(true);
    if (cfg.themePreset && THEME_PRESETS[cfg.themePreset]) {
      setThemePreset(cfg.themePreset);
    }
    if (!_ledgerAreaUnsub && typeof POE2Cache.onAreaChange === 'function') {
      _ledgerAreaUnsub = POE2Cache.onAreaChange(() => {
        invalidateLedgerCache();
        _mapStateAt = 0;
        _lastBagSnapshotAt = 0;
        _lastXpSampleAt = 0;
        if (cfg.autoSnapshotLoot) {
          const inv = getSafeMainInventory();
          if (inv) {
            try {
              SessionLedger.rebaseInventorySnapshot(inv.items);
            } catch (_) {}
          }
        }
      });
    }
  },
  onDisable() {
    _paletteState.open = false;
    setUnifiedMenuHostActive(false);
    clearTransientCommandCenterMemos();
    if (typeof _ledgerAreaUnsub === 'function') {
      try {
        _ledgerAreaUnsub();
      } catch (e) {
        console.warn('[command_center] Area change unsubscribe failed:', e?.message || e);
      }
      _ledgerAreaUnsub = null;
    }
    try {
      SessionLedger.flush();
    } catch (e) {
      console.warn('[command_center] Ledger flush failed on disable:', e?.message || e);
    }
  },
  onDraw,
  onDrawUI,
};

export default commandCenterPlugin;
