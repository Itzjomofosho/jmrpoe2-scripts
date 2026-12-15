import { POE2Cache, poe2 as cachedPoe2 } from './poe2_cache.js';
import {
  OFFSETS,
  isUserPtr,
  isInGameMemorySafe,
  r64,
  ru32,
  getGameUi,
  runOffsetHealthAudit,
  formatOffsetHealthReport,
} from './core/offsets.js';
import {
  PALETTE,
  escImGui,
  fitTextToWidth,
  getCachedMV,
  getEffectiveAvailWidth,
  withTheme,
  withWindow,
  setStandaloneWindowHints,
  withTable,
  withAccordion,
  dockButton,
  statusBadge,
  uiButton,
  uiToggle,
  uiSearchBox,
  uiKpiStrip,
  uiSortableTableHeader,
  uiTooltip,
  uiHelpMarker,
  uiEmptyState,
  segmentedTabs,
  gradientDivider,
  gradientHeaderBar,
  pushToast,
} from './core/imgui_theme.js';
import {
  isEmbeddedWindowMode,
  hasSuiteModule,
  isSuiteModuleEnabled,
  onSessionReset,
} from './core/unified_menu_host.js';
import { uiRoot, uiChildren, uiNav, uiText, uiVisible } from './ui_tree.js';

const PLUGIN_NAME = 'bindings_test';

function getPoe2() {
  return POE2Cache.getRawPOE2() || cachedPoe2;
}

const GREEN = PALETTE.emerald;
const RED = PALETTE.crimson;
const GRAY = PALETTE.textMuted;
const CYAN = PALETTE.cyan;
const YEL = PALETTE.gold;

let _markerFilterQuery = '';
let _markers = null;
let _markersAt = 0;
let _markersVersion = 0;
let _markerGroupMemo = null;
let _tgt = null;
let _tgtAt = 0;
let _tgtVersion = 0;
let _tgtAllNames = [];
let _obj = null;
let _objAt = 0;
let _showAllTgtBool = false;
let _devMemoryProbesEnabled = false;
let _uiFinderQuery = 'Defeat';
let _activeDiagTab = 'offsets';
let _uiHits = null;
let _uiScanned = 0;
let _mapInfo = null;
let _maskTrack = null;
let _maskRuns = 0;
let _lastRevMask = 0;
let _maskPrevMap = null;
let _mcFull = null;
let _cFull = null;
let _areaSub = null;
let _offsetAudit = null;
let _cachedModApi = null;
let _cachedModInfo = null;
let _hoverCacheAt = 0;
let _hoverCacheApi = null;
let _hoverCacheVal = null;
let _tgtMemo = null;
let _probeRowsMemo = null;
let _markersSortMemo = null;
let _tgtSortMemo = null;
let _objSortMemo = null;
let _uiSortMemo = null;

const REFRESH_MS = 400;
const HOVER_CACHE_MS = 250;
const MARKERS_REFRESH_MS = 2500;
const TGT_REFRESH_MS = 3000;

const DIAG_TABS = [
  { id: 'offsets', label: 'Offsets & Hover' },
  { id: 'markers', label: 'Markers & TGT' },
  { id: 'content', label: 'Map Content' },
  { id: 'uifinder', label: 'UI Tree Finder' },
];

const CONTENT_VOCAB = Object.freeze([
  'MapBoss',
  'CorruptedNexus',
  'Checkpoints',
  'RareMonsters',
  'Breach',
  'Expedition',
  'Delirium',
  'Ritual',
  'Abyss',
  'AbyssDepths',
  'Shrines',
  'Strongboxes',
  'Essences',
  'RogueExiles',
  'AzmeriSpirits',
  'StoneCircles',
  'Incursion',
  'Expedition2',
  'Breach2',
]);

const KIND_RULES = [
  ['runeshape', /runestation|runeshape|runicmonolith/i],
  ['azmeri', /azmeri|wildwood|spirit|wisp/i],
  ['abyss', /abyss/i],
  ['conqueror', /conqueror|citadel|arbiter|pinnacle/i],
  ['temple', /waygate|incursion/i],
  ['delirium', /delirium/i],
  ['expedition', /expedition/i],
  ['brequel', /brequel/i],
  ['breach', /breach/i],
  ['ritual', /ritual/i],
  ['essence', /essence/i],
  ['strongbox', /strongbox/i],
  ['shrine', /shrine/i],
  ['boss', /mapboss|\/boss|arena|hyenacanyon|caedron/i],
  ['checkpoint', /checkpoint/i],
  ['portal', /portal/i],
  ['league_npc', /affliction|madox|league\/npc|npc\/league/i],
];

const TGT_INTEREST =
  /waygate|incursion|\/boss|arena|temple|shrine|strongbox|breach|ritual|delirium|expedition|vaal|device|encounter|runestation|runeshape|azmeri|wisp|abyss|citadel|monolith/i;
const TGT_NOISE = /unwalkable|\/fill|blank|dune_top|ruinwall|planter|forced_blank|_border_/i;

function safe(fn) {
  try {
    return { ok: true, v: fn() };
  } catch (e) {
    return { ok: false, e: String(e) };
  }
}

function hex(v) {
  try {
    if (typeof v === 'bigint') return '0x' + v.toString(16);
    if (typeof v === 'number') return '0x' + Math.round(v).toString(16);
    return String(v);
  } catch (_) {
    return String(v);
  }
}

function copyTextSafe(text, label = 'Copied') {
  try {
    if (typeof ImGui !== 'undefined' && typeof ImGui.setClipboardText === 'function') {
      ImGui.setClipboardText(String(text || ''));
      pushToast(label, String(text || '').slice(0, 72), 'gold', 2.0);
      return true;
    }
  } catch (_) {}
  return false;
}

function verdict(ok, text) {
  statusBadge(ImGui, ok ? 'OK' : 'ERR', ok ? 'ok' : 'err');
  ImGui.sameLine();
  ImGui.textColored(ok ? GREEN : RED, escImGui(text));
}

function jstr(o) {
  return JSON.stringify(o, (_k, v) => (typeof v === 'bigint' ? '0x' + v.toString(16) : v), 2);
}

function pathTail(p) {
  if (!p) return '';
  const parts = String(p).split('/').filter(Boolean);
  return parts.length ? parts[parts.length - 1] : String(p);
}

function kindOf(path) {
  const p = String(path || '');
  for (let i = 0; i < KIND_RULES.length; i++) {
    if (KIND_RULES[i][1].test(p)) return KIND_RULES[i][0];
  }
  return 'other';
}

function tgtInteresting(name) {
  return TGT_INTEREST.test(name) && !TGT_NOISE.test(name);
}

function resolveMarkup(s) {
  if (!s) return '';
  return String(s)
    .replace(/\[([^\]|]*)\|([^\]]*)\]/g, '$2')
    .replace(/\[([^\]]*)\]/g, '$1')
    .replace(/<<[^>]*>>/g, '')
    .trim();
}

function firstMarkupDisplay(s) {
  if (!s) return '';
  const m = String(s).match(/\[[^\]|]*\|([^\]]*)\]/);
  return m ? m[1].trim() : '';
}

function getModuleInfo(api) {
  if (!api || typeof api.getModuleBase !== 'function') return { base: 0, size: 0 };
  if (_cachedModApi === api && _cachedModInfo && _cachedModInfo.base > 0 && _cachedModInfo.size > 0) {
    return _cachedModInfo;
  }
  try {
    const info = api.getModuleBase();
    const base = Number(info?.base) || 0;
    const size = Number(info?.size) || 0;
    if (isUserPtr(base) && size > 0) {
      _cachedModApi = api;
      _cachedModInfo = { base, size };
      return _cachedModInfo;
    }
    return { base: 0, size: 0 };
  } catch (_) {
    return { base: 0, size: 0 };
  }
}

function formatModuleRva(addr, mod) {
  if (!addr || !mod || !mod.base || !mod.size) return hex(addr);
  if (addr >= mod.base && addr < mod.base + mod.size) {
    return `mod+0x${(addr - mod.base).toString(16)}`;
  }
  return hex(addr);
}

function compareMarkers(a, b) {
  const ka = kindOf(a?.path);
  const kb = kindOf(b?.path);
  if (ka !== kb) return ka < kb ? -1 : 1;
  return String(a?.path || '').localeCompare(String(b?.path || ''));
}

function buildSlotMask(slotIndices) {
  let mask = 0;
  for (let i = 0; i < slotIndices.length; i++) {
    const idx = slotIndices[i];
    if (Number.isInteger(idx) && idx >= 0 && idx < 30) {
      mask |= 1 << idx;
    }
  }
  return mask >>> 0;
}

