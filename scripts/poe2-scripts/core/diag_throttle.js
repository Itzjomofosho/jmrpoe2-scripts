const _registry = [];
export function listDiagThrottles() {
  return _registry;
}

export function createDiagThrottle(opts = null) {
  const label = String(opts?.label || 'diag');
  const budgetMs = Math.max(0.1, Number(opts?.budgetMs) || 4);
  const strikesToPause = Math.max(1, Math.floor(Number(opts?.strikes) || 3));
  const baseBackoffMs = Math.max(100, Number(opts?.backoffMs) || 5000);
  const maxBackoffMs = Math.max(baseBackoffMs, Number(opts?.maxBackoffMs) || 120000);
  const s = {
    label,
    paused: false,
    reason: '',
    pausedUntil: 0,
    pauses: 0,
    strikes: 0,
    lastCostMs: 0,
    worstCostMs: 0,
    backoffMs: baseBackoffMs,
  };
  const api = {
    allow(now = Date.now()) {
      if (!s.paused) return true;
      if (now < s.pausedUntil) return false;
      s.paused = false;
      s.reason = '';
      s.strikes = 0;
      return true;
    },
    record(costMs, now = Date.now()) {
      const c = Number(costMs);
      if (!Number.isFinite(c) || c < 0) return false;
      s.lastCostMs = c;
      if (c > s.worstCostMs) s.worstCostMs = c;
      if (c <= budgetMs) {
        s.strikes = 0;
        if (s.backoffMs > baseBackoffMs) s.backoffMs = Math.max(baseBackoffMs, s.backoffMs / 2);
        return false;
      }
      s.strikes++;
      if (s.strikes < strikesToPause) return false;
      s.paused = true;
      s.pauses++;
      s.pausedUntil = now + s.backoffMs;
      s.reason =
        label +
        ' write ' +
        c.toFixed(1) +
        'ms > ' +
        budgetMs +
        'ms budget; paused ' +
        Math.round(s.backoffMs / 1000) +
        's';
      s.backoffMs = Math.min(maxBackoffMs, s.backoffMs * 2);
      s.strikes = 0;
      try {
        console.log('[DiagThrottle] ' + s.reason);
      } catch (_) {}
      return true;
    },
    state() {
      return s;
    },
    reset() {
      s.paused = false;
      s.reason = '';
      s.pausedUntil = 0;
      s.strikes = 0;
      s.backoffMs = baseBackoffMs;
    },
  };
  if (opts?.register !== false && _registry.length < 16) _registry.push(api);
  return api;
}
