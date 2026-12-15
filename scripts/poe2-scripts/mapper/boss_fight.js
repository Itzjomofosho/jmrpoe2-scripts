import { poe2, POE2Cache, isPassiveBoneWallEntity, isEncounterDaemonEntity } from '../poe2_cache.js';
import { readEntityFacingYaw, isInGameMemorySafe } from '../core/offsets.js';
import { onSessionReset } from '../core/unified_menu_host.js';
import { buildDodgeRollPacket, buildInteractPacket, sendPacketSafe, isValidServerEntityId } from '../core/packets.js';
import { findInAreaEntryTransition } from '../core/world_navigator.js';
import { classifyBossBasicActionId } from '../core/geometry_attack_math.js';
import { SessionLedger } from '../core/session_ledger.js';
import { navV2Enabled } from '../core/nav/flags.js';
import { mapCompletionReceipt } from '../core/explore/map_done.js';
import { lifeFlaskRetreatActive, lifeFlaskRetreatPoint } from '../core/combat/survival_breakers.js';
import { matchBossArenaTiles, selectWalkableMarker } from '../core/tgt_radar.js';
import { directGridDeltas, isBackwardLeapHoldingMove } from '../rotation_builder.js';
import { MI } from '../movement_intents.js';
import { MB } from '../movement_broker.js';
import { isAbyssBossArea, ABYSS_SUBAREA_RX, getMapBossNames } from '../generated/world_areas_db.js';
import { mapObjectiveExists, mapObjectiveComplete, hasOutstandingObjectives } from './mechanics/map_events.js';
import { S, STATE, MOV, log, setState, registerResetHook } from './state.js';
import { registerDeadlineShift, shiftTime } from '../core/session/clock.js';

const _retreatPt = { x: 0, y: 0 };

const ORBIT_RECALC_MS = 550;
const BOSS_ARENA_RETRY_MS = 4000;
const BOSS_STALL_ABANDON_MS = 45000;
const BOSS_INVULN_MAX_GRACE_MS = 90000;

const NON_MAP_BOSS_UNIQUE_RX =
  /RogueExile|TormentedSpirit|AbyssalSpirit|Azmeri|Wisp|Expedition.*Unique|Mercenary|Strongbox|DarknessDaemon|BitterGuyWifeChasingDaemon|DeliriumSkillDaemonMonster/i;
const VOID_SUBAREA_BOSS_RX = /AbyssBoss|Lightless|Kulemak|DarkDomain/i;
const BOSS_INVULN_BUFF_RX =
  /abyss_lightless_well_immune|invulnerab|cannot_be_damaged|phase_transition|burrow|submerge|untargetable|damage_immunity/i;
const AMANAMU_VOID_IMMUNE_RX = /abyss_lightless_well_immune/i;
const LANDMARK_NOISE_PATH_RX = /Portal|Waypoint|Stash|Hideout|Town|NPC|Vendor|Quest|Sanctuary/i;
const BOSS_ARENA_SEAL_RX =
  /BossForceFieldDoor|BossArenaDoor|ArenaForceField|BossBarrier|ArenaBarrier|BossWall|BossSealDoor|GraveyardArenaExitDoor|GraveyardArenaDoorBlocker/i;
const BOSS_SWING_REACH_RULES = Object.freeze([
  { re: /arbiter\s+of\s+ash|arbiter/i, reach: 45 },
  { re: /kulemak|vessel\s+of\s+kulemak/i, reach: 44 },
  { re: /xesht|zalmarath|colossus|DeliriumDemonBossFinal|kosis/i, reach: 42 },
  {
    re: /LeagueExpeditionNew\/Olroth|\bolroth\b|amanamu|zarokh|ChimeraUltimatumBoss|uxmal|MutantBird2|bahlak/i,
    reach: 40,
  },
  {
    re: /king\s+in\s+the\s+mists|trialmaster|FaridunOlroth|azmadi|DeliriumDemonBossPhysical|omniphobia|PrisonerBoss|TwilightOrderOverlord|KaruiCaptainBoss/i,
    reach: 38,
  },
  {
    re: /draven|executioner|count\s+geonor|doryani|SentinelMaceBoss|SentinelUnarmedBoss|SirenBoss|YamaBoss|FrozenOneBoss|EzomyteReaperBoss/i,
    reach: 36,
  },
  { re: /crowbell|jiquani|viper\s+napuatzi|blackjaw/i, reach: 34 },
]);
const BOSS_STANDOFF_MARGIN_GRID = 8;

export function resolveBossSwingReach(bossEntity) {
  if (!bossEntity) return 28;
  const hay = `${bossEntity.renderName || ''} ${bossEntity.name || ''} ${bossEntity.baseEntityPath || ''} ${bossEntity.path || ''}`;
  let catalogReach = 0;
  for (let i = 0; i < BOSS_SWING_REACH_RULES.length; i++) {
    if (BOSS_SWING_REACH_RULES[i].re.test(hay)) {
      catalogReach = BOSS_SWING_REACH_RULES[i].reach;
      break;
    }
  }
  const boundsW = Math.max(Number(bossEntity.boundsX) || 0, Number(bossEntity.boundsY) || 0);
  const boundsGrid = boundsW > 0 ? Math.round((boundsW * 2.1 + 95) / (250.0 / 23.0)) : 0;
  const base = Math.max(26, catalogReach, boundsGrid);
  return Math.max(26, Math.min(50, base));
}

export function computeBossStandoffBand(bossEntity, settings = null) {
  const cfg = settings || S.settings || {};
  const swingReach = resolveBossSwingReach(bossEntity);
  const configuredRange = Number(cfg.bossMeleeRange) || 38;
  const isRangedKite = Boolean(cfg.kiteDuringBossFight || cfg.kiteBoss) || configuredRange >= 34;

  if (!isRangedKite) {
    const engage = Math.max(20, Math.min(48, configuredRange));
    return {
      swingReach,
      standoffMin: engage,
      approachEnter: engage + 12,
      kiteFrom: Math.max(16, engage - 8),
      orbitRadius: Math.max(36, Math.min(68, engage + 22)),
    };
  }

  const standoffMin = Math.max(30, Math.min(58, swingReach + BOSS_STANDOFF_MARGIN_GRID));
  return {
    swingReach,
    standoffMin,
    approachEnter: standoffMin + 14,
    kiteFrom: Math.max(22, swingReach - 2),
    orbitRadius: Math.max(44, Math.min(84, standoffMin + 12)),
  };
}

export function isBossArenaSealEntity(entity) {
  if (!entity) return false;
  const hay = `${entity.path || ''} ${entity.baseEntityPath || ''} ${entity.name || ''} ${entity.renderName || ''}`;
  if (!BOSS_ARENA_SEAL_RX.test(hay)) return false;
  if (entity.chestIsOpened === true || entity.isOpened === true || entity.isOpen === true) return false;
  if (entity.hiddenFromPlayer === true || entity.isBlocked === false) return false;
  return true;
}

const BOSS_ARENA_RESPAWN_SEAL_GRACE_MS = 3000;
const BOSS_OPENING_INTRO_MAX_MS = 15000;
const BOSS_OPENING_INTRO_MARGIN_MS = 750;
const BOSS_OPENING_INTRO_ACTION_RX = /ChangeToStance[1-5](?:Immediate)?|Emerge[23]?|CTS1BossFightStart/i;
const BOSS_PHASE_ACTION_RX = /ChangeToStance[1-5](?:Immediate)?|Emerge[23]?|ShapeShift|Transform|CTS1BossFightStart/i;

export function isBossPhaseTransitionActive(boss) {
  if (!boss || boss.isAlive === false || boss.isDead === true) return false;
  const hiddenOrImmune = boss.isTargetable === false || boss.isHiddenMonster === true || boss.cannotBeDamaged === true;
  if (!hiddenOrImmune) return false;
  const actName = String(boss.currentActionName || boss.actionSkillName || boss.actionName || boss.animationName || '');
  if (actName && BOSS_PHASE_ACTION_RX.test(actName)) return true;
  const basicKind = classifyBossBasicActionId(
    boss.currentActionTypeId ?? boss.currentActionId ?? boss.activeSkillId ?? boss.currentSkillId ?? 0
  );
  return basicKind === 'emerge' || basicKind.startsWith('stance_');
}

