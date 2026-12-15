import { fullPresetPatch } from './core/preset_keys.js';
import { POE2Cache, isPassiveBoneWallEntity, isEncounterDaemonEntity } from './poe2_cache.js';
import { MB } from './movement_broker.js';
import { sendSmoothMoveDir, stopMovement } from './movement.js';
import { steerAroundLocalObstacles } from './core/pathfinder.js';
import { Settings } from './Settings.js';
import { hasCursorItem } from './inventory.js';
import { isInGameMemorySafe } from './core/offsets.js';
import {
  isEmbeddedWindowMode,
  hasSuiteModule,
  isSuiteModuleEnabled,
  onSessionReset,
  claimSuiteAction,
  SUITE_ACTION_BANDS,
} from './core/unified_menu_host.js';
import { buildInteractPacket, sendPacketSafe, isValidServerEntityId } from './core/packets.js';
import { isNonMapArea } from './generated/world_areas_db.js';
import {
  isInSekhemaTrial,
  getHonourState,
  readSekhemaResources,
  parseVaultChest,
  isSekhemaVaultChest,
  vaultChestPriority,
  isSekhemaShrineUnsafe,
  isSekhemaLever,
} from './core/sekhema_guard.js';
import {
  PALETTE,
  escImGui,
  getCachedMV,
  getEffectiveAvailWidth,
  withTheme,
  withWindow,
  setStandaloneWindowHints,
  withChild,
  withTable,
  statusBadge,
  dockButton,
  uiButton,
  uiConfirmButton,
  uiToggle,
  uiSliderInt,
  uiSearchBox,
  uiTextInput,
  uiKpiStrip,
  uiPresetStrip,
  uiSortableTableHeader,
  uiHelpMarker,
  uiWrappedText,
  uiEmptyState,
  segmentedTabs,
  gradientDivider,
  gradientHeaderBar,
  withCard,
  infoCard,
  pushToast,
} from './core/imgui_theme.js';

const _RX_H0 = /barricade|blockage|destructible|door/i;
const _RX_H1 = /essencemonolith|essencecrystal/i;
const _RX_H2 = /runerock|runed monolith|stonecircle/i;
const _RX_H3 = /gold[\s_-]*chest|\bgold\b.*cache/i;
const _RX_H4 = /silver[\s_-]*chest|\bsilver\b.*cache/i;
const _RX_H5 = /bronze[\s_-]*chest|\bbronze\b.*cache/i;
const _RX_H6 = /marakethsanctum|sanctum.*vault/i;
const _RX_H7 = /StrongBox/i;
const _RX_H8 = /abysschest/i;

const PLUGIN_NAME = 'opener';
const CLOSE_RANGE_LOF_EXEMPT_U = 12;
const VISIBILITY_CACHE_MAX = 512;
const SEK_TELEMETRY_TTL_MS = 200;

const NON_INTERACTABLE_TYPES = new Set(['Monster', 'Item', 'WorldItem', 'Player', 'NPC']);
const DOOR_NAME_RX = /(?:^|[/\\_\s-])door(?:$|[/\\_\s-]|s\b|\d)/i;
const INTERACTIVE_ACTIVATOR_RX =
  /prisonlever|torturelever|prisonbossdoorlever|prisonerbossarenaballistabutton|djinnpedestal|ritualwendigoarenaentrancebutton|ravagedcampglyph|goddessofjusticeprisonglyph|waterwayslever|sanctumgenericlever/i;
const LEAGUE_CHEST_RX = /\/Chests\/(?:Abyss|Expedition|Breach|Incursion|Delirium|Ritual|League)/i;

const VISIBILITY_MODE = Object.freeze({
  OFF: 0,
  LINE_OF_FIRE: 1,
  LINE_OF_SIGHT: 2,
});

const DEFAULT_SETTINGS = Object.freeze({
  enabled: false,
  maxDistance: 80,
  openCooldownMs: 300,
  visibilityMode: VISIBILITY_MODE.LINE_OF_FIRE,
  openStrongboxes: false,
  openLeagueChests: true,
  openNormalChests: true,
  openMagicRareChestsOnly: false,
  openEssences: true,
  openShrines: true,
  openDoors: true,
  openPrecursorRelay: true,
  allowSekhemaVaultChests: false,
  allowUnreadSekhemaKeys: false,
  minSekhemaVaultPriority: 500,
  excludeChestNames: "Royal Trove, Atziri's Vault",
  showLastOpened: true,
});

const OPENER_PRESETS = [
  {
    id: 'fast_mapper',
    label: 'Fast Mapper',
    tone: 'cyan',
    icon: 'shrine',
    desc: 'Shrines, Essences, Doors & Precursor Relays only (skips normal chests & strongboxes for max map speed).',
    patch: {
      maxDistance: 75,
      openCooldownMs: 250,
      visibilityMode: VISIBILITY_MODE.LINE_OF_FIRE,
      openNormalChests: false,
      openStrongboxes: false,
      openShrines: true,
      openEssences: true,
      openDoors: true,
      openPrecursorRelay: true,
      allowSekhemaVaultChests: false,
    },
  },
  {
    id: 'full_loot',
    label: 'Full Loot',
    tone: 'gold',
    icon: 'chest',
    desc: 'Opens Chests, Strongboxes (when unguarded), Shrines, Essences, Doors & Relays within 95u.',
    patch: {
      maxDistance: 95,
      openCooldownMs: 300,
      visibilityMode: VISIBILITY_MODE.LINE_OF_FIRE,
      openNormalChests: true,
      openStrongboxes: true,
      openShrines: true,
      openEssences: true,
      openDoors: true,
      openPrecursorRelay: true,
      allowSekhemaVaultChests: false,
    },
  },
  {
    id: 'sekhema_safe',
    label: 'Sekhema Safe',
    tone: 'emerald',
    icon: 'sekhema',
    desc: 'Walkable LoS + Shrines/Doors + Budgeted Sekhema Vault Chests (fail-closed key check > 0, skips normal chests).',
    patch: {
      maxDistance: 65,
      openCooldownMs: 350,
      visibilityMode: VISIBILITY_MODE.LINE_OF_SIGHT,
      openNormalChests: false,
      openStrongboxes: false,
      openShrines: true,
      openEssences: false,
      openDoors: true,
      openPrecursorRelay: false,
      allowSekhemaVaultChests: true,
      allowUnreadSekhemaKeys: false,
      minSekhemaVaultPriority: 550,
    },
  },
];

let currentSettings = { ...DEFAULT_SETTINGS };
let currentPlayerName = null;
let activeTabIdx = 0;
let logSearchQuery = '';
let _unsubAreaChange = null;

let _cachedExcludeRaw = null;
let _cachedExcludeList = [];

let _sekHonourCacheAt = 0;
let _sekResCacheAt = 0;
let _sekCacheHonour = null;
let _sekCacheRes = null;

let _activeTargetId = 0;
let _activeTargetType = '';
let _activeClaimUntil = 0;

const openedHistory = [];
const skipHistory = [];
const logSortState = { colIdx: 3, colId: 'age', asc: true };

function pushOpenedHistory(entry) {
  openedHistory.unshift(entry);
  if (openedHistory.length > 35) openedHistory.length = 35;
}

function pushSkipHistory(type, entity, reason) {
  const nm = ((entity && (entity.renderName || entity.name)) || type || 'target').split('/').pop();
  skipHistory.unshift({ time: Date.now(), type, name: nm, reason });
  if (skipHistory.length > 20) skipHistory.length = 20;
}

let lastOpenTime = 0;
let lastOpenedChestName = '';
let lastOpenedChestId = 0;
let lastOpenedChestDistance = 0;
const visibilityCache = new Map();
const VISIBILITY_CACHE_TTL = 500;
const doorSkipUntil = new Map();

const openBlacklist = new Map();
const OPEN_RETRY_DELAY_MS = 2500;
const OPEN_MAX_ATTEMPTS = 3;
const OPEN_BAN_MS = 600000;
const ESSENCE_RETRY_DELAY_MS = 450;
const ESSENCE_MAX_ATTEMPTS = 5;
const RUNEROCK_MAX_ATTEMPTS = 3;
const ESSENCE_CLAIM_MS = 200;
const ESSENCE_FAST_RANGE = 40;
const ESSENCE_RETRY_FAST_MS = 450;
const ESSENCE_CLAIM_FAST_MS = 150;
const OPEN_LAND_CHECK_MS = 600;
const OPEN_FREE_RETRIES = 2;
const OPEN_FAIR_RANGE = 30;
const OPEN_UNFAIR_HOLD_ON = true;
const PENDING_OPEN_TIMEOUT_MS = 4500;
const BROAD_SCAN_CAP = 128;
const PENDING_OPEN_ABSENT_DROP_TICKS = 2;
const RECONCILE_MIN_INTERVAL_MS = 100;
let _lastReconcileAt = 0;
const EMPTY_SITE_VISIT_LIMIT = 2;
const EMPTY_SITE_COOLDOWN_MS = 45000;
const PLAIN_CHEST_COMBAT_SKIP_RANGE = 35;
const PLAIN_CHEST_DETOUR_MAX = 22;

const pendingOpens = new Map();
const emptyChestSites = new Map();
const emptySiteDropChecks = [];

const SHRINE_COLLECT_VERIFY_ON = true;
const SHRINE_VERIFY_MS = 3000;
const SHRINE_VERIFY_GONE_MS = 8000;
const SHRINE_VERIFY_SCAN_R = 120;
const shrineVerify = new Map();
let _shrineVerifyScanAt = 0;

const OPENER_ABYSS_RANGE_ON = true;
const ABYSS_CHEST_SEND_RANGE = 70;
let lastBlacklistPrune = 0;

let lastScanTime = 0;
let cachedScanTargets = [];
let openedSessionCount = 0;

let _strongboxRetreatUntil = 0;
const STRONGBOX_RETREAT_MS = 380;

function releaseOpenerLocks(haltMotion = false) {
  const heldMove =
    haltMotion &&
    (_strongboxRetreatUntil > 0 ||
      (POE2Cache._movementLockSource === PLUGIN_NAME &&
        (typeof POE2Cache.isMovementLocked !== 'function' || POE2Cache.isMovementLocked())));
  if (heldMove) {
    try {
      stopMovement();
    } catch (_) {}
  }
  if (haltMotion) {
    _strongboxRetreatUntil = 0;
  }
  _activeTargetId = 0;
  _activeTargetType = '';
  _activeClaimUntil = 0;
  POE2Cache.releaseInteraction(PLUGIN_NAME);
  if (typeof POE2Cache.releaseMovementLock === 'function') {
    POE2Cache.releaseMovementLock(PLUGIN_NAME);
  } else if (POE2Cache._movementLockSource === PLUGIN_NAME) {
    POE2Cache.clearAllMovementLocks();
  }
}

function handleAreaChange() {
  openBlacklist.clear();
  doorSkipUntil.clear();
  visibilityCache.clear();
  shrineVerify.clear();
  pendingOpens.clear();
  _lastReconcileAt = 0;
  emptyChestSites.clear();
  emptySiteDropChecks.length = 0;
  if (cachedScanTargets.length !== 0) cachedScanTargets = [];
  lastOpenTime = 0;
  lastScanTime = 0;
  _sekHonourCacheAt = 0;
  _sekResCacheAt = 0;
  _sekCacheHonour = null;
  _sekCacheRes = null;
  releaseOpenerLocks(true);
}

onSessionReset(() => {
  handleAreaChange();
  currentPlayerName = null;
  openedSessionCount = 0;
  openedHistory.length = 0;
  skipHistory.length = 0;
  lastOpenedChestName = '';
  lastOpenedChestId = 0;
  lastOpenedChestDistance = 0;
});

function ensureAreaChangeSubscription() {
  if (!_unsubAreaChange && typeof POE2Cache.onAreaChange === 'function') {
    _unsubAreaChange = POE2Cache.onAreaChange(handleAreaChange);
  }
}

function teardownAreaChangeSubscription() {
  if (typeof _unsubAreaChange === 'function') {
    _unsubAreaChange();
  }
  _unsubAreaChange = null;
}

function isForeignMovementLocked(caller) {
  try {
    if (typeof POE2Cache.isMovementLocked !== 'function') return false;
    return !!POE2Cache.isMovementLocked(caller);
  } catch (_) {
    return false;
  }
}

