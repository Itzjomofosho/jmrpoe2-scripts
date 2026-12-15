import { isPassiveBoneWallEntity, isEncounterDaemonEntity } from '../../poe2_cache.js';

export const WHY = Object.freeze({
  OK: '',
  CAST: 'cast',
  NO_TARGET: 'no_target',
  DEAD: 'dead',
  NO_LIFE: 'no_life',
  BAD_ID: 'bad_id',
  NOT_MONSTER: 'not_monster',
  FRIENDLY: 'friendly',
  UNTARGETABLE: 'untargetable',
  HIDDEN: 'hidden',
  INVULNERABLE: 'invulnerable',
  RANGE: 'range',
  LOS: 'los',
  COOLDOWN: 'cooldown',
  CHARGES: 'charges',
  MANA: 'mana',
  GATED: 'gated',
  CONDITION: 'condition',
  CHANNEL: 'channel',
  INTERVAL: 'interval',
  NO_PACKET: 'no_packet',
  SEND_FAILED: 'send_failed',
});

const NON_COMBAT_PATH_RX = /\/(Effects|MiscellaneousObjects|Chests|Terrain|Projectiles|NPC)\/|Daemon|PlayerSummoned/i;

function validEntityId(id) {
  return Number.isInteger(id) && id > 0 && id < 0x40000000;
}

export function liveHostileReason(e, ctx = null) {
  if (!e || typeof e !== 'object') return WHY.NO_TARGET;
  if (!validEntityId(e.id)) return WHY.BAD_ID;
  if (e.isLocalPlayer === true || e.isPlayer === true) return WHY.FRIENDLY;
  const t = e.entityType ?? e.type;
  if (e.isMonster === false || (t && t !== 'Monster' && t !== 'monster')) return WHY.NOT_MONSTER;
  if (e.entitySubtype === 'MonsterFriendly') return WHY.FRIENDLY;
  if (e.isAlive === false || e.isDead === true) return WHY.DEAD;
  const hm = Number(e.healthMax);
  if (hm > 0) {
    if (e.healthCurrent !== undefined && e.healthCurrent !== null && !(Number(e.healthCurrent) > 0)) return WHY.DEAD;
  } else if (e.isAlive !== true) {
    return WHY.NO_LIFE;
  }
  if (
    e.isHostile === false ||
    e.isFriendly === true ||
    e.isAllied === true ||
    e.isMine === true ||
    e.isMinion === true ||
    e.reaction === 1
  ) {
    return WHY.FRIENDLY;
  }
  if (e.isTargetable === false) return WHY.UNTARGETABLE;
  if (e.hiddenFromPlayer === true || e.isHiddenMonster === true || e.isHidden === true) return WHY.HIDDEN;
  const path = e.baseEntityPath || e.path || e.metadataPath || '';
  if (path && NON_COMBAT_PATH_RX.test(path)) return WHY.NOT_MONSTER;
  if (isPassiveBoneWallEntity(e) || isEncounterDaemonEntity(e)) return WHY.NOT_MONSTER;
  if (ctx) {
    const p = ctx.player;
    const maxDist = Number(ctx.maxDist);
    if (p && maxDist > 0) {
      if (!Number.isFinite(e.gridX) || !Number.isFinite(e.gridY)) return WHY.RANGE;
      if (!Number.isFinite(p.gridX) || !Number.isFinite(p.gridY)) return WHY.RANGE;
      if (Math.hypot(e.gridX - p.gridX, e.gridY - p.gridY) > maxDist) return WHY.RANGE;
    }
    if (typeof ctx.hasLineOfFire === 'function' && !ctx.hasLineOfFire(e)) return WHY.LOS;
  }
  return WHY.OK;
}

export function isLiveHostile(e, ctx = null) {
  return liveHostileReason(e, ctx) === WHY.OK;
}

export function findLiveHostile(entities, ctx = null) {
  if (!Array.isArray(entities)) return null;
  for (let i = 0; i < entities.length; i++) {
    if (liveHostileReason(entities[i], ctx) === WHY.OK) return entities[i];
  }
  return null;
}

