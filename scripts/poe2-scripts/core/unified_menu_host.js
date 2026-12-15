let _unifiedBoxModeEnabled = true;
let _unifiedHostActive = false;
let _embeddedDepth = 0;
let _suiteHostStarted = false;

let _persistence = null;
let _persistedMapLoaded = false;
let _persistedScopeKey = '';
let _persistedEnabledMap = null;
const _dirtyEnabledKeys = new Map();
let _suiteRevision = 0;

const _sessionResetListeners = new Set();

const ERROR_LOG_THROTTLE_MS = 5000;
const _imguiWritableCache = new WeakMap();

const _suiteModules = new Map();

const _embeddedPlugins = new Map();

const NEXT_WIN_FNS = Object.freeze([
  'setNextWindowPos',
  'setNextWindowSize',
  'setNextWindowSizeConstraints',
  'setNextWindowCollapsed',
  'setNextWindowFocus',
  'setNextWindowBgAlpha',
  'setNextWindowContentSize',
  'setNextWindowScroll',
]);

function noopWindowHint() {}

export function isUnifiedBoxModeEnabled() {
  return _unifiedBoxModeEnabled;
}

export function setUnifiedBoxModeEnabled(enabled) {
  _unifiedBoxModeEnabled = Boolean(enabled);
  return _unifiedBoxModeEnabled;
}

export function isUnifiedMenuHostActive() {
  return _unifiedHostActive;
}

export function setUnifiedMenuHostActive(active) {
  _unifiedHostActive = Boolean(active);
  return _unifiedHostActive;
}

export function shouldDeferStandaloneWindow() {
  return _unifiedBoxModeEnabled && _unifiedHostActive && _embeddedDepth === 0;
}

export function isEmbeddedWindowMode() {
  return _embeddedDepth > 0;
}

export function getSuiteRevision() {
  return _suiteRevision;
}

export function onSessionReset(cb) {
  if (typeof cb !== 'function') return () => {};
  _sessionResetListeners.add(cb);
  return () => {
    _sessionResetListeners.delete(cb);
  };
}

export function emitSessionReset(reason = 'char_switch') {
  for (const cb of _sessionResetListeners) {
    try {
      cb(reason);
    } catch (_) {}
  }
}

export function setSuitePersistence(hooks) {
  _persistence = hooks && typeof hooks === 'object' ? hooks : null;
  _persistedMapLoaded = false;
  _persistedScopeKey = '';
  _persistedEnabledMap = null;
  _dirtyEnabledKeys.clear();
}

function getActivePersistenceScopeKey() {
  if (!_persistence || typeof _persistence.getScopeKey !== 'function') return null;
  try {
    return String(_persistence.getScopeKey() || '').trim();
  } catch (_) {
    return '';
  }
}

function saveEnabledMapSafe() {
  if (!_persistence || typeof _persistence.saveEnabledMap !== 'function') return;
  const scopeKey = getActivePersistenceScopeKey();
  if (scopeKey === '') return;

  const map = _persistedEnabledMap && typeof _persistedEnabledMap === 'object' ? { ..._persistedEnabledMap } : {};
  for (const [k, entry] of _suiteModules.entries()) {
    map[k] = Boolean(entry.enabled);
  }
  _persistedEnabledMap = { ...map };
  try {
    _persistence.saveEnabledMap(map);
  } catch (_) {}
}

export function persistSuiteEnabledMap() {
  saveEnabledMapSafe();
}

export const OOM_ERROR_MESSAGE = 'out of memory';
export const CIRCUIT_MAX_ERRORS = 60;
export const CIRCUIT_WINDOW_MS = 10000;
export const CIRCUIT_SLOW_MAX = 30;
export const CIRCUIT_SLOW_LEAK_MS = 120000;

export const SUITE_ACTION_BANDS = Object.freeze({ SURVIVAL: 0, INTERRUPT: 1, UPKEEP: 2, LOOT: 3, PROGRESS: 4 });
let _actTickSeq = 0;
let _actTickAt = 0;
const ACTION_TICK_LIVE_MS = 100;
let _actSeq = -1;
let _actOwner = '';
let _actBand = 99;
let _holdOwner = '';
let _holdBand = 99;
let _holdUntil = 0;

const _tickPreHooks = [];
const TICK_PRE_HOOK_CAP = 8;

export function registerSuiteTickPreHook(fn) {
  if (typeof fn !== 'function' || _tickPreHooks.indexOf(fn) >= 0) return false;
  if (_tickPreHooks.length >= TICK_PRE_HOOK_CAP) return false;
  _tickPreHooks.push(fn);
  return true;
}

