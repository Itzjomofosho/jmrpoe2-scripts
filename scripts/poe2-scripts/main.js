import { POE2Cache } from './poe2_cache.js';
import { Settings } from './Settings.js';
import { flushAllSafeStores } from './core/safe_store.js';
import { PerfProfiler } from './core/perf_profiler.js';
import { SessionLedger } from './core/session_ledger.js';
import { isInGameMemorySafe, isLoggedOutState } from './core/offsets.js';
import {
  installFormatFirewall,
  renderToastStack,
  beginHudFrame,
  drawMinimalStaticWindow,
  pushToast,
} from './core/imgui_theme.js';
import { SessionGuard, SESSION_GUARD_DEFAULTS } from './core/session/session_guard.js';
import { configurePacing } from './core/session/pacing.js';
import { DailyLog } from './core/session/daily_log.js';
import { stashRunBound } from './core/session/stash_run.js';
import { createDiagThrottle } from './core/diag_throttle.js';
import {
  registerSuiteModule,
  hasSuiteModule,
  setSuitePersistence,
  syncSuiteModulesFromPersistence,
  setUnifiedBoxModeEnabled,
  setUnifiedMenuHostActive,
  startSuiteHost,
  stopSuiteHost,
  isSuiteHostStarted,
  tickEnabledSuiteModules,
  drawEnabledSuiteModules,
  emitSessionReset,
  onSessionReset,
  isOutOfMemoryError,
  consumeSuiteOomSignal,
  runMemoryPressureClearers,
  setSuiteDispatchLimit,
  countDispatchableSuiteModules,
  consumeSuiteOomBlame,
  autoDisableSuiteModule,
  reEnableAllSuiteModules,
  isSuiteModuleEnabled,
  isSuiteModuleAutoDisabled,
} from './core/unified_menu_host.js';
import {
  commandCenterPlugin,
  shouldRenderToastsWhenHidden,
  requestSquareBoxWindowReset,
  emergencyDisableAutomation,
} from './command_center.js';
import { isGameChatInputActive } from './core/orb_walker.js';
import { chickenPlugin, getChickenDebugState } from './chicken.js';
import { entityActionsPlugin } from './entity_actions.js';
import { espPlugin } from './esp.js';
import { portalTakerPlugin } from './portal_taker.js';
import { openerPlugin } from './opener.js';
import { pickitPlugin } from './pickit.js';
import { mapperPlugin } from './mapper.js';
import { questAutomatorPlugin } from './quest_automator.js';
import { mapContentPlugin } from './map_content.js';
import { hoverInspectorPlugin } from './hover_inspector.js';
import { runecraftHelperPlugin } from './runecraft_helper.js';
import { partyFollowerPlugin } from './party_follower.js';
import { passiveTreePlannerPlugin } from './passive_tree_planner.js';
import { tickGcHook } from './core/gc_hook.js';

const SAFE_DIR_RX = /^[A-Za-z0-9_-]+$/;
const SUITE_PERSIST_NS = 'suite_modules';

function installImGuiSafetyFirewall() {
  if (typeof ImGui === 'undefined' || !ImGui || typeof ImGui !== 'object') return;
  installFormatFirewall(ImGui);
}

console.log('========================================');
console.log('POE2 Main Script Starting (PoE2 1.0.0.2.8)');
console.log('========================================');

installImGuiSafetyFirewall();

const _scopeNameScratch = { playerName: '' };

function resolveSuitePlayerScope() {
  const player = POE2Cache.getLocalPlayer();
  if (!player) return '';
  const direct = Settings.getValidPlayerName(player);
  if (direct) return direct;
  if (player.name) {
    _scopeNameScratch.playerName = player.name;
    return Settings.getValidPlayerName(_scopeNameScratch) || '';
  }
  return '';
}

setSuitePersistence({
  getScopeKey() {
    if (POE2Cache.inLoadingTransition) return '';
    return resolveSuitePlayerScope();
  },
  loadEnabledMap() {
    if (POE2Cache.inLoadingTransition) return null;
    const pName = resolveSuitePlayerScope();
    if (!pName) return null;
    const saved = Settings.get(SUITE_PERSIST_NS, { enabledMap: null });
    return saved && saved.enabledMap && typeof saved.enabledMap === 'object' ? saved.enabledMap : null;
  },
  saveEnabledMap(map) {
    try {
      Settings.set(SUITE_PERSIST_NS, 'enabledMap', map);
    } catch (_) {}
  },
});

const _lazyModuleState = new Map();

