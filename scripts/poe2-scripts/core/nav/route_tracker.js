export const ROUTE_REACH_CELLS = 8;
export const ROUTE_OFF_PATH_CELLS = 18;
export const ROUTE_PROGRESS_WINDOW_MS = 300;
export const ROUTE_LOOKAHEAD_CELLS = 14;
export const ROUTE_TOUCH_CELLS = 1.5;
const RING = 64;

export function pointSegmentDistance(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = 0;
  if (len2 > 1e-9) {
    t = ((px - ax) * dx + (py - ay) * dy) / len2;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
  }
  const cx = ax + dx * t;
  const cy = ay + dy * t;
  return Math.hypot(px - cx, py - cy);
}

export function compactRouteVertices(rawPts) {
  const out = [];
  if (!Array.isArray(rawPts)) return out;
  for (let i = 0; i < rawPts.length; i++) {
    const p = rawPts[i];
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    const x = Math.round(p.x);
    const y = Math.round(p.y);
    const n = out.length;
    if (n > 0 && out[n - 1].x === x && out[n - 1].y === y) continue;
    if (n >= 2) {
      const a = out[n - 2];
      const b = out[n - 1];
      const cross = (b.x - a.x) * (y - b.y) - (b.y - a.y) * (x - b.x);
      const dot = (b.x - a.x) * (x - b.x) + (b.y - a.y) * (y - b.y);
      if (cross === 0 && dot > 0) {
        b.x = x;
        b.y = y;
        continue;
      }
    }
    out.push({ x, y });
  }
  return out;
}

export function snapRouteVertices(pts, walkFn, maxR = 4) {
  if (!Array.isArray(pts) || typeof walkFn !== 'function') return 0;
  let moved = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (walkFn(p.x, p.y)) continue;
    let done = false;
    for (let r = 1; r <= maxR && !done; r++) {
      let bx = 0;
      let by = 0;
      let bd = Infinity;
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          if (!walkFn(p.x + dx, p.y + dy)) continue;
          const d = dx * dx + dy * dy;
          if (d < bd) {
            bd = d;
            bx = p.x + dx;
            by = p.y + dy;
          }
        }
      }
      if (bd < Infinity) {
        p.x = bx;
        p.y = by;
        moved++;
        done = true;
      }
    }
  }
  return moved;
}

export class RouteTracker {
  constructor(cfg = null) {
    const c = cfg || {};
    this.reach = Number.isFinite(c.reach) ? c.reach : ROUTE_REACH_CELLS;
    this.offPath = Number.isFinite(c.offPath) ? c.offPath : ROUTE_OFF_PATH_CELLS;
    this.windowMs = Number.isFinite(c.windowMs) ? c.windowMs : ROUTE_PROGRESS_WINDOW_MS;
    this.minProgress = Number.isFinite(c.minProgress) ? c.minProgress : 0;
    this.cellCentre = Number.isFinite(c.cellCentre) ? c.cellCentre : 0;
    this.path = null;
    this.cursor = 0;
    this.prevX = 0;
    this.prevY = 0;
    this._t = new Float64Array(RING);
    this._d = new Float64Array(RING);
    this._head = 0;
    this._len = 0;
    this.status = {
      active: false,
      arrived: false,
      needsReplan: false,
      reason: '',
      cursor: 0,
      wpX: 0,
      wpY: 0,
      perp: 0,
      progress: 0,
      advanced: false,
    };
  }

  setPath(path, startX, startY, startIdx = 0) {
    this.path = Array.isArray(path) && path.length > 0 ? path : null;
    this.cursor = Math.max(0, Math.min(startIdx | 0, this.path ? this.path.length : 0));
    this.prevX = Number.isFinite(startX) ? startX : this.path ? this.path[0].x : 0;
    this.prevY = Number.isFinite(startY) ? startY : this.path ? this.path[0].y : 0;
    if (this.path && this.cursor > 0) {
      this.prevX = this.path[this.cursor - 1].x;
      this.prevY = this.path[this.cursor - 1].y;
    }
    this._len = 0;
    this._head = 0;
  }

  clear() {
    this.path = null;
    this.cursor = 0;
    this._len = 0;
    this._head = 0;
  }

  _resetWindow() {
    this._len = 0;
    this._head = 0;
  }

  _pushSample(t, d) {
    if (this._len === RING) {
      this._head = (this._head + 1) % RING;
      this._len--;
    }
    const i = (this._head + this._len) % RING;
    this._t[i] = t;
    this._d[i] = d;
    this._len++;
  }

