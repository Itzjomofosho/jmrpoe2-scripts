import { QUEST_FLAG_ROWS } from '../generated/quest_flags.js';

const SAMPLE_CAP = 12;

let _guide = null;
let _guidePromise = null;
let _guideErr = '';
let _qs = null;
let _qsPromise = null;
let _qsErr = '';
let _curAct = 0;

function _defaultGuideLoader() {
  return import('../generated/sx_campaign_guide.js');
}
function _defaultQsLoader() {
  return import('../generated/sx_quest_states.js');
}

export function requestGuide(loader = _defaultGuideLoader) {
  if (_guide) return Promise.resolve(_guide);
  if (_guidePromise) return _guidePromise;
  _guidePromise = Promise.resolve()
    .then(() => loader())
    .then(
      (m) => {
        _guide = m && typeof m.getCampaignSteps === 'function' ? m : null;
        if (!_guide) _guideErr = 'bad module';
        return _guide;
      },
      (e) => {
        _guideErr = String((e && e.message) || e);
        return null;
      }
    );
  return _guidePromise;
}

export function requestQuestStates(loader = _defaultQsLoader) {
  if (_qs) return Promise.resolve(_qs);
  if (_qsPromise) return _qsPromise;
  _qsPromise = Promise.resolve()
    .then(() => loader())
    .then(
      (m) => {
        _qs = m && typeof m.questFlagRow === 'function' ? m : null;
        if (!_qs) _qsErr = 'bad module';
        return _qs;
      },
      (e) => {
        _qsErr = String((e && e.message) || e);
        return null;
      }
    );
  return _qsPromise;
}

export function guideReady() {
  return _guide !== null;
}

export function questStatesReady() {
  return _qs !== null;
}

export function noteQuestAct(act) {
  const a = Number(act) || 0;
  if (a === _curAct) return false;
  _curAct = a;
  if (_guide && typeof _guide.releaseCampaignSteps === 'function') _guide.releaseCampaignSteps();
  return true;
}

export function guideStepsForAct(act) {
  if (!_guide) return null;
  noteQuestAct(act);
  return _guide.getCampaignSteps(Number(act) || 0);
}

export function questStateOf(questId, flags, areaId) {
  if (!_qs || typeof _qs.getQuestState !== 'function') return null;
  return _qs.getQuestState(questId, flags, areaId);
}

export function questFlagRowOf(name) {
  const k = String(name || '');
  if (!k) return -1;
  if (Object.prototype.hasOwnProperty.call(QUEST_FLAG_ROWS, k)) return QUEST_FLAG_ROWS[k];
  if (_qs) {
    const r = _qs.questFlagRow(k);
    if (Number.isInteger(r) && r >= 0) return r;
  }
  return -1;
}

export function releaseSxData() {
  if (_guide && typeof _guide.releaseCampaignSteps === 'function') _guide.releaseCampaignSteps();
  if (_qs && typeof _qs.releaseQuestStates === 'function') _qs.releaseQuestStates();
  _curAct = 0;
}

function _guideRowsForArea(steps, areaLow, outRows, counters) {
  let flags = 0;
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    if (!s || String(s.areaId || '').toLowerCase() !== areaLow) continue;
    const objs = s.objectives || [];
    for (let j = 0; j < objs.length; j++) {
      const o = objs[j];
      if (!o || o.t !== 'QuestFlag' || !o.f) continue;
      flags++;
      const r = questFlagRowOf(o.f);
      if (r >= 0) outRows.add(r);
      else counters.unresolved++;
    }
  }
  return flags;
}

function _siblingOwnsGuideRows(steps, st, guideRows, killRows) {
  for (let i = 0; i < steps.length; i++) {
    const o = steps[i];
    if (!o || o === st || o.areaId !== st.areaId) continue;
    const lists = [o.flagRows, o.flagRowsAll, killRows && killRows[o.id]];
    for (let j = 0; j < lists.length; j++) {
      const l = lists[j];
      if (!Array.isArray(l)) continue;
      for (let k = 0; k < l.length; k++) if (guideRows.has(l[k])) return true;
    }
  }
  return false;
}

