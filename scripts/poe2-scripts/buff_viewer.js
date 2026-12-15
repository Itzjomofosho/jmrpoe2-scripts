import { POE2Cache, isPassiveBoneWallEntity } from './poe2_cache.js';
import { Settings } from './Settings.js';
import { ensureParentDir } from './core/safe_store.js';
import { isInGameMemorySafe, isUserPtr, readActorFreezeBuildup } from './core/offsets.js';
import { lookupBuffInfo, getBuffDisplayName, isRuinBuff } from './generated/poe2_buff_catalog.js';
import {
  PALETTE,
  escImGui,
  getCachedMV,
  getEffectiveAvailWidth,
  withTheme,
  withWindow,
  clampWindowToViewport,
  setStandaloneWindowHints,
  withTable,
  withCard,
  dockButton,
  statusBadge,
  keyBadge,
  progressMeter,
  uiButton,
  uiConfirmButton,
  uiToggle,
  uiSliderInt,
  uiSearchBox,
  uiKpiStrip,
  uiSortableTableHeader,
  uiTooltip,
  uiHelpMarker,
  uiEmptyState,
  uiWrappedText,
  segmentedTabs,
  gradientDivider,
  gradientHeaderBar,
  infoCard,
  pushToast,
} from './core/imgui_theme.js';
import { isEmbeddedWindowMode, onSessionReset } from './core/unified_menu_host.js';

const PLUGIN_NAME = 'buff_viewer';
const COMMAND_CENTER_PLUGIN = 'command_center';
const WA_WATCHED_KEY = 'waWatchedCsv';

const LOG_PATH = '../../logs/buff_viewer.log';
const MONSTER_UPDATE_MS = 250;
const MONSTER_UPDATE_HIDDEN_MS = 1500;
const FLUSH_MS = 250;
const FILE_RETRY_BASE_MS = 2000;
const FILE_RETRY_MAX_MS = 30000;
const MAX_PENDING_LINES = 500;
const MAX_MONSTERS = 10;
const MAX_SEEN = 400;
const MAX_VISIBLE_SEEN = 150;
const MONSTER_FORGET_MS = 10000;
const RARITY_NAMES = ['Normal', 'Magic', 'Rare', 'Unique'];

const BUFF_TYPE_NAMES = { 2: 'Debuff', 4: 'Flask', 5: 'Curse' };

const DEFAULT_SETTINGS = Object.freeze({
  showMonsters: true,
  minRarity: 0,
  maxDistance: 100,
  writeFile: false,
});

let currentSettings = { ...DEFAULT_SETTINGS };
let currentPlayerName = null;

let sourceNames = new Map();

let lastMonsterAt = 0;
let lastFlushAt = 0;
let fileRetryAt = 0;
let fileRetryDelayMs = FILE_RETRY_BASE_MS;
let pendingLines = [];
let lastAreaChange = -1;
let playerPrev = null;
const monsterPrev = new Map();
const seenOnPlayer = new Map();
const seenOnMonsters = new Map();
let _seenVersion = 0;
let _lastSeenBumpAt = 0;

let viewPlayer = null;
let viewMonsters = [];
let viewAmmo = null;
let lastLoadedAmmo = undefined;
let selfPlayerId = null;
let _areaSub = null;

let fileHeaderWritten = false;
let fileError = '';

let _bvTab = 'you';
let _bvSearch = '';

const BV_TABS = [
  { id: 'you', label: 'You Now' },
  { id: 'seen', label: 'Seen History' },
  { id: 'monsters', label: 'Monsters' },
  { id: 'log', label: 'Log & Tools' },
];

const BV_RARITY_TABS = [
  { id: '0', label: 'Normal+' },
  { id: '1', label: 'Magic+' },
  { id: '2', label: 'Rare+' },
  { id: '3', label: 'Unique' },
];

const _seenSortMemo = new Map();

let _waWatchedCacheAt = 0;
let _waWatchedRev = -1;
let _waWatchedList = [];
let _waWatchedLowSet = new Set();

function readWatchedWeakAuras(force = false) {
  const now = Date.now();
  const rev = typeof Settings.getRevision === 'function' ? Settings.getRevision(COMMAND_CENTER_PLUGIN) : -1;
  if (!force && rev === _waWatchedRev && now - _waWatchedCacheAt < 500) {
    return { list: _waWatchedList, lowSet: _waWatchedLowSet };
  }
  _waWatchedCacheAt = now;
  _waWatchedRev = rev;
  try {
    const rawVal =
      typeof Settings.peek === 'function'
        ? Settings.peek(COMMAND_CENTER_PLUGIN, WA_WATCHED_KEY, '')
        : Settings.get(COMMAND_CENTER_PLUGIN, { [WA_WATCHED_KEY]: '' })?.[WA_WATCHED_KEY];
    const rawCsv = typeof rawVal === 'string' ? rawVal : '';
    const list = rawCsv
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    _waWatchedList = list;
    _waWatchedLowSet = new Set(list.map((s) => s.toLowerCase()));
  } catch (_) {
    _waWatchedList = [];
    _waWatchedLowSet = new Set();
  }
  return { list: _waWatchedList, lowSet: _waWatchedLowSet };
}

function isBuffWatched(buffId) {
  const id = String(buffId || '')
    .trim()
    .toLowerCase();
  if (!id) return false;
  return readWatchedWeakAuras(false).lowSet.has(id);
}

function toggleWatchWeakAuraBuff(buffId) {
  const cleanId = String(buffId || '').trim();
  if (!cleanId) return false;
  const { list } = readWatchedWeakAuras(true);
  const low = cleanId.toLowerCase();
  const idx = list.findIndex((s) => s.toLowerCase() === low);
  const next = list.slice();
  let added = false;
  if (idx >= 0) {
    next.splice(idx, 1);
  } else {
    next.push(cleanId);
    added = true;
  }
  const csv = next.join(', ');
  try {
    Settings.set(COMMAND_CENTER_PLUGIN, WA_WATCHED_KEY, csv);
  } catch (_) {}
  _waWatchedList = next;
  _waWatchedLowSet = new Set(next.map((s) => s.toLowerCase()));
  _waWatchedCacheAt = Date.now();
  _waWatchedRev = typeof Settings.getRevision === 'function' ? Settings.getRevision(COMMAND_CENTER_PLUGIN) : -1;
  const display = getBuffDisplayName(cleanId);
  pushToast(
    added ? 'Added to WeakAura HUD' : 'Removed from WeakAura HUD',
    `${display} (${cleanId})`,
    added ? 'gold' : 'info',
    2.2
  );
  return added;
}

function loadPlayerSettings(player) {
  const pName = Settings.getValidPlayerName(player);
  if (!pName || pName === currentPlayerName) return;
  if (currentPlayerName !== null) {
    resetSessionState();
  }
  currentPlayerName = pName;
  currentSettings = { ...DEFAULT_SETTINGS, ...Settings.get(PLUGIN_NAME, DEFAULT_SETTINGS) };
  _waWatchedCacheAt = 0;
  _waWatchedRev = -1;
}

function saveSetting(key, value) {
  currentSettings[key] = value;
  try {
    Settings.set(PLUGIN_NAME, key, value);
  } catch (_) {}
}

function typeLabel(t) {
  return BUFF_TYPE_NAMES[t] || 'Buff';
}

function isDebuffType(t) {
  return t === 2 || t === 5;
}

function isDebuffEntry(b, catalogInfo) {
  if (isRuinBuff(b)) return true;
  if (isDebuffType(b?.buffType)) return true;
  const cat = String(catalogInfo?.category || '').toLowerCase();
  return cat === 'debuff' || cat === 'hex' || cat === 'curse' || cat === 'mark' || cat === 'ailment';
}

