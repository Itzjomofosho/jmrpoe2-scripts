import { POE2Cache, poe2 as cachedPoe2 } from './poe2_cache.js';
import { isInGameMemorySafe, isLoggedOutState } from './core/offsets.js';
import { onSessionReset } from './core/unified_menu_host.js';
import { shelterMoveVeto } from './movement_broker.js';
import {
  buildMoveHeadingPacket,
  buildStopMovementPacket,
  buildBotMovePacket,
  buildClickMoveUpPacket,
  sendPacketSafe,
} from './core/packets.js';

function getPoe2() {
  return POE2Cache.getRawPOE2() || cachedPoe2;
}

function canSendMovement(p) {
  if (!p || !isInGameMemorySafe(p)) return false;
  if (POE2Cache.inLoadingTransition) return false;
  const ai = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  if (ai && ai.isLoaded === false) return false;
  return true;
}

function vetoedByShelter(dirGX, dirGY) {
  if (!POE2Cache.stormShelterZone) return false;
  let pl;
  try {
    pl = POE2Cache.getLocalPlayer();
  } catch (_) {
    pl = null;
  }
  return shelterMoveVeto(dirGX, dirGY, pl);
}

function canSendStopRelease(p) {
  if (!p) return false;
  if (typeof p.getGameStateIndex === 'function' && isLoggedOutState(p) !== false) return false;
  return true;
}

const MAX_DITHER_CALLERS = 32;
const _ditherStates = new Map();
let _motionActive = false;

function resolveDitherState(callerOrState) {
  if (callerOrState && typeof callerOrState === 'object') {
    if (!Number.isFinite(callerOrState.minor)) callerOrState.minor = 0;
    if (typeof callerOrState.lastKey !== 'string') callerOrState.lastKey = '';
    return callerOrState;
  }
  const tag = typeof callerOrState === 'string' && callerOrState.length > 0 ? callerOrState : 'default';
  let st = _ditherStates.get(tag);
  if (!st) {
    if (_ditherStates.size >= MAX_DITHER_CALLERS) {
      const oldestKey = _ditherStates.keys().next().value;
      if (oldestKey !== undefined) _ditherStates.delete(oldestKey);
    }
    st = { minor: 0, lastKey: '' };
    _ditherStates.set(tag, st);
  }
  return st;
}

function resetAllDitherStates() {
  for (const st of _ditherStates.values()) {
    st.minor = 0;
    st.lastKey = '';
  }
}

if (POE2Cache && typeof POE2Cache.onAreaChange === 'function') {
  POE2Cache.onAreaChange(() => {
    resetAllDitherStates();
    _motionActive = false;
  });
}

onSessionReset(() => {
  resetAllDitherStates();
  _motionActive = false;
});

const MOVE_DIR_EPS = 1e-6;

function buildDitheredMovePacket(dirGX, dirGY, callerOrState = 'default') {
  const st = resolveDitherState(callerOrState);
  if (
    !Number.isFinite(dirGX) ||
    !Number.isFinite(dirGY) ||
    (Math.abs(dirGX) < MOVE_DIR_EPS && Math.abs(dirGY) < MOVE_DIR_EPS)
  ) {
    st.minor = 0;
    st.lastKey = '';
    return buildStopMovementPacket();
  }
  const absX = Math.abs(dirGX);
  const absY = Math.abs(dirGY);
  const domX = absX >= absY;
  const domVal = domX ? dirGX : dirGY;
  const minorVal = domX ? dirGY : dirGX;
  const domAbs = domX ? absX : absY;

  const key = (domX ? 'X' : 'Y') + (domVal >= 0 ? '+' : '-');
  if (key !== st.lastKey) {
    st.minor = 0;
    st.lastKey = key;
  }

  const domStep = domVal >= 0 ? 1 : -1;
  const ratio = domAbs < 1e-6 ? 0 : Math.max(-1, Math.min(1, minorVal / domAbs));

  let minorStep = 0;
  if (Math.abs(ratio) < 1e-3) {
    st.minor = 0;
    minorStep = 0;
  } else {
    st.minor += ratio;
    if (st.minor >= 0.5) {
      minorStep = 1;
      st.minor -= 1;
    } else if (st.minor <= -0.5) {
      minorStep = -1;
      st.minor += 1;
    }
  }

  const sx = domX ? domStep : minorStep;
  const sy = domX ? minorStep : domStep;
  return buildMoveHeadingPacket(sx, sy);
}

export function sendSmoothMoveDir(dirGX, dirGY, sprintFlag = 0) {
  if (!Number.isFinite(dirGX) || !Number.isFinite(dirGY)) return false;
  const p = getPoe2();
  const isStop = Math.abs(dirGX) < MOVE_DIR_EPS && Math.abs(dirGY) < MOVE_DIR_EPS;
  if (isStop ? !canSendStopRelease(p) : !canSendMovement(p)) return false;
  if (!isStop && vetoedByShelter(dirGX, dirGY)) return false;
  const ok = sendPacketSafe(
    p,
    buildMoveHeadingPacket(dirGX, dirGY, sprintFlag),
    isStop ? { bypassRateLimit: true } : undefined
  );
  if (ok) _motionActive = !isStop;
  return ok;
}

