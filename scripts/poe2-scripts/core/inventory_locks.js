import { createSafeStore } from './safe_store.js';
import { PALETTE, colorToU32, withAlphaU32, rawDrawText, escImGui, safeInvisibleButton } from './imgui_theme.js';

export const INV_COLS = 12;
export const INV_ROWS = 5;
const MAX_ITEM_GRID_W = 4;
const MAX_ITEM_GRID_H = 5;

const INV_CELL_COUNT = INV_COLS * INV_ROWS;
const MOUSE_BTN_LEFT = 0;
const MOUSE_BTN_RIGHT = 1;
const MAX_REGEX_PATTERN_LEN = 256;
const MAX_HAYSTACK_LEN = 4096;

const RARITY_BY_NAME = Object.freeze({
  normal: 0,
  magic: 1,
  rare: 2,
  unique: 3,
});

const RARITY_NAME_BY_ID = Object.freeze(['normal', 'magic', 'rare', 'unique']);

const _gridMinPool = new Array(INV_CELL_COUNT);
const _gridMaxPool = new Array(INV_CELL_COUNT);
const _gridTxtPool = new Array(INV_CELL_COUNT);
for (let i = 0; i < INV_CELL_COUNT; i++) {
  _gridMinPool[i] = { x: 0, y: 0 };
  _gridMaxPool[i] = { x: 0, y: 0 };
  _gridTxtPool[i] = { x: 0, y: 0 };
}

function makeEmptyLockGrid() {
  const grid = [];
  for (let y = 0; y < INV_ROWS; y++) {
    grid.push(new Array(INV_COLS).fill(false));
  }
  return grid;
}

const DEFAULT_SAVED_FILTERS = [
  { id: 'currency', name: 'Currency & Orbs', folder: 'Loot', query: 'currency|orb|shard|mirror|divine|exalt|chaos' },
  {
    id: 'liquids_bones',
    name: 'Liquids, Bones & Fates',
    folder: 'Loot',
    query: 'liquid|jawbone|collarbone|cranium|vertebrae|fate|vault.*key',
  },
  { id: 'waystones', name: 'Waystones (Maps)', folder: 'Mapping', query: 'waystone|mapkey' },
  { id: 'tablets', name: 'Precursor Tablets', folder: 'Mapping', query: 'tablet|precursor' },
  {
    id: 'omens_runes',
    name: 'Omens, Runes & Augments',
    folder: 'Crafting',
    query: 'omen|rune|soulcore|idol|abyssal|congealed mist|augment|essence',
  },
  { id: 'uniques', name: 'Unique Items', folder: 'Gear', query: 'rarity:unique' },
];

const _store = createSafeStore({
  path: '../../data/inventory_locks.json',
  debounceMs: 300,
  defaults: {
    version: 1,
    lockedCells: makeEmptyLockGrid(),
    savedFilters: DEFAULT_SAVED_FILTERS,
    invertSelection: false,
    stashMoveDelayMs: null,
  },
});

let _state = null;
let _lockRevision = 0;

function normalizeStashMoveDelay(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  return Math.max(40, Math.min(1000, Math.round(n)));
}

function ensureLoaded() {
  if (_state) return _state;
  const loaded = _store.load();
  const grid = makeEmptyLockGrid();
  if (Array.isArray(loaded?.lockedCells)) {
    for (let y = 0; y < INV_ROWS; y++) {
      const row = loaded.lockedCells[y];
      if (!Array.isArray(row)) continue;
      for (let x = 0; x < INV_COLS; x++) {
        grid[y][x] = Boolean(row[x]);
      }
    }
  }
  const filters =
    Array.isArray(loaded?.savedFilters) && loaded.savedFilters.length > 0
      ? loaded.savedFilters.map((f, idx) => ({
          id: String(f?.id || `filter_${idx}`),
          name: String(f?.name || `Preset ${idx + 1}`),
          folder: String(f?.folder || 'General'),
          query: String(f?.query || ''),
        }))
      : DEFAULT_SAVED_FILTERS.map((f) => ({ ...f }));

  _state = {
    version: 1,
    lockedCells: grid,
    savedFilters: filters,
    invertSelection: Boolean(loaded?.invertSelection),
    stashMoveDelayMs: normalizeStashMoveDelay(loaded?.stashMoveDelayMs),
  };
  return _state;
}

export function resetInventoryLocksForTest() {
  _state = {
    version: 1,
    lockedCells: makeEmptyLockGrid(),
    savedFilters: DEFAULT_SAVED_FILTERS.map((f) => ({ ...f })),
    invertSelection: false,
    stashMoveDelayMs: null,
  };
  _lockRevision = 0;
}

