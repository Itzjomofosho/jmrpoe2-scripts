import { fullPresetPatch } from './preset_keys.js';
import {
  POE2Cache,
  snapToWalkableTowardPlayer,
  isPassiveBoneWallEntity,
  isFriendlyMonsterNpcEntity,
} from '../poe2_cache.js';
import {
  OFFSETS,
  getGameUi,
  isInGameMemorySafe,
  isUserPtr,
  r64,
  ru32,
  readControlName,
  resolveAtlasPanel,
} from './offsets.js';
import { onSessionReset } from './unified_menu_host.js';
import { isValidServerEntityId } from './packets.js';
import { targetSetAside } from './combat/target_set_aside.js';
import { createTargetLosLock, NEAREST_NO_LINE_OF_FIRE_PENALTY } from './combat/target_lock.js';
import { isPlayerFrozenEffective } from './trigger_engine.js';
import {
  ACTION_START_LOCKOUT_MS,
  canActionStartNow,
  computeWallClockActionDurationSec,
  evaluateSprintHeavyStunRisk,
  readCombatStat,
} from './action_queue_model.js';
import { inGeometrySector, classifyBossBasicActionId } from './geometry_attack_math.js';
import { getActiveBossCones } from '../auto_dodge_core.js';
import { POE2_STAT_IDS } from '../generated/poe2_stat_ids.js';
import { lookupSkillCombatFlags } from '../generated/poe2_skill_combat_catalog.js';
import { sendSmoothMoveDir, sendBotMoveTo, stopMovement } from '../movement.js';
import { MB } from '../movement_broker.js';
import { hasCursorItem, POE2_PLAYER_INVENTORY_COUNT } from '../inventory.js';
import { isNonMapArea } from '../generated/world_areas_db.js';
import { collectWorldObstacles, createObstacleTester, createTerrainNibbleReader } from './pathfinder.js';
import { WHY, liveHostileReason, createMoveRateBudget } from './combat/hostile_gate.js';
import {
  drawSmartAutoFlowStrip,
  executeRotationOnTarget,
  getLastRotationCastMeta,
  projectCursorToGridDeltas,
  channelArbiterTick,
  resetChannel,
  sendStopAction,
  isBackwardLeapHoldingMove,
  resetBackwardLeapState,
  getRotationStepReasons,
  getRotationArchetype,
} from '../rotation_builder.js';
import { cachedRangeBand } from './combat/range_bands.js';
import {
  PALETTE,
  colorToU32,
  rawDrawText,
  getCachedMV,
  getPersistentMV,
  getEffectiveAvailWidth,
  withCard,
  withAccordion,
  sectionHeader,
  statusBadge,
  uiKpiStrip,
  uiPresetStrip,
  uiChipGroup,
  uiToggle,
  uiSliderInt,
  uiSliderFloat,
  uiButton,
  uiHelpMarker,
  uiWrappedText,
  hotkeyPill,
  gradientDivider,
  settingsRow,
  safeDummy,
} from './imgui_theme.js';

export const ORB_WALKER_LOCK_SOURCE = 'orb_walker';
export const ORB_WALKER_LOCK_PRIO = 65;

export const ORB_DEADZONE_MIN_PX = 25;
export const ORB_DEADZONE_MAX_PX = 260;

const DEADZONE_QUICK_RADIUS_CHIPS = [
  { id: '55', label: '55px Tight', tone: 'cyan', tooltip: 'Compact melee/WASD deadzone (55px)' },
  { id: '75', label: '75px Std', tone: 'amber', tooltip: 'Balanced default deadzone (75px)' },
  { id: '110', label: '110px Wide', tone: 'gold', tooltip: 'Comfortable ranged kiting deadzone (110px)' },
  { id: '160', label: '160px XL', tone: 'violet', tooltip: 'Large deadzone for high-DPI / ultrawide (160px)' },
];

export function formatOrbWalkerStatusPill(pillText, radiusPx, crossbowAmmo = null) {
  const base = `${pillText} (${radiusPx}px)`;
  if (!crossbowAmmo) return { label: base, reloadAlert: false };
  const loaded = crossbowAmmo.loaded || null;
  if (!loaded) {
    if (crossbowAmmo.loadedKey === 0) {
      return { label: `${base} | RELOAD`, reloadAlert: true };
    }
    return { label: base, reloadAlert: false };
  }
  const bolts = Number.isFinite(Number(loaded.bolts)) ? Math.max(0, Math.trunc(Number(loaded.bolts))) : -1;
  const maxBolts = Number.isFinite(Number(loaded.maxBolts)) ? Math.max(0, Math.trunc(Number(loaded.maxBolts))) : 0;
  if (bolts < 0 || maxBolts <= 0) return { label: base, reloadAlert: false };
  if (bolts === 0) {
    return { label: `${base} | RELOAD 0/${maxBolts}`, reloadAlert: true };
  }
  return { label: `${base} | ${bolts}/${maxBolts} BOLTS`, reloadAlert: false };
}

const MOUSE_BTN = Object.freeze({ LEFT: 0, RIGHT: 1, MIDDLE: 2 });

const _ORB_SELF_ONLY_OPTS = Object.freeze({ hostileNearby: false, selfOnly: true });

export const ORB_WALKER_DEFAULTS = Object.freeze({
  orbWalkerEnabled: false,
  orbWalkerFireWithoutTarget: false,
  orbWalkerActivationMode: 'hold_key',
  orbWalkerKey: null,
  orbWalkerKeyCtrl: false,
  orbWalkerKeyShift: false,
  orbWalkerKeyAlt: false,
  orbWalkerAllowSpaceKey: false,
  orbWalkerMoveEnabled: true,
  orbWalkerMoveMode: 'auto',
  orbWalkerAttackEnabled: true,
  orbWalkerAimMode: 'cursor_cone',
  orbWalkerKiteMode: 'cursor',
  orbWalkerPreferredRangeG: 42,
  orbWalkerAutoRangeBand: false,
  orbWalkerTargetPriority: 'cursor',
  orbWalkerVelocityLead: true,
  orbWalkerDeadzonePx: 75,
  orbWalkerDeadzoneHysteresisPx: 16,
  orbWalkerDeadzoneBehavior: 'stand_and_attack',
  orbWalkerWindupMs: 160,
  orbWalkerExtraWindupMs: 0,
  orbWalkerAutoAdaptWindup: true,
  orbWalkerCancelRollRecovery: false,
  orbWalkerWallSlide: true,
  orbWalkerMoveWindowMs: 140,
  orbWalkerMoveCadenceMs: 65,
  orbWalkerMaxMovesPerSec: 16,
  orbWalkerCursorSnapPx: 145,
  orbWalkerConeHalfAngleDeg: 32,
  orbWalkerMaxTargetDist: 160,
  orbWalkerPreferBossRare: true,
  orbWalkerBossMinRange: 0,
  orbWalkerFinishDyingNormal: true,
  orbWalkerConeHoldEnabled: true,
  orbWalkerDisableInSafeZones: true,
  orbWalkerRespectPanelCull: true,
  orbWalkerOverlayMode: 'always',
  orbWalkerShowAimVector: true,
  orbWalkerShowStatusPill: true,
  orbWalkerShowCursorReticle: true,
  orbWalkerCursorReticlePx: 16,
});

export const ORB_WALKER_PRESETS = [
  {
    id: 'bow_kiter',
    label: 'Bow / Ranger Kiter',
    tone: 'emerald',
    desc: 'Crisp 140ms windup + 150ms kite step, 85px player deadzone, smart cursor cone aim',
    patch: {
      orbWalkerEnabled: true,
      orbWalkerMoveEnabled: true,
      orbWalkerAttackEnabled: true,
      orbWalkerAimMode: 'cursor_cone',
      orbWalkerDeadzonePx: 85,
      orbWalkerDeadzoneBehavior: 'stand_and_attack',
      orbWalkerWindupMs: 140,
      orbWalkerMoveWindowMs: 150,
      orbWalkerCursorSnapPx: 150,
      orbWalkerConeHalfAngleDeg: 34,
      orbWalkerMaxTargetDist: 185,
      orbWalkerPreferBossRare: true,
      orbWalkerBossMinRange: 14,
      orbWalkerFinishDyingNormal: true,
      orbWalkerConeHoldEnabled: true,
      orbWalkerOverlayMode: 'always',
    },
  },
  {
    id: 'spell_caster',
    label: 'Spell Caster',
    tone: 'cyan',
    desc: '180ms cast windup, exact cursor ground projection, 70px deadzone for tight positioning',
    patch: {
      orbWalkerEnabled: true,
      orbWalkerMoveEnabled: true,
      orbWalkerAttackEnabled: true,
      orbWalkerAimMode: 'cursor_exact',
      orbWalkerDeadzonePx: 70,
      orbWalkerDeadzoneBehavior: 'stand_and_attack',
      orbWalkerWindupMs: 180,
      orbWalkerMoveWindowMs: 125,
      orbWalkerCursorSnapPx: 130,
      orbWalkerConeHalfAngleDeg: 28,
      orbWalkerMaxTargetDist: 170,
      orbWalkerPreferBossRare: true,
      orbWalkerBossMinRange: 12,
      orbWalkerFinishDyingNormal: true,
      orbWalkerConeHoldEnabled: true,
      orbWalkerOverlayMode: 'always',
    },
  },
  {
    id: 'melee_slam',
    label: 'Melee / Slam',
    tone: 'gold',
    desc: '240ms heavy swing commitment, compact 60px deadzone, prioritizes bosses/rares in cone',
    patch: {
      orbWalkerEnabled: true,
      orbWalkerMoveEnabled: true,
      orbWalkerAttackEnabled: true,
      orbWalkerAimMode: 'cursor_cone',
      orbWalkerDeadzonePx: 60,
      orbWalkerDeadzoneBehavior: 'stand_and_attack',
      orbWalkerWindupMs: 240,
      orbWalkerMoveWindowMs: 105,
      orbWalkerCursorSnapPx: 165,
      orbWalkerConeHalfAngleDeg: 40,
      orbWalkerMaxTargetDist: 110,
      orbWalkerPreferBossRare: true,
      orbWalkerOverlayMode: 'always',
    },
  },
  {
    id: 'wasd_cursor_rota',
    label: 'WASD Cursor Rota',
    tone: 'violet',
    desc: 'Manual WASD/LMB movement (auto-move OFF) with full cursor-aimed rotation + 55px pause ring',
    patch: {
      orbWalkerEnabled: true,
      orbWalkerMoveEnabled: false,
      orbWalkerAttackEnabled: true,
      orbWalkerAimMode: 'cursor_cone',
      orbWalkerDeadzonePx: 55,
      orbWalkerDeadzoneBehavior: 'full_pause',
      orbWalkerWindupMs: 120,
      orbWalkerMoveWindowMs: 80,
      orbWalkerCursorSnapPx: 160,
      orbWalkerConeHalfAngleDeg: 36,
      orbWalkerMaxTargetDist: 180,
      orbWalkerPreferBossRare: true,
      orbWalkerOverlayMode: 'when_active',
    },
  },
];

const ACTIVATION_CHIPS = [
  { id: 'hold_key', label: 'Hold Key', tone: 'emerald', tooltip: 'Orb-walk while hotkey is held down (default: F)' },
  { id: 'toggle_key', label: 'Toggle', tone: 'gold', tooltip: 'Tap hotkey to toggle orb-walker on/off' },
  { id: 'mouse_right', label: 'RMB Hold', tone: 'cyan', tooltip: 'Hold Right Mouse Button to orb-walk' },
  { id: 'mouse_middle', label: 'MMB Hold', tone: 'violet', tooltip: 'Hold Middle Mouse Button to orb-walk' },
  { id: 'mouse_x1', label: 'M4 Hold', tone: 'amber', tooltip: 'Hold Mouse Side Button 4 (Back) to orb-walk' },
  { id: 'mouse_x2', label: 'M5 Hold', tone: 'amber', tooltip: 'Hold Mouse Side Button 5 (Forward) to orb-walk' },
  { id: 'always', label: 'Always', tone: 'crimson', tooltip: 'Continuous orb-walking outside safe zones' },
];

const MOVE_TRANSPORT_CHIPS = [
  {
    id: 'auto',
    label: 'Auto Move',
    tone: 'emerald',
    tooltip: 'Smooth 360-degree movement toward cursor. Works seamlessly whether WASD is ON or OFF.',
  },
  {
    id: 'click_to_move',
    label: 'Mouse Follow',
    tone: 'gold',
    tooltip: 'Mouse Click-to-Move follow toward cursor with smooth arrival stop.',
  },
  {
    id: 'wasd_heading',
    label: '360deg Heading',
    tone: 'cyan',
    tooltip: 'Continuous 360-degree directional movement toward cursor.',
  },
];

const AIM_MODE_CHIPS = [
  {
    id: 'cursor_cone',
    label: 'Cursor Cone',
    tone: 'emerald',
    tooltip: 'Snaps to hostile near cursor cone, falls back to exact cursor ground position',
  },
  {
    id: 'cursor_exact',
    label: 'Pure Cursor',
    tone: 'cyan',
    tooltip: 'Always fires directional/target skills toward exact cursor ground position',
  },
  {
    id: 'cursor_target_only',
    label: 'Target Snap',
    tone: 'gold',
    tooltip: 'Only attacks when an alive hostile is inside cursor snap radius',
  },
];

const DEADZONE_BEHAVIOR_CHIPS = [
  {
    id: 'stand_and_attack',
    label: 'Stand & Attack',
    tone: 'gold',
    tooltip: 'Stops walking inside deadzone (zero jitter) while still firing rotation',
  },
  {
    id: 'full_pause',
    label: 'Pause All',
    tone: 'crimson',
    tooltip: 'Suspends both walking and attacking while cursor hovers over player',
  },
  {
    id: 'attack_nearest',
    label: 'Stand + Nearest',
    tone: 'cyan',
    tooltip: 'Stops walking inside deadzone and targets closest hostile to player',
  },
];

const KITE_MODE_CHIPS = [
  { id: 'cursor', label: 'Cursor', tone: 'emerald', tooltip: 'Walk smoothly toward mouse cursor between casts' },
  {
    id: 'maintain_range',
    label: 'Keep Range',
    tone: 'cyan',
    tooltip: 'Backstep if target gets too close, close in if too far, strafe cursor-side at preferred range',
  },
  {
    id: 'boss_orbit',
    label: 'Boss Orbit',
    tone: 'gold',
    tooltip: 'Orbit tangentially around bosses/rares at preferred range (direction steered by cursor side)',
  },
  { id: 'hold_ground', label: 'Hold Ground', tone: 'amber', tooltip: 'Stand still and fire rotation toward cursor' },
];

const TARGET_PRIORITY_CHIPS = [
  { id: 'cursor', label: 'Cursor', tone: 'emerald', tooltip: 'Closest enemy to mouse cursor inside snap/cone' },
  { id: 'boss_rare', label: 'Boss / Rare', tone: 'gold', tooltip: 'Strongly prioritize Unique bosses and Rares' },
  { id: 'lowest_hp', label: 'Lowest HP%', tone: 'crimson', tooltip: 'Finish off low-HP enemies first' },
  { id: 'closest_threat', label: 'Closest', tone: 'cyan', tooltip: 'Target nearest threatening hostile to player' },
  { id: 'highest_max_hp', label: 'Tankiest', tone: 'violet', tooltip: 'Focus highest max-HP target in cone' },
];

const OVERLAY_MODE_CHIPS = [
  { id: 'always', label: 'Always', tone: 'cyan', tooltip: 'Always render player deadzone circle' },
  { id: 'when_active', label: 'Active Only', tone: 'emerald', tooltip: 'Show ring only while orb-walker is active' },
  {
    id: 'when_hovered',
    label: 'On Hover',
    tone: 'gold',
    tooltip: 'Show ring when cursor enters deadzone over player',
  },
  { id: 'off', label: 'Hidden', tone: 'muted', tooltip: 'Disable deadzone overlay drawing' },
];

const _state = {
  phase: 'IDLE',
  active: false,
  toggleLatched: false,
  wasEngaged: false,
  wasMoving: false,
  wasInWindup: false,
  emptyReloadSince: 0,
  wasInsideDeadzone: false,
  windupSawCombatAnim: false,
  rttSampledThisCast: false,
  windupLastBusyAt: 0,
  lastCastUsableWhileMoving: false,
  rttEmaMs: 0,
  rttSampleCount: 0,
  sprintStunGuarded: false,
  moveSentDuringHold: false,
  pendingWasdStop: false,
  lastMoveTransport: 'wasd_heading',
  autoTransport: 'wasd_heading',
  autoConfirmed: false,
  preflightStartAt: 0,
  preflightMoveMs: 0,
  preflightLastMoveAt: 0,
  preflightStartX: NaN,
  preflightStartY: NaN,
  preflightSends: 0,
  windupStartedAt: 0,
  windupBaseMs: 0,
  windupUntil: 0,
  nextAttackAt: 0,
  lastMoveSentAt: 0,
  lastSlideSign: 0,
  lastMoveSlid: false,
  lastTargetId: 0,
  lastTargetLockedAt: 0,
  lastTargetName: '',
  lastTargetScreen: null,
  lastDeadzone: null,
  lastNonZeroMousePos: null,
  lastValidAimDir: null,
  lastTargetEntity: null,
  attackWhy: '',
  movesThrottled: 0,
  lastAnimSpeedMult: 1.0,
  attackCount: 0,
  moveStepCount: 0,
  blockReason: '',
  blockDetail: '',
  activePresetId: '',
  bindState: { key: 0, ctrl: false, shift: false, alt: false, listening: false },
};
const _orbSprintState = { wasSprinting: false, sprintEndedAt: 0 };
const PANEL_PROBE_INTERVAL_MS = 350;
let _panelProbeAt = 0;
let _panelProbeReason = '';
let _panelProbeDetail = '';
const _pvA = { x: 0, y: 0 };
const _pvB = { x: 0, y: 0 };
const _leadOut = { x: 0, y: 0 };
const _targetVelMap = new Map();
const TARGET_VEL_MAX = 64;

const _cfgScratch = { ...ORB_WALKER_DEFAULTS };
const ORB_CFG_KEYS = Object.keys(ORB_WALKER_DEFAULTS);
const _ptA = { x: 0, y: 0 };
const _ptB = { x: 0, y: 0 };
const _projScratch = { x: 0, y: 0, visible: false };
const _liveTargetPt = { x: 0, y: 0, visible: false };
const _orbLastMousePos = { x: 0, y: 0 };
const _orbLastAimDir = { x: 0, y: 0 };
const _dzPlayerScreenScratch = { x: 0, y: 0, visible: false };
const _dzScratch = {
  valid: false,
  playerScreen: null,
  mousePos: null,
  screenDist: 0,
  radiusPx: 0,
  insideDeadzone: false,
  dirX: 0,
  dirY: 0,
  angleDeg: 0,
};
const U32_PILL_BG = colorToU32(0.06, 0.07, 0.1, 0.82);
const U32_RETICLE_HALO = colorToU32(0.02, 0.03, 0.05, 0.72);
const _lofCache = new Map();
let _orbObsTester = null;
let _orbObsTesterAt = 0;
let _orbObsTesterApi = null;
const LOF_CACHE_TTL_MS = 100;
const LOF_CACHE_MAX = 256;
const _targetCandBuf = [];
const _targetCandPool = [];
const _targetCoordBuf = [];

function fillOrbCfg(rawCfg) {
  const src = rawCfg && typeof rawCfg === 'object' ? rawCfg : null;
  for (let i = 0; i < ORB_CFG_KEYS.length; i++) {
    const k = ORB_CFG_KEYS[i];
    _cfgScratch[k] = src && src[k] !== undefined ? src[k] : ORB_WALKER_DEFAULTS[k];
  }
  return _cfgScratch;
}

function resetPreflightState() {
  _state.preflightStartAt = 0;
  _state.preflightMoveMs = 0;
  _state.preflightLastMoveAt = 0;
  _state.preflightStartX = NaN;
  _state.preflightStartY = NaN;
  _state.preflightSends = 0;
}

const _coneBuf = [];
const _coneHoldState = { since: 0, last: 0, spent: false };
const CONE_HOLD_LOOK_CELLS = 15.0;
const CONE_HOLD_MAX_MS = 3000;
const CONE_HOLD_GAP_MS = 1000;

function resetConeHoldState() {
  _coneHoldState.since = 0;
  _coneHoldState.last = 0;
  _coneHoldState.spent = false;
}

export function walkEntersCone(px, py, dx, dy, cones, lookCells = CONE_HOLD_LOOK_CELLS) {
  if (!Array.isArray(cones) || cones.length === 0) return false;
  if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(dx) || !Number.isFinite(dy)) return false;
  const segLen = Math.hypot(dx, dy);
  if (segLen < 0.5) return false;

  for (let i = 0; i < cones.length; i++) {
    const c = cones[i];
    if (!c || !(c.r > 0)) continue;
    const cdx = px - c.ox;
    const cdy = py - c.oy;
    if (cdx * cdx + cdy * cdy <= c.r * c.r && inGeometrySector(cdx, cdy, c.dx, c.dy, c.halfAngle * 2)) {
      return false;
    }
  }

  const maxStep = Math.min(segLen, Math.max(1, Number(lookCells) || CONE_HOLD_LOOK_CELLS));
  const ux = dx / segLen;
  const uy = dy / segLen;
  const steps = Math.ceil(maxStep);
  for (let s = 1; s <= steps; s++) {
    const dist = Math.min(s, maxStep);
    const sx = px + ux * dist;
    const sy = py + uy * dist;
    for (let i = 0; i < cones.length; i++) {
      const c = cones[i];
      if (!c || !(c.r > 0)) continue;
      const cdx = sx - c.ox;
      const cdy = sy - c.oy;
      if (cdx * cdx + cdy * cdy <= c.r * c.r && inGeometrySector(cdx, cdy, c.dx, c.dy, c.halfAngle * 2)) {
        return true;
      }
    }
  }
  return false;
}

