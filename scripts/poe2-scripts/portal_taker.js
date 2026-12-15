import { POE2Cache } from './poe2_cache.js';
import { isGameChatInputActive } from './core/orb_walker.js';
import { stopMovement } from './movement.js';
import { MB } from './movement_broker.js';
import { Settings } from './Settings.js';
import { hasCursorItem } from './inventory.js';
import { isInGameMemorySafe, isUserPtr, readActorChannelState } from './core/offsets.js';
import { buildInteractPacket, buildStopActionPacket, sendPacketSafe, isValidServerEntityId } from './core/packets.js';
import { isEmbeddedWindowMode, onSessionReset } from './core/unified_menu_host.js';
import {
  PALETTE,
  colorToU32,
  escImGui,
  rawDrawText,
  getCachedMV,
  getEffectiveAvailWidth,
  withTheme,
  withWindow,
  setStandaloneWindowHints,
  dockButton,
  uiButton,
  uiToggle,
  uiSliderInt,
  uiSliderFloat,
  uiKpiStrip,
  uiHelpMarker,
  uiEmptyState,
  gradientDivider,
  gradientHeaderBar,
  withCard,
  hotkeyPill,
  keyBadge,
  settingsRow,
  pushToast,
} from './core/imgui_theme.js';
import { isSekhemaPortalHazard } from './core/sekhema_guard.js';
import { registerDeadlineShift, shiftTime } from './core/session/clock.js';

const _RX_H0 = /_/g;
const _RX_H1 = /([a-z])([A-Z])/g;
const _RX_H2 = /\/(?:particles|decals|audio)\//i;
const _RX_H3 = /portal/i;

const PLUGIN_NAME = 'portal_taker';
const MOUSE_BTN_LEFT = 0;
const MOUSE_BTN_RIGHT = 1;

const DEFAULT_SETTINGS = Object.freeze({
  enabled: true,
  searchRadius: 50,
  autoShowOnPortal: true,
  settingsWindowX: 400,
  settingsWindowY: 100,
  showSettingsWindow: true,
  settingsWindowCollapsed: false,
  buttonX: 100,
  buttonY: 100,
  buttonOpacity: 0.78,
  buttonLocked: false,
  hotkeyEnabled: true,
  hotkeyKey: 0,
  hotkeyCtrl: false,
  hotkeyShift: false,
  hotkeyAlt: false,
});

let currentSettings = { ...DEFAULT_SETTINGS };
let nearbyPortals = [];
let lastSearchTime = 0;
const SEARCH_INTERVAL_MS = 350;
const PORTAL_CLICK_COOLDOWN_MS = 350;
const CLOSE_LOS_EXEMPT_U = 4;
const SAME_AREA_PORTAL_CONFIRM_DIST_U = 150;
let lastPortalTakeAt = 0;
let _pendingPortalTake = null;
let _lastPortalTakeResult = { status: 'none', at: 0 };

export function computePortalTakeTiming(distU) {
  const d = Number.isFinite(distU) && distU > 0 ? distU : 0;
  const lockMs = Math.min(5000, Math.round(1200 + d * 25));
  return { lockMs, claimMs: lockMs + 300, pendingMs: Math.max(4000, lockMs + 1500) };
}

export function getLastPortalTakeResult() {
  return { ..._lastPortalTakeResult };
}
let lastTickFrame = -1;
let lastTickAt = -1;
let settingsLoaded = false;
let currentPlayerName = null;
let chipPosDirty = false;
let settingsPosDirty = false;
let applyChipPosOnce = false;
let applySettingsLayoutOnce = false;
let _unsubAreaChange = null;

const hotkeyBinding = {
  key: 0,
  ctrl: false,
  shift: false,
  alt: false,
  listening: false,
};

let _keyCodeNameMap = null;

function getKeyName(key) {
  if (!key || key === 0) return 'None';
  if (!_keyCodeNameMap && typeof ImGui !== 'undefined' && ImGui.Key) {
    _keyCodeNameMap = Object.create(null);
    const entries = Object.entries(ImGui.Key);
    for (let i = 0; i < entries.length; i++) {
      const name = entries[i][0];
      const code = entries[i][1];
      if (typeof code === 'number' && code > 0 && !_keyCodeNameMap[code]) {
        _keyCodeNameMap[code] = name;
      }
    }
  }
  return (_keyCodeNameMap && _keyCodeNameMap[key]) || `Key ${key}`;
}

function resolveDefaultHotkeyKey() {
  return (typeof ImGui !== 'undefined' && ImGui.Key && Number(ImGui.Key.F9)) || 0;
}

function getEffectiveDefaults() {
  return {
    ...DEFAULT_SETTINGS,
    hotkeyKey: resolveDefaultHotkeyKey(),
  };
}

function ensureDefaultHotkey() {
  const f9 = resolveDefaultHotkeyKey();
  if (f9 > 0 && !settingsLoaded && currentSettings.hotkeyKey === 0) {
    currentSettings.hotkeyKey = f9;
    hotkeyBinding.key = f9;
  }
}

function getHotkeyDisplayString() {
  if (!currentSettings.hotkeyKey) return 'None';
  let str = '';
  if (currentSettings.hotkeyCtrl) str += 'Ctrl+';
  if (currentSettings.hotkeyShift) str += 'Shift+';
  if (currentSettings.hotkeyAlt) str += 'Alt+';
  str += getKeyName(currentSettings.hotkeyKey);
  return str;
}

function releasePortalLocks(haltMotion = false) {
  const heldMove =
    haltMotion &&
    POE2Cache._movementLockSource === PLUGIN_NAME &&
    (typeof POE2Cache.isMovementLocked !== 'function' || POE2Cache.isMovementLocked());
  const inFlightWalk = Boolean(haltMotion && _pendingPortalTake);
  if (heldMove || inFlightWalk) {
    try {
      stopMovement(PLUGIN_NAME);
      if (inFlightWalk) {
        const api = POE2Cache.getRawPOE2();
        if (api && isInGameMemorySafe(api)) {
          sendPacketSafe(api, buildStopActionPacket(), { bypassRateLimit: true });
        }
      }
    } catch (_) {}
  }
  POE2Cache.releaseInteraction(PLUGIN_NAME);
  if (typeof POE2Cache.releaseMovementLock === 'function') {
    POE2Cache.releaseMovementLock(PLUGIN_NAME);
  } else if (POE2Cache._movementLockSource === PLUGIN_NAME) {
    POE2Cache.clearAllMovementLocks();
  }
}

