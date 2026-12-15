import { POE2_STAT_IDS } from '../generated/poe2_stat_ids.js';
import {
  getSkillQueueTimeMs,
  lookupActiveBlockHeavyStunWindow,
  lookupSkillCombatFlags,
} from '../generated/poe2_skill_combat_catalog.js';

export const ACTION_START_LOCKOUT_MS = 30;
export const DEFAULT_ACTION_QUEUE_MS = 400;
export const DODGE_ROLL_QUEUE_MS = 100;
export const DODGE_ROLL_DURATION_MS = 1000;
export const DODGE_ROLL_DURATION_SEC = 1.0;
export const DODGE_ROLL_BASE_TRAVEL_CELLS = 46;
export const DODGE_ROLL_MIN_TRAVEL_CELLS = 10;
export const SPRINT_START_DELAY_MS = 500;
export const SPRINT_STUN_LINGER_MS = 200;
export const SPRINT_MOVEMENT_SPEED_PCT = 50;
export const MOVE_ACTION_ID = 0x2909;
export const INTERACT_ACTION_ID = 0xc266;
const STAT_CANNOT_BE_HEAVY_STUNNED = 18985;
const STAT_CANNOT_BE_HEAVY_STUNNED_WHILE_SPRINTING = 24790;

const _curFlagsScratch = {
  unrollable: false,
  noCancelBeforeContact: false,
  usableWhileMoving: false,
  canCancelActions: false,
  isChannel: false,
  isTravel: false,
  uninterruptible: false,
  queueTimeMs: DEFAULT_ACTION_QUEUE_MS,
  skillKind: '',
};

const _queuedFlagsScratch = {
  unrollable: false,
  noCancelBeforeContact: false,
  usableWhileMoving: false,
  canCancelActions: false,
  isChannel: false,
  isTravel: false,
  uninterruptible: false,
  queueTimeMs: DEFAULT_ACTION_QUEUE_MS,
  skillKind: '',
};

function sumStatInfoArray(arr, statId) {
  if (!Array.isArray(arr) || arr.length === 0) return { found: false, sum: 0 };
  let found = false;
  let sum = 0;
  for (let i = 0; i < arr.length; i++) {
    const s = arr[i];
    if (!s) continue;
    const id = Number(s.id ?? s.statId ?? s.key);
    if (id === statId) {
      found = true;
      const v = Number(s.value ?? s.val);
      if (Number.isFinite(v)) sum += v;
    }
  }
  return { found, sum };
}

export function readCombatStat(player, statId, statSource = null) {
  if (typeof statSource === 'function') {
    const v = Number(statSource(statId));
    if (Number.isFinite(v)) return v;
  } else if (statSource && typeof statSource === 'object') {
    const raw = statSource[statId];
    if (raw !== undefined && raw !== null) {
      const v = Number(raw);
      if (Number.isFinite(v)) return v;
    }
  }
  if (!player || typeof player !== 'object') return 0;
  const pStats = player.stats;
  if (pStats && typeof pStats === 'object') {
    if (Array.isArray(pStats)) {
      const res = sumStatInfoArray(pStats, statId);
      if (res.found) return res.sum;
    } else {
      const raw = pStats[statId];
      if (raw !== undefined && raw !== null) {
        const v = Number(raw);
        if (Number.isFinite(v)) return v;
      }
    }
  }
  let foundLive = false;
  let liveSum = 0;
  if (Array.isArray(player.statsFromItems)) {
    const rItems = sumStatInfoArray(player.statsFromItems, statId);
    if (rItems.found) {
      foundLive = true;
      liveSum += rItems.sum;
    }
  }
  if (Array.isArray(player.statsFromBuffs)) {
    const rBuffs = sumStatInfoArray(player.statsFromBuffs, statId);
    if (rBuffs.found) {
      foundLive = true;
      liveSum += rBuffs.sum;
    }
  }
  return foundLive ? liveSum : 0;
}

