/**
 * Example Community Plugin — PoE2 1.0.0.2.8 Runic Design System v4 Reference Template
 *
 * Demonstrates best-practice community plugin architecture:
 *   - Shared `POE2Cache` reads (never calls POE2Cache.beginFrame())
 *   - `Settings.js` per-character persistence + `POE2Cache.onAreaChange` subscription (unsubscribed in onDisable)
 *   - Telemetry sampling in `onTick()` using `ImGui.io.gameFramerate || ImGui.io.framerate` (never stalls on F12!)
 *   - Runic Design System v4 primitives: `uiKpiStrip`, `uiButton`, `uiHelpMarker`, `withCard`,
 *     `uiToggle`, `uiSliderFloat`, `uiSparkline`, `statusBadge`, `radialGauge`, `pushToast`, `dockButton`
 *   - ZERO per-frame allocations (pre-allocated ring buffer + static options + getCachedMV)
 *   - Stack-safe `withTheme` / `withWindow` rendering inside `onDrawUI()` (respects F12 toggle)
 *
 * No top-level await. Strict SpiderMonkey ES2021 ES module.
 */

import { POE2Cache } from '../../poe2_cache.js';
import { isInGameMemorySafe } from '../../core/offsets.js';
import { Settings } from '../../Settings.js';
import { isEmbeddedWindowMode, onSessionReset } from '../../core/unified_menu_host.js';
import {
  PALETTE,
  escImGui,
  getCachedMV,
  withTheme,
  withWindow,
  setStandaloneWindowHints,
  withCard,
  statusBadge,
  dockButton,
  gradientHeaderBar,
  gradientDivider,
  uiButton,
  uiToggle,
  uiSliderFloat,
  uiSparkline,
  uiKpiStrip,
  uiHelpMarker,
  uiWrappedText,
  radialGauge,
  pushToast,
} from '../../core/imgui_theme.js';

const PLUGIN_NAME = 'example_community';
const MAX_SPARK_SAMPLES = 48;

const DEFAULT_SETTINGS = Object.freeze({
  demoFeatureActive: true,
  demoAlertThreshold: 65.0,
});

let enabled = false;
let demoFeatureActive = true;
let demoAlertThreshold = 65.0;
let _loadedForPlayer = null;
let _areaTransitions = 0;
let _lastAreaId = '';
let _lastFps = 60;
let _areaSub = null;

// Fixed-capacity circular ring buffer + scratch array -> zero shift() / per-frame GC churn
const _fpsRing = new Float64Array(MAX_SPARK_SAMPLES);
const _fpsOrdered = [];
let _fpsHead = 0;
let _fpsCount = 0;

// Pre-allocated static options & callbacks -> ZERO per-frame object allocations
const INIT_WIN_SIZE = Object.freeze({ x: 440, y: 470 });
const WIN_HINTS = { size: INIT_WIN_SIZE, cond: 4 };
const HEADER_OPTS = Object.freeze({
  tone: 'gold',
  badge: 'RUNIC v4',
  badgeTone: 'info',
});
const DIVIDER_GLOW_OPTS = Object.freeze({ tone: 'gold', centerGlow: true, spacingY: 6 });
const DIVIDER_COMPACT_OPTS = Object.freeze({ tone: 'gold', spacingY: 4 });
const CARD_OK_OPTS = Object.freeze({ title: 'Live Runic Telemetry', tone: 'ok' });
const CARD_GOLD_OPTS = Object.freeze({ title: 'Live Runic Telemetry', tone: 'gold' });
const SPARKLINE_OPTS = Object.freeze({
  height: 44,
  tone: 'cyan',
  label: 'Game Framerate',
  unit: ' fps',
  decimals: 0,
  min: 0,
});
const HELP_OPTS = Object.freeze({ sameLine: true });
const TOAST_BTN_OPTS = Object.freeze({
  variant: 'primary',
  tone: 'gold',
  compact: true,
  tooltip: 'Push a sample notification onto the Runic Toast Stack.',
});

function persistSetting(key, value) {
  try {
    Settings.set(PLUGIN_NAME, key, value);
  } catch (_) {
    // Persistence optional in headless test harnesses
  }
}

function getSafeArea() {
  return typeof POE2Cache.getArea === 'function' ? POE2Cache.getArea() || null : null;
}

function getSafeAreaAndPlayer() {
  const raw = typeof POE2Cache.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() : null;
  if (POE2Cache.inLoadingTransition || (raw && !isInGameMemorySafe(raw))) {
    return { area: null, player: null };
  }
  const area = getSafeArea();
  if (area && area.isLoaded === false) {
    return { area, player: null };
  }
  return { area, player: POE2Cache.getLocalPlayer() };
}

function syncSettingsIfNeeded() {
  try {
    const { player } = getSafeAreaAndPlayer();
    const nm = Settings.getValidPlayerName(player);
    if (!nm || nm === _loadedForPlayer) return;
    const saved = Settings.get(PLUGIN_NAME, DEFAULT_SETTINGS);
    demoFeatureActive = saved.demoFeatureActive !== false;
    const thr = Number(saved.demoAlertThreshold);
    demoAlertThreshold = Number.isFinite(thr) ? Math.max(5, Math.min(100, thr)) : DEFAULT_SETTINGS.demoAlertThreshold;
    _loadedForPlayer = nm;
  } catch (_) {
    // Ignore when character not yet loaded
  }
}