function resetDiagnosticCaches() {
  _markers = null;
  _markersAt = 0;
  _markersVersion++;
  _markerGroupMemo = null;
  _tgt = null;
  _tgtAt = 0;
  _tgtVersion++;
  _tgtAllNames = [];
  _tgtMemo = null;
  _obj = null;
  _objAt = 0;
  _cFull = null;
  _mcFull = null;
  _uiHits = null;
  _uiScanned = 0;
  _mapInfo = null;
  _maskTrack = null;
  _maskPrevMap = null;
  _maskRuns = 0;
  _lastRevMask = 0;
  _offsetAudit = null;
  _cachedModApi = null;
  _cachedModInfo = null;
  _hoverCacheAt = 0;
  _hoverCacheApi = null;
  _hoverCacheVal = null;
  _probeRowsMemo = null;
  _markersSortMemo = null;
  _tgtSortMemo = null;
  _objSortMemo = null;
  _uiSortMemo = null;
}

if (typeof onSessionReset === 'function') {
  onSessionReset(() => {
    resetDiagnosticCaches();
  });
}

function runBindingsOffsetAudit() {
  const api = getPoe2();
  _offsetAudit = runOffsetHealthAudit(api, POE2Cache);
  return _offsetAudit;
}

function isAreaMemoryReady(api) {
  if (POE2Cache.inLoadingTransition || !api || !isInGameMemorySafe(api)) return false;
  const ai = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  if (ai && (ai.isLoaded === false || ai.isValid === false)) return false;
  return true;
}

function readMapInfo() {
  const api = getPoe2();
  if (!isAreaMemoryReady(api)) return null;
  const root = uiRoot(api);
  if (!root) return null;
  const out = { info: [], mods: [], content: [] };
  const infoC = uiNav(api, root, [6, 2, 0]);
  if (infoC) {
    const children = uiChildren(api, infoC);
    for (let i = 0; i < children.length; i++) {
      const t = resolveMarkup(uiText(api, children[i], OFFSETS.UI.StdWString));
      if (t) out.info.push(t);
    }
  }
  const modsC = uiNav(api, root, [6, 2, 3, 0, 1]);
  if (modsC) {
    const children = uiChildren(api, modsC);
    for (let i = 0; i < children.length; i++) {
      const raw = uiText(api, children[i], OFFSETS.UI.StdWString);
      const t = resolveMarkup(raw);
      if (t) out.mods.push(t);
      if (raw) {
        for (const m of raw.matchAll(/\[Contains([^\]|]*)\|?([^\]]*)\]/g)) {
          out.content.push(m[2] || m[1]);
        }
      }
    }
  }
  return out;
}

function refresh(force = false, targetTab = _activeDiagTab) {
  const api = getPoe2();
  if (!isAreaMemoryReady(api)) return;
  const now = Date.now();
  const allTabs = !targetTab || targetTab === 'all';

  if (force && (allTabs || targetTab === 'offsets')) {
    _hoverCacheAt = 0;
  }

  if (allTabs || targetTab === 'markers') {
    if (force || !_markers || now < _markersAt || now - _markersAt >= MARKERS_REFRESH_MS) {
      _markersAt = now;
      _markers = safe(() => api.getQuestMarkers());
      _markersVersion++;
      _markerGroupMemo = null;
    }
    if (force || !_tgt || now < _tgtAt || now - _tgtAt >= TGT_REFRESH_MS) {
      _tgtAt = now;
      _tgt = safe(() => api.getTgtLocations());
      _tgtVersion++;
      _tgtAllNames = _tgt && _tgt.ok && _tgt.v && _tgt.v.locations ? Object.keys(_tgt.v.locations) : [];
      _tgtMemo = null;
    }
  }

  if (allTabs || targetTab === 'content') {
    if (force || !_obj || now < _objAt || now - _objAt >= REFRESH_MS) {
      _objAt = now;
      _obj = safe(() => api.getMapObjectives());
      _mapInfo = safe(() => readMapInfo()).v || null;
    }
  }
}

function dumpMarkers(list) {
  const rows = (list || []).map(
    (x) =>
      `${hex(x.address)}  t=${x.iconType}  q=${x.hasQuestComponent ? 1 : 0}  (${(x.worldX || 0).toFixed(0)},${(x.worldY || 0).toFixed(0)})  ${x.path || ''}`
  );
  console.log(`[MARKERS] ${rows.length} marker(s):\n` + rows.join('\n'));
}

function readObjectives() {
  const api = getPoe2();
  if (!isAreaMemoryReady(api)) return null;
  const wstr = (a) => {
    if (typeof api.readWideStringPtr !== 'function') return '';
    const ptr = r64(api, a);
    if (!isUserPtr(ptr)) return '';
    try {
      return api.readWideStringPtr(a) || '';
    } catch (_) {
      return '';
    }
  };
  const root = uiRoot(api);
  if (!root) return null;
  const panel = uiNav(api, root, [7, 0, 1, 1]);
  if (!isUserPtr(panel)) return null;
  const slots = uiChildren(api, panel);
  const out = [];
  for (let i = 0; i < slots.length; i++) {
    const s = slots[i];
    const row = r64(api, s + 0x2f8);
    let idRaw = '';
    let objRaw = '';
    let doneRaw = '';
    if (isUserPtr(row)) {
      idRaw = wstr(row);
      objRaw = wstr(row + 8);
      doneRaw = wstr(row + 0x10);
    }
    const id = resolveMarkup(idRaw);
    const name = firstMarkupDisplay(objRaw) || firstMarkupDisplay(doneRaw) || resolveMarkup(objRaw) || id || 'slot' + i;
    const active = uiVisible(api, s) ? 1 : 0;
    const kids = uiChildren(api, s);
    const complete = kids.length > 1 && uiVisible(api, kids[1]) ? 1 : 0;
    out.push({ i, name, id, objective: resolveMarkup(objRaw), active, complete });
  }
  return out;
}

function dumpObjectives() {
  const api = getPoe2();
  if (!api) return;
  const list = readObjectives();
  if (!list) {
    console.log('[MARKERS] objectives: panel not found (in a map?)');
    return;
  }
  const active = list.filter((r) => r.active);
  console.log(`[MARKERS] objectives: ${active.length} ACTIVE of ${list.length} possible`);
  console.log('  ACTIVE: ' + (active.map((r) => `${r.name}${r.complete ? ' (done)' : ''}`).join(', ') || '(none)'));
}

function dumpMapHud() {
  const api = getPoe2();
  if (!isAreaMemoryReady(api)) return;
  const mod = getModuleInfo(api);
  const root = uiRoot(api);
  if (!root || !mod.base) {
    console.log('[MARKERS] mapHud: no uiRoot or getModuleBase()');
    return;
  }
  console.log(`[MARKERS] mapHud: modBase=${hex(mod.base)} size=${hex(mod.size)} root=${hex(root)}`);
  const paths = [
    ['[7,0]', [7, 0]],
    ['[7,0,1]', [7, 0, 1]],
    ['[7,0,1,1]', [7, 0, 1, 1]],
  ];
  for (let i = 0; i < paths.length; i++) {
    const el = uiNav(api, root, paths[i][1]);
    if (!isUserPtr(el)) {
      console.log(`  ${paths[i][0]} = invalid`);
      continue;
    }
    const vt = r64(api, el) || 0;
    console.log(`  ${paths[i][0]} addr=${hex(el)} vtable=${formatModuleRva(vt, mod)}`);
  }
}

function dumpMapEntityScan() {
  const api = getPoe2();
  if (!isAreaMemoryReady(api)) {
    console.log('[MARKERS] entity-scan: skipped (not in game or loading)');
    return;
  }
  const t0 = Date.now();
  if (typeof api.getEntityHistogram === 'function') {
    try {
      const hist = api.getEntityHistogram();
      if (hist && typeof hist === 'object') {
        const entries = Array.isArray(hist)
          ? hist.map((x) => [String(x?.path || x?.prefix || x?.name || ''), Number(x?.count) || 0])
          : Object.entries(hist).map(([k, v]) => [String(k), Number(v) || 0]);
        const total = entries.reduce((acc, [, n]) => acc + n, 0);
        console.log(`[MARKERS] entity-scan: ${total} entities (native histogram, ${Date.now() - t0}ms)`);
        for (const [seg, n] of entries.sort((a, b) => b[1] - a[1]).slice(0, 40)) {
          console.log(`    ${n}x ${seg}`);
        }
        return;
      }
    } catch (_) {}
  }
  let ents;
  let uncapped = false;
  try {
    if (typeof api.getAllEntities === 'function') {
      ents = api.getAllEntities() || [];
      uncapped = true;
    } else {
      ents = POE2Cache.getEntities({ maxDistance: 0, lightweight: true }) || [];
    }
  } catch (e) {
    console.log('[MARKERS] entity-scan: getEntities failed: ' + String(e));
    return;
  }
  const capNote = !uncapped && ents.length >= 128 ? ', 128-entity cap reached' : '';
  console.log(
    `[MARKERS] entity-scan: ${ents.length} entities (${uncapped ? 'getAllEntities' : 'lightweight'}${capNote}, ${Date.now() - t0}ms)`
  );
  const byTop = new Map();
  for (let i = 0; i < ents.length; i++) {
    const seg = String(ents[i]?.name || ents[i]?.path || '')
      .split('/')
      .slice(0, 3)
      .join('/');
    byTop.set(seg, (byTop.get(seg) || 0) + 1);
  }
  for (const [seg, n] of [...byTop.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40)) {
    console.log(`    ${n}x ${seg}`);
  }
}

