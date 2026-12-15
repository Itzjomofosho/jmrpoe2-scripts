import {
  CHARACTER_PASSIVE_COUNT,
  ATLAS_PASSIVE_COUNT,
  lookupPassiveNode,
  isKnownPassiveNodeId,
  searchPassiveNodes,
  encodeSkillTreeUrl,
  parseSkillTreeInput,
  getCharacterPassiveNeighbors,
  isCharacterAttributePassive,
  getCharacterPassiveAscendancy,
  isCharacterMultipleChoicePassive,
  CHARACTER_PASSIVE_ROOTS,
  ATTRIBUTE_CHOICE_NODE_IDS,
} from './generated/poe2_passive_tree_index.js';
import { POE2Cache } from './poe2_cache.js';
import {
  OFFSETS,
  getGameUi,
  isInGameMemorySafe,
  isUserPtr,
  r64,
  ru32,
  findControlByName,
  readControlName,
  readAllocatedPassiveNodeIds,
  readPassiveTreeNodeGraphId,
  readStdWString,
  decodeCaesar29,
} from './core/offsets.js';
import { isEmbeddedWindowMode, onSessionReset } from './core/unified_menu_host.js';
import { createSafeStore } from './core/safe_store.js';
import { buildAllocatePassivePacket, sendPacketSafe } from './core/packets.js';
import { isNonMapArea } from './generated/world_areas_db.js';
import {
  PALETTE,
  colorToU32,
  escImGui,
  rawDrawText,
  getPersistentMV,
  getEffectiveAvailWidth,
  clampWindowToViewport,
  reserveHudSlot,
  withTheme,
  withWindow,
  setStandaloneWindowHints,
  withCard,
  withChild,
  withTable,
  gradientHeaderBar,
  gradientDivider,
  sectionHeader,
  statusBadge,
  segmentedTabs,
  dockButton,
  uiKpiStrip,
  uiChipGroup,
  uiButton,
  uiConfirmButton,
  uiToggle,
  uiTextInput,
  uiSearchBox,
  uiEmptyState,
  uiHelpMarker,
  uiWrappedText,
  naturalCompare,
} from './core/imgui_theme.js';

const PLUGIN_NAME = 'passive_tree_planner';
export const WEAPON_SET_PASSIVE_BUDGET = 24;

const DEFAULT_STORE = Object.freeze({
  activeTreeType: 'character',
  characterPlan: [],
  characterAllocated: [],
  weaponSetMap: {},
  atlasPlan: [],
  atlasAllocated: [],
  planTitle: 'My PoE2 1.0 Build',
  defaultAttributeChoice: 'auto',
});

export const ATTRIBUTE_CHOICE_DEFAULT_OPTIONS = Object.freeze(['auto', 'strength', 'dexterity', 'intelligence', 'off']);

const _store = createSafeStore({
  path: '../../data/passive_tree_planner.json',
  debounceMs: 400,
  defaults: {
    ...DEFAULT_STORE,
    characterPlan: [],
    characterAllocated: [],
    weaponSetMap: {},
    atlasPlan: [],
    atlasAllocated: [],
  },
});

let _state = {
  ...DEFAULT_STORE,
  characterPlan: [],
  characterAllocated: [],
  weaponSetMap: {},
  atlasPlan: [],
  atlasAllocated: [],
};
let _initialized = false;
let _lastFeedback = '';
let _lastFeedbackTone = 'info';
let _planRevision = 0;
const _planSummaryMemo = new Map();
const _planSetMemo = new Map();
let _wsCountsMemoRev = -1;
let _wsCountsMemo = null;
const _nodeSearchMemo = new Map();
let _quarantinedPlan = null;
let _treePanelOpenType = null;
let _treePanelScanAt = 0;
let _lastAutoAllocAt = 0;
let _lastAutoAllocNodeId = 0;
let _lastAutoAllocSentAt = 0;
const _failedAutoAllocNodes = new Map();
const AUTO_ALLOC_BACKOFF_BASE_MS = 5000;
const AUTO_ALLOC_BACKOFF_MAX_MS = 120000;
let _autoAllocLastPoints = -1;
const _ATTRIBUTE_CHOICE_ID_SET = new Set(Object.values(ATTRIBUTE_CHOICE_NODE_IDS));
const _ptpP0 = { x: 0, y: 0 };
const _ptpP1 = { x: 0, y: 0 };
const PTP_HUD_BG_U32 = colorToU32(0.05, 0.06, 0.09, 0.92);
const PTP_HUD_BORDER_U32 = colorToU32(PALETTE.goldBright);
const PTP_HUD_CYAN_U32 = colorToU32(PALETTE.cyan);
const PTP_HUD_TEXT_U32 = colorToU32(PALETTE.textPrimary);
const PTP_HUD_MUTED_U32 = colorToU32(PALETTE.textSecondary);

export function getQuarantinedPlan() {
  return _quarantinedPlan
    ? {
        ..._quarantinedPlan,
        nodeIds: _quarantinedPlan.nodeIds.slice(),
        unknownIds: _quarantinedPlan.unknownIds.slice(),
      }
    : null;
}

export function clearQuarantinedPlan() {
  _quarantinedPlan = null;
}

const TREE_TYPE_CHIPS = [
  { id: 'character', label: 'Character Tree', tone: 'gold' },
  { id: 'atlas', label: 'Atlas Tree', tone: 'cyan' },
];

const CHAR_KIND_CHIPS = [
  { id: 'all', label: 'All', tone: 'gold' },
  { id: 'keystone', label: 'Keystones', tone: 'crimson' },
  { id: 'notable', label: 'Notables', tone: 'emerald' },
  { id: 'ascendancy', label: 'Ascendancy', tone: 'violet' },
  { id: 'jewel', label: 'Jewels', tone: 'cyan' },
];

const ATLAS_SUBTREE_CHIPS = [
  { id: 'all', label: 'All', tone: 'gold' },
  { id: 'Core', label: 'Core', tone: 'cyan' },
  { id: 'Breach', label: 'Breach', tone: 'violet' },
  { id: 'Delirium', label: 'Delirium', tone: 'muted' },
  { id: 'Expedition', label: 'Expedition', tone: 'amber' },
  { id: 'Ritual', label: 'Ritual', tone: 'crimson' },
  { id: 'Abyss', label: 'Abyss', tone: 'emerald' },
  { id: 'Incursion', label: 'Incursion', tone: 'gold' },
];

function ensureInit() {
  if (_initialized) return;
  _initialized = true;
  try {
    const loaded = _store.load();
    if (loaded && typeof loaded === 'object') {
      _state = {
        ...DEFAULT_STORE,
        ...loaded,
        characterPlan: Array.isArray(loaded.characterPlan) ? loaded.characterPlan.map(Number).filter((n) => n > 0) : [],
        characterAllocated: Array.isArray(loaded.characterAllocated)
          ? loaded.characterAllocated.map(Number).filter((n) => n > 0)
          : [],
        weaponSetMap:
          loaded.weaponSetMap && typeof loaded.weaponSetMap === 'object' && !Array.isArray(loaded.weaponSetMap)
            ? { ...loaded.weaponSetMap }
            : {},
        atlasPlan: Array.isArray(loaded.atlasPlan) ? loaded.atlasPlan.map(Number).filter((n) => n > 0) : [],
        atlasAllocated: Array.isArray(loaded.atlasAllocated)
          ? loaded.atlasAllocated.map(Number).filter((n) => n > 0)
          : [],
      };
    }
  } catch (_) {}
  _planRevision++;
  _planSummaryMemo.clear();
  _planSetMemo.clear();
  _wsCountsMemoRev = -1;
  _wsCountsMemo = null;
}

function persistState() {
  _planRevision++;
  _planSummaryMemo.clear();
  _planSetMemo.clear();
  _wsCountsMemoRev = -1;
  _wsCountsMemo = null;
  try {
    _store.save({
      ..._state,
      characterPlan: _state.characterPlan.slice(),
      characterAllocated: _state.characterAllocated.slice(),
      weaponSetMap: { ...(_state.weaponSetMap || {}) },
      atlasPlan: _state.atlasPlan.slice(),
      atlasAllocated: _state.atlasAllocated.slice(),
    });
  } catch (_) {}
}

function getPlanKeys(treeType) {
  return treeType === 'atlas'
    ? { planKey: 'atlasPlan', allocKey: 'atlasAllocated' }
    : { planKey: 'characterPlan', allocKey: 'characterAllocated' };
}

export function extractPobXmlSpecNodes(rawInput, opts = {}) {
  const s = String(rawInput || '').trim();
  if (!/<Spec\b/i.test(s)) return null;

  const specs = [];
  const specRx = /<Spec\b([^>]*)>/gi;
  let m;
  while ((m = specRx.exec(s)) !== null) {
    const attrs = m[1] || '';
    const tvMatch = /\btreeVersion\s*=\s*["']([^"']*)["']/i.exec(attrs);
    const nodesMatch = /\bnodes\s*=\s*["']([^"']*)["']/i.exec(attrs);
    specs.push({
      treeVersion: tvMatch ? tvMatch[1].trim() : '',
      nodesRaw: nodesMatch ? nodesMatch[1].trim() : '',
    });
  }
  if (specs.length === 0) return null;

  let chosen;
  const activeMatch = /<Tree\b[^>]*\bactiveSpec\s*=\s*["']([^"']*)["']/i.exec(s);
  const activeRaw = activeMatch ? activeMatch[1].trim() : '';
  if (!activeRaw && specs.length === 1) {
    chosen = specs[0];
  } else {
    const idx = parseInt(activeRaw, 10);
    if (!Number.isInteger(idx) || idx < 1 || idx > specs.length) {
      return {
        ok: false,
        error: `Ambiguous PoB2 XML: activeSpec must select a Spec from 1 to ${specs.length} (got "${activeRaw || 'missing'}").`,
      };
    }
    chosen = specs[idx - 1];
  }

  const forceImport = Boolean(opts && opts.forceImport === true);
  if (!chosen.treeVersion && !forceImport) {
    return {
      ok: false,
      missingTreeVersion: true,
      treeVersion: '',
      nodesRaw: chosen.nodesRaw,
      error: 'PoB2 XML <Spec> is missing treeVersion (expected "1_0"). Use Force Import to override.',
    };
  }
  if (chosen.treeVersion && !/^1[_.]0(?:[._]\d+)*$/i.test(chosen.treeVersion) && !forceImport) {
    return {
      ok: false,
      treeVersion: chosen.treeVersion,
      nodesRaw: chosen.nodesRaw,
      error: `PoB2 XML treeVersion "${chosen.treeVersion}" does not match PoE2 1.0 ("1_0").`,
    };
  }

  return {
    ok: true,
    treeVersion: chosen.treeVersion || 'forced',
    nodesRaw: chosen.nodesRaw,
  };
}

