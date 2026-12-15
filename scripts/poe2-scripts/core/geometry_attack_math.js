export const G2W = 250.0 / 23.0;
export const W2G = 23.0 / 250.0;

export const PLAYER_TARGETING_CELLS = 3;
export const PLAYER_BODY_SIZE_CELLS = 4;
export const PLAYER_TARGETING_WORLD = PLAYER_TARGETING_CELLS * G2W;
export const PLAYER_BODY_SIZE_WORLD = PLAYER_BODY_SIZE_CELLS * G2W;

export const POE2_AILMENT_CONSTANTS = Object.freeze({
  heavyStunDamageScale: 0.58,
  heavyStunDamageScalePlayer: 0.65,
  freezeDamageScale: 2.1,
  freezeDamageScalePlayer: 2.0,
  electrocuteDamageScale: 1.7,
  pinDamageScale: 4.2,
  heavyStunSeconds: 2,
  heavyStunSecondsPlayer: 3,
  lightStunSeconds: 0.5,
  freezeSeconds: 4,
  freezeSecondsPlayer: 2,
  electrocuteSeconds: 5,
  electrocuteSecondsPlayer: 2,
  pinSeconds: 3,
  pinSecondsPlayer: 2,
  shockChanceMult: 25,
  igniteChanceMult: 20,
  miscAilmentChanceMult: 25,
  baseShockMag: 20,
  chillEffectMult: 100,
  chillMaxEffect: 50,
  bleedingPctPerMin: 900,
  ignitePctPerMin: 1200,
  poisonPctPerMin: 1200,
  bleedingSeconds: 5,
  chillSeconds: 8,
  chillSecondsPlayer: 2,
  shockSeconds: 8,
  shockSecondsPlayer: 4,
  poisonSeconds: 2,
  igniteSeconds: 4,
  playerAilmentThresholdLifeFactor: 0.5,
  playerPoiseDecayDelaySec: 2,
  playerPoiseDecayPctPerSec: 50,
  monsterPoiseDecayDelaySec: 8,
  monsterPoiseDecayPctPerSec: 5,
});

export const STUN_PRIMED_PCT_BY_RARITY = Object.freeze([40, 50, 60, 70]);

export const BOSS_BASIC_ACTION_BIT29 = 0x20000000;
export const BOSS_BASIC_ACTION_HASH16 = Object.freeze({
  CHANGE_TO_STANCE_1: 5831,
  CHANGE_TO_STANCE_1_IMMEDIATE: 7768,
  CHANGE_TO_STANCE_2: 5828,
  CHANGE_TO_STANCE_2_IMMEDIATE: 25928,
  CHANGE_TO_STANCE_3: 5829,
  CHANGE_TO_STANCE_3_IMMEDIATE: 63286,
  CHANGE_TO_STANCE_4: 5826,
  CHANGE_TO_STANCE_4_IMMEDIATE: 2767,
  CHANGE_TO_STANCE_5: 5827,
  EMERGE: 16641,
  EMERGE_2: 9115,
  EMERGE_3: 9114,
  FOLLOW_PATH: 54564,
});

export const BOSS_PHASE_HP_THRESHOLDS = Object.freeze({
  geonor: Object.freeze([50, 33]),
  geonor_human: Object.freeze([33]),
  geonor_wolf: Object.freeze([50]),
  jamanra: Object.freeze([50, 25]),
  ketzuli: Object.freeze([66, 33]),
  doryani: Object.freeze([50]),
  xyclucian: Object.freeze([75, 50, 25]),
  arbiter: Object.freeze([55]),
  xesht: Object.freeze([60]),
  olroth: Object.freeze([50]),
  azmadi: Object.freeze([75, 60]),
  king_in_the_mists: Object.freeze([25]),
  trialmaster: Object.freeze([50]),
  zarokh: Object.freeze([60, 50, 30]),
  yama: Object.freeze([85, 75, 65]),
  mutant_bird: Object.freeze([80, 75, 50]),
  siren: Object.freeze([85, 70, 65, 35]),
  prisoner: Object.freeze([85, 50, 20]),
  twilight_overlord: Object.freeze([75, 65, 60, 40]),
  karui_captain: Object.freeze([95, 80, 50, 15]),
  blackjaw_lightning: Object.freeze([65, 50]),
  ezomyte_reaper: Object.freeze([90, 75]),
  frozen_one: Object.freeze([90, 75]),
  devourer_duo: Object.freeze([75, 30]),
});

