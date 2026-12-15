import { POE2Cache, poe2 } from '../../poe2_cache.js';
import { Settings } from '../../Settings.js';
import { isEmbeddedWindowMode, isSuiteModuleEnabled, onSessionReset } from '../../core/unified_menu_host.js';
import {
  OFFSETS,
  isUserPtr,
  isInGameMemorySafe,
  getGameUi,
  readControlName,
  readStdWString,
  readAreaLevel,
  readQuestFlagBitset,
  readAreaRooms,
} from '../../core/offsets.js';
import { RoomProgress, roomProgressText } from '../../core/explore/room_progress.js';
import { matchBossArenaTiles } from '../../core/tgt_radar.js';
import { uiChildren, uiVisible, getTrackedQuests } from '../../ui_tree.js';
import { getZoneGuide } from '../../core/zone_guide.js';
import { HIDEOUT_AREA_IDS } from '../../generated/world_areas_db.js';
import { SessionLedger } from '../../core/session_ledger.js';
import {
  PALETTE,
  escImGui,
  rawDrawText,
  colorToU32,
  getCachedMV,
  getEffectiveAvailWidth,
  withTheme,
  withWindow,
  setStandaloneWindowHints,
  withChild,
  withTable,
  withCard,
  sectionHeader,
  statusBadge,
  dockButton,
  gradientHeaderBar,
  gradientDivider,
  uiKpiStrip,
  uiButton,
  uiToggle,
  uiSearchBox,
  uiChipGroup,
  uiSortableTableHeader,
  uiHelpMarker,
  uiTooltip,
  uiEmptyState,
  segmentedTabs,
  reserveHudSlot,
} from '../../core/imgui_theme.js';

const PLUGIN_NAME = 'QuestTracker';
const AREAS_PATH = '../../scripts/poe2-scripts/CommunityScripts/QuestTracker/data/areas.json';
const GUIDE_PATH = '../../scripts/poe2-scripts/CommunityScripts/QuestTracker/data/guide.json';

const ACT_START_AREAS = Object.freeze(['g1_1', 'g2_1', 'g3_1', 'g4_town', 'g5_1', 'g6_town']);

const DEFAULT_SETTINGS = Object.freeze({
  checkedRewards: [],
  lastStepByAct: {},
  leagueStartMode: true,
  showOptionalLines: true,
  showCampaignHudPill: true,
  showRoomProgress: false,
  campaignRadarGps: true,
  uncheckedOnly: false,
});

const QT_TABS = [
  { id: 'guide', label: 'GPS Guide' },
  { id: 'rewards', label: 'Rewards & Trials' },
  { id: 'zones', label: 'Act Zones' },
  { id: 'quests', label: 'HUD Quests' },
];

const REWARD_FILTER_CHIPS = [
  { id: 'all', label: 'All Rewards', tone: 'gold', tooltip: 'Show all campaign permanent rewards, bosses & trials.' },
  { id: 'unchecked', label: 'Unchecked Only', tone: 'emerald', tooltip: 'Hide rewards you have already completed.' },
];

export const CAMPAIGN_REWARDS_CATALOG = Object.freeze([
  {
    id: 'a1_beira',
    act: 1,
    areaId: 'g1_2',
    kind: 'RES',
    reward: '+10% Cold Resistance',
    boss: 'Beira of the Rotten Pack',
    flagRows: [3733],
  },
  {
    id: 'a1_crowbell',
    act: 1,
    areaId: 'g1_11',
    kind: 'PASSIVE',
    reward: '+2 Weapon Set Passives',
    boss: 'The Crowbell',
    flagRows: [3738],
  },
  {
    id: 'a1_king_mists',
    act: 1,
    areaId: 'g1_12',
    kind: 'SPIRIT',
    spiritDelta: 30,
    reward: '+30 Spirit (Gembloom)',
    boss: 'The King in the Mists',
    flagRows: [4753, 4791],
  },
  {
    id: 'a1_unas_lute',
    act: 1,
    areaId: 'g1_13_1',
    kind: 'PASSIVE',
    reward: "+2 Weapon Set Passives (Una's Lute)",
    boss: "Una's Lute (Ogham Farmlands)",
    flagRows: [3741],
  },
  {
    id: 'a1_candlemass',
    act: 1,
    areaId: 'g1_15',
    kind: 'LIFE',
    lifeDelta: 20,
    reward: '+20 Maximum Life',
    boss: 'Candlemass, the Living Rite',
    flagRows: [3735],
  },
  {
    id: 'a2_balbala',
    act: 2,
    areaId: 'g2_2',
    kind: 'TRIAL',
    reward: 'Trial of the Sekhemas Unlock',
    boss: 'Balbala, the Traitor',
    flagRows: [4328, 4605, 4939],
  },
  {
    id: 'a2_kabala',
    act: 2,
    areaId: 'g2_4_1',
    kind: 'PASSIVE',
    reward: '+2 Weapon Set Passives',
    boss: 'Kabala, Constrictor Queen',
    flagRows: [4347],
  },
  {
    id: 'a2_altar',
    act: 2,
    areaId: 'g2_6',
    kind: 'BUFF',
    reward: '+1 Charm Slot & Relic Choice (+30% Charm / +15% Mana)',
    boss: 'Medallion Altar (Valley of the Titans)',
    flagRows: [7195, 4637, 4638],
  },
  {
    id: 'a2_garukhan',
    act: 2,
    areaId: 'g2_9_2',
    kind: 'RES',
    reward: '+10% Lightning Resistance',
    boss: 'Sisters of Garukhan',
    flagRows: [4898],
  },
  {
    id: 'a2_letter',
    act: 2,
    areaId: 'g2_8',
    kind: 'PASSIVE',
    reward: '+2 Weapon Set Passives',
    boss: 'Final Letter (Shambrin)',
    flagRows: [4333],
  },
  {
    id: 'a3_silverfist',
    act: 3,
    areaId: 'g3_3',
    kind: 'PASSIVE',
    reward: '+2 Weapon Set Passives',
    boss: 'Mighty Silverfist',
    flagRows: [4682],
  },
  {
    id: 'a3_venom',
    act: 3,
    areaId: 'g3_4',
    kind: 'BUFF',
    reward: 'Venom Draught Permanent Choice',
    boss: 'Servi (Venom Vial)',
    flagRows: [2814, 3783, 4686, 4688],
  },
  {
    id: 'a3_chaos',
    act: 3,
    areaId: 'g3_5',
    kind: 'TRIAL',
    reward: 'Trial of Chaos Unlock',
    boss: 'Xyclucian, the Chimera',
    flagRows: [2164, 3761, 4825, 2691],
  },
  {
    id: 'a3_bogwitch',
    act: 3,
    areaId: 'g3_7',
    kind: 'SPIRIT',
    spiritDelta: 30,
    reward: '+30 Spirit (Ignagduk)',
    boss: 'Ignagduk, the Bog Witch',
    flagRows: [4755, 3778],
  },
  {
    id: 'a3_blackjaw',
    act: 3,
    areaId: 'g3_6_1',
    kind: 'RES',
    reward: '+10% Fire Resistance',
    boss: 'Blackjaw, the Remnant',
    flagRows: [3785],
  },
  {
    id: 'a3_heart',
    act: 3,
    areaId: 'g3_16',
    kind: 'PASSIVE',
    reward: '+2 Weapon Set Passives',
    boss: 'Sacrificial Heart Altar',
    flagRows: [4831, 4833, 4822],
  },
  {
    id: 'a4_tujen_passives',
    act: 4,
    areaId: 'g4_2_2',
    kind: 'PASSIVE',
    reward: '+2 Weapon Set Passives (Tujen)',
    boss: "Tujen (Journey's End -> Kingsmarch)",
    flagRows: [999, 3803],
  },
  {
    id: 'a4_shark_fin',
    act: 4,
    areaId: 'g4_3_1',
    kind: 'BUFF',
    reward: 'Shark Fin Permanent Choice (Kaimana)',
    boss: 'Great White One (Whakapanu Island)',
    flagRows: [5692, 5638, 5639],
  },
  {
    id: 'a4_prison_flask',
    act: 4,
    areaId: 'g4_5_1',
    kind: 'BUFF',
    reward: '+30% Life / Mana Flask Recovery',
    boss: 'Chapel Shrine (Abandoned Prison)',
    flagRows: [278, 152, 153],
  },
  {
    id: 'a4_eye_hinekora',
    act: 4,
    areaId: 'g4_4_1',
    kind: 'BUFF',
    reward: '+5% Maximum Mana (Eye of Hinekora)',
    boss: 'Hall of Tests Shrine',
    flagRows: [],
  },
  {
    id: 'a4_hinekora',
    act: 4,
    areaId: 'g4_4_2',
    kind: 'PASSIVE',
    reward: '+2 Weapon Set Passives (Yama the White)',
    boss: 'Yama the White (Halls of the Dead)',
    flagRows: [311, 1000, 4293],
  },
  {
    id: 'a4_tattoo_cold',
    act: 4,
    areaId: 'g4_4_2',
    kind: 'RES',
    reward: '+5% Cold Resistance or +5 Intelligence',
    boss: 'Halls of the Dead Tattoo Pillar 1',
    flagRows: [477, 307, 473],
  },
  {
    id: 'a4_tattoo_fire',
    act: 4,
    areaId: 'g4_4_2',
    kind: 'RES',
    reward: '+5% Fire Resistance or +5 Strength',
    boss: 'Halls of the Dead Tattoo Pillar 2',
    flagRows: [478, 309, 475],
  },
  {
    id: 'a4_tattoo_lightning',
    act: 4,
    areaId: 'g4_4_2',
    kind: 'RES',
    reward: '+5% Lightning Resistance or +5 Dexterity',
    boss: 'Halls of the Dead Tattoo Pillar 3',
    flagRows: [476, 305, 471],
  },
  {
    id: 'a4_scourge',
    act: 4,
    areaId: 'g4_7',
    kind: 'BOSS',
    reward: 'Scourge of the Skies Defeated',
    boss: 'Scourge of the Skies (Shrike Island)',
    flagRows: [5207],
  },
  {
    id: 'a4_tavakai',
    act: 4,
    areaId: 'g4_11_2',
    kind: 'BOSS',
    reward: 'Act 4 Completion -> Oriath',
    boss: 'Tavakai',
    flagRows: [375, 5210],
  },
  {
    id: 'a5_water_wheel',
    act: 5,
    areaId: 'g5_3_1',
    kind: 'BUFF',
    reward: 'Mysterious Vial Permanent Choice',
    boss: 'Water Wheel',
    flagRows: [6327],
  },
  {
    id: 'a5_den_pleasure',
    act: 5,
    areaId: 'g5_4',
    kind: 'PASSIVE',
    reward: '+2 Weapon Set Passives (Den of Pleasure)',
    boss: 'Dwarven Pipe Boss',
    flagRows: [5758, 4477],
  },
  {
    id: 'a5_arena',
    act: 5,
    areaId: 'g5_6',
    kind: 'PASSIVE',
    reward: '+2 Weapon Set Passives (Grand Arena)',
    boss: 'Grand Arena Champion',
    flagRows: [6333, 6648],
  },
  {
    id: 'a5_blighted_crypt',
    act: 5,
    areaId: 'g5_8_2',
    kind: 'SPIRIT',
    spiritDelta: 30,
    reward: '+30 Spirit (Gemcrust Skull)',
    boss: 'Blighted Crypt',
    flagRows: [1005, 6334],
  },
  {
    id: 'a5_cradle',
    act: 5,
    areaId: 'g5_13',
    kind: 'PASSIVE',
    reward: 'Act 5 Permanent Upgrade',
    boss: 'Cradle of the Nine',
    flagRows: [5816, 5731],
  },
  {
    id: 'a5_saviour',
    act: 5,
    areaId: 'g5_16',
    kind: 'BOSS',
    reward: 'Act 5 Pinnacle -> Act 6',
    boss: 'Square of the Saviour',
    flagRows: [5729, 7200],
  },
  {
    id: 'a6_dreams',
    act: 6,
    areaId: 'g6_5',
    kind: 'BOSS',
    reward: '4 Dream Fragments -> Domain',
    boss: "Oriana's Dream",
    flagRows: [6494, 6649],
  },
  {
    id: 'a6_beast',
    act: 6,
    areaId: 'g6_6_2',
    kind: 'BOSS',
    reward: 'Endgame Atlas Unlock',
    boss: 'The Beast',
    flagRows: [5738, 6502],
  },
]);

