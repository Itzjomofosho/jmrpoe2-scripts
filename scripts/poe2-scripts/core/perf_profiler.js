import { createDiagThrottle } from './diag_throttle.js';
import { POE2Cache } from '../poe2_cache.js';

const FRAME_RING_CAP = 120;
const STATS_WINDOW = 100;
const MAX_SPANS_PER_FRAME = 128;
const MAX_TRACKED_PLUGINS = 128;
const TABLE_CACHE_MS = 250;
const DEFAULT_FRAME_BUDGET_MS = 16.667;

const _clockScratch = { us: 0, src: 'epoch' };

function readClock() {
  const raw = POE2Cache && typeof POE2Cache.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() : null;
  if (raw && typeof raw.nowMicros === 'function') {
    try {
      const v = raw.nowMicros();
      if (Number.isFinite(v) && v >= 0) {
        _clockScratch.us = v;
        _clockScratch.src = 'qpc';
        return _clockScratch;
      }
    } catch (_) {}
  }
  _clockScratch.us = Date.now() * 1000;
  _clockScratch.src = 'epoch';
  return _clockScratch;
}

function safeDeltaMs(t0Us, t0Src, t1Us, t1Src) {
  if (t0Src !== t1Src) return 0;
  const d = (t1Us - t0Us) / 1000;
  return Number.isFinite(d) && d >= 0 ? d : 0;
}

function getLiveFrameBudgetMs() {
  if (typeof ImGui !== 'undefined' && ImGui && ImGui.io) {
    const ms = Number(ImGui.io.gameFrameMs);
    if (Number.isFinite(ms) && ms >= 1 && ms <= 250) {
      return ms;
    }
  }
  return DEFAULT_FRAME_BUDGET_MS;
}

function makeSpanObject() {
  return {
    start: 0,
    end: 0.01,
    depth: 0,
    label: '',
    plugin: '',
    phase: '',
  };
}

function makeFrameSlot() {
  const spanPool = [makeSpanObject()];
  return {
    frameNumber: 0,
    startUs: 0,
    clockSrc: 'epoch',
    endUs: 0,
    lastSpanEndUs: 0,
    wallMs: 0,
    scriptMs: 0,
    totalMs: 0,
    _topLevelSpanMs: 0,
    spans: [spanPool[0]],
    _spanPool: spanPool,
  };
}

function ensureRootSpanLabel(f) {
  if (!f || !Array.isArray(f.spans) || f.spans.length === 0) return;
  const rootSpan = f.spans[0];
  if (rootSpan && !rootSpan.label) {
    rootSpan.label =
      f.wallMs > f.scriptMs + 0.5
        ? `Frame #${f.frameNumber} (${f.scriptMs.toFixed(2)}ms JS / ${f.wallMs.toFixed(1)}ms wall)`
        : `Frame #${f.frameNumber} (${f.scriptMs.toFixed(2)}ms)`;
  }
}

function cloneFrameSnapshot(f) {
  ensureRootSpanLabel(f);
  const spans = new Array(f.spans.length);
  for (let i = 0; i < f.spans.length; i++) {
    const sp = f.spans[i];
    spans[i] = {
      start: sp.start,
      end: sp.end,
      depth: sp.depth,
      label: sp.label,
      plugin: sp.plugin,
      phase: sp.phase,
    };
  }
  return {
    frameNumber: f.frameNumber,
    startUs: f.startUs,
    endUs: f.endUs,
    wallMs: f.wallMs,
    scriptMs: f.scriptMs,
    totalMs: f.totalMs,
    spans,
  };
}

function makeBucket(key) {
  return {
    key,
    samples: new Float64Array(STATS_WINDOW),
    idx: 0,
    count: 0,
    peakMs: 0,
    lastMs: 0,
    calls: 0,
  };
}

function pushSample(st, ms) {
  if (!Number.isFinite(ms) || ms < 0) return;
  st.samples[st.idx % STATS_WINDOW] = ms;
  st.idx++;
  if (st.count < STATS_WINDOW) st.count++;
  st.lastMs = ms;
  if (ms > st.peakMs) st.peakMs = ms;
  st.calls++;
}

function averageBucket(st) {
  if (!st || st.count === 0) return 0;
  let sum = 0;
  for (let i = 0; i < st.count; i++) sum += st.samples[i];
  return sum / st.count;
}