export const ON_DEATH_EXPLODER_RULES = Object.freeze([
  Object.freeze({ rx: /BaronWerewolfSummon/i, skill: 'GSBaronWolfSummonDeathExplode', radiusG: 15, delayMs: 400 }),
  Object.freeze({ rx: /BloodCarrier/i, skill: 'LivingBloodBurstLarger', radiusG: 17, delayMs: 400 }),
  Object.freeze({ rx: /BloodCretin/i, skill: 'LivingBloodBurstSmall', radiusG: 17, delayMs: 400 }),
  Object.freeze({
    rx: /FungusZombie(?:Large|Medium)/i,
    skill: 'FungusZombieExplodeOnDeath',
    radiusG: 17,
    delayMs: 400,
  }),
  Object.freeze({
    rx: /BogCorpse(?:Defensive|Offensive)?Summon/i,
    skill: 'BogCorpseVolatileExplosion',
    radiusG: 15,
    delayMs: 400,
  }),
  Object.freeze({ rx: /MediumEtchedBeetleSummon/i, skill: 'GSVolatileScarabExplode', radiusG: 15, delayMs: 400 }),
  Object.freeze({
    rx: /CarnivorousPlantEaterTreeVolatile/i,
    skill: 'CarnivorousPlantEaterTreeVolatile',
    radiusG: 16,
    delayMs: 400,
  }),
  Object.freeze({
    rx: /PerennialKingCorpseFriend/i,
    skill: 'GSPerennialKingCorpseFriendExplode',
    radiusG: 10,
    delayMs: 400,
  }),
  Object.freeze({ rx: /UhtredVolatile/i, skill: 'UhtredVolatileSuicideExplosion', radiusG: 11, delayMs: 400 }),
  Object.freeze({ rx: /TitanBossWisp/i, skill: 'EGTitanBossWispExplode', radiusG: 14, delayMs: 400 }),
]);

