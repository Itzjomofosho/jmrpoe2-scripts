export const LOGIN_BACKOFF_BASE_MS = 15000;
export const LOGIN_BACKOFF_MAX_SHIFT = 3;
export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_ATTEMPT_TIMEOUT_MS = 60000;
export const EXIT_BREAKER_MAX = 3;
export const EXIT_BREAKER_WINDOW_MS = 5 * 60 * 1000;
export const IDLE_GAP_MS = 5000;

export function loginBackoffMs(streak) {
  const n = Math.floor(Number(streak) || 0);
  if (n <= 0) return 0;
  return LOGIN_BACKOFF_BASE_MS * (1 << Math.min(n - 1, LOGIN_BACKOFF_MAX_SHIFT));
}

export const SESSION_GUARD_DEFAULTS = Object.freeze({
  autoRelog: false,
  exitBreaker: true,
  idleLimitSec: 0,
  maxSessionSec: 0,
});

function noop() {}

export class SessionGuard {
  constructor(hooks = {}) {
    this.pause = typeof hooks.pause === 'function' ? hooks.pause : noop;
    this.notify = typeof hooks.notify === 'function' ? hooks.notify : noop;
    this.relogExecutor = hooks.relogExecutor || null;
    this.config = { ...SESSION_GUARD_DEFAULTS };
    this.reset();
  }

  reset() {
    this.stopped = false;
    this.stopReason = '';
    this.needsAttention = false;
    this.loginFailStreak = 0;
    this.nextLoginAt = 0;
    this.loginAttemptAt = 0;
    this.loginPending = false;
    this.loggedOutSince = 0;
    this.relogGapReported = false;
    this._exitT0 = 0;
    this._exitT1 = 0;
    this._exitT2 = 0;
    this._exitN = 0;
    this.sessionStartAt = 0;
    this.lastProgressAt = 0;
    this.idleFired = false;
    this.lastWatchAt = 0;
  }

  setConfig(cfg) {
    if (!cfg || typeof cfg !== 'object') return;
    const c = this.config;
    c.autoRelog = cfg.autoRelog === true;
    c.exitBreaker = cfg.exitBreaker !== false;
    c.idleLimitSec = Math.max(0, Number(cfg.idleLimitSec) || 0);
    c.maxSessionSec = Math.max(0, Number(cfg.maxSessionSec) || 0);
  }

  stop(reason) {
    if (this.stopped) return false;
    this.stopped = true;
    this.needsAttention = true;
    this.stopReason = String(reason || 'stopped');
    try {
      this.pause(this.stopReason);
    } catch (_) {}
    try {
      this.notify('Session stopped', this.stopReason);
    } catch (_) {}
    return true;
  }

  resume(now = Date.now()) {
    this.stopped = false;
    this.stopReason = '';
    this.needsAttention = false;
    this.loginFailStreak = 0;
    this.nextLoginAt = 0;
    this.loginAttemptAt = 0;
    this.loginPending = false;
    this.relogGapReported = false;
    this._exitN = 0;
    this.lastProgressAt = now;
    this.idleFired = false;
  }

  noteInGame(now) {
    if (!this.sessionStartAt) this.sessionStartAt = now;
    if (!this.lastProgressAt) this.lastProgressAt = now;
    this.loggedOutSince = 0;
    if (this.loginPending) {
      this.loginPending = false;
      this.loginAttemptAt = 0;
      this.loginFailStreak = 0;
      this.nextLoginAt = 0;
    }
  }

  noteRecoveredExit(now) {
    this._exitT0 = this._exitT1;
    this._exitT1 = this._exitT2;
    this._exitT2 = now;
    if (this._exitN < EXIT_BREAKER_MAX) this._exitN++;
    if (!this.config.exitBreaker || this._exitN < EXIT_BREAKER_MAX) return false;
    if (now - this._exitT0 > EXIT_BREAKER_WINDOW_MS) return false;
    return this.stop('exit breaker: ' + EXIT_BREAKER_MAX + ' emergency exits within 5 min');
  }

  tickLoggedOut(now) {
    if (!this.loggedOutSince) this.loggedOutSince = now;
    if (this.stopped) return 'stopped';
    if (!this.config.autoRelog) return 'disabled';
    if (!this.relogExecutor || typeof this.relogExecutor.tryLogin !== 'function') {
      if (!this.relogGapReported) {
        this.relogGapReported = true;
        this.stop('auto-relog unavailable: host exposes no login/character-select input API');
      }
      return 'no_executor';
    }
    if (this.loginPending) {
      if (now - this.loginAttemptAt < LOGIN_ATTEMPT_TIMEOUT_MS) return 'pending';
      this.loginPending = false;
      this.loginAttemptAt = 0;
      return this.noteLoginFailure(now) ? 'stopped' : 'waiting';
    }
    if (now < this.nextLoginAt) return 'waiting';
    let ok;
    try {
      ok = Boolean(this.relogExecutor.tryLogin(now));
    } catch (_) {
      ok = false;
    }
    if (!ok) return this.noteLoginFailure(now) ? 'stopped' : 'waiting';
    this.loginAttemptAt = now;
    this.loginPending = true;
    return 'attempt';
  }

  noteLoginFailure(now) {
    this.loginFailStreak++;
    if (this.loginFailStreak >= LOGIN_MAX_FAILURES) {
      return this.stop('auto-relog: ' + LOGIN_MAX_FAILURES + ' login failures in a row');
    }
    this.nextLoginAt = now + loginBackoffMs(this.loginFailStreak);
    return false;
  }

  noteProgress(now) {
    this.lastProgressAt = now;
    this.idleFired = false;
  }

  tickWatchdog(now, armed) {
    if (!armed || this.stopped) {
      this.lastWatchAt = now;
      if (!armed) this.lastProgressAt = now;
      return '';
    }
    if (!this.sessionStartAt) this.sessionStartAt = now;
    if (!this.lastProgressAt) this.lastProgressAt = now;
    const prevWatch = this.lastWatchAt;
    this.lastWatchAt = now;
    if (prevWatch > 0 && now - prevWatch > IDLE_GAP_MS) this.lastProgressAt += now - prevWatch;
    const c = this.config;
    if (c.maxSessionSec > 0 && now - this.sessionStartAt >= c.maxSessionSec * 1000) {
      this.stop('max session length reached');
      return 'max_session';
    }
    if (c.idleLimitSec > 0 && !this.idleFired && now - this.lastProgressAt >= c.idleLimitSec * 1000) {
      this.idleFired = true;
      this.stop('idle watchdog: no progress for ' + c.idleLimitSec + ' s');
      return 'idle';
    }
    return '';
  }
}