export function runSuiteTickPreHooks(now = Date.now()) {
  for (let i = 0; i < _tickPreHooks.length; i++) {
    try {
      _tickPreHooks[i](now);
    } catch (_) {}
  }
}

export function beginSuiteActionTick() {
  _actTickSeq++;
  _actTickAt = Date.now();
}

function _sameLiveTick(now) {
  return _actSeq === _actTickSeq && _actTickAt > 0 && now >= _actTickAt && now - _actTickAt < ACTION_TICK_LIVE_MS;
}

export function claimSuiteAction(owner, band, holdMs = 0, now = Date.now()) {
  const b = Number(band);
  if (!owner || !Number.isFinite(b)) return true;
  if (_holdOwner && _holdOwner !== owner && now < _holdUntil && _holdBand < b) return false;
  if (_sameLiveTick(now) && _actOwner !== owner && _actBand <= b) return false;
  _actSeq = _actTickSeq;
  _actOwner = owner;
  _actBand = b;
  const h = Number(holdMs) || 0;
  if (h > 0 && (now >= _holdUntil || b <= _holdBand || _holdOwner === owner)) {
    _holdOwner = owner;
    _holdBand = b;
    _holdUntil = now + h;
  }
  return true;
}

export function isSuiteActionBlocked(owner, band, now = Date.now()) {
  const b = Number(band);
  if (!owner || !Number.isFinite(b)) return false;
  if (_holdOwner && _holdOwner !== owner && now < _holdUntil && _holdBand < b) return true;
  return _sameLiveTick(now) && _actOwner !== owner && _actBand <= b;
}

export function releaseSuiteActionHold(owner) {
  if (_holdOwner && _holdOwner === owner) {
    _holdOwner = '';
    _holdBand = 99;
    _holdUntil = 0;
  }
}

export function resetSuiteActionArbiter() {
  _actSeq = -1;
  _actTickAt = 0;
  _actOwner = '';
  _actBand = 99;
  _holdOwner = '';
  _holdBand = 99;
  _holdUntil = 0;
}

export function getSuiteActionState(now = Date.now()) {
  return {
    tick: _actTickSeq,
    owner: _actSeq === _actTickSeq ? _actOwner : '',
    band: _actSeq === _actTickSeq ? _actBand : -1,
    holdOwner: now < _holdUntil ? _holdOwner : '',
    holdBand: now < _holdUntil ? _holdBand : -1,
    holdLeftMs: Math.max(0, _holdUntil - now),
  };
}
const HOOK_RUNTIME = 'runtime';

let _oomSignal = false;
let _oomBlameEntry = null;
let _dispatchLimit = Infinity;
const _memoryPressureClearers = [];

export function isOutOfMemoryError(err) {
  if (err === OOM_ERROR_MESSAGE) return true;
  try {
    return Boolean(err && typeof err === 'object' && err.message === OOM_ERROR_MESSAGE);
  } catch (_) {
    return false;
  }
}

export function consumeSuiteOomSignal() {
  const v = _oomSignal;
  _oomSignal = false;
  return v;
}

export function signalSuiteOom() {
  _oomSignal = true;
}

export function consumeSuiteOomBlame() {
  const e = _oomBlameEntry;
  _oomBlameEntry = null;
  return e ? e.name : '';
}

export function registerMemoryPressureClearer(fn) {
  if (typeof fn !== 'function') return () => {};
  if (_memoryPressureClearers.indexOf(fn) < 0) _memoryPressureClearers.push(fn);
  return () => {
    const idx = _memoryPressureClearers.indexOf(fn);
    if (idx >= 0) _memoryPressureClearers.splice(idx, 1);
  };
}

export function runMemoryPressureClearers() {
  let ran = 0;
  for (let i = 0; i < _memoryPressureClearers.length; i++) {
    try {
      _memoryPressureClearers[i]();
      ran++;
    } catch (_) {}
  }
  return ran;
}

export function setSuiteDispatchLimit(n) {
  const v = Number(n);
  _dispatchLimit = Number.isFinite(v) ? Math.max(0, Math.floor(v)) : Infinity;
}

export function getSuiteDispatchLimit() {
  return _dispatchLimit;
}

export function countDispatchableSuiteModules() {
  let n = 0;
  for (const entry of _suiteModules.values()) {
    if (entry.enabled && !entry.autoDisabled) n++;
  }
  return n;
}

export function getDispatchableSuiteModuleName(index) {
  let n = 0;
  for (const entry of _suiteModules.values()) {
    if (!entry.enabled || entry.autoDisabled) continue;
    if (n === index) return entry.name;
    n++;
  }
  return '';
}