export const LOCALEXILE2_BOSS_GEOMETRY_SPECS = Object.freeze([
  Object.freeze({ rx: /^GSBlackJawFireDonut$/i, shape: 4, radiusG: 17, innerG: 8, arcDeg: 360, tag: 'DONUT', sev: 2 }),
  Object.freeze({
    rx: /^ExecutionerGATriggered1$/i,
    shape: 4,
    radiusG: 22,
    innerG: 10,
    arcDeg: 360,
    tag: 'DONUT',
    sev: 2,
  }),
  Object.freeze({
    rx: /^ExecutionerGATriggered2$/i,
    shape: 4,
    radiusG: 28,
    innerG: 14,
    arcDeg: 360,
    tag: 'DONUT',
    sev: 2,
  }),
  Object.freeze({
    rx: /^ExecutionerGATriggered3$/i,
    shape: 4,
    radiusG: 36,
    innerG: 18,
    arcDeg: 360,
    tag: 'DONUT',
    sev: 2,
  }),
  Object.freeze({
    rx: /^GSCarrionCroneWaveDamageShape$/i,
    shape: 4,
    radiusG: 20,
    innerG: 9,
    arcDeg: 180,
    expandMs: 600,
    stepMs: 150,
    tag: 'RINGARC',
    sev: 2,
  }),
  Object.freeze({
    rx: /^GSIgnagdukFlamethrower$/i,
    shape: 4,
    radiusG: 110,
    innerG: 16,
    arcDeg: 70,
    tag: 'RINGARC',
    sev: 2,
  }),
  Object.freeze({
    rx: /^GAPerennialKingSwordSlamCascade/i,
    shape: 4,
    radiusG: 70,
    innerG: 20,
    arcDeg: 360,
    expandMs: 900,
    stepMs: 180,
    tag: 'DONUT',
    sev: 2,
  }),
  Object.freeze({
    rx: /^GSVaalStatueBossWallToBallLaserEG$/i,
    shape: 2,
    radiusG: 200,
    arcDeg: 40,
    tag: 'BEAM',
    sev: 2,
  }),
  Object.freeze({ rx: /^GSGiantSnakeBossFlameBreath$/i, shape: 2, radiusG: 100, arcDeg: 65, tag: 'CONE', sev: 2 }),
  Object.freeze({ rx: /^GAExecutionerReverseSlam/i, shape: 2, radiusG: 70, arcDeg: 120, tag: 'CONE', sev: 2 }),
  Object.freeze({ rx: /^BurdenedWretchSlam$/i, shape: 2, radiusG: 68, arcDeg: 85, tag: 'CONE', sev: 2 }),
  Object.freeze({ rx: /^GSChimeraWetlandsBossFrostBreath$/i, shape: 2, radiusG: 64, arcDeg: 70, tag: 'CONE', sev: 2 }),
  Object.freeze({ rx: /^GSChimeraWetlandsBossFireSpray$/i, shape: 2, radiusG: 50, arcDeg: 75, tag: 'CONE', sev: 2 }),
  Object.freeze({ rx: /^GABlackJawTripleSlam[12]$/i, shape: 2, radiusG: 60, arcDeg: 85, tag: 'CONE', sev: 2 }),
  Object.freeze({ rx: /^GABlackJawTripleSlam3$/i, shape: 2, radiusG: 70, arcDeg: 95, tag: 'CONE', sev: 2 }),
  Object.freeze({ rx: /^GSBlackJawFireBreath$/i, shape: 2, radiusG: 45, arcDeg: 75, tag: 'CONE', sev: 2 }),
  Object.freeze({ rx: /^GSWifeMonsterBoneCone$/i, shape: 2, radiusG: 55, arcDeg: 80, tag: 'CONE', sev: 2 }),
  Object.freeze({ rx: /^GAForsakenSonFireInfused/i, shape: 2, radiusG: 50, arcDeg: 110, tag: 'CONE', sev: 2 }),
  Object.freeze({ rx: /^GAForsakenSonDoubleSlam/i, shape: 2, radiusG: 40, arcDeg: 110, tag: 'CONE', sev: 2 }),
  Object.freeze({ rx: /^GSVaalStatueBossTriangleSlam/i, shape: 2, radiusG: 48, arcDeg: 75, tag: 'CONE', sev: 2 }),
  Object.freeze({ rx: /^BitterGuyBrutusSlam$/i, shape: 2, radiusG: 38, arcDeg: 60, tag: 'CONE', sev: 2 }),
  Object.freeze({ rx: /^BitterGuySwipe$/i, shape: 2, radiusG: 26, arcDeg: 120, tag: 'CONE', sev: 2 }),
  Object.freeze({ rx: /^GSVaalStatueBossComboLaser$/i, shape: 3, radiusG: 100, widthG: 16, tag: 'BEAM', sev: 2 }),
  Object.freeze({ rx: /^GAForsakenSonLacerate/i, shape: 3, radiusG: 100, widthG: 18, tag: 'BEAM', sev: 2 }),
  Object.freeze({ rx: /^GAViperNapuatziGuardsAttt?ack/i, shape: 3, radiusG: 60, widthG: 14, tag: 'BEAM', sev: 2 }),
  Object.freeze({ rx: /^GSVaalStatueBossRectangleCascades/i, shape: 3, radiusG: 30, widthG: 18, tag: 'BEAM', sev: 2 }),
  Object.freeze({ rx: /^GSBlackJawFireLacerate[LR]$/i, shape: 3, radiusG: 33, widthG: 14, tag: 'BEAM', sev: 2 }),
  Object.freeze({
    rx: /^TB(?:BeetleBossLaser|PerennialKingBall|CentipedeOrbOfStorms|RustKingBeam|VaalStatueBossBallLasers)/i,
    shape: 3,
    radiusG: 90,
    widthG: 14,
    tag: 'BEAM',
    sev: 2,
  }),
  Object.freeze({ rx: /^GSHusbandPurge$/i, shape: 1, radiusG: 225, tag: 'DETONATE', sev: 2 }),
  Object.freeze({ rx: /^GSEGGiantSnakeBossDetonateRunes$/i, shape: 1, radiusG: 150, tag: 'DETONATE', sev: 2 }),
  Object.freeze({ rx: /^GSWifeBossSlow$/i, shape: 1, radiusG: 40, tag: 'SLAM', sev: 1 }),
  Object.freeze({ rx: /^GSVaalStatueBossConcentratedBlast$/i, shape: 1, radiusG: 35, tag: 'DETONATE', sev: 2 }),
  Object.freeze({ rx: /^GAForsakenSonFireNova$/i, shape: 1, radiusG: 25, tag: 'DETONATE', sev: 2 }),
  Object.freeze({ rx: /^GSFungusBehemothRockSmash$/i, shape: 1, radiusG: 25, tag: 'SLAM', sev: 2 }),
  Object.freeze({ rx: /^GSSunWorshipperEnrageDashExplosion$/i, shape: 1, radiusG: 22, tag: 'DETONATE', sev: 2 }),
  Object.freeze({ rx: /^GraveyardSpookyGhostExplode$/i, shape: 1, radiusG: 22, tag: 'DETONATE', sev: 2 }),
  Object.freeze({ rx: /^GSBalbalaRuneExplode$/i, shape: 1, radiusG: 21, tag: 'DETONATE', sev: 2 }),
  Object.freeze({ rx: /^BalbalaHideAndSeekSlamImpact$/i, shape: 1, radiusG: 21, tag: 'SLAM', sev: 2 }),
  Object.freeze({ rx: /^GSRudjaGrenadeExplode$/i, shape: 1, radiusG: 18, tag: 'DETONATE', sev: 2 }),
  Object.freeze({ rx: /^GSPerennialKingCorruptionBallExplode$/i, shape: 1, radiusG: 18, tag: 'DETONATE', sev: 2 }),
  Object.freeze({ rx: /^GSBoneStorm$/i, shape: 1, radiusG: 18, tag: 'DETONATE', sev: 2 }),
  Object.freeze({ rx: /^MudBurrowerGoopExplode$/i, shape: 1, radiusG: 16, tag: 'DETONATE', sev: 2 }),
  Object.freeze({ rx: /^GSDredgeShamanBossDetonateDead/i, shape: 1, radiusG: 15, tag: 'DETONATE', sev: 2 }),
]);

