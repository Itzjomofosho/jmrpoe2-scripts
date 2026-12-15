import {
  OFFSETS,
  isUserPtr,
  isInGameMemorySafe,
  r64,
  ru32,
  ru8,
  getGameUi,
  readControlName,
  resolveComponent,
  isUiElementPlacedForClick,
  readLifeReservations,
  readFlaskCharges,
  readWorldItemMetadata,
} from '../core/offsets.js';
import {
  isValidServerEntityId,
  buildTargetPacket,
  buildInteractPacket,
  buildUseInventoryItemPacket,
  buildChooseNpcTalkPacket,
  buildCloseNpcTalkPacket,
  buildCtrlPickRewardPacket,
  buildCheckpointTravelPacket,
  sendPacketSafe,
} from '../core/packets.js';
import {
  executeRotationOnTarget,
  channelArbiterTick,
  getActiveSkills,
  adaptNativeSkills,
  lastNoFireReason,
} from '../rotation_builder.js';
import { uiChildren, uiVisible, uiText } from '../ui_tree.js';
import { POE2Cache, isPassiveBoneWallEntity, isEncounterDaemonEntity, entityHasWorldItem } from '../poe2_cache.js';
import { readInventory, hasCursorItem, recoverCursorToBackpack } from '../inventory.js';
import { isNonMapArea } from '../generated/world_areas_db.js';
import {
  FORBIDDEN_NPC_OPTION_RX,
  CONTINUE_OR_CLOSE_OPTION_RX,
  matchQuestItemCatalog,
  resolveChoicePreferenceRx,
} from './catalog.js';
import { Q, qLog, registerQuestResetHook } from './state.js';

const _RX_H0 = /^Cancel$|^Close$/i;
const _RX_H1 = /^Continue$/i;
const _RX_H2 = /Identify Items/i;
const _RX_H3 = /Quest|Reward|Claim|Take Reward|Accept|Forge|Sound the Horn|Fey Spirits|Ominous Altars/i;
const _RX_H4 = /^Melee$|^DefaultAttack$|^BasicAttack$/i;
const _RX_H5 = /stun|freeze|roll|dodge|dead|block|channel/i;
const _RX_H6 = /\/NPC\//i;
const _RX_H7 = /BitterGuy(?!Boss)/i;
const _RX_H8 = /WorldItem/i;
const _RX_H9 = /Metadata\/Items\/QuestItems\//i;

const NPC_QUEST_FLAG_OFFSET = 0x48;
const CHEST_IS_OPENED_OFFSET = 0x168;
const TARGETABLE_IS_TARGETABLE_OFF = OFFSETS.TARGETABLE.IsTargetable;
const TARGETABLE_MEETS_QUEST_OFF = OFFSETS.TARGETABLE.MeetsQuestState;
const TARGETABLE_MEETS_ITEM_OFF = 0x6f;
const TARGETABLE_HIDDEN_ALT_OFF = 0x73;
const NON_OFFENSIVE_SKILL_RX =
  /^(?:Move|Interact|Interaction|BasicTownPortal|Portal|DodgeRoll|Blink|Walk|PickUp)|Aura|Herald|Banner|Guard|Curse|Mark|Reservation|Buff|DetonateMines|Toggle/i;
const DIALOGUE_HANDOFF_GRACE_MS = 550;

const VENDOR_OR_STASH_PANEL_RX =
  /PurchaseWindow|SellWindow|Disenchant|StashWindow|GuildStash|TradeWindow|Reforge|SalvageBench|CurrencyExchange|NPCPurchase/i;
const REWARD_WINDOW_RX = /QuestReward|RewardWindow|reward_window|npc_reward/i;
const NPC_DIALOGUE_PANEL_RX = /NPCDialog|NpcDialog|npc_dialog|DialogueWindow|dialogue_window|TalkWindow/i;
const STATIC_DIALOGUE_HEADER_RX = /Title|Header|NpcName|Subtitle|Portrait|Description|Lore|BodyText|Flavor/i;
const CLICKABLE_OPTION_NAME_RX = /Option|Button|Row|Entry|Choice|Talk|Item|Btn/i;
const HEALING_WELL_RX = /HealingWell|TownWell|RefillWell|WellOfLife|\/Objects\/Well(?:$|[^a-z])/i;

let _lastClosedDialogueScanAt = 0;

registerQuestResetHook(() => {
  _lastClosedDialogueScanAt = 0;
});
const WAYPOINT_RX = /\/Waypoint(?:$|[^a-z])|WaypointTimePresent|MiscellaneousObjects\/Waypoint/i;
const CHECKPOINT_RX = /\/Checkpoint(?:$|[^a-z])|CheckpointBase|CheckpointFlag/i;

export const REACH = Object.freeze({
  TALK: 18,
  INTERACT_OBJECT: 18,
  PICKUP_ITEM: 18,
  WAYPOINT_ACTIVATE: 24,
  CHECKPOINT_ACTIVATE: 14,
  HEALING_WELL: 18,
  PROXIMITY_GATE: 20,
});

export function gridDist(ax, ay, bx, by) {
  if (!Number.isFinite(ax) || !Number.isFinite(ay) || !Number.isFinite(bx) || !Number.isFinite(by)) {
    return Infinity;
  }
  return Math.hypot(ax - bx, ay - by);
}