export function computeLiveRollDistanceCells(player, statSource = null, fallbackBase = DODGE_ROLL_BASE_TRAVEL_CELLS) {
  const fb = Number.isFinite(Number(fallbackBase)) && Number(fallbackBase) > 0 ? Number(fallbackBase) : 46;
  const liveDist = readCombatStat(player, POE2_STAT_IDS.DODGE_ROLL_TRAVEL_DISTANCE, statSource);
  const baseDist =
    liveDist > 0 ? liveDist : readCombatStat(player, POE2_STAT_IDS.DODGE_ROLL_BASE_TRAVEL_DISTANCE, statSource) || fb;
  const mvPermyriad = readCombatStat(player, POE2_STAT_IDS.MOVEMENT_VELOCITY_PERMYRIAD, statSource);
  const scale = Math.sqrt(Math.max(0, 1 + mvPermyriad / 10000));
  return Math.max(DODGE_ROLL_MIN_TRAVEL_CELLS, Math.trunc(baseDist * scale));
}

export function raycastRollEndpoint(fromGx, fromGy, ux, uy, distCells, isWalkableFn, out = null) {
  const fx = Number(fromGx) || 0;
  const fy = Number(fromGy) || 0;
  const dist = Math.max(0, Number(distCells) || 0);
  const endX = fx + Math.round(ux * dist);
  const endY = fy + Math.round(uy * dist);
  const res = out && typeof out === 'object' ? out : { x: 0, y: 0, distCells: 0, clipped: false };

  if (typeof isWalkableFn !== 'function' || dist <= 0) {
    res.x = endX;
    res.y = endY;
    res.distCells = dist;
    res.clipped = false;
    return res;
  }
  const startCellX = Math.floor(fx);
  const startCellY = Math.floor(fy);
  if (!isWalkableFn(startCellX, startCellY)) {
    res.x = endX;
    res.y = endY;
    res.distCells = dist;
    res.clipped = false;
    return res;
  }

  let lastX = startCellX;
  let lastY = startCellY;
  const step = 0.25;
  for (let d = step; d <= dist + 1e-9; d += step) {
    const cx = Math.floor(fx + 0.5 + ux * d);
    const cy = Math.floor(fy + 0.5 + uy * d);
    if (cx === lastX && cy === lastY) continue;
    if (!isWalkableFn(cx, cy)) {
      res.x = lastX;
      res.y = lastY;
      res.distCells = Math.hypot(lastX - startCellX, lastY - startCellY);
      res.clipped = true;
      return res;
    }
    lastX = cx;
    lastY = cy;
  }
  res.x = endX;
  res.y = endY;
  res.distCells = dist;
  res.clipped = false;
  return res;
}

export function computeAttackDurationSec(
  baseMs,
  attackSpeedPct = 0,
  actionSpeedMult = 1.0,
  addedMs = 0,
  skillSpeedFinal = 1.0
) {
  const b = Number.isFinite(Number(baseMs)) && Number(baseMs) > 0 ? Number(baseMs) : 1000;
  const spdPct = Number.isFinite(Number(attackSpeedPct)) ? Number(attackSpeedPct) : 0;
  const actMult = Number.isFinite(Number(actionSpeedMult)) ? Number(actionSpeedMult) : 1;
  if (actMult <= 0) return Infinity;
  const skMult = Number.isFinite(Number(skillSpeedFinal)) && Number(skillSpeedFinal) > 0 ? Number(skillSpeedFinal) : 1;
  const add = Number.isFinite(Number(addedMs)) ? Number(addedMs) : 0;
  const speedDenom = Math.max(0.01, (1 + spdPct / 100) * skMult);
  const requestedSec = Math.max(0.05, b / 1000 / speedDenom + add / 1000);
  return requestedSec / actMult;
}

export function computeWallClockActionDurationSec(opts) {
  if (!opts || typeof opts !== 'object') return 1.0;
  if (opts.zeroActionSpeed === true) return Infinity;
  const actPct = Number(opts.actionSpeedPct);
  const actionSpeedRate = Number.isFinite(actPct) ? Math.max(0, 1 + actPct / 100) : 1.0;
  if (actionSpeedRate <= 0) return Infinity;
  return computeAttackDurationSec(
    opts.baseMs ?? 1000,
    opts.speedPct ?? 0,
    actionSpeedRate,
    opts.addedMs ?? 0,
    opts.skillSpeedFinal ?? 1.0
  );
}

