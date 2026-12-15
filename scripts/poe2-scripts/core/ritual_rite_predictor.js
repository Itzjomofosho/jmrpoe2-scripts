import { POE2Cache } from '../poe2_cache.js';
import { onSessionReset } from './unified_menu_host.js';
import { POE2_STAT_IDS } from '../generated/poe2_stat_ids.js';
import {
  OFFSETS,
  isUserPtr,
  isInGameMemorySafe,
  r64,
  ru8,
  ru32,
  ri32,
  getGameUi,
  readStdWString,
  tinyMt32Seed,
  tinyMt32RandBelow,
} from './offsets.js';

export const STAT_RITUAL_ADDITIONAL_MAPS = POE2_STAT_IDS.RITUAL_RITE_ADD_MAPS;
export const STAT_RITUAL_SECOND_MOD_CHANCE = POE2_STAT_IDS.RITUAL_RITE_SECOND_MOD_CHANCE_PCT;
export const SECOND_MOD_COIN_SALT = 0x91da3ad9 >>> 0;
export const RITUAL_BASE_LINE_LENGTH = 5;
export const RITUAL_MAX_LOOKAHEAD_DEPTH = 16;
export const RITUAL_MAX_PREDICT_NODES = 4000;
export const RITUAL_PICK_COUNTER_FP = 0x502ee1 >>> 0;
const REACH_CHECK_STEP_BUDGET = 512;
const CAND_BATCH_ENTRIES = 3800;

const TIER_RANK = Object.freeze({
  jackpot: 3,
  high: 2,
  good: 1,
  common: 0,
});

