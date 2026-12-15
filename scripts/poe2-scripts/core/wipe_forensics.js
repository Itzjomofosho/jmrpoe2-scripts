import { writeTextFileAtomic } from './safe_store.js';
import { OFFSETS, isUserPtr, isInGameMemorySafe, readActorFreezeBuildup } from './offsets.js';
import { onSessionReset } from './unified_menu_host.js';
import { isNonMapArea } from '../generated/world_areas_db.js';
import { POE2Cache, isEncounterDaemonEntity, isPassiveBoneWallEntity } from '../poe2_cache.js';
import { Settings } from '../Settings.js';

export const WIPE_LOG_PATH = '../../logs/wipe_forensics.jsonl';
export const WIPE_MEMORY_PATH = '../../logs/wipe_memory.json';
export const RING_CAPACITY = 180;
const MAX_WIPE_MEMORY_ZONES = 256;
const MAX_PACKET_HISTORY = 5;
const MAX_PACKET_BYTES = 24;
const MAX_BOSS_ACTIONS = 24;
const BOSS_ACTION_TRAIL_WINDOW_MS = 10000;
const BOSS_ACTION_DEDUP_MS = 400;
const BOSS_LOCOMOTION_RX = /^(?:idle|move|walk|run|turn|face|movedaemon)$/i;
const MAX_WIPE_RECORDS = 20;
const MAX_LOG_BYTES = 2 * 1024 * 1024;
const MAX_NEAREST_HOSTILES = 5;
const MAX_NEAREST_EFFECTS = 6;
const POSITIVE_OR_IMMUNITY_BUFF_RX = /immune_to_|_immunity|immunity_|^flask_effect_|^charm_|^herald_|^shrine_/i;
const RUIN_DEBUFF_RX =
  /ult?imatum_.*ruin|ulimatum_daemon_beam_.*_and_ruin|ultimatum_?ruin|chaos_?trial_?ruin|ruin_?stack|ground_vortex_.*ruin|(?:^|[/_-])ruin(?:$|[/_-])/i;
const EFFECT_ENTITY_RX =
  /Effect|GroundEffect|Daemon|Hazard|Volatile|Slam|Beam|Explosion|Puddle|Orb|Trap|Fire|Cold|Lightning|Chaos/i;
const MONSTER_HAZARD_EFFECT_RX = /Daemon|Hazard|Volatile|Trap|Slam|Beam|Explosion|Puddle|Mine/i;
const NON_EFFECT_ENTITY_TYPES = new Set(['Item', 'WorldItem', 'Chest', 'NPC', 'Npc', 'Player']);

function makeRingSlot() {
  return {
    ts: 0,
    frame: 0,
    areaId: '',
    areaName: '',
    alive: true,
    hp: 0,
    maxHp: 0,
    es: 0,
    maxEs: 0,
    mana: 0,
    maxMana: 0,
    honourPct: -1,
    ruinStacks: 0,
    freezePct: 0,
    swapReinitAgoMs: -1,
    pos: { x: 0, y: 0 },
    buffs: [],
    hazards: [],
    goalOwner: '',
  };
}

function makePacketSlot() {
  return {
    ts: 0,
    tag: '',
    len: 0,
    capturedLen: 0,
    bytes: new Uint8Array(MAX_PACKET_BYTES),
  };
}

function makeBossActionSlot() {
  return {
    ts: 0,
    bossId: 0,
    bossName: '',
    actionName: '',
    animationName: '',
    dist: 0,
    hpPct: 0,
    inTelegraph: false,
  };
}

const _ring = new Array(RING_CAPACITY);
for (let i = 0; i < RING_CAPACITY; i++) _ring[i] = makeRingSlot();
let _ringHead = 0;
let _ringCount = 0;

const _pktRing = new Array(MAX_PACKET_HISTORY);
for (let i = 0; i < MAX_PACKET_HISTORY; i++) _pktRing[i] = makePacketSlot();
let _pktHead = 0;
let _pktCount = 0;

const _bossRing = new Array(MAX_BOSS_ACTIONS);
for (let i = 0; i < MAX_BOSS_ACTIONS; i++) _bossRing[i] = makeBossActionSlot();
let _bossHead = 0;
let _bossCount = 0;

let _wasAlive = false;
let _dumpedThisDeath = false;
let _lastAreaKey = '';
let _lastWipeReport = null;
let _lastWipeFrameNum = -1;
let _lastSampledFrame = -1;
let _lastSampledSlot = null;
let _lastSampledAreaKey = '';
const _lastLivingFlaskSnap = {
  valid: false,
  ts: 0,
  areaKey: '',
  lifeKnown: false,
  lifeCharges: -1,
  lifeMaxCharges: 0,
  lifeUsesLeft: -1,
  lifeEmpty: false,
  manaKnown: false,
  manaCharges: -1,
  manaMaxCharges: 0,
};
const LIVING_FLASK_MAX_AGE_MS = 2500;
const BOSS_POLL_INTERVAL_MS = 100;
const FREEZE_POLL_INTERVAL_MS = 100;
let _lastBossPollAt = 0;
let _lastFreezePollAt = 0;
let _cachedFreezePct = 0;
let _wipeMemoryLoaded = false;
const _wipeMemoryMap = new Map();

function normalizeWipeZoneKey(areaId) {
  const s = String(areaId || '').trim();
  return s.length > 0 ? s.slice(0, 96) : '';
}

function ensureWipeMemoryLoaded() {
  if (_wipeMemoryLoaded) return;
  _wipeMemoryLoaded = true;
  if (typeof fs === 'undefined' || typeof fs.readFile !== 'function') return;
  try {
    const raw = fs.readFile(WIPE_MEMORY_PATH);
    if (typeof raw !== 'string' || !raw.trim()) return;
    const parsed = JSON.parse(raw);
    const entries = parsed && typeof parsed === 'object' ? parsed.zones || parsed : null;
    if (!entries || typeof entries !== 'object') return;
    const keys = Object.keys(entries);
    for (let i = 0; i < keys.length && _wipeMemoryMap.size < MAX_WIPE_MEMORY_ZONES; i++) {
      const k = normalizeWipeZoneKey(keys[i]);
      if (!k) continue;
      const v = entries[keys[i]];
      const count = typeof v === 'number' ? Math.max(0, Math.floor(v)) : Math.max(0, Math.floor(Number(v?.count) || 0));
      if (count <= 0) continue;
      _wipeMemoryMap.set(k, {
        count,
        areaName: typeof v === 'object' && v ? String(v.areaName || '').slice(0, 80) : '',
        lastWipeAt: typeof v === 'object' && v && Number.isFinite(Number(v.lastWipeAt)) ? Number(v.lastWipeAt) : 0,
      });
    }
  } catch (_) {}
}

