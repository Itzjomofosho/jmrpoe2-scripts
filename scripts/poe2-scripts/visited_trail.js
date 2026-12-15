import { POE2Cache } from './poe2_cache.js';
import { isInGameMemorySafe } from './core/offsets.js';
import { onSessionReset } from './core/unified_menu_host.js';

let _log = (msg) => {
  try {
    console.log(`[Mapper] ${msg}`);
  } catch (_) {}
};
let _isWalkableFn = null;
let _isLineClearFn = null;

export function trailConfigure(bus) {
  if (!bus || typeof bus !== 'object') return;
  if (typeof bus.log === 'function') _log = bus.log;
  if (typeof bus.isWalkable === 'function') _isWalkableFn = bus.isWalkable;
  if (typeof bus.isLineClear === 'function') _isLineClearFn = bus.isLineClear;
}

export const visitedTrail = new Map();
const TRAIL_CELL = 16;
const BITSET_DIM = 2048;
const BITSET_BIAS = 256;
const BITSET_WORDS = (BITSET_DIM * BITSET_DIM) >>> 5;
const MAX_INTERP_CELLS = 6;
const MAP_STATE_TRAIL_CAP = 20000;
const STATIONARY_RESTAMP_MS = 2000;
const TWO_PI = Math.PI * 2;
const CARDINAL_OFFSETS = Object.freeze([
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
]);
const PATROL_RAY_STEPS = Object.freeze([16, 32, 64, 96, 140, 200, 280, 350]);

let _trailBits = null;
let _trailBitsCount = 0;
let _trailPrevCX = NaN;
let _trailPrevCY = NaN;
let _lastStampAt = 0;
let _trailPatrolLogAt = 0;
let _trailVersion = 0;
let _serializedVersion = -1;
let _serializedCache = null;
const _overflowCells = new Map();
const TRAIL_LRU_CAP = 3;
const _trailAreaLru = new Map();

function _ensureBits() {
  if (_trailBits === null) {
    _trailBits = new Uint32Array(BITSET_WORDS);
  }
  return _trailBits;
}

function _isKeySafe(cy) {
  return cy > -2048 && cy < 2048;
}

function _trailKey(cx, cy) {
  return cx * 4096 + cy;
}

function _bitsetSet(cx, cy) {
  const bx = cx + BITSET_BIAS;
  const by = cy + BITSET_BIAS;
  if (bx < 0 || by < 0 || bx >= BITSET_DIM || by >= BITSET_DIM) return false;
  const bits = _ensureBits();
  const bitIdx = by * BITSET_DIM + bx;
  const wordIdx = bitIdx >>> 5;
  const mask = 1 << (bitIdx & 31);
  if ((bits[wordIdx] & mask) === 0) {
    bits[wordIdx] |= mask;
    _trailBitsCount++;
  }
  return true;
}

function _bitsetClear(cx, cy) {
  if (_trailBits === null) return;
  const bx = cx + BITSET_BIAS;
  const by = cy + BITSET_BIAS;
  if (bx < 0 || by < 0 || bx >= BITSET_DIM || by >= BITSET_DIM) return;
  const bitIdx = by * BITSET_DIM + bx;
  const wordIdx = bitIdx >>> 5;
  const mask = 1 << (bitIdx & 31);
  if ((_trailBits[wordIdx] & mask) !== 0) {
    _trailBits[wordIdx] &= ~mask;
    if (_trailBitsCount > 0) _trailBitsCount--;
  }
}

function _bitsetHas(cx, cy) {
  if (_trailBits === null) return false;
  const bx = cx + BITSET_BIAS;
  const by = cy + BITSET_BIAS;
  if (bx < 0 || by < 0 || bx >= BITSET_DIM || by >= BITSET_DIM) return false;
  const bitIdx = by * BITSET_DIM + bx;
  return (_trailBits[bitIdx >>> 5] & (1 << (bitIdx & 31))) !== 0;
}

function _isTrailNativeSafe(raw) {
  if (!raw || !isInGameMemorySafe(raw)) return false;
  if (POE2Cache && POE2Cache.inLoadingTransition) return false;
  const ai = POE2Cache && typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  if (ai && ai.isLoaded === false) return false;
  return true;
}