export const RITUAL_LINE_MOD_POOL = Object.freeze([
  { row: 0, w: 65000, cond: 0, stat: 25859, text: 'Monsters Sacrificed grant 25% increased Tribute', tier: 'common' },
  { row: 1, w: 48750, cond: 0, stat: 25860, text: 'Rerolling Favours has no Cost the first time', tier: 'good' },
  { row: 2, w: 65000, cond: 0, stat: 25861, text: 'Rerolling Favours costs 20% reduced Tribute', tier: 'common' },
  { row: 3, w: 0, cond: 0, stat: 25862, text: 'An additional Favour reroll', tier: 'common' },
  {
    row: 4,
    w: 65000,
    cond: 0,
    stat: 26608,
    text: 'Rituals contain an additional pack of Wildwood Monsters',
    tier: 'common',
  },
  { row: 5, w: 65000, cond: 0, stat: 26609, text: '20% increased number of Favours', tier: 'good' },
  { row: 6, w: 1800, cond: 0, stat: 26524, text: 'Contains a very rare Unique', tier: 'high' },
  { row: 7, w: 30, cond: 25807, stat: 25864, text: 'Contains Mageblood', tier: 'jackpot' },
  { row: 8, w: 30, cond: 25807, stat: 26515, text: 'Contains Headhunter', tier: 'jackpot' },
  { row: 9, w: 30, cond: 25807, stat: 26516, text: "Contains Kalandra's Touch", tier: 'jackpot' },
  { row: 10, w: 120, cond: 25807, stat: 26517, text: 'Contains Queen of the Forest', tier: 'jackpot' },
  { row: 11, w: 120, cond: 25807, stat: 26518, text: "Contains Alpha's Howl", tier: 'jackpot' },
  { row: 12, w: 120, cond: 25807, stat: 26519, text: 'Contains Defiance of Destiny', tier: 'jackpot' },
  { row: 13, w: 120, cond: 25807, stat: 26520, text: 'Contains Yoke of Suffering', tier: 'jackpot' },
  { row: 14, w: 120, cond: 25807, stat: 26521, text: 'Contains Astramentis', tier: 'jackpot' },
  { row: 15, w: 120, cond: 25807, stat: 26522, text: 'Contains Dream Fragments', tier: 'jackpot' },
  { row: 16, w: 120, cond: 25807, stat: 26523, text: 'Contains Original Sin', tier: 'jackpot' },
  { row: 17, w: 0, cond: 0, stat: 25865, text: 'Omen of Greater Annulment', tier: 'high' },
  { row: 18, w: 18900, cond: 0, stat: 26537, text: 'Omen of Amelioration', tier: 'good' },
  { row: 19, w: 3500, cond: 0, stat: 26538, text: 'Omen of Whittling', tier: 'jackpot' },
  { row: 20, w: 700, cond: 0, stat: 26539, text: 'Omen of Sinistral Erasure', tier: 'jackpot' },
  { row: 21, w: 700, cond: 0, stat: 26540, text: 'Omen of Dextral Erasure', tier: 'jackpot' },
  { row: 22, w: 0, cond: 0, stat: 26541, text: 'Omen of Corruption', tier: 'good' },
  { row: 23, w: 28350, cond: 0, stat: 26542, text: 'Omen of Sinistral Exaltation', tier: 'good' },
  { row: 24, w: 28350, cond: 0, stat: 26543, text: 'Omen of Dextral Exaltation', tier: 'good' },
  { row: 25, w: 700, cond: 0, stat: 26544, text: 'Omen of Sinistral Annulment', tier: 'jackpot' },
  { row: 26, w: 700, cond: 0, stat: 26545, text: 'Omen of Dextral Annulment', tier: 'jackpot' },
  { row: 27, w: 3500, cond: 0, stat: 26563, text: 'Omen of the Blessed', tier: 'high' },
  { row: 28, w: 140, cond: 0, stat: 26564, text: 'Omen of Chance', tier: 'high' },
  { row: 29, w: 700, cond: 0, stat: 26565, text: 'Omen of Sanctification', tier: 'jackpot' },
  { row: 30, w: 3500, cond: 0, stat: 26566, text: 'Omen of Dextral Crystallisation', tier: 'high' },
  { row: 31, w: 3500, cond: 0, stat: 26567, text: 'Omen of Sinistral Crystallisation', tier: 'high' },
  { row: 32, w: 10000, cond: 0, stat: 25863, text: '1 Divine Orb', tier: 'high' },
  { row: 33, w: 5000, cond: 0, stat: 25863, text: '2 Divine Orbs', tier: 'jackpot' },
  { row: 34, w: 2000, cond: 0, stat: 25863, text: '5 Divine Orbs', tier: 'jackpot' },
  { row: 35, w: 20833, cond: 0, stat: 25866, text: '2 Exalted Orbs', tier: 'good' },
  { row: 36, w: 10417, cond: 0, stat: 25866, text: '4 Exalted Orbs', tier: 'good' },
  { row: 37, w: 5208, cond: 0, stat: 25866, text: '8 Exalted Orbs', tier: 'high' },
  { row: 38, w: 100000, cond: 0, stat: 25867, text: '2 Chaos Orbs', tier: 'common' },
  { row: 39, w: 50000, cond: 0, stat: 25867, text: '4 Chaos Orbs', tier: 'common' },
  { row: 40, w: 25000, cond: 0, stat: 25867, text: '8 Chaos Orbs', tier: 'good' },
  { row: 41, w: 2500, cond: 0, stat: 26525, text: '1 Orb of Annulment', tier: 'high' },
  { row: 42, w: 1250, cond: 0, stat: 26525, text: '2 Orbs of Annulment', tier: 'high' },
  { row: 43, w: 2500, cond: 0, stat: 26526, text: '1 Orb of Chance', tier: 'common' },
  { row: 44, w: 1250, cond: 0, stat: 26526, text: '2 Orbs of Chance', tier: 'common' },
  { row: 45, w: 20400, cond: 0, stat: 26527, text: '2 Greater Orbs of Augmentation', tier: 'common' },
  { row: 46, w: 10200, cond: 0, stat: 26527, text: '4 Greater Orbs of Augmentation', tier: 'common' },
  { row: 47, w: 5100, cond: 0, stat: 26527, text: '8 Greater Orbs of Augmentation', tier: 'good' },
  { row: 48, w: 11017, cond: 0, stat: 26528, text: '2 Greater Orbs of Transmutation', tier: 'common' },
  { row: 49, w: 5508, cond: 0, stat: 26528, text: '4 Greater Orbs of Transmutation', tier: 'common' },
  { row: 50, w: 2754, cond: 0, stat: 26528, text: '8 Greater Orbs of Transmutation', tier: 'good' },
  { row: 51, w: 1792, cond: 0, stat: 26529, text: '1 Greater Chaos Orb', tier: 'good' },
  { row: 52, w: 896, cond: 0, stat: 26529, text: '2 Greater Chaos Orbs', tier: 'high' },
  { row: 53, w: 358, cond: 0, stat: 26529, text: '5 Greater Chaos Orbs', tier: 'high' },
  { row: 54, w: 5733, cond: 0, stat: 26530, text: '1 Greater Regal Orb', tier: 'common' },
  { row: 55, w: 2867, cond: 0, stat: 26530, text: '2 Greater Regal Orbs', tier: 'good' },
  { row: 56, w: 1147, cond: 0, stat: 26530, text: '5 Greater Regal Orbs', tier: 'good' },
  { row: 57, w: 3480, cond: 0, stat: 26531, text: '1 Greater Exalted Orb', tier: 'good' },
  { row: 58, w: 1740, cond: 0, stat: 26531, text: '2 Greater Exalted Orbs', tier: 'high' },
  { row: 59, w: 696, cond: 0, stat: 26531, text: '5 Greater Exalted Orbs', tier: 'high' },
  { row: 60, w: 6100, cond: 0, stat: 26532, text: '1 Perfect Orb of Augmentation', tier: 'good' },
  { row: 61, w: 3050, cond: 0, stat: 26532, text: '2 Perfect Orbs of Augmentation', tier: 'good' },
  { row: 62, w: 3300, cond: 0, stat: 26533, text: '1 Perfect Orb of Transmutation', tier: 'good' },
  { row: 63, w: 1650, cond: 0, stat: 26533, text: '2 Perfect Orbs of Transmutation', tier: 'good' },
  { row: 64, w: 438, cond: 0, stat: 26534, text: 'Perfect Chaos Orbs', tier: 'jackpot' },
  { row: 65, w: 1400, cond: 0, stat: 26535, text: 'Perfect Regal Orbs', tier: 'high' },
  { row: 66, w: 420, cond: 0, stat: 26536, text: 'Perfect Exalted Orbs', tier: 'jackpot' },
]);

