import { POE2Cache } from '../poe2_cache.js';
import { isValidServerEntityId } from './packets.js';
import { getTransitionDestinations } from '../ui_tree.js';
import { WORLD_AREA_GRAPH, isHideoutArea } from '../generated/world_areas_db.js';

const _RX_H0 = /^G/i;

function _includesCodeToken(hay, code) {
  let i = hay.indexOf(code);
  while (i >= 0) {
    const c = hay.charCodeAt(i + code.length);
    if (!((c >= 48 && c <= 57) || (c >= 97 && c <= 122))) return true;
    i = hay.indexOf(code, i + 1);
  }
  return false;
}
const _RX_H1 = /\s+/;
const _RX_H2 = /timeportal|gateway/i;
const _RX_H3 = /townportal|multiplexportal/i;
const _RX_H4 = /AreaTransition_Animate/i;

const _hasOwn = Object.prototype.hasOwnProperty;

export const KNOWN_AREA_HASH16 = Object.freeze({
  G1_town: 0x3f70,
  G1_1: 0x0f14,
  G1_2: 0x9875,
  G1_3: 0x9ab2,
  G1_4: 0xcf6a,
  G1_5: 0x42ef,
  G1_6: 0x21db,
  G1_7: 0xe911,
  G1_8: 0x918a,
  G1_9: 0x2bcc,
  G1_10: 0x65b2,
  G1_11: 0xa117,
  G1_12: 0xac89,
  G1_13_1: 0xf0ca,
  G1_13_2: 0x946a,
  G1_14: 0x6123,
  G1_15: 0xc351,
  G2_town: 0x6a61,
  G2_1: 0xf9cf,
  G2_2: 0x9539,
  G2_3: 0xfaaf,
  G3_town: 0xf1ed,
  G3_1: 0x7aec,
  G3_3: 0x9639,
  G3_14: 0x8c3f,
  G4_town: 0xd423,
  G4_1_1: 0x47a7,
  G_Endgame_Town: 0x196e,
  SiteOfTheChosen: 0xb5be,
});

export const ACT2_CARAVAN_STOPS = Object.freeze([
  Object.freeze({ stopRow: 0, areaId: 'G2_1', questFlag: null }),
  Object.freeze({ stopRow: 1, areaId: 'G2_2', questFlag: null }),
  Object.freeze({ stopRow: 2, areaId: 'G2_3a', questFlag: null }),
  Object.freeze({ stopRow: 3, areaId: 'G2_3s', questFlag: 'InSandstormTown' }),
  Object.freeze({ stopRow: 4, areaId: 'G2_4_1', questFlag: null }),
  Object.freeze({ stopRow: 5, areaId: 'G2_5_1', questFlag: null }),
  Object.freeze({ stopRow: 6, areaId: 'G2_6', questFlag: null }),
  Object.freeze({ stopRow: 7, areaId: 'G2_8', questFlag: null }),
  Object.freeze({ stopRow: 8, areaId: 'G2_10_1', questFlag: 'InQuarry' }),
  Object.freeze({ stopRow: 9, areaId: 'G2_12', questFlag: null }),
  Object.freeze({ stopRow: 10, areaId: 'G2_13', questFlag: null }),
  Object.freeze({ stopRow: 11, areaId: 'ExpeditionSubArea_Kalguur_Act2', questFlag: null }),
]);

export const AREA_MAIN_EXIT_ANCHORS = Object.freeze({
  'G1_town->G1_2': Object.freeze({ x: 453, y: 284 }),
});

export const CARAVAN_RAMPS = Object.freeze({
  council: Object.freeze({ x: 563, y: 297 }),
  side: Object.freeze({ x: 386, y: 349 }),
});

export function resolveCaravanStopRow(areaId) {
  if (!areaId || typeof areaId !== 'string') return -1;
  const trimmed = areaId.trim();
  for (let i = 0; i < ACT2_CARAVAN_STOPS.length; i++) {
    if (ACT2_CARAVAN_STOPS[i].areaId === trimmed) return ACT2_CARAVAN_STOPS[i].stopRow;
  }
  return -1;
}

export const WORLD_EXTRA_CONNECTIONS = Object.freeze({
  G2_town: Object.freeze(['G2_3s']),
  G3_2_1: Object.freeze(['G3_2_2', 'G3_7']),
  G3_town: Object.freeze(['G4_town']),
  G3_17: Object.freeze(['G4_town', 'G_Endgame_Town']),
  G4_town: Object.freeze(['G5_1']),
  G5_16: Object.freeze(['G6_town']),
  G6_6_2: Object.freeze(['G_Endgame_Town']),
});