const REWARDS_BY_AREA_ID = (() => {
  const m = new Map();
  for (let i = 0; i < CAMPAIGN_REWARDS_CATALOG.length; i++) {
    const r = CAMPAIGN_REWARDS_CATALOG[i];
    const k = r.areaId.toLowerCase();
    const list = m.get(k) || [];
    list.push(r);
    m.set(k, list);
  }
  return m;
})();

let enabled = false;
let dataLoaded = false;
let loadError = '';
let lastLoadAttemptAt = 0;

let actsAreas = [];
let areaById = new Map();
let guideActs = [];
let flatGuideSteps = [];

let selectedActIdx = 0;
let currentRawStepIdx = 0;
let leagueStartMode = true;
let showOptionalLines = true;
let showCampaignHudPill = true;
let campaignRadarGps = true;
let uncheckedOnly = false;
let activeTab = 'guide';
let zoneSearchQuery = '';
let lastAreaId = '';
let cachedLiveAreaLevel = 0;
let _loadedForPlayer = null;
let _areaSub = null;

const autoCheckedRewards = new Set();
let _lastQuestFlagPollAt = 0;
let _questFlagStatus = 'manual';
let _lastRadarPathPollAt = 0;
let _lastRadarPathSig = '';
let _activeRadarPathCount = 0;

const checkedRewards = new Set();
let _checkedRewardsVersion = 0;
let lastStepByAct = {};
let _rewardsCacheKey = '';
let _rewardsCacheRows = [];
let _rewardsSortCacheKey = '';
let _rewardsSortCacheRows = [];
let _zonesCacheKey = '';
let _zonesCacheRows = [];
let _zonesSortCacheKey = '';
let _zonesSortCacheRows = [];
let _qtPillSummaryKey = '';
let _qtPillSummaryText = '';
let _qtPillKeyAct = -1;
let _qtPillKeyIdx = -1;
let _qtPillKeyFlags = -1;
let _qtPillKeyLen = -1;
let _qtPillBadgeXp = -2;
let _qtPillBadgeTxt = '';
let _qtPillBodyTxt = '';

export function selectZoneRewardBanner(areaId, checkedSet = checkedRewards) {
  const key = String(areaId || '').toLowerCase();
  const list = key ? REWARDS_BY_AREA_ID.get(key) : null;
  if (!list || list.length === 0) return null;
  const doneSet = checkedSet instanceof Set ? checkedSet : checkedRewards;
  const remaining = [];
  for (let i = 0; i < list.length; i++) {
    if (!doneSet.has(list[i].id)) remaining.push(list[i]);
  }
  if (remaining.length === 0) {
    return {
      allDone: true,
      remainingCount: 0,
      totalCount: list.length,
      primary: list[0],
      text: `Zone Rewards Complete (${list.length}/${list.length} checked)`,
    };
  }
  const extra = remaining.length > 1 ? ` (+${remaining.length - 1} more in zone)` : '';
  return {
    allDone: false,
    remainingCount: remaining.length,
    totalCount: list.length,
    primary: remaining[0],
    text: `Zone Reward: [${remaining[0].kind}] ${remaining[0].reward}${extra}`,
  };
}

export function summarizeMissingCampaignRewards(checkedSet = checkedRewards, maxAct = 6) {
  const doneSet = checkedSet instanceof Set ? checkedSet : checkedRewards;
  const actCap = Math.max(1, Math.min(6, Number(maxAct) || 6));
  const missingItems = [];
  let passiveCount = 0;
  let spiritPoints = 0;
  let resCount = 0;
  let lifePoints = 0;
  let trialCount = 0;
  let buffCount = 0;

  for (let i = 0; i < CAMPAIGN_REWARDS_CATALOG.length; i++) {
    const r = CAMPAIGN_REWARDS_CATALOG[i];
    if (r.act > actCap || r.kind === 'BOSS') continue;
    if (doneSet.has(r.id)) continue;
    missingItems.push(r);
    if (r.kind === 'PASSIVE') passiveCount++;
    else if (r.kind === 'SPIRIT') spiritPoints += Number.isFinite(Number(r.spiritDelta)) ? Number(r.spiritDelta) : 30;
    else if (r.kind === 'RES') resCount++;
    else if (r.kind === 'LIFE') lifePoints += Number.isFinite(Number(r.lifeDelta)) ? Number(r.lifeDelta) : 20;
    else if (r.kind === 'TRIAL') trialCount++;
    else if (r.kind === 'BUFF') buffCount++;
  }

  const parts = [];
  if (passiveCount > 0) parts.push(`${passiveCount} Passive Book${passiveCount === 1 ? '' : 's'}`);
  if (spiritPoints > 0) parts.push(`+${spiritPoints} Spirit`);
  if (resCount > 0) parts.push(`${resCount} Res`);
  if (lifePoints > 0) parts.push(`+${lifePoints} Life`);
  if (trialCount > 0) parts.push(`${trialCount} Trial${trialCount === 1 ? '' : 's'}`);
  if (buffCount > 0) parts.push(`${buffCount} Buff${buffCount === 1 ? '' : 's'}`);

  const summaryText =
    parts.length > 0
      ? `Missing Permanent Upgrades (A1-A${actCap}): ${parts.join(' | ')}`
      : 'All Permanent Upgrades Checked!';
  const clipboardText =
    missingItems.length > 0
      ? `${summaryText}\n${missingItems.map((r) => `- [A${r.act} ${r.kind}] ${r.reward} (${r.boss})`).join('\n')}`
      : summaryText;

  return {
    missingCount: missingItems.length,
    passiveCount,
    spiritPoints,
    resCount,
    lifePoints,
    trialCount,
    buffCount,
    missingItems,
    summaryText,
    clipboardText,
  };
}

let _actStepsCacheKey = '';
let _actStepsCache = [];

let cachedQuestSelectorEl = 0;
let cachedQuestSelectorArea = '';
let cachedQuestSelector = { found: false, visible: false, title: '', checkedAt: 0 };
let cachedTracked = { items: [], checkedAt: 0 };

let showRoomProgress = false;
const _roomProgress = new RoomProgress();

function readRoomProgressText(areaKey) {
  try {
    const api = getSafePoe2();
    const player = POE2Cache.getLocalPlayer();
    if (!api || !player || POE2Cache.inLoadingTransition || !isInGameMemorySafe(api)) return '';
    const rooms = readAreaRooms(api);
    return roomProgressText(_roomProgress.observe(areaKey, rooms, player.gridX, player.gridY, Date.now()));
  } catch (_) {
    return '';
  }
}

function getSafePoe2() {
  return (POE2Cache && typeof POE2Cache.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() : null) || poe2 || null;
}

function getSafeAreaInfo() {
  try {
    const api = getSafePoe2();
    if (POE2Cache.inLoadingTransition || (api && !isInGameMemorySafe(api))) {
      return null;
    }
    let info = null;
    if (POE2Cache && typeof POE2Cache.getArea === 'function') {
      info = POE2Cache.getArea();
    }
    if (!info && api && typeof api.getAreaInfo === 'function') {
      info = api.getAreaInfo() || null;
    }
    if (!info || info.isLoaded === false || info.isValid === false) return null;
    return info;
  } catch (_) {}
  return null;
}

function persistSettingsKey(key, value) {
  try {
    Settings.set(PLUGIN_NAME, key, value);
  } catch (_) {}
}

let _cachedLiveAreaId = '';
let _cachedLiveAreaInst = -1;
let _actChipsMemoCount = 0;
let _actChipsMemo = [];
let _missingSummaryMemoVer = -1;
let _missingSummaryMemo = null;

function resetQuestSessionState() {
  lastAreaId = '';
  selectedActIdx = 0;
  currentRawStepIdx = 0;
  lastStepByAct = {};
  checkedRewards.clear();
  autoCheckedRewards.clear();
  _lastQuestFlagPollAt = 0;
  _questFlagStatus = 'manual';
  _lastRadarPathPollAt = 0;
  _lastRadarPathSig = '';
  _activeRadarPathCount = 0;
  _checkedRewardsVersion++;
  _missingSummaryMemoVer = -1;
  _missingSummaryMemo = null;
  cachedLiveAreaLevel = 0;
  _cachedLiveAreaId = '';
  _cachedLiveAreaInst = -1;
  cachedQuestSelectorEl = 0;
  cachedQuestSelectorArea = '';
  cachedQuestSelector = { found: false, visible: false, title: '', checkedAt: 0 };
  cachedTracked = { items: [], checkedAt: 0 };
  _actStepsCacheKey = '';
  _actStepsCache = [];
  _rewardsCacheKey = '';
  _rewardsCacheRows = [];
  _rewardsSortCacheKey = '';
  _rewardsSortCacheRows = [];
  _zonesCacheKey = '';
  _zonesCacheRows = [];
  _zonesSortCacheKey = '';
  _zonesSortCacheRows = [];
  _qtPillSummaryKey = '';
  _qtPillSummaryText = '';
  _qtPillBadgeXp = -2;
  _qtPillBadgeTxt = '';
}

onSessionReset(() => {
  _roomProgress.reset();
  resetQuestSessionState();
  _loadedForPlayer = null;
});

function syncSettingsIfNeeded() {
  try {
    const player = POE2Cache.getLocalPlayer();
    const nm = Settings.getValidPlayerName(player);
    if (!nm || nm === _loadedForPlayer) return;
    if (_loadedForPlayer !== null) {
      resetQuestSessionState();
    }
    const saved = Settings.get(PLUGIN_NAME, DEFAULT_SETTINGS);
    leagueStartMode = saved.leagueStartMode !== false;
    showOptionalLines = saved.showOptionalLines !== false;
    showCampaignHudPill = saved.showCampaignHudPill !== false;
    campaignRadarGps = saved.campaignRadarGps !== false;
    uncheckedOnly = saved.uncheckedOnly === true;
    showRoomProgress = saved.showRoomProgress === true;
    checkedRewards.clear();
    if (Array.isArray(saved.checkedRewards)) {
      for (let i = 0; i < saved.checkedRewards.length; i++) {
        if (typeof saved.checkedRewards[i] === 'string' && saved.checkedRewards[i]) {
          checkedRewards.add(saved.checkedRewards[i]);
        }
      }
    }
    _checkedRewardsVersion++;
    lastStepByAct = saved.lastStepByAct && typeof saved.lastStepByAct === 'object' ? { ...saved.lastStepByAct } : {};
    const savedCurStep = Number(lastStepByAct[selectedActIdx]);
    if (Number.isInteger(savedCurStep) && savedCurStep >= 0) {
      currentRawStepIdx = savedCurStep;
    }
    _actStepsCacheKey = '';
    _loadedForPlayer = nm;
  } catch (_) {}
}

function persistCheckedRewards() {
  persistSettingsKey('checkedRewards', Array.from(checkedRewards).sort());
}

