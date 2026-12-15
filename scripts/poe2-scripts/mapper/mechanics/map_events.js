import {
  poe2,
  POE2Cache,
  isPassiveBoneWallEntity,
  isEncounterDaemonEntity,
  isFriendlyMonsterNpcEntity,
  isMonsterEmergingEntity,
} from '../../poe2_cache.js';
import { isUserPtr, isInGameMemorySafe, ru8 } from '../../core/offsets.js';
import { advanceClock } from '../../core/goal_arbiter.js';
import { PACKET_CAPS, buildInteractPacket, sendPacketSafe, isValidServerEntityId } from '../../core/packets.js';
import { SessionLedger } from '../../core/session_ledger.js';
import { hasCursorItem } from '../../inventory.js';
import { hasFreezeImmunityBuff } from '../../core/trigger_engine.js';
import { MI } from '../../movement_intents.js';
import { MB } from '../../movement_broker.js';
import { S, MOV, log, registerResetHook } from '../state.js';
import { registerDeadlineShift, shiftTime } from '../../core/session/clock.js';
import {
  RITUAL_ARENA_R,
  ritualTick,
  syncActiveRitualRing,
  clampRitualPosition,
  isRitualShopTransactionActive,
  isRitualApproachingOrPending,
  clearRitualActiveOnDeath,
} from './ritual.js';
import { AZMERI_LEASH_R, azmeriWispTick, clampWispPosition, clearAzmeriActiveOnDeath } from './azmeri_wisp.js';
import { expeditionTick, grandExpeditionMap } from './expedition.js';

export const OBJ_DRIVABLE = Object.freeze({
  Abyss: 'abyss',
  AbyssDepths: 'depths',
  Breach: 'breach',
  Breach2: 'breach2',
  Incursion: 'incursion',
  Expedition2: 'verisium',
  Ritual: 'ritual',
  RareMonsters: 'rare',
});

const TB_ACTIVE_OFF_B = 0x30;

const _abyssStCache = new Map();
const _sawNotDoneIds = new Set();
const ABYSS_REACH = 35;
const ABYSS_DWELL_MS = 45000;
const ABYSS_CLEAR_MS = 12000;
const ABYSS_ESSENCE_UNLOCK_R = 120;
const ABYSS_ESSENCE_UNLOCK_MS = 25000;
const ABYSS_ESSENCE_INTERACT_COOLDOWN_MS = 1200;

const BREACH_WALK_INTERACT_D = 18;
const BREACH_RING_ACTIVE_R = 185;
const BREACH_IDLE_GRACE_MS = 6500;
const BREACH_HARD_CAP_MS = 95000;
const BREACH_WALK_STALL_MS = 20000;
const BREACH_CLICK_COOLDOWN_MS = 1200;

const INCURSION_INTERACT_COOLDOWN_MS = 1500;
const INCURSION_WAVE_CALM_MS = 2500;
const INCURSION_WAVE_CAP_MS = 30000;
const DELIRIUM_REACH = 200;
const DELIRIUM_RETAIN_MS = 4000;
const DELIRIUM_OWNED_CAP_MS = 10000;
const IDLE_MECH_SCAN_CADENCE_MS = 220;
const MECH_WALK_REISSUE_MS = 420;

let _deliriumClock = { elapsedMs: 0 };
let _arbOwnedClock = { elapsedMs: 0 };
let _arbStolenClock = { elapsedMs: 0 };
let _mainObjDone = false;
let _mainObjKind = '';
let _lastIdleMechScanAt = 0;
const _idleSlotAt = {
  delirium: 0,
  breach: 0,
  abyss: 0,
  exp: 0,
  inc: 0,
  rare: 0,
  azmeri: 0,
};
let _incBeaconClicks = 0;
let _incBeaconActivatedAt = 0;
let _incBeaconCalmAt = 0;
let _incBeaconX = NaN;
let _incBeaconY = NaN;
let _breachClickId = 0;
let _breachClickTries = 0;
let _breachClickAt = 0;
let _breachApproachStartAt = 0;
let _breachCloseStartAt = 0;
let _abyssEssenceGiveUpId = 0;
let _deliriumStepAt = 0;
let _deliriumWalkAt = 0;
let _abyssWalkAt = 0;
let _breachWalkAt = 0;
let _incursionWalkAt = 0;
let _rareWalkAt = 0;
let _cachedContentFullArea = -1;
let _cachedContentFullObj = null;
let _contentQueueArea = -1;
let _minimapIconsCache = [];
let _minimapIconsCacheAt = 0;
const ACTIVE_TILE_SCAN_MS = 200;
let _cachedEssenceAt = 0;
let _cachedEssenceEnts = null;
let _cachedAbyssAt = 0;
let _cachedAbyssEnts = null;
let _cachedBreachAt = 0;
let _cachedBreachEnts = null;
let _cachedIncursionAt = 0;
let _cachedIncursionEnts = null;
let _cachedDeliriumAt = 0;
let _cachedDeliriumEnts = null;

const MECH_HARD_CC_BUFF_IDS = new Set([
  'frozen',
  'cold_damage_and_freeze',
  'sanctum_frozen',
  'stun_display_buff',
  'heavy_stun',
  'heavy_stunned',
  'petrified',
  'petrification_statue_gaze',
]);

function isMechanicWorldSafe() {
  return !POE2Cache.inLoadingTransition && (!poe2 || isInGameMemorySafe(poe2));
}

function isMechanicPlayerReady(player) {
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

function isMechanicPlayerHardCC(player) {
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
    if (MECH_HARD_CC_BUFF_IDS.has(base)) return true;
  }
  return false;
}

function isMechanicInteractBlocked(player) {
  return !isMechanicWorldSafe() || !isMechanicPlayerReady(player) || hasCursorItem() || isMechanicPlayerHardCC(player);
}

function getCachedMinimapIcons(now = Date.now()) {
  if (!isMechanicWorldSafe()) return [];
  if (_minimapIconsCacheAt && now - _minimapIconsCacheAt < 400) return _minimapIconsCache;
  _minimapIconsCacheAt = now;
  try {
    _minimapIconsCache = typeof poe2?.getMinimapIcons === 'function' ? poe2.getMinimapIcons() || [] : [];
  } catch (_) {
    _minimapIconsCache = [];
  }
  return _minimapIconsCache;
}

export function resetMapEventsClocks() {
  _abyssStCache.clear();
  _sawNotDoneIds.clear();
  if (S._sawNotDoneIds instanceof Set) S._sawNotDoneIds.clear();
  _deliriumClock = { elapsedMs: 0 };
  _arbOwnedClock = { elapsedMs: 0 };
  _arbStolenClock = { elapsedMs: 0 };
  _mainObjDone = false;
  _mainObjKind = '';
  _lastIdleMechScanAt = 0;
  _abyssEssenceGiveUpId = 0;
  _idleSlotAt.delirium = 0;
  _idleSlotAt.breach = 0;
  _idleSlotAt.abyss = 0;
  _idleSlotAt.exp = 0;
  _idleSlotAt.inc = 0;
  _idleSlotAt.rare = 0;
  _idleSlotAt.azmeri = 0;
  _incBeaconClicks = 0;
  _incBeaconActivatedAt = 0;
  _incBeaconCalmAt = 0;
  _breachApproachStartAt = 0;
  _breachCloseStartAt = 0;
  _incBeaconX = NaN;
  _incBeaconY = NaN;
  _breachClickId = 0;
  _breachClickTries = 0;
  _breachClickAt = 0;
  _deliriumStepAt = 0;
  _deliriumWalkAt = 0;
  _abyssWalkAt = 0;
  _breachWalkAt = 0;
  _incursionWalkAt = 0;
  _rareWalkAt = 0;
  _cachedContentFullArea = -1;
  _cachedContentFullObj = null;
  _contentQueueArea = -1;
  _minimapIconsCache = [];
  _minimapIconsCacheAt = 0;
  _cachedEssenceAt = 0;
  _cachedEssenceEnts = null;
  _cachedAbyssAt = 0;
  _cachedAbyssEnts = null;
  _cachedBreachAt = 0;
  _cachedBreachEnts = null;
  _cachedIncursionAt = 0;
  _cachedIncursionEnts = null;
  _cachedDeliriumAt = 0;
  _cachedDeliriumEnts = null;
}
registerResetHook(resetMapEventsClocks);

registerDeadlineShift('map_events', (gap) => {
  S.abyssStartAt = shiftTime(S.abyssStartAt, gap);
  S.abyssBestAt = shiftTime(S.abyssBestAt, gap);
  S.abyssNoMobAt = shiftTime(S.abyssNoMobAt, gap);
  S.abyssEssenceUnlockAt = shiftTime(S.abyssEssenceUnlockAt, gap);
  S.breachActiveStartAt = shiftTime(S.breachActiveStartAt, gap);
  S.breachNoHostilesAt = shiftTime(S.breachNoHostilesAt, gap);
  S.breachWalkBestAt = shiftTime(S.breachWalkBestAt, gap);
  S.incBeaconStartAt = shiftTime(S.incBeaconStartAt, gap);
  S.deliriumTargetStart = shiftTime(S.deliriumTargetStart, gap);
  S.deliriumLastSeenAt = shiftTime(S.deliriumLastSeenAt, gap);
  S.rotRareStart = shiftTime(S.rotRareStart, gap);
  S.rotRareLastDmgAt = shiftTime(S.rotRareLastDmgAt, gap);
  _breachApproachStartAt = shiftTime(_breachApproachStartAt, gap);
  _breachCloseStartAt = shiftTime(_breachCloseStartAt, gap);
  _breachClickAt = shiftTime(_breachClickAt, gap);
  _incBeaconActivatedAt = shiftTime(_incBeaconActivatedAt, gap);
  _incBeaconCalmAt = shiftTime(_incBeaconCalmAt, gap);
});