export const ACT3_TIME_PORTAL_ANCHORS = Object.freeze({
  presentExitG3_1: Object.freeze({ x: 255, y: 803 }),
  presentExitG3_3: Object.freeze({ x: 507, y: 996 }),
  pastExitG3_14: Object.freeze({ x: 2357, y: 263 }),
});

export const AREA_EXIT_FRAGMENT_RULES = Object.freeze({
  G1_town: Object.freeze([
    Object.freeze({ fragment: 'lumbermill_transition', dest: 'G1_1' }),
    Object.freeze({ fragment: 'generic_cylinder', dest: 'G1_2' }),
  ]),
  G1_2: Object.freeze([
    Object.freeze({ fragment: 'lumbermill_exterior', dest: 'G1_town' }),
    Object.freeze({ fragment: 'mud_entrance', dest: 'G1_3' }),
    Object.freeze({ fragment: 'exit_woods', dest: 'G1_4' }),
  ]),
  G1_4: Object.freeze([
    Object.freeze({ fragment: '1_4/rooms/clearfell', dest: 'G1_2' }),
    Object.freeze({ fragment: '1_4/rooms/redvale', dest: 'G1_5' }),
    Object.freeze({ fragment: '1_4/rooms/grimtangle', dest: 'G1_6' }),
  ]),
  G1_7: Object.freeze([
    Object.freeze({ fragment: 'mausoleum', dest: 'G1_8' }),
    Object.freeze({ fragment: '1_8', dest: 'G1_8' }),
    Object.freeze({ fragment: 'consort', dest: 'G1_9' }),
    Object.freeze({ fragment: '1_9', dest: 'G1_9' }),
    Object.freeze({ fragment: 'hunting', dest: 'G1_11' }),
    Object.freeze({ fragment: '1_11', dest: 'G1_11' }),
  ]),
  G1_11: Object.freeze([
    Object.freeze({ fragment: 'freythorn', dest: 'G1_12' }),
    Object.freeze({ fragment: '1_12', dest: 'G1_12' }),
    Object.freeze({ fragment: 'farmland', dest: 'G1_13_1' }),
    Object.freeze({ fragment: '1_13_1', dest: 'G1_13_1' }),
  ]),
  G3_town: Object.freeze([
    Object.freeze({ fragment: 'marsh', dest: 'G3_1' }),
    Object.freeze({ fragment: 'jungle', dest: 'G3_3' }),
    Object.freeze({ fragment: 'timeportal', dest: 'G3_14' }),
    Object.freeze({ fragment: 'utzaal', dest: 'G3_14' }),
    Object.freeze({ fragment: 'past_town', dest: 'G3_14' }),
  ]),
});

const WAYPOINT_PATH_RX = /\/Waypoint(?:$|[^a-z])|WaypointTimePresent|MiscellaneousObjects\/Waypoint/i;
const TRANSITION_PATH_RX = /AreaTransition|ExitTransition|Portal|Entrance|Stairs|Elevator|Lift|Bridge/i;

function mergeNodeConnections(id, baseNode) {
  const baseConns = Array.isArray(baseNode?.connections) ? baseNode.connections : [];
  const extra = _hasOwn.call(WORLD_EXTRA_CONNECTIONS, id) ? WORLD_EXTRA_CONNECTIONS[id] : null;
  if (!extra || extra.length === 0) return { id, ...baseNode };
  const merged = [...baseConns];
  for (let i = 0; i < extra.length; i++) {
    if (merged.indexOf(extra[i]) < 0) merged.push(extra[i]);
  }
  return { id, ...baseNode, connections: merged };
}

export function getWorldAreaNode(idOrName) {
  if (!idOrName || typeof idOrName !== 'string') return null;
  const trimmed = idOrName.trim();
  if (!trimmed) return null;
  if (_hasOwn.call(WORLD_AREA_GRAPH, trimmed)) {
    return mergeNodeConnections(trimmed, WORLD_AREA_GRAPH[trimmed]);
  }
  const low = trimmed.toLowerCase();
  const keys = Object.keys(WORLD_AREA_GRAPH);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (k.toLowerCase() === low || String(WORLD_AREA_GRAPH[k]?.name || '').toLowerCase() === low) {
      return mergeNodeConnections(k, WORLD_AREA_GRAPH[k]);
    }
  }
  return null;
}

const _learnedAreaHash16 = new Map();
const LEARNED_HASH16_MAX = 512;
let _hash16SourceMatches = 0;
let _hash16SourceMismatches = 0;

export function isLearnedAreaHash16Trusted() {
  return _hash16SourceMatches >= 1 && _hash16SourceMismatches === 0;
}

