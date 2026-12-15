export const RANGE_MODE_MIN_HOLD_MS = 250;

const BANDS = Object.freeze({
  caster: Object.freeze({
    sweetMin: 14,
    sweetOpt: 22,
    sweetMax: 28,
    approachEnter: 32,
    approachExit: 25,
    kiteEnter: 10.5,
    kiteExit: 16,
    dodgeRange: 5,
    orbitMin: 16,
    orbitMax: 26,
  }),
  nova: Object.freeze({
    sweetMin: 4,
    sweetOpt: 8,
    sweetMax: 11,
    approachEnter: 13,
    approachExit: 9.5,
    kiteEnter: 4,
    kiteExit: 7.5,
    dodgeRange: 2.5,
    orbitMin: 6,
    orbitMax: 10,
  }),
  minion: Object.freeze({
    sweetMin: 18,
    sweetOpt: 23,
    sweetMax: 28,
    approachEnter: 32,
    approachExit: 25,
    kiteEnter: 13.5,
    kiteExit: 19,
    dodgeRange: 6.5,
    orbitMin: 19,
    orbitMax: 27,
  }),
  melee_slam: Object.freeze({
    sweetMin: 3,
    sweetOpt: 5.5,
    sweetMax: 7.5,
    approachEnter: 8.5,
    approachExit: 6.5,
    kiteEnter: 0,
    kiteExit: 0,
    dodgeRange: 0,
    orbitMin: 4,
    orbitMax: 7,
  }),
  melee: Object.freeze({
    sweetMin: 1.5,
    sweetOpt: 3.5,
    sweetMax: 4.8,
    approachEnter: 5.5,
    approachExit: 4,
    kiteEnter: 0,
    kiteExit: 0,
    dodgeRange: 0,
    orbitMin: 2.5,
    orbitMax: 4.5,
  }),
  ranged: Object.freeze({
    sweetMin: 12,
    sweetOpt: 17.5,
    sweetMax: 20,
    approachEnter: 23,
    approachExit: 18.5,
    kiteEnter: 9.5,
    kiteExit: 14.5,
    dodgeRange: 4.5,
    orbitMin: 14,
    orbitMax: 21,
  }),
});

export function normalizeArchetype(arch) {
  const a = String(arch || '').toLowerCase();
  if (!a) return '';
  if (a.includes('minion') || a.includes('summon')) return 'minion';
  if (a.includes('nova')) return 'nova';
  if (a.includes('caster') || a.includes('spell')) return 'caster';
  if (a.includes('melee') || a.includes('strike') || a.includes('slam')) return 'melee';
  if (a.includes('ranged') || a.includes('bow') || a.includes('crossbow') || a.includes('projectile')) return 'ranged';
  return '';
}

function compressBand(band, range) {
  const scale = range / band.approachEnter;
  const out = {};
  for (const k of Object.keys(band)) out[k] = band[k] * scale;
  return out;
}

export function rangeBandForArchetype(arch, isSlam = false, profileCombatRange = 0) {
  const key = normalizeArchetype(arch);
  if (!key) return null;
  let band = { ...(key === 'melee' && isSlam ? BANDS.melee_slam : BANDS[key]) };
  const pr = Number(profileCombatRange);
  if (Number.isFinite(pr) && pr > 0) {
    if (pr < band.approachEnter) {
      band = compressBand(band, pr);
    } else if (key === 'ranged' && pr > band.approachEnter) {
      const enter = Math.min(pr, 28);
      let exit = Math.max(band.approachExit, enter - 3.5);
      const orbitMax = Math.max(band.orbitMax, enter - 1.5);
      if (exit >= enter) exit = enter - 0.5;
      if (band.kiteExit > 0 && exit <= band.kiteExit) exit = Math.min(enter - 0.5, band.kiteExit + 0.5);
      band.approachEnter = enter;
      band.approachExit = exit;
      band.orbitMax = orbitMax;
    }
  }
  return band;
}

export function createRangeModeTracker(holdMs = RANGE_MODE_MIN_HOLD_MS) {
  let mode = 'hold';
  let since = -Infinity;
  return {
    update(band, dist, now = Date.now()) {
      if (!band || !Number.isFinite(Number(dist))) return mode;
      const d = Number(dist);
      let next = mode;
      if (mode === 'approach') {
        if (d <= band.approachExit) next = 'hold';
      } else if (mode === 'kite') {
        if (d >= band.kiteExit) next = 'hold';
      } else if (d > band.approachEnter) {
        next = 'approach';
      } else if (band.kiteEnter > 0 && d < band.kiteEnter) {
        next = 'kite';
      }
      if (next !== mode && now - since >= holdMs) {
        mode = next;
        since = now;
      }
      return mode;
    },
    get mode() {
      return mode;
    },
  };
}

const _ARCH_MINION_RX = /\b(?:raise|summon|minion|skeleton|zombie|spectre|companion|command)\b/i;
const _ARCH_RANGED_RX = /\b(?:bow|arrow|shot|barrage|volley|crossbow|bolt|grenade|spear\s+throw|javelin|rain\s+of)\b/i;
const _ARCH_CASTER_RX =
  /\b(?:spark|arc|fireball|comet|frost\s?bolt|bolt|orb|nova|storm|flame|ice|lightning|essence|contagion|curse|wave|beam|blast|meteor|firestorm|incinerate)\b/i;
const _ARCH_MELEE_RX =
  /\b(?:strike|slam|smash|cleave|sunder|hammer|mace|quarterstaff|staff|flurry|leap|charge|rend|earthquake|boneshatter)\b/i;

export function inferBuildArchetype(steps, hint = '') {
  const h = normalizeArchetype(hint);
  if (h) return h;
  if (!Array.isArray(steps) || steps.length === 0) return '';
  let minion = 0;
  let ranged = 0;
  let caster = 0;
  let melee = 0;
  for (let i = 0; i < steps.length && i < 32; i++) {
    const s = steps[i];
    if (!s || s.enabled === false) continue;
    const nm = String(s.skillName || s.name || '');
    if (!nm) continue;
    if (_ARCH_MINION_RX.test(nm)) minion++;
    else if (_ARCH_RANGED_RX.test(nm)) ranged++;
    else if (_ARCH_MELEE_RX.test(nm)) melee++;
    else if (_ARCH_CASTER_RX.test(nm)) caster++;
  }
  const best = Math.max(minion, ranged, caster, melee);
  if (best === 0) return '';
  let winners = 0;
  if (minion === best) winners++;
  if (ranged === best) winners++;
  if (caster === best) winners++;
  if (melee === best) winners++;
  if (winners > 1) return '';
  return minion === best ? 'minion' : ranged === best ? 'ranged' : caster === best ? 'caster' : 'melee';
}

const _bandCache = new Map();
export function cachedRangeBand(arch) {
  const key = normalizeArchetype(arch);
  if (!key) return null;
  let b = _bandCache.get(key);
  if (!b) {
    b = Object.freeze(rangeBandForArchetype(key));
    _bandCache.set(key, b);
  }
  return b;
}