function persistWipeMemory() {
  if (typeof fs === 'undefined' || typeof fs.writeFile !== 'function') return false;
  const zones = {};
  for (const [k, rec] of _wipeMemoryMap.entries()) {
    if (rec && rec.count > 0) {
      zones[k] = { count: rec.count, areaName: rec.areaName, lastWipeAt: rec.lastWipeAt };
    }
  }
  try {
    return writeTextFileAtomic(WIPE_MEMORY_PATH, JSON.stringify({ version: 1, zones }, null, 2) + '\n');
  } catch (err) {
    console.warn('[WipeForensics] Failed to persist wipe memory:', err?.message || err);
    return false;
  }
}

export function recordZoneWipe(areaId, areaName = '', opts = null) {
  ensureWipeMemoryLoaded();
  const key = normalizeWipeZoneKey(areaId);
  if (!key) return 0;
  const existing = _wipeMemoryMap.get(key);
  if (!existing && _wipeMemoryMap.size >= MAX_WIPE_MEMORY_ZONES) {
    const oldestKey = _wipeMemoryMap.keys().next().value;
    if (oldestKey !== undefined) _wipeMemoryMap.delete(oldestKey);
  }
  const nextCount = (existing ? existing.count : 0) + 1;
  if (existing) _wipeMemoryMap.delete(key);
  _wipeMemoryMap.set(key, {
    count: nextCount,
    areaName: String(areaName || existing?.areaName || '').slice(0, 80),
    lastWipeAt: Number.isFinite(opts?.nowMs) ? Number(opts.nowMs) : Date.now(),
  });
  if (!opts || opts.persist !== false) persistWipeMemory();
  return nextCount;
}

export function getZoneWipeCount(areaId) {
  ensureWipeMemoryLoaded();
  const key = normalizeWipeZoneKey(areaId);
  if (!key) return 0;
  return _wipeMemoryMap.get(key)?.count || 0;
}

export function getAllZoneWipeCounts() {
  ensureWipeMemoryLoaded();
  const out = {};
  for (const [k, rec] of _wipeMemoryMap.entries()) {
    out[k] = { count: rec.count, areaName: rec.areaName, lastWipeAt: rec.lastWipeAt };
  }
  return out;
}

export function clearZoneWipeCount(areaId, opts = null) {
  ensureWipeMemoryLoaded();
  const key = normalizeWipeZoneKey(areaId);
  if (!key) return false;
  const deleted = _wipeMemoryMap.delete(key);
  if (deleted && (!opts || opts.persist !== false)) persistWipeMemory();
  return deleted;
}

export function clearAllZoneWipes(opts = null) {
  _wipeMemoryLoaded = true;
  _wipeMemoryMap.clear();
  if (!opts || opts.persist !== false) persistWipeMemory();
}

function isManaFlaskSlot(s) {
  return Boolean(s && (s.isMana === true || s.kind === 'mana'));
}

function isLifeFlaskSlot(s) {
  return Boolean(s && (s.isLife === true || s.kind === 'life'));
}

function clearEncounterTrails() {
  for (let i = 0; i < RING_CAPACITY; i++) {
    const s = _ring[i];
    s.ts = 0;
    s.frame = 0;
    s.buffs.length = 0;
    s.hazards.length = 0;
  }
  _ringHead = 0;
  _ringCount = 0;
  _bossHead = 0;
  _bossCount = 0;
  _lastLivingFlaskSnap.valid = false;
  _lastBossPollAt = 0;
  _lastFreezePollAt = 0;
  _cachedFreezePct = 0;
}

function captureLivingFlaskSnapshot(nowMs, areaKey, cache, extra) {
  const slots = Array.isArray(extra?.flaskSlots)
    ? extra.flaskSlots
    : Array.isArray(cache?.lastFlaskSlots)
      ? cache.lastFlaskSlots
      : null;
  if (!slots || slots.length === 0) return;
  let life = null;
  let lifeSlot0 = null;
  let lifeAny = null;
  let mana = null;
  let manaSlot1 = null;
  let manaAny = null;
  for (let i = 0; i < slots.length; i++) {
    const s = slots[i];
    if (!s) continue;
    const isM = isManaFlaskSlot(s);
    const isL = isLifeFlaskSlot(s);
    if (!life && isL) life = s;
    if (!lifeSlot0 && s.slot === 0 && !isM) lifeSlot0 = s;
    if (!lifeAny && !isM) lifeAny = s;
    if (!mana && isM) mana = s;
    if (!manaSlot1 && s.slot === 1 && !isL) manaSlot1 = s;
    if (!manaAny && !isL) manaAny = s;
  }
  life = life || lifeSlot0 || lifeAny;
  mana = mana || manaSlot1 || manaAny;
  const lifeKnown = Boolean(life && life.chargesKnown === true);
  const manaKnown = Boolean(mana && mana.chargesKnown === true);
  if (!lifeKnown && !manaKnown) return;
  const rawLifeCur = life ? (life.current ?? life.charges) : 0;
  const rawLifePer = life ? (life.perUse ?? life.chargesPerUse) : 1;
  const rawManaCur = mana ? (mana.current ?? mana.charges) : 0;
  const lifeCharges = lifeKnown ? Math.max(0, Number(rawLifeCur) || 0) : -1;
  const lifeMaxCharges = lifeKnown ? Math.max(0, Number(life.maxCharges) || 0) : 0;
  const lifePerUse = lifeKnown ? Math.max(1, Number(rawLifePer) || 1) : 1;
  const manaCharges = manaKnown ? Math.max(0, Number(rawManaCur) || 0) : -1;
  const manaMaxCharges = manaKnown ? Math.max(0, Number(mana.maxCharges) || 0) : 0;
  _lastLivingFlaskSnap.valid = true;
  _lastLivingFlaskSnap.ts = nowMs;
  _lastLivingFlaskSnap.areaKey = areaKey;
  _lastLivingFlaskSnap.lifeKnown = lifeKnown;
  _lastLivingFlaskSnap.lifeCharges = lifeCharges;
  _lastLivingFlaskSnap.lifeMaxCharges = lifeMaxCharges;
  _lastLivingFlaskSnap.lifeUsesLeft = lifeKnown ? Math.floor(lifeCharges / lifePerUse) : -1;
  _lastLivingFlaskSnap.lifeEmpty = lifeKnown && (life.canUse === false || lifeCharges < lifePerUse || lifeCharges <= 0);
  _lastLivingFlaskSnap.manaKnown = manaKnown;
  _lastLivingFlaskSnap.manaCharges = manaCharges;
  _lastLivingFlaskSnap.manaMaxCharges = manaMaxCharges;
}

