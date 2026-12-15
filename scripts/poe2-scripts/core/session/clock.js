import { registerSuiteTickPreHook } from '../unified_menu_host.js';

export const CLOCK_JUMP_MS = 2000;
export const CLOCK_SHIFT_CAP = 32;

const _shifts = [];
const _names = [];
let _lastTickAt = 0;
let _jumps = 0;
let _lastGap = 0;
let _lastJumpAt = 0;

export function registerDeadlineShift(name, fn) {
  if (typeof fn !== 'function') return false;
  const key = String(name || 'anon');
  const i = _names.indexOf(key);
  if (i >= 0) {
    _shifts[i] = fn;
    return true;
  }
  if (_shifts.length >= CLOCK_SHIFT_CAP) return false;
  _names.push(key);
  _shifts.push(fn);
  return true;
}

export function unregisterDeadlineShift(name) {
  const i = _names.indexOf(String(name || 'anon'));
  if (i < 0) return false;
  _names.splice(i, 1);
  _shifts.splice(i, 1);
  return true;
}

export function shiftTime(t, gap) {
  return Number.isFinite(t) && t > 0 && gap > 0 ? t + gap : t;
}

export function shiftTimes(arr, gap) {
  if (!arr || !(gap > 0)) return;
  for (let i = 0; i < arr.length; i++) arr[i] = shiftTime(arr[i], gap);
}

export function applyClockShift(gap, now = Date.now()) {
  if (!(gap > 0)) return 0;
  let n = 0;
  for (let i = 0; i < _shifts.length; i++) {
    try {
      _shifts[i](gap, now);
      n++;
    } catch (_) {}
  }
  return n;
}

export function noteClockTick(now = Date.now()) {
  const prev = _lastTickAt;
  _lastTickAt = now;
  if (!(prev > 0)) return 0;
  const gap = now - prev;
  if (!(gap > CLOCK_JUMP_MS)) return 0;
  _jumps++;
  _lastGap = gap;
  _lastJumpAt = now;
  applyClockShift(gap, now);
  return gap;
}

export function getClockJumpStats() {
  return { jumps: _jumps, lastGapMs: _lastGap, lastJumpAt: _lastJumpAt, registered: _names.slice() };
}

registerSuiteTickPreHook((now) => {
  noteClockTick(now);
});

export function resetClock(keepShifts = true) {
  _lastTickAt = 0;
  _jumps = 0;
  _lastGap = 0;
  _lastJumpAt = 0;
  if (!keepShifts) {
    _shifts.length = 0;
    _names.length = 0;
  }
}
