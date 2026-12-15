export const TIER_SEASONAL = 1;
export const TIER_SIDE_BOSS = 2;
export const TIER_BONUS = 3;
export const TIER_SIDE_ZONE = 4;
export const TIER_EXIT = 5;
export const SEALED_GOAL_RADIUS = 6;

const NEVER_DROP_CATEGORY = /^(transition|monster|npc|waypoint|checkpoint)$/i;
const NEVER_SEAL_KIND = /^(waypoint|checkpoint|areatransition|transition|npc|monster|player|worlditem|hazard)$/i;

function better(a, b) {
  if (a.tier !== b.tier) return a.tier < b.tier;
  if (a.priority !== b.priority) return a.priority > b.priority;
  if (Math.abs(a.distSq - b.distSq) > 1e-6) return a.distSq < b.distSq;
  return a.id < b.id;
}

export function rankObjectives(cands, px, py, completedIds = null) {
  if (!Array.isArray(cands) || cands.length === 0) return [];
  const best = new Map();
  for (const c of cands) {
    if (!c || c.completed) continue;
    const id = String(c.id ?? '').trim();
    if (!id || (completedIds && completedIds.has(id))) continue;
    if (!Number.isFinite(c.x) || !Number.isFinite(c.y)) continue;
    const tier = Number.isFinite(c.tier) ? Math.min(TIER_EXIT, Math.max(TIER_SEASONAL, c.tier | 0)) : TIER_BONUS;
    const dx = c.x - px;
    const dy = c.y - py;
    let distSq = dx * dx + dy * dy;
    if (!Number.isFinite(distSq)) distSq = Number.MAX_VALUE;
    const r = { id, x: c.x, y: c.y, tier, priority: Number(c.priority) || 0, distSq, category: c.category || '' };
    const cur = best.get(id);
    if (!cur || better(r, cur)) best.set(id, r);
  }
  const out = Array.from(best.values());
  out.sort((a, b) => (better(a, b) ? -1 : better(b, a) ? 1 : 0));
  return out;
}

export function dropSealedObjectives(cands, objects, radius = SEALED_GOAL_RADIUS) {
  if (!Array.isArray(cands)) return [];
  if (!Array.isArray(objects) || objects.length === 0) return cands.slice();
  const barriers = [];
  const sealedLandmarks = [];
  const sealedIds = new Set();
  for (const o of objects) {
    if (!o || !Number.isFinite(o.x) || !Number.isFinite(o.y)) continue;
    const kind = String(o.kind || '');
    if (NEVER_SEAL_KIND.test(kind)) continue;
    const awake = o.awake !== false;
    let closedBarrier = false;
    if (/^door$/i.test(kind) && o.opened !== true && o.blocked !== false && o.targetable !== true) {
      if (awake || o.blocked === true || o.targetable === false) closedBarrier = true;
    }
    const untargetable = o.targetable === false;
    if (!closedBarrier && !untargetable) continue;
    if (closedBarrier) barriers.push(o);
    if (untargetable) {
      if (/^questobject$/i.test(kind) && o.scenery) continue;
      if (o.id !== undefined && o.id !== null) sealedIds.add('obj:' + o.id + ':' + kind);
      if (o.altar || /^questobject$/i.test(kind)) sealedLandmarks.push(o);
    }
  }
  if (barriers.length === 0 && sealedLandmarks.length === 0 && sealedIds.size === 0) return cands.slice();
  const out = [];
  for (const c of cands) {
    if (!c) continue;
    const id = String(c.id ?? '');
    if (NEVER_DROP_CATEGORY.test(String(c.category || '')) || (id.startsWith('obj:') && id.endsWith(':Waypoint'))) {
      out.push(c);
      continue;
    }
    let drop = sealedIds.has(id);
    for (let i = 0; !drop && i < barriers.length; i++) {
      if (Math.hypot(c.x - barriers[i].x, c.y - barriers[i].y) <= radius) drop = true;
    }
    if (!drop && !id.startsWith('obj:')) {
      for (let i = 0; !drop && i < sealedLandmarks.length; i++) {
        if (Math.hypot(c.x - sealedLandmarks[i].x, c.y - sealedLandmarks[i].y) <= radius) drop = true;
      }
    }
    if (!drop) out.push(c);
  }
  return out;
}