function summarizeBucket(st) {
  if (!st || st.count === 0) {
    return { avgMs: 0, p95Ms: 0, maxMs: 0, peakMs: 0, lastMs: 0, calls: 0 };
  }
  const vals = new Array(st.count);
  let sum = 0;
  let winMax = 0;
  for (let i = 0; i < st.count; i++) {
    const v = st.samples[i];
    sum += v;
    if (v > winMax) winMax = v;
    vals[i] = v;
  }
  vals.sort((a, b) => a - b);
  const avgMs = sum / st.count;
  const p95Ms = vals[Math.min(vals.length - 1, Math.floor(vals.length * 0.95))];
  return { avgMs, p95Ms, maxMs: winMax, peakMs: st.peakMs, lastMs: st.lastMs, calls: st.calls };
}

class PerfProfilerManager {
  constructor() {
    this.enabled = true;
    this.frozen = false;
    this.spikeThresholdMs = 8.0;

    this._framePool = new Array(FRAME_RING_CAP).fill(null);
    this._scratchFrame = makeFrameSlot();

    this._frameCount = 0;
    this._frameIdx = 0;
    this._currentFrame = null;
    this._depth = 0;
    this._spanStackPool = new Array(16);
    for (let i = 0; i < 16; i++) {
      this._spanStackPool[i] = { pluginName: '', childPluginMs: 0 };
    }
    this._spanStackLen = 0;

    this._worstFrame = null;
    this._worstFrameMs = 0;

    this._pluginStats = new Map();
    this._pluginFrameStats = new Map();
    this._phaseStats = new Map();
    this._framePluginTotals = new Map();

    this._tableCacheAt = 0;
    this._tableCache = null;
    this._historyCache = null;

    this._throttle = createDiagThrottle({ label: 'profiler', budgetMs: 2, strikes: 3, backoffMs: 10000 });
    this._autoPaused = false;
  }

  setUserEnabled(on) {
    this.enabled = Boolean(on);
    this._autoPaused = false;
    if (this._throttle && typeof this._throttle.reset === 'function') this._throttle.reset();
  }

  getPauseReason() {
    return this._autoPaused ? this._throttle.state().reason : '';
  }

  isFrameOpen() {
    return this._currentFrame !== null;
  }

  beginFrame() {
    if (this._autoPaused && this._throttle.allow(Date.now())) {
      this._autoPaused = false;
      this.enabled = true;
    }
    if (!this.enabled) return;
    const clk = readClock();
    const startUs = clk.us;
    const clockSrc = clk.src;
    this._depth = 0;
    this._spanStackLen = 0;
    this._framePluginTotals.clear();
    const frameNumber = POE2Cache && typeof POE2Cache.getFrameNumber === 'function' ? POE2Cache.getFrameNumber() : 0;

    const slot = this._scratchFrame;
    slot.frameNumber = frameNumber;
    slot.startUs = startUs;
    slot.clockSrc = clockSrc;
    slot.endUs = startUs;
    slot.lastSpanEndUs = startUs;
    slot.wallMs = 0;
    slot.scriptMs = 0;
    slot.totalMs = 0;
    slot._topLevelSpanMs = 0;

    const rootSpan = slot._spanPool[0];
    rootSpan.start = 0;
    rootSpan.end = 0.01;
    rootSpan.depth = 0;
    rootSpan.label = '';
    rootSpan.plugin = 'frame';
    rootSpan.phase = 'total';

    slot.spans.length = 0;
    slot.spans.push(rootSpan);
    this._currentFrame = slot;
  }

