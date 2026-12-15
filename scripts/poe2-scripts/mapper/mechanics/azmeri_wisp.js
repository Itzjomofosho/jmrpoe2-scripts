import { POE2Cache, poe2 } from '../../poe2_cache.js';
import { isInGameMemorySafe } from '../../core/offsets.js';
import { isValidServerEntityId } from '../../core/packets.js';
import { SessionLedger } from '../../core/session_ledger.js';
import { classifyAzmeriSpirit } from '../../core/poe2_intel_catalogs.js';
import { hasCursorItem } from '../../inventory.js';
import { hasFreezeImmunityBuff } from '../../core/trigger_engine.js';
import { MI } from '../../movement_intents.js';
import { S, MOV, log, registerResetHook } from '../state.js';
import { registerDeadlineShift, shiftTime } from '../../core/session/clock.js';

export const AZMERI_ICON_TYPE = 837;
export const AZMERI_LEASH_R = 26;
export const AZMERI_HOLD_R = 10;
export const AZMERI_EXPIRE_MS = 9000;

const WISP_WALK_REISSUE_MS = 320;
const WISP_ENTITY_SCAN_MS = 100;
const WISP_IDLE_SCAN_MS = 450;
const WISP_MINIMAP_SCAN_MS = 320;
const WISP_ACTIVATE_D = 18;
const WISP_INTERACT_COOLDOWN_MS = 1200;
const WISP_STALL_TIMEOUT_MS = 14000;
const WISP_ESCORT_HARD_CAP_MS = 65000;
const WISP_SAME_SESSION_RADIUS = 60;
const WISP_BLACKLIST_RADIUS = 28;

let wispWalkAt = 0;
let wispScanAt = 0;
let _wispIdleTileScanAt = 0;
let wispInteractAt = 0;
const WISP_IDLE_TILE_SCAN_MS = 2500;
const WISP_SHARED_SCAN_RX = /Azmeri|Wisp|TormentedSpiritofthe|WildwoodSpirit/i;
let _minimapIconsAt = 0;
let _minimapIconsCache = [];
let _lastFoundWisp = null;
let _cachedWispLeadX = NaN;
let _cachedWispLeadY = NaN;
const _blacklistedWispPts = [];
const _wispTrail = [];
const MAX_WISP_TRAIL = 6;
const WISP_HARD_CC_BUFF_IDS = new Set([
  'frozen',
  'cold_damage_and_freeze',
  'sanctum_frozen',
  'stun_display_buff',
  'heavy_stun',
  'heavy_stunned',
  'petrified',
  'petrification_statue_gaze',
]);

function isWispWorldSafe() {
  return !POE2Cache.inLoadingTransition && (!poe2 || isInGameMemorySafe(poe2));
}

function isWispPlayerAliveFinite(player) {
  if (!player) return false;
  if (
    player.isAlive === false ||
    player.isDead === true ||
    (Number.isFinite(player.healthMax) && player.healthMax > 0 && (Number(player.healthCurrent) || 0) <= 0)
  ) {
    return false;
  }
  return Number.isFinite(player.gridX) && Number.isFinite(player.gridY);
}

function isWispPlayerHardCC(player) {
  const buffs = Array.isArray(player?.buffs) ? player.buffs : null;
  if (!buffs || buffs.length === 0) return false;
  const freezeImmune = hasFreezeImmunityBuff(buffs);
  for (let i = 0; i < buffs.length; i++) {
    const entry = buffs[i];
    if (entry && entry.buffType === 4) continue;
    const raw = String(entry?.name || entry?.id || '')
      .trim()
      .toLowerCase();
    if (!raw) continue;
    const slashIdx = Math.max(raw.lastIndexOf('/'), raw.lastIndexOf('\\'));
    const base = slashIdx >= 0 ? raw.slice(slashIdx + 1) : raw;
    if (freezeImmune && (base === 'frozen' || base === 'cold_damage_and_freeze' || base === 'sanctum_frozen')) {
      continue;
    }
    if (WISP_HARD_CC_BUFF_IDS.has(base)) return true;
  }
  return false;
}

