import { POE2Cache } from '../poe2_cache.js';
import { onSessionReset } from './unified_menu_host.js';

const OCTILE_CARD = 12;
const OCTILE_DIAG = 17;
const OCTILE_DIAG_DIFF = OCTILE_DIAG - OCTILE_CARD;
const OCTILE_EUCLID_LB_DIV = 13;
const DIAL_BUCKETS = OCTILE_DIAG + 1;
const DIST_INF = 0xffffffff;
const DEFAULT_LANDMARK_BUDGET_MS = 8;
const ASTAR_MAX_EXPAND = 16000;

const DIR_DX = new Int8Array([1, -1, 0, 0, 1, 1, -1, -1]);
const DIR_DY = new Int8Array([0, 0, 1, -1, 1, -1, 1, -1]);
const DIR_COST = new Uint8Array([
  OCTILE_CARD,
  OCTILE_CARD,
  OCTILE_CARD,
  OCTILE_CARD,
  OCTILE_DIAG,
  OCTILE_DIAG,
  OCTILE_DIAG,
  OCTILE_DIAG,
]);

export const EXPEDITION_CONSTANTS = Object.freeze({
  GRID_TO_WORLD: 250 / 23,
  MAP_BASE_RADIUS: 28,
  MAP_BASE_RANGE: 90,
  LOGBOOK_BASE_RADIUS: 34,
  LOGBOOK_BASE_RANGE: 108,
  MAX_REACH: 260,
  DETONATOR_BOX_MIN_X: -11.5,
  DETONATOR_BOX_MIN_Y: -8.5,
  DETONATOR_BOX_MAX_X: 10.5,
  DETONATOR_BOX_MAX_Y: 23.5,
  OIL_WELL_RADIUS: 140,
  CHAIN_BARREL_RADIUS: 75,
  KARUI_GATE_DEDUP_GRID: 100,
  LIGHTHOUSE_MIN_COUNT: 3,
  LANDMARK_SCALE: OCTILE_CARD,
  LANDMARK_LB_SCALE: OCTILE_EUCLID_LB_DIV,
  LANDMARK_ROUNDING: 0.25,
});

export const CHAIN_EXPLOSIVE_RULES = Object.freeze([
  Object.freeze({ rx: /Logbook_Basin\/Objects\/OilWell/i, radius: 140, grantsRadiusBonus: true, kind: 'oil_well' }),
  Object.freeze({ rx: /FaridunExplosive/i, radius: 75, grantsRadiusBonus: false, kind: 'faridun_explosive' }),
  Object.freeze({ rx: /ExplodingFill_BoomBarrel/i, radius: 75, grantsRadiusBonus: false, kind: 'boom_barrel' }),
]);