export function isBossOpeningIntroActive(boss, areaKey, now = Date.now()) {
  if (!boss || !isValidServerEntityId(boss.id) || S.bossDead) {
    return { active: false, remainMs: 0, until: 0 };
  }
  if (boss.isAlive === false || boss.isDead === true) {
    return { active: false, remainMs: 0, until: 0 };
  }
  const hp = Number(boss.healthCurrent ?? boss.hp ?? NaN);
  const maxHp = Number(boss.healthMax ?? boss.maxHp ?? NaN);
  if (!Number.isFinite(hp) || !Number.isFinite(maxHp) || hp <= 0 || hp !== maxHp) {
    return { active: false, remainMs: 0, until: 0 };
  }
  if (boss.isTargetable === false) {
    return { active: false, remainMs: 0, until: 0 };
  }
  const hiddenOrImmune = boss.isHiddenMonster === true || boss.cannotBeDamaged === true;
  if (!hiddenOrImmune) {
    return { active: false, remainMs: 0, until: 0 };
  }
  const actName = String(boss.currentActionName || boss.actionSkillName || boss.actionName || boss.animationName || '');
  const basicKind = classifyBossBasicActionId(
    boss.currentActionTypeId ?? boss.currentActionId ?? boss.activeSkillId ?? boss.currentSkillId ?? 0
  );
  if (!BOSS_OPENING_INTRO_ACTION_RX.test(actName) && basicKind !== 'emerge' && !basicKind.startsWith('stance_')) {
    return { active: false, remainMs: 0, until: 0 };
  }

  let leftSec = NaN;
  const lenSec = Number(boss.animationLengthSec);
  const durSec = Number(boss.animationDuration);
  const prog = Number(boss.animationProgress);
  if (Number.isFinite(lenSec) && lenSec > 0 && lenSec <= 30 && Number.isFinite(prog) && prog > 0 && prog < 1) {
    leftSec = lenSec * (1 - prog);
  } else if (
    Number.isFinite(durSec) &&
    durSec > 0 &&
    durSec <= 30 &&
    Number.isFinite(prog) &&
    prog > 0 &&
    prog < durSec
  ) {
    leftSec = durSec - prog;
  }
  if (!Number.isFinite(leftSec) || leftSec <= 0) {
    return { active: false, remainMs: 0, until: 0 };
  }

  const areaTag = String(areaKey ?? S.lastAreaId ?? '');
  const bossTag = String(boss.renderName || boss.name || boss.baseEntityPath || boss.id);
  const scene = S._bossOpeningScene;
  if (!scene || scene.areaKey !== areaTag || scene.bossKey !== bossTag) {
    const waitMs = Math.min(BOSS_OPENING_INTRO_MAX_MS, Math.round(leftSec * 1000) + BOSS_OPENING_INTRO_MARGIN_MS);
    S._bossOpeningScene = { areaKey: areaTag, bossKey: bossTag, until: now + waitMs };
  }
  const until = S._bossOpeningScene.until;
  const remainMs = Math.max(0, until - now);
  return { active: now < until, remainMs, until };
}

function isBossArenaSealDoorOpened(entity) {
  if (!entity) return false;
  const hay = `${entity.path || ''} ${entity.baseEntityPath || ''} ${entity.name || ''} ${entity.renderName || ''}`;
  if (!BOSS_ARENA_SEAL_RX.test(hay)) return false;
  return (
    entity.chestIsOpened === true || entity.isOpened === true || entity.isOpen === true || entity.isBlocked === false
  );
}

export function isPlayerOppositeClosedDoorFromBoss(door, player, boss) {
  if (!door || !player || !boss) return false;
  if (
    !Number.isFinite(door.gridX) ||
    !Number.isFinite(door.gridY) ||
    !Number.isFinite(player.gridX) ||
    !Number.isFinite(player.gridY) ||
    !Number.isFinite(boss.gridX) ||
    !Number.isFinite(boss.gridY)
  ) {
    return false;
  }
  const pdx = player.gridX - door.gridX;
  const pdy = player.gridY - door.gridY;
  const bdx = boss.gridX - door.gridX;
  const bdy = boss.gridY - door.gridY;
  if (Math.hypot(pdx, pdy) < 6 || Math.hypot(bdx, bdy) < 6) return false;
  return pdx * bdx + pdy * bdy < 0;
}

export function updateBossArenaSealLatch(entities, player, now = Date.now()) {
  if (S.bossDead) {
    S.arenaSealLatchedAt = 0;
    S.bossArenaSealed = false;
    return false;
  }
  if (S.lastRespawnAt > 0 && now >= S.lastRespawnAt && now - S.lastRespawnAt < BOSS_ARENA_RESPAWN_SEAL_GRACE_MS) {
    S.arenaSealLatchedAt = 0;
    S.bossArenaSealed = false;
    return false;
  }
  const list = Array.isArray(entities) ? entities : [];
  for (let i = 0; i < list.length; i++) {
    if (isBossArenaSealDoorOpened(list[i])) {
      S.arenaSealLatchedAt = 0;
      S.bossArenaSealed = false;
      return false;
    }
  }
  const info = detectSealedBossArena(list, player, 180);
  if (info.sealed) {
    if (!S.arenaSealLatchedAt) {
      let liveBoss = null;
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        if (!e || e.isLocalPlayer || e.isDead === true || e.isAlive === false) continue;
        if (Number(e.healthMax) > 0 && Number(e.healthCurrent ?? 1) <= 0) continue;
        if (
          e.entityType !== 'Monster' ||
          e.entitySubtype === 'MonsterFriendly' ||
          e.isHostile === false ||
          e.reaction === 1 ||
          e.isFriendly === true ||
          e.isAllied === true ||
          e.isMine === true
        ) {
          continue;
        }
        if (isPassiveBoneWallEntity(e) || isEncounterDaemonEntity(e) || isLikelyNonMapBossUnique(e)) continue;
        if (e.rarity >= 3 || e.isBoss === true) {
          liveBoss = e;
          break;
        }
      }
      if (liveBoss && isPlayerOppositeClosedDoorFromBoss(info, player, liveBoss)) {
        const bossIdle = !liveBoss.hasActiveAction && !liveBoss.isAnimationPlaying;
        const recentRespawn = S.lastRespawnAt > 0 && now >= S.lastRespawnAt && now - S.lastRespawnAt < 15000;
        if (bossIdle || recentRespawn) {
          S.bossArenaSealed = false;
          return false;
        }
      }
      S.arenaSealLatchedAt = now;
    }
    S.bossArenaSealed = true;
    return true;
  }
  if (S.arenaSealLatchedAt > 0) {
    S.bossArenaSealed = true;
    return true;
  }
  S.bossArenaSealed = false;
  return false;
}

export function detectSealedBossArena(entities, player, maxDist = 180) {
  const list = Array.isArray(entities) ? entities : [];
  const px = Number.isFinite(player?.gridX) ? player.gridX : NaN;
  const py = Number.isFinite(player?.gridY) ? player.gridY : NaN;
  let best = null;
  let bestD = Infinity;
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (!isBossArenaSealEntity(e)) continue;
    let d = 0;
    if (Number.isFinite(px) && Number.isFinite(py)) {
      if (!Number.isFinite(e.gridX) || !Number.isFinite(e.gridY)) continue;
      d = Math.hypot(e.gridX - px, e.gridY - py);
      if (d > maxDist) continue;
    }
    if (d < bestD) {
      bestD = d;
      best = e;
    }
  }
  if (!best) return { sealed: false, doorId: 0, dist: Infinity, gridX: NaN, gridY: NaN };
  return {
    sealed: true,
    doorId: Number(best.id) || 0,
    dist: Math.round(bestD),
    gridX: Number.isFinite(best.gridX) ? Math.round(best.gridX) : NaN,
    gridY: Number.isFinite(best.gridY) ? Math.round(best.gridY) : NaN,
  };
}

export function normalizeRad(rad) {
  const a = Number(rad);
  if (!Number.isFinite(a)) return 0;
  const twoPi = Math.PI * 2;
  let wrapped = ((((a + Math.PI) % twoPi) + twoPi) % twoPi) - Math.PI;
  if (wrapped <= -Math.PI) wrapped += twoPi;
  return wrapped;
}

