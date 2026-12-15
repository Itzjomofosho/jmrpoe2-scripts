import { createSafeStore, deepClone } from './core/safe_store.js';
import { readGameStateIndex } from './core/offsets.js';
import { POE2Cache } from './poe2_cache.js';
import { onSessionReset } from './core/unified_menu_host.js';

const settingsPath = '../../data/settings.json';
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_PENDING_EDITS = 512;

let _lastKnownPlayerName = null;
const _pendingEdits = [];
const _pluginRevisions = new Map();

function bumpPluginRevision(pluginName) {
  if (!isSafeKey(pluginName)) return;
  _pluginRevisions.set(pluginName, (_pluginRevisions.get(pluginName) || 0) + 1);
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date) && !(v instanceof RegExp);
}

function isSafeKey(k) {
  return typeof k === 'string' && k.length > 0 && !FORBIDDEN_KEYS.has(k);
}

function normalizeSettingsRoot(root) {
  const out = isPlainObject(root) ? root : {};
  if (!isPlainObject(out.players)) {
    out.players = {};
  }
  return out;
}

export function coerceScalarToDefaultType(val, defVal) {
  if (typeof val !== 'string') return val;
  if (typeof defVal === 'boolean') {
    const s = val.trim().toLowerCase();
    if (s === 'true') return true;
    if (s === 'false') return false;
    return val;
  }
  if (typeof defVal === 'number') {
    const s = val.trim();
    if (s !== '' && Number.isFinite(Number(s))) return Number(s);
  }
  return val;
}

function deepMergeDefaults(target, defaults, depth = 0) {
  if (!isPlainObject(target) || !isPlainObject(defaults) || depth > 12) return false;
  let changed = false;
  const keys = Object.keys(defaults);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (!isSafeKey(key)) continue;
    const defVal = defaults[key];
    if (!Object.prototype.hasOwnProperty.call(target, key) || target[key] === undefined) {
      target[key] = deepClone(defVal);
      changed = true;
    } else if (isPlainObject(target[key]) && isPlainObject(defVal)) {
      if (deepMergeDefaults(target[key], defVal, depth + 1)) {
        changed = true;
      }
    } else {
      const fixed = coerceScalarToDefaultType(target[key], defVal);
      if (fixed !== target[key]) {
        target[key] = fixed;
        changed = true;
      }
    }
  }
  return changed;
}

const store = createSafeStore({
  path: settingsPath,
  defaults: { players: {} },
  debounceMs: 500,
  validate: normalizeSettingsRoot,
});

function getRawGameStateIndex() {
  return readGameStateIndex(POE2Cache.getRawPOE2());
}

function sanitizePlayerName(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    trimmed.startsWith('Metadata/') ||
    trimmed.indexOf('/') !== -1 ||
    trimmed.indexOf('\\') !== -1 ||
    !isSafeKey(trimmed)
  ) {
    return null;
  }
  return trimmed;
}

function getCurrentPlayerName() {
  try {
    const gs = getRawGameStateIndex();
    if (gs !== null && gs !== 4) {
      if (gs <= 2 || gs > 4) {
        _lastKnownPlayerName = null;
      }
      return null;
    }
    const player = POE2Cache.getLocalPlayer();
    if (!player) return null;
    const validPrimary = sanitizePlayerName(player.playerName);
    if (validPrimary) {
      _lastKnownPlayerName = validPrimary;
      return validPrimary;
    }
    const validFallback = sanitizePlayerName(player.name);
    if (validFallback) {
      _lastKnownPlayerName = validFallback;
      return validFallback;
    }
  } catch (_) {}
  return null;
}

function ensurePluginContainer(playerName, pluginName) {
  const root = store.get();
  normalizeSettingsRoot(root);
  if (!isPlainObject(root.players[playerName])) {
    root.players[playerName] = {};
  }
  if (!isPlainObject(root.players[playerName][pluginName])) {
    root.players[playerName][pluginName] = {};
  }
  return root.players[playerName][pluginName];
}