export function buildActiveRitualPool(statsMap = null, rawPool = RITUAL_LINE_MOD_POOL) {
  const out = [];
  for (let i = 0; i < rawPool.length; i++) {
    const row = rawPool[i];
    if (!row || row.w <= 0) continue;
    if (row.cond === 0) {
      out.push(row);
    } else if (statsMap) {
      const rawVal = statsMap instanceof Map ? statsMap.get(row.cond + 1) : statsMap[row.cond + 1];
      const numVal = Number(rawVal);
      if (Number.isFinite(numVal) && numVal !== 0) out.push(row);
    }
  }
  return out;
}

export function predictSecondModFlip(lineId, committedCount, candIdx, secondModChancePct = 0) {
  const chance = Number(secondModChancePct) || 0;
  if (chance <= 0) return false;
  if (chance >= 100) return true;
  const s = tinyMt32Seed(lineId >>> 0, committedCount >>> 0, candIdx >>> 0, SECOND_MOD_COIN_SALT);
  return tinyMt32RandBelow(s, 100) < chance >>> 0;
}

export function predictModPass(lineId, committedCount, candIdx, modCount, pool, excludeStat = 0) {
  if (!Array.isArray(pool) || pool.length === 0) return null;
  const s = tinyMt32Seed(lineId >>> 0, committedCount >>> 0, candIdx >>> 0, modCount >>> 0);
  let total = 0;
  let selected = null;
  for (let i = 0; i < pool.length; i++) {
    const row = pool[i];
    if (!row || row.w <= 0) continue;
    if (excludeStat !== 0 && row.stat === excludeStat) continue;
    total += row.w;
    if (tinyMt32RandBelow(s, total >>> 0) < row.w >>> 0) {
      selected = row;
    }
  }
  return selected;
}

export function predictRiteMods(lineId, committedCount, candIdx, pool, secondModChancePct = 0) {
  const first = predictModPass(lineId, committedCount, candIdx, 0, pool, 0);
  if (!first) return { first: null, second: null, label: '', tier: 'common' };
  const hasSecond = predictSecondModFlip(lineId, committedCount, candIdx, secondModChancePct);
  const second = hasSecond ? predictModPass(lineId, committedCount, candIdx, 1, pool, first.stat || 0) : null;
  const t1 = first.tier || 'common';
  const t2 = second?.tier || 'common';
  const tier = (TIER_RANK[t2] || 0) > (TIER_RANK[t1] || 0) ? t2 : t1;
  const label = second ? `${first.text} + ${second.text}` : first.text;
  return { first, second, label, tier };
}

function gKey(x, y) {
  return `${x},${y}`;
}

export function ritualCanComplete(candMap, blockedSet, nodeKey, visitedSet, need, maxSteps = REACH_CHECK_STEP_BUDGET) {
  if (need <= 0) return true;
  let remBudget = Math.max(1, Number(maxSteps) || REACH_CHECK_STEP_BUDGET);

  function dfs(curKey, remNeed) {
    if (remNeed <= 0) return true;
    if (remBudget <= 0) return false;
    remBudget--;
    const raw = candMap.get(curKey);
    if (!raw || raw.length === 0) return false;
    for (let i = 0; i < raw.length; i++) {
      const c = raw[i];
      const ck = gKey(c.x, c.y);
      if (blockedSet.has(ck) || visitedSet.has(ck)) continue;
      visitedSet.add(ck);
      const ok = dfs(ck, remNeed - 1);
      visitedSet.delete(ck);
      if (ok) return true;
      if (remBudget <= 0) return false;
    }
    return false;
  }

  const hadStart = visitedSet.has(nodeKey);
  if (!hadStart) visitedSet.add(nodeKey);
  try {
    return dfs(nodeKey, need);
  } finally {
    if (!hadStart) visitedSet.delete(nodeKey);
  }
}

function isStatsMapEmpty(statsMap) {
  if (!statsMap) return true;
  if (statsMap instanceof Map) return statsMap.size === 0;
  return Object.keys(statsMap).length === 0;
}

