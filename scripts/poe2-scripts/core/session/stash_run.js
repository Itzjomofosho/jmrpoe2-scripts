import { registerActivity } from './activity_runs.js';

let _impl = null;
let _stopAfterRun = false;
let _wasActive = false;
const _status = { state: 'idle', safeToSwitch: true, reason: '' };
const _result = { kind: 'stash', at: 0, total: 0, verified: 0, failed: 0, deferred: 0, cause: '' };

function _active() {
  if (!_impl || typeof _impl.isActive !== 'function') return false;
  try {
    return _impl.isActive() === true;
  } catch (_) {
    return false;
  }
}

function _captureResult(cause) {
  let st;
  try {
    st = _impl && typeof _impl.stats === 'function' ? _impl.stats() : null;
  } catch (_) {
    st = null;
  }
  _result.at = Date.now();
  _result.cause = cause;
  _result.total = st ? Number(st.total) || 0 : 0;
  _result.verified = st ? Number(st.verified) || 0 : 0;
  _result.failed = st ? Number(st.failed) || 0 : 0;
  _result.deferred = st ? Number(st.deferred) || 0 : 0;
}

export function bindStashRunImpl(impl) {
  _impl = impl && typeof impl === 'object' ? impl : null;
  _wasActive = false;
  return true;
}

export function stashRunBound() {
  return _impl !== null;
}

export const stashRunAdapter = {
  requestRun() {
    if (!_impl || typeof _impl.start !== 'function') return false;
    _stopAfterRun = false;
    let ok;
    try {
      ok = _impl.start() === true;
    } catch (_) {
      ok = false;
    }
    _wasActive = ok;
    return ok;
  },
  status() {
    const s = _status;
    const active = _active();
    if (_wasActive && !active) {
      _captureResult(_stopAfterRun ? 'after_run' : 'completed');
      _stopAfterRun = false;
    }
    _wasActive = active;
    if (!_impl) {
      s.state = 'idle';
      s.safeToSwitch = true;
      s.reason = 'not-loaded';
      return s;
    }
    s.state = active ? (_stopAfterRun ? 'stopping' : 'running') : 'idle';
    s.safeToSwitch = !active;
    s.reason = active ? 'depositing' : '';
    return s;
  },
  result() {
    return _result.at > 0 ? _result : null;
  },
  cancel(mode) {
    if (mode === 'after_run') {
      _stopAfterRun = true;
      return;
    }
    if (!_impl) return;
    if (_active()) _captureResult('stop_now');
    try {
      if (typeof _impl.stopNow === 'function') _impl.stopNow();
    } catch (_) {}
    _wasActive = false;
    _stopAfterRun = false;
  },
};

registerActivity('stash', stashRunAdapter);
