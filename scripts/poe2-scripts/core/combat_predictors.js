import { PLAYER_TARGETING_CELLS } from './geometry_attack_math.js';

export const MORTAR_CLOCK_RING_SIZE = 9;
export const MORTAR_CLOCK_MAX_PER_AREA = 16;
export const SHRAPNEL_LEAD_MS = 500;
export const PACK_SWING_BURST_WINDOW_MS = 180;
export const PACK_SWING_LOW_LIFE_PCT = 35;
export const SWEEP_CELL_UNCERTAINTY = Math.SQRT2 * 0.5;

const MAX_SLAM_TURN_RATE_RAD_S = (2 * Math.PI) / 3;

export function normalizeAngleRad(rad) {
  let a = Number(rad) || 0;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a <= -Math.PI) a += Math.PI * 2;
  return a;
}

function rotate2d(x, y, rad) {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return { x: x * c - y * s, y: x * s + y * c };
}

export function createMortarFlight(nowMs, gx, gy) {
  return {
    firstMs: nowMs,
    lastMs: nowMs,
    movedMs: nowMs,
    startX: gx,
    startY: gy,
    x: gx,
    y: gy,
    steps: 0,
  };
}

export function observeMortarFlight(flight, nowMs, gx, gy) {
  if (!flight || !Number.isFinite(nowMs) || !Number.isFinite(gx) || !Number.isFinite(gy)) return false;
  const gap = nowMs - flight.lastMs;
  if (gap === 0) return true;
  if (gap < 0 || gap > 180) return false;
  flight.lastMs = nowMs;
  if (gx === flight.x && gy === flight.y) {
    return nowMs - flight.movedMs <= 120;
  }
  const dtMoveSec = Math.max(0.001, (nowMs - flight.movedMs) * 0.001);
  if (Math.hypot(gx - flight.x, gy - flight.y) > Math.max(16, 250 * dtMoveSec)) {
    return false;
  }
  if (flight.steps >= 1) {
    const dx = gx - flight.startX;
    const dy = gy - flight.startY;
    const ax = flight.x - flight.startX;
    const ay = flight.y - flight.startY;
    if (ax * (gx - flight.x) + ay * (gy - flight.y) < 0 || Math.abs(ax * dy - ay * dx) > 2 * Math.hypot(dx, dy)) {
      return false;
    }
  }
  flight.steps++;
  flight.movedMs = nowMs;
  flight.x = gx;
  flight.y = gy;
  return true;
}

export function createMortarClock() {
  return {
    recent: new Array(MORTAR_CLOCK_RING_SIZE),
    count: 0,
    next: 0,
    durationMs: 0,
  };
}

export function finishMortarFlight(clock, flight, nowMs) {
  if (!clock || !flight) return 0;
  if (flight.steps < 4 || !(nowMs > flight.lastMs) || nowMs - flight.lastMs > 120 || nowMs - flight.movedMs > 150) {
    return clock.durationMs;
  }
  const distance = Math.hypot(flight.x - flight.startX, flight.y - flight.startY);
  if (distance < 3) return clock.durationMs;

  clock.recent[clock.next] = {
    startMs: flight.firstMs,
    durationMs: flight.lastMs - flight.firstMs,
    distance,
  };
  clock.next = (clock.next + 1) % MORTAR_CLOCK_RING_SIZE;
  clock.count = Math.min(clock.count + 1, MORTAR_CLOCK_RING_SIZE);
  clock.durationMs = 0;
  if (clock.count < 6) return 0;

  let firstStart = clock.recent[0].startMs;
  let lastStart = firstStart;
  let near = distance;
  let far = distance;
  const durs = [];
  for (let i = 0; i < clock.count; i++) {
    const s = clock.recent[i];
    if (s.startMs < firstStart) firstStart = s.startMs;
    if (s.startMs > lastStart) lastStart = s.startMs;
    if (s.distance < near) near = s.distance;
    if (s.distance > far) far = s.distance;
    durs.push(s.durationMs);
  }
  if (lastStart - firstStart < 120 || far < 1.4 * near + 1) {
    return 0;
  }
  durs.sort((a, b) => a - b);
  const shortest = durs[0];
  const longest = durs[durs.length - 1];
  if (shortest < 520 || longest > 1400 || longest - shortest > 150) {
    return 0;
  }
  clock.durationMs = durs[Math.floor(durs.length / 2)];
  return clock.durationMs;
}

export function extrapolateMortarImpact(flight, nowMs, durationMs, collisionCells = 0) {
  if (!flight || !(durationMs > 0)) return { handled: false, early: false, zone: null };
  const age = nowMs - flight.firstMs;
  const left = durationMs - age;
  if (age < 0 || nowMs !== flight.lastMs || left < -80) {
    return { handled: false, early: false, zone: null };
  }
  if (age < 240 && left > 350) {
    return { handled: true, early: true, zone: null };
  }
  if (flight.steps < 2 || nowMs - flight.movedMs > 100) {
    return { handled: false, early: false, zone: null };
  }
  const scale = Math.max(1, durationMs / Math.max(1, age));
  const impactGx = flight.startX + (flight.x - flight.startX) * scale;
  const impactGy = flight.startY + (flight.y - flight.startY) * scale;
  const radiusG = Math.max(9, Number(collisionCells) || 0) + PLAYER_TARGETING_CELLS;
  const hitAtMs = flight.firstMs + durationMs;
  return {
    handled: true,
    early: false,
    zone: {
      shape: 'circle',
      originGx: impactGx,
      originGy: impactGy,
      radiusG,
      placed: true,
      etaMs: Math.max(0, left),
      nextHitAtMs: hitAtMs,
      walkUntilMs: hitAtMs - 300,
      expiresAtMs: hitAtMs + 100,
    },
  };
}