function createLazyModule(name, loader, exportName) {
  const st = {
    name,
    state: 'idle',
    real: null,
    error: '',
    enabled: false,
    pendingEnable: false,
    promise: null,
    load: null,
  };
  const flushEnable = () => {
    if (!st.pendingEnable) return;
    st.pendingEnable = false;
    if (st.enabled && typeof st.real.onEnable === 'function') st.real.onEnable();
  };
  _lazyModuleState.set(name, st);
  const load = () => {
    if (st.state !== 'idle') return st.promise;
    st.state = 'loading';
    st.promise = loader().then(
      (mod) => {
        const real = mod && mod[exportName];
        if (!real || typeof real !== 'object') throw new Error(`export ${exportName} missing`);
        st.real = real;
        st.state = 'ready';
        console.log(`[Suite] lazy module loaded: ${name}`);
        st.pendingEnable = st.enabled;
        return real;
      },
      (err) => {
        st.state = 'failed';
        st.error = String((err && err.message) || err);
        console.error(`[Suite] lazy module ${name} failed to load: ${st.error}`);
        return null;
      }
    );
    st.promise = st.promise.catch((err) => {
      st.state = 'failed';
      st.error = String((err && err.message) || err);
      return null;
    });
    return st.promise;
  };
  st.load = load;
  const stub = {
    name,
    lazy: true,
    onEnable() {
      st.enabled = true;
      if (st.state === 'ready') st.real.onEnable?.();
      else load();
    },
    onDisable() {
      st.enabled = false;
      st.pendingEnable = false;
      if (st.state === 'ready') st.real.onDisable?.();
    },
    onTick() {
      if (st.state !== 'ready') return;
      flushEnable();
      if (typeof st.real.onTick === 'function') st.real.onTick();
    },
    onDraw() {
      if (st.state === 'ready' && typeof st.real.onDraw === 'function') st.real.onDraw();
    },
    onDrawUI() {
      if (st.state === 'ready') {
        flushEnable();
        if (typeof st.real.onDrawUI === 'function') st.real.onDrawUI();
        return;
      }
      if (st.state === 'idle') load();
      if (typeof ImGui !== 'undefined' && ImGui && typeof ImGui.textDisabled === 'function') {
        ImGui.textDisabled(
          st.state === 'failed' ? `${name}: load failed (${st.error.slice(0, 80)})` : `Loading ${name}...`
        );
      }
    },
  };
  return new Proxy(stub, {
    get(target, key) {
      if (key in target) return target[key];
      return st.state === 'ready' ? st.real[key] : undefined;
    },
  });
}

export function ensureLazySuiteModule(name) {
  const st = _lazyModuleState.get(name);
  if (!st) return Promise.resolve(null);
  if (st.state === 'ready') return Promise.resolve(st.real);
  return st.load() || Promise.resolve(null);
}

export function getLazyModuleStates() {
  const out = {};
  for (const [k, v] of _lazyModuleState) out[k] = v.state;
  return out;
}

console.log('Registering unified suite modules...');
let registeredModules = 0;

function registerCoreModule(name, pluginObj, defaultEnabled) {
  try {
    if (!pluginObj || typeof pluginObj !== 'object') {
      throw new Error(`Invalid module object for ${name}`);
    }
    const rawDrawUI = typeof pluginObj.onDrawUI === 'function' ? pluginObj.onDrawUI : null;
    const embeddedLabel = `${name}.onDrawUI`;
    const drawUI = rawDrawUI
      ? () =>
          PerfProfiler.enabled
            ? PerfProfiler._measureInvoke0(embeddedLabel, rawDrawUI, pluginObj, name, 'onDrawUI')
            : rawDrawUI.call(pluginObj)
      : null;

    registerSuiteModule(name, pluginObj, defaultEnabled, {
      community: false,
      author: pluginObj.author || '',
      description: pluginObj.description || '',
      drawUI,
    });
    registeredModules++;
  } catch (e) {
    console.error(`Failed to register suite module ${name}:`, e);
  }
}

