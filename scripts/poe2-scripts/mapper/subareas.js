import {
  POE2Cache,
  poe2,
  isPassiveBoneWallEntity,
  isEncounterDaemonEntity,
  isFriendlyMonsterNpcEntity,
  isMonsterEmergingEntity,
} from '../poe2_cache.js';
import {
  OFFSETS,
  getGameUi,
  isUserPtr,
  isInGameMemorySafe,
  isUiElementPlacedForClick,
  r64,
  ru32,
  rf32,
  readControlName,
  readStdWString,
} from '../core/offsets.js';
import {
  buildInteractPacket,
  buildDepthsReturnToSurfacePacket,
  sendPacketSafe,
  isValidServerEntityId,
} from '../core/packets.js';
import { getTransitionDestinations } from '../ui_tree.js';
import { MI } from '../movement_intents.js';
import { registerDeadlineShift, shiftTime } from '../core/session/clock.js';
import { MB } from '../movement_broker.js';
import { stopMovement } from '../movement.js';
import { getLootCandidatesForMapper } from '../pickit.js';
import { hasCursorItem } from '../inventory.js';
import { hasFreezeImmunityBuff } from '../core/trigger_engine.js';
import { isInSekhemaTrial, isSekhemaVaultChest } from '../core/sekhema_guard.js';
import {
  S,
  STATE,
  MOV,
  getAreaDisplayName,
  log,
  setState,
  registerResetHook,
  pushSubAreaContext,
  popSubAreaContext,
} from './state.js';

export const DEPTHS_AREA_RX = /^Abyss_Depths\d*/i;
export const VOID_AREA_RX = /^Abyss_Boss\d+/i;
export const ABYSS_SUBAREA_RX = /^Abyss_(?:Depths\d*|Boss\d+)/i;

export const DEPTHS_RTS_MAX_TRIES = 0;
export const SUBAREA_EXIT_INTERACT_D = 16;

const DEPTHS_TRANSITION_MAGIC_OFF = 0x170;
const DEPTHS_TRANSITION_MAGIC_VAL = 14400;
const DEPTHS_TRANSITION_UI_RX = /Return|Surface|Depths|Transition|Abyss/i;

const ENTRANCE_INTERACT_D = 18;
const CLEAR_HOLD_MS = 1500;
const HOSTILE_R = 60;
const SUBAREA_STUCK_MS = 120000;
const SUBAREA_EMPTY_EXIT_MS = 15000;
const SUBAREA_CAP_MS = 900000;
const LOOT_GRACE_MS = 12000;
const LOOT_GRACE_CAP_MS = 45000;
const DEPTHS_FINAL_RX = /AbyssDepthsFinal|Abyssal Trove/i;
const DEPTHS_STRONGBOX_RX = /Strongbox|ChestUnique|ChestMagic|ChestRare/i;
const DEPTHS_CK_VISIT_D = 30;
const DOODAD_VISIT_D = 45;
const DEPTHS_CHEST_STAND_D = 14;
const DEPTHS_CHEST_INTERACT_COOLDOWN_MS = 1200;
const DEPTHS_CHEST_OPEN_WAIT_MS = 12000;
const GOAL_STALL_MS = 30000;
const WALK_REISSUE_MS = 450;
const VOID_BOSS_RX = /AbyssBoss|Lightless|Kulemak|DarkDomain/i;

const SUBAREA_LOOT_SCAN_MS = 400;
const SUBAREA_LOOT_ARRIVE_D = 20;
const SUBAREA_LOOT_GIVEUP_MS = 10000;
const SUBAREA_LOOT_MAX_TRIES = 3;
const SUBAREA_LOOT_BAN_MS = 60000;
const SUBAREA_LOOT_WALK_MS = 450;

let subAreaLootScanAt = 0;
let subAreaLootWalkAt = 0;
let subAreaSweepLootScanAt = 0;
let subAreaSweepLootCache = null;
const subAreaLootLive = new Set();
let subAreaLootNear = null;
let subAreaLootTgt = null;
const subAreaLootTries = new Map();
const subAreaLootBans = new Map();
let pendingDepthsParentInst = 0;
let pendingVoidParentInst = 0;
let _depthsSurfBtnAt = 0;
let _depthsSurfBtnCache = null;
let _depthsEmptyObjAt = 0;
let _depthsEmptyObjDone = false;

const SUBAREA_HARD_CC_BUFF_IDS = new Set([
  'frozen',
  'cold_damage_and_freeze',
  'sanctum_frozen',
  'stun_display_buff',
  'heavy_stun',
  'heavy_stunned',
  'petrified',
  'petrification_statue_gaze',
]);

function isSubAreaWorldSafe() {
  return !POE2Cache.inLoadingTransition && (!poe2 || isInGameMemorySafe(poe2));
}

function isSubAreaPlayerAliveFinite(player) {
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

function isSubAreaPlayerHardCC(player) {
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
    if (SUBAREA_HARD_CC_BUFF_IDS.has(base)) return true;
  }
  return false;
}

function subAreaLootReset() {
  subAreaLootScanAt = 0;
  subAreaLootWalkAt = 0;
  subAreaSweepLootScanAt = 0;
  subAreaSweepLootCache = null;
  subAreaLootLive.clear();
  subAreaLootNear = null;
  subAreaLootTgt = null;
  subAreaLootTries.clear();
  subAreaLootBans.clear();
}

export function subAreaResetAll() {
  subAreaLootReset();
  pendingDepthsParentInst = 0;
  pendingVoidParentInst = 0;
  _depthsSurfBtnAt = 0;
  _depthsSurfBtnCache = null;
  _depthsEmptyObjAt = 0;
  _depthsEmptyObjDone = false;
  S.subAreaRoundTripAt = 0;
  S.subAreaEnterPendingUntil = 0;

  S.depthsInAt = 0;
  S.depthsExit = null;
  S.depthsExitWarned = false;
  S.depthsExitScanAt = 0;
  S.depthsParentName = '';
  S.depthsMoveAt = 0;
  S.depthsMoveX = 0;
  S.depthsMoveY = 0;
  S.depthsLeaveTryAt = 0;
  S.depthsLeaveTries = 0;
  S.depthsScan2At = 0;
  if (S.depthsFinalReg instanceof Map) S.depthsFinalReg.clear();
  if (S.depthsChestReg instanceof Map) S.depthsChestReg.clear();
  if (S.depthsCkSeen instanceof Map) S.depthsCkSeen.clear();
  if (S.depthsCkVisited instanceof Set) S.depthsCkVisited.clear();
  S.depthsDoodads = [];
  if (S.depthsDoodadVisited instanceof Set) S.depthsDoodadVisited.clear();
  S.depthsGoal = null;
  S.depthsGoalBestD = 1e9;
  S.depthsGoalBestAt = 0;
  S.depthsGoalStandAt = 0;
  S.depthsChestInteractAt = 0;
  if (S.depthsBans instanceof Map) S.depthsBans.clear();
  S.depthsDoneAt = 0;
  S.depthsDonePendingAt = 0;
  S.depthsNoTargetLogAt = 0;
  S.depthsRtsAt = 0;
  S.depthsRtsTries = 0;
  S.depthsLeaveMode = false;
  S.depthsLeavePendingUntil = 0;
  S.depthsCompletedInst = 0;
  S.depthsDescendedInst = 0;
  S.depthsWalkAt = 0;
  S.depthsDoodadScanTries = 0;
  S.depthsSweepLootLogKey = '';
  S.depthsObjConfirmAt = 0;
  S.depthsScanAt = 0;
  S.depthsLadder = null;
  S.depthsHostAt = 0;
  S.depthsHostile = false;
  S.depthsClearSince = 0;
  S.depthsTries = 0;
  S.depthsBanUntil = 0;
  S.depthsPendingUntil = 0;

  S.voidInAt = 0;
  S.voidSavedState = null;
  S.voidExit = null;
  S.voidExitWarned = false;
  S.voidExitScanAt = 0;
  S.voidMoveAt = 0;
  S.voidMoveX = NaN;
  S.voidMoveY = NaN;
  S.voidLeaveTryAt = 0;
  S.voidLeaveTries = 0;
  S.voidScan2At = 0;
  S.voidDoodads = [];
  if (S.voidDoodadVisited instanceof Set) S.voidDoodadVisited.clear();
  S.voidDoodadScanTries = 0;
  S.voidGoal = null;
  S.voidGoalBestD = 1e9;
  S.voidGoalBestAt = 0;
  if (S.voidBans instanceof Map) S.voidBans.clear();
  S.voidDoneAt = 0;
  S.voidNoTargetLogAt = 0;
  S.voidRtsAt = 0;
  S.voidRtsTries = 0;
  S.voidLeaveMode = false;
  S.voidLeavePendingUntil = 0;
  S.voidCompletedInst = 0;
  S.voidDescendedInst = 0;
  S.voidWalkAt = 0;
  S.voidBossSeen = false;
  S.voidBossDead = false;
  S.voidBossId = 0;
  S.voidBossLastSeenAt = 0;
  S.voidHandedOff = false;
  S.voidSweepLootLogKey = '';
  S.voidObjConfirmAt = 0;
  S.voidScanAt = 0;
  S.voidPortal = null;
  S.voidClearSince = 0;
  S.voidTries = 0;
  S.voidBanUntil = 0;
  S.voidPendingUntil = 0;
}

export function isSubAreaExitName(name) {
  const s = String(name || '');
  return s.indexOf('AreaTransition') >= 0 || s.indexOf('AbyssalDepthsExit') >= 0 || s.indexOf('Ladder') >= 0;
}

function interactEntitySafe(entity, deps) {
  if (!isSubAreaWorldSafe()) return false;
  if (!entity || !isValidServerEntityId(entity.id)) return false;
  if (hasCursorItem()) return false;
  const lp = POE2Cache.getLocalPlayer();
  if (lp && (!isSubAreaPlayerAliveFinite(lp) || isSubAreaPlayerHardCC(lp))) return false;
  const gx = Number.isFinite(entity.gridX) ? entity.gridX : Number.isFinite(entity.gx) ? entity.gx : entity.x;
  const gy = Number.isFinite(entity.gridY) ? entity.gridY : Number.isFinite(entity.gy) ? entity.gy : entity.y;
  if (!Number.isFinite(gx) || !Number.isFinite(gy)) {
    return false;
  }
  if (deps && typeof deps.interactWithEntity === 'function') {
    return deps.interactWithEntity({ ...entity, gridX: gx, gridY: gy });
  }
  const pkt = buildInteractPacket(entity.id, Math.round(gx), Math.round(gy));
  return pkt ? sendPacketSafe(poe2, pkt) : false;
}