let _essenceSkipLogAt = 0;
function logEssenceSkip(entity, reason) {
  const now = Date.now();
  if (now - _essenceSkipLogAt < 5000) return;
  _essenceSkipLogAt = now;
  const nm = ((entity && (entity.renderName || entity.name)) || 'essence').split('/').pop();
  pushSkipHistory('Essence', entity, reason);
  console.log(`[Opener] essence skip (${nm}): ${reason}`);
}

let _chestSkipLogAt = 0;
function logChestSkip(entity, reason, kind = 'Chest') {
  const now = Date.now();
  if (now - _chestSkipLogAt < 5000) return;
  _chestSkipLogAt = now;
  const nm = ((entity && (entity.renderName || entity.name)) || 'chest').split('/').pop();
  pushSkipHistory(kind, entity, reason);
  console.log(`[Opener] ${kind.toLowerCase()} skip (${nm}): ${reason}`);
}

function isOpenerWorldSafe() {
  if (POE2Cache.inLoadingTransition) return false;
  const api = POE2Cache.getRawPOE2();
  if (api && !isInGameMemorySafe(api)) return false;
  const areaInfo = POE2Cache.getAreaInfo();
  if (areaInfo && areaInfo.isLoaded === false) return false;
  return true;
}

function loadPlayerSettings() {
  if (!isOpenerWorldSafe()) return false;
  const player = POE2Cache.getLocalPlayer();
  const pName = Settings.getValidPlayerName(player);
  if (!pName) return false;

  if (currentPlayerName !== pName) {
    currentPlayerName = pName;
    const saved = Settings.get(PLUGIN_NAME, DEFAULT_SETTINGS);
    currentSettings = {
      ...DEFAULT_SETTINGS,
      ...(saved && typeof saved === 'object' ? saved : {}),
    };
    _cachedExcludeRaw = null;
    return true;
  }
  return false;
}

function saveSetting(key, value) {
  currentSettings[key] = value;
  if (key === 'excludeChestNames') {
    _cachedExcludeRaw = null;
  }
  if (key === 'visibilityMode') {
    visibilityCache.clear();
  }
  Settings.set(PLUGIN_NAME, key, value);
}

function applyOpenerPreset(presetId) {
  const found = OPENER_PRESETS.find((p) => p.id === presetId);
  if (!found) return false;
  const patch = fullPresetPatch(OPENER_PRESETS, found.patch, DEFAULT_SETTINGS);
  currentSettings = { ...currentSettings, ...patch };
  visibilityCache.clear();
  if (typeof Settings.setMultiple === 'function') {
    Settings.setMultiple(PLUGIN_NAME, currentSettings);
  } else {
    const keys = Object.keys(patch);
    for (let i = 0; i < keys.length; i++) {
      Settings.set(PLUGIN_NAME, keys[i], patch[keys[i]]);
    }
  }
  pushToast('Auto Opener', `Applied preset: ${found.label}`, found.tone || 'gold', 2.2);
  return true;
}

function detectActivePresetId() {
  for (let i = 0; i < OPENER_PRESETS.length; i++) {
    const p = OPENER_PRESETS[i];
    const keys = Object.keys(p.patch);
    let allMatch = true;
    for (let k = 0; k < keys.length; k++) {
      const key = keys[k];
      if (currentSettings[key] !== p.patch[key]) {
        allMatch = false;
        break;
      }
    }
    if (allMatch) return p.id;
  }
  return '';
}

function getParsedExcludeList() {
  const raw = String(currentSettings.excludeChestNames || '');
  if (raw !== _cachedExcludeRaw) {
    _cachedExcludeRaw = raw;
    _cachedExcludeList = raw
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s.length > 0);
  }
  return _cachedExcludeList;
}

function isExcludedByName(entity) {
  if (!entity) return false;
  const excludes = getParsedExcludeList();
  if (excludes.length === 0) return false;
  const renderName = String(entity.renderName || '').toLowerCase();
  if (!renderName) return false;
  for (let i = 0; i < excludes.length; i++) {
    if (renderName.includes(excludes[i])) return true;
  }
  return false;
}

function isNonInteractableActor(entity) {
  if (!entity) return true;
  if (entity.isLocalPlayer) return true;
  if (entity.isHostile === true || entity.reaction === 2) return true;
  const eType = String(entity.entityType || '');
  if (NON_INTERACTABLE_TYPES.has(eType)) return true;
  return false;
}

function getEntityMetaPath(entity) {
  if (!entity) return '';
  const base = String(entity.baseEntityPath || entity.path || '');
  const name = String(entity.name || '');
  if (base && name && base !== name) return `${base} ${name}`;
  return base || name;
}

function isLocalPlayerDead(pl) {
  if (!pl) return true;
  if (pl.isAlive === false || pl.isDead === true) return true;
  if (Number.isFinite(pl.healthMax) && pl.healthMax > 0 && Number.isFinite(pl.healthCurrent) && pl.healthCurrent <= 0) {
    return true;
  }
  return false;
}

export function isDestructibleBarricade(entity) {
  if (!entity || typeof entity !== 'object') return false;
  const maxHp = Number(entity.healthMax) || 0;
  if (maxHp <= 0 || entity.isAlive === false || entity.isDead === true) return false;
  if (Number.isFinite(entity.healthCurrent) && entity.healthCurrent <= 0) return false;
  const hay = `${getEntityMetaPath(entity)} ${String(entity.renderName || '')}`;
  return _RX_H0.test(hay);
}

export function isDoorEntity(entity) {
  if (isNonInteractableActor(entity)) return false;
  if (isDestructibleBarricade(entity)) return false;
  const name = getEntityMetaPath(entity).toLowerCase();
  const renderName = String(entity.renderName || '').toLowerCase();
  if (name.includes('/items/') || name.includes('\\items\\') || name.includes('/monsters/')) return false;
  return DOOR_NAME_RX.test(name) || DOOR_NAME_RX.test(renderName);
}

function getDoorKey(entity) {
  if (!entity) return '';
  if (entity.id && entity.id !== 0) return `id:${entity.id}`;
  const gx = Number.isFinite(entity.gridX) ? Math.floor(entity.gridX) : 0;
  const gy = Number.isFinite(entity.gridY) ? Math.floor(entity.gridY) : 0;
  const nm = String(entity.name || entity.baseEntityPath || entity.path || entity.renderName || '').toLowerCase();
  return `sig:${nm}:${gx}:${gy}`;
}

function shouldSkipDoor(entity, now) {
  const key = getDoorKey(entity);
  if (!key) return false;
  return (doorSkipUntil.get(key) || 0) > now;
}

function markSkipDoor(entity, now, ttlMs = 7000) {
  const key = getDoorKey(entity);
  if (!key) return;
  doorSkipUntil.set(key, now + Math.max(500, Math.floor(ttlMs)));
}

function isLikelyAlreadyOpenDoor(entity) {
  if (!entity) return false;
  const name = getEntityMetaPath(entity).toLowerCase();
  const renderName = `${entity.renderName || ''}`.toLowerCase();
  const anim = `${entity.animationName || ''}`.toLowerCase();
  if (name.includes('transition') || renderName.includes('transition') || name.includes('areatransition')) return true;
  if (anim.includes('opened') || anim.includes('open_idle') || anim === 'open') return true;
  if (anim.includes('open') && !anim.includes('close')) return true;
  return false;
}

function getOpenKey(entity) {
  if (!entity) return '';
  if (typeof entity === 'number') return `id:${entity}`;
  const gx = Number.isFinite(entity.gridX) ? Math.floor(entity.gridX) : null;
  const gy = Number.isFinite(entity.gridY) ? Math.floor(entity.gridY) : null;
  const nm = String(entity.name || entity.baseEntityPath || entity.path || entity.renderName || '').toLowerCase();
  if (gx !== null && gy !== null && nm) return `o:${nm}:${gx}:${gy}`;
  if (entity.id) return `id:${entity.id}`;
  return '';
}

function shouldSkipOpenTarget(entity, now, banOnly) {
  const key = getOpenKey(entity);
  if (!key) return false;
  const rec = openBlacklist.get(key);
  if (!rec) return false;
  if (rec.banned) return rec.until > now;
  if (banOnly) return false;

  let gap;
  if (rec.t === 'Essence') {
    let ed = Infinity;
    const pl = POE2Cache.getLocalPlayer();
    if (
      pl &&
      Number.isFinite(pl.gridX) &&
      Number.isFinite(pl.gridY) &&
      Number.isFinite(entity.gridX) &&
      Number.isFinite(entity.gridY)
    ) {
      ed = Math.hypot(entity.gridX - pl.gridX, entity.gridY - pl.gridY);
    }
    gap = ed <= ESSENCE_FAST_RANGE ? ESSENCE_RETRY_FAST_MS : ESSENCE_RETRY_DELAY_MS;
  } else {
    gap =
      (rec.attempts || 0) === 0 && (rec.freeRetries || 0) < OPEN_FREE_RETRIES
        ? OPEN_LAND_CHECK_MS
        : OPEN_RETRY_DELAY_MS;
  }
  return now - rec.lastAttemptTime < gap;
}

let _sbGuardAt = 0;
let _sbGuardVal = false;
let _sbGuardKey = '';
const STRONGBOX_DAEMON_RX = /daemon|hidden_monster|cursezone|skittermine|bosscannon/i;

export function strongboxGuardsNear(entity) {
  const now = Date.now();
  const key = getOpenKey(entity);
  if (key === _sbGuardKey && now - _sbGuardAt < 500) return _sbGuardVal;
  _sbGuardKey = key;
  _sbGuardAt = now;
  _sbGuardVal = false;
  try {
    const mobs =
      typeof POE2Cache.getHostileMonsters === 'function'
        ? POE2Cache.getHostileMonsters(160) || []
        : POE2Cache.getEntities({ monstersOnly: true, aliveOnly: true, lightweight: true, maxDistance: 160 }) || [];
    for (let i = 0; i < mobs.length; i++) {
      const m = mobs[i];
      if (
        !m ||
        m.isLocalPlayer === true ||
        m.reaction === 1 ||
        (m.isHostile !== true && m.reaction !== 2) ||
        m.isAlive === false ||
        m.isDead === true ||
        m.isTargetable === false ||
        m.entityType === 'MonsterFriendly' ||
        m.entitySubtype === 'MonsterFriendly' ||
        isPassiveBoneWallEntity(m) ||
        isEncounterDaemonEntity(m)
      ) {
        continue;
      }
      if (Number.isFinite(m.healthMax) && m.healthMax > 0 && Number.isFinite(m.healthCurrent) && m.healthCurrent <= 0) {
        continue;
      }
      if (
        m.cannotBeDamaged === true ||
        m.cannotBeDamagedByNonPlayer === true ||
        m.isHiddenMonster === true ||
        m.isFriendly === true ||
        m.isAllied === true ||
        m.isMine === true
      )
        continue;
      const hay = `${m.baseEntityPath || m.path || m.name || ''}`;
      if (hay && STRONGBOX_DAEMON_RX.test(hay)) continue;
      if (!Number.isFinite(m.gridX) || !Number.isFinite(m.gridY)) continue;
      if (Math.hypot(m.gridX - entity.gridX, m.gridY - entity.gridY) < 60) {
        _sbGuardVal = true;
        break;
      }
    }
  } catch (_) {}
  return _sbGuardVal;
}

function markOpenAttempt(entity, now, type, fairWindow) {
  const key = getOpenKey(entity);
  if (!key) return false;
  let rec = openBlacklist.get(key);
  if (!rec) {
    rec = { attempts: 0, lastAttemptTime: 0, banned: false, until: 0, freeRetries: 0, entityId: entity.id || 0 };
    openBlacklist.set(key, rec);
  }
  if (type) rec.t = type;
  if (entity.id) rec.entityId = entity.id;
  rec.lastAttemptTime = now;

  if (!fairWindow && (rec.freeRetries || 0) < OPEN_FREE_RETRIES) {
    rec.freeRetries = (rec.freeRetries || 0) + 1;
    return false;
  }
  rec.attempts++;
  const cap = isRuneRockEntity(entity)
    ? RUNEROCK_MAX_ATTEMPTS
    : rec.t === 'Essence'
      ? ESSENCE_MAX_ATTEMPTS
      : OPEN_MAX_ATTEMPTS;
  if (!rec.banned && rec.attempts >= cap) {
    rec.banned = true;
    rec.until = now + OPEN_BAN_MS;
    return true;
  }
  return false;
}