function readJsonAsset(filePath) {
  if (typeof fs === 'undefined' || typeof fs.readFile !== 'function') {
    return null;
  }
  const raw = fs.readFile(filePath);
  if (!raw || typeof raw !== 'string') return null;
  return JSON.parse(raw);
}

export function computeXpPenalty(playerLevel, areaLevel) {
  const pLvl = Number(playerLevel);
  const aLvl = Number(areaLevel);
  if (!Number.isFinite(pLvl) || !Number.isFinite(aLvl) || pLvl <= 0 || aLvl <= 0) {
    return { pct: 100, safeDelta: 3, diff: 0, status: 'UNKNOWN' };
  }
  const safeDelta = Math.floor(3 + pLvl / 16);
  const diff = pLvl - aLvl;
  const absDiff = Math.abs(diff);
  if (absDiff <= safeDelta) {
    return { pct: 100, safeDelta, diff, status: 'OPTIMAL' };
  }
  const effectiveDiff = absDiff - safeDelta;
  const mult = Math.pow((pLvl + 5) / (pLvl + 5 + Math.pow(effectiveDiff, 2.5)), 1.5);
  const pct = Math.max(2, Math.min(100, Math.round(mult * 100)));
  return {
    pct,
    safeDelta,
    diff,
    status: diff > 0 ? 'OVER' : 'UNDER',
  };
}

export function shouldShowGuideLine(rawLine, opts = null) {
  if (typeof rawLine !== 'string') return false;
  const lsMode = opts && opts.leagueStartMode !== undefined ? Boolean(opts.leagueStartMode) : leagueStartMode;
  const optOn = opts && opts.showOptionalLines !== undefined ? Boolean(opts.showOptionalLines) : showOptionalLines;

  let s = rawLine.trim();
  if (!s) return false;
  if (/^leaguestart:\s*/i.test(s)) {
    if (!lsMode) return false;
    s = s.replace(/^leaguestart:\s*/i, '');
  } else if (/^twinkrun:\s*/i.test(s)) {
    if (lsMode) return false;
    s = s.replace(/^twinkrun:\s*/i, '');
  }
  if (!optOn && /^optional:\s*/i.test(s)) {
    return false;
  }
  return true;
}

export function cleanGuideLine(line) {
  if (typeof line !== 'string') return '';
  let s = line.trim();
  s = s.replace(/^(?:leaguestart|twinkrun):\s*/i, '');

  let isHint = false;
  if (/^\(hint\)_*/i.test(s)) {
    isHint = true;
    s = s.replace(/^\(hint\)_*\s*-?\s*/i, '');
  }

  s = s
    .replace(/\(color:[^)]+\)/gi, '')
    .replace(/\(img:([^)]+)\)/gi, '[$1]')
    .replace(/\(quest:([^)]+)\)/gi, (_, inner) => String(inner).replace(/_/g, ' '))
    .replace(/\bareaid[a-z0-9_]+:?\s*(?:;;\s*)?/gi, '')
    .replace(/;;/g, ' -- ')
    .replace(/([a-z0-9])_([a-z0-9])/gi, '$1 $2')
    .replace(/([a-z0-9])_([a-z0-9])/gi, '$1 $2')
    .replace(/[ \t]+/g, ' ')
    .trim();

  if (!s) return '';
  return isHint ? `  - ${s}` : s;
}

function extractLineAreaIds(line) {
  const ids = [];
  if (typeof line !== 'string') return ids;
  const rx = /areaid([a-z0-9_]+)/gi;
  let m;
  while ((m = rx.exec(line)) !== null) {
    ids.push(m[1].toLowerCase());
  }
  return ids;
}

export function extractStepAreaIds(stepOrLines) {
  const lines = Array.isArray(stepOrLines)
    ? stepOrLines
    : stepOrLines && Array.isArray(stepOrLines.lines)
      ? stepOrLines.lines
      : [];
  const ids = [];
  for (let i = 0; i < lines.length; i++) {
    const found = extractLineAreaIds(String(lines[i] || ''));
    for (let j = 0; j < found.length; j++) ids.push(found[j]);
  }
  return ids;
}

function assignLateActStepEntryAreas(a, lines, entrySet) {
  if (lines[0]) {
    const headIds = extractLineAreaIds(lines[0]);
    for (let k = 0; k < headIds.length; k++) entrySet.add(headIds[k]);
  }
  for (let li = 1; li < lines.length; li++) {
    const l = lines[li];
    const ids = extractLineAreaIds(l);
    if (!ids.length) continue;
    const isOpt = /^\s*optional:/i.test(l);
    const isMidZone = li < lines.length - 1 && !/enter|exit|return|portal|waypoint|sail/i.test(l);
    if (!isOpt && !isMidZone) continue;
    for (let k = 0; k < ids.length; k++) {
      const meta = areaById.get(ids[k]);
      if (!meta || meta.actIndex === a || meta.actNumber >= 10) entrySet.add(ids[k]);
    }
  }
}

function assignEarlyActStepEntryAreas(a, s, steps, lines, entrySets) {
  const nextRaw = s + 1 < steps.length ? steps[s + 1] : null;
  const nextIsCond = Boolean(nextRaw && !Array.isArray(nextRaw) && nextRaw.condition);
  let lastExitId = null;

  for (let li = 0; li < lines.length; li++) {
    const l = lines[li];
    const ids = extractLineAreaIds(l);
    if (!ids.length) continue;
    const isHint = /^\s*\(hint\)/i.test(l);
    const isSide = /^\s*(?:leaguestart:\s*|twinkrun:\s*)?optional:/i.test(l) || /\(img:in-out2\)/i.test(l);
    if (isSide) {
      for (let k = 0; k < ids.length; k++) entrySets[s].add(ids[k]);
      continue;
    }
    if (isHint) continue;
    const targetId = ids[ids.length - 1];
    const meta = areaById.get(targetId);
    if (!meta || meta.actIndex !== a) continue;
    if (/^\s*twinkrun:/i.test(l)) {
      const tStep = nextIsCond && s + 2 < steps.length ? s + 2 : s + 1 < steps.length ? s + 1 : s;
      entrySets[tStep].add(targetId);
    } else if (/^\s*leaguestart:/i.test(l) && nextIsCond) {
      entrySets[s + 1].add(targetId);
    } else {
      lastExitId = targetId;
    }
  }
  if (lastExitId && s + 1 < steps.length) {
    entrySets[s + 1].add(lastExitId);
  }
}

function buildGuideStepsWithEntryAreas(rawGuide) {
  const flat = [];
  for (let a = 0; a < rawGuide.length; a++) {
    const steps = Array.isArray(rawGuide[a]) ? rawGuide[a] : [];
    const entrySets = steps.map(() => new Set());
    if (ACT_START_AREAS[a] && entrySets.length > 0) {
      entrySets[0].add(ACT_START_AREAS[a]);
    }

    for (let s = 0; s < steps.length; s++) {
      const rawStep = steps[s];
      const isCond = Boolean(rawStep && !Array.isArray(rawStep) && Array.isArray(rawStep.lines));
      const lines = Array.isArray(rawStep) ? rawStep : isCond ? rawStep.lines : [];
      if (a >= 4) {
        assignLateActStepEntryAreas(a, lines, entrySets[s]);
      } else {
        assignEarlyActStepEntryAreas(a, s, steps, lines, entrySets);
      }
    }

    for (let s = 0; s < steps.length; s++) {
      const rawStep = steps[s];
      const isCond = Boolean(rawStep && !Array.isArray(rawStep) && Array.isArray(rawStep.lines));
      const lines = Array.isArray(rawStep) ? rawStep : isCond ? rawStep.lines : [];
      const condition = isCond ? rawStep.condition : null;
      flat.push({
        actIndex: a,
        stepIndex: s,
        condition,
        rawLines: lines,
        entryAreaIds: Array.from(entrySets[s]),
        areaIds: extractStepAreaIds(lines),
      });
    }
  }
  return flat;
}

function loadCampaignData() {
  if (dataLoaded) return true;
  const now = Date.now();
  if (now - lastLoadAttemptAt < 1000 && loadError) return false;
  lastLoadAttemptAt = now;

  try {
    const rawAreas = readJsonAsset(AREAS_PATH);
    const rawGuide = readJsonAsset(GUIDE_PATH);
    const hasAreas = Array.isArray(rawAreas) && rawAreas.length > 0;
    const hasGuide = Array.isArray(rawGuide) && rawGuide.length > 0;

    if (!hasAreas && !hasGuide) {
      loadError = 'QuestTracker data files unavailable (areas.json / guide.json not readable)';
      return false;
    }

    if (hasAreas) {
      actsAreas = rawAreas;
      areaById = new Map();
      for (let a = 0; a < rawAreas.length; a++) {
        const list = Array.isArray(rawAreas[a]) ? rawAreas[a] : [];
        for (let i = 0; i < list.length; i++) {
          const entry = list[i];
          if (entry && entry.id) {
            areaById.set(String(entry.id).toLowerCase(), {
              ...entry,
              actIndex: a,
              actNumber: entry.act || (a < 6 ? a + 1 : 10),
            });
          }
        }
      }
    }

    if (hasGuide) {
      guideActs = rawGuide;
      flatGuideSteps = buildGuideStepsWithEntryAreas(rawGuide);
    }

    _actStepsCacheKey = '';
    dataLoaded = true;
    loadError = hasAreas && hasGuide ? '' : 'Partial campaign data loaded';
    return true;
  } catch (err) {
    loadError = String(err?.message || err || 'Failed to load QuestTracker data');
    return false;
  }
}

function findQuestSelectorElement(poe2Inst, maxNodes = 800) {
  const root = getGameUi(poe2Inst);
  if (!isUserPtr(root)) return 0;

  const queue = [root];
  let qHead = 0;
  const seen = new Set();
  while (qHead < queue.length && seen.size < maxNodes) {
    const el = queue[qHead++];
    if (!isUserPtr(el) || seen.has(el)) continue;
    seen.add(el);

    if (readControlName(poe2Inst, el) === 'quest_selector') {
      return el;
    }

    const children = uiChildren(poe2Inst, el);
    for (let i = 0; i < children.length; i++) {
      if (!seen.has(children[i])) queue.push(children[i]);
    }
  }
  return 0;
}

function pollQuestSelectorInTick(now, areaIdLower, isEndgame) {
  const api = getSafePoe2();
  if (!api) return;

  if (isEndgame) {
    cachedQuestSelectorEl = 0;
    cachedQuestSelectorArea = '';
    cachedQuestSelector = { found: false, visible: false, title: '', checkedAt: now };
    return;
  }

  const areaGen = typeof POE2Cache.getAreaChangeCount === 'function' ? POE2Cache.getAreaChangeCount() : 0;
  const ai = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  const areaInst = ai?.areaInstance ?? ai?.areaHash ?? 0;
  const uiRoot = getGameUi(api) || 0;
  const selectorKey = `${areaGen}:${areaIdLower}:${areaInst}:${uiRoot}`;

  if (cachedQuestSelectorArea === selectorKey && isUserPtr(cachedQuestSelectorEl)) {
    if (now - cachedQuestSelector.checkedAt < 500) return;
    try {
      if (readControlName(api, cachedQuestSelectorEl) === 'quest_selector') {
        const visible = uiVisible(api, cachedQuestSelectorEl);
        const rawTitle = readStdWString(api, cachedQuestSelectorEl + OFFSETS.UI.StdWString);
        cachedQuestSelector = { found: true, visible, title: rawTitle || 'quest_selector', checkedAt: now };
        return;
      }
    } catch (_) {}
    cachedQuestSelectorEl = 0;
  }

  const minWait = cachedQuestSelector.found ? 1000 : 5000;
  if (cachedQuestSelectorArea === selectorKey && now - cachedQuestSelector.checkedAt < minWait) {
    return;
  }

  let found = false;
  let visible = false;
  let title = '';
  try {
    const el = findQuestSelectorElement(api);
    if (isUserPtr(el)) {
      cachedQuestSelectorEl = el;
      found = true;
      visible = uiVisible(api, el);
      const rawTitle = readStdWString(api, el + OFFSETS.UI.StdWString);
      title = rawTitle || 'quest_selector';
    }
  } catch (_) {
    cachedQuestSelectorEl = 0;
  }
  cachedQuestSelectorArea = selectorKey;
  cachedQuestSelector = { found, visible, title, checkedAt: now };
}

