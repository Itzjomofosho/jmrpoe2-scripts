import { POE2Cache, poe2 } from './poe2_cache.js';
import { Settings } from './Settings.js';
import { resolveUnifiedBuildHazardProfile } from './core/build_hazard_profile.js';
import { isInGameMemorySafe, isUserPtr, isPlacedUiRect } from './core/offsets.js';
import {
  isEmbeddedWindowMode,
  hasSuiteModule,
  isSuiteModuleEnabled,
  requestOpenSuiteModule,
  consumePendingSuiteModuleTab,
  onSessionReset,
} from './core/unified_menu_host.js';
import {
  readInventory,
  moveByHandle,
  findStashTabs,
  getStashTabs,
  requestStashTab,
  hasCursorItem,
  isSafeDepositTab,
  applyBoundedSlotExtent,
  MAX_ITEM_GRID_W,
  MAX_ITEM_GRID_H,
  INV,
  INV_NAMES,
  POE2_PLAYER_INVENTORY_COUNT,
} from './inventory.js';
import { isValuableByTaxonomy, isWaystoneT15Plus, isTabletItem } from './generated/item_taxonomy.js';
import { evaluateTabletItem } from './core/poe2_intel_catalogs.js';
import { createSafeStore } from './core/safe_store.js';
import { isNonMapArea } from './generated/world_areas_db.js';
import { lookupModInfo, matchWaystoneHazard, evaluateWaystoneModHazards } from './generated/poe2_mod_index.js';
import { resolveUniqueByArtKey } from './generated/poe2_uniques_index.js';
import {
  isCellLocked,
  isItemInLockedCell,
  renderLockedSlotsGrid,
  getLockedCellCount,
  getSavedFilters,
  upsertSavedFilter,
  deleteSavedFilter,
  matchItemsWithQuery,
  isTransferAbortRequested,
  drawInventoryQueueHighlights,
  getSharedStashMoveDelayMs,
  setSharedStashMoveDelayMs,
} from './core/inventory_locks.js';
import {
  PALETTE,
  colorToU32,
  escImGui,
  rawDrawText,
  getCachedMV,
  getEffectiveAvailWidth,
  withTheme,
  withWindow,
  setStandaloneWindowHints,
  withChild,
  withCombo,
  withTable,
  withAccordion,
  statusBadge,
  progressMeter,
  dockButton,
  uiButton,
  uiConfirmButton,
  uiToggle,
  uiSliderInt,
  uiSearchBox,
  uiTextInput,
  uiSpinner,
  uiKpiStrip,
  uiPresetStrip,
  uiChipGroup,
  uiStackedBar,
  uiSortableTableHeader,
  uiHelpMarker,
  uiTooltip,
  uiWrappedText,
  uiEmptyState,
  isExpertMode,
  segmentedTabs,
  gradientDivider,
  gradientHeaderBar,
  withCard,
  safeInvisibleButton,
  pushToast,
  naturalCompare,
} from './core/imgui_theme.js';

const PLUGIN_NAME = 'inventory_viewer';

const RARITY_NAMES = ['Normal', 'Magic', 'Rare', 'Unique'];
const RARITY_COLORS = [
  [0.82, 0.84, 0.88, 1.0],
  [0.35, 0.55, 1.0, 1.0],
  [0.98, 0.85, 0.25, 1.0],
  [0.98, 0.52, 0.14, 1.0],
];

function getRarityColor(rarity) {
  const idx = Number.isInteger(rarity) ? rarity : 0;
  return RARITY_COLORS[idx] ?? RARITY_COLORS[0];
}

function getRarityName(rarity) {
  const idx = Number.isInteger(rarity) ? rarity : 0;
  return RARITY_NAMES[idx] ?? 'Normal';
}

const INVENTORY_NAMES = INV_NAMES;

const DEFAULT_MOVE_DELAY_MS = 60;
const TAB_LOAD_WAIT_MS = 650;
const MAX_TAB_LOAD_RETRIES = 2;
const MAX_CONSECUTIVE_MOVE_FAILS = 3;
const VIEWER_VERIFY_TIMEOUT_MS = 800;

let _moveDelayMs = DEFAULT_MOVE_DELAY_MS;
let _itemSearchQuery = '';
let _invertSearch = false;
let _showEvBadges = true;
let _activeTabIdx = 0;
let _vendorGridOverlay = true;
let _vendorMinEv = 3;
let _vendorCustomRx = '';
let _rxCustomText = '';
let _rxMinQuantPct = 0;
let _rxMinPackPct = 0;
let _rxMinWsDropPct = 0;
let _unsubAreaChange = null;
let _invRevision = 0;
let _invListFp = -1;
let _vendorHitKeysMemo = null;
let _invFallbackFp = -1;

const _listSortState = { colIdx: 2, colId: 'ev', asc: false };
const _nwTabSortState = { colIdx: 2, colId: 'chaos', asc: false };
const _nwTopSortState = { colIdx: 2, colId: 'ev', asc: false };
const _vendorSortState = { colIdx: 3, colId: 'score', asc: false };

const _inMoveQueueScratch = [];

function resolveItemGridW(item) {
  const b = Number(item?.baseGridWidth);
  if (Number.isFinite(b) && b >= 1 && b <= MAX_ITEM_GRID_W) return Math.trunc(b);
  return applyBoundedSlotExtent(item?.width ?? item?.w, 1, MAX_ITEM_GRID_W);
}

function resolveItemGridH(item) {
  const b = Number(item?.baseGridHeight);
  if (Number.isFinite(b) && b >= 1 && b <= MAX_ITEM_GRID_H) return Math.trunc(b);
  return applyBoundedSlotExtent(item?.height ?? item?.h, 1, MAX_ITEM_GRID_H);
}

function resolveUniqueDisplayName(item) {
  const raw = String(item?.uniqueName || item?.unique || '').trim();
  if (!raw) return '';
  const resolved = resolveUniqueByArtKey(raw);
  if (Array.isArray(resolved) && resolved.length === 1) return resolved[0];
  return raw;
}

function getShortNameFromPath(pathStr) {
  if (!pathStr) return '<unknown>';
  const parts = String(pathStr).split('/');
  return parts[parts.length - 1] || pathStr;
}

function getItemDisplayName(item) {
  if (!item) return '<unknown>';
  const uniq = resolveUniqueDisplayName(item);
  if (uniq) return uniq;
  if (item.fullName && item.fullName.length > 0) return item.fullName;
  if (item.baseName && item.baseName.length > 0) return item.baseName;
  if (item.base && item.base.length > 0) return item.base;
  if (item.name && item.name.length > 0) return item.name;
  return getShortNameFromPath(item.itemPath || item.metadataPath || item.path);
}

function getItemChaosEv(item) {
  if (!item) return 0;
  const uniq = resolveUniqueDisplayName(item);
  const unitEv =
    POE2Cache.getItemPriceChaos({
      uniqueName: uniq || item.uniqueName || item.unique,
      name: uniq || item.uniqueName || item.unique || item.fullName || item.baseName || item.base || item.name,
      fullName: item.fullName,
      baseName: item.baseName || item.base,
    }) || 0;
  return unitEv * Math.max(1, item.stackSize || item.stack || 1);
}

const MOD_CACHE_TTL_MS = 3000;
const MOD_CACHE_MAX = 640;
const _modCache = new Map();

const _modHitScratch = { mods: null, hit: true };
function _modHit(mods, hit) {
  _modHitScratch.mods = mods;
  _modHitScratch.hit = hit;
  return _modHitScratch;
}

function getItemModsCachedWithHit(addr) {
  if (!Number.isSafeInteger(addr) || addr <= 0 || addr > 0x7fffffffffff || !isInGameState()) {
    return _modHit(null, true);
  }
  const now = Date.now();
  const cached = _modCache.get(addr);
  if (cached && now - cached.ts < MOD_CACHE_TTL_MS) {
    return _modHit(cached.mods, true);
  }
  const api = POE2Cache.getRawPOE2() || poe2;
  if (!api || typeof api.getItemMods !== 'function') {
    return _modHit(null, true);
  }
  let mods;
  try {
    mods = api.getItemMods(addr) || null;
  } catch (_) {
    mods = null;
  }
  if (_modCache.size >= MOD_CACHE_MAX) {
    const firstKey = _modCache.keys().next().value;
    if (firstKey !== undefined) _modCache.delete(firstKey);
  }
  _modCache.set(addr, { ts: now, mods });
  return _modHit(mods, false);
}

function getItemModsCached(addr) {
  return getItemModsCachedWithHit(addr).mods;
}

const moveQueue = [];
const moveQueueKeys = new Set();
let moveTotalEnqueued = 0;
let lastMoveDispatchAt = 0;
let moveSuccessCount = 0;
let moveFailCount = 0;
let consecutiveMoveFails = 0;
let _visStashCheckAt = 0;
let _visStashOpen = false;
let _pendingViewerVerify = null;

function releaseViewerStashLock() {
  if (typeof POE2Cache.releaseStashTransferLock === 'function') {
    POE2Cache.releaseStashTransferLock(PLUGIN_NAME);
  }
  POE2Cache.releaseInteraction(PLUGIN_NAME);
}

function clearMoveQueue() {
  moveQueue.length = 0;
  moveQueueKeys.clear();
  moveTotalEnqueued = 0;
  lastMoveDispatchAt = 0;
  consecutiveMoveFails = 0;
  _pendingViewerVerify = null;
  releaseViewerStashLock();
}

function isInGameState() {
  const api = POE2Cache.getRawPOE2() || poe2;
  if (POE2Cache.inLoadingTransition || !isInGameMemorySafe(api)) return false;
  const area = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  if (area && area.isLoaded === false) return false;
  return true;
}

function isSafeStashArea() {
  const area = POE2Cache.getAreaInfo();
  if (!area || (!area.areaId && !area.name && !area.areaName)) return false;
  return isNonMapArea(area);
}

function isStashPanelOpen(tabs) {
  if (!isInGameState()) return false;
  if (!Array.isArray(tabs) || tabs.length === 0) return false;
  const hasExplicitVis = tabs.some((t) => t && typeof t.isVisible === 'boolean');
  if (hasExplicitVis) {
    if (tabs.some((t) => t && t.isVisible === true)) return true;
  }
  const api = POE2Cache.getRawPOE2() || poe2;
  if (typeof api?.getVisibleInventories === 'function') {
    const now = Date.now();
    if (now - _visStashCheckAt >= 250) {
      _visStashCheckAt = now;
      _visStashOpen = false;
      try {
        const vis = api.getVisibleInventories({ includeHidden: false }) || [];
        const tabInvIds = new Set();
        for (let i = 0; i < tabs.length; i++) {
          if (tabs[i]?.invId != null) tabInvIds.add(tabs[i].invId);
        }
        _visStashOpen = vis.some(
          (v) =>
            v && v.isVisible !== false && (v.inventoryId > POE2_PLAYER_INVENTORY_COUNT || tabInvIds.has(v.inventoryId))
        );
      } catch (_) {
        _visStashOpen = false;
      }
    }
    return _visStashOpen;
  }
  return !hasExplicitVis;
}

export function enqueueMoveAll(items, dir, tabId) {
  if (!Array.isArray(items) || tabId == null) {
    if (Array.isArray(items) && items.length === 0) clearMoveQueue();
    return 0;
  }
  const bagAtEnqueue = dir === 'in' ? readInventory(INV.MAIN) : null;
  const bagHandleSet =
    bagAtEnqueue && Array.isArray(bagAtEnqueue.items)
      ? new Set(bagAtEnqueue.items.map((it) => it && it.handle).filter((h) => h != null))
      : null;

  let added = 0;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item) continue;
    if (dir === 'in' && isItemInLockedCell(item)) continue;
    const handle = item.slotId ?? item.handle ?? item.itemSlotHandle;
    if (handle == null) continue;
    const qKey = `${dir}:${tabId}:${handle}`;
    if (moveQueueKeys.has(qKey)) continue;
    moveQueueKeys.add(qKey);
    moveQueue.push({
      dir,
      tabId,
      handle,
      slotX: item.slotX ?? item.x ?? -1,
      slotY: item.slotY ?? item.y ?? -1,
      width: resolveItemGridW(item),
      height: resolveItemGridH(item),
      name: getItemDisplayName(item),
      verifiedInBagAtEnqueue: Boolean(bagHandleSet && bagHandleSet.has(handle)),
      bagUnreadableAtEnqueue: dir === 'in' && !bagHandleSet,
    });
    added++;
  }
  moveTotalEnqueued += added;
  return added;
}

function waitOrRequestUnloadedTab(job, tabs, now) {
  if (!Array.isArray(tabs) || tabs.length === 0) return 'ready';
  const targetTab = tabs.find((t) => t && t.tabId === job.tabId);
  if (!targetTab) return 'skip';
  if (job.dir === 'in' && !isSafeDepositTab(targetTab, tabs).safe) return 'skip';
  if (targetTab.loaded !== false) return 'ready';
  if (job._tabReqAt && now - job._tabReqAt < TAB_LOAD_WAIT_MS) return 'wait';

  if (!job._tabReqAt) {
    try {
      requestStashTab(job.tabId);
    } catch (_) {}
    job._tabReqAt = now;
    job._tabRetries = 0;
    lastMoveDispatchAt = now;
    return 'wait';
  }
  job._tabRetries = (job._tabRetries || 0) + 1;
  if (job._tabRetries <= MAX_TAB_LOAD_RETRIES) {
    try {
      requestStashTab(job.tabId);
    } catch (_) {}
    job._tabReqAt = now;
    lastMoveDispatchAt = now;
    return 'wait';
  }
  return 'skip';
}

function recordMoveFail(reason) {
  moveFailCount++;
  consecutiveMoveFails++;
  if (consecutiveMoveFails >= MAX_CONSECUTIVE_MOVE_FAILS) {
    clearMoveQueue();
    pushToast(
      'Inventory Viewer',
      `Move halted after ${MAX_CONSECUTIVE_MOVE_FAILS} failures (${reason})`,
      'crimson',
      3.0
    );
    return true;
  }
  return false;
}

function readViewerTabTotals(tabInvId) {
  if (tabInvId == null || tabInvId <= 0) return null;
  const inv = readInventory(tabInvId);
  if (!inv || !Array.isArray(inv.items)) return null;
  let stacks = 0;
  for (let i = 0; i < inv.items.length; i++) {
    const it = inv.items[i];
    if (it) stacks += Math.max(1, Number(it.stack ?? it.stackSize ?? 1) || 1);
  }
  return { count: inv.items.length, stacks };
}

function settlePendingViewerVerify(now) {
  if (!_pendingViewerVerify) return 'idle';
  const pv = _pendingViewerVerify;
  if (pv.dir === 'in') {
    const bag = readInventory(INV.MAIN);
    if (bag && Array.isArray(bag.items)) {
      const cur = bag.items.find((it) => it && it.handle === pv.handle);
      const curStack = cur ? Math.max(1, Number(cur.stack ?? cur.stackSize ?? 1) || 1) : 0;
      if (!cur || curStack < Math.max(1, Number(pv.prevStack) || 1)) {
        _pendingViewerVerify = null;
        moveSuccessCount++;
        consecutiveMoveFails = 0;
        return 'settled';
      }
    }
    if (pv.tabInvId != null && pv.prevDestCount >= 0) {
      const destNow = readViewerTabTotals(pv.tabInvId);
      if (destNow && (destNow.count > pv.prevDestCount || destNow.stacks > pv.prevDestStacks)) {
        _pendingViewerVerify = null;
        moveSuccessCount++;
        consecutiveMoveFails = 0;
        return 'settled';
      }
    }
  } else if (pv.dir === 'out') {
    if (pv.tabInvId != null) {
      const srcTab = readInventory(pv.tabInvId);
      if (srcTab && Array.isArray(srcTab.items)) {
        const cur = srcTab.items.find((it) => it && it.handle === pv.handle);
        const curStack = cur ? Math.max(1, Number(cur.stack ?? cur.stackSize ?? 1) || 1) : 0;
        if (!cur || curStack < Math.max(1, Number(pv.prevStack) || 1)) {
          _pendingViewerVerify = null;
          moveSuccessCount++;
          consecutiveMoveFails = 0;
          return 'settled';
        }
      }
    }
    if (pv.prevDestCount >= 0) {
      const bagNow = readViewerTabTotals(INV.MAIN);
      if (bagNow && (bagNow.count > pv.prevDestCount || bagNow.stacks > pv.prevDestStacks)) {
        _pendingViewerVerify = null;
        moveSuccessCount++;
        consecutiveMoveFails = 0;
        return 'settled';
      }
    }
  }
  if (now - pv.sentAt < VIEWER_VERIFY_TIMEOUT_MS) return 'waiting';
  _pendingViewerVerify = null;
  recordMoveFail(`unconfirmed (>${VIEWER_VERIFY_TIMEOUT_MS}ms)`);
  return 'failed';
}

function deferViewerTabJobs(job) {
  let deferredCount = 1;
  for (let i = moveQueue.length - 1; i >= 0; i--) {
    const qj = moveQueue[i];
    if (qj && qj.tabId === job.tabId) {
      moveQueueKeys.delete(`${qj.dir}:${qj.tabId}:${qj.handle}`);
      moveQueue.splice(i, 1);
      deferredCount++;
    }
  }
  moveFailCount += deferredCount;
  lastMoveDispatchAt = 0;
  pushToast(
    'Inventory Viewer',
    `Deferred ${deferredCount} item(s) for unloaded/unsafe tab #${job.tabId}; continuing remaining tabs`,
    'amber',
    2.6
  );
  if (moveQueue.length === 0) {
    moveTotalEnqueued = 0;
    releaseViewerStashLock();
  }
}

function checkViewerAbortGuards(opts) {
  if (!isInGameState()) {
    clearMoveQueue();
    return false;
  }
  if (typeof ImGui !== 'undefined' && isTransferAbortRequested(ImGui)) {
    clearMoveQueue();
    pushToast('Inventory Viewer', 'Move queue aborted (RMB / ESC)', 'amber', 2.2);
    return false;
  }
  if (opts?.enforceAreaAndStash && !isSafeStashArea()) {
    clearMoveQueue();
    pushToast('Inventory Viewer', 'Move queue aborted: left hideout/town', 'amber', 2.2);
    return false;
  }
  return true;
}

function checkViewerQueuePreconditions(now, opts) {
  if (!checkViewerAbortGuards(opts)) return false;
  if (hasCursorItem()) return false;

  const delay = Math.max(40, getSharedStashMoveDelayMs(Number(_moveDelayMs) || DEFAULT_MOVE_DELAY_MS));
  if (now - lastMoveDispatchAt < delay) return false;

  if (
    typeof POE2Cache.requestStashTransferLock === 'function' &&
    !POE2Cache.requestStashTransferLock(PLUGIN_NAME, Math.max(1500, delay * 4))
  ) {
    return false;
  }
  return true;
}

function verifyAndSnapshotMoveSource(job, tabMeta, now, opts = null) {
  if (job.dir === 'in') {
    const mustVerifyLiveBag = Boolean(
      job.verifiedInBagAtEnqueue || job.bagUnreadableAtEnqueue || opts?.enforceAreaAndStash
    );
    if (!mustVerifyLiveBag) {
      const destSnap = tabMeta && tabMeta.invId != null ? readViewerTabTotals(tabMeta.invId) : null;
      return { status: 'ready', prevStack: 1, shouldVerify: false, destSnap };
    }
    const bag = readInventory(INV.MAIN);
    if (!bag || !Array.isArray(bag.items)) {
      moveQueue.unshift(job);
      moveQueueKeys.add(`${job.dir}:${job.tabId}:${job.handle}`);
      lastMoveDispatchAt = now;
      return { status: 'defer' };
    }
    const found = bag.items.find((it) => it && it.handle === job.handle);
    if (!found) {
      recordMoveFail('stale handle');
      return { status: 'stale' };
    }
    const prevStack = Math.max(1, Number(found.stack ?? found.stackSize ?? 1) || 1);
    const destSnap = tabMeta && tabMeta.invId != null ? readViewerTabTotals(tabMeta.invId) : null;
    return { status: 'ready', prevStack, shouldVerify: true, destSnap };
  }

  let prevStack = 1;
  let verifiedInSrcTab = false;
  if (tabMeta && tabMeta.invId != null) {
    const srcTab = readInventory(tabMeta.invId);
    if (srcTab && Array.isArray(srcTab.items)) {
      const found = srcTab.items.find((it) => it && it.handle === job.handle);
      if (!found) {
        recordMoveFail('stale stash handle');
        return { status: 'stale' };
      }
      prevStack = Math.max(1, Number(found.stack ?? found.stackSize ?? 1) || 1);
      verifiedInSrcTab = true;
    }
  }
  const bagSnap = readViewerTabTotals(INV.MAIN);
  return {
    status: 'ready',
    prevStack,
    shouldVerify: Boolean(verifiedInSrcTab || bagSnap),
    destSnap: bagSnap,
  };
}