const HARD_CC_BUFF_RX =
  /^(?:frozen|sanctum_frozen|electrocute_display_buff|electrocuted|stun_display_buff|pinned|petrified)$/i;
const PRIMED_PAYOFF_BUFF_RX = /primed_for_(?:stun|freeze|electrocute)/i;
const PARRY_BUFF_RX = /^parried$|parry/i;
const AZMERI_SPIRIT_BUFF_RX = /tormented_spirit|spirit_boost_tracker|spiritofthe/i;
const SHAPESHIFT_BUFF_RX = /demon_form|bear_form|wolf_form|wyvern_form|shapeshift/i;
const CROSSBOW_AMMO_BUFF_RX = /crossbow.*(?:ammo|bolt|loaded)|loaded_bolt/i;

export function resolveCategoryBadge(b, catalogInfo) {
  if (isRuinBuff(b)) return { label: 'RUIN', tone: 'err' };
  const rawName = String(b?.name || '');
  if (rawName && b?.buffType !== 4 && HARD_CC_BUFF_RX.test(rawName)) return { label: 'HARD CC', tone: 'err' };
  if (rawName && PRIMED_PAYOFF_BUFF_RX.test(rawName)) return { label: 'PRIMED', tone: 'gold' };
  if (rawName && PARRY_BUFF_RX.test(rawName)) return { label: 'PARRY', tone: 'cyan' };
  if (rawName && AZMERI_SPIRIT_BUFF_RX.test(rawName)) return { label: 'SPIRIT', tone: 'cyan' };
  if (rawName && SHAPESHIFT_BUFF_RX.test(rawName)) return { label: 'FORM', tone: 'violet' };
  if (rawName && CROSSBOW_AMMO_BUFF_RX.test(rawName)) return { label: 'AMMO', tone: 'gold' };
  const cat = catalogInfo && catalogInfo.category ? String(catalogInfo.category) : '';
  if (cat) {
    const low = cat.toLowerCase();
    if (low === 'debuff' || low === 'hex' || low === 'curse' || low === 'ailment')
      return { label: cat.toUpperCase(), tone: 'err' };
    if (low === 'flask' || low === 'charm') return { label: cat.toUpperCase(), tone: 'cyan' };
    if (low === 'shrine' || low === 'charge') return { label: cat.toUpperCase(), tone: 'gold' };
    if (low === 'herald' || low === 'aura' || low === 'mark') return { label: cat.toUpperCase(), tone: 'violet' };
    return { label: cat.toUpperCase(), tone: 'ok' };
  }
  const fallback = typeLabel(b?.buffType);
  if (isDebuffType(b?.buffType)) return { label: fallback.toUpperCase(), tone: 'err' };
  if (b?.buffType === 4) return { label: 'FLASK', tone: 'cyan' };
  return { label: 'BUFF', tone: 'ok' };
}

function fmtSecs(x) {
  return Number.isFinite(x) && x >= 0 && x < 100000 ? x.toFixed(1) : 'inf';
}

function resolveSourceLabel(b, names) {
  if (b.sourceId === undefined || b.sourceId === null || b.sourceId === 0) return '';
  if (selfPlayerId !== null && b.sourceId === selfPlayerId) return 'you';
  return names.get(b.sourceId) || '#' + b.sourceId;
}

function fmtBuff(b, names) {
  const info = lookupBuffInfo(b.name);
  const cat = info?.category || typeLabel(b.buffType);
  let s = `${b.name} [${cat}] ${fmtSecs(b.timeLeft)}/${fmtSecs(b.totalTime)}s`;
  if (b.charges > 0) s += ` x${b.charges}`;
  const src = resolveSourceLabel(b, names);
  if (src) s += ` from ${src}`;
  return s;
}

function buildBuffViewRow(b, names, key) {
  const info = lookupBuffInfo(b.name);
  const displayName = info?.name || getBuffDisplayName(b.name) || b.name;
  const badge = resolveCategoryBadge(b, info);
  const debuff = isDebuffEntry(b, info);
  const ruin = isRuinBuff(b);
  const timeLeft = Number.isFinite(b.timeLeft) && b.timeLeft >= 0 && b.timeLeft < 100000 ? b.timeLeft : null;
  const totalTime = Number.isFinite(b.totalTime) && b.totalTime > 0 && b.totalTime < 100000 ? b.totalTime : null;
  const frac = timeLeft !== null && totalTime !== null ? Math.max(0, Math.min(1, timeLeft / totalTime)) : null;
  const source = resolveSourceLabel(b, names);
  const description = info?.description || '';
  const idStr = String(b.name || '');
  const idLow = idStr.trim().toLowerCase();
  return {
    key,
    b,
    id: idStr,
    idLow,
    displayName,
    category: badge.label,
    badgeTone: badge.tone,
    isDebuff: debuff,
    isRuin: ruin,
    charges: Number.isFinite(b.charges) ? b.charges | 0 : 0,
    timeLeft,
    totalTime,
    frac,
    source,
    description,
    stackLimit: info?.stackLimit || 0,
    text: fmtBuff(b, names),
    searchHay: `${idStr} ${displayName} ${badge.label} ${source} ${description}`.toLowerCase(),
  };
}

function fmtPool(cur, max) {
  const c = cur | 0;
  const m = max | 0;
  return m > 0 ? `${c}/${m} (${Math.round((c * 100) / m)}%)` : `${c}/${m}`;
}

function monsterName(m) {
  return (
    m.renderName ||
    m.monsterDisplayName ||
    m.name ||
    String(m.baseEntityPath || m.path || '')
      .split('/')
      .pop() ||
    '?'
  );
}

const _bvFreezeScratch = {};

export function formatFreezeBuildupTag(entity, rawPoe = null) {
  const actorPtr = Number(entity?.actorComponentPtr || 0);
  const liveRaw = typeof POE2Cache.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() : null;
  const api = rawPoe || liveRaw;
  if (!liveRaw || api === liveRaw) {
    if (POE2Cache.inLoadingTransition === true) return '';
    const liveArea = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
    if (liveArea && liveArea.isLoaded === false) return '';
  }
  if (!api || !isInGameMemorySafe(api) || !isUserPtr(actorPtr)) return '';
  const frz = readActorFreezeBuildup(api, actorPtr, _bvFreezeScratch);
  if (!frz.isValid || !frz.buildupPct || frz.buildupPct <= 0) return '';
  return frz.primed ? ` frz ${frz.buildupPct}%[PRIMED]` : ` frz ${frz.buildupPct}%`;
}

function playerLine(p) {
  const frz = formatFreezeBuildupTag(p);
  const validName = Settings.getValidPlayerName(p) || '?';
  return `YOU ${validName} lvl ${p.level || '?'} hp ${fmtPool(p.healthCurrent, p.healthMax)} es ${fmtPool(p.esCurrent, p.esMax)}${frz}`;
}

function computeEntityDist(e, player) {
  if (typeof e?.distToPlayer === 'number' && Number.isFinite(e.distToPlayer) && e.distToPlayer >= 0) {
    return e.distToPlayer;
  }
  if (
    player &&
    typeof e?.gridX === 'number' &&
    typeof e?.gridY === 'number' &&
    typeof player.gridX === 'number' &&
    typeof player.gridY === 'number' &&
    Number.isFinite(e.gridX) &&
    Number.isFinite(e.gridY) &&
    Number.isFinite(player.gridX) &&
    Number.isFinite(player.gridY)
  ) {
    return Math.hypot(e.gridX - player.gridX, e.gridY - player.gridY);
  }
  return Infinity;
}