export function collectVisibleUiControls(poe2Api, maxNodes = 240, includeText = false) {
  const out = [];
  if (!poe2Api || !isInGameMemorySafe(poe2Api)) return out;
  const root = getGameUi(poe2Api);
  if (!isUserPtr(root)) return out;

  const queue = [root];
  const seen = new Set([root]);
  let head = 0;

  while (head < queue.length && out.length < maxNodes) {
    const el = queue[head++];
    if (!uiVisible(poe2Api, el)) continue;
    const ctrlName = readControlName(poe2Api, el) || '';
    const text = includeText ? uiText(poe2Api, el) || '' : '';
    out.push({ el, name: ctrlName, text });
    const kids = uiChildren(poe2Api, el);
    for (let i = 0; i < kids.length && queue.length < maxNodes * 2; i++) {
      const c = kids[i];
      if (!seen.has(c)) {
        seen.add(c);
        queue.push(c);
      }
    }
  }
  return out;
}

export function isVendorOrStashOpen(poe2Api) {
  const controls = collectVisibleUiControls(poe2Api, 200);
  for (let i = 0; i < controls.length; i++) {
    if (VENDOR_OR_STASH_PANEL_RX.test(controls[i].name)) return true;
  }
  return false;
}

export function clickPlacedUiControl(poe2Api, el) {
  if (!poe2Api || !isUserPtr(el)) return false;
  if (!isUiElementPlacedForClick(poe2Api, el)) return false;
  try {
    if (typeof poe2Api.clickUiElementBg === 'function') {
      return Boolean(poe2Api.clickUiElementBg(el));
    }
    if (typeof poe2Api.clickUiElement === 'function') {
      return Boolean(poe2Api.clickUiElement(el));
    }
  } catch (_) {
    return false;
  }
  return false;
}

function _extractRewardItemHandle(poe2Api, it) {
  if (!it) return 0;
  let handle = Number(it.handle ?? it.itemSlotHandle ?? it.slotId ?? it.id ?? 0) || 0;
  if (handle <= 0 && poe2Api && isUserPtr(it.itemStructAddr)) {
    const memSlotId = ru32(poe2Api, it.itemStructAddr + OFFSETS.INVENTORY_ITEM.SlotId);
    if (memSlotId !== null && memSlotId > 0) handle = memSlotId;
  }
  return handle;
}

function _hydrateRewardInventoryChoices(poe2Api, res) {
  let rewardItems = [];
  try {
    const inv =
      typeof poe2Api.getInventory === 'function'
        ? poe2Api.getInventory(0x600)
        : readInventory
          ? readInventory(0x600)
          : null;
    if (inv && Array.isArray(inv.items)) rewardItems = inv.items;
  } catch (_) {
    rewardItems = [];
  }
  if (rewardItems.length === 0) return;
  if (res.rewardChoices.length === 0) {
    for (let i = 0; i < rewardItems.length; i++) {
      const it = rewardItems[i];
      const handle = _extractRewardItemHandle(poe2Api, it);
      if (handle <= 0) continue;
      const label = String(it?.baseName || it?.base || it?.name || `Reward #${i + 1}`);
      res.rewardChoices.push({ el: 0, label, name: 'RewardItem0x600', index: i, itemId: handle });
    }
    return;
  }
  for (let i = 0; i < res.rewardChoices.length; i++) {
    const rc = res.rewardChoices[i];
    if (Number(rc.itemId) > 0) continue;
    const lbl = String(rc.label || '').toLowerCase();
    const matched =
      rewardItems.find((it) => {
        const nm = `${it?.baseName || it?.base || ''} ${it?.name || ''}`.toLowerCase().trim();
        return nm && lbl && (nm.includes(lbl) || lbl.includes(nm));
      }) || rewardItems[i];
    const h = _extractRewardItemHandle(poe2Api, matched);
    if (h > 0) rc.itemId = h;
  }
}

function _collectDialogueNodeItem(poe2Api, el, name, text, isReward, isDialogue, res) {
  if (isReward && text && !REWARD_WINDOW_RX.test(text) && !_RX_H0.test(text)) {
    if (!STATIC_DIALOGUE_HEADER_RX.test(name)) {
      res.rewardChoices.push({ el, label: text, name, index: res.rewardChoices.length, itemId: 0 });
    }
    return;
  }
  if (!isDialogue || !text) return;
  if (CONTINUE_OR_CLOSE_OPTION_RX.test(text)) {
    if (!res.continueBtn || _RX_H1.test(text)) {
      res.continueBtn = { el, label: text };
    }
    return;
  }
  if (text.length >= 2 && text.length <= 96 && !STATIC_DIALOGUE_HEADER_RX.test(name)) {
    const isLikelyClickable = !name || CLICKABLE_OPTION_NAME_RX.test(name) || isUiElementPlacedForClick(poe2Api, el);
    if (isLikelyClickable) {
      res.options.push({ el, label: text, name, index: res.options.length, verifiedIndex: false });
    }
  }
}

