export const MAP_DONE_REMAINING_THRESHOLD = 15;
export const MAP_DONE_REMAINING_CAP = 51;
export const MAP_DONE_CLEAR_TARGET_PCT = 95;
export const MAP_EXIT_BEHAVIOR = Object.freeze({ NORMAL: 0, ON_MAP_COMPLETE: 1, COMPLETE_AND_BELOW: 2 });

export function capRemainingThreshold(v) {
  if (!Number.isFinite(v)) return MAP_DONE_REMAINING_THRESHOLD;
  return v > MAP_DONE_REMAINING_CAP ? MAP_DONE_REMAINING_CAP : v < 0 ? 0 : v;
}

export function mapDoneVerdict(obs) {
  const o = obs || {};
  if (o.towerMap && o.activatePrecursorBeacon !== false) {
    if (o.mapCompleteUi === null || o.mapCompleteUi === undefined) {
      return { verdict: 'blocked_unknown', reason: 'unknown MapComplete cannot authorize Tower exit' };
    }
    if (!o.mapCompleteUi) return { verdict: 'wait', reason: 'tower map holds until the beacon completes' };
  }
  if (o.mapCompleteUi === true && o.exitBehavior !== 2) return { verdict: 'done', reason: 'map completed flag' };
  if (o.ritualPending) return { verdict: 'wait', reason: 'ritual pending' };
  if (o.bossRoomPending) return { verdict: 'wait', reason: 'boss room target remains' };
  if (o.minimapTarget) return { verdict: 'wait', reason: 'minimap rare/boss target remains' };
  const threshold = capRemainingThreshold(
    Number.isFinite(o.remainingThreshold) ? o.remainingThreshold : MAP_DONE_REMAINING_THRESHOLD
  );
  const rem = o.remainingMonsters;
  const remKnown = rem !== null && rem !== undefined && Number.isFinite(rem);
  const behavior = o.exitBehavior === 1 || o.exitBehavior === 2 ? o.exitBehavior : 0;
  if (behavior === MAP_EXIT_BEHAVIOR.ON_MAP_COMPLETE) {
    if (o.mapCompleteUi === null || o.mapCompleteUi === undefined) {
      return { verdict: 'blocked_unknown', reason: 'unknown MapComplete cannot authorize exit-on-complete' };
    }
    if (!remKnown) return { verdict: 'blocked_unknown', reason: 'unknown remaining monsters' };
    if (rem < threshold) return { verdict: 'done', reason: rem + ' monsters remaining (< ' + threshold + ')' };
    return { verdict: 'wait', reason: 'waiting for map completion or remaining below threshold' };
  }
  if (behavior === MAP_EXIT_BEHAVIOR.COMPLETE_AND_BELOW) {
    if (o.mapCompleteUi === null || o.mapCompleteUi === undefined || !remKnown) {
      return { verdict: 'blocked_unknown', reason: 'complete-and-below needs MapComplete and remaining monsters' };
    }
    if (o.mapCompleteUi && rem < threshold) {
      return { verdict: 'done', reason: 'map complete and ' + rem + ' remaining (< ' + threshold + ')' };
    }
    return { verdict: 'wait', reason: 'waiting for both map completion and remaining below threshold' };
  }
  if (o.mapClearedFlag === true) return { verdict: 'done', reason: 'map cleared flag observed' };
  const clearTarget = Number.isFinite(o.clearTarget) ? o.clearTarget : MAP_DONE_CLEAR_TARGET_PCT;
  if (!Number.isFinite(o.exploredPct)) return { verdict: 'blocked_unknown', reason: 'explored% unknown' };
  if (o.exploredPct < clearTarget) {
    return {
      verdict: 'wait',
      reason: o.explorationTargets ? 'exploration targets remain' : 'explored ' + o.exploredPct + '%',
    };
  }
  if (!remKnown) return { verdict: 'blocked_unknown', reason: 'unknown remaining monsters' };
  if (rem >= threshold) {
    return { verdict: 'wait', reason: rem + ' monsters remaining (>= ' + threshold + ')' };
  }
  return { verdict: 'done', reason: 'explored ' + o.exploredPct + '% and ' + rem + ' remaining' };
}

export class MapCompletionReceipt {
  constructor() {
    this.armed = false;
    this.armedAt = 0;
    this.areaId = '';
  }

  arm(areaId, now) {
    if (this.armed && this.areaId === String(areaId || '')) return;
    this.armed = true;
    this.armedAt = Number.isFinite(now) ? now : 0;
    this.areaId = String(areaId || '');
  }

  disarm() {
    this.armed = false;
    this.armedAt = 0;
    this.areaId = '';
  }

  onAreaChange(toIsTownOrHideout, toAreaId = '', toIsSubArea = false) {
    if (!this.armed) return false;
    if (toIsTownOrHideout) {
      this.disarm();
      return true;
    }
    if (!toIsSubArea && String(toAreaId || '') !== this.areaId) this.disarm();
    return false;
  }
}

export const mapCompletionReceipt = new MapCompletionReceipt();
