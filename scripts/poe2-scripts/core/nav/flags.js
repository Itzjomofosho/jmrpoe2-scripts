export const NAV_V2_SETTINGS_PLUGIN = 'NavV2';
export const NAV_V2_FLAG_NAMES = Object.freeze([
  'budget',
  'clearance',
  'barriers',
  'routeTracker',
  'stall',
  'coverage',
  'mapperGoTo',
  'mapDone',
]);
export const NAV_V2_DEFAULT_OFF = Object.freeze(['freshInstance', 'exitAvoid']);

const FLAG_CACHE_MS = 1000;
let _reader = null;
let _overrides = null;
const _cache = new Map();

function _clockMs() {
  return Date.now();
}

export function setNavV2FlagReader(fn) {
  _reader = typeof fn === 'function' ? fn : null;
  _cache.clear();
}

export function setNavV2FlagOverrides(map) {
  _overrides = map && typeof map === 'object' ? { ...map } : null;
  _cache.clear();
}

export function invalidateNavV2FlagCache() {
  _cache.clear();
}

export function navV2Enabled(name) {
  const defOn = !NAV_V2_DEFAULT_OFF.includes(name);
  if (_overrides && Object.prototype.hasOwnProperty.call(_overrides, name)) {
    return defOn ? _overrides[name] !== false : _overrides[name] === true;
  }
  if (!_reader) return defOn;
  const now = _clockMs();
  const hit = _cache.get(name);
  if (hit && now - hit.at < FLAG_CACHE_MS && now >= hit.at) return hit.v;
  let v;
  try {
    const r = _reader(NAV_V2_SETTINGS_PLUGIN, name, defOn);
    v = defOn ? r !== false : r === true;
  } catch (_) {
    v = defOn;
  }
  if (hit) {
    hit.v = v;
    hit.at = now;
  } else {
    _cache.set(name, { v, at: now });
  }
  return v;
}
