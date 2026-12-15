import { createSafeStore } from './safe_store.js';
import { OFFSETS, readAreaLevel } from './offsets.js';
import { onSessionReset } from './unified_menu_host.js';
import { RunReceipts } from './session/run_receipts.js';
import { registerDeadlineShift, shiftTime } from './session/clock.js';
import { isNonMapArea, isAbyssSubArea } from '../generated/world_areas_db.js';
import { resolveUniqueByArtKey } from '../generated/poe2_uniques_index.js';
import { POE2Cache, isEncounterDaemonEntity, isPassiveBoneWallEntity } from '../poe2_cache.js';
import { lookupBossEncounter } from './poe2_intel_catalogs.js';

const LEDGER_STORE_PATH = '../../logs/session_ledger.json';
const MAX_COMPLETED_RUNS = 100;
const MAX_RECENT_DROPS = 120;
const MAX_DROP_TIMELINE = 1000;
const MAX_BOSS_KILL_LOG = 250;
const MAX_SEEN_TIMELINE_IDS = 8192;
const MAX_SPARK_POINTS = 30;
const DEFAULT_DIVINE_CHAOS = 100;
const MARKET_RATE_SYNC_MS = 15000;
const SUMMARY_CACHE_BUCKET_MS = 500;
const DEATH_DEDUP_MS = 3000;

const RARITY_LABELS = Object.freeze(['Normal', 'Magic', 'Rare', 'Unique', 'Gem', 'Currency']);

const SUBAREA_ID_RX = /Abyssal\s*Depths|Lightless\s*Void|Dark\s*Domain|SubArea/i;
const FORBIDDEN_LOOT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MULTI_BOSS_ZONES = Object.freeze(new Set(['g3_10', 'sanctum_4', 'delirium_act1town', 'delirium_act3town']));
const PICKIT_SNAPSHOT_DEDUP_MS = 5000;
const MAX_RECENT_PICKIT_ENTRIES = 64;

function resolveLedgerUniqueName(rawUnique) {
  const s = String(rawUnique || '').trim();
  if (!s) return '';
  const resolved = resolveUniqueByArtKey(s);
  if (Array.isArray(resolved) && resolved.length === 1 && typeof resolved[0] === 'string') {
    return resolved[0];
  }
  return s;
}

function isHideoutOrTownArea(areaInfo) {
  if (!areaInfo) return true;
  const id = String(areaInfo.areaId || '').trim();
  const name = String(areaInfo.areaName || areaInfo.name || '').trim();
  if (!id && !name) return true;
  return isNonMapArea({
    areaId: id,
    areaName: name,
    isHideout: areaInfo.isHideout,
    isTown: areaInfo.isTown,
  });
}

function isMapSubArea(areaInfo) {
  if (!areaInfo) return false;
  if (isAbyssSubArea(areaInfo)) return true;
  const id = String(areaInfo.areaId || '');
  const name = String(areaInfo.areaName || areaInfo.name || '');
  return SUBAREA_ID_RX.test(id) || SUBAREA_ID_RX.test(name);
}

function makeRunKey(areaInfo) {
  if (!areaInfo) return '';
  const inst =
    areaInfo.areaInstance && Number(areaInfo.areaInstance) > 0
      ? String(areaInfo.areaInstance)
      : (areaInfo.areaHash ?? areaInfo.instanceHash ?? areaInfo.hash ?? '');
  const id = String(areaInfo.areaId || areaInfo.areaName || areaInfo.name || 'unknown');
  return inst ? `${id}#${inst}` : id;
}

function safeLootKey(rawName) {
  const s = String(rawName || 'Item');
  return FORBIDDEN_LOOT_KEYS.has(s) ? `item:${s}` : s;
}

function createEmptyState(now = Date.now()) {
  return {
    version: 1,
    sessionStartAt: now,
    divineChaosRate: DEFAULT_DIVINE_CHAOS,
    manualDivineRate: false,
    activeRun: null,
    completedRuns: [],
    recentDrops: [],
    dropTimeline: [],
    bossKillLog: [],
    archivedSessions: [],
  };
}

function sanitizeState(raw) {
  const now = Date.now();
  const base = createEmptyState(now);
  if (!raw || typeof raw !== 'object') return base;
  base.sessionStartAt = Number.isFinite(raw.sessionStartAt) && raw.sessionStartAt > 0 ? raw.sessionStartAt : now;
  base.divineChaosRate =
    Number.isFinite(raw.divineChaosRate) && raw.divineChaosRate > 0 ? raw.divineChaosRate : DEFAULT_DIVINE_CHAOS;
  base.manualDivineRate = Boolean(raw.manualDivineRate);
  base.activeRun =
    raw.activeRun && typeof raw.activeRun === 'object' && !Array.isArray(raw.activeRun) ? raw.activeRun : null;
  base.completedRuns = Array.isArray(raw.completedRuns)
    ? raw.completedRuns.filter((r) => r && typeof r === 'object').slice(-MAX_COMPLETED_RUNS)
    : [];
  base.recentDrops = Array.isArray(raw.recentDrops)
    ? raw.recentDrops.filter((d) => d && typeof d === 'object').slice(-MAX_RECENT_DROPS)
    : [];
  base.dropTimeline = Array.isArray(raw.dropTimeline)
    ? raw.dropTimeline
        .filter((d) => d && typeof d === 'object' && typeof d.name === 'string' && d.name.trim().length > 0)
        .slice(-MAX_DROP_TIMELINE)
    : [];
  base.bossKillLog = Array.isArray(raw.bossKillLog)
    ? raw.bossKillLog
        .filter((b) => b && typeof b === 'object' && typeof b.bossKey === 'string' && b.bossKey.trim().length > 0)
        .slice(-MAX_BOSS_KILL_LOG)
    : [];
  base.archivedSessions = Array.isArray(raw.archivedSessions)
    ? raw.archivedSessions.filter((s) => s && typeof s === 'object').slice(-25)
    : [];
  return base;
}

function cloneRunShallow(r) {
  const outLoot = {};
  if (r.loot && typeof r.loot === 'object') {
    const keys = Object.keys(r.loot);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      const entry = r.loot[k];
      outLoot[k] = entry && typeof entry === 'object' ? { ...entry } : entry;
    }
  }
  return {
    ...r,
    mechanics: Array.isArray(r.mechanics) ? r.mechanics.slice() : [],
    loot: outLoot,
  };
}

