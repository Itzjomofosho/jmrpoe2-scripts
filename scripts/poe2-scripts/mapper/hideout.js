import { poe2, POE2Cache } from '../poe2_cache.js';
import { automationPauseReason } from '../core/combat/survival_breakers.js';
import {
  UI_PANEL_KIND,
  buildInteractPacket,
  buildOpenPortalPacket,
  buildTraversePacket,
  buildRevivePackets,
  buildSalvageItemPacket,
  buildCloseNpcTalkPacket,
  buildCloseUiPacket,
  buildGridPickUpItemPacket,
  buildGridPlaceItemPacket,
  buildUseItemOnItemPacket,
  sendPacketSafe,
  isValidServerEntityId,
} from '../core/packets.js';
import { isItemSalvageEligible } from '../quest/town_services.js';
import { needsTownHealWell, findTownHealingWell } from '../quest/interactions.js';
import { readAtlasGraph, scoreAtlasNode } from '../core/atlas_graph.js';
import {
  readAtlasRitualLineDetails,
  readAtlasRitualCandidateTable,
  predictRitualFrontier,
} from '../core/ritual_rite_predictor.js';
import { computeWaystoneYield, evaluateWaystoneLethalCombos } from '../core/poe2_intel_catalogs.js';
import {
  OFFSETS,
  getGameUi,
  findControlByName,
  isInGameMemorySafe,
  isUserPtr,
  r64,
  ru32,
  readStdWString,
  readActorChannelState,
} from '../core/offsets.js';
import { SessionLedger } from '../core/session_ledger.js';
import { resolveUnifiedBuildHazardProfile } from '../core/build_hazard_profile.js';
import { POE2_STAT_IDS } from '../generated/poe2_stat_ids.js';
import { EXCLUDED_MAP_NAMES, isNonMapArea, isHideoutArea, isExcludedAtlasMap } from '../generated/world_areas_db.js';
import {
  WAYSTONE_CLASSES,
  isTabletItem,
  getWaystoneTier,
  getTabletNameFromMetadata,
  isStashDumpKeep,
  isValuableByTaxonomy,
} from '../generated/item_taxonomy.js';
import { classifyModSlot, evaluateWaystoneModHazards } from '../generated/poe2_mod_index.js';
import {
  readInventory,
  readInventoryCached,
  freeSlots,
  firstFreeSlot,
  hasCursorItem,
  recoverCursorToBackpack,
  invalidateInventoryCache,
  getStashTabs,
  requestStashTab,
  moveByHandle,
  isSafeDepositTab,
  INV,
  POE2_PLAYER_INVENTORY_COUNT,
} from '../inventory.js';
import { goalArbiter } from '../core/goal_arbiter.js';
import { recordPacket } from '../core/wipe_forensics.js';
import { isItemInLockedCell } from '../core/inventory_locks.js';
import { stampWaystoneSnapshot } from '../map_audit.js';
import { MI } from '../movement_intents.js';
import { portalAbortedByDanger, DevicePortalReceipt } from '../core/nav/recovery_guards.js';
import { registerDeadlineShift, shiftTime } from '../core/session/clock.js';

const _completedMapPortals = new DevicePortalReceipt();
let _completedPortalInstance = '';
function _hideoutInstanceKey() {
  try {
    const ai = POE2Cache.getAreaInfo ? POE2Cache.getAreaInfo() : null;
    if (!ai || !isHideoutArea(String(ai.areaId || ''))) return '';
    return String(ai.areaId || '') + ':' + String(ai.areaInstance ?? ai.areaHash ?? '');
  } catch (_) {
    return '';
  }
}
import { S, STATE, MOV, HIDEOUT_SUSPEND_REASON, log, setState, resetMapper, registerResetHook } from './state.js';

export { isNonMapArea, isHideoutArea, EXCLUDED_MAP_NAMES, isExcludedAtlasMap };

const INTERACT_REACH = 18;
const DEVICE_SLOT_SYNC_WAIT_MS = 500;
const MAX_TABLET_RETRIES = 3;
const MAX_STASH_OPEN_RETRIES = 6;
const MAX_FULL_TAB_ITEM_RETRIES = 2;
const MAX_TAB_LOAD_RETRIES = 5;
const MAX_STASH_DUMP_OPS = 120;
const STASH_DUMP_TIMEOUT_MS = 90000;
const STASH_MOVE_PACE_MS = 280;
const DORYANI_ID_MAX_WAIT_MS = 3500;

const RITUAL_TIER_BONUS = Object.freeze({
  jackpot: 250,
  high: 150,
  good: 75,
  common: 20,
  S: 250,
  A: 150,
  B: 75,
  C: 20,
});
const MAX_RESTOCK_TAB_PROBES = 12;

let _visHideoutStashAt = 0;
let _visHideoutStashOpen = false;
let _lastDoryaniUiCheckAt = 0;
let _lastDoryaniUiState = { hasUi: false, vendorOpen: false, identifyOpen: false, identifyOptionEl: 0 };
let _doryaniOptionClicks = 0;
let _lastAtlasWaitPollAt = 0;
let _cachedMapDeviceAt = 0;
let _cachedMapDevice = null;
let _cachedPortalAt = 0;
let _cachedPortalArea = -1;
let _cachedPortal = null;
let _cachedStashAt = 0;
let _cachedStashArea = -1;
let _cachedStash = null;
let _restockBagAuditAt = 0;
let _restockBagAuditItems = null;
let _restockBagSafeCount = 0;
let _cursorRecoveryAttempts = 0;
let _lastCursorRecoveryAt = 0;
let _mapDeviceOpenAttempts = 0;
let _pendingDeviceTransfer = null;

let _restockState = {
  openTries: 0,
  openedAt: 0,
  lastOpenAt: 0,
  lastPullAt: 0,
  lastPulledHandle: 0,
  lastPulledAt: 0,
  pulled: 0,
  failedPulls: 0,
  requestedTabId: -1,
  requestedTabAt: 0,
  tabLoadTries: 0,
  requestedTabs: new Set(),
  failedTabs: new Set(),
};

function releaseMapperStashLock() {
  try {
    POE2Cache.releaseStashTransferLock?.('mapper');
  } catch (_) {}
}

function isHideoutStashPanelOpen(tabs) {
  if (!Array.isArray(tabs) || tabs.length === 0) return false;
  const hasExplicitVis = tabs.some((t) => t && typeof t.isVisible === 'boolean');
  if (hasExplicitVis && tabs.some((t) => t && t.isVisible === true)) return true;
  if (typeof poe2?.getVisibleInventories === 'function') {
    const now = Date.now();
    if (now < _visHideoutStashAt || now - _visHideoutStashAt >= 250) {
      _visHideoutStashAt = now;
      _visHideoutStashOpen = false;
      try {
        const vis = poe2.getVisibleInventories({ includeHidden: false }) || [];
        const tabInvIds = new Set();
        for (let i = 0; i < tabs.length; i++) {
          if (tabs[i]?.invId != null) tabInvIds.add(tabs[i].invId);
        }
        _visHideoutStashOpen = vis.some(
          (v) =>
            v && v.isVisible !== false && (v.inventoryId > POE2_PLAYER_INVENTORY_COUNT || tabInvIds.has(v.inventoryId))
        );
      } catch (_) {
        _visHideoutStashOpen = false;
      }
      if (!_visHideoutStashOpen) {
        try {
          const root = getGameUi(poe2);
          if (isUserPtr(root)) {
            const stashUi = findControlByName(poe2, root, /StashWindow|StashPanel|StashTab/i, {
              visibleOnly: true,
              maxNodes: 320,
            });
            if (isUserPtr(stashUi)) _visHideoutStashOpen = true;
          }
        } catch (_) {}
      }
    }
    return _visHideoutStashOpen;
  }
  try {
    const root = getGameUi(poe2);
    if (isUserPtr(root)) {
      const stashUi = findControlByName(poe2, root, /StashWindow|StashPanel|StashTab/i, {
        visibleOnly: true,
        maxNodes: 320,
      });
      if (isUserPtr(stashUi)) return true;
    }
  } catch (_) {}
  return !hasExplicitVis;
}

function isGuildOrFolderTab(tab) {
  if (!tab || typeof tab !== 'object') return true;
  if (tab.isGuild === true || tab.guild === true || tab.isGuildStash === true) return true;
  if (tab.isFolder === true || tab.folder === true || Number(tab.type) === 16) return true;
  if (
    Number(tab.type) === 2 ||
    tab.isMerchant === true ||
    tab.merchant === true ||
    tab.isTradeTab === true ||
    tab.isPublic === true ||
    tab.public === true
  ) {
    return true;
  }
  const probe = `${typeof tab.type === 'string' ? tab.type : ''} ${tab.typeName || ''} ${tab.stashType || ''} ${tab.flags || ''}`;
  return /guild|folder|merchant|market|trade|shop|public/i.test(probe);
}

function resetHideoutLocalState() {
  releaseMapperStashLock();
  try {
    POE2Cache.releaseInteraction?.('mapper');
  } catch (_) {}
  _visHideoutStashAt = 0;
  _visHideoutStashOpen = false;
  _lastDoryaniUiCheckAt = 0;
  _lastDoryaniUiState = { hasUi: false, vendorOpen: false, identifyOpen: false, identifyOptionEl: 0 };
  _doryaniOptionClicks = 0;
  _lastAtlasWaitPollAt = 0;
  _cachedMapDeviceAt = 0;
  _cachedMapDevice = null;
  _cachedPortalAt = 0;
  _cachedPortalArea = -1;
  _cachedPortal = null;
  _cachedStashAt = 0;
  _cachedStashArea = -1;
  _cachedStash = null;
  _restockBagAuditAt = 0;
  _restockBagAuditItems = null;
  _restockBagSafeCount = 0;
  _cursorRecoveryAttempts = 0;
  _lastCursorRecoveryAt = 0;
  _mapDeviceOpenAttempts = 0;
  _pendingDeviceTransfer = null;
  _restockState = {
    openTries: 0,
    openedAt: 0,
    lastOpenAt: 0,
    lastPullAt: 0,
    lastPulledHandle: 0,
    lastPulledAt: 0,
    pulled: 0,
    failedPulls: 0,
    requestedTabId: -1,
    requestedTabAt: 0,
    tabLoadTries: 0,
    requestedTabs: new Set(),
    failedTabs: new Set(),
  };
}
registerResetHook(resetHideoutLocalState);

function isWaystoneItem(it) {
  if (!it) return false;
  const cls = String(it.itemClass || '');
  if (WAYSTONE_CLASSES.has(cls) || cls === 'MapKey') return true;
  const meta = String(it.path || it.itemPath || it.metadata || '');
  const label = String(it.base || it.baseName || it.name || '');
  return /\bWaystone\b|\/Waystones?\/|\/Maps\/(?:MapKeyTier|EndgameMap)\d+/i.test(meta) || /\bWaystone\b/i.test(label);
}

function isPrecursorTabletItem(it) {
  if (!it) return false;
  const norm = {
    itemClass: it.itemClass,
    itemPath: it.path || it.itemPath || it.metadata || it.baseEntityPath || '',
    baseName: it.base || it.baseName || it.name || '',
  };
  if (isTabletItem(norm)) return true;
  const meta = `${norm.itemPath} ${norm.baseName}`;
  return /TowerAugment|Precursor.*Tablet|IncursionAugment/i.test(meta);
}

function isScrollOfWisdom(it) {
  if (!it) return false;
  const desc = `${it.base || it.baseName || it.name || ''} ${it.path || it.itemPath || it.metadata || ''}`;
  return /Scroll of Wisdom|CurrencyIdentification/i.test(desc);
}

function resolveItemModMeta(it) {
  const itAddr = it ? (it.addr ?? it.itemAddress ?? it.address) : 0;
  let modsInfo = null;
  if (itAddr && typeof poe2?.getItemMods === 'function') {
    try {
      modsInfo = poe2.getItemMods(itAddr);
    } catch (_) {
      modsInfo = null;
    }
  }
  const identified =
    it && it.identified !== undefined
      ? Boolean(it.identified)
      : it && it.isIdentified !== undefined
        ? Boolean(it.isIdentified)
        : modsInfo && modsInfo.identified !== undefined
          ? Boolean(modsInfo.identified)
          : true;
  const rarity = Number(it?.rarity ?? modsInfo?.rarity ?? 0);
  const corrupted = it && it.corrupted !== undefined ? Boolean(it.corrupted) : Boolean(modsInfo?.corrupted);
  return { modsInfo, identified, rarity, corrupted };
}

function hasCursorItemSafe() {
  try {
    const held = typeof hasCursorItem === 'function' && Boolean(hasCursorItem());
    if (!held) {
      _cursorRecoveryAttempts = 0;
    }
    return held;
  } catch (_) {
    return false;
  }
}

function tryRecoverHideoutCursor(now = Date.now()) {
  if (!hasCursorItemSafe()) return { cleared: true, exhausted: false };
  if (_cursorRecoveryAttempts >= 3) {
    return { cleared: false, exhausted: true };
  }
  if (_lastCursorRecoveryAt && now - _lastCursorRecoveryAt < 700) {
    return { cleared: false, exhausted: false };
  }
  _lastCursorRecoveryAt = now;
  _cursorRecoveryAttempts++;
  try {
    if (typeof recoverCursorToBackpack === 'function') {
      const res = recoverCursorToBackpack({ preferGridPlace: true });
      if (res && res.ok) {
        log(`[Hideout] Recovered stuck cursor item to backpack (${res.method || 'grid'})`);
        return { cleared: !hasCursorItemSafe(), exhausted: false };
      }
    }
  } catch (_) {}
  return { cleared: !hasCursorItemSafe(), exhausted: _cursorRecoveryAttempts >= 3 };
}

function isMapDeviceAlreadySlotted(preReadMapInv = null) {
  try {
    const devInv = preReadMapInv || (readInventoryCached ? readInventoryCached(INV.MAP) : readInventory(INV.MAP));
    const items = devInv?.items || [];
    for (let i = 0; i < items.length; i++) {
      if (isWaystoneItem(items[i])) return true;
    }
  } catch (_) {}
  return false;
}

export function interactWithEntity(entity) {
  if (!entity || !isValidServerEntityId(entity.id)) return false;
  if (POE2Cache.inLoadingTransition || (poe2 && !isInGameMemorySafe(poe2))) return false;
  const ai = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  if (ai && ai.isLoaded === false) return false;
  if (hasCursorItemSafe()) return false;
  const gx = Number.isFinite(entity.gridX) ? entity.gridX : entity.x;
  const gy = Number.isFinite(entity.gridY) ? entity.gridY : entity.y;
  if (!Number.isFinite(gx) || !Number.isFinite(gy)) return false;
  const pkt = buildInteractPacket(entity.id, Math.round(gx), Math.round(gy));
  if (!pkt) return false;
  if (typeof POE2Cache.claimInteraction === 'function' && !POE2Cache.claimInteraction('mapper', entity.id, 600)) {
    return false;
  }
  const ok = Boolean(sendPacketSafe(poe2, pkt));
  if (!ok && typeof POE2Cache.releaseInteraction === 'function') {
    POE2Cache.releaseInteraction('mapper');
  }
  return ok;
}

const MAP_DEVICE_2X2_SLOTS = Object.freeze([
  Object.freeze({ x: 0, y: 0 }),
  Object.freeze({ x: 1, y: 0 }),
  Object.freeze({ x: 0, y: 1 }),
  Object.freeze({ x: 1, y: 1 }),
]);

function findFreeMapDeviceCell(kind) {
  try {
    const free = typeof firstFreeSlot === 'function' ? firstFreeSlot(1, 1, INV.MAP) : null;
    if (free && free.x >= 0 && free.x <= 1 && free.y >= 0 && free.y <= 1) return free;
  } catch (_) {}
  if (kind === 'waystone') return MAP_DEVICE_2X2_SLOTS[0];
  const idx = Math.min(3, Math.max(1, (S.hideoutPrecursorsPlaced || 0) + 1));
  return MAP_DEVICE_2X2_SLOTS[idx];
}

function startGridTransferToMapDevice(kind, item, label, now) {
  if (!item || !item.handle || typeof poe2?.sendPacket !== 'function') return false;
  const pkt = buildGridPickUpItemPacket(INV.MAIN, item.handle);
  if (!pkt || !sendPacketSafe(poe2, pkt)) return false;
  _pendingDeviceTransfer = {
    kind,
    handle: item.handle,
    handleKey: item.handleKey || String(item.handle),
    label: label || kind,
    pickedAt: now,
    placeAttempts: 0,
  };
  if (typeof invalidateInventoryCache === 'function') invalidateInventoryCache();
  return true;
}