export function processMoveQueue(now = Date.now(), opts = {}) {
  if ((_pendingViewerVerify || moveQueue.length > 0) && !checkViewerAbortGuards(opts)) {
    return false;
  }
  if (_pendingViewerVerify) {
    const vState = settlePendingViewerVerify(now);
    if (vState === 'waiting') return false;
  }
  if (moveQueue.length === 0) {
    if (moveTotalEnqueued > 0 && !_pendingViewerVerify) {
      moveTotalEnqueued = 0;
      releaseViewerStashLock();
    }
    return false;
  }
  if (!checkViewerQueuePreconditions(now, opts)) return false;

  const delay = Math.max(40, getSharedStashMoveDelayMs(Number(_moveDelayMs) || DEFAULT_MOVE_DELAY_MS));
  const head = moveQueue[0];
  if (!head) {
    moveQueue.shift();
    return false;
  }
  if (head._tabReqAt && now - head._tabReqAt < TAB_LOAD_WAIT_MS) {
    const cachedTabs = getStashTabs(false) || [];
    const closedDuringWait =
      cachedTabs.length > 0 &&
      cachedTabs.some((t) => t && typeof t.isVisible === 'boolean') &&
      !isStashPanelOpen(cachedTabs);
    if ((opts?.enforceAreaAndStash && !isStashPanelOpen(cachedTabs)) || closedDuringWait) {
      clearMoveQueue();
      pushToast('Inventory Viewer', 'Move queue paused: Stash panel closed', 'amber', 2.2);
    }
    return false;
  }

  const forceRefreshTabs = Boolean(head._tabReqAt && now - head._tabReqAt >= TAB_LOAD_WAIT_MS);
  const tabs = getStashTabs(forceRefreshTabs) || [];
  const hasExplicitClosed =
    tabs.length > 0 && tabs.some((t) => t && typeof t.isVisible === 'boolean') && !isStashPanelOpen(tabs);
  if ((opts?.enforceAreaAndStash && !isStashPanelOpen(tabs)) || hasExplicitClosed) {
    clearMoveQueue();
    pushToast('Inventory Viewer', 'Move queue paused: Stash panel closed', 'amber', 2.2);
    return false;
  }

  const tabStatus = waitOrRequestUnloadedTab(head, tabs, now);
  if (tabStatus === 'wait') return false;

  const job = moveQueue.shift();
  moveQueueKeys.delete(`${job.dir}:${job.tabId}:${job.handle}`);
  if (tabStatus === 'skip') {
    deferViewerTabJobs(job);
    return false;
  }

  const destTabMeta = tabs.find((t) => t && t.tabId === job.tabId) || null;
  const srcCheck = verifyAndSnapshotMoveSource(job, destTabMeta, now, opts);
  if (srcCheck.status !== 'ready') return false;

  if (
    typeof POE2Cache.claimInteraction === 'function' &&
    !POE2Cache.claimInteraction(PLUGIN_NAME, job.handle, Math.max(500, delay * 2))
  ) {
    moveQueue.unshift(job);
    moveQueueKeys.add(`${job.dir}:${job.tabId}:${job.handle}`);
    return false;
  }

  lastMoveDispatchAt = now;

  const ok = moveByHandle(job.dir, job.tabId, job.handle);
  if (ok) {
    if (srcCheck.shouldVerify) {
      _pendingViewerVerify = {
        handle: job.handle,
        prevStack: srcCheck.prevStack,
        tabId: job.tabId,
        tabInvId: destTabMeta?.invId ?? null,
        prevDestCount: srcCheck.destSnap ? srcCheck.destSnap.count : -1,
        prevDestStacks: srcCheck.destSnap ? srcCheck.destSnap.stacks : -1,
        dir: job.dir,
        sentAt: now,
        name: job.name,
      };
    } else {
      moveSuccessCount++;
      consecutiveMoveFails = 0;
    }
  } else {
    recordMoveFail('send failed');
  }

  if (moveQueue.length === 0 && !_pendingViewerVerify) {
    moveTotalEnqueued = 0;
    releaseViewerStashLock();
  }
  return ok;
}

export function getMoveQueueLength() {
  return moveQueue.length;
}

export const REGEX_EXCLUSION_CHIPS = Object.freeze([
  { id: 'temp_chains', label: 'Temp Chains', token: 'temporal chains', localToken: 'temporal chains|temporalchains' },
  {
    id: 'less_recovery',
    label: 'Less Recovery',
    token: 'less recovery',
    localToken: 'less recovery|liferecovery|recoveryrate',
  },
  { id: 'no_regen', label: 'No Regen', token: 'cannot regenerate', localToken: 'cannot regenerate|noregen' },
  { id: 'no_leech', label: 'No Leech', token: 'cannot leech', localToken: 'cannot leech|noleech' },
  {
    id: 'ele_weak',
    label: 'Ele Weakness',
    token: 'elemental weakness',
    localToken: 'elemental weakness|elementalweakness',
  },
  { id: 'enfeeble', label: 'Enfeeble', token: 'enfeeble', localToken: 'enfeeble' },
  {
    id: 'minus_max_res',
    label: '-Max Res',
    token: 'maximum player res',
    localToken: 'maximum player res|maxres|maximumresist',
  },
  { id: 'burning_ground', label: 'Burning Ground', token: 'burning ground', localToken: 'burning ground|groundburn' },
  { id: 'chilled_ground', label: 'Chilled Ground', token: 'chilled ground', localToken: 'chilled ground|groundchill' },
  { id: 'shocked_ground', label: 'Shocked Ground', token: 'shocked ground', localToken: 'shocked ground|groundshock' },
  { id: 'monster_crit', label: 'Crit Multi', token: 'critical strike', localToken: 'critical strike|criticalstrike' },
  {
    id: 'monster_speed',
    label: 'Monster Speed',
    token: 'increased monster.*speed',
    localToken: 'increased monster.*speed|monsterspeed',
  },
  { id: 'ele_pen', label: 'Ele Pen', token: 'penetrates', localToken: 'penetrates|penetration' },
  {
    id: 'extra_chaos',
    label: 'Extra Chaos',
    token: 'extra chaos',
    localToken: 'extra chaos|damageaschaos|chaosdamage',
  },
  {
    id: 'less_cd',
    label: 'Less Cooldown',
    token: 'cooldown recovery',
    localToken: 'cooldown recovery|cooldownrecovery',
  },
]);

export const REGEX_INCLUSION_CHIPS = Object.freeze([
  { id: 't15_16', label: 'Tier 15/16', token: 'waystone tier: 1[56]' },
  { id: 'quant', label: 'Item Quant', token: 'item quantity', localToken: 'item quantity|itemquantity', modOnly: true },
  { id: 'rarity', label: 'Item Rarity', token: 'item rarity', localToken: 'item rarity|itemrarity', modOnly: true },
  { id: 'pack_size', label: 'Pack Size', token: 'pack size', localToken: 'pack size|packsize', modOnly: true },
  {
    id: 'rare_monsters',
    label: 'Rare Monsters',
    token: 'rare monsters',
    localToken: 'rare monsters|raremonsters',
    modOnly: true,
  },
  {
    id: 'waystone_drop',
    label: 'Waystone Drop%',
    token: 'waystone drop',
    localToken: 'waystone drop|waystonechance',
    modOnly: true,
  },
  { id: 'breach_del_rit', label: 'Mechanics', token: 'breach|delirium|ritual|expedition' },
]);

export const REGEX_PRESETS = Object.freeze([
  {
    id: 'safe_t15',
    label: 'Safe T15+ Juiced',
    tone: 'emerald',
    desc: 'T15-16 Waystones with Pack Size, excluding Temp Chains, Less Recovery, -Max Res & Burning Ground.',
    exclude: ['temp_chains', 'less_recovery', 'minus_max_res', 'burning_ground'],
    include: ['t15_16', 'pack_size'],
    custom: '',
  },
  {
    id: 'tablets',
    label: 'Precursor Tablets',
    tone: 'cyan',
    desc: 'Breach, Delirium, Ritual & Expedition Precursor Tablets.',
    exclude: [],
    include: ['breach_del_rit'],
    custom: 'precursor tablet',
  },
  {
    id: 'currency_top',
    label: 'High-Value Currency',
    tone: 'gold',
    desc: 'Divines, Exalts, Chaos, Annuls, Mirrors, Perfect/Greater Jewellers.',
    exclude: [],
    include: [],
    custom: 'divine|exalted|chaos|annul|mirror|perfect jeweller|greater jeweller',
  },
  {
    id: 'cores_omens',
    label: 'Soul Cores & Omens',
    tone: 'amber',
    desc: 'Soul Cores, Omens & Audience with the King.',
    exclude: [],
    include: [],
    custom: 'soul core|omen of|audience with',
  },
  {
    id: 'uncut_gems',
    label: 'Uncut Gems (18-20)',
    tone: 'info',
    desc: 'Level 18-20 Uncut Skill, Support & Spirit Gems.',
    exclude: [],
    include: [],
    custom: 'uncut.*gem.*(18|19|20)',
  },
  {
    id: 'camp_ms_boots',
    label: 'Vendor: MS Boots',
    tone: 'emerald',
    desc: 'Campaign vendor regex for 15-35% Movement Speed boots + Life/Resist (meloman766).',
    exclude: [],
    include: [],
    custom: '(1[5-9]|2\\d|3\\d)%.*movement speed',
  },
  {
    id: 'camp_caster_skills',
    label: 'Vendor: +Skill Gems',
    tone: 'violet',
    desc: 'Campaign vendor regex for +Level to Spell/Attack/Minion Skills weapons & amulets.',
    exclude: [],
    include: [],
    custom: '\\+[1-5] to level of all.*skill',
  },
  {
    id: 'camp_salvage',
    label: 'Vendor: Salvage/Qual',
    tone: 'amber',
    desc: 'Campaign vendor regex for Artificer Socket / Quality salvage bench items.',
    exclude: [],
    include: [],
    custom: 'sockets:|superior|quality: \\+',
  },
  {
    id: 'liquids_bones',
    label: '1.0 Liquids & Bones',
    tone: 'violet',
    desc: 'PoE2 1.0 Delirium Liquids (Ire..Isolation) & Abyssal Bones (Jawbone/Collarbone/Cranium/Vertebrae).',
    exclude: [],
    include: [],
    custom:
      'liquid (ire|guilt|greed|paranoia|envy|disgust|despair|fear|suffering|isolation)|jawbone|collarbone|cranium|vertebrae',
  },
  {
    id: 's_tier_tablets',
    label: 'S-Tier Tablets',
    tone: 'cyan',
    desc: 'Precursor Tablets with Quantity, Rarity, Additional Mechanics, Rare Monsters or XP.',
    exclude: [],
    include: [],
    custom: 'precursor tablet.*(quantity|rarity|additional|rare monsters|experience)',
  },
  {
    id: 'sekhema_relics',
    label: 'Sekhema Relics',
    tone: 'gold',
    desc: 'PoE2 1.0 Sekhema Relics with Honour Res, Max Honour, Boss Damage, Merchant Choices or Sacred Water.',
    exclude: [],
    include: [],
    custom: 'honour resistance|maximum honour|bosses take|merchant.*additional|sacred water',
  },
  {
    id: 'runeshape_augments',
    label: '1.0 Augments/Idols',
    tone: 'amber',
    desc: 'PoE2 1.0 Runes, Soul Cores, Idols, Abyssal Eyes & Congealed Mist.',
    exclude: [],
    include: [],
    custom: 'soul core|idol|abyssal eye|congealed mist|greater rune|iron rune',
  },
]);

const _stashWealthStore = createSafeStore({
  path: '../../data/stash_wealth_snapshots.json',
  debounceMs: 1200,
  defaults: { tabs: {} },
});
let _stashWealthLoaded = false;
let _stashWealthTabs = Object.create(null);

function ensureStashWealthLoaded() {
  if (_stashWealthLoaded) return;
  _stashWealthLoaded = true;
  try {
    const loaded = _stashWealthStore.load();
    if (loaded && loaded.tabs && typeof loaded.tabs === 'object') {
      _stashWealthTabs = { ...loaded.tabs };
    }
  } catch (_) {
    _stashWealthTabs = Object.create(null);
  }
}

let _lastRecordedNw = null;

export function recordStashWealthSnapshots(nwSummary, now = Date.now()) {
  ensureStashWealthLoaded();
  if (!nwSummary || nwSummary === _lastRecordedNw) return 0;
  _lastRecordedNw = nwSummary;
  if (!Array.isArray(nwSummary.tabs)) return 0;
  let updated = 0;
  for (let i = 0; i < nwSummary.tabs.length; i++) {
    const t = nwSummary.tabs[i];
    if (!t || !t.tabName || t.isBackpack === true || /backpack|inventory/i.test(t.tabName)) continue;
    const key = String(t.tabKey || (t.tabId != null ? `tab:${t.tabId}:${t.tabName}` : t.tabName)).trim();
    if (!key) continue;
    if (t.tabId != null) {
      const pfx = `tab:${t.tabId}:`;
      if (key.startsWith(pfx)) {
        for (const k in _stashWealthTabs) {
          if (k !== key && k.startsWith(pfx)) {
            delete _stashWealthTabs[k];
            updated++;
          }
        }
      }
    }
    const prev = _stashWealthTabs[key];
    const nextChaos = Math.round((Number(t.chaosEv) || 0) * 10) / 10;
    const nextCount = Number(t.itemCount) || 0;
    if (!prev || prev.chaosEv !== nextChaos || prev.itemCount !== nextCount) {
      _stashWealthTabs[key] = {
        tabName: String(t.tabName),
        itemCount: nextCount,
        chaosEv: nextChaos,
        updatedAt: now,
      };
      updated++;
    }
  }
  if (updated > 0) {
    try {
      _stashWealthStore.save({ tabs: { ..._stashWealthTabs } });
    } catch (_) {}
  }
  return updated;
}

export function getPersistentStashWealthSummary(divineRate = 100) {
  ensureStashWealthLoaded();
  const rate = Math.max(1, Number(divineRate) || 100);
  const rows = [];
  let totalChaos = 0;
  let totalItems = 0;
  const keys = Object.keys(_stashWealthTabs);
  for (let i = 0; i < keys.length; i++) {
    const r = _stashWealthTabs[keys[i]];
    if (!r || !r.tabName) continue;
    const c = Number(r.chaosEv) || 0;
    const cnt = Number(r.itemCount) || 0;
    totalChaos += c;
    totalItems += cnt;
    rows.push({
      key: keys[i],
      tabName: r.tabName,
      itemCount: cnt,
      chaosEv: c,
      divineEv: c / rate,
      updatedAt: Number(r.updatedAt) || 0,
    });
  }
  rows.sort((a, b) => b.chaosEv - a.chaosEv || naturalCompare(a.tabName, b.tabName));
  return {
    tabCount: rows.length,
    totalItems,
    totalChaos: Math.round(totalChaos * 10) / 10,
    totalDivines: totalChaos / rate,
    rows,
  };
}

export function clearPersistentStashWealth() {
  ensureStashWealthLoaded();
  _stashWealthTabs = Object.create(null);
  _lastRecordedNw = null;
  try {
    _stashWealthStore.save({ tabs: {} });
  } catch (_) {}
}

export function formatPersistentStashWealthReport(summary) {
  const s = summary && typeof summary === 'object' ? summary : getPersistentStashWealthSummary();
  if (!s.tabCount || !Array.isArray(s.rows) || s.rows.length === 0) {
    return 'Account Stash: 0.00d (0c) across 0 tabs';
  }
  const top = s.rows
    .slice(0, 5)
    .map((r) => `${r.tabName} ${r.divineEv.toFixed(2)}d (${Math.round(r.chaosEv)}c)`)
    .join(', ');
  return `Account Stash: ${s.totalDivines.toFixed(2)}d (${Math.round(s.totalChaos)}c) across ${s.tabCount} tabs | Top: ${top}`;
}

export function computeCurrencyExchangeTable(amount = 1, baseCurrency = 'divine', ratesOverride = null) {
  const qty = Number.isFinite(Number(amount)) && Number(amount) > 0 ? Number(amount) : 1;
  const mp = POE2Cache.getMarketPrices?.();
  const divChaos = Math.max(
    1,
    Number(ratesOverride?.divChaos) ||
      Number(mp?.chaosByName?.['Divine Orb']) ||
      Number(POE2Cache.getItemPriceChaos?.({ name: 'Divine Orb', baseName: 'Divine Orb' })) ||
      100
  );
  const exChaos = Math.max(
    0.05,
    Number(ratesOverride?.exChaos) ||
      Number(mp?.chaosByName?.['Exalted Orb']) ||
      Number(POE2Cache.getItemPriceChaos?.({ name: 'Exalted Orb', baseName: 'Exalted Orb' })) ||
      5
  );
  const exPerDiv = divChaos / exChaos;
  const base = String(baseCurrency || 'divine').toLowerCase();
  const chaos = base === 'chaos' ? qty : base === 'exalt' ? qty * exChaos : qty * divChaos;
  const divine = chaos / divChaos;
  const exalt = chaos / exChaos;
  const tickerText = `Rates: 1 Div = ${exPerDiv >= 10 ? Math.round(exPerDiv) : exPerDiv.toFixed(1)} Ex = ${Math.round(divChaos)}c | 1 Ex = ${exChaos >= 10 ? Math.round(exChaos) : exChaos.toFixed(1)}c`;
  return {
    divChaos,
    exChaos,
    exPerDiv,
    chaos,
    divine,
    exalt,
    tickerText,
  };
}

const _rxExcluded = new Set(['temp_chains', 'less_recovery', 'minus_max_res']);
const _rxIncluded = new Set(['t15_16']);

function syncRegexWithBuildProfile() {
  const prof = resolveUnifiedBuildHazardProfile();
  if (!prof) return false;
  _rxExcluded.clear();
  if (prof.hasOverrides) {
    if (prof.vetoTempChains) _rxExcluded.add('temp_chains');
    if (prof.vetoMinusMaxRes) _rxExcluded.add('minus_max_res');
    if (prof.vetoNoRegen) _rxExcluded.add('no_regen');
    if (prof.vetoNoLeech) _rxExcluded.add('no_leech');
    if (prof.vetoElePen) _rxExcluded.add('ele_pen');
    if (prof.vetoBurningGround) _rxExcluded.add('burning_ground');
    if (prof.vetoChaosDmg && !prof.buildIsCI) _rxExcluded.add('extra_chaos');
    if (prof.vetoEnfeeble) _rxExcluded.add('enfeeble');
    if (prof.vetoLessCooldown) _rxExcluded.add('less_cd');
    if (prof.isES || prof.isCI) _rxExcluded.add('less_recovery');
  } else {
    _rxExcluded.add('temp_chains');
    _rxExcluded.add('minus_max_res');
    if (prof.isES || prof.isCI || prof.esRecovery) {
      _rxExcluded.add('less_recovery');
      _rxExcluded.add('burning_ground');
    }
    if (prof.isLife || prof.isLowLife) {
      _rxExcluded.add('less_recovery');
      _rxExcluded.add('no_regen');
    }
    if (prof.isLowChaosRes && !prof.isCI) {
      _rxExcluded.add('extra_chaos');
    }
    if (prof.manaReliant) {
      _rxExcluded.add('no_regen');
      _rxExcluded.add('less_cd');
    }
    if (prof.isCrit) {
      _rxExcluded.add('enfeeble');
    }
  }
  pushToast('Regex Builder', `Synced ${_rxExcluded.size} hazard exclusions to shared build profile`, 'emerald', 2.2);
  return true;
}

function stripBalancedOuterQuotes(str) {
  let s = String(str || '').trim();
  while (s.length >= 2 && s.startsWith('"') && s.endsWith('"') && !s.slice(1, -1).includes('"')) {
    s = s.slice(1, -1).trim();
  }
  return s;
}