  endFrame(useLastSpanEnd = false) {
    if (!this.enabled) {
      this._framePluginTotals.clear();
      this._currentFrame = null;
      this._depth = 0;
      this._spanStackLen = 0;
      return;
    }
    if (!this._currentFrame) return;
    const f = this._currentFrame;
    let endUs = Math.max(f.startUs, f.lastSpanEndUs);
    if (!useLastSpanEnd) {
      const clk = readClock();
      if (clk.src === f.clockSrc && clk.us >= endUs) {
        endUs = clk.us;
      }
    }
    f.endUs = endUs;
    f.wallMs = safeDeltaMs(f.startUs, f.clockSrc, endUs, f.clockSrc);
    f.scriptMs = f.spans.length > 1 ? f._topLevelSpanMs : f.wallMs;
    f.totalMs = f.wallMs;

    const rootSpan = f.spans[0];
    rootSpan.end = Math.max(0.01, f.wallMs > 0 ? f.wallMs : f.scriptMs);
    rootSpan.label = '';

    if (!this.frozen) {
      const commitT0 = readClock().us;
      const commitSrc = _clockScratch.src;
      if (!this._commitFrameTotalFn) this._commitFrameTotalFn = this._commitFrameTotal.bind(this);
      this._framePluginTotals.forEach(this._commitFrameTotalFn);

      const ringSlot = this._frameIdx % FRAME_RING_CAP;
      const evicted = this._framePool[ringSlot];
      this._framePool[ringSlot] = f;
      this._scratchFrame = evicted || makeFrameSlot();

      this._frameIdx++;
      if (this._frameCount < FRAME_RING_CAP) {
        this._frameCount++;
      }

      if (f.scriptMs >= this.spikeThresholdMs && f.scriptMs >= this._worstFrameMs) {
        this._worstFrame = cloneFrameSnapshot(f);
        this._worstFrameMs = f.scriptMs;
      }
      const commitT1 = readClock().us;
      const nowMs = Date.now();
      if (this._throttle.record(safeDeltaMs(commitT0, commitSrc, commitT1, _clockScratch.src), nowMs)) {
        this._autoPaused = true;
        this.enabled = false;
      }
    }

    this._framePluginTotals.clear();
    this._currentFrame = null;
    this._spanStackLen = 0;
  }

  _commitFrameTotal(totalPluginMs, pluginKey) {
    let fst = this._pluginFrameStats.get(pluginKey);
    if (!fst) {
      if (this._pluginFrameStats.size >= MAX_TRACKED_PLUGINS) return;
      fst = makeBucket(pluginKey);
      this._pluginFrameStats.set(pluginKey, fst);
    }
    pushSample(fst, totalPluginMs);
  }

  _pushActiveSpan(pluginName) {
    const idx = this._spanStackLen;
    if (idx < this._spanStackPool.length) {
      const slot = this._spanStackPool[idx];
      slot.pluginName = pluginName || '';
      slot.childPluginMs = 0;
    }
    this._spanStackLen = idx + 1;
    return idx;
  }

  _popActiveSpan(f, pushIdx, pluginName, durMs) {
    let childMs = 0;
    if (this._spanStackLen > pushIdx) {
      this._spanStackLen = pushIdx;
      if (pushIdx < this._spanStackPool.length) {
        childMs = this._spanStackPool[pushIdx].childPluginMs;
      }
    }
    if (pushIdx === 0) {
      f._topLevelSpanMs += durMs;
    } else if (pluginName) {
      for (let k = Math.min(pushIdx - 1, this._spanStackPool.length - 1); k >= 0; k--) {
        const anc = this._spanStackPool[k];
        if (anc.pluginName) {
          anc.childPluginMs += durMs;
          break;
        }
      }
    }
    return Math.max(0, durMs - childMs);
  }

  _pushSpan(f, t0, t0Src, t1, t1Src, depth, label, pluginName, phase) {
    if (!f) return;
    if (t0Src !== f.clockSrc || t1Src !== f.clockSrc) return;
    const clampedT1 = Math.max(t0, t1);
    if (clampedT1 > f.lastSpanEndUs) f.lastSpanEndUs = clampedT1;
    const nextIdx = f.spans.length;
    if (nextIdx >= MAX_SPANS_PER_FRAME) return;
    let sp = f._spanPool[nextIdx];
    if (!sp) {
      sp = makeSpanObject();
      f._spanPool[nextIdx] = sp;
    }
    sp.start = Math.max(0, (t0 - f.startUs) / 1000);
    sp.end = Math.max(sp.start, (clampedT1 - f.startUs) / 1000);
    sp.depth = depth;
    sp.label = label;
    sp.plugin = pluginName;
    sp.phase = phase;
    f.spans.push(sp);
  }

  _recordPluginSample(pluginKey, ms, phase = '') {
    if (this.frozen) return;
    let st = this._pluginStats.get(pluginKey);
    if (!st) {
      if (this._pluginStats.size >= MAX_TRACKED_PLUGINS) return;
      st = makeBucket(pluginKey);
      this._pluginStats.set(pluginKey, st);
    }
    pushSample(st, ms);

    this._framePluginTotals.set(pluginKey, (this._framePluginTotals.get(pluginKey) || 0) + ms);

    const phKey = phase === 'onTick' || phase === 'onDraw' || phase === 'onDrawUI' ? phase : 'other';
    let phMap = this._phaseStats.get(pluginKey);
    if (!phMap) {
      if (this._phaseStats.size >= MAX_TRACKED_PLUGINS) return;
      phMap = { onTick: null, onDraw: null, onDrawUI: null, other: null };
      this._phaseStats.set(pluginKey, phMap);
    }
    if (!phMap[phKey]) {
      phMap[phKey] = makeBucket(`${pluginKey}.${phKey}`);
    }
    pushSample(phMap[phKey], ms);
  }