export function createMortarClockRegistry() {
  const clocks = new Map();
  const active = new Map();

  return {
    reset() {
      clocks.clear();
      active.clear();
    },
    getClockCount() {
      return clocks.size;
    },
    getDurationMs(sourceKey) {
      const c = clocks.get(sourceKey);
      return c ? c.durationMs : 0;
    },
    observe(entityId, sourceKey, nowMs, gx, gy, collisionCells = 0) {
      let rec = active.get(entityId);
      if (!rec) {
        rec = { sourceKey, flight: createMortarFlight(nowMs, gx, gy), collisionCells };
        active.set(entityId, rec);
      } else if (!observeMortarFlight(rec.flight, nowMs, gx, gy)) {
        active.delete(entityId);
        return { handled: false, early: false, zone: null };
      }
      const dur = this.getDurationMs(sourceKey);
      return dur > 0
        ? extrapolateMortarImpact(rec.flight, nowMs, dur, rec.collisionCells)
        : { handled: false, early: false, zone: null };
    },
    finishDisappeared(seenEntityIds, nowMs) {
      let updated = 0;
      for (const [id, rec] of active) {
        if (seenEntityIds && seenEntityIds.has(id)) continue;
        active.delete(id);
        let clock = clocks.get(rec.sourceKey);
        if (!clock) {
          if (clocks.size >= MORTAR_CLOCK_MAX_PER_AREA) clocks.clear();
          clock = createMortarClock();
          clocks.set(rec.sourceKey, clock);
        }
        if (finishMortarFlight(clock, rec.flight, nowMs) > 0) updated++;
      }
      return updated;
    },
  };
}

export function isBeforeMortarBarrage(progress, lengthSec, speedMult, firstMs, lastMs, urgentWindowMs = 500) {
  if (!(lengthSec > 0) || !Number.isFinite(progress) || progress < 0 || progress > 1) {
    return { early: false, valid: false };
  }
  const spd = Number(speedMult);
  if (!Number.isFinite(spd) || spd <= 0) return { early: false, valid: false };
  const clipMs = lengthSec * 1000;
  if (clipMs + 1 < lastMs) return { early: false, valid: false };
  const elapsedMs = progress * clipMs;
  const leftMs = firstMs / Math.max(1, spd) - elapsedMs;
  return { early: leftMs > urgentWindowMs, valid: true };
}

function _pointInSwingZone(zone, gx, gy) {
  if (!zone) return false;
  const dx = gx - zone.originGx;
  const dy = gy - zone.originGy;
  if (zone.shape === 'rectangle') {
    const rot = rotate2d(dx, dy, -(zone.bearingRad || 0));
    const halfW = (zone.widthG || 10) * 0.5;
    return rot.x >= 0 && rot.x <= (zone.lengthG || 12) && Math.abs(rot.y) <= halfW;
  }
  const r = zone.radiusG || zone.lengthG || 12;
  if (dx * dx + dy * dy > r * r) return false;
  const arc = Number(zone.arcRad) || 0;
  if (arc > 0 && arc < Math.PI * 2 - 1e-4 && Number.isFinite(zone.bearingRad)) {
    const diff = Math.abs(normalizeAngleRad(Math.atan2(dy, dx) - zone.bearingRad));
    return diff <= arc * 0.5;
  }
  return true;
}

function _computeSwingExitStep(zone, playerGx, playerGy) {
  let depth = (zone.radiusG || zone.lengthG || 12) - Math.hypot(playerGx - zone.originGx, playerGy - zone.originGy);
  if (zone.shape === 'rectangle') {
    depth = (zone.widthG || 10) * 0.5;
  }
  return Math.min(20, Math.ceil(Math.max(0, depth) + 4));
}

export function evaluatePackSwingsBurst(rawContacts, nowMs, playerGx, playerGy) {
  const contacts = [];
  if (Array.isArray(rawContacts)) {
    for (let i = 0; i < rawContacts.length; i++) {
      const c = rawContacts[i];
      if (!c || !c.zone) continue;
      if (Number(c.rarity) >= 3) continue;
      const eta = c.zone.nextHitAtMs - nowMs;
      if (eta > 700 || (c.zone.expiresAtMs !== undefined && nowMs > c.zone.expiresAtMs)) continue;
      if (!_pointInSwingZone(c.zone, playerGx, playerGy)) continue;
      contacts.push(c);
    }
  }
  const pressure = {
    contact: contacts.length > 0,
    stepCells: 0,
    lone: null,
    loneId: 0,
    zones: [],
  };
  if (contacts.length === 0) return pressure;

  contacts.sort((a, b) => a.zone.nextHitAtMs - b.zone.nextHitAtMs);
  let end = 0;
  let dmgSum = 0;
  let covered = 0;
  for (let i = 0; i < contacts.length; i++) {
    const c = contacts[i];
    while (end < contacts.length && contacts[end].zone.nextHitAtMs - c.zone.nextHitAtMs <= PACK_SWING_BURST_WINDOW_MS) {
      dmgSum += Number(contacts[end].damagePct) || 0;
      end++;
    }
    if (end - i >= 2 && dmgSum >= 200) {
      covered = end;
    }
    dmgSum -= Number(c.damagePct) || 0;
    const isRare = Number(c.rarity) === 2 || String(c.rarity || '').toLowerCase() === 'rare';
    const heavyRare = (Number(c.damagePct) || 0) >= 200 && isRare;
    if (i >= covered && !c.rapidPaired && !heavyRare) {
      if (
        contacts.length === 1 &&
        (Number(c.damagePct) || 0) >= 100 &&
        c.zone.nextHitAtMs > nowMs &&
        c.zone.nextHitAtMs - nowMs <= 600
      ) {
        pressure.lone = { ...c.zone, packStrikePct: Number(c.damagePct) || 100 };
        pressure.loneId = c.actorId || 0;
      }
      continue;
    }
    const z = {
      ...c.zone,
      sourceId: `mob:${c.actorId || i}`,
      severity: 'heavy',
      heavyRareSwing: heavyRare,
      ordinaryPackSwing: i < covered && !isRare && (Number(c.damagePct) || 0) <= 100 && !c.rapidPaired,
    };
    pressure.zones.push(z);
    pressure.stepCells = Math.max(pressure.stepCells, _computeSwingExitStep(z, playerGx, playerGy));
  }
  return pressure;
}