export function observeConeHold(state, now, enters) {
  if (!enters) {
    state.since = 0;
    state.last = 0;
    state.spent = false;
    return false;
  }
  if (state.since === 0 || now - state.last > CONE_HOLD_GAP_MS) {
    state.since = now;
    state.spent = false;
  }
  state.last = now;
  if (state.spent || now - state.since > CONE_HOLD_MAX_MS) {
    state.spent = true;
    return false;
  }
  return true;
}

export function evaluateRangedKiteGuard(player, entities, target, rawDeltas, cfg = null) {
  if (!player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) {
    return { finishDyingNormal: false, bossBackoff: null };
  }
  const px = player.gridX;
  const py = player.gridY;
  const bossMinRange = Math.max(0, Number(cfg?.orbWalkerBossMinRange) || 0);
  const finishEnabled = cfg?.orbWalkerFinishDyingNormal !== false;

  let closeCount = 0;
  let rareOrUniqueClose = false;
  let nearestUniqueBoss = null;
  let nearestUniqueDist = Infinity;

  if (Array.isArray(entities)) {
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      if (!e || !isCombatHostile(e) || !Number.isFinite(e.gridX) || !Number.isFinite(e.gridY)) continue;
      const d = Math.hypot(e.gridX - px, e.gridY - py);
      if (d <= 22) {
        closeCount++;
        if ((e.rarity || 0) >= 2) rareOrUniqueClose = true;
      }
      if ((e.rarity || 0) >= 3 && d < nearestUniqueDist) {
        nearestUniqueDist = d;
        nearestUniqueBoss = e;
      }
    }
  }

  if (
    bossMinRange > 0 &&
    nearestUniqueBoss &&
    nearestUniqueDist < bossMinRange &&
    nearestUniqueDist > 0.25 &&
    rawDeltas
  ) {
    const awayX = (px - nearestUniqueBoss.gridX) / nearestUniqueDist;
    const awayY = (py - nearestUniqueBoss.gridY) / nearestUniqueDist;
    const mLen = Math.hypot(rawDeltas.dx, rawDeltas.dy);
    if (mLen > 0.25) {
      const dot = (rawDeltas.dx * awayX + rawDeltas.dy * awayY) / mLen;
      if (dot < 0.35) {
        const step = Math.min(20, Math.max(8, bossMinRange - nearestUniqueDist + 4));
        return {
          finishDyingNormal: false,
          bossBackoff: { dx: Math.round(awayX * step), dy: Math.round(awayY * step), exact: true },
        };
      }
    }
  }

  if (
    finishEnabled &&
    target &&
    isCombatHostile(target) &&
    (target.rarity || 0) === 0 &&
    !rareOrUniqueClose &&
    !nearestUniqueBoss
  ) {
    const tMax = Number(target.healthMax) || 0;
    const tCur = Number(target.healthCurrent) || 0;
    const targetHpPct = tMax > 0 ? (tCur / tMax) * 100 : 100;
    const pMax = Number(player.healthMax) || 0;
    const pCur = Number(player.healthCurrent) || 0;
    const playerHpPct = pMax > 0 ? (pCur / pMax) * 100 : 100;
    if (targetHpPct > 0 && targetHpPct <= 35 && closeCount <= 1 && (playerHpPct <= 0 || playerHpPct >= 60)) {
      if (rawDeltas && Number.isFinite(target.gridX) && Number.isFinite(target.gridY)) {
        const toTgtX = target.gridX - px;
        const toTgtY = target.gridY - py;
        if (rawDeltas.dx * toTgtX + rawDeltas.dy * toTgtY < 0) {
          return { finishDyingNormal: true, bossBackoff: null };
        }
      }
    }
  }

  return { finishDyingNormal: false, bossBackoff: null };
}

export function resetOrbWalkerState(stopNow = false) {
  if (stopNow) {
    haltOrbWalkerMotion(true);
    resetBackwardLeapState();
  }
  _state.phase = 'IDLE';
  _state.active = false;
  _state.toggleLatched = false;
  _state.wasEngaged = false;
  _state.wasMoving = false;
  _state.wasInWindup = false;
  _state.emptyReloadSince = 0;
  _state.wasInsideDeadzone = false;
  _state.windupSawCombatAnim = false;
  _state.rttSampledThisCast = false;
  _state.windupLastBusyAt = 0;
  _state.lastCastUsableWhileMoving = false;
  resetTargetLosLock();
  _state.sprintStunGuarded = false;
  _state.moveSentDuringHold = false;
  _state.pendingWasdStop = false;
  resetPreflightState();
  _state.windupStartedAt = 0;
  _state.windupBaseMs = 0;
  _state.windupUntil = 0;
  _state.nextAttackAt = 0;
  _state.lastMoveSentAt = 0;
  _state.lastSlideSign = 0;
  _state.lastMoveSlid = false;
  _state.lastTargetId = 0;
  _state.lastTargetLockedAt = 0;
  _state.lastTargetName = '';
  _state.lastTargetScreen = null;
  _state.lastDeadzone = null;
  _state.lastNonZeroMousePos = null;
  _state.lastValidAimDir = null;
  _state.lastTargetEntity = null;
  _state.attackWhy = '';
  _state.blockReason = '';
  _state.blockDetail = '';
  _lofCache.clear();
  _targetVelMap.clear();
  _orbObsTester = null;
  _orbObsTesterAt = 0;
  _orbObsTesterApi = null;
  _orbSprintState.wasSprinting = false;
  _orbSprintState.sprintEndedAt = 0;
  _panelProbeAt = 0;
  _panelProbeReason = '';
  _panelProbeDetail = '';
  resetConeHoldState();
}

if (POE2Cache && typeof POE2Cache.onAreaChange === 'function') {
  POE2Cache.onAreaChange(() => {
    resetOrbWalkerState(true);
  });
}

onSessionReset(() => {
  resetOrbWalkerState(false);
  _state.autoTransport = 'wasd_heading';
  _state.autoConfirmed = false;
  _state.lastMoveTransport = 'wasd_heading';
  _state.attackCount = 0;
  _state.moveStepCount = 0;
  _state.activePresetId = '';
  _state.bindState.listening = false;
});

export function resetAutoTransport() {
  resetPreflightState();
  _state.autoConfirmed = false;
  _state.autoTransport = 'wasd_heading';
  _state.lastMoveTransport = 'wasd_heading';
}

export function getOrbWalkerTelemetry() {
  return {
    phase: _state.phase,
    active: _state.active,
    toggleLatched: _state.toggleLatched,
    insideDeadzone: !!(_state.lastDeadzone && _state.lastDeadzone.insideDeadzone),
    cursorDistPx: _state.lastDeadzone ? Math.round(_state.lastDeadzone.screenDist) : -1,
    deadzonePx: _state.lastDeadzone ? _state.lastDeadzone.radiusPx : ORB_WALKER_DEFAULTS.orbWalkerDeadzonePx,
    lastTargetName: _state.lastTargetName,
    moveTransport: _state.lastMoveTransport,
    autoConfirmed: _state.autoConfirmed,
    animSpeedMult: _state.lastAnimSpeedMult,
    effectiveWindupMs: _state.windupBaseMs,
    rttEmaMs: Math.round(_state.rttEmaMs),
    pingLeadMs: getEffectivePingLeadMs(),
    sprintStunGuarded: _state.sprintStunGuarded,
    attackCount: _state.attackCount,
    moveStepCount: _state.moveStepCount,
    blockReason: _state.blockReason,
    blockDetail: _state.blockDetail,
    attackWhy: _state.attackWhy,
    movesThrottled: _state.movesThrottled,
  };
}

export function getEffectivePingLeadMs() {
  if (!(_state.rttEmaMs > 0)) return 0;
  return Math.min(90, Math.round(_state.rttEmaMs * 0.5));
}

const MANUAL_DODGE_ROLL_ANIM_RX = /^(?:Cannon)?(?:Float)?DodgeRoll/i;

export function defaultOrbKey() {
  if (typeof ImGui === 'undefined' || !ImGui.Key) return 0;
  if (ImGui.Key.F) return ImGui.Key.F;
  if (ImGui.Key.GraveAccent) return ImGui.Key.GraveAccent;
  return 0;
}

export function isOrbKeySpaceDodgeConflict(cfg) {
  if (typeof ImGui === 'undefined' || !ImGui.Key || !ImGui.Key.Space) return false;
  const mode = cfg?.orbWalkerActivationMode || 'hold_key';
  if (mode !== 'hold_key' && mode !== 'toggle_key') return false;
  const key = getEffectiveOrbKey(cfg);
  return key === ImGui.Key.Space && !cfg?.orbWalkerKeyCtrl && !cfg?.orbWalkerKeyShift && !cfg?.orbWalkerKeyAlt;
}

function clampDeadzonePx(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return ORB_WALKER_DEFAULTS.orbWalkerDeadzonePx;
  return Math.max(ORB_DEADZONE_MIN_PX, Math.min(ORB_DEADZONE_MAX_PX, Math.round(n)));
}

export function computeOrbWalkerTimingsFromAps(aps, windupFraction = 0.42) {
  const clampedAps = Math.max(0.5, Math.min(12.0, Number(aps) || 2.5));
  const frac = Math.max(0.25, Math.min(0.75, Number(windupFraction) || 0.42));
  const cycleMs = Math.round(1000 / clampedAps);
  const windupMs = Math.max(50, Math.min(350, Math.round(cycleMs * frac)));
  const moveWindowMs = Math.max(45, Math.min(400, Math.max(45, cycleMs - windupMs)));
  return { aps: clampedAps, cycleMs, windupMs, moveWindowMs };
}

function getEffectiveOrbKey(cfg) {
  const raw = cfg?.orbWalkerKey;
  if (raw === 0 || raw === '0' || raw === 'None') return 0;
  const n = Number(raw);
  if (Number.isFinite(n) && n > 0) return n;
  return defaultOrbKey();
}

const ORB_HUD_UI_NAME_RX =
  /flask|charm|hud|skill_?bar|action_?bar|orb|globe|minimap|buff|debuff|overlay|health|mana|experience_bar|quick_?slot/i;

function isUiRectVisiblePanel(api, ctxAddr) {
  if (typeof api.getUiElementRectByAddress !== 'function' || !isUserPtr(ctxAddr)) return true;
  let rect;
  try {
    rect = api.getUiElementRectByAddress(ctxAddr);
  } catch (_) {
    return true;
  }
  if (!rect || typeof rect !== 'object') return true;
  if (rect.isVisible === false) return false;
  if (Number.isFinite(rect.width) && Number.isFinite(rect.height) && (rect.width < 60 || rect.height < 60)) {
    return false;
  }
  if (
    Number.isFinite(rect.x) &&
    Number.isFinite(rect.y) &&
    Number.isFinite(rect.width) &&
    Number.isFinite(rect.height) &&
    (rect.x + rect.width <= 0 || rect.y + rect.height <= 0)
  ) {
    return false;
  }
  return true;
}

function isUiContextAncestorVisible(api, ctxAddr, uiPath = '') {
  if (!api) return false;
  if (uiPath && ORB_HUD_UI_NAME_RX.test(String(uiPath))) return false;
  const hasMem = typeof api.readMemory === 'function';
  if (!isUserPtr(ctxAddr)) return !hasMem;
  if (!isUiRectVisiblePanel(api, ctxAddr)) return false;
  if (!hasMem) return true;

  const selfPtr = r64(api, ctxAddr + OFFSETS.UI.Self);
  if (selfPtr !== 0 && selfPtr !== ctxAddr) return false;
  const firstFlags = ru32(api, ctxAddr + OFFSETS.UI.Flags);
  if (firstFlags === null) return false;

  const gameUi = getGameUi(api);
  const requireGameUiRoot = isUserPtr(gameUi);
  const visMask = 1 << OFFSETS.UI.VisibleBit;
  const visited = new Set();
  let cur = ctxAddr;
  let reachedGameUi = false;

  for (let hop = 0; hop < 64 && isUserPtr(cur); hop++) {
    if (visited.has(cur)) break;
    visited.add(cur);
    const fl = hop === 0 ? firstFlags : ru32(api, cur + OFFSETS.UI.Flags);
    if (fl === null || (fl & visMask) === 0) return false;
    const ctrlName = readControlName(api, cur);
    if (ctrlName && ORB_HUD_UI_NAME_RX.test(ctrlName)) return false;
    if (requireGameUiRoot && cur === gameUi) {
      reachedGameUi = true;
      break;
    }
    const parent = r64(api, cur + OFFSETS.UI.Parent);
    if (!isUserPtr(parent)) break;
    cur = parent;
  }
  if (requireGameUiRoot && !reachedGameUi) return false;
  return true;
}

function buildClosedStashInvSet(api) {
  const closed = new Set();
  if (typeof api.getStashTabs !== 'function') return closed;
  try {
    const tabs = api.getStashTabs() || [];
    for (let i = 0; i < tabs.length; i++) {
      const t = tabs[i];
      if (t && t.isVisible === false && Number.isFinite(Number(t.invId))) {
        closed.add(Number(t.invId));
      }
    }
  } catch (_) {}
  return closed;
}

function readVerifiedUiRootSlot(api, uiRootStruct, fieldOff) {
  if (!isUserPtr(uiRootStruct)) return 0;
  const p = r64(api, uiRootStruct + fieldOff);
  if (!isUserPtr(p)) return 0;
  const selfPtr = r64(api, p + OFFSETS.UI.Self);
  return selfPtr === p ? p : 0;
}

export function isGameChatInputActive(api) {
  try {
    if (!api || typeof api.readMemory !== 'function' || typeof api.getInGameState !== 'function') return false;
    const igs = Number(api.getInGameState()) || 0;
    if (!isUserPtr(igs)) return false;
    const uiRootStruct = r64(api, igs + OFFSETS.IGS.UiRootStruct);
    if (!isUserPtr(uiRootStruct)) return false;
    const chatEl = readVerifiedUiRootSlot(api, uiRootStruct, OFFSETS.UI_ROOT.ChatParent);
    if (!isUserPtr(chatEl)) return false;
    const flags = ru32(api, chatEl + OFFSETS.UI.Flags);
    return flags !== null && flags !== 0xffffffff && (flags & OFFSETS.UI_ROOT.ChatActiveMask) !== 0;
  } catch (_) {
    return false;
  }
}

function probeChatAndFullscreenPanels(api) {
  if (typeof api.readMemory !== 'function' || typeof api.getInGameState !== 'function') return null;
  let igs;
  try {
    igs = Number(api.getInGameState()) || 0;
  } catch (_) {
    igs = 0;
  }
  if (!isUserPtr(igs)) return null;
  const uiRootStruct = r64(api, igs + OFFSETS.IGS.UiRootStruct);
  if (!isUserPtr(uiRootStruct)) return null;

  const chatEl = readVerifiedUiRootSlot(api, uiRootStruct, OFFSETS.UI_ROOT.ChatParent);
  if (isUserPtr(chatEl)) {
    const flags = ru32(api, chatEl + OFFSETS.UI.Flags);
    if (flags !== null && flags !== 0xffffffff && (flags & OFFSETS.UI_ROOT.ChatActiveMask) !== 0) {
      return { reason: 'chat_open', detail: 'chat' };
    }
  }

  const checks = [
    [OFFSETS.UI_ROOT.PassiveTree, 'passive_tree_open', 'passives'],
    [OFFSETS.UI_ROOT.SkillsPanel, 'skills_panel_open', 'skills'],
    [OFFSETS.UI_ROOT.WorldMap, 'world_map_open', 'world_map'],
  ];
  for (let i = 0; i < checks.length; i++) {
    const el = readVerifiedUiRootSlot(api, uiRootStruct, checks[i][0]);
    if (isUserPtr(el) && isUiContextAncestorVisible(api, el, '')) {
      return { reason: checks[i][1], detail: checks[i][2] };
    }
  }
  return null;
}

function probeOpenGamePanelReason(api, now) {
  if (!api) return '';
  if (_panelProbeAt > 0 && now >= _panelProbeAt && now - _panelProbeAt < PANEL_PROBE_INTERVAL_MS) {
    return _panelProbeReason;
  }
  _panelProbeAt = now;
  _panelProbeReason = '';
  _panelProbeDetail = '';
  if (typeof api.getAtlasNodes === 'function') {
    try {
      const atlas = api.getAtlasNodes({ includeHidden: false });
      if (atlas && atlas.isValid && atlas.isVisible !== false && Array.isArray(atlas.nodes) && atlas.nodes.length > 0) {
        let atlasOpen = true;
        if (typeof api.readMemory === 'function') {
          const atlasEl = resolveAtlasPanel(api, atlas);
          if (isUserPtr(atlasEl) && !isUiContextAncestorVisible(api, atlasEl, '')) {
            atlasOpen = false;
          }
        }
        if (atlasOpen) {
          _panelProbeReason = 'atlas_open';
          _panelProbeDetail = 'atlas';
          return _panelProbeReason;
        }
      }
    } catch (_) {}
  }
  try {
    const directPanel = probeChatAndFullscreenPanels(api);
    if (directPanel) {
      _panelProbeReason = directPanel.reason;
      _panelProbeDetail = directPanel.detail;
      return _panelProbeReason;
    }
  } catch (_) {}
  if (typeof api.getVisibleInventories === 'function') {
    try {
      const vis = api.getVisibleInventories({ includeHidden: false }) || [];
      const closedStashIds = vis.length > 0 ? buildClosedStashInvSet(api) : null;
      for (let i = 0; i < vis.length; i++) {
        const v = vis[i];
        if (!v || v.isVisible !== true) continue;
        const invId = Number(v.inventoryId);
        if (invId !== 1 && !(invId > POE2_PLAYER_INVENTORY_COUNT)) continue;
        if (closedStashIds && closedStashIds.has(invId)) continue;
        const gw = Number(v.gridWidth ?? 0);
        const gh = Number(v.gridHeight ?? 0);
        if (gh === 1 && gw >= 2) continue;
        if (!isUiContextAncestorVisible(api, v.contextAddress, v.uiPath || '')) continue;
        _panelProbeReason = invId === 1 ? 'inventory_open' : 'stash_panel';
        _panelProbeDetail = gw > 0 && gh > 0 ? `inv#${invId} ${gw}x${gh}` : `inv#${invId}`;
        return _panelProbeReason;
      }
    } catch (_) {}
  }
  return '';
}

function resolveUiBlockReason(api, cfg, now) {
  if (cfg.orbWalkerRespectPanelCull === false) return '';
  const mode = String(cfg.orbWalkerActivationMode || 'hold_key');
  const isMouseAct = mode === 'mouse_right' || mode === 'mouse_middle' || mode === 'mouse_x1' || mode === 'mouse_x2';
  if (typeof ImGui !== 'undefined' && ImGui) {
    try {
      const io = ImGui.io;
      if (io && io.wantTextInput) return 'menu_typing';
      const itemActive = typeof ImGui.isAnyItemActive === 'function' && Boolean(ImGui.isAnyItemActive());
      if (io && io.wantCaptureMouse && itemActive) return 'menu_drag';
      if (io && io.wantCaptureMouse && isMouseAct) return 'menu_hover';
    } catch (_) {}
  }
  return probeOpenGamePanelReason(api, now);
}

export function formatOrbBlockReason(reason) {
  switch (reason) {
    case 'safe_zone':
      return 'SAFE ZONE';
    case 'cursor_item':
      return 'ITEM ON CURSOR';
    case 'menu_typing':
      return 'TYPING IN MENU';
    case 'menu_drag':
      return 'MENU WIDGET';
    case 'menu_hover':
      return 'CURSOR ON MENU';
    case 'atlas_open':
      return 'ATLAS OPEN';
    case 'chat_open':
      return 'CHAT OPEN';
    case 'passive_tree_open':
      return 'PASSIVE TREE OPEN';
    case 'skills_panel_open':
      return 'SKILLS PANEL OPEN';
    case 'world_map_open':
      return 'WORLD MAP OPEN';
    case 'inventory_open':
      return 'INVENTORY OPEN';
    case 'stash_panel':
      return 'STASH/VENDOR OPEN';
    case 'ui_panel':
      return 'GAME PANEL OPEN';
    default:
      return String(reason || '').toUpperCase();
  }
}

const ORB_SAFE_HUB_ID_RX = /^(?:g[1-6]_town|g2_13|g_endgame_town|sanctumhub|sanctum_\d+_foyer|g3_10_airlock|hideout)/i;

export function isOrbWalkerSafeZone(area) {
  if (!area || typeof area !== 'object') return false;
  if (isNonMapArea(area)) return true;
  const areaId = String(area.areaId || area.id || '').trim();
  return Boolean(areaId && ORB_SAFE_HUB_ID_RX.test(areaId));
}

function isInSafeZoneBlocked(cfg) {
  if (cfg.orbWalkerDisableInSafeZones === false) return false;
  try {
    const area = POE2Cache.getAreaInfo?.();
    return isOrbWalkerSafeZone(area);
  } catch (_) {}
  return false;
}