export function learnAreaHash16(areaId, hash16) {
  const id = typeof areaId === 'string' ? areaId.trim() : '';
  const h = Number(hash16);
  if (!id || !Number.isInteger(h) || h <= 0 || h > 0xffff) return false;
  if (!_hasOwn.call(WORLD_AREA_GRAPH, id)) return false;
  const known = _resolveStaticAreaHash16(id);
  if (known > 0) {
    if (known === h) _hash16SourceMatches++;
    else _hash16SourceMismatches++;
    return false;
  }
  if (_learnedAreaHash16.get(id) === h) return false;
  for (const k in KNOWN_AREA_HASH16) {
    if (KNOWN_AREA_HASH16[k] === h) return false;
  }
  for (const [k, v] of _learnedAreaHash16) {
    if (v === h && k !== id) _learnedAreaHash16.delete(k);
  }
  if (!_learnedAreaHash16.has(id) && _learnedAreaHash16.size >= LEARNED_HASH16_MAX) return false;
  _learnedAreaHash16.set(id, h);
  return true;
}

export function learnAreaHash16FromTransitions(list) {
  let n = 0;
  if (!Array.isArray(list)) return 0;
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    if (t && t.isInArea !== true && learnAreaHash16(String(t.destinationAreaId || ''), t.destinationHash16)) n++;
  }
  return n;
}

export function getLearnedAreaHash16Map() {
  const out = {};
  for (const [k, v] of _learnedAreaHash16) out[k] = v;
  return out;
}

export function clearLearnedAreaHash16() {
  _learnedAreaHash16.clear();
  _hash16SourceMatches = 0;
  _hash16SourceMismatches = 0;
}

export function resolveAreaHash16(areaId, customHashes = null) {
  if (!areaId || typeof areaId !== 'string') return 0;
  if (customHashes && _hasOwn.call(customHashes, areaId) && Number(customHashes[areaId]) > 0) {
    return Number(customHashes[areaId]) & 0xffff;
  }
  const known = _resolveStaticAreaHash16(areaId);
  if (known > 0) return known;
  if (!isLearnedAreaHash16Trusted()) return 0;
  return _learnedAreaHash16.get(areaId) || 0;
}

function _resolveStaticAreaHash16(areaId) {
  if (_hasOwn.call(WORLD_AREA_GRAPH, areaId) && Number(WORLD_AREA_GRAPH[areaId]?.hash16) > 0) {
    return Number(WORLD_AREA_GRAPH[areaId].hash16) & 0xffff;
  }
  if (_hasOwn.call(KNOWN_AREA_HASH16, areaId)) {
    return KNOWN_AREA_HASH16[areaId];
  }
  return 0;
}

function bfsWorldAreaChain(resolvedFrom, resolvedTo, canWarpToTarget, targetHash16, maxHops, unlockedSet, lockedSet) {
  const queue = [{ id: resolvedFrom, steps: [] }];
  const visited = new Set([resolvedFrom]);

  while (queue.length > 0) {
    const cur = queue.shift();
    if (!cur || cur.steps.length >= maxHops) continue;
    const node = getWorldAreaNode(cur.id);
    if (!node) continue;

    const wpLocked = Boolean(lockedSet && lockedSet.has(cur.id));
    if (node.hasWaypoint && !wpLocked && canWarpToTarget && targetHash16 > 0 && cur.id !== resolvedTo) {
      const mustActivateWaypoint = Boolean(unlockedSet && !unlockedSet.has(cur.id));
      return {
        reachable: true,
        done: false,
        steps: [
          ...cur.steps,
          {
            kind: 'waypoint_travel',
            fromAreaId: cur.id,
            toAreaId: resolvedTo,
            targetHash16,
            mustActivateWaypoint,
            reason: `Waypoint warp ${cur.id} -> ${resolvedTo}`,
          },
        ],
        reason: 'transition_then_waypoint',
      };
    }

    const conns = Array.isArray(node.connections) ? node.connections : [];
    for (let i = 0; i < conns.length; i++) {
      const nxt = conns[i];
      if (!nxt || visited.has(nxt)) continue;
      const isKingsmarchBoat = cur.id === 'G4_town';
      const nextSteps = [
        ...cur.steps,
        {
          kind: isKingsmarchBoat ? 'boat_travel' : 'area_transition',
          fromAreaId: cur.id,
          toAreaId: nxt,
          connectionIndex: i,
          reason: isKingsmarchBoat ? `Makoru boat sail ${cur.id} -> ${nxt}` : `Exit ${cur.id} -> ${nxt}`,
        },
      ];
      if (nxt === resolvedTo) {
        return {
          reachable: true,
          done: false,
          steps: nextSteps,
          reason: isKingsmarchBoat ? 'boat_transition_chain' : 'area_transition_chain',
        };
      }
      visited.add(nxt);
      queue.push({ id: nxt, steps: nextSteps });
    }
  }
  return null;
}