export function buildMinNumberRegex(minVal) {
  const n = Math.floor(Number(minVal));
  if (!Number.isFinite(n) || n <= 0) return '';
  const s = String(Math.min(9999, n));
  const len = s.length;
  const digitRange = (d) => (d === 9 ? '9' : d === 8 ? '[89]' : d === 0 ? '\\d' : `[${d}-9]`);
  const tailDigits = (cnt) => (cnt <= 0 ? '' : cnt === 1 ? '\\d' : cnt === 2 ? '\\d\\d' : `\\d{${cnt}}`);

  if (/^10*$/.test(s)) {
    if (len === 1) return '[1-9]\\d*';
    if (len === 2) return '[1-9]\\d+';
    return `[1-9]\\d{${len - 1},}`;
  }

  const branches = [];
  for (let p = len - 1; p >= 0; p--) {
    const d = Number(s[p]);
    const prefix = s.slice(0, p);
    const rem = len - 1 - p;
    const restAllZero = /^0*$/.test(s.slice(p + 1));

    if (p === len - 1) {
      if (d > 0) branches.push(`${prefix}${digitRange(d)}`);
    } else if (restAllZero) {
      branches.length = 0;
      branches.push(`${prefix}${digitRange(d)}${tailDigits(rem)}`);
    } else if (d < 9) {
      branches.push(`${prefix}${digitRange(d + 1)}${tailDigits(rem)}`);
    }
  }

  const longer = len === 1 ? '[1-9]\\d+' : `[1-9]\\d{${len},}`;
  branches.push(longer);
  return branches.length === 1 ? branches[0] : `(${branches.join('|')})`;
}

export function buildStashRegex(opts = {}) {
  const exSet = opts.excludeIds ? new Set(opts.excludeIds) : _rxExcluded;
  const inSet = opts.includeIds ? new Set(opts.includeIds) : _rxIncluded;
  const custom = stripBalancedOuterQuotes(opts.custom ?? opts.customInclude ?? '');
  const minTier = Number(opts.minTier) || 0;
  const minQuantPct = Math.max(0, Math.floor(Number(opts.minQuantPct) || 0));
  const minPackSizePct = Math.max(0, Math.floor(Number(opts.minPackSizePct) || 0));
  const minWaystoneDropPct = Math.max(0, Math.floor(Number(opts.minWaystoneDropPct) || 0));

  const exTokens = [];
  const localExTokens = [];
  for (let i = 0; i < REGEX_EXCLUSION_CHIPS.length; i++) {
    const c = REGEX_EXCLUSION_CHIPS[i];
    if (exSet.has(c.id)) {
      exTokens.push(c.token);
      localExTokens.push(c.localToken || c.token);
    }
  }
  const inTokens = [];
  for (let i = 0; i < REGEX_INCLUSION_CHIPS.length; i++) {
    const c = REGEX_INCLUSION_CHIPS[i];
    if (inSet.has(c.id)) inTokens.push(c.token);
  }
  if (custom) inTokens.push(custom);

  const parts = [];
  if (exTokens.length > 0) parts.push(`!"${exTokens.join('|')}"`);
  if (inTokens.length > 0) parts.push(`"${inTokens.join('|')}"`);
  if (minQuantPct > 0) parts.push(`"item quantity.*${buildMinNumberRegex(minQuantPct)}%"`);
  if (minPackSizePct > 0) parts.push(`"pack size.*${buildMinNumberRegex(minPackSizePct)}%"`);
  if (minWaystoneDropPct > 0) parts.push(`"waystone drop.*${buildMinNumberRegex(minWaystoneDropPct)}%"`);
  const regex = parts.join(' ');

  const localParts = [];
  if (localExTokens.length > 0) localParts.push(`!"${localExTokens.join('|')}"`);
  const localInTokens = [];
  let needsT15 = minTier >= 15;
  for (let i = 0; i < REGEX_INCLUSION_CHIPS.length; i++) {
    const c = REGEX_INCLUSION_CHIPS[i];
    if (!inSet.has(c.id)) continue;
    if (c.id === 't15_16') {
      needsT15 = true;
    } else {
      localInTokens.push(c.localToken || c.token);
    }
  }
  if (custom) localInTokens.push(custom);
  if (needsT15) localParts.push(`tier>=${minTier >= 15 ? minTier : 15}`);
  else if (minTier > 0) localParts.push(`tier>=${minTier}`);
  if (localInTokens.length > 0) localParts.push(`"${localInTokens.join('|')}"`);
  if (minQuantPct > 0) localParts.push(`"item quantity.*${buildMinNumberRegex(minQuantPct)}%|itemquantity"`);
  if (minPackSizePct > 0) localParts.push(`"pack size.*${buildMinNumberRegex(minPackSizePct)}%|packsize"`);
  if (minWaystoneDropPct > 0)
    localParts.push(`"waystone drop.*${buildMinNumberRegex(minWaystoneDropPct)}%|waystonechance"`);
  const localQuery = localParts.join(' ');

  return {
    regex,
    localQuery,
    length: regex.length,
    withinLimit: regex.length <= 250,
  };
}

export const DEFAULT_VENDOR_RULES = Object.freeze([
  { id: 'high_ev', label: 'Positive-EV Offer (>= Min Chaos)', enabled: true, tone: 'gold' },
  { id: 'salvage', label: 'Superior / Quality / Socket Salvage', enabled: true, tone: 'cyan' },
  { id: 't1_affix', label: 'Premium / T1 Mod (+Skills / MS / Life+Res)', enabled: true, tone: 'emerald' },
  { id: 'valuable_tax', label: 'Currency / Omen / Soul Core / T15+ Waystone', enabled: true, tone: 'amber' },
  { id: 'custom_rx', label: 'Custom Regex Rule', enabled: false, tone: 'info' },
  { id: 'tablet_helper', label: 'Precursor Tablet Helper', enabled: true, tone: 'gold' },
]);

const _vendorRuleEnabled = {
  high_ev: true,
  salvage: true,
  t1_affix: true,
  valuable_tax: true,
  custom_rx: false,
  tablet_helper: true,
};

const VENDOR_LIKE_INV_RX = /vendor|merchant|ritual|gamble|expedition|tribute|trade|offer/i;

const PREMIUM_MOD_RX =
  /level of all .*skills|allskillgemlevel|skillgemlevel|gemlevel|movement\s*speed|movementvelocity|maximum\s*life|increasedlife|flatlife|maximumlife|maximum\s*mana|basemaximummana|increasedmana|all\s*elemental\s*resistances|allresistances|elementalresist|chaosresist|spirit|critical\s*(?:hit|strike)|criticalstrike|attack\s*speed|attackspeed|cast\s*speed|castspeed|spelldamage|localincreasedphysicaldamage|added(?:fire|cold|lightning|chaos|physical)damage|increasedenergyshield/i;

const CHASE_CURRENCY_NAME_RX =
  /\b(?:Divine Orb|Mirror of Kalandra|Hinekora's Lock|Orb of Annulment|Orb of Chance|Chaos Orb|Exalted Orb|Perfect (?:Chaos|Exalted|Regal|Jeweller's) Orb|Greater Jeweller's Orb|Omen of |Soul Core of |Audience with the King|Liquid (?:Despair|Fear|Suffering|Isolation)|Ancient (?:Jawbone|Rib|Collarbone|Cranium|Vertebrae)|(?:Deadly|Victorious|Cowardly) Fate|Congealed Mist)\b/i;

let _compiledVendorRxKey = '';
let _compiledVendorRx = null;

function getCompiledVendorRegex(pattern) {
  const src = String(pattern || '').trim();
  if (!src) return null;
  if (src === _compiledVendorRxKey) return _compiledVendorRx;
  _compiledVendorRxKey = src;
  try {
    _compiledVendorRx = new RegExp(src, 'i');
  } catch (_) {
    _compiledVendorRx = null;
  }
  return _compiledVendorRx;
}

function countPremiumOrT1Mods(mods) {
  if (!mods || !mods.isValid) return 0;
  let hits = 0;
  const arrays = [mods.explicitMods, mods.implicitMods, mods.enchantMods, mods.hellscapeMods];
  for (let a = 0; a < arrays.length; a++) {
    const list = arrays[a];
    if (!Array.isArray(list)) continue;
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      if (!m) continue;
      const modId = typeof m === 'string' ? m : String(m.name || '');
      const probe = typeof m === 'string' ? m : `${modId} ${m.displayName || ''} ${m.text || ''}`;
      if (probe.trim() && PREMIUM_MOD_RX.test(probe)) {
        hits++;
        continue;
      }
      if (modId) {
        const info = lookupModInfo(modId);
        if (info && info.tier === 1 && info.maxTier >= 3) {
          hits++;
        }
      }
    }
  }
  return hits;
}

function buildVendorModProbeText(mods) {
  if (!mods || !mods.isValid) return '';
  const modParts = [];
  const modLists = [mods.explicitMods, mods.implicitMods, mods.enchantMods, mods.hellscapeMods];
  for (let a = 0; a < modLists.length; a++) {
    const list = modLists[a];
    if (!Array.isArray(list)) continue;
    for (let j = 0; j < list.length; j++) {
      const m = list[j];
      if (!m) continue;
      if (typeof m === 'string') modParts.push(m);
      else modParts.push(`${m.name || ''} ${m.displayName || ''} ${m.text || ''}`);
    }
  }
  return modParts.join(' ');
}

function buildVendorCustomProbe(item, mods) {
  const uniq = resolveUniqueDisplayName(item);
  const rawUniq = item.uniqueName || item.unique || '';
  const base = item.baseName || item.base || '';
  const path = item.itemPath || item.metadataPath || item.path || '';
  return `${uniq} ${rawUniq} ${item.fullName || ''} ${base} ${path} ${buildVendorModProbeText(mods)}`;
}

const NON_SALVAGE_CLASS_RX =
  /^(?:Active\s*Skill\s*Gem|Support\s*Gem|Meta\s*Skill\s*Gem|SkillGem|SupportGem|Gem|StackableCurrency|Currency|Map|Waystone|MapFragment|TowerAugmentation|Tablet|Jewel|Omen|SoulCore|Augment|ItemisedSanctum|SanctumRelic|Relic|QuestItem|Quest|Quiver)$/i;
const NON_SALVAGE_PATH_RX =
  /\/(?:Gems?|Currency|Maps?|MapFragments?|TowerAugment|Jewels?|Omens?|SoulCores?|Augments?|Sanctum|Ultimatum|Relics?|QuestItems?|Quivers?)\//i;
const NON_SALVAGE_BASE_RX =
  /\b(?:Quiver|Waystone|Tablet|Skill\s*Gem|Support\s*Gem|Uncut\s+\w+\s+Gem|Omen\s+of|Soul\s*Core|Relic|Djinn\s*Barya|Inscribed\s*Ultimatum)\b/i;

function isNonSalvageableVendorItem(item) {
  if (!item) return true;
  const cls = String(item.itemClass || '').trim();
  const path = String(item.metadata || item.metadataPath || item.itemPath || item.path || '');
  const base = String(item.baseName || item.base || item.name || '');
  if (NON_SALVAGE_CLASS_RX.test(cls) || NON_SALVAGE_PATH_RX.test(path)) return true;
  if (isTabletItem(item) || NON_SALVAGE_BASE_RX.test(base)) return true;
  return false;
}

export function evaluateVendorRules(item, mods = null, opts = {}) {
  if (!item) return { matched: false, score: 0, tags: [], ev: 0 };
  const enabled = opts.enabledRules || _vendorRuleEnabled;
  const minEv = Number.isFinite(Number(opts.minEvChaos)) ? Number(opts.minEvChaos) : 3;
  const ev = getItemChaosEv(item);
  const tags = [];
  let score = 0;

  if (enabled.high_ev !== false && ev >= minEv) {
    tags.push({ id: 'high_ev', label: `${ev.toFixed(1)}c EV`, tone: 'gold' });
    score += 40 + Math.min(60, ev);
  }

  if (enabled.valuable_tax !== false) {
    const chaseName = getItemDisplayName(item);
    if (isWaystoneT15Plus(item) || isValuableByTaxonomy(item) || CHASE_CURRENCY_NAME_RX.test(chaseName)) {
      tags.push({ id: 'valuable_tax', label: 'VALUABLE', tone: 'amber' });
      score += 30;
    }
  }

  if (enabled.salvage !== false && !isNonSalvageableVendorItem(item)) {
    const quality = Number(item.quality ?? mods?.quality ?? 0);
    const sockets = Number(item.sockets ?? mods?.sockets ?? mods?.socketCount ?? 0);
    const nameStr = String(item.fullName || item.baseName || item.base || item.name || '');
    const isSuperior = /\bSuperior\b/i.test(nameStr);
    if (quality >= 1 || sockets >= 1 || isSuperior) {
      tags.push({
        id: 'salvage',
        label: sockets >= 1 ? `SALVAGE (${sockets}S)` : quality >= 1 ? `SALVAGE (Q${quality})` : 'SUPERIOR',
        tone: 'cyan',
      });
      score += 20;
    }
  }

  if (enabled.t1_affix !== false && mods && mods.isValid) {
    const hits = countPremiumOrT1Mods(mods);
    if (hits >= 1) {
      tags.push({ id: 't1_affix', label: `MOD x${hits}`, tone: 'emerald' });
      score += 25 * hits;
    }
  }

  if (enabled.tablet_helper !== false && isTabletItem(item)) {
    const allMods = [
      ...(Array.isArray(mods?.explicitMods) ? mods.explicitMods : []),
      ...(Array.isArray(mods?.implicitMods) ? mods.implicitMods : []),
      ...(Array.isArray(mods?.enchantMods) ? mods.enchantMods : []),
    ];
    const minUses = Number.isFinite(Number(opts.minTabletUses)) ? Number(opts.minTabletUses) : 0;
    const tEval = evaluateTabletItem(item, allMods, minUses);
    if (tEval.meetsUses && (tEval.grade === 'S-TIER' || tEval.grade === 'A-TIER')) {
      tags.push({
        id: 'tablet_helper',
        label: `${tEval.tabletType ? tEval.tabletType.replace(' Tablet', '') : 'TAB'} ${tEval.grade}`,
        tone: tEval.grade === 'S-TIER' ? 'gold' : 'emerald',
      });
      score += tEval.grade === 'S-TIER' ? 65 : 40;
    }
  }

  if (enabled.custom_rx && opts.customRegex) {
    const rx = getCompiledVendorRegex(opts.customRegex);
    if (rx && rx.test(buildVendorCustomProbe(item, mods))) {
      tags.push({ id: 'custom_rx', label: 'CUSTOM', tone: 'info' });
      score += 25;
    }
  }

  return { matched: tags.length > 0, score, tags, ev };
}

let quickMoverTargetTabId = null;
let qmCache = [];
let qmCacheTime = 0;

const _qmMatchMemo = new Map();

let _gridQueryMemo = null;

let _invHeaderStatsMemo = null;

let _vendorHitsMemo = null;
let _vendorHitsGen = 0;

let _gridItemListMemo = null;

let _nwTabSortMemo = null;

let _nwTopSortMemo = null;

let _vendorSortMemo = null;

let _nwPersistMemo = null;

let _exRateTickerMemo = null;

function qmTabs() {
  return getStashTabs() || [];
}

function resolveQuickMoverTargetTabId() {
  const tabs = qmTabs();
  if (!tabs.length) return quickMoverTargetTabId;
  if (quickMoverTargetTabId == null || !tabs.some((t) => t && t.tabId === quickMoverTargetTabId)) {
    quickMoverTargetTabId = tabs[0].tabId;
  }
  return quickMoverTargetTabId;
}

function qmTargetName() {
  const tId = resolveQuickMoverTargetTabId();
  const t = qmTabs().find((x) => x && x.tabId === tId);
  return t ? t.name : '(no stash tabs)';
}

function qmCycleTarget(dir) {
  const tabs = qmTabs();
  if (!tabs.length) return;
  const curId = resolveQuickMoverTargetTabId();
  let idx = tabs.findIndex((x) => x && x.tabId === curId);
  if (idx < 0) idx = 0;
  idx = (idx + dir + tabs.length) % tabs.length;
  quickMoverTargetTabId = tabs[idx].tabId;
}

function enumerateInventories(includeEmpty = false) {
  const list = [{ invId: INV.MAIN, tabId: null, name: 'Backpack', isBackpack: true }];
  const tabs = findStashTabs({ nonEmptyOnly: !includeEmpty });
  for (let i = 0; i < tabs.length; i++) {
    list.push({ invId: tabs[i].invId, tabId: tabs[i].tabId, name: tabs[i].name, isBackpack: false });
  }
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const inv = readInventory(list[i].invId);
    if (!inv || !Array.isArray(inv.items)) continue;
    if (!includeEmpty && inv.items.length === 0) continue;
    out.push({
      inventoryId: list[i].invId,
      tabId: list[i].tabId,
      tabName: list[i].name,
      isBackpack: list[i].isBackpack,
      gridWidth: inv.width,
      gridHeight: inv.height,
      items: inv.items.map((it) => ({
        slotX: it.x,
        slotY: it.y,
        width: it.baseGridWidth ?? it.w,
        height: it.baseGridHeight ?? it.h,
        baseGridWidth: it.baseGridWidth ?? it.w,
        baseGridHeight: it.baseGridHeight ?? it.h,
        rarity: it.rarity || 0,
        slotId: it.handle,
        itemAddress: it.addr,
        baseName: it.base,
        uniqueName: it.unique,
        itemPath: it.path,
        itemClass: it.itemClass,
        stackSize: it.stack || 1,
      })),
    });
  }
  return out;
}

function queryNeedsMods(q) {
  const trimmed = String(q || '').trim();
  if (!trimmed) return false;
  const stripped = trimmed
    .replace(/\brarity:(?:normal|magic|rare|unique)(?:\|(?:normal|magic|rare|unique))*\b/gi, '')
    .replace(/\b(?:ilvl|tier)\s*(?:>=|<=|==|>|<|=)\s*\d+\b/gi, '')
    .trim();
  return stripped.length > 0;
}

function enrichModEntries(list) {
  if (!Array.isArray(list) || list.length === 0) return list;
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    if (!m) continue;
    out.push(m);
    const modId = typeof m === 'string' ? m : String(m.name || '');
    if (!modId) continue;
    const haz = matchWaystoneHazard(modId);
    if (haz && haz.label) {
      out.push(`${haz.label} ${haz.id}`);
    }
  }
  return out;
}

function attachQueryFields(it, includeMods) {
  const uniq = resolveUniqueDisplayName(it);
  const base = {
    ...it,
    name: `${uniq} ${it.uniqueName || ''} ${it.baseName || ''}`.trim(),
    path: it.itemPath || it.path || '',
  };
  if (includeMods && it.itemAddress && !it.explicitMods) {
    const mods = getItemModsCached(it.itemAddress);
    if (mods && mods.isValid) {
      base.explicitMods = enrichModEntries(mods.explicitMods);
      base.implicitMods = enrichModEntries(mods.implicitMods);
      base.enchantMods = enrichModEntries(mods.enchantMods);
      base.hellscapeMods = enrichModEntries(mods.hellscapeMods);
    }
  }
  return base;
}

function itemStableKey(it) {
  return it.itemAddress || it.itemSlotHandle || it.slotId || `${it.slotX ?? 0},${it.slotY ?? 0}`;
}

function getGridQueryResult(inventory, rawQuery, invert) {
  const q = String(rawQuery || '').trim();
  const invId = inventory?.inventoryId ?? -1;
  const itemCount = Array.isArray(inventory?.items) ? inventory.items.length : 0;
  const memoKey = `${invId}|${_invRevision}|${itemCount}|${q}|${invert ? 1 : 0}`;
  if (_gridQueryMemo && _gridQueryMemo.key === memoKey) {
    return _gridQueryMemo;
  }

  const validItems = Array.isArray(inventory?.items) ? inventory.items.filter(Boolean) : [];
  const matchedKeys = new Set();
  let matchedItems = validItems;

  if (q.length > 0) {
    const needsMods = queryNeedsMods(q);
    const normalized = validItems.map((it) => attachQueryFields(it, needsMods));
    const res = matchItemsWithQuery(normalized, q, invert);
    for (let i = 0; i < res.items.length; i++) {
      matchedKeys.add(itemStableKey(res.items[i]));
    }
    matchedItems = validItems.filter((it) => matchedKeys.has(itemStableKey(it)));
  } else {
    for (let i = 0; i < validItems.length; i++) {
      matchedKeys.add(itemStableKey(validItems[i]));
    }
  }

  _gridQueryMemo = { key: memoKey, matchedItems, matchedKeys };
  return _gridQueryMemo;
}

function getQmMatchResult(inv, rawQuery, invert) {
  const q = String(rawQuery || '').trim();
  const memoKey = `${inv.inventoryId}|${qmCacheTime}|${q}|${invert ? 1 : 0}`;
  const cached = _qmMatchMemo.get(String(inv.inventoryId));
  if (cached && cached.key === memoKey) return cached;

  let matchedItems = inv.items;
  let totalUnits = 0;
  const slotIds = new Set();

  if (q.length > 0) {
    const needsMods = queryNeedsMods(q);
    const normalized = inv.items.map((it) => attachQueryFields(it, needsMods));
    const res = matchItemsWithQuery(normalized, q, invert);
    for (let i = 0; i < res.items.length; i++) {
      const idKey = res.items[i].slotId ?? `${res.items[i].slotX},${res.items[i].slotY}`;
      slotIds.add(idKey);
    }
    matchedItems = inv.items.filter((it) => slotIds.has(it.slotId ?? `${it.slotX},${it.slotY}`));
    totalUnits = res.totalUnits;
  } else {
    for (let i = 0; i < inv.items.length; i++) {
      const it = inv.items[i];
      slotIds.add(it.slotId ?? `${it.slotX},${it.slotY}`);
      totalUnits += Math.max(1, it?.stackSize || 1);
    }
  }

  const out = { key: memoKey, slotIds, matchedItems, totalUnits };
  _qmMatchMemo.set(String(inv.inventoryId), out);
  return out;
}