const TOGGLE_OPTS = Object.freeze({
  desc: 'Persisted per character via Settings.js with zero per-frame allocations.',
  tone: 'gold',
  fullWidth: true,
  onChange(nextVal) {
    demoFeatureActive = Boolean(nextVal);
    persistSetting('demoFeatureActive', demoFeatureActive);
    pushToast(
      'ExamplePlugin',
      `Runic overlay demo ${demoFeatureActive ? 'enabled' : 'disabled'}`,
      demoFeatureActive ? 'ok' : 'muted',
      2.5
    );
  },
});

const SLIDER_OPTS = Object.freeze({
  decimals: 1,
  suffix: '%',
  tone: 'emerald',
  compact: true,
  defaultVal: DEFAULT_SETTINGS.demoAlertThreshold,
  help: 'Double-click to reset to 65.0%, or right-click for exact keyboard entry.',
  onChange(nextVal) {
    const num = Number(nextVal);
    demoAlertThreshold = Number.isFinite(num) ? Math.max(5, Math.min(100, num)) : DEFAULT_SETTINGS.demoAlertThreshold;
    persistSetting('demoAlertThreshold', demoAlertThreshold);
  },
});

function recordFpsSample() {
  const io = typeof ImGui !== 'undefined' ? ImGui?.io : null;
  const rawFps = Number(io?.gameFramerate || io?.framerate);
  const fps = Number.isFinite(rawFps) && rawFps > 0 ? rawFps : 60;
  _lastFps = fps;
  _fpsRing[_fpsHead] = fps;
  _fpsHead = (_fpsHead + 1) % MAX_SPARK_SAMPLES;
  if (_fpsCount < MAX_SPARK_SAMPLES) _fpsCount++;

  const start = _fpsCount < MAX_SPARK_SAMPLES ? 0 : _fpsHead;
  _fpsOrdered.length = _fpsCount;
  for (let i = 0; i < _fpsCount; i++) {
    _fpsOrdered[i] = _fpsRing[(start + i) % MAX_SPARK_SAMPLES];
  }
}

// Pre-allocated KPI items mutated in-place (zero per-frame allocations)
const _kpiItems = [
  {
    label: 'Game FPS',
    value: '60',
    tone: 'cyan',
    tooltip: 'Sampled in onTick() using ImGui.io.gameFramerate || io.framerate.',
  },
  {
    label: 'Zones Seen',
    value: '0',
    tone: 'gold',
    tooltip: 'Count of POE2Cache.onAreaChange() transitions this session.',
  },
  { label: 'Threshold', value: '65.0%', tone: 'ok', tooltip: 'Persisted per character via Settings.js.' },
];

function renderTelemetryCard() {
  const { area, player } = getSafeAreaAndPlayer();
  const lvl = Number(player?.level) || 0;
  const lvlFrac = Math.max(0, Math.min(1, lvl / 100));

  radialGauge(ImGui, 'Level', lvlFrac, `Lv ${lvl}`, 'gold', 24);

  ImGui.sameLine(0, 14);
  if (typeof ImGui.beginGroup === 'function') ImGui.beginGroup();
  try {
    const charName = Settings.getValidPlayerName(player);
    ImGui.textColored(
      player ? PALETTE.textPrimary : PALETTE.textMuted,
      escImGui(charName ? `${charName} (Lv ${player?.level ?? '?'})` : 'Character: Not in game')
    );
    ImGui.textColored(PALETTE.gold, escImGui(`Zone: ${area?.areaName || 'No active zone'}`));
    if (area?.areaId) {
      ImGui.textDisabled(escImGui(`Area ID: ${area.areaId}`));
    }
  } finally {
    if (typeof ImGui.endGroup === 'function') ImGui.endGroup();
  }

  gradientDivider(ImGui, DIVIDER_COMPACT_OPTS);

  uiSparkline(ImGui, 'ex_fps_spark', _fpsOrdered, SPARKLINE_OPTS);

  gradientDivider(ImGui, DIVIDER_COMPACT_OPTS);

  const togMv = getCachedMV(ImGui, 'ex_demo_tog_mv', demoFeatureActive);
  uiToggle(ImGui, 'Demo Runic Feature##ex_toggle', togMv, TOGGLE_OPTS);

  uiSliderFloat(ImGui, 'Alert Threshold##ex_threshold', demoAlertThreshold, 5.0, 100.0, SLIDER_OPTS);

  if (uiButton(ImGui, 'Send Demo Toast##ex_toast', TOAST_BTN_OPTS)) {
    pushToast(
      'ExamplePlugin Toast',
      area?.areaName
        ? `Zone: ${area.areaName} (Threshold ${demoAlertThreshold.toFixed(1)}%)`
        : `Runic Toast Stack Ready (${demoAlertThreshold.toFixed(1)}%)`,
      'gold',
      3.5
    );
  }
  uiHelpMarker(
    ImGui,
    'Reference template showing onTick() telemetry sampling (keeps updating even when UI is hidden with F12), Settings.js persistence, and onAreaChange().',
    HELP_OPTS
  );
}

