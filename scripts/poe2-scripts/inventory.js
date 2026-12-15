import { POE2Cache, poe2, addFrameResetHook } from './poe2_cache.js';
import { OFFSETS, isInGameMemorySafe, isUserPtr, ru32, readItemEntityMetadata } from './core/offsets.js';
import { onSessionReset } from './core/unified_menu_host.js';
import {
  PACKET_CAPS,
  buildCtrlClickMovePacket,
  buildGridPlaceItemPacket,
  buildStashQuickDepositPacket,
  buildStashTabPacket,
  sendPacketSafe,
} from './core/packets.js';
import { isItemInLockedCell } from './core/inventory_locks.js';
import { recordPacket } from './core/wipe_forensics.js';
import { CURRENCY_EQUIVALENT_CLASSES, VALUABLE_METADATA_RX, isGoldCoinItem } from './generated/item_taxonomy.js';

function getPoe2Api() {
  return POE2Cache.getRawPOE2() || poe2 || null;
}

export const INV = Object.freeze({
  MAIN: 1,
  BODY: 2,
  WEAPON1: 3,
  OFFHAND1: 4,
  HELM: 5,
  AMULET: 6,
  RING1: 7,
  RING2: 8,
  GLOVES: 9,
  BOOTS: 10,
  BELT: 11,
  FLASK: 12,
  CURSOR: 13,
  MAP: 14,
  WEAPON2: 15,
  OFFHAND2: 16,
  PASSIVE_JEWELS: 24,
  STASH: 27,
  SKILL_SLOTS: 47,
  WEAPON3: 60,
  OFFHAND3: 61,
  TOWER: 77,
  EXPANDED: 78,
  RING3: 82,
});

export const FLASK_GRID_W = 8;
export const FLASK_GRID_H = 2;
export const EXPANDED_GRID_W = 4;
export const EXPANDED_GRID_H = 5;

export const INV_NAMES = Object.freeze({
  1: 'Backpack',
  2: 'Body',
  3: 'Weapon 1',
  4: 'Offhand 1',
  5: 'Helmet',
  6: 'Amulet',
  7: 'Ring 1',
  8: 'Ring 2',
  9: 'Gloves',
  10: 'Boots',
  11: 'Belt',
  12: 'Flasks',
  13: 'Cursor',
  14: 'Map Device',
  15: 'Weapon 2',
  16: 'Offhand 2',
  24: 'Passive Jewels',
  27: 'Stash',
  47: 'Skill Slots',
  60: 'Weapon 3',
  61: 'Offhand 3',
  77: 'Tower',
  78: 'Expanded',
  82: 'Ring 3',
});

export function invName(id) {
  return Object.prototype.hasOwnProperty.call(INV_NAMES, id) ? INV_NAMES[id] : `Inventory ${id}`;
}

const DEFAULT_W = 12;
const DEFAULT_H = 5;
export const MAX_ITEM_GRID_W = 4;
export const MAX_ITEM_GRID_H = 6;
const MAX_SYNC_MOVE_BATCH = 5;
const DEFAULT_MOVE_PACING_MS = 50;

export function applyBoundedSlotExtent(rawVal, fallback = 1, maxDim = MAX_ITEM_GRID_W) {
  const cap = Math.max(1, Math.trunc(Number(maxDim) || MAX_ITEM_GRID_W));
  const fbRaw = Math.trunc(Number(fallback) || 1);
  const safeFallback = fbRaw >= 1 && fbRaw <= cap ? fbRaw : 1;
  const n = Math.trunc(Number(rawVal));
  if (Number.isFinite(n) && n >= 1 && n <= cap) return n;
  return safeFallback;
}

let _cursorCacheFrame = -1;
let _cursorCacheApi = null;
let _cursorCacheItem = null;
let _invCacheFrame = -1;
let _invCacheApi = null;
const _invCacheById = new Map();
addFrameResetHook(() => {
  if (_invCacheById.size > 0) _invCacheById.clear();
  _invCacheFrame = -1;
});
let _lastMoveMatchingAt = 0;

export function invalidateInventoryCache() {
  _cursorCacheFrame = -1;
  _cursorCacheApi = null;
  _cursorCacheItem = null;
  _invCacheFrame = -1;
  _invCacheApi = null;
  _invCacheById.clear();
  _lastMoveMatchingAt = 0;
}

function invalidateCursorCache() {
  _cursorCacheFrame = -1;
  _cursorCacheApi = null;
  _cursorCacheItem = null;
  _invCacheById.clear();
}

function hydrateInvItemFromMemory(it, api, cur) {
  if (!api || !isUserPtr(it.itemAddress)) return cur;
  const needMeta =
    it.isIdentified === undefined ||
    !cur.baseName ||
    !cur.itemPath ||
    (cur.stackSize <= 0 && it.stackSize === undefined && it.stack === undefined);
  if (!needMeta) return cur;
  const meta = readItemEntityMetadata(api, it.itemAddress);
  if (!meta) return cur;
  const baseName = cur.baseName || meta.baseName || '';
  const itemPath = cur.itemPath || meta.path || '';
  const uniqueName = cur.uniqueName || meta.uniqueArtKey || '';
  const stackSize = cur.stackSize > 0 ? cur.stackSize : meta.stackSize > 0 ? meta.stackSize : cur.stackSize;
  const maxStack = cur.maxStack > 0 ? cur.maxStack : meta.maxStackSize > 0 ? meta.maxStackSize : cur.maxStack;
  const isIdentified =
    cur.isIdentified !== undefined ? cur.isIdentified : meta.identified !== null ? meta.identified : cur.isIdentified;
  const rarity =
    it.isIdentified === undefined && (cur.rarity === undefined || cur.rarity === 0) && meta.rarity >= 0
      ? meta.rarity
      : cur.rarity;
  return { baseName, itemPath, uniqueName, stackSize, maxStack, isIdentified, rarity };
}

