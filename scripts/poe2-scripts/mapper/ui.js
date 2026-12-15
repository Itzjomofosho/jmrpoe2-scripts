import { fullPresetPatch } from '../core/preset_keys.js';
import { POE2Cache, poe2 } from '../poe2_cache.js';
import { isInGameMemorySafe } from '../core/offsets.js';
import {
  MOUSE_BTN,
  PALETTE,
  escImGui,
  rawDrawText,
  colorToU32,
  getCachedMV,
  getPersistentMV,
  getEffectiveAvailWidth,
  installFormatFirewall,
  clampWindowToViewport,
  setStandaloneWindowHints,
  withTheme,
  withWindow,
  withTabBar,
  withTabItem,
  withTable,
  withCombo,
  withAccordion,
  sectionHeader,
  statusBadge,
  progressMeter,
  dockButton,
  animatedToggle,
  uiToggle,
  uiSliderInt,
  uiSliderFloat,
  uiRangeSliderInt,
  uiSearchBox,
  uiButton,
  uiConfirmButton,
  uiKpiStrip,
  uiPresetStrip,
  uiChipGroup,
  uiTwoColumn,
  uiEmptyState,
  uiHelpMarker,
  uiTooltip,
  uiWrappedText,
  isExpertMode,
  drawVectorIcon,
  drawEdgePointer,
  drawDashedPolylineAA,
  drawChevrons,
  gradientDivider,
  gradientHeaderBar,
  withCard,
  infoCard,
  sidebarNav,
  segmentedTabs,
  hotkeyPill,
  safeInvisibleButton,
  pushToast,
} from '../core/imgui_theme.js';
import { PACKET_CAPS } from '../core/packets.js';
import { readAtlasGraph } from '../core/atlas_graph.js';
import { goalArbiter } from '../core/goal_arbiter.js';
import { resolveUnifiedBuildHazardProfile } from '../core/build_hazard_profile.js';
import { getLastWipeReport } from '../core/wipe_forensics.js';
import { autoDodgeStatus } from '../auto_dodge_core.js';
import { MB } from '../movement_broker.js';
import { visitedTrail } from '../visited_trail.js';
import { getAuditLines } from '../map_audit.js';
import {
  isEmbeddedWindowMode,
  hasSuiteModule,
  isSuiteModuleEnabled,
  requestOpenSuiteModule,
  onSessionReset,
} from '../core/unified_menu_host.js';
import {
  S,
  STATE,
  GRID_TO_WORLD,
  DEFAULT_SETTINGS,
  saveSetting,
  loadPlayerSettings,
  resetMapper,
  getAreaDisplayName,
} from './state.js';
import { resumeHideoutFromSuspend } from './hideout.js';
import { readMapObjectiveState } from './mechanics/map_events.js';
import {
  TEMPLE_GRID_SIZE,
  TEMPLE_START,
  TEMPLE_ATZIRI,
  TEMPLE_ROOM_DEFS,
  createEmptyTempleGrid,
  computeTemplePowerGrid,
  findPathToAtziri,
  canPlaceTempleRoom,
  planBestTempleMove,
} from './mechanics/temple_planner.js';
import { getBossArenaCentroid } from './boss_fight.js';
import { onToggleMaster } from './engine.js';

const MAX_DRAW_GRID_DIST = 180;
const UI_ATLAS_CACHE_MS = 2500;
const TOAST_MIN_GAP_MS = 3500;

let _firewallInstalled = false;
let _cockpitSubTab = 0;

const _sidebarIdx = { value: 0 };
const _atlasSubTab = { value: 0 };
const _mechSubTab = { value: 0 };
const _hotkeyBindState = { key: 296, ctrl: false, shift: false, alt: false, listening: false };
let _radarZoom = 1.0;
let _activePresetId = 'alch_go';

export const MAPPER_STRATEGY_PRESETS = Object.freeze([
  Object.freeze({
    id: 'alch_go',
    label: 'Safe Alch & Go',
    tone: 'emerald',
    icon: 'waystone',
    desc: 'Balanced mapping with Auto-Dodge, Waystone Risk Audit, Breach/Abyss/Ritual enabled, Delirium optional.',
    settings: Object.freeze({
      autoDodgeEnabled: true,
      waystoneRiskAuditEnabled: true,
      minWaystoneRevives: 2,
      clearRares: true,
      clearBreach: true,
      clearAbyss: true,
      ritualEnabled: true,
      deliriumMirrorEnabled: false,
      atlasPreferBoss: false,
      atlasPreferBreach: true,
      atlasPreferRitual: true,
    }),
  }),
  Object.freeze({
    id: 'boss_rush',
    label: 'Boss Rush',
    tone: 'crimson',
    icon: 'boss',
    desc: 'Focus straight on Map Bosses with 0x01B7 Boss Dodge Roll enabled and side-content skipped.',
    settings: Object.freeze({
      autoDodgeEnabled: true,
      bossDodgeRollEnabled: true,
      clearRares: false,
      clearBreach: false,
      clearAbyss: false,
      ritualEnabled: false,
      deliriumMirrorEnabled: false,
      clearIncursion: false,
      atlasPreferBoss: true,
      atlasPreferBreach: false,
      atlasPreferRitual: false,
    }),
  }),
  Object.freeze({
    id: 'juice',
    label: 'Breach / Ritual Juice',
    tone: 'gold',
    icon: 'ritual',
    desc: 'Maximum league mechanics: Breach, Ritual, Abyss, Azmeri Wisps, Delirium Mirror, and all Rares.',
    settings: Object.freeze({
      autoDodgeEnabled: true,
      clearRares: true,
      clearBreach: true,
      clearAbyss: true,
      ritualEnabled: true,
      azmeriWispEnabled: true,
      deliriumMirrorEnabled: true,
      atlasPreferBreach: true,
      atlasPreferRitual: true,
      atlasPreferDelirium: true,
    }),
  }),
  Object.freeze({
    id: 'vaal_temple',
    label: 'Vaal Temple',
    tone: 'cyan',
    icon: 'temple',
    desc: 'Prioritize Incursion Beacons & Vaal Temple rooms alongside safe rare clearing.',
    settings: Object.freeze({
      autoDodgeEnabled: true,
      clearIncursion: true,
      clearRares: true,
      clearAbyss: true,
      deliriumMirrorEnabled: false,
    }),
  }),
]);

const TEMPLE_PALETTE_ROOMS = Object.freeze([
  'dynamo',
  'thaumaturgy',
  'flesh_surgeon',
  'sacrificial_chamber',
  'alchemy_lab',
  'vault',
  'treasury',
  'architect_chamber',
  'golem_works',
  'armoury',
  'garrison',
  'path',
]);

let _templeGrid = null;
let _templeSelectedType = 'dynamo';
let _templeSelectedTier = 2;
let _templeHand = [
  { type: 'dynamo', tier: 2, doors: 15 },
  { type: 'thaumaturgy', tier: 2, doors: 15 },
  { type: 'flesh_surgeon', tier: 2, doors: 15 },
];
let _templeLastHover = null;
let _templePlanRev = 0;
const _templePlanCache = {
  rev: -1,
  gridRef: null,
  handRef: null,
  power: null,
  pathRes: null,
  bestMove: null,
};

function bumpTemplePlanRev() {
  _templePlanRev++;
}

let _prevToastState = '';
let _prevBossFound = false;
let _prevWaystoneVetoKey = '';
const _lastToastAtByKind = new Map();

export function resolveMapperHotkeyCode(rawHk, keyEnum = typeof ImGui !== 'undefined' ? ImGui.Key : null) {
  if (rawHk === 0 || rawHk === '0' || rawHk === 'None' || rawHk === '') return 0;
  if (typeof rawHk === 'string' && keyEnum && keyEnum[rawHk] !== undefined) {
    return Number(keyEnum[rawHk]);
  }
  const num = Number(rawHk);
  if (Number.isFinite(num) && num > 0) return num;
  return keyEnum && keyEnum.F7 !== undefined ? Number(keyEnum.F7) : 296;
}

export function isHotkeyListening() {
  return Boolean(_hotkeyBindState.listening);
}

export function setMapperUiTab(idx) {
  const n = Math.trunc(Number(idx) || 0);
  _sidebarIdx.value = Math.max(0, Math.min(5, n));
}

export function applyMapperStrategyPreset(presetId) {
  const preset = MAPPER_STRATEGY_PRESETS.find((p) => p.id === presetId);
  if (!preset) return false;
  _activePresetId = preset.id;
  const entries = Object.entries(
    fullPresetPatch(MAPPER_STRATEGY_PRESETS, preset.settings, DEFAULT_SETTINGS, 'settings')
  );
  for (let i = 0; i < entries.length; i++) {
    saveSetting(entries[i][0], entries[i][1]);
  }
  emitRateLimitedToast('preset', `Strategy: ${preset.label}`, preset.desc, preset.tone || 'gold', 3.5);
  return true;
}

export function getSyncedBuildHazardProfile() {
  let shared;
  try {
    shared = resolveUnifiedBuildHazardProfile();
  } catch (_) {
    shared = null;
  }
  const fp = S._lastBuildFingerprint && typeof S._lastBuildFingerprint === 'object' ? S._lastBuildFingerprint : null;
  const isCI = Boolean(shared?.isCI ?? shared?.ci ?? fp?.ci);
  const isES = Boolean(shared?.isES ?? shared?.esRecovery ?? fp?.esRecovery);
  const isLowLife = Boolean(shared?.isLowLife);
  const isLowChaosRes = !isCI && Boolean(shared?.isLowChaosRes);
  const isMinion = Boolean(shared?.isMinion);
  const isCrit = Boolean(shared?.isCrit ?? shared?.crit);
  const manaReliant = Boolean(shared?.manaReliant);
  const armour = Boolean(fp?.armour);
  const evasion = Boolean(fp?.evasion);
  const damageTypes = Array.isArray(shared?.damageTypes) ? shared.damageTypes : [];

  const summaryTags = [];
  if (isCI) summaryTags.push('CI');
  else if (isLowLife) summaryTags.push('LowLife');
  else summaryTags.push('Life');
  if (isES) summaryTags.push('ES');
  if (armour) summaryTags.push('Armour');
  if (evasion) summaryTags.push('Evasion');
  if (isLowChaosRes) summaryTags.push('LowChaosRes');
  if (isMinion) summaryTags.push('Minion');
  if (isCrit) summaryTags.push('Crit');
  if (shared?.hasOverrides) summaryTags.push('Custom');

  const merged = {
    ci: isCI,
    isCI,
    esRecovery: isES,
    isES,
    isLowLife,
    isLife: !isCI,
    isLowChaosRes,
    isMinion,
    crit: isCrit,
    isCrit,
    manaReliant,
    armour,
    evasion,
    damageTypes,
    summaryTags,
    label: summaryTags.slice(0, 3).join('/') || 'Auto',
  };

  if (shared && !S._lastBuildFingerprint) {
    S._lastBuildFingerprint = {
      ci: isCI,
      esRecovery: isES,
      armour,
      evasion,
      isLowChaosRes,
      isMinion,
      isCrit,
    };
  }
  return merged;
}

function ensureTempleGrid() {
  if (!Array.isArray(_templeGrid) || _templeGrid.length !== TEMPLE_GRID_SIZE) {
    _templeGrid = createEmptyTempleGrid();
    bumpTemplePlanRev();
  }
  return _templeGrid;
}

function loadSampleTempleLayout() {
  const g = createEmptyTempleGrid();
  g[7][4] = { type: 'garrison', tier: 1, doors: 15 };
  g[6][4] = { type: 'dynamo', tier: 2, doors: 15 };
  g[6][3] = { type: 'thaumaturgy', tier: 2, doors: 15 };
  g[6][5] = { type: 'vault', tier: 2, doors: 15 };
  g[5][4] = { type: 'alchemy_lab', tier: 2, doors: 15 };
  g[4][4] = { type: 'flesh_surgeon', tier: 2, doors: 15 };
  g[3][4] = { type: 'dynamo', tier: 3, doors: 15 };
  g[2][4] = { type: 'architect_chamber', tier: 2, doors: 15 };
  g[2][5] = { type: 'sacrificial_chamber', tier: 2, doors: 15 };
  _templeGrid = g;
  _templeHand = [
    { type: 'thaumaturgy', tier: 3, doors: 15 },
    { type: 'vault', tier: 2, doors: 15 },
    { type: 'path', tier: 1, doors: 15 },
  ];
  bumpTemplePlanRev();
}

function emitRateLimitedToast(kind, title, body, tone, durationSec = 4.0) {
  const now = Date.now();
  const prevAt = _lastToastAtByKind.get(kind) || 0;
  if (now - prevAt < TOAST_MIN_GAP_MS) return;
  _lastToastAtByKind.set(kind, now);
  pushToast(title, body, tone, durationSec);
}