export const EXPEDITION_DOWNSIDE_MODS = Object.freeze({
  ExpeditionRelicDownsideImmunePhysicalDamage: Object.freeze({ tag: 'immune_phys', severity: 'fatal' }),
  ExpeditionRelicDownsideImmuneFireDamage: Object.freeze({ tag: 'immune_fire', severity: 'fatal' }),
  ExpeditionRelicDownsideImmuneColdDamage: Object.freeze({ tag: 'immune_cold', severity: 'fatal' }),
  ExpeditionRelicDownsideImmuneLightningDamage: Object.freeze({ tag: 'immune_lightning', severity: 'fatal' }),
  ExpeditionRelicDownsideImmuneChaosDamage: Object.freeze({ tag: 'immune_chaos', severity: 'fatal' }),
  ExpeditionRelicDownsideCannotBeCrit: Object.freeze({ tag: 'no_crit', severity: 'high' }),
  ExpeditionRelicDownsideImmuneElementalAilments: Object.freeze({ tag: 'immune_ailments', severity: 'high' }),
  ExpeditionRelicDownsideIgnoreArmour: Object.freeze({ tag: 'ignore_armour', severity: 'medium' }),
  ExpeditionRelicDownsideHitsCannotBeEvaded: Object.freeze({ tag: 'cannot_evade', severity: 'high' }),
  ExpeditionRelicDownsideCannotBeLeechedFrom: Object.freeze({ tag: 'no_leech', severity: 'high' }),
  ExpeditionRelicDownsideGrantNoFlaskCharges: Object.freeze({ tag: 'no_flasks', severity: 'medium' }),
  ExpeditionRelicDownsideElitesPetrifyOnHit: Object.freeze({ tag: 'petrify', severity: 'high' }),
  ExpeditionRelicDownsideImmuneToCurses: Object.freeze({ tag: 'immune_curses', severity: 'medium' }),
  ExpeditionRelicDownsideCullingStrikeTwentyPercent: Object.freeze({ tag: 'cull_20', severity: 'fatal' }),
  ExpeditionRelicDownsideAttackBlockSpellBlockMaxBlockChance: Object.freeze({ tag: 'block', severity: 'medium' }),
  ExpeditionRelicDownsideResistancesAndMaxResistances: Object.freeze({ tag: 'max_res', severity: 'medium' }),
  ExpeditionRelicDownsideElitesRegenerateLifeEveryFourSeconds: Object.freeze({ tag: 'elite_regen', severity: 'high' }),
  ExpeditionRelicDownsideRegenerateLifeEveryFourSeconds: Object.freeze({ tag: 'regen', severity: 'medium' }),
  ExpeditionRelicDownsideAlwaysCrit: Object.freeze({ tag: 'always_crit', severity: 'high' }),
  ExpeditionRelicDownsideCriticalAgainstFullLife: Object.freeze({ tag: 'crit_full_life', severity: 'medium' }),
  ExpeditionRelicDownsideReducedDamageTaken: Object.freeze({ tag: 'reduced_dmg_taken', severity: 'medium' }),
  ExpeditionRelicDownsideArmourBreak: Object.freeze({ tag: 'armour_break', severity: 'medium' }),
  ExpeditionRelicDownsideAvoidDamage: Object.freeze({ tag: 'avoid_dmg', severity: 'medium' }),
  ExpeditionRelicDownsideElitesRandomCurseOnHit: Object.freeze({ tag: 'random_curse', severity: 'medium' }),
  ExpeditionRelicDownsideDamageAttackCastMovementSpeedLowLife: Object.freeze({
    tag: 'low_life_enrage',
    severity: 'medium',
  }),
  ExpeditionRelicDownsideFirePenetration: Object.freeze({ tag: 'pen_fire', severity: 'medium' }),
  ExpeditionRelicDownsideColdPenetration: Object.freeze({ tag: 'pen_cold', severity: 'medium' }),
  ExpeditionRelicDownsideLightningPenetration: Object.freeze({ tag: 'pen_lightning', severity: 'medium' }),
  ExpeditionRelicDownsideChaosPenetration: Object.freeze({ tag: 'pen_chaos', severity: 'high' }),
  ExpeditionRelicDownsideDamageAsChaos: Object.freeze({ tag: 'extra_chaos', severity: 'high' }),
  ExpeditionRelicDownsideDamageAddedAsChaos: Object.freeze({ tag: 'added_chaos', severity: 'high' }),
  ExpeditionRelicDownsideElementalAilmentChance: Object.freeze({ tag: 'ailment_chance', severity: 'medium' }),
  ExpeditionRelicDownsideIncreasedSpeed: Object.freeze({ tag: 'speed', severity: 'medium' }),
  ExpeditionRelicDownsideBleedOnHitBleedDuration: Object.freeze({ tag: 'bleed', severity: 'medium' }),
  ExpeditionRelicDownsideAllDamagePoisonsPoisonDuration: Object.freeze({ tag: 'poison', severity: 'medium' }),
  ExpeditionCorruptedItemsElite: Object.freeze({ tag: 'corrupted_items', severity: 'low' }),
});

export const EXPEDITION_EXTRA_DOWNSIDE_MODS = Object.freeze({
  ExpeditionRelicDownsideDamageAsFire: Object.freeze({ tag: 'extra_fire', severity: 'medium' }),
  ExpeditionRelicDownsideDamageAsCold: Object.freeze({ tag: 'extra_cold', severity: 'medium' }),
  ExpeditionRelicDownsideDamageAsLightning: Object.freeze({ tag: 'extra_lightning', severity: 'medium' }),
  ExpeditionRelicDownsideIncreasedDamage: Object.freeze({ tag: 'inc_damage', severity: 'medium' }),
  ExpeditionRelicDownsideIncreasedLife: Object.freeze({ tag: 'inc_life', severity: 'low' }),
  ExpeditionRelicModifierStatusAilmentThreshold: Object.freeze({ tag: 'ailment_threshold', severity: 'low' }),
  ExpeditionRelicModifierBeastSkin: Object.freeze({ tag: 'beast_skin', severity: 'medium' }),
});

