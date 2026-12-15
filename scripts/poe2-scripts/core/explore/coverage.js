export const COVERAGE_TILE = 8;
export const COVERAGE_REVEAL_RADIUS = 60;
export const COVERAGE_TAIL_SWEEP_PCT = 95;
export const COVERAGE_HEADING_BONUS = 1.15;
export const COVERAGE_HEADING_COS = 0.3;
export const COVERAGE_INIT_BUDGET = 600;

export const F_VISITED = 1;
export const F_DEAD = 2;
export const F_UNREACH = 4;
export const F_PROTECTED = 8;
export const F_WALK = 16;
export const F_KNOWN = 32;
const SKIP_MASK = F_VISITED | F_DEAD | F_UNREACH;

const A_E = 1;
const A_S = 2;
const A_W = 4;
const A_N = 8;

const _wp = { x: 0, y: 0, yieldTiles: 0, ok: false };

export class CoverageExplorer {
  constructor(width, height, opts = null) {
    const o = opts || {};
    this.width = Math.max(1, width | 0);
    this.height = Math.max(1, height | 0);
    this.tileSize = o.tileSize > 0 ? o.tileSize | 0 : COVERAGE_TILE;
    this.revealRadius = o.revealRadius > 0 ? o.revealRadius | 0 : COVERAGE_REVEAL_RADIUS;
    this.tilesW = Math.ceil(this.width / this.tileSize);
    this.tilesH = Math.ceil(this.height / this.tileSize);
    const n = this.tilesW * this.tilesH;
    this.n = n;
    this.flags = new Uint8Array(n);
    this.adj = new Uint8Array(n);
    this.ax = new Int16Array(n);
    this.ay = new Int16Array(n);
    this.bfsDist = new Int32Array(n);
    this.bfsQueue = new Int32Array(n);
    this.bfsOrigin = -1;
    this.bfsDirty = true;
    this.totalWalk = 0;
    this._initPhase = 0;
    this._initIdx = 0;
    this.hasLastPos = false;
    this.lastX = 0;
    this.lastY = 0;
    this.headingDX = 0;
    this.headingDY = 0;
    this._rf = null;
    this._stone = null;
    this._lastFloodWalk = null;
  }

  release() {
    this.flags = new Uint8Array(0);
    this.adj = new Uint8Array(0);
    this.ax = new Int16Array(0);
    this.ay = new Int16Array(0);
    this.bfsDist = new Int32Array(0);
    this.bfsQueue = new Int32Array(0);
    this._rf = null;
    this._lastFloodWalk = null;
    this.n = 0;
    this.tilesW = 0;
    this.tilesH = 0;
    this._initPhase = -1;
  }

  ready() {
    return this._initPhase === 2;
  }

  tileIndex(x, y) {
    const tx = Math.min(this.tilesW - 1, Math.max(0, Math.floor(x / this.tileSize)));
    const ty = Math.min(this.tilesH - 1, Math.max(0, Math.floor(y / this.tileSize)));
    return ty * this.tilesW + tx;
  }

  _scanTile(walkFn, idx) {
    const ts = this.tileSize;
    const tx = idx % this.tilesW;
    const ty = (idx / this.tilesW) | 0;
    const x0 = tx * ts;
    const y0 = ty * ts;
    const x1 = Math.min(x0 + ts, this.width);
    const y1 = Math.min(y0 + ts, this.height);
    const cx = Math.min(this.width - 1, x0 + (ts >> 1));
    const cy = Math.min(this.height - 1, y0 + (ts >> 1));
    let hx = -1;
    let hy = -1;
    if (walkFn(cx, cy)) {
      hx = cx;
      hy = cy;
    } else {
      for (let y = y0; y < y1 && hx < 0; y++) {
        for (let x = x0; x < x1; x++) {
          if (walkFn(x, y)) {
            hx = x;
            hy = y;
            break;
          }
        }
      }
    }
    if (hx >= 0) {
      this.flags[idx] |= F_WALK | F_KNOWN;
      this.ax[idx] = hx;
      this.ay[idx] = hy;
      this.totalWalk++;
    } else {
      this.flags[idx] = (this.flags[idx] & ~F_WALK) | F_KNOWN | F_VISITED;
    }
  }