function resolveLastLivingFlaskState(nowMs, areaKey) {
  if (!_lastLivingFlaskSnap.valid) return null;
  if (_lastLivingFlaskSnap.areaKey !== areaKey) return null;
  const ageMs = Math.max(0, Math.round(nowMs - _lastLivingFlaskSnap.ts));
  if (ageMs > LIVING_FLASK_MAX_AGE_MS) return null;
  return {
    ageMs,
    lifeKnown: _lastLivingFlaskSnap.lifeKnown,
    lifeCharges: _lastLivingFlaskSnap.lifeCharges,
    lifeMaxCharges: _lastLivingFlaskSnap.lifeMaxCharges,
    lifeUsesLeft: _lastLivingFlaskSnap.lifeUsesLeft,
    lifeEmpty: _lastLivingFlaskSnap.lifeEmpty,
    manaKnown: _lastLivingFlaskSnap.manaKnown,
    manaCharges: _lastLivingFlaskSnap.manaCharges,
    manaMaxCharges: _lastLivingFlaskSnap.manaMaxCharges,
  };
}

function formatBytesHex(buf, len) {
  if (!buf || len <= 0) return '';
  const limit = Math.min(len, MAX_PACKET_BYTES);
  let out = '';
  for (let i = 0; i < limit; i++) {
    out += (i > 0 ? ' ' : '') + (buf[i] & 0xff).toString(16).padStart(2, '0').toUpperCase();
  }
  return out;
}

export function recordPacket(tag, bytes) {
  const slot = _pktRing[_pktHead];
  slot.ts = Date.now();
  slot.tag = String(tag || 'pkt').slice(0, 48);
  const totalLen = bytes && typeof bytes.length === 'number' ? bytes.length : 0;
  slot.len = totalLen;
  const copyLen = Math.min(totalLen, MAX_PACKET_BYTES);
  slot.capturedLen = copyLen;
  for (let i = 0; i < copyLen; i++) {
    slot.bytes[i] = Number(bytes[i]) & 0xff;
  }
  _pktHead = (_pktHead + 1) % MAX_PACKET_HISTORY;
  if (_pktCount < MAX_PACKET_HISTORY) _pktCount++;
}

function materializeRecentPackets() {
  if (_pktCount === 0) return [];
  const out = new Array(_pktCount);
  const start = (_pktHead - _pktCount + MAX_PACKET_HISTORY) % MAX_PACKET_HISTORY;
  for (let i = 0; i < _pktCount; i++) {
    const slot = _pktRing[(start + i) % MAX_PACKET_HISTORY];
    out[i] = {
      ts: slot.ts,
      tag: slot.tag,
      len: slot.len,
      hex: formatBytesHex(slot.bytes, slot.capturedLen),
    };
  }
  return out;
}

export function recordBossAction(entry, nowMs = Date.now()) {
  if (!entry || typeof entry !== 'object') return false;
  const actionName = String(entry.actionName || entry.actionSkillName || '').trim();
  const animationName = String(entry.animationName || '').trim();
  const effectiveAct = actionName || animationName;
  if (!effectiveAct || BOSS_LOCOMOTION_RX.test(effectiveAct)) return false;

  const bossId = Number(entry.bossId || entry.id || 0) || 0;
  const ts = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  if (_bossCount > 0) {
    const prev = _bossRing[(_bossHead - 1 + MAX_BOSS_ACTIONS) % MAX_BOSS_ACTIONS];
    if (
      prev.bossId === bossId &&
      prev.actionName === actionName &&
      prev.animationName === animationName &&
      ts - prev.ts < BOSS_ACTION_DEDUP_MS
    ) {
      return false;
    }
  }

  const slot = _bossRing[_bossHead];
  slot.ts = ts;
  slot.bossId = bossId;
  slot.bossName = String(entry.bossName || entry.name || 'Boss').slice(0, 64);
  slot.actionName = actionName.slice(0, 64);
  slot.animationName = animationName.slice(0, 64);
  slot.dist = Number.isFinite(Number(entry.dist)) ? Math.round(Number(entry.dist) * 10) / 10 : -1;
  slot.hpPct = Number.isFinite(Number(entry.hpPct)) ? Math.max(0, Math.min(100, Math.round(Number(entry.hpPct)))) : 0;
  slot.inTelegraph = Boolean(entry.inTelegraph);

  _bossHead = (_bossHead + 1) % MAX_BOSS_ACTIONS;
  if (_bossCount < MAX_BOSS_ACTIONS) _bossCount++;
  return true;
}

export function getRecentBossActions(refTs = Date.now(), windowMs = BOSS_ACTION_TRAIL_WINDOW_MS) {
  if (_bossCount === 0) return [];
  const cutoff = refTs - Math.max(500, Number(windowMs) || BOSS_ACTION_TRAIL_WINDOW_MS);
  const start = (_bossHead - _bossCount + MAX_BOSS_ACTIONS) % MAX_BOSS_ACTIONS;
  const out = [];
  for (let i = 0; i < _bossCount; i++) {
    const s = _bossRing[(start + i) % MAX_BOSS_ACTIONS];
    if (s.ts < cutoff || s.ts > refTs + 1000) continue;
    out.push({
      ts: s.ts,
      agoMs: Math.max(0, Math.round(refTs - s.ts)),
      bossId: s.bossId,
      bossName: s.bossName,
      actionName: s.actionName,
      animationName: s.animationName,
      dist: s.dist,
      hpPct: s.hpPct,
      inTelegraph: s.inTelegraph,
    });
  }
  return out;
}