export function sendMoveGridDir(dirGX, dirGY, callerOrState = 'default') {
  if (!Number.isFinite(dirGX) || !Number.isFinite(dirGY)) return false;
  const p = getPoe2();
  const isStop = Math.abs(dirGX) < MOVE_DIR_EPS && Math.abs(dirGY) < MOVE_DIR_EPS;
  if (isStop ? !canSendStopRelease(p) : !canSendMovement(p)) return false;
  if (!isStop && vetoedByShelter(dirGX, dirGY)) return false;
  const ok = sendPacketSafe(
    p,
    buildDitheredMovePacket(dirGX, dirGY, callerOrState),
    isStop ? { bypassRateLimit: true } : undefined
  );
  if (ok) _motionActive = !isStop;
  return ok;
}

export function sendMoveRaw(deltaX, deltaY, callerOrState = 'default') {
  return sendMoveGridDir(deltaX, deltaY, callerOrState);
}

const DIRECTIONS = Object.freeze({
  n: [1, 1],
  s: [-1, -1],
  e: [1, -1],
  w: [-1, 1],
  ne: [1, 0],
  nw: [0, 1],
  se: [0, -1],
  sw: [-1, 0],
  north: [1, 1],
  south: [-1, -1],
  east: [1, -1],
  west: [-1, 1],
  northeast: [1, 0],
  northwest: [0, 1],
  southeast: [0, -1],
  southwest: [-1, 0],
});

export function move(direction, distance = 100) {
  if (!Number.isFinite(distance) || distance <= 0) return false;
  const dir = DIRECTIONS[String(direction || '').toLowerCase()];
  if (!dir) {
    console.error(`[Movement] Unknown direction: ${direction}`);
    return false;
  }
  const [xMult, yMult] = dir;
  let dx;
  let dy;
  if (xMult !== 0 && yMult !== 0) {
    const scaledDist = Math.max(1, Math.round(distance * Math.SQRT1_2));
    dx = xMult * scaledDist;
    dy = yMult * scaledDist;
  } else {
    dx = xMult * distance;
    dy = yMult * distance;
  }
  return sendMoveRaw(dx, dy, 'dir');
}

export function moveAngle(angleDegrees, distance = 100) {
  if (!Number.isFinite(angleDegrees) || !Number.isFinite(distance) || distance <= 0) return false;
  const radians = (angleDegrees * Math.PI) / 180;
  const screenX = Math.cos(radians);
  const screenY = Math.sin(radians);
  const isoX = screenX + screenY * 2;
  const isoY = -screenX + screenY * 2;
  const magnitude = Math.hypot(isoX, isoY) || 1;
  const dx = (isoX / magnitude) * distance;
  const dy = (isoY / magnitude) * distance;
  return sendMoveRaw(dx, dy, 'angle');
}

export function stopMovement(callerTag = null, opts = null) {
  if (callerTag && typeof callerTag === 'object') {
    callerTag.minor = 0;
    callerTag.lastKey = '';
  } else if (typeof callerTag === 'string' && callerTag.length > 0) {
    const st = _ditherStates.get(callerTag);
    if (st) {
      st.minor = 0;
      st.lastKey = '';
    }
  } else {
    resetAllDitherStates();
  }
  if (opts && opts.onlyIfMoving === true && !_motionActive) return false;
  const p = getPoe2();
  if (!p || (typeof p.getGameStateIndex === 'function' && isLoggedOutState(p) !== false)) return false;
  const ok = sendPacketSafe(p, buildStopMovementPacket(), { bypassRateLimit: true });
  if (ok) _motionActive = false;
  return ok;
}

export function sendBotMoveTo(dx, dy) {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return false;
  const p = getPoe2();
  if (!canSendMovement(p)) return false;
  if (vetoedByShelter(dx, dy)) return false;
  const movePkt = buildBotMovePacket(dx, dy);
  if (!movePkt) return false;
  const ok = sendPacketSafe(p, movePkt);
  if (!ok) return false;
  const upOk = sendPacketSafe(p, buildClickMoveUpPacket(), { bypassRateLimit: true });
  return ok && upOk;
}

export const moveNorth = (d = 100) => move('n', d);
export const moveSouth = (d = 100) => move('s', d);
export const moveEast = (d = 100) => move('e', d);
export const moveWest = (d = 100) => move('w', d);

export default {
  sendSmoothMoveDir,
  sendMoveGridDir,
  sendMoveRaw,
  move,
  moveAngle,
  stopMovement,
  sendBotMoveTo,
  moveNorth,
  moveSouth,
  moveEast,
  moveWest,
};