function toOptionalStringSet(val) {
  if (val instanceof Set) return val;
  if (Array.isArray(val)) return new Set(val);
  return null;
}

function planPortalFallbackRoute(resolvedFrom, resolvedTo, fromNode, canWarpToTarget, targetHash16, opts) {
  const fallbackTown = fromNode?.parentTown || 'G_Endgame_Town';
  if (fromNode?.isTown || isHideoutArea(resolvedFrom)) return null;
  const portalStep = {
    kind: 'town_portal',
    fromAreaId: resolvedFrom,
    toAreaId: fallbackTown,
    reason: `Open portal from ${resolvedFrom} -> ${fallbackTown}`,
  };
  if (fallbackTown === resolvedTo) {
    return { reachable: true, done: false, steps: [portalStep], reason: 'portal_to_town' };
  }
  if (canWarpToTarget) {
    return {
      reachable: true,
      done: false,
      steps: [
        portalStep,
        {
          kind: 'waypoint_travel',
          fromAreaId: fallbackTown,
          toAreaId: resolvedTo,
          targetHash16,
          reason: `Waypoint warp ${fallbackTown} -> ${resolvedTo}`,
        },
      ],
      reason: 'portal_then_waypoint',
    };
  }
  if (!opts?._portalDepth) {
    const onward = planWorldRoute(fallbackTown, resolvedTo, { ...opts, _portalDepth: 1 });
    if (onward && onward.reachable && Array.isArray(onward.steps) && onward.steps.length > 0) {
      return {
        reachable: true,
        done: false,
        steps: [portalStep, ...onward.steps],
        reason: 'portal_then_route',
      };
    }
  }
  return null;
}

export function planWorldRoute(fromAreaId, toAreaId, opts = null) {
  const fromId = String(fromAreaId || '').trim();
  const toId = String(toAreaId || '').trim();
  if (!fromId || !toId) return { reachable: false, done: false, steps: [], reason: 'missing_area_id' };
  if (fromId === toId) return { reachable: true, done: true, steps: [], reason: 'already_in_target' };
  if (toId === 'G_Endgame_Town' && isHideoutArea(fromId)) {
    return { reachable: true, done: true, steps: [], reason: 'already_in_hideout' };
  }

  const fromNode = getWorldAreaNode(fromId);
  const toNode = getWorldAreaNode(toId);
  const resolvedFrom = fromNode ? fromNode.id : fromId;
  const resolvedTo = toNode ? toNode.id : toId;
  if (resolvedFrom === resolvedTo) return { reachable: true, done: true, steps: [], reason: 'already_in_target' };

  const unlockedSet = toOptionalStringSet(opts?.unlockedWaypoints);
  const lockedSet = toOptionalStringSet(opts?.lockedWaypoints);
  const preferWaypoint = opts?.preferWaypoint !== false;
  const maxHops = Math.max(2, Math.min(24, Number(opts?.maxHops) || 12));

  const targetHash16 = resolveAreaHash16(resolvedTo, opts?.customHashes || null);
  const targetIsHubOrTown = Boolean(toNode?.isTown || resolvedTo === 'G_Endgame_Town');
  const notLocked = !lockedSet || !lockedSet.has(resolvedTo);
  const unlockedOk = !unlockedSet || unlockedSet.has(resolvedTo) || targetIsHubOrTown;
  const directConns = Array.isArray(fromNode?.connections) ? fromNode.connections : [];
  const directIdx = directConns.indexOf(resolvedTo);
  const isDirectWarpHub = Boolean(fromNode?.isTown) && resolvedTo !== resolvedFrom;
  const townDirectConnectionWarp = Boolean(isDirectWarpHub && directIdx >= 0 && targetHash16 > 0 && notLocked);
  const canWarpToTarget = Boolean(
    townDirectConnectionWarp ||
    (targetHash16 > 0 && notLocked && unlockedOk && (toNode?.hasWaypoint || targetIsHubOrTown))
  );

  if (resolvedFrom === 'G2_town' && preferWaypoint && notLocked) {
    const stopRow = resolveCaravanStopRow(resolvedTo);
    if (stopRow >= 0) {
      return {
        reachable: true,
        done: false,
        steps: [
          {
            kind: 'caravan_travel',
            fromAreaId: resolvedFrom,
            toAreaId: resolvedTo,
            stopRow,
            reason: `Caravan stop #${stopRow} (${resolvedFrom} -> ${resolvedTo})`,
          },
        ],
        reason: 'direct_caravan_stop',
      };
    }
  }

  if (resolvedFrom === 'G4_town' && directIdx >= 0 && notLocked && (!preferWaypoint || !canWarpToTarget)) {
    return {
      reachable: true,
      done: false,
      steps: [
        {
          kind: 'boat_travel',
          fromAreaId: resolvedFrom,
          toAreaId: resolvedTo,
          connectionIndex: directIdx,
          reason: `Makoru boat sail (${resolvedFrom} -> ${resolvedTo})`,
        },
      ],
      reason: 'direct_boat_sail',
    };
  }

  const fromHasWp = Boolean(fromNode?.hasWaypoint || isHideoutArea(resolvedFrom));
  if (directIdx >= 0 && (!preferWaypoint || !canWarpToTarget || !fromHasWp)) {
    return {
      reachable: true,
      done: false,
      steps: [
        {
          kind: 'area_transition',
          fromAreaId: resolvedFrom,
          toAreaId: resolvedTo,
          connectionIndex: directIdx,
          reason: `Direct exit ${resolvedFrom} -> ${resolvedTo}`,
        },
      ],
      reason: 'direct_transition',
    };
  }

  if (preferWaypoint && fromHasWp && canWarpToTarget) {
    return {
      reachable: true,
      done: false,
      steps: [
        {
          kind: 'waypoint_travel',
          fromAreaId: resolvedFrom,
          toAreaId: resolvedTo,
          targetHash16,
          reason: `Waypoint warp ${resolvedFrom} -> ${resolvedTo}`,
        },
      ],
      reason: 'direct_waypoint',
    };
  }

  const bfsRes = bfsWorldAreaChain(
    resolvedFrom,
    resolvedTo,
    preferWaypoint && canWarpToTarget,
    targetHash16,
    maxHops,
    unlockedSet,
    lockedSet
  );
  if (bfsRes) return bfsRes;

  const portalRoute = planPortalFallbackRoute(resolvedFrom, resolvedTo, fromNode, canWarpToTarget, targetHash16, opts);
  if (portalRoute) return portalRoute;

  return { reachable: false, done: false, steps: [], reason: 'no_world_route' };
}