export function computeDualWieldHandTiming(
  mainMs,
  mainSpdPct,
  offMs,
  offSpdPct,
  sequence = 0,
  hitCounter = 0,
  handTag = 'alternating'
) {
  const mDur = computeAttackDurationSec(mainMs, mainSpdPct, 1.0, 0);
  const oDur = computeAttackDurationSec(offMs, offSpdPct, 1.0, 0);
  if (handTag === 'main') return { hand: 'main', durationSec: mDur };
  if (handTag === 'off') return { hand: 'off', durationSec: oDur };
  if (handTag === 'both') return { hand: 'both', durationSec: (mDur + oDur) * 0.5 };
  const useMain = ((Math.trunc(hitCounter) + (Math.trunc(sequence) & 0xff)) & 1) === 0;
  return { hand: useMain ? 'main' : 'off', durationSec: useMain ? mDur : oDur };
}

export function computeSlowWindowEventSeconds(clipSec, eventFrac, slowFrom = 0, slowTo = 0, slowRate = 1.0) {
  const dur = Math.max(0.01, Number(clipSec) || 1);
  const ef = Math.max(0, Math.min(1, Number(eventFrac) || 0));
  const rate = Number(slowRate);
  if (!(slowTo > slowFrom) || !Number.isFinite(rate) || rate <= 0 || Math.abs(rate - 1) < 1e-4) {
    return dur * ef;
  }
  const s0 = Math.max(0, Math.min(1, slowFrom));
  const s1 = Math.max(s0, Math.min(1, slowTo));
  const slowOverlap = Math.max(0, Math.min(ef, s1) - s0);
  const normalPart = ef - slowOverlap;
  return dur * (normalPart + slowOverlap / rate);
}

export function evaluateSprintHeavyStunRisk(player, nowMs, state, statSource = null) {
  const st = state && typeof state === 'object' ? state : { wasSprinting: false, sprintEndedAt: 0 };
  const mustSprint = readCombatStat(player, POE2_STAT_IDS.MUST_SPRINT, statSource) > 0;
  const statSprinting = readCombatStat(player, POE2_STAT_IDS.IS_SPRINTING, statSource) > 0;
  const allHitsStun = readCombatStat(player, POE2_STAT_IDS.ALL_HITS_STUN_YOU, statSource) > 0;
  const cannotBeHeavyStunned = readCombatStat(player, STAT_CANNOT_BE_HEAVY_STUNNED, statSource) > 0;
  const cannotBeSprintStunned = readCombatStat(player, STAT_CANNOT_BE_HEAVY_STUNNED_WHILE_SPRINTING, statSource) > 0;
  const lingerMs = readCombatStat(player, POE2_STAT_IDS.SPRINT_END_STUN_LINGER_MS, statSource) || SPRINT_STUN_LINGER_MS;

  let buffSprinting = false;
  let buffSprintStunnable = false;
  let buffMinSprintPeriod = false;
  let charmStunImmune = false;
  let buffRunicFortress = false;
  let buffMounted = Boolean(player?.isMounted);
  const buffs = Array.isArray(player?.buffs) ? player.buffs : null;
  if (buffs) {
    for (let i = 0; i < buffs.length; i++) {
      const b = buffs[i];
      if (!b) continue;
      const nm = String(typeof b === 'string' ? b : b.name || b.id || '').toLowerCase();
      if (!nm) continue;
      if (nm === 'post_dodge_roll_sprint' || nm.includes('dodge_roll_sprint')) buffSprinting = true;
      else if (nm === 'sprint_heavy_stunnable') buffSprintStunnable = true;
      else if (nm === 'minimum_sprint_period') buffMinSprintPeriod = true;
      else if (nm === 'utility_charm_stun_immunity') charmStunImmune = true;
      else if (nm === 'runic_fortress') buffRunicFortress = true;
      else if (nm === 'mounted' || nm === 'rhoa_mount' || nm.includes('mount_ride')) buffMounted = true;
    }
  }

  const sprintingNow = statSprinting || buffSprinting || buffSprintStunnable;
  if (sprintingNow) {
    st.wasSprinting = true;
    st.sprintEndedAt = 0;
  } else if (st.wasSprinting) {
    st.wasSprinting = false;
    st.sprintEndedAt = nowMs;
  }

  const lingerRemMs =
    !sprintingNow && st.sprintEndedAt > 0 && nowMs >= st.sprintEndedAt
      ? Math.max(0, lingerMs - (nowMs - st.sprintEndedAt))
      : 0;
  const hardImmune = cannotBeHeavyStunned || charmStunImmune;
  const sprintProtected = mustSprint || buffMinSprintPeriod || cannotBeSprintStunned;
  const sprintVulnerable = !hardImmune && !sprintProtected && (allHitsStun || sprintingNow || lingerRemMs > 0);
  const mountedOrFortress = !hardImmune && (buffMounted || buffRunicFortress);
  const vulnerable = sprintVulnerable || mountedOrFortress;
  return {
    sprinting: sprintingNow,
    inLinger: lingerRemMs > 0,
    lingerRemMs,
    immune: hardImmune || (sprintingNow && sprintProtected && !mountedOrFortress),
    mountedOrFortress,
    vulnerable,
  };
}