registerCoreModule('chicken', chickenPlugin, true);
registerCoreModule('esp', espPlugin, true);
registerCoreModule('portal_taker', portalTakerPlugin, true);
registerCoreModule('hover_inspector', hoverInspectorPlugin, true);
registerCoreModule('entity_actions', entityActionsPlugin, false);
registerCoreModule('mapper', mapperPlugin, false);
registerCoreModule('quest_automator', questAutomatorPlugin, false);
registerCoreModule('pickit', pickitPlugin, false);
registerCoreModule('opener', openerPlugin, false);
registerCoreModule(
  'atlas_explorer',
  createLazyModule('atlas_explorer', () => import('./atlas_plugin.js'), 'atlasPlugin'),
  false
);
registerCoreModule(
  'inventory_viewer',
  createLazyModule('inventory_viewer', () => import('./inventory_viewer.js'), 'inventoryViewerPlugin'),
  false
);
registerCoreModule(
  'stash_sorter',
  createLazyModule('stash_sorter', () => import('./stash_sorter.js'), 'stashSorterPlugin'),
  false
);
registerCoreModule(
  'buff_viewer',
  createLazyModule('buff_viewer', () => import('./buff_viewer.js'), 'buffViewerPlugin'),
  false
);
registerCoreModule(
  'sekhema_helper',
  createLazyModule('sekhema_helper', () => import('./sekhema_helper.js'), 'sekhemaHelperPlugin'),
  false
);
registerCoreModule(
  'chaos_trial_helper',
  createLazyModule('chaos_trial_helper', () => import('./chaos_trial_helper.js'), 'chaosTrialHelperPlugin'),
  false
);
registerCoreModule('runecraft_helper', runecraftHelperPlugin, false);
registerCoreModule('party_follower', partyFollowerPlugin, false);
registerCoreModule('passive_tree_planner', passiveTreePlannerPlugin, false);
registerCoreModule('map_content', mapContentPlugin, false);
registerCoreModule(
  'entity_explorer',
  createLazyModule('entity_explorer', () => import('./entity_explorer.js'), 'entityExplorerPlugin'),
  false
);
registerCoreModule(
  'bindings_test',
  createLazyModule('bindings_test', () => import('./bindings_test.js'), 'bindingsTestPlugin'),
  false
);
registerCoreModule(
  'action_test',
  createLazyModule('action_test', () => import('./action_test.js'), 'actionTestPlugin'),
  false
);

let _profilerFrameOpen = false;
let _ccStarted = false;

function _isUiCurrentlyVisible() {
  return typeof Plugins === 'undefined' || typeof Plugins.isUiVisible !== 'function' || Plugins.isUiVisible();
}

function _closeProfilerFrame(useLastSpanEnd) {
  if (!_profilerFrameOpen) return;
  _profilerFrameOpen = false;
  PerfProfiler.endFrame(useLastSpanEnd);
}

function _runCacheBeginFrame() {
  POE2Cache.beginFrame();
}

function _renderToastsNow() {
  if (typeof ImGui === 'undefined' || !ImGui) return;
  try {
    renderToastStack(ImGui);
  } catch (_) {}
}

setUnifiedBoxModeEnabled(true);

let _wasLoggedInSafe = false;
let _lastSeededLedgerAreaKey = null;

export const LOGOUT_CONFIRM_MS = 60000;
let _offGameSince = 0;

function _isConfirmedLogout(inGameSafe, isLogoutState, now) {
  if (inGameSafe) {
    _wasLoggedInSafe = true;
    _offGameSince = 0;
    return false;
  }
  if (!_wasLoggedInSafe || !isLogoutState) return false;
  if (!_offGameSince) {
    _offGameSince = now;
    return false;
  }
  if (now - _offGameSince < LOGOUT_CONFIRM_MS) return false;
  _wasLoggedInSafe = false;
  _offGameSince = 0;
  return true;
}

export const LOAD_SETTLE_FRAMES = 6;
export const LOAD_FREEZE_MAX_MS = 1500;
let _loadSettleLeft = 0;
let _loadFreezeSince = 0;
let _wasLoadingFrozen = false;
let _modulesFrozen = false;

export const OOM_RESUME_STEP_FRAMES = 90;
const OOM_LOG_LINE =
  '[SuiteHost] OUT OF MEMORY: recovery mode (caches dropped, modules paused, re-enabling one at a time)';
const HOST_ERR_LINE = '[SuiteHost] host hook error:';
const OOM_WIN_TITLE = 'POE2 Suite##CommandCenter';
const OOM_TEXT_LINES = Object.freeze([
  'POE2 Suite: script heap exhausted (out of memory).',
  'Caches dropped; modules resume one at a time. Repeat offenders are auto-disabled.',
  'Ctrl+Shift+Home: resume everything & reset this window position.',
]);
const OOM_BTN_RESUME = 'Resume all modules now##suite_oom_resume';
const OOM_WIN_POS = { x: 36, y: 36 };
const OOM_WIN_SIZE = { x: 520, y: 140 };
const HOST_ERR_LOG_THROTTLE_MS = 5000;
export const OOM_MAX_BLAMES = 3;
const OOM_BLAME_REASON = 'out of memory during recovery';
let _oomMode = false;
let _oomHold = false;
let _oomBlames = 0;
let _oomCleanFrames = 0;
let _oomStep = 0;
let _oomEntries = 0;
let _oomLogged = false;
let _hostErrLogAt = 0;