function autoDisableEntry(entry, reason) {
  if (!entry || entry.autoDisabled) return;
  entry.autoDisabled = true;
  entry.autoDisabledReason = reason;
  entry.autoDisabledAt = Date.now();
  _suiteRevision++;
  if (typeof console !== 'undefined' && typeof console.warn === 'function') {
    console.warn('[SuiteHost] module auto-disabled: ' + entry.name + ' (' + reason + ')');
  }
  if (entry.started) {
    entry.started = false;
    invokeModuleLifecycle(entry, 'onDisable');
  }
}

export function autoDisableSuiteModule(name, reason = 'manual') {
  const entry = _suiteModules.get(String(name || '').trim());
  if (!entry) return false;
  autoDisableEntry(entry, String(reason || 'manual').slice(0, 180));
  return true;
}

export function isSuiteModuleAutoDisabled(name) {
  const entry = _suiteModules.get(String(name || '').trim());
  return Boolean(entry && entry.autoDisabled);
}

export function reEnableSuiteModule(name) {
  const entry = _suiteModules.get(String(name || '').trim());
  if (!entry) return false;
  const was = Boolean(entry.autoDisabled);
  entry.autoDisabled = false;
  entry.autoDisabledReason = '';
  entry.autoDisabledAt = 0;
  entry._errWindowStart = 0;
  entry._errWindowCount = 0;
  entry._slowLevel = 0;
  entry._slowAt = 0;
  if (was) _suiteRevision++;
  return was;
}

export function reEnableAllSuiteModules() {
  let n = 0;
  for (const entry of _suiteModules.values()) {
    if (entry.autoDisabled && reEnableSuiteModule(entry.name)) n++;
  }
  return n;
}

function recordEntryError(entry, hookName, err) {
  if (!entry) return;
  entry.errorCount = (entry.errorCount || 0) + 1;
  if (isOutOfMemoryError(err)) {
    _oomSignal = true;
    _oomBlameEntry = entry;
    entry.lastError = OOM_ERROR_MESSAGE;
    entry.lastErrorHook = typeof hookName === 'string' ? hookName : HOOK_RUNTIME;
    entry.lastErrorAt = Date.now();
    return;
  }
  const rawMsg = err && typeof err === 'object' && err.message ? String(err.message) : String(err || 'Unknown error');
  entry.lastError = rawMsg.slice(0, 180);
  entry.lastErrorHook = String(hookName || HOOK_RUNTIME);
  const now = Date.now();
  entry.lastErrorAt = now;
  if (!entry._errWindowStart || now - entry._errWindowStart > CIRCUIT_WINDOW_MS || now < entry._errWindowStart) {
    entry._errWindowStart = now;
    entry._errWindowCount = 0;
  }
  entry._errWindowCount = (entry._errWindowCount || 0) + 1;
  if (entry._errWindowCount >= CIRCUIT_MAX_ERRORS) {
    autoDisableEntry(entry, entry.lastErrorHook + ': ' + entry.lastError);
    return;
  }
  const last = entry._slowAt || 0;
  if (last > 0 && now >= last && now - last < CIRCUIT_WINDOW_MS) return;
  const leaked = last > 0 && now > last ? (now - last) / CIRCUIT_SLOW_LEAK_MS : 0;
  entry._slowLevel = Math.max(0, (entry._slowLevel || 0) - leaked) + 1;
  entry._slowAt = now;
  if (entry._slowLevel >= CIRCUIT_SLOW_MAX) {
    autoDisableEntry(entry, 'repeated errors (' + entry.lastErrorHook + ': ' + entry.lastError + ')');
  }
}

export function recordSuiteModuleError(name, hookName, err) {
  const entry = _suiteModules.get(String(name || '').trim());
  if (!entry) return false;
  recordEntryError(entry, hookName, err);
  return true;
}

export function getSuiteModuleErrorCount(name) {
  const entry = _suiteModules.get(String(name || '').trim());
  return entry ? entry.errorCount || 0 : 0;
}

export function getSuiteModuleHealth(name) {
  const entry = _suiteModules.get(String(name || '').trim());
  if (!entry) return null;
  return {
    errorCount: entry.errorCount || 0,
    lastError: entry.lastError || '',
    lastErrorHook: entry.lastErrorHook || '',
    lastErrorAt: entry.lastErrorAt || 0,
    autoDisabled: Boolean(entry.autoDisabled),
    autoDisabledReason: entry.autoDisabledReason || '',
  };
}

