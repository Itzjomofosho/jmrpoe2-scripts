export const INTRA_STAIRS_USED_MS = 600000;
export const INTRA_STAIRS_LANDING_MS = 8000;
export const INTRA_STAIRS_LANDING_REACH = 30;
export const INTRA_STAIRS_CROSS_CELLS = 25;
export const INTRA_STAIRS_EXPLORED_PCT = 75;
export const INTRA_STAIRS_BLACKLIST_MS = 1800000;

const INTRA_RE = /stairs|elevator|lift|passageway|ladder|rope/;

export function isIntraAreaStairs(obj, areaCode = '') {
  if (!obj) return false;
  const kind = String(obj.kind || obj.type || '');
  if (kind !== 'AreaTransition' && kind !== 'Transition') return false;
  const dc = String(obj.destinationCode || '').trim();
  if (dc && dc !== areaCode && dc.replace(/_?[a-z]$/i, '') !== String(areaCode).replace(/_?[a-z]$/i, '')) return false;
  if (String(obj.destinationName || '').trim()) return false;
  const name = String(obj.name || '').trim();
  if (name.toLowerCase() === 'stairs') return true;
  return INTRA_RE.test((String(obj.metadata || '') + ' ' + name).toLowerCase());
}

export class IntraStairsMemory {
  constructor() {
    this._used = new Map();
    this._fail = new Map();
    this.usedAt = -Infinity;
  }

  _usedSet(k, exp) {
    if (this._used.size >= 64 && !this._used.has(k)) this._used.clear();
    this._used.set(k, exp);
  }

  reset() {
    this._used.clear();
    this._fail.clear();
    this.usedAt = -Infinity;
  }

  static crossed(beforeX, beforeY, afterX, afterY) {
    return Math.hypot(afterX - beforeX, afterY - beforeY) >= INTRA_STAIRS_CROSS_CELLS;
  }

  noteUsed(key, now) {
    this._usedSet(String(key), now + INTRA_STAIRS_USED_MS);
    this.usedAt = now;
  }

  noteFailed(key, now) {
    const k = String(key);
    const n = (this._fail.get(k) || 0) + 1;
    if (this._fail.size >= 64) this._fail.clear();
    this._fail.set(k, n);
    if (n >= 2) {
      this._usedSet(k, now + INTRA_STAIRS_BLACKLIST_MS);
      this._fail.delete(k);
    }
  }

  usable(key, dist, now) {
    const k = String(key);
    const exp = this._used.get(k);
    if (exp !== undefined && now < exp) return false;
    if (now - this.usedAt < INTRA_STAIRS_LANDING_MS && dist <= INTRA_STAIRS_LANDING_REACH) {
      this._usedSet(k, now + INTRA_STAIRS_USED_MS);
      return false;
    }
    return true;
  }
}

export function campaignFloorDirection(areaCode) {
  switch (String(areaCode || '')) {
    case 'G1_15':
      return 'Stairs Down';
    case 'G3_12':
      return 'Stairs Up';
    default:
      return '';
  }
}

export function isFloorLift(areaCode, metadata) {
  const m = String(metadata || '');
  return (
    String(areaCode || '') === 'G1_15' &&
    (m.endsWith('/BossElevatorTransitionDown') || m.endsWith('/BossElevatorTransitionUp'))
  );
}

export const FLOOR_LIFT_REACH = 14;
export const FLOOR_BOSS_DOOR_PREP_REACH = 35;

export function ridingFloorLift(s) {
  const o = s || {};
  if (!isFloorLift(o.areaCode, o.liftMetadata)) return false;
  if (!(o.clickedAt >= 0) || !(o.now >= o.clickedAt) || o.now - o.clickedAt > INTRA_STAIRS_LANDING_MS) return false;
  if (o.dead || o.loading || o.hasTarget || o.hazard) return false;
  return Boolean(o.usingAbility && o.liftTargetable === false && o.liftDist <= FLOOR_LIFT_REACH);
}

const _gates = [];

export function registerFlagLockedGate(gate) {
  if (!gate || !gate.metadata || typeof gate.ready !== 'function') return;
  for (let i = _gates.length - 1; i >= 0; i--) if (_gates[i].metadata === gate.metadata) _gates.splice(i, 1);
  _gates.push(gate);
}

export function flagLockedGates() {
  return _gates;
}

registerFlagLockedGate({
  name: 'Memorial Gate',
  area: 'G1_7',
  metadata: 'Metadata/Terrain/Gallows/Act1/1_7/Objects/GraveyardArenaDoor',
  size: 3,
  ready: (has) => has('GraveyardKey1Held') && has('GraveyardKey2Held'),
  passed: (has) =>
    has('GraveyardKeysUsed') ||
    has('BitterGuyTransformationConversationHad') ||
    has('BitterGuyDestroyed') ||
    has('RingOfTheCountHeld') ||
    has('RingOfTheCountUsed'),
});

