export function deepClone(obj, seen = null) {
  if (obj === null || typeof obj !== 'object') return obj;
  if (obj instanceof Date) return new Date(obj.getTime());
  if (obj instanceof RegExp) {
    const rx = new RegExp(obj.source, obj.flags);
    rx.lastIndex = obj.lastIndex;
    return rx;
  }
  if (obj instanceof ArrayBuffer) return obj.slice(0);
  if (ArrayBuffer.isView(obj)) {
    if (obj instanceof DataView) {
      const bufCopy = obj.buffer.slice(obj.byteOffset, obj.byteOffset + obj.byteLength);
      return new DataView(bufCopy);
    }
    const TypedCtor = obj.constructor;
    return new TypedCtor(obj);
  }

  const map = seen || new WeakMap();
  if (map.has(obj)) return map.get(obj);

  if (obj instanceof Set) {
    const out = new Set();
    map.set(obj, out);
    for (const v of obj) {
      out.add(deepClone(v, map));
    }
    return out;
  }

  if (obj instanceof Map) {
    const out = new Map();
    map.set(obj, out);
    for (const [k, v] of obj.entries()) {
      out.set(deepClone(k, map), deepClone(v, map));
    }
    return out;
  }

  if (Array.isArray(obj)) {
    const out = new Array(obj.length);
    map.set(obj, out);
    for (let i = 0; i < obj.length; i++) {
      out[i] = deepClone(obj[i], map);
    }
    return out;
  }

  const copy = Object.getPrototypeOf(obj) === null ? Object.create(null) : {};
  map.set(obj, copy);
  const keys = Object.keys(obj);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    copy[k] = deepClone(obj[k], map);
  }
  return copy;
}

const _registeredStores = new Set();
const _ensuredDirs = new Set();
const MAX_ENSURED_DIRS = 256;

export function flushAllSafeStores(force = false) {
  const opts = force ? { skipIfUnchanged: true } : { respectDirtyAge: true };
  for (const s of _registeredStores) {
    try {
      if (typeof s.hadLoadError === 'function' && s.hadLoadError()) continue;
      if (s.isDirty()) s.flush(force, opts);
    } catch (_) {}
  }
}

export function resetEnsuredDirsCache() {
  _ensuredDirs.clear();
}

export function ensureParentDir(filePath) {
  if (typeof fs === 'undefined' || typeof fs.mkdir !== 'function') return;
  const normalized = String(filePath || '').replace(/\\/g, '/');
  const slashIdx = normalized.lastIndexOf('/');
  if (slashIdx <= 0) return;
  const dir = normalized.slice(0, slashIdx);
  if (!dir || dir === '.' || dir === '..') return;
  if (_ensuredDirs.has(dir)) return;

  const hasLeadingSlash = dir.startsWith('/');
  const parts = dir.split('/');
  let acc = '';
  for (let i = 0; i < parts.length; i++) {
    const seg = parts[i];
    if (!seg) continue;
    acc = !acc ? (hasLeadingSlash ? `/${seg}` : seg) : `${acc}/${seg}`;
    if (acc === '.' || acc === '..' || /^[a-zA-Z]:$/.test(acc)) continue;
    try {
      fs.mkdir(acc);
    } catch (_) {}
  }
  if (_ensuredDirs.size >= MAX_ENSURED_DIRS) _ensuredDirs.clear();
  _ensuredDirs.add(dir);
}

function safeUnlink(filePath) {
  if (typeof fs === 'undefined' || typeof fs.unlink !== 'function') return;
  try {
    fs.unlink(filePath);
  } catch (_err) {}
}

function tryRenameWithWindowsFallback(tmpPath, filePath) {
  try {
    fs.rename(tmpPath, filePath);
    return true;
  } catch (_directErr) {}
  const prevPath = `${filePath}.prev`;
  let movedPrev = false;
  try {
    safeUnlink(prevPath);
    fs.rename(filePath, prevPath);
    movedPrev = true;
    fs.rename(tmpPath, filePath);
    safeUnlink(prevPath);
    return true;
  } catch (_swapErr) {
    if (movedPrev) {
      try {
        fs.rename(prevPath, filePath);
      } catch (_rollbackErr) {}
    }
    return false;
  }
}