function tryAdvancePendingDeviceTransfer(kind, now) {
  const tr = _pendingDeviceTransfer;
  if (!tr) return { handled: false, completed: false, failed: false, transfer: null };
  if (tr.kind !== kind || now - tr.pickedAt > 3000) {
    _pendingDeviceTransfer = null;
    return { handled: false, completed: false, failed: true, transfer: tr };
  }
  const onCursor = hasCursorItemSafe();
  if (!onCursor) {
    if (tr.placeAttempts > 0) {
      _pendingDeviceTransfer = null;
      return { handled: true, completed: true, failed: false, transfer: tr };
    }
    if (now - tr.pickedAt < 900) {
      return { handled: true, completed: false, failed: false, transfer: tr };
    }
    _pendingDeviceTransfer = null;
    return { handled: false, completed: false, failed: true, transfer: tr };
  }
  if (tr.placeAttempts >= 3) {
    _pendingDeviceTransfer = null;
    return { handled: false, completed: false, failed: true, transfer: tr };
  }
  const slot = findFreeMapDeviceCell(kind);
  const pkt = buildGridPlaceItemPacket(INV.MAP, slot.x, slot.y, 0);
  tr.placeAttempts++;
  S.hideoutLastActionTime = now;
  if (pkt && sendPacketSafe(poe2, pkt)) {
    if (typeof invalidateInventoryCache === 'function') invalidateInventoryCache();
  }
  return { handled: true, completed: false, failed: false, transfer: tr };
}

export function ctrlClickMainItem(item) {
  if (!item || !item.handle) return false;
  if (POE2Cache.inLoadingTransition || (poe2 && !isInGameMemorySafe(poe2))) return false;
  if (hasCursorItemSafe()) return false;
  try {
    if (typeof poe2?.discoverInventoryContexts === 'function') {
      poe2.discoverInventoryContexts();
    }
    if (typeof poe2?.ctrlClickItem === 'function') {
      const ok = Boolean(poe2.ctrlClickItem(INV.MAIN, item.handle));
      if (ok) {
        recordPacket('ctrlClick', { invId: INV.MAIN, handle: item.handle });
        if (typeof invalidateInventoryCache === 'function') invalidateInventoryCache();
      }
      return ok;
    }
  } catch (err) {
    log(`[Hideout] ctrlClickMainItem failed: ${err?.message || err}`);
  }
  return false;
}

const NON_CLICKABLE_PORTAL_RX =
  /Portal\s*(?:Platform|Blocker|Marker|Pad|Pedestal|Beam|Ring|Effect)|SanctumTrial\/Hazards|MapDevicePortalFX/i;
const MTX_TOWN_PORTAL_RX = /(?:^|[/\\])town_portals[/\\]/i;
const ACT3_TIME_PORTAL_RX = /3_12[/\\]objects[/\\]timeportal|3_town[/\\]objects[/\\]townpastportal/i;

function isSekhemaPortalHazard(e) {
  const nm = String(e?.baseEntityPath || e?.path || e?.name || '');
  const rn = String(e?.renderName || '');
  return NON_CLICKABLE_PORTAL_RX.test(nm) || NON_CLICKABLE_PORTAL_RX.test(rn);
}

function isSpecialClickablePortal(e) {
  const rawPath = String(e?.baseEntityPath || e?.path || e?.name || '').toLowerCase();
  if (!rawPath || rawPath.includes('portaleffect')) return false;
  return MTX_TOWN_PORTAL_RX.test(rawPath) || ACT3_TIME_PORTAL_RX.test(rawPath);
}

export function countActiveMapPortals(player, maxDistance = 240) {
  if (!player) return { count: 0, nearest: null, portalsLockedOut: true };
  try {
    let best = null;
    let bestD = Infinity;
    let count = 0;
    const ents =
      POE2Cache.getEntities({
        nameContains: 'Portal',
        lightweight: true,
        includeTileEntities: true,
        maxDistance,
      }) || [];
    for (let i = 0; i < ents.length; i++) {
      const e = ents[i];
      if (!e || !isValidServerEntityId(e.id) || e.isLocalPlayer) continue;
      if (!Number.isFinite(e.gridX) || !Number.isFinite(e.gridY)) continue;
      if (e.isTargetable === false || e.isHostile === true || e.reaction === 1 || e.reaction === 2) continue;
      if (
        e.entityType === 'Monster' ||
        e.entityType === 'MonsterFriendly' ||
        e.entitySubtype === 'MonsterFriendly' ||
        e.entityType === 'NPC' ||
        e.entityType === 'Npc' ||
        e.entityType === 'Player'
      ) {
        continue;
      }
      if (isSekhemaPortalHazard(e)) continue;
      if (e.entityType === 'Effect' && !isSpecialClickablePortal(e)) continue;
      if (S._wsPreexistingPortalIds && S._wsPreexistingPortalIds.has(e.id)) continue;
      if (
        _completedPortalInstance &&
        _completedMapPortals.isCompletedPortal(e.id) &&
        _hideoutInstanceKey() === _completedPortalInstance
      ) {
        continue;
      }
      count++;
      const d = Math.hypot(e.gridX - player.gridX, e.gridY - player.gridY);
      if (d < bestD) {
        bestD = d;
        best = e;
      }
    }
    S.portalsRemaining = count;
    return { count, nearest: best, portalsLockedOut: count === 0 };
  } catch (_) {
    return { count: 0, nearest: null, portalsLockedOut: true };
  }
}

export function findActiveMapPortal(player, maxDistance = 240) {
  return countActiveMapPortals(player, maxDistance).nearest;
}

function findActiveMapPortalThrottled(player, maxDistance = 240, now = Date.now()) {
  const ac = typeof POE2Cache.getAreaChangeCount === 'function' ? POE2Cache.getAreaChangeCount() : -1;
  const preExcluded = _cachedPortal && S._wsPreexistingPortalIds && S._wsPreexistingPortalIds.has(_cachedPortal.id);
  if (
    !preExcluded &&
    _cachedPortalAt > 0 &&
    _cachedPortalArea === ac &&
    now > _cachedPortalAt &&
    now - _cachedPortalAt < 250
  ) {
    return _cachedPortal;
  }
  const found = findActiveMapPortal(player, maxDistance);
  _cachedPortal = found;
  _cachedPortalAt = now;
  _cachedPortalArea = ac;
  return found;
}

function pickNearestValidEntity(ents, player) {
  let best = null;
  let bestD = Infinity;
  for (let i = 0; i < ents.length; i++) {
    const e = ents[i];
    if (!e || !isValidServerEntityId(e.id) || e.isLocalPlayer) continue;
    if (!Number.isFinite(e.gridX) || !Number.isFinite(e.gridY)) continue;
    const d = player ? Math.hypot(e.gridX - player.gridX, e.gridY - player.gridY) : 0;
    if (d < bestD) {
      bestD = d;
      best = e;
    }
  }
  return best;
}

export function findMapDeviceEntity(player) {
  try {
    const primary =
      POE2Cache.getEntities({
        nameContains: 'MapDevice',
        lightweight: true,
        includeTileEntities: true,
        maxDistance: 240,
      }) || [];
    const bestPrimary = pickNearestValidEntity(primary, player);
    if (bestPrimary) return bestPrimary;

    const alt =
      POE2Cache.getEntities({
        nameContains: 'AtlasDevice',
        lightweight: true,
        includeTileEntities: true,
        maxDistance: 240,
      }) || [];
    return pickNearestValidEntity(alt, player);
  } catch (_) {
    return null;
  }
}

function findDoryaniEntity(player) {
  try {
    const ents = POE2Cache.getEntities({ nameContains: 'Doryani', lightweight: true, maxDistance: 240 }) || [];
    return pickNearestValidEntity(ents, player);
  } catch (_) {
    return null;
  }
}

export function sendAtlasTraverse(actX, actY) {
  if (!Number.isFinite(actX) || !Number.isFinite(actY)) return false;
  const pkt = buildTraversePacket(actX, actY);
  if (!pkt) return false;
  return sendPacketSafe(poe2, pkt);
}

export const WAYSTONE_BREAKER_RULES = Object.freeze([
  {
    id: 'Reflect',
    rx: /reflects?\s+\d+%\s+of\s+(?:physical|elemental)\s+damage|reflect/i,
    reason: 'Damage Reflect',
    applies: () => true,
  },
  {
    id: 'CannotRegen',
    rx: /players\s+cannot\s+regenerate\s+life,\s*mana\s+or\s+energy\s+shield|cannot\s*regenerate|CannotRegenerate|NoLifeOrEnergyShieldRegen|MapPlayerNoRegen/i,
    reason: 'Cannot Regenerate',
    applies: () => true,
  },
  {
    id: 'ReducedRecovery',
    rx: /(?:\d+%\s+)?less\s+recovery\s+rate\s+of\s+life\s+and\s+energy\s+shield|reduced\s*recovery|ReducedRecovery|LessRecoveryRate|MapPlayerRecoveryRate/i,
    reason: 'Reduced Recovery Rate',
    applies: (fp) => !fp || fp.esRecovery || fp.ci,
  },
  {
    id: 'StealCharges',
    rx: /monsters\s+steal\s+power,\s*frenzy\s+and\s+endurance\s+charges|steal.*charges|StealCharges/i,
    reason: 'Monsters Steal Charges',
    applies: () => true,
  },
  {
    id: 'Overwhelm',
    rx: /monsters\s+overwhelm\s+\d+%\s+physical\s+damage\s+reduction|OverwhelmPhysical|MapMonsterArmourBreak/i,
    reason: 'Monsters Overwhelm Armour',
    applies: (fp) => Boolean(fp?.armour),
  },
  {
    id: 'NoLeech',
    rx: /monsters\s+cannot\s+be\s+leeched\s+from|CannotBeLeeched/i,
    reason: 'No Leech',
    applies: (fp) => !fp?.minion,
  },
  {
    id: 'Enfeeble',
    rx: /MapPlayerEnfeeble|curse.*enfeeble|\bEnfeeble\b/i,
    reason: 'Curse: Enfeeble',
    applies: (_fp, opts) => Boolean(opts?.vetoEnfeeble ?? S.settings.vetoEnfeeble),
  },
  {
    id: 'CooldownRecovery',
    rx: /MapPlayerCooldownRecovery|less\s+cooldown\s+recovery|CooldownRecovery/i,
    reason: 'Less Cooldown Recovery Rate',
    applies: (_fp, opts) => Boolean(opts?.vetoLessCooldown ?? S.settings.vetoLessCooldown),
  },
]);

function getModNumericValue(modLine, idx = 0) {
  if (!modLine || typeof modLine !== 'object') return undefined;
  const legacyKey = idx === 0 ? 'value0' : idx === 1 ? 'value1' : null;
  if (legacyKey && modLine[legacyKey] !== undefined && modLine[legacyKey] !== null) {
    return modLine[legacyKey];
  }
  if (Array.isArray(modLine.statValues) && modLine.statValues[idx] !== undefined && modLine.statValues[idx] !== null) {
    return modLine.statValues[idx];
  }
  return undefined;
}

function formatModEntry(modLine) {
  if (typeof modLine === 'string') return modLine;
  if (!modLine || typeof modLine !== 'object') return '';
  if (typeof modLine.text === 'string' && modLine.text) return modLine.text;
  if (typeof modLine.description === 'string' && modLine.description) return modLine.description;
  if (modLine.name) {
    const raw0 = getModNumericValue(modLine, 0);
    const raw1 = getModNumericValue(modLine, 1);
    const v0 = raw0 !== undefined ? ` ${raw0}` : '';
    const v1 = raw1 !== undefined ? ` ${raw1}` : '';
    return `${modLine.name}${v0}${v1}`.trim();
  }
  return '';
}

function extractModKey(modLine) {
  if (typeof modLine === 'string') return modLine.trim();
  if (!modLine || typeof modLine !== 'object') return '';
  return String(modLine.name || modLine.id || modLine.text || '').trim();
}

function readPlayerStatsForFingerprint(playerOverride) {
  let p = playerOverride;
  let stats = null;
  if (!p) {
    try {
      p = POE2Cache.getPlayer ? POE2Cache.getPlayer() : poe2.getLocalPlayer?.();
    } catch (_) {
      p = null;
    }
    try {
      stats = typeof POE2Cache?.getStatMap === 'function' ? POE2Cache.getStatMap() : null;
    } catch (_) {
      stats = null;
    }
  } else if (p.stats && typeof p.stats === 'object') {
    stats = p.stats;
  } else {
    stats = {};
    const ingest = (arr) => {
      if (!Array.isArray(arr)) return;
      for (let i = 0; i < arr.length; i++) {
        const r = arr[i];
        const k = r?.id ?? r?.key;
        if (k !== undefined && Number.isFinite(Number(r.value))) stats[k] = Number(r.value);
      }
    };
    ingest(p.statsFromItems);
    ingest(p.statsFromBuffs);
  }
  return { p, stats: stats || p?.stats || {} };
}

function lookupStatFromSource(stats, id) {
  if (stats instanceof Map) {
    return stats.has(id) ? stats.get(id) : undefined;
  }
  return stats[id];
}

function readFingerprintedStat(stats, statName, fallbackId) {
  if (!stats || typeof stats !== 'object') return undefined;
  const liveId =
    POE2Cache && typeof POE2Cache.resolveStatId === 'function'
      ? POE2Cache.resolveStatId(statName, fallbackId)
      : fallbackId;
  const vLive = lookupStatFromSource(stats, liveId);
  if (vLive !== undefined) return vLive;
  if (liveId !== fallbackId) {
    const vFallback = lookupStatFromSource(stats, fallbackId);
    if (vFallback !== undefined) return vFallback;
  }
  return undefined;
}

function mergeHazardBuildProfile(playerOverride, stats, ci, spirit) {
  const prev = S._lastBuildFingerprint;
  let haz = null;
  if (typeof POE2Cache.getBuildHazardProfile === 'function') {
    try {
      haz = POE2Cache.getBuildHazardProfile(playerOverride || null);
    } catch (_) {
      haz = null;
    }
  }
  const hasHazSkills = Array.isArray(haz?.damageTypes) && haz.damageTypes.length > 0;
  const damageTypes = hasHazSkills ? haz.damageTypes : Array.isArray(prev?.damageTypes) ? prev.damageTypes : [];
  const crit = hasHazSkills
    ? Boolean(haz?.isCrit || haz?.crit)
    : Boolean(haz?.isCrit || haz?.crit || prev?.crit || prev?.isCrit);
  const hasPopulatedStats =
    stats instanceof Map
      ? stats.size > 0
      : Boolean(stats && typeof stats === 'object' && Object.keys(stats).length > 0);
  const lowChaosRes =
    !ci &&
    (hasPopulatedStats
      ? Boolean(haz?.isLowChaosRes || haz?.lowChaosRes)
      : Boolean(haz?.isLowChaosRes || haz?.lowChaosRes || prev?.lowChaosRes || prev?.isLowChaosRes));
  const isMinion = Boolean(spirit >= 150 || haz?.isMinion || prev?.minion || prev?.isMinion);
  return { damageTypes, crit, lowChaosRes, isMinion };
}

export function fingerprintBuild(playerOverride) {
  const { p, stats } = readPlayerStatsForFingerprint(playerOverride);

  const maxLife = Number(
    p?.healthMax ??
      p?.maxHp ??
      p?.maxLife ??
      readFingerprintedStat(stats, 'maximum_life', POE2_STAT_IDS.MAX_LIFE) ??
      1000
  );
  const maxEs = Number(
    p?.esMax ?? p?.maxEs ?? readFingerprintedStat(stats, 'maximum_energy_shield', POE2_STAT_IDS.MAX_ES) ?? 0
  );
  const armour = Number(readFingerprintedStat(stats, 'armour', POE2_STAT_IDS.ARMOUR) ?? p?.armour ?? 0);
  const evasion = Number(readFingerprintedStat(stats, 'evasion_rating', POE2_STAT_IDS.EVASION) ?? p?.evasion ?? 0);
  const spirit = Number(readFingerprintedStat(stats, 'spirit', POE2_STAT_IDS.SPIRIT) ?? 0);

  const ci = maxLife <= 1;
  const esRecovery = ci || maxEs >= maxLife * 0.45;
  const { damageTypes, crit, lowChaosRes, isMinion } = mergeHazardBuildProfile(playerOverride, stats, ci, spirit);
  const unified = !playerOverride
    ? resolveUnifiedBuildHazardProfile({
        liveProfile: {
          isCI: ci,
          ci,
          isES: esRecovery,
          esRecovery,
          isLowChaosRes: lowChaosRes,
          isMinion,
          isCrit: crit,
          crit,
          damageTypes,
        },
      })
    : null;
  const effCI = unified && unified.hasOverrides ? unified.isCI : ci;
  const effES = unified && unified.hasOverrides ? unified.isES : esRecovery;
  const effLowChaosRes = unified && unified.hasOverrides ? unified.isLowChaosRes : lowChaosRes;
  const effMinion = unified && unified.hasOverrides ? unified.isMinion : isMinion;
  const fp = {
    ci: effCI,
    isCI: effCI,
    esRecovery: effES,
    isES: effES,
    armour: armour >= 1200,
    evasion: evasion >= 1200,
    isEvasion: evasion >= 1200,
    minion: effMinion,
    isMinion: effMinion,
    crit,
    isCrit: crit,
    lowChaosRes: effLowChaosRes,
    isLowChaosRes: effLowChaosRes,
    damageTypes,
    maxLife,
    maxEs,
    armourVal: armour,
    evasionVal: evasion,
    _sharedOverrides: unified && unified.hasOverrides ? unified : null,
  };
  S._lastBuildFingerprint = fp;
  return fp;
}