function roundHalfUp(x) {
  return Math.floor(x + 0.5);
}

function roundAwayFromZero(x) {
  return x >= 0 ? Math.floor(x + 0.5) : Math.ceil(x - 0.5);
}

export function computeGeometryAreaFactor(baseAoePct = 0, aoeFinalPct = 0, activeRadiusFinalPct = 0) {
  const b = Number(baseAoePct) || 0;
  const f = Number(aoeFinalPct) || 0;
  const rf = Number(activeRadiusFinalPct) || 0;
  const totalAreaPct = roundAwayFromZero((100 + b) * Math.max(0, (100 + f) / 100) - 100);
  const totalRadiusPct = roundAwayFromZero(
    Math.trunc(Math.sqrt(100 * Math.max(0, 100 + totalAreaPct))) * Math.max(0, (100 + rf) / 100) - 100
  );
  return Math.max(0.1, (100 + totalRadiusPct) / 100);
}

export function inGeometrySector(dx, dy, dirX, dirY, arcRad) {
  if (!(arcRad > 0) || arcRad >= Math.PI * 2 - 1e-6) return true;
  if (dx * dx + dy * dy < 1e-8) return true;
  const half = arcRad * 0.5;
  const shift = Math.PI * 0.5 - half;
  const c = Math.cos(shift);
  const s = Math.sin(shift);
  const n1x = dirX * c - dirY * s;
  const n1y = dirX * s + dirY * c;
  const n2x = dirX * c + dirY * s;
  const n2y = -dirX * s + dirY * c;
  const d1 = dx * n1x + dy * n1y;
  const d2 = dx * n2x + dy * n2y;
  return arcRad <= Math.PI ? d1 >= 0 && d2 >= 0 : d1 >= 0 || d2 >= 0;
}

export function testGeometryCircle(dx, dy, radiusCells, targetT = PLAYER_TARGETING_CELLS, bandFrom = 0, bandTo = 1) {
  const rOuter = Math.floor(Math.max(0, radiusCells) * Math.min(1, Math.max(0, bandTo))) + targetT;
  const dSq = dx * dx + dy * dy;
  if (dSq > rOuter * rOuter) return false;
  if (bandFrom > 0) {
    const rInner = Math.max(Math.floor(Math.max(0, radiusCells) * bandFrom) - targetT, 0);
    if (dSq < rInner * rInner) return false;
  }
  return true;
}