export function scanNpcDialogueUi(poe2Api) {
  const res = {
    dialogueOpen: false,
    rewardOpen: false,
    options: [],
    rewardChoices: [],
    continueBtn: null,
  };

  if (!poe2Api || !isInGameMemorySafe(poe2Api)) return res;
  const root = getGameUi(poe2Api);
  if (!isUserPtr(root)) return res;

  const queue = [{ el: root, inDialogue: false, inReward: false }];
  const seen = new Set([root]);
  let head = 0;
  let visited = 0;

  while (head < queue.length && visited < 260) {
    const node = queue[head++];
    visited += 1;
    if (!uiVisible(poe2Api, node.el)) continue;
    const name = readControlName(poe2Api, node.el) || '';

    const isReward = node.inReward || REWARD_WINDOW_RX.test(name);
    const isDialogue = node.inDialogue || NPC_DIALOGUE_PANEL_RX.test(name);
    if (isReward) res.rewardOpen = true;
    if (isDialogue) res.dialogueOpen = true;

    if (isReward || isDialogue) {
      const text = (uiText(poe2Api, node.el) || '').trim();
      _collectDialogueNodeItem(poe2Api, node.el, name, text, isReward, isDialogue, res);
    }

    const kids = uiChildren(poe2Api, node.el);
    for (let i = 0; i < kids.length && queue.length < 520; i++) {
      const c = kids[i];
      if (!seen.has(c)) {
        seen.add(c);
        queue.push({ el: c, inDialogue: isDialogue, inReward: isReward });
      }
    }
  }
  if (res.rewardOpen) {
    _hydrateRewardInventoryChoices(poe2Api, res);
  }
  return res;
}

export function rankDialogueOptions(options, step, opts = null) {
  if (!Array.isArray(options) || options.length === 0) return [];
  const choices = (opts && opts.choices) || Q.settings.choices || {};
  const useTurnIn = Boolean(opts && opts.useTurnIn);
  const allowIdentify = Boolean(opts && opts.allowIdentify);
  const choiceRx = step && step.choiceKey ? resolveChoicePreferenceRx(step.choiceKey, choices) : null;
  const primaryRx = useTurnIn && step && step.turnInOptionRx ? step.turnInOptionRx : step ? step.talkOptionRx : null;
  const secondaryRx = step && step.talkOptionRx && step.talkOptionRx !== primaryRx ? step.talkOptionRx : null;

  const ranked = [];
  for (let i = 0; i < options.length; i++) {
    const opt = options[i];
    const label = String(opt.label || '').trim();
    if (!label) continue;
    if (FORBIDDEN_NPC_OPTION_RX.test(label)) continue;
    if (_RX_H2.test(label) && !allowIdentify) continue;
    if (CONTINUE_OR_CLOSE_OPTION_RX.test(label)) continue;

    let score = 10;
    if (choiceRx && choiceRx.test(label)) score += 120;
    if (primaryRx && primaryRx.test(label)) score += 100;
    if (secondaryRx && secondaryRx.test(label)) score += 60;
    if (_RX_H3.test(label)) {
      score += 45;
    }
    if (_RX_H2.test(label) && allowIdentify) score += 80;
    score -= Math.min(9, i);
    ranked.push({ ...opt, score });
  }

  ranked.sort((a, b) => b.score - a.score);
  return ranked;
}