function normalizeInvItem(it, api = null) {
  const maxStack = it.maxStackSize ?? it.maxStack ?? 0;
  const rawBaseW = Number(it.baseGridWidth) > 0 ? Math.trunc(Number(it.baseGridWidth)) : 0;
  const rawBaseH = Number(it.baseGridHeight) > 0 ? Math.trunc(Number(it.baseGridHeight)) : 0;
  const baseW = rawBaseW >= 1 && rawBaseW <= MAX_ITEM_GRID_W ? rawBaseW : 0;
  const baseH = rawBaseH >= 1 && rawBaseH <= MAX_ITEM_GRID_H ? rawBaseH : 0;
  const rawW = Number(it.width) > 0 ? Math.trunc(Number(it.width)) : 0;
  const rawH = Number(it.height) > 0 ? Math.trunc(Number(it.height)) : 0;
  const w = baseW || applyBoundedSlotExtent(rawW, 1, MAX_ITEM_GRID_W);
  const h = baseH || applyBoundedSlotExtent(rawH, 1, MAX_ITEM_GRID_H);
  let handle = it.itemSlotHandle ?? it.slotId ?? it.handle;
  if ((handle == null || Number(handle) <= 0) && api && isUserPtr(it.itemStructAddr)) {
    const memSlotId = ru32(api, it.itemStructAddr + OFFSETS.INVENTORY_ITEM.SlotId);
    if (memSlotId !== null && memSlotId > 0) handle = memSlotId;
  }
  const hydrated = hydrateInvItemFromMemory(it, api, {
    baseName: it.baseName ?? it.base ?? '',
    itemPath: it.itemPath ?? it.metadataPath ?? it.path ?? '',
    uniqueName: it.uniqueName ?? it.unique ?? '',
    stackSize: it.stackSize ?? it.stack ?? 0,
    maxStack,
    isIdentified: it.isIdentified,
    rarity: it.rarity,
  });
  return {
    base: hydrated.baseName,
    baseName: hydrated.baseName,
    path: hydrated.itemPath,
    itemPath: hydrated.itemPath,
    unique: hydrated.uniqueName,
    uniqueName: hydrated.uniqueName,
    itemClass: it.itemClass || '',
    rarity: hydrated.rarity,
    stack: hydrated.stackSize,
    stackSize: hydrated.stackSize,
    maxStack: hydrated.maxStack,
    maxStackSize: hydrated.maxStack,
    identified: hydrated.isIdentified,
    isIdentified: hydrated.isIdentified,
    x: it.slotX,
    y: it.slotY,
    slotX: it.slotX,
    slotY: it.slotY,
    w,
    h,
    width: w,
    height: h,
    baseGridWidth: baseW || w,
    baseGridHeight: baseH || h,
    hasExplicitBaseDims: baseW > 0 || baseH > 0,
    ex: it.slotEndX,
    ey: it.slotEndY,
    addr: it.itemAddress,
    itemStructAddr: it.itemStructAddr,
    handle,
  };
}

function isLiveLoadingOrNotInGame(api) {
  const liveRaw = POE2Cache && typeof POE2Cache.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() : null;
  if (liveRaw && api !== liveRaw) return false;
  if (!isInGameMemorySafe(api)) return true;
  if (POE2Cache && POE2Cache.inLoadingTransition === true) return true;
  const ai = POE2Cache && typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  if (ai && (ai.isLoaded === false || ai.isValid === false)) return true;
  return false;
}

export function readInventory(invId) {
  const api = getPoe2Api();
  if (!api || typeof api.getInventory !== 'function') return null;
  if (isLiveLoadingOrNotInGame(api)) return null;
  let inv;
  try {
    inv = api.getInventory(invId);
  } catch (_) {
    return null;
  }
  if (!inv || !inv.isValid) return null;
  const items = Array.isArray(inv.items)
    ? inv.items.filter((it) => Boolean(it && it.hasItem !== false)).map((it) => normalizeInvItem(it, api))
    : [];
  return {
    isValid: true,
    invId,
    rawInventoryId: inv.inventoryId,
    rawBoxesX: inv.totalBoxesX,
    rawBoxesY: inv.totalBoxesY,
    width: inv.totalBoxesX || DEFAULT_W,
    height: inv.totalBoxesY || DEFAULT_H,
    items,
  };
}

export function readInventoryCached(invId) {
  const api = getPoe2Api();
  const frameNum = POE2Cache && typeof POE2Cache.getFrameNumber === 'function' ? POE2Cache.getFrameNumber() : 0;
  if (frameNum > 0 && frameNum === _invCacheFrame && api === _invCacheApi && _invCacheById.has(invId)) {
    return _invCacheById.get(invId);
  }
  const res = readInventory(invId);
  if (frameNum > 0) {
    if (frameNum !== _invCacheFrame || api !== _invCacheApi) {
      _invCacheById.clear();
      _invCacheFrame = frameNum;
      _invCacheApi = api;
    }
    _invCacheById.set(invId, res);
  }
  return res;
}

export function getCursorItem() {
  const api = getPoe2Api();
  const frameNum = POE2Cache && typeof POE2Cache.getFrameNumber === 'function' ? POE2Cache.getFrameNumber() : 0;
  if (frameNum > 0 && frameNum === _cursorCacheFrame && api === _cursorCacheApi) {
    return _cursorCacheItem;
  }

  let heldItem = null;
  const cur = readInventory(INV.CURSOR);
  if (cur && cur.isValid && Array.isArray(cur.items) && cur.items.length > 0) {
    if (cur.rawInventoryId != null && cur.rawInventoryId !== INV.CURSOR) {
      heldItem = null;
    } else if (cur.rawInventoryId == null && ((cur.rawBoxesX || 0) >= DEFAULT_W || (cur.rawBoxesY || 0) >= DEFAULT_H)) {
      heldItem = null;
    } else {
      heldItem = cur.items[0] || null;
    }
  }

  if (frameNum > 0) {
    _cursorCacheFrame = frameNum;
    _cursorCacheApi = api;
    _cursorCacheItem = heldItem;
  }
  return heldItem;
}

export function hasCursorItem() {
  return Boolean(getCursorItem());
}