export function clearSuiteModuleError(name) {
  const entry = _suiteModules.get(String(name || '').trim());
  if (!entry) return false;
  entry.errorCount = 0;
  entry.lastError = '';
  entry.lastErrorHook = '';
  entry.lastErrorAt = 0;
  return true;
}

export function listSuiteModuleErrors() {
  const out = [];
  for (const entry of _suiteModules.values()) {
    if (entry.errorCount > 0) {
      out.push({
        name: entry.name,
        errorCount: entry.errorCount,
        lastError: entry.lastError || '',
        lastErrorHook: entry.lastErrorHook || '',
        lastErrorAt: entry.lastErrorAt || 0,
      });
    }
  }
  return out;
}

export function clearAllSuiteModuleErrors() {
  let cleared = 0;
  for (const entry of _suiteModules.values()) {
    if (entry.errorCount > 0) {
      entry.errorCount = 0;
      entry.lastError = '';
      entry.lastErrorHook = '';
      entry.lastErrorAt = 0;
      cleared++;
    }
  }
  return cleared;
}

function logEntryErrorThrottled(entry, hookName, err) {
  const now = Date.now();
  const prevAt = entry?._lastErrLogAt || 0;
  if (entry && now >= prevAt && now - prevAt < ERROR_LOG_THROTTLE_MS) return;
  if (entry) entry._lastErrLogAt = now;
  if (isOutOfMemoryError(err)) return;
  if (typeof console !== 'undefined' && typeof console.error === 'function') {
    console.error(`[SuiteHost] ${entry ? entry.name : '?'}.${hookName}() error:`, err);
  }
}

function invokeModuleLifecycle(entry, hookName) {
  const fn = entry?.plugin?.[hookName];
  if (typeof fn !== 'function') return;
  try {
    fn.call(entry.plugin);
  } catch (e) {
    recordEntryError(entry, hookName, e);
    logEntryErrorThrottled(entry, hookName, e);
  }
}

export function registerSuiteModule(name, pluginObj, defaultEnabled = false, meta = {}) {
  const key = String(name || '').trim();
  if (!key || !pluginObj || typeof pluginObj !== 'object') return false;
  const prev = _suiteModules.get(key);
  if (prev && prev.started) {
    prev.started = false;
    invokeModuleLifecycle(prev, 'onDisable');
  }
  const drawFn =
    typeof meta?.drawUI === 'function'
      ? meta.drawUI
      : typeof pluginObj.onDrawUI === 'function'
        ? () => pluginObj.onDrawUI()
        : null;
  let initialEnabled = Boolean(defaultEnabled);
  if (_dirtyEnabledKeys.has(key)) {
    initialEnabled = Boolean(_dirtyEnabledKeys.get(key));
  } else if (_persistedEnabledMap && typeof _persistedEnabledMap[key] === 'boolean') {
    initialEnabled = _persistedEnabledMap[key];
  } else if (_persistedMapLoaded && _persistence && typeof _persistence.loadEnabledMap === 'function') {
    try {
      const saved = _persistence.loadEnabledMap();
      if (saved && typeof saved === 'object') {
        _persistedEnabledMap = { ...saved };
        if (typeof saved[key] === 'boolean') {
          initialEnabled = saved[key];
        }
      }
    } catch (_) {}
  }
  const entry = {
    name: key,
    plugin: pluginObj,
    enabled: initialEnabled,
    defaultEnabled: Boolean(defaultEnabled),
    started: false,
    community: Boolean(meta?.community ?? pluginObj.community),
    author: String(meta?.author ?? pluginObj.author ?? ''),
    description: String(meta?.description ?? pluginObj.description ?? ''),
    drawUI: drawFn,
    errorCount: 0,
    lastError: '',
    lastErrorHook: '',
    lastErrorAt: 0,
    _lastErrLogAt: 0,
    autoDisabled: false,
    autoDisabledReason: '',
    autoDisabledAt: 0,
    _errWindowStart: 0,
    _errWindowCount: 0,
    _tickSpan: `${key}.onTick`,
    _drawSpan: `${key}.onDraw`,
  };
  _suiteModules.set(key, entry);
  _suiteRevision++;
  if (drawFn) {
    registerEmbeddedPluginUI(key, drawFn, {
      community: entry.community,
      author: entry.author,
      description: entry.description,
    });
  } else {
    _embeddedPlugins.delete(key);
  }
  if (_suiteHostStarted && entry.enabled && !entry.started) {
    entry.started = true;
    invokeModuleLifecycle(entry, 'onEnable');
  }
  return true;
}