export function isOomRecoveryActive() {
  return _oomMode;
}

function _dropHeavyCaches() {
  runMemoryPressureClearers();
  try {
    POE2Cache._lazyWalkCache = null;
    POE2Cache._nibbleReader = null;
    POE2Cache._nibbleReaderAreaKey = '';
    POE2Cache._boundRawWalkTarget = null;
    POE2Cache._boundRawWalkFn = null;
    POE2Cache.sharedFogWalkCache = null;
    if (POE2Cache._rareMonsterModsCache && typeof POE2Cache._rareMonsterModsCache.clear === 'function') {
      POE2Cache._rareMonsterModsCache.clear();
    }
  } catch (_) {}
  try {
    if (typeof PerfProfiler.reset === 'function') PerfProfiler.reset();
  } catch (_) {}
  try {
    if (typeof globalThis.gc === 'function') globalThis.gc();
  } catch (_) {}
}

function _enterOomRecovery() {
  const blame = consumeSuiteOomBlame();
  if (_oomMode && _oomStep > 0 && blame) {
    if (_oomBlames < OOM_MAX_BLAMES) {
      _oomBlames++;
      try {
        autoDisableSuiteModule(blame, OOM_BLAME_REASON);
      } catch (_) {}
    } else {
      _oomHold = true;
    }
  }
  _oomMode = true;
  _oomCleanFrames = 0;
  _oomStep = 0;
  _oomEntries++;
  setSuiteDispatchLimit(0);
  _dropHeavyCaches();
  if (!_oomLogged) {
    _oomLogged = true;
    try {
      console.error(OOM_LOG_LINE);
    } catch (_) {}
  }
}

function _exitOomRecovery() {
  _oomMode = false;
  _oomHold = false;
  _oomBlames = 0;
  _oomCleanFrames = 0;
  _oomStep = 0;
  _oomLogged = false;
  setSuiteDispatchLimit(Infinity);
}

function _advanceOomRecovery() {
  if (!_oomMode || _oomHold || _modulesFrozen) return;
  if (++_oomCleanFrames < OOM_RESUME_STEP_FRAMES) return;
  _oomCleanFrames = 0;
  _oomStep++;
  if (_oomStep > countDispatchableSuiteModules()) {
    _exitOomRecovery();
  } else {
    setSuiteDispatchLimit(_oomStep);
  }
}

function _handleHostError(e) {
  if (isOutOfMemoryError(e)) {
    _enterOomRecovery();
    return;
  }
  const now = Date.now();
  if (now - _hostErrLogAt < HOST_ERR_LOG_THROTTLE_MS && now >= _hostErrLogAt) return;
  _hostErrLogAt = now;
  try {
    console.error(HOST_ERR_LINE, e);
  } catch (_) {}
}

function _drawOomWindow() {
  if (typeof ImGui === 'undefined' || !ImGui) return;
  try {
    if (drawMinimalStaticWindow(ImGui, OOM_WIN_TITLE, OOM_WIN_POS, OOM_WIN_SIZE, OOM_TEXT_LINES, OOM_BTN_RESUME)) {
      _exitOomRecovery();
    }
  } catch (e) {
    _handleHostError(e);
  }
}

let _hkCtrlL = -1;
let _hkCtrlR = -1;
let _hkShiftL = -1;
let _hkShiftR = -1;
let _hkHome = -1;
let _hkPrevDown = false;

function _resolveEscapeHotkey() {
  if (_hkHome !== -1) return _hkHome > 0;
  const K = typeof ImGui !== 'undefined' && ImGui ? ImGui.Key : null;
  if (!K || typeof ImGui.isKeyDown !== 'function') return false;
  _hkCtrlL = Number(K.LeftCtrl) || 0;
  _hkCtrlR = Number(K.RightCtrl) || 0;
  _hkShiftL = Number(K.LeftShift) || 0;
  _hkShiftR = Number(K.RightShift) || 0;
  _hkHome = Number(K.Home) || 0;
  return _hkHome > 0;
}

function _keyDown(code) {
  return code > 0 && Boolean(ImGui.isKeyDown(code));
}