  _connectedEast(walkFn, tx, ty) {
    const bx = (tx + 1) * this.tileSize;
    if (bx <= 0 || bx >= this.width) return false;
    const y0 = ty * this.tileSize;
    const y1 = Math.min(y0 + this.tileSize, this.height);
    for (let y = y0; y < y1; y++) if (walkFn(bx - 1, y) && walkFn(bx, y)) return true;
    return false;
  }

  _connectedSouth(walkFn, tx, ty) {
    const by = (ty + 1) * this.tileSize;
    if (by <= 0 || by >= this.height) return false;
    const x0 = tx * this.tileSize;
    const x1 = Math.min(x0 + this.tileSize, this.width);
    for (let x = x0; x < x1; x++) if (walkFn(x, by - 1) && walkFn(x, by)) return true;
    return false;
  }

  stepInit(walkFn, budget = COVERAGE_INIT_BUDGET) {
    if (this._initPhase === 2 || this._initPhase < 0) return this.ready();
    if (typeof walkFn !== 'function') return false;
    let left = Math.max(1, budget | 0);
    while (left > 0 && this._initPhase < 2) {
      if (this._initPhase === 0) {
        this._scanTile(walkFn, this._initIdx++);
        if (this._initIdx >= this.n) {
          this._initPhase = 1;
          this._initIdx = 0;
        }
      } else {
        const u = this._initIdx++;
        if (this.flags[u] & F_WALK) {
          const tx = u % this.tilesW;
          const ty = (u / this.tilesW) | 0;
          if (tx + 1 < this.tilesW && this.flags[u + 1] & F_WALK && this._connectedEast(walkFn, tx, ty)) {
            this.adj[u] |= A_E;
            this.adj[u + 1] |= A_W;
          }
          const s = u + this.tilesW;
          if (ty + 1 < this.tilesH && this.flags[s] & F_WALK && this._connectedSouth(walkFn, tx, ty)) {
            this.adj[u] |= A_S;
            this.adj[s] |= A_N;
          }
        }
        if (this._initIdx >= this.n) {
          this._initPhase = 2;
          this.bfsDirty = true;
        }
      }
      left--;
    }
    return this.ready();
  }

  initAll(walkFn) {
    while (!this.ready() && this._initPhase >= 0) this.stepInit(walkFn, 1 << 20);
    return this.ready();
  }

  markVisitedRadius(x, y, radius = 0) {
    if (!this.n || !Number.isFinite(x) || !Number.isFinite(y)) return 0;
    const r = radius > 0 ? radius : this.revealRadius;
    if (this.hasLastPos) {
      const dx = x - this.lastX;
      const dy = y - this.lastY;
      const d = Math.hypot(dx, dy);
      if (d >= 2) {
        this.headingDX = dx / d;
        this.headingDY = dy / d;
        this.lastX = x;
        this.lastY = y;
      }
    } else {
      this.lastX = x;
      this.lastY = y;
      this.hasLastPos = true;
    }
    const ts = this.tileSize;
    const minTX = Math.max(0, Math.floor((x - r) / ts));
    const maxTX = Math.min(this.tilesW - 1, Math.floor((x + r) / ts));
    const minTY = Math.max(0, Math.floor((y - r) / ts));
    const maxTY = Math.min(this.tilesH - 1, Math.floor((y + r) / ts));
    const r2 = r * r;
    let newly = 0;
    for (let ty = minTY; ty <= maxTY; ty++) {
      for (let tx = minTX; tx <= maxTX; tx++) {
        const idx = ty * this.tilesW + tx;
        const f = this.flags[idx];
        if (f & F_VISITED) continue;
        const axv = f & F_KNOWN ? this.ax[idx] : tx * ts + (ts >> 1);
        const ayv = f & F_KNOWN ? this.ay[idx] : ty * ts + (ts >> 1);
        const dx = axv - x;
        const dy = ayv - y;
        if (dx * dx + dy * dy <= r2) {
          this.flags[idx] = f | F_VISITED;
          newly++;
        }
      }
    }
    return newly;
  }

  isVisited(x, y) {
    return this.n > 0 && (this.flags[this.tileIndex(x, y)] & F_VISITED) !== 0;
  }