export function stepNpcDialogue(poe2Api, step, now = Date.now(), opts = null) {
  let ui;
  if (opts && opts.uiOverride) {
    ui = opts.uiOverride;
  } else {
    if (!Q.dialogueWasOpen && now >= _lastClosedDialogueScanAt && now - _lastClosedDialogueScanAt < 220) {
      return { handled: false, action: 'throttled', closed: false };
    }
    ui = scanNpcDialogueUi(poe2Api);
    if (!ui.dialogueOpen && !ui.rewardOpen) {
      _lastClosedDialogueScanAt = now;
    }
  }
  if (!ui.dialogueOpen && !ui.rewardOpen) {
    if (Q.dialogueWasOpen) {
      if (Q.dialogueClosedAt === 0) Q.dialogueClosedAt = now;
      if (now - Q.dialogueClosedAt < DIALOGUE_HANDOFF_GRACE_MS) {
        return { handled: true, action: 'wait_handoff', closed: false };
      }
      Q.dialogueWasOpen = false;
      Q.dialogueClosedAt = 0;
      Q.dialogueOpenSince = 0;
      Q.dialogueStepCount = 0;
      return { handled: false, action: 'handoff_complete', closed: true };
    }
    Q.dialogueOpenSince = 0;
    Q.dialogueStepCount = 0;
    return { handled: false, action: 'none', closed: false };
  }

  Q.dialogueWasOpen = true;
  Q.dialogueClosedAt = 0;
  if (Q.dialogueOpenSince === 0) {
    Q.dialogueOpenSince = now;
    Q.dialogueStepCount = 0;
  }

  if (now - Q.lastDialogueActionAt < 420) {
    return { handled: true, action: 'pacing', closed: false };
  }

  if (ui.rewardOpen) {
    try {
      if (typeof hasCursorItem === 'function' && hasCursorItem()) {
        recoverCursorToBackpack({ preferGridPlace: true });
        Q.lastDialogueActionAt = now;
        return { handled: true, action: 'recover_reward_cursor', closed: false };
      }
    } catch (_) {}
    const choiceRx = step && step.choiceKey ? resolveChoicePreferenceRx(step.choiceKey, Q.settings.choices) : null;
    let pick = ui.rewardChoices[0] || null;
    if (choiceRx) {
      for (let i = 0; i < ui.rewardChoices.length; i++) {
        if (choiceRx.test(ui.rewardChoices[i].label)) {
          pick = ui.rewardChoices[i];
          break;
        }
      }
    }
    if (pick && clickPlacedUiControl(poe2Api, pick.el)) {
      Q.lastDialogueActionAt = now;
      Q.dialogueStepCount += 1;
      qLog(`Picked quest reward: ${pick.label}`);
      return { handled: true, action: 'pick_reward', closed: false };
    }
    if (pick && Number(pick.itemId) > 0 && Q.settings.useDialoguePacketFallback !== false) {
      const rPkt = buildCtrlPickRewardPacket(pick.itemId, 0);
      if (rPkt && sendPacketSafe(poe2Api, rPkt)) {
        Q.lastDialogueActionAt = now;
        Q.dialogueStepCount += 1;
        qLog(`Claimed quest reward via 0x00BA: ${pick.label}`);
        return { handled: true, action: 'packet_pick_reward', closed: false };
      }
    }
    if (now - Q.dialogueOpenSince > 4000) {
      sendPacketSafe(poe2Api, buildCloseNpcTalkPacket());
      Q.lastDialogueActionAt = now;
      return { handled: true, action: 'close_reward_timeout', closed: true };
    }
    return { handled: true, action: 'wait_reward', closed: false };
  }

  if (Q.dialogueStepCount >= 8) {
    if (ui.continueBtn && clickPlacedUiControl(poe2Api, ui.continueBtn.el)) {
      Q.lastDialogueActionAt = now;
      Q.dialogueStepCount = 0;
      return { handled: true, action: 'close_max_steps', closed: true };
    }
    if (Q.settings.useDialoguePacketFallback !== false) {
      sendPacketSafe(poe2Api, buildCloseNpcTalkPacket());
      Q.lastDialogueActionAt = now;
      Q.dialogueStepCount = 0;
      return { handled: true, action: 'close_pkt_max_steps', closed: true };
    }
  }

  const ranked = rankDialogueOptions(ui.options, step, {
    choices: Q.settings.choices,
    useTurnIn: Boolean(opts && opts.useTurnIn),
    allowIdentify: Boolean(opts && opts.allowIdentify),
  });

  if (ranked.length > 0) {
    const best = ranked[0];
    if (clickPlacedUiControl(poe2Api, best.el)) {
      Q.lastDialogueActionAt = now;
      Q.dialogueStepCount += 1;
      qLog(`Clicked NPC option: ${best.label}`);
      return { handled: true, action: 'click_option', closed: false };
    }
    if (
      Q.settings.useDialoguePacketFallback !== false &&
      (best.verifiedIndex === true || (Boolean(opts && opts.uiOverride) && best.verifiedIndex !== false))
    ) {
      const pkt = buildChooseNpcTalkPacket(best.index);
      if (pkt && sendPacketSafe(poe2Api, pkt)) {
        Q.lastDialogueActionAt = now;
        Q.dialogueStepCount += 1;
        qLog(`Sent ChooseTalk(${best.index}): ${best.label}`);
        return { handled: true, action: 'packet_option', closed: false };
      }
    }
  }

  const isVoicedContinue = ui.isVoicedTalk === true || Boolean(ui.continueBtn && _RX_H1.test(ui.continueBtn.label));
  if (ui.continueBtn && clickPlacedUiControl(poe2Api, ui.continueBtn.el)) {
    Q.lastDialogueActionAt = now;
    const isClose = !isVoicedContinue;
    if (isClose) Q.dialogueStepCount = 0;
    return { handled: true, action: isClose ? 'click_goodbye' : 'click_continue', closed: isClose };
  }
  if (Q.settings.useDialoguePacketFallback !== false) {
    if (sendPacketSafe(poe2Api, buildCloseNpcTalkPacket())) {
      Q.lastDialogueActionAt = now;
      const isClose = !isVoicedContinue;
      if (isClose) Q.dialogueStepCount = 0;
      return { handled: true, action: isClose ? 'packet_close' : 'packet_continue', closed: isClose };
    }
  }
  return { handled: true, action: 'wait_dialogue', closed: false };
}

export function hasNpcQuestMarker(poe2Api, entity, questMarkers = []) {
  if (!entity) return false;
  if (entity.hasQuestComponent === true || entity.hasQuestMarker === true) return true;

  if (Array.isArray(questMarkers)) {
    for (let i = 0; i < questMarkers.length; i++) {
      const m = questMarkers[i];
      if (!m || m.hasQuestComponent !== true) continue;
      if (m.address && entity.address && m.address === entity.address) return true;
      if (m.entityId && entity.id && m.entityId === entity.id) return true;
      if (gridDist(m.gridX, m.gridY, entity.gridX, entity.gridY) <= 10) return true;
    }
  }

  if (poe2Api && isUserPtr(entity.address) && isInGameMemorySafe(poe2Api)) {
    const npcComp = resolveComponent(poe2Api, entity.address, 'NPC');
    if (isUserPtr(npcComp)) {
      const qPtr = r64(poe2Api, npcComp + NPC_QUEST_FLAG_OFFSET);
      if (isUserPtr(qPtr)) return true;
    }
  }
  return false;
}