export function pollEscapeHotkey() {
  if (!_resolveEscapeHotkey()) return false;
  let down;
  try {
    down =
      (_keyDown(_hkCtrlL) || _keyDown(_hkCtrlR)) && (_keyDown(_hkShiftL) || _keyDown(_hkShiftR)) && _keyDown(_hkHome);
  } catch (_) {
    down = false;
  }
  const fired = down && !_hkPrevDown;
  _hkPrevDown = down;
  if (!fired) return false;
  _exitOomRecovery();
  reEnableAllSuiteModules();
  try {
    requestSquareBoxWindowReset();
  } catch (_) {}
  return true;
}

let _stopChordEnabled = false;
let _hkEnd = -1;
let _stopPrevDown = false;

export function setStopChordEnabled(on) {
  _stopChordEnabled = on === true;
  if (!_stopChordEnabled) _stopPrevDown = false;
}

export function pollStopHotkey() {
  if (!_stopChordEnabled || !_resolveEscapeHotkey()) return false;
  if (_hkEnd === -1) _hkEnd = Number(ImGui.Key && ImGui.Key.End) || 0;
  if (_hkEnd <= 0) return false;
  let down;
  try {
    down =
      (_keyDown(_hkCtrlL) || _keyDown(_hkCtrlR)) && (_keyDown(_hkShiftL) || _keyDown(_hkShiftR)) && _keyDown(_hkEnd);
  } catch (_) {
    down = false;
  }
  const fired = down && !_stopPrevDown;
  _stopPrevDown = down;
  if (!fired || isGameChatInputActive(POE2Cache.getRawPOE2?.())) return false;
  try {
    emergencyDisableAutomation();
  } catch (_) {
    return false;
  }
  return true;
}

function _updateLoadingFreeze(inGameSafe, now) {
  const loading = Boolean(POE2Cache.inLoadingTransition);
  if (loading && _wasLoggedInSafe) {
    _wasLoadingFrozen = true;
    if (!inGameSafe) {
      _loadFreezeSince = 0;
      _modulesFrozen = true;
      return;
    }
    if (!_loadFreezeSince) _loadFreezeSince = now;
    _modulesFrozen = now - _loadFreezeSince <= LOAD_FREEZE_MAX_MS;
    return;
  }
  _loadFreezeSince = 0;
  if (_wasLoadingFrozen) {
    _wasLoadingFrozen = false;
    _loadSettleLeft = LOAD_SETTLE_FRAMES;
  }
  if (_loadSettleLeft > 0) {
    _loadSettleLeft--;
    _modulesFrozen = true;
    return;
  }
  _modulesFrozen = false;
}

export function areSuiteModulesFrozenForLoading() {
  return _modulesFrozen;
}

export const SESSION_GUARD_NS = 'session_guard';
export const SESSION_GUARD_SETTINGS = Object.freeze({
  ...SESSION_GUARD_DEFAULTS,
  pacing: false,
  dailyLog: false,
  stopChord: false,
});
const SESSION_PAUSE_MODULES = Object.freeze([
  'mapper',
  'quest_automator',
  'party_follower',
  'pickit',
  'opener',
  'entity_actions',
]);
const SESSION_ARM_MODULES = Object.freeze(['mapper', 'quest_automator', 'party_follower']);
const SESSION_CFG_POLL_MS = 2000;
const SESSION_MOVE_POLL_MS = 1000;
const SESSION_MOVE_PROGRESS_CELLS = 25;
export const sessionDailyLog = new DailyLog();
export const dailyLogThrottle = createDiagThrottle({ label: 'daily_log', budgetMs: 25, strikes: 3, backoffMs: 15000 });
{
  const rawFlush = sessionDailyLog.flush;
  sessionDailyLog.flush = function throttledFlush(now = Date.now()) {
    if (!dailyLogThrottle.allow(now)) return 0;
    const t0 = Date.now();
    const n = rawFlush.call(this, now);
    dailyLogThrottle.record(Date.now() - t0, now);
    return n;
  };
}
export const sessionGuard = new SessionGuard({
  pause(reason) {
    for (let i = 0; i < SESSION_PAUSE_MODULES.length; i++) {
      const n = SESSION_PAUSE_MODULES[i];
      if (isSuiteModuleEnabled(n)) autoDisableSuiteModule(n, 'session guard: ' + reason);
    }
    sessionDailyLog.log('stop', reason);
  },
  notify(title, body) {
    try {
      pushToast(title, body, 'error', 10);
    } catch (_) {}
  },
});
POE2Cache.sessionGuard = sessionGuard;
let _sgCfgAt = 0;
let _sgMoveAt = 0;
let _sgLastExitCount = -1;
let _sgAnchorX = NaN;
let _sgAnchorY = NaN;
let _sgConfirmedOut = false;