function estimateWaystoneRevives(item, modsInfo, rawMods, mods) {
  if (Number.isFinite(item.revives)) return item.revives;
  if (Number.isFinite(item.revivesRemaining)) return item.revivesRemaining;
  if (Number.isFinite(modsInfo?.revives)) return modsInfo.revives;
  if (Number.isFinite(modsInfo?.revivesRemaining)) return modsInfo.revivesRemaining;

  const revLine = mods.find((l) => /revive/i.test(l));
  if (revLine) {
    const m = revLine.match(/(\d+)/);
    return m ? parseInt(m[1], 10) : 1;
  }

  let knownSuffixes = 0;
  let unknownMods = 0;
  for (let i = 0; i < rawMods.length; i++) {
    const key = extractModKey(rawMods[i]);
    if (!key) continue;
    const slot = classifyModSlot(key);
    if (slot === 'suffix') knownSuffixes++;
    else if (slot === 'unknown') unknownMods++;
  }
  const estimatedSuffixes = knownSuffixes + Math.ceil(unknownMods / 2);
  return Math.max(1, 6 - estimatedSuffixes);
}

function checkWaystonePolicyBreakers(rarity, identified, corrupted) {
  const breakers = [];
  if (S.settings.waystoneIdentifiedOnly !== false && rarity >= 1 && !identified) {
    breakers.push('Unidentified');
  }
  const disallowed =
    (rarity === 0 && S.settings.waystoneRarityNormal === false) ||
    (rarity === 1 && S.settings.waystoneRarityMagic === false) ||
    (rarity === 2 && S.settings.waystoneRarityRare === false) ||
    (rarity >= 3 && S.settings.waystoneRarityUnique === false);
  if (disallowed) breakers.push('RarityDisallowed');
  if (S.settings.waystoneCorruptedOnly && !corrupted) breakers.push('RequiresCorrupted');
  if (S.settings.waystoneNonCorruptedOnly && corrupted) breakers.push('Corrupted');
  return breakers;
}

function _buildWaystoneModHazardOpts(fp, opts) {
  const sharedOvr = fp && fp._sharedOverrides ? fp._sharedOverrides : null;
  const pick = (k) => (opts && opts[k] !== undefined ? opts[k] : sharedOvr ? sharedOvr[k] : undefined);
  return {
    buildIsCI: Boolean(fp?.ci),
    vetoEnfeeble: Boolean(opts?.vetoEnfeeble ?? sharedOvr?.vetoEnfeeble ?? S.settings.vetoEnfeeble),
    vetoLessCooldown: Boolean(opts?.vetoLessCooldown ?? sharedOvr?.vetoLessCooldown ?? S.settings.vetoLessCooldown),
    vetoMinusMaxRes: pick('vetoMinusMaxRes'),
    vetoElePen: pick('vetoElePen'),
    vetoNoRegen: pick('vetoNoRegen'),
    vetoBurningGround: pick('vetoBurningGround'),
    vetoChaosDmg: pick('vetoChaosDmg'),
    vetoTempChains: pick('vetoTempChains'),
    vetoEleReflect: pick('vetoEleReflect'),
    vetoPhysReflect: pick('vetoPhysReflect'),
    vetoNoLeech: pick('vetoNoLeech'),
  };
}

function collectWaystoneHazardBreakers(rawMods, fp, opts) {
  const breakers = [];
  if (S.settings.waystoneRiskAuditEnabled === false) {
    return { breakers, cautionCount: 0, hazards: [] };
  }

  let minusMaxRes = 0;
  let hasNumericMaxRes = false;

  for (let i = 0; i < rawMods.length; i++) {
    const modEntry = rawMods[i];
    const line = formatModEntry(modEntry).trim();
    if (!line) continue;

    for (let ri = 0; ri < WAYSTONE_BREAKER_RULES.length; ri++) {
      const rule = WAYSTONE_BREAKER_RULES[ri];
      if (rule.rx.test(line) && rule.applies(fp, opts)) {
        breakers.push(rule.id);
      }
    }

    const m = line.match(/-\s*(\d+)%\s*to\s*all\s*maximum\s*resistances/i);
    if (m) {
      hasNumericMaxRes = true;
      minusMaxRes += parseInt(m[1], 10) || 0;
    } else if (modEntry && typeof modEntry === 'object' && /MaxRes/i.test(String(modEntry.name || ''))) {
      const val = Math.abs(Number(getModNumericValue(modEntry, 0) || 0));
      if (val > 0) {
        hasNumericMaxRes = true;
        minusMaxRes += val;
      }
    }
  }
  if (minusMaxRes >= 12) breakers.push(`MinusMaxRes(${minusMaxRes}%)`);

  const hazardEval = evaluateWaystoneModHazards(rawMods, _buildWaystoneModHazardOpts(fp, opts));

  for (let i = 0; i < hazardEval.hazards.length; i++) {
    const h = hazardEval.hazards[i];
    if (h.severity !== 'VETO') continue;
    if (h.key === 'minusMaxRes' && hasNumericMaxRes && minusMaxRes < 12 && opts?.vetoMinusMaxRes !== true) {
      continue;
    }
    if (h.key === 'noRegen' && fp && !fp.esRecovery && !fp.ci && opts?.vetoNoRegen === false) {
      continue;
    }
    breakers.push(h.key);
  }

  const comboEval = evaluateWaystoneLethalCombos(rawMods);
  if (opts?.vetoLethalCombos !== false && comboEval.hasLethalCombo) {
    for (let c = 0; c < comboEval.combos.length; c++) {
      if (comboEval.combos[c].bonus >= 30) {
        breakers.push(`Combo:${comboEval.combos[c].id}`);
      }
    }
  }

  return {
    breakers,
    cautionCount: hazardEval.cautionCount + (!comboEval.hasLethalCombo ? comboEval.combos.length : 0),
    hazards: hazardEval.hazards,
    combos: comboEval.combos,
  };
}

export function auditWaystone(item, opts = {}) {
  if (!item) return { safe: false, tier: 0, revives: 0, score: -999, breakers: ['missing_item'], mods: [] };

  const fp = opts.buildFingerprint || fingerprintBuild(opts.player);
  const minRevives = Number.isFinite(opts.minRevives) ? opts.minRevives : Number(S.settings.minWaystoneRevives ?? 1);
  const minTier = Number.isFinite(opts.minTier) ? opts.minTier : Number(S.settings.minWaystoneTier || 1);
  const maxTier = Number.isFinite(opts.maxTier) ? opts.maxTier : Number(S.settings.maxWaystoneTier || 16);

  const tier = getWaystoneTier({
    ...item,
    baseName: item.base ?? item.baseName ?? item.name,
    fullName: item.fullName ?? item.name ?? item.base ?? item.baseName,
  });

  const { modsInfo, identified, rarity, corrupted } = resolveItemModMeta(item);
  let rawMods = Array.isArray(item.explicitMods) ? item.explicitMods.slice() : [];
  if (rawMods.length === 0 && modsInfo && Array.isArray(modsInfo.explicitMods)) {
    rawMods = modsInfo.explicitMods.slice();
  }
  const mods = rawMods.map(formatModEntry).filter(Boolean);
  const revives = estimateWaystoneRevives(item, modsInfo, rawMods, mods);

  const policyBreakers = checkWaystonePolicyBreakers(rarity, identified, corrupted);
  const { breakers: hazardBreakers, cautionCount, hazards } = collectWaystoneHazardBreakers(rawMods, fp, opts);

  const tierOk = tier > 0 ? tier >= minTier && tier <= maxTier : minTier <= 1;
  const reviveOk = revives >= minRevives;
  const uniqueBreakers = [...new Set([...policyBreakers, ...hazardBreakers])];
  const safe = tierOk && reviveOk && uniqueBreakers.length === 0;

  const yieldInfo = computeWaystoneYield(rawMods.length > 0 ? rawMods : mods);
  let modBonus = Math.min(240, Math.round(yieldInfo.yieldScore * 0.6));
  if (modBonus === 0) {
    for (let i = 0; i < mods.length; i++) {
      if (/quantity|rarity|pack\s+size|rare\s+monsters|MapPackSize|MapItemDrop/i.test(String(mods[i]))) modBonus += 8;
    }
  }
  const potencyPenalty =
    yieldInfo.monsterPotency > 40 ? Math.min(80, Math.round((yieldInfo.monsterPotency - 40) * 0.8)) : 0;
  const score =
    (safe ? 1000 : -1000) +
    tier * 50 +
    modBonus +
    revives * 12 -
    cautionCount * 25 -
    potencyPenalty -
    uniqueBreakers.length * 400;

  const result = {
    safe,
    tier,
    revives,
    rarity,
    identified,
    corrupted,
    modCount: mods.length,
    breakers: uniqueBreakers,
    hazards,
    yieldInfo,
    score,
    mods,
    tierOk,
    reviveOk,
    fingerprint: fp,
  };
  if (opts._updateLastAudit !== false) {
    S._lastWaystoneAudit = result;
  }
  return result;
}

export function pickBestWaystone(itemsOrInv, opts = {}) {
  const list = Array.isArray(itemsOrInv) ? itemsOrInv : itemsOrInv?.items || [];
  const audited = [];
  const vetoed = [];
  const innerOpts = { ...opts, _updateLastAudit: false };
  for (let i = 0; i < list.length; i++) {
    const it = list[i];
    if (!it || !isWaystoneItem(it)) continue;
    const res = auditWaystone(it, innerOpts);
    if (res.safe) audited.push({ item: it, audit: res });
    else vetoed.push({ item: it, audit: res });
  }
  audited.sort(
    (a, b) => b.audit.score - a.audit.score || b.audit.tier - a.audit.tier || b.audit.revives - a.audit.revives
  );
  if (audited.length > 0) {
    const win = audited[0];
    S._lastWaystoneAudit = win.audit;
    const fp = win.audit.fingerprint;
    const profile = fp?.ci ? 'CI' : fp?.armour ? 'Armour' : fp?.evasion ? 'Evasion' : 'Generic';
    stampWaystoneSnapshot({
      name: win.item.base || win.item.baseName || win.item.name || 'Waystone',
      tier: win.audit.tier,
      rarity: win.audit.rarity,
      revives: win.audit.revives,
      profile,
      allowed: true,
      vetoReasons: [],
      explicitMods: win.audit.mods,
    });
    return win.item;
  }
  if (vetoed.length > 0) {
    const v = vetoed[0];
    S._lastWaystoneAudit = v.audit;
    stampWaystoneSnapshot({
      name: v.item.base || v.item.baseName || v.item.name || 'Waystone',
      tier: v.audit.tier,
      rarity: v.audit.rarity,
      revives: v.audit.revives,
      allowed: false,
      vetoReasons: v.audit.breakers.length
        ? v.audit.breakers
        : [!v.audit.reviveOk ? 'low_revives' : 'tier_out_of_range'],
      explicitMods: v.audit.mods,
    });
  }
  return null;
}

export function tryHandleDeathReturn(player, now = Date.now()) {
  if (!player || POE2Cache.inLoadingTransition) return false;
  if (S.settings.releaseOnDeath === false) return false;

  const inGameSafe = !poe2 || isInGameMemorySafe(poe2);

  const isExplicitlyDead = player.isAlive === false || player.isDead === true;
  if (!inGameSafe || !isExplicitlyDead) {
    S.deathHealthZeroAt = 0;
    if (inGameSafe && player.isAlive === true && player.isDead !== true && S.deathPendingHideoutReset) {
      S.deathPendingHideoutReset = false;
      S.lastRespawnAt = now;
      S.arenaSealLatchedAt = 0;
      S.bossArenaSealed = false;
      S.currentPath = [];
      S.pathIndex = 0;
      MI.reset();
      goalArbiter.reset();
    }
    return false;
  }

  if (!S.deathHealthZeroAt) {
    S.deathHealthZeroAt = now;
    S.arenaSealLatchedAt = 0;
    S.bossArenaSealed = false;
    try {
      SessionLedger.recordDeath(now);
    } catch (_) {}
    return true;
  }
  if (now - S.deathHealthZeroAt < 1200) return true;
  if (now - S.deathReturnTriggeredAt < 3500) return true;

  S.deathReturnTriggeredAt = now;
  const pkts = buildRevivePackets();
  for (let i = 0; i < pkts.length; i++) {
    sendPacketSafe(poe2, pkts[i]);
  }
  S.deathPendingHideoutReset = true;
  log('[Death] Sent PoE2 1.0 revive sequence (0x0077 + 0x018A)');
  return true;
}

const _hoChanScratch = {};

function isPortalCastInFlight(player, now) {
  if (!player) return false;
  const actName = `${player.actionSkillName || ''} ${player.currentActionName || ''} ${player.animationName || ''}`;
  if (/portal/i.test(actName) && (player.hasActiveAction === true || player.isAnimationPlaying === true)) {
    return true;
  }
  const withinCastWindow = Boolean(S.mapCompleteOpenPortalLastAt && now - S.mapCompleteOpenPortalLastAt < 4000);
  if (withinCastWindow && isUserPtr(player.actorComponentPtr)) {
    try {
      const ch = readActorChannelState(poe2, player.actorComponentPtr, _hoChanScratch);
      if (ch && ch.isUsingAbility) return true;
    } catch (_) {}
  }
  return false;
}

export function completedMapPortalMemory() {
  return _completedMapPortals;
}

export function mapCompleteBossDanger(player) {
  if (!player || S.bossDead || !S.bossFound) return false;
  const bx = Number(S.bossGridX);
  const by = Number(S.bossGridY);
  if (!(bx > 0 && by > 0)) return false;
  const bossDist = Math.hypot(bx - player.gridX, by - player.gridY);
  const portal = _cachedPortal;
  const portalDist = portal ? Math.hypot(portal.gridX - player.gridX, portal.gridY - player.gridY) : NaN;
  return portalAbortedByDanger({
    bossDist,
    portalDist,
    loading: Boolean(POE2Cache.inLoadingTransition),
  });
}