function captureLiveBossActions(cache, player, nowMs) {
  if (!cache || !player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) return;
  const ents =
    typeof cache.getHostileMonsters === 'function'
      ? cache.getHostileMonsters(90)
      : typeof cache.getSharedEntities === 'function'
        ? cache.getSharedEntities()
        : null;
  if (!Array.isArray(ents) || ents.length === 0) return;
  for (let i = 0; i < ents.length; i++) {
    const e = ents[i];
    if (
      !e ||
      e.entityType !== 'Monster' ||
      e.isAlive === false ||
      e.isDead === true ||
      (Number(e.healthMax) > 0 && Number(e.healthCurrent ?? 1) <= 0) ||
      e.isHostile === false ||
      e.reaction === 1 ||
      e.isFriendly === true ||
      e.isAllied === true ||
      e.isMine === true ||
      e.entitySubtype === 'MonsterFriendly' ||
      e.isHiddenMonster === true
    ) {
      continue;
    }
    if (Number(e.rarity) < 3) continue;
    if (isEncounterDaemonEntity(e) || isPassiveBoneWallEntity(e)) continue;
    if (!Number.isFinite(e.gridX) || !Number.isFinite(e.gridY)) continue;
    const dist = Math.hypot(e.gridX - player.gridX, e.gridY - player.gridY);
    if (dist > 85) continue;
    const act = String(e.actionSkillName || e.currentActionName || '');
    const anim = String(e.animationName || '');
    if (!e.hasActiveAction && (!act || BOSS_LOCOMOTION_RX.test(act)) && (!anim || BOSS_LOCOMOTION_RX.test(anim))) {
      continue;
    }
    const maxHp = Number(e.healthMax) || 0;
    const curHp = Number(e.healthCurrent) || 0;
    recordBossAction(
      {
        bossId: e.id || 0,
        bossName:
          e.renderName ||
          e.name ||
          String(e.baseEntityPath || e.path || '')
            .split('/')
            .pop() ||
          'Boss',
        actionName: act,
        animationName: anim,
        dist,
        hpPct: maxHp > 0 ? (curHp / maxHp) * 100 : 0,
        inTelegraph: Boolean(e.hasActiveAction),
      },
      nowMs
    );
  }
}

function readExistingLogLines() {
  const lines = [];
  if (typeof fs === 'undefined' || typeof fs.readFile !== 'function') return lines;
  try {
    const prev = fs.readFile(WIPE_LOG_PATH) || '';
    if (typeof prev !== 'string' || prev.length === 0) return lines;
    const rawLines = prev.split(/\r?\n/);
    for (let i = 0; i < rawLines.length; i++) {
      if (rawLines[i].length > 0) lines.push(rawLines[i]);
    }
  } catch (_) {}
  return lines;
}

function writeJsonlRotated(record) {
  if (typeof fs === 'undefined') return false;
  try {
    const line = JSON.stringify(record);
    if (typeof fs.writeFile === 'function') {
      const lines = readExistingLogLines();
      lines.push(line);
      while (lines.length > MAX_WIPE_RECORDS) {
        lines.shift();
      }
      let totalBytes = 0;
      for (let i = 0; i < lines.length; i++) totalBytes += lines[i].length + 1;
      while (lines.length > 1 && totalBytes > MAX_LOG_BYTES) {
        const dropped = lines.shift();
        totalBytes -= (dropped ? dropped.length : 0) + 1;
      }
      return writeTextFileAtomic(WIPE_LOG_PATH, lines.join('\n') + '\n');
    }
    if (typeof fs.appendFile === 'function') {
      fs.appendFile(WIPE_LOG_PATH, line + '\n');
      return true;
    }
  } catch (err) {
    console.error('[WipeForensics] Failed to write log:', err);
  }
  return false;
}

function isPeacefulArea(areaInfo) {
  if (!areaInfo) return false;
  return isNonMapArea(areaInfo);
}

function readRuinStacks(player, cache, extra) {
  if (extra && typeof extra.ruinStacks === 'number' && Number.isFinite(extra.ruinStacks)) {
    return Math.min(7, Math.max(0, extra.ruinStacks | 0));
  }
  if (cache && cache.chaosTrialState && typeof cache.chaosTrialState.ruinStacks === 'number') {
    return Math.min(7, Math.max(0, cache.chaosTrialState.ruinStacks | 0));
  }
  if (!player || !Array.isArray(player.buffs)) return 0;
  let maxStacks = 0;
  for (let i = 0; i < player.buffs.length; i++) {
    const b = player.buffs[i];
    if (!b || !b.name || b.buffType === 4) continue;
    const bn = String(b.name);
    if (POSITIVE_OR_IMMUNITY_BUFF_RX.test(bn)) continue;
    if (RUIN_DEBUFF_RX.test(bn)) {
      const ch = Number(b.charges) || 1;
      if (ch > maxStacks) maxStacks = ch;
    }
  }
  return Math.min(7, maxStacks);
}

function readSwapReinitAgoMs(api) {
  if (api && typeof api.gfxLastSwapReinitAgoMs === 'function') {
    try {
      const ms = api.gfxLastSwapReinitAgoMs();
      if (typeof ms === 'number' && Number.isFinite(ms)) return Math.round(ms);
    } catch (_) {
      return -1;
    }
  }
  return -1;
}

function fillCompactBuffsInto(dst, player) {
  if (!player || !Array.isArray(player.buffs) || player.buffs.length === 0) {
    dst.length = 0;
    return;
  }
  const lim = Math.min(player.buffs.length, 24);
  let outIdx = 0;
  for (let i = 0; i < lim; i++) {
    const b = player.buffs[i];
    if (!b || !b.name) continue;
    let entry = dst[outIdx];
    if (!entry) {
      entry = { name: '', charges: 0, timeLeft: 0 };
      dst[outIdx] = entry;
    }
    entry.name = String(b.name);
    entry.charges = b.charges || 0;
    entry.timeLeft = Number.isFinite(b.timeLeft) ? Math.round(b.timeLeft * 100) / 100 : 0;
    outIdx++;
  }
  dst.length = outIdx;
}

export function fillCompactHazardsInto(dst, cache, extra) {
  if (Array.isArray(extra?.hazards)) {
    const src = extra.hazards;
    const lim = Math.min(src.length, 12);
    let n = 0;
    for (let i = 0; i < lim; i++) {
      const h = src[i];
      if (!h) continue;
      let entry = dst[n];
      if (!entry) {
        entry = { kind: '', name: '', cls: '', sev: 0, gx: 0, gy: 0, r: 0 };
        dst[n] = entry;
      }
      n++;
      entry.kind = h.kind || '';
      entry.name = h.name || '';
      entry.cls = '';
      entry.sev = h.sev || 0;
      entry.gx = 0;
      entry.gy = 0;
      entry.r = Math.round(h.radius || 0);
    }
    dst.length = n;
    return;
  }
  const gh = cache?.groundHazards;
  if (Array.isArray(gh) && gh.length > 0) {
    const lim = Math.min(gh.length, 12);
    let n = 0;
    for (let i = 0; i < lim; i++) {
      const h = gh[i];
      if (!h) continue;
      let entry = dst[n];
      if (!entry) {
        entry = { kind: '', name: '', cls: '', sev: 0, gx: 0, gy: 0, r: 0 };
        dst[n] = entry;
      }
      n++;
      entry.kind = '';
      entry.name = '';
      entry.cls = h.cls || '';
      entry.sev = h.sev || 0;
      entry.gx = Math.round(h.gx || 0);
      entry.gy = Math.round(h.gy || 0);
      entry.r = Math.round(h.r || 0);
    }
    dst.length = n;
    return;
  }
  dst.length = 0;
}