export function isQuestTargetInteractable(poe2Api, entity) {
  if (!entity || !isValidServerEntityId(entity.id)) return false;
  if (entity.isTargetable === false) return false;
  if (entity.hiddenFromPlayer === true) return false;
  if (entity.meetsQuestState === false) return false;
  if (entity.meetsItemRequirements === false) return false;
  if (entity.isOpened === true || entity.chestIsOpened === true || entity.isOpen === true) return false;
  if (entity.isTransitioned === true) return false;
  if (typeof entity.transitionState === 'number' && entity.transitionState >= 2 && entity.entityType !== 'NPC') {
    return false;
  }

  if (poe2Api && isUserPtr(entity.address) && isInGameMemorySafe(poe2Api)) {
    const tgtComp = resolveComponent(poe2Api, entity.address, 'Targetable');
    if (isUserPtr(tgtComp)) {
      const isTgt = ru8(poe2Api, tgtComp + TARGETABLE_IS_TARGETABLE_OFF);
      const meetsQuest = ru8(poe2Api, tgtComp + TARGETABLE_MEETS_QUEST_OFF);
      const meetsItem = ru8(poe2Api, tgtComp + TARGETABLE_MEETS_ITEM_OFF);
      const hidden = ru8(poe2Api, tgtComp + TARGETABLE_HIDDEN_ALT_OFF);
      if (isTgt === 0 || hidden === 1 || meetsQuest === 0 || meetsItem === 0) return false;
    }
    const chestComp = resolveComponent(poe2Api, entity.address, 'Chest');
    if (isUserPtr(chestComp)) {
      const opened = ru8(poe2Api, chestComp + CHEST_IS_OPENED_OFFSET);
      if (opened === 1) return false;
    }
  }
  return true;
}

export function pickCampaignCombatSkill(player, skillsOverride = null) {
  let skills = Array.isArray(skillsOverride) ? skillsOverride : null;
  if (!skills) {
    try {
      const active = getActiveSkills();
      if (Array.isArray(active) && active.length > 0) skills = active;
    } catch (_) {
      skills = null;
    }
  }
  if ((!skills || skills.length === 0) && player) {
    if (Array.isArray(player.activeSkills) && player.activeSkills.length > 0) {
      skills = player.activeSkills;
    } else if (Array.isArray(player.skills) && player.skills.length > 0) {
      skills = player.skills;
    }
  }
  if (!Array.isArray(skills) || skills.length === 0) return null;

  let needsAdapt = false;
  for (let i = 0; i < skills.length; i++) {
    const s = skills[i];
    if (s && (!Array.isArray(s.packetBytes) || s.packetBytes.length < 4)) {
      needsAdapt = true;
      break;
    }
  }
  if (needsAdapt) {
    skills = adaptNativeSkills(skills);
  }

  let flagCount = 0;
  let anyFlagTrue = false;
  for (let i = 0; i < skills.length; i++) {
    const s = skills[i];
    if (!s || (s.canUse === undefined && s.isReady === undefined)) continue;
    flagCount++;
    if (s.canUse === true || s.isReady === true || s.isDisabled === true || s.isBlocked === true) {
      anyFlagTrue = true;
      break;
    }
  }
  const ignoreUnpopulatedFlags = flagCount >= 2 && !anyFlagTrue;

  let best = null;
  let bestScore = -Infinity;
  for (let i = 0; i < skills.length; i++) {
    const sk = skills[i];
    if (!sk || !Array.isArray(sk.packetBytes) || sk.packetBytes.length < 4) continue;
    if (sk.isDisabled === true || sk.isOnCooldown === true) continue;
    if (!ignoreUnpopulatedFlags && sk.canUse === false) continue;
    const name = String(sk.resolvedName || sk.skillName || sk.name || '');
    if (name && NON_OFFENSIVE_SKILL_RX.test(name)) continue;
    if (sk.packetBytes[0] === 0x20 && sk.packetBytes[2] === 0xc2 && sk.packetBytes[3] === 0x66) continue;
    if (sk.packetBytes[0] === 0x80 && sk.packetBytes[1] === 0x00 && sk.packetBytes[2] === 0x00) continue;

    const isBasic = _RX_H4.test(name) || Number(sk.typeId) === 0xb188;
    const levelBoost = Math.min(20, Number(sk.skillLevel) || 0);
    const score = (isBasic ? 10 : 50) + levelBoost;
    if (score > bestScore) {
      bestScore = score;
      best = sk;
    }
  }
  return best;
}