export function resetAzmeriWispState() {
  wispWalkAt = 0;
  _wispIdleTileScanAt = 0;
  wispScanAt = 0;
  wispInteractAt = 0;
  _minimapIconsAt = 0;
  _minimapIconsCache = [];
  _lastFoundWisp = null;
  _cachedWispLeadX = NaN;
  _cachedWispLeadY = NaN;
  _blacklistedWispPts.length = 0;
  _wispTrail.length = 0;
}
registerResetHook(resetAzmeriWispState);

registerDeadlineShift('azmeri', (gap) => {
  S.azmeriStartAt = shiftTime(S.azmeriStartAt, gap);
  S.azmeriBestAt = shiftTime(S.azmeriBestAt, gap);
  S.azmeriWispLastSeenAt = shiftTime(S.azmeriWispLastSeenAt, gap);
  S.azmeriArrivedAt = shiftTime(S.azmeriArrivedAt, gap);
});

function _safeWispWalkProbe(qx, qy) {
  try {
    return isWispWorldSafe() && Boolean(poe2.isWalkable(qx, qy));
  } catch (_) {
    return false;
  }
}

function isGridWalkableSafe(x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !isWispWorldSafe()) return false;
  const fx = Math.floor(x);
  const fy = Math.floor(y);
  const hasNative = typeof poe2?.isWalkable === 'function';
  if (!hasNative) return true;
  const cache = S.fogCache && S.fogCache !== POE2Cache.sharedFogWalkCache ? S.fogCache : null;
  if (cache && typeof cache.isWalkable === 'function') {
    try {
      const p = POE2Cache.getPlayer ? POE2Cache.getPlayer() : null;
      const px = Number.isFinite(p?.gridX) ? p.gridX : fx;
      const py = Number.isFinite(p?.gridY) ? p.gridY : fy;
      return Boolean(cache.isWalkable(fx, fy, px, py, _safeWispWalkProbe));
    } catch (_) {
      return false;
    }
  }
  if (typeof POE2Cache.isWalkableCached === 'function') {
    return Boolean(POE2Cache.isWalkableCached(fx, fy, poe2));
  }
  return _safeWispWalkProbe(fx, fy);
}

function isSpatialWispBlacklisted(x, y, now) {
  for (let i = _blacklistedWispPts.length - 1; i >= 0; i--) {
    const p = _blacklistedWispPts[i];
    if (now >= p.until) {
      _blacklistedWispPts.splice(i, 1);
      continue;
    }
    if (Math.hypot(x - p.x, y - p.y) <= WISP_BLACKLIST_RADIUS) {
      return true;
    }
  }
  return false;
}