export function clearSuiteModules() {
  stopSuiteHost();
  _suiteModules.clear();
  _embeddedPlugins.clear();
  _persistedMapLoaded = false;
  _persistedScopeKey = '';
  _persistedEnabledMap = null;
  _dirtyEnabledKeys.clear();
  _suiteRevision++;
}

export function hasSuiteModule(name) {
  return _suiteModules.has(String(name || '').trim());
}

export function getSuiteModule(name) {
  return _suiteModules.get(String(name || '').trim()) || null;
}

export function listSuiteModules() {
  return Array.from(_suiteModules.keys());
}

export function isSuiteModuleEnabled(name) {
  const key = String(name || '').trim();
  if (!key) return false;
  const entry = _suiteModules.get(key);
  if (entry) return Boolean(entry.enabled);
  if (typeof Plugins !== 'undefined' && typeof Plugins.isEnabled === 'function') {
    try {
      return Boolean(Plugins.isEnabled(key));
    } catch (_) {
      return false;
    }
  }
  return false;
}

export function setSuiteModuleEnabled(name, enabled, opts = null) {
  const key = String(name || '').trim();
  if (!key) return false;
  const next = Boolean(enabled);
  const entry = _suiteModules.get(key);
  if (entry) {
    const prev = Boolean(entry.enabled);
    entry.enabled = next;
    if (next && !prev && entry.autoDisabled) {
      entry.autoDisabled = false;
      entry.autoDisabledReason = '';
      entry.autoDisabledAt = 0;
      entry._errWindowStart = 0;
      entry._errWindowCount = 0;
      entry._slowLevel = 0;
      entry._slowAt = 0;
    }
    if (_suiteHostStarted) {
      if (next && !entry.started) {
        entry.started = true;
        invokeModuleLifecycle(entry, 'onEnable');
      } else if (!next && entry.started) {
        entry.started = false;
        invokeModuleLifecycle(entry, 'onDisable');
      }
    } else if (prev !== next && !next && entry.started) {
      entry.started = false;
      invokeModuleLifecycle(entry, 'onDisable');
    }
    if (prev !== next) {
      _suiteRevision++;
      if (!opts || opts.persist !== false) {
        const scopeKey = getActivePersistenceScopeKey();
        if (scopeKey === '') {
          _dirtyEnabledKeys.set(key, next);
        } else {
          _dirtyEnabledKeys.delete(key);
          saveEnabledMapSafe();
        }
      }
    }
    return true;
  }
  if (typeof Plugins !== 'undefined' && typeof Plugins.enable === 'function') {
    try {
      const res = Plugins.enable(key, next);
      return res === undefined ? true : Boolean(res);
    } catch (_) {
      return false;
    }
  }
  return false;
}

export function setSuiteModulesEnabledBatch(updates) {
  const pairs = Array.isArray(updates)
    ? updates
    : updates && typeof updates === 'object'
      ? Object.entries(updates)
      : [];
  if (pairs.length === 0) return 0;

  const scopeKey = getActivePersistenceScopeKey();
  let applied = 0;
  for (let i = 0; i < pairs.length; i++) {
    const pair = pairs[i];
    if (!pair) continue;
    const key = String(pair[0] || '').trim();
    if (!key) continue;
    const next = Boolean(pair[1]);
    if (setSuiteModuleEnabled(key, next, { persist: false })) {
      applied++;
      if (_suiteModules.has(key)) {
        if (scopeKey === '') {
          _dirtyEnabledKeys.set(key, next);
        } else {
          _dirtyEnabledKeys.delete(key);
        }
      }
    }
  }
  if (applied > 0 && scopeKey !== '') {
    saveEnabledMapSafe();
  }
  return applied;
}

export function getSuiteModuleInfo(name) {
  const key = String(name || '').trim();
  const entry = _suiteModules.get(key);
  if (entry) {
    return {
      author: entry.author,
      description: entry.description,
      community: entry.community,
      enabled: Boolean(entry.enabled),
    };
  }
  if (typeof Plugins !== 'undefined' && typeof Plugins.getInfo === 'function') {
    try {
      return Plugins.getInfo(key) || { author: '', description: '', community: false, enabled: false };
    } catch (_) {
      return { author: '', description: '', community: false, enabled: false };
    }
  }
  return { author: '', description: '', community: false, enabled: false };
}