function handleAreaChange() {
  nearbyPortals = [];
  lastSearchTime = 0;
  lastPortalTakeAt = 0;
  if (_pendingPortalTake) _lastPortalTakeResult = { status: 'ok-area-change', at: Date.now() };
  _pendingPortalTake = null;
  releasePortalLocks(true);
}

export function confirmSameAreaPortalMove(beforePos, afterPos, minDist = SAME_AREA_PORTAL_CONFIRM_DIST_U) {
  if (
    !beforePos ||
    !afterPos ||
    !Number.isFinite(beforePos.gridX) ||
    !Number.isFinite(beforePos.gridY) ||
    !Number.isFinite(afterPos.gridX) ||
    !Number.isFinite(afterPos.gridY)
  ) {
    return false;
  }
  return Math.hypot(afterPos.gridX - beforePos.gridX, afterPos.gridY - beforePos.gridY) >= minDist;
}

function ensureAreaChangeSubscription() {
  if (!_unsubAreaChange && typeof POE2Cache.onAreaChange === 'function') {
    _unsubAreaChange = POE2Cache.onAreaChange(handleAreaChange);
  }
}

function teardownAreaChangeSubscription() {
  if (typeof _unsubAreaChange === 'function') {
    _unsubAreaChange();
  }
  _unsubAreaChange = null;
}

function syncHotkeyBindingFromSettings() {
  hotkeyBinding.key = currentSettings.hotkeyKey || 0;
  hotkeyBinding.ctrl = !!currentSettings.hotkeyCtrl;
  hotkeyBinding.shift = !!currentSettings.hotkeyShift;
  hotkeyBinding.alt = !!currentSettings.hotkeyAlt;
}

function loadSettings() {
  try {
    ensureDefaultHotkey();
    const player = POE2Cache.getLocalPlayer();
    const pName = Settings.getValidPlayerName(player);
    if (!pName) return false;
    if (settingsLoaded && currentPlayerName === pName) return true;

    currentPlayerName = pName;
    const defaults = getEffectiveDefaults();
    const saved = Settings.get(PLUGIN_NAME, defaults);
    currentSettings = { ...defaults, ...(saved && typeof saved === 'object' ? saved : {}) };
    if (!currentSettings.hotkeyKey && defaults.hotkeyKey > 0 && (!saved || saved.hotkeyKey === undefined)) {
      currentSettings.hotkeyKey = defaults.hotkeyKey;
    }
    syncHotkeyBindingFromSettings();
    settingsLoaded = true;
    chipPosDirty = false;
    settingsPosDirty = false;
    applyChipPosOnce = true;
    applySettingsLayoutOnce = true;
    return true;
  } catch (_) {
    return false;
  }
}

function saveSettings(patch = null) {
  try {
    if (patch && typeof patch === 'object') {
      Settings.setMultiple(PLUGIN_NAME, patch);
      return;
    }
    const player = POE2Cache.getLocalPlayer();
    if (!Settings.getValidPlayerName(player) && !settingsLoaded) return;
    Settings.setMultiple(PLUGIN_NAME, currentSettings);
  } catch (_) {}
}

function resetChipPosition() {
  currentSettings.buttonX = DEFAULT_SETTINGS.buttonX;
  currentSettings.buttonY = DEFAULT_SETTINGS.buttonY;
  chipPosDirty = false;
  applyChipPosOnce = true;
  saveSettings();
  pushToast(
    'Portal Taker',
    `Reset chip position to (${DEFAULT_SETTINGS.buttonX}, ${DEFAULT_SETTINGS.buttonY})`,
    'gold',
    2.0
  );
}

function toggleSettingsWindow() {
  currentSettings.showSettingsWindow = !currentSettings.showSettingsWindow;
  if (currentSettings.showSettingsWindow) {
    currentSettings.settingsWindowCollapsed = false;
    applySettingsLayoutOnce = true;
  }
  saveSettings();
}

function openSettingsWindow() {
  currentSettings.showSettingsWindow = true;
  currentSettings.settingsWindowCollapsed = false;
  applySettingsLayoutOnce = true;
  saveSettings();
}

function clampToViewport(x, y, winW, winH) {
  const vp =
    typeof ImGui !== 'undefined' && typeof ImGui.getMainViewport === 'function' ? ImGui.getMainViewport() : null;
  if (!vp || !vp.workPos || !vp.workSize) {
    return { x, y };
  }
  const minX = vp.workPos.x + 8;
  const minY = vp.workPos.y + 8;
  const maxX = Math.max(minX, vp.workPos.x + vp.workSize.x - Math.max(40, winW) - 8);
  const maxY = Math.max(minY, vp.workPos.y + vp.workSize.y - Math.max(40, winH) - 8);
  return {
    x: Math.max(minX, Math.min(maxX, x)),
    y: Math.max(minY, Math.min(maxY, y)),
  };
}

const MTX_TOWN_PORTAL_RX = /(?:^|[/\\])town_portals[/\\]/i;
const ACT3_TIME_PORTAL_RX = /3_12[/\\]objects[/\\]timeportal|3_town[/\\]objects[/\\]townpastportal/i;

export function getPortalDisplayName(entity) {
  if (entity.renderName && entity.renderName.length > 0) {
    return entity.renderName;
  }
  const path = String(entity.baseEntityPath || entity.path || entity.name || '');
  if (MTX_TOWN_PORTAL_RX.test(path) || path.includes('TownPortal')) return 'Town Portal';
  if (ACT3_TIME_PORTAL_RX.test(path)) return 'Time Portal';
  const parts = path.split('/');
  const lastPart = parts[parts.length - 1] || 'Portal';
  const name = lastPart.replace(_RX_H0, ' ').replace(_RX_H1, '$1 $2').trim();
  return name || 'Portal';
}

