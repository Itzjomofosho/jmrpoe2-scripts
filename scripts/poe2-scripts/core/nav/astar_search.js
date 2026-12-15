import { clearanceMultiplier } from './grid.js';

const SQRT2 = Math.SQRT2;
const DIAG_BONUS = SQRT2 - 1;
const TIE_BREAK = 1.001;
const DENSE_MAX_CELLS = 131072;
const BLOCK_SHIFT = 5;
const BLOCK_MASK = 31;
const BLOCK_CELLS = 1024;
export const NAV_SEARCH_MAX_BLOCKS = 128;
export const NAV_SEARCH_HEAP_CAP = 262144;
export const NAV_SEARCH_DEFAULT_MAX_NODES = 131072;
export const NAV_SEARCH_DEFAULT_SLICE = 3500;
const CLOSED = 0x80000000;
const GEN_MASK = 0x7fffffff;
const DX = [1, -1, 0, 0, 1, 1, -1, -1];
const DY = [0, 0, 1, -1, 1, -1, 1, -1];
const DCOST = [1, 1, 1, 1, SQRT2, SQRT2, SQRT2, SQRT2];

export const SEARCH_STATUS = Object.freeze({
  IDLE: 'idle',
  PENDING: 'pending',
  FOUND: 'found',
  BUDGET: 'budget',
  UNREACHABLE: 'unreachable',
  INVALID: 'invalid',
});

function octile(x, y, tx, ty) {
  const adx = x > tx ? x - tx : tx - x;
  const ady = y > ty ? y - ty : ty - y;
  return adx > ady ? adx + DIAG_BONUS * ady : ady + DIAG_BONUS * adx;
}

function snapCell(walkFn, w, h, x, y, maxR) {
  const fx = Math.floor(x);
  const fy = Math.floor(y);
  if (fx >= 0 && fy >= 0 && fx < w && fy < h && walkFn(fx, fy)) return fy * w + fx;
  for (let r = 1; r <= maxR; r++) {
    let best = -1;
    let bestD = Infinity;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const nx = fx + dx;
        const ny = fy + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h || !walkFn(nx, ny)) continue;
        const d = dx * dx + dy * dy;
        if (d < bestD) {
          bestD = d;
          best = ny * w + nx;
        }
      }
    }
    if (best >= 0) return best;
  }
  return -1;
}

export class NavSearch {
  constructor(opts = null) {
    const o = opts || {};
    this.maxNodes =
      Number.isFinite(o.maxNodes) && o.maxNodes > 0 ? Math.trunc(o.maxNodes) : NAV_SEARCH_DEFAULT_MAX_NODES;
    this.slice = Number.isFinite(o.slice) && o.slice > 0 ? Math.trunc(o.slice) : NAV_SEARCH_DEFAULT_SLICE;
    this.heapCap = Number.isFinite(o.heapCap) && o.heapCap > 0 ? Math.trunc(o.heapCap) : NAV_SEARCH_HEAP_CAP;
    this.maxBlocks = Number.isFinite(o.maxBlocks) && o.maxBlocks > 0 ? Math.trunc(o.maxBlocks) : NAV_SEARCH_MAX_BLOCKS;
    this.status = SEARCH_STATUS.IDLE;
    this.reason = '';
    this.expanded = 0;
    this._dense = null;
    this._blocks = null;
    this._pool = [];
    this._lastBlockKey = -1;
    this._lastBlock = null;
    this._heapN = null;
    this._heapF = null;
    this._heapLen = 0;
    this._gen = 0;
    this._endIdx = -1;
    this.width = 0;
    this.height = 0;
  }

  release() {
    this._dense = null;
    this._blocks = null;
    this._pool.length = 0;
    this._heapN = null;
    this._heapF = null;
    this._heapLen = 0;
    this._lastBlockKey = -1;
    this._lastBlock = null;
    this.status = SEARCH_STATUS.IDLE;
  }

  _ensureWorkspace(w, h) {
    const n = w * h;
    if (n <= DENSE_MAX_CELLS) {
      this._blocks = null;
      if (!this._dense || this._dense.state.length < n) {
        this._dense = { state: new Uint32Array(n), g: new Float32Array(n), parent: new Int32Array(n) };
        this._gen = 0;
      }
    } else {
      this._dense = null;
      if (!this._blocks) this._blocks = new Map();
      for (const b of this._blocks.values()) {
        if (this._pool.length < this.maxBlocks) this._pool.push(b);
      }
      this._blocks.clear();
      this._lastBlockKey = -1;
      this._lastBlock = null;
    }
    this._gen++;
    if (this._gen >= GEN_MASK - 1) {
      if (this._dense) this._dense.state.fill(0);
      for (let i = 0; i < this._pool.length; i++) this._pool[i].state.fill(0);
      this._gen = 1;
    }
    if (!this._heapN) {
      this._heapN = new Int32Array(4096);
      this._heapF = new Float32Array(4096);
    }
    this._heapLen = 0;
  }

