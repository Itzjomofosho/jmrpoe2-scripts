export const TARGET_LOCK_DWELL_MS = 900;
export const TARGET_LOCK_MAX_NO_LOS_TICKS = 6;
export const TARGET_LOCK_LOS_TICK_MS = 100;
export const NEAREST_NO_LINE_OF_FIRE_PENALTY = 1000;
export const PATH_FAIL_HOLD_MS = 500;
const PATH_FAIL_MAX_ENTRIES = 128;

export function createTargetLosLock(opts = null) {
  const maxTicks = Number(opts?.maxNoLosTicks) > 0 ? Number(opts.maxNoLosTicks) : TARGET_LOCK_MAX_NO_LOS_TICKS;
  const tickMs = Number(opts?.tickMs) >= 0 ? Number(opts.tickMs) : TARGET_LOCK_LOS_TICK_MS;
  let lockId = 0;
  let noLosTicks = 0;
  let lastTickAt = -Infinity;
  let dropped = false;
  return {
    observe(id, hasLos, now = Date.now()) {
      const n = Number(id) || 0;
      if (n !== lockId) {
        lockId = n;
        noLosTicks = 0;
        lastTickAt = -Infinity;
        dropped = false;
      }
      if (n <= 0) return false;
      if (hasLos) {
        noLosTicks = 0;
        dropped = false;
        return true;
      }
      if (now - lastTickAt >= tickMs) {
        lastTickAt = now;
        noLosTicks++;
        if (noLosTicks >= maxTicks) dropped = true;
      }
      return !dropped;
    },
    isDropped(id) {
      return (Number(id) || 0) === lockId && dropped;
    },
    reset() {
      lockId = 0;
      noLosTicks = 0;
      lastTickAt = -Infinity;
      dropped = false;
    },
  };
}

export function createPathFailHold(opts = null) {
  const holdMs = Number(opts?.holdMs) > 0 ? Number(opts.holdMs) : PATH_FAIL_HOLD_MS;
  const until = new Map();
  return {
    hold(id, now = Date.now()) {
      const n = Number(id) || 0;
      if (n <= 0) return;
      if (until.size >= PATH_FAIL_MAX_ENTRIES) {
        for (const [k, t] of until) if (t <= now) until.delete(k);
        if (until.size >= PATH_FAIL_MAX_ENTRIES) until.delete(until.keys().next().value);
      }
      until.set(n, now + holdMs);
    },
    isHeld(id, now = Date.now()) {
      const t = until.get(Number(id) || 0);
      return t !== undefined && t > now;
    },
    clear() {
      until.clear();
    },
  };
}