function _isSessionArmed() {
  for (let i = 0; i < SESSION_ARM_MODULES.length; i++) {
    const n = SESSION_ARM_MODULES[i];
    if (isSuiteModuleEnabled(n) && !isSuiteModuleAutoDisabled(n)) return true;
  }
  return false;
}

function _pollSessionGuardConfig(now) {
  if (now - _sgCfgAt < SESSION_CFG_POLL_MS && now >= _sgCfgAt) return;
  _sgCfgAt = now;
  try {
    const cfg = Settings.get(SESSION_GUARD_NS, SESSION_GUARD_SETTINGS);
    if (cfg && typeof cfg === 'object') {
      sessionGuard.setConfig(cfg);
      configurePacing({ enabled: cfg.pacing === true });
      sessionDailyLog.enabled = cfg.dailyLog === true;
      setStopChordEnabled(cfg.stopChord === true);
    }
  } catch (_) {}
  try {
    const st = getChickenDebugState();
    const n = st ? Number(st.exitTriggeredCount) || 0 : 0;
    if (_sgLastExitCount >= 0 && n > _sgLastExitCount) {
      sessionDailyLog.log('exit', 'chicken emergency exit #' + n, now);
    }
    _sgLastExitCount = n;
  } catch (_) {}
}

export function tickSessionGuard(inGameSafe, confirmedLogout, now) {
  try {
    _pollSessionGuardConfig(now);
    if (confirmedLogout) _sgConfirmedOut = true;
    if (inGameSafe) {
      _sgConfirmedOut = false;
      sessionGuard.noteInGame(now);
      if (now - _sgMoveAt >= SESSION_MOVE_POLL_MS || now < _sgMoveAt) {
        _sgMoveAt = now;
        const p = POE2Cache.getLocalPlayer();
        if (p && Number.isFinite(p.gridX) && Number.isFinite(p.gridY)) {
          if (
            !Number.isFinite(_sgAnchorX) ||
            Math.hypot(p.gridX - _sgAnchorX, p.gridY - _sgAnchorY) >= SESSION_MOVE_PROGRESS_CELLS
          ) {
            _sgAnchorX = p.gridX;
            _sgAnchorY = p.gridY;
            sessionGuard.noteProgress(now);
          }
        }
        const tripped = sessionGuard.tickWatchdog(now, _isSessionArmed());
        if (tripped) sessionDailyLog.log('watchdog', tripped, now);
      }
    } else if (_sgConfirmedOut) {
      sessionGuard.tickLoggedOut(now);
    }
    sessionDailyLog.tick(now);
  } catch (e) {
    _handleHostError(e);
  }
}

function _ensureUnifiedHostStarted() {
  setUnifiedMenuHostActive(true);
  if (!_ccStarted) {
    _ccStarted = true;
    try {
      commandCenterPlugin.onEnable?.();
    } catch (e) {
      console.error('[SuiteHost] command_center.onEnable() error:', e);
    }
  }
  if (!isSuiteHostStarted()) {
    startSuiteHost();
  }
}