export function auditPlanAgainstTree1_0(nodeIds, treeType = 'character') {
  const list = Array.isArray(nodeIds) ? nodeIds : [];
  let resolvedCount = 0;
  const validIds = [];
  const unknownIds = [];
  for (let i = 0; i < list.length; i++) {
    const id = Number(list[i]);
    if (lookupPassiveNode(id, treeType)) {
      resolvedCount++;
      validIds.push(id);
    } else if (isKnownPassiveNodeId(id, treeType)) {
      validIds.push(id);
    } else {
      unknownIds.push(id);
    }
  }
  const possibleVersionMismatch = treeType === 'character' && list.length >= 5 && resolvedCount === 0;
  let warning = '';
  if (possibleVersionMismatch) {
    const unkSuffix = unknownIds.length > 0 ? ` (${unknownIds.length} invalid/removed in PoE2 1.0)` : '';
    warning = `0/${list.length} nodes matched PoE2 1.0 keystones/notables${unkSuffix} (possible pre-1.0 or PoE1 tree URL).`;
  } else if (unknownIds.length > 0) {
    const preview = unknownIds.slice(0, 5).join(', ');
    const label = treeType === 'atlas' ? 'Atlas' : 'Character';
    warning = `${unknownIds.length} unknown ${label} node ID(s) absent from PoE2 1.0 tree (${preview}${unknownIds.length > 5 ? ', ...' : ''}).`;
  }
  return {
    resolvedCount,
    validIds,
    unknownIds,
    possibleVersionMismatch,
    warning,
  };
}

export function importSkillTreePlan(rawInput, fallbackTreeType = 'character', opts = {}) {
  ensureInit();
  const forceImport = Boolean(opts && opts.forceImport === true);
  const rejectUnknown = Boolean(opts && opts.rejectUnknown === true);
  let effectiveInput = String(rawInput || '').trim();
  let treeVersion = '';

  const xmlRes = extractPobXmlSpecNodes(effectiveInput, { forceImport });
  if (xmlRes) {
    if (!xmlRes.ok) {
      _lastFeedback = xmlRes.error || 'Invalid PoB2 XML <Spec>';
      _lastFeedbackTone = 'err';
      if (xmlRes.nodesRaw) {
        const previewParsed = parseSkillTreeInput(xmlRes.nodesRaw, fallbackTreeType);
        _quarantinedPlan = {
          rawInput: String(rawInput || ''),
          treeType: previewParsed.ok ? previewParsed.treeType : fallbackTreeType,
          nodeIds: previewParsed.ok ? Array.from(new Set(previewParsed.nodeIds)) : [],
          unknownIds: [],
          reason: _lastFeedback,
        };
      }
      return {
        ok: false,
        quarantined: Boolean(xmlRes.nodesRaw),
        missingTreeVersion: Boolean(xmlRes.missingTreeVersion),
        error: _lastFeedback,
        count: 0,
        resolvedCount: 0,
        unknownIds: [],
        treeVersion: xmlRes.treeVersion || '',
        treeType: fallbackTreeType,
      };
    }
    treeVersion = xmlRes.treeVersion || '';
    effectiveInput = xmlRes.nodesRaw;
  }

  const parsed = parseSkillTreeInput(effectiveInput, fallbackTreeType);
  if (!parsed.ok) {
    _lastFeedback = parsed.error || 'Invalid skill tree URL or node list';
    _lastFeedbackTone = 'err';
    return {
      ok: false,
      quarantined: false,
      error: _lastFeedback,
      count: 0,
      resolvedCount: 0,
      unknownIds: [],
      treeVersion,
      treeType: fallbackTreeType,
    };
  }

  const treeType = parsed.treeType;
  const uniqueNodeIds = Array.from(new Set(parsed.nodeIds));
  const audit = auditPlanAgainstTree1_0(uniqueNodeIds, treeType);

  const mustQuarantine =
    !forceImport &&
    (audit.possibleVersionMismatch ||
      (uniqueNodeIds.length > 0 && audit.validIds.length === 0) ||
      (rejectUnknown && audit.unknownIds.length > 0));
  if (mustQuarantine) {
    _quarantinedPlan = {
      rawInput: String(rawInput || ''),
      treeType,
      nodeIds: uniqueNodeIds,
      unknownIds: audit.unknownIds.slice(),
      reason: audit.warning || 'No valid PoE2 1.0 passive node IDs found.',
    };
    _lastFeedback = `Quarantined ${treeType} plan (existing plan preserved): ${_quarantinedPlan.reason}`;
    _lastFeedbackTone = 'err';
    return {
      ok: false,
      quarantined: true,
      error: _quarantinedPlan.reason,
      count: 0,
      resolvedCount: audit.resolvedCount,
      unknownIds: audit.unknownIds,
      possibleVersionMismatch: audit.possibleVersionMismatch,
      warning: audit.warning,
      treeVersion,
      treeType,
      nodeIds: uniqueNodeIds,
    };
  }

  const acceptedNodeIds = forceImport ? uniqueNodeIds : audit.validIds;
  if (!forceImport && audit.unknownIds.length > 0) {
    _quarantinedPlan = {
      rawInput: String(rawInput || ''),
      treeType,
      nodeIds: uniqueNodeIds,
      unknownIds: audit.unknownIds.slice(),
      reason: audit.warning,
    };
  } else {
    _quarantinedPlan = null;
  }

  const { planKey, allocKey } = getPlanKeys(treeType);
  _state.activeTreeType = treeType;
  _state[planKey] = acceptedNodeIds;
  const validSet = new Set(acceptedNodeIds);
  _state[allocKey] = _state[allocKey].filter((id) => validSet.has(id));
  if (treeType === 'character' && _state.weaponSetMap && typeof _state.weaponSetMap === 'object') {
    for (const k of Object.keys(_state.weaponSetMap)) {
      if (!validSet.has(Number(k))) delete _state.weaponSetMap[k];
    }
  }
  persistState();

  if (audit.warning) {
    _lastFeedback = `Imported ${acceptedNodeIds.length} ${treeType} nodes -- WARN: ${audit.warning}`;
    _lastFeedbackTone = 'warn';
  } else {
    _lastFeedback = `Imported ${acceptedNodeIds.length} ${treeType} nodes (${audit.resolvedCount} keystones/notables/atlas resolved).`;
    _lastFeedbackTone = 'ok';
  }
  return {
    ok: true,
    quarantined: false,
    count: acceptedNodeIds.length,
    resolvedCount: audit.resolvedCount,
    unknownIds: audit.unknownIds,
    possibleVersionMismatch: audit.possibleVersionMismatch,
    warning: audit.warning,
    treeVersion,
    treeType,
    nodeIds: acceptedNodeIds,
  };
}

export function forceImportQuarantinedPlan() {
  if (!_quarantinedPlan) return { ok: false, error: 'No quarantined plan pending.' };
  const pending = _quarantinedPlan;
  return importSkillTreePlan(pending.rawInput, pending.treeType, { forceImport: true });
}

export function addNodeToPlan(hash, treeType = 'character') {
  ensureInit();
  const h = Number(hash);
  if (!Number.isInteger(h) || h <= 0) return false;
  const { planKey } = getPlanKeys(treeType);
  if (!_state[planKey].includes(h)) {
    _state[planKey].push(h);
    persistState();
    return true;
  }
  return false;
}

export function removeNodeFromPlan(hash, treeType = 'character') {
  ensureInit();
  const h = Number(hash);
  const { planKey, allocKey } = getPlanKeys(treeType);
  const before = _state[planKey].length;
  _state[planKey] = _state[planKey].filter((x) => x !== h);
  _state[allocKey] = _state[allocKey].filter((x) => x !== h);
  if (_state[planKey].length !== before) {
    if (treeType !== 'atlas' && _state.weaponSetMap) {
      delete _state.weaponSetMap[String(h)];
    }
    persistState();
    return true;
  }
  return false;
}

export function buildNextPlannedNodesRegex(treeType = _state.activeTreeType, maxNodes = 8, maxLen = 250) {
  ensureInit();
  const type = treeType === 'atlas' ? 'atlas' : 'character';
  const { planKey, allocKey } = getPlanKeys(type);
  const plan = Array.isArray(_state[planKey]) ? _state[planKey] : [];
  const allocSet = new Set(Array.isArray(_state[allocKey]) ? _state[allocKey] : []);

  const remaining = [];
  for (let i = 0; i < plan.length; i++) {
    const id = plan[i];
    if (allocSet.has(id)) continue;
    const meta = lookupPassiveNode(id, type);
    const name = String(meta?.name || '').trim();
    if (!name) continue;
    const isKs = meta?.kind === 'keystone' || Boolean(meta?.isKeystone);
    const isAsc =
      meta?.kind === 'ascendancy' ||
      (type === 'character' && Boolean(meta?.group) && meta.group !== 'Core') ||
      Boolean(meta?.isAscendancy || meta?.ascendancy);
    const isNot = meta?.kind === 'notable' || Boolean(meta?.isNotable);
    const isJwl = meta?.kind === 'jewel';
    const prio = isKs ? 4 : isAsc ? 3 : isNot || isJwl ? 2 : 1;
    const kind = isKs ? 'KS' : isAsc ? 'ASC' : isNot ? 'NOT' : isJwl ? 'JWL' : 'NODE';
    remaining.push({ id, name, prio, kind });
  }
  remaining.sort((a, b) => b.prio - a.prio);

  const picked = [];
  const seenNames = new Set();
  let regex = '';
  for (let i = 0; i < remaining.length && picked.length < maxNodes; i++) {
    const nm = remaining[i].name;
    const key = nm.toLowerCase();
    if (seenNames.has(key)) continue;
    seenNames.add(key);
    const escaped = nm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const token = `^${escaped}$`;
    const candidate = regex ? `${regex}|${token}` : token;
    if (candidate.length > maxLen) break;
    regex = candidate;
    picked.push(remaining[i]);
  }
  return { treeType: type, regex, nodes: picked, remainingCount: remaining.length };
}

export function cycleNodeWeaponSet(hash) {
  ensureInit();
  const h = Number(hash);
  if (!Number.isInteger(h) || h <= 0) return 0;
  if (!_state.weaponSetMap || typeof _state.weaponSetMap !== 'object') _state.weaponSetMap = {};
  const key = String(h);
  const cur = Number(_state.weaponSetMap[key]) || 0;
  const next = (cur + 1) % 3;
  if (next === 0) delete _state.weaponSetMap[key];
  else _state.weaponSetMap[key] = next;
  persistState();
  return next;
}