export function getSharedStashMoveDelayMs(fallback = 180) {
  const st = ensureLoaded();
  if (typeof st.stashMoveDelayMs === 'number' && Number.isFinite(st.stashMoveDelayMs)) {
    return st.stashMoveDelayMs;
  }
  const fb = Number(fallback);
  return Number.isFinite(fb) ? Math.max(40, Math.min(1000, Math.round(fb))) : 180;
}

export function setSharedStashMoveDelayMs(ms) {
  const st = ensureLoaded();
  const clamped = normalizeStashMoveDelay(ms);
  if (clamped === null) return st.stashMoveDelayMs;
  if (st.stashMoveDelayMs !== clamped) {
    st.stashMoveDelayMs = clamped;
    _lockRevision++;
    _store.setData(st);
  }
  return clamped;
}

export function getLockedCellsRevision() {
  return _lockRevision;
}

export function getLockedCellsSnapshot() {
  const st = ensureLoaded();
  const copy = new Array(INV_ROWS);
  for (let y = 0; y < INV_ROWS; y++) {
    copy[y] = st.lockedCells[y].slice();
  }
  return copy;
}

export function isCellLocked(x, y) {
  const st = ensureLoaded();
  const xi = Math.floor(Number(x));
  const yi = Math.floor(Number(y));
  if (!Number.isFinite(xi) || !Number.isFinite(yi) || xi < 0 || yi < 0 || xi >= INV_COLS || yi >= INV_ROWS) {
    return false;
  }
  return Boolean(st.lockedCells[yi][xi]);
}

function resolveDim(primary, fallbackA, fallbackB, fallbackC, maxVal) {
  const cap = Math.max(1, Math.trunc(Number(maxVal) || 1));
  const c0 = Math.trunc(Number(primary));
  if (Number.isFinite(c0) && c0 >= 1 && c0 <= cap) return c0;
  const c1 = Math.trunc(Number(fallbackA));
  if (Number.isFinite(c1) && c1 >= 1 && c1 <= cap) return c1;
  const c2 = Math.trunc(Number(fallbackB));
  if (Number.isFinite(c2) && c2 >= 1 && c2 <= cap) return c2;
  const c3 = Math.trunc(Number(fallbackC));
  if (Number.isFinite(c3) && c3 >= 1 && c3 <= cap) return c3;
  return 1;
}

const BACKPACK_INV_ID = 1;

function isBackpackTagged(item) {
  const tag = item._invId ?? item.inventoryId ?? item.invId;
  if (tag === undefined || tag === null || tag === '') return true;
  const n = Number(tag);
  return !Number.isFinite(n) || n === BACKPACK_INV_ID;
}

export function isItemInLockedCell(item) {
  if (!item) return false;
  if (!isBackpackTagged(item)) return false;
  const rawX = item.slotX !== undefined && item.slotX !== null ? item.slotX : item.x;
  const rawY = item.slotY !== undefined && item.slotY !== null ? item.slotY : item.y;
  if (rawX === undefined || rawX === null || rawX === '' || rawY === undefined || rawY === null || rawY === '') {
    return false;
  }
  const numX = Number(rawX);
  const numY = Number(rawY);
  if (!Number.isFinite(numX) || !Number.isFinite(numY)) return false;
  const sx = Math.floor(numX);
  const sy = Math.floor(numY);
  if (sx < 0 || sy < 0 || sx >= INV_COLS || sy >= INV_ROWS) return false;

  const w = resolveDim(item.baseGridWidth, item.width, item.w, item.sizeX, MAX_ITEM_GRID_W);
  const h = resolveDim(item.baseGridHeight, item.height, item.h, item.sizeY, MAX_ITEM_GRID_H);
  const grid = ensureLoaded().lockedCells;
  const xEnd = Math.min(INV_COLS, sx + w);
  const yEnd = Math.min(INV_ROWS, sy + h);
  for (let y = sy; y < yEnd; y++) {
    const row = grid[y];
    for (let x = sx; x < xEnd; x++) {
      if (row[x]) return true;
    }
  }
  return false;
}

function persistState(st) {
  _store.setData(st);
}

export function setCellLocked(x, y, locked) {
  const st = ensureLoaded();
  const xi = Math.floor(Number(x));
  const yi = Math.floor(Number(y));
  if (!Number.isFinite(xi) || !Number.isFinite(yi) || xi < 0 || yi < 0 || xi >= INV_COLS || yi >= INV_ROWS) {
    return false;
  }
  const next = Boolean(locked);
  if (st.lockedCells[yi][xi] === next) return false;
  st.lockedCells[yi][xi] = next;
  _lockRevision++;
  persistState(st);
  return true;
}

export function toggleCellLocked(x, y) {
  return setCellLocked(x, y, !isCellLocked(x, y));
}

export function lockColumn(colX, locked = true) {
  const st = ensureLoaded();
  const xi = Math.floor(Number(colX));
  if (!Number.isFinite(xi) || xi < 0 || xi >= INV_COLS) return;
  const next = Boolean(locked);
  let changed = false;
  for (let y = 0; y < INV_ROWS; y++) {
    if (st.lockedCells[y][xi] !== next) {
      st.lockedCells[y][xi] = next;
      changed = true;
    }
  }
  if (changed) {
    _lockRevision++;
    persistState(st);
  }
}