export function testGeometrySector(
  dx,
  dy,
  dirX,
  dirY,
  radiusCells,
  arcRad,
  targetT = PLAYER_TARGETING_CELLS,
  widthCells = 0
) {
  const rBase = Math.floor(Math.max(0, radiusCells));
  let ox = dx;
  let oy = dy;
  let rPull = 0;
  const w = Number(widthCells) || 0;
  if (w > 0 && rBase > 0 && arcRad > 1e-4 && arcRad < Math.PI - 1e-4) {
    const side = rBase * Math.sin(arcRad * 0.5);
    if (side > 1) {
      const m = Math.min(w, side - 1);
      rPull = rBase / (1 - m / side) - rBase;
      ox = dx + dirX * rPull;
      oy = dy + dirY * rPull;
    }
  }
  const rEff = rBase + rPull + targetT;
  if (ox * ox + oy * oy > rEff * rEff) return false;
  return inGeometrySector(ox, oy, dirX, dirY, arcRad);
}

export function computeMonsterMeleeRangeCells(patternLenWorld, actorScale = 1, attackerSizeCells = 2) {
  const scaledCells = Math.max(0, Number(patternLenWorld) || 0) * Math.max(0.25, Number(actorScale) || 1) * W2G;
  const minFloor =
    Math.max(1, Math.trunc(Number(attackerSizeCells) || 0)) + (PLAYER_BODY_SIZE_CELLS - PLAYER_TARGETING_CELLS + 2);
  return Math.max(scaledCells, minFloor);
}

export function computeProjectileMaxRangeCells(speedCellsPerSec, opts = null) {
  const overrideRange = Number(opts?.maxRangeOverride) || 0;
  if (overrideRange > 0) return overrideRange;
  const durMs = Number(opts?.maxDurationOverrideMs) || 0;
  const spd = Math.max(1, Number(speedCellsPerSec) || 60);
  if (durMs > 0) return (durMs / 1000) * spd;
  const rangePct = Number(opts?.attackRangePct) || 0;
  return Math.max(10, (1 + rangePct / 100) * 150);
}

export function testGeometryRectangleSAT(
  dx,
  dy,
  dirX,
  dirY,
  lengthCells,
  widthCells,
  targetT = PLAYER_TARGETING_CELLS
) {
  const L = Math.floor(Math.max(0, lengthCells));
  const hw = Math.floor(Math.max(0, widthCells)) * 0.5;
  if (L <= 0 || hw <= 0) return false;
  const ux = dirX;
  const uy = dirY;
  const vx = -uy;
  const vy = ux;

  const cx = ux * L * 0.5;
  const cy = uy * L * 0.5;
  const rx = dx - cx;
  const ry = dy - cy;
  const hl = L * 0.5;

  const projU = Math.abs(rx * ux + ry * uy);
  const extU = hl + targetT * (Math.abs(ux) + Math.abs(uy));
  if (projU > extU) return false;

  const projV = Math.abs(rx * vx + ry * vy);
  const extV = hw + targetT * (Math.abs(vx) + Math.abs(vy));
  if (projV > extV) return false;

  const extX = Math.abs(ux) * hl + Math.abs(vx) * hw + targetT;
  if (Math.abs(rx) > extX) return false;

  const extY = Math.abs(uy) * hl + Math.abs(vy) * hw + targetT;
  if (Math.abs(ry) > extY) return false;

  return true;
}