export const EXPEDITION_UPSIDE_MODS = Object.freeze({
  ExpeditionRelicUpsideElitesDuplicated: Object.freeze({ tag: 'doubled_runic', weight: 30 }),
  ExpeditionRelicUpsideExpeditionLogbookQuantityMonster: Object.freeze({ tag: 'logbook_qty', weight: 28 }),
  ExpeditionRelicUpsidePackSize: Object.freeze({ tag: 'pack_size', weight: 22 }),
  ExpeditionRelicUpsideItemQuantityMonster: Object.freeze({ tag: 'monster_qty', weight: 20 }),
  ExpeditionRelicUpsideItemQuantityChest: Object.freeze({ tag: 'chest_qty', weight: 16 }),
  ExpeditionRelicUpsideItemRarityMonster: Object.freeze({ tag: 'monster_rarity', weight: 14 }),
  ExpeditionRelicUpsideItemRarityMonsterEzomyte: Object.freeze({ tag: 'ezomyte_rarity', weight: 15 }),
  ExpeditionRelicUpsideItemRarityChest: Object.freeze({ tag: 'chest_rarity', weight: 12 }),
  ExpeditionRelicUpsideIncreasedArtifactsMonster: Object.freeze({ tag: 'monster_artifacts', weight: 20 }),
  ExpeditionRelicUpsideIncreasedArtifactsChest: Object.freeze({ tag: 'chest_artifacts', weight: 16 }),
  ExpeditionRelicUpsideRareMonsterChance: Object.freeze({ tag: 'rare_monsters', weight: 16 }),
  ExpeditionRelicUpsideMagicMonsterChance: Object.freeze({ tag: 'magic_monsters', weight: 10 }),
  ExpeditionRelicUpsideMagicRareMonsterChanceGoblin: Object.freeze({ tag: 'goblin_rares', weight: 14 }),
  ExpeditionRelicUpsideExperience: Object.freeze({ tag: 'xp', weight: 10 }),
  ExpeditionRelicUpsideExperienceKarui: Object.freeze({ tag: 'karui_xp', weight: 10 }),
  ExpeditionRelicUpsideCorruptedDropChanceVaal: Object.freeze({ tag: 'vaal_corrupted', weight: 8 }),
  ExpeditionRelicUpsideMissingLife: Object.freeze({ tag: 'missing_life', weight: 12 }),
  ExpeditionRelicUpsidePreventArmourDrops: Object.freeze({ tag: 'no_armour_drops', weight: 6 }),
  ExpeditionRelicUpsidePreventJewelleryDrops: Object.freeze({ tag: 'no_jewellery_drops', weight: 4 }),
  ExpeditionRelicUpsidePreventWeaponDrops: Object.freeze({ tag: 'no_weapon_drops', weight: 6 }),
  ExpeditionRelicUpsideSpecialAzmeriWisp: Object.freeze({ tag: 'azmeri_wisp', weight: 18 }),
  ExpeditionRelicUpsideSpecialDevourerTail: Object.freeze({ tag: 'devourer_tail', weight: 14 }),
  ExpeditionRelicUpsideSpecialGoblinTotem: Object.freeze({ tag: 'goblin_totem', weight: 14 }),
  ExpeditionRelicUpsideSpecialKaruiTotem: Object.freeze({ tag: 'karui_totem', weight: 14 }),
  ExpeditionRelicUpsideSpecialRunicHenge: Object.freeze({ tag: 'runic_henge', weight: 20 }),
  ExpeditionRelicUpsideSpecialSulphite: Object.freeze({ tag: 'sulphite', weight: 12 }),
});

function nowMs() {
  const raw = POE2Cache && typeof POE2Cache.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() : null;
  if (raw && typeof raw.nowMicros === 'function') {
    try {
      const us = raw.nowMicros();
      if (Number.isFinite(us)) return us / 1000;
    } catch (_) {}
  }
  return Date.now();
}

export function computeExpeditionGeometry({ isLogbook = false, radiusPct = 0, reachPct = 0 } = {}) {
  const baseRadius = isLogbook ? EXPEDITION_CONSTANTS.LOGBOOK_BASE_RADIUS : EXPEDITION_CONSTANTS.MAP_BASE_RADIUS;
  const baseRange = isLogbook ? EXPEDITION_CONSTANTS.LOGBOOK_BASE_RANGE : EXPEDITION_CONSTANTS.MAP_BASE_RANGE;
  const rPct = Number.isFinite(Number(radiusPct)) ? Number(radiusPct) : 0;
  const wPct = Number.isFinite(Number(reachPct)) ? Number(reachPct) : 0;
  const radius = Math.max(8, Math.floor((baseRadius * (100 + rPct)) / 100));
  const range = Math.max(20, Math.floor((baseRange * (100 + wPct)) / 100));
  return { isLogbook: Boolean(isLogbook), baseRadius, baseRange, radius, range };
}

export function oilWellEffectiveRadius(baseRadius, scaledRadius, wellsTriggered = 0) {
  const b = Number.isFinite(Number(baseRadius)) && Number(baseRadius) > 0 ? Number(baseRadius) : 0;
  const s = Number.isFinite(Number(scaledRadius)) && Number(scaledRadius) > 0 ? Number(scaledRadius) : b;
  const w = Number.isFinite(Number(wellsTriggered)) ? Math.max(0, Number(wellsTriggered)) : 0;
  if (w <= 0) return s;
  return Math.sqrt(s * s + 0.6 * w * b * b);
}

export function isInsideDetonatorExclusion(gx, gy, detX, detY, detYaw = 0) {
  if (!Number.isFinite(gx) || !Number.isFinite(gy) || !Number.isFinite(detX) || !Number.isFinite(detY)) {
    return false;
  }
  const dx = gx - detX;
  const dy = gy - detY;
  const yaw = Number(detYaw);
  const angle = Number.isFinite(yaw) ? -yaw : 0;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const lx = dx * c - dy * s;
  const ly = dx * s + dy * c;
  return (
    lx >= EXPEDITION_CONSTANTS.DETONATOR_BOX_MIN_X &&
    lx <= EXPEDITION_CONSTANTS.DETONATOR_BOX_MAX_X &&
    ly >= EXPEDITION_CONSTANTS.DETONATOR_BOX_MIN_Y &&
    ly <= EXPEDITION_CONSTANTS.DETONATOR_BOX_MAX_Y
  );
}