export function clearAllLockedCells() {
  const st = ensureLoaded();
  st.lockedCells = makeEmptyLockGrid();
  _lockRevision++;
  persistState(st);
}

export function getLockedCellCount() {
  const grid = ensureLoaded().lockedCells;
  let n = 0;
  for (let y = 0; y < INV_ROWS; y++) {
    const row = grid[y];
    for (let x = 0; x < INV_COLS; x++) {
      if (row[x]) n++;
    }
  }
  return n;
}

export function getInvertSelection() {
  return Boolean(ensureLoaded().invertSelection);
}

export function setInvertSelection(invert) {
  const st = ensureLoaded();
  const next = Boolean(invert);
  if (st.invertSelection !== next) {
    st.invertSelection = next;
    persistState(st);
  }
  return st.invertSelection;
}

export function getSavedFilters() {
  return ensureLoaded().savedFilters.map((f) => ({ ...f }));
}

export function upsertSavedFilter({ id, name, folder = 'General', query = '' }) {
  const st = ensureLoaded();
  const cleanName = String(name || '').trim();
  if (!cleanName) return null;
  const fid = String(id || cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '_'));
  const idx = st.savedFilters.findIndex((f) => f.id === fid);
  const entry = {
    id: fid,
    name: cleanName,
    folder: String(folder || 'General').trim() || 'General',
    query: String(query || '').trim(),
  };
  if (idx >= 0) st.savedFilters[idx] = entry;
  else st.savedFilters.push(entry);
  persistState(st);
  return { ...entry };
}

export function deleteSavedFilter(id) {
  const st = ensureLoaded();
  const before = st.savedFilters.length;
  st.savedFilters = st.savedFilters.filter((f) => f.id !== id);
  if (st.savedFilters.length !== before) {
    persistState(st);
    return true;
  }
  return false;
}

const _compiledQueryCache = new Map();

function evalNumericOp(actual, op, target) {
  if (!Number.isFinite(actual) || !Number.isFinite(target)) return false;
  if (op === '>=') return actual >= target;
  if (op === '>') return actual > target;
  if (op === '<=') return actual <= target;
  if (op === '<') return actual < target;
  return actual === target;
}

function extractItemRarity(item) {
  if (!item || typeof item !== 'object') return -1;
  if (typeof item.rarity === 'number' && Number.isFinite(item.rarity)) return item.rarity;
  if (typeof item.rarity === 'string') {
    const key = item.rarity.trim().toLowerCase();
    if (Object.prototype.hasOwnProperty.call(RARITY_BY_NAME, key)) {
      return RARITY_BY_NAME[key];
    }
    const n = Number(key);
    if (Number.isFinite(n)) return n;
  }
  if (item.mods && typeof item.mods === 'object' && !Array.isArray(item.mods)) {
    return extractItemRarity(item.mods);
  }
  return -1;
}

function extractItemLevel(item) {
  const raw = item.itemLevel ?? item.ilvl ?? item.generationLevel ?? item.mods?.generationLevel;
  if (raw === undefined || raw === null || raw === '') return 0;
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
}

