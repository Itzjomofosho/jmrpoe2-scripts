import {
  OFFSETS,
  isUserPtr,
  isInGameMemorySafe,
  r64,
  ri32,
  ru32,
  ru16,
  ru8,
  getGameUi,
  readStdWString,
  readControlName,
  findControlByName,
  resolveComponent,
  readAreaTransitionDestRow,
} from './core/offsets.js';
import { WORLD_AREA_GRAPH } from './generated/world_areas_db.js';

export { getGameUi, readControlName, findControlByName };

const _hasOwnGraph = Object.prototype.hasOwnProperty;

export function gateTransitionRowIndex(rowIdx, currentAreaId) {
  const idx = Number(rowIdx);
  if (!Number.isInteger(idx) || idx < 0) return -1;
  const cur = String(currentAreaId || '');
  if (!cur || !_hasOwnGraph.call(WORLD_AREA_GRAPH, cur)) return -1;
  const conns = WORLD_AREA_GRAPH[cur].connections;
  if (!conns || idx >= conns.length || !conns[idx]) return -1;
  return idx;
}

export function isTransitionRowIndexValidated(rowIdx, currentAreaId, destinationAreaId) {
  const idx = gateTransitionRowIndex(rowIdx, currentAreaId);
  const dest = String(destinationAreaId || '');
  if (idx < 0 || !dest) return false;
  return WORLD_AREA_GRAPH[String(currentAreaId)].connections[idx] === dest;
}

const MAX_COMPONENT_BUCKETS = 256;

export function uiRoot(poe2) {
  return getGameUi(poe2);
}

export function uiChildren(poe2, el) {
  const out = [];
  if (!poe2 || !isInGameMemorySafe(poe2) || !isUserPtr(el)) return out;
  const first = r64(poe2, el + OFFSETS.UI.ChildrenFirst);
  const last = r64(poe2, el + OFFSETS.UI.ChildrenLast);
  if (!isUserPtr(first) || !isUserPtr(last) || last <= first) return out;
  if (first % 8 !== 0 || last % 8 !== 0) return out;
  const byteLen = last - first;
  if (byteLen % 8 !== 0 || byteLen > 65536) return out;
  let n = Math.floor(byteLen / 8);
  if (n > 500) n = 500;
  for (let i = 0; i < n; i++) {
    const c = r64(poe2, first + i * 8);
    if (isUserPtr(c)) out.push(c);
  }
  return out;
}

export function uiNav(poe2, root, idxs) {
  let cur = root;
  if (!poe2 || !isInGameMemorySafe(poe2) || !isUserPtr(cur) || !Array.isArray(idxs)) return 0;
  for (let k = 0; k < idxs.length; k++) {
    const i = idxs[k];
    if (!Number.isInteger(i) || i < 0 || i >= 8192) return 0;
    const first = r64(poe2, cur + OFFSETS.UI.ChildrenFirst);
    const last = r64(poe2, cur + OFFSETS.UI.ChildrenLast);
    if (!isUserPtr(first) || !isUserPtr(last) || last <= first || first % 8 !== 0 || last % 8 !== 0) return 0;
    const byteLen = last - first;
    if (byteLen % 8 !== 0 || byteLen > 65536) return 0;
    const count = Math.min(8192, Math.floor(byteLen / 8));
    if (i >= count) return 0;
    cur = r64(poe2, first + i * 8);
    if (!isUserPtr(cur)) return 0;
  }
  return cur;
}

export function uiVisible(poe2, el) {
  if (!poe2 || !isInGameMemorySafe(poe2) || !isUserPtr(el)) return false;
  const f = ru32(poe2, el + OFFSETS.UI.Flags);
  if (f === null) return false;
  return (f & (1 << OFFSETS.UI.VisibleBit)) !== 0;
}

export function uiText(poe2, el, off = OFFSETS.UI.StdWString) {
  const s = _uiTextAt(poe2, el, off);
  if (s || off !== OFFSETS.UI.StdWString || !Number.isFinite(OFFSETS.UI.StdWStringAlt)) return s;
  if (!isUserPtr(el) || !isUserPtr(el + OFFSETS.UI.StdWStringAlt)) return '';
  return readStdWString(poe2, el + OFFSETS.UI.StdWStringAlt) || '';
}

