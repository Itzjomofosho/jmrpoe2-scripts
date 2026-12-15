import { readQuestFlagBitset } from '../core/offsets.js';
import { registerDeadlineShift, shiftTime } from '../core/session/clock.js';
import { getTrackedQuests } from '../ui_tree.js';
import { planWorldRoute } from '../core/world_navigator.js';
import { collectLiveQuestBlockers } from '../core/pathfinder.js';
import { readInventoryCached, INV } from '../inventory.js';
import { isNonMapArea } from '../generated/world_areas_db.js';
import {
  CAMPAIGN_STEPS,
  CAMPAIGN_STEP_BY_ID,
  TURNIN_STEP_BY_ID,
  TURNIN_STEPS,
  areaRank,
  arePhaseVariantAreas,
  stepRouteInfo,
  REWARD_KIND,
  STEP_KIND,
  matchQuestItemCatalog,
} from './catalog.js';
import {
  Q,
  markStepCompleted,
  persistQuestProgress,
  qLog,
  registerQuestResetHook,
  uncreditStep,
  logQuestDecision,
  noteTitanSealInstance,
} from './state.js';
import { STEP_KILL_FLAG_ROWS } from '../generated/quest_flags.js';
import { selectCursorStep, reconcileSavedOrdinal } from './cursor.js';
import { STEP_PROOF_ROWS } from './data/step_proofs.js';
import { anyQuestWorksIn, useExtractedQuestStates } from './quest_now.js';
import { areaDeathCount, putOffStepIndices, evaluateGrindAdvice } from './grind.js';
import { TOWN_TURNIN_MILESTONES } from './data/turnin_milestones.js';
import { getCampaignRoute } from './data/campaign_route.js';
import {
  isTurnInMilestoneDue,
  isTurnInMilestoneSuperseded,
  pickGrindArea,
  zigguratGatewayDirection,
  hasLiveTitanSealSwitch,
  titanSealCount,
} from './objectives.js';

const _RX_H0 = /GrimTangleRootsBlocking/i;
const _RX_H1 = /GraveyardArenaDoorBlocker/i;

const FLAG_REFRESH_INTERVAL_MS = 1200;
export const A2_PERENNIAL_KING_SLAIN_FLAG_ROW = 3725;

export function isStepEnabledBySettings(step, settings = Q.settings) {
  if (!step) return false;
  const cfg = settings || Q.settings || {};
  const mode = String(cfg.mode || 'full_rewards');

  if (mode === 'rewards_sweep') {
    if (step.stepKind === STEP_KIND.COMPLETE) return false;
    if (!step.optional) return false;
  }

  if (!step.optional) return true;

  switch (step.rewardKind) {
    case REWARD_KIND.PASSIVE:
      return cfg.includePassives !== false;
    case REWARD_KIND.SPIRIT:
      return cfg.includeSpirit !== false;
    case REWARD_KIND.RES:
      return cfg.includeResistances !== false;
    case REWARD_KIND.LIFE:
      return cfg.includeLife !== false;
    case REWARD_KIND.BUFF:
      return cfg.includePermanentBuffs !== false;
    case REWARD_KIND.TRIAL:
      return cfg.includeTrials !== false;
    case REWARD_KIND.BENCH:
      return cfg.includeBenches !== false;
    default:
      return true;
  }
}

export function scanHeldQuestItems(invOverride = null) {
  const inv = invOverride || readInventoryCached(INV.MAIN);
  if (!inv || !Array.isArray(inv.items)) {
    if (!Array.isArray(Q.heldQuestItems) || Q.heldQuestItems.length !== 0) Q.heldQuestItems = [];
    return Q.heldQuestItems;
  }
  let found = null;
  for (let i = 0; i < inv.items.length; i++) {
    const it = inv.items[i];
    if (!it) continue;
    const spec = matchQuestItemCatalog(it);
    if (!spec) continue;
    const itemId = Number(it.handle ?? it.itemSlotHandle ?? it.id ?? 0);
    if (found === null) found = [];
    found.push({
      id: spec.id,
      name: String(it.baseName || it.base || spec.id),
      path: String(it.itemPath || it.path || ''),
      consumable: Boolean(spec.consumable),
      deliverToStep: String(spec.deliverToStep || ''),
      itemId: Number.isInteger(itemId) && itemId > 0 ? itemId : 0,
      invId: Number(inv.rawInventoryId || inv.invId || INV.MAIN),
      slotX: Number(it.slotX ?? it.x ?? 0),
      slotY: Number(it.slotY ?? it.y ?? 0),
    });
  }
  const prev = Q.heldQuestItems;
  if (found === null) {
    if (!Array.isArray(prev) || prev.length !== 0) Q.heldQuestItems = [];
    return Q.heldQuestItems;
  }
  if (sameHeldQuestItems(prev, found)) return prev;
  Q.heldQuestItems = found;
  return found;
}

function sameHeldQuestItems(a, b) {
  if (!Array.isArray(a) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (
      !x ||
      x.id !== y.id ||
      x.name !== y.name ||
      x.path !== y.path ||
      x.consumable !== y.consumable ||
      x.deliverToStep !== y.deliverToStep ||
      x.itemId !== y.itemId ||
      x.invId !== y.invId ||
      x.slotX !== y.slotX ||
      x.slotY !== y.slotY
    ) {
      return false;
    }
  }
  return true;
}