function pruneVisibilityCache(now) {
  if (visibilityCache.size < VISIBILITY_CACHE_MAX) return;
  for (const [key, entry] of visibilityCache) {
    if (now - entry.timestamp >= VISIBILITY_CACHE_TTL) visibilityCache.delete(key);
  }
  if (visibilityCache.size >= VISIBILITY_CACHE_MAX) visibilityCache.clear();
}

function pruneOpenBlacklist(now) {
  for (const [key, rec] of openBlacklist) {
    if (rec.banned) {
      if (rec.until <= now) openBlacklist.delete(key);
    } else if (now - rec.lastAttemptTime > 60000) {
      openBlacklist.delete(key);
    }
  }
  for (const [key, v] of shrineVerify) {
    if (now - v.at > 30000) shrineVerify.delete(key);
  }
  for (const [key, until] of doorSkipUntil) {
    if (until <= now) doorSkipUntil.delete(key);
  }
  pruneVisibilityCache(now);
}

function runShrineCollectVerify(now) {
  if (!SHRINE_COLLECT_VERIFY_ON || shrineVerify.size === 0) return;
  if (now - _shrineVerifyScanAt < 500) return;
  let anyDue = false;
  for (const v of shrineVerify.values()) {
    if (now - v.at >= SHRINE_VERIFY_MS) {
      anyDue = true;
      break;
    }
  }
  if (!anyDue) return;
  _shrineVerifyScanAt = now;

  const ents =
    POE2Cache.getEntities({
      type: 'Shrine',
      lightweight: true,
      includeTileEntities: true,
      maxDistance: SHRINE_VERIFY_SCAN_R,
    }) || [];
  let px = null;
  let py = null;
  const pl = POE2Cache.getLocalPlayer();
  if (pl && Number.isFinite(pl.gridX) && Number.isFinite(pl.gridY)) {
    px = pl.gridX;
    py = pl.gridY;
  }

  for (const [key, v] of shrineVerify) {
    if (now - v.at < SHRINE_VERIFY_MS) continue;
    let state = 'gone';
    for (let i = 0; i < ents.length; i++) {
      const e = ents[i];
      if (!isShrineEntity(e)) continue;
      if (!Number.isFinite(e.gridX) || !Number.isFinite(e.gridY)) continue;
      if (getOpenKey(e) !== key && Math.hypot(e.gridX - v.x, e.gridY - v.y) > 15) continue;
      state = e.isTargetable === true ? 'targetable' : 'untargetable';
      break;
    }
    if (state === 'untargetable') {
      shrineVerify.delete(key);
      continue;
    }
    if (state === 'gone') {
      if (now - v.at > SHRINE_VERIFY_GONE_MS) shrineVerify.delete(key);
      continue;
    }
    const rec = openBlacklist.get(key);
    if (rec && rec.banned && rec.until > now) {
      shrineVerify.delete(key);
      continue;
    }
    if (rec) rec.lastAttemptTime = 0;
    const d = px !== null ? Math.round(Math.hypot(v.x - px, v.y - py)) : '?';
    console.log(`[Opener] shrine NOT collected (${d}u) -> cleared cooldown, re-approaching`);
    shrineVerify.delete(key);
  }
}

function clearOpenBansNear(x, y, r, nameRe) {
  if (!OPENER_ABYSS_RANGE_ON) return 0;
  let n = 0;
  for (const key of openBlacklist.keys()) {
    if (!key.startsWith('o:')) continue;
    const parts = key.split(':');
    if (parts.length < 4) continue;
    const gx = Number(parts[parts.length - 2]);
    const gy = Number(parts[parts.length - 1]);
    if (!Number.isFinite(gx) || !Number.isFinite(gy)) continue;
    if (Math.hypot(gx - x, gy - y) > r) continue;
    if (nameRe && !nameRe.test(parts.slice(1, parts.length - 2).join(':'))) continue;
    openBlacklist.delete(key);
    n++;
  }
  if (n) console.log(`[Opener] cleared ${n} open-ban(s) near (${Math.round(x)},${Math.round(y)}) r=${r}`);
  return n;
}

function serializeOpenBlacklist() {
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const out = [];
  for (const [key, rec] of openBlacklist) {
    if (typeof key !== 'string' || !key || !rec) continue;
    out.push([
      key,
      {
        attempts: num(rec.attempts),
        lastAttemptTime: num(rec.lastAttemptTime),
        banned: !!rec.banned,
        until: num(rec.until),
        freeRetries: num(rec.freeRetries),
        t: rec.t,
        entityId: num(rec.entityId),
      },
    ]);
  }
  return out;
}

function restoreOpenBlacklist(arr) {
  if (!Array.isArray(arr)) return 0;
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  let n = 0;
  for (let i = 0; i < arr.length; i++) {
    const pair = arr[i];
    if (!Array.isArray(pair) || pair.length < 2) continue;
    const key = pair[0];
    const rec = pair[1];
    if (typeof key !== 'string' || !key || !rec || typeof rec !== 'object') continue;
    const cur = openBlacklist.get(key);
    if (cur && num(cur.lastAttemptTime) >= num(rec.lastAttemptTime)) continue;
    openBlacklist.set(key, {
      attempts: num(rec.attempts),
      lastAttemptTime: num(rec.lastAttemptTime),
      banned: !!rec.banned,
      until: num(rec.until),
      freeRetries: num(rec.freeRetries),
      t: rec.t,
      entityId: num(rec.entityId),
    });
    n++;
  }
  return n;
}

function isOpenTargetHardBanned(entityOrId) {
  if (entityOrId == null) return false;
  const now = Date.now();
  if (typeof entityOrId === 'number') {
    const idRec = openBlacklist.get(`id:${entityOrId}`);
    if (idRec && idRec.banned && idRec.until > now) return true;
    for (const rec of openBlacklist.values()) {
      if (rec && rec.banned && rec.until > now && rec.entityId === entityOrId) return true;
    }
    return false;
  }
  const key = getOpenKey(entityOrId);
  if (!key) return false;
  const rec = openBlacklist.get(key);
  return !!(rec && rec.banned && rec.until > now);
}

function isWarpOrPortalEntity(entity) {
  const name = getEntityMetaPath(entity).toLowerCase();
  const renderName = String(entity?.renderName || '').toLowerCase();
  if (!name && !renderName) return false;
  if (name.includes('multiplexportal') || renderName.includes('multiplexportal')) return true;
  if (name.includes('portal') || renderName.includes('portal')) return true;
  return false;
}

function isShrineEntity(entity) {
  if (isNonInteractableActor(entity)) return false;
  const name = getEntityMetaPath(entity).toLowerCase();
  const renderName = String(entity?.renderName || '').toLowerCase();
  if (!name && !renderName) return false;
  if (isWarpOrPortalEntity(entity)) return false;
  if (
    name.includes('/effects/') ||
    name.includes('\\effects\\') ||
    name.includes('/items/') ||
    name.includes('/monsters/')
  ) {
    return false;
  }
  if (name.includes('shrine') || renderName.includes('shrine')) return true;
  if ((name.includes('/shrines/') || name.includes('\\shrines\\')) && !name.includes('waypoint')) return true;
  return false;
}

export function isInteractiveLeverOrActivator(entity) {
  if (isNonInteractableActor(entity) || isWarpOrPortalEntity(entity)) return false;
  const name = getEntityMetaPath(entity).toLowerCase();
  const renderName = String(entity?.renderName || '').toLowerCase();
  if (!name && !renderName) return false;
  if (name.includes('/items/') || name.includes('/monsters/') || name.includes('/effects/')) return false;
  return INTERACTIVE_ACTIVATOR_RX.test(name) || INTERACTIVE_ACTIVATOR_RX.test(renderName);
}

function isSpecialInteractableEntity(entity) {
  if (isNonInteractableActor(entity)) return false;
  if (isInteractiveLeverOrActivator(entity)) return true;
  const name = getEntityMetaPath(entity).toLowerCase();
  const renderName = String(entity?.renderName || '').toLowerCase();
  if (!name && !renderName) return false;
  if (name.includes('/items/') || name.includes('/monsters/')) return false;
  if (renderName.includes('hengestone')) return true;
  if (name.includes('/miscellaneousobjects/monolith') || name.includes('\\miscellaneousobjects\\monolith')) {
    return false;
  }
  if (
    (name.includes('/endgame/anomalyobject') || name.includes('\\endgame\\anomalyobject')) &&
    !name.includes('effect')
  ) {
    return true;
  }
  if (
    currentSettings.openPrecursorRelay &&
    (renderName.includes('precursor relay') || name.includes('atlaspointdoodad'))
  ) {
    return true;
  }
  return false;
}

const NON_ESSENCE_MONOLITH_RX = /runestation|runeshape|runed\s*monolith|burning\s*monolith|stonecircle|atlasmonolith/i;

export function isEssenceEntity(entity) {
  if (isNonInteractableActor(entity)) return false;
  const name = String(entity?.name || '').toLowerCase();
  const basePath = String(entity?.baseEntityPath || entity?.path || '').toLowerCase();
  const renderName = String(entity?.renderName || '').toLowerCase();
  if (!name && !basePath && !renderName) return false;
  const combined = `${basePath} ${name} ${renderName}`;
  if (combined.includes('/items/') || combined.includes('/monsters/')) return false;
  if (NON_ESSENCE_MONOLITH_RX.test(combined)) return false;
  return (
    name.includes('/miscellaneousobjects/monolith') ||
    name.includes('\\miscellaneousobjects\\monolith') ||
    basePath.includes('/miscellaneousobjects/monolith') ||
    _RX_H1.test(combined) ||
    renderName.includes('monolith')
  );
}

function isRuneRockEntity(entity) {
  const nm = `${getEntityMetaPath(entity)} ${String(entity?.renderName || '')}`;
  return _RX_H2.test(nm);
}

export function snapToWalkableTowardPlayer(px, py, tx, ty) {
  if (typeof POE2Cache.snapToWalkableTowardPlayer === 'function') {
    return POE2Cache.snapToWalkableTowardPlayer(px, py, tx, ty, 3);
  }
  const api = POE2Cache.getRawPOE2();
  if (!api || typeof api.isWalkable !== 'function') {
    return { x: tx, y: ty };
  }
  if (api.isWalkable(tx, ty)) {
    return { x: tx, y: ty };
  }
  for (let r = 1; r <= 3; r++) {
    let best = null;
    let bestDistSq = Infinity;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const nx = tx + dx;
        const ny = ty + dy;
        if (!api.isWalkable(nx, ny)) continue;
        const dpx = nx - px;
        const dpy = ny - py;
        const distSq = dpx * dpx + dpy * dpy;
        if (distSq < bestDistSq) {
          bestDistSq = distSq;
          best = { x: nx, y: ny };
        }
      }
    }
    if (best) return best;
  }
  return null;
}

function keyCountPermitsOpen(keyVal) {
  const n = Number(keyVal);
  if (Number.isFinite(n) && n > 0) return true;
  if (currentSettings.allowUnreadSekhemaKeys && (!Number.isFinite(n) || n < 0)) return true;
  return false;
}

function hasSekhemaKeyForVaultChest(entity, sekRes) {
  if (!sekRes) return !!currentSettings.allowUnreadSekhemaKeys;
  const parsed = parseVaultChest(entity);
  const tier = parsed && parsed.tier ? String(parsed.tier).toLowerCase() : '';
  if (tier === 'gold') return keyCountPermitsOpen(sekRes.goldKeys);
  if (tier === 'silver') return keyCountPermitsOpen(sekRes.silverKeys);
  if (tier === 'bronze') return keyCountPermitsOpen(sekRes.bronzeKeys);

  const probe = `${entity?.baseEntityPath || entity?.path || entity?.name || ''} ${entity?.renderName || ''}`;
  if (_RX_H3.test(probe)) {
    return keyCountPermitsOpen(sekRes.goldKeys);
  }
  if (_RX_H4.test(probe)) {
    return keyCountPermitsOpen(sekRes.silverKeys);
  }
  if (_RX_H5.test(probe)) {
    return keyCountPermitsOpen(sekRes.bronzeKeys);
  }
  return (
    keyCountPermitsOpen(sekRes.goldKeys) ||
    keyCountPermitsOpen(sekRes.silverKeys) ||
    keyCountPermitsOpen(sekRes.bronzeKeys)
  );
}