export function leavesImminentStrike(pressure, nowMs, fromGx, fromGy, toGx, toGy) {
  if (!pressure || !pressure.lone) return false;
  const z = pressure.lone;
  const leadMs = z.nextHitAtMs - nowMs;
  if (!(leadMs > 0 && leadMs <= 250)) return false;
  if (z.expiresAtMs !== undefined && nowMs > z.expiresAtMs) return false;
  return _pointInSwingZone(z, fromGx, fromGy) && !_pointInSwingZone(z, toGx, toGy);
}

export function applyLowLifeSwingProtection(pressure, nowMs, playerGx, playerGy, poolPct) {
  if (!pressure || !pressure.contact || !(poolPct > 0) || poolPct > PACK_SWING_LOW_LIFE_PCT) {
    return pressure ? pressure.zones : [];
  }
  const leadMs = 250;
  if (!pressure.loneId) {
    for (let i = 0; i < pressure.zones.length; i++) {
      const z = pressure.zones[i];
      if (!z.heavyRareSwing) continue;
      const eta = z.nextHitAtMs - nowMs;
      if (eta > 0 && eta <= leadMs && _pointInSwingZone(z, playerGx, playerGy)) {
        z.walkUntilMs = Math.min(z.walkUntilMs ?? z.nextHitAtMs, nowMs);
        z.lowLifeUrgent = true;
      }
    }
    return pressure.zones;
  }
  const lone = pressure.lone;
  if (
    lone &&
    lone.nextHitAtMs > nowMs &&
    lone.nextHitAtMs - nowMs <= leadMs &&
    _pointInSwingZone(lone, playerGx, playerGy)
  ) {
    pressure.zones.push({
      ...lone,
      sourceId: `mob:${pressure.loneId}`,
      severity: 'heavy',
      walkUntilMs: nowMs,
      lowLifeUrgent: true,
    });
    pressure.stepCells = Math.max(pressure.stepCells, _computeSwingExitStep(lone, playerGx, playerGy));
  }
  return pressure.zones;
}

export function buildCloseVolleyLane(
  nowMs,
  playerGx,
  playerGy,
  sourceGx,
  sourceGy,
  bearingRad,
  elapsedMs,
  speedMult,
  spec
) {
  if (!spec || !Array.isArray(spec.volley) || spec.volley.length === 0) return null;
  const spd = Math.max(0.1, Number(speedMult) || 1);
  const boltSpeed = Math.max(1, Number(spec.speedGps) || 60);
  const radiusG = Number(spec.radiusG) || PLAYER_TARGETING_CELLS + 2;
  const rot = rotate2d(playerGx - sourceGx, playerGy - sourceGy, -bearingRad);
  const fw = rot.x;
  const first = spec.volley[0];
  const last = spec.volley[spec.volley.length - 1];
  const r = radiusG + 1;
  const start = first.forward - r;
  const end = last.forward + boltSpeed * 0.36 + r;
  if (fw > end) return null;

  let arrivalMs = Infinity;
  for (let i = 0; i < spec.volley.length; i++) {
    const q = spec.volley[i];
    const rel = Math.max(0, q.hitMs - elapsedMs) / spd;
    const flt = (Math.max(0, fw - q.forward - r) * 1000) / boltSpeed;
    const tot = rel + flt;
    if (tot < arrivalMs) arrivalMs = tot;
  }
  if (!(arrivalMs <= 720)) return null;

  const side = (first.side + last.side) * 0.5;
  const widthG = 2 * radiusG + 6 + 0.1 * Math.max(0, fw - first.forward);
  const off = rotate2d(start, side, bearingRad);
  const boltLeadMs = Number(spec.boltLeadMs) || 260;
  return {
    shape: 'rectangle',
    aimedBolt: true,
    closeVolley: true,
    originGx: sourceGx + off.x,
    originGy: sourceGy + off.y,
    lengthG: end - start,
    widthG,
    bearingRad,
    etaMs: arrivalMs,
    nextHitAtMs: nowMs + arrivalMs,
    walkUntilMs: nowMs + arrivalMs - boltLeadMs,
  };
}

