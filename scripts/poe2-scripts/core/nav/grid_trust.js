import { shiftTime } from '../session/clock.js';

export const GRID_TRUST_MIN_WALKABLE = 400;
export const GRID_TRUST_PLAYER_REACH = 6;
export const GRID_TRUST_RECHECK_REACH = 10;
export const GRID_TRUST_OFF_GRID_LIMIT = 45;
export const GRID_TRUST_SETTLE_DELAY_MS = 400;
export const GRID_TRUST_SETTLE_READS = 3;
export const GRID_TRUST_GIVE_UP_MS = 4000;
const SAMPLE_STRIDE = 4;

export function walkableWithin(walkFn, width, height, px, py, reach) {
  const cx = Math.round(px);
  const cy = Math.round(py);
  const x0 = Math.max(0, cx - reach);
  const x1 = Math.min(width - 1, cx + reach);
  const y0 = Math.max(0, cy - reach);
  const y1 = Math.min(height - 1, cy + reach);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (walkFn(x, y)) return true;
  return false;
}

export function sampledWalkableCount(walkFn, width, height) {
  let n = 0;
  for (let y = 0; y < height; y += SAMPLE_STRIDE) {
    for (let x = 0; x < width; x += SAMPLE_STRIDE) if (walkFn(x, y)) n++;
  }
  return n * SAMPLE_STRIDE * SAMPLE_STRIDE;
}

export class GridTrust {
  constructor() {
    this.reset();
  }

  reset() {
    this.trusted = false;
    this.settled = false;
    this.gaveUp = false;
    this.reason = 'unread';
    this._w = 0;
    this._h = 0;
    this._reads = 0;
    this._lastSig = -1;
    this._nextReadAt = -Infinity;
    this._firstAt = -1;
    this._offGrid = 0;
  }

  _resettle(now) {
    this.trusted = false;
    this.settled = false;
    this._reads = 0;
    this._lastSig = -1;
    this._nextReadAt = now;
    this._firstAt = now;
    this._offGrid = 0;
  }

  _read(walkFn, width, height, px, py) {
    if (!(px >= 0 && py >= 0 && px < width && py < height)) {
      this.reason = 'player-off-grid';
      return -1;
    }
    if (!walkableWithin(walkFn, width, height, px, py, GRID_TRUST_PLAYER_REACH)) {
      this.reason = 'no-walkable-near-player';
      return -1;
    }
    const sig = sampledWalkableCount(walkFn, width, height);
    if (sig < GRID_TRUST_MIN_WALKABLE) {
      this.reason = 'too-few-walkable';
      return -1;
    }
    return sig;
  }

  observe(now, walkFn, width, height, px, py) {
    if (typeof walkFn !== 'function' || !(width > 0) || !(height > 0)) {
      this.reason = 'no-grid';
      return false;
    }
    if (width !== this._w || height !== this._h) {
      this._w = width;
      this._h = height;
      this.gaveUp = false;
      this._resettle(now);
    }
    if (this._firstAt < 0) this._firstAt = now;
    if (this.trusted) {
      if (walkableWithin(walkFn, width, height, px, py, GRID_TRUST_RECHECK_REACH)) {
        this._offGrid = 0;
      } else if (!this.gaveUp && ++this._offGrid >= GRID_TRUST_OFF_GRID_LIMIT) {
        this.reason = 'off-grid';
        this.gaveUp = false;
        this._resettle(now);
        return false;
      }
      if (this.settled || this.gaveUp || now < this._nextReadAt) return true;
      this._nextReadAt = now + GRID_TRUST_SETTLE_DELAY_MS;
      const sig = this._read(walkFn, width, height, px, py);
      if (sig < 0) {
        this._resettle(now);
        return false;
      }
      this._reads++;
      if (sig === this._lastSig || this._reads >= GRID_TRUST_SETTLE_READS) this.settled = true;
      this._lastSig = sig;
      return true;
    }
    if (now < this._nextReadAt) return this._giveUp(now);
    this._nextReadAt = now + GRID_TRUST_SETTLE_DELAY_MS;
    const sig = this._read(walkFn, width, height, px, py);
    if (sig < 0) return this._giveUp(now);
    this.trusted = true;
    this.reason = '';
    this._reads = 1;
    this._lastSig = sig;
    return true;
  }

  shiftClock(gap) {
    this._firstAt = shiftTime(this._firstAt, gap);
    this._nextReadAt = shiftTime(this._nextReadAt, gap);
  }

  _giveUp(now) {
    if (now - this._firstAt >= GRID_TRUST_GIVE_UP_MS) {
      this.trusted = true;
      this.settled = true;
      this.gaveUp = true;
      return true;
    }
    return false;
  }
}