function safeRecordMechanic(name, now) {
  try {
    SessionLedger.recordMechanic(name, now);
  } catch (_) {}
}

function readCachedContentFullOnce(now = Date.now()) {
  if (!isMechanicWorldSafe()) return {};
  const ai = POE2Cache.getArea ? POE2Cache.getArea() : null;
  if (ai && ai.isLoaded === false) return {};
  const ac = POE2Cache.getAreaChangeCount ? POE2Cache.getAreaChangeCount() : 0;
  if (_cachedContentFullArea === ac && _cachedContentFullObj !== null) {
    return _cachedContentFullObj;
  }
  const out = {};
  let rawCount = 0;
  try {
    if (typeof poe2?.getMapContentFull === 'function') {
      const full = poe2.getMapContentFull() || [];
      rawCount = full.length;
      for (let i = 0; i < full.length; i++) {
        const item = full[i];
        if (!item) continue;
        const idKey = String(item.id || '').trim();
        const nameKey = String(item.name || '').trim();
        const k = Object.prototype.hasOwnProperty.call(OBJ_DRIVABLE, idKey)
          ? idKey
          : Object.prototype.hasOwnProperty.call(OBJ_DRIVABLE, nameKey)
            ? nameKey
            : '';
        if (!k) continue;
        if (item.active === true || item.hidden === true || (item.active === undefined && item.hidden === undefined)) {
          out[k] = 0;
        }
      }
    }
  } catch (_) {}
  if (rawCount === 0 && S.mapStartWallAt > 0 && now >= S.mapStartWallAt && now - S.mapStartWallAt < 2500) {
    return out;
  }
  _cachedContentFullArea = ac;
  _cachedContentFullObj = out;
  return out;
}

function normalizeContentQueueType(rawType, rawPath) {
  const s = String(rawType || '').trim();
  if (s && Object.prototype.hasOwnProperty.call(OBJ_DRIVABLE, s)) {
    return OBJ_DRIVABLE[s];
  }
  const probe = `${s} ${String(rawPath || '')}`;
  if (/AbyssDepths|Abyss.*Depth/i.test(probe)) return 'depths';
  if (/Abyss/i.test(probe)) return 'abyss';
  if (/Breach2/i.test(probe)) return 'breach2';
  if (/Breach|Brequel/i.test(probe)) return 'breach';
  if (/Ritual/i.test(probe)) return 'ritual';
  if (/Incursion|VaalTemple|Temple/i.test(probe)) return 'incursion';
  if (/Expedition2|Verisium/i.test(probe)) return 'verisium';
  if (/Expedition/i.test(probe)) return 'expedition';
  if (/Delirium/i.test(probe)) return 'delirium';
  if (/Azmeri|Wisp/i.test(probe)) return 'azmeri';
  if (/RareMonster/i.test(probe)) return 'rare';
  return s ? s.toLowerCase() : 'content';
}

function populateContentQueueOnce(now = Date.now()) {
  if (!isMechanicWorldSafe()) return;
  const ai = POE2Cache.getArea ? POE2Cache.getArea() : null;
  if (ai && ai.isLoaded === false) return;
  const ac = POE2Cache.getAreaChangeCount ? POE2Cache.getAreaChangeCount() : 0;
  if (_contentQueueArea === ac) return;
  if (!(S.contentQueue instanceof Map) || typeof poe2?.getMapContent !== 'function') {
    _contentQueueArea = ac;
    return;
  }
  try {
    const items = poe2.getMapContent() || [];
    if (items.length === 0 && S.mapStartWallAt > 0 && now >= S.mapStartWallAt && now - S.mapStartWallAt < 2500) {
      return;
    }
    _contentQueueArea = ac;
    for (let i = 0; i < items.length; i++) {
      const c = items[i];
      if (!c || !Number.isFinite(c.gridX) || !Number.isFinite(c.gridY)) continue;
      const rawPath = String(c.path || '');
      const rawType = String(c.type || '');
      if (
        !/MapBoss|RogueExile|Azmeri|Wisp|TormentedSpirit/i.test(`${rawType} ${rawPath}`) &&
        /(?:^|\/)Monsters\//i.test(rawPath)
      ) {
        continue;
      }
      const gx = Math.round(c.gridX);
      const gy = Math.round(c.gridY);
      const normType = normalizeContentQueueType(rawType, rawPath);
      const key = `${normType}:${gx},${gy}`;
      if (!S.contentQueue.has(key)) {
        S.contentQueue.set(key, {
          key,
          type: normType,
          state: 'active',
          gridX: gx,
          gridY: gy,
          x: gx,
          y: gy,
          path: String(c.path || ''),
          address: c.address || 0,
        });
      }
    }
  } catch (_) {}
}

export function readMapObjectiveState(now = Date.now()) {
  if (POE2Cache.inLoadingTransition || (poe2 && !isInGameMemorySafe(poe2))) {
    return S._mapObjDone && typeof S._mapObjDone === 'object' ? S._mapObjDone : {};
  }
  if (S._mapObjDoneAt && now - S._mapObjDoneAt < 1200 && S._mapObjDone && typeof S._mapObjDone === 'object') {
    return S._mapObjDone;
  }

  const out = {};

  try {
    if (typeof poe2?.getMapObjectives === 'function') {
      const objs = poe2.getMapObjectives();
      if (Array.isArray(objs)) {
        for (const o of objs) {
          if (!o) continue;
          const k = o.key || o.id || o.name || o.type;
          if (!k) continue;
          out[k] = o.isCompleted || o.completed || o.state === 1 ? 1 : 0;
        }
      } else if (objs && typeof objs === 'object') {
        if (objs.mainObjective) {
          const m = objs.mainObjective;
          const mText = String(m.text || m.objective || m.name || '');
          const isDone = Boolean(m.isCompleted || m.completed || /Map\s+Completed/i.test(mText));
          _mainObjDone = isDone;
          let mk = m.id || m.key || m.name || '';
          if (!mk) {
            if (/Rare\s+Monster/i.test(mText)) {
              mk = 'RareMonsters';
              _mainObjKind = 'RareMonsters';
            } else if (/Boss/i.test(mText)) {
              mk = 'MapBoss';
              _mainObjKind = 'MapBoss';
            } else if (_mainObjKind) {
              mk = _mainObjKind;
            } else if (!isDone) {
              mk = 'MapBoss';
            } else {
              mk = 'MainObjective';
            }
          } else {
            _mainObjKind = mk;
          }
          out[mk] = isDone ? 1 : 0;
        }
        if (Array.isArray(objs.content)) {
          for (const c of objs.content) {
            if (!c) continue;
            const k = c.id || c.key || c.name;
            if (k) out[k] = c.isCompleted || c.completed ? 1 : 0;
          }
        } else if (!objs.mainObjective) {
          for (const [k, v] of Object.entries(objs)) {
            if (v === 0 || v === 1 || typeof v === 'boolean') {
              out[k] = v ? 1 : 0;
            }
          }
        }
      }
    }
  } catch (_) {}

  if (Object.keys(out).length === 0) {
    const cachedFull = readCachedContentFullOnce(now);
    const keys = Object.keys(cachedFull);
    for (let i = 0; i < keys.length; i++) {
      out[keys[i]] = cachedFull[keys[i]];
    }
  }

  S._mapObjDone = out;
  S._mapObjDoneAt = now;
  return out;
}

export function mapObjectiveComplete(name, now) {
  return readMapObjectiveState(now || Date.now())[name] === 1;
}

export function mapObjectiveExists(name, now) {
  return readMapObjectiveState(now || Date.now())[name] !== undefined;
}

export function isMainMapObjectiveDone(now = Date.now()) {
  const st = readMapObjectiveState(now);
  if (_mainObjDone) return true;
  if (st.MainObjective === 1) return true;
  if (st.MapBoss === 1 && st.RareMonsters !== 0) return true;
  if (st.RareMonsters === 1 && st.MapBoss !== 0) return true;
  return false;
}

export function isObjectiveTypeEnabled(type) {
  switch (type) {
    case 'abyss':
      return S.settings.clearAbyss !== false;
    case 'depths':
      return Boolean(S.settings.abyssalDepthsEnabled && S.settings.doAbyssalDepths !== false);
    case 'breach':
    case 'breach2':
      return S.settings.clearBreach !== false;
    case 'incursion':
      return S.settings.clearIncursion !== false;
    case 'verisium':
      return Boolean(PACKET_CAPS.VERISIUM_CRAFT_ENABLED) && S.settings.clearVerisiumRemnants !== false;
    case 'ritual':
      return S.settings.ritualEnabled !== false && S.settings.clearRitual !== false;
    case 'delirium':
      return S.settings.deliriumMirrorEnabled !== false;
    case 'rare':
      return S.settings.clearRares !== false;
    default:
      return true;
  }
}

export function getRequiredObjectiveNames(now) {
  const st = readMapObjectiveState(now || Date.now());
  const req = new Set();
  for (const name of Object.keys(st)) {
    if (st[name] === 0) req.add(name);
  }
  return req;
}

