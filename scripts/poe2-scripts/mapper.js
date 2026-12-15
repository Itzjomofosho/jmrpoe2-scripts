import { POE2Cache, poe2 } from './poe2_cache.js';
import { isGameChatInputActive } from './core/orb_walker.js';
import { isInGameMemorySafe } from './core/offsets.js';
import { buildTraversePacket, buildRevivePackets, buildDodgeRollPacket } from './core/packets.js';
import { drawDangerZones, updateAutoDodgeConfig } from './auto_dodge_core.js';
import {
  PLUGIN_NAME,
  MAP_STATE_FILE,
  STATE,
  HIDEOUT_SUSPEND_REASON,
  DEFAULT_SETTINGS,
  S,
  getAreaDisplayName,
  loadPlayerSettings,
  saveSetting,
  syncAutoDodgeFromSharedSettings,
  serializeMapState,
  applyMapState,
  pushSubAreaContext,
  popSubAreaContext,
  resetMapper,
} from './mapper/state.js';
import {
  DEPTHS_AREA_RX,
  VOID_AREA_RX,
  ABYSS_SUBAREA_RX,
  DEPTHS_RTS_MAX_TRIES,
  depthsSurfaceButtonVisible,
  depthsRescanChests,
  depthsLeaveStep,
  voidLeaveStep,
  objectiveTypeComplete,
  depthsTick,
  lightlessVoidTick,
  subAreaTick,
} from './mapper/subareas.js';
import {
  getEntityFacingRad,
  sendDodgeRoll,
  tryBossDodgeRollBehind,
  tryBossEmergencyRollOut,
  pickLargeOrbitWaypoint,
  getExploreLandmark,
  getBossArenaCentroid,
  fightPointInArena,
} from './mapper/boss_fight.js';
import {
  isNonMapArea,
  isHideoutArea,
  EXCLUDED_MAP_NAMES,
  isExcludedAtlasMap,
  interactWithEntity,
  ctrlClickMainItem,
  findActiveMapPortal,
  findMapDeviceEntity,
  sendAtlasTraverse,
  WAYSTONE_BREAKER_RULES,
  fingerprintBuild,
  auditWaystone,
  pickBestWaystone,
  planTabletRollStep,
  restockWaystonesFromStash,
  tryHandleDeathReturn,
  handleMapComplete,
  onArriveHideout,
  runStashDumpStep,
  findTabletToPlace,
  identifyUnidentifiedTablets,
  selectBestAtlasNode,
  hideoutTick,
} from './mapper/hideout.js';
import {
  RITUAL_ARENA_R,
  RITUAL_WISP_LEASH_R,
  isRitualAltarCompleted,
  readRitualShopState,
  estimateRitualOfferEvChaos,
  evaluateRitualShop,
  executeRitualShopStep,
  drawRitualShopOverlay,
  getTrackedRitualDeferredItems,
  syncRitualDeferredTracker,
  clampRitualPosition,
  ritualTick,
} from './mapper/mechanics/ritual.js';
import {
  AZMERI_ICON_TYPE,
  AZMERI_LEASH_R,
  isAzmeriWispEntity,
  findAzmeriWisp,
  getAzmeriPacingBand,
  clampWispPosition,
  azmeriWispTick,
} from './mapper/mechanics/azmeri_wisp.js';
import {
  EXPEDITION_MUST_AVOID_MODS,
  checkExpeditionRelicMods,
  grandExpeditionMap,
  exp2OfferedFromUI,
  parseOfferStack,
  exp2OfferValue,
  rankVerisiumOffers,
  verifySelectedRecipe,
  solveRuneChainOrder,
  solveExplosivePlacement,
  planLiveExpeditionExplosives,
  drawExpeditionOverlay,
  clearVerisiumRemnants,
  expeditionTick,
} from './mapper/mechanics/expedition.js';
import {
  TEMPLE_GRID_SIZE,
  TEMPLE_START,
  TEMPLE_ATZIRI,
  TEMPLE_ROOM_DEFS,
  inTempleBounds,
  createEmptyTempleGrid,
  computeTemplePowerGrid,
  findPathToAtziri,
  canPlaceTempleRoom,
  planBestTempleMove,
  handleClearingTemple,
} from './mapper/mechanics/temple_planner.js';
import {
  OBJ_DRIVABLE,
  readMapObjectiveState,
  mapObjectiveComplete,
  mapObjectiveExists,
  arbFrozenCommitHold,
  isEventEntityDone,
  abyssNodeStatus,
  abyssTryEssenceUnlock,
  handleDeliriumMirror,
  breachTick,
  mapEventsTick,
} from './mapper/mechanics/map_events.js';
import {
  processMapper,
  finishUtilityState,
  onToggleMaster,
  onEnable,
  onDisable,
  isPathLineClear,
  computeRouteTo,
} from './mapper/engine.js';
import {
  drawMapperUI,
  drawMapperLines,
  drawTacticalRadarCanvas,
  drawVaalTempleStudio,
  isHotkeyListening,
} from './mapper/ui.js';