function dumpAllContentSlots() {
  const api = getPoe2();
  if (!isAreaMemoryReady(api)) return;
  const root = uiRoot(api);
  const rowEl = root ? uiNav(api, root, [7, 0, 1, 1]) : 0;
  if (!rowEl) {
    console.log('[MARKERS] no content row [7,0,1,1]');
    return;
  }
  const slots = uiChildren(api, rowEl);
  const lines = slots.map((s, i) => `  #${i} vis=${uiVisible(api, s) ? 1 : 0} addr=${hex(s)}`);
  console.log(`[MARKERS] ALL ${slots.length} content slots:\n` + lines.join('\n'));
}

function countExtraBits(v, revMask) {
  let extra = 0;
  const maxBit = Math.min(CONTENT_VOCAB.length, 30);
  for (let i = 0; i < maxBit; i++) {
    const bit = 1 << i;
    if ((v & bit) !== 0 && (revMask & bit) === 0) extra++;
  }
  return extra;
}

function scanMaskHitsForRoot(api, rname, rstart, slotSet, revMask, presentRows, seenMask, maskHits, rowHits) {
  const CONTENT_BITS = (1 << Math.min(CONTENT_VOCAB.length, 30)) - 1;

  const visited = new Set();
  const queue = [{ addr: rstart, depth: 0, chain: '' }];
  let qHead = 0;
  let nodes = 0;
  while (qHead < queue.length && nodes < 300) {
    const { addr, depth, chain } = queue[qHead++];
    if (visited.has(addr)) continue;
    visited.add(addr);
    nodes++;
    if (!slotSet.has(addr) && revMask !== 0) {
      for (let off = 0; off <= 0x240; off += 4) {
        const raw32 = ru32(api, addr + off);
        if (raw32 === null) continue;
        const v = raw32 >>> 0;
        if ((v & revMask) === revMask && (v & ~CONTENT_BITS) === 0 && v !== 0) {
          const loc = `${rname}${chain}+0x${off.toString(16)}`;
          if (!seenMask.has(loc)) {
            seenMask.add(loc);
            maskHits.push({ loc, value: v, extra: countExtraBits(v, revMask), hits: 1, xmap: '-' });
          }
        }
      }
    }
    for (let off = 0; off <= 0x240; off += 8) {
      const p = r64(api, addr + off) || 0;
      if (presentRows.has(p) && !slotSet.has(addr)) rowHits.push(`${rname}${chain}+0x${off.toString(16)}=${hex(p)}`);
      if (depth < 4 && isUserPtr(p) && p % 8 === 0 && !visited.has(p)) {
        queue.push({ addr: p, depth: depth + 1, chain: `${chain}+0x${off.toString(16)}` });
      }
    }
  }
}

function findContentSet() {
  const api = getPoe2();
  if (!isAreaMemoryReady(api)) return;
  const root = uiRoot(api);
  const rowEl = root ? uiNav(api, root, [7, 0, 1, 1]) : 0;
  if (!rowEl) {
    console.log('[MARKERS] no content row [7,0,1,1]');
    return;
  }
  const slots = uiChildren(api, rowEl);
  const present = [];
  const presentRows = new Set();
  for (let i = 0; i < slots.length; i++) {
    const s = slots[i];
    if (uiVisible(api, s)) {
      present.push(i);
      const r = r64(api, s + 0x2f8);
      if (isUserPtr(r)) presentRows.add(r);
    }
  }
  const revMask = buildSlotMask(present);
  const slotSet = new Set(slots.map(Number));
  const rawRoots = [
    ['row', rowEl],
    ['panel1', uiNav(api, root, [7, 0, 1])],
    ['panel0', uiNav(api, root, [7, 0])],
    ['area', typeof api.getAreaInstance === 'function' ? Number(api.getAreaInstance()) || 0 : 0],
    ['igs', typeof api.getInGameState === 'function' ? Number(api.getInGameState()) || 0 : 0],
  ].filter((r) => isUserPtr(r[1]));

  const rowHits = [];
  const maskHits = [];
  const seenMask = new Set();
  for (let rIdx = 0; rIdx < rawRoots.length; rIdx++) {
    scanMaskHitsForRoot(
      api,
      String(rawRoots[rIdx][0]),
      Number(rawRoots[rIdx][1]),
      slotSet,
      revMask,
      presentRows,
      seenMask,
      maskHits,
      rowHits
    );
  }
  if (_maskTrack === null || (revMask & _lastRevMask) !== _lastRevMask) {
    if (_maskTrack && _maskTrack.size) {
      _maskPrevMap = new Map();
      for (const [loc, o] of _maskTrack) _maskPrevMap.set(loc, o.value);
    }
    _maskTrack = new Map();
    _maskRuns = 0;
  }
  _lastRevMask = revMask;
  _maskRuns++;
  const nextTrack = new Map();
  for (let i = 0; i < maskHits.length; i++) {
    const c = maskHits[i];
    const prev = _maskTrack.get(c.loc);
    const hits = prev && prev.value === c.value ? prev.hits + 1 : 1;
    nextTrack.set(c.loc, { value: c.value, hits });
    c.hits = hits;
    const pv = _maskPrevMap ? _maskPrevMap.get(c.loc) : undefined;
    c.xmap = pv === undefined ? '-' : pv === c.value ? 'SAME-const' : 'CHANGED-instance!';
  }
  _maskTrack = nextTrack;
  console.log(
    `[MARKERS] content-set dump #${_maskRuns}: revMask=0x${revMask.toString(16)} maskHits=${maskHits.length} rowHits=${rowHits.length}`
  );
}

function probeSlotPresence() {
  const api = getPoe2();
  if (!isAreaMemoryReady(api)) return;
  const root = uiRoot(api);
  const rowEl = root ? uiNav(api, root, [7, 0, 1, 1]) : 0;
  if (!rowEl) {
    console.log('[MARKERS] no content row [7,0,1,1]');
    return;
  }
  const slots = uiChildren(api, rowEl);
  const vis = slots.map((s) => (uiVisible(api, s) ? 1 : 0));
  const revealed = vis.map((v, i) => (v ? i : -1)).filter((i) => i >= 0);
  if (revealed.length === 0) {
    console.log('[MARKERS] slot-presence probe: 0 revealed slots (aborted to prevent vacuous match)');
    return;
  }
  const cands = [];
  for (let off = 0; off <= 0x500; off += 8) {
    if (off === 0x2f8) continue;
    const nz = [];
    for (let i = 0; i < slots.length; i++) {
      if (r64(api, slots[i] + off)) nz.push(i);
    }
    if (revealed.every((r) => nz.includes(r)) && nz.length > revealed.length && nz.length < slots.length) {
      cands.push(`+0x${off.toString(16)} count=${nz.length}`);
    }
  }
  console.log(
    `[MARKERS] slot-presence: revealed=[${revealed.join(',')}] candidates=${cands.length}: ${cands.join(', ')}`
  );
}

function findInUiTree(needle, maxNodes) {
  const api = getPoe2();
  const hits = [];
  _uiScanned = 0;
  if (!isAreaMemoryReady(api)) return { hits, scanned: 0, root: 0 };
  const root = uiRoot(api);
  if (!root) return { hits, scanned: 0, root: 0 };
  const dump = !needle;
  const q = (needle || '').toLowerCase();
  const cap = dump ? 250 : 40;
  const seen = new Set([root]);
  const stack = [{ el: root, path: [] }];
  while (stack.length && _uiScanned < maxNodes && hits.length < cap) {
    const cur = stack.pop();
    if (!cur) break;
    const { el, path } = cur;
    _uiScanned++;
    for (const off of [OFFSETS.UI.StdWString, OFFSETS.UI.TextElement, 0x588]) {
      const t = uiText(api, el, off);
      if (t && (dump || t.toLowerCase().includes(q))) {
        hits.push({ path: path.slice(), off, text: t, visible: uiVisible(api, el), addr: el });
        break;
      }
    }
    if (path.length < 30) {
      const ch = uiChildren(api, el);
      for (let i = ch.length - 1; i >= 0; i--) {
        const child = ch[i];
        if (!isUserPtr(child) || seen.has(child)) continue;
        seen.add(child);
        stack.push({ el: child, path: path.concat(i) });
      }
    }
  }
  return { hits, scanned: _uiScanned, root };
}