function getCachedSekhemaTelemetry(api, player, inSekhema, needResources) {
  if (!inSekhema) return { honourState: null, sekResources: null };
  const now = Date.now();
  if (now - _sekHonourCacheAt >= SEK_TELEMETRY_TTL_MS || _sekCacheHonour === null) {
    _sekHonourCacheAt = now;
    _sekCacheHonour = getHonourState(api, player);
  }
  if (needResources && (now - _sekResCacheAt >= SEK_TELEMETRY_TTL_MS || _sekCacheRes === null)) {
    _sekResCacheAt = now;
    _sekCacheRes = readSekhemaResources(api);
  }
  return {
    honourState: _sekCacheHonour,
    sekResources: needResources ? _sekCacheRes : null,
  };
}

function passesVisibilityCheck(player, entity, maxDist) {
  const visMode = currentSettings.visibilityMode ?? DEFAULT_SETTINGS.visibilityMode;
  if (visMode === VISIBILITY_MODE.OFF) return true;
  if (
    !player ||
    !entity ||
    !Number.isFinite(player.gridX) ||
    !Number.isFinite(player.gridY) ||
    !Number.isFinite(entity.gridX) ||
    !Number.isFinite(entity.gridY)
  ) {
    return true;
  }

  const fromX = Math.floor(player.gridX);
  const fromY = Math.floor(player.gridY);
  const toX = Math.floor(entity.gridX);
  const toY = Math.floor(entity.gridY);
  const checkDist = maxDist || currentSettings.maxDistance || DEFAULT_SETTINGS.maxDistance;
  const qDist = Math.ceil(checkDist / 10) * 10;
  const entityId = entity.id || 0;
  const cacheKey = `${entityId}:${visMode}:${qDist}:${fromX >> 1}:${fromY >> 1}`;
  const now = Date.now();

  const cached = visibilityCache.get(cacheKey);
  if (cached && now - cached.timestamp < VISIBILITY_CACHE_TTL) {
    return cached.result;
  }

  let result = true;
  const api = POE2Cache.getRawPOE2();
  try {
    const snap = snapToWalkableTowardPlayer(fromX, fromY, toX, toY);
    if (visMode === VISIBILITY_MODE.LINE_OF_FIRE) {
      if (typeof api?.hasLineOfFire === 'function') {
        result =
          api.hasLineOfFire(fromX, fromY, toX, toY, checkDist) ||
          Boolean(
            snap && (snap.x !== toX || snap.y !== toY) && api.hasLineOfFire(fromX, fromY, snap.x, snap.y, checkDist)
          );
      } else if (typeof api?.isWithinLineOfSight === 'function') {
        result = snap ? api.isWithinLineOfSight(fromX, fromY, snap.x, snap.y, checkDist) : false;
      }
    } else if (visMode === VISIBILITY_MODE.LINE_OF_SIGHT) {
      if (!snap) {
        result = false;
      } else if (typeof api?.isWithinLineOfSight === 'function') {
        result = api.isWithinLineOfSight(fromX, fromY, snap.x, snap.y, checkDist);
      } else if (typeof api?.hasLineOfFire === 'function') {
        result = api.hasLineOfFire(fromX, fromY, snap.x, snap.y, checkDist);
      }
    }
  } catch (_) {
    result = true;
  }

  pruneVisibilityCache(now);
  visibilityCache.set(cacheKey, { result, timestamp: now });
  return result;
}

const BREAKABLE_OR_QUEST_LOCKED_CHEST_RX =
  /Breakable|Destructible|[/\\](?:Urn|Pot|Vase|Basket|Barrel|Crate|Boulder|Jar)(?:s|_|[/\\]|$)|Una[/\\]Lutebox|UnaLutebox|HagCauldron|QuestLockedChest/i;

const CAMPAIGN_QUEST_OWNED_RX =
  /QuestChestBase|BlacksmithChest|GraveyardArenaDoorBlocker|CanopyRitualAltar|CandlemassAltar|MedallionAltar|TattooPillar|WaterwaysLever|GoddessOfJustice|PrisonGlyph|WaterGoddess_Fire|ClearSandstorm|TreeOfSoulsNailStake|SummonAlly|SummonFinn/i;

function isOwnedByActiveQuestAutomator(entity) {
  if (!entity || !isSuiteModuleEnabled('quest_automator')) return false;
  if (Settings.get('quest_automator', {})?.enabled !== true) return false;
  const hay = `${getEntityMetaPath(entity)} ${entity.renderName || entity.name || ''}`;
  return CAMPAIGN_QUEST_OWNED_RX.test(hay);
}

export function isBreakableOrQuestLockedChest(entity) {
  if (!entity || typeof entity !== 'object') return false;
  if (entity.chestIsBreakable === true || entity.isBreakable === true) return true;
  const hay = `${getEntityMetaPath(entity)} ${entity.renderName || entity.name || ''}`;
  return Boolean(hay.trim() && BREAKABLE_OR_QUEST_LOCKED_CHEST_RX.test(hay));
}

function classifyChestTarget(entity, inSekhema, sekResources) {
  const isVaultChest = isSekhemaVaultChest(entity);
  const isMarakethChest = _RX_H6.test(`${getEntityMetaPath(entity)} ${entity.renderName || ''}`);

  if (isVaultChest || isMarakethChest) {
    if (!inSekhema || !currentSettings.allowSekhemaVaultChests) return null;
    const prio = vaultChestPriority(entity);
    if (prio < (currentSettings.minSekhemaVaultPriority || 500)) return null;
    if (!hasSekhemaKeyForVaultChest(entity, sekResources)) return null;
    return { type: 'SekhemaVault', vaultPriority: prio };
  }

  if (isBreakableOrQuestLockedChest(entity) || isOwnedByActiveQuestAutomator(entity)) return null;

  const metaPath = getEntityMetaPath(entity);
  const isStrongbox = entity.chestIsStrongbox === true || entity.entitySubtype === 'Strongbox' || _RX_H7.test(metaPath);
  if (isStrongbox) {
    return currentSettings.openStrongboxes ? { type: 'Strongbox', vaultPriority: 0 } : null;
  }
  if (LEAGUE_CHEST_RX.test(metaPath)) {
    return currentSettings.openLeagueChests !== false ? { type: 'LeagueChest', vaultPriority: 0 } : null;
  }
  if (currentSettings.openNormalChests) {
    if (currentSettings.openMagicRareChestsOnly) {
      const rar = Number(entity.rarity ?? entity.chestRarity ?? 0) || 0;
      if (rar < 1) return null;
    }
    return { type: 'Chest', vaultPriority: 0 };
  }
  return null;
}

function collectChestTargets(player, maxDist, inSekhema, sekResources, allowBlockedVisibility, out, seenIds) {
  const wantChests =
    currentSettings.openNormalChests ||
    currentSettings.openStrongboxes ||
    currentSettings.openLeagueChests !== false ||
    (inSekhema && currentSettings.allowSekhemaVaultChests);
  if (!wantChests) return;

  const chests =
    POE2Cache.getEntities({ type: 'Chest', maxDistance: maxDist, lightweight: true, includeTileEntities: true }) || [];
  for (let i = 0; i < chests.length; i++) {
    const entity = chests[i];
    if (!entity || !isValidServerEntityId(entity.id) || entity.isLocalPlayer) continue;
    if (!Number.isFinite(entity.gridX) || !Number.isFinite(entity.gridY)) continue;
    if (entity.chestIsOpened === true || entity.isTargetable !== true) continue;
    if (entity.meetsQuestState === false || entity.meetsItemRequirements === false) continue;
    if (isExcludedByName(entity)) continue;

    const classified = classifyChestTarget(entity, inSekhema, sekResources);
    if (!classified) continue;

    const dist = Math.hypot(entity.gridX - player.gridX, entity.gridY - player.gridY);
    if (!allowBlockedVisibility && dist > CLOSE_RANGE_LOF_EXEMPT_U && !passesVisibilityCheck(player, entity, maxDist)) {
      logChestSkip(
        entity,
        `visibility-blocked at ${dist.toFixed(0)}u (>${CLOSE_RANGE_LOF_EXEMPT_U}u)`,
        classified.type
      );
      continue;
    }

    out.push({
      entity,
      distance: dist,
      type: classified.type,
      vaultPriority: classified.vaultPriority,
    });
    seenIds.add(entity.id);
  }
}

function classifyNearbyInteractable(entity, player, ctx) {
  const { maxDist, includeDoors, allowBlockedVisibility, inSekhema, honourState, now } = ctx;
  if (entity.meetsQuestState === false || entity.meetsItemRequirements === false) {
    if (includeDoors && isDoorEntity(entity) && typeof POE2Cache.markFailedDoor === 'function') {
      POE2Cache.markFailedDoor(entity.id, entity.gridX, entity.gridY, 9000, now);
    }
    return null;
  }
  const dist = Math.hypot(entity.gridX - player.gridX, entity.gridY - player.gridY);

  if (currentSettings.openShrines && isShrineEntity(entity)) {
    if (entity.isTargetable !== true) return null;
    if (inSekhema && isSekhemaShrineUnsafe(entity, honourState)) return null;
    if (!allowBlockedVisibility && dist > CLOSE_RANGE_LOF_EXEMPT_U && !passesVisibilityCheck(player, entity, maxDist)) {
      logChestSkip(entity, `visibility-blocked at ${dist.toFixed(0)}u (>${CLOSE_RANGE_LOF_EXEMPT_U}u)`, 'Shrine');
      return null;
    }
    return { entity, distance: dist, type: 'Shrine', vaultPriority: 0 };
  }

  if (currentSettings.openEssences && isEssenceEntity(entity)) {
    if (entity.isTargetable !== true) {
      logEssenceSkip(entity, 'isTargetable' in entity ? 'untargetable (opened or guarded)' : 'no Targetable component');
      return null;
    }
    if (isExcludedByName(entity)) {
      logEssenceSkip(entity, 'name-excluded');
      return null;
    }
    if (!allowBlockedVisibility && dist > CLOSE_RANGE_LOF_EXEMPT_U && !passesVisibilityCheck(player, entity, maxDist)) {
      logEssenceSkip(entity, `visibility-blocked at ${dist.toFixed(0)}u (>${CLOSE_RANGE_LOF_EXEMPT_U}u)`);
      return null;
    }
    return { entity, distance: dist, type: 'Essence', vaultPriority: 0 };
  }

  const isLever = inSekhema && isSekhemaLever(entity);
  const isSpecial = isSpecialInteractableEntity(entity);
  if (isLever || isSpecial) {
    if (entity.isTargetable !== true || isExcludedByName(entity) || isOwnedByActiveQuestAutomator(entity)) return null;
    if (!allowBlockedVisibility && dist > CLOSE_RANGE_LOF_EXEMPT_U && !passesVisibilityCheck(player, entity, maxDist)) {
      return null;
    }
    return { entity, distance: dist, type: isLever ? 'Lever' : 'Special', vaultPriority: isLever ? 100 : 0 };
  }

  if (includeDoors && currentSettings.openDoors && isDoorEntity(entity)) {
    if (shouldSkipDoor(entity, now) || entity.isTargetable !== true) return null;
    if (isLikelyAlreadyOpenDoor(entity)) {
      markSkipDoor(entity, now, 12000);
      return null;
    }
    if (entity.entityType === 'Chest' || getEntityMetaPath(entity).toLowerCase().includes('shrine')) return null;
    if (isExcludedByName(entity)) return null;
    if (!allowBlockedVisibility && dist > CLOSE_RANGE_LOF_EXEMPT_U && !passesVisibilityCheck(player, entity, maxDist)) {
      return null;
    }
    return { entity, distance: dist, type: 'Door', vaultPriority: 0 };
  }

  return null;
}