function _uiTextAt(poe2, el, off) {
  if (!poe2 || !isInGameMemorySafe(poe2) || !isUserPtr(el) || !Number.isFinite(off)) return '';
  const targetAddr = el + off;
  if (!isUserPtr(targetAddr)) return '';
  const s = readStdWString(poe2, targetAddr);
  if (s) return s;
  const ssoSize = r64(poe2, targetAddr + 0x10);
  const ssoCap = r64(poe2, targetAddr + 0x18);
  if (ssoSize === 0 && ssoCap !== null && ssoCap >= 1 && ssoCap < 8) return '';
  if (typeof poe2.readWideStringPtr === 'function') {
    const rawPtr = r64(poe2, targetAddr);
    if (!isUserPtr(rawPtr) || rawPtr % 8 !== 0) return '';
    try {
      return poe2.readWideStringPtr(targetAddr) || '';
    } catch (_) {
      return '';
    }
  }
  return '';
}

function normalizeNativeQuest(q) {
  const hasExplicitActive = typeof q.isActive === 'boolean';
  const hasExplicitComplete = q.isComplete !== undefined || q.completed !== undefined || q.isCompleted !== undefined;
  const isComplete = hasExplicitComplete
    ? Boolean(q.isComplete || q.completed || q.isCompleted)
    : hasExplicitActive
      ? !q.isActive
      : false;
  const isActive = hasExplicitActive ? q.isActive : !isComplete;
  return {
    id: String(q.id || q.questId || ''),
    name: String(q.name || q.title || q.id || ''),
    currentObjective: String(q.currentObjective || q.objective || q.stateText || ''),
    stateId: Number(q.stateId ?? q.state ?? 0),
    act: Number(q.act ?? 0),
    isActive,
    isComplete,
  };
}

function readQuestEntriesFromContainer(poe2, container, includeObjective) {
  const out = [];
  if (!isUserPtr(container)) return out;
  const children = uiChildren(poe2, container);
  for (let i = 0; i < children.length; i++) {
    const el = children[i];
    const id = readControlName(poe2, el);
    const titleEl = uiNav(poe2, el, [0, 0, 0]);
    const name = titleEl ? uiText(poe2, titleEl, OFFSETS.UI.StdWString) : uiText(poe2, el, OFFSETS.UI.StdWString);
    const objEl = includeObjective ? uiNav(poe2, el, [0, 0, 1]) : 0;
    const objective = objEl ? uiText(poe2, objEl, OFFSETS.UI.StdWString) : '';
    if (id || name) {
      if (includeObjective) {
        out.push({ id, name, currentObjective: objective, isActive: true, isComplete: false });
      } else {
        out.push({ id, name, isActive: true });
      }
    }
  }
  return out;
}

function hasBinaryGarbageQuestText(val) {
  if (typeof val !== 'string' || val.length === 0) return false;
  for (let i = 0; i < val.length; i++) {
    const c = val.charCodeAt(i);
    if (c < 0x20 || c === 0x7f || c === 0xfffd) return true;
  }
  return false;
}

function isUsableQuestText(val) {
  if (typeof val !== 'string') return false;
  const s = val.trim();
  if (s.length < 2 || hasBinaryGarbageQuestText(s)) return false;
  return /[A-Za-z0-9]{2}/.test(s);
}

function hasUsableNativeQuestTitles(list) {
  if (!Array.isArray(list) || list.length === 0) return true;
  let sawBinaryGarbage = false;
  let sawValidId = false;
  for (let i = 0; i < list.length; i++) {
    const q = list[i];
    if (!q) continue;
    if (isUsableQuestText(q.name) || isUsableQuestText(q.title)) return true;
    if (hasBinaryGarbageQuestText(q.name) || hasBinaryGarbageQuestText(q.title)) sawBinaryGarbage = true;
    if (isUsableQuestText(q.id) || isUsableQuestText(q.questId)) sawValidId = true;
  }
  return !sawBinaryGarbage && sawValidId;
}

export function getQuestList(poe2) {
  if (!poe2 || !isInGameMemorySafe(poe2)) return [];
  if (typeof poe2.getQuests === 'function') {
    try {
      const nativeQuests = poe2.getQuests();
      if (Array.isArray(nativeQuests) && hasUsableNativeQuestTitles(nativeQuests)) {
        const out = [];
        for (let i = 0; i < nativeQuests.length; i++) {
          const q = nativeQuests[i];
          if (q && (q.id || q.questId)) out.push(normalizeNativeQuest(q));
        }
        return out;
      }
    } catch (_) {}
  }

  const root = uiRoot(poe2);
  if (!root) return [];
  const list =
    findControlByName(poe2, root, /quest.*list|world.*quest/i, { maxNodes: 160, maxDepth: 7 }) ||
    uiNav(poe2, root, [23, 7, 1, 3]) ||
    uiNav(poe2, root, [22, 7, 1, 3]);
  return readQuestEntriesFromContainer(poe2, list, true);
}