export function syncSuiteModulesFromPersistence(force = false) {
  if (!_persistence || typeof _persistence.loadEnabledMap !== 'function') return false;

  const hasScopeFn = typeof _persistence.getScopeKey === 'function';
  let scopeKey = '';
  if (hasScopeFn) {
    try {
      scopeKey = String(_persistence.getScopeKey() || '').trim();
    } catch (_) {
      scopeKey = '';
    }
    if (!scopeKey) return false;
    if (_persistedMapLoaded && !force && scopeKey === _persistedScopeKey) {
      if (_dirtyEnabledKeys.size > 0) {
        for (const [dk, dv] of _dirtyEnabledKeys.entries()) {
          if (_suiteModules.has(dk)) setSuiteModuleEnabled(dk, dv, { persist: false });
        }
        _dirtyEnabledKeys.clear();
        saveEnabledMapSafe();
        return true;
      }
      return false;
    }
  } else if (_persistedMapLoaded && !force) {
    return false;
  }

  let saved;
  try {
    saved = _persistence.loadEnabledMap();
  } catch (_) {
    saved = null;
  }

  const switchedCharacter = hasScopeFn && Boolean(_persistedScopeKey) && _persistedScopeKey !== scopeKey;
  if (hasScopeFn) {
    _persistedScopeKey = scopeKey;
    _persistedMapLoaded = true;
  } else if (saved && typeof saved === 'object') {
    _persistedMapLoaded = true;
  }

  _persistedEnabledMap = saved && typeof saved === 'object' ? { ...saved } : null;

  if (switchedCharacter) {
    _dirtyEnabledKeys.clear();
    emitSessionReset('char_switch');
  }

  if (!saved || typeof saved !== 'object') {
    let changed = false;
    if (switchedCharacter) {
      for (const [key, entry] of _suiteModules.entries()) {
        const want = Boolean(entry.defaultEnabled);
        if (entry.enabled !== want) {
          setSuiteModuleEnabled(key, want, { persist: false });
          changed = true;
        }
      }
    }
    if (_dirtyEnabledKeys.size > 0) {
      for (const [dk, dv] of _dirtyEnabledKeys.entries()) {
        if (_suiteModules.has(dk)) setSuiteModuleEnabled(dk, dv, { persist: false });
      }
      _dirtyEnabledKeys.clear();
      saveEnabledMapSafe();
      changed = true;
    }
    return changed;
  }

  for (const [key, entry] of _suiteModules.entries()) {
    const hasSavedKey = Object.prototype.hasOwnProperty.call(saved, key) && typeof saved[key] === 'boolean';
    if (hasSavedKey) {
      const want = saved[key];
      if (entry.enabled !== want) {
        setSuiteModuleEnabled(key, want, { persist: false });
      }
    } else if (switchedCharacter) {
      const want = Boolean(entry.defaultEnabled);
      if (entry.enabled !== want) {
        setSuiteModuleEnabled(key, want, { persist: false });
      }
    }
  }
  if (_dirtyEnabledKeys.size > 0) {
    for (const [dk, dv] of _dirtyEnabledKeys.entries()) {
      if (_suiteModules.has(dk)) setSuiteModuleEnabled(dk, dv, { persist: false });
    }
    _dirtyEnabledKeys.clear();
    saveEnabledMapSafe();
  }
  return true;
}

export function isSuiteHostStarted() {
  return _suiteHostStarted;
}

export function startSuiteHost() {
  _unifiedHostActive = true;
  if (_suiteHostStarted) return;
  _suiteHostStarted = true;
  for (const entry of _suiteModules.values()) {
    if (entry.enabled && !entry.started) {
      entry.started = true;
      invokeModuleLifecycle(entry, 'onEnable');
    }
  }
}

export function stopSuiteHost() {
  _unifiedHostActive = false;
  if (!_suiteHostStarted) return;
  _suiteHostStarted = false;
  for (const entry of _suiteModules.values()) {
    if (entry.started) {
      entry.started = false;
      invokeModuleLifecycle(entry, 'onDisable');
    }
  }
}

export function tickEnabledSuiteModules(profiler = null) {
  const useProf = Boolean(profiler && profiler.enabled && typeof profiler._measureInvoke0 === 'function');
  let dispatched = 0;
  runSuiteTickPreHooks(Date.now());
  beginSuiteActionTick();
  for (const entry of _suiteModules.values()) {
    if (!entry.enabled || entry.autoDisabled) continue;
    if (dispatched >= _dispatchLimit) break;
    dispatched++;
    if (!entry.started && _suiteHostStarted) {
      entry.started = true;
      invokeModuleLifecycle(entry, 'onEnable');
    }
    const fn = entry.plugin?.onTick;
    if (typeof fn !== 'function') continue;
    try {
      if (useProf) {
        profiler._measureInvoke0(entry._tickSpan, fn, entry.plugin, entry.name, 'onTick');
      } else {
        fn.call(entry.plugin);
      }
    } catch (e) {
      recordEntryError(entry, 'onTick', e);
      logEntryErrorThrottled(entry, 'onTick', e);
    }
  }
}