function extractWaystoneTier(item) {
  const direct = item.tier ?? item.waystoneTier ?? item.mapTier;
  if (direct !== undefined && direct !== null && direct !== '' && Number.isFinite(Number(direct))) {
    return Number(direct);
  }
  const text = `${item.fullName || ''} ${item.displayName || ''} ${item.name || ''} ${item.baseName || ''} ${item.base || ''} ${item.itemPath || ''} ${item.metadataPath || ''} ${item.path || ''}`;
  const explicit = text.match(/\b(?:mapkeytier|maptier|waystonetier|waystone_?)(\d+)\b/i);
  if (explicit) return parseInt(explicit[1], 10) || 0;
  if (/unidentified\s*\(\s*tier\s*\d+\s*\)/i.test(text)) return 0;
  if (!/waystone|mapkey|\/maps\//i.test(text)) return 0;
  const m = text.match(/(?:\(|\b)tier\s*[:#]?\s*(\d+)\)?/i);
  if (m) return parseInt(m[1], 10) || 0;
  return 0;
}

function extractItemNumericField(item, keys) {
  if (!item || typeof item !== 'object') return 0;
  const modsObj = item.mods && typeof item.mods === 'object' && !Array.isArray(item.mods) ? item.mods : null;
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    const v = item[k] !== undefined && item[k] !== null && item[k] !== '' ? item[k] : modsObj?.[k];
    if (v !== undefined && v !== null && v !== '') {
      const n = Number(v);
      if (Number.isFinite(n)) return n;
    }
  }
  return 0;
}

function extractItemStackSize(item) {
  return Math.max(1, extractItemNumericField(item, ['stackSize', 'stack']) || 1);
}

function extractItemQuality(item) {
  return Math.max(0, extractItemNumericField(item, ['quality', 'itemQuality']));
}

function extractItemUnidTier(item) {
  return Math.max(0, extractItemNumericField(item, ['unidentifiedTier', 'worldItemUnidentifiedTier', 'unidTier']));
}

function isUnsafeRegexPattern(pattern) {
  if (pattern.length > MAX_REGEX_PATTERN_LEN) return true;
  const repMatches = pattern.match(/\{(\d+)(?:,(\d*))?\}/g);
  if (repMatches) {
    for (let i = 0; i < repMatches.length; i++) {
      const m = repMatches[i].match(/\{(\d+)(?:,(\d*))?\}/);
      if (m) {
        const lo = parseInt(m[1], 10);
        const hi = m[2] ? parseInt(m[2], 10) : lo;
        if (lo > 64 || hi > 64) return true;
      }
    }
  }

  const groupStack = [];
  let inCharClass = false;
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === '\\') {
      i++;
      continue;
    }
    if (inCharClass) {
      if (ch === ']') inCharClass = false;
      continue;
    }
    if (ch === '[') {
      inCharClass = true;
      continue;
    }
    if (ch === '(') {
      groupStack.push({ hasQuant: false, hasAlt: false });
      continue;
    }
    if (ch === '|') {
      if (groupStack.length > 0) groupStack[groupStack.length - 1].hasAlt = true;
      continue;
    }
    if (ch === ')') {
      const grp = groupStack.pop();
      const next = pattern[i + 1];
      const quantified = next === '+' || next === '*' || next === '{';
      if (grp) {
        if (quantified && (grp.hasQuant || grp.hasAlt)) return true;
        if (groupStack.length > 0 && (grp.hasQuant || quantified)) {
          groupStack[groupStack.length - 1].hasQuant = true;
        }
      }
      continue;
    }
    if (ch === '+' || ch === '*' || ch === '{') {
      if (groupStack.length > 0) groupStack[groupStack.length - 1].hasQuant = true;
    }
  }
  return false;
}

function compileSafeRegex(pattern) {
  const pat = String(pattern || '');
  const lit = pat.toLowerCase();
  const literalMatcher = { test: (s) => String(s).toLowerCase().includes(lit) };
  if (!pat || isUnsafeRegexPattern(pat)) {
    return literalMatcher;
  }
  try {
    const re = new RegExp(pat, 'i');
    return {
      test: (s) => {
        const str = String(s);
        return re.test(str.length > MAX_HAYSTACK_LEN ? str.slice(0, MAX_HAYSTACK_LEN) : str);
      },
    };
  } catch (_) {
    return literalMatcher;
  }
}

function appendModEntryText(out, entry) {
  if (!entry) return;
  let str = '';
  if (typeof entry === 'string') {
    str = entry.trim();
  } else if (typeof entry === 'object') {
    const parts = [];
    if (entry.text) parts.push(String(entry.text));
    if (entry.displayName) parts.push(String(entry.displayName));
    if (entry.name) parts.push(String(entry.name));
    if (entry.description) parts.push(String(entry.description));
    str = parts.join(' ').trim();
  }
  if (!str) return;
  out.push(str);
  if (/[a-z][A-Z]/.test(str)) {
    const spaced = str.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Za-z])(\d)/g, '$1 $2');
    out.push(spaced);
  }
}

function appendModField(out, val) {
  if (!val) return;
  if (Array.isArray(val)) {
    for (let i = 0; i < val.length; i++) appendModEntryText(out, val[i]);
    return;
  }
  if (typeof val === 'object') {
    const subArrays = [val.explicitMods, val.fracturedMods, val.implicitMods, val.enchantMods, val.hellscapeMods];
    let hadSub = false;
    for (let s = 0; s < subArrays.length; s++) {
      const arr = subArrays[s];
      if (Array.isArray(arr)) {
        hadSub = true;
        for (let i = 0; i < arr.length; i++) appendModEntryText(out, arr[i]);
      }
    }
    if (!hadSub) appendModEntryText(out, val);
    return;
  }
  appendModEntryText(out, val);
}

function extractItemModsText(item) {
  if (!item || typeof item !== 'object') return '';
  const out = [];
  const fields = [
    item.mods,
    item.modNames,
    item.modTexts,
    item.explicitMods,
    item.fracturedMods,
    item.implicitMods,
    item.enchantMods,
    item.hellscapeMods,
    item.stats,
    item.tooltip,
    item.description,
  ];
  for (let f = 0; f < fields.length; f++) {
    appendModField(out, fields[f]);
  }
  return out.join(' ');
}