function pollTrackedQuestsInTick(now, isEndgame = false) {
  const intervalMs = isEndgame ? 3000 : 500;
  if (now - cachedTracked.checkedAt < intervalMs) return;
  const api = getSafePoe2();
  let items = [];
  let nativeQuestsOk = false;
  try {
    if (api && typeof api.getQuests === 'function') {
      const native = api.getQuests();
      if (Array.isArray(native)) {
        nativeQuestsOk = true;
        if (native.length > 0) {
          items = native.filter((q) => q && q.isActive !== false && (q.id || q.name));
        }
      }
    }
    if (!nativeQuestsOk && !isEndgame && api) {
      items = getTrackedQuests(api) || [];
    }
  } catch (_) {
    items = [];
  }
  cachedTracked = { items, checkedAt: now };
}

export function syncRewardsFromQuestFlags(api, now = Date.now(), force = false) {
  if (!api) return { status: _questFlagStatus, newlyChecked: 0 };
  if (!force && _questFlagStatus === 'drifted') return { status: 'drifted', newlyChecked: 0 };
  if (!force && now >= _lastQuestFlagPollAt && now - _lastQuestFlagPollAt < 1000) {
    return { status: _questFlagStatus, newlyChecked: 0 };
  }
  _lastQuestFlagPollAt = now;

  const bitset = readQuestFlagBitset(api);
  if (bitset.drifted) {
    _questFlagStatus = 'drifted';
    return { status: 'drifted', newlyChecked: 0 };
  }
  if (!bitset.valid) {
    return { status: _questFlagStatus, newlyChecked: 0 };
  }

  _questFlagStatus = 'live';
  let newlyChecked = 0;
  for (let i = 0; i < CAMPAIGN_REWARDS_CATALOG.length; i++) {
    const r = CAMPAIGN_REWARDS_CATALOG[i];
    if (!Array.isArray(r.flagRows) || r.flagRows.length === 0) continue;
    if (bitset.hasAnyRow(r.flagRows)) {
      autoCheckedRewards.add(r.id);
      if (!checkedRewards.has(r.id)) {
        checkedRewards.add(r.id);
        newlyChecked++;
      }
    }
  }
  if (newlyChecked > 0) {
    _checkedRewardsVersion++;
    persistCheckedRewards();
  }
  return { status: 'live', newlyChecked };
}

const RADAR_COL_QUEST = 0xff38c4f5;
const RADAR_COL_BOSS = 0xff5252ff;
const RADAR_COL_EXIT = 0xfff5c438;

function pushDedupedRadarTarget(targets, gx, gy, label, color, maxCount = 4) {
  if (targets.length >= maxCount) return;
  const x = Math.round(Number(gx));
  const y = Math.round(Number(gy));
  if (!Number.isFinite(x) || !Number.isFinite(y) || (x === 0 && y === 0)) return;
  for (let i = 0; i < targets.length; i++) {
    if (Math.hypot(targets[i].gridX - x, targets[i].gridY - y) < 12) return;
  }
  const cleanLbl = rawDrawText(String(label || 'Objective').trim()).slice(0, 28) || 'Objective';
  targets.push({ gridX: x, gridY: y, label: cleanLbl, color });
}

const TOWN_SUFFIX_RX = /_town$/i;

export function resolveCampaignRadarTargets(api, areaInfo, areaMeta = null, checkedSet = checkedRewards) {
  if (!api || !areaInfo || areaInfo.isLoaded !== true) return [];
  const areaIdLower = String(areaInfo.areaId || '').toLowerCase();
  const isTown = Boolean(areaInfo.isTown || areaMeta?.town || TOWN_SUFFIX_RX.test(areaIdLower));
  const actNum = Number(areaInfo.act || areaMeta?.actNumber || 0);
  if (isTown || !(actNum >= 1 && actNum <= 6)) return [];

  const targets = [];

  if (typeof api.getQuestMarkers === 'function') {
    try {
      const qms = api.getQuestMarkers() || [];
      for (let i = 0; i < qms.length && targets.length < 3; i++) {
        const m = qms[i];
        if (!m) continue;
        pushDedupedRadarTarget(
          targets,
          m.gridX,
          m.gridY,
          m.questName || m.name || m.questId || 'Quest',
          RADAR_COL_QUEST
        );
      }
    } catch (_) {}
  }

  const zoneBanner = areaIdLower ? selectZoneRewardBanner(areaIdLower, checkedSet) : null;
  if ((!zoneBanner || !zoneBanner.allDone) && typeof api.getTgtLocations === 'function') {
    try {
      const bossHit = matchBossArenaTiles(api, { areaId: areaInfo.areaId || areaIdLower });
      if (bossHit && Number.isFinite(bossHit.gx) && Number.isFinite(bossHit.gy)) {
        const bossLbl = zoneBanner?.primary?.boss || bossHit.label || 'Zone Boss';
        pushDedupedRadarTarget(targets, bossHit.gx, bossHit.gy, bossLbl, RADAR_COL_BOSS);
      }
    } catch (_) {}
  }

  if (typeof api.getAreaTransitions === 'function' && targets.length < 4) {
    try {
      const trs = api.getAreaTransitions() || [];
      for (let i = 0; i < trs.length && targets.length < 4; i++) {
        const t = trs[i];
        if (!t || (t.kind && t.kind !== 'transition')) continue;
        pushDedupedRadarTarget(targets, t.gridX, t.gridY, t.name || 'Zone Exit', RADAR_COL_EXIT);
      }
    } catch (_) {}
  }

  return targets;
}

function clearCampaignRadarPaths(api) {
  if (_lastRadarPathSig === '' && _activeRadarPathCount === 0) return;
  _lastRadarPathSig = '';
  _activeRadarPathCount = 0;
  if (api && typeof api.setRadarPaths === 'function') {
    try {
      api.setRadarPaths([]);
    } catch (_) {}
  }
}

function syncCampaignRadarPathsInTick(api, areaInfo, areaMeta, isEndgame, now) {
  if (!api || typeof api.setRadarPaths !== 'function') return;
  if (isSuiteModuleEnabled('quest_automator') && Settings.get('quest_automator', {})?.enabled === true) {
    return;
  }
  const areaIdLower = String(areaInfo?.areaId || '').toLowerCase();
  const isTown = Boolean(areaInfo?.isTown || areaMeta?.town || TOWN_SUFFIX_RX.test(areaIdLower));
  const actNum = Number(areaInfo?.act || areaMeta?.actNumber || 0);
  if (
    !campaignRadarGps ||
    isEndgame ||
    isTown ||
    !areaInfo ||
    areaInfo.isLoaded !== true ||
    !(actNum >= 1 && actNum <= 6)
  ) {
    clearCampaignRadarPaths(api);
    return;
  }
  if (now >= _lastRadarPathPollAt && now - _lastRadarPathPollAt < 500) return;
  _lastRadarPathPollAt = now;

  const targets = resolveCampaignRadarTargets(api, areaInfo, areaMeta, checkedRewards);
  const sig = targets.map((t) => `${t.gridX},${t.gridY},${t.label},${t.color}`).join('|');
  if (sig === _lastRadarPathSig) return;
  _lastRadarPathSig = sig;
  _activeRadarPathCount = targets.length;
  try {
    api.setRadarPaths(targets);
  } catch (_) {}
}

function getActSteps(actIdx) {
  const key = `${actIdx}|${leagueStartMode ? 1 : 0}|${guideActs.length}`;
  if (_actStepsCacheKey === key) return _actStepsCache;

  const rawSteps = Array.isArray(guideActs[actIdx]) ? guideActs[actIdx] : [];
  const out = [];
  for (let i = 0; i < rawSteps.length; i++) {
    const entry = rawSteps[i];
    if (Array.isArray(entry)) {
      out.push({ stepIndex: i, lines: entry, condition: null });
    } else if (entry && Array.isArray(entry.lines)) {
      if (leagueStartMode || !entry.condition || entry.condition[0] !== 'league-start') {
        out.push({ stepIndex: i, lines: entry.lines, condition: entry.condition });
      }
    }
  }
  _actStepsCacheKey = key;
  _actStepsCache = out;
  return out;
}

function getFilteredStepIndex(actSteps) {
  if (!Array.isArray(actSteps) || actSteps.length === 0) return 0;
  for (let i = 0; i < actSteps.length; i++) {
    if (actSteps[i].stepIndex >= currentRawStepIdx) return i;
  }
  return actSteps.length - 1;
}

export function syncStepToArea(areaId) {
  if (!areaId) return currentRawStepIdx;
  const norm = String(areaId).toLowerCase();
  if (norm === lastAreaId) return currentRawStepIdx;
  lastAreaId = norm;

  const meta = areaById.get(norm);
  const isTown = Boolean(meta?.town) || TOWN_SUFFIX_RX.test(norm);
  const isEndgameArea = Boolean(meta && meta.actNumber >= 10);
  const targetAct = meta ? meta.actIndex : -1;

  if (isTown && !isEndgameArea && targetAct >= 0 && targetAct < selectedActIdx) {
    return currentRawStepIdx;
  }

  if (targetAct >= 0 && targetAct !== selectedActIdx) {
    lastStepByAct[selectedActIdx] = currentRawStepIdx;
    selectedActIdx = targetAct;
    const savedStep = Number(lastStepByAct[targetAct]);
    currentRawStepIdx = Number.isInteger(savedStep) && savedStep >= 0 ? savedStep : 0;
  }

  if (isEndgameArea && targetAct >= guideActs.length) {
    return currentRawStepIdx;
  }

  const entryMatches = [];
  for (let i = 0; i < flatGuideSteps.length; i++) {
    const step = flatGuideSteps[i];
    if (!step.entryAreaIds.includes(norm)) continue;
    if (targetAct >= 0 && step.actIndex !== targetAct) continue;
    entryMatches.push(step);
  }

  let matches = entryMatches;
  if (matches.length === 0) {
    matches = [];
    for (let i = 0; i < flatGuideSteps.length; i++) {
      const step = flatGuideSteps[i];
      if (!step.areaIds.includes(norm)) continue;
      if (targetAct >= 0 && step.actIndex !== targetAct) continue;
      matches.push(step);
    }
  }
  if (matches.length === 0) return currentRawStepIdx;

  if (isTown) {
    const nextTurnIn = matches.find((s) => s.stepIndex >= currentRawStepIdx);
    if (nextTurnIn && nextTurnIn.stepIndex - currentRawStepIdx <= 2) {
      currentRawStepIdx = nextTurnIn.stepIndex;
      lastStepByAct[selectedActIdx] = currentRawStepIdx;
      persistSettingsKey('lastStepByAct', lastStepByAct);
    }
    return currentRawStepIdx;
  }

  const forwardMatch = matches.find((s) => s.actIndex === selectedActIdx && s.stepIndex >= currentRawStepIdx);
  const chosen = forwardMatch || matches[0];
  if (chosen) {
    selectedActIdx = chosen.actIndex;
    currentRawStepIdx = chosen.stepIndex;
    lastStepByAct[selectedActIdx] = currentRawStepIdx;
    persistSettingsKey('lastStepByAct', lastStepByAct);
  }
  return currentRawStepIdx;
}