function queuePendingEdit(pluginName, key, value, bump = true) {
  for (let i = 0; i < _pendingEdits.length; i++) {
    if (_pendingEdits[i].pluginName === pluginName && _pendingEdits[i].key === key) {
      _pendingEdits[i].value = deepClone(value);
      if (bump) bumpPluginRevision(pluginName);
      return true;
    }
  }
  if (_pendingEdits.length >= MAX_PENDING_EDITS) {
    _pendingEdits.shift();
  }
  _pendingEdits.push({ pluginName, key, value: deepClone(value) });
  if (bump) bumpPluginRevision(pluginName);
  return true;
}

function applyPendingEditsForPlayer(playerName) {
  if (!playerName || _pendingEdits.length === 0) return false;
  let applied = false;
  const touchedPlugins = new Set();
  const queued = _pendingEdits.splice(0, _pendingEdits.length);
  for (let i = 0; i < queued.length; i++) {
    const item = queued[i];
    if (!item || !isSafeKey(item.pluginName) || !isSafeKey(item.key)) continue;
    const container = ensurePluginContainer(playerName, item.pluginName);
    container[item.key] = item.value;
    touchedPlugins.add(item.pluginName);
    applied = true;
  }
  if (applied) {
    for (const p of touchedPlugins) bumpPluginRevision(p);
    store.markDirty();
  }
  return applied;
}

if (typeof globalThis.__poe2SettingsAreaUnsub === 'function') {
  try {
    globalThis.__poe2SettingsAreaUnsub();
  } catch (_) {}
}
globalThis.__poe2SettingsAreaUnsub = POE2Cache.onAreaChange(() => {
  const playerName = getCurrentPlayerName();
  if (playerName) {
    applyPendingEditsForPlayer(playerName);
  }
});

let _globalRevision = 0;

onSessionReset((reason) => {
  _lastKnownPlayerName = null;
  _globalRevision += 1;
  if (reason === 'logout' || reason === 'char_switch') {
    _pendingEdits.length = 0;
  }
});