function collectOpenTargets(maxDist, includeDoors, allowBlockedVisibility = false) {
  const player = POE2Cache.getLocalPlayer();
  if (!player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY) || isLocalPlayerDead(player)) {
    return [];
  }

  const api = POE2Cache.getRawPOE2();
  const areaInfo = POE2Cache.getAreaInfo();
  const inSekhema = isInSekhemaTrial(areaInfo) || POE2Cache.sekhemaActive === true;
  const { honourState, sekResources } = getCachedSekhemaTelemetry(
    api,
    player,
    inSekhema,
    !!currentSettings.allowSekhemaVaultChests
  );

  const targetsToOpen = [];
  const seenIds = new Set();
  const now = Date.now();

  const nearby = POE2Cache.getEntities({ maxDistance: maxDist, lightweight: true, includeTileEntities: true }) || [];
  collectChestTargets(player, maxDist, inSekhema, sekResources, allowBlockedVisibility, targetsToOpen, seenIds);

  const ctx = { maxDist, includeDoors, allowBlockedVisibility, inSekhema, honourState, now };
  if (currentSettings.openShrines) {
    const shrines =
      POE2Cache.getEntities({
        type: 'Shrine',
        maxDistance: maxDist,
        lightweight: true,
        includeTileEntities: true,
      }) || [];
    for (let i = 0; i < shrines.length; i++) {
      const entity = shrines[i];
      if (!entity || !isValidServerEntityId(entity.id) || seenIds.has(entity.id)) continue;
      if (!Number.isFinite(entity.gridX) || !Number.isFinite(entity.gridY)) continue;
      if (isNonInteractableActor(entity)) continue;
      const match = classifyNearbyInteractable(entity, player, ctx);
      if (match) {
        targetsToOpen.push(match);
        seenIds.add(entity.id);
      }
    }
  }
  for (let i = 0; i < nearby.length; i++) {
    const entity = nearby[i];
    if (!entity || !isValidServerEntityId(entity.id) || seenIds.has(entity.id)) continue;
    if (!Number.isFinite(entity.gridX) || !Number.isFinite(entity.gridY)) continue;
    if (isNonInteractableActor(entity)) continue;

    const match = classifyNearbyInteractable(entity, player, ctx);
    if (match) {
      targetsToOpen.push(match);
      seenIds.add(entity.id);
    }
  }

  if (nearby.length >= 128) {
    const tokens = ['Lever'];
    if (includeDoors && currentSettings.openDoors) tokens.push('Door');
    if (currentSettings.openEssences) tokens.push('Monolith');
    if (currentSettings.openPrecursorRelay) tokens.push('Relay');
    for (let t = 0; t < tokens.length; t++) {
      const list =
        POE2Cache.getEntities({
          nameContains: tokens[t],
          maxDistance: maxDist,
          lightweight: true,
          includeTileEntities: true,
        }) || [];
      for (let i = 0; i < list.length; i++) {
        const entity = list[i];
        if (!entity || !isValidServerEntityId(entity.id) || seenIds.has(entity.id)) continue;
        if (!Number.isFinite(entity.gridX) || !Number.isFinite(entity.gridY)) continue;
        if (isNonInteractableActor(entity)) continue;
        const match = classifyNearbyInteractable(entity, player, ctx);
        if (match) {
          targetsToOpen.push(match);
          seenIds.add(entity.id);
        }
      }
    }
  }

  return targetsToOpen.filter(
    (t) => !isWarpOrPortalEntity(t.entity) && !shouldSkipOpenTarget(t.entity, now, allowBlockedVisibility)
  );
}

function getOpenableCandidatesForMapper(arg0, arg1) {
  loadPlayerSettings();
  const api = POE2Cache.getRawPOE2();
  if ((api && !isInGameMemorySafe(api)) || POE2Cache.inLoadingTransition) return [];
  const areaInfo = POE2Cache.getAreaInfo();
  if (areaInfo && (areaInfo.isLoaded === false || isNonMapArea(areaInfo))) return [];
  if (hasCursorItem()) return [];
  const rawDist =
    typeof arg0 === 'number' ? arg0 : typeof arg1 === 'number' ? arg1 : (currentSettings.maxDistance ?? 200);
  const parsed = Number(rawDist);
  const fallbackDist = Number.isFinite(Number(currentSettings.maxDistance)) ? Number(currentSettings.maxDistance) : 200;
  const effectiveDist = Math.max(20, Math.floor(Number.isFinite(parsed) && parsed > 0 ? parsed : fallbackDist));
  const targets = collectOpenTargets(effectiveDist, false, true);
  if (targets.length === 0) return [];
  targets.sort((a, b) => b.vaultPriority - a.vaultPriority || a.distance - b.distance);
  return targets;
}

function getOpenerCooldownMs() {
  loadPlayerSettings();
  const v = Math.floor(currentSettings.openCooldownMs || DEFAULT_SETTINGS.openCooldownMs || 300);
  return Math.max(0, v);
}

function sendOpenPacket(entityId, gridX, gridY) {
  const pkt = buildInteractPacket(entityId, Math.round(gridX), Math.round(gridY));
  return sendPacketSafe(POE2Cache.getRawPOE2(), pkt);
}

function isMidWalkOnActiveTarget(now) {
  if (!_activeTargetId || now >= _activeClaimUntil) {
    _activeTargetId = 0;
    _activeTargetType = '';
    _activeClaimUntil = 0;
    return false;
  }
  const scanDist = (currentSettings.maxDistance || 80) + 30;
  const typedType =
    _activeTargetType === 'Chest' ||
    _activeTargetType === 'Strongbox' ||
    _activeTargetType === 'LeagueChest' ||
    _activeTargetType === 'SekhemaVault'
      ? 'Chest'
      : _activeTargetType === 'Shrine'
        ? 'Shrine'
        : null;
  if (typedType) {
    const typed =
      POE2Cache.getEntities({
        type: typedType,
        maxDistance: scanDist,
        lightweight: true,
        includeTileEntities: true,
      }) || [];
    for (let i = 0; i < typed.length; i++) {
      const e = typed[i];
      if (e && e.id === _activeTargetId) {
        if (e.chestIsOpened === true || e.isTargetable === false) {
          releaseOpenerLocks();
          return false;
        }
        return true;
      }
    }
  }
  const nearby =
    POE2Cache.getEntities({
      maxDistance: scanDist,
      lightweight: true,
      includeTileEntities: true,
    }) || [];
  for (let i = 0; i < nearby.length; i++) {
    const e = nearby[i];
    if (e && e.id === _activeTargetId) {
      if (e.chestIsOpened === true || e.isTargetable === false) {
        releaseOpenerLocks();
        return false;
      }
      return true;
    }
  }
  if (_activeTargetType === 'Essence' && nearby.length >= BROAD_SCAN_CAP) return true;
  releaseOpenerLocks();
  return false;
}

function makePendingOpenKey(entity) {
  const id = Number(entity?.id) || 0;
  const addr = Number(entity?.address || entity?.entityAddress || 0) >>> 0;
  return `${id}|${addr}`;
}

function makeChestSiteKey(gx, gy) {
  return `${Math.round((Number(gx) || 0) / 10)},${Math.round((Number(gy) || 0) / 10)}`;
}

function isEmptyChestSiteOnCooldown(entity, now) {
  if (!entity || !Number.isFinite(entity.gridX) || !Number.isFinite(entity.gridY)) return false;
  const key = makeChestSiteKey(entity.gridX, entity.gridY);
  const rec = emptyChestSites.get(key);
  return Boolean(rec && rec.cooldownUntil > now);
}

function recordEmptyChestSiteVisit(siteKey, now) {
  let rec = emptyChestSites.get(siteKey);
  if (!rec) {
    rec = { visits: 0, cooldownUntil: 0, lastAt: now };
    emptyChestSites.set(siteKey, rec);
  }
  rec.visits++;
  rec.lastAt = now;
  if (rec.visits >= EMPTY_SITE_VISIT_LIMIT) {
    rec.cooldownUntil = now + EMPTY_SITE_COOLDOWN_MS;
  }
}

function hasCombatHostileNearPlayer(player, radius = PLAIN_CHEST_COMBAT_SKIP_RANGE) {
  if (!player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) return false;
  try {
    const mobs =
      typeof POE2Cache.getHostileMonsters === 'function'
        ? POE2Cache.getHostileMonsters(radius + 10) || []
        : POE2Cache.getEntities({
            monstersOnly: true,
            aliveOnly: true,
            lightweight: true,
            maxDistance: radius + 10,
          }) || [];
    for (let i = 0; i < mobs.length; i++) {
      const m = mobs[i];
      if (
        !m ||
        m.isLocalPlayer === true ||
        m.reaction === 1 ||
        (m.isHostile !== true && m.reaction !== 2) ||
        m.isAlive === false ||
        m.isDead === true ||
        m.isTargetable === false ||
        m.entityType === 'MonsterFriendly' ||
        m.entitySubtype === 'MonsterFriendly' ||
        m.isFriendly === true ||
        m.isAllied === true ||
        m.isMine === true ||
        m.isHiddenMonster === true ||
        m.cannotBeDamaged === true ||
        m.cannotBeDamagedByNonPlayer === true ||
        isPassiveBoneWallEntity(m) ||
        isEncounterDaemonEntity(m)
      ) {
        continue;
      }
      if (Number.isFinite(m.healthMax) && m.healthMax > 0 && Number.isFinite(m.healthCurrent) && m.healthCurrent <= 0) {
        continue;
      }
      const hay = `${m.baseEntityPath || m.path || m.name || ''}`;
      if (hay && STRONGBOX_DAEMON_RX.test(hay)) continue;
      if (!Number.isFinite(m.gridX) || !Number.isFinite(m.gridY)) continue;
      if (Math.hypot(m.gridX - player.gridX, m.gridY - player.gridY) <= radius) return true;
    }
  } catch (_) {}
  return false;
}

function tickStrongboxRetreatStop(now) {
  if (_strongboxRetreatUntil <= 0 || now < _strongboxRetreatUntil) return;
  _strongboxRetreatUntil = 0;
  try {
    stopMovement();
  } catch (_) {}
  POE2Cache.releaseMovementLock?.(PLUGIN_NAME);
}

export function stepAwayFromStrongbox(player, boxX, boxY) {
  if (!player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY) || isLocalPlayerDead(player)) {
    return false;
  }
  if (!Number.isFinite(boxX) || !Number.isFinite(boxY)) return false;
  const api = POE2Cache.getRawPOE2();
  if ((api && !isInGameMemorySafe(api)) || POE2Cache.inLoadingTransition) return false;
  if (isForeignMovementLocked(PLUGIN_NAME)) return false;
  let dx = player.gridX - boxX;
  let dy = player.gridY - boxY;
  const d = Math.hypot(dx, dy);
  if (d < 0.5) {
    dx = 1;
    dy = 0;
  } else {
    dx /= d;
    dy /= d;
  }
  const stepDist = 14;
  let tx = Math.round(player.gridX + dx * stepDist);
  let ty = Math.round(player.gridY + dy * stepDist);
  const snapped = snapToWalkableTowardPlayer(player.gridX, player.gridY, tx, ty);
  if (snapped) {
    tx = snapped.x;
    ty = snapped.y;
  }
  const walkCheck =
    api && typeof api.isWalkable === 'function'
      ? (gx, gy) =>
          typeof POE2Cache.isWalkableCached === 'function'
            ? Boolean(POE2Cache.isWalkableCached(gx, gy, api))
            : Boolean(api.isWalkable(gx, gy))
      : null;
  let moveDx = tx - player.gridX;
  let moveDy = ty - player.gridY;
  if (walkCheck) {
    const steered = steerAroundLocalObstacles(walkCheck, player.gridX, player.gridY, moveDx, moveDy, {
      bodyRadius: 1.2,
      probeDist: 10,
    });
    moveDx = steered.dx;
    moveDy = steered.dy;
  }
  const ok = sendSmoothMoveDir(moveDx, moveDy);
  if (ok) {
    _strongboxRetreatUntil = Date.now() + STRONGBOX_RETREAT_MS;
    POE2Cache.requestMovementLock?.(PLUGIN_NAME, STRONGBOX_RETREAT_MS + 100);
  }
  return ok;
}

function reconcileEmptySiteDropChecks(now) {
  if (emptySiteDropChecks.length === 0) return;
  const due = emptySiteDropChecks.some((c) => now >= c.checkAfter);
  if (!due) return;
  let items;
  try {
    items =
      POE2Cache.getEntities({ type: 'Item', lightweight: true, includeTileEntities: true, maxDistance: 120 }) || [];
  } catch (_) {
    items = [];
  }
  for (let i = emptySiteDropChecks.length - 1; i >= 0; i--) {
    const chk = emptySiteDropChecks[i];
    if (now < chk.checkAfter) continue;
    emptySiteDropChecks.splice(i, 1);
    let dropped = false;
    for (let j = 0; j < items.length; j++) {
      const it = items[j];
      if (!it || !Number.isFinite(it.gridX) || !Number.isFinite(it.gridY)) continue;
      if (Math.hypot(it.gridX - chk.gx, it.gridY - chk.gy) <= 18) {
        dropped = true;
        break;
      }
    }
    if (dropped) {
      emptyChestSites.delete(chk.siteKey);
    } else {
      recordEmptyChestSiteVisit(chk.siteKey, now);
    }
  }
}

