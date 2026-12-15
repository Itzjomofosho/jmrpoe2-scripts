export const PACING_GAMMA_SHAPE = 4;
export const PACING_GAMMA_SCALE = 0.25;
export const PACING_MIN_MULT = 0.4;
export const PACING_MAX_MULT = 2.5;
export const FATIGUE_RAMP_MS = 3 * 60 * 60 * 1000;
export const FATIGUE_PLATEAU = 1.25;

let _enabled = false;
let _rng = Math.random;
let _sessionStartAt = 0;

export function configurePacing(opts = {}) {
  if (typeof opts.enabled === 'boolean') _enabled = opts.enabled;
  if (typeof opts.rng === 'function') _rng = opts.rng;
  if (Number.isFinite(opts.sessionStartAt)) _sessionStartAt = opts.sessionStartAt;
}

export function isPacingEnabled() {
  return _enabled;
}

function uniform() {
  let u = Number(_rng());
  if (!(u > 0)) u = 1e-9;
  if (u >= 1) u = 1 - 1e-9;
  return u;
}

function normal() {
  return Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform());
}

export function sampleGamma(shape = PACING_GAMMA_SHAPE, scale = PACING_GAMMA_SCALE) {
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (let i = 0; i < 64; i++) {
    const x = normal();
    let v = 1 + c * x;
    if (v <= 0) continue;
    v = v * v * v;
    const u = uniform();
    if (u < 1 - 0.0331 * x * x * x * x) return d * v * scale;
    if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v * scale;
  }
  return shape * scale;
}

export function fatigueMultiplier(sessionAgeMs) {
  const age = Math.max(0, Number(sessionAgeMs) || 0);
  return 1 + (FATIGUE_PLATEAU - 1) * Math.min(1, age / FATIGUE_RAMP_MS);
}

export function pacingMultiplier(now = Date.now()) {
  const g = sampleGamma();
  const m = Math.min(PACING_MAX_MULT, Math.max(PACING_MIN_MULT, g));
  const age = _sessionStartAt > 0 ? now - _sessionStartAt : 0;
  return m * fatigueMultiplier(age);
}

export function jitter(baseMs, now = Date.now()) {
  const b = Number(baseMs) || 0;
  if (!_enabled || b <= 0) return b;
  return Math.round(b * pacingMultiplier(now));
}