export function handleMapComplete(player, now) {
  if (!player) return false;
  if (POE2Cache.inLoadingTransition || player.isAlive === false || player.isDead === true) {
    MI.release('complete');
    return false;
  }

  if (S.settings.mapCompleteAutoReturnToHideout === false) {
    MI.release('complete');
    S.statusMessage = 'Map Complete (auto-return disabled)';
    return true;
  }

  if (S.mapCompleteFailedAt && now - S.mapCompleteFailedAt < 10000) {
    MI.hold(MOV.complete);
    S.statusMessage = 'Map Complete: portal return paused (retry cooldown)';
    return true;
  }

  if (!S.mapCompleteFlowStartTime) {
    S.mapCompleteFlowStartTime = now;
    S.mapCompletePortalInteractAttempts = 0;
    S.mapCompleteOpenPortalAttempts = 0;
    S._mapCompleteStallCasts = 0;
    S.mapCompletePortalInteractLastAt = 0;
    S.mapCompleteOpenPortalLastAt = 0;
    S.mapCompleteFailedAt = 0;
    S._mapCompleteSawPortalDuringCast = false;
    S._mapCompleteWalkStartAt = 0;
    S._mapCompleteWalkMinDist = Infinity;
    S._mapCompleteWalkPortalId = 0;
  }

  const searchR = Number(S.settings.mapCompletePortalSearchRadius || 260);
  const portal = findActiveMapPortalThrottled(player, Math.max(140, searchR), now);
  const castingPortal = isPortalCastInFlight(player, now);
  if (portal) {
    S._mapCompleteSawPortalDuringCast = true;
  }

  if (castingPortal) {
    MI.hold(MOV.complete);
    S.statusMessage = portal
      ? 'Map Complete: waiting for portal cast to finish...'
      : 'Map Complete: portal cast in flight (holding)...';
    return true;
  }

  if (!portal) {
    if (S.settings.mapCompleteUseOpenTownPortalPacket === false) {
      MI.hold(MOV.complete);
      S.statusMessage = 'Map Complete: waiting for portal (auto-cast disabled)';
      return true;
    }
    MI.hold(MOV.complete);
    if (now - S.mapCompleteOpenPortalLastAt > 3000) {
      if (S._mapCompleteSawPortalDuringCast) {
        log('[Complete] Portal vanished during cast -> retrying 0x00DD cleanly after settle');
        S._mapCompleteSawPortalDuringCast = false;
      }
      if (S.mapCompleteOpenPortalAttempts >= 4) {
        log('[Complete] Failed to spawn town portal after 4 casts -> pausing 10s');
        S.mapCompleteFailedAt = now;
        S.mapCompleteOpenPortalAttempts = 0;
        MI.release('complete');
        return true;
      }
      S.mapCompleteOpenPortalLastAt = now;
      S.mapCompleteOpenPortalAttempts++;
      sendPacketSafe(poe2, buildOpenPortalPacket());
      log(`[Complete] Casting town portal (0x00DD try ${S.mapCompleteOpenPortalAttempts}/4)`);
    }
    S.statusMessage = 'Map Complete: casting return portal...';
    return true;
  }

  if (S.mapCompleteOpenPortalLastAt && now - S.mapCompleteOpenPortalLastAt < 1400) {
    MI.hold(MOV.complete);
    return true;
  }

  const dist = Math.hypot(portal.gridX - player.gridX, portal.gridY - player.gridY);
  if (dist > INTERACT_REACH) {
    if (S._mapCompleteWalkPortalId !== portal.id || !S._mapCompleteWalkStartAt) {
      S._mapCompleteWalkPortalId = portal.id;
      S._mapCompleteWalkStartAt = now;
      S._mapCompleteWalkMinDist = dist;
    } else if (dist < S._mapCompleteWalkMinDist - 4) {
      S._mapCompleteWalkMinDist = dist;
      S._mapCompleteWalkStartAt = now;
    } else if (now - S._mapCompleteWalkStartAt >= 5000 && S.mapCompletePortalInteractAttempts === 0) {
      S._mapCompleteWalkStartAt = now;
      S._mapCompleteWalkMinDist = dist;
      if (S.settings.mapCompleteUseOpenTownPortalPacket !== false && (S._mapCompleteStallCasts || 0) < 4) {
        MI.hold(MOV.complete);
        S.mapCompleteOpenPortalLastAt = now;
        S._mapCompleteStallCasts = (S._mapCompleteStallCasts || 0) + 1;
        sendPacketSafe(poe2, buildOpenPortalPacket());
        log(
          `[Complete] Walk stalled at ${Math.round(dist)}u from distant portal -> casting fresh town portal (${S._mapCompleteStallCasts}/4)`
        );
        S.statusMessage = 'Map Complete: walk stalled -> casting fresh portal...';
        return true;
      }
      log(`[Complete] Walk stalled at ${Math.round(dist)}u from portal -> brief 3s recovery pause`);
      S.mapCompleteFailedAt = now - 7000;
      MI.release('complete');
      return true;
    }
    if (now >= (S.dodgeMoveSuppressUntil || 0)) {
      MI.walkStep(MOV.complete, portal.gridX, portal.gridY, 'Return Portal', '');
    }
    S.statusMessage = `Map Complete: walking to portal (${Math.round(dist)}u)`;
    return true;
  }
  S._mapCompleteWalkStartAt = 0;
  S._mapCompleteWalkMinDist = Infinity;

  MI.hold(MOV.complete);
  if (hasCursorItemSafe()) {
    const rec = tryRecoverHideoutCursor(now);
    if (!rec.cleared) {
      S.statusMessage = rec.exhausted
        ? 'Map Complete: paused (cursor recovery failed)'
        : 'Map Complete: recovering cursor item to backpack...';
      if (rec.exhausted) MI.release('complete');
      return true;
    }
  }
  if (now - S.mapCompletePortalInteractLastAt > 2500) {
    if (S.mapCompletePortalInteractAttempts >= 5) {
      S.mapCompleteFailedAt = now;
      S.mapCompletePortalInteractAttempts = 0;
      MI.release('complete');
      return true;
    }
    S.mapCompletePortalInteractLastAt = now;
    S.mapCompletePortalInteractAttempts++;
    if (interactWithEntity(portal)) {
      S._leavingToHideoutViaPortal = true;
      log(`[Complete] Entering return portal at ${Math.round(dist)}u`);
    }
  }
  S.statusMessage = 'Map Complete: entering return portal...';
  return true;
}

function capturePreexistingHideoutPortals() {
  try {
    if (POE2Cache.inLoadingTransition) return false;
    const ai = POE2Cache.getArea ? POE2Cache.getArea() : POE2Cache.getAreaInfo ? POE2Cache.getAreaInfo() : null;
    if (ai && ai.isLoaded === false) return false;
    S._wsPreexistingPortalIds.clear();
    const portals =
      POE2Cache.getEntities({
        nameContains: 'Portal',
        lightweight: true,
        includeTileEntities: true,
        maxDistance: 240,
      }) || [];
    for (let i = 0; i < portals.length; i++) {
      const p = portals[i];
      if (p && isValidServerEntityId(p.id)) S._wsPreexistingPortalIds.add(p.id);
    }
    return true;
  } catch (_) {
    return false;
  }
}

export function onArriveHideout(now = Date.now()) {
  const wasDeath = !!S.deathPendingHideoutReset;
  const wasInCombatMap = Boolean(
    S._leavingToHideoutViaPortal ||
    S.bossDead ||
    S.currentState === STATE.MAP_COMPLETE ||
    S.currentState === STATE.FINDING_BOSS ||
    S.currentState === STATE.FIGHTING_BOSS ||
    S.currentState === STATE.WALKING_TO_UTILITY ||
    S.currentState === STATE.CLEARING_TEMPLE ||
    S.mapStartWallAt > 0
  );
  const wasRefillTrip = Boolean(S._refillTripToHideout);
  S._refillTripToHideout = false;
  const canReenterExistingMap =
    wasRefillTrip || ((wasDeath || (wasInCombatMap && !S._leavingToHideoutViaPortal)) && !S.bossDead);
  const mapWasCompleted =
    !wasDeath && !wasRefillTrip && Boolean(S._leavingToHideoutViaPortal || S.currentState === STATE.MAP_COMPLETE);

  if (wasDeath || wasInCombatMap) {
    S.deathPendingHideoutReset = false;
    resetMapper(wasDeath ? 'death-hideout' : 'map-complete-hideout');
  } else {
    resetMapper('arrive-hideout');
  }

  S._hideoutMapStateCleared = true;
  if (canReenterExistingMap) {
    S.hideoutSkipExistingPortalUntil = 1;
    if (S._wsPreexistingPortalIds) S._wsPreexistingPortalIds.clear();
    S._preexistingPortalsCaptured = true;
  } else {
    S.hideoutSkipExistingPortalUntil = now + 45000;
    S._preexistingPortalsCaptured = capturePreexistingHideoutPortals();
    const inst = mapWasCompleted ? _hideoutInstanceKey() : '';
    if (inst && S._wsPreexistingPortalIds) {
      if (inst !== _completedPortalInstance) _completedMapPortals.reset();
      _completedPortalInstance = inst;
      for (const id of S._wsPreexistingPortalIds) _completedMapPortals.markPortalCompleted(id);
    }
  }

  S._stashDump = null;
  S._hideoutSalvage = null;
  S._hideoutWellDone = false;
  S._hideoutWellLastAt = 0;
  S._hideoutWellTries = 0;
  S._hideoutWellFirstAt = 0;
  S.hideoutWaystonePlaced = false;
  S.hideoutPrecursorsPlaced = 0;
  S._lastClickedTabletHandle = '';
  if (S._confirmedPlacedTablets) S._confirmedPlacedTablets.clear();
  S._leavingToHideoutViaPortal = false;
  S._wsRestockDoneThisCycle = false;
  S._doryaniIdDoneThisCycle = false;
  S._doryaniInteractAt = 0;
  resetHideoutLocalState();
  log(
    canReenterExistingMap
      ? '[Hideout] Arrived in Hideout (incomplete map) -> preserving live portals for re-entry'
      : '[Hideout] Arrived in Hideout -> reset map state & stamped 45s old-portal skip window'
  );
}

export function resumeHideoutFromSuspend(now = Date.now()) {
  const prevReason = String(S.hideoutSuspendReason || '');
  S.hideoutSuspendReason = '';
  S.hideoutWaystonePlaced = false;
  S.hideoutPrecursorsPlaced = 0;
  S.hideoutWaystoneMoveAttempts = 0;
  S.hideoutTraverseAttempts = 0;
  S.hideoutPortalEnterAttempts = 0;
  S.hideoutLastActionTime = now;
  const launchSuspend =
    prevReason === HIDEOUT_SUSPEND_REASON.WAYSTONE_BREAKER ||
    prevReason === HIDEOUT_SUSPEND_REASON.NO_UNCOMPLETED_MAPS ||
    prevReason === HIDEOUT_SUSPEND_REASON.CTRLCLICK_FAILED ||
    prevReason === HIDEOUT_SUSPEND_REASON.TPM_SLOT_NOT_DETECTED;
  if (launchSuspend) {
    S.hideoutSkipExistingPortalUntil = now + 45000;
    S._preexistingPortalsCaptured = capturePreexistingHideoutPortals();
  } else {
    S.hideoutSkipExistingPortalUntil = 1;
    if (S._wsPreexistingPortalIds) S._wsPreexistingPortalIds.clear();
    S._preexistingPortalsCaptured = true;
  }
  _completedPortalInstance = '';
  _completedMapPortals.reset();
  if (S.hideoutTabletRetryCounts) S.hideoutTabletRetryCounts.clear();
  S._lastClickedTabletHandle = '';
  if (S._confirmedPlacedTablets) S._confirmedPlacedTablets.clear();
  S._wsRestockDoneThisCycle = false;
  S._doryaniIdDoneThisCycle = false;
  S._doryaniInteractAt = 0;
  S._stashDump = null;
  S._hideoutSalvage = null;
  S._hideoutWellDone = false;
  S._hideoutWellLastAt = 0;
  S._hideoutWellTries = 0;
  S._hideoutWellFirstAt = 0;
  S._selectedAtlasNode = null;
  if (
    prevReason === HIDEOUT_SUSPEND_REASON.NO_UNCOMPLETED_MAPS ||
    prevReason === HIDEOUT_SUSPEND_REASON.PORTAL_NOT_SPAWNED
  ) {
    S.hideoutFailedNodeBlacklist.clear();
    S.hideoutFailedNodeCoords.clear();
  }
  resetHideoutLocalState();
  setState(STATE.HIDEOUT_CHECK_PORTALS);
  S.statusMessage = 'Hideout: resumed from suspend -> checking portals & device';
  return true;
}

function findStashEntity(player) {
  try {
    const ents =
      POE2Cache.getEntities({
        nameContains: 'Stash',
        lightweight: true,
        includeTileEntities: true,
        maxDistance: 220,
      }) || [];
    const personal = ents.filter((e) => {
      if (!e) return false;
      const hay = `${e.baseEntityPath || e.path || ''} ${e.name || ''} ${e.renderName || ''}`;
      return !/guild/i.test(hay);
    });
    return pickNearestValidEntity(personal, player);
  } catch (_) {
    return null;
  }
}

function findStashEntityThrottled(player, now = Date.now()) {
  const ac = typeof POE2Cache.getAreaChangeCount === 'function' ? POE2Cache.getAreaChangeCount() : -1;
  if (
    _cachedStash &&
    isValidServerEntityId(_cachedStash.id) &&
    _cachedStashAt > 0 &&
    _cachedStashArea === ac &&
    now > _cachedStashAt &&
    now - _cachedStashAt < 300
  ) {
    return _cachedStash;
  }
  const found = findStashEntity(player);
  _cachedStash = found;
  _cachedStashAt = found ? now : 0;
  _cachedStashArea = ac;
  return found;
}

function collectDumpableItems(items) {
  let keptSafeWaystones = 0;
  let keptTablets = 0;
  let keptWisdomStacks = 0;
  const maxSafeWaystones = Math.max(3, Number(S.settings.waystoneRestockTargetCount || 6));

  return items.filter((it) => {
    if (!it) return false;
    if (
      isItemInLockedCell({
        slotX: it.x ?? it.slotX,
        slotY: it.y ?? it.slotY,
        width: it.w ?? it.width,
        height: it.h ?? it.height,
      })
    ) {
      return false;
    }
    const meta = String(it.path || it.itemPath || it.metadata || it.base || it.baseName || '');
    const norm = { ...it, metadata: meta, baseName: it.base ?? it.baseName ?? it.name };

    if (isWaystoneItem(it)) {
      const audit = auditWaystone(it, { _updateLastAudit: false });
      const onlyUnidPending =
        !S._doryaniIdDoneThisCycle &&
        !audit.safe &&
        audit.breakers.length === 1 &&
        audit.breakers[0] === 'Unidentified';
      if (!audit.safe && !onlyUnidPending) return true;
      keptSafeWaystones++;
      return keptSafeWaystones > maxSafeWaystones;
    }
    if (isPrecursorTabletItem(it)) {
      keptTablets++;
      return keptTablets > 3;
    }
    if (isScrollOfWisdom(it)) {
      keptWisdomStacks++;
      return keptWisdomStacks > 1;
    }
    if (isValuableByTaxonomy(norm) || isStashDumpKeep(norm)) return true;
    return (it.rarity || 0) >= 2;
  });
}

function finishStashDump(sd, msg) {
  sd.phase = 'done';
  const api = POE2Cache.getRawPOE2() || poe2;
  if (sd.openedAt > 0 && api) {
    sendPacketSafe(api, buildCloseUiPacket(0x01));
  }
  MI.release('stash');
  releaseMapperStashLock();
  if (msg) log(msg);
  return false;
}

function shouldSkipStashDumpByFreeSlots(sd, dumpable) {
  if (!sd || sd.phase !== 'init' || sd.moved !== 0) return false;
  if (dumpable.some((it) => isValuableByTaxonomy(it))) return false;
  const minFree = Math.max(4, Number(S.settings.stashDumpFreeThreshold ?? 18));
  const bagFree = freeSlots(INV.MAIN).freeSlots;
  return Number.isFinite(bagFree) && bagFree >= minFree;
}

function ensureStashDumpState(now) {
  if (!S._stashDump) {
    S._stashDump = {
      phase: 'init',
      tabIdx: 0,
      openedAt: 0,
      lastActAt: 0,
      moved: 0,
      openTries: 0,
      lastMovedHandle: 0,
      lastMovedAt: 0,
      sameHandleTabIdx: -1,
      sameHandleTries: 0,
      tabRejectedHandles: new Map(),
      tabLoadTries: 0,
      totalOps: 0,
      startedAt: now,
    };
  }
  if (!S._stashDump.tabRejectedHandles) S._stashDump.tabRejectedHandles = new Map();
  return S._stashDump;
}

function recordStashTabRejection(sd, targetHandle, dumpable, logFull) {
  let set = sd.tabRejectedHandles.get(sd.tabIdx);
  if (!set) {
    set = new Set();
    sd.tabRejectedHandles.set(sd.tabIdx, set);
  }
  set.add(targetHandle);
  sd.sameHandleTries = 0;
  sd.sameHandleTabIdx = -1;
  sd.lastMovedHandle = 0;
  if (!dumpable.some((it) => it && !set.has(it.handle))) {
    if (logFull) log(`[Stash] Tab ${sd.tabIdx + 1} full/rejected remaining items -> advancing tab`);
    sd.tabIdx++;
    sd.tabLoadTries = 0;
  }
}

function advanceToNextSafeStashTab(sd, tabs) {
  while (sd.tabIdx < tabs.length) {
    if (isSafeDepositTab(tabs[sd.tabIdx], tabs).safe) break;
    sd.tabIdx++;
    sd.sameHandleTries = 0;
    sd.sameHandleTabIdx = -1;
    sd.tabLoadTries = 0;
  }
}

function ensureStashTabLoaded(sd, curTab, tabId, now) {
  if (!curTab || curTab.loaded !== false) return true;
  if (requestStashTab && (sd._requestedTabId !== tabId || now - (sd._requestedTabAt || 0) >= 600)) {
    const reqOk = requestStashTab(tabId);
    sd._requestedTabId = tabId;
    sd._requestedTabAt = now;
    sd.tabLoadTries = (sd.tabLoadTries || 0) + (reqOk === false ? 2 : 1);
  }
  if ((sd.tabLoadTries || 0) >= MAX_TAB_LOAD_RETRIES) {
    log(`[Stash] Tab ${sd.tabIdx + 1} did not load -> advancing tab`);
    sd.tabIdx++;
    sd.tabLoadTries = 0;
    sd._requestedTabId = -1;
  }
  return false;
}