export function matchChainExplosive(metadataPath) {
  const path = String(metadataPath || '');
  if (!path) return null;
  for (let i = 0; i < CHAIN_EXPLOSIVE_RULES.length; i++) {
    if (CHAIN_EXPLOSIVE_RULES[i].rx.test(path)) return CHAIN_EXPLOSIVE_RULES[i];
  }
  return null;
}

function lookupModKey(table, rawKey) {
  if (Object.prototype.hasOwnProperty.call(table, rawKey)) {
    return { key: rawKey, entry: table[rawKey] };
  }
  const stripped = rawKey.replace(/_?\d+$/, '');
  if (stripped && stripped !== rawKey && Object.prototype.hasOwnProperty.call(table, stripped)) {
    return { key: stripped, entry: table[stripped] };
  }
  return null;
}

export function classifyExpeditionRelicMods(modKeys = [], vetoTags = null) {
  const vetoSet = vetoTags instanceof Set ? vetoTags : new Set(Array.isArray(vetoTags) ? vetoTags : ['cull_20']);
  const matchedKeys = [];
  const upsideKeys = [];
  let veto = false;
  let riskScore = 0;
  let upsideScore = 0;
  let isDoubledMonsters = false;

  const list = Array.isArray(modKeys) ? modKeys : [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    const rawKey = String(typeof item === 'string' ? item : item?.name || item?.id || '').trim();
    if (!rawKey) continue;

    const up = lookupModKey(EXPEDITION_UPSIDE_MODS, rawKey);
    if (up) {
      if (up.key === 'ExpeditionRelicUpsideElitesDuplicated') {
        isDoubledMonsters = true;
      }
      upsideKeys.push(rawKey);
      upsideScore += up.entry.weight;
      continue;
    }

    const down = lookupModKey(EXPEDITION_DOWNSIDE_MODS, rawKey) || lookupModKey(EXPEDITION_EXTRA_DOWNSIDE_MODS, rawKey);
    if (!down) continue;
    const entry = down.entry;
    matchedKeys.push(rawKey);
    if (vetoSet.has(entry.tag) || vetoSet.has(rawKey) || vetoSet.has(down.key)) {
      veto = true;
    }
    if (entry.severity === 'fatal') riskScore += 100;
    else if (entry.severity === 'high') riskScore += 35;
    else if (entry.severity === 'medium') riskScore += 12;
    else riskScore += 3;
  }

  return { veto, riskScore, matchedKeys, isDoubledMonsters, upsideScore, upsideKeys };
}

export class ExpeditionGeodesicModel {
  constructor(detX, detY, maxReach, isOpenFn, opts = {}) {
    const reach = Math.max(16, Math.min(EXPEDITION_CONSTANTS.MAX_REACH, Math.ceil(Number(maxReach) || 120)));
    this.reach = reach;
    this.detX = Number.isFinite(detX) ? Math.round(detX) : 0;
    this.detY = Number.isFinite(detY) ? Math.round(detY) : 0;
    this.minX = this.detX - reach;
    this.minY = this.detY - reach;
    this.width = reach * 2 + 1;
    this.height = reach * 2 + 1;
    this.size = this.width * this.height;
    this._fine = new Uint32Array((this.size + 31) >>> 5);
    this._landmarks = [];
    this._seedIdx = -1;
    this.reachableCount = 0;
    const o = opts && typeof opts === 'object' ? opts : {};
    this._maxLandmarks = Math.max(2, Math.min(8, Number(o.landmarks) || 4));
    this._landmarkBudgetMs = Number.isFinite(Number(o.landmarkBudgetMs))
      ? Math.max(0, Number(o.landmarkBudgetMs))
      : DEFAULT_LANDMARK_BUDGET_MS;

    this._minDistToLandmarks = null;
    this._nextLandmarkSeed = -1;
    this._dialPrev = null;
    this._dialNext = null;
    this._dialHead = new Int32Array(DIAL_BUCKETS);

    this._asGen = 0;
    this._asSeen = null;
    this._asClosed = null;
    this._asG = null;
    this._asHeapN = null;
    this._asHeapF = null;
    this._asHeapLen = 0;

    if (Number.isFinite(detX) && Number.isFinite(detY) && typeof isOpenFn === 'function') {
      const fogCache = o.fogCache && typeof o.fogCache.isWalkable === 'function' ? o.fogCache : null;
      const probeFn = fogCache ? (gx, gy) => fogCache.isWalkable(gx, gy, this.detX, this.detY, isOpenFn) : isOpenFn;
      this._buildReachableBitboard(probeFn);
      if (this.reachableCount > 0) {
        this._nextLandmarkSeed = this._seedIdx;
        if (!o.lazyLandmarks) {
          this.buildMoreLandmarks(this._landmarkBudgetMs);
        }
      }
    }
  }