export function updateShrapnelCast(state, nowMs, actor, playerGx, playerGy, spec) {
  if (!state || !actor || !spec) return null;
  if (actor.frozen || !(actor.lengthSec > 0) || !(actor.speedMult > 0)) return null;
  const elapsedMs = (Number(actor.progress) || 0) * actor.lengthSec * 1000;
  const fresh = !state.seenMs || nowMs - state.seenMs > 250 || elapsedMs < (state.elapsedMs || 0) - 5;
  state.seenMs = nowMs;
  state.elapsedMs = elapsedMs;

  const lockMs = Number(spec.targetUntilMs) || 0;
  const delta = Math.abs(lockMs - elapsedMs);
  if (fresh || delta < (state.aimError ?? Infinity)) {
    state.bearingRad = actor.bearingRad;
    state.aimError = delta;
  }
  if (elapsedMs >= lockMs && state.aimError > 80) return null;

  const rot = rotate2d(playerGx - actor.gx, playerGy - actor.gy, -state.bearingRad);
  const forward = rot.x;
  const boltSpeed = Math.max(1, Number(spec.speedGps) || 70);
  const radiusG = Number(spec.radiusG) || PLAYER_TARGETING_CELLS + 2;
  const forwardOff = Number(spec.forwardG) || 0;
  const reachG = boltSpeed * 0.6;
  const travelG = Math.max(0, forward - forwardOff - radiusG);
  const etaSec = (spec.startMs - elapsedMs) / actor.speedMult / 1000 + travelG / boltSpeed;
  if (!(etaSec > 0 && etaSec <= 1.35) || forward > reachG) return null;

  const etaMs = etaSec * 1000;
  return {
    shape: 'rectangle',
    aimedBolt: true,
    shrapnel: true,
    originGx: actor.gx,
    originGy: actor.gy,
    lengthG: reachG,
    widthG: 2 * (radiusG + 1 + 0.105 * Math.max(0, forward - forwardOff)),
    bearingRad: state.bearingRad,
    etaMs,
    leadMs: SHRAPNEL_LEAD_MS,
    nextHitAtMs: nowMs + etaMs,
    walkUntilMs: nowMs + etaMs - 260,
    lockedBearing: elapsedMs >= lockMs,
  };
}

export function evaluateConvergingSweepingVolleys(sweeps, nowMs, playerGx, playerGy, windowMs = 120) {
  if (!Array.isArray(sweeps) || sweeps.length < 2) {
    return { converging: false, clusterCount: 0, escapeStepCells: 0, earliestEtaMs: Infinity };
  }
  const active = [];
  for (let i = 0; i < sweeps.length; i++) {
    const s = sweeps[i];
    if (!s || nowMs >= s.walkUntilMs) continue;
    const dx = playerGx - s.originGx;
    const dy = playerGy - s.originGy;
    const dist = Math.hypot(dx, dy);
    if (dist > (s.lengthG || 60)) continue;
    const halfArc = (Number(s.arcRad) || Math.PI / 3) * 0.5;
    if (Math.abs(normalizeAngleRad(Math.atan2(dy, dx) - (s.bearingRad || 0))) > halfArc) continue;
    const edgeAng = halfArc - Math.abs(normalizeAngleRad(Math.atan2(dy, dx) - (s.bearingRad || 0)));
    const depth = Math.min((s.lengthG || 60) - dist, dist * Math.sin(Math.min(Math.PI * 0.5, edgeAng)));
    active.push({ casterId: s.casterId || i, etaMs: Math.max(0, s.nextHitAtMs - nowMs), depth });
  }
  if (active.length < 2) {
    return { converging: false, clusterCount: active.length, escapeStepCells: 0, earliestEtaMs: Infinity };
  }
  active.sort((a, b) => a.etaMs - b.etaMs);
  let bestCount = 0;
  let maxDepth = 0;
  let earliest = Infinity;
  for (let i = 0; i < active.length; i++) {
    const casters = new Set([active[i].casterId]);
    let localDepth = active[i].depth;
    for (let j = i + 1; j < active.length && active[j].etaMs - active[i].etaMs <= windowMs; j++) {
      casters.add(active[j].casterId);
      if (active[j].depth > localDepth) localDepth = active[j].depth;
    }
    if (casters.size >= 2 && casters.size > bestCount) {
      bestCount = casters.size;
      maxDepth = localDepth;
      earliest = active[i].etaMs;
    }
  }
  return {
    converging: bestCount >= 2,
    clusterCount: bestCount,
    escapeStepCells: bestCount >= 2 ? Math.min(20, Math.ceil(Math.max(0, maxDepth) + 5)) : 0,
    earliestEtaMs: earliest,
  };
}

export function extendSlamLaneDimensions(baseLengthG, baseWidthG, areaPct = 0, meleeRangeBonusG = 0) {
  const scale = 1 + Math.max(0, Number(areaPct) || 0) / 100;
  return {
    lengthG: Math.max(0, Number(baseLengthG) || 0) * scale + Math.max(0, Number(meleeRangeBonusG) || 0),
    widthG: Math.max(0, Number(baseWidthG) || 0) * scale,
  };
}