export function isAzmeriWispEntity(e) {
  if (!e || !isValidServerEntityId(e.id) || e.isLocalPlayer) return false;
  if (!Number.isFinite(e.gridX) || !Number.isFinite(e.gridY)) return false;
  if (S.azmeriDoneIds.has(e.id)) return false;

  const nm = String(e.name || '');
  const rn = String(e.renderName || '');
  const bp = String(e.baseEntityPath || e.path || '');

  const isPetOrMinion = /\/Pets\/|\/Minions?\//i.test(nm) || /\/Pets\/|\/Minions?\//i.test(bp);
  const isVerifiedRoamingSpirit =
    /TormentedSpiritofthe|Leagues\/Azmeri\/.*(?:Spirit|Wisp|Daemon|Guide|Shrine|Cairn|Beacon)/i.test(bp || nm);
  if (
    e.entityType === 'WorldItem' ||
    e.entityType === 'Item' ||
    e.entityType === 'Chest' ||
    e.entityType === 'Player' ||
    e.entityType === 'MonsterFriendly' ||
    e.entitySubtype === 'MonsterFriendly' ||
    e.isMine === true ||
    e.isAllied === true ||
    isPetOrMinion ||
    (e.reaction === 1 && !isVerifiedRoamingSpirit) ||
    e.chestIsOpened === true
  ) {
    return false;
  }
  if (
    e.entityType === 'Monster' &&
    (e.isAlive === false || e.isDead === true || (Number(e.healthMax) > 0 && Number(e.healthCurrent ?? 1) <= 0))
  ) {
    return false;
  }
  if (/PossesedDaemon|PossessedDaemon/i.test(nm) || /PossesedDaemon|PossessedDaemon/i.test(bp)) return false;
  if (/Chest|Strongbox|Corpse|Barrel|Crate|Urn/i.test(nm) && !/Wisp|Spirit/i.test(nm)) return false;

  if (
    /Azmeri.*(?:Spirit|Wisp|Daemon|Guide|Shrine|Cairn|Beacon)|SacredWisp|WildwoodWisp|TormentedSpiritofthe/i.test(nm)
  ) {
    return true;
  }
  if (/Azmeri.*(?:Spirit|Wisp)|Sacred\s*Wisp|Wildwood\s*Wisp|Spirit\s+of\s+the/i.test(rn)) return true;
  if (
    /Leagues\/Azmeri\/.*(?:Spirit|Wisp|Daemon|Guide|Shrine|Cairn|Beacon)|AzmeriSpirit|AzmeriWisp|SacredWisp|WildwoodWisp|TormentedSpiritofthe/i.test(
      bp
    )
  ) {
    return true;
  }
  return false;
}

function makeIconKey(gx, gy) {
  return `ic:${Math.round(gx / 12)}|${Math.round(gy / 12)}`;
}

function queryLiveWispEntities(maxDistance, isTracking = false, now = Date.now()) {
  const out = [];
  const seen = new Set();
  const addList = (list) => {
    if (!Array.isArray(list)) return;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e || !e.id || seen.has(e.id)) continue;
      seen.add(e.id);
      out.push(e);
    }
  };
  if (typeof POE2Cache.getSharedEntities === 'function') {
    const shared = POE2Cache.getSharedEntities() || [];
    for (let i = 0; i < shared.length; i++) {
      const e = shared[i];
      if (!e || !e.id || seen.has(e.id)) continue;
      const hay = `${e.baseEntityPath || e.path || ''} ${e.name || ''}`;
      if (WISP_SHARED_SCAN_RX.test(hay)) {
        seen.add(e.id);
        out.push(e);
      }
    }
  }
  if (!isTracking && out.length === 0) {
    let areaConfirmedNoAzmeri = false;
    if (S.contentQueue instanceof Map && S.contentQueue.size > 0) {
      let hasQueuedAzmeri = false;
      for (const item of S.contentQueue.values()) {
        if (item && item.type === 'azmeri') {
          hasQueuedAzmeri = true;
          break;
        }
      }
      if (!hasQueuedAzmeri) areaConfirmedNoAzmeri = true;
    }
    const icons = getThrottledMinimapIcons(now);
    const hasWispIcon = icons.some((ic) => ic && Number(ic.iconType) === AZMERI_ICON_TYPE && !ic.hidden);
    if (
      areaConfirmedNoAzmeri &&
      !hasWispIcon &&
      _wispIdleTileScanAt > 0 &&
      now >= _wispIdleTileScanAt &&
      now - _wispIdleTileScanAt < WISP_IDLE_TILE_SCAN_MS
    ) {
      return out;
    }
    _wispIdleTileScanAt = now;
  }
  addList(
    POE2Cache.getEntities({
      nameContains: 'Azmeri',
      lightweight: true,
      includeBuffs: true,
      includeTileEntities: true,
      maxDistance,
    })
  );
  addList(
    POE2Cache.getEntities({
      nameContains: 'Wisp',
      lightweight: true,
      includeBuffs: true,
      includeTileEntities: true,
      maxDistance,
    })
  );
  addList(
    POE2Cache.getEntities({
      nameContains: 'TormentedSpiritofthe',
      lightweight: true,
      includeBuffs: true,
      includeTileEntities: true,
      maxDistance,
    })
  );
  if (out.length === 0) {
    addList(
      POE2Cache.getEntities({
        nameContains: 'Spirit',
        lightweight: true,
        includeBuffs: true,
        includeTileEntities: true,
        maxDistance,
      })
    );
  }
  return out;
}