export function computePassivePointSpend(allocations, nodeMetaLookup = null) {
  const entries = [];
  if (allocations instanceof Map) {
    for (const [id, set] of allocations.entries()) entries.push([Number(id), Number(set) || 0]);
  } else if (Array.isArray(allocations)) {
    for (let i = 0; i < allocations.length; i++) {
      const a = allocations[i];
      if (!a) continue;
      entries.push([Number(a.id ?? a.hash), Number(a.weaponSet ?? a.set) || 0]);
    }
  } else if (allocations && typeof allocations === 'object') {
    for (const key in allocations) {
      if (Object.prototype.hasOwnProperty.call(allocations, key)) {
        entries.push([Number(key), Number(allocations[key]) || 0]);
      }
    }
  }

  const lookup = typeof nodeMetaLookup === 'function' ? nodeMetaLookup : (id) => lookupPassiveNode(id, 'character');
  let total = 0;
  let onSets = 0;
  let ws1 = 0;
  let ws2 = 0;
  let ascendancy = 0;
  let ascendancyFree = 0;
  let ascendancyOptions = 0;
  let options = 0;
  let grantedPassive = 0;
  let grantedWeaponSet = 0;

  for (let i = 0; i < entries.length; i++) {
    const id = entries[i][0];
    const set = entries[i][1];
    if (!Number.isFinite(id)) continue;
    total++;
    if (set === 1) {
      onSets++;
      ws1++;
    } else if (set === 2) {
      onSets++;
      ws2++;
    }
    const meta = lookup(id);
    if (!meta) continue;
    grantedPassive += Number(meta.points ?? meta.skillPointsGranted) || 0;
    grantedWeaponSet += Number(meta.weaponPoints ?? meta.weaponPointsGranted) || 0;
    const isAsc = Boolean(
      meta.isAscendancy ||
      meta.ascendancy != null ||
      meta.kind === 'ascendancy' ||
      (meta.treeType !== 'atlas' && typeof meta.group === 'string' && meta.group.length > 0)
    );
    const isOption = Boolean(meta.option || meta.isMultipleChoiceOption);
    const isFree = Boolean(meta.free || meta.isAscendancyStart || meta.ascStart);
    if (isAsc) {
      ascendancy++;
      if (isFree) ascendancyFree++;
      if (isOption) ascendancyOptions++;
    } else if (isOption) {
      options++;
    }
  }

  const largestSet = Math.max(ws1, ws2);
  const passiveSpent = Math.max(0, total - onSets + largestSet - ascendancy - options);
  const ascendancySpent = Math.max(0, ascendancy - ascendancyFree - ascendancyOptions);
  return {
    total,
    mainNodes: Math.max(0, total - onSets - ascendancy),
    ws1,
    ws2,
    passiveSpent,
    weaponSetSpent: largestSet,
    ascendancySpent,
    grantedPassive,
    grantedWeaponSet,
  };
}

function _bfsReachableNodes(roots, adjacencyMap, allowedFn) {
  const seen = new Set();
  const visited = new Set();
  const queue = [];
  for (let i = 0; i < roots.length; i++) {
    const r = Number(roots[i]);
    if (!Number.isFinite(r) || visited.has(r)) continue;
    visited.add(r);
    queue.push(r);
  }
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    const adj = adjacencyMap instanceof Map ? adjacencyMap.get(cur) : adjacencyMap?.[cur];
    if (!Array.isArray(adj)) continue;
    for (let i = 0; i < adj.length; i++) {
      const next = Number(adj[i]);
      if (!Number.isFinite(next) || visited.has(next) || !allowedFn(next)) continue;
      visited.add(next);
      seen.add(next);
      queue.push(next);
    }
  }
  return seen;
}

export function validatePassiveTreeConnectivity(allocations, adjacencyMap, classRoots, opts = null) {
  const known = new Map();
  const hasAdj = (id) =>
    adjacencyMap instanceof Map
      ? adjacencyMap.has(id)
      : Boolean(adjacencyMap && Object.prototype.hasOwnProperty.call(adjacencyMap, id));
  if (allocations instanceof Map) {
    for (const [id, set] of allocations.entries()) {
      const n = Number(id);
      if (hasAdj(n)) known.set(n, Number(set) || 0);
    }
  } else if (allocations && typeof allocations === 'object') {
    for (const key in allocations) {
      if (Object.prototype.hasOwnProperty.call(allocations, key)) {
        const n = Number(key);
        if (hasAdj(n)) known.set(n, Number(allocations[key]) || 0);
      }
    }
  }

  const metaFn = typeof opts?.nodeMetaLookup === 'function' ? opts.nodeMetaLookup : null;
  const getAsc = (id) => {
    const m = metaFn ? metaFn(id) : null;
    return m && m.ascendancy !== undefined ? m.ascendancy : null;
  };
  const roots = Array.isArray(classRoots) ? classRoots : [];
  const reached = new Set();

  const mainReached = _bfsReachableNodes(
    roots,
    adjacencyMap,
    (g) => known.has(g) && known.get(g) === 0 && getAsc(g) === null
  );
  for (const g of mainReached) reached.add(g);

  const sets = new Set();
  for (const s of known.values()) {
    if (s === 1 || s === 2) sets.add(s);
  }
  for (const s of sets) {
    const wsReached = _bfsReachableNodes(
      roots,
      adjacencyMap,
      (g) => known.has(g) && (known.get(g) === 0 || known.get(g) === s) && getAsc(g) === null
    );
    for (const g of wsReached) {
      if (known.get(g) === s) reached.add(g);
    }
  }

  const ascStarts = Array.isArray(opts?.ascendancyStarts) ? opts.ascendancyStarts : [];
  const ownAsc = opts?.ascendancyId ?? null;
  if (ascStarts.length > 0 && ownAsc !== null) {
    for (let i = 0; i < ascStarts.length; i++) {
      const st = Number(ascStarts[i]);
      if (known.has(st)) reached.add(st);
    }
    const ascReached = _bfsReachableNodes(ascStarts, adjacencyMap, (g) => known.has(g) && getAsc(g) === ownAsc);
    for (const g of ascReached) reached.add(g);
  }

  const unconnectedIds = [];
  for (const g of known.keys()) {
    if (!reached.has(g)) unconnectedIds.push(g);
  }
  return {
    connected: unconnectedIds.length === 0,
    unconnectedIds,
    reachedCount: reached.size,
  };
}

export function getWeaponSetCounts() {
  ensureInit();
  if (_wsCountsMemo && _wsCountsMemoRev === _planRevision) {
    return { ..._wsCountsMemo };
  }
  const planSet = new Set(_state.characterPlan || []);
  const wsMap = _state.weaponSetMap || {};
  const allocs = new Map();
  for (const h of planSet) {
    allocs.set(h, Number(wsMap[String(h)]) || 0);
  }
  const spend = computePassivePointSpend(allocs);
  _wsCountsMemo = {
    ws1: spend.ws1,
    ws2: spend.ws2,
    mainNodes: spend.mainNodes,
    passiveSpent: spend.passiveSpent,
    weaponSetSpent: spend.weaponSetSpent,
    ascendancySpent: spend.ascendancySpent,
    budget: WEAPON_SET_PASSIVE_BUDGET,
    overBudget: spend.ws1 > WEAPON_SET_PASSIVE_BUDGET || spend.ws2 > WEAPON_SET_PASSIVE_BUDGET,
  };
  _wsCountsMemoRev = _planRevision;
  return { ..._wsCountsMemo };
}

export function getNextPriorityPassive(treeType = _state.activeTreeType || 'character') {
  const summary = getPlanSummary(treeType);
  for (let i = 0; i < summary.entries.length; i++) {
    if (!summary.entries[i].allocated) return summary.entries[i];
  }
  return null;
}

export function getEstimatedPassiveBudget(level) {
  const lv = Math.max(1, Math.min(100, Math.floor(Number(level) || 1)));
  return lv - 1 + WEAPON_SET_PASSIVE_BUDGET;
}

export function formatPlanChecklistText(treeType = _state.activeTreeType || 'character') {
  const sum = getPlanSummary(treeType);
  const remaining = sum.entries.filter((e) => !e.allocated);
  const title = treeType === 'atlas' ? 'Atlas Tree Plan' : `Character Plan (${_state.planTitle || 'PoE2 1.0'})`;
  if (sum.total === 0) return `${title}: 0 nodes planned`;
  if (remaining.length === 0) return `${title}: ${sum.allocated}/${sum.total} (100% COMPLETE)`;
  const lines = [`${title}: ${sum.allocated}/${sum.total} allocated (${remaining.length} remaining)`];
  for (let i = 0; i < remaining.length && i < 40; i++) {
    const e = remaining[i];
    const wsTag = e.weaponSet === 1 ? ' [WS1]' : e.weaponSet === 2 ? ' [WS2]' : '';
    lines.push(`- [${String(e.kind || 'node').toUpperCase()}] ${e.name}${wsTag}`);
  }
  if (remaining.length > 40) lines.push(`... +${remaining.length - 40} more`);
  return lines.join('\n');
}

export function toggleNodeAllocated(hash, treeType = 'character') {
  ensureInit();
  const h = Number(hash);
  if (!Number.isInteger(h) || h <= 0) return false;
  const { planKey, allocKey } = getPlanKeys(treeType);
  if (_state[allocKey].includes(h)) {
    _state[allocKey] = _state[allocKey].filter((x) => x !== h);
  } else {
    if (!Array.isArray(_state[planKey]) || !_state[planKey].includes(h)) return false;
    _state[allocKey].push(h);
  }
  persistState();
  return _state[allocKey].includes(h);
}