export function isRequiredType(type, now) {
  const req = getRequiredObjectiveNames(now);
  for (const nm of Object.keys(OBJ_DRIVABLE)) {
    if (OBJ_DRIVABLE[nm] === type && req.has(nm)) return true;
  }
  return false;
}

export function hasOutstandingObjectives(now) {
  const st = readMapObjectiveState(now || Date.now());
  for (const [name, done] of Object.entries(st)) {
    if (done !== 0) continue;
    if (name === 'MapBoss') continue;
    if (name === 'Expedition2' && grandExpeditionMap(st)) continue;
    const ty = OBJ_DRIVABLE[name];
    if (!ty || !isObjectiveTypeEnabled(ty)) continue;
    return true;
  }
  return false;
}

export function updateArbiterCommitClocks(dtMs, isOwnedFrame, isStolenFrame) {
  advanceClock(_arbOwnedClock, dtMs, Boolean(isOwnedFrame));
  advanceClock(_arbStolenClock, dtMs, Boolean(isStolenFrame && !isOwnedFrame));
  return {
    ownedMs: _arbOwnedClock.elapsedMs,
    stolenMs: _arbStolenClock.elapsedMs,
  };
}

export function resetArbiterCommitClocks() {
  _arbOwnedClock.elapsedMs = 0;
  _arbStolenClock.elapsedMs = 0;
}

export function arbFrozenCommitHold(recordOverride) {
  const rec = recordOverride ||
    S._arbRecord || { ownedMs: _arbOwnedClock.elapsedMs, frozenMs: _arbStolenClock.elapsedMs, pausedMs: 0 };
  if (!rec) return false;
  if ((rec.ownedMs || 0) >= 2500) return false;
  return (rec.frozenMs || 0) + (rec.pausedMs || 0) >= 3500;
}

export function isEventEntityDone(ent, opts = {}) {
  if (!ent || !ent.id) return true;
  const nm = String(ent.baseEntityPath || ent.path || ent.name || '');

  if (/Strongbox|Essence|Monolith/i.test(nm)) {
    if (ent.chestIsOpened === true) return true;
    if (ent.isTargetable === false && !opts.hostilesNear) return true;
    return false;
  }

  if (ent.chestIsOpened === true) return true;
  if (POE2Cache.inLoadingTransition || (poe2 && !isInGameMemorySafe(poe2))) return false;
  try {
    if (isUserPtr(ent.address) && typeof poe2?.isObjectiveDone === 'function') {
      const done = poe2.isObjectiveDone(Number(ent.address));
      if (opts.requireFlipToTrue) {
        if (done === false) {
          _sawNotDoneIds.add(ent.id);
          S._sawNotDoneIds.add(ent.id);
          return false;
        }
        return Boolean(
          done === true && (_sawNotDoneIds.has(ent.id) || S._sawNotDoneIds.has(ent.id)) && !opts.hostilesNear
        );
      }
      return Boolean(done === true && !opts.hostilesNear);
    }
  } catch (_) {}
  return false;
}

function abyssIconTypeExact(ent, now = Date.now()) {
  if (!ent || !isMechanicWorldSafe()) return 0;
  try {
    const hasCoords = Number.isFinite(ent.gridX) && Number.isFinite(ent.gridY);
    const gx = hasCoords ? ent.gridX : NaN;
    const gy = hasCoords ? ent.gridY : NaN;
    let bestType = 0;
    let bestD = Infinity;
    const icons = getCachedMinimapIcons(now);
    for (let i = 0; i < icons.length; i++) {
      const ic = icons[i];
      if (!ic || ic.hidden) continue;
      if (ic.iconType !== 888 && ic.iconType !== 889 && ic.iconType !== 890 && ic.iconType !== 891) continue;
      if (ent.address && ic.address && Number(ic.address) === Number(ent.address)) {
        return ic.iconType;
      }
      if (!hasCoords || !Number.isFinite(ic.gridX) || !Number.isFinite(ic.gridY)) continue;
      const d = Math.hypot(ic.gridX - gx, ic.gridY - gy);
      if (d <= 6 && d < bestD) {
        bestD = d;
        bestType = ic.iconType;
      }
    }
    return bestType;
  } catch (_) {
    return 0;
  }
}

export function abyssNodeStatus(ent, now = Date.now()) {
  if (!ent || !isUserPtr(ent.address)) return 'done';
  if (POE2Cache.inLoadingTransition || (poe2 && !isInGameMemorySafe(poe2))) return 'done';
  const cacheKey = `${ent.address}:${ent.id || 0}`;
  const cached = _abyssStCache.get(cacheKey);
  if (cached && now - cached.at < 1500) return cached.v;

  let v = 'done';
  const it = abyssIconTypeExact(ent, now);
  if (it === 888 || it === 889 || it === 890) {
    v = 'active';
  } else if (it === 891) {
    v = 'done';
  } else {
    try {
      const d = poe2.dumpEntityComponents(Number(ent.address));
      if (typeof d === 'string') {
        const tb = d.match(/TriggerableBlockage:\s+(?:\S+\s+){6}(\S+)/);
        const lowHex = tb ? String(tb[1]).replace(/^0x/i, '').slice(-2) : '';
        v = lowHex && parseInt(lowHex, 16) === 1 ? 'active' : 'done';
      } else if (d && typeof d === 'object') {
        const tbPtr = d.TriggerableBlockage;
        if (isUserPtr(tbPtr) && typeof poe2?.readMemory === 'function') {
          const b30 = ru8(poe2, tbPtr + TB_ACTIVE_OFF_B);
          v = b30 === 1 ? 'active' : 'done';
        } else {
          v = 'done';
        }
      }
    } catch (_) {
      v = 'done';
    }
  }

  if (_abyssStCache.size >= 256 && !_abyssStCache.has(cacheKey)) {
    const oldest = _abyssStCache.keys().next().value;
    if (oldest !== undefined) _abyssStCache.delete(oldest);
  }
  _abyssStCache.set(cacheKey, { v, at: now });
  return v;
}

function findUnopenedEssenceNear(player, nx, ny, now = Date.now()) {
  try {
    let ents;
    if (
      _cachedEssenceEnts &&
      _cachedEssenceAt > 0 &&
      now > _cachedEssenceAt &&
      now - _cachedEssenceAt < ACTIVE_TILE_SCAN_MS
    ) {
      ents = _cachedEssenceEnts;
    } else {
      ents =
        POE2Cache.getEntities({
          nameContains: 'Essence',
          lightweight: true,
          includeTileEntities: true,
          maxDistance: ABYSS_ESSENCE_UNLOCK_R + 40,
        }) || [];
      _cachedEssenceEnts = ents;
      _cachedEssenceAt = now;
    }
    let best = null;
    let bestD = Infinity;
    for (let i = 0; i < ents.length; i++) {
      const e = ents[i];
      if (!e || !isValidServerEntityId(e.id) || e.isTargetable === false || e.chestIsOpened === true) continue;
      if (!Number.isFinite(e.gridX) || !Number.isFinite(e.gridY)) continue;
      const d = Math.min(
        Math.hypot(e.gridX - nx, e.gridY - ny),
        Math.hypot(e.gridX - player.gridX, e.gridY - player.gridY)
      );
      if (d <= ABYSS_ESSENCE_UNLOCK_R && d < bestD) {
        bestD = d;
        best = { d, e };
      }
    }
    return best;
  } catch (_) {
    return null;
  }
}

export function abyssTryEssenceUnlock(player, now, nodeEntity, deps) {
  if (!isMechanicWorldSafe() || !isMechanicPlayerReady(player)) return false;
  if (!isRequiredType('abyss', now)) return false;
  if (!nodeEntity || abyssNodeStatus(nodeEntity, now) !== 'active') {
    S.abyssEssenceUnlockId = 0;
    return false;
  }

  const es = findUnopenedEssenceNear(player, nodeEntity.gridX, nodeEntity.gridY, now);
  if (!es) {
    S.abyssEssenceUnlockId = 0;
    return false;
  }

  if (_abyssEssenceGiveUpId && _abyssEssenceGiveUpId === nodeEntity.id) return false;
  if (S.abyssEssenceUnlockId !== nodeEntity.id) {
    S.abyssEssenceUnlockId = nodeEntity.id;
    S.abyssEssenceUnlockAt = now;
    log(`[Abyss] wave stalled by essence @(${Math.round(es.e.gridX)},${Math.round(es.e.gridY)}) -> actively unlocking`);
  }

  if (now - S.abyssEssenceUnlockAt >= ABYSS_ESSENCE_UNLOCK_MS) {
    _abyssEssenceGiveUpId = nodeEntity.id;
    S.abyssEssenceUnlockId = 0;
    return false;
  }

  const distEss = Math.hypot(es.e.gridX - player.gridX, es.e.gridY - player.gridY);
  if (distEss > 18) {
    if (now >= (S.dodgeMoveSuppressUntil || 0)) {
      if (now - _abyssWalkAt >= MECH_WALK_REISSUE_MS) {
        _abyssWalkAt = now;
        MI.walkStep(MOV.abyss, es.e.gridX, es.e.gridY, 'Abyss Essence Unlock', '');
      } else {
        MI.step(MOV.abyss);
      }
    }
    return true;
  }

  if (
    !isMechanicInteractBlocked(player) &&
    now - (S.abyssEssenceInteractAt || 0) >= ABYSS_ESSENCE_INTERACT_COOLDOWN_MS
  ) {
    S.abyssEssenceInteractAt = now;
    _cachedEssenceAt = 0;
    _cachedEssenceEnts = null;
    if (deps && typeof deps.interactWithEntity === 'function') {
      deps.interactWithEntity(es.e);
    } else {
      const pkt = buildInteractPacket(es.e.id, Math.round(es.e.gridX), Math.round(es.e.gridY));
      if (pkt) sendPacketSafe(poe2, pkt);
    }
  }
  MI.hold(MOV.abyss);
  return true;
}

