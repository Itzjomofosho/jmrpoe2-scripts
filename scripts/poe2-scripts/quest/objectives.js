import {
  AREA_OBJECTIVES,
  TITAN_SEAL_SWITCHES,
  TITAN_SEAL_PORTALS,
  G3_IN_THE_PAST_ROW,
  G3_PAST_AREAS,
} from './data/area_objectives.js';
import { canonicalCampaignArea, arePhaseVariantAreas } from './data/campaign_route.js';

const _RX_H0 = /^G3_/;

const EMPTY = Object.freeze([]);
const TOWN_RX = /(?:^G\d+_town$|_Town$|Hideout)/i;

export function areaObjectiveRules(areaId) {
  if (!areaId) return EMPTY;
  const direct = AREA_OBJECTIVES[areaId];
  if (direct) return direct;
  const canon = canonicalCampaignArea(areaId);
  return AREA_OBJECTIVES[canon] || EMPTY;
}

export function areaObjectiveDone(rule, has) {
  if (!rule || typeof has !== 'function') return false;
  const f = rule.flags;
  if (!f || f.length === 0) return false;
  for (let k = 0; k < f.length; k++) if (!has(f[k][1])) return false;
  return true;
}

export function pathTypeId(path) {
  const p = String(path || '');
  const at = p.indexOf('@');
  const q = at >= 0 ? p.slice(0, at) : p;
  const slash = q.lastIndexOf('/');
  return (slash >= 0 ? q.slice(slash + 1) : q).trim().toLowerCase();
}

export function objectiveMatchesEntity(match, e) {
  if (!match || !e) return false;
  const id = pathTypeId(e.path || e.metadata || '');
  if (!id) return false;
  const m = match.toLowerCase();
  if (m.endsWith('*')) return id.startsWith(m.slice(0, -1));
  return id === m;
}

export function pickAreaObjectiveTarget(areaId, entities, has, used, player, ok = null) {
  const rules = areaObjectiveRules(areaId);
  if (rules.length === 0 || !Array.isArray(entities) || !player) return null;
  for (let r = 0; r < rules.length; r++) {
    const rule = rules[r];
    if (rule.kind !== 'object' || areaObjectiveDone(rule, has)) continue;
    let best = null;
    let bestD = Infinity;
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      if (!e || (used && used.has(e.id))) continue;
      if (e.isTargetable === false || e.targetable === false) continue;
      if (!objectiveMatchesEntity(rule.match, e)) continue;
      if (ok && !ok(e)) continue;
      const d = Math.hypot((e.gridX || 0) - player.gridX, (e.gridY || 0) - player.gridY);
      if (d < bestD) {
        bestD = d;
        best = e;
      }
    }
    if (best) return { rule, entity: best, dist: bestD };
  }
  return null;
}

export function noteTitanSeals(entities, used, seen) {
  if (!Array.isArray(entities) || !seen) return seen;
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!e) continue;
    const id = pathTypeId(e.path || e.metadata || '');
    if (!id) continue;
    const isSw = TITAN_SEAL_SWITCHES.indexOf(id) >= 0;
    const isPt = !isSw && TITAN_SEAL_PORTALS.indexOf(id) >= 0;
    if (!isSw && !isPt) continue;
    const usedByUs = Boolean(used && used.has(e.id));
    const spent = e.isTargetable === false || e.targetable === false;
    if (isSw && (usedByUs || spent)) seen.add('sw:' + id);
    else if (isPt && usedByUs) seen.add('pt:' + id);
  }
  return seen;
}

export function hasLiveTitanSealSwitch(entities, used) {
  if (!Array.isArray(entities)) return false;
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!e || e.isTargetable === false || e.targetable === false || (used && used.has(e.id))) continue;
    if (TITAN_SEAL_SWITCHES.indexOf(pathTypeId(e.path || e.metadata || '')) >= 0) return true;
  }
  return false;
}

export function titanSealCount(seen) {
  if (!seen) return 0;
  let sw = 0;
  let pt = 0;
  for (const k of seen) {
    if (k.startsWith('sw:')) sw += 1;
    else if (k.startsWith('pt:')) pt += 1;
  }
  return Math.max(sw, pt);
}

export function zigguratGatewayDirection(targetAreaId, has) {
  if (typeof has !== 'function' || !targetAreaId) return '';
  const wantPast = G3_PAST_AREAS.indexOf(String(targetAreaId)) >= 0;
  const isAct3 = _RX_H0.test(String(targetAreaId));
  if (!isAct3 || TOWN_RX.test(String(targetAreaId))) return '';
  const inPast = Boolean(has(G3_IN_THE_PAST_ROW));
  if (wantPast && !inPast) return 'past';
  if (!wantPast && inPast) return 'present';
  return '';
}

export function isTurnInMilestoneDue(m, ctx) {
  if (!m || !ctx) return false;
  const has = typeof ctx.has === 'function' ? ctx.has : null;
  const areaDone = typeof ctx.areaDone === 'function' ? ctx.areaDone : null;
  const hasReqA = m.reqAreas.length > 0;
  const hasReqF = m.reqFlags.length > 0;
  if (hasReqA || hasReqF) {
    let areaOK = false;
    if (areaDone) {
      for (let k = 0; k < m.reqAreas.length && !areaOK; k++) areaOK = areaDone(m.reqAreas[k]);
    }
    let flagsOK = hasReqF && Boolean(has);
    for (let k = 0; flagsOK && k < m.reqFlags.length; k++) if (!has(m.reqFlags[k][1])) flagsOK = false;
    if (!(hasReqA && hasReqF ? areaOK || flagsOK : hasReqA ? areaOK : flagsOK)) return false;
  }
  if (m.items.length > 0 && typeof ctx.heldItems === 'function') {
    if (ctx.heldItems(m.items) >= Math.max(1, m.min || 0)) return true;
  }
  if (has) for (let k = 0; k < m.flags.length; k++) if (has(m.flags[k][1])) return true;
  if (typeof ctx.bossKilled === 'function')
    for (let k = 0; k < m.bosses.length; k++) if (ctx.bossKilled(m.bosses[k])) return true;
  if (areaDone) for (let k = 0; k < m.areas.length; k++) if (areaDone(m.areas[k])) return true;
  return false;
}

export function isTurnInMilestoneSuperseded(m, all, has) {
  if (!m || typeof has !== 'function' || m.items.length > 0) return false;
  const at = all.indexOf(m);
  if (at < 0) return false;
  for (let k = at + 1; k < all.length; k++) {
    const n = all[k];
    if (n.act !== m.act || n.npc !== m.npc || n.quest !== m.quest || n.items.length > 0) continue;
    for (let f = 0; f < n.flags.length; f++) if (has(n.flags[f][1])) return true;
  }
  return false;
}

export function pickGrindArea(route, waypoints, visited, targetLevel, avoidArea = '') {
  if (!Array.isArray(route) || !waypoints || !(targetLevel > 0)) return '';
  let best = '';
  let bestLvl = -1;
  for (let i = 0; i < route.length; i++) {
    const r = route[i];
    if (!r || !r.area || TOWN_RX.test(r.area)) continue;
    if (!(r.lvl < targetLevel) || r.lvl <= bestLvl) continue;
    if (avoidArea && arePhaseVariantAreas(r.area, avoidArea)) continue;
    if (!waypoints.has(r.area) || (visited && !visited.has(r.area))) continue;
    best = r.area;
    bestLvl = r.lvl;
  }
  return best;
}