export function countHeldItemsMatching(rx, heldItems = Q.heldQuestItems) {
  if (!rx || !Array.isArray(heldItems)) return 0;
  let count = 0;
  for (let i = 0; i < heldItems.length; i++) {
    const it = heldItems[i];
    if (rx.test(it.path) || rx.test(it.name) || rx.test(it.id)) {
      count += 1;
    }
  }
  return count;
}

export function hasAllFlagRows(bs, rows) {
  if (!bs || typeof bs.hasRow !== 'function' || !Array.isArray(rows) || rows.length === 0) return false;
  for (let i = 0; i < rows.length; i++) {
    if (!bs.hasRow(rows[i])) return false;
  }
  return true;
}

let _lastLiveFlagBitset = null;
const UNCREDIT_GRACE_MS = 20000;
const LOCAL_KILL_REASONS = /^(boss-killed|boss-and-item)$/;
const _uncreditedOnce = new Set();
const EMPTY_ROWS = Object.freeze([]);
const _killRowsCache = new Map();

export function stepKillFlagRows(step) {
  if (!step) return EMPTY_ROWS;
  const cached = _killRowsCache.get(step.id);
  if (cached) return cached;
  const gen = Object.prototype.hasOwnProperty.call(STEP_KILL_FLAG_ROWS, step.id) ? STEP_KILL_FLAG_ROWS[step.id] : null;
  const extra = Object.prototype.hasOwnProperty.call(STEP_PROOF_ROWS, step.id) ? STEP_PROOF_ROWS[step.id] : null;
  const rows = gen ? gen.slice() : [];
  if (extra) for (let i = 0; i < extra.length; i++) if (rows.indexOf(extra[i]) < 0) rows.push(extra[i]);
  const out = rows.length > 0 ? Object.freeze(rows) : EMPTY_ROWS;
  _killRowsCache.set(step.id, out);
  return out;
}

export function killCompletesStep(step) {
  return Boolean(
    step &&
    step.stepKind === STEP_KIND.KILL_BOSS &&
    !step.npcRx &&
    !step.itemRx &&
    !step.postCompleteAreaId &&
    step.killNotCompletion !== true
  );
}

export function stepKillFlagVerdict(step) {
  const rows = stepKillFlagRows(step);
  if (rows.length === 0 || Q.questFlagStatus !== 'live' || !_lastLiveFlagBitset) return null;
  return _lastLiveFlagBitset.hasAnyRow(rows);
}

export function stepFlagVerdict(step) {
  if (!step || Q.questFlagStatus !== 'live' || !_lastLiveFlagBitset) return null;
  const anyRows = Array.isArray(step.flagRows) && step.flagRows.length > 0;
  const allRows = Array.isArray(step.flagRowsAll) && step.flagRowsAll.length > 0;
  if (!anyRows && !allRows) return null;
  return (
    (anyRows && _lastLiveFlagBitset.hasAnyRow(step.flagRows)) ||
    (allRows && hasAllFlagRows(_lastLiveFlagBitset, step.flagRowsAll))
  );
}

export function syncStepsFromQuestFlags(poe2Api, now = Date.now(), force = false) {
  if (!force && now - Q.lastFlagReadAt < FLAG_REFRESH_INTERVAL_MS) {
    return { status: Q.questFlagStatus, newlyCompleted: 0 };
  }
  Q.lastFlagReadAt = now;
  const bs = readQuestFlagBitset(poe2Api);
  if (bs.drifted) {
    Q.questFlagA2KingSlain = -1;
    Q.questFlagStatus = 'drifted';
    Q.questFlagChunkCount = 0;
    return { status: 'drifted', newlyCompleted: 0 };
  }
  if (!bs.valid) {
    Q.questFlagA2KingSlain = -1;
    Q.questFlagStatus = 'unavailable';
    Q.questFlagChunkCount = 0;
    return { status: 'unavailable', newlyCompleted: 0 };
  }
  Q.questFlagStatus = 'live';
  Q.questFlagChunkCount = bs.chunkCount;
  _lastLiveFlagBitset = bs;
  Q.questFlagA2KingSlain = bs.hasRow(A2_PERENNIAL_KING_SLAIN_FLAG_ROW) ? 1 : 0;

  let newlyCompleted = 0;
  for (let i = 0; i < CAMPAIGN_STEPS.length; i++) {
    const step = CAMPAIGN_STEPS[i];
    if (Q.completedStepIds.has(step.id)) continue;
    const anyRows = Array.isArray(step.flagRows) && step.flagRows.length > 0;
    const allRows = Array.isArray(step.flagRowsAll) && step.flagRowsAll.length > 0;
    if (!anyRows && !allRows) continue;
    const done = (anyRows && bs.hasAnyRow(step.flagRows)) || (allRows && hasAllFlagRows(bs, step.flagRowsAll));
    if (done && markStepCompleted(step.id, 'QuestFlags-live')) {
      newlyCompleted += 1;
    }
  }
  newlyCompleted += applyKillFlagEvidence(bs, now);
  return { status: 'live', newlyCompleted };
}