function isAbyssTrackableNode(x) {
  if (!x || !x.id) return false;
  const nm = String(x.baseEntityPath || x.path || x.name || '');
  return /AbyssFinalNodeBase|AbyssStartNode|AbyssCrack|AbyssFissure|AbyssNode/i.test(nm);
}

const RARE_INVULN_BUFF_RX =
  /invulnerab|cannot_be_damaged|abyss_lightless_well_immune|immune_to_damage|essence_trapped/i;

export function isAttackableHostileMob(m) {
  if (!m || m.isLocalPlayer || (m.id !== undefined && !isValidServerEntityId(m.id))) return false;
  if (
    !m.isHostile ||
    m.entityType === 'MonsterFriendly' ||
    m.entitySubtype === 'MonsterFriendly' ||
    m.reaction === 1 ||
    m.isFriendly === true ||
    m.isAllied === true ||
    m.isMine === true
  ) {
    return false;
  }
  if (m.isAlive === false || m.isDead === true) return false;
  if (m.healthMax > 0 && (m.healthCurrent ?? 1) <= 0) return false;
  if (m.isTargetable === false || m.isHiddenMonster === true) return false;
  if (m.cannotBeDamaged === true || m.cannotBeDamagedByNonPlayer === true) return false;
  if (
    isPassiveBoneWallEntity(m) ||
    isEncounterDaemonEntity(m) ||
    isFriendlyMonsterNpcEntity(m) ||
    isMonsterEmergingEntity(m)
  ) {
    return false;
  }
  if (Array.isArray(m.buffs)) {
    for (let i = 0; i < m.buffs.length; i++) {
      const b = m.buffs[i];
      const nm = typeof b === 'string' ? b : String(b?.name || b?.id || '');
      if (nm && RARE_INVULN_BUFF_RX.test(nm)) return false;
    }
  }
  return true;
}

export function abyssTick(player, now, deps) {
  if (S.settings.clearAbyss === false || !isMechanicPlayerReady(player)) {
    if (S.abyssId || S.abyssEssenceUnlockId) {
      S.abyssId = 0;
      S.abyssEssenceUnlockId = 0;
    }
    MI.release('abyss');
    return false;
  }
  if (!isMechanicWorldSafe()) return false;

  let nodes;
  try {
    let raw;
    if (_cachedAbyssEnts && _cachedAbyssAt > 0 && now > _cachedAbyssAt && now - _cachedAbyssAt < ACTIVE_TILE_SCAN_MS) {
      raw = _cachedAbyssEnts;
    } else {
      raw =
        POE2Cache.getEntities({
          nameContains: 'Abyss',
          lightweight: true,
          includeTileEntities: true,
          maxDistance: 240,
        }) || [];
      _cachedAbyssEnts = raw;
      _cachedAbyssAt = now;
    }
    nodes = raw.filter((x) => {
      if (!isAbyssTrackableNode(x)) return false;
      if (abyssNodeStatus(x, now) !== 'active') return false;
      if ((S.abyssBlacklist.get(x.id) || 0) > now) return false;
      return Number.isFinite(x.gridX) && Number.isFinite(x.gridY);
    });
  } catch (_) {
    nodes = [];
  }

  let target = nodes.find((n) => n.id === S.abyssId) || null;
  if (!target && nodes.length > 0) {
    nodes.sort((a, b) => {
      const aFinal = /AbyssFinalNodeBase/i.test(String(a.baseEntityPath || a.path || a.name || '')) ? 0 : 1;
      const bFinal = /AbyssFinalNodeBase/i.test(String(b.baseEntityPath || b.path || b.name || '')) ? 0 : 1;
      if (aFinal !== bFinal) return aFinal - bFinal;
      return (
        Math.hypot(a.gridX - player.gridX, a.gridY - player.gridY) -
        Math.hypot(b.gridX - player.gridX, b.gridY - player.gridY)
      );
    });
    target = nodes[0];
    S.abyssId = target.id;
    S.abyssStartAt = now;
    S.abyssDwell = 0;
    S.abyssBestDist = Infinity;
    S.abyssBestAt = now;
    S.abyssNoMobAt = 0;
    S.abyssNodeX = target.gridX;
    S.abyssNodeY = target.gridY;
  }

  if (!target) {
    if (S.abyssId) {
      safeRecordMechanic('Abyss', now);
      S.abyssId = 0;
      S.abyssEssenceUnlockId = 0;
      S.abyssLootDwellAt = 0;
      MI.release('abyss');
    }
    return false;
  }

  const d = Math.hypot(target.gridX - player.gridX, target.gridY - player.gridY);
  const dodgeRecent = S.dodgeMoveSuppressUntil > 0 && now - S.dodgeMoveSuppressUntil <= 1200;
  if (d < S.abyssBestDist - 6 || (dodgeRecent && d > S.abyssBestDist + 6)) {
    S.abyssBestDist = d;
    S.abyssBestAt = now;
  }

  if (d > ABYSS_REACH) {
    if (now - S.abyssBestAt > 25000 || (S.abyssStartAt > 0 && now - S.abyssStartAt > 40000)) {
      S.abyssBlacklist.set(target.id, now + 180000);
      S.abyssId = 0;
      MI.release('abyss');
      return false;
    }
    if (now >= (S.dodgeMoveSuppressUntil || 0)) {
      if (now - _abyssWalkAt >= MECH_WALK_REISSUE_MS) {
        _abyssWalkAt = now;
        MI.walkStep(MOV.abyss, target.gridX, target.gridY, 'Abyss Node', '');
      } else {
        MI.step(MOV.abyss);
      }
    }
    S.statusMessage = `Abyss: walking to node (${Math.round(d)}u)`;
    return true;
  }

  let abyssMobsNear = 0;
  try {
    const mobs =
      typeof POE2Cache.getHostileMonsters === 'function'
        ? POE2Cache.getHostileMonsters(120) || []
        : POE2Cache.getEntities({ type: 'Monster', aliveOnly: true, lightweight: true, maxDistance: 120 }) || [];
    for (let i = 0; i < mobs.length; i++) {
      const m = mobs[i];
      if (isAttackableHostileMob(m)) abyssMobsNear++;
    }
  } catch (_) {
    abyssMobsNear = 0;
  }

  if (abyssMobsNear > 0) {
    S.abyssNoMobAt = 0;
  } else if (S.abyssNoMobAt === 0) {
    S.abyssNoMobAt = now;
  }

  if (now - S.abyssStartAt > 18000 && abyssMobsNear === 0) {
    if (abyssTryEssenceUnlock(player, now, target, deps)) {
      S.statusMessage = 'Abyss: unlocking trapping Essence';
      return true;
    }
  }

  if ((S.abyssNoMobAt && now - S.abyssNoMobAt > ABYSS_CLEAR_MS) || now - S.abyssStartAt > ABYSS_DWELL_MS) {
    S.abyssBlacklist.set(target.id, now + 600000);
    S.abyssLootDwellAt = 0;
    S.abyssId = 0;
    safeRecordMechanic('Abyss', now);
    MI.release('abyss');
    return false;
  }

  MI.hold(MOV.abyss);
  S.statusMessage = `Abyss: clearing node (${abyssMobsNear} hostiles)`;
  return true;
}

function isBreachStarterEntity(e) {
  if (!e || !isValidServerEntityId(e.id) || e.isLocalPlayer) return false;
  if (e.isTargetable === false || e.chestIsOpened === true) return false;
  const eType = String(e.entityType || '');
  if (eType === 'WorldItem' || eType === 'Item' || eType === 'Monster') return false;
  const nm = String(e.baseEntityPath || e.path || e.name || '');
  if (/Monsters\/Breach|Splinter|Tablet|Fragment|Ring|Doodad|Effect/i.test(nm)) return false;
  return (
    /Breach(?:Hand|Hive|Starter|Portal|Monolith|Brequel|Spawner|Event)|Brequel/i.test(nm) ||
    (nm.includes('MiscellaneousObjects/Breach') && !/Chest|Splinter/i.test(nm))
  );
}

function queryBreachStarterCandidates() {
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
  addList(
    POE2Cache.getEntities({ nameContains: 'Breach', lightweight: true, includeTileEntities: true, maxDistance: 220 })
  );
  addList(
    POE2Cache.getEntities({ nameContains: 'Brequel', lightweight: true, includeTileEntities: true, maxDistance: 220 })
  );
  return out;
}

