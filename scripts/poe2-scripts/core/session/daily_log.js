export const DAILY_LOG_DIR = 'logs';
export const FLUSH_LINES = 20;
export const FLUSH_MS = 5000;
export const DAY_CAP_BYTES = 4 * 1024 * 1024;
const MAX_BUFFER_LINES = 200;

function pad2(n) {
  return n < 10 ? '0' + n : String(n);
}

export function dayStamp(now) {
  const d = new Date(now);
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

export function dailyLogPath(now) {
  return DAILY_LOG_DIR + '/session-' + dayStamp(now) + '.log';
}

export class DailyLog {
  constructor(fsApi = null) {
    this.fs = fsApi;
    this.enabled = false;
    this.buf = [];
    this.day = '';
    this.bytes = 0;
    this.lastFlushAt = 0;
    this.dirReady = false;
    this.dropped = 0;
  }

  _fs() {
    if (this.fs) return this.fs;
    return typeof fs !== 'undefined' ? fs : null;
  }

  log(kind, text, now = Date.now()) {
    if (!this.enabled) return false;
    if (this.buf.length >= MAX_BUFFER_LINES) {
      this.dropped++;
      return false;
    }
    this.buf.push(
      new Date(now).toISOString() + ' [' + String(kind || 'info') + '] ' + String(text || '').slice(0, 400)
    );
    if (this.buf.length >= FLUSH_LINES) this.flush(now);
    return true;
  }

  tick(now = Date.now()) {
    if (this.buf.length > 0 && now - this.lastFlushAt >= FLUSH_MS) this.flush(now);
  }

  flush(now = Date.now()) {
    this.lastFlushAt = now;
    if (this.buf.length === 0) return 0;
    const api = this._fs();
    const lines = this.buf;
    this.buf = [];
    if (!api || typeof api.appendFile !== 'function') return 0;
    const day = dayStamp(now);
    if (day !== this.day) {
      this.day = day;
      this.bytes = 0;
    }
    if (!this.dirReady) {
      this.dirReady = true;
      try {
        if (typeof api.mkdir === 'function') api.mkdir(DAILY_LOG_DIR);
      } catch (_) {}
    }
    const chunk = lines.join('\n') + '\n';
    if (this.bytes + chunk.length > DAY_CAP_BYTES) {
      this.dropped += lines.length;
      return 0;
    }
    try {
      api.appendFile(dailyLogPath(now), chunk);
      this.bytes += chunk.length;
      return lines.length;
    } catch (_) {
      this.dropped += lines.length;
      return 0;
    }
  }
}