export function getPlanSummary(treeType = _state.activeTreeType || 'character') {
  ensureInit();
  const kind = treeType === 'atlas' ? 'atlas' : 'character';
  const { planKey, allocKey } = getPlanKeys(kind);
  const ids = _state[planKey] || [];
  const allocIds = _state[allocKey] || [];
  const memoKey = `${kind}|${_planRevision}|${ids.length}|${allocIds.length}`;
  const cached = _planSummaryMemo.get(kind);
  if (cached && cached.key === memoKey) {
    return cached.summary;
  }
  const allocSet = new Set(allocIds);
  let keystones = 0;
  let notables = 0;
  let allocated = 0;
  const entries = [];

  for (let i = 0; i < ids.length; i++) {
    const hash = ids[i];
    const info = lookupPassiveNode(hash, kind);
    const isAlloc = allocSet.has(hash);
    if (isAlloc) allocated++;
    if (info?.kind === 'keystone') keystones++;
    else if (info?.kind === 'notable') notables++;
    entries.push({
      hash,
      name: info ? info.name : `Travel / Small Node #${hash}`,
      kind: info ? info.kind : 'travel',
      group: info ? info.group : '',
      statsText: info ? info.statsText : 'Small passive / attribute travel node',
      allocated: isAlloc,
      resolved: Boolean(info),
      weaponSet: kind === 'atlas' ? 0 : Number(_state.weaponSetMap?.[String(hash)]) || 0,
    });
  }
  const kindRank = { keystone: 0, notable: 1, jewel: 2, small: 3, travel: 4 };
  entries.sort(
    (a, b) => (kindRank[a.kind] ?? 9) - (kindRank[b.kind] ?? 9) || naturalCompare(a.name, b.name) || a.hash - b.hash
  );

  const resolvedEntries = [];
  for (let i = 0; i < entries.length; i++) {
    if (entries[i].resolved) resolvedEntries.push(entries[i]);
  }
  const summary = {
    treeType: kind,
    total: ids.length,
    allocated,
    pct: ids.length > 0 ? Math.round((allocated / ids.length) * 100) : 0,
    keystones,
    notables,
    entries,
    resolvedEntries,
  };
  _planSummaryMemo.set(kind, { key: memoKey, summary });
  return summary;
}

function kindTone(kind) {
  if (kind === 'keystone') return 'err';
  if (kind === 'notable') return 'gold';
  if (kind === 'jewel') return 'info';
  return 'muted';
}

function drawPlanChecklistTab() {
  const activeType = _state.activeTreeType === 'atlas' ? 'atlas' : 'character';
  const inputMV = getPersistentMV(ImGui, 'ptp_import_in', '');
  const hideTravelMV = getPersistentMV(ImGui, 'ptp_hide_travel', true);

  withCard(
    ImGui,
    'ptp_import_card',
    { tone: activeType === 'atlas' ? 'cyan' : 'gold', title: 'Import PoB2 / PoE2 Skill Tree Plan' },
    () => {
      const typePick = uiChipGroup(ImGui, 'ptp_tree_type', TREE_TYPE_CHIPS, activeType, {
        label: 'Active Tree:',
        height: 21,
      });
      if (typePick.changed && typePick.selected) {
        _state.activeTreeType = typePick.selected;
        persistState();
      }

      const impAvailW = getEffectiveAvailWidth(ImGui, 460);
      const compactLayout = isEmbeddedWindowMode() || impAvailW < 520;
      uiTextInput(ImGui, '##ptp_url_in', inputMV, 'Paste pathofexile.com tree URL or PoB2 node IDs (e.g. 30, 52)...', {
        width: Math.max(140, impAvailW - 28),
      });
      uiHelpMarker(
        ImGui,
        'Supports official PoE2 passive-skill-tree & atlas-skill-tree URLs (v4-v6) plus comma-separated node IDs from Path of Building (PoE2) <Spec nodes="...">. ',
        { sameLine: true }
      );

      if (
        uiButton(ImGui, 'Import Plan##ptp_imp_btn', { variant: 'primary', tone: 'gold', height: 22, compact: true })
      ) {
        importSkillTreePlan(String(inputMV.value || ''), activeType);
      }
      ImGui.sameLine(0, 6);
      if (
        uiButton(ImGui, 'Copy Tree URL##ptp_copy_url', {
          variant: 'secondary',
          tone: 'cyan',
          height: 22,
          compact: true,
        })
      ) {
        const { planKey } = getPlanKeys(activeType);
        if (_state[planKey].length > 0) {
          const url = encodeSkillTreeUrl(_state[planKey], activeType);
          if (typeof ImGui.setClipboardText === 'function') ImGui.setClipboardText(url);
          _lastFeedback = `Copied v6 ${activeType} tree URL (${_state[planKey].length} nodes) to clipboard.`;
          _lastFeedbackTone = 'info';
        } else {
          _lastFeedback = 'Add or import nodes first before exporting a URL.';
          _lastFeedbackTone = 'warn';
        }
      }
      if (!compactLayout) ImGui.sameLine(0, 6);
      if (
        uiButton(ImGui, 'Copy Search Regex##ptp_copy_rx', {
          variant: 'secondary',
          tone: 'gold',
          height: 22,
          compact: true,
        })
      ) {
        const rxPack = buildNextPlannedNodesRegex(activeType);
        if (rxPack.regex) {
          if (typeof ImGui.setClipboardText === 'function') ImGui.setClipboardText(rxPack.regex);
          _lastFeedback = `Copied tree search regex for ${rxPack.nodes.length} next nodes (${rxPack.regex.length} chars).`;
          _lastFeedbackTone = 'ok';
        } else {
          _lastFeedback = 'No remaining unallocated nodes to copy.';
          _lastFeedbackTone = 'warn';
        }
      }
      ImGui.sameLine(0, 6);
      if (
        uiButton(ImGui, 'Copy Checklist##ptp_copy_chk', {
          variant: 'secondary',
          tone: 'emerald',
          height: 22,
          compact: true,
        })
      ) {
        const txt = formatPlanChecklistText(activeType);
        if (typeof ImGui.setClipboardText === 'function') ImGui.setClipboardText(txt);
        _lastFeedback = `Copied ${activeType} remaining checklist to clipboard.`;
        _lastFeedbackTone = 'ok';
      }
      ImGui.sameLine(0, 6);
      if (uiConfirmButton(ImGui, 'Clear Plan##ptp_clr_btn', { variant: 'danger', height: 22, width: 92 })) {
        const { planKey, allocKey } = getPlanKeys(activeType);
        _state[planKey] = [];
        _state[allocKey] = [];
        if (activeType !== 'atlas') _state.weaponSetMap = {};
        persistState();
        _lastFeedback = `Cleared ${activeType} plan.`;
        _lastFeedbackTone = 'warn';
      }

      if (_lastFeedback) {
        ImGui.spacing();
        const fbTag =
          _lastFeedbackTone === 'ok'
            ? 'OK'
            : _lastFeedbackTone === 'warn'
              ? 'WARN'
              : _lastFeedbackTone === 'err'
                ? 'ERROR'
                : 'INFO';
        statusBadge(ImGui, fbTag, _lastFeedbackTone);
        const fbColor =
          _lastFeedbackTone === 'ok'
            ? PALETTE.emerald
            : _lastFeedbackTone === 'warn'
              ? PALETTE.amber
              : _lastFeedbackTone === 'err'
                ? PALETTE.crimson
                : PALETTE.textSecondary;
        uiWrappedText(ImGui, _lastFeedback, fbColor);
      }
      if (_quarantinedPlan) {
        ImGui.spacing();
        statusBadge(ImGui, 'QUARANTINED PLAN PENDING', 'warn');
        ImGui.sameLine(0, 6);
        if (
          uiButton(ImGui, 'Force Import##ptp_force_imp', {
            variant: 'secondary',
            tone: 'amber',
            height: 20,
            compact: true,
          })
        ) {
          forceImportQuarantinedPlan();
        }
        ImGui.sameLine(0, 6);
        if (
          uiButton(ImGui, 'Dismiss##ptp_dismiss_q', {
            variant: 'ghost',
            tone: 'muted',
            height: 20,
            compact: true,
          })
        ) {
          clearQuarantinedPlan();
        }
      }
    }
  );

  const summary = getPlanSummary(activeType);
  withCard(
    ImGui,
    'ptp_list_card',
    { tone: 'emerald', title: `Allocation Checklist (${summary.allocated}/${summary.total} - ${summary.pct}%)` },
    () => {
      uiToggle(ImGui, 'Keystones, Notables & Jewels Only##ptp_htrav', hideTravelMV, {
        tone: 'cyan',
      });

      if (activeType !== 'atlas') {
        const wsCounts = getWeaponSetCounts();
        statusBadge(
          ImGui,
          `WS1 ${wsCounts.ws1}/${wsCounts.budget} | WS2 ${wsCounts.ws2}/${wsCounts.budget}`,
          wsCounts.overBudget ? 'err' : 'info'
        );
        ImGui.sameLine(0, 8);
        if (
          uiButton(ImGui, `Attribute nodes: ${getDefaultAttributeChoice()}##ptp_attr_def`, {
            variant: 'secondary',
            tone: 'gold',
            height: 20,
            compact: true,
          })
        ) {
          const opts = ATTRIBUTE_CHOICE_DEFAULT_OPTIONS;
          setDefaultAttributeChoice(opts[(opts.indexOf(getDefaultAttributeChoice()) + 1) % opts.length]);
        }
        const rawApi = POE2Cache.getRawPOE2?.() || null;
        const canReadPlayer = !POE2Cache.inLoadingTransition && (!rawApi || isInGameMemorySafe(rawApi));
        const pLv = canReadPlayer ? Number(POE2Cache.getLocalPlayer?.()?.level || 0) : 0;
        if (pLv > 0) {
          const estBudget = getEstimatedPassiveBudget(pLv);
          const spentPts = Number.isFinite(wsCounts.passiveSpent) ? wsCounts.passiveSpent : summary.total;
          ImGui.sameLine(0, 8);
          statusBadge(ImGui, `Lv ${pLv} Budget ${spentPts}/${estBudget}pts`, spentPts > estBudget ? 'warn' : 'ok');
          if (wsCounts.ascendancySpent > 0) {
            ImGui.sameLine(0, 6);
            statusBadge(ImGui, `Asc ${wsCounts.ascendancySpent}/8`, wsCounts.ascendancySpent > 8 ? 'warn' : 'info');
          }
        }
      }

      const listCompact = isEmbeddedWindowMode() || getEffectiveAvailWidth(ImGui, 460) < 520;
      const nextTarget = getNextPriorityPassive(activeType);
      if (nextTarget) {
        statusBadge(ImGui, `NEXT: ${nextTarget.name} (${nextTarget.kind.toUpperCase()})`, 'gold');
        if (!listCompact) ImGui.sameLine(0, 6);
        if (
          uiButton(ImGui, 'Mark Allocated##ptp_next_alloc', {
            variant: 'secondary',
            tone: 'emerald',
            height: 20,
            compact: true,
          })
        ) {
          toggleNodeAllocated(nextTarget.hash, activeType);
        }
      }

      const shown = hideTravelMV.value ? summary.resolvedEntries : summary.entries;
      if (shown.length === 0) {
        uiEmptyState(
          ImGui,
          'No Planned Nodes Yet',
          'Paste a PoB2 skill tree URL above or add Keystones/Notables from the Character & Atlas Browser tabs.'
        );
        return;
      }

      const showWsCol = activeType !== 'atlas';
      const tblFlags =
        (ImGui.TableFlags?.RowBg ?? 0) |
        (ImGui.TableFlags?.BordersInnerH ?? 0) |
        (ImGui.TableFlags?.NoSavedSettings ?? 16) |
        (ImGui.TableFlags?.SizingStretchProp ?? 24576);
      const renderPlanTable = () => {
        withTable(ImGui, `ptp_plan_tbl_${showWsCol ? 5 : 4}`, showWsCol ? 5 : 4, tblFlags, 0, 0, () => {
          ImGui.tableSetupColumn('Done', ImGui.TableColumnFlags?.WidthFixed ?? 16, listCompact ? 44 : 56);
          ImGui.tableSetupColumn('Node', ImGui.TableColumnFlags?.WidthStretch ?? 8, 1.4);
          ImGui.tableSetupColumn('Stats', ImGui.TableColumnFlags?.WidthStretch ?? 8, 2.0);
          if (showWsCol) ImGui.tableSetupColumn('Set', ImGui.TableColumnFlags?.WidthFixed ?? 16, listCompact ? 50 : 58);
          ImGui.tableSetupColumn('Act', ImGui.TableColumnFlags?.WidthFixed ?? 16, listCompact ? 44 : 54);
          ImGui.tableHeadersRow();

          for (let i = 0; i < shown.length; i++) {
            const e = shown[i];
            ImGui.tableNextRow();
            ImGui.pushID(`ptp_e_${e.hash}`);
            try {
              ImGui.tableSetColumnIndex(0);
              if (
                uiButton(ImGui, e.allocated ? '[X]##alloc' : '[ ]##alloc', {
                  variant: e.allocated ? 'primary' : 'secondary',
                  tone: e.allocated ? 'emerald' : 'muted',
                  height: 20,
                  compact: true,
                })
              ) {
                toggleNodeAllocated(e.hash, activeType);
              }
              ImGui.tableSetColumnIndex(1);
              uiWrappedText(
                ImGui,
                e.name,
                e.allocated ? PALETTE.emerald : e.kind === 'keystone' ? PALETTE.gold : PALETTE.textPrimary
              );
              if (!listCompact) ImGui.sameLine(0, 6);
              statusBadge(ImGui, e.kind.toUpperCase(), kindTone(e.kind));
              ImGui.tableSetColumnIndex(2);
              uiWrappedText(ImGui, e.statsText || '--', PALETTE.textSecondary);
              if (showWsCol) {
                ImGui.tableSetColumnIndex(3);
                const wsLabel = e.weaponSet === 1 ? 'WS1' : e.weaponSet === 2 ? 'WS2' : 'MAIN';
                const wsTone = e.weaponSet === 1 ? 'cyan' : e.weaponSet === 2 ? 'violet' : 'muted';
                if (
                  uiButton(ImGui, `${wsLabel}##ws`, {
                    variant: e.weaponSet > 0 ? 'primary' : 'secondary',
                    tone: wsTone,
                    height: 20,
                    compact: true,
                  })
                ) {
                  cycleNodeWeaponSet(e.hash);
                }
              }
              ImGui.tableSetColumnIndex(showWsCol ? 4 : 3);
              if (uiButton(ImGui, 'Del##rm', { variant: 'ghost', tone: 'crimson', height: 20, compact: true })) {
                removeNodeFromPlan(e.hash, activeType);
              }
            } finally {
              ImGui.popID();
            }
          }
        });
      };
      if (isEmbeddedWindowMode()) {
        renderPlanTable();
      } else {
        withChild(ImGui, 'ptp_plan_scroll', 0, 290, ImGui.ChildFlags?.Border ?? 1, 0, renderPlanTable);
      }
    }
  );
}