export function updateSlamTurn(state, nowMs, actor, playerGx, playerGy, running, hitEtaMs, spec) {
  if (!state || !actor || !spec || !(spec.targetUntilMs > 0) || actor.frozen || !(hitEtaMs > 0)) {
    if (state) state.active = false;
    return 0;
  }
  const speed = Number(actor.speedMult) || 0;
  const lengthSec = Number(actor.lengthSec) || 0;
  const progress = Number(actor.progress);
  if (!(speed > 0) || !(lengthSec > 0) || !Number.isFinite(progress) || progress < 0) {
    state.active = false;
    return 0;
  }
  const elapsedMs = progress * lengthSec * 1000;
  if (elapsedMs >= (spec.contactMs || Infinity)) {
    state.active = false;
    return 0;
  }
  const gapMs = state.seenMs ? nowMs - state.seenMs : -1;
  const resetNeeded =
    !state.active ||
    state.actorId !== actor.id ||
    state.sourceGx !== actor.gx ||
    state.sourceGy !== actor.gy ||
    gapMs <= 0 ||
    gapMs > 250 ||
    progress < state.progress;
  if (resetNeeded) {
    state.active = true;
    state.actorId = actor.id;
    state.atMs = nowMs;
    state.sourceGx = actor.gx;
    state.sourceGy = actor.gy;
    state.bearingRad = actor.bearingRad;
    state.playerGx = playerGx;
    state.playerGy = playerGy;
    state.running = Boolean(running);
    state.rateRadS = 0;
    state.aimRad = actor.bearingRad;
    state.aimed = false;
  }

  const dtMs = nowMs - state.atMs;
  const dtSec = dtMs * 0.001;
  const dx = playerGx - state.playerGx;
  const dy = playerGy - state.playerGy;
  const moved = Math.hypot(dx, dy);
  if (elapsedMs <= spec.targetUntilMs) {
    let tx = playerGx - actor.gx;
    let ty = playerGy - actor.gy;
    if (running && state.running && dtMs >= 60 && moved > 0 && moved <= 80 * dtSec) {
      const horizon = Math.min(0.12, ((spec.targetUntilMs - elapsedMs) * 0.001) / speed);
      const advance = Math.min(horizon / dtSec, 4 / moved);
      tx += dx * advance;
      ty += dy * advance;
    }
    state.aimed = Math.hypot(tx, ty) > PLAYER_TARGETING_CELLS;
    state.aimRad = Math.atan2(ty, tx);
  }
  if (dtMs >= 85) {
    let rate = normalizeAngleRad(actor.bearingRad - state.bearingRad) / dtSec;
    if (progress <= state.progress || Math.abs(rate) > Math.PI) {
      rate = 0;
    }
    state.rateRadS = rate;
    state.atMs = nowMs;
    state.playerGx = playerGx;
    state.playerGy = playerGy;
    state.bearingRad = actor.bearingRad;
    state.running = Boolean(running);
  }
  state.seenMs = nowMs;
  state.progress = progress;

  const to = normalizeAngleRad(state.aimRad - actor.bearingRad);
  if (!state.aimed || to * state.rateRadS <= 0 || Math.abs(state.rateRadS) < 0.12 || Math.abs(to) > (Math.PI * 2) / 3) {
    return 0;
  }
  const turnMag = hitEtaMs * 0.001 * Math.min(MAX_SLAM_TURN_RATE_RAD_S, 1.35 * Math.abs(state.rateRadS));
  const clamped = Math.min(turnMag, Math.abs(to));
  return to >= 0 ? clamped : -clamped;
}

export function computeSlamTurnPenalty(
  slamTurnRad,
  originGx,
  originGy,
  fwdX,
  fwdY,
  lengthG,
  widthG,
  startGx,
  startGy,
  endGx,
  endGy,
  reachG,
  etaSec,
  isRoll = true
) {
  if (!Number.isFinite(slamTurnRad) || Math.abs(slamTurnRad) < 1e-4) return 0;
  const rightX = -fwdY;
  const rightY = fwdX;
  const sn = Math.sin(slamTurnRad);
  const cs = Math.cos(slamTurnRad);

  const clearanceAt = (px, py) => {
    const dx = px - originGx;
    const dy = py - originGy;
    const f = dx * fwdX + dy * fwdY;
    const side = dx * rightX + dy * rightY;
    const front = f * cs + side * sn;
    const lateral = side * cs - f * sn;
    if (side * slamTurnRad >= 0 && lateral * slamTurnRad <= 0) {
      return Math.hypot(dx, dy) - lengthG;
    }
    return Math.max(-front, front - lengthG, Math.abs(lateral) - widthG * 0.5);
  };

  const gap = clearanceAt(endGx, endGy);
  if (!isRoll) {
    return 6 * Math.min(18, Math.max(0, 4 - gap));
  }
  let cost = 16 * Math.min(15, Math.max(0, 7 - gap));
  const span = Math.hypot(endGx - startGx, endGy - startGy);
  if (span > 0) {
    const rollFrac = Math.max(0, Math.min(1, ((Number(etaSec) || 0) - 0.08) / 0.55));
    const share = Math.min(1, (rollFrac * Math.max(1, reachG)) / span);
    const mid = clearanceAt(startGx + (endGx - startGx) * share, startGy + (endGy - startGy) * share);
    cost += 9 * Math.min(12, Math.max(0, 4 - mid));
  }
  return cost;
}

export function computeEllipticalSweepClearance(fwd, right, lengthG, halfAngleRad, axisScale = 1, padding = 0) {
  const axis = Math.max(0.1, Number(axisScale) || 1);
  const n = Math.hypot(fwd, right / axis);
  let radial = n - lengthG;
  if (n > 0 && Math.abs(axis - 1) > 1e-6) {
    radial *= n / Math.hypot(fwd, right / (axis * axis));
  }
  if (halfAngleRad > 0 && halfAngleRad < Math.PI - 1e-6) {
    const sn = Math.sin(halfAngleRad);
    const cs = Math.cos(halfAngleRad);
    const side = Math.atan2(axis * sn, cs);
    const outside = Math.abs(Math.atan2(right, fwd)) - side;
    const edge = Math.hypot(fwd, right) * Math.sin(Math.max(-Math.PI * 0.5, Math.min(Math.PI * 0.5, outside)));
    radial = Math.max(radial, edge);
  }
  return radial - padding;
}

export function computeMeasuredRectangleClearance(fwd, right, lengthG, widthG, padding = 0) {
  const end = Math.max(padding - fwd, fwd + padding - lengthG);
  const side = Math.abs(right) + padding - widthG * 0.5;
  return Math.hypot(Math.max(0, end), Math.max(0, side)) + Math.min(0, Math.max(end, side)) - padding;
}