export function isFlagLockedGateShut(metadata, has) {
  const m = String(metadata || '');
  for (let i = 0; i < _gates.length; i++) {
    const g = _gates[i];
    if (g.metadata !== m && !m.endsWith(g.metadata)) continue;
    const h = typeof has === 'function' ? has : () => false;
    return !(g.ready(h) || (typeof g.passed === 'function' && g.passed(h)));
  }
  return false;
}

export function lockedGateBlockers(entities, has) {
  const out = [];
  if (!Array.isArray(entities)) return out;
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!e || !Number.isFinite(e.x) || !Number.isFinite(e.y)) continue;
    if (!isFlagLockedGateShut(e.metadata || e.path, has)) continue;
    let size = 3;
    for (let k = 0; k < _gates.length; k++) {
      if (String(e.metadata || e.path || '').endsWith(_gates[k].metadata)) size = _gates[k].size || 3;
    }
    out.push({ x: e.x, y: e.y, size });
  }
  return out;
}

export const FOLLOW_NPC_HOLD_CELLS = 14;

export function trackerFollowTarget(lines) {
  if (!Array.isArray(lines)) return '';
  for (let i = 0; i < lines.length; i++) {
    const s = String(lines[i] || '').trim();
    if (!/^follow /i.test(s)) continue;
    const name = s
      .slice(7)
      .trim()
      .replace(/[.!]+$/, '');
    if (name) return name;
  }
  return '';
}

export function sameGuideName(actual, name) {
  const want = String(name || '')
    .trim()
    .toLowerCase();
  const have = String(actual || '')
    .trim()
    .toLowerCase();
  return want !== '' && (have === want || have.startsWith(want + ' ') || have.startsWith(want + ','));
}

export function followHoldGoal(px, py, npc) {
  if (!npc || !Number.isFinite(npc.x) || !Number.isFinite(npc.y)) return null;
  if (Math.hypot(npc.x - px, npc.y - py) <= FOLLOW_NPC_HOLD_CELLS) return { hold: true, x: px, y: py, radius: 0 };
  return { hold: false, x: npc.x, y: npc.y, radius: FOLLOW_NPC_HOLD_CELLS };
}

export const QUEST_ITEM_LEFT_MS = 600000;
export const QUEST_ITEM_PICKED_REACH = 25;
export const QUEST_ITEM_SEARCH_MS = 180000;

export class QuestItemMemory {
  constructor() {
    this._seen = new Map();
    this._left = new Map();
  }

  static itemKey(it) {
    return String(it.metadata || it.name || '') + '@' + Math.round(it.x || 0) + ',' + Math.round(it.y || 0);
  }

  noteSeen(area, item, now) {
    if (!item) return;
    const a = String(area || '');
    let m = this._seen.get(a);
    if (!m) {
      if (this._seen.size >= 32) this._seen.clear();
      m = new Map();
      this._seen.set(a, m);
    }
    const k = QuestItemMemory.itemKey(item);
    if (m.size >= 32 && !m.has(k)) return;
    m.set(k, { name: item.name || '', metadata: item.metadata || '', x: item.x, y: item.y, at: now, searchFrom: -1 });
    const l = this._left.get(a);
    if (l && l.has(k)) l.get(k).searchFrom = -1;
  }

  noteGone(area, key, px, py) {
    const a = String(area || '');
    for (const store of [this._seen, this._left]) {
      const m = store.get(a);
      const it = m && m.get(key);
      if (it && Math.hypot(it.x - px, it.y - py) <= QUEST_ITEM_PICKED_REACH) {
        m.delete(key);
        const o = store === this._seen ? this._left.get(a) : this._seen.get(a);
        if (o) o.delete(key);
        return true;
      }
    }
    return false;
  }

  onLeaveArea(area, now) {
    const a = String(area || '');
    const m = this._seen.get(a);
    if (!m) return;
    for (const [k, it] of m) {
      if (now - it.at > QUEST_ITEM_LEFT_MS) continue;
      let l = this._left.get(a);
      if (!l) {
        if (this._left.size >= 32) this._left.delete(this._left.keys().next().value);
        l = new Map();
        this._left.set(a, l);
      }
      l.set(k, it);
    }
    this._seen.delete(a);
  }

  leftBehind() {
    const out = [];
    for (const [a, m] of this._left)
      for (const [k, it] of m) out.push({ area: a, key: k, name: it.name, x: it.x, y: it.y });
    return out;
  }

  searchExpired(area, key, now) {
    const l = this._left.get(String(area || ''));
    const it = l && l.get(key);
    if (!it) return true;
    if (it.searchFrom < 0) it.searchFrom = now;
    if (now - it.searchFrom >= QUEST_ITEM_SEARCH_MS) {
      l.delete(key);
      return true;
    }
    return false;
  }

  reset() {
    this._seen.clear();
    this._left.clear();
  }
}

export const questItemMemory = new QuestItemMemory();