let _prevHotkeyDown = false;
let _wasHotkeyListening = false;
let _rebindSuppressUntil = 0;
let _lastHotkeyToggleAt = 0;

function isModKeyDown(leftKey, rightKey) {
  if (typeof ImGui === 'undefined' || typeof ImGui.isKeyDown !== 'function') return false;
  try {
    return Boolean(
      (leftKey !== undefined && ImGui.isKeyDown(leftKey)) || (rightKey !== undefined && ImGui.isKeyDown(rightKey))
    );
  } catch (_) {
    return false;
  }
}

function resolveMasterHotkeyCode(rawKey, keys) {
  const defaultF7 = keys && keys.F7 !== undefined ? Number(keys.F7) : 296;
  if (rawKey === 0 || rawKey === '' || rawKey === null || rawKey === -1) {
    return 0;
  }
  if (rawKey === undefined) {
    return defaultF7;
  }
  if (typeof rawKey === 'string') {
    const trimmed = rawKey.trim();
    if (!trimmed) return 0;
    if (keys && keys[trimmed] !== undefined) return Number(keys[trimmed]);
    if (trimmed === 'F7') return defaultF7;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }
  const num = Number(rawKey);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

function pollMasterHotkey(now = Date.now()) {
  if (typeof ImGui === 'undefined' || !ImGui) return false;
  if (isHotkeyListening()) {
    _wasHotkeyListening = true;
    _prevHotkeyDown = true;
    return false;
  }
  if (_wasHotkeyListening) {
    _wasHotkeyListening = false;
    _prevHotkeyDown = true;
    _rebindSuppressUntil = now + 350;
    return false;
  }
  const io = ImGui.io;
  if (io && io.wantTextInput) {
    _prevHotkeyDown = true;
    return false;
  }

  const keys = ImGui.Key;
  const keyCode = resolveMasterHotkeyCode(S.settings.hotkey, keys);
  if (!(keyCode > 0)) {
    _prevHotkeyDown = false;
    return false;
  }

  const isDownNow = () => {
    if (typeof ImGui.isKeyDown !== 'function') return false;
    try {
      return Boolean(ImGui.isKeyDown(keyCode));
    } catch (_) {
      return false;
    }
  };

  if (now < _rebindSuppressUntil) {
    _prevHotkeyDown = isDownNow();
    return false;
  }

  const needCtrl = Boolean(S.settings.hotkeyCtrl);
  const needShift = Boolean(S.settings.hotkeyShift);
  const needAlt = Boolean(S.settings.hotkeyAlt);
  const hasCtrl = isModKeyDown(keys?.LeftCtrl, keys?.RightCtrl);
  const hasShift = isModKeyDown(keys?.LeftShift, keys?.RightShift);
  const hasAlt = isModKeyDown(keys?.LeftAlt, keys?.RightAlt);
  if (needCtrl !== hasCtrl || needShift !== hasShift || needAlt !== hasAlt) {
    _prevHotkeyDown = isDownNow();
    return false;
  }

  let pressed = false;
  if (typeof ImGui.isKeyPressed === 'function') {
    const down = isDownNow();
    try {
      pressed = Boolean(ImGui.isKeyPressed(keyCode, false)) && !_prevHotkeyDown;
    } catch (_) {
      pressed = false;
    }
    _prevHotkeyDown = down;
  } else if (typeof ImGui.isKeyDown === 'function') {
    const down = isDownNow();
    pressed = down && !_prevHotkeyDown;
    _prevHotkeyDown = down;
  }

  if (pressed && now - _lastHotkeyToggleAt >= 250 && !isGameChatInputActive(POE2Cache.getRawPOE2?.())) {
    _lastHotkeyToggleAt = now;
    onToggleMaster(!S.settings.enabled);
    return true;
  }
  return false;
}

export const mapperPlugin = {
  name: 'Mapper',
  onEnable,
  onDisable,
  onTick() {
    loadPlayerSettings();
    pollMasterHotkey();
    processMapper();
  },
  onDraw() {
    if (POE2Cache.inLoadingTransition || (poe2 && !isInGameMemorySafe(poe2))) return;
    drawMapperLines();
    syncAutoDodgeFromSharedSettings();
    let playerZ = 0;
    try {
      const p = POE2Cache.getPlayer ? POE2Cache.getPlayer() : poe2.getLocalPlayer?.();
      if (p) {
        playerZ = Number.isFinite(p.worldZ) ? p.worldZ : Number.isFinite(p.z) ? p.z : 0;
      }
    } catch (_) {
      playerZ = 0;
    }
    let inCombatMap = true;
    try {
      const ai = POE2Cache.getAreaInfo ? POE2Cache.getAreaInfo() : poe2.getAreaInfo?.();
      if (ai && isNonMapArea(ai)) inCombatMap = false;
    } catch (_) {}
    if (inCombatMap) {
      try {
        drawExpeditionOverlay(playerZ);
      } catch (_) {}
      try {
        drawRitualShopOverlay();
      } catch (_) {}
    }
    if (S.settings.drawDangerZones && typeof drawDangerZones === 'function') {
      try {
        updateAutoDodgeConfig({ overlayEnabled: true, showDebug: true });
        drawDangerZones(playerZ);
      } catch (_) {}
    }
  },
  onDrawUI() {
    drawMapperUI();
  },
};

export {
  buildTraversePacket,
  buildRevivePackets,
  buildDodgeRollPacket,
  PLUGIN_NAME,
  MAP_STATE_FILE,
  STATE,
  HIDEOUT_SUSPEND_REASON,
  DEFAULT_SETTINGS,
  S,
  getAreaDisplayName,
  loadPlayerSettings,
  saveSetting,
  serializeMapState,
  applyMapState,
  pushSubAreaContext,
  popSubAreaContext,
  resetMapper,
  DEPTHS_AREA_RX,
  VOID_AREA_RX,
  ABYSS_SUBAREA_RX,
  DEPTHS_RTS_MAX_TRIES,
  depthsSurfaceButtonVisible,
  depthsRescanChests,
  depthsLeaveStep,
  voidLeaveStep,
  objectiveTypeComplete,
  depthsTick,
  lightlessVoidTick,
  subAreaTick,
  getEntityFacingRad,
  sendDodgeRoll,
  tryBossDodgeRollBehind,
  tryBossEmergencyRollOut,
  pickLargeOrbitWaypoint,
  getExploreLandmark,
  getBossArenaCentroid,
  fightPointInArena,
  isNonMapArea,
  isHideoutArea,
  EXCLUDED_MAP_NAMES,
  isExcludedAtlasMap,
  interactWithEntity,
  ctrlClickMainItem,
  findActiveMapPortal,
  findMapDeviceEntity,
  sendAtlasTraverse,
  WAYSTONE_BREAKER_RULES,
  fingerprintBuild,
  auditWaystone,
  pickBestWaystone,
  planTabletRollStep,
  restockWaystonesFromStash,
  tryHandleDeathReturn,
  handleMapComplete,
  onArriveHideout,
  runStashDumpStep,
  findTabletToPlace,
  identifyUnidentifiedTablets,
  selectBestAtlasNode,
  hideoutTick,
  RITUAL_ARENA_R,
  RITUAL_WISP_LEASH_R,
  isRitualAltarCompleted,
  readRitualShopState,
  estimateRitualOfferEvChaos,
  evaluateRitualShop,
  executeRitualShopStep,
  drawRitualShopOverlay,
  getTrackedRitualDeferredItems,
  syncRitualDeferredTracker,
  clampRitualPosition,
  ritualTick,
  AZMERI_ICON_TYPE,
  AZMERI_LEASH_R,
  isAzmeriWispEntity,
  findAzmeriWisp,
  getAzmeriPacingBand,
  clampWispPosition,
  azmeriWispTick,
  EXPEDITION_MUST_AVOID_MODS,
  checkExpeditionRelicMods,
  grandExpeditionMap,
  exp2OfferedFromUI,
  parseOfferStack,
  exp2OfferValue,
  rankVerisiumOffers,
  verifySelectedRecipe,
  solveRuneChainOrder,
  solveExplosivePlacement,
  planLiveExpeditionExplosives,
  clearVerisiumRemnants,
  expeditionTick,
  TEMPLE_GRID_SIZE,
  TEMPLE_START,
  TEMPLE_ATZIRI,
  TEMPLE_ROOM_DEFS,
  inTempleBounds,
  createEmptyTempleGrid,
  computeTemplePowerGrid,
  findPathToAtziri,
  canPlaceTempleRoom,
  planBestTempleMove,
  handleClearingTemple,
  OBJ_DRIVABLE,
  readMapObjectiveState,
  mapObjectiveComplete,
  mapObjectiveExists,
  arbFrozenCommitHold,
  isEventEntityDone,
  abyssNodeStatus,
  abyssTryEssenceUnlock,
  handleDeliriumMirror,
  breachTick,
  mapEventsTick,
  pollMasterHotkey,
  processMapper,
  finishUtilityState,
  onToggleMaster,
  onEnable,
  onDisable,
  isPathLineClear,
  computeRouteTo,
  drawMapperUI,
  drawMapperLines,
  drawTacticalRadarCanvas,
  drawVaalTempleStudio,
};

export default mapperPlugin;