export function getTrackedQuests(poe2) {
  if (!poe2 || !isInGameMemorySafe(poe2)) return [];
  if (typeof poe2.getQuests === 'function') {
    try {
      const nativeQuests = poe2.getQuests();
      if (Array.isArray(nativeQuests) && hasUsableNativeQuestTitles(nativeQuests)) {
        const out = [];
        for (let i = 0; i < nativeQuests.length; i++) {
          const q = nativeQuests[i];
          if (!q || !(q.id || q.questId)) continue;
          const norm = normalizeNativeQuest(q);
          if (!norm.isActive) continue;
          out.push(norm);
        }
        return out;
      }
    } catch (_) {}
  }

  const root = uiRoot(poe2);
  if (!root) return [];
  const tracker =
    findControlByName(poe2, root, /quest.*tracker/i, { visibleOnly: true, maxNodes: 160, maxDepth: 7 }) ||
    uiNav(poe2, root, [7, 1, 0, 0, 0]);
  return readQuestEntriesFromContainer(poe2, tracker, false);
}

function _walkComponents(poe2, entity, onEntry) {
  if (!poe2 || !isInGameMemorySafe(poe2) || !isUserPtr(entity)) return;
  const ed = r64(poe2, entity + OFFSETS.ENTITY.EntityData);
  if (!isUserPtr(ed)) return;
  const head = r64(poe2, entity + OFFSETS.ENTITY.CompHead);
  if (!isUserPtr(head)) return;
  const headEnd = r64(poe2, entity + OFFSETS.ENTITY.CompHeadEnd);
  const maxCompIdx =
    isUserPtr(headEnd) && headEnd > head && (headEnd - head) % 8 === 0
      ? Math.min(512, Math.floor((headEnd - head) / 8))
      : 512;

  const look = r64(poe2, ed + OFFSETS.ENTITY.CompLookup);
  if (!isUserPtr(look)) return;
  const bb = r64(poe2, look + OFFSETS.ENTITY.CompLookupBucketsBegin);
  const be = r64(poe2, look + OFFSETS.ENTITY.CompLookupBucketsEnd);
  if (!isUserPtr(bb) || !isUserPtr(be) || be <= bb) return;

  const stride = OFFSETS.ENTITY.CompBucketStride;
  const span = be - bb;
  if (span % stride !== 0 || span > 65536) return;
  let n = Math.floor(span / stride);
  if (n > MAX_COMPONENT_BUCKETS) n = MAX_COMPONENT_BUCKETS;

  for (let i = 0; i < n; i++) {
    const np = r64(poe2, bb + i * stride);
    const idx = ri32(poe2, bb + i * stride + 8);
    if (!isUserPtr(np) || idx === null || idx < 0 || idx >= maxCompIdx) continue;
    let name;
    try {
      name = typeof poe2.readCString === 'function' ? poe2.readCString(np) || '' : '';
    } catch (_) {
      name = '';
    }
    if (!name) continue;
    const rawCp = r64(poe2, head + idx * 8);
    const cp = isUserPtr(rawCp) ? rawCp : 0;
    if (onEntry(name, cp)) return;
  }
}

export function getComponent(poe2, entity, name) {
  return resolveComponent(poe2, entity, name);
}

const FORBIDDEN_COMP_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function listComponents(poe2, entity) {
  const out = {};
  _walkComponents(poe2, entity, (n, cp) => {
    if (!FORBIDDEN_COMP_KEYS.has(n)) {
      out[n] = cp;
    }
    return false;
  });
  return out;
}