function renderPluginWindow() {
  const { player } = getSafeAreaAndPlayer();
  const isDocked =
    typeof Plugins !== 'undefined' && typeof Plugins.isDocked === 'function' ? Plugins.isDocked(PLUGIN_NAME) : false;

  gradientHeaderBar(ImGui, 'Example Community Plugin', HEADER_OPTS);

  statusBadge(ImGui, player ? 'IN GAME' : 'STANDBY', player ? 'ok' : 'muted');
  ImGui.sameLine();
  statusBadge(ImGui, demoFeatureActive ? 'ACTIVE' : 'IDLE', demoFeatureActive ? 'emerald' : 'muted');

  if (!isEmbeddedWindowMode() && typeof Plugins !== 'undefined' && typeof Plugins.dock === 'function') {
    ImGui.sameLine();
    if (dockButton(ImGui, isDocked ? 'Undock' : 'Dock', isDocked, 74, 22)) {
      if (isDocked && typeof Plugins.undock === 'function') Plugins.undock(PLUGIN_NAME);
      else Plugins.dock(PLUGIN_NAME);
    }
  }

  gradientDivider(ImGui, DIVIDER_GLOW_OPTS);

  _kpiItems[0].value = String(Math.round(_lastFps));
  _kpiItems[1].value = String(_areaTransitions);
  _kpiItems[2].value = `${demoAlertThreshold.toFixed(1)}%`;
  uiKpiStrip(ImGui, 'ex_kpi_strip', _kpiItems);

  ImGui.spacing();
  withCard(ImGui, 'ex_telemetry', player ? CARD_OK_OPTS : CARD_GOLD_OPTS, renderTelemetryCard);

  ImGui.spacing();
  uiWrappedText(ImGui, 'Edit CommunityScripts/ExamplePlugin/main.js to customize.', PALETTE.textMuted);
}

function renderThemedRoot() {
  WIN_HINTS.cond = ImGui.Cond?.FirstUseEver ?? 4;
  setStandaloneWindowHints(ImGui, WIN_HINTS);
  withWindow(ImGui, 'Example Community Plugin##ExampleCommunity', null, 0, renderPluginWindow);
}

function resetSessionState() {
  _loadedForPlayer = null;
  demoFeatureActive = DEFAULT_SETTINGS.demoFeatureActive;
  demoAlertThreshold = DEFAULT_SETTINGS.demoAlertThreshold;
  _areaTransitions = 0;
  _lastAreaId = '';
  _fpsHead = 0;
  _fpsCount = 0;
  _fpsOrdered.length = 0;
}

if (typeof onSessionReset === 'function') {
  onSessionReset(resetSessionState);
}

const plugin = {
  onEnable() {
    enabled = true;
    _loadedForPlayer = null;
    syncSettingsIfNeeded();
    if (!_areaSub && typeof POE2Cache.onAreaChange === 'function') {
      _areaSub = POE2Cache.onAreaChange((ev) => {
        _areaTransitions++;
        _lastAreaId = String(ev?.areaInfo?.areaId || ev?.areaId || '');
      });
    }
    console.log('[ExamplePlugin] Enabled!');
  },

  onDisable() {
    enabled = false;
    if (typeof _areaSub === 'function') {
      try {
        _areaSub();
      } catch (_) {
        // ignore teardown errors
      }
    } else if (_areaSub && typeof _areaSub.dispose === 'function') {
      try {
        _areaSub.dispose();
      } catch (_) {
        // ignore teardown errors
      }
    }
    _areaSub = null;
    _fpsHead = 0;
    _fpsCount = 0;
    _fpsOrdered.length = 0;
    console.log('[ExamplePlugin] Disabled!');
  },

  onTick() {
    if (!enabled) return;
    if (!POE2Cache.inLoadingTransition) {
      syncSettingsIfNeeded();
    }
    // Sample telemetry in onTick() so F12 hiding UI never freezes sparkline graphs
    recordFpsSample();
  },

  onDrawUI() {
    if (!enabled && !isEmbeddedWindowMode()) return;
    if (typeof Plugins !== 'undefined' && typeof Plugins.isUiVisible === 'function' && !Plugins.isUiVisible()) return;
    if (!POE2Cache.inLoadingTransition) {
      syncSettingsIfNeeded();
    }
    if (_fpsCount === 0) recordFpsSample();
    withTheme(ImGui, renderThemedRoot);
  },

  _internal: {
    getState: () => ({
      enabled,
      demoFeatureActive,
      demoAlertThreshold,
      fpsCount: _fpsCount,
      lastFps: _lastFps,
      areaTransitions: _areaTransitions,
      lastAreaId: _lastAreaId,
    }),
  },
};

export default {
  name: PLUGIN_NAME,
  author: 'Jmr',
  description:
    'Runic Design System v4 reference plugin showcasing onTick telemetry, Settings.js, onAreaChange, uiKpiStrip, uiButton & uiHelpMarker.',
  plugin,
};