export function recoverCursorToBackpack(opts = {}) {
  const api = getPoe2Api();
  if (!api || isLiveLoadingOrNotInGame(api)) {
    return { ok: false, reason: 'not_in_game', item: null, slot: null };
  }
  const curItem = getCursorItem();
  if (!curItem) {
    return { ok: true, reason: 'cursor_empty', item: null, slot: null };
  }
  const bag = readInventory(INV.MAIN);
  if (!bag || !bag.isValid) {
    return { ok: false, reason: 'bag_unreadable', item: curItem, slot: null };
  }

  const canMerge = stacksIntoExistingBag(curItem, bag);
  const occ = buildOccupancyFromInv(bag);
  const slot = findFirstFreeInGrid(occ, curItem.w || 1, curItem.h || 1);
  if (!slot && !canMerge) {
    return { ok: false, reason: 'no_backpack_space', item: curItem, slot: null };
  }
  if (opts && opts.dryRun === true) {
    return { ok: true, reason: slot ? 'free_slot_ready' : 'stack_merge_ready', item: curItem, slot };
  }

  let placeSlot = slot;
  let partialMerge = false;
  if (!placeSlot && canMerge && Array.isArray(bag.items)) {
    const key = curItem.baseName || curItem.itemPath || '';
    let partialFallback = null;
    for (let i = 0; i < bag.items.length; i++) {
      const it = bag.items[i];
      if (!it || (it.baseName || it.itemPath || '') !== key) continue;
      const curStack = it.stackSize || 1;
      const maxStack = inferMaxStackSize(it);
      if (curStack + (curItem.stackSize || 1) <= maxStack) {
        placeSlot = { x: it.x, y: it.y };
        break;
      }
      if (!partialFallback && curStack < maxStack) {
        partialFallback = { x: it.x, y: it.y };
      }
    }
    if (!placeSlot && partialFallback) {
      placeSlot = partialFallback;
      partialMerge = true;
    }
  }

  try {
    const handle = Number(curItem.handle);
    const preferGridPlace = Boolean(opts && (opts.preferGridPlace === true || opts.panelOpen === true));
    if (preferGridPlace && placeSlot && Number.isFinite(placeSlot.x) && Number.isFinite(placeSlot.y)) {
      const pkt = buildGridPlaceItemPacket(INV.MAIN, placeSlot.x, placeSlot.y, 0);
      if (pkt && sendPacketSafe(api, pkt)) {
        recordPacket(`gridPlaceItem(main,${placeSlot.x},${placeSlot.y})`, null);
        invalidateCursorCache();
        if (partialMerge) {
          return { ok: false, reason: 'partial_stack_merge', item: curItem, slot: placeSlot, partial: true };
        }
        return { ok: true, reason: 'grid_placed_cursor', item: curItem, slot: placeSlot };
      }
    }
    if (Number.isFinite(handle) && handle > 0 && typeof api.ctrlClickItem === 'function') {
      if (typeof api.discoverInventoryContexts === 'function') api.discoverInventoryContexts();
      const ok = Boolean(api.ctrlClickItem(INV.CURSOR, handle));
      if (ok) {
        recordPacket(`ctrlClickItem(cursor,slot=${handle})`, null);
        invalidateCursorCache();
        return { ok: true, reason: 'ctrl_clicked_cursor', item: curItem, slot: placeSlot };
      }
    }
    if (placeSlot && Number.isFinite(placeSlot.x) && Number.isFinite(placeSlot.y)) {
      const pkt = buildGridPlaceItemPacket(INV.MAIN, placeSlot.x, placeSlot.y, 0);
      if (pkt && sendPacketSafe(api, pkt)) {
        recordPacket(`gridPlaceItem(main,${placeSlot.x},${placeSlot.y})`, null);
        invalidateCursorCache();
        if (partialMerge) {
          return { ok: false, reason: 'partial_stack_merge', item: curItem, slot: placeSlot, partial: true };
        }
        return { ok: true, reason: 'grid_placed_cursor', item: curItem, slot: placeSlot };
      }
    }
  } catch (_) {
    return { ok: false, reason: 'sdk_error', item: curItem, slot: placeSlot };
  }
  return { ok: false, reason: 'no_cursor_place_api', item: curItem, slot: placeSlot };
}

export function itemAtGrid(invId, gridX, gridY) {
  const inv = readInventory(invId);
  if (!inv) return null;
  for (let i = 0; i < inv.items.length; i++) {
    const it = inv.items[i];
    if (it.x === gridX && it.y === gridY) return it;
  }
  return null;
}

export function buildOccupancyFromInv(inv) {
  if (!inv) return null;
  const W = Math.max(1, inv.width | 0);
  const H = Math.max(1, inv.height | 0);
  const occ = new Array(W * H).fill(false);
  const items = Array.isArray(inv.items) ? inv.items : [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!it) continue;
    const numX = Number(it.x);
    const numY = Number(it.y);
    if (!Number.isFinite(numX) || !Number.isFinite(numY)) continue;
    const rawX = Math.trunc(numX);
    const rawY = Math.trunc(numY);
    if (rawX < 0 || rawY < 0 || rawX >= W || rawY >= H) continue;
    const rawBaseW = Number(it.baseGridWidth) > 0 ? Math.trunc(Number(it.baseGridWidth)) : 0;
    const rawBaseH = Number(it.baseGridHeight) > 0 ? Math.trunc(Number(it.baseGridHeight)) : 0;
    const baseW = rawBaseW >= 1 && rawBaseW <= MAX_ITEM_GRID_W ? rawBaseW : 0;
    const baseH = rawBaseH >= 1 && rawBaseH <= MAX_ITEM_GRID_H ? rawBaseH : 0;
    const w = baseW || applyBoundedSlotExtent(it.w ?? it.width, 1, MAX_ITEM_GRID_W);
    const h = baseH || applyBoundedSlotExtent(it.h ?? it.height, 1, MAX_ITEM_GRID_H);

    const exSpan = it.ex != null && Number.isFinite(Number(it.ex)) ? Math.trunc(Number(it.ex)) - rawX : 0;
    const eySpan = it.ey != null && Number.isFinite(Number(it.ey)) ? Math.trunc(Number(it.ey)) - rawY : 0;
    const useEx = !it.hasExplicitBaseDims && exSpan >= 1 && exSpan <= MAX_ITEM_GRID_W && !(Number(it.w) > 0);
    const useEy = !it.hasExplicitBaseDims && eySpan >= 1 && eySpan <= MAX_ITEM_GRID_H && !(Number(it.h) > 0);

    const x1 = Math.min(W, rawX + (useEx ? exSpan : w));
    const y1 = Math.min(H, rawY + (useEy ? eySpan : h));
    for (let y = rawY; y < y1; y++) {
      for (let x = rawX; x < x1; x++) {
        occ[y * W + x] = true;
      }
    }
  }
  return { width: W, height: H, occupied: occ };
}

function findFirstFreeInGrid(g, gridW, gridH) {
  if (!g) return null;
  const W = g.width;
  const H = g.height;
  const w = Math.max(1, gridW | 0);
  const h = Math.max(1, gridH | 0);
  if (w > W || h > H) return null;
  for (let y = 0; y + h <= H; y++) {
    for (let x = 0; x + w <= W; x++) {
      let ok = true;
      for (let yy = y; yy < y + h && ok; yy++) {
        for (let xx = x; xx < x + w; xx++) {
          if (g.occupied[yy * W + xx]) {
            ok = false;
            break;
          }
        }
      }
      if (ok) return { x, y };
    }
  }
  return null;
}

export function buildOccupancyGrid(invId) {
  const inv = readInventory(invId);
  return buildOccupancyFromInv(inv);
}

export function freeSlots(invId) {
  if (invId == null) invId = INV.MAIN;
  const g = buildOccupancyGrid(invId);
  if (!g) return { width: 0, height: 0, freeSlots: 0, totalSlots: 0, occupied: [] };
  let free = 0;
  for (let i = 0; i < g.occupied.length; i++) if (!g.occupied[i]) free++;
  return { width: g.width, height: g.height, freeSlots: free, totalSlots: g.occupied.length, occupied: g.occupied };
}

export function firstFreeSlot(gridW, gridH, invId) {
  if (invId == null) invId = INV.MAIN;
  const g = buildOccupancyGrid(invId);
  return findFirstFreeInGrid(g, gridW, gridH);
}