function getThrottledMinimapIcons(now) {
  if (!isWispWorldSafe()) return [];
  if (_minimapIconsAt && now >= _minimapIconsAt && now - _minimapIconsAt < WISP_MINIMAP_SCAN_MS) {
    return _minimapIconsCache;
  }
  _minimapIconsAt = now;
  if (typeof poe2?.getMinimapIcons !== 'function') {
    _minimapIconsCache = [];
    return _minimapIconsCache;
  }
  const icons = poe2.getMinimapIcons();
  _minimapIconsCache = Array.isArray(icons) ? icons : [];
  return _minimapIconsCache;
}

function wispTierDistanceBonus(entity) {
  if (!entity) return 0;
  try {
    const modStrings =
      typeof POE2Cache.getEntityModStrings === 'function' ? POE2Cache.getEntityModStrings(entity) : entity.mods;
    const info = classifyAzmeriSpirit(
      entity.baseEntityPath || entity.path || entity.name || '',
      modStrings,
      entity.buffs
    );
    if (!info || info.isDaemonDuplicate) return 0;
    let bonus = 0;
    if (info.highValue) bonus += 70;
    if (info.tier === 'SACRED') bonus += 60;
    else if (info.tier === 'ROYAL' || info.tier === 'GREATER' || info.tier === 'GREAT') bonus += 25;
    if (info.empowered) bonus += 35;
    return bonus;
  } catch (_) {}
  return 0;
}

export function findAzmeriWisp(player, maxDistance = 260, now = Date.now(), isTracking = false) {
  if (!player) return null;

  try {
    let best = null;
    let bestD = Infinity;
    let bestScore = Infinity;
    const ents = queryLiveWispEntities(maxDistance, isTracking, now);
    for (let i = 0; i < ents.length; i++) {
      const e = ents[i];
      if (!isAzmeriWispEntity(e)) continue;
      const key = `ent:${e.id}`;
      if (S.azmeriDoneKeys.has(key) || (S.azmeriBlacklist.get(key) || 0) > now) continue;
      if (isSpatialWispBlacklisted(e.gridX, e.gridY, now)) continue;
      const d = Math.hypot(e.gridX - player.gridX, e.gridY - player.gridY);
      if (e.id === S.azmeriWispId) {
        return { id: e.id, key, x: e.gridX, y: e.gridY, entity: e, source: 'entity', d };
      }
      const effScore = d - wispTierDistanceBonus(e);
      if (effScore < bestScore || (effScore === bestScore && d < bestD)) {
        bestScore = effScore;
        bestD = d;
        best = e;
      }
    }
    if (best) {
      return {
        id: best.id,
        key: `ent:${best.id}`,
        x: best.gridX,
        y: best.gridY,
        entity: best,
        source: 'entity',
        d: bestD,
      };
    }
  } catch (_) {}

  try {
    let bestIcon = null;
    let bestIconKey = '';
    let bestIconD = Infinity;
    const icons = getThrottledMinimapIcons(now);
    for (let i = 0; i < icons.length; i++) {
      const ic = icons[i];
      if (!ic || ic.hidden || ic.iconType !== AZMERI_ICON_TYPE) continue;
      if (!Number.isFinite(ic.gridX) || !Number.isFinite(ic.gridY)) continue;
      const key = makeIconKey(ic.gridX, ic.gridY);
      if (S.azmeriDoneKeys.has(key) || (S.azmeriBlacklist.get(key) || 0) > now) continue;
      if (isSpatialWispBlacklisted(ic.gridX, ic.gridY, now)) continue;
      const d = Math.hypot(ic.gridX - player.gridX, ic.gridY - player.gridY);
      if (d <= maxDistance && d < bestIconD) {
        bestIconD = d;
        bestIcon = ic;
        bestIconKey = key;
      }
    }
    if (bestIcon) {
      return {
        id: 0,
        key: bestIconKey,
        x: bestIcon.gridX,
        y: bestIcon.gridY,
        entity: null,
        source: 'minimap-837',
        d: bestIconD,
      };
    }
  } catch (_) {}

  return null;
}