const _browserShowLimits = { character: 25, atlas: 25 };

function drawNodeBrowserTab(treeType) {
  const isAtlas = treeType === 'atlas';
  const searchMV = getPersistentMV(ImGui, isAtlas ? 'ptp_atl_q' : 'ptp_chr_q', '');
  const filterMV = getPersistentMV(ImGui, isAtlas ? 'ptp_atl_grp' : 'ptp_chr_knd', 'all');
  const { planKey } = getPlanKeys(treeType);
  const planArr = _state[planKey] || [];
  const planMemoKey = `${planKey}|${_planRevision}|${planArr.length}`;
  let planMemo = _planSetMemo.get(planKey);
  if (!planMemo || planMemo.key !== planMemoKey) {
    planMemo = { key: planMemoKey, set: new Set(planArr) };
    _planSetMemo.set(planKey, planMemo);
  }
  const planSet = planMemo.set;

  withCard(
    ImGui,
    isAtlas ? 'ptp_atl_browser' : 'ptp_chr_browser',
    {
      tone: isAtlas ? 'cyan' : 'violet',
      title: isAtlas
        ? `PoE2 1.0 Atlas Skill Tree (${ATLAS_PASSIVE_COUNT} Nodes)`
        : `PoE2 1.0 Character Keystones & Notables (${CHARACTER_PASSIVE_COUNT} Nodes)`,
    },
    () => {
      uiSearchBox(
        ImGui,
        isAtlas ? '##ptp_aq' : '##ptp_cq',
        searchMV,
        isAtlas
          ? 'Search Expedition, Breach, Ritual, Waystone, Boss...'
          : 'Search Keystone, Notable, Ascendancy, stat...'
      );

      const chips = isAtlas ? ATLAS_SUBTREE_CHIPS : CHAR_KIND_CHIPS;
      const pick = uiChipGroup(ImGui, isAtlas ? 'ptp_ag' : 'ptp_ck', chips, String(filterMV.value || 'all'), {
        label: isAtlas ? 'Subtree:' : 'Kind:',
        height: 21,
      });
      if (pick.changed && pick.selected) filterMV.value = pick.selected;

      const searchQuery = String(searchMV.value || '');
      const filterVal = String(filterMV.value || 'all');
      const searchMemoKey = `${treeType}|${searchQuery}|${filterVal}`;
      let searchEntry = _nodeSearchMemo.get(treeType);
      if (!searchEntry || searchEntry.key !== searchMemoKey) {
        searchEntry = {
          key: searchMemoKey,
          results: searchPassiveNodes(searchQuery, {
            treeType,
            kind: isAtlas ? 'all' : filterVal,
            group: isAtlas ? filterVal : 'all',
            limit: 80,
          }),
        };
        _nodeSearchMemo.set(treeType, searchEntry);
        _browserShowLimits[isAtlas ? 'atlas' : 'character'] = 25;
      }
      const results = searchEntry.results;
      sectionHeader(ImGui, `Matches (${results.length})`);

      if (results.length === 0) {
        uiEmptyState(ImGui, 'No Matching Passives', 'Broaden your search query or switch filter chips.');
        return;
      }

      const embeddedBrowser = isEmbeddedWindowMode();
      const browserCompact = embeddedBrowser || getEffectiveAvailWidth(ImGui, 460) < 520;
      const renderBrowserRows = (maxRows) => {
        const lim = Math.min(results.length, maxRows);
        for (let i = 0; i < lim; i++) {
          const n = results[i];
          const inPlan = planSet.has(n.hash);
          ImGui.pushID(`ptp_n_${n.hash}`);
          try {
            if (
              uiButton(ImGui, inPlan ? '- Plan##tog' : '+ Plan##tog', {
                variant: inPlan ? 'secondary' : 'primary',
                tone: inPlan ? 'crimson' : 'emerald',
                height: 20,
                compact: true,
              })
            ) {
              if (inPlan) removeNodeFromPlan(n.hash, treeType);
              else addNodeToPlan(n.hash, treeType);
            }
            ImGui.sameLine(0, 8);
            ImGui.textColored(n.kind === 'keystone' ? PALETTE.gold : PALETTE.textPrimary, escImGui(n.name));
            if (!browserCompact) ImGui.sameLine(0, 6);
            statusBadge(ImGui, n.kind.toUpperCase(), kindTone(n.kind));
            if (n.group) {
              ImGui.sameLine(0, 6);
              statusBadge(ImGui, n.group, 'info');
            }
            ImGui.sameLine(0, 6);
            ImGui.textColored(PALETTE.textMuted, `#${n.hash}`);
            if (n.statsText) {
              uiWrappedText(ImGui, `  ${n.statsText}`, PALETTE.textSecondary);
            }
            gradientDivider(ImGui, { tone: 'muted', thickness: 1, spacingY: 2 });
          } finally {
            ImGui.popID();
          }
        }
      };
      if (embeddedBrowser) {
        const limitKey = isAtlas ? 'atlas' : 'character';
        const curLimit = _browserShowLimits[limitKey] || 25;
        renderBrowserRows(curLimit);
        if (results.length > curLimit) {
          if (
            uiButton(ImGui, `Show More (+25) [${curLimit}/${results.length}]##ptp_more_${limitKey}`, {
              variant: 'secondary',
              tone: isAtlas ? 'cyan' : 'violet',
              compact: true,
            })
          ) {
            _browserShowLimits[limitKey] = curLimit + 25;
          }
        }
      } else {
        withChild(ImGui, isAtlas ? 'ptp_atl_list' : 'ptp_chr_list', 0, 340, ImGui.ChildFlags?.Border ?? 1, 0, () =>
          renderBrowserRows(results.length)
        );
      }
    }
  );
}

function onEnable() {
  ensureInit();
}

let _treePanelOpenAddr = 0;
let _lastLiveSyncAt = 0;
let _lastLiveAllocatedCount = 0;
let _canvasIndexPanelAddr = 0;
const _canvasNodeAddrById = new Map();
const PTP_RING_CENTER = { x: 0, y: 0 };
const PTP_RING_GOLD_U32 = colorToU32(0.98, 0.82, 0.24, 0.96);
const PTP_RING_VIOLET_U32 = colorToU32(0.78, 0.45, 0.98, 0.95);
const PTP_RING_CYAN_U32 = colorToU32(0.28, 0.86, 0.96, 0.95);
const PTP_RING_EMERALD_U32 = colorToU32(0.26, 0.88, 0.56, 0.92);

let _canvasIndexAttemptAt = 0;
let _botLeftAddr = 0;
let _botLeftScanAt = 0;
let _unspentCache = { at: 0, value: null };

function clearPlannerCaches() {
  _quarantinedPlan = null;
  _planSummaryMemo.clear();
  _nodeSearchMemo.clear();
  _treePanelOpenType = null;
  _treePanelOpenAddr = 0;
  _treePanelScanAt = 0;
  _lastLiveSyncAt = 0;
  _lastLiveAllocatedCount = 0;
  _canvasIndexPanelAddr = 0;
  _canvasNodeAddrById.clear();
  _lastAutoAllocAt = 0;
  _lastAutoAllocNodeId = 0;
  _lastAutoAllocSentAt = 0;
  _failedAutoAllocNodes.clear();
  _canvasIndexAttemptAt = 0;
  _unspentCache.at = 0;
  _unspentCache.value = null;
  _botLeftAddr = 0;
  _botLeftScanAt = 0;
  _autoAllocLastPoints = -1;
}