function getPrimaryStepSummary(actSteps, filteredIdx) {
  if (!Array.isArray(actSteps) || actSteps.length === 0) return '';
  const cur = actSteps[filteredIdx];
  const lines = cur?.lines || [];
  for (let i = 0; i < lines.length; i++) {
    if (!shouldShowGuideLine(lines[i])) continue;
    const cleaned = cleanGuideLine(lines[i]);
    if (cleaned) return cleaned;
  }
  return '';
}

function getEffectiveZoneLevel(areaMeta) {
  if (areaMeta && Number(areaMeta.lvl) > 0) return Number(areaMeta.lvl);
  return cachedLiveAreaLevel > 0 ? cachedLiveAreaLevel : 0;
}

const ENDGAME_OR_HIDEOUT_AREA_RX =
  /^(?:map|endgame|g_endgame|hideout|personalhideout|guildhideout|playeratlashideout|abyss_|sanctum|ultimatum|sekhema|chaos_trial|conquerors_|expeditionlogbook|expeditionleague|expeditionsubarea|ritualleague|incursion|chayulaleague|delirium_|pinnacle|burningmonolith|twisteddomain|cruxofnothingness|simulacrum|vaaltemple)/i;

export function isCampaignHudSuppressedArea(areaInfo, areaMeta = null) {
  if (areaInfo && (areaInfo.isHideout === true || Number(areaInfo.act) >= 10)) return true;
  if (areaMeta && Number(areaMeta.actNumber) >= 10) return true;
  const rawId = String(areaInfo?.areaId || '').trim();
  if (!rawId) return false;
  if (HIDEOUT_AREA_IDS && HIDEOUT_AREA_IDS.has(rawId)) return true;
  return ENDGAME_OR_HIDEOUT_AREA_RX.test(rawId.toLowerCase());
}

const _qtPillP0 = { x: 0, y: 0 };
const _qtPillP1 = { x: 0, y: 0 };
let _qtPillThemeRef = null;
let _qtPillBgCol = 0;
let _qtPillBorderCol = 0;
let _qtPillBadgeCol = 0;
let _qtPillTextCol = 0;

function drawCampaignStepHudPill() {
  if (!enabled || !showCampaignHudPill) return;
  const api = getSafePoe2();
  if (POE2Cache.inLoadingTransition || (api && !isInGameMemorySafe(api))) return;
  if (typeof ImGui === 'undefined' || !ImGui || typeof ImGui.getForegroundDrawList !== 'function') return;
  if (!dataLoaded) return;

  const areaInfo = getSafeAreaInfo();
  const areaIdLower = String(areaInfo?.areaId || '').toLowerCase();
  const areaMeta = areaIdLower ? areaById.get(areaIdLower) : null;
  if (isCampaignHudSuppressedArea(areaInfo, areaMeta)) return;
  if (selectedActIdx >= guideActs.length) return;

  const actSteps = getActSteps(selectedActIdx);
  if (actSteps.length === 0) return;
  const filteredIdx = getFilteredStepIndex(actSteps);
  const pillFlags = (leagueStartMode ? 1 : 0) + (showOptionalLines ? 1 : 0) * 2;
  if (
    !_qtPillSummaryKey ||
    _qtPillKeyAct !== selectedActIdx ||
    _qtPillKeyIdx !== filteredIdx ||
    _qtPillKeyFlags !== pillFlags ||
    _qtPillKeyLen !== actSteps.length
  ) {
    _qtPillSummaryKey = 'set';
    _qtPillKeyAct = selectedActIdx;
    _qtPillKeyIdx = filteredIdx;
    _qtPillKeyFlags = pillFlags;
    _qtPillKeyLen = actSteps.length;
    _qtPillSummaryText = getPrimaryStepSummary(actSteps, filteredIdx) || '';
    _qtPillBadgeXp = -2;
  }
  const summary = _qtPillSummaryText;
  if (!summary) return;

  const dl = ImGui.getForegroundDrawList();
  if (!dl || typeof dl.addRectFilled !== 'function' || typeof dl.addText !== 'function') return;

  const vp = typeof ImGui.getMainViewport === 'function' ? ImGui.getMainViewport() : null;
  const workSize = vp?.workSize || { x: 1920, y: 1080 };

  const player = POE2Cache.getLocalPlayer();
  const zoneLvl = getEffectiveZoneLevel(areaMeta);
  const xpInfo = computeXpPenalty(player?.level, zoneLvl);
  const xpPct = xpInfo.status !== 'UNKNOWN' && xpInfo.pct < 100 ? xpInfo.pct : -1;
  if (_qtPillBadgeXp !== xpPct || !_qtPillBadgeTxt) {
    _qtPillBadgeXp = xpPct;
    const xpTag = xpPct >= 0 ? ` | ${xpPct}% XP` : '';
    _qtPillBadgeTxt = rawDrawText(`ACT ${selectedActIdx + 1} | ${filteredIdx + 1}/${actSteps.length}${xpTag}`);
    const maxSummaryChars = 90;
    const trimmedSummary = summary.length > maxSummaryChars ? `${summary.slice(0, maxSummaryChars - 2)}..` : summary;
    _qtPillBodyTxt = rawDrawText(trimmedSummary);
  }
  const badgeTxt = _qtPillBadgeTxt;
  const bodyTxt = _qtPillBodyTxt;

  const measure = (s) =>
    typeof ImGui.calcTextSize === 'function'
      ? ImGui.calcTextSize(s) || { x: s.length * 7, y: 14 }
      : { x: s.length * 7, y: 14 };

  const bSz = measure(badgeTxt);
  const sSz = measure(bodyTxt);
  const lineH = typeof ImGui.getTextLineHeight === 'function' ? ImGui.getTextLineHeight() : 14;
  const pillH = lineH + 12;
  const padX = 12;
  const gap = 12;
  const pillW = Math.min(workSize.x - 40, Math.ceil(padX * 2 + bSz.x + gap + sSz.x + 8));

  const slot = reserveHudSlot(ImGui, 'top_left', 'quest_tracker_pill', pillW, pillH);
  const x0 = slot.x;
  const y0 = slot.y;
  const x1 = x0 + pillW;
  const y1 = y0 + pillH;

  if (_qtPillThemeRef !== PALETTE.bgObsidian) {
    _qtPillThemeRef = PALETTE.bgObsidian;
    _qtPillBgCol = colorToU32(PALETTE.bgObsidian[0], PALETTE.bgObsidian[1], PALETTE.bgObsidian[2], 0.9);
    _qtPillBorderCol = colorToU32(PALETTE.border);
    _qtPillBadgeCol = colorToU32(PALETTE.goldBright);
    _qtPillTextCol = colorToU32(PALETTE.textPrimary);
  }

  _qtPillP0.x = x0;
  _qtPillP0.y = y0;
  _qtPillP1.x = x1;
  _qtPillP1.y = y1;
  dl.addRectFilled(_qtPillP0, _qtPillP1, _qtPillBgCol, pillH * 0.5);
  if (typeof dl.addRect === 'function') {
    dl.addRect(_qtPillP0, _qtPillP1, _qtPillBorderCol, pillH * 0.5, 0, 1.0);
  }

  const ty = y0 + Math.max(2, (pillH - lineH) * 0.5);
  _qtPillP0.x = x0 + padX;
  _qtPillP0.y = ty;
  dl.addText(badgeTxt, _qtPillP0, _qtPillBadgeCol);

  const divX = x0 + padX + bSz.x + Math.floor(gap * 0.5);
  if (typeof dl.addLine === 'function') {
    _qtPillP0.x = divX;
    _qtPillP0.y = y0 + 5;
    _qtPillP1.x = divX;
    _qtPillP1.y = y1 - 5;
    dl.addLine(_qtPillP0, _qtPillP1, _qtPillBorderCol, 1.0);
  }

  const canClip = typeof dl.pushClipRect === 'function' && typeof dl.popClipRect === 'function';
  if (canClip) {
    _qtPillP0.x = divX + 6;
    _qtPillP0.y = y0 + 2;
    _qtPillP1.x = x1 - 10;
    _qtPillP1.y = y1 - 2;
    dl.pushClipRect(_qtPillP0, _qtPillP1, true);
  }
  try {
    _qtPillP0.x = x0 + padX + bSz.x + gap;
    _qtPillP0.y = ty;
    dl.addText(bodyTxt, _qtPillP0, _qtPillTextCol);
  } finally {
    if (canClip) dl.popClipRect();
  }
}

function buildActChips() {
  const count = Math.max(actsAreas.length, guideActs.length, 6);
  if (_actChipsMemoCount === count && _actChipsMemo.length === count) {
    return _actChipsMemo;
  }
  const chips = [];
  for (let a = 0; a < count; a++) {
    const isEndgameIdx = a >= 6;
    chips.push({
      id: String(a),
      label: isEndgameIdx ? 'Endgame' : `A${a + 1}`,
      tone: isEndgameIdx ? 'violet' : 'gold',
      tooltip: isEndgameIdx ? 'Endgame Refuge / Atlas zones (Act 10).' : `Select Act ${a + 1} campaign steps & zones.`,
    });
  }
  _actChipsMemoCount = count;
  _actChipsMemo = chips;
  return chips;
}

function switchActPreservingStep(nextAct) {
  if (!Number.isInteger(nextAct) || nextAct < 0 || nextAct === selectedActIdx) return;
  lastStepByAct[selectedActIdx] = currentRawStepIdx;
  selectedActIdx = nextAct;
  const savedStep = Number(lastStepByAct[nextAct]);
  currentRawStepIdx = Number.isInteger(savedStep) && savedStep >= 0 ? savedStep : 0;
  persistSettingsKey('lastStepByAct', lastStepByAct);
}

