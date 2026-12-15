export const EXIT_BREAKER_LIMIT = 3;
export const EXIT_BREAKER_WINDOW_MS = 5 * 60 * 1000;
export const EXIT_BREAKER_PAUSE_MS = 5 * 60 * 1000;
export const BLIND_FLASK_TAP_INTERVAL_MS = 1500;

export function createExitBreaker(limit = EXIT_BREAKER_LIMIT, windowMs = EXIT_BREAKER_WINDOW_MS) {
  const exits = [];
  return {
    note(now = Date.now()) {
      let w = 0;
      for (let i = 0; i < exits.length; i++) if (now - exits[i] < windowMs) exits[w++] = exits[i];
      exits.length = w;
      exits.push(now);
      if (exits.length >= limit) {
        exits.length = 0;
        return true;
      }
      return false;
    },
    count(now = Date.now()) {
      let n = 0;
      for (let i = 0; i < exits.length; i++) if (now - exits[i] < windowMs) n++;
      return n;
    },
    reset() {
      exits.length = 0;
    },
  };
}

export function isFlaskBeltUnreadable(vitals) {
  const slots = vitals?.flaskSlots;
  if (!Array.isArray(slots) || slots.length === 0) return true;
  for (let i = 0; i < slots.length; i++) {
    const s = slots[i];
    if (s && s.chargesKnown === true && s.chargesStale !== true) return false;
  }
  return true;
}

export function shouldBlindLifeTap(vitals, thresholdPct, lastBlindTapAt, now) {
  if (!vitals || vitals.vitalsValid === false) return false;
  if (!isFlaskBeltUnreadable(vitals)) return false;
  if (Number(vitals.hpMax) <= 1 || (vitals.isCI && vitals.hasEternalYouth !== true)) return false;
  const pct = Number(vitals.lifeFlaskVitalPct ?? vitals.hpPct);
  const thr = Number(thresholdPct);
  if (!Number.isFinite(pct) || !Number.isFinite(thr) || pct > thr) return false;
  return now - (Number(lastBlindTapAt) || 0) >= BLIND_FLASK_TAP_INTERVAL_MS;
}

export const LIFE_FLASK_RETREAT_CELLS = 30;
export const LIFE_FLASK_RETREAT_HP_FRAC = 0.4;

export function lifeFlaskRetreatActive(cache, player, hpFrac = LIFE_FLASK_RETREAT_HP_FRAC) {
  if (!cache || cache.lifeFlaskEmpty !== true || !player) return false;
  const cur = Number(player.healthCurrent);
  const max = Number(player.healthMax);
  if (!Number.isFinite(cur) || !(max > 0)) return false;
  return cur > 0 && cur / max <= hpFrac;
}

export function lifeFlaskRetreatPoint(px, py, bx, by, out, cells = LIFE_FLASK_RETREAT_CELLS) {
  const dx = px - bx;
  const dy = py - by;
  const d = Math.hypot(dx, dy);
  if (d >= cells) return null;
  const ux = d > 0.5 ? dx / d : 1;
  const uy = d > 0.5 ? dy / d : 0;
  const step = Math.max(10, cells - d + 6);
  out.x = Math.round(px + ux * step);
  out.y = Math.round(py + uy * step);
  return out;
}

export const NAV_LOOP_PAUSE_MS = 60000;

export function automationPauseReason(cache, now) {
  if (!cache) return '';
  const br = Number(cache.chickenExitBreakerUntil) || 0;
  if (br > now) return 'chicken exit breaker (' + Math.ceil((br - now) / 1000) + 's)';
  const nv = Number(cache.navLoopPauseUntil) || 0;
  if (nv > now) return 'navigation loop pause (' + Math.ceil((nv - now) / 1000) + 's)';
  return '';
}