export function predictRitualFrontier({
  lineId,
  committed = [],
  candMap,
  blockedSet = new Set(),
  statsMap = null,
  lineLengthOverride = 0,
  requireStats = undefined,
}) {
  const out = new Map();
  if (!Array.isArray(committed) || committed.length === 0 || !(candMap instanceof Map)) return out;

  if (requireStats === true && isStatsMapEmpty(statsMap)) {
    return out;
  }
  if (requireStats !== false && statsMap instanceof Map && statsMap.size === 0) {
    return out;
  }

  const pool = buildActiveRitualPool(statsMap);
  if (pool.length === 0) return out;

  const getStat = (name, fallbackId) => {
    if (!statsMap) return 0;
    const liveId =
      typeof POE2Cache?.resolveStatId === 'function' ? POE2Cache.resolveStatId(name, fallbackId) : fallbackId;
    const read = (id) => (statsMap instanceof Map ? statsMap.get(id) : Number(statsMap[id]));
    const vLive = read(liveId);
    if (Number.isFinite(vLive) && vLive !== 0) return Number(vLive);
    if (liveId !== fallbackId) {
      const vFb = read(fallbackId);
      if (Number.isFinite(vFb)) return Number(vFb);
    }
    return Number.isFinite(vLive) ? Number(vLive) : 0;
  };

  const addlMaps = Math.max(0, getStat('map_ritual_rite_additional_maps', STAT_RITUAL_ADDITIONAL_MAPS));
  const secondChance = Math.max(
    0,
    getStat('map_ritual_rite_additional_modifier_chance_%', STAT_RITUAL_SECOND_MOD_CHANCE)
  );
  const lineLen = lineLengthOverride > 0 ? lineLengthOverride : RITUAL_BASE_LINE_LENGTH + addlMaps;
  const maxDepth = Math.min(RITUAL_MAX_LOOKAHEAD_DEPTH, Math.max(0, lineLen - committed.length));
  if (maxDepth <= 0) return out;

  const validCommitted = [];
  for (let i = 0; i < committed.length; i++) {
    const g = committed[i];
    if (g && Number.isFinite(g.x) && Number.isFinite(g.y)) {
      validCommitted.push(g);
    }
  }
  if (validCommitted.length === 0) return out;
  const committedKeys = validCommitted.map((g) => gKey(g.x, g.y));
  const enqueued = new Set(committedKeys);
  const seenRolls = new Set();
  const frontier = validCommitted[validCommitted.length - 1];
  const queue = [{ node: frontier, cset: new Set(committedKeys), depth: 0 }];
  let qHead = 0;
  let budget = RITUAL_MAX_PREDICT_NODES;

  while (qHead < queue.length && budget > 0) {
    const { node, cset, depth } = queue[qHead++];
    if (depth >= maxDepth) continue;
    const raw = candMap.get(gKey(node.x, node.y));
    if (!raw || raw.length === 0) continue;

    const cands = [];
    const seenCandKeys = new Set();
    for (let j = 0; j < raw.length; j++) {
      const c = raw[j];
      if (!c) continue;
      const k = gKey(c.x, c.y);
      if (cset.has(k) || seenCandKeys.has(k)) continue;
      seenCandKeys.add(k);
      cands.push(c);
    }
    cands.sort((a, b) => a.x - b.x || a.y - b.y);

    const cc = cset.size >>> 0;
    const needAfter = Math.max(0, lineLen - (cset.size + 1));

    for (let i = 0; i < cands.length; i++) {
      if (budget <= 0) break;
      const cand = cands[i];
      const ck = gKey(cand.x, cand.y);
      if (blockedSet.has(ck)) continue;

      const rollKey = `${ck}:${cc}:${i}`;
      const alreadyEnqueued = enqueued.has(ck);
      if (alreadyEnqueued && seenRolls.has(rollKey)) continue;

      const nextCset = new Set(cset);
      nextCset.add(ck);
      if (needAfter > 0 && !ritualCanComplete(candMap, blockedSet, ck, nextCset, needAfter)) {
        continue;
      }

      seenRolls.add(rollKey);
      budget--;
      const pred = predictRiteMods(lineId >>> 0, cc, i >>> 0, pool, secondChance);
      if (pred.first) {
        const existing = out.get(ck);
        const newRank = TIER_RANK[pred.tier] || 0;
        const oldRank = existing ? TIER_RANK[existing.tier] || 0 : -1;
        if (!existing || newRank > oldRank || (newRank === oldRank && depth + 1 < existing.depth)) {
          out.set(ck, {
            x: cand.x,
            y: cand.y,
            depth: depth + 1,
            candIdx: i,
            first: pred.first,
            second: pred.second,
            label: pred.label,
            tier: pred.tier,
          });
        }
      }

      if (!alreadyEnqueued) {
        enqueued.add(ck);
        if (depth + 1 < maxDepth) {
          queue.push({ node: cand, cset: nextCset, depth: depth + 1 });
        }
      }
    }
  }
  return out;
}