export const COMBO_BLOW_PROGRESS = 0.72;
export const COMBO_BLOW_AFTER_MS = 450;
export const COMBO_RAN_OUT_PROGRESS = 0.5;
export const COMBO_RAN_OUT_AFTER_MS = 330;
export const COMBO_DECAY_MARGIN_MS = 250;
export const COMBO_DEFAULT_DECAY_MS = 6000;
export const COMBO_PRESS_WAIT_MS = 1500;

export function castBlowLanded(progress, hasProgress, seenForMs) {
  if (hasProgress) return Number(progress) >= COMBO_BLOW_PROGRESS;
  return Number(seenForMs) >= COMBO_BLOW_AFTER_MS;
}

export function castRanOut(progress, hasProgress, seenForMs, cutByRoll = false) {
  if (cutByRoll) return false;
  if (hasProgress) return Number(progress) >= COMBO_RAN_OUT_PROGRESS;
  return Number(seenForMs) >= COMBO_RAN_OUT_AFTER_MS;
}

export function createComboLedger(need, decayMs = COMBO_DEFAULT_DECAY_MS) {
  const reqNeed = Math.max(1, Math.trunc(Number(need) || 1));
  const decay = Number(decayMs) > 0 ? Number(decayMs) : COMBO_DEFAULT_DECAY_MS;
  let count = 0;
  let lastHitMs = 0;
  let pressedMs = 0;
  let pressAtMs = 0;
  let pressBuilt = 0;
  let castStartMs = 0;
  let castSeenMs = 0;
  let castProgress = 0;
  let castHasProg = false;
  let casting = false;
  let spent = false;

  const _pressSpent = () => pressAtMs > 0 && pressBuilt >= reqNeed && lastHitMs <= pressAtMs;
  const counted = (nowMs) => {
    if (!(lastHitMs > 0) || nowMs - lastHitMs > decay) return 0;
    return count;
  };

  return {
    need: reqNeed,
    decayMs: decay,
    reset() {
      count = 0;
      lastHitMs = 0;
      pressedMs = 0;
      pressAtMs = 0;
      pressBuilt = 0;
      castStartMs = 0;
      castSeenMs = 0;
      castProgress = 0;
      castHasProg = false;
      casting = false;
      spent = false;
    },
    noteStrike(nowMs) {
      if (lastHitMs > 0 && nowMs - lastHitMs > decay) count = 0;
      if (_pressSpent()) {
        count = 0;
        pressBuilt = 0;
      }
      if (count < 99) count++;
      lastHitMs = nowMs;
    },
    notePress(atMs) {
      pressedMs = atMs;
      pressAtMs = atMs;
      pressBuilt = counted(atMs);
    },
    noteCast(startMs, nowMs, progress, hasProgress) {
      if (startMs !== castStartMs) {
        castStartMs = startMs;
        spent = false;
        pressedMs = 0;
        pressBuilt = 0;
      }
      casting = true;
      castSeenMs = nowMs;
      castProgress = Number(progress) || 0;
      castHasProg = Boolean(hasProgress);
      if (!spent && castBlowLanded(castProgress, castHasProg, nowMs - startMs)) {
        count = 0;
        spent = true;
      }
    },
    noteCastOver(cutByRoll = false) {
      if (casting && !spent && castRanOut(castProgress, castHasProg, castSeenMs - castStartMs, cutByRoll)) {
        count = 0;
        spent = true;
      }
      casting = false;
    },
    notePressClosed(closedPressAtMs) {
      if (!(pressedMs > closedPressAtMs)) pressedMs = 0;
      if (castStartMs > 0 && castStartMs >= closedPressAtMs) return;
      if (pressAtMs === closedPressAtMs && pressBuilt < reqNeed) return;
      count = 0;
    },
    built(nowMs) {
      if (pressedMs > 0 && nowMs - pressedMs < COMBO_PRESS_WAIT_MS) return 0;
      if (casting) return 0;
      if (_pressSpent()) return 0;
      if (!(lastHitMs > 0) || nowMs - lastHitMs > decay - COMBO_DECAY_MARGIN_MS) return 0;
      return count;
    },
    isReady(nowMs) {
      return this.built(nowMs) >= reqNeed;
    },
    counted,
    hitAgoMs(nowMs) {
      return counted(nowMs) === 0 ? 0 : Math.max(0, nowMs - lastHitMs);
    },
  };
}

const TOTEM_METADATA_PREFIX = 'metadata/monsters/totems/';
const FRONTLINE_MINION_RX = /minion|skeleton|zombie|golem|spectre|spirit|raised|companion|hound|wolf|spider|construct/i;

function _splitCamelWords(raw) {
  const words = [];
  let cur = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const isAlnum = (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9');
    if (!isAlnum) {
      if (cur) {
        words.push(cur);
        cur = '';
      }
      continue;
    }
    if (cur.length > 0) {
      const prev = raw[i - 1];
      const next = i + 1 < raw.length ? raw[i + 1] : '';
      const chUpper = ch >= 'A' && ch <= 'Z';
      const prevLower = prev >= 'a' && prev <= 'z';
      const prevUpper = prev >= 'A' && prev <= 'Z';
      const nextLower = next >= 'a' && next <= 'z';
      const chDigit = ch >= '0' && ch <= '9';
      const prevDigit = prev >= '0' && prev <= '9';
      if (
        (chUpper && prevLower) ||
        (chUpper && prevUpper && nextLower) ||
        (chDigit && !prevDigit) ||
        (!chDigit && prevDigit)
      ) {
        words.push(cur);
        cur = '';
      }
    }
    cur += ch;
  }
  if (cur) words.push(cur);
  return words;
}

