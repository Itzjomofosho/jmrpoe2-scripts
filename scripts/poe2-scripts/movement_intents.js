import { MB } from './movement_broker.js';
import { POE2Cache } from './poe2_cache.js';
import { onSessionReset } from './core/unified_menu_host.js';

let _log = (msg) => {
  try {
    console.log(`[Mapper] ${msg}`);
  } catch (_) {}
};
let _exec = null;

export function miConfigure(bus) {
  if (bus && typeof bus.log === 'function') _log = bus.log;
  if (bus && bus.exec) _exec = bus.exec;
}

export function miOwner(name, cls) {
  return Object.freeze({ o: String(name || 'nav'), c: Number.isFinite(cls) ? cls : 5 });
}

export const miClassToMbPrio = (c) => {
  const n = Number(c);
  if (!Number.isFinite(n)) return 5;
  if (n <= 1) return 1;
  if (n === 2) return 2;
  if (n === 3) return 3;
  if (n === 4) return 4;
  if (n === 5) return 5;
  return 6;
};

function clearExecPath() {
  if (_exec && typeof _exec.clearPath === 'function') {
    try {
      _exec.clearPath();
    } catch (_) {}
  }
}

function capMapSize(map, limit = 256) {
  if (map.size >= limit) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
}

export const MI = {
  GRACE: 450,
  MIN_DWELL: 700,
  win: null,
  currentPathOwner: null,
  denied: new Map(),
  spans: [],
  _pairLogAt: new Map(),

  _spanPushSeq: 0,

  _endSpan(now) {
    const w = this.win;
    if (!w) return;
    this.spans.push({ o: w.owner, cls: w.cls, t0: w.since, t1: now, tgt: w.tgt || '' });
    this._spanPushSeq += 1;
    if (this.spans.length > 60) this.spans.splice(0, this.spans.length - 60);
  },

  _rollbackClaim(own, prevWin, prevSpanSeq) {
    this.currentPathOwner = null;
    clearExecPath();
    if (this._spanPushSeq > prevSpanSeq && this.spans.length > 0) {
      this.spans.pop();
      this._spanPushSeq = prevSpanSeq;
    }
    const restoredPrev = Boolean(this.win && this.win.owner === own.o && prevWin && prevWin.owner !== own.o);
    if (this.win && this.win.owner === own.o) {
      this.win = restoredPrev ? prevWin : null;
    }
    if (restoredPrev) {
      if (MB.hold.owner === own.o) MB.hold = { owner: '', prio: 9, at: 0 };
      MB.set(prevWin.owner, miClassToMbPrio(prevWin.cls));
    } else if (MB.cur.owner === own.o || MB.hold.owner === own.o) {
      MB.release(own.o);
    }
  },

  claim(own, now, tgt, sticky) {
    if (!own || typeof own.o !== 'string') return false;
    const t = Number.isFinite(now) ? now : Date.now();
    const mbPrio = miClassToMbPrio(own.c);

    if (!MB.avail(own.o, mbPrio, t)) {
      capMapSize(this.denied, 256);
      this.denied.set(own.o, t);
      const holder = MB.hold && MB.hold.owner ? MB.hold.owner : 'lock';
      const pk = own.o + '<mb:' + holder;
      if (t - (this._pairLogAt.get(pk) || 0) > 1500) {
        capMapSize(this._pairLogAt, 256);
        this._pairLogAt.set(pk, t);
        _log(`[MI] ${own.o}(c${own.c}) deferred: MB holder ${holder}`);
      }
      return false;
    }

    const w = this.win;
    if (w && w.owner !== own.o) {
      const fresh =
        (t >= w.lastAt && t - w.lastAt <= this.GRACE) || (w.sticky && t >= w.since && t - w.since <= this.MIN_DWELL);
      if (fresh && own.c >= w.cls) {
        capMapSize(this.denied, 256);
        this.denied.set(own.o, t);
        const pk = own.o + '<' + w.owner;
        if (t - (this._pairLogAt.get(pk) || 0) > 1500) {
          capMapSize(this._pairLogAt, 256);
          this._pairLogAt.set(pk, t);
          _log(`[MI] ${own.o}(c${own.c}) deferred: ${w.owner}(c${w.cls}) holds${w.tgt ? ` "${w.tgt}"` : ''}`);
        }
        return false;
      }
      if (fresh) _log(`[MI] ${own.o}(c${own.c}) preempts ${w.owner}(c${w.cls})${tgt ? ` -> "${tgt}"` : ''}`);
      this._endSpan(t);
      this.win = { owner: own.o, cls: own.c, since: t, lastAt: t, tgt: tgt || '', sticky: !!sticky };
    } else if (w) {
      w.lastAt = t;
      w.cls = own.c;
      if (tgt) w.tgt = tgt;
      w.sticky = !!sticky;
    } else {
      this.win = { owner: own.o, cls: own.c, since: t, lastAt: t, tgt: tgt || '', sticky: !!sticky };
    }

    MB.set(own.o, mbPrio);
    return true;
  },

  walk(own, x, y, name, pathType) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    const prevWin = this.win && this.win.owner !== own.o ? { ...this.win } : null;
    const prevSpanSeq = this._spanPushSeq;
    if (!this.claim(own, Date.now(), name, true)) return 'deferred';
    if (!_exec) {
      this._rollbackClaim(own, prevWin, prevSpanSeq);
      return false;
    }
    let ok;
    try {
      ok = _exec.startWalkingTo(x, y, name, pathType, own.o);
    } catch (_) {
      this._rollbackClaim(own, prevWin, prevSpanSeq);
      return false;
    }
    if (ok) {
      this.currentPathOwner = own.o;
    } else {
      this._rollbackClaim(own, prevWin, prevSpanSeq);
    }
    return ok;
  },

  step(own) {
    if (!own || typeof own.o !== 'string' || this.currentPathOwner !== own.o || !_exec) {
      return 'no_path';
    }
    if (!this.claim(own, Date.now(), null, true)) return 'deferred';
    return _exec.stepPathWalker();
  },

  walkStep(own, x, y, name, pathType) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return 'no_path';
    const now = Date.now();
    const prevWin = this.win && this.win.owner !== own.o ? { ...this.win } : null;
    const prevSpanSeq = this._spanPushSeq;
    if (!this.claim(own, now, name, true)) return 'deferred';
    if (!_exec) {
      this._rollbackClaim(own, prevWin, prevSpanSeq);
      return 'no_path';
    }
    let started;
    try {
      started = _exec.startWalkingTo(x, y, name, pathType, own.o);
    } catch (_) {
      this._rollbackClaim(own, prevWin, prevSpanSeq);
      return 'no_path';
    }
    if (!started) {
      this._rollbackClaim(own, prevWin, prevSpanSeq);
      return 'no_path';
    }
    this.currentPathOwner = own.o;
    return _exec.stepPathWalker();
  },

  hold(own, force) {
    if (!_exec) return false;
    if (!this.claim(own, Date.now(), null, true)) return 'deferred';
    if (this.currentPathOwner && this.currentPathOwner !== own.o) {
      this.currentPathOwner = null;
      clearExecPath();
    }
    return _exec.stop(!!force, own);
  },

  nudge(own, angleDeg, dist, force) {
    if (!_exec || !Number.isFinite(angleDeg) || !Number.isFinite(dist)) return false;
    if (!this.claim(own, Date.now(), null, false)) return 'deferred';
    if (this.currentPathOwner && this.currentPathOwner !== own.o) {
      this.currentPathOwner = null;
      clearExecPath();
    }
    return _exec.moveAngle(angleDeg, dist, !!force, own);
  },

  gridStep(own, dx, dy, force) {
    if (!_exec || !Number.isFinite(dx) || !Number.isFinite(dy)) return false;
    if (!this.claim(own, Date.now(), null, false)) return 'deferred';
    if (this.currentPathOwner && this.currentPathOwner !== own.o) {
      this.currentPathOwner = null;
      clearExecPath();
    }
    return _exec.moveGrid(dx, dy, !!force, own);
  },

  direct(own, px, py, tx, ty) {
    if (!_exec || !Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(tx) || !Number.isFinite(ty)) {
      return false;
    }
    if (!this.claim(own, Date.now(), null, true)) return 'deferred';
    if (this.currentPathOwner && this.currentPathOwner !== own.o) {
      this.currentPathOwner = null;
      clearExecPath();
    }
    return _exec.moveToward(px, py, tx, ty, own);
  },

  deniedRecently(now, ms, owner) {
    if (owner !== undefined) return now - (this.denied.get(owner) || 0) < ms;
    for (const t of this.denied.values()) if (now - t < ms) return true;
    return false;
  },

  release(ownerName) {
    if (this.win && this.win.owner === ownerName) {
      this._endSpan(Date.now());
      this.win = null;
    }
    if (this.currentPathOwner === ownerName) {
      this.currentPathOwner = null;
      clearExecPath();
    }
    MB.release(ownerName);
  },

  reset() {
    this.win = null;
    this.currentPathOwner = null;
    clearExecPath();
    this.denied.clear();
    this.spans.length = 0;
    this._pairLogAt.clear();
    MB.clear();
  },

  status() {
    const w = this.win;
    return w ? `${w.owner}(c${w.cls})${w.tgt ? ` "${w.tgt}"` : ''}` : '-';
  },
};

onSessionReset(() => {
  MI.reset();
});

if (POE2Cache && typeof POE2Cache.onAreaChange === 'function') {
  POE2Cache.onAreaChange(() => {
    MI.reset();
  });
}