const NON_PORTAL_ENTITY_TYPES = new Set([
  'Monster',
  'MonsterFriendly',
  'Item',
  'WorldItem',
  'NPC',
  'Npc',
  'Player',
  'Chest',
]);
const NON_CLICKABLE_PORTAL_PROP_RX =
  /portal[\s_-]*(?:platform|blocker|marker|pad|pedestal|beam|ring|base|frame|decal|spawner|fx)/i;

const ENCOUNTER_SPAWNER_PORTAL_RX =
  /(?:breach|ritual|abyss|delirium|expedition|harvest|ultimatum)[\s_-]*portal|portal[\s_-]*ritual/i;

export function isValidPortalEntity(entity) {
  if (!entity) return false;
  const eType = String(entity.entityType || '');
  if (NON_PORTAL_ENTITY_TYPES.has(eType) || entity.entitySubtype === 'MonsterFriendly') return false;
  if (entity.isTargetable === false || entity.hiddenFromPlayer === true || entity.meetsQuestState === false) {
    return false;
  }
  if (
    entity.reaction === 1 ||
    entity.reaction === 2 ||
    entity.isHostile === true ||
    entity.isMinion === true ||
    entity.isFriendly === true ||
    entity.isAllied === true ||
    entity.isMine === true ||
    entity.isTotem === true ||
    entity.isClone === true
  ) {
    return false;
  }
  if (isSekhemaPortalHazard(entity)) return false;

  const path = String(entity.baseEntityPath || entity.path || entity.name || '').toLowerCase();
  const renderName = String(entity.renderName || '').toLowerCase();
  if (path.includes('/hazards/') || path.includes('\\hazards\\')) return false;
  if (path.includes('/monsters/') || path.includes('\\monsters\\')) return false;
  if (path.includes('/items/') || path.includes('\\items\\')) return false;
  if (path.includes('waypoint') || renderName.includes('waypoint')) return false;
  if (NON_CLICKABLE_PORTAL_PROP_RX.test(path) || NON_CLICKABLE_PORTAL_PROP_RX.test(renderName)) return false;
  if (ENCOUNTER_SPAWNER_PORTAL_RX.test(path) || ENCOUNTER_SPAWNER_PORTAL_RX.test(renderName)) return false;

  if (MTX_TOWN_PORTAL_RX.test(path) || ACT3_TIME_PORTAL_RX.test(path)) {
    return !path.includes('portaleffect') && !_RX_H2.test(path);
  }

  if (eType === 'Effect' || path.includes('portaleffect') || path.includes('/effects/')) return false;

  const hasPortalInPath = path.includes('portal');
  const hasPortalInName = renderName.includes('portal');
  return hasPortalInPath || hasPortalInName;
}

function searchForPortals() {
  const api = POE2Cache.getRawPOE2();
  const area = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  if ((api && !isInGameMemorySafe(api)) || POE2Cache.inLoadingTransition || (area && area.isLoaded === false)) {
    nearbyPortals = [];
    return;
  }
  const player = POE2Cache.getLocalPlayer();
  if (
    !player ||
    !Number.isFinite(player.gridX) ||
    !Number.isFinite(player.gridY) ||
    player.isAlive === false ||
    player.isDead === true ||
    (Number.isFinite(player.healthMax) &&
      player.healthMax > 0 &&
      Number.isFinite(player.healthCurrent) &&
      player.healthCurrent <= 0)
  ) {
    nearbyPortals = [];
    return;
  }

  const entities =
    POE2Cache.getEntities({
      maxDistance: currentSettings.searchRadius,
      lightweight: true,
      includeTileEntities: true,
      nameContains: 'Portal',
    }) || [];

  const found = [];
  for (let i = 0; i < entities.length; i++) {
    const entity = entities[i];
    if (!entity || !isValidServerEntityId(entity.id)) continue;
    if (!Number.isFinite(entity.gridX) || !Number.isFinite(entity.gridY)) continue;
    if (entity.isTargetable !== true) continue;
    if (!isValidPortalEntity(entity)) continue;

    const dx = entity.gridX - player.gridX;
    const dy = entity.gridY - player.gridY;
    const distance = Math.sqrt(dx * dx + dy * dy);
    if (!Number.isFinite(distance) || distance < 0 || distance > currentSettings.searchRadius) continue;

    found.push({
      id: entity.id,
      name: getPortalDisplayName(entity),
      path: entity.baseEntityPath || entity.path || entity.name || '',
      distance,
      gridX: entity.gridX,
      gridY: entity.gridY,
      worldX: entity.worldX,
      worldY: entity.worldY,
      worldZ: entity.worldZ,
    });
  }

  found.sort((a, b) => a.distance - b.distance);
  nearbyPortals = found;
}

function snapPortalToWalkable(api, px, py, tx, ty) {
  if (typeof POE2Cache.snapToWalkableTowardPlayer === 'function') {
    return POE2Cache.snapToWalkableTowardPlayer(px, py, tx, ty, 3);
  }
  if (!api || typeof api.isWalkable !== 'function') {
    return { x: tx, y: ty };
  }
  const walkProbe = (gx, gy) =>
    typeof POE2Cache.isWalkableCached === 'function'
      ? Boolean(POE2Cache.isWalkableCached(gx, gy, api))
      : Boolean(api.isWalkable(gx, gy));
  if (walkProbe(tx, ty)) {
    return { x: tx, y: ty };
  }
  for (let r = 1; r <= 3; r++) {
    let best = null;
    let bestDistSq = Infinity;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const nx = tx + dx;
        const ny = ty + dy;
        if (!walkProbe(nx, ny)) continue;
        const dpx = nx - px;
        const dpy = ny - py;
        const distSq = dpx * dpx + dpy * dpy;
        if (distSq < bestDistSq) {
          bestDistSq = distSq;
          best = { x: nx, y: ny };
        }
      }
    }
    if (best) return best;
  }
  return null;
}