export function parseTotemIdentity(metadataPath) {
  const trimmed = String(metadataPath || '').trim();
  if (!trimmed) return null;
  const norm = trimmed.replace(/\\/g, '/');
  if (norm.length <= TOTEM_METADATA_PREFIX.length || !norm.toLowerCase().startsWith(TOTEM_METADATA_PREFIX)) {
    return null;
  }
  let rest = norm.slice(TOTEM_METADATA_PREFIX.length);
  const atIdx = rest.indexOf('@');
  if (atIdx >= 0) rest = rest.slice(0, atIdx);
  rest = rest.replace(/\/+$/, '');
  const slashIdx = rest.lastIndexOf('/');
  if (slashIdx >= 0) rest = rest.slice(slashIdx + 1);
  rest = rest.trim();
  if (!rest) return null;
  const words = _splitCamelWords(rest);
  if (words.length === 0) return null;
  const idParts = [];
  const nameParts = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    idParts.push(w.toLowerCase());
    const allUpper = w.length >= 2 && w.length <= 3 && w === w.toUpperCase() && /^[A-Z]+$/.test(w);
    nameParts.push(allUpper ? w : w[0].toUpperCase() + w.slice(1).toLowerCase());
  }
  return { id: idParts.join('_'), displayName: nameParts.join(' ') };
}

function _isDeployedAliveOwned(e) {
  if (!e || typeof e !== 'object') return false;
  const alive = e.alive !== undefined ? Boolean(e.alive) : e.isAlive !== false && e.isDead !== true;
  const owned =
    e.ownedByPlayer !== undefined
      ? Boolean(e.ownedByPlayer)
      : e.isMine === true || e.isAllied === true || e.reaction === 1;
  return alive && owned;
}

function _getEntityPathStr(e) {
  return String(e?.metadataPath || e?.baseEntityPath || e?.path || e?.name || '');
}

function _isFrontlineAlly(e) {
  if (!e || e.isLocalPlayer) return false;
  const et = String(e.entityType || '')
    .trim()
    .toLowerCase();
  if (et === 'player' || et === 'npc') return false;
  const p = _getEntityPathStr(e);
  if (/Metadata\/(?:Characters|NPC)\/|AzmeriSpirit|AzmeriWisp|\bWisp\b/i.test(p)) return false;
  const kind = String(e.allyKind || '')
    .trim()
    .toLowerCase();
  if (kind === 'minion' || kind === 'totem') return true;
  if (kind === 'deployable') return false;
  if (parseTotemIdentity(p)) return true;
  if (!p.trim()) return true;
  return FRONTLINE_MINION_RX.test(p);
}

export function groupDeployedTotems(entities) {
  if (!Array.isArray(entities) || entities.length === 0) return [];
  const byId = new Map();
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!_isDeployedAliveOwned(e)) continue;
    const ident = parseTotemIdentity(_getEntityPathStr(e));
    if (!ident) continue;
    const g = byId.get(ident.id);
    if (g) g.count++;
    else byId.set(ident.id, { id: ident.id, displayName: ident.displayName, count: 1 });
  }
  const out = Array.from(byId.values());
  out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return out;
}

export function evaluateTotemUpkeep(entities, targetMax, minDesired = 0) {
  const groups = groupDeployedTotems(entities);
  let activeTotal = 0;
  for (let i = 0; i < groups.length; i++) activeTotal += groups[i].count;
  const tMax = Math.trunc(Number(targetMax) || 0);
  if (tMax <= 0) {
    return {
      activeTotal,
      targetMax: 0,
      needsRecast: false,
      groups,
      reason: 'totem upkeep disabled (targetMax <= 0)',
    };
  }
  let minWant = Math.trunc(Number(minDesired) || 0);
  if (minWant <= 0 || minWant > tMax) minWant = tMax;
  const needsRecast = activeTotal < minWant;
  return {
    activeTotal,
    targetMax: tMax,
    needsRecast,
    groups,
    reason: needsRecast
      ? `active totems ${activeTotal}/${tMax} below minimum ${minWant}`
      : `active totems ${activeTotal}/${tMax} meets minimum ${minWant}`,
  };
}

export function countDeployedMinions(entities) {
  if (!Array.isArray(entities) || entities.length === 0) return 0;
  let n = 0;
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!_isDeployedAliveOwned(e)) continue;
    const kind = String(e.allyKind || '')
      .trim()
      .toLowerCase();
    if (kind === 'minion') {
      n++;
      continue;
    }
    if (!kind && _isFrontlineAlly(e) && !parseTotemIdentity(_getEntityPathStr(e))) {
      n++;
    }
  }
  return n;
}

export function evaluateMinionUpkeep(entities, spiritBudget = 0, perMinionSpiritCost = 30, desiredCount = 0) {
  const activeMinions = countDeployedMinions(entities);
  let targetBudget = Math.trunc(Number(desiredCount) || 0);
  if (targetBudget <= 0 && Number(spiritBudget) > 0) {
    const cost = Number(perMinionSpiritCost) > 0 ? Number(perMinionSpiritCost) : 30;
    targetBudget = Math.floor(Number(spiritBudget) / cost);
  }
  const needsReplenish = targetBudget > 0 && activeMinions < targetBudget;
  const canOffer = activeMinions >= 1;
  return {
    activeMinions,
    targetBudget,
    needsReplenish,
    canOffer,
    reason: needsReplenish
      ? `active minions ${activeMinions}/${targetBudget} below Spirit budget; replenish`
      : `active minions ${activeMinions}/${targetBudget}`,
  };
}