  get landmarksComplete() {
    return this._nextLandmarkSeed < 0 || this._landmarks.length >= this._maxLandmarks;
  }

  _inBounds(lx, ly) {
    return lx >= 0 && ly >= 0 && lx < this.width && ly < this.height;
  }

  _getBit(idx) {
    return ((this._fine[idx >>> 5] >>> (idx & 31)) & 1) !== 0;
  }

  _setBit(idx) {
    this._fine[idx >>> 5] |= 1 << (idx & 31);
  }

  isInComponent(gx, gy) {
    if (!Number.isFinite(gx) || !Number.isFinite(gy)) return false;
    const lx = Math.round(gx) - this.minX;
    const ly = Math.round(gy) - this.minY;
    if (!this._inBounds(lx, ly)) return false;
    return this._getBit(ly * this.width + lx);
  }

  _findSeedCell(sx, sy, isOpenFn) {
    if (isOpenFn(this.minX + sx, this.minY + sy)) {
      return { x: sx, y: sy };
    }
    for (let r = 1; r <= 12; r++) {
      const topY = sy - r;
      const botY = sy + r;
      for (let dx = -r; dx <= r; dx++) {
        const nx = sx + dx;
        if (this._inBounds(nx, topY) && isOpenFn(this.minX + nx, this.minY + topY)) return { x: nx, y: topY };
        if (this._inBounds(nx, botY) && isOpenFn(this.minX + nx, this.minY + botY)) return { x: nx, y: botY };
      }
      const leftX = sx - r;
      const rightX = sx + r;
      for (let dy = -r + 1; dy <= r - 1; dy++) {
        const ny = sy + dy;
        if (this._inBounds(leftX, ny) && isOpenFn(this.minX + leftX, this.minY + ny)) return { x: leftX, y: ny };
        if (this._inBounds(rightX, ny) && isOpenFn(this.minX + rightX, this.minY + ny)) return { x: rightX, y: ny };
      }
    }
    return null;
  }

  _buildReachableBitboard(isOpenFn) {
    const sx = this.detX - this.minX;
    const sy = this.detY - this.minY;
    if (!this._inBounds(sx, sy)) return;

    const seed = this._findSeedCell(sx, sy, isOpenFn);
    if (!seed) return;

    const queue = new Int32Array(this.size);
    let head = 0;
    let tail = 0;
    const startIdx = seed.y * this.width + seed.x;
    this._setBit(startIdx);
    queue[tail++] = startIdx;
    this.reachableCount = 1;

    const w = this.width;
    const h = this.height;
    const reachSq = this.reach * this.reach;
    const minX = this.minX;
    const minY = this.minY;

    while (head < tail) {
      const cur = queue[head++];
      const cx = cur % w;
      const cy = (cur - cx) / w;
      for (let k = 0; k < 4; k++) {
        const nx = cx + DIR_DX[k];
        const ny = cy + DIR_DY[k];
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const rdx = nx - sx;
        const rdy = ny - sy;
        if (rdx * rdx + rdy * rdy > reachSq) continue;
        const nIdx = ny * w + nx;
        if (this._getBit(nIdx)) continue;
        if (isOpenFn(minX + nx, minY + ny)) {
          this._setBit(nIdx);
          queue[tail++] = nIdx;
          this.reachableCount++;
        }
      }
    }
    this._seedIdx = startIdx;
  }

  getSeedGridPos() {
    if (!Number.isInteger(this._seedIdx) || this._seedIdx < 0 || this.width <= 0) {
      return { x: this.detX, y: this.detY };
    }
    const lx = this._seedIdx % this.width;
    const ly = (this._seedIdx - lx) / this.width;
    return { x: this.minX + lx, y: this.minY + ly };
  }

  lineIsClear(x0, y0, x1, y1) {
    if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(x1) || !Number.isFinite(y1)) {
      return false;
    }
    let lx0 = Math.round(x0) - this.minX;
    let ly0 = Math.round(y0) - this.minY;
    const lx1 = Math.round(x1) - this.minX;
    const ly1 = Math.round(y1) - this.minY;
    if (!this._inBounds(lx0, ly0) || !this._inBounds(lx1, ly1)) return false;

    const w = this.width;
    if (!this._getBit(ly0 * w + lx0) || !this._getBit(ly1 * w + lx1)) return false;

    const dx = Math.abs(lx1 - lx0);
    const dy = Math.abs(ly1 - ly0);
    const sx = lx0 < lx1 ? 1 : -1;
    const sy = ly0 < ly1 ? 1 : -1;
    let err = dx - dy;