function hasPortalLineOfSight(gridX, gridY) {
  const api = POE2Cache.getRawPOE2();
  const player = POE2Cache.getLocalPlayer();
  if (!player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) {
    return true;
  }
  const dist = Math.hypot(gridX - player.gridX, gridY - player.gridY);
  if (dist <= CLOSE_LOS_EXEMPT_U) return true;

  if (typeof api?.isWithinLineOfSight !== 'function' && typeof api?.isWalkable !== 'function') {
    return true;
  }

  try {
    const px = Math.floor(player.gridX);
    const py = Math.floor(player.gridY);
    const tx = Math.floor(gridX);
    const ty = Math.floor(gridY);
    const snap = snapPortalToWalkable(api, px, py, tx, ty);
    if (!snap) return false;
    if (typeof api?.isWithinLineOfSight === 'function') {
      const maxRange = Math.max(dist + 15, (Number(currentSettings.searchRadius) || 50) + 15);
      return !!api.isWithinLineOfSight(px, py, snap.x, snap.y, maxRange);
    }
    return true;
  } catch (_) {
    return true;
  }
}

const _ptChanScratch = {};

export function isPlayerCastingPortal(api, player) {
  if (!player || typeof player !== 'object') return false;
  const actName = `${player.actionSkillName || ''} ${player.currentActionName || ''} ${player.animationName || ''}`;
  const isPortalAct = _RX_H3.test(actName);
  if (isPortalAct && (player.hasActiveAction === true || player.isAnimationPlaying === true)) {
    return true;
  }
  if (api && isUserPtr(player.actorComponentPtr)) {
    try {
      const ch = readActorChannelState(api, player.actorComponentPtr, _ptChanScratch);
      if (ch && ch.isUsingAbility && isPortalAct) {
        return true;
      }
    } catch (_) {}
  }
  return false;
}

function takePortal(portalId, gridX, gridY, portalName = '') {
  if (!isValidServerEntityId(portalId) || !Number.isFinite(Number(gridX)) || !Number.isFinite(Number(gridY))) {
    return false;
  }

  const api = POE2Cache.getRawPOE2();
  const area = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  if ((api && !isInGameMemorySafe(api)) || POE2Cache.inLoadingTransition || (area && area.isLoaded === false)) {
    return false;
  }

  const player = POE2Cache.getLocalPlayer();
  if (
    !player ||
    player.isAlive === false ||
    player.isDead === true ||
    (Number.isFinite(player.healthMax) &&
      player.healthMax > 0 &&
      Number.isFinite(player.healthCurrent) &&
      player.healthCurrent <= 0)
  ) {
    return false;
  }

  if (isPlayerCastingPortal(api, player)) {
    return false;
  }

  if (hasCursorItem()) {
    pushToast('Portal Taker', 'Cannot take portal while holding an item on cursor', 'warn', 2.0);
    return false;
  }

  const now = Date.now();
  if (now - lastPortalTakeAt < PORTAL_CLICK_COOLDOWN_MS) {
    return false;
  }

  if (POE2Cache.isActionBusy?.(PLUGIN_NAME)) {
    return false;
  }
  if (MB && typeof MB.avail === 'function' && !MB.avail(PLUGIN_NAME, 2)) {
    return false;
  }

  if (!hasPortalLineOfSight(Number(gridX), Number(gridY))) {
    pushToast('Portal Taker', 'Portal blocked by terrain / Line of Sight', 'warn', 2.2);
    return false;
  }

  const pkt = buildInteractPacket(portalId, Math.round(Number(gridX)), Math.round(Number(gridY)));
  if (!pkt) return false;

  const timing = computePortalTakeTiming(
    Math.hypot(Number(gridX) - Number(player.gridX), Number(gridY) - Number(player.gridY))
  );
  if (
    typeof POE2Cache.claimInteraction === 'function' &&
    !POE2Cache.claimInteraction(PLUGIN_NAME, portalId, timing.claimMs)
  ) {
    return false;
  }
  if (
    typeof POE2Cache.requestMovementLock === 'function' &&
    !POE2Cache.requestMovementLock(PLUGIN_NAME, timing.lockMs)
  ) {
    POE2Cache.releaseInteraction(PLUGIN_NAME);
    return false;
  }

  const ok = sendPacketSafe(api, pkt);
  if (ok) {
    lastPortalTakeAt = now;
    _pendingPortalTake = {
      at: now,
      gridX: Number(player.gridX),
      gridY: Number(player.gridY),
      areaChangeCount: typeof POE2Cache.getAreaChangeCount === 'function' ? POE2Cache.getAreaChangeCount() : 0,
      expireMs: timing.pendingMs,
    };
    _lastPortalTakeResult = { status: 'pending', at: now };
    const label = portalName || `Portal #${portalId >>> 0}`;
    pushToast('Portal Taker', `Taking ${label}`, 'gold', 2.5);
    console.log(`[PortalTaker] Taking portal ID ${portalId >>> 0} at (${Math.floor(gridX)}, ${Math.floor(gridY)})`);
  } else {
    releasePortalLocks();
    pushToast('Portal Taker', 'Failed to send portal interact packet', 'err', 2.5);
    console.log('[PortalTaker] Failed to send portal interact packet');
  }
  return ok;
}

function takeNearestPortal() {
  if (nearbyPortals.length === 0) return false;
  for (let i = 0; i < nearbyPortals.length; i++) {
    const p = nearbyPortals[i];
    if (!p) continue;
    if (hasPortalLineOfSight(Number(p.gridX), Number(p.gridY))) {
      return takePortal(p.id, p.gridX, p.gridY, p.name);
    }
  }
  const first = nearbyPortals[0];
  return first ? takePortal(first.id, first.gridX, first.gridY, first.name) : false;
}

