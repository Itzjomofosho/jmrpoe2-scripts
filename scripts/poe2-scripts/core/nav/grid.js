export const CLEARANCE_MAX = 5;
const CHUNK_SHIFT = 6;
const CHUNK_SIZE = 64;
const CHUNK_MASK = 63;
const CHUNK_CELLS = 4096;
const HALO = CLEARANCE_MAX;
const WIN = CHUNK_SIZE + 2 * HALO;
const WIN_CELLS = WIN * WIN;
export const DEFAULT_CLEARANCE_CHUNKS = 96;

export function clearanceMultiplier(v) {
  const c = v < 1 ? 1 : v > CLEARANCE_MAX ? CLEARANCE_MAX : v;
  return 1 + 0.2 * (CLEARANCE_MAX - c);
}

export class ClearanceGrid {
  constructor(width, height, walkFn, opts = null) {
    this.width = Math.max(0, width | 0);
    this.height = Math.max(0, height | 0);
    this.walkFn = walkFn;
    const mc = opts && Number.isFinite(opts.maxChunks) ? Math.trunc(opts.maxChunks) : DEFAULT_CLEARANCE_CHUNKS;
    this.maxChunks = Math.max(4, Math.min(512, mc));
    this._chunks = new Map();
    this._pool = [];
    this._win = new Uint8Array(WIN_CELLS);
    this._dist = new Uint8Array(WIN_CELLS);
    this._queue = new Int32Array(WIN_CELLS);
    this._lastKey = -1;
    this._lastChunk = null;
    this.computedChunks = 0;
  }

  setWalkFn(walkFn) {
    if (walkFn !== this.walkFn) {
      this.walkFn = walkFn;
      this.clear();
    }
  }

  clear() {
    for (const buf of this._chunks.values()) {
      if (this._pool.length < this.maxChunks) this._pool.push(buf);
    }
    this._chunks.clear();
    this._lastKey = -1;
    this._lastChunk = null;
  }

  release() {
    this._chunks.clear();
    this._pool.length = 0;
    this._lastKey = -1;
    this._lastChunk = null;
  }

  get chunkCount() {
    return this._chunks.size;
  }