export function createGridPacker(width, height, occupiedInit = null, lockedInit = null) {
  const W = Math.max(0, Math.min(256, Math.trunc(Number(width) || 0)));
  const H = Math.max(0, Math.min(256, Math.trunc(Number(height) || 0)));
  const size = W * H;
  const occupied = new Array(size).fill(false);
  const locked = new Array(size).fill(false);
  if (Array.isArray(occupiedInit)) {
    const n = Math.min(size, occupiedInit.length);
    for (let i = 0; i < n; i++) occupied[i] = Boolean(occupiedInit[i]);
  }
  if (Array.isArray(lockedInit)) {
    const n = Math.min(size, lockedInit.length);
    for (let i = 0; i < n; i++) locked[i] = Boolean(lockedInit[i]);
  }
  const inBounds = (x, y) => x >= 0 && y >= 0 && x < W && y < H;
  const idx = (x, y) => y * W + x;

  return {
    width: W,
    height: H,
    occupied,
    locked,
    lockCell(x, y) {
      const ix = Math.trunc(x);
      const iy = Math.trunc(y);
      if (inBounds(ix, iy)) locked[idx(ix, iy)] = true;
    },
    lockColumns(cols) {
      if (!Array.isArray(cols)) return;
      for (let i = 0; i < cols.length; i++) {
        const c = Math.trunc(Number(cols[i]));
        if (c < 0 || c >= W) continue;
        for (let y = 0; y < H; y++) locked[idx(c, y)] = true;
      }
    },
    applyLocks(coords) {
      if (!Array.isArray(coords)) return;
      for (let i = 0; i < coords.length; i++) {
        const pt = coords[i];
        if (pt && Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
          this.lockCell(pt.x, pt.y);
        }
      }
    },
    isLocked(x, y) {
      const ix = Math.trunc(x);
      const iy = Math.trunc(y);
      return inBounds(ix, iy) ? locked[idx(ix, iy)] : false;
    },
    overlapsLocked(x, y, w = 1, h = 1) {
      const ix = Math.trunc(x);
      const iy = Math.trunc(y);
      if (!inBounds(ix, iy)) return false;
      const bw = Math.min(W - ix, Math.max(1, Math.trunc(w) || 1));
      const bh = Math.min(H - iy, Math.max(1, Math.trunc(h) || 1));
      for (let dx = 0; dx < bw; dx++) {
        for (let dy = 0; dy < bh; dy++) {
          if (locked[idx(ix + dx, iy + dy)]) return true;
        }
      }
      return false;
    },
    canPlace(x, y, w = 1, h = 1) {
      const ix = Math.trunc(x);
      const iy = Math.trunc(y);
      const bw = Math.trunc(w) || 0;
      const bh = Math.trunc(h) || 0;
      if (ix < 0 || iy < 0 || bw <= 0 || bh <= 0 || bw > W - ix || bh > H - iy) return false;
      for (let dx = 0; dx < bw; dx++) {
        for (let dy = 0; dy < bh; dy++) {
          const pos = idx(ix + dx, iy + dy);
          if (occupied[pos] || locked[pos]) return false;
        }
      }
      return true;
    },
    place(x, y, w = 1, h = 1) {
      if (!this.canPlace(x, y, w, h)) return false;
      const ix = Math.trunc(x);
      const iy = Math.trunc(y);
      const bw = Math.trunc(w);
      const bh = Math.trunc(h);
      for (let dx = 0; dx < bw; dx++) {
        for (let dy = 0; dy < bh; dy++) {
          occupied[idx(ix + dx, iy + dy)] = true;
        }
      }
      return true;
    },
    firstFit(w = 1, h = 1) {
      const bw = Math.trunc(w) || 0;
      const bh = Math.trunc(h) || 0;
      if (bw <= 0 || bh <= 0 || bw > W || bh > H) return null;
      for (let x = 0; x <= W - bw; x++) {
        for (let y = 0; y <= H - bh; y++) {
          if (this.canPlace(x, y, bw, bh)) return { x, y };
        }
      }
      return null;
    },
    freeCells() {
      let n = 0;
      for (let i = 0; i < size; i++) {
        if (!occupied[i] && !locked[i]) n++;
      }
      return n;
    },
    lockedCells() {
      let n = 0;
      for (let i = 0; i < size; i++) {
        if (locked[i]) n++;
      }
      return n;
    },
    clone() {
      return createGridPacker(W, H, occupied, locked);
    },
  };
}

export function simulateGridBatchFit(invOrGrid, footprints, opts = null) {
  const g =
    invOrGrid && Array.isArray(invOrGrid.occupied) && invOrGrid.width > 0
      ? invOrGrid
      : buildOccupancyFromInv(invOrGrid);
  if (!g) return { fitsAll: false, placed: [], failedIndex: 0, freeCellsAfter: 0 };
  const packer = createGridPacker(g.width, g.height, g.occupied);
  if (Array.isArray(opts?.lockedColumns)) packer.lockColumns(opts.lockedColumns);
  if (Array.isArray(opts?.lockedCells)) packer.applyLocks(opts.lockedCells);
  const placed = [];
  const list = Array.isArray(footprints) ? footprints : [];
  for (let i = 0; i < list.length; i++) {
    const fp = list[i];
    const w = Math.max(1, Math.trunc(Number(fp?.w ?? fp?.width) || 1));
    const h = Math.max(1, Math.trunc(Number(fp?.h ?? fp?.height) || 1));
    const slot = packer.firstFit(w, h);
    if (!slot) {
      return { fitsAll: false, placed, failedIndex: i, freeCellsAfter: packer.freeCells() };
    }
    packer.place(slot.x, slot.y, w, h);
    placed.push({ index: i, x: slot.x, y: slot.y, w, h });
  }
  return { fitsAll: true, placed, failedIndex: -1, freeCellsAfter: packer.freeCells() };
}

const NON_STACKABLE_CLASSES = new Set([
  'TowerAugmentation',
  'TowerAugment',
  'Map',
  'Waystone',
  'ItemisedSanctum',
  'AtlasCurrency',
  'Breachstone',
  'VaultKey',
  'Expedition2Logbooks',
  'ExpeditionLogbook',
  'Relic',
  'SanctumSpecialRelic',
  'UltimatumKey',
  'UncutSkillGem',
  'UncutSupportGem',
  'UncutReservationGem',
  'UncutSkillGemStackable',
  'UncutSupportGemStackable',
  'UncutReservationGemStackable',
  'Active Skill Gem',
  'Support Skill Gem',
  'Meta Skill Gem',
  'LifeFlask',
  'ManaFlask',
  'UtilityFlask',
  'IncursionArm',
  'IncursionLeg',
  'IncursionItem',
  'Incubator',
  'Talisman',
]);

const NON_STACKABLE_PATH_RX =
  /TowerAugment|Logbook|Relics\/|Sanctum\/.*(?:Barya|Key|Coin|Floor)|Ultimatum|Talismans\/|Flasks\/|VaultKey|PinnacleKey|CurrencyAfflictionFragment|CurrencyWildwoodFragment|CurrencyBreachFragment|OmenRecombination/i;
const UNCUT_GEM_PATH_RX = /Gems\/.*Uncut/i;
const WAYSTONE_PATH_RX = /\/Waystones?\/|\/Maps\/(?:Waystone|MapKeyTier)/i;
const STACKABLE_PATH_HINT_RX =
  /Currency|Splinter|Shard|Catalyst|DistilledEmotion|Omen|Essence|SoulCore|Rune|MapFragments\/CurrencyVaalFragment|AssassinCoins?|Brequel|Divination|Incubator/i;
const STACKABLE_NAME_HINT_RX =
  /\b(?:Orb|Shard|Splinter|Catalyst|Essence|Omen|Rune|Soul Core|Distilled|Liquid|Scroll|Bauble|Whetstone|Scrap|Etcher)\b/i;