function _bossRawWalkProbe(qx, qy) {
  try {
    return Boolean(poe2.isWalkable(qx, qy));
  } catch (_) {
    return true;
  }
}

function isGridWalkableFast(gx, gy) {
  if (POE2Cache.inLoadingTransition || (poe2 && !isInGameMemorySafe(poe2))) return false;
  const fx = Math.floor(gx);
  const fy = Math.floor(gy);
  const hasNative = typeof poe2?.isWalkable === 'function';
  if (!hasNative) return true;
  const cache = S.fogCache && S.fogCache !== POE2Cache.sharedFogWalkCache ? S.fogCache : null;
  if (cache && typeof cache.isWalkable === 'function') {
    try {
      const p = POE2Cache.getPlayer ? POE2Cache.getPlayer() : null;
      const px = Number.isFinite(p?.gridX) ? p.gridX : fx;
      const py = Number.isFinite(p?.gridY) ? p.gridY : fy;
      return Boolean(cache.isWalkable(fx, fy, px, py, _bossRawWalkProbe));
    } catch (_) {}
  }
  if (typeof POE2Cache.isWalkableCached === 'function') {
    return Boolean(POE2Cache.isWalkableCached(fx, fy, poe2));
  }
  return _bossRawWalkProbe(fx, fy);
}

const CLEARANCE_DIRS = Object.freeze([10, 0, -10, 0, 0, 10, 0, -10, 10, 10, 10, -10, -10, 10, -10, -10]);

export function quickClearanceScore(gx, gy) {
  if (!Number.isFinite(gx) || !Number.isFinite(gy)) return 0;
  let score = 0;
  const fx = Math.floor(gx);
  const fy = Math.floor(gy);
  try {
    if (!isGridWalkableFast(fx, fy)) return 0;
    for (let i = 0; i < 16; i += 2) {
      if (isGridWalkableFast(fx + CLEARANCE_DIRS[i], fy + CLEARANCE_DIRS[i + 1])) score++;
    }
  } catch (_) {
    return 4;
  }
  return score;
}

export function getEntityFacingRad(entity) {
  return readEntityFacingYaw(entity);
}

export function fightPointInArena(gx, gy) {
  if (!Number.isFinite(gx) || !Number.isFinite(gy)) return false;
  if (!S.arenaShell || !Number.isFinite(S.arenaShell.cx) || !Number.isFinite(S.arenaShell.cy)) {
    return true;
  }
  const maxR = Number(S.arenaShell.radius || 140);
  return Math.hypot(gx - S.arenaShell.cx, gy - S.arenaShell.cy) <= maxR;
}

export function updateArenaShell(bossEntity) {
  if (!bossEntity || !Number.isFinite(bossEntity.gridX) || !Number.isFinite(bossEntity.gridY)) return;
  if (!S.arenaShell) {
    S.arenaShell = {
      cx: bossEntity.gridX,
      cy: bossEntity.gridY,
      radius: 135,
    };
    return;
  }
  const drift = Math.hypot(bossEntity.gridX - S.arenaShell.cx, bossEntity.gridY - S.arenaShell.cy);
  if (drift > S.arenaShell.radius * 0.6) {
    S.arenaShell.cx = S.arenaShell.cx * 0.65 + bossEntity.gridX * 0.35;
    S.arenaShell.cy = S.arenaShell.cy * 0.65 + bossEntity.gridY * 0.35;
  }
}

export function recordBossWaypointOnce(wx, wy) {
  if (!Number.isFinite(wx) || !Number.isFinite(wy)) return;
  const last = S.bossFightRecentWaypoints[S.bossFightRecentWaypoints.length - 1];
  if (last && Math.hypot(last.x - wx, last.y - wy) < 2) return;
  S.bossFightRecentWaypoints.push({ x: Math.round(wx), y: Math.round(wy) });
  if (S.bossFightRecentWaypoints.length > 10) {
    S.bossFightRecentWaypoints.shift();
  }
}

export function pickLargeOrbitWaypoint(playerGX, playerGY, bossGX, bossGY, bossEntity = null) {
  if (
    !Number.isFinite(playerGX) ||
    !Number.isFinite(playerGY) ||
    !Number.isFinite(bossGX) ||
    !Number.isFinite(bossGY)
  ) {
    return null;
  }

  const baseAngle = Math.atan2(playerGY - bossGY, playerGX - bossGX);
  const standoffBand = bossEntity ? computeBossStandoffBand(bossEntity, S.settings) : null;
  const orbitR = standoffBand
    ? standoffBand.orbitRadius
    : Math.max(42, Math.min(82, S.settings.bossMeleeRange ? S.settings.bossMeleeRange + 32 : 58));
  const dir = S.bossOrbitDir >= 0 ? 1 : -1;

  const angleOffsets = [
    (dir * (65 * Math.PI)) / 180,
    (dir * (95 * Math.PI)) / 180,
    (-dir * (65 * Math.PI)) / 180,
    (dir * (135 * Math.PI)) / 180,
    (-dir * (110 * Math.PI)) / 180,
    (dir * (35 * Math.PI)) / 180,
  ];
  const radii = [orbitR, Math.max(30, orbitR - 14), orbitR + 14];

  let best = null;
  let bestScore = -Infinity;

  for (let ai = 0; ai < angleOffsets.length; ai++) {
    const ang = normalizeRad(baseAngle + angleOffsets[ai]);
    for (let ri = 0; ri < radii.length; ri++) {
      const r = radii[ri];
      const wx = Math.round(bossGX + Math.cos(ang) * r);
      const wy = Math.round(bossGY + Math.sin(ang) * r);
      if (!isGridWalkableFast(wx, wy) || !fightPointInArena(wx, wy)) continue;

      const clear = quickClearanceScore(wx, wy);
      if (clear < 3) continue;

      let recentPenalty = 0;
      for (let wi = 0; wi < S.bossFightRecentWaypoints.length; wi++) {
        const rw = S.bossFightRecentWaypoints[wi];
        if (Math.hypot(rw.x - wx, rw.y - wy) < 16) recentPenalty += 25;
      }
      const score = clear * 10 - recentPenalty - Math.abs(r - orbitR) * 0.25;
      if (score > bestScore) {
        bestScore = score;
        best = { x: wx, y: wy, gx: wx, gy: wy };
      }
    }
  }

  if (!best) {
    const tangentAngles = [
      normalizeRad(baseAngle + dir * (Math.PI * 0.5)),
      normalizeRad(baseAngle - dir * (Math.PI * 0.5)),
      normalizeRad(baseAngle + Math.PI),
    ];
    for (let ti = 0; ti < tangentAngles.length; ti++) {
      const ang = tangentAngles[ti];
      const wx = Math.round(playerGX + Math.cos(ang) * 32);
      const wy = Math.round(playerGY + Math.sin(ang) * 32);
      if (isGridWalkableFast(wx, wy) && fightPointInArena(wx, wy)) {
        best = { x: wx, y: wy, gx: wx, gy: wy };
        break;
      }
    }
  }

  if (best) {
    recordBossWaypointOnce(best.x, best.y);
  }
  return best;
}

function isDodgeRollCoolingDown(now) {
  if (now < (S.dodgeMoveSuppressUntil || 0)) return true;
  if (now < (POE2Cache.dodgeRollUntil || 0)) return true;
  return false;
}

export function sendDodgeRoll(dxOrObj, maybeDy, weaponIdx = 0) {
  try {
    if (POE2Cache.inLoadingTransition || (POE2Cache.emergencyExitUntil || 0) > Date.now()) return false;
    if (poe2 && !isInGameMemorySafe(poe2)) return false;
    let dx = dxOrObj;
    let dy = maybeDy;
    if (dxOrObj && typeof dxOrObj === 'object') {
      dx = dxOrObj.dx;
      dy = dxOrObj.dy;
    }
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return false;
    const pkt = buildDodgeRollPacket(Math.round(dx), Math.round(dy), weaponIdx);
    if (!pkt) return false;
    const ok = sendPacketSafe(poe2, pkt);
    if (ok) {
      const now = Date.now();
      POE2Cache.dodgeRollUntil = now + 520;
      POE2Cache.requestMovementLock?.('auto_dodge', 520, 100);
      S.dodgeMoveSuppressUntil = Math.max(S.dodgeMoveSuppressUntil || 0, now + 520);
      MB.set('dodge', 1);
      MB.gate('dodge', 1, now);
    }
    return ok;
  } catch (e) {
    log(`[Dodge] sendDodgeRoll error: ${e}`);
    return false;
  }
}