function readOrbActivation(cfg) {
  const mode = cfg.orbWalkerActivationMode || 'hold_key';
  if (mode === 'always') return true;
  if (typeof ImGui === 'undefined' || !ImGui) return false;

  if (mode === 'mouse_right') {
    return typeof ImGui.isMouseDown === 'function' && !!ImGui.isMouseDown(MOUSE_BTN.RIGHT);
  }
  if (mode === 'mouse_middle') {
    return typeof ImGui.isMouseDown === 'function' && !!ImGui.isMouseDown(MOUSE_BTN.MIDDLE);
  }
  if (mode === 'mouse_x1') {
    return typeof ImGui.isKeyDown === 'function' && Boolean(ImGui.Key?.MouseX1) && !!ImGui.isKeyDown(ImGui.Key.MouseX1);
  }
  if (mode === 'mouse_x2') {
    return typeof ImGui.isKeyDown === 'function' && Boolean(ImGui.Key?.MouseX2) && !!ImGui.isKeyDown(ImGui.Key.MouseX2);
  }

  let kbdBusy = false;
  try {
    const io = ImGui.io;
    if (io && io.wantTextInput) kbdBusy = true;
  } catch (_) {}
  if (kbdBusy) return mode === 'toggle_key' ? _state.toggleLatched : false;

  const key = getEffectiveOrbKey(cfg);
  if (!key) return false;
  const ctrlOk =
    !cfg.orbWalkerKeyCtrl ||
    (typeof ImGui.isKeyDown === 'function' &&
      (ImGui.isKeyDown(ImGui.Key?.LeftCtrl ?? 0) || ImGui.isKeyDown(ImGui.Key?.RightCtrl ?? 0)));
  const shiftOk =
    !cfg.orbWalkerKeyShift ||
    (typeof ImGui.isKeyDown === 'function' &&
      (ImGui.isKeyDown(ImGui.Key?.LeftShift ?? 0) || ImGui.isKeyDown(ImGui.Key?.RightShift ?? 0)));
  const altOk =
    !cfg.orbWalkerKeyAlt ||
    (typeof ImGui.isKeyDown === 'function' &&
      (ImGui.isKeyDown(ImGui.Key?.LeftAlt ?? 0) || ImGui.isKeyDown(ImGui.Key?.RightAlt ?? 0)));
  if (!ctrlOk || !shiftOk || !altOk) {
    return mode === 'toggle_key' ? _state.toggleLatched : false;
  }

  if (mode === 'toggle_key') {
    if (typeof ImGui.isKeyPressed === 'function' && ImGui.isKeyPressed(key, false)) {
      _state.toggleLatched = !_state.toggleLatched;
    }
    return _state.toggleLatched;
  }

  return typeof ImGui.isKeyDown === 'function' && !!ImGui.isKeyDown(key);
}

function fillDeadzoneResult(
  out,
  valid,
  playerScreen,
  mousePos,
  screenDist,
  radiusPx,
  insideDeadzone,
  dirX,
  dirY,
  angleDeg
) {
  if (out && typeof out === 'object') {
    out.valid = valid;
    out.playerScreen = playerScreen;
    out.mousePos = mousePos;
    out.screenDist = screenDist;
    out.radiusPx = radiusPx;
    out.insideDeadzone = insideDeadzone;
    out.dirX = dirX;
    out.dirY = dirY;
    out.angleDeg = angleDeg;
    return out;
  }
  return {
    valid,
    playerScreen,
    mousePos,
    screenDist,
    radiusPx,
    insideDeadzone,
    dirX,
    dirY,
    angleDeg,
  };
}

const _alignedMouse = { x: 0, y: 0 };

function alignOrbMouseToClientSpace(mousePos, ps) {
  if (typeof ImGui === 'undefined' || !ImGui || typeof ImGui.getMainViewport !== 'function') return mousePos;
  try {
    const vp = ImGui.getMainViewport();
    const ox = Number(vp?.pos?.x) || 0;
    const oy = Number(vp?.pos?.y) || 0;
    const vw = Number(vp?.size?.x) || 0;
    const vh = Number(vp?.size?.y) || 0;
    if ((ox === 0 && oy === 0) || !(vw > 16 && vh > 16)) return mousePos;
    const psInClient = ps.x >= -100 && ps.x <= vw + 100 && ps.y >= -100 && ps.y <= vh + 100;
    const mouseOutClient = mousePos.x < 0 || mousePos.y < 0 || mousePos.x > vw || mousePos.y > vh;
    const mouseInVp = mousePos.x >= ox && mousePos.x <= ox + vw && mousePos.y >= oy && mousePos.y <= oy + vh;
    if (psInClient && mouseOutClient && mouseInVp) {
      _alignedMouse.x = mousePos.x - ox;
      _alignedMouse.y = mousePos.y - oy;
      return _alignedMouse;
    }
  } catch (_) {}
  return mousePos;
}

function projectPlayerScreenForDeadzone(api, wx, wy, wz, out) {
  let ps = null;
  const isLiveApi = typeof POE2Cache.getRawPOE2 === 'function' && api === POE2Cache.getRawPOE2();
  const hasMatrix =
    isLiveApi &&
    typeof POE2Cache.getVerifiedProjectionMatrix === 'function' &&
    Boolean(POE2Cache.getVerifiedProjectionMatrix());
  if (isLiveApi && typeof POE2Cache.projectWorldToScreen === 'function') {
    ps = out
      ? POE2Cache.projectWorldToScreen(wx, wy, wz, _dzPlayerScreenScratch)
      : POE2Cache.projectWorldToScreen(wx, wy, wz);
  }
  if (!ps && !hasMatrix) {
    try {
      ps = api.worldToScreen(wx, wy, wz);
    } catch (_) {
      ps = null;
    }
  }
  return ps;
}

export function evaluateCursorDeadzone(
  api,
  player,
  mousePos,
  radiusPx = ORB_WALKER_DEFAULTS.orbWalkerDeadzonePx,
  out = null,
  wasInside = false,
  hysteresisPx = 0
) {
  const clampedR = clampDeadzonePx(radiusPx);
  const hyst = Math.max(0, Math.min(60, Number(hysteresisPx) || 0));
  if (!api || typeof api.worldToScreen !== 'function' || !player || !mousePos) {
    return fillDeadzoneResult(out, false, null, mousePos || null, 0, clampedR, false, 0, 0, 0);
  }
  if (!Number.isFinite(mousePos.x) || !Number.isFinite(mousePos.y)) {
    return fillDeadzoneResult(out, false, null, mousePos, 0, clampedR, false, 0, 0, 0);
  }
  const hasWorld = Number.isFinite(player.worldX) && Number.isFinite(player.worldY);
  const hasGrid = Number.isFinite(player.gridX) && Number.isFinite(player.gridY);
  if (!hasWorld && !hasGrid) {
    return fillDeadzoneResult(out, false, null, mousePos, 0, clampedR, false, 0, 0, 0);
  }
  const wx = hasWorld ? player.worldX : player.gridX * 10.87;
  const wy = hasWorld ? player.worldY : player.gridY * 10.87;
  const wz = Number.isFinite(player.worldZ)
    ? player.worldZ
    : Number.isFinite(player.terrainHeight)
      ? player.terrainHeight
      : 0;
  const ps = projectPlayerScreenForDeadzone(api, wx, wy, wz, out);
  if (!ps || ps.visible === false || !Number.isFinite(ps.x) || !Number.isFinite(ps.y)) {
    return fillDeadzoneResult(out, false, null, mousePos, 0, clampedR, false, 0, 0, 0);
  }
  const alignedMouse = alignOrbMouseToClientSpace(mousePos, ps);
  const dx = alignedMouse.x - ps.x;
  const dy = alignedMouse.y - ps.y;
  const dist = Math.hypot(dx, dy);
  const inv = dist > 1e-4 ? 1 / dist : 0;
  let deg = (Math.atan2(-dy, dx) * 180) / Math.PI;
  if (deg < 0) deg += 360;
  const inside = wasInside ? dist <= clampedR + hyst : dist <= clampedR;
  return fillDeadzoneResult(out, true, ps, alignedMouse, dist, clampedR, inside, dx * inv, dy * inv, deg);
}

const MONSTER_BUBBLE_MOD_RX =
  /ProximityShield|ProximalTangibility|TemporalBubble|ManaSiphoner|proximal_tangibility|proximity_shield|mana_siphoner|temporal_bubble/i;

export function applyAimFloorFromPlayer(playerScreen, mousePos, vpH = 1080, lastValidDir = null) {
  if (
    !playerScreen ||
    !mousePos ||
    !Number.isFinite(playerScreen.x) ||
    !Number.isFinite(playerScreen.y) ||
    !Number.isFinite(mousePos.x) ||
    !Number.isFinite(mousePos.y)
  ) {
    return mousePos;
  }
  const floorPx = Math.max(48, (Number.isFinite(Number(vpH)) && Number(vpH) > 0 ? Number(vpH) : 1080) * 0.08);
  const dx = mousePos.x - playerScreen.x;
  const dy = mousePos.y - playerScreen.y;
  const dist = Math.hypot(dx, dy);
  if (dist >= floorPx) return mousePos;

  let ux = 0;
  let uy = 0;
  if (dist >= 1e-2) {
    ux = dx / dist;
    uy = dy / dist;
  } else if (lastValidDir && Number.isFinite(lastValidDir.x) && Number.isFinite(lastValidDir.y)) {
    const lm = Math.hypot(lastValidDir.x, lastValidDir.y);
    if (lm > 1e-4) {
      ux = lastValidDir.x / lm;
      uy = lastValidDir.y / lm;
    }
  }
  if (ux === 0 && uy === 0) return mousePos;
  return { x: playerScreen.x + ux * floorPx, y: playerScreen.y + uy * floorPx };
}

export function shouldStepInsideMonsterBubble(entity) {
  if (!entity || typeof entity !== 'object') return false;
  if (entity.cannotBeDamagedOutsideRadius === true) return true;
  const hay = `${entity.name || ''} ${entity.renderName || ''}`;
  if (hay && MONSTER_BUBBLE_MOD_RX.test(hay)) return true;
  const mods =
    typeof POE2Cache.getEntityModStrings === 'function'
      ? POE2Cache.getEntityModStrings(entity)
      : Array.isArray(entity.mods)
        ? entity.mods
        : Array.isArray(entity.affixes)
          ? entity.affixes
          : [];
  for (let i = 0; i < mods.length; i++) {
    const m = mods[i];
    const s = typeof m === 'string' ? m : String(m?.name || m?.id || m?.displayName || '');
    if (s && MONSTER_BUBBLE_MOD_RX.test(s)) return true;
  }
  const buffs = Array.isArray(entity.buffs) ? entity.buffs : [];
  for (let i = 0; i < buffs.length; i++) {
    const b = buffs[i];
    const s = typeof b === 'string' ? b : String(b?.name || b?.id || '');
    if (s && MONSTER_BUBBLE_MOD_RX.test(s)) return true;
  }
  return false;
}

const INVULN_BUFF_RX = /invulnerab|cannot_be_damaged|abyss_lightless_well_immune|immune_to_damage/i;
const ENCOUNTER_DAEMON_PATH_RX =
  /ReaperBoss[/\\]Objects[/\\]DarknessDaemon|BitterGuyWifeChasingDaemon|DeliriumSkillDaemonMonster|InvisibleFire|MoveDaemon|GroundOnDeath.*DaemonParent|Archnemesis[/\\].*WalkerDaemon/i;
const RELOAD_CLIP_RX = /reload/i;

const EMERGE_ACTION_NAME_RX = /(?:^|[_a-z])Emerge(?:$|[_A-Z])|(?:^|_)emerge(?:$|_)/;

export function isMonsterEmerging(e) {
  if (!e || typeof e !== 'object') return false;
  const sid = e.activeSkillId || e.currentActionTypeId || e.actionId || 0;
  if (sid > 0 && classifyBossBasicActionId(sid) === 'emerge') return true;
  const aname = String(e.currentActionName || e.animationName || '');
  return Boolean(aname && EMERGE_ACTION_NAME_RX.test(aname));
}

export function isEntityInvulnerable(e) {
  if (!e || typeof e !== 'object') return false;
  if (e.cannotBeDamaged || e.cannotBeDamagedByNonPlayer || e.isHiddenMonster) return true;
  if (isMonsterEmerging(e)) return true;
  if (readCombatStat(e, POE2_STAT_IDS.UNTARGETABLE_BY_MONSTER_AI) > 0) return true;
  if (readCombatStat(e, POE2_STAT_IDS.BASE_CANNOT_BE_DAMAGED) > 0) return true;
  const pathHay = String(e.baseEntityPath || e.path || e.name || '');
  if (pathHay && ENCOUNTER_DAEMON_PATH_RX.test(pathHay)) return true;
  if (Array.isArray(e.buffs)) {
    for (let i = 0; i < e.buffs.length; i++) {
      const b = e.buffs[i];
      const nm = typeof b === 'string' ? b : String(b?.name || b?.id || '');
      if (nm && INVULN_BUFF_RX.test(nm)) return true;
    }
  }
  return false;
}

export function isCombatHostile(e) {
  if (!e || !isValidServerEntityId(e.id) || e.isLocalPlayer === true) return false;
  if (liveHostileReason(e) !== WHY.OK) return false;
  if (e.entityType && e.entityType !== 'Monster') return false;
  if (e.isAlive === false || e.isDead === true) return false;
  if (e.isTargetable === false || e.isHostile === false || e.hiddenFromPlayer === true) return false;
  if (
    e.isFriendly === true ||
    e.isAllied === true ||
    e.isMine === true ||
    e.entityType === 'MonsterFriendly' ||
    e.entitySubtype === 'MonsterFriendly' ||
    e.reaction === 1
  ) {
    return false;
  }
  if (Number.isFinite(e.healthMax) && e.healthMax > 0 && Number.isFinite(e.healthCurrent) && e.healthCurrent <= 0) {
    return false;
  }
  if (!Number.isFinite(e.gridX) || !Number.isFinite(e.gridY)) return false;
  if (isFriendlyMonsterNpcEntity(e)) return false;
  if (isPassiveBoneWallEntity(e)) return false;
  if (isEntityInvulnerable(e)) return false;
  return true;
}

function checkCachedLineOfFire(api, player, entity, maxDist, nowMs) {
  if (!api || typeof api.hasLineOfFire !== 'function') return true;
  const eid = Number(entity.id) || 0;
  if (eid > 0) {
    const hit = _lofCache.get(eid);
    if (hit && nowMs >= hit.at && nowMs - hit.at < LOF_CACHE_TTL_MS) {
      return hit.ok;
    }
  }
  let ok;
  try {
    ok = Boolean(api.hasLineOfFire(player.gridX, player.gridY, entity.gridX, entity.gridY, maxDist));
  } catch (_) {
    ok = true;
  }
  if (eid > 0) {
    const old = _lofCache.get(eid);
    if (old) {
      old.ok = ok;
      old.at = nowMs;
    } else {
      if (_lofCache.size >= LOF_CACHE_MAX) _lofCache.clear();
      _lofCache.set(eid, { ok, at: nowMs });
    }
  }
  return ok;
}

const TARGET_DWELL_STICKY_MS = 600;
const _targetLosLock = createTargetLosLock();
function resetTargetLosLock() {
  _targetLosLock.reset();
}

function scoreCandidateByPriority(e, cursorDistPx, gDist, snapPx, priority, preferHighRarity, nowMs, lofPenalty) {
  const rarity = Number(e.rarity) || 0;
  const maxHp = Math.max(1, Number(e.healthMax) || 1);
  const hpFrac =
    Number.isFinite(Number(e.healthCurrent)) && Number(e.healthMax) > 0
      ? Math.max(0, Math.min(1, Number(e.healthCurrent) / maxHp))
      : 1.0;
  const stickyActive =
    _state.lastTargetId > 0 &&
    e.id === _state.lastTargetId &&
    cursorDistPx <= snapPx * 1.25 &&
    (nowMs - _state.lastTargetLockedAt <= TARGET_DWELL_STICKY_MS || _state.lastTargetLockedAt === 0);
  const stickyBonus = stickyActive && !_targetLosLock.isDropped(e.id) ? -42 : 0;

  if (priority === 'boss_rare') {
    const rBonus = rarity >= 3 ? -320 : rarity === 2 ? -180 : rarity === 1 ? -40 : 0;
    return cursorDistPx * 0.45 + gDist * 0.7 + rBonus + stickyBonus + lofPenalty;
  }
  if (priority === 'lowest_hp') {
    const rBonus = preferHighRarity ? (rarity >= 3 ? -45 : rarity === 2 ? -20 : 0) : 0;
    return hpFrac * 240 + cursorDistPx * 0.35 + gDist * 0.4 + rBonus + stickyBonus + lofPenalty;
  }
  if (priority === 'closest_threat') {
    const rBonus = preferHighRarity ? (rarity >= 3 ? -45 : rarity === 2 ? -20 : 0) : 0;
    return gDist * 3.0 + cursorDistPx * 0.25 + rBonus + stickyBonus + lofPenalty;
  }
  if (priority === 'highest_max_hp') {
    const logHp = Math.log10(maxHp + 10) * 65;
    return -logHp + cursorDistPx * 0.4 + gDist * 0.4 + stickyBonus + lofPenalty;
  }
  const rarityBonus = preferHighRarity ? (rarity >= 3 ? -70 : rarity === 2 ? -35 : 0) : 0;
  return cursorDistPx + gDist * 0.6 + rarityBonus + stickyBonus + lofPenalty;
}

export function predictTargetVelocityLeadScreen(entityId, screenPos, nowMs, leadMs = 110) {
  if (!screenPos || !Number.isFinite(screenPos.x) || !Number.isFinite(screenPos.y)) return screenPos;
  const eid = Number(entityId) || 0;
  if (eid <= 0) return screenPos;
  const prev = _targetVelMap.get(eid);
  if (!prev || nowMs <= prev.at || nowMs - prev.at > 400) {
    if (_targetVelMap.size >= TARGET_VEL_MAX) _targetVelMap.clear();
    _targetVelMap.set(eid, { x: screenPos.x, y: screenPos.y, vx: 0, vy: 0, at: nowMs });
    return screenPos;
  }
  const dtSec = Math.max(0.012, (nowMs - prev.at) / 1000);
  const rawVx = (screenPos.x - prev.x) / dtSec;
  const rawVy = (screenPos.y - prev.y) / dtSec;
  const rawSpd = Math.hypot(rawVx, rawVy);
  if (rawSpd > 1400) {
    prev.x = screenPos.x;
    prev.y = screenPos.y;
    prev.vx = 0;
    prev.vy = 0;
    prev.at = nowMs;
    return screenPos;
  }
  prev.vx = prev.vx * 0.6 + rawVx * 0.4;
  prev.vy = prev.vy * 0.6 + rawVy * 0.4;
  prev.x = screenPos.x;
  prev.y = screenPos.y;
  prev.at = nowMs;
  const leadSec = Math.max(0, Math.min(0.22, (Number(leadMs) || 110) / 1000));
  let lx = prev.vx * leadSec;
  let ly = prev.vy * leadSec;
  const lMag = Math.hypot(lx, ly);
  if (lMag > 85) {
    const s = 85 / lMag;
    lx *= s;
    ly *= s;
  }
  _leadOut.x = screenPos.x + lx;
  _leadOut.y = screenPos.y + ly;
  return _leadOut;
}