function isExcludedNonStackable(item) {
  if (!item) return true;
  const maxExplicit = Number(item.maxStackSize ?? item.maxStack ?? 0);
  if (maxExplicit === 1) return true;

  const cls = String(item.itemClass || '').trim();
  if (cls && NON_STACKABLE_CLASSES.has(cls)) {
    if (maxExplicit <= 1) return true;
  }

  const rawPath = String(item.path ?? item.itemPath ?? item.metadata ?? '');
  const rawBase = String(item.baseName ?? item.base ?? '');
  if (NON_STACKABLE_PATH_RX.test(rawPath) || WAYSTONE_PATH_RX.test(rawPath)) {
    if (maxExplicit <= 1) return true;
  }
  if (
    /\b(?:Precursor Tablet|Waystone|Logbook|Djinn Barya|Inscribed Ultimatum|Breachstone|Simulacrum(?!\s+Splinter)|Sacred Bloom|Reliquary Key|Charm|Flask)\b/i.test(
      rawBase
    )
  ) {
    if (maxExplicit <= 1) return true;
  }

  if (UNCUT_GEM_PATH_RX.test(rawPath) || /\bUncut\s+(?:Skill|Support|Spirit|Reservation)\s+Gem\b/i.test(rawBase)) {
    if (maxExplicit <= 1) return true;
  }
  return false;
}

export function inferMaxStackSize(bagIt, incomingItem = null) {
  const bagMax = Number(bagIt?.maxStackSize ?? bagIt?.maxStack ?? 0);
  if (Number.isFinite(bagMax) && bagMax > 0) return bagMax;
  const incMax = Number(incomingItem?.maxStackSize ?? incomingItem?.maxStack ?? 0);
  if (Number.isFinite(incMax) && incMax > 0) return incMax;

  if ((bagIt && isExcludedNonStackable(bagIt)) || (incomingItem && isExcludedNonStackable(incomingItem))) {
    return 1;
  }

  const bagPath = String(bagIt?.path ?? bagIt?.itemPath ?? bagIt?.metadata ?? '');
  const bagBase = String(bagIt?.baseName ?? bagIt?.base ?? '');
  const incPath = String(incomingItem?.path ?? incomingItem?.itemPath ?? incomingItem?.metadata ?? '');
  const incBase = String(incomingItem?.baseName ?? incomingItem?.base ?? '');

  if (
    isGoldCoinItem({ metadata: bagPath, baseName: bagBase, itemClass: bagIt?.itemClass }) ||
    isGoldCoinItem({ metadata: incPath, baseName: incBase, itemClass: incomingItem?.itemClass })
  ) {
    return 10000;
  }

  const probe = `${bagPath} ${bagBase} ${bagIt?.itemClass || ''} ${incPath} ${incBase} ${incomingItem?.itemClass || ''}`;

  if (/CurrencyVerisiumMetal1\b/i.test(probe)) return 1000;
  if (/CurrencyVerisiumMetal/i.test(probe)) return 50;

  if (/Currency(?:Breach|Affliction|Ritual|Expedition)Shard\b|\bSplinter\b/i.test(probe)) {
    return 300;
  }

  if (/CurrencyIdentificationShard|\bScroll Fragment\b/i.test(probe)) {
    return 5;
  }

  if (
    !/Shard\b/i.test(probe) &&
    /CurrencyIdentification\b|CurrencyPortal\b|CurrencyUpgradeToMagic[23]?\b|CurrencyPassiveRefund\b|CurrencyAtlasPassiveRefund\b|\b(?:Scroll of Wisdom|Portal Scroll|Orb of Transmutation|Orb of Regret|Orb of Unmaking)\b/i.test(
      probe
    )
  ) {
    return 40;
  }

  if (
    !/Shard\b/i.test(probe) &&
    /CurrencyAddModToMagic[23]?\b|CurrencyConvertToNormal\b|\b(?:Orb of Augmentation|Orb of Scouring)\b/i.test(probe)
  ) {
    return 30;
  }

  if (/CurrencyJewel(?:lery)?Quality|\bCatalyst\b/i.test(probe)) {
    return 20;
  }

  if (
    (!/Shard\b/i.test(probe) &&
      /CurrencyDuplicate\b|CurrencyModValues\b|CurrencyUpgradeRandomly\b|CurrencyHinekorasLock\b|CurrencyRerollDefences\b|\b(?:Mirror of Kalandra|Divine Orb|Orb of Chance|Hinekora's Lock|Sacred Orb)\b/i.test(
        probe
      )) ||
    /IncubatorStackable|CurrencyIncursion|DistilledEmotion|\bDistilled\b|\b(?:Diluted\s+)?Liquid\s+(?:Ire|Guilt|Greed|Paranoia|Envy|Disgust|Despair|Fear|Suffering|Isolation)\b|\b(?:Architect's Orb|Crystallised Corruption|Ancient Infuser|Vaal Cultivation Orb)\b/i.test(
      probe
    ) ||
    /Essence|SoulCore|Soul\s+Core|\bRune\b|\bIdol\b|\bOmen\b|CurrencyOmen/i.test(probe) ||
    /Currency(?:UpgradeToMagic|UpgradeToRare|UpgradeRandomly|UpgradeMagicToRare|AddEquipmentSocket)Shard\b/i.test(probe)
  ) {
    return 10;
  }

  return 20;
}

function isItemLikelyStackable(item) {
  if (!item) return false;
  if (isExcludedNonStackable(item)) return false;

  const maxExplicit = Number(item.maxStackSize ?? item.maxStack ?? 0);
  if (maxExplicit > 1) return true;

  const stack = Number(item.stackSize ?? item.stack ?? 0);
  if (stack > 1) return true;

  const cls = String(item.itemClass || '').trim();
  if (cls && (CURRENCY_EQUIVALENT_CLASSES.has(cls) || /Stackable|Currency/i.test(cls))) return true;

  const rawPath = String(item.path ?? item.itemPath ?? item.metadata ?? '');
  const rawBase = String(item.baseName ?? item.base ?? '');
  if (isGoldCoinItem({ metadata: rawPath, baseName: rawBase, itemClass: cls })) return true;

  if (rawPath && (STACKABLE_PATH_HINT_RX.test(rawPath) || VALUABLE_METADATA_RX.test(rawPath))) {
    return true;
  }
  if (rawBase && STACKABLE_NAME_HINT_RX.test(rawBase)) {
    return true;
  }
  return false;
}