function applyKillFlagEvidence(bs, now) {
  let newly = 0;
  let creditedKills = false;
  for (let i = 0; i < CAMPAIGN_STEPS.length; i++) {
    const step = CAMPAIGN_STEPS[i];
    const rows = stepKillFlagRows(step);
    if (rows.length === 0 || !bs.hasAnyRow(rows)) continue;
    if (!Q.killedBossKeys.has(step.id)) {
      Q.killedBossKeys.add(step.id);
      creditedKills = true;
    }
    if (killCompletesStep(step) && !Q.completedStepIds.has(step.id) && markStepCompleted(step.id, 'QuestFlags-kill')) {
      newly += 1;
    }
  }
  if (creditedKills) persistQuestProgress();
  const ord = Number(Q.cursorOrdinal);
  for (let k = 0; k < 2; k++) {
    const step = ord - k >= 0 ? CAMPAIGN_STEPS[ord - k] : null;
    if (!step || _uncreditedOnce.has(step.id) || !Q.completedStepIds.has(step.id)) continue;
    const rec = Q.completedReasons.get(step.id);
    if (!rec || !LOCAL_KILL_REASONS.test(rec.reason) || now - rec.at < UNCREDIT_GRACE_MS) continue;
    const rows = stepKillFlagRows(step);
    if (rows.length === 0 || bs.hasAnyRow(rows)) continue;
    _uncreditedOnce.add(step.id);
    if (uncreditStep(step.id, 'kill flag unset on server')) {
      logQuestDecision(now, 'step-uncredited', { step: step.id, reason: rec.reason });
    }
  }
  return newly;
}

const HUD_QUEST_REFRESH_MS = 2000;
let _lastHudQuestsAt = 0;
let _lastHudQuestsApi = null;

registerQuestResetHook(() => {
  _lastHudQuestsAt = 0;
  _lastHudQuestsApi = null;
  _lastLiveFlagBitset = null;
  _uncreditedOnce.clear();
  resetTurnInTimers();
});

export function refreshHudQuests(poe2Api, now = Date.now(), force = false) {
  if (
    !force &&
    _lastHudQuestsApi === poe2Api &&
    _lastHudQuestsAt > 0 &&
    now >= _lastHudQuestsAt &&
    now - _lastHudQuestsAt < HUD_QUEST_REFRESH_MS
  ) {
    return Q.hudQuests;
  }
  _lastHudQuestsAt = now;
  _lastHudQuestsApi = poe2Api;
  let list;
  try {
    list = getTrackedQuests(poe2Api);
  } catch (_) {
    list = [];
  }
  if ((!Array.isArray(list) || list.length === 0) && poe2Api && typeof poe2Api.getQuests === 'function') {
    try {
      const raw = poe2Api.getQuests();
      if (Array.isArray(raw)) list = raw;
    } catch (_) {
      list = [];
    }
  }
  Q.hudQuests = Array.isArray(list)
    ? list
        .filter((q) => q && (q.isActive !== false || q.currentObjective))
        .map((q) => ({
          id: String(q.id || ''),
          name: String(q.name || ''),
          currentObjective: String(q.currentObjective || ''),
          isActive: q.isActive !== false,
        }))
    : [];
  return Q.hudQuests;
}

export function recordAreaProgress(areaInfo) {
  if (!areaInfo || !areaInfo.areaId) return;
  const areaId = String(areaInfo.areaId).trim();
  if (!areaId) return;

  let changed = false;
  if (!Q.visitedAreaIds.has(areaId)) {
    Q.visitedAreaIds.add(areaId);
    changed = true;
  }

  if (areaInfo.isTown === true && !Q.unlockedWaypoints.has(areaId)) {
    Q.unlockedWaypoints.add(areaId);
    changed = true;
  }

  const rank = areaRank(areaId);
  if (rank > Q.highestAreaRank) {
    Q.highestAreaRank = rank;
    changed = true;
  }

  if (rank >= 0) {
    for (let i = 0; i < CAMPAIGN_STEPS.length; i++) {
      const step = CAMPAIGN_STEPS[i];
      if (step.optional || step.stepKind === STEP_KIND.COMPLETE) continue;
      if (Q.completedStepIds.has(step.id)) continue;

      if (step.nextAreaId && arePhaseVariantAreas(step.nextAreaId, areaId)) {
        if (step.stepKind === STEP_KIND.ENTER_AREA || step.stepKind === STEP_KIND.CARAVAN_TRAVEL) {
          markStepCompleted(step.id, `entered-${areaId}`);
        } else if (
          step.stepKind === STEP_KIND.TALK_NPC &&
          !(Array.isArray(step.flagRows) && step.flagRows.length > 0) &&
          !(Array.isArray(step.flagRowsAll) && step.flagRowsAll.length > 0) &&
          !step.requiresItemRx
        ) {
          markStepCompleted(step.id, `reached-next-${areaId}`);
        } else if (step.id === 'a1_riverbank_miller' || step.id === 'a2_outskirts_rathbreaker') {
          markStepCompleted(step.id, `reached-${areaId}`);
        }
      }

      if (
        step.stepKind === STEP_KIND.TALK_NPC &&
        step.nextAreaId &&
        !Q.completedStepIds.has(step.id) &&
        !(Array.isArray(step.flagRows) && step.flagRows.length > 0) &&
        !(Array.isArray(step.flagRowsAll) && step.flagRowsAll.length > 0) &&
        !step.requiresItemRx &&
        Number(areaInfo.act) === step.act &&
        areaRank(step.nextAreaId) >= 0 &&
        rank > areaRank(step.nextAreaId)
      ) {
        markStepCompleted(step.id, `passed-${step.nextAreaId}`);
      }

      const stepRank = areaRank(step.areaId);
      const curAct = Number(areaInfo.act) || 0;
      if (curAct > 0 && step.act > 0 && step.act < curAct && stepRank >= 0 && rank > stepRank) {
        markStepCompleted(step.id, `act-${curAct}-surpassed`);
      }
    }
  }

  if (areaId === 'G_Endgame_Town' && !Q.completedStepIds.has('a6_nexus_beast')) {
    for (let i = 0; i < CAMPAIGN_STEPS.length; i++) {
      const step = CAMPAIGN_STEPS[i];
      if (!step.optional && step.stepKind !== STEP_KIND.COMPLETE) {
        markStepCompleted(step.id, 'reached-endgame');
      }
    }
  }

  if (changed) persistQuestProgress();
}