export function directionMoveCancelsAction(moveDx, moveDy, faceDx, faceDy, lockCancelling = false) {
  if (lockCancelling) return false;
  const mdx = Number(moveDx) || 0;
  const mdy = Number(moveDy) || 0;
  if (mdx === 0 && mdy === 0) return false;
  const fdx = Number(faceDx) || 0;
  const fdy = Number(faceDy) || 0;
  if (fdx === 0 && fdy === 0) return false;
  return mdx * fdx + mdy * fdy < 0;
}

export function evaluateRollQueueWindow(
  rollStartMs,
  nowMs,
  rollDurMs = DODGE_ROLL_DURATION_MS,
  queueMs = DODGE_ROLL_QUEUE_MS
) {
  if (!(rollStartMs > 0) || nowMs < rollStartMs) {
    return { rolling: false, inQueueWindow: false, remainingMs: 0, elapsedMs: 0 };
  }
  const dur = Math.max(100, Number(rollDurMs) || DODGE_ROLL_DURATION_MS);
  const qWin = Math.max(20, Math.min(dur, Number(queueMs) || DODGE_ROLL_QUEUE_MS));
  const elapsedMs = nowMs - rollStartMs;
  if (elapsedMs >= dur) {
    return { rolling: false, inQueueWindow: false, remainingMs: 0, elapsedMs };
  }
  const remainingMs = dur - elapsedMs;
  return {
    rolling: true,
    inQueueWindow: remainingMs <= qWin,
    remainingMs,
    elapsedMs,
  };
}

export function isActiveBlockHeavyStunnable(skillIdOrName, elapsedSec = 0) {
  const win = lookupActiveBlockHeavyStunWindow(skillIdOrName);
  if (!win) return false;
  const t = Number.isFinite(Number(elapsedSec)) ? Number(elapsedSec) : 0;
  return t >= win.fromSec && t <= win.toSec;
}

export function evaluateActionLockState(current, nowMs) {
  if (!current || !(current.durationMs > 0)) {
    return { active: false, elapsedMs: 0, pastLock: true, insideLock: false, cancellable: true };
  }
  const startMs = Number(current.startMs) || 0;
  const durMs = Math.max(1, Number(current.durationMs) || 1);
  const elapsedMs = nowMs >= startMs ? nowMs - startMs : 0;
  if (elapsedMs >= durMs) {
    return { active: false, elapsedMs, pastLock: true, insideLock: false, cancellable: true };
  }
  const flags = lookupSkillCombatFlags(current.skillName || current.skillId || '', _curFlagsScratch);
  const frac = elapsedMs / durMs;
  const locks = Array.isArray(current.lockWindows) && current.lockWindows.length > 0 ? current.lockWindows : null;

  let insideLock = false;
  let pastLock;
  let beforeContact = false;
  if (locks) {
    const lastLock = locks[locks.length - 1];
    pastLock = frac >= (Number(lastLock.fromFrac) || 0);
    for (let i = 0; i < locks.length; i++) {
      const w = locks[i];
      if (frac >= (Number(w.fromFrac) || 0) && frac <= (Number(w.toFrac) || 0)) {
        insideLock = true;
        break;
      }
    }
    if (flags.noCancelBeforeContact && frac < (Number(locks[0].fromFrac) || 0)) {
      beforeContact = true;
    }
  } else {
    const defaultContact = current.isDodgeRoll ? 0.75 : 0.6;
    const contactFrac =
      Number.isFinite(Number(current.contactFrac)) && Number(current.contactFrac) > 0
        ? Number(current.contactFrac)
        : defaultContact;
    const lockFrom = current.isDodgeRoll || flags.noCancelBeforeContact ? 0 : Math.max(0.15, contactFrac - 0.25);
    pastLock = frac >= lockFrom;
    insideLock = frac >= lockFrom && frac < contactFrac;
    if (flags.noCancelBeforeContact && frac < contactFrac) {
      beforeContact = true;
    }
  }

  const uninterruptible = Boolean(current.uninterruptible || flags.uninterruptible);
  const cancellable = !insideLock && !beforeContact && !uninterruptible;
  return {
    active: true,
    elapsedMs,
    pastLock,
    insideLock,
    cancellable,
  };
}