function monsterLine(m, dist) {
  const rarity = (RARITY_NAMES[m.rarity] || `rarity ${m.rarity}`).toUpperCase();
  const distStr = Number.isFinite(dist) ? Math.round(dist) : '?';
  const frz = formatFreezeBuildupTag(m);
  return `${rarity} "${monsterName(m)}" #${m.id} lvl ${m.monsterLevel || m.level || '?'} dist ${distStr} hp ${fmtPool(m.healthCurrent, m.healthMax)} es ${fmtPool(m.esCurrent, m.esMax)}${frz} ${m.baseEntityPath || ''}`.trim();
}

function indexBuffs(buffs) {
  const m = new Map();
  const counts = new Map();
  const list = Array.isArray(buffs) ? buffs : [];
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    if (!b || !b.name) continue;
    const seen = (counts.get(b.name) || 0) + 1;
    counts.set(b.name, seen);
    const key = seen === 1 ? b.name : `${b.name}#${seen}`;
    m.set(key, b);
  }
  return m;
}

function noteSeen(map, b, now, onWho) {
  const name = b.name;
  let e = map.get(name);
  if (e) {
    map.delete(name);
    map.set(name, e);
  } else {
    while (map.size >= MAX_SEEN) {
      const oldestKey = map.keys().next().value;
      if (oldestKey === undefined) break;
      map.delete(oldestKey);
    }
    e = { type: b.buffType, count: 0, lastSeen: now, onWho: '', maxCharges: 0 };
    map.set(name, e);
  }
  e.count++;
  e.type = b.buffType;
  e.lastSeen = now;
  const ch = Number.isFinite(b.charges) ? b.charges | 0 : 0;
  if (ch > (e.maxCharges || 0)) e.maxCharges = ch;
  if (onWho) e.onWho = onWho;
  _seenVersion++;
}

function track(header, prev, cur, names, seen, now, onWho) {
  let seenTouched = false;
  for (const [key, b] of cur) {
    const prevB = prev ? prev.get(key) : null;
    if (!prev || !prevB) {
      noteSeen(seen, b, now, onWho);
    } else {
      const e = seen.get(b.name);
      if (e) {
        seen.delete(b.name);
        seen.set(b.name, e);
        e.lastSeen = now;
        const ch = Number.isFinite(b.charges) ? b.charges | 0 : 0;
        if (ch > (e.maxCharges || 0)) e.maxCharges = ch;
        seenTouched = true;
      } else {
        noteSeen(seen, b, now, onWho);
      }
    }
  }
  if (seenTouched && (now < _lastSeenBumpAt || now - _lastSeenBumpAt >= 1000)) {
    _lastSeenBumpAt = now;
    _seenVersion++;
  }
  if (prev === null) {
    const all = [...cur.values()].map((b) => fmtBuff(b, names));
    return `${header} | buffs(${all.length}): ${all.length ? all.join(', ') : '(none)'}`;
  }
  const parts = [];
  for (const [key, b] of cur) {
    const prevB = prev.get(key);
    if (!prevB) {
      parts.push('+' + fmtBuff(b, names));
    } else if ((prevB.charges | 0) !== (b.charges | 0)) {
      parts.push(`~${b.name} x${prevB.charges | 0}->x${b.charges | 0}`);
    }
  }
  for (const [key, prevB] of prev) {
    if (!cur.has(key)) parts.push('-' + (prevB?.name || key));
  }
  return parts.length ? `${header} | ${parts.join(', ')}` : null;
}

function timestamp() {
  const d = new Date();
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

function logLine(line) {
  console.log('[BUFFS] ' + line);
  if (currentSettings.writeFile) {
    pendingLines.push(`${timestamp()} ${line}`);
    if (pendingLines.length > MAX_PENDING_LINES) {
      pendingLines.splice(0, pendingLines.length - MAX_PENDING_LINES);
    }
  }
}

function flushFile(now) {
  if (!pendingLines.length || (now >= lastFlushAt && now - lastFlushAt < FLUSH_MS)) return;
  if (!currentSettings.writeFile) {
    pendingLines = [];
    return;
  }
  if (fileRetryAt > now && fileRetryAt - now <= FILE_RETRY_MAX_MS) return;
  lastFlushAt = now;
  const batch = pendingLines.slice();
  let text = fileHeaderWritten ? '' : `=== buff_viewer ${new Date().toString()} ===\n`;
  text += batch.join('\n') + '\n';
  try {
    ensureParentDir(LOG_PATH);
    fs.appendFile(LOG_PATH, text);
    pendingLines.splice(0, batch.length);
    fileHeaderWritten = true;
    fileError = '';
    fileRetryAt = 0;
    fileRetryDelayMs = FILE_RETRY_BASE_MS;
  } catch (e) {
    fileError = String(e);
    fileRetryAt = now + fileRetryDelayMs;
    fileRetryDelayMs = Math.min(FILE_RETRY_MAX_MS, fileRetryDelayMs * 2);
    console.error(`[BUFFS] cannot write ${LOG_PATH} (will retry): ${fileError}`);
  }
}

let _lastUiDrawAt = 0;
const _seenSortedTableMemo = new Map();
const _buffTableSortMemo = new Map();

function resetAreaState() {
  playerPrev = null;
  monsterPrev.clear();
  sourceNames.clear();
  viewMonsters = [];
  viewAmmo = null;
  lastLoadedAmmo = undefined;
  _buffTableSortMemo.clear();
}

function resetSessionState() {
  resetAreaState();
  viewPlayer = null;
  selfPlayerId = null;
  lastAreaChange = -1;
  lastMonsterAt = 0;
  seenOnPlayer.clear();
  seenOnMonsters.clear();
  _seenSortMemo.clear();
  _seenSortedTableMemo.clear();
  _buffTableSortMemo.clear();
  _seenVersion++;
}

onSessionReset(() => {
  resetSessionState();
  currentPlayerName = null;
  _waWatchedCacheAt = 0;
  _waWatchedRev = -1;
});

function sameBuffSnapshot(a, b) {
  if (!b || a.size !== b.size) return false;
  for (const [k, va] of a) {
    const vb = b.get(k);
    if (!vb) return false;
    if ((va.charges | 0) !== (vb.charges | 0)) return false;
  }
  return true;
}

const _rawBuffSeenCounts = new Map();

function rawBuffsMatchPrev(rawBuffs, prevMap) {
  if (!prevMap) return false;
  const list = Array.isArray(rawBuffs) ? rawBuffs : [];
  _rawBuffSeenCounts.clear();
  let validCount = 0;
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    if (!b || !b.name) continue;
    validCount++;
    const occ = (_rawBuffSeenCounts.get(b.name) || 0) + 1;
    _rawBuffSeenCounts.set(b.name, occ);
    const key = occ === 1 ? b.name : `${b.name}#${occ}`;
    const old = prevMap.get(key);
    if (!old || (old.charges | 0) !== (b.charges | 0)) return false;
  }
  return validCount === prevMap.size;
}

function fmtAmmo(a) {
  return `${a.name} ${a.bolts}/${a.maxBolts} bolts (load skill ${a.ammoSkill})`;
}

function updateAmmo() {
  viewAmmo = POE2Cache.getCrossbowAmmo();
  const loaded = viewAmmo && viewAmmo.loaded ? viewAmmo.loaded.name : null;
  if (loaded === lastLoadedAmmo) return;
  lastLoadedAmmo = loaded;
  if (viewAmmo) {
    const allList = Array.isArray(viewAmmo.all) ? viewAmmo.all.map(fmtAmmo).join(', ') : '';
    logLine(`AMMO loaded: ${loaded || '(none)'}${allList ? ` | ${allList}` : ''}`);
  }
}