export function isStepCompleted(step, heldItems = Q.heldQuestItems) {
  if (!step) return true;
  if (Q.completedStepIds.has(step.id)) return true;

  if (step.id === 'a1_red_vale_obelisks') {
    const heldRunes = countHeldItemsMatching(/RunedArtifact[123]|Runed Artifact/i, heldItems);
    const heldSpikes = countHeldItemsMatching(/RunedSpikes|TreeOfSoulsSpikes/i, heldItems);
    if (heldRunes >= 3 || heldSpikes >= 1) {
      markStepCompleted(step.id, heldSpikes >= 1 ? 'spikes-held' : '3-runes-held');
      return true;
    }
  }
  if (step.id === 'a1_town_renly_forge') {
    if (countHeldItemsMatching(/RunedSpikes|TreeOfSoulsSpikes/i, heldItems) >= 1) {
      markStepCompleted(step.id, 'spikes-forged');
      return true;
    }
  }
  if (step.id === 'a2_caravan_horn_craft') {
    if (countHeldItemsMatching(/AncientGateKey|Horn of the Vastiri/i, heldItems) >= 1) {
      markStepCompleted(step.id, 'horn-crafted');
      return true;
    }
  }

  if (step.stepKind === STEP_KIND.KILL_BOSS && step.itemRx && !step.postCompleteAreaId) {
    const holdsItem = countHeldItemsMatching(step.itemRx, heldItems) > 0;
    if (Q.killedBossKeys.has(step.id) && holdsItem) {
      markStepCompleted(step.id, 'boss-and-item');
      return true;
    }
    if (
      (step.id === 'a1_cemetery_draven' || step.id === 'a1_cemetery_asinia') &&
      Q.completedStepIds.has('a1_cemetery_lachlann')
    ) {
      markStepCompleted(step.id, 'lachlann-done');
      return true;
    }
    if (step.id === 'a1_cemetery_lachlann' && Q.completedStepIds.has('a1_town_una_use_ring')) {
      markStepCompleted(step.id, 'ring-used');
      return true;
    }
    if (
      (step.id === 'a2_keth_essence' || step.id === 'a2_mastodon_tusks' || step.id === 'a2_valley_titan_grotto') &&
      Q.completedStepIds.has('a2_caravan_horn_craft')
    ) {
      markStepCompleted(step.id, 'horn-done');
      return true;
    }
  }

  if (
    step.id === 'a2_valley_seals' &&
    (Q.visitedAreaIds.has('G2_7') ||
      Q.completedStepIds.has('a2_valley_titan_grotto') ||
      Q.completedStepIds.has('a2_caravan_horn_craft'))
  ) {
    markStepCompleted(step.id, 'titan-grotto-open');
    return true;
  }

  if (step.id === 'a3_matlan_waterways' && Q.visitedAreaIds.has('G3_8')) {
    markStepCompleted(step.id, 'entered-G3_8');
    return true;
  }

  if (
    step.id === 'a3_sanctum_soul_core' &&
    Q.killedBossKeys.has(step.id) &&
    Q.visitedAreaIds.has('G3_2_1') &&
    ((Number(Q.stepProgressCounts[step.id]) || 0) >= 1 || Q.visitedAreaIds.has('G3_2_2')) &&
    countHeldItemsMatching(/VaalSoulGem|Large Soul Core/i, heldItems) === 0
  ) {
    markStepCompleted(step.id, 'canal-unlocked');
    return true;
  }

  return false;
}

export function detectBlockerRemediationStep(currentAreaId, entities, heldItems) {
  if (!currentAreaId || !Array.isArray(entities) || entities.length === 0) return null;
  const blockers = collectLiveQuestBlockers(entities, { ignoreTownNpcs: isNonMapArea({ areaId: currentAreaId }) });
  if (!blockers || blockers.length === 0) return null;

  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!e || e.isOpened === true || e.isTransitioned === true) continue;
    const hay = `${e.path || ''} ${e.name || ''}`;
    if (_RX_H0.test(hay) && currentAreaId === 'G1_6') {
      const rem = CAMPAIGN_STEP_BY_ID.get('a1_grim_tangle_roots');
      if (rem && !Q.completedStepIds.has(rem.id)) return rem;
    }
    if (_RX_H1.test(hay) && currentAreaId === 'G1_7') {
      const keyCount = countHeldItemsMatching(/GraveyardKey|Memorial Key|DravenKey|AsiniaKey/i, heldItems);
      if (keyCount < 2) {
        const draven = CAMPAIGN_STEP_BY_ID.get('a1_cemetery_draven');
        if (draven && !Q.completedStepIds.has(draven.id)) return draven;
        const asinia = CAMPAIGN_STEP_BY_ID.get('a1_cemetery_asinia');
        if (asinia && !Q.completedStepIds.has(asinia.id)) return asinia;
      }
    }
  }
  return null;
}