function checkHotkey() {
  if (!currentSettings.enabled || !currentSettings.hotkeyEnabled || !currentSettings.hotkeyKey) return;
  if (hotkeyBinding.listening) return;
  if (typeof ImGui?.isKeyDown !== 'function' || typeof ImGui?.isKeyPressed !== 'function') return;

  const io = typeof ImGui !== 'undefined' ? ImGui.io : null;
  if (io && io.wantCaptureKeyboard) return;

  const KeyEnum = ImGui.Key;
  if (!KeyEnum) return;
  const ctrlDown = !!(
    (KeyEnum.LeftCtrl !== undefined && ImGui.isKeyDown(KeyEnum.LeftCtrl)) ||
    (KeyEnum.RightCtrl !== undefined && ImGui.isKeyDown(KeyEnum.RightCtrl))
  );
  const shiftDown = !!(
    (KeyEnum.LeftShift !== undefined && ImGui.isKeyDown(KeyEnum.LeftShift)) ||
    (KeyEnum.RightShift !== undefined && ImGui.isKeyDown(KeyEnum.RightShift))
  );
  const altDown = !!(
    (KeyEnum.LeftAlt !== undefined && ImGui.isKeyDown(KeyEnum.LeftAlt)) ||
    (KeyEnum.RightAlt !== undefined && ImGui.isKeyDown(KeyEnum.RightAlt))
  );

  const ctrlOk = !!currentSettings.hotkeyCtrl === ctrlDown;
  const shiftOk = !!currentSettings.hotkeyShift === shiftDown;
  const altOk = !!currentSettings.hotkeyAlt === altDown;

  if (
    ctrlOk &&
    shiftOk &&
    altOk &&
    ImGui.isKeyPressed(currentSettings.hotkeyKey, false) &&
    !isGameChatInputActive(POE2Cache.getRawPOE2?.())
  ) {
    searchForPortals();
    lastSearchTime = Date.now();
    takeNearestPortal();
  }
}

function runTickWork() {
  ensureAreaChangeSubscription();
  const now = Date.now();
  const frame = POE2Cache.getFrameNumber();
  if ((frame > 0 && frame === lastTickFrame) || (frame === 0 && lastTickFrame === 0 && now - lastTickAt < 8)) {
    return;
  }
  lastTickFrame = frame;
  lastTickAt = now;

  const api = POE2Cache.getRawPOE2();
  const area = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  if ((api && !isInGameMemorySafe(api)) || POE2Cache.inLoadingTransition || (area && area.isLoaded === false)) {
    nearbyPortals = [];
    return;
  }

  loadSettings();
  checkHotkey();

  if (!currentSettings.enabled) {
    nearbyPortals = [];
    return;
  }

  if (now - lastSearchTime >= SEARCH_INTERVAL_MS) {
    searchForPortals();
    lastSearchTime = now;
  }

  if (_pendingPortalTake) {
    const curPlayer = POE2Cache.getLocalPlayer();
    if (now - _pendingPortalTake.at > (_pendingPortalTake.expireMs || 4000)) {
      _pendingPortalTake = null;
      _lastPortalTakeResult = { status: 'timeout', at: now };
      releasePortalLocks(false);
    } else if (curPlayer && confirmSameAreaPortalMove(_pendingPortalTake, curPlayer)) {
      _pendingPortalTake = null;
      _lastPortalTakeResult = { status: 'ok-same-area', at: now };
      releasePortalLocks(false);
    }
  }
}