function collectNearestHostiles(cache, player, extra) {
  let list = Array.isArray(extra?.monsters) ? extra.monsters : null;
  if (!list && cache && typeof cache.getHostileMonsters === 'function') {
    try {
      list = cache.getHostileMonsters(200);
    } catch (_) {
      list = null;
    }
  }
  if (!Array.isArray(list) || list.length === 0) return [];
  const hasPlayerPos = Number.isFinite(player?.gridX) && Number.isFinite(player?.gridY);
  const px = hasPlayerPos ? Number(player.gridX) : 0;
  const py = hasPlayerPos ? Number(player.gridY) : 0;
  const scored = [];
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    if (
      !m ||
      m.isAlive === false ||
      m.isDead === true ||
      (Number(m.healthMax) > 0 && Number(m.healthCurrent ?? 1) <= 0) ||
      m.entityType === 'MonsterFriendly' ||
      m.entitySubtype === 'MonsterFriendly' ||
      m.isHostile === false ||
      m.reaction === 1 ||
      m.isFriendly === true ||
      m.isAllied === true ||
      m.isMine === true ||
      m.isHiddenMonster === true ||
      isEncounterDaemonEntity(m) ||
      isPassiveBoneWallEntity(m)
    ) {
      continue;
    }
    const dist =
      typeof m.distToPlayer === 'number' && Number.isFinite(m.distToPlayer)
        ? m.distToPlayer
        : hasPlayerPos && Number.isFinite(m.gridX) && Number.isFinite(m.gridY)
          ? Math.hypot(m.gridX - px, m.gridY - py)
          : Infinity;
    scored.push({ m, dist });
  }
  scored.sort((a, b) => a.dist - b.dist);
  const take = Math.min(scored.length, MAX_NEAREST_HOSTILES);
  const out = new Array(take);
  for (let i = 0; i < take; i++) {
    const { m, dist } = scored[i];
    const maxHp = Number(m.healthMax) || 0;
    const curHp = Number(m.healthCurrent) || 0;
    out[i] = {
      id: Number(m.id) || 0,
      name: String(
        m.renderName ||
          m.name ||
          String(m.baseEntityPath || m.path || '')
            .split('/')
            .pop() ||
          ''
      ).slice(0, 80),
      rarity: Number(m.rarity) || 0,
      dist: Number.isFinite(dist) ? Math.round(dist * 10) / 10 : -1,
      hpPct: maxHp > 0 ? Math.round((curHp / maxHp) * 100) : 0,
      actionName: String(m.actionSkillName || m.currentActionName || ''),
      animationName: String(m.animationName || ''),
    };
  }
  return out;
}

const AMBIENT_WEATHER_EFFECT_RX =
  /weather_attachments|screenfog|\/effects\/(?:environment|ambient|weather|microtransactions|mtx|character|items|weapon|armour|portal)\/|footprint|decorat|aggroaudio|\/monsterspawn\/|blank\.ao$/i;

function _isExcludedWipeEffectEntity(e) {
  return (
    !e ||
    e.isLocalPlayer ||
    e.isFriendly ||
    e.isAllied ||
    e.isMine ||
    e.entityType === 'MonsterFriendly' ||
    e.entitySubtype === 'MonsterFriendly' ||
    e.reaction === 1 ||
    e.isHiddenMonster === true ||
    e.groundEffectState === OFFSETS.GROUND_EFFECT.ExpiredState ||
    isEncounterDaemonEntity(e) ||
    isPassiveBoneWallEntity(e) ||
    Boolean(e.entityType && NON_EFFECT_ENTITY_TYPES.has(String(e.entityType)))
  );
}

export function collectOverlappingEffects(cache, player, extra) {
  let list = Array.isArray(extra?.entities) ? extra.entities : null;
  if (!list && cache && typeof cache.getEntities === 'function') {
    try {
      list = cache.getEntities();
    } catch (_) {
      list = null;
    }
  }
  if (!Array.isArray(list) || list.length === 0) return [];
  if (!Number.isFinite(player?.gridX) || !Number.isFinite(player?.gridY)) return [];
  const px = Number(player.gridX);
  const py = Number(player.gridY);
  const scored = [];

  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (_isExcludedWipeEffectEntity(e)) continue;
    const path = String(e.groundEffectName || e.baseEntityPath || e.path || e.name || '');
    const hasExplicitGround = Boolean(e.groundEffectName) || (Number(e.groundEffectRadiusGrid) || 0) > 0;
    if (!hasExplicitGround && (AMBIENT_WEATHER_EFFECT_RX.test(path) || Number(e.id) >>> 0 >= 0xc0000000)) {
      continue;
    }
    const isMonsterEnt = e.entityType === 'Monster' || e.isMonster === true;
    if (isMonsterEnt && e.isHostile === false) continue;
    const isMonsterAlive =
      e.isAlive !== false && e.isDead !== true && !(Number(e.healthMax) > 0 && Number(e.healthCurrent ?? 1) <= 0);
    const isEff = isMonsterEnt
      ? hasExplicitGround || (isMonsterAlive && MONSTER_HAZARD_EFFECT_RX.test(path))
      : hasExplicitGround || e.entityType === 'Effect' || e.entityType === 'Terrain' || EFFECT_ENTITY_RX.test(path);
    if (!isEff) continue;
    if (!Number.isFinite(e.gridX) || !Number.isFinite(e.gridY)) continue;
    const dist = Math.hypot(e.gridX - px, e.gridY - py);
    if (dist > 65) continue;
    const rawWorldR = Number(e.effectRadiusWorld || e.baseSize || 0);
    const scale = Number.isFinite(Number(e.scale)) && Number(e.scale) > 0 ? Number(e.scale) : 1;
    const sdkGridR = Number(e.groundEffectRadiusGrid);
    const radiusGrid =
      Number.isFinite(sdkGridR) && sdkGridR > 0
        ? sdkGridR
        : Number.isFinite(Number(e.effectRadiusGrid)) && Number(e.effectRadiusGrid) > 0
          ? Number(e.effectRadiusGrid)
          : rawWorldR > 0
            ? (rawWorldR * scale) / 10.87
            : 18;
    const shortName = path.split('/').pop() || String(e.entityType || 'Effect');
    scored.push({
      id: Number(e.id) || 0,
      name: shortName.slice(0, 64),
      path: path.slice(0, 128),
      dist: Math.round(dist * 10) / 10,
      radius: Math.round(radiusGrid * 10) / 10,
      overlap: dist <= radiusGrid,
    });
  }

  scored.sort((a, b) => Number(b.overlap) - Number(a.overlap) || a.dist - b.dist);
  return scored.slice(0, MAX_NEAREST_EFFECTS);
}