  update(px, py, now, losFn = null) {
    const st = this.status;
    st.needsReplan = false;
    st.reason = '';
    st.progress = 0;
    st.advanced = false;
    const path = this.path;
    if (!path || this.cursor >= path.length) {
      st.active = false;
      st.arrived = Boolean(path);
      st.cursor = this.cursor;
      return st;
    }
    while (this.cursor < path.length) {
      const wp = path[this.cursor];
      const dWp = Math.hypot(px - wp.x, py - wp.y);
      if (
        dWp <= this.reach &&
        (dWp <= ROUTE_TOUCH_CELLS || !losFn || losFn(px, py, wp.x + this.cellCentre, wp.y + this.cellCentre))
      ) {
        this.prevX = wp.x;
        this.prevY = wp.y;
        this.cursor++;
        st.advanced = true;
        continue;
      }
      break;
    }
    st.cursor = this.cursor;
    if (this.cursor >= path.length) {
      this._resetWindow();
      st.active = false;
      st.arrived = true;
      return st;
    }
    if (st.advanced) this._resetWindow();
    const wp = path[this.cursor];
    const curDist = Math.hypot(px - wp.x, py - wp.y);
    const perp = pointSegmentDistance(px, py, this.prevX, this.prevY, wp.x, wp.y);
    st.active = true;
    st.arrived = false;
    st.wpX = wp.x;
    st.wpY = wp.y;
    st.perp = perp;
    if (perp > this.offPath) {
      st.needsReplan = true;
      st.reason = 'off_path';
      return st;
    }
    if (this._len > 0) {
      const lastT = this._t[(this._head + this._len - 1) % RING];
      if (now - lastT > this.windowMs || now < lastT) this._resetWindow();
    }
    this._pushSample(now, curDist);
    if (this._len >= 2 && now - this._t[this._head] >= this.windowMs) {
      while (this._len > 1) {
        const nextIdx = (this._head + 1) % RING;
        if (now - this._t[nextIdx] >= this.windowMs) {
          this._head = nextIdx;
          this._len--;
        } else {
          break;
        }
      }
      const progress = this._d[this._head] - curDist;
      st.progress = progress;
      if (progress < this.minProgress) {
        st.needsReplan = true;
        st.reason = 'negative_progress';
      }
    }
    return st;
  }
}

const _steer = { x: 0, y: 0, ok: false, segIdx: -1 };

function _seeAt(los, px, py, cc, x, y) {
  return !los || los(px, py, Math.round(x) + cc, Math.round(y) + cc);
}

export function lookaheadLOS(path, fromIdx, px, py, losFn, lookahead = ROUTE_LOOKAHEAD_CELLS, cellCentre = 0) {
  _steer.ok = false;
  _steer.segIdx = -1;
  if (!Array.isArray(path) || path.length === 0) return _steer;
  const los = typeof losFn === 'function' ? losFn : null;
  const first = Math.max(0, Math.min(path.length - 1, (fromIdx | 0) - 1));
  const cc = Number.isFinite(cellCentre) ? cellCentre : 0;
  if (first === path.length - 1) {
    const p = path[first];
    if (_seeAt(los, px, py, cc, p.x, p.y)) {
      _steer.x = p.x;
      _steer.y = p.y;
      _steer.ok = true;
      _steer.segIdx = first;
    }
    return _steer;
  }
  let bestSeg = -1;
  let bestT = 0;
  let bestDist = Infinity;
  const lastSeg = Math.min(path.length - 1, first + 24);
  for (let i = first; i < lastSeg; i++) {
    const ax = path[i].x;
    const ay = path[i].y;
    const dx = path[i + 1].x - ax;
    const dy = path[i + 1].y - ay;
    const len2 = dx * dx + dy * dy;
    let t = 0;
    if (len2 > 1e-6) {
      t = ((px - ax) * dx + (py - ay) * dy) / len2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
    }
    const cx = ax + dx * t;
    const cy = ay + dy * t;
    const d = Math.hypot(px - cx, py - cy);
    if (d > bestDist + 1e-6) continue;
    if (!_seeAt(los, px, py, cc, cx, cy)) continue;
    if (d < bestDist - 1e-6 || i > bestSeg) {
      bestDist = d;
      bestSeg = i;
      bestT = t;
    }
  }
  if (bestSeg < 0) return _steer;
  const sx = path[bestSeg].x + (path[bestSeg + 1].x - path[bestSeg].x) * bestT;
  const sy = path[bestSeg].y + (path[bestSeg + 1].y - path[bestSeg].y) * bestT;
  let bx = sx;
  let by = sy;
  let remaining = lookahead;
  if (bestDist > lookahead) {
    const sc = lookahead / bestDist;
    bx = px + (sx - px) * sc;
    by = py + (sy - py) * sc;
  } else {
    for (let i = bestSeg; i < path.length - 1 && remaining > 1e-6; i++) {
      const ax = i === bestSeg ? sx : path[i].x;
      const ay = i === bestSeg ? sy : path[i].y;
      const ex = path[i + 1].x;
      const ey = path[i + 1].y;
      const segLen = Math.hypot(ex - ax, ey - ay);
      if (segLen <= 1e-6) continue;
      const stepLen = Math.min(segLen, remaining);
      const f = stepLen / segLen;
      const qx = ax + (ex - ax) * f;
      const qy = ay + (ey - ay) * f;
      if (_seeAt(los, px, py, cc, qx, qy)) {
        bx = qx;
        by = qy;
        remaining -= stepLen;
        _steer.segIdx = i;
        continue;
      }
      let lo = 0;
      let hi = f;
      for (let k = 0; k < 6; k++) {
        const mid = (lo + hi) * 0.5;
        if (_seeAt(los, px, py, cc, ax + (ex - ax) * mid, ay + (ey - ay) * mid)) lo = mid;
        else hi = mid;
      }
      if (lo > 0) {
        bx = ax + (ex - ax) * lo;
        by = ay + (ey - ay) * lo;
        _steer.segIdx = i;
      }
      break;
    }
  }
  if (!_seeAt(los, px, py, cc, bx, by)) return _steer;
  _steer.x = Math.round(bx);
  _steer.y = Math.round(by);
  _steer.ok = true;
  if (_steer.segIdx < 0) _steer.segIdx = bestSeg;
  return _steer;
}