function executeBossDodgeToTarget(player, targetX, targetY, now, setRollKind = 'behind') {
  if (isDodgeRollCoolingDown(now)) return false;
  const dxGrid = targetX - player.gridX;
  const dyGrid = targetY - player.gridY;
  const dist = Math.hypot(dxGrid, dyGrid);
  if (!Number.isFinite(dist) || dist < 4) return false;

  const deltas = directGridDeltas(dxGrid, dyGrid, Math.max(18, Math.min(90, dist)));
  if (!deltas || !Number.isFinite(deltas.dx) || !Number.isFinite(deltas.dy)) return false;

  const weaponIdx = Number(player?.currentWeaponIndex || 0) & 1;
  const ok = sendDodgeRoll(deltas.dx, deltas.dy, weaponIdx);
  if (!ok) return false;

  if (setRollKind === 'emergency') S.lastBossEmergencyRollTime = now;
  else S.lastBossDodgeRollTime = now;

  S.bossDodgeLandingX = targetX;
  S.bossDodgeLandingY = targetY;
  S.bossDodgeLandingTime = now;
  S.dodgeMoveSuppressUntil = now + 520;
  S.lastMovePacketTime = now;
  S.lastStopPacketTime = now;
  return true;
}

export function tryBossDodgeRollBehind(player, bossEntity, now = Date.now()) {
  if (!S.settings.bossDodgeRollEnabled || !player || !bossEntity) return false;
  const isRangedBuild =
    Boolean(S.settings.kiteDuringBossFight || S.settings.kiteBoss) || (Number(S.settings.bossMeleeRange) || 0) > 25;
  if (isRangedBuild) return false;
  if (isDodgeRollCoolingDown(now)) return false;
  const localClear = quickClearanceScore(player.gridX, player.gridY);
  if (localClear <= 3) return false;
  if (S.bossFightEngagedAt > 0 && now - S.bossFightEngagedAt < 500) return false;
  if (now - S.lastBossDodgeRollTime < Math.max(500, S.settings.bossDodgeRollIntervalMs || 800)) return false;

  let facingRad = getEntityFacingRad(bossEntity);
  if (facingRad === null) {
    facingRad = Math.atan2(player.gridY - bossEntity.gridY, player.gridX - bossEntity.gridX);
  }

  const distToBoss = Math.hypot(player.gridX - bossEntity.gridX, player.gridY - bossEntity.gridY);
  let baseRadius = Math.max(20, Math.min(85, S.settings.bossDodgeRollDistance || 46));
  if (localClear <= 5) baseRadius = Math.min(baseRadius, 40);

  const behindRad = normalizeRad(facingRad + Math.PI);
  const minDeg = Math.max(0, Math.min(45, S.settings.bossDodgeBehindMinDeg || 6));
  const maxDeg = Math.max(minDeg, Math.min(70, S.settings.bossDodgeBehindMaxDeg || 20));

  const sideBiasScore = (sideSign) => {
    const a = behindRad + sideSign * ((28 * Math.PI) / 180);
    const b = behindRad + sideSign * ((44 * Math.PI) / 180);
    return (
      quickClearanceScore(
        bossEntity.gridX + Math.cos(a) * baseRadius * 0.9,
        bossEntity.gridY + Math.sin(a) * baseRadius * 0.9
      ) +
      quickClearanceScore(
        bossEntity.gridX + Math.cos(b) * baseRadius * 1.05,
        bossEntity.gridY + Math.sin(b) * baseRadius * 1.05
      )
    );
  };
  const preferredSide = sideBiasScore(-1) >= sideBiasScore(1) ? -1 : 1;

  if (distToBoss > 80) {
    const aroundBase = Math.atan2(player.gridY - bossEntity.gridY, player.gridX - bossEntity.gridX);
    let bestAround = null;
    let bestScore = -Infinity;
    for (const side of [preferredSide, -preferredSide]) {
      for (const off of [55, 75]) {
        const ang = normalizeRad(aroundBase + side * ((off * Math.PI) / 180));
        for (const r of [
          Math.max(34, Math.min(62, distToBoss * 0.78)),
          Math.max(30, Math.min(56, distToBoss * 0.66)),
        ]) {
          const lx = bossEntity.gridX + Math.cos(ang) * r;
          const ly = bossEntity.gridY + Math.sin(ang) * r;
          if (!isGridWalkableFast(lx, ly) || !fightPointInArena(lx, ly)) continue;
          const clear = quickClearanceScore(lx, ly);
          if (clear < 4) continue;
          const score =
            clear * 11 - Math.hypot(lx - player.gridX, ly - player.gridY) * 0.18 + (side === preferredSide ? 10 : 0);
          if (score > bestScore) {
            bestScore = score;
            bestAround = { x: lx, y: ly, side };
          }
        }
      }
    }
    if (bestAround && executeBossDodgeToTarget(player, bestAround.x, bestAround.y, now, 'behind')) {
      S.bossOrbitDir = bestAround.side;
      return true;
    }
  }

  let bestLanding = null;
  let bestScore = -Infinity;
  const offsetsDeg = [
    0,
    preferredSide * minDeg,
    -preferredSide * minDeg,
    preferredSide * maxDeg,
    -preferredSide * maxDeg,
  ];
  const radii = [baseRadius, Math.max(22, baseRadius - 8)];

  for (const off of offsetsDeg) {
    const ang = normalizeRad(behindRad + (off * Math.PI) / 180);
    for (const r of radii) {
      const lx = bossEntity.gridX + Math.cos(ang) * r;
      const ly = bossEntity.gridY + Math.sin(ang) * r;
      if (!isGridWalkableFast(lx, ly) || !fightPointInArena(lx, ly)) continue;
      const clear = quickClearanceScore(lx, ly);
      if (clear < 3) continue;
      const travel = Math.hypot(lx - player.gridX, ly - player.gridY);
      const score = clear * 12 - travel * 0.25 - Math.abs(off) * 0.1;
      if (score > bestScore) {
        bestScore = score;
        bestLanding = { x: lx, y: ly };
      }
    }
  }

  if (bestLanding) {
    return executeBossDodgeToTarget(player, bestLanding.x, bestLanding.y, now, 'behind');
  }
  return false;
}

export function tryBossEmergencyRollOut(player, bossEntity, now = Date.now()) {
  if (!S.settings.bossDodgeRollEnabled || !player || !bossEntity) return false;
  if (
    !Number.isFinite(player.gridX) ||
    !Number.isFinite(player.gridY) ||
    !Number.isFinite(bossEntity.gridX) ||
    !Number.isFinite(bossEntity.gridY)
  ) {
    return false;
  }
  if (isDodgeRollCoolingDown(now)) return false;
  if (now - S.lastBossEmergencyRollTime < 1100) return false;

  const bx = bossEntity.gridX;
  const by = bossEntity.gridY;
  const awayBase = Math.atan2(player.gridY - by, player.gridX - bx);
  const currentDist = Math.hypot(player.gridX - bx, player.gridY - by);

  let best = null;
  let bestScore = -Infinity;
  for (const offDeg of [0, 28, -28, 56, -56, 84, -84]) {
    const ang = normalizeRad(awayBase + (offDeg * Math.PI) / 180);
    for (const r of [48, 36]) {
      const lx = player.gridX + Math.cos(ang) * r;
      const ly = player.gridY + Math.sin(ang) * r;
      if (!isGridWalkableFast(lx, ly) || !fightPointInArena(lx, ly)) continue;
      const nextDist = Math.hypot(lx - bx, ly - by);
      if (nextDist < currentDist - 6) continue;
      const clear = quickClearanceScore(lx, ly);
      const score = clear * 12 + (nextDist - currentDist) * 0.6 - Math.abs(offDeg) * 0.15;
      if (score > bestScore) {
        bestScore = score;
        best = { x: lx, y: ly };
      }
    }
  }

  return best ? executeBossDodgeToTarget(player, best.x, best.y, now, 'emergency') : false;
}