export function selectCursorConeTarget(api, player, entities, dzInfo, rawCfg = ORB_WALKER_DEFAULTS) {
  const cfg = rawCfg || ORB_WALKER_DEFAULTS;
  if (
    !api ||
    !player ||
    !Number.isFinite(player.gridX) ||
    !Number.isFinite(player.gridY) ||
    !Array.isArray(entities) ||
    entities.length === 0
  ) {
    return null;
  }
  const maxDist = Math.max(25, Number(cfg.orbWalkerMaxTargetDist) || 160);
  const snapPx = Math.max(30, Number(cfg.orbWalkerCursorSnapPx) || 145);
  const halfAngleRad = (Math.max(8, Math.min(85, Number(cfg.orbWalkerConeHalfAngleDeg) || 32)) * Math.PI) / 180;
  const minCos = Math.cos(halfAngleRad);
  const preferHighRarity = cfg.orbWalkerPreferBossRare !== false;
  const priority = String(cfg.orbWalkerTargetPriority || 'cursor');
  const hasRay = !!(dzInfo && dzInfo.valid && dzInfo.screenDist > 8);
  const mode = cfg.orbWalkerAimMode || 'cursor_cone';
  const defaultWz = Number.isFinite(player.worldZ)
    ? player.worldZ
    : Number.isFinite(player.terrainHeight)
      ? player.terrainHeight
      : 0;

  _targetCandBuf.length = 0;
  _targetCoordBuf.length = 0;
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!isCombatHostile(e)) continue;
    const gDist = Math.hypot(e.gridX - player.gridX, e.gridY - player.gridY);
    if (gDist > maxDist) continue;
    const ewx = Number.isFinite(e.worldX) ? e.worldX : e.gridX * 10.87;
    const ewy = Number.isFinite(e.worldY) ? e.worldY : e.gridY * 10.87;
    const ewz = Number.isFinite(e.worldZ) ? e.worldZ : defaultWz;
    const ci = _targetCandBuf.length;
    let cand = _targetCandPool[ci];
    if (!cand) {
      cand = { entity: null, gDist: 0, wx: 0, wy: 0, wz: 0 };
      _targetCandPool[ci] = cand;
    }
    cand.entity = e;
    cand.gDist = gDist;
    cand.wx = ewx;
    cand.wy = ewy;
    cand.wz = ewz;
    _targetCandBuf.push(cand);
    _targetCoordBuf.push(ewx, ewy, ewz);
  }
  if (_targetCandBuf.length === 0) return null;

  const isLiveApi = typeof POE2Cache.getRawPOE2 === 'function' && api === POE2Cache.getRawPOE2();
  const hasMatrix =
    isLiveApi &&
    typeof POE2Cache.getVerifiedProjectionMatrix === 'function' &&
    Boolean(POE2Cache.getVerifiedProjectionMatrix());
  let batchOut = null;
  if (!hasMatrix && typeof api.worldToScreenBatch === 'function') {
    try {
      const res = api.worldToScreenBatch(_targetCoordBuf);
      if (Array.isArray(res) && res.length >= _targetCandBuf.length) {
        batchOut = res;
      }
    } catch (_) {
      batchOut = null;
    }
  }

  const nowMs = Date.now();
  let bestEntity = null;
  let bestDist = 0;
  let bestSx = 0;
  let bestSy = 0;
  let bestCursorPx = Infinity;
  let bestScore = Infinity;

  for (let i = 0; i < _targetCandBuf.length; i++) {
    const cand = _targetCandBuf[i];
    const e = cand.entity;
    const gDist = cand.gDist;

    let es = null;
    if (hasMatrix) {
      es = POE2Cache.projectWorldToScreen(cand.wx, cand.wy, cand.wz, _projScratch);
    } else if (batchOut) {
      es = batchOut[i];
    } else if (typeof api.worldToScreen === 'function') {
      try {
        es = api.worldToScreen(cand.wx, cand.wy, cand.wz);
      } catch (_) {
        es = null;
      }
    }
    if (!es || es.visible === false || !Number.isFinite(es.x) || !Number.isFinite(es.y)) continue;

    const cursorDistPx =
      dzInfo && dzInfo.mousePos ? Math.hypot(es.x - dzInfo.mousePos.x, es.y - dzInfo.mousePos.y) : Infinity;

    let inCone = false;
    if (hasRay && dzInfo.playerScreen) {
      const vx = es.x - dzInfo.playerScreen.x;
      const vy = es.y - dzInfo.playerScreen.y;
      const vLen = Math.hypot(vx, vy);
      if (vLen > 1e-3) {
        const dot = (vx * dzInfo.dirX + vy * dzInfo.dirY) / vLen;
        if (dot >= minCos) inCone = true;
      }
    }

    if (mode === 'cursor_target_only') {
      if (cursorDistPx > snapPx) continue;
    } else if (cursorDistPx > snapPx && !inCone) {
      continue;
    }

    if (targetSetAside.isSetAside(e, nowMs)) continue;
    const hasLof = checkCachedLineOfFire(api, player, e, maxDist, nowMs);
    if (e.id === _state.lastTargetId) _targetLosLock.observe(e.id, hasLof, nowMs);
    const lofPenalty = hasLof ? 0 : 260;
    const score = scoreCandidateByPriority(
      e,
      cursorDistPx,
      gDist,
      snapPx,
      priority,
      preferHighRarity,
      nowMs,
      lofPenalty
    );
    if (score < bestScore) {
      bestScore = score;
      bestEntity = e;
      bestDist = gDist;
      bestSx = es.x;
      bestSy = es.y;
      bestCursorPx = cursorDistPx;
    }
  }
  for (let i = 0; i < _targetCandBuf.length; i++) _targetCandBuf[i].entity = null;
  _targetCandBuf.length = 0;
  _targetCoordBuf.length = 0;
  if (!bestEntity) return null;
  return { entity: bestEntity, distance: bestDist, screenPos: { x: bestSx, y: bestSy }, cursorDistPx: bestCursorPx };
}

function selectNearestHostile(api, player, entities, maxDist, nowMs = Date.now()) {
  let best = null;
  let bestScore = Infinity;
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!isCombatHostile(e)) continue;
    const d = Math.hypot(e.gridX - player.gridX, e.gridY - player.gridY);
    if (d > maxDist) continue;
    if (targetSetAside.isSetAside(e, nowMs)) continue;
    const lofPen = checkCachedLineOfFire(api, player, e, maxDist, nowMs) ? 0 : NEAREST_NO_LINE_OF_FIRE_PENALTY;
    const score = d + lofPen;
    if (score < bestScore) {
      bestScore = score;
      best = { entity: e, distance: d, screenPos: null, cursorDistPx: 0 };
    }
  }
  return best;
}

const ORB_HARD_CC_NON_FREEZE_BUFFS = new Set([
  'stunned',
  'heavy_stun',
  'heavy_stunned',
  'stun_display_buff',
  'petrified',
  'petrification_statue_gaze',
  'electrocuted',
  'electrocute_display_buff',
  'pinned',
]);

function isPlayerHardCrowdControlled(player) {
  if (isPlayerFrozenEffective(player)) return true;
  const buffs = Array.isArray(player?.buffs) ? player.buffs : null;
  if (!buffs || buffs.length === 0) return false;
  for (let i = 0; i < buffs.length; i++) {
    const b = buffs[i];
    if (!b || (typeof b === 'object' && b.buffType === 4)) continue;
    const raw = String(typeof b === 'string' ? b : b.name || b.id || '').toLowerCase();
    if (!raw) continue;
    const tail = raw.includes('/') ? raw.slice(raw.lastIndexOf('/') + 1) : raw;
    if (ORB_HARD_CC_NON_FREEZE_BUFFS.has(raw) || ORB_HARD_CC_NON_FREEZE_BUFFS.has(tail)) return true;
  }
  return false;
}

function haltOrbWalkerMotion(stopCast = false) {
  let stoppedAction = false;
  if (_state.wasMoving || _state.moveSentDuringHold || _state.pendingWasdStop) {
    try {
      if (_state.lastMoveTransport === 'legacy_01b7') {
        if (stopCast || (_state.wasMoving && !POE2Cache.channelHoldActive)) {
          sendStopAction();
          stoppedAction = true;
        }
      } else {
        stopMovement(ORB_WALKER_LOCK_SOURCE);
      }
    } catch (_) {}
    _state.wasMoving = false;
    _state.moveSentDuringHold = false;
    _state.pendingWasdStop = false;
    _state.lastMoveSlid = false;
    resetPreflightState();
  }
  POE2Cache.releaseMovementLock?.(ORB_WALKER_LOCK_SOURCE);
  _state.wasInWindup = false;
  _state.emptyReloadSince = 0;
  _state.windupSawCombatAnim = false;
  if (stopCast && _state.wasEngaged) {
    try {
      resetChannel('orb-walker-release');
      if (!stoppedAction) sendStopAction();
    } catch (_) {}
    _state.wasEngaged = false;
  }
}

const ORB_NON_COMBAT_ANIM_RX = /^(?:idle|run|walk|move|stand|wait|none|(?:cannon)?(?:float)?dodgeroll)/i;
const ORB_WINDUP_RTT_GRACE_MS = 55;
const ORB_WINDUP_BACKSWING_FRAC = 0.6;
const _orbSkillFlagsScratch = {
  unrollable: false,
  noCancelBeforeContact: false,
  usableWhileMoving: false,
  canCancelActions: false,
  isChannel: false,
  isTravel: false,
  uninterruptible: false,
  queueTimeMs: 400,
  skillKind: '',
};

export function isPlayerReloadingCrossbow(player) {
  const anim = String(player?.actionSkillName || player?.animationName || player?.currentActionName || '');
  if (anim && RELOAD_CLIP_RX.test(anim)) return true;
  const xbow = typeof POE2Cache.getCrossbowAmmo === 'function' ? POE2Cache.getCrossbowAmmo() : null;
  if (xbow && xbow.loaded && Number(xbow.loaded.maxBolts) > 0 && Number(xbow.loaded.bolts) === 0) {
    return true;
  }
  return false;
}

export function isOrbWindupActive(
  player,
  now,
  windupUntil,
  windupStartedAt = 0,
  windupBaseMs = 160,
  sawCombatAnim = true,
  lastCastUsableWhileMoving = false
) {
  if (!(windupUntil > 0)) return false;
  const started = windupStartedAt > 0 ? windupStartedAt : windupUntil - Math.max(40, windupBaseMs || 160);
  const elapsed = now >= started ? now - started : 0;
  const dur = Number(player?.animationDuration);
  const prog = Number(player?.animationProgress);
  const hasLiveClip = Number.isFinite(dur) && dur >= 0.08 && dur <= 5.0 && Number.isFinite(prog) && prog >= 0;
  const animName = String(player?.actionSkillName || player?.animationName || player?.currentActionName || '');
  const isReloadClip = Boolean(animName && RELOAD_CLIP_RX.test(animName));
  const liveClipCapMs = hasLiveClip && !ORB_NON_COMBAT_ANIM_RX.test(animName) ? dur * 1000 * 1.15 : 0;
  const hardCapMs = Math.max((windupBaseMs || 160) * 2.5, 650, liveClipCapMs);
  if (elapsed >= hardCapMs) return false;
  if (elapsed < ACTION_START_LOCKOUT_MS) {
    return true;
  }
  if (!isReloadClip && lastCastUsableWhileMoving) {
    return false;
  }

  const skillKey = String(player?.actionSkillName || player?.currentActionName || player?.animationName || '');
  const flags = skillKey ? lookupSkillCombatFlags(skillKey, _orbSkillFlagsScratch) : null;
  if (!isReloadClip && flags && flags.usableWhileMoving && !flags.noCancelBeforeContact && !flags.uninterruptible) {
    return false;
  }

  if (elapsed < ORB_WINDUP_RTT_GRACE_MS) {
    return now < windupUntil;
  }

  if (hasLiveClip) {
    if (animName && !isReloadClip && ORB_NON_COMBAT_ANIM_RX.test(animName)) {
      return sawCombatAnim ? false : now < windupUntil;
    }
    const backswingFrac = isReloadClip
      ? 0.9
      : flags && (flags.noCancelBeforeContact || flags.uninterruptible)
        ? 0.75
        : ORB_WINDUP_BACKSWING_FRAC;
    return prog / dur < backswingFrac;
  }
  return now < windupUntil;
}

export function canOrbCancelRollWithAttack(player, now, cfg = ORB_WALKER_DEFAULTS) {
  if (!cfg || cfg.orbWalkerCancelRollRecovery !== true || !player) return false;
  const animStr = String(player.animationName || player.currentActionName || '');
  if (!animStr || !MANUAL_DODGE_ROLL_ANIM_RX.test(animStr)) return false;
  const dur = Number(player.animationDuration);
  const prog = Number(player.animationProgress);
  if (!(Number.isFinite(dur) && dur >= 0.4 && Number.isFinite(prog) && prog >= 0)) return false;
  const durMs = dur * 1000;
  const startMs = now - prog * 1000;
  const res = canActionStartNow(
    { skillName: 'orb_attack', isMove: false, isInteract: false, isDodgeRoll: false, pressFlag: true },
    {
      skillName: animStr,
      startMs,
      durationMs: durMs,
      isDodgeRoll: true,
      contactFrac: 0.72,
      allowDodgeRollCancel: true,
    },
    now
  );
  return res.canStart;
}

function observeWindupCombatAnim(player, now = Date.now()) {
  if (!(_state.windupUntil > 0) || _state.windupSawCombatAnim) return;
  const dur = Number(player?.animationDuration);
  const prog = Number(player?.animationProgress);
  if (Number.isFinite(dur) && dur >= 0.08 && dur <= 5.0 && Number.isFinite(prog) && prog >= 0) {
    const animName = String(player?.actionSkillName || player?.animationName || player?.currentActionName || '');
    if (animName && !ORB_NON_COMBAT_ANIM_RX.test(animName)) {
      _state.windupSawCombatAnim = true;
      if (!_state.rttSampledThisCast && _state.windupStartedAt > 0 && now >= _state.windupStartedAt) {
        _state.rttSampledThisCast = true;
        const sample = now - _state.windupStartedAt;
        if (sample >= 10 && sample <= 260) {
          _state.rttEmaMs = _state.rttSampleCount > 0 ? _state.rttEmaMs * 0.75 + sample * 0.25 : sample;
          POE2Cache.rttEmaMs = Math.round(_state.rttEmaMs);
          _state.rttSampleCount++;
        }
      }
    }
  }
}

export function resolveAdaptiveWindupMs(baseWindupMs, player, cfg = ORB_WALKER_DEFAULTS) {
  const base = Math.max(40, Math.min(600, Number(baseWindupMs) || 160));
  const extraMs = Math.max(-40, Math.min(80, Number(cfg?.orbWalkerExtraWindupMs) || 0));
  const pingLead = getEffectivePingLeadMs();
  const applyLatency = (ms, hi = 1800) => Math.max(40, Math.min(hi, Math.round(ms + extraMs - pingLead)));
  if (!player || cfg?.orbWalkerAutoAdaptWindup === false) return applyLatency(base, 680);

  const statMap = typeof POE2Cache.getStatMap === 'function' ? POE2Cache.getStatMap() : null;
  const zeroActSpd = readCombatStat(player, POE2_STAT_IDS.ZERO_ACTION_SPEED, statMap) > 0;
  const actionSpdPct = readCombatStat(player, POE2_STAT_IDS.VIRTUAL_ACTION_SPEED_PCT, statMap);
  const addedAtkMs = readCombatStat(player, POE2_STAT_IDS.TOTAL_ATTACK_TIME_ADD_MS, statMap);
  if (zeroActSpd) return 1800;

  const castMeta = typeof getLastRotationCastMeta === 'function' ? getLastRotationCastMeta() : null;
  if (castMeta && castMeta.useTimeMs > 0 && castMeta.castAt > 0 && Date.now() - castMeta.castAt < 8000) {
    const rate = Math.max(0.25, Math.min(3.0, 1 + actionSpdPct / 100));
    return applyLatency((castMeta.useTimeMs / rate) * 0.55);
  }

  if (addedAtkMs > 0) {
    const mhBaseMs = readCombatStat(player, POE2_STAT_IDS.MAIN_HAND_BASE_ATTACK_DURATION_MS, statMap) || base / 0.6;
    const mhSpdPct = readCombatStat(player, POE2_STAT_IDS.MAIN_HAND_ATTACK_SPEED_PCT, statMap);
    const wallSec = computeWallClockActionDurationSec({
      baseMs: mhBaseMs,
      speedPct: mhSpdPct,
      addedMs: addedAtkMs,
      actionSpeedPct: actionSpdPct,
    });
    if (Number.isFinite(wallSec) && wallSec > 0) {
      return applyLatency(wallSec * 1000 * 0.6);
    }
  }

  const spellBaseMs = readCombatStat(player, POE2_STAT_IDS.BASE_SPELL_CAST_TIME_MS, statMap);
  const castSpdPct = readCombatStat(player, POE2_STAT_IDS.CAST_SPEED_PCT_DISPLAY, statMap);
  if ((castMeta?.isSpell || spellBaseMs > 0) && (spellBaseMs > 0 || castSpdPct !== 0)) {
    const wallSec = computeWallClockActionDurationSec({
      baseMs: spellBaseMs > 0 ? spellBaseMs : base / 0.58,
      speedPct: castSpdPct,
      addedMs: 0,
      actionSpeedPct: actionSpdPct,
    });
    if (Number.isFinite(wallSec) && wallSec > 0) {
      return applyLatency(wallSec * 1000 * 0.58, 1200);
    }
  }

  if (actionSpdPct !== 0) {
    const rate = Math.max(0.25, Math.min(3.0, 1 + actionSpdPct / 100));
    return applyLatency(base / rate, 1200);
  }

  const spd = Number(player.animCtrlSpeedMult);
  if (Number.isFinite(spd) && spd >= 0.35 && spd <= 3.0 && Math.abs(spd - 1.0) >= 0.04) {
    return applyLatency(base / spd, 750);
  }
  const buffs = Array.isArray(player.buffs) ? player.buffs : [];
  let mult = 1.0;
  let slowed = false;
  let hasted = false;
  for (let i = 0; i < buffs.length; i++) {
    const b = buffs[i];
    if (!b) continue;
    const isFlask = typeof b === 'object' && b.buffType === 4;
    const nm = String(typeof b === 'string' ? b : b.name || '').toLowerCase();
    if (!nm) continue;
    const isSlowSafe =
      isFlask ||
      nm.includes('immune') ||
      nm.includes('unaffected') ||
      nm.includes('was_just_frozen') ||
      nm.startsWith('flask_') ||
      nm.includes('_flask_');
    if (!slowed && !isSlowSafe && (nm.includes('chill') || nm.includes('temporal_chains') || nm.includes('frozen'))) {
      slowed = true;
      mult *= 1.25;
    } else if (!hasted && (nm.includes('onslaught') || nm.includes('haste') || nm.includes('tailwind'))) {
      hasted = true;
      mult *= 0.88;
    }
  }
  return applyLatency(base * mult, 550);
}

const WALL_SLIDE_ANGLES = Object.freeze([
  0.2094, -0.2094, 0.4189, -0.4189, 0.6283, -0.6283, 0.8378, -0.8378, 1.0821, -1.0821, 1.309, -1.309, 1.4835, -1.4835,
]);
const WALL_SLIDE_ANGLES_POS = Object.freeze([
  0.2094, 0.4189, 0.6283, 0.8378, 1.0821, 1.309, 1.4835, -0.2094, -0.4189, -0.6283, -0.8378, -1.0821, -1.309, -1.4835,
]);
const WALL_SLIDE_ANGLES_NEG = Object.freeze([
  -0.2094, -0.4189, -0.6283, -0.8378, -1.0821, -1.309, -1.4835, 0.2094, 0.4189, 0.6283, 0.8378, 1.0821, 1.309, 1.4835,
]);

function pickSlideAngleOrder(preferredSlideSign) {
  if (preferredSlideSign > 0) return WALL_SLIDE_ANGLES_POS;
  if (preferredSlideSign < 0) return WALL_SLIDE_ANGLES_NEG;
  return WALL_SLIDE_ANGLES;
}

function peekAlreadyCachedEntities() {
  const map = POE2Cache && POE2Cache.cachedEntitiesMap;
  if (!map || typeof map.values !== 'function' || map.size === 0) return [];
  let best = [];
  for (const entry of map.values()) {
    const list = Array.isArray(entry) ? entry : Array.isArray(entry?.list) ? entry.list : null;
    if (list && list.length > best.length) best = list;
  }
  return best;
}

function getOrbObstacleTester(api, pgx, pgy) {
  if (!api) return null;
  const isLiveApi = typeof POE2Cache.getRawPOE2 === 'function' && api === POE2Cache.getRawPOE2();
  const hasAabbFn = typeof api.getCollisionAABBs === 'function';
  if (!isLiveApi && !hasAabbFn) return null;
  const now = Date.now();
  if (_orbObsTester && _orbObsTesterApi === api && now >= _orbObsTesterAt && now - _orbObsTesterAt < 150) {
    return _orbObsTester;
  }
  const ents = isLiveApi ? peekAlreadyCachedEntities() : [];
  if (!hasAabbFn && ents.length === 0) return null;
  const obs = collectWorldObstacles(api, ents, {
    playerX: pgx,
    playerY: pgy,
    maxDistance: 55,
    includeMonsters: false,
    bodyPad: 1,
    now,
  });
  _orbObsTester = obs.length > 0 ? createObstacleTester(obs) : null;
  _orbObsTesterAt = now;
  _orbObsTesterApi = api;
  return _orbObsTester;
}

function makeWalkProbe(api, player = null) {
  const useCache =
    typeof POE2Cache.isWalkableCached === 'function' &&
    typeof POE2Cache.getRawPOE2 === 'function' &&
    api === POE2Cache.getRawPOE2();
  const pgx = Number(player?.gridX);
  const pgy = Number(player?.gridY);
  const obsTester = Number.isFinite(pgx) && Number.isFinite(pgy) ? getOrbObstacleTester(api, pgx, pgy) : null;
  const hasHardObs = Boolean(obsTester && obsTester.hardCount > 0);
  const nibReader = createTerrainNibbleReader(api);
  return (gx, gy) => {
    try {
      const ix = Math.floor(gx);
      const iy = Math.floor(gy);
      const terrainOk = nibReader
        ? nibReader.isPlayerWalkable(ix, iy)
        : useCache
          ? Boolean(POE2Cache.isWalkableCached(gx, gy, api))
          : Boolean(api.isWalkable(ix, iy));
      if (!terrainOk) return false;
      if (hasHardObs && obsTester.isHardBlocked(ix, iy)) return false;
      return true;
    } catch (_) {
      return true;
    }
  };
}

function rayMarchWalkableDist(isWalk, pgx, pgy, ux, uy, maxDist) {
  let lastWalk = 0;
  let blocked = false;
  for (let d = 2; d <= maxDist; d += 2) {
    if (!isWalk(pgx + ux * d, pgy + uy * d)) {
      blocked = true;
      break;
    }
    lastWalk = d;
  }
  return { dist: blocked ? Math.max(0, lastWalk - 1) : lastWalk, blocked };
}