export function getAzmeriPacingBand(dist) {
  if (!Number.isFinite(dist)) return 'hold';
  if (dist > AZMERI_LEASH_R) return 'catchup';
  if (dist >= AZMERI_HOLD_R) return 'trail';
  return 'hold';
}

export function clampWispPosition(gx, gy, wxOverride, wyOverride) {
  if (!Number.isFinite(gx) || !Number.isFinite(gy)) {
    return { x: gx, y: gy, clamped: false };
  }
  const hasExplicit = Number.isFinite(wxOverride) && Number.isFinite(wyOverride);
  const wx = hasExplicit ? wxOverride : S.azmeriWispX;
  const wy = hasExplicit ? wyOverride : S.azmeriWispY;

  if (!hasExplicit && !S.azmeriWispId && !S.azmeriActiveKey) {
    return { x: gx, y: gy, clamped: false };
  }
  if (!Number.isFinite(wx) || !Number.isFinite(wy)) {
    return { x: gx, y: gy, clamped: false };
  }
  if (!hasExplicit && Date.now() - S.azmeriWispLastSeenAt > AZMERI_EXPIRE_MS) {
    return { x: gx, y: gy, clamped: false };
  }
  const dx = gx - wx;
  const dy = gy - wy;
  const d = Math.hypot(dx, dy);
  if (d <= AZMERI_LEASH_R || d < 1e-4) return { x: gx, y: gy, clamped: false };
  const scale = (AZMERI_LEASH_R - 2) / d;
  const cx = Math.round(wx + dx * scale);
  const cy = Math.round(wy + dy * scale);
  if (isGridWalkableSafe(cx, cy)) {
    return { x: cx, y: cy, clamped: true };
  }
  const fracSteps = [0.75, 0.5, 0.25, 0];
  for (let i = 0; i < fracSteps.length; i++) {
    const f = fracSteps[i];
    const rx = Math.round(wx + dx * scale * f);
    const ry = Math.round(wy + dy * scale * f);
    if (isGridWalkableSafe(rx, ry)) {
      return { x: rx, y: ry, clamped: true };
    }
  }
  return { x: cx, y: cy, clamped: true };
}

function recordWispVelocityLead(x, y, now, freshSample = true) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return { x, y };
  if (!freshSample && Number.isFinite(_cachedWispLeadX) && Number.isFinite(_cachedWispLeadY)) {
    return { x: _cachedWispLeadX, y: _cachedWispLeadY };
  }
  const prev = _wispTrail.length > 0 ? _wispTrail[_wispTrail.length - 1] : null;
  if (!prev || prev.x !== x || prev.y !== y || now - prev.t >= WISP_ENTITY_SCAN_MS) {
    _wispTrail.push({ x, y, t: now });
    while (_wispTrail.length > MAX_WISP_TRAIL) _wispTrail.shift();
  }
  if (_wispTrail.length < 2) {
    _cachedWispLeadX = x;
    _cachedWispLeadY = y;
    return { x, y };
  }
  const first = _wispTrail[0];
  const last = _wispTrail[_wispTrail.length - 1];
  const dt = Math.max(0.05, (last.t - first.t) * 0.001);
  if (dt > 3.0) {
    _wispTrail.length = 0;
    _wispTrail.push({ x, y, t: now });
    _cachedWispLeadX = x;
    _cachedWispLeadY = y;
    return { x, y };
  }
  const vx = (last.x - first.x) / dt;
  const vy = (last.y - first.y) / dt;
  const spd = Math.hypot(vx, vy);
  if (spd < 2.0) {
    _cachedWispLeadX = x;
    _cachedWispLeadY = y;
    return { x, y };
  }
  const lead = Math.min(6, spd * 0.25);
  const lx = x + (vx / spd) * lead;
  const ly = y + (vy / spd) * lead;
  if (!isGridWalkableSafe(lx, ly)) {
    _cachedWispLeadX = x;
    _cachedWispLeadY = y;
    return { x, y };
  }
  _cachedWispLeadX = lx;
  _cachedWispLeadY = ly;
  return { x: lx, y: ly };
}