export function diagnoseProbableKiller(ctx) {
  if (!ctx || typeof ctx !== 'object') return 'Unknown cause';
  const frzPct = Number(ctx.peakFreezePct ?? ctx.freezePct ?? 0) || 0;
  const frzTag =
    ctx.killedWhileFrozen || frzPct >= 100
      ? ' [FROZEN 100%]'
      : frzPct >= 80
        ? ` [Freeze spike ${Math.round(frzPct)}%]`
        : '';
  const flaskTag = ctx.lastLivingFlaskState?.lifeEmpty === true ? ' [0 Life Flask charges]' : '';
  const suffix = `${frzTag}${flaskTag}`;
  if ((Number(ctx.ruinStacks) || 0) >= 7) {
    return `Trial of Chaos Ruin (${ctx.ruinStacks}/7 stacks)${suffix}`;
  }
  const honourNum = ctx.honourPct !== null && ctx.honourPct !== undefined ? Number(ctx.honourPct) : -1;
  if (Number.isFinite(honourNum) && honourNum === 0) {
    return `Trial of the Sekhemas Honour Depleted (0%)${suffix}`;
  }
  const effects = Array.isArray(ctx.overlappingEffects) ? ctx.overlappingEffects : [];
  const hitEffect = effects.find((e) => e && e.overlap);
  if (hitEffect) {
    return `Overlapping Effect: ${hitEffect.name} (dist ${hitEffect.dist}u <= ${hitEffect.radius}u)${suffix}`;
  }
  const hostiles = Array.isArray(ctx.nearestHostiles) ? ctx.nearestHostiles : [];
  const activeBoss = hostiles.find((m) => m && (m.rarity >= 2 || m.actionName || m.animationName));
  if (activeBoss) {
    const act = activeBoss.actionName || activeBoss.animationName;
    return `Hostile: ${activeBoss.name || 'Monster'}${act ? ` [${act}]` : ''} (${activeBoss.dist}u)${suffix}`;
  }
  if (hostiles.length > 0) {
    return `Hostile: ${hostiles[0].name || 'Monster'} (${hostiles[0].dist}u)${suffix}`;
  }
  const bossTrail = Array.isArray(ctx.bossActions10s) ? ctx.bossActions10s : [];
  const recentBossAct = bossTrail.length > 0 ? bossTrail[bossTrail.length - 1] : null;
  if (recentBossAct && (Number(recentBossAct.agoMs) || 0) <= 3000) {
    const act = recentBossAct.actionName || recentBossAct.animationName || 'Attack';
    return `Boss Action: ${recentBossAct.bossName} [${act}] (${recentBossAct.dist}u, ${recentBossAct.agoMs}ms ago)${suffix}`;
  }
  const hazards = Array.isArray(ctx.finalHazards) ? ctx.finalHazards : [];
  if (hazards.length > 0) {
    const h0 = hazards[0] || {};
    const hLabel = h0.name || h0.kind || h0.cls || h0.type || 'Ground Hazard';
    return `Hazard: ${String(hLabel)}${suffix}`;
  }
  return `Unattributed damage burst / DoT${suffix}`;
}

function cloneBuffsArr(list) {
  if (!Array.isArray(list) || list.length === 0) return [];
  const out = new Array(list.length);
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    out[i] = { name: b.name, charges: b.charges, timeLeft: b.timeLeft };
  }
  return out;
}

function cloneHazardsArr(list) {
  if (!Array.isArray(list) || list.length === 0) return [];
  const out = new Array(list.length);
  for (let i = 0; i < list.length; i++) {
    const h = list[i];
    out[i] = h.cls
      ? { cls: h.cls, sev: h.sev, gx: h.gx, gy: h.gy, r: h.r }
      : { kind: h.kind, name: h.name, sev: h.sev, r: h.r };
  }
  return out;
}

function cloneRingSlot(slot) {
  return {
    ts: slot.ts,
    frame: slot.frame,
    areaId: slot.areaId,
    areaName: slot.areaName,
    alive: slot.alive,
    hp: slot.hp,
    maxHp: slot.maxHp,
    es: slot.es,
    maxEs: slot.maxEs,
    mana: slot.mana,
    maxMana: slot.maxMana,
    honourPct: slot.honourPct,
    ruinStacks: slot.ruinStacks,
    freezePct: slot.freezePct,
    swapReinitAgoMs: slot.swapReinitAgoMs,
    pos: { x: slot.pos.x, y: slot.pos.y },
    buffs: cloneBuffsArr(slot.buffs),
    hazards: cloneHazardsArr(slot.hazards),
    goalOwner: slot.goalOwner,
  };
}

function readRingOrdered(limit = RING_CAPACITY) {
  if (_ringCount === 0) return [];
  const take = Math.min(_ringCount, Math.max(1, limit | 0));
  const out = new Array(take);
  const start = (_ringHead - take + RING_CAPACITY) % RING_CAPACITY;
  for (let i = 0; i < take; i++) {
    out[i] = cloneRingSlot(_ring[(start + i) % RING_CAPACITY]);
  }
  return out;
}

function resolveAreaInfo(api, cache, extra) {
  let areaInfo = extra?.areaInfo || (cache && typeof cache.getAreaInfo === 'function' ? cache.getAreaInfo() : null);
  if (!areaInfo && api && typeof api.getAreaInfo === 'function') {
    try {
      areaInfo = api.getAreaInfo();
    } catch (_) {
      areaInfo = null;
    }
  }
  return areaInfo;
}

function resolvePlayer(api, cache, extra) {
  if (extra?.player) return extra.player;
  if (cache && typeof cache.getLocalPlayer === 'function') return cache.getLocalPlayer();
  if (api && typeof api.getLocalPlayer === 'function') {
    try {
      return api.getLocalPlayer();
    } catch (_) {
      return null;
    }
  }
  return null;
}

function isInGameState(api) {
  if (!api) return true;
  return isInGameMemorySafe(api);
}

function resolveRawApi(poe2Api, cache) {
  if (poe2Api) return poe2Api;
  if (cache && typeof cache.getRawPOE2 === 'function') return cache.getRawPOE2();
  if (POE2Cache && typeof POE2Cache.getRawPOE2 === 'function') return POE2Cache.getRawPOE2();
  return null;
}

function makeAreaKey(areaInfo) {
  const areaId = String(areaInfo?.areaId || areaInfo?.id || '');
  const inst = areaInfo?.areaInstance || areaInfo?.areaHash || 0;
  return { areaId, areaKey: `${areaId}:${inst}` };
}