  measure(label, fn, depthOverride = null, pluginName = '', phase = '') {
    if (!this.enabled) return fn();
    if (!this._currentFrame) this.beginFrame();
    const f = this._currentFrame;
    const depth = depthOverride !== null ? depthOverride : Math.min(4, this._depth + 1);
    const c0 = readClock();
    const t0 = c0.us;
    const s0 = c0.src;
    this._depth++;
    const pushIdx = this._pushActiveSpan(pluginName);
    try {
      return fn();
    } finally {
      this._depth = Math.max(0, this._depth - 1);
      if (this.enabled && this._currentFrame === f) {
        const c1 = readClock();
        const t1 = c1.us;
        const s1 = c1.src;
        const durMs = safeDeltaMs(t0, s0, t1, s1);
        const selfMs = this._popActiveSpan(f, pushIdx, pluginName, durMs);
        const cleanLabel = String(label || 'scope');
        this._pushSpan(f, t0, s0, t1, s1, depth, cleanLabel, pluginName || cleanLabel, phase || '');
        if (pluginName) {
          this._recordPluginSample(pluginName, selfMs, phase);
        }
      }
    }
  }

  _measureInvoke0(spanLabel, origFn, ctx, pluginName, phase) {
    if (!this._currentFrame) this.beginFrame();
    const f = this._currentFrame;
    const depth = Math.min(4, this._depth + 1);
    const c0 = readClock();
    const t0 = c0.us;
    const s0 = c0.src;
    this._depth++;
    const pushIdx = this._pushActiveSpan(pluginName);
    try {
      return origFn.call(ctx);
    } finally {
      this._depth = Math.max(0, this._depth - 1);
      if (this.enabled && this._currentFrame === f) {
        const c1 = readClock();
        const t1 = c1.us;
        const s1 = c1.src;
        const durMs = safeDeltaMs(t0, s0, t1, s1);
        const selfMs = this._popActiveSpan(f, pushIdx, pluginName, durMs);
        this._pushSpan(f, t0, s0, t1, s1, depth, spanLabel, pluginName, phase);
        this._recordPluginSample(pluginName, selfMs, phase);
      }
    }
  }

  _measureInvoke(spanLabel, origFn, ctx, args, pluginName, phase) {
    if (!this._currentFrame) this.beginFrame();
    const f = this._currentFrame;
    const depth = Math.min(4, this._depth + 1);
    const c0 = readClock();
    const t0 = c0.us;
    const s0 = c0.src;
    this._depth++;
    const pushIdx = this._pushActiveSpan(pluginName);
    try {
      return origFn.apply(ctx, args);
    } finally {
      this._depth = Math.max(0, this._depth - 1);
      if (this.enabled && this._currentFrame === f) {
        const c1 = readClock();
        const t1 = c1.us;
        const s1 = c1.src;
        const durMs = safeDeltaMs(t0, s0, t1, s1);
        const selfMs = this._popActiveSpan(f, pushIdx, pluginName, durMs);
        this._pushSpan(f, t0, s0, t1, s1, depth, spanLabel, pluginName, phase);
        this._recordPluginSample(pluginName, selfMs, phase);
      }
    }
  }

  wrapPlugin(name, pluginObj) {
    if (!pluginObj || typeof pluginObj !== 'object') return pluginObj;
    const self = this;
    const hooks = ['onTick', 'onDraw', 'onDrawUI'];
    for (let i = 0; i < hooks.length; i++) {
      const hk = hooks[i];
      const orig = pluginObj[hk];
      if (typeof orig !== 'function') continue;
      if (orig._perfWrapped) continue;
      const spanLabel = `${name}.${hk}`;
      const wrapped = function profiledPluginHook() {
        if (!self.enabled) {
          if (arguments.length === 0) return orig.call(this);
          return orig.apply(this, arguments);
        }
        if (arguments.length === 0) {
          return self._measureInvoke0(spanLabel, orig, this, name, hk);
        }
        return self._measureInvoke(spanLabel, orig, this, arguments, name, hk);
      };
      wrapped._perfWrapped = true;
      pluginObj[hk] = wrapped;
    }
    return pluginObj;
  }

