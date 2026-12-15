import { OFFSETS, isInGameMemorySafe, isLoggedOutState } from './offsets.js';
import { onSessionReset } from './unified_menu_host.js';
import { recordPacket } from './wipe_forensics.js';
import { POE2Cache } from '../poe2_cache.js';

export const ROUTE_BYTE = 0x01;

export const OPCODES = Object.freeze({
  GRID_PICKUP_ITEM: 0x002f,
  GRID_PLACE_ITEM: 0x0031,
  ALLOCATE_PASSIVE: 0x0041,
  WAYPOINT_TRAVEL: 0x0066,
  MOVE_HEADING: 0x006e,
  REVIVE_A: 0x0077,
  USE_ITEM: 0x007b,
  SALVAGE_ITEM: 0x0085,
  FLASK: 0x0097,
  USE_ITEM_ON_ITEM: 0x009a,
  GRID_STACK_PICKUP_ITEM: 0x00a5,
  CHOOSE_NPC_TALK: 0x00ad,
  CLOSE_NPC_TALK: 0x00b1,
  CTRL_PICK_REWARD: 0x00ba,
  VENDOR_SELL_HELD: 0x00bb,
  OPEN_PORTAL: 0x00dd,
  TRADE_ANSWER: 0x00df,
  TRADE_OFFER_ITEM: 0x00e0,
  TRADE_ACCEPT: 0x00e4,
  STASH_TAB: 0x00f4,
  ATLAS_TRAVERSE: 0x0106,
  VERISIUM_SELECT: 0x0108,
  STASH_QUICK_DEPOSIT: 0x010f,
  CTRL_CLICK_MOVE: 0x0114,
  CARAVAN_STOP: 0x0155,
  EXIT_CHAR_SELECT: 0x0185,
  REVIVE_B: 0x018a,
  USE_SKILL: 0x01b7,
  CONTINUE_SKILL: 0x01ba,
  STOP_ACTION: 0x01be,
  CLICK_MOVE_UP: 0x01bf,
  RELEASE_SKILL: 0x01bf,
  PAUSE_REQUEST: 0x0218,
  ROLL_KEY: 0x0307,
  SPRINT_KEEP: 0x0309,
  DEPTHS_RTS: 0x030b,
  VERISIUM_CRAFT: 0x0322,
  CHECKPOINT_TRAVEL: 0x0382,
  CLOSE_UI: 0x039d,
});

export const UI_PANEL_KIND = Object.freeze({
  WORLD_PANEL: 0x00,
  CHECKPOINT_MAP: 0x2a,
  REFORGING_BENCH: 0x3e,
  SALVAGE_BENCH: 0x47,
  RITUAL_REWARDS: 0x31,
});

export const PACKET_CAPS = {
  VERISIUM_CRAFT_ENABLED: false,
  CHANNEL_BURST_ENABLED: false,
  DEPTHS_RTS_ENABLED: false,
  LEGACY_RAW_CTRLCLICK_ENABLED: false,
};

const AXIS_HEADING_EPSILON = 1e-6;
const VISUAL_ENTITY_ID_MIN = OFFSETS.ENTITY.VisualIdThreshold;
const MAX_U32 = 0xffffffff;

const OPCODE_HEX_CACHE = new Map();
{
  const vals = Object.values(OPCODES);
  for (let i = 0; i < vals.length; i++) {
    const op = vals[i];
    OPCODE_HEX_CACHE.set(op, `0x${op.toString(16).padStart(4, '0').toUpperCase()}`);
  }
}

function getOpcodeHex(opVal) {
  let cached = OPCODE_HEX_CACHE.get(opVal);
  if (!cached) {
    cached = `0x${opVal.toString(16).padStart(4, '0').toUpperCase()}`;
    if (OPCODE_HEX_CACHE.size < 256) OPCODE_HEX_CACHE.set(opVal, cached);
  }
  return cached;
}