function csvCell(val) {
  const s = String(val == null ? '' : val);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function formatSessionDuration(totalSeconds) {
  const raw = Number(totalSeconds);
  if (!Number.isFinite(raw) || raw <= 0) return '0:00';
  const rounded = Math.round(raw);
  if (rounded >= 3600) {
    const hours = Math.floor(rounded / 3600);
    const minutes = Math.floor((rounded % 3600) / 60);
    return `${hours}h ${minutes}m`;
  }
  const minutes = Math.floor(rounded / 60);
  const seconds = rounded % 60;
  return `${minutes}:${seconds < 10 ? '0' : ''}${seconds}`;
}

export function formatAvgMapClearTime(mapsPerHour, avgClearSec = 0) {
  const direct = Number(avgClearSec);
  if (Number.isFinite(direct) && direct > 0) {
    return formatSessionDuration(direct);
  }
  const mph = Number(mapsPerHour);
  if (!Number.isFinite(mph) || mph <= 0.01) return '--';
  return formatSessionDuration(3600 / mph);
}

export const POE2_XP_CURVE = Object.freeze([
  0, 525, 1760, 3781, 7184, 12186, 19324, 29377, 43181, 61693, 85990, 117506, 157384, 207736, 269997, 346462, 439268,
  551295, 685171, 843709, 1030734, 1249629, 1504995, 1800847, 2142652, 2535122, 2984677, 3496798, 4080655, 4742836,
  5490247, 6334393, 7283446, 8348398, 9541110, 10874351, 12361842, 14018289, 15859432, 17905634, 20171471, 22679999,
  25456123, 28517857, 31897771, 35621447, 39721017, 44225461, 49176560, 54607467, 60565335, 67094245, 74247659,
  82075627, 90631041, 99984974, 110197515, 121340161, 133497202, 146749362, 161191120, 176922628, 194049893, 212684946,
  232956711, 255001620, 278952403, 304972236, 333233648, 363906163, 397194041, 433312945, 472476370, 514937180,
  560961898, 610815862, 664824416, 723298169, 786612664, 855129128, 929261318, 1009443795, 1096169525, 1189918242,
  1291270350, 1400795257, 1519130326, 1646943474, 1784977296, 1934009687, 2094900291, 2268549086, 2455921256,
  2658074992, 2876116901, 3111280300, 3364828162, 3638186694, 3932818530, 4250334444,
]);

export function xpToNextLevel(level, currentXp) {
  const lvl = Math.floor(Number(level));
  const xp = Number(currentXp);
  if (!Number.isFinite(lvl) || lvl < 1 || lvl >= 100 || !Number.isFinite(xp) || xp < 0) return null;
  const rem = POE2_XP_CURVE[lvl] - xp;
  return rem > 0 ? rem : 0;
}

export function levelProgressPct(level, currentXp) {
  const lvl = Math.floor(Number(level));
  const xp = Number(currentXp);
  if (!Number.isFinite(lvl) || lvl < 1 || !Number.isFinite(xp) || xp < 0) return 0;
  if (lvl >= 100) return 100;
  const floor = POE2_XP_CURVE[lvl - 1];
  const ceil = POE2_XP_CURVE[lvl];
  const span = ceil - floor;
  if (span <= 0) return 0;
  return Math.max(0, Math.min(100, ((xp - floor) / span) * 100));
}

export function timeToNextLevelSec(level, currentXp, xpPerHour) {
  const rate = Number(xpPerHour);
  if (!Number.isFinite(rate) || rate <= 0) return null;
  const rem = xpToNextLevel(level, currentXp);
  if (rem === null) return null;
  return (rem / rate) * 3600;
}

export function formatXpCompact(xp) {
  const n = Number(xp);
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(0)}k`;
  return String(Math.round(n));
}

function resolveLiveAreaLevel(areaInfo) {
  const fromInfo = Number(areaInfo?.areaLevel || areaInfo?.level || 0);
  if (Number.isFinite(fromInfo) && fromInfo > 0) return fromInfo;
  if (POE2Cache?.inLoadingTransition) return 0;
  try {
    const rawPoe = POE2Cache && typeof POE2Cache.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() : null;
    return readAreaLevel(rawPoe);
  } catch (_) {
    return 0;
  }
}

export function createSessionLedger(options = {}) {
  const persist = options.persist !== false;
  const store = persist
    ? createSafeStore({
        path: options.path || LEDGER_STORE_PATH,
        defaults: createEmptyState(Date.now()),
        debounceMs: Number.isFinite(options.debounceMs) ? options.debounceMs : 2500,
        validate: sanitizeState,
      })
    : null;

  let _loaded = false;
  let _state = createEmptyState(Date.now());
  let _inMapArea = false;
  let _inSubArea = false;
  let _lastTickAt = 0;
  let _lastMarketSyncAt = 0;
  let _lastDeathAt = 0;
  let _lastDeathRunKey = '';
  let _pendingEntryCostChaos = 0;

  const _seenTimelineEntityIds = new Set();
  const _seenUniqueNames = new Set();
  let _currentTimelineScope = '';
  const _recentPickitPickups = [];
  let _timelineGen = 0;

  let _xpAnchorAt = 0;
  let _xpCurLevel = 0;
  let _xpCurTotal = -1;
  let _xpGained = 0;
  let _xpLost = 0;

  function resetXpTracker() {
    _xpAnchorAt = 0;
    _xpCurLevel = 0;
    _xpCurTotal = -1;
    _xpGained = 0;
    _xpLost = 0;
  }

  function observePlayerXp(level, currentXp, now = Date.now()) {
    const lvl = Math.floor(Number(level));
    const xp = Number(currentXp);
    if (!Number.isFinite(lvl) || lvl < 1 || lvl > 100 || !Number.isFinite(xp) || xp < 0) {
      return getXpStats(now);
    }
    const ts = Number.isFinite(Number(now)) ? Number(now) : Date.now();
    if (_xpCurTotal < 0 || _xpCurLevel <= 0 || lvl < _xpCurLevel) {
      _xpAnchorAt = ts;
      _xpCurLevel = lvl;
      _xpCurTotal = xp;
      _xpGained = 0;
      _xpLost = 0;
      invalidateSummary();
      return getXpStats(ts);
    }
    const delta = xp - _xpCurTotal;
    if (delta > 0) {
      _xpGained += delta;
      _xpCurLevel = lvl;
      _xpCurTotal = xp;
      invalidateSummary();
    } else if (delta < 0) {
      const bandSpan = lvl < 100 ? Math.max(1, POE2_XP_CURVE[lvl] - POE2_XP_CURVE[lvl - 1]) : 1e9;
      if (-delta > bandSpan * 0.35) {
        _xpAnchorAt = ts;
        _xpCurLevel = lvl;
        _xpCurTotal = xp;
        _xpGained = 0;
        _xpLost = 0;
      } else {
        _xpLost += -delta;
        _xpCurTotal = xp;
      }
      invalidateSummary();
    } else if (lvl !== _xpCurLevel) {
      _xpCurLevel = lvl;
      invalidateSummary();
    }
    return getXpStats(ts);
  }

  function getXpStats(now = Date.now()) {
    const hasData = _xpCurLevel >= 1 && _xpCurTotal >= 0;
    if (!hasData) {
      return {
        hasData: false,
        level: 0,
        currentXp: 0,
        levelPct: 0,
        xpToNext: null,
        xpGained: 0,
        xpLost: 0,
        netXp: 0,
        xpPerHour: 0,
        xpPerHourText: '0/hr',
        etaSec: null,
        etaText: '--',
      };
    }
    const ts = Number.isFinite(Number(now)) ? Number(now) : Date.now();
    const elapsedSec = Math.max(0, (ts - _xpAnchorAt) / 1000);
    const netXp = _xpGained - _xpLost;
    const xpPerHour = elapsedSec >= 5 && netXp > 0 ? (netXp / elapsedSec) * 3600 : 0;
    const levelPct = Math.round(levelProgressPct(_xpCurLevel, _xpCurTotal) * 10) / 10;
    const rem = xpToNextLevel(_xpCurLevel, _xpCurTotal);
    const etaSec = timeToNextLevelSec(_xpCurLevel, _xpCurTotal, xpPerHour);
    const etaText =
      _xpCurLevel >= 100
        ? 'MAX'
        : etaSec !== null && Number.isFinite(etaSec) && etaSec <= 86400 * 7
          ? formatSessionDuration(etaSec)
          : '--';
    return {
      hasData: true,
      level: _xpCurLevel,
      currentXp: _xpCurTotal,
      levelPct,
      xpToNext: rem,
      xpGained: _xpGained,
      xpLost: _xpLost,
      netXp,
      xpPerHour,
      xpPerHourText: xpPerHour > 0 ? `${formatXpCompact(xpPerHour)}/hr` : '0/hr',
      etaSec,
      etaText,
    };
  }

  function _hydrateTimelineUniqueIndex() {
    _seenUniqueNames.clear();
    const list = Array.isArray(_state.dropTimeline) ? _state.dropTimeline : [];
    for (let i = 0; i < list.length; i++) {
      const d = list[i];
      if (d && Number(d.rarity) === 3 && d.name) {
        _seenUniqueNames.add(String(d.name).toLowerCase());
      }
    }
  }

  const MAX_KILL_TRACK_IDS = 2048;
  const KILL_TRACK_REFRESH_AT = (MAX_KILL_TRACK_IDS * 3) >> 2;

  function trackSeenAlive(map, id) {
    if (map.has(id)) {
      if (map.size >= KILL_TRACK_REFRESH_AT) {
        map.delete(id);
        map.set(id, true);
      }
      return;
    }
    if (map.size >= MAX_KILL_TRACK_IDS) {
      const oldest = map.keys().next().value;
      if (oldest !== undefined) map.delete(oldest);
    }
    map.set(id, true);
  }
  const _killSeenAlive = new Map();
  const _bossSeenAlive = new Map();
  let _bossKillGen = 0;
  let _killsSession = { normal: 0, magic: 0, rare: 0, unique: 0, total: 0 };
  let _killsZone = { normal: 0, magic: 0, rare: 0, unique: 0, total: 0 };

  function resetZoneKills() {
    _killSeenAlive.clear();
    _killsZone = { normal: 0, magic: 0, rare: 0, unique: 0, total: 0 };
  }

  function resetAllKills() {
    resetZoneKills();
    _bossSeenAlive.clear();
    _killsSession = { normal: 0, magic: 0, rare: 0, unique: 0, total: 0 };
  }

  function observeKills(entities) {
    if (!Array.isArray(entities) || entities.length === 0) return 0;
    let added = 0;
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      if (!e || e.isLocalPlayer) continue;
      if (e.entityType !== 'Monster' && !e.isMonster) continue;
      if (
        e.isHostile === false ||
        e.isFriendly === true ||
        e.isAllied === true ||
        e.isMine === true ||
        e.reaction === 1 ||
        e.entityType === 'MonsterFriendly' ||
        e.entitySubtype === 'MonsterFriendly' ||
        isEncounterDaemonEntity(e) ||
        isPassiveBoneWallEntity(e) ||
        Number(e.id) >= OFFSETS.ENTITY.VisualIdThreshold
      ) {
        continue;
      }
      const id = e.id || e.address;
      if (!id) continue;
      const hpMax = Number(e.healthMax ?? e.maxHp ?? 0);
      if (!Number.isFinite(hpMax) || hpMax <= 0) continue;
      const hpCur = Number(e.healthCurrent ?? e.hp ?? (e.isAlive === false || e.isDead === true ? 0 : 1));
      const isDeadNow = e.isAlive === false || e.isDead === true || (Number.isFinite(hpCur) && hpCur <= 0);
      if (!isDeadNow) {
        trackSeenAlive(_killSeenAlive, id);
      } else if (_killSeenAlive.get(id) === true) {
        _killSeenAlive.delete(id);
        const r = Number(e.rarity) || 0;
        const bucket = r >= 3 ? 'unique' : r === 2 ? 'rare' : r === 1 ? 'magic' : 'normal';
        _killsSession[bucket]++;
        _killsSession.total++;
        _killsZone[bucket]++;
        _killsZone.total++;
        added++;
      }
    }
    if (added > 0) invalidateSummary();
    return added;
  }

  function getKillCounts() {
    return {
      session: { ..._killsSession },
      zone: { ..._killsZone },
    };
  }

  function _isTrackableBossMonsterEntity(e) {
    if (!e || e.isLocalPlayer) return false;
    if (e.entityType !== 'Monster' && !e.isMonster) return false;
    if (Number(e.rarity) !== 3) return false;
    if (
      e.isHostile === false ||
      e.isFriendly === true ||
      e.isAllied === true ||
      e.isMine === true ||
      e.reaction === 1 ||
      e.entityType === 'MonsterFriendly' ||
      e.entitySubtype === 'MonsterFriendly' ||
      isEncounterDaemonEntity(e) ||
      isPassiveBoneWallEntity(e) ||
      Number(e.id) >= OFFSETS.ENTITY.VisualIdThreshold
    ) {
      return false;
    }
    return true;
  }

  function _resolveBossCatalogEntry(meta, zone, opts) {
    const metaResolver = opts?.byMetadata || options.byMetadata;
    const zoneResolver = opts?.byZoneCode || options.byZoneCode;
    if (meta) {
      const mHit = typeof metaResolver === 'function' ? metaResolver(meta) : lookupBossEncounter({ metadata: meta });
      if (mHit) return mHit;
    }
    if (zone) {
      if (meta && MULTI_BOSS_ZONES.has(zone.toLowerCase())) {
        return null;
      }
      const zHit = typeof zoneResolver === 'function' ? zoneResolver(zone) : lookupBossEncounter({ areaId: zone });
      if (zHit) return zHit;
    }
    return null;
  }

  function observeBossKills(entities, areaCode = '', opts = null) {
    if (!Array.isArray(entities) || entities.length === 0) return [];
    ensureLoaded();
    const zone = String(areaCode || _state.activeRun?.areaId || '').trim();
    const areaHash = Number(opts?.areaHash || 0) || 0;
    const now = Number.isFinite(opts?.now) ? Number(opts.now) : Date.now();
    const onBossKillCb = opts?.onBossKill || options.onBossKill;
    const emitted = [];

    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      if (!_isTrackableBossMonsterEntity(e)) continue;
      const id = e.id || e.address;
      if (!id) continue;
      const hpMax = Number(e.healthMax ?? e.maxHp ?? 0);
      if (!Number.isFinite(hpMax) || hpMax <= 0) continue;
      const hpCur = Number(e.healthCurrent ?? e.hp ?? (e.isAlive === false || e.isDead === true ? 0 : 1));
      const isDeadNow = e.isAlive === false || e.isDead === true || (Number.isFinite(hpCur) && hpCur <= 0);

      if (!isDeadNow) {
        trackSeenAlive(_bossSeenAlive, id);
        continue;
      }

      if (_bossSeenAlive.get(id) !== true) continue;
      _bossSeenAlive.delete(id);

      const meta = String(e.baseEntityPath || e.metadataPath || e.metadata || e.path || '').trim();
      const entry = _resolveBossCatalogEntry(meta, zone, opts);
      if (!entry) continue;

      const bossKey = String(entry.id || entry.key || entry.name || 'boss');
      const bossLabel = String(entry.name || entry.label || bossKey);
      const ev = {
        ts: now,
        kind: 'boss',
        areaHash,
        zone,
        bossKey,
        bossLabel,
        entityId: Number(e.id) || 0,
        metadata: meta,
      };
      if (!Array.isArray(_state.bossKillLog)) _state.bossKillLog = [];
      _state.bossKillLog.push(ev);
      if (_state.bossKillLog.length > MAX_BOSS_KILL_LOG) {
        _state.bossKillLog.splice(0, _state.bossKillLog.length - MAX_BOSS_KILL_LOG);
      }
      _bossKillGen++;
      if (_state.activeRun) recordBossKill(now);
      emitted.push({ ...ev });
      if (typeof onBossKillCb === 'function') {
        try {
          onBossKillCb({ ...ev });
        } catch (_) {}
      }
    }

    if (emitted.length > 0) markChanged(false);
    return emitted;
  }

  function getBossKillLog(opts = null) {
    ensureLoaded();
    const list = Array.isArray(_state.bossKillLog) ? _state.bossKillLog : [];
    const bossKeyFilter = String(opts?.bossKey || '')
      .trim()
      .toLowerCase();
    const zoneFilter = String(opts?.zone || '')
      .trim()
      .toLowerCase();
    const q = String(opts?.query || '')
      .trim()
      .toLowerCase();
    const limit = Math.max(1, Math.min(MAX_BOSS_KILL_LOG, Number(opts?.limit) || MAX_BOSS_KILL_LOG));
    const newestFirst = opts?.newestFirst !== false;
    const uniqKeys = new Set();
    for (let i = 0; i < list.length; i++) {
      if (list[i]?.bossKey) uniqKeys.add(list[i].bossKey);
    }
    const entries = [];
    const pushIfMatch = (ev) => {
      if (!ev) return;
      if (bossKeyFilter && String(ev.bossKey || '').toLowerCase() !== bossKeyFilter) return;
      if (zoneFilter && String(ev.zone || '').toLowerCase() !== zoneFilter) return;
      if (
        q &&
        !String(ev.bossLabel || '')
          .toLowerCase()
          .includes(q) &&
        !String(ev.bossKey || '')
          .toLowerCase()
          .includes(q) &&
        !String(ev.zone || '')
          .toLowerCase()
          .includes(q)
      ) {
        return;
      }
      entries.push({ ...ev });
    };
    if (newestFirst) {
      for (let i = list.length - 1; i >= 0 && entries.length < limit; i--) pushIfMatch(list[i]);
    } else {
      for (let i = 0; i < list.length && entries.length < limit; i++) pushIfMatch(list[i]);
    }
    return {
      generation: _bossKillGen,
      total: list.length,
      uniqueBossCount: uniqKeys.size,
      entries,
    };
  }

  let _mutationSeq = 0;
  let _summaryCacheSeq = -1;
  let _summaryCacheBucket = -1;
  let _summaryCacheVal = null;

  function invalidateSummary() {
    _mutationSeq++;
    _summaryCacheSeq = -1;
  }

  function ensureLoaded() {
    if (_loaded) return;
    _loaded = true;
    if (store) {
      try {
        _state = sanitizeState(store.load());
        if (_state.activeRun) {
          _state.activeRun.runningSince = 0;
        }
      } catch (_) {
        _state = createEmptyState(Date.now());
      }
    }
    _hydrateTimelineUniqueIndex();
  }

  function syncDivineRateFromMarket(now) {
    if (_state.manualDivineRate) return false;
    if (now - _lastMarketSyncAt < MARKET_RATE_SYNC_MS) return false;
    _lastMarketSyncAt = now;
    if (!POE2Cache || typeof POE2Cache.getItemPriceChaos !== 'function') return false;
    try {
      const price = POE2Cache.getItemPriceChaos('Divine Orb');
      if (Number.isFinite(price) && price >= 5 && price <= 10000) {
        if (Math.abs(_state.divineChaosRate - price) >= 0.1) {
          _state.divineChaosRate = Math.round(price * 10) / 10;
          invalidateSummary();
        }
        return true;
      }
    } catch (_) {}
    return false;
  }

  function markChanged(immediate = false) {
    invalidateSummary();
    if (!store) return;
    try {
      _state = store.setData(_state);
      if (immediate) store.flush(true);
    } catch (_) {}
  }

  function bankActiveTime(now) {
    const run = _state.activeRun;
    if (!run || !run.runningSince) return;
    const delta = Math.max(0, Math.min(600000, now - run.runningSince));
    run.activeMs = (Number(run.activeMs) || 0) + delta;
    run.runningSince = _inMapArea ? now : 0;
  }

  function finalizeActiveRun(now, reason = 'transition') {
    const run = _state.activeRun;
    if (!run) return null;
    bankActiveTime(now);
    run.runningSince = 0;
    run.endedAt = now;
    run.endReason = reason;

    const hasActivity =
      (run.activeMs || 0) >= 3000 ||
      (run.chaosEv || 0) > 0 ||
      (run.entryCostChaos || 0) > 0 ||
      (run.pickups || 0) > 0 ||
      (run.deaths || 0) > 0 ||
      Boolean(run.completed) ||
      Boolean(run.bossKilled);
    if (hasActivity) {
      _state.completedRuns.push(run);
      if (_state.completedRuns.length > MAX_COMPLETED_RUNS) {
        _state.completedRuns.splice(0, _state.completedRuns.length - MAX_COMPLETED_RUNS);
      }
    }
    _state.activeRun = null;
    _inSubArea = false;
    markChanged(false);
    return hasActivity ? run : null;
  }

  function createRun(areaInfo, now) {
    const carriedCost = _pendingEntryCostChaos > 0 ? _pendingEntryCostChaos : 0;
    _pendingEntryCostChaos = 0;
    return {
      key: makeRunKey(areaInfo),
      areaId: String(areaInfo?.areaId || ''),
      areaName: String(areaInfo?.areaName || areaInfo?.name || areaInfo?.areaId || 'Unknown Area'),
      areaLevel: resolveLiveAreaLevel(areaInfo),
      startedAt: now,
      endedAt: 0,
      runningSince: now,
      activeMs: 0,
      completed: false,
      bossKilled: false,
      deaths: 0,
      pickups: 0,
      chaosEv: 0,
      entryCostChaos: carriedCost,
      mechanics: [],
      loot: {},
    };
  }

  function onAreaChange(areaInfo, now = Date.now()) {
    ensureLoaded();
    if (!areaInfo || areaInfo.isValid === false || areaInfo.isLoaded === false) return;

    if (isHideoutOrTownArea(areaInfo)) {
      _inMapArea = false;
      _inSubArea = false;
      if (_state.activeRun) {
        bankActiveTime(now);
        _state.activeRun.runningSince = 0;
        markChanged(false);
      }
      return;
    }

    const cur = _state.activeRun;

    if (isMapSubArea(areaInfo) && cur) {
      _currentTimelineScope = makeRunKey(areaInfo);
      if (!_inSubArea || !_inMapArea) {
        _inSubArea = true;
        _inMapArea = true;
        resetZoneKills();
        _bossSeenAlive.clear();
        if (!cur.completed && !cur.runningSince) cur.runningSince = now;
        markChanged(false);
      }
      return;
    }

    const nextKey = makeRunKey(areaInfo);

    if (cur && cur.key === nextKey) {
      _currentTimelineScope = nextKey;
      const wasPaused = !_inMapArea || _inSubArea || (!cur.completed && !cur.runningSince);
      if (_inSubArea) {
        resetZoneKills();
        _bossSeenAlive.clear();
      }
      _inMapArea = true;
      _inSubArea = false;
      if (!cur.completed && !cur.runningSince) {
        cur.runningSince = now;
      }
      if (wasPaused) markChanged(false);
      return;
    }

    if (cur) {
      finalizeActiveRun(now, cur.completed ? 'completed' : 'new_area');
    }
    resetZoneKills();
    _bossSeenAlive.clear();
    _seenTimelineEntityIds.clear();
    _currentTimelineScope = nextKey;
    _inMapArea = true;
    _inSubArea = false;
    _lastDeathAt = 0;
    _lastDeathRunKey = '';
    _state.activeRun = createRun(areaInfo, now);
    markChanged(false);
  }

  function tick(now = Date.now()) {
    ensureLoaded();
    syncDivineRateFromMarket(now);
    if (_inMapArea && _state.activeRun && _state.activeRun.runningSince) {
      if (now - _lastTickAt >= 5000) {
        _lastTickAt = now;
        bankActiveTime(now);
        invalidateSummary();
        if (store && store.isDirty()) store.flush(false);
      }
    } else if (store && store.isDirty() && now - _lastTickAt >= 5000) {
      _lastTickAt = now;
      store.flush(false);
    }
  }

  function _maybeRecordPickupTimeline(item, rawName, rarity, ev, stack, run, now) {
    const entId = Number(item?.entityId ?? item?.id ?? 0) || 0;
    if (rarity !== 3 && !(ev >= 1) && !(entId > 0)) return;
    const inRun = Boolean(run && _inMapArea);
    recordTimelineDrop(
      {
        entityId: entId,
        name: rawName,
        rarity,
        areaCode: inRun ? run.areaId : '',
        areaName: inRun ? run.areaName : 'Hideout/Town',
        chaosEv: ev,
        stackSize: stack,
        source: 'pickup',
      },
      now
    );
  }

  function _pruneRecentPickitPickups(now) {
    const cutoff = now - PICKIT_SNAPSHOT_DEDUP_MS;
    let keep = 0;
    for (let i = 0; i < _recentPickitPickups.length; i++) {
      const r = _recentPickitPickups[i];
      if (r.qty > 0 && r.ts >= cutoff) {
        _recentPickitPickups[keep++] = r;
      }
    }
    _recentPickitPickups.length = keep;
  }

  function _consumeRecentPickitDelta(itemName, delta, now) {
    if (!(delta > 0) || _recentPickitPickups.length === 0) return delta;
    _pruneRecentPickitPickups(now);
    const key = String(itemName || '')
      .trim()
      .toLowerCase();
    if (!key) return delta;
    let remaining = delta;
    for (let i = 0; i < _recentPickitPickups.length && remaining > 0; i++) {
      const r = _recentPickitPickups[i];
      if (r.key !== key || r.qty <= 0 || r.ts > now + 500) continue;
      const take = Math.min(remaining, r.qty);
      r.qty -= take;
      remaining -= take;
    }
    return remaining;
  }

  function _resolvePickupRawName(item) {
    const resolvedUnique = resolveLedgerUniqueName(item?.uniqueName || item?.worldItemUniqueName || item?.unique || '');
    const tail = (p) => (typeof p === 'string' && p ? p.split('/').pop() : '');
    return (
      String(
        resolvedUnique ||
          item?.fullName ||
          item?.name ||
          item?.baseName ||
          item?.base ||
          item?.displayName ||
          tail(item?.metadataPath) ||
          tail(item?.path) ||
          tail(item?.itemPath) ||
          'Item'
      ).trim() || 'Item'
    );
  }

  function recordPickup(item, chaosEv = 0, now = Date.now()) {
    ensureLoaded();
    const ev = Number.isFinite(Number(chaosEv)) ? Math.max(0, Number(chaosEv)) : 0;
    const stack = Math.max(1, Number(item?.stackSize ?? item?.stack ?? item?.quantity ?? item?.count ?? 1) || 1);
    const rawName = _resolvePickupRawName(item);
    const rarity = Number(item?.rarity || 0) || 0;

    if (!item?._fromSnapshot) {
      _pruneRecentPickitPickups(now);
      if (_recentPickitPickups.length >= MAX_RECENT_PICKIT_ENTRIES) {
        _recentPickitPickups.shift();
      }
      _recentPickitPickups.push({ key: rawName.toLowerCase(), qty: stack, ts: now });
    }

    const run = _state.activeRun;
    if (run && _inMapArea) {
      run.pickups = (Number(run.pickups) || 0) + 1;
      run.chaosEv = (Number(run.chaosEv) || 0) + ev;

      if (!run.loot || typeof run.loot !== 'object') run.loot = {};
      const lootKey = safeLootKey(rawName);
      const prev = Object.prototype.hasOwnProperty.call(run.loot, lootKey) ? run.loot[lootKey] : null;
      if (prev && typeof prev === 'object') {
        prev.count = (Number(prev.count) || 0) + stack;
        prev.chaosEv = (Number(prev.chaosEv) || 0) + ev;
        if (rarity > (Number(prev.rarity) || 0)) prev.rarity = rarity;
      } else {
        run.loot[lootKey] = { name: rawName, count: stack, chaosEv: ev, rarity };
      }
    }

    _state.recentDrops.push({
      at: now,
      areaName: run && _inMapArea ? run.areaName : 'Hideout/Town',
      name: rawName,
      count: stack,
      chaosEv: ev,
      rarity,
    });
    if (_state.recentDrops.length > MAX_RECENT_DROPS) {
      _state.recentDrops.splice(0, _state.recentDrops.length - MAX_RECENT_DROPS);
    }

    _maybeRecordPickupTimeline(item, rawName, rarity, ev, stack, run, now);
    markChanged(false);
  }

  function recordTimelineDrop(drop, now = Date.now()) {
    ensureLoaded();
    if (!drop || typeof drop !== 'object') return { recorded: false, entry: null, firstSeenUnique: false };
    const resolvedDropUnique = resolveLedgerUniqueName(drop.uniqueName || drop.worldItemUniqueName || '');
    const name = String(resolvedDropUnique || drop.name || drop.baseName || '').trim();
    if (!name) return { recorded: false, entry: null, firstSeenUnique: false };
    const run = _state.activeRun;
    const areaCode = String(drop.areaCode || (run && _inMapArea ? run.areaId : '') || '').trim();
    const entityId = Number(drop.entityId ?? drop.id ?? 0) || 0;
    if (entityId > 0) {
      const scope = String(drop.areaHash || drop.areaInstance || _currentTimelineScope || areaCode || '0');
      const scopedId = `${scope}:${entityId}`;
      if (_seenTimelineEntityIds.has(scopedId)) {
        return { recorded: false, entry: null, firstSeenUnique: false };
      }
      if (_seenTimelineEntityIds.size >= MAX_SEEN_TIMELINE_IDS) {
        const oldest = _seenTimelineEntityIds.values().next().value;
        if (oldest !== undefined) _seenTimelineEntityIds.delete(oldest);
      }
      _seenTimelineEntityIds.add(scopedId);
    }
    const rarity = Math.max(0, Math.min(5, Number(drop.rarity) || 0));
    const rarityName = String(drop.rarityName || RARITY_LABELS[rarity] || 'Normal');
    const zone = String(
      drop.areaName || drop.zone || (run && _inMapArea ? run.areaName : '') || drop.areaCode || 'Unknown'
    ).trim();
    const chaosEv = Number.isFinite(Number(drop.chaosEv)) ? Math.max(0, Number(drop.chaosEv)) : 0;
    const count = Math.max(1, Number(drop.stackSize ?? drop.count ?? 1) || 1);

    let firstSeenUnique = false;
    if (rarity === 3) {
      const key = name.toLowerCase();
      if (!_seenUniqueNames.has(key)) {
        _seenUniqueNames.add(key);
        firstSeenUnique = true;
      }
    }

    const entry = {
      ts: Number.isFinite(Number(now)) ? Number(now) : Date.now(),
      entityId,
      name,
      rarity,
      rarityName,
      zone,
      areaCode,
      chaosEv: Math.round(chaosEv * 100) / 100,
      count,
      firstSeenUnique,
      source: String(drop.source || 'ground'),
    };
    if (!Array.isArray(_state.dropTimeline)) _state.dropTimeline = [];
    _state.dropTimeline.push(entry);
    if (_state.dropTimeline.length > MAX_DROP_TIMELINE) {
      _state.dropTimeline.splice(0, _state.dropTimeline.length - MAX_DROP_TIMELINE);
    }
    _timelineGen++;
    markChanged(false);
    return { recorded: true, entry, firstSeenUnique };
  }

  function getDropTimeline(opts = null) {
    ensureLoaded();
    const o = opts && typeof opts === 'object' ? opts : {};
    const list = Array.isArray(_state.dropTimeline) ? _state.dropTimeline : [];
    const q = typeof o.query === 'string' ? o.query.trim().toLowerCase() : '';
    const uniquesOnly = Boolean(o.uniquesOnly);
    const minChaos = Number.isFinite(Number(o.minChaos)) ? Number(o.minChaos) : 0;
    const limit = Number.isFinite(Number(o.limit)) && Number(o.limit) > 0 ? Math.floor(Number(o.limit)) : list.length;
    const newestFirst = o.newestFirst !== false;

    const entries = [];
    let uniqueCount = 0;
    for (let i = 0; i < list.length; i++) {
      if (Number(list[i]?.rarity) === 3) uniqueCount++;
    }
    const pushIfMatch = (d) => {
      if (!d) return;
      if (uniquesOnly && Number(d.rarity) !== 3) return;
      if (minChaos > 0 && (Number(d.chaosEv) || 0) < minChaos && Number(d.rarity) !== 3) return;
      if (q) {
        const hay = `${d.name || ''} ${d.zone || ''} ${d.areaCode || ''} ${d.rarityName || ''}`.toLowerCase();
        if (!hay.includes(q)) return;
      }
      entries.push({ ...d });
    };
    if (newestFirst) {
      for (let i = list.length - 1; i >= 0 && entries.length < limit; i--) pushIfMatch(list[i]);
    } else {
      for (let i = 0; i < list.length && entries.length < limit; i++) pushIfMatch(list[i]);
    }
    return {
      generation: _timelineGen,
      total: list.length,
      uniqueCount,
      entries,
    };
  }

  let _invPrev = null;
  const _invPendingRemovals = new Map();
  let _equippedKeys = new Set();
  let _prevEquippedKeys = new Set();
  let _equippedHandles = new Set();
  let _prevEquippedHandles = new Set();

  function _resolveSnapshotUnitChaos(it, priceInput, priceFn) {
    if (
      it.unitChaos !== null &&
      it.unitChaos !== undefined &&
      it.unitChaos !== '' &&
      Number.isFinite(Number(it.unitChaos)) &&
      Number(it.unitChaos) >= 0
    ) {
      return Number(it.unitChaos);
    }
    if (typeof priceFn === 'function') {
      return Math.max(0, Number(priceFn(priceInput)) || 0);
    }
    return Math.max(0, Number(POE2Cache.getItemPriceChaos?.(priceInput)) || 0);
  }

  function _normalizeSnapshot(items, priceFn, outEquippedKeys = null) {
    const map = new Map();
    if (!Array.isArray(items)) return map;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!it || typeof it !== 'object') continue;
      const rawUnique = String(it.uniqueName || it.unique || '').trim();
      let resolvedUnique = rawUnique;
      if (rawUnique) {
        const hits = resolveUniqueByArtKey(rawUnique);
        if (Array.isArray(hits) && hits.length === 1) resolvedUnique = hits[0];
      }
      const baseName = String(it.baseName || it.base || '').trim();
      const pathTail =
        String(it.metadataPath || it.path || it.itemPath || '')
          .split('/')
          .pop() || '';
      const name = String(resolvedUnique || it.fullName || it.name || baseName || it.displayName || pathTail).trim();
      if (!name) continue;
      const key = String(it.key || `${name.toLowerCase()}|r${Number(it.rarity) || 0}`);
      const handle = it.handle ?? it.itemSlotHandle ?? it.slotId ?? null;
      const handleStr = handle != null && handle !== '' ? String(handle) : '';
      if (it.isEquipped) {
        if (handleStr) {
          _equippedHandles.add(handleStr);
        } else {
          if (outEquippedKeys) outEquippedKeys.add(key);
          else _equippedKeys.add(key);
        }
        continue;
      }
      if (handleStr && (_equippedHandles.has(handleStr) || _prevEquippedHandles.has(handleStr))) {
        continue;
      }
      const qty = Math.max(1, Number(it.stackSize ?? it.stack ?? it.quantity ?? it.count ?? 1) || 1);
      const needsPriceNorm =
        (resolvedUnique && resolvedUnique !== it.uniqueName) ||
        (!it.name && !it.baseName && !it.fullName && Boolean(baseName || resolvedUnique));
      const priceInput = needsPriceNorm
        ? {
            ...it,
            uniqueName: resolvedUnique || it.uniqueName || '',
            baseName: baseName || it.baseName || '',
            name,
          }
        : it;
      const unitChaos = _resolveSnapshotUnitChaos(it, priceInput, priceFn);
      const cur = map.get(key);
      if (cur) {
        cur.qty += qty;
        if (unitChaos > cur.unitChaos) cur.unitChaos = unitChaos;
        if (handle != null && handle !== '') cur.handles.add(String(handle));
      } else {
        const handles = new Set();
        if (handle != null && handle !== '') handles.add(String(handle));
        map.set(key, { key, name, rarity: Number(it.rarity) || 0, qty, unitChaos, handles });
      }
    }
    return map;
  }

  function rebaseInventorySnapshot(items, priceFn = null) {
    _equippedKeys.clear();
    _prevEquippedKeys.clear();
    _equippedHandles.clear();
    _prevEquippedHandles.clear();
    const curEq = new Set();
    _invPrev = _normalizeSnapshot(items, priceFn, curEq);
    _equippedKeys = curEq;
    _invPendingRemovals.clear();
    return _invPrev.size;
  }

  function _hasEquippedHandle(entry) {
    if (!entry || !entry.handles || (_equippedHandles.size === 0 && _prevEquippedHandles.size === 0)) return false;
    for (const h of entry.handles) {
      if (_equippedHandles.has(h) || _prevEquippedHandles.has(h)) return true;
    }
    return false;
  }

  function applyInventorySnapshot(items, priceFn = null, now = Date.now()) {
    ensureLoaded();
    const curEq = new Set();
    const rotH = _prevEquippedHandles;
    rotH.clear();
    _prevEquippedHandles = _equippedHandles;
    _equippedHandles = rotH;
    const snap = _normalizeSnapshot(items, priceFn, curEq);
    _prevEquippedKeys = _equippedKeys;
    _equippedKeys = curEq;
    if (_invPrev === null) {
      _invPrev = snap;
      _invPendingRemovals.clear();
      return { added: 0, addedChaos: 0, rebased: true };
    }
    const keys = new Set([..._invPrev.keys(), ...snap.keys()]);
    let added = 0;
    let addedChaos = 0;
    for (const key of keys) {
      const before = _invPrev.get(key) || null;
      const after = snap.get(key) || null;
      if (
        _equippedKeys.has(key) ||
        _prevEquippedKeys.has(key) ||
        _hasEquippedHandle(after) ||
        _hasEquippedHandle(before)
      ) {
        _invPendingRemovals.delete(key);
        if (after) _invPrev.set(key, after);
        else _invPrev.delete(key);
        continue;
      }
      const delta = (after ? after.qty : 0) - (before ? before.qty : 0);
      if (delta === 0) {
        _invPendingRemovals.delete(key);
        if (after) _invPrev.set(key, after);
        continue;
      }
      if (delta < 0) {
        const rem = after ? after.qty : 0;
        if (_invPendingRemovals.get(key) !== rem) {
          _invPendingRemovals.set(key, rem);
          continue;
        }
        _invPendingRemovals.delete(key);
        if (after) _invPrev.set(key, after);
        else _invPrev.delete(key);
        continue;
      }
      _invPendingRemovals.delete(key);
      _invPrev.set(key, after);
      const netDelta = _consumeRecentPickitDelta(after.name, delta, now);
      if (netDelta <= 0) continue;
      const unitChaos = after.unitChaos > 0 ? after.unitChaos : before ? before.unitChaos : 0;
      const ev = unitChaos * netDelta;
      added += netDelta;
      addedChaos += ev;
      recordPickup({ name: after.name, stackSize: netDelta, rarity: after.rarity, _fromSnapshot: true }, ev, now);
    }
    return { added, addedChaos, rebased: false };
  }

  function recordEntryCost(chaosCost) {
    ensureLoaded();
    const cost = Number(chaosCost);
    if (!Number.isFinite(cost) || cost <= 0) return false;
    if (_inMapArea && _state.activeRun && !_state.activeRun.completed) {
      _state.activeRun.entryCostChaos = (Number(_state.activeRun.entryCostChaos) || 0) + cost;
    } else {
      _pendingEntryCostChaos += cost;
    }
    markChanged(false);
    return true;
  }

  function recordBossKill(_now = Date.now()) {
    ensureLoaded();
    if (!_state.activeRun) return;
    if (!_state.activeRun.bossKilled) {
      _state.activeRun.bossKilled = true;
      markChanged(false);
    }
  }

  function recordDeath(now = Date.now()) {
    ensureLoaded();
    const run = _state.activeRun;
    if (!run) return false;
    const ts = Number.isFinite(Number(now)) ? Number(now) : Date.now();
    if (_lastDeathRunKey === run.key && _lastDeathAt > 0 && ts >= _lastDeathAt && ts - _lastDeathAt < DEATH_DEDUP_MS) {
      return false;
    }
    _lastDeathAt = ts;
    _lastDeathRunKey = run.key;
    run.deaths = (Number(run.deaths) || 0) + 1;
    markChanged(false);
    return true;
  }

  function recordMechanic(mechanicName, _now = Date.now()) {
    ensureLoaded();
    if (!_state.activeRun || !mechanicName) return;
    const clean = String(mechanicName).trim();
    if (!clean) return;
    if (!Array.isArray(_state.activeRun.mechanics)) _state.activeRun.mechanics = [];
    if (!_state.activeRun.mechanics.includes(clean)) {
      _state.activeRun.mechanics.push(clean);
      markChanged(false);
    }
  }

  function markMapComplete(now = Date.now()) {
    ensureLoaded();
    if (!_state.activeRun) return;
    if (!_state.activeRun.completed) {
      bankActiveTime(now);
      _state.activeRun.runningSince = 0;
      _state.activeRun.completed = true;
      markChanged(false);
    }
  }

  function setDivineRate(rate) {
    ensureLoaded();
    const r = Number(rate);
    if (!Number.isFinite(r) || r <= 0) return;
    _state.manualDivineRate = true;
    _state.divineChaosRate = Math.max(1, Math.min(10000, r));
    markChanged(false);
  }

  function getDivineRate(now = Date.now()) {
    ensureLoaded();
    syncDivineRateFromMarket(now);
    return Math.max(1, Number(_state.divineChaosRate) || DEFAULT_DIVINE_CHAOS);
  }

  function resetDivineRateToMarket(now = Date.now()) {
    ensureLoaded();
    _state.manualDivineRate = false;
    _lastMarketSyncAt = 0;
    const synced = syncDivineRateFromMarket(now);
    if (!synced) {
      _state.divineChaosRate = DEFAULT_DIVINE_CHAOS;
    }
    markChanged(false);
    return Math.max(1, Number(_state.divineChaosRate) || DEFAULT_DIVINE_CHAOS);
  }

  function getLiveRunActiveMs(run, now) {
    if (!run) return 0;
    let ms = Number(run.activeMs) || 0;
    if (run.runningSince && now > run.runningSince) {
      ms += Math.min(600000, now - run.runningSince);
    }
    return ms;
  }

  function cloneSummaryForCaller(cached) {
    return {
      ...cached,
      activeRun: cached.activeRun ? cloneRunShallow(cached.activeRun) : null,
      completedRuns: cached.completedRuns.map(cloneRunShallow),
      topDrops: cached.topDrops.map((d) => ({ ...d })),
      recentDrops: cached.recentDrops.map((d) => ({ ...d })),
      chaosPerMapSpark: cached.chaosPerMapSpark.slice(),
      clearSecSpark: cached.clearSecSpark.slice(),
      killsSession: cached.killsSession ? { ...cached.killsSession } : cached.killsSession,
      killsZone: cached.killsZone ? { ...cached.killsZone } : cached.killsZone,
      xpStats: cached.xpStats ? { ...cached.xpStats } : cached.xpStats,
    };
  }

  function getSummary(now = Date.now(), opts = null) {
    ensureLoaded();
    syncDivineRateFromMarket(now);

    const bucket = Math.floor(now / SUMMARY_CACHE_BUCKET_MS);
    if (_summaryCacheVal && _summaryCacheSeq === _mutationSeq && _summaryCacheBucket === bucket) {
      return opts && opts.readonly ? _summaryCacheVal : cloneSummaryForCaller(_summaryCacheVal);
    }

    const divRate = Math.max(1, Number(_state.divineChaosRate) || DEFAULT_DIVINE_CHAOS);
    const completed = _state.completedRuns;
    const active = _state.activeRun;

    let totalActiveMs = 0;
    let totalChaos = 0;
    let totalEntryCostChaos = _pendingEntryCostChaos;
    let totalPickups = 0;
    let totalDeaths = 0;
    let totalBosses = 0;
    const lootAgg = new Map();

    const absorbRun = (r, isActive) => {
      const ms = isActive ? getLiveRunActiveMs(r, now) : Number(r.activeMs) || 0;
      totalActiveMs += ms;
      totalChaos += Number(r.chaosEv) || 0;
      totalEntryCostChaos += Number(r.entryCostChaos) || 0;
      totalPickups += Number(r.pickups) || 0;
      totalDeaths += Number(r.deaths) || 0;
      if (r.bossKilled) totalBosses++;
      if (r.loot && typeof r.loot === 'object') {
        const keys = Object.keys(r.loot);
        for (let j = 0; j < keys.length; j++) {
          const entry = r.loot[keys[j]];
          if (!entry || !entry.name) continue;
          const prev = lootAgg.get(entry.name);
          if (prev) {
            prev.count += Number(entry.count) || 0;
            prev.chaosEv += Number(entry.chaosEv) || 0;
            if ((entry.rarity || 0) > prev.rarity) prev.rarity = entry.rarity || 0;
          } else {
            lootAgg.set(entry.name, {
              name: entry.name,
              count: Number(entry.count) || 0,
              chaosEv: Number(entry.chaosEv) || 0,
              rarity: Number(entry.rarity) || 0,
            });
          }
        }
      }
    };

    for (let i = 0; i < completed.length; i++) absorbRun(completed[i], false);
    if (active) absorbRun(active, true);

    const totalActiveSec = totalActiveMs / 1000;
    const activeHours = totalActiveSec / 3600;
    const activeCompleted = Boolean(active && active.completed);
    const mapCount = completed.length + (activeCompleted ? 1 : 0);
    const totalRunCount = completed.length + (active ? 1 : 0);
    const totalDiv = totalChaos / divRate;
    const netChaos = totalChaos - totalEntryCostChaos;
    const netDiv = netChaos / divRate;
    const chaosPerHour = activeHours > 0.0005 ? totalChaos / activeHours : 0;
    const divPerHour = activeHours > 0.0005 ? totalDiv / activeHours : 0;
    const netChaosPerHour = activeHours > 0.0005 ? netChaos / activeHours : 0;
    const netDivPerHour = activeHours > 0.0005 ? netDiv / activeHours : 0;
    const mapsPerHour = activeHours > 0.0005 ? mapCount / activeHours : 0;

    let doneMs = 0;
    for (let i = 0; i < completed.length; i++) doneMs += Number(completed[i].activeMs) || 0;
    if (activeCompleted) doneMs += getLiveRunActiveMs(active, now);
    const avgClearSec = mapCount > 0 ? doneMs / mapCount / 1000 : active ? getLiveRunActiveMs(active, now) / 1000 : 0;

    const topDrops = Array.from(lootAgg.values())
      .sort((a, b) => b.chaosEv - a.chaosEv || b.count - a.count)
      .slice(0, 30);

    const sparkLimit = active ? MAX_SPARK_POINTS - 1 : MAX_SPARK_POINTS;
    const sparkRuns = sparkLimit > 0 ? completed.slice(-sparkLimit) : [];
    const chaosPerMapSpark = sparkRuns.map((r) => Number(r.chaosEv) || 0);
    const clearSecSpark = sparkRuns.map((r) => Math.round((Number(r.activeMs) || 0) / 1000));
    if (active) {
      chaosPerMapSpark.push(Number(active.chaosEv) || 0);
      clearSecSpark.push(Math.round(getLiveRunActiveMs(active, now) / 1000));
    }

    const summary = {
      sessionStartAt: _state.sessionStartAt,
      sessionWallSec: Math.max(0, (now - _state.sessionStartAt) / 1000),
      divineChaosRate: divRate,
      manualDivineRate: Boolean(_state.manualDivineRate),
      inMapArea: _inMapArea,
      activeRun: active
        ? {
            ...cloneRunShallow(active),
            liveActiveSec: getLiveRunActiveMs(active, now) / 1000,
            divEv: (Number(active.chaosEv) || 0) / divRate,
          }
        : null,
      completedRuns: completed.map(cloneRunShallow),
      completedCount: completed.length,
      mapCount,
      totalRunCount,
      totalActiveSec,
      totalChaos,
      totalEntryCostChaos,
      netChaos,
      totalDiv,
      netDiv,
      chaosPerHour,
      divPerHour,
      netChaosPerHour,
      netDivPerHour,
      mapsPerHour,
      avgClearSec,
      avgClearText: formatAvgMapClearTime(mapsPerHour, avgClearSec),
      activeZoneSec: active ? getLiveRunActiveMs(active, now) / 1000 : 0,
      activeZoneText: active ? formatSessionDuration(getLiveRunActiveMs(active, now) / 1000) : '0:00',
      totalPickups,
      totalDeaths,
      totalBosses,
      killsSession: { ..._killsSession },
      killsZone: { ..._killsZone },
      xpStats: getXpStats(now),
      topDrops,
      recentDrops: _state.recentDrops.map((d) => ({ ...d })),
      dropTimelineCount: Array.isArray(_state.dropTimeline) ? _state.dropTimeline.length : 0,
      uniqueDropCount: _seenUniqueNames.size,
      timelineGeneration: _timelineGen,
      bossKillLogCount: Array.isArray(_state.bossKillLog) ? _state.bossKillLog.length : 0,
      uniqueBossKillsCount: Array.isArray(_state.bossKillLog)
        ? new Set(_state.bossKillLog.map((b) => b?.bossKey).filter(Boolean)).size
        : 0,
      archivedSessionsCount: _state.archivedSessions.length,
      chaosPerMapSpark,
      clearSecSpark,
    };

    _summaryCacheSeq = _mutationSeq;
    _summaryCacheBucket = bucket;
    _summaryCacheVal = summary;
    return opts && opts.readonly ? summary : cloneSummaryForCaller(summary);
  }

  function newSession(now = Date.now()) {
    ensureLoaded();
    if (_state.activeRun) {
      finalizeActiveRun(now, 'session_reset');
    }
    if (_state.completedRuns.length > 0) {
      const snap = getSummary(now, { readonly: true });
      _state.archivedSessions.push({
        startedAt: _state.sessionStartAt,
        endedAt: now,
        maps: snap.completedCount,
        totalChaos: Math.round(snap.totalChaos * 10) / 10,
        totalDiv: Math.round(snap.totalDiv * 100) / 100,
        activeSec: Math.round(snap.totalActiveSec),
        divPerHour: Math.round(snap.divPerHour * 100) / 100,
      });
      if (_state.archivedSessions.length > 25) {
        _state.archivedSessions.splice(0, _state.archivedSessions.length - 25);
      }
    }
    const keptRate = _state.divineChaosRate;
    const keptManual = Boolean(_state.manualDivineRate);
    const keptArchive = _state.archivedSessions;
    const keptTimeline = Array.isArray(_state.dropTimeline) ? _state.dropTimeline.slice(-MAX_DROP_TIMELINE) : [];
    const keptBossLog = Array.isArray(_state.bossKillLog) ? _state.bossKillLog.slice(-MAX_BOSS_KILL_LOG) : [];
    _state = createEmptyState(now);
    _state.divineChaosRate = keptRate;
    _state.manualDivineRate = keptManual;
    _state.archivedSessions = keptArchive;
    _state.dropTimeline = keptTimeline;
    _state.bossKillLog = keptBossLog;
    _seenTimelineEntityIds.clear();
    _currentTimelineScope = '';
    _recentPickitPickups.length = 0;
    _bossSeenAlive.clear();
    _hydrateTimelineUniqueIndex();
    _timelineGen++;
    _inMapArea = false;
    _inSubArea = false;
    _lastDeathAt = 0;
    _lastDeathRunKey = '';
    _invPrev = null;
    _pendingEntryCostChaos = 0;
    _invPendingRemovals.clear();
    _equippedKeys.clear();
    _prevEquippedKeys.clear();
    _equippedHandles.clear();
    _prevEquippedHandles.clear();
    resetAllKills();
    resetXpTracker();
    markChanged(true);
    return _state;
  }

  function handleSessionReset(now = Date.now()) {
    if (_loaded && _state.activeRun) {
      bankActiveTime(now);
      _state.activeRun.runningSince = 0;
      markChanged(false);
    }
    _inMapArea = false;
    _inSubArea = false;
    _lastDeathAt = 0;
    _lastDeathRunKey = '';
    _pendingEntryCostChaos = 0;
    _invPrev = null;
    _invPendingRemovals.clear();
    _equippedKeys.clear();
    _prevEquippedKeys.clear();
    _equippedHandles.clear();
    _prevEquippedHandles.clear();
    _seenTimelineEntityIds.clear();
    _currentTimelineScope = '';
    _recentPickitPickups.length = 0;
    _bossSeenAlive.clear();
    resetAllKills();
    resetXpTracker();
    invalidateSummary();
  }

  function exportCsv(now = Date.now()) {
    const s = getSummary(now, { readonly: true });
    const header = [
      'run_index',
      'area_name',
      'area_id',
      'area_level',
      'active_sec',
      'chaos_ev',
      'div_ev',
      'entry_cost_chaos',
      'net_chaos_ev',
      'net_div_ev',
      'pickups',
      'boss_killed',
      'deaths',
      'completed',
      'mechanics',
    ].join(',');
    const rows = [header];
    const all = s.completedRuns.slice();
    if (s.activeRun) all.push(s.activeRun);
    for (let i = 0; i < all.length; i++) {
      const r = all[i];
      const activeSec = r.liveActiveSec !== undefined ? r.liveActiveSec : (Number(r.activeMs) || 0) / 1000;
      const chaos = Number(r.chaosEv) || 0;
      const div = chaos / s.divineChaosRate;
      const entryCost = Number(r.entryCostChaos) || 0;
      const netChaos = chaos - entryCost;
      const netDiv = netChaos / s.divineChaosRate;
      rows.push(
        [
          i + 1,
          csvCell(r.areaName),
          csvCell(r.areaId),
          Number(r.areaLevel) || 0,
          activeSec.toFixed(1),
          chaos.toFixed(2),
          div.toFixed(3),
          entryCost.toFixed(2),
          netChaos.toFixed(2),
          netDiv.toFixed(3),
          Number(r.pickups) || 0,
          r.bossKilled ? 1 : 0,
          Number(r.deaths) || 0,
          r.completed ? 1 : 0,
          csvCell(Array.isArray(r.mechanics) ? r.mechanics.join('|') : ''),
        ].join(',')
      );
    }
    return rows.join('\n');
  }

  function exportJson(now = Date.now()) {
    const s = getSummary(now, { readonly: true });
    return JSON.stringify(
      {
        exportedAt: now,
        sessionStartAt: s.sessionStartAt,
        divineChaosRate: s.divineChaosRate,
        totals: {
          maps: s.mapCount,
          completedRuns: s.completedCount,
          activeSec: Math.round(s.totalActiveSec),
          chaos: Math.round(s.totalChaos * 100) / 100,
          divine: Math.round(s.totalDiv * 1000) / 1000,
          entryCostChaos: Math.round(s.totalEntryCostChaos * 100) / 100,
          netChaos: Math.round(s.netChaos * 100) / 100,
          netDivine: Math.round(s.netDiv * 1000) / 1000,
          chaosPerHour: Math.round(s.chaosPerHour * 10) / 10,
          divPerHour: Math.round(s.divPerHour * 100) / 100,
          netChaosPerHour: Math.round(s.netChaosPerHour * 10) / 10,
          netDivPerHour: Math.round(s.netDivPerHour * 100) / 100,
          mapsPerHour: Math.round(s.mapsPerHour * 10) / 10,
          avgClearSec: Math.round(s.avgClearSec * 10) / 10,
          bossKills: s.totalBosses,
          deaths: s.totalDeaths,
        },
        topDrops: s.topDrops,
        completedRuns: s.completedRuns,
        activeRun: s.activeRun,
      },
      null,
      2
    );
  }

  function formatSessionSummary(now = Date.now()) {
    const s = getSummary(now, { readonly: true });
    const costDiv = s.totalEntryCostChaos / Math.max(1, s.divineChaosRate);
    return `Session: ${s.mapCount} maps | Gross ${s.totalDiv.toFixed(2)}d - Cost ${costDiv.toFixed(2)}d = Net ${s.netDiv.toFixed(2)}d (${s.netDivPerHour.toFixed(2)}d/hr) | Avg ${s.avgClearText}/map | ${s.totalDeaths} deaths`;
  }

  const receipts = new RunReceipts(options.receiptsFs || null, {
    persist: options.receipts !== undefined ? options.receipts !== false : persist,
    version: _suiteVersion(),
  });

  function _runSnapshot(now) {
    try {
      return getSummary(now, { readonly: true });
    } catch (_) {
      return null;
    }
  }

  function beginRun(kind, now = Date.now()) {
    if (receipts.running) receipts.closeRun('preempted', _runSnapshot(now), now);
    return receipts.beginRun(kind, _runSnapshot(now), now);
  }

  function closeRun(cause, now = Date.now(), extra = null) {
    if (!receipts.running) return null;
    return receipts.closeRun(cause, _runSnapshot(now), now, extra);
  }

  function getRunReceipts() {
    return receipts.list();
  }

  function activeRunKind() {
    return receipts.active ? receipts.active.kind : '';
  }

  function shiftRunClock(gap) {
    receipts.shift(gap);
    const run = _state ? _state.activeRun : null;
    if (run) run.runningSince = shiftTime(run.runningSince, gap);
  }

  function flush() {
    if (store) {
      try {
        store.flush(true);
      } catch (_) {}
    }
  }

  return {
    onAreaChange,
    tick,
    recordPickup,
    recordTimelineDrop,
    getDropTimeline,
    recordEntryCost,
    rebaseInventorySnapshot,
    applyInventorySnapshot,
    recordBossKill,
    observeBossKills,
    getBossKillLog,
    recordDeath,
    recordMechanic,
    observeKills,
    getKillCounts,
    observePlayerXp,
    getXpStats,
    markMapComplete,
    setDivineRate,
    getDivineRate,
    resetDivineRateToMarket,
    getSummary,
    newSession,
    handleSessionReset,
    exportCsv,
    exportJson,
    formatSessionSummary,
    flush,
    beginRun,
    closeRun,
    getRunReceipts,
    activeRunKind,
    shiftRunClock,
  };
}

export const SUITE_BUILD_TAG = 'poe2-scripts-1.0/w216';

function _suiteVersion() {
  return SUITE_BUILD_TAG;
}

export const SessionLedger = createSessionLedger();
registerDeadlineShift('session_ledger', (gap) => SessionLedger.shiftRunClock(gap));
onSessionReset(() => {
  SessionLedger.handleSessionReset();
});
export default SessionLedger;