export function writeTextFileAtomic(filePath, content) {
  if (typeof fs === 'undefined' || typeof fs.writeFile !== 'function') return false;
  ensureParentDir(filePath);
  const tmpPath = `${filePath}.tmp`;
  let wrote = false;

  if (typeof fs.rename === 'function') {
    try {
      fs.writeFile(tmpPath, content);
      wrote = tryRenameWithWindowsFallback(tmpPath, filePath);
    } catch (_tmpErr) {
      wrote = false;
    }
  }

  if (!wrote) {
    try {
      fs.writeFile(filePath, content);
      wrote = true;
    } catch (_) {
      wrote = false;
    } finally {
      safeUnlink(tmpPath);
    }
  }

  return wrote;
}

const ACCESS_IO_ERR_RX = /EACCES|EBUSY|EPERM|EIO|EMFILE|ENFILE|permission|access denied|sharing violation|locked/i;

function readFileSinglePass(filePath) {
  if (typeof fs === 'undefined' || typeof fs.readFile !== 'function') {
    return { status: 'missing', raw: null };
  }
  if (typeof fs.access === 'function') {
    try {
      fs.access(filePath, 0);
    } catch (accessErr) {
      const msg = String(accessErr?.message || accessErr || '');
      if (ACCESS_IO_ERR_RX.test(msg)) {
        return { status: 'error', raw: null, error: accessErr };
      }
      return { status: 'missing', raw: null };
    }
    try {
      const raw = fs.readFile(filePath);
      if (raw === undefined || raw === null) {
        return {
          status: 'error',
          raw: null,
          error: new Error(`readFile returned empty for existing file ${filePath}`),
        };
      }
      return { status: 'ok', raw: String(raw) };
    } catch (error) {
      return { status: 'error', raw: null, error };
    }
  }
  try {
    const raw = fs.readFile(filePath);
    if (raw === undefined || raw === null) return { status: 'missing', raw: null };
    return { status: 'ok', raw: String(raw) };
  } catch (error) {
    const msg = String(error?.message || error || '');
    if (/ENOENT|no such file|not found/i.test(msg)) {
      return { status: 'missing', raw: null };
    }
    return { status: 'error', raw: null, error };
  }
}

export function bigIntSafeReplacer(_k, v) {
  if (typeof v !== 'bigint') return v;
  const n = Number(v);
  return Number.isSafeInteger(n) ? n : '0x' + v.toString(16);
}