function readGridVector(poe2Api, vecAddr, maxEntries = 64) {
  const out = [];
  if (!poe2Api || !isUserPtr(vecAddr)) return out;
  const first = r64(poe2Api, vecAddr);
  const last = r64(poe2Api, vecAddr + 8);
  if (!isUserPtr(first) || !isUserPtr(last) || last <= first) return out;
  const bytes = last - first;
  if (bytes % 8 !== 0 || bytes > maxEntries * 8) return out;
  const n = Math.floor(bytes / 8);
  for (let i = 0; i < n; i++) {
    const x = ri32(poe2Api, first + i * 8);
    const y = ri32(poe2Api, first + i * 8 + 4);
    if (x !== null && y !== null) out.push({ x, y });
  }
  return out;
}

let _candCachePanel = 0;
let _candCacheBegin = 0;
let _candCacheEnd = 0;
let _candCacheFingerprint = '';
let _candCacheMap = null;

export function clearRitualCandidateCache() {
  _candCachePanel = 0;
  _candCacheBegin = 0;
  _candCacheEnd = 0;
  _candCacheFingerprint = '';
  _candCacheMap = null;
}

if (POE2Cache && typeof POE2Cache.onAreaChange === 'function') {
  POE2Cache.onAreaChange(() => {
    clearRitualCandidateCache();
  });
}

onSessionReset(() => {
  clearRitualCandidateCache();
});

function readCandidateBoundaryFingerprint(poe2Api, begin, n, stride) {
  if (n <= 0) return '';
  const fx = ri32(poe2Api, begin);
  const fy = ri32(poe2Api, begin + 4);
  const lastBase = begin + (n - 1) * stride;
  const lx = ri32(poe2Api, lastBase);
  const ly = ri32(poe2Api, lastBase + 4);
  if (fx === null || fy === null || lx === null || ly === null) return '';
  return `${fx},${fy}|${lx},${ly}|${n}`;
}

function tryBatchReadBuffer(poe2Api, addr, byteLen) {
  if (typeof Memory === 'undefined' || !Memory || typeof Memory.read !== 'function') return null;
  if (!Number.isFinite(byteLen) || byteLen <= 0 || !isUserPtr(addr) || !isUserPtr(addr + byteLen - 1)) return null;
  if (!isInGameMemorySafe(poe2Api)) return null;
  const liveRaw = POE2Cache && typeof POE2Cache.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() : null;
  if (liveRaw && poe2Api !== liveRaw) return null;
  try {
    const buf = Memory.read(addr, byteLen);
    return buf && buf.byteLength >= byteLen ? buf : null;
  } catch (_) {
    return null;
  }
}

function decodeCandidateTableChunked(poe2Api, begin, n, stride) {
  const map = new Map();
  let anyCands = false;
  let idx = 0;

  while (idx < n) {
    const chunkEntries = Math.min(CAND_BATCH_ENTRIES, n - idx);
    const chunkAddr = begin + idx * stride;
    const chunkBytes = chunkEntries * stride;
    const buf = tryBatchReadBuffer(poe2Api, chunkAddr, chunkBytes);

    if (buf) {
      const dv = ArrayBuffer.isView(buf) ? new DataView(buf.buffer, buf.byteOffset, buf.byteLength) : new DataView(buf);
      for (let e = 0; e < chunkEntries; e++) {
        const off = e * stride;
        const nx = dv.getInt32(off, true);
        const ny = dv.getInt32(off + 4, true);
        const cands = [];
        for (let c = 0; c < 5; c++) {
          const co = off + 8 + c * 12;
          const cx = dv.getInt32(co, true);
          const cy = dv.getInt32(co + 4, true);
          if (cx === 0 && cy === 0) continue;
          cands.push({ x: cx, y: cy });
        }
        if (cands.length > 0) anyCands = true;
        map.set(gKey(nx, ny), cands);
      }
    } else {
      for (let e = 0; e < chunkEntries; e++) {
        const base = chunkAddr + e * stride;
        const nx = ri32(poe2Api, base);
        const ny = ri32(poe2Api, base + 4);
        if (nx === null || ny === null) continue;
        const cands = [];
        for (let c = 0; c < 5; c++) {
          const co = base + 8 + c * 12;
          const cx = ri32(poe2Api, co);
          const cy = ri32(poe2Api, co + 4);
          if (cx === null || cy === null || (cx === 0 && cy === 0)) continue;
          cands.push({ x: cx, y: cy });
        }
        if (cands.length > 0) anyCands = true;
        map.set(gKey(nx, ny), cands);
      }
    }
    idx += chunkEntries;
  }

  return { map, anyCands };
}