function _probeWalkable(gx, gy) {
  if (!Number.isFinite(gx) || !Number.isFinite(gy)) return false;
  if (_isWalkableFn) {
    try {
      return Boolean(_isWalkableFn(gx, gy));
    } catch (_) {
      return false;
    }
  }
  const raw = POE2Cache && typeof POE2Cache.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() : null;
  if (raw && typeof raw.isWalkable === 'function') {
    if (!_isTrailNativeSafe(raw)) return false;
    try {
      if (typeof POE2Cache.isWalkableCached === 'function') {
        return Boolean(POE2Cache.isWalkableCached(gx, gy, raw));
      }
      return Boolean(raw.isWalkable(Math.floor(gx), Math.floor(gy)));
    } catch (_) {
      return false;
    }
  }
  return true;
}

function _hasWalkabilityOracle() {
  if (_isWalkableFn || _isLineClearFn) return true;
  const raw = POE2Cache && typeof POE2Cache.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() : null;
  return Boolean(raw && typeof raw.isWalkable === 'function');
}

function _canStampNeighbor(cx, cy, nx, ny) {
  const x0 = cx * TRAIL_CELL + 8;
  const y0 = cy * TRAIL_CELL + 8;
  const x1 = nx * TRAIL_CELL + 8;
  const y1 = ny * TRAIL_CELL + 8;
  if (_isLineClearFn) {
    try {
      return Boolean(_isLineClearFn(x0, y0, x1, y1));
    } catch (_) {}
  }
  if (!_hasWalkabilityOracle()) return true;
  if (!_probeWalkable(x1, y1)) return false;
  const mx = (x0 + x1) * 0.5;
  const my = (y0 + y1) * 0.5;
  if (!_probeWalkable(mx, my)) return false;
  if (!_probeWalkable((x0 + mx) * 0.5, (y0 + my) * 0.5)) return false;
  if (!_probeWalkable((x1 + mx) * 0.5, (y1 + my) * 0.5)) return false;
  return true;
}

function _recordMapCell(nx, ny, now) {
  if (_isKeySafe(ny)) {
    const key = _trailKey(nx, ny);
    if (visitedTrail.has(key)) {
      visitedTrail.delete(key);
    } else if (visitedTrail.size >= MAP_STATE_TRAIL_CAP) {
      const oldest = visitedTrail.keys().next();
      if (!oldest.done) {
        visitedTrail.delete(oldest.value);
        const ox = Math.round(oldest.value / 4096);
        const oy = oldest.value - ox * 4096;
        _bitsetClear(ox, oy);
      }
    }
    visitedTrail.set(key, now);
  } else {
    const okey = `${nx},${ny}`;
    if (_overflowCells.has(okey)) {
      _overflowCells.delete(okey);
    } else if (_overflowCells.size >= 4096) {
      const oldest = _overflowCells.keys().next();
      if (!oldest.done) {
        _overflowCells.delete(oldest.value);
        const parts = oldest.value.split(',');
        const ox = Number(parts[0]);
        const oy = Number(parts[1]);
        if (Number.isFinite(ox) && Number.isFinite(oy)) _bitsetClear(ox, oy);
      }
    }
    _overflowCells.set(okey, now);
  }
  _trailVersion++;
}

function _stampSingleCell(nx, ny, now) {
  _bitsetSet(nx, ny);
  _recordMapCell(nx, ny, now);
}

function _trailStampCell(cx, cy, now) {
  _stampSingleCell(cx, cy, now);
  for (let i = 0; i < CARDINAL_OFFSETS.length; i++) {
    const nx = cx + CARDINAL_OFFSETS[i][0];
    const ny = cy + CARDINAL_OFFSETS[i][1];
    if (_canStampNeighbor(cx, cy, nx, ny)) {
      _stampSingleCell(nx, ny, now);
    }
  }
}