function drawPortalButton() {
  const api = POE2Cache.getRawPOE2();
  const area = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  if (
    !currentSettings.enabled ||
    !currentSettings.autoShowOnPortal ||
    nearbyPortals.length === 0 ||
    POE2Cache.inLoadingTransition ||
    (api && !isInGameMemorySafe(api)) ||
    (area && area.isLoaded === false)
  ) {
    return;
  }

  const portal = nearbyPortals[0];
  const opacity = Math.max(0.15, Math.min(1.0, Number(currentSettings.buttonOpacity) || 0.78));

  let flags =
    (ImGui.WindowFlags?.NoTitleBar ?? 1) |
    (ImGui.WindowFlags?.NoScrollbar ?? 8) |
    (ImGui.WindowFlags?.NoCollapse ?? 32) |
    (ImGui.WindowFlags?.NoResize ?? 2) |
    (ImGui.WindowFlags?.AlwaysAutoResize ?? 64) |
    (ImGui.WindowFlags?.NoBackground ?? 128);

  if (currentSettings.buttonLocked) {
    flags |= ImGui.WindowFlags?.NoMove ?? 4;
  }

  const chipPos = clampToViewport(currentSettings.buttonX, currentSettings.buttonY, 220, 44);
  const posCond = applyChipPosOnce ? (ImGui.Cond?.Always ?? 1) : (ImGui.Cond?.FirstUseEver ?? 4);
  ImGui.setNextWindowPos(chipPos, posCond);

  withTheme(ImGui, () => {
    let pushedVars = 0;
    try {
      ImGui.pushStyleVar(ImGui.StyleVar.WindowPadding, { x: 11, y: 8 });
      pushedVars++;
      ImGui.pushStyleVar(ImGui.StyleVar.WindowBorderSize, 0);
      pushedVars++;
      ImGui.pushStyleVar(ImGui.StyleVar.FramePadding, { x: 10, y: 5 });
      pushedVars++;

      const mvButtonOpen = getCachedMV(ImGui, 'pt_btn_open', true);
      withWindow(ImGui, '##PortalChip', mvButtonOpen, flags, () => {
        const winPos = typeof ImGui.getWindowPos === 'function' ? ImGui.getWindowPos() : null;
        const winSz = typeof ImGui.getWindowSize === 'function' ? ImGui.getWindowSize() : null;
        const leftDown = typeof ImGui.isMouseDown === 'function' ? ImGui.isMouseDown(MOUSE_BTN_LEFT) : false;

        if (applyChipPosOnce) {
          applyChipPosOnce = false;
        } else if (
          !currentSettings.buttonLocked &&
          winPos &&
          (Math.abs(winPos.x - currentSettings.buttonX) > 0.5 || Math.abs(winPos.y - currentSettings.buttonY) > 0.5)
        ) {
          currentSettings.buttonX = Math.round(winPos.x);
          currentSettings.buttonY = Math.round(winPos.y);
          chipPosDirty = true;
        }
        if (chipPosDirty && !leftDown) {
          chipPosDirty = false;
          saveSettings();
        }

        const dl = typeof ImGui.getWindowDrawList === 'function' ? ImGui.getWindowDrawList() : null;
        if (dl && winPos && winSz && typeof dl.addRectFilled === 'function') {
          const bgAlpha = currentSettings.buttonLocked ? Math.max(0.38, opacity * 0.92) : 0.95;
          const p0 = { x: winPos.x, y: winPos.y };
          const p1 = { x: winPos.x + winSz.x, y: winPos.y + winSz.y };
          const obs = PALETTE.bgObsidian;
          const gold = PALETTE.gold;

          dl.addRectFilled(p0, p1, colorToU32(obs[0], obs[1], obs[2], bgAlpha), 9);
          if (typeof dl.addRectFilledMultiColor === 'function') {
            const sheenL = colorToU32(gold[0], gold[1], gold[2], 0.14 * opacity);
            const sheenR = colorToU32(gold[0], gold[1], gold[2], 0.0);
            dl.addRectFilledMultiColor(
              { x: p0.x + 2, y: p0.y + 2 },
              { x: p1.x - 2, y: p1.y - 2 },
              sheenL,
              sheenR,
              sheenR,
              sheenL
            );
          }
          if (typeof dl.addRect === 'function') {
            dl.addRect(
              p0,
              p1,
              colorToU32(gold[0], gold[1], gold[2], currentSettings.buttonLocked ? 0.5 * opacity : 0.88),
              9,
              0,
              1.3
            );
          }
          dl.addRectFilled(
            { x: winPos.x + 1, y: winPos.y + 4 },
            { x: winPos.x + 4, y: winPos.y + winSz.y - 4 },
            colorToU32(gold[0], gold[1], gold[2], 0.96),
            2
          );
        }

        if (!currentSettings.buttonLocked) {
          ImGui.textColored(PALETTE.gold, ':: Drag Portal Chip (Right-Click Settings) ::');
        }

        let rightClickedToggle = false;
        const hk = currentSettings.hotkeyEnabled ? `\nHotkey: ${getHotkeyDisplayString()}` : '';
        const chipTooltip = `Portal: ${portal.name}\nDistance: ${portal.distance.toFixed(1)}u\nID: ${portal.id >>> 0}${hk}\nRight-click: Toggle Settings`;
        const label = `Take: ${rawDrawText(portal.name)}###pt_take_btn`;
        if (
          uiButton(ImGui, label, {
            variant: 'gold',
            tone: 'gold',
            icon: 'portal',
            badge: `${portal.distance.toFixed(0)}u`,
            height: 24,
            tooltip: chipTooltip,
          })
        ) {
          takePortal(portal.id, portal.gridX, portal.gridY, portal.name);
        }
        if (typeof ImGui.isItemClicked === 'function' && ImGui.isItemClicked(MOUSE_BTN_RIGHT)) {
          rightClickedToggle = true;
        }

        let badgeHovered = false;
        if (currentSettings.hotkeyEnabled && currentSettings.hotkeyKey) {
          ImGui.sameLine();
          keyBadge(ImGui, getHotkeyDisplayString(), 'gold');
          badgeHovered = typeof ImGui.isItemHovered === 'function' && ImGui.isItemHovered();
          if (
            !rightClickedToggle &&
            typeof ImGui.isItemClicked === 'function' &&
            ImGui.isItemClicked(MOUSE_BTN_RIGHT)
          ) {
            rightClickedToggle = true;
          }
        }

        if (
          !rightClickedToggle &&
          typeof ImGui.isWindowHovered === 'function' &&
          ImGui.isWindowHovered() &&
          typeof ImGui.isMouseClicked === 'function' &&
          ImGui.isMouseClicked(MOUSE_BTN_RIGHT)
        ) {
          rightClickedToggle = true;
        }

        if (rightClickedToggle) {
          toggleSettingsWindow();
        }

        if (badgeHovered) {
          ImGui.setTooltip(escImGui(chipTooltip));
        }
      });
    } finally {
      if (pushedVars > 0) ImGui.popStyleVar(pushedVars);
    }
  });
}