export function findAreaWaypoint(poe2Api, player, maxDistance = 600) {
  if (!player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) return null;
  let best = null;
  let bestD = Infinity;

  const consider = (e) => {
    if (!e || !Number.isFinite(e.gridX) || !Number.isFinite(e.gridY)) return;
    const pStr = `${e.name || ''} ${e.path || ''} ${e.renderName || ''} ${e.kind || ''}`;
    if (!WAYPOINT_PATH_RX.test(pStr) && String(e.kind || '').toLowerCase() !== 'waypoint') return;
    if (e.isTargetable === false || e.isHostile === true) return;
    const d = Math.hypot(e.gridX - player.gridX, e.gridY - player.gridY);
    if (d > maxDistance) return;
    const hasId = isValidServerEntityId(e.id);
    const bestHasId = Boolean(best && isValidServerEntityId(best.id));
    if ((hasId && !bestHasId) || (hasId === bestHasId && d < bestD)) {
      best = {
        id: hasId ? Number(e.id) : 0,
        gridX: e.gridX,
        gridY: e.gridY,
        worldX: e.worldX ?? e.gridX * (250 / 23),
        worldY: e.worldY ?? e.gridY * (250 / 23),
        name: e.renderName || e.name || 'Waypoint',
        path: e.path || e.name || '',
        dist: d,
      };
      bestD = d;
    }
  };

  try {
    const ents =
      POE2Cache.getEntities({
        nameContains: 'Waypoint',
        lightweight: true,
        includeTileEntities: true,
        maxDistance,
      }) || [];
    for (let i = 0; i < ents.length; i++) consider(ents[i]);
  } catch (_) {}

  if (poe2Api) {
    try {
      const trans = getTransitionDestinations(poe2Api) || [];
      for (let i = 0; i < trans.length; i++) consider(trans[i]);
    } catch (_) {}
  }

  return best;
}