export function clampClickMoveTarget(api, player, dx, dy, wallSlideEnabled = true, preferredSlideSign = 0) {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null;
  const len = Math.hypot(dx, dy);
  if (len <= 1e-4) return { dx: 0, dy: 0, slid: false, blocked: true, slideSign: 0 };

  const ux = dx / len;
  const uy = dy / len;
  const desiredHorizon = Math.max(14, Math.min(32, len));
  if (!api || typeof api.isWalkable !== 'function' || !player) {
    return {
      dx: Math.round(ux * desiredHorizon),
      dy: Math.round(uy * desiredHorizon),
      slid: false,
      blocked: false,
      slideSign: 0,
    };
  }
  const pgx = Number(player.gridX);
  const pgy = Number(player.gridY);
  if (!Number.isFinite(pgx) || !Number.isFinite(pgy)) {
    return {
      dx: Math.round(ux * desiredHorizon),
      dy: Math.round(uy * desiredHorizon),
      slid: false,
      blocked: false,
      slideSign: 0,
    };
  }

  const isWalk = makeWalkProbe(api, player);
  const direct = rayMarchWalkableDist(isWalk, pgx, pgy, ux, uy, desiredHorizon);
  if (direct.dist >= 4) {
    return {
      dx: Math.round(ux * direct.dist),
      dy: Math.round(uy * direct.dist),
      slid: false,
      blocked: false,
      slideSign: 0,
    };
  }

  const probeDist = Math.min(18, Math.max(6, len));
  if (!POE2Cache.inLoadingTransition) {
    const snapped = snapToWalkableTowardPlayer(api, pgx, pgy, pgx + ux * probeDist, pgy + uy * probeDist, 6);
    if (snapped && snapped.safe !== false && Number.isFinite(snapped.x) && Number.isFinite(snapped.y)) {
      const sdx = snapped.x - pgx;
      const sdy = snapped.y - pgy;
      const sLen = Math.hypot(sdx, sdy);
      if (sLen >= 3 && sdx * ux + sdy * uy > 1.5) {
        return {
          dx: Math.round(sdx),
          dy: Math.round(sdy),
          slid: true,
          blocked: false,
          slideSign: sdx * uy - sdy * ux >= 0 ? -1 : 1,
        };
      }
    }
  }

  if (wallSlideEnabled) {
    const angles = pickSlideAngleOrder(preferredSlideSign);
    let bestAngle = 0;
    let bestRun = 0;
    let bestScore = 0;
    let bestRx = 0;
    let bestRy = 0;
    for (let i = 0; i < angles.length; i++) {
      const a = angles[i];
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const rx = ux * ca - uy * sa;
      const ry = ux * sa + uy * ca;
      const run = rayMarchWalkableDist(isWalk, pgx, pgy, rx, ry, 18);
      if (run.dist < 4) continue;
      const sign = a >= 0 ? 1 : -1;
      const score = run.dist + (preferredSlideSign !== 0 && sign === preferredSlideSign ? 2 : 0);
      if (score > bestScore) {
        bestScore = score;
        bestRun = run.dist;
        bestAngle = a;
        bestRx = rx;
        bestRy = ry;
      }
    }
    if (bestRun >= 4) {
      return {
        dx: Math.round(bestRx * bestRun),
        dy: Math.round(bestRy * bestRun),
        slid: true,
        blocked: false,
        slideSign: bestAngle >= 0 ? 1 : -1,
      };
    }
  }

  return { dx: 0, dy: 0, slid: false, blocked: true, slideSign: 0 };
}

export function resolveWalkableMoveDelta(api, player, dx, dy, wallSlideEnabled = true, preferredSlideSign = 0) {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null;
  const len = Math.hypot(dx, dy);
  if (len <= 1e-4) return { dx, dy, slid: false, blocked: false, slideSign: 0 };
  if (!wallSlideEnabled || !api || typeof api.isWalkable !== 'function' || !player) {
    return { dx, dy, slid: false, blocked: false, slideSign: 0 };
  }
  const pgx = Number(player.gridX);
  const pgy = Number(player.gridY);
  if (!Number.isFinite(pgx) || !Number.isFinite(pgy)) {
    return { dx, dy, slid: false, blocked: false, slideSign: 0 };
  }

  const isWalk = makeWalkProbe(api, player);
  const probeDir = (ux, uy) => isWalk(pgx + ux * 2.5, pgy + uy * 2.5) && isWalk(pgx + ux * 5, pgy + uy * 5);
  const probeNear = (ux, uy) => isWalk(pgx + ux * 2.5, pgy + uy * 2.5);

  const ux = dx / len;
  const uy = dy / len;
  if (probeDir(ux, uy)) return { dx, dy, slid: false, blocked: false, slideSign: 0 };

  const standingBlocked = !isWalk(pgx, pgy);

  const angles = pickSlideAngleOrder(preferredSlideSign);
  for (let i = 0; i < angles.length; i++) {
    const a = angles[i];
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const rx = ux * ca - uy * sa;
    const ry = ux * sa + uy * ca;
    if (probeDir(rx, ry)) {
      return {
        dx: rx * len,
        dy: ry * len,
        slid: true,
        blocked: false,
        slideSign: a >= 0 ? 1 : -1,
      };
    }
  }
  if (probeNear(ux, uy) || standingBlocked) {
    return { dx, dy, slid: false, blocked: false, slideSign: 0 };
  }
  for (let i = 0; i < angles.length; i++) {
    const a = angles[i];
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const rx = ux * ca - uy * sa;
    const ry = ux * sa + uy * ca;
    if (probeNear(rx, ry)) {
      return {
        dx: rx * len,
        dy: ry * len,
        slid: true,
        blocked: false,
        slideSign: a >= 0 ? 1 : -1,
      };
    }
  }
  return { dx, dy, slid: false, blocked: true, slideSign: 0 };
}

export function resolveOrbPreferredRangeG(cfg, archetype = null) {
  const user = Math.max(16, Math.min(100, Number(cfg?.orbWalkerPreferredRangeG) || 42));
  if (cfg?.orbWalkerAutoRangeBand !== true) return user;
  const arch = archetype !== null ? archetype : getRotationArchetype();
  if (!arch || arch === 'melee') return user;
  const band = cachedRangeBand(arch);
  if (!band) return user;
  return Math.max(16, Math.min(100, band.sweetOpt));
}

export function computeKiteModeMoveDeltas(kiteMode, player, target, rawDeltas, cfg = ORB_WALKER_DEFAULTS) {
  if (!rawDeltas) return null;
  const mode = String(kiteMode || 'cursor');
  if (mode === 'hold_ground') return null;
  if (mode === 'cursor' || !target || !isCombatHostile(target)) return rawDeltas;
  if (!Number.isFinite(player?.gridX) || !Number.isFinite(player?.gridY)) return rawDeltas;
  if (!Number.isFinite(target.gridX) || !Number.isFinite(target.gridY)) return rawDeltas;

  const prefR = resolveOrbPreferredRangeG(cfg);
  const toTgtX = target.gridX - player.gridX;
  const toTgtY = target.gridY - player.gridY;
  const dist = Math.hypot(toTgtX, toTgtY);
  if (dist < 0.25) return rawDeltas;
  const ux = toTgtX / dist;
  const uy = toTgtY / dist;
  const cross = ux * rawDeltas.dy - uy * rawDeltas.dx;
  const tanSign = cross >= 0 ? 1 : -1;
  const tx = -uy * tanSign;
  const ty = ux * tanSign;
  const stepLen = Math.max(10, Math.min(28, Math.hypot(rawDeltas.dx, rawDeltas.dy) || 18));

  if (mode === 'boss_orbit') {
    const radialErr = Math.max(-1, Math.min(1, (dist - prefR) / 14));
    const bx = tx * 0.88 + ux * radialErr * 0.48;
    const by = ty * 0.88 + uy * radialErr * 0.48;
    const bm = Math.hypot(bx, by) || 1;
    return { dx: Math.round((bx / bm) * stepLen), dy: Math.round((by / bm) * stepLen), exact: true };
  }

  if (mode === 'maintain_range') {
    if (dist < prefR - 5) {
      const bx = -ux * 0.88 + tx * 0.32;
      const by = -uy * 0.88 + ty * 0.32;
      const bm = Math.hypot(bx, by) || 1;
      return { dx: Math.round((bx / bm) * stepLen), dy: Math.round((by / bm) * stepLen), exact: true };
    }
    if (dist > prefR + 8) {
      const bx = ux * 0.85 + tx * 0.35;
      const by = uy * 0.85 + ty * 0.35;
      const bm = Math.hypot(bx, by) || 1;
      return { dx: Math.round((bx / bm) * stepLen), dy: Math.round((by / bm) * stepLen), exact: true };
    }
    return { dx: Math.round(tx * stepLen), dy: Math.round(ty * stepLen), exact: true };
  }

  return rawDeltas;
}

function recordFiredOrbAttack(player, cfg, adaptiveWindupMs, now) {
  const castMeta = typeof getLastRotationCastMeta === 'function' ? getLastRotationCastMeta() : null;
  const castFlags = castMeta?.skillName ? lookupSkillCombatFlags(castMeta.skillName, _orbSkillFlagsScratch) : null;
  const isMoveWhileCast = Boolean(
    castFlags && castFlags.usableWhileMoving && !castFlags.noCancelBeforeContact && !castFlags.uninterruptible
  );
  const moveWinMs =
    cfg.orbWalkerMoveEnabled !== false && !isMoveWhileCast
      ? Math.max(40, Math.min(500, Number(cfg.orbWalkerMoveWindowMs) || 140))
      : 0;
  const liveSpd = Number(player?.animCtrlSpeedMult);
  _state.lastAnimSpeedMult = Number.isFinite(liveSpd) && liveSpd > 0.1 && liveSpd < 10 ? liveSpd : 1.0;
  _state.lastCastUsableWhileMoving = isMoveWhileCast;
  _state.windupStartedAt = now;
  _state.windupLastBusyAt = now;
  _state.wasInWindup = true;
  _state.windupSawCombatAnim = false;
  _state.rttSampledThisCast = false;
  _state.windupBaseMs = adaptiveWindupMs;
  _state.windupUntil = now + adaptiveWindupMs;
  _state.nextAttackAt = now + adaptiveWindupMs + moveWinMs;
  _state.preflightLastMoveAt = 0;
  if (_state.lastMoveTransport === 'legacy_01b7') {
    _state.moveSentDuringHold = false;
  }
  _state.attackCount++;
  _state.wasEngaged = true;
}

function executeOrbAttackStep(api, player, getEntities, dzInfo, cfg, now, overrideNearest = false) {
  const aimMode = cfg.orbWalkerAimMode || 'cursor_cone';
  let sel = null;
  if (overrideNearest) {
    sel = selectNearestHostile(
      api,
      player,
      getEntities(),
      Math.max(25, Number(cfg.orbWalkerMaxTargetDist) || 160),
      now
    );
  } else if (aimMode === 'cursor_cone' || aimMode === 'cursor_target_only') {
    sel = selectCursorConeTarget(api, player, getEntities(), dzInfo, cfg);
  }

  const nextId = sel?.entity?.id || 0;
  if (nextId > 0 && nextId !== _state.lastTargetId) {
    _state.lastTargetLockedAt = now;
  }
  _state.lastTargetId = nextId;
  _state.lastTargetEntity = sel?.entity || null;
  _state.lastTargetName = sel?.entity
    ? String(sel.entity.renderName || sel.entity.name || sel.entity.baseEntityPath || sel.entity.path || '')
        .split('/')
        .pop()
    : '';
  _state.lastTargetScreen = sel?.screenPos || null;

  const maxDist = Math.max(25, Number(cfg.orbWalkerMaxTargetDist) || 160);
  const hasWitness =
    Boolean(sel) ||
    cfg.orbWalkerFireWithoutTarget === true ||
    hasOrbHostileWitness(api, player, getEntities(), maxDist, now);
  if (!hasWitness) {
    _state.attackWhy = WHY.NO_TARGET;
    const firedBuff = executeRotationOnTarget(null, 0, _ORB_SELF_ONLY_OPTS);
    if (firedBuff) {
      _state.attackWhy = WHY.CAST;
      recordFiredOrbAttack(player, cfg, resolveAdaptiveWindupMs(cfg.orbWalkerWindupMs, player, cfg), now);
      return true;
    }
    return false;
  }
  if (!overrideNearest && aimMode === 'cursor_target_only' && !sel) {
    _state.attackWhy = WHY.NO_TARGET;
    return false;
  }

  let effectiveTarget = sel;
  const vp =
    typeof ImGui !== 'undefined' && typeof ImGui.getMainViewport === 'function' ? ImGui.getMainViewport() : null;
  const vpH = vp?.size?.y || 1080;
  let effectiveMouse = dzInfo.valid
    ? applyAimFloorFromPlayer(dzInfo.playerScreen, dzInfo.mousePos, vpH, _state.lastValidAimDir)
    : dzInfo.mousePos;
  if (!overrideNearest && cfg.orbWalkerVelocityLead !== false && sel?.entity?.id && sel?.screenPos) {
    const led = predictTargetVelocityLeadScreen(sel.entity.id, sel.screenPos, now, 100);
    if (led && Number.isFinite(led.x) && Number.isFinite(led.y)) {
      effectiveMouse = dzInfo.valid
        ? applyAimFloorFromPlayer(dzInfo.playerScreen, led, vpH, _state.lastValidAimDir)
        : led;
    }
  }
  if (!overrideNearest && dzInfo.insideDeadzone && dzInfo.screenDist < 6) {
    if (!effectiveTarget) {
      effectiveTarget = selectNearestHostile(
        api,
        player,
        getEntities(),
        Math.max(25, Number(cfg.orbWalkerMaxTargetDist) || 160),
        now
      );
    }
    if (!effectiveTarget && _state.lastNonZeroMousePos) {
      effectiveMouse = applyAimFloorFromPlayer(
        dzInfo.playerScreen,
        _state.lastNonZeroMousePos,
        vpH,
        _state.lastValidAimDir
      );
    }
  }

  const adaptiveWindupMs = resolveAdaptiveWindupMs(cfg.orbWalkerWindupMs, player, cfg);
  const minCastGapMs = Math.max(55, Math.min(250, Math.round(adaptiveWindupMs * 0.85)));
  const fired = executeRotationOnTarget(
    effectiveTarget ? effectiveTarget.entity : null,
    effectiveTarget ? effectiveTarget.distance : 0,
    overrideNearest
      ? { minCastGapMs }
      : {
          forceCursorAim: true,
          cursorAimMode: aimMode,
          cursorPos: effectiveMouse,
          castRange: Math.max(40, Number(cfg.orbWalkerMaxTargetDist) || 160),
          minCastGapMs,
          hostileNearby: true,
        }
  );
  if (fired) {
    _state.attackWhy = WHY.CAST;
    recordFiredOrbAttack(player, cfg, adaptiveWindupMs, now);
    return true;
  }
  _state.attackWhy = WHY.GATED;
  return false;
}

let _orbMoveBudget = createMoveRateBudget(ORB_WALKER_DEFAULTS.orbWalkerMaxMovesPerSec);
function orbMoveBudgetAllows(cfg, now) {
  const cap = Math.max(1, Math.min(64, Math.floor(Number(cfg?.orbWalkerMaxMovesPerSec) || 16)));
  if (cap !== _orbMoveBudget.cap) _orbMoveBudget = createMoveRateBudget(cap);
  return _orbMoveBudget.tryConsume(now);
}

function hasOrbHostileWitness(api, player, entities, maxDist, nowMs) {
  if (!player || !Array.isArray(entities)) return false;
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!isCombatHostile(e)) continue;
    if (Math.hypot(e.gridX - player.gridX, e.gridY - player.gridY) > maxDist) continue;
    if (!checkCachedLineOfFire(api, player, e, maxDist, nowMs)) continue;
    return true;
  }
  return false;
}

function handleOrbWalkerDeadzone(api, player, getEntities, dzInfo, cfg, now) {
  const behavior = cfg.orbWalkerDeadzoneBehavior || 'stand_and_attack';
  if (behavior === 'full_pause') {
    haltOrbWalkerMotion(true);
    _state.phase = 'DEADZONE_PAUSE';
    return { active: true, phase: _state.phase, acted: false };
  }
  _state.wasEngaged = true;
  haltOrbWalkerMotion(false);
  if (channelArbiterTick()) {
    _state.phase = 'WINDUP';
    return { active: true, phase: _state.phase, acted: true };
  }
  const dzAnim = String(player?.actionSkillName || player?.animationName || player?.currentActionName || '');
  if (dzAnim && RELOAD_CLIP_RX.test(dzAnim)) {
    _state.phase = 'RELOAD';
    return { active: true, phase: _state.phase, acted: false };
  }
  _state.phase = 'DEADZONE_STAND';
  observeWindupCombatAnim(player, now);
  const windupBusy = isOrbWindupActive(
    player,
    now,
    _state.windupUntil,
    _state.windupStartedAt,
    _state.windupBaseMs,
    _state.windupSawCombatAnim,
    _state.lastCastUsableWhileMoving
  );
  if (cfg.orbWalkerAttackEnabled !== false && !windupBusy) {
    const fired = executeOrbAttackStep(api, player, getEntities, dzInfo, cfg, now, behavior === 'attack_nearest');
    if (fired) {
      _state.phase = 'WINDUP';
      return { active: true, phase: _state.phase, acted: true };
    }
  }
  return { active: true, phase: _state.phase, acted: false };
}

function resolveActiveMoveTransport(cfg, player, now) {
  const mode = String(cfg?.orbWalkerMoveMode || 'auto');
  if (mode === 'legacy_01b7') return 'legacy_01b7';
  if (mode === 'click_to_move') return 'click_to_move';
  if (mode === 'wasd_heading') return 'wasd_heading';

  if (
    _state.preflightStartAt > 0 &&
    _state.preflightSends >= 1 &&
    Number.isFinite(player?.gridX) &&
    Number.isFinite(player?.gridY) &&
    Number.isFinite(_state.preflightStartX) &&
    Number.isFinite(_state.preflightStartY)
  ) {
    const moved = Math.hypot(player.gridX - _state.preflightStartX, player.gridY - _state.preflightStartY);
    if (moved >= 1.0) {
      _state.autoConfirmed = true;
      _state.preflightStartAt = now;
      _state.preflightMoveMs = 0;
      _state.preflightLastMoveAt = now;
      _state.preflightStartX = player.gridX;
      _state.preflightStartY = player.gridY;
      _state.preflightSends = 0;
    }
  }
  _state.autoTransport = 'wasd_heading';
  return 'wasd_heading';
}

function applyBubbleAndKiteAdjustments(player, tgt, rawDeltas, cfg, isReloading) {
  let out = rawDeltas;
  if (
    out &&
    tgt &&
    isCombatHostile(tgt) &&
    shouldStepInsideMonsterBubble(tgt) &&
    Number.isFinite(tgt.gridX) &&
    Number.isFinite(tgt.gridY)
  ) {
    const tdx = tgt.gridX - player.gridX;
    const tdy = tgt.gridY - player.gridY;
    const tDist = Math.hypot(tdx, tdy);
    if (tDist > 6 && out.dx * tdx + out.dy * tdy < 0) {
      const step = Math.min(18, Math.max(6, tDist - 3));
      out = { dx: Math.round((tdx / tDist) * step), dy: Math.round((tdy / tDist) * step), exact: true };
    }
  }
  const needFinishCheck =
    !isReloading &&
    cfg.orbWalkerAttackEnabled !== false &&
    cfg.orbWalkerFinishDyingNormal !== false &&
    Boolean(tgt && isCombatHostile(tgt) && (tgt.rarity || 0) === 0);
  const needBossRange = cfg.orbWalkerAttackEnabled !== false && Number(cfg.orbWalkerBossMinRange) > 0;
  if (out && (needFinishCheck || needBossRange)) {
    const hostiles = typeof POE2Cache.getHostileMonsters === 'function' ? POE2Cache.getHostileMonsters() : null;
    const kite = evaluateRangedKiteGuard(player, hostiles, tgt, out, cfg);
    if (kite.finishDyingNormal) {
      return { rawDeltas: out, finishDyingNormal: true };
    }
    if (kite.bossBackoff) {
      out = kite.bossBackoff;
    }
  }
  return { rawDeltas: out, finishDyingNormal: false };
}