function drawGuideTab(actSteps, filteredIdx) {
  const actChips = buildActChips();
  const actRes = uiChipGroup(ImGui, 'qt_act_bar', actChips, String(selectedActIdx), { multi: false, tone: 'gold' });
  if (actRes.changed) {
    switchActPreservingStep(Number(actRes.selected));
  }

  ImGui.spacing();
  const guideAvailW = getEffectiveAvailWidth(ImGui, 520);
  const prevDisabled = filteredIdx <= 0;
  if (
    uiButton(ImGui, 'Prev Step##qt_prev', { variant: 'secondary', tone: 'gold', compact: true, disabled: prevDisabled })
  ) {
    currentRawStepIdx = actSteps[filteredIdx - 1].stepIndex;
    lastStepByAct[selectedActIdx] = currentRawStepIdx;
    persistSettingsKey('lastStepByAct', lastStepByAct);
  }
  ImGui.sameLine(0, 6);
  const nextDisabled = filteredIdx + 1 >= actSteps.length;
  if (
    uiButton(ImGui, 'Next Step##qt_next', { variant: 'primary', tone: 'gold', compact: true, disabled: nextDisabled })
  ) {
    currentRawStepIdx = actSteps[filteredIdx + 1].stepIndex;
    lastStepByAct[selectedActIdx] = currentRawStepIdx;
    persistSettingsKey('lastStepByAct', lastStepByAct);
  }
  if (guideAvailW >= 490) {
    ImGui.sameLine(0, 12);
  }
  const lsMv = getCachedMV(ImGui, 'qt_ls_mode', leagueStartMode);
  if (uiToggle(ImGui, 'League-Start##qt_ls', lsMv, { tone: 'gold' })) {
    leagueStartMode = Boolean(lsMv.value);
    _actStepsCacheKey = '';
    persistSettingsKey('leagueStartMode', leagueStartMode);
  }
  ImGui.sameLine(0, 10);
  const optMv = getCachedMV(ImGui, 'qt_opt_lines', showOptionalLines);
  if (uiToggle(ImGui, 'Optional##qt_opt', optMv, { tone: 'cyan' })) {
    showOptionalLines = Boolean(optMv.value);
    persistSettingsKey('showOptionalLines', showOptionalLines);
  }
  uiHelpMarker(
    ImGui,
    'League-Start filters leaguestart:/twinkrun: lines & vendor steps. Optional hides optional side tasks (including leaguestart: optional:).',
    { sameLine: true }
  );

  const hudPillMv = getCachedMV(ImGui, 'qt_hud_pill_en', showCampaignHudPill);
  if (
    uiToggle(ImGui, 'Campaign Step HUD Pill (Coordinated Stack)##qt_hud_pill', hudPillMv, {
      desc: 'Persisted per character via Settings.js. Renders active Act, Step & XP efficiency in the HUD stack.',
      tone: 'emerald',
      fullWidth: true,
    })
  ) {
    showCampaignHudPill = Boolean(hudPillMv.value);
    persistSettingsKey('showCampaignHudPill', showCampaignHudPill);
  }
  const radarGpsMv = getCachedMV(ImGui, 'qt_radar_gps_en', campaignRadarGps);
  if (
    uiToggle(ImGui, 'Native Minimap Campaign GPS Paths (Acts 1-6)##qt_radar_gps', radarGpsMv, {
      desc: 'Routes native PoE2 minimap radar lines to active quest markers, zone bosses & exits (auto-clears in town/endgame).',
      tone: 'cyan',
      fullWidth: true,
    })
  ) {
    campaignRadarGps = Boolean(radarGpsMv.value);
    persistSettingsKey('campaignRadarGps', campaignRadarGps);
    if (!campaignRadarGps) clearCampaignRadarPaths(getSafePoe2());
  }

  const roomMv = getCachedMV(ImGui, 'qt_room_progress_en', showRoomProgress);
  if (
    uiToggle(ImGui, 'Room Visit Progress in Zone Card (Experimental)##qt_room_progress', roomMv, {
      desc: 'Counts the named rooms of the current area you have walked through. Display only; no count means the room data could not be read.',
      tone: 'cyan',
      fullWidth: true,
    })
  ) {
    showRoomProgress = Boolean(roomMv.value);
    persistSettingsKey('showRoomProgress', showRoomProgress);
    if (!showRoomProgress) _roomProgress.reset();
  }

  gradientDivider(ImGui, { tone: 'gold', spacingY: 4 });

  const guideActLabel = selectedActIdx >= 6 ? 'Endgame' : `Act ${selectedActIdx + 1}`;
  withCard(ImGui, 'qt_active_objectives', { title: `${guideActLabel} Active Objectives`, tone: 'gold' }, () => {
    const hasWrapStack = typeof ImGui.pushTextWrapPos === 'function' && typeof ImGui.popTextWrapPos === 'function';
    if (hasWrapStack) ImGui.pushTextWrapPos(0);
    try {
      if (actSteps.length === 0) {
        uiEmptyState(
          ImGui,
          `No Guide Steps for ${guideActLabel}`,
          'Select Acts 1-6 for leveling steps, or inspect Endgame zones in the Act Zones tab.',
          {
            id: 'qt_no_steps',
            height: 76,
          }
        );
      } else {
        const cur = actSteps[filteredIdx];
        const lines = cur?.lines || [];
        for (let i = 0; i < lines.length; i++) {
          if (!shouldShowGuideLine(lines[i])) continue;
          const cleaned = cleanGuideLine(lines[i]);
          if (!cleaned) continue;
          const isOpt = /^optional:/i.test(cleaned);
          const isHint = cleaned.startsWith('  - ');
          ImGui.textColored(isOpt ? PALETTE.textMuted : isHint ? PALETTE.cyan : PALETTE.textPrimary, escImGui(cleaned));
        }
        if (filteredIdx + 1 < actSteps.length) {
          gradientDivider(ImGui, { tone: 'gold', spacingY: 4 });
          ImGui.textDisabled('Up Next:');
          const nextLines = actSteps[filteredIdx + 1]?.lines || [];
          let shownNext = 0;
          for (let i = 0; i < nextLines.length && shownNext < 2; i++) {
            if (!shouldShowGuideLine(nextLines[i])) continue;
            const cleaned = cleanGuideLine(nextLines[i]);
            if (cleaned) {
              ImGui.textDisabled(escImGui(`  -> ${cleaned}`));
              shownNext++;
            }
          }
        }
      }
    } finally {
      if (hasWrapStack) ImGui.popTextWrapPos();
    }
  });
}

function drawRewardsTab(areaIdLower) {
  const doneCount = checkedRewards.size;
  sectionHeader(ImGui, `Permanent Rewards, Bosses & Trials (${doneCount}/${CAMPAIGN_REWARDS_CATALOG.length})`);
  statusBadge(
    ImGui,
    _questFlagStatus === 'live'
      ? `AUTO-FLAGS LIVE (${autoCheckedRewards.size})`
      : _questFlagStatus === 'drifted'
        ? 'FLAGS DRIFT (MANUAL)'
        : 'MANUAL CHECKLIST',
    _questFlagStatus === 'live' ? 'ok' : _questFlagStatus === 'drifted' ? 'warn' : 'muted'
  );

  if (_missingSummaryMemoVer !== _checkedRewardsVersion || !_missingSummaryMemo) {
    _missingSummaryMemo = summarizeMissingCampaignRewards(checkedRewards, 6);
    _missingSummaryMemoVer = _checkedRewardsVersion;
  }
  const missingSummary = _missingSummaryMemo;
  if (missingSummary.missingCount > 0) {
    if (
      uiButton(ImGui, 'Copy Missing##qt_copy_miss', {
        variant: 'secondary',
        tone: 'gold',
        compact: true,
        height: 20,
      })
    ) {
      if (typeof ImGui.setClipboardText === 'function') {
        ImGui.setClipboardText(missingSummary.clipboardText);
      }
    }
  }
  const sumCol = missingSummary.missingCount > 0 ? PALETTE.amber : PALETTE.emerald;
  if (typeof ImGui.pushStyleColor === 'function' && typeof ImGui.textWrapped === 'function') {
    ImGui.pushStyleColor(ImGui.Col?.Text ?? 0, sumCol);
    try {
      ImGui.textWrapped(escImGui(missingSummary.summaryText));
    } finally {
      ImGui.popStyleColor(1);
    }
  } else {
    ImGui.textColored(sumCol, escImGui(missingSummary.summaryText));
  }

  const filterRes = uiChipGroup(ImGui, 'qt_rw_filter', REWARD_FILTER_CHIPS, uncheckedOnly ? 'unchecked' : 'all', {
    multi: false,
    tone: 'emerald',
  });
  if (filterRes.changed) {
    uncheckedOnly = filterRes.selected === 'unchecked';
    persistSettingsKey('uncheckedOnly', uncheckedOnly);
  }
  uiHelpMarker(ImGui, 'Checklist progress persists per character via Settings.js. Click DONE / TODO pills to toggle.', {
    sameLine: true,
  });

  const rwKey = `${uncheckedOnly ? 1 : 0}:${_checkedRewardsVersion}`;
  if (rwKey !== _rewardsCacheKey) {
    const nextRows = [];
    for (let i = 0; i < CAMPAIGN_REWARDS_CATALOG.length; i++) {
      const r = CAMPAIGN_REWARDS_CATALOG[i];
      const isDone = checkedRewards.has(r.id);
      if (uncheckedOnly && isDone) continue;
      nextRows.push({ ...r, isDone });
    }
    _rewardsCacheRows = nextRows;
    _rewardsCacheKey = rwKey;
    _rewardsSortCacheKey = '';
  }
  const rows = _rewardsCacheRows;

  if (!rows.length) {
    uiEmptyState(
      ImGui,
      'All Campaign Permanent Rewards Checked!',
      'Switch filter to All Rewards to review completed upgrades.',
      {
        id: 'qt_rw_all_done',
        icon: 'star',
        tone: 'ok',
      }
    );
    return;
  }

  const TF = ImGui.TableFlags;
  const TCF = ImGui.TableColumnFlags;
  const compactTbl = isEmbeddedWindowMode() || getEffectiveAvailWidth(ImGui, 560) < 560;
  const tblFlags =
    (TF?.RowBg ?? 0) |
    (TF?.BordersInnerH ?? 0) |
    (TF?.NoSavedSettings ?? 16) |
    (TF?.ScrollY ?? 33554432) |
    (TF?.SizingStretchProp ?? 24576);

  withTable(ImGui, '##qt_rewards_tbl', 4, tblFlags, 0, 260, () => {
    if (typeof ImGui.tableSetupScrollFreeze === 'function') ImGui.tableSetupScrollFreeze(0, 1);
    const sort = uiSortableTableHeader(ImGui, 'qt_rw_sort', [
      { id: 'done', label: 'Status', flags: TCF?.WidthFixed ?? 16, width: compactTbl ? 58 : 64 },
      { id: 'act', label: 'Act / Type', flags: TCF?.WidthFixed ?? 16, width: compactTbl ? 76 : 88 },
      { id: 'reward', label: 'Reward', flags: TCF?.WidthStretch ?? 8 },
      { id: 'boss', label: 'Boss / Source', flags: TCF?.WidthFixed ?? 16, width: compactTbl ? 118 : 150 },
    ]);
    const rwSortKey = `${rwKey}:${sort.colIdx}:${sort.asc ? 1 : 0}`;
    if (rwSortKey !== _rewardsSortCacheKey) {
      _rewardsSortCacheRows = sort.sort(rows, {
        done: (r) => (r.isDone ? 1 : 0),
        act: (r) => r.act * 100 + r.kind.charCodeAt(0),
        reward: (r) => r.reward,
        boss: (r) => r.boss,
      });
      _rewardsSortCacheKey = rwSortKey;
    }
    const sorted = _rewardsSortCacheRows;

    for (let i = 0; i < sorted.length; i++) {
      const r = sorted[i];
      const isHere = areaIdLower === r.areaId.toLowerCase();
      ImGui.tableNextRow();
      ImGui.tableNextColumn();
      if (
        uiButton(ImGui, `${r.isDone ? 'DONE' : 'TODO'}##qt_rw_${r.id}`, {
          variant: r.isDone ? 'emerald' : 'ghost',
          tone: r.isDone ? 'ok' : 'gold',
          active: r.isDone,
          compact: true,
          width: 56,
          tooltip: r.isDone ? 'Click to mark incomplete.' : 'Click to mark permanent reward collected.',
        })
      ) {
        if (r.isDone) checkedRewards.delete(r.id);
        else checkedRewards.add(r.id);
        _checkedRewardsVersion++;
        persistCheckedRewards();
      }
      ImGui.tableNextColumn();
      const badgeTone =
        r.kind === 'PASSIVE'
          ? 'gold'
          : r.kind === 'SPIRIT'
            ? 'cyan'
            : r.kind === 'TRIAL'
              ? 'emerald'
              : r.kind === 'RES'
                ? 'info'
                : 'amber';
      statusBadge(ImGui, `A${r.act} ${r.kind}`, r.isDone ? 'muted' : badgeTone);
      ImGui.tableNextColumn();
      const rwCol = r.isDone ? PALETTE.textMuted : isHere ? PALETTE.goldBright : PALETTE.textPrimary;
      if (typeof ImGui.pushStyleColor === 'function' && typeof ImGui.textWrapped === 'function') {
        ImGui.pushStyleColor(ImGui.Col?.Text ?? 0, rwCol);
        try {
          ImGui.textWrapped(escImGui(r.reward));
        } finally {
          ImGui.popStyleColor(1);
        }
      } else {
        ImGui.textColored(rwCol, escImGui(r.reward));
      }
      uiTooltip(ImGui, `Act ${r.act} [${r.kind}] ${r.reward}\nSource: ${r.boss}`);
      ImGui.tableNextColumn();
      if (typeof ImGui.pushStyleColor === 'function' && typeof ImGui.textWrapped === 'function') {
        ImGui.pushStyleColor(ImGui.Col?.Text ?? 0, PALETTE.textMuted);
        try {
          ImGui.textWrapped(escImGui(r.boss));
        } finally {
          ImGui.popStyleColor(1);
        }
      } else {
        ImGui.textDisabled(escImGui(r.boss));
      }
      uiTooltip(ImGui, `Source: ${r.boss}`);
    }
  });
}