export function trailRecord(gx, gy) {
  if (!Number.isFinite(gx) || !Number.isFinite(gy)) return;
  const cx = Math.floor(gx / TRAIL_CELL);
  const cy = Math.floor(gy / TRAIL_CELL);
  const now = Date.now();
  if (!Number.isFinite(_trailPrevCX) || !Number.isFinite(_trailPrevCY)) {
    _trailStampCell(cx, cy, now);
    _trailPrevCX = cx;
    _trailPrevCY = cy;
    _lastStampAt = now;
    return;
  }
  const ddx = cx - _trailPrevCX;
  const ddy = cy - _trailPrevCY;
  const cheb = Math.max(Math.abs(ddx), Math.abs(ddy));
  if (cheb === 0) {
    if (now >= _lastStampAt && now - _lastStampAt < STATIONARY_RESTAMP_MS) return;
    _trailStampCell(cx, cy, now);
    _lastStampAt = now;
    return;
  }
  if (cheb > MAX_INTERP_CELLS) {
    _trailStampCell(cx, cy, now);
  } else {
    for (let i = 1; i <= cheb; i++) {
      _trailStampCell(Math.round(_trailPrevCX + (ddx * i) / cheb), Math.round(_trailPrevCY + (ddy * i) / cheb), now);
    }
  }
  _trailPrevCX = cx;
  _trailPrevCY = cy;
  _lastStampAt = now;
}

export function trailHas(gx, gy) {
  if (!Number.isFinite(gx) || !Number.isFinite(gy)) return false;
  const cx = Math.floor(gx / TRAIL_CELL);
  const cy = Math.floor(gy / TRAIL_CELL);
  if (_bitsetHas(cx, cy)) return true;
  if (_isKeySafe(cy)) return visitedTrail.has(_trailKey(cx, cy));
  return _overflowCells.has(`${cx},${cy}`);
}

export function trailLineFrac(x0, y0, x1, y1) {
  if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(x1) || !Number.isFinite(y1)) return 0;
  if (_trailBitsCount === 0 && visitedTrail.size === 0 && _overflowCells.size === 0) return 0;
  const n = 12;
  let hit = 0;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    if (trailHas(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t)) hit++;
  }
  return hit / n;
}

function normalizeAngle(rad) {
  if (!Number.isFinite(rad)) return 0;
  let a = rad % TWO_PI;
  if (a < 0) a += TWO_PI;
  return a;
}

function _getTerrainBounds() {
  try {
    const raw = POE2Cache && typeof POE2Cache.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() : null;
    if (raw && !_isTrailNativeSafe(raw)) return null;
    const ti = POE2Cache && typeof POE2Cache.getTerrainInfo === 'function' ? POE2Cache.getTerrainInfo() : null;
    if (ti && ti.isValid !== false && Number(ti.width) > 0 && Number(ti.height) > 0) {
      return { width: Number(ti.width), height: Number(ti.height) };
    }
  } catch (_) {}
  return null;
}

function _measureRayWalkableReach(px, py, cosA, sinA, bounds, hasOracle) {
  let reach = 0;
  let prevX = px;
  let prevY = py;
  for (let i = 0; i < PATROL_RAY_STEPS.length; i++) {
    const dist = PATROL_RAY_STEPS[i];
    const sx = px + cosA * dist;
    const sy = py + sinA * dist;
    if (bounds && (sx < 8 || sy < 8 || sx >= bounds.width - 8 || sy >= bounds.height - 8)) {
      break;
    }
    if (hasOracle && !_probeWalkable(sx, sy)) {
      break;
    }
    if (typeof _isLineClearFn === 'function') {
      try {
        if (!_isLineClearFn(prevX, prevY, sx, sy)) break;
      } catch (_) {
        break;
      }
    }
    prevX = sx;
    prevY = sy;
    reach = dist;
  }
  return reach;
}