export function computeAllyFrontlineCentroid(entities, targetGx, targetGy, maxDistG = 0) {
  if (
    !Array.isArray(entities) ||
    entities.length === 0 ||
    !Number.isFinite(targetGx) ||
    !Number.isFinite(targetGy) ||
    !Number.isFinite(maxDistG) ||
    maxDistG < 0
  ) {
    return { ok: false, gx: 0, gy: 0, count: 0 };
  }
  let sumX = 0;
  let sumY = 0;
  let count = 0;
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!_isDeployedAliveOwned(e) || !_isFrontlineAlly(e)) continue;
    const gx = Number(e.gridX);
    const gy = Number(e.gridY);
    if (!Number.isFinite(gx) || !Number.isFinite(gy)) continue;
    if (maxDistG > 0 && Math.hypot(gx - targetGx, gy - targetGy) > maxDistG) continue;
    sumX += gx;
    sumY += gy;
    count++;
  }
  if (count === 0) return { ok: false, gx: 0, gy: 0, count: 0 };
  return { ok: true, gx: sumX / count, gy: sumY / count, count };
}

export const STAND_IN_COSTLY_PCT = 20;
export const STAND_IN_HEAVY_PCT = 35;
export const STAND_IN_STRIKES = 2;
export const STAND_IN_STRIKE_SPAN = 4;
export const STAND_IN_SWING_WINDOW_MS = 400;
export const STAND_IN_BOLT_WINDOW_MS = 2500;
export const STAND_IN_EVADE_AGAIN_MS = 20 * 60 * 1000;
export const STAND_IN_OTHER_ABILITY_WINDOW_MS = 1500;

export function createStandInLedger() {
  const swings = new Map();
  const evadedUntil = new Map();
  const records = new Map();
  let prevPct = -1;
  let lastOtherAtMs = 0;
  let lastOtherAction = '';

  const keyOf = (meta, animId, actionName) =>
    `${String(meta || '').toLowerCase()}|${Number(animId) || 0}|${String(actionName || '').toLowerCase()}`;

  return {
    resetOccurrences() {
      swings.clear();
      prevPct = -1;
      lastOtherAtMs = 0;
      lastOtherAction = '';
    },
    clearAll() {
      swings.clear();
      evadedUntil.clear();
      records.clear();
      prevPct = -1;
      lastOtherAtMs = 0;
      lastOtherAction = '';
    },
    isEvaded(meta, animId, actionName, nowMs) {
      const k = keyOf(meta, animId, actionName);
      const until = evadedUntil.get(k);
      if (!until) return false;
      if (nowMs >= until) {
        evadedUntil.delete(k);
        return false;
      }
      return true;
    },
    noteOtherAbility(nowMs, actionName) {
      lastOtherAtMs = nowMs;
      lastOtherAction = String(actionName || '');
    },
    observeStandIn(actorId, meta, animId, actionName, nowMs, progress, isBolt = false) {
      const k = keyOf(meta, animId, actionName);
      const winMs = isBolt ? STAND_IN_BOLT_WINDOW_MS : STAND_IN_SWING_WINDOW_MS;
      let sw = swings.get(actorId);
      const isNew = !sw || sw.key !== k || progress < sw.progress - 0.05 || nowMs - sw.seenAtMs > 5000;
      if (isNew) {
        let rec = records.get(k);
        if (!rec) {
          rec = { n: 0, strikes: [] };
          records.set(k, rec);
        }
        rec.n++;
        sw = {
          key: k,
          meta,
          animId,
          actionName,
          progress,
          seenAtMs: nowMs,
          windowMs: winMs,
          num: rec.n,
          cost: 0,
          costlyRecorded: false,
        };
        swings.set(actorId, sw);
      } else {
        sw.progress = progress;
        sw.seenAtMs = nowMs;
        sw.windowMs = winMs;
      }
      return sw;
    },
    recordPoolPct(poolPct, nowMs) {
      const cur = Math.max(0, Math.min(100, Number(poolPct) || 0));
      const fell = prevPct >= 0 ? Math.max(0, prevPct - cur) : 0;
      prevPct = cur;
      const ended = [];
      if (fell <= 0) return { fell: 0, ended, unownedByOther: false };

      if (
        fell >= STAND_IN_COSTLY_PCT &&
        lastOtherAtMs > 0 &&
        nowMs - lastOtherAtMs <= STAND_IN_OTHER_ABILITY_WINDOW_MS
      ) {
        return { fell, ended, unownedByOther: true, otherAction: lastOtherAction };
      }

      for (const [id, sw] of swings) {
        if (nowMs - sw.seenAtMs > 5000) {
          swings.delete(id);
          continue;
        }
        if (nowMs - sw.seenAtMs > sw.windowMs) continue;
        sw.cost += fell;
        if (fell >= STAND_IN_HEAVY_PCT) {
          evadedUntil.set(sw.key, nowMs + STAND_IN_EVADE_AGAIN_MS);
          ended.push({ key: sw.key, actionName: sw.actionName, why: 'heavy', cost: fell });
          continue;
        }
        if (sw.cost >= STAND_IN_COSTLY_PCT && !sw.costlyRecorded) {
          sw.costlyRecorded = true;
          const rec = records.get(sw.key);
          if (rec) {
            rec.strikes.push({ num: sw.num, cost: sw.cost });
            const recentStrikes = rec.strikes.filter((st) => sw.num - st.num < STAND_IN_STRIKE_SPAN);
            rec.strikes = recentStrikes;
            if (recentStrikes.length >= STAND_IN_STRIKES) {
              evadedUntil.set(sw.key, nowMs + STAND_IN_EVADE_AGAIN_MS);
              ended.push({
                key: sw.key,
                actionName: sw.actionName,
                why: 'strikes',
                costs: recentStrikes.map((st) => st.cost),
              });
            }
          }
        }
      }
      return { fell, ended, unownedByOther: false };
    },
  };
}