function findActiveBreachCombatTarget(player, center) {
  let count = 0;
  let nearestMob = null;
  let nearestD = Infinity;
  try {
    const mobs =
      typeof POE2Cache.getHostileMonsters === 'function'
        ? POE2Cache.getHostileMonsters(BREACH_RING_ACTIVE_R) || []
        : POE2Cache.getEntities({
            type: 'Monster',
            aliveOnly: true,
            lightweight: true,
            maxDistance: BREACH_RING_ACTIVE_R,
          }) || [];
    for (let i = 0; i < mobs.length; i++) {
      const m = mobs[i];
      if (!isAttackableHostileMob(m)) continue;
      if (!Number.isFinite(m.gridX) || !Number.isFinite(m.gridY)) continue;
      const distCenter = Math.hypot(m.gridX - center.x, m.gridY - center.y);
      const isNamedBreach = /Breach|Brequel|Hive/i.test(String(m.baseEntityPath || m.path || m.name || ''));
      if (!isNamedBreach && distCenter > 110) continue;
      if (distCenter > BREACH_RING_ACTIVE_R) continue;
      count++;
      const dp = Math.hypot(m.gridX - player.gridX, m.gridY - player.gridY);
      if (dp < nearestD) {
        nearestD = dp;
        nearestMob = m;
      }
    }
  } catch (_) {
    return { count: 0, nearestMob: null, nearestD: Infinity };
  }
  return { count, nearestMob, nearestD };
}

function resetBreachWalkState(release = true) {
  S.breachWalkId = 0;
  _breachClickId = 0;
  _breachClickTries = 0;
  _breachApproachStartAt = 0;
  _breachCloseStartAt = 0;
  if (release) MI.release('breach');
}

function stepBreachStarterActivation(player, target, now, deps) {
  if (!_breachCloseStartAt) _breachCloseStartAt = now;
  if (now - _breachCloseStartAt > 12000) {
    S.rotBreachBlacklist.set(target.id, now + 120000);
    resetBreachWalkState(true);
    log(`[Breach] close-range activation timed out id=${target.id} -> blacklisted 2m`);
    return false;
  }

  MI.hold(MOV.breach);
  if (
    !isMechanicInteractBlocked(player) &&
    (_breachClickId !== target.id || now - _breachClickAt >= BREACH_CLICK_COOLDOWN_MS)
  ) {
    _breachClickId = target.id;
    _breachClickAt = now;
    _breachClickTries++;
    let ok;
    if (deps && typeof deps.interactWithEntity === 'function') {
      ok = Boolean(deps.interactWithEntity(target));
    } else {
      const pkt = buildInteractPacket(target.id, Math.round(target.gridX), Math.round(target.gridY));
      ok = pkt ? sendPacketSafe(poe2, pkt) : false;
    }

    const wave = findActiveBreachCombatTarget(player, { x: target.gridX, y: target.gridY });
    if (ok && (wave.count > 0 || _breachClickTries >= 2)) {
      S.rotBreachBlacklist.set(target.id, now + 60000);
      S.breachActiveCenter = { x: Math.round(target.gridX), y: Math.round(target.gridY), id: target.id };
      S.breachActiveStartAt = now;
      S.breachNoHostilesAt = 0;
      resetBreachWalkState(false);
      log(`[Breach] activated id=${target.id} @(${S.breachActiveCenter.x},${S.breachActiveCenter.y})`);
    } else if (_breachClickTries >= 3) {
      S.rotBreachBlacklist.set(target.id, now + 120000);
      resetBreachWalkState(true);
      return false;
    }
  }
  S.statusMessage = `Breach: activating starter (${_breachClickTries}/3)`;
  return true;
}

export function breachTick(player, now, deps) {
  if (S.settings.clearBreach === false || !isMechanicPlayerReady(player)) {
    S.breachActiveCenter = null;
    S.breachWalkId = 0;
    _breachClickId = 0;
    _breachClickTries = 0;
    MI.release('breach');
    return false;
  }
  if (!isMechanicWorldSafe()) return false;

  if (S.breachActiveCenter) {
    const { count: breachMobs, nearestMob, nearestD } = findActiveBreachCombatTarget(player, S.breachActiveCenter);

    if (breachMobs > 0) {
      S.breachNoHostilesAt = 0;
    } else if (!S.breachNoHostilesAt) {
      S.breachNoHostilesAt = now;
    }

    const activeElapsed = now - S.breachActiveStartAt;
    const calmMs = S.breachNoHostilesAt ? now - S.breachNoHostilesAt : 0;

    if (calmMs > BREACH_IDLE_GRACE_MS || activeElapsed > BREACH_HARD_CAP_MS) {
      S.breachActiveCenter = null;
      safeRecordMechanic('Breach', now);
      MI.release('breach');
      return false;
    }

    if (now >= (S.dodgeMoveSuppressUntil || 0)) {
      if (nearestMob && nearestD > 28) {
        if (now - _breachWalkAt >= MECH_WALK_REISSUE_MS) {
          _breachWalkAt = now;
          MI.walkStep(MOV.breach, nearestMob.gridX, nearestMob.gridY, 'Breach Wave', '');
        } else {
          MI.step(MOV.breach);
        }
      } else {
        const dCenter = Math.hypot(S.breachActiveCenter.x - player.gridX, S.breachActiveCenter.y - player.gridY);
        if (dCenter > 85) {
          if (now - _breachWalkAt >= MECH_WALK_REISSUE_MS) {
            _breachWalkAt = now;
            MI.walkStep(MOV.breach, S.breachActiveCenter.x, S.breachActiveCenter.y, 'Breach Ring', '');
          } else {
            MI.step(MOV.breach);
          }
        } else {
          MI.hold(MOV.breach);
        }
      }
    }
    S.statusMessage = `Breach: fighting wave (${breachMobs} mobs, ${Math.round(activeElapsed / 1000)}s)`;
    return true;
  }

  let target = null;
  let bestD = Infinity;
  try {
    let ents;
    if (
      !_breachClickId &&
      _cachedBreachEnts &&
      _cachedBreachAt > 0 &&
      now > _cachedBreachAt &&
      now - _cachedBreachAt < ACTIVE_TILE_SCAN_MS
    ) {
      ents = _cachedBreachEnts;
    } else {
      ents = queryBreachStarterCandidates();
      _cachedBreachEnts = ents;
      _cachedBreachAt = now;
    }
    for (let i = 0; i < ents.length; i++) {
      const e = ents[i];
      if (!isBreachStarterEntity(e)) continue;
      if (!Number.isFinite(e.gridX) || !Number.isFinite(e.gridY)) continue;
      if ((S.rotBreachBlacklist.get(e.id) || 0) > now) continue;
      if (isEventEntityDone(e, { hostilesNear: false })) continue;
      const d = Math.hypot(e.gridX - player.gridX, e.gridY - player.gridY);
      if (d < bestD) {
        bestD = d;
        target = e;
      }
    }
  } catch (_) {
    target = null;
  }

  if (!target) {
    if (
      _breachClickId &&
      now - _breachClickAt < 5000 &&
      Number.isFinite(player.gridX) &&
      Number.isFinite(player.gridY)
    ) {
      S.breachActiveCenter = { x: Math.round(player.gridX), y: Math.round(player.gridY), id: _breachClickId };
      S.breachActiveStartAt = now;
      S.breachNoHostilesAt = 0;
      S.rotBreachBlacklist.set(_breachClickId, now + 60000);
      S.breachWalkId = 0;
      _breachClickId = 0;
      _breachClickTries = 0;
      _cachedBreachAt = 0;
      _cachedBreachEnts = null;
      MI.hold(MOV.breach);
      return true;
    }
    if (S.breachWalkId) {
      S.breachWalkId = 0;
      _breachClickId = 0;
      _breachClickTries = 0;
      _breachApproachStartAt = 0;
      _breachCloseStartAt = 0;
      MI.release('breach');
    }
    return false;
  }

  const breachDodgeRecent = S.dodgeMoveSuppressUntil > 0 && now - S.dodgeMoveSuppressUntil <= 1200;
  if (S.breachWalkId !== target.id) {
    S.breachWalkId = target.id;
    S.breachWalkBestD = bestD;
    S.breachWalkBestAt = now;
    _breachApproachStartAt = now;
    _breachCloseStartAt = 0;
    _breachClickId = 0;
    _breachClickTries = 0;
  } else if (bestD < S.breachWalkBestD - 4 || (breachDodgeRecent && bestD > S.breachWalkBestD + 6)) {
    S.breachWalkBestD = bestD;
    S.breachWalkBestAt = now;
  }
  const breachApproachCapped = _breachApproachStartAt > 0 && now - _breachApproachStartAt > 35000;
  if (bestD > BREACH_WALK_INTERACT_D && (now - S.breachWalkBestAt > BREACH_WALK_STALL_MS || breachApproachCapped)) {
    S.rotBreachBlacklist.set(target.id, now + 180000);
    resetBreachWalkState(true);
    log(`[Breach] stalled approaching id=${target.id} -> blacklisted 3m`);
    return false;
  }

  if (bestD > BREACH_WALK_INTERACT_D) {
    _breachCloseStartAt = 0;
    if (now >= (S.dodgeMoveSuppressUntil || 0)) {
      if (now - _breachWalkAt >= MECH_WALK_REISSUE_MS) {
        _breachWalkAt = now;
        MI.walkStep(MOV.breach, target.gridX, target.gridY, 'Breach', '');
      } else {
        MI.step(MOV.breach);
      }
    }
    S.statusMessage = `Breach: approaching (${Math.round(bestD)}u)`;
    return true;
  }

  if (!_breachCloseStartAt) _breachCloseStartAt = now;
  return stepBreachStarterActivation(player, target, now, deps);
}