function isLoadingForApi(poe2Api) {
  if (!isInGameMemorySafe(poe2Api)) return true;
  if (!POE2Cache) return false;
  const raw = typeof POE2Cache.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() : null;
  if (raw && poe2Api !== raw) return false;
  if (POE2Cache.inLoadingTransition === true) return true;
  const ai = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  if (ai && (ai.isLoaded === false || ai.isValid === false)) return true;
  return false;
}

export function readAtlasRitualCandidateTable(poe2Api, panelAddr, opts = null) {
  if (!poe2Api || !isUserPtr(panelAddr) || isLoadingForApi(poe2Api)) return new Map();
  const begin = r64(poe2Api, panelAddr + OFFSETS.ATLAS_PANEL.CandTableBegin);
  const end = r64(poe2Api, panelAddr + OFFSETS.ATLAS_PANEL.CandTableEnd);
  if (!isUserPtr(begin) || !isUserPtr(end) || end <= begin) return new Map();

  const stride = OFFSETS.ATLAS_PANEL.CandTableStride;
  const bytes = end - begin;
  if (bytes % stride !== 0 || bytes > stride * 65536) return new Map();
  const n = Math.floor(bytes / stride);

  const frontierKey =
    opts && typeof opts.frontierKey === 'string' && opts.frontierKey
      ? opts.frontierKey
      : opts && opts.frontier && Number.isFinite(opts.frontier.x) && Number.isFinite(opts.frontier.y)
        ? gKey(opts.frontier.x, opts.frontier.y)
        : '';

  const fp = readCandidateBoundaryFingerprint(poe2Api, begin, n, stride);

  if (
    fp !== '' &&
    panelAddr === _candCachePanel &&
    begin === _candCacheBegin &&
    end === _candCacheEnd &&
    _candCacheMap &&
    fp === _candCacheFingerprint &&
    (!frontierKey || _candCacheMap.has(frontierKey))
  ) {
    return _candCacheMap;
  }

  const { map, anyCands } = decodeCandidateTableChunked(poe2Api, begin, n, stride);
  if (anyCands && fp !== '') {
    _candCachePanel = panelAddr;
    _candCacheBegin = begin;
    _candCacheEnd = end;
    _candCacheFingerprint = fp;
    _candCacheMap = map;
  }
  return map;
}

export function readAtlasRitualStats(poe2Api, panelAddr) {
  const stats = new Map();
  if (!poe2Api || !isUserPtr(panelAddr) || isLoadingForApi(poe2Api)) return stats;
  const bases = [OFFSETS.ATLAS_PANEL.RitualStatsBaseA, OFFSETS.ATLAS_PANEL.RitualStatsBaseB];
  const stride = OFFSETS.ATLAS_PANEL.RitualStatsStride;
  for (let b = 0; b < bases.length; b++) {
    const o1 = r64(poe2Api, panelAddr + bases[b]);
    if (!isUserPtr(o1)) continue;
    const o2 = r64(poe2Api, o1 + OFFSETS.ATLAS_PANEL.RitualStatsChainA);
    if (!isUserPtr(o2)) continue;
    const holder = r64(poe2Api, o2 + OFFSETS.ATLAS_PANEL.RitualStatsHolder);
    if (!isUserPtr(holder)) continue;
    const begin = r64(poe2Api, holder + OFFSETS.ATLAS_PANEL.RitualStatsVecBegin);
    const end = r64(poe2Api, holder + OFFSETS.ATLAS_PANEL.RitualStatsVecEnd);
    if (!isUserPtr(begin) || !isUserPtr(end) || end <= begin) continue;
    const bytes = end - begin;
    if (bytes % stride !== 0 || bytes > stride * 8192) continue;
    const n = Math.floor(bytes / stride);
    for (let e = 0; e < n; e++) {
      const id = ri32(poe2Api, begin + e * stride);
      const val = ri32(poe2Api, begin + e * stride + 8);
      if (id !== null && val !== null && val !== 0) {
        stats.set(id, val);
      }
    }
    if (stats.size > 0) return stats;
  }
  return stats;
}

function getUiChild(poe2Api, el, idx) {
  if (!isUserPtr(el) || idx < 0) return 0;
  const first = r64(poe2Api, el + OFFSETS.UI.ChildrenFirst);
  const last = r64(poe2Api, el + OFFSETS.UI.ChildrenLast);
  if (!isUserPtr(first) || !isUserPtr(last) || last <= first) return 0;
  const span = last - first;
  if (span % 8 !== 0 || span > 8192 * 8) return 0;
  const count = span / 8;
  if (idx >= count) return 0;
  const child = r64(poe2Api, first + idx * 8);
  return isUserPtr(child) ? child : 0;
}