function buildItemStashHaystack(item, itemTier, itemLevel, itemRarity) {
  const modsText = extractItemModsText(item);
  const idParts = `${item.uniqueName || ''} ${item.unique || ''} ${item.fullName || ''} ${item.displayName || ''} ${item.name || ''} ${item.baseName || ''} ${item.base || ''} ${item.itemPath || ''} ${item.metadataPath || ''} ${item.path || ''} ${item.metadata || ''} ${item.itemClass || ''}`;
  const baseHay = modsText ? `${idParts} ${modsText}` : idParts;

  const extras = [];
  if (itemTier > 0) extras.push(`waystone tier: ${itemTier} tier: ${itemTier}`);
  if (Number.isFinite(itemLevel) && itemLevel > 0) extras.push(`item level: ${itemLevel}`);
  if (itemRarity >= 0 && itemRarity < RARITY_NAME_BY_ID.length) {
    extras.push(`item rarity: ${RARITY_NAME_BY_ID[itemRarity]}`);
  }

  const modsObj = item.mods && typeof item.mods === 'object' && !Array.isArray(item.mods) ? item.mods : null;
  const isCorrupted =
    item.corrupted === true ||
    item.isCorrupted === true ||
    item.twiceCorrupted === true ||
    modsObj?.corrupted === true ||
    modsObj?.twiceCorrupted === true;
  const isIdentified =
    item.identified !== undefined
      ? item.identified
      : item.isIdentified !== undefined
        ? item.isIdentified
        : modsObj?.identified;
  const isSplit = item.split === true || modsObj?.split === true;
  const isDuplicated = item.duplicated === true || modsObj?.duplicated === true;
  const isFractured =
    item.fractured === true ||
    modsObj?.fractured === true ||
    (Array.isArray(item.fracturedMods) && item.fracturedMods.length > 0) ||
    (Array.isArray(modsObj?.fracturedMods) && modsObj.fracturedMods.length > 0);

  const quality = extractItemQuality(item);
  const unidTier = extractItemUnidTier(item);
  const itemQuant = extractItemNumericField(item, ['itemQuantity', 'quantity']);
  const packSize = extractItemNumericField(item, ['packSize', 'monsterPackSize']);
  const wsDrop = extractItemNumericField(item, ['waystoneDropChance', 'waystoneChance']);

  if (quality > 0) extras.push(`quality: +${quality}%`);
  if (unidTier > 0) extras.push(`unidentified (tier ${unidTier}) unid tier: ${unidTier}`);
  if (itemQuant > 0) extras.push(`item quantity: +${itemQuant}%`);
  if (packSize > 0) extras.push(`monster pack size: +${packSize}%`);
  if (wsDrop > 0) extras.push(`waystone drop chance: +${wsDrop}%`);
  if (isCorrupted) extras.push('corrupted');
  if (isIdentified === false) extras.push('unidentified');
  if (isSplit) extras.push('split');
  if (isDuplicated) extras.push('mirrored duplicated');
  if (isFractured) extras.push('fractured');

  return extras.length > 0 ? `${baseHay}\n${extras.join('\n')}` : baseHay;
}