export function drawEnabledSuiteModules(profiler = null) {
  const useProf = Boolean(profiler && profiler.enabled && typeof profiler._measureInvoke0 === 'function');
  let dispatched = 0;
  for (const entry of _suiteModules.values()) {
    if (!entry.enabled || entry.autoDisabled) continue;
    if (dispatched >= _dispatchLimit) break;
    dispatched++;
    if (_suiteHostStarted && !entry.started) continue;
    const fn = entry.plugin?.onDraw;
    if (typeof fn !== 'function') continue;
    try {
      if (useProf) {
        profiler._measureInvoke0(entry._drawSpan, fn, entry.plugin, entry.name, 'onDraw');
      } else {
        fn.call(entry.plugin);
      }
    } catch (e) {
      recordEntryError(entry, 'onDraw', e);
      logEntryErrorThrottled(entry, 'onDraw', e);
    }
  }
}

export function registerEmbeddedPluginUI(name, drawUI, meta = {}) {
  const key = String(name || '').trim();
  if (!key || typeof drawUI !== 'function') return false;
  _embeddedPlugins.set(key, {
    name: key,
    drawUI,
    community: Boolean(meta?.community),
    author: String(meta?.author || ''),
    description: String(meta?.description || ''),
  });
  return true;
}

export function getEmbeddedPluginUI(name) {
  return _embeddedPlugins.get(String(name || '').trim()) || null;
}

export function listEmbeddedPluginUIs() {
  return Array.from(_embeddedPlugins.values());
}

export function clearEmbeddedPluginUIs() {
  _embeddedPlugins.clear();
}

function isImGuiHintWritable(ImGuiObj) {
  if (!ImGuiObj || typeof ImGuiObj !== 'object') return false;
  if (_imguiWritableCache.has(ImGuiObj)) return _imguiWritableCache.get(ImGuiObj);
  let writable = false;
  for (let i = 0; i < NEXT_WIN_FNS.length; i++) {
    const k = NEXT_WIN_FNS[i];
    if (typeof ImGuiObj[k] !== 'function') continue;
    const orig = ImGuiObj[k];
    try {
      ImGuiObj[k] = noopWindowHint;
      if (ImGuiObj[k] === noopWindowHint) {
        writable = true;
        ImGuiObj[k] = orig;
      }
    } catch (_) {
      writable = false;
    }
    break;
  }
  _imguiWritableCache.set(ImGuiObj, writable);
  return writable;
}

const _savedHintKeys = [];
const _savedHintOrigs = [];
let _patchedHintImGuiObj = null;
let _savedHintN = 0;
let _savedHintBusy = false;

export function runEmbeddedPluginUI(ImGuiObj, pluginName, drawFnOverride = null) {
  const key = String(pluginName || '').trim();
  const entry = _embeddedPlugins.get(key) || _suiteModules.get(key);
  const fn = typeof drawFnOverride === 'function' ? drawFnOverride : entry?.drawUI;
  if (typeof fn !== 'function') return false;

  let patchedShared = false;
  let localKeys = null;
  let localOrigs = null;
  if (isImGuiHintWritable(ImGuiObj) && (_embeddedDepth === 0 || _patchedHintImGuiObj !== ImGuiObj)) {
    const useShared = _embeddedDepth === 0 && !_savedHintBusy;
    if (useShared) _savedHintN = 0;
    const dstKeys = useShared ? _savedHintKeys : (localKeys = []);
    const dstOrigs = useShared ? _savedHintOrigs : (localOrigs = []);
    for (let i = 0; i < NEXT_WIN_FNS.length; i++) {
      const k = NEXT_WIN_FNS[i];
      if (typeof ImGuiObj[k] === 'function') {
        const orig = ImGuiObj[k];
        if (orig === noopWindowHint) continue;
        try {
          ImGuiObj[k] = noopWindowHint;
          if (ImGuiObj[k] === noopWindowHint) {
            if (useShared) {
              dstKeys[_savedHintN] = k;
              dstOrigs[_savedHintN] = orig;
              _savedHintN++;
            } else {
              dstKeys.push(k);
              dstOrigs.push(orig);
            }
          }
        } catch (_) {}
      }
    }
    if (useShared) {
      _savedHintBusy = true;
      patchedShared = true;
      _patchedHintImGuiObj = ImGuiObj;
    }
  }

  const hasId = Boolean(ImGuiObj && typeof ImGuiObj.pushID === 'function' && typeof ImGuiObj.popID === 'function');
  let depthInc = false;
  let pushedId = false;
  try {
    _embeddedDepth++;
    depthInc = true;
    if (hasId) {
      ImGuiObj.pushID(`umh_${key || 'plugin'}`);
      pushedId = true;
    }
    fn();
    return true;
  } finally {
    if (pushedId) {
      try {
        ImGuiObj.popID();
      } catch (_) {}
    }
    if (depthInc) _embeddedDepth = Math.max(0, _embeddedDepth - 1);
    if (patchedShared) {
      for (let i = 0; i < _savedHintN; i++) {
        try {
          ImGuiObj[_savedHintKeys[i]] = _savedHintOrigs[i];
        } catch (_) {}
        _savedHintOrigs[i] = null;
      }
      _savedHintN = 0;
      _savedHintBusy = false;
      _patchedHintImGuiObj = null;
    } else if (localKeys && localOrigs) {
      for (let i = 0; i < localKeys.length; i++) {
        try {
          ImGuiObj[localKeys[i]] = localOrigs[i];
        } catch (_) {}
      }
    }
  }
}