const unifiedSuiteHostPlugin = {
  author: 'Jmr',
  description:
    'POE2 Suite All-in-One Square GUI: every plugin, Orb Walker, ESP, Chicken, Mapper, Loot, Trials, Wealth & WeakAuras in ONE box.',
  onEnable() {
    _ensureUnifiedHostStarted();
  },
  onDisable() {
    stopSuiteHost();
    if (_ccStarted) {
      _ccStarted = false;
      try {
        commandCenterPlugin.onDisable?.();
      } catch (e) {
        console.error('[SuiteHost] command_center.onDisable() error:', e);
      }
    }
    try {
      flushAllSafeStores(true);
    } catch (_) {}
  },
  onTick() {
    try {
      _ensureUnifiedHostStarted();
      pollEscapeHotkey();
      pollStopHotkey();
      const rawPoe = POE2Cache.getRawPOE2?.();
      const loggedOut = rawPoe ? isLoggedOutState(rawPoe) : null;
      const inGameSafe = Boolean(rawPoe && isInGameMemorySafe(rawPoe));
      const isLogoutState = loggedOut !== null ? loggedOut : !inGameSafe && !POE2Cache.inLoadingTransition;
      const now = Date.now();
      if (_isConfirmedLogout(inGameSafe, isLogoutState, now)) {
        _lastSeededLedgerAreaKey = null;
        emitSessionReset('logout');
        _sgConfirmedOut = true;
      }
      tickSessionGuard(inGameSafe, false, now);
      _updateLoadingFreeze(inGameSafe, now);
      tickGcHook(now, !!POE2Cache.inLoadingTransition);
      if (!POE2Cache.inLoadingTransition) {
        syncSuiteModulesFromPersistence(false);
      }
      if (consumeSuiteOomSignal()) _enterOomRecovery();
      else _advanceOomRecovery();
      if (_oomMode) {
        if (_oomStep > 0 && !_modulesFrozen) tickEnabledSuiteModules(null);
        return;
      }
      if (typeof commandCenterPlugin.onTick === 'function') {
        try {
          if (PerfProfiler.enabled) {
            PerfProfiler._measureInvoke0(
              'command_center.onTick',
              commandCenterPlugin.onTick,
              commandCenterPlugin,
              'command_center',
              'onTick'
            );
          } else {
            commandCenterPlugin.onTick();
          }
        } catch (e) {
          if (isOutOfMemoryError(e)) throw e;
          console.error('[SuiteHost] command_center.onTick() error:', e);
        }
      }
      if (!_modulesFrozen) tickEnabledSuiteModules(PerfProfiler);
    } catch (e) {
      _handleHostError(e);
    }
  },
  onDraw() {
    try {
      _ensureUnifiedHostStarted();
      if (!_modulesFrozen && (!_oomMode || _oomStep > 0)) {
        drawEnabledSuiteModules(_oomMode ? null : PerfProfiler);
      }
      if (!_oomMode && typeof commandCenterPlugin.onDraw === 'function') {
        try {
          if (PerfProfiler.enabled) {
            PerfProfiler._measureInvoke0(
              'command_center.onDraw',
              commandCenterPlugin.onDraw,
              commandCenterPlugin,
              'command_center',
              'onDraw'
            );
          } else {
            commandCenterPlugin.onDraw();
          }
        } catch (e) {
          if (isOutOfMemoryError(e)) throw e;
          console.error('[SuiteHost] command_center.onDraw() error:', e);
        }
      }
      if (!_isUiCurrentlyVisible()) {
        if (!_oomMode && shouldRenderToastsWhenHidden()) {
          PerfProfiler.measure('toast_hud.onDraw', _renderToastsNow, 1, 'toast_hud', 'onDraw');
        }
        _closeProfilerFrame(false);
      }
    } catch (e) {
      _handleHostError(e);
    }
  },
  onDrawUI() {
    try {
      _ensureUnifiedHostStarted();
      if (!_isUiCurrentlyVisible()) return;
      if (_oomMode) {
        _drawOomWindow();
        return;
      }
      if (typeof commandCenterPlugin.onDrawUI === 'function') {
        try {
          if (PerfProfiler.enabled) {
            PerfProfiler._measureInvoke0(
              'command_center.onDrawUI',
              commandCenterPlugin.onDrawUI,
              commandCenterPlugin,
              'command_center',
              'onDrawUI'
            );
          } else {
            commandCenterPlugin.onDrawUI();
          }
        } catch (e) {
          if (isOutOfMemoryError(e)) throw e;
          console.error('[SuiteHost] command_center.onDrawUI() error:', e);
        }
      }
      PerfProfiler.measure('toast_hud.onDrawUI', _renderToastsNow, 1, 'toast_hud', 'onDrawUI');
    } catch (e) {
      _handleHostError(e);
    } finally {
      try {
        _closeProfilerFrame(false);
      } catch (e) {
        _handleHostError(e);
      }
    }
  },
};

try {
  Plugins.register('command_center', unifiedSuiteHostPlugin, true);
} catch (e) {
  console.error('Failed to register unified POE2 Suite host:', e);
}

console.log(`1 unified host registered (${registeredModules} core modules embedded inside POE2 Suite)`);

onSessionReset(() => {
  _lastSeededLedgerAreaKey = null;
});
POE2Cache.onAreaChange(({ areaInfo, areaKey }) => {
  _lastSeededLedgerAreaKey = areaKey || null;
  sessionGuard.noteProgress(Date.now());
  sessionDailyLog.log('area', String(areaKey || ''));
  if (areaInfo) {
    try {
      SessionLedger.onAreaChange(areaInfo, Date.now());
    } catch (_) {}
  }
});

