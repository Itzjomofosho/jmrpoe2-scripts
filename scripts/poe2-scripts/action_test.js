import { sendBotMoveTo, moveAngle, stopMovement } from './movement.js';
import { Settings } from './Settings.js';
import { POE2Cache, poe2 as cachedPoe2 } from './poe2_cache.js';
import { getComponent } from './ui_tree.js';
import { isUserPtr, isInGameMemorySafe } from './core/offsets.js';
import { OPCODES, buildFlaskPacket, buildMoveHeadingPacket, sendPacketSafe } from './core/packets.js';
import {
  PALETTE,
  escImGui,
  rawDrawText,
  colorToU32,
  withAlphaU32,
  getEffectiveAvailWidth,
  withTheme,
  withWindow,
  setStandaloneWindowHints,
  withTable,
  withAccordion,
  withCard,
  dockButton,
  statusBadge,
  keyBadge,
  uiButton,
  uiConfirmButton,
  uiSliderInt,
  uiSearchBox,
  uiKpiStrip,
  uiSortableTableHeader,
  uiHelpMarker,
  uiEmptyState,
  segmentedTabs,
  drawCircularGraduation,
  gradientDivider,
  gradientHeaderBar,
  infoCard,
  safeInvisibleButton,
  pushToast,
} from './core/imgui_theme.js';
import {
  isEmbeddedWindowMode,
  hasSuiteModule,
  isSuiteModuleEnabled,
  onSessionReset,
} from './core/unified_menu_host.js';

const PLUGIN_NAME = 'Action Test';
const SETTINGS_KEY = 'action_test';
const MAX_CAPTURED_PACKETS = 80;
const SKILL_POLL_MS = 350;

const DEFAULT_SETTINGS = Object.freeze({
  windowCollapsed: false,
  moveDistance: 80,
});

function getPoe2() {
  return POE2Cache.getRawPOE2() || cachedPoe2;
}

function getOptionalActionsApi() {
  if (typeof globalThis === 'undefined') return null;
  const g = globalThis;
  const api = g['Actions'];
  return api && typeof api === 'object' ? api : null;
}

let windowCollapsed = false;
let moveDistance = 80;
let _loadedForPlayer = null;
let _applyCollapsedOnce = false;
let _lastPktTestStatus = '';
let _lastMoveSummary = '';

let isLegacyInitialized = false;
let _legacyInitAttempted = false;

let _sendListenerAttached = false;
let _snifferActive = false;
let _snifferSeq = 0;
let capturedPackets = [];
let _packetSearchQuery = '';

const OPCODE_NAME_BY_CODE = new Map();
for (const [name, code] of Object.entries(OPCODES)) {
  if (typeof code === 'number' && !OPCODE_NAME_BY_CODE.has(code)) {
    OPCODE_NAME_BY_CODE.set(code, name);
  }
}

function decodeOpcodeName(opcode) {
  return OPCODE_NAME_BY_CODE.get(Number(opcode) >>> 0) || 'UNKNOWN';
}

function safeFormatActionValue(v) {
  if (typeof v === 'bigint') return `0x${v.toString(16)}`;
  if (typeof v === 'object' && v !== null) {
    try {
      return JSON.stringify(v, (_k, val) => (typeof val === 'bigint' ? `0x${val.toString(16)}` : val));
    } catch (_) {
      return String(v);
    }
  }
  return String(v);
}

let _actorPtr = 0;
let _actionState = null;
let _actionStateRows = [];
let _nativeSkills = [];
let _nativeSkillRowsMemo = [];
let _skillsPolledAt = 0;
let _skillSearchQuery = '';
let _snifferTableMemo = { seq: -1, len: -1, pq: '', colIdx: -1, asc: false, filtered: [], sorted: [] };
let _skillTableMemo = { rowsRef: null, sq: '', colIdx: -1, asc: true, filtered: [], sorted: [] };

let _compassAngleDeg = 90;
let _moveMode = 'heading';
let _activeHarnessTab = 'smoke';

const HARNESS_TABS = [
  { id: 'smoke', label: 'Smoke & Status' },
  { id: 'packets', label: 'C2S Sniffer' },
  { id: 'skills', label: 'Skills & Actor' },
  { id: 'movement', label: '360-deg Compass' },
];

const MOVE_MODE_TABS = [
  { id: 'bot_move', label: 'Click-Move (0x01B7)' },
  { id: 'heading', label: 'Heading (0x006E)' },
];

const CARDINAL_ANGLES = Object.freeze([
  { label: 'NW', deg: 135 },
  { label: 'N', deg: 90 },
  { label: 'NE', deg: 45 },
  { label: 'W', deg: 180 },
  { label: 'E', deg: 0 },
  { label: 'SW', deg: 225 },
  { label: 'S', deg: 270 },
  { label: 'SE', deg: 315 },
]);

function copyTextSafe(text, title = 'Copied') {
  try {
    if (typeof ImGui !== 'undefined' && typeof ImGui.setClipboardText === 'function') {
      ImGui.setClipboardText(String(text || ''));
      pushToast(title, String(text || '').slice(0, 72), 'gold', 2.0);
      return true;
    }
  } catch (_) {}
  return false;
}

function isActionLiveSafe(api) {
  return Boolean(!POE2Cache.inLoadingTransition && api && isInGameMemorySafe(api) && isActionAreaLoaded());
}

function getCurrentPlayerKey() {
  try {
    if (!isActionLiveSafe(getPoe2())) return null;
    const player = POE2Cache.getLocalPlayer();
    return Settings.getValidPlayerName(player);
  } catch (_) {
    return null;
  }
}