function playerHasExternalBuffSource(player) {
  const list = Array.isArray(player?.buffs) ? player.buffs : [];
  for (let i = 0; i < list.length; i++) {
    const sid = list[i]?.sourceId;
    if (sid !== undefined && sid !== null && sid !== 0 && sid !== selfPlayerId) {
      return true;
    }
  }
  return false;
}

function updateMonsters(player, now) {
  const targetedMonsters =
    currentSettings.showMonsters && typeof POE2Cache.getHostileMonsters === 'function'
      ? POE2Cache.getHostileMonsters(currentSettings.maxDistance) || []
      : currentSettings.showMonsters && typeof POE2Cache.getEntities === 'function'
        ? POE2Cache.getEntities({
            monstersOnly: true,
            aliveOnly: true,
            maxDistance: currentSettings.maxDistance,
            lightweight: true,
            includeBuffs: true,
          }) || []
        : [];
  const needShared =
    playerHasExternalBuffSource(player) || (currentSettings.showMonsters && targetedMonsters.length === 0);
  const sharedEntities = needShared ? POE2Cache.getSharedEntities() || [] : [];
  const monsterEntities = currentSettings.showMonsters
    ? targetedMonsters.length > 0
      ? targetedMonsters
      : sharedEntities
    : [];
  const names = new Map();
  if (player.id !== undefined && player.id !== null) names.set(player.id, 'you');
  for (let i = 0; i < monsterEntities.length; i++) {
    const e = monsterEntities[i];
    if (e && e.id != null && !names.has(e.id)) {
      names.set(e.id, e.isLocalPlayer ? 'you' : monsterName(e));
    }
  }
  for (let i = 0; i < sharedEntities.length; i++) {
    const e = sharedEntities[i];
    if (e && e.id != null && !names.has(e.id)) {
      names.set(e.id, e.isLocalPlayer ? 'you' : monsterName(e));
    }
  }
  sourceNames = names;

  if (!currentSettings.showMonsters) {
    viewMonsters = [];
    return;
  }

  const monsters = [];
  for (let i = 0; i < monsterEntities.length; i++) {
    const e = monsterEntities[i];
    if (!e || e.entityType !== 'Monster' || !e.isAlive || e.isDead === true || e.isLocalPlayer) continue;
    if (Number(e.healthMax) > 0 && Number(e.healthCurrent ?? 1) <= 0) continue;
    if (
      e.isAllied ||
      e.isMine ||
      e.isMinion ||
      e.isFriendly ||
      e.isHostile === false ||
      e.reaction === 1 ||
      e.isHiddenMonster ||
      e.entitySubtype === 'MonsterFriendly' ||
      isPassiveBoneWallEntity(e)
    ) {
      continue;
    }
    if ((e.rarity | 0) < currentSettings.minRarity) continue;
    const dist = computeEntityDist(e, player);
    if (!(dist >= 0 && dist <= currentSettings.maxDistance)) continue;
    monsters.push({ e, dist });
  }
  monsters.sort((a, b) => a.dist - b.dist);
  if (monsters.length > MAX_MONSTERS) monsters.length = MAX_MONSTERS;

  const view = [];
  for (let i = 0; i < monsters.length; i++) {
    const { e: m, dist } = monsters[i];
    const mCur = indexBuffs(m.buffs);
    const st = monsterPrev.get(m.id);
    const line = monsterLine(m, dist);
    const mLog = track(line, st ? st.buffs : null, mCur, names, seenOnMonsters, now, monsterName(m));
    if (mLog) logLine(mLog);
    monsterPrev.set(m.id, { buffs: mCur, lastSeen: now });
    const rows = [];
    for (const [k, b] of mCur) rows.push(buildBuffViewRow(b, names, k));
    view.push({ line, buffs: rows });
  }
  for (const [id, st] of monsterPrev) {
    if (now - st.lastSeen > MONSTER_FORGET_MS) monsterPrev.delete(id);
  }
  viewMonsters = view;
}

function clearLiveBuffView(now) {
  viewPlayer = null;
  viewMonsters = [];
  viewAmmo = null;
  playerPrev = null;
  monsterPrev.clear();
  sourceNames.clear();
  lastLoadedAmmo = undefined;
  selfPlayerId = null;
  flushFile(now);
}

function update() {
  const now = Date.now();
  const rawApi = typeof POE2Cache.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() : null;
  if (rawApi && !isInGameMemorySafe(rawApi)) {
    clearLiveBuffView(now);
    return;
  }
  const liveArea = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  if (liveArea && liveArea.isLoaded === false) {
    flushFile(now);
    return;
  }
  const player = POE2Cache.getLocalPlayer();
  if (!player || player.isValid === false) {
    clearLiveBuffView(now);
    return;
  }
  if (POE2Cache.inLoadingTransition) {
    flushFile(now);
    return;
  }
  loadPlayerSettings(player);

  const area = POE2Cache.getAreaChangeCount();
  let areaChanged = false;
  if (area !== lastAreaChange) {
    if (lastAreaChange !== -1) logLine('--- area change ---');
    lastAreaChange = area;
    resetAreaState();
    lastMonsterAt = 0;
    areaChanged = true;
  }

  selfPlayerId = player.id !== undefined && player.id !== null ? player.id : null;
  if (selfPlayerId !== null) sourceNames.set(selfPlayerId, 'you');

  const uiHiddenByF12 =
    typeof Plugins !== 'undefined' && typeof Plugins.isUiVisible === 'function' && !Plugins.isUiVisible();
  const uiRecentlyOpen = !uiHiddenByF12 && now >= _lastUiDrawAt && now - _lastUiDrawAt < 1000;
  const monsterIntervalMs =
    currentSettings.writeFile || uiRecentlyOpen || lastMonsterAt === 0 ? MONSTER_UPDATE_MS : MONSTER_UPDATE_HIDDEN_MS;
  const didMonsterRefresh =
    areaChanged || lastMonsterAt === 0 || now < lastMonsterAt || now - lastMonsterAt >= monsterIntervalMs;
  if (didMonsterRefresh) {
    lastMonsterAt = now;
    updateMonsters(player, now);
    updateAmmo();
  }

  let cur = playerPrev;
  let buffsChanged = false;
  if (!rawBuffsMatchPrev(player.buffs, playerPrev)) {
    cur = indexBuffs(player.buffs);
    buffsChanged = !sameBuffSnapshot(cur, playerPrev);
  }
  if (buffsChanged) {
    const pLine = playerLine(player);
    const pLog = track(pLine, playerPrev, cur, sourceNames, seenOnPlayer, now, '');
    if (pLog) logLine(pLog);
    playerPrev = cur;
  } else {
    let touched = false;
    if (cur && cur.size > 0) {
      for (const b of cur.values()) {
        const e = seenOnPlayer.get(b.name);
        if (e) {
          seenOnPlayer.delete(b.name);
          seenOnPlayer.set(b.name, e);
          e.lastSeen = now;
          touched = true;
        } else {
          noteSeen(seenOnPlayer, b, now, '');
        }
      }
    }
    if (touched && (now < _lastSeenBumpAt || now - _lastSeenBumpAt >= 1000)) {
      _lastSeenBumpAt = now;
      _seenVersion++;
    }
    if (cur !== playerPrev) playerPrev = cur;
  }

  if (buffsChanged || didMonsterRefresh || !viewPlayer) {
    if (!buffsChanged && cur === playerPrev) {
      cur = indexBuffs(player.buffs);
      playerPrev = cur;
    }
    const rows = [];
    let debuffCount = 0;
    let ruinCount = 0;
    for (const [k, b] of cur) {
      const row = buildBuffViewRow(b, sourceNames, k);
      if (row.isDebuff) debuffCount++;
      if (row.isRuin) ruinCount++;
      rows.push(row);
    }
    viewPlayer = {
      line: playerLine(player),
      buffs: rows,
      debuffCount,
      ruinCount,
    };
  }
  flushFile(now);
}