function drawSettingsWindow() {
  const isDocked = typeof Plugins?.isDocked === 'function' && Plugins.isDocked(PLUGIN_NAME);
  const isHosted = isDocked || isEmbeddedWindowMode();
  const uiVisible =
    typeof Plugins === 'undefined' || typeof Plugins.isUiVisible !== 'function' || Plugins.isUiVisible();
  if ((!currentSettings.showSettingsWindow && !isHosted) || !uiVisible) {
    hotkeyBinding.listening = false;
    return;
  }

  if (!POE2Cache.inLoadingTransition) {
    loadSettings();
  }
  ensureDefaultHotkey();

  withTheme(ImGui, () => {
    const layoutCond = applySettingsLayoutOnce ? (ImGui.Cond?.Always ?? 1) : (ImGui.Cond?.FirstUseEver ?? 4);
    const winPosClamped = clampToViewport(currentSettings.settingsWindowX, currentSettings.settingsWindowY, 400, 540);
    setStandaloneWindowHints(ImGui, {
      pos: winPosClamped,
      posCond: layoutCond,
      size: { x: 400, y: 540 },
      sizeCond: ImGui.Cond?.FirstUseEver ?? 4,
      collapsed: !isHosted ? !!currentSettings.settingsWindowCollapsed : null,
      collapseCond: layoutCond,
    });

    const mvSettingsOpen = getCachedMV(ImGui, 'pt_settings_open', currentSettings.showSettingsWindow || isHosted);
    const mvEnabled = getCachedMV(ImGui, 'pt_enabled', !!currentSettings.enabled);
    const mvSearchRadius = getCachedMV(
      ImGui,
      'pt_search_radius',
      currentSettings.searchRadius ?? DEFAULT_SETTINGS.searchRadius
    );
    const mvAutoShow = getCachedMV(ImGui, 'pt_auto_show', currentSettings.autoShowOnPortal !== false);
    const mvButtonOpacity = getCachedMV(
      ImGui,
      'pt_btn_opacity',
      currentSettings.buttonOpacity ?? DEFAULT_SETTINGS.buttonOpacity
    );
    const mvButtonLocked = getCachedMV(ImGui, 'pt_btn_locked', !!currentSettings.buttonLocked);
    const mvHotkeyEnabled = getCachedMV(ImGui, 'pt_hk_enabled', currentSettings.hotkeyEnabled !== false);
    const appliedLayoutThisFrame = applySettingsLayoutOnce;

    const expanded = withWindow(
      ImGui,
      'Portal Taker##PortalTakerWin',
      isHosted ? null : mvSettingsOpen,
      ImGui.WindowFlags?.None ?? 0,
      () => {
        if (!appliedLayoutThisFrame && currentSettings.settingsWindowCollapsed) {
          currentSettings.settingsWindowCollapsed = false;
          saveSettings();
        }
        if (!isHosted && !appliedLayoutThisFrame) {
          const pos = typeof ImGui.getWindowPos === 'function' ? ImGui.getWindowPos() : null;
          const leftDown = typeof ImGui.isMouseDown === 'function' ? ImGui.isMouseDown(MOUSE_BTN_LEFT) : false;
          if (
            pos &&
            (Math.abs(pos.x - currentSettings.settingsWindowX) > 0.5 ||
              Math.abs(pos.y - currentSettings.settingsWindowY) > 0.5)
          ) {
            currentSettings.settingsWindowX = Math.round(pos.x);
            currentSettings.settingsWindowY = Math.round(pos.y);
            settingsPosDirty = true;
          }
          if (settingsPosDirty && !leftDown) {
            settingsPosDirty = false;
            saveSettings();
          }
        }

        const embedded = isEmbeddedWindowMode();
        if (!embedded) {
          gradientHeaderBar(ImGui, 'Portal Taker', {
            tone: currentSettings.enabled ? 'gold' : 'muted',
            badge: currentSettings.enabled
              ? `${nearbyPortals.length} PORTAL${nearbyPortals.length === 1 ? '' : 'S'}`
              : 'PAUSED',
            badgeTone: nearbyPortals.length > 0 ? 'emerald' : 'muted',
          });
        }

        keyBadge(
          ImGui,
          currentSettings.hotkeyEnabled ? getHotkeyDisplayString() : 'NO KEY',
          currentSettings.hotkeyEnabled ? 'gold' : 'muted'
        );
        if (!embedded) {
          ImGui.sameLine();
          if (dockButton(ImGui, isDocked ? 'Undock' : 'Dock', isDocked, 70, 22)) {
            if (isDocked) Plugins.undock(PLUGIN_NAME);
            else Plugins.dock(PLUGIN_NAME);
          }
        }

        uiKpiStrip(ImGui, 'pt_kpi', [
          {
            label: 'Portals',
            value: String(nearbyPortals.length),
            sub: `${currentSettings.searchRadius}u`,
            tone: nearbyPortals.length > 0 ? 'emerald' : 'muted',
            icon: 'portal',
            tooltip: 'Valid travel portals currently in scan radius (excludes PortalPlatform hazards).',
          },
          {
            label: 'Nearest',
            value: nearbyPortals.length > 0 ? `${nearbyPortals[0].distance.toFixed(0)}u` : 'None',
            tone: nearbyPortals.length > 0 ? 'gold' : 'muted',
            tooltip: 'Distance to the closest clickable travel portal.',
          },
          {
            label: 'Chip Pos',
            value: `${currentSettings.buttonX},${currentSettings.buttonY}`,
            tone: currentSettings.buttonLocked ? 'amber' : 'info',
            tooltip: 'Floating quick-take pill screen coordinates (visible even when F12 hides UI).',
          },
        ]);

        gradientDivider(ImGui, { tone: 'gold', spacingY: 5 });

        withCard(ImGui, 'pt_detect', { title: 'Detection & Floating Runic Chip', tone: 'gold' }, () => {
          if (!embedded || !currentSettings.enabled) {
            uiToggle(ImGui, 'Enable Portal Taker##pt_enabled', mvEnabled, {
              fullWidth: true,
              desc: 'Scan nearby safe portals & block Sanctum hazard platforms',
              tone: 'emerald',
              onChange: (v) => {
                currentSettings.enabled = v;
                saveSettings({ enabled: v });
                if (!v) {
                  releasePortalLocks(true);
                  nearbyPortals = [];
                  _pendingPortalTake = null;
                }
              },
            });
          }

          uiToggle(ImGui, 'Auto-Show Floating Chip##pt_autoshow', mvAutoShow, {
            fullWidth: true,
            desc: 'Show quick-take pill when a valid travel portal is in range (stays visible on F12)',
            tone: 'gold',
            onChange: (v) => {
              currentSettings.autoShowOnPortal = v;
              saveSettings({ autoShowOnPortal: v });
            },
          });

          uiToggle(ImGui, 'Lock Chip Position##pt_lock', mvButtonLocked, {
            fullWidth: true,
            desc: 'Prevent accidental dragging (right-click chip anytime for settings)',
            tone: 'amber',
            onChange: (v) => {
              currentSettings.buttonLocked = v;
              saveSettings({ buttonLocked: v });
            },
          });

          if (
            uiButton(ImGui, 'Reset Chip Position##pt_reset_chip', {
              variant: 'secondary',
              tone: 'gold',
              compact: true,
              tooltip: `Move the floating quick-take chip back to (${DEFAULT_SETTINGS.buttonX}, ${DEFAULT_SETTINGS.buttonY}) immediately.`,
            })
          ) {
            resetChipPosition();
          }
          uiHelpMarker(
            ImGui,
            'Immediately snaps the floating portal pill back to its default coordinates if dragged off-screen or after a resolution change.',
            { sameLine: true }
          );

          gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 4 });

          uiSliderInt(ImGui, 'Search Radius##pt_radius', mvSearchRadius, 20, 120, {
            suffix: 'u',
            defaultVal: DEFAULT_SETTINGS.searchRadius,
            tone: 'gold',
            width: Math.max(120, getEffectiveAvailWidth(ImGui, 240) - 26),
            onChange: (v) => {
              currentSettings.searchRadius = v;
              saveSettings({ searchRadius: v });
            },
          });
          uiHelpMarker(
            ImGui,
            'Maximum grid distance to scan for clickable Town/Map portals. Portals beyond 4u require walkable Line of Sight.',
            { sameLine: true }
          );

          uiSliderFloat(ImGui, 'Chip Opacity##pt_opacity', mvButtonOpacity, 0.15, 1.0, {
            decimals: 2,
            defaultVal: DEFAULT_SETTINGS.buttonOpacity,
            tone: 'info',
            onChange: (v) => {
              currentSettings.buttonOpacity = v;
              saveSettings({ buttonOpacity: v });
            },
          });
        });

        withCard(ImGui, 'pt_hotkey', { title: 'Quick-Take Hotkey', tone: 'info' }, () => {
          uiToggle(ImGui, 'Enable Quick-Take Hotkey##pt_hk_en', mvHotkeyEnabled, {
            fullWidth: true,
            desc: 'Forces a fresh portal scan & triggers LoS-checked entry via keyboard shortcut',
            tone: 'cyan',
            onChange: (v) => {
              currentSettings.hotkeyEnabled = v;
              saveSettings();
            },
          });

          if (currentSettings.hotkeyEnabled) {
            settingsRow(ImGui, 'Keybind (Esc/Del)', () => {
              hotkeyPill(ImGui, 'pt_hk_pill', hotkeyBinding, {
                width: 130,
                onChange: (next) => {
                  currentSettings.hotkeyKey = next.key;
                  currentSettings.hotkeyCtrl = next.ctrl;
                  currentSettings.hotkeyShift = next.shift;
                  currentSettings.hotkeyAlt = next.alt;
                  saveSettings();
                },
              });
              uiHelpMarker(
                ImGui,
                'Pressing this shortcut immediately rescans portals before sending the 0x01B7 interact packet so it never uses a stale target.',
                { sameLine: true }
              );
            });
          }
        });

        withCard(
          ImGui,
          'pt_portals',
          { title: 'Nearby Safe Portals', tone: nearbyPortals.length > 0 ? 'emerald' : 'muted' },
          () => {
            if (nearbyPortals.length > 0) {
              for (let i = 0; i < nearbyPortals.length; i++) {
                const p = nearbyPortals[i];
                if (
                  uiButton(ImGui, `${rawDrawText(p.name)}##pt_row_${p.id >>> 0}_${i}`, {
                    variant: i === 0 ? 'emerald' : 'secondary',
                    tone: i === 0 ? 'emerald' : 'gold',
                    icon: 'portal',
                    badge: `${p.distance.toFixed(0)}u`,
                    fullWidth: true,
                    compact: true,
                    tooltip: `Click to take ${p.name}\nGrid: (${Math.floor(p.gridX)}, ${Math.floor(p.gridY)})\nID: ${p.id >>> 0}`,
                  })
                ) {
                  takePortal(p.id, p.gridX, p.gridY, p.name);
                }
              }
              gradientDivider(ImGui, { tone: 'emerald', spacingY: 4 });
              if (
                uiButton(ImGui, 'Take Nearest Portal###pt_take_nearest', {
                  variant: 'primary',
                  tone: 'emerald',
                  icon: 'portal',
                  fullWidth: true,
                  height: 28,
                  tooltip: 'Immediately interact with the closest valid travel portal.',
                })
              ) {
                takeNearestPortal();
              }
            } else {
              uiEmptyState(
                ImGui,
                'No Safe Portals In Range',
                `Scanning within ${currentSettings.searchRadius}u radius`,
                {
                  icon: 'portal',
                  tone: 'muted',
                  height: 82,
                }
              );
            }
          }
        );
      }
    );

    if (appliedLayoutThisFrame) {
      applySettingsLayoutOnce = false;
    } else if (!isHosted && !expanded && !currentSettings.settingsWindowCollapsed) {
      currentSettings.settingsWindowCollapsed = true;
      saveSettings({ settingsWindowCollapsed: true });
    }
    if (!isHosted && !mvSettingsOpen.value && currentSettings.showSettingsWindow) {
      currentSettings.showSettingsWindow = false;
      saveSettings({ showSettingsWindow: false });
    }
  });
}