export function getBossArenaCentroid() {
  if (POE2Cache.inLoadingTransition || (poe2 && !isInGameMemorySafe(poe2))) {
    return null;
  }
  const ac = POE2Cache.getAreaChangeCount ? POE2Cache.getAreaChangeCount() : 0;
  if (ac !== S._bossArenaArea) {
    S._bossArenaCentroid = null;
    S._bossArenaArea = ac;
    S.bossArenaScanAt = 0;
    S.bossArenaRetryAt = 0;
  }
  if (S._bossArenaCentroid && typeof S._bossArenaCentroid === 'object') {
    return S._bossArenaCentroid;
  }

  const now = Date.now();
  if (S.bossArenaRetryAt && now < S.bossArenaRetryAt) {
    return null;
  }
  S.bossArenaScanAt = now;
  S.bossArenaRetryAt = now + BOSS_ARENA_RETRY_MS;

  try {
    const res = matchBossArenaTiles(poe2);
    if (res && Number.isFinite(res.gx) && Number.isFinite(res.gy)) {
      let sx = Math.round(res.gx);
      let sy = Math.round(res.gy);
      if (!res.snapped && !isGridWalkableFast(sx, sy)) {
        const snapped = selectWalkableMarker(sx, sy, (x, y) => isGridWalkableFast(x, y), 20);
        if (snapped && Number.isFinite(snapped.x) && Number.isFinite(snapped.y)) {
          sx = snapped.x;
          sy = snapped.y;
        }
      }
      const size = Number.isFinite(res.size) ? res.size : Number.isFinite(res.tileCount) ? res.tileCount : 1;
      S._bossArenaCentroid = { gx: sx, gy: sy, size, name: res.label || 'BossArena' };
      return S._bossArenaCentroid;
    }
  } catch (_) {}

  return null;
}

function isUsableExploreIcon(ic) {
  if (!ic || ic.hidden || ic.isCompleted === true || ic.completed === true) return false;
  if (!Number.isFinite(ic.gridX) || !Number.isFinite(ic.gridY)) return false;
  if (ic.iconType === 4 || ic.iconType === 10 || ic.iconType === 624) return false;
  const p = String(ic.path || ic.name || '');
  if (p && LANDMARK_NOISE_PATH_RX.test(p)) return false;
  return true;
}

export function getExploreLandmark(player) {
  if (!player) return null;
  if (POE2Cache.inLoadingTransition || (poe2 && !isInGameMemorySafe(poe2))) return null;
  const now = Date.now();

  if (S._exLmKey && Number.isFinite(S._exLmX) && Number.isFinite(S._exLmY)) {
    const activeD = Math.hypot(S._exLmX - player.gridX, S._exLmY - player.gridY);
    if (activeD < 45) {
      S._exLmSeen.add(S._exLmKey);
      S._exLmKey = null;
      S._exLmX = NaN;
      S._exLmY = NaN;
    } else {
      const lmDodgeRecent = S.dodgeMoveSuppressUntil > 0 && now - S.dodgeMoveSuppressUntil <= 1200;
      if (activeD < S._exLmBestD - 10 || (lmDodgeRecent && activeD > S._exLmBestD + 6)) {
        S._exLmBestD = activeD;
        S._exLmProgAt = now;
      }
      if (S._exLmProgAt && now - S._exLmProgAt > 18000) {
        S._exLmSeen.add(S._exLmKey);
        S._exLmKey = null;
        S._exLmX = NaN;
        S._exLmY = NaN;
      } else {
        return { gx: S._exLmX, gy: S._exLmY };
      }
    }
  }

  if (S._exLmCallAt && now - S._exLmCallAt < 1500) {
    return null;
  }
  S._exLmCallAt = now;

  try {
    const icons = typeof poe2?.getMinimapIcons === 'function' ? poe2.getMinimapIcons() || [] : [];
    const cands = [];
    for (let i = 0; i < icons.length; i++) {
      const ic = icons[i];
      if (!isUsableExploreIcon(ic)) continue;
      const d = Math.hypot(ic.gridX - player.gridX, ic.gridY - player.gridY);
      if (d < 240) continue;
      const key = `${Math.round(ic.gridX)}|${Math.round(ic.gridY)}`;
      if (S._exLmSeen.has(key)) continue;
      let fwd = 0;
      if (Number.isFinite(S._exLmDirX) && Number.isFinite(S._exLmDirY)) {
        fwd = ((ic.gridX - player.gridX) * S._exLmDirX + (ic.gridY - player.gridY) * S._exLmDirY) / (d || 1);
      }
      if (fwd < -0.2 && d > 300) continue;
      cands.push({ key, gx: Math.round(ic.gridX), gy: Math.round(ic.gridY), d, fwd });
    }
    if (!cands.length) return null;

    cands.sort((a, b) => Number(b.fwd > 0.2) - Number(a.fwd > 0.2) || a.d - b.d);
    const bestCand = cands[0];
    let sx = bestCand.gx;
    let sy = bestCand.gy;
    if (!isGridWalkableFast(sx, sy)) {
      const snapped = selectWalkableMarker(sx, sy, (x, y) => isGridWalkableFast(x, y), 20);
      if (snapped && Number.isFinite(snapped.x) && Number.isFinite(snapped.y)) {
        sx = snapped.x;
        sy = snapped.y;
      }
    }
    const isForward = bestCand.fwd > 0.2;
    const snapDist = Math.hypot(sx - player.gridX, sy - player.gridY);

    if (S._exLmKey !== bestCand.key) {
      log(`[Explore] landmark commit -> (${sx},${sy})${isForward ? ' [forward]' : ''}`);
      S._exLmProgAt = now;
      S._exLmBestD = snapDist;
    }
    S._exLmKey = bestCand.key;
    S._exLmX = sx;
    S._exLmY = sy;
    S._exLmDirX = (sx - player.gridX) / (snapDist || 1);
    S._exLmDirY = (sy - player.gridY) / (snapDist || 1);
    return { gx: sx, gy: sy };
  } catch (_) {
    return null;
  }
}

function getCurrentAreaInfo() {
  try {
    return POE2Cache.getArea
      ? POE2Cache.getArea()
      : typeof poe2?.getAreaInfo === 'function'
        ? poe2.getAreaInfo()
        : null;
  } catch (_) {
    return null;
  }
}

function isInBossSubArea(areaInfo) {
  const areaId = String(areaInfo?.areaId || '');
  return S.subAreaStack.length > 0 || isAbyssBossArea(areaInfo) || ABYSS_SUBAREA_RX.test(areaId);
}

function isLikelyNonMapBossUnique(m) {
  const corpus = `${m?.name || ''} ${m?.renderName || ''} ${m?.path || ''} ${m?.baseEntityPath || ''}`;
  return NON_MAP_BOSS_UNIQUE_RX.test(corpus);
}

function matchesAreaBossCatalog(m, areaInfo) {
  const known = getMapBossNames(areaInfo);
  if (!Array.isArray(known) || known.length === 0) return false;
  const hay = `${m?.renderName || ''} ${m?.name || ''} ${m?.baseEntityPath || ''} ${m?.path || ''}`.toLowerCase();
  for (let i = 0; i < known.length; i++) {
    const kn = String(known[i] || '').toLowerCase();
    if (kn && hay.includes(kn)) return true;
  }
  return false;
}