function handleOrbWalkerMoveStep(api, player, dzInfo, cfg, now, opts = null) {
  const isReloading = Boolean(opts?.reloading);
  const kiteMode = String(cfg.orbWalkerKiteMode || 'cursor');
  if (kiteMode === 'hold_ground') {
    haltOrbWalkerMotion(false);
    _state.phase = 'DEADZONE_STAND';
    return { active: true, phase: _state.phase, acted: false };
  }
  if (isBackwardLeapHoldingMove(player, now)) {
    resetPreflightState();
    _state.phase = 'WINDUP';
    return { active: true, phase: _state.phase, acted: true };
  }
  const liveStatMap = typeof POE2Cache.getStatMap === 'function' ? POE2Cache.getStatMap() : null;
  const sprintRisk = evaluateSprintHeavyStunRisk(player, now, _orbSprintState, liveStatMap);
  _state.sprintStunGuarded = false;
  if (sprintRisk.vulnerable && _state.lastTargetEntity && isCombatHostile(_state.lastTargetEntity)) {
    const tDist = Math.hypot(
      _state.lastTargetEntity.gridX - player.gridX,
      _state.lastTargetEntity.gridY - player.gridY
    );
    if (tDist <= 38) {
      _state.sprintStunGuarded = true;
      haltOrbWalkerMotion(false);
      _state.phase = 'DEADZONE_STAND';
      return { active: true, phase: _state.phase, acted: false };
    }
  }
  const transport = resolveActiveMoveTransport(cfg, player, now);
  const baseCadence = Math.max(30, Math.min(250, Number(cfg.orbWalkerMoveCadenceMs) || 65));
  const cadenceMs = transport === 'legacy_01b7' ? Math.max(85, baseCadence) : baseCadence;
  if (now < _state.lastMoveSentAt || now - _state.lastMoveSentAt >= cadenceMs) {
    const maxProjDist = transport === 'click_to_move' || transport === 'legacy_01b7' ? 64 : 180;
    let rawDeltas = projectCursorToGridDeltas(api, player, dzInfo.mousePos, maxProjDist);
    if (
      kiteMode === 'cursor' &&
      transport === 'click_to_move' &&
      rawDeltas &&
      Math.hypot(rawDeltas.dx, rawDeltas.dy) < 3.0
    ) {
      haltOrbWalkerMotion(false);
      _state.blockReason = '';
      _state.phase = 'DEADZONE_STAND';
      return { active: true, phase: _state.phase, acted: false };
    }
    const tgt = _state.lastTargetEntity;
    if (rawDeltas && kiteMode !== 'cursor') {
      rawDeltas = computeKiteModeMoveDeltas(kiteMode, player, tgt, rawDeltas, cfg);
    }
    const adj = applyBubbleAndKiteAdjustments(player, tgt, rawDeltas, cfg, isReloading);
    if (adj.finishDyingNormal) {
      haltOrbWalkerMotion(false);
      _state.nextAttackAt = now;
      return { active: true, phase: 'FINISH_NORMAL', acted: false, finishDyingNormal: true };
    }
    rawDeltas = adj.rawDeltas;
    const wallSlideOn = cfg.orbWalkerWallSlide !== false;
    const deltas = rawDeltas
      ? transport === 'legacy_01b7'
        ? clampClickMoveTarget(api, player, rawDeltas.dx, rawDeltas.dy, wallSlideOn, _state.lastSlideSign)
        : resolveWalkableMoveDelta(api, player, rawDeltas.dx, rawDeltas.dy, wallSlideOn, _state.lastSlideSign)
      : null;

    if (
      cfg.orbWalkerConeHoldEnabled !== false &&
      deltas &&
      !deltas.blocked &&
      (Math.abs(deltas.dx) > 0 || Math.abs(deltas.dy) > 0)
    ) {
      const cones = getActiveBossCones(_coneBuf);
      const enters = walkEntersCone(player.gridX, player.gridY, deltas.dx, deltas.dy, cones, CONE_HOLD_LOOK_CELLS);
      if (observeConeHold(_coneHoldState, now, enters)) {
        haltOrbWalkerMotion(false);
        _state.phase = 'CONE_HOLD';
        return { active: true, phase: _state.phase, acted: true };
      }
    }

    if (deltas && deltas.blocked) {
      resetPreflightState();
      _state.lastMoveSlid = false;
      _state.blockReason = 'wall_blocked';
    }

    if (deltas && !deltas.blocked && (Math.abs(deltas.dx) > 0 || Math.abs(deltas.dy) > 0)) {
      _state.lastSlideSign = deltas.slid ? deltas.slideSign || _state.lastSlideSign : 0;
      _state.lastMoveSlid = Boolean(deltas.slid);
      const lockOk =
        typeof POE2Cache.requestMovementLock === 'function'
          ? POE2Cache.requestMovementLock(ORB_WALKER_LOCK_SOURCE, 220, ORB_WALKER_LOCK_PRIO)
          : true;
      const budgetOk = orbMoveBudgetAllows(cfg, now);
      if (!budgetOk) _state.movesThrottled++;
      if (lockOk && budgetOk) {
        const moved =
          transport === 'legacy_01b7' ? sendBotMoveTo(deltas.dx, deltas.dy) : sendSmoothMoveDir(deltas.dx, deltas.dy);
        if (moved) {
          _state.blockReason = '';
          _state.lastMoveSentAt = now;
          _state.lastMoveTransport = transport;
          _state.wasMoving = true;
          _state.moveSentDuringHold = true;
          _state.pendingWasdStop = false;
          _state.moveStepCount++;
          if (_state.preflightStartAt === 0 || !Number.isFinite(_state.preflightStartX)) {
            _state.preflightStartAt = now;
            _state.preflightMoveMs = 0;
            _state.preflightLastMoveAt = now;
            _state.preflightStartX = player.gridX;
            _state.preflightStartY = player.gridY;
            _state.preflightSends = 1;
          } else {
            _state.preflightSends++;
          }
        } else {
          POE2Cache.releaseMovementLock?.(ORB_WALKER_LOCK_SOURCE);
        }
      }
    }
  }
  _state.phase = isReloading ? 'RELOAD' : _state.lastCastUsableWhileMoving ? 'MOVE_WHILE_CAST' : 'ORBWALK_MOVE';
  return { active: true, phase: _state.phase, acted: true };
}

function isOrbWalkerPreempted(player, now, cfg = null) {
  if ((POE2Cache.emergencyExitUntil || 0) > now) return true;
  const dodgeUntil = POE2Cache.dodgeRollUntil || 0;
  if (dodgeUntil && now < dodgeUntil) return true;
  const activeClaim = typeof POE2Cache.interactionClaim === 'function' ? POE2Cache.interactionClaim() : null;
  if (activeClaim && activeClaim.source && activeClaim.source !== ORB_WALKER_LOCK_SOURCE) return true;
  if (MB && typeof MB.avail === 'function' && !MB.avail(ORB_WALKER_LOCK_SOURCE, 2)) return true;
  if (POE2Cache.isMovementLocked?.(ORB_WALKER_LOCK_SOURCE, ORB_WALKER_LOCK_PRIO)) return true;
  const animStr = String(player.animationName || player.currentActionName || '');
  if (animStr && MANUAL_DODGE_ROLL_ANIM_RX.test(animStr)) {
    return !canOrbCancelRollWithAttack(player, now, cfg);
  }
  return false;
}

function queryOrbWalkerEntities(maxTargetDist) {
  if (typeof POE2Cache.getHostileMonsters === 'function') {
    return POE2Cache.getHostileMonsters(maxTargetDist) || [];
  }
  if (typeof POE2Cache.getEntities === 'function') {
    return (
      POE2Cache.getEntities({
        monstersOnly: true,
        aliveOnly: true,
        maxDistance: maxTargetDist,
        lightweight: true,
        includeBuffs: true,
      }) || []
    );
  }
  return POE2Cache.getSharedEntities?.() || [];
}

function handleOrbWalkerPreempted(now) {
  resetPreflightState();
  const lockInfo = typeof POE2Cache.getMovementLock === 'function' ? POE2Cache.getMovementLock() : null;
  _state.blockReason =
    POE2Cache.dodgeRollUntil && now < POE2Cache.dodgeRollUntil
      ? 'preempted:dodge'
      : lockInfo && lockInfo.source && lockInfo.source !== ORB_WALKER_LOCK_SOURCE
        ? `preempted:${lockInfo.source}`
        : 'preempted:action';
  if (_state.wasMoving || _state.moveSentDuringHold) {
    if (_state.lastMoveTransport !== 'legacy_01b7') {
      _state.pendingWasdStop = true;
    }
    _state.wasMoving = false;
    _state.moveSentDuringHold = false;
    _state.lastMoveSlid = false;
    POE2Cache.releaseMovementLock?.(ORB_WALKER_LOCK_SOURCE);
  }
  if (POE2Cache.channelHoldActive && _state.wasEngaged) {
    try {
      resetChannel('orb-walker-preempted');
    } catch (_) {}
    _state.wasEngaged = false;
  }
  _state.active = false;
  _state.phase = 'PAUSED';
  return { active: false, phase: _state.phase, acted: false, preempted: true };
}

function handleWindupToMoveTransition(player, cfg, now) {
  _state.wasInWindup = false;
  _state.emptyReloadSince = 0;
  if (cfg.orbWalkerMoveEnabled === false || now < _state.windupLastBusyAt || now - _state.windupLastBusyAt > 150) {
    return;
  }
  const curAnim = String(player?.actionSkillName || player?.animationName || player?.currentActionName || '');
  const isReload = Boolean(curAnim && RELOAD_CLIP_RX.test(curAnim));
  const curFlags = curAnim ? lookupSkillCombatFlags(curAnim, _orbSkillFlagsScratch) : null;
  const moveWhileCast = Boolean(
    _state.lastCastUsableWhileMoving ||
    (!isReload &&
      curFlags &&
      curFlags.usableWhileMoving &&
      !curFlags.noCancelBeforeContact &&
      !curFlags.uninterruptible)
  );
  if (!moveWhileCast) {
    const moveWinMs = Math.max(40, Math.min(500, Number(cfg.orbWalkerMoveWindowMs) || 140));
    _state.nextAttackAt = now + moveWinMs;
  }
  _state.lastMoveSentAt = 0;
  const liveStatMap = typeof POE2Cache.getStatMap === 'function' ? POE2Cache.getStatMap() : null;
  const sprintActive = evaluateSprintHeavyStunRisk(player, now, _orbSprintState, liveStatMap).sprinting;
  const shouldReleaseHeld =
    !moveWhileCast &&
    !POE2Cache.channelHoldActive &&
    !isReload &&
    !sprintActive &&
    Boolean(curAnim && !ORB_NON_COMBAT_ANIM_RX.test(curAnim)) &&
    !(curFlags && (curFlags.uninterruptible || curFlags.isChannel));
  if (shouldReleaseHeld) {
    try {
      sendStopAction();
    } catch (_) {}
  }
}

function evaluateOrbPauseBlockReason(api, cfg, now, engaged) {
  if (isInSafeZoneBlocked(cfg)) return 'safe_zone';
  const uiReason = resolveUiBlockReason(api, cfg, now);
  if (uiReason && (uiReason !== 'menu_hover' || engaged)) return uiReason;
  if (typeof hasCursorItem === 'function' && hasCursorItem()) return 'cursor_item';
  return '';
}

function shouldHoldForCrossbowReload(player, now) {
  const xbowAnim = String(player?.actionSkillName || player?.animationName || player?.currentActionName || '');
  if (xbowAnim && RELOAD_CLIP_RX.test(xbowAnim)) {
    _state.emptyReloadSince = 0;
    return true;
  }
  if (isPlayerReloadingCrossbow(player)) {
    if (!_state.emptyReloadSince) _state.emptyReloadSince = now;
    return now - _state.emptyReloadSince < 1200;
  }
  _state.emptyReloadSince = 0;
  return false;
}

const _orbIdleRes = { active: false, phase: 'IDLE', acted: false };
function _orbIdleResult() {
  _orbIdleRes.active = false;
  _orbIdleRes.phase = _state.phase;
  _orbIdleRes.acted = false;
  return _orbIdleRes;
}

export function tickOrbWalker(rawCfg, now = Date.now(), mouseOverride = null) {
  if (!rawCfg || !rawCfg.orbWalkerEnabled) {
    if (_state.wasMoving || _state.moveSentDuringHold || _state.pendingWasdStop || _state.wasEngaged) {
      haltOrbWalkerMotion(true);
    } else {
      POE2Cache.releaseMovementLock?.(ORB_WALKER_LOCK_SOURCE);
    }
    _state.lastDeadzone = null;
    _state.active = false;
    _state.toggleLatched = false;
    _state.wasInWindup = false;
    _state.emptyReloadSince = 0;
    _state.phase = 'IDLE';
    return _orbIdleResult();
  }

  const cfg = fillOrbCfg(rawCfg);
  const api = POE2Cache.getRawPOE2();
  const inGameSafe = !api || isInGameMemorySafe(api);
  if (POE2Cache.inLoadingTransition || !inGameSafe) {
    haltOrbWalkerMotion(true);
    _state.lastDeadzone = null;
    _state.active = false;
    if (!inGameSafe) {
      _state.toggleLatched = false;
    }
    _state.phase = 'PAUSED';
    return _orbIdleResult();
  }

  const player = POE2Cache.getLocalPlayer();
  if (!player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) {
    haltOrbWalkerMotion(true);
    _state.lastDeadzone = null;
    _state.active = false;
    _state.phase = 'IDLE';
    return _orbIdleResult();
  }

  const mousePos =
    mouseOverride ||
    (typeof ImGui !== 'undefined' && typeof ImGui.getMousePos === 'function' ? ImGui.getMousePos() : null);
  const dzInfo = evaluateCursorDeadzone(
    api,
    player,
    mousePos,
    cfg.orbWalkerDeadzonePx,
    _dzScratch,
    _state.wasInsideDeadzone,
    cfg.orbWalkerDeadzoneHysteresisPx
  );
  _state.lastDeadzone = dzInfo;
  _state.wasInsideDeadzone = dzInfo.valid ? dzInfo.insideDeadzone : false;
  if (dzInfo.valid && dzInfo.screenDist >= 6 && dzInfo.mousePos) {
    _orbLastMousePos.x = dzInfo.mousePos.x;
    _orbLastMousePos.y = dzInfo.mousePos.y;
    _state.lastNonZeroMousePos = _orbLastMousePos;
    _orbLastAimDir.x = dzInfo.dirX;
    _orbLastAimDir.y = dzInfo.dirY;
    _state.lastValidAimDir = _orbLastAimDir;
  }

  if (isPlayerDeadOrMissing(player)) {
    haltOrbWalkerMotion(true);
    _state.active = false;
    _state.toggleLatched = false;
    _state.phase = 'PAUSED';
    return _orbIdleResult();
  }

  if (isPlayerHardCrowdControlled(player)) {
    haltOrbWalkerMotion(true);
    _state.active = false;
    _state.phase = 'PAUSED';
    return _orbIdleResult();
  }

  if (isOrbWalkerPreempted(player, now, cfg)) {
    return handleOrbWalkerPreempted(now);
  }

  const engaged = readOrbActivation(cfg);
  const pauseReason = evaluateOrbPauseBlockReason(api, cfg, now, engaged);
  if (pauseReason) {
    haltOrbWalkerMotion(true);
    _state.active = false;
    _state.blockReason = pauseReason;
    _state.blockDetail =
      pauseReason === 'stash_panel' || pauseReason === 'inventory_open' || pauseReason === 'atlas_open'
        ? _panelProbeDetail
        : '';
    _state.phase = 'PAUSED';
    return _orbIdleResult();
  }

  if (!engaged) {
    haltOrbWalkerMotion(true);
    _state.active = false;
    _state.blockReason = 'key_not_held';
    _state.blockDetail = '';
    _state.phase = 'IDLE';
    return _orbIdleResult();
  }

  _state.active = true;
  _state.blockReason = '';
  _state.blockDetail = '';

  if (!dzInfo.valid) {
    haltOrbWalkerMotion(true);
    _state.phase = 'PAUSED';
    return { active: true, phase: _state.phase, acted: false };
  }

  let _tickEntities = null;
  const maxTargetDist = Math.max(40, Number(cfg.orbWalkerMaxTargetDist) || 160);
  const getEntities = () => {
    if (_tickEntities === null) {
      _tickEntities = queryOrbWalkerEntities(maxTargetDist);
    }
    return _tickEntities;
  };

  if (dzInfo.insideDeadzone) {
    return handleOrbWalkerDeadzone(api, player, getEntities, dzInfo, cfg, now);
  }

  _state.wasEngaged = true;

  if (shouldHoldForCrossbowReload(player, now)) {
    if (cfg.orbWalkerMoveEnabled !== false && cfg.orbWalkerKiteMode !== 'hold_ground') {
      return handleOrbWalkerMoveStep(api, player, dzInfo, cfg, now, { reloading: true });
    }
    _state.phase = 'RELOAD';
    return { active: true, phase: _state.phase, acted: false };
  }

  observeWindupCombatAnim(player, now);
  const windupBusy =
    isOrbWindupActive(
      player,
      now,
      _state.windupUntil,
      _state.windupStartedAt,
      _state.windupBaseMs,
      _state.windupSawCombatAnim,
      _state.lastCastUsableWhileMoving
    ) || channelArbiterTick();
  if (windupBusy) {
    _state.wasInWindup = true;
    _state.windupLastBusyAt = now;
    _state.preflightLastMoveAt = 0;
    _state.phase = 'WINDUP';
    return { active: true, phase: _state.phase, acted: true };
  }

  if (_state.wasInWindup) {
    handleWindupToMoveTransition(player, cfg, now);
  }

  if (cfg.orbWalkerAttackEnabled !== false && now >= _state.nextAttackAt) {
    const fired = executeOrbAttackStep(api, player, getEntities, dzInfo, cfg, now, false);
    if (fired) {
      if (_state.lastCastUsableWhileMoving) {
        if (cfg.orbWalkerMoveEnabled !== false && !canOrbCancelRollWithAttack(player, now, cfg)) {
          handleOrbWalkerMoveStep(api, player, dzInfo, cfg, now);
        }
        _state.phase = 'MOVE_WHILE_CAST';
        return { active: true, phase: _state.phase, acted: true };
      }
      _state.wasMoving = false;
      _state.phase = 'WINDUP';
      return { active: true, phase: _state.phase, acted: true };
    }
  }

  const rollRecoveryOnly = canOrbCancelRollWithAttack(player, now, cfg);
  if (cfg.orbWalkerMoveEnabled !== false && !rollRecoveryOnly) {
    const moveRes = handleOrbWalkerMoveStep(api, player, dzInfo, cfg, now);
    if (moveRes && moveRes.finishDyingNormal && cfg.orbWalkerAttackEnabled !== false) {
      const firedFinish = executeOrbAttackStep(api, player, getEntities, dzInfo, cfg, now, false);
      _state.phase = firedFinish ? 'WINDUP' : 'DEADZONE_STAND';
      return { active: true, phase: _state.phase, acted: firedFinish };
    }
    return moveRes;
  }

  if (_state.wasMoving || _state.moveSentDuringHold || _state.pendingWasdStop) {
    haltOrbWalkerMotion(false);
  }
  _state.phase = 'IDLE';
  return { active: true, phase: _state.phase, acted: false };
}

function toU32(_ImGui, colorArr, alphaOverride = null) {
  const c = Array.isArray(colorArr) ? colorArr : [1, 1, 1, 1];
  const a = alphaOverride !== null ? alphaOverride : c[3] !== undefined ? c[3] : 1;
  return colorToU32(c[0], c[1], c[2], a);
}

function isPlayerDeadOrMissing(player) {
  return (
    !player ||
    player.isAlive === false ||
    player.isDead === true ||
    (player.healthMax > 0 && (player.healthCurrent || 0) <= 0)
  );
}

const _orbThemeScratch = { baseColor: null, pillText: '', fillAlpha: 0, ringAlpha: 0, outerAlpha: 0 };
function resolveOrbOverlayTheme(dz, inSafePreview) {
  if (inSafePreview) {
    const o = _orbThemeScratch;
    o.baseColor = dz.insideDeadzone ? PALETTE.amber : PALETTE.cyan;
    o.pillText = 'ORB PREVIEW (SAFE)';
    o.fillAlpha = 0.05;
    o.ringAlpha = 0.34;
    o.outerAlpha = 0.14;
    return o;
  }
  let baseColor = PALETTE.cyan;
  let pillText = 'ORB STANDBY';
  if (_state.phase === 'DEADZONE_PAUSE') {
    baseColor = PALETTE.crimson;
    pillText = 'DEADZONE | PAUSED';
  } else if (_state.phase === 'DEADZONE_STAND' || dz.insideDeadzone) {
    baseColor = PALETTE.amber;
    pillText = _state.active ? 'DEADZONE | STAND' : 'DEADZONE';
  } else if (_state.phase === 'RELOAD') {
    baseColor = PALETTE.amber;
    pillText = 'RELOADING | MOVE';
  } else if (_state.phase === 'MOVE_WHILE_CAST') {
    baseColor = PALETTE.cyan;
    pillText = 'MOVE + CAST';
  } else if (_state.phase === 'CONE_HOLD') {
    baseColor = PALETTE.gold;
    pillText = 'CONE HOLD';
  } else if (_state.phase === 'WINDUP') {
    baseColor = PALETTE.crimson;
    pillText = 'WINDUP';
  } else if (_state.phase === 'ORBWALK_MOVE') {
    baseColor = PALETTE.emerald;
    const trTag = _state.lastMoveTransport === 'click_to_move' ? 'MOUSE 0x6E' : '0x6E';
    pillText = _state.lastMoveSlid ? `ORB MOVE [${trTag}|SLIDE]` : `ORB MOVE [${trTag}]`;
  } else if (_state.phase === 'PAUSED' && _state.blockReason) {
    baseColor = PALETTE.amber;
    const detailSuffix = _state.blockDetail ? ` [${_state.blockDetail}]` : '';
    pillText = `ORB PAUSED (${formatOrbBlockReason(_state.blockReason)}${detailSuffix})`;
  }
  const o = _orbThemeScratch;
  o.baseColor = baseColor;
  o.pillText = pillText;
  o.fillAlpha = dz.insideDeadzone ? 0.14 : 0.06;
  o.ringAlpha = _state.active || dz.insideDeadzone ? 0.82 : 0.42;
  o.outerAlpha = 0.22;
  return o;
}

function drawOrbStatusPill(ImGui, dl, cx, cy, r, pillText, baseColor) {
  const xbow = typeof POE2Cache.getCrossbowAmmo === 'function' ? POE2Cache.getCrossbowAmmo() : null;
  const pill = formatOrbWalkerStatusPill(pillText, r, xbow);
  const pillColor = pill.reloadAlert ? PALETTE.crimson : baseColor;
  const labelStr = rawDrawText(pill.label);
  const ts = typeof ImGui.calcTextSize === 'function' ? ImGui.calcTextSize(labelStr) : null;
  const textW = ts && Number.isFinite(ts.x) && ts.x > 0 ? ts.x : labelStr.length * 6.8;
  const textH = ts && Number.isFinite(ts.y) && ts.y > 0 ? ts.y : 13;
  const tw = Math.ceil(textW + 12);
  const th = Math.max(17, Math.ceil(textH + 4));
  let px = cx - tw * 0.5;
  let py = cy + r + 8;
  const vp = typeof ImGui.getMainViewport === 'function' ? ImGui.getMainViewport() : null;
  if (vp) {
    const workPos = vp.workPos || { x: 0, y: 0 };
    const workSize = vp.workSize || { x: 0, y: 0 };
    const vx = Number.isFinite(workPos.x) ? workPos.x : 0;
    const vy = Number.isFinite(workPos.y) ? workPos.y : 0;
    const vw = Number.isFinite(workSize.x) ? workSize.x : 0;
    const vh = Number.isFinite(workSize.y) ? workSize.y : 0;
    if (vw > tw + 8) {
      px = Math.max(vx + 4, Math.min(vx + vw - tw - 4, px));
    }
    if (vh > th + 8) {
      if (py + th + 4 > vy + vh) {
        py = cy - r - th - 8;
      }
      py = Math.max(vy + 4, Math.min(vy + vh - th - 4, py));
    }
  }
  if (typeof dl.addRectFilled === 'function') {
    _ptA.x = px;
    _ptA.y = py;
    _ptB.x = px + tw;
    _ptB.y = py + th;
    dl.addRectFilled(_ptA, _ptB, U32_PILL_BG, 4);
  }
  if (typeof dl.addRect === 'function') {
    _ptA.x = px;
    _ptA.y = py;
    _ptB.x = px + tw;
    _ptB.y = py + th;
    dl.addRect(_ptA, _ptB, toU32(ImGui, pillColor, 0.85), 4, 0, 1.0);
  }
  _ptA.x = px + 6;
  _ptA.y = py + Math.floor((th - textH) * 0.5);
  dl.addText(labelStr, _ptA, toU32(ImGui, pillColor, 0.96));
}

