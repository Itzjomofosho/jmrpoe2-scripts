export const BOSS_ABSENT_FALLBACK_MS = 30000;
export const BOSS_NEAR_LAST_CELLS = 85;
export const ARENA_DOOR_RX = /bossforcefielddoor|BossForceField|ArenaBlocker|BossArenaDoor/i;
export const ARENA_DOOR_RESPAWN_GRACE_MS = 3000;

export function isObservedBossDeath(e, bossTargetId, bossRx) {
  if (!e) return false;
  const hpMax = Number(e.healthMax);
  const hpCur = Number(e.healthCurrent);
  const dead = e.isAlive === false || e.isDead === true || (Number.isFinite(hpCur) && hpMax > 0 && hpCur <= 0);
  if (!dead) return false;
  if (bossTargetId > 0 && e.id === bossTargetId) return true;
  if (!bossRx || !(hpMax > 0)) return false;
  return bossRx.test(`${e.path || ''} ${e.name || ''} ${e.renderName || ''}`);
}

export function bossKillVerdict(s) {
  if (s.killFlag === true) return 'credit-flag';
  if (s.observedDead) return 'credit-observed';
  if (s.dropOnGround) return 'credit-drop';
  if (s.killFlag === false) return 'clear';
  if (!s.nearLast) return 'clear';
  return s.absentMs >= BOSS_ABSENT_FALLBACK_MS ? 'credit-fallback' : 'wait';
}

export function arenaSealState(entities, player, arena, maxDoorDist = 120) {
  const out = { door: null, sealedIn: false, sealedOut: false };
  if (!Array.isArray(entities) || !player || !arena) return out;
  let bestD = Infinity;
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!e || !Number.isFinite(e.gridX) || !Number.isFinite(e.gridY)) continue;
    if (!ARENA_DOOR_RX.test(`${e.path || ''} ${e.name || ''}`)) continue;
    if (e.isOpen === true || e.isTargetable === false) continue;
    const d = Math.hypot(e.gridX - arena.x, e.gridY - arena.y);
    if (d <= maxDoorDist && d < bestD) {
      bestD = d;
      out.door = e;
    }
  }
  if (!out.door) return out;
  const pd = Math.hypot(player.gridX - arena.x, player.gridY - arena.y);
  out.sealedIn = pd < bestD;
  out.sealedOut = !out.sealedIn;
  return out;
}

export function targetReachableFromShelter(zone, target, reach) {
  if (!zone || !target) return true;
  return Math.hypot(target.gridX - zone.x, target.gridY - zone.y) <= zone.inner + Math.max(0, reach);
}

export function pointInsideShelter(zone, gx, gy) {
  if (!zone) return true;
  return Math.hypot(gx - zone.x, gy - zone.y) <= zone.inner;
}