const _wfFreezeScratch = {};

function readPlayerFreezePctForRing(api, player, extra, nowMs, forceLive) {
  if (
    extra?.freezePct !== null &&
    extra?.freezePct !== undefined &&
    extra?.freezePct !== '' &&
    Number.isFinite(Number(extra.freezePct))
  ) {
    return Math.max(0, Math.min(100, Math.round(Number(extra.freezePct))));
  }
  const buffs = Array.isArray(player?.buffs) ? player.buffs : [];
  for (let i = 0; i < buffs.length; i++) {
    const nm = String(buffs[i]?.name || '').toLowerCase();
    if (nm === 'frozen' || nm === 'freeze' || nm.includes('frozen_ailment')) {
      _cachedFreezePct = 100;
      _lastFreezePollAt = nowMs;
      return 100;
    }
  }
  if (
    !forceLive &&
    _lastFreezePollAt > 0 &&
    nowMs >= _lastFreezePollAt &&
    nowMs - _lastFreezePollAt < FREEZE_POLL_INTERVAL_MS
  ) {
    return _cachedFreezePct;
  }
  _lastFreezePollAt = nowMs;
  const actorPtr = Number(player?.actorComponentPtr || 0);
  if (api && isUserPtr(actorPtr)) {
    const frz = readActorFreezeBuildup(api, actorPtr, _wfFreezeScratch);
    if (frz.isValid && frz.buildupPct !== null) {
      _cachedFreezePct = frz.buildupPct;
      return frz.buildupPct;
    }
  }
  _cachedFreezePct = 0;
  return 0;
}

function populateRingSlot(slot, frameNum, areaId, areaInfo, player, isAlive, hpCur, hpMax, api, cache, extra) {
  const nowMs = Date.now();
  slot.ts = nowMs;
  slot.frame = frameNum;
  slot.areaId = areaId;
  slot.areaName = String(areaInfo?.areaName || areaInfo?.name || '');
  slot.alive = isAlive;
  slot.hp = Number.isFinite(hpCur) ? hpCur : 0;
  slot.maxHp = Number.isFinite(hpMax) ? hpMax : 0;
  slot.es = Number.isFinite(Number(player.esCurrent)) ? Number(player.esCurrent) : 0;
  slot.maxEs = Number.isFinite(Number(player.esMax)) ? Number(player.esMax) : 0;
  slot.mana = Number.isFinite(Number(player.manaCurrent)) ? Number(player.manaCurrent) : 0;
  slot.maxMana = Number.isFinite(Number(player.manaMax)) ? Number(player.manaMax) : 0;
  slot.honourPct = Number.isFinite(extra?.honourPct) ? Math.round(extra.honourPct * 10) / 10 : -1;
  slot.ruinStacks = readRuinStacks(player, cache, extra);
  slot.freezePct = readPlayerFreezePctForRing(api, player, extra, nowMs, !isAlive || Boolean(extra?.force));
  slot.swapReinitAgoMs = readSwapReinitAgoMs(api);
  slot.pos.x = Number.isFinite(player.gridX) ? Math.round(player.gridX * 10) / 10 : 0;
  slot.pos.y = Number.isFinite(player.gridY) ? Math.round(player.gridY * 10) / 10 : 0;
  fillCompactBuffsInto(slot.buffs, player);
  fillCompactHazardsInto(slot.hazards, cache, extra);
  slot.goalOwner = String(extra?.goalOwner || cache?.goalOwner || cache?._movementLockSource || '');
}

function createWipeReport(slot, player, cache, extra, areaKey) {
  const frames = readRingOrdered(RING_CAPACITY);
  const nearestHostiles = collectNearestHostiles(cache, player, extra);
  const overlappingEffects = collectOverlappingEffects(cache, player, extra);
  const bossActions10s = getRecentBossActions(slot.ts, BOSS_ACTION_TRAIL_WINDOW_MS);
  const lastLivingFlaskState = resolveLastLivingFlaskState(slot.ts, areaKey);
  let peakFreezePct = Number(slot.freezePct) || 0;
  for (let i = 0; i < frames.length; i++) {
    const f = Number(frames[i]?.freezePct) || 0;
    if (f > peakFreezePct) peakFreezePct = f;
  }
  const killedWhileFrozen = (Number(slot.freezePct) || 0) >= 100 || peakFreezePct >= 100;
  const probableKiller = diagnoseProbableKiller({
    ruinStacks: slot.ruinStacks,
    honourPct: slot.honourPct,
    freezePct: slot.freezePct,
    peakFreezePct,
    killedWhileFrozen,
    lastLivingFlaskState,
    overlappingEffects,
    nearestHostiles,
    bossActions10s,
    finalHazards: slot.hazards,
  });
  return {
    event: 'player_wipe',
    died: true,
    timestampIso: new Date(slot.ts).toISOString(),
    areaId: slot.areaId,
    areaName: slot.areaName,
    playerName: Settings.getValidPlayerName(player) || '',
    pos: { x: slot.pos.x, y: slot.pos.y },
    chaosRuinStacks: slot.ruinStacks,
    honourPct: slot.honourPct,
    peakFreezePct,
    killedWhileFrozen,
    lastLivingFlaskState,
    swapReinitAgoMs: slot.swapReinitAgoMs,
    probableKiller,
    finalBuffs: cloneBuffsArr(slot.buffs),
    finalHazards: cloneHazardsArr(slot.hazards),
    overlappingEffects,
    nearestHostiles,
    bossActions10s,
    lastPackets: materializeRecentPackets(),
    goalOwner: slot.goalOwner,
    frameCount: frames.length,
    frames,
  };
}

