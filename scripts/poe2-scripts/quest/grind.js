import { canonicalCampaignArea } from './data/campaign_route.js';

export const GRIND_UNDERLEVEL_DELTA = 3;
export const GRIND_BOSS_DEATH_LIMIT = 3;
export const GRIND_AREA_DEATH_LIMIT = 5;
export const GRIND_RESET_EXPLORED_PCT = 80;
export const AREA_DEATHS_MAX = 64;
const TOWN_RX = /(?:^G\d+_town$|_Town$|Hideout)/i;

export function noteAreaDeath(list, areaId, lvl, ts) {
  if (!Array.isArray(list) || !areaId) return list;
  list.push({ area: canonicalCampaignArea(areaId), lvl: Number(lvl) || 0, ts: Number(ts) || 0 });
  if (list.length > AREA_DEATHS_MAX) list.splice(0, list.length - AREA_DEATHS_MAX);
  return list;
}

export function areaDeathCount(list, areaId, sinceLevel) {
  if (!Array.isArray(list) || !areaId) return 0;
  const key = canonicalCampaignArea(areaId);
  const lv = Number(sinceLevel) || 0;
  let n = 0;
  for (let k = 0; k < list.length; k++) {
    const d = list[k];
    if (d && d.area === key && (Number(d.lvl) || 0) >= lv) n += 1;
  }
  return n;
}

export function evaluateGrindAdvice(input) {
  const lvl = Number(input && input.playerLevel) || 0;
  if (lvl <= 0) return { shouldGrind: false, reason: '', untilLevel: 0 };
  let cmp = input.inTown ? Number(input.targetLevel) || 0 : Number(input.zoneLevel) || Number(input.targetLevel) || 0;
  if (input.inTown && input.targetAreaId && TOWN_RX.test(String(input.targetAreaId))) cmp = 0;
  if (cmp > 0 && cmp - lvl >= GRIND_UNDERLEVEL_DELTA) {
    return {
      shouldGrind: true,
      reason: `underleveled (${lvl} vs zone ${cmp})`,
      untilLevel: cmp - GRIND_UNDERLEVEL_DELTA + 1,
    };
  }
  if ((Number(input.bossDeaths) || 0) >= GRIND_BOSS_DEATH_LIMIT) {
    return { shouldGrind: true, reason: `${input.bossDeaths} boss deaths`, untilLevel: lvl + 1 };
  }
  if ((Number(input.areaDeaths) || 0) >= GRIND_AREA_DEATH_LIMIT) {
    return { shouldGrind: true, reason: `${input.areaDeaths} area deaths`, untilLevel: lvl + 1 };
  }
  return { shouldGrind: false, reason: '', untilLevel: 0 };
}

export function putOffStepIndices(candidates, steps, isFlexible, deaths) {
  const out = new Set();
  const byAct = new Map();
  for (let k = 0; k < candidates.length; k++) {
    const idx = candidates[k];
    const st = steps[idx];
    if (!st || !isFlexible(st)) continue;
    const g = byAct.get(st.act) || { put: [], open: 0 };
    if (deaths(st) >= GRIND_AREA_DEATH_LIMIT) g.put.push(idx);
    else g.open += 1;
    byAct.set(st.act, g);
  }
  for (const g of byAct.values()) {
    if (g.open > 0) for (let k = 0; k < g.put.length; k++) out.add(g.put[k]);
  }
  return out;
}
