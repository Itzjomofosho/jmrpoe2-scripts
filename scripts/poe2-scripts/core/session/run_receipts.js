export const RECEIPT_VERSION = 1;
export const RECEIPT_DIR = 'logs';
export const RECEIPT_PATH = 'logs/runs.jsonl';
export const RECEIPT_ROTATED_PATH = 'logs/runs.1.jsonl';
export const RECEIPT_FILE_CAP_BYTES = 512 * 1024;
export const RECEIPT_LINE_CAP = 2048;
export const RECEIPT_MEM_CAP = 20;
const SNAP_FIELDS_CAP = 24;

export const STOP_CAUSES = Object.freeze([
  'completed',
  'user',
  'death',
  'stuck',
  'error',
  'timeout',
  'preempted',
  'other',
]);

export function classifyStopCause(cause) {
  const c = String(cause || '').toLowerCase();
  if (!c) return 'other';
  if (STOP_CAUSES.indexOf(c) >= 0) return c;
  if (/complete|done|finish|success/.test(c)) return 'completed';
  if (/user|manual|hotkey|button/.test(c)) return 'user';
  if (/death|died|dead|chicken/.test(c)) return 'death';
  if (/stuck|stall|unreach|loop/.test(c)) return 'stuck';
  if (/error|exception|oom|crash/.test(c)) return 'error';
  if (/timeout|deadline|expire/.test(c)) return 'timeout';
  if (/preempt|switch|takeover|after_run|stop_now|session/.test(c)) return 'preempted';
  return 'other';
}

function numericSnapshot(src) {
  const out = {};
  if (!src || typeof src !== 'object') return out;
  let n = 0;
  for (const k of Object.keys(src)) {
    if (n >= SNAP_FIELDS_CAP) break;
    const v = src[k];
    if (typeof v === 'number' && Number.isFinite(v)) {
      out[k] = v;
      n++;
    }
  }
  return out;
}

export class RunReceipts {
  constructor(fsApi = null, opts = null) {
    this.fs = fsApi;
    const o = opts || {};
    this.fileCap = Number(o.fileCap) > 0 ? Number(o.fileCap) : RECEIPT_FILE_CAP_BYTES;
    this.persist = o.persist !== false;
    this.version = String(o.version || '');
    this.active = null;
    this.recent = [];
    this.bytes = -1;
    this.dirReady = false;
    this.dropped = 0;
  }

  _fs() {
    if (this.fs) return this.fs;
    return typeof fs !== 'undefined' ? fs : null;
  }

  beginRun(kind, snapshot = null, now = Date.now()) {
    this.active = { kind: String(kind || 'run').slice(0, 32), startedAt: now, start: numericSnapshot(snapshot) };
    return this.active;
  }

  get running() {
    return this.active !== null;
  }

  closeRun(cause, snapshot = null, now = Date.now(), extra = null) {
    const a = this.active;
    if (!a) return null;
    this.active = null;
    const end = numericSnapshot(snapshot);
    const delta = {};
    for (const k of Object.keys(end)) if (k in a.start) delta[k] = end[k] - a.start[k];
    const receipt = {
      v: RECEIPT_VERSION,
      suite: this.version,
      kind: a.kind,
      startedAt: a.startedAt,
      endedAt: now,
      durationMs: Math.max(0, now - a.startedAt),
      cause: classifyStopCause(cause),
      reason: String(cause || '').slice(0, 80),
      start: a.start,
      delta,
    };
    if (extra && typeof extra === 'object') receipt.extra = numericSnapshot(extra);
    this.recent.push(receipt);
    if (this.recent.length > RECEIPT_MEM_CAP) this.recent.shift();
    if (this.persist) this._append(receipt);
    return receipt;
  }

  _append(receipt) {
    const api = this._fs();
    if (!api || typeof api.appendFile !== 'function') return false;
    let line;
    try {
      line = JSON.stringify(receipt);
    } catch (_) {
      this.dropped++;
      return false;
    }
    if (line.length > RECEIPT_LINE_CAP) {
      line = JSON.stringify({
        v: receipt.v,
        kind: receipt.kind,
        cause: receipt.cause,
        endedAt: receipt.endedAt,
        cut: 1,
      });
    }
    line += '\n';
    try {
      if (!this.dirReady) {
        this.dirReady = true;
        try {
          if (typeof api.mkdir === 'function') api.mkdir(RECEIPT_DIR);
        } catch (_) {}
      }
      if (this.bytes < 0 || this.bytes + line.length > this.fileCap) {
        try {
          if (typeof api.unlink === 'function') api.unlink(RECEIPT_ROTATED_PATH);
        } catch (_) {}
        try {
          if (typeof api.rename === 'function') api.rename(RECEIPT_PATH, RECEIPT_ROTATED_PATH);
          else if (typeof api.writeFile === 'function') api.writeFile(RECEIPT_PATH, '');
        } catch (_) {
          if (typeof api.writeFile === 'function') api.writeFile(RECEIPT_PATH, '');
        }
        this.bytes = 0;
      }
      api.appendFile(RECEIPT_PATH, line);
      this.bytes += line.length;
      return true;
    } catch (_) {
      this.dropped++;
      return false;
    }
  }

  list() {
    return this.recent.slice().reverse();
  }

  shift(gap) {
    if (this.active && gap > 0) this.active.startedAt += gap;
  }
}