function countHostilesNearPoint(cx, cy, radius) {
  let n = 0;
  try {
    const mobs =
      typeof POE2Cache.getHostileMonsters === 'function'
        ? POE2Cache.getHostileMonsters(radius + 40) || []
        : POE2Cache.getEntities({ type: 'Monster', aliveOnly: true, lightweight: true, maxDistance: radius + 40 }) ||
          [];
    for (let i = 0; i < mobs.length; i++) {
      const m = mobs[i];
      if (!isAttackableHostileMob(m)) continue;
      if (!Number.isFinite(m.gridX) || !Number.isFinite(m.gridY)) continue;
      if (Math.hypot(m.gridX - cx, m.gridY - cy) <= radius) n++;
    }
  } catch (_) {
    return 0;
  }
  return n;
}

const INCURSION_BEACON_QUERIES = Object.freeze([
  Object.freeze({ nameContains: 'Incursion', lightweight: true, includeTileEntities: true, maxDistance: 200 }),
  Object.freeze({ nameContains: 'PrecursorBeacon', lightweight: true, includeTileEntities: true, maxDistance: 200 }),
  Object.freeze({ nameContains: 'VaalBeacon', lightweight: true, includeTileEntities: true, maxDistance: 200 }),
]);

function queryIncursionBeaconEntities(now) {
  if (
    _cachedIncursionEnts &&
    _cachedIncursionAt > 0 &&
    now > _cachedIncursionAt &&
    now - _cachedIncursionAt < ACTIVE_TILE_SCAN_MS
  ) {
    return _cachedIncursionEnts;
  }
  const seenIncIds = new Set();
  const ents = [];
  for (let n = 0; n < INCURSION_BEACON_QUERIES.length; n++) {
    const part = POE2Cache.getEntities({ ...INCURSION_BEACON_QUERIES[n] }) || [];
    for (let i = 0; i < part.length; i++) {
      const it = part[i];
      if (!it || (it.id != null && seenIncIds.has(it.id))) continue;
      if (it.id != null) seenIncIds.add(it.id);
      ents.push(it);
    }
  }
  _cachedIncursionEnts = ents;
  _cachedIncursionAt = now;
  return ents;
}

export function incursionTick(player, now, deps) {
  if (S.settings.clearIncursion === false || !isMechanicPlayerReady(player)) {
    S.incBeaconId = 0;
    _incBeaconClicks = 0;
    _incBeaconActivatedAt = 0;
    _incBeaconCalmAt = 0;
    _incBeaconX = NaN;
    _incBeaconY = NaN;
    MI.release('incursion');
    return false;
  }
  if (!isMechanicWorldSafe()) return false;

  if (_incBeaconActivatedAt > 0 && Number.isFinite(_incBeaconX) && Number.isFinite(_incBeaconY)) {
    const hostiles = countHostilesNearPoint(_incBeaconX, _incBeaconY, 95);
    if (hostiles > 0) {
      _incBeaconCalmAt = 0;
    } else if (!_incBeaconCalmAt) {
      _incBeaconCalmAt = now;
    }
    const elapsed = now - _incBeaconActivatedAt;
    const calmMs = _incBeaconCalmAt ? now - _incBeaconCalmAt : 0;
    if ((elapsed >= 2500 && calmMs >= INCURSION_WAVE_CALM_MS) || elapsed >= INCURSION_WAVE_CAP_MS) {
      _incBeaconActivatedAt = 0;
      _incBeaconCalmAt = 0;
      _incBeaconX = NaN;
      _incBeaconY = NaN;
      safeRecordMechanic('Incursion', now);
      MI.release('incursion');
      return false;
    }
    if (now >= (S.dodgeMoveSuppressUntil || 0)) {
      const d = Math.hypot(_incBeaconX - player.gridX, _incBeaconY - player.gridY);
      if (d > 55) {
        if (now - _incursionWalkAt >= MECH_WALK_REISSUE_MS) {
          _incursionWalkAt = now;
          MI.walkStep(MOV.incursion, _incBeaconX, _incBeaconY, 'Incursion Wave', '');
        } else {
          MI.step(MOV.incursion);
        }
      } else {
        MI.hold(MOV.incursion);
      }
    }
    S.statusMessage = `Incursion: clearing spawned wave (${hostiles} hostiles)`;
    return true;
  }

  let beacon = null;
  let bestD = Infinity;
  try {
    const ents = queryIncursionBeaconEntities(now);
    for (let i = 0; i < ents.length; i++) {
      const e = ents[i];
      if (
        !e ||
        !isValidServerEntityId(e.id) ||
        e.isTargetable === false ||
        !Number.isFinite(e.gridX) ||
        !Number.isFinite(e.gridY)
      ) {
        continue;
      }
      if ((S.incBeaconBlacklist.get(e.id) || 0) > now || S.incursionRecentlyDone.has(e.id)) continue;
      if (
        !/Beacon|Altar|Console|Device|PrecursorBeaconAc(?:t)?ive/i.test(
          String(e.baseEntityPath || e.path || e.name || '')
        )
      ) {
        continue;
      }
      if (isEventEntityDone(e, { hostilesNear: false })) continue;
      const d = Math.hypot(e.gridX - player.gridX, e.gridY - player.gridY);
      if (d < bestD) {
        bestD = d;
        beacon = e;
      }
    }
  } catch (_) {
    beacon = null;
  }

  if (!beacon) {
    if (S.incBeaconId) {
      if (_incBeaconClicks > 0 && now - (S.incBeaconInteractAt || 0) < 5000) {
        S.incursionRecentlyDone.add(S.incBeaconId);
        _incBeaconActivatedAt = now;
        _incBeaconCalmAt = 0;
        S.incBeaconId = 0;
        _incBeaconClicks = 0;
        return true;
      }
      S.incBeaconId = 0;
      _incBeaconClicks = 0;
      MI.release('incursion');
    }
    return false;
  }

  if (S.incBeaconId !== beacon.id) {
    S.incBeaconId = beacon.id;
    S.incBeaconStartAt = now;
    S.incBeaconDwell = 0;
    _incBeaconClicks = 0;
  }

  if (now - S.incBeaconStartAt > 20000) {
    S.incBeaconBlacklist.set(beacon.id, now + 180000);
    S.incBeaconId = 0;
    _incBeaconClicks = 0;
    MI.release('incursion');
    return false;
  }

  if (bestD > 18) {
    if (now >= (S.dodgeMoveSuppressUntil || 0)) {
      if (now - _incursionWalkAt >= MECH_WALK_REISSUE_MS) {
        _incursionWalkAt = now;
        MI.walkStep(MOV.incursion, beacon.gridX, beacon.gridY, 'Incursion Beacon', '');
      } else {
        MI.step(MOV.incursion);
      }
    }
    S.statusMessage = `Incursion: walking to beacon (${Math.round(bestD)}u)`;
    return true;
  }

  if (!isMechanicInteractBlocked(player) && now - (S.incBeaconInteractAt || 0) >= INCURSION_INTERACT_COOLDOWN_MS) {
    S.incBeaconInteractAt = now;
    _cachedIncursionAt = 0;
    _cachedIncursionEnts = null;
    _incBeaconX = Math.round(beacon.gridX);
    _incBeaconY = Math.round(beacon.gridY);
    _incBeaconClicks++;
    if (deps && typeof deps.interactWithEntity === 'function') {
      deps.interactWithEntity(beacon);
    } else {
      const pkt = buildInteractPacket(beacon.id, Math.round(beacon.gridX), Math.round(beacon.gridY));
      if (pkt) sendPacketSafe(poe2, pkt);
    }
    if (_incBeaconClicks >= 3) {
      S.incursionRecentlyDone.add(beacon.id);
      _incBeaconActivatedAt = now;
      _incBeaconCalmAt = 0;
      S.incBeaconId = 0;
      _incBeaconClicks = 0;
      return true;
    }
  }
  MI.hold(MOV.incursion);
  S.statusMessage = `Incursion: activating beacon (${_incBeaconClicks}/3)`;
  return true;
}

function findDeliriumMirror(px, py, preferredKey, now = Date.now()) {
  try {
    let best = null;
    let bestD = Infinity;

    let ents;
    if (
      _cachedDeliriumEnts &&
      _cachedDeliriumAt > 0 &&
      now > _cachedDeliriumAt &&
      now - _cachedDeliriumAt < ACTIVE_TILE_SCAN_MS
    ) {
      ents = _cachedDeliriumEnts;
    } else {
      const primary =
        POE2Cache.getEntities({
          nameContains: 'Delirium',
          lightweight: true,
          includeTileEntities: true,
          maxDistance: DELIRIUM_REACH,
        }) || [];
      ents =
        primary.length > 0
          ? primary
          : POE2Cache.getEntities({
              nameContains: 'Affliction',
              lightweight: true,
              includeTileEntities: true,
              maxDistance: DELIRIUM_REACH,
            }) || [];
      _cachedDeliriumEnts = ents;
      _cachedDeliriumAt = now;
    }
    for (let i = 0; i < ents.length; i++) {
      const e = ents[i];
      if (!e || e.isLocalPlayer) continue;
      if (!Number.isFinite(e.gridX) || !Number.isFinite(e.gridY)) continue;
      const eType = String(e.entityType || '');
      if (eType === 'Monster' || eType === 'WorldItem' || eType === 'Item') continue;
      const nm = String(e.baseEntityPath || e.path || e.name || '');
      if (!/Mirror|DeliriumInitiator|AfflictionInitiator|DeliriumPortal/i.test(nm)) continue;
      if (e.chestIsOpened === true) continue;
      const key = `${Math.round(e.gridX)}|${Math.round(e.gridY)}`;
      if (S.deliriumBlacklist.has(key)) continue;
      const d = Math.hypot(e.gridX - px, e.gridY - py);
      if (preferredKey && key === preferredKey) return { key, gx: e.gridX, gy: e.gridY, d, entity: e };
      if (d < bestD) {
        bestD = d;
        best = { key, gx: e.gridX, gy: e.gridY, d, entity: e };
      }
    }
    return best;
  } catch (_) {
    return 'readfail';
  }
}