const TREE_SCAN_OPEN_MS = 400;
const TREE_SCAN_MISS_MS = 1200;
const LIVE_SYNC_INTERVAL_MS = 1500;
const UI_VISIBLE_MASK = 1 << OFFSETS.UI.VisibleBit;
const SKILL_TREE_DIRECT_CHILDREN = Object.freeze([
  { idx: 23, type: 'character', rx: /PassiveSkillScreen|PassiveTree/i },
  { idx: 25, type: 'character', rx: /PassiveSkillScreen|PassiveTree/i },
  { idx: 24, type: 'atlas', rx: /AtlasSkillTree|AtlasPassive/i },
]);

function readDirectUiChildren(raw, el, maxKids = 128) {
  if (!isUserPtr(el)) return [];
  const first = r64(raw, el + OFFSETS.UI.ChildrenFirst);
  const last = r64(raw, el + OFFSETS.UI.ChildrenLast);
  if (!isUserPtr(first) || !isUserPtr(last) || last <= first) return [];
  const span = last - first;
  if (span % 8 !== 0 || span > 4096 * 8) return [];
  const count = Math.min(maxKids, Math.floor(span / 8));
  const out = [];
  for (let i = 0; i < count; i++) {
    const c = r64(raw, first + i * 8);
    if (isUserPtr(c)) out.push(c);
  }
  return out;
}

function probeDirectSkillTreeChild(raw, root) {
  const first = r64(raw, root + OFFSETS.UI.ChildrenFirst);
  const last = r64(raw, root + OFFSETS.UI.ChildrenLast);
  if (!isUserPtr(first) || !isUserPtr(last) || last <= first) return null;
  const span = last - first;
  if (span % 8 !== 0 || span > 2048 * 8) return null;
  const count = Math.floor(span / 8);
  for (let i = 0; i < SKILL_TREE_DIRECT_CHILDREN.length; i++) {
    const spec = SKILL_TREE_DIRECT_CHILDREN[i];
    if (spec.idx >= count) continue;
    const child = r64(raw, first + spec.idx * 8);
    if (!isUserPtr(child)) continue;
    const flags = ru32(raw, child + OFFSETS.UI.Flags);
    if (flags === null || (flags & UI_VISIBLE_MASK) === 0) continue;
    const nm = String(readControlName(raw, child) || '');
    if (nm && spec.rx.test(nm)) {
      return { type: /atlas/i.test(nm) ? 'atlas' : spec.type, addr: child };
    }
  }
  return null;
}

export function detectOpenSkillTreePanel(api = null, now = Date.now(), force = false) {
  const raw = api || POE2Cache.getRawPOE2?.() || null;
  if (!raw || POE2Cache.inLoadingTransition || !isInGameMemorySafe(raw)) {
    _treePanelOpenType = null;
    _treePanelOpenAddr = 0;
    return null;
  }
  const interval = _treePanelOpenType ? TREE_SCAN_OPEN_MS : TREE_SCAN_MISS_MS;
  if (!force && now >= _treePanelScanAt && now - _treePanelScanAt < interval) {
    return _treePanelOpenType;
  }
  _treePanelScanAt = now;
  try {
    const root = getGameUi(raw);
    if (!isUserPtr(root)) {
      _treePanelOpenType = null;
      _treePanelOpenAddr = 0;
      return null;
    }
    const directHit = probeDirectSkillTreeChild(raw, root);
    if (directHit) {
      _treePanelOpenType = directHit.type;
      _treePanelOpenAddr = directHit.addr;
      return directHit.type;
    }
    const el = findControlByName(raw, root, /PassiveSkillScreen|PassiveTree|AtlasSkillTree|AtlasPassive/i, {
      visibleOnly: true,
      maxNodes: 384,
      maxDepth: 6,
    });
    if (!isUserPtr(el)) {
      _treePanelOpenType = null;
      _treePanelOpenAddr = 0;
      return null;
    }
    const nm = String(readControlName(raw, el) || '');
    _treePanelOpenType = /atlas/i.test(nm) ? 'atlas' : 'character';
    _treePanelOpenAddr = el;
    return _treePanelOpenType;
  } catch (_) {
    _treePanelOpenType = null;
    _treePanelOpenAddr = 0;
    return null;
  }
}

export function syncLiveAllocatedPassives(api = null, now = Date.now(), force = false) {
  ensureInit();
  const raw = api || POE2Cache.getRawPOE2?.() || null;
  if (!raw || POE2Cache.inLoadingTransition || !isInGameMemorySafe(raw)) {
    return { synced: false, allocatedCount: 0, newlyChecked: 0 };
  }
  if (!force && now >= _lastLiveSyncAt && now - _lastLiveSyncAt < LIVE_SYNC_INTERVAL_MS) {
    return { synced: false, allocatedCount: _lastLiveAllocatedCount, newlyChecked: 0 };
  }
  _lastLiveSyncAt = now;

  const liveIds = readAllocatedPassiveNodeIds(raw, {
    passivePanelAddr: _treePanelOpenType === 'character' ? _treePanelOpenAddr : 0,
    isKnownId: (id) => isKnownPassiveNodeId(id, 'character'),
  });
  _lastLiveAllocatedCount = liveIds.length;
  if (liveIds.length === 0 || _state.characterPlan.length === 0) {
    return { synced: liveIds.length > 0, allocatedCount: liveIds.length, newlyChecked: 0 };
  }

  const liveSet = new Set(liveIds);
  const planSet = new Set(_state.characterPlan);
  const allocSet = new Set(Array.isArray(_state.characterAllocated) ? _state.characterAllocated : []);
  let newlyChecked = 0;
  for (const id of liveSet) {
    if (planSet.has(id) && !allocSet.has(id)) {
      allocSet.add(id);
      newlyChecked++;
    }
  }
  if (newlyChecked > 0) {
    _state.characterAllocated = Array.from(allocSet);
    _planSummaryMemo.clear();
    persistState();
  }
  return { synced: true, allocatedCount: liveIds.length, newlyChecked };
}

function readDirectUiChildAt(raw, el, idx) {
  if (!isUserPtr(el) || idx < 0) return 0;
  const first = r64(raw, el + OFFSETS.UI.ChildrenFirst);
  const last = r64(raw, el + OFFSETS.UI.ChildrenLast);
  if (!isUserPtr(first) || !isUserPtr(last) || last <= first) return 0;
  const span = last - first;
  if (span % 8 !== 0 || span > 4096 * 8 || idx * 8 >= span) return 0;
  const c = r64(raw, first + idx * 8);
  return isUserPtr(c) ? c : 0;
}

function ensurePassiveCanvasNodeIndex(raw, panelAddr) {
  if (!isUserPtr(panelAddr)) return _canvasNodeAddrById;
  const now = Date.now();
  if (
    _canvasIndexPanelAddr === panelAddr &&
    (_canvasNodeAddrById.size > 0 || (now >= _canvasIndexAttemptAt && now - _canvasIndexAttemptAt < 1000))
  ) {
    return _canvasNodeAddrById;
  }
  _canvasIndexAttemptAt = now;
  _canvasIndexPanelAddr = panelAddr;
  _canvasNodeAddrById.clear();

  const canvas = readDirectUiChildAt(raw, panelAddr, OFFSETS.PASSIVE_TREE.CanvasSlot) || panelAddr;
  const groups = readDirectUiChildren(raw, canvas, 512);
  for (let g = 0; g < groups.length && _canvasNodeAddrById.size < 4096; g++) {
    const grp = groups[g];
    const leaves = readDirectUiChildren(raw, grp, 64);
    if (leaves.length === 0) {
      const gid = readPassiveTreeNodeGraphId(raw, grp);
      if (gid > 0 && !_canvasNodeAddrById.has(gid)) {
        _canvasNodeAddrById.set(gid, grp);
      }
      continue;
    }
    for (let l = 0; l < leaves.length && _canvasNodeAddrById.size < 4096; l++) {
      const leaf = leaves[l];
      const gid = readPassiveTreeNodeGraphId(raw, leaf);
      if (gid > 0 && !_canvasNodeAddrById.has(gid)) {
        _canvasNodeAddrById.set(gid, leaf);
      }
    }
  }
  return _canvasNodeAddrById;
}

export function drawPassiveTreeCanvasOverlay(opts = null) {
  ensureInit();
  const raw = opts?.api || POE2Cache.getRawPOE2?.() || null;
  const dl =
    opts?.dl ||
    (typeof ImGui !== 'undefined' && typeof ImGui.getForegroundDrawList === 'function'
      ? ImGui.getForegroundDrawList()
      : null);
  const panelAddr = isUserPtr(opts?.panelAddr) ? opts.panelAddr : _treePanelOpenAddr;
  if (
    !raw ||
    !dl ||
    !isUserPtr(panelAddr) ||
    typeof raw.getUiElementRectByAddress !== 'function' ||
    typeof dl.addCircle !== 'function'
  ) {
    return 0;
  }

  const nextPack = buildNextPlannedNodesRegex('character', 16, 2000);
  if (!nextPack.nodes.length) return 0;

  const index = ensurePassiveCanvasNodeIndex(raw, panelAddr);
  if (index.size === 0) return 0;

  let painted = 0;
  for (let i = 0; i < nextPack.nodes.length; i++) {
    const node = nextPack.nodes[i];
    const leafAddr = index.get(node.id);
    if (!isUserPtr(leafAddr)) continue;
    let rect;
    try {
      rect = raw.getUiElementRectByAddress(leafAddr);
    } catch (_) {
      rect = null;
    }
    if (!rect || rect.isVisible === false || !(rect.width > 4) || !(rect.height > 4)) continue;

    PTP_RING_CENTER.x = rect.x + rect.width * 0.5;
    PTP_RING_CENTER.y = rect.y + rect.height * 0.5;
    const baseR = Math.max(12, Math.min(34, Math.max(rect.width, rect.height) * 0.55));
    const col =
      node.kind === 'KS'
        ? PTP_RING_GOLD_U32
        : node.kind === 'ASC'
          ? PTP_RING_VIOLET_U32
          : node.kind === 'NOT'
            ? PTP_RING_CYAN_U32
            : PTP_RING_EMERALD_U32;
    dl.addCircle(PTP_RING_CENTER, baseR, col, 24, node.kind === 'KS' ? 3.0 : 2.2);
    if (node.kind === 'KS' || node.kind === 'ASC') {
      dl.addCircle(PTP_RING_CENTER, baseR + 5, col, 24, 1.4);
    }
    if (i < 5 && typeof dl.addText === 'function') {
      _ptpP0.x = PTP_RING_CENTER.x - 10;
      _ptpP0.y = PTP_RING_CENTER.y - baseR - 14;
      dl.addText(rawDrawText(`#${i + 1}`), _ptpP0, col);
    }
    painted++;
  }
  return painted;
}