let _netWorthCache = null;

export function computeStashNetWorth(force = false) {
  const now = Date.now();
  if (!force && _netWorthCache && now - _netWorthCache.ts < 1000) {
    return _netWorthCache;
  }
  const divRateRaw = Number(POE2Cache.getItemPriceChaos({ name: 'Divine Orb', baseName: 'Divine Orb' })) || 0;
  const divineRate = divRateRaw > 1 ? divRateRaw : 100;

  const invs = enumerateInventories(true);
  const tabs = [];
  const allValuedItems = [];
  let totalChaos = 0;
  let stashOnlyChaos = 0;
  let backpackChaos = 0;

  for (let i = 0; i < invs.length; i++) {
    const inv = invs[i];
    const tabName = inv.tabName || INVENTORY_NAMES[inv.inventoryId] || `Inventory ${inv.inventoryId}`;
    let tabChaos = 0;
    let topItemName = '';
    let topItemEv = 0;
    let itemCount = 0;

    for (let j = 0; j < inv.items.length; j++) {
      const it = inv.items[j];
      if (!it) continue;
      itemCount++;
      const ev = getItemChaosEv(it);
      if (ev > 0) {
        tabChaos += ev;
        const nm = getItemDisplayName(it);
        if (ev > topItemEv) {
          topItemEv = ev;
          topItemName = nm;
        }
        allValuedItems.push({
          tabName,
          name: nm,
          stack: it.stackSize || 1,
          rarity: it.rarity || 0,
          ev,
        });
      }
    }

    totalChaos += tabChaos;
    if (inv.isBackpack) backpackChaos += tabChaos;
    else stashOnlyChaos += tabChaos;

    tabs.push({
      inventoryId: inv.inventoryId,
      tabId: inv.tabId,
      tabKey: inv.tabId != null ? `tab:${inv.tabId}:${tabName}` : tabName,
      tabName,
      isBackpack: Boolean(inv.isBackpack),
      itemCount,
      chaosEv: tabChaos,
      divineEv: tabChaos / divineRate,
      topItemName,
      topItemEv,
    });
  }

  tabs.sort((a, b) => b.chaosEv - a.chaosEv);
  allValuedItems.sort((a, b) => b.ev - a.ev);

  _netWorthCache = {
    ts: now,
    divineRate,
    totalChaos,
    totalDivines: totalChaos / divineRate,
    stashOnlyChaos,
    backpackChaos,
    tabs,
    topItems: allValuedItems.slice(0, 25),
  };
  return _netWorthCache;
}

let windowCollapsed = false;
let currentPlayerName = null;
let applyCollapsedOnce = false;
let selectedInventoryId = INV.MAIN;
let selectedItemAddress = 0;
let cachedInventories = [];
let lastCacheTime = 0;
let lastFallbackInvReadAt = 0;
let lastFallbackInvObj = null;
let lastFallbackInvId = -1;
const CACHE_INTERVAL = 500;
let lastError = '';

function handleAreaChange() {
  clearMoveQueue();
  cachedInventories = [];
  lastFallbackInvObj = null;
  lastFallbackInvId = -1;
  _invListFp = -1;
  _invFallbackFp = -1;
  qmCache = [];
  _qmMatchMemo.clear();
  _gridQueryMemo = null;
  _invHeaderStatsMemo = null;
  _vendorHitsMemo = null;
  _vendorHitKeysMemo = null;
  _gridItemListMemo = null;
  _nwTabSortMemo = null;
  _nwTopSortMemo = null;
  _vendorSortMemo = null;
  _nwPersistMemo = null;
  _exRateTickerMemo = null;
  _modCache.clear();
  _netWorthCache = null;
  _visStashCheckAt = 0;
  _visStashOpen = false;
  lastCacheTime = 0;
  lastFallbackInvReadAt = 0;
  qmCacheTime = 0;
  _resetLiveGridOverlayCaches();
  selectedItemAddress = 0;
  _invRevision++;
}