export function runStashDumpStep(player, now = Date.now()) {
  if (!S.settings.hideoutStashDump || !player) {
    MI.release('stash');
    releaseMapperStashLock();
    return false;
  }
  const sd = ensureStashDumpState(now);
  if (sd.phase === 'done') return false;

  if (sd.totalOps >= MAX_STASH_DUMP_OPS || now - (sd.startedAt || now) > STASH_DUMP_TIMEOUT_MS) {
    return finishStashDump(sd, `[Stash] Dump capped after ${sd.totalOps} ops (${sd.moved} moved) -> continuing`);
  }

  if (hasCursorItemSafe()) {
    const rec = tryRecoverHideoutCursor(now);
    if (!rec.cleared) {
      if (!rec.exhausted) {
        S.statusMessage = 'Hideout: recovering cursor item before stash dump...';
        return true;
      }
      S.statusMessage = 'Hideout: cursor occupied, skipping stash dump';
      return finishStashDump(sd, '');
    }
  }

  const invObj = readInventoryCached ? readInventoryCached(INV.MAIN) : readInventory ? readInventory(INV.MAIN) : null;
  const dumpable = collectDumpableItems(invObj?.items || []);
  if (dumpable.length === 0 || shouldSkipStashDumpByFreeSlots(sd, dumpable)) {
    return finishStashDump(sd, '');
  }

  const stashEnt = findStashEntityThrottled(player, now);
  if (!stashEnt) return finishStashDump(sd, '');

  const dist = Math.hypot(stashEnt.gridX - player.gridX, stashEnt.gridY - player.gridY);
  if (!Number.isFinite(dist)) return finishStashDump(sd, '');
  if (dist > INTERACT_REACH) {
    MI.walkStep(MOV.stash, stashEnt.gridX, stashEnt.gridY, 'Hideout Stash', '');
    S.statusMessage = `Hideout: walking to Stash (${Math.round(dist)}u)`;
    return true;
  }

  MI.hold(MOV.stash);
  if (typeof POE2Cache.isStashTransferLocked === 'function' && POE2Cache.isStashTransferLocked('mapper')) {
    S.statusMessage = 'Hideout: waiting for active stash transfer lock...';
    return true;
  }
  const tabs = getStashTabs ? getStashTabs() || [] : [];
  if (!tabs || tabs.length === 0 || !isHideoutStashPanelOpen(tabs)) {
    if (sd.openTries >= MAX_STASH_OPEN_RETRIES) {
      return finishStashDump(sd, '[Stash] Stash tabs unavailable after 6 open attempts -> skipping dump');
    }
    if (!S._stashOpenAt || now - S._stashOpenAt > 2000) {
      S._stashOpenAt = now;
      sd.openTries++;
      if (interactWithEntity(stashEnt)) sd.openedAt = sd.openedAt || now;
      S.statusMessage = `Hideout: opening Stash (${sd.openTries}/${MAX_STASH_OPEN_RETRIES})...`;
    }
    return true;
  }
  sd.openedAt = sd.openedAt || now;

  if (typeof POE2Cache.requestStashTransferLock === 'function' && !POE2Cache.requestStashTransferLock('mapper', 2500)) {
    return true;
  }

  if (sd.lastActAt && now - sd.lastActAt < STASH_MOVE_PACE_MS) return true;
  sd.lastActAt = now;

  advanceToNextSafeStashTab(sd, tabs);
  if (sd.tabIdx >= tabs.length) {
    return finishStashDump(sd, `[Stash] Dump complete (${sd.moved} items moved across ${tabs.length} tabs)`);
  }

  const rejSet = sd.tabRejectedHandles.get(sd.tabIdx) || null;
  const targetItem = dumpable.find((it) => it && (!rejSet || !rejSet.has(it.handle))) || null;
  if (!targetItem) {
    sd.tabIdx++;
    sd.sameHandleTries = 0;
    sd.sameHandleTabIdx = -1;
    sd.lastMovedHandle = 0;
    sd.tabLoadTries = 0;
    if (sd.tabIdx >= tabs.length) {
      return finishStashDump(sd, `[Stash] Dump complete (${sd.moved} items moved across ${tabs.length} tabs)`);
    }
    return true;
  }

  if (sd.lastMovedHandle === targetItem.handle && now - sd.lastMovedAt < 900) return true;

  if (sd.lastMovedHandle === targetItem.handle && sd.sameHandleTabIdx === sd.tabIdx && now - sd.lastMovedAt >= 900) {
    sd.sameHandleTries = (sd.sameHandleTries || 0) + 1;
    if (sd.sameHandleTries >= MAX_FULL_TAB_ITEM_RETRIES) {
      recordStashTabRejection(sd, targetItem.handle, dumpable, true);
      return true;
    }
  } else if (sd.lastMovedHandle !== targetItem.handle) {
    sd.sameHandleTries = 0;
  }

  const curTab = tabs[sd.tabIdx];
  const tabId = curTab ? (curTab.tabId ?? curTab.index ?? sd.tabIdx) : sd.tabIdx;
  if (!ensureStashTabLoaded(sd, curTab, tabId, now)) return true;

  sd.tabLoadTries = 0;
  sd.totalOps = (sd.totalOps || 0) + 1;
  const ok = moveByHandle ? moveByHandle('in', tabId, targetItem.handle) : false;
  if (ok) {
    sd.moved++;
    sd.lastMovedHandle = targetItem.handle;
    sd.lastMovedAt = now;
    sd.sameHandleTabIdx = sd.tabIdx;
  } else {
    recordStashTabRejection(sd, targetItem.handle, dumpable, false);
  }
  S.statusMessage = `Hideout: stashing items (tab ${sd.tabIdx + 1}/${tabs.length})`;
  return true;
}

function findNextRestockWaystone(tabs) {
  for (let ti = 0; ti < tabs.length; ti++) {
    const tab = tabs[ti];
    if (!tab || tab.loaded === false || !tab.invId || isGuildOrFolderTab(tab)) continue;
    const tabInv = readInventory ? readInventory(tab.invId) : null;
    const tabItems = tabInv?.items || [];
    for (let i = 0; i < tabItems.length; i++) {
      const it = tabItems[i];
      if (!it || !it.handle || !isWaystoneItem(it)) continue;
      if (!auditWaystone(it, { _updateLastAudit: false }).safe) continue;
      return { item: it, tabId: tab.tabId ?? tab.index ?? ti };
    }
  }
  return null;
}

function pickNextUnloadedRestockTab(tabs) {
  let preferred = null;
  let fallback = null;
  for (let i = 0; i < tabs.length; i++) {
    const tab = tabs[i];
    if (!tab || tab.loaded !== false || isGuildOrFolderTab(tab)) continue;
    const tabId = tab.tabId ?? tab.index ?? i;
    if (_restockState.failedTabs.has(tabId)) continue;
    if (_restockState.requestedTabId === tabId) return { tab, tabId };
    if (!_restockState.requestedTabs.has(tabId) && _restockState.requestedTabs.size >= MAX_RESTOCK_TAB_PROBES) {
      continue;
    }
    const name = String(tab.name || '');
    if (!preferred && (Number(tab.type) === 5 || /waystone|map/i.test(name))) {
      preferred = { tab, tabId };
    } else if (!fallback) {
      fallback = { tab, tabId };
    }
  }
  return preferred || fallback;
}

function countSafeBagWaystonesCached(now) {
  const mainInv = readInventoryCached ? readInventoryCached(INV.MAIN) : readInventory ? readInventory(INV.MAIN) : null;
  const mainItems = mainInv?.items || [];
  if (
    _restockBagAuditItems === mainItems &&
    _restockBagAuditAt > 0 &&
    now > _restockBagAuditAt &&
    now - _restockBagAuditAt < 250
  ) {
    return _restockBagSafeCount;
  }
  let safeBagCount = 0;
  for (let i = 0; i < mainItems.length; i++) {
    const it = mainItems[i];
    if (it && isWaystoneItem(it) && auditWaystone(it, { _updateLastAudit: false }).safe) safeBagCount++;
  }
  _restockBagAuditItems = mainItems;
  _restockBagAuditAt = now;
  _restockBagSafeCount = safeBagCount;
  return safeBagCount;
}

function finishRestock(markCycleDone = true) {
  if (markCycleDone) S._wsRestockDoneThisCycle = true;
  const api = POE2Cache.getRawPOE2() || poe2;
  if (_restockState.openedAt > 0 && api) {
    sendPacketSafe(api, buildCloseUiPacket(0x01));
    _restockState.openedAt = 0;
  }
  MI.release('stash');
  releaseMapperStashLock();
  return false;
}

export function restockWaystonesFromStash(player, now = Date.now()) {
  if (S._wsRestockDoneThisCycle) return false;
  if (!S.settings.autoRestockWaystones || !player) {
    return finishRestock(false);
  }
  if (hasCursorItemSafe()) {
    const rec = tryRecoverHideoutCursor(now);
    if (!rec.cleared) {
      if (!rec.exhausted) {
        S.statusMessage = 'Hideout: recovering cursor item before restock...';
        return true;
      }
      return finishRestock(false);
    }
  }

  const safeBagCount = countSafeBagWaystonesCached(now);

  const minCount = Math.max(1, Number(S.settings.waystoneRestockMinCount || 2));
  const targetCount = Math.max(minCount, Number(S.settings.waystoneRestockTargetCount || 6));
  if (safeBagCount >= targetCount || (safeBagCount >= minCount && _restockState.pulled === 0)) {
    return finishRestock(true);
  }

  const freeObj = freeSlots ? freeSlots(INV.MAIN) : null;
  const free = typeof freeObj === 'number' ? freeObj : (freeObj?.freeSlots ?? 60);
  if (free < 1) {
    return finishRestock(true);
  }

  if (typeof POE2Cache.isStashTransferLocked === 'function' && POE2Cache.isStashTransferLocked('mapper')) {
    S.statusMessage = 'Hideout: waiting for active stash transfer lock...';
    return true;
  }

  const tabs = getStashTabs ? getStashTabs() || [] : [];
  if (!tabs.length || !isHideoutStashPanelOpen(tabs)) {
    const stashEnt = findStashEntityThrottled(player, now);
    if (!stashEnt || _restockState.openTries >= MAX_STASH_OPEN_RETRIES) {
      return finishRestock(true);
    }
    const dist = Math.hypot(stashEnt.gridX - player.gridX, stashEnt.gridY - player.gridY);
    if (!Number.isFinite(dist)) {
      return finishRestock(true);
    }
    if (dist > INTERACT_REACH) {
      MI.walkStep(MOV.stash, stashEnt.gridX, stashEnt.gridY, 'Restock Stash', '');
      S.statusMessage = `Hideout: walking to Stash for Waystones (${Math.round(dist)}u)`;
      return true;
    }
    MI.hold(MOV.stash);
    if (!_restockState.lastOpenAt || now - _restockState.lastOpenAt > 2000) {
      _restockState.lastOpenAt = now;
      _restockState.openTries++;
      if (interactWithEntity(stashEnt)) {
        _restockState.openedAt = _restockState.openedAt || now;
      }
      S.statusMessage = `Hideout: opening Stash to restock Waystones (${_restockState.openTries}/${MAX_STASH_OPEN_RETRIES})...`;
    }
    return true;
  }
  _restockState.openedAt = _restockState.openedAt || now;

  if (typeof POE2Cache.requestStashTransferLock === 'function' && !POE2Cache.requestStashTransferLock('mapper', 2500)) {
    return true;
  }

  if (_restockState.lastPullAt && now - _restockState.lastPullAt < STASH_MOVE_PACE_MS) return true;

  const cand = findNextRestockWaystone(tabs);
  if (!cand) {
    const nextUnloaded = requestStashTab ? pickNextUnloadedRestockTab(tabs) : null;
    if (nextUnloaded) {
      const { tab, tabId } = nextUnloaded;
      MI.hold(MOV.stash);
      if (_restockState.requestedTabId !== tabId) {
        _restockState.requestedTabId = tabId;
        _restockState.tabLoadTries = 0;
        _restockState.requestedTabAt = 0;
      }
      if (!_restockState.requestedTabAt || now - _restockState.requestedTabAt >= 600) {
        const reqOk = requestStashTab(tabId);
        if (reqOk !== false) {
          _restockState.requestedTabs.add(tabId);
        }
        _restockState.requestedTabAt = now;
        _restockState.tabLoadTries += reqOk === false ? 2 : 1;
      }
      if (_restockState.tabLoadTries >= MAX_TAB_LOAD_RETRIES) {
        _restockState.failedTabs.add(tabId);
        _restockState.requestedTabId = -1;
        _restockState.tabLoadTries = 0;
        _restockState.requestedTabAt = 0;
      }
      S.statusMessage = `Hideout: loading Stash tab "${tab.name || tabId}" for Waystones...`;
      return true;
    }
    return finishRestock(true);
  }

  _restockState.requestedTabId = -1;
  _restockState.tabLoadTries = 0;

  if (_restockState.lastPulledHandle === cand.item.handle && now - (_restockState.lastPulledAt || 0) < 900) {
    return true;
  }

  if (_restockState.lastPulledHandle === cand.item.handle && now - (_restockState.lastPulledAt || 0) >= 900) {
    _restockState.failedPulls++;
    if (_restockState.failedPulls >= 3) {
      return finishRestock(true);
    }
  }

  _restockState.lastPullAt = now;
  if (moveByHandle && moveByHandle('out', cand.tabId, cand.item.handle)) {
    const isRetrySameHandle = _restockState.lastPulledHandle === cand.item.handle;
    _restockState.lastPulledHandle = cand.item.handle;
    _restockState.lastPulledAt = now;
    if (!isRetrySameHandle) {
      _restockState.pulled++;
      _restockState.failedPulls = 0;
    }
    S.hideoutLastActionTime = now;
    log(`[Hideout] Restocked Waystone from stash (${safeBagCount + 1}/${targetCount})`);
    if (safeBagCount + 1 >= targetCount || _restockState.pulled >= targetCount) {
      finishRestock(true);
    }
    return true;
  }

  _restockState.failedPulls++;
  if (_restockState.failedPulls >= 3) {
    return finishRestock(true);
  }
  return true;
}

export function planTabletRollStep(tabletItem, invItemsOrInv, opts = {}) {
  if (!tabletItem) return { action: 'none', orbName: '', orbItem: null, reason: 'missing_tablet' };
  const raw = Array.isArray(invItemsOrInv)
    ? invItemsOrInv
    : invItemsOrInv?.items || (readInventory ? readInventory(INV.MAIN)?.items : []) || [];

  const targetRarity = Number.isFinite(opts.targetRarity)
    ? opts.targetRarity
    : Number(S.settings.tabletRollTargetRarity ?? 2);
  const useExalt = opts.useExalt !== undefined ? Boolean(opts.useExalt) : Boolean(S.settings.tabletRollUseExalt);

  const { modsInfo, identified, rarity, corrupted } = resolveItemModMeta(tabletItem);
  if (!identified) return { action: 'identify', orbName: 'Scroll of Wisdom', orbItem: null, reason: 'unidentified' };
  if (corrupted) return { action: 'done', orbName: '', orbItem: null, reason: 'corrupted' };

  const modCount = Array.isArray(tabletItem.explicitMods)
    ? tabletItem.explicitMods.length
    : Array.isArray(modsInfo?.explicitMods)
      ? modsInfo.explicitMods.length
      : 0;

  const findOrb = (rx) =>
    raw.find((it) => it && rx.test(`${it.base || it.baseName || it.name || ''} ${it.path || it.itemPath || ''}`)) ||
    null;

  if (rarity === 0) {
    if (targetRarity >= 2) {
      const alch = findOrb(/Orb of Alchemy/i);
      if (alch) return { action: 'apply', orbName: 'Orb of Alchemy', orbItem: alch, reason: 'normal_to_rare' };
    }
    if (targetRarity >= 1) {
      const transmute = findOrb(/Orb of Transmutation/i);
      if (transmute) {
        return { action: 'apply', orbName: 'Orb of Transmutation', orbItem: transmute, reason: 'normal_to_magic' };
      }
    }
    return {
      action: 'missing_currency',
      orbName: targetRarity >= 2 ? 'Orb of Alchemy' : 'Orb of Transmutation',
      orbItem: null,
      reason: 'no_orb',
    };
  }

  if (rarity === 1) {
    if (modCount < 2) {
      const aug = findOrb(/Orb of Augmentation/i);
      if (aug) return { action: 'apply', orbName: 'Orb of Augmentation', orbItem: aug, reason: 'augment_magic_tablet' };
    }
    if (targetRarity >= 2) {
      const regal = findOrb(/Regal Orb/i);
      if (regal) return { action: 'apply', orbName: 'Regal Orb', orbItem: regal, reason: 'magic_to_rare' };
      return { action: 'missing_currency', orbName: 'Regal Orb', orbItem: null, reason: 'no_regal' };
    }
    return { action: 'done', orbName: '', orbItem: null, reason: 'magic_target_met' };
  }

  if (rarity === 2 && useExalt && modCount < 4) {
    const exalt = findOrb(/Exalted Orb/i);
    if (exalt) return { action: 'apply', orbName: 'Exalted Orb', orbItem: exalt, reason: 'exalt_open_mod' };
  }

  return { action: 'done', orbName: '', orbItem: null, reason: 'ready' };
}