function copyToClipboardSafe(text) {
  try {
    if (typeof ImGui !== 'undefined' && typeof ImGui.setClipboardText === 'function') {
      ImGui.setClipboardText(String(text || ''));
      return true;
    }
  } catch (_) {}
  return false;
}

function drawBuffTooltip(row) {
  if (typeof ImGui.isItemHovered !== 'function' || !ImGui.isItemHovered()) return;
  const lines = [];
  lines.push(`${row.displayName} (${row.id})`);
  lines.push(`Category: ${row.category}${row.isRuin ? ' [CHAOS TRIAL RUIN]' : ''}`);
  if (row.charges > 0) {
    lines.push(`Stacks: ${row.charges}${row.stackLimit > 0 ? ` / ${row.stackLimit}` : ''}`);
  }
  if (row.source) lines.push(`Source: ${row.source}`);
  if (row.description) lines.push(row.description);
  uiTooltip(ImGui, lines.join('\n'));
}

const BUFF_SORT_ACCESSORS = {
  name: (r) => r.displayName,
  cat: (r) => r.category,
  stacks: (r) => r.charges,
  time: (r) => (r.timeLeft !== null ? r.timeLeft : 999999),
};

function drawBuffTable(list, id, queryLow = '', showWatchBtn = true) {
  const memoPrev = _buffTableSortMemo.get(id);
  let filtered;
  if (memoPrev && memoPrev.list === list && memoPrev.queryLow === queryLow) {
    filtered = memoPrev.filtered;
  } else {
    filtered = queryLow ? list.filter((r) => r.searchHay.includes(queryLow)) : list;
  }

  if (!filtered.length) {
    if (_buffTableSortMemo.size >= 32) _buffTableSortMemo.clear();
    _buffTableSortMemo.set(id, { list, queryLow, filtered, colIdx: -1, asc: true, sorted: filtered });
    uiEmptyState(
      ImGui,
      queryLow ? 'No Matching Buffs' : 'No Active Buffs',
      queryLow
        ? 'Try clearing or broadening your search filter.'
        : 'Active buffs, debuffs, flasks & charms will appear live.',
      { id: `bv_empty_${id}`, icon: 'star', height: 76 }
    );
    return;
  }

  const TF = ImGui.TableFlags;
  const TCF = ImGui.TableColumnFlags;
  const availW =
    typeof ImGui.getContentRegionAvail === 'function' ? Number(ImGui.getContentRegionAvail()?.x || 600) : 600;
  const compactTbl = isEmbeddedWindowMode() || availW < 560;
  const tblFlags =
    (TF?.Borders ?? 0) |
    (TF?.RowBg ?? 0) |
    (TF?.Resizable ?? 0) |
    (TF?.SizingStretchProp ?? 24576) |
    (TF?.NoSavedSettings ?? 16) |
    (compactTbl ? (TF?.ScrollX ?? 16777216) : 0);
  const copyBtnW = compactTbl ? 38 : 48;
  const watchBtnW = compactTbl ? 52 : 66;
  const actionsW = showWatchBtn ? copyBtnW + watchBtnW + 8 : copyBtnW + 8;

  withTable(ImGui, `bv_tbl_${id}`, 5, tblFlags, 0, 0, () => {
    const sort = uiSortableTableHeader(
      ImGui,
      `bv_sort_${id}`,
      [
        { id: 'name', label: 'Buff / ID', flags: TCF?.WidthStretch ?? 8 },
        { id: 'cat', label: 'Category', flags: TCF?.WidthFixed ?? 16, width: compactTbl ? 68 : 84 },
        { id: 'stacks', label: 'Stacks', flags: TCF?.WidthFixed ?? 16, width: compactTbl ? 36 : 56 },
        { id: 'time', label: 'Remaining', flags: TCF?.WidthFixed ?? 16, width: compactTbl ? 72 : 108 },
        { id: 'act', label: 'Actions', flags: TCF?.WidthFixed ?? 16, width: actionsW, sortable: false },
      ],
      null,
      { defaultColIdx: 3, defaultAsc: true }
    );

    let sorted;
    if (
      memoPrev &&
      memoPrev.list === list &&
      memoPrev.queryLow === queryLow &&
      memoPrev.colIdx === sort.colIdx &&
      memoPrev.asc === sort.asc
    ) {
      sorted = memoPrev.sorted;
    } else {
      sorted = sort.sort(filtered, BUFF_SORT_ACCESSORS);
      if (_buffTableSortMemo.size >= 32) _buffTableSortMemo.clear();
      _buffTableSortMemo.set(id, { list, queryLow, filtered, colIdx: sort.colIdx, asc: sort.asc, sorted });
    }

    const watchedSet = showWatchBtn ? readWatchedWeakAuras(false).lowSet : null;
    for (let i = 0; i < sorted.length; i++) {
      const r = sorted[i];
      const watched = Boolean(watchedSet && watchedSet.has(r.idLow));
      ImGui.tableNextRow();

      ImGui.tableSetColumnIndex(0);
      const nameCol = r.isRuin ? PALETTE.crimson : r.isDebuff ? PALETTE.amber : PALETTE.emerald;
      ImGui.textColored(nameCol, escImGui(r.displayName));
      drawBuffTooltip(r);
      if (r.displayName.toLowerCase() !== r.id.toLowerCase()) {
        ImGui.textDisabled(escImGui(r.source ? `${r.id} (from ${r.source})` : r.id));
      } else if (r.source) {
        ImGui.textDisabled(escImGui(`from ${r.source}`));
      }

      ImGui.tableSetColumnIndex(1);
      statusBadge(ImGui, r.category, r.badgeTone);

      ImGui.tableSetColumnIndex(2);
      if (r.charges > 0) {
        statusBadge(ImGui, `x${r.charges}`, r.isRuin ? 'err' : 'gold');
      } else {
        ImGui.textDisabled('-');
      }

      ImGui.tableSetColumnIndex(3);
      if (r.frac !== null) {
        const tone = r.isRuin ? 'err' : r.timeLeft < 2.0 ? 'warn' : r.isDebuff ? 'amber' : 'ok';
        progressMeter(ImGui, r.frac, `${fmtSecs(r.timeLeft)}s`, tone, -1, 16);
      } else if (r.timeLeft !== null) {
        ImGui.text(escImGui(`${fmtSecs(r.timeLeft)}s`));
      } else {
        statusBadge(ImGui, 'PERM', 'muted');
      }

      ImGui.tableSetColumnIndex(4);
      if (
        uiButton(ImGui, `Copy##bv_cp_${id}_${i}`, {
          variant: 'ghost',
          tone: 'cyan',
          compact: true,
          width: copyBtnW,
          tooltip: `Copy internal buff ID "${r.id}" to clipboard.`,
        })
      ) {
        copyToClipboardSafe(r.id);
        pushToast('Copied Buff ID', r.id, 'info', 1.8);
      }
      if (showWatchBtn) {
        ImGui.sameLine(0, 4);
        if (
          uiButton(ImGui, `${watched ? 'Watch' : '+Watch'}##bv_wa_${id}_${i}`, {
            variant: watched ? 'emerald' : 'primary',
            tone: watched ? 'ok' : 'gold',
            active: watched,
            compact: true,
            width: watchBtnW,
            tooltip: watched
              ? 'Currently watched in Command Center WeakAura HUD. Click to remove.'
              : 'Add this buff ID directly to Command Center WeakAura HUD watched list.',
          })
        ) {
          toggleWatchWeakAuraBuff(r.id);
        }
      }
    }
  });
}