export function handleDeliriumMirror(player, now, dtMs = 50) {
  if (S.settings.deliriumMirrorEnabled === false || !isMechanicPlayerReady(player)) {
    S.deliriumTargetKey = '';
    S.deliriumTargetX = NaN;
    S.deliriumTargetY = NaN;
    MI.release('delirium');
    return false;
  }
  if (!isMechanicWorldSafe()) return false;
  if (mapObjectiveComplete('Delirium', now)) {
    S.deliriumTargetKey = '';
    S.deliriumTargetX = NaN;
    S.deliriumTargetY = NaN;
    MI.release('delirium');
    return false;
  }

  const mirror = findDeliriumMirror(player.gridX, player.gridY, S.deliriumTargetKey || null, now);
  if (mirror === 'readfail') {
    if (S.deliriumLastSeenAt && now - S.deliriumLastSeenAt <= 4000) {
      S.statusMessage = 'Delirium: holding through content-read hiccup';
      if (now >= (S.dodgeMoveSuppressUntil || 0)) MI.step(MOV.delirium);
      return true;
    }
    S.deliriumTargetKey = '';
    S.deliriumTargetX = NaN;
    S.deliriumTargetY = NaN;
    MI.release('delirium');
    return false;
  }

  if (!mirror) {
    if (
      S.deliriumTargetKey &&
      Number.isFinite(S.deliriumTargetX) &&
      Number.isFinite(S.deliriumTargetY) &&
      Math.hypot(S.deliriumTargetX - player.gridX, S.deliriumTargetY - player.gridY) <= 18
    ) {
      if (!S.deliriumBlacklist.has(S.deliriumTargetKey)) {
        S.deliriumBlacklist.add(S.deliriumTargetKey);
        safeRecordMechanic('Delirium', now);
      }
      S.deliriumTargetKey = '';
      S.deliriumTargetX = NaN;
      S.deliriumTargetY = NaN;
      MI.release('delirium');
      return false;
    }

    if (
      Number.isFinite(S.deliriumTargetX) &&
      Number.isFinite(S.deliriumTargetY) &&
      S.deliriumLastSeenAt &&
      now - S.deliriumLastSeenAt < DELIRIUM_RETAIN_MS &&
      !S.deliriumBlacklist.has(`${Math.round(S.deliriumTargetX)}|${Math.round(S.deliriumTargetY)}`)
    ) {
      if (now >= (S.dodgeMoveSuppressUntil || 0)) {
        if (now - _deliriumWalkAt >= MECH_WALK_REISSUE_MS) {
          _deliriumWalkAt = now;
          MI.walkStep(MOV.delirium, S.deliriumTargetX, S.deliriumTargetY, 'Delirium', '');
        } else {
          MI.step(MOV.delirium);
        }
      }
      S.statusMessage = 'Delirium: walking through last-known mirror';
      return true;
    }
    S.deliriumTargetKey = '';
    S.deliriumTargetX = NaN;
    S.deliriumTargetY = NaN;
    MI.release('delirium');
    return false;
  }

  S.deliriumLastSeenAt = now;
  S.deliriumTargetX = mirror.gx;
  S.deliriumTargetY = mirror.gy;

  if (S.deliriumTargetKey !== mirror.key) {
    S.deliriumTargetKey = mirror.key;
    S.deliriumTargetStart = now;
    S.deliriumBestD = Infinity;
    _deliriumClock.elapsedMs = 0;
  }

  const owner = MB.cur?.owner || 'delirium';
  const isOwned = (owner === 'delirium' || owner === 'none') && now >= (S.dodgeMoveSuppressUntil || 0);
  advanceClock(_deliriumClock, dtMs, isOwned);

  const deliDodgeRecent = S.dodgeMoveSuppressUntil > 0 && now - S.dodgeMoveSuppressUntil <= 1200;
  if (mirror.d < S.deliriumBestD - 4 || (deliDodgeRecent && mirror.d > S.deliriumBestD + 6)) {
    S.deliriumBestD = mirror.d;
    _deliriumClock.elapsedMs = 0;
  }

  if (mirror.d <= 4) {
    S.deliriumBlacklist.add(mirror.key);
    safeRecordMechanic('Delirium', now);
  }

  if (
    _deliriumClock.elapsedMs > DELIRIUM_OWNED_CAP_MS ||
    (S.deliriumTargetStart > 0 && now - S.deliriumTargetStart > 35000)
  ) {
    S.deliriumBlacklist.add(mirror.key);
    log(`[Delirium] mirror (${mirror.key}) unreachable -> blacklisted`);
    S.deliriumTargetKey = '';
    S.deliriumTargetStart = 0;
    S.deliriumTargetX = NaN;
    S.deliriumTargetY = NaN;
    MI.release('delirium');
    return false;
  }

  if (now >= (S.dodgeMoveSuppressUntil || 0)) {
    const stepInterval = Math.max(80, Number(S.settings.moveIntervalMs || 140));
    if (mirror.d < 45) {
      if (now - _deliriumStepAt >= stepInterval) {
        _deliriumStepAt = now;
        const dx = mirror.gx - player.gridX;
        const dy = mirror.gy - player.gridY;
        const mag = Math.hypot(dx, dy) || 1;
        const pushX = dx + (dx / mag) * 8;
        const pushY = dy + (dy / mag) * 8;
        MI.gridStep(MOV.delirium, pushX, pushY, false);
      }
    } else if (now - _deliriumWalkAt >= MECH_WALK_REISSUE_MS) {
      _deliriumWalkAt = now;
      MI.walk(MOV.delirium, mirror.gx, mirror.gy, 'Delirium', '');
      MI.step(MOV.delirium);
    } else {
      MI.step(MOV.delirium);
    }
  }
  S.statusMessage = `Delirium -> stepping through mirror (${Math.round(mirror.d)}u)`;
  return true;
}

function clampTargetToActiveMechanic(tx, ty) {
  if (S.ritualActive && Number.isFinite(S.ritualAnchorX) && Number.isFinite(S.ritualAnchorY)) {
    return clampRitualPosition(tx, ty);
  }
  if (
    (S.azmeriWispId || S.azmeriActiveKey) &&
    Number.isFinite(S.azmeriWispX) &&
    Number.isFinite(S.azmeriWispY) &&
    Date.now() - (S.azmeriWispLastSeenAt || 0) < 3500
  ) {
    return clampWispPosition(tx, ty, S.azmeriWispX, S.azmeriWispY);
  }
  return { x: tx, y: ty };
}

function isWithinActiveMechanicLeash(x, y) {
  if (S.ritualActive && Number.isFinite(S.ritualAnchorX) && Number.isFinite(S.ritualAnchorY)) {
    return Math.hypot(x - S.ritualAnchorX, y - S.ritualAnchorY) <= RITUAL_ARENA_R - 4;
  }
  if ((S.azmeriWispId || S.azmeriActiveKey) && Number.isFinite(S.azmeriWispX) && Number.isFinite(S.azmeriWispY)) {
    return Math.hypot(x - S.azmeriWispX, y - S.azmeriWispY) <= AZMERI_LEASH_R;
  }
  return true;
}

function computeRareEffectiveHp(mob) {
  const hp = Number(mob?.healthCurrent ?? mob?.hp ?? NaN);
  const es = Number(mob?.esCurrent ?? mob?.es ?? 0);
  if (!Number.isFinite(hp)) return NaN;
  return hp + (Number.isFinite(es) && es > 0 ? es : 0);
}

export function isRareEngageable(m, now = Date.now()) {
  if (!m || !isValidServerEntityId(m.id) || m.isLocalPlayer) return false;
  if ((m.rarity || 0) !== 2) return false;
  if (m.isAlive === false || m.isDead === true) return false;
  if (m.healthMax > 0 && (m.healthCurrent ?? 1) <= 0) return false;
  if (
    m.isHostile === false ||
    m.entityType === 'MonsterFriendly' ||
    m.entitySubtype === 'MonsterFriendly' ||
    m.reaction === 1 ||
    m.isFriendly === true ||
    m.isAllied === true ||
    m.isMine === true ||
    m.isTargetable === false
  ) {
    return false;
  }
  if (m.cannotBeDamaged || m.cannotBeDamagedByNonPlayer || m.isHiddenMonster) return false;
  if (
    isPassiveBoneWallEntity(m) ||
    isEncounterDaemonEntity(m) ||
    isFriendlyMonsterNpcEntity(m) ||
    isMonsterEmergingEntity(m)
  ) {
    return false;
  }
  if ((S.rotRareBlacklist.get(m.id) || 0) > now) return false;
  if (!Number.isFinite(m.gridX) || !Number.isFinite(m.gridY)) return false;
  if (Array.isArray(m.buffs)) {
    for (let i = 0; i < m.buffs.length; i++) {
      const b = m.buffs[i];
      const nm = typeof b === 'string' ? b : String(b?.name || b?.id || '');
      if (nm && RARE_INVULN_BUFF_RX.test(nm)) return false;
    }
  }
  return true;
}