export function findTabletToPlace(invItemsOrInv, retryMap = S.hideoutTabletRetryCounts) {
  const raw = Array.isArray(invItemsOrInv)
    ? invItemsOrInv
    : invItemsOrInv?.items || (readInventory ? readInventory(INV.MAIN)?.items : []) || [];
  for (let i = 0; i < raw.length; i++) {
    const it = raw[i];
    if (!it || !isPrecursorTabletItem(it)) continue;

    const meta = String(
      it.path || it.itemPath || it.metadata || it.baseEntityPath || it.base || it.baseName || it.name || ''
    );
    const { identified, rarity } = resolveItemModMeta(it);
    if (!identified) continue;

    if (rarity === 0 && S.settings.precursorRarityNormal === false) continue;
    if (rarity === 1 && S.settings.precursorRarityMagic === false) continue;
    if (rarity === 2 && S.settings.precursorRarityRare === false) continue;
    if (rarity >= 3 && S.settings.precursorRarityUnique === false) continue;

    const itAddr = it.addr ?? it.itemAddress ?? it.address;
    const handleKey = String(it.handle || it.id || itAddr || meta);
    const tries = retryMap?.get(handleKey) || 0;
    if (tries >= MAX_TABLET_RETRIES) continue;

    return {
      ...it,
      rarity,
      tabletName: getTabletNameFromMetadata(meta) || it.base || it.baseName || it.name || 'Precursor Tablet',
      handleKey,
    };
  }
  return null;
}

const DORYANI_IDENTIFY_TEXT_RX = /^Identify\s+Items$/i;

function readUiDialogueLabel(el) {
  const s1 = readStdWString(poe2, el + OFFSETS.UI.StdWString);
  if (s1) return s1.trim();
  const s2 = readStdWString(poe2, el + OFFSETS.UI.TextElement);
  if (s2) return s2.trim();
  if (typeof poe2?.readWideStringPtr === 'function') {
    try {
      const s3 = poe2.readWideStringPtr(el + OFFSETS.UI.TextElement) || '';
      if (s3) return s3.trim();
    } catch (_) {}
  }
  const s4 = readStdWString(poe2, el + 0x390);
  if (s4) return s4.trim();
  return '';
}

function findDoryaniIdentifyDialogueOption(root) {
  if (!isUserPtr(root)) return 0;
  const visMask = 1 << OFFSETS.UI.VisibleBit;
  const queue = [root];
  const depths = [0];
  let head = 0;
  const seen = new Set([root]);
  let visited = 0;

  while (head < queue.length && visited < 1024) {
    const el = queue[head];
    const depth = depths[head];
    head++;
    visited++;

    if (depth > 0) {
      const flags = ru32(poe2, el + OFFSETS.UI.Flags);
      if (flags === null || (flags & visMask) === 0) continue;
      const txt = readUiDialogueLabel(el);
      if (txt && DORYANI_IDENTIFY_TEXT_RX.test(txt)) {
        return el;
      }
    }

    if (depth >= 12) continue;
    const first = r64(poe2, el + OFFSETS.UI.ChildrenFirst);
    const last = r64(poe2, el + OFFSETS.UI.ChildrenLast);
    if (!isUserPtr(first) || !isUserPtr(last) || last <= first) continue;
    const span = last - first;
    if (span % 8 !== 0 || span > 2048 * 8) continue;
    const count = Math.min(256, span / 8);
    for (let i = 0; i < count; i++) {
      const ch = r64(poe2, first + i * 8);
      if (isUserPtr(ch) && !seen.has(ch)) {
        seen.add(ch);
        queue.push(ch);
        depths.push(depth + 1);
      }
    }
  }
  return 0;
}

export function getDoryaniUiSafetyState() {
  const root = getGameUi(poe2);
  if (!isUserPtr(root)) {
    return { hasUi: false, vendorOpen: false, identifyOpen: false, identifyOptionEl: 0 };
  }
  const vendorEl = findControlByName(poe2, root, /Sell|Vendor|Purchase|NpcTrade|Shop/i, {
    visibleOnly: true,
    maxNodes: 256,
  });
  const optionEl = findDoryaniIdentifyDialogueOption(root);
  const idEl = isUserPtr(optionEl)
    ? optionEl
    : findControlByName(poe2, root, /Identify/i, {
        visibleOnly: true,
        maxNodes: 256,
      });
  return {
    hasUi: true,
    vendorOpen: isUserPtr(vendorEl),
    identifyOpen: isUserPtr(idEl),
    identifyOptionEl: isUserPtr(optionEl) ? optionEl : 0,
  };
}

export function identifyUnidentifiedTablets(invItemsOrInv, opts = {}) {
  if (hasCursorItemSafe()) return 0;
  const uiState = getDoryaniUiSafetyState();
  if (uiState.vendorOpen) {
    log('[Hideout] Vendor/Sell window visible -> aborting Doryani ctrl-click ID');
    return 0;
  }
  const includeWaystones = opts.includeWaystones === true;
  const maxClicks = Number.isFinite(Number(opts.maxClicks)) && Number(opts.maxClicks) > 0 ? Number(opts.maxClicks) : 0;
  const raw = Array.isArray(invItemsOrInv)
    ? invItemsOrInv
    : invItemsOrInv?.items || (readInventory ? readInventory(INV.MAIN)?.items : []) || [];
  let sent = 0;
  for (let i = 0; i < raw.length; i++) {
    if (maxClicks > 0 && sent >= maxClicks) break;
    const it = raw[i];
    if (!it || !it.handle) continue;
    const isTab = isPrecursorTabletItem(it);
    const isWs = includeWaystones && isWaystoneItem(it);
    if (!isTab && !isWs) continue;
    const { identified, rarity } = resolveItemModMeta(it);
    if (identified) continue;
    if (isWs && rarity < 1) continue;
    let idOk = ctrlClickMainItem(it);
    if (!idOk) {
      const scroll = raw.find((x) => x && x.handle && isScrollOfWisdom(x));
      if (scroll && typeof poe2?.sendPacket === 'function') {
        const pkt = buildUseItemOnItemPacket(INV.MAIN, scroll.handle, INV.MAIN, it.handle);
        if (pkt && sendPacketSafe(poe2, pkt)) {
          idOk = true;
          if (typeof invalidateInventoryCache === 'function') invalidateInventoryCache();
        }
      }
    }
    if (idOk) {
      sent++;
    }
  }
  return sent;
}

function hasUnidentifiedTargets(items) {
  const wantTablets = Boolean(S.settings.enablePrecursors);
  const wantWaystones = S.settings.waystoneIdentifiedOnly !== false;
  if (!wantTablets && !wantWaystones) return false;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!it) continue;
    const isTab = wantTablets && isPrecursorTabletItem(it);
    const isWs = wantWaystones && isWaystoneItem(it);
    if (!isTab && !isWs) continue;
    const { identified, rarity } = resolveItemModMeta(it);
    if (!identified && (isTab || rarity >= 1)) return true;
  }
  return false;
}

function runDoryaniIdentifyStep(player, now) {
  if (S._doryaniIdDoneThisCycle) return false;
  if (hasCursorItemSafe()) return false;

  const invObj = readInventoryCached ? readInventoryCached(INV.MAIN) : readInventory ? readInventory(INV.MAIN) : null;
  const items = invObj?.items || [];
  const finishDoryani = (closeDialogue = false) => {
    if (closeDialogue) {
      sendPacketSafe(POE2Cache.getRawPOE2() || poe2, buildCloseNpcTalkPacket());
    }
    S._doryaniIdDoneThisCycle = true;
    MI.release('hideout');
    return false;
  };
  if (!hasUnidentifiedTargets(items)) {
    return finishDoryani(Boolean(S._doryaniInteractAt));
  }

  const doryani = findDoryaniEntity(player);
  if (!doryani) {
    return finishDoryani(false);
  }
  const d = Math.hypot(doryani.gridX - player.gridX, doryani.gridY - player.gridY);
  if (!Number.isFinite(d)) {
    return finishDoryani(false);
  }
  if (d > INTERACT_REACH) {
    MI.walkStep(MOV.hideout, doryani.gridX, doryani.gridY, 'Doryani ID', '');
    S.statusMessage = `Hideout: walking to Doryani to identify items (${Math.round(d)}u)`;
    return true;
  }
  MI.hold(MOV.hideout);
  if (!S._doryaniInteractAt) {
    if (interactWithEntity(doryani)) {
      S._doryaniInteractAt = now;
      _lastDoryaniUiCheckAt = 0;
      _doryaniOptionClicks = 0;
    }
    S.statusMessage = 'Hideout: opening Doryani...';
    return true;
  }
  if (now - S._doryaniInteractAt < 800) return true;

  if (now < _lastDoryaniUiCheckAt || now - _lastDoryaniUiCheckAt >= 250) {
    _lastDoryaniUiCheckAt = now;
    _lastDoryaniUiState = getDoryaniUiSafetyState();
  }
  const uiState = _lastDoryaniUiState;
  if (uiState.vendorOpen) {
    log('[Hideout] Doryani opened Vendor window instead of Identify -> aborting ID step');
    return finishDoryani(true);
  }
  if (!uiState.hasUi || !isUserPtr(uiState.identifyOptionEl)) {
    if (now - S._doryaniInteractAt < DORYANI_ID_MAX_WAIT_MS) {
      S.statusMessage = 'Hideout: waiting for Doryani "Identify Items" option...';
      return true;
    }
    log('[Hideout] Doryani "Identify Items" dialogue option not found -> skipping ID step');
    return finishDoryani(true);
  }

  if (_doryaniOptionClicks >= 2) {
    if (now - (S._doryaniLastClickAt || 0) < 600) {
      return true;
    }
    return finishDoryani(true);
  }

  if (S._doryaniLastClickAt && now - S._doryaniLastClickAt < 350) {
    return true;
  }
  S._doryaniLastClickAt = now;
  const optEl = uiState.identifyOptionEl;
  let clicked = false;
  try {
    if (typeof poe2?.clickUiElementBg === 'function' && poe2.clickUiElementBg(optEl)) {
      clicked = true;
    } else if (typeof poe2?.clickUiElement === 'function' && poe2.clickUiElement(optEl)) {
      clicked = true;
    }
  } catch (_) {
    clicked = false;
  }
  if (clicked) {
    _doryaniOptionClicks++;
    log('[Hideout] Clicked Doryani "Identify Items" dialogue option (mass-ID)');
    S.statusMessage = 'Hideout: identifying items at Doryani...';
    return true;
  }
  return finishDoryani(true);
}

function readRitualLineBonusMap(graph) {
  if (!graph || !isUserPtr(graph.panelAddr)) return null;
  try {
    const details = readAtlasRitualLineDetails(poe2, graph.panelAddr, { includePickCounter: false });
    if (!details || !details.isRitualLine || !details.statsValid || details.committed.length === 0) {
      return null;
    }
    const frontier = details.committed[details.committed.length - 1];
    const candMap = readAtlasRitualCandidateTable(poe2, graph.panelAddr, { frontier });
    if (!candMap || candMap.size === 0) return null;
    return predictRitualFrontier({
      lineId: details.lineId,
      committed: details.committed,
      candMap,
      statsMap: details.stats,
      lineLengthOverride: details.lineLength,
      requireStats: true,
    });
  } catch (_) {
    return null;
  }
}

export function selectBestAtlasNode(prefs = {}) {
  const graph = readAtlasGraph(poe2, { includeHidden: prefs.includeHidden === true });
  if (!graph || !Array.isArray(graph.nodes) || graph.nodes.length === 0) return null;

  const avoidBoss =
    prefs.avoidPowerfulMapBoss !== undefined
      ? Boolean(prefs.avoidPowerfulMapBoss)
      : Boolean(S.settings.avoidPowerfulMapBoss);
  const allowDelirium =
    prefs.runDeliriumMaps !== undefined ? Boolean(prefs.runDeliriumMaps) : S.settings.runDeliriumMaps !== false;
  const ritualPreds = readRitualLineBonusMap(graph);

  const scored = [];
  for (let i = 0; i < graph.nodes.length; i++) {
    const node = graph.nodes[i];
    if (!node || !node.address) continue;
    if (prefs.includeHidden !== true && node.isVisible === false) continue;
    if (!node.isSelectable || node.isFailed || node.isCompleted) continue;
    if (node.isNormalMap === false) continue;
    if (
      isExcludedAtlasMap(
        { ...node, areaName: node.shortName || node.fullName || node.worldAreaId },
        { allowConquerorsMaps: Boolean(S.settings.allowConquerorsMaps) }
      )
    ) {
      continue;
    }

    const mechs = Array.isArray(node.mechanics) ? node.mechanics : [];
    if (avoidBoss && mechs.includes('Powerful Map Boss')) continue;
    if (!allowDelirium && (node.delirium || mechs.includes('Delirium'))) continue;

    const addrKey = String(node.address);
    const coordKey = `${Math.round(node.gridX ?? node.x ?? 0)},${Math.round(node.gridY ?? node.y ?? 0)}`;
    if (S.hideoutFailedNodeBlacklist.has(addrKey)) continue;
    if (S.hideoutFailedNodeCoords.has(coordKey)) continue;

    let score = scoreAtlasNode(node, {
      requireNormalMap: true,
      preferBoss: avoidBoss ? false : S.settings.atlasPreferBoss,
      preferBreach: S.settings.atlasPreferBreach,
      preferRitual: S.settings.atlasPreferRitual,
      preferDelirium: allowDelirium ? S.settings.atlasPreferDelirium : false,
      preferIrradiated: S.settings.atlasPreferIrradiated,
      preferredBiome: S.settings.atlasPreferredBiome || 'all',
      ...prefs,
    });
    if (!Number.isFinite(score)) continue;

    if (ritualPreds && ritualPreds.has(coordKey)) {
      const pred = ritualPreds.get(coordKey);
      score += RITUAL_TIER_BONUS[pred?.tier] || 0;
    }

    scored.push({ node, score, coordKey, addrKey });
  }

  if (scored.length === 0) return null;
  scored.sort((a, b) => b.score - a.score);

  for (let i = 0; i < scored.length; i++) {
    const pick = scored[i];
    let res = null;
    if (typeof poe2?.selectAtlasNode === 'function') {
      const rawAddr = pick.node.address;
      const numAddr = Number(rawAddr);
      const preferNum = Number.isSafeInteger(numAddr) && numAddr > 0;
      try {
        res = poe2.selectAtlasNode(preferNum ? numAddr : rawAddr);
      } catch (_) {
        try {
          const bigAddr = typeof rawAddr === 'bigint' ? rawAddr : BigInt(rawAddr);
          res = poe2.selectAtlasNode(bigAddr);
        } catch (_e2) {
          res = { success: false };
        }
      }
      const selOk = Boolean(res && (res.success === true || (res.success === undefined && res.selected === true)));
      if (!selOk) {
        S.hideoutFailedNodeCoords.add(pick.coordKey);
        S.hideoutFailedNodeBlacklist.add(pick.addrKey);
        continue;
      }
    }

    const actX =
      res && Number.isFinite(res.activationX)
        ? res.activationX
        : Number.isFinite(pick.node.raw?.activationX)
          ? pick.node.raw.activationX
          : pick.node.gridX;
    const actY =
      res && Number.isFinite(res.activationY)
        ? res.activationY
        : Number.isFinite(pick.node.raw?.activationY)
          ? pick.node.raw.activationY
          : pick.node.gridY;

    return {
      ...pick.node,
      activationX: actX,
      activationY: actY,
    };
  }

  return null;
}

function stepHideoutCheckPortals(player, now) {
  const pauseWhy = automationPauseReason(POE2Cache, now);
  if (pauseWhy) {
    MI.hold(MOV.hideout);
    S.statusMessage = 'Paused: ' + pauseWhy;
    return true;
  }
  if (now >= S.hideoutSkipExistingPortalUntil) {
    const activePortal = findActiveMapPortal(player, 240);
    if (activePortal) {
      S._hideoutTargetPortal = activePortal;
      S.hideoutPortalEnterAttempts = 0;
      if (!S._wsActivationAt) S._wsActivationAt = now;
      setState(STATE.HIDEOUT_ENTER_PORTAL);
      return true;
    }
  }
  setState(STATE.HIDEOUT_OPEN_MAP_DEVICE);
  return true;
}