export function trailNextPatrolAng(player, now, ang) {
  const baseAng = normalizeAngle(Number.isFinite(ang) ? ang : 0);
  if (!player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) {
    return normalizeAngle(baseAng + 1.7);
  }
  const tNow = Number.isFinite(now) ? now : Date.now();
  const bounds = _getTerrainBounds();
  const hasOracle = _hasWalkabilityOracle();
  let bestAng = normalizeAngle(baseAng + 1.7);
  let bestScore = Infinity;
  let bestLf = 1;
  let a = baseAng;
  const STEPS = 8;
  const STEP_RAD = 1.7;
  for (let s = 0; s < STEPS; s++) {
    a = normalizeAngle(a + STEP_RAD);
    const cosA = Math.cos(a);
    const sinA = Math.sin(a);
    const reach = _measureRayWalkableReach(player.gridX, player.gridY, cosA, sinA, bounds, hasOracle);
    const sampleDist = Math.max(64, reach);
    const ex = player.gridX + cosA * sampleDist;
    const ey = player.gridY + sinA * sampleDist;
    const lf = trailLineFrac(player.gridX, player.gridY, ex, ey);
    const wallPenalty = reach < 64 ? 4.0 : reach < 140 ? 1.5 : (350 - reach) / 700;
    const score = lf + wallPenalty;
    if (score < bestScore) {
      bestScore = score;
      bestLf = lf;
      bestAng = a;
      if (lf === 0 && reach >= 200) break;
    }
  }
  if (tNow < _trailPatrolLogAt || tNow - _trailPatrolLogAt > 4000) {
    _trailPatrolLogAt = tNow;
    _log(`[Trail] discover patrol wf=${bestLf.toFixed(2)} bias`);
  }
  return bestAng;
}

export function trailSerialize() {
  if (_serializedCache !== null && _serializedVersion === _trailVersion) {
    return _serializedCache;
  }
  const out = [];
  for (const [k, v] of visitedTrail) {
    out.push([k, v]);
  }
  for (const [okey, v] of _overflowCells) {
    if (out.length >= MAP_STATE_TRAIL_CAP) break;
    const parts = okey.split(',');
    const cx = Number(parts[0]);
    const cy = Number(parts[1]);
    if (Number.isFinite(cx) && Number.isFinite(cy)) {
      out.push([cx, cy, v]);
    }
  }
  _serializedVersion = _trailVersion;
  _serializedCache = out;
  return out;
}

export function trailRestore(arr) {
  let n = 0;
  if (Array.isArray(arr)) {
    for (let i = 0; i < arr.length; i++) {
      const p = arr[i];
      if (!Array.isArray(p)) continue;
      if (p.length >= 3 && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Number.isFinite(p[2])) {
        const cx = Math.trunc(p[0]);
        const cy = Math.trunc(p[1]);
        _bitsetSet(cx, cy);
        _recordMapCell(cx, cy, p[2]);
        n++;
      } else if (p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1])) {
        const key = p[0];
        const cx = Math.round(key / 4096);
        const cy = key - cx * 4096;
        _bitsetSet(cx, cy);
        _recordMapCell(cx, cy, p[1]);
        n++;
      }
    }
    _trailPrevCX = NaN;
    _trailPrevCY = NaN;
    _lastStampAt = 0;
    _serializedCache = null;
  }
  return n;
}

export function trailSaveSnapshot(areaHashKey) {
  const key = String(areaHashKey || '').trim();
  if (!key) return false;
  const raw = trailSerialize();
  if (raw.length === 0) return false;
  const snap = raw.slice();
  if (_trailAreaLru.has(key)) _trailAreaLru.delete(key);
  _trailAreaLru.set(key, snap);
  while (_trailAreaLru.size > TRAIL_LRU_CAP) {
    const oldest = _trailAreaLru.keys().next().value;
    if (oldest !== undefined) _trailAreaLru.delete(oldest);
  }
  return true;
}

export function trailLoadSnapshot(areaHashKey) {
  const key = String(areaHashKey || '').trim();
  if (!key || !_trailAreaLru.has(key)) return 0;
  const snap = _trailAreaLru.get(key);
  _trailAreaLru.delete(key);
  _trailAreaLru.set(key, snap);
  trailReset();
  return trailRestore(snap);
}

export function trailReset() {
  visitedTrail.clear();
  _overflowCells.clear();
  if (_trailBits !== null) {
    _trailBits.fill(0);
  }
  _trailBitsCount = 0;
  _trailPrevCX = NaN;
  _trailPrevCY = NaN;
  _lastStampAt = 0;
  _trailVersion++;
  _serializedVersion = -1;
  _serializedCache = null;
}

export function resetTrailSession() {
  trailReset();
  _trailAreaLru.clear();
  _trailPatrolLogAt = 0;
}

onSessionReset(() => {
  resetTrailSession();
});
