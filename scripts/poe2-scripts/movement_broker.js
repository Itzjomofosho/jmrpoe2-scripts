import { POE2Cache } from './poe2_cache.js';
import { onSessionReset } from './core/unified_menu_host.js';
import { segmentDangerUntil } from './core/combat/hazard_registry.js';
import { registerDeadlineShift, shiftTime } from './core/session/clock.js';

let _log = (msg) => {
  try {
    console.log(`[Mapper] ${msg}`);
  } catch (_) {}
};

export function mbConfigure(bus) {
  if (bus && typeof bus.log === 'function') _log = bus.log;
}

function normOwner(owner, fallback = 'nav') {
  return typeof owner === 'string' && owner.trim().length > 0 ? owner.trim() : fallback;
}

function normPrio(prio, fallback = 5) {
  const n = Number(prio);
  return Number.isFinite(n) ? n : fallback;
}

function getExternalMovementLock(owner, prio, now) {
  if (prio <= 1 || !POE2Cache) return null;
  let lock = null;
  if (typeof POE2Cache._movementLockUntil === 'number' && typeof POE2Cache._movementLockSource === 'string') {
    if (POE2Cache._movementLockSource && now < POE2Cache._movementLockUntil) {
      lock = {
        source: POE2Cache._movementLockSource,
        until: POE2Cache._movementLockUntil,
        priority: Number(POE2Cache._movementLockPriority) || 0,
      };
    }
  } else if (typeof POE2Cache.getMovementLock === 'function') {
    const rawLock = POE2Cache.getMovementLock();
    if (rawLock && now < rawLock.until) lock = rawLock;
  } else if (typeof POE2Cache.isMovementLocked === 'function' && POE2Cache.isMovementLocked(owner)) {
    lock = {
      source: POE2Cache._movementLockSource || 'external',
      until: POE2Cache._movementLockUntil || now + 1,
      priority: Number(POE2Cache._movementLockPriority) || 50,
    };
  }
  if (!lock || now >= lock.until) return null;
  if (lock.source === owner) return null;
  const lockPrio = Number(lock.priority);
  if (Number.isFinite(lockPrio) && lockPrio > 0 && lockPrio < 50 && prio <= 2) {
    return null;
  }
  return lock;
}

export const MB = {
  cur: { owner: 'nav', prio: 5, at: 0 },
  hold: { owner: '', prio: 9, at: 0 },
  WINDOW: 700,
  logAt: 0,
  _gen: 0,

  _decayStaleCur(now) {
    const curElapsed = now >= this.cur.at ? now - this.cur.at : this.WINDOW;
    if (this.cur.owner !== 'nav' && this.cur.at > 0 && curElapsed >= this.WINDOW) {
      const h = this.hold;
      const holdElapsed = now >= h.at ? now - h.at : this.WINDOW;
      const holdActive = h.at > 0 && holdElapsed < this.WINDOW && h.owner === this.cur.owner;
      if (!holdActive) {
        this.cur = { owner: 'nav', prio: 5, at: now };
      }
    }
    const holdElapsed = now >= this.hold.at ? now - this.hold.at : this.WINDOW;
    if (this.hold.at > 0 && holdElapsed >= this.WINDOW) {
      this.hold = { owner: '', prio: 9, at: 0 };
    }
  },

  set(owner, prio) {
    const now = Date.now();
    const nextOwner = normOwner(owner, 'nav');
    if (this.cur.owner !== nextOwner) {
      this._gen += 1;
    }
    this.cur.owner = nextOwner;
    this.cur.prio = normPrio(prio, 5);
    this.cur.at = now;
  },

  getOwner(nowOverride) {
    const now = Number.isFinite(nowOverride) ? nowOverride : Date.now();
    this._decayStaleCur(now);
    return this.cur && this.cur.owner ? this.cur.owner : 'none';
  },

  avail(owner, prio, nowOverride) {
    const now = Number.isFinite(nowOverride) ? nowOverride : Date.now();
    const own = normOwner(owner, 'nav');
    const p = normPrio(prio, 5);
    if (getExternalMovementLock(own, p, now)) return false;
    const h = this.hold;
    const holdElapsed = now >= h.at ? now - h.at : this.WINDOW;
    return !(h.at > 0 && holdElapsed < this.WINDOW && h.owner !== own && h.prio <= p);
  },

  request(owner, prio) {
    const now = Date.now();
    const own = normOwner(owner, 'nav');
    const p = normPrio(prio, 5);
    this._decayStaleCur(now);
    if (!this.avail(own, p, now)) return null;
    this._gen += 1;
    const tokenGen = this._gen;
    this.cur = { owner: own, prio: p, at: now };
    this.hold = { owner: own, prio: p, at: now };
    const self = this;
    let ended = false;
    return {
      owner: own,
      prio: p,
      ok() {
        return !ended && self._gen === tokenGen && self.cur.owner === own && self.avail(own, p);
      },
      end() {
        if (ended) return;
        ended = true;
        if (self._gen !== tokenGen) return;
        self._gen += 1;
        if (self.cur.owner === own) self.set('nav', 5);
        if (self.hold.owner === own) self.hold = { owner: '', prio: 9, at: 0 };
      },
    };
  },

  release(owner) {
    const own = owner ? normOwner(owner, '') : '';
    if (!own || this.cur.owner === own) {
      this._gen += 1;
      this.cur = { owner: 'nav', prio: 5, at: Date.now() };
    }
    if (!own || this.hold.owner === own) {
      this.hold = { owner: '', prio: 9, at: 0 };
    }
  },

  clear() {
    this._gen += 1;
    this.cur = { owner: 'nav', prio: 5, at: 0 };
    this.hold = { owner: '', prio: 9, at: 0 };
    this.logAt = 0;
  },

  gate(owner, prio, nowOverride, opts = null) {
    const resolvedOpts =
      nowOverride && typeof nowOverride === 'object' ? nowOverride : opts && typeof opts === 'object' ? opts : null;
    const now = Number.isFinite(nowOverride) ? nowOverride : Date.now();
    this._decayStaleCur(now);

    const hasExplicitOwner = typeof owner === 'string' && owner.trim().length > 0;
    const curIsBand1 = normPrio(this.cur.prio, 5) <= 1;
    const candOwner = hasExplicitOwner ? owner.trim() : curIsBand1 ? 'nav' : normOwner(this.cur.owner, 'nav');
    const fallbackPrio = hasExplicitOwner
      ? candOwner !== this.cur.owner
        ? 5
        : normPrio(this.cur.prio, 5)
      : curIsBand1
        ? 5
        : Math.max(2, normPrio(this.cur.prio, 5));
    const candPrio = prio !== undefined ? normPrio(prio, fallbackPrio) : fallbackPrio;

    const extLock = getExternalMovementLock(candOwner, candPrio, now);
    if (extLock) {
      if (now < this.logAt || now - this.logAt > 1500) {
        this.logAt = now;
        _log(`[MB] BLOCK: ${candOwner}(p${candPrio}) vs POE2Cache lock ${extLock.source}`);
      }
      return false;
    }

    const h = this.hold;
    const holdElapsed = now >= h.at ? now - h.at : this.WINDOW;
    const blocked = h.at > 0 && holdElapsed < this.WINDOW && h.owner !== candOwner && h.prio <= candPrio;
    if (!blocked) {
      const ownerChanged = (h.owner && h.owner !== candOwner) || (this.cur.owner && this.cur.owner !== candOwner);
      if (ownerChanged) {
        this._gen += 1;
      }
      this.cur.owner = candOwner;
      this.cur.prio = candPrio;
      this.cur.at = now;
      if (resolvedOpts?.hold !== false) {
        h.owner = candOwner;
        h.prio = candPrio;
        h.at = now;
      }
      return true;
    }
    if (now < this.logAt || now - this.logAt > 1500) {
      this.logAt = now;
      _log(`[MB] BLOCK: ${candOwner}(p${candPrio}) vs holder ${h.owner}(p${h.prio})`);
    }
    return false;
  },
};