function drawAmmo(ammo) {
  uiWrappedText(ImGui, "Crossbow ammo (for rotation 'Crossbow ammo loaded is' condition):", PALETTE.textDim);
  const list = Array.isArray(ammo?.all) ? ammo.all : [];
  const compactAmmo = isEmbeddedWindowMode() || getEffectiveAvailWidth(ImGui, 460) < 540;
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if (
      uiButton(ImGui, `Copy##bv_ammo_${i}`, {
        variant: 'ghost',
        tone: 'gold',
        compact: true,
        width: 48,
        tooltip: `Copy ammo ID "${a.name}".`,
      })
    ) {
      copyToClipboardSafe(a.name);
      pushToast('Copied Ammo ID', a.name, 'gold', 1.8);
    }
    if (a.loaded) {
      ImGui.sameLine();
      statusBadge(ImGui, 'LOADED', 'gold');
    }
    if (!compactAmmo) ImGui.sameLine();
    uiWrappedText(ImGui, fmtAmmo(a), a.loaded ? PALETTE.goldBright : PALETTE.textSecondary);
  }
}

function drawSeenTable(map, id, now, queryLow = '') {
  if (!map.size) {
    uiEmptyState(
      ImGui,
      'No History Recorded Yet',
      'Observed buffs and debuffs are recorded automatically as you play.',
      {
        id: `bv_seen_empty_${id}`,
        icon: 'star',
        height: 76,
      }
    );
    return;
  }

  const memoKey = `${_seenVersion}|${map.size}|${queryLow}`;
  let cached = _seenSortMemo.get(id);
  if (!cached || cached.key !== memoKey) {
    const built = [];
    for (const [name, e] of map.entries()) {
      const info = lookupBuffInfo(name);
      const displayName = info?.name || getBuffDisplayName(name) || name;
      const badge = resolveCategoryBadge({ name, buffType: e.type }, info);
      if (queryLow) {
        const hit =
          name.toLowerCase().includes(queryLow) ||
          displayName.toLowerCase().includes(queryLow) ||
          badge.label.toLowerCase().includes(queryLow) ||
          String(e.onWho || '')
            .toLowerCase()
            .includes(queryLow);
        if (!hit) continue;
      }
      const idLow = String(name || '')
        .trim()
        .toLowerCase();
      const onWhoStr = e.onWho || '';
      const subLabel =
        displayName.toLowerCase() !== idLow || onWhoStr ? (onWhoStr ? `${name} (${onWhoStr})` : name) : '';
      built.push({
        id: name,
        idLow,
        subLabel,
        displayName,
        category: badge.label,
        badgeTone: badge.tone,
        description: info?.description || '',
        count: e.count || 0,
        maxCharges: e.maxCharges || 0,
        lastSeen: e.lastSeen || 0,
        onWho: onWhoStr,
      });
    }
    cached = { key: memoKey, entries: built };
    _seenSortMemo.set(id, cached);
  }

  const entries = cached.entries;
  if (!entries.length) {
    uiEmptyState(ImGui, 'No Seen Buffs Match Filter', 'Try clearing the search query above.', {
      id: `bv_seen_nomatch_${id}`,
      icon: 'star',
      height: 72,
    });
    return;
  }

  const TF = ImGui.TableFlags;
  const TCF = ImGui.TableColumnFlags;
  const availW =
    typeof ImGui.getContentRegionAvail === 'function' ? Number(ImGui.getContentRegionAvail()?.x || 600) : 600;
  const compactTbl = isEmbeddedWindowMode() || availW < 560;
  const tblFlags =
    (TF?.Borders ?? 0) |
    (TF?.RowBg ?? 0) |
    (TF?.Resizable ?? 0) |
    (TF?.SizingStretchProp ?? 24576) |
    (TF?.NoSavedSettings ?? 16) |
    (compactTbl ? (TF?.ScrollX ?? 16777216) : 0);
  const copyBtnW = compactTbl ? 38 : 48;
  const watchBtnW = compactTbl ? 52 : 66;

  withTable(ImGui, `bv_seen_tbl_${id}`, 5, tblFlags, 0, 0, () => {
    const sort = uiSortableTableHeader(
      ImGui,
      `bv_seen_sort_${id}`,
      [
        { id: 'name', label: 'Buff / ID', flags: TCF?.WidthStretch ?? 8 },
        { id: 'cat', label: 'Category', flags: TCF?.WidthFixed ?? 16, width: compactTbl ? 68 : 84 },
        { id: 'count', label: 'Seen', flags: TCF?.WidthFixed ?? 16, width: compactTbl ? 38 : 52 },
        { id: 'ago', label: 'Last', flags: TCF?.WidthFixed ?? 16, width: compactTbl ? 50 : 66 },
        { id: 'act', label: 'Actions', flags: TCF?.WidthFixed ?? 16, width: copyBtnW + watchBtnW + 8, sortable: false },
      ],
      null,
      { defaultColIdx: 3, defaultAsc: false }
    );

    const sortedKey = `${memoKey}|${sort.colIdx}|${sort.asc ? 1 : 0}`;
    let sortedEntry = _seenSortedTableMemo.get(id);
    if (!sortedEntry || sortedEntry.key !== sortedKey) {
      const sortedRows = sort.sort(entries, {
        name: (r) => r.displayName,
        cat: (r) => r.category,
        count: (r) => r.count,
        ago: (r) => r.lastSeen,
      });
      sortedEntry = { key: sortedKey, rows: sortedRows };
      _seenSortedTableMemo.set(id, sortedEntry);
    }
    const sorted = sortedEntry.rows;
    const watchedSet = readWatchedWeakAuras(false).lowSet;

    const limit = Math.min(sorted.length, MAX_VISIBLE_SEEN);
    for (let i = 0; i < limit; i++) {
      const r = sorted[i];
      const watched = watchedSet.has(r.idLow);
      const ago = Math.max(0, Math.round((now - r.lastSeen) / 1000));
      ImGui.tableNextRow();

      ImGui.tableSetColumnIndex(0);
      ImGui.text(escImGui(r.displayName));
      if ((r.description || r.onWho) && typeof ImGui.isItemHovered === 'function' && ImGui.isItemHovered()) {
        uiTooltip(
          ImGui,
          `${r.id}${r.onWho ? `\nLast seen on: ${r.onWho}` : ''}${r.description ? `\n${r.description}` : ''}`
        );
      }
      if (r.subLabel) {
        ImGui.textDisabled(escImGui(r.subLabel));
      }

      ImGui.tableSetColumnIndex(1);
      statusBadge(ImGui, r.category, r.badgeTone);

      ImGui.tableSetColumnIndex(2);
      ImGui.text(escImGui(`${r.count}x`));

      ImGui.tableSetColumnIndex(3);
      ImGui.textDisabled(escImGui(`${ago}s ago`));

      ImGui.tableSetColumnIndex(4);
      if (
        uiButton(ImGui, `Copy##bv_scp_${id}_${i}`, { variant: 'ghost', tone: 'cyan', compact: true, width: copyBtnW })
      ) {
        copyToClipboardSafe(r.id);
        pushToast('Copied Buff ID', r.id, 'info', 1.8);
      }
      ImGui.sameLine(0, 4);
      if (
        uiButton(ImGui, `${watched ? 'Watch' : '+Watch'}##bv_swa_${id}_${i}`, {
          variant: watched ? 'emerald' : 'primary',
          tone: watched ? 'ok' : 'gold',
          active: watched,
          compact: true,
          width: watchBtnW,
          tooltip: watched
            ? 'Remove from Command Center WeakAura watched list.'
            : 'Add to Command Center WeakAura HUD.',
        })
      ) {
        toggleWatchWeakAuraBuff(r.id);
      }
    }
  });

  if (entries.length > MAX_VISIBLE_SEEN) {
    ImGui.textDisabled(`Showing ${MAX_VISIBLE_SEEN} / ${entries.length} entries (use search filter to narrow)`);
  }
}