const FLOOD_WINDOW_MS = 1000;
const DEFAULT_OPCODE_LIMIT_PER_SEC = 40;
const OPCODE_RATE_LIMITS = new Map([
  [OPCODES.GRID_PICKUP_ITEM, 15],
  [OPCODES.GRID_PLACE_ITEM, 15],
  [OPCODES.GRID_STACK_PICKUP_ITEM, 15],
  [OPCODES.ALLOCATE_PASSIVE, 8],
  [OPCODES.WAYPOINT_TRAVEL, 10],
  [OPCODES.CARAVAN_STOP, 10],
  [OPCODES.MOVE_HEADING, 75],
  [OPCODES.USE_SKILL, 60],
  [OPCODES.CONTINUE_SKILL, 60],
  [OPCODES.STOP_ACTION, 60],
  [OPCODES.CLICK_MOVE_UP, 60],
  [OPCODES.FLASK, 20],
  [OPCODES.USE_ITEM, 10],
  [OPCODES.USE_ITEM_ON_ITEM, 12],
  [OPCODES.SALVAGE_ITEM, 12],
  [OPCODES.CHOOSE_NPC_TALK, 15],
  [OPCODES.CLOSE_NPC_TALK, 15],
  [OPCODES.CTRL_PICK_REWARD, 10],
  [OPCODES.VENDOR_SELL_HELD, 15],
  [OPCODES.CHECKPOINT_TRAVEL, 10],
  [OPCODES.CLOSE_UI, 15],
  [OPCODES.OPEN_PORTAL, 12],
  [OPCODES.TRADE_ANSWER, 15],
  [OPCODES.TRADE_OFFER_ITEM, 20],
  [OPCODES.TRADE_ACCEPT, 10],
  [OPCODES.STASH_TAB, 25],
  [OPCODES.ATLAS_TRAVERSE, 15],
  [OPCODES.STASH_QUICK_DEPOSIT, 35],
  [OPCODES.CTRL_CLICK_MOVE, 35],
  [OPCODES.EXIT_CHAR_SELECT, 20],
]);

const _opcodeRateBuckets = new Map();

export function resetPacketRateLimiter() {
  _opcodeRateBuckets.clear();
}

onSessionReset(() => {
  resetPacketRateLimiter();
});

function allowOpcodeSend(opVal, now) {
  const limit = OPCODE_RATE_LIMITS.get(opVal) ?? DEFAULT_OPCODE_LIMIT_PER_SEC;
  let bucket = _opcodeRateBuckets.get(opVal);
  if (!bucket) {
    bucket = { winStart: now, count: 0, lastWarnAt: 0 };
    _opcodeRateBuckets.set(opVal, bucket);
  }
  if (now < bucket.winStart || now - bucket.winStart >= FLOOD_WINDOW_MS) {
    bucket.winStart = now;
    bucket.count = 0;
  }
  if (bucket.count >= limit) {
    if (now - bucket.lastWarnAt >= 2000) {
      bucket.lastWarnAt = now;
      console.warn(`[Packets] Flood guard blocked opcode ${getOpcodeHex(opVal)} (${bucket.count}/${limit} per sec)`);
    }
    return false;
  }
  bucket.count++;
  return true;
}

function isFiniteNumberArg(val) {
  if (val === null || val === undefined || typeof val === 'boolean') return false;
  if (typeof val === 'string' && val.trim() === '') return false;
  const n = Number(val);
  return Number.isFinite(n);
}

export function isValidServerEntityId(val) {
  if (!isFiniteNumberArg(val)) return false;
  const n = Number(val);
  return Number.isInteger(n) && n > 0 && n < VISUAL_ENTITY_ID_MIN;
}

function be32(val) {
  const u = (val | 0) >>> 0;
  return [(u >>> 24) & 0xff, (u >>> 16) & 0xff, (u >>> 8) & 0xff, u & 0xff];
}

function be16(val) {
  const u = (val | 0) & 0xffff;
  return [(u >>> 8) & 0xff, u & 0xff];
}

const DIRECTION_MOVE_MAGNITUDE = 180;