function scoreTransitionRowAndPath(t, currentAreaId, targetAreaId, targetNameLow, prevAreaId, pathLow) {
  const rowIdx = Number(t.destinationRowIndex);
  if (t.destinationRowIndexValidated === true && Number.isInteger(rowIdx) && rowIdx >= 0) {
    const curNode = getWorldAreaNode(currentAreaId);
    const conns = Array.isArray(curNode?.connections) ? curNode.connections : [];
    if (rowIdx < conns.length) {
      if (conns[rowIdx] === targetAreaId) return { score: 720, matched: true, rejected: false };
      if (conns[rowIdx] && conns[rowIdx] !== targetAreaId && conns[rowIdx] === prevAreaId) {
        return { score: 0, matched: false, rejected: true };
      }
    }
  }
  if (!pathLow) return { score: 0, matched: false, rejected: false };
  const areaCodeTail = String(targetAreaId || '')
    .replace(_RX_H0, '')
    .toLowerCase();
  if (areaCodeTail.length >= 3 && _includesCodeToken(pathLow, areaCodeTail)) {
    return { score: 520, matched: true, rejected: false };
  }
  if (targetNameLow && targetNameLow.length >= 5) {
    const words = targetNameLow.split(_RX_H1).filter((w) => w.length >= 5 && w !== 'the' && w !== 'of');
    for (let i = 0; i < words.length; i++) {
      if (pathLow.includes(words[i])) return { score: 480, matched: true, rejected: false };
    }
  }
  return { score: 0, matched: false, rejected: false };
}

function scoreTransitionExitRulesAndAnchors(t, currentAreaId, targetAreaId, pathLow, opts) {
  let score = 0;
  let matched = false;
  const rules = _hasOwn.call(AREA_EXIT_FRAGMENT_RULES, currentAreaId) ? AREA_EXIT_FRAGMENT_RULES[currentAreaId] : null;
  if (rules && pathLow) {
    for (let i = 0; i < rules.length; i++) {
      if (pathLow.includes(rules[i].fragment)) {
        if (rules[i].dest === targetAreaId) {
          score += 750;
          matched = true;
        } else {
          return { score: 0, matched: false, rejected: true };
        }
      }
    }
  }
  const mainKey = `${currentAreaId}->${targetAreaId}`;
  if (_hasOwn.call(AREA_MAIN_EXIT_ANCHORS, mainKey)) {
    const anchor = AREA_MAIN_EXIT_ANCHORS[mainKey];
    const dAnchor = Math.hypot(t.gridX - anchor.x, t.gridY - anchor.y);
    if (dAnchor <= 60) {
      score += 350 - Math.round(dAnchor * 2);
      matched = true;
    } else if (dAnchor > 80) {
      score -= 220;
    }
  }
  if (currentAreaId === 'G3_town' && targetAreaId === 'G3_14') {
    const dPast = Math.hypot(
      t.gridX - ACT3_TIME_PORTAL_ANCHORS.pastExitG3_14.x,
      t.gridY - ACT3_TIME_PORTAL_ANCHORS.pastExitG3_14.y
    );
    if (dPast <= 120 || _RX_H2.test(pathLow)) {
      score += 450;
      matched = true;
    }
  }
  if (currentAreaId === 'G2_town' && pathLow.includes('exittransition')) {
    const preferRamp = opts?.sideRampOpen === true ? CARAVAN_RAMPS.side : CARAVAN_RAMPS.council;
    const otherRamp = opts?.sideRampOpen === true ? CARAVAN_RAMPS.council : CARAVAN_RAMPS.side;
    const dPref = Math.hypot(t.gridX - preferRamp.x, t.gridY - preferRamp.y);
    const dOther = Math.hypot(t.gridX - otherRamp.x, t.gridY - otherRamp.y);
    score += dPref <= dOther ? 260 : 40;
    matched = true;
  }
  return { score, matched, rejected: false };
}