function drawYouTab(queryLow) {
  const watchedCount = readWatchedWeakAuras(false).list.length;
  uiKpiStrip(ImGui, 'bv_kpi', [
    {
      label: 'Active Buffs',
      value: String(viewPlayer ? viewPlayer.buffs.length : 0),
      tone: 'ok',
      icon: 'star',
      tooltip: 'Total active buff/debuff instances on your character.',
    },
    {
      label: 'Debuffs / Ruin',
      value: viewPlayer ? `${viewPlayer.debuffCount}${viewPlayer.ruinCount ? ` (${viewPlayer.ruinCount}R)` : ''}` : '0',
      tone:
        viewPlayer && viewPlayer.ruinCount > 0 ? 'err' : viewPlayer && viewPlayer.debuffCount > 0 ? 'warn' : 'muted',
      icon: 'warning',
      tooltip: 'Active debuffs, curses, hexes, and Chaos Trial Ruin effects.',
    },
    {
      label: 'WeakAura Watch',
      value: String(watchedCount),
      tone: 'gold',
      icon: 'shrine',
      tooltip: 'Buff IDs currently watched in Command Center WeakAura HUD.',
    },
    {
      label: 'Seen History',
      value: `${seenOnPlayer.size}/${seenOnMonsters.size}`,
      sub: 'you/mob',
      tone: 'cyan',
      tooltip: 'Distinct buffs observed on your character vs nearby monsters.',
    },
  ]);

  ImGui.spacing();

  withCard(ImGui, 'bv_you_card', { tone: 'emerald', title: 'Active Player Buffs & Debuffs' }, () => {
    if (viewPlayer) {
      if (isEmbeddedWindowMode()) {
        if (typeof ImGui.pushStyleColor === 'function' && typeof ImGui.textWrapped === 'function') {
          ImGui.pushStyleColor(ImGui.Col?.Text ?? 0, PALETTE.emerald);
          try {
            ImGui.textWrapped(escImGui(viewPlayer.line));
          } finally {
            ImGui.popStyleColor(1);
          }
        } else {
          ImGui.textColored(PALETTE.emerald, escImGui(viewPlayer.line));
        }
        uiTooltip(ImGui, viewPlayer.line);
        ImGui.textDisabled(escImGui(`Buffs: ${viewPlayer.buffs.length} active (${viewPlayer.debuffCount} debuffs)`));
      } else {
        infoCard(
          ImGui,
          'Active Player Telemetry',
          [
            ['Vitals', viewPlayer.line, 'ok'],
            ['Buffs / Debuffs', `${viewPlayer.buffs.length} active (${viewPlayer.debuffCount} debuffs)`, 'gold'],
          ],
          { id: 'bv_player_info', tone: 'emerald' }
        );
      }
      ImGui.spacing();
      drawBuffTable(viewPlayer.buffs, 'p', queryLow, true);
    } else {
      uiEmptyState(ImGui, 'Waiting for Local Player', 'Enter an area with a valid character to inspect live buffs.', {
        id: 'bv_wait_player',
        icon: 'star',
      });
    }
    if (viewAmmo) {
      gradientDivider(ImGui, { tone: 'amber', spacingY: 4 });
      drawAmmo(viewAmmo);
    }
  });
}

function drawMonstersTab(queryLow) {
  withCard(ImGui, 'bv_mon_card', { tone: 'cyan', title: 'Nearby Monster Buffs' }, () => {
    const mvShowMonsters = getCachedMV(ImGui, 'bv_showMonsters', currentSettings.showMonsters !== false);
    if (
      uiToggle(ImGui, 'Scan Nearby Monsters##bv_sm', mvShowMonsters, {
        tone: 'cyan',
        desc: 'Polls buffs/debuffs on nearby hostile monsters every 250ms (source names remain active even when OFF).',
      })
    ) {
      saveSetting('showMonsters', !!mvShowMonsters.value);
    }
    const nextRar = Number(
      segmentedTabs(ImGui, 'bv_rar_tabs', BV_RARITY_TABS, String(currentSettings.minRarity || 0), {
        tone: 'cyan',
      })
    );
    if (Number.isFinite(nextRar) && nextRar !== currentSettings.minRarity) {
      saveSetting('minRarity', nextRar);
    }
    uiSliderInt(ImGui, 'Scan Radius##bv_dist', currentSettings.maxDistance, 10, 500, {
      suffix: 'u',
      defaultVal: DEFAULT_SETTINGS.maxDistance,
      tone: 'cyan',
      compact: true,
      onChange: (val) => saveSetting('maxDistance', val),
    });
    gradientDivider(ImGui, { tone: 'cyan', spacingY: 4 });
    if (!viewMonsters.length) {
      uiEmptyState(
        ImGui,
        'No Monsters In Range',
        'Hostile monsters matching your rarity & radius filters will appear here.',
        {
          id: 'bv_mon_empty',
          icon: 'boss',
          height: 76,
        }
      );
      return;
    }
    for (let i = 0; i < viewMonsters.length; i++) {
      const m = viewMonsters[i];
      if (typeof ImGui.pushStyleColor === 'function' && typeof ImGui.textWrapped === 'function') {
        ImGui.pushStyleColor(ImGui.Col?.Text ?? 0, PALETTE.cyan);
        try {
          ImGui.textWrapped(escImGui(m.line));
        } finally {
          ImGui.popStyleColor(1);
        }
      } else {
        ImGui.textColored(PALETTE.cyan, escImGui(m.line));
      }
      uiTooltip(ImGui, m.line);
      drawBuffTable(m.buffs, `m${i}_`, queryLow, true);
      if (i + 1 < viewMonsters.length) ImGui.separator();
    }
  });
}

function drawLogToolsTab() {
  withCard(ImGui, 'bv_log_card', { tone: 'gold', title: 'File Logging & Cache Controls' }, () => {
    const mvWriteFile = getCachedMV(ImGui, 'bv_writeFile', currentSettings.writeFile === true);
    if (
      uiToggle(ImGui, 'Write Log File##bv_wf', mvWriteFile, {
        tone: 'gold',
        desc: 'Appends buff & charge transitions to jmr-poe2/logs/buff_viewer.log with automatic retry on transient I/O errors.',
      })
    ) {
      saveSetting('writeFile', !!mvWriteFile.value);
      fileError = '';
      fileRetryAt = 0;
      fileRetryDelayMs = FILE_RETRY_BASE_MS;
    }
    if (fileError) {
      statusBadge(ImGui, 'LOG RETRYING', 'err');
      if (typeof ImGui.textWrapped === 'function') {
        const pushCol =
          typeof ImGui.pushStyleColor === 'function' &&
          typeof ImGui.popStyleColor === 'function' &&
          ImGui.Col?.Text !== undefined;
        if (pushCol) ImGui.pushStyleColor(ImGui.Col.Text, PALETTE.crimson);
        try {
          ImGui.textWrapped(escImGui(fileError));
        } finally {
          if (pushCol) ImGui.popStyleColor(1);
        }
      } else {
        ImGui.sameLine();
        ImGui.textColored(PALETTE.crimson, escImGui(fileError));
      }
    }
    const toolsAvailW =
      typeof ImGui.getContentRegionAvail === 'function' ? Number(ImGui.getContentRegionAvail()?.x || 480) : 480;
    keyBadge(ImGui, `HISTORY ${MAX_SEEN}`, 'muted');
    ImGui.sameLine();
    keyBadge(ImGui, `QUEUED ${pendingLines.length}`, 'info');
    if (toolsAvailW >= 380) ImGui.sameLine();
    if (
      uiConfirmButton(ImGui, 'Clear Seen Lists##bv_clr', {
        confirmLabel: 'Confirm Clear?',
        variant: 'danger',
        compact: true,
        tooltip: 'Clears both Seen on You and Seen on Monsters LRU caches.',
      })
    ) {
      seenOnPlayer.clear();
      seenOnMonsters.clear();
      _seenVersion++;
      _seenSortMemo.clear();
      _seenSortedTableMemo.clear();
      pushToast('Buff History Cleared', 'Cleared seen player & monster buff caches', 'info', 1.8);
    }
    uiHelpMarker(
      ImGui,
      'Use [+Watch] on any active or historical buff row to add its exact PoE2 ID directly into Command Center WeakAura HUD.',
      { sameLine: true }
    );
  });
}