function runUiFind(needle) {
  const r = findInUiTree(needle, 12000);
  _uiHits = r.hits;
  const label = needle ? `find "${needle}"` : 'dump ALL text';
  console.log(`[MARKERS] UI ${label}: ${r.hits.length} hit(s), scanned ${r.scanned} nodes, root=${hex(r.root)}`);
}

function hoverCheckSafe() {
  const out = {
    ig: 0,
    gameUi: 0,
    hover: 0,
    areaFromIgs: 0,
    areaFromApi: 0,
    areaMatch: false,
    serverData: 0,
    awake: 0,
    sleeping: 0,
    modBase: 0,
    modSize: 0,
    err: '',
  };
  const api = getPoe2();
  if (!isAreaMemoryReady(api)) return out;
  try {
    const mod = getModuleInfo(api);
    out.modBase = mod.base;
    out.modSize = mod.size;
    const apiArea = typeof api.getAreaInstance === 'function' ? Number(api.getAreaInstance()) : 0;
    out.areaFromApi = isUserPtr(apiArea) ? apiArea : 0;
    const ig = typeof api.getInGameState === 'function' ? Number(api.getInGameState()) : 0;
    out.ig = isUserPtr(ig) ? ig : 0;
    if (!out.ig) return out;
    out.gameUi = getGameUi(api);
    const h0 = r64(api, out.ig + OFFSETS.IGS.UIHover);
    const h1 = r64(api, out.ig + OFFSETS.IGS.UIHoverAlt);
    out.hover = isUserPtr(h0) ? h0 : isUserPtr(h1) ? h1 : 0;
    const ai = r64(api, out.ig + OFFSETS.IGS.AreaInstance);
    out.areaFromIgs = isUserPtr(ai) ? ai : 0;
    out.areaMatch = out.areaFromIgs !== 0 && out.areaFromIgs === out.areaFromApi;
    const areaPtr = out.areaFromApi || out.areaFromIgs;
    if (areaPtr) {
      const sd = r64(api, areaPtr + OFFSETS.AREA.ServerData);
      out.serverData = isUserPtr(sd) ? sd : 0;
      const aw = r64(api, areaPtr + OFFSETS.AREA.AwakeMap);
      const sl = r64(api, areaPtr + OFFSETS.AREA.SleepingMap);
      out.awake = isUserPtr(aw) ? aw : 0;
      out.sleeping = isUserPtr(sl) ? sl : 0;
    }
  } catch (e) {
    out.err = String(e);
  }
  return out;
}

function dumpSnapshot() {
  refresh(true, 'all');
  const api = getPoe2();
  const m = _markers && _markers.ok ? _markers.v || [] : [];
  const snap = {
    rebuilt: !!(api && typeof api.nowMicros === 'function'),
    module: getModuleInfo(api),
    markerCount: m.length,
    markers: m.slice(0, 80),
    tgt:
      _tgt && _tgt.ok
        ? { isValid: !!(_tgt.v && _tgt.v.isValid), names: Object.keys((_tgt.v && _tgt.v.locations) || {}) }
        : _tgt,
    objectives: _obj,
    mapInfo: _mapInfo,
  };
  console.log('[MARKERS] snapshot:\n' + jstr(snap));
}

const EMPTY_HOVER_CHECK = Object.freeze({
  ig: 0,
  gameUi: 0,
  hover: 0,
  areaFromIgs: 0,
  areaFromApi: 0,
  areaMatch: false,
  serverData: 0,
  awake: 0,
  sleeping: 0,
  modBase: 0,
  modSize: 0,
  err: '',
});

function hoverCheckThrottled(isPreviewOff) {
  const api = getPoe2();
  if (isPreviewOff || !isAreaMemoryReady(api)) {
    return EMPTY_HOVER_CHECK;
  }
  const now = Date.now();
  if (_hoverCacheVal && _hoverCacheApi === api && now >= _hoverCacheAt && now - _hoverCacheAt < HOVER_CACHE_MS) {
    return _hoverCacheVal;
  }
  _hoverCacheAt = now;
  _hoverCacheApi = api;
  _hoverCacheVal = hoverCheckSafe();
  return _hoverCacheVal;
}

function sectionOffsetsProbe(isPreviewOff = false) {
  withAccordion(
    ImGui,
    'bt_acc_offsets',
    'Core Offsets & Null-Guarded Hover Check (PoE2 1.0.0.2.8)',
    { tone: 'gold', defaultOpen: true },
    () => {
      const hc = hoverCheckThrottled(isPreviewOff);
      if (hc.err) {
        verdict(false, `hoverCheck error: ${hc.err}`);
        return;
      }

      if (!_probeRowsMemo || _probeRowsMemo.hc !== hc) {
        _probeRowsMemo = {
          hc,
          rows: [
            {
              label: 'Module Base (getModuleBase)',
              value: hc.modBase ? `${hex(hc.modBase)} (size ${hex(hc.modSize)})` : '0x0',
              copyVal: hex(hc.modBase),
              tone: hc.modBase ? 'ok' : 'warn',
            },
            { label: 'InGameState', value: hex(hc.ig), copyVal: hex(hc.ig), tone: hc.ig ? 'ok' : 'err' },
            {
              label: 'GameUi (+0x308)',
              value: hex(hc.gameUi),
              copyVal: hex(hc.gameUi),
              tone: hc.gameUi ? 'ok' : 'warn',
            },
            {
              label: 'UI.Flags Offset',
              value: `0x${OFFSETS.UI.Flags.toString(16)} (vis bit 0x${OFFSETS.UI.VisibleBit.toString(16)})`,
              copyVal: `0x${OFFSETS.UI.Flags.toString(16)}`,
              tone: 'cyan',
            },
            {
              label: 'UIHover (+0x338/+0x340)',
              value: hc.hover ? hex(hc.hover) : '(none hovered)',
              copyVal: hex(hc.hover),
              tone: hc.hover ? 'gold' : 'muted',
            },
            {
              label: `AreaInstance (IGS +0x${OFFSETS.IGS.AreaInstance.toString(16)})`,
              value: `${hex(hc.areaFromIgs)} ${hc.areaMatch ? '[MATCHES API]' : hc.areaFromApi ? `(API=${hex(hc.areaFromApi)})` : ''}`,
              copyVal: hex(hc.areaFromApi || hc.areaFromIgs),
              tone: hc.areaMatch ? 'ok' : hc.areaFromApi || hc.areaFromIgs ? 'warn' : 'muted',
            },
            {
              label: `ServerData (+0x${OFFSETS.AREA.ServerData.toString(16)})`,
              value: hex(hc.serverData),
              copyVal: hex(hc.serverData),
              tone: hc.serverData ? 'ok' : 'warn',
            },
            {
              label: 'Awake / Sleeping Map',
              value: `${hex(hc.awake)} / ${hex(hc.sleeping)}`,
              copyVal: hex(hc.awake),
              tone: hc.awake ? 'cyan' : 'muted',
            },
          ],
        };
      }
      const probeRows = _probeRowsMemo.rows;

      const TF = ImGui.TableFlags;
      const TCF = ImGui.TableColumnFlags;
      const embedded = isEmbeddedWindowMode();
      const tblFlags =
        (TF?.Borders ?? 0) |
        (TF?.RowBg ?? 0) |
        (TF?.Resizable ?? 0) |
        (TF?.NoSavedSettings ?? 16) |
        (TF?.SizingStretchProp ?? 24576) |
        (embedded ? (TF?.ScrollX ?? 16777216) : 0);

      withTable(ImGui, 'bt_offsets_tbl', 3, tblFlags, 0, 0, () => {
        uiSortableTableHeader(ImGui, 'bt_off_hdr', [
          {
            id: 'field',
            label: 'Pointer / Field',
            flags: TCF?.WidthFixed ?? 16,
            width: embedded ? 148 : 220,
            sortable: false,
          },
          { id: 'val', label: 'Live Value', flags: TCF?.WidthStretch ?? 8, sortable: false },
          { id: 'cp', label: 'Copy', flags: TCF?.WidthFixed ?? 16, width: 54, sortable: false },
        ]);
        for (let i = 0; i < probeRows.length; i++) {
          const r = probeRows[i];
          ImGui.tableNextRow();
          ImGui.tableSetColumnIndex(0);
          ImGui.text(escImGui(r.label));
          ImGui.tableSetColumnIndex(1);
          statusBadge(ImGui, r.value, r.tone);
          ImGui.tableSetColumnIndex(2);
          if (uiButton(ImGui, `Copy##bt_ocp_${i}`, { variant: 'ghost', tone: 'gold', compact: true, width: 48 })) {
            copyTextSafe(r.copyVal, `Copied ${r.label}`);
          }
        }
      });

      gradientDivider(ImGui, { tone: 'cyan', thickness: 1, spacingY: 6 });
      if (
        uiButton(ImGui, 'Run 6-Channel Offset Audit##bt_audit_run', {
          variant: 'secondary',
          tone: 'cyan',
          compact: true,
          disabled: isPreviewOff,
          tooltip: isPreviewOff
            ? 'Enable Bindings Test to run live memory offset audit.'
            : 'Independently probes 6 PoE2 1.0 memory/API channels (read-only).',
        })
      ) {
        const res = runBindingsOffsetAudit();
        const toastTone =
          res.overall === 'OK'
            ? 'emerald'
            : res.overall === 'WARN'
              ? 'amber'
              : res.overall === 'DRIFT'
                ? 'crimson'
                : 'gold';
        pushToast(
          'Offset Audit',
          `${res.overall} (${res.okCount}/${res.totalChannels || res.channels.length} channels)`,
          toastTone,
          2.6
        );
      }
      if (_offsetAudit) {
        const auditAvailW = getEffectiveAvailWidth(ImGui, 480);
        if (!isEmbeddedWindowMode() && auditAvailW >= 490) ImGui.sameLine(0, 6);
        if (
          uiButton(ImGui, 'Copy Audit Report##bt_audit_cp', {
            variant: 'secondary',
            tone: 'gold',
            compact: true,
          })
        ) {
          copyTextSafe(formatOffsetHealthReport(_offsetAudit), 'Copied Offset Audit');
        }
        ImGui.sameLine(0, 8);
        const overallTone =
          _offsetAudit.overall === 'OK'
            ? 'ok'
            : _offsetAudit.overall === 'WARN'
              ? 'warn'
              : _offsetAudit.overall === 'DRIFT'
                ? 'err'
                : 'muted';
        statusBadge(
          ImGui,
          `${_offsetAudit.overall} (${_offsetAudit.okCount}/${_offsetAudit.totalChannels || _offsetAudit.channels.length})`,
          overallTone
        );
        for (let i = 0; i < _offsetAudit.channels.length; i++) {
          const ch = _offsetAudit.channels[i];
          const chTone =
            ch.status === 'OK' ? 'ok' : ch.status === 'WARN' ? 'warn' : ch.status === 'DRIFT' ? 'err' : 'muted';
          statusBadge(ImGui, String(ch.status || 'SKIP'), chTone);
          ImGui.sameLine(0, 6);
          if (typeof ImGui.textWrapped === 'function') {
            ImGui.textWrapped(escImGui(`${ch.label}: ${ch.detail}`));
          } else {
            ImGui.text(escImGui(`${ch.label}: ${ch.detail}`));
          }
        }
      }
    }
  );
}