function syncPlayerSettings() {
  const playerKey = getCurrentPlayerKey();
  if (!playerKey || playerKey === _loadedForPlayer) return;
  try {
    const saved = Settings.get(SETTINGS_KEY, DEFAULT_SETTINGS);
    windowCollapsed = saved.windowCollapsed === true;
    const dist = Number(saved.moveDistance);
    moveDistance = Number.isFinite(dist)
      ? Math.max(10, Math.min(500, Math.round(dist)))
      : DEFAULT_SETTINGS.moveDistance;
    _loadedForPlayer = playerKey;
    _applyCollapsedOnce = true;
  } catch (_) {}
}

function persistSetting(key, value) {
  try {
    Settings.set(SETTINGS_KEY, key, value);
  } catch (_) {}
}

function initLegacyOnce(manual = false) {
  if (_legacyInitAttempted && !manual) return isLegacyInitialized;
  _legacyInitAttempted = true;
  const actionsApi = getOptionalActionsApi();
  if (!actionsApi) {
    isLegacyInitialized = false;
    return false;
  }
  try {
    isLegacyInitialized = Boolean(actionsApi.initialize?.());
    console.log(`[${PLUGIN_NAME}] Optional Actions init: ${isLegacyInitialized}`);
    return isLegacyInitialized;
  } catch (_) {
    isLegacyInitialized = false;
    return false;
  }
}

function formatHexBytes(data) {
  if (!data || !data.length) return '';
  const parts = [];
  const lim = Math.min(data.length, 64);
  for (let i = 0; i < lim; i++) {
    parts.push((data[i] & 0xff).toString(16).padStart(2, '0'));
  }
  return data.length > lim ? `${parts.join(' ')} ...` : parts.join(' ');
}