onSessionReset(() => {
  handleAreaChange();
  lastCacheTime = 0;
  lastFallbackInvReadAt = 0;
  qmCacheTime = 0;
  selectedItemAddress = 0;
  currentPlayerName = null;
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

function loadWindowSettings() {
  if (!isInGameState()) return;
  try {
    const player = POE2Cache.getLocalPlayer();
    const pName = Settings.getValidPlayerName(player);
    if (!pName) return;
    if (currentPlayerName === pName) return;
    currentPlayerName = pName;
    const saved = Settings.get(PLUGIN_NAME, { windowCollapsed: false, moveDelayMs: DEFAULT_MOVE_DELAY_MS });
    windowCollapsed = saved.windowCollapsed === true;
    _moveDelayMs = Math.max(40, Number(saved.moveDelayMs) || DEFAULT_MOVE_DELAY_MS);
    applyCollapsedOnce = true;
  } catch (_) {}
}

function saveWindowSettings() {
  if (!isInGameState()) return;
  try {
    const player = POE2Cache.getLocalPlayer();
    if (!Settings.getValidPlayerName(player)) return;
    Settings.set(PLUGIN_NAME, 'windowCollapsed', windowCollapsed);
  } catch (_) {}
}

function _fpMix(h, v) {
  const n = Number(v) || 0;
  const lo = (n % 4294967296) | 0;
  const hi = Math.floor(n / 4294967296) | 0;
  h = Math.imul(h ^ lo, 16777619);
  return Math.imul(h ^ hi, 16777619);
}

export function inventoryFingerprint(inv, h) {
  if (!inv) return _fpMix(h, -1) >>> 0;
  h = _fpMix(h, inv.inventoryId);
  h = _fpMix(h, inv.isValid ? 1 : 0);
  h = _fpMix(h, inv.totalBoxesX);
  h = _fpMix(h, inv.totalBoxesY);
  const items = inv.items;
  const n = Array.isArray(items) ? items.length : -1;
  h = _fpMix(h, n);
  for (let i = 0; i < n; i++) {
    const it = items[i];
    if (!it) {
      h = _fpMix(h, -2);
      continue;
    }
    h = _fpMix(h, it.itemAddress);
    h = _fpMix(h, it.handle ?? it.itemSlotHandle);
    h = _fpMix(h, it.slotX);
    h = _fpMix(h, it.slotY);
    h = _fpMix(h, it.stackSize ?? it.stack);
    h = _fpMix(h, it.rarity);
  }
  return h >>> 0;
}

export function inventoryListFingerprint(list) {
  let h = 0x811c9dc5;
  const n = Array.isArray(list) ? list.length : 0;
  h = _fpMix(h, n);
  for (let i = 0; i < n; i++) h = inventoryFingerprint(list[i], h);
  return h >>> 0;
}

let _invPricesKey = null;
let _invModRefreshAt = 0;

export function noteInventoryPriceEpoch(pricesRef) {
  const key = pricesRef && Number(pricesRef.updatedAt) > 0 ? Number(pricesRef.updatedAt) : pricesRef;
  if (key === _invPricesKey) return false;
  _invPricesKey = key;
  _invRevision++;
  return true;
}

function refreshInventoryCache() {
  if (!isInGameState()) return;
  const now = Date.now();
  if (now - lastCacheTime < CACHE_INTERVAL) return;
  lastCacheTime = now;
  const api = POE2Cache.getRawPOE2() || poe2;
  try {
    cachedInventories = api && typeof api.getAllInventories === 'function' ? api.getAllInventories() || [] : [];
    const fp = inventoryListFingerprint(cachedInventories);
    if (fp !== _invListFp) {
      _invListFp = fp;
      _invRevision++;
      _invModRefreshAt = now + MOD_CACHE_TTL_MS + 50;
    } else if (_invModRefreshAt > 0 && now >= _invModRefreshAt) {
      _invModRefreshAt = 0;
      _invRevision++;
    }
    if (typeof POE2Cache.getMarketPrices === 'function') noteInventoryPriceEpoch(POE2Cache.getMarketPrices());
    lastError = '';
  } catch (e) {
    cachedInventories = [];
    lastError = String(e);
  }
}

function getActiveSelectedInventory() {
  const fromCache = cachedInventories.find((inv) => inv && inv.inventoryId === selectedInventoryId);
  if (fromCache) return fromCache;
  if (!isInGameState()) return null;
  const now = Date.now();
  if (lastFallbackInvId === selectedInventoryId && now - lastFallbackInvReadAt < CACHE_INTERVAL) {
    return lastFallbackInvObj;
  }
  lastFallbackInvId = selectedInventoryId;
  lastFallbackInvReadAt = now;
  const api = POE2Cache.getRawPOE2() || poe2;
  if (api && typeof api.getInventory === 'function') {
    try {
      lastFallbackInvObj = api.getInventory(selectedInventoryId) || null;
      const fp = inventoryFingerprint(lastFallbackInvObj, 0x811c9dc5);
      if (fp !== _invFallbackFp) {
        _invFallbackFp = fp;
        _invRevision++;
      }
      return lastFallbackInvObj;
    } catch (_) {
      lastFallbackInvObj = null;
    }
  }
  return null;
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

function getPulseFactor() {
  const t = typeof ImGui.getTime === 'function' ? ImGui.getTime() : Date.now() * 0.001;
  return 0.55 + 0.45 * Math.sin(t * 6.0);
}

const _gridScratchP1 = { x: 0, y: 0 };
const _gridScratchP2 = { x: 0, y: 0 };
const _gridScratchLock1 = { x: 0, y: 0 };
const _gridScratchLock2 = { x: 0, y: 0 };

function drawGridBackground(drawList, startPos, boxesX, boxesY, cellSize, cellSpacing, isMainBag) {
  const bgSlot = colorToU32(PALETTE.bgWell);
  const borderSlot = colorToU32(PALETTE.border);
  const lockCol = colorToU32(PALETTE.amber);
  const step = cellSize + cellSpacing;
  for (let y = 0; y < boxesY; y++) {
    const py = startPos.y + y * step;
    _gridScratchP1.y = py;
    _gridScratchP2.y = py + cellSize;
    _gridScratchLock1.y = py + 1;
    _gridScratchLock2.y = py + 5;
    for (let x = 0; x < boxesX; x++) {
      const px = startPos.x + x * step;
      _gridScratchP1.x = px;
      _gridScratchP2.x = px + cellSize;
      drawList.addRectFilled(_gridScratchP1, _gridScratchP2, bgSlot, 2);
      drawList.addRect(_gridScratchP1, _gridScratchP2, borderSlot, 2, 0, 1.0);
      if (isMainBag && isCellLocked(x, y)) {
        _gridScratchLock1.x = px + cellSize - 5;
        _gridScratchLock2.x = px + cellSize - 1;
        drawList.addRectFilled(_gridScratchLock1, _gridScratchLock2, lockCol, 1);
      }
    }
  }
}

function drawGridItemTooltip(hoveredItem, highlightVendor) {
  if (!hoveredItem || !ImGui.beginTooltip()) return;
  try {
    const displayName = getItemDisplayName(hoveredItem);
    ImGui.textColored(getRarityColor(hoveredItem.rarity || 0), escImGui(displayName));
    ImGui.textColored(PALETTE.textMuted, `Slot: (${hoveredItem.slotX ?? 0}, ${hoveredItem.slotY ?? 0})`);
    if (hoveredItem.stackSize && hoveredItem.stackSize > 1) {
      ImGui.text(`Stack: ${hoveredItem.stackSize}`);
    }
    const ev = getItemChaosEv(hoveredItem);
    if (ev > 0) {
      ImGui.textColored(PALETTE.gold, `PoE.ninja EV: ${ev.toFixed(1)}c`);
    }
    if (highlightVendor) {
      const vr = evaluateVendorRules(
        hoveredItem,
        hoveredItem.itemAddress ? getItemModsCached(hoveredItem.itemAddress) : null,
        { minEvChaos: _vendorMinEv, customRegex: _vendorCustomRx }
      );
      if (vr.matched) {
        ImGui.textColored(PALETTE.emerald, escImGui(`Vendor Rule: ${vr.tags.map((t) => t.label).join(', ')}`));
      }
    }
  } finally {
    ImGui.endTooltip();
  }
}

const _ivIn0 = { x: 0, y: 0 };
const _ivIn1 = { x: 0, y: 0 };
const _ivOut0 = { x: 0, y: 0 };
const _ivOut1 = { x: 0, y: 0 };
const _ivTxt = { x: 0, y: 0 };
function _setItemScratch(itemX, itemY, itemW, itemH, pad) {
  _ivIn0.x = itemX + pad;
  _ivIn0.y = itemY + pad;
  _ivIn1.x = itemX + itemW - pad;
  _ivIn1.y = itemY + itemH - pad;
  _ivOut0.x = itemX;
  _ivOut0.y = itemY;
  _ivOut1.x = itemX + itemW;
  _ivOut1.y = itemY + itemH;
  _ivTxt.x = itemX + pad + 3;
  _ivTxt.y = itemY + pad + 1;
}

const SLOTTED_TAB_MAX_GRID_COLS = 24;

function drawSlottedSpecialtyShelf(items, invKey, opts = {}) {
  const availW = Math.max(180, getEffectiveAvailWidth(ImGui, 440) - 8);
  const occupied = Array.isArray(items) ? items.filter(Boolean) : [];
  const cap = Math.min(occupied.length, 120);
  ImGui.textColored(
    PALETTE.textMuted,
    `Specialty Tab Shelf (${occupied.length} occupied${occupied.length > cap ? `, showing ${cap}` : ''}):`
  );
  let rowW = 0;
  let hoveredItem = null;
  for (let i = 0; i < cap; i++) {
    const it = occupied[i];
    const itemKey = itemStableKey(it);
    const isMatch =
      !opts.hasSearch ||
      (opts.slotIds
        ? opts.slotIds.has(it.slotId ?? `${it.slotX},${it.slotY}`)
        : Boolean(opts.matchedKeys && opts.matchedKeys.has(itemKey)));
    if (opts.hasSearch && !isMatch) continue;
    const disp = rawDrawText(getItemDisplayName(it));
    const stack = Number(it.stackSize ?? it.stack ?? 0) || 0;
    const lbl = stack > 1 ? `${disp} x${stack}` : disp;
    const btnEstW = Math.ceil(lbl.length * 6.8 + 18);
    if (rowW > 0 && rowW + btnEstW + 6 <= availW) {
      ImGui.sameLine(0, 6);
      rowW += btnEstW + 6;
    } else {
      rowW = btnEstW;
    }
    const isSel = Boolean(opts.selectedAddr && it.itemAddress === opts.selectedAddr);
    if (
      uiButton(ImGui, `${lbl}##shelf_${invKey}_${i}`, {
        variant: isSel ? 'primary' : 'ghost',
        tone: (it.rarity || 0) >= 3 ? 'gold' : (it.rarity || 0) === 2 ? 'amber' : 'cyan',
        compact: true,
      })
    ) {
      if (typeof opts.onClick === 'function') opts.onClick(it);
    }
    if (ImGui.isItemHovered()) hoveredItem = it;
  }
  return hoveredItem;
}

function getVendorHitKeysForInv(invId) {
  const memoHits = getMemoizedVendorHits();
  if (_vendorHitKeysMemo && _vendorHitKeysMemo.hits === memoHits && _vendorHitKeysMemo.invId === invId) {
    return _vendorHitKeysMemo.keys;
  }
  const keys = new Set();
  for (let h = 0; h < memoHits.length; h++) {
    const hit = memoHits[h];
    if (hit && hit.invId === invId && hit.item) keys.add(itemStableKey(hit.item));
  }
  _vendorHitKeysMemo = { hits: memoHits, invId, keys };
  return keys;
}

function drawInventoryGrid(inventory, queryRes, hasSearch, highlightVendor = false) {
  if (!inventory || !inventory.isValid) {
    ImGui.textColored(PALETTE.crimson, 'Invalid inventory');
    return;
  }

  const boxesX = Math.max(1, inventory.totalBoxesX || 12);
  const boxesY = Math.max(1, inventory.totalBoxesY || 5);
  if (boxesX > SLOTTED_TAB_MAX_GRID_COLS) {
    const hoveredShelf = drawSlottedSpecialtyShelf(inventory.items, `inv_${inventory.inventoryId ?? 0}`, {
      hasSearch,
      matchedKeys: queryRes?.matchedKeys || null,
      selectedAddr: selectedItemAddress,
      onClick: (it) => {
        selectedItemAddress = it.itemAddress || 0;
      },
    });
    drawGridItemTooltip(hoveredShelf, highlightVendor);
    return;
  }
  const cellSpacing = 2;
  const availGridW = Math.max(180, getEffectiveAvailWidth(ImGui, 360) - 8);
  const fitCell = Math.floor((availGridW - Math.max(0, boxesX - 1) * cellSpacing) / boxesX);
  const cellSize = Math.max(11, Math.min(boxesX > 14 ? 20 : 28, fitCell));
  const itemPadding = 2;
  const step = cellSize + cellSpacing;

  const startPos = ImGui.getCursorScreenPos();
  const drawList = ImGui.getWindowDrawList();
  const gridWidth = boxesX * step - cellSpacing;
  const gridHeight = boxesY * step - cellSpacing;

  const gridClicked = safeInvisibleButton(
    ImGui,
    `##inv_grid_hit_${inventory.inventoryId ?? 0}`,
    gridWidth + cellSpacing,
    gridHeight + cellSpacing
  );
  const gridHovered = ImGui.isItemHovered();
  drawGridBackground(drawList, startPos, boxesX, boxesY, cellSize, cellSpacing, inventory.inventoryId === INV.MAIN);

  const mousePos = ImGui.getMousePos();
  const pulse = hasSearch || highlightVendor ? getPulseFactor() : 0;
  let hoveredItem = null;
  const specialItems = [];
  let vendorHitKeys = null;
  if (highlightVendor) vendorHitKeys = getVendorHitKeysForInv(inventory.inventoryId);

  if (Array.isArray(inventory.items)) {
    for (let i = 0; i < inventory.items.length; i++) {
      const item = inventory.items[i];
      if (!item) continue;
      const rawX = Number.isFinite(Number(item.slotX)) ? Math.trunc(Number(item.slotX)) : -1;
      const rawY = Number.isFinite(Number(item.slotY)) ? Math.trunc(Number(item.slotY)) : -1;
      if (rawX < 0 || rawY < 0 || rawX >= boxesX || rawY >= boxesY) {
        specialItems.push(item);
        continue;
      }

      const w = Math.max(1, Math.min(boxesX - rawX, resolveItemGridW(item)));
      const h = Math.max(1, Math.min(boxesY - rawY, resolveItemGridH(item)));
      const isSelected = Boolean(selectedItemAddress && item.itemAddress === selectedItemAddress);
      const itemKey = itemStableKey(item);
      const isMatch = hasSearch && queryRes.matchedKeys.has(itemKey);
      const isVendorHit = Boolean(vendorHitKeys && vendorHitKeys.has(itemKey));
      const alphaMul = hasSearch && !isMatch ? 0.32 : 1.0;

      const itemX = startPos.x + rawX * step;
      const itemY = startPos.y + rawY * step;
      const itemW = w * cellSize + (w - 1) * cellSpacing;
      const itemH = h * cellSize + (h - 1) * cellSpacing;
      const rCol = getRarityColor(item.rarity || 0);
      _setItemScratch(itemX, itemY, itemW, itemH, itemPadding);

      drawList.addRectFilled(
        _ivIn0,
        _ivIn1,
        colorToU32(rCol[0] * 0.26, rCol[1] * 0.26, rCol[2] * 0.26, 0.92 * alphaMul),
        2.0
      );

      if (isMatch || isVendorHit) {
        const hlCol = isVendorHit && !isMatch ? PALETTE.emerald : PALETTE.goldBright || PALETTE.gold;
        drawList.addRectFilled(_ivIn0, _ivIn1, colorToU32(hlCol[0], hlCol[1], hlCol[2], 0.14 + 0.16 * pulse), 2.0);
        drawList.addRect(_ivOut0, _ivOut1, colorToU32(hlCol[0], hlCol[1], hlCol[2], 0.62 + 0.38 * pulse), 3.0, 0, 2.6);
      } else {
        drawList.addRect(
          _ivIn0,
          _ivIn1,
          isSelected ? colorToU32(PALETTE.gold) : colorToU32(rCol[0], rCol[1], rCol[2], alphaMul),
          2.0,
          0,
          isSelected ? 2.8 : 1.6
        );
      }

      if (item.stackSize && item.stackSize > 1) {
        drawList.addText(String(item.stackSize), _ivTxt, colorToU32(0.45, 0.95, 0.55, alphaMul));
      }

      if (
        gridHovered &&
        mousePos.x >= itemX &&
        mousePos.x < itemX + itemW &&
        mousePos.y >= itemY &&
        mousePos.y < itemY + itemH
      ) {
        hoveredItem = item;
        drawList.addRectFilled(_ivIn0, _ivIn1, colorToU32(1.0, 1.0, 1.0, 0.22), 2.0);
        if (gridClicked) selectedItemAddress = item.itemAddress || 0;
      }
    }
  }

  if (specialItems.length > 0) {
    const spAvailW = Math.max(180, getEffectiveAvailWidth(ImGui, 450));
    ImGui.textColored(PALETTE.textMuted, 'Special Slots:');
    let spRowW = 0;
    for (let sIdx = 0; sIdx < specialItems.length; sIdx++) {
      const sp = specialItems[sIdx];
      const disp = rawDrawText(getItemDisplayName(sp));
      const lbl = sp.stackSize > 1 ? `${disp} x${sp.stackSize}` : disp;
      const btnEstW = Math.ceil(lbl.length * 6.8 + 18);
      if (spRowW > 0 && spRowW + btnEstW + 6 <= spAvailW) {
        ImGui.sameLine(0, 6);
        spRowW += btnEstW + 6;
      } else {
        spRowW = btnEstW;
      }
      if (uiButton(ImGui, `${lbl}##sp_${inventory.inventoryId ?? 0}_${sIdx}`, { variant: 'ghost', compact: true })) {
        selectedItemAddress = sp.itemAddress || 0;
      }
      if (ImGui.isItemHovered()) hoveredItem = sp;
    }
  }

  drawGridItemTooltip(hoveredItem, highlightVendor);
}

export function formatModValueRange(m) {
  if (!m || typeof m !== 'object') return '';
  const v0 =
    m.value0 !== undefined && m.value0 !== null
      ? m.value0
      : Array.isArray(m.statValues) && m.statValues[0] !== undefined && m.statValues[0] !== null
        ? m.statValues[0]
        : '';
  const v1 =
    m.value1 !== undefined && m.value1 !== null
      ? m.value1
      : Array.isArray(m.statValues) && m.statValues[1] !== undefined && m.statValues[1] !== null
        ? m.statValues[1]
        : '';
  if (v1 !== '' && v1 !== 0 && v1 !== v0) return `${v0}-${v1}`;
  return `${v0}`;
}

export function formatModsForClipboard(item, mods) {
  const lines = [getItemDisplayName(item)];
  if (item.baseName) lines.push(`Base: ${item.baseName}`);
  const appendList = (hdr, arr) => {
    if (!Array.isArray(arr) || arr.length === 0) return;
    lines.push(`--- ${hdr} ---`);
    for (let i = 0; i < arr.length; i++) {
      const m = arr[i];
      if (!m) continue;
      const v = formatModValueRange(m);
      const label = typeof m === 'string' ? m : m.name || m.displayName || m.text || m.id || '';
      lines.push(v !== '' ? `${label}: ${v}` : `${label}`);
    }
  };
  if (mods && mods.isValid) {
    appendList('Implicit', mods.implicitMods);
    appendList('Enchant', mods.enchantMods);
    appendList('Explicit', mods.explicitMods);
  }
  return lines.join('\n');
}

function drawItemDetails(item) {
  withCard(ImGui, 'iv_sel_item', { title: 'Selected Item Inspector', tone: 'gold' }, () => {
    const rarity = item.rarity || 0;
    const rarityColor = getRarityColor(rarity);
    const w = resolveItemGridW(item);
    const h = resolveItemGridH(item);
    const ev = getItemChaosEv(item);
    const addr = item.itemAddress || 0;
    const mods = getItemModsCached(addr);

    const titleLine = `${getRarityName(rarity)} - ${getItemDisplayName(item)}`;
    uiWrappedText(ImGui, titleLine, rarityColor);
    if (ev > 0) {
      statusBadge(ImGui, `${ev.toFixed(1)}c EV`, ev >= 5 ? 'gold' : 'info');
      ImGui.sameLine(0, 6);
    }
    if (
      uiButton(ImGui, 'Copy Mods##iv_cp_mods', {
        variant: 'secondary',
        tone: 'cyan',
        compact: true,
        tooltip: 'Copy item name, base type, and all parsed mods to clipboard.',
      })
    ) {
      if (typeof ImGui.setClipboardText === 'function') {
        ImGui.setClipboardText(formatModsForClipboard(item, mods));
        pushToast('Inventory Viewer', 'Copied item & mods to clipboard', 'info', 2.0);
      }
    }

    if (item.baseName) ImGui.text(`Base: ${escImGui(item.baseName)}`);
    uiWrappedText(ImGui, `Path: ${item.itemPath || ''}`, PALETTE.textMuted);
    ImGui.text(`Slot: (${item.slotX ?? 0}, ${item.slotY ?? 0})  Size: ${w}x${h}`);
    if (item.stackSize && item.stackSize > 0) ImGui.textColored(PALETTE.emerald, `Stack: ${item.stackSize}`);

    const slotHandle = item.itemSlotHandle || 0;
    ImGui.textColored(PALETTE.gold, `Handle: ${slotHandle} (0x${slotHandle.toString(16).toUpperCase()})`);
    ImGui.text(`Address: 0x${addr.toString(16).toUpperCase()}`);

    if (mods && mods.isValid) {
      const drawMods = (label, list, color) => {
        if (!Array.isArray(list) || list.length === 0) return;
        ImGui.text(label);
        for (let i = 0; i < list.length; i++) {
          const mod = list[i];
          if (!mod) continue;
          const modName = typeof mod === 'string' ? mod : mod.name || mod.displayName || mod.text || mod.id || '';
          const info = modName ? lookupModInfo(modName) : null;
          const tierTag = info && info.tier > 0 ? `[T${info.tier}] ` : '';
          const v = formatModValueRange(mod);
          uiWrappedText(ImGui, `  ${tierTag}${modName}${v !== '' ? `: ${v}` : ''}`, color);
        }
      };
      drawMods('Implicit:', mods.implicitMods, [0.6, 0.7, 1.0, 1.0]);
      drawMods('Enchant:', mods.enchantMods, [0.9, 0.5, 1.0, 1.0]);
      drawMods('Explicit:', mods.explicitMods, PALETTE.cyan);
    }
  });
}

function getInventoryDisplayName(id, name) {
  if (name && name !== 'Unknown') return `${id}: ${name}`;
  return INVENTORY_NAMES[id] || `Inventory ${id}`;
}

const _qmGridRes = { hoveredItem: null, specialItems: [] };

function drawQuickMoverGridItems(inv, drawList, ctx) {
  const {
    startPos,
    boxesX,
    boxesY,
    cellSize,
    cellSpacing,
    itemPadding,
    step,
    gridHovered,
    mousePos,
    hasSearch,
    pulse,
    matchRes,
  } = ctx;
  let hoveredItem = null;
  const specialItems = _qmGridRes.specialItems;
  specialItems.length = 0;
  for (let i = 0; i < inv.items.length; i++) {
    const item = inv.items[i];
    if (!item) continue;
    const rawX = Number.isFinite(Number(item.slotX)) ? Math.trunc(Number(item.slotX)) : -1;
    const rawY = Number.isFinite(Number(item.slotY)) ? Math.trunc(Number(item.slotY)) : -1;
    if (rawX < 0 || rawY < 0 || rawX >= boxesX || rawY >= boxesY) {
      specialItems.push(item);
      continue;
    }

    const w = Math.max(1, Math.min(boxesX - rawX, resolveItemGridW(item)));
    const h = Math.max(1, Math.min(boxesY - rawY, resolveItemGridH(item)));
    const itemX = startPos.x + rawX * step;
    const itemY = startPos.y + rawY * step;
    const itemW = w * cellSize + (w - 1) * cellSpacing;
    const itemH = h * cellSize + (h - 1) * cellSpacing;
    const rCol = getRarityColor(item.rarity || 0);
    _setItemScratch(itemX, itemY, itemW, itemH, itemPadding);
    const isMatch = hasSearch && matchRes.slotIds.has(item.slotId ?? `${rawX},${rawY}`);
    const alphaMul = hasSearch && !isMatch ? 0.32 : 1.0;

    const isHovered =
      gridHovered &&
      mousePos.x >= itemX &&
      mousePos.x < itemX + itemW &&
      mousePos.y >= itemY &&
      mousePos.y < itemY + itemH;
    if (isHovered) hoveredItem = item;

    const bright = isHovered ? 0.44 : 0.26;
    drawList.addRectFilled(
      _ivIn0,
      _ivIn1,
      colorToU32(rCol[0] * bright, rCol[1] * bright, rCol[2] * bright, 0.95 * alphaMul),
      2.0
    );
    if (isMatch) {
      const goldBright = PALETTE.goldBright || PALETTE.gold;
      drawList.addRect(
        _ivOut0,
        _ivOut1,
        colorToU32(goldBright[0], goldBright[1], goldBright[2], 0.62 + 0.38 * pulse),
        2.5,
        0,
        2.4
      );
    } else {
      drawList.addRect(_ivIn0, _ivIn1, colorToU32(rCol[0], rCol[1], rCol[2], alphaMul), 2.0, 0, isHovered ? 2.4 : 1.4);
    }
  }
  _qmGridRes.hoveredItem = hoveredItem;
  return _qmGridRes;
}

const _qmGridCtx = {
  startPos: null,
  boxesX: 0,
  boxesY: 0,
  cellSize: 0,
  cellSpacing: 0,
  itemPadding: 0,
  step: 0,
  gridHovered: false,
  mousePos: null,
  hasSearch: false,
  pulse: 0,
  matchRes: null,
};

function drawSingleQuickMoverInv(inv, invIdx, rawQuery, invert, hasSearch, pulse) {
  const invName = inv.tabName || INVENTORY_NAMES[inv.inventoryId] || `Inventory ${inv.inventoryId}`;
  if (invIdx > 0) gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 4 });

  const matchRes = getQmMatchResult(inv, rawQuery, invert);
  const matchingItems = matchRes.matchedItems;
  const targetTabId = resolveQuickMoverTargetTabId();

  const hdr =
    inv.tabId != null
      ? `${invName} [tab ${inv.tabId}] (${matchRes.totalUnits} / ${inv.items.length})`
      : `${invName} (${matchRes.totalUnits} / ${inv.items.length})`;
  const qmNarrow = isEmbeddedWindowMode() || getEffectiveAvailWidth(ImGui, 450) < 540;
  ImGui.textColored(PALETTE.cyan, escImGui(hdr));
  if (!qmNarrow) ImGui.sameLine();
  if (uiButton(ImGui, `Move All##mv${inv.inventoryId}`, { variant: 'secondary', compact: true })) {
    const isMain = inv.inventoryId === INV.MAIN;
    const tId = isMain ? targetTabId : inv.tabId;
    if (tId != null) enqueueMoveAll(inv.items, isMain ? 'in' : 'out', tId);
  }
  if (hasSearch && matchingItems.length > 0) {
    ImGui.sameLine();
    if (
      uiButton(ImGui, `Move Matched (${matchRes.totalUnits}/${matchingItems.length})##mvm${inv.inventoryId}`, {
        variant: 'emerald',
        compact: true,
      })
    ) {
      const isMain = inv.inventoryId === INV.MAIN;
      const tId = isMain ? targetTabId : inv.tabId;
      if (tId != null) enqueueMoveAll(matchingItems, isMain ? 'in' : 'out', tId);
    }
  }

  const boxesX = Math.max(1, inv.gridWidth || 12);
  const boxesY = Math.max(1, inv.gridHeight || 5);
  const isMainBag = inv.inventoryId === INV.MAIN;
  if (boxesX > SLOTTED_TAB_MAX_GRID_COLS) {
    const hoveredShelf = drawSlottedSpecialtyShelf(inv.items, `qm_${inv.inventoryId}_${invIdx}`, {
      hasSearch,
      slotIds: matchRes?.slotIds || null,
      onClick: (it) => {
        if (it.slotId != null) {
          const tId = isMainBag ? targetTabId : inv.tabId;
          if (tId != null) enqueueMoveAll([it], isMainBag ? 'in' : 'out', tId);
        }
      },
    });
    if (hoveredShelf && ImGui.beginTooltip()) {
      try {
        ImGui.textColored(getRarityColor(hoveredShelf.rarity || 0), escImGui(getItemDisplayName(hoveredShelf)));
        if (hoveredShelf.stackSize > 1) ImGui.text(`Stack: ${hoveredShelf.stackSize}`);
        const ev = getItemChaosEv(hoveredShelf);
        if (ev > 0) ImGui.textColored(PALETTE.gold, `EV: ${ev.toFixed(1)}c`);
        ImGui.textColored(PALETTE.textMuted, 'Click item to queue paced transfer');
      } finally {
        ImGui.endTooltip();
      }
    }
    return;
  }
  const cellSpacing = 2;
  const availGridW = Math.max(180, getEffectiveAvailWidth(ImGui, 360) - 8);
  const fitCell = Math.floor((availGridW - Math.max(0, boxesX - 1) * cellSpacing) / boxesX);
  const cellSize = Math.max(10, Math.min(boxesX > 14 ? 17 : 24, fitCell));
  const itemPadding = 2;
  const step = cellSize + cellSpacing;
  const startPos = ImGui.getCursorScreenPos();
  const drawList = ImGui.getWindowDrawList();
  const gridWidth = boxesX * step - cellSpacing;
  const gridHeight = boxesY * step - cellSpacing;

  const gridClicked = safeInvisibleButton(ImGui, `##qm_grid_hit_${inv.inventoryId}_${invIdx}`, gridWidth, gridHeight);
  const gridHovered = ImGui.isItemHovered();
  drawGridBackground(drawList, startPos, boxesX, boxesY, cellSize, cellSpacing, isMainBag);

  if (isMainBag && moveQueue.length > 0) {
    _inMoveQueueScratch.length = 0;
    for (let qIdx = 0; qIdx < moveQueue.length; qIdx++) {
      if (moveQueue[qIdx].dir === 'in') _inMoveQueueScratch.push(moveQueue[qIdx]);
    }
    if (_inMoveQueueScratch.length > 0) {
      drawInventoryQueueHighlights(drawList, startPos, step, _inMoveQueueScratch);
    }
  }

  const mousePos = ImGui.getMousePos();
  const qc = _qmGridCtx;
  qc.startPos = startPos;
  qc.boxesX = boxesX;
  qc.boxesY = boxesY;
  qc.cellSize = cellSize;
  qc.cellSpacing = cellSpacing;
  qc.itemPadding = itemPadding;
  qc.step = step;
  qc.gridHovered = gridHovered;
  qc.mousePos = mousePos;
  qc.hasSearch = hasSearch;
  qc.pulse = pulse;
  qc.matchRes = matchRes;
  const qmRes = drawQuickMoverGridItems(inv, drawList, qc);
  let hoveredItem = qmRes.hoveredItem;
  const specialItems = qmRes.specialItems;

  if (gridClicked && gridHovered && hoveredItem && hoveredItem.slotId != null) {
    const tId = isMainBag ? targetTabId : inv.tabId;
    if (tId != null) enqueueMoveAll([hoveredItem], isMainBag ? 'in' : 'out', tId);
  }

  if (specialItems.length > 0) {
    const spAvailW = Math.max(180, getEffectiveAvailWidth(ImGui, 440));
    ImGui.textColored(PALETTE.textMuted, 'Special:');
    let spRowW = 0;
    for (let sIdx = 0; sIdx < specialItems.length; sIdx++) {
      const sp = specialItems[sIdx];
      const spName = rawDrawText(getItemDisplayName(sp));
      const btnEstW = Math.ceil(spName.length * 6.8 + 18);
      if (spRowW > 0 && spRowW + btnEstW + 6 <= spAvailW) {
        ImGui.sameLine(0, 6);
        spRowW += btnEstW + 6;
      } else {
        spRowW = btnEstW;
      }
      if (
        uiButton(ImGui, `${spName}##qm_sp_${inv.inventoryId}_${sIdx}`, { variant: 'ghost', compact: true }) &&
        sp.slotId != null
      ) {
        const tId = isMainBag ? targetTabId : inv.tabId;
        if (tId != null) enqueueMoveAll([sp], isMainBag ? 'in' : 'out', tId);
      }
      if (ImGui.isItemHovered()) hoveredItem = sp;
    }
  }

  if (hoveredItem && ImGui.beginTooltip()) {
    try {
      ImGui.textColored(getRarityColor(hoveredItem.rarity || 0), escImGui(getItemDisplayName(hoveredItem)));
      if (hoveredItem.stackSize > 1) ImGui.text(`Stack: ${hoveredItem.stackSize}`);
      const ev = getItemChaosEv(hoveredItem);
      if (ev > 0) ImGui.textColored(PALETTE.gold, `EV: ${ev.toFixed(1)}c`);
      ImGui.textColored(PALETTE.textMuted, 'Click cell to queue paced transfer');
    } finally {
      ImGui.endTooltip();
    }
  }
}

function drawQuickMoverSection(rawQuery = '', invert = false, isPreviewOff = false) {
  const sharedDelay = getSharedStashMoveDelayMs(_moveDelayMs);
  _moveDelayMs = sharedDelay;
  const mvMoveDelayMs = getCachedMV(ImGui, 'iv_moveDelayMs', sharedDelay);
  const mvInvertSearch = getCachedMV(ImGui, 'iv_invertSearch', _invertSearch);
  const targetId = isPreviewOff ? null : resolveQuickMoverTargetTabId();

  withCard(ImGui, 'iv_qm_card', { title: 'Quick Mover (Paced Stash Transfer)', tone: 'emerald' }, () => {
    if (isPreviewOff) {
      statusBadge(ImGui, 'MODULE OFF (PREVIEW)', 'muted');
      uiWrappedText(ImGui, 'Enable Inventory Viewer in the sidebar to scan & move live items.', PALETTE.textMuted);
      return;
    }
    const qmAvailW = getEffectiveAvailWidth(ImGui, 460);
    const targetTxt = `Backpack -> Stash Tab: ${qmTargetName()}${targetId != null ? ` [id ${targetId}]` : ''}`;
    uiWrappedText(ImGui, targetTxt, PALETTE.textPrimary);
    if (uiButton(ImGui, '<##qmtab', { variant: 'secondary', compact: true, width: 26 })) qmCycleTarget(-1);
    ImGui.sameLine(0, 4);
    if (uiButton(ImGui, '>##qmtab', { variant: 'secondary', compact: true, width: 26 })) qmCycleTarget(1);

    if (hasCursorItem()) {
      ImGui.sameLine(0, 6);
      statusBadge(ImGui, 'CURSOR HELD', 'amber');
    }

    uiSliderInt(ImGui, 'Move Pace##iv_pace', mvMoveDelayMs, 40, 1000, {
      suffix: ' ms/item',
      defaultVal: DEFAULT_MOVE_DELAY_MS,
      tone: 'emerald',
      width: Math.max(120, getEffectiveAvailWidth(ImGui, 240) - 26),
      onChange: (v) => {
        _moveDelayMs = v;
        setSharedStashMoveDelayMs(v);
        Settings.set(PLUGIN_NAME, 'moveDelayMs', v);
      },
    });
    uiHelpMarker(
      ImGui,
      'Shared transfer pace & safety lock with Stash Sorter. Unloaded tabs load automatically; 3 failures auto-halt.',
      { sameLine: true }
    );

    if (moveQueue.length > 0) {
      const done = Math.max(0, moveTotalEnqueued - moveQueue.length);
      const frac = moveTotalEnqueued > 0 ? done / moveTotalEnqueued : 0;
      uiSpinner(ImGui, 'iv_qm_prog_spin', { radius: 8, thickness: 2, tone: 'amber', inline: true });
      const meterW = Math.max(90, getEffectiveAvailWidth(ImGui, 380) - 125);
      progressMeter(ImGui, frac, `Moving ${done}/${moveTotalEnqueued} (RMB/ESC aborts)`, 'gold', meterW);
      ImGui.sameLine();
      if (uiButton(ImGui, 'Stop Queue##iv_stop_q', { variant: 'danger', compact: true })) clearMoveQueue();
    }

    const presets = getSavedFilters();
    uiToggle(ImGui, 'Invert Match##iv_inv_flt', mvInvertSearch, {
      tone: 'amber',
      height: 18,
      onChange: (v) => {
        _invertSearch = v;
      },
    });
    ImGui.sameLine();
    if (
      uiButton(ImGui, 'Save Preset##iv_save_flt', {
        variant: 'secondary',
        compact: true,
        tooltip: 'Save the current search query as a reusable filter preset.',
      }) &&
      _itemSearchQuery.trim()
    ) {
      const q = _itemSearchQuery.trim();
      upsertSavedFilter({ id: `custom_${Date.now()}`, name: q.slice(0, 18), folder: 'Custom', query: q });
    }
    if (presets.length > 0) {
      const shiftHeld =
        typeof ImGui.isKeyDown === 'function' &&
        Boolean(
          (ImGui.Key?.LeftShift !== undefined && ImGui.isKeyDown(ImGui.Key.LeftShift)) ||
          (ImGui.Key?.RightShift !== undefined && ImGui.isKeyDown(ImGui.Key.RightShift))
        );
      let prRowW = 0;
      for (let p = 0; p < presets.length; p++) {
        const pr = presets[p];
        const prLbl = rawDrawText(pr.name);
        const estW = Math.ceil(prLbl.length * 6.8 + 18);
        if (prRowW > 0 && prRowW + estW + 6 <= qmAvailW) {
          ImGui.sameLine(0, 6);
          prRowW += estW + 6;
        } else {
          prRowW = estW;
        }
        if (
          uiButton(ImGui, `${prLbl}##iv_pr_${pr.id}`, {
            variant: 'ghost',
            compact: true,
            tooltip: `Query: ${pr.query}\nClick: apply | Shift+Click: delete`,
          })
        ) {
          if (shiftHeld) deleteSavedFilter(pr.id);
          else _itemSearchQuery = pr.query;
        }
      }
    }

    const lockedCount = getLockedCellCount();
    statusBadge(ImGui, `${lockedCount}/60 LOCKED`, lockedCount > 0 ? 'amber' : 'muted');
    if (isEmbeddedWindowMode()) {
      ImGui.sameLine(0, 8);
      if (
        uiButton(ImGui, 'Edit Locks ->##iv_jump_locks', {
          variant: 'ghost',
          tone: 'amber',
          compact: true,
          height: 20,
          tooltip: 'Open Stash Sorter to manage 12x5 locked backpack slots & quick column lock presets.',
        })
      ) {
        requestOpenSuiteModule('stash_sorter', { tabIndex: 0, autoEnable: true });
      }
    }
    withAccordion(
      ImGui,
      'iv_locks_acc',
      'Quick Edit 12x5 Lock Grid',
      { badge: `${lockedCount} locked`, tone: 'amber', defaultOpen: false },
      () => {
        renderLockedSlotsGrid(ImGui, 'iv_lock_grid', { cellSize: 16 });
      }
    );

    const now = Date.now();
    if (now - qmCacheTime > 400) {
      qmCache = enumerateInventories(false);
      qmCacheTime = now;
    }

    if (qmCache.length === 0) {
      uiEmptyState(ImGui, 'No Readable Inventories', 'Open your stash in-game to populate tabs for Quick Mover.', {
        icon: 'chest',
        tone: 'amber',
        height: 92,
      });
      return;
    }

    const hasSearch = String(rawQuery || '').trim().length > 0;
    const pulse = hasSearch ? getPulseFactor() : 0;

    withChild(ImGui, '##QuickMoverScroll', -1, 355, ImGui.ChildFlags?.Border ?? 1, 0, () => {
      for (let invIdx = 0; invIdx < qmCache.length; invIdx++) {
        drawSingleQuickMoverInv(qmCache[invIdx], invIdx, rawQuery, invert, hasSearch, pulse);
      }
    });
  });
}

function drawNetWorthTab(isPreviewOff = false) {
  if (isPreviewOff) {
    withCard(ImGui, 'iv_nw_summary', { title: 'Stash Net-Worth Breakdown (Live PoE.ninja)', tone: 'muted' }, () => {
      uiEmptyState(
        ImGui,
        'Inventory Viewer Disabled',
        'Enable Inventory Viewer in the sidebar to scan live stash net worth.',
        { icon: 'chest', tone: 'muted', height: 92 }
      );
    });
    return;
  }
  const nw = computeStashNetWorth();
  const snapUpdated = recordStashWealthSnapshots(nw);
  const nwNow = Date.now();
  if (
    snapUpdated > 0 ||
    !_nwPersistMemo ||
    _nwPersistMemo.divineRate !== nw.divineRate ||
    nwNow - _nwPersistMemo.ts >= 1500
  ) {
    _nwPersistMemo = { ts: nwNow, divineRate: nw.divineRate, summary: getPersistentStashWealthSummary(nw.divineRate) };
  }
  const acct = _nwPersistMemo.summary;
  withCard(ImGui, 'iv_nw_summary', { title: 'Stash Net-Worth Breakdown (Live PoE.ninja)', tone: 'gold' }, () => {
    uiKpiStrip(ImGui, 'iv_nw_kpi', [
      {
        label: 'Divines',
        value: `${nw.totalDivines.toFixed(2)}d`,
        sub: `1d=${nw.divineRate.toFixed(0)}c`,
        tone: 'gold',
        icon: 'divine',
      },
      {
        label: 'Total Chaos',
        value: `${nw.totalChaos.toFixed(0)}c`,
        sub: `${nw.tabs.length} tab(s)`,
        tone: 'emerald',
        icon: 'chaos',
      },
      {
        label: 'Stash Only',
        value: `${nw.stashOnlyChaos.toFixed(0)}c`,
        sub: `Bag ${nw.backpackChaos.toFixed(0)}c`,
        tone: 'cyan',
      },
      {
        label: 'Top Item',
        value: nw.topItems[0] ? `${nw.topItems[0].ev.toFixed(1)}c` : '-',
        sub: nw.topItems[0] ? nw.topItems[0].name.slice(0, 12) : 'None',
        tone: 'amber',
      },
    ]);

    const barSegs = [];
    for (let i = 0; i < Math.min(nw.tabs.length, 7); i++) {
      const t = nw.tabs[i];
      if (t.chaosEv <= 0) continue;
      barSegs.push({ label: t.tabName, value: t.chaosEv, valueText: `${t.chaosEv.toFixed(0)}c` });
    }
    if (barSegs.length > 0) {
      uiStackedBar(ImGui, 'iv_nw_bar', barSegs, { height: 18, showLegend: true });
    }

    if (uiButton(ImGui, 'Refresh Net Worth##iv_nw_ref', { variant: 'secondary', compact: true })) {
      computeStashNetWorth(true);
      _nwPersistMemo = null;
      _exRateTickerMemo = null;
      _nwTabSortMemo = null;
      _nwTopSortMemo = null;
    }
    const narrowNw = isEmbeddedWindowMode() || getEffectiveAvailWidth(ImGui, 560) < 560;
    if (acct.tabCount > 0) {
      if (!narrowNw) ImGui.sameLine(0, 8);
      ImGui.textColored(
        PALETTE.goldBright,
        escImGui(
          `Account Saved (${acct.tabCount} tabs): ${acct.totalDivines.toFixed(2)}d (${Math.round(acct.totalChaos)}c)`
        )
      );
      if (!narrowNw) ImGui.sameLine(0, 8);
      if (
        uiButton(ImGui, 'Copy Report##iv_nw_copy_acct', {
          variant: 'secondary',
          tone: 'gold',
          height: 20,
          compact: true,
        })
      ) {
        const rep = formatPersistentStashWealthReport(acct);
        if (typeof ImGui.setClipboardText === 'function') ImGui.setClipboardText(rep);
        pushToast('Stash Wealth Copied', rep.slice(0, 72), 'gold', 2.4);
      }
      ImGui.sameLine(0, 6);
      if (uiConfirmButton(ImGui, 'Clear Saved##iv_nw_clr_acct', { variant: 'danger', height: 20, width: 92 })) {
        clearPersistentStashWealth();
        _nwPersistMemo = null;
      }
    }

    if (!_exRateTickerMemo || nwNow - _exRateTickerMemo.ts >= 2000) {
      _exRateTickerMemo = { ts: nwNow, table: computeCurrencyExchangeTable(1, 'divine') };
    }
    const exRate = _exRateTickerMemo.table;
    if (narrowNw) {
      uiWrappedText(ImGui, exRate.tickerText, PALETTE.cyan);
    } else {
      ImGui.textColored(PALETTE.cyan, escImGui(exRate.tickerText));
      ImGui.sameLine(0, 8);
    }
    if (
      uiButton(ImGui, 'Copy Rates##iv_nw_copy_rates', {
        variant: 'secondary',
        tone: 'cyan',
        height: 19,
        compact: true,
      })
    ) {
      if (typeof ImGui.setClipboardText === 'function') ImGui.setClipboardText(exRate.tickerText);
      pushToast('Exchange Rates Copied', exRate.tickerText, 'cyan', 2.2);
    }

    gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 4 });

    const tblFlags =
      (ImGui.TableFlags?.BordersInnerH ?? 128) |
      (ImGui.TableFlags?.RowBg ?? 64) |
      (ImGui.TableFlags?.ScrollY ?? 33554432) |
      (ImGui.TableFlags?.SizingStretchProp ?? 24576) |
      (ImGui.TableFlags?.NoSavedSettings ?? 16);
    const colFixed = ImGui.TableColumnFlags?.WidthFixed ?? 16;
    const colStretch = ImGui.TableColumnFlags?.WidthStretch ?? 8;

    if (nw.tabs.length === 0) {
      uiEmptyState(ImGui, 'No Loaded Tabs To Value', 'Open stash tabs in Hideout to calculate live net worth.', {
        icon: 'divine',
        tone: 'gold',
        height: 86,
      });
      return;
    }

    withTable(ImGui, 'IvNwTabTbl', 4, tblFlags, 0, 155, () => {
      const hdr = uiSortableTableHeader(
        ImGui,
        'iv_nw_tab_sort',
        [
          { id: 'tab', label: 'Tab', flags: colStretch, width: 1.0 },
          { id: 'items', label: 'Items', flags: colFixed, width: 50, defaultAsc: false },
          { id: 'chaos', label: 'Chaos', flags: colFixed, width: 76, defaultAsc: false },
          { id: 'div', label: 'Divines', flags: colFixed, width: 70, defaultAsc: false },
        ],
        _nwTabSortState
      );
      const tabSortKey = `${nw.ts}|${hdr.colId}|${hdr.asc ? 1 : 0}`;
      if (!_nwTabSortMemo || _nwTabSortMemo.key !== tabSortKey) {
        _nwTabSortMemo = {
          key: tabSortKey,
          sorted: hdr.sort(nw.tabs, {
            tab: (t) => t.tabName,
            items: (t) => t.itemCount,
            chaos: (t) => t.chaosEv,
            div: (t) => t.divineEv,
          }),
        };
      }
      const sorted = _nwTabSortMemo.sorted;
      for (let i = 0; i < sorted.length; i++) {
        const t = sorted[i];
        ImGui.tableNextRow();
        ImGui.tableNextColumn();
        ImGui.text(escImGui(t.tabName));
        ImGui.tableNextColumn();
        ImGui.textDisabled(String(t.itemCount));
        ImGui.tableNextColumn();
        ImGui.textColored(PALETTE.gold, `${t.chaosEv.toFixed(1)}c`);
        ImGui.tableNextColumn();
        ImGui.textColored(PALETTE.emerald, `${t.divineEv.toFixed(2)}d`);
      }
    });

    if (nw.topItems.length > 0) {
      gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 4 });
      ImGui.textColored(PALETTE.gold, `Top Valued Items (${nw.topItems.length})`);
      withTable(ImGui, 'IvNwTopTbl', 3, tblFlags, 0, 155, () => {
        const hdr = uiSortableTableHeader(
          ImGui,
          'iv_nw_top_sort',
          [
            { id: 'item', label: 'Item', flags: colStretch, width: 1.0 },
            { id: 'tab', label: 'Tab', flags: colFixed, width: 100 },
            { id: 'ev', label: 'EV', flags: colFixed, width: 74, defaultAsc: false },
          ],
          _nwTopSortState
        );
        const topSortKey = `${nw.ts}|${hdr.colId}|${hdr.asc ? 1 : 0}`;
        if (!_nwTopSortMemo || _nwTopSortMemo.key !== topSortKey) {
          _nwTopSortMemo = {
            key: topSortKey,
            sorted: hdr.sort(nw.topItems, {
              item: (it) => it.name,
              tab: (it) => it.tabName,
              ev: (it) => it.ev,
            }),
          };
        }
        const sorted = _nwTopSortMemo.sorted;
        for (let i = 0; i < sorted.length; i++) {
          const it = sorted[i];
          ImGui.tableNextRow();
          ImGui.tableNextColumn();
          const stackSuffix = it.stack > 1 ? ` x${it.stack}` : '';
          ImGui.textColored(getRarityColor(it.rarity), escImGui(`${it.name}${stackSuffix}`));
          ImGui.tableNextColumn();
          ImGui.textDisabled(escImGui(it.tabName));
          ImGui.tableNextColumn();
          statusBadge(ImGui, `${it.ev.toFixed(1)}c`, it.ev >= 20 ? 'gold' : 'info');
        }
      });
    }
  });
}