export function findLiveMapBoss(player, maxDistance = 240) {
  if (!player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) return null;
  if (POE2Cache.inLoadingTransition || (poe2 && !isInGameMemorySafe(poe2))) return null;
  try {
    const areaInfo = getCurrentAreaInfo();
    const inSubArea = isInBossSubArea(areaInfo);
    const scanDist = inSubArea ? Math.max(maxDistance, 280) : maxDistance;
    const mobs =
      POE2Cache.getEntities({
        type: 'Monster',
        aliveOnly: true,
        lightweight: true,
        includeBuffs: true,
        maxDistance: scanDist,
      }) || [];

    let bestBoss = null;
    let bestBossD = Infinity;
    let bestBossDamageable = false;
    for (let i = 0; i < mobs.length; i++) {
      const m = mobs[i];
      if (!m || !isValidServerEntityId(m.id) || m.isLocalPlayer) continue;
      if (m.isAlive === false || m.isDead === true || (Number.isFinite(m.healthCurrent) && m.healthCurrent <= 0)) {
        continue;
      }
      if (
        m.isHostile === false ||
        m.isFriendly === true ||
        m.isAllied === true ||
        m.isMine === true ||
        m.entityType === 'MonsterFriendly' ||
        m.entitySubtype === 'MonsterFriendly' ||
        m.reaction === 1
      ) {
        continue;
      }
      if (S.abandonedBossTargets.includes(m.id)) continue;
      if (!Number.isFinite(m.gridX) || !Number.isFinite(m.gridY)) continue;
      if (isPassiveBoneWallEntity(m) || isLikelyNonMapBossUnique(m)) continue;

      const isExplicitVoidBoss =
        inSubArea &&
        ((S.voidBossId && m.id === S.voidBossId) ||
          VOID_SUBAREA_BOSS_RX.test(String(m.baseEntityPath || m.path || m.name || '')) ||
          VOID_SUBAREA_BOSS_RX.test(String(m.renderName || '')));

      if (!isExplicitVoidBoss && (m.rarity || 0) < 3) continue;

      if (!inSubArea && !isExplicitVoidBoss) {
        const now = Date.now();
        const hasBossObj = mapObjectiveExists('MapBoss', now);
        const hasRareObj = mapObjectiveExists('RareMonsters', now);
        if (!hasBossObj && hasRareObj && !matchesAreaBossCatalog(m, areaInfo)) {
          continue;
        }
      }

      const d = Math.hypot(m.gridX - player.gridX, m.gridY - player.gridY);
      const isDamageable = m.isHiddenMonster !== true && m.isTargetable !== false && m.cannotBeDamaged !== true;
      if (
        !bestBoss ||
        (isDamageable && !bestBossDamageable) ||
        (isDamageable === bestBossDamageable && d < bestBossD)
      ) {
        bestBossD = d;
        bestBoss = m;
        bestBossDamageable = isDamageable;
      }
    }
    return bestBoss;
  } catch (_) {
    return null;
  }
}

function inspectBossImmunity(boss) {
  let voidCloudImmune = false;
  let phasedOrInvuln = Boolean(
    boss?.isTargetable === false ||
    boss?.isHiddenMonster === true ||
    boss?.cannotBeDamaged === true ||
    isBossPhaseTransitionActive(boss)
  );

  const buffs = Array.isArray(boss?.buffs) ? boss.buffs : [];
  for (let i = 0; i < buffs.length; i++) {
    const bn = String(buffs[i]?.name || buffs[i] || '').toLowerCase();
    if (!bn) continue;
    if (AMANAMU_VOID_IMMUNE_RX.test(bn)) {
      voidCloudImmune = true;
      phasedOrInvuln = true;
      break;
    }
    if (BOSS_INVULN_BUFF_RX.test(bn)) {
      phasedOrInvuln = true;
    }
  }
  return { phasedOrInvuln, voidCloudImmune };
}

export function abandonBossTarget(bossId) {
  if (!bossId || !S.bossTargetSource) return;
  if (S.bossTargetSource !== 'boss-entity' && S.bossTargetSource !== 'void-boss') return;
  if (!S.abandonedBossTargets.includes(bossId)) {
    S.abandonedBossTargets.push(bossId);
  }
}

function clearBossCombatState() {
  S.bossEntityId = 0;
  S.bossFound = false;
  S.bossFightEngagedAt = 0;
  S.arenaSealLatchedAt = 0;
  S.bossArenaSealed = false;
  S._bossOpeningScene = null;
  S.bossDmgEngageId = 0;
  S.bossDmgLastProgressAt = 0;
  S.bossDmgProven = false;
  S._bossInvulnStartAt = 0;
  MI.release('boss');
}

function checkTrackedBossCorpse() {
  if (!S.bossEntityId) return false;
  if (POE2Cache.inLoadingTransition || (poe2 && !isInGameMemorySafe(poe2))) return false;
  try {
    const allMobs =
      POE2Cache.getEntities({ type: 'Monster', aliveOnly: false, lightweight: true, maxDistance: 280 }) || [];
    for (let i = 0; i < allMobs.length; i++) {
      const m = allMobs[i];
      if (
        m &&
        m.id === S.bossEntityId &&
        (m.isAlive === false || m.isDead === true || (Number.isFinite(m.healthCurrent) && m.healthCurrent <= 0))
      ) {
        return true;
      }
    }
  } catch (_) {}
  return false;
}

function scanBossArenaSealEntities() {
  const broad =
    POE2Cache.getEntities({
      lightweight: true,
      includeBuffs: false,
      includeTileEntities: true,
      maxDistance: 180,
    }) || [];
  if (broad.length < 128) return broad;

  const seen = new Set();
  const merged = [];
  const pushList = (list) => {
    if (!Array.isArray(list)) return;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e) continue;
      const k = e.id ? `id:${e.id}` : `p:${Math.round(e.gridX || 0)},${Math.round(e.gridY || 0)}:${e.name || ''}`;
      if (seen.has(k)) continue;
      seen.add(k);
      merged.push(e);
    }
  };
  pushList(broad);
  const sealTokens = ['ForceField', 'Barrier', 'BossArenaDoor', 'BossWall', 'BossSealDoor', 'GraveyardArena'];
  for (let i = 0; i < sealTokens.length; i++) {
    pushList(
      POE2Cache.getEntities({
        nameContains: sealTokens[i],
        lightweight: true,
        includeBuffs: false,
        includeTileEntities: true,
        maxDistance: 180,
      })
    );
  }
  return merged;
}

function handleMissingBoss(inSubArea, now, player = null) {
  const corpseFound = checkTrackedBossCorpse();

  if (player) {
    if (now < (S._bossArenaSealScanAt || 0) || now - (S._bossArenaSealScanAt || 0) >= 250) {
      S._bossArenaSealScanAt = now;
      try {
        const near = scanBossArenaSealEntities();
        updateBossArenaSealLatch(near, player, now);
      } catch (_) {}
    }
  } else {
    updateBossArenaSealLatch([], null, now);
  }
  if (!S.bossScanLastSeenAt) S.bossScanLastSeenAt = now;

  if (inSubArea) {
    if (corpseFound) {
      S.voidBossDead = true;
      clearBossCombatState();
      setState(STATE.FINDING_BOSS);
      log('[Boss] Sub-area boss defeated; returning control to sub-area exit handler.');
      return true;
    }
    if (S.bossScanLastSeenAt && now - S.bossScanLastSeenAt > 15000) {
      clearBossCombatState();
      S.voidBossSeen = false;
      S.voidHandedOff = false;
      setState(STATE.FINDING_BOSS);
      return false;
    }
    MI.hold(MOV.boss);
    S.statusMessage = 'Sub-area Boss: waiting for burrow/phase...';
    return true;
  }

  const hasBossObj = mapObjectiveExists('MapBoss', now);
  const hasRareObj = mapObjectiveExists('RareMonsters', now);
  const objBossDone = hasBossObj && mapObjectiveComplete('MapBoss', now);
  const longVanishConfirmed = Boolean(
    S.bossFound && S.bossScanLastSeenAt && now - S.bossScanLastSeenAt >= 25000 && S.bossDmgProven && !hasBossObj
  );

  const confirmedKill = objBossDone || (!hasBossObj && !hasRareObj && (corpseFound || longVanishConfirmed));
  if (confirmedKill) {
    S.bossDead = true;
    S.mapBossKilledAt = S.mapBossKilledAt || now;
    clearBossCombatState();
    try {
      SessionLedger.recordBossKill(now);
    } catch (_) {}
    log('[Boss] Map boss defeated!');
    if (!hasOutstandingObjectives(now) || S.settings.allowIncompleteMapLeave) {
      if (navV2Enabled('mapDone')) {
        mapCompletionReceipt.arm(S.lastAreaId || '', now);
      } else {
        try {
          SessionLedger.markMapComplete(now);
        } catch (_) {}
      }
      setState(STATE.MAP_COMPLETE);
    } else {
      setState(STATE.FINDING_BOSS);
    }
    return true;
  }

  if (corpseFound && ((hasBossObj && !objBossDone) || (!hasBossObj && hasRareObj))) {
    log('[Boss] Side unique defeated (map objective still open) -> resuming search');
    clearBossCombatState();
    setState(STATE.FINDING_BOSS);
    return true;
  }

  if (S.bossScanLastSeenAt && now - S.bossScanLastSeenAt > 25000) {
    if (S.bossArenaSealed && now - S.bossScanLastSeenAt < BOSS_INVULN_MAX_GRACE_MS) {
      MI.hold(MOV.boss);
      S.statusMessage = 'Boss Arena Sealed: awaiting boss re-arm / re-emerge...';
      return true;
    }
    abandonBossTarget(S.bossEntityId);
    clearBossCombatState();
    setState(STATE.FINDING_BOSS);
    return true;
  }

  MI.hold(MOV.boss);
  S.statusMessage = 'Boss: waiting for phase/re-emerge or kill confirmation...';
  return true;
}