function onTick() {
  runTickWork();
}

function onDraw() {
  runTickWork();
  drawPortalButton();
}

function onDrawUI() {
  drawSettingsWindow();
}

function onEnable() {
  lastTickFrame = -1;
  lastTickAt = -1;
  ensureAreaChangeSubscription();
  loadSettings();
}

function onDisable() {
  nearbyPortals = [];
  _pendingPortalTake = null;
  lastSearchTime = 0;
  lastTickFrame = -1;
  lastTickAt = -1;
  hotkeyBinding.listening = false;
  teardownAreaChangeSubscription();
  releasePortalLocks(true);
}

registerDeadlineShift('portal_taker', (gap) => {
  if (_pendingPortalTake) _pendingPortalTake.at = shiftTime(_pendingPortalTake.at, gap);
});

onSessionReset(() => {
  currentPlayerName = null;
  settingsLoaded = false;
  currentSettings = getEffectiveDefaults();
  syncHotkeyBindingFromSettings();
  nearbyPortals = [];
  _pendingPortalTake = null;
  hotkeyBinding.listening = false;
  releasePortalLocks(false);
});

export const portalTakerPlugin = {
  onTick,
  onDraw,
  onDrawUI,
  onEnable,
  onDisable,
  showSettings() {
    openSettingsWindow();
  },
  toggleSettings() {
    toggleSettingsWindow();
  },
};

export const PortalTaker = {
  getNearbyPortals() {
    return nearbyPortals;
  },
  searchNow() {
    lastSearchTime = 0;
    searchForPortals();
    return nearbyPortals;
  },
  takePortal,
  takeNearestPortal,
  resetChipPosition,
  showSettings() {
    openSettingsWindow();
  },
  toggleSettings() {
    toggleSettingsWindow();
  },
};

export { colorToU32 };