export function crossCheckCatalogFlags(catalogSteps, killRows = null) {
  const rep = {
    ran: false,
    reason: '',
    checked: 0,
    agree: 0,
    disagree: 0,
    unknown: 0,
    noRows: 0,
    noGuideAct: 0,
    optionalMiss: 0,
    unresolvedFlags: 0,
    samples: [],
  };
  if (!_guide) {
    rep.reason = _guideErr || 'guide-not-loaded';
    return rep;
  }
  const acts = Array.isArray(_guide.CAMPAIGN_GUIDE_ACTS) ? _guide.CAMPAIGN_GUIDE_ACTS : [];
  const byAct = new Map();
  const list = Array.isArray(catalogSteps) ? catalogSteps : [];
  for (let i = 0; i < list.length; i++) {
    const st = list[i];
    if (!st || !st.id) continue;
    const a = Number(st.act) || 0;
    if (!byAct.has(a)) byAct.set(a, []);
    byAct.get(a).push(st);
  }
  const counters = { unresolved: 0 };
  const guideRows = new Set();
  for (const [act, steps] of byAct) {
    if (acts.indexOf(act) < 0) {
      rep.noGuideAct += steps.length;
      continue;
    }
    const gsteps = guideStepsForAct(act) || [];
    for (let i = 0; i < steps.length; i++) {
      const st = steps[i];
      const rows = [];
      if (Array.isArray(st.flagRows)) for (const r of st.flagRows) rows.push(r);
      if (st.flagRowsAll && Array.isArray(st.flagRowsAll)) for (const r of st.flagRowsAll) rows.push(r);
      const kr = killRows && killRows[st.id];
      if (Array.isArray(kr)) for (const r of kr) rows.push(r);
      if (rows.length === 0) {
        rep.noRows++;
        continue;
      }
      rep.checked++;
      guideRows.clear();
      _guideRowsForArea(gsteps, String(st.areaId || '').toLowerCase(), guideRows, counters);
      if (guideRows.size === 0) {
        rep.unknown++;
        continue;
      }
      let hit = false;
      for (let k = 0; k < rows.length && !hit; k++) hit = guideRows.has(rows[k]);
      if (hit) rep.agree++;
      else if (st.optional === true && _siblingOwnsGuideRows(steps, st, guideRows, killRows)) {
        rep.optionalMiss++;
      } else {
        rep.disagree++;
        if (rep.samples.length < SAMPLE_CAP) {
          rep.samples.push(st.id + ' rows=' + rows.join('/') + ' guide=' + Array.from(guideRows).slice(0, 6).join('/'));
        }
      }
    }
  }
  rep.unresolvedFlags = counters.unresolved;
  rep.ran = true;
  releaseSxData();
  return rep;
}

let _report = null;
let _scheduled = false;

export function scheduleSxCrossCheck(catalogSteps, killRows, logFn = null, loader = _defaultGuideLoader) {
  if (_scheduled) return null;
  _scheduled = true;
  return requestGuide(loader).then(() => {
    try {
      _report = crossCheckCatalogFlags(catalogSteps, killRows);
    } catch (e) {
      _report = { ran: false, reason: 'cross-check failed: ' + String((e && e.message) || e), samples: [] };
    }
    if (typeof logFn === 'function') {
      try {
        logFn(
          _report.ran
            ? '[SX] catalog flag cross-check: ' +
                _report.checked +
                ' checked, ' +
                _report.agree +
                ' agree, ' +
                _report.disagree +
                ' disagree, ' +
                _report.unknown +
                ' no guide rows (' +
                _report.unresolvedFlags +
                ' guide flags without a row)'
            : '[SX] catalog flag cross-check skipped: ' + _report.reason
        );
      } catch (_) {}
    }
    return _report;
  });
}

export function getSxCrossCheckReport() {
  return _report;
}

export function resetSxGuideAdapter() {
  _guide = null;
  _guidePromise = null;
  _guideErr = '';
  _qs = null;
  _qsPromise = null;
  _qsErr = '';
  _curAct = 0;
  _report = null;
  _scheduled = false;
}