export function walkEntityMap(poe2, mapHead, max = 2000) {
  const out = [];
  if (!poe2 || !isInGameMemorySafe(poe2) || !isUserPtr(mapHead)) return out;
  const head = r64(poe2, mapHead);
  if (!isUserPtr(head)) return out;
  const root = r64(poe2, head + OFFSETS.RB_NODE.Parent);
  if (!isUserPtr(root) || root === head) return out;

  const stack = [root];
  const seen = new Set();
  while (stack.length > 0 && seen.size < max && out.length < max) {
    const n = stack.pop();
    if (!isUserPtr(n) || n === head || seen.has(n)) continue;
    seen.add(n);

    const isnil = ru8(poe2, n + OFFSETS.RB_NODE.IsNil);
    if (isnil === null || isnil !== 0) continue;

    const ent = r64(poe2, n + OFFSETS.RB_NODE.Value);
    if (isUserPtr(ent)) {
      const id = ru32(poe2, ent + OFFSETS.ENTITY.Id);
      if (id !== null && id < OFFSETS.ENTITY.VisualIdThreshold) {
        out.push(ent);
      }
    }

    const l = r64(poe2, n + OFFSETS.RB_NODE.Left);
    const r = r64(poe2, n + OFFSETS.RB_NODE.Right);
    if (isUserPtr(l) && l !== head && !seen.has(l)) stack.push(l);
    if (isUserPtr(r) && r !== head && !seen.has(r)) stack.push(r);
  }
  return out;
}

export function allAreaEntities(poe2, max = 2000) {
  if (!poe2 || !isInGameMemorySafe(poe2) || typeof poe2.getAreaInstance !== 'function') return [];
  const cap = Math.max(0, Math.floor(Number(max) || 0));
  if (cap === 0) return [];
  if (typeof poe2.getAreaInfo === 'function') {
    try {
      const areaInfo = poe2.getAreaInfo();
      if (areaInfo && areaInfo.isLoaded === false) return [];
    } catch (_) {
      return [];
    }
  }
  let ai;
  try {
    ai = poe2.getAreaInstance() || 0;
  } catch (_) {
    return [];
  }
  if (!isUserPtr(ai)) return [];
  const awake = walkEntityMap(poe2, ai + OFFSETS.AREA.AwakeMap, cap);
  const sleeping = walkEntityMap(poe2, ai + OFFSETS.AREA.SleepingMap, cap);
  const dedup = new Set();
  const out = [];
  for (const list of [awake, sleeping]) {
    for (let i = 0; i < list.length; i++) {
      if (out.length >= cap) return out;
      const ent = list[i];
      if (dedup.has(ent)) continue;
      const isValidByte = ru8(poe2, ent + OFFSETS.ENTITY.IsValid);
      if (isValidByte === null || (isValidByte & 1) !== 0) continue;
      dedup.add(ent);
      out.push(ent);
    }
  }
  return out;
}

function readTransitionComponentMeta(poe2, entityAddr) {
  if (!isUserPtr(entityAddr)) return { destinationRowIndex: -1, transitionMode: 0, isAnimated: false };
  let at = getComponent(poe2, entityAddr, 'AreaTransition');
  let isAnimated = false;
  if (!isUserPtr(at)) {
    at = getComponent(poe2, entityAddr, 'AreaTransition_Animate');
    if (isUserPtr(at)) isAnimated = true;
  }
  if (!isUserPtr(at)) return { destinationRowIndex: -1, transitionMode: 0, isAnimated: false };
  return { ...readTransitionCompFields(poe2, at), isAnimated };
}

function metaField(meta, key) {
  return (meta && meta[key]) || '';
}

function isMetaDestCurrentArea(destId, meta, currentAreaId) {
  return Boolean(!destId && currentAreaId && metaField(meta, 'destinationAreaId') === currentAreaId);
}

function readTransitionCompFields(poe2, at) {
  const rowIdx = ru16(poe2, at + OFFSETS.AREA_TRANSITION.DestRowIdx);
  const row = readAreaTransitionDestRow(poe2, at);
  const modeByte = row ? 0 : ru8(poe2, at + OFFSETS.AREA_TRANSITION.Mode);
  return {
    destinationRowIndex: rowIdx !== null ? rowIdx : -1,
    transitionMode: modeByte !== null ? modeByte : 0,
    destinationAreaId: row ? row.code : '',
    destinationAreaName: row ? row.name : '',
  };
}