const EXCLUSION_CHIP_SPECS = REGEX_EXCLUSION_CHIPS.map((c) => ({
  id: c.id,
  label: c.label,
  tone: 'crimson',
  activeTone: 'crimson',
  tooltip: `Exclude "${c.token}" (matches internal PoE2 1.0 mod IDs too)`,
}));

const INCLUSION_CHIP_SPECS = REGEX_INCLUSION_CHIPS.map((c) => ({
  id: c.id,
  label: c.label,
  tone: 'emerald',
  activeTone: 'emerald',
  tooltip: `Require "${c.token}"`,
}));

const REGEX_PRESET_SPECS = REGEX_PRESETS.map((p) => ({ ...p }));

function drawRegexBuilderTab(activeInventory) {
  const mvCustomRx = getCachedMV(ImGui, 'iv_rxCustom', _rxCustomText);

  withCard(ImGui, 'iv_rx_card', { title: '1-Click Waystone, Tablet & Stash Regex Builder', tone: 'gold' }, () => {
    const presetClicked = uiPresetStrip(ImGui, 'iv_rx_presets', REGEX_PRESET_SPECS, '', {
      label: 'Quick Presets',
    });
    if (presetClicked) {
      const pr = REGEX_PRESETS.find((x) => x.id === presetClicked);
      if (pr) {
        _rxExcluded.clear();
        _rxIncluded.clear();
        for (let i = 0; i < pr.exclude.length; i++) _rxExcluded.add(pr.exclude[i]);
        for (let i = 0; i < pr.include.length; i++) _rxIncluded.add(pr.include[i]);
        _rxCustomText = pr.custom;
        _rxMinQuantPct = 0;
        _rxMinPackPct = 0;
        _rxMinWsDropPct = 0;
      }
    }

    if (
      uiButton(ImGui, 'Sync Build Hazard Profile##iv_rx_sync', {
        variant: 'secondary',
        tone: 'cyan',
        compact: true,
        tooltip:
          'Automatically toggle crimson exclusion chips from your live POE2Cache Build Hazard Profile (CI/ES/Life/Mana/Crit).',
      })
    ) {
      syncRegexWithBuildProfile();
    }
    uiHelpMarker(
      ImGui,
      'Reads your live character build profile (CI, ES, Life, Low Chaos Res, Mana Reliant, Crit) to exclude bricking Waystone mods.',
      { sameLine: true }
    );

    gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 4 });
    ImGui.textColored(PALETTE.crimson, 'Exclude Hazards (!"...")');
    uiChipGroup(ImGui, 'iv_rx_ex_chips', EXCLUSION_CHIP_SPECS, _rxExcluded, { multi: true, tone: 'crimson' });

    gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 4 });
    ImGui.textColored(PALETTE.emerald, 'Require / Include ("...")');
    uiChipGroup(ImGui, 'iv_rx_in_chips', INCLUSION_CHIP_SPECS, _rxIncluded, { multi: true, tone: 'emerald' });

    const custRes = uiTextInput(ImGui, '##iv_rx_custom', mvCustomRx, 'Extra custom include regex (optional)...', {
      tone: 'info',
      help: 'Appended to the positive include group (outer quotes stripped automatically).',
    });
    if (custRes.changed) _rxCustomText = custRes.value;

    uiSliderInt(ImGui, 'Min Quant %##iv_rx_iiq', _rxMinQuantPct, 0, 100, {
      suffix: '%',
      compact: true,
      tone: 'gold',
      defaultVal: 0,
      onChange: (v) => {
        _rxMinQuantPct = Math.round(v);
      },
    });
    uiSliderInt(ImGui, 'Min Pack %##iv_rx_pack', _rxMinPackPct, 0, 80, {
      suffix: '%',
      compact: true,
      tone: 'emerald',
      defaultVal: 0,
      onChange: (v) => {
        _rxMinPackPct = Math.round(v);
      },
    });
    uiSliderInt(ImGui, 'Min WS Drop %##iv_rx_ws', _rxMinWsDropPct, 0, 500, {
      suffix: '%',
      compact: true,
      tone: 'cyan',
      defaultVal: 0,
      onChange: (v) => {
        _rxMinWsDropPct = Math.round(v);
      },
    });

    const built = buildStashRegex({
      custom: _rxCustomText,
      minQuantPct: _rxMinQuantPct,
      minPackSizePct: _rxMinPackPct,
      minWaystoneDropPct: _rxMinWsDropPct,
    });
    gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 4 });

    const lenTone = built.length > 250 ? 'crimson' : built.length > 200 ? 'amber' : 'ok';
    statusBadge(ImGui, `${built.length} / 250 chars`, lenTone);

    if (activeInventory && Array.isArray(activeInventory.items) && built.localQuery) {
      const liveMatch = getGridQueryResult(activeInventory, built.localQuery, false);
      ImGui.sameLine();
      statusBadge(
        ImGui,
        `${liveMatch.matchedItems.length} / ${activeInventory.items.length} tab matches`,
        liveMatch.matchedItems.length > 0 ? 'emerald' : 'muted'
      );
    }

    const rxBtnAvailW = getEffectiveAvailWidth(ImGui, 420);
    if (
      uiButton(ImGui, 'Copy Regex##iv_rx_copy', {
        variant: 'primary',
        tone: 'gold',
        compact: true,
        tooltip: 'Copy in-game PoE2 stash search regex to clipboard.',
      })
    ) {
      if (typeof ImGui.setClipboardText === 'function') {
        ImGui.setClipboardText(built.regex);
      }
      pushToast('Regex Builder', `Copied (${built.length} chars)`, built.withinLimit ? 'emerald' : 'amber', 2.0);
    }
    ImGui.sameLine();
    if (
      uiButton(ImGui, 'Apply to Search##iv_rx_apply', {
        variant: 'emerald',
        compact: true,
        tooltip: 'Apply generated local query directly to Grid & Quick Mover search filter.',
      })
    ) {
      _itemSearchQuery = built.localQuery || built.regex;
      pushToast('Regex Builder', 'Applied to Inventory Search filter', 'info', 2.0);
    }
    if (rxBtnAvailW >= 380) ImGui.sameLine();
    if (
      uiConfirmButton(ImGui, 'Clear##iv_rx_clr', {
        confirmLabel: 'Confirm Clear?',
        compact: true,
      })
    ) {
      _rxExcluded.clear();
      _rxIncluded.clear();
      _rxCustomText = '';
      _rxMinQuantPct = 0;
      _rxMinPackPct = 0;
      _rxMinWsDropPct = 0;
    }

    withChild(ImGui, '##iv_rx_preview', -1, 56, ImGui.ChildFlags?.Border ?? 1, 0, () => {
      ImGui.textWrapped(escImGui(built.regex || '(select chips or preset above to generate PoE2 stash regex)'));
    });
  });
}

function vendorRuleMask() {
  let mask = 0;
  for (let i = 0; i < DEFAULT_VENDOR_RULES.length; i++) {
    if (_vendorRuleEnabled[DEFAULT_VENDOR_RULES[i].id] !== false) mask |= 1 << i;
  }
  return mask;
}