function stepHideoutOpenMapDevice(device, dist, now) {
  if (!Number.isFinite(dist)) {
    MI.release('hideout');
    return true;
  }
  if (dist > INTERACT_REACH) {
    MI.walkStep(MOV.hideout, device.gridX, device.gridY, 'Map Device', '');
    S.statusMessage = `Hideout: walking to Map Device (${Math.round(dist)}u)`;
    return true;
  }
  MI.hold(MOV.hideout);
  if (hasCursorItemSafe()) {
    const rec = tryRecoverHideoutCursor(now);
    if (!rec.cleared) {
      if (rec.exhausted) {
        S.hideoutSuspendReason = HIDEOUT_SUSPEND_REASON.CTRLCLICK_FAILED;
        MI.release('hideout');
        setState(STATE.HIDEOUT_SUSPENDED);
        S.statusMessage = 'Hideout: suspended (stuck cursor item could not be returned)';
      } else {
        S.statusMessage = 'Hideout: recovering cursor item before opening Map Device...';
      }
      return true;
    }
  }
  if (_mapDeviceOpenAttempts >= 5) {
    S.hideoutSuspendReason = HIDEOUT_SUSPEND_REASON.OPEN_TRAVERSE_PANEL_FAILED;
    MI.release('hideout');
    setState(STATE.HIDEOUT_SUSPENDED);
    S.statusMessage = 'Hideout: Map Device Atlas panel did not open (5x) -> suspended';
    return true;
  }
  if (now - S.hideoutMapDeviceInteractAt > 1500) {
    S.hideoutMapDeviceInteractAt = now;
    S.hideoutMapDeviceId = device.id;
    _mapDeviceOpenAttempts++;
    if (interactWithEntity(device)) {
      S.hideoutLastActionTime = now;
      setState(STATE.HIDEOUT_WAIT_ATLAS);
    }
  }
  S.statusMessage = 'Hideout: opening Map Device...';
  return true;
}

function stepHideoutWaitAtlas(now) {
  MI.hold(MOV.hideout);
  if (POE2Cache.inLoadingTransition || !isInGameMemorySafe(poe2)) {
    S.statusMessage = 'Hideout: waiting for InGame Atlas UI...';
    return true;
  }
  if (now - S.hideoutLastActionTime < 550) {
    S.statusMessage = 'Hideout: waiting for Atlas UI...';
    return true;
  }
  if (now >= _lastAtlasWaitPollAt && now - _lastAtlasWaitPollAt < 250) {
    S.statusMessage = 'Hideout: waiting for Atlas nodes...';
    return true;
  }
  _lastAtlasWaitPollAt = now;
  let atlasReady = true;
  try {
    if (typeof poe2?.getAtlasNodes === 'function') {
      const res = poe2.getAtlasNodes({ includeHidden: false });
      atlasReady = Boolean(
        res && res.isValid && Array.isArray(res.nodes) && res.nodes.some((n) => n && n.isVisible !== false)
      );
    }
  } catch (_) {
    atlasReady = false;
  }
  if (!atlasReady) {
    if (now - S.hideoutLastActionTime > 6000) {
      if (_mapDeviceOpenAttempts >= 5) {
        S.hideoutSuspendReason = HIDEOUT_SUSPEND_REASON.OPEN_TRAVERSE_PANEL_FAILED;
        MI.release('hideout');
        setState(STATE.HIDEOUT_SUSPENDED);
        S.statusMessage = 'Hideout: Map Device Atlas panel never became visible (5x) -> suspended';
        return true;
      }
      setState(STATE.HIDEOUT_OPEN_MAP_DEVICE);
    }
    S.statusMessage = 'Hideout: waiting for Atlas nodes...';
    return true;
  }
  _mapDeviceOpenAttempts = 0;
  setState(STATE.HIDEOUT_SELECT_MAP);
  return true;
}

function stepHideoutSelectMap(now) {
  MI.hold(MOV.hideout);
  const node = selectBestAtlasNode();
  if (!node) {
    S.hideoutSuspendReason = HIDEOUT_SUSPEND_REASON.NO_UNCOMPLETED_MAPS;
    setState(STATE.HIDEOUT_SUSPENDED);
    return true;
  }
  S.hideoutSelectedNodeIndex = node.index ?? 0;
  S._selectedAtlasNode = node;
  S.hideoutWaystoneMoveAttempts = 0;
  S.hideoutTraverseAttempts = 0;
  S.hideoutLastActionTime = now;
  setState(STATE.HIDEOUT_PLACE_WAYSTONE);
  const nodeLabel = node.shortName || node.fullName || node.worldAreaId || '?';
  S.statusMessage = `Hideout: selected Atlas node ${nodeLabel}`;
  return true;
}

function stepHideoutPlaceWaystone(now) {
  MI.hold(MOV.hideout);
  if (now - S.hideoutLastActionTime < DEVICE_SLOT_SYNC_WAIT_MS) return true;

  if (_pendingDeviceTransfer && _pendingDeviceTransfer.kind === 'waystone') {
    const tr = tryAdvancePendingDeviceTransfer('waystone', now);
    if (tr.completed) {
      S.hideoutWaystonePlaced = true;
      S.hideoutLastActionTime = now;
      setState(STATE.HIDEOUT_PLACE_PRECURSORS);
      S.statusMessage = `Hideout: placed ${tr.transfer?.label || 'Waystone'} via grid transfer`;
      return true;
    }
    if (tr.handled) {
      S.statusMessage = 'Hideout: slotting Waystone into Map Device...';
      return true;
    }
    if (tr.failed) {
      S.hideoutWaystoneMoveAttempts++;
      S.hideoutLastActionTime = now;
      if (S.hideoutWaystoneMoveAttempts >= 3) {
        S.hideoutSuspendReason = HIDEOUT_SUSPEND_REASON.CTRLCLICK_FAILED;
        setState(STATE.HIDEOUT_SUSPENDED);
        return true;
      }
    }
  }

  if (hasCursorItemSafe()) {
    const rec = tryRecoverHideoutCursor(now);
    if (!rec.cleared) {
      S.hideoutWaystoneMoveAttempts++;
      S.hideoutLastActionTime = now;
      if (rec.exhausted || S.hideoutWaystoneMoveAttempts >= 3) {
        S.hideoutSuspendReason = HIDEOUT_SUSPEND_REASON.CTRLCLICK_FAILED;
        MI.release('hideout');
        setState(STATE.HIDEOUT_SUSPENDED);
      }
      S.statusMessage = 'Hideout: recovering cursor item before slotting Waystone...';
      return true;
    }
  }

  if (S.hideoutWaystonePlaced || isMapDeviceAlreadySlotted()) {
    S.hideoutWaystonePlaced = true;
    S.hideoutLastActionTime = now;
    setState(STATE.HIDEOUT_PLACE_PRECURSORS);
    return true;
  }

  const invObj = readInventory ? readInventory(INV.MAIN) : null;
  const bestWs = pickBestWaystone(invObj?.items || []);
  if (!bestWs) {
    S.hideoutSuspendReason = HIDEOUT_SUSPEND_REASON.WAYSTONE_BREAKER;
    setState(STATE.HIDEOUT_SUSPENDED);
    return true;
  }

  if (!bestWs.handle || !ctrlClickMainItem(bestWs)) {
    if (
      bestWs.handle &&
      startGridTransferToMapDevice('waystone', bestWs, `T${getWaystoneTier(bestWs)} Waystone`, now)
    ) {
      S.hideoutLastActionTime = now;
      S.statusMessage = `Hideout: picking up T${getWaystoneTier(bestWs)} Waystone for Map Device`;
      return true;
    }
    S.hideoutWaystoneMoveAttempts++;
    S.hideoutLastActionTime = now;
    if (S.hideoutWaystoneMoveAttempts >= 3) {
      S.hideoutSuspendReason = HIDEOUT_SUSPEND_REASON.CTRLCLICK_FAILED;
      setState(STATE.HIDEOUT_SUSPENDED);
    }
    return true;
  }

  S.hideoutWaystonePlaced = true;
  S.hideoutLastActionTime = now;
  setState(STATE.HIDEOUT_PLACE_PRECURSORS);
  S.statusMessage = `Hideout: placed T${getWaystoneTier(bestWs)} Waystone`;
  return true;
}

function stepHideoutPlacePrecursors(now) {
  MI.hold(MOV.hideout);
  if (!S.settings.enablePrecursors) {
    setState(STATE.HIDEOUT_ACTIVATE_MAP);
    return true;
  }
  if (now - S.hideoutLastActionTime < DEVICE_SLOT_SYNC_WAIT_MS) return true;
  if (_pendingDeviceTransfer && _pendingDeviceTransfer.kind === 'tablet') {
    const tr = tryAdvancePendingDeviceTransfer('tablet', now);
    if (tr.completed) {
      S._lastClickedTabletHandle = tr.transfer?.handleKey || '';
      S.hideoutLastActionTime = now;
      S.statusMessage = `Hideout: slotted tablet (${tr.transfer?.label || 'Tablet'}) via grid transfer`;
      return true;
    }
    if (tr.handled) {
      S.statusMessage = 'Hideout: slotting Precursor Tablet into Map Device...';
      return true;
    }
  }
  if (hasCursorItemSafe()) {
    const rec = tryRecoverHideoutCursor(now);
    if (!rec.cleared) {
      if (rec.exhausted) {
        S.hideoutSuspendReason = HIDEOUT_SUSPEND_REASON.CTRLCLICK_FAILED;
        MI.release('hideout');
        setState(STATE.HIDEOUT_SUSPENDED);
      }
      S.statusMessage = 'Hideout: recovering cursor item before placing Precursor Tablet...';
      return true;
    }
  }

  const invObj = readInventory ? readInventory(INV.MAIN) : null;
  const items = invObj?.items || [];

  if (S._lastClickedTabletHandle) {
    const stillInBag = items.some((it) => {
      if (!it) return false;
      const itAddr = it.addr ?? it.itemAddress ?? it.address;
      const meta = String(
        it.path || it.itemPath || it.metadata || it.baseEntityPath || it.base || it.baseName || it.name || ''
      );
      return String(it.handle || it.id || itAddr || meta) === S._lastClickedTabletHandle;
    });
    if (!stillInBag && (!S._confirmedPlacedTablets || !S._confirmedPlacedTablets.has(S._lastClickedTabletHandle))) {
      if (S._confirmedPlacedTablets) S._confirmedPlacedTablets.add(S._lastClickedTabletHandle);
      S.hideoutPrecursorsPlaced++;
    }
    S._lastClickedTabletHandle = '';
  }

  const tablet = findTabletToPlace(items);
  if (tablet && S.hideoutPrecursorsPlaced < 3) {
    if (S.settings.autoRollTablets && now - (S._tabletCraftLastAt || 0) > 1500) {
      const rollPlan = planTabletRollStep(tablet, items);
      if (rollPlan.action === 'apply') {
        S._tabletCraftLastAt = now;
        log(`[Hideout] Tablet roll advisory: apply ${rollPlan.orbName} to ${tablet.tabletName} (${rollPlan.reason})`);
      }
    }
    const prev = S.hideoutTabletRetryCounts.get(tablet.handleKey) || 0;
    S.hideoutTabletRetryCounts.set(tablet.handleKey, prev + 1);
    S.hideoutLastActionTime = now;

    if (tablet.handle && ctrlClickMainItem(tablet)) {
      S._lastClickedTabletHandle = tablet.handleKey;
      S.statusMessage = `Hideout: placing tablet (${tablet.tabletName})`;
    } else if (tablet.handle && startGridTransferToMapDevice('tablet', tablet, tablet.tabletName, now)) {
      S.statusMessage = `Hideout: picking up tablet (${tablet.tabletName}) for Map Device`;
    } else {
      S.statusMessage = `Hideout: retrying tablet (${tablet.tabletName})`;
    }
    return true;
  }

  setState(STATE.HIDEOUT_ACTIVATE_MAP);
  return true;
}

function stepHideoutActivateMap(now) {
  MI.hold(MOV.hideout);
  if (hasCursorItemSafe()) {
    const rec = tryRecoverHideoutCursor(now);
    if (!rec.cleared) {
      if (rec.exhausted) {
        S.hideoutSuspendReason = HIDEOUT_SUSPEND_REASON.CTRLCLICK_FAILED;
        MI.release('hideout');
        setState(STATE.HIDEOUT_SUSPENDED);
      }
      S.statusMessage = 'Hideout: recovering cursor item before activating Map Device...';
      return true;
    }
  }
  const minWaitMs = S.hideoutTraverseAttempts > 0 ? 800 : DEVICE_SLOT_SYNC_WAIT_MS;
  if (S.hideoutLastActionTime > 0 && now - S.hideoutLastActionTime < minWaitMs) {
    return true;
  }
  if (S.hideoutWaystonePlaced) {
    let mapInv;
    try {
      mapInv = readInventoryCached ? readInventoryCached(INV.MAP) : readInventory ? readInventory(INV.MAP) : null;
    } catch (_) {
      mapInv = null;
    }
    if (mapInv && mapInv.isValid !== false && !isMapDeviceAlreadySlotted(mapInv)) {
      if (S.hideoutLastActionTime > 0 && now - S.hideoutLastActionTime < DEVICE_SLOT_SYNC_WAIT_MS * 3) {
        S.statusMessage = 'Hideout: waiting for Waystone slot sync in Map Device...';
        return true;
      }
      S.hideoutWaystoneMoveAttempts++;
      S.hideoutWaystonePlaced = false;
      S.hideoutLastActionTime = now;
      if (S.hideoutWaystoneMoveAttempts >= 3) {
        S.hideoutSuspendReason = HIDEOUT_SUSPEND_REASON.TPM_SLOT_NOT_DETECTED;
        setState(STATE.HIDEOUT_SUSPENDED);
        S.statusMessage = 'Hideout: Waystone never synced to Map Device (3x) -> suspended';
        return true;
      }
      setState(STATE.HIDEOUT_PLACE_WAYSTONE);
      S.statusMessage = `Hideout: Waystone did not sync to Map Device (${S.hideoutWaystoneMoveAttempts}/3) -> re-slotting`;
      return true;
    }
  }
  if (!S._selectedAtlasNode) {
    setState(STATE.HIDEOUT_SELECT_MAP);
    S.statusMessage = 'Hideout: no Atlas node selected -> selecting map';
    return true;
  }
  capturePreexistingHideoutPortals();
  const actX = S._selectedAtlasNode.activationX ?? S._selectedAtlasNode.gridX ?? S._selectedAtlasNode.x;
  const actY = S._selectedAtlasNode.activationY ?? S._selectedAtlasNode.gridY ?? S._selectedAtlasNode.y;
  const ok = sendAtlasTraverse(actX, actY);
  if (!ok) {
    S.hideoutTraverseAttempts++;
    S.hideoutLastActionTime = now;
    if (S.hideoutTraverseAttempts >= 3) {
      S.hideoutSuspendReason = HIDEOUT_SUSPEND_REASON.TRAVERSE_PACKET_FAILED;
      setState(STATE.HIDEOUT_SUSPENDED);
    }
    return true;
  }
  S._wsActivationAt = now;
  S.hideoutPortalEnterAttempts = 0;
  _completedMapPortals.arm(_hideoutInstanceKey(), S._hideoutTargetPortal ? S._hideoutTargetPortal.id : null);
  setState(STATE.HIDEOUT_WAIT_PORTAL);
  S.statusMessage = 'Hideout: activating Map Device...';
  return true;
}

registerDeadlineShift('hideout', (gap) => {
  S._wsActivationAt = shiftTime(S._wsActivationAt, gap);
  S.hideoutLastActionTime = shiftTime(S.hideoutLastActionTime, gap);
  if (S._stashDump) S._stashDump.startedAt = shiftTime(S._stashDump.startedAt, gap);
  if (S._hideoutSalvage) S._hideoutSalvage.startedAt = shiftTime(S._hideoutSalvage.startedAt, gap);
  S._hideoutWellFirstAt = shiftTime(S._hideoutWellFirstAt, gap);
  S._hideoutWellLastAt = shiftTime(S._hideoutWellLastAt, gap);
  if (_pendingDeviceTransfer) _pendingDeviceTransfer.pickedAt = shiftTime(_pendingDeviceTransfer.pickedAt, gap);
});

export function hideoutDevicePortalConfirmed(portal) {
  if (!_completedMapPortals.armed) return true;
  const id = portal && portal.id !== undefined && portal.id !== null ? portal.id : null;
  if (id === null) return true;
  return _completedMapPortals.confirmed(_completedMapPortals.area, false, id);
}

function stepHideoutWaitPortal(player, now) {
  MI.hold(MOV.hideout);
  if (!S._wsActivationAt) S._wsActivationAt = now;
  const portal = findActiveMapPortalThrottled(player, 240, now);
  if (portal && hideoutDevicePortalConfirmed(portal)) {
    _completedMapPortals.disarm();
    S._hideoutTargetPortal = portal;
    setState(STATE.HIDEOUT_ENTER_PORTAL);
    return true;
  }
  if (now - S._wsActivationAt > 12000) {
    _completedMapPortals.disarm();
    if (S._selectedAtlasNode) {
      const coordKey = `${Math.round(S._selectedAtlasNode.gridX ?? S._selectedAtlasNode.x ?? 0)},${Math.round(S._selectedAtlasNode.gridY ?? S._selectedAtlasNode.y ?? 0)}`;
      S.hideoutFailedNodeCoords.add(coordKey);
      if (S._selectedAtlasNode.address) S.hideoutFailedNodeBlacklist.add(String(S._selectedAtlasNode.address));
    }
    S.hideoutWaystonePlaced = isMapDeviceAlreadySlotted();
    if (!S.hideoutWaystonePlaced) {
      S._wsRestockDoneThisCycle = false;
    }
    S.hideoutPrecursorsPlaced = 0;
    S._selectedAtlasNode = null;
    setState(STATE.HIDEOUT_OPEN_MAP_DEVICE);
  }
  return true;
}