  _block(x, y, create) {
    const key = ((y >>> BLOCK_SHIFT) << 12) | (x >>> BLOCK_SHIFT);
    if (key === this._lastBlockKey && this._lastBlock) return this._lastBlock;
    let b = this._blocks.get(key) || null;
    if (!b) {
      if (!create || this._blocks.size >= this.maxBlocks) return null;
      b =
        this._pool.length > 0
          ? this._pool.pop()
          : {
              state: new Uint32Array(BLOCK_CELLS),
              g: new Float32Array(BLOCK_CELLS),
              parent: new Int32Array(BLOCK_CELLS),
            };
      this._blocks.set(key, b);
    }
    this._lastBlockKey = key;
    this._lastBlock = b;
    return b;
  }

  _state(x, y, idx) {
    if (this._dense) return this._dense.state[idx];
    const b = this._block(x, y, false);
    return b ? b.state[((y & BLOCK_MASK) << BLOCK_SHIFT) | (x & BLOCK_MASK)] : 0;
  }

  _g(x, y, idx) {
    if (this._dense) return this._dense.g[idx];
    const b = this._block(x, y, false);
    return b ? b.g[((y & BLOCK_MASK) << BLOCK_SHIFT) | (x & BLOCK_MASK)] : Infinity;
  }

  _parent(x, y, idx) {
    if (this._dense) return this._dense.parent[idx];
    const b = this._block(x, y, false);
    return b ? b.parent[((y & BLOCK_MASK) << BLOCK_SHIFT) | (x & BLOCK_MASK)] : -1;
  }

  _setClosed(x, y, idx) {
    const mark = (this._gen | CLOSED) >>> 0;
    if (this._dense) {
      this._dense.state[idx] = mark;
      return true;
    }
    const b = this._block(x, y, true);
    if (!b) return false;
    b.state[((y & BLOCK_MASK) << BLOCK_SHIFT) | (x & BLOCK_MASK)] = mark;
    return true;
  }

  _setOpen(x, y, idx, g, parent) {
    if (this._dense) {
      this._dense.state[idx] = this._gen;
      this._dense.g[idx] = g;
      this._dense.parent[idx] = parent;
      return true;
    }
    const b = this._block(x, y, true);
    if (!b) return false;
    const loc = ((y & BLOCK_MASK) << BLOCK_SHIFT) | (x & BLOCK_MASK);
    b.state[loc] = this._gen;
    b.g[loc] = g;
    b.parent[loc] = parent;
    return true;
  }