function projectLiveTargetScreen(api, player) {
  const ent = _state.lastTargetEntity;
  if (ent && ent.isAlive !== false && ent.isDead !== true) {
    const wx = Number.isFinite(ent.worldX) ? ent.worldX : Number.isFinite(ent.gridX) ? ent.gridX * 10.87 : NaN;
    const wy = Number.isFinite(ent.worldY) ? ent.worldY : Number.isFinite(ent.gridY) ? ent.gridY * 10.87 : NaN;
    if (Number.isFinite(wx) && Number.isFinite(wy)) {
      const wz = Number.isFinite(ent.worldZ)
        ? ent.worldZ
        : Number.isFinite(player?.worldZ)
          ? player.worldZ
          : Number.isFinite(player?.terrainHeight)
            ? player.terrainHeight
            : 0;
      const isLiveApi = typeof POE2Cache.getRawPOE2 === 'function' && api === POE2Cache.getRawPOE2();
      const hasMatrix =
        isLiveApi &&
        typeof POE2Cache.getVerifiedProjectionMatrix === 'function' &&
        Boolean(POE2Cache.getVerifiedProjectionMatrix());
      const matPt =
        isLiveApi && typeof POE2Cache.projectWorldToScreen === 'function'
          ? POE2Cache.projectWorldToScreen(wx, wy, wz, _liveTargetPt)
          : null;
      if (matPt && matPt.visible !== false && Number.isFinite(matPt.x) && Number.isFinite(matPt.y)) {
        return matPt;
      }
      if (hasMatrix) return null;
      if (api && typeof api.worldToScreen === 'function') {
        try {
          const sp = api.worldToScreen(wx, wy, wz);
          if (sp && sp.visible !== false && Number.isFinite(sp.x) && Number.isFinite(sp.y)) {
            _liveTargetPt.x = sp.x;
            _liveTargetPt.y = sp.y;
            _liveTargetPt.visible = true;
            return _liveTargetPt;
          }
        } catch (_) {}
      }
      return null;
    }
  }
  return _state.lastTargetScreen && Number.isFinite(_state.lastTargetScreen.x) ? _state.lastTargetScreen : null;
}

function drawOrbRimProgressAndCone(ImGui, dl, cx, cy, r, dz, cfg) {
  const now = Date.now();
  const hystPx = Math.max(0, Math.min(40, Number(cfg.orbWalkerDeadzoneHysteresisPx) || 0));
  if (dz.insideDeadzone && hystPx >= 4) {
    _ptA.x = cx;
    _ptA.y = cy;
    dl.addCircle(_ptA, r + hystPx, toU32(ImGui, PALETTE.amber, 0.28), 48, 1.0);
  }
  if (
    _state.active &&
    typeof dl.pathClear === 'function' &&
    typeof dl.pathArcTo === 'function' &&
    typeof dl.pathStroke === 'function'
  ) {
    let frac = 0;
    let arcCol = null;
    if (_state.phase === 'WINDUP' && _state.windupBaseMs > 0 && _state.windupStartedAt > 0) {
      frac = Math.max(0.05, Math.min(1, (now - _state.windupStartedAt) / Math.max(40, _state.windupBaseMs)));
      arcCol = toU32(ImGui, PALETTE.crimson, 0.92);
    } else if (_state.nextAttackAt > now && _state.windupUntil > 0 && _state.nextAttackAt > _state.windupUntil) {
      const span = Math.max(40, _state.nextAttackAt - _state.windupUntil);
      frac = Math.max(0.05, Math.min(1, 1 - (_state.nextAttackAt - now) / span));
      arcCol = toU32(ImGui, PALETTE.emerald, 0.88);
    }
    if (arcCol && frac > 0.02) {
      const startAng = -Math.PI * 0.5;
      _ptA.x = cx;
      _ptA.y = cy;
      dl.pathClear();
      dl.pathArcTo(_ptA, r + 4, startAng, startAng + frac * Math.PI * 2, 28);
      dl.pathStroke(arcCol, 0, 2.4);
    }
  }
  if (
    _state.active &&
    !dz.insideDeadzone &&
    cfg.orbWalkerShowAimVector !== false &&
    (cfg.orbWalkerAimMode || 'cursor_cone') === 'cursor_cone' &&
    typeof dl.addLine === 'function'
  ) {
    const halfRad = (Math.max(8, Math.min(85, Number(cfg.orbWalkerConeHalfAngleDeg) || 32)) * Math.PI) / 180;
    const baseAng = Math.atan2(dz.dirY, dz.dirX);
    const rayLen = Math.min(170, Math.max(r + 28, dz.screenDist * 0.65));
    const coneCol = toU32(ImGui, PALETTE.cyan, 0.24);
    for (let side = -1; side <= 1; side += 2) {
      const ang = baseAng + side * halfRad;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      _ptA.x = cx + ca * r;
      _ptA.y = cy + sa * r;
      _ptB.x = cx + ca * rayLen;
      _ptB.y = cy + sa * rayLen;
      dl.addLine(_ptA, _ptB, coneCol, 1.1);
    }
  }
}

export function drawOrbWalkerOverlay(ImGui, rawCfg) {
  if (!rawCfg || !rawCfg.orbWalkerEnabled) return;
  if (POE2Cache.inLoadingTransition) return;
  const api = POE2Cache.getRawPOE2();
  if (api && !isInGameMemorySafe(api)) return;
  if (!ImGui || typeof ImGui.getForegroundDrawList !== 'function') return;
  const player = POE2Cache.getLocalPlayer();
  if (isPlayerDeadOrMissing(player)) return;
  const cfg = fillOrbCfg(rawCfg);

  const overlayMode = cfg.orbWalkerOverlayMode || 'always';
  if (overlayMode === 'off') return;

  const dz = _state.lastDeadzone;
  if (!dz || !dz.valid || !dz.playerScreen) return;

  if (overlayMode === 'when_active' && !_state.active) return;
  if (overlayMode === 'when_hovered' && !dz.insideDeadzone) return;

  const dl = ImGui.getForegroundDrawList();
  if (!dl || typeof dl.addCircle !== 'function') return;

  const cx = dz.playerScreen.x;
  const cy = dz.playerScreen.y;
  const r = dz.radiusPx;
  const { baseColor, pillText, fillAlpha, ringAlpha, outerAlpha } = resolveOrbOverlayTheme(
    dz,
    isInSafeZoneBlocked(cfg)
  );

  const fillCol = toU32(ImGui, baseColor, fillAlpha);
  const ringCol = toU32(ImGui, baseColor, ringAlpha);
  const outerCol = toU32(ImGui, baseColor, outerAlpha);

  _ptA.x = cx;
  _ptA.y = cy;
  if (typeof dl.addCircleFilled === 'function') {
    dl.addCircleFilled(_ptA, r, fillCol, 48);
  }
  dl.addCircle(_ptA, r + 2, outerCol, 48, 1.5);
  dl.addCircle(_ptA, r, ringCol, 48, dz.insideDeadzone ? 2.2 : 1.6);
  drawOrbRimProgressAndCone(ImGui, dl, cx, cy, r, dz, cfg);

  if (typeof dl.addLine === 'function') {
    const tIn = Math.max(4, r - 5);
    const tOut = r + 4;
    _ptA.x = cx - tOut;
    _ptA.y = cy;
    _ptB.x = cx - tIn;
    _ptB.y = cy;
    dl.addLine(_ptA, _ptB, ringCol, 1.4);
    _ptA.x = cx + tIn;
    _ptB.x = cx + tOut;
    dl.addLine(_ptA, _ptB, ringCol, 1.4);
    _ptA.x = cx;
    _ptA.y = cy - tOut;
    _ptB.x = cx;
    _ptB.y = cy - tIn;
    dl.addLine(_ptA, _ptB, ringCol, 1.4);
    _ptA.y = cy + tIn;
    _ptB.y = cy + tOut;
    dl.addLine(_ptA, _ptB, ringCol, 1.4);

    if (cfg.orbWalkerShowAimVector !== false && !dz.insideDeadzone && dz.mousePos) {
      _ptA.x = cx + dz.dirX * r;
      _ptA.y = cy + dz.dirY * r;
      _ptB.x = dz.mousePos.x;
      _ptB.y = dz.mousePos.y;
      const vecCol = toU32(ImGui, baseColor, _state.active ? 0.72 : 0.3);
      dl.addLine(_ptA, _ptB, vecCol, 1.5);
      if (cfg.orbWalkerShowCursorReticle === false) {
        dl.addCircle(_ptB, 7, vecCol, 16, 1.5);
      }
    }
  }

  if (_state.active) {
    const liveTgt = projectLiveTargetScreen(api, player);
    if (liveTgt && Number.isFinite(liveTgt.x) && Number.isFinite(liveTgt.y)) {
      const tRar = Number(_state.lastTargetEntity?.rarity) || 0;
      const tCol = tRar >= 3 ? PALETTE.gold : tRar === 2 ? PALETTE.amber : PALETTE.cyan;
      _ptA.x = liveTgt.x;
      _ptA.y = liveTgt.y;
      dl.addCircle(_ptA, tRar >= 3 ? 17 : 14, toU32(ImGui, tCol, 0.9), 20, tRar >= 3 ? 2.4 : 2.0);
    }
  }

  if (cfg.orbWalkerShowCursorReticle !== false && dz.mousePos && Number.isFinite(dz.mousePos.x)) {
    const mx = dz.mousePos.x;
    const my = dz.mousePos.y;
    const retR = Math.max(8, Math.min(36, Math.round(Number(cfg.orbWalkerCursorReticlePx) || 16)));
    const retGap = Math.max(3, Math.round(retR * 0.35));
    const retCol = toU32(ImGui, baseColor, _state.active ? 0.92 : 0.62);
    const haloCol = U32_RETICLE_HALO;
    _ptA.x = mx;
    _ptA.y = my;
    dl.addCircle(_ptA, retR * 0.58 + 1.2, haloCol, 20, 2.4);
    dl.addCircle(_ptA, retR * 0.58, retCol, 20, 1.5);
    if (typeof dl.addLine === 'function') {
      _ptA.x = mx - retR;
      _ptA.y = my;
      _ptB.x = mx - retGap;
      _ptB.y = my;
      dl.addLine(_ptA, _ptB, retCol, 1.6);
      _ptA.x = mx + retGap;
      _ptB.x = mx + retR;
      dl.addLine(_ptA, _ptB, retCol, 1.6);
      _ptA.x = mx;
      _ptA.y = my - retR;
      _ptB.x = mx;
      _ptB.y = my - retGap;
      dl.addLine(_ptA, _ptB, retCol, 1.6);
      _ptA.y = my + retGap;
      _ptB.y = my + retR;
      dl.addLine(_ptA, _ptB, retCol, 1.6);
    }
    if (typeof dl.addCircleFilled === 'function') {
      _ptA.x = mx;
      _ptA.y = my;
      dl.addCircleFilled(_ptA, 2.2, retCol, 10);
    }
  }

  if (cfg.orbWalkerShowStatusPill !== false && typeof dl.addText === 'function') {
    drawOrbStatusPill(ImGui, dl, cx, cy, r, pillText, baseColor);
  }
}

function drawOrbTransportAndTelemetry(ImGui, cfg, tel, saveSetting) {
  if (cfg.orbWalkerMoveEnabled !== false) {
    const transPick = uiChipGroup(ImGui, 'orb_mv_mode', MOVE_TRANSPORT_CHIPS, cfg.orbWalkerMoveMode || 'auto', {
      label: 'Move Packet:',
      height: 21,
    });
    if (transPick.changed && transPick.selected) {
      resetPreflightState();
      _state.autoConfirmed = false;
      if (transPick.selected === 'click_to_move' || transPick.selected === 'wasd_heading') {
        _state.lastMoveTransport = transPick.selected;
      }
      saveSetting('orbWalkerMoveMode', transPick.selected);
    }
    const activeTransLbl =
      tel.moveTransport === 'click_to_move'
        ? 'MOUSE FOLLOW'
        : tel.moveTransport === 'legacy_01b7'
          ? 'LEGACY CLICK'
          : 'SMOOTH DIRECTION';
    statusBadge(ImGui, activeTransLbl, tel.moveTransport === 'click_to_move' ? 'gold' : 'cyan');
    if (tel.blockReason && tel.blockReason !== 'key_not_held') {
      ImGui.sameLine(0, 6);
      const badgeTxt = tel.blockDetail
        ? `${formatOrbBlockReason(tel.blockReason)} (${tel.blockDetail})`
        : formatOrbBlockReason(tel.blockReason);
      statusBadge(ImGui, badgeTxt, 'warn');
    }
    if ((cfg.orbWalkerMoveMode || 'auto') === 'auto') {
      ImGui.sameLine(0, 6);
      statusBadge(ImGui, tel.autoConfirmed ? 'MOVE CONFIRMED' : 'READY', tel.autoConfirmed ? 'ok' : 'cyan');
    }
  }

  if (tel.active || tel.effectiveWindupMs > 0 || tel.lastTargetName) {
    const effWind = tel.effectiveWindupMs > 0 ? tel.effectiveWindupMs : Number(cfg.orbWalkerWindupMs) || 160;
    const spdTxt = `Speed x${(Number(tel.animSpeedMult) || 1).toFixed(2)} | Windup ${Math.round(effWind)}ms${tel.rttEmaMs > 0 ? ` | RTT ${tel.rttEmaMs}ms (-${tel.pingLeadMs}ms lead)` : ''}`;
    const tgtTxt = tel.lastTargetName ? ` | Lock: ${String(tel.lastTargetName).slice(0, 22)}` : '';
    if (tel.active) {
      statusBadge(
        ImGui,
        tel.insideDeadzone ? 'CURSOR IN DEADZONE' : `ACTIVE | ${tel.phase}`,
        tel.insideDeadzone ? 'warn' : 'ok'
      );
    }
    uiWrappedText(ImGui, `${spdTxt}${tgtTxt}`, PALETTE.textDim);
  }
  drawOrbWhyNotCast(ImGui, tel);
}

function drawOrbWhyNotCast(ImGui, tel) {
  const tr = typeof getRotationStepReasons === 'function' ? getRotationStepReasons() : null;
  if (!tel.attackWhy && !(tr && tr.size > 0)) return;
  let line = `Attack: ${tel.attackWhy || '-'}`;
  if (tel.movesThrottled > 0) line += ` | moves throttled ${tel.movesThrottled}`;
  if (tr) {
    for (let i = 0; i < tr.size && i < 8; i++) {
      if (!tr.names[i]) continue;
      line += ` | ${i + 1}.${String(tr.names[i]).slice(0, 14)}=${tr.codes[i] || '-'}`;
    }
  }
  uiWrappedText(ImGui, line, PALETTE.textDim);
}