function onDrawUI() {
  if (typeof Plugins !== 'undefined' && typeof Plugins.isUiVisible === 'function' && !Plugins.isUiVisible()) {
    return;
  }
  if (!POE2Cache.inLoadingTransition) {
    const rawPoe = typeof POE2Cache.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() : null;
    if (!rawPoe || isInGameMemorySafe(rawPoe)) {
      const areaInfo = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
      if (!areaInfo || areaInfo.isLoaded !== false) {
        const lp = typeof POE2Cache.getLocalPlayer === 'function' ? POE2Cache.getLocalPlayer() : null;
        if (lp) loadPlayerSettings(lp);
      }
    }
  }
  _lastUiDrawAt = Date.now();
  if (!isEmbeddedWindowMode()) {
    const vp = typeof ImGui.getMainViewport === 'function' ? ImGui.getMainViewport() : null;
    const workW =
      vp && vp.workSize && vp.workSize.x > 0 ? vp.workSize.x : vp && vp.size && vp.size.x > 0 ? vp.size.x : 1920;
    const workH =
      vp && vp.workSize && vp.workSize.y > 0 ? vp.workSize.y : vp && vp.size && vp.size.y > 0 ? vp.size.y : 1080;
    const bvWinSize = { x: Math.min(660, Math.max(360, workW - 24)), y: Math.min(600, Math.max(300, workH - 24)) };
    const bvWinPos = clampWindowToViewport(ImGui, { x: 140, y: 60 }, bvWinSize);
    setStandaloneWindowHints(ImGui, {
      size: bvWinSize,
      pos: bvWinPos,
      cond: ImGui.Cond?.FirstUseEver ?? 4,
    });
  }
  withTheme(ImGui, () => {
    withWindow(ImGui, 'Buff Viewer', null, ImGui.WindowFlags.None, () => {
      if (!isEmbeddedWindowMode()) {
        gradientHeaderBar(ImGui, 'Buff & Crossbow Ammo Viewer', {
          tone: 'gold',
          badge: POE2Cache.inLoadingTransition
            ? 'LOADING'
            : viewPlayer
              ? `${viewPlayer.buffs.length} BUFFS`
              : 'STANDBY',
          badgeTone: POE2Cache.inLoadingTransition ? 'warn' : viewPlayer ? 'ok' : 'muted',
          subtitle: `${seenOnPlayer.size} player / ${seenOnMonsters.size} monster seen`,
        });
        const docked =
          typeof Plugins !== 'undefined' && typeof Plugins.isDocked === 'function' && Plugins.isDocked(PLUGIN_NAME);
        if (dockButton(ImGui, docked ? 'Undock' : 'Dock', docked)) {
          try {
            if (docked) Plugins.undock(PLUGIN_NAME);
            else Plugins.dock(PLUGIN_NAME);
          } catch (_) {}
        }
        ImGui.sameLine();
      }
      if (
        uiButton(ImGui, 'Copy Active Buffs##bv_copy_all', {
          variant: 'secondary',
          tone: 'gold',
          compact: true,
          tooltip: 'Copy comma-separated internal buff IDs currently active on your character.',
        })
      ) {
        const names = (viewPlayer?.buffs || []).map((x) => x.id).join(', ');
        copyToClipboardSafe(names);
        pushToast(
          'Copied Active Buffs',
          names ? `${viewPlayer ? viewPlayer.buffs.length : 0} buff IDs copied` : 'No active buffs',
          'gold',
          2.0
        );
      }
      ImGui.spacing();

      _bvTab = String(segmentedTabs(ImGui, 'bv_tabs', BV_TABS, _bvTab, { tone: 'gold' }));
      ImGui.spacing();

      let queryLow = '';
      if (_bvTab !== 'log') {
        const sr = uiSearchBox(
          ImGui,
          '##bv_filter',
          _bvSearch,
          'Filter buff display names, IDs, categories, or sources...'
        );
        _bvSearch = String(sr?.value ?? '');
        queryLow = _bvSearch.trim().toLowerCase();
        ImGui.spacing();
      }

      const now = Date.now();
      if (_bvTab === 'you') {
        drawYouTab(queryLow);
      } else if (_bvTab === 'seen') {
        withCard(ImGui, 'bv_seen_p_card', { tone: 'gold', title: `Seen on You (${seenOnPlayer.size})` }, () => {
          drawSeenTable(seenOnPlayer, 'sp', now, queryLow);
        });
        ImGui.spacing();
        withCard(ImGui, 'bv_seen_m_card', { tone: 'amber', title: `Seen on Monsters (${seenOnMonsters.size})` }, () => {
          drawSeenTable(seenOnMonsters, 'sm', now, queryLow);
        });
      } else if (_bvTab === 'monsters') {
        drawMonstersTab(queryLow);
      } else {
        drawLogToolsTab();
      }
    });
  });
}

export const buffViewerPlugin = {
  onEnable() {
    resetAreaState();
    lastAreaChange = -1;
    fileHeaderWritten = false;
    fileError = '';
    fileRetryAt = 0;
    fileRetryDelayMs = FILE_RETRY_BASE_MS;
    if (!_areaSub && typeof POE2Cache.onAreaChange === 'function') {
      _areaSub = POE2Cache.onAreaChange(() => {
        if (lastAreaChange !== -1) logLine('--- area change ---');
        lastAreaChange = POE2Cache.getAreaChangeCount();
        resetAreaState();
        lastMonsterAt = 0;
      });
    }
  },
  onDisable() {
    if (typeof _areaSub === 'function') {
      try {
        _areaSub();
      } catch (_) {}
    } else if (_areaSub && typeof _areaSub.dispose === 'function') {
      try {
        _areaSub.dispose();
      } catch (_) {}
    }
    _areaSub = null;
    _seenSortMemo.clear();
    _seenSortedTableMemo.clear();
    resetAreaState();
    viewPlayer = null;
    currentPlayerName = null;
    _waWatchedCacheAt = 0;
    _waWatchedRev = -1;
    fileRetryAt = 0;
    lastFlushAt = -Infinity;
    flushFile(Date.now());
  },
  onTick() {
    update();
  },
  onDrawUI,
  _internal: {
    track,
    indexBuffs,
    sameBuffSnapshot,
    computeEntityDist,
    toggleWatchWeakAuraBuff,
    isBuffWatched,
    flushFile,
    getState: () => ({
      viewPlayer,
      viewMonsters,
      sourceNames: new Map(sourceNames),
      seenOnPlayer: new Map(seenOnPlayer),
      seenOnMonsters: new Map(seenOnMonsters),
      pendingLines: pendingLines.slice(),
      fileError,
      currentSettings: { ...currentSettings },
    }),
    setSettingForTest: (k, v) => {
      currentSettings[k] = v;
    },
  },
};