export function testGeometryRingSector(
  dx,
  dy,
  dirX,
  dirY,
  innerCells,
  outerCells,
  arcRad = Math.PI * 2,
  targetT = PLAYER_TARGETING_CELLS,
  bandFrom = 0,
  bandTo = 1,
  angular = false
) {
  const inner = Math.max(0, innerCells);
  const outer = Math.max(inner, outerCells);
  const from = Math.max(0, Math.min(1, bandFrom));
  const to = Math.max(from, Math.min(1, bandTo));
  const dSq = dx * dx + dy * dy;
  if (angular) {
    const rOut = Math.floor(outer) + targetT;
    const rIn = Math.max(Math.floor(inner) - targetT, 0);
    if (dSq > rOut * rOut || dSq < rIn * rIn) return false;
    const full = !(arcRad > 0) || arcRad >= Math.PI * 2 - 1e-6;
    const baseArc = full ? Math.PI * 2 : arcRad;
    const turn = (from + to - 1) * baseArc * 0.5;
    const width = (to - from) * baseArc;
    const c = Math.cos(turn);
    const s = Math.sin(turn);
    const tDirX = dirX * c - dirY * s;
    const tDirY = dirX * s + dirY * c;
    return inGeometrySector(dx, dy, tDirX, tDirY, width);
  }
  const a = inner + (outer - inner) * from;
  const z = inner + (outer - inner) * to;
  const rOut = Math.floor(z) + targetT;
  const rIn = Math.max(Math.floor(a) - targetT, 0);
  if (dSq > rOut * rOut || dSq < rIn * rIn) return false;
  return inGeometrySector(dx, dy, dirX, dirY, arcRad);
}

export function computeGeometrySweepBands(
  expandMs,
  stepMs,
  lengthCells = 0,
  expandIsSpeed = false,
  followsSpeed = false,
  actionSpeed = 1,
  sweep = 1,
  shape = 0
) {
  let expandSec = expandIsSpeed
    ? expandMs > 0
      ? Math.max(0, lengthCells) / expandMs
      : 0
    : Math.max(0, expandMs) / 1000;
  if (followsSpeed && actionSpeed > 0) expandSec /= actionSpeed;
  if (!(stepMs > 0) || !(expandSec > 0) || (shape === 3 && (sweep === 3 || sweep === 4))) {
    return [{ atSec: 0, from: 0, to: 1, angular: false }];
  }
  const stepSec = stepMs / 1000;
  const reverse = sweep === 2 || sweep === 4;
  const angular = sweep === 3 || sweep === 4;
  const out = [];
  for (let k = 1; (k - 1) * stepSec < expandSec - 1e-9 && k <= 64; k++) {
    const rawFrom = ((k - 1) * stepSec) / expandSec;
    const rawTo = Math.min(1, (k * stepSec) / expandSec);
    const from = reverse ? 1 - rawTo : rawFrom;
    const to = reverse ? 1 - rawFrom : rawTo;
    out.push({ atSec: rawTo * expandSec, from, to, angular });
  }
  return out;
}

export function computeProjectileTouchRadiusWorld(projRadiusWorld = 0, extraMarginWorld = 14) {
  const pr = Number.isFinite(Number(projRadiusWorld)) && Number(projRadiusWorld) > 0 ? Number(projRadiusWorld) : 30;
  const margin = Number.isFinite(Number(extraMarginWorld)) ? Math.max(0, Number(extraMarginWorld)) : 14;
  return pr + PLAYER_BODY_SIZE_WORLD + margin;
}

export function computeProjectileFanDirections(dirX, dirY, count, distCells = 40, opts = null) {
  const n = Math.max(1, Math.min(32, Math.trunc(Number(count) || 1)));
  const mag = Math.hypot(dirX, dirY);
  const ux = mag > 1e-6 ? dirX / mag : 1;
  const uy = mag > 1e-6 ? dirY / mag : 0;
  if (n === 1) return [{ dx: ux, dy: uy, angleOffsetRad: 0 }];

  const spreadPct = Number(opts?.spreadPct) || 0;
  const spreadOverride = Number(opts?.spreadOverride) || 0;
  const fixedDeg = Number(opts?.fixedDeg) || 0;
  const minSpreadDeg = Number(opts?.minSpreadDeg) || 0;
  const removeDefaultSpread = opts?.removeDefaultSpread === true;
  const deg = Math.PI / 180;

  let step = 0;
  if (!removeDefaultSpread) {
    if (fixedDeg > 0) {
      step = (fixedDeg * deg) / (n - 1);
    } else {
      const m = Math.max(0, (100 + spreadPct) / 100);
      const cap = Math.min(Math.PI * 2, m * (120 * deg)) / (n - 1);
      const a = spreadOverride > 0 ? spreadOverride : 60;
      const distWorld = Math.max(1, (Number(distCells) || 40) * G2W);
      const rawStep = Math.atan((a * m) / distWorld);
      const minStep = Math.min(minSpreadDeg * deg, cap);
      step = Math.max(minStep, Math.min(cap, rawStep));
    }
  }

  const out = new Array(n);
  const mid = (n - 1) * 0.5;
  for (let k = 0; k < n; k++) {
    const off = (k - mid) * step;
    const c = Math.cos(off);
    const s = Math.sin(off);
    out[k] = { dx: ux * c - uy * s, dy: ux * s + uy * c, angleOffsetRad: off };
  }
  return out;
}

