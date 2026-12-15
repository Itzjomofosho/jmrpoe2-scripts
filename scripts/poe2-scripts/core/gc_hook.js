const MAYBE_GC_EVERY_MS = 1000;
const FULL_GC_MIN_GAP_MS = 4000;
const FULL_GC_BYTES = 18 * 1024 * 1024;
const HOST_MANAGED_MIN_MAX_BYTES = 64 * 1024 * 1024;

const _s = {
  probed: false,
  gc: null,
  maybegc: null,
  minorgc: null,
  gcparam: null,
  lastMaybe: 0,
  lastFull: 0,
  fulls: 0,
  wasLoading: false,
  maxBytes: -1,
  hostManaged: false,
};

function _fn(name) {
  const f = globalThis[name];
  return typeof f === 'function' ? f : null;
}

export function probeGcHooks(log = null) {
  if (_s.probed) return getGcHookState();
  _s.probed = true;
  _s.gc = _fn('gc');
  _s.maybegc = _fn('maybegc');
  _s.minorgc = _fn('minorgc');
  _s.gcparam = _fn('gcparam');
  _s.maxBytes = _maxBytes();
  _s.hostManaged = _s.maxBytes >= HOST_MANAGED_MIN_MAX_BYTES;
  const msg =
    '[GcHook] host GC hooks: gc=' +
    !!_s.gc +
    ' maybegc=' +
    !!_s.maybegc +
    ' minorgc=' +
    !!_s.minorgc +
    ' gcparam=' +
    !!_s.gcparam +
    ' maxBytes=' +
    _s.maxBytes +
    ' hostManaged=' +
    _s.hostManaged;
  try {
    (log || console.log)(msg);
  } catch (_) {}
  return getGcHookState();
}

function _maxBytes() {
  if (!_s.gcparam) return -1;
  try {
    const v = Number(_s.gcparam('maxBytes'));
    return Number.isFinite(v) ? v : -1;
  } catch (_) {
    return -1;
  }
}

function _fullGcThreshold() {
  const max = _s.maxBytes;
  return max >= HOST_MANAGED_MIN_MAX_BYTES ? Math.floor(max * 0.6) : FULL_GC_BYTES;
}

function _heapBytes() {
  if (!_s.gcparam) return -1;
  try {
    const v = Number(_s.gcparam('gcBytes'));
    return Number.isFinite(v) ? v : -1;
  } catch (_) {
    return -1;
  }
}

function _fullGc(now) {
  if (!_s.gc || now - _s.lastFull < FULL_GC_MIN_GAP_MS) return false;
  _s.lastFull = now;
  try {
    _s.gc();
    _s.fulls++;
    return true;
  } catch (_) {
    return false;
  }
}

export function tickGcHook(now, loading) {
  if (!_s.probed) probeGcHooks();
  if (_s.minorgc && !_s.hostManaged) {
    try {
      _s.minorgc();
    } catch (_) {}
  }
  if (!_s.gc && !_s.maybegc) return;
  const edge = loading && !_s.wasLoading;
  _s.wasLoading = !!loading;
  if (edge && _fullGc(now)) return;
  if (_s.gc) {
    const b = _heapBytes();
    if (b > _fullGcThreshold()) {
      _fullGc(now);
      return;
    }
  }
  if (_s.maybegc && now - _s.lastMaybe >= MAYBE_GC_EVERY_MS) {
    _s.lastMaybe = now;
    try {
      _s.maybegc();
    } catch (_) {}
  } else if (!_s.maybegc && _s.gc && _s.gcparam === null && now - _s.lastFull >= 15000) {
    _fullGc(now);
  }
}

export function getGcHookState() {
  return {
    gc: !!_s.gc,
    maybegc: !!_s.maybegc,
    minorgc: !!_s.minorgc,
    gcparam: !!_s.gcparam,
    fullGcs: _s.fulls,
    heapBytes: _heapBytes(),
  };
}

export function _resetGcHookForTests() {
  Object.assign(_s, {
    probed: false,
    gc: null,
    maybegc: null,
    minorgc: null,
    gcparam: null,
    lastMaybe: 0,
    lastFull: 0,
    fulls: 0,
    wasLoading: false,
    maxBytes: -1,
    hostManaged: false,
  });
}