function formatAsciiClock(d = new Date()) {
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function onNativeSendPacket(data) {
  if (!_snifferActive || !data || !data.length) return;
  const b0 = data[0] & 0xff;
  const b1 = data.length > 1 ? data[1] & 0xff : 0;
  const opcode = ((b0 << 8) | b1) >>> 0;
  const opcodeHex = `0x${opcode.toString(16).padStart(4, '0')}`;
  const opcodeName = decodeOpcodeName(opcode);
  const timeStr = formatAsciiClock();
  const hexStr = formatHexBytes(data);
  _snifferSeq++;
  capturedPackets.unshift({
    seq: _snifferSeq,
    time: timeStr,
    opcode,
    opcodeHex,
    opcodeName,
    size: data.length,
    hex: hexStr,
    searchHay: `${opcodeHex} ${opcodeName} ${hexStr} ${data.length}b ${timeStr}`.toLowerCase(),
  });
  if (capturedPackets.length > MAX_CAPTURED_PACKETS) {
    capturedPackets.length = MAX_CAPTURED_PACKETS;
  }
}

function ensureSendListenerAttached() {
  if (_sendListenerAttached) return true;
  const api = getPoe2();
  if (!api || typeof api.addSendListener !== 'function') return false;
  try {
    api.addSendListener(onNativeSendPacket);
    _sendListenerAttached = true;
    return true;
  } catch (_) {
    return false;
  }
}

function isActionAreaLoaded() {
  const area = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  return !area || area.isLoaded !== false;
}

function buildActionStateRows(state) {
  if (!state || typeof state !== 'object') return [];
  const keys = Object.keys(state);
  const infoRows = [];
  for (let i = 0; i < keys.length && i < 12; i++) {
    const k = keys[i];
    infoRows.push([k, safeFormatActionValue(state[k]), 'cyan']);
  }
  return infoRows;
}

function clearActorSkillCache() {
  _actorPtr = 0;
  _actionState = null;
  _actionStateRows = [];
  _nativeSkills = [];
  _nativeSkillRowsMemo = [];
  _skillsPolledAt = 0;
  _skillTableMemo = { rowsRef: null, sq: '', colIdx: -1, asc: true, filtered: [], sorted: [] };
}

if (typeof POE2Cache.onAreaChange === 'function') {
  POE2Cache.onAreaChange(() => {
    clearActorSkillCache();
  });
}

if (typeof onSessionReset === 'function') {
  onSessionReset(() => {
    clearActorSkillCache();
    _snifferActive = false;
    capturedPackets = [];
    _snifferTableMemo = { seq: -1, len: -1, pq: '', colIdx: -1, asc: false, filtered: [], sorted: [] };
    _loadedForPlayer = null;
    _lastPktTestStatus = '';
    _lastMoveSummary = '';
  });
}

function clearActorSkillCacheIfDirty() {
  if (!_actorPtr && !_actionState && _nativeSkills.length === 0 && _actionStateRows.length === 0) return;
  const polledAt = _skillsPolledAt;
  clearActorSkillCache();
  _skillsPolledAt = polledAt;
}

function pollNativeActorSkills(force = false) {
  const api = getPoe2();
  if (!isActionLiveSafe(api)) {
    clearActorSkillCacheIfDirty();
    return;
  }
  const now = Date.now();
  if (!force && now >= _skillsPolledAt && now - _skillsPolledAt < SKILL_POLL_MS) return;
  _skillsPolledAt = now;
  const player = POE2Cache.getLocalPlayer();
  if (!player || !player.address) {
    clearActorSkillCacheIfDirty();
    return;
  }
  try {
    const cachedActor = Number(player.actorComponentPtr);
    const actor = isUserPtr(cachedActor) ? cachedActor : getComponent(api, Number(player.address), 'Actor');
    _actorPtr = isUserPtr(actor) ? actor : 0;
    if (!_actorPtr) {
      _actionState = null;
      _actionStateRows = [];
      _nativeSkills = [];
      _nativeSkillRowsMemo = [];
      return;
    }
    _actionState = typeof api.getActionManagerState === 'function' ? api.getActionManagerState(_actorPtr) : null;
    _actionStateRows = buildActionStateRows(_actionState);
    const sk = typeof api.getSkills === 'function' ? api.getSkills(_actorPtr) : [];
    _nativeSkills = Array.isArray(sk) ? sk : [];
    _nativeSkillRowsMemo = _nativeSkills.map(formatNativeSkillRow);
  } catch (_) {
    _actionState = null;
    _actionStateRows = [];
    _nativeSkills = [];
    _nativeSkillRowsMemo = [];
  }
}

function angleToGridDelta(angleDeg, distance) {
  const rad = (angleDeg * Math.PI) / 180;
  const sx = Math.cos(rad);
  const sy = Math.sin(rad);
  const isoX = sx + sy * 2;
  const isoY = -sx + sy * 2;
  const mag = Math.hypot(isoX, isoY) || 1;
  const clampedDist = Math.max(1, Math.min(500, Math.round(Number(distance) || 80)));
  return {
    dx: Math.round((isoX / mag) * clampedDist),
    dy: Math.round((isoY / mag) * clampedDist),
  };
}

function executeDirectionalMove(angleDeg, distance, mode = _moveMode) {
  const normAngle = ((Number(angleDeg) % 360) + 360) % 360;
  _compassAngleDeg = normAngle;
  const { dx, dy } = angleToGridDelta(normAngle, distance);
  const api = getPoe2();
  if (POE2Cache.inLoadingTransition || !api || !isInGameMemorySafe(api) || !isActionAreaLoaded()) {
    _lastMoveSummary = POE2Cache.inLoadingTransition ? 'BLOCKED (loading transition)' : 'BLOCKED (not in-game)';
    return { ok: false, dx, dy, tgtX: null, tgtY: null };
  }
  const player = POE2Cache.getLocalPlayer();
  const hasPl = Boolean(player && Number.isFinite(player.gridX) && Number.isFinite(player.gridY));
  const tgtX = hasPl ? Math.round(player.gridX + dx) : null;
  const tgtY = hasPl ? Math.round(player.gridY + dy) : null;

  const ok = mode === 'heading' ? moveAngle(normAngle, distance) : sendBotMoveTo(dx, dy);

  const tgtStr = tgtX !== null ? ` -> grid(${tgtX}, ${tgtY})` : '';
  _lastMoveSummary = `${mode === 'heading' ? '0x006E' : '0x01B7'} ${Math.round(normAngle)}deg d=(${dx},${dy})${tgtStr} [${ok ? 'SENT' : 'FAIL'}]`;
  return { ok, dx, dy, tgtX, tgtY };
}

function drawSmokeTab(api, actionsApi, isPreviewOff = false) {
  withAccordion(ImGui, 'at_acc_status', 'Host API & Binding Capabilities', { tone: 'gold', defaultOpen: true }, () => {
    const hasSkills = Boolean(api && typeof api.getSkills === 'function');
    const hasActionMgr = Boolean(api && typeof api.getActionManagerState === 'function');
    const hasSendLis = Boolean(api && typeof api.addSendListener === 'function');
    infoCard(
      ImGui,
      'jmrpoe2.dll Action Bindings',
      [
        ['poe2.getSkills()', hasSkills ? 'Available' : 'Missing', hasSkills ? 'ok' : 'err'],
        ['poe2.getActionManagerState()', hasActionMgr ? 'Available' : 'Missing', hasActionMgr ? 'ok' : 'err'],
        [
          'poe2.addSendListener()',
          hasSendLis ? (_sendListenerAttached ? 'Attached' : 'Available') : 'Missing',
          hasSendLis ? 'ok' : 'err',
        ],
        [
          'Optional Legacy Actions',
          actionsApi ? (isLegacyInitialized ? 'Hooked' : 'Present (standby)') : 'Not present (normal)',
          actionsApi ? 'cyan' : 'muted',
        ],
      ],
      { id: 'at_status_card', tone: 'gold' }
    );
    if (actionsApi && !isLegacyInitialized) {
      if (uiButton(ImGui, 'Retry Legacy Init##at_leg_init', { variant: 'secondary', tone: 'gold', compact: true })) {
        initLegacyOnce(true);
      }
    }
  });

  ImGui.spacing();

  withAccordion(
    ImGui,
    'at_acc_smoke',
    'Safe Packet Smoke Tests (core/packets.js)',
    { tone: 'cyan', defaultOpen: true },
    () => {
      keyBadge(ImGui, `FLASK 0x${OPCODES.FLASK.toString(16).padStart(4, '0')}`, 'gold');
      ImGui.sameLine(0, 6);
      keyBadge(ImGui, `MOVE 0x${OPCODES.MOVE_HEADING.toString(16).padStart(4, '0')}`, 'cyan');
      ImGui.sameLine(0, 6);
      keyBadge(ImGui, `BOT_MOVE 0x${OPCODES.USE_SKILL.toString(16).padStart(4, '0')}`, 'emerald');
      gradientDivider(ImGui, { tone: 'cyan', spacingY: 4 });

      const narrow = isEmbeddedWindowMode() || getEffectiveAvailWidth(ImGui, 580) < 520;
      const inGameOk = () =>
        Boolean(!POE2Cache.inLoadingTransition && api && isInGameMemorySafe(api) && isActionAreaLoaded());

      if (
        uiButton(ImGui, 'Flask 0 (0x0097)##at_sm_fl', {
          variant: 'secondary',
          tone: 'gold',
          compact: true,
          disabled: isPreviewOff,
          tooltip: isPreviewOff
            ? 'Enable Action Test to send smoke packets.'
            : 'Send safe slot-0 flask packet via sendPacketSafe.',
        })
      ) {
        if (!inGameOk()) {
          _lastPktTestStatus = '0x0097 blocked (loading / not in game)';
        } else {
          try {
            const ok = sendPacketSafe(api, buildFlaskPacket(0));
            _lastPktTestStatus = `0x0097 Flask 0 -> ${ok ? 'sent' : 'failed'}`;
          } catch (e) {
            _lastPktTestStatus = `0x0097 err: ${e}`;
          }
        }
      }
      ImGui.sameLine(0, 6);
      if (
        uiButton(ImGui, 'Heading N (0x006E)##at_sm_hd', {
          variant: 'secondary',
          tone: 'cyan',
          compact: true,
          disabled: isPreviewOff,
          tooltip: isPreviewOff ? 'Enable Action Test to send smoke packets.' : 'Send 0x006E North heading packet.',
        })
      ) {
        if (!inGameOk()) {
          _lastPktTestStatus = '0x006E blocked (loading / not in game)';
        } else {
          try {
            const ok = sendPacketSafe(api, buildMoveHeadingPacket(1, 1));
            _lastPktTestStatus = `0x006E Move N -> ${ok ? 'sent' : 'failed'}`;
          } catch (e) {
            _lastPktTestStatus = `0x006E err: ${e}`;
          }
        }
      }
      if (!narrow) ImGui.sameLine(0, 6);
      if (
        uiButton(ImGui, 'Bot Move +40N (0x01B7)##at_sm_bm', {
          variant: 'secondary',
          tone: 'emerald',
          compact: true,
          disabled: isPreviewOff,
          tooltip: isPreviewOff
            ? 'Enable Action Test to send smoke packets.'
            : 'Send 0x01B7 + 0x01BF click-move pair +40 units North via sendBotMoveTo.',
        })
      ) {
        if (!inGameOk()) {
          _lastPktTestStatus = '0x01B7 blocked (loading / not in game)';
        } else {
          try {
            const ok = sendBotMoveTo(28, 28);
            _lastPktTestStatus = `0x01B7 Bot Move +40N -> ${ok ? 'sent' : 'failed'}`;
          } catch (e) {
            _lastPktTestStatus = `0x01B7 err: ${e}`;
          }
        }
      }
      ImGui.sameLine(0, 6);
      if (uiButton(ImGui, 'Stop##at_sm_stop', { variant: 'danger', compact: true, disabled: isPreviewOff })) {
        const ok = stopMovement();
        _lastPktTestStatus = `Stop -> ${ok ? 'sent' : 'failed'}`;
      }

      if (_lastPktTestStatus) {
        ImGui.spacing();
        statusBadge(ImGui, _lastPktTestStatus, 'gold');
      }
    }
  );
}

function drawSnifferTab(api, isPreviewOff = false) {
  withCard(ImGui, 'at_sniff_card', { title: 'Live C2S Send Listener (poe2.addSendListener)', tone: 'cyan' }, () => {
    const hasApi = Boolean(api && typeof api.addSendListener === 'function');
    if (!hasApi) {
      uiEmptyState(ImGui, 'addSendListener Unavailable', 'Host DLL does not expose poe2.addSendListener().', {
        id: 'at_sn_unavail',
        icon: 'warning',
      });
      return;
    }

    statusBadge(ImGui, _snifferActive ? 'CAPTURING' : 'PAUSED', _snifferActive ? 'ok' : 'muted');
    ImGui.sameLine(0, 8);
    if (
      uiButton(ImGui, `${_snifferActive ? 'Pause Capture' : 'Start Capture'}##at_sn_tog`, {
        variant: _snifferActive ? 'secondary' : 'primary',
        tone: _snifferActive ? 'amber' : 'emerald',
        compact: true,
        disabled: isPreviewOff && !_snifferActive,
      })
    ) {
      if (!_snifferActive) {
        if (ensureSendListenerAttached()) _snifferActive = true;
      } else {
        _snifferActive = false;
      }
    }
    ImGui.sameLine(0, 6);
    if (
      uiConfirmButton(ImGui, 'Clear##at_sn_clr', { confirmLabel: 'Confirm Clear?', variant: 'danger', compact: true })
    ) {
      capturedPackets = [];
    }
    if (capturedPackets.length > 0) {
      if (getEffectiveAvailWidth(ImGui, 460) >= 460) ImGui.sameLine(0, 6);
      if (uiButton(ImGui, 'Copy All Hex##at_sn_cpall', { variant: 'secondary', tone: 'gold', compact: true })) {
        const bulk = capturedPackets
          .map((p) => `#${p.seq} [${p.opcodeHex} ${p.opcodeName}] (${p.size}B @ ${p.time}): ${p.hex}`)
          .join('\n');
        copyTextSafe(bulk, `Copied ${capturedPackets.length} Packets`);
      }
    }

    ImGui.spacing();
    const srch = uiSearchBox(
      ImGui,
      '##at_pkt_search',
      _packetSearchQuery,
      'Filter by opcode/name (e.g. 01b7, FLASK, MOVE), hex bytes, or length...'
    );
    if (srch.changed) _packetSearchQuery = srch.value;
    const pq = _packetSearchQuery.trim().toLowerCase();
    let filtered;
    if (
      _snifferTableMemo.seq === _snifferSeq &&
      _snifferTableMemo.len === capturedPackets.length &&
      _snifferTableMemo.pq === pq
    ) {
      filtered = _snifferTableMemo.filtered;
    } else {
      filtered = pq
        ? capturedPackets.filter((p) =>
            (p.searchHay || `${p.opcodeHex} ${p.opcodeName} ${p.hex} ${p.size}b ${p.time}`.toLowerCase()).includes(pq)
          )
        : capturedPackets;
    }

    if (!filtered.length) {
      _snifferTableMemo = {
        seq: _snifferSeq,
        len: capturedPackets.length,
        pq,
        colIdx: -1,
        asc: false,
        filtered,
        sorted: filtered,
      };
      uiEmptyState(
        ImGui,
        capturedPackets.length ? 'No Packets Match Filter' : 'No C2S Packets Captured Yet',
        'Click Start Capture and move or cast skills in-game to inspect live C2S frames.',
        { id: 'at_sn_empty', height: 78 }
      );
      return;
    }

    const TF = ImGui.TableFlags;
    const TCF = ImGui.TableColumnFlags;
    const compactTbl = isEmbeddedWindowMode() || getEffectiveAvailWidth(ImGui, 560) < 560;
    const tblFlags =
      (TF?.Borders ?? 0) |
      (TF?.RowBg ?? 0) |
      (TF?.Resizable ?? 0) |
      (TF?.NoSavedSettings ?? 16) |
      (TF?.ScrollY ?? 33554432) |
      (TF?.SizingStretchProp ?? 24576) |
      (compactTbl ? (TF?.ScrollX ?? 16777216) : 0);

    withTable(ImGui, 'at_pkt_tbl', 5, tblFlags, 0, 230, () => {
      if (typeof ImGui.tableSetupScrollFreeze === 'function') ImGui.tableSetupScrollFreeze(0, 1);
      const sort = uiSortableTableHeader(
        ImGui,
        'at_pkt_sort',
        [
          { id: 'seq', label: '#', flags: TCF?.WidthFixed ?? 16, width: compactTbl ? 36 : 42 },
          { id: 'op', label: 'Opcode', flags: TCF?.WidthFixed ?? 16, width: compactTbl ? 112 : 138 },
          { id: 'size', label: 'Bytes', flags: TCF?.WidthFixed ?? 16, width: compactTbl ? 42 : 48 },
          { id: 'hex', label: 'Payload Hex', flags: TCF?.WidthStretch ?? 8 },
          { id: 'cp', label: 'Copy', flags: TCF?.WidthFixed ?? 16, width: compactTbl ? 46 : 52, sortable: false },
        ],
        null,
        { defaultColIdx: 0, defaultAsc: false }
      );
      let sorted;
      if (
        _snifferTableMemo.seq === _snifferSeq &&
        _snifferTableMemo.len === capturedPackets.length &&
        _snifferTableMemo.pq === pq &&
        _snifferTableMemo.colIdx === sort.colIdx &&
        _snifferTableMemo.asc === sort.asc
      ) {
        sorted = _snifferTableMemo.sorted;
      } else {
        sorted = sort.sort(filtered, {
          seq: (p) => p.seq,
          op: (p) => p.opcode,
          size: (p) => p.size,
          hex: (p) => p.hex,
        });
        _snifferTableMemo = {
          seq: _snifferSeq,
          len: capturedPackets.length,
          pq,
          colIdx: sort.colIdx,
          asc: sort.asc,
          filtered,
          sorted,
        };
      }
      for (let i = 0; i < sorted.length; i++) {
        const p = sorted[i];
        ImGui.tableNextRow();
        ImGui.tableSetColumnIndex(0);
        ImGui.textDisabled(String(p.seq));
        ImGui.tableSetColumnIndex(1);
        keyBadge(
          ImGui,
          p.opcodeName && p.opcodeName !== 'UNKNOWN' ? `${p.opcodeHex} ${p.opcodeName}` : p.opcodeHex,
          p.opcodeName && p.opcodeName !== 'UNKNOWN' ? 'emerald' : 'cyan'
        );
        ImGui.tableSetColumnIndex(2);
        ImGui.text(`${p.size}B`);
        ImGui.tableSetColumnIndex(3);
        ImGui.textDisabled(escImGui(p.hex));
        ImGui.tableSetColumnIndex(4);
        if (uiButton(ImGui, `Copy##at_pcp_${i}`, { variant: 'ghost', tone: 'gold', compact: true, width: 44 })) {
          copyTextSafe(p.hex, `Copied ${p.opcodeHex}`);
        }
      }
    });
  });
}

function formatNativeSkillRow(s) {
  const typeId = Number(s?.typeId ?? s?.id ?? s?.skillId ?? 0);
  const typeHex = `0x${(Number.isFinite(typeId) ? typeId >>> 0 : 0).toString(16)}`;
  const name = String(s?.name || s?.kind || `Skill_${typeHex}`);
  const kind = String(s?.kind || '');
  const slot = Number.isFinite(Number(s?.slot)) ? Number(s.slot) : null;
  const ws = Number.isFinite(Number(s?.weaponSet)) ? Number(s.weaponSet) : null;

  let status = 'Ready';
  let statusTone = 'ok';
  let statusRank = 0;
  if (s?.isDisabled) {
    status = 'Disabled';
    statusTone = 'muted';
    statusRank = 3;
  } else if (s?.isBlocked) {
    status = 'Blocked';
    statusTone = 'err';
    statusRank = 2;
  } else if (s?.isReady === false || s?.canUse === false) {
    status = 'Cooldown';
    statusTone = 'warn';
    statusRank = 1;
  }

  const slotParts = [];
  if (slot !== null) slotParts.push(`S${slot}`);
  if (ws !== null) slotParts.push(`WS${ws}`);
  const slotLabel = slotParts.length ? `${slotParts.join(' ')} | ${status}` : status;

  const safeTypeId = Number.isFinite(typeId) ? typeId : 0;
  return {
    typeId: safeTypeId,
    typeHex,
    name,
    kind,
    slot,
    weaponSet: ws,
    status,
    statusTone,
    statusRank,
    slotLabel,
    searchHay: `${name} ${kind} ${safeTypeId} ${typeHex} ${slotLabel}`.toLowerCase(),
  };
}

function drawSkillsActorTab(isPreviewOff = false) {
  if (!isPreviewOff) {
    pollNativeActorSkills(false);
  }

  withAccordion(
    ImGui,
    'at_acc_mgr',
    'Actor Action Manager State (poe2.getActionManagerState)',
    { tone: 'gold', defaultOpen: true },
    () => {
      if (
        uiButton(ImGui, 'Refresh Actor##at_act_ref', {
          variant: 'secondary',
          tone: 'cyan',
          compact: true,
          disabled: isPreviewOff,
        })
      ) {
        pollNativeActorSkills(true);
      }
      ImGui.sameLine(0, 8);
      statusBadge(ImGui, _actorPtr ? `ACTOR 0x${_actorPtr.toString(16)}` : 'NO ACTOR', _actorPtr ? 'ok' : 'warn');

      if (!_actionState) {
        ImGui.textDisabled('No ActionManagerState returned (enter an active area with a live player).');
        return;
      }
      infoCard(ImGui, 'Live ActionManagerState', _actionStateRows, { id: 'at_act_info', tone: 'gold' });
    }
  );

  ImGui.spacing();

  withAccordion(
    ImGui,
    'at_acc_skills',
    `Native Actor Skills (${_nativeSkills.length})`,
    { tone: 'emerald', defaultOpen: true },
    () => {
      const srch = uiSearchBox(
        ImGui,
        '##at_sk_search',
        _skillSearchQuery,
        'Filter skills by name, kind, typeId, or status...'
      );
      if (srch.changed) _skillSearchQuery = srch.value;
      const sq = _skillSearchQuery.trim().toLowerCase();
      const rows =
        _nativeSkillRowsMemo.length === _nativeSkills.length
          ? _nativeSkillRowsMemo
          : (_nativeSkillRowsMemo = _nativeSkills.map(formatNativeSkillRow));
      let filtered;
      if (_skillTableMemo.rowsRef === rows && _skillTableMemo.sq === sq) {
        filtered = _skillTableMemo.filtered;
      } else {
        filtered = sq
          ? rows.filter((r) =>
              (r.searchHay || `${r.name} ${r.kind} ${r.typeId} ${r.typeHex} ${r.slotLabel}`.toLowerCase()).includes(sq)
            )
          : rows;
      }

      if (!filtered.length) {
        _skillTableMemo = { rowsRef: rows, sq, colIdx: -1, asc: true, filtered, sorted: filtered };
        uiEmptyState(ImGui, 'No Native Skills Available', 'Requires an active in-game local player Actor pointer.', {
          id: 'at_sk_empty',
          height: 74,
        });
        return;
      }

      const TF = ImGui.TableFlags;
      const TCF = ImGui.TableColumnFlags;
      const compactTbl = isEmbeddedWindowMode() || getEffectiveAvailWidth(ImGui, 560) < 560;
      const tblFlags =
        (TF?.Borders ?? 0) |
        (TF?.RowBg ?? 0) |
        (TF?.NoSavedSettings ?? 16) |
        (TF?.ScrollY ?? 33554432) |
        (TF?.SizingStretchProp ?? 24576);

      withTable(ImGui, 'at_sk_tbl', 4, tblFlags, 0, 200, () => {
        if (typeof ImGui.tableSetupScrollFreeze === 'function') ImGui.tableSetupScrollFreeze(0, 1);
        const sort = uiSortableTableHeader(ImGui, 'at_sk_sort', [
          { id: 'id', label: 'TypeID', flags: TCF?.WidthFixed ?? 16, width: compactTbl ? 68 : 78 },
          { id: 'name', label: 'Skill / Kind', flags: TCF?.WidthStretch ?? 8 },
          { id: 'meta', label: 'Slot / Status', flags: TCF?.WidthFixed ?? 16, width: compactTbl ? 104 : 126 },
          { id: 'cp', label: 'Copy', flags: TCF?.WidthFixed ?? 16, width: compactTbl ? 46 : 52, sortable: false },
        ]);
        let sorted;
        if (
          _skillTableMemo.rowsRef === rows &&
          _skillTableMemo.sq === sq &&
          _skillTableMemo.colIdx === sort.colIdx &&
          _skillTableMemo.asc === sort.asc
        ) {
          sorted = _skillTableMemo.sorted;
        } else {
          sorted = sort.sort(filtered, {
            id: (r) => r.typeId,
            name: (r) => r.name,
            meta: (r) => r.statusRank,
          });
          _skillTableMemo = { rowsRef: rows, sq, colIdx: sort.colIdx, asc: sort.asc, filtered, sorted };
        }
        for (let i = 0; i < sorted.length; i++) {
          const r = sorted[i];
          ImGui.tableNextRow();
          ImGui.tableSetColumnIndex(0);
          keyBadge(ImGui, r.typeHex, 'gold');
          ImGui.tableSetColumnIndex(1);
          ImGui.text(escImGui(r.kind && r.kind !== r.name ? `${r.name} (${r.kind})` : r.name));
          ImGui.tableSetColumnIndex(2);
          statusBadge(ImGui, r.slotLabel, r.statusTone);
          ImGui.tableSetColumnIndex(3);
          if (uiButton(ImGui, `Copy##at_scp_${i}`, { variant: 'ghost', tone: 'gold', compact: true, width: 44 })) {
            copyTextSafe(`${r.name} typeId=${r.typeHex} (${r.slotLabel})`, 'Copied Skill');
          }
        }
      });
    }
  );
}

function drawCompassPad(player, isPreviewOff = false) {
  const dl = typeof ImGui.getWindowDrawList === 'function' ? ImGui.getWindowDrawList() : null;
  const dialSize = 188;
  const radius = dialSize * 0.43;
  const pos = typeof ImGui.getCursorScreenPos === 'function' ? ImGui.getCursorScreenPos() : { x: 20, y: 20 };
  const center = { x: pos.x + dialSize * 0.5, y: pos.y + dialSize * 0.5 };

  const clicked = safeInvisibleButton(ImGui, '##at_compass_pad', dialSize, dialSize);
  const hovered = typeof ImGui.isItemHovered === 'function' && ImGui.isItemHovered();

  let hoverAngle = null;
  if ((hovered || clicked) && typeof ImGui.getMousePos === 'function') {
    const mp = ImGui.getMousePos();
    if (mp && Number.isFinite(mp.x) && Number.isFinite(mp.y)) {
      const vx = mp.x - center.x;
      const vy = center.y - mp.y;
      if (Math.hypot(vx, vy) > 6) {
        hoverAngle = ((Math.atan2(vy, vx) * 180) / Math.PI + 360) % 360;
      }
    }
  }

  if (clicked && !isPreviewOff && hoverAngle !== null) {
    executeDirectionalMove(hoverAngle, moveDistance, _moveMode);
  }

  const displayAngle = hoverAngle !== null ? hoverAngle : _compassAngleDeg;
  const { dx, dy } = angleToGridDelta(displayAngle, moveDistance);

  if (dl && typeof dl.addCircleFilled === 'function') {
    dl.addCircleFilled(center, radius + 6, colorToU32(PALETTE.bgWell), 48);
    if (typeof dl.addCircle === 'function') {
      dl.addCircle(center, radius + 6, hovered ? colorToU32(PALETTE.goldBright) : colorToU32(PALETTE.border), 48, 1.5);
      dl.addCircle(center, radius * 0.52, withAlphaU32(colorToU32(PALETTE.border), 0.55), 32, 1.0);
    }
    drawCircularGraduation(dl, center, radius - 5, radius + 3, 0, Math.PI * 2, {
      divisions: 16,
      majorEvery: 4,
      minorCol: withAlphaU32(colorToU32(PALETTE.textMuted), 0.65),
      majorCol: colorToU32(PALETTE.gold),
    });

    if (typeof dl.addLine === 'function') {
      const axisCol = withAlphaU32(colorToU32(PALETTE.border), 0.5);
      dl.addLine({ x: center.x - radius + 8, y: center.y }, { x: center.x + radius - 8, y: center.y }, axisCol, 1.0);
      dl.addLine({ x: center.x, y: center.y - radius + 8 }, { x: center.x, y: center.y + radius - 8 }, axisCol, 1.0);

      const rad = (displayAngle * Math.PI) / 180;
      const needleLen = radius * (0.3 + 0.65 * Math.min(1, moveDistance / 500));
      const tip = { x: center.x + Math.cos(rad) * needleLen, y: center.y - Math.sin(rad) * needleLen };
      const needleCol = hoverAngle !== null ? colorToU32(PALETTE.goldBright) : colorToU32(PALETTE.emerald);
      dl.addLine(center, tip, needleCol, 2.4);
      dl.addCircleFilled(tip, 4.5, needleCol, 12);
      dl.addCircleFilled(center, 3.5, colorToU32(PALETTE.gold), 12);
    }

    if (typeof dl.addText === 'function') {
      const lblCol = colorToU32(PALETTE.gold);
      dl.addText(rawDrawText('N'), { x: center.x - 4, y: center.y - radius - 14 }, lblCol);
      dl.addText(rawDrawText('S'), { x: center.x - 4, y: center.y + radius + 3 }, lblCol);
      dl.addText(rawDrawText('E'), { x: center.x + radius + 5, y: center.y - 7 }, lblCol);
      dl.addText(rawDrawText('W'), { x: center.x - radius - 14, y: center.y - 7 }, lblCol);
    }
  }

  const hasPl = Boolean(player && Number.isFinite(player.gridX) && Number.isFinite(player.gridY));
  ImGui.textColored(PALETTE.gold, `Angle: ${Math.round(displayAngle)} deg | Grid Delta: (${dx}, ${dy})`);
  if (hasPl) {
    ImGui.textDisabled(
      `Player: (${Math.round(player.gridX)}, ${Math.round(player.gridY)}) -> Target: (${Math.round(player.gridX + dx)}, ${Math.round(player.gridY + dy)})`
    );
  }
}

function drawMovementTab(player, isPreviewOff = false) {
  withCard(
    ImGui,
    'at_move_pad_card',
    { title: '360-deg Direction Compass & Distance Test (0x01B7)', tone: 'emerald' },
    () => {
      _moveMode = String(
        segmentedTabs(ImGui, 'at_move_mode', MOVE_MODE_TABS, _moveMode, { tone: 'emerald', height: 24 })
      );
      ImGui.spacing();

      uiSliderInt(ImGui, 'Move Distance (grid units)##at_dist_sl', moveDistance, 10, 500, {
        suffix: 'u',
        defaultVal: DEFAULT_SETTINGS.moveDistance,
        tone: 'emerald',
        compact: true,
        help: 'Click anywhere on the 360-deg vector compass to send a distance-accurate 0x01B7 bot move (or 0x006E heading) relative to player grid coords.',
        onChange: (v) => {
          moveDistance = Math.max(10, Math.min(500, Math.round(v)));
          persistSetting('moveDistance', moveDistance);
        },
      });

      ImGui.textDisabled('Click Dial to Move');
      uiHelpMarker(
        ImGui,
        'Click anywhere on the 360-deg vector compass to send a distance-accurate 0x01B7 bot move (or 0x006E heading) relative to player grid coords.',
        { sameLine: true }
      );

      ImGui.spacing();
      drawCompassPad(player, isPreviewOff);
      gradientDivider(ImGui, { tone: 'emerald', spacingY: 4 });

      for (let i = 0; i < CARDINAL_ANGLES.length; i++) {
        const c = CARDINAL_ANGLES[i];
        if (i > 0 && i !== 4) ImGui.sameLine(0, 5);
        if (
          uiButton(ImGui, `${c.label}##at_card_${c.label}`, {
            variant: 'secondary',
            tone: 'emerald',
            compact: true,
            width: 44,
            disabled: isPreviewOff,
            tooltip: isPreviewOff
              ? 'Enable Action Test to send movement packets.'
              : `Move ${c.label} (${c.deg} deg) by ${moveDistance}u.`,
          })
        ) {
          executeDirectionalMove(c.deg, moveDistance, _moveMode);
        }
      }
      ImGui.sameLine(0, 8);
      if (
        uiButton(ImGui, 'STOP##at_card_stop', {
          variant: 'danger',
          compact: true,
          width: 58,
          disabled: isPreviewOff,
        })
      ) {
        const ok = stopMovement();
        _lastMoveSummary = `STOP [${ok ? 'SENT' : 'FAIL'}]`;
      }

      if (_lastMoveSummary) {
        ImGui.spacing();
        statusBadge(ImGui, _lastMoveSummary, 'gold');
      }
    }
  );
}

function onDrawUI() {
  if (typeof Plugins !== 'undefined' && typeof Plugins.isUiVisible === 'function' && !Plugins.isUiVisible()) {
    return;
  }
  const embedded = isEmbeddedWindowMode();
  const isPreviewOff = embedded && hasSuiteModule(SETTINGS_KEY) && !isSuiteModuleEnabled(SETTINGS_KEY);

  if (!isPreviewOff) {
    syncPlayerSettings();
  }
  if (!isPreviewOff && !_legacyInitAttempted && getOptionalActionsApi()) {
    initLegacyOnce(false);
  }

  const appliedHints = setStandaloneWindowHints(ImGui, {
    size: { x: 580, y: 540 },
    pos: { x: 50, y: 360 },
    cond: ImGui.Cond?.FirstUseEver ?? 4,
    collapsed: _applyCollapsedOnce ? windowCollapsed : null,
    collapseCond: ImGui.Cond?.Always ?? 1,
  });
  if (_applyCollapsedOnce && appliedHints) {
    _applyCollapsedOnce = false;
  }

  const api = getPoe2();
  const actionsApi = getOptionalActionsApi();
  const player = isPreviewOff || !isActionLiveSafe(api) ? null : POE2Cache.getLocalPlayer();

  withTheme(ImGui, () => {
    const opened = withWindow(ImGui, PLUGIN_NAME, null, ImGui.WindowFlags.None, () => {
      if (!embedded && windowCollapsed) {
        windowCollapsed = false;
        persistSetting('windowCollapsed', false);
      }

      if (!embedded) {
        gradientHeaderBar(ImGui, 'Action Manager & Packet Harness', {
          tone: _snifferActive ? 'emerald' : 'gold',
          badge: isPreviewOff ? 'PREVIEW' : _snifferActive ? 'SNIFFING' : 'DLL MODE',
          badgeTone: isPreviewOff ? 'muted' : _snifferActive ? 'ok' : 'info',
        });
        const docked =
          typeof Plugins !== 'undefined' && typeof Plugins.isDocked === 'function' && Plugins.isDocked(SETTINGS_KEY);
        if (dockButton(ImGui, docked ? 'Undock' : 'Dock', docked)) {
          try {
            if (docked) Plugins.undock(SETTINGS_KEY);
            else Plugins.dock(SETTINGS_KEY);
          } catch (_) {}
        }
        ImGui.spacing();
      }
      uiKpiStrip(ImGui, 'at_kpi', [
        { label: 'Captured C2S', value: String(capturedPackets.length), tone: _snifferActive ? 'ok' : 'muted' },
        { label: 'Actor Skills', value: String(_nativeSkills.length), tone: 'gold' },
        { label: 'Compass Dist', value: `${moveDistance}u`, sub: `${Math.round(_compassAngleDeg)}deg`, tone: 'cyan' },
      ]);

      ImGui.spacing();
      _activeHarnessTab = String(
        segmentedTabs(ImGui, 'at_harness_tabs', HARNESS_TABS, _activeHarnessTab, { tone: 'gold', height: 28 })
      );
      ImGui.spacing();

      if (_activeHarnessTab === 'smoke') {
        drawSmokeTab(api, actionsApi, isPreviewOff);
      } else if (_activeHarnessTab === 'packets') {
        drawSnifferTab(api, isPreviewOff);
      } else if (_activeHarnessTab === 'skills') {
        drawSkillsActorTab(isPreviewOff);
      } else {
        drawMovementTab(player, isPreviewOff);
      }
    });

    if (!embedded && !opened && !windowCollapsed) {
      windowCollapsed = true;
      persistSetting('windowCollapsed', true);
    }
  });
}

export const actionTestPlugin = {
  onDrawUI,
  onDisable() {
    _snifferActive = false;
    capturedPackets = [];
    _snifferTableMemo = { seq: -1, len: -1, pq: '', colIdx: -1, asc: false, filtered: [], sorted: [] };
    clearActorSkillCache();
  },
  _internal: {
    angleToGridDelta,
    executeDirectionalMove,
    formatNativeSkillRow,
    decodeOpcodeName,
    onNativeSendPacket,
    safeFormatActionValue,
    initLegacyOnce,
    syncPlayerSettings,
    ensureSendListenerAttached,
    pollNativeActorSkills,
    setSnifferActive: (v) => {
      _snifferActive = !!v;
    },
    getState: () => ({
      windowCollapsed,
      moveDistance,
      loadedForPlayer: _loadedForPlayer,
      legacyInitAttempted: _legacyInitAttempted,
      isLegacyInitialized,
      sendListenerAttached: _sendListenerAttached,
      snifferActive: _snifferActive,
      capturedPackets: capturedPackets.slice(),
      nativeSkills: _nativeSkills.slice(),
      actorPtr: _actorPtr,
      actionState: _actionState,
      lastMoveSummary: _lastMoveSummary,
    }),
    resetForTest: () => {
      windowCollapsed = false;
      moveDistance = DEFAULT_SETTINGS.moveDistance;
      _loadedForPlayer = null;
      _applyCollapsedOnce = false;
      isLegacyInitialized = false;
      _legacyInitAttempted = false;
      _sendListenerAttached = false;
      _snifferActive = false;
      capturedPackets = [];
      _snifferTableMemo = { seq: -1, len: -1, pq: '', colIdx: -1, asc: false, filtered: [], sorted: [] };
      _nativeSkills = [];
      _nativeSkillRowsMemo = [];
      _skillTableMemo = { rowsRef: null, sq: '', colIdx: -1, asc: true, filtered: [], sorted: [] };
      _actionState = null;
      _actionStateRows = [];
      _actorPtr = 0;
      _skillsPolledAt = 0;
    },
    setActiveTab: (t) => {
      _activeHarnessTab = String(t);
    },
  },
};

console.log('[Action Test] Plugin loaded (Runic v4)');