export function getTransitionDestinations(poe2) {
  if (!poe2 || !isInGameMemorySafe(poe2)) return [];
  let currentAreaId = '';
  if (typeof poe2.getAreaInfo === 'function') {
    try {
      const areaInfo = poe2.getAreaInfo();
      if (areaInfo && areaInfo.isLoaded === false) return [];
      currentAreaId = String(areaInfo?.areaId || areaInfo?.id || '').trim();
    } catch (_) {
      return [];
    }
  }
  if (typeof poe2.getAreaTransitions === 'function') {
    try {
      const nativeList = poe2.getAreaTransitions();
      if (Array.isArray(nativeList)) {
        const out = [];
        for (let i = 0; i < nativeList.length; i++) {
          const t = nativeList[i];
          if (!t) continue;
          const destId = String(t.destinationAreaId || t.destAreaId || t.destination || '');
          const destName = String(t.destinationAreaName || t.destAreaName || t.name || '');
          const pathStr = String(t.path || '');
          const kindStr = String(t.kind || 'transition');
          const addr = Number(t.address) || 0;
          let entId = Number(t.id) || 0;
          if (entId <= 0 && isUserPtr(addr)) {
            const memId = ru32(poe2, addr + OFFSETS.ENTITY.Id);
            if (memId !== null && memId > 0 && memId < OFFSETS.ENTITY.VisualIdThreshold) {
              entId = memId;
            }
          }
          const meta = !destId && isUserPtr(addr) ? readTransitionComponentMeta(poe2, addr) : null;
          const isInArea =
            Boolean(t.isInArea) ||
            Boolean(destId && currentAreaId && destId === currentAreaId) ||
            isMetaDestCurrentArea(destId, meta, currentAreaId) ||
            /in_?area|elevator|bridge|lift/i.test(kindStr);
          const isAnimated = Boolean(meta?.isAnimated || /AreaTransition_Animate/i.test(pathStr));
          out.push({
            address: addr,
            id: entId,
            path: pathStr,
            kind: kindStr,
            destinationAreaId: destId || metaField(meta, 'destinationAreaId'),
            destinationAreaName: destName || metaField(meta, 'destinationAreaName'),
            destinationHash16: Number(t.destinationHash16 ?? t.destinationHash ?? t.destHash16 ?? 0) & 0xffff,
            destinationAct: t.destinationAct ?? null,
            destinationRowIndex: meta ? gateTransitionRowIndex(meta.destinationRowIndex, currentAreaId) : -1,
            destinationRowIndexValidated: meta
              ? isTransitionRowIndexValidated(
                  meta.destinationRowIndex,
                  currentAreaId,
                  destId || metaField(meta, 'destinationAreaId')
                )
              : false,
            transitionMode: meta ? meta.transitionMode : 0,
            isInArea,
            isAnimated,
            gridX: t.gridX ?? 0,
            gridY: t.gridY ?? 0,
            worldX: t.worldX ?? 0,
            worldY: t.worldY ?? 0,
          });
        }
        return out;
      }
    } catch (_) {}
  }

  const out = [];
  const ents = allAreaEntities(poe2);
  for (let i = 0; i < ents.length; i++) {
    const ent = ents[i];
    let at = getComponent(poe2, ent, 'AreaTransition');
    let isAnimated = false;
    if (!isUserPtr(at)) {
      at = getComponent(poe2, ent, 'AreaTransition_Animate');
      if (isUserPtr(at)) isAnimated = true;
    }
    if (!isUserPtr(at)) continue;
    const fields = readTransitionCompFields(poe2, at);
    const rawRowIdx = fields.destinationRowIndex;
    fields.destinationRowIndex = gateTransitionRowIndex(rawRowIdx, currentAreaId);
    out.push({
      destinationRowIndexValidated: isTransitionRowIndexValidated(rawRowIdx, currentAreaId, fields.destinationAreaId),
      address: ent,
      ...fields,
      isInArea: false,
      isAnimated,
    });
    if (out.length >= 256) break;
  }
  return out;
}

export function scanRipGlobal(poe2, pattern, dispOff, instrLen) {
  if (
    !poe2 ||
    !isInGameMemorySafe(poe2) ||
    typeof poe2.patternScan !== 'function' ||
    typeof pattern !== 'string' ||
    pattern.length === 0 ||
    !Number.isFinite(dispOff) ||
    !Number.isFinite(instrLen)
  ) {
    return 0;
  }
  let m;
  try {
    m = poe2.patternScan(pattern) || 0;
  } catch (_) {
    return 0;
  }
  if (!isUserPtr(m) || !isUserPtr(m + dispOff)) return 0;
  const disp = ri32(poe2, m + dispOff);
  if (disp === null) return 0;
  const target = m + instrLen + disp;
  return isUserPtr(target) ? target : 0;
}