export function predictBossDashDestination(fromGx, fromGy, targetGx, targetGy, opts = null) {
  const fx = Number(fromGx) || 0;
  const fy = Number(fromGy) || 0;
  const tx = Number(targetGx) || fx;
  const ty = Number(targetGy) || fy;
  const vx = tx - fx;
  const vy = ty - fy;
  const len = Math.hypot(vx, vy);
  if (len < 1e-4) return { x: fx, y: fy, distCells: 0 };

  const minDist = Math.max(0, Number(opts?.minDist) || 0);
  const maxTravel = Math.max(0, Number(opts?.maxTravel) || 0);
  const extra = Number(opts?.extraDist) || 0;
  let d = Math.max(len, minDist);
  if (maxTravel > 0) d = Math.min(d, maxTravel);
  const finalDist = extra > 0 || d > -extra ? d + extra : len;
  const ux = vx / len;
  const uy = vy / len;
  let endX = fx + roundHalfUp(ux * finalDist);
  let endY = fy + roundHalfUp(uy * finalDist);

  const isWalkableFn = typeof opts?.isWalkableFn === 'function' ? opts.isWalkableFn : null;
  if (isWalkableFn && isWalkableFn(Math.floor(fx), Math.floor(fy))) {
    let lastX = Math.floor(fx);
    let lastY = Math.floor(fy);
    const steps = Math.max(1, Math.ceil(finalDist * 2));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const cx = Math.floor(fx + (endX - fx) * t + 0.5);
      const cy = Math.floor(fy + (endY - fy) * t + 0.5);
      if (cx === lastX && cy === lastY) continue;
      if (!isWalkableFn(cx, cy)) {
        endX = lastX;
        endY = lastY;
        break;
      }
      lastX = cx;
      lastY = cy;
    }
  }
  return { x: endX, y: endY, distCells: Math.hypot(endX - fx, endY - fy) };
}

export function predictShieldChargeSegment(fromGx, fromGy, targetGx, targetGy, extraDistCells = 25) {
  const dx = targetGx - fromGx;
  const dy = targetGy - fromGy;
  const len = Math.hypot(dx, dy);
  if (len < 1e-4) return null;
  const ux = dx / len;
  const uy = dy / len;
  const totalLen = len + Math.max(0, Number(extraDistCells) || 0);
  return {
    startX: fromGx,
    startY: fromGy,
    endX: fromGx + ux * totalLen,
    endY: fromGy + uy * totalLen,
    dirX: ux,
    dirY: uy,
    lengthCells: totalLen,
  };
}

const _exploderRuleMemo = new Map();

export function matchOnDeathExploderRule(entity) {
  if (!entity || typeof entity !== 'object') return null;
  const bp = entity.baseEntityPath || '';
  const p = entity.path || '';
  const n = entity.name || '';
  if (!bp && (!p || p === n) && typeof n === 'string') {
    const r = typeof entity.renderName === 'string' ? entity.renderName : '';
    let inner = _exploderRuleMemo.get(n);
    if (inner === undefined) {
      if (_exploderRuleMemo.size >= 4096) _exploderRuleMemo.clear();
      inner = new Map();
      _exploderRuleMemo.set(n, inner);
    }
    let hit = inner.get(r);
    if (hit === undefined) {
      hit = _matchOnDeathExploderRuleUncached(entity);
      if (inner.size >= 64) inner.clear();
      inner.set(r, hit);
    }
    return hit;
  }
  return _matchOnDeathExploderRuleUncached(entity);
}

function _matchOnDeathExploderRuleUncached(entity) {
  const hay = `${entity.baseEntityPath || ''} ${entity.path || ''} ${entity.name || ''} ${entity.renderName || ''}`;
  if (!hay.trim()) return null;
  for (let i = 0; i < ON_DEATH_EXPLODER_RULES.length; i++) {
    if (ON_DEATH_EXPLODER_RULES[i].rx.test(hay)) return ON_DEATH_EXPLODER_RULES[i];
  }
  return null;
}