function computeBossEffectiveHp(boss) {
  const hp = Number(boss?.healthCurrent ?? boss?.hp ?? NaN);
  const es = Number(boss?.esCurrent ?? boss?.es ?? 0);
  if (!Number.isFinite(hp)) return NaN;
  return hp + (Number.isFinite(es) && es > 0 ? es : 0);
}

function trackBossDamageAndImmunity(boss, inSubArea, now) {
  const curEhp = computeBossEffectiveHp(boss);
  const immunity = inspectBossImmunity(boss);

  if (S.bossDmgEngageId !== boss.id) {
    S.bossDmgEngageId = boss.id;
    S.bossDmgEngageHp = curEhp;
    S.bossDmgLastProgressAt = now;
    S.bossDmgProven = false;
    S._bossInvulnStartAt = 0;
  } else if (Number.isFinite(curEhp) && Number.isFinite(S.bossDmgEngageHp)) {
    if (curEhp < S.bossDmgEngageHp) {
      S.bossDmgProven = true;
      S.bossDmgEngageHp = curEhp;
      S.bossDmgLastProgressAt = now;
      S._bossInvulnStartAt = 0;
    } else if (curEhp > S.bossDmgEngageHp) {
      S.bossDmgEngageHp = curEhp;
    }
  }

  if (immunity.phasedOrInvuln) {
    if (!S._bossInvulnStartAt) S._bossInvulnStartAt = now;
    if (now - S._bossInvulnStartAt < BOSS_INVULN_MAX_GRACE_MS) {
      S.bossDmgLastProgressAt = now;
    }
  } else {
    S._bossInvulnStartAt = 0;
  }

  const shouldAbandon = Boolean(
    !inSubArea && S.bossDmgLastProgressAt && now - S.bossDmgLastProgressAt > BOSS_STALL_ABANDON_MS
  );
  return { shouldAbandon, immunity };
}

let _bossEntryInteractAt = 0;
let _bossEntryScanAt = 0;
let _bossEntryCached = null;

function tryEnterBossArenaTransition(player, boss, now, deps = null) {
  if (now < _bossEntryScanAt || now - _bossEntryScanAt >= 300) {
    _bossEntryScanAt = now;
    _bossEntryCached = findInAreaEntryTransition(poe2, player, boss.gridX, boss.gridY, null, 280, {
      currentAreaId: S.lastAreaId || '',
    });
  }
  const entry = _bossEntryCached;
  if (!entry) return false;
  const ed = Math.hypot(entry.gridX - player.gridX, entry.gridY - player.gridY);
  if (ed > 18) {
    const stepRes = MI.walkStep(MOV.boss, entry.gridX, entry.gridY, `Boss Entry:${entry.name}`, '');
    if (stepRes !== 'no_path') {
      S.statusMessage = `Walking to Boss Arena entry ${entry.name} (${Math.round(ed)}u)`;
      return true;
    }
    return false;
  }
  MI.hold(MOV.boss);
  if (isValidServerEntityId(entry.id) && now - _bossEntryInteractAt >= 900) {
    _bossEntryInteractAt = now;
    if (deps && typeof deps.interactWithEntity === 'function') {
      deps.interactWithEntity(entry);
      log(`[Boss] Entering Boss Arena via ${entry.name} (#${entry.id})`);
    } else {
      const pkt = buildInteractPacket(entry.id, Math.round(entry.gridX), Math.round(entry.gridY));
      if (pkt) {
        sendPacketSafe(poe2, pkt);
        log(`[Boss] Entering Boss Arena via ${entry.name} (#${entry.id})`);
      }
    }
  }
  S.statusMessage = `Entering Boss Arena (${entry.name})...`;
  return true;
}

function stepBossMovement(player, boss, dist, immunity, now, deps = null) {
  if (dist < 18) {
    tryBossEmergencyRollOut(player, boss, now);
  } else if (S.settings.bossDodgeRollEnabled && dist <= (S.settings.bossMeleeRange || 42) + 12) {
    tryBossDodgeRollBehind(player, boss, now);
  }

  if (isDodgeRollCoolingDown(now)) return;

  if (immunity.voidCloudImmune) {
    if (
      Number.isFinite(player.gridX) &&
      Number.isFinite(player.gridY) &&
      Number.isFinite(boss.gridX) &&
      Number.isFinite(boss.gridY)
    ) {
      const awayAng = Math.atan2(player.gridY - boss.gridY, player.gridX - boss.gridX);
      const pullX = Math.round(boss.gridX + Math.cos(awayAng) * 52);
      const pullY = Math.round(boss.gridY + Math.sin(awayAng) * 52);
      if (dist < 46 && isGridWalkableFast(pullX, pullY) && fightPointInArena(pullX, pullY)) {
        MI.walkStep(MOV.boss, pullX, pullY, 'Void Cloud Pull', '');
        return;
      }
    }
    MI.hold(MOV.boss);
    return;
  }

  if (lifeFlaskRetreatActive(POE2Cache, player)) {
    const rp = lifeFlaskRetreatPoint(player.gridX, player.gridY, boss.gridX, boss.gridY, _retreatPt);
    if (rp && isGridWalkableFast(rp.x, rp.y) && fightPointInArena(rp.x, rp.y)) {
      MI.walkStep(MOV.boss, rp.x, rp.y, 'Flask-empty retreat', '');
      S.statusMessage = 'Boss: life flask empty - kiting away';
      return;
    }
    if (!rp) {
      MI.hold(MOV.boss);
      return;
    }
  }

  const standoff = computeBossStandoffBand(boss, S.settings);
  if (dist > standoff.approachEnter) {
    const stepRes = MI.walkStep(MOV.boss, boss.gridX, boss.gridY, 'Boss Engage', '');
    if (stepRes === 'no_path') {
      tryEnterBossArenaTransition(player, boss, now, deps);
    }
    return;
  }

  if (S.settings.kiteDuringBossFight || S.settings.kiteBoss) {
    if (dist >= standoff.kiteFrom && isBackwardLeapHoldingMove(player, now)) {
      return;
    }
    if (dist < standoff.kiteFrom && dist > 0.5) {
      const awayAng = Math.atan2(player.gridY - boss.gridY, player.gridX - boss.gridX);
      const backStep = Math.max(24, Math.min(48, standoff.standoffMin - dist + 10));
      const bx = Math.round(player.gridX + Math.cos(awayAng) * backStep);
      const by = Math.round(player.gridY + Math.sin(awayAng) * backStep);
      if (isGridWalkableFast(bx, by) && fightPointInArena(bx, by)) {
        MI.walkStep(MOV.boss, bx, by, 'Boss Backoff', '');
        return;
      }
    }
    const cachedWp = S.bossFightLastOrbitWp;
    const reachedCached = Boolean(cachedWp) && Math.hypot(cachedWp.x - player.gridX, cachedWp.y - player.gridY) <= 14;
    let wp = cachedWp;
    if (reachedCached || dist < standoff.kiteFrom || now - (S.bossFightLastOrbitAt || 0) >= ORBIT_RECALC_MS) {
      wp = pickLargeOrbitWaypoint(player.gridX, player.gridY, boss.gridX, boss.gridY, boss);
      S.bossFightLastOrbitWp = wp;
      S.bossFightLastOrbitAt = now;
    }
    if (wp) {
      MI.walkStep(MOV.boss, wp.x, wp.y, 'Boss Orbit', '');
    } else {
      MI.hold(MOV.boss);
    }
    return;
  }

  MI.hold(MOV.boss);
}

