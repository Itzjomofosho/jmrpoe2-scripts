import { markRoomVisits } from '../nav/recovery_guards.js';

export const ROOM_PROGRESS_INTERVAL_MS = 250;

export function centredRooms(rooms) {
  const out = [];
  if (!Array.isArray(rooms)) return out;
  for (let i = 0; i < rooms.length; i++) {
    const r = rooms[i];
    if (!r) continue;
    const { minX, minY, maxX, maxY } = r;
    if (!Number.isFinite(minX) || !Number.isFinite(minY) || !Number.isFinite(maxX) || !Number.isFinite(maxY)) continue;
    out.push({
      name: String(r.name || ''),
      minX,
      minY,
      maxX,
      maxY,
      x: Math.round((minX + maxX) / 2),
      y: Math.round((minY + maxY) / 2),
    });
  }
  return out;
}

export class RoomProgress {
  constructor() {
    this.areaKey = '';
    this._src = null;
    this.rooms = [];
    this.visited = new Set();
    this._markedAt = -Infinity;
    this._result = { visited: 0, total: 0 };
  }

  reset() {
    this.areaKey = '';
    this._src = null;
    this.rooms = [];
    this.visited.clear();
    this._markedAt = -Infinity;
  }

  observe(areaKey, rooms, px, py, now) {
    const key = String(areaKey || '');
    if (key !== this.areaKey) {
      this.areaKey = key;
      this.visited.clear();
      this._src = null;
    }
    if (rooms !== this._src) {
      this._src = rooms;
      this.rooms = centredRooms(rooms);
      this._markedAt = -Infinity;
    }
    if (this.rooms.length > 0 && Number.isFinite(px) && Number.isFinite(py)) {
      if (now - this._markedAt >= ROOM_PROGRESS_INTERVAL_MS || now < this._markedAt) {
        this._markedAt = now;
        markRoomVisits(this.rooms, px, py, this.visited);
      }
    }
    this._result.visited = Math.min(this.visited.size, this.rooms.length);
    this._result.total = this.rooms.length;
    return this._result;
  }
}

export function roomProgressText(p) {
  return p && p.total > 0 ? 'Rooms visited ' + p.visited + '/' + p.total : '';
}