function stepHideoutEnterPortal(player, now) {
  const portal = findActiveMapPortalThrottled(player, 240, now);
  S._hideoutTargetPortal = portal;
  if (!portal) {
    S._wsActivationAt = Math.max(S._wsActivationAt || 0, now - 9000);
    setState(STATE.HIDEOUT_WAIT_PORTAL);
    return true;
  }
  const pd = Math.hypot(portal.gridX - player.gridX, portal.gridY - player.gridY);
  if (!Number.isFinite(pd)) {
    MI.hold(MOV.hideout);
    return true;
  }
  if (pd > INTERACT_REACH) {
    MI.walkStep(MOV.hideout, portal.gridX, portal.gridY, 'Enter Map Portal', '');
    S.statusMessage = `Hideout: walking to map portal (${Math.round(pd)}u)`;
    return true;
  }
  MI.hold(MOV.hideout);
  if (hasCursorItemSafe()) {
    const rec = tryRecoverHideoutCursor(now);
    if (!rec.cleared) {
      if (rec.exhausted) {
        S.hideoutSuspendReason = HIDEOUT_SUSPEND_REASON.CTRLCLICK_FAILED;
        MI.release('hideout');
        setState(STATE.HIDEOUT_SUSPENDED);
      }
      S.statusMessage = 'Hideout: recovering cursor item before entering portal...';
      return true;
    }
  }
  const maxAttempts = Math.max(1, Number(S.settings.hideoutPortalEnterMaxAttempts || 4));
  const retryDelay = Math.max(600, Number(S.settings.hideoutPortalEnterDelayMs || 1200));
  if (now - S.hideoutLastActionTime > retryDelay) {
    if (S.hideoutPortalEnterAttempts >= maxAttempts) {
      S.hideoutSuspendReason = HIDEOUT_SUSPEND_REASON.PORTAL_NOT_SPAWNED;
      setState(STATE.HIDEOUT_SUSPENDED);
      return true;
    }
    S.hideoutLastActionTime = now;
    S.hideoutPortalEnterAttempts++;
    interactWithEntity(portal);
    log(`[Hideout] Entering map portal (try ${S.hideoutPortalEnterAttempts}/${maxAttempts})`);
  }
  S.statusMessage = 'Hideout: entering map portal...';
  return true;
}

const HIDEOUT_SALVAGE_BENCH_RX = /CraftingBenchEzomyte|SalvageBench|Salvage Bench|\bCraftingBench\b/i;
const HIDEOUT_SALVAGE_EXCLUDE_RX = /ThreeToOne|VaalHammer|Reforg|DisableRendering|EnableRendering/i;

export function runHideoutWellStep(player, now = Date.now()) {
  if (S.settings.hideoutHealingWell === false || S._hideoutWellDone || !player) return false;
  const api = POE2Cache.getRawPOE2() || poe2;
  const areaId = String(POE2Cache.getAreaInfo?.()?.areaId || '');
  const tries = S._hideoutWellTries || 0;
  if (S._hideoutWellLastAt > 0 && now - S._hideoutWellLastAt < 1200) {
    MI.hold(MOV.hideout);
    S.statusMessage = 'Hideout: refilling at Healing Well...';
    return true;
  }
  const settledAfterClick = tries >= 1 && S._hideoutWellLastAt > 0 && now - S._hideoutWellLastAt >= 1200;
  const timedOut = S._hideoutWellFirstAt > 0 && now - S._hideoutWellFirstAt > 6500;
  if (tries >= 2 || settledAfterClick || timedOut) {
    S._hideoutWellDone = true;
    S._hideoutWellTries = 0;
    S._hideoutWellFirstAt = 0;
    S._hideoutWellLastAt = 0;
    POE2Cache.flasksDepleted = false;
    POE2Cache.lastHealingWellUsedAt = now;
    POE2Cache.lastHealingWellAreaId = areaId;
    MI.release('hideout');
    return false;
  }
  const depleted = POE2Cache.flasksDepleted === true || needsTownHealWell(player, api, now);
  if (!depleted) {
    S._hideoutWellDone = true;
    S._hideoutWellTries = 0;
    S._hideoutWellFirstAt = 0;
    S._hideoutWellLastAt = 0;
    MI.release('hideout');
    return false;
  }
  const ents = POE2Cache.getEntities({ includeTileEntities: true, lightweight: true, maxDistance: 260 }) || [];
  const well = findTownHealingWell(ents, player);
  if (!well) {
    S._hideoutWellDone = true;
    S._hideoutWellTries = 0;
    S._hideoutWellFirstAt = 0;
    S._hideoutWellLastAt = 0;
    MI.release('hideout');
    return false;
  }
  if (!S._hideoutWellFirstAt) S._hideoutWellFirstAt = now;
  if (well.dist > 16) {
    MI.walkStep(MOV.hideout, well.entity.gridX, well.entity.gridY, 'Hideout Healing Well', '');
    S.statusMessage = `Hideout: walking to Healing Well (${Math.round(well.dist)}u)`;
    return true;
  }
  MI.hold(MOV.hideout);
  if (!S._hideoutWellLastAt || now - S._hideoutWellLastAt >= 1100) {
    S._hideoutWellLastAt = now;
    S._hideoutWellTries = tries + 1;
    if (interactWithEntity(well.entity)) {
      POE2Cache.flasksDepleted = false;
      log('[Hideout] Interacted with Healing Well');
    }
  }
  S.statusMessage = 'Hideout: refilling at Healing Well...';
  return true;
}

function finishHideoutSalvage(hs, api) {
  if (hs && hs.openedAt > 0 && api) {
    sendPacketSafe(api, buildCloseUiPacket(UI_PANEL_KIND.SALVAGE_BENCH));
    hs.openedAt = 0;
  }
  if (hs) hs.done = true;
  MI.release('hideout');
  return false;
}

function isHideoutSalvageBenchUiVisible(api) {
  try {
    const root = getGameUi(api || poe2);
    if (!isUserPtr(root)) return null;
    const el = findControlByName(api || poe2, root, /Salvage|CraftingBench/i, { visibleOnly: true, maxNodes: 320 });
    return isUserPtr(el);
  } catch (_) {
    return null;
  }
}

export function runHideoutSalvageStep(player, now = Date.now()) {
  if (S.settings.hideoutSalvageBench !== true || !player) return false;
  const api = POE2Cache.getRawPOE2() || poe2;
  if (hasCursorItemSafe()) {
    const rec = tryRecoverHideoutCursor(now);
    if (!rec.cleared) {
      if (!rec.exhausted) {
        S.statusMessage = 'Hideout: recovering cursor item before salvaging...';
        return true;
      }
      return finishHideoutSalvage(S._hideoutSalvage, api);
    }
  }
  if (!S._hideoutSalvage) {
    S._hideoutSalvage = {
      done: false,
      startedAt: now,
      openedAt: 0,
      openTries: 0,
      lastActAt: 0,
      lastHandle: 0,
      lastHandleAt: 0,
      sameTries: 0,
      failedHandles: new Set(),
      salvaged: 0,
    };
  }
  const hs = S._hideoutSalvage;
  if (hs.done) return false;
  if (hs.startedAt && now - hs.startedAt > 45000) {
    return finishHideoutSalvage(hs, api);
  }

  const invObj = readInventoryCached ? readInventoryCached(INV.MAIN) : readInventory ? readInventory(INV.MAIN) : null;
  const items = Array.isArray(invObj?.items) ? invObj.items : [];
  if (hs.lastHandle && !items.some((it) => it && it.handle === hs.lastHandle)) {
    hs.salvaged += 1;
    hs.lastHandle = 0;
    hs.sameTries = 0;
  }

  const candidates = items.filter((it) => {
    if (!it || !it.handle || hs.failedHandles.has(it.handle)) return false;
    if (
      isItemInLockedCell({
        slotX: it.x ?? it.slotX,
        slotY: it.y ?? it.slotY,
        width: it.w ?? 1,
        height: it.h ?? 1,
      })
    ) {
      return false;
    }
    if ((it.rarity || 0) >= 3 || it.isIdentified === false) return false;
    if (isWaystoneItem(it) || isPrecursorTabletItem(it) || isScrollOfWisdom(it)) return false;
    const norm = {
      ...it,
      metadata: String(it.path || it.itemPath || ''),
      baseName: String(it.base || it.baseName || ''),
    };
    if (isValuableByTaxonomy(norm) || isStashDumpKeep(norm)) return false;
    return isItemSalvageEligible(api, it);
  });

  if (candidates.length === 0) {
    return finishHideoutSalvage(hs, api);
  }

  const ents = POE2Cache.getEntities({ includeTileEntities: true, lightweight: true, maxDistance: 260 }) || [];
  let bench = null;
  let bestD = Infinity;
  for (let i = 0; i < ents.length; i++) {
    const e = ents[i];
    if (!e || !isValidServerEntityId(e.id) || e.isTargetable === false) continue;
    const hay = `${e.path || ''} ${e.name || ''} ${e.renderName || ''}`;
    if (!HIDEOUT_SALVAGE_BENCH_RX.test(hay) || HIDEOUT_SALVAGE_EXCLUDE_RX.test(hay)) continue;
    const d = Math.hypot(e.gridX - player.gridX, e.gridY - player.gridY);
    if (d < bestD) {
      bestD = d;
      bench = e;
    }
  }
  if (!bench) {
    return finishHideoutSalvage(hs, api);
  }

  if (bestD > INTERACT_REACH) {
    MI.walkStep(MOV.hideout, bench.gridX, bench.gridY, 'Hideout Salvage Bench', '');
    S.statusMessage = `Hideout: walking to Salvage Bench (${Math.round(bestD)}u)`;
    return true;
  }

  MI.hold(MOV.hideout);
  const benchUiVis = isHideoutSalvageBenchUiVisible(api);
  const benchReady =
    hs.openedAt > 0 &&
    now - hs.openedAt >= 450 &&
    (benchUiVis === true || benchUiVis === null || now - hs.openedAt >= 1200);
  if (!benchReady) {
    if (hs.openTries >= 4 && now - hs.lastActAt >= 900) {
      return finishHideoutSalvage(hs, api);
    }
    if (
      (hs.openedAt === 0 || (benchUiVis === false && now - hs.openedAt >= 1200)) &&
      (hs.lastActAt === 0 || now - hs.lastActAt >= 900)
    ) {
      hs.openTries += 1;
      hs.lastActAt = now;
      if (interactWithEntity(bench)) {
        hs.openedAt = now;
      }
    }
    S.statusMessage = 'Hideout: opening Salvage Bench...';
    return true;
  }

  if (now - hs.lastActAt < 320) return true;
  const target = candidates[0];
  if (hs.lastHandle === target.handle && now - hs.lastHandleAt < 850) return true;
  if (hs.lastHandle === target.handle && now - hs.lastHandleAt >= 850) {
    hs.sameTries += 1;
    if (hs.sameTries >= 2) {
      hs.failedHandles.add(target.handle);
      hs.lastHandle = 0;
      hs.sameTries = 0;
      return true;
    }
  } else {
    hs.sameTries = 0;
  }

  const pkt = buildSalvageItemPacket(INV.MAIN, target.handle);
  if (pkt && sendPacketSafe(api, pkt)) {
    hs.lastHandle = target.handle;
    hs.lastHandleAt = now;
    hs.lastActAt = now;
    hs.sendFailHandle = 0;
    hs.sendFailTries = 0;
    if (typeof invalidateInventoryCache === 'function') invalidateInventoryCache();
    log(`[Hideout] Salvaged ${target.baseName || target.base || 'item'} (0x0085)`);
  } else {
    hs.lastActAt = now;
    hs.sendFailTries = hs.sendFailHandle === target.handle ? (hs.sendFailTries || 0) + 1 : 1;
    hs.sendFailHandle = target.handle;
    if (hs.sendFailTries >= 2) {
      hs.failedHandles.add(target.handle);
      hs.lastHandle = 0;
      hs.sameTries = 0;
      hs.sendFailHandle = 0;
      hs.sendFailTries = 0;
    }
  }
  S.statusMessage = `Hideout: salvaging gear (${candidates.length} left)`;
  return true;
}

export function hideoutTick(player, areaInfo, now) {
  if (!player || !areaInfo || !areaInfo.isValid) return false;
  if (!isHideoutArea(areaInfo) && areaInfo.areaId !== 'G_Endgame_Town') return false;
  if (S.settings.hideoutAutoEnabled === false) {
    MI.release('hideout');
    MI.release('stash');
    releaseMapperStashLock();
    return false;
  }
  if (areaInfo.isLoaded === false || POE2Cache.inLoadingTransition || !isInGameMemorySafe(poe2)) {
    MI.release('hideout');
    MI.release('stash');
    S.statusMessage = 'Hideout: waiting for area load...';
    return false;
  }

  if (S.currentState === STATE.HIDEOUT_SUSPENDED) {
    MI.release('hideout');
    MI.release('stash');
    S.statusMessage = `Hideout Suspended: ${S.hideoutSuspendReason || 'Paused'}`;
    return true;
  }

  if (!S.hideoutSkipExistingPortalUntil) {
    onArriveHideout(now);
  }
  if (!S._preexistingPortalsCaptured && areaInfo.isLoaded !== false) {
    S._preexistingPortalsCaptured = capturePreexistingHideoutPortals();
  }

  if (runHideoutWellStep(player, now)) return true;

  if (runDoryaniIdentifyStep(player, now)) return true;

  if (runHideoutSalvageStep(player, now)) return true;

  if (runStashDumpStep(player, now)) return true;
  if (restockWaystonesFromStash(player, now)) return true;

  if (!_cachedMapDevice || now < _cachedMapDeviceAt || now - _cachedMapDeviceAt >= 500) {
    _cachedMapDevice = findMapDeviceEntity(player);
    _cachedMapDeviceAt = now;
  }
  const device = _cachedMapDevice;
  if (!device) {
    MI.release('hideout');
    S.statusMessage = 'Hideout: Map Device not found';
    return true;
  }

  const dist = Math.hypot(device.gridX - player.gridX, device.gridY - player.gridY);

  switch (S.currentState) {
    case STATE.IDLE:
    case STATE.MAP_COMPLETE:
      setState(STATE.HIDEOUT_CHECK_PORTALS);
      return true;
    case STATE.HIDEOUT_CHECK_PORTALS:
      return stepHideoutCheckPortals(player, now);
    case STATE.HIDEOUT_OPEN_MAP_DEVICE:
      return stepHideoutOpenMapDevice(device, dist, now);
    case STATE.HIDEOUT_WAIT_ATLAS:
      return stepHideoutWaitAtlas(now);
    case STATE.HIDEOUT_SELECT_MAP:
      return stepHideoutSelectMap(now);
    case STATE.HIDEOUT_WAIT_TPM:
    case STATE.HIDEOUT_PLACE_WAYSTONE:
      return stepHideoutPlaceWaystone(now);
    case STATE.HIDEOUT_PLACE_PRECURSORS:
      return stepHideoutPlacePrecursors(now);
    case STATE.HIDEOUT_ACTIVATE_MAP:
      return stepHideoutActivateMap(now);
    case STATE.HIDEOUT_WAIT_PORTAL:
      return stepHideoutWaitPortal(player, now);
    case STATE.HIDEOUT_ENTER_PORTAL:
      return stepHideoutEnterPortal(player, now);
    case STATE.HIDEOUT_SUSPENDED:
      MI.release('hideout');
      S.statusMessage = `Hideout Suspended: ${S.hideoutSuspendReason || 'Paused'}`;
      return true;
    default:
      setState(STATE.HIDEOUT_CHECK_PORTALS);
      return true;
  }
}

export default {
  isNonMapArea,
  isHideoutArea,
  EXCLUDED_MAP_NAMES,
  isExcludedAtlasMap,
  interactWithEntity,
  findActiveMapPortal,
  findMapDeviceEntity,
  sendAtlasTraverse,
  WAYSTONE_BREAKER_RULES,
  fingerprintBuild,
  auditWaystone,
  pickBestWaystone,
  tryHandleDeathReturn,
  handleMapComplete,
  onArriveHideout,
  resumeHideoutFromSuspend,
  runStashDumpStep,
  runHideoutWellStep,
  runHideoutSalvageStep,
  restockWaystonesFromStash,
  planTabletRollStep,
  findTabletToPlace,
  identifyUnidentifiedTablets,
  selectBestAtlasNode,
  hideoutTick,
};