const NON_OFFENSIVE_ROLES = new Set(['buff', 'guard', 'aura']);
const OFFENSIVE_ROLES = new Set(['clear', 'payoff', 'primer', 'debuff', 'totem', 'corpse', 'basic', 'mobility']);

export function isOffensiveStep(step) {
  if (!step) return false;
  if (step.allowWithoutTarget === true || step.nonOffensive === true) return false;
  if (step.offensive === true) return true;
  const role = String(step.autoRole || '');
  if (NON_OFFENSIVE_ROLES.has(role)) return false;
  const mode = step.targetMode || 'target';
  if (mode === 'self') return OFFENSIVE_ROLES.has(role) && role !== 'corpse';
  return true;
}

export function createStepReasonTracker(maxSteps = 32, onChange = null) {
  const codes = new Array(maxSteps).fill('');
  const names = new Array(maxSteps).fill('');
  let size = 0;
  return {
    codes,
    names,
    get size() {
      return size;
    },
    note(idx, name, code) {
      if (!(idx >= 0 && idx < maxSteps)) return false;
      if (idx >= size) size = idx + 1;
      names[idx] = name || '';
      if (codes[idx] === code) return false;
      codes[idx] = code;
      if (onChange) onChange(idx, names[idx], code);
      return true;
    },
    get(idx) {
      return idx >= 0 && idx < size ? codes[idx] : '';
    },
    reset() {
      for (let i = 0; i < maxSteps; i++) {
        codes[i] = '';
        names[i] = '';
      }
      size = 0;
    },
  };
}

export function createChargeCooldownTracker(limit = 64) {
  const spent = new Map();
  const rd = { ready: true, reason: WHY.OK, chargesLeft: 0, readyInMs: 0 };
  function fill(ready, reason, left, inMs) {
    rd.ready = ready;
    rd.reason = reason;
    rd.chargesLeft = left;
    rd.readyInMs = inMs;
    return rd;
  }
  function prune(arr, cooldownMs, now) {
    while (arr.length > 0 && now - arr[0] >= cooldownMs) arr.shift();
  }
  return {
    readiness(key, cooldownMs, maxCharges = 1, now = Date.now()) {
      const cd = Number(cooldownMs) || 0;
      const max = Math.max(1, Math.floor(Number(maxCharges) || 1));
      const arr = spent.get(key);
      if (cd <= 0 || !arr) return fill(true, WHY.OK, max, 0);
      prune(arr, cd, now);
      const left = max - arr.length;
      if (left > 0) return fill(true, WHY.OK, left, 0);
      return fill(false, max > 1 ? WHY.CHARGES : WHY.COOLDOWN, 0, Math.max(0, cd - (now - arr[0])));
    },
    noteCast(key, cooldownMs, maxCharges = 1, now = Date.now()) {
      const cd = Number(cooldownMs) || 0;
      if (cd <= 0) return;
      let arr = spent.get(key);
      if (!arr) {
        if (spent.size >= limit) spent.delete(spent.keys().next().value);
        arr = [];
        spent.set(key, arr);
      }
      prune(arr, cd, now);
      const max = Math.max(1, Math.floor(Number(maxCharges) || 1));
      if (arr.length >= max) arr.shift();
      arr.push(now);
    },
    clear() {
      spent.clear();
    },
  };
}

export function createMoveRateBudget(maxPerSec = 12) {
  const cap = Math.max(1, Math.min(64, Math.floor(Number(maxPerSec) || 12)));
  const ring = new Array(cap).fill(-Infinity);
  let head = 0;
  return {
    cap,
    tryConsume(now = Date.now()) {
      const dt = now - ring[head];
      if (dt < 0) {
        ring.fill(-Infinity);
        head = 0;
      } else if (dt < 1000) return false;
      ring[head] = now;
      head = (head + 1) % cap;
      return true;
    },
    reset() {
      ring.fill(-Infinity);
      head = 0;
    },
  };
}