    while (lx0 !== lx1 || ly0 !== ly1) {
      const e2 = err * 2;
      let stepX = 0;
      let stepY = 0;
      if (e2 > -dy) {
        err -= dy;
        stepX = sx;
      }
      if (e2 < dx) {
        err += dx;
        stepY = sy;
      }
      if (stepX !== 0 && stepY !== 0) {
        if (!this._getBit(ly0 * w + (lx0 + stepX)) || !this._getBit((ly0 + stepY) * w + lx0)) {
          return false;
        }
      }
      lx0 += stepX;
      ly0 += stepY;
      if (!this._getBit(ly0 * w + lx0)) return false;
    }
    return true;
  }

  _runOctileDijkstra(seedIdx) {
    const size = this.size;
    const dist = new Uint32Array(size);
    dist.fill(DIST_INF);
    const w = this.width;
    const h = this.height;

    if (!this._dialPrev) this._dialPrev = new Int32Array(size);
    if (!this._dialNext) this._dialNext = new Int32Array(size);
    const head = this._dialHead;
    const prev = this._dialPrev;
    const next = this._dialNext;
    head.fill(-1);

    dist[seedIdx] = 0;
    prev[seedIdx] = -1;
    next[seedIdx] = -1;
    head[0] = seedIdx;
    let openCount = 1;
    let minD = 0;

    while (openCount > 0) {
      let bIdx = minD % DIAL_BUCKETS;
      while (head[bIdx] === -1) {
        minD++;
        bIdx = minD % DIAL_BUCKETS;
      }

      const cur = head[bIdx];
      const nextCur = next[cur];
      head[bIdx] = nextCur;
      if (nextCur !== -1) prev[nextCur] = -1;
      openCount--;

      const cx = cur % w;
      const cy = (cur - cx) / w;
      for (let k = 0; k < 8; k++) {
        const ddx = DIR_DX[k];
        const ddy = DIR_DY[k];
        const nx = cx + ddx;
        const ny = cy + ddy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const nIdx = ny * w + nx;
        if (!this._getBit(nIdx)) continue;
        if (ddx !== 0 && ddy !== 0) {
          if (!this._getBit(cy * w + nx) || !this._getBit(ny * w + cx)) continue;
        }
        const nd = minD + DIR_COST[k];
        const oldD = dist[nIdx];
        if (nd < oldD) {
          if (oldD !== DIST_INF) {
            const oldB = oldD % DIAL_BUCKETS;
            const p = prev[nIdx];
            const nxNode = next[nIdx];
            if (p !== -1) next[p] = nxNode;
            else head[oldB] = nxNode;
            if (nxNode !== -1) prev[nxNode] = p;
          } else {
            openCount++;
          }
          dist[nIdx] = nd;
          const newB = nd % DIAL_BUCKETS;
          const oldH = head[newB];
          prev[nIdx] = -1;
          next[nIdx] = oldH;
          if (oldH !== -1) prev[oldH] = nIdx;
          head[newB] = nIdx;
        }
      }
    }
    return dist;
  }

  buildMoreLandmarks(budgetMs = DEFAULT_LANDMARK_BUDGET_MS) {
    if (this._nextLandmarkSeed < 0 || this._landmarks.length >= this._maxLandmarks) {
      return this._landmarks.length;
    }
    if (!this._minDistToLandmarks) {
      this._minDistToLandmarks = new Uint32Array(this.size);
      this._minDistToLandmarks.fill(DIST_INF);
    }

    const t0 = budgetMs > 0 ? nowMs() : 0;
    const minDist = this._minDistToLandmarks;

    while (this._landmarks.length < this._maxLandmarks && this._nextLandmarkSeed >= 0) {
      if (this._landmarks.length > 0 && budgetMs > 0 && nowMs() - t0 >= budgetMs) {
        break;
      }

      const dist = this._runOctileDijkstra(this._nextLandmarkSeed);
      this._landmarks.push(dist);

      if (this._landmarks.length >= this._maxLandmarks) {
        this._nextLandmarkSeed = -1;
        break;
      }

      let bestIdx = -1;
      let bestMinD = 0;
      for (let i = 0; i < this.size; i++) {
        const d = dist[i];
        if (d < minDist[i]) {
          minDist[i] = d;
        }
        const md = minDist[i];
        if (md !== DIST_INF && md > bestMinD) {
          bestMinD = md;
          bestIdx = i;
        }
      }
      if (bestIdx < 0 || bestMinD <= OCTILE_CARD * 2) {
        this._nextLandmarkSeed = -1;
        break;
      }
      this._nextLandmarkSeed = bestIdx;
    }

    if (this.landmarksComplete) {
      this._minDistToLandmarks = null;
      this._dialPrev = null;
      this._dialNext = null;
    }
    return this._landmarks.length;
  }

  canPlaceChainStep(x0, y0, x1, y1, maxBudget) {
    if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(x1) || !Number.isFinite(y1)) {
      return { ok: false, tier: 'invalid_coords', estimatedDist: Infinity };
    }
    const rawBudget = Number(maxBudget);
    const budget = Math.max(1, Number.isFinite(rawBudget) && rawBudget > 0 ? rawBudget : 90);
    const euclid = Math.hypot(x1 - x0, y1 - y0);
    if (euclid > budget) return { ok: false, tier: 'euclid_reject', estimatedDist: euclid };

    const lx0 = Math.round(x0) - this.minX;
    const ly0 = Math.round(y0) - this.minY;
    const lx1 = Math.round(x1) - this.minX;
    const ly1 = Math.round(y1) - this.minY;
    if (!this._inBounds(lx0, ly0) || !this._inBounds(lx1, ly1)) {
      return { ok: false, tier: 'bounds_reject', estimatedDist: Infinity };
    }
    const idx0 = ly0 * this.width + lx0;
    const idx1 = ly1 * this.width + lx1;
    if (!this._getBit(idx0) || !this._getBit(idx1)) {
      return { ok: false, tier: 'component_reject', estimatedDist: Infinity };
    }

    if (this.lineIsClear(x0, y0, x1, y1)) {
      return { ok: true, tier: 'dda_accept', estimatedDist: euclid };
    }

    const ubScale = EXPEDITION_CONSTANTS.LANDMARK_SCALE;
    const lbScale = EXPEDITION_CONSTANTS.LANDMARK_LB_SCALE;
    const roundErr = EXPEDITION_CONSTANTS.LANDMARK_ROUNDING;
    let maxLower = euclid;
    let minUpper = Infinity;
    for (let i = 0; i < this._landmarks.length; i++) {
      const d0 = this._landmarks[i][idx0];
      const d1 = this._landmarks[i][idx1];
      if (d0 === DIST_INF || d1 === DIST_INF) continue;
      const diff = d0 >= d1 ? d0 - d1 : d1 - d0;
      const lb = diff / lbScale - roundErr;
      const ub = (d0 + d1) / ubScale + roundErr;
      if (lb > maxLower) maxLower = lb;
      if (ub < minUpper) minUpper = ub;
    }
    if (maxLower > budget) {
      return { ok: false, tier: 'alt_reject', estimatedDist: maxLower };
    }
    if (minUpper <= budget) {
      return { ok: true, tier: 'alt_accept', estimatedDist: minUpper };
    }

    const astarDist = this._boundedOctileAStar(lx0, ly0, lx1, ly1, budget);
    if (astarDist <= budget) {
      return { ok: true, tier: 'astar_accept', estimatedDist: astarDist };
    }
    return { ok: false, tier: 'astar_reject', estimatedDist: astarDist };
  }

  _ensureAStarWorkspace() {
    if (!this._asSeen) {
      this._asSeen = new Uint32Array(this.size);
      this._asClosed = new Uint32Array(this.size);
      this._asG = new Uint32Array(this.size);
      const initHeap = Math.min(Math.max(this.size, 4096), 65536);
      this._asHeapN = new Int32Array(initHeap);
      this._asHeapF = new Uint32Array(initHeap);
    }
    this._asGen = (this._asGen + 1) >>> 0;
    if (this._asGen === 0 || this._asGen >= 0xfffffffe) {
      this._asSeen.fill(0);
      this._asClosed.fill(0);
      this._asGen = 1;
    }
    this._asHeapLen = 0;
  }

  _asHeapPush(nodeIdx, fVal) {
    let i = this._asHeapLen;
    if (i >= this._asHeapN.length) {
      const newCap = Math.min(this._asHeapN.length * 2, Math.max(this.size * 2, 65536));
      if (newCap <= this._asHeapN.length) return false;
      const nextN = new Int32Array(newCap);
      const nextF = new Uint32Array(newCap);
      nextN.set(this._asHeapN);
      nextF.set(this._asHeapF);
      this._asHeapN = nextN;
      this._asHeapF = nextF;
    }
    this._asHeapLen = i + 1;
    const nodes = this._asHeapN;
    const fs = this._asHeapF;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (fs[p] <= fVal) break;
      nodes[i] = nodes[p];
      fs[i] = fs[p];
      i = p;
    }
    nodes[i] = nodeIdx;
    fs[i] = fVal;
    return true;
  }

  _asHeapPopNode() {
    const nodes = this._asHeapN;
    const fs = this._asHeapF;
    const topNode = nodes[0];
    const n = --this._asHeapLen;
    if (n > 0) {
      const lastNode = nodes[n];
      const lastF = fs[n];
      let i = 0;
      const half = n >> 1;
      while (i < half) {
        let c = (i << 1) + 1;
        const r = c + 1;
        if (r < n && fs[r] < fs[c]) c = r;
        if (lastF <= fs[c]) break;
        nodes[i] = nodes[c];
        fs[i] = fs[c];
        i = c;
      }
      nodes[i] = lastNode;
      fs[i] = lastF;
    }
    return topNode;
  }

  _boundedOctileAStar(sx, sy, gx, gy, budget) {
    this._ensureAStarWorkspace();
    const w = this.width;
    const h = this.height;
    const gen = this._asGen;
    const seen = this._asSeen;
    const closed = this._asClosed;
    const gScore = this._asG;

    const startIdx = sy * w + sx;
    const goalIdx = gy * w + gx;
    const limitScaled = Math.ceil(budget * OCTILE_CARD) + 4;

    const adx0 = gx > sx ? gx - sx : sx - gx;
    const ady0 = gy > sy ? gy - sy : sy - gy;
    const h0 =
      adx0 > ady0 ? adx0 * OCTILE_CARD + ady0 * OCTILE_DIAG_DIFF : ady0 * OCTILE_CARD + adx0 * OCTILE_DIAG_DIFF;

    seen[startIdx] = gen;
    gScore[startIdx] = 0;
    this._asHeapPush(startIdx, h0);

    let expanded = 0;
    while (this._asHeapLen > 0 && expanded < ASTAR_MAX_EXPAND) {
      const f = this._asHeapF[0];
      if (f > limitScaled) return Infinity;
      const cur = this._asHeapPopNode();
      if (closed[cur] === gen) continue;
      closed[cur] = gen;
      expanded++;

      if (cur === goalIdx) return gScore[cur] / OCTILE_CARD;
      const curG = gScore[cur];
      const cx = cur % w;
      const cy = (cur - cx) / w;

      for (let k = 0; k < 8; k++) {
        const dx = DIR_DX[k];
        const dy = DIR_DY[k];
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const nIdx = ny * w + nx;
        if (closed[nIdx] === gen || !this._getBit(nIdx)) continue;
        if (dx !== 0 && dy !== 0) {
          if (!this._getBit(cy * w + nx) || !this._getBit(ny * w + cx)) continue;
        }
        const ng = curG + DIR_COST[k];
        if (ng > limitScaled) continue;
        if (seen[nIdx] !== gen || ng < gScore[nIdx]) {
          const adx = gx > nx ? gx - nx : nx - gx;
          const ady = gy > ny ? gy - ny : ny - gy;
          const nh =
            adx > ady ? adx * OCTILE_CARD + ady * OCTILE_DIAG_DIFF : ady * OCTILE_CARD + adx * OCTILE_DIAG_DIFF;
          const nf = ng + nh;
          if (nf <= limitScaled && this._asHeapPush(nIdx, nf)) {
            seen[nIdx] = gen;
            gScore[nIdx] = ng;
          }
        }
      }
    }
    return Infinity;
  }
}