function reconcilePendingOpens(player, now) {
  reconcileEmptySiteDropChecks(now);
  if (pendingOpens.size === 0) return;
  if (now - _lastReconcileAt < RECONCILE_MIN_INTERVAL_MS && now >= _lastReconcileAt) return;
  _lastReconcileAt = now;
  const scanDist = (currentSettings.maxDistance || 80) + 40;
  const nearby =
    POE2Cache.getEntities({
      maxDistance: scanDist,
      lightweight: true,
      includeTileEntities: true,
    }) || [];
  const byKey = new Map();
  const byId = new Map();
  const indexEnts = (list) => {
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e || !e.id) continue;
      byKey.set(makePendingOpenKey(e), e);
      byId.set(e.id, e);
    }
  };
  indexEnts(nearby);

  let needChest = false;
  let needShrine = false;
  for (const pend of pendingOpens.values()) {
    if (
      pend.type === 'Chest' ||
      pend.type === 'Strongbox' ||
      pend.type === 'SekhemaVault' ||
      pend.type === 'LeagueChest'
    ) {
      needChest = true;
    } else if (pend.type === 'Shrine') {
      needShrine = true;
    }
  }
  if (needChest) {
    indexEnts(
      POE2Cache.getEntities({ type: 'Chest', maxDistance: scanDist, lightweight: true, includeTileEntities: true }) ||
        []
    );
  }
  if (needShrine) {
    indexEnts(
      POE2Cache.getEntities({ type: 'Shrine', maxDistance: scanDist, lightweight: true, includeTileEntities: true }) ||
        []
    );
  }

  for (const [key, pend] of pendingOpens) {
    const live = byKey.get(key) || (pend.addr === 0 ? byId.get(pend.id) : null) || null;
    if (live) {
      pend.absentTicks = 0;
    } else {
      pend.absentTicks = (pend.absentTicks || 0) + 1;
    }
    const confirmed = Boolean(live && (live.chestIsOpened === true || live.isTargetable === false));
    if (
      !confirmed &&
      !live &&
      pend.absentTicks >= PENDING_OPEN_ABSENT_DROP_TICKS &&
      player &&
      Math.hypot(pend.gx - player.gridX, pend.gy - player.gridY) <= 55
    ) {
      if (pend.type === 'Strongbox') stepAwayFromStrongbox(player, pend.gx, pend.gy);
      pendingOpens.delete(key);
      continue;
    }
    if (confirmed) {
      openedSessionCount++;
      pushOpenedHistory({
        time: now,
        type: pend.type,
        name: pend.shortName,
        idHex: pend.idHex,
        distance: pend.distance,
      });
      if (pend.type === 'Strongbox' && player) {
        stepAwayFromStrongbox(player, pend.gx, pend.gy);
      } else if (pend.type === 'Chest') {
        emptySiteDropChecks.push({
          siteKey: makeChestSiteKey(pend.gx, pend.gy),
          gx: pend.gx,
          gy: pend.gy,
          checkAfter: now + 1200,
        });
      }
      pendingOpens.delete(key);
      continue;
    }
    if (now - pend.sentAt >= PENDING_OPEN_TIMEOUT_MS) {
      pendingOpens.delete(key);
    }
  }
}

function selectBestOpenTarget(targetsToOpen, pl, now = Date.now()) {
  targetsToOpen.sort((a, b) => b.vaultPriority - a.vaultPriority || a.distance - b.distance);
  for (let i = 0; i < targetsToOpen.length; i++) {
    const t = targetsToOpen[i];
    if (t.type === 'Essence') {
      const isRuneRock = isRuneRockEntity(t.entity);
      if ((t.distance || 0) <= (isRuneRock ? 20 : 40)) return t;
    } else if (t.type === 'Lever') {
      if ((t.distance || 0) <= 45) return t;
    }
  }

  const visMode = currentSettings.visibilityMode ?? DEFAULT_SETTINGS.visibilityMode;
  let checkedCombatHostile = false;
  let combatHostileNear = false;

  for (let i = 0; i < targetsToOpen.length; i++) {
    const t = targetsToOpen[i];
    if (t.type === 'Essence' || t.type === 'Lever') continue;
    if (
      OPENER_ABYSS_RANGE_ON &&
      (t.distance || 0) > ABYSS_CHEST_SEND_RANGE &&
      _RX_H8.test(`${getEntityMetaPath(t.entity)} ${t.entity?.renderName || ''}`)
    ) {
      logChestSkip(t.entity, `abyss-range at ${(t.distance || 0).toFixed(0)}u`);
      continue;
    }
    if (t.type === 'Strongbox' && strongboxGuardsNear(t.entity)) continue;
    if (t.type === 'Chest') {
      if (isEmptyChestSiteOnCooldown(t.entity, now)) {
        logChestSkip(t.entity, 'empty-chest-site cooldown', 'Chest');
        continue;
      }
      if ((t.distance || 0) > PLAIN_CHEST_DETOUR_MAX && isForeignMovementLocked(PLUGIN_NAME)) {
        continue;
      }
      if (!checkedCombatHostile) {
        checkedCombatHostile = true;
        combatHostileNear = hasCombatHostileNearPlayer(pl, PLAIN_CHEST_COMBAT_SKIP_RANGE);
      }
      if (combatHostileNear) {
        logChestSkip(t.entity, 'combat-hostile-near', 'Chest');
        continue;
      }
    }
    if (OPEN_UNFAIR_HOLD_ON && (t.distance || 0) > OPEN_FAIR_RANGE && isForeignMovementLocked(PLUGIN_NAME)) {
      continue;
    }

    if (visMode !== VISIBILITY_MODE.OFF && (t.distance || 0) > CLOSE_RANGE_LOF_EXEMPT_U) {
      if (!passesVisibilityCheck(pl, t.entity, (t.distance || 0) + 12)) {
        logChestSkip(t.entity, `vis-${visMode}-blocked at ${(t.distance || 0).toFixed(0)}u`, t.type);
        continue;
      }
    }
    return t;
  }
  return null;
}

function computeOpenerTimings(target) {
  const dist = target.distance || 0;
  let claimMs;
  let lockDuration;
  if (target.type === 'Essence') {
    claimMs =
      dist <= ESSENCE_FAST_RANGE
        ? ESSENCE_CLAIM_FAST_MS
        : Math.min(1800, Math.max(ESSENCE_CLAIM_MS, 300 + Math.round((dist - ESSENCE_FAST_RANGE) * 24)));
    lockDuration = claimMs;
  } else if (target.type === 'Strongbox') {
    claimMs = Math.min(2000, Math.max(700, 450 + Math.round(dist * 24)));
    lockDuration = claimMs;
  } else if (target.type === 'Door' || target.type === 'Lever') {
    claimMs = Math.min(1800, 400 + Math.round(dist * 24));
    lockDuration = claimMs;
  } else {
    claimMs = Math.min(2400, 400 + Math.round(dist * 26));
    lockDuration = claimMs;
  }
  return { claimMs, lockDuration };
}

function executeOpenTarget(target, now) {
  if (POE2Cache.isActionBusy?.(PLUGIN_NAME)) return;
  const isCloseTraversalBlocker = (target.type === 'Door' || target.type === 'Lever') && (target.distance || 0) <= 28;
  const mbBand = isCloseTraversalBlocker ? 2 : 4;
  if (MB && typeof MB.avail === 'function' && !MB.avail(PLUGIN_NAME, mbBand)) return;
  if (!claimSuiteAction(PLUGIN_NAME, isCloseTraversalBlocker ? SUITE_ACTION_BANDS.PROGRESS : SUITE_ACTION_BANDS.LOOT)) {
    return;
  }
  const { claimMs, lockDuration } = computeOpenerTimings(target);

  if (typeof POE2Cache.claimInteraction === 'function') {
    if (!POE2Cache.claimInteraction(PLUGIN_NAME, target.entity.id, claimMs)) {
      return;
    }
  }
  const lockPrio = isCloseTraversalBlocker ? 80 : undefined;
  if (
    typeof POE2Cache.requestMovementLock === 'function' &&
    !POE2Cache.requestMovementLock(PLUGIN_NAME, lockDuration, lockPrio)
  ) {
    POE2Cache.releaseInteraction(PLUGIN_NAME);
    return;
  }

  const success = sendOpenPacket(target.entity.id, target.entity.gridX, target.entity.gridY);
  if (!success) {
    releaseOpenerLocks();
    return;
  }

  _activeTargetId = target.entity.id;
  _activeTargetType = target.type;
  _activeClaimUntil = now + claimMs;

  lastOpenedChestName =
    target.entity.renderName || target.entity.name || target.entity.baseEntityPath || target.entity.path || 'Unknown';
  lastOpenedChestId = target.entity.id;
  lastOpenedChestDistance = target.distance;
  lastOpenTime = now;

  const shortName = lastOpenedChestName.split('/').pop() || lastOpenedChestName;
  const idHex = `0x${(lastOpenedChestId >>> 0).toString(16).toUpperCase()}`;
  const pendKey = makePendingOpenKey(target.entity);
  pendingOpens.set(pendKey, {
    id: target.entity.id,
    addr: Number(target.entity.address || target.entity.entityAddress || 0) >>> 0,
    type: target.type,
    name: lastOpenedChestName,
    shortName,
    idHex,
    gx: Number(target.entity.gridX) || 0,
    gy: Number(target.entity.gridY) || 0,
    distance: target.distance,
    sentAt: now,
  });

  const fairWindow = (target.distance || 0) <= OPEN_FAIR_RANGE && !isForeignMovementLocked(PLUGIN_NAME);
  const justBanned = markOpenAttempt(target.entity, now, target.type, fairWindow);

  if (target.type === 'Door') {
    markSkipDoor(target.entity, now, justBanned ? 9000 : Math.min(1800, claimMs));
  }

  console.log(
    `[Opener] Interact sent (${target.type}): ${shortName} (ID: ${idHex}, Dist: ${target.distance.toFixed(1)})`
  );

  if (SHRINE_COLLECT_VERIFY_ON && target.type === 'Shrine') {
    shrineVerify.set(getOpenKey(target.entity), {
      id: target.entity.id,
      x: target.entity.gridX,
      y: target.entity.gridY,
      at: now,
    });
  }
  if (justBanned) {
    if (target.type === 'Door' && typeof POE2Cache.markFailedDoor === 'function') {
      POE2Cache.markFailedDoor(target.entity.id, target.entity.gridX, target.entity.gridY, 20000, now);
    }
    const banCap = isRuneRockEntity(target.entity)
      ? RUNEROCK_MAX_ATTEMPTS
      : target.type === 'Essence'
        ? ESSENCE_MAX_ATTEMPTS
        : OPEN_MAX_ATTEMPTS;
    console.log(`[Opener] Blacklisted ${target.type}: ${shortName} after ${banCap} attempts`);
  }
}

function processAutoOpen() {
  ensureAreaChangeSubscription();
  if (!currentSettings.enabled) {
    if (cachedScanTargets.length !== 0) cachedScanTargets = [];
    return;
  }

  const api = POE2Cache.getRawPOE2();
  if ((api && !isInGameMemorySafe(api)) || POE2Cache.inLoadingTransition) {
    if (cachedScanTargets.length !== 0) cachedScanTargets = [];
    releaseOpenerLocks(true);
    return;
  }

  const areaInfo = POE2Cache.getAreaInfo();
  if (areaInfo && (areaInfo.isLoaded === false || isNonMapArea(areaInfo))) {
    if (cachedScanTargets.length !== 0) cachedScanTargets = [];
    releaseOpenerLocks(true);
    return;
  }

  const pl = POE2Cache.getLocalPlayer();
  if (!pl || !Number.isFinite(pl.gridX) || !Number.isFinite(pl.gridY) || isLocalPlayerDead(pl)) {
    releaseOpenerLocks(true);
    return;
  }

  if (hasCursorItem()) {
    releaseOpenerLocks();
    return;
  }

  const now = Date.now();
  if (now - lastBlacklistPrune > 5000) {
    lastBlacklistPrune = now;
    pruneOpenBlacklist(now);
  }

  runShrineCollectVerify(now);
  reconcilePendingOpens(pl, now);

  if (POE2Cache.isActionBusy?.(PLUGIN_NAME)) return;
  const claim = POE2Cache.interactionClaim ? POE2Cache.interactionClaim() : null;
  if (claim && claim.source !== PLUGIN_NAME) return;
  if (isMidWalkOnActiveTarget(now)) return;

  const cdMs = currentSettings.openCooldownMs ?? DEFAULT_SETTINGS.openCooldownMs;
  if (now - lastOpenTime < cdMs || now - lastScanTime < cdMs) return;
  lastScanTime = now;

  const targetsToOpen = collectOpenTargets(currentSettings.maxDistance ?? DEFAULT_SETTINGS.maxDistance, true);
  cachedScanTargets = targetsToOpen;
  if (targetsToOpen.length === 0) return;

  const target = selectBestOpenTarget(targetsToOpen, pl, now);
  if (!target) return;
  executeOpenTarget(target, now);
}