  getLatestFrame() {
    if (this._frameCount === 0) return null;
    const idx = (this._frameIdx - 1 + FRAME_RING_CAP) % FRAME_RING_CAP;
    const frame = this._framePool[idx];
    ensureRootSpanLabel(frame);
    return frame;
  }

  getWorstSpikeFrame() {
    return this._worstFrame;
  }

  clearWorstSpike() {
    this._worstFrame = null;
    this._worstFrameMs = 0;
  }

  getFrameTimeHistory(limit = 90) {
    const n = this._frameCount;
    if (n === 0) return [];
    const take = Number.isFinite(limit) ? Math.min(n, Math.max(1, limit | 0)) : n;
    if (
      this._historyCache &&
      this._historyCache.frameIdx === this._frameIdx &&
      this._historyCache.frameCount === n &&
      this._historyCache.take === take
    ) {
      return this._historyCache.arr;
    }
    const out = new Array(take);
    const base = (((this._frameIdx - take) % FRAME_RING_CAP) + FRAME_RING_CAP) % FRAME_RING_CAP;
    for (let i = 0; i < take; i++) {
      const slot = this._framePool[(base + i) % FRAME_RING_CAP];
      out[i] = slot ? (slot.scriptMs ?? slot.totalMs ?? 0) : 0;
    }
    this._historyCache = { frameIdx: this._frameIdx, frameCount: n, take, arr: out };
    return out;
  }

  getPluginTable(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && this._tableCache && now >= this._tableCacheAt && now - this._tableCacheAt < TABLE_CACHE_MS) {
      return this._tableCache;
    }
    const frameBudgetMs = getLiveFrameBudgetMs();
    const rows = [];
    for (const st of this._pluginStats.values()) {
      if (st.count === 0) continue;
      const hookAgg = summarizeBucket(st);
      const frameBucket = this._pluginFrameStats.get(st.key);
      const phMap = this._phaseStats.get(st.key);
      const tickMs = phMap && phMap.onTick ? averageBucket(phMap.onTick) : 0;
      const drawMs = phMap && phMap.onDraw ? averageBucket(phMap.onDraw) : 0;
      const drawUiMs = phMap && phMap.onDrawUI ? averageBucket(phMap.onDrawUI) : 0;

      const hasFrameAgg = Boolean(frameBucket && frameBucket.count > 0);
      const otherMs = !hasFrameAgg && phMap && phMap.other ? averageBucket(phMap.other) : 0;
      const frameAgg = hasFrameAgg ? summarizeBucket(frameBucket) : null;
      const perFrameAvgMs = frameAgg ? frameAgg.avgMs : tickMs + drawMs + drawUiMs + otherMs;
      const perFrameP95Ms = frameAgg ? frameAgg.p95Ms : Math.max(hookAgg.p95Ms, perFrameAvgMs);
      const perFrameMaxMs = frameAgg ? frameAgg.maxMs : hookAgg.maxMs;
      const perFramePeakMs = frameAgg ? frameAgg.peakMs : hookAgg.peakMs;
      const perFrameLastMs = frameAgg ? frameAgg.lastMs : hookAgg.lastMs;

      rows.push({
        plugin: st.key,
        avgMs: perFrameAvgMs,
        hookAvgMs: hookAgg.avgMs,
        p95Ms: perFrameP95Ms,
        maxMs: perFrameMaxMs,
        peakMs: perFramePeakMs,
        lastMs: perFrameLastMs,
        tickAvgMs: tickMs,
        drawAvgMs: drawMs,
        drawUiAvgMs: drawUiMs,
        budgetPct: (perFrameAvgMs / frameBudgetMs) * 100,
        frameBudgetMs,
        calls: hookAgg.calls,
      });
    }
    rows.sort((a, b) => b.avgMs - a.avgMs);
    this._tableCache = rows;
    this._tableCacheAt = now;
    return rows;
  }

  reset() {
    this._frameCount = 0;
    this._frameIdx = 0;
    this._currentFrame = null;
    this._depth = 0;
    this._spanStackLen = 0;
    this._worstFrame = null;
    this._worstFrameMs = 0;
    this._pluginStats.clear();
    this._pluginFrameStats.clear();
    this._phaseStats.clear();
    this._framePluginTotals.clear();
    this._tableCache = null;
    this._tableCacheAt = 0;
    this._historyCache = null;
  }
}

export const PerfProfiler = new PerfProfilerManager();

export function perfScope(label, fn) {
  return PerfProfiler.measure(label, fn, null, '', '');
}

export default PerfProfiler;