export const Settings = {
  get(pluginName, defaultSettings = {}) {
    return this.getPluginSettings(pluginName, defaultSettings);
  },

  peek(pluginName, key, fallback = undefined) {
    if (!isSafeKey(pluginName) || !isSafeKey(key)) return fallback;
    for (let i = _pendingEdits.length - 1; i >= 0; i--) {
      const pe = _pendingEdits[i];
      if (pe.pluginName === pluginName && pe.key === key) {
        return pe.value !== undefined ? pe.value : fallback;
      }
    }
    const livePlayer = getCurrentPlayerName();
    const playerName = livePlayer || (POE2Cache.inLoadingTransition ? _lastKnownPlayerName : null);
    if (!playerName) return fallback;
    const root = store.get();
    const container = isPlainObject(root?.players?.[playerName]?.[pluginName])
      ? root.players[playerName][pluginName]
      : null;
    if (!container || !Object.prototype.hasOwnProperty.call(container, key) || container[key] === undefined) {
      return fallback;
    }
    return container[key];
  },

  getRevision(pluginName) {
    if (!isSafeKey(pluginName)) return 0;
    return (_pluginRevisions.get(pluginName) || 0) + _globalRevision;
  },

  getValidPlayerName(player) {
    return sanitizePlayerName(player?.playerName);
  },

  set(pluginName, key, value) {
    return this.setSetting(pluginName, key, value);
  },

  setMultiple(pluginName, settingsObj) {
    return this.setSettings(pluginName, settingsObj);
  },

  getPluginSettings(pluginName, defaultSettings = {}) {
    const defaults = isPlainObject(defaultSettings) ? defaultSettings : {};
    if (!isSafeKey(pluginName)) {
      return deepClone(defaults);
    }
    const livePlayer = getCurrentPlayerName();
    const playerName = livePlayer || (POE2Cache.inLoadingTransition ? _lastKnownPlayerName : null);
    if (!playerName) {
      const merged = deepClone(defaults);
      for (let i = 0; i < _pendingEdits.length; i++) {
        const pe = _pendingEdits[i];
        if (pe.pluginName === pluginName && isSafeKey(pe.key)) {
          merged[pe.key] = deepClone(pe.value);
        }
      }
      return merged;
    }

    applyPendingEditsForPlayer(playerName);

    const root = store.get();
    normalizeSettingsRoot(root);

    let dirty = false;
    if (!isPlainObject(root.players[playerName])) {
      root.players[playerName] = {};
      dirty = true;
    }

    if (!isPlainObject(root.players[playerName][pluginName])) {
      root.players[playerName][pluginName] = deepClone(defaults);
      dirty = true;
    } else if (deepMergeDefaults(root.players[playerName][pluginName], defaults)) {
      dirty = true;
    }

    if (dirty) {
      store.markDirty();
    }

    return deepClone(root.players[playerName][pluginName]);
  },

  setSetting(pluginName, key, value) {
    if (!isSafeKey(pluginName) || !isSafeKey(key)) {
      return false;
    }
    const livePlayer = getCurrentPlayerName();
    const targetPlayer = livePlayer || (POE2Cache.inLoadingTransition ? _lastKnownPlayerName : null);
    if (!targetPlayer) {
      queuePendingEdit(pluginName, key, value);
      return true;
    }

    applyPendingEditsForPlayer(targetPlayer);
    const pluginSettings = ensurePluginContainer(targetPlayer, pluginName);
    if (
      (value === null || typeof value !== 'object') &&
      Object.prototype.hasOwnProperty.call(pluginSettings, key) &&
      Object.is(pluginSettings[key], value)
    ) {
      return true;
    }
    pluginSettings[key] = deepClone(value);
    bumpPluginRevision(pluginName);
    store.markDirty();
    return true;
  },

  setSettings(pluginName, newSettings) {
    if (!isSafeKey(pluginName) || !isPlainObject(newSettings)) {
      return false;
    }
    const livePlayer = getCurrentPlayerName();
    const targetPlayer = livePlayer || (POE2Cache.inLoadingTransition ? _lastKnownPlayerName : null);
    const keys = Object.keys(newSettings);
    if (!targetPlayer) {
      let queued = false;
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i];
        if (!isSafeKey(key)) continue;
        queuePendingEdit(pluginName, key, newSettings[key], false);
        queued = true;
      }
      if (queued) bumpPluginRevision(pluginName);
      return true;
    }

    applyPendingEditsForPlayer(targetPlayer);
    const pluginSettings = ensurePluginContainer(targetPlayer, pluginName);
    let anyChanged = false;
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      if (!isSafeKey(key)) continue;
      const nextVal = newSettings[key];
      if (
        (nextVal === null || typeof nextVal !== 'object') &&
        Object.prototype.hasOwnProperty.call(pluginSettings, key) &&
        Object.is(pluginSettings[key], nextVal)
      ) {
        continue;
      }
      pluginSettings[key] = deepClone(nextVal);
      anyChanged = true;
    }
    if (!anyChanged) return true;
    bumpPluginRevision(pluginName);
    store.markDirty();
    return true;
  },

  setSettingsForPlayer(playerName, pluginName, newSettings) {
    const target = sanitizePlayerName(playerName);
    if (!target || !isSafeKey(pluginName) || !isPlainObject(newSettings)) return false;
    const pluginSettings = ensurePluginContainer(target, pluginName);
    const keys = Object.keys(newSettings);
    let anyChanged = false;
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      if (!isSafeKey(key)) continue;
      const nextVal = newSettings[key];
      if (
        (nextVal === null || typeof nextVal !== 'object') &&
        Object.prototype.hasOwnProperty.call(pluginSettings, key) &&
        Object.is(pluginSettings[key], nextVal)
      ) {
        continue;
      }
      pluginSettings[key] = deepClone(nextVal);
      anyChanged = true;
    }
    if (!anyChanged) return true;
    bumpPluginRevision(pluginName);
    store.markDirty();
    return true;
  },

  flushPendingEdits() {
    const playerName = getCurrentPlayerName();
    return playerName ? applyPendingEditsForPlayer(playerName) : false;
  },

  clearPendingEdits() {
    _pendingEdits.length = 0;
    _lastKnownPlayerName = null;
  },

  saveSettings() {
    if (store.hadLoadError()) return false;
    const playerName = getCurrentPlayerName();
    if (playerName) applyPendingEditsForPlayer(playerName);
    store.markDirty();
    return store.flush(true);
  },

  loadSettings() {
    const root = normalizeSettingsRoot(store.reload());
    _globalRevision += 1;
    return deepClone(root);
  },

  getAllSettings() {
    const root = normalizeSettingsRoot(store.get());
    return deepClone(root);
  },

  flush(force = true) {
    return store.flush(force);
  },
};

export default Settings;