function checkAndEmitTransitionToasts() {
  const curState = String(S.currentState || STATE.IDLE);
  if (curState !== _prevToastState) {
    const prev = _prevToastState;
    _prevToastState = curState;
    if (prev) {
      if (curState === STATE.MAP_COMPLETE) {
        emitRateLimitedToast('map_complete', 'Map Complete', 'Objectives done -> opening return portal', 'ok', 4.5);
      } else if (curState === STATE.HIDEOUT_SUSPENDED) {
        emitRateLimitedToast('suspended', 'Hideout Suspended', S.hideoutSuspendReason || 'Needs attention', 'err', 5.5);
      }
    }
  }

  if (S.bossFound && !_prevBossFound) {
    _prevBossFound = true;
    emitRateLimitedToast('boss', 'Boss Engaged', `Target locked (${S.bossGridX},${S.bossGridY})`, 'gold', 4.0);
  } else if (!S.bossFound) {
    _prevBossFound = false;
  }

  const ws = S._lastWaystoneAudit;
  if (ws && !ws.safe) {
    const key = `${ws.tier}:${(ws.breakers || []).join(',')}`;
    if (key !== _prevWaystoneVetoKey) {
      _prevWaystoneVetoKey = key;
      emitRateLimitedToast(
        'ws_veto',
        `Waystone T${ws.tier} Vetoed`,
        ws.breakers && ws.breakers.length ? ws.breakers.join(', ') : 'Revive/tier check failed',
        'warn',
        5.0
      );
    }
  }
}

function toggleSetting(label, settingKey, opts = {}) {
  const cur = S.settings[settingKey] !== false && Boolean(S.settings[settingKey]);
  uiToggle(ImGui, `${label}##tog_${settingKey}`, cur, {
    tone: opts.tone || 'gold',
    desc: opts.desc || '',
    onChange: (next) => saveSetting(settingKey, Boolean(next)),
  });
  if (opts.help) {
    uiHelpMarker(ImGui, opts.help, { sameLine: true, tone: opts.tone || 'gold' });
  }
}

function sliderIntSetting(label, settingKey, min, max, defaultVal, help = '') {
  const cur = Number.isFinite(S.settings[settingKey]) ? S.settings[settingKey] : defaultVal;
  uiSliderInt(ImGui, `${label}##sl_${settingKey}`, Math.round(cur), min, max, {
    defaultVal,
    compact: true,
    tone: 'gold',
    onChange: (val) => saveSetting(settingKey, Math.round(val)),
  });
  if (help) uiTooltip(ImGui, help);
}