export function drawOrbWalkerTab(ImGui, currentSettings, saveSetting, isExpert, saveSettingsBatch = null) {
  const cfg = { ...ORB_WALKER_DEFAULTS, ...(currentSettings || {}) };
  const tel = getOrbWalkerTelemetry();
  const applyBatch = (patch) => {
    if (typeof saveSettingsBatch === 'function') {
      saveSettingsBatch(patch);
      return;
    }
    const ks = Object.keys(patch);
    for (let i = 0; i < ks.length; i++) {
      saveSetting(ks[i], patch[ks[i]]);
    }
  };

  const enMV = getCachedMV(ImGui, 'orb_enabled', !!cfg.orbWalkerEnabled);
  const mvEnMV = getCachedMV(ImGui, 'orb_move_en', cfg.orbWalkerMoveEnabled !== false);
  const atkEnMV = getCachedMV(ImGui, 'orb_atk_en', cfg.orbWalkerAttackEnabled !== false);
  const dzMV = getCachedMV(ImGui, 'orb_dz_px', clampDeadzonePx(cfg.orbWalkerDeadzonePx));
  const windMV = getCachedMV(ImGui, 'orb_windup', Number(cfg.orbWalkerWindupMs) || 160);
  const moveWinMV = getCachedMV(ImGui, 'orb_move_win', Number(cfg.orbWalkerMoveWindowMs) || 140);
  const snapMV = getCachedMV(ImGui, 'orb_snap_px', Number(cfg.orbWalkerCursorSnapPx) || 145);
  const coneMV = getCachedMV(ImGui, 'orb_cone_deg', Number(cfg.orbWalkerConeHalfAngleDeg) || 32);
  const distMV = getCachedMV(ImGui, 'orb_max_dist', Number(cfg.orbWalkerMaxTargetDist) || 160);
  const cadMV = getCachedMV(ImGui, 'orb_cadence', Number(cfg.orbWalkerMoveCadenceMs) || 65);
  const bossRareMV = getCachedMV(ImGui, 'orb_pref_rare', cfg.orbWalkerPreferBossRare !== false);
  const safeZoneMV = getCachedMV(ImGui, 'orb_safe_zone', cfg.orbWalkerDisableInSafeZones !== false);
  const panelCullMV = getCachedMV(ImGui, 'orb_panel_cull', cfg.orbWalkerRespectPanelCull !== false);
  const aimVecMV = getCachedMV(ImGui, 'orb_aim_vec', cfg.orbWalkerShowAimVector !== false);
  const pillMV = getCachedMV(ImGui, 'orb_status_pill', cfg.orbWalkerShowStatusPill !== false);
  const retMV = getCachedMV(ImGui, 'orb_reticle', cfg.orbWalkerShowCursorReticle !== false);
  const retPxMV = getCachedMV(ImGui, 'orb_reticle_px', Number(cfg.orbWalkerCursorReticlePx) || 16);
  const adaptWindMV = getCachedMV(ImGui, 'orb_adapt_wind', cfg.orbWalkerAutoAdaptWindup !== false);
  const wallSlideMV = getCachedMV(ImGui, 'orb_wall_slide', cfg.orbWalkerWallSlide !== false);
  const hystInit = Number.isFinite(Number(cfg.orbWalkerDeadzoneHysteresisPx))
    ? Number(cfg.orbWalkerDeadzoneHysteresisPx)
    : 16;
  const hystMV = getCachedMV(ImGui, 'orb_dz_hyst', hystInit);
  const extraWindMV = getCachedMV(ImGui, 'orb_extra_wind', Number(cfg.orbWalkerExtraWindupMs) || 0);
  const prefRangeMV = getCachedMV(ImGui, 'orb_pref_range', Number(cfg.orbWalkerPreferredRangeG) || 42);
  const velLeadMV = getCachedMV(ImGui, 'orb_vel_lead', cfg.orbWalkerVelocityLead !== false);
  const cancelRollMV = getCachedMV(ImGui, 'orb_cancel_roll', cfg.orbWalkerCancelRollRecovery === true);
  const bossMinMV = getCachedMV(ImGui, 'orb_boss_min', Number(cfg.orbWalkerBossMinRange) || 0);
  const finishNormMV = getCachedMV(ImGui, 'orb_finish_norm', cfg.orbWalkerFinishDyingNormal !== false);
  const coneHoldMV = getCachedMV(ImGui, 'orb_cone_hold', cfg.orbWalkerConeHoldEnabled !== false);
  const apsMV = getPersistentMV(ImGui, 'orb_aps_tuner', 3.0);

  uiKpiStrip(ImGui, 'orb_kpi_strip', [
    {
      label: 'Phase',
      value: tel.phase.replace('ORBWALK_', '').replace('DEADZONE_', 'DZ '),
      tone: tel.active ? (tel.insideDeadzone ? 'amber' : 'emerald') : 'muted',
    },
    {
      label: 'Deadzone',
      value: `${clampDeadzonePx(cfg.orbWalkerDeadzonePx)}px`,
      tone: tel.insideDeadzone ? 'amber' : 'cyan',
      ratio:
        (clampDeadzonePx(cfg.orbWalkerDeadzonePx) - ORB_DEADZONE_MIN_PX) / (ORB_DEADZONE_MAX_PX - ORB_DEADZONE_MIN_PX),
    },
    {
      label: 'Cursor Dist',
      value: tel.cursorDistPx >= 0 ? `${tel.cursorDistPx}px` : '--',
      tone: tel.insideDeadzone ? 'amber' : 'gold',
    },
    {
      label: 'Casts / Steps',
      value: `${tel.attackCount}/${tel.moveStepCount}`,
      tone: 'violet',
    },
  ]);

  const pickedPresetId = uiPresetStrip(ImGui, 'orb_presets', ORB_WALKER_PRESETS, _state.activePresetId, {
    label: 'Orb Walker Presets:',
    height: 22,
  });
  if (pickedPresetId) {
    const pickedPreset = ORB_WALKER_PRESETS.find((p) => p.id === pickedPresetId);
    if (pickedPreset) {
      _state.activePresetId = pickedPreset.id;
      applyBatch(fullPresetPatch(ORB_WALKER_PRESETS, pickedPreset.patch, ORB_WALKER_DEFAULTS));
    }
  }

  withCard(
    ImGui,
    'orb_main_card',
    { tone: cfg.orbWalkerEnabled ? (tel.active ? 'ok' : 'cyan') : 'muted', title: 'Cursor Orb Walker & Deadzone' },
    () => {
      if (
        uiToggle(ImGui, 'Enable Cursor Orb Walker##orb_en', enMV, {
          tone: 'ok',
          desc: 'Stutter-steps and fires Rotation Builder towards mouse cursor with player deadzone ring',
          help: 'Priority 65 movement lock yields immediately to Chicken (100), Auto-Dodge (100), and Walk-Egress (95).',
        })
      ) {
        saveSetting('orbWalkerEnabled', !!enMV.value);
        if (!enMV.value) resetOrbWalkerState(true);
      }

      const modePick = uiChipGroup(ImGui, 'orb_act_mode', ACTIVATION_CHIPS, cfg.orbWalkerActivationMode || 'hold_key', {
        label: 'Trigger:',
        height: 21,
      });
      if (modePick.changed && modePick.selected) {
        _state.toggleLatched = false;
        saveSetting('orbWalkerActivationMode', modePick.selected);
      }

      if (
        cfg.orbWalkerActivationMode === 'hold_key' ||
        cfg.orbWalkerActivationMode === 'toggle_key' ||
        !cfg.orbWalkerActivationMode
      ) {
        if (!_state.bindState.listening) {
          _state.bindState.key = getEffectiveOrbKey(cfg);
          _state.bindState.ctrl = !!cfg.orbWalkerKeyCtrl;
          _state.bindState.shift = !!cfg.orbWalkerKeyShift;
          _state.bindState.alt = !!cfg.orbWalkerKeyAlt;
        }
        settingsRow(
          ImGui,
          'Orb Walker Hotkey',
          () => {
            hotkeyPill(ImGui, 'orb_hk_pill', _state.bindState, {
              width: 140,
              height: 22,
              onChange: (nb) => {
                const pickedBareSpace =
                  typeof ImGui !== 'undefined' &&
                  Boolean(ImGui.Key?.Space) &&
                  nb.key === ImGui.Key.Space &&
                  !nb.ctrl &&
                  !nb.shift &&
                  !nb.alt;
                applyBatch({
                  orbWalkerKey: nb.key,
                  orbWalkerKeyCtrl: nb.ctrl,
                  orbWalkerKeyShift: nb.shift,
                  orbWalkerKeyAlt: nb.alt,
                  orbWalkerAllowSpaceKey: pickedBareSpace,
                });
              },
            });
          },
          { labelRatio: 0.44 }
        );
        if (isOrbKeySpaceDodgeConflict(cfg)) {
          statusBadge(ImGui, 'SPACE = POE2 DODGE ROLL', 'err');
          ImGui.sameLine(0, 6);
          if (
            uiButton(ImGui, 'Switch to F##orb_fix_space', {
              variant: 'primary',
              tone: 'emerald',
              compact: true,
              height: 20,
              tooltip: 'PoE2 uses Space for Dodge Roll; holding Space causes non-stop rolling. Rebind Orb Walker to F.',
            })
          ) {
            const safeKey = defaultOrbKey();
            applyBatch({
              orbWalkerKey: safeKey,
              orbWalkerKeyCtrl: false,
              orbWalkerKeyShift: false,
              orbWalkerKeyAlt: false,
              orbWalkerAllowSpaceKey: false,
            });
          }
          if (typeof ImGui.pushStyleColor === 'function' && typeof ImGui.textWrapped === 'function') {
            ImGui.pushStyleColor(ImGui.Col?.Text ?? 0, PALETTE.amber);
            try {
              ImGui.textWrapped('Holding SPACE triggers PoE2 Dodge Roll non-stop. Rebind to F, M4/M5, or RMB/MMB.');
            } finally {
              ImGui.popStyleColor(1);
            }
          } else {
            ImGui.textColored(
              PALETTE.amber,
              'Holding SPACE triggers PoE2 Dodge Roll non-stop. Rebind to F, M4/M5, or RMB/MMB.'
            );
          }
        }
      }

      gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 4 });
      sectionHeader(ImGui, 'Player Deadzone Circle');

      const availW = Math.max(140, getEffectiveAvailWidth(ImGui, 240) - 28);
      if (
        uiSliderInt(ImGui, 'Deadzone Circle Radius##orb_dz_slider', dzMV, ORB_DEADZONE_MIN_PX, ORB_DEADZONE_MAX_PX, {
          suffix: 'px',
          defaultVal: ORB_WALKER_DEFAULTS.orbWalkerDeadzonePx,
          tone: 'amber',
          compact: true,
          width: availW,
        })
      ) {
        saveSetting('orbWalkerDeadzonePx', clampDeadzonePx(dzMV.value));
      }
      uiHelpMarker(
        ImGui,
        'Screen-pixel radius around your character. Hovering mouse inside this ring halts movement so your character never jitters.',
        { sameLine: true }
      );

      const quickRadPick = uiChipGroup(
        ImGui,
        'orb_dz_quick',
        DEADZONE_QUICK_RADIUS_CHIPS,
        String(clampDeadzonePx(cfg.orbWalkerDeadzonePx)),
        { label: 'Quick Radius:', height: 20 }
      );
      if (quickRadPick.changed && quickRadPick.selected) {
        const nextR = clampDeadzonePx(Number(quickRadPick.selected));
        dzMV.value = nextR;
        saveSetting('orbWalkerDeadzonePx', nextR);
      }

      const wdl = typeof ImGui.getWindowDrawList === 'function' ? ImGui.getWindowDrawList() : null;
      if (
        wdl &&
        typeof ImGui.getCursorScreenPos === 'function' &&
        typeof ImGui.dummy === 'function' &&
        typeof wdl.addCircle === 'function'
      ) {
        const pvW = Math.max(200, getEffectiveAvailWidth(ImGui, 240));
        const pvH = 74;
        const p0 = ImGui.getCursorScreenPos();
        if (p0 && Number.isFinite(p0.x) && Number.isFinite(p0.y)) {
          const cx = p0.x + pvW * 0.5;
          const cy = p0.y + pvH * 0.5;
          const curR = clampDeadzonePx(cfg.orbWalkerDeadzonePx);
          const scaledR = Math.max(9, Math.min(31, (curR / ORB_DEADZONE_MAX_PX) * 31));
          if (typeof wdl.addRectFilled === 'function') {
            _pvA.x = p0.x;
            _pvA.y = p0.y;
            _pvB.x = p0.x + pvW;
            _pvB.y = p0.y + pvH;
            wdl.addRectFilled(_pvA, _pvB, toU32(ImGui, [0.07, 0.08, 0.11, 0.9]), 6);
          }
          if (typeof wdl.addRect === 'function') {
            _pvA.x = p0.x;
            _pvA.y = p0.y;
            _pvB.x = p0.x + pvW;
            _pvB.y = p0.y + pvH;
            wdl.addRect(_pvA, _pvB, toU32(ImGui, PALETTE.amber, 0.35), 6, 0, 1.0);
          }
          if (typeof wdl.addCircleFilled === 'function') {
            _pvA.x = cx;
            _pvA.y = cy;
            wdl.addCircleFilled(_pvA, scaledR, toU32(ImGui, PALETTE.amber, 0.16), 32);
            wdl.addCircleFilled(_pvA, 3.5, toU32(ImGui, PALETTE.cyan, 0.95), 12);
          }
          _pvA.x = cx;
          _pvA.y = cy;
          wdl.addCircle(_pvA, scaledR, toU32(ImGui, PALETTE.amber, 0.85), 32, 1.6);
          if (typeof wdl.addLine === 'function') {
            _pvA.x = cx + scaledR;
            _pvA.y = cy;
            _pvB.x = cx + scaledR + 28;
            _pvB.y = cy - 10;
            wdl.addLine(_pvA, _pvB, toU32(ImGui, PALETTE.emerald, 0.8), 1.5);
          }
          if (typeof wdl.addText === 'function') {
            _pvA.x = p0.x + 8;
            _pvA.y = p0.y + 6;
            wdl.addText(rawDrawText(`Player Deadzone: ${curR}px`), _pvA, toU32(ImGui, PALETTE.amber, 0.92));
            _pvA.x = p0.x + 8;
            _pvA.y = p0.y + pvH - 18;
            wdl.addText(rawDrawText('Outside -> Walk + Cast'), _pvA, toU32(ImGui, PALETTE.emerald, 0.85));
          }
          safeDummy(ImGui, pvW, pvH);
        }
      }

      const dzBehPick = uiChipGroup(
        ImGui,
        'orb_dz_behavior',
        DEADZONE_BEHAVIOR_CHIPS,
        cfg.orbWalkerDeadzoneBehavior || 'stand_and_attack',
        { label: 'Inside Ring:', height: 21 }
      );
      if (dzBehPick.changed && dzBehPick.selected) saveSetting('orbWalkerDeadzoneBehavior', dzBehPick.selected);

      const aimPick = uiChipGroup(ImGui, 'orb_aim_mode', AIM_MODE_CHIPS, cfg.orbWalkerAimMode || 'cursor_cone', {
        label: 'Cursor Aim:',
        height: 21,
      });
      if (aimPick.changed && aimPick.selected) saveSetting('orbWalkerAimMode', aimPick.selected);

      const kitePick = uiChipGroup(ImGui, 'orb_kite_mode', KITE_MODE_CHIPS, cfg.orbWalkerKiteMode || 'cursor', {
        label: 'Kite Pattern:',
        height: 21,
      });
      if (kitePick.changed && kitePick.selected) saveSetting('orbWalkerKiteMode', kitePick.selected);

      if (cfg.orbWalkerKiteMode === 'maintain_range' || cfg.orbWalkerKiteMode === 'boss_orbit') {
        if (
          uiSliderInt(ImGui, 'Preferred Kite Range##orb_pref_r', prefRangeMV, 16, 100, {
            suffix: ' cells',
            defaultVal: 42,
            tone: 'cyan',
            compact: true,
            width: availW,
          })
        ) {
          saveSetting('orbWalkerPreferredRangeG', Number(prefRangeMV.value) || 42);
        }
        const autoBandMV = getCachedMV(ImGui, 'orb_auto_band', cfg.orbWalkerAutoRangeBand === true);
        if (
          uiToggle(ImGui, 'Auto Range From Build##orb_auto_band', autoBandMV, {
            tone: 'cyan',
            help: 'Use the ranged/caster/minion range band inferred from your rotation; melee or unknown keeps the slider.',
          })
        ) {
          saveSetting('orbWalkerAutoRangeBand', !!autoBandMV.value);
        }
      }

      const prioPick = uiChipGroup(
        ImGui,
        'orb_tgt_prio',
        TARGET_PRIORITY_CHIPS,
        cfg.orbWalkerTargetPriority || 'cursor',
        { label: 'Target Priority:', height: 21 }
      );
      if (prioPick.changed && prioPick.selected) saveSetting('orbWalkerTargetPriority', prioPick.selected);

      if (
        uiToggle(ImGui, 'Attack Rotation Toward Cursor##orb_atk_tog', atkEnMV, {
          tone: 'gold',
          help: 'Fires your Rotation Builder steps aimed at the mouse cursor (still preserves Self & Corpse skills).',
        })
      ) {
        saveSetting('orbWalkerAttackEnabled', !!atkEnMV.value);
      }

      if (cfg.orbWalkerAttackEnabled !== false) {
        drawSmartAutoFlowStrip(ImGui, 'orb');
      }

      if (
        uiToggle(ImGui, 'Auto-Move Toward Cursor (Stutter-Step)##orb_mv_tog', mvEnMV, {
          tone: 'emerald',
          help: 'Turn OFF for pure cursor-aimed rotation while moving manually with WASD or Left-Click.',
        })
      ) {
        saveSetting('orbWalkerMoveEnabled', !!mvEnMV.value);
      }

      drawOrbTransportAndTelemetry(ImGui, cfg, tel, saveSetting);
    }
  );

  withCard(ImGui, 'orb_rhythm_card', { tone: 'cyan', title: 'Stutter-Step Rhythm & Overlay' }, () => {
    const sliderW = Math.max(140, getEffectiveAvailWidth(ImGui, 240) - 28);
    if (
      uiSliderInt(ImGui, 'Attack Windup Lock##orb_windup', windMV, 40, 600, {
        suffix: 'ms',
        defaultVal: 160,
        tone: 'crimson',
        compact: true,
        width: sliderW,
      })
    ) {
      saveSetting('orbWalkerWindupMs', Number(windMV.value) || 160);
    }
    uiHelpMarker(
      ImGui,
      'Minimum cast commitment window before moving so backswing cancels never interrupt your attack.',
      {
        sameLine: true,
      }
    );

    if (
      uiSliderInt(ImGui, 'Move Step Window##orb_move_win', moveWinMV, 40, 500, {
        suffix: 'ms',
        defaultVal: 140,
        tone: 'emerald',
        compact: true,
        width: sliderW,
      })
    ) {
      saveSetting('orbWalkerMoveWindowMs', Number(moveWinMV.value) || 140);
    }
    uiHelpMarker(ImGui, 'Time spent walking toward cursor between attacks during continuous orb-walking.', {
      sameLine: true,
    });

    const apsTiming = computeOrbWalkerTimingsFromAps(Number(apsMV.value) || 3.0);
    const applyLbl = `Apply ${apsTiming.windupMs}/${apsTiming.moveWindowMs}ms##orb_apply_aps`;
    const apsApplyW = 128;
    const apsSliderW = Math.max(110, sliderW - apsApplyW - 8);
    uiSliderFloat(ImGui, 'APS Auto-Tuner##orb_aps', apsMV, 0.5, 10.0, {
      decimals: 1,
      suffix: ' APS',
      defaultVal: 3.0,
      tone: 'cyan',
      compact: true,
      width: apsSliderW,
    });
    ImGui.sameLine(0, 6);
    if (
      uiButton(ImGui, applyLbl, {
        variant: 'secondary',
        tone: 'cyan',
        compact: true,
        width: apsApplyW,
        height: 20,
      })
    ) {
      windMV.value = apsTiming.windupMs;
      moveWinMV.value = apsTiming.moveWindowMs;
      applyBatch({
        orbWalkerWindupMs: apsTiming.windupMs,
        orbWalkerMoveWindowMs: apsTiming.moveWindowMs,
      });
    }

    if (
      uiToggle(ImGui, 'Auto-Adapt Windup (Chill / Haste)##orb_adapt', adaptWindMV, {
        tone: 'cyan',
        help: 'Scales attack windup lock using live animCtrlSpeedMult & Chill/Temp-Chains/Onslaught buffs so slowed swings never cancel early.',
      })
    ) {
      saveSetting('orbWalkerAutoAdaptWindup', !!adaptWindMV.value);
    }
    if (
      uiToggle(ImGui, 'Wall-Slide Kiting Around Obstacles##orb_wslide', wallSlideMV, {
        tone: 'emerald',
        help: 'Glides +-30/60 deg along walls when cursor kiting points across unwalkable terrain.',
      })
    ) {
      saveSetting('orbWalkerWallSlide', !!wallSlideMV.value);
    }

    const ovPick = uiChipGroup(ImGui, 'orb_ov_mode', OVERLAY_MODE_CHIPS, cfg.orbWalkerOverlayMode || 'always', {
      label: 'Ring Visual:',
      height: 21,
    });
    if (ovPick.changed && ovPick.selected) saveSetting('orbWalkerOverlayMode', ovPick.selected);

    if (uiToggle(ImGui, 'Draw Directional Aim Vector & Target Ring##orb_vec', aimVecMV, { tone: 'cyan' })) {
      saveSetting('orbWalkerShowAimVector', !!aimVecMV.value);
    }
    if (uiToggle(ImGui, 'Draw Deadzone Status Pill##orb_pill', pillMV, { tone: 'gold' })) {
      saveSetting('orbWalkerShowStatusPill', !!pillMV.value);
    }
    if (
      uiToggle(ImGui, 'High-Visibility Combat Cursor Reticle##orb_ret', retMV, {
        tone: 'emerald',
        help: 'Draws a dynamic Runic crosshair around your mouse cursor so you never lose it during Breach/Delirium chaos.',
      })
    ) {
      saveSetting('orbWalkerShowCursorReticle', !!retMV.value);
    }
    if (retMV.value) {
      if (
        uiSliderInt(ImGui, 'Cursor Reticle Size##orb_ret_px', retPxMV, 8, 36, {
          suffix: 'px',
          defaultVal: 16,
          tone: 'emerald',
          compact: true,
          width: sliderW,
        })
      ) {
        saveSetting('orbWalkerCursorReticlePx', Number(retPxMV.value) || 16);
      }
    }

    if (isExpert) {
      withAccordion(
        ImGui,
        'orb_expert_acc',
        'Expert Targeting & Safety Gates',
        { defaultOpen: false, tone: 'violet' },
        () => {
          if (
            uiSliderInt(ImGui, 'Deadzone Hysteresis Band##orb_dz_hyst', hystMV, 0, 40, {
              suffix: 'px',
              defaultVal: 16,
              tone: 'amber',
              compact: true,
            })
          ) {
            saveSetting('orbWalkerDeadzoneHysteresisPx', Number(hystMV.value) || 0);
          }
          if (
            uiSliderInt(ImGui, 'Extra Windup Latency Offset##orb_extra_w', extraWindMV, -40, 80, {
              suffix: 'ms',
              defaultVal: 0,
              tone: 'crimson',
              compact: true,
            })
          ) {
            saveSetting('orbWalkerExtraWindupMs', Number(extraWindMV.value) || 0);
          }
          if (
            uiSliderInt(ImGui, 'Boss Minimum Kite Range##orb_boss_min', bossMinMV, 0, 32, {
              suffix: ' cells',
              defaultVal: 0,
              tone: 'gold',
              compact: true,
            })
          ) {
            saveSetting('orbWalkerBossMinRange', Number(bossMinMV.value) || 0);
          }
          if (
            uiSliderInt(ImGui, 'Cursor Target Snap Radius##orb_snap', snapMV, 40, 320, {
              suffix: 'px',
              defaultVal: 145,
              tone: 'cyan',
              compact: true,
            })
          ) {
            saveSetting('orbWalkerCursorSnapPx', Number(snapMV.value) || 145);
          }
          if (
            uiSliderInt(ImGui, 'Cursor Cone Half-Angle##orb_cone', coneMV, 10, 75, {
              suffix: 'deg',
              defaultVal: 32,
              tone: 'gold',
              compact: true,
            })
          ) {
            saveSetting('orbWalkerConeHalfAngleDeg', Number(coneMV.value) || 32);
          }
          if (
            uiSliderInt(ImGui, 'Max Target Distance##orb_dist', distMV, 40, 300, {
              suffix: 'u',
              defaultVal: 160,
              tone: 'emerald',
              compact: true,
            })
          ) {
            saveSetting('orbWalkerMaxTargetDist', Number(distMV.value) || 160);
          }
          if (
            uiSliderInt(ImGui, 'Move Packet Cadence##orb_cad', cadMV, 35, 200, {
              suffix: 'ms',
              defaultVal: 65,
              tone: 'violet',
              compact: true,
            })
          ) {
            saveSetting('orbWalkerMoveCadenceMs', Number(cadMV.value) || 65);
          }
          if (uiToggle(ImGui, 'Prefer Boss / Rare Inside Cursor Cone##orb_rare', bossRareMV, { tone: 'gold' })) {
            saveSetting('orbWalkerPreferBossRare', !!bossRareMV.value);
          }
          if (uiToggle(ImGui, 'Predict Moving Target Velocity Lead##orb_vlead', velLeadMV, { tone: 'cyan' })) {
            saveSetting('orbWalkerVelocityLead', !!velLeadMV.value);
          }
          if (uiToggle(ImGui, 'Cancel Dodge Roll Recovery With Attacks##orb_croll', cancelRollMV, { tone: 'amber' })) {
            saveSetting('orbWalkerCancelRollRecovery', !!cancelRollMV.value);
          }
          if (uiToggle(ImGui, 'Finish Lone Dying Normal Monsters##orb_fnorm', finishNormMV, { tone: 'emerald' })) {
            saveSetting('orbWalkerFinishDyingNormal', !!finishNormMV.value);
          }
          if (uiToggle(ImGui, 'Hold Walk Before Boss Cone Telegraphs##orb_chold', coneHoldMV, { tone: 'gold' })) {
            saveSetting('orbWalkerConeHoldEnabled', !!coneHoldMV.value);
          }
          if (uiToggle(ImGui, 'Auto-Pause in Hideout / Town##orb_safe', safeZoneMV, { tone: 'emerald' })) {
            saveSetting('orbWalkerDisableInSafeZones', !!safeZoneMV.value);
          }
          if (uiToggle(ImGui, 'Auto-Pause When Panels / UI Open##orb_cull', panelCullMV, { tone: 'cyan' })) {
            saveSetting('orbWalkerRespectPanelCull', !!panelCullMV.value);
          }
        }
      );
    }
  });
}

export default {
  ORB_WALKER_DEFAULTS,
  ORB_WALKER_PRESETS,
  defaultOrbKey,
  isOrbKeySpaceDodgeConflict,
  evaluateCursorDeadzone,
  selectCursorConeTarget,
  computeKiteModeMoveDeltas,
  predictTargetVelocityLeadScreen,
  isPlayerReloadingCrossbow,
  getEffectivePingLeadMs,
  tickOrbWalker,
  drawOrbWalkerOverlay,
  drawOrbWalkerTab,
  getOrbWalkerTelemetry,
  resetAutoTransport,
  resetOrbWalkerState,
};
