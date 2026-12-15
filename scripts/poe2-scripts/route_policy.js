export function destinationKey(kind, x, y, cellSize = 24) {
  const safeKind =
    String(kind || 'walk')
      .trim()
      .toLowerCase() || 'walk';
  const parsedCell = Number(cellSize);
  const cell = Math.max(1, Number.isFinite(parsedCell) && parsedCell > 0 ? parsedCell : 24);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return `${safeKind}:unknown`;
  return `${safeKind}:${Math.round(x / cell)}:${Math.round(y / cell)}`;
}

function pointSegmentDistance(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 <= 0.0001) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

export function distanceToRemainingPath(pointX, pointY, path, startIndex, originX, originY, maxSegments = 96) {
  if (!Number.isFinite(pointX) || !Number.isFinite(pointY)) return Infinity;
  if (!Array.isArray(path) || path.length === 0) return Infinity;
  const from = Math.max(0, Math.min(path.length - 1, Math.trunc(Number(startIndex) || 0)));
  let ax = originX;
  let ay = originY;
  let best = Infinity;
  let used = 0;
  let seenPoint = false;

  for (let i = from; i < path.length && used < maxSegments; i++) {
    const p = path[i];
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    seenPoint = true;
    if (!Number.isFinite(ax) || !Number.isFinite(ay)) {
      ax = p.x;
      ay = p.y;
      continue;
    }
    used++;
    best = Math.min(best, pointSegmentDistance(pointX, pointY, ax, ay, p.x, p.y));
    ax = p.x;
    ay = p.y;
  }
  if (!Number.isFinite(best) && seenPoint && Number.isFinite(ax) && Number.isFinite(ay)) {
    return Math.hypot(pointX - ax, pointY - ay);
  }
  return best;
}

export function isPointOnCommittedRoute({
  pointX,
  pointY,
  playerX,
  playerY,
  targetX,
  targetY,
  path,
  startIndex = 0,
  maxDetour = 120,
  maxPointDistance = 220,
}) {
  if (!Number.isFinite(pointX) || !Number.isFinite(pointY) || !Number.isFinite(playerX) || !Number.isFinite(playerY)) {
    return false;
  }
  const safeMaxDetour = Number.isFinite(Number(maxDetour)) ? Math.max(0, Number(maxDetour)) : 120;
  const distToPlayer = Math.hypot(pointX - playerX, pointY - playerY);
  if (!Number.isFinite(maxPointDistance) || distToPlayer > maxPointDistance) return false;

  const pathDistance = distanceToRemainingPath(pointX, pointY, path, startIndex, playerX, playerY);
  if (Number.isFinite(pathDistance)) return pathDistance <= safeMaxDetour;

  if (!Number.isFinite(targetX) || !Number.isFinite(targetY)) return false;
  const routeX = targetX - playerX;
  const routeY = targetY - playerY;
  const routeLen2 = routeX * routeX + routeY * routeY;
  if (routeLen2 < 1) return distToPlayer <= safeMaxDetour;

  const routeLen = Math.sqrt(routeLen2);
  const rawT = ((pointX - playerX) * routeX + (pointY - playerY) * routeY) / routeLen2;
  const along = rawT * routeLen;
  const maxOverhang = Math.min(safeMaxDetour, 25);
  if (along < -maxOverhang || along > routeLen + maxOverhang) return false;
  const clampedT = Math.max(0, Math.min(1, rawT));
  const segDist = Math.hypot(pointX - (playerX + routeX * clampedT), pointY - (playerY + routeY * clampedT));
  return segDist <= safeMaxDetour;
}

export function nativePathBlocksCoarseFallback({
  path,
  fromX,
  fromY,
  targetX,
  targetY,
  arrivalThreshold = 30,
  endpointRadius = 24,
}) {
  if (!Array.isArray(path) || path.length === 0) return false;
  let end = null;
  for (let i = path.length - 1; i >= 0; i--) {
    const point = path[i];
    if (point && Number.isFinite(point.x) && Number.isFinite(point.y)) {
      end = point;
      break;
    }
  }
  if (
    !end ||
    !Number.isFinite(fromX) ||
    !Number.isFinite(fromY) ||
    !Number.isFinite(targetX) ||
    !Number.isFinite(targetY)
  ) {
    return false;
  }
  const targetDistance = Math.hypot(end.x - targetX, end.y - targetY);
  const startDistance = Math.hypot(end.x - fromX, end.y - fromY);
  const safeArrival = Number.isFinite(Number(arrivalThreshold)) ? Number(arrivalThreshold) : 30;
  const safeEndpoint = Number.isFinite(Number(endpointRadius)) ? Number(endpointRadius) : 24;
  return targetDistance > Math.max(40, safeArrival) && startDistance <= Math.max(8, safeEndpoint);
}