function clearActiveWisp(markDone = false, blacklistUntil = 0, now = Date.now()) {
  if (markDone) {
    if (S.azmeriWispId) S.azmeriDoneIds.add(S.azmeriWispId);
    if (S.azmeriActiveKey) S.azmeriDoneKeys.add(S.azmeriActiveKey);
    try {
      SessionLedger.recordMechanic('Azmeri', now);
    } catch (_) {}
  } else if (blacklistUntil > 0) {
    if (S.azmeriActiveKey) S.azmeriBlacklist.set(S.azmeriActiveKey, blacklistUntil);
    if (Number.isFinite(S.azmeriWispX) && Number.isFinite(S.azmeriWispY)) {
      _blacklistedWispPts.push({ x: S.azmeriWispX, y: S.azmeriWispY, until: blacklistUntil });
    }
  }
  S.azmeriWispId = 0;
  S.azmeriActiveKey = '';
  S.azmeriWispX = NaN;
  S.azmeriWispY = NaN;
  S.azmeriStartAt = 0;
  S.azmeriArrivedAt = 0;
  S.azmeriBestD = Infinity;
  S.azmeriBestAt = 0;
  _lastFoundWisp = null;
  _cachedWispLeadX = NaN;
  _cachedWispLeadY = NaN;
  _wispTrail.length = 0;
  MI.release('azmeri');
}

function isSameContinuingEscort(wisp) {
  if (!S.azmeriStartAt) return false;
  if (wisp.id > 0 && S.azmeriWispId > 0 && wisp.id === S.azmeriWispId) return true;
  if (S.azmeriActiveKey && S.azmeriActiveKey === wisp.key) return true;
  if (Number.isFinite(S.azmeriWispX) && Number.isFinite(S.azmeriWispY)) {
    const shift = Math.hypot(wisp.x - S.azmeriWispX, wisp.y - S.azmeriWispY);
    if (shift <= WISP_SAME_SESSION_RADIUS) return true;
  }
  return false;
}

function handleMissingAzmeriWisp(player, isTracking, now) {
  if (isTracking && S.azmeriStartAt > 0 && now - S.azmeriStartAt > WISP_ESCORT_HARD_CAP_MS) {
    log(`[Azmeri] escort hard cap reached while missing (${S.azmeriActiveKey || S.azmeriWispId}) -> marking done`);
    clearActiveWisp(true, 0, now);
    return false;
  }
  if (
    isTracking &&
    now - S.azmeriWispLastSeenAt < AZMERI_EXPIRE_MS &&
    Number.isFinite(S.azmeriWispX) &&
    Number.isFinite(S.azmeriWispY)
  ) {
    const distLast = Math.hypot(S.azmeriWispX - player.gridX, S.azmeriWispY - player.gridY);
    if (distLast <= AZMERI_HOLD_R && now - S.azmeriWispLastSeenAt >= 2500) {
      log(`[Azmeri] wisp escort finished/possessed at last pos (${S.azmeriActiveKey || S.azmeriWispId})`);
      clearActiveWisp(true, 0, now);
      return false;
    }
    if (now >= (S.dodgeMoveSuppressUntil || 0)) {
      if (distLast > AZMERI_HOLD_R) {
        if (now - wispWalkAt > WISP_WALK_REISSUE_MS) {
          wispWalkAt = now;
          MI.walkStep(MOV.azmeri, S.azmeriWispX, S.azmeriWispY, 'Azmeri Wisp (last)', '');
        } else {
          MI.step(MOV.azmeri);
        }
        S.statusMessage = `Azmeri Wisp: tracking last pos (${Math.round(distLast)}u)`;
        return true;
      }
      MI.hold(MOV.azmeri);
    }
    S.statusMessage = 'Azmeri Wisp: holding near spirit';
    return true;
  }

  if (isTracking) {
    log(`[Azmeri] wisp escort finished/possessed (${S.azmeriActiveKey || S.azmeriWispId})`);
    clearActiveWisp(true, 0, now);
  }
  return false;
}