export function stacksIntoExistingBag(item, invOrItems = null) {
  if (!item) return false;
  if (isExcludedNonStackable(item)) return false;
  if (!isItemLikelyStackable(item)) return false;

  const base = String(item.baseName ?? item.base ?? '')
    .trim()
    .toLowerCase();
  const itemPath = String(item.path ?? item.itemPath ?? '')
    .trim()
    .toLowerCase();
  const incomingGold = isGoldCoinItem({ metadata: itemPath, baseName: base, itemClass: item.itemClass });
  if (!base && !itemPath) return false;

  const incomingStack = Math.max(1, Number(item.stackSize ?? item.stack ?? 1) || 1);

  let items;
  if (Array.isArray(invOrItems)) {
    items = invOrItems;
  } else if (invOrItems && Array.isArray(invOrItems.items)) {
    items = invOrItems.items;
  } else {
    const inv = readInventory(INV.MAIN);
    items = inv ? inv.items : [];
  }

  let totalRemainingCapacity = 0;
  for (let i = 0; i < items.length; i++) {
    const bagIt = items[i];
    if (!bagIt) continue;

    const curStack = Number(bagIt.stack ?? bagIt.stackSize ?? 0);
    if (!Number.isFinite(curStack) || curStack < 1) continue;
    if (isExcludedNonStackable(bagIt)) continue;

    const bagBase = String(bagIt.base ?? bagIt.baseName ?? '')
      .trim()
      .toLowerCase();
    const bagPath = String(bagIt.path ?? bagIt.itemPath ?? '')
      .trim()
      .toLowerCase();

    if (incomingGold) {
      if (isGoldCoinItem({ metadata: bagPath, baseName: bagBase, itemClass: bagIt.itemClass })) {
        const maxGold = inferMaxStackSize(bagIt, item);
        if (curStack < maxGold) {
          totalRemainingCapacity += maxGold - curStack;
          if (totalRemainingCapacity >= incomingStack) return true;
        }
      }
      continue;
    }

    const sameBase = Boolean(base && bagBase && bagBase === base);
    const samePath = Boolean(itemPath && bagPath && bagPath === itemPath);
    if (!sameBase && !samePath) continue;

    const maxStack = inferMaxStackSize(bagIt, item);
    if (maxStack > 1 && curStack < maxStack) {
      totalRemainingCapacity += maxStack - curStack;
      if (totalRemainingCapacity >= incomingStack) return true;
    }
  }

  return false;
}

export function canFit(gridW, gridH, invId = INV.MAIN, itemHint = null) {
  if (invId == null) invId = INV.MAIN;
  if (
    itemHint &&
    isGoldCoinItem({
      metadata: itemHint.path ?? itemHint.itemPath ?? itemHint.metadata,
      baseName: itemHint.baseName ?? itemHint.base,
      itemClass: itemHint.itemClass,
    })
  ) {
    return true;
  }
  const inv = readInventory(invId);
  if (!inv) return false;

  if (itemHint && stacksIntoExistingBag(itemHint, inv)) {
    return true;
  }

  const g = buildOccupancyFromInv(inv);
  return findFirstFreeInGrid(g, gridW, gridH) !== null;
}

export function findItems(invId, predicate) {
  const inv = readInventory(invId);
  return inv ? inv.items.filter(predicate) : [];
}

export function findByName(invId, substr) {
  const s = String(substr).toLowerCase();
  return findItems(
    invId,
    (it) =>
      (it.unique && it.unique.toLowerCase().includes(s)) ||
      (it.base && it.base.toLowerCase().includes(s)) ||
      (it.path && it.path.toLowerCase().includes(s))
  );
}

export function findByPath(invId, substr) {
  const s = String(substr).toLowerCase();
  return findItems(invId, (it) => Boolean(it.path && it.path.toLowerCase().includes(s)));
}

export function findByRarity(invId, minRarity) {
  return findItems(invId, (it) => (it.rarity || 0) >= minRarity);
}

export function getMods(addrOrItem) {
  const addr =
    addrOrItem && typeof addrOrItem === 'object'
      ? addrOrItem.addr != null
        ? addrOrItem.addr
        : addrOrItem.itemAddress
      : addrOrItem;
  const api = getPoe2Api();
  const numAddr = Number(addr);
  if (
    addr == null ||
    !api ||
    typeof api.getItemMods !== 'function' ||
    isLiveLoadingOrNotInGame(api) ||
    !isUserPtr(numAddr)
  ) {
    return { isValid: false };
  }
  try {
    return api.getItemMods(numAddr) || { isValid: false };
  } catch (_) {
    return { isValid: false };
  }
}

export function dumpInventory(invId) {
  const inv = readInventory(invId);
  if (!inv) return [];
  return inv.items.map((it) => ({
    name: it.unique || it.base,
    path: it.path,
    rarity: it.rarity,
    stack: it.stack,
    x: it.x,
    y: it.y,
    w: it.w,
    h: it.h,
    handle: it.handle,
  }));
}

export function moveByHandle(dir, tabId, handle) {
  return moveByHandleImpl(dir, tabId, handle, false);
}

function isDepositTabAllowed(numTab) {
  let tabs = getStashTabs(false);
  let matched = null;
  for (let i = 0; i < tabs.length; i++) {
    const t = tabs[i];
    if (t && Number(t.tabId) === numTab) {
      matched = t;
      break;
    }
  }
  if (!matched) {
    tabs = getStashTabs(true);
    for (let i = 0; i < tabs.length; i++) {
      const t = tabs[i];
      if (t && Number(t.tabId) === numTab) {
        matched = t;
        break;
      }
    }
  }
  if (matched && !isSafeDepositTab(matched, tabs).safe) return false;
  if (!matched && Array.isArray(tabs) && tabs.length > 0) return false;
  return true;
}

function moveByHandleImpl(dir, tabId, handle, depositTabChecked) {
  const api = getPoe2Api();
  if (!api || isLiveLoadingOrNotInGame(api)) return false;
  if (dir !== 'in' && dir !== 'out') return false;
  if (hasCursorItem()) return false;
  if (typeof tabId === 'string') tabId = tabIdByName(tabId);
  const numTab = tabId !== null && tabId !== undefined && tabId !== '' ? Number(tabId) : NaN;
  const numHandle = handle !== null && handle !== undefined && handle !== '' ? Number(handle) : NaN;
  if (
    !Number.isFinite(numTab) ||
    numTab < 0 ||
    !Number.isFinite(numHandle) ||
    numHandle <= 0 ||
    (typeof api.moveStashItem !== 'function' && typeof api.sendPacket !== 'function')
  ) {
    return false;
  }
  const toStash = dir === 'in';
  if (toStash && !depositTabChecked && !isDepositTabAllowed(numTab)) return false;
  try {
    let ok = false;
    if (typeof api.moveStashItem === 'function') {
      ok = Boolean(api.moveStashItem(toStash, numTab, numHandle));
    } else {
      const pkt = toStash
        ? buildStashQuickDepositPacket(numTab, numHandle, 0, 0)
        : buildCtrlClickMovePacket(numHandle, numTab, 0, 0);
      ok = Boolean(pkt && sendPacketSafe(api, pkt));
    }
    if (ok) {
      recordPacket(`moveStashItem(${toStash ? 'in' : 'out'},tab=${numTab})`, null);
      invalidateCursorCache();
    }
    return ok;
  } catch (_) {
    return false;
  }
}

export function moveToStash(gridX, gridY, tabId, opts = null) {
  const it = itemAtGrid(INV.MAIN, gridX, gridY);
  if (!it || it.handle == null) return false;
  if (!(opts && opts.ignoreLocks === true) && isItemInLockedCell(it)) return false;
  return moveByHandle('in', tabId, it.handle);
}