function findHeldDeliverableStep(heldItems) {
  if (!Array.isArray(heldItems) || heldItems.length === 0) return null;

  if (
    countHeldItemsMatching(/RunedArtifact[123]|Runed Artifact/i, heldItems) >= 3 &&
    !Q.completedStepIds.has('a1_town_renly_forge')
  ) {
    return CAMPAIGN_STEP_BY_ID.get('a1_town_renly_forge') || null;
  }

  if (
    countHeldItemsMatching(/RunedSpikes|TreeOfSoulsSpikes/i, heldItems) >= 1 &&
    !Q.completedStepIds.has('a1_grelwood_release_mentor')
  ) {
    return CAMPAIGN_STEP_BY_ID.get('a1_grelwood_release_mentor') || null;
  }

  for (let i = 0; i < heldItems.length; i++) {
    const it = heldItems[i];
    if (!it.deliverToStep) continue;
    const step = CAMPAIGN_STEP_BY_ID.get(it.deliverToStep);
    if (!step) continue;
    if (Q.completedStepIds.has(step.id) || Q.skippedStepIds.has(step.id)) continue;
    if (!isStepEnabledBySettings(step)) continue;
    if (step.id === 'a1_town_renly_forge' || step.id === 'a1_grelwood_release_mentor') {
      continue;
    }
    if (step.id === 'a1_cemetery_lachlann') {
      const keys = countHeldItemsMatching(/GraveyardKey|Memorial Key|DravenKey|AsiniaKey/i, heldItems);
      if (keys < 2) continue;
    }
    if (step.id === 'a2_caravan_horn_craft') {
      const ruby = countHeldItemsMatching(/EyeOfTheTitan|Flame Ruby/i, heldItems) > 0;
      const tusks = countHeldItemsMatching(/MastodonTusks|Mastodon Tusks/i, heldItems) > 0;
      const water = countHeldItemsMatching(/EssenceOfTheWaterGod|Essence of Water/i, heldItems) > 0;
      if (!ruby || !tusks || !water) continue;
    }
    return step;
  }
  return null;
}

export function resolveStepPhase(step, heldItems = Q.heldQuestItems) {
  if (!step) return { phase: 'IDLE', targetAreaId: '' };

  if (Q.settings.autoConsumeQuestBooks !== false) {
    for (let i = 0; i < heldItems.length; i++) {
      if (heldItems[i].consumable && heldItems[i].itemId > 0) {
        return { phase: 'CONSUME', targetAreaId: '', consumeItem: heldItems[i] };
      }
    }
  }

  if (step.postCompleteAreaId) {
    const hasStepItem = step.itemRx ? countHeldItemsMatching(step.itemRx, heldItems) > 0 : false;
    const bossKilled = Q.killedBossKeys.has(step.id);
    if (hasStepItem || bossKilled) {
      return { phase: 'TURN_IN', targetAreaId: step.postCompleteAreaId };
    }
  }

  return { phase: 'EXECUTE', targetAreaId: step.areaId };
}

const ROUTE_MEMO_MS = 1000;
const _SAME_AREA_ROUTE = Object.freeze({
  ok: true,
  sameArea: true,
  hops: Object.freeze([]),
  nextHop: null,
  reason: 'already_in_target_area',
});
const _routeMemo = { from: '', to: '', wps: null, wpsSize: -1, hashes: null, at: -Infinity, route: null };

export function plannedRouteMemo(from, to, now = Date.now()) {
  const m = _routeMemo;
  const wps = Q.unlockedWaypoints || null;
  const wpsSize = wps && typeof wps.size === 'number' ? wps.size : -1;
  const hashes = Q.learnedAreaHashes || null;
  if (
    m.route &&
    m.from === from &&
    m.to === to &&
    m.wps === wps &&
    m.wpsSize === wpsSize &&
    m.hashes === hashes &&
    now >= m.at &&
    now - m.at < ROUTE_MEMO_MS
  ) {
    return m.route;
  }
  m.route = normalizeWorldRoute(planWorldRoute(from, to, { unlockedWaypoints: wps, customHashes: hashes }));
  m.from = from;
  m.to = to;
  m.wps = wps;
  m.wpsSize = wpsSize;
  m.hashes = hashes;
  m.at = now;
  return m.route;
}

export function resetPlannedRouteMemo() {
  _routeMemo.route = null;
  _routeMemo.wps = null;
  _routeMemo.hashes = null;
}

function normalizeWorldRoute(raw) {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, sameArea: false, hops: [], nextHop: null, reason: 'no_route' };
  }
  const steps = Array.isArray(raw.steps) ? raw.steps : [];
  const hops = [];
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    if (!s) continue;
    const rawKind = String(s.kind || '');
    const kind =
      rawKind === 'caravan_travel' || rawKind === 'caravan'
        ? 'caravan'
        : rawKind === 'boat_travel' || rawKind === 'boat'
          ? 'boat'
          : rawKind === 'waypoint_travel' || rawKind === 'waypoint'
            ? 'waypoint'
            : rawKind === 'town_portal' || rawKind === 'portal'
              ? 'portal'
              : 'transition';
    hops.push({
      kind,
      from: String(s.fromAreaId || s.from || ''),
      to: String(s.toAreaId || s.to || ''),
      stopRow: Number.isInteger(s.stopRow) ? s.stopRow : undefined,
      targetHash16: Number.isInteger(s.targetHash16) ? s.targetHash16 : undefined,
      reason: String(s.reason || ''),
    });
  }
  return {
    ok: Boolean(raw.reachable || raw.ok),
    sameArea: Boolean(raw.done || raw.sameArea),
    hops,
    nextHop: hops.length > 0 ? hops[0] : null,
    reason: String(raw.reason || ''),
  };
}