export function compileItemQuery(query) {
  const raw = String(query || '').trim();
  if (!raw) return () => true;
  const cached = _compiledQueryCache.get(raw);
  if (cached) return cached;

  const rarityFilters = [];
  const ilvlFilters = [];
  const tierFilters = [];
  const stackFilters = [];
  const qualityFilters = [];
  const unidTierFilters = [];
  const includeRegexes = [];
  const excludeRegexes = [];
  let textPattern = raw;

  textPattern = textPattern.replace(/(!)?"((?:[^"\\]|\\.)*)"/g, (full, neg, inner, offset, src) => {
    if (offset > 0 && !/[\s"]/.test(src[offset - 1])) return full;
    const pat = String(inner || '').replace(/\\"/g, '"');
    if (pat.length > 0) {
      const compiled = compileSafeRegex(pat);
      if (neg) excludeRegexes.push(compiled);
      else includeRegexes.push(compiled);
    }
    return ' ';
  });

  const trailingQuote = textPattern.match(/(^|\s)(!)?"([^"]*)$/);
  if (trailingQuote) {
    const neg = trailingQuote[2];
    const inner = String(trailingQuote[3] || '');
    if (inner.length > 0) {
      const compiled = compileSafeRegex(inner);
      if (neg) excludeRegexes.push(compiled);
      else includeRegexes.push(compiled);
    }
    textPattern = textPattern.slice(0, trailingQuote.index) + (trailingQuote[1] || ' ');
  }

  textPattern = textPattern.replace(
    /\brarity:((?:normal|magic|rare|unique)(?:\|(?:normal|magic|rare|unique))*)\b/gi,
    (_full, list) => {
      const rSet = new Set();
      const parts = String(list).toLowerCase().split('|');
      for (let i = 0; i < parts.length; i++) {
        if (Object.prototype.hasOwnProperty.call(RARITY_BY_NAME, parts[i])) {
          rSet.add(RARITY_BY_NAME[parts[i]]);
        }
      }
      if (rSet.size > 0) rarityFilters.push(rSet);
      return ' ';
    }
  );

  textPattern = textPattern.replace(/\bilvl\s*(>=|<=|==|>|<|=)\s*(\d+)\b/gi, (_full, op, num) => {
    ilvlFilters.push({ op: op === '==' ? '=' : op, val: Number(num) });
    return ' ';
  });

  textPattern = textPattern.replace(/\btier\s*(>=|<=|==|>|<|=)\s*(\d+)\b/gi, (_full, op, num) => {
    tierFilters.push({ op: op === '==' ? '=' : op, val: Number(num) });
    return ' ';
  });

  textPattern = textPattern.replace(/\bstack\s*(>=|<=|==|>|<|=)\s*(\d+)\b/gi, (_full, op, num) => {
    stackFilters.push({ op: op === '==' ? '=' : op, val: Number(num) });
    return ' ';
  });

  textPattern = textPattern.replace(/\b(?:quality|q)\s*(>=|<=|==|>|<|=)\s*(\d+)\b/gi, (_full, op, num) => {
    qualityFilters.push({ op: op === '==' ? '=' : op, val: Number(num) });
    return ' ';
  });

  textPattern = textPattern.replace(/\bunidtier\s*(>=|<=|==|>|<|=)\s*(\d+)\b/gi, (_full, op, num) => {
    unidTierFilters.push({ op: op === '==' ? '=' : op, val: Number(num) });
    return ' ';
  });

  textPattern = textPattern
    .replace(/\s+/g, ' ')
    .replace(/^\||\|$/g, '')
    .trim();

  const rx = textPattern ? compileSafeRegex(textPattern) : null;
  const wordRxs = [];
  if (rx && /\s/.test(textPattern) && !/[|()[\]{}^$*+?\\.]/.test(textPattern)) {
    const words = textPattern.split(' ');
    for (let i = 0; i < words.length; i++) {
      const w = words[i] ? compileSafeRegex(words[i]) : null;
      if (w) wordRxs.push(w);
    }
  }
  const hasQuotedGroups = includeRegexes.length > 0 || excludeRegexes.length > 0;

  const fn = (item) => {
    if (!item) return false;
    const itemRarity = extractItemRarity(item);
    for (let i = 0; i < rarityFilters.length; i++) {
      if (!rarityFilters[i].has(itemRarity)) return false;
    }

    const itemLevel = extractItemLevel(item);
    for (let i = 0; i < ilvlFilters.length; i++) {
      if (!evalNumericOp(itemLevel, ilvlFilters[i].op, ilvlFilters[i].val)) return false;
    }

    let itemTier = -1;
    if (tierFilters.length > 0) {
      itemTier = extractWaystoneTier(item);
      if (itemTier <= 0) return false;
      for (let i = 0; i < tierFilters.length; i++) {
        if (!evalNumericOp(itemTier, tierFilters[i].op, tierFilters[i].val)) return false;
      }
    }

    if (stackFilters.length > 0) {
      const stackSize = extractItemStackSize(item);
      for (let i = 0; i < stackFilters.length; i++) {
        if (!evalNumericOp(stackSize, stackFilters[i].op, stackFilters[i].val)) return false;
      }
    }

    if (qualityFilters.length > 0) {
      const qual = extractItemQuality(item);
      for (let i = 0; i < qualityFilters.length; i++) {
        if (!evalNumericOp(qual, qualityFilters[i].op, qualityFilters[i].val)) return false;
      }
    }

    if (unidTierFilters.length > 0) {
      const uTier = extractItemUnidTier(item);
      for (let i = 0; i < unidTierFilters.length; i++) {
        if (!evalNumericOp(uTier, unidTierFilters[i].op, unidTierFilters[i].val)) return false;
      }
    }

    if (hasQuotedGroups || rx) {
      if (itemTier < 0) itemTier = extractWaystoneTier(item);
      const stashHay = buildItemStashHaystack(item, itemTier, itemLevel, itemRarity);

      for (let i = 0; i < excludeRegexes.length; i++) {
        if (excludeRegexes[i].test(stashHay)) return false;
      }
      for (let i = 0; i < includeRegexes.length; i++) {
        if (!includeRegexes[i].test(stashHay)) return false;
      }
      if (rx && !rx.test(stashHay)) {
        if (wordRxs.length < 2) return false;
        for (let i = 0; i < wordRxs.length; i++) {
          if (!wordRxs[i].test(stashHay)) return false;
        }
      }
    }
    return true;
  };
  if (_compiledQueryCache.size > 128) _compiledQueryCache.clear();
  _compiledQueryCache.set(raw, fn);
  return fn;
}

