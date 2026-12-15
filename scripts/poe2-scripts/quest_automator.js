import {
  STEP_KIND,
  REWARD_KIND,
  SUMMON_ALLY_SPECS,
  QUEST_BLOCKER_REMEDIATION,
  QUEST_ITEM_CATALOG,
  CHOICE_PREFERENCE_RX,
  CAMPAIGN_STEPS,
  CAMPAIGN_STEP_BY_ID,
  CAMPAIGN_STEP_INDEX,
  AREA_PROGRESSION_ORDER,
  AREA_PROGRESSION_RANK,
  DEAD_END_PORTAL_AREAS,
  getSummonSpec,
  matchQuestItemCatalog,
  resolveChoicePreferenceRx,
} from './quest/catalog.js';
import { isGameChatInputActive } from './core/orb_walker.js';
import { POE2Cache } from './poe2_cache.js';
import {
  PLUGIN_NAME,
  QUEST_STATE_FILE,
  QUEST_STATE,
  QUEST_MOV,
  DEFAULT_CHOICES,
  DEFAULT_SETTINGS,
  QUEST_PRESETS,
  Q,
  qLog,
  setQuestState,
  loadQuestSettings,
  saveQuestSetting,
  applyQuestPreset,
  persistQuestProgress,
  restoreQuestProgress,
  markStepCompleted,
  incrementStepCount,
  clearAreaTransientState,
  resetQuestSession,
} from './quest/state.js';
import {
  isStepEnabledBySettings,
  scanHeldQuestItems,
  countHeldItemsMatching,
  syncStepsFromQuestFlags,
  refreshHudQuests,
  recordAreaProgress,
  isStepCompleted,
  detectBlockerRemediationStep,
  resolveStepPhase,
  computeQuestPlan,
  getCampaignSummary,
} from './quest/planner.js';
import {
  REACH,
  gridDist,
  isVendorOrStashOpen,
  clickPlacedUiControl,
  scanNpcDialogueUi,
  rankDialogueOptions,
  stepNpcDialogue,
  hasNpcQuestMarker,
  isQuestTargetInteractable,
  findStepNpc,
  findStepQuestObject,
  findStepBoss,
  findGroundQuestItem,
  tryConsumeQuestItem,
  needsTownHealWell,
  findTownHealingWell,
  findOpportunisticAnchor,
  sendQuestInteract,
  sendCheckpointQuickTravel,
  pickCampaignCombatSkill,
  castCampaignAttack,
} from './quest/interactions.js';
import {
  classifyBackpackForTown,
  isItemSalvageEligible,
  shouldTriggerFullBagTownTrip,
  executeFullBagTownPortalStep,
  processTownMaintenance,
  releaseTownServiceLocks,
} from './quest/town_services.js';
import { processQuestAutomator, onToggleQuestMaster, resumeQuestAutomator } from './quest/engine.js';
import { drawQuestAutomatorUI, drawQuestWorldOverlay, isQuestHotkeyListening } from './quest/ui.js';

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