export function encodeCompactInt(val) {
  const n = Number.isFinite(Number(val)) ? Math.trunc(Number(val)) : 0;
  if (n >= -64 && n <= 63) {
    return [n & 0x7f];
  }
  if (n >= -8192 && n <= 8191) {
    return [0x80 | ((n >>> 8) & 0x3f), n & 0xff];
  }
  if (n >= -1048576 && n <= 1048575) {
    return [0xc0 | ((n >>> 16) & 0x1f), (n >>> 8) & 0xff, n & 0xff];
  }
  if (n >= -134217728 && n <= 134217727) {
    return [0xe0 | ((n >>> 24) & 0x0f), (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
  }
  const u = (n | 0) >>> 0;
  return [0xf0, (u >>> 24) & 0xff, (u >>> 16) & 0xff, (u >>> 8) & 0xff, u & 0xff];
}

export function decodeCompactInt(bytes, offset = 0) {
  if (!bytes || offset < 0 || offset >= bytes.length) return null;
  const b = bytes[offset] & 0xff;
  let extra = 4;
  let bits = 32;
  if (b < 0x80) {
    extra = 0;
    bits = 7;
  } else if (b < 0xc0) {
    extra = 1;
    bits = 14;
  } else if (b < 0xe0) {
    extra = 2;
    bits = 21;
  } else if (b < 0xf0) {
    extra = 3;
    bits = 28;
  }
  if (offset + 1 + extra > bytes.length) return null;
  let u = extra === 4 ? 0 : b & (0x7f >>> extra);
  for (let i = 1; i <= extra; i++) {
    u = ((u << 8) | (bytes[offset + i] & 0xff)) >>> 0;
  }
  const value = bits === 32 ? u | 0 : (u << (32 - bits)) >> (32 - bits);
  return { value, nextOffset: offset + 1 + extra };
}

function encodeAxisHeading(v) {
  if (!Number.isFinite(v) || Math.abs(v) < AXIS_HEADING_EPSILON) return [0x00];
  if (v > 0) return [0x80, 0x7f];
  return [0xbf, 0x81];
}

export function normalizeSkillBytes(bytes, weaponIdx = 0) {
  if (!bytes || bytes.length < 4) return null;
  if (
    !isFiniteNumberArg(bytes[0]) ||
    !isFiniteNumberArg(bytes[1]) ||
    !isFiniteNumberArg(bytes[2]) ||
    !isFiniteNumberArg(bytes[3])
  ) {
    return null;
  }
  const b0 = Number(bytes[0]) & 0xff;
  const b1 = Number(bytes[1]) & 0xff;
  const b2 = Number(bytes[2]) & 0xff;
  const b3Raw = Number(bytes[3]) & 0xff;

  const marker = b0 === 0x85 ? 0x86 : b0;
  const wIdx = isFiniteNumberArg(weaponIdx) ? Number(weaponIdx) & 1 : 0;
  const b3 = b3Raw === 0x40 || b3Raw === 0x41 ? 0x40 | wIdx : b3Raw;
  return [marker, b1, b2, b3];
}

export function buildTargetPacket(pb, targetId, gridX, gridY, weaponIdx = 0) {
  const norm = normalizeSkillBytes(pb, weaponIdx);
  if (!norm) return null;
  if (!isValidServerEntityId(targetId) || !isFiniteNumberArg(gridX) || !isFiniteNumberArg(gridY)) {
    return null;
  }
  const idNum = Number(targetId) >>> 0;
  const gx = Math.round(Number(gridX));
  const gy = Math.round(Number(gridY));

  return new Uint8Array([
    0x01,
    0xb7,
    ROUTE_BYTE,
    ...norm,
    0x04,
    0x00,
    0xff,
    0x08,
    ...be32(idNum),
    ...be32(gx),
    ...be32(gy),
  ]);
}

export function buildInteractPacket(entityId, gridX, gridY) {
  return buildTargetPacket([0x20, 0x00, 0xc2, 0x66], entityId, gridX, gridY, 0);
}

export function buildSelfPacket(pb, weaponIdx = 0) {
  const norm = normalizeSkillBytes(pb, weaponIdx);
  if (!norm) return null;
  return new Uint8Array([0x01, 0xb7, ROUTE_BYTE, ...norm, 0x04, 0x00, 0xff, 0x00, ...be32(0), ...be32(0)]);
}

export function buildDirectionalPacket(pb, dx, dy, weaponIdx = 0) {
  const norm = normalizeSkillBytes(pb, weaponIdx);
  if (!norm) return null;
  if (!isFiniteNumberArg(dx) || !isFiniteNumberArg(dy)) return null;
  const x = Math.round(Number(dx));
  const y = Math.round(Number(dy));

  return new Uint8Array([0x01, 0xb7, ROUTE_BYTE, ...norm, 0x04, 0x00, 0xff, 0x00, ...be32(x), ...be32(y)]);
}

export function buildContinuationPacket(pb, dx, dy, weaponIdx = 0) {
  const norm = normalizeSkillBytes(pb, weaponIdx);
  if (!norm) return null;
  if (!isFiniteNumberArg(dx) || !isFiniteNumberArg(dy)) return null;
  const x = Math.round(Number(dx));
  const y = Math.round(Number(dy));

  return new Uint8Array([0x01, 0xba, ROUTE_BYTE, ...be32(x), ...be32(y), ...norm]);
}

export function buildRollKeyPacket(pressed) {
  const v = pressed ? 0x01 : 0x00;
  return new Uint8Array([0x03, 0x07, v, v]);
}

export function buildReleaseSkillKeyPacket(pb, weaponIdx = 0, flag = 0) {
  const norm = normalizeSkillBytes(pb, weaponIdx);
  if (!norm) return null;
  const f = isFiniteNumberArg(flag) ? Number(flag) & 0xff : 0;
  return new Uint8Array([0x01, 0xbf, ROUTE_BYTE, ...norm, f]);
}

export function buildDodgeRollPacket(dx, dy, weaponIdx = 0) {
  const wIdx = isFiniteNumberArg(weaponIdx) ? Number(weaponIdx) & 1 : 0;
  return buildDirectionalPacket([0x80, 0x00, 0x00, 0x40 | wIdx], dx, dy, wIdx);
}

export function buildStopActionPacket() {
  return new Uint8Array([0x01, 0xbe, ROUTE_BYTE]);
}

export function buildStopMovementPacket() {
  return new Uint8Array([0x00, 0x6e, ROUTE_BYTE, 0x00, 0x00, 0x00, 0x00, 0x00]);
}

export function buildMoveHeadingPacket(sx, sy, sprintFlag = 0) {
  if (!isFiniteNumberArg(sx) || !isFiniteNumberArg(sy)) {
    return buildStopMovementPacket();
  }
  const rawX = Number(sx);
  const rawY = Number(sy);
  const x = Math.abs(rawX) < AXIS_HEADING_EPSILON ? 0 : rawX;
  const y = Math.abs(rawY) < AXIS_HEADING_EPSILON ? 0 : rawY;
  const mag = Math.hypot(x, y);
  if (mag < AXIS_HEADING_EPSILON) {
    return buildStopMovementPacket();
  }
  const dx = Math.round((x / mag) * DIRECTION_MOVE_MAGNITUDE);
  const dy = Math.round((y / mag) * DIRECTION_MOVE_MAGNITUDE);
  if (dx === 0 && dy === 0) {
    return buildStopMovementPacket();
  }
  const flag = sprintFlag ? 0x01 : 0x00;
  return new Uint8Array([0x00, 0x6e, ROUTE_BYTE, ...encodeCompactInt(dx), ...encodeCompactInt(dy), 0x00, 0x00, flag]);
}

export function buildBotMovePacket(dx, dy) {
  if (!isFiniteNumberArg(dx) || !isFiniteNumberArg(dy)) return null;
  let x = Number(dx);
  let y = Number(dy);
  const dist = Math.hypot(x, y);
  if (dist < AXIS_HEADING_EPSILON) return null;
  if (dist > 500) {
    const scale = 500 / dist;
    x *= scale;
    y *= scale;
  }
  const rx = Math.round(x);
  const ry = Math.round(y);
  if (rx === 0 && ry === 0) return null;
  return buildDirectionalPacket([0x20, 0x00, 0x29, 0x09], rx, ry, 0);
}

export function buildClickMoveUpPacket() {
  return new Uint8Array([0x01, 0xbf, ROUTE_BYTE, 0x20, 0x00, 0x29, 0x09, 0x00]);
}

export const FLASK_BAR_SLOT_COUNT = 8;
export function buildFlaskPacket(slot) {
  if (!isFiniteNumberArg(slot)) return null;
  const s = Number(slot);
  if (!Number.isInteger(s) || s < 0 || s >= FLASK_BAR_SLOT_COUNT) return null;
  return new Uint8Array([0x00, 0x97, ROUTE_BYTE, 0x00, 0x00, 0x00, s & 0xff]);
}

export function buildExitToCharSelectPacket() {
  return new Uint8Array([0x01, 0x85, 0x00]);
}

export function buildOpenPortalPacket() {
  return new Uint8Array([0x00, 0xdd, ROUTE_BYTE]);
}

export function buildWaypointTravelPacket(areaHash16, waypointEntityId, newInstance = false) {
  if (!isFiniteNumberArg(areaHash16) || !isValidServerEntityId(waypointEntityId)) return null;
  const hash = Number(areaHash16);
  if (!Number.isInteger(hash) || hash <= 0 || hash > 0xffff) return null;
  const wpId = Number(waypointEntityId) >>> 0;
  return new Uint8Array([0x00, 0x66, ROUTE_BYTE, ...be16(hash), ...be32(wpId), newInstance ? 0x01 : 0x00]);
}

export function buildCaravanStopPacket(stopRow) {
  if (!isFiniteNumberArg(stopRow)) return null;
  const row = Number(stopRow);
  if (!Number.isInteger(row) || row < 0 || row > 0xff) return null;
  return new Uint8Array([0x01, 0x55, ROUTE_BYTE, row & 0xff]);
}

export function buildUseInventoryItemPacket(inventoryId, itemId) {
  if (!isFiniteNumberArg(inventoryId) || !isFiniteNumberArg(itemId)) return null;
  const inv = Number(inventoryId);
  const item = Number(itemId);
  if (!Number.isInteger(inv) || inv <= 0 || inv > MAX_U32) return null;
  if (!Number.isInteger(item) || item <= 0 || item > MAX_U32) return null;
  return new Uint8Array([0x00, 0x7b, ROUTE_BYTE, ...be32(inv), ...be32(item)]);
}

export function buildChooseNpcTalkPacket(optionIndex) {
  if (!isFiniteNumberArg(optionIndex)) return null;
  const idx = Number(optionIndex);
  if (!Number.isInteger(idx) || idx < 0 || idx > 0xff) return null;
  return new Uint8Array([0x00, 0xad, ROUTE_BYTE, idx & 0xff]);
}

export function buildCloseNpcTalkPacket() {
  return new Uint8Array([0x00, 0xb1, ROUTE_BYTE]);
}

export function buildCheckpointTravelPacket(nodeNumber) {
  if (!isFiniteNumberArg(nodeNumber)) return null;
  const node = Number(nodeNumber);
  if (!Number.isInteger(node) || node < 0 || node > 0x7f) return null;
  return new Uint8Array([0x03, 0x82, ROUTE_BYTE, node & 0x7f]);
}

export function buildSalvageItemPacket(inventoryId, itemId) {
  if (!isFiniteNumberArg(inventoryId) || !isFiniteNumberArg(itemId)) return null;
  const inv = Number(inventoryId);
  const item = Number(itemId);
  if (!Number.isInteger(inv) || inv <= 0 || inv > MAX_U32) return null;
  if (!Number.isInteger(item) || item <= 0 || item > MAX_U32) return null;
  return new Uint8Array([0x00, 0x85, ROUTE_BYTE, ...be32(inv), ...be32(item)]);
}

export function buildCloseUiPacket(uiKind) {
  if (!isFiniteNumberArg(uiKind)) return null;
  const kind = Number(uiKind);
  if (!Number.isInteger(kind) || kind < 0 || kind > 0xff) return null;
  return new Uint8Array([0x03, 0x9d, ROUTE_BYTE, kind & 0xff]);
}

export function buildTradeOfferItemPacket(inventoryId, itemId, cellX = 0xff, cellY = 0xff) {
  if (!isFiniteNumberArg(inventoryId) || !isFiniteNumberArg(itemId)) return null;
  const inv = Number(inventoryId);
  const item = Number(itemId);
  if (!Number.isInteger(inv) || inv <= 0 || inv > MAX_U32) return null;
  if (!Number.isInteger(item) || item <= 0 || item > MAX_U32) return null;
  const x = isFiniteNumberArg(cellX) ? Number(cellX) & 0xff : 0xff;
  const y = isFiniteNumberArg(cellY) ? Number(cellY) & 0xff : 0xff;
  return new Uint8Array([0x00, 0xe0, ROUTE_BYTE, ...be32(inv), ...be32(item), 0x00, 0x00, x, y, 0x00, 0x00]);
}

export function buildTradeAcceptPacket(revision = 0) {
  if (!isFiniteNumberArg(revision)) return null;
  const rev = Number(revision);
  if (!Number.isInteger(rev) || rev < 0 || rev > MAX_U32) return null;
  return new Uint8Array([0x00, 0xe4, ROUTE_BYTE, ...be32(rev)]);
}

export function buildTradeAnswerPacket(otherId = 0, answer = 0) {
  if (!isFiniteNumberArg(otherId) || !isFiniteNumberArg(answer)) return null;
  const other = Number(otherId);
  const ans = Number(answer);
  if (!Number.isInteger(other) || other < 0 || other > MAX_U32) return null;
  if (!Number.isInteger(ans) || ans < 0 || ans > 0xff) return null;
  return new Uint8Array([0x00, 0xdf, ROUTE_BYTE, ...be32(other), ans & 0xff]);
}

export function buildAllocatePassivePacket(nodeGraphId, weaponSet = 0, choiceNodeId = 0) {
  if (!isFiniteNumberArg(nodeGraphId)) return null;
  const node = Number(nodeGraphId);
  if (!Number.isInteger(node) || node <= 0 || node > 0xffff) return null;
  const ws = isFiniteNumberArg(weaponSet) ? Number(weaponSet) : 0;
  if (!Number.isInteger(ws) || ws < 0 || ws > 2) return null;
  const ch = isFiniteNumberArg(choiceNodeId) ? Number(choiceNodeId) : 0;
  if (!Number.isInteger(ch) || ch < 0 || ch > 0xffff) return null;
  return new Uint8Array([0x00, 0x41, ROUTE_BYTE, ...be16(node), ws & 0xff, ...be16(ch), 0x00]);
}

export function buildCtrlPickRewardPacket(itemId, isExpandedInv = 0) {
  if (!isFiniteNumberArg(itemId)) return null;
  const item = Number(itemId);
  if (!Number.isInteger(item) || item <= 0 || item > MAX_U32) return null;
  const exp = isFiniteNumberArg(isExpandedInv) && Number(isExpandedInv) ? 1 : 0;
  return new Uint8Array([0x00, 0xba, ROUTE_BYTE, ...be32(item), exp]);
}

export function buildStashTabPacket(tabId, stashKind = 0) {
  if (!isFiniteNumberArg(tabId)) return null;
  const id = Number(tabId);
  if (!Number.isInteger(id) || id < 0 || id > 0xffff) return null;
  const kind = isFiniteNumberArg(stashKind) ? Number(stashKind) & 0xff : 0;
  return new Uint8Array([0x00, 0xf4, ROUTE_BYTE, kind, ...be16(id)]);
}

export function buildTraversePacket(actX, actY) {
  if (!isFiniteNumberArg(actX) || !isFiniteNumberArg(actY)) return null;
  const x = Math.round(Number(actX));
  const y = Math.round(Number(actY));
  return new Uint8Array([0x01, 0x06, ROUTE_BYTE, ...be32(x), ...be32(y)]);
}

export function buildRevivePackets() {
  return [new Uint8Array([0x00, 0x77, 0x00, 0x00]), new Uint8Array([0x01, 0x8a, 0x00, 0x02, 0x00, 0x00, 0x00, 0x00])];
}

export function buildVerisiumSelectPacket(recipeIdx, remnantEntityId) {
  if (!isFiniteNumberArg(recipeIdx) || !isValidServerEntityId(remnantEntityId)) return null;
  const idx = Number(recipeIdx);
  if (!Number.isInteger(idx) || idx < 0 || idx > MAX_U32) return null;
  return new Uint8Array([0x01, 0x08, ROUTE_BYTE, ...be32(idx), ...be32(Number(remnantEntityId))]);
}

export function buildVerisiumCommitPacket() {
  if (!PACKET_CAPS.VERISIUM_CRAFT_ENABLED) return null;
  return new Uint8Array([0x02, 0x18, 0x00, 0x00]);
}

export function buildVerisiumCraftPacket(remnantEntityId, action = 0) {
  if (!PACKET_CAPS.VERISIUM_CRAFT_ENABLED) return null;
  if (!isValidServerEntityId(remnantEntityId)) return null;
  if (!isFiniteNumberArg(action)) return null;
  const act = Number(action);
  if (!Number.isInteger(act) || act < 0 || act > 0xff) return null;
  return new Uint8Array([
    0x03,
    0x22,
    ROUTE_BYTE,
    ...be32(Number(remnantEntityId)),
    0x87,
    0xb2,
    0x00,
    0x04,
    act & 0xff,
    0x00,
    0x00,
    0x00,
  ]);
}

export function buildDepthsReturnToSurfacePacket() {
  if (!PACKET_CAPS.DEPTHS_RTS_ENABLED) return null;
  return new Uint8Array([0x03, 0x0b, 0x00]);
}

export function buildGridPickUpItemPacket(invId, itemId) {
  if (!isFiniteNumberArg(invId) || !isFiniteNumberArg(itemId)) return null;
  const inv = Number(invId);
  const item = Number(itemId);
  if (!Number.isInteger(inv) || inv <= 0 || inv > MAX_U32) return null;
  if (!Number.isInteger(item) || item <= 0 || item > MAX_U32) return null;
  return new Uint8Array([0x00, 0x2f, ROUTE_BYTE, ...be32(inv), ...be32(item), 0x00, 0x00, 0x00]);
}

export function buildUseItemOnItemPacket(orbInvId, orbItemId, targetInvId, targetItemId) {
  if (
    !isFiniteNumberArg(orbInvId) ||
    !isFiniteNumberArg(orbItemId) ||
    !isFiniteNumberArg(targetInvId) ||
    !isFiniteNumberArg(targetItemId)
  ) {
    return null;
  }
  const oInv = Number(orbInvId);
  const oItem = Number(orbItemId);
  const tInv = Number(targetInvId);
  const tItem = Number(targetItemId);
  if (!Number.isInteger(oInv) || oInv <= 0 || oInv > MAX_U32) return null;
  if (!Number.isInteger(oItem) || oItem <= 0 || oItem > MAX_U32) return null;
  if (!Number.isInteger(tInv) || tInv <= 0 || tInv > MAX_U32) return null;
  if (!Number.isInteger(tItem) || tItem <= 0 || tItem > MAX_U32) return null;
  return new Uint8Array([0x00, 0x9a, ROUTE_BYTE, ...be32(oInv), ...be32(oItem), ...be32(tInv), ...be32(tItem)]);
}

export function buildStashQuickDepositPacket(tabId, itemId, kindByte = 0, token = 0) {
  if (!isFiniteNumberArg(tabId) || !isFiniteNumberArg(itemId)) return null;
  const tab = Number(tabId);
  const item = Number(itemId);
  if (!Number.isInteger(tab) || tab < 0 || tab > 0xffff) return null;
  if (!Number.isInteger(item) || item <= 0 || item > MAX_U32) return null;
  const kind = isFiniteNumberArg(kindByte) ? Number(kindByte) & 0xff : 0;
  const tok = isFiniteNumberArg(token) ? Number(token) & 0xffff : 0;
  return new Uint8Array([
    0x01,
    0x0f,
    ROUTE_BYTE,
    ...be16(tab),
    ...be32(item),
    kind,
    ...be16(tok),
    0x00,
    0x00,
    0x00,
    0x00,
    0x00,
    0x00,
    0x00,
    0x00,
  ]);
}

export function buildGridPlaceItemPacket(invId, x, y, flags = 0) {
  if (!isFiniteNumberArg(invId) || !isFiniteNumberArg(x) || !isFiniteNumberArg(y)) return null;
  const inv = Number(invId);
  const gx = Number(x);
  const gy = Number(y);
  if (!Number.isInteger(inv) || inv <= 0 || inv > MAX_U32) return null;
  if (!Number.isInteger(gx) || gx < 0 || gx > 64) return null;
  if (!Number.isInteger(gy) || gy < 0 || gy > 64) return null;
  const f = isFiniteNumberArg(flags) ? Number(flags) & 0xff : 0;
  return new Uint8Array([0x00, 0x31, ROUTE_BYTE, ...be32(inv), ...be32(gx), ...be32(gy), f, 0x00, 0x00]);
}

export function buildCtrlClickMovePacket(itemOrCtxHandle, tabOrClickpt, kindByte = 0, token = 0) {
  if (!isFiniteNumberArg(itemOrCtxHandle) || !isFiniteNumberArg(tabOrClickpt)) return null;
  const itemId = Number(itemOrCtxHandle);
  const tab = Number(tabOrClickpt);
  if (!Number.isInteger(itemId) || itemId <= 0 || itemId > MAX_U32) return null;
  if (!Number.isInteger(tab) || tab < 0 || tab > 0xffff) return null;
  const kind = isFiniteNumberArg(kindByte) ? Number(kindByte) & 0xff : 0;
  const tok = isFiniteNumberArg(token) ? Number(token) & 0xffff : 0;
  return new Uint8Array([0x01, 0x14, ROUTE_BYTE, ...be16(tab), ...be32(itemId), kind, ...be16(tok)]);
}

const SEND_ERROR_LOG_INTERVAL_MS = 5000;
let _lastSendErrorLogMs = 0;

export function sendPacketSafe(poe2Api, bytes, opts = null) {
  try {
    if (!poe2Api || typeof poe2Api.sendPacket !== 'function') return false;
    if (!(bytes instanceof Uint8Array) || bytes.length < 2) return false;
    const opVal = ((bytes[0] & 0xff) << 8) | (bytes[1] & 0xff);
    if (typeof poe2Api.getGameStateIndex === 'function' && isLoggedOutState(poe2Api) !== false) {
      return false;
    }
    const isReleaseStop =
      opVal === OPCODES.STOP_ACTION ||
      opVal === OPCODES.CLICK_MOVE_UP ||
      (opVal === OPCODES.MOVE_HEADING && bytes.length === 8 && bytes[3] === 0 && bytes[4] === 0) ||
      (opVal === OPCODES.ROLL_KEY && bytes.length === 4 && bytes[2] === 0 && bytes[3] === 0);
    if (!isReleaseStop && !(opts && opts.allowDuringLoading) && !isInGameMemorySafe(poe2Api)) {
      return false;
    }
    if (!isReleaseStop && opVal !== OPCODES.EXIT_CHAR_SELECT && !(opts && opts.allowDuringLoading)) {
      const liveRaw = typeof POE2Cache.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() : null;
      if (POE2Cache.inLoadingTransition === true && (!liveRaw || poe2Api === liveRaw)) {
        return false;
      }
    }
    if (opVal >= 0 && !(opts && opts.bypassRateLimit)) {
      if (!allowOpcodeSend(opVal, Date.now())) return false;
    }
    const ok = Boolean(poe2Api.sendPacket(bytes));
    if (ok && opVal >= 0) {
      recordPacket(getOpcodeHex(opVal), bytes);
    }
    return ok;
  } catch (e) {
    const now = Date.now();
    if (now - _lastSendErrorLogMs >= SEND_ERROR_LOG_INTERVAL_MS) {
      _lastSendErrorLogMs = now;
      try {
        console.warn('[Packets] sendPacketSafe failed: ' + String((e && e.message) || e));
      } catch (_) {}
    }
    return false;
  }
}

export const _internal = Object.freeze({
  be32,
  be16,
  encodeCompactInt,
  decodeCompactInt,
  encodeAxisHeading,
  AXIS_HEADING_EPSILON,
});
export default OPCODES;
