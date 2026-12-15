const _bySkill = new Map();
const _loadedAreas = new Set();
let _chunkLoader = null;
const MAX_ROWS = 20000;
const _timingCache = new Map();
const TIMING_CACHE_MAX = 256;

function normRow(r) {
  if (!r || typeof r !== 'object') return null;
  const key = String(r.skill ?? r.name ?? r.id ?? '').toLowerCase();
  if (!key) return null;
  let hits = Array.isArray(r.hits) ? r.hits.map(Number).filter(Number.isFinite) : [];
  const single = Number(r.hitMs ?? r.hit_ms);
  if (hits.length === 0 && Number.isFinite(single)) hits = [single];
  const sev = Number(r.severity ?? r.sev);
  return {
    key,
    hitsMs: hits,
    severity: Number.isFinite(sev) ? sev : 0,
    radius: Number.isFinite(Number(r.radius)) ? Number(r.radius) : 0,
    projectile: r.projectile === true,
    ground: r.ground === true,
    anim: String(r.anim ?? r.animation ?? ''),
  };
}

export function registerDangerRows(data) {
  const rows = Array.isArray(data) ? data : Array.isArray(data?.rows) ? data.rows : null;
  if (!rows) return 0;
  let n = 0;
  for (let i = 0; i < rows.length && _bySkill.size < MAX_ROWS; i++) {
    const row = normRow(rows[i]);
    if (!row) continue;
    _bySkill.set(row.key, row);
    n++;
  }
  return n;
}

export function setDangerChunkLoader(fn) {
  _chunkLoader = typeof fn === 'function' ? fn : null;
}

const DANGER_RETRY_MS = 2000;
const _retryAt = new Map();

export function ensureDangerArea(areaKey, now = Date.now()) {
  const k = String(areaKey || '');
  if (!k || _loadedAreas.has(k) || !_chunkLoader) return false;
  const at = _retryAt.get(k);
  if (at !== undefined && now < at) return false;
  _loadedAreas.add(k);
  try {
    const data = _chunkLoader(k);
    if (data === null || data === undefined) {
      _loadedAreas.delete(k);
      if (_retryAt.size >= 64) _retryAt.clear();
      _retryAt.set(k, now + DANGER_RETRY_MS);
      return false;
    }
    _retryAt.delete(k);
    return registerDangerRows(data) > 0;
  } catch (_) {
    _loadedAreas.delete(k);
    if (_retryAt.size >= 64) _retryAt.clear();
    _retryAt.set(k, now + DANGER_RETRY_MS);
    return false;
  }
}

export function lookupDanger(skillName) {
  if (!skillName) return null;
  return _bySkill.get(String(skillName).toLowerCase()) || null;
}

export function resetDangerData() {
  _bySkill.clear();
  _loadedAreas.clear();
  _retryAt.clear();
  _timingCache.clear();
}

let _sx = null;
let _sxState = 'idle';
let _sxImporter = () => import('../../generated/sx_danger.js');

export function setSxDangerImporter(fn) {
  if (typeof fn === 'function') _sxImporter = fn;
  _sx = null;
  _sxState = 'idle';
  _timingCache.clear();
}

export function requestSxDanger() {
  if (_sxState !== 'idle') return _sxState;
  _sxState = 'loading';
  let p;
  try {
    p = Promise.resolve(_sxImporter());
  } catch (_) {
    _sxState = 'failed';
    return _sxState;
  }
  p.then(
    (mod) => {
      _sx = mod && typeof mod.effectContactMs === 'function' ? mod : null;
      _sxState = _sx ? 'ready' : 'failed';
    },
    () => {
      _sxState = 'failed';
    }
  );
  return _sxState;
}

export function getSxDangerState() {
  return _sxState;
}

export function effectTimingMs(path) {
  if (!path || _sxState !== 'ready' || !_sx) return 0;
  const key = String(path);
  const hit = _timingCache.get(key);
  if (hit !== undefined) return hit;
  let ms;
  try {
    ms = Number(_sx.effectContactMs(key)) || 0;
    if (!(ms > 0) && typeof _sx.effectPrimingMs === 'function') ms = Number(_sx.effectPrimingMs(key)) || 0;
  } catch (_) {
    ms = 0;
  }
  if (_timingCache.size >= TIMING_CACHE_MAX) _timingCache.clear();
  _timingCache.set(key, ms);
  return ms;
}

export function releaseSxDangerForArea() {
  _timingCache.clear();
  if (_sx && typeof _sx.releaseDanger === 'function') {
    try {
      _sx.releaseDanger();
    } catch (_) {}
  }
}