export function matchBossGeometrySpec(skillName) {
  if (!skillName) return null;
  const s = String(skillName).trim();
  if (!s) return null;
  for (let i = 0; i < LOCALEXILE2_BOSS_GEOMETRY_SPECS.length; i++) {
    if (LOCALEXILE2_BOSS_GEOMETRY_SPECS[i].rx.test(s)) return LOCALEXILE2_BOSS_GEOMETRY_SPECS[i];
  }
  return null;
}

export function classifyBossBasicActionId(skillId) {
  const num = Number(skillId);
  if (!Number.isFinite(num) || num <= 0) return '';
  const u32 = num >>> 0;
  if (u32 > 0xffff && (u32 & BOSS_BASIC_ACTION_BIT29) === 0) return '';
  const hash16 = u32 & 0xffff;
  if (
    hash16 === BOSS_BASIC_ACTION_HASH16.CHANGE_TO_STANCE_1 ||
    hash16 === BOSS_BASIC_ACTION_HASH16.CHANGE_TO_STANCE_1_IMMEDIATE
  ) {
    return 'stance_1';
  }
  if (
    hash16 === BOSS_BASIC_ACTION_HASH16.CHANGE_TO_STANCE_2 ||
    hash16 === BOSS_BASIC_ACTION_HASH16.CHANGE_TO_STANCE_2_IMMEDIATE
  ) {
    return 'stance_2';
  }
  if (
    hash16 === BOSS_BASIC_ACTION_HASH16.CHANGE_TO_STANCE_3 ||
    hash16 === BOSS_BASIC_ACTION_HASH16.CHANGE_TO_STANCE_3_IMMEDIATE
  ) {
    return 'stance_3';
  }
  if (
    hash16 === BOSS_BASIC_ACTION_HASH16.CHANGE_TO_STANCE_4 ||
    hash16 === BOSS_BASIC_ACTION_HASH16.CHANGE_TO_STANCE_4_IMMEDIATE
  ) {
    return 'stance_4';
  }
  if (hash16 === BOSS_BASIC_ACTION_HASH16.CHANGE_TO_STANCE_5) return 'stance_5';
  if (
    hash16 === BOSS_BASIC_ACTION_HASH16.EMERGE ||
    hash16 === BOSS_BASIC_ACTION_HASH16.EMERGE_2 ||
    hash16 === BOSS_BASIC_ACTION_HASH16.EMERGE_3
  ) {
    return 'emerge';
  }
  if (hash16 === BOSS_BASIC_ACTION_HASH16.FOLLOW_PATH) return 'follow_path';
  return '';
}

export function decodeHitBuildupByte(byteVal) {
  const b = Number(byteVal) & 0xff;
  if (b === 0) return 0;
  if (b === 0xff) return Infinity;
  const e = b >> 5;
  const m = b & 0x1f;
  return e === 0 ? m / 2048 : (1 + m / 32) * Math.pow(2, e - 7);
}

export function getStunPrimedThresholdPct(rarity = 3) {
  const r = Math.max(0, Math.min(3, Math.trunc(Number(rarity) || 0)));
  return STUN_PRIMED_PCT_BY_RARITY[r];
}

export function computeArmourMitigation(armour, rawPhysDmg, isPlayer = true) {
  const a = Math.max(0, Number(armour) || 0);
  const d = Math.max(0, Number(rawPhysDmg) || 0);
  if (a <= 0 || d <= 0) return 0;
  const cap = isPlayer ? 0.9 : 0.75;
  return Math.min(cap, a / (a + 10 * d));
}

export function computeEvasionHitChance(accuracy, evasion) {
  const acc = Math.max(1, Number(accuracy) || 1);
  const eva = Math.max(0, Number(evasion) || 0);
  const raw = (1.25 * acc) / (acc + 0.3 * eva);
  return Math.max(0.05, Math.min(1.0, raw));
}

export function computeEsRechargeDelaySec(fasterStartPct = 0) {
  const f = Number(fasterStartPct) || 0;
  return 4.0 / Math.max(0.01, 1 + f / 100);
}