  invalidateRect(x0, y0, x1, y1) {
    if (this._chunks.size === 0) return;
    const cx0 = Math.max(0, (Math.floor(Math.min(x0, x1)) - HALO) >> CHUNK_SHIFT);
    const cy0 = Math.max(0, (Math.floor(Math.min(y0, y1)) - HALO) >> CHUNK_SHIFT);
    const cx1 = (Math.floor(Math.max(x0, x1)) + HALO) >> CHUNK_SHIFT;
    const cy1 = (Math.floor(Math.max(y0, y1)) + HALO) >> CHUNK_SHIFT;
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const key = cy * 65536 + cx;
        const buf = this._chunks.get(key);
        if (!buf) continue;
        this._chunks.delete(key);
        if (this._pool.length < this.maxChunks) this._pool.push(buf);
      }
    }
    this._lastKey = -1;
    this._lastChunk = null;
  }

  get(x, y) {
    x = Math.floor(x);
    y = Math.floor(y);
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return 0;
    const key = (y >> CHUNK_SHIFT) * 65536 + (x >> CHUNK_SHIFT);
    let buf;
    if (key === this._lastKey && this._lastChunk) {
      buf = this._lastChunk;
    } else {
      buf = this._chunks.get(key);
      if (buf) {
        this._chunks.delete(key);
        this._chunks.set(key, buf);
      } else {
        buf = this._computeChunk(x >> CHUNK_SHIFT, y >> CHUNK_SHIFT, key);
      }
      this._lastKey = key;
      this._lastChunk = buf;
    }
    return buf[((y & CHUNK_MASK) << CHUNK_SHIFT) | (x & CHUNK_MASK)];
  }

  costMult(x, y) {
    return clearanceMultiplier(this.get(x, y));
  }

  _takeBuffer() {
    if (this._chunks.size >= this.maxChunks) {
      const oldestKey = this._chunks.keys().next().value;
      const buf = this._chunks.get(oldestKey);
      this._chunks.delete(oldestKey);
      return buf;
    }
    return this._pool.length > 0 ? this._pool.pop() : new Uint8Array(CHUNK_CELLS);
  }

  _computeChunk(chx, chy, key) {
    const buf = this._takeBuffer();
    const W = this.width;
    const H = this.height;
    const ox = chx * CHUNK_SIZE - HALO;
    const oy = chy * CHUNK_SIZE - HALO;
    const win = this._win;
    const dist = this._dist;
    const q = this._queue;
    const walk = this.walkFn;
    for (let wy = 0; wy < WIN; wy++) {
      const gy = oy + wy;
      const row = wy * WIN;
      for (let wx = 0; wx < WIN; wx++) {
        const gx = ox + wx;
        win[row + wx] = gx >= 0 && gy >= 0 && gx < W && gy < H && walk(gx, gy) ? 1 : 0;
      }
    }
    dist.fill(0);
    let qt = 0;
    for (let wy = 0; wy < WIN; wy++) {
      const gy = oy + wy;
      const row = wy * WIN;
      for (let wx = 0; wx < WIN; wx++) {
        const i = row + wx;
        if (!win[i]) continue;
        const gx = ox + wx;
        let seed = gx === 0 || gy === 0 || gx === W - 1 || gy === H - 1;
        if (!seed) {
          seed =
            (wx > 0 && !win[i - 1]) ||
            (wx < WIN - 1 && !win[i + 1]) ||
            (wy > 0 && !win[i - WIN]) ||
            (wy < WIN - 1 && !win[i + WIN]);
        }
        if (seed) {
          dist[i] = 1;
          q[qt++] = i;
        }
      }
    }
    let qh = 0;
    while (qh < qt) {
      const i = q[qh++];
      const cur = dist[i];
      if (cur >= CLEARANCE_MAX) continue;
      const wx = i % WIN;
      const wy = (i - wx) / WIN;
      const nv = cur + 1;
      if (wx > 0 && win[i - 1] && dist[i - 1] === 0) {
        dist[i - 1] = nv;
        q[qt++] = i - 1;
      }
      if (wx < WIN - 1 && win[i + 1] && dist[i + 1] === 0) {
        dist[i + 1] = nv;
        q[qt++] = i + 1;
      }
      if (wy > 0 && win[i - WIN] && dist[i - WIN] === 0) {
        dist[i - WIN] = nv;
        q[qt++] = i - WIN;
      }
      if (wy < WIN - 1 && win[i + WIN] && dist[i + WIN] === 0) {
        dist[i + WIN] = nv;
        q[qt++] = i + WIN;
      }
    }
    for (let ly = 0; ly < CHUNK_SIZE; ly++) {
      const wrow = (ly + HALO) * WIN + HALO;
      const brow = ly << CHUNK_SHIFT;
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const wi = wrow + lx;
        buf[brow | lx] = win[wi] ? (dist[wi] === 0 ? CLEARANCE_MAX : dist[wi]) : 0;
      }
    }
    this._chunks.set(key, buf);
    this.computedChunks++;
    return buf;
  }
}

export function computeClearanceReference(width, height, walkFn) {
  const n = width * height;
  const out = new Uint8Array(n);
  const q = new Int32Array(n);
  let qt = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!walkFn(x, y)) continue;
      const i = y * width + x;
      if (
        x === 0 ||
        y === 0 ||
        x === width - 1 ||
        y === height - 1 ||
        !walkFn(x - 1, y) ||
        !walkFn(x + 1, y) ||
        !walkFn(x, y - 1) ||
        !walkFn(x, y + 1)
      ) {
        out[i] = 1;
        q[qt++] = i;
      }
    }
  }
  let qh = 0;
  while (qh < qt) {
    const i = q[qh++];
    if (out[i] >= CLEARANCE_MAX) continue;
    const x = i % width;
    const y = (i - x) / width;
    const nb = [
      [x + 1, y],
      [x - 1, y],
      [x, y + 1],
      [x, y - 1],
    ];
    for (const [nx, ny] of nb) {
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const j = ny * width + nx;
      if (!walkFn(nx, ny) || out[j] !== 0) continue;
      out[j] = out[i] + 1;
      q[qt++] = j;
    }
  }
  for (let i = 0; i < n; i++) {
    const x = i % width;
    const y = (i - x) / width;
    if (walkFn(x, y) && out[i] === 0) out[i] = CLEARANCE_MAX;
  }
  return out;
}