let _squareDrawerNavigator = null;
const _pendingModuleTab = new Map();

export function setSquareDrawerNavigator(fn) {
  _squareDrawerNavigator = typeof fn === 'function' ? fn : null;
}

export function consumePendingSuiteModuleTab(moduleName) {
  const key = String(moduleName || '').trim();
  if (!key || !_pendingModuleTab.has(key)) return null;
  const idx = _pendingModuleTab.get(key);
  _pendingModuleTab.delete(key);
  return typeof idx === 'number' && Number.isInteger(idx) ? idx : null;
}

export function requestOpenSuiteModule(moduleName, opts = null) {
  const key = String(moduleName || '').trim();
  if (!key || !_squareDrawerNavigator) return false;
  const hasTab = Boolean(opts && Number.isInteger(opts.tabIndex));
  const prevTab = hasTab && _pendingModuleTab.has(key) ? _pendingModuleTab.get(key) : undefined;
  if (hasTab) {
    _pendingModuleTab.set(key, opts.tabIndex);
  }
  try {
    const ok = Boolean(_squareDrawerNavigator(key, opts));
    if (!ok && hasTab) {
      if (prevTab !== undefined) _pendingModuleTab.set(key, prevTab);
      else _pendingModuleTab.delete(key);
    }
    return ok;
  } catch (_) {
    if (hasTab) {
      if (prevTab !== undefined) _pendingModuleTab.set(key, prevTab);
      else _pendingModuleTab.delete(key);
    }
    return false;
  }
}

export default {
  isUnifiedBoxModeEnabled,
  setUnifiedBoxModeEnabled,
  isUnifiedMenuHostActive,
  setUnifiedMenuHostActive,
  shouldDeferStandaloneWindow,
  isEmbeddedWindowMode,
  setSquareDrawerNavigator,
  consumePendingSuiteModuleTab,
  requestOpenSuiteModule,
  getSuiteRevision,
  onSessionReset,
  emitSessionReset,
  setSuitePersistence,
  registerSuiteModule,
  clearSuiteModules,
  hasSuiteModule,
  getSuiteModule,
  listSuiteModules,
  isSuiteModuleEnabled,
  setSuiteModuleEnabled,
  setSuiteModulesEnabledBatch,
  persistSuiteEnabledMap,
  recordSuiteModuleError,
  getSuiteModuleHealth,
  clearSuiteModuleError,
  listSuiteModuleErrors,
  clearAllSuiteModuleErrors,
  getSuiteModuleInfo,
  syncSuiteModulesFromPersistence,
  isSuiteHostStarted,
  startSuiteHost,
  stopSuiteHost,
  tickEnabledSuiteModules,
  drawEnabledSuiteModules,
  registerEmbeddedPluginUI,
  getEmbeddedPluginUI,
  listEmbeddedPluginUIs,
  clearEmbeddedPluginUIs,
  runEmbeddedPluginUI,
  isOutOfMemoryError,
  consumeSuiteOomSignal,
  signalSuiteOom,
  consumeSuiteOomBlame,
  registerMemoryPressureClearer,
  runMemoryPressureClearers,
  setSuiteDispatchLimit,
  getSuiteDispatchLimit,
  countDispatchableSuiteModules,
  getDispatchableSuiteModuleName,
  autoDisableSuiteModule,
  isSuiteModuleAutoDisabled,
  reEnableSuiteModule,
  reEnableAllSuiteModules,
};
