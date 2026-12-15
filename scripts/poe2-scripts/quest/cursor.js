export const CURSOR_SNAP_LIMITS = Object.freeze({ town: 4, sameAct: 16, crossAct: 4 });

const TOWN_AREA_RX = /(?:^G\d+_town$|_Town$|^G_Endgame_Town$)/i;

export function cursorSnapLimit(fromStep, toStep) {
  if (!fromStep || !toStep) return CURSOR_SNAP_LIMITS.crossAct;
  if (TOWN_AREA_RX.test(String(toStep.areaId || ''))) return CURSOR_SNAP_LIMITS.town;
  if (Number(fromStep.act) === Number(toStep.act)) return CURSOR_SNAP_LIMITS.sameAct;
  return CURSOR_SNAP_LIMITS.crossAct;
}

export function reconcileSavedOrdinal(saved, firstIncompleteMainline, stepCount) {
  let ord = Number.isFinite(saved) ? Math.trunc(saved) : -1;
  if (ord >= stepCount) ord = stepCount - 1;
  if (ord < -1) ord = -1;
  if (firstIncompleteMainline >= 0 && ord > firstIncompleteMainline) ord = firstIncompleteMainline;
  return ord;
}

export function selectCursorStep(cursor, candidates, steps, hudIdx = -1, opts = null) {
  const sweep = Boolean(opts && opts.rewardsSweep);
  let first = -1;
  for (let i = 0; i < candidates.length; i++) {
    const idx = candidates[i];
    const st = steps[idx];
    if (!st) continue;
    if (cursor >= 0 && idx < cursor && st.optional && !sweep) continue;
    first = idx;
    break;
  }
  if (first < 0) return { index: -1, cursor, reason: 'none' };
  let index = first;
  let reason = first < cursor ? 'rewind-mainline' : 'first-incomplete';
  if (hudIdx >= 0 && hudIdx !== first && candidates.indexOf(hudIdx) >= 0) {
    const limit = cursorSnapLimit(steps[first], steps[hudIdx]);
    if (hudIdx > first && hudIdx - first > limit) {
      reason = 'hud-jump-capped';
    } else if (hudIdx > first || !(cursor >= 0 && hudIdx < cursor && steps[hudIdx].optional && !sweep)) {
      index = hudIdx;
      reason = 'hud-aligned';
    }
  }
  return { index, cursor: index, reason };
}
