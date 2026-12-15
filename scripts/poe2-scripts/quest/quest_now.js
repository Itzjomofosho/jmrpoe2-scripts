import { CAMPAIGN_QUEST_STATES } from './data/quest_states.js';
import { arePhaseVariantAreas, canonicalCampaignArea } from './data/campaign_route.js';

let _generated = null;
let _coveredAreas = null;
let _tableIds = null;

export function registerGeneratedQuestStates(table) {
  if (!table || typeof table !== 'object') return false;
  const ids = Object.keys(table);
  if (ids.length < 20) return false;
  for (let k = 0; k < ids.length; k++) {
    const q = table[ids[k]];
    if (!q || !Array.isArray(q.s) || q.s.length === 0) return false;
    const st = q.s[0];
    if (!Array.isArray(st) || st.length < 5 || !Number.isInteger(st[0]) || !Array.isArray(st[1])) return false;
  }
  _generated = table;
  _coveredAreas = null;
  _tableIds = null;
  return true;
}

let _extractedState = 'off';

export function useExtractedQuestStates(enabled, loader) {
  if (!enabled) {
    if (_extractedState !== 'off') {
      _extractedState = 'off';
      clearGeneratedQuestStates();
    }
    return _extractedState;
  }
  if (_extractedState !== 'off') return _extractedState;
  _extractedState = 'loading';
  const load = typeof loader === 'function' ? loader : () => import('../generated/sx_quest_states.js');
  Promise.resolve()
    .then(load)
    .then((m) => {
      if (_extractedState !== 'loading') return;
      const rows = m && typeof m.questStateRows === 'function' ? m.questStateRows() : null;
      if (m && typeof m.releaseQuestStates === 'function') m.releaseQuestStates();
      _extractedState = registerGeneratedQuestStates(rows) ? 'on' : 'failed';
    })
    .catch(() => {
      if (_extractedState === 'loading') _extractedState = 'failed';
    });
  return _extractedState;
}

export function clearGeneratedQuestStates() {
  _generated = null;
  _coveredAreas = null;
  _tableIds = null;
}

export function questTableCoversArea(area) {
  if (!area) return false;
  if (!_coveredAreas) {
    const s = new Set();
    const table = questStateTable();
    const ids = Object.keys(table);
    for (let k = 0; k < ids.length; k++) {
      const states = table[ids[k]].s;
      for (let i = 0; i < states.length; i++) {
        const st = states[i];
        for (let a = 0; a < st[3].length; a++) s.add(canonicalCampaignArea(st[3][a]));
        for (let p = 0; p < st[4].length; p++) s.add(canonicalCampaignArea(st[4][p]));
      }
    }
    _coveredAreas = s;
  }
  return _coveredAreas.has(canonicalCampaignArea(area));
}

export function questStateTable() {
  return _generated || CAMPAIGN_QUEST_STATES;
}

function holds(st, has) {
  const P = st[1];
  for (let k = 0; k < P.length; k++) if (!has(P[k])) return false;
  const M = st[2];
  for (let k = 0; k < M.length; k++) if (has(M[k])) return false;
  return true;
}

function shownIn(st, area) {
  const A = st[3];
  if (A.length === 0) return true;
  for (let k = 0; k < A.length; k++) if (arePhaseVariantAreas(A[k], area)) return true;
  return false;
}

export function questStateNow(id, area, has) {
  const q = questStateTable()[id];
  if (!q || typeof has !== 'function') return null;
  let reached = -1;
  for (let k = 0; k < q.s.length; k++) {
    const st = q.s[k];
    if (!holds(st, has)) continue;
    if (reached < 0) reached = st[0];
    if (!shownIn(st, area)) continue;
    return { questId: id, order: st[0], reached, pins: st[4], done: st[0] === 0 };
  }
  return null;
}

export function anyQuestWorksIn(area, has) {
  if (!area || typeof has !== 'function') return false;
  if (!questTableCoversArea(area)) return true;
  const table = questStateTable();
  if (!_tableIds) _tableIds = Object.keys(table);
  const ids = _tableIds;
  for (let k = 0; k < ids.length; k++) {
    const states = table[ids[k]].s;
    let reached = -1;
    for (let i = 0; i < states.length; i++) {
      const st = states[i];
      if (!holds(st, has)) continue;
      if (reached < 0) reached = st[0];
      if (!shownIn(st, area)) continue;
      if (st[0] !== 0 && st[0] === reached) {
        const pins = st[4];
        for (let p = 0; p < pins.length; p++) if (arePhaseVariantAreas(pins[p], area)) return true;
      }
      break;
    }
  }
  return false;
}