export function clearAzmeriActiveOnDeath(now = Date.now()) {
  if (S.azmeriWispId || S.azmeriActiveKey) {
    clearActiveWisp(false, 0, now);
  } else {
    MI.release('azmeri');
  }
}

function tryInteractWispShrine(wisp, player, now, deps) {
  if (
    wisp.entity &&
    isValidServerEntityId(wisp.entity.id) &&
    wisp.entity.isTargetable &&
    wisp.d <= WISP_ACTIVATE_D &&
    !hasCursorItem() &&
    !isWispPlayerHardCC(player) &&
    /Shrine|Cairn|Beacon/i.test(String(wisp.entity.baseEntityPath || wisp.entity.path || wisp.entity.name || '')) &&
    now - wispInteractAt >= WISP_INTERACT_COOLDOWN_MS &&
    deps &&
    typeof deps.interactWithEntity === 'function'
  ) {
    wispInteractAt = now;
    deps.interactWithEntity(wisp.entity);
  }
}

export function azmeriWispTick(player, now, deps) {
  if (!isWispWorldSafe()) {
    if (poe2 && !isInGameMemorySafe(poe2)) {
      MI.release('azmeri');
      return false;
    }
    return Boolean(S.azmeriWispId || S.azmeriActiveKey);
  }
  if (!S.settings.azmeriWispEnabled || S.settings.clearAzmeriSpirits === false || !isWispPlayerAliveFinite(player)) {
    if (S.azmeriWispId || S.azmeriActiveKey) {
      clearActiveWisp(false, 0, now);
    } else {
      MI.release('azmeri');
    }
    return false;
  }

  const isTracking = Boolean(S.azmeriWispId || S.azmeriActiveKey);
  const scanInterval = isTracking ? WISP_ENTITY_SCAN_MS : WISP_IDLE_SCAN_MS;
  let wisp = _lastFoundWisp;
  let freshScan = false;
  if (!wispScanAt || now < wispScanAt || now - wispScanAt >= scanInterval) {
    wispScanAt = now;
    freshScan = true;
    wisp = findAzmeriWisp(player, 260, now, isTracking);
    if (wisp && wisp.entity) {
      try {
        const modStrings =
          typeof POE2Cache.getEntityModStrings === 'function'
            ? POE2Cache.getEntityModStrings(wisp.entity)
            : wisp.entity.mods;
        wisp._spiritInfo = classifyAzmeriSpirit(
          wisp.entity.baseEntityPath || wisp.entity.path || wisp.entity.name || '',
          modStrings,
          wisp.entity.buffs
        );
      } catch (_) {
        wisp._spiritInfo = null;
      }
    }
    _lastFoundWisp = wisp;
  } else if (wisp) {
    wisp.d = Math.hypot(wisp.x - player.gridX, wisp.y - player.gridY);
  }

  if (!wisp) {
    return handleMissingAzmeriWisp(player, isTracking, now);
  }

  const sameSession = isTracking && isSameContinuingEscort(wisp);
  if (!sameSession) {
    log(`[Azmeri] locked wisp ${wisp.key} via ${wisp.source} at ${Math.round(wisp.d)}u`);
    S.azmeriStartAt = now;
    S.azmeriArrivedAt = 0;
    S.azmeriBestD = wisp.d;
    S.azmeriBestAt = now;
    _wispTrail.length = 0;
    _cachedWispLeadX = NaN;
    _cachedWispLeadY = NaN;
  }

  S.azmeriWispId = sameSession ? wisp.id || S.azmeriWispId || 0 : wisp.id || 0;
  S.azmeriActiveKey = wisp.key;
  S.azmeriWispX = wisp.x;
  S.azmeriWispY = wisp.y;
  S.azmeriWispLastSeenAt = now;
  if (!S.azmeriStartAt) S.azmeriStartAt = now;
  if (!S.azmeriBestAt) S.azmeriBestAt = now;

  if (wisp.d <= AZMERI_LEASH_R) {
    S.azmeriBestD = wisp.d;
    S.azmeriBestAt = now;
  } else if (wisp.d < S.azmeriBestD - 4) {
    S.azmeriBestD = wisp.d;
    S.azmeriBestAt = now;
  }
  if (now - S.azmeriStartAt > WISP_ESCORT_HARD_CAP_MS) {
    log(`[Azmeri] escort hard cap reached (${wisp.key}) -> marking done`);
    clearActiveWisp(true, 0, now);
    return false;
  }
  if (wisp.d > AZMERI_LEASH_R && now - S.azmeriBestAt > WISP_STALL_TIMEOUT_MS) {
    log(`[Azmeri] stalled chasing ${wisp.key} (${Math.round(wisp.d)}u) -> blacklisting 3m`);
    clearActiveWisp(false, now + 180000, now);
    return false;
  }
  if (!wisp.entity && wisp.d <= AZMERI_HOLD_R) {
    if (!S.azmeriArrivedAt) S.azmeriArrivedAt = now;
    if (now - S.azmeriArrivedAt > 3500) {
      log(`[Azmeri] minimap icon ${wisp.key} had no live spirit 3.5s after arrival -> marking done`);
      clearActiveWisp(true, 0, now);
      return false;
    }
  } else {
    S.azmeriArrivedAt = 0;
  }

  tryInteractWispShrine(wisp, player, now, deps);

  if (now < (S.dodgeMoveSuppressUntil || 0)) {
    return true;
  }

  const leadPt = recordWispVelocityLead(wisp.x, wisp.y, now, freshScan);
  const wispInfo = wisp._spiritInfo || null;
  const wispLabel =
    wispInfo && wispInfo.label ? `${wispInfo.label}${wispInfo.focus ? ` (${wispInfo.focus})` : ''}` : 'Azmeri Wisp';
  const band = getAzmeriPacingBand(wisp.d);
  if (band === 'catchup') {
    if (now - wispWalkAt > 200) {
      wispWalkAt = now;
      MI.walkStep(MOV.azmeri, leadPt.x, leadPt.y, 'Azmeri Wisp Catchup', '');
    } else {
      MI.step(MOV.azmeri);
    }
    S.statusMessage = `${wispLabel}: catchup (${Math.round(wisp.d)}u > ${AZMERI_LEASH_R}u)`;
    return true;
  }

  if (band === 'trail') {
    if (now - wispWalkAt > 420) {
      wispWalkAt = now;
      MI.walkStep(MOV.azmeri, leadPt.x, leadPt.y, 'Azmeri Wisp Trail', '');
    } else {
      MI.step(MOV.azmeri);
    }
    S.statusMessage = `${wispLabel}: trailing (${Math.round(wisp.d)}u)`;
    return true;
  }

  MI.hold(MOV.azmeri);
  S.statusMessage = `${wispLabel}: holding (${Math.round(wisp.d)}u < ${AZMERI_HOLD_R}u)`;
  return true;
}

export default {
  AZMERI_ICON_TYPE,
  AZMERI_LEASH_R,
  AZMERI_HOLD_R,
  resetAzmeriWispState,
  isAzmeriWispEntity,
  findAzmeriWisp,
  getAzmeriPacingBand,
  clampWispPosition,
  azmeriWispTick,
};