let communityLoaded = 0;
(async () => {
  try {
    const dirs =
      typeof Plugins !== 'undefined' && typeof Plugins.listDirectory === 'function'
        ? Plugins.listDirectory('CommunityScripts')
        : [];
    if (Array.isArray(dirs) && dirs.length > 0) {
      console.log(`Found ${dirs.length} community script folder(s): ${dirs.join(', ')}`);
      for (const rawDir of dirs) {
        const dir = String(rawDir || '').trim();
        if (!SAFE_DIR_RX.test(dir)) {
          console.warn(`CommunityScripts/${dir}: unsafe folder name, skipping`);
          continue;
        }
        try {
          const mod = await import(`./CommunityScripts/${dir}/main.js`);
          const meta = mod.default || mod;
          if (!meta || typeof meta.name !== 'string' || !meta.plugin || typeof meta.plugin !== 'object') {
            console.warn(`CommunityScripts/${dir}/main.js: missing valid 'name' or 'plugin' export, skipping`);
            continue;
          }
          const cleanName = meta.name.trim();
          if (!cleanName || cleanName === 'command_center' || hasSuiteModule(cleanName)) {
            console.warn(`CommunityScripts/${dir}/main.js: reserved or duplicate module name '${cleanName}', skipping`);
            continue;
          }
          const rawCommunityDrawUI = typeof meta.plugin.onDrawUI === 'function' ? meta.plugin.onDrawUI : null;
          const commLabel = `${cleanName}.onDrawUI`;
          const drawUI = rawCommunityDrawUI
            ? () =>
                PerfProfiler.enabled
                  ? PerfProfiler._measureInvoke0(commLabel, rawCommunityDrawUI, meta.plugin, cleanName, 'onDrawUI')
                  : rawCommunityDrawUI.call(meta.plugin)
            : null;

          const registered = registerSuiteModule(cleanName, meta.plugin, false, {
            community: true,
            author: meta.author || '',
            description: meta.description || '',
            drawUI,
          });
          if (registered) {
            communityLoaded++;
            console.log(`Community module embedded: ${cleanName}${meta.author ? ` by ${meta.author}` : ''}`);
          } else {
            console.warn(`CommunityScripts/${dir}/main.js: failed to register module '${cleanName}'`);
          }
        } catch (e) {
          let hasMain = true;
          if (typeof fs !== 'undefined' && typeof fs.access === 'function') {
            try {
              fs.access(`../../scripts/poe2-scripts/CommunityScripts/${dir}/main.js`, 0);
            } catch (_) {
              hasMain = false;
            }
          }
          if (hasMain) {
            console.error(`Failed to load CommunityScripts/${dir}:`, e);
          } else {
            console.log(`CommunityScripts/${dir}: no main.js, skipped`);
          }
        }
      }
    }
  } catch (e) {
    console.log(`Community script discovery skipped: ${e}`);
  }
  console.log(`Suite ready: ${registeredModules} core + ${communityLoaded} community modules inside 1 unified GUI`);
})();

console.log('Main script initialization complete');
console.log('========================================');

let _tickFrame = 0;
function tick() {
  try {
    _tickBody();
  } catch (e) {
    _handleHostError(e);
  }
}

function _tickBody() {
  if (_profilerFrameOpen) {
    _closeProfilerFrame(true);
  }
  PerfProfiler.beginFrame();
  _profilerFrameOpen = true;
  PerfProfiler.measure('POE2Cache.beginFrame', _runCacheBeginFrame, 1, 'poe2_cache', 'onTick');

  if (
    !POE2Cache.inLoadingTransition &&
    POE2Cache.lastCommittedAreaKey &&
    POE2Cache.lastCommittedAreaKey !== _lastSeededLedgerAreaKey
  ) {
    try {
      if (typeof Settings.flushPendingEdits === 'function') Settings.flushPendingEdits();
    } catch (_) {}
    const initArea = POE2Cache.getAreaInfo();
    if (initArea && initArea.isValid !== false && initArea.isLoaded !== false) {
      _lastSeededLedgerAreaKey = POE2Cache.lastCommittedAreaKey;
      try {
        SessionLedger.onAreaChange(initArea, Date.now());
      } catch (_) {}
    }
  }

  if (typeof ImGui !== 'undefined' && ImGui && typeof ImGui.getFrameCount !== 'function') {
    beginHudFrame(ImGui);
  }

  _tickFrame++;
  if (_tickFrame % 30 === 0) {
    flushAllSafeStores(false);
  }
  if (_tickFrame % 60 === 0 && !POE2Cache.inLoadingTransition) {
    try {
      SessionLedger.tick(Date.now());
    } catch (_) {}
  }
}

globalThis.tick = tick;

export { tick, installImGuiSafetyFirewall, unifiedSuiteHostPlugin };

export { stashRunBound };