function getMemoizedVendorHits() {
  const mask = vendorRuleMask();
  const m = _vendorHitsMemo;
  if (
    m &&
    m.rev === _invRevision &&
    m.sel === selectedInventoryId &&
    m.minEv === _vendorMinEv &&
    m.rx === _vendorCustomRx &&
    m.mask === mask
  ) {
    return m.hits;
  }

  const hits = [];
  for (let i = 0; i < cachedInventories.length; i++) {
    const inv = cachedInventories[i];
    if (!inv || !inv.isValid || !Array.isArray(inv.items)) continue;
    const invLabel = getInventoryDisplayName(inv.inventoryId, inv.inventoryName);
    const isVendorLike = VENDOR_LIKE_INV_RX.test(invLabel) || inv.inventoryId === selectedInventoryId;
    if (!isVendorLike) continue;
    for (let j = 0; j < inv.items.length; j++) {
      const it = inv.items[j];
      if (!it) continue;
      const mods = it.itemAddress ? getItemModsCached(it.itemAddress) : null;
      const res = evaluateVendorRules(it, mods, { minEvChaos: _vendorMinEv, customRegex: _vendorCustomRx });
      if (res.matched) {
        hits.push({ invId: inv.inventoryId, invLabel, item: it, ...res });
      }
    }
  }
  hits.sort((a, b) => b.score - a.score);
  _vendorHitsMemo = {
    key: ++_vendorHitsGen,
    rev: _invRevision,
    sel: selectedInventoryId,
    minEv: _vendorMinEv,
    rx: _vendorCustomRx,
    mask,
    hits,
  };
  return hits;
}

let _liveGridOverlayEnabled = true;

function drawVendorRulesTab() {
  const mvVendorMinEv = getCachedMV(ImGui, 'iv_vendorMinEv', _vendorMinEv);
  const mvVendorCustomRx = getCachedMV(ImGui, 'iv_vendorCustomRx', _vendorCustomRx);
  const mvVendorGridOverlay = getCachedMV(ImGui, 'iv_vendorGridOverlay', _vendorGridOverlay);
  const mvLiveGridOv = getCachedMV(ImGui, 'iv_liveGridOverlay', _liveGridOverlayEnabled);

  withCard(ImGui, 'iv_vendor_card', { title: 'Vendor, Ritual & Merchant Highlighter', tone: 'emerald' }, () => {
    uiToggle(ImGui, 'Highlight Matched Slots in Grid Inspector##iv_v_grid', mvVendorGridOverlay, {
      tone: 'emerald',
      height: 18,
      onChange: (v) => {
        _vendorGridOverlay = v;
      },
    });
    uiToggle(ImGui, 'Live In-Game Stash & Vendor Grid Overlay##iv_v_live_ov', mvLiveGridOv, {
      tone: 'gold',
      height: 18,
      onChange: (v) => {
        _liveGridOverlayEnabled = v;
      },
    });
    uiSliderInt(ImGui, 'Min Positive EV##iv_v_ev', mvVendorMinEv, 1, 100, {
      suffix: ' c',
      defaultVal: 3,
      tone: 'gold',
      onChange: (v) => {
        _vendorMinEv = v;
      },
    });

    for (let i = 0; i < DEFAULT_VENDOR_RULES.length; i++) {
      const rule = DEFAULT_VENDOR_RULES[i];
      const mv = getCachedMV(ImGui, `iv_vrule_${rule.id}`, _vendorRuleEnabled[rule.id] !== false);
      uiToggle(ImGui, `${rule.label}##iv_vr_${rule.id}`, mv, {
        tone: rule.tone,
        height: 18,
        onChange: (v) => {
          _vendorRuleEnabled[rule.id] = v;
        },
      });
    }

    const rxRes = uiTextInput(
      ImGui,
      '##iv_v_rx',
      mvVendorCustomRx,
      'Custom vendor item regex (e.g. Heavy Belt|Stellar Amulet)...',
      {
        tone: 'info',
        help: 'Compiled once on edit (zero per-frame regex compile overhead).',
      }
    );
    if (rxRes.changed) _vendorCustomRx = rxRes.value;

    gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 4 });

    const hits = getMemoizedVendorHits();
    ImGui.textColored(PALETTE.textSecondary, `Matched Highlights: ${hits.length} item(s)`);
    if (hits.length === 0) {
      uiEmptyState(
        ImGui,
        'No Vendor Highlights Found',
        'Open a Vendor, Ritual, Gamble, or Merchant window (or select an inventory) to scan.',
        { icon: 'star', tone: 'emerald', height: 86 }
      );
      return;
    }

    const tblFlags =
      (ImGui.TableFlags?.BordersInnerH ?? 128) |
      (ImGui.TableFlags?.RowBg ?? 64) |
      (ImGui.TableFlags?.ScrollY ?? 33554432) |
      (ImGui.TableFlags?.SizingStretchProp ?? 24576) |
      (ImGui.TableFlags?.NoSavedSettings ?? 16);
    const colFixed = ImGui.TableColumnFlags?.WidthFixed ?? 16;
    const colStretch = ImGui.TableColumnFlags?.WidthStretch ?? 8;

    const narrowVendor = isEmbeddedWindowMode() || getEffectiveAvailWidth(ImGui, 560) < 560;
    const vendorCols = narrowVendor ? 4 : 5;
    const vendorHeaders = narrowVendor
      ? [
          { id: 'item', label: 'Item', flags: colStretch, width: 1.0 },
          { id: 'source', label: 'Source', flags: colFixed, width: 64 },
          { id: 'score', label: 'Matches', flags: colFixed, width: 108, defaultAsc: false },
          { id: 'copy', label: '', flags: colFixed, width: 48, sortable: false },
        ]
      : [
          { id: 'item', label: 'Item', flags: colStretch, width: 1.0 },
          { id: 'source', label: 'Source', flags: colFixed, width: 84 },
          { id: 'slot', label: 'Slot', flags: colFixed, width: 44 },
          { id: 'score', label: 'Matches', flags: colFixed, width: 112, defaultAsc: false },
          { id: 'copy', label: '', flags: colFixed, width: 48, sortable: false },
        ];
    withTable(ImGui, `IvVendorHitsTbl_${vendorCols}`, vendorCols, tblFlags, 0, 220, () => {
      const hdr = uiSortableTableHeader(ImGui, `iv_vendor_sort_${vendorCols}`, vendorHeaders, _vendorSortState);
      const vSortKey = `${_vendorHitsMemo?.key || ''}|${hdr.colId}|${hdr.asc ? 1 : 0}`;
      if (!_vendorSortMemo || _vendorSortMemo.key !== vSortKey) {
        _vendorSortMemo = {
          key: vSortKey,
          sorted: hdr.sort(hits, {
            item: (h) => getItemDisplayName(h.item),
            source: (h) => h.invLabel,
            slot: (h) => (Number(h.item?.slotX) || 0) * 100 + (Number(h.item?.slotY) || 0),
            score: (h) => Number(h.score || 0),
          }),
        };
      }
      const sorted = _vendorSortMemo.sorted;

      const limit = Math.min(sorted.length, 80);
      for (let i = 0; i < limit; i++) {
        const h = sorted[i];
        ImGui.tableNextRow();
        ImGui.tableNextColumn();
        const disp = rawDrawText(getItemDisplayName(h.item));
        if (ImGui.selectable(`${disp}##iv_vh_${h.invId}_${i}`, selectedItemAddress === h.item.itemAddress)) {
          selectedInventoryId = h.invId;
          selectedItemAddress = h.item.itemAddress || 0;
        }
        if (narrowVendor && typeof ImGui.isItemHovered === 'function' && ImGui.isItemHovered()) {
          uiTooltip(ImGui, `${disp} | Slot (${h.item.slotX ?? 0},${h.item.slotY ?? 0})`);
        }
        ImGui.tableNextColumn();
        ImGui.textDisabled(escImGui(h.invLabel.slice(0, 12)));
        if (!narrowVendor) {
          ImGui.tableNextColumn();
          ImGui.textDisabled(`${h.item.slotX ?? 0},${h.item.slotY ?? 0}`);
        }
        ImGui.tableNextColumn();
        const firstTag = h.tags[0]?.label || 'Match';
        const badgeLbl = h.tags.length > 1 ? `${firstTag} +${h.tags.length - 1}` : firstTag;
        statusBadge(ImGui, badgeLbl, h.tags[0]?.tone || 'gold');
        if (h.tags.length > 1 && typeof ImGui.isItemHovered === 'function' && ImGui.isItemHovered()) {
          uiTooltip(ImGui, h.tags.map((t) => t.label).join(' | '));
        }
        ImGui.tableNextColumn();
        if (uiButton(ImGui, `Copy##iv_vcp_${i}`, { variant: 'ghost', compact: true })) {
          if (typeof ImGui.setClipboardText === 'function') {
            const m = h.item.itemAddress ? getItemModsCached(h.item.itemAddress) : null;
            ImGui.setClipboardText(formatModsForClipboard(h.item, m));
            pushToast('Inventory Viewer', `Copied ${disp}`, 'info', 1.8);
          }
        }
      }
    });
  });
}

function computeBagFillFraction(inventory) {
  if (!inventory || !inventory.isValid) return 0;
  const boxesX = Math.max(1, inventory.totalBoxesX || 12);
  const boxesY = Math.max(1, inventory.totalBoxesY || 5);
  const total = Math.max(1, boxesX * boxesY);
  let used = 0;
  if (Array.isArray(inventory.items)) {
    for (let i = 0; i < inventory.items.length; i++) {
      const it = inventory.items[i];
      if (!it) continue;
      const rx = Math.trunc(Number(it.slotX));
      const ry = Math.trunc(Number(it.slotY));
      if (!Number.isFinite(rx) || !Number.isFinite(ry) || rx < 0 || ry < 0 || rx >= boxesX || ry >= boxesY) {
        continue;
      }
      const w = Math.max(1, Math.min(boxesX - rx, resolveItemGridW(it)));
      const h = Math.max(1, Math.min(boxesY - ry, resolveItemGridH(it)));
      used += w * h;
    }
  }
  return Math.max(0, Math.min(1, used / total));
}

function getMemoizedHeaderStats(inventory) {
  const invId = inventory?.inventoryId ?? -1;
  const len = Array.isArray(inventory?.items) ? inventory.items.length : 0;
  const key = `${invId}|${_invRevision}|${len}`;
  if (_invHeaderStatsMemo && _invHeaderStatsMemo.key === key) {
    return _invHeaderStatsMemo;
  }
  let totalEv = 0;
  if (inventory && Array.isArray(inventory.items)) {
    for (let i = 0; i < inventory.items.length; i++) {
      totalEv += getItemChaosEv(inventory.items[i]);
    }
  }
  const fillFrac = computeBagFillFraction(inventory);
  _invHeaderStatsMemo = { key, totalEv, fillFrac };
  return _invHeaderStatsMemo;
}

const QUICK_ACCESS_CHIPS = [
  { id: '1', label: 'Backpack', tone: 'gold' },
  { id: '12', label: 'Flasks', tone: 'emerald' },
  { id: '3', label: 'Weapon1', tone: 'cyan' },
  { id: '5', label: 'Helm', tone: 'info' },
  { id: '2', label: 'Body', tone: 'info' },
];

function drawGridInspectorTab(inventory, rawQuery, invert) {
  withCard(ImGui, 'iv_selector', { title: 'Target Inventory', tone: 'info' }, () => {
    const qaRes = uiChipGroup(ImGui, 'iv_qa_chips', QUICK_ACCESS_CHIPS, String(selectedInventoryId), { multi: false });
    if (qaRes.changed && qaRes.selected) {
      selectedInventoryId = Number(qaRes.selected) || INV.MAIN;
    }

    if (cachedInventories.length > 0) {
      const curInv = cachedInventories.find((inv) => inv && inv.inventoryId === selectedInventoryId);
      const curLabel = curInv
        ? getInventoryDisplayName(curInv.inventoryId, curInv.inventoryName)
        : `Select (${selectedInventoryId})`;
      withCombo(ImGui, 'Inventory##invSelector', curLabel, ImGui.ComboFlags?.None ?? 0, () => {
        for (let i = 0; i < cachedInventories.length; i++) {
          const inv = cachedInventories[i];
          if (!inv) continue;
          const label = rawDrawText(getInventoryDisplayName(inv.inventoryId, inv.inventoryName));
          const addr = inv.inventoryStructAddr || 0;
          const addrStr = isExpertMode() && addr ? ` [0x${addr.toString(16).toUpperCase()}]` : '';
          if (ImGui.selectable(`${label}${addrStr}##${inv.inventoryId}`, inv.inventoryId === selectedInventoryId)) {
            selectedInventoryId = inv.inventoryId;
          }
        }
      });
    } else {
      ImGui.textColored(PALETTE.amber, lastError ? escImGui(lastError) : 'No inventories available');
    }
  });

  if (!inventory || !inventory.isValid) {
    uiEmptyState(
      ImGui,
      `Inventory ${selectedInventoryId} Unavailable`,
      'Open the target panel in-game to inspect its slots.',
      {
        icon: 'chest',
        tone: 'amber',
        height: 84,
      }
    );
    return;
  }

  const invName = inventory.inventoryName || INVENTORY_NAMES[inventory.inventoryId] || 'Unknown';
  const highlightVendor = Boolean(_vendorGridOverlay) && VENDOR_LIKE_INV_RX.test(invName);
  const hasSearch = String(rawQuery || '').trim().length > 0;
  const queryRes = getGridQueryResult(inventory, rawQuery, invert);

  withCard(ImGui, 'iv_grid_card', { title: `${invName} (ID: ${inventory.inventoryId})`, tone: 'gold' }, () => {
    drawInventoryGrid(inventory, queryRes, hasSearch, highlightVendor);

    if (Array.isArray(inventory.items) && inventory.items.length > 0) {
      const filteredItems = queryRes.matchedItems;
      gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 4 });

      if (filteredItems.length === 0) {
        ImGui.textDisabled('No items match the current search filter.');
      } else {
        const tblFlags =
          (ImGui.TableFlags?.BordersInnerH ?? 128) |
          (ImGui.TableFlags?.RowBg ?? 64) |
          (ImGui.TableFlags?.ScrollY ?? 33554432) |
          (ImGui.TableFlags?.SizingStretchProp ?? 24576) |
          (ImGui.TableFlags?.NoSavedSettings ?? 16);
        const colFixed = ImGui.TableColumnFlags?.WidthFixed ?? 16;
        const colStretch = ImGui.TableColumnFlags?.WidthStretch ?? 8;

        const compactList = getEffectiveAvailWidth(ImGui, 520) < 460;
        const listCols = compactList
          ? [
              { id: 'slot', label: 'Slot', flags: colFixed, width: 44 },
              { id: 'item', label: 'Item', flags: colStretch, width: 1.0 },
              { id: 'ev', label: 'EV', flags: colFixed, width: 58, defaultAsc: false },
              { id: 'copy', label: '', flags: colFixed, width: 44, sortable: false },
            ]
          : [
              { id: 'slot', label: 'Slot', flags: colFixed, width: 48 },
              { id: 'item', label: 'Item', flags: colStretch, width: 1.0 },
              { id: 'ev', label: 'EV', flags: colFixed, width: 64, defaultAsc: false },
              { id: 'rarity', label: 'Rarity', flags: colFixed, width: 58, defaultAsc: false },
              { id: 'copy', label: '', flags: colFixed, width: 48, sortable: false },
            ];
        withTable(ImGui, `IvItemListTbl_${listCols.length}`, listCols.length, tblFlags, 0, 170, () => {
          const hdr = uiSortableTableHeader(ImGui, 'iv_list_sort', listCols, _listSortState);
          const listMemoKey = `${queryRes.key}|${hdr.colId}|${hdr.asc ? 1 : 0}`;
          if (!_gridItemListMemo || _gridItemListMemo.key !== listMemoKey) {
            const evByItem = new Map();
            for (let ei = 0; ei < filteredItems.length; ei++) {
              const fit = filteredItems[ei];
              evByItem.set(fit, getItemChaosEv(fit));
            }
            const sorted = hdr.sort(filteredItems, {
              slot: (it) => (Number(it.slotX) || 0) * 100 + (Number(it.slotY) || 0),
              item: (it) => getItemDisplayName(it),
              ev: (it) => evByItem.get(it) || 0,
              rarity: (it) => Number(it.rarity || 0),
            });
            _gridItemListMemo = { key: listMemoKey, evByItem, sorted };
          }
          const evByItem = _gridItemListMemo.evByItem;
          const sorted = _gridItemListMemo.sorted;

          const limit = Math.min(sorted.length, 150);
          for (let idx = 0; idx < limit; idx++) {
            const item = sorted[idx];
            const rCol = getRarityColor(item.rarity || 0);
            const displayName = rawDrawText(getItemDisplayName(item));
            const isSelected = Boolean(selectedItemAddress && item.itemAddress === selectedItemAddress);
            const stackText = item.stackSize && item.stackSize > 1 ? ` (x${item.stackSize})` : '';
            const ev = evByItem.get(item) || 0;
            const sx = Number(item.slotX);
            const sy = Number(item.slotY);
            const slotTag = sx < 0 || sy < 0 ? 'SPEC' : `${sx},${sy}`;

            ImGui.tableNextRow();
            ImGui.tableNextColumn();
            ImGui.textDisabled(slotTag);

            ImGui.tableNextColumn();
            if (ImGui.selectable(`${displayName}${stackText}##iv_it_${item.itemAddress || idx}_${idx}`, isSelected)) {
              selectedItemAddress = item.itemAddress || 0;
            }
            if (compactList && typeof ImGui.isItemHovered === 'function' && ImGui.isItemHovered()) {
              uiTooltip(ImGui, `${displayName}${stackText} (${getRarityName(item.rarity || 0)})`);
            }

            ImGui.tableNextColumn();
            if (_showEvBadges && ev > 0) {
              statusBadge(ImGui, `${ev.toFixed(1)}c`, ev >= 5 ? 'gold' : 'info');
            } else {
              ImGui.textDisabled('-');
            }

            if (!compactList) {
              ImGui.tableNextColumn();
              ImGui.textColored(rCol, getRarityName(item.rarity || 0));
            }

            ImGui.tableNextColumn();
            if (uiButton(ImGui, `Copy##iv_lcp_${idx}`, { variant: 'ghost', compact: true })) {
              if (typeof ImGui.setClipboardText === 'function') {
                const m = item.itemAddress ? getItemModsCached(item.itemAddress) : null;
                ImGui.setClipboardText(formatModsForClipboard(item, m));
                pushToast('Inventory Viewer', `Copied ${displayName}`, 'info', 1.8);
              }
            }
          }
        });
      }
    }
  });

  if (selectedItemAddress && Array.isArray(inventory.items)) {
    const selectedItem = inventory.items.find((i) => i && i.itemAddress === selectedItemAddress);
    if (selectedItem) drawItemDetails(selectedItem);
  }
}

function onEnable() {
  ensureAreaChangeSubscription();
  loadWindowSettings();
}

const _TICK_MOVE_OPTS = Object.freeze({ enforceAreaAndStash: true });

function onTick() {
  ensureAreaChangeSubscription();
  loadWindowSettings();
  processMoveQueue(Date.now(), _TICK_MOVE_OPTS);
}