function getMemoizedMarkers(m, filterLow) {
  const key = `${_markersVersion}|${filterLow}`;
  if (_markerGroupMemo && _markerGroupMemo.key === key) return _markerGroupMemo;
  const shown = filterLow ? m.filter((x) => `${kindOf(x.path)} ${x.path || ''}`.toLowerCase().includes(filterLow)) : m;
  const sorted = [...shown].sort(compareMarkers);
  const groups = new Map();
  for (let i = 0; i < sorted.length; i++) {
    const x = sorted[i];
    const k = kindOf(x.path);
    let g = groups.get(k);
    if (!g) {
      g = { kind: k, count: 0, sample: '' };
      groups.set(k, g);
    }
    g.count++;
    if (g.count <= 4) {
      const piece = `${pathTail(x.path)}[t${x.iconType}]`;
      g.sample = g.sample ? `${g.sample}, ${piece}` : piece;
    }
  }
  _markerGroupMemo = { key, shown: sorted, groups: Array.from(groups.values()) };
  return _markerGroupMemo;
}

function sectionMarkers(isPreviewOff = false) {
  const api = getPoe2();
  const r = _markers;
  const count = r && r.ok && Array.isArray(r.v) ? r.v.length : 0;

  withAccordion(
    ImGui,
    'bt_acc_markers',
    'getQuestMarkers() -- On-Map MinimapIcon Entities',
    { tone: 'cyan', badge: count, defaultOpen: true },
    () => {
      if (!api || typeof api.getQuestMarkers !== 'function') {
        verdict(false, 'getQuestMarkers is not a function -> OLD dll.');
        return;
      }
      if (isPreviewOff && !r) {
        uiEmptyState(ImGui, 'Preview Paused', 'Enable Bindings Test to poll live minimap markers.', {
          id: 'bt_mk_paused',
          height: 72,
        });
        return;
      }
      if (!r || !r.ok) {
        verdict(false, 'threw: ' + (r ? r.e : 'no data'));
        return;
      }
      const m = Array.isArray(r.v) ? r.v : [];
      const srch = uiSearchBox(
        ImGui,
        '##bt_markers_search',
        _markerFilterQuery,
        'Filter quest markers by metadata path or kind...'
      );
      if (srch.changed) _markerFilterQuery = srch.value;
      const memo = getMemoizedMarkers(m, _markerFilterQuery.trim().toLowerCase());

      if (uiButton(ImGui, 'Dump Console##bt_mk_dump', { variant: 'secondary', tone: 'cyan', compact: true })) {
        dumpMarkers(memo.shown);
      }
      ImGui.sameLine(0, 6);
      if (uiButton(ImGui, 'Copy All Addrs##bt_mk_cpall', { variant: 'secondary', tone: 'gold', compact: true })) {
        copyTextSafe(memo.shown.map((x) => hex(x.address)).join('\n'), 'Copied Marker Addresses');
      }
      ImGui.spacing();

      if (!memo.shown.length) {
        uiEmptyState(ImGui, 'No Markers Matched', 'Enter an area with minimap icons or clear the filter.', {
          id: 'bt_mk_empty',
          height: 72,
        });
        return;
      }

      const TF = ImGui.TableFlags;
      const TCF = ImGui.TableColumnFlags;
      const embedded = isEmbeddedWindowMode();
      const tblFlags =
        (TF?.Borders ?? 0) |
        (TF?.RowBg ?? 0) |
        (TF?.Resizable ?? 0) |
        (TF?.NoSavedSettings ?? 16) |
        (TF?.ScrollY ?? 33554432) |
        (TF?.SizingStretchProp ?? 24576) |
        (embedded ? (TF?.ScrollX ?? 16777216) : 0);

      withTable(ImGui, 'bt_markers_tbl', 5, tblFlags, 0, 220, () => {
        if (typeof ImGui.tableSetupScrollFreeze === 'function') ImGui.tableSetupScrollFreeze(0, 1);
        const sort = uiSortableTableHeader(ImGui, 'bt_mk_sort', [
          { id: 'kind', label: 'Kind', flags: TCF?.WidthFixed ?? 16, width: embedded ? 66 : 78 },
          { id: 'tail', label: 'Entity', flags: TCF?.WidthStretch ?? 8 },
          { id: 'grid', label: 'Grid', flags: TCF?.WidthFixed ?? 16, width: embedded ? 58 : 84 },
          { id: 'addr', label: 'Address', flags: TCF?.WidthFixed ?? 16, width: embedded ? 92 : 108 },
          { id: 'act', label: 'Copy', flags: TCF?.WidthFixed ?? 16, width: embedded ? 44 : 54, sortable: false },
        ]);
        const mkSortKey = `${memo.key}|${sort.colIdx}|${sort.asc ? 1 : 0}`;
        if (!_markersSortMemo || _markersSortMemo.key !== mkSortKey) {
          const enriched = memo.shown.map((x) => ({
            raw: x,
            kind: kindOf(x.path),
            tail: pathTail(x.path) || '?',
            gridDist: Math.hypot(x.gridX || 0, x.gridY || 0),
            addrNum: Number(x.address) || 0,
          }));
          _markersSortMemo = {
            key: mkSortKey,
            rows: sort.sort(enriched, {
              kind: (e) => e.kind,
              tail: (e) => e.tail,
              grid: (e) => e.gridDist,
              addr: (e) => e.addrNum,
            }),
          };
        }
        const sorted = _markersSortMemo.rows;
        const limit = Math.min(sorted.length, 150);
        for (let i = 0; i < limit; i++) {
          const item = sorted[i];
          const x = item.raw;
          const k = item.kind;
          ImGui.tableNextRow();
          ImGui.tableSetColumnIndex(0);
          statusBadge(ImGui, k, k === 'other' ? 'muted' : 'cyan');
          ImGui.tableSetColumnIndex(1);
          ImGui.text(escImGui(`${item.tail} [t${x.iconType ?? 0}]`));
          uiTooltip(ImGui, `${x.path || '(none)'}\nquestId: ${x.questId || '-'}`);
          ImGui.tableSetColumnIndex(2);
          ImGui.textDisabled(`${Math.round(x.gridX || 0)}, ${Math.round(x.gridY || 0)}`);
          ImGui.tableSetColumnIndex(3);
          ImGui.textDisabled(hex(x.address));
          ImGui.tableSetColumnIndex(4);
          if (uiButton(ImGui, `Copy##bt_mcp_${i}`, { variant: 'ghost', tone: 'gold', compact: true, width: 42 })) {
            copyTextSafe(`${hex(x.address)} ${x.path || ''}`.trim(), 'Copied Marker');
          }
        }
      });
    }
  );
}