export function matchItemsWithQuery(items, query, invert = false) {
  const list = Array.isArray(items) ? items : [];
  const pred = compileItemQuery(query);
  const out = [];
  let totalUnits = 0;
  for (let i = 0; i < list.length; i++) {
    const it = list[i];
    if (!it) continue;
    const m = pred(it);
    if (invert ? !m : m) {
      out.push(it);
      totalUnits += Math.max(1, Number(it?.stackSize ?? it?.stack ?? 1) || 1);
    }
  }
  return { items: out, slotCount: out.length, totalUnits };
}

export function isTransferAbortRequested(ImGuiObj) {
  if (!ImGuiObj) return false;
  try {
    if (typeof ImGuiObj.isMouseClicked === 'function' && ImGuiObj.isMouseClicked(MOUSE_BTN_RIGHT)) return true;
    const escKey = ImGuiObj.Key?.Escape;
    if (escKey !== undefined && typeof ImGuiObj.isKeyPressed === 'function' && ImGuiObj.isKeyPressed(escKey, false)) {
      return true;
    }
  } catch (_) {
    return false;
  }
  return false;
}

function readCellOverlayState(cellStates, x, y) {
  if (!cellStates) return null;
  if (Array.isArray(cellStates[y])) return cellStates[y][x] || null;
  if (Array.isArray(cellStates)) return cellStates[y * INV_COLS + x] || null;
  return null;
}

export function renderLockedSlotsGrid(ImGuiObj, id = 'inv_lock_grid', opts = {}) {
  if (!ImGuiObj || typeof ImGuiObj.getWindowDrawList !== 'function') return false;
  const cellSz = Math.max(14, Number(opts.cellSize) || 18);
  const gap = 2;
  const step = cellSz + gap;
  const totalW = INV_COLS * step - gap;
  const totalH = INV_ROWS * step - gap;

  const pos = typeof ImGuiObj.getCursorScreenPos === 'function' ? ImGuiObj.getCursorScreenPos() : { x: 0, y: 0 };
  safeInvisibleButton(ImGuiObj, `##${id}`, totalW, totalH);

  const dl = ImGuiObj.getWindowDrawList();
  if (!dl || typeof dl.addRectFilled !== 'function') return false;

  const hovered = typeof ImGuiObj.isItemHovered === 'function' && ImGuiObj.isItemHovered();
  const mouse = typeof ImGuiObj.getMousePos === 'function' ? ImGuiObj.getMousePos() : null;
  const lClick = hovered && typeof ImGuiObj.isMouseClicked === 'function' && ImGuiObj.isMouseClicked(MOUSE_BTN_LEFT);
  const rClick = hovered && typeof ImGuiObj.isMouseClicked === 'function' && ImGuiObj.isMouseClicked(MOUSE_BTN_RIGHT);

  let changed = false;
  let hovX = -1;
  let hovY = -1;
  if (hovered && mouse) {
    const cx = Math.floor((mouse.x - pos.x) / step);
    const cy = Math.floor((mouse.y - pos.y) / step);
    if (cx >= 0 && cx < INV_COLS && cy >= 0 && cy < INV_ROWS) {
      hovX = cx;
      hovY = cy;
      if (lClick) {
        toggleCellLocked(cx, cy);
        changed = true;
      } else if (rClick) {
        lockColumn(cx, !isCellLocked(cx, cy));
        changed = true;
      }
    }
  }

  const grid = ensureLoaded().lockedCells;
  const cellStates = opts.cellStates || null;
  const hasAddRect = typeof dl.addRect === 'function';
  const hasAddText = typeof dl.addText === 'function';
  const lockGlyph = rawDrawText('L');
  const txtOffX = Math.floor(cellSz * 0.3);

  const colLockedFill = withAlphaU32(colorToU32(PALETTE.amber), 0.42);
  const colLockedBorder = colorToU32(PALETTE.amber);
  const colOpenFill = colorToU32(PALETTE.bgWell);
  const colOpenBorder = colorToU32(PALETTE.borderSubtle);
  const colHover = colorToU32(PALETTE.goldBright);
  const colActiveFill = cellStates ? withAlphaU32(colorToU32(PALETTE.emerald), 0.38) : 0;
  const colActiveBorder = cellStates ? colorToU32(PALETTE.emerald) : 0;
  const colQueuedFill = cellStates ? withAlphaU32(colorToU32(PALETTE.violet), 0.32) : 0;
  const colQueuedBorder = cellStates ? colorToU32(PALETTE.violet) : 0;

  let idx = 0;
  for (let y = 0; y < INV_ROWS; y++) {
    const row = grid[y];
    const y0 = pos.y + y * step;
    const y1 = y0 + cellSz;
    for (let x = 0; x < INV_COLS; x++, idx++) {
      const x0 = pos.x + x * step;
      const x1 = x0 + cellSz;
      const locked = Boolean(row[x]);
      const isHov = x === hovX && y === hovY;

      const pMin = _gridMinPool[idx];
      const pMax = _gridMaxPool[idx];
      pMin.x = x0;
      pMin.y = y0;
      pMax.x = x1;
      pMax.y = y1;

      let fillCol = locked ? colLockedFill : colOpenFill;
      let borderCol = locked ? colLockedBorder : colOpenBorder;
      if (!locked && cellStates) {
        const st = readCellOverlayState(cellStates, x, y);
        if (st === 'queued') {
          fillCol = colQueuedFill;
          borderCol = colQueuedBorder;
        } else if (st === 'active') {
          fillCol = colActiveFill;
          borderCol = colActiveBorder;
        }
      }

      dl.addRectFilled(pMin, pMax, fillCol, 3);
      if (hasAddRect) {
        dl.addRect(pMin, pMax, isHov ? colHover : borderCol, 3);
      }
      if (locked && hasAddText) {
        const pTxt = _gridTxtPool[idx];
        pTxt.x = x0 + txtOffX;
        pTxt.y = y0 + 1;
        dl.addText(lockGlyph, pTxt, colLockedBorder);
      }
    }
  }

  if (hovered && hovX >= 0 && typeof ImGuiObj.setTooltip === 'function') {
    const status = grid[hovY][hovX] ? 'LOCKED (skipped on dump)' : 'Unlocked';
    ImGuiObj.setTooltip(escImGui(`Slot (${hovX}, ${hovY}): ${status}\nL-Click: toggle cell | R-Click: toggle column`));
  }

  return changed;
}