export function applyPutOff(candidates) {
  if (candidates.length < 2 || !Array.isArray(Q.areaDeaths) || Q.areaDeaths.length === 0) return;
  const putOff = putOffStepIndices(
    candidates,
    CAMPAIGN_STEPS,
    (st) => Boolean(stepRouteInfo(st)?.orderFlexible),
    (st) => areaDeathCount(Q.areaDeaths, st.areaId, Number(Q.playerLevel) || 0)
  );
  if (putOff.size === 0 || putOff.size >= candidates.length) return;
  for (let i = candidates.length - 1; i >= 0; i--) {
    if (putOff.has(candidates[i])) candidates.splice(i, 1);
  }
}

export function liveFlagReader() {
  const bs = _lastLiveFlagBitset;
  if (Q.questFlagStatus !== 'live' || !bs) return null;
  return (row) => Boolean(bs.hasRow(row));
}

const TURNIN_BY_ID = new Map(TOWN_TURNIN_MILESTONES.map((m) => [m.id, m]));
export const TURNIN_MAX_MS = 4 * 60 * 1000;
const _turnInFirstPickAt = new Map();

let _dueStep = null;
const _NO_DUE_HELD = Object.freeze([]);
let _dueHeld = _NO_DUE_HELD;
const _dueCtx = {
  has: null,
  bossKilled(name) {
    for (let i = 0; i < CAMPAIGN_STEPS.length; i++) {
      const st = CAMPAIGN_STEPS[i];
      if (st.bossRx && Q.killedBossKeys.has(st.id) && st.bossRx.test(name)) return true;
    }
    return false;
  },
  areaDone(area) {
    const r = areaRank(area);
    return r >= 0 && Q.highestAreaRank > r;
  },
  heldItems() {
    return _dueStep && _dueStep.triggerItemRx ? countHeldItemsMatching(_dueStep.triggerItemRx, _dueHeld) : 0;
  },
};

export function isTurnInStepDue(step, heldItems = Q.heldQuestItems) {
  const m = step && step.turnInMilestone ? TURNIN_BY_ID.get(step.turnInMilestone) : null;
  if (!m) return false;
  const has = liveFlagReader();
  if (isTurnInMilestoneSuperseded(m, TOWN_TURNIN_MILESTONES, has)) return false;
  _dueStep = step;
  _dueHeld = Array.isArray(heldItems) ? heldItems : _NO_DUE_HELD;
  _dueCtx.has = has;
  const due = isTurnInMilestoneDue(m, _dueCtx);
  _dueStep = null;
  _dueHeld = _NO_DUE_HELD;
  _dueCtx.has = null;
  return due;
}

export function findDueTurnInStep(currentAct, heldItems, now) {
  if (!(currentAct > 0)) return null;
  for (let i = 0; i < TURNIN_STEPS.length; i++) {
    const step = TURNIN_STEPS[i];
    if (step.act !== currentAct) continue;
    if (Q.completedStepIds.has(step.id) || Q.skippedStepIds.has(step.id)) continue;
    if (!isStepEnabledBySettings(step) || !isTurnInStepDue(step, heldItems)) continue;
    const first = _turnInFirstPickAt.get(step.id);
    if (first === undefined) {
      _turnInFirstPickAt.set(step.id, now);
    } else if (now - first > TURNIN_MAX_MS) {
      if (first > 0) {
        logQuestDecision(now, 'turnin-give-up', { step: step.id });
        _turnInFirstPickAt.set(step.id, -1);
      }
      continue;
    }
    return step;
  }
  return null;
}

export function resetTurnInTimers() {
  _turnInFirstPickAt.clear();
}

registerDeadlineShift('quest_planner', (gap) => {
  for (const [id, at] of _turnInFirstPickAt) if (at > 0) _turnInFirstPickAt.set(id, shiftTime(at, gap));
  const g = Q.grind;
  if (g) {
    g.since = shiftTime(g.since, gap);
    g.cooldownUntil = shiftTime(g.cooldownUntil, gap);
  }
});

export const GRIND_MAX_MS = 30 * 60 * 1000;
function selectCampaign2Step(currentAct, currentAreaId, areaInfo, entities, heldItems, now) {
  const tm = findDueTurnInStep(currentAct, heldItems, now);
  if (tm) return tm;
  if (arePhaseVariantAreas(currentAreaId, 'G2_6')) noteTitanSealInstance(Number(areaInfo?.areaHash) || 0);
  if (arePhaseVariantAreas(currentAreaId, 'G2_6') && valleySealsNeeded(entities)) {
    return CAMPAIGN_STEP_BY_ID.get('a2_valley_seals') || null;
  }
  return null;
}

function valleySealsNeeded(entities) {
  if (Q.completedStepIds.has('a2_valley_titan_grotto') || Q.completedStepIds.has('a2_caravan_horn_craft')) return false;
  if (!Q.completedStepIds.has('a2_valley_seals') && !Q.visitedAreaIds.has('G2_7')) return false;
  return titanSealCount(Q.titanSealTypes) < 3 && hasLiveTitanSealSwitch(entities, Q.interactedObjectIds);
}