const _modelCache = new Map();
const MAX_CACHED_MODELS = 4;

export function clearExpeditionGeodesicCache() {
  _modelCache.clear();
}

export function getCachedExpeditionGeodesicModel(detX, detY, maxReach, isOpenFn, opts = {}) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const rawReach = Number(maxReach);
  const reach = Math.max(
    16,
    Math.min(EXPEDITION_CONSTANTS.MAX_REACH, Math.ceil(Number.isFinite(rawReach) && rawReach > 0 ? rawReach : 120))
  );
  if (!Number.isFinite(detX) || !Number.isFinite(detY)) {
    return new ExpeditionGeodesicModel(0, 0, reach, () => false, o);
  }
  const rx = Math.round(detX);
  const ry = Math.round(detY);
  const ac = POE2Cache && typeof POE2Cache.getAreaChangeCount === 'function' ? POE2Cache.getAreaChangeCount() : 0;
  const key = `${ac}:${rx},${ry}:${reach}`;
  const existing = _modelCache.get(key);
  if (existing) {
    if (!existing.landmarksComplete && !o.lazyLandmarks) {
      existing.buildMoreLandmarks(o.landmarkBudgetMs ?? 4);
    }
    return existing;
  }
  const model = new ExpeditionGeodesicModel(detX, detY, reach, isOpenFn, o);
  if (model.reachableCount > 0) {
    if (_modelCache.size >= MAX_CACHED_MODELS) {
      const oldest = _modelCache.keys().next().value;
      if (oldest !== undefined) _modelCache.delete(oldest);
    }
    _modelCache.set(key, model);
  }
  return model;
}

if (POE2Cache && typeof POE2Cache.onAreaChange === 'function') {
  POE2Cache.onAreaChange(() => {
    clearExpeditionGeodesicCache();
  });
}

onSessionReset(() => {
  clearExpeditionGeodesicCache();
});

export default {
  EXPEDITION_CONSTANTS,
  CHAIN_EXPLOSIVE_RULES,
  EXPEDITION_DOWNSIDE_MODS,
  EXPEDITION_EXTRA_DOWNSIDE_MODS,
  EXPEDITION_UPSIDE_MODS,
  computeExpeditionGeometry,
  oilWellEffectiveRadius,
  isInsideDetonatorExclusion,
  matchChainExplosive,
  classifyExpeditionRelicMods,
  ExpeditionGeodesicModel,
  getCachedExpeditionGeodesicModel,
  clearExpeditionGeodesicCache,
};