function sectionTgt(isPreviewOff = false) {
  const api = getPoe2();
  const r = _tgt;
  const locs = r && r.ok && r.v && r.v.locations ? r.v.locations : {};
  const allNames = _tgtAllNames;

  withAccordion(
    ImGui,
    'bt_acc_tgt',
    'getTgtLocations() -- TGT Terrain Features',
    { tone: 'gold', badge: allNames.length },
    () => {
      if (!api || typeof api.getTgtLocations !== 'function') {
        verdict(false, 'not a function -> OLD dll');
        return;
      }
      if (isPreviewOff && !r) {
        uiEmptyState(ImGui, 'Preview Paused', 'Enable Bindings Test to poll live TGT terrain locations.', {
          id: 'bt_tgt_paused',
          height: 70,
        });
        return;
      }
      if (!r || !r.ok) {
        verdict(false, 'threw: ' + (r ? r.e : 'no data'));
        return;
      }
      const showAllMv = getCachedMV(ImGui, 'bt_show_all_tgt', _showAllTgtBool);
      if (uiToggle(ImGui, 'Show All (incl. terrain noise)##tgt', showAllMv, { tone: 'cyan' })) {
        _showAllTgtBool = !!showAllMv.value;
      }
      const memoKey = `${_tgtVersion}|${_showAllTgtBool ? 1 : 0}`;
      let rows;
      if (_tgtMemo && _tgtMemo.key === memoKey) {
        rows = _tgtMemo.rows;
      } else {
        const names = _showAllTgtBool ? allNames : allNames.filter(tgtInteresting);
        rows = names.slice(0, 120).map((nm) => {
          const arr = locs[nm] || [];
          return { name: nm, tail: pathTail(nm), kind: kindOf(nm), count: arr.length, first: arr[0] };
        });
        _tgtMemo = { key: memoKey, rows };
      }
      if (!rows.length) {
        uiEmptyState(ImGui, 'No Interesting TGT Keys', 'Toggle Show All or enter a map with terrain encounters.', {
          id: 'bt_tgt_empty',
          height: 70,
        });
        return;
      }

      const TF = ImGui.TableFlags;
      const TCF = ImGui.TableColumnFlags;
      const tblFlags =
        (TF?.Borders ?? 0) |
        (TF?.RowBg ?? 0) |
        (TF?.NoSavedSettings ?? 16) |
        (TF?.ScrollY ?? 33554432) |
        (TF?.SizingStretchProp ?? 24576);

      withTable(ImGui, 'bt_tgt_tbl', 4, tblFlags, 0, 190, () => {
        const sort = uiSortableTableHeader(ImGui, 'bt_tgt_sort', [
          { id: 'kind', label: 'Kind', flags: TCF?.WidthFixed ?? 16, width: 72 },
          { id: 'name', label: 'TGT Key', flags: TCF?.WidthStretch ?? 8 },
          { id: 'cnt', label: 'Count', flags: TCF?.WidthFixed ?? 16, width: 50 },
          { id: 'cp', label: 'Copy', flags: TCF?.WidthFixed ?? 16, width: 50, sortable: false },
        ]);
        const tgtSortKey = `${memoKey}|${sort.colIdx}|${sort.asc ? 1 : 0}`;
        if (!_tgtSortMemo || _tgtSortMemo.key !== tgtSortKey) {
          _tgtSortMemo = {
            key: tgtSortKey,
            rows: sort.sort(rows, { kind: (x) => x.kind, name: (x) => x.tail, cnt: (x) => x.count }),
          };
        }
        const sorted = _tgtSortMemo.rows;
        for (let i = 0; i < sorted.length; i++) {
          const row = sorted[i];
          ImGui.tableNextRow();
          ImGui.tableSetColumnIndex(0);
          statusBadge(ImGui, row.kind, row.kind === 'other' ? 'muted' : 'cyan');
          ImGui.tableSetColumnIndex(1);
          const coord = row.first ? ` @(${Math.round(row.first.x || 0)},${Math.round(row.first.y || 0)})` : '';
          ImGui.text(escImGui(`${row.tail}${coord}`));
          uiTooltip(ImGui, row.name);
          ImGui.tableSetColumnIndex(2);
          ImGui.text(String(row.count));
          ImGui.tableSetColumnIndex(3);
          if (uiButton(ImGui, `Copy##bt_tcp_${i}`, { variant: 'ghost', tone: 'gold', compact: true, width: 46 })) {
            copyTextSafe(row.name, 'Copied TGT Key');
          }
        }
      });
    }
  );
}

function sectionObjectives(isPreviewOff = false) {
  const api = getPoe2();
  const r = _obj;
  const content = r && r.ok && r.v && Array.isArray(r.v.content) ? r.v.content : [];

  withAccordion(
    ImGui,
    'bt_acc_obj',
    'getMapObjectives() -- Main Objective + Content',
    { tone: 'cyan', badge: content.length, defaultOpen: true },
    () => {
      if (!api || typeof api.getMapObjectives !== 'function') {
        verdict(false, 'not a function -> OLD dll');
        return;
      }
      if (isPreviewOff && !r) {
        uiEmptyState(ImGui, 'Preview Paused', 'Enable Bindings Test to poll live map objectives.', {
          id: 'bt_obj_paused',
          height: 70,
        });
        return;
      }
      if (!r || !r.ok) {
        verdict(false, 'threw: ' + (r ? r.e : 'no data'));
        return;
      }
      const o = r.v;
      if (!o) {
        ImGui.textColored(YEL, 'Native returned null (not in a map)');
        return;
      }
      const main = o.mainObjective || {};
      verdict(true, `Main: "${main.text || ''}" ${main.isCompleted ? '(done)' : ''}`);
      if (!content.length) return;

      const TF = ImGui.TableFlags;
      const TCF = ImGui.TableColumnFlags;
      const tblFlags =
        (TF?.Borders ?? 0) | (TF?.RowBg ?? 0) | (TF?.NoSavedSettings ?? 16) | (TF?.SizingStretchProp ?? 24576);

      withTable(ImGui, 'bt_obj_tbl', 4, tblFlags, 0, 0, () => {
        const sort = uiSortableTableHeader(ImGui, 'bt_obj_sort', [
          { id: 'idx', label: 'Slot', flags: TCF?.WidthFixed ?? 16, width: 48 },
          { id: 'label', label: 'Objective', flags: TCF?.WidthStretch ?? 8 },
          { id: 'status', label: 'Status', flags: TCF?.WidthFixed ?? 16, width: 72 },
          { id: 'cp', label: 'Copy', flags: TCF?.WidthFixed ?? 16, width: 54, sortable: false },
        ]);
        if (
          !_objSortMemo ||
          _objSortMemo.src !== content ||
          _objSortMemo.colIdx !== sort.colIdx ||
          _objSortMemo.asc !== sort.asc
        ) {
          _objSortMemo = {
            src: content,
            colIdx: sort.colIdx,
            asc: sort.asc,
            rows: sort.sort(content, {
              idx: (c) => Number(c.index) || 0,
              label: (c) => c.name || c.id || '',
              status: (c) => (c.isCompleted ? 1 : 0),
            }),
          };
        }
        const sorted = _objSortMemo.rows;
        for (let i = 0; i < sorted.length; i++) {
          const c = sorted[i];
          const label = c.name && c.name !== c.id ? `${c.name} (${c.id})` : c.id || `slot ${c.index}`;
          ImGui.tableNextRow();
          ImGui.tableSetColumnIndex(0);
          ImGui.textDisabled(`#${c.index}`);
          ImGui.tableSetColumnIndex(1);
          ImGui.textColored(c.isCompleted ? GREEN : YEL, escImGui(label));
          const tip = c.isCompleted ? c.completeText : c.objective;
          if (tip) uiTooltip(ImGui, `id=${c.id}\n${tip}`);
          ImGui.tableSetColumnIndex(2);
          statusBadge(ImGui, c.isCompleted ? 'DONE' : 'OPEN', c.isCompleted ? 'ok' : 'warn');
          ImGui.tableSetColumnIndex(3);
          if (uiButton(ImGui, `Copy##bt_oc_${i}`, { variant: 'ghost', tone: 'gold', compact: true, width: 46 })) {
            copyTextSafe(String(c.id || c.name || c.index), 'Copied Objective ID');
          }
        }
      });
    }
  );
}