export function moveFromStash(tabInvId, gridX, gridY, tabId) {
  if (tabId == null) tabId = tabIdForInv(tabInvId);
  const it = itemAtGrid(tabInvId, gridX, gridY);
  if (!it || it.handle == null) return false;
  return moveByHandle('out', tabId, it.handle);
}

export function moveMatching(srcInvId, dir, tabId, predicate, maxBatch = 1, opts = {}) {
  if (hasCursorItem()) return 0;
  const minIntervalMs =
    opts && opts.minIntervalMs !== undefined && Number.isFinite(Number(opts.minIntervalMs))
      ? Math.max(0, Number(opts.minIntervalMs))
      : DEFAULT_MOVE_PACING_MS;
  const now = opts && Number.isFinite(Number(opts.now)) ? Number(opts.now) : Date.now();
  if (minIntervalMs > 0 && _lastMoveMatchingAt > 0 && now - _lastMoveMatchingAt < minIntervalMs) {
    return 0;
  }

  if (typeof tabId === 'string') tabId = tabIdByName(tabId);
  if (tabId == null) return 0;
  const inv = readInventory(srcInvId);
  if (!inv) return 0;

  const ignoreLocks = Boolean(opts && opts.ignoreLocks === true);
  const checkLocks = srcInvId === INV.MAIN && !ignoreLocks;
  const cap = Math.max(1, Math.min(MAX_SYNC_MOVE_BATCH, Math.trunc(Number(maxBatch) || 1)));
  let tabChecked = false;
  if (dir === 'in') {
    const numTab = Number(tabId);
    if (!Number.isFinite(numTab) || numTab < 0 || !isDepositTabAllowed(numTab)) return 0;
    tabChecked = true;
  }

  let moved = 0;
  for (let i = 0; i < inv.items.length && moved < cap; i++) {
    const it = inv.items[i];
    if (!it || it.handle == null) continue;
    if (checkLocks && isItemInLockedCell(it)) continue;
    if (predicate && !predicate(it)) continue;
    if (moveByHandleImpl(dir, tabId, it.handle, tabChecked)) {
      moved++;
    }
  }
  if (moved > 0) {
    _lastMoveMatchingAt = now;
  }
  return moved;
}

export function ctrlClickMovePacket(ctxHandle, clickpt, actionByte) {
  return buildCtrlClickMovePacket(ctxHandle, clickpt, actionByte);
}

export function ctrlClickMoveItem(invId, slotHandle, a3) {
  const api = getPoe2Api();
  if (!api || isLiveLoadingOrNotInGame(api)) return false;
  if (hasCursorItem()) return false;
  const numInv = Number(invId);
  const numSlot = Number(slotHandle);
  if (
    typeof api.ctrlClickItem !== 'function' ||
    !Number.isInteger(numInv) ||
    numInv <= 0 ||
    !Number.isFinite(numSlot) ||
    numSlot <= 0
  ) {
    return false;
  }
  try {
    let hasCtx = false;
    if (typeof api.getCapturedContexts === 'function') {
      const ctxMap = api.getCapturedContexts();
      const keyStr = String(numInv);
      hasCtx = Boolean(
        ctxMap &&
        ((Object.prototype.hasOwnProperty.call(ctxMap, keyStr) && ctxMap[keyStr]) ||
          (Object.prototype.hasOwnProperty.call(ctxMap, numInv) && ctxMap[numInv]))
      );
    }
    if (!hasCtx && typeof api.discoverInventoryContexts === 'function') {
      api.discoverInventoryContexts();
    }
    const ok = Boolean(
      a3 !== undefined && Number.isFinite(Number(a3))
        ? api.ctrlClickItem(numInv, numSlot, Number(a3))
        : api.ctrlClickItem(numInv, numSlot)
    );
    if (ok) {
      recordPacket(`ctrlClickItem(inv=${numInv},slot=${numSlot})`, null);
      invalidateCursorCache();
    }
    return ok;
  } catch (_) {
    return false;
  }
}

export function ctrlClickMove(invIdOrCtx, slotHandleOrClickpt, a3OrAction) {
  const api = getPoe2Api();
  if (!api || isLiveLoadingOrNotInGame(api)) return false;
  if (typeof api.ctrlClickItem === 'function') {
    return ctrlClickMoveItem(invIdOrCtx, slotHandleOrClickpt, a3OrAction);
  }
  if (!PACKET_CAPS.LEGACY_RAW_CTRLCLICK_ENABLED) return false;
  if (hasCursorItem()) return false;
  const ok = sendPacketSafe(api, ctrlClickMovePacket(invIdOrCtx, slotHandleOrClickpt, a3OrAction));
  if (ok) invalidateCursorCache();
  return ok;
}

export function switchStashTab(tabId) {
  const api = getPoe2Api();
  if (!api || isLiveLoadingOrNotInGame(api)) return false;
  if (typeof tabId === 'string') tabId = tabIdByName(tabId);
  const numTab = Number(tabId);
  if (tabId == null || !Number.isInteger(numTab) || numTab < 0 || numTab > 0xffff) return false;
  if (typeof api.requestStashTab === 'function') {
    try {
      if (api.requestStashTab(numTab)) {
        recordPacket(`requestStashTab(tab=${numTab})`, null);
        return true;
      }
    } catch (_) {}
  }
  const pkt = buildStashTabPacket(numTab);
  return sendPacketSafe(api, pkt);
}

let _tabsCache = null;
let _tabsCacheTime = 0;

export function invalidateStashTabsCache() {
  _tabsCache = null;
  _tabsCacheTime = 0;
}

POE2Cache.onAreaChange(() => {
  invalidateStashTabsCache();
  invalidateInventoryCache();
});

onSessionReset(() => {
  invalidateStashTabsCache();
  invalidateInventoryCache();
});

export function getStashTabs(force) {
  const api = getPoe2Api();
  if (!api || isLiveLoadingOrNotInGame(api)) return [];
  const now = Date.now();
  if (!force && _tabsCache && now - _tabsCacheTime < 800) {
    return _tabsCache.slice();
  }
  try {
    const raw = typeof api.getStashTabs === 'function' ? api.getStashTabs() : null;
    _tabsCache = Array.isArray(raw) ? raw.filter(Boolean) : [];
  } catch (_) {
    _tabsCache = [];
  }
  _tabsCacheTime = now;
  return _tabsCache.slice();
}

export function tabIdsByName(name) {
  const want = String(name || '').toLowerCase();
  if (!want) return [];
  const tabs = getStashTabs();
  const out = [];
  for (let i = 0; i < tabs.length; i++) {
    const t = tabs[i];
    if (t && String(t.name || '').toLowerCase() === want) {
      out.push({ ...t });
    }
  }
  return out;
}

export const POE2_PLAYER_INVENTORY_COUNT = 134;
const UNSAFE_DEPOSIT_TAB_TYPE_CODES = new Set([2, 16]);
const SUB_STASH_TAB_TYPE_CODES = new Set([4, 5]);