function readUiBannerText(poe2Api, el) {
  if (!isUserPtr(el)) return '';
  const textEl = readStdWString(poe2Api, el + OFFSETS.UI.TextElement);
  if (textEl) return textEl;
  return readStdWString(poe2Api, el + OFFSETS.UI.StdWString);
}

function findVisibleDescendantByFp(poe2Api, startEl, targetFp, visibleMask, invVisMask, maxNodes = 512) {
  if (!isUserPtr(startEl)) return 0;
  const queue = [startEl];
  const visited = new Set([startEl]);
  let qHead = 0;
  let inspected = 0;

  while (qHead < queue.length && inspected < maxNodes) {
    const cur = queue[qHead++];
    const first = r64(poe2Api, cur + OFFSETS.UI.ChildrenFirst);
    const last = r64(poe2Api, cur + OFFSETS.UI.ChildrenLast);
    if (!isUserPtr(first) || !isUserPtr(last) || last <= first) continue;
    const span = last - first;
    if (span % 8 !== 0 || span > 8192 * 8) continue;
    const count = Math.min(256, span / 8);
    for (let i = 0; i < count && inspected < maxNodes; i++) {
      const child = r64(poe2Api, first + i * 8);
      if (!isUserPtr(child) || visited.has(child)) continue;
      visited.add(child);
      inspected++;
      const flags = ru32(poe2Api, child + OFFSETS.UI.Flags);
      if (flags !== null && flags !== 0 && (flags & visibleMask) !== 0 && (flags & invVisMask) >>> 0 === targetFp) {
        return child;
      }
      queue.push(child);
    }
  }
  return 0;
}

let _pickCounterMissRoot = 0;
let _pickCounterMissAt = 0;
const PICK_COUNTER_MISS_COOLDOWN_MS = 2000;

function probeDirectRitualPickSlot(poe2Api, root, slotIdx, targetFp, visibleMask, invVisMask) {
  const parent = getUiChild(poe2Api, root, slotIdx);
  if (!isUserPtr(parent)) return { parent: 0, el: 0 };
  const c2 = getUiChild(poe2Api, parent, 2);
  const c0 = isUserPtr(c2) ? getUiChild(poe2Api, c2, 0) : 0;
  if (isUserPtr(c0)) {
    const flags = ru32(poe2Api, c0 + OFFSETS.UI.Flags);
    const visibleOk = flags === null || flags === 0 || (flags & visibleMask) !== 0;
    const fpOk = flags === null || flags === 0 || (flags & invVisMask) >>> 0 === targetFp;
    if (visibleOk && fpOk) return { parent, el: c0 };
  }
  return { parent, el: 0 };
}

export function readAtlasRitualPickCounter(poe2Api, opts = null) {
  if (!poe2Api || isLoadingForApi(poe2Api)) return null;
  const root = getGameUi(poe2Api);
  if (!isUserPtr(root)) return null;

  const visibleMask = 1 << OFFSETS.UI.VisibleBit;
  const invVisMask = ~visibleMask >>> 0;
  const targetFp = (RITUAL_PICK_COUNTER_FP & invVisMask) >>> 0;

  const slot23 = probeDirectRitualPickSlot(poe2Api, root, 23, targetFp, visibleMask, invVisMask);
  let el = slot23.el;
  if (!el) {
    const slot24 = probeDirectRitualPickSlot(poe2Api, root, 24, targetFp, visibleMask, invVisMask);
    el = slot24.el;
  }

  const now = Number.isFinite(opts?.now) ? opts.now : Date.now();
  const missCooling =
    !opts?.bypassCooldown &&
    _pickCounterMissRoot === root &&
    now >= _pickCounterMissAt &&
    now - _pickCounterMissAt < PICK_COUNTER_MISS_COOLDOWN_MS;
  if (!el && !missCooling) {
    if (isUserPtr(slot23.parent)) {
      el = findVisibleDescendantByFp(poe2Api, slot23.parent, targetFp, visibleMask, invVisMask, 512);
    }
    if (!el) {
      el = findVisibleDescendantByFp(poe2Api, root, targetFp, visibleMask, invVisMask, 1024);
    }
    if (!isUserPtr(el)) {
      _pickCounterMissRoot = root;
      _pickCounterMissAt = now;
      return null;
    }
  }
  if (!isUserPtr(el)) return null;
  _pickCounterMissRoot = 0;
  _pickCounterMissAt = 0;

  const finalFlags = ru32(poe2Api, el + OFFSETS.UI.Flags);
  if (finalFlags !== null && finalFlags !== 0 && (finalFlags & visibleMask) === 0) {
    return null;
  }

  const text = readUiBannerText(poe2Api, el);
  if (!text) return null;
  const m = text.match(/select\s+(\d+)\s+(?:more\s+)?maps?/i) || text.match(/\b(\d+)\s+(?:more\s+)?maps?\b/i);
  if (!m) return null;
  const remaining = parseInt(m[1], 10);
  if (!Number.isFinite(remaining)) return null;
  return { remaining, text, elementAddr: el };
}