  protectCell(x, y) {
    if (!this.n) return;
    const i = this.tileIndex(x, y);
    this.flags[i] = (this.flags[i] | F_PROTECTED) & ~F_DEAD;
  }

  markUnreachable(x, y) {
    if (!this.n) return;
    const i = this.tileIndex(x, y);
    const f = this.flags[i];
    if (f & F_UNREACH) return;
    this.flags[i] = f | F_UNREACH;
    if (f & F_WALK && this.totalWalk > 0) this.totalWalk--;
  }

  isUnreachable(x, y) {
    return this.n > 0 && (this.flags[this.tileIndex(x, y)] & F_UNREACH) !== 0;
  }

  clearUnreachable() {
    let walk = 0;
    for (let i = 0; i < this.n; i++) {
      this.flags[i] &= ~F_UNREACH;
      if (this.flags[i] & F_WALK) walk++;
    }
    this.totalWalk = walk;
    this.bfsDirty = true;
  }

  _resolveStart(x, y) {
    const tx = Math.min(this.tilesW - 1, Math.max(0, Math.floor(x / this.tileSize)));
    const ty = Math.min(this.tilesH - 1, Math.max(0, Math.floor(y / this.tileSize)));
    const s = ty * this.tilesW + tx;
    if (this.flags[s] & F_WALK) return s;
    let best = -1;
    let bestD = Infinity;
    for (let r = 1; r <= 2 && best < 0; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const nx = tx + dx;
          const ny = ty + dy;
          if (nx < 0 || ny < 0 || nx >= this.tilesW || ny >= this.tilesH) continue;
          const i = ny * this.tilesW + nx;
          if (!(this.flags[i] & F_WALK)) continue;
          const d = Math.hypot(this.ax[i] - x, this.ay[i] - y);
          if (d < bestD) {
            bestD = d;
            best = i;
          }
        }
      }
    }
    return best;
  }

  tileBFS(x, y) {
    if (!this.ready()) return -1;
    const start = this._resolveStart(x, y);
    if (start < 0) {
      this.bfsOrigin = -1;
      return -1;
    }
    if (!this.bfsDirty && start === this.bfsOrigin) return start;
    const dist = this.bfsDist;
    const q = this.bfsQueue;
    dist.fill(-1);
    dist[start] = 0;
    let head = 0;
    let tail = 0;
    q[tail++] = start;
    const w = this.tilesW;
    while (head < tail) {
      const u = q[head++];
      const a = this.adj[u];
      const du = dist[u] + 1;
      if (a & A_E && dist[u + 1] < 0) {
        dist[u + 1] = du;
        q[tail++] = u + 1;
      }
      if (a & A_W && dist[u - 1] < 0) {
        dist[u - 1] = du;
        q[tail++] = u - 1;
      }
      if (a & A_S && dist[u + w] < 0) {
        dist[u + w] = du;
        q[tail++] = u + w;
      }
      if (a & A_N && dist[u - w] < 0) {
        dist[u - w] = du;
        q[tail++] = u - w;
      }
    }
    this.bfsOrigin = start;
    this.bfsDirty = false;
    return start;
  }

  steppingStone(px, py, gx, gy, maxStepCells) {
    const out = this._stone || (this._stone = { x: 0, y: 0, ok: false });
    out.ok = false;
    if (!this.ready() || !(maxStepCells > 0) || ![px, py, gx, gy].every(Number.isFinite)) return out;
    if (gx < 0 || gy < 0 || gx >= this.width || gy >= this.height) return out;
    const ts = this.tileSize;
    const w = this.tilesW;
    const target = Math.floor(gy / ts) * w + Math.floor(gx / ts);
    this.bfsDirty = true;
    const start = this.tileBFS(px, py);
    if (start < 0 || target < 0 || target >= this.n) return out;
    const dist = this.bfsDist;
    let d = dist[target];
    if (!(d > 0)) return out;
    const chain = this.bfsQueue;
    let cur = target;
    chain[d] = cur;
    while (d > 0) {
      const a = this.adj[cur];
      const want = d - 1;
      let nxt = -1;
      if (a & A_E && dist[cur + 1] === want) nxt = cur + 1;
      else if (a & A_W && dist[cur - 1] === want) nxt = cur - 1;
      else if (a & A_S && dist[cur + w] === want) nxt = cur + w;
      else if (a & A_N && dist[cur - w] === want) nxt = cur - w;
      if (nxt < 0) return out;
      cur = nxt;
      d = want;
      chain[d] = cur;
    }
    if (cur !== start) return out;
    const last = dist[target];
    const pick = Math.min(Math.max(2, Math.floor(maxStepCells / ts)), last);
    const pxr = Math.round(px);
    const pyr = Math.round(py);
    const ok = (k) => {
      const t = chain[k];
      if (!(this.flags[t] & F_WALK) || !(this.flags[t] & F_KNOWN)) return false;
      const cx = this.ax[t];
      const cy = this.ay[t];
      if ((cx === pxr && cy === pyr) || (cx === Math.round(gx) && cy === Math.round(gy))) return false;
      out.x = cx;
      out.y = cy;
      out.ok = true;
      return true;
    };
    for (let k = pick; k >= 1; k--) if (ok(k)) return out;
    for (let k = pick + 1; k <= last; k++) if (ok(k)) return out;
    return out;
  }

  restrictToReachable(x, y) {
    this.bfsDirty = true;
    if (this.tileBFS(x, y) < 0) return 0;
    let reach = 0;
    for (let i = 0; i < this.n; i++) {
      if (!(this.flags[i] & F_WALK)) continue;
      if (this.bfsDist[i] >= 0) {
        this.flags[i] &= ~F_UNREACH;
        reach++;
      } else {
        this.flags[i] |= F_UNREACH;
      }
    }
    if (reach > 0) this.totalWalk = reach;
    this.bfsDirty = true;
    return reach;
  }

  beginReachFlood(walkFn, x, y) {
    this._rf = null;
    if (!this.ready() || typeof walkFn !== 'function' || !Number.isFinite(x) || !Number.isFinite(y)) return false;
    const w = this.width;
    const h = this.height;
    let sx = Math.floor(x);
    let sy = Math.floor(y);
    if (!(sx >= 0 && sy >= 0 && sx < w && sy < h && walkFn(sx, sy))) {
      let bd = Infinity;
      let bx = -1;
      let by = -1;
      for (let dy = -16; dy <= 16; dy++) {
        for (let dx = -16; dx <= 16; dx++) {
          const d = dx * dx + dy * dy;
          const nx = sx + dx;
          const ny = sy + dy;
          if (d >= bd || d > 256 || nx < 0 || ny < 0 || nx >= w || ny >= h || !walkFn(nx, ny)) continue;
          bd = d;
          bx = nx;
          by = ny;
        }
      }
      if (bx < 0) return false;
      sx = bx;
      sy = by;
    }
    this._lastFloodWalk = walkFn;
    const seen = new Uint8Array((w * h + 7) >> 3);
    const start = sy * w + sx;
    seen[start >> 3] |= 1 << (start & 7);
    const q = new Int32Array(4096);
    q[0] = start;
    this._rf = { walkFn, seen, tileReach: new Uint8Array(this.n), q, head: 0, count: 1 };
    return true;
  }

  stepReachFlood(budget = 50000) {
    const rf = this._rf;
    if (!rf) return -2;
    const w = this.width;
    const h = this.height;
    const ts = this.tileSize;
    const walk = rf.walkFn;
    const seen = rf.seen;
    const tr = rf.tileReach;
    let left = Math.max(1, budget | 0);
    while (rf.count > 0 && left-- > 0) {
      const cur = rf.q[rf.head];
      rf.head = (rf.head + 1) % rf.q.length;
      rf.count--;
      const cx = cur % w;
      const cy = (cur - cx) / w;
      const tile = ((cy / ts) | 0) * this.tilesW + ((cx / ts) | 0);
      if (!tr[tile]) {
        tr[tile] = 1;
        this.ax[tile] = cx;
        this.ay[tile] = cy;
      }
      for (let d = 0; d < 4; d++) {
        const nx = d === 0 ? cx - 1 : d === 1 ? cx + 1 : cx;
        const ny = d === 2 ? cy - 1 : d === 3 ? cy + 1 : cy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const ni = ny * w + nx;
        if (seen[ni >> 3] & (1 << (ni & 7))) continue;
        seen[ni >> 3] |= 1 << (ni & 7);
        if (!walk(nx, ny)) continue;
        if (rf.count >= rf.q.length) {
          const old = rf.q;
          const grown = new Int32Array(old.length * 2);
          for (let k = 0; k < rf.count; k++) grown[k] = old[(rf.head + k) % old.length];
          rf.q = grown;
          rf.head = 0;
        }
        rf.q[(rf.head + rf.count) % rf.q.length] = ni;
        rf.count++;
      }
    }
    if (rf.count > 0) return -1;
    this._rf = null;
    let reach = 0;
    for (let i = 0; i < this.n; i++) {
      if (tr[i]) {
        this.flags[i] &= ~F_UNREACH;
        reach++;
      } else if (this.flags[i] & F_WALK) {
        this.flags[i] |= F_UNREACH;
      }
    }
    if (reach > 0) this.totalWalk = reach;
    this.bfsDirty = true;
    return reach;
  }

  reseedReachability(x, y) {
    this.clearUnreachable();
    if (this._lastFloodWalk && this.beginReachFlood(this._lastFloodWalk, x, y)) return true;
    this.restrictToReachable(x, y);
    return false;
  }

  reachFloodPending() {
    return Boolean(this._rf);
  }

  restrictToReachableCells(walkFn, x, y) {
    if (!this.beginReachFlood(walkFn, x, y)) return -2;
    let r = -1;
    while (r === -1) r = this.stepReachFlood(1 << 20);
    return r;
  }

  unexploredCount() {
    let c = 0;
    for (let i = 0; i < this.n; i++) {
      const f = this.flags[i];
      if (f & F_WALK && !(f & SKIP_MASK)) c++;
    }
    return c;
  }

  exploredPercent() {
    if (!this.ready()) return NaN;
    if (this.totalWalk <= 0) return 100;
    let v = 0;
    for (let i = 0; i < this.n; i++) {
      const f = this.flags[i];
      if (f & F_WALK && f & F_VISITED && !(f & F_UNREACH)) v++;
    }
    return Math.min(100, Math.floor((v * 100) / this.totalWalk));
  }

  _neighbours(u, out) {
    const a = this.adj[u];
    const w = this.tilesW;
    let k = 0;
    if (a & A_E) out[k++] = u + 1;
    if (a & A_W) out[k++] = u - 1;
    if (a & A_S) out[k++] = u + w;
    if (a & A_N) out[k++] = u - w;
    return k;
  }

  pruneVisitedDeadEnds(maxPocketTiles = 3) {
    if (!this.ready()) return 0;
    let remaining = this.unexploredCount();
    if (remaining === 0) return 0;
    const seen = this.bfsDist;
    seen.fill(-1);
    this.bfsDirty = true;
    const q = this.bfsQueue;
    const nb = [0, 0, 0, 0];
    let pruned = 0;
    for (let i = 0; i < this.n; i++) {
      const fi = this.flags[i];
      if (!(fi & F_WALK) || fi & (F_VISITED | F_DEAD) || seen[i] === -2) continue;
      let head = 0;
      let tail = 0;
      q[tail++] = i;
      seen[i] = -2;
      let touchesVisited = false;
      let touchesProtected = (fi & F_PROTECTED) !== 0;
      while (head < tail) {
        const u = q[head++];
        const k = this._neighbours(u, nb);
        for (let j = 0; j < k; j++) {
          const v = nb[j];
          const fv = this.flags[v];
          if (fv & (F_VISITED | F_DEAD)) {
            touchesVisited = true;
            continue;
          }
          if (seen[v] !== -2) {
            seen[v] = -2;
            if (fv & F_PROTECTED) touchesProtected = true;
            q[tail++] = v;
          }
        }
      }
      if (touchesVisited && !touchesProtected && tail <= maxPocketTiles && tail < remaining) {
        for (let j = 0; j < tail; j++) {
          const t = q[j];
          if (!(this.flags[t] & F_DEAD) && !(this.flags[t] & F_PROTECTED)) {
            this.flags[t] |= F_DEAD;
            pruned++;
            remaining--;
          }
        }
      }
    }
    return pruned;
  }

  nextWaypoint(fx, fy, skip = null) {
    const out = _wp;
    out.ok = false;
    out.yieldTiles = 0;
    if (!this.ready()) return out;
    const ts = this.tileSize;
    const rr = this.revealRadius;
    const radTiles = Math.ceil(rr / ts);
    const r2 = rr * rr;
    const invRad = 1 / Math.max(rr, 1);
    const maxYield = (2 * radTiles + 1) * (2 * radTiles + 1);
    const hasBFS = this.tileBFS(fx, fy) >= 0;
    const dist = this.bfsDist;
    let hasReachable = false;
    if (hasBFS) {
      for (let i = 0; i < this.n; i++) {
        const f = this.flags[i];
        if (dist[i] < 0 || !(f & F_WALK) || f & SKIP_MASK) continue;
        if (skip && skip(this.ax[i], this.ay[i])) continue;
        hasReachable = true;
        break;
      }
    }
    const tail = this.exploredPercent() >= COVERAGE_TAIL_SWEEP_PCT;
    const hasHeading = this.headingDX !== 0 || this.headingDY !== 0;
    let bestScore = -1;
    let bestYield = 0;
    let bx = 0;
    let by = 0;
    let found = false;
    for (let ty = 0; ty < this.tilesH; ty++) {
      for (let tx = 0; tx < this.tilesW; tx++) {
        const idx = ty * this.tilesW + tx;
        const f = this.flags[idx];
        if (!(f & F_WALK) || f & SKIP_MASK) continue;
        const cx = this.ax[idx];
        const cy = this.ay[idx];
        if (hasReachable && dist[idx] < 0) continue;
        const euclid = Math.hypot(cx - fx, cy - fy);
        let d = euclid;
        if (hasReachable && dist[idx] * ts > d) d = dist[idx] * ts;
        if (tail) {
          const score = 1 / (1 + d * invRad);
          if (
            (!found ||
              score > bestScore + 1e-9 ||
              (Math.abs(score - bestScore) <= 1e-9 && (cy < by || (cy === by && cx < bx)))) &&
            !(skip && skip(cx, cy))
          ) {
            found = true;
            bestScore = score;
            bestYield = 1;
            bx = cx;
            by = cy;
          }
          continue;
        }
        if (found && (maxYield * COVERAGE_HEADING_BONUS) / (1 + d * invRad) < bestScore - 1e-9) continue;
        let yieldN = 0;
        const y0 = Math.max(0, ty - radTiles);
        const y1 = Math.min(this.tilesH - 1, ty + radTiles);
        const x0 = Math.max(0, tx - radTiles);
        const x1 = Math.min(this.tilesW - 1, tx + radTiles);
        for (let ny = y0; ny <= y1; ny++) {
          const row = ny * this.tilesW;
          for (let nx = x0; nx <= x1; nx++) {
            const ni = row + nx;
            const nf = this.flags[ni];
            if (!(nf & F_WALK) || nf & SKIP_MASK) continue;
            const dx = this.ax[ni] - cx;
            const dy = this.ay[ni] - cy;
            if (dx * dx + dy * dy <= r2) yieldN++;
          }
        }
        if (yieldN === 0) continue;
        if (skip && skip(cx, cy)) continue;
        let score = yieldN / (1 + d * invRad);
        if (hasHeading && euclid > 1e-6) {
          const dot = ((cx - fx) * this.headingDX + (cy - fy) * this.headingDY) / euclid;
          if (dot > COVERAGE_HEADING_COS) score *= COVERAGE_HEADING_BONUS;
        }
        if (
          !found ||
          score > bestScore + 1e-9 ||
          (Math.abs(score - bestScore) <= 1e-9 &&
            (yieldN > bestYield || (yieldN === bestYield && (cy < by || (cy === by && cx < bx)))))
        ) {
          found = true;
          bestScore = score;
          bestYield = yieldN;
          bx = cx;
          by = cy;
        }
      }
    }
    out.ok = found;
    out.x = bx;
    out.y = by;
    out.yieldTiles = bestYield;
    return out;
  }
}