export function castCampaignAttack(poe2Api, player, target, dist, now = Date.now(), skillsOverride = null) {
  if (!poe2Api || !target || !isValidServerEntityId(target.id)) return false;
  if (now - Q.lastCombatCastAt < 180) return false;
  Q.lastCombatCastAt = now;

  let fired;
  let noFireReason = '';
  try {
    channelArbiterTick();
    fired = Boolean(executeRotationOnTarget(target, dist));
    if (!fired && typeof lastNoFireReason === 'function') {
      noFireReason = String(lastNoFireReason() || '');
    }
  } catch (_) {
    fired = false;
  }
  if (fired) return true;

  const isHardBusy =
    noFireReason === 'loading' ||
    noFireReason === 'channeling' ||
    noFireReason === 'action-busy' ||
    noFireReason === 'stall-wake' ||
    noFireReason === 'cast-slot-busy' ||
    noFireReason === 'target-invuln' ||
    noFireReason === 'on-cooldown' ||
    noFireReason === 'interval-wait' ||
    _RX_H5.test(noFireReason) ||
    (noFireReason === 'gated' && Boolean(POE2Cache.getLocalPlayer && POE2Cache.getLocalPlayer()));
  if (isHardBusy) {
    return false;
  }
  if (Q.settings.autoFallbackAttack === false) return false;
  const skill = pickCampaignCombatSkill(player, skillsOverride);
  if (!skill) return false;
  const weaponIdx = Number(skill.weaponSet) === 2 ? 1 : 0;
  const pkt = buildTargetPacket(skill.packetBytes, target.id, target.gridX, target.gridY, weaponIdx);
  if (!pkt) return false;
  return sendPacketSafe(poe2Api, pkt);
}

const _haystackMemo = new Map();

function entityHaystack(e) {
  const p = e.path || '';
  const bp = e.baseEntityPath || '';
  const n = e.name || '';
  const r = e.renderName || '';
  if (typeof n !== 'string' || typeof r !== 'string' || (p && p !== n) || (bp && bp !== n)) {
    return `${p} ${bp} ${n} ${r}`;
  }
  const shape = (p ? 1 : 0) | (bp ? 2 : 0);
  let inner = _haystackMemo.get(n);
  if (inner === undefined) {
    if (_haystackMemo.size >= 4096) _haystackMemo.clear();
    inner = new Map();
    _haystackMemo.set(n, inner);
  }
  const key = shape === 0 ? r : shape + '\x1f' + r;
  let hay = inner.get(key);
  if (hay === undefined) {
    hay = `${p} ${bp} ${n} ${r}`;
    if (inner.size >= 64) inner.clear();
    inner.set(key, hay);
  }
  return hay;
}

export function findStepNpc(poe2Api, entities, player, step, questMarkers = [], useTurnIn = false) {
  if (!Array.isArray(entities) || !player || !step) return null;
  const rx = useTurnIn && step.turnInNpcRx ? step.turnInNpcRx : step.npcRx;
  let best = null;
  let bestScore = -Infinity;

  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!e || !isValidServerEntityId(e.id)) continue;
    const isNpcLike =
      e.entityType === 'NPC' ||
      _RX_H6.test(String(e.path || e.name || '')) ||
      _RX_H7.test(String(e.path || e.name || ''));
    if (!isNpcLike) continue;
    if (e.isHostile === true && !_RX_H7.test(String(e.path || e.name || ''))) continue;
    if (!isQuestTargetInteractable(poe2Api, e)) continue;

    const hay = entityHaystack(e);
    const matchesRx = Boolean(rx && rx.test(hay));
    const hasMarker = hasNpcQuestMarker(poe2Api, e, questMarkers);
    if (!matchesRx && !hasMarker) continue;

    const d = gridDist(player.gridX, player.gridY, e.gridX, e.gridY);
    const score = (matchesRx ? 200 : 0) + (hasMarker ? 150 : 0) - d * 0.25;
    if (score > bestScore) {
      bestScore = score;
      best = { entity: e, dist: d, hasMarker, matchesRx };
    }
  }
  return best;
}

export function findStepQuestObject(poe2Api, entities, player, step) {
  if (!Array.isArray(entities) || !player || !step || !step.objectRx) return null;
  let best = null;
  let bestDist = Infinity;

  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!e || !isValidServerEntityId(e.id)) continue;
    if (Q.interactedObjectIds.has(e.id)) continue;
    if (e.entityType === 'Monster' || e.entityType === 'Player' || e.entityType === 'WorldItem') continue;
    const hay = entityHaystack(e);
    if (!step.objectRx.test(hay)) continue;
    if (!isQuestTargetInteractable(poe2Api, e)) continue;
    const d = gridDist(player.gridX, player.gridY, e.gridX, e.gridY);
    if (d < bestDist) {
      bestDist = d;
      best = { entity: e, dist: d };
    }
  }
  return best;
}

export function findStepBoss(entities, player, step) {
  if (!Array.isArray(entities) || !player || !step) return null;
  const rx = step.bossRx;
  let best = null;
  let bestScore = -Infinity;

  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!e || !isValidServerEntityId(e.id)) continue;
    if (e.entityType !== 'Monster') continue;
    if (e.isAlive === false || e.isDead === true) continue;
    if (typeof e.healthCurrent === 'number' && e.healthCurrent <= 0) continue;
    if (e.isHostile === false) continue;
    if (isPassiveBoneWallEntity(e) || isEncounterDaemonEntity(e)) continue;

    const hay = entityHaystack(e);
    const matchesRx = Boolean(rx && rx.test(hay));
    const isUnique = Number(e.rarity) === 3;
    if (rx ? !matchesRx : !isUnique) continue;

    const d = gridDist(player.gridX, player.gridY, e.gridX, e.gridY);
    const score = (matchesRx ? 500 : 100) + (isUnique ? 100 : 0) - d * 0.5;
    if (score > bestScore) {
      bestScore = score;
      best = { entity: e, dist: d, matchesRx };
    }
  }
  return best;
}

