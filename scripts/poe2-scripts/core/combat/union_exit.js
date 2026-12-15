export const UNION_EXIT_HEADINGS = 16;
const HIT_AT_TOLERANCE_MS = 100;

function distPointToSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export function zoneContains(z, x, y, margin = 0) {
  if (!z) return false;
  if (Number.isFinite(z.beamStartX) && Number.isFinite(z.beamEndX)) {
    const hw = (Number(z.beamHalfWidth) || 55) + margin;
    return distPointToSeg(x, y, z.beamStartX, z.beamStartY, z.beamEndX, z.beamEndY) <= hw;
  }
  if (Number.isFinite(z.impactX) && Number.isFinite(z.impactY) && Number.isFinite(z.radius)) {
    return Math.hypot(x - z.impactX, y - z.impactY) <= z.radius + margin;
  }
  return false;
}

function sourceKey(z) {
  const s = z?.sourceId ?? z?.entityId;
  return s === undefined || s === null || s === 0 || s === '' ? null : s;
}

export function collectUnionZones(h, hazards, px, py) {
  const key = sourceKey(h);
  const out = [h];
  if (key === null || !Array.isArray(hazards)) return out;
  const eta = Number(h.etaMs);
  for (let i = 0; i < hazards.length; i++) {
    const z = hazards[i];
    if (!z || z === h || sourceKey(z) !== key) continue;
    const ze = Number(z.etaMs);
    if (Number.isFinite(eta) && Number.isFinite(ze) && Math.abs(ze - eta) > HIT_AT_TOLERANCE_MS) continue;
    if (zoneContains(z, px, py)) out.push(z);
  }
  return out;
}

export function unionExitDistance(px, py, zones, maxDist, step, margin = 0, headings = UNION_EXIT_HEADINGS) {
  if (!Array.isArray(zones) || zones.length === 0) return 0;
  const st = Math.max(1e-3, Number(step) || 1);
  let best = Infinity;
  for (let k = 0; k < headings; k++) {
    const a = (k / headings) * Math.PI * 2;
    const cx = Math.cos(a);
    const cy = Math.sin(a);
    for (let d = st; d <= maxDist + 1e-9 && d < best; d += st) {
      const x = px + cx * d;
      const y = py + cy * d;
      let inside = false;
      for (let i = 0; i < zones.length; i++) {
        if (zoneContains(zones[i], x, y, margin)) {
          inside = true;
          break;
        }
      }
      if (!inside) {
        best = d;
        break;
      }
    }
  }
  return best;
}