function drawZonesTab(areaIdLower, playerLvl) {
  const actChips = buildActChips();
  const actRes = uiChipGroup(ImGui, 'qt_zone_act_bar', actChips, String(selectedActIdx), {
    multi: false,
    tone: 'gold',
  });
  if (actRes.changed) {
    switchActPreservingStep(Number(actRes.selected));
  }

  const list = Array.isArray(actsAreas[selectedActIdx]) ? actsAreas[selectedActIdx] : [];
  const label = selectedActIdx >= 6 ? 'Endgame (Act 10)' : `Act ${selectedActIdx + 1}`;

  const curZoneGuide = areaIdLower ? getZoneGuide(areaIdLower) : null;
  if (curZoneGuide && curZoneGuide.matchedBy !== 'act') {
    withCard(
      ImGui,
      'qt_zone_tactical_card',
      {
        tone: curZoneGuide.resistHint ? 'amber' : 'cyan',
        title: `Zone Guide: ${curZoneGuide.zoneName} (${curZoneGuide.actLabel})`,
      },
      () => {
        if (curZoneGuide.resistHint) {
          statusBadge(ImGui, `PREP: ${curZoneGuide.resistHint}`, 'amber');
        }
        if (curZoneGuide.rewardHint) {
          if (curZoneGuide.resistHint && typeof ImGui.sameLine === 'function') ImGui.sameLine(0, 6);
          statusBadge(ImGui, 'REWARD', 'gold');
          if (typeof ImGui.sameLine === 'function') ImGui.sameLine(0, 6);
          if (typeof ImGui.textWrapped === 'function') ImGui.textWrapped(escImGui(curZoneGuide.rewardHint));
          else ImGui.textColored(PALETTE.gold, escImGui(curZoneGuide.rewardHint));
        }
        if (curZoneGuide.layoutTip) {
          if (typeof ImGui.textWrapped === 'function') ImGui.textWrapped(escImGui(curZoneGuide.layoutTip));
          else ImGui.text(escImGui(curZoneGuide.layoutTip));
        }
        if (curZoneGuide.landmarkText) {
          if (typeof ImGui.textWrapped === 'function') ImGui.textWrapped(escImGui(curZoneGuide.landmarkText));
          else ImGui.textDisabled(escImGui(curZoneGuide.landmarkText));
        }
        if (showRoomProgress) {
          const roomTxt = readRoomProgressText(areaIdLower);
          if (roomTxt) ImGui.textDisabled(escImGui(roomTxt));
        }
      }
    );
  }

  sectionHeader(ImGui, `${label} Areas (${list.length} verified zones)`);

  const srch = uiSearchBox(
    ImGui,
    '##qt_zones_search',
    zoneSearchQuery,
    'Filter zones by area name, ID, level, or reward...'
  );
  if (srch.changed) zoneSearchQuery = srch.value;
  const zq = zoneSearchQuery.trim().toLowerCase();

  const zCacheKey = `${selectedActIdx}:${list.length}:${zq}`;
  if (zCacheKey !== _zonesCacheKey) {
    const nextFiltered = [];
    for (let i = 0; i < list.length; i++) {
      const z = list[i];
      if (!z) continue;
      const zIdLow = String(z.id || '').toLowerCase();
      const zRewards = REWARDS_BY_AREA_ID.get(zIdLow) || [];
      const rewardTxt = zRewards.map((r) => r.kind).join(', ');
      if (zq) {
        const hay = `${z.id || ''} ${z.name || ''} ${z.lvl || ''} ${z.town ? 'town' : ''} ${rewardTxt}`.toLowerCase();
        if (!hay.includes(zq)) continue;
      }
      const zg = getZoneGuide(z.id || z.name);
      let zoneTip = '';
      if (zg && zg.matchedBy !== 'act') {
        const tipLines = [];
        if (zg.resistHint) tipLines.push(`Prep: ${zg.resistHint}`);
        if (zg.rewardHint) tipLines.push(`Reward: ${zg.rewardHint}`);
        if (zg.layoutTip) tipLines.push(`Layout: ${zg.layoutTip}`);
        zoneTip = tipLines.join('\n');
      }
      nextFiltered.push({ z, zIdLow, zRewards, rewardTxt, zoneTip });
    }
    _zonesCacheRows = nextFiltered;
    _zonesCacheKey = zCacheKey;
    _zonesSortCacheKey = '';
  }
  const filtered = _zonesCacheRows;

  const TF = ImGui.TableFlags;
  const TCF = ImGui.TableColumnFlags;
  const compactTbl = isEmbeddedWindowMode() || getEffectiveAvailWidth(ImGui, 460) < 460;
  const tblFlags =
    (TF?.RowBg ?? 0) |
    (TF?.BordersInnerH ?? 0) |
    (TF?.Resizable ?? 0) |
    (TF?.NoSavedSettings ?? 16) |
    (compactTbl ? (TF?.ScrollX ?? 16777216) : 0) |
    (TF?.SizingStretchProp ?? 24576);

  withChild(ImGui, '##qt_zones_list', 0, 235, ImGui.ChildFlags?.Border ?? 1, 0, () => {
    if (!filtered.length) {
      uiEmptyState(ImGui, 'No Zones Matched', 'Clear search filter or select another Act.', {
        id: 'qt_z_empty',
        height: 74,
      });
      return;
    }
    withTable(ImGui, '##qt_zones_tbl', 4, tblFlags, 0, 0, () => {
      const sort = uiSortableTableHeader(ImGui, 'qt_z_sort', [
        { id: 'id', label: 'ID', flags: TCF?.WidthFixed ?? 16, width: compactTbl ? 56 : 88 },
        { id: 'name', label: 'Area Name', flags: TCF?.WidthStretch ?? 8 },
        { id: 'lvl', label: 'Lvl / XP', flags: TCF?.WidthFixed ?? 16, width: compactTbl ? 62 : 78 },
        { id: 'rw', label: 'Reward', flags: TCF?.WidthFixed ?? 16, width: compactTbl ? 68 : 102 },
      ]);
      const zSortKey = `${zCacheKey}:${sort.colIdx}:${sort.asc ? 1 : 0}`;
      if (zSortKey !== _zonesSortCacheKey) {
        _zonesSortCacheRows = sort.sort(filtered, {
          id: (x) => x.zIdLow,
          name: (x) => String(x.z.name || ''),
          lvl: (x) => Number(x.z.lvl) || 0,
          rw: (x) => x.rewardTxt,
        });
        _zonesSortCacheKey = zSortKey;
      }
      const sorted = _zonesSortCacheRows;
      for (let i = 0; i < sorted.length; i++) {
        const { z, zIdLow, zRewards, zoneTip } = sorted[i];
        ImGui.tableNextRow();
        ImGui.tableNextColumn();
        const isHere = Boolean(areaIdLower && zIdLow === areaIdLower);
        if (isHere) ImGui.textColored(PALETTE.gold, escImGui(z.id));
        else ImGui.textDisabled(escImGui(z.id));
        ImGui.tableNextColumn();
        ImGui.text(escImGui(z.name || ''));
        if (zoneTip) uiTooltip(ImGui, zoneTip);
        ImGui.tableNextColumn();
        if (z.lvl) {
          const zXp = computeXpPenalty(playerLvl, z.lvl);
          const lbl = playerLvl > 0 ? `${z.lvl} (${zXp.pct}%)` : String(z.lvl);
          ImGui.textColored(
            zXp.pct >= 95 ? PALETTE.emerald : zXp.pct >= 75 ? PALETTE.gold : PALETTE.amber,
            escImGui(lbl)
          );
        } else {
          ImGui.textDisabled(z.town ? 'Town' : '-');
        }
        ImGui.tableNextColumn();
        if (zRewards.length > 0) {
          statusBadge(ImGui, zRewards[0].kind, zRewards[0].kind === 'TRIAL' ? 'emerald' : 'gold');
        } else {
          ImGui.textDisabled('-');
        }
      }
    });
  });
}

function drawHudQuestsTab(trackedQuests) {
  sectionHeader(ImGui, 'Live Tracked Objectives (poe2.getQuests)');
  withChild(ImGui, '##qt_live_quests', 0, 240, ImGui.ChildFlags?.Border ?? 1, 0, () => {
    if (trackedQuests.length === 0) {
      uiEmptyState(ImGui, 'No Active HUD Quests Detected', 'Enter a campaign area or enable in-game quest tracking.', {
        id: 'qt_q_empty',
        height: 80,
      });
    } else {
      const hasWrap = typeof ImGui.pushTextWrapPos === 'function' && typeof ImGui.popTextWrapPos === 'function';
      if (hasWrap) ImGui.pushTextWrapPos(0);
      try {
        for (let i = 0; i < trackedQuests.length; i++) {
          const q = trackedQuests[i];
          ImGui.bulletText(escImGui(`${q.name || q.id || 'Quest'}`));
          if (q.currentObjective) {
            ImGui.textDisabled(escImGui(`    ${q.currentObjective}`));
          }
        }
      } finally {
        if (hasWrap) ImGui.popTextWrapPos();
      }
    }
  });
}

function drawQuestKpiSummary(
  isEndgameTab,
  frac,
  filteredIdx,
  actSteps,
  xpInfo,
  xpTone,
  xpStats,
  zoneLvl,
  playerLvl,
  areaInfo,
  areaMeta,
  zoneIdx,
  actZoneList,
  zoneBanner
) {
  uiKpiStrip(ImGui, 'qt_kpi_strip', [
    {
      label: isEndgameTab ? 'Endgame' : `Act ${selectedActIdx + 1}`,
      value: isEndgameTab ? 'Atlas' : `${Math.round(frac * 100)}%`,
      sub: isEndgameTab ? 'Act 10' : `${filteredIdx + 1}/${Math.max(1, actSteps.length)}`,
      ratio: frac,
      tone: isEndgameTab ? 'violet' : 'gold',
    },
    {
      label: 'XP Eff',
      value: `${xpInfo.pct}%`,
      sub: xpStats && xpStats.hasData ? xpStats.xpPerHourText : xpInfo.status,
      ratio: xpInfo.pct / 100,
      tone: xpTone,
      tooltip: `Zone Lv ${zoneLvl || '-'} | You Lv ${playerLvl || '-'} | Safe +/-${xpInfo.safeDelta} (${xpInfo.status})`,
    },
    {
      label: 'Zone',
      value: String(areaInfo?.areaName || areaMeta?.name || 'Unknown').slice(0, 16),
      sub: `Lv ${zoneLvl || '-'}`,
      tone: 'cyan',
      tooltip: areaMeta?.recommendation
        ? `Recommended Lv: ${areaMeta.recommendation}`
        : `Zone ${zoneIdx >= 0 ? zoneIdx + 1 : '-'}/${actZoneList.length}`,
    },
    {
      label: 'Reward',
      value: zoneBanner ? (zoneBanner.allDone ? 'Done' : 'Available') : 'None',
      tone: zoneBanner ? (zoneBanner.allDone ? 'muted' : 'emerald') : 'muted',
      tooltip: zoneBanner ? zoneBanner.text : 'No permanent campaign reward in this zone.',
    },
  ]);

  if (zoneBanner && !zoneBanner.allDone) {
    ImGui.textColored(PALETTE.emerald, escImGui(zoneBanner.text));
    uiTooltip(ImGui, zoneBanner.text);
  }
}