function mergeSameFrameExtra(cache, extra, frameNum) {
  const slot = _lastSampledSlot;
  if (slot && extra && typeof extra === 'object') {
    if (Array.isArray(extra.flaskSlots) && _wasAlive) {
      captureLivingFlaskSnapshot(slot.ts, _lastSampledAreaKey, cache, extra);
    }
    if (Number.isFinite(extra.honourPct) && slot.honourPct < 0) {
      slot.honourPct = Math.round(extra.honourPct * 10) / 10;
    }
    if (extra.goalOwner && !slot.goalOwner) {
      slot.goalOwner = String(extra.goalOwner);
    }
    if (Number.isFinite(extra.ruinStacks) && extra.ruinStacks > slot.ruinStacks) {
      slot.ruinStacks = extra.ruinStacks;
    }
    if (Array.isArray(extra.hazards) && extra.hazards.length > 0 && slot.hazards.length === 0) {
      fillCompactHazardsInto(slot.hazards, cache, extra);
    }
  }
  if (frameNum > 0 && frameNum === _lastWipeFrameNum && _lastWipeReport) {
    if (extra?.goalOwner && !_lastWipeReport.goalOwner) {
      _lastWipeReport.goalOwner = String(extra.goalOwner);
    }
    if (
      Number.isFinite(extra?.honourPct) &&
      (_lastWipeReport.honourPct === undefined || _lastWipeReport.honourPct < 0)
    ) {
      const hPct = Math.round(extra.honourPct * 10) / 10;
      _lastWipeReport.honourPct = hPct;
      if (hPct === 0) {
        _lastWipeReport.probableKiller = diagnoseProbableKiller({
          ruinStacks: _lastWipeReport.chaosRuinStacks,
          honourPct: hPct,
          peakFreezePct: _lastWipeReport.peakFreezePct,
          killedWhileFrozen: _lastWipeReport.killedWhileFrozen,
          lastLivingFlaskState: _lastWipeReport.lastLivingFlaskState,
          overlappingEffects: _lastWipeReport.overlappingEffects,
          nearestHostiles: _lastWipeReport.nearestHostiles,
          bossActions10s: _lastWipeReport.bossActions10s,
          finalHazards: _lastWipeReport.finalHazards,
        });
      }
    }
    return _lastWipeReport;
  }
  return null;
}

export function sampleFrame(poe2Api, cacheApi, extra = {}) {
  const cache = cacheApi || POE2Cache;
  const api = resolveRawApi(poe2Api, cache);
  const frameNum = cache && typeof cache.getFrameNumber === 'function' ? cache.getFrameNumber() : 0;

  if (frameNum > 0 && frameNum === _lastSampledFrame && !extra?.force) {
    return mergeSameFrameExtra(cache, extra, frameNum);
  }
  if (cache && cache.inLoadingTransition) return null;
  if (!isInGameState(api)) return null;

  const areaInfo = resolveAreaInfo(api, cache, extra);
  if (!extra?.force && areaInfo && (areaInfo.isLoaded === false || areaInfo.isValid === false)) {
    return null;
  }
  const { areaId, areaKey } = makeAreaKey(areaInfo);

  if (!extra?.force && isPeacefulArea(areaInfo)) {
    if (areaKey !== _lastAreaKey) {
      if (_lastAreaKey !== '') clearEncounterTrails();
      _lastAreaKey = areaKey;
      _dumpedThisDeath = false;
      _wasAlive = false;
    }
    if (frameNum > 0) {
      _lastSampledFrame = frameNum;
      _lastSampledSlot = null;
    }
    return null;
  }

  const player = resolvePlayer(api, cache, extra);
  if (!player) return null;

  const hpCur = Number(player.healthCurrent ?? 0);
  const hpMax = Number(player.healthMax ?? 0);
  if (!Number.isFinite(hpCur) || !Number.isFinite(hpMax)) return null;
  if (hpMax <= 0 && (player.isAlive === false || player.isDead === true)) return null;

  const isAlive = player.isAlive !== false && player.isDead !== true && (hpMax <= 0 || hpCur > 0);
  if (areaKey !== _lastAreaKey) {
    if (_lastAreaKey !== '') clearEncounterTrails();
    _lastAreaKey = areaKey;
    _wasAlive = false;
    if (isAlive) _dumpedThisDeath = false;
  } else if (_dumpedThisDeath && isAlive) {
    clearEncounterTrails();
  }
  if (frameNum > 0) _lastSampledFrame = frameNum;

  const slot = _ring[_ringHead];
  populateRingSlot(slot, frameNum, areaId, areaInfo, player, isAlive, hpCur, hpMax, api, cache, extra);
  _lastSampledSlot = slot;
  _lastSampledAreaKey = areaKey;
  if (
    !isAlive ||
    extra?.force ||
    _lastBossPollAt === 0 ||
    slot.ts < _lastBossPollAt ||
    slot.ts - _lastBossPollAt >= BOSS_POLL_INTERVAL_MS
  ) {
    _lastBossPollAt = slot.ts;
    captureLiveBossActions(cache, player, slot.ts);
  }
  _ringHead = (_ringHead + 1) % RING_CAPACITY;
  if (_ringCount < RING_CAPACITY) _ringCount++;

  if (isAlive) {
    captureLivingFlaskSnapshot(slot.ts, areaKey, cache, extra);
    _wasAlive = true;
    _dumpedThisDeath = false;
    return null;
  }

  if ((_wasAlive || extra?.force) && !_dumpedThisDeath) {
    _dumpedThisDeath = true;
    _wasAlive = false;

    const zoneWipeCount = recordZoneWipe(slot.areaId || slot.areaName, slot.areaName, {
      persist: extra?.persistWipeMemory !== false,
      nowMs: slot.ts,
    });
    const report = createWipeReport(slot, player, cache, extra, areaKey);
    report.zoneWipeCount = zoneWipeCount;
    _lastWipeReport = report;
    _lastWipeFrameNum = frameNum > 0 ? frameNum : -1;
    writeJsonlRotated(report);
    console.warn(
      `[WipeForensics] Recorded wipe #${zoneWipeCount} in ${report.areaName || report.areaId || 'unknown'} (${report.frameCount} frames) -> ${WIPE_LOG_PATH}`
    );
    return report;
  }

  return null;
}

export function getRecentPackets() {
  return materializeRecentPackets();
}

export function getRecentSnapshots(limit = 30) {
  return readRingOrdered(limit);
}

export function getLastWipeReport() {
  return _lastWipeReport;
}

export function resetWipeForensics() {
  clearEncounterTrails();
  _pktHead = 0;
  _pktCount = 0;
  _wasAlive = false;
  _dumpedThisDeath = false;
  _lastAreaKey = '';
  _lastWipeReport = null;
  _lastWipeFrameNum = -1;
  _lastSampledFrame = -1;
  _lastSampledSlot = null;
  _lastSampledAreaKey = '';
  _lastBossPollAt = 0;
  _lastFreezePollAt = 0;
  _cachedFreezePct = 0;
}

onSessionReset(() => {
  resetWipeForensics();
});

export default {
  WIPE_LOG_PATH,
  WIPE_MEMORY_PATH,
  RING_CAPACITY,
  recordPacket,
  recordBossAction,
  getRecentBossActions,
  recordZoneWipe,
  getZoneWipeCount,
  getAllZoneWipeCounts,
  clearZoneWipeCount,
  clearAllZoneWipes,
  sampleFrame,
  getRecentSnapshots,
  getLastWipeReport,
  resetWipeForensics,
};
