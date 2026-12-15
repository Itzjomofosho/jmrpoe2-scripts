export const FRESH_INSTANCE_MAX_PER_SESSION = 2;
export const FRESH_INSTANCE_MAX_STRIKES = 3;
export const FRESH_INSTANCE_COOLDOWN_MS = 4000;
export const FRESH_INSTANCE_CHOOSE_ID_CANDIDATE = 0xbc;

export class FreshInstanceGate {
  constructor() {
    this.resets = 0;
    this.strikes = 0;
    this.lastAt = -Infinity;
  }

  decide(now, ctx) {
    if (!ctx || ctx.enabled !== true) return 'disabled';
    if (this.resets >= FRESH_INSTANCE_MAX_PER_SESSION) return 'session-cap';
    if (this.strikes >= FRESH_INSTANCE_MAX_STRIKES) return 'strike-cap';
    if (!ctx.exitVisible) return 'no-exit';
    if (now - this.lastAt < FRESH_INSTANCE_COOLDOWN_MS) return 'cooldown';
    this.strikes += 1;
    this.lastAt = now;
    return 'send';
  }

  noteNewInstance() {
    this.resets += 1;
    this.strikes = 0;
  }

  reset() {
    this.resets = 0;
    this.strikes = 0;
    this.lastAt = -Infinity;
  }
}