function sectionContentFullScans(isPreviewOff = false) {
  const api = getPoe2();

  withAccordion(
    ImGui,
    'bt_acc_cfull',
    'Native Full Scans (getMapContentFull / getMapContent)',
    { tone: 'gold' },
    () => {
      if (
        uiButton(ImGui, 'Scan getMapContentFull()##bt_sc_full', {
          variant: 'primary',
          tone: 'gold',
          compact: true,
          disabled: isPreviewOff,
          tooltip: isPreviewOff
            ? 'Enable Bindings Test to run live memory scans.'
            : 'Runs heavy private-heap scan once on demand.',
        })
      ) {
        const ai = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
        if (!POE2Cache.inLoadingTransition && api && isInGameMemorySafe(api) && (!ai || ai.isLoaded !== false)) {
          try {
            _cFull = typeof api.getMapContentFull === 'function' ? api.getMapContentFull() || [] : [];
          } catch (_) {
            _cFull = [];
          }
        }
      }
      ImGui.sameLine(0, 6);
      if (
        uiButton(ImGui, 'Scan getMapContent()##bt_sc_mc', {
          variant: 'secondary',
          tone: 'cyan',
          compact: true,
          disabled: isPreviewOff,
          tooltip: isPreviewOff
            ? 'Enable Bindings Test to run live memory scans.'
            : 'Walks awake+sleeping map content entities once on demand.',
        })
      ) {
        const ai = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
        if (!POE2Cache.inLoadingTransition && api && isInGameMemorySafe(api) && (!ai || ai.isLoaded !== false)) {
          const MC_NOISE = /BossArena|ForceFieldDoor|BossTargetMarker|ArenaBlocker/i;
          try {
            _mcFull =
              typeof api.getMapContent === 'function'
                ? (api.getMapContent() || []).filter((c) => !MC_NOISE.test(c.path || ''))
                : [];
          } catch (_) {
            _mcFull = [];
          }
        }
      }

      if (Array.isArray(_cFull) && _cFull.length > 0) {
        ImGui.spacing();
        const TF = ImGui.TableFlags;
        const TCF = ImGui.TableColumnFlags;
        withTable(
          ImGui,
          'bt_cfull_tbl',
          3,
          (TF?.Borders ?? 0) | (TF?.RowBg ?? 0) | (TF?.NoSavedSettings ?? 16) | (TF?.SizingStretchProp ?? 24576),
          0,
          0,
          () => {
            uiSortableTableHeader(ImGui, 'bt_cfull_hdr', [
              { id: 'name', label: 'Mechanic', flags: TCF?.WidthStretch ?? 8, sortable: false },
              { id: 'vis', label: 'Visibility', flags: TCF?.WidthFixed ?? 16, width: 82, sortable: false },
              { id: 'cp', label: 'Copy', flags: TCF?.WidthFixed ?? 16, width: 54, sortable: false },
            ]);
            for (let i = 0; i < _cFull.length; i++) {
              const c = _cFull[i];
              ImGui.tableNextRow();
              ImGui.tableSetColumnIndex(0);
              ImGui.textColored(c.hidden ? YEL : GREEN, escImGui(`${c.name || c.id} (${c.id || c.index})`));
              ImGui.tableSetColumnIndex(1);
              statusBadge(ImGui, c.hidden ? 'HIDDEN' : 'PANEL', c.hidden ? 'violet' : 'ok');
              ImGui.tableSetColumnIndex(2);
              if (uiButton(ImGui, `Copy##bt_cf_${i}`, { variant: 'ghost', tone: 'gold', compact: true, width: 46 })) {
                copyTextSafe(String(c.id || c.name || ''), 'Copied Content ID');
              }
            }
          }
        );
      }

      if (Array.isArray(_mcFull) && _mcFull.length > 0) {
        ImGui.spacing();
        ImGui.textColored(CYAN, `getMapContent() Entities (${_mcFull.length}):`);
        const limit = Math.min(_mcFull.length, 40);
        for (let i = 0; i < limit; i++) {
          const c = _mcFull[i];
          ImGui.textDisabled(
            escImGui(
              `  ${c.type || '?'}: ${pathTail(c.path)} @(${Math.round(c.gridX || 0)},${Math.round(c.gridY || 0)})`
            )
          );
        }
      }
    }
  );

  withAccordion(ImGui, 'bt_acc_mapinfo', 'Map Info & Mods (UI Panel) + Dev Probes', { tone: 'violet' }, () => {
    if (_mapInfo) {
      if (_mapInfo.info.length) ImGui.text(escImGui(`Area: ${_mapInfo.info.join(' | ')}`));
      ImGui.textColored(CYAN, escImGui(`Content Tags: ${_mapInfo.content.join(', ') || '(none)'}`));
      if (_mapInfo.mods.length) {
        ImGui.textDisabled(`Mods (${_mapInfo.mods.length}):`);
        for (let i = 0; i < _mapInfo.mods.length && i < 20; i++) {
          ImGui.textDisabled(escImGui(`  - ${_mapInfo.mods[i]}`));
        }
      }
    } else {
      ImGui.textDisabled('Map Info panel not available (not in a map).');
    }

    gradientDivider(ImGui, { tone: 'violet', spacingY: 4 });
    const mvDev = getCachedMV(ImGui, 'bt_dev_probes', _devMemoryProbesEnabled);
    if (
      uiToggle(ImGui, 'Enable Console RE Probes##bt_dev_en', mvDev, {
        tone: 'violet',
        desc: 'Exposes manual console dumps (objectives, entity histogram, UI HUD RVAs, slot presence).',
      })
    ) {
      _devMemoryProbesEnabled = !!mvDev.value;
    }
    if (_devMemoryProbesEnabled) {
      const narrow = isEmbeddedWindowMode() || getEffectiveAvailWidth(ImGui, 640) < 560;
      const probeOpts = { variant: 'secondary', compact: true, disabled: isPreviewOff };
      if (uiButton(ImGui, 'Dump Objectives##bt_dp_obj', probeOpts)) dumpObjectives();
      ImGui.sameLine(0, 5);
      if (uiButton(ImGui, 'Entity Scan##bt_dp_ent', probeOpts)) dumpMapEntityScan();
      ImGui.sameLine(0, 5);
      if (uiButton(ImGui, 'HUD RVAs##bt_dp_hud', probeOpts)) dumpMapHud();
      if (!narrow) ImGui.sameLine(0, 5);
      if (uiButton(ImGui, 'Slots##bt_dp_slots', probeOpts)) dumpAllContentSlots();
      ImGui.sameLine(0, 5);
      if (uiButton(ImGui, 'Content-Set##bt_dp_cset', probeOpts)) findContentSet();
      ImGui.sameLine(0, 5);
      if (uiButton(ImGui, 'Presence##bt_dp_pres', probeOpts)) probeSlotPresence();
    }
  });
}