function clampWindowPos(x, y, winW, winH) {
  const vp =
    typeof ImGui !== 'undefined' && typeof ImGui.getMainViewport === 'function' ? ImGui.getMainViewport() : null;
  if (!vp || !vp.workPos || !vp.workSize) return { x, y };
  const minX = vp.workPos.x + 12;
  const minY = vp.workPos.y + 12;
  const maxX = Math.max(minX, vp.workPos.x + vp.workSize.x - winW - 12);
  const maxY = Math.max(minY, vp.workPos.y + vp.workSize.y - winH - 12);
  return {
    x: Math.max(minX, Math.min(maxX, x)),
    y: Math.max(minY, Math.min(maxY, y)),
  };
}

function onTick() {
  ensureAreaChangeSubscription();
  tickStrongboxRetreatStop(Date.now());
  loadPlayerSettings();
  processAutoOpen();
}

function drawControlsAndCategoriesTab() {
  const mvEnabled = getCachedMV(ImGui, 'op_enabled', !!currentSettings.enabled);
  const mvMaxDist = getCachedMV(ImGui, 'op_max_dist', currentSettings.maxDistance ?? DEFAULT_SETTINGS.maxDistance);
  const mvCooldown = getCachedMV(
    ImGui,
    'op_cooldown',
    currentSettings.openCooldownMs ?? DEFAULT_SETTINGS.openCooldownMs
  );
  const mvVis = getCachedMV(ImGui, 'op_vis_mode', currentSettings.visibilityMode ?? DEFAULT_SETTINGS.visibilityMode);
  const mvStrongbox = getCachedMV(ImGui, 'op_sb', !!currentSettings.openStrongboxes);
  const mvLeagueChests = getCachedMV(ImGui, 'op_lc', currentSettings.openLeagueChests !== false);
  const mvChests = getCachedMV(ImGui, 'op_nc', currentSettings.openNormalChests !== false);
  const mvMagicRareChests = getCachedMV(ImGui, 'op_mr_nc', !!currentSettings.openMagicRareChestsOnly);
  const mvShrines = getCachedMV(ImGui, 'op_sh', currentSettings.openShrines !== false);
  const mvEssences = getCachedMV(ImGui, 'op_es', currentSettings.openEssences !== false);
  const mvDoors = getCachedMV(ImGui, 'op_dr', currentSettings.openDoors !== false);
  const mvRelay = getCachedMV(ImGui, 'op_rl', currentSettings.openPrecursorRelay !== false);

  withCard(ImGui, 'op_presets', { title: 'Quick Opener Presets', tone: 'gold' }, () => {
    const clickedPreset = uiPresetStrip(ImGui, 'op_preset_strip', OPENER_PRESETS, detectActivePresetId(), {
      label: '1-click profile (hover for details)',
    });
    if (clickedPreset) {
      applyOpenerPreset(clickedPreset);
    }
  });

  withCard(ImGui, 'op_controls', { title: 'Opener Engine & Visibility Raycast', tone: 'gold' }, () => {
    uiToggle(ImGui, 'Enable Auto-Open##op_en', mvEnabled, {
      fullWidth: true,
      desc: 'Automatically interact with nearby chests, shrines, essences & doors',
      tone: 'emerald',
      onChange: (v) => saveSetting('enabled', v),
    });

    gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 4 });

    uiSliderInt(ImGui, 'Max Scan Distance##op_dist', mvMaxDist, 20, 200, {
      suffix: 'u',
      defaultVal: DEFAULT_SETTINGS.maxDistance,
      tone: 'gold',
      width: Math.max(120, getEffectiveAvailWidth(ImGui, 240) - 26),
      onChange: (v) => saveSetting('maxDistance', v),
    });
    uiHelpMarker(
      ImGui,
      'Maximum grid radius for scanning openable interactables. Essences cap at 40u (Rune Rocks 20u) and Levers at 45u.',
      { sameLine: true }
    );

    uiSliderInt(ImGui, 'Interact Cooldown##op_cd', mvCooldown, 100, 1000, {
      suffix: ' ms',
      defaultVal: DEFAULT_SETTINGS.openCooldownMs,
      tone: 'info',
      width: Math.max(120, getEffectiveAvailWidth(ImGui, 240) - 26),
      onChange: (v) => saveSetting('openCooldownMs', v),
    });
    uiHelpMarker(
      ImGui,
      'Minimum delay between scan/interact cycles. Active approach claims prevent cancelling a walk mid-approach.',
      { sameLine: true }
    );

    ImGui.textColored(PALETTE.textSecondary, 'Visibility & Wall-Snap Raycast');
    uiHelpMarker(
      ImGui,
      'Off: no raycast. Line of Fire: projectile/sightline raycast only (Mode 1). Walkable LoS: strict walkable terrain line-of-sight (Mode 2).',
      { sameLine: true }
    );
    const prevVis = currentSettings.visibilityMode ?? DEFAULT_SETTINGS.visibilityMode;
    const nextVis = segmentedTabs(ImGui, 'OpVisSeg', ['Off', 'Line of Fire', 'Walkable LoS'], mvVis, {
      tone: 'gold',
      height: 26,
    });
    if (nextVis !== prevVis) {
      saveSetting('visibilityMode', nextVis);
    }
  });

  withCard(ImGui, 'op_cats', { title: 'Target Categories', tone: 'info' }, () => {
    const catTblW = getEffectiveAvailWidth(ImGui, 460);
    const catColMaxW = Math.max(96, Math.floor((catTblW - 22) * 0.5));
    withTable(
      ImGui,
      'OpenerCatsTbl',
      2,
      (ImGui.TableFlags?.SizingStretchSame ?? 32768) | (ImGui.TableFlags?.NoSavedSettings ?? 16),
      catTblW,
      0,
      () => {
        ImGui.tableNextRow();
        ImGui.tableNextColumn();
        uiToggle(ImGui, 'Strongboxes##op_sb', mvStrongbox, {
          tone: 'amber',
          maxWidth: catColMaxW,
          onChange: (v) => saveSetting('openStrongboxes', v),
        });
        ImGui.tableNextColumn();
        uiToggle(ImGui, 'Normal Chests##op_nc', mvChests, {
          tone: 'gold',
          maxWidth: catColMaxW,
          onChange: (v) => saveSetting('openNormalChests', v),
        });

        ImGui.tableNextRow();
        ImGui.tableNextColumn();
        uiToggle(ImGui, 'Shrines##op_sh', mvShrines, {
          tone: 'emerald',
          maxWidth: catColMaxW,
          onChange: (v) => saveSetting('openShrines', v),
        });
        ImGui.tableNextColumn();
        uiToggle(ImGui, 'Essences##op_es', mvEssences, {
          tone: 'cyan',
          maxWidth: catColMaxW,
          onChange: (v) => saveSetting('openEssences', v),
        });

        ImGui.tableNextRow();
        ImGui.tableNextColumn();
        uiToggle(ImGui, 'Doors##op_dr', mvDoors, {
          tone: 'gold',
          maxWidth: catColMaxW,
          onChange: (v) => saveSetting('openDoors', v),
        });
        ImGui.tableNextColumn();
        uiToggle(ImGui, 'Precursor Relay##op_rl', mvRelay, {
          tone: 'cyan',
          maxWidth: catColMaxW,
          onChange: (v) => saveSetting('openPrecursorRelay', v),
        });

        ImGui.tableNextRow();
        ImGui.tableNextColumn();
        uiToggle(ImGui, 'League Chests##op_lc', mvLeagueChests, {
          tone: 'emerald',
          maxWidth: catColMaxW,
          onChange: (v) => saveSetting('openLeagueChests', v),
        });
        ImGui.tableNextColumn();
        uiToggle(ImGui, 'Magic/Rare+ Chests##op_mr_nc', mvMagicRareChests, {
          tone: 'gold',
          maxWidth: catColMaxW,
          onChange: (v) => saveSetting('openMagicRareChestsOnly', v),
        });
      }
    );
  });
}

function drawSekhemaAndExclusionsTab(inSekhema, isPreviewOff = false) {
  const canProbe = !isPreviewOff && isOpenerWorldSafe();
  const api = canProbe ? POE2Cache.getRawPOE2() : null;
  const player = canProbe ? POE2Cache.getLocalPlayer() : null;
  const { sekResources } = !canProbe ? { sekResources: null } : getCachedSekhemaTelemetry(api, player, inSekhema, true);
  const sekRes = sekResources || { water: -1, bronzeKeys: -1, silverKeys: -1, goldKeys: -1 };
  const fmtKey = (v) => (v >= 0 ? String(v) : 'N/A');

  let hardBannedCount = 0;
  const now = Date.now();
  for (const rec of openBlacklist.values()) {
    if (rec && rec.banned && rec.until > now) hardBannedCount++;
  }

  infoCard(
    ImGui,
    'Sekhema Trial Safety & Key Telemetry',
    [
      ['Trial Mode', inSekhema ? 'ACTIVE (Guards Armed)' : 'Inactive', inSekhema ? 'gold' : 'muted'],
      [
        'Vault Key Budget',
        `Gold: ${fmtKey(sekRes.goldKeys)} | Silver: ${fmtKey(sekRes.silverKeys)} | Bronze: ${fmtKey(sekRes.bronzeKeys)}`,
        inSekhema ? 'gold' : 'muted',
      ],
      ['Sacred Water', sekRes.water >= 0 ? String(sekRes.water) : 'N/A', 'info'],
      ['Shrine / Lever Guard', 'Curse Shrine Veto | Safe Key Budget', 'emerald'],
      [
        'Blacklist Entries',
        `${hardBannedCount} hard / ${openBlacklist.size} total`,
        hardBannedCount > 0 ? 'warn' : 'info',
      ],
    ],
    { id: 'op_sek_info', tone: inSekhema ? 'gold' : 'info' }
  );

  const mvAllowVault = getCachedMV(ImGui, 'op_allow_vault', !!currentSettings.allowSekhemaVaultChests);
  const mvAllowUnread = getCachedMV(ImGui, 'op_allow_unread', !!currentSettings.allowUnreadSekhemaKeys);
  const mvMinVaultPrio = getCachedMV(
    ImGui,
    'op_min_vault_prio',
    currentSettings.minSekhemaVaultPriority ?? DEFAULT_SETTINGS.minSekhemaVaultPriority
  );
  const mvExclude = getCachedMV(
    ImGui,
    'op_exclude_csv',
    currentSettings.excludeChestNames ?? DEFAULT_SETTINGS.excludeChestNames
  );
  const mvShowLast = getCachedMV(ImGui, 'op_show_last', currentSettings.showLastOpened !== false);

  withCard(ImGui, 'op_sek_cfg', { title: 'Sekhema Vault Policy & Name Exclusions', tone: 'gold' }, () => {
    uiToggle(ImGui, 'Allow Budgeted Sekhema Vault Chests##op_vault', mvAllowVault, {
      fullWidth: true,
      desc: 'Works independently of Normal Chests; strictly requires matching key count > 0',
      tone: 'amber',
      onChange: (v) => saveSetting('allowSekhemaVaultChests', v),
    });

    if (currentSettings.allowSekhemaVaultChests) {
      uiSliderInt(ImGui, 'Min Vault Priority##op_vprio', mvMinVaultPrio, 100, 900, {
        defaultVal: DEFAULT_SETTINGS.minSekhemaVaultPriority,
        tone: 'gold',
        width: Math.max(120, getEffectiveAvailWidth(ImGui, 240) - 26),
        onChange: (v) => saveSetting('minSekhemaVaultPriority', v),
      });
      uiHelpMarker(
        ImGui,
        'Minimum vault reward score required before spending a Gold/Silver/Bronze key on a Vault Cache.',
        { sameLine: true }
      );
      uiToggle(ImGui, 'Override: Open When Key Count Unavailable##op_unread', mvAllowUnread, {
        fullWidth: true,
        desc: 'Off by default (safe): enable only if HUD key counter fails to read',
        tone: 'danger',
        onChange: (v) => saveSetting('allowUnreadSekhemaKeys', v),
      });
    }

    gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 4 });
    ImGui.textColored(PALETTE.textSecondary, 'Excluded Container Names (CSV)');
    uiHelpMarker(
      ImGui,
      'Comma-separated case-insensitive substrings matched against chest/container names (e.g. Royal Trove, Atziri).',
      { sameLine: true }
    );
    const exRes = uiTextInput(ImGui, '##op_excludenames', mvExclude, "Royal Trove, Atziri's Vault...", {
      tone: 'gold',
      help: 'Containers whose name matches any comma-separated term will never be opened.',
    });
    if (exRes.changed) {
      saveSetting('excludeChestNames', exRes.value);
    }

    uiToggle(ImGui, 'Show Last Opened Banner##op_showlast', mvShowLast, {
      fullWidth: true,
      desc: 'Display most recently opened target in header summary',
      tone: 'cyan',
      onChange: (v) => saveSetting('showLastOpened', v),
    });
  });
}