const _hlMinPool = Array.from({ length: INV_COLS * INV_ROWS }, () => ({ x: 0, y: 0 }));
const _hlMaxPool = Array.from({ length: INV_COLS * INV_ROWS }, () => ({ x: 0, y: 0 }));

export function drawInventoryQueueHighlights(dl, originPos, cellStep, queueItems = []) {
  if (
    !dl ||
    typeof dl.addRect !== 'function' ||
    !originPos ||
    !Number.isFinite(originPos.x) ||
    !Number.isFinite(originPos.y) ||
    !Array.isArray(queueItems) ||
    queueItems.length === 0
  ) {
    return;
  }
  const step = Math.max(8, Number(cellStep) || 20);
  const activeCol = colorToU32(PALETTE.emerald);
  const queuedCol = colorToU32(PALETTE.violet);

  for (let i = 0; i < queueItems.length; i++) {
    const it = queueItems[i];
    if (!it) continue;
    const rawX = it.slotX !== undefined && it.slotX !== null ? it.slotX : it.x;
    const rawY = it.slotY !== undefined && it.slotY !== null ? it.slotY : it.y;
    const numX = rawX !== undefined && rawX !== null && rawX !== '' ? Number(rawX) : NaN;
    const numY = rawY !== undefined && rawY !== null && rawY !== '' ? Number(rawY) : NaN;
    if (!Number.isFinite(numX) || !Number.isFinite(numY)) continue;
    const sx = Math.floor(numX);
    const sy = Math.floor(numY);
    if (sx < 0 || sy < 0 || sx >= INV_COLS || sy >= INV_ROWS) continue;

    const w = Math.min(INV_COLS - sx, resolveDim(it.baseGridWidth, it.width, it.w, it.sizeX, MAX_ITEM_GRID_W));
    const h = Math.min(INV_ROWS - sy, resolveDim(it.baseGridHeight, it.height, it.h, it.sizeY, MAX_ITEM_GRID_H));
    const deflate = i === 0 ? 1 : 2;
    const slotIdx = sy * INV_COLS + sx;
    const pMin = _hlMinPool[slotIdx];
    const pMax = _hlMaxPool[slotIdx];
    pMin.x = originPos.x + sx * step + deflate;
    pMin.y = originPos.y + sy * step + deflate;
    pMax.x = originPos.x + (sx + w) * step - deflate;
    pMax.y = originPos.y + (sy + h) * step - deflate;
    dl.addRect(pMin, pMax, i === 0 ? activeCol : queuedCol, 3, 0, i === 0 ? 2.5 : 1.6);
  }
}

export default {
  INV_COLS,
  INV_ROWS,
  isCellLocked,
  isItemInLockedCell,
  setCellLocked,
  toggleCellLocked,
  lockColumn,
  clearAllLockedCells,
  getLockedCellCount,
  getLockedCellsRevision,
  getLockedCellsSnapshot,
  getSharedStashMoveDelayMs,
  setSharedStashMoveDelayMs,
  getInvertSelection,
  setInvertSelection,
  getSavedFilters,
  upsertSavedFilter,
  deleteSavedFilter,
  compileItemQuery,
  matchItemsWithQuery,
  isTransferAbortRequested,
  renderLockedSlotsGrid,
  drawInventoryQueueHighlights,
  resetInventoryLocksForTest,
};