export function readAtlasRitualLineDetails(poe2Api, panelAddr, opts = null) {
  if (!poe2Api || !isUserPtr(panelAddr) || isLoadingForApi(poe2Api)) return null;
  const lineMode = ru8(poe2Api, panelAddr + OFFSETS.ATLAS_PANEL.LineMode) ?? 0;
  const lineId = ru32(poe2Api, panelAddr + OFFSETS.ATLAS_PANEL.LineId) ?? 0;
  const pending = readGridVector(poe2Api, panelAddr + OFFSETS.ATLAS_PANEL.PendingVec, 64);
  const committed = readGridVector(poe2Api, panelAddr + OFFSETS.ATLAS_PANEL.CommittedVec, 64);
  const stats = lineMode === 6 ? readAtlasRitualStats(poe2Api, panelAddr) : new Map();
  const includePickCounter = opts?.includePickCounter !== false;
  const pickCounter = lineMode === 6 && includePickCounter ? readAtlasRitualPickCounter(poe2Api, opts) : null;
  const addlMaps = Math.max(
    0,
    typeof POE2Cache.readStatValue === 'function'
      ? POE2Cache.readStatValue('map_ritual_rite_additional_maps', STAT_RITUAL_ADDITIONAL_MAPS, stats)
      : stats.get(STAT_RITUAL_ADDITIONAL_MAPS) || 0
  );
  const secondChance = Math.max(
    0,
    typeof POE2Cache.readStatValue === 'function'
      ? POE2Cache.readStatValue('map_ritual_rite_additional_modifier_chance_%', STAT_RITUAL_SECOND_MOD_CHANCE, stats)
      : stats.get(STAT_RITUAL_SECOND_MOD_CHANCE) || 0
  );
  return {
    lineMode,
    isRitualLine: lineMode === 6,
    lineId,
    pending,
    committed,
    stats,
    statsValid: stats.size > 0,
    picksRemaining: pickCounter ? pickCounter.remaining : null,
    lineLength: RITUAL_BASE_LINE_LENGTH + addlMaps,
    secondModChancePct: secondChance,
  };
}

export function summarizeRitualFrontierJackpots(preds) {
  if (!(preds instanceof Map) || preds.size === 0) {
    return {
      totalNodes: 0,
      jackpotCount: 0,
      highCount: 0,
      bestNode: null,
      summaryText: 'No Ritual frontier predictions.',
    };
  }
  let jackpotCount = 0;
  let highCount = 0;
  let bestNode = null;
  let bestRank = -1;

  for (const [key, entry] of preds.entries()) {
    if (!entry) continue;
    const rank = TIER_RANK[entry.tier] ?? 0;
    if (entry.tier === 'jackpot') jackpotCount++;
    else if (entry.tier === 'high') highCount++;
    const entryStep = Number.isFinite(entry.depth) ? entry.depth : Number.isFinite(entry.step) ? entry.step : 99;
    const bestStep = bestNode
      ? Number.isFinite(bestNode.depth)
        ? bestNode.depth
        : Number.isFinite(bestNode.step)
          ? bestNode.step
          : 99
      : 99;
    if (!bestNode || rank > bestRank || (rank === bestRank && entryStep < bestStep)) {
      bestRank = rank;
      bestNode = { key, ...entry };
    }
  }

  const summaryText =
    jackpotCount > 0 && bestNode
      ? `JACKPOT (${jackpotCount}): ${bestNode.label} @ (${bestNode.key})`
      : highCount > 0 && bestNode
        ? `HIGH (${highCount}): ${bestNode.label} @ (${bestNode.key})`
        : `${preds.size} predicted nodes (best: ${bestNode?.label || 'Common'})`;

  return {
    totalNodes: preds.size,
    jackpotCount,
    highCount,
    bestNode,
    summaryText,
  };
}

export default {
  STAT_RITUAL_ADDITIONAL_MAPS,
  STAT_RITUAL_SECOND_MOD_CHANCE,
  SECOND_MOD_COIN_SALT,
  RITUAL_BASE_LINE_LENGTH,
  RITUAL_MAX_LOOKAHEAD_DEPTH,
  RITUAL_MAX_PREDICT_NODES,
  RITUAL_PICK_COUNTER_FP,
  RITUAL_LINE_MOD_POOL,
  buildActiveRitualPool,
  predictSecondModFlip,
  predictModPass,
  predictRiteMods,
  ritualCanComplete,
  predictRitualFrontier,
  summarizeRitualFrontierJackpots,
  clearRitualCandidateCache,
  readAtlasRitualCandidateTable,
  readAtlasRitualStats,
  readAtlasRitualPickCounter,
  readAtlasRitualLineDetails,
};