function resolveQuestHotkeyCode(rawKey, keys) {
  const defaultF8 = keys && keys.F8 !== undefined ? Number(keys.F8) : 297;
  if (rawKey === 0 || rawKey === '' || rawKey === null || rawKey === -1) return 0;
  if (rawKey === undefined) return defaultF8;
  if (typeof rawKey === 'string') {
    const trimmed = rawKey.trim();
    if (!trimmed) return 0;
    if (keys && keys[trimmed] !== undefined) return Number(keys[trimmed]);
    if (trimmed === 'F8') return defaultF8;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }
  const num = Number(rawKey);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

function pollQuestMasterHotkey(now = Date.now()) {
  if (typeof ImGui === 'undefined' || !ImGui) return false;
  if (isQuestHotkeyListening()) {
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
  if (ImGui.io && ImGui.io.wantTextInput) {
    _prevHotkeyDown = true;
    return false;
  }

  const keys = ImGui.Key;
  const keyCode = resolveQuestHotkeyCode(Q.settings.hotkey, keys);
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

  const needCtrl = Boolean(Q.settings.hotkeyCtrl);
  const needShift = Boolean(Q.settings.hotkeyShift);
  const needAlt = Boolean(Q.settings.hotkeyAlt);
  const hasCtrl = isModKeyDown(keys?.LeftCtrl, keys?.RightCtrl);
  const hasShift = isModKeyDown(keys?.LeftShift, keys?.RightShift);
  const hasAlt = isModKeyDown(keys?.LeftAlt, keys?.RightAlt);
  if (needCtrl !== hasCtrl || needShift !== hasShift || needAlt !== hasAlt) {
    _prevHotkeyDown = isDownNow();
    return false;
  }

  let pressed;
  const down = isDownNow();
  if (typeof ImGui.isKeyPressed === 'function') {
    try {
      pressed = Boolean(ImGui.isKeyPressed(keyCode, false)) && !_prevHotkeyDown;
    } catch (_) {
      pressed = false;
    }
  } else {
    pressed = down && !_prevHotkeyDown;
  }
  _prevHotkeyDown = down;

  if (pressed && now - _lastHotkeyToggleAt >= 250 && !isGameChatInputActive(POE2Cache.getRawPOE2?.())) {
    _lastHotkeyToggleAt = now;
    onToggleQuestMaster(!Q.settings.enabled);
    return true;
  }
  return false;
}

export const questAutomatorPlugin = {
  name: PLUGIN_NAME,
  author: 'POE2 Suite',
  description: 'End-to-end autonomous campaign quest runner (Acts 1-6, permanent rewards, NPCs, bosses & travel).',

  onEnable() {
    loadQuestSettings();
    qLog('Quest Automator module loaded');
  },

  onDisable() {
    onToggleQuestMaster(false);
    clearAreaTransientState();
  },

  onTick() {
    loadQuestSettings();
    pollQuestMasterHotkey();
    if (!Q.settings.enabled) return;
    processQuestAutomator();
  },

  onDraw() {
    drawQuestWorldOverlay();
  },

  onDrawUI() {
    drawQuestAutomatorUI();
  },
};

export {
  PLUGIN_NAME,
  QUEST_STATE_FILE,
  STEP_KIND,
  REWARD_KIND,
  SUMMON_ALLY_SPECS,
  QUEST_BLOCKER_REMEDIATION,
  QUEST_ITEM_CATALOG,
  CHOICE_PREFERENCE_RX,
  CAMPAIGN_STEPS,
  CAMPAIGN_STEP_BY_ID,
  CAMPAIGN_STEP_INDEX,
  AREA_PROGRESSION_ORDER,
  AREA_PROGRESSION_RANK,
  DEAD_END_PORTAL_AREAS,
  getSummonSpec,
  matchQuestItemCatalog,
  resolveChoicePreferenceRx,
  QUEST_STATE,
  QUEST_MOV,
  DEFAULT_CHOICES,
  DEFAULT_SETTINGS,
  QUEST_PRESETS,
  Q,
  qLog,
  setQuestState,
  loadQuestSettings,
  saveQuestSetting,
  applyQuestPreset,
  persistQuestProgress,
  restoreQuestProgress,
  markStepCompleted,
  incrementStepCount,
  clearAreaTransientState,
  resetQuestSession,
  isStepEnabledBySettings,
  scanHeldQuestItems,
  countHeldItemsMatching,
  syncStepsFromQuestFlags,
  refreshHudQuests,
  recordAreaProgress,
  isStepCompleted,
  detectBlockerRemediationStep,
  resolveStepPhase,
  computeQuestPlan,
  getCampaignSummary,
  REACH,
  gridDist,
  isVendorOrStashOpen,
  clickPlacedUiControl,
  scanNpcDialogueUi,
  rankDialogueOptions,
  stepNpcDialogue,
  hasNpcQuestMarker,
  isQuestTargetInteractable,
  findStepNpc,
  findStepQuestObject,
  findStepBoss,
  findGroundQuestItem,
  tryConsumeQuestItem,
  needsTownHealWell,
  findTownHealingWell,
  findOpportunisticAnchor,
  sendQuestInteract,
  sendCheckpointQuickTravel,
  pickCampaignCombatSkill,
  castCampaignAttack,
  classifyBackpackForTown,
  isItemSalvageEligible,
  shouldTriggerFullBagTownTrip,
  executeFullBagTownPortalStep,
  processTownMaintenance,
  releaseTownServiceLocks,
  processQuestAutomator,
  onToggleQuestMaster,
  resumeQuestAutomator,
  drawQuestAutomatorUI,
  drawQuestWorldOverlay,
};

export default questAutomatorPlugin;