export const GRIND_COOLDOWN_MS = 20 * 60 * 1000;

export function cancelGrindDetour(now, why) {
  const g = Q.grind;
  if (!g.area) return;
  logQuestDecision(now, 'grind-cancel', { area: g.area, why });
  g.area = '';
  g.untilLevel = 0;
  g.stepId = '';
  g.since = 0;
  g.cooldownUntil = now + GRIND_COOLDOWN_MS;
  persistQuestProgress();
}

export function planGrindDetour(step, phase, currentAreaId, now) {
  const g = Q.grind;
  const lvl = Number(Q.playerLevel) || 0;
  if (g.area) {
    if (phase !== 'EXECUTE' || step.turnInMilestone) return '';
    if (lvl >= g.untilLevel || Q.settings.autoGrind === false) {
      qLog(`Grind done in ${g.area} (level ${lvl}) -> back to ${step.title}`);
      logQuestDecision(now, 'grind-end', { area: g.area, lvl });
      g.area = '';
      g.untilLevel = 0;
      g.stepId = '';
      g.since = 0;
      persistQuestProgress();
      return '';
    }
    if (now - g.since > GRIND_MAX_MS) {
      logQuestDecision(now, 'grind-timeout', { area: g.area, lvl });
      g.area = '';
      g.untilLevel = 0;
      g.stepId = '';
      g.since = 0;
      g.cooldownUntil = now + GRIND_COOLDOWN_MS;
      persistQuestProgress();
      return '';
    }
    return g.area;
  }
  if (Q.settings.autoGrind === false || phase !== 'EXECUTE' || lvl <= 0 || step.turnInMilestone) return '';
  if (now < g.cooldownUntil || Q.bossTargetId) return '';
  if (!step || !step.areaId || isNonMapArea({ areaId: step.areaId })) return '';
  const info = stepRouteInfo(step);
  const targetLevel = info ? Number(info.targetLevel) || 0 : 0;
  if (targetLevel <= 0) return '';
  const deathsHere = areaDeathCount(Q.areaDeaths, step.areaId, lvl);
  const advice = evaluateGrindAdvice({
    playerLevel: lvl,
    targetLevel,
    targetAreaId: step.areaId,
    inTown: false,
    areaDeaths: deathsHere,
    bossDeaths: step.stepKind === STEP_KIND.KILL_BOSS ? deathsHere : 0,
  });
  if (!advice.shouldGrind) return '';
  const area = pickGrindArea(getCampaignRoute(), Q.unlockedWaypoints, Q.visitedAreaIds, targetLevel, step.areaId);
  if (!area) return '';
  g.area = area;
  g.untilLevel = advice.untilLevel;
  g.stepId = step.id;
  g.since = now;
  qLog(`Grind: ${advice.reason} -> farming ${area} until level ${advice.untilLevel}`);
  logQuestDecision(now, 'grind-start', { area, until: advice.untilLevel, reason: advice.reason, from: currentAreaId });
  persistQuestProgress();
  return area;
}

export function isHudTrustedIn(areaId) {
  const bs = _lastLiveFlagBitset;
  if (Q.questFlagStatus !== 'live' || !bs) return true;
  return anyQuestWorksIn(areaId, (row) => Boolean(bs.hasRow(row)));
}

function manualOverrideStep(id) {
  return CAMPAIGN_STEP_BY_ID.get(id) || TURNIN_STEP_BY_ID.get(id) || null;
}