  _push(idx, f) {
    let i = this._heapLen;
    if (i >= this._heapN.length) {
      const cap = Math.min(this._heapN.length * 2, this.heapCap);
      if (cap <= this._heapN.length) return false;
      const nn = new Int32Array(cap);
      const nf = new Float32Array(cap);
      nn.set(this._heapN);
      nf.set(this._heapF);
      this._heapN = nn;
      this._heapF = nf;
    }
    this._heapLen = i + 1;
    const N = this._heapN;
    const F = this._heapF;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (F[p] <= f) break;
      N[i] = N[p];
      F[i] = F[p];
      i = p;
    }
    N[i] = idx;
    F[i] = f;
    return true;
  }

  _pop() {
    const N = this._heapN;
    const F = this._heapF;
    const top = N[0];
    const n = --this._heapLen;
    if (n > 0) {
      const ln = N[n];
      const lf = F[n];
      let i = 0;
      const half = n >> 1;
      while (i < half) {
        let c = (i << 1) + 1;
        if (c + 1 < n && F[c + 1] < F[c]) c++;
        if (lf <= F[c]) break;
        N[i] = N[c];
        F[i] = F[c];
        i = c;
      }
      N[i] = ln;
      F[i] = lf;
    }
    return top;
  }

  begin(walkFn, width, height, sx, sy, gx, gy, opts = null) {
    const o = opts || {};
    this.walkFn = walkFn;
    this.width = width | 0;
    this.height = height | 0;
    this.clearance = o.clearance && typeof o.clearance.get === 'function' ? o.clearance : null;
    this.extraCost = o.extraCost && typeof o.extraCost.get === 'function' ? o.extraCost : null;
    this.goalRadius = Number.isFinite(o.goalRadius) && o.goalRadius > 0 ? o.goalRadius : 0;
    this.nodeCap = Number.isFinite(o.maxNodes) && o.maxNodes > 0 ? Math.trunc(o.maxNodes) : this.maxNodes;
    this.expanded = 0;
    this.truncated = false;
    this.reason = '';
    this._endIdx = -1;
    if (
      typeof walkFn !== 'function' ||
      this.width <= 0 ||
      this.height <= 0 ||
      ![sx, sy, gx, gy].every(Number.isFinite)
    ) {
      this.status = SEARCH_STATUS.INVALID;
      this.reason = 'bad-args';
      return this.status;
    }
    const w = this.width;
    const h = this.height;
    const s = snapCell(walkFn, w, h, sx, sy, Number.isFinite(o.snapStart) ? o.snapStart : 4);
    if (s < 0) {
      this.status = SEARCH_STATUS.INVALID;
      this.reason = 'start-blocked';
      return this.status;
    }
    let t;
    if (this.goalRadius > 0) {
      t = Math.max(0, Math.min(h - 1, Math.floor(gy))) * w + Math.max(0, Math.min(w - 1, Math.floor(gx)));
    } else {
      t = snapCell(walkFn, w, h, gx, gy, Number.isFinite(o.snapGoal) ? o.snapGoal : 16);
      if (t < 0) {
        this.status = SEARCH_STATUS.INVALID;
        this.reason = 'goal-blocked';
        return this.status;
      }
    }
    this._startIdx = s;
    this._goalIdx = t;
    this._tx = t % w;
    this._ty = (t - this._tx) / w;
    this._ensureWorkspace(w, h);
    const sxC = s % w;
    const syC = (s - sxC) / w;
    this._setOpen(sxC, syC, s, 0, -1);
    this._push(s, octile(sxC, syC, this._tx, this._ty) * TIE_BREAK);
    this.status = SEARCH_STATUS.PENDING;
    return this.status;
  }

  step(slice = 0) {
    if (this.status !== SEARCH_STATUS.PENDING) return this.status;
    const limit = Number.isFinite(slice) && slice > 0 ? Math.trunc(slice) : this.slice;
    const w = this.width;
    const h = this.height;
    const walk = this.walkFn;
    const clr = this.clearance;
    const xc = this.extraCost;
    const tx = this._tx;
    const ty = this._ty;
    const gr2 = this.goalRadius * this.goalRadius;
    const closedMark = (this._gen | CLOSED) >>> 0;
    const gen = this._gen;
    let done = 0;
    while (this._heapLen > 0) {
      if (this.expanded >= this.nodeCap) {
        this.truncated = true;
        this.reason = 'node-cap';
        break;
      }
      if (done >= limit) return this.status;
      const cur = this._pop();
      const cx = cur % w;
      const cy = (cur - cx) / w;
      if (this._state(cx, cy, cur) === closedMark) continue;
      if (!this._setClosed(cx, cy, cur)) {
        this.truncated = true;
        this.reason = 'workspace-cap';
        break;
      }
      this.expanded++;
      done++;
      if (cur === this._goalIdx || (gr2 > 0 && (cx - tx) * (cx - tx) + (cy - ty) * (cy - ty) <= gr2)) {
        this._endIdx = cur;
        this.status = SEARCH_STATUS.FOUND;
        return this.status;
      }
      const cg = this._g(cx, cy, cur);
      let card = 0;
      for (let d = 0; d < 8; d++) {
        const nx = cx + DX[d];
        const ny = cy + DY[d];
        if (d >= 4) {
          const need = d === 4 ? 5 : d === 5 ? 9 : d === 6 ? 6 : 10;
          if ((card & need) !== need) continue;
        } else if (nx >= 0 && ny >= 0 && nx < w && ny < h && walk(nx, ny)) {
          card |= 1 << d;
        } else {
          continue;
        }
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        if (d >= 4 && !walk(nx, ny)) continue;
        const nIdx = ny * w + nx;
        const st = this._state(nx, ny, nIdx);
        if (st === closedMark) continue;
        let step = clr ? DCOST[d] * clearanceMultiplier(clr.get(nx, ny)) : DCOST[d];
        if (xc) step *= 1 + xc.get(nx, ny);
        const ng = cg + step;
        if ((st & GEN_MASK) === gen && Math.fround(ng) >= this._g(nx, ny, nIdx)) continue;
        if (!this._setOpen(nx, ny, nIdx, ng, cur) || !this._push(nIdx, ng + octile(nx, ny, tx, ty) * TIE_BREAK)) {
          this.truncated = true;
          this.reason = this._dense ? 'heap-cap' : 'workspace-cap';
          break;
        }
      }
      if (this.truncated) break;
    }
    this.status = this.truncated ? SEARCH_STATUS.BUDGET : SEARCH_STATUS.UNREACHABLE;
    if (!this.truncated) this.reason = 'drained';
    this._heapLen = 0;
    return this.status;
  }

  run() {
    while (this.status === SEARCH_STATUS.PENDING) this.step(this.slice);
    return this.status;
  }

  path() {
    if (this.status !== SEARCH_STATUS.FOUND || this._endIdx < 0) return null;
    const w = this.width;
    const out = [];
    let cur = this._endIdx;
    let guard = 0;
    while (cur >= 0 && guard++ < 262144) {
      const x = cur % w;
      const y = (cur - x) / w;
      out.push({ x, y });
      if (cur === this._startIdx) break;
      cur = this._parent(x, y, cur);
    }
    out.reverse();
    return out;
  }
}

export function findPathDeterministic(walkFn, width, height, sx, sy, gx, gy, opts = null) {
  const s = new NavSearch(opts);
  s.begin(walkFn, width, height, sx, sy, gx, gy, opts);
  s.run();
  return { status: s.status, path: s.path(), expanded: s.expanded, reason: s.reason };
}
