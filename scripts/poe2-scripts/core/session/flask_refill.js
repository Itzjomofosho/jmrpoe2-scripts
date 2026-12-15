export const REFILL_CLEAR_CELLS = 30;
export const REFILL_ABANDON_CLEAR_CELLS = 15;
export const REFILL_FINISH_TARGET_MS = 8000;
export const REFILL_MIN_INTERVAL_MS = 120000;
export const REFILL_MAX_TRIPS_PER_AREA = 2;
export const REFILL_TRIP_TIMEOUT_MS = 90000;

export const REFILL_WHY = Object.freeze({
  NONE: '',
  INACTIVE: 'no-request',
  BUSY: 'trip-in-progress',
  SAME_RAISE: 'already-tripped-for-this-request',
  SAFE_AREA: 'in-town',
  SUB_AREA: 'in-sub-area',
  BOSS: 'boss-fight',
  BREAKER: 'chicken-exit-breaker',
  NO_WELL: 'well-disabled',
  INTERVAL: 'trip-interval',
  AREA_CAP: 'area-trip-cap',
  HOSTILES: 'hostiles-near',
  STOPPING: 'stop-requested',
});

export class FlaskRefillTrip {
  constructor(owner) {
    this.owner = String(owner || 'automation');
    this.phase = '';
    this.returnArea = '';
    this.startedAt = 0;
    this.lastTripAt = 0;
    this.lastReqCount = -1;
    this.waitSince = 0;
    this.why = REFILL_WHY.INACTIVE;
    this.trips = 0;
    this.areaKey = '';
    this.areaTrips = 0;
  }

  shouldStart(req, ctx, now) {
    const c = ctx || {};
    if (this.phase) return this._no(REFILL_WHY.BUSY);
    if (!req || req.active !== true) {
      this.waitSince = 0;
      return this._no(REFILL_WHY.INACTIVE);
    }
    if ((Number(req.count) || 0) === this.lastReqCount) return this._no(REFILL_WHY.SAME_RAISE);
    if (c.stopNow === true) return this._no(REFILL_WHY.STOPPING);
    if (c.inSafeArea === true) return this._no(REFILL_WHY.SAFE_AREA);
    if (c.inSubArea === true) return this._no(REFILL_WHY.SUB_AREA);
    if (c.wellEnabled === false) return this._no(REFILL_WHY.NO_WELL);
    if (c.bossLive === true) return this._no(REFILL_WHY.BOSS);
    if ((Number(c.breakerUntil) || 0) > now) return this._no(REFILL_WHY.BREAKER);
    if (this.lastTripAt > 0 && now >= this.lastTripAt && now - this.lastTripAt < REFILL_MIN_INTERVAL_MS) {
      return this._no(REFILL_WHY.INTERVAL);
    }
    const ak = String(c.areaKey || '');
    if (ak && ak === this.areaKey && this.areaTrips >= REFILL_MAX_TRIPS_PER_AREA) return this._no(REFILL_WHY.AREA_CAP);
    const hd = Number(c.hostileDist);
    const d = Number.isFinite(hd) ? hd : Infinity;
    if (!this.waitSince || now < this.waitSince) this.waitSince = now;
    const waited = now - this.waitSince >= REFILL_FINISH_TARGET_MS;
    if (d < (waited ? REFILL_ABANDON_CLEAR_CELLS : REFILL_CLEAR_CELLS)) return this._no(REFILL_WHY.HOSTILES);
    this.why = REFILL_WHY.NONE;
    return true;
  }

  _no(why) {
    this.why = why;
    return false;
  }

  begin(req, areaId, now, ackFn = null, areaKey = '') {
    const ak = String(areaKey || areaId || '');
    if (ak !== this.areaKey) {
      this.areaKey = ak;
      this.areaTrips = 0;
    }
    this.areaTrips++;
    this.phase = 'to_town';
    this.returnArea = String(areaId || '');
    this.startedAt = now;
    this.lastTripAt = now;
    this.lastReqCount = req ? Number(req.count) || 0 : -1;
    this.waitSince = 0;
    this.trips++;
    if (typeof ackFn === 'function') {
      try {
        ackFn(this.owner);
      } catch (_) {}
    }
    return true;
  }

  tick(inSafeArea, now) {
    if (!this.phase) return '';
    if (inSafeArea && this.phase === 'to_town') this.phase = 'in_town';
    else if (!inSafeArea && this.phase === 'in_town') this.end();
    else if (now - this.startedAt >= REFILL_TRIP_TIMEOUT_MS || now < this.startedAt) this.end();
    return this.phase;
  }

  end() {
    this.phase = '';
    this.returnArea = '';
    this.startedAt = 0;
  }

  returnAllowed(stopAfterRun) {
    return stopAfterRun !== true;
  }

  reset() {
    this.end();
    this.lastTripAt = 0;
    this.lastReqCount = -1;
    this.waitSince = 0;
    this.why = REFILL_WHY.INACTIVE;
    this.areaKey = '';
    this.areaTrips = 0;
  }

  fieldLegMayAct(bossLive, hostileDist, dodging) {
    if (bossLive === true || dodging === true) return false;
    const d = Number(hostileDist);
    return !(Number.isFinite(d) && d < REFILL_ABANDON_CLEAR_CELLS);
  }

  shiftClock(gap) {
    if (!(gap > 0)) return;
    if (this.startedAt > 0) this.startedAt += gap;
    if (this.lastTripAt > 0) this.lastTripAt += gap;
    if (this.waitSince > 0) this.waitSince += gap;
  }
}