export function drawPassiveTreeCompanionHud(opts = null) {
  ensureInit();
  if (!opts?.forceOpen && _state.characterPlan.length === 0 && _state.atlasPlan.length === 0) {
    return false;
  }
  const dl =
    opts?.dl ||
    (typeof ImGui !== 'undefined' && typeof ImGui.getForegroundDrawList === 'function'
      ? ImGui.getForegroundDrawList()
      : null);
  if (!dl || typeof dl.addRectFilled !== 'function' || typeof dl.addText !== 'function') return false;

  const now = Number.isFinite(opts?.now) ? opts.now : Date.now();
  const openType = opts?.forceOpen
    ? opts.treeType === 'atlas'
      ? 'atlas'
      : 'character'
    : detectOpenSkillTreePanel(opts?.api || null, now, Boolean(opts?.force));
  if (!openType) return false;

  if (openType === 'character') {
    syncLiveAllocatedPassives(opts?.api || null, now, false);
    if (_treePanelOpenAddr) {
      drawPassiveTreeCanvasOverlay({ dl, api: opts?.api || null, panelAddr: _treePanelOpenAddr });
    }
  }

  const sum = getPlanSummary(openType);
  const nextPack = buildNextPlannedNodesRegex(openType, 5, 220);
  if (sum.total === 0 || nextPack.nodes.length === 0) return false;

  const namesLine = nextPack.nodes.map((n) => n.name).join(' | ');
  const hdr = `${openType === 'atlas' ? 'ATLAS TREE' : 'PASSIVE TREE'} PLAN | ${sum.allocated}/${sum.total} (${sum.pct}%) | Remaining: ${nextPack.remainingCount}`;
  const sub = `Next: ${namesLine}`;
  const boxW = Math.min(540, Math.max(280, Math.max(hdr.length, sub.length) * 6.8 + 22));
  const boxH = 44;
  const slot = reserveHudSlot(ImGui, 'top_right', 'passive_tree_companion', boxW, boxH);
  const x = slot.x;
  const y = slot.y;

  _ptpP0.x = x;
  _ptpP0.y = y;
  _ptpP1.x = x + boxW;
  _ptpP1.y = y + boxH;
  dl.addRectFilled(_ptpP0, _ptpP1, PTP_HUD_BG_U32, 5);
  if (typeof dl.addRect === 'function') {
    dl.addRect(_ptpP0, _ptpP1, openType === 'atlas' ? PTP_HUD_CYAN_U32 : PTP_HUD_BORDER_U32, 5, 0, 1.5);
  }
  _ptpP0.x = x + 9;
  _ptpP0.y = y + 5;
  dl.addText(rawDrawText(hdr), _ptpP0, openType === 'atlas' ? PTP_HUD_CYAN_U32 : PTP_HUD_BORDER_U32);
  _ptpP0.y = y + 23;
  dl.addText(rawDrawText(sub), _ptpP0, nextPack.nodes.length > 0 ? PTP_HUD_TEXT_U32 : PTP_HUD_MUTED_U32);
  return true;
}

function onDraw() {
  drawPassiveTreeCompanionHud();
}

function onDisable() {
  try {
    if (!_store.hadLoadError()) _store.flush(true);
  } catch (_) {}
  clearPlannerCaches();
}

onSessionReset(() => {
  clearPlannerCaches();
});

function onDrawUI() {
  if (typeof Plugins !== 'undefined' && typeof Plugins.isUiVisible === 'function' && !Plugins.isUiVisible()) return;
  ensureInit();

  const winSize = { x: 640, y: 670 };
  const clampedPos = clampWindowToViewport(ImGui, { x: 200, y: 44 }, winSize, 8);
  setStandaloneWindowHints(ImGui, { size: winSize, pos: clampedPos, cond: ImGui.Cond?.FirstUseEver ?? 4 });

  const activeType = _state.activeTreeType === 'atlas' ? 'atlas' : 'character';
  const sum = getPlanSummary(activeType);

  withTheme(ImGui, () => {
    withWindow(ImGui, 'Passive & Atlas Tree Planner', null, ImGui.WindowFlags.None, () => {
      if (!isEmbeddedWindowMode()) {
        gradientHeaderBar(ImGui, 'Passive & Atlas Skill Tree Planner', {
          tone: activeType === 'atlas' ? 'cyan' : 'gold',
          badge: `${sum.allocated}/${sum.total} (${sum.pct}%)`,
          badgeTone: sum.pct === 100 && sum.total > 0 ? 'ok' : 'info',
          subtitle: `PoE2 1.0 PoB2 URL Decoder & Checklist | ${CHARACTER_PASSIVE_COUNT} Char + ${ATLAS_PASSIVE_COUNT} Atlas`,
        });
        const isDocked =
          typeof Plugins !== 'undefined' && typeof Plugins.isDocked === 'function' && Plugins.isDocked(PLUGIN_NAME);
        if (dockButton(ImGui, isDocked ? 'Undock' : 'Dock Panel', isDocked, 108, 24)) {
          if (typeof Plugins !== 'undefined') {
            if (isDocked && typeof Plugins.undock === 'function') Plugins.undock(PLUGIN_NAME);
            else if (!isDocked && typeof Plugins.dock === 'function') Plugins.dock(PLUGIN_NAME);
          }
        }
      }

      uiKpiStrip(ImGui, 'ptp_kpi', [
        { label: 'Active Plan', value: activeType === 'atlas' ? 'ATLAS' : 'CHAR', tone: 'cyan' },
        { label: 'Progress', value: `${sum.allocated}/${sum.total}`, tone: 'emerald' },
        { label: 'Keystones', value: String(sum.keystones), tone: 'crimson' },
        { label: 'Notables', value: String(sum.notables), tone: 'gold' },
      ]);

      const tabMV = getPersistentMV(ImGui, 'ptp_tab', 0);
      const activeTab = segmentedTabs(
        ImGui,
        'PassivePlannerTabs',
        [
          { label: 'Build Checklist', badge: sum.total > 0 ? sum.total : undefined },
          { label: `Character (${CHARACTER_PASSIVE_COUNT})` },
          { label: `Atlas Tree (${ATLAS_PASSIVE_COUNT})` },
        ],
        tabMV,
        { tone: 'gold' }
      );
      gradientDivider(ImGui, { tone: 'gold', thickness: 1.5, spacingY: 5 });

      if (activeTab === 0) {
        drawPlanChecklistTab();
      } else if (activeTab === 1) {
        drawNodeBrowserTab('character');
      } else {
        drawNodeBrowserTab('atlas');
      }
    });
  });
}

function _isAutoAllocCoolingDown(nid, now) {
  const f = _failedAutoAllocNodes.get(nid);
  return Boolean(f && now < f.nextTryAt);
}

function _noteAutoAllocFailure(nid, now) {
  if (!(nid > 0)) return;
  const prev = _failedAutoAllocNodes.get(nid);
  const fails = (prev ? prev.fails : 0) + 1;
  const wait = Math.min(AUTO_ALLOC_BACKOFF_MAX_MS, AUTO_ALLOC_BACKOFF_BASE_MS * Math.pow(2, Math.min(fails - 1, 6)));
  _failedAutoAllocNodes.set(nid, { fails, nextTryAt: now + wait });
  if (_failedAutoAllocNodes.size > 256) {
    const oldest = _failedAutoAllocNodes.keys().next().value;
    _failedAutoAllocNodes.delete(oldest);
  }
}

function _connectedSetWithOwnRoot(allocated) {
  const connected = new Set(allocated);
  for (let i = 0; i < CHARACTER_PASSIVE_ROOTS.length; i++) {
    const root = CHARACTER_PASSIVE_ROOTS[i];
    if (connected.has(root)) continue;
    const nb = getCharacterPassiveNeighbors(root);
    for (let j = 0; j < nb.length; j++) {
      if (allocated.has(nb[j])) {
        connected.add(root);
        break;
      }
    }
  }
  return connected;
}

const _hasOwnAttr = Object.prototype.hasOwnProperty;
let _autoAttrMemoRev = -1;
let _autoAttrMemoLen = -1;
let _autoAttrMemoId = 0;

function _inferPlanAttributeChoiceId(plan) {
  if (_autoAttrMemoRev === _planRevision && _autoAttrMemoLen === plan.length && _autoAttrMemoId > 0) {
    return _autoAttrMemoId;
  }
  let str = 0;
  let dex = 0;
  let int = 0;
  for (let i = 0; i < plan.length; i++) {
    const meta = lookupPassiveNode(Number(plan[i]), 'character');
    const txt = meta && typeof meta.statsText === 'string' ? meta.statsText.toLowerCase() : '';
    if (!txt) continue;
    if (txt.includes('strength')) str++;
    if (txt.includes('dexterity')) dex++;
    if (txt.includes('intelligence')) int++;
  }
  let id = ATTRIBUTE_CHOICE_NODE_IDS.strength;
  if (dex > str && dex >= int) id = ATTRIBUTE_CHOICE_NODE_IDS.dexterity;
  else if (int > str && int > dex) id = ATTRIBUTE_CHOICE_NODE_IDS.intelligence;
  _autoAttrMemoRev = _planRevision;
  _autoAttrMemoLen = plan.length;
  _autoAttrMemoId = id;
  return id;
}

export function getDefaultAttributeChoice() {
  const m = String(_state.defaultAttributeChoice || 'auto').toLowerCase();
  return ATTRIBUTE_CHOICE_DEFAULT_OPTIONS.includes(m) ? m : 'auto';
}

export function setDefaultAttributeChoice(mode) {
  const m = String(mode || '').toLowerCase();
  if (!ATTRIBUTE_CHOICE_DEFAULT_OPTIONS.includes(m)) return false;
  _state.defaultAttributeChoice = m;
  _autoAttrMemoRev = -1;
  persistState();
  return true;
}

export function resolveAttributeChoiceId(attrChoices, nodeId, plan = []) {
  const explicit = attrChoices ? Math.max(0, Math.floor(Number(attrChoices[String(nodeId)] || 0))) : 0;
  if (_ATTRIBUTE_CHOICE_ID_SET.has(explicit)) return explicit;
  const mode = String(_state.defaultAttributeChoice || 'auto').toLowerCase();
  if (mode === 'off') return 0;
  if (_hasOwnAttr.call(ATTRIBUTE_CHOICE_NODE_IDS, mode)) return ATTRIBUTE_CHOICE_NODE_IDS[mode];
  return _inferPlanAttributeChoiceId(Array.isArray(plan) ? plan : []);
}