export function createSafeStore(opts) {
  const { path, defaults = {}, debounceMs = 500, maxWaitMs, compact = false, validate } = opts || {};
  if (!path) throw new Error('createSafeStore requires a non-empty path');

  const resolvedDebounceMs = Math.max(0, Number(debounceMs) || 0);
  const resolvedMaxWaitMs =
    Number.isFinite(Number(maxWaitMs)) && Number(maxWaitMs) >= 0
      ? Number(maxWaitMs)
      : resolvedDebounceMs > 0
        ? Math.max(resolvedDebounceMs * 4, 2000)
        : 0;
  const compactJson = Boolean(compact);
  const resolvedDefaults = typeof defaults === 'function' ? defaults() : defaults;
  const baseDefaults = resolvedDefaults && typeof resolvedDefaults === 'object' ? deepClone(resolvedDefaults) : {};
  const expectArray = Array.isArray(baseDefaults);
  let data = deepClone(baseDefaults);
  let loaded = false;
  let loadFailed = false;
  let dirty = false;
  let firstDirtyAt = 0;
  let dirtyAt = 0;
  let lastWriteAt = 0;
  let lastPersistedJson = null;
  let timerId = null;
  let api = null;

  function applyValidate(value) {
    let v = value;
    if (!v || typeof v !== 'object' || Array.isArray(v) !== expectArray) {
      v = deepClone(baseDefaults);
    }
    if (typeof validate === 'function') {
      const validated = validate(v);
      if (validated && typeof validated === 'object') {
        v = validated;
      }
    }
    return v;
  }

  function readAndParseFromDisk(preserveExistingOnError) {
    const res = readFileSinglePass(path);
    if (res.status === 'error') {
      loadFailed = true;
      console.error(`[SafeStore] Read error at ${path} (preserving in-memory state; disk write blocked):`, res.error);
      if (!preserveExistingOnError) {
        data = applyValidate(deepClone(baseDefaults));
      }
      return { ok: false, data };
    }

    loadFailed = false;
    if (res.status === 'missing') {
      const prevPath = `${path}.prev`;
      const prevRes = readFileSinglePass(prevPath);
      if (prevRes.status === 'ok' && prevRes.raw && prevRes.raw.trim().length > 0) {
        try {
          const recovered = JSON.parse(prevRes.raw, (key, value) =>
            key === '__proto__' || key === 'constructor' || key === 'prototype' ? undefined : value
          );
          data = applyValidate(recovered);
          if (writeTextFileAtomic(path, prevRes.raw)) {
            safeUnlink(prevPath);
            lastPersistedJson = prevRes.raw;
          } else {
            lastPersistedJson = null;
          }
          return { ok: true, data };
        } catch (_) {}
      }
      lastPersistedJson = null;
      if (!preserveExistingOnError) {
        data = applyValidate(deepClone(baseDefaults));
      }
      return { ok: true, data };
    }

    const raw = res.raw;
    let next;
    let parsedClean = false;
    if (raw.trim().length > 0) {
      try {
        next = JSON.parse(raw, (key, value) =>
          key === '__proto__' || key === 'constructor' || key === 'prototype' ? undefined : value
        );
        parsedClean = true;
      } catch (parseErr) {
        if (preserveExistingOnError) {
          console.error(`[SafeStore] Corrupt JSON during reload at ${path}; preserving in-memory state:`, parseErr);
          return { ok: false, data };
        }
        const bakPath = `${path}.corrupt.${Date.now()}.bak`;
        try {
          ensureParentDir(bakPath);
          if (typeof fs !== 'undefined' && typeof fs.writeFile === 'function') {
            fs.writeFile(bakPath, raw);
          }
          console.error(`[SafeStore] Corrupt JSON at ${path}; backed up to ${bakPath}:`, parseErr);
        } catch (_) {
          console.error(`[SafeStore] Corrupt JSON at ${path} (backup failed):`, parseErr);
        }
        next = deepClone(baseDefaults);
      }
    } else {
      if (preserveExistingOnError) {
        return { ok: false, data };
      }
      console.warn(`[SafeStore] Empty JSON file at ${path}; resetting to defaults`);
      next = deepClone(baseDefaults);
    }

    data = applyValidate(next);
    lastPersistedJson = parsedClean ? raw : null;
    return { ok: true, data };
  }

  function load() {
    if (loaded) return data;
    loaded = true;
    readAndParseFromDisk(false);
    return data;
  }

  function reload() {
    const wasLoaded = loaded;
    loaded = true;
    const result = readAndParseFromDisk(wasLoaded);
    if (result.ok) {
      dirty = false;
      firstDirtyAt = 0;
      dirtyAt = 0;
    }
    return data;
  }

  function get() {
    if (!loaded) load();
    return data;
  }

  function clearScheduledTimer() {
    if (timerId !== null && typeof clearTimeout === 'function') {
      try {
        clearTimeout(timerId);
      } catch (_) {}
    }
    timerId = null;
  }

  function flush(force = false, flushOpts = null) {
    if (!loaded) load();
    if (!dirty && !force) return true;
    if (loadFailed && !(flushOpts && flushOpts.overwrite === true)) return false;

    const now = Date.now();
    if (!force && resolvedDebounceMs > 0) {
      if (lastWriteAt > 0 && now >= lastWriteAt && now - lastWriteAt < resolvedDebounceMs) {
        return false;
      }
      if (flushOpts && flushOpts.respectDirtyAge && dirtyAt > 0 && now >= dirtyAt) {
        const quietElapsed = now - dirtyAt;
        const maxElapsed = firstDirtyAt > 0 && now >= firstDirtyAt ? now - firstDirtyAt : quietElapsed;
        if (quietElapsed < resolvedDebounceMs && (resolvedMaxWaitMs <= 0 || maxElapsed < resolvedMaxWaitMs)) {
          return false;
        }
      }
    }

    clearScheduledTimer();
    if (typeof fs === 'undefined' || typeof fs.writeFile !== 'function') {
      return false;
    }

    try {
      const serialized = compactJson
        ? JSON.stringify(data, bigIntSafeReplacer)
        : JSON.stringify(data, bigIntSafeReplacer, 2);
      const allowSkipUnchanged = !force || Boolean(flushOpts && flushOpts.skipIfUnchanged);
      if (allowSkipUnchanged && lastPersistedJson !== null && serialized === lastPersistedJson) {
        dirty = false;
        firstDirtyAt = 0;
        dirtyAt = 0;
        loadFailed = false;
        return true;
      }
      const wrote = writeTextFileAtomic(path, serialized);
      if (!wrote) return false;

      lastPersistedJson = serialized;
      dirty = false;
      firstDirtyAt = 0;
      dirtyAt = 0;
      loadFailed = false;
      lastWriteAt = now;
      return true;
    } catch (err) {
      console.error(`[SafeStore] Failed to write ${path}:`, err);
      return false;
    }
  }

  function markDirty() {
    const now = Date.now();
    if (!dirty) {
      firstDirtyAt = now;
    }
    dirtyAt = now;
    dirty = true;
    if (loadFailed) return;
    if (resolvedDebounceMs <= 0) {
      flush(true, { skipIfUnchanged: true });
      return;
    }
    if (typeof setTimeout === 'function') {
      const elapsedSinceFirst = firstDirtyAt > 0 ? Math.max(0, now - firstDirtyAt) : 0;
      const remainingMaxWait =
        resolvedMaxWaitMs > 0 ? Math.max(1, resolvedMaxWaitMs - elapsedSinceFirst) : resolvedDebounceMs;
      if (timerId !== null && remainingMaxWait <= 1) {
        return;
      }
      const delay = Math.max(1, Math.min(resolvedDebounceMs, remainingMaxWait));
      clearScheduledTimer();
      timerId = setTimeout(() => {
        timerId = null;
        if (!loadFailed) flush(true, { skipIfUnchanged: true });
      }, delay);
      const timerAny = timerId;
      if (timerAny && typeof timerAny.unref === 'function') {
        timerAny.unref();
      }
    }
  }

  function setData(next) {
    loaded = true;
    data = applyValidate(deepClone(next));
    markDirty();
    return data;
  }

  function isDirty() {
    return dirty;
  }

  function hadLoadError() {
    return loadFailed;
  }

  function save(next, force = false) {
    if (next !== undefined) {
      setData(next);
    } else {
      markDirty();
    }
    if (!force && resolvedDebounceMs > 0) {
      return flush(false, { respectDirtyAge: true });
    }
    return flush(force);
  }

  function resetToDefaults() {
    loaded = true;
    loadFailed = false;
    data = applyValidate(deepClone(baseDefaults));
    markDirty();
    return data;
  }

  function dispose() {
    clearScheduledTimer();
    if (api) _registeredStores.delete(api);
  }

  api = {
    load,
    reload,
    get,
    setData,
    save,
    markDirty,
    flush,
    isDirty,
    hadLoadError,
    resetToDefaults,
    dispose,
  };
  _registeredStores.add(api);
  return api;
}