function readUiKids(el) {
  const out = [];
  if (!isUserPtr(el)) return out;
  const f = r64(poe2, el + OFFSETS.UI.ChildrenFirst);
  const l = r64(poe2, el + OFFSETS.UI.ChildrenLast);
  if (!isUserPtr(f) || !isUserPtr(l) || l <= f) return out;
  const span = l - f;
  if (span % 8 !== 0 || span >= 4096) return out;
  const n = Math.floor(span / 8);
  for (let i = 0; i < n; i++) {
    const c = r64(poe2, f + i * 8);
    out.push(isUserPtr(c) ? c : 0);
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

function matchesDepthsTransitionIdentity(containerEl, panelEl) {
  const magic = ru32(poe2, panelEl + DEPTHS_TRANSITION_MAGIC_OFF);
  if (magic !== null && (magic & 0xffff) === DEPTHS_TRANSITION_MAGIC_VAL) {
    return true;
  }
  const ctrlName = `${readControlName(poe2, containerEl)} ${readControlName(poe2, panelEl)}`;
  if (DEPTHS_TRANSITION_UI_RX.test(ctrlName)) return true;
  const labelText = `${readStdWString(poe2, panelEl + OFFSETS.UI.TextElement)} ${readStdWString(poe2, panelEl + OFFSETS.UI.StdWString)}`;
  return DEPTHS_TRANSITION_UI_RX.test(labelText);
}

export function depthsSurfaceButtonVisible() {
  try {
    if (POE2Cache.inLoadingTransition || (poe2 && !isInGameMemorySafe(poe2))) return null;
    if (typeof poe2?.readMemory !== 'function') return null;
    const root = getGameUi(poe2);
    if (!root || !isUserPtr(root)) return null;
    const rootKids = readUiKids(root);
    if (rootKids.length === 0) return null;

    for (let i = 0; i < rootKids.length; i++) {
      const c = rootKids[i];
      if (!c || !uiIsVisible(c)) continue;
      const k1 = readUiKids(c);
      if (k1.length !== 1 || !k1[0]) continue;
      const k2 = readUiKids(k1[0]);
      if (k2.length !== 1 || !k2[0]) continue;
      const g = k2[0];
      if (readUiKids(g).length !== 3) continue;
      if (!uiIsInteractive(g)) continue;
      const cw = rf32(poe2, c + OFFSETS.UI.Size);
      if (cw === null || !(cw > 0 && cw < 500)) continue;
      if (!matchesDepthsTransitionIdentity(c, g)) continue;
      return c;
    }
    return false;
  } catch (_) {
    return null;
  }
}

export function depthsTransitionPanel(outerContainer = null) {
  try {
    if (POE2Cache.inLoadingTransition || (poe2 && !isInGameMemorySafe(poe2))) return null;
    if (typeof poe2?.readMemory !== 'function') return null;
    const c = outerContainer || depthsSurfaceButtonVisible();
    if (!c || c === true) return null;
    const k1 = readUiKids(c);
    if (!k1.length || !k1[0]) return null;
    const k2 = readUiKids(k1[0]);
    if (!k2.length || !k2[0]) return null;
    const g = k2[0];
    const magic = ru32(poe2, g + DEPTHS_TRANSITION_MAGIC_OFF);
    if (magic === null || (magic & 0xffff) !== DEPTHS_TRANSITION_MAGIC_VAL) return null;
    return g;
  } catch (_) {
    return null;
  }
}

function depthsSurfaceButtonVisibleThrottled(now) {
  if (_depthsSurfBtnAt && now - _depthsSurfBtnAt < 200) return _depthsSurfBtnCache;
  _depthsSurfBtnAt = now;
  _depthsSurfBtnCache = depthsSurfaceButtonVisible();
  return _depthsSurfBtnCache;
}

export function depthsClickSurfaceButton() {
  try {
    if (!isSubAreaWorldSafe()) return false;
    const outer = depthsSurfaceButtonVisible();
    const panel = outer && outer !== true ? depthsTransitionPanel(outer) : null;
    const targets = [];
    if (panel) targets.push(panel);
    if (outer && outer !== true && outer !== panel) targets.push(outer);
    if (targets.length === 0) return false;
    for (let i = 0; i < targets.length; i++) {
      const btn = targets[i];
      if (!isUiElementPlacedForClick(poe2, btn)) continue;
      if (typeof poe2.clickUiElementBg === 'function') {
        const rb = poe2.clickUiElementBg(btn);
        if (rb === true || (rb && rb.clicked)) return true;
      }
      if (typeof poe2.clickUiElement === 'function') {
        const r = poe2.clickUiElement(btn);
        if (r === true || Boolean(r && r.clicked)) return true;
      }
    }
    return false;
  } catch (_) {
    return false;
  }
}

export function sendReturnToSurface() {
  if (POE2Cache.inLoadingTransition || (poe2 && !isInGameMemorySafe(poe2))) return false;
  try {
    if (typeof poe2?.returnToSurfaceDirect === 'function') {
      const panel = depthsTransitionPanel();
      const r = panel ? poe2.returnToSurfaceDirect(panel) : poe2.returnToSurfaceDirect();
      if (r === true || (r && r.sent)) return true;
    }
  } catch (_) {}
  const rtsPkt = buildDepthsReturnToSurfacePacket();
  if (rtsPkt && sendPacketSafe(poe2, rtsPkt)) {
    return true;
  }
  if (depthsClickSurfaceButton()) return true;
  return false;
}

function readNormalizedMapObjectives() {
  if (POE2Cache.inLoadingTransition || (poe2 && !isInGameMemorySafe(poe2))) return null;
  if (typeof poe2?.getMapObjectives !== 'function') return null;
  let raw;
  try {
    raw = poe2.getMapObjectives();
  } catch (_) {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  if (Array.isArray(raw)) {
    const out = {};
    for (let i = 0; i < raw.length; i++) {
      const entry = raw[i];
      if (!entry) continue;
      const k = entry.key || entry.id || entry.name || entry.type;
      if (k) out[k] = entry.isCompleted || entry.completed ? 1 : 0;
    }
    return out;
  }
  if (Array.isArray(raw.content) || raw.mainObjective) {
    const out = {};
    if (raw.mainObjective) {
      const mk = raw.mainObjective.id || raw.mainObjective.key || raw.mainObjective.name || 'MapBoss';
      out[mk] = raw.mainObjective.isCompleted || raw.mainObjective.completed ? 1 : 0;
    }
    const content = Array.isArray(raw.content) ? raw.content : [];
    for (let i = 0; i < content.length; i++) {
      const c = content[i];
      if (!c) continue;
      const ck = c.id || c.key || c.name;
      if (ck) out[ck] = c.isCompleted || c.completed ? 1 : 0;
    }
    return out;
  }
  return raw;
}

export function objectiveTypeComplete(kind, stateOverride) {
  const st = stateOverride && typeof stateOverride === 'object' ? stateOverride : readNormalizedMapObjectives();
  if (!st || typeof st !== 'object') return false;

  const k = String(kind || '').toLowerCase();
  if (k === 'abyss' || k === 'depths') {
    const keys = ['Abyss', 'AbyssDepths'].filter((key) => Object.prototype.hasOwnProperty.call(st, key));
    if (keys.length === 0) return false;
    return keys.every((key) => st[key] === 1 || st[key] === true);
  }
  if (k === 'breach') return st.Breach === 1 || st.Breach === true;
  if (k === 'ritual') return st.Ritual === 1 || st.Ritual === true;
  if (k === 'expedition') return st.Expedition === 1 || st.Expedition === true;
  if (k === 'delirium') return st.Delirium === 1 || st.Delirium === true;
  if (k === 'boss') return st.MapBoss === 1 || st.MapBoss === true;
  return st[kind] === 1 || st[kind] === true;
}

export function stampSubAreaRoundTrip(now = Date.now()) {
  S.subAreaRoundTripAt = now;
  const ai = POE2Cache.getArea
    ? POE2Cache.getArea()
    : typeof poe2?.getAreaInfo === 'function'
      ? poe2.getAreaInfo()
      : null;
  if (ai && ai.isValid) {
    S.lastAreaChangeCount =
      Number.isFinite(ai.areaChangeCount) && ai.areaChangeCount > 0
        ? ai.areaChangeCount
        : POE2Cache.getAreaChangeCount
          ? POE2Cache.getAreaChangeCount()
          : S.lastAreaChangeCount;
    S.lastAreaName = getAreaDisplayName(ai) || S.lastAreaName;
    S.lastAreaId = ai.areaId || S.lastAreaId;
  }
}

export function isSubAreaEnterPending(now = Date.now()) {
  return Boolean(S.subAreaEnterPendingUntil && now < S.subAreaEnterPendingUntil);
}

export function depthsRescanChests(entitiesArg) {
  let entities = entitiesArg;
  if (!Array.isArray(entities)) {
    try {
      entities =
        POE2Cache.getEntities({
          nameContains: 'Chests/',
          maxDistance: 350,
          lightweight: true,
          includeTileEntities: true,
        }) || [];
    } catch (_) {
      entities = [];
    }
  }

  const areaInfo = POE2Cache.getArea ? POE2Cache.getArea() : null;
  const inSekhema = isInSekhemaTrial(areaInfo);

  for (let i = 0; i < entities.length; i++) {
    const c = entities[i];
    if (!c || !isValidServerEntityId(c.id) || c.isLocalPlayer) continue;
    if (inSekhema && isSekhemaVaultChest(c)) continue;
    const rawX = Number.isFinite(c.gridX) ? c.gridX : c.x;
    const rawY = Number.isFinite(c.gridY) ? c.gridY : c.y;
    if (!Number.isFinite(rawX) || !Number.isFinite(rawY)) continue;
    const gx = Math.round(rawX);
    const gy = Math.round(rawY);

    const nm = String(c.baseEntityPath || c.path || c.name || '');
    const rn = String(c.renderName || '');
    const sub = String(c.entitySubtype || '');

    const isFinal = DEPTHS_FINAL_RX.test(nm) || DEPTHS_FINAL_RX.test(rn);
    const isStrongboxOrMagic =
      DEPTHS_STRONGBOX_RX.test(sub) || DEPTHS_STRONGBOX_RX.test(nm) || DEPTHS_STRONGBOX_RX.test(rn);
    if (!isFinal && !isStrongboxOrMagic) continue;

    const reg = isFinal ? S.depthsFinalReg : S.depthsChestReg;
    const prev = reg.get(c.id);
    const wasSkipped = Boolean(prev && (prev.skipped || prev._swSkipped));
    const opened = wasSkipped || c.chestIsOpened === true;
    const rec = {
      id: c.id,
      gx,
      gy,
      gridX: gx,
      gridY: gy,
      opened,
      skipped: wasSkipped,
      _swSkipped: wasSkipped,
      isFinal,
      name: rn || nm.split('/').pop() || 'Chest',
    };
    if (!prev && isFinal) {
      log(`[Depths] FINAL chest found: ${rec.name} @(${gx},${gy})`);
    }
    reg.set(c.id, rec);
  }
}

function getLootCandidates(player, deps) {
  if (deps && typeof deps.getLootUtilityCandidates === 'function') {
    return deps.getLootUtilityCandidates(player) || [];
  }
  try {
    const raw = getLootCandidatesForMapper(200) || [];
    return raw
      .map((l) => ({
        x: Number.isFinite(l.x) ? l.x : (l.entity?.gridX ?? l.gridX),
        y: Number.isFinite(l.y) ? l.y : (l.entity?.gridY ?? l.gridY),
        meta: l.meta || { name: l.itemData?.baseName || l.itemData?.uniqueName || l.name || l.renderName || 'drop' },
      }))
      .filter((l) => Number.isFinite(l.x) && Number.isFinite(l.y));
  } catch (_) {
    return [];
  }
}

function getNearestSweepLootThrottled(player, now, deps) {
  if (now - subAreaSweepLootScanAt >= SUBAREA_LOOT_SCAN_MS) {
    subAreaSweepLootScanAt = now;
    let best = null;
    for (const c of getLootCandidates(player, deps)) {
      const d = Math.hypot(c.x - player.gridX, c.y - player.gridY);
      if (!best || d < best.d) {
        best = { x: c.x, y: c.y, kind: 'loot', d, name: String(c.meta?.name || 'drop') };
      }
    }
    subAreaSweepLootCache = best;
  }
  return subAreaSweepLootCache;
}

function subAreaLootStep(player, now, owner, tag, deps) {
  if (now - subAreaLootScanAt > SUBAREA_LOOT_SCAN_MS) {
    subAreaLootScanAt = now;
    subAreaLootLive.clear();
    subAreaLootNear = null;
    let bestD = Infinity;
    for (const c of getLootCandidates(player, deps)) {
      if (!Number.isFinite(c.x) || !Number.isFinite(c.y)) continue;
      const key = `${Math.round(c.x / 4)}|${Math.round(c.y / 4)}`;
      subAreaLootLive.add(key);
      const until = subAreaLootBans.get(key);
      if (until && now < until) continue;
      if ((subAreaLootTries.get(key) || 0) >= SUBAREA_LOOT_MAX_TRIES) continue;
      const d = Math.hypot(c.x - player.gridX, c.y - player.gridY);
      if (d < bestD) {
        bestD = d;
        subAreaLootNear = { key, x: c.x, y: c.y, name: String(c.meta?.name || 'drop') };
      }
    }
  }

  if (subAreaLootTgt) {
    if (!subAreaLootLive.has(subAreaLootTgt.key)) {
      subAreaLootTgt = null;
    } else if (now - subAreaLootTgt.at > SUBAREA_LOOT_GIVEUP_MS) {
      const n = (subAreaLootTries.get(subAreaLootTgt.key) || 0) + 1;
      subAreaLootTries.set(subAreaLootTgt.key, n);
      subAreaLootBans.set(subAreaLootTgt.key, now + SUBAREA_LOOT_BAN_MS);
      log(`[${tag}] mid-loot timeout (${n}/${SUBAREA_LOOT_MAX_TRIES}): ${subAreaLootTgt.name}`);
      subAreaLootTgt = null;
    }
  }

  if (!subAreaLootTgt && subAreaLootNear) {
    const n = subAreaLootTries.get(subAreaLootNear.key) || 0;
    if (n < SUBAREA_LOOT_MAX_TRIES) {
      subAreaLootTgt = { ...subAreaLootNear, at: now };
    }
  }

  if (!subAreaLootTgt) return null;
  const d = Math.hypot(subAreaLootTgt.x - player.gridX, subAreaLootTgt.y - player.gridY);
  if (d <= SUBAREA_LOOT_ARRIVE_D) {
    stopMovement(owner.o, { onlyIfMoving: true });
    MI.release(owner.o);
    if (MB.cur.owner === owner.o || MB.hold.owner === owner.o) MB.release(owner.o);
    return `grabbing '${subAreaLootTgt.name}' (${Math.round(d)}u)`;
  }
  if (now >= (S.dodgeMoveSuppressUntil || 0)) {
    if (now - subAreaLootWalkAt > SUBAREA_LOOT_WALK_MS) {
      subAreaLootWalkAt = now;
      MI.walkStep(owner, subAreaLootTgt.x, subAreaLootTgt.y, `${tag} Loot`, '');
    } else {
      MI.step(owner);
    }
  }
  return `walking to '${subAreaLootTgt.name}' (${Math.round(d)}u)`;
}

function getMovementLockInfo() {
  let locked;
  try {
    locked = Boolean(POE2Cache.isMovementLocked && POE2Cache.isMovementLocked());
  } catch (_) {
    locked = false;
  }
  const source = locked ? POE2Cache._movementLockSource || 'unknown' : '';
  return { locked, source };
}

const SUBAREA_INVULN_BUFF_RX =
  /invulnerab|cannot_be_damaged|abyss_lightless_well_immune|immune_to_damage|essence_trapped/i;

export function isSubAreaBlockingHostile(m) {
  if (!m || !m.isHostile || (m.id !== undefined && !isValidServerEntityId(m.id))) return false;
  if (
    m.isFriendly === true ||
    m.isAllied === true ||
    m.isMine === true ||
    m.entityType === 'MonsterFriendly' ||
    m.entitySubtype === 'MonsterFriendly' ||
    m.reaction === 1
  ) {
    return false;
  }
  if (m.isAlive === false || m.isDead === true) return false;
  const hp = m.healthCurrent ?? m.hp;
  if (Number.isFinite(hp) && hp <= 0) return false;
  if (
    m.isTargetable === false ||
    m.isHiddenMonster === true ||
    m.cannotBeDamaged === true ||
    m.cannotBeDamagedByNonPlayer === true ||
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
      if (nm && SUBAREA_INVULN_BUFF_RX.test(nm)) return false;
    }
  }
  return true;
}

function hasNearbyHostiles(maxDist = HOSTILE_R) {
  try {
    const mobs =
      typeof POE2Cache.getHostileMonsters === 'function'
        ? POE2Cache.getHostileMonsters(maxDist) || []
        : POE2Cache.getEntities({ type: 'Monster', aliveOnly: true, lightweight: true, maxDistance: maxDist }) || [];
    for (let i = 0; i < mobs.length; i++) {
      if (isSubAreaBlockingHostile(mobs[i])) return true;
    }
  } catch (_) {
    return false;
  }
  return false;
}

function resolveTransitionEntityId(t) {
  if (t && isValidServerEntityId(t.id)) {
    return t.id;
  }
  if (t && isUserPtr(t.address) && !POE2Cache.inLoadingTransition && (!poe2 || isInGameMemorySafe(poe2))) {
    const memId = ru32(poe2, t.address + OFFSETS.ENTITY.Id);
    if (memId !== null && isValidServerEntityId(memId)) return memId;
  }
  if (t && Number.isFinite(t.gridX) && Number.isFinite(t.gridY)) {
    try {
      const near = POE2Cache.getEntities({ lightweight: true, includeTileEntities: true, maxDistance: 600 }) || [];
      let bestId = 0;
      let bestD = 12;
      for (let i = 0; i < near.length; i++) {
        const e = near[i];
        if (!e || !isValidServerEntityId(e.id) || !Number.isFinite(e.gridX) || !Number.isFinite(e.gridY)) continue;
        if (t.address && e.address && e.address === t.address) return e.id;
        const d = Math.hypot(e.gridX - t.gridX, e.gridY - t.gridY);
        if (d < bestD && isSubAreaExitName(e.baseEntityPath || e.path || e.name)) {
          bestD = d;
          bestId = e.id;
        }
      }
      if (bestId > 0) return bestId;
    } catch (_) {
      return 0;
    }
  }
  return 0;
}

function findExitFromAreaTransitions(player) {
  if (!isSubAreaWorldSafe() || !player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) {
    return null;
  }
  try {
    const curArea = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
    const curAreaId = String(curArea?.areaId || curArea?.id || '').trim();
    const transitions = getTransitionDestinations(poe2) || [];
    let best = null;
    let bestD = Infinity;
    let bestNamed = null;
    let bestNamedD = Infinity;

    for (let i = 0; i < transitions.length; i++) {
      const t = transitions[i];
      if (!t || !Number.isFinite(t.gridX) || !Number.isFinite(t.gridY)) continue;
      if (t.gridX === 0 && t.gridY === 0) continue;
      if (t.isInArea === true) continue;
      if (curAreaId && t.destinationAreaId && t.destinationAreaId === curAreaId) continue;
      const isTransKind = t.kind === 'transition' || isSubAreaExitName(t.path || t.destinationAreaName || '');
      if (!isTransKind) continue;
      const id = resolveTransitionEntityId(t);
      const d = Math.hypot(t.gridX - player.gridX, t.gridY - player.gridY);
      const destName = String(t.destinationAreaName || '');
      const cand = { id, address: t.address || 0, gridX: Math.round(t.gridX), gridY: Math.round(t.gridY) };
      if (S.depthsParentName && destName === S.depthsParentName) {
        if (d < bestNamedD) {
          bestNamedD = d;
          bestNamed = cand;
        }
      } else if (d < bestD) {
        bestD = d;
        best = cand;
      }
    }
    const pick = bestNamed || best;
    return pick || null;
  } catch (_) {
    return null;
  }
}

function findSubAreaExit(player, maxDistance = 360) {
  if (!isSubAreaWorldSafe() || !player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) {
    return null;
  }
  const fromTransitions = findExitFromAreaTransitions(player);
  if (fromTransitions && fromTransitions.id > 0) {
    return { id: fromTransitions.id, gridX: fromTransitions.gridX, gridY: fromTransitions.gridY };
  }

  try {
    let best = null;
    let bestD = Infinity;
    let bestNamed = null;
    let bestNamedD = Infinity;
    const broad = POE2Cache.getEntities({ lightweight: true, includeTileEntities: true, maxDistance }) || [];
    let ents = broad;
    if (broad.length >= 128) {
      const tokens = ['AreaTransition', 'AreaTransition_Animate', 'AbyssalDepthsExit', 'Ladder'];
      const merged = broad.slice();
      const seenIds = new Set();
      for (let i = 0; i < broad.length; i++) {
        if (broad[i]?.id) seenIds.add(broad[i].id);
      }
      for (let t = 0; t < tokens.length; t++) {
        const sub =
          POE2Cache.getEntities({
            nameContains: tokens[t],
            lightweight: true,
            includeTileEntities: true,
            maxDistance,
          }) || [];
        for (let j = 0; j < sub.length; j++) {
          const e = sub[j];
          if (!e || !e.id || seenIds.has(e.id)) continue;
          seenIds.add(e.id);
          merged.push(e);
        }
      }
      ents = merged;
    }
    for (let i = 0; i < ents.length; i++) {
      const e = ents[i];
      if (!e || !isValidServerEntityId(e.id) || !isSubAreaExitName(e.baseEntityPath || e.path || e.name)) continue;
      if (!Number.isFinite(e.gridX) || !Number.isFinite(e.gridY)) continue;
      const d = Math.hypot(e.gridX - player.gridX, e.gridY - player.gridY);
      if (S.depthsParentName && String(e.renderName || '') === S.depthsParentName) {
        if (d < bestNamedD) {
          bestNamed = e;
          bestNamedD = d;
        }
      } else if (d < bestD) {
        best = e;
        bestD = d;
      }
    }
    const pick = bestNamed || best;
    if (pick) return { id: pick.id, gridX: Math.round(pick.gridX), gridY: Math.round(pick.gridY) };
    if (fromTransitions) {
      return { id: fromTransitions.id, gridX: fromTransitions.gridX, gridY: fromTransitions.gridY };
    }
    return null;
  } catch (_) {
    return fromTransitions
      ? { id: fromTransitions.id, gridX: fromTransitions.gridX, gridY: fromTransitions.gridY }
      : null;
  }
}

function scanSubAreaDoodads(patternFn, outArr, nameTokens = null) {
  if (!isSubAreaWorldSafe()) return;
  try {
    const broad =
      POE2Cache.getEntities({
        lightweight: true,
        includeBuffs: false,
        includeTileEntities: true,
        maxDistance: 500,
      }) || [];
    const getDoodadKey = (e) => {
      if (!e) return '';
      if (Number(e.id) > 0) return e.id;
      if (e.address) return `addr:${e.address}`;
      if (Number.isFinite(e.gridX) && Number.isFinite(e.gridY)) {
        return `pos:${Math.round(e.gridX)},${Math.round(e.gridY)}`;
      }
      return '';
    };
    let ents = broad;
    if (broad.length >= 128 && Array.isArray(nameTokens) && nameTokens.length > 0) {
      const merged = broad.slice();
      const seenIds = new Set();
      for (let i = 0; i < broad.length; i++) {
        const k = getDoodadKey(broad[i]);
        if (k !== '') seenIds.add(k);
      }
      for (let t = 0; t < nameTokens.length; t++) {
        const sub =
          POE2Cache.getEntities({
            nameContains: nameTokens[t],
            lightweight: true,
            includeBuffs: false,
            includeTileEntities: true,
            maxDistance: 500,
          }) || [];
        for (let j = 0; j < sub.length; j++) {
          const e = sub[j];
          const k = getDoodadKey(e);
          if (k === '' || seenIds.has(k)) continue;
          seenIds.add(k);
          merged.push(e);
        }
      }
      ents = merged;
    }
    const seen = new Set(outArr.map((d) => d.id));
    for (let i = 0; i < ents.length && outArr.length < 256; i++) {
      const e = ents[i];
      if (!e || !Number.isFinite(e.gridX) || !Number.isFinite(e.gridY)) continue;
      const k = getDoodadKey(e);
      if (k === '' || seen.has(k)) continue;
      const p = String(e.baseEntityPath || e.path || e.name || '');
      if (!patternFn(p)) continue;
      seen.add(k);
      outArr.push({ id: k, gx: Math.round(e.gridX), gy: Math.round(e.gridY) });
    }
  } catch (_) {}
}

function runSharedLeaveStep(cfg, player, now, why, deps) {
  if (!isSubAreaWorldSafe() || !isSubAreaPlayerAliveFinite(player)) {
    MI.hold(cfg.owner);
    return true;
  }
  if (S[cfg.leavePendingKey] && now < S[cfg.leavePendingKey]) {
    MI.hold(cfg.owner);
    S.statusMessage = `${cfg.title}: leave interact pending`;
    return true;
  }

  if (S[cfg.leaveTriesKey] >= 5) {
    S[cfg.exitKey] = null;
    S[cfg.leaveTriesKey] = 0;
    S[cfg.exitScanKey] = 0;
    sendReturnToSurface();
  }

  if ((!S[cfg.exitKey] || !S[cfg.exitKey].id) && now - S[cfg.exitScanKey] > 3000) {
    S[cfg.exitScanKey] = now;
    const found = findSubAreaExit(player, 400);
    if (found) {
      S[cfg.exitKey] = found;
      log(`[${cfg.tag}] exit marked id=${found.id} @(${found.gridX},${found.gridY})`);
    } else if (!S[cfg.exitWarnedKey] && S[cfg.inAtKey] && now - S[cfg.inAtKey] > 5000) {
      S[cfg.exitWarnedKey] = true;
      log(`[${cfg.tag}] WARN: no physical return exit entity found yet`);
    }
  }

  const exit = S[cfg.exitKey];
  if (!exit || !Number.isFinite(exit.gridX) || !Number.isFinite(exit.gridY)) {
    if (now - S[cfg.rtsAtKey] > 15000) {
      S[cfg.rtsAtKey] = now;
      sendReturnToSurface();
    }
    MI.hold(cfg.owner);
    S.statusMessage = `${cfg.title}: LEAVING (${why}) -- searching exit`;
    return true;
  }

  const xd = Math.hypot(exit.gridX - player.gridX, exit.gridY - player.gridY);
  if (xd > SUBAREA_EXIT_INTERACT_D) {
    if (now >= (S.dodgeMoveSuppressUntil || 0)) {
      if (now - S[cfg.walkAtKey] > WALK_REISSUE_MS) {
        S[cfg.walkAtKey] = now;
        MI.walkStep(cfg.owner, exit.gridX, exit.gridY, `${cfg.tag} EXIT`, '');
      } else {
        MI.step(cfg.owner);
      }
    }
    S.statusMessage = `${cfg.title}: LEAVING (${why}) -- walking to exit ${Math.round(xd)}u`;
    return true;
  }

  if (now - S[cfg.leaveTryAtKey] > 4000) {
    let interactTarget = exit;
    if (!interactTarget.id) {
      const refreshed = findSubAreaExit(player, 80);
      if (refreshed && refreshed.id) {
        S[cfg.exitKey] = refreshed;
        interactTarget = refreshed;
      }
    }
    S[cfg.leaveTriesKey]++;
    S[cfg.leaveTryAtKey] = now;
    S[cfg.leavePendingKey] = now + 3500;
    if (interactTarget.id) {
      interactEntitySafe(interactTarget, deps);
      log(`[${cfg.tag}] LEAVE (${why}) -> interact exit at ${Math.round(xd)}u (try ${S[cfg.leaveTriesKey]})`);
    } else {
      sendReturnToSurface();
    }
  }
  MI.hold(cfg.owner);
  S.statusMessage = `${cfg.title}: LEAVING (${why}) -- at exit`;
  return true;
}

function runSharedEnterStep(cfg, player, now, deps) {
  if (!S.settings[cfg.enabledSetting] || !isSubAreaPlayerAliveFinite(player)) {
    S[cfg.entranceKey] = null;
    MI.release(cfg.owner.o);
    return false;
  }
  if (!isSubAreaWorldSafe()) return false;
  const ai = POE2Cache.getArea
    ? POE2Cache.getArea()
    : typeof poe2?.getAreaInfo === 'function'
      ? poe2.getAreaInfo()
      : null;
  if (ai && ai.isValid) {
    if (cfg.areaRx.test(String(ai.areaId || ''))) return false;
    if (S[cfg.descendedInstKey] && ai.areaInstance === S[cfg.descendedInstKey]) return false;
  }
  if (S[cfg.banUntilKey] && now < S[cfg.banUntilKey]) {
    MI.release(cfg.owner.o);
    return false;
  }

  if (S[cfg.pendingUntilKey] && now < S[cfg.pendingUntilKey]) {
    MI.hold(cfg.owner);
    S.statusMessage = `${cfg.title}: descending...`;
    return true;
  }

  if (now - S[cfg.scanAtKey] > 1000) {
    S[cfg.scanAtKey] = now;
    S[cfg.entranceKey] = null;
    try {
      let bestD = Infinity;
      const ents =
        POE2Cache.getEntities({
          nameContains: 'Abyss',
          lightweight: true,
          includeTileEntities: true,
          maxDistance: 120,
        }) || [];
      for (let i = 0; i < ents.length; i++) {
        const e = ents[i];
        if (!e || !isValidServerEntityId(e.id) || !Number.isFinite(e.gridX) || !Number.isFinite(e.gridY)) continue;
        if (!cfg.matchEntranceName(String(e.baseEntityPath || e.path || e.name || ''))) continue;
        if (e.isTargetable === false) continue;
        const d = Math.hypot(e.gridX - player.gridX, e.gridY - player.gridY);
        if (d < bestD) {
          bestD = d;
          S[cfg.entranceKey] = e;
        }
      }
    } catch (_) {}
  }

  const ent = S[cfg.entranceKey];
  if (!ent) {
    MI.release(cfg.owner.o);
    return false;
  }
  const d = Math.hypot(ent.gridX - player.gridX, ent.gridY - player.gridY);
  if (d > ENTRANCE_INTERACT_D) {
    if (now >= (S.dodgeMoveSuppressUntil || 0)) {
      if (now - S[cfg.walkAtKey] > WALK_REISSUE_MS) {
        S[cfg.walkAtKey] = now;
        MI.walkStep(cfg.owner, ent.gridX, ent.gridY, `${cfg.tag} Entrance`, '');
      } else {
        MI.step(cfg.owner);
      }
    }
    S.statusMessage = `${cfg.title}: approaching entrance (${Math.round(d)}u)`;
    return true;
  }

  if (hasNearbyHostiles(HOSTILE_R)) {
    S[cfg.clearSinceKey] = 0;
    MI.hold(cfg.owner);
    S.statusMessage = `${cfg.title}: clearing entrance hostiles...`;
    return true;
  }
  if (S[cfg.clearSinceKey] === 0) S[cfg.clearSinceKey] = now;
  if (now - S[cfg.clearSinceKey] < CLEAR_HOLD_MS) {
    MI.hold(cfg.owner);
    return true;
  }

  if (S[cfg.triesKey] >= 3) {
    S[cfg.banUntilKey] = now + 120000;
    S[cfg.triesKey] = 0;
    S[cfg.entranceKey] = null;
    MI.release(cfg.owner.o);
    return false;
  }

  S[cfg.triesKey]++;
  S[cfg.pendingUntilKey] = now + 4000;
  S.subAreaEnterPendingUntil = now + 8000;
  if (ai && ai.isValid) {
    S.depthsParentName = getAreaDisplayName(ai) || S.depthsParentName;
    cfg.setPendingParentInst(ai.areaInstance || 0);
  }
  interactEntitySafe(ent, deps);
  MI.hold(cfg.owner);
  log(`[${cfg.tag}] descending (try ${S[cfg.triesKey]}/3)`);
  return true;
}

const DEPTHS_CFG = {
  tag: 'Depths',
  title: 'Abyssal Depths',
  owner: MOV.depths,
  areaRx: DEPTHS_AREA_RX,
  enabledSetting: 'abyssalDepthsEnabled',
  descendedInstKey: 'depthsDescendedInst',
  banUntilKey: 'depthsBanUntil',
  pendingUntilKey: 'depthsPendingUntil',
  scanAtKey: 'depthsScanAt',
  entranceKey: 'depthsLadder',
  walkAtKey: 'depthsWalkAt',
  clearSinceKey: 'depthsClearSince',
  triesKey: 'depthsTries',
  exitKey: 'depthsExit',
  exitScanKey: 'depthsExitScanAt',
  exitWarnedKey: 'depthsExitWarned',
  inAtKey: 'depthsInAt',
  rtsAtKey: 'depthsRtsAt',
  leavePendingKey: 'depthsLeavePendingUntil',
  leaveTryAtKey: 'depthsLeaveTryAt',
  leaveTriesKey: 'depthsLeaveTries',
  matchEntranceName: (nm) =>
    nm.includes('AbyssalDepths') || nm.includes('AbyssDepthsEntrance') || nm.includes('Ladder'),
  setPendingParentInst: (v) => {
    pendingDepthsParentInst = v;
  },
};

const VOID_CFG = {
  tag: 'Void',
  title: 'Lightless Void',
  owner: MOV.void,
  areaRx: VOID_AREA_RX,
  enabledSetting: 'lightlessVoidEnabled',
  descendedInstKey: 'voidDescendedInst',
  banUntilKey: 'voidBanUntil',
  pendingUntilKey: 'voidPendingUntil',
  scanAtKey: 'voidScanAt',
  entranceKey: 'voidPortal',
  walkAtKey: 'voidWalkAt',
  clearSinceKey: 'voidClearSince',
  triesKey: 'voidTries',
  exitKey: 'voidExit',
  exitScanKey: 'voidExitScanAt',
  exitWarnedKey: 'voidExitWarned',
  inAtKey: 'voidInAt',
  rtsAtKey: 'voidRtsAt',
  leavePendingKey: 'voidLeavePendingUntil',
  leaveTryAtKey: 'voidLeaveTryAt',
  leaveTriesKey: 'voidLeaveTries',
  matchEntranceName: (nm) => nm.includes('AbyssBoss') || nm.includes('Lightless') || nm.includes('DarkDomain'),
  setPendingParentInst: (v) => {
    pendingVoidParentInst = v;
  },
};

export function depthsLeaveStep(player, now, why, deps) {
  return runSharedLeaveStep(DEPTHS_CFG, player, now, why, deps);
}

export function voidLeaveStep(player, now, why, deps) {
  return runSharedLeaveStep(VOID_CFG, player, now, why, deps);
}

export function depthsEnterStep(player, now, deps) {
  return runSharedEnterStep(DEPTHS_CFG, player, now, deps);
}

export function voidEnterStep(player, now, deps) {
  return runSharedEnterStep(VOID_CFG, player, now, deps);
}

function depthsBanned(key, now) {
  const u = S.depthsBans.get(key);
  return Boolean(u && now < u);
}

function depthsGoalStillOpen(g) {
  if (!g) return false;
  if (g.kind === 'final') {
    const r = S.depthsFinalReg.get(g.id);
    return Boolean(r && !r.opened && !r.skipped);
  }
  if (g.kind === 'chest') {
    const r = S.depthsChestReg.get(g.id);
    return Boolean(r && !r.opened && !r.skipped);
  }
  if (g.kind === 'checkpoint') return !S.depthsCkVisited.has(g.key.slice(2));
  if (g.kind === 'explore') return !S.depthsDoodadVisited.has(g.id);
  return false;
}

function depthsPickGoal(px, py, now) {
  const cand = [];
  for (const [id, r] of S.depthsFinalReg) {
    if (!r.opened && !r.skipped && !depthsBanned(`f:${id}`, now)) {
      cand.push({ kind: 'final', key: `f:${id}`, id, pri: 0, x: r.gx, y: r.gy, label: r.name || 'FINAL TROVE' });
    }
  }
  if (!cand.length) {
    for (const [id, r] of S.depthsChestReg) {
      if (!r.opened && !r.skipped && !depthsBanned(`c:${id}`, now)) {
        cand.push({ kind: 'chest', key: `c:${id}`, id, pri: 1, x: r.gx, y: r.gy, label: r.name || 'Chest' });
      }
    }
  }
  if (!cand.length) {
    for (const [key, ck] of S.depthsCkSeen) {
      if (!S.depthsCkVisited.has(key) && !depthsBanned(`k:${key}`, now)) {
        cand.push({ kind: 'checkpoint', key: `k:${key}`, id: 0, pri: 2, x: ck.gx, y: ck.gy, label: 'Checkpoint' });
      }
    }
  }
  if (!cand.length) {
    for (const d of S.depthsDoodads) {
      if (!S.depthsDoodadVisited.has(d.id) && !depthsBanned(`d:${d.id}`, now)) {
        cand.push({ kind: 'explore', key: `d:${d.id}`, id: d.id, pri: 3, x: d.gx, y: d.gy, label: 'Explore' });
      }
    }
  }
  if (!cand.length) return null;
  let best = null;
  let bestD = Infinity;
  for (const c of cand) {
    const d = Math.hypot(c.x - px, c.y - py);
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return best;
}

function depthsResetExploration(now) {
  S.depthsScan2At = 0;
  S.depthsFinalReg.clear();
  S.depthsChestReg.clear();
  S.depthsCkSeen.clear();
  S.depthsCkVisited.clear();
  S.depthsDoodads = [];
  S.depthsDoodadVisited.clear();
  S.depthsGoal = null;
  S.depthsGoalBestD = 1e9;
  S.depthsGoalBestAt = now;
  S.depthsGoalStandAt = 0;
  S.depthsChestInteractAt = 0;
  S.depthsBans.clear();
  S.depthsDoneAt = 0;
  S.depthsDonePendingAt = 0;
  S.depthsNoTargetLogAt = 0;
  S.depthsRtsAt = 0;
  S.depthsRtsTries = 0;
  S.depthsLeaveMode = false;
  S.depthsLeavePendingUntil = 0;
  S.depthsWalkAt = 0;
  S.depthsDoodadScanTries = 0;
  S.depthsSweepLootLogKey = '';
  subAreaLootReset();
}

function depthsInitOnEnter(player, areaInfo, now) {
  pushSubAreaContext(areaInfo.areaId);
  S.depthsInAt = now;
  if (pendingDepthsParentInst) {
    S.depthsDescendedInst = pendingDepthsParentInst;
    pendingDepthsParentInst = 0;
  }
  depthsResetExploration(now);
  S.depthsMoveX = player.gridX;
  S.depthsMoveY = player.gridY;
  S.depthsMoveAt = now;
  S.depthsExit = areaInfo?.isLoaded === false ? null : findSubAreaExit(player, 140);
  S.depthsExitWarned = false;
  S.depthsExitScanAt = 0;
  S.depthsLeaveTries = 0;
  S.depthsLeaveTryAt = 0;
  S.subAreaEnterPendingUntil = 0;
  stampSubAreaRoundTrip(now);

  if (S.depthsCompletedInst && areaInfo.areaInstance === S.depthsCompletedInst) {
    S.depthsLeaveMode = true;
    log(`[Depths] RE-ENTER already-completed instance=${S.depthsCompletedInst} -> exiting immediately`);
  } else {
    log(`[Depths] IN ${areaInfo.areaId}`);
  }
}

function depthsHandleDonePhase(player, now, deps) {
  const dwell = now - S.depthsDoneAt;
  if (now - S.depthsScan2At > 2000) {
    S.depthsScan2At = now;
    depthsRescanChests();
  }
  let swChest = null;
  let swChestD = Infinity;
  for (const r of S.depthsChestReg.values()) {
    if (r.opened || r.skipped) continue;
    const d = Math.hypot(r.gx - player.gridX, r.gy - player.gridY);
    if (d < swChestD && d < 250) {
      swChestD = d;
      swChest = r;
    }
  }
  const swLoot = getNearestSweepLootThrottled(player, now, deps);
  const lootBusy = Boolean(swChest) || Boolean(swLoot) || now - S.utilityLastServicedAt < 2500;
  if (dwell < LOOT_GRACE_MS || (dwell < LOOT_GRACE_CAP_MS && lootBusy)) {
    const sw = swChest ? { x: swChest.gx, y: swChest.gy, kind: 'chest', d: swChestD } : swLoot;
    if (sw && sw.d > (sw.kind === 'chest' ? DEPTHS_CHEST_STAND_D : 8)) {
      if (now - S.depthsWalkAt > WALK_REISSUE_MS) {
        S.depthsWalkAt = now;
        MI.walkStep(MOV.depths, sw.x, sw.y, 'Depths Sweep', '');
      } else {
        MI.step(MOV.depths);
      }
      S.depthsMoveAt = now;
      S.depthsGoalStandAt = 0;
      S.statusMessage = `Abyssal Depths: COMPLETE -- sweeping ${sw.kind} ${Math.round(sw.d)}u`;
    } else if (sw && sw.kind === 'chest' && swChest) {
      MI.hold(MOV.depths);
      if (now - (S.depthsChestInteractAt || 0) >= DEPTHS_CHEST_INTERACT_COOLDOWN_MS) {
        S.depthsChestInteractAt = now;
        interactEntitySafe(swChest, deps);
      }
      if (S.depthsGoalStandAt === 0) S.depthsGoalStandAt = now;
      else if (now - S.depthsGoalStandAt > DEPTHS_CHEST_OPEN_WAIT_MS) {
        swChest.opened = true;
        swChest.skipped = true;
        swChest._swSkipped = true;
        S.depthsGoalStandAt = 0;
        log('[Depths] sweep chest not opening after 12s -> skipped');
      }
      S.statusMessage = `Abyssal Depths: COMPLETE -- opening chest (${Math.round(swChestD)}u)`;
    } else {
      stopMovement(MOV.depths.o, { onlyIfMoving: true });
      MI.release(MOV.depths.o);
      if (MB.cur.owner === MOV.depths.o || MB.hold.owner === MOV.depths.o) MB.release(MOV.depths.o);
      S.depthsGoalStandAt = 0;
      S.statusMessage = 'Abyssal Depths: COMPLETE -- loot grace';
    }
    return true;
  }

  if (!S.depthsLeaveMode) {
    sendReturnToSurface();
    S.depthsLeaveMode = true;
  }
  return depthsLeaveStep(player, now, 'complete', deps);
}

function depthsScanPeriodic(player, now) {
  if (!isSubAreaWorldSafe() || !isSubAreaPlayerAliveFinite(player)) return;
  if (now - S.depthsScan2At > 2000) {
    S.depthsScan2At = now;
    depthsRescanChests();
    try {
      const icons = typeof poe2?.getMinimapIcons === 'function' ? poe2.getMinimapIcons() || [] : [];
      for (let i = 0; i < icons.length; i++) {
        const ic = icons[i];
        if (!ic || ic.hidden || (ic.iconType !== 624 && ic.iconType !== 626)) continue;
        if (!Number.isFinite(ic.gridX) || !Number.isFinite(ic.gridY)) continue;
        const rx = Math.round(ic.gridX);
        const ry = Math.round(ic.gridY);
        const key = `${rx}|${ry}`;
        if (!S.depthsCkSeen.has(key)) S.depthsCkSeen.set(key, { gx: rx, gy: ry });
        if (ic.iconType === 624) S.depthsCkVisited.add(key);
      }
    } catch (_) {}
    if (S.depthsDoodads.length < 256) {
      S.depthsDoodadScanTries++;
      scanSubAreaDoodads((p) => p.includes('Doodads/Leagues/AbyssNew'), S.depthsDoodads, ['AbyssNew']);
    }
  }

  for (const [key, ck] of S.depthsCkSeen) {
    if (!S.depthsCkVisited.has(key) && Math.hypot(ck.gx - player.gridX, ck.gy - player.gridY) <= DEPTHS_CK_VISIT_D) {
      S.depthsCkVisited.add(key);
    }
  }
  for (const dd of S.depthsDoodads) {
    if (!S.depthsDoodadVisited.has(dd.id) && Math.hypot(dd.gx - player.gridX, dd.gy - player.gridY) <= DOODAD_VISIT_D) {
      S.depthsDoodadVisited.add(dd.id);
    }
  }
}

function depthsCheckFinalCompletion(areaInfo, now) {
  if (S.depthsFinalReg.size === 0) return false;
  let allOpen = true;
  for (const r of S.depthsFinalReg.values()) {
    if (!r.opened) {
      allOpen = false;
      break;
    }
  }
  if (!allOpen) {
    S.depthsDonePendingAt = 0;
    return false;
  }

  if (S.depthsDonePendingAt === 0) S.depthsDonePendingAt = now;
  const btn = depthsSurfaceButtonVisibleThrottled(now);
  const btnSeen = btn !== null && btn !== false && Boolean(btn);
  if (btnSeen || (btn === null && now - S.depthsDonePendingAt > 2500) || now - S.depthsDonePendingAt > 8000) {
    S.depthsDoneAt = now;
    S.depthsGoal = null;
    S.depthsCompletedInst = areaInfo.areaInstance || 0;
    log(`[Depths] ALL ${S.depthsFinalReg.size} FINAL chest(s) OPENED -> returning to surface`);
    MI.hold(MOV.depths);
    return true;
  }
  MI.hold(MOV.depths);
  S.statusMessage = 'Abyssal Depths: finals opened -- awaiting Return-to-Surface confirm';
  return true;
}

function depthsHandleEmptyNoTarget(areaInfo, now) {
  const btn = depthsSurfaceButtonVisibleThrottled(now);
  const btnSeen = btn !== null && btn !== false && Boolean(btn);
  if (!_depthsEmptyObjAt || now < _depthsEmptyObjAt || now - _depthsEmptyObjAt >= 1000) {
    _depthsEmptyObjAt = now;
    _depthsEmptyObjDone = objectiveTypeComplete('depths');
  }
  const objDone = _depthsEmptyObjDone;
  if (btnSeen || objDone) {
    S.depthsDoneAt = now;
    S.depthsCompletedInst = areaInfo.areaInstance || 0;
    log(`[Depths] No targets left (${btnSeen ? 'surface button' : 'objective'} confirmed) -> returning to surface`);
    MI.hold(MOV.depths);
    return true;
  }
  if (!S.depthsNoTargetLogAt) {
    S.depthsNoTargetLogAt = now;
  } else if (S.depthsDoodadScanTries >= 2 && now - S.depthsNoTargetLogAt >= SUBAREA_EMPTY_EXIT_MS) {
    S.depthsDoneAt = now;
    S.depthsCompletedInst = areaInfo.areaInstance || 0;
    log('[Depths] Empty Depths with no remaining targets after 15s -> returning to surface');
    MI.hold(MOV.depths);
    return true;
  }
  MI.hold(MOV.depths);
  S.statusMessage = 'Abyssal Depths: no targets left';
  return true;
}

function depthsDriveActiveGoal(player, now, deps) {
  const gd = Math.hypot(S.depthsGoal.x - player.gridX, S.depthsGoal.y - player.gridY);
  const isChestGoal = S.depthsGoal.kind === 'final' || S.depthsGoal.kind === 'chest';
  if (isChestGoal && gd <= DEPTHS_CHEST_STAND_D) {
    MI.hold(MOV.depths);
    if (now - (S.depthsChestInteractAt || 0) >= DEPTHS_CHEST_INTERACT_COOLDOWN_MS) {
      S.depthsChestInteractAt = now;
      const rec = (S.depthsGoal.kind === 'final' ? S.depthsFinalReg : S.depthsChestReg).get(S.depthsGoal.id);
      if (rec) interactEntitySafe(rec, deps);
    }
    if (S.depthsGoalStandAt === 0) S.depthsGoalStandAt = now;
    else if (now - S.depthsGoalStandAt > DEPTHS_CHEST_OPEN_WAIT_MS) {
      S.depthsBans.set(S.depthsGoal.key, now + 120000);
      const rec = (S.depthsGoal.kind === 'final' ? S.depthsFinalReg : S.depthsChestReg).get(S.depthsGoal.id);
      if (rec) {
        rec.skipped = true;
        rec._swSkipped = true;
        rec.opened = true;
      }
      log(`[Depths] ${S.depthsGoal.label} not opening after 12s -> defer 2min`);
      S.depthsGoal = null;
    }
  } else {
    S.depthsGoalStandAt = 0;
    if (now - S.depthsWalkAt > WALK_REISSUE_MS) {
      S.depthsWalkAt = now;
      MI.walkStep(MOV.depths, S.depthsGoal.x, S.depthsGoal.y, `Depths ${S.depthsGoal.label}`, '');
    } else {
      MI.step(MOV.depths);
    }
    if (gd < S.depthsGoalBestD - 10) {
      S.depthsGoalBestD = gd;
      S.depthsGoalBestAt = now;
    } else if (now - S.depthsGoalBestAt > GOAL_STALL_MS) {
      S.depthsBans.set(S.depthsGoal.key, now + 120000);
      S.depthsGoal = null;
    }
  }
  S.statusMessage = `Abyssal Depths: ${S.depthsGoal ? `${S.depthsGoal.kind} ${Math.round(gd)}u` : 're-pick'}`;
  return true;
}

export function depthsTick(player, areaInfo, now, deps) {
  if (!isSubAreaPlayerAliveFinite(player)) {
    MI.release('depths');
    return false;
  }
  if (!isSubAreaWorldSafe() || !areaInfo || !areaInfo.isValid) {
    return S.depthsInAt !== 0;
  }

  const inDepths = DEPTHS_AREA_RX.test(String(areaInfo.areaId || ''));
  if (!inDepths) {
    if (S.depthsInAt !== 0) {
      log(`[Depths] OUT after ${Math.round((now - S.depthsInAt) / 1000)}s -> back in ${areaInfo.areaId || '?'}`);
      S.depthsInAt = 0;
      S.depthsExit = null;
      S.depthsPendingUntil = 0;
      S.depthsClearSince = 0;
      S.depthsTries = 0;
      depthsResetExploration(now);
      MI.release('depths');
      S.depthsObjConfirmAt = now + 4000;
      S.subAreaEnterPendingUntil = 0;
      popSubAreaContext();
      stampSubAreaRoundTrip(now);
    }
    return false;
  }

  if (S.depthsInAt === 0) depthsInitOnEnter(player, areaInfo, now);
  if (now < (S.dodgeMoveSuppressUntil || 0)) return true;

  if (Number.isFinite(player.gridX) && Number.isFinite(player.gridY)) {
    if (!Number.isFinite(S.depthsMoveX) || !Number.isFinite(S.depthsMoveY)) {
      S.depthsMoveX = player.gridX;
      S.depthsMoveY = player.gridY;
      S.depthsMoveAt = now;
    } else if (Math.hypot(player.gridX - S.depthsMoveX, player.gridY - S.depthsMoveY) > 6) {
      S.depthsMoveAt = now;
      S.depthsMoveX = player.gridX;
      S.depthsMoveY = player.gridY;
    }
  }

  const plk = getMovementLockInfo();
  if (plk.locked && (plk.source === 'pickit' || plk.source === 'opener')) {
    S.utilityLastServicedAt = now;
    S.depthsMoveAt = now;
    S.statusMessage = `Abyssal Depths: yielding to ${plk.source}...`;
    return true;
  }

  if (S.depthsDoneAt) return depthsHandleDonePhase(player, now, deps);

  const stuck = now - S.depthsMoveAt > SUBAREA_STUCK_MS;
  const capped = now - S.depthsInAt > SUBAREA_CAP_MS;
  if (stuck || capped) {
    if (!S.depthsLeaveMode) log(`[Depths] leave latched (${stuck ? 'stuck 2min' : 'cap 15min'})`);
    S.depthsLeaveMode = true;
  }
  if (S.depthsLeaveMode) return depthsLeaveStep(player, now, stuck ? 'stuck' : 'timeout', deps);

  depthsScanPeriodic(player, now);
  if (depthsCheckFinalCompletion(areaInfo, now)) return true;

  const want = depthsPickGoal(player.gridX, player.gridY, now);
  const curValid = S.depthsGoal && !depthsBanned(S.depthsGoal.key, now) && depthsGoalStillOpen(S.depthsGoal);
  if (!curValid || (want && want.pri < S.depthsGoal.pri)) {
    if (want && (!S.depthsGoal || want.key !== S.depthsGoal.key)) {
      S.depthsGoal = want;
      S.depthsGoalBestD = 1e9;
      S.depthsGoalBestAt = now;
      S.depthsGoalStandAt = 0;
    } else if (!want) {
      S.depthsGoal = null;
    }
  }

  let finalOpen = false;
  for (const r of S.depthsFinalReg.values()) {
    if (!r.opened) {
      finalOpen = true;
      break;
    }
  }
  const atChest = Boolean(
    S.depthsGoal &&
    (S.depthsGoal.kind === 'final' || S.depthsGoal.kind === 'chest') &&
    Math.hypot(S.depthsGoal.x - player.gridX, S.depthsGoal.y - player.gridY) <= DEPTHS_CHEST_STAND_D
  );
  if (!finalOpen && !atChest) {
    const ls = subAreaLootStep(player, now, MOV.depths, 'Depths', deps);
    if (ls) {
      S.depthsMoveAt = now;
      S.depthsGoalStandAt = 0;
      S.depthsGoalBestAt = now;
      S.statusMessage = `Abyssal Depths: ${ls}`;
      return true;
    }
  }

  if (!S.depthsGoal) return depthsHandleEmptyNoTarget(areaInfo, now);
  S.depthsNoTargetLogAt = 0;
  return depthsDriveActiveGoal(player, now, deps);
}

function voidResetState(now) {
  S.voidExit = null;
  S.voidExitWarned = false;
  S.voidExitScanAt = 0;
  S.voidLeaveTries = 0;
  S.voidLeaveTryAt = 0;
  S.voidScan2At = 0;
  S.voidDoodads = [];
  S.voidDoodadVisited.clear();
  S.voidDoodadScanTries = 0;
  S.voidGoal = null;
  S.voidGoalBestD = 1e9;
  S.voidGoalBestAt = now;
  S.voidBans.clear();
  S.voidDoneAt = 0;
  S.voidNoTargetLogAt = 0;
  S.voidRtsAt = 0;
  S.voidRtsTries = 0;
  S.voidLeaveMode = false;
  S.voidLeavePendingUntil = 0;
  S.voidWalkAt = 0;
  S.voidBossSeen = false;
  S.voidBossDead = false;
  S.voidBossId = 0;
  S.voidBossLastSeenAt = 0;
  S.voidHandedOff = false;
  S.voidSweepLootLogKey = '';
  subAreaLootReset();
}

export function selectVoidBossCandidate(mobs) {
  if (!Array.isArray(mobs) || mobs.length === 0) return null;
  let liveFallback = null;
  let deadFallback = null;
  for (let i = 0; i < mobs.length; i++) {
    const m = mobs[i];
    if (!m || !isValidServerEntityId(m.id)) continue;
    if (Array.isArray(S.abandonedBossTargets) && S.abandonedBossTargets.includes(m.id)) continue;
    if (
      m.isFriendly === true ||
      m.isAllied === true ||
      m.isMine === true ||
      m.isHostile === false ||
      m.entityType === 'MonsterFriendly' ||
      m.entitySubtype === 'MonsterFriendly' ||
      m.reaction === 1 ||
      isPassiveBoneWallEntity(m) ||
      isEncounterDaemonEntity(m)
    ) {
      continue;
    }
    const nameMatch =
      VOID_BOSS_RX.test(String(m.name || '')) ||
      VOID_BOSS_RX.test(String(m.renderName || '')) ||
      VOID_BOSS_RX.test(String(m.baseEntityPath || m.path || ''));
    if (!nameMatch && (m.rarity || 0) < 3) continue;
    const hp = m.healthCurrent ?? m.hp;
    const isDead = m.isAlive === false || m.isDead === true || (Number.isFinite(hp) && hp <= 0);
    if (!isDead) {
      if (m.isTargetable !== false && m.isHiddenMonster !== true) return m;
      if (!liveFallback) liveFallback = m;
    } else if (!deadFallback) {
      if (nameMatch || S.voidBossSeen || (S.voidBossId && m.id === S.voidBossId)) deadFallback = m;
    }
  }
  return liveFallback || deadFallback;
}

function voidUpdateBossState(now, areaInfo = null) {
  if (!isSubAreaWorldSafe()) return;
  let seen = null;
  let mobs = [];
  try {
    mobs = POE2Cache.getEntities({ type: 'Monster', aliveOnly: false, lightweight: true, maxDistance: 280 }) || [];
    seen = selectVoidBossCandidate(mobs);
  } catch (_) {}

  if (seen) {
    S.voidBossId = seen.id;
    S.voidBossLastSeenAt = now;
    if (Number.isFinite(seen.gridX) && Number.isFinite(seen.gridY)) {
      S.bossGridX = Math.round(seen.gridX);
      S.bossGridY = Math.round(seen.gridY);
    }
    const hp = seen.healthCurrent ?? seen.hp;
    if (seen.isAlive === false || seen.isDead === true || (Number.isFinite(hp) && hp <= 0)) {
      if (!S.voidBossDead) {
        S.voidBossDead = true;
        const inst = Number(areaInfo?.areaInstance || 0);
        if (inst > 0) S.voidCompletedInst = inst;
        S.voidHandedOff = false;
        S.bossFound = false;
        S.bossEntityId = 0;
        log('[Void] boss defeated');
      }
    } else if (seen.isTargetable !== false && seen.isHostile !== false) {
      S.voidBossSeen = true;
    }
  } else if (S.voidBossSeen && !S.voidBossDead && S.voidBossLastSeenAt && now - S.voidBossLastSeenAt > 4000) {
    for (let i = 0; i < mobs.length; i++) {
      const m = mobs[i];
      const hp = m?.healthCurrent ?? m?.hp;
      if (
        m &&
        m.id === S.voidBossId &&
        (m.isAlive === false || m.isDead === true || (Number.isFinite(hp) && hp <= 0))
      ) {
        S.voidBossDead = true;
        const inst = Number(areaInfo?.areaInstance || 0);
        if (inst > 0) S.voidCompletedInst = inst;
        S.voidHandedOff = false;
        S.bossFound = false;
        S.bossEntityId = 0;
        log('[Void] boss death confirmed via corpse');
        break;
      }
    }
  }
}

function voidInitOnEnter(player, areaInfo, now) {
  pushSubAreaContext(areaInfo.areaId);
  S.voidInAt = now;
  S.voidSavedState = S.currentState;
  if (pendingVoidParentInst) {
    S.voidDescendedInst = pendingVoidParentInst;
    pendingVoidParentInst = 0;
  }
  voidResetState(now);
  const inst = Number(areaInfo?.areaInstance || 0);
  if (inst > 0 && S.voidCompletedInst === inst) {
    S.voidBossDead = true;
    S.voidDoneAt = now;
    log(`[Void] Re-entered already-completed Void instance #${inst} -> leaving immediately`);
  }
  S.voidMoveX = player.gridX;
  S.voidMoveY = player.gridY;
  S.voidMoveAt = now;
  S.subAreaEnterPendingUntil = 0;
  stampSubAreaRoundTrip(now);
  log(`[Void] IN ${areaInfo.areaId} -- boss subarea`);
}

function handoffVoidBossToBand2(now) {
  S.bossFound = true;
  S.bossEntityId = S.voidBossId || S.bossEntityId;
  S.bossTargetSource = 'void-boss';
  if (!S.voidHandedOff || S.voidBossLastSeenAt === now) {
    S.bossScanLastSeenAt = S.voidBossLastSeenAt || now;
  }
  if (S.currentState !== STATE.FIGHTING_BOSS) {
    setState(STATE.FIGHTING_BOSS);
  }
  if (!S.voidHandedOff) {
    S.voidHandedOff = true;
    MI.release('void');
    log(`[Void] boss id=${S.voidBossId} engageable -> handing off to Band-2 FIGHTING_BOSS`);
  }
  S.statusMessage = 'Lightless Void: boss fight active';
}

function updateVoidMotionHeartbeat(player, now) {
  if (!Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) return;
  if (!Number.isFinite(S.voidMoveX) || !Number.isFinite(S.voidMoveY)) {
    S.voidMoveX = player.gridX;
    S.voidMoveY = player.gridY;
    S.voidMoveAt = now;
  } else if (Math.hypot(player.gridX - S.voidMoveX, player.gridY - S.voidMoveY) > 6) {
    S.voidMoveAt = now;
    S.voidMoveX = player.gridX;
    S.voidMoveY = player.gridY;
  }
}

function stepVoidLootGraceOrLeave(player, now, deps) {
  if (S.voidDoneAt === 0) S.voidDoneAt = now;
  const dwell = now - S.voidDoneAt;
  const swLoot = getNearestSweepLootThrottled(player, now, deps);
  const lootBusy = Boolean(swLoot) || now - S.utilityLastServicedAt < 2500;
  if (dwell < LOOT_GRACE_MS || (dwell < LOOT_GRACE_CAP_MS && lootBusy)) {
    if (swLoot && swLoot.d > 8) {
      if (now - S.voidWalkAt > WALK_REISSUE_MS) {
        S.voidWalkAt = now;
        MI.walkStep(MOV.void, swLoot.x, swLoot.y, 'Void Loot', '');
      } else {
        MI.step(MOV.void);
      }
      S.statusMessage = `Lightless Void: sweeping '${swLoot.name}' (${Math.round(swLoot.d)}u)`;
    } else {
      stopMovement(MOV.void.o, { onlyIfMoving: true });
      MI.release(MOV.void.o);
      if (MB.cur.owner === MOV.void.o || MB.hold.owner === MOV.void.o) MB.release(MOV.void.o);
      S.statusMessage = 'Lightless Void: boss dead -- loot grace';
    }
    return true;
  }
  if (!S.voidLeaveMode) {
    sendReturnToSurface();
    S.voidLeaveMode = true;
  }
  return voidLeaveStep(player, now, 'complete', deps);
}

export function lightlessVoidTick(player, areaInfo, now, deps) {
  if (!isSubAreaPlayerAliveFinite(player)) {
    MI.release('void');
    return false;
  }
  if (!isSubAreaWorldSafe() || !areaInfo || !areaInfo.isValid) {
    return S.voidInAt !== 0;
  }

  const inVoid = VOID_AREA_RX.test(String(areaInfo.areaId || ''));
  if (inVoid) {
    if (S.voidInAt === 0) {
      voidInitOnEnter(player, areaInfo, now);
    }

    voidUpdateBossState(now, areaInfo);
    if (S.voidBossDead && !S.voidCompletedInst && Number(areaInfo?.areaInstance || 0) > 0) {
      S.voidCompletedInst = Number(areaInfo.areaInstance);
    }

    const stuck = S.voidMoveAt && now - S.voidMoveAt > SUBAREA_STUCK_MS && !S.voidBossSeen && !S.voidBossDead;
    const capped = now - S.voidInAt > SUBAREA_CAP_MS && !S.voidBossDead;
    if (stuck || capped) {
      if (!S.voidLeaveMode) log(`[Void] ${stuck ? 'stuck 2min' : 'cap 15min'} -> leave (backstop)`);
      S.voidLeaveMode = true;
      return voidLeaveStep(player, now, stuck ? 'stuck' : 'timeout', deps);
    }

    if (S.voidBossId && Array.isArray(S.abandonedBossTargets) && S.abandonedBossTargets.includes(S.voidBossId)) {
      if (!S.voidLeaveMode) log(`[Void] boss id=${S.voidBossId} abandoned -> leaving Lightless Void`);
      S.voidBossSeen = false;
      S.voidHandedOff = false;
      S.bossFound = false;
      S.bossEntityId = 0;
      S.voidLeaveMode = true;
      return voidLeaveStep(player, now, 'boss-abandoned', deps);
    }

    if (S.voidBossSeen && !S.voidBossDead) {
      handoffVoidBossToBand2(now);
      return false;
    }

    if (now < (S.dodgeMoveSuppressUntil || 0)) return true;

    updateVoidMotionHeartbeat(player, now);

    const plk = getMovementLockInfo();
    if (plk.locked && (plk.source === 'pickit' || plk.source === 'opener')) {
      S.utilityLastServicedAt = now;
      S.voidMoveAt = now;
      S.statusMessage = `Lightless Void: yielding to ${plk.source}...`;
      return true;
    }

    if (S.voidBossDead) {
      return stepVoidLootGraceOrLeave(player, now, deps);
    }

    if (now - S.voidScan2At > 2000) {
      S.voidScan2At = now;
      if (S.voidDoodads.length < 256) {
        S.voidDoodadScanTries++;
        scanSubAreaDoodads((p) => p.includes('Doodads/Leagues/AbyssNew') || p.includes('AbyssBoss'), S.voidDoodads, [
          'AbyssNew',
          'AbyssBoss',
        ]);
      }
    }

    for (const dd of S.voidDoodads) {
      if (!S.voidDoodadVisited.has(dd.id) && Math.hypot(dd.gx - player.gridX, dd.gy - player.gridY) <= DOODAD_VISIT_D) {
        S.voidDoodadVisited.add(dd.id);
      }
    }

    const ls = subAreaLootStep(player, now, MOV.void, 'Void', deps);
    if (ls) {
      S.voidMoveAt = now;
      S.voidGoalBestAt = now;
      S.statusMessage = `Lightless Void: ${ls}`;
      return true;
    }

    let pick = null;
    let pickD = Infinity;
    for (const dd of S.voidDoodads) {
      if (S.voidDoodadVisited.has(dd.id) || (S.voidBans.get(dd.id) || 0) > now) continue;
      const d = Math.hypot(dd.gx - player.gridX, dd.gy - player.gridY);
      if (d < pickD) {
        pickD = d;
        pick = dd;
      }
    }
    if (pick) {
      if (now - S.voidWalkAt > WALK_REISSUE_MS) {
        S.voidWalkAt = now;
        MI.walkStep(MOV.void, pick.gx, pick.gy, 'Void Explore', '');
      } else {
        MI.step(MOV.void);
      }
      if (!S.voidGoal || S.voidGoal.id !== pick.id) {
        S.voidGoal = pick;
        S.voidGoalBestD = pickD;
        S.voidGoalBestAt = now;
      } else if (pickD < S.voidGoalBestD - 10) {
        S.voidGoalBestD = pickD;
        S.voidGoalBestAt = now;
      } else if (now - S.voidGoalBestAt > GOAL_STALL_MS) {
        S.voidBans.set(pick.id, now + 120000);
        S.voidGoal = null;
      }
      S.statusMessage = `Lightless Void: exploring toward boss (${Math.round(pickD)}u)`;
    } else {
      MI.hold(MOV.void);
      S.statusMessage = 'Lightless Void: searching for boss...';
    }
    return true;
  }

  if (S.voidInAt !== 0) {
    log(`[Void] OUT after ${Math.round((now - S.voidInAt) / 1000)}s -> back in ${areaInfo.areaId || '?'}`);
    S.voidInAt = 0;
    voidResetState(now);
    MI.release('void');
    S.voidObjConfirmAt = now + 4000;
    S.subAreaEnterPendingUntil = 0;
    popSubAreaContext();
    stampSubAreaRoundTrip(now);
  }
  return false;
}

export function subAreaTick(player, areaInfo, now, deps) {
  if (depthsTick(player, areaInfo, now, deps)) return true;
  if (lightlessVoidTick(player, areaInfo, now, deps)) return true;
  return false;
}

registerResetHook(subAreaResetAll);

registerDeadlineShift('subareas', (gap) => {
  S.depthsInAt = shiftTime(S.depthsInAt, gap);
  S.depthsMoveAt = shiftTime(S.depthsMoveAt, gap);
  S.depthsGoalBestAt = shiftTime(S.depthsGoalBestAt, gap);
  S.depthsDoneAt = shiftTime(S.depthsDoneAt, gap);
  S.voidInAt = shiftTime(S.voidInAt, gap);
  S.voidMoveAt = shiftTime(S.voidMoveAt, gap);
  S.voidGoalBestAt = shiftTime(S.voidGoalBestAt, gap);
  S.voidDoneAt = shiftTime(S.voidDoneAt, gap);
});

export default {
  DEPTHS_AREA_RX,
  VOID_AREA_RX,
  ABYSS_SUBAREA_RX,
  DEPTHS_RTS_MAX_TRIES,
  SUBAREA_EXIT_INTERACT_D,
  depthsSurfaceButtonVisible,
  depthsTransitionPanel,
  depthsClickSurfaceButton,
  sendReturnToSurface,
  objectiveTypeComplete,
  stampSubAreaRoundTrip,
  isSubAreaEnterPending,
  depthsRescanChests,
  depthsLeaveStep,
  depthsEnterStep,
  depthsTick,
  voidLeaveStep,
  voidEnterStep,
  lightlessVoidTick,
  subAreaTick,
  subAreaResetAll,
  isSubAreaExitName,
  isSubAreaBlockingHostile,
  selectVoidBossCandidate,
};