const plugin = {
  onEnable() {
    enabled = true;
    _loadedForPlayer = null;
    loadCampaignData();
    syncSettingsIfNeeded();
    if (!_areaSub && typeof POE2Cache.onAreaChange === 'function') {
      _areaSub = POE2Cache.onAreaChange((ev) => {
        cachedLiveAreaLevel = 0;
        cachedQuestSelectorEl = 0;
        cachedQuestSelectorArea = '';
        clearCampaignRadarPaths(getSafePoe2());
        syncSettingsIfNeeded();
        const nextAreaId = ev?.areaInfo?.areaId || ev?.areaId || '';
        if (nextAreaId) syncStepToArea(nextAreaId);
      });
    }
  },

  onDisable() {
    enabled = false;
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
    clearCampaignRadarPaths(getSafePoe2());
    resetQuestSessionState();
    _loadedForPlayer = null;
  },

  onTick() {
    if (!enabled) return;
    if (!dataLoaded) loadCampaignData();
    const api = getSafePoe2();
    if (api && !isInGameMemorySafe(api)) {
      if (_loadedForPlayer !== null || cachedTracked.items.length > 0 || cachedQuestSelectorEl) {
        clearCampaignRadarPaths(api);
        resetQuestSessionState();
        _loadedForPlayer = null;
      }
      return;
    }
    if (POE2Cache.inLoadingTransition) return;
    syncSettingsIfNeeded();

    const now = Date.now();
    const areaInfo = getSafeAreaInfo();
    if (areaInfo && areaInfo.isLoaded === false) return;
    const areaIdLower = String(areaInfo?.areaId || '').toLowerCase();
    if (areaIdLower) {
      syncStepToArea(areaIdLower);
    }

    const areaMeta = areaIdLower ? areaById.get(areaIdLower) : null;
    const cachedInst = Number(areaInfo?.areaInstance || 0);
    const areaInstPtr =
      cachedInst > 0
        ? cachedInst
        : (!areaMeta || !areaMeta.lvl) && api && typeof api.getAreaInstance === 'function'
          ? Number(api.getAreaInstance() || 0)
          : 0;
    if (!areaMeta || !areaMeta.lvl) {
      if (_cachedLiveAreaId !== areaIdLower || _cachedLiveAreaInst !== areaInstPtr || cachedLiveAreaLevel <= 0) {
        const liveLvl = api ? readAreaLevel(api) : 0;
        if (Number.isFinite(liveLvl) && liveLvl > 0) {
          cachedLiveAreaLevel = liveLvl;
          _cachedLiveAreaId = areaIdLower;
          _cachedLiveAreaInst = areaInstPtr;
        }
      }
    } else {
      cachedLiveAreaLevel = Number(areaMeta.lvl) || 0;
      _cachedLiveAreaId = areaIdLower;
      _cachedLiveAreaInst = areaInstPtr;
    }

    const isEndgame = isCampaignHudSuppressedArea(areaInfo, areaMeta);
    pollQuestSelectorInTick(now, areaIdLower, isEndgame);
    pollTrackedQuestsInTick(now, isEndgame);
    syncRewardsFromQuestFlags(api, now);
    syncCampaignRadarPathsInTick(api, areaInfo, areaMeta, isEndgame, now);
  },

  onDraw() {
    if (!enabled) return;
    drawCampaignStepHudPill();
  },

  onDrawUI() {
    if (!enabled && !isEmbeddedWindowMode()) return;
    if (typeof Plugins !== 'undefined' && typeof Plugins.isUiVisible === 'function' && !Plugins.isUiVisible()) return;
    if (!dataLoaded) loadCampaignData();
    if (!POE2Cache.inLoadingTransition) {
      syncSettingsIfNeeded();
    }

    const areaInfo = getSafeAreaInfo();
    const rawUiApi = getSafePoe2();
    const player =
      POE2Cache.inLoadingTransition ||
      (rawUiApi && !isInGameMemorySafe(rawUiApi)) ||
      (areaInfo && areaInfo.isLoaded === false)
        ? null
        : POE2Cache.getLocalPlayer();
    const areaIdLower = String(areaInfo?.areaId || '').toLowerCase();
    const areaMeta = areaIdLower ? areaById.get(areaIdLower) : null;
    const isEndgame = isCampaignHudSuppressedArea(areaInfo, areaMeta);
    const selectorSnap = cachedQuestSelector;
    const trackedQuests = cachedTracked.items;

    withTheme(ImGui, () => {
      setStandaloneWindowHints(ImGui, { size: { x: 560, y: 620 }, cond: ImGui.Cond?.FirstUseEver ?? 4 });
      withWindow(ImGui, 'QuestTracker -- PoE2 1.0 Campaign GPS##QuestTracker', null, 0, () => {
        const isDocked =
          typeof Plugins !== 'undefined' && typeof Plugins.isDocked === 'function'
            ? Plugins.isDocked(PLUGIN_NAME)
            : false;

        const embedded = isEmbeddedWindowMode();
        if (!embedded) {
          gradientHeaderBar(ImGui, 'QuestTracker -- PoE2 1.0 Campaign GPS', {
            tone: !enabled ? 'muted' : 'gold',
            badge: !enabled
              ? 'OFF'
              : areaMeta
                ? areaMeta.actNumber >= 10
                  ? 'ENDGAME'
                  : `ACT ${areaMeta.actNumber}`
                : 'CAMPAIGN',
            badgeTone: !enabled ? 'muted' : areaMeta ? 'gold' : 'info',
          });
        } else {
          statusBadge(ImGui, 'QuestTracker', !enabled ? 'muted' : 'gold');
          ImGui.sameLine(0, 6);
        }

        statusBadge(
          ImGui,
          selectorSnap.found
            ? selectorSnap.visible
              ? 'HUD: OPEN'
              : 'HUD: READY'
            : isEndgame
              ? 'ENDGAME'
              : 'HUD: IDLE',
          selectorSnap.found ? 'ok' : 'muted'
        );
        ImGui.sameLine(0, 6);
        statusBadge(ImGui, `${trackedQuests.length} TRACKED`, trackedQuests.length > 0 ? 'info' : 'muted');
        if (!embedded && typeof Plugins !== 'undefined' && typeof Plugins.dock === 'function') {
          ImGui.sameLine(0, 6);
          if (dockButton(ImGui, isDocked ? 'Undock' : 'Dock', isDocked, 74, 22)) {
            if (isDocked && typeof Plugins.undock === 'function') Plugins.undock(PLUGIN_NAME);
            else Plugins.dock(PLUGIN_NAME);
          }
        }

        if (loadError) {
          ImGui.textColored(PALETTE.crimson, escImGui(`Data warning: ${loadError}`));
        }

        const isEndgameTab = selectedActIdx >= guideActs.length;
        const actSteps = isEndgameTab ? [] : getActSteps(selectedActIdx);
        const filteredIdx = getFilteredStepIndex(actSteps);
        const frac = isEndgameTab ? 1 : actSteps.length > 0 ? (filteredIdx + 1) / actSteps.length : 0;
        const actZoneList = Array.isArray(actsAreas[selectedActIdx]) ? actsAreas[selectedActIdx] : [];
        const zoneIdx = areaIdLower
          ? actZoneList.findIndex((z) => String(z?.id || '').toLowerCase() === areaIdLower)
          : -1;

        const zoneLvl = getEffectiveZoneLevel(areaMeta);
        const playerLvl = player?.level ?? 0;
        const xpInfo = computeXpPenalty(playerLvl, zoneLvl);
        const xpTone = xpInfo.pct >= 95 ? 'ok' : xpInfo.pct >= 75 ? 'gold' : 'warn';
        const xpStats = typeof SessionLedger.getXpStats === 'function' ? SessionLedger.getXpStats() : null;
        const zoneBanner = areaIdLower ? selectZoneRewardBanner(areaIdLower, checkedRewards) : null;

        drawQuestKpiSummary(
          isEndgameTab,
          frac,
          filteredIdx,
          actSteps,
          xpInfo,
          xpTone,
          xpStats,
          zoneLvl,
          playerLvl,
          areaInfo,
          areaMeta,
          zoneIdx,
          actZoneList,
          zoneBanner
        );

        gradientDivider(ImGui, { tone: 'gold', spacingY: 4 });

        activeTab = String(segmentedTabs(ImGui, 'qt_tabs', QT_TABS, activeTab, { tone: 'gold', height: 28 }));
        ImGui.spacing();

        if (activeTab === 'guide') {
          drawGuideTab(actSteps, filteredIdx);
        } else if (activeTab === 'rewards') {
          drawRewardsTab(areaIdLower);
        } else if (activeTab === 'zones') {
          drawZonesTab(areaIdLower, playerLvl);
        } else {
          drawHudQuestsTab(trackedQuests);
        }
      });
    });
  },

  _internal: {
    getActSteps,
    getState: () => ({
      selectedActIdx,
      currentRawStepIdx,
      leagueStartMode,
      showOptionalLines,
      showCampaignHudPill,
      campaignRadarGps,
      questFlagStatus: _questFlagStatus,
      activeRadarPathCount: _activeRadarPathCount,
      uncheckedOnly,
      checkedRewards: Array.from(checkedRewards),
      cachedLiveAreaLevel,
      actsAreasCount: actsAreas.length,
      guideActsCount: guideActs.length,
      areaByIdSize: areaById.size,
      flatGuideSteps: flatGuideSteps.slice(),
    }),
    resetForTest: () => {
      selectedActIdx = 0;
      currentRawStepIdx = 0;
      lastStepByAct = {};
      lastAreaId = '';
      cachedLiveAreaLevel = 0;
      _loadedForPlayer = null;
      dataLoaded = false;
      checkedRewards.clear();
      autoCheckedRewards.clear();
      _questFlagStatus = 'manual';
      _lastQuestFlagPollAt = 0;
      _lastRadarPathPollAt = 0;
      _lastRadarPathSig = '';
      _activeRadarPathCount = 0;
      _checkedRewardsVersion++;
      _rewardsCacheKey = '';
      _rewardsSortCacheKey = '';
      _zonesCacheKey = '';
      _zonesSortCacheKey = '';
    },
    setOptionsForTest: (opts) => {
      if (opts.leagueStartMode !== undefined) {
        leagueStartMode = !!opts.leagueStartMode;
        _actStepsCacheKey = '';
      }
      if (opts.showOptionalLines !== undefined) showOptionalLines = !!opts.showOptionalLines;
      if (opts.showCampaignHudPill !== undefined) showCampaignHudPill = !!opts.showCampaignHudPill;
      if (opts.uncheckedOnly !== undefined) uncheckedOnly = !!opts.uncheckedOnly;
    },
    toggleRewardForTest: (id) => {
      if (checkedRewards.has(id)) checkedRewards.delete(id);
      else checkedRewards.add(id);
      _checkedRewardsVersion++;
      persistCheckedRewards();
    },
  },
};

export { plugin, loadCampaignData, findQuestSelectorElement };

export default {
  name: PLUGIN_NAME,
  author: 'jmrpoe2',
  description:
    'PoE2 1.0.0.2.8 Act 1-6 + Endgame Campaign GPS, XP Penalty calculator, Permanent Rewards checklist & HUD Objective Director.',
  plugin,
};