export function canActionStartNow(queued, current, nowMs) {
  const qName = queued?.skillName || String(queued?.skillId || '');
  const qFlags = lookupSkillCombatFlags(qName, _queuedFlagsScratch);
  const queueTimeoutMs =
    queued?.isMove || qFlags.isChannel
      ? Infinity
      : queued?.isDodgeRoll
        ? DODGE_ROLL_QUEUE_MS
        : getSkillQueueTimeMs(qName, DEFAULT_ACTION_QUEUE_MS);

  const lock = evaluateActionLockState(current, nowMs);
  if (!lock.active) {
    return { canStart: true, reason: 'no_current_action', queueTimeoutMs };
  }

  if (lock.elapsedMs < ACTION_START_LOCKOUT_MS) {
    return { canStart: false, reason: 'start_lockout_30ms', queueTimeoutMs };
  }

  const cName = current?.skillName || String(current?.skillId || '');
  const cFlags = lookupSkillCombatFlags(cName, _curFlagsScratch);
  const cIsRoll = Boolean(current?.isDodgeRoll);
  const qIsRoll = Boolean(queued?.isDodgeRoll);

  if ((qIsRoll || qFlags.canCancelActions) && !cIsRoll && !cFlags.canCancelActions) {
    return { canStart: true, reason: 'preempt_cancel_action', queueTimeoutMs };
  }

  if (qIsRoll && cIsRoll) {
    const rollWin = evaluateRollQueueWindow(
      Number(current?.startMs) || 0,
      nowMs,
      Number(current?.durationMs) || DODGE_ROLL_DURATION_MS,
      DODGE_ROLL_QUEUE_MS
    );
    return {
      canStart: rollWin.inQueueWindow,
      reason: rollWin.inQueueWindow ? 'dodge_roll_chain_queue_window' : 'dodge_roll_chain_too_early',
      queueTimeoutMs,
    };
  }

  const pressFlag = queued?.pressFlag !== false;
  if (!pressFlag && !lock.pastLock) {
    return { canStart: false, reason: 'held_before_lock', queueTimeoutMs };
  }
  if (!lock.cancellable) {
    return { canStart: false, reason: 'current_not_cancellable', queueTimeoutMs };
  }

  const qIsMoveOrInteract = Boolean(queued?.isMove || queued?.isInteract);
  if (cIsRoll) {
    if (current?.allowDodgeRollCancel !== false && !qIsMoveOrInteract) {
      return { canStart: true, reason: 'dodge_roll_attack_cancel', queueTimeoutMs };
    }
    return { canStart: false, reason: 'dodge_roll_blocks_move_interact', queueTimeoutMs };
  }

  if (qIsMoveOrInteract) {
    return { canStart: true, reason: 'move_backswing_cancel', queueTimeoutMs };
  }

  const sameSkill =
    (queued?.skillId !== undefined && current?.skillId !== undefined && queued.skillId === current.skillId) ||
    (qName !== '' && cName !== '' && qName.toLowerCase() === cName.toLowerCase());
  if (sameSkill) {
    return { canStart: false, reason: 'same_skill_waits', queueTimeoutMs };
  }
  if (cFlags.isTravel) {
    return { canStart: false, reason: 'travel_skill_waits', queueTimeoutMs };
  }

  return {
    canStart: !lock.pastLock,
    reason: !lock.pastLock ? 'cross_skill_windup_cancel' : 'cross_skill_after_lock_waits',
    queueTimeoutMs,
  };
}