export function shelterMoveVeto(dirGX, dirGY, player, nowArg, stepCells = 6) {
  const z = POE2Cache.stormShelterZone;
  const now = Number.isFinite(nowArg) ? nowArg : Date.now();
  if (!z || !(now <= z.until) || !Number.isFinite(z.inner)) return false;
  if (normPrio(MB.cur.prio, 5) <= 1) return false;
  if (!player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) return false;
  const len = Math.hypot(dirGX, dirGY);
  if (!(len > 1e-6)) return false;
  const nx = player.gridX + (dirGX / len) * stepCells;
  const ny = player.gridY + (dirGY / len) * stepCells;
  const dNow = Math.hypot(player.gridX - z.x, player.gridY - z.y);
  const dNext = Math.hypot(nx - z.x, ny - z.y);
  if (dNow <= z.inner) return dNext > z.inner;
  return dNext > dNow;
}

const _crossWait = { until: 0, cooldownUntil: 0 };
export function crossingDangerWaitMs(player, toGX, toGY, nowArg, opts = null) {
  const now = Number.isFinite(nowArg) ? nowArg : Date.now();
  const maxWaitMs = Number(opts?.maxWaitMs) > 0 ? Number(opts.maxWaitMs) : 1200;
  const cooldownMs = Number(opts?.cooldownMs) > 0 ? Number(opts.cooldownMs) : 3000;
  if (normPrio(opts?.prio ?? MB.cur.prio, 5) <= 1) return 0;
  if (!player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) return 0;
  if (!Number.isFinite(toGX) || !Number.isFinite(toGY)) return 0;
  if (now < _crossWait.until) return _crossWait.until - now;
  if (now < _crossWait.cooldownUntil) return 0;
  const dangerUntil = segmentDangerUntil(player.gridX, player.gridY, toGX, toGY, now, Number(opts?.margin) || 1);
  if (!(dangerUntil > now)) return 0;
  const wait = dangerUntil - now;
  if (wait > maxWaitMs) {
    _crossWait.cooldownUntil = now + cooldownMs;
    return 0;
  }
  _crossWait.until = dangerUntil;
  _crossWait.cooldownUntil = dangerUntil + cooldownMs;
  return wait;
}

registerDeadlineShift('movement_broker', (gap) => {
  _crossWait.until = shiftTime(_crossWait.until, gap);
  _crossWait.cooldownUntil = shiftTime(_crossWait.cooldownUntil, gap);
});

export function resetCrossingDangerWait() {
  _crossWait.until = 0;
  _crossWait.cooldownUntil = 0;
}

onSessionReset(() => {
  MB.clear();
  resetCrossingDangerWait();
});

if (POE2Cache && typeof POE2Cache.onAreaChange === 'function') {
  POE2Cache.onAreaChange(() => {
    MB.clear();
    resetCrossingDangerWait();
  });
}