function _pickNextAllocatablePlanNode(plan, allocated, attrChoices, now = Date.now()) {
  let fallbackUnconnected = 0;
  let missingAttrChoice = 0;
  let coolingDown = 0;
  const connected = _connectedSetWithOwnRoot(allocated);
  for (let i = 0; i < plan.length; i++) {
    const nid = Number(plan[i]);
    if (!Number.isInteger(nid) || nid <= 0 || nid > 0xffff) continue;
    if (allocated.has(nid)) continue;
    if (!isKnownPassiveNodeId(nid, 'character')) continue;
    if (getCharacterPassiveAscendancy(nid) || isCharacterMultipleChoicePassive(nid)) continue;
    if (CHARACTER_PASSIVE_ROOTS.includes(nid)) continue;
    if (_isAutoAllocCoolingDown(nid, now)) {
      if (!coolingDown) coolingDown = nid;
      continue;
    }
    if (isCharacterAttributePassive(nid)) {
      const choiceId = resolveAttributeChoiceId(attrChoices, nid, plan);
      if (!_ATTRIBUTE_CHOICE_ID_SET.has(choiceId)) {
        if (!missingAttrChoice) missingAttrChoice = nid;
        continue;
      }
    }
    const neighbors = getCharacterPassiveNeighbors(nid);
    if (connected.size > 0) {
      let adjacent = false;
      for (let j = 0; j < neighbors.length; j++) {
        if (connected.has(neighbors[j])) {
          adjacent = true;
          break;
        }
      }
      if (!adjacent) {
        if (!fallbackUnconnected) fallbackUnconnected = nid;
        continue;
      }
    }
    return { nextNodeId: nid, fallbackUnconnected, missingAttrChoice, coolingDown };
  }
  return { nextNodeId: 0, fallbackUnconnected, missingAttrChoice, coolingDown };
}

const HUD_TEXT_OFFSETS = Object.freeze([0x358, 0x360]);

function _readHudLabelInt(raw, el) {
  for (let i = 0; i < HUD_TEXT_OFFSETS.length; i++) {
    let s;
    try {
      s = String(readStdWString(raw, el + HUD_TEXT_OFFSETS[i]) || '');
    } catch (_) {
      s = '';
    }
    const candidates = [s];
    if (s && !/\d/.test(s)) {
      try {
        candidates.push(String(decodeCaesar29(s) || ''));
      } catch (_) {}
    }
    for (let j = 0; j < candidates.length; j++) {
      const m = /^\s*(\d{1,3})\s*$/.exec(candidates[j]);
      if (m) return Number(m[1]);
    }
  }
  return 0;
}

export function readUnspentPassivePoints(poe2Api, now = Date.now()) {
  const raw = poe2Api || POE2Cache.getRawPOE2?.() || null;
  if (!raw || !isInGameMemorySafe(raw)) return null;
  if (now - _unspentCache.at < 1000) return _unspentCache.value;
  let value = null;
  try {
    if (!isUserPtr(_botLeftAddr) || String(readControlName(raw, _botLeftAddr) || '') !== 'botleft_buttons_layout') {
      _botLeftAddr = 0;
      if (now - _botLeftScanAt >= 5000) {
        _botLeftScanAt = now;
        const root = getGameUi(raw);
        if (isUserPtr(root)) {
          const hud = readDirectUiChildren(raw, root, 160)[103];
          const direct = isUserPtr(hud) ? readDirectUiChildren(raw, hud, 16)[7] : 0;
          _botLeftAddr =
            isUserPtr(direct) && String(readControlName(raw, direct) || '') === 'botleft_buttons_layout'
              ? direct
              : findControlByName(raw, root, 'botleft_buttons_layout', { exact: true, maxDepth: 4, maxNodes: 2048 });
        }
      }
    }
    if (isUserPtr(_botLeftAddr)) {
      const kids = readDirectUiChildren(raw, _botLeftAddr, 8);
      const btn = kids[0];
      if (!isUserPtr(btn) || String(readControlName(raw, btn) || '') !== 'available_points_button') {
        value = null;
      } else {
        const flags = ru32(raw, btn + OFFSETS.UI.Flags);
        if (flags === null) value = null;
        else if ((flags & UI_VISIBLE_MASK) === 0) value = 0;
        else {
          const badge = readDirectUiChildren(raw, btn, 8)[2];
          const badgeOk = isUserPtr(badge) && String(readControlName(raw, badge) || '') === 'num_points';
          const n = badgeOk ? _readHudLabelInt(raw, badge) : 0;
          value = n > 0 ? n : 1;
        }
      }
    }
  } catch (_) {
    value = null;
  }
  _unspentCache = { at: now, value };
  return value;
}

function _readLiveAllocatedPassiveSet(poe2Api, opts) {
  const allocated = new Set();
  if (opts?.allocatedOverride) {
    for (const id of opts.allocatedOverride) allocated.add(Number(id));
    return { allocated, readable: true };
  }
  try {
    const liveIds = readAllocatedPassiveNodeIds(poe2Api, {
      passivePanelAddr: _treePanelOpenType === 'character' ? _treePanelOpenAddr : 0,
      isKnownId: (id) => isKnownPassiveNodeId(id, 'character'),
    });
    if (liveIds && typeof liveIds[Symbol.iterator] === 'function') {
      for (const id of liveIds) allocated.add(Number(id));
    }
  } catch (_) {}
  return { allocated, readable: allocated.size > 0 };
}

export function autoAllocateNextPlannedPassive(poe2Api, opts = null) {
  ensureInit();
  const now = Number.isFinite(opts?.now) ? Number(opts.now) : Date.now();
  if (!poe2Api || !isInGameMemorySafe(poe2Api)) return { acted: false, reason: 'not_in_game', nodeId: 0 };

  const areaInfo =
    opts?.areaInfo || (typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : poe2Api.getAreaInfo?.());
  if (!areaInfo || !isNonMapArea(areaInfo)) return { acted: false, reason: 'not_peaceful_area', nodeId: 0 };

  const plan = Array.isArray(_state.characterPlan) ? _state.characterPlan : [];
  if (plan.length === 0) return { acted: false, reason: 'empty_plan', nodeId: 0 };

  const player =
    opts?.player ||
    (typeof POE2Cache.getLocalPlayer === 'function' ? POE2Cache.getLocalPlayer() : poe2Api.getLocalPlayer?.());
  let unspentRaw = opts?.unspentPoints ?? player?.unspentPassivePoints ?? player?.passivePoints;
  if (unspentRaw === undefined || unspentRaw === null) unspentRaw = readUnspentPassivePoints(poe2Api, now);
  if (unspentRaw === null || unspentRaw === undefined) return { acted: false, reason: 'points_unreadable', nodeId: 0 };
  const unspent = Number(unspentRaw) || 0;
  if (unspent !== _autoAllocLastPoints) {
    if (_autoAllocLastPoints >= 0) _failedAutoAllocNodes.clear();
    _autoAllocLastPoints = unspent;
  }
  if (unspent <= 0) return { acted: false, reason: 'no_unspent_points', nodeId: 0 };

  const { allocated, readable } = _readLiveAllocatedPassiveSet(poe2Api, opts);
  if (!readable) return { acted: false, reason: 'live_tree_unreadable', nodeId: 0 };

  let confirmedPrev = false;
  if (_lastAutoAllocNodeId > 0) {
    if (allocated.has(_lastAutoAllocNodeId)) {
      confirmedPrev = true;
      _lastAutoAllocNodeId = 0;
      _lastAutoAllocSentAt = 0;
    } else if (now - _lastAutoAllocSentAt < 1200) {
      return { acted: true, reason: 'waiting_rtt', nodeId: _lastAutoAllocNodeId };
    } else {
      _noteAutoAllocFailure(_lastAutoAllocNodeId, now);
      _lastAutoAllocNodeId = 0;
      _lastAutoAllocSentAt = 0;
    }
  }

  if (now - _lastAutoAllocAt < 450) {
    return { acted: true, reason: 'pacing', nodeId: 0, confirmedPrev };
  }

  const attrChoices =
    _state.attributeChoiceMap && typeof _state.attributeChoiceMap === 'object' ? _state.attributeChoiceMap : null;
  const { nextNodeId, fallbackUnconnected, missingAttrChoice, coolingDown } = _pickNextAllocatablePlanNode(
    plan,
    allocated,
    attrChoices,
    now
  );
  if (nextNodeId <= 0) {
    let reason = 'plan_complete';
    if (missingAttrChoice > 0) reason = 'attribute_choice_missing';
    else if (fallbackUnconnected > 0) reason = 'no_adjacent_node';
    else if (coolingDown > 0) reason = 'cooldown';
    return {
      acted: false,
      reason,
      nodeId: missingAttrChoice || fallbackUnconnected || coolingDown || 0,
      confirmedPrev,
    };
  }

  const isAscendancy = Boolean(getCharacterPassiveAscendancy(nextNodeId));
  const wsRaw = _state.weaponSetMap ? Number(_state.weaponSetMap[String(nextNodeId)] || 0) : 0;
  const weaponSet = isAscendancy ? 0 : wsRaw === 1 || wsRaw === 2 ? wsRaw : 0;
  const choiceRaw = resolveAttributeChoiceId(attrChoices, nextNodeId, plan);
  const choiceNodeId =
    isCharacterAttributePassive(nextNodeId) && _ATTRIBUTE_CHOICE_ID_SET.has(choiceRaw) ? choiceRaw : 0;
  const pkt = buildAllocatePassivePacket(nextNodeId, weaponSet, choiceNodeId);
  if (!pkt || !sendPacketSafe(poe2Api, pkt)) {
    _noteAutoAllocFailure(nextNodeId, now);
    return { acted: false, reason: 'send_failed', nodeId: nextNodeId, confirmedPrev };
  }

  _lastAutoAllocAt = now;
  _lastAutoAllocNodeId = nextNodeId;
  _lastAutoAllocSentAt = now;
  return { acted: true, reason: 'allocated', nodeId: nextNodeId, weaponSet, choiceNodeId, confirmedPrev };
}

export function resetAutoAllocateStateForTest() {
  _lastAutoAllocAt = 0;
  _lastAutoAllocNodeId = 0;
  _lastAutoAllocSentAt = 0;
  _failedAutoAllocNodes.clear();
  _autoAllocLastPoints = -1;
  _unspentCache = { at: 0, value: null };
  _botLeftAddr = 0;
  _botLeftScanAt = 0;
}

export const passiveTreePlannerPlugin = {
  onEnable,
  onDisable,
  onDraw,
  onDrawUI,
};

export default passiveTreePlannerPlugin;