function sectionUiFinder(isPreviewOff = false) {
  withAccordion(
    ImGui,
    'bt_acc_uifind',
    'UI Tree Finder -- Live GameUi Text & Path Search',
    { tone: 'cyan', defaultOpen: true },
    () => {
      const srch = uiSearchBox(
        ImGui,
        '##bt_uifind_search',
        _uiFinderQuery,
        'Enter UI text to search across GameUi tree...'
      );
      if (srch.changed) _uiFinderQuery = srch.value;

      if (
        uiButton(ImGui, 'Find in UI Tree##bt_ui_find', {
          variant: 'primary',
          tone: 'cyan',
          compact: true,
          disabled: isPreviewOff,
        })
      ) {
        runUiFind(_uiFinderQuery);
      }
      ImGui.sameLine(0, 6);
      if (
        uiButton(ImGui, 'Dump ALL Visible Text##bt_ui_all', {
          variant: 'secondary',
          tone: 'gold',
          compact: true,
          disabled: isPreviewOff,
        })
      ) {
        runUiFind('');
      }
      uiHelpMarker(
        ImGui,
        'Walks GameUi children up to 12,000 nodes reading StdWString / TextElement strings with 1-click path copy.',
        {
          sameLine: true,
        }
      );
      ImGui.spacing();

      if (_uiHits === null) {
        uiEmptyState(ImGui, 'Ready to Search GameUi', 'Type a search needle above and click Find in UI Tree.', {
          id: 'bt_ui_idle',
          height: 76,
        });
        return;
      }

      verdict(_uiHits.length > 0, `${_uiHits.length} hit(s) (scanned ${_uiScanned} nodes)`);
      if (!_uiHits.length) return;

      const TF = ImGui.TableFlags;
      const TCF = ImGui.TableColumnFlags;
      const embedded = isEmbeddedWindowMode();
      const tblFlags =
        (TF?.Borders ?? 0) |
        (TF?.RowBg ?? 0) |
        (TF?.Resizable ?? 0) |
        (TF?.NoSavedSettings ?? 16) |
        (TF?.ScrollY ?? 33554432) |
        (TF?.SizingStretchProp ?? 24576) |
        (embedded ? (TF?.ScrollX ?? 16777216) : 0);
      const uiTextMaxPx = Math.max(96, getEffectiveAvailWidth(ImGui, 460) - (embedded ? 215 : 240));

      withTable(ImGui, 'bt_uihits_tbl', 4, tblFlags, 0, 260, () => {
        if (typeof ImGui.tableSetupScrollFreeze === 'function') ImGui.tableSetupScrollFreeze(0, 1);
        const sort = uiSortableTableHeader(ImGui, 'bt_ui_sort', [
          { id: 'path', label: 'Path', flags: TCF?.WidthFixed ?? 16, width: embedded ? 92 : 112 },
          { id: 'vis', label: 'Vis', flags: TCF?.WidthFixed ?? 16, width: embedded ? 46 : 52 },
          { id: 'text', label: 'Text', flags: TCF?.WidthStretch ?? 8 },
          { id: 'cp', label: 'Copy', flags: TCF?.WidthFixed ?? 16, width: embedded ? 48 : 56, sortable: false },
        ]);
        if (
          !_uiSortMemo ||
          _uiSortMemo.src !== _uiHits ||
          _uiSortMemo.colIdx !== sort.colIdx ||
          _uiSortMemo.asc !== sort.asc
        ) {
          const enriched = _uiHits.map((h) => ({
            raw: h,
            pathKey: h.path.join(','),
            pathStr: `[${h.path.join(',')}]`,
          }));
          _uiSortMemo = {
            src: _uiHits,
            colIdx: sort.colIdx,
            asc: sort.asc,
            rows: sort.sort(enriched, {
              path: (e) => e.pathKey,
              vis: (e) => (e.raw.visible ? 0 : 1),
              text: (e) => e.raw.text,
            }),
          };
        }
        const sorted = _uiSortMemo.rows;
        for (let i = 0; i < sorted.length; i++) {
          const entry = sorted[i];
          const h = entry.raw;
          const pathStr = entry.pathStr;
          ImGui.tableNextRow();
          ImGui.tableSetColumnIndex(0);
          ImGui.textColored(h.visible ? CYAN : GRAY, escImGui(pathStr));
          ImGui.tableSetColumnIndex(1);
          statusBadge(ImGui, h.visible ? 'VIS' : 'HID', h.visible ? 'ok' : 'muted');
          ImGui.tableSetColumnIndex(2);
          ImGui.text(escImGui(fitTextToWidth(ImGui, h.text, uiTextMaxPx)));
          uiTooltip(ImGui, `addr ${hex(h.addr)} off=0x${h.off.toString(16)}\n${h.text}`);
          ImGui.tableSetColumnIndex(3);
          if (uiButton(ImGui, `Copy##bt_ucp_${i}`, { variant: 'ghost', tone: 'gold', compact: true, width: 44 })) {
            copyTextSafe(`${pathStr} off=0x${h.off.toString(16)} addr=${hex(h.addr)}`, 'Copied UI Hit');
          }
        }
      });
    }
  );
}

function onDrawUI() {
  if (typeof Plugins !== 'undefined' && typeof Plugins.isUiVisible === 'function' && !Plugins.isUiVisible()) {
    return;
  }
  setStandaloneWindowHints(ImGui, {
    size: { x: 720, y: 700 },
    pos: { x: 40, y: 40 },
    cond: ImGui.Cond?.FirstUseEver ?? 4,
  });

  withTheme(ImGui, () => {
    withWindow(ImGui, 'Map Markers & Bindings Diagnostic', null, ImGui.WindowFlags.None, () => {
      const embedded = isEmbeddedWindowMode();
      const isPreviewOff = embedded && hasSuiteModule(PLUGIN_NAME) && !isSuiteModuleEnabled(PLUGIN_NAME);
      const api = getPoe2();
      const rebuilt = !!(api && typeof api.nowMicros === 'function');
      const mod = isPreviewOff ? { base: 0, size: 0 } : getModuleInfo(api);
      const player = isPreviewOff || !isAreaMemoryReady(api) ? null : safe(() => POE2Cache.getLocalPlayer()).v;

      if (!embedded) {
        gradientHeaderBar(ImGui, 'Bindings & Offset Diagnostics', {
          tone: rebuilt ? 'gold' : 'err',
          badge: isPreviewOff ? 'PREVIEW' : rebuilt ? 'DLL READY' : 'OLD DLL',
          badgeTone: isPreviewOff ? 'muted' : rebuilt ? 'ok' : 'err',
        });
        const docked =
          typeof Plugins !== 'undefined' && typeof Plugins.isDocked === 'function' && Plugins.isDocked(PLUGIN_NAME);
        if (dockButton(ImGui, docked ? 'Undock' : 'Dock', docked)) {
          try {
            if (docked) Plugins.undock(PLUGIN_NAME);
            else Plugins.dock(PLUGIN_NAME);
          } catch (_) {}
        }
        ImGui.sameLine(0, 6);
      }
      if (
        uiButton(ImGui, 'Refresh Tab##bt_ref', {
          variant: 'secondary',
          tone: 'cyan',
          compact: true,
          disabled: isPreviewOff,
        })
      ) {
        refresh(true, _activeDiagTab);
      }
      ImGui.sameLine(0, 6);
      if (
        uiButton(ImGui, 'Dump Snapshot##bt_dump', {
          variant: 'secondary',
          tone: 'gold',
          compact: true,
          disabled: isPreviewOff,
        })
      ) {
        dumpSnapshot();
      }
      ImGui.sameLine(0, 6);
      statusBadge(
        ImGui,
        isPreviewOff ? 'PAUSED' : POE2Cache.inLoadingTransition ? 'LOADING' : player ? 'IN GAME' : 'STANDBY',
        isPreviewOff ? 'muted' : POE2Cache.inLoadingTransition ? 'warn' : player ? 'ok' : 'warn'
      );

      ImGui.spacing();
      uiKpiStrip(ImGui, 'bt_kpi', [
        { label: 'Host DLL', value: rebuilt ? 'READY' : 'OLD', tone: rebuilt ? 'ok' : 'err' },
        { label: 'Module Base', value: mod.base ? hex(mod.base) : 'N/A', tone: mod.base ? 'cyan' : 'muted' },
        { label: 'Active Tab', value: _activeDiagTab.toUpperCase(), tone: 'gold' },
        { label: 'UI Hits', value: _uiHits ? String(_uiHits.length) : '-', tone: 'violet' },
      ]);

      ImGui.spacing();
      _activeDiagTab = String(
        segmentedTabs(ImGui, 'bt_diag_tabs', DIAG_TABS, _activeDiagTab, { tone: 'gold', height: 28 })
      );
      ImGui.spacing();

      if (!isPreviewOff) {
        refresh(false, _activeDiagTab);
      }

      if (_activeDiagTab === 'offsets') {
        sectionOffsetsProbe(isPreviewOff);
      } else if (_activeDiagTab === 'markers') {
        sectionMarkers(isPreviewOff);
        ImGui.spacing();
        sectionTgt(isPreviewOff);
      } else if (_activeDiagTab === 'content') {
        sectionObjectives(isPreviewOff);
        ImGui.spacing();
        sectionContentFullScans(isPreviewOff);
      } else {
        sectionUiFinder(isPreviewOff);
      }
    });
  });
}

export const bindingsTestPlugin = {
  onDrawUI,
  onEnable() {
    resetDiagnosticCaches();
    if (!_areaSub && typeof POE2Cache.onAreaChange === 'function') {
      _areaSub = POE2Cache.onAreaChange(() => {
        resetDiagnosticCaches();
      });
    }
    console.log('[MARKERS] enabled');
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
    resetDiagnosticCaches();
    console.log('[MARKERS] disabled');
  },
  _internal: {
    compareMarkers,
    buildSlotMask,
    getModuleInfo,
    hoverCheckSafe,
    findInUiTree,
    dumpMapHud,
    dumpAllContentSlots,
    findContentSet,
    probeSlotPresence,
    kindOf,
    tgtInteresting,
    runBindingsOffsetAudit,
    refresh,
    setActiveTab: (t) => {
      _activeDiagTab = String(t);
    },
    getState: () => ({
      markers: _markers,
      tgt: _tgt,
      obj: _obj,
      uiHits: _uiHits,
      offsetAudit: _offsetAudit,
      activeTab: _activeDiagTab,
    }),
    resetDiagnosticCaches,
  },
};

console.log('[MapMarkers] Plugin loaded (Runic v4; disabled by default)');