function drawLiveLogTab() {
  const mvLogSearch = getCachedMV(ImGui, 'op_log_srch', logSearchQuery);
  withCard(ImGui, 'op_log_card', { title: `Live Opener Log (${openedHistory.length} Opened)`, tone: 'emerald' }, () => {
    const srch = uiSearchBox(ImGui, '##op_log_srch', mvLogSearch, 'Filter opened containers or skips...', {
      tone: 'gold',
    });
    if (srch && srch.changed) {
      logSearchQuery = srch.value;
    }
    const q = (logSearchQuery || '').trim().toLowerCase();

    if (
      uiConfirmButton(ImGui, 'Clear Blacklist##op_clr_bl', {
        confirmLabel: 'Confirm Clear?',
        compact: true,
        tooltip: 'Clear all per-area retry/ban entries and door skips.',
      })
    ) {
      openBlacklist.clear();
      doorSkipUntil.clear();
    }
    ImGui.sameLine();
    if (
      uiButton(ImGui, 'Clear Log##op_clr_log', {
        variant: 'ghost',
        compact: true,
        tooltip: 'Clear in-memory opened and skip history lists.',
      })
    ) {
      openedHistory.length = 0;
      skipHistory.length = 0;
    }

    const now = Date.now();
    const filtered = [];
    for (let i = 0; i < openedHistory.length; i++) {
      const e = openedHistory[i];
      if (
        q &&
        !String(e.name || '')
          .toLowerCase()
          .includes(q) &&
        !String(e.type || '')
          .toLowerCase()
          .includes(q)
      ) {
        continue;
      }
      filtered.push(e);
    }

    const tblW = getEffectiveAvailWidth(ImGui, 340);
    if (filtered.length === 0) {
      uiEmptyState(ImGui, 'No Opened Containers Logged', 'Enable Auto-Open in a map to track live interactions.', {
        icon: 'chest',
        tone: 'muted',
        height: 92,
      });
    } else {
      const tblFlags =
        (ImGui.TableFlags?.BordersInnerH ?? 128) |
        (ImGui.TableFlags?.RowBg ?? 64) |
        (ImGui.TableFlags?.ScrollY ?? 33554432) |
        (ImGui.TableFlags?.SizingStretchProp ?? 24576) |
        (ImGui.TableFlags?.NoSavedSettings ?? 16);
      const colFixed = ImGui.TableColumnFlags?.WidthFixed ?? 16;
      const colStretch = ImGui.TableColumnFlags?.WidthStretch ?? 8;
      withTable(ImGui, 'OpLiveLogTbl', 4, tblFlags, tblW, 185, () => {
        const hdr = uiSortableTableHeader(
          ImGui,
          'op_live_log_sort',
          [
            { id: 'type', label: 'Type', flags: colFixed, width: 76 },
            { id: 'name', label: 'Target', flags: colStretch, width: 1.0 },
            { id: 'dist', label: 'Dist', flags: colFixed, width: 46 },
            { id: 'age', label: 'Age', flags: colFixed, width: 46 },
          ],
          logSortState
        );
        const sorted = hdr.sort(filtered, {
          type: (e) => String(e.type || ''),
          name: (e) => String(e.name || ''),
          dist: (e) => Number(e.distance || 0),
          age: (e) => Math.max(0, now - Number(e.time || 0)),
        });

        for (let i = 0; i < sorted.length; i++) {
          const e = sorted[i];
          const ago = `${Math.max(0, (now - e.time) / 1000).toFixed(1)}s`;
          ImGui.tableNextRow();
          ImGui.tableNextColumn();
          const tone =
            e.type === 'Strongbox' ? 'amber' : e.type === 'Shrine' ? 'emerald' : e.type === 'Essence' ? 'cyan' : 'gold';
          statusBadge(ImGui, e.type, tone);
          ImGui.tableNextColumn();
          ImGui.text(escImGui(`${e.name} (${e.idHex})`));
          ImGui.tableNextColumn();
          ImGui.text(`${Number(e.distance || 0).toFixed(1)}u`);
          ImGui.tableNextColumn();
          ImGui.textDisabled(ago);
        }
      });
    }

    if (skipHistory.length > 0) {
      gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 4 });
      ImGui.textColored(PALETTE.amber, 'Recent Visibility / Wall-Snap Skips');
      withChild(ImGui, '##op_skips', tblW, 95, ImGui.ChildFlags?.Border ?? 1, 0, () => {
        for (let i = 0; i < skipHistory.length; i++) {
          const sk = skipHistory[i];
          if (
            q &&
            !String(sk.name || '')
              .toLowerCase()
              .includes(q) &&
            !String(sk.reason || '')
              .toLowerCase()
              .includes(q)
          ) {
            continue;
          }
          uiWrappedText(ImGui, `[${sk.type}] ${sk.name}: ${sk.reason}`, PALETTE.textMuted);
        }
      });
    }
  });
}

const OPENER_VIS_LABELS = Object.freeze(['Off', 'LoF', 'Walk LoS']);
const _OPENER_KPI_ITEMS = [
  {
    label: 'Opened',
    value: '0',
    sub: 'Session',
    tone: 'emerald',
    icon: 'chest',
    tooltip: 'Total containers, shrines, essences, doors & levers opened this session.',
  },
  {
    label: 'In Range',
    value: '0',
    sub: '',
    tone: 'muted',
    tooltip: 'Valid openable targets currently within scan radius and visibility rules.',
  },
  {
    label: 'Blacklist',
    value: '0',
    sub: 'Area',
    tone: 'info',
    tooltip: 'Per-area retry cooldown and hard-ban entries (auto-clears on zone change).',
  },
  {
    label: 'Vis Mode',
    value: 'LoF',
    sub: 'Ready',
    tone: 'cyan',
    tooltip: 'Active raycast visibility check and current mid-walk approach status.',
  },
];

function onDrawUI() {
  if (!Plugins.isUiVisible()) return;
  const embedded = isEmbeddedWindowMode();
  const isPreviewOff = embedded && hasSuiteModule(PLUGIN_NAME) && !isSuiteModuleEnabled(PLUGIN_NAME);
  loadPlayerSettings();

  withTheme(ImGui, () => {
    const winW = 485;
    const winH = 620;
    const pos = clampWindowPos(920, 24, winW, winH);
    setStandaloneWindowHints(ImGui, {
      size: { x: winW, y: winH },
      pos,
      cond: ImGui.Cond?.FirstUseEver ?? 4,
    });

    withWindow(ImGui, 'Auto Opener##OpenerWin', null, ImGui.WindowFlags?.None ?? 0, () => {
      const worldSafe = !isPreviewOff && isOpenerWorldSafe();
      const player = worldSafe ? POE2Cache.getLocalPlayer() : null;
      const areaInfo = worldSafe ? POE2Cache.getAreaInfo() : null;
      const inSekhema = worldSafe && (isInSekhemaTrial(areaInfo) || POE2Cache.sekhemaActive === true);

      if (!embedded) {
        gradientHeaderBar(ImGui, 'Auto Container & Shrine Opener', {
          tone: isPreviewOff ? 'muted' : currentSettings.enabled ? 'gold' : 'muted',
          badge: isPreviewOff ? 'OFF' : currentSettings.enabled ? 'LIVE' : 'IDLE',
          badgeTone: isPreviewOff ? 'muted' : currentSettings.enabled ? 'emerald' : 'muted',
        });
      }

      if (inSekhema) {
        statusBadge(ImGui, 'SEKHEMA GUARD', 'gold');
        if (!embedded) ImGui.sameLine();
      }
      if (!embedded) {
        const isDocked = typeof Plugins?.isDocked === 'function' && Plugins.isDocked(PLUGIN_NAME);
        if (dockButton(ImGui, isDocked ? 'Undock' : 'Dock', isDocked, 70, 22)) {
          if (isDocked) Plugins.undock(PLUGIN_NAME);
          else Plugins.dock(PLUGIN_NAME);
        }
      }

      const targetCount = !isPreviewOff && currentSettings.enabled ? cachedScanTargets.length : 0;
      const visIdx = currentSettings.visibilityMode ?? VISIBILITY_MODE.LINE_OF_FIRE;

      const kpi = _OPENER_KPI_ITEMS;
      kpi[0].value = String(openedSessionCount);
      kpi[1].value = String(targetCount);
      kpi[1].sub = `${currentSettings.maxDistance}u`;
      kpi[1].tone = targetCount > 0 ? 'gold' : 'muted';
      kpi[2].value = String(openBlacklist.size);
      kpi[2].tone = openBlacklist.size > 0 ? 'amber' : 'info';
      kpi[3].value = OPENER_VIS_LABELS[visIdx] || 'LoF';
      kpi[3].sub = _activeTargetType || 'Ready';
      kpi[3].tone = visIdx === 0 ? 'amber' : 'cyan';
      uiKpiStrip(ImGui, 'op_kpi_strip', kpi);

      if (currentSettings.showLastOpened && lastOpenedChestName && lastOpenTime > 0) {
        const shortName = lastOpenedChestName.split('/').pop() || lastOpenedChestName;
        const idHex = `0x${(lastOpenedChestId >>> 0).toString(16).toUpperCase()}`;
        const ago = ((Date.now() - lastOpenTime) / 1000).toFixed(1);
        uiWrappedText(
          ImGui,
          `Last Opened: ${shortName} (${idHex}) @ ${lastOpenedChestDistance.toFixed(1)}u (${ago}s ago)`,
          PALETTE.textSecondary
        );
      } else if (!isPreviewOff && (!player || !Number.isFinite(player.gridX))) {
        ImGui.textColored(PALETTE.amber, 'Waiting for player in area...');
      }

      const mvTab = getCachedMV(ImGui, 'op_active_tab', activeTabIdx);
      activeTabIdx = segmentedTabs(
        ImGui,
        'OpenerMainTabs',
        [
          { label: 'Controls & Categories' },
          { label: 'Sekhema & Exclusions' },
          { label: 'Live Log', badge: openedHistory.length > 0 ? String(openedHistory.length) : '' },
        ],
        mvTab,
        { tone: 'gold' }
      );

      gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 4 });

      if (activeTabIdx === 0) {
        drawControlsAndCategoriesTab();
      } else if (activeTabIdx === 1) {
        drawSekhemaAndExclusionsTab(inSekhema, isPreviewOff);
      } else {
        drawLiveLogTab();
      }
    });
  });
}

function onEnable() {
  ensureAreaChangeSubscription();
  loadPlayerSettings();
}

function onDisable() {
  handleAreaChange();
  if (cachedScanTargets.length !== 0) cachedScanTargets = [];
  teardownAreaChangeSubscription();
  releaseOpenerLocks(true);
}

export const openerPlugin = {
  onTick,
  onDrawUI,
  onEnable,
  onDisable,
  applyPreset: applyOpenerPreset,
};

export function getOpenerRuntimeStats() {
  return {
    openedSessionCount,
    pendingOpensCount: pendingOpens.size,
    emptySiteCooldownCount: emptyChestSites.size,
    essenceMaxAttempts: ESSENCE_MAX_ATTEMPTS,
    essenceRetryDelayMs: ESSENCE_RETRY_DELAY_MS,
  };
}

export {
  getOpenableCandidatesForMapper,
  getOpenerCooldownMs,
  isExcludedByName,
  isOpenTargetHardBanned,
  clearOpenBansNear,
  serializeOpenBlacklist,
  restoreOpenBlacklist,
  computeOpenerTimings,
  markOpenAttempt,
};