function scoreTransitionForTarget(t, currentAreaId, targetAreaId, targetNameLow, prevAreaId, visitedIds, opts = null) {
  if (!t || !Number.isFinite(t.gridX) || !Number.isFinite(t.gridY) || t.isInArea === true) return -1;
  if (WAYPOINT_PATH_RX.test(String(t.path || t.name || '')) || String(t.kind || '').toLowerCase() === 'waypoint') {
    return -1;
  }
  const destId = String(t.destinationAreaId || '').trim();
  const destName = String(t.destinationAreaName || t.renderName || '')
    .trim()
    .toLowerCase();
  const pathLow = String(t.path || t.name || '').toLowerCase();
  const targetHash16 = resolveAreaHash16(targetAreaId, opts?.customHashes || null);
  const destHash16 = Number(t.destinationHash16) > 0 ? Number(t.destinationHash16) & 0xffff : 0;
  if (destId && destHash16 > 0 && t.isInArea !== true) learnAreaHash16(destId, destHash16);

  if (prevAreaId && destId && destId === prevAreaId && targetAreaId !== prevAreaId) return -1;

  let score = 0;
  let hasDestMatch = false;
  if (destId) {
    if (destId !== targetAreaId) return -1;
    score += 1000;
    hasDestMatch = true;
  }
  if (targetHash16 > 0 && destHash16 > 0) {
    if (destHash16 !== targetHash16) return -1;
    score += 950;
    hasDestMatch = true;
  }
  if (targetNameLow && destName && (destName === targetNameLow || destName.includes(targetNameLow))) {
    score += 800;
    hasDestMatch = true;
  }
  if (!hasDestMatch) {
    const rp = scoreTransitionRowAndPath(t, currentAreaId, targetAreaId, targetNameLow, prevAreaId, pathLow);
    if (rp.rejected) return -1;
    score += rp.score;
    if (rp.matched) hasDestMatch = true;
  }
  const anchorRes = scoreTransitionExitRulesAndAnchors(t, currentAreaId, targetAreaId, pathLow, opts);
  if (anchorRes.rejected) return -1;
  score += anchorRes.score;
  if (anchorRes.matched) hasDestMatch = true;

  if (!hasDestMatch) {
    if (opts?.allowUnlabeledFallback === true && TRANSITION_PATH_RX.test(pathLow) && !_RX_H3.test(pathLow)) {
      score += 120;
    } else {
      return -1;
    }
  }

  if (isValidServerEntityId(t.id)) score += 60;
  if (visitedIds && t.id && visitedIds.has(t.id)) score -= 400;
  return score;
}

function collectTransitionCandidates(poe2Api) {
  const candidates = [];
  if (poe2Api) {
    try {
      const trans = getTransitionDestinations(poe2Api) || [];
      for (let i = 0; i < trans.length; i++) {
        if (trans[i]) candidates.push(trans[i]);
      }
    } catch (_) {}
  }
  try {
    const ents =
      POE2Cache.getEntities({
        nameContains: 'AreaTransition',
        lightweight: true,
        includeTileEntities: true,
        maxDistance: 600,
      }) || [];
    for (let i = 0; i < ents.length; i++) {
      const e = ents[i];
      if (!e || e.isTargetable === false) continue;
      const existing = candidates.find(
        (c) => Math.hypot((c.gridX ?? 0) - (e.gridX ?? 0), (c.gridY ?? 0) - (e.gridY ?? 0)) <= 6
      );
      if (existing) {
        if (!isValidServerEntityId(existing.id) && isValidServerEntityId(e.id)) existing.id = e.id;
        if (!existing.destinationAreaId && e.destinationAreaId) existing.destinationAreaId = e.destinationAreaId;
        if (!existing.destinationAreaName && (e.destinationAreaName || e.renderName)) {
          existing.destinationAreaName = e.destinationAreaName || e.renderName;
        }
        if (!existing.path && (e.path || e.name)) existing.path = e.path || e.name;
      } else {
        candidates.push(e);
      }
    }
  } catch (_) {}
  return candidates;
}

function pickBestTransitionCandidate(
  candidates,
  currentAreaId,
  targetAreaId,
  targetNode,
  targetNameLow,
  prevAreaId,
  visitedIds,
  player,
  opts
) {
  let best = null;
  let bestScore = 0;
  let bestDist = Infinity;
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    const sc = scoreTransitionForTarget(c, currentAreaId, targetAreaId, targetNameLow, prevAreaId, visitedIds, opts);
    if (sc <= 0) continue;
    const d = Math.hypot(c.gridX - player.gridX, c.gridY - player.gridY);
    if (sc > bestScore || (sc === bestScore && d < bestDist)) {
      bestScore = sc;
      bestDist = d;
      best = {
        id: isValidServerEntityId(c.id) ? Number(c.id) : 0,
        gridX: c.gridX,
        gridY: c.gridY,
        worldX: c.worldX ?? c.gridX * (250 / 23),
        worldY: c.worldY ?? c.gridY * (250 / 23),
        destinationAreaId: c.destinationAreaId || targetAreaId,
        destinationAreaName: c.destinationAreaName || targetNode?.name || targetAreaId,
        path: c.path || c.name || '',
        dist: d,
        score: sc,
      };
    }
  }
  return best;
}

export function findMatchingAreaTransition(poe2Api, currentAreaId, targetAreaId, player, opts = null) {
  if (!player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) return null;
  const targetNode = getWorldAreaNode(targetAreaId);
  const targetNameLow = String(targetNode?.name || '').toLowerCase();
  const prevAreaId = String(opts?.previousAreaId || '').trim();
  const visitedIds = opts?.visitedExitIds instanceof Set ? opts.visitedExitIds : null;
  const candidates = collectTransitionCandidates(poe2Api);

  const strictOpts = opts ? { ...opts, allowUnlabeledFallback: false } : null;
  let best = pickBestTransitionCandidate(
    candidates,
    currentAreaId,
    targetAreaId,
    targetNode,
    targetNameLow,
    prevAreaId,
    visitedIds,
    player,
    strictOpts
  );
  if (!best && opts?.allowUnlabeledFallback === true && candidates.length > 0) {
    best = pickBestTransitionCandidate(
      candidates,
      currentAreaId,
      targetAreaId,
      targetNode,
      targetNameLow,
      prevAreaId,
      visitedIds,
      player,
      opts
    );
  }
  return best;
}