export function rareTick(player, now, opts = null) {
  if (!isMechanicPlayerReady(player) || S.settings.clearRares === false) {
    if (S.rotRareId) {
      S.rotRareId = 0;
      S.rotRareStart = 0;
      S.rotRareHp = NaN;
      S.rotRareLastDmgAt = 0;
    }
    MI.release('rare');
    return false;
  }
  if (!isMechanicWorldSafe()) return false;
  const leashOnly = Boolean(opts && opts.withinActiveLeash);

  let target = null;
  let bestD = Infinity;
  try {
    const broad =
      POE2Cache.getEntities({
        type: 'Monster',
        aliveOnly: true,
        lightweight: true,
        includeBuffs: true,
        maxDistance: 135,
      }) || [];
    let mobs = broad;
    if (broad.length >= 128) {
      const rareSub =
        POE2Cache.getEntities({
          type: 'Monster',
          subtype: 'MonsterRare',
          aliveOnly: true,
          lightweight: true,
          includeBuffs: true,
          maxDistance: 135,
        }) || [];
      if (rareSub.length > 0) {
        const seenIds = new Set();
        const merged = [];
        for (let i = 0; i < rareSub.length; i++) {
          const e = rareSub[i];
          if (!e || !e.id || seenIds.has(e.id)) continue;
          seenIds.add(e.id);
          merged.push(e);
        }
        for (let i = 0; i < broad.length; i++) {
          const e = broad[i];
          if (!e || !e.id || seenIds.has(e.id)) continue;
          seenIds.add(e.id);
          merged.push(e);
        }
        mobs = merged;
      }
    }
    for (let i = 0; i < mobs.length; i++) {
      const m = mobs[i];
      if (!isRareEngageable(m, now)) continue;
      if (leashOnly && !isWithinActiveMechanicLeash(m.gridX, m.gridY)) continue;
      const d = Math.hypot(m.gridX - player.gridX, m.gridY - player.gridY);
      if (d < bestD) {
        bestD = d;
        target = m;
      }
    }
  } catch (_) {
    target = null;
  }

  if (!target) {
    if (S.rotRareId) {
      S.rotRareId = 0;
      S.rotRareStart = 0;
      S.rotRareHp = NaN;
      S.rotRareLastDmgAt = 0;
      MI.release('rare');
    }
    return false;
  }

  const curEhp = computeRareEffectiveHp(target);
  if (S.rotRareId !== target.id) {
    S.rotRareId = target.id;
    S.rotRareStart = now;
    S.rotRareHp = curEhp;
    S.rotRareLastDmgAt = now;
  } else {
    if (Number.isFinite(curEhp) && Number.isFinite(S.rotRareHp) && curEhp < S.rotRareHp) {
      S.rotRareHp = curEhp;
      S.rotRareLastDmgAt = now;
    }
    const noDamageStall = now - (S.rotRareLastDmgAt || S.rotRareStart) > 20000;
    const hardCap = now - S.rotRareStart > 60000;
    if (noDamageStall || hardCap) {
      S.rotRareBlacklist.set(target.id, now + 90000);
      S.rotRareId = 0;
      S.rotRareStart = 0;
      S.rotRareHp = NaN;
      S.rotRareLastDmgAt = 0;
      MI.release('rare');
      return false;
    }
  }

  if (now >= (S.dodgeMoveSuppressUntil || 0)) {
    const clamped = clampTargetToActiveMechanic(target.gridX, target.gridY);
    if (bestD > 34) {
      if (now - _rareWalkAt >= 350) {
        _rareWalkAt = now;
        MI.walkStep(MOV.rare, clamped.x, clamped.y, 'Rare Monster', '');
      } else {
        MI.step(MOV.rare);
      }
    } else {
      MI.hold(MOV.rare);
    }
  }
  S.statusMessage = `Rare: engaging ${target.renderName || target.baseEntityPath || target.path || target.name || 'Rare'} (${Math.round(bestD)}u)`;
  return true;
}

export function clearActiveMechanicsOnDeath(now = Date.now()) {
  S.deliriumTargetKey = '';
  S.deliriumTargetX = NaN;
  S.deliriumTargetY = NaN;
  S.breachActiveCenter = null;
  S.breachWalkId = 0;
  S.breachActiveStartAt = 0;
  S.abyssId = 0;
  S.abyssEssenceUnlockId = 0;
  S.incBeaconId = 0;
  _incBeaconActivatedAt = 0;
  S.rotRareId = 0;
  S.rotRareStart = 0;
  S.rotRareHp = NaN;
  S.rotRareLastDmgAt = 0;
  S.exp2CurId = 0;
  S.exp2Phase = 'idle';
  S.templeClearStartTime = 0;
  resetBreachWalkState(false);
  _incBeaconCalmAt = 0;
  clearRitualActiveOnDeath();
  clearAzmeriActiveOnDeath(now);
  MI.release('delirium');
  MI.release('breach');
  MI.release('abyss');
  MI.release('verisium');
  MI.release('incursion');
  MI.release('rare');
  MI.release('temple');
}

function hasActiveMechanicLock(now = Date.now()) {
  return Boolean(
    S.deliriumTargetKey ||
    S.ritualActive ||
    S.ritualAltarId ||
    isRitualApproachingOrPending() ||
    isRitualShopTransactionActive(now) ||
    S.azmeriWispId ||
    S.azmeriActiveKey ||
    S.breachActiveCenter ||
    S.breachWalkId ||
    S.abyssId ||
    S.exp2CurId ||
    S.incBeaconId ||
    _incBeaconActivatedAt > 0 ||
    S.rotRareId
  );
}

function tryMechanicSlot(slotKey, isActive, now, cadenceMs, fn) {
  if (!isActive) {
    const last = _idleSlotAt[slotKey] || 0;
    if (last > 0 && now >= last && now - last < cadenceMs) return false;
    _idleSlotAt[slotKey] = now;
  }
  return Boolean(fn());
}

export function mapEventsTick(player, _areaInfo, now, deps) {
  if (!isMechanicWorldSafe() || !isMechanicPlayerReady(player)) {
    return false;
  }

  populateContentQueueOnce(now);

  if (!hasActiveMechanicLock(now) && now - _lastIdleMechScanAt < IDLE_MECH_SCAN_CADENCE_MS) {
    return false;
  }
  _lastIdleMechScanAt = now;

  if (S.breachActiveCenter && !S.ritualActive) {
    if (breachTick(player, now, deps)) return true;
  }
  if (S.abyssId && !S.ritualActive && !S.breachActiveCenter) {
    if (abyssTick(player, now, deps)) return true;
  }

  if (
    tryMechanicSlot('delirium', Boolean(S.deliriumTargetKey), now, 250, () =>
      handleDeliriumMirror(player, now, deps?.dtMs || 50)
    )
  ) {
    return true;
  }

  let preSyncedRitualRing = null;
  if (S.ritualActive) {
    preSyncedRitualRing = syncActiveRitualRing(player, now);
    const allowLeashedRare =
      preSyncedRitualRing.active &&
      !preSyncedRitualRing.activeWisp &&
      Number.isFinite(S.ritualAnchorX) &&
      Number.isFinite(S.ritualAnchorY) &&
      Math.hypot(player.gridX - S.ritualAnchorX, player.gridY - S.ritualAnchorY) <= RITUAL_ARENA_R - 8;
    if (allowLeashedRare) {
      if (rareTick(player, now, { withinActiveLeash: true })) return true;
    } else if (S.rotRareId) {
      S.rotRareId = 0;
      S.rotRareStart = 0;
      S.rotRareHp = NaN;
      S.rotRareLastDmgAt = 0;
      MI.release('rare');
    }
  }

  const ritualDeps = preSyncedRitualRing ? { ...(deps || {}), _preSyncedRitualRing: preSyncedRitualRing } : deps;
  if (ritualTick(player, now, ritualDeps)) return true;
  if (
    tryMechanicSlot('azmeri', Boolean(S.azmeriWispId || S.azmeriActiveKey), now, 350, () =>
      azmeriWispTick(player, now, deps)
    )
  ) {
    return true;
  }
  if (
    tryMechanicSlot('breach', Boolean(S.breachActiveCenter || S.breachWalkId), now, 250, () =>
      breachTick(player, now, deps)
    )
  ) {
    return true;
  }
  if (tryMechanicSlot('abyss', Boolean(S.abyssId), now, 250, () => abyssTick(player, now, deps))) {
    return true;
  }
  if (tryMechanicSlot('exp', Boolean(S.exp2CurId), now, 280, () => expeditionTick(player, now, deps))) {
    return true;
  }
  if (
    tryMechanicSlot('inc', Boolean(S.incBeaconId || _incBeaconActivatedAt > 0), now, 280, () =>
      incursionTick(player, now, deps)
    )
  ) {
    return true;
  }
  if (tryMechanicSlot('rare', Boolean(S.rotRareId), now, 220, () => rareTick(player, now))) {
    return true;
  }

  return false;
}

export default {
  OBJ_DRIVABLE,
  resetMapEventsClocks,
  readMapObjectiveState,
  mapObjectiveComplete,
  mapObjectiveExists,
  isMainMapObjectiveDone,
  isObjectiveTypeEnabled,
  getRequiredObjectiveNames,
  isRequiredType,
  hasOutstandingObjectives,
  updateArbiterCommitClocks,
  resetArbiterCommitClocks,
  arbFrozenCommitHold,
  isEventEntityDone,
  abyssNodeStatus,
  abyssTryEssenceUnlock,
  abyssTick,
  breachTick,
  incursionTick,
  handleDeliriumMirror,
  rareTick,
  mapEventsTick,
};
