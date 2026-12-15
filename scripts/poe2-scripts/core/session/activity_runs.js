import { registerSuiteTickPreHook } from '../unified_menu_host.js';
import { registerDeadlineShift } from './clock.js';

export const RUN_STATES = Object.freeze(['idle', 'running', 'stopping', 'done', 'failed', 'busy']);
export const STOP_ESCALATE_MS = 90000;
export const ACTIVITY_ESCALATE_MS = Object.freeze({ mapper: 15 * 60000, quest: 5 * 60000, stash: 2 * 60000 });

function _escalateMsOf(e) {
  const a = Number(e.adapter && e.adapter.escalateMs);
  if (a > 0) return a;
  const t = ACTIVITY_ESCALATE_MS[e.name];
  return t > 0 ? t : STOP_ESCALATE_MS;
}
const MAX_ACTIVITIES = 16;
const REASON_CAP = 80;

const _acts = new Map();

function _entry(name) {
  return _acts.get(String(name || ''));
}

let _stopsPending = 0;

function _anyStopPending() {
  if (_stopsPending <= 0) return false;
  let n = 0;
  for (const e of _acts.values()) if (e.stopMode) n++;
  _stopsPending = n;
  return n > 0;
}

export function registerActivity(name, adapter) {
  const key = String(name || '');
  if (!key || !adapter || typeof adapter.status !== 'function') return false;
  let e = _acts.get(key);
  if (!e) {
    if (_acts.size >= MAX_ACTIVITIES) return false;
    e = {
      name: key,
      adapter,
      st: { state: 'busy', safeToSwitch: false, reason: '', stopMode: '', userStopped: false },
      stopMode: '',
      stopSource: '',
      stopAt: 0,
      userStopped: false,
      lastResult: null,
    };
    _acts.set(key, e);
  } else e.adapter = adapter;
  return true;
}

export function unregisterActivity(name) {
  return _acts.delete(String(name || ''));
}

export function listActivities() {
  return Array.from(_acts.keys());
}

export function statusOf(name) {
  const e = _entry(name);
  if (!e) return null;
  const st = e.st;
  let raw;
  try {
    raw = e.adapter.status();
  } catch (_) {
    raw = null;
  }
  if (!raw || typeof raw !== 'object' || typeof raw.state !== 'string' || RUN_STATES.indexOf(raw.state) < 0) {
    st.state = 'busy';
    st.safeToSwitch = false;
    st.reason = 'status-unreadable';
  } else {
    st.state = raw.state;
    st.safeToSwitch = raw.safeToSwitch === true;
    st.reason = typeof raw.reason === 'string' ? raw.reason.slice(0, REASON_CAP) : '';
  }
  st.stopMode = e.stopMode;
  st.userStopped = e.userStopped;
  return st;
}

export function allSafeToSwitch(names = null) {
  const list = names || listActivities();
  for (let i = 0; i < list.length; i++) {
    const s = statusOf(list[i]);
    if (!s || !s.safeToSwitch) return false;
  }
  return true;
}

export function requestRun(name, opts = null, source = 'user') {
  const e = _entry(name);
  if (!e || typeof e.adapter.requestRun !== 'function') return false;
  if (e.userStopped && source !== 'user') return false;
  if (source === 'user') e.userStopped = false;
  e.stopMode = '';
  e.stopSource = '';
  e.stopAt = 0;
  try {
    return e.adapter.requestRun(opts) !== false;
  } catch (_) {
    return false;
  }
}

function _cancel(e, mode) {
  if (typeof e.adapter.cancel !== 'function') return false;
  try {
    e.adapter.cancel(mode);
    return true;
  } catch (_) {
    return false;
  }
}

export function requestStop(name, mode = 'after_run', source = 'user', now = Date.now()) {
  const e = _entry(name);
  if (!e) return false;
  if (source === 'user') e.userStopped = true;
  const m = mode === 'now' ? 'now' : 'after_run';
  if (e.stopMode === 'now' && m === 'after_run') return true;
  const repeat = e.stopMode === 'after_run' && m === 'after_run' && e.stopAt > 0;
  e.stopMode = m;
  _stopsPending++;
  e.stopSource = source === 'user' ? 'user' : 'auto';
  if (!repeat) e.stopAt = now;
  return _cancel(e, m);
}

export function tickActivityRuns(now = Date.now(), escalateMs = 0) {
  if (!_anyStopPending()) return;
  for (const e of _acts.values()) {
    if (!e.stopMode) continue;
    const s = statusOf(e.name);
    if (s && (s.state === 'idle' || s.state === 'done' || s.state === 'failed')) {
      e.stopMode = '';
      continue;
    }
    if (e.stopMode === 'after_run' && now - e.stopAt >= (escalateMs > 0 ? escalateMs : _escalateMsOf(e))) {
      e.stopMode = 'now';
      e.stopAt = now;
      _cancel(e, 'now');
    }
  }
}

export function shiftActivityRuns(gap) {
  if (!(gap > 0)) return;
  for (const e of _acts.values()) if (e.stopAt > 0) e.stopAt += gap;
}

export function isStopAfterRunRequested(name) {
  const e = _entry(name);
  return Boolean(e && e.stopMode === 'after_run');
}

export function isStopRequested(name) {
  const e = _entry(name);
  return Boolean(e && e.stopMode);
}

export function canAutoResume(name) {
  const e = _entry(name);
  return !(e && e.userStopped);
}

export function isUserStopped(name) {
  const e = _entry(name);
  return Boolean(e && e.userStopped);
}

export function markUserStopped(name) {
  const e = _entry(name);
  if (e) e.userStopped = true;
}

export function clearUserStop(name) {
  const e = _entry(name);
  if (e) e.userStopped = false;
}

export function resultOf(name) {
  const e = _entry(name);
  if (!e || typeof e.adapter.result !== 'function') return null;
  try {
    return e.adapter.result() || null;
  } catch (_) {
    return null;
  }
}

export function resetActivityRuns() {
  _acts.clear();
}

registerSuiteTickPreHook((now) => tickActivityRuns(now));
registerDeadlineShift('activity_runs', (gap) => shiftActivityRuns(gap));