function isSameAreaTransition(t, curAreaId, curHash16) {
  if (!t) return false;
  if (t.isInArea === true) return true;
  if (curAreaId && t.destinationAreaId && String(t.destinationAreaId).trim() === curAreaId) return true;
  if (curHash16 > 0 && Number(t.destinationHash16) === curHash16) return true;
  return false;
}

export function findInAreaEntryTransition(poe2Api, player, goalX, goalY, usedIds = null, maxDist = 280, opts = null) {
  if (!player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) return null;
  if (!Number.isFinite(goalX) || !Number.isFinite(goalY)) return null;
  const curAreaId = String(opts?.currentAreaId || '').trim();
  const curHash16 = Number(opts?.currentAreaHash16) > 0 ? Number(opts.currentAreaHash16) & 0xffff : 0;

  const list = [];
  if (poe2Api) {
    try {
      const trans = getTransitionDestinations(poe2Api) || [];
      for (let i = 0; i < trans.length; i++) {
        if (trans[i] && isSameAreaTransition(trans[i], curAreaId, curHash16)) list.push(trans[i]);
      }
    } catch (_) {}
  }
  try {
    const ents =
      POE2Cache.getEntities({
        nameContains: 'AreaTransition',
        lightweight: true,
        maxDistance: maxDist,
      }) || [];
    for (let i = 0; i < ents.length; i++) {
      const e = ents[i];
      if (!e || e.isTargetable === false || !isValidServerEntityId(e.id)) continue;
      const existing = list.find(
        (c) => Math.hypot((c.gridX ?? 0) - (e.gridX ?? 0), (c.gridY ?? 0) - (e.gridY ?? 0)) <= 6
      );
      if (existing) {
        if (!isValidServerEntityId(existing.id)) existing.id = e.id;
      } else if (isSameAreaTransition(e, curAreaId, curHash16) || _RX_H4.test(String(e.name || e.path || ''))) {
        list.push(e);
      }
    }
  } catch (_) {}

  const playerToGoal = Math.hypot(goalX - player.gridX, goalY - player.gridY);
  let best = null;
  let bestMetric = Infinity;

  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    if (!t || !Number.isFinite(t.gridX) || !Number.isFinite(t.gridY)) continue;
    if (!TRANSITION_PATH_RX.test(String(t.path || t.name || t.kind || ''))) continue;
    if (usedIds && t.id && usedIds.has(t.id)) continue;
    const dPlayer = Math.hypot(t.gridX - player.gridX, t.gridY - player.gridY);
    if (dPlayer > maxDist) continue;
    const dGoal = Math.hypot(goalX - t.gridX, goalY - t.gridY);
    if (dGoal > playerToGoal + 45 && dPlayer > 90) continue;
    const metric = dPlayer * 0.55 + dGoal * 0.45 - (isValidServerEntityId(t.id) ? 25 : 0);
    if (metric < bestMetric) {
      bestMetric = metric;
      best = {
        id: isValidServerEntityId(t.id) ? Number(t.id) : 0,
        gridX: t.gridX,
        gridY: t.gridY,
        worldX: t.worldX ?? t.gridX * (250 / 23),
        worldY: t.worldY ?? t.gridY * (250 / 23),
        name: t.destinationAreaName || t.renderName || t.path || 'In-Area Entry',
        path: t.path || t.name || '',
        dist: dPlayer,
      };
    }
  }
  return best;
}

export default {
  KNOWN_AREA_HASH16,
  ACT2_CARAVAN_STOPS,
  WORLD_EXTRA_CONNECTIONS,
  ACT3_TIME_PORTAL_ANCHORS,
  AREA_MAIN_EXIT_ANCHORS,
  CARAVAN_RAMPS,
  AREA_EXIT_FRAGMENT_RULES,
  getWorldAreaNode,
  resolveAreaHash16,
  learnAreaHash16,
  learnAreaHash16FromTransitions,
  getLearnedAreaHash16Map,
  resolveCaravanStopRow,
  planWorldRoute,
  findAreaWaypoint,
  findMatchingAreaTransition,
  findInAreaEntryTransition,
};