export function computeQuestPlan(poe2Api, areaInfo, entities = [], now = Date.now(), opts = null) {
  Q.lastPlanAt = now;
  const currentAreaId = String(areaInfo?.areaId || '').trim();
  const currentAct = Number(areaInfo?.act) || 0;
  const mode = String(Q.settings.mode || 'full_rewards');
  useExtractedQuestStates(Q.settings.useExtractedQuestStates === true);

  recordAreaProgress(areaInfo);
  syncStepsFromQuestFlags(poe2Api, now, Boolean(opts && opts.forceFlagSync));
  const hudQuests = refreshHudQuests(poe2Api, now, Boolean(opts && opts.forceFlagSync));
  const heldItems = scanHeldQuestItems(opts ? opts.invOverride : null);

  let selected = null;
  let selectedByCursor = false;
  if (Q.manualStepOverrideId) {
    const manual = manualOverrideStep(Q.manualStepOverrideId);
    if (manual && !isStepCompleted(manual, heldItems)) {
      selected = manual;
    } else {
      Q.manualStepOverrideId = '';
    }
  }

  if (!selected) {
    selected = detectBlockerRemediationStep(currentAreaId, entities, heldItems);
  }

  if (!selected) {
    selected = findHeldDeliverableStep(heldItems);
  }

  if (!selected) {
    selected = selectCampaign2Step(currentAct, currentAreaId, areaInfo, entities, heldItems, now);
  }

  if (!selected) {
    const candidates = [];
    let firstMainline = -1;
    for (let i = 0; i < CAMPAIGN_STEPS.length; i++) {
      const step = CAMPAIGN_STEPS[i];
      if (Q.skippedStepIds.has(step.id)) continue;
      if (!isStepEnabledBySettings(step)) continue;
      if (mode !== 'rewards_sweep' && step.optional && currentAct > 1 && step.act > 0 && step.act < currentAct) {
        continue;
      }
      if (isStepCompleted(step, heldItems)) continue;
      if (firstMainline < 0 && !step.optional) firstMainline = i;
      candidates.push(i);
    }

    if (!Q.cursorReconciled) {
      Q.cursorOrdinal = reconcileSavedOrdinal(Q.cursorOrdinal, firstMainline, CAMPAIGN_STEPS.length);
      Q.cursorReconciled = true;
    }
    applyPutOff(candidates);
    if (candidates.length > 0) {
      let hudIdx = -1;
      const hudTrusted = isHudTrustedIn(currentAreaId);
      if (hudQuests.length > 0 && hudTrusted) {
        const hudBlob = hudQuests.map((q) => `${q.name} ${q.currentObjective}`).join(' | ');
        for (let i = 0; i < candidates.length; i++) {
          const cand = CAMPAIGN_STEPS[candidates[i]];
          if (arePhaseVariantAreas(cand.areaId, currentAreaId) && cand.hudQuestRx && cand.hudQuestRx.test(hudBlob)) {
            hudIdx = candidates[i];
            break;
          }
        }
      }
      const pick = selectCursorStep(Q.cursorOrdinal, candidates, CAMPAIGN_STEPS, hudIdx, {
        rewardsSweep: mode === 'rewards_sweep',
      });
      if (pick.index >= 0) {
        if (pick.cursor !== Q.cursorOrdinal) {
          logQuestDecision(now, 'cursor', { from: Q.cursorOrdinal, to: pick.cursor, reason: pick.reason });
          Q.cursorOrdinal = pick.cursor;
          persistQuestProgress();
        }
        selected = CAMPAIGN_STEPS[pick.index];
        selectedByCursor = true;
      }
    }
  }

  if (!selected) {
    Q.activeStepId = '';
    Q.activeStepTitle = 'All selected campaign steps complete';
    Q.activeStepAreaId = '';
    Q.activeRoute = null;
    Q.activeHop = null;
    return {
      step: null,
      phase: 'COMPLETE',
      targetAreaId: '',
      consumeItem: null,
      route: null,
      heldItems,
      hudQuests,
    };
  }

  const phaseInfo = resolveStepPhase(selected, heldItems);
  let phase = phaseInfo.phase;
  let targetAreaId = phaseInfo.targetAreaId || selected.areaId;
  const grindArea = selectedByCursor ? planGrindDetour(selected, phase, currentAreaId, now) : '';
  if (grindArea) {
    phase = 'GRIND';
    targetAreaId = grindArea;
  }
  if (currentAreaId && targetAreaId !== currentAreaId && arePhaseVariantAreas(targetAreaId, currentAreaId)) {
    targetAreaId = currentAreaId;
  }

  let route = null;
  if (currentAreaId && targetAreaId && currentAreaId !== targetAreaId) {
    route = plannedRouteMemo(currentAreaId, targetAreaId, now);
    if (phase === 'GRIND' && !route.ok) {
      cancelGrindDetour(now, 'no-route');
      phase = phaseInfo.phase;
      targetAreaId = phaseInfo.targetAreaId || selected.areaId;
      route = normalizeWorldRoute(
        planWorldRoute(currentAreaId, targetAreaId, {
          unlockedWaypoints: Q.unlockedWaypoints,
          customHashes: Q.learnedAreaHashes,
        })
      );
    }
  } else if (currentAreaId && targetAreaId === currentAreaId) {
    route = _SAME_AREA_ROUTE;
  }

  if (Q.activeStepId !== selected.id) {
    qLog(`Active step -> [${selected.act === 10 ? 'END' : `A${selected.act}`}] ${selected.title}`);
  }

  Q.activeStepId = selected.id;
  Q.activeStepTitle = selected.title;
  Q.activeStepAreaId = targetAreaId;
  Q.activeRoute = route;
  Q.activeHop = route && route.nextHop ? route.nextHop : null;

  return {
    step: selected,
    phase,
    targetAreaId,
    consumeItem: phaseInfo.consumeItem || null,
    route,
    heldItems,
    hudQuests,
    gateway: zigguratGatewayDirection(targetAreaId, liveFlagReader()),
  };
}

export function getCampaignSummary() {
  let enabledTotal = 0;
  let enabledDone = 0;
  let optionalTotal = 0;
  let optionalDone = 0;
  let currentAct = 1;

  for (let i = 0; i < CAMPAIGN_STEPS.length; i++) {
    const step = CAMPAIGN_STEPS[i];
    if (step.stepKind === STEP_KIND.COMPLETE) continue;
    const done = Q.completedStepIds.has(step.id);
    if (step.optional) {
      optionalTotal += 1;
      if (done) optionalDone += 1;
    }
    if (isStepEnabledBySettings(step) && !Q.skippedStepIds.has(step.id)) {
      enabledTotal += 1;
      if (done) enabledDone += 1;
    }
    if (step.id === Q.activeStepId && step.act > 0) {
      currentAct = step.act;
    }
  }

  const pct = enabledTotal > 0 ? Math.min(100, Math.round((enabledDone / enabledTotal) * 100)) : 100;
  return {
    currentAct,
    enabledDone,
    enabledTotal,
    optionalDone,
    optionalTotal,
    pct,
    activeStepId: Q.activeStepId,
    activeStepTitle: Q.activeStepTitle,
    activeStepAreaId: Q.activeStepAreaId,
    flagStatus: Q.questFlagStatus,
    flagChunks: Q.questFlagChunkCount,
  };
}