function fmtElapsed(ms) {
  const sec = Math.max(0, Math.floor((ms || 0) / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

function getUiAtlasSummary(now) {
  if (S.uiAtlasCache && now - (S.uiAtlasCache.at || 0) < UI_ATLAS_CACHE_MS) {
    return S.uiAtlasCache;
  }
  const api = typeof POE2Cache.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() || poe2 : poe2;
  if (POE2Cache.inLoadingTransition || !api || !isInGameMemorySafe(api)) {
    return S.uiAtlasCache || { at: now, total: 0, reachable: 0, isValid: false };
  }
  try {
    const g = readAtlasGraph(api, { includeHidden: true });
    const nodes = Array.isArray(g?.nodes) ? g.nodes : [];
    const reachable = nodes.filter((n) => n && n.isSelectable && !n.isFailed && !n.isCompleted).length;
    S.uiAtlasCache = {
      at: now,
      total: nodes.length,
      reachable,
      isValid: nodes.length > 0,
    };
  } catch (_) {
    S.uiAtlasCache = { at: now, total: 0, reachable: 0, isValid: false };
  }
  return S.uiAtlasCache;
}

function getTempleCategoryColor(roomType) {
  const t = String(roomType || '').toLowerCase();
  const def = TEMPLE_ROOM_DEFS[t];
  const cat = def ? def.category : 'corridor';
  if (t === 'foyer') return PALETTE.emerald;
  if (t === 'atziri_chamber') return PALETTE.crimson;
  if (cat === 'generator') return PALETTE.cyan;
  if (cat === 'boss') return PALETTE.crimson;
  if (cat === 'corrupt' || cat === 'unique') return PALETTE.violet;
  if (cat === 'craft') return PALETTE.gold;
  if (cat === 'currency') return PALETTE.emerald;
  if (cat === 'gear' || cat === 'pack') return PALETTE.amber;
  return PALETTE.textSecondary;
}

function isPointInsideRect(pt, rect, margin = 10) {
  return (
    pt.x >= rect.minX + margin && pt.x <= rect.maxX - margin && pt.y >= rect.minY + margin && pt.y <= rect.maxY - margin
  );
}

function drawRadarBackdropAndRings(dl, origin, pMax, center, width, height, pxPerGrid) {
  const ringCol = colorToU32(PALETTE.border[0], PALETTE.border[1], PALETTE.border[2], 0.32);
  const ringLblCol = colorToU32(PALETTE.textMuted[0], PALETTE.textMuted[1], PALETTE.textMuted[2], 0.72);
  for (const rGrid of [50, 100, 150]) {
    const rPx = rGrid * pxPerGrid;
    if (rPx >= 14 && rPx <= Math.max(width, height)) {
      dl.addCircle(center, rPx, ringCol, 32, 1.0);
      dl.addText(rawDrawText(`${rGrid}u`), { x: center.x + 3, y: center.y - rPx + 1 }, ringLblCol);
    }
  }
  dl.addLine({ x: origin.x + 6, y: center.y }, { x: pMax.x - 6, y: center.y }, ringCol, 1.0);
  dl.addLine({ x: center.x, y: origin.y + 6 }, { x: center.x, y: pMax.y - 6 }, ringCol, 1.0);
}

const _radarPtScratch = { x: 0, y: 0 };
const _radarBoxMin = { x: 0, y: 0 };
const _radarBoxMax = { x: 0, y: 0 };

function drawRadarVisitedTrail(dl, px, py, maxGridR, pxPerGrid, toRadar) {
  if (!visitedTrail || visitedTrail.size === 0) return 0;
  const cellCol = colorToU32(PALETTE.cyan[0], PALETTE.cyan[1], PALETTE.cyan[2], 0.16);
  const cellHalf = Math.max(2.0, 8 * pxPerGrid);
  let drawnTrail = 0;
  for (const key of visitedTrail.keys()) {
    if (drawnTrail >= 600) break;
    const cx = Math.round(key / 4096);
    const cy = key - cx * 4096;
    const gx = cx * 16 + 8;
    const gy = cy * 16 + 8;
    if (Math.abs(gx - px) > maxGridR || Math.abs(gy - py) > maxGridR) continue;
    const pt = toRadar(gx, gy, _radarPtScratch);
    _radarBoxMin.x = pt.x - cellHalf;
    _radarBoxMin.y = pt.y - cellHalf;
    _radarBoxMax.x = pt.x + cellHalf;
    _radarBoxMax.y = pt.y + cellHalf;
    dl.addRectFilled(_radarBoxMin, _radarBoxMax, cellCol, 1);
    drawnTrail++;
  }
  return drawnTrail;
}

function drawRadarRouteAndGoal(dl, vpRect, center, nowSec, toRadar) {
  if (!Array.isArray(S.currentPath) || S.currentPath.length === 0) return 0;
  const startIdx = Math.max(0, Math.min(S.pathIndex || 0, S.currentPath.length - 1));
  const pts = [center];
  for (let i = startIdx; i < S.currentPath.length && pts.length < 96; i++) {
    const node = S.currentPath[i];
    if (!node || !Number.isFinite(node.x) || !Number.isFinite(node.y)) continue;
    pts.push(toRadar(node.x, node.y));
  }
  if (pts.length < 2) return 0;

  const colRoute = colorToU32(PALETTE.goldBright[0], PALETTE.goldBright[1], PALETTE.goldBright[2], 0.92);
  drawDashedPolylineAA(dl, pts, colRoute, 2.0, 8, 5, nowSec * 28, false);
  const phase = (nowSec * 1.1) % 1;
  for (let k = 0; k < pts.length - 1; k++) {
    drawChevrons(dl, pts[k], pts[k + 1], colRoute, 4.5, 26, phase, 1.6);
  }

  const lastPt = pts[pts.length - 1];
  if (isPointInsideRect(lastPt, vpRect, 12)) {
    drawVectorIcon(dl, 'star', lastPt, 7, colRoute);
    dl.addText(rawDrawText('GOAL'), { x: lastPt.x + 9, y: lastPt.y - 6 }, colRoute);
  } else {
    drawEdgePointer(dl, center, lastPt, vpRect, colRoute, { margin: 14, size: 8, icon: 'star', label: 'GOAL' });
  }
  return pts.length;
}

const RADAR_NON_OBJECTIVE_TYPES = new Set(['Monster', 'MonsterFriendly', 'NPC', 'Npc', 'Player', 'Item', 'WorldItem']);
const RADAR_DECORATIVE_PORTAL_RX =
  /portal[\s_-]*(?:effect|platform|blocker|marker|pedestal|beam|ring)|mapdeviceportalfx/i;

function classifyObjectiveIcon(entity) {
  if (!entity || entity.isTargetable === false || entity.isDead === true || entity.isAlive === false) return null;
  if (RADAR_NON_OBJECTIVE_TYPES.has(String(entity.entityType || ''))) return null;
  const p = String(entity?.baseEntityPath || entity?.path || entity?.name || '').toLowerCase();
  const rn = String(entity?.renderName || '');
  if (p.includes('portal') || p.includes('transition')) {
    if (RADAR_DECORATIVE_PORTAL_RX.test(p) || (rn && RADAR_DECORATIVE_PORTAL_RX.test(rn))) return null;
    if (p.includes('/effects/') && !/(?:^|[/\\])town_portals[/\\]/.test(p)) return null;
    return { icon: 'portal', label: 'PORTAL', col: PALETTE.cyan };
  }
  if (p.includes('ritual')) return { icon: 'ritual', label: 'RITUAL', col: PALETTE.crimson };
  if (p.includes('breach')) return { icon: 'breach', label: 'BREACH', col: PALETTE.violet };
  if (p.includes('shrine')) return { icon: 'shrine', label: 'SHRINE', col: PALETTE.gold };
  if (p.includes('expedition') || p.includes('detonator'))
    return { icon: 'expedition', label: 'EXP', col: PALETTE.amber };
  if (p.includes('incursion') || p.includes('vaaltemple')) return { icon: 'temple', label: 'VAAL', col: PALETTE.cyan };
  if (p.includes('abyss')) return { icon: 'abyss', label: 'ABYSS', col: PALETTE.emerald };
  return null;
}

let _radarScanAt = 0;
let _radarScanArea = -1;
let _radarObjectivesCache = [];
let _radarMonstersCache = [];

function getRadarEntitiesThrottled(maxGridR, isPreviewOff) {
  if (isPreviewOff) return { objectives: [], monsters: [] };
  const now = Date.now();
  const areaGen = typeof POE2Cache.getAreaChangeCount === 'function' ? POE2Cache.getAreaChangeCount() : 0;
  if (_radarScanArea === areaGen && now >= _radarScanAt && now - _radarScanAt < 120) {
    return { objectives: _radarObjectivesCache, monsters: _radarMonstersCache };
  }
  _radarScanAt = now;
  _radarScanArea = areaGen;
  _radarObjectivesCache =
    typeof POE2Cache.getSharedEntities === 'function'
      ? POE2Cache.getSharedEntities() || []
      : typeof POE2Cache.getEntities === 'function'
        ? POE2Cache.getEntities({ maxDistance: 240, lightweight: true }) || []
        : [];
  const quantizedR = maxGridR <= 150 ? 150 : 300;
  _radarMonstersCache = POE2Cache.getHostileMonsters
    ? POE2Cache.getHostileMonsters(quantizedR) || []
    : POE2Cache.getMonsters
      ? POE2Cache.getMonsters(quantizedR) || []
      : [];
  return { objectives: _radarObjectivesCache, monsters: _radarMonstersCache };
}

function resetMapperUiArea() {
  _prevBossFound = false;
  _templeGrid = null;
  _templeLastHover = null;
  _templePlanCache.rev = -1;
  _templePlanCache.gridRef = null;
  _templePlanCache.handRef = null;
  _templePlanCache.power = null;
  _templePlanCache.pathRes = null;
  _templePlanCache.bestMove = null;
  _radarScanAt = 0;
  _radarScanArea = -1;
  _radarObjectivesCache = [];
  _radarMonstersCache = [];
}

if (POE2Cache && typeof POE2Cache.onAreaChange === 'function') {
  POE2Cache.onAreaChange(() => {
    resetMapperUiArea();
  });
}

function resetMapperUiSession() {
  _hotkeyBindState.listening = false;
  _prevToastState = '';
  _prevBossFound = false;
  _prevWaystoneVetoKey = '';
  _lastToastAtByKind.clear();
  _templeGrid = null;
  _templeLastHover = null;
  _templePlanCache.rev = -1;
  _templePlanCache.gridRef = null;
  _templePlanCache.handRef = null;
  _templePlanCache.power = null;
  _templePlanCache.pathRes = null;
  _templePlanCache.bestMove = null;
  _radarScanAt = 0;
  _radarScanArea = -1;
  _radarObjectivesCache = [];
  _radarMonstersCache = [];
  S.uiAtlasCache = null;
  S.currentPlayerName = null;
  S.settingsLoaded = false;
}

if (typeof onSessionReset === 'function') {
  onSessionReset(() => {
    resetMapperUiSession();
  });
}

function drawRadarBossTargetObjectives(dl, vpRect, center, toRadar, entities) {
  let count = 0;
  let arena;
  try {
    arena = getBossArenaCentroid();
  } catch (_) {
    arena = null;
  }

  const bossX = S.bossFound && Number.isFinite(S.bossGridX) ? S.bossGridX : (arena?.gx ?? null);
  const bossY = S.bossFound && Number.isFinite(S.bossGridY) ? S.bossGridY : (arena?.gy ?? null);
  if (bossX !== null && bossY !== null) {
    const bp = toRadar(bossX, bossY);
    const colBoss = colorToU32(PALETTE.crimson[0], PALETTE.crimson[1], PALETTE.crimson[2], 0.96);
    const lbl = S.bossFound ? 'BOSS' : 'ARENA';
    if (isPointInsideRect(bp, vpRect, 12)) {
      drawVectorIcon(dl, 'boss', bp, 7.5, colBoss);
      dl.addText(rawDrawText(lbl), { x: bp.x + 9, y: bp.y - 6 }, colBoss);
    } else {
      drawEdgePointer(dl, center, bp, vpRect, colBoss, { margin: 14, size: 9, icon: 'boss', label: lbl });
    }
    count++;
  }

  const hasActiveTarget = Boolean(
    (S.currentPath.length > 0 || S.targetName) &&
    Number.isFinite(S.targetGridX) &&
    Number.isFinite(S.targetGridY) &&
    (S.targetGridX !== 0 || S.targetGridY !== 0)
  );
  if (hasActiveTarget) {
    const sameAsBoss = bossX !== null && Math.hypot(S.targetGridX - bossX, S.targetGridY - bossY) < 6;
    if (!sameAsBoss) {
      const tp = toRadar(S.targetGridX, S.targetGridY);
      const colTgt = colorToU32(PALETTE.cyan[0], PALETTE.cyan[1], PALETTE.cyan[2], 0.95);
      if (isPointInsideRect(tp, vpRect, 12)) {
        drawVectorIcon(dl, 'waystone', tp, 6.5, colTgt);
        dl.addText(rawDrawText('TGT'), { x: tp.x + 8, y: tp.y - 6 }, colTgt);
      } else {
        drawEdgePointer(dl, center, tp, vpRect, colTgt, { margin: 14, size: 7.5, icon: 'waystone', label: 'TGT' });
      }
      count++;
    }
  }

  const list = Array.isArray(entities) ? entities : [];
  let drawnObj = 0;
  for (let i = 0; i < list.length && drawnObj < 8; i++) {
    const e = list[i];
    if (!e || e.isLocalPlayer || !Number.isFinite(e.gridX) || !Number.isFinite(e.gridY)) continue;
    const meta = classifyObjectiveIcon(e);
    if (!meta) continue;
    const ep = toRadar(e.gridX, e.gridY);
    const colU32 = colorToU32(meta.col[0], meta.col[1], meta.col[2], 0.92);
    if (isPointInsideRect(ep, vpRect, 10)) {
      drawVectorIcon(dl, meta.icon, ep, 6.2, colU32);
    } else if (drawnObj < 4) {
      drawEdgePointer(dl, center, ep, vpRect, colU32, { margin: 14, size: 7, icon: meta.icon, label: meta.label });
    }
    drawnObj++;
    count++;
  }
  return count;
}

function drawRadarMonstersAndPlayer(dl, origin, pMax, vpRect, center, px, py, zoom, toRadar, monstersList) {
  let count = 0;
  const monsters = Array.isArray(monstersList) ? monstersList : [];
  const colRare = colorToU32(PALETTE.amber[0], PALETTE.amber[1], PALETTE.amber[2], 0.92);
  const colUnique = colorToU32(PALETTE.crimson[0], PALETTE.crimson[1], PALETTE.crimson[2], 0.98);
  const colNormal = colorToU32(PALETTE.crimson[0], PALETTE.crimson[1], PALETTE.crimson[2], 0.45);
  for (let i = 0; i < Math.min(monsters.length, 80); i++) {
    const m = monsters[i];
    if (
      !m ||
      m.isAlive === false ||
      m.isDead === true ||
      (Number(m.healthMax) > 0 && Number(m.healthCurrent ?? 1) <= 0) ||
      m.entityType === 'MonsterFriendly' ||
      m.entitySubtype === 'MonsterFriendly' ||
      m.isHostile === false ||
      m.reaction === 1 ||
      m.isFriendly === true ||
      m.isAllied === true ||
      m.isMine === true ||
      !Number.isFinite(m.gridX) ||
      !Number.isFinite(m.gridY)
    ) {
      continue;
    }
    const mp = toRadar(m.gridX, m.gridY, _radarPtScratch);
    if (!isPointInsideRect(mp, vpRect, 8)) continue;
    const rar = Number(m.rarity || 0);
    if (rar >= 3) {
      drawVectorIcon(dl, 'boss', mp, 5.5, colUnique);
    } else if (rar === 2) {
      dl.addCircleFilled(mp, 3.6, colRare, 10);
    } else {
      dl.addCircleFilled(mp, 2.0, colNormal, 6);
    }
    count++;
  }

  let headingRad = -Math.PI * 0.5;
  if (Array.isArray(S.currentPath) && S.currentPath.length > 0) {
    const nxt = S.currentPath[Math.min(S.pathIndex || 0, S.currentPath.length - 1)];
    if (nxt && Number.isFinite(nxt.x) && Number.isFinite(nxt.y)) {
      const dx = nxt.x - px;
      const dy = -(nxt.y - py);
      if (Math.hypot(dx, dy) > 1) headingRad = Math.atan2(dy, dx);
    }
  }
  const ca = Math.cos(headingRad);
  const sa = Math.sin(headingRad);
  const tip = { x: center.x + ca * 8, y: center.y + sa * 8 };
  const left = { x: center.x - ca * 5 - sa * 5, y: center.y - sa * 5 + ca * 5 };
  const right = { x: center.x - ca * 5 + sa * 5, y: center.y - sa * 5 - ca * 5 };
  const colPlayer = colorToU32(PALETTE.emerald[0], PALETTE.emerald[1], PALETTE.emerald[2], 1.0);
  if (typeof dl.addTriangleFilled === 'function') {
    dl.addTriangleFilled(tip, left, right, colPlayer);
  } else {
    dl.addCircleFilled(center, 5, colPlayer, 12);
  }
  dl.addText(
    rawDrawText(`(${Math.round(px)}, ${Math.round(py)}) | ${zoom.toFixed(1)}x`),
    { x: origin.x + 8, y: pMax.y - 17 },
    colorToU32(PALETTE.textSecondary[0], PALETTE.textSecondary[1], PALETTE.textSecondary[2], 0.9)
  );
  return count;
}

export function drawTacticalRadarCanvas(opts = {}) {
  if (typeof ImGui === 'undefined' || !ImGui) return { drawnPoints: 0 };
  const dl = typeof ImGui.getWindowDrawList === 'function' ? ImGui.getWindowDrawList() : null;
  if (!dl || typeof ImGui.getCursorScreenPos !== 'function') return { drawnPoints: 0 };

  const effW = getEffectiveAvailWidth(ImGui, 460);
  const width = Math.max(200, Number(opts.width) || effW || 460);
  const height = Math.max(160, Number(opts.height) || 220);
  const origin = ImGui.getCursorScreenPos();
  const pMax = { x: origin.x + width, y: origin.y + height };
  const center = { x: origin.x + width * 0.5, y: origin.y + height * 0.5 };
  const vpRect = { minX: origin.x, minY: origin.y, maxX: pMax.x, maxY: pMax.y };

  safeInvisibleButton(ImGui, opts.id || '##mapper_tactical_radar', width, height);

  const nowSec = typeof ImGui.getTime === 'function' ? ImGui.getTime() : Date.now() * 0.001;
  const zoom = Math.max(0.4, Math.min(3.0, Number(opts.zoom ?? _radarZoom) || 1.0));
  const pxPerGrid = 0.65 * zoom;
  const maxGridR = Math.max(width, height) / (2 * pxPerGrid) + 24;

  dl.addRectFilled(origin, pMax, colorToU32(PALETTE.bgWell[0], PALETTE.bgWell[1], PALETTE.bgWell[2], 0.95), 6);
  if (typeof dl.addRect === 'function') {
    dl.addRect(origin, pMax, colorToU32(PALETTE.cyan[0], PALETTE.cyan[1], PALETTE.cyan[2], 0.45), 6, 0, 1.2);
  }
  const hasClip = typeof dl.pushClipRect === 'function' && typeof dl.popClipRect === 'function';
  if (hasClip) dl.pushClipRect(origin, pMax, true);

  let drawnPoints = 0;
  try {
    const rawApi = typeof POE2Cache.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() : poe2;
    const areaInfo = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
    const inGameSafe =
      !POE2Cache.inLoadingTransition &&
      (!rawApi || isInGameMemorySafe(rawApi)) &&
      (!areaInfo || areaInfo.isLoaded !== false);

    drawRadarBackdropAndRings(dl, origin, pMax, center, width, height, pxPerGrid);
    if (inGameSafe) {
      const player = POE2Cache.getLocalPlayer ? POE2Cache.getLocalPlayer() : null;
      const px = Number.isFinite(player?.gridX) ? player.gridX : Number.isFinite(S.targetGridX) ? S.targetGridX : 0;
      const py = Number.isFinite(player?.gridY) ? player.gridY : Number.isFinite(S.targetGridY) ? S.targetGridY : 0;
      const toRadar = (gx, gy, out = null) => {
        const x = center.x + (gx - px) * pxPerGrid;
        const y = center.y - (gy - py) * pxPerGrid;
        if (out) {
          out.x = x;
          out.y = y;
          return out;
        }
        return { x, y };
      };

      const isPreviewOff = isEmbeddedWindowMode() && hasSuiteModule('mapper') && !isSuiteModuleEnabled('mapper');
      const radarEnts = getRadarEntitiesThrottled(maxGridR, isPreviewOff);
      drawnPoints += drawRadarVisitedTrail(dl, px, py, maxGridR, pxPerGrid, toRadar);
      drawnPoints += drawRadarRouteAndGoal(dl, vpRect, center, nowSec, toRadar);
      drawnPoints += drawRadarBossTargetObjectives(dl, vpRect, center, toRadar, radarEnts.objectives);
      drawnPoints += drawRadarMonstersAndPlayer(
        dl,
        origin,
        pMax,
        vpRect,
        center,
        px,
        py,
        zoom,
        toRadar,
        radarEnts.monsters
      );
    }
  } finally {
    if (hasClip) dl.popClipRect();
  }

  return { drawnPoints };
}

function handleTempleGridHoverAndClicks(grid, gridOrigin, cellSize, isHovered, selectedCard, pathRes) {
  let hovX = -1;
  let hovY = -1;
  if (isHovered && typeof ImGui.getMousePos === 'function') {
    const mp = ImGui.getMousePos();
    if (mp && Number.isFinite(mp.x) && Number.isFinite(mp.y)) {
      const gx = Math.floor((mp.x - gridOrigin.x) / cellSize);
      const gy = Math.floor((mp.y - gridOrigin.y) / cellSize);
      if (gx >= 0 && gx < TEMPLE_GRID_SIZE && gy >= 0 && gy < TEMPLE_GRID_SIZE) {
        hovX = gx;
        hovY = gy;
        _templeLastHover = { x: gx, y: gy };
      }
    }
  }
  if (hovX < 0 || hovY < 0) return { hovX, hovY };

  const isFixed =
    (hovX === TEMPLE_START.x && hovY === TEMPLE_START.y) || (hovX === TEMPLE_ATZIRI.x && hovY === TEMPLE_ATZIRI.y);
  const lmb = typeof ImGui.isMouseClicked === 'function' ? Boolean(ImGui.isMouseClicked(MOUSE_BTN.LEFT)) : false;
  const rmb = typeof ImGui.isMouseClicked === 'function' ? Boolean(ImGui.isMouseClicked(MOUSE_BTN.RIGHT)) : false;

  if (lmb && !isFixed) {
    const existing = grid[hovY][hovX];
    if (!existing) {
      if (canPlaceTempleRoom(grid, hovX, hovY, selectedCard, pathRes.reachableSet)) {
        grid[hovY][hovX] = { type: _templeSelectedType, tier: _templeSelectedTier, doors: 15 };
        bumpTemplePlanRev();
      } else {
        emitRateLimitedToast(
          'temple_invalid',
          'Placement Blocked',
          'Must attach to Foyer component and respect room chain/adjacency rules',
          'warn',
          2.5
        );
      }
    } else {
      existing.tier = (Number(existing.tier || 1) % 3) + 1;
      bumpTemplePlanRev();
    }
  } else if (rmb && !isFixed && grid[hovY][hovX]) {
    grid[hovY][hovX] = null;
    bumpTemplePlanRev();
  }
  return { hovX, hovY };
}

function drawTempleCellsAndPath(dl, grid, gridOrigin, cellSize, power, pathRes, bestMove, selectedCard, hover, anim) {
  const cellCenter = (x, y) => ({
    x: gridOrigin.x + (x + 0.5) * cellSize,
    y: gridOrigin.y + (y + 0.5) * cellSize,
  });

  if (typeof dl.addCircle === 'function') {
    for (let gIdx = 0; gIdx < power.generators.length; gIdx++) {
      const gen = power.generators[gIdx];
      const gc = cellCenter(gen.x, gen.y);
      for (let hop = 1; hop <= gen.maxHops; hop++) {
        const alpha = Math.max(0.1, 0.36 - hop * 0.055);
        dl.addCircle(
          gc,
          hop * cellSize * 0.88,
          colorToU32(PALETTE.cyan[0], PALETTE.cyan[1], PALETTE.cyan[2], alpha),
          32,
          hop === gen.maxHops ? 1.5 : 1.0
        );
      }
    }
  }

  const colEmptyBg = colorToU32(PALETTE.bgPanel[0], PALETTE.bgPanel[1], PALETTE.bgPanel[2], 0.65);
  const colEmptyBorder = colorToU32(PALETTE.border[0], PALETTE.border[1], PALETTE.border[2], 0.28);
  const colValidFill = colorToU32(PALETTE.emerald[0], PALETTE.emerald[1], PALETTE.emerald[2], 0.14);
  const colValidBorder = colorToU32(PALETTE.emerald[0], PALETTE.emerald[1], PALETTE.emerald[2], 0.58);
  const colPowerBorder = colorToU32(PALETTE.cyan[0], PALETTE.cyan[1], PALETTE.cyan[2], 0.92);
  const colBestBorder = colorToU32(
    PALETTE.goldBright[0],
    PALETTE.goldBright[1],
    PALETTE.goldBright[2],
    0.55 + anim.pulse * 0.45
  );
  const colHover = colorToU32(PALETTE.textPrimary[0], PALETTE.textPrimary[1], PALETTE.textPrimary[2], 0.88);
  const colTextDark = colorToU32(PALETTE.textPrimary[0], PALETTE.textPrimary[1], PALETTE.textPrimary[2], 0.96);
  const colTextMuted = colorToU32(PALETTE.textMuted[0], PALETTE.textMuted[1], PALETTE.textMuted[2], 0.82);
  const p0 = { x: 0, y: 0 };
  const p1 = { x: 0, y: 0 };
  const setP0 = (ax, ay) => {
    p0.x = ax;
    p0.y = ay;
    return p0;
  };
  const setP1 = (ax, ay) => {
    p1.x = ax;
    p1.y = ay;
    return p1;
  };

  for (let y = 0; y < TEMPLE_GRID_SIZE; y++) {
    for (let x = 0; x < TEMPLE_GRID_SIZE; x++) {
      const x0 = gridOrigin.x + x * cellSize + 1.5;
      const y0 = gridOrigin.y + y * cellSize + 1.5;
      const x1 = gridOrigin.x + (x + 1) * cellSize - 1.5;
      const y1 = gridOrigin.y + (y + 1) * cellSize - 1.5;
      const cell = grid[y]?.[x] || null;
      const k = `${x},${y}`;
      const isPowered = power.powered.has(k);
      const isBest = Boolean(bestMove && bestMove.x === x && bestMove.y === y);
      const isValidSlot = !cell && canPlaceTempleRoom(grid, x, y, selectedCard, pathRes.reachableSet);

      if (cell) {
        const baseCol = getTempleCategoryColor(cell.type);
        const def = TEMPLE_ROOM_DEFS[String(cell.type || '').toLowerCase()] || {};
        dl.addRectFilled(
          setP0(x0, y0),
          setP1(x1, y1),
          colorToU32(baseCol[0], baseCol[1], baseCol[2], isPowered ? 0.4 : 0.26),
          3
        );
        if (typeof dl.addRect === 'function') {
          dl.addRect(
            setP0(x0, y0),
            setP1(x1, y1),
            isPowered ? colPowerBorder : colorToU32(baseCol[0], baseCol[1], baseCol[2], 0.82),
            3,
            0,
            isPowered ? 1.8 : 1.2
          );
        }
        const shortLbl =
          def.shortLabel ||
          String(cell.type || '?')
            .slice(0, 3)
            .toUpperCase();
        dl.addText(rawDrawText(shortLbl), setP0(x0 + 3, y0 + 2), colTextDark);
        const tierNum = Math.max(1, Math.min(3, Number(cell.tier || 1)));
        const hopDist = power.powerDist.get(k);
        dl.addText(
          rawDrawText(hopDist !== undefined ? `T${tierNum}P${hopDist}` : `T${tierNum}`),
          setP0(x0 + 2, y1 - 12),
          isPowered ? colPowerBorder : colTextMuted
        );
      } else {
        dl.addRectFilled(setP0(x0, y0), setP1(x1, y1), isValidSlot ? colValidFill : colEmptyBg, 3);
        if (typeof dl.addRect === 'function') {
          dl.addRect(
            setP0(x0, y0),
            setP1(x1, y1),
            isValidSlot ? colValidBorder : colEmptyBorder,
            3,
            0,
            isValidSlot ? 1.3 : 1.0
          );
        }
        if (isValidSlot && !isBest) {
          dl.addText(rawDrawText('+'), setP0(x0 + cellSize * 0.36, y0 + cellSize * 0.22), colValidBorder);
        }
      }

      if (isBest && typeof dl.addRect === 'function') {
        dl.addRectFilled(
          setP0(x0, y0),
          setP1(x1, y1),
          colorToU32(PALETTE.gold[0], PALETTE.gold[1], PALETTE.gold[2], 0.16 + anim.pulse * 0.16),
          3
        );
        dl.addRect(setP0(x0 - 0.5, y0 - 0.5), setP1(x1 + 0.5, y1 + 0.5), colBestBorder, 3, 0, 2.2);
        dl.addText(rawDrawText('BEST'), setP0(x0 + 2, y0 + 7), colBestBorder);
      }
      if (hover.hovX === x && hover.hovY === y && typeof dl.addRect === 'function') {
        dl.addRect(setP0(x0, y0), setP1(x1, y1), colHover, 3, 0, 1.8);
      }
    }
  }

  if (pathRes.reachable && pathRes.path.length >= 2) {
    const pathPts = [];
    for (let i = 0; i < pathRes.path.length; i++) {
      pathPts.push(cellCenter(pathRes.path[i].x, pathRes.path[i].y));
    }
    const colAtziriPath = colorToU32(PALETTE.goldBright[0], PALETTE.goldBright[1], PALETTE.goldBright[2], 0.96);
    drawDashedPolylineAA(dl, pathPts, colAtziriPath, 2.4, 7, 4, anim.nowSec * 24, false);
    const phase = (anim.nowSec * 1.0) % 1;
    for (let k = 0; k < pathPts.length - 1; k++) {
      drawChevrons(dl, pathPts[k], pathPts[k + 1], colAtziriPath, 4.5, 22, phase, 1.8);
    }
  }
}

function drawTempleCanvasColumn(dl, grid, power, pathRes, bestMove, selectedCard, opts, anim) {
  const pad = 12;
  const availW = getEffectiveAvailWidth(ImGui, 340);
  const maxFitCell = Math.max(20, Math.floor((availW - pad * 2) / TEMPLE_GRID_SIZE));
  const desiredCell = Math.max(20, Math.min(36, Number(opts.cellSize) || 32));
  const cellSize = Math.min(desiredCell, maxFitCell);
  const gridPx = cellSize * TEMPLE_GRID_SIZE;
  const canvasW = gridPx + pad * 2;
  const canvasH = gridPx + pad * 2;

  if (dl && typeof ImGui.getCursorScreenPos === 'function') {
    const origin = ImGui.getCursorScreenPos();
    const pMax = { x: origin.x + canvasW, y: origin.y + canvasH };
    const gridOrigin = { x: origin.x + pad, y: origin.y + pad };

    safeInvisibleButton(ImGui, opts.id || '##vaal_temple_grid_canvas', canvasW, canvasH);

    const isHovered = typeof ImGui.isItemHovered === 'function' ? Boolean(ImGui.isItemHovered()) : false;
    const hover = handleTempleGridHoverAndClicks(grid, gridOrigin, cellSize, isHovered, selectedCard, pathRes);

    dl.addRectFilled(origin, pMax, colorToU32(PALETTE.bgWell[0], PALETTE.bgWell[1], PALETTE.bgWell[2], 0.96), 6);
    if (typeof dl.addRect === 'function') {
      dl.addRect(origin, pMax, colorToU32(PALETTE.goldDim[0], PALETTE.goldDim[1], PALETTE.goldDim[2], 0.72), 6, 0, 1.3);
    }

    const hasClip = typeof dl.pushClipRect === 'function' && typeof dl.popClipRect === 'function';
    if (hasClip) dl.pushClipRect(origin, pMax, true);
    try {
      drawTempleCellsAndPath(dl, grid, gridOrigin, cellSize, power, pathRes, bestMove, selectedCard, hover, anim);
    } finally {
      if (hasClip) dl.popClipRect();
    }

    if (hover.hovX >= 0 && hover.hovY >= 0 && typeof ImGui.setTooltip === 'function') {
      const cell = grid[hover.hovY][hover.hovX];
      const hop = power.powerDist.get(`${hover.hovX},${hover.hovY}`);
      if (cell) {
        const def = TEMPLE_ROOM_DEFS[String(cell.type || '').toLowerCase()];
        const pwrText =
          hop !== undefined ? `Powered (hop ${hop})` : def?.needsPower ? 'UNPOWERED (needs Dynamo)' : 'No power needed';
        ImGui.setTooltip(
          escImGui(
            `${def?.label || cell.type} T${cell.tier || 1} (${hover.hovX},${hover.hovY})\n${pwrText}\nLMB: Upgrade | RMB: Remove`
          )
        );
      } else {
        const valid = canPlaceTempleRoom(grid, hover.hovX, hover.hovY, selectedCard, pathRes.reachableSet);
        ImGui.setTooltip(
          escImGui(
            `Empty Slot (${hover.hovX},${hover.hovY}) - ${valid ? 'Valid placement (LMB to place)' : 'Locked (attach to Foyer component)'}`
          )
        );
      }
    }
  }

  uiWrappedText(ImGui, 'LMB: Place / Upgrade Tier | RMB: Clear | Cyan rings = Dynamo hops', PALETTE.textMuted);
}

function drawTempleControlsColumn(grid, hand, bestMove) {
  withCard(ImGui, 'temple_room_card_picker', { title: 'Room Card Brush', tone: 'gold' }, () => {
    const tierIdx = Math.max(0, Math.min(2, _templeSelectedTier - 1));
    const nextTierIdx = segmentedTabs(ImGui, 'temple_tier_sel', ['Tier 1', 'Tier 2', 'Tier 3'], tierIdx, {
      height: 24,
      tone: 'gold',
    });
    if (typeof nextTierIdx === 'number' && nextTierIdx >= 0 && nextTierIdx <= 2) {
      _templeSelectedTier = nextTierIdx + 1;
    }

    ImGui.spacing();
    const roomChips = TEMPLE_PALETTE_ROOMS.map((rKey) => {
      const def = TEMPLE_ROOM_DEFS[rKey];
      return {
        id: rKey,
        label: def?.shortLabel || rKey,
        tone: def?.isGenerator ? 'cyan' : def?.needsPower ? 'gold' : 'emerald',
        tooltip: def?.label || rKey,
      };
    });
    const pick = uiChipGroup(ImGui, 'temple_room_chips', roomChips, _templeSelectedType, {
      multi: false,
      height: 22,
    });
    if (pick.changed && pick.selected) {
      _templeSelectedType = String(pick.selected);
    }

    const selDef = TEMPLE_ROOM_DEFS[_templeSelectedType];
    uiWrappedText(
      ImGui,
      `Selected: ${selDef?.label || _templeSelectedType} T${_templeSelectedTier} (${
        selDef?.needsPower ? 'Needs Power' : selDef?.isGenerator ? 'Generator' : 'Standard'
      })`,
      PALETTE.textSecondary
    );
  });

  ImGui.spacing();

  withCard(ImGui, 'temple_hand_planner', { title: 'Planner Hand & Optimal Move', tone: 'info' }, () => {
    const handSummary = hand
      .map((c, idx) => {
        const d = TEMPLE_ROOM_DEFS[String(c?.type || '').toLowerCase()];
        return `${idx + 1}:${d?.shortLabel || c?.type} T${c?.tier || 1}`;
      })
      .join('  |  ');
    uiWrappedText(ImGui, `Hand: ${handSummary}`, PALETTE.textPrimary);

    if (bestMove) {
      const bDef = TEMPLE_ROOM_DEFS[String(bestMove.card?.type || '').toLowerCase()];
      uiWrappedText(
        ImGui,
        `Best: ${bDef?.label || bestMove.card?.type} T${bestMove.card?.tier || 1} -> (${bestMove.x}, ${bestMove.y})`,
        PALETTE.goldBright
      );
      uiWrappedText(ImGui, `Score ${bestMove.score} | ${bestMove.reason || 'Optimal EV'}`, PALETTE.emerald);
    } else {
      uiWrappedText(ImGui, 'No valid placement available for current hand.', PALETTE.textMuted);
    }

    const ctrlAvailW = getEffectiveAvailWidth(ImGui, 340);
    const pairInline = ctrlAvailW >= 340;
    if (
      bestMove &&
      uiButton(ImGui, 'Apply Best Move##temple_apply_best', {
        variant: 'primary',
        tone: 'gold',
        icon: 'temple',
        height: 24,
      })
    ) {
      const card = bestMove.card;
      grid[bestMove.y][bestMove.x] = {
        type: String(card.type || 'path').toLowerCase(),
        tier: Math.max(1, Math.min(3, Number(card.tier || 1))),
        doors: Number.isInteger(card.doors) ? card.doors : 15,
      };
      bumpTemplePlanRev();
      emitRateLimitedToast(
        'temple_apply',
        'Vaal Room Placed',
        `${bestMove.card.type} T${bestMove.card.tier || 1} @ (${bestMove.x},${bestMove.y})`,
        'gold',
        2.5
      );
    }
    if (bestMove && pairInline) ImGui.sameLine();
    if (uiButton(ImGui, 'Put in Hand##temple_add_hand', { variant: 'secondary', tone: 'cyan', height: 24 })) {
      _templeHand = [{ type: _templeSelectedType, tier: _templeSelectedTier, doors: 15 }, ..._templeHand.slice(0, 2)];
      bumpTemplePlanRev();
    }

    if (uiButton(ImGui, 'Sample Atziri Spine##temple_preset', { variant: 'secondary', tone: 'gold', height: 24 })) {
      loadSampleTempleLayout();
    }
    if (pairInline) ImGui.sameLine();
    if (
      uiConfirmButton(ImGui, 'Reset 9x9 Grid##temple_reset', {
        confirmLabel: 'Confirm Wipe?',
        variant: 'danger',
        height: 24,
        tooltip: 'Clear all non-fixed rooms on the 9x9 Vaal Temple planner grid',
      })
    ) {
      _templeGrid = createEmptyTempleGrid();
      _templeLastHover = null;
      bumpTemplePlanRev();
    }
    if (_templeLastHover) {
      uiWrappedText(ImGui, `Last hovered cell: (${_templeLastHover.x}, ${_templeLastHover.y})`, PALETTE.textMuted);
    }
  });
}

export function drawVaalTempleStudio(opts = {}) {
  if (typeof ImGui === 'undefined' || !ImGui) return { bestMove: null, atziriReachable: false, poweredCount: 0 };

  const isExternalGrid = Array.isArray(opts.grid) && opts.grid.length === TEMPLE_GRID_SIZE;
  const isExternalHand = Array.isArray(opts.hand) && opts.hand.length > 0;
  const grid = isExternalGrid ? opts.grid : ensureTempleGrid();
  const hand = isExternalHand ? opts.hand : _templeHand;

  let power;
  let pathRes;
  let bestMove;
  if (
    !isExternalGrid &&
    !isExternalHand &&
    _templePlanCache.rev === _templePlanRev &&
    _templePlanCache.gridRef === grid &&
    _templePlanCache.handRef === hand &&
    _templePlanCache.power &&
    _templePlanCache.pathRes
  ) {
    power = _templePlanCache.power;
    pathRes = _templePlanCache.pathRes;
    bestMove = _templePlanCache.bestMove;
  } else {
    power = computeTemplePowerGrid(grid);
    pathRes = findPathToAtziri(grid);
    bestMove = planBestTempleMove(grid, hand);
    if (!isExternalGrid && !isExternalHand) {
      _templePlanCache.rev = _templePlanRev;
      _templePlanCache.gridRef = grid;
      _templePlanCache.handRef = hand;
      _templePlanCache.power = power;
      _templePlanCache.pathRes = pathRes;
      _templePlanCache.bestMove = bestMove;
    }
  }
  S._templeGrid = grid;
  S._templeCards = hand;
  S._templeLastPlan = bestMove;
  const selectedCard = { type: _templeSelectedType, tier: _templeSelectedTier, doors: 15 };

  const bDef = bestMove ? TEMPLE_ROOM_DEFS[String(bestMove.card?.type || '').toLowerCase()] : null;
  uiKpiStrip(ImGui, 'temple_kpi', [
    {
      label: 'Atziri Link',
      value: pathRes.reachable ? `CONNECTED (${pathRes.path.length})` : `DIST ${pathRes.bestDistToGoal}`,
      tone: pathRes.reachable ? 'ok' : 'warn',
      icon: 'temple',
    },
    { label: 'Powered Rooms', value: `${power.powered.size}`, sub: `${power.generators.length} Dyn`, tone: 'cyan' },
    {
      label: 'Best Move',
      value: bestMove ? `${bDef?.shortLabel || bestMove.card?.type} (${bestMove.x},${bestMove.y})` : 'None',
      sub: bestMove ? `EV ${bestMove.score}` : '',
      tone: bestMove ? 'gold' : 'muted',
    },
  ]);

  ImGui.spacing();
  const dl = typeof ImGui.getWindowDrawList === 'function' ? ImGui.getWindowDrawList() : null;
  const nowSec = typeof ImGui.getTime === 'function' ? ImGui.getTime() : Date.now() * 0.001;
  const anim = { nowSec, pulse: 0.55 + 0.45 * Math.sin(nowSec * 4.2) };

  const availStudioW = getEffectiveAvailWidth(ImGui, 640);
  if (isEmbeddedWindowMode() || availStudioW < 640) {
    drawTempleCanvasColumn(dl, grid, power, pathRes, bestMove, selectedCard, opts, anim);
    ImGui.spacing();
    drawTempleControlsColumn(grid, hand, bestMove);
  } else {
    const splitFlags = (ImGui.TableFlags?.SizingStretchProp ?? 24576) | (ImGui.TableFlags?.NoSavedSettings ?? 16);
    const colStretch = ImGui.TableColumnFlags?.WidthStretch ?? 8;
    withTable(ImGui, '##VaalTempleStudioSplit', 2, splitFlags, -1, 0, () => {
      ImGui.tableSetupColumn('Canvas', colStretch, 1.05);
      ImGui.tableSetupColumn('Controls', colStretch, 1.0);
      ImGui.tableNextColumn();
      drawTempleCanvasColumn(dl, grid, power, pathRes, bestMove, selectedCard, opts, anim);
      ImGui.tableNextColumn();
      drawTempleControlsColumn(grid, hand, bestMove);
    });
  }

  return {
    bestMove,
    atziriReachable: pathRes.reachable,
    poweredCount: power.powered.size,
  };
}

function renderStatusSection(now, areaInfo, isAdvanced) {
  const elapsedMs = S.mapStartWallAt ? now - S.mapStartWallAt : 0;
  const buildProf = getSyncedBuildHazardProfile();
  const rawApi = typeof POE2Cache.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() : poe2;
  const canReadObjectives =
    !POE2Cache.inLoadingTransition &&
    (!rawApi || isInGameMemorySafe(rawApi)) &&
    (!areaInfo || areaInfo.isLoaded !== false);
  const objs = canReadObjectives ? readMapObjectiveState(now) : {};
  const objKeys = Object.keys(objs);
  const doneCount = objKeys.filter((k) => objs[k] === 1).length;
  const objFrac = objKeys.length > 0 ? doneCount / objKeys.length : S.bossDead ? 1 : 0;

  const ws = S._lastWaystoneAudit;
  const minRev = Math.max(1, Number(S.settings.minWaystoneRevives ?? 1));
  const revFrac = ws ? Math.min(1, Number(ws.revives || 0) / Math.max(minRev, 6)) : 1.0;
  const dodgeSt = typeof autoDodgeStatus === 'function' ? autoDodgeStatus() : { hazards: 0, lastDecision: 'idle' };

  gradientHeaderBar(ImGui, 'Autonomous Run Command Center', {
    tone: S.settings.enabled ? 'gold' : 'err',
    badge: S.settings.enabled ? 'ACTIVE' : 'PAUSED',
    badgeTone: S.settings.enabled ? 'ok' : 'err',
    subtitle: getAreaDisplayName(areaInfo),
  });

  const kpiItems = [
    {
      label: 'Objectives',
      value: `${doneCount}/${objKeys.length || 1}`,
      ratio: objFrac,
      tone: objFrac >= 1 ? 'ok' : 'gold',
      icon: 'star',
      tooltip: 'Completed map objectives in the current zone',
    },
    {
      label: 'Revive Budget',
      value: ws ? `${ws.revives} left` : 'Ready',
      sub: ws ? `T${ws.tier}` : '',
      ratio: revFrac,
      tone: ws && !ws.safe ? 'err' : 'cyan',
      icon: 'waystone',
      tooltip: 'Remaining Waystone revives & last auditor verdict',
    },
    {
      label: 'Engine State',
      value: String(S.currentState || STATE.IDLE),
      sub: fmtElapsed(elapsedMs),
      tone: 'gold',
      tooltip: 'Current mapper finite-state machine stage and elapsed time',
    },
    {
      label: 'Build / Dodge',
      value: buildProf.label,
      sub: `Haz:${dodgeSt.hazards || 0}`,
      tone: dodgeSt.hazards > 0 ? 'warn' : 'ok',
      icon: 'boss',
      tooltip: `Auto-detected build profile (${buildProf.summaryTags.join(', ')}) & live Auto-Dodge hazards`,
    },
  ];
  uiKpiStrip(ImGui, 'mapper_status_kpi', kpiItems);

  ImGui.spacing();

  uiPresetStrip(ImGui, 'mapper_strategy_strip', MAPPER_STRATEGY_PRESETS, _activePresetId, {
    label: 'Farming Strategy Presets:',
    onSelect: (id) => applyMapperStrategyPreset(id),
  });

  gradientDivider(ImGui, { tone: 'gold', centerGlow: true, spacingY: 5 });

  uiTwoColumn(
    ImGui,
    'mapper_status_cockpit',
    () => {
      withCard(ImGui, 'status_quick_chips', { title: 'Quick Safety Controls', tone: 'cyan' }, () => {
        const safetyState = {
          autoDodgeEnabled: S.settings.autoDodgeEnabled !== false,
          drawDangerZones: Boolean(S.settings.drawDangerZones),
          drawOverlay: S.settings.drawOverlay !== false,
          walkToLootEnabled: S.settings.walkToLootEnabled !== false,
          openChestsEnabled: S.settings.openChestsEnabled !== false,
        };
        const safetyChips = [
          {
            id: 'autoDodgeEnabled',
            label: 'Auto-Dodge',
            tone: 'ok',
            tooltip: 'High-priority reactive dodge & boss hazard evasion',
          },
          {
            id: 'drawDangerZones',
            label: 'Danger Zones',
            tone: 'warn',
            tooltip: 'Render live boss/ground hazard rings in world space',
          },
          {
            id: 'drawOverlay',
            label: 'World Path',
            tone: 'cyan',
            tooltip: 'Draw live A* movement path and target ring in world space',
          },
          {
            id: 'walkToLootEnabled',
            label: 'Loot Walk',
            tone: 'gold',
            tooltip: 'Detour toward Pickit-approved ground loot',
          },
          {
            id: 'openChestsEnabled',
            label: 'Chests',
            tone: 'emerald',
            tooltip: 'Open strongboxes and valuable chests along route',
          },
        ];
        const res = uiChipGroup(ImGui, 'mapper_safety_chips', safetyChips, safetyState, { multi: true });
        if (res.changed && res.toggledId) {
          saveSetting(res.toggledId, Boolean(safetyState[res.toggledId]));
        }
        uiHelpMarker(ImGui, 'Click any safety pill to toggle immediately without right-edge overflow.', {
          tone: 'cyan',
        });
      });

      ImGui.spacing();

      const renderLiveTelemetry = () => {
        const arb = goalArbiter.status ? goalArbiter.status() : {};
        const rows = [
          ['Current Area', `${getAreaDisplayName(areaInfo)} (${areaInfo?.areaId || '?'})`, 'gold'],
          ['Status Message', S.statusMessage || 'Idle', 'info'],
          [
            'Auto-Dodge',
            `${S.settings.autoDodgeEnabled !== false ? 'ON' : 'OFF'} | ${dodgeSt.lastDecision || 'idle'} (${dodgeSt.hazards || 0} haz)`,
            dodgeSt.hazards > 0 ? 'warn' : 'ok',
          ],
          ['Move / Path Owner', `${MB.cur?.owner || 'none'} / ${arb.currentPathOwner || 'none'}`, 'ok'],
        ];
        if (isAdvanced) {
          rows.push(['Sub-Area Stack', `${S.subAreaStack.length}`, S.subAreaStack.length > 0 ? 'warn' : 'muted']);
          rows.push([
            'Boss / Temple',
            `BossDead=${S.bossDead} | TempleCleared=${S.templeCleared}`,
            S.bossDead ? 'ok' : 'muted',
          ]);
        }
        infoCard(ImGui, 'Zone & Context Telemetry', rows, { id: 'mapper_zone_tel', tone: 'info' });

        if (S.currentPath.length > 0) {
          const wp = Math.min(S.pathIndex, S.currentPath.length);
          progressMeter(ImGui, wp / S.currentPath.length, `Route Waypoint ${wp}/${S.currentPath.length}`, 'info');
        }
      };

      const renderObjectives = () => {
        if (objKeys.length > 0) {
          progressMeter(
            ImGui,
            objFrac,
            `${doneCount}/${objKeys.length} Objectives Completed`,
            objFrac >= 1 ? 'ok' : 'gold'
          );
          ImGui.spacing();
          const objChips = objKeys.map((k) => ({
            id: k,
            label: `${k}: ${objs[k] === 1 ? 'DONE' : 'OPEN'}`,
            tone: objs[k] === 1 ? 'ok' : 'warn',
            disabled: true,
          }));
          uiChipGroup(ImGui, 'mapper_obj_pills', objChips, null, { multi: false });
        } else {
          uiEmptyState(ImGui, 'No Active Map Objectives', 'Enter an Atlas map to track bosses and league encounters.', {
            icon: 'waystone',
            height: 78,
          });
        }
      };

      if (isEmbeddedWindowMode()) {
        _cockpitSubTab = segmentedTabs(
          ImGui,
          'mapper_cockpit_seg',
          ['Live Telemetry', `Objectives (${doneCount}/${objKeys.length})`],
          _cockpitSubTab,
          { tone: 'cyan', height: 24 }
        );
        ImGui.spacing();
        if (_cockpitSubTab === 0) renderLiveTelemetry();
        else renderObjectives();
      } else {
        withTabBar(ImGui, '##StatusCockpitTabs', 0, () => {
          withTabItem(ImGui, 'Live Telemetry', null, 0, renderLiveTelemetry);
          withTabItem(ImGui, `Objectives (${doneCount}/${objKeys.length})`, null, 0, renderObjectives);
        });
      }
    },
    () => {
      withCard(
        ImGui,
        'mapper_radar_card',
        {
          title: 'Live Tactical Radar Cockpit',
          subtitle: 'Vector Icons & Off-Canvas Pointers',
          tone: 'cyan',
        },
        () => {
          uiSliderFloat(ImGui, 'Radar Zoom##map_rad_z', _radarZoom, 0.4, 3.0, {
            format: '%.1fx',
            decimals: 1,
            suffix: 'x',
            defaultVal: 1.0,
            compact: true,
            tone: 'cyan',
            onChange: (val) => {
              _radarZoom = val;
            },
          });
          drawTacticalRadarCanvas({ height: 240, zoom: _radarZoom });
          ImGui.textColored(PALETTE.textSecondary, escImGui('Radar Legend:'));
          uiHelpMarker(
            ImGui,
            'Radar centers on your character, draws fog-cleared trail cells, animated A* route, and clamps off-canvas Boss/Target/Objectives onto the border.',
            { sameLine: true, tone: 'cyan' }
          );
          ImGui.textWrapped(escImGui('Boss (Red) | Goal (Gold) | Target (Cyan) | Edge pointers track off-canvas POIs'));
        }
      );
    },
    { ratio: 0.48, minSplitW: 680 }
  );
}

function renderAtlasWaystoneSection(now, isAdvanced) {
  if (!isEmbeddedWindowMode()) {
    gradientHeaderBar(ImGui, 'Atlas Graph & Waystone Risk Auditor', {
      tone: 'gold',
      subtitle: 'Auto-vetoes build-breaking mods using your live Build Profile',
    });
  }

  const sub = segmentedTabs(ImGui, 'mapper_atlas_sub', ['Waystone Auditor', 'Atlas Graph'], _atlasSubTab, {
    height: 26,
    tone: 'gold',
  });
  ImGui.spacing();

  if (sub === 0) {
    const buildProf = getSyncedBuildHazardProfile();
    withCard(ImGui, 'ws_bounds', { title: 'Tier Range & Revive Safeguards', tone: 'gold' }, () => {
      const curMinT = Math.max(1, Math.min(16, Math.round(Number(S.settings.minWaystoneTier ?? 1))));
      const curMaxT = Math.max(curMinT, Math.min(16, Math.round(Number(S.settings.maxWaystoneTier ?? 16))));
      const rngW = Math.max(120, getEffectiveAvailWidth(ImGui, 240) - 24);
      uiRangeSliderInt(ImGui, 'Waystone Tier Bounds (T1-T16)##ws_tier_rng', curMinT, curMaxT, 1, 16, {
        width: rngW,
        tone: 'gold',
        onChange: (lo, hi) => {
          saveSetting('minWaystoneTier', lo);
          saveSetting('maxWaystoneTier', hi);
        },
      });
      uiHelpMarker(ImGui, 'Drag left/right thumbs to constrain acceptable Waystone tiers from inventory or stash.', {
        sameLine: true,
        tone: 'gold',
      });

      sliderIntSetting(
        'Min Revives Budget',
        'minWaystoneRevives',
        0,
        6,
        2,
        'Veto Waystones whose remaining portal revives fall below this floor.'
      );

      gradientDivider(ImGui, { tone: 'cyan', spacingY: 4 });
      ImGui.textColored(PALETTE.textSecondary, escImGui('Shared Build Hazard Profile:'));
      uiHelpMarker(
        ImGui,
        'Shared across Hover Inspector, Mapper Waystone Auditor, Trial of Chaos & Regex Builder so build-breaking mods are auto-vetoed.',
        { sameLine: true, tone: 'cyan' }
      );
      if (isEmbeddedWindowMode()) {
        ImGui.sameLine(0, 8);
        if (
          uiButton(ImGui, 'Edit Profile ->##mapper_edit_haz', {
            variant: 'ghost',
            tone: 'cyan',
            compact: true,
            height: 20,
            tooltip: 'Open Hover Inspector to customize shared Waystone hazard vetoes.',
          })
        ) {
          requestOpenSuiteModule('hover_inspector', { autoEnable: true });
        }
      }
      const tagAvailW = getEffectiveAvailWidth(ImGui, 460);
      let tagRowX = 0;
      for (let i = 0; i < buildProf.summaryTags.length; i++) {
        const tag = buildProf.summaryTags[i];
        const estW = Math.max(44, tag.length * 7.2 + 18);
        if (i > 0 && tagRowX + 6 + estW <= tagAvailW) {
          ImGui.sameLine(0, 6);
          tagRowX += 6 + estW;
        } else {
          tagRowX = estW;
        }
        const tone = tag === 'LowChaosRes' ? 'err' : tag === 'CI' || tag === 'ES' ? 'cyan' : 'gold';
        statusBadge(ImGui, tag, tone);
      }
    });

    ImGui.spacing();

    withAccordion(
      ImGui,
      'ws_adv_acc',
      'Waystone Rarity & Corruption Gates',
      {
        defaultOpen: isAdvanced,
        tone: 'gold',
        badge: S.settings.waystoneRiskAuditEnabled !== false ? 'AUDIT ON' : 'OFF',
      },
      () => {
        toggleSetting('Enable Waystone Risk Audit', 'waystoneRiskAuditEnabled', {
          tone: 'gold',
          help: 'Automatically score and veto build-breaking Waystone modifiers using your synced build profile.',
        });
        toggleSetting('Identified Waystones Only', 'waystoneIdentifiedOnly', { tone: 'info' });
        toggleSetting('Allow Rare Waystones', 'waystoneRarityRare', { tone: 'warn' });
        toggleSetting('Non-Corrupted Waystones Only', 'waystoneNonCorruptedOnly', { tone: 'warn' });
      }
    );

    const ws = S._lastWaystoneAudit;
    if (ws) {
      ImGui.spacing();
      withCard(ImGui, 'ws_last_verdict', { title: 'Last Audited Waystone', tone: ws.safe ? 'ok' : 'err' }, () => {
        statusBadge(ImGui, ws.safe ? `SAFE T${ws.tier}` : `VETOED T${ws.tier}`, ws.safe ? 'ok' : 'err');
        uiWrappedText(ImGui, `Revives: ${ws.revives} | Mods: ${ws.modCount} | Score: ${ws.score}`, PALETTE.textPrimary);
        if (ws.breakers && ws.breakers.length > 0) {
          uiWrappedText(ImGui, `Breakers: ${ws.breakers.join(', ')}`, PALETTE.crimson);
        }
      });
    }
    return;
  }

  withAccordion(ImGui, 'atlas_prefs_acc', 'Node Priority Biases', { defaultOpen: true, tone: 'cyan' }, () => {
    toggleSetting('Prefer Boss Nodes', 'atlasPreferBoss', { tone: 'gold' });
    toggleSetting('Prefer Breach Nodes', 'atlasPreferBreach', { tone: 'info' });
    toggleSetting('Prefer Ritual Nodes', 'atlasPreferRitual', { tone: 'ok' });
    if (isAdvanced) {
      toggleSetting('Prefer Delirium Nodes', 'atlasPreferDelirium', { tone: 'warn' });
      toggleSetting('Prefer Irradiated Nodes', 'atlasPreferIrradiated', { tone: 'gold' });
    }
  });

  ImGui.spacing();
  const atlas = getUiAtlasSummary(now);
  infoCard(
    ImGui,
    'Atlas Cache Snapshot',
    [
      ['Total Nodes', String(atlas.total), 'muted'],
      ['Selectable Uncompleted', String(atlas.reachable), atlas.reachable > 0 ? 'ok' : 'warn'],
    ],
    { id: 'mapper_atlas_snap', tone: 'info' }
  );

  if (
    uiButton(ImGui, 'Refresh Atlas Cache##map_ref_atlas', {
      variant: 'primary',
      tone: 'gold',
      icon: 'citadel',
      tooltip: 'Force re-read of the live Atlas graph cache',
    })
  ) {
    S.uiAtlasCache = null;
    getUiAtlasSummary(now);
  }
}

function renderMechanicsSection(isAdvanced) {
  gradientHeaderBar(ImGui, 'Endgame Mechanics, Live EV & Vaal Temple Studio', {
    tone: 'gold',
    badge: PACKET_CAPS.VERISIUM_CRAFT_ENABLED ? '0x0322 LIVE' : '0x0322 GATED',
    badgeTone: PACKET_CAPS.VERISIUM_CRAFT_ENABLED ? 'ok' : 'warn',
  });

  const sub = segmentedTabs(
    ImGui,
    'mapper_mech_sub',
    ['Core Encounters', 'Vaal Temple 9x9', 'Ritual & Expedition EV'],
    _mechSubTab,
    { height: 26, tone: 'gold' }
  );
  ImGui.spacing();

  if (sub === 0) {
    withAccordion(ImGui, 'mech_core_acc', 'Enabled Map Content', { defaultOpen: true, tone: 'gold' }, () => {
      toggleSetting('Abyss Nodes', 'clearAbyss', { tone: 'ok' });
      toggleSetting('Abyssal Depths', 'abyssalDepthsEnabled', { tone: 'warn' });
      toggleSetting('Lightless Void / Dark Domain', 'lightlessVoidEnabled', { tone: 'gold' });
      toggleSetting('Breach & Breach Hive', 'clearBreach', { tone: 'info' });
      toggleSetting('Ritual Altars & Tribute EV', 'ritualEnabled', { tone: 'gold' });
      toggleSetting('Azmeri Wisp Escort', 'azmeriWispEnabled', { tone: 'ok' });
      toggleSetting('Delirium Mirror', 'deliriumMirrorEnabled', { tone: 'warn' });
      toggleSetting('Incursion Beacons & Temple', 'clearIncursion', { tone: 'info' });
      if (isAdvanced) {
        gradientDivider(ImGui, { tone: 'gold', spacingY: 4 });
        toggleSetting('Verisium Remnants', 'clearVerisiumRemnants', { tone: 'warn' });
        toggleSetting('Clear Rare Monsters', 'clearRares', { tone: 'gold' });
      }
    });
    return;
  }

  if (sub === 1) {
    drawVaalTempleStudio();
    return;
  }

  statusBadge(
    ImGui,
    PACKET_CAPS.VERISIUM_CRAFT_ENABLED ? 'Verisium 0x0322 LIVE' : 'Verisium 0x0322 SAFE-GATED',
    PACKET_CAPS.VERISIUM_CRAFT_ENABLED ? 'ok' : 'warn'
  );
  ImGui.spacing();
  const expPlan = S.exp2LastExplosivePlan;
  const rows = [
    ['Last Ritual Tribute Pool', String(S.ritualLastTribute || 0), 'gold'],
    ['Active Ritual', S.ritualActive ? 'Yes' : 'No', S.ritualActive ? 'ok' : 'muted'],
    ['Active Azmeri Wisp', S.azmeriWispId ? `ID ${S.azmeriWispId}` : 'None', S.azmeriWispId ? 'ok' : 'muted'],
    [
      'Expedition Explosive Plan',
      expPlan && Array.isArray(expPlan.placements)
        ? `${expPlan.placements.length} charges | score=${Math.round(expPlan.totalScore || 0)}`
        : 'No active site',
      expPlan && expPlan.placements?.length ? 'gold' : 'muted',
    ],
  ];
  for (const act of (S.ritualLastActions || []).slice(0, 5)) {
    const evVal = Number.isFinite(act.evChaos) ? act.evChaos : act.ev;
    const evTag = Number.isFinite(evVal) ? ` EV=${Number(evVal).toFixed(1)}c` : '';
    rows.push([String(act.action), `${act.name || 'Item'} (cost=${act.cost}${evTag})`, 'info']);
  }
  infoCard(ImGui, 'Live Mechanic EV Telemetry', rows, { id: 'mapper_mech_ev', tone: 'gold' });
}

function renderNavigationSection(isAdvanced) {
  if (!isEmbeddedWindowMode()) {
    gradientHeaderBar(ImGui, 'Navigation, Auto-Dodge & Boss Combat', {
      tone: 'info',
      subtitle: 'Smart Pathing & Reactive Auto-Dodge',
    });
  }

  withAccordion(ImGui, 'nav_utility_acc', 'Pathfinding & Detour Radii', { defaultOpen: true, tone: 'cyan' }, () => {
    uiWrappedText(
      ImGui,
      'Quick safety toggles (Auto-Dodge, Danger Zones, World Path, Loot Walk, Chests) live on Status & Radar.',
      PALETTE.textMuted
    );
    if (
      uiButton(ImGui, 'Configure Auto-Dodge ->##mapper_jump_dodge', {
        variant: 'secondary',
        tone: 'emerald',
        compact: true,
        height: 22,
        tooltip: 'Jump straight to the unified Auto-Dodge settings inside Combat & Orb Walker.',
      })
    ) {
      requestOpenSuiteModule('entity_actions', { eaTab: 2, autoEnable: true });
    }
    gradientDivider(ImGui, { tone: 'info' });
    sliderIntSetting('Move Interval (ms)', 'moveIntervalMs', 60, 400, 140, 'Cadence of pathfinding movement steps.');
    sliderIntSetting('Loot Walk Radius', 'lootWalkRadius', 40, 260, 160, 'Max grid distance to detour for loot.');
    sliderIntSetting(
      'Openables Walk Radius',
      'openablesWalkRadius',
      40,
      260,
      140,
      'Max grid distance to detour for chests & strongboxes.'
    );
  });

  ImGui.spacing();

  withAccordion(ImGui, 'nav_boss_acc', 'Boss Combat & Dodge Roll', { defaultOpen: true, tone: 'gold' }, () => {
    toggleSetting('Boss Telegraph Dodge Roll', 'bossDodgeRollEnabled', {
      tone: 'gold',
      help: 'Issue directional dodge rolls behind bosses during lethal windup telegraphs.',
    });
    toggleSetting('Kite / Orbit During Boss Fight', 'kiteDuringBossFight', { tone: 'warn' });
    if (isAdvanced) {
      sliderIntSetting('Boss Melee Range', 'bossMeleeRange', 12, 85, 38);
      sliderIntSetting('Boss Dodge Distance', 'bossDodgeRollDistance', 20, 85, 46);
    }
  });
}

function renderHideoutStashSection(isAdvanced) {
  if (!isEmbeddedWindowMode()) {
    gradientHeaderBar(ImGui, 'Hideout Stash, Restock & Precursor Tablets', {
      tone: 'gold',
      subtitle: 'Hideout Restock & Safe Tablet Crafting',
    });
  }

  withAccordion(ImGui, 'ho_ctrl_acc', 'Hideout Automation', { defaultOpen: true, tone: 'gold' }, () => {
    toggleSetting('Auto Hideout Automation', 'hideoutAutoEnabled', { tone: 'gold' });
    toggleSetting('Auto Waypoint to Endgame Hub', 'autoTravelToHideout', { tone: 'cyan' });
    toggleSetting('Auto Activate Waypoints', 'autoActivateWaypoints', { tone: 'cyan' });
    const travelOpts = [
      ['', 'Auto (Endgame Hub)'],
      ['G_Endgame_Town', 'The Ziggurat Refuge (Endgame)'],
      ['G1_town', 'Act 1: Clearfell Encampment'],
      ['G2_town', 'Act 2: The Ardura Caravan'],
      ['G3_town', 'Act 3: Ziggurat Encampment'],
      ['G4_town', 'Act 4: Kingsmarch'],
      ['G5_town', 'Act 5: The Hideaway'],
      ['G6_town', 'Act 6: All That Remains'],
    ];
    const curTargetId = String(S.settings.targetAreaId || '');
    const curTargetPair = travelOpts.find((o) => o[0] === curTargetId);
    const previewLabel = curTargetPair ? curTargetPair[1] : `Custom (${curTargetId})`;
    ImGui.setNextItemWidth(Math.max(160, Math.min(280, getEffectiveAvailWidth(ImGui, 240) - 110)));
    withCombo(ImGui, 'Travel Target##ho_travel_target', previewLabel, 0, () => {
      for (let i = 0; i < travelOpts.length; i++) {
        const [optId, optLabel] = travelOpts[i];
        if (ImGui.selectable(`${optLabel}##ho_trv_${i}`, curTargetId === optId)) {
          saveSetting('targetAreaId', optId);
        }
      }
    });
    toggleSetting('Hideout Healing Well Refill', 'hideoutHealingWell', { tone: 'ok' });
    toggleSetting('Hideout Salvage Bench (0x0085)', 'hideoutSalvageBench', { tone: 'info' });
    toggleSetting('Auto Stash Dump', 'hideoutStashDump', { tone: 'ok' });
    toggleSetting('Place Precursor Tablets', 'enablePrecursors', { tone: 'info' });
    if (isAdvanced) {
      sliderIntSetting('Min Free Inv Slots Before Dump', 'stashDumpFreeThreshold', 4, 48, 18);
    }
  });

  if (isAdvanced) {
    ImGui.spacing();
    withAccordion(
      ImGui,
      'ho_craft_acc',
      'Tablet Crafting & Waystone Restock Guard',
      { defaultOpen: false, tone: 'cyan' },
      () => {
        const rarityCur = Math.max(0, Math.min(2, Number(S.settings.tabletRollTargetRarity ?? 2)));
        uiWrappedText(ImGui, 'Target Tablet Rarity (Transmute -> Aug -> Alch/Regal -> Exalt):', PALETTE.textPrimary);
        const nextRarity = segmentedTabs(ImGui, 'ho_tablet_rarity', ['Normal', 'Magic', 'Rare'], rarityCur, {
          height: 24,
          tone: 'gold',
        });
        if (typeof nextRarity === 'number' && nextRarity !== rarityCur) {
          saveSetting('tabletRollTargetRarity', nextRarity);
        }
        toggleSetting('Exalt 3-Mod Rare Tablets', 'tabletRollUseExalt', { tone: 'gold' });
        toggleSetting('3-to-1 Tablet Reforge Policy', 'autoReforgeTablets3to1', { tone: 'info' });
        gradientDivider(ImGui, { tone: 'info' });
        toggleSetting('Waystone Stash Restock Guard', 'autoRestockWaystones', { tone: 'ok' });
        sliderIntSetting('Min Safe Waystones in Bag', 'waystoneRestockMinCount', 1, 10, 2);
        sliderIntSetting('Target Waystones After Restock', 'waystoneRestockTargetCount', 2, 16, 6);
      }
    );
  }

  ImGui.spacing();

  infoCard(
    ImGui,
    'Device & Tablet State',
    [
      ['Waystone Placed', S.hideoutWaystonePlaced ? 'Yes' : 'No', S.hideoutWaystonePlaced ? 'ok' : 'muted'],
      ['Precursor Tablets Placed', String(S.hideoutPrecursorsPlaced || 0), 'info'],
      ['Suspend Reason', S.hideoutSuspendReason || 'None', S.hideoutSuspendReason ? 'err' : 'ok'],
    ],
    { id: 'mapper_dev_state', tone: S.hideoutSuspendReason ? 'err' : 'info' }
  );

  if (S.hideoutSuspendReason) {
    if (uiButton(ImGui, 'Resume From Suspend##ho_resume', { variant: 'primary', tone: 'emerald' })) {
      resumeHideoutFromSuspend(Date.now());
      emitRateLimitedToast('resume', 'Hideout Resumed', 'Reset cycle latches & checking portals/device', 'info', 3.0);
    }
    if (!isEmbeddedWindowMode() && getEffectiveAvailWidth(ImGui, 460) >= 420) ImGui.sameLine();
  }
  if (
    uiConfirmButton(ImGui, 'Clear Atlas Failure Blacklist##ho_clr_bl', {
      confirmLabel: 'Confirm Clear?',
      variant: 'danger',
      tooltip: 'Clear failed Atlas node blacklist and tablet retry counters',
    })
  ) {
    S.hideoutFailedNodeBlacklist.clear();
    S.hideoutFailedNodeCoords.clear();
    S.hideoutTabletRetryCounts.clear();
    emitRateLimitedToast('bl_clear', 'Blacklist Cleared', 'Atlas node & tablet retry lists reset', 'ok', 3.0);
  }
}

function renderDiagnosticsSection(isAdvanced) {
  if (!isEmbeddedWindowMode()) {
    gradientHeaderBar(ImGui, 'Mapper Diagnostics & Death Log', {
      tone: 'warn',
      subtitle: 'Real-Time Diagnostics',
    });
  }

  const owner = MB.cur?.owner || 'none';
  const arb = goalArbiter.status ? goalArbiter.status() : {};
  const wipe = getLastWipeReport ? getLastWipeReport() : null;
  const dodgeSt = typeof autoDodgeStatus === 'function' ? autoDodgeStatus() : null;
  const wipeText = wipe ? `${wipe.probableKiller || 'Unknown'}${wipe.areaName ? ` (${wipe.areaName})` : ''}` : 'None';

  const diagRows = [
    ['Active Move Owner', `${owner} (prio=${arb.mbPrio ?? '-'})`, 'info'],
    ['Current Path Owner', arb.currentPathOwner || 'none', 'ok'],
    ['Last Death Replay', wipeText, wipe ? 'warn' : 'muted'],
  ];
  if (isAdvanced && dodgeSt) {
    diagRows.push([
      'Auto-Dodge Decision',
      `${dodgeSt.lastDecision || 'idle'} | activeHaz=${dodgeSt.hazards || 0}`,
      dodgeSt.hazards > 0 ? 'warn' : 'muted',
    ]);
  }
  infoCard(ImGui, 'Runtime & Death Snapshot', diagRows, { id: 'mapper_diag_snap', tone: wipe ? 'warn' : 'info' });

  gradientDivider(ImGui, { tone: 'gold' });
  sectionHeader(ImGui, 'Recent Mapper Log');
  const logQueryMV = getPersistentMV(ImGui, 'mapper:logSearch', '');
  uiSearchBox(ImGui, '##mapper_log_search', logQueryMV, 'Filter mapper log & audit entries...');
  const qLow = String(logQueryMV.value || '')
    .trim()
    .toLowerCase();
  const logs = S.debugLog.filter((l) => !qLow || String(l).toLowerCase().includes(qLow)).slice(-14);
  if (logs.length === 0) {
    uiEmptyState(ImGui, 'No Matching Log Entries', 'Mapper runtime events will appear here during runs.', {
      icon: 'star',
      height: 76,
    });
  } else {
    for (const line of logs) {
      uiWrappedText(ImGui, line);
    }
  }

  if (isAdvanced) {
    const auditLines = (getAuditLines ? getAuditLines() : [])
      .filter((l) => !qLow || String(l).toLowerCase().includes(qLow))
      .slice(-8);
    if (auditLines.length > 0) {
      ImGui.spacing();
      withAccordion(
        ImGui,
        'mapper_audit_acc',
        'Audit Snapshot',
        { defaultOpen: false, tone: 'info', badge: String(auditLines.length) },
        () => {
          for (const al of auditLines) {
            uiWrappedText(ImGui, al, PALETTE.textMuted);
          }
        }
      );
    }
  }
}

function warmMapperMVs() {
  getCachedMV(ImGui, 'mapper:master:enabled', Boolean(S.settings.enabled));
  getPersistentMV(ImGui, 'mapper:logSearch', '');
}

function renderMapperHeaderBar(masterMV, isAdvanced, dodgeEnabled, dodgeSt) {
  const hdrW = getEffectiveAvailWidth(ImGui, 640);
  const narrowHdr = isEmbeddedWindowMode() || hdrW < 580;

  if (masterMV) {
    animatedToggle(ImGui, 'Master##MapperMasterToggle', masterMV, {
      tone: 'gold',
      onChange: (next) => {
        onToggleMaster(Boolean(next));
        emitRateLimitedToast(
          'master',
          next ? 'Mapper Started' : 'Mapper Paused',
          next ? '5-Band Policy Engine active' : 'Movement tokens released',
          next ? 'ok' : 'warn',
          3.0
        );
      },
    });
    ImGui.sameLine();
  }

  statusBadge(
    ImGui,
    S.settings.enabled ? String(S.currentState || 'ACTIVE') : 'PAUSED',
    S.settings.enabled ? 'gold' : 'err'
  );
  ImGui.sameLine();
  statusBadge(
    ImGui,
    dodgeEnabled ? (dodgeSt && dodgeSt.hazards > 0 ? `DODGE:${dodgeSt.hazards}` : 'DODGE:ON') : 'DODGE:OFF',
    dodgeEnabled ? (dodgeSt && dodgeSt.hazards > 0 ? 'warn' : 'ok') : 'muted'
  );
  if (!narrowHdr) {
    ImGui.sameLine();
  }
  statusBadge(ImGui, `Move: ${MB.cur?.owner || 'idle'}`, 'info');
  ImGui.sameLine();
  hotkeyPill(ImGui, 'mapper_hk', _hotkeyBindState, {
    onChange: (b) => {
      saveSetting('hotkey', b.key);
      saveSetting('hotkeyCtrl', b.ctrl);
      saveSetting('hotkeyShift', b.shift);
      saveSetting('hotkeyAlt', b.alt);
    },
  });

  const embedded = isEmbeddedWindowMode();
  if (!embedded) {
    const modeIdx = isAdvanced ? 1 : 0;
    const nextMode = segmentedTabs(ImGui, 'mapper_ui_mode', ['Essential', 'Advanced'], modeIdx, {
      width: 190,
      height: 24,
      tone: 'gold',
    });
    if (typeof nextMode === 'number' && nextMode !== modeIdx) {
      saveSetting('uiAdvancedMode', nextMode === 1);
    }
    ImGui.sameLine();
    const isDocked =
      typeof Plugins !== 'undefined' && typeof Plugins.isDocked === 'function'
        ? Boolean(Plugins.isDocked('mapper'))
        : false;
    if (dockButton(ImGui, isDocked ? 'Undock' : 'Dock', isDocked, 82, 24)) {
      if (typeof Plugins !== 'undefined') {
        if (isDocked && typeof Plugins.undock === 'function') Plugins.undock('mapper');
        else if (!isDocked && typeof Plugins.dock === 'function') Plugins.dock('mapper');
      }
    }
    ImGui.sameLine();
  } else {
    ImGui.sameLine();
  }
  if (
    uiConfirmButton(ImGui, 'Reset##MapperHeaderReset', {
      confirmLabel: 'Confirm Reset?',
      variant: 'danger',
      height: 24,
      tooltip: '2-click armed reset: clears active mapper route, boss lock & subarea state',
    })
  ) {
    resetMapper('ui-reset');
    emitRateLimitedToast('reset', 'Mapper Reset', 'Cleared route & subarea state', 'info', 3.0);
  }
}

export function drawMapperUI() {
  if (typeof ImGui === 'undefined') return;
  if (typeof Plugins !== 'undefined' && typeof Plugins.isUiVisible === 'function' && !Plugins.isUiVisible()) {
    _hotkeyBindState.listening = false;
    return;
  }

  if (!_firewallInstalled) {
    installFormatFirewall(ImGui);
    _firewallInstalled = true;
  }

  if (!POE2Cache.inLoadingTransition) {
    loadPlayerSettings();
  }
  warmMapperMVs();
  checkAndEmitTransitionToasts();

  const now = Date.now();
  let areaInfo;
  try {
    areaInfo = POE2Cache.getAreaInfo
      ? POE2Cache.getAreaInfo()
      : typeof poe2?.getAreaInfo === 'function'
        ? poe2.getAreaInfo()
        : null;
  } catch (_) {
    areaInfo = null;
  }

  const masterMV = getCachedMV(ImGui, 'mapper:master:enabled', Boolean(S.settings.enabled));
  _hotkeyBindState.key = resolveMapperHotkeyCode(S.settings.hotkey, ImGui.Key);
  _hotkeyBindState.ctrl = Boolean(S.settings.hotkeyCtrl);
  _hotkeyBindState.shift = Boolean(S.settings.hotkeyShift);
  _hotkeyBindState.alt = Boolean(S.settings.hotkeyAlt);

  const initSize = { x: 920, y: 640 };
  const clampedPos = clampWindowToViewport(ImGui, { x: 80, y: 70 }, initSize, 12);
  setStandaloneWindowHints(ImGui, {
    size: initSize,
    pos: clampedPos,
    cond: ImGui.Cond?.FirstUseEver ?? 4,
  });

  const isAdvanced = isEmbeddedWindowMode() ? isExpertMode() : Boolean(S.settings.uiAdvancedMode || isExpertMode());
  const dodgeEnabled = S.settings.autoDodgeEnabled !== false;
  const dodgeSt = typeof autoDodgeStatus === 'function' ? autoDodgeStatus() : null;

  withTheme(ImGui, () => {
    withWindow(ImGui, 'Obsidian Mapper##MapperDashboard', null, 0, () => {
      renderMapperHeaderBar(masterMV, isAdvanced, dodgeEnabled, dodgeSt);
      gradientDivider(ImGui, { tone: 'gold', centerGlow: true, spacingY: 5 });

      const sidebarItems = [
        { label: 'Status & Radar', badge: S.settings.enabled ? 'ON' : 'OFF', tone: S.settings.enabled ? 'ok' : 'err' },
        {
          label: 'Atlas & Waystones',
          badge: S._lastWaystoneAudit ? `T${S._lastWaystoneAudit.tier}` : '',
          tone: S._lastWaystoneAudit?.safe ? 'ok' : 'gold',
        },
        { label: 'Mechanics & EV', badge: S.ritualActive ? 'RIT' : '9x9', tone: 'gold' },
        { label: 'Navigation', badge: S.currentPath.length ? `${S.currentPath.length}wp` : '', tone: 'info' },
        {
          label: 'Hideout & Stash',
          badge: S.hideoutSuspendReason ? '!' : '',
          tone: S.hideoutSuspendReason ? 'err' : 'muted',
        },
        { label: 'Diagnostics', badge: S.debugLog.length ? String(S.debugLog.length) : '', tone: 'warn' },
      ];

      sidebarNav(
        ImGui,
        'MapperShell',
        sidebarItems,
        _sidebarIdx,
        (_item, idx) => {
          if (idx === 0) renderStatusSection(now, areaInfo, isAdvanced);
          else if (idx === 1) renderAtlasWaystoneSection(now, isAdvanced);
          else if (idx === 2) renderMechanicsSection(isAdvanced);
          else if (idx === 3) renderNavigationSection(isAdvanced);
          else if (idx === 4) renderHideoutStashSection(isAdvanced);
          else renderDiagnosticsSection(isAdvanced);
        },
        {
          title: 'POE2 MAPPER',
          subtitle: getAreaDisplayName(areaInfo),
          sidebarWidth: 172,
          tone: 'gold',
        }
      );
    });
  });
}

const _lineProjScratch = { x: 0, y: 0, visible: false };

export function drawMapperLines() {
  if (!S.settings.drawOverlay && !S.settings.showPath) return;
  if (POE2Cache.inLoadingTransition) return;
  if (typeof ImGui === 'undefined' || typeof ImGui.getBackgroundDrawList !== 'function') return;
  const api = typeof POE2Cache.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() || poe2 : poe2;
  if (!api || !isInGameMemorySafe(api)) return;
  const areaInfo = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  if (areaInfo && areaInfo.isLoaded === false) return;
  const hasMatrix = Boolean(
    typeof POE2Cache.getVerifiedProjectionMatrix === 'function' &&
    typeof POE2Cache.projectWorldToScreen === 'function' &&
    POE2Cache.getVerifiedProjectionMatrix()
  );
  if (!hasMatrix && typeof api.worldToScreen !== 'function') return;

  const projectSafe = (wx, wy, wz, out) => {
    try {
      const scr = hasMatrix
        ? POE2Cache.projectWorldToScreen(wx, wy, wz, out || _lineProjScratch)
        : api.worldToScreen(wx, wy, wz);
      if (
        !scr ||
        scr.visible === false ||
        !Number.isFinite(scr.x) ||
        !Number.isFinite(scr.y) ||
        (scr.x === 0 && scr.y === 0)
      ) {
        return null;
      }
      return out ? scr : { x: scr.x, y: scr.y, visible: true };
    } catch (_) {
      return null;
    }
  };

  let player;
  try {
    player = POE2Cache.getPlayer ? POE2Cache.getPlayer() : poe2.getLocalPlayer?.();
  } catch (_) {
    player = null;
  }
  if (!player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) return;
  const playerZ = Number.isFinite(player.worldZ) ? player.worldZ : Number.isFinite(player.z) ? player.z : 0;

  const dl = ImGui.getBackgroundDrawList();
  if (!dl || typeof dl.addLine !== 'function') return;

  const colPath = colorToU32(PALETTE.gold[0], PALETTE.gold[1], PALETTE.gold[2], PALETTE.gold[3]);
  const colGoal = colorToU32(PALETTE.cyan[0], PALETTE.cyan[1], PALETTE.cyan[2], PALETTE.cyan[3]);
  const time = typeof ImGui.getTime === 'function' ? ImGui.getTime() : 0;

  if (Array.isArray(S.currentPath) && S.currentPath.length > 1) {
    const segPts = [];
    const flushSeg = () => {
      if (segPts.length >= 2) {
        drawDashedPolylineAA(dl, segPts, colPath, 2.2, 10, 6, time * 38, false);
        const phase = (time * 0.9) % 1;
        for (let k = 0; k < segPts.length - 1; k += 2) {
          drawChevrons(dl, segPts[k], segPts[k + 1], colPath, 6, 36, phase, 1.8);
        }
      }
      segPts.length = 0;
    };
    for (let i = Math.max(0, S.pathIndex); i < S.currentPath.length; i++) {
      const pt = S.currentPath[i];
      const gx = Number.isFinite(pt?.x) ? pt.x : pt?.[0];
      const gy = Number.isFinite(pt?.y) ? pt.y : pt?.[1];
      if (!Number.isFinite(gx) || !Number.isFinite(gy)) {
        flushSeg();
        continue;
      }
      if (Math.hypot(gx - player.gridX, gy - player.gridY) > MAX_DRAW_GRID_DIST) {
        flushSeg();
        continue;
      }
      const scr = projectSafe(gx * GRID_TO_WORLD, gy * GRID_TO_WORLD, playerZ);
      if (scr) {
        segPts.push({ x: scr.x, y: scr.y });
      } else {
        flushSeg();
      }
    }
    flushSeg();
  }

  const hasActiveTarget = Boolean(
    (S.currentPath.length > 0 || S.targetName) &&
    Number.isFinite(S.targetGridX) &&
    Number.isFinite(S.targetGridY) &&
    (S.targetGridX !== 0 || S.targetGridY !== 0)
  );
  if (hasActiveTarget) {
    if (Math.hypot(S.targetGridX - player.gridX, S.targetGridY - player.gridY) <= MAX_DRAW_GRID_DIST) {
      const scr = projectSafe(S.targetGridX * GRID_TO_WORLD, S.targetGridY * GRID_TO_WORLD, playerZ);
      if (scr && typeof dl.addCircle === 'function') {
        dl.addCircle({ x: scr.x, y: scr.y }, 7, colGoal, 16, 2.0);
      }
    }
  }
}

export default {
  drawMapperUI,
  drawMapperLines,
  drawTacticalRadarCanvas,
  drawVaalTempleStudio,
  isHotkeyListening,
  resolveMapperHotkeyCode,
  setMapperUiTab,
  applyMapperStrategyPreset,
  getSyncedBuildHazardProfile,
  MAPPER_STRATEGY_PRESETS,
};