export function isSubStashContainerTab(tab) {
  if (!tab || typeof tab !== 'object') return false;
  if (typeof tab.type === 'number' && SUB_STASH_TAB_TYPE_CODES.has(tab.type)) return true;
  const s =
    `${typeof tab.type === 'string' ? tab.type : ''} ${tab.typeName || ''} ${tab.stashType || ''}`.toLowerCase();
  return s.includes('uniquestash') || s.includes('mapstash');
}
const UNSAFE_DEPOSIT_TYPE_RX =
  /guild|public|merchant|market|trade|shop|remove[\s_-]*only|readonly|read[\s_-]*only|folder/i;
const REMOVE_ONLY_NAME_RX = /\(\s*remove[\s_-]*only\s*\)/i;

export function isSafeDepositTab(tab, allTabs = null, opts = null) {
  if (!tab || typeof tab !== 'object') return { safe: false, reason: 'missing_tab' };
  const numId = Number(tab.tabId);
  if (!Number.isFinite(numId) || numId < 0) return { safe: false, reason: 'invalid_tab_id' };

  if (tab.isRemoveOnly === true || tab.removeOnly === true || REMOVE_ONLY_NAME_RX.test(String(tab.name || ''))) {
    return { safe: false, reason: 'remove_only_tab' };
  }
  if (tab.isReadOnly === true || tab.readOnly === true) {
    return { safe: false, reason: 'read_only_tab' };
  }
  const numType = typeof tab.type === 'number' && Number.isFinite(tab.type) ? tab.type : NaN;
  if (numType === 2) {
    return { safe: false, reason: 'merchant_tab' };
  }
  if (tab.isFolder === true || tab.folder === true || UNSAFE_DEPOSIT_TAB_TYPE_CODES.has(numType)) {
    return { safe: false, reason: 'folder_tab' };
  }
  if (tab.isGuild === true || tab.guild === true || tab.isGuildStash === true) {
    return { safe: false, reason: 'guild_tab' };
  }
  if (tab.isPublic === true || tab.public === true) {
    return { safe: false, reason: 'public_tab' };
  }
  if (tab.isMerchant === true || tab.merchant === true || tab.isTradeTab === true) {
    return { safe: false, reason: 'merchant_tab' };
  }
  const typeProbe =
    `${typeof tab.type === 'string' ? tab.type : ''} ${tab.typeName || ''} ${tab.stashType || ''} ${tab.flags || ''}`.trim();
  if (typeProbe && UNSAFE_DEPOSIT_TYPE_RX.test(typeProbe)) {
    return { safe: false, reason: `unsafe_tab_type:${typeProbe.slice(0, 32)}` };
  }
  if (opts?.rejectDuplicateName === true && Array.isArray(allTabs) && tab.name) {
    const want = String(tab.name).trim().toLowerCase();
    let dupCount = 0;
    for (let i = 0; i < allTabs.length; i++) {
      const other = allTabs[i];
      if (
        other &&
        String(other.name || '')
          .trim()
          .toLowerCase() === want
      ) {
        dupCount++;
        if (dupCount > 1) return { safe: false, reason: 'duplicate_tab_name' };
      }
    }
  }
  return { safe: true, reason: '' };
}

export function tabIdByName(name, opts = {}) {
  const rawName = String(name || '');
  const want = rawName.toLowerCase();
  if (!want) return null;
  const tabs = getStashTabs();
  const matches = [];
  for (let i = 0; i < tabs.length; i++) {
    const t = tabs[i];
    if (!t || String(t.name || '').toLowerCase() !== want) continue;
    if (opts && opts.type !== undefined && t.type !== opts.type) continue;
    if (opts && opts.loadedOnly === true && !t.loaded) continue;
    if (opts && opts.safeDepositOnly === true && !isSafeDepositTab(t, tabs).safe) continue;
    matches.push(t);
  }
  if (matches.length === 0) return null;
  if (opts && opts.safeDepositOnly === true && matches.length > 1 && opts.matchIndex == null) {
    return null;
  }
  if (opts && Number.isInteger(opts.matchIndex) && opts.matchIndex >= 0) {
    return matches[opts.matchIndex] ? matches[opts.matchIndex].tabId : null;
  }
  const exactLoaded = matches.find((t) => String(t.name || '') === rawName && t.loaded);
  if (exactLoaded) return exactLoaded.tabId;
  const exact = matches.find((t) => String(t.name || '') === rawName);
  if (exact) return exact.tabId;
  const loaded = matches.find((t) => t.loaded);
  return loaded ? loaded.tabId : matches[0].tabId;
}

export function tabIdForInv(invId) {
  const t = getStashTabs().find((x) => x && x.invId === invId);
  return t ? t.tabId : null;
}

export function findStashTabs(opts = {}) {
  const api = getPoe2Api();
  if (!api || isLiveLoadingOrNotInGame(api)) return [];
  const nonEmptyOnly = Boolean(opts && opts.nonEmptyOnly === true);
  const byInv = Object.create(null);
  const named = getStashTabs();
  for (let i = 0; i < named.length; i++) {
    if (named[i]?.invId != null) byInv[named[i].invId] = named[i];
  }
  let all;
  try {
    all = typeof api.getAllInventories === 'function' ? api.getAllInventories() || [] : [];
  } catch (_) {
    all = [];
  }
  const tabs = [];
  for (let i = 0; i < all.length; i++) {
    const inv = all[i];
    if (!inv || inv.inventoryId == null || inv.isValid === false) continue;
    const meta = byInv[inv.inventoryId];
    const isStashLike = meta != null || inv.inventoryId > POE2_PLAYER_INVENTORY_COUNT;
    if (!isStashLike) continue;
    const count = Array.isArray(inv.items) ? inv.items.length : 0;
    if (nonEmptyOnly && count === 0) continue;
    tabs.push({
      invId: inv.inventoryId,
      count,
      tabId: meta ? meta.tabId : null,
      name: meta ? meta.name : null,
      type: meta ? (meta.type ?? null) : null,
      loaded: meta ? Boolean(meta.loaded) : true,
      isVisible: meta ? Boolean(meta.isVisible) : false,
    });
  }
  return tabs;
}

export function requestStashTab(tabId) {
  const api = getPoe2Api();
  if (!api || isLiveLoadingOrNotInGame(api)) return false;
  if (typeof tabId === 'string') tabId = tabIdByName(tabId);
  const numTab = Number(tabId);
  if (tabId == null || !Number.isInteger(numTab) || numTab < 0) return false;
  if (typeof api.requestStashTab === 'function') {
    try {
      if (api.requestStashTab(numTab)) return true;
    } catch (_) {}
  }
  const pkt = buildStashTabPacket(numTab);
  return Boolean(pkt && sendPacketSafe(api, pkt));
}

export function unloadedTabs() {
  return getStashTabs(true)
    .filter((t) => t && !t.loaded && t.isFolder !== true && t.folder !== true && t.type !== 16)
    .map((t) => ({ tabId: t.tabId, name: t.name, type: t.type ?? null }));
}