export function findGroundQuestItem(entities, player, step = null, poe2Api = null) {
  if (!Array.isArray(entities) || !player) return null;
  const rawApi = poe2Api || POE2Cache.getRawPOE2?.() || null;
  let best = null;
  let bestDist = Infinity;

  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!e || !isValidServerEntityId(e.id)) continue;
    const isGround =
      e.entityType === 'Item' ||
      e.entityType === 'WorldItem' ||
      entityHasWorldItem(e) ||
      _RX_H8.test(String(e.name || e.path || ''));
    if (!isGround) continue;
    let itemPath = String(e.worldItemName || e.itemPath || e.metadataPath || e.path || '');
    let itemName = String(
      e.worldItemDisplayName || e.worldItemBaseName || e.itemName || e.baseName || e.renderName || e.name || ''
    );
    if (!itemPath && rawApi && isUserPtr(e.address)) {
      const meta = readWorldItemMetadata(rawApi, e);
      if (meta) {
        if (meta.path) itemPath = meta.path;
        if (meta.baseName) itemName = meta.baseName;
      }
    }
    const isQuest =
      _RX_H9.test(itemPath) ||
      Boolean(matchQuestItemCatalog({ itemPath, baseName: itemName })) ||
      Boolean(step && step.itemRx && (step.itemRx.test(itemPath) || step.itemRx.test(itemName)));
    if (!isQuest) continue;

    const d = gridDist(player.gridX, player.gridY, e.gridX, e.gridY);
    if (d < bestDist) {
      bestDist = d;
      best = { entity: e, dist: d, label: itemName || 'Quest Item' };
    }
  }
  return best;
}

export function tryConsumeQuestItem(poe2Api, item, hostilesNear, now = Date.now()) {
  if (!poe2Api || !item || !item.consumable || !item.itemId) return false;
  if (hostilesNear) return false;
  if (now - Q.lastUseItemAt < 1200) return false;
  if (isVendorOrStashOpen(poe2Api)) return false;

  const pkt = buildUseInventoryItemPacket(item.invId || 1, item.itemId);
  if (!pkt) return false;
  if (sendPacketSafe(poe2Api, pkt)) {
    Q.lastUseItemAt = now;
    Q.itemsConsumedSession += 1;
    qLog(`Consumed permanent quest item: ${item.name} (id=${item.itemId})`);
    return true;
  }
  return false;
}

function _computeUnreservedPoolMax(rawMax, flatRes, pctRes, pctIsBasisPoints = false) {
  if (!(rawMax > 0)) return 0;
  const flat = Math.max(0, Number(flatRes) || 0);
  const rawPct = Math.max(0, Number(pctRes) || 0);
  const frac = pctIsBasisPoints || rawPct > 100 ? Math.min(1, rawPct / 10000) : Math.min(1, rawPct / 100);
  const pctAmt = frac > 0 ? Math.ceil(rawMax * frac) : 0;
  return Math.max(1, rawMax - flat - pctAmt);
}

function _hasLowFlaskChargesForWell(poe2Api) {
  if (!poe2Api || typeof poe2Api.getFlaskInventory !== 'function') return false;
  try {
    const flasks = poe2Api.getFlaskInventory();
    const items = flasks && Array.isArray(flasks.items) ? flasks.items : [];
    for (let i = 0; i < items.length; i++) {
      const f = items[i];
      if (!f) continue;
      let cur = Number(f.chargesCurrent ?? f.currentCharges);
      let max = Number(f.chargesMax ?? f.maxCharges);
      if ((!Number.isFinite(cur) || !Number.isFinite(max) || max <= 0) && isUserPtr(f.itemAddress)) {
        const ch = readFlaskCharges(poe2Api, f.itemAddress);
        if (ch && ch.max > 0) {
          cur = ch.current;
          max = ch.max;
        }
      }
      if (Number.isFinite(cur) && Number.isFinite(max) && max > 0 && cur / max < 0.6) {
        return true;
      }
    }
  } catch (_) {
    return false;
  }
  return false;
}

function _readLiveReservationsSafe(poe2Api, player) {
  if (!poe2Api || !isUserPtr(player?.address) || !isInGameMemorySafe(poe2Api)) return null;
  try {
    return readLifeReservations(poe2Api, player.address);
  } catch (_) {
    return null;
  }
}