function onDrawUI() {
  if (typeof Plugins === 'undefined' || !Plugins.isUiVisible()) return;
  const embedded = isEmbeddedWindowMode();
  const isPreviewOff = embedded && hasSuiteModule(PLUGIN_NAME) && !isSuiteModuleEnabled(PLUGIN_NAME);
  loadWindowSettings();

  const mvShowEvBadges = getCachedMV(ImGui, 'iv_showEvBadges', _showEvBadges);
  const mvItemSearch = getCachedMV(ImGui, 'iv_itemSearch', _itemSearchQuery);
  const mvActiveTab = getCachedMV(ImGui, 'iv_activeTab', _activeTabIdx);

  withTheme(ImGui, () => {
    const winW = 580;
    const winH = 720;
    const pos = clampWindowPos(300, 32, winW, winH);
    const collapseCond = applyCollapsedOnce ? (ImGui.Cond?.Always ?? 1) : (ImGui.Cond?.FirstUseEver ?? 4);
    const appliedHints = setStandaloneWindowHints(ImGui, {
      size: { x: winW, y: winH },
      pos,
      cond: ImGui.Cond?.FirstUseEver ?? 4,
      collapsed: windowCollapsed,
      collapseCond,
    });
    const appliedCollapseThisFrame = applyCollapsedOnce && appliedHints;

    const expanded = withWindow(ImGui, 'Inventory Viewer##InvViewerWin', null, ImGui.WindowFlags?.None ?? 0, () => {
      if (!embedded && !appliedCollapseThisFrame && windowCollapsed) {
        windowCollapsed = false;
        saveWindowSettings();
      }

      if (!isPreviewOff) {
        refreshInventoryCache();
      }

      const isMoving = !isPreviewOff && moveQueue.length > 0;
      if (!embedded) {
        gradientHeaderBar(ImGui, 'Inventory Inspector & Stash Studio', {
          tone: isPreviewOff ? 'muted' : isMoving ? 'amber' : 'gold',
          badge: isPreviewOff ? 'OFF' : isMoving ? `MOVING ${moveQueue.length}` : 'LIVE',
          badgeTone: isPreviewOff ? 'muted' : isMoving ? 'amber' : 'emerald',
        });
      }

      if (isMoving) {
        uiSpinner(ImGui, 'iv_hdr_spin', { radius: 8, thickness: 2, tone: 'amber', inline: true });
      }
      uiToggle(ImGui, 'EV Pills##iv_ev', mvShowEvBadges, {
        tone: 'gold',
        height: 18,
        onChange: (v) => {
          _showEvBadges = v;
        },
      });
      if (!embedded) {
        ImGui.sameLine();
        const isDocked = typeof Plugins?.isDocked === 'function' && Plugins.isDocked(PLUGIN_NAME);
        if (dockButton(ImGui, isDocked ? 'Undock' : 'Dock', isDocked, 70, 22)) {
          if (isDocked) Plugins.undock(PLUGIN_NAME);
          else Plugins.dock(PLUGIN_NAME);
        }
      }

      const inventory = isPreviewOff ? null : getActiveSelectedInventory();
      const { totalEv, fillFrac } = isPreviewOff ? { totalEv: 0, fillFrac: 0 } : getMemoizedHeaderStats(inventory);

      uiKpiStrip(ImGui, 'iv_hdr_kpi', [
        {
          label: 'Panels',
          value: isPreviewOff ? 'OFF' : String(cachedInventories.length),
          sub: isPreviewOff ? 'Paused' : `${moveSuccessCount} moved`,
          tone: isPreviewOff ? 'muted' : 'info',
          tooltip: `Readable inventories in memory. Transfers: ${moveSuccessCount} ok, ${moveFailCount} err.`,
        },
        {
          label: 'Tab EV',
          value: `${totalEv.toFixed(1)}c`,
          sub: isPreviewOff ? 'Paused' : 'Live',
          tone: totalEv >= 10 ? 'gold' : 'info',
          icon: 'chaos',
        },
        {
          label: 'Fill',
          value: `${Math.round(fillFrac * 100)}%`,
          ratio: fillFrac,
          tone: fillFrac > 0.85 ? 'crimson' : 'gold',
          tooltip: 'Slot occupancy of the currently selected inventory grid.',
        },
      ]);

      const pendTab = consumePendingSuiteModuleTab(PLUGIN_NAME);
      if (pendTab !== null && pendTab >= 0 && pendTab <= 4) {
        _activeTabIdx = pendTab;
        mvActiveTab.value = pendTab;
      }
      _activeTabIdx = segmentedTabs(
        ImGui,
        'IvMainTabs',
        [
          { label: 'Grid' },
          { label: 'Quick Mover', badge: isMoving ? String(moveQueue.length) : '' },
          { label: 'Net Worth' },
          { label: 'Regex' },
          { label: 'Vendor' },
        ],
        mvActiveTab,
        { tone: 'gold' }
      );

      if (_activeTabIdx === 0 || _activeTabIdx === 1) {
        const srch = uiSearchBox(
          ImGui,
          '##iv_search',
          mvItemSearch,
          'Filter items & mods ("pack size", !"temporal chains", rarity:unique, tier>=15)...',
          { tone: 'gold' }
        );
        if (srch.changed) _itemSearchQuery = srch.value;
      }

      gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 4 });

      if (_activeTabIdx === 1) {
        drawQuickMoverSection(_itemSearchQuery, _invertSearch, isPreviewOff);
        return;
      }
      if (_activeTabIdx === 2) {
        drawNetWorthTab(isPreviewOff);
        return;
      }
      if (_activeTabIdx === 3) {
        drawRegexBuilderTab(inventory);
        return;
      }
      if (_activeTabIdx === 4) {
        drawVendorRulesTab();
        return;
      }

      if (isPreviewOff) {
        uiEmptyState(
          ImGui,
          'Inventory Viewer Disabled',
          'Enable Inventory Viewer in the sidebar to inspect live grids.',
          { icon: 'chest', tone: 'muted', height: 92 }
        );
        return;
      }
      drawGridInspectorTab(inventory, _itemSearchQuery, _invertSearch);
    });

    if (appliedCollapseThisFrame) {
      applyCollapsedOnce = false;
    } else if (!embedded && !expanded && !windowCollapsed) {
      windowCollapsed = true;
      saveWindowSettings();
    }
  });
}

const U32_GRID_OV_BG = colorToU32(0.04, 0.05, 0.08, 0.9);
const U32_GRID_OV_VETO = colorToU32(PALETTE.crimson);
const U32_GRID_OV_GOLD = colorToU32(PALETTE.goldBright);
const U32_GRID_OV_EMERALD = colorToU32(PALETTE.emerald);
const U32_GRID_OV_CYAN = colorToU32(PALETTE.cyan);
const U32_GRID_OV_AMBER = colorToU32(PALETTE.amber);
const U32_GRID_OV_MATCH = colorToU32(0.95, 0.45, 0.95, 1.0);
const _gridOvP0 = { x: 0, y: 0 };
const _gridOvP1 = { x: 0, y: 0 };
let _liveVisInvCache = [];
let _liveVisInvScanAt = 0;

function hasWaystoneVetoMod(item, mods, hazardProfile) {
  if (!mods || mods.isValid === false) return false;
  const hay = `${item.baseName || item.base || item.name || ''} ${item.itemPath || item.metadataPath || item.path || ''}`;
  if (!isWaystoneT15Plus(item) && !/Waystone|MapKeyTier/i.test(hay)) return false;
  const profile = hazardProfile || resolveUnifiedBuildHazardProfile();
  const allMods = [
    ...(Array.isArray(mods.explicitMods) ? mods.explicitMods : []),
    ...(Array.isArray(mods.implicitMods) ? mods.implicitMods : []),
  ];
  if (allMods.length === 0) return false;
  const evalRes = evaluateWaystoneModHazards(allMods, profile);
  return Boolean(evalRes && evalRes.vetoCount > 0);
}

function classifyTabletGridHighlight(item, mods) {
  if (!isTabletItem(item)) return null;
  const allMods = [
    ...(Array.isArray(mods?.explicitMods) ? mods.explicitMods : []),
    ...(Array.isArray(mods?.implicitMods) ? mods.implicitMods : []),
    ...(Array.isArray(mods?.enchantMods) ? mods.enchantMods : []),
  ];
  const tEval = evaluateTabletItem(item, allMods, 0);
  if (tEval.grade === 'S-TIER') return { id: 'tablet_s', tag: 'S-TIER', col: U32_GRID_OV_GOLD, prio: 4 };
  if (tEval.grade === 'A-TIER') return { id: 'tablet_a', tag: 'A-TIER', col: U32_GRID_OV_EMERALD, prio: 3 };
  return null;
}

const LIVE_HL_MEMO_MAX_AGE_MS = 2000;
const LIVE_HL_MEMO_MAX_INVS = 32;
const _liveGridHlMemo = new Map();
let _liveMemoQ = null;
let _liveMemoInv = false;
let _liveMemoMinEv = NaN;
let _liveMemoRx = '';
let _liveHazProfile = null;
let _liveHazProfileAt = -Infinity;
const _liveEvalOpts = { searchQuery: '', invertSearch: false, hazardProfile: null, minEvChaos: 3, customRegex: '' };
const _liveModBudget = { used: 0 };
function _resetLiveGridOverlayCaches() {
  _liveVisInvCache = [];
  _liveVisInvScanAt = 0;
  _liveMemoQ = null;
  _liveHazProfile = null;
  _liveHazProfileAt = -Infinity;
  _liveGridHlMemo.clear();
}

function _liveHlMemoFor(inv, now) {
  const id = Number(inv.inventoryId) || 0;
  let e = _liveGridHlMemo.get(id);
  if (!e) {
    if (_liveGridHlMemo.size >= LIVE_HL_MEMO_MAX_INVS) _liveGridHlMemo.clear();
    e = { ref: null, fp: 0, at: now, hl: new Map() };
    _liveGridHlMemo.set(id, e);
  }
  if (e.ref !== inv) {
    e.ref = inv;
    const fp = inventoryFingerprint(inv, 0x811c9dc5);
    if (fp !== e.fp) {
      e.fp = fp;
      e.hl.clear();
      e.at = now;
    }
  }
  if (now < e.at || now - e.at >= LIVE_HL_MEMO_MAX_AGE_MS) {
    e.hl.clear();
    e.at = now;
  }
  return e.hl;
}

function _liveItemKey(it) {
  const a = Number(it.itemAddress) || 0;
  if (a > 0) return a;
  return -((Number(it.slotX ?? it.x) | 0) * 4096 + (Number(it.slotY ?? it.y) | 0) + 1);
}

function buildModEnrichedSearchItem(item, mods) {
  const uniqDisp = resolveUniqueDisplayName(item);
  if (!mods && !uniqDisp) return item;
  return {
    ...item,
    uniqueName: uniqDisp || item.uniqueName,
    explicitMods: Array.isArray(mods?.explicitMods) ? mods.explicitMods : item.explicitMods,
    implicitMods: Array.isArray(mods?.implicitMods) ? mods.implicitMods : item.implicitMods,
    enchantMods: Array.isArray(mods?.enchantMods) ? mods.enchantMods : item.enchantMods,
    fracturedMods: Array.isArray(mods?.fracturedMods) ? mods.fracturedMods : item.fracturedMods,
  };
}

export function classifyLiveGridSlotHighlight(item, mods = null, opts = null) {
  if (!item) return null;
  const searchQuery = String(opts?.searchQuery || '').trim();
  if (searchQuery) {
    const searchTarget = buildModEnrichedSearchItem(item, mods);
    const matched = matchItemsWithQuery([searchTarget], searchQuery, Boolean(opts?.invertSearch));
    if (matched && Array.isArray(matched.items) && matched.items.length > 0) {
      return { id: 'search_match', tag: 'MATCH', col: U32_GRID_OV_MATCH, prio: 6 };
    }
  }
  if (hasWaystoneVetoMod(item, mods, opts?.hazardProfile)) {
    return { id: 'waystone_veto', tag: 'VETO', col: U32_GRID_OV_VETO, prio: 5 };
  }
  const unidTier = Number(item.unidentifiedTier ?? item.tier ?? 0) || 0;
  if (item.isIdentified === false && Number(item.rarity || 0) === 2 && unidTier >= 4) {
    return { id: 'unid_tier', tag: `T${unidTier} UNID`, col: U32_GRID_OV_GOLD, prio: 4 };
  }
  const tabHl = classifyTabletGridHighlight(item, mods);
  if (tabHl) return tabHl;

  const vr = evaluateVendorRules(item, mods, {
    minEvChaos: opts?.minEvChaos ?? _vendorMinEv,
    customRegex: opts?.customRegex ?? _vendorCustomRx,
  });
  if (!vr.matched || !Array.isArray(vr.tags) || vr.tags.length === 0) return null;
  if (vr.tags.some((t) => t.id === 'high_ev')) return { id: 'high_ev', tag: 'EV+', col: U32_GRID_OV_GOLD, prio: 3 };
  if (vr.tags.some((t) => t.id === 't1_affix')) return { id: 't1_affix', tag: 'T1', col: U32_GRID_OV_EMERALD, prio: 2 };
  if (vr.tags.some((t) => t.id === 'valuable_tax')) {
    return { id: 'valuable_tax', tag: 'VAL', col: U32_GRID_OV_AMBER, prio: 2 };
  }
  if (vr.tags.some((t) => t.id === 'salvage')) return { id: 'salvage', tag: 'SALV', col: U32_GRID_OV_CYAN, prio: 1 };
  if (vr.tags.some((t) => t.id === 'custom_rx')) return { id: 'custom_rx', tag: 'RX', col: U32_GRID_OV_MATCH, prio: 2 };
  return null;
}

function paintGridOverlaySlot(dl, rect, cellW, cellH, cols, rows, item, hl) {
  const sx = Number(item.slotX ?? item.x ?? -1);
  const sy = Number(item.slotY ?? item.y ?? -1);
  if (!Number.isFinite(sx) || !Number.isFinite(sy) || sx < 0 || sy < 0 || sx >= cols || sy >= rows) return false;
  const sw = Math.max(1, Math.min(cols - sx, resolveItemGridW(item)));
  const sh = Math.max(1, Math.min(rows - sy, resolveItemGridH(item)));
  const x0 = rect.x + sx * cellW + 1;
  const y0 = rect.y + sy * cellH + 1;
  const x1 = rect.x + (sx + sw) * cellW - 1;
  const y1 = rect.y + (sy + sh) * cellH - 1;
  if (x1 <= x0 + 4 || y1 <= y0 + 4) return false;

  _gridOvP0.x = x0;
  _gridOvP0.y = y0;
  _gridOvP1.x = x1;
  _gridOvP1.y = y1;
  if (typeof dl.addRect === 'function') {
    dl.addRect(_gridOvP0, _gridOvP1, hl.col, 2, 0, hl.prio >= 4 ? 2.2 : 1.6);
  }
  const tagW = Math.min(x1 - x0 - 2, Math.max(24, hl.tag.length * 6.0 + 6));
  const tagH = Math.min(y1 - y0 - 2, 14);
  if (tagW >= 20 && tagH >= 11) {
    _gridOvP1.x = x0 + tagW;
    _gridOvP1.y = y0 + tagH;
    dl.addRectFilled(_gridOvP0, _gridOvP1, U32_GRID_OV_BG, 2);
    _gridOvP0.x = x0 + 3;
    _gridOvP0.y = y0 + 1;
    dl.addText(rawDrawText(hl.tag), _gridOvP0, hl.col);
  }
  return true;
}

function resolveVisibleInventoriesForOverlay(api, opts, now) {
  if (Array.isArray(opts?.inventories)) return opts.inventories;
  if (typeof api.getVisibleInventories !== 'function') return [];
  if (now >= _liveVisInvScanAt && now - _liveVisInvScanAt < 250) return _liveVisInvCache;
  _liveVisInvScanAt = now;
  try {
    _liveVisInvCache = api.getVisibleInventories({ includeHidden: false }) || [];
  } catch (_) {
    _liveVisInvCache = [];
  }
  return _liveVisInvCache;
}

function paintVisibleInventoryPanel(dl, api, inv, evalOpts, modsFn, modBudget, useMemo, now) {
  if (!inv || inv.isVisible === false || !isUserPtr(inv.contextAddress)) return 0;
  const cols = Number(inv.gridWidth ?? inv.totalBoxesX ?? 0) || 0;
  const rows = Number(inv.gridHeight ?? inv.totalBoxesY ?? 0) || 0;
  if (cols < 4 || rows < 4 || !Array.isArray(inv.items) || inv.items.length === 0) return 0;
  if (inv.inventoryId !== INV.MAIN && inv.inventoryId <= POE2_PLAYER_INVENTORY_COUNT) return 0;

  let rect;
  try {
    rect = api.getUiElementRectByAddress(inv.contextAddress);
  } catch (_) {
    rect = null;
  }
  if (!rect || rect.isVisible === false || !(rect.width > 40) || !(rect.height > 40)) return 0;
  if (!isPlacedUiRect(rect)) return 0;
  const cellW = rect.width / cols;
  const cellH = rect.height / rows;
  if (cellW < 10 || cellH < 10) return 0;

  const memo = useMemo ? _liveHlMemoFor(inv, now) : null;
  let painted = 0;
  for (let i = 0; i < inv.items.length; i++) {
    const it = inv.items[i];
    if (!it) continue;
    const memoKey = memo ? _liveItemKey(it) : 0;
    let hl;
    if (memo && memo.has(memoKey)) {
      hl = memo.get(memoKey);
    } else {
      let mods = null;
      let modsSkipped = false;
      if (it.itemAddress) {
        if (modsFn) {
          if (modBudget.used < 32) {
            mods = modsFn(it);
            modBudget.used++;
          } else modsSkipped = true;
        } else {
          const cachedHit = _modCache.get(it.itemAddress);
          if (cachedHit && Date.now() - cachedHit.ts < MOD_CACHE_TTL_MS) {
            mods = cachedHit.mods;
          } else if (modBudget.used < 32) {
            const res = getItemModsCachedWithHit(it.itemAddress);
            mods = res.mods;
            if (!res.hit) modBudget.used++;
          } else modsSkipped = true;
        }
      }
      hl = classifyLiveGridSlotHighlight(it, mods, evalOpts);
      if (memo && !modsSkipped) memo.set(memoKey, hl);
    }
    if (hl && paintGridOverlaySlot(dl, rect, cellW, cellH, cols, rows, it, hl)) {
      painted++;
    }
  }
  return painted;
}

export function drawLiveInventoryGridOverlay(opts = null) {
  if (!_liveGridOverlayEnabled && !opts?.force) return 0;
  const api = opts?.api || POE2Cache.getRawPOE2?.() || poe2 || null;
  if (!api || typeof api.getUiElementRectByAddress !== 'function') return 0;
  if (!opts?.inventories && (POE2Cache.inLoadingTransition || !isInGameMemorySafe(api))) return 0;
  const dl =
    opts?.dl ||
    (typeof ImGui !== 'undefined' && typeof ImGui.getForegroundDrawList === 'function'
      ? ImGui.getForegroundDrawList()
      : null);
  if (!dl || typeof dl.addRectFilled !== 'function' || typeof dl.addText !== 'function') return 0;

  const now = Number.isFinite(opts?.now) ? opts.now : Date.now();
  const visList = resolveVisibleInventoriesForOverlay(api, opts, now);
  if (!Array.isArray(visList) || visList.length === 0) return 0;

  const evalOpts = _liveEvalOpts;
  evalOpts.searchQuery = opts?.searchQuery !== undefined ? opts.searchQuery : _itemSearchQuery;
  evalOpts.invertSearch = opts?.invertSearch !== undefined ? opts.invertSearch : _invertSearch;
  if (opts?.hazardProfile) {
    evalOpts.hazardProfile = opts.hazardProfile;
  } else {
    if (!_liveHazProfile || now < _liveHazProfileAt || now - _liveHazProfileAt >= 1000) {
      _liveHazProfile = resolveUnifiedBuildHazardProfile();
      _liveHazProfileAt = now;
    }
    evalOpts.hazardProfile = _liveHazProfile;
  }
  evalOpts.minEvChaos = opts?.minEvChaos ?? _vendorMinEv;
  evalOpts.customRegex = opts?.customRegex ?? _vendorCustomRx;
  const customModsFn = typeof opts?.getModsFn === 'function' ? opts.getModsFn : null;
  const useMemo = !Array.isArray(opts?.inventories) && !customModsFn;
  if (
    useMemo &&
    (evalOpts.searchQuery !== _liveMemoQ ||
      evalOpts.invertSearch !== _liveMemoInv ||
      evalOpts.minEvChaos !== _liveMemoMinEv ||
      evalOpts.customRegex !== _liveMemoRx)
  ) {
    _liveMemoQ = evalOpts.searchQuery;
    _liveMemoInv = evalOpts.invertSearch;
    _liveMemoMinEv = evalOpts.minEvChaos;
    _liveMemoRx = evalOpts.customRegex;
    _liveGridHlMemo.clear();
  }
  const modBudget = _liveModBudget;
  modBudget.used = 0;

  let painted = 0;
  for (let v = 0; v < visList.length; v++) {
    painted += paintVisibleInventoryPanel(dl, api, visList[v], evalOpts, customModsFn, modBudget, useMemo, now);
  }
  return painted;
}

function onDraw() {
  if (!_liveGridOverlayEnabled) return;
  drawLiveInventoryGridOverlay();
}

function onDisable() {
  teardownAreaChangeSubscription();
  clearMoveQueue();
  try {
    if (typeof _stashWealthStore.flush === 'function') _stashWealthStore.flush(true);
  } catch (_) {}
  _modCache.clear();
  _qmMatchMemo.clear();
  _gridQueryMemo = null;
  _invHeaderStatsMemo = null;
  _vendorHitsMemo = null;
  _gridItemListMemo = null;
  _nwTabSortMemo = null;
  _nwTopSortMemo = null;
  _vendorSortMemo = null;
  _nwPersistMemo = null;
  _exRateTickerMemo = null;
  _netWorthCache = null;
  cachedInventories = [];
  lastCacheTime = 0;
  lastFallbackInvReadAt = 0;
  lastFallbackInvObj = null;
  lastFallbackInvId = -1;
  qmCache = [];
  qmCacheTime = 0;
  quickMoverTargetTabId = null;
  selectedItemAddress = 0;
  currentPlayerName = null;
  _resetLiveGridOverlayCaches();
  _vendorHitKeysMemo = null;
  _lastRecordedNw = null;
}

export const inventoryViewerPlugin = {
  onEnable,
  onTick,
  onDraw,
  onDrawUI,
  onDisable,
  syncRegexWithBuildProfile,
  getGridQueryResult,
};