const ARRIVAL_GRACE_BUFF_RX = /grace_period|arrival_grace|area_grace|grace_buff/i;
let _lastGraceBreakStepAt = 0;

export function maybeBreakSealedArenaGrace(player, boss, now = Date.now()) {
  if (!S.bossArenaSealed || !player || !boss) return false;
  if (POE2Cache.inLoadingTransition || (poe2 && !isInGameMemorySafe(poe2))) return false;
  if (!Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) return false;
  if (!Number.isFinite(boss.gridX) || !Number.isFinite(boss.gridY)) return false;
  if (_lastGraceBreakStepAt > 0 && now >= _lastGraceBreakStepAt && now - _lastGraceBreakStepAt < 2000) {
    return false;
  }

  const buffs = Array.isArray(player.buffs) ? player.buffs : [];
  const hasGraceBuff = buffs.some((b) => b && ARRIVAL_GRACE_BUFF_RX.test(String(b.name || '')));
  const bossProg = Number(boss.animationProgress);
  const bossPoised = Number.isFinite(bossProg) && bossProg >= 0 && bossProg < 0.001;
  const stalledLongEnough =
    S.bossFightEngagedAt > 0 &&
    now - S.bossFightEngagedAt >= 3000 &&
    (!S.bossDmgLastProgressAt || now - S.bossDmgLastProgressAt >= 3000);
  if (!hasGraceBuff && !(bossPoised && stalledLongEnough)) return false;
  if (hasGraceBuff && !bossPoised && !stalledLongEnough) return false;

  const dx = boss.gridX - player.gridX;
  const dy = boss.gridY - player.gridY;
  const dist = Math.hypot(dx, dy);
  const ux = dist > 0.5 ? dx / dist : 1;
  const uy = dist > 0.5 ? dy / dist : 0;
  const stepDist = 10;
  const cands = [
    { x: Math.round(player.gridX - uy * stepDist), y: Math.round(player.gridY + ux * stepDist) },
    { x: Math.round(player.gridX + uy * stepDist), y: Math.round(player.gridY - ux * stepDist) },
  ];

  let chosen = null;
  for (let i = 0; i < cands.length; i++) {
    const c = cands[i];
    if (!fightPointInArena(c.x, c.y)) continue;
    const walkOk = isGridWalkableFast(c.x, c.y);
    const losOk =
      typeof poe2?.isWithinLineOfSight !== 'function'
        ? true
        : Boolean(poe2.isWithinLineOfSight(Math.round(player.gridX), Math.round(player.gridY), c.x, c.y, stepDist + 4));
    if (walkOk && losOk) {
      chosen = c;
      break;
    }
  }
  if (!chosen) chosen = cands[0];

  _lastGraceBreakStepAt = now;
  MI.walkStep(MOV.boss, chosen.x, chosen.y, 'Break Arena Grace (F3051)', '');
  return true;
}

export function handleFightingBoss(player, now, deps = null) {
  if (!player || POE2Cache.inLoadingTransition || (poe2 && !isInGameMemorySafe(poe2))) {
    return false;
  }
  const areaInfo = getCurrentAreaInfo();
  const inSubArea = isInBossSubArea(areaInfo);

  const boss = findLiveMapBoss(player, 260);
  if (!boss) {
    return handleMissingBoss(inSubArea, now, player);
  }

  if (!S._bossArenaSealScanAt || now - S._bossArenaSealScanAt >= 250) {
    S._bossArenaSealScanAt = now;
    try {
      const near = scanBossArenaSealEntities();
      updateBossArenaSealLatch(near, player, now);
    } catch (_) {
      updateBossArenaSealLatch([], player, now);
    }
  }

  const areaKey = areaInfo?.areaInstance ?? areaInfo?.areaHash ?? areaInfo?.areaId ?? '';
  const openingIntro = isBossOpeningIntroActive(boss, areaKey, now);
  if (openingIntro.active) {
    S.bossEntityId = boss.id;
    S.bossTargetSource = inSubArea ? 'void-boss' : 'boss-entity';
    S.bossFound = true;
    S.bossScanLastSeenAt = now;
    S.bossDmgLastProgressAt = now;
    S.bossGridX = Math.round(boss.gridX);
    S.bossGridY = Math.round(boss.gridY);
    MI.hold(MOV.boss);
    const introLbl = boss.renderName || boss.name || 'Boss';
    S.statusMessage = `Boss Intro: ${introLbl} (holding ${Math.max(1, Math.ceil(openingIntro.remainMs / 1000))}s)`;
    return true;
  }

  const { shouldAbandon, immunity } = trackBossDamageAndImmunity(boss, inSubArea, now);
  if (shouldAbandon && !S.bossArenaSealed) {
    log(`[Boss] Boss id=${boss.id} took no HP/ES damage for 45s -> abandoning target`);
    abandonBossTarget(boss.id);
    clearBossCombatState();
    setState(STATE.FINDING_BOSS);
    return true;
  }

  S.bossEntityId = boss.id;
  S.bossTargetSource = inSubArea ? 'void-boss' : 'boss-entity';
  S.bossFound = true;
  S.bossScanLastSeenAt = now;
  S.bossGridX = Math.round(boss.gridX);
  S.bossGridY = Math.round(boss.gridY);
  if (!S.bossFightEngagedAt) S.bossFightEngagedAt = now;
  updateArenaShell(boss);

  const dist = Math.hypot(boss.gridX - player.gridX, boss.gridY - player.gridY);
  if (maybeBreakSealedArenaGrace(player, boss, now)) {
    const label = boss.renderName || boss.name || 'Boss';
    S.statusMessage = `Boss Fight: ${label} [Breaking Arrival Grace] (${Math.round(dist)}u)`;
    return true;
  }
  stepBossMovement(player, boss, dist, immunity, now, deps);

  const label = boss.renderName || boss.name || 'Boss';
  if (immunity.voidCloudImmune) {
    S.statusMessage = `Boss Fight: ${label} [VOID IMMUNE - pulling out] (${Math.round(dist)}u)`;
  } else if (immunity.phasedOrInvuln) {
    S.statusMessage = `Boss Fight: ${label} [PHASE/INVULN] (${Math.round(dist)}u)`;
  } else {
    S.statusMessage = `Boss Fight: ${label} (${Math.round(dist)}u)`;
  }
  return true;
}

registerResetHook(() => {
  _lastGraceBreakStepAt = 0;
  _bossEntryInteractAt = 0;
  _bossEntryScanAt = 0;
  _bossEntryCached = null;
});

onSessionReset(() => {
  clearBossCombatState();
  _lastGraceBreakStepAt = 0;
  _bossEntryInteractAt = 0;
  _bossEntryScanAt = 0;
  _bossEntryCached = null;
  S._bossArenaCentroid = null;
  S._bossArenaArea = -1;
  S._bossArenaSealScanAt = 0;
  S._exLmKey = null;
  S._exLmX = NaN;
  S._exLmY = NaN;
  S._exLmCallAt = 0;
});

registerDeadlineShift('boss_fight', (gap) => {
  S.bossDmgLastProgressAt = shiftTime(S.bossDmgLastProgressAt, gap);
  S._bossInvulnStartAt = shiftTime(S._bossInvulnStartAt, gap);
  S.bossFightEngagedAt = shiftTime(S.bossFightEngagedAt, gap);
  S.arenaSealLatchedAt = shiftTime(S.arenaSealLatchedAt, gap);
});

export default {
  normalizeRad,
  quickClearanceScore,
  getEntityFacingRad,
  fightPointInArena,
  updateArenaShell,
  recordBossWaypointOnce,
  pickLargeOrbitWaypoint,
  sendDodgeRoll,
  tryBossDodgeRollBehind,
  tryBossEmergencyRollOut,
  getBossArenaCentroid,
  getExploreLandmark,
  findLiveMapBoss,
  abandonBossTarget,
  handleFightingBoss,
  isBossArenaSealEntity,
  detectSealedBossArena,
  updateBossArenaSealLatch,
  isBossOpeningIntroActive,
  isBossPhaseTransitionActive,
  resolveBossSwingReach,
  computeBossStandoffBand,
};