export function needsTownHealWell(player, poe2Api, now = Date.now()) {
  if (!player) return false;

  const lastWellAt = Number(POE2Cache?.lastHealingWellUsedAt) || 0;
  const lastWellArea = String(POE2Cache?.lastHealingWellAreaId || '');
  const curAreaId = String(POE2Cache?.getAreaInfo?.()?.areaId || '');
  if (
    lastWellAt > 0 &&
    now >= lastWellAt &&
    now - lastWellAt < 45000 &&
    (!curAreaId || !lastWellArea || lastWellArea === curAreaId)
  ) {
    return false;
  }

  const liveRes = _readLiveReservationsSafe(poe2Api, player);
  const hpCur = Number(player.healthCurrent ?? player.hp ?? 0);
  const hpMaxRaw = Number(player.healthMax ?? player.maxHp ?? 0);
  const hpResFlat =
    liveRes && liveRes.healthReservedFlat > 0
      ? liveRes.healthReservedFlat
      : Number(player.healthReserved ?? player.lifeReserved ?? player.reservedLife ?? 0) || 0;
  const hpResPctMem = liveRes && liveRes.healthReservedPct > 0 ? liveRes.healthReservedPct : 0;
  const hpResPct =
    hpResPctMem > 0 ? hpResPctMem : Number(player.healthReservedPercent ?? player.lifeReservedPercent ?? 0) || 0;
  const hpMax = _computeUnreservedPoolMax(hpMaxRaw, hpResFlat, hpResPct, hpResPctMem > 0);
  if (hpMaxRaw > 1 && hpCur > 0 && hpMax > 1 && hpCur / hpMax < 0.85) return true;

  const mpCur = Number(player.manaCurrent ?? player.mana ?? 0);
  const mpMaxRaw = Number(player.manaMax ?? player.maxMana ?? 0);
  const mpResFlat =
    liveRes && liveRes.manaReservedFlat > 0
      ? liveRes.manaReservedFlat
      : Number(player.manaReserved ?? player.manaReservedFlat ?? player.reservedMana ?? 0) || 0;
  const mpResPctMem = liveRes && liveRes.manaReservedPct > 0 ? liveRes.manaReservedPct : 0;
  const mpResPct = mpResPctMem > 0 ? mpResPctMem : Number(player.manaReservedPercent ?? 0) || 0;
  const mpMax = _computeUnreservedPoolMax(mpMaxRaw, mpResFlat, mpResPct, mpResPctMem > 0);
  if (mpMaxRaw > 1 && mpMax > 5 && mpCur / mpMax < 0.8) return true;

  return _hasLowFlaskChargesForWell(poe2Api);
}

export function findTownHealingWell(entities, player) {
  if (!Array.isArray(entities) || !player) return null;
  let best = null;
  let bestDist = Infinity;
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!e || !isValidServerEntityId(e.id) || e.isTargetable === false) continue;
    if (!HEALING_WELL_RX.test(entityHaystack(e))) continue;
    const d = gridDist(player.gridX, player.gridY, e.gridX, e.gridY);
    if (d < bestDist) {
      bestDist = d;
      best = { entity: e, dist: d };
    }
  }
  return best;
}

export function findOpportunisticAnchor(entities, player, areaId) {
  if (!Array.isArray(entities) || !player || !areaId) return null;

  if (Q.settings.autoActivateWaypoints !== false && !isNonMapArea(areaId) && !Q.unlockedWaypoints.has(areaId)) {
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      if (!e || !isValidServerEntityId(e.id) || e.isTargetable === false) continue;
      if (!WAYPOINT_RX.test(entityHaystack(e))) continue;
      const d = gridDist(player.gridX, player.gridY, e.gridX, e.gridY);
      if (d <= 65) return { kind: 'waypoint', entity: e, dist: d };
    }
  }

  if (Q.settings.autoActivateCheckpoints !== false) {
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      if (!e || !isValidServerEntityId(e.id) || e.isTargetable === false) continue;
      if (!CHECKPOINT_RX.test(entityHaystack(e))) continue;
      const d = gridDist(player.gridX, player.gridY, e.gridX, e.gridY);
      if (d > 36) continue;
      const cpKey = `${areaId}:${e.id}`;
      if (Q.activatedCheckpoints.has(cpKey)) continue;
      return { kind: 'checkpoint', key: cpKey, entity: e, dist: d };
    }
  }
  return null;
}

export function sendQuestInteract(poe2Api, entity, now = Date.now(), minGapMs = 420) {
  if (!poe2Api || !entity || !isValidServerEntityId(entity.id)) return false;
  if (now - Q.lastInteractAt < minGapMs) return false;
  const pkt = buildInteractPacket(entity.id, entity.gridX, entity.gridY);
  if (!pkt) return false;
  if (sendPacketSafe(poe2Api, pkt)) {
    Q.lastInteractAt = now;
    return true;
  }
  return false;
}

export function sendCheckpointQuickTravel(poe2Api, nodeNumber, now = Date.now(), minGapMs = 1800) {
  if (!poe2Api || Q.settings.useCheckpointQuickTravel === false) return false;
  const last = Number(Q.lastCheckpointTravelAt) || 0;
  if (now >= last && now - last < minGapMs) return false;
  const pkt = buildCheckpointTravelPacket(nodeNumber);
  if (!pkt) return false;
  if (sendPacketSafe(poe2Api, pkt)) {
    Q.lastCheckpointTravelAt = now;
    qLog(`Sent Checkpoint Quick Travel -> node ${nodeNumber}`);
    return true;
  }
  return false;
}
