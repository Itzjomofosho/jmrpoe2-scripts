import { isEmbeddedWindowMode } from './unified_menu_host.js';

const _RX_H0 = /%+/g;
const _RX_H1 = /%%/g;
const _RX_H2 = /%[-+ #0]*\d*(?:\.(\d+))?[fdi]/;
const _RX_H3 = /^_/;
const _RX_H4 = /^Gamepad|^Mod|^MouseLeft$|^MouseRight$|^MouseWheel/;
const _RX_H5 = /[\s_:/\-([.]/;

function _asOpts(opts) {
  return opts && typeof opts === 'object' ? opts : {};
}

export const MOUSE_BTN = Object.freeze({
  LEFT: 0,
  RIGHT: 1,
  MIDDLE: 2,
});

export const THEME_PRESETS = Object.freeze({
  runic_obsidian: Object.freeze({
    id: 'runic_obsidian',
    name: 'Runic Obsidian & Forged Gold',
    desc: 'PoE2 wrought-iron obsidian, aged bronze borders, warm vellum & forged gold',
    bgObsidian: [0.039, 0.049, 0.062, 0.96],
    bgPanel: [0.063, 0.078, 0.098, 0.97],
    bgElevated: [0.094, 0.114, 0.141, 1.0],
    bgHeader: [0.078, 0.096, 0.12, 0.98],
    bgWell: [0.035, 0.045, 0.058, 0.97],
    borderSubtle: [0.435, 0.349, 0.22, 0.38],
    gold: [0.855, 0.686, 0.31, 1.0],
    goldBright: [0.953, 0.812, 0.455, 1.0],
    goldDim: [0.58, 0.435, 0.165, 0.78],
    emerald: [0.235, 0.788, 0.514, 1.0],
    amber: [0.945, 0.678, 0.22, 1.0],
    crimson: [0.89, 0.275, 0.318, 1.0],
    cyan: [0.263, 0.835, 1.0, 1.0],
    teal: [0.235, 0.788, 0.714, 1.0],
    violet: [0.659, 0.463, 0.961, 1.0],
    textPrimary: [0.914, 0.878, 0.816, 1.0],
    textSecondary: [0.686, 0.647, 0.588, 0.95],
    textMuted: [0.478, 0.459, 0.431, 0.92],
  }),
  vaal_bloodstone: Object.freeze({
    id: 'vaal_bloodstone',
    name: 'Vaal Bloodstone',
    desc: 'Charred sacrificial basalt, corrupted crimson sparks & antique gilt',
    bgObsidian: [0.051, 0.035, 0.043, 0.96],
    bgPanel: [0.082, 0.055, 0.067, 0.97],
    bgElevated: [0.122, 0.082, 0.098, 1.0],
    bgHeader: [0.106, 0.067, 0.082, 0.98],
    bgWell: [0.043, 0.027, 0.035, 0.97],
    borderSubtle: [0.545, 0.235, 0.263, 0.42],
    gold: [0.882, 0.31, 0.353, 1.0],
    goldBright: [0.98, 0.455, 0.49, 1.0],
    goldDim: [0.565, 0.188, 0.224, 0.8],
    emerald: [0.275, 0.796, 0.533, 1.0],
    amber: [0.925, 0.694, 0.286, 1.0],
    crimson: [0.945, 0.255, 0.31, 1.0],
    cyan: [0.835, 0.678, 0.369, 1.0],
    teal: [0.31, 0.765, 0.698, 1.0],
    violet: [0.745, 0.392, 0.882, 1.0],
    textPrimary: [0.937, 0.886, 0.875, 1.0],
    textSecondary: [0.725, 0.647, 0.639, 0.95],
    textMuted: [0.518, 0.443, 0.439, 0.92],
  }),
  aether_breach: Object.freeze({
    id: 'aether_breach',
    name: 'Aether Breach',
    desc: 'Deep void slate with runic ice cyan & Chayula breach violet',
    bgObsidian: [0.035, 0.045, 0.075, 0.96],
    bgPanel: [0.059, 0.075, 0.118, 0.97],
    bgElevated: [0.09, 0.114, 0.173, 1.0],
    bgHeader: [0.075, 0.094, 0.145, 0.98],
    bgWell: [0.027, 0.035, 0.059, 0.97],
    borderSubtle: [0.282, 0.565, 0.78, 0.38],
    gold: [0.263, 0.835, 1.0, 1.0],
    goldBright: [0.565, 0.918, 1.0, 1.0],
    goldDim: [0.145, 0.51, 0.686, 0.8],
    emerald: [0.255, 0.835, 0.6, 1.0],
    amber: [0.945, 0.71, 0.275, 1.0],
    crimson: [0.91, 0.298, 0.388, 1.0],
    cyan: [0.678, 0.486, 0.98, 1.0],
    teal: [0.263, 0.835, 0.835, 1.0],
    violet: [0.714, 0.502, 1.0, 1.0],
    textPrimary: [0.902, 0.933, 0.976, 1.0],
    textSecondary: [0.647, 0.706, 0.8, 0.95],
    textMuted: [0.439, 0.49, 0.58, 0.92],
  }),
  verdant_abyss: Object.freeze({
    id: 'verdant_abyss',
    name: 'Verdant Abyss',
    desc: 'Lightless Void lich-stone, abyssal emerald & pale bone gilt',
    bgObsidian: [0.031, 0.055, 0.045, 0.96],
    bgPanel: [0.051, 0.086, 0.071, 0.97],
    bgElevated: [0.078, 0.129, 0.106, 1.0],
    bgHeader: [0.063, 0.106, 0.086, 0.98],
    bgWell: [0.024, 0.043, 0.035, 0.97],
    borderSubtle: [0.235, 0.588, 0.42, 0.38],
    gold: [0.235, 0.808, 0.525, 1.0],
    goldBright: [0.455, 0.925, 0.686, 1.0],
    goldDim: [0.137, 0.498, 0.325, 0.8],
    emerald: [0.298, 0.855, 0.576, 1.0],
    amber: [0.878, 0.753, 0.412, 1.0],
    crimson: [0.898, 0.29, 0.333, 1.0],
    cyan: [0.345, 0.835, 0.788, 1.0],
    teal: [0.235, 0.788, 0.686, 1.0],
    violet: [0.635, 0.51, 0.925, 1.0],
    textPrimary: [0.89, 0.933, 0.902, 1.0],
    textSecondary: [0.639, 0.714, 0.671, 0.95],
    textMuted: [0.435, 0.502, 0.467, 0.92],
  }),
});

let _activeThemeId = 'runic_obsidian';

const GOLD = [...THEME_PRESETS.runic_obsidian.gold];
const GOLD_BRIGHT = [...THEME_PRESETS.runic_obsidian.goldBright];
const GOLD_DIM = [...THEME_PRESETS.runic_obsidian.goldDim];
const EMERALD = [...THEME_PRESETS.runic_obsidian.emerald];
const AMBER = [...THEME_PRESETS.runic_obsidian.amber];
const CRIMSON = [...THEME_PRESETS.runic_obsidian.crimson];
const CYAN = [...THEME_PRESETS.runic_obsidian.cyan];
const TEAL = [...THEME_PRESETS.runic_obsidian.teal];
const VIOLET = [...THEME_PRESETS.runic_obsidian.violet];
const TEXT_PRIMARY = [...THEME_PRESETS.runic_obsidian.textPrimary];
const TEXT_SECONDARY = [...THEME_PRESETS.runic_obsidian.textSecondary];
const TEXT_MUTED = [...THEME_PRESETS.runic_obsidian.textMuted];
const BG_OBSIDIAN = [...THEME_PRESETS.runic_obsidian.bgObsidian];
const BG_PANEL = [...THEME_PRESETS.runic_obsidian.bgPanel];
const BG_ELEVATED = [...THEME_PRESETS.runic_obsidian.bgElevated];
const BG_HEADER = [...THEME_PRESETS.runic_obsidian.bgHeader];
const BG_WELL = [...THEME_PRESETS.runic_obsidian.bgWell];
const BORDER_SUBTLE = [...THEME_PRESETS.runic_obsidian.borderSubtle];

function copyTuple4(dst, src) {
  dst[0] = src[0];
  dst[1] = src[1];
  dst[2] = src[2];
  dst[3] = src[3];
}

function setTuple4(dst, r, g, b, a) {
  dst[0] = r;
  dst[1] = g;
  dst[2] = b;
  dst[3] = a;
}

const _FRAME_BG_ACTIVE = [0, 0, 0, 1];
const _TITLE_BG = [0, 0, 0, 1];
const _TITLE_BG_COLLAPSED = [0, 0, 0, 0.88];
const _BUTTON_HOVERED = [0, 0, 0, 0.94];
const _HEADER = [0, 0, 0, 0.76];
const _HEADER_HOVERED = [0, 0, 0, 0.9];
const _TAB_HOVERED = [0, 0, 0, 0.92];
const _TAB_ACTIVE = [0, 0, 0, 1.0];
const _TABLE_BORDER_LIGHT = [0, 0, 0, 0.22];
const _TABLE_ROW_BG = [0, 0, 0, 0.45];
const _TABLE_ROW_BG_ALT = [0, 0, 0, 0.35];
const _SCROLLBAR_BG = [0, 0, 0, 0.55];
const _SCROLLBAR_GRAB = [0, 0, 0, 0.52];
const _SCROLLBAR_GRAB_HOVERED = [0, 0, 0, 0.76];
const _SCROLLBAR_GRAB_ACTIVE = [0, 0, 0, 0.95];
const _RESIZE_GRIP = [0, 0, 0, 0.24];
const _RESIZE_GRIP_HOVERED = [0, 0, 0, 0.65];
const _RESIZE_GRIP_ACTIVE = [0, 0, 0, 0.92];
const _TEXT_SELECTED_BG = [0, 0, 0, 0.32];
const _PLOT_LINES_HOVERED = [0, 0, 0, 1.0];
const _PLOT_HISTOGRAM_HOVERED = [0, 0, 0, 1.0];
const _NAV_HIGHLIGHT = [0, 0, 0, 0.85];
const _MODAL_DIM_BG = [0.02, 0.025, 0.035, 0.62];
const _MENU_BAR_BG = [0, 0, 0, 0.96];
const _DRAG_DROP_TARGET = [0, 0, 0, 0.92];
const _BORDER_SHADOW = [0, 0, 0, 0.28];

const _SV_WIN_PAD = Object.freeze({ x: 10, y: 10 });
const _SV_FRAME_PAD = Object.freeze({ x: 8, y: 4 });
const _SV_ITEM_SP = Object.freeze({ x: 8, y: 6 });
const _SV_ITEM_INNER_SP = Object.freeze({ x: 5, y: 4 });
const _SV_CELL_PAD = Object.freeze({ x: 6, y: 4 });
const _SV_WIN_TITLE_ALIGN = Object.freeze({ x: 0.02, y: 0.5 });

function _syncDerivedThemeColors() {
  setTuple4(
    _FRAME_BG_ACTIVE,
    Math.min(1, BG_ELEVATED[0] * 1.22),
    Math.min(1, BG_ELEVATED[1] * 1.22),
    Math.min(1, BG_ELEVATED[2] * 1.22),
    1.0
  );
  setTuple4(_TITLE_BG, BG_OBSIDIAN[0] * 0.85, BG_OBSIDIAN[1] * 0.85, BG_OBSIDIAN[2] * 0.85, 1.0);
  setTuple4(_TITLE_BG_COLLAPSED, BG_OBSIDIAN[0], BG_OBSIDIAN[1], BG_OBSIDIAN[2], 0.88);
  setTuple4(_BUTTON_HOVERED, GOLD[0] * 0.36, GOLD[1] * 0.32, GOLD[2] * 0.24, 0.94);
  setTuple4(_HEADER, GOLD[0] * 0.26, GOLD[1] * 0.23, GOLD[2] * 0.16, 0.76);
  setTuple4(_HEADER_HOVERED, GOLD[0] * 0.4, GOLD[1] * 0.34, GOLD[2] * 0.22, 0.9);
  setTuple4(_TAB_HOVERED, GOLD[0] * 0.36, GOLD[1] * 0.3, GOLD[2] * 0.18, 0.92);
  setTuple4(_TAB_ACTIVE, GOLD[0] * 0.25, GOLD[1] * 0.21, GOLD[2] * 0.13, 1.0);
  setTuple4(_TABLE_BORDER_LIGHT, BORDER_SUBTLE[0], BORDER_SUBTLE[1], BORDER_SUBTLE[2], 0.22);
  setTuple4(_TABLE_ROW_BG, BG_OBSIDIAN[0], BG_OBSIDIAN[1], BG_OBSIDIAN[2], 0.45);
  setTuple4(_TABLE_ROW_BG_ALT, BG_ELEVATED[0], BG_ELEVATED[1], BG_ELEVATED[2], 0.35);
  setTuple4(_SCROLLBAR_BG, BG_WELL[0], BG_WELL[1], BG_WELL[2], 0.55);
  setTuple4(_SCROLLBAR_GRAB, BORDER_SUBTLE[0], BORDER_SUBTLE[1], BORDER_SUBTLE[2], 0.52);
  setTuple4(_SCROLLBAR_GRAB_HOVERED, GOLD_DIM[0], GOLD_DIM[1], GOLD_DIM[2], 0.78);
  setTuple4(_SCROLLBAR_GRAB_ACTIVE, GOLD[0], GOLD[1], GOLD[2], 0.95);
  setTuple4(_RESIZE_GRIP, GOLD_DIM[0], GOLD_DIM[1], GOLD_DIM[2], 0.24);
  setTuple4(_RESIZE_GRIP_HOVERED, GOLD[0], GOLD[1], GOLD[2], 0.65);
  setTuple4(_RESIZE_GRIP_ACTIVE, GOLD_BRIGHT[0], GOLD_BRIGHT[1], GOLD_BRIGHT[2], 0.92);
  setTuple4(_TEXT_SELECTED_BG, GOLD[0], GOLD[1], GOLD[2], 0.32);
  setTuple4(_PLOT_LINES_HOVERED, GOLD_BRIGHT[0], GOLD_BRIGHT[1], GOLD_BRIGHT[2], 1.0);
  setTuple4(_PLOT_HISTOGRAM_HOVERED, GOLD_BRIGHT[0], GOLD_BRIGHT[1], GOLD_BRIGHT[2], 1.0);
  setTuple4(_NAV_HIGHLIGHT, GOLD[0], GOLD[1], GOLD[2], 0.85);
  setTuple4(_MODAL_DIM_BG, BG_OBSIDIAN[0] * 0.5, BG_OBSIDIAN[1] * 0.5, BG_OBSIDIAN[2] * 0.5, 0.64);
  setTuple4(_MENU_BAR_BG, BG_HEADER[0] * 0.92, BG_HEADER[1] * 0.92, BG_HEADER[2] * 0.92, 0.96);
  setTuple4(_DRAG_DROP_TARGET, GOLD_BRIGHT[0], GOLD_BRIGHT[1], GOLD_BRIGHT[2], 0.92);
  setTuple4(_BORDER_SHADOW, 0, 0, 0, 0.28);
}
_syncDerivedThemeColors();

export function setThemePreset(presetId) {
  const key = String(presetId ?? '');
  const preset = Object.prototype.hasOwnProperty.call(THEME_PRESETS, key) ? THEME_PRESETS[key] : null;
  if (!preset) return false;
  _activeThemeId = preset.id;
  copyTuple4(BG_OBSIDIAN, preset.bgObsidian);
  copyTuple4(BG_PANEL, preset.bgPanel);
  copyTuple4(BG_ELEVATED, preset.bgElevated);
  copyTuple4(BG_HEADER, preset.bgHeader);
  copyTuple4(BG_WELL, preset.bgWell);
  copyTuple4(BORDER_SUBTLE, preset.borderSubtle);
  copyTuple4(GOLD, preset.gold);
  copyTuple4(GOLD_BRIGHT, preset.goldBright);
  copyTuple4(GOLD_DIM, preset.goldDim);
  copyTuple4(EMERALD, preset.emerald);
  copyTuple4(AMBER, preset.amber);
  copyTuple4(CRIMSON, preset.crimson);
  copyTuple4(CYAN, preset.cyan);
  copyTuple4(TEAL, preset.teal);
  copyTuple4(VIOLET, preset.violet);
  copyTuple4(TEXT_PRIMARY, preset.textPrimary);
  copyTuple4(TEXT_SECONDARY, preset.textSecondary);
  copyTuple4(TEXT_MUTED, preset.textMuted);
  _syncDerivedThemeColors();
  return true;
}

export function getThemePreset() {
  return _activeThemeId;
}

export function listThemePresets() {
  return Object.values(THEME_PRESETS);
}

export const PALETTE = Object.freeze({
  bgObsidian: BG_OBSIDIAN,
  bgPanel: BG_PANEL,
  bgElevated: BG_ELEVATED,
  bgHeader: BG_HEADER,
  bgWell: BG_WELL,
  gold: GOLD,
  goldBright: GOLD_BRIGHT,
  goldDim: GOLD_DIM,
  goldMuted: GOLD_DIM,
  goldAccent: GOLD,
  goldHover: GOLD_BRIGHT,
  goldActive: GOLD_DIM,
  borderGold: GOLD_DIM,
  borderSubtle: BORDER_SUBTLE,
  emerald: EMERALD,
  amber: AMBER,
  crimson: CRIMSON,
  cyan: CYAN,
  teal: TEAL,
  violet: VIOLET,
  ok: EMERALD,
  okGreen: EMERALD,
  warn: AMBER,
  warnAmber: AMBER,
  crit: CRIMSON,
  dangerRed: CRIMSON,
  info: CYAN,
  infoCyan: CYAN,
  chaos: VIOLET,
  textPrimary: TEXT_PRIMARY,
  text: TEXT_PRIMARY,
  textSecondary: TEXT_SECONDARY,
  textMuted: TEXT_MUTED,
  textDim: TEXT_MUTED,
  border: BORDER_SUBTLE,
  rarityColors: Object.freeze([
    TEXT_PRIMARY,
    Object.freeze([0.533, 0.667, 1.0, 1.0]),
    Object.freeze([1.0, 1.0, 0.467, 1.0]),
    Object.freeze([0.816, 0.451, 0.176, 1.0]),
  ]),
});

const _escPctRun = (m) => (m.length % 2 === 1 ? `${m}%` : m);
export function escImGui(s) {
  if (s === null || s === undefined) return '';
  const str = typeof s === 'string' ? s : String(s);
  if (str.indexOf('%') < 0) return str;
  return str.replace(_RX_H0, _escPctRun);
}

const _NULL_POS = Object.freeze({ x: 0, y: 0 });

const _tvBank = [
  { x: 0, y: 0 },
  { x: 0, y: 0 },
  { x: 0, y: 0 },
  { x: 0, y: 0 },
];
const _EMPTY_ITEM = Object.freeze({});
function _tv(slot, x, y) {
  const v = _tvBank[slot];
  v.x = x;
  v.y = y;
  return v;
}
const _btnSizeVec = { x: 0, y: 0 };
const _dummySizeVec = { x: 0, y: 0 };
const _cursorVec = { x: 0, y: 0 };
function _cursorPos(ImGuiObj) {
  return ImGuiObj.getCursorScreenPos() ?? _NULL_POS;
}
function _setCursor(ImGuiObj, x, y) {
  _cursorVec.x = x;
  _cursorVec.y = y;
  ImGuiObj.setCursorScreenPos(_cursorVec);
}
function _tvSize(v, x, y) {
  v.x = x;
  v.y = y;
  return v;
}

export function rawDrawText(s) {
  if (s === null || s === undefined) return '';
  const str = String(s);
  return str.includes('%%') ? str.replace(_RX_H1, '%') : str;
}

export function rgba(r, g, b, a = 255) {
  const ri = Math.max(0, Math.min(255, r | 0));
  const gi = Math.max(0, Math.min(255, g | 0));
  const bi = Math.max(0, Math.min(255, b | 0));
  const ai = Math.max(0, Math.min(255, Math.round(a)));
  return ((ai << 24) | (bi << 16) | (gi << 8) | ri) >>> 0;
}

function _clamp01Num(v) {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return 0;
  return n < 0 ? 0 : n > 1 ? 1 : n;
}

export function colorToU32(rOrArr, g = 0, b = 0, a = 1) {
  let r = rOrArr;
  let gv = g;
  let bv = b;
  let av = a;
  if (Array.isArray(rOrArr)) {
    r = rOrArr[0] ?? 0;
    gv = rOrArr[1] ?? 0;
    bv = rOrArr[2] ?? 0;
    av = rOrArr[3] ?? 1;
  }
  const rb = Math.round(_clamp01Num(r) * 255) & 0xff;
  const gb = Math.round(_clamp01Num(gv) * 255) & 0xff;
  const bb = Math.round(_clamp01Num(bv) * 255) & 0xff;
  const ab = Math.round(_clamp01Num(av) * 255) & 0xff;
  return ((ab << 24) | (bb << 16) | (gb << 8) | rb) >>> 0;
}

export function withAlphaU32(u32, alphaMul) {
  const a = ((u32 >>> 24) & 0xff) * Math.max(0, Math.min(1, Number.isFinite(alphaMul) ? alphaMul : 1));
  return (((Math.round(a) & 0xff) << 24) | (u32 & 0x00ffffff)) >>> 0;
}

export function lerpU32(colA, colB, t) {
  const k = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 0));
  const rA = colA & 0xff;
  const gA = (colA >>> 8) & 0xff;
  const bA = (colA >>> 16) & 0xff;
  const aA = (colA >>> 24) & 0xff;
  const rB = colB & 0xff;
  const gB = (colB >>> 8) & 0xff;
  const bB = (colB >>> 16) & 0xff;
  const aB = (colB >>> 24) & 0xff;
  const r = Math.round(rA + (rB - rA) * k) & 0xff;
  const g = Math.round(gA + (gB - gA) * k) & 0xff;
  const b = Math.round(bA + (bB - bA) * k) & 0xff;
  const a = Math.round(aA + (aB - aA) * k) & 0xff;
  return ((a << 24) | (b << 16) | (g << 8) | r) >>> 0;
}

function withAlphaRgba(tuple, alphaScale) {
  const a = Math.max(0, Math.min(1, (tuple[3] ?? 1) * alphaScale));
  return colorToU32(tuple[0], tuple[1], tuple[2], a);
}

const _sharedMvCache = new Map();
const MAX_SHARED_MV_CACHE = 4096;
const _persistentMvCache = new Map();
const MAX_PERSISTENT_MV_CACHE = 2048;

export function getCachedMV(ImGuiObj, key, currentVal) {
  const ctor = ImGuiObj?.MutableVariable || (typeof ImGui !== 'undefined' ? ImGui.MutableVariable : null);
  let mv = _sharedMvCache.get(key);
  if (!mv) {
    if (_sharedMvCache.size >= MAX_SHARED_MV_CACHE) {
      const oldest = _sharedMvCache.keys().next().value;
      if (oldest !== undefined) _sharedMvCache.delete(oldest);
    }
    mv = typeof ctor === 'function' ? new ctor(currentVal) : { value: currentVal };
    _sharedMvCache.set(key, mv);
  } else if (Array.isArray(currentVal)) {
    if (!Array.isArray(mv.value) || mv.value.length !== currentVal.length) {
      mv.value = [...currentVal];
    } else {
      for (let i = 0; i < currentVal.length; i++) mv.value[i] = currentVal[i];
    }
  } else if (mv.value !== currentVal) {
    mv.value = currentVal;
  }
  return mv;
}

export function getPersistentMV(ImGuiObj, key, initialVal) {
  let mv = _persistentMvCache.get(key);
  if (!mv) {
    const ctor = ImGuiObj?.MutableVariable || (typeof ImGui !== 'undefined' ? ImGui.MutableVariable : null);
    if (_persistentMvCache.size >= MAX_PERSISTENT_MV_CACHE) {
      const oldest = _persistentMvCache.keys().next().value;
      if (oldest !== undefined) _persistentMvCache.delete(oldest);
    }
    const seed = Array.isArray(initialVal) ? [...initialVal] : initialVal;
    mv = typeof ctor === 'function' ? new ctor(seed) : { value: seed };
    _persistentMvCache.set(key, mv);
  }
  return mv;
}

const FIREWALL_SYM = Symbol.for('jmrpoe2.imgui.formatFirewallInstalled');
const _firewallVisited = new WeakSet();

export function installFormatFirewall(ImGuiObj) {
  if (!ImGuiObj || typeof ImGuiObj !== 'object') return false;
  if (_firewallVisited.has(ImGuiObj) || ImGuiObj[FIREWALL_SYM]) return true;
  _firewallVisited.add(ImGuiObj);

  const textArgAt = [
    ['text', 0],
    ['textDisabled', 0],
    ['textWrapped', 0],
    ['bulletText', 0],
    ['setTooltip', 0],
    ['setItemTooltip', 0],
    ['logText', 0],
    ['textColored', 1],
    ['treeNode', 1],
  ];

  for (const [fnName, argIdx] of textArgAt) {
    const orig = ImGuiObj[fnName];
    if (typeof orig !== 'function') continue;
    try {
      if (argIdx === 0) {
        ImGuiObj[fnName] = function formatSafeArg0(a0) {
          const safe0 = typeof a0 === 'string' && a0.includes('%') ? escImGui(a0) : a0;
          if (arguments.length <= 1) return orig.call(this, safe0);
          const args = new Array(arguments.length);
          args[0] = safe0;
          for (let i = 1; i < arguments.length; i++) args[i] = arguments[i];
          return orig.apply(this, args);
        };
      } else {
        ImGuiObj[fnName] = function formatSafeArg1(a0, a1) {
          const safe1 = typeof a1 === 'string' && a1.includes('%') ? escImGui(a1) : a1;
          if (arguments.length <= 1) return orig.call(this, a0);
          if (arguments.length === 2) return orig.call(this, a0, safe1);
          const args = new Array(arguments.length);
          args[0] = a0;
          args[1] = safe1;
          for (let i = 2; i < arguments.length; i++) args[i] = arguments[i];
          return orig.apply(this, args);
        };
      }
    } catch (_) {}
  }

  if (typeof ImGuiObj.labelText === 'function') {
    const origLabel = ImGuiObj.labelText;
    try {
      ImGuiObj.labelText = function labelSafeWrapper(label, fmt) {
        const safeFmt = typeof fmt === 'string' && fmt.includes('%') ? escImGui(fmt) : fmt;
        if (arguments.length <= 2) return origLabel.call(this, label, safeFmt);
        const args = new Array(arguments.length);
        args[0] = label;
        args[1] = safeFmt;
        for (let i = 2; i < arguments.length; i++) args[i] = arguments[i];
        return origLabel.apply(this, args);
      };
    } catch (_) {}
  }

  try {
    Object.defineProperty(ImGuiObj, FIREWALL_SYM, {
      value: true,
      configurable: false,
      enumerable: false,
      writable: false,
    });
  } catch (_) {
    try {
      ImGuiObj[FIREWALL_SYM] = true;
    } catch (_e2) {}
  }
  return true;
}

const MAX_ANIM_ENTRIES = 2048;
const _animStore = new Map();

function _setAnimBounded(key, val) {
  if (!_animStore.has(key) && _animStore.size >= MAX_ANIM_ENTRIES) {
    const oldestKey = _animStore.keys().next().value;
    if (oldestKey !== undefined) _animStore.delete(oldestKey);
  }
  _animStore.set(key, val);
}

function getDeltaTime(ImGuiObj) {
  const raw = Number(ImGuiObj?.io?.deltaTime);
  if (!Number.isFinite(raw) || raw <= 0) return 0.016;
  return Math.max(0.0005, Math.min(0.1, raw));
}

export function animFloat(id, target, speed = 16, ImGuiObj = null) {
  const tgt = Number.isFinite(Number(target)) ? Number(target) : 0;
  const key = String(id ?? 'anim');
  if (!_animStore.has(key)) {
    _setAnimBounded(key, tgt);
    return tgt;
  }
  const cur = _animStore.get(key);
  const dt = getDeltaTime(ImGuiObj);
  const alpha = 1 - Math.exp(-Math.max(0.1, speed) * dt);
  const next = cur + (tgt - cur) * alpha;
  const settled = Math.abs(tgt - next) < 5e-4 ? tgt : next;
  _animStore.set(key, settled);
  return settled;
}

const animStep = animFloat;

const _pkCache = new Map();
function _pk(prefix, id) {
  let inner = _pkCache.get(prefix);
  if (inner === undefined) {
    inner = new Map();
    _pkCache.set(prefix, inner);
  }
  let k = inner.get(id);
  if (k === undefined) {
    if (inner.size >= 2048) inner.clear();
    k = prefix + String(id);
    inner.set(id, k);
  }
  return k;
}

const TONE_MAP = {
  ok: EMERALD,
  good: EMERALD,
  live: EMERALD,
  safe: EMERALD,
  emerald: EMERALD,
  warn: AMBER,
  warning: AMBER,
  paused: AMBER,
  amber: AMBER,
  err: CRIMSON,
  error: CRIMSON,
  crit: CRIMSON,
  danger: CRIMSON,
  crimson: CRIMSON,
  gold: GOLD,
  tier: GOLD,
  goldBright: GOLD_BRIGHT,
  info: CYAN,
  cyan: CYAN,
  teal: TEAL,
  chaos: VIOLET,
  violet: VIOLET,
  secondary: TEXT_SECONDARY,
  muted: TEXT_MUTED,
  textMuted: TEXT_MUTED,
  textDim: TEXT_MUTED,
};

function resolveToneColor(tone, fallback = CYAN) {
  if (typeof tone === 'number' && Number.isFinite(tone)) {
    const u = tone >>> 0;
    return [(u & 0xff) / 255, ((u >>> 8) & 0xff) / 255, ((u >>> 16) & 0xff) / 255, ((u >>> 24) & 0xff) / 255];
  }
  if (Array.isArray(tone) && tone.length >= 3) {
    return [Number(tone[0]) || 0, Number(tone[1]) || 0, Number(tone[2]) || 0, tone.length >= 4 ? Number(tone[3]) : 1.0];
  }
  if (typeof tone === 'string' && Object.prototype.hasOwnProperty.call(TONE_MAP, tone)) {
    return TONE_MAP[tone];
  }
  return fallback;
}

function stripImGuiId(s) {
  const str = String(s ?? '');
  const idx = str.indexOf('##');
  return idx >= 0 ? str.slice(0, idx) : str;
}

function getWindowDrawListSafe(ImGuiObj) {
  if (!ImGuiObj || typeof ImGuiObj.getWindowDrawList !== 'function') return null;
  try {
    return ImGuiObj.getWindowDrawList() || null;
  } catch (_) {
    return null;
  }
}

const _measureCache = new Map();
const MAX_MEASURE_CACHE = 2048;
let _measureCacheFont = -1;
let _measureCacheOwner = null;
let _measureCacheFn = null;

function measureText(ImGuiObj, text) {
  const raw = rawDrawText(text);
  if (ImGuiObj && typeof ImGuiObj.calcTextSize === 'function') {
    const font =
      typeof ImGuiObj.getFontSize === 'function'
        ? Number(ImGuiObj.getFontSize()) || 0
        : typeof ImGuiObj.getTextLineHeight === 'function'
          ? Number(ImGuiObj.getTextLineHeight()) || 0
          : 0;
    if (font !== _measureCacheFont || ImGuiObj !== _measureCacheOwner || ImGuiObj.calcTextSize !== _measureCacheFn) {
      _measureCache.clear();
      _measureCacheFont = font;
      _measureCacheOwner = ImGuiObj;
      _measureCacheFn = ImGuiObj.calcTextSize;
    }
    const cached = _measureCache.get(raw);
    if (cached !== undefined) return cached;
    const sz = ImGuiObj.calcTextSize(raw);
    if (sz && Number.isFinite(sz.x)) {
      if (_measureCache.size >= MAX_MEASURE_CACHE) _measureCache.clear();
      _measureCache.set(raw, sz);
      return sz;
    }
  }
  const lineH = typeof ImGuiObj?.getTextLineHeight === 'function' ? ImGuiObj.getTextLineHeight() : 14;
  return { x: raw.length * 7.0, y: lineH };
}

export function fitTextToWidth(ImGuiObj, text, maxPx) {
  const raw = rawDrawText(text);
  if (!raw || maxPx <= 8) return '';
  const full = measureText(ImGuiObj, raw);
  if (full.x <= maxPx) return raw;
  const avgChar = Math.max(4.5, full.x / Math.max(1, raw.length));
  let keep = Math.max(1, Math.floor((maxPx - 14) / avgChar));
  if (keep >= raw.length) keep = raw.length - 1;
  while (keep > 1 && measureText(ImGuiObj, `${raw.slice(0, keep)}..`).x > maxPx) {
    keep--;
  }
  return keep > 0 ? `${raw.slice(0, keep)}..` : '';
}

const _cardBoundsStack = [];
const _cardBoundsPool = [];
let _cardBoundsSuspended = 0;
function _pushCardBounds(innerLeft, innerRight, innerWidth) {
  const depth = _cardBoundsSuspended + _cardBoundsStack.length;
  let b = _cardBoundsPool[depth];
  if (b === undefined) {
    b = { innerLeft: 0, innerRight: 0, innerWidth: 0 };
    if (depth < 32) _cardBoundsPool[depth] = b;
  }
  b.innerLeft = innerLeft;
  b.innerRight = innerRight;
  b.innerWidth = innerWidth;
  _cardBoundsStack.push(b);
}

function _withSuspendedCardBounds(fn) {
  if (typeof fn !== 'function') return undefined;
  if (_cardBoundsStack.length === 0) return fn();
  const saved = _cardBoundsStack.splice(0, _cardBoundsStack.length);
  _cardBoundsSuspended += saved.length;
  try {
    return fn();
  } finally {
    _cardBoundsSuspended -= saved.length;
    for (let i = 0; i < saved.length; i++) _cardBoundsStack.push(saved[i]);
  }
}

const _NAT_COLLATOR =
  typeof Intl !== 'undefined' && typeof Intl.Collator === 'function'
    ? new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
    : null;

function _isDigitCode(c) {
  return c >= 48 && c <= 57;
}

function _lowerCode(c) {
  return c >= 65 && c <= 90 ? c + 32 : c;
}

export function naturalCompareFallback(a, b) {
  const sa = String(a);
  const sb = String(b);
  let i = 0;
  let j = 0;
  while (i < sa.length && j < sb.length) {
    const ca = sa.charCodeAt(i);
    const cb = sb.charCodeAt(j);
    if (_isDigitCode(ca) && _isDigitCode(cb)) {
      let si = i;
      let sj = j;
      while (si < sa.length && sa.charCodeAt(si) === 48) si++;
      while (sj < sb.length && sb.charCodeAt(sj) === 48) sj++;
      let ei = si;
      let ej = sj;
      while (ei < sa.length && _isDigitCode(sa.charCodeAt(ei))) ei++;
      while (ej < sb.length && _isDigitCode(sb.charCodeAt(ej))) ej++;
      const la = ei - si;
      const lb = ej - sj;
      if (la !== lb) return la < lb ? -1 : 1;
      for (let k = 0; k < la; k++) {
        const da = sa.charCodeAt(si + k);
        const db = sb.charCodeAt(sj + k);
        if (da !== db) return da < db ? -1 : 1;
      }
      if (si - i !== sj - j) return si - i < sj - j ? -1 : 1;
      i = ei;
      j = ej;
      continue;
    }
    const la = _lowerCode(ca);
    const lb = _lowerCode(cb);
    if (la !== lb) return la < lb ? -1 : 1;
    i++;
    j++;
  }
  const ra = sa.length - i;
  const rb = sb.length - j;
  return ra === rb ? 0 : ra < rb ? -1 : 1;
}

export function naturalCompare(a, b) {
  const sa = String(a ?? '');
  const sb = String(b ?? '');
  return _NAT_COLLATOR ? _NAT_COLLATOR.compare(sa, sb) : naturalCompareFallback(sa, sb);
}

export function getEffectiveAvailWidth(ImGuiObj, fallback = 240) {
  const availX =
    typeof ImGuiObj?.getContentRegionAvail === 'function'
      ? (ImGuiObj.getContentRegionAvail()?.x ?? fallback)
      : fallback;
  if (_cardBoundsStack.length > 0 && typeof ImGuiObj?.getCursorScreenPos === 'function') {
    const top = _cardBoundsStack[_cardBoundsStack.length - 1];
    const curX = ImGuiObj.getCursorScreenPos()?.x ?? top.innerLeft;
    const cardRem = Math.max(24, top.innerRight - curX);
    return Math.max(24, Math.min(availX > 0 ? availX : cardRem, cardRem));
  }
  return Math.max(24, availX > 0 ? availX : fallback);
}

function pushColorTuple(ImGuiObj, colId, tuple) {
  if (colId === undefined || !tuple) return false;
  ImGuiObj.pushStyleColor(colId, tuple);
  return true;
}

export function clampWindowToViewport(ImGuiObj, pos, size, margin = 8) {
  const px = Number(pos?.x) || 0;
  const py = Number(pos?.y) || 0;
  const sw = Math.max(0, Number(size?.x ?? size?.w) || 0);
  const sh = Math.max(0, Number(size?.y ?? size?.h) || 0);
  const vp = typeof ImGuiObj?.getMainViewport === 'function' ? ImGuiObj.getMainViewport() : null;
  const workPos = vp?.workPos || vp?.pos || { x: 0, y: 0 };
  const workSize = vp?.workSize || vp?.size || { x: 1920, y: 1080 };
  const wx = Number(workPos.x) || 0;
  const wy = Number(workPos.y) || 0;
  const ww = Math.max(320, Number(workSize.x) || 1920);
  const wh = Math.max(240, Number(workSize.y) || 1080);
  const m = Math.max(0, Number(margin) || 0);
  const minX = wx + m;
  const minY = wy + m;
  const maxX = Math.max(minX, wx + ww - sw - m);
  const maxY = Math.max(minY, wy + wh - sh - m);
  return {
    x: Math.round(Math.max(minX, Math.min(maxX, px))),
    y: Math.round(Math.max(minY, Math.min(maxY, py))),
  };
}

const _hudCornerOffsets = {
  top_left: 0,
  top_right: 0,
  bottom_left: 0,
  bottom_right: 0,
};
const _hudFrameSlots = new Map();
const _hudSlotPool = new Map();
let _hudArbitratorFrame = -1;
const _HUD_SLOT_PREFIX = Object.freeze({
  top_left: 'top_left:',
  top_right: 'top_right:',
  bottom_left: 'bottom_left:',
  bottom_right: 'bottom_right:',
});

function _normalizeHudCorner(corner) {
  switch (String(corner || 'top_left').toLowerCase()) {
    case 'tr':
    case 'top_right':
    case 'topright':
      return 'top_right';
    case 'bl':
    case 'bottom_left':
    case 'bottomleft':
      return 'bottom_left';
    case 'br':
    case 'bottom_right':
    case 'bottomright':
      return 'bottom_right';
    default:
      return 'top_left';
  }
}

function _resetHudArbitrator(frameNum) {
  _hudArbitratorFrame = frameNum;
  _hudCornerOffsets.top_left = 0;
  _hudCornerOffsets.top_right = 0;
  _hudCornerOffsets.bottom_left = 0;
  _hudCornerOffsets.bottom_right = 0;
  _hudFrameSlots.clear();
}

export function beginHudFrame(ImGuiObj) {
  const f = typeof ImGuiObj?.getFrameCount === 'function' ? ImGuiObj.getFrameCount() : _hudArbitratorFrame + 1;
  _resetHudArbitrator(typeof f === 'number' && Number.isFinite(f) ? f : _hudArbitratorFrame + 1);
}

export function reserveHudSlot(ImGuiObj, corner, id, width, height, opts = {}) {
  const f = typeof ImGuiObj?.getFrameCount === 'function' ? ImGuiObj.getFrameCount() : null;
  if (typeof f === 'number' && Number.isFinite(f) && f !== _hudArbitratorFrame) {
    _resetHudArbitrator(f);
  }

  const cKey = _normalizeHudCorner(corner);
  const slotKey = _pk(_HUD_SLOT_PREFIX[cKey], String(id || 'hud'));
  const existing = _hudFrameSlots.get(slotKey);
  if (existing) return existing;

  const o = _asOpts(opts);
  const margin = Number.isFinite(Number(o.margin)) ? Math.max(0, Number(o.margin)) : 14;
  const gap = Number.isFinite(Number(o.gap)) ? Math.max(0, Number(o.gap)) : 6;
  const w = Math.max(16, Number(width) || 160);
  const h = Math.max(14, Number(height) || 26);

  const vp = typeof ImGuiObj?.getMainViewport === 'function' ? ImGuiObj.getMainViewport() : null;
  const workPos = vp?.workPos || vp?.pos || _NULL_POS;
  const workSize = vp?.workSize || vp?.size || null;
  const wx = Number(workPos.x) || 0;
  const wy = Number(workPos.y) || 0;
  const ww = Math.max(320, Number(workSize?.x) || 1920);
  const wh = Math.max(240, Number(workSize?.y) || 1080);

  const used = _hudCornerOffsets[cKey] || 0;
  let rawX = wx + margin;
  let rawY = wy + margin + used;

  if (cKey === 'top_right') {
    rawX = wx + ww - w - margin;
    rawY = wy + margin + used;
  } else if (cKey === 'bottom_left') {
    rawX = wx + margin;
    rawY = wy + wh - margin - used - h;
  } else if (cKey === 'bottom_right') {
    rawX = wx + ww - w - margin;
    rawY = wy + wh - margin - used - h;
  }

  if (Number.isFinite(Number(o.offsetX))) rawX += Number(o.offsetX);
  if (Number.isFinite(Number(o.offsetY))) rawY += Number(o.offsetY);

  const minX = wx + 4;
  const minY = wy + 4;
  const maxX = Math.max(minX, wx + ww - w - 4);
  const maxY = Math.max(minY, wy + wh - h - 4);
  const clampedX = Math.round(Math.max(minX, Math.min(maxX, rawX)));
  const clampedY = Math.round(Math.max(minY, Math.min(maxY, rawY)));
  _hudCornerOffsets[cKey] = used + h + gap;

  let slot = _hudSlotPool.get(slotKey);
  if (!slot) {
    if (_hudSlotPool.size >= 64) _hudSlotPool.clear();
    slot = { x: 0, y: 0, width: 0, height: 0, corner: cKey, key: slotKey };
    _hudSlotPool.set(slotKey, slot);
  }
  slot.x = clampedX;
  slot.y = clampedY;
  slot.width = w;
  slot.height = h;
  slot.corner = cKey;
  _hudFrameSlots.set(slot.key, slot);
  return slot;
}

const _THEME_COLOR_ENTRIES = Object.freeze([
  ['Text', PALETTE.textPrimary],
  ['TextDisabled', PALETTE.textMuted],
  ['WindowBg', PALETTE.bgObsidian],
  ['ChildBg', PALETTE.bgPanel],
  ['PopupBg', PALETTE.bgElevated],
  ['Border', PALETTE.border],
  ['BorderShadow', _BORDER_SHADOW],
  ['FrameBg', PALETTE.bgWell],
  ['FrameBgHovered', PALETTE.bgElevated],
  ['FrameBgActive', _FRAME_BG_ACTIVE],
  ['TitleBg', _TITLE_BG],
  ['TitleBgActive', PALETTE.bgHeader],
  ['TitleBgCollapsed', _TITLE_BG_COLLAPSED],
  ['MenuBarBg', _MENU_BAR_BG],
  ['ScrollbarBg', _SCROLLBAR_BG],
  ['ScrollbarGrab', _SCROLLBAR_GRAB],
  ['ScrollbarGrabHovered', _SCROLLBAR_GRAB_HOVERED],
  ['ScrollbarGrabActive', _SCROLLBAR_GRAB_ACTIVE],
  ['CheckMark', PALETTE.gold],
  ['SliderGrab', PALETTE.goldDim],
  ['SliderGrabActive', PALETTE.gold],
  ['Button', PALETTE.bgElevated],
  ['ButtonHovered', _BUTTON_HOVERED],
  ['ButtonActive', PALETTE.goldDim],
  ['Header', _HEADER],
  ['HeaderHovered', _HEADER_HOVERED],
  ['HeaderActive', PALETTE.goldDim],
  ['Separator', PALETTE.border],
  ['SeparatorHovered', PALETTE.goldDim],
  ['SeparatorActive', PALETTE.gold],
  ['ResizeGrip', _RESIZE_GRIP],
  ['ResizeGripHovered', _RESIZE_GRIP_HOVERED],
  ['ResizeGripActive', _RESIZE_GRIP_ACTIVE],
  ['Tab', PALETTE.bgHeader],
  ['TabHovered', _TAB_HOVERED],
  ['TabActive', _TAB_ACTIVE],
  ['TabUnfocused', PALETTE.bgPanel],
  ['TabUnfocusedActive', PALETTE.bgHeader],
  ['PlotLines', PALETTE.cyan],
  ['PlotLinesHovered', _PLOT_LINES_HOVERED],
  ['PlotHistogram', PALETTE.gold],
  ['PlotHistogramHovered', _PLOT_HISTOGRAM_HOVERED],
  ['TableHeaderBg', PALETTE.bgHeader],
  ['TableBorderStrong', PALETTE.border],
  ['TableBorderLight', _TABLE_BORDER_LIGHT],
  ['TableRowBg', _TABLE_ROW_BG],
  ['TableRowBgAlt', _TABLE_ROW_BG_ALT],
  ['TextSelectedBg', _TEXT_SELECTED_BG],
  ['DragDropTarget', _DRAG_DROP_TARGET],
  ['NavHighlight', _NAV_HIGHLIGHT],
  ['ModalWindowDimBg', _MODAL_DIM_BG],
]);

const _THEME_STYLE_VAR_ENTRIES = Object.freeze([
  ['WindowPadding', _SV_WIN_PAD],
  ['WindowTitleAlign', _SV_WIN_TITLE_ALIGN],
  ['FramePadding', _SV_FRAME_PAD],
  ['ItemSpacing', _SV_ITEM_SP],
  ['ItemInnerSpacing', _SV_ITEM_INNER_SP],
  ['IndentSpacing', 14],
  ['CellPadding', _SV_CELL_PAD],
  ['WindowRounding', 7],
  ['ChildRounding', 6],
  ['FrameRounding', 4],
  ['PopupRounding', 6],
  ['ScrollbarSize', 10],
  ['ScrollbarRounding', 5],
  ['GrabMinSize', 10],
  ['GrabRounding', 4],
  ['TabRounding', 4],
  ['WindowBorderSize', 1],
  ['ChildBorderSize', 1],
  ['FrameBorderSize', 1],
]);

export function withTheme(ImGuiObj, fn) {
  if (!ImGuiObj || typeof fn !== 'function') return undefined;
  installFormatFirewall(ImGuiObj);
  if (isEmbeddedWindowMode()) {
    return fn();
  }

  const Col = ImGuiObj.Col || {};
  const StyleVar = ImGuiObj.StyleVar || {};

  let pushedColors = 0;
  let pushedVars = 0;

  try {
    if (typeof ImGuiObj.pushStyleColor === 'function') {
      for (let i = 0; i < _THEME_COLOR_ENTRIES.length; i++) {
        const entry = _THEME_COLOR_ENTRIES[i];
        if (pushColorTuple(ImGuiObj, Col[entry[0]], entry[1])) pushedColors++;
      }
    }

    if (typeof ImGuiObj.pushStyleVar === 'function') {
      for (let i = 0; i < _THEME_STYLE_VAR_ENTRIES.length; i++) {
        const entry = _THEME_STYLE_VAR_ENTRIES[i];
        const svId = StyleVar[entry[0]];
        if (svId !== undefined) {
          ImGuiObj.pushStyleVar(svId, entry[1]);
          pushedVars++;
        }
      }
    }

    return fn();
  } finally {
    if (pushedVars > 0 && typeof ImGuiObj.popStyleVar === 'function') {
      ImGuiObj.popStyleVar(pushedVars);
    }
    if (pushedColors > 0 && typeof ImGuiObj.popStyleColor === 'function') {
      ImGuiObj.popStyleColor(pushedColors);
    }
  }
}

export function drawMinimalStaticWindow(ImGuiObj, title, pos, size, lines, buttonLabel) {
  if (!ImGuiObj || typeof ImGuiObj.begin !== 'function') return false;
  const firstUse = ImGuiObj.Cond?.FirstUseEver ?? 4;
  if (pos && typeof ImGuiObj.setNextWindowPos === 'function') ImGuiObj.setNextWindowPos(pos, firstUse);
  if (size && typeof ImGuiObj.setNextWindowSize === 'function') ImGuiObj.setNextWindowSize(size, firstUse);
  let clicked = false;
  const visible = ImGuiObj.begin(title, null, 0);
  try {
    if (visible) {
      if (lines && typeof ImGuiObj.text === 'function') {
        for (let i = 0; i < lines.length; i++) ImGuiObj.text(lines[i]);
      }
      if (buttonLabel && typeof ImGuiObj.button === 'function') clicked = Boolean(ImGuiObj.button(buttonLabel));
    }
  } finally {
    ImGuiObj.end();
  }
  return clicked;
}

export function withWindow(ImGuiObj, title, pOpen, flags, fn) {
  if (typeof pOpen === 'function' && flags === undefined && fn === undefined) {
    fn = pOpen;
    pOpen = null;
    flags = 0;
  } else if (typeof flags === 'function' && fn === undefined) {
    fn = flags;
    flags = 0;
  }
  if (!ImGuiObj || typeof ImGuiObj.begin !== 'function') return false;
  const safeTitle = String(title ?? 'Window');
  if (isEmbeddedWindowMode()) {
    const hasId = typeof ImGuiObj.pushID === 'function' && typeof ImGuiObj.popID === 'function';
    if (hasId) ImGuiObj.pushID(`##embed_${safeTitle}`);
    try {
      if (typeof fn === 'function') fn();
      return true;
    } finally {
      if (hasId) ImGuiObj.popID();
    }
  }
  const visible = ImGuiObj.begin(safeTitle, pOpen ?? null, flags ?? 0);
  try {
    if (visible && typeof fn === 'function') {
      fn();
    }
    return !!visible;
  } finally {
    ImGuiObj.end();
  }
}

const _TRANSPARENT_BTN_COLS = Object.freeze(['Button', 'ButtonHovered', 'ButtonActive', 'Border', 'Text']);
const _TRANSPARENT_ZERO_RGBA = Object.freeze([0, 0, 0, 0]);
let _invBtnCompatMode = 'vec';
let _dummyCompatMode = 'vec';
let _childCompatMode = 'vec4';
let _tableCompatMode = 'vec4';
let _selectableCompatMode = 'vec_flags';
let _progressBarCompatMode = 'vec';

export function setStandaloneWindowHints(ImGuiObj, opts = {}) {
  if (!ImGuiObj || isEmbeddedWindowMode()) return false;
  const o = _asOpts(opts);
  const defaultCond = Number.isFinite(Number(o.cond)) ? Number(o.cond) : (ImGuiObj.Cond?.FirstUseEver ?? 4);
  let applied = false;
  if (o.size && typeof ImGuiObj.setNextWindowSize === 'function') {
    const sx = Number(o.size.x);
    const sy = Number(o.size.y);
    if (Number.isFinite(sx) && Number.isFinite(sy) && sx >= 0 && sy >= 0) {
      const sCond = Number.isFinite(Number(o.sizeCond)) ? Number(o.sizeCond) : defaultCond;
      ImGuiObj.setNextWindowSize({ x: sx, y: sy }, sCond);
      applied = true;
    }
  }
  if (o.pos && typeof ImGuiObj.setNextWindowPos === 'function') {
    const px = Number(o.pos.x);
    const py = Number(o.pos.y);
    if (Number.isFinite(px) && Number.isFinite(py)) {
      const pCond = Number.isFinite(Number(o.posCond)) ? Number(o.posCond) : defaultCond;
      ImGuiObj.setNextWindowPos({ x: px, y: py }, pCond);
      applied = true;
    }
  }
  if (typeof o.collapsed === 'boolean' && typeof ImGuiObj.setNextWindowCollapsed === 'function') {
    const cCond = Number.isFinite(Number(o.collapseCond)) ? Number(o.collapseCond) : defaultCond;
    ImGuiObj.setNextWindowCollapsed(o.collapsed, cCond);
    applied = true;
  }
  if (o.bgAlpha !== undefined && o.bgAlpha !== null && typeof ImGuiObj.setNextWindowBgAlpha === 'function') {
    const a = Number(o.bgAlpha);
    if (Number.isFinite(a)) {
      ImGuiObj.setNextWindowBgAlpha(Math.max(0, Math.min(1, a)));
      applied = true;
    }
  }
  return applied;
}

export function safeSelectable(ImGuiObj, label, selected = false, flags = 0, w = 0, h = 0) {
  if (!ImGuiObj || typeof ImGuiObj.selectable !== 'function') return false;
  const lbl = String(label ?? '');
  const rw = Number.isFinite(Number(w)) && Number(w) >= 0 ? Number(w) : 0;
  const rh = Number.isFinite(Number(h)) && Number(h) >= 0 ? Number(h) : 0;
  const fl = Number.isFinite(Number(flags)) ? Number(flags) : 0;
  if (fl === 0 && rw === 0 && rh === 0) {
    return !!ImGuiObj.selectable(lbl, selected);
  }
  if (_selectableCompatMode === 'simple') {
    return !!ImGuiObj.selectable(lbl, selected);
  }
  const order =
    _selectableCompatMode === 'vec_flags' ? ['vec_flags', 'flags_vec', 'simple'] : ['flags_vec', 'vec_flags', 'simple'];
  for (let i = 0; i < order.length; i++) {
    const mode = order[i];
    try {
      const res =
        mode === 'vec_flags'
          ? ImGuiObj.selectable(lbl, selected, { x: rw, y: rh }, fl)
          : mode === 'flags_vec'
            ? ImGuiObj.selectable(lbl, selected, fl, { x: rw, y: rh })
            : ImGuiObj.selectable(lbl, selected);
      _selectableCompatMode = mode;
      return !!res;
    } catch (_) {}
  }
  _selectableCompatMode = 'simple';
  return false;
}

function _callTransparentButton(ImGuiObj, label, rw, rh) {
  if (!ImGuiObj || typeof ImGuiObj.button !== 'function') return false;
  let pushed = 0;
  const Col = ImGuiObj.Col || {};
  if (typeof ImGuiObj.pushStyleColor === 'function') {
    for (let i = 0; i < _TRANSPARENT_BTN_COLS.length; i++) {
      const cid = Col[_TRANSPARENT_BTN_COLS[i]];
      if (cid !== undefined) {
        ImGuiObj.pushStyleColor(cid, _TRANSPARENT_ZERO_RGBA);
        pushed++;
      }
    }
  }
  try {
    return !!ImGuiObj.button(label, _tvSize(_btnSizeVec, rw, rh));
  } finally {
    if (pushed > 0 && typeof ImGuiObj.popStyleColor === 'function') {
      ImGuiObj.popStyleColor(pushed);
    }
  }
}

export function safeInvisibleButton(ImGuiObj, label, w, h) {
  if (!ImGuiObj) return false;
  const rw =
    typeof w === 'number' && w > 0 && w !== Infinity ? w : Number.isFinite(Number(w)) && Number(w) > 0 ? Number(w) : 1;
  const rh =
    typeof h === 'number' && h > 0 && h !== Infinity ? h : Number.isFinite(Number(h)) && Number(h) > 0 ? Number(h) : 1;
  if (_invBtnCompatMode === 'btn' || typeof ImGuiObj.invisibleButton !== 'function') {
    return _callTransparentButton(ImGuiObj, label, rw, rh);
  }
  if (_invBtnCompatMode === 'vec') {
    try {
      return !!ImGuiObj.invisibleButton(label, _tvSize(_btnSizeVec, rw, rh));
    } catch (_) {}
    try {
      const r = !!ImGuiObj.invisibleButton(label, [rw, rh]);
      _invBtnCompatMode = 'arr';
      return r;
    } catch (_) {}
    try {
      const r = !!ImGuiObj.invisibleButton(label, _tvSize(_btnSizeVec, rw, rh), 0);
      _invBtnCompatMode = 'vec3';
      return r;
    } catch (_) {
      _invBtnCompatMode = 'btn';
      return _callTransparentButton(ImGuiObj, label, rw, rh);
    }
  }
  if (_invBtnCompatMode === 'arr') {
    try {
      return !!ImGuiObj.invisibleButton(label, [rw, rh]);
    } catch (_) {
      _invBtnCompatMode = 'btn';
      return _callTransparentButton(ImGuiObj, label, rw, rh);
    }
  }
  try {
    return !!ImGuiObj.invisibleButton(label, _tvSize(_btnSizeVec, rw, rh), 0);
  } catch (_) {
    _invBtnCompatMode = 'btn';
    return _callTransparentButton(ImGuiObj, label, rw, rh);
  }
}

export function safeDummy(ImGuiObj, w, h) {
  if (!ImGuiObj || typeof ImGuiObj.dummy !== 'function') return;
  const rw = Number.isFinite(Number(w)) && Number(w) >= 0 ? Number(w) : 0;
  const rh = Number.isFinite(Number(h)) && Number(h) >= 0 ? Number(h) : 0;
  if (_dummyCompatMode === 'noop') return;
  if (_dummyCompatMode === 'vec') {
    try {
      ImGuiObj.dummy(_tvSize(_dummySizeVec, rw, rh));
      return;
    } catch (_e1) {
      try {
        ImGuiObj.dummy([rw, rh]);
        _dummyCompatMode = 'arr';
        return;
      } catch (_e2) {
        _dummyCompatMode = 'noop';
      }
    }
    return;
  }
  try {
    ImGuiObj.dummy([rw, rh]);
  } catch (_) {
    _dummyCompatMode = 'noop';
  }
}

export function withChild(ImGuiObj, id, width = 0, height = 0, childFlags = 0, windowFlags = 0, fn) {
  if (typeof width === 'function') {
    fn = width;
    width = 0;
    height = 0;
    childFlags = 0;
    windowFlags = 0;
  } else if (typeof height === 'function') {
    fn = height;
    height = 0;
    childFlags = 0;
    windowFlags = 0;
  } else if (typeof childFlags === 'function') {
    fn = childFlags;
    childFlags = 0;
    windowFlags = 0;
  } else if (typeof windowFlags === 'function') {
    fn = windowFlags;
    windowFlags = 0;
  }
  if (!ImGuiObj || typeof ImGuiObj.beginChild !== 'function') return false;
  let effW = Number.isFinite(Number(width)) ? Number(width) : 0;
  if (_cardBoundsStack.length > 0 && effW <= 0) {
    const cardAvail = getEffectiveAvailWidth(ImGuiObj, 240);
    effW = effW < -1 ? Math.max(40, cardAvail + effW) : cardAvail;
  }
  const autoResizeY = ImGuiObj.ChildFlags?.AutoResizeY ?? 32;
  let effH = Number.isFinite(Number(height)) ? Number(height) : 0;
  if (isEmbeddedWindowMode() && effH <= 0 && !(autoResizeY && (Number(childFlags) & autoResizeY) !== 0)) {
    effH = 260;
  }
  const cid = String(id);
  const cFlags = Number.isFinite(Number(childFlags)) ? Number(childFlags) : 0;
  const wFlags = Number.isFinite(Number(windowFlags)) ? Number(windowFlags) : 0;

  if (_childCompatMode === 'inline') {
    if (typeof fn === 'function') fn();
    return true;
  }

  let visible = false;
  let opened = false;
  const modes =
    _childCompatMode === 'vec4' ? ['vec4', 'vec3', 'vec2', 'arr4'] : [_childCompatMode, 'vec3', 'vec2', 'arr4'];
  for (let i = 0; i < modes.length; i++) {
    const m = modes[i];
    const callArgs =
      m === 'vec4'
        ? [cid, { x: effW, y: effH }, cFlags, wFlags]
        : m === 'vec3'
          ? [cid, { x: effW, y: effH }, cFlags]
          : m === 'vec2'
            ? [cid, { x: effW, y: effH }]
            : [cid, [effW, effH], cFlags, wFlags];
    try {
      visible = ImGuiObj.beginChild(...callArgs);
      _childCompatMode = m;
      opened = true;
      break;
    } catch (_) {}
  }
  if (!opened) {
    _childCompatMode = 'inline';
    if (typeof fn === 'function') fn();
    return true;
  }
  try {
    if (visible && typeof fn === 'function') {
      _withSuspendedCardBounds(fn);
    }
    return !!visible;
  } finally {
    ImGuiObj.endChild();
  }
}

const _accordionStates = new Map();
const MAX_ACCORDION_STATES = 512;
const _embeddedTabBarStack = [];

export function withTabBar(ImGuiObj, id, flags = 0, fn) {
  if (typeof flags === 'function' && fn === undefined) {
    fn = flags;
    flags = 0;
  }
  if (!ImGuiObj) return false;
  if (isEmbeddedWindowMode()) {
    const safeId = String(id ?? 'tabbar');
    _embeddedTabBarStack.push({ id: safeId, index: 0 });
    const hasId = typeof ImGuiObj.pushID === 'function' && typeof ImGuiObj.popID === 'function';
    if (hasId) ImGuiObj.pushID(`##tb_emb_${safeId}`);
    try {
      if (typeof fn === 'function') fn();
      return true;
    } finally {
      if (hasId) ImGuiObj.popID();
      _embeddedTabBarStack.pop();
    }
  }
  if (typeof ImGuiObj.beginTabBar !== 'function') return false;
  const open = ImGuiObj.beginTabBar(String(id), flags);
  if (!open) return false;
  try {
    if (typeof fn === 'function') fn();
    return true;
  } finally {
    ImGuiObj.endTabBar();
  }
}

export function withTabItem(ImGuiObj, label, pOpen = null, flags = 0, fn) {
  if (typeof pOpen === 'function' && fn === undefined) {
    fn = pOpen;
    pOpen = null;
    flags = 0;
  } else if (typeof flags === 'function' && fn === undefined) {
    fn = flags;
    flags = 0;
  }
  if (!ImGuiObj) return false;
  if (isEmbeddedWindowMode() && _embeddedTabBarStack.length > 0) {
    if (pOpen && typeof pOpen === 'object' && pOpen.value === false) return false;
    const ctx = _embeddedTabBarStack[_embeddedTabBarStack.length - 1];
    const idx = ctx.index++;
    const accId = `tb_emb_${ctx.id}_${idx}`;
    const setSelFlag = ImGuiObj.TabItemFlags?.SetSelected ?? 2;
    if (setSelFlag !== 0 && (Number(flags) & setSelFlag) !== 0) {
      if (!_accordionStates.has(accId) && _accordionStates.size >= MAX_ACCORDION_STATES) {
        const oldest = _accordionStates.keys().next().value;
        if (oldest !== undefined) _accordionStates.delete(oldest);
      }
      _accordionStates.set(accId, true);
    }
    let rendered = false;
    withAccordion(
      ImGuiObj,
      accId,
      String(label ?? `Section ${idx + 1}`),
      { defaultOpen: idx === 0, tone: 'gold', height: 24 },
      () => {
        const hasId = typeof ImGuiObj.pushID === 'function' && typeof ImGuiObj.popID === 'function';
        if (hasId) ImGuiObj.pushID(accId);
        try {
          if (typeof fn === 'function') fn();
          rendered = true;
        } finally {
          if (hasId) ImGuiObj.popID();
        }
      }
    );
    return rendered;
  }
  if (typeof ImGuiObj.beginTabItem !== 'function') return false;
  const open = ImGuiObj.beginTabItem(String(label), pOpen, flags);
  if (!open) return false;
  try {
    if (typeof fn === 'function') fn();
    return true;
  } finally {
    ImGuiObj.endTabItem();
  }
}

export function withTable(ImGuiObj, id, cols, flags = 0, outerW = 0, outerH = 0, fnOrInnerW, maybeFn) {
  let fn = fnOrInnerW;
  let innerW = 0;
  if (typeof flags === 'function' && fnOrInnerW === undefined) {
    fn = flags;
    flags = 0;
    outerW = 0;
    outerH = 0;
  } else if (typeof outerW === 'function' && fnOrInnerW === undefined) {
    fn = outerW;
    outerW = 0;
    outerH = 0;
  } else if (typeof outerH === 'function' && fnOrInnerW === undefined) {
    fn = outerH;
    outerH = 0;
  } else if (typeof fnOrInnerW === 'number' && typeof maybeFn === 'function') {
    innerW = Number.isFinite(fnOrInnerW) && fnOrInnerW > 0 ? fnOrInnerW : 0;
    fn = maybeFn;
  }
  if (!ImGuiObj || typeof ImGuiObj.beginTable !== 'function') return false;
  if (!Number.isInteger(cols) || cols < 1 || cols > 512) return false;
  let effW = Number.isFinite(Number(outerW)) ? Number(outerW) : 0;
  const effH = Number.isFinite(Number(outerH)) ? Number(outerH) : 0;
  if (_cardBoundsStack.length > 0 && effW <= 0) {
    const cardAvail = getEffectiveAvailWidth(ImGuiObj, 240);
    effW = effW < -1 ? Math.max(40, cardAvail + effW) : cardAvail;
  }
  let open = false;
  const tblModes = _tableCompatMode === 'vec4' ? ['vec4', '3arg'] : ['3arg'];
  for (let i = 0; i < tblModes.length; i++) {
    const tm = tblModes[i];
    const tArgs =
      tm === 'vec4'
        ? innerW > 0
          ? [String(id), cols, flags, { x: effW, y: effH }, innerW]
          : [String(id), cols, flags, { x: effW, y: effH }]
        : [String(id), cols, flags];
    try {
      open = ImGuiObj.beginTable(...tArgs);
      _tableCompatMode = tm;
      break;
    } catch (_) {}
  }
  if (!open) return false;
  try {
    if (typeof fn === 'function') _withSuspendedCardBounds(fn);
    return true;
  } finally {
    ImGuiObj.endTable();
  }
}

export function withCombo(ImGuiObj, label, preview, flags = 0, fn) {
  if (typeof flags === 'function' && fn === undefined) {
    fn = flags;
    flags = 0;
  }
  if (!ImGuiObj || typeof ImGuiObj.beginCombo !== 'function') return false;
  const open = ImGuiObj.beginCombo(String(label), rawDrawText(preview ?? ''), flags);
  if (!open) return false;
  try {
    if (typeof fn === 'function') _withSuspendedCardBounds(fn);
    return true;
  } finally {
    ImGuiObj.endCombo();
  }
}

export function withDisabled(ImGuiObj, disabled, fn) {
  if (!ImGuiObj || typeof fn !== 'function') return undefined;
  const shouldDisable = !!disabled && typeof ImGuiObj.beginDisabled === 'function';
  if (shouldDisable) {
    ImGuiObj.beginDisabled(true);
  }
  try {
    return fn();
  } finally {
    if (shouldDisable && typeof ImGuiObj.endDisabled === 'function') {
      ImGuiObj.endDisabled();
    }
  }
}

export function gradientDivider(ImGuiObj, opts = {}) {
  if (!ImGuiObj) return;
  const o = _asOpts(opts);
  const thickness = Number(o.thickness) > 0 ? Number(o.thickness) : 1.5;
  const spacingY = Number(o.spacingY) >= 0 ? Number(o.spacingY) : 5;
  const colTuple = resolveToneColor(o.tone || 'gold', PALETTE.gold);

  const dl = getWindowDrawListSafe(ImGuiObj);
  if (
    dl &&
    typeof dl.addRectFilledMultiColor === 'function' &&
    typeof ImGuiObj.getCursorScreenPos === 'function' &&
    typeof ImGuiObj.dummy === 'function'
  ) {
    const pos = _cursorPos(ImGuiObj);
    const w = Math.max(16, Number(o.width) > 0 ? Number(o.width) : getEffectiveAvailWidth(ImGuiObj, 200));
    const y0 = (pos?.y ?? 0) + Math.floor(spacingY * 0.4);
    const y1 = y0 + thickness;
    const x0 = pos?.x ?? 0;
    const x1 = x0 + w;

    const cBright = withAlphaRgba(colTuple, 0.88);
    const cDim = withAlphaRgba(colTuple, 0.32);
    const cZero = colorToU32(colTuple[0], colTuple[1], colTuple[2], 0);

    if (o.centerGlow) {
      const xm = x0 + w * 0.5;
      dl.addRectFilledMultiColor(_tv(0, x0, y0), _tv(1, xm, y1), cZero, cBright, cBright, cZero);
      dl.addRectFilledMultiColor(_tv(0, xm, y0), _tv(1, x1, y1), cBright, cZero, cZero, cBright);
    } else {
      dl.addRectFilledMultiColor(_tv(0, x0, y0), _tv(1, x0 + w * 0.65, y1), cBright, cDim, cDim, cBright);
      dl.addRectFilledMultiColor(_tv(0, x0 + w * 0.65, y0), _tv(1, x1, y1), cDim, cZero, cZero, cDim);
    }
    safeDummy(ImGuiObj, w, thickness + spacingY);
    return;
  }

  if (typeof ImGuiObj.separator === 'function') {
    ImGuiObj.separator();
  }
}

export function gradientHeaderBar(ImGuiObj, title, opts = {}) {
  if (!ImGuiObj) return;
  const o = _asOpts(opts);
  const rawTitle = rawDrawText(stripImGuiId(title ?? ''));
  const colTuple = resolveToneColor(o.tone || 'gold', PALETTE.gold);
  const lineH = typeof ImGuiObj.getTextLineHeight === 'function' ? ImGuiObj.getTextLineHeight() : 14;
  const h = Number(o.height) > 0 ? Number(o.height) : isEmbeddedWindowMode() ? Math.max(22, lineH + 6) : 30;

  const dl = getWindowDrawListSafe(ImGuiObj);
  if (
    dl &&
    typeof dl.addRectFilled === 'function' &&
    typeof dl.addRectFilledMultiColor === 'function' &&
    typeof dl.addText === 'function' &&
    typeof ImGuiObj.getCursorScreenPos === 'function' &&
    typeof ImGuiObj.dummy === 'function'
  ) {
    const pos = ImGuiObj.getCursorScreenPos() ?? _NULL_POS;
    const w = Math.max(80, Number(o.width) > 0 ? Number(o.width) : getEffectiveAvailWidth(ImGuiObj, 260));
    const x0 = pos.x;
    const y0 = pos.y;
    const x1 = x0 + w;
    const y1 = y0 + h;

    dl.addRectFilled(_tv(0, x0, y0), _tv(1, x1, y1), colorToU32(PALETTE.bgHeader), 6);
    const clipped = typeof dl.pushClipRect === 'function' && typeof dl.popClipRect === 'function';
    if (clipped) dl.pushClipRect(_tv(0, x0, y0), _tv(1, x1, y1), true);
    try {
      const sheenL = withAlphaRgba(colTuple, 0.16);
      const sheenR = colorToU32(colTuple[0], colTuple[1], colTuple[2], 0.0);
      dl.addRectFilledMultiColor(_tv(0, x0, y0), _tv(1, x1, y1), sheenL, sheenR, sheenR, sheenL);
    } finally {
      if (clipped) dl.popClipRect();
    }
    if (typeof dl.addRect === 'function') {
      dl.addRect(_tv(0, x0, y0), _tv(1, x1, y1), colorToU32(PALETTE.border), 6);
    }
    dl.addRectFilled(_tv(0, x0, y0 + 3), _tv(1, x0 + 3, y1 - 3), withAlphaRgba(colTuple, 0.95), 2);

    const ty = y0 + Math.max(2, (h - lineH) * 0.5);

    let rightLimit = x1 - 10;
    const rightLabel = rawDrawText(o.badge || o.subtitle || '');
    if (rightLabel) {
      if (o.badge) {
        const badgeTuple = resolveToneColor(o.badgeTone || o.tone || 'gold', PALETTE.gold);
        const maxBadgeTxtW = Math.max(24, w * 0.45 - 14);
        const fitBadge = fitTextToWidth(ImGuiObj, rightLabel, maxBadgeTxtW);
        const bSz = measureText(ImGuiObj, fitBadge);
        const bw = bSz.x + 14;
        const bh = lineH + 4;
        const bx0 = x1 - bw - 8;
        const by0 = y0 + (h - bh) * 0.5;
        dl.addRectFilled(_tv(0, bx0, by0), _tv(1, bx0 + bw, by0 + bh), withAlphaRgba(badgeTuple, 0.18), bh * 0.5);
        if (typeof dl.addRect === 'function') {
          dl.addRect(_tv(0, bx0, by0), _tv(1, bx0 + bw, by0 + bh), withAlphaRgba(badgeTuple, 0.62), bh * 0.5, 0, 1);
        }
        dl.addText(fitBadge, _tv(0, bx0 + 7, by0 + 2), withAlphaRgba(badgeTuple, 1.0));
        rightLimit = bx0 - 8;
      } else {
        const fitSub = fitTextToWidth(ImGuiObj, rightLabel, Math.max(40, w * 0.45));
        const fSz = measureText(ImGuiObj, fitSub);
        dl.addText(fitSub, _tv(0, x1 - fSz.x - 10, ty), colorToU32(PALETTE.textMuted));
        rightLimit = x1 - fSz.x - 18;
      }
    }

    const fitTitle = fitTextToWidth(ImGuiObj, rawTitle, Math.max(30, rightLimit - (x0 + 11)));
    if (fitTitle) {
      dl.addText(fitTitle, _tv(0, x0 + 11, ty), withAlphaRgba(colTuple, 1.0));
    }

    safeDummy(ImGuiObj, w, h + 3);
    return;
  }

  sectionHeader(ImGuiObj, rawTitle);
}

export function sectionHeader(ImGuiObj, title) {
  if (!ImGuiObj) return;
  const rawTitle = rawDrawText(title ?? '');
  const safeTitle = escImGui(title ?? '');
  if (typeof ImGuiObj.pushStyleColor === 'function' && ImGuiObj.Col?.Text !== undefined) {
    ImGuiObj.pushStyleColor(ImGuiObj.Col.Text, PALETTE.gold);
    try {
      if (typeof ImGuiObj.separatorText === 'function') {
        ImGuiObj.separatorText(rawTitle);
      } else if (typeof ImGuiObj.text === 'function') {
        ImGuiObj.text(safeTitle);
        gradientDivider(ImGuiObj, { thickness: 1.5, spacingY: 4 });
      }
    } finally {
      ImGuiObj.popStyleColor(1);
    }
  } else if (typeof ImGuiObj.separatorText === 'function') {
    ImGuiObj.separatorText(rawTitle);
  } else if (typeof ImGuiObj.text === 'function') {
    ImGuiObj.text(safeTitle);
    gradientDivider(ImGuiObj, { thickness: 1.5, spacingY: 4 });
  }
}

const MAX_CARD_HEIGHT_CACHE = 512;
const _cardHeightCache = new Map();

export function isChannelSplitActive() {
  return false;
}

export function safeChannelsSplit() {
  return false;
}

export function safeChannelsSetCurrent() {}

export function safeChannelsMerge() {}

function paintCardFill(dl, x0, y0, x1, y1, rounding, shadow, nested) {
  if (!dl || typeof dl.addRectFilled !== 'function') return;
  if (shadow !== false) {
    dl.addRectFilled(_tv(0, x0 + 2, y0 + 2), _tv(1, x1 + 2, y1 + 2), colorToU32(0, 0, 0, 0.34), rounding);
  }
  const bgTuple = nested ? PALETTE.bgElevated : PALETTE.bgPanel;
  dl.addRectFilled(_tv(0, x0, y0), _tv(1, x1, y1), colorToU32(bgTuple), rounding);
}

function paintCardFrame(dl, x0, y0, x1, y1, rounding, railMode, toneRgba) {
  if (!dl) return;
  if (typeof dl.addRectFilledMultiColor === 'function') {
    const lipEnd = Math.min(x1 - 4, x0 + 200);
    if (lipEnd > x0 + 8) {
      dl.addRectFilledMultiColor(
        _tv(0, x0 + 4, y0 + 1),
        _tv(1, lipEnd, y0 + 2.5),
        withAlphaRgba(toneRgba, 0.55),
        colorToU32(toneRgba[0], toneRgba[1], toneRgba[2], 0),
        colorToU32(toneRgba[0], toneRgba[1], toneRgba[2], 0),
        withAlphaRgba(toneRgba, 0.55)
      );
    }
  }

  if (typeof dl.addRect === 'function') {
    dl.addRect(_tv(0, x0, y0), _tv(1, x1, y1), colorToU32(PALETTE.border), rounding);
  }

  if (typeof dl.addRectFilled === 'function') {
    if (railMode === 'top') {
      dl.addRectFilled(_tv(0, x0 + 2, y0), _tv(1, x1 - 2, y0 + 2.5), withAlphaRgba(toneRgba, 0.92), 1);
    } else if (railMode === 'left') {
      dl.addRectFilled(_tv(0, x0, y0 + 3), _tv(1, x0 + 3, y1 - 3), withAlphaRgba(toneRgba, 0.92), 1.5);
    }
  }
}

const _cardDivOpts = { tone: 'gold', thickness: 1, spacingY: 4 };
function _paintCardHeader(ImGuiObj, dl, innerW, opts, toneRgba) {
  if (!opts.title) return;
  if (!opts.badge && !opts.subtitle && typeof opts.headerRight !== 'function') {
    sectionHeader(ImGuiObj, opts.title);
    return;
  }
  const hPos = ImGuiObj.getCursorScreenPos() ?? _NULL_POS;
  const lineH = typeof ImGuiObj.getTextLineHeight === 'function' ? ImGuiObj.getTextLineHeight() : 14;
  const hdrH = lineH + 4;
  let rightLimit = hPos.x + innerW;
  if (opts.badge && typeof dl.addText === 'function') {
    const bRaw = fitTextToWidth(ImGuiObj, rawDrawText(opts.badge), Math.max(24, innerW * 0.45 - 12));
    const bSz = measureText(ImGuiObj, bRaw);
    const bCol = resolveToneColor(opts.badgeTone || opts.tone || 'gold', PALETTE.gold);
    const bw = bSz.x + 12;
    const bh = lineH + 2;
    const bx = hPos.x + innerW - bw;
    const by = hPos.y + 1;
    dl.addRectFilled(_tv(0, bx, by), _tv(1, bx + bw, by + bh), withAlphaRgba(bCol, 0.16), bh * 0.5);
    if (typeof dl.addRect === 'function') {
      dl.addRect(_tv(0, bx, by), _tv(1, bx + bw, by + bh), withAlphaRgba(bCol, 0.58), bh * 0.5, 0, 1);
    }
    dl.addText(bRaw, _tv(0, bx + 6, by + 1), withAlphaRgba(bCol, 1.0));
    rightLimit = bx - 8;
  } else if (opts.subtitle && typeof dl.addText === 'function') {
    const sFit = fitTextToWidth(ImGuiObj, opts.subtitle, Math.max(40, innerW * 0.45));
    const sSz = measureText(ImGuiObj, sFit);
    dl.addText(sFit, _tv(0, hPos.x + innerW - sSz.x, hPos.y + 2), colorToU32(PALETTE.textMuted));
    rightLimit = hPos.x + innerW - sSz.x - 10;
  }
  if (typeof dl.addText === 'function') {
    const tFit = fitTextToWidth(ImGuiObj, opts.title, Math.max(36, rightLimit - hPos.x));
    dl.addText(tFit, _tv(0, hPos.x, hPos.y + 2), withAlphaRgba(toneRgba, 1.0));
  }
  safeDummy(ImGuiObj, innerW, hdrH);
  if (typeof opts.headerRight === 'function') {
    opts.headerRight(innerW);
  }
  _cardDivOpts.tone = opts.tone || 'gold';
  gradientDivider(ImGuiObj, _cardDivOpts);
}

export function withCard(ImGuiObj, id, optsOrFn, maybeFn) {
  let opts = {};
  let fn = maybeFn;
  if (typeof optsOrFn === 'function') {
    fn = optsOrFn;
  } else if (optsOrFn && typeof optsOrFn === 'object') {
    opts = optsOrFn;
  }
  if (!ImGuiObj || typeof fn !== 'function') return;

  const toneRgba = resolveToneColor(opts.tone || 'gold', PALETTE.gold);
  const padX = Number(opts.paddingX) >= 0 ? Number(opts.paddingX) : 11;
  const padY = Number(opts.paddingY) >= 0 ? Number(opts.paddingY) : 8;
  const rounding = Number(opts.rounding) >= 0 ? Number(opts.rounding) : 6;
  const railMode = opts.rail || 'left';
  const cardKey = String(id ?? 'card');

  const dl = getWindowDrawListSafe(ImGuiObj);
  const hasDrawPrimitives =
    dl &&
    typeof dl.addRectFilled === 'function' &&
    typeof ImGuiObj.getCursorScreenPos === 'function' &&
    typeof ImGuiObj.setCursorScreenPos === 'function' &&
    typeof ImGuiObj.getItemRectMax === 'function' &&
    typeof ImGuiObj.beginGroup === 'function' &&
    typeof ImGuiObj.endGroup === 'function' &&
    typeof ImGuiObj.dummy === 'function';

  if (!hasDrawPrimitives) {
    const autoY = ImGuiObj.ChildFlags?.AutoResizeY ?? 32;
    const borderFlag = ImGuiObj.ChildFlags?.Border ?? 1;
    const h = Number(opts.minHeight) > 0 ? Number(opts.minHeight) : autoY ? 0 : 120;
    const w = Number(opts.width) > 0 ? Number(opts.width) : 0;
    withChild(ImGuiObj, `##card_${cardKey}`, w, h, borderFlag | autoY, 0, () => {
      if (opts.title) sectionHeader(ImGuiObj, opts.title);
      fn();
    });
    return;
  }

  const startPos = _cursorPos(ImGuiObj);
  const cardW = Math.max(48, Number(opts.width) > 0 ? Number(opts.width) : getEffectiveAvailWidth(ImGuiObj, 240));
  const x0 = startPos.x;
  const y0 = startPos.y;
  const x1 = x0 + cardW;
  const innerW = Math.max(24, cardW - padX * 2);
  const isNested = _cardBoundsStack.length > 0 || !!opts.nested;

  const cachedH = _cardHeightCache.get(cardKey);
  const estH = cachedH || Math.max(54, Number(opts.minHeight) || 54);
  paintCardFill(dl, x0, y0, x1, y0 + estH, rounding, opts.shadow, isNested);

  const hasPushWidth = typeof ImGuiObj.pushItemWidth === 'function' && typeof ImGuiObj.popItemWidth === 'function';
  let pushedClip = false;
  let pushedWidth = false;
  let pushedBounds = false;

  try {
    _pushCardBounds(x0 + padX, x1 - padX, innerW);
    pushedBounds = true;
    _setCursor(ImGuiObj, x0 + padX, y0 + padY);
    if (hasPushWidth) {
      ImGuiObj.pushItemWidth(Math.max(36, Math.round(innerW * 0.62)));
      pushedWidth = true;
    }

    if (opts.clip === true && typeof dl.pushClipRect === 'function' && typeof dl.popClipRect === 'function') {
      dl.pushClipRect(_tv(0, x0 + 2, y0 + 2), _tv(1, x1 - 2, y0 + 16384), true);
      pushedClip = true;
    }

    ImGuiObj.beginGroup();
    try {
      _paintCardHeader(ImGuiObj, dl, innerW, opts, toneRgba);
      fn();
    } finally {
      ImGuiObj.endGroup();
    }

    if (pushedClip) {
      dl.popClipRect();
      pushedClip = false;
    }

    const itemMax = ImGuiObj.getItemRectMax();
    const bodyBottom = Math.max(itemMax?.y ?? y0 + padY, y0 + padY + 12);
    const minH = Number(opts.minHeight) > 0 ? Number(opts.minHeight) : 0;
    const y1 = Math.max(bodyBottom + padY, y0 + minH);
    const totalH = Math.max(20, y1 - y0);
    if (!_cardHeightCache.has(cardKey) && _cardHeightCache.size >= MAX_CARD_HEIGHT_CACHE) {
      const oldestKey = _cardHeightCache.keys().next().value;
      if (oldestKey !== undefined) _cardHeightCache.delete(oldestKey);
    }
    _cardHeightCache.set(cardKey, totalH);

    paintCardFrame(dl, x0, y0, x1, y1, rounding, railMode, toneRgba);

    _setCursor(ImGuiObj, x0, y0);
    safeDummy(ImGuiObj, cardW, totalH + 2);
  } finally {
    if (pushedClip) {
      try {
        dl.popClipRect();
      } catch (_) {}
    }
    if (pushedWidth) {
      try {
        ImGuiObj.popItemWidth();
      } catch (_) {}
    }
    if (pushedBounds) _cardBoundsStack.pop();
  }
}

export function infoCard(ImGuiObj, title, rows = [], opts = {}) {
  if (!ImGuiObj) return;
  const o = _asOpts(opts);
  withCard(ImGuiObj, o.id || `info_${String(title || 'card')}`, { ...o, title }, () => {
    if (!Array.isArray(rows) || rows.length === 0) {
      if (typeof ImGuiObj.textDisabled === 'function') ImGuiObj.textDisabled('No telemetry');
      return;
    }
    const dl = getWindowDrawListSafe(ImGuiObj);
    const canRow =
      dl &&
      typeof dl.addText === 'function' &&
      typeof ImGuiObj.getCursorScreenPos === 'function' &&
      typeof ImGuiObj.dummy === 'function';

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const k = Array.isArray(r) ? r[0] : (r?.label ?? r?.key ?? '');
      const v = Array.isArray(r) ? r[1] : (r?.value ?? '');
      const t = Array.isArray(r) ? r[2] : r?.tone;
      const kRaw = rawDrawText(k ?? '');
      const vRaw = rawDrawText(v ?? '-');

      if (canRow) {
        const pos = _cursorPos(ImGuiObj);
        const w = Math.max(80, getEffectiveAvailWidth(ImGuiObj, 180));
        const lineH = typeof ImGuiObj.getTextLineHeight === 'function' ? ImGuiObj.getTextLineHeight() : 14;
        const valCol = t ? colorToU32(resolveToneColor(t, PALETTE.textPrimary)) : colorToU32(PALETTE.textPrimary);

        if (!kRaw) {
          const fitVal = fitTextToWidth(ImGuiObj, vRaw, w);
          dl.addText(fitVal, _tv(0, pos.x, pos.y), valCol);
        } else {
          const maxValW = Math.max(42, Math.round(w * 0.58));
          const fitVal = fitTextToWidth(ImGuiObj, vRaw, maxValW);
          const valSz = measureText(ImGuiObj, fitVal);
          const valX = pos.x + Math.max(36, w - valSz.x);
          const maxKeyW = Math.max(28, valX - pos.x - 10);
          const fitKey = fitTextToWidth(ImGuiObj, kRaw, maxKeyW);

          dl.addText(fitKey, _tv(0, pos.x, pos.y), colorToU32(PALETTE.textMuted));
          dl.addText(fitVal, _tv(0, valX, pos.y), valCol);
        }
        safeDummy(ImGuiObj, w, lineH + 3);
      } else if (typeof ImGuiObj.text === 'function') {
        ImGuiObj.text(`${escImGui(kRaw)}: ${escImGui(vRaw)}`);
      }
    }
  });
}

export function kpiCard(ImGuiObj, label, value, sub = '', tone = 'gold', opts = {}) {
  if (!ImGuiObj) return;
  const o = _asOpts(opts);
  const valCol = resolveToneColor(tone, PALETTE.gold);
  const safeLabel = escImGui(label ?? '');
  const safeValue = escImGui(value ?? '-');
  const safeSub = escImGui(sub ?? '');

  const kpiKey = o.id
    ? String(o.id)
    : `kpi_${String(label ?? 'card')}_${sub ? 'sub' : 'plain'}_${Math.round(Number(o.width) || 0)}`;
  const dl = getWindowDrawListSafe(ImGuiObj);
  if (dl && typeof dl.addRectFilled === 'function') {
    withCard(ImGuiObj, kpiKey, { ...o, tone, rail: 'left', paddingX: 10, paddingY: 7 }, () => {
      if (typeof ImGuiObj.textDisabled === 'function') {
        ImGuiObj.textDisabled(safeLabel);
      }
      if (typeof ImGuiObj.textColored === 'function') {
        ImGuiObj.textColored(valCol, safeValue);
      } else if (typeof ImGuiObj.text === 'function') {
        ImGuiObj.text(safeValue);
      }
      if (sub && typeof ImGuiObj.textDisabled === 'function') {
        ImGuiObj.textDisabled(safeSub);
      }
    });
    return;
  }

  const childFlags = ImGuiObj.ChildFlags?.Border ?? 1;
  const cardId = `##${kpiKey}`;
  withChild(ImGuiObj, cardId, o.width || 0, sub ? 66 : 50, childFlags, 0, () => {
    if (typeof ImGuiObj.textDisabled === 'function') ImGuiObj.textDisabled(safeLabel);
    if (typeof ImGuiObj.textColored === 'function') ImGuiObj.textColored(valCol, safeValue);
    else if (typeof ImGuiObj.text === 'function') ImGuiObj.text(safeValue);
    if (sub && typeof ImGuiObj.textDisabled === 'function') ImGuiObj.textDisabled(safeSub);
  });
}

export function statusBadge(ImGuiObj, label, tone = 'info', opts = {}) {
  if (!ImGuiObj) return;
  const o = _asOpts(opts);
  const colTuple = resolveToneColor(tone, PALETTE.cyan);
  const rawText = rawDrawText(label ?? '');
  const dl = getWindowDrawListSafe(ImGuiObj);

  if (
    dl &&
    typeof dl.addRectFilled === 'function' &&
    typeof dl.addText === 'function' &&
    typeof ImGuiObj.getCursorScreenPos === 'function' &&
    typeof ImGuiObj.dummy === 'function'
  ) {
    const pos = _cursorPos(ImGuiObj);
    const tSz = measureText(ImGuiObj, rawText);
    const hasDot = !!o.pulseDot;
    const dotSpace = hasDot ? 11 : 0;
    const padX = 8;
    const padY = 3;
    const w = tSz.x + padX * 2 + dotSpace;
    const h = tSz.y + padY * 2;
    dl.addRectFilled(_tv(0, pos.x, pos.y), _tv(1, pos.x + w, pos.y + h), withAlphaRgba(colTuple, 0.16), h * 0.5);
    if (typeof dl.addRect === 'function') {
      dl.addRect(_tv(0, pos.x, pos.y), _tv(1, pos.x + w, pos.y + h), withAlphaRgba(colTuple, 0.58), h * 0.5, 0, 1);
    }

    let tx = pos.x + padX;
    if (hasDot && typeof dl.addCircleFilled === 'function') {
      const time = typeof ImGuiObj.getTime === 'function' ? ImGuiObj.getTime() : 0;
      const pulse = 0.55 + 0.45 * Math.sin(time * 5.0);
      const cx = tx + 2.5;
      const cy = pos.y + h * 0.5;
      dl.addCircleFilled(_tv(0, cx, cy), 4.5, withAlphaRgba(colTuple, 0.24 * pulse), 12);
      dl.addCircleFilled(_tv(0, cx, cy), 2.4, withAlphaRgba(colTuple, 0.72 + 0.28 * pulse), 12);
      tx += dotSpace;
    }

    dl.addText(rawText, _tv(0, tx, pos.y + padY), withAlphaRgba(colTuple, 1.0));
    safeDummy(ImGuiObj, w, h);
    if (o.inline && typeof ImGuiObj.sameLine === 'function') {
      ImGuiObj.sameLine(0, 6);
    }
    return;
  }

  const text = `[${escImGui(rawText)}]`;
  if (typeof ImGuiObj.textColored === 'function') ImGuiObj.textColored(colTuple, text);
  else if (typeof ImGuiObj.text === 'function') ImGuiObj.text(text);
}

export const uiBadge = statusBadge;

const _gaugeFillMax = { x: 0, y: 0 };
export function hudGaugeBar(dl, min, max, fraction, label = '', tone = 'gold') {
  if (!dl || typeof dl.addRectFilled !== 'function') return;
  const frac = Math.max(0, Math.min(1, Number.isFinite(Number(fraction)) ? Number(fraction) : 0));
  const colTuple = resolveToneColor(tone, PALETTE.gold);
  const x0 = min.x;
  const y0 = min.y;
  const x1 = max.x;
  const y1 = max.y;
  const w = Math.max(1, x1 - x0);
  const h = Math.max(4, y1 - y0);
  const rounding = Math.min(4, h * 0.45);

  dl.addRectFilled(min, max, colorToU32(PALETTE.bgWell), rounding);
  if (frac > 0.002) {
    const fillMax = _gaugeFillMax;
    fillMax.x = x0 + w * frac;
    fillMax.y = y1;
    const canClip = typeof dl.pushClipRect === 'function' && typeof dl.popClipRect === 'function';
    if (canClip) dl.pushClipRect(min, fillMax, true);
    try {
      if (typeof dl.addRectFilledMultiColor === 'function') {
        const cL = withAlphaRgba(colTuple, 0.72);
        const cR = withAlphaRgba(colTuple, 1.0);
        dl.addRectFilledMultiColor(min, max, cL, cR, cR, cL);
      } else {
        dl.addRectFilled(min, fillMax, withAlphaRgba(colTuple, 0.92), rounding);
      }
    } finally {
      if (canClip) dl.popClipRect();
    }
  }
  if (typeof dl.addRect === 'function') {
    dl.addRect(min, max, colorToU32(PALETTE.border), rounding);
  }
  if (label && typeof dl.addText === 'function') {
    const lbl = rawDrawText(label);
    const ty = y0 + Math.max(0, (h - 13) * 0.5);
    dl.addText(lbl, _tv(0, x0 + 6, ty), colorToU32(PALETTE.textPrimary));
  }
}

const _PB_MODES_VEC = Object.freeze(['vec', 'arr']);
const _PB_MODES_ARR = Object.freeze(['arr']);
export function progressMeter(ImGuiObj, fraction, overlay = '', tone = 'gold', width = -1, height = 0) {
  if (!ImGuiObj) return;
  const frac = Math.max(0, Math.min(1, Number.isFinite(Number(fraction)) ? Number(fraction) : 0));
  const col = resolveToneColor(tone, PALETTE.gold);
  const rawOverlay = rawDrawText(overlay ?? '');
  const availW = getEffectiveAvailWidth(ImGuiObj, 180);
  const effW = width < -1 ? Math.max(40, availW + width) : width <= 0 ? availW : width;

  const effH = Number.isFinite(Number(height)) && Number(height) >= 0 ? Number(height) : 0;

  if (_progressBarCompatMode !== 'drawlist' && typeof ImGuiObj.progressBar === 'function') {
    let pushedColors = 0;
    if (typeof ImGuiObj.pushStyleColor === 'function') {
      if (ImGuiObj.Col?.PlotHistogram !== undefined) {
        ImGuiObj.pushStyleColor(ImGuiObj.Col.PlotHistogram, col);
        pushedColors++;
      }
      if (ImGuiObj.Col?.FrameBg !== undefined) {
        ImGuiObj.pushStyleColor(ImGuiObj.Col.FrameBg, PALETTE.bgWell);
        pushedColors++;
      }
    }
    let barDrawn = false;
    try {
      const modes = _progressBarCompatMode === 'vec' ? _PB_MODES_VEC : _PB_MODES_ARR;
      for (let i = 0; i < modes.length; i++) {
        const pm = modes[i];
        try {
          ImGuiObj.progressBar(frac, pm === 'vec' ? _tvSize(_btnSizeVec, effW, effH) : [effW, effH], rawOverlay);
          _progressBarCompatMode = pm;
          barDrawn = true;
          break;
        } catch (_) {}
      }
    } finally {
      if (pushedColors > 0) ImGuiObj.popStyleColor(pushedColors);
    }

    if (barDrawn) {
      const dl = getWindowDrawListSafe(ImGuiObj);
      if (
        dl &&
        typeof dl.addRect === 'function' &&
        typeof ImGuiObj.getItemRectMin === 'function' &&
        typeof ImGuiObj.getItemRectMax === 'function'
      ) {
        const min = ImGuiObj.getItemRectMin();
        const max = ImGuiObj.getItemRectMax();
        if (min && max && max.x > min.x && max.y > min.y) {
          dl.addRect(min, max, colorToU32(PALETTE.border), 4);
        }
      }
      return;
    }
    _progressBarCompatMode = 'drawlist';
  }

  const dl = getWindowDrawListSafe(ImGuiObj);
  if (dl && typeof dl.addRectFilled === 'function' && typeof ImGuiObj.getCursorScreenPos === 'function') {
    const pos = _cursorPos(ImGuiObj);
    const w = effW > 0 ? effW : availW;
    const h = effH > 0 ? effH : 18;
    hudGaugeBar(dl, _tv(2, pos.x, pos.y), _tv(3, pos.x + w, pos.y + h), frac, rawOverlay, tone);
    safeDummy(ImGuiObj, w, h);
  }
}

const _gaugeCenter = { x: 0, y: 0 };
export function radialGauge(ImGuiObj, label, fraction, displayVal = '', tone = 'gold', radius = 26, opts = {}) {
  if (!ImGuiObj) return;
  const o = _asOpts(opts);
  const frac = Math.max(0, Math.min(1, Number.isFinite(Number(fraction)) ? Number(fraction) : 0));
  const smoothFrac = animStep(_pk('gauge_', String(label ?? 'g')), frac, 13, ImGuiObj);
  const colTuple = resolveToneColor(tone, PALETTE.gold);
  const r = Math.max(14, Number(radius) || 26);
  const rawLabel = rawDrawText(stripImGuiId(label ?? ''));
  const valStr =
    displayVal !== undefined && displayVal !== null && displayVal !== ''
      ? rawDrawText(displayVal)
      : _pctLabel(Math.round(frac * 100));

  const hasOuter = typeof o.outerFraction === 'number' && Number.isFinite(o.outerFraction);
  const dl = getWindowDrawListSafe(ImGuiObj);
  if (
    dl &&
    typeof dl.pathClear === 'function' &&
    typeof dl.pathArcTo === 'function' &&
    typeof dl.pathStroke === 'function' &&
    typeof dl.addText === 'function' &&
    typeof ImGuiObj.getCursorScreenPos === 'function' &&
    typeof ImGuiObj.dummy === 'function'
  ) {
    const pos = _cursorPos(ImGuiObj);
    const lineH = typeof ImGuiObj.getTextLineHeight === 'function' ? ImGuiObj.getTextLineHeight() : 14;
    const outerMargin = hasOuter ? 6 : 0;
    const pad = 4 + outerMargin;
    const lSz = rawLabel ? measureText(ImGuiObj, rawLabel) : _NULL_POS;
    const boxW = Math.max((r + pad) * 2, rawLabel ? lSz.x + 10 : (r + pad) * 2);
    const cx = pos.x + boxW * 0.5;
    const cy = pos.y + r + pad;
    const center = _gaugeCenter;
    center.x = cx;
    center.y = cy;
    const startAng = Math.PI * 0.75;
    const fullSweep = Math.PI * 1.5;
    const endAng = startAng + fullSweep;
    const activeEnd = startAng + fullSweep * smoothFrac;
    const strokeW = Math.max(3, Math.round(r * 0.17));

    if (typeof dl.addCircleFilled === 'function') {
      dl.addCircleFilled(center, r - strokeW * 0.5 - 1, colorToU32(PALETTE.bgWell), 28);
    }

    dl.pathClear();
    dl.pathArcTo(center, r, startAng, endAng, 30);
    dl.pathStroke(colorToU32(PALETTE.bgElevated), 0, strokeW);

    if (smoothFrac > 0.005) {
      dl.pathClear();
      dl.pathArcTo(center, r, startAng, activeEnd, Math.max(6, Math.round(30 * smoothFrac)));
      dl.pathStroke(withAlphaRgba(colTuple, 0.96), 0, strokeW);

      if (typeof dl.addCircleFilled === 'function') {
        const tipX = cx + Math.cos(activeEnd) * r;
        const tipY = cy + Math.sin(activeEnd) * r;
        dl.addCircleFilled(_tv(0, tipX, tipY), strokeW * 0.85, withAlphaRgba(colTuple, 0.25), 10);
        dl.addCircleFilled(_tv(0, tipX, tipY), strokeW * 0.38, colorToU32(PALETTE.textPrimary), 8);
      }
    }

    if (hasOuter) {
      const oFrac = Math.max(0, Math.min(1, o.outerFraction));
      const smoothOuter = animStep(_pk('gauge_outer_', String(label ?? 'g')), oFrac, 13, ImGuiObj);
      const outerCol = resolveToneColor(o.outerTone || 'info', PALETTE.cyan);
      const outerR = r + strokeW * 0.5 + 3.5;
      dl.pathClear();
      dl.pathArcTo(center, outerR, startAng, endAng, 30);
      dl.pathStroke(withAlphaRgba(outerCol, 0.16), 0, 2.5);
      if (smoothOuter > 0.005) {
        dl.pathClear();
        dl.pathArcTo(
          center,
          outerR,
          startAng,
          startAng + fullSweep * smoothOuter,
          Math.max(6, Math.round(30 * smoothOuter))
        );
        dl.pathStroke(withAlphaRgba(outerCol, 0.95), 0, 2.5);
      }
    }

    const vSz = measureText(ImGuiObj, valStr);
    dl.addText(valStr, _tv(0, cx - vSz.x * 0.5, cy - vSz.y * 0.5), colorToU32(PALETTE.textPrimary));

    let totalH = (r + pad) * 2;
    if (rawLabel) {
      dl.addText(rawLabel, _tv(0, cx - lSz.x * 0.5, pos.y + (r + pad) * 2 - 4), colorToU32(PALETTE.textMuted));
      totalH += lineH - 2;
    }
    safeDummy(ImGuiObj, boxW, totalH);
    return;
  }

  progressMeter(ImGuiObj, frac, `${rawLabel ? `${rawLabel}: ` : ''}${valStr}`, tone, r * 3, 18);
}

export const uiArcGauge = radialGauge;

function _drawAnimatedToggleVisuals(
  ImGuiObj,
  dl,
  pos,
  totalW,
  totalH,
  pillW,
  pillH,
  lineH,
  gap,
  maxW,
  useRowLayout,
  visLabel,
  desc,
  nextVal,
  t,
  hv,
  onRgba
) {
  if (useRowLayout && hv > 0.01) {
    dl.addRectFilled(pos, _v2(2, pos.x + totalW, pos.y + totalH), withAlphaRgba(PALETTE.bgElevated, 0.38 * hv), 5);
  }

  const px0 = useRowLayout ? pos.x + totalW - pillW - 2 : pos.x;
  const py0 = pos.y + (totalH - pillH) * 0.5;
  const min = _v2(0, px0, py0);
  const max = _v2(1, px0 + pillW, py0 + pillH);

  const offBg = lerpU32(colorToU32(PALETTE.bgWell), colorToU32(PALETTE.bgElevated), hv);
  const onBg = withAlphaRgba(onRgba, 0.36 + 0.14 * hv);
  const trackCol = lerpU32(offBg, onBg, t);

  dl.addRectFilled(min, max, trackCol, pillH * 0.5);
  if (typeof dl.addRect === 'function') {
    const rimCol = lerpU32(colorToU32(PALETTE.border), withAlphaRgba(onRgba, 0.88), Math.max(t, hv * 0.65));
    dl.addRect(min, max, rimCol, pillH * 0.5, 0, 1.0);
  }

  const knobInset = 2.5;
  const knobBaseR = Math.max(4, pillH * 0.5 - knobInset);
  const knobR = knobBaseR + hv * 0.6;
  const knobX = px0 + pillH * 0.5 + (pillW - pillH) * t;
  const knobY = py0 + pillH * 0.5;

  if (t > 0.04 || hv > 0.04) {
    dl.addCircleFilled(_v2(2, knobX, knobY), knobR + 3.2, withAlphaRgba(onRgba, 0.2 * t + 0.08 * hv), 16);
  }
  const knobCol = lerpU32(colorToU32(PALETTE.textSecondary), withAlphaRgba(onRgba, 1.0), t);
  dl.addCircleFilled(_v2(2, knobX, knobY), knobR, knobCol, 16);
  if (t > 0.2) {
    dl.addCircleFilled(_v2(2, knobX, knobY), knobR * 0.36, withAlphaRgba(PALETTE.bgObsidian, 0.36 * t), 10);
  }

  if (visLabel && typeof dl.addText === 'function') {
    const labelCol = colorToU32(nextVal ? PALETTE.textPrimary : PALETTE.textSecondary);
    if (useRowLayout) {
      const maxTxtW = Math.max(30, px0 - pos.x - 10);
      const fitTitle = fitTextToWidth(ImGuiObj, visLabel, maxTxtW);
      const ty = desc ? pos.y + 3 : pos.y + Math.max(0, (totalH - lineH) * 0.5);
      dl.addText(fitTitle, _v2(2, pos.x + 3, ty), labelCol);
      if (desc) {
        const fitDesc = fitTextToWidth(ImGuiObj, desc, maxTxtW);
        dl.addText(fitDesc, _v2(2, pos.x + 3, ty + lineH + 2), colorToU32(PALETTE.textMuted));
      }
    } else {
      const tx = pos.x + pillW + gap;
      const textY = pos.y + Math.max(0, (totalH - lineH) * 0.5);
      const drawLbl = maxW > 0 ? fitTextToWidth(ImGuiObj, visLabel, Math.max(12, totalW - pillW - gap)) : visLabel;
      dl.addText(drawLbl, _v2(2, tx, textY), labelCol);
    }
  }
}

export function animatedToggle(ImGuiObj, label, boolVar, opts = {}) {
  if (!ImGuiObj) return false;
  const o = _asOpts(opts);
  const rawLabel = String(label ?? 'Toggle');
  const visLabel = rawDrawText(stripImGuiId(rawLabel));
  const desc = o.desc ? rawDrawText(o.desc) : '';

  let current;
  if (boolVar && typeof boolVar === 'object') {
    current = typeof boolVar.get === 'function' ? !!boolVar.get() : !!boolVar.value;
  } else {
    current = !!boolVar;
  }

  const dl = getWindowDrawListSafe(ImGuiObj);
  if (
    dl &&
    typeof ImGuiObj.invisibleButton === 'function' &&
    typeof ImGuiObj.getCursorScreenPos === 'function' &&
    typeof dl.addRectFilled === 'function' &&
    typeof dl.addCircleFilled === 'function'
  ) {
    const pos = _cursorPos(ImGuiObj);
    const pillH = Number(o.height) > 0 ? Number(o.height) : 18;
    const pillW = Number(o.width) > 0 ? Number(o.width) : Math.round(pillH * 1.9);
    const lineH = typeof ImGuiObj.getTextLineHeight === 'function' ? ImGuiObj.getTextLineHeight() : 14;
    const useRowLayout = Boolean(desc || o.fullWidth);

    const lblSz = visLabel ? measureText(ImGuiObj, visLabel) : { x: 0, y: lineH };
    const gap = visLabel ? 8 : 0;
    const maxW = Number(o.maxWidth) > 0 ? Number(o.maxWidth) : 0;
    const naturalW = pillW + gap + (visLabel ? lblSz.x : 0);
    const availW = getEffectiveAvailWidth(ImGuiObj, Math.max(pillW + 40, naturalW));
    const capW = maxW > 0 ? Math.min(maxW, availW) : availW;
    const minInlineW = visLabel ? pillW + 8 : pillW;
    const totalW = useRowLayout
      ? Math.max(pillW + 40, getEffectiveAvailWidth(ImGuiObj, 220))
      : Math.min(naturalW, Math.max(minInlineW, capW));
    const effectiveMaxW = !useRowLayout && naturalW > totalW + 0.5 ? totalW : maxW;
    const totalH = desc ? Math.max(36, lineH * 2 + 8) : Math.max(pillH + 4, lineH + 6);

    const clicked = safeInvisibleButton(ImGuiObj, rawLabel, totalW, totalH);
    const hovered = typeof ImGuiObj.isItemHovered === 'function' ? !!ImGuiObj.isItemHovered() : false;
    if (typeof o.onRightClick === 'function' && typeof ImGuiObj.isItemClicked === 'function') {
      if (ImGuiObj.isItemClicked(MOUSE_BTN.RIGHT)) {
        o.onRightClick();
      }
    }
    if (o.help && hovered && typeof ImGuiObj.setTooltip === 'function') {
      ImGuiObj.setTooltip(escImGui(o.help));
    }

    let nextVal = current;
    if (clicked) {
      nextVal = !current;
      if (boolVar && typeof boolVar === 'object') {
        if (typeof boolVar.set === 'function') boolVar.set(nextVal);
        else boolVar.value = nextVal;
      }
      if (typeof o.onChange === 'function') {
        o.onChange(nextVal);
      }
    }

    const t = animStep(_pk('tog_', o.id || rawLabel), nextVal ? 1 : 0, 18, ImGuiObj);
    const hv = animStep(_pk('tog_h_', o.id || rawLabel), hovered ? 1 : 0, 16, ImGuiObj);
    const onRgba = resolveToneColor(o.tone || 'gold', PALETTE.gold);

    _drawAnimatedToggleVisuals(
      ImGuiObj,
      dl,
      pos,
      totalW,
      totalH,
      pillW,
      pillH,
      lineH,
      gap,
      effectiveMaxW,
      useRowLayout,
      visLabel,
      desc,
      nextVal,
      t,
      hv,
      onRgba
    );

    return clicked;
  }

  if (typeof ImGuiObj.checkbox === 'function') {
    const ref = boolVar && typeof boolVar === 'object' ? boolVar : getCachedMV(ImGuiObj, `tog_mv_${rawLabel}`, current);
    const changed = !!ImGuiObj.checkbox(rawLabel, ref);
    if (changed && typeof o.onChange === 'function') {
      o.onChange(!!ref.value);
    }
    return changed;
  }
  return false;
}

export const uiToggle = animatedToggle;

function readNumVar(v, fallback = 0) {
  if (v && typeof v === 'object') {
    const raw = typeof v.get === 'function' ? v.get() : v.value;
    return Number.isFinite(Number(raw)) ? Number(raw) : fallback;
  }
  return Number.isFinite(Number(v)) ? Number(v) : fallback;
}

function writeNumVar(v, next, onChange) {
  if (v && typeof v === 'object') {
    if (typeof v.set === 'function') v.set(next);
    else v.value = next;
  }
  if (typeof onChange === 'function') {
    onChange(next);
  }
}

const _SLIDER_FMT_DEFAULT_I = Object.freeze({ decimals: 0, prefix: '', suffix: '' });
const _SLIDER_FMT_DEFAULT_F = Object.freeze({ decimals: 1, prefix: '', suffix: '' });
const _sliderFmtCacheI = new Map();
const _sliderFmtCacheF = new Map();
function _parseSliderFormat(fmt, isInt) {
  if (typeof fmt !== 'string' || !fmt) return isInt ? _SLIDER_FMT_DEFAULT_I : _SLIDER_FMT_DEFAULT_F;
  const cache = isInt ? _sliderFmtCacheI : _sliderFmtCacheF;
  let hit = cache.get(fmt);
  if (hit !== undefined) return hit;
  const m = _RX_H2.exec(fmt);
  if (!m) {
    hit = isInt ? _SLIDER_FMT_DEFAULT_I : _SLIDER_FMT_DEFAULT_F;
  } else {
    const decimals = isInt ? 0 : m[1] !== undefined ? Math.max(0, parseInt(m[1], 10) || 0) : 1;
    const prefix = rawDrawText(fmt.slice(0, m.index));
    const suffix = rawDrawText(fmt.slice(m.index + m[0].length));
    hit = Object.freeze({ decimals, prefix, suffix });
  }
  if (cache.size >= 128) cache.clear();
  cache.set(fmt, hit);
  return hit;
}

const _sliderPopupJustOpened = new Set();

function _clampSliderValue(val, lo, hi, isInt, decimals) {
  const n = isInt ? Math.round(val) : Number(Number(val).toFixed(decimals));
  return Math.max(lo, Math.min(hi, n));
}

const _sliderPopRes = { changed: false, value: 0 };
function _sliderPopResult(changed, value) {
  _sliderPopRes.changed = changed;
  _sliderPopRes.value = value;
  return _sliderPopRes;
}

function _handleSliderExactPopup(ImGuiObj, popupId, cur, lo, hi, isInt, decimals, defaultVal) {
  if (
    typeof ImGuiObj.isItemClicked !== 'function' ||
    typeof ImGuiObj.openPopup !== 'function' ||
    typeof ImGuiObj.beginPopup !== 'function' ||
    typeof ImGuiObj.endPopup !== 'function'
  ) {
    return _sliderPopResult(false, cur);
  }
  if (ImGuiObj.isItemClicked(MOUSE_BTN.RIGHT)) {
    const strVal = isInt ? String(Math.round(cur)) : cur.toFixed(decimals);
    const txtMv = getPersistentMV(ImGuiObj, `${popupId}_txt`, strVal);
    txtMv.value = strVal;
    if (_sliderPopupJustOpened.size >= 256) _sliderPopupJustOpened.clear();
    _sliderPopupJustOpened.add(popupId);
    ImGuiObj.openPopup(popupId);
  }
  if (!ImGuiObj.beginPopup(popupId)) {
    return _sliderPopResult(false, cur);
  }

  let nextVal = cur;
  let changed = false;
  try {
    _withSuspendedCardBounds(() => {
      const seedStr = isInt ? String(Math.round(cur)) : cur.toFixed(decimals);
      const txtMv = getPersistentMV(ImGuiObj, `${popupId}_txt`, seedStr);
      if (_sliderPopupJustOpened.has(popupId)) {
        _sliderPopupJustOpened.delete(popupId);
        if (typeof ImGuiObj.setKeyboardFocusHere === 'function') ImGuiObj.setKeyboardFocusHere(0);
      }
      if (typeof ImGuiObj.setNextItemWidth === 'function') ImGuiObj.setNextItemWidth(112);
      const ITF = ImGuiObj.InputTextFlags || {};
      const flags = (ITF.EnterReturnsTrue ?? 32) | (ITF.CharsDecimal ?? 1) | (ITF.AutoSelectAll ?? 16);
      let submitted = false;
      if (typeof ImGuiObj.inputText === 'function') {
        submitted = !!ImGuiObj.inputText('##exact_val', txtMv, flags);
      } else {
        const numMv = getPersistentMV(ImGuiObj, popupId, cur);
        if (isInt && typeof ImGuiObj.inputInt === 'function') {
          submitted = !!ImGuiObj.inputInt('##exact_i', numMv, 1, 10);
        } else if (typeof ImGuiObj.inputFloat === 'function') {
          submitted = !!ImGuiObj.inputFloat('##exact_f', numMv, 0, 0, `%.${decimals}f`, flags);
        }
        if (submitted) txtMv.value = String(numMv.value);
      }

      if (typeof ImGuiObj.sameLine === 'function') ImGuiObj.sameLine(0, 4);
      const okClicked = typeof ImGuiObj.smallButton === 'function' && !!ImGuiObj.smallButton('OK##exact_ok');
      if (submitted || okClicked) {
        const parsed = Number(txtMv.value);
        if (Number.isFinite(parsed)) {
          const clamped = _clampSliderValue(parsed, lo, hi, isInt, decimals);
          if (clamped !== cur) {
            nextVal = clamped;
            changed = true;
          }
        }
        if (typeof ImGuiObj.closeCurrentPopup === 'function') ImGuiObj.closeCurrentPopup();
      }

      if (defaultVal !== undefined && typeof ImGuiObj.smallButton === 'function') {
        if (typeof ImGuiObj.sameLine === 'function') ImGuiObj.sameLine(0, 4);
        if (ImGuiObj.smallButton('Reset##exact_rst')) {
          const rst = _clampSliderValue(defaultVal, lo, hi, isInt, decimals);
          if (rst !== cur) {
            nextVal = rst;
            changed = true;
          }
          if (typeof ImGuiObj.closeCurrentPopup === 'function') ImGuiObj.closeCurrentPopup();
        }
      }
    });
  } finally {
    ImGuiObj.endPopup();
  }
  return _sliderPopResult(changed, nextVal);
}

function _paintSliderBody(ImGuiObj, dl, geom) {
  const {
    pos,
    availW,
    lineH,
    rowH,
    trackH,
    inlineRow,
    compact,
    compactLabelMaxW,
    visLabel,
    valStr,
    smoothNorm,
    pump,
    colTuple,
  } = geom;
  const valSz = measureText(ImGuiObj, valStr);
  const pillW = valSz.x + 12;
  const pillH = lineH + 3;
  const pillX = pos.x + availW - pillW;
  const pillY = inlineRow ? pos.y + (rowH - pillH) * 0.5 : pos.y;

  dl.addRectFilled(_tv(0, pillX, pillY), _tv(1, pillX + pillW, pillY + pillH), colorToU32(PALETTE.bgWell), 3);
  if (typeof dl.addRect === 'function') {
    dl.addRect(
      _tv(0, pillX, pillY),
      _tv(1, pillX + pillW, pillY + pillH),
      lerpU32(colorToU32(PALETTE.border), withAlphaRgba(colTuple, 0.85), pump),
      3
    );
  }
  dl.addText(
    valStr,
    _tv(0, pillX + 6, pillY + 1.5),
    lerpU32(colorToU32(PALETTE.textPrimary), withAlphaRgba(colTuple, 1.0), pump * 0.5)
  );

  if (visLabel) {
    const lblMax = compact ? Math.max(24, compactLabelMaxW) : Math.max(24, pillX - pos.x - 8);
    const fitLbl = fitTextToWidth(ImGuiObj, visLabel, lblMax);
    const lblY = compact ? pos.y + Math.max(1, (rowH - lineH) * 0.5) : pos.y + 1;
    dl.addText(
      fitLbl,
      _tv(0, pos.x + 1, lblY),
      lerpU32(colorToU32(PALETTE.textSecondary), colorToU32(PALETTE.textPrimary), pump)
    );
  }

  const tx0 = compact && visLabel ? pos.x + compactLabelMaxW + 6 : pos.x + 4;
  const tx1 = inlineRow ? Math.max(tx0 + 24, pillX - 8) : pos.x + availW - 4;
  const ty0 = inlineRow ? pos.y + (rowH - trackH) * 0.5 : pos.y + lineH + 6;
  const ty1 = ty0 + trackH;
  const trackW = Math.max(1, tx1 - tx0);

  dl.addRectFilled(_tv(0, tx0, ty0), _tv(1, tx1, ty1), colorToU32(PALETTE.bgWell), trackH * 0.5);
  if (typeof dl.addRect === 'function') {
    dl.addRect(_tv(0, tx0, ty0), _tv(1, tx1, ty1), colorToU32(PALETTE.border), trackH * 0.5);
  }

  const fillX = tx0 + smoothNorm * trackW;
  const colEnd = withAlphaRgba(colTuple, 0.96);
  const colStart = withAlphaRgba(colTuple, 0.48);
  if (fillX > tx0 + 1.5) {
    dl.addRectFilled(_tv(0, tx0, ty0), _tv(1, fillX, ty1), colEnd, trackH * 0.5);
    if (fillX - tx0 > 6 && typeof dl.addRectFilledMultiColor === 'function') {
      dl.addRectFilledMultiColor(
        _tv(0, tx0 + 2, ty0 + 1),
        _tv(1, fillX - 2, ty1 - 1),
        colStart,
        colEnd,
        colEnd,
        colStart
      );
    }
  }

  const thumbX = Math.max(tx0 + 3, Math.min(tx1 - 3, fillX));
  const thumbY = (ty0 + ty1) * 0.5;
  const thumbR = 4.8 + pump * 1.6;
  if (pump > 0.02) {
    dl.addCircleFilled(_tv(0, thumbX, thumbY), thumbR + 3.6, withAlphaRgba(colTuple, 0.22 * pump), 16);
  }
  dl.addCircleFilled(_tv(0, thumbX, thumbY), thumbR, colorToU32(PALETTE.textPrimary), 16);
  if (typeof dl.addCircle === 'function') {
    dl.addCircle(_tv(0, thumbX, thumbY), thumbR, colEnd, 16, 1.5);
  }
}

const _sliderFmtOut = { decimals: 1, prefix: '', suffix: '' };
function _resolveSliderFormatOpts(o, isInt) {
  const fmtSpec = o.format ? _parseSliderFormat(o.format, isInt) : null;
  _sliderFmtOut.decimals = isInt
    ? 0
    : o.decimals !== undefined
      ? Math.max(0, o.decimals | 0)
      : fmtSpec
        ? fmtSpec.decimals
        : 1;
  _sliderFmtOut.prefix = o.prefix !== undefined ? String(o.prefix) : fmtSpec ? fmtSpec.prefix : '';
  _sliderFmtOut.suffix = o.suffix !== undefined ? String(o.suffix) : fmtSpec ? fmtSpec.suffix : '';
  return _sliderFmtOut;
}
const _sliderGeom = {
  pos: _NULL_POS,
  availW: 0,
  lineH: 0,
  rowH: 0,
  trackH: 0,
  inlineRow: false,
  compact: false,
  compactLabelMaxW: 0,
  visLabel: '',
  valStr: '',
  smoothNorm: 0,
  pump: 0,
  colTuple: null,
};
const _sliderValStrCache = new Map();
function _sliderValStr(key, cur, isInt, decimals, prefix, suffix) {
  let rec = _sliderValStrCache.get(key);
  if (rec === undefined) {
    if (_sliderValStrCache.size >= 512) _sliderValStrCache.clear();
    rec = { cur: NaN, isInt: false, decimals: -1, prefix: '', suffix: '', str: '' };
    _sliderValStrCache.set(key, rec);
  }
  if (
    rec.cur !== cur ||
    rec.isInt !== isInt ||
    rec.decimals !== decimals ||
    rec.prefix !== prefix ||
    rec.suffix !== suffix
  ) {
    rec.cur = cur;
    rec.isInt = isInt;
    rec.decimals = decimals;
    rec.prefix = prefix;
    rec.suffix = suffix;
    rec.str = `${prefix}${isInt ? Math.round(cur) : cur.toFixed(decimals)}${suffix}`;
  }
  return rec.str;
}

export function uiSliderFloat(ImGuiObj, label, numVar, min = 0, max = 100, opts = {}) {
  return _uiSliderImpl(ImGuiObj, label, numVar, min, max, opts, false);
}

const _sliderResetHeld = new Set();
function _uiSliderImpl(ImGuiObj, label, numVar, min, max, opts, forceInt) {
  if (!ImGuiObj) return false;
  const o = _asOpts(opts);
  const isInt = forceInt || !!o.isInt;
  const compact = !!o.compact;
  const { decimals, prefix, suffix } = _resolveSliderFormatOpts(o, isInt);
  const rawLabel = String(label ?? 'Slider');
  const visLabel = rawDrawText(stripImGuiId(rawLabel));
  const colTuple = resolveToneColor(o.tone || 'gold', PALETTE.gold);

  const rawLo = Number(min);
  const lo = Number.isFinite(rawLo) ? rawLo : 0;
  const rawHi = Number(max);
  const hi = Number.isFinite(rawHi) && rawHi > lo ? rawHi : lo + 1;
  const span = hi - lo;
  let cur = Math.max(lo, Math.min(hi, readNumVar(numVar, lo)));
  if (isInt) cur = Math.round(cur);
  let changed = false;

  const dl = getWindowDrawListSafe(ImGuiObj);
  if (
    dl &&
    typeof ImGuiObj.invisibleButton === 'function' &&
    typeof ImGuiObj.getCursorScreenPos === 'function' &&
    typeof dl.addRectFilled === 'function' &&
    typeof dl.addCircleFilled === 'function' &&
    typeof dl.addText === 'function'
  ) {
    const availW = Number(o.width) > 0 ? Number(o.width) : getEffectiveAvailWidth(ImGuiObj, 200);
    const lineH = typeof ImGuiObj.getTextLineHeight === 'function' ? ImGuiObj.getTextLineHeight() : 14;
    const trackH = 6;
    const inlineRow = !visLabel || compact;
    const rowH = inlineRow ? Math.max(lineH + 6, 22) : lineH + trackH + 13;
    const pos = _cursorPos(ImGuiObj);

    const initValStr = _sliderValStr(rawLabel, cur, isInt, decimals, prefix, suffix);
    const initPillW = measureText(ImGuiObj, initValStr).x + 12;
    const initPillX = pos.x + availW - initPillW;
    const compactLabelMaxW =
      compact && visLabel
        ? Math.max(36, Math.min(Math.round(availW * 0.42), measureText(ImGuiObj, visLabel).x + 6))
        : 0;
    const dragTx0 = compact && visLabel ? pos.x + compactLabelMaxW + 6 : pos.x + 4;
    const dragTx1 = inlineRow ? Math.max(dragTx0 + 24, initPillX - 8) : pos.x + availW - 4;
    const dragTrackW = Math.max(8, dragTx1 - dragTx0);

    safeInvisibleButton(ImGuiObj, rawLabel, availW, rowH);
    const hovered = typeof ImGuiObj.isItemHovered === 'function' ? !!ImGuiObj.isItemHovered() : false;
    const active = typeof ImGuiObj.isItemActive === 'function' ? !!ImGuiObj.isItemActive() : false;

    if ((o.help || o.tooltip) && hovered && typeof ImGuiObj.setTooltip === 'function') {
      ImGuiObj.setTooltip(escImGui(o.help || o.tooltip));
    }

    if (!active) _sliderResetHeld.delete(rawLabel);
    if (
      hovered &&
      o.defaultVal !== undefined &&
      typeof ImGuiObj.isMouseDoubleClicked === 'function' &&
      ImGuiObj.isMouseDoubleClicked(MOUSE_BTN.LEFT)
    ) {
      const rawDef = Number(o.defaultVal);
      if (Number.isFinite(rawDef)) {
        const rst = Math.max(lo, Math.min(hi, isInt ? Math.round(rawDef) : rawDef));
        if (rst !== cur) {
          cur = rst;
          changed = true;
          writeNumVar(numVar, cur, o.onChange);
        }
        if (active) {
          if (_sliderResetHeld.size >= 64) _sliderResetHeld.clear();
          _sliderResetHeld.add(rawLabel);
        }
      }
    } else if (active && !_sliderResetHeld.has(rawLabel) && typeof ImGuiObj.getMousePos === 'function') {
      const mx = ImGuiObj.getMousePos()?.x ?? pos.x;
      const ratio = Math.max(0, Math.min(1, (mx - dragTx0) / dragTrackW));
      const rawNext = lo + ratio * span;
      const snapped = _clampSliderValue(rawNext, lo, hi, isInt, decimals);
      if (snapped !== cur) {
        cur = snapped;
        changed = true;
        writeNumVar(numVar, cur, o.onChange);
      }
    }

    const popRes = _handleSliderExactPopup(
      ImGuiObj,
      _pk('##sld_pop_', rawLabel),
      cur,
      lo,
      hi,
      isInt,
      decimals,
      o.defaultVal
    );
    if (popRes.changed) {
      cur = popRes.value;
      changed = true;
      writeNumVar(numVar, cur, o.onChange);
    }

    const smoothNorm = animStep(_pk('sld_n_', rawLabel), (cur - lo) / span, 24, ImGuiObj);
    const pump = animStep(_pk('sld_p_', rawLabel), active ? 1.0 : hovered ? 0.55 : 0.0, 18, ImGuiObj);
    const valStr = _sliderValStr(rawLabel, cur, isInt, decimals, prefix, suffix);

    const geom = _sliderGeom;
    geom.pos = pos;
    geom.availW = availW;
    geom.lineH = lineH;
    geom.rowH = rowH;
    geom.trackH = trackH;
    geom.inlineRow = inlineRow;
    geom.compact = compact;
    geom.compactLabelMaxW = compactLabelMaxW;
    geom.visLabel = visLabel;
    geom.valStr = valStr;
    geom.smoothNorm = smoothNorm;
    geom.pump = pump;
    geom.colTuple = colTuple;
    _paintSliderBody(ImGuiObj, dl, geom);
    geom.pos = _NULL_POS;
    geom.colTuple = null;

    return changed;
  }

  const mv = getCachedMV(ImGuiObj, `sld_fb_${rawLabel}`, cur);
  const fn = isInt ? ImGuiObj.sliderInt : ImGuiObj.sliderFloat;
  if (typeof fn === 'function') {
    if (fn.call(ImGuiObj, rawLabel, mv, lo, hi)) {
      writeNumVar(numVar, isInt ? Math.round(mv.value) : Number(mv.value), o.onChange);
      return true;
    }
  }
  return false;
}

export function uiSliderInt(ImGuiObj, label, numVar, min = 0, max = 100, opts = {}) {
  return _uiSliderImpl(ImGuiObj, label, numVar, min, max, opts, true);
}

const _rangeActiveThumb = new Map();
const _rangeValStrCache = new Map();
function _rangeValStr(key, v0, v1, isInt, decimals, suffix) {
  let rec = _rangeValStrCache.get(key);
  if (rec === undefined) {
    if (_rangeValStrCache.size >= 256) _rangeValStrCache.clear();
    rec = { v0: NaN, v1: NaN, isInt: false, decimals: -1, suffix: '', str: '' };
    _rangeValStrCache.set(key, rec);
  }
  if (rec.v0 !== v0 || rec.v1 !== v1 || rec.isInt !== isInt || rec.decimals !== decimals || rec.suffix !== suffix) {
    rec.v0 = v0;
    rec.v1 = v1;
    rec.isInt = isInt;
    rec.decimals = decimals;
    rec.suffix = suffix;
    const f0 = isInt ? Math.round(v0) : v0.toFixed(decimals);
    const f1 = isInt ? Math.round(v1) : v1.toFixed(decimals);
    rec.str = `${f0}${suffix} - ${f1}${suffix}`;
  }
  return rec.str;
}

export function uiRangeSliderFloat(ImGuiObj, label, minVal, maxVal, minLimit = 0, maxLimit = 100, opts = {}) {
  return _uiRangeSliderImpl(ImGuiObj, label, minVal, maxVal, minLimit, maxLimit, opts, false);
}

function _rangeThumb(dl, tx0, tx1, tx, thumbY, thumbR, colEnd) {
  const cx = Math.max(tx0 + 3, Math.min(tx1 - 3, tx));
  dl.addCircleFilled(_tv(0, cx, thumbY), thumbR, colorToU32(PALETTE.textPrimary), 14);
  if (typeof dl.addCircle === 'function') {
    dl.addCircle(_tv(0, cx, thumbY), thumbR, colEnd, 14, 1.5);
  }
}

function _uiRangeSliderImpl(ImGuiObj, label, minVal, maxVal, minLimit, maxLimit, opts, forceInt) {
  if (!ImGuiObj) return { changed: false, min: minVal, max: maxVal };
  const o = _asOpts(opts);
  const isInt = forceInt || !!o.isInt;
  const decimals = isInt ? 0 : o.decimals !== undefined ? Math.max(0, o.decimals | 0) : 1;
  const suffix = o.suffix ? String(o.suffix) : '';
  const rawLabel = String(label ?? 'Range');
  const visLabel = rawDrawText(stripImGuiId(rawLabel));
  const colTuple = resolveToneColor(o.tone || 'gold', PALETTE.gold);

  const rawLoLim = Number(minLimit);
  const loLim = Number.isFinite(rawLoLim) ? rawLoLim : 0;
  const rawHiLim = Number(maxLimit);
  const hiLim = Number.isFinite(rawHiLim) && rawHiLim > loLim ? rawHiLim : loLim + 1;
  const span = hiLim - loLim;

  let v0 = Math.max(loLim, Math.min(hiLim, readNumVar(minVal, loLim)));
  let v1 = Math.max(v0, Math.min(hiLim, readNumVar(maxVal, hiLim)));
  if (isInt) {
    v0 = Math.round(v0);
    v1 = Math.round(v1);
  }
  let changed = false;

  const dl = getWindowDrawListSafe(ImGuiObj);
  if (
    dl &&
    typeof ImGuiObj.invisibleButton === 'function' &&
    typeof ImGuiObj.getCursorScreenPos === 'function' &&
    typeof dl.addRectFilled === 'function' &&
    typeof dl.addCircleFilled === 'function' &&
    typeof dl.addText === 'function'
  ) {
    const availW = Number(o.width) > 0 ? Number(o.width) : getEffectiveAvailWidth(ImGuiObj, 200);
    const lineH = typeof ImGuiObj.getTextLineHeight === 'function' ? ImGuiObj.getTextLineHeight() : 14;
    const trackH = 6;
    const rowH = lineH + trackH + 13;
    const pos = _cursorPos(ImGuiObj);

    safeInvisibleButton(ImGuiObj, rawLabel, availW, rowH);
    const hovered = typeof ImGuiObj.isItemHovered === 'function' ? !!ImGuiObj.isItemHovered() : false;
    const active = typeof ImGuiObj.isItemActive === 'function' ? !!ImGuiObj.isItemActive() : false;

    const tx0 = pos.x + 5;
    const tx1 = pos.x + availW - 5;
    const trackW = Math.max(8, tx1 - tx0);

    if (active && typeof ImGuiObj.getMousePos === 'function') {
      const mx = ImGuiObj.getMousePos()?.x ?? tx0;
      const ratio = Math.max(0, Math.min(1, (mx - tx0) / trackW));
      const rawVal = loLim + ratio * span;
      const snapped = _clampSliderValue(rawVal, loLim, hiLim, isInt, decimals);

      let which = _rangeActiveThumb.get(rawLabel);
      if (which === undefined) {
        if (v0 === v1) which = snapped > v1 ? 1 : snapped < v0 ? 0 : -1;
        else which = Math.abs(snapped - v0) <= Math.abs(snapped - v1) ? 0 : 1;
        if (which !== -1) {
          if (_rangeActiveThumb.size >= 256) _rangeActiveThumb.clear();
          _rangeActiveThumb.set(rawLabel, which);
        }
      }
      if (which === -1) {
      } else if (which === 0) {
        const next0 = Math.min(v1, snapped);
        if (next0 !== v0) {
          v0 = next0;
          changed = true;
        }
      } else {
        const next1 = Math.max(v0, snapped);
        if (next1 !== v1) {
          v1 = next1;
          changed = true;
        }
      }
      if (changed) {
        writeNumVar(minVal, v0);
        writeNumVar(maxVal, v1);
        if (typeof o.onChange === 'function') o.onChange(v0, v1);
      }
    } else {
      _rangeActiveThumb.delete(rawLabel);
    }

    const n0 = animStep(_pk('rng0_', rawLabel), (v0 - loLim) / span, 24, ImGuiObj);
    const n1 = animStep(_pk('rng1_', rawLabel), (v1 - loLim) / span, 24, ImGuiObj);
    const pump = animStep(_pk('rngp_', rawLabel), active ? 1.0 : hovered ? 0.55 : 0.0, 18, ImGuiObj);

    const valStr = _rangeValStr(rawLabel, v0, v1, isInt, decimals, suffix);
    const valSz = measureText(ImGuiObj, valStr);
    const pillW = valSz.x + 12;
    const pillH = lineH + 3;
    const pillX = pos.x + availW - pillW;

    dl.addRectFilled(_tv(0, pillX, pos.y), _tv(1, pillX + pillW, pos.y + pillH), colorToU32(PALETTE.bgWell), 3);
    if (typeof dl.addRect === 'function') {
      dl.addRect(_tv(0, pillX, pos.y), _tv(1, pillX + pillW, pos.y + pillH), colorToU32(PALETTE.border), 3);
    }
    dl.addText(valStr, _tv(0, pillX + 6, pos.y + 1.5), withAlphaRgba(colTuple, 1.0));

    if (visLabel) {
      const fitLbl = fitTextToWidth(ImGuiObj, visLabel, Math.max(24, pillX - pos.x - 8));
      dl.addText(fitLbl, _tv(0, pos.x + 1, pos.y + 1), colorToU32(PALETTE.textSecondary));
    }

    const ty0 = pos.y + lineH + 6;
    const ty1 = ty0 + trackH;
    dl.addRectFilled(_tv(0, tx0, ty0), _tv(1, tx1, ty1), colorToU32(PALETTE.bgWell), trackH * 0.5);
    if (typeof dl.addRect === 'function') {
      dl.addRect(_tv(0, tx0, ty0), _tv(1, tx1, ty1), colorToU32(PALETTE.border), trackH * 0.5);
    }

    const fx0 = tx0 + Math.min(n0, n1) * trackW;
    const fx1 = tx0 + Math.max(n0, n1) * trackW;
    const colEnd = withAlphaRgba(colTuple, 0.95);
    if (fx1 > fx0 + 1) {
      dl.addRectFilled(_tv(0, fx0, ty0), _tv(1, fx1, ty1), colEnd, trackH * 0.5);
    }

    const thumbY = (ty0 + ty1) * 0.5;
    const thumbR = 4.6 + pump * 1.3;
    _rangeThumb(dl, tx0, tx1, fx0, thumbY, thumbR, colEnd);
    _rangeThumb(dl, tx0, tx1, fx1, thumbY, thumbR, colEnd);
  }

  return { changed, min: v0, max: v1 };
}

export function uiRangeSliderInt(ImGuiObj, label, minVal, maxVal, minLimit = 0, maxLimit = 100, opts = {}) {
  return _uiRangeSliderImpl(ImGuiObj, label, minVal, maxVal, minLimit, maxLimit, opts, true);
}

function readIdx(idxVar) {
  if (idxVar && typeof idxVar === 'object') return Number(idxVar.value) || 0;
  return Number(idxVar) || 0;
}

function writeIdx(idxVar, next, onChange) {
  if (idxVar && typeof idxVar === 'object') {
    idxVar.value = next;
  }
  if (typeof onChange === 'function') {
    onChange(next);
  }
}

export function sidebarTab(ImGuiObj, id, label, active, opts = {}) {
  if (!ImGuiObj) return false;
  const o = _asOpts(opts);
  const dl = getWindowDrawListSafe(ImGuiObj);
  const w = Number(o.width) > 0 ? Number(o.width) : getEffectiveAvailWidth(ImGuiObj, 148);
  const h = Number(o.height) > 0 ? Number(o.height) : 30;
  const toneRgba = resolveToneColor(o.tone || 'gold', PALETTE.gold);
  const visLabel = rawDrawText(label ?? '');

  if (dl && typeof ImGuiObj.invisibleButton === 'function' && typeof ImGuiObj.getCursorScreenPos === 'function') {
    const pos = _cursorPos(ImGuiObj);
    const clicked = safeInvisibleButton(ImGuiObj, _pk('##sbt_', String(id)), w, h);
    const hovered = typeof ImGuiObj.isItemHovered === 'function' ? !!ImGuiObj.isItemHovered() : false;

    const a = animStep(_pk('sbt_a_', String(id)), active ? 1 : 0, 18, ImGuiObj);
    const hv = animStep(_pk('sbt_h_', String(id)), hovered ? 1 : 0, 16, ImGuiObj);
    const wash = Math.max(a * 0.2, hv * 0.12);

    if (wash > 0.005) {
      dl.addRectFilled(
        _tv(0, pos.x + 4, pos.y + 1),
        _tv(1, pos.x + w - 2, pos.y + h - 1),
        withAlphaRgba(PALETTE.bgHeader, Math.min(0.95, wash * 4.0)),
        5
      );
      if (typeof dl.addRectFilledMultiColor === 'function') {
        dl.addRectFilledMultiColor(
          _tv(0, pos.x + 5, pos.y + 2),
          _tv(1, pos.x + w * 0.72, pos.y + h - 2),
          withAlphaRgba(toneRgba, wash),
          colorToU32(toneRgba[0], toneRgba[1], toneRgba[2], 0),
          colorToU32(toneRgba[0], toneRgba[1], toneRgba[2], 0),
          withAlphaRgba(toneRgba, wash)
        );
      }
    }

    if (!o.hideRail) {
      const barScale = Math.max(a, hv * 0.4);
      if (barScale > 0.02) {
        const barH = Math.max(4, (h - 8) * barScale);
        const by0 = pos.y + (h - barH) * 0.5;
        dl.addRectFilled(
          _tv(0, pos.x, by0),
          _tv(1, pos.x + 3, by0 + barH),
          withAlphaRgba(toneRgba, 0.45 + 0.55 * a),
          2,
          ImGuiObj.DrawFlags?.RoundCornersRight ?? 160
        );
      }
    }

    const lineH = typeof ImGuiObj.getTextLineHeight === 'function' ? ImGuiObj.getTextLineHeight() : 14;
    const ty = pos.y + Math.max(2, (h - lineH) * 0.5);
    let tx = pos.x + 11;

    if (o.statusDot && typeof dl.addCircleFilled === 'function') {
      const dotCol = resolveToneColor(o.statusDot, PALETTE.emerald);
      dl.addCircleFilled(_tv(0, tx + 2.5, pos.y + h * 0.5), 3.0, withAlphaRgba(dotCol, 0.95), 10);
      tx += 10;
    }
    if (o.glyph && typeof dl.addText === 'function') {
      const gRaw = rawDrawText(o.glyph);
      dl.addText(gRaw, _tv(0, tx, ty), withAlphaRgba(toneRgba, 0.65 + 0.35 * a));
      tx += measureText(ImGuiObj, gRaw).x + 6;
    }

    let rightLimit = pos.x + w - 6;
    if (o.badge !== undefined && o.badge !== null && o.badge !== '' && typeof dl.addText === 'function') {
      const bStr = rawDrawText(o.badge);
      const bSz = measureText(ImGuiObj, bStr);
      const bTuple = resolveToneColor(o.badgeTone || o.tone || 'gold', PALETTE.gold);
      const bw = Math.max(18, bSz.x + 10);
      const bh = lineH + 2;
      const bx0 = pos.x + w - bw - 4;
      const by0 = pos.y + (h - bh) * 0.5;
      dl.addRectFilled(_tv(0, bx0, by0), _tv(1, bx0 + bw, by0 + bh), withAlphaRgba(bTuple, 0.18), bh * 0.5);
      dl.addText(bStr, _tv(0, bx0 + (bw - bSz.x) * 0.5, by0 + 1), withAlphaRgba(bTuple, 0.98));
      rightLimit = bx0 - 6;
    }

    if (typeof dl.addText === 'function') {
      const fitLbl = fitTextToWidth(ImGuiObj, visLabel, Math.max(20, rightLimit - tx));
      dl.addText(
        fitLbl,
        _tv(0, tx, ty),
        colorToU32(active ? PALETTE.textPrimary : hovered ? PALETTE.textSecondary : PALETTE.textMuted)
      );
    }
    return clicked;
  }

  return typeof ImGuiObj.button === 'function'
    ? !!ImGuiObj.button(`${visLabel}##sbt_${String(id)}`, { x: w, y: h })
    : false;
}

const _sidebarLastTab = new Map();
const _sbRowIdCache = new Map();
const _tabBtnIdCache = new Map();
function _idIdx(cache, prefix, sid, i) {
  let arr = cache.get(sid);
  if (arr === undefined) {
    if (cache.size >= 128) cache.clear();
    arr = [];
    cache.set(sid, arr);
  }
  let s = arr[i];
  if (s === undefined) {
    s = `${prefix}${sid}_${i}`;
    if (i < 64) arr[i] = s;
  }
  return s;
}
const _sbTabOpts = {
  width: 0,
  height: 0,
  tone: 'gold',
  badge: undefined,
  badgeTone: 'gold',
  statusDot: undefined,
  glyph: undefined,
  hideRail: true,
};

export function sidebarNav(ImGuiObj, id, items = [], activeIdxVar, renderContentFn, opts = {}) {
  if (!ImGuiObj) return 0;
  const list = Array.isArray(items) ? items : [];
  const o = _asOpts(opts);
  const sidebarW = Number(o.sidebarWidth) > 0 ? Number(o.sidebarWidth) : 168;
  const toneRgba = resolveToneColor(o.tone || 'gold', PALETTE.gold);
  let activeIdx = Math.max(0, Math.min(Math.max(0, list.length - 1), readIdx(activeIdxVar)));

  if (isEmbeddedWindowMode()) {
    if (list.length === 0) return 0;
    const normItems = new Array(list.length);
    for (let i = 0; i < list.length; i++) {
      const raw = list[i];
      const it = typeof raw === 'string' ? { label: raw } : raw || {};
      normItems[i] = {
        raw: it,
        id: String(i),
        label: String(it.label ?? `Section ${i + 1}`),
        tone: it.tone || o.tone || 'gold',
        badge: it.badge ? String(it.badge) : '',
      };
    }

    if (list.length > 1) {
      if (list.length <= 5) {
        const segOut = segmentedTabs(ImGuiObj, `sb_emb_seg_${String(id)}`, normItems, activeIdxVar, {
          tone: o.tone || 'gold',
          height: 26,
          onChange: o.onChange,
        });
        const resolvedIdx = typeof segOut === 'number' ? segOut : readIdx(activeIdxVar);
        activeIdx = Math.max(0, Math.min(list.length - 1, resolvedIdx));
      } else {
        const chipRes = uiChipGroup(ImGuiObj, `sb_emb_chips_${String(id)}`, normItems, String(activeIdx), {
          multi: false,
          tone: o.tone || 'gold',
          height: 24,
        });
        if (chipRes.changed) {
          const nextIdx = Math.max(0, Math.min(list.length - 1, Number(chipRes.selected) || 0));
          activeIdx = nextIdx;
          writeIdx(activeIdxVar, nextIdx, o.onChange);
        }
      }
      if (typeof ImGuiObj.dummy === 'function') safeDummy(ImGuiObj, 0, 4);
    }

    const activeItem = normItems[activeIdx]?.raw || {};
    const panelId = `sb_emb_${String(id)}_${activeIdx}`;
    const hasId = typeof ImGuiObj.pushID === 'function' && typeof ImGuiObj.popID === 'function';
    if (hasId) ImGuiObj.pushID(panelId);
    try {
      if (typeof renderContentFn === 'function') {
        renderContentFn(activeItem, activeIdx);
      }
    } finally {
      if (hasId) ImGuiObj.popID();
    }
    return activeIdx;
  }

  const avail =
    typeof ImGuiObj.getContentRegionAvail === 'function' ? ImGuiObj.getContentRegionAvail() : { x: 640, y: 400 };
  const totalH = Number(o.height) > 0 ? Number(o.height) : Math.max(180, (avail?.y ?? 400) - 4);
  const childFlags = ImGuiObj.ChildFlags?.Border ?? 1;

  withChild(ImGuiObj, `##sb_left_${String(id)}`, sidebarW, totalH, childFlags, 0, () => {
    const childDl = getWindowDrawListSafe(ImGuiObj);

    if (o.title) {
      if (typeof ImGuiObj.textColored === 'function') {
        ImGuiObj.textColored(toneRgba, escImGui(o.title));
      } else if (typeof ImGuiObj.text === 'function') {
        ImGuiObj.text(escImGui(o.title));
      }
      if (o.subtitle && typeof ImGuiObj.textDisabled === 'function') {
        ImGuiObj.textDisabled(escImGui(o.subtitle));
      }
      gradientDivider(ImGuiObj, { thickness: 1.5, spacingY: 6, tone: o.tone || 'gold' });
    }

    const listOrigin = typeof ImGuiObj.getCursorScreenPos === 'function' ? _cursorPos(ImGuiObj) : _NULL_POS;
    const itemH = 30;
    let activeX = NaN;
    let activeRelY = 0;
    let lastCategory = '';

    for (let i = 0; i < list.length; i++) {
      const it = typeof list[i] === 'string' ? { label: list[i] } : list[i] || {};
      if (it.section && it.section !== lastCategory) {
        lastCategory = it.section;
        if (i > 0 && typeof ImGuiObj.spacing === 'function') ImGuiObj.spacing();
        if (typeof ImGuiObj.textDisabled === 'function') {
          ImGuiObj.textDisabled(escImGui(String(it.section).toUpperCase()));
        }
      }

      const pos = typeof ImGuiObj.getCursorScreenPos === 'function' ? _cursorPos(ImGuiObj) : _NULL_POS;
      const btnW = Math.max(40, sidebarW - 18);
      const isActive = i === activeIdx;

      const tabOpts = _sbTabOpts;
      tabOpts.width = btnW;
      tabOpts.height = itemH;
      tabOpts.tone = o.tone || 'gold';
      tabOpts.badge = it.badge;
      tabOpts.badgeTone = it.tone || o.tone || 'gold';
      tabOpts.statusDot = it.statusDot;
      tabOpts.glyph = it.glyph;
      const clicked = sidebarTab(
        ImGuiObj,
        _idIdx(_sbRowIdCache, '', String(id), i),
        it.label ?? _pk('Tab ', i + 1),
        isActive,
        tabOpts
      );

      if (clicked) {
        activeIdx = i;
        writeIdx(activeIdxVar, i, o.onChange);
      }
      if (i === activeIdx) {
        activeX = pos.x;
        activeRelY = pos.y - listOrigin.y;
      }
    }

    if (childDl && Number.isFinite(activeX) && typeof childDl.addRectFilled === 'function') {
      const smoothRelY = animStep(_pk('sb_rel_', String(id)), activeRelY, 18, ImGuiObj);
      const pillY = listOrigin.y + smoothRelY + 4;
      childDl.addRectFilled(
        _tv(0, activeX, pillY),
        _tv(1, activeX + 3.2, pillY + itemH - 8),
        withAlphaRgba(toneRgba, 0.98),
        2
      );
    }
  });

  if (typeof ImGuiObj.sameLine === 'function') {
    ImGuiObj.sameLine();
  }

  withChild(ImGuiObj, `##sb_body_${String(id)}`, 0, totalH, childFlags, 0, () => {
    if (typeof renderContentFn === 'function') {
      const activeItem = list[activeIdx] || null;
      const fadeKey = `sb_fade_${String(id)}`;
      const prevTab = _sidebarLastTab.get(fadeKey);
      if (prevTab !== undefined && prevTab !== activeIdx && o.fade !== false) {
        _setAnimBounded(fadeKey, 0.35);
      }
      if (_sidebarLastTab.size >= 256) _sidebarLastTab.clear();
      _sidebarLastTab.set(fadeKey, activeIdx);
      const fadeAlpha = o.fade !== false ? animStep(fadeKey, 1.0, 24, ImGuiObj) : 1.0;
      const pushAlpha =
        fadeAlpha < 0.992 &&
        typeof ImGuiObj.pushStyleVar === 'function' &&
        typeof ImGuiObj.popStyleVar === 'function' &&
        ImGuiObj.StyleVar?.Alpha !== undefined;
      if (pushAlpha) {
        ImGuiObj.pushStyleVar(ImGuiObj.StyleVar.Alpha, Math.max(0.2, Math.min(1.0, fadeAlpha)));
      }
      try {
        renderContentFn(activeItem, activeIdx);
      } finally {
        if (pushAlpha) ImGuiObj.popStyleVar(1);
      }
    }
  });

  return activeIdx;
}

export function animatedTabBar(ImGuiObj, id, items = [], activeIdxVar, opts = {}) {
  if (!ImGuiObj) return 0;
  const list = Array.isArray(items) ? items : [];
  const o = _asOpts(opts);
  const toneRgba = resolveToneColor(o.tone || 'gold', PALETTE.gold);
  let activeIdx = Math.max(0, Math.min(Math.max(0, list.length - 1), readIdx(activeIdxVar)));

  const dl = getWindowDrawListSafe(ImGuiObj);
  const barPos = typeof ImGuiObj.getCursorScreenPos === 'function' ? ImGuiObj.getCursorScreenPos() : null;
  const h = Number(o.height) > 0 ? Number(o.height) : 26;
  const maxRowW = Math.max(120, getEffectiveAvailWidth(ImGuiObj, 400));
  const tabGap = 4;
  let activeRelX = NaN;
  let activeY = 0;
  let activeW = 0;
  let rowUsedW = 0;
  const sid = String(id);

  for (let i = 0; i < list.length; i++) {
    const rawIt = list[i];
    const isStr = typeof rawIt === 'string';
    const it = isStr ? _EMPTY_ITEM : rawIt || _EMPTY_ITEM;
    const baseLbl = rawDrawText(isStr ? rawIt : (it.label ?? _pk('Tab ', i + 1)));
    const rawTabLbl =
      it.badge !== undefined && it.badge !== null && it.badge !== ''
        ? _segBadgeLabel(baseLbl, rawDrawText(it.badge))
        : baseLbl;
    const rawSz = measureText(ImGuiObj, rawTabLbl);
    const tabW = Math.min(maxRowW, Math.max(52, rawSz.x + 20));
    const lbl = rawSz.x + 20 > maxRowW ? fitTextToWidth(ImGuiObj, rawTabLbl, Math.max(24, tabW - 14)) : rawTabLbl;
    const tSz = lbl === rawTabLbl ? rawSz : measureText(ImGuiObj, lbl);

    if (i > 0) {
      if (rowUsedW + tabGap + tabW <= maxRowW && typeof ImGuiObj.sameLine === 'function') {
        ImGuiObj.sameLine(0, tabGap);
        rowUsedW += tabGap + tabW;
      } else {
        rowUsedW = tabW;
      }
    } else {
      rowUsedW = tabW;
    }

    if (dl && typeof ImGuiObj.invisibleButton === 'function' && typeof ImGuiObj.getCursorScreenPos === 'function') {
      const pos = _cursorPos(ImGuiObj);
      const clicked = safeInvisibleButton(ImGuiObj, _idIdx(_tabBtnIdCache, '##tab_', sid, i), tabW, h);
      const hovered = typeof ImGuiObj.isItemHovered === 'function' ? !!ImGuiObj.isItemHovered() : false;
      if (clicked) {
        activeIdx = i;
        writeIdx(activeIdxVar, i, o.onChange);
      }
      if (hovered && it.tooltip) {
        uiTooltip(ImGuiObj, it.tooltip);
      }
      const isActive = i === activeIdx;
      if (isActive || hovered) {
        dl.addRectFilled(
          _tv(0, pos.x, pos.y),
          _tv(1, pos.x + tabW, pos.y + h),
          isActive ? withAlphaRgba(toneRgba, 0.18) : colorToU32(PALETTE.bgElevated),
          4
        );
      }
      if (typeof dl.addText === 'function') {
        const lineH = typeof ImGuiObj.getTextLineHeight === 'function' ? ImGuiObj.getTextLineHeight() : 14;
        dl.addText(
          lbl,
          _tv(0, pos.x + Math.max(4, (tabW - tSz.x) * 0.5), pos.y + Math.max(2, (h - lineH) * 0.5)),
          colorToU32(isActive ? PALETTE.textPrimary : PALETTE.textMuted)
        );
      }
      if (isActive) {
        activeRelX = pos.x - (barPos?.x ?? 0);
        activeY = pos.y;
        activeW = tabW;
      }
    } else if (typeof ImGuiObj.button === 'function') {
      if (ImGuiObj.button(`${lbl}##tab_${sid}_${i}`, { x: tabW, y: h })) {
        activeIdx = i;
        writeIdx(activeIdxVar, i, o.onChange);
      }
    }
  }

  if (dl && barPos && Number.isFinite(activeRelX) && typeof dl.addRectFilled === 'function') {
    const curRelX = animStep(_pk('tab_rx_', sid), activeRelX, 20, ImGuiObj);
    const curW = animStep(_pk('tab_w_', sid), activeW, 20, ImGuiObj);
    const drawX = barPos.x + curRelX;
    dl.addRectFilled(
      _tv(0, drawX + 4, activeY + h - 2),
      _tv(1, drawX + curW - 4, activeY + h),
      withAlphaRgba(toneRgba, 0.96),
      1
    );
  }

  return activeIdx;
}

const _segLabelCache = new Map();
function _segLabel(id, i) {
  const sid = String(id);
  let arr = _segLabelCache.get(sid);
  if (arr === undefined) {
    if (_segLabelCache.size >= 128) _segLabelCache.clear();
    arr = [];
    _segLabelCache.set(sid, arr);
  }
  let s = arr[i];
  if (s === undefined) {
    s = `##seg_${sid}_${i}`;
    if (i < 64) arr[i] = s;
  }
  return s;
}
const _segBadgeCache = new Map();
function _segBadgeLabel(baseLbl, badge) {
  const b = String(badge);
  let inner = _segBadgeCache.get(baseLbl);
  if (inner === undefined) {
    if (_segBadgeCache.size >= 128) _segBadgeCache.clear();
    inner = new Map();
    _segBadgeCache.set(baseLbl, inner);
  }
  let s = inner.get(b);
  if (s === undefined) {
    if (inner.size >= 32) inner.clear();
    s = `${baseLbl} (${b})`;
    inner.set(b, s);
  }
  return s;
}

export function segmentedTabs(ImGuiObj, id, items = [], activeIdOrVar = 0, opts = {}) {
  if (!ImGuiObj || !Array.isArray(items) || items.length === 0) return activeIdOrVar;
  const o = _asOpts(opts);
  const count = items.length;
  const useIdMode = typeof activeIdOrVar === 'string';

  let activeIdx = 0;
  if (useIdMode) {
    for (let i = 0; i < count; i++) {
      const it = typeof items[i] === 'string' ? { id: items[i] } : items[i];
      if (it && it.id === activeIdOrVar) {
        activeIdx = i;
        break;
      }
    }
  } else {
    activeIdx = Math.max(0, Math.min(count - 1, readIdx(activeIdOrVar)));
  }

  const dl = getWindowDrawListSafe(ImGuiObj);
  const availW = getEffectiveAvailWidth(ImGuiObj, 260);
  const rawW = Number(o.width) > 0 ? Number(o.width) : availW;
  const totalW = isEmbeddedWindowMode() && availW > 0 ? Math.min(rawW, availW) : rawW;
  const h = Number(o.height) > 0 ? Number(o.height) : 28;
  const pad = 3;
  const segW = Math.max(24, (totalW - pad * 2) / count);
  const toneRgba = resolveToneColor(o.tone || 'gold', PALETTE.gold);

  if (
    dl &&
    typeof ImGuiObj.getCursorScreenPos === 'function' &&
    typeof ImGuiObj.setCursorScreenPos === 'function' &&
    typeof ImGuiObj.invisibleButton === 'function' &&
    typeof dl.addRectFilled === 'function' &&
    typeof dl.addText === 'function'
  ) {
    const pos = _cursorPos(ImGuiObj);
    dl.addRectFilled(_tv(0, pos.x, pos.y), _tv(1, pos.x + totalW, pos.y + h), colorToU32(PALETTE.bgWell), 6);
    if (typeof dl.addRect === 'function') {
      dl.addRect(_tv(0, pos.x, pos.y), _tv(1, pos.x + totalW, pos.y + h), colorToU32(PALETTE.border), 6);
    }

    const targetRelX = activeIdx * segW;
    const animRelX = animStep(_pk('seg_rx_', String(id)), targetRelX, 20, ImGuiObj);
    const pMinX = pos.x + pad + animRelX;
    const pMinY = pos.y + pad;
    const pMaxX = pMinX + segW;
    const pMaxY = pos.y + h - pad;

    dl.addRectFilled(_tv(0, pMinX, pMinY), _tv(1, pMaxX, pMaxY), colorToU32(PALETTE.bgHeader), 4);
    if (typeof dl.addRect === 'function') {
      dl.addRect(_tv(0, pMinX, pMinY), _tv(1, pMaxX, pMaxY), withAlphaRgba(toneRgba, 0.72), 4);
    }
    dl.addRectFilled(_tv(0, pMinX + 6, pMaxY - 2), _tv(1, pMaxX - 6, pMaxY), withAlphaRgba(toneRgba, 0.92), 1);

    const lineH = typeof ImGuiObj.getTextLineHeight === 'function' ? ImGuiObj.getTextLineHeight() : 14;
    for (let i = 0; i < count; i++) {
      const rawIt = items[i];
      const isStr = typeof rawIt === 'string';
      const it = isStr ? _EMPTY_ITEM : rawIt || _EMPTY_ITEM;
      const itId = isStr ? rawIt : it.id;
      const itLabel = isStr ? rawIt : it.label;
      const sx = pos.x + pad + i * segW;
      const sy = pos.y + pad;
      _setCursor(ImGuiObj, sx, sy);
      if (safeInvisibleButton(ImGuiObj, _segLabel(id, i), segW, h - pad * 2)) {
        activeIdx = i;
        if (!useIdMode) writeIdx(activeIdOrVar, i, o.onChange);
        else if (typeof o.onChange === 'function') o.onChange(itId ?? itLabel);
      }
      const hov = typeof ImGuiObj.isItemHovered === 'function' ? !!ImGuiObj.isItemHovered() : false;
      const isSel = i === activeIdx;
      const baseLbl = rawDrawText(itLabel ?? itId ?? _pk('Tab ', i + 1));
      const disp =
        it.badge !== undefined && it.badge !== null && it.badge !== ''
          ? _segBadgeLabel(baseLbl, rawDrawText(it.badge))
          : baseLbl;
      const fitDisp = fitTextToWidth(ImGuiObj, disp, segW - 6);
      if (hov && (it.tooltip || fitDisp !== disp)) {
        uiTooltip(ImGuiObj, it.tooltip || disp);
      }
      const tSz = measureText(ImGuiObj, fitDisp);
      const tx = sx + (segW - tSz.x) * 0.5;
      const ty = pos.y + (h - lineH) * 0.5;
      const txtCol = isSel
        ? withAlphaRgba(toneRgba, 1.0)
        : colorToU32(hov ? PALETTE.textPrimary : PALETTE.textSecondary);
      dl.addText(fitDisp, _tv(0, tx, ty), txtCol);
    }

    _setCursor(ImGuiObj, pos.x, pos.y);
    safeDummy(ImGuiObj, totalW, h + 2);
  } else {
    activeIdx = animatedTabBar(ImGuiObj, id, items, useIdMode ? activeIdx : activeIdOrVar, o);
  }

  if (useIdMode) {
    const chosen = items[activeIdx];
    return typeof chosen === 'string' ? chosen : (chosen?.id ?? activeIdOrVar);
  }
  return activeIdx;
}

export function dockButton(ImGuiObj, label, active = false, width = 0, height = 28) {
  if (isEmbeddedWindowMode()) {
    safeDummy(ImGuiObj, 0, 0);
    return false;
  }
  if (!ImGuiObj || typeof ImGuiObj.button !== 'function') return false;
  const safeLabel = rawDrawText(label ?? '');
  let pushed = 0;
  if (active && typeof ImGuiObj.pushStyleColor === 'function') {
    if (ImGuiObj.Col?.Button !== undefined) {
      ImGuiObj.pushStyleColor(ImGuiObj.Col.Button, PALETTE.goldDim);
      pushed++;
    }
    if (ImGuiObj.Col?.Border !== undefined) {
      ImGuiObj.pushStyleColor(ImGuiObj.Col.Border, PALETTE.gold);
      pushed++;
    }
  }
  try {
    return !!ImGuiObj.button(safeLabel, { x: width, y: height });
  } finally {
    if (pushed > 0) ImGuiObj.popStyleColor(pushed);
  }
}

const MODIFIER_KEY_NAMES = new Set([
  'None',
  'Menu',
  'LeftCtrl',
  'RightCtrl',
  'LeftShift',
  'RightShift',
  'LeftAlt',
  'RightAlt',
  'LeftSuper',
  'RightSuper',
  'ReservedForModCtrl',
  'ReservedForModShift',
  'ReservedForModAlt',
  'ReservedForModSuper',
]);

const _keyBindingLabelCache = new Map();
let _keyBindingLabelOwner = null;

function formatKeyBinding(ImGuiObj, bindingState) {
  if (!bindingState || typeof bindingState !== 'object') return 'NONE';
  if (bindingState.listening) return 'PRESS KEY...';
  if (!bindingState.key) return 'NONE';
  const keyNum = Number(bindingState.key);
  const cacheKey = Number.isInteger(keyNum)
    ? keyNum * 8 + (bindingState.ctrl ? 4 : 0) + (bindingState.shift ? 2 : 0) + (bindingState.alt ? 1 : 0)
    : null;
  if (ImGuiObj !== _keyBindingLabelOwner) {
    _keyBindingLabelCache.clear();
    _keyBindingLabelOwner = ImGuiObj;
  }
  if (cacheKey !== null) {
    const hit = _keyBindingLabelCache.get(cacheKey);
    if (hit !== undefined) return hit;
  }
  const label = _formatKeyBindingUncached(ImGuiObj, bindingState);
  if (cacheKey !== null) {
    if (_keyBindingLabelCache.size >= 512) _keyBindingLabelCache.clear();
    _keyBindingLabelCache.set(cacheKey, label);
  }
  return label;
}

const _bracketLabelCache = new Map();
function _bracketLabel(s) {
  let b = _bracketLabelCache.get(s);
  if (b === undefined) {
    b = `[${s}]`;
    if (_bracketLabelCache.size >= 512) _bracketLabelCache.clear();
    _bracketLabelCache.set(s, b);
  }
  return b;
}

function _formatKeyBindingUncached(ImGuiObj, bindingState) {
  const parts = [];
  if (bindingState.ctrl) parts.push('CTRL');
  if (bindingState.shift) parts.push('SHIFT');
  if (bindingState.alt) parts.push('ALT');

  let keyName = '';
  if (typeof ImGuiObj?.getKeyName === 'function') {
    try {
      keyName = String(ImGuiObj.getKeyName(bindingState.key) || '');
    } catch (_) {
      keyName = '';
    }
  }
  if (!keyName && ImGuiObj?.Key) {
    for (const [k, v] of Object.entries(ImGuiObj.Key)) {
      if (v === bindingState.key) {
        keyName = k.replace(_RX_H3, '');
        break;
      }
    }
  }
  parts.push((keyName || `K${bindingState.key}`).toUpperCase());
  return parts.join('+');
}

export function keyBadge(ImGuiObj, keyText, tone = 'gold') {
  if (!ImGuiObj) return;
  const colTuple = resolveToneColor(tone, PALETTE.gold);
  const raw = rawDrawText(keyText ?? 'NONE');
  const dl = getWindowDrawListSafe(ImGuiObj);

  if (
    dl &&
    typeof dl.addRectFilled === 'function' &&
    typeof dl.addText === 'function' &&
    typeof ImGuiObj.getCursorScreenPos === 'function' &&
    typeof ImGuiObj.dummy === 'function'
  ) {
    const pos = _cursorPos(ImGuiObj);
    const tSz = measureText(ImGuiObj, raw);
    const padX = 7;
    const padY = 2;
    const w = Math.max(22, tSz.x + padX * 2);
    const h = tSz.y + padY * 2;

    dl.addRectFilled(_tv(0, pos.x, pos.y), _tv(1, pos.x + w, pos.y + h), colorToU32(PALETTE.bgElevated), 4);
    dl.addRectFilled(
      _tv(0, pos.x + 1, pos.y + h - 2),
      _tv(1, pos.x + w - 1, pos.y + h),
      withAlphaRgba(colTuple, 0.45),
      2
    );
    if (typeof dl.addRect === 'function') {
      dl.addRect(_tv(0, pos.x, pos.y), _tv(1, pos.x + w, pos.y + h), withAlphaRgba(colTuple, 0.72), 4);
    }
    dl.addText(raw, _tv(0, pos.x + (w - tSz.x) * 0.5, pos.y + padY), withAlphaRgba(colTuple, 1.0));
    safeDummy(ImGuiObj, w, h);
    return;
  }

  statusBadge(ImGuiObj, raw, tone);
}

export function hotkeyPill(ImGuiObj, id, bindingState, opts = {}) {
  if (!ImGuiObj) return false;
  const o = _asOpts(opts);
  const state =
    bindingState && typeof bindingState === 'object'
      ? bindingState
      : { key: Number(bindingState) || 0, ctrl: false, shift: false, alt: false, listening: false };

  let changed = false;
  const hasPushId = typeof ImGuiObj.pushID === 'function' && typeof ImGuiObj.popID === 'function';
  if (hasPushId) ImGuiObj.pushID(String(id));
  try {
    const display = _bracketLabel(formatKeyBinding(ImGuiObj, state));
    const dl = getWindowDrawListSafe(ImGuiObj);
    const tSz = measureText(ImGuiObj, display);
    const w = Math.max(Number(o.width) || 88, tSz.x + 18);
    const h = Number(o.height) > 0 ? Number(o.height) : 22;

    if (dl && typeof ImGuiObj.invisibleButton === 'function' && typeof ImGuiObj.getCursorScreenPos === 'function') {
      const pos = _cursorPos(ImGuiObj);
      if (safeInvisibleButton(ImGuiObj, _pk('##hk_', id), w, h)) {
        state.listening = !state.listening;
      }
      const hovered = typeof ImGuiObj.isItemHovered === 'function' ? !!ImGuiObj.isItemHovered() : false;
      const time = typeof ImGuiObj.getTime === 'function' ? ImGuiObj.getTime() : 0;
      const pulse = state.listening ? 0.55 + 0.45 * Math.sin(time * 7.0) : 0;
      const accent = state.listening ? PALETTE.goldBright : PALETTE.gold;

      dl.addRectFilled(
        _tv(0, pos.x, pos.y),
        _tv(1, pos.x + w, pos.y + h),
        state.listening ? withAlphaRgba(PALETTE.gold, 0.22) : colorToU32(PALETTE.bgWell),
        4
      );
      if (typeof dl.addRect === 'function') {
        const borderCol = state.listening
          ? withAlphaRgba(accent, pulse)
          : hovered
            ? withAlphaRgba(PALETTE.gold, 0.9)
            : colorToU32(PALETTE.border);
        dl.addRect(_tv(0, pos.x, pos.y), _tv(1, pos.x + w, pos.y + h), borderCol, 4, 0, state.listening ? 1.5 : 1);
      }
      if (typeof dl.addText === 'function') {
        const lineH = typeof ImGuiObj.getTextLineHeight === 'function' ? ImGuiObj.getTextLineHeight() : 14;
        dl.addText(
          display,
          _tv(0, pos.x + (w - tSz.x) * 0.5, pos.y + Math.max(2, (h - lineH) * 0.5)),
          colorToU32(state.listening ? PALETTE.goldBright : state.key ? PALETTE.textPrimary : PALETTE.textMuted)
        );
      }
    } else if (typeof ImGuiObj.button === 'function') {
      if (ImGuiObj.button(`${display}##hk_${String(id)}`, { x: w, y: h })) {
        state.listening = !state.listening;
      }
    }

    if (state.listening && ImGuiObj.Key && typeof ImGuiObj.isKeyPressed === 'function') {
      const KeyEnum = ImGuiObj.Key;
      if (KeyEnum.Escape !== undefined && ImGuiObj.isKeyPressed(KeyEnum.Escape, false)) {
        state.listening = false;
      } else if (
        (KeyEnum.Backspace !== undefined && ImGuiObj.isKeyPressed(KeyEnum.Backspace, false)) ||
        (KeyEnum.Delete !== undefined && ImGuiObj.isKeyPressed(KeyEnum.Delete, false))
      ) {
        state.key = 0;
        state.ctrl = false;
        state.shift = false;
        state.alt = false;
        state.listening = false;
        changed = true;
      } else {
        const isDownFn = typeof ImGuiObj.isKeyDown === 'function' ? ImGuiObj.isKeyDown.bind(ImGuiObj) : () => false;
        const ctrlHeld =
          (KeyEnum.LeftCtrl !== undefined && isDownFn(KeyEnum.LeftCtrl)) ||
          (KeyEnum.RightCtrl !== undefined && isDownFn(KeyEnum.RightCtrl));
        const shiftHeld =
          (KeyEnum.LeftShift !== undefined && isDownFn(KeyEnum.LeftShift)) ||
          (KeyEnum.RightShift !== undefined && isDownFn(KeyEnum.RightShift));
        const altHeld =
          (KeyEnum.LeftAlt !== undefined && isDownFn(KeyEnum.LeftAlt)) ||
          (KeyEnum.RightAlt !== undefined && isDownFn(KeyEnum.RightAlt));

        for (const [kName, kCode] of Object.entries(KeyEnum)) {
          if (typeof kCode !== 'number' || kCode <= 0) continue;
          if (MODIFIER_KEY_NAMES.has(kName) || _RX_H4.test(kName)) continue;
          if (ImGuiObj.isKeyPressed(kCode, false)) {
            state.key = kCode;
            state.ctrl = !!ctrlHeld;
            state.shift = !!shiftHeld;
            state.alt = !!altHeld;
            state.listening = false;
            changed = true;
            break;
          }
        }
      }
    }

    if (changed && typeof o.onChange === 'function') {
      o.onChange({ key: state.key, ctrl: state.ctrl, shift: state.shift, alt: state.alt });
    }
  } finally {
    if (hasPushId) ImGuiObj.popID();
  }
  return changed;
}

export const uiKeybind = hotkeyPill;

export function settingsRow(ImGuiObj, label, controlFn, opts = {}) {
  if (!ImGuiObj) return;
  const o = _asOpts(opts);
  const startLocalX = typeof ImGuiObj.getCursorPosX === 'function' ? Number(ImGuiObj.getCursorPosX()) || 0 : 0;
  const totalW = getEffectiveAvailWidth(ImGuiObj, 340);
  const ratio = Number(o.labelRatio) > 0 && Number(o.labelRatio) < 1 ? Number(o.labelRatio) : 0.52;
  const splitX = Math.max(76, Math.round(totalW * ratio));
  const controlW = Math.max(48, totalW - splitX - 8);

  if (typeof ImGuiObj.alignTextToFramePadding === 'function') {
    ImGuiObj.alignTextToFramePadding();
  }
  const fitLabel = fitTextToWidth(ImGuiObj, label ?? '', Math.max(40, splitX - 8));
  if (typeof ImGuiObj.text === 'function') {
    ImGuiObj.text(escImGui(fitLabel));
  }
  if (
    o.help &&
    typeof ImGuiObj.isItemHovered === 'function' &&
    ImGuiObj.isItemHovered() &&
    typeof ImGuiObj.setTooltip === 'function'
  ) {
    ImGuiObj.setTooltip(escImGui(o.help));
  }
  if (typeof ImGuiObj.sameLine === 'function') {
    if (typeof ImGuiObj.setCursorPosX === 'function') {
      ImGuiObj.sameLine(0, 0);
      ImGuiObj.setCursorPosX(startLocalX + splitX + 8);
    } else {
      ImGuiObj.sameLine(startLocalX + splitX, 8);
    }
  }
  if (typeof ImGuiObj.setNextItemWidth === 'function') {
    ImGuiObj.setNextItemWidth(controlW);
  }
  if (typeof controlFn === 'function') {
    controlFn();
  }
}

const _ZERO_RGBA = Object.freeze([0, 0, 0, 0]);

function _drawRecessedInputLabel(ImGuiObj, o) {
  const textLabel = o.label || (typeof o.inlineLabel === 'string' ? o.inlineLabel : '');
  if (!textLabel || typeof ImGuiObj.text !== 'function') return;
  if (o.inlineLabel) {
    if (typeof ImGuiObj.alignTextToFramePadding === 'function') ImGuiObj.alignTextToFramePadding();
    ImGuiObj.text(escImGui(textLabel));
    uiTooltip(ImGuiObj, o.help || o.tooltip);
    if (typeof ImGuiObj.sameLine === 'function') ImGuiObj.sameLine(0, 8);
    return;
  }
  if (typeof ImGuiObj.textColored === 'function') {
    ImGuiObj.textColored(PALETTE.textSecondary, escImGui(textLabel));
  } else {
    ImGuiObj.text(escImGui(textLabel));
  }
  uiTooltip(ImGuiObj, o.help || o.tooltip);
}

function _drawRecessedClearButton(ImGuiObj, dl, searchId, pos, w, h, toneRgba, mv) {
  if (typeof ImGuiObj.invisibleButton !== 'function') return false;
  const bx = pos.x + w - 20;
  const by = pos.y + (h - 16) * 0.5;
  _setCursor(ImGuiObj, bx, by);
  const cleared = safeInvisibleButton(ImGuiObj, _pk('##clr_', searchId), 16, 16);
  if (cleared) mv.value = '';
  const cHov = typeof ImGuiObj.isItemHovered === 'function' && ImGuiObj.isItemHovered();
  if (cHov && typeof dl.addCircleFilled === 'function') {
    dl.addCircleFilled(_tv(0, bx + 8, by + 8), 7.0, withAlphaRgba(toneRgba, 0.18), 12);
  }
  if (typeof dl.addLine === 'function') {
    const xCol = cHov ? withAlphaRgba(toneRgba, 1.0) : colorToU32(PALETTE.textMuted);
    dl.addLine(_tv(0, bx + 5, by + 5), _tv(1, bx + 11, by + 11), xCol, 1.4);
    dl.addLine(_tv(0, bx + 11, by + 5), _tv(1, bx + 5, by + 11), xCol, 1.4);
  }
  return cleared;
}

function _paintRecessedInputChrome(dl, pos, w, h, toneRgba, fAnim, showSearchIcon) {
  dl.addRectFilled(_tv(0, pos.x, pos.y), _tv(1, pos.x + w, pos.y + h), colorToU32(PALETTE.bgWell), 5);
  if (typeof dl.addRect === 'function') {
    dl.addRect(
      _tv(0, pos.x, pos.y),
      _tv(1, pos.x + w, pos.y + h),
      lerpU32(colorToU32(PALETTE.border), withAlphaRgba(toneRgba, 0.92), fAnim),
      5,
      0,
      1.0 + fAnim * 0.4
    );
  }
  if (showSearchIcon && typeof dl.addCircle === 'function' && typeof dl.addLine === 'function') {
    const icCol = lerpU32(colorToU32(PALETTE.textMuted), withAlphaRgba(toneRgba, 1.0), fAnim);
    const cx = pos.x + 11;
    const cy = pos.y + h * 0.5 - 1;
    dl.addCircle(_tv(0, cx, cy), 4.0, icCol, 12, 1.4);
    dl.addLine(_tv(0, cx + 3.0, cy + 3.0), _tv(1, cx + 6.0, cy + 6.0), icCol, 1.5);
  }
}

function _resolveRecessedInputFlags(ImGuiObj, o) {
  const ITF = ImGuiObj.InputTextFlags || {};
  let flags =
    o.inputFlags !== undefined ? o.inputFlags : o.escapeClearsAll === false ? 0 : (ITF.EscapeClearsAll ?? 1048576);
  if (o.readOnly && ITF.ReadOnly !== undefined) flags |= ITF.ReadOnly;
  if (o.enterReturnsTrue && ITF.EnterReturnsTrue !== undefined) flags |= ITF.EnterReturnsTrue;
  return flags;
}

function _renderRecessedTextInput(ImGuiObj, id, queryOrVar, hint, opts, showSearchIcon) {
  if (!ImGuiObj) return { changed: false, value: '' };
  const o = _asOpts(opts);
  const rawId = String(id || (showSearchIcon ? '##search' : '##input'));
  const searchId = rawId.includes('##') ? rawId : _pk('##', rawId);
  const isVarObj = queryOrVar && typeof queryOrVar === 'object';
  let cur = String(isVarObj ? (queryOrVar.value ?? '') : (queryOrVar ?? ''));
  let changed = false;

  if (!showSearchIcon) _drawRecessedInputLabel(ImGuiObj, o);

  const dl = getWindowDrawListSafe(ImGuiObj);
  const w = Number(o.width) > 0 ? Number(o.width) : getEffectiveAvailWidth(ImGuiObj, 220);
  const frameH = typeof ImGuiObj.getFrameHeight === 'function' ? ImGuiObj.getFrameHeight() : 22;
  const h = frameH + 4;
  const hasText = cur.length > 0;
  const iconSpace = showSearchIcon ? 24 : 8;
  const clearSpace = hasText && o.clearable !== false && !o.readOnly ? 22 : 6;
  const toneRgba = resolveToneColor(o.tone || 'gold', PALETTE.gold);

  if (
    dl &&
    typeof ImGuiObj.getCursorScreenPos === 'function' &&
    typeof ImGuiObj.setCursorScreenPos === 'function' &&
    typeof dl.addRectFilled === 'function'
  ) {
    const pos = _cursorPos(ImGuiObj);
    const actKey = _pk('srch_act_', searchId);
    const prevActive = _animStore.get(actKey) || 0;
    const fAnim = animStep(_pk('srch_f_', searchId), prevActive, 18, ImGuiObj);

    _paintRecessedInputChrome(dl, pos, w, h, toneRgba, fAnim, showSearchIcon);

    const mv =
      isVarObj && queryOrVar instanceof (ImGuiObj.MutableVariable || Function)
        ? queryOrVar
        : getCachedMV(ImGuiObj, _pk('srch_mv_', searchId), cur);

    _setCursor(ImGuiObj, pos.x + iconSpace, pos.y + 2);
    const hasPushW = typeof ImGuiObj.pushItemWidth === 'function' && typeof ImGuiObj.popItemWidth === 'function';
    if (hasPushW) ImGuiObj.pushItemWidth(Math.max(28, w - iconSpace - clearSpace));

    let pushedCol = 0;
    if (typeof ImGuiObj.pushStyleColor === 'function') {
      if (ImGuiObj.Col?.FrameBg !== undefined) {
        ImGuiObj.pushStyleColor(ImGuiObj.Col.FrameBg, _ZERO_RGBA);
        pushedCol++;
      }
      if (ImGuiObj.Col?.Border !== undefined) {
        ImGuiObj.pushStyleColor(ImGuiObj.Col.Border, _ZERO_RGBA);
        pushedCol++;
      }
    }
    let isFocused;
    try {
      const flags = _resolveRecessedInputFlags(ImGuiObj, o);
      const edited =
        typeof ImGuiObj.inputTextWithHint === 'function'
          ? ImGuiObj.inputTextWithHint(searchId, mv, rawDrawText(hint), flags)
          : typeof ImGuiObj.inputText === 'function'
            ? ImGuiObj.inputText(searchId, mv, flags)
            : false;
      if (edited) {
        cur = String(mv.value ?? '');
        changed = true;
      }
      isFocused =
        (typeof ImGuiObj.isItemActive === 'function' && ImGuiObj.isItemActive()) ||
        (typeof ImGuiObj.isItemFocused === 'function' && ImGuiObj.isItemFocused());
      uiTooltip(ImGuiObj, o.help || o.tooltip);
    } finally {
      if (pushedCol > 0) ImGuiObj.popStyleColor(pushedCol);
      if (hasPushW) ImGuiObj.popItemWidth();
    }
    _setAnimBounded(actKey, isFocused ? 1 : 0);

    if (hasText && o.clearable !== false && !o.readOnly) {
      if (_drawRecessedClearButton(ImGuiObj, dl, searchId, pos, w, h, toneRgba, mv)) {
        cur = '';
        changed = true;
      }
    }

    _setCursor(ImGuiObj, pos.x, pos.y);
    safeDummy(ImGuiObj, w, h + 2);

    if (changed) {
      if (isVarObj) queryOrVar.value = cur;
      if (typeof o.onChange === 'function') o.onChange(cur);
    }
    return { changed, value: cur };
  }

  const mv = getCachedMV(ImGuiObj, _pk('srch_fb_', searchId), cur);
  if (typeof ImGuiObj.inputTextWithHint === 'function' && ImGuiObj.inputTextWithHint(searchId, mv, rawDrawText(hint))) {
    cur = String(mv.value ?? '');
    changed = true;
    if (isVarObj) queryOrVar.value = cur;
    if (typeof o.onChange === 'function') o.onChange(cur);
  }
  return { changed, value: cur };
}

export function uiSearchBox(ImGuiObj, id, queryOrVar, hint = 'Search...', opts = {}) {
  return _renderRecessedTextInput(ImGuiObj, id, queryOrVar, hint, opts, true);
}

export function uiTextInput(ImGuiObj, id, valOrVar, hint = '', opts = {}) {
  return _renderRecessedTextInput(ImGuiObj, id, valOrVar, hint, opts, false);
}

const _sparkThPts = [
  { x: 0, y: 0 },
  { x: 0, y: 0 },
];
function _drawSparklineThresholds(ImGuiObj, dl, thresholds, lo, hi, pos, pMax, padX, baseY, plotH) {
  if (thresholds.length === 0 || typeof dl.addLine !== 'function') return;
  for (let i = 0; i < thresholds.length; i++) {
    const th = thresholds[i];
    if (!th || !Number.isFinite(Number(th.value))) continue;
    const tv = Number(th.value);
    if (tv < lo || tv > hi) continue;
    const tNorm = Math.max(0, Math.min(1, (tv - lo) / (hi - lo)));
    const ty = baseY - tNorm * plotH;
    const tCol =
      typeof th.col === 'number'
        ? th.col >>> 0
        : colorToU32(resolveToneColor(th.col || th.tone || 'amber', PALETTE.amber));
    _sparkThPts[0].x = pos.x + padX;
    _sparkThPts[0].y = ty;
    _sparkThPts[1].x = pMax.x - padX;
    _sparkThPts[1].y = ty;
    drawDashedPolylineAA(dl, _sparkThPts, withAlphaU32(tCol, 0.78), 1.2, 5, 3, 0, false);
    if (th.label && typeof dl.addText === 'function') {
      const thTxt = rawDrawText(th.label);
      const thSz = measureText(ImGuiObj, thTxt);
      const ly = Math.max(pos.y + 1, Math.min(baseY - thSz.y, ty - thSz.y - 1));
      dl.addText(thTxt, _tv(0, pos.x + padX + 2, ly), withAlphaU32(tCol, 0.94));
    }
  }
}

function _drawSparklineHoverScrub(ImGuiObj, dl, samples, pts, ctx) {
  const { o, pos, pMax, padX, padTop, plotW, baseY, sMin, sMax, sSum, unit, decimals } = ctx;
  const n = samples.length;
  const hovered =
    o.interactive !== false &&
    (typeof ImGuiObj.isItemHovered === 'function'
      ? !!ImGuiObj.isItemHovered()
      : typeof ImGuiObj.isMouseHoveringRect === 'function' && ImGuiObj.isMouseHoveringRect(pos, pMax));
  if (!hovered || typeof ImGuiObj.getMousePos !== 'function') return;
  const mPos = ImGuiObj.getMousePos();
  if (!mPos || !Number.isFinite(mPos.x)) return;

  const fracX = Math.max(0, Math.min(1, (mPos.x - (pos.x + padX)) / plotW));
  const idx = Math.max(0, Math.min(n - 1, Math.round(fracX * (n - 1))));
  const sPt = pts[idx];
  const sVal = Number(samples[idx]) || 0;
  if (typeof dl.addLine === 'function') {
    dl.addLine(_tv(0, sPt.x, pos.y + padTop), _tv(1, sPt.x, baseY), withAlphaRgba(PALETTE.goldBright, 0.65), 1.0);
  }
  if (typeof dl.addCircleFilled === 'function') {
    dl.addCircleFilled(sPt, 3.6, colorToU32(PALETTE.goldBright), 12);
  }
  if (typeof ImGuiObj.setTooltip === 'function') {
    const avg = sSum / n;
    const tip =
      typeof o.formatTooltip === 'function'
        ? String(o.formatTooltip(sVal, idx, { min: sMin, max: sMax, avg }))
        : `${o.label ? `${o.label} ` : ''}#${idx + 1}/${n}: ${sVal.toFixed(decimals)}${unit}\nMin ${sMin.toFixed(decimals)}${unit} | Avg ${avg.toFixed(decimals)}${unit} | Max ${sMax.toFixed(decimals)}${unit}`;
    ImGuiObj.setTooltip(escImGui(tip));
  }
}

const _sparkPts = [];
const SPARK_PTS_POOL_MAX = 1024;
const _sparkCtx = {
  o: null,
  pos: _NULL_POS,
  pMax: _NULL_POS,
  padX: 0,
  padTop: 0,
  plotW: 1,
  baseY: 0,
  sMin: 0,
  sMax: 0,
  sSum: 0,
  unit: '',
  decimals: 0,
};
const _sparkPMax = { x: 0, y: 0 };
const _sparkValTxtCache = new Map();
function _sparkValTxt(id, v, decimals, unit) {
  const key = id === undefined || id === null ? '' : id;
  let rec = _sparkValTxtCache.get(key);
  if (rec === undefined) {
    if (_sparkValTxtCache.size >= 256) _sparkValTxtCache.clear();
    rec = { v: NaN, decimals: -1, unit: '', str: '' };
    _sparkValTxtCache.set(key, rec);
  }
  if (rec.v !== v || rec.decimals !== decimals || rec.unit !== unit) {
    rec.v = v;
    rec.decimals = decimals;
    rec.unit = unit;
    rec.str = `${v.toFixed(decimals)}${unit}`;
  }
  return rec.str;
}
const _sparkQuadP2 = { x: 0, y: 0 };
const _sparkQuadP3 = { x: 0, y: 0 };

export function uiSparkline(ImGuiObj, id, samples = [], opts = {}) {
  if (!ImGuiObj) return;
  const o = _asOpts(opts);
  const dl = getWindowDrawListSafe(ImGuiObj);
  const w = Number(o.width) > 0 ? Number(o.width) : getEffectiveAvailWidth(ImGuiObj, 200);
  const h = Number(o.height) > 0 ? Number(o.height) : 44;
  const colTuple = resolveToneColor(o.tone || 'info', PALETTE.cyan);

  if (!dl || typeof ImGuiObj.getCursorScreenPos !== 'function' || typeof ImGuiObj.dummy !== 'function') {
    return;
  }

  const pos = ImGuiObj.getCursorScreenPos();
  if (o.interactive !== false && typeof ImGuiObj.invisibleButton === 'function') {
    safeInvisibleButton(ImGuiObj, _pk('##spark_', String(id || 'plot')), w, h);
  } else {
    safeDummy(ImGuiObj, w, h);
  }
  const pMax = _sparkPMax;
  pMax.x = pos.x + w;
  pMax.y = pos.y + h;

  if (typeof dl.addRectFilled === 'function') {
    dl.addRectFilled(pos, pMax, colorToU32(PALETTE.bgWell), 5);
  }
  if (typeof dl.addRect === 'function') {
    dl.addRect(pos, pMax, colorToU32(PALETTE.border), 5);
  }
  if (typeof dl.addLine === 'function') {
    const midY = pos.y + h * 0.5;
    dl.addLine(_tv(0, pos.x + 2, midY), _tv(1, pMax.x - 2, midY), withAlphaRgba(PALETTE.border, 0.35), 1.0);
  }

  const n = Array.isArray(samples) ? samples.length : 0;
  if (n >= 2) {
    let lo = o.min !== undefined ? Number(o.min) : Infinity;
    let hi = o.max !== undefined ? Number(o.max) : -Infinity;
    let sMin = Infinity;
    let sMax = -Infinity;
    let sSum = 0;
    for (let i = 0; i < n; i++) {
      const rawV = Number(samples[i]);
      const v = Number.isFinite(rawV) ? rawV : 0;
      if (v < sMin) sMin = v;
      if (v > sMax) sMax = v;
      sSum += v;
    }
    if (!Number.isFinite(lo)) lo = sMin;
    if (!Number.isFinite(hi)) hi = sMax;
    const thresholds = Array.isArray(o.thresholds) ? o.thresholds : [];
    if (o.includeThresholdsInRange && thresholds.length > 0) {
      for (let i = 0; i < thresholds.length; i++) {
        const tv = Number(thresholds[i]?.value);
        if (!Number.isFinite(tv)) continue;
        if (tv < lo) lo = tv;
        if (tv > hi) hi = tv;
      }
    }
    if (hi - lo < 1e-5) hi = lo + 1;

    const padX = 4;
    const padTop = o.label ? 15 : 6;
    const padBot = 4;
    const plotW = Math.max(1, w - padX * 2);
    const plotH = Math.max(1, h - padTop - padBot);
    const baseY = pMax.y - padBot;

    const pts = n <= SPARK_PTS_POOL_MAX ? _sparkPts : new Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const rawVal = Number(samples[i]);
      const val = Number.isFinite(rawVal) ? rawVal : lo;
      const norm = Math.max(0, Math.min(1, (val - lo) / (hi - lo)));
      let p = pts[i];
      if (p === undefined) {
        p = { x: 0, y: 0 };
        pts[i] = p;
      }
      p.x = pos.x + padX + t * plotW;
      p.y = baseY - norm * plotH;
    }

    if (typeof dl.addQuadFilled === 'function') {
      const fillCol = withAlphaRgba(colTuple, 0.16);
      for (let i = 0; i < n - 1; i++) {
        const p0 = pts[i];
        const p1 = pts[i + 1];
        _sparkQuadP2.x = p1.x;
        _sparkQuadP2.y = baseY;
        _sparkQuadP3.x = p0.x;
        _sparkQuadP3.y = baseY;
        dl.addQuadFilled(p0, p1, _sparkQuadP2, _sparkQuadP3, fillCol);
      }
    }

    _drawSparklineThresholds(ImGuiObj, dl, thresholds, lo, hi, pos, pMax, padX, baseY, plotH);

    const lineCol = withAlphaRgba(colTuple, 0.96);
    if (typeof dl.addLine === 'function') {
      for (let i = 0; i < n - 1; i++) {
        dl.addLine(pts[i], pts[i + 1], lineCol, 1.6);
      }
    }

    if (typeof dl.addCircleFilled === 'function') {
      const last = pts[n - 1];
      dl.addCircleFilled(last, 4.2, withAlphaRgba(colTuple, 0.28), 12);
      dl.addCircleFilled(last, 2.0, colorToU32(PALETTE.textPrimary), 10);
    }

    const unit = o.unit ? String(o.unit) : '';
    const decimals = o.decimals !== undefined ? o.decimals | 0 : unit === 'ms' || unit === '%' ? 1 : 0;

    const ctx = _sparkCtx;
    ctx.o = o;
    ctx.pos = pos;
    ctx.pMax = pMax;
    ctx.padX = padX;
    ctx.padTop = padTop;
    ctx.plotW = plotW;
    ctx.baseY = baseY;
    ctx.sMin = sMin;
    ctx.sMax = sMax;
    ctx.sSum = sSum;
    ctx.unit = unit;
    ctx.decimals = decimals;
    _drawSparklineHoverScrub(ImGuiObj, dl, samples, pts, ctx);
    ctx.o = null;
    ctx.pos = _NULL_POS;

    if (typeof dl.addText === 'function') {
      const valTxt = _sparkValTxt(id, Number(samples[n - 1]) || 0, decimals, unit);
      const vSz = measureText(ImGuiObj, valTxt);
      dl.addText(valTxt, _tv(0, pMax.x - vSz.x - 6, pos.y + 2), lineCol);
    }
  }

  if (o.label && typeof dl.addText === 'function') {
    const fitLbl = fitTextToWidth(ImGuiObj, o.label, Math.max(30, w - 64));
    dl.addText(fitLbl, _tv(0, pos.x + 6, pos.y + 2), colorToU32(PALETTE.textMuted));
  }
}

export function uiSpinner(ImGuiObj, _id, opts = {}) {
  if (!ImGuiObj) return;
  const o = _asOpts(opts);
  const dl = o.drawList || getWindowDrawListSafe(ImGuiObj);
  const r = Math.max(5, Number(o.radius) || 9);
  const thick = Math.max(1.5, Number(o.thickness) || 2.0);
  const colTuple = resolveToneColor(o.tone || 'gold', PALETTE.gold);

  let center = o.center || null;
  if (!center) {
    if (typeof ImGuiObj.getCursorScreenPos !== 'function' || typeof ImGuiObj.dummy !== 'function') return;
    const pos = ImGuiObj.getCursorScreenPos();
    const box = (r + 2) * 2;
    safeDummy(ImGuiObj, box, box);
    center = { x: pos.x + r + 2, y: pos.y + r + 2 };
    if (o.inline && typeof ImGuiObj.sameLine === 'function') {
      ImGuiObj.sameLine(0, 6);
    }
  }

  if (
    !dl ||
    typeof dl.pathClear !== 'function' ||
    typeof dl.pathArcTo !== 'function' ||
    typeof dl.pathStroke !== 'function'
  ) {
    return;
  }

  const time = typeof ImGuiObj.getTime === 'function' ? ImGuiObj.getTime() : Date.now() * 0.001;
  const speed = Number(o.speed) > 0 ? Number(o.speed) : 3.2;
  const a0 = time * speed;
  const sweep = Math.PI * (1.05 + 0.35 * Math.sin(time * 2.2));

  dl.pathClear();
  dl.pathArcTo(center, r, 0, Math.PI * 2, 20);
  dl.pathStroke(withAlphaRgba(colTuple, 0.16), 0, thick);

  dl.pathClear();
  dl.pathArcTo(center, r, a0, a0 + sweep, 16);
  dl.pathStroke(withAlphaRgba(colTuple, 0.96), 0, thick);

  if (r >= 8) {
    const b0 = -time * speed * 1.35;
    dl.pathClear();
    dl.pathArcTo(center, r * 0.56, b0, b0 + Math.PI * 0.95, 12);
    dl.pathStroke(withAlphaRgba(PALETTE.cyan, 0.8), 0, Math.max(1.2, thick * 0.75));
  }
}

const _hudResetTargets = new Map();

function _finiteOr(v, fallback) {
  if (v === null || v === undefined || v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function _seedSortColId(state, normCols) {
  const di = state.colIdx >= 0 && state.colIdx < normCols.length ? state.colIdx : 0;
  state.colIdx = di;
  state.colId = normCols[di]?.id ?? '';
}

export function resetHudBarPosition(id = '', pos = { x: 20, y: 14 }) {
  const key = id ? `##runic_hud_${String(id)}` : '##runic_hud_strip_drag';
  _hudResetTargets.set(key, {
    x: _finiteOr(pos?.x, 20),
    y: _finiteOr(pos?.y, 14),
  });
}

function _isHudBarUserDragged(ImGuiObj) {
  if (typeof ImGuiObj.isMouseDragging !== 'function') return true;
  const mouseDragOrDrop =
    ImGuiObj.isMouseDragging(MOUSE_BTN.LEFT) ||
    (typeof ImGuiObj.isMouseReleased === 'function' && ImGuiObj.isMouseReleased(MOUSE_BTN.LEFT));
  if (!mouseDragOrDrop) return false;
  const hasHov = typeof ImGuiObj.isWindowHovered === 'function';
  const hasFoc = typeof ImGuiObj.isWindowFocused === 'function';
  if (!hasHov && !hasFoc) return true;
  return Boolean((hasHov && ImGuiObj.isWindowHovered()) || (hasFoc && ImGuiObj.isWindowFocused()));
}

const _hudSegScratch = [];
const _hudPMax = { x: 0, y: 0 };
const _hudVA = { x: 0, y: 0 };
const _hudVB = { x: 0, y: 0 };
const _hudSpinCenter = { x: 0, y: 0 };
const _hudSpinOpts = { drawList: null, center: _hudSpinCenter, radius: 6, thickness: 1.8, tone: 'gold' };
const _hudOrigin = { x: 0, y: 0 };
const _hudClampPos = { x: 0, y: 0 };
const _hudSize = { x: 0, y: 0 };
const _hudLayout = {
  totalW: 0,
  h: 0,
  lineH: 0,
  padX: 0,
  sepGap: 0,
  gripW: 0,
  locked: true,
  spinner: false,
  spinnerTone: 'gold',
};
let _hudMeasuredSegCount = 0;
function _hv(v, x, y) {
  v.x = x;
  v.y = y;
  return v;
}

function _paintHudCapsule(ImGuiObj, drawList, orig, segCount, layout) {
  if (!drawList || typeof drawList.addRectFilled !== 'function' || typeof drawList.addText !== 'function') {
    return;
  }
  const { totalW, h, lineH, padX, sepGap, gripW, locked, spinner, spinnerTone } = layout;
  const pMax = _hv(_hudPMax, orig.x + totalW, orig.y + h);
  drawList.addRectFilled(
    orig,
    pMax,
    colorToU32(PALETTE.bgObsidian[0], PALETTE.bgObsidian[1], PALETTE.bgObsidian[2], 0.88),
    h * 0.5
  );
  if (typeof drawList.addRect === 'function') {
    drawList.addRect(
      orig,
      pMax,
      locked ? colorToU32(PALETTE.border) : withAlphaRgba(PALETTE.gold, 0.95),
      h * 0.5,
      0,
      locked ? 1.0 : 1.5
    );
  }

  let cx = orig.x + padX;
  const ty = orig.y + (h - lineH) * 0.5;

  if (!locked && typeof drawList.addCircleFilled === 'function') {
    const gripCol = withAlphaRgba(PALETTE.gold, 0.85);
    const midY = orig.y + h * 0.5;
    for (let row = -1; row <= 1; row++) {
      drawList.addCircleFilled(_hv(_hudVA, cx + 2, midY + row * 4), 1.25, gripCol, 6);
      drawList.addCircleFilled(_hv(_hudVA, cx + 6, midY + row * 4), 1.25, gripCol, 6);
    }
    cx += gripW;
  }

  if (spinner) {
    _hudSpinOpts.drawList = drawList;
    _hv(_hudSpinCenter, cx + 6, orig.y + h * 0.5);
    _hudSpinOpts.tone = spinnerTone || 'gold';
    uiSpinner(ImGuiObj, 'hud_spin', _hudSpinOpts);
    _hudSpinOpts.drawList = null;
    cx += 20;
  }

  for (let i = 0; i < segCount; i++) {
    const m = _hudSegScratch[i];
    const s = m.seg;
    if (i > 0) {
      const divX = cx + sepGap * 0.5 - 1;
      if (typeof drawList.addLine === 'function') {
        drawList.addLine(_hv(_hudVA, divX, orig.y + 5), _hv(_hudVB, divX, pMax.y - 5), colorToU32(PALETTE.border), 1.0);
      }
      cx += sepGap;
    }
    if (s.dotTone && typeof drawList.addCircleFilled === 'function') {
      const dotCol = resolveToneColor(s.dotTone, PALETTE.emerald);
      drawList.addCircleFilled(_hv(_hudVA, cx + 3, orig.y + h * 0.5), 3.0, withAlphaRgba(dotCol, 0.96), 10);
      cx += 10;
    }
    if (m.lRaw) {
      drawList.addText(m.lRaw, _hv(_hudVA, cx, ty), colorToU32(PALETTE.textMuted));
      cx += m.lW + 5;
    }
    const vCol = s.tone
      ? withAlphaRgba(resolveToneColor(s.tone, PALETTE.textPrimary), 1.0)
      : colorToU32(PALETTE.textPrimary);
    drawList.addText(m.vRaw, _hv(_hudVA, cx, ty), vCol);
    cx += m.vW;

    if (typeof s.ratio === 'number') {
      const bx = cx + 6;
      const bw = 26;
      const bh = 5;
      const by = orig.y + (h - bh) * 0.5;
      const rClamped = Math.max(0, Math.min(1, s.ratio));
      drawList.addRectFilled(_hv(_hudVA, bx, by), _hv(_hudVB, bx + bw, by + bh), colorToU32(PALETTE.bgWell), 2.5);
      if (rClamped > 0.01) {
        drawList.addRectFilled(_hv(_hudVA, bx, by), _hv(_hudVB, bx + bw * rClamped, by + bh), vCol, 2.5);
      }
      cx += 36;
    }
  }
}

function _measureHudSegments(ImGuiObj, segments, baseW, sepGap) {
  let totalW = baseW;
  let segCount = 0;
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    if (!s) continue;
    if (segCount > 0) totalW += sepGap;
    if (s.dotTone) totalW += 10;
    const lRaw = s.label ? rawDrawText(s.label) : '';
    const lW = lRaw ? measureText(ImGuiObj, lRaw).x : 0;
    if (lRaw) totalW += lW + 5;
    const vRaw = rawDrawText(s.value ?? '');
    const vW = measureText(ImGuiObj, vRaw).x;
    totalW += vW;
    if (typeof s.ratio === 'number') totalW += 36;
    let slot = _hudSegScratch[segCount];
    if (!slot) {
      slot = { seg: s, lRaw, lW, vRaw, vW };
      _hudSegScratch[segCount] = slot;
    } else {
      slot.seg = s;
      slot.lRaw = lRaw;
      slot.lW = lW;
      slot.vRaw = vRaw;
      slot.vW = vW;
    }
    segCount++;
  }
  _hudMeasuredSegCount = segCount;
  return totalW;
}

export function uiHudBar(ImGuiObj, posState, locked = true, segments = [], opts = {}) {
  const safePos = posState && typeof posState === 'object' ? posState : { x: 20, y: 14 };
  if (!ImGuiObj || !Array.isArray(segments) || segments.length === 0) {
    return { moved: false, x: safePos.x, y: safePos.y };
  }
  const o = _asOpts(opts);
  const winId = o.id ? `##runic_hud_${String(o.id)}` : '##runic_hud_strip_drag';
  const pendingReset = _hudResetTargets.get(winId) || null;
  if (pendingReset) {
    safePos.x = pendingReset.x;
    safePos.y = pendingReset.y;
    _hudResetTargets.delete(winId);
  }

  const lineH = typeof ImGuiObj.getTextLineHeight === 'function' ? ImGuiObj.getTextLineHeight() : 14;
  const h = lineH + 14;
  const padX = 12;
  const sepGap = 16;
  const gripW = locked ? 0 : 14;
  const baseW = padX * 2 + gripW + (o.spinner ? 20 : 0);
  const totalW = _measureHudSegments(ImGuiObj, segments, baseW, sepGap);
  const segCount = _hudMeasuredSegCount;
  const hudLayout = _hudLayout;
  hudLayout.totalW = totalW;
  hudLayout.h = h;
  hudLayout.lineH = lineH;
  hudLayout.padX = padX;
  hudLayout.sepGap = sepGap;
  hudLayout.gripW = gripW;
  hudLayout.locked = locked;
  hudLayout.spinner = Boolean(o.spinner);
  hudLayout.spinnerTone = o.spinnerTone || 'gold';

  let moved = false;
  const clamped = clampWindowToViewport(
    ImGuiObj,
    _hv(_hudClampPos, _finiteOr(safePos.x, 20), _finiteOr(safePos.y, 14)),
    _hv(_hudSize, totalW, h),
    4
  );
  const origin = _hv(_hudOrigin, clamped.x, clamped.y);

  if (locked) {
    const fgDl = typeof ImGuiObj.getForegroundDrawList === 'function' ? ImGuiObj.getForegroundDrawList() : null;
    if (fgDl) _paintHudCapsule(ImGuiObj, fgDl, origin, segCount, hudLayout);
  } else if (typeof ImGuiObj.begin === 'function' && typeof ImGuiObj.end === 'function') {
    const forceAlways = Boolean(pendingReset || o.forcePos || o.forceRelocate);
    if (typeof ImGuiObj.setNextWindowPos === 'function') {
      ImGuiObj.setNextWindowPos(
        origin,
        forceAlways ? (ImGuiObj.Cond?.Always ?? 1) : (ImGuiObj.Cond?.FirstUseEver ?? 4)
      );
    }
    if (typeof ImGuiObj.setNextWindowSize === 'function') {
      ImGuiObj.setNextWindowSize(_hv(_hudSize, totalW, h), ImGuiObj.Cond?.Always ?? 1);
    }
    const WF = ImGuiObj.WindowFlags || {};
    const flags =
      (WF.NoDecoration ?? 43) |
      (WF.NoBackground ?? 128) |
      (WF.NoSavedSettings ?? 256) |
      (WF.NoFocusOnAppearing ?? 4096) |
      (WF.NoBringToFrontOnFocus ?? 8192) |
      (WF.NoNav ?? 786432);

    const visible = ImGuiObj.begin(winId, null, flags);
    try {
      if (typeof ImGuiObj.getWindowPos === 'function' && !forceAlways) {
        const wPos = ImGuiObj.getWindowPos();
        if (
          wPos &&
          _isHudBarUserDragged(ImGuiObj) &&
          (Math.abs(wPos.x - safePos.x) > 0.5 || Math.abs(wPos.y - safePos.y) > 0.5)
        ) {
          safePos.x = Math.round(wPos.x);
          safePos.y = Math.round(wPos.y);
          moved = true;
        }
        if (wPos) _hv(origin, wPos.x, wPos.y);
      } else if (pendingReset) {
        moved = true;
      }
      if (visible) {
        if (typeof ImGuiObj.setCursorScreenPos === 'function') {
          ImGuiObj.setCursorScreenPos(origin);
        }
        if (typeof ImGuiObj.dummy === 'function') {
          safeDummy(ImGuiObj, totalW, h);
        }
        const winDl = getWindowDrawListSafe(ImGuiObj);
        _paintHudCapsule(ImGuiObj, winDl, origin, segCount, hudLayout);
      }
    } finally {
      ImGuiObj.end();
    }
  }

  return { moved, x: origin.x, y: origin.y, width: totalW, height: h };
}

export function fuzzyMatchScore(pattern, candidate) {
  const pat = String(pattern || '')
    .trim()
    .toLowerCase();
  const src = String(candidate || '');
  if (!pat) return { matched: true, score: 0, indices: [] };
  const low = src.toLowerCase();

  const indices = [];
  let pIdx = 0;
  let score = 0;
  let prevMatch = -2;

  for (let i = 0; i < low.length && pIdx < pat.length; i++) {
    if (low[i] === pat[pIdx]) {
      indices.push(i);
      if (i === prevMatch + 1) score += 14;
      if (i === 0 || _RX_H5.test(low[i - 1])) score += 18;
      else score += 5;
      prevMatch = i;
      pIdx++;
    }
  }
  if (pIdx < pat.length) return { matched: false, score: -1, indices: [] };
  score -= Math.min(20, Math.max(0, src.length - pat.length) * 0.25);
  return { matched: true, score, indices };
}

export function runPaletteAction(entry) {
  if (!entry || typeof entry.action !== 'function') return false;
  try {
    entry.action();
    return true;
  } catch (e) {
    try {
      const title = String(entry.title || entry.id || 'command');
      const msg = String((e && e.message) || e);
      console.error('[Palette] ' + title + ' failed: ' + msg);
      pushToast('Command failed', title + ': ' + msg.slice(0, 160), 'crimson', 4.0);
    } catch (_) {}
    return false;
  }
}

export function uiCommandPalette(ImGuiObj, state, entries = [], opts = {}) {
  if (!ImGuiObj || !state || !state.open) return false;
  const o = _asOpts(opts);
  const vp = typeof ImGuiObj.getMainViewport === 'function' ? ImGuiObj.getMainViewport() : null;
  const workPos = vp?.workPos || { x: 0, y: 0 };
  const workSize = vp?.workSize || { x: 1280, y: 720 };
  const winW = Math.min(540, Math.max(340, Math.round(workSize.x * 0.42)));
  const winH = Math.min(350, Math.max(180, workSize.y - 40));
  const rawWinX = workPos.x + Math.round((workSize.x - winW) * 0.5);
  const rawWinY = workPos.y + Math.max(40, Math.round(workSize.y * 0.14));
  const clampedPal = clampWindowToViewport(ImGuiObj, { x: rawWinX, y: rawWinY }, { x: winW, y: winH });
  const winX = clampedPal.x;
  const winY = clampedPal.y;

  const bgDl = typeof ImGuiObj.getBackgroundDrawList === 'function' ? ImGuiObj.getBackgroundDrawList() : null;
  if (bgDl && typeof bgDl.addRectFilled === 'function') {
    bgDl.addRectFilled(workPos, { x: workPos.x + workSize.x, y: workPos.y + workSize.y }, rgba(4, 6, 10, 120), 0);
  }

  const openedThisFrame = !!state.justOpened;
  if (openedThisFrame && typeof ImGuiObj.setNextWindowFocus === 'function') {
    ImGuiObj.setNextWindowFocus();
  }
  if (typeof ImGuiObj.setNextWindowPos === 'function') {
    ImGuiObj.setNextWindowPos({ x: winX, y: winY }, ImGuiObj.Cond?.Always ?? 1);
  }
  if (typeof ImGuiObj.setNextWindowSize === 'function') {
    ImGuiObj.setNextWindowSize({ x: winW, y: winH }, ImGuiObj.Cond?.Always ?? 1);
  }

  const WF = ImGuiObj.WindowFlags || {};
  const flags =
    (WF.NoTitleBar ?? 1) | (WF.NoResize ?? 2) | (WF.NoMove ?? 4) | (WF.NoCollapse ?? 32) | (WF.NoSavedSettings ?? 256);

  let executed = false;
  withTheme(ImGuiObj, () => {
    withWindow(ImGuiObj, '##RunicCommandPalette', null, flags, () => {
      if (
        !openedThisFrame &&
        typeof ImGuiObj.isMouseClicked === 'function' &&
        ImGuiObj.isMouseClicked(MOUSE_BTN.LEFT)
      ) {
        const hoveredFlags = ImGuiObj.HoveredFlags?.RootAndChildWindows ?? 3;
        const winHovered =
          typeof ImGuiObj.isWindowHovered === 'function' ? !!ImGuiObj.isWindowHovered(hoveredFlags) : true;
        if (!winHovered) {
          state.open = false;
          return;
        }
      }

      gradientHeaderBar(ImGuiObj, o.title || 'Runic Command Palette', {
        tone: 'gold',
        badge: state.query ? 'ESC CLEAR' : 'ESC CLOSE',
        badgeTone: 'muted',
        height: 28,
      });

      if (state.justOpened && typeof ImGuiObj.setKeyboardFocusHere === 'function') {
        ImGuiObj.setKeyboardFocusHere(0);
        state.justOpened = false;
      }

      const hadQueryBeforeInput = Boolean(state.query && state.query.length > 0);
      const srch = uiSearchBox(
        ImGuiObj,
        '##cmd_pal_q',
        state.query || '',
        'Type a plugin, preset, tab, theme, or command...',
        { escapeClearsAll: false }
      );
      if (srch.changed) {
        state.query = srch.value;
        state.selectedIdx = 0;
      }

      const ranked = [];
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        if (!e || !e.title) continue;
        const hay = e.category ? `${e.category}: ${e.title}` : e.title;
        const m = fuzzyMatchScore(state.query, hay);
        if (m.matched) {
          ranked.push({ entry: e, text: hay, score: m.score, indices: m.indices });
        }
      }
      if (state.query && state.query.trim()) {
        ranked.sort((a, b) => b.score - a.score);
      }

      const count = ranked.length;
      state.selectedIdx = count > 0 ? Math.max(0, Math.min(count - 1, state.selectedIdx | 0)) : 0;

      let navMoved = false;
      const KeyEnum = ImGuiObj.Key || {};
      if (typeof ImGuiObj.isKeyPressed === 'function') {
        if (KeyEnum.Escape !== undefined && ImGuiObj.isKeyPressed(KeyEnum.Escape, false)) {
          if (hadQueryBeforeInput || (state.query && state.query.length > 0)) {
            state.query = '';
            state.selectedIdx = 0;
            state.justOpened = true;
          } else {
            state.open = false;
            return;
          }
        }
        if (count > 0 && KeyEnum.DownArrow !== undefined && ImGuiObj.isKeyPressed(KeyEnum.DownArrow, true)) {
          state.selectedIdx = (state.selectedIdx + 1) % count;
          navMoved = true;
        }
        if (count > 0 && KeyEnum.UpArrow !== undefined && ImGuiObj.isKeyPressed(KeyEnum.UpArrow, true)) {
          state.selectedIdx = (state.selectedIdx - 1 + count) % count;
          navMoved = true;
        }
        const enterPressed =
          (KeyEnum.Enter !== undefined && ImGuiObj.isKeyPressed(KeyEnum.Enter, false)) ||
          (KeyEnum.KeypadEnter !== undefined && ImGuiObj.isKeyPressed(KeyEnum.KeypadEnter, false));
        if (count > 0 && enterPressed) {
          const pick = ranked[state.selectedIdx]?.entry;
          state.open = false;
          if (runPaletteAction(pick)) executed = true;
          return;
        }
      }

      const md = ImGuiObj.io?.mouseDelta;
      const mouseMoved = !md || Math.abs(Number(md.x) || 0) + Math.abs(Number(md.y) || 0) > 0.5;
      const childFlags = ImGuiObj.ChildFlags?.Border ?? 1;
      withChild(ImGuiObj, '##cmd_pal_results', 0, 0, childFlags, 0, () => {
        if (count === 0) {
          if (typeof ImGuiObj.textDisabled === 'function') {
            ImGuiObj.textDisabled('No matching commands.');
          }
          return;
        }
        const dl = getWindowDrawListSafe(ImGuiObj);
        const rowH = 28;
        const lineH = typeof ImGuiObj.getTextLineHeight === 'function' ? ImGuiObj.getTextLineHeight() : 14;

        for (let i = 0; i < count; i++) {
          const item = ranked[i];
          const isSel = i === state.selectedIdx;
          const w = getEffectiveAvailWidth(ImGuiObj, winW - 36);

          if (
            dl &&
            typeof ImGuiObj.invisibleButton === 'function' &&
            typeof ImGuiObj.getCursorScreenPos === 'function'
          ) {
            const pos = ImGuiObj.getCursorScreenPos();
            const clicked = safeInvisibleButton(ImGuiObj, `##cp_row_${i}`, w, rowH);
            if (isSel && navMoved && typeof ImGuiObj.setScrollHereY === 'function') {
              ImGuiObj.setScrollHereY(0.5);
            }
            const hov = typeof ImGuiObj.isItemHovered === 'function' && ImGuiObj.isItemHovered();
            if (hov && !navMoved && mouseMoved) state.selectedIdx = i;

            if (isSel || hov) {
              dl.addRectFilled(
                pos,
                { x: pos.x + w, y: pos.y + rowH },
                isSel ? withAlphaRgba(PALETTE.gold, 0.18) : colorToU32(PALETTE.bgElevated),
                4
              );
              if (isSel) {
                dl.addRectFilled(
                  { x: pos.x, y: pos.y + 4 },
                  { x: pos.x + 3, y: pos.y + rowH - 4 },
                  withAlphaRgba(PALETTE.gold, 0.95),
                  1.5
                );
              }
            }

            const matchSet = new Set(item.indices);
            const ty = pos.y + (rowH - lineH) * 0.5;
            let tx = pos.x + 10;
            const maxTextRight = pos.x + w - (item.entry.badge ? 76 : 12);
            const disp = fitTextToWidth(ImGuiObj, item.text, Math.max(40, maxTextRight - tx));

            if (!state.query || matchSet.size === 0) {
              dl.addText(disp, { x: tx, y: ty }, colorToU32(isSel ? PALETTE.textPrimary : PALETTE.textSecondary));
            } else {
              let segStart = 0;
              let segMatch = matchSet.has(0);
              for (let c = 1; c <= disp.length; c++) {
                const mHere = c < disp.length ? matchSet.has(c) : !segMatch;
                if (mHere !== segMatch || c === disp.length) {
                  const chunk = disp.slice(segStart, c);
                  if (chunk) {
                    const col = segMatch
                      ? withAlphaRgba(PALETTE.goldBright, 1.0)
                      : colorToU32(isSel ? PALETTE.textPrimary : PALETTE.textSecondary);
                    dl.addText(chunk, { x: tx, y: ty }, col);
                    tx += measureText(ImGuiObj, chunk).x;
                  }
                  segStart = c;
                  segMatch = mHere;
                }
              }
            }

            if (item.entry.badge) {
              const bRaw = rawDrawText(item.entry.badge);
              const bSz = measureText(ImGuiObj, bRaw);
              const bCol = resolveToneColor(item.entry.tone || 'gold', PALETTE.gold);
              const bw = bSz.x + 12;
              const bh = lineH + 2;
              const bx = pos.x + w - bw - 6;
              const by = pos.y + (rowH - bh) * 0.5;
              dl.addRectFilled({ x: bx, y: by }, { x: bx + bw, y: by + bh }, withAlphaRgba(bCol, 0.18), bh * 0.5);
              dl.addText(bRaw, { x: bx + 6, y: by + 1 }, withAlphaRgba(bCol, 0.96));
            }

            if (clicked) {
              state.open = false;
              if (runPaletteAction(item.entry)) executed = true;
              return;
            }
          } else if (typeof ImGuiObj.selectable === 'function') {
            if (ImGuiObj.selectable(`${rawDrawText(item.text)}##cp_${i}`, isSel)) {
              state.open = false;
              if (runPaletteAction(item.entry)) executed = true;
              return;
            }
          }
        }
      });
    });
  });

  return executed;
}

const MAX_TOASTS = 5;
const _toasts = [];
const _toastHistory = [];
let _lastToastRenderFrame = -1;
const _toastShadowOpts = { layers: 2, spread: 2, alpha: 0.24, offsetY: 2 };

export function pushToast(title, body = '', tone = 'info', durationSec = 4.0) {
  const tStr = rawDrawText(title ?? 'Notice');
  const bStr = rawDrawText(body ?? '');
  const durMs = Math.max(800, (Number(durationSec) > 0 ? Number(durationSec) : 4.0) * 1000);
  const now = Date.now();

  const recent = _toasts.length > 0 ? _toasts[_toasts.length - 1] : null;
  if (recent && recent.title === tStr && recent.body === bStr && now - (recent.lastPushAt || recent.createdAt) < 400) {
    recent.lastPushAt = now;
    recent.expiresAt = now + durMs;
    recent.durationMs = durMs;
    return;
  }

  if (_toasts.length >= MAX_TOASTS) {
    const evicted = _toasts.shift();
    if (evicted) {
      _animStore.delete(`toast_slide_${evicted.id}`);
      _animStore.delete(`toast_y_${evicted.id}`);
    }
  }

  const entry = {
    id: `${now}_${Math.random().toString(36).slice(2, 7)}`,
    title: tStr,
    body: bStr,
    tone: tone || 'info',
    createdAt: now,
    lastPushAt: now,
    durationMs: durMs,
    expiresAt: now + durMs,
  };
  _toasts.push(entry);
  _setAnimBounded(`toast_slide_${entry.id}`, 0);

  _toastHistory.push({ ts: now, title: tStr, body: bStr, tone: entry.tone });
  if (_toastHistory.length > 30) _toastHistory.shift();
}

export function getRecentToasts() {
  return _toastHistory.slice();
}

export function clearToasts() {
  for (let i = 0; i < _toasts.length; i++) {
    _animStore.delete(`toast_slide_${_toasts[i].id}`);
    _animStore.delete(`toast_y_${_toasts[i].id}`);
  }
  _toasts.length = 0;
  _toastHistory.length = 0;
  _lastToastRenderFrame = -1;
}

export function renderToastStack(ImGuiObj) {
  if (!ImGuiObj || _toasts.length === 0) return;

  const frame = typeof ImGuiObj.getFrameCount === 'function' ? ImGuiObj.getFrameCount() : null;
  if (typeof frame === 'number' && Number.isFinite(frame) && frame === _lastToastRenderFrame) {
    return;
  }

  const now = Date.now();
  for (let i = _toasts.length - 1; i >= 0; i--) {
    const t = _toasts[i];
    if (now >= t.expiresAt || now < t.createdAt - 2000) {
      _animStore.delete(`toast_slide_${t.id}`);
      _animStore.delete(`toast_y_${t.id}`);
      _toasts.splice(i, 1);
    }
  }
  if (_toasts.length === 0) return;

  const dl = typeof ImGuiObj.getForegroundDrawList === 'function' ? ImGuiObj.getForegroundDrawList() : null;
  const vp = typeof ImGuiObj.getMainViewport === 'function' ? ImGuiObj.getMainViewport() : null;
  if (!dl || !vp || typeof dl.addRectFilled !== 'function' || typeof dl.addText !== 'function') {
    return;
  }

  if (typeof frame === 'number' && Number.isFinite(frame)) {
    _lastToastRenderFrame = frame;
  }

  const workPos = vp.workPos || { x: 0, y: 0 };
  const workSize = vp.workSize || { x: 1280, y: 720 };
  const margin = 16;
  const gap = 8;
  const toastW = Math.min(300, Math.max(180, (workSize.x ?? 1280) - margin * 2));
  const anchorX = (workPos.x ?? 0) + (workSize.x ?? 1280) - margin;
  const brHudOffset =
    _hudCornerOffsets.bottom_right > 0 && (frame === null || _hudArbitratorFrame === frame)
      ? _hudCornerOffsets.bottom_right
      : 0;
  let cursorY = (workPos.y ?? 0) + (workSize.y ?? 720) - margin - brHudOffset;

  for (let i = _toasts.length - 1; i >= 0; i--) {
    const toast = _toasts[i];
    const ageMs = Math.max(0, now - toast.createdAt);
    const remMs = Math.max(0, toast.expiresAt - now);
    const fadeIn = Math.min(1, ageMs / 180);
    const fadeOut = Math.min(1, remMs / 250);
    const alpha = Math.min(fadeIn, fadeOut);
    const slideOffset = (1 - animStep(_pk('toast_slide_', toast.id), 1, 16, ImGuiObj)) * 36;

    const hasBody = toast.body.length > 0;
    const h = hasBody ? 64 : 40;
    const targetY1 = cursorY;
    cursorY = targetY1 - h - gap;
    const smoothY1 = animStep(_pk('toast_y_', toast.id), targetY1, 18, ImGuiObj);

    const x1 = anchorX + slideOffset;
    const x0 = x1 - toastW;
    const y1 = smoothY1;
    const y0 = y1 - h;

    const colTuple = resolveToneColor(toast.tone, PALETTE.cyan);
    const bgCol = colorToU32(PALETTE.bgObsidian[0], PALETTE.bgObsidian[1], PALETTE.bgObsidian[2], 0.95 * alpha);
    const borderCol = colorToU32(PALETTE.border[0], PALETTE.border[1], PALETTE.border[2], 0.88 * alpha);
    const railCol = withAlphaRgba(colTuple, alpha);

    _toastShadowOpts.alpha = 0.24 * alpha;
    drawDropShadow(dl, x0, y0, x1, y1, 6, _toastShadowOpts);
    dl.addRectFilled({ x: x0, y: y0 }, { x: x1, y: y1 }, bgCol, 6);
    if (typeof dl.addRect === 'function') {
      dl.addRect({ x: x0, y: y0 }, { x: x1, y: y1 }, borderCol, 6);
    }
    dl.addRectFilled({ x: x0, y: y0 + 2 }, { x: x0 + 3.5, y: y1 - 2 }, railCol, 2);

    const canClip = typeof dl.pushClipRect === 'function' && typeof dl.popClipRect === 'function';
    if (canClip) dl.pushClipRect({ x: x0 + 10, y: y0 + 4 }, { x: x1 - 10, y: y1 - 5 }, true);
    try {
      const fitTitle = fitTextToWidth(ImGuiObj, toast.title, toastW - 24);
      dl.addText(
        fitTitle,
        { x: x0 + 12, y: y0 + 7 },
        colorToU32(PALETTE.textPrimary[0], PALETTE.textPrimary[1], PALETTE.textPrimary[2], alpha)
      );

      if (hasBody) {
        if (typeof dl.addRectFilledMultiColor === 'function') {
          dl.addRectFilledMultiColor(
            { x: x0 + 10, y: y0 + 25 },
            { x: x1 - 12, y: y0 + 26 },
            withAlphaRgba(colTuple, 0.55 * alpha),
            colorToU32(colTuple[0], colTuple[1], colTuple[2], 0),
            colorToU32(colTuple[0], colTuple[1], colTuple[2], 0),
            withAlphaRgba(colTuple, 0.55 * alpha)
          );
        }
        const fitBody = fitTextToWidth(ImGuiObj, toast.body, toastW - 24);
        dl.addText(
          fitBody,
          { x: x0 + 12, y: y0 + 31 },
          colorToU32(PALETTE.textSecondary[0], PALETTE.textSecondary[1], PALETTE.textSecondary[2], alpha)
        );
      }
    } finally {
      if (canClip) dl.popClipRect();
    }

    const lifeFrac = Math.max(0, Math.min(1, remMs / Math.max(1, toast.durationMs)));
    dl.addRectFilled(
      { x: x0 + 5, y: y1 - 3 },
      { x: x0 + 5 + (toastW - 10) * lifeFrac, y: y1 - 1 },
      withAlphaRgba(colTuple, 0.85 * alpha),
      1
    );
  }
}

function _srgbToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function _linearToSrgb(c) {
  const v = Math.max(0, Math.min(1, c));
  return v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}

const _oklabA = [0, 0, 0, 0];
const _oklabB = [0, 0, 0, 0];
function _u32ToOklab(col, out) {
  const r = _srgbToLinear((col & 0xff) / 255);
  const g = _srgbToLinear(((col >>> 8) & 0xff) / 255);
  const b = _srgbToLinear(((col >>> 16) & 0xff) / 255);
  const a = ((col >>> 24) & 0xff) / 255;

  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);

  out[0] = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  out[1] = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  out[2] = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  out[3] = a;
  return out;
}

export function lerpOklabU32(colA, colB, t) {
  const k = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 0));
  if (k <= 0) return colA >>> 0;
  if (k >= 1) return colB >>> 0;
  const A = _u32ToOklab(colA >>> 0, _oklabA);
  const B = _u32ToOklab(colB >>> 0, _oklabB);

  const L = A[0] + (B[0] - A[0]) * k;
  const a = A[1] + (B[1] - A[1]) * k;
  const b = A[2] + (B[2] - A[2]) * k;
  const alpha = A[3] + (B[3] - A[3]) * k;

  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  const rLin = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const gLin = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const bLin = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;

  const rb = Math.round(_linearToSrgb(rLin) * 255) & 0xff;
  const gb = Math.round(_linearToSrgb(gLin) * 255) & 0xff;
  const bb = Math.round(_linearToSrgb(bLin) * 255) & 0xff;
  const ab = Math.round(Math.max(0, Math.min(1, alpha)) * 255) & 0xff;
  return ((ab << 24) | (bb << 16) | (gb << 8) | rb) >>> 0;
}

function _hsvToU32(h, s, v, alpha = 1) {
  const hh = ((h % 1) + 1) % 1;
  const i = Math.floor(hh * 6);
  const f = hh * 6 - i;
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);
  let r = v;
  let g = t;
  let b = p;
  switch (i % 6) {
    case 0:
      r = v;
      g = t;
      b = p;
      break;
    case 1:
      r = q;
      g = v;
      b = p;
      break;
    case 2:
      r = p;
      g = v;
      b = t;
      break;
    case 3:
      r = p;
      g = q;
      b = v;
      break;
    case 4:
      r = t;
      g = p;
      b = v;
      break;
    case 5:
      r = v;
      g = p;
      b = q;
      break;
  }
  return colorToU32(r, g, b, alpha);
}

export function isCircleContains(px, py, cx, cy, r) {
  if (px && typeof px === 'object' && py && typeof py === 'object') {
    const rad = Number(cx) || 0;
    const dx = (Number(px.x) || 0) - (Number(py.x) || 0);
    const dy = (Number(px.y) || 0) - (Number(py.y) || 0);
    return dx * dx + dy * dy <= rad * rad;
  }
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy <= r * r;
}

export function isCapsuleContains(px, py, ax, ay, bx, by, r) {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  if (lenSq <= 1e-8) return isCircleContains(px, py, ax, ay, r);
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / lenSq));
  const cx = ax + abx * t;
  const cy = ay + aby * t;
  return isCircleContains(px, py, cx, cy, r);
}

export function isPolyContains(px, py, pts) {
  if (!Array.isArray(pts) || pts.length < 3) return false;
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i].x;
    const yi = pts[i].y;
    const xj = pts[j].x;
    const yj = pts[j].y;
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi || 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function drawDashedPolylineAA(
  dl,
  points,
  col,
  thickness = 2.0,
  dashLen = 8.0,
  gapLen = 5.0,
  dashOffset = 0,
  closed = false
) {
  if (!dl || typeof dl.addLine !== 'function' || !Array.isArray(points) || points.length < 2) return;
  const dLen = Math.max(1, Number(dashLen) || 8);
  const gLen = Math.max(1, Number(gapLen) || 5);
  const period = dLen + gLen;
  let phase = (((Number(dashOffset) || 0) % period) + period) % period;
  const u32 = col >>> 0;
  const thick = Math.max(0.5, Number(thickness) || 2.0);
  const count = closed ? points.length : points.length - 1;

  for (let i = 0; i < count; i++) {
    const p0 = points[i];
    const p1 = points[(i + 1) % points.length];
    if (!p0 || !p1) continue;
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const segLen = Math.hypot(dx, dy);
    if (!Number.isFinite(segLen) || segLen < 1e-4) continue;
    const ux = dx / segLen;
    const uy = dy / segLen;

    let dist = 0;
    while (dist < segLen) {
      if (phase < dLen) {
        const drawDist = Math.min(dLen - phase, segLen - dist);
        if (drawDist > 0.25) {
          dl.addLine(
            _tv(2, p0.x + ux * dist, p0.y + uy * dist),
            _tv(3, p0.x + ux * (dist + drawDist), p0.y + uy * (dist + drawDist)),
            u32,
            thick
          );
        }
        dist += drawDist;
        phase += drawDist;
      } else {
        const skipDist = Math.min(period - phase, segLen - dist);
        dist += skipDist;
        phase += skipDist;
      }
      if (phase >= period - 1e-6) phase = 0;
    }
  }
}

export function drawChevrons(dl, a, b, col, size, spacing, phaseFrac, thickness) {
  if (!dl || typeof dl.addLine !== 'function' || !a) return;

  if (Array.isArray(a)) {
    const pts = a;
    if (pts.length < 2) return;
    const u32 = (Number(b) || 0) >>> 0;
    const isOpts = col && typeof col === 'object';
    const sz = Math.max(3, Number(isOpts ? col.size : col) || 7);
    const step = Math.max(8, Number(isOpts ? col.spacing : size) || 22);
    const rawPhase = isOpts ? (col.phaseFrac ?? col.phase ?? 0) : Number(spacing) || 0;
    const thick = Math.max(1.0, Number(isOpts ? col.thickness : phaseFrac) || 2.0);
    let phaseDist = ((((Number(rawPhase) || 0) % 1) + 1) % 1) * step;

    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i];
      const p1 = pts[i + 1];
      if (!p0 || !p1) continue;
      const dx = p1.x - p0.x;
      const dy = p1.y - p0.y;
      const len = Math.hypot(dx, dy);
      if (!Number.isFinite(len) || len < 4) continue;
      const ux = dx / len;
      const uy = dy / len;
      const nx = -uy;
      const ny = ux;
      const wing = sz * 0.68;

      let d = phaseDist;
      while (d <= len - sz * 0.35) {
        if (d >= sz * 0.7) {
          const tipX = p0.x + ux * d;
          const tipY = p0.y + uy * d;
          const backX = tipX - ux * sz;
          const backY = tipY - uy * sz;
          dl.addLine({ x: backX + nx * wing, y: backY + ny * wing }, { x: tipX, y: tipY }, u32, thick);
          dl.addLine({ x: backX - nx * wing, y: backY - ny * wing }, { x: tipX, y: tipY }, u32, thick);
        }
        d += step;
      }
      phaseDist = d - len;
      if (phaseDist < 0) phaseDist = 0;
    }
    return;
  }

  if (!b) return;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (!Number.isFinite(len) || len < 4) return;
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  const step = Math.max(8, Number(spacing) || 22);
  const sz = Math.max(3, Number(size) || 7);
  const phase = (((Number(phaseFrac) || 0) % 1) + 1) % 1;
  const u32 = col >>> 0;
  const thick = Math.max(1.0, Number(thickness) || 2.0);

  for (let d = phase * step; d <= len - sz * 0.5; d += step) {
    if (d < sz) continue;
    const tipX = a.x + ux * d;
    const tipY = a.y + uy * d;
    const backX = tipX - ux * sz;
    const backY = tipY - uy * sz;
    const wing = sz * 0.68;
    dl.addLine({ x: backX + nx * wing, y: backY + ny * wing }, { x: tipX, y: tipY }, u32, thick);
    dl.addLine({ x: backX - nx * wing, y: backY - ny * wing }, { x: tipX, y: tipY }, u32, thick);
  }
}

export function drawColorRing(dl, center, outerR, thickness = 10, segments = 48, alpha = 1.0) {
  if (!dl || !center || outerR <= 1) return;
  const segs = Math.max(12, Math.min(128, Math.round(segments) || 48));
  const innerR = Math.max(1, outerR - Math.max(2, thickness));
  const hasQuad = typeof dl.addQuadFilled === 'function';
  const hasLine = typeof dl.addLine === 'function';
  if (!hasQuad && !hasLine) return;

  const tau = Math.PI * 2;
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * tau;
    const a1 = ((i + 1) / segs) * tau;
    const col = _hsvToU32((i + 0.5) / segs, 0.92, 0.98, alpha);
    const c0 = Math.cos(a0);
    const s0 = Math.sin(a0);
    const c1 = Math.cos(a1);
    const s1 = Math.sin(a1);
    if (hasQuad) {
      dl.addQuadFilled(
        { x: center.x + c0 * innerR, y: center.y + s0 * innerR },
        { x: center.x + c0 * outerR, y: center.y + s0 * outerR },
        { x: center.x + c1 * outerR, y: center.y + s1 * outerR },
        { x: center.x + c1 * innerR, y: center.y + s1 * innerR },
        col
      );
    } else {
      const midR = (innerR + outerR) * 0.5;
      dl.addLine(
        { x: center.x + c0 * midR, y: center.y + s0 * midR },
        { x: center.x + c1 * midR, y: center.y + s1 * midR },
        col,
        thickness
      );
    }
  }
}

export function drawHueBand(dl, pos, size, divisions = 6, alpha = 1.0) {
  if (!dl || !pos || !size || size.x <= 0 || size.y <= 0) return;
  const divs = Math.max(2, Math.min(24, Math.round(divisions) || 6));
  const stepW = size.x / divs;
  const hasMulti = typeof dl.addRectFilledMultiColor === 'function';
  const hasRect = typeof dl.addRectFilled === 'function';
  if (!hasMulti && !hasRect) return;

  for (let i = 0; i < divs; i++) {
    const x0 = pos.x + i * stepW;
    const x1 = pos.x + (i + 1) * stepW;
    const cL = _hsvToU32(i / divs, 0.95, 0.98, alpha);
    const cR = _hsvToU32((i + 1) / divs, 0.95, 0.98, alpha);
    if (hasMulti) {
      dl.addRectFilledMultiColor({ x: x0, y: pos.y }, { x: x1, y: pos.y + size.y }, cL, cR, cR, cL);
    } else {
      dl.addRectFilled({ x: x0, y: pos.y }, { x: x1, y: pos.y + size.y }, cL, 0);
    }
  }
}

export function drawCircularGraduation(dl, center, innerR, outerR, startAngle, endAngle, opts = {}) {
  if (!dl || typeof dl.addLine !== 'function' || !center) return;
  const o = _asOpts(opts);
  const hasDivisions = Number.isFinite(Number(o.divisions)) && Number(o.divisions) >= 1;
  const majorDiv = Math.max(1, Number(o.majorDiv) || 4);
  const mediumDiv = Math.max(1, Number(o.mediumDiv) || 2);
  const minorDiv = Math.max(1, Number(o.minorDiv) || 2);
  const totalSteps = hasDivisions ? Math.max(1, Math.round(Number(o.divisions))) : majorDiv * mediumDiv * minorDiv;
  const majorEvery = hasDivisions
    ? Math.max(1, Math.round(Number(o.majorEvery) || Math.max(1, Math.round(totalSteps / 4))))
    : mediumDiv * minorDiv;
  const mediumEvery = hasDivisions ? (majorEvery >= 2 && majorEvery % 2 === 0 ? majorEvery / 2 : 0) : minorDiv;
  const span = endAngle - startAngle;
  const isClosedCircle = Math.abs(span) >= Math.PI * 2 - 1e-4;
  const maxStep = isClosedCircle ? totalSteps - 1 : totalSteps;
  const majorCol = (o.majorCol ?? colorToU32(PALETTE.goldBright)) >>> 0;
  const mediumCol = (o.mediumCol ?? colorToU32(PALETTE.textSecondary)) >>> 0;
  const minorCol = (o.minorCol ?? colorToU32(PALETTE.textMuted)) >>> 0;
  const radSpan = outerR - innerR;

  for (let i = 0; i <= maxStep; i++) {
    const frac = i / totalSteps;
    const ang = startAngle + span * frac;
    const isMajor = i % majorEvery === 0;
    const isMedium = !isMajor && mediumEvery > 0 && i % mediumEvery === 0;
    const lenFrac = isMajor ? 1.0 : isMedium ? 0.65 : 0.35;
    const r0 = outerR - radSpan * lenFrac;
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    dl.addLine(
      { x: center.x + c * r0, y: center.y + s * r0 },
      { x: center.x + c * outerR, y: center.y + s * outerR },
      isMajor ? majorCol : isMedium ? mediumCol : minorCol,
      isMajor ? 1.8 : isMedium ? 1.3 : 1.0
    );
  }
}

const _gradA = { x: 0, y: 0 };
const _gradB = { x: 0, y: 0 };
function _gradV(v, x, y) {
  v.x = x;
  v.y = y;
  return v;
}

export function drawLinearGraduation(dl, pMin, pMax, opts = {}) {
  if (!dl || typeof dl.addLine !== 'function' || !pMin || !pMax) return;
  const o = _asOpts(opts);
  const horizontal = !o.vertical;
  const majorCol = (o.majorCol ?? colorToU32(PALETTE.goldBright)) >>> 0;
  const mediumCol = (o.mediumCol ?? colorToU32(PALETTE.textSecondary)) >>> 0;
  const minorCol = (o.minorCol ?? colorToU32(PALETTE.textMuted)) >>> 0;
  const w = pMax.x - pMin.x;
  const h = pMax.y - pMin.y;

  if (Array.isArray(o.ticks) && o.ticks.length > 0) {
    const thick = Number(o.thickness) || 1.5;
    for (let i = 0; i < o.ticks.length; i++) {
      const frac = Math.max(0, Math.min(1, Number(o.ticks[i]) || 0));
      const col = Array.isArray(o.tickColors) && o.tickColors[i] !== undefined ? o.tickColors[i] >>> 0 : majorCol;
      if (horizontal) {
        const x = pMin.x + w * frac;
        dl.addLine(_gradV(_gradA, x, pMin.y), _gradV(_gradB, x, pMax.y), col, thick);
      } else {
        const y = pMin.y + h * frac;
        dl.addLine(_gradV(_gradA, pMin.x, y), _gradV(_gradB, pMax.x, y), col, thick);
      }
    }
    return;
  }

  const majorDiv = Math.max(1, Number(o.majorDiv) || 4);
  const mediumDiv = Math.max(1, Number(o.mediumDiv) || 2);
  const minorDiv = Math.max(1, Number(o.minorDiv) || 2);
  const total = majorDiv * mediumDiv * minorDiv;

  for (let i = 0; i <= total; i++) {
    const frac = i / total;
    const isMajor = i % (mediumDiv * minorDiv) === 0;
    const isMedium = !isMajor && i % minorDiv === 0;
    const lenFrac = isMajor ? 1.0 : isMedium ? 0.65 : 0.35;
    const col = isMajor ? majorCol : isMedium ? mediumCol : minorCol;
    const thick = isMajor ? 1.6 : isMedium ? 1.2 : 0.9;
    if (horizontal) {
      const x = pMin.x + w * frac;
      dl.addLine(_gradV(_gradA, x, pMax.y - h * lenFrac), _gradV(_gradB, x, pMax.y), col, thick);
    } else {
      const y = pMin.y + h * frac;
      dl.addLine(_gradV(_gradA, pMax.x - w * lenFrac, y), _gradV(_gradB, pMax.x, y), col, thick);
    }
  }
}

function _readHoverMousePos(ImGuiObj) {
  if (typeof ImGuiObj?.getMousePos === 'function') {
    const mp = ImGuiObj.getMousePos();
    if (mp && Number.isFinite(mp.x) && Number.isFinite(mp.y)) return mp;
  }
  return null;
}

function _isRectHoveredFast(ImGuiObj, mp, canHoverRect, x0, y0, x1, y1) {
  if (mp) {
    return mp.x >= x0 && mp.x <= x1 && mp.y >= y0 && mp.y <= y1;
  }
  return canHoverRect && ImGuiObj.isMouseHoveringRect(_tv(2, x0, y0), _tv(3, x1, y1));
}

const _flameSE = { s: 0, e: 0 };
const _flameHoverOut = { hoveredIndex: -1, hoveredSpan: null };
const _flameCtx = {
  innerX0: 0,
  innerY0: 0,
  innerW: 0,
  rowH: 0,
  scaleMin: 0,
  duration: 1,
  budgetUs: 16667,
  widgetHovered: false,
  canHoverRect: false,
  canClip: false,
};
let _flameUnitMul = 1000;
function _flameSpanBoundsUs(sp) {
  _flameSE.s = Number.isFinite(sp.startUs)
    ? sp.startUs
    : Number.isFinite(sp.startMs)
      ? sp.startMs * 1000
      : (Number(sp.start) || 0) * _flameUnitMul;
  _flameSE.e = Number.isFinite(sp.endUs)
    ? sp.endUs
    : Number.isFinite(sp.endMs)
      ? sp.endMs * 1000
      : (Number(sp.end) || 0) * _flameUnitMul;
  return _flameSE;
}
const _flameBudgetLblCache = new Map();
function _flameBudgetLabel(budgetUs) {
  let str = _flameBudgetLblCache.get(budgetUs);
  if (str === undefined) {
    if (_flameBudgetLblCache.size >= 64) _flameBudgetLblCache.clear();
    str = `${(budgetUs / 1000).toFixed(1)}ms`;
    _flameBudgetLblCache.set(budgetUs, str);
  }
  return str;
}

function _renderFlameSpanList(ImGuiObj, dl, list, spanBoundsUs, ctx) {
  const { innerX0, innerY0, innerW, rowH, scaleMin, duration, budgetUs, widgetHovered, canHoverRect, canClip } = ctx;
  const colOk = colorToU32(PALETTE.emerald);
  const colWarn = colorToU32(PALETTE.amber);
  const colCrit = colorToU32(PALETTE.crimson);
  const hoverMp = widgetHovered ? _readHoverMousePos(ImGuiObj) : null;
  let hoveredIndex = -1;
  let hoveredSpan = null;

  for (let i = 0; i < list.length; i++) {
    const sp = list[i];
    if (!sp) continue;
    spanBoundsUs(sp);
    const s = _flameSE.s;
    const e = _flameSE.e;
    const spanDur = Math.max(0, e - s);
    const depth = Math.max(0, Math.min(8, Number(sp.depth) || 0));

    const f0 = Math.max(0, Math.min(1, (s - scaleMin) / duration));
    const f1 = Math.max(f0, Math.min(1, (e - scaleMin) / duration));
    const bx0 = innerX0 + f0 * innerW;
    const bx1 = Math.max(bx0 + 2, innerX0 + f1 * innerW);
    const by0 = innerY0 + depth * (rowH + 3) + 1;
    const by1 = by0 + rowH;

    const isHov = _isRectHoveredFast(ImGuiObj, hoverMp, canHoverRect, bx0, by0, bx1, by1);
    if (isHov) {
      hoveredIndex = i;
      hoveredSpan = sp;
    }

    let baseCol;
    if (Number.isFinite(sp.col)) {
      baseCol = sp.col >>> 0;
    } else {
      const heat = Math.min(1, spanDur / (budgetUs * 0.5));
      baseCol = heat < 0.5 ? lerpOklabU32(colOk, colWarn, heat * 2) : lerpOklabU32(colWarn, colCrit, (heat - 0.5) * 2);
    }

    dl.addRectFilled(_tv(0, bx0, by0), _tv(1, bx1, by1), withAlphaU32(baseCol, isHov ? 0.92 : 0.68), 3);
    if (typeof dl.addRect === 'function') {
      dl.addRect(_tv(0, bx0, by0), _tv(1, bx1, by1), withAlphaU32(baseCol, isHov ? 1.0 : 0.88), 3);
    }

    const boxW = bx1 - bx0;
    if (boxW >= 24 && typeof dl.addText === 'function') {
      const cap = rawDrawText(sp.label || _pk('#', i));
      const sz =
        typeof ImGuiObj.calcTextSize === 'function' ? ImGuiObj.calcTextSize(cap) : { x: cap.length * 7, y: 14 };
      if (canClip) dl.pushClipRect(_tv(0, bx0 + 3, by0), _tv(1, bx1 - 3, by1), true);
      try {
        const tx = sz.x + 6 <= boxW ? bx0 + (boxW - sz.x) * 0.5 : bx0 + 4;
        const ty = by0 + Math.max(1, (rowH - (sz.y || 14)) * 0.5);
        dl.addText(cap, _tv(0, tx, ty), colorToU32(PALETTE.textPrimary));
      } finally {
        if (canClip) dl.popClipRect();
      }
    }
  }
  _flameHoverOut.hoveredIndex = hoveredIndex;
  _flameHoverOut.hoveredSpan = hoveredSpan;
  return _flameHoverOut;
}
export function uiFlameGraph(ImGuiObj, id, spans, opts = {}) {
  if (!ImGuiObj || typeof ImGuiObj.getWindowDrawList !== 'function') {
    return { hoveredIndex: -1, hoveredSpan: null, totalUs: 0 };
  }
  const o = _asOpts(opts);
  const list = Array.isArray(spans) ? spans : [];

  const availW = getEffectiveAvailWidth(ImGuiObj, 320);
  const width = Math.max(120, Number(o.width) || availW);
  const rowH = Math.max(16, Number(o.rowHeight) || 20);
  const headerH = o.title ? 20 : 6;
  const pad = 6;
  const budgetUs = Math.max(100, Number(o.budgetUs) || 16667);

  let maxDepth = 0;
  let minUs = Infinity;
  let maxUs = -Infinity;
  _flameUnitMul = o.unit === 'us' ? 1 : 1000;
  const spanBoundsUs = _flameSpanBoundsUs;
  for (let i = 0; i < list.length; i++) {
    const sp = list[i];
    if (!sp) continue;
    const d = Math.max(0, Math.min(8, Number(sp.depth) || 0));
    if (d > maxDepth) maxDepth = d;
    spanBoundsUs(sp);
    if (_flameSE.s < minUs) minUs = _flameSE.s;
    if (_flameSE.e > maxUs) maxUs = _flameSE.e;
  }
  if (!Number.isFinite(minUs) || !Number.isFinite(maxUs)) {
    minUs = 0;
    maxUs = budgetUs;
  }
  const scaleMin = Number.isFinite(o.scaleMinUs) ? o.scaleMinUs : minUs;
  const rawTotal = Math.max(1, maxUs - scaleMin);
  const scaleMax = Number.isFinite(o.scaleMaxUs)
    ? o.scaleMaxUs
    : Math.max(maxUs, o.fitBudget ? scaleMin + budgetUs : maxUs);
  const duration = Math.max(1, scaleMax - scaleMin);

  const rows = Math.max(1, maxDepth + 1);
  const height = Math.max(Number(o.height) || 0, headerH + pad * 2 + rows * (rowH + 3));

  const pos = typeof ImGuiObj.getCursorScreenPos === 'function' ? ImGuiObj.getCursorScreenPos() : { x: 0, y: 0 };
  if (typeof ImGuiObj.invisibleButton === 'function') {
    safeInvisibleButton(ImGuiObj, _pk('##flame_', id), width, height);
  } else if (typeof ImGuiObj.dummy === 'function') {
    safeDummy(ImGuiObj, width, height);
  }

  const dl = ImGuiObj.getWindowDrawList();
  if (!dl || typeof dl.addRectFilled !== 'function') return { hoveredIndex: -1, hoveredSpan: null, totalUs: rawTotal };

  const x0 = pos.x;
  const y0 = pos.y;
  const x1 = x0 + width;
  const y1 = y0 + height;

  dl.addRectFilled(_tv(0, x0, y0), _tv(1, x1, y1), colorToU32(PALETTE.bgWell), 6);
  if (typeof dl.addRect === 'function') {
    dl.addRect(_tv(0, x0, y0), _tv(1, x1, y1), colorToU32(PALETTE.border), 6);
  }

  if (o.title && typeof dl.addText === 'function') {
    const titleRaw = rawDrawText(o.title);
    dl.addText(titleRaw, _tv(0, x0 + pad + 2, y0 + 3), colorToU32(PALETTE.goldBright));
  }

  const innerX0 = x0 + pad;
  const innerX1 = x1 - pad;
  const innerW = Math.max(10, innerX1 - innerX0);
  const innerY0 = y0 + headerH;

  if (typeof dl.addLine === 'function') {
    const rowLineCol = colorToU32(PALETTE.borderSubtle[0], PALETTE.borderSubtle[1], PALETTE.borderSubtle[2], 0.35);
    for (let r = 0; r <= rows; r++) {
      const ry = innerY0 + r * (rowH + 3);
      dl.addLine(_tv(0, innerX0, ry), _tv(1, innerX1, ry), rowLineCol, 1);
    }
  }

  const widgetHovered = typeof ImGuiObj.isItemHovered === 'function' ? !!ImGuiObj.isItemHovered() : true;
  const canHoverRect = widgetHovered && typeof ImGuiObj.isMouseHoveringRect === 'function';
  const canClip = typeof dl.pushClipRect === 'function' && typeof dl.popClipRect === 'function';
  const fctx = _flameCtx;
  fctx.innerX0 = innerX0;
  fctx.innerY0 = innerY0;
  fctx.innerW = innerW;
  fctx.rowH = rowH;
  fctx.scaleMin = scaleMin;
  fctx.duration = duration;
  fctx.budgetUs = budgetUs;
  fctx.widgetHovered = widgetHovered;
  fctx.canHoverRect = canHoverRect;
  fctx.canClip = canClip;
  const hovRes = _renderFlameSpanList(ImGuiObj, dl, list, spanBoundsUs, fctx);
  const hoveredIndex = hovRes.hoveredIndex;
  const hoveredSpan = hovRes.hoveredSpan;
  hovRes.hoveredSpan = null;

  if (o.showBudgetLine !== false && typeof dl.addLine === 'function') {
    const bFrac = budgetUs / duration;
    if (bFrac > 0 && bFrac <= 1.0) {
      const bx = innerX0 + bFrac * innerW;
      const bCol = colorToU32(PALETTE.crimson[0], PALETTE.crimson[1], PALETTE.crimson[2], 0.82);
      dl.addLine(_tv(0, bx, innerY0 - 2), _tv(1, bx, y1 - pad), bCol, 1.5);
      if (typeof dl.addText === 'function') {
        dl.addText(_flameBudgetLabel(budgetUs), _tv(0, Math.min(bx + 3, innerX1 - 42), y0 + 3), bCol);
      }
    }
  }

  if (typeof ImGuiObj.setTooltip === 'function') {
    if (hoveredSpan) {
      spanBoundsUs(hoveredSpan);
      const durUs = Math.max(0, _flameSE.e - _flameSE.s);
      const pct = (durUs / budgetUs) * 100;
      ImGuiObj.setTooltip(
        escImGui(
          `${hoveredSpan.label || 'Span'}: ${(durUs / 1000).toFixed(2)} ms (${Math.round(durUs)} us) | ${pct.toFixed(1)}% of ${(budgetUs / 1000).toFixed(1)}ms budget`
        )
      );
    } else if (typeof ImGuiObj.isItemHovered === 'function' && ImGuiObj.isItemHovered()) {
      ImGuiObj.setTooltip(
        escImGui(`Frame total: ${(rawTotal / 1000).toFixed(2)} ms (${Math.round(rawTotal)} us) | ${list.length} spans`)
      );
    }
  }

  return { hoveredIndex, hoveredSpan, totalUs: rawTotal };
}

function _paintSliderNLabels(ImGuiObj, dl, labelItems, pos, width, trackY) {
  if (labelItems.length === 0 || typeof dl.addText !== 'function') return;
  const minLabelGap = 6;
  for (let i = 1; i < labelItems.length; i++) {
    const prev = labelItems[i - 1];
    const cur = labelItems[i];
    const minX = prev.x + prev.tw + minLabelGap;
    if (cur.x < minX) cur.x = minX;
  }
  const last = labelItems[labelItems.length - 1];
  const maxRight = pos.x + width;
  if (last.x + last.tw > maxRight) {
    last.x = Math.max(pos.x, maxRight - last.tw);
    for (let i = labelItems.length - 2; i >= 0; i--) {
      const cur = labelItems[i];
      const next = labelItems[i + 1];
      const maxX = next.x - cur.tw - minLabelGap;
      if (cur.x > maxX) cur.x = Math.max(pos.x, maxX);
    }
  }
  const lineH = typeof ImGuiObj.getTextLineHeight === 'function' ? ImGuiObj.getTextLineHeight() : 14;
  for (let i = 0; i < labelItems.length; i++) {
    const it = labelItems[i];
    dl.addText(it.lbl, { x: it.x, y: pos.y + 1 }, it.col);
    const lblCenterX = it.x + it.tw * 0.5;
    if (Math.abs(lblCenterX - it.hx) > 4 && typeof dl.addLine === 'function') {
      dl.addLine(
        { x: lblCenterX, y: pos.y + lineH + 1 },
        { x: it.hx, y: trackY - it.r - 1 },
        withAlphaU32(it.col, 0.55),
        1.0
      );
    }
  }
}

const _sliderNDragState = new Map();

function _sliderNClampVal(raw, lo, hi) {
  const n = Number(raw);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : lo;
}

function _clampSliderNValue(values, dragIdx, nextVal, lo, hi, minGap) {
  const prevRaw = dragIdx > 0 ? Number(values[dragIdx - 1]) : NaN;
  const nextRaw = dragIdx < values.length - 1 ? Number(values[dragIdx + 1]) : NaN;
  const prevBound = dragIdx > 0 && Number.isFinite(prevRaw) ? prevRaw + minGap : lo;
  const rawNextBound = dragIdx < values.length - 1 && Number.isFinite(nextRaw) ? nextRaw - minGap : hi;
  const nextBound = Math.max(prevBound, rawNextBound);
  return Math.max(prevBound, Math.min(nextBound, nextVal));
}

export function _sliderNPickHandle(values, lo, span, trackX0, trackW, mx) {
  let bestDist = Infinity;
  let idx = -1;
  for (let i = 0; i < values.length; i++) {
    const hx = trackX0 + ((Number(values[i]) - lo) / span) * trackW;
    const d = Math.abs(mx - hx);
    if (d < bestDist || (d === bestDist && mx >= hx)) {
      bestDist = d;
      idx = i;
    }
  }
  return idx;
}

export function uiSliderN(ImGuiObj, id, values, min, max, opts = {}) {
  if (!ImGuiObj || !Array.isArray(values) || values.length === 0) return false;
  const o = _asOpts(opts);
  const lo = Number.isFinite(min) ? min : 0;
  const hi = Number.isFinite(max) && max > lo ? max : lo + 100;
  const span = hi - lo;
  const minGap = Math.max(0, Number(o.minGap) || 0);
  const step = Number(o.step) > 0 ? Number(o.step) : 0;
  const width = Math.max(120, Number(o.width) || getEffectiveAvailWidth(ImGuiObj, 240));
  const showLabels = o.showLabels !== false;
  const height = Math.max(28, Number(o.height) || (showLabels ? 40 : 28));

  const pos = typeof ImGuiObj.getCursorScreenPos === 'function' ? ImGuiObj.getCursorScreenPos() : { x: 0, y: 0 };
  if (typeof ImGuiObj.invisibleButton === 'function') {
    safeInvisibleButton(ImGuiObj, `##sliderN_${id}`, width, height);
  } else if (typeof ImGuiObj.dummy === 'function') {
    safeDummy(ImGuiObj, width, height);
  }

  const padX = 10;
  const trackX0 = pos.x + padX;
  const trackX1 = pos.x + width - padX;
  const trackW = Math.max(16, trackX1 - trackX0);
  const trackY = pos.y + (showLabels ? 22 : height * 0.5);

  const active = typeof ImGuiObj.isItemActive === 'function' && ImGuiObj.isItemActive();
  const hovered = typeof ImGuiObj.isItemHovered === 'function' && ImGuiObj.isItemHovered();
  const mouse = typeof ImGuiObj.getMousePos === 'function' ? ImGuiObj.getMousePos() : null;
  const mouseDown = typeof ImGuiObj.isMouseDown === 'function' && ImGuiObj.isMouseDown(0);

  let changed = false;
  let dragIdx = _sliderNDragState.has(id) ? _sliderNDragState.get(id) : -1;

  if (active && mouse && mouseDown) {
    if (dragIdx < 0 || dragIdx >= values.length) {
      dragIdx = _sliderNPickHandle(values, lo, span, trackX0, trackW, mouse.x);
      if (_sliderNDragState.size >= 256) _sliderNDragState.clear();
      _sliderNDragState.set(id, dragIdx);
    }
    if (dragIdx >= 0 && dragIdx < values.length) {
      const frac = Math.max(0, Math.min(1, (mouse.x - trackX0) / trackW));
      let nextVal = lo + frac * span;
      if (step > 0) nextVal = Math.min(hi, lo + Math.round((nextVal - lo) / step) * step);
      nextVal = _clampSliderNValue(values, dragIdx, nextVal, lo, hi, minGap);
      if (Math.abs(nextVal - Number(values[dragIdx])) > 1e-6) {
        values[dragIdx] = nextVal;
        changed = true;
      }
    }
  } else if (!mouseDown && dragIdx !== -1) {
    _sliderNDragState.delete(id);
    dragIdx = -1;
  }

  const dl = typeof ImGuiObj.getWindowDrawList === 'function' ? ImGuiObj.getWindowDrawList() : null;
  if (!dl || typeof dl.addRectFilled !== 'function') return changed;

  const defaultZoneCols = [
    colorToU32(PALETTE.crimson),
    colorToU32(PALETTE.amber),
    colorToU32(PALETTE.emerald),
    colorToU32(PALETTE.cyan),
    colorToU32(PALETTE.violet),
  ];
  const zoneCols = Array.isArray(o.colors) && o.colors.length > 0 ? o.colors : defaultZoneCols;

  dl.addRectFilled({ x: trackX0, y: trackY - 3 }, { x: trackX1, y: trackY + 3 }, colorToU32(PALETTE.bgWell), 3);

  let prevX = trackX0;
  for (let i = 0; i < values.length; i++) {
    const v = _sliderNClampVal(values[i], lo, hi);
    const hx = trackX0 + ((v - lo) / span) * trackW;
    const zCol = zoneCols[i % zoneCols.length] >>> 0;
    if (hx > prevX) {
      dl.addRectFilled({ x: prevX, y: trackY - 3 }, { x: hx, y: trackY + 3 }, withAlphaU32(zCol, 0.78), 2);
    }
    prevX = hx;
  }
  if (zoneCols.length > values.length && prevX < trackX1) {
    const tailCol = zoneCols[values.length] >>> 0;
    dl.addRectFilled({ x: prevX, y: trackY - 3 }, { x: trackX1, y: trackY + 3 }, withAlphaU32(tailCol, 0.78), 2);
  }

  drawLinearGraduation(
    dl,
    { x: trackX0, y: trackY + 5 },
    { x: trackX1, y: trackY + 10 },
    {
      majorDiv: 4,
      mediumDiv: 2,
      minorDiv: 1,
      majorCol: colorToU32(PALETTE.textMuted),
      mediumCol: colorToU32(PALETTE.borderSubtle),
    }
  );

  const labels = Array.isArray(o.labels) ? o.labels : [];
  const fmt = typeof o.format === 'function' ? o.format : (v) => (step >= 1 ? `${Math.round(v)}` : v.toFixed(1));
  const labelItems = [];
  for (let i = 0; i < values.length; i++) {
    const v = _sliderNClampVal(values[i], lo, hi);
    const hx = trackX0 + ((v - lo) / span) * trackW;
    const hCol = zoneCols[i % zoneCols.length] >>> 0;
    const isDragged = dragIdx === i;
    const r = isDragged ? 7.5 : hovered ? 6.5 : 5.5;

    if (typeof dl.addCircleFilled === 'function') {
      if (isDragged) {
        dl.addCircleFilled({ x: hx, y: trackY }, r + 3.5, withAlphaU32(hCol, 0.28), 16);
      }
      dl.addCircleFilled({ x: hx, y: trackY }, r, hCol, 16);
      dl.addCircleFilled({ x: hx, y: trackY }, Math.max(2, r - 2.5), colorToU32(PALETTE.bgObsidian), 12);
    } else {
      dl.addRectFilled({ x: hx - r, y: trackY - r }, { x: hx + r, y: trackY + r }, hCol, r);
    }

    if (showLabels && typeof dl.addText === 'function') {
      const lbl = rawDrawText(labels[i] ? `${labels[i]} ${fmt(v)}` : `${fmt(v)}`);
      const tw = typeof ImGuiObj.calcTextSize === 'function' ? ImGuiObj.calcTextSize(lbl).x : lbl.length * 6.5;
      const idealX = Math.max(pos.x, Math.min(pos.x + width - tw, hx - tw * 0.5));
      labelItems.push({
        lbl,
        tw,
        hx,
        x: idealX,
        col: isDragged ? colorToU32(PALETTE.goldBright) : hCol,
        r,
      });
    }
  }

  _paintSliderNLabels(ImGuiObj, dl, labelItems, pos, width, trackY);

  return changed;
}

export function uiSlider2D(ImGuiObj, id, xVal, yVal, minX, maxX, minY, maxY, opts = {}) {
  const o = _asOpts(opts);
  const isMvX = xVal && typeof xVal === 'object' && 'value' in xVal;
  const isMvY = yVal && typeof yVal === 'object' && 'value' in yVal;
  let curX = Number(isMvX ? xVal.value : xVal) || 0;
  let curY = Number(isMvY ? yVal.value : yVal) || 0;
  if (!ImGuiObj) return { changed: false, x: curX, y: curY };

  const loX = Number.isFinite(minX) ? minX : -400;
  const hiX = Number.isFinite(maxX) && maxX > loX ? maxX : loX + 800;
  const loY = Number.isFinite(minY) ? minY : -300;
  const hiY = Number.isFinite(maxY) && maxY > loY ? maxY : loY + 600;
  const sizeX = Math.max(80, Number(o.width) || Number(o.size) || 140);
  const sizeY = Math.max(64, Number(o.height) || Number(o.size) || 110);

  const pos = typeof ImGuiObj.getCursorScreenPos === 'function' ? ImGuiObj.getCursorScreenPos() : { x: 0, y: 0 };
  if (typeof ImGuiObj.invisibleButton === 'function') {
    safeInvisibleButton(ImGuiObj, `##slider2d_${id}`, sizeX, sizeY);
  } else if (typeof ImGuiObj.dummy === 'function') {
    safeDummy(ImGuiObj, sizeX, sizeY);
  }

  const active = typeof ImGuiObj.isItemActive === 'function' && ImGuiObj.isItemActive();
  const hovered = typeof ImGuiObj.isItemHovered === 'function' && ImGuiObj.isItemHovered();
  const mouse = typeof ImGuiObj.getMousePos === 'function' ? ImGuiObj.getMousePos() : null;
  const mouseDown = typeof ImGuiObj.isMouseDown === 'function' && ImGuiObj.isMouseDown(MOUSE_BTN.LEFT);
  const dblClick =
    hovered && typeof ImGuiObj.isMouseDoubleClicked === 'function' && ImGuiObj.isMouseDoubleClicked(MOUSE_BTN.LEFT);

  let changed = false;
  if (dblClick) {
    const defX = Math.max(loX, Math.min(hiX, Number(o.defaultX) || 0));
    const defY = Math.max(loY, Math.min(hiY, Number(o.defaultY) || 0));
    if (defX !== curX || defY !== curY) {
      curX = defX;
      curY = defY;
      changed = true;
    }
  } else if (active && mouse && mouseDown) {
    const fx = Math.max(0, Math.min(1, (mouse.x - pos.x) / sizeX));
    const fy = Math.max(0, Math.min(1, (mouse.y - pos.y) / sizeY));
    const nextX = Math.round(loX + fx * (hiX - loX));
    const nextY = Math.round(loY + fy * (hiY - loY));
    if (nextX !== curX || nextY !== curY) {
      curX = nextX;
      curY = nextY;
      changed = true;
    }
  }

  if (changed) {
    if (isMvX) xVal.value = curX;
    if (isMvY) yVal.value = curY;
  }

  const dl = typeof ImGuiObj.getWindowDrawList === 'function' ? ImGuiObj.getWindowDrawList() : null;
  if (dl && typeof dl.addRectFilled === 'function') {
    const x1 = pos.x + sizeX;
    const y1 = pos.y + sizeY;
    dl.addRectFilled(pos, { x: x1, y: y1 }, colorToU32(PALETTE.bgWell), 6);
    if (typeof dl.addRect === 'function') {
      dl.addRect(
        pos,
        { x: x1, y: y1 },
        colorToU32(active ? PALETTE.goldBright : hovered ? PALETTE.gold : PALETTE.border),
        6
      );
    }

    const zeroFx = loX <= 0 && hiX >= 0 ? (0 - loX) / (hiX - loX) : 0.5;
    const zeroFy = loY <= 0 && hiY >= 0 ? (0 - loY) / (hiY - loY) : 0.5;
    const cx = pos.x + zeroFx * sizeX;
    const cy = pos.y + zeroFy * sizeY;
    const gridCol = colorToU32(PALETTE.borderSubtle[0], PALETTE.borderSubtle[1], PALETTE.borderSubtle[2], 0.55);
    if (typeof dl.addLine === 'function') {
      dl.addLine({ x: cx, y: pos.y + 4 }, { x: cx, y: y1 - 4 }, gridCol, 1);
      dl.addLine({ x: pos.x + 4, y: cy }, { x: x1 - 4, y: cy }, gridCol, 1);
    }

    const px = pos.x + Math.max(0, Math.min(1, (curX - loX) / (hiX - loX))) * sizeX;
    const py = pos.y + Math.max(0, Math.min(1, (curY - loY) / (hiY - loY))) * sizeY;
    const accent = colorToU32(active ? PALETTE.goldBright : PALETTE.gold);

    if (typeof dl.addLine === 'function') {
      dl.addLine({ x: px, y: pos.y + 2 }, { x: px, y: y1 - 2 }, withAlphaU32(accent, 0.25), 1);
      dl.addLine({ x: pos.x + 2, y: py }, { x: x1 - 2, y: py }, withAlphaU32(accent, 0.25), 1);
    }
    if (typeof dl.addCircleFilled === 'function') {
      dl.addCircleFilled({ x: px, y: py }, active ? 9 : 7, withAlphaU32(accent, 0.25), 16);
      dl.addCircleFilled({ x: px, y: py }, 4.5, accent, 16);
    } else {
      dl.addRectFilled({ x: px - 4, y: py - 4 }, { x: px + 4, y: py + 4 }, accent, 4);
    }
    if (typeof dl.addText === 'function') {
      const coord = rawDrawText(`${o.label ? `${o.label} ` : ''}(${Math.round(curX)}, ${Math.round(curY)})`);
      dl.addText(coord, { x: pos.x + 6, y: y1 - 17 }, colorToU32(PALETTE.textSecondary));
    }
  }

  return { changed, x: curX, y: curY };
}

const _POE2_CAMERA_ANGLE = (38.7 * Math.PI) / 180;
const _POE2_COS_CAM = Math.cos(_POE2_CAMERA_ANGLE);
const _POE2_SIN_CAM = Math.sin(_POE2_CAMERA_ANGLE);
const _POE2_LARGE_MAP_BASELINE = 0.187812;
const _POE2_HEIGHT_DIV = 10.86957;

export function makeLargeMapProjector(mapInfo, originGrid, opts = {}) {
  const o = _asOpts(opts);
  if (!mapInfo || !mapInfo.isValid || !mapInfo.isVisible || !originGrid) {
    return {
      isValid: false,
      isLargeMap: false,
      centerX: 0,
      centerY: 0,
      cos: 0,
      sin: 0,
      project: () => null,
      unproject: () => null,
    };
  }

  const isLargeMap = o.isMiniMap ? false : 'centerX' in mapInfo;
  const w = Math.max(1, Number(mapInfo.sizeWidth) || Number(o.viewportWidth) || 1920);
  const h = Math.max(1, Number(mapInfo.sizeHeight) || Number(o.viewportHeight) || 1080);
  const diag = Math.hypot(w, h);

  const zoom = Math.max(0.05, Number(mapInfo.zoom) || 1.0);
  const scaleMul = Math.max(0.1, Number(o.scaleMultiplier) || 1.0);
  const modZoom = isLargeMap ? scaleMul * zoom * _POE2_LARGE_MAP_BASELINE : scaleMul * zoom;
  const mapScale = 240 / Math.max(1e-4, modZoom);
  const cos = (diag * _POE2_COS_CAM) / mapScale;
  const sin = (diag * _POE2_SIN_CAM) / mapScale;

  const baseCenterX = isLargeMap ? Number(mapInfo.centerX) || w * 0.5 : (Number(mapInfo.positionX) || 0) + w * 0.5;
  const baseCenterY = isLargeMap ? Number(mapInfo.centerY) || h * 0.5 : (Number(mapInfo.positionY) || 0) + h * 0.5;

  const biasX = isLargeMap ? 0.6 : -5.0;
  const biasY = isLargeMap ? 0.3 : 0.0;
  const centerX = baseCenterX + (Number(mapInfo.panX) || 0) + biasX + (Number(o.offsetX) || 0);
  const centerY = baseCenterY + (Number(mapInfo.panY) || 0) + biasY + (Number(o.offsetY) || 0);

  const ox = Number(originGrid.gridX ?? originGrid.x ?? 0);
  const oy = Number(originGrid.gridY ?? originGrid.y ?? 0);
  const oz = Number(originGrid.worldZ ?? originGrid.z ?? 0);

  const valid =
    Number.isFinite(cos) &&
    Number.isFinite(sin) &&
    cos > 0 &&
    sin > 0 &&
    Number.isFinite(centerX) &&
    Number.isFinite(centerY) &&
    Number.isFinite(ox) &&
    Number.isFinite(oy);

  return {
    isValid: valid,
    isLargeMap,
    centerX,
    centerY,
    cos,
    sin,
    project(gridX, gridY, worldZ = oz) {
      if (!Number.isFinite(gridX) || !Number.isFinite(gridY)) return null;
      const dx = gridX - ox;
      const dy = gridY - oy;
      const dz = (Number.isFinite(worldZ) ? worldZ - oz : 0) / _POE2_HEIGHT_DIV;
      return {
        x: centerX + (dx - dy) * cos,
        y: centerY + (dz - (dx + dy)) * sin,
      };
    },
    unproject(screenX, screenY) {
      if (!Number.isFinite(screenX) || !Number.isFinite(screenY) || cos <= 1e-6 || sin <= 1e-6) return null;
      const a = (screenX - centerX) / cos;
      const b = -(screenY - centerY) / sin;
      return {
        gridX: ox + (a + b) * 0.5,
        gridY: oy + (b - a) * 0.5,
      };
    },
  };
}

function _resolveU32(col, fallbackTuple = PALETTE.gold) {
  if (typeof col === 'number' && Number.isFinite(col)) return col >>> 0;
  return colorToU32(resolveToneColor(col, fallbackTuple));
}

function _hsvToRgbaTuple(h, s, v, alpha = 1) {
  const hh = ((h % 1) + 1) % 1;
  const idx = Math.floor(hh * 6);
  const f = hh * 6 - idx;
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);
  let r = v;
  let g = t;
  let b = p;
  switch (idx % 6) {
    case 0:
      r = v;
      g = t;
      b = p;
      break;
    case 1:
      r = q;
      g = v;
      b = p;
      break;
    case 2:
      r = p;
      g = v;
      b = t;
      break;
    case 3:
      r = p;
      g = q;
      b = v;
      break;
    case 4:
      r = t;
      g = p;
      b = v;
      break;
    case 5:
      r = v;
      g = p;
      b = q;
      break;
  }
  return [r, g, b, Math.max(0, Math.min(1, Number.isFinite(alpha) ? alpha : 1))];
}

function _rgbaToHsv(r, g, b) {
  const maxV = Math.max(r, g, b);
  const minV = Math.min(r, g, b);
  const d = maxV - minV;
  let h = 0;
  if (d > 1e-6) {
    if (maxV === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (maxV === g) h = ((b - r) / d + 2) / 6;
    else h = ((r - g) / d + 4) / 6;
  }
  const s = maxV <= 1e-6 ? 0 : d / maxV;
  return { h, s, v: maxV };
}

function _readColorTuple(colorVar) {
  let raw = colorVar;
  if (colorVar && typeof colorVar === 'object' && !Array.isArray(colorVar) && 'value' in colorVar) {
    raw = colorVar.value;
  }
  if (Array.isArray(raw) && raw.length >= 3) {
    const aNum = raw.length >= 4 ? Number(raw[3]) : 1;
    return [
      Math.max(0, Math.min(1, Number(raw[0]) || 0)),
      Math.max(0, Math.min(1, Number(raw[1]) || 0)),
      Math.max(0, Math.min(1, Number(raw[2]) || 0)),
      Number.isFinite(aNum) ? Math.max(0, Math.min(1, aNum)) : 1,
    ];
  }
  if (raw && typeof raw === 'object' && ('x' in raw || 'r' in raw)) {
    return [
      Math.max(0, Math.min(1, Number(raw.r ?? raw.x) || 0)),
      Math.max(0, Math.min(1, Number(raw.g ?? raw.y) || 0)),
      Math.max(0, Math.min(1, Number(raw.b ?? raw.z) || 0)),
      Math.max(0, Math.min(1, _finiteOr(raw.a ?? raw.w, 1))),
    ];
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const u = raw >>> 0;
    return [(u & 0xff) / 255, ((u >>> 8) & 0xff) / 255, ((u >>> 16) & 0xff) / 255, ((u >>> 24) & 0xff) / 255];
  }
  return [PALETTE.gold[0], PALETTE.gold[1], PALETTE.gold[2], 1.0];
}

function _writeColorTuple(colorVar, rgba4, onChange) {
  if (colorVar && typeof colorVar === 'object') {
    if (Array.isArray(colorVar)) {
      colorVar[0] = rgba4[0];
      colorVar[1] = rgba4[1];
      colorVar[2] = rgba4[2];
      if (colorVar.length >= 4) colorVar[3] = rgba4[3];
    } else if ('value' in colorVar) {
      if (Array.isArray(colorVar.value)) {
        colorVar.value[0] = rgba4[0];
        colorVar.value[1] = rgba4[1];
        colorVar.value[2] = rgba4[2];
        if (colorVar.value.length >= 4) colorVar.value[3] = rgba4[3];
      } else if (typeof colorVar.value === 'number') {
        colorVar.value = colorToU32(rgba4);
      } else if (colorVar.value && typeof colorVar.value === 'object') {
        if ('r' in colorVar.value) {
          colorVar.value.r = rgba4[0];
          colorVar.value.g = rgba4[1];
          colorVar.value.b = rgba4[2];
          colorVar.value.a = rgba4[3];
        } else {
          colorVar.value.x = rgba4[0];
          colorVar.value.y = rgba4[1];
          colorVar.value.z = rgba4[2];
          colorVar.value.w = rgba4[3];
        }
      } else {
        colorVar.value = [...rgba4];
      }
    } else if ('r' in colorVar) {
      colorVar.r = rgba4[0];
      colorVar.g = rgba4[1];
      colorVar.b = rgba4[2];
      colorVar.a = rgba4[3];
    } else if ('x' in colorVar) {
      colorVar.x = rgba4[0];
      colorVar.y = rgba4[1];
      colorVar.z = rgba4[2];
      colorVar.w = rgba4[3];
    }
  }
  if (typeof onChange === 'function') onChange([...rgba4]);
}

function _formatHexColor(rgba4) {
  const hex2 = (f) =>
    Math.max(0, Math.min(255, Math.round(f * 255)))
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  return `#${hex2(rgba4[0])}${hex2(rgba4[1])}${hex2(rgba4[2])}${hex2(rgba4[3])}`;
}

let _uiExpertMode = false;

export function isExpertMode() {
  return _uiExpertMode;
}

export function setExpertMode(enabled) {
  _uiExpertMode = Boolean(enabled);
  return _uiExpertMode;
}

export const getUiExpertMode = isExpertMode;

export function uiExpertToggle(ImGuiObj, id = 'global_expert', opts = {}) {
  if (!ImGuiObj) return _uiExpertMode;
  const o = _asOpts(opts);
  const w = Number(o.width) > 0 ? Number(o.width) : 118;
  const h = Number(o.height) > 0 ? Number(o.height) : 22;
  const prev = _uiExpertMode;
  const nextIdx = segmentedTabs(ImGuiObj, `exp_${String(id)}`, ['Quick', 'Expert'], prev ? 1 : 0, {
    width: w,
    height: h,
    tone: prev ? 'amber' : 'gold',
  });
  const next = nextIdx === 1;
  if (next !== prev) {
    _uiExpertMode = next;
    if (typeof o.onChange === 'function') o.onChange(next);
  }
  const tip =
    o.tooltip ||
    o.help ||
    'Quick mode shows presets & core controls. Expert mode reveals advanced tuning, raw diagnostics & packet knobs.';
  if (typeof ImGuiObj.isItemHovered === 'function' && ImGuiObj.isItemHovered()) {
    if (typeof ImGuiObj.setTooltip === 'function') ImGuiObj.setTooltip(escImGui(tip));
  }
  return _uiExpertMode;
}

export const uiModeSwitch = uiExpertToggle;

export const VECTOR_ICON_KINDS = Object.freeze([
  'boss',
  'ritual',
  'breach',
  'expedition',
  'delirium',
  'citadel',
  'shrine',
  'chest',
  'portal',
  'waystone',
  'divine',
  'chaos',
  'exalt',
  'abyss',
  'temple',
  'sekhema',
  'star',
  'warning',
]);

const _VECTOR_ICON_DRAWERS = Object.freeze({
  boss(dl, cx, cy, r, u32, darkU32, _soft, _bright, _thick) {
    if (typeof dl.addCircleFilled === 'function') dl.addCircleFilled({ x: cx, y: cy + r * 0.08 }, r * 0.62, u32, 12);
    if (typeof dl.addTriangleFilled === 'function') {
      dl.addTriangleFilled(
        { x: cx - r * 0.72, y: cy - r * 0.15 },
        { x: cx - r * 0.92, y: cy - r * 0.88 },
        { x: cx - r * 0.22, y: cy - r * 0.45 },
        u32
      );
      dl.addTriangleFilled(
        { x: cx + r * 0.72, y: cy - r * 0.15 },
        { x: cx + r * 0.92, y: cy - r * 0.88 },
        { x: cx + r * 0.22, y: cy - r * 0.45 },
        u32
      );
    }
    if (typeof dl.addCircleFilled === 'function') {
      dl.addCircleFilled({ x: cx - r * 0.24, y: cy + r * 0.05 }, r * 0.17, darkU32, 8);
      dl.addCircleFilled({ x: cx + r * 0.24, y: cy + r * 0.05 }, r * 0.17, darkU32, 8);
    }
    if (typeof dl.addRectFilled === 'function') {
      dl.addRectFilled({ x: cx - r * 0.28, y: cy + r * 0.44 }, { x: cx + r * 0.28, y: cy + r * 0.78 }, u32, 1);
    }
  },
  ritual(dl, cx, cy, r, u32, _dark, softU32, _bright, thick) {
    if (typeof dl.addCircleFilled === 'function') dl.addCircleFilled({ x: cx, y: cy }, r * 0.85, softU32, 16);
    if (typeof dl.addCircle === 'function') {
      dl.addCircle({ x: cx, y: cy }, r * 0.85, u32, 16, thick);
      dl.addCircle({ x: cx, y: cy }, r * 0.44, u32, 12, Math.max(1, thick * 0.8));
    }
    if (typeof dl.addLine === 'function') {
      dl.addLine({ x: cx, y: cy - r }, { x: cx, y: cy + r }, u32, thick);
      dl.addLine({ x: cx - r * 0.68, y: cy + r * 0.46 }, { x: cx, y: cy - r * 0.75 }, u32, Math.max(1, thick * 0.8));
      dl.addLine({ x: cx + r * 0.68, y: cy + r * 0.46 }, { x: cx, y: cy - r * 0.75 }, u32, Math.max(1, thick * 0.8));
    }
  },
  breach(dl, cx, cy, r, u32, darkU32, _soft, _bright, thick) {
    if (typeof dl.addCircleFilled === 'function') dl.addCircleFilled({ x: cx, y: cy + r * 0.28 }, r * 0.42, u32, 12);
    if (typeof dl.addLine === 'function') {
      const fingers = [-0.72, -0.26, 0.26, 0.72];
      for (let i = 0; i < fingers.length; i++) {
        const f = fingers[i];
        const topY = cy - r * (Math.abs(f) > 0.5 ? 0.62 : 0.95);
        dl.addLine({ x: cx + f * r * 0.35, y: cy + r * 0.15 }, { x: cx + f * r * 0.95, y: topY }, u32, thick * 1.15);
      }
    }
    if (typeof dl.addCircleFilled === 'function') dl.addCircleFilled({ x: cx, y: cy + r * 0.28 }, r * 0.16, darkU32, 8);
  },
  expedition(dl, cx, cy, r, u32, _dark, _soft, _bright, thick) {
    if (typeof dl.addLine === 'function') {
      dl.addLine({ x: cx - r * 0.75, y: cy + r * 0.75 }, { x: cx + r * 0.75, y: cy - r * 0.75 }, u32, thick * 1.1);
      dl.addLine({ x: cx - r * 0.75, y: cy - r * 0.75 }, { x: cx + r * 0.75, y: cy + r * 0.75 }, u32, thick * 1.1);
    }
    if (typeof dl.addCircleFilled === 'function') dl.addCircleFilled({ x: cx, y: cy }, r * 0.32, u32, 10);
    if (typeof dl.addCircle === 'function') dl.addCircle({ x: cx, y: cy }, r * 0.78, withAlphaU32(u32, 0.65), 14, 1.0);
  },
  delirium(dl, cx, cy, r, u32, _dark, softU32, brightU32, thick) {
    if (typeof dl.addQuadFilled === 'function') {
      dl.addQuadFilled(
        { x: cx, y: cy - r * 0.95 },
        { x: cx + r * 0.75, y: cy },
        { x: cx, y: cy + r * 0.95 },
        { x: cx - r * 0.75, y: cy },
        softU32
      );
    }
    if (typeof dl.addLine === 'function') {
      dl.addLine({ x: cx, y: cy - r * 0.95 }, { x: cx + r * 0.75, y: cy }, u32, thick);
      dl.addLine({ x: cx + r * 0.75, y: cy }, { x: cx, y: cy + r * 0.95 }, u32, thick);
      dl.addLine({ x: cx, y: cy + r * 0.95 }, { x: cx - r * 0.75, y: cy }, u32, thick);
      dl.addLine({ x: cx - r * 0.75, y: cy }, { x: cx, y: cy - r * 0.95 }, u32, thick);
      dl.addLine({ x: cx, y: cy - r * 0.78 }, { x: cx - r * 0.2, y: cy - r * 0.15 }, brightU32, thick);
      dl.addLine({ x: cx - r * 0.2, y: cy - r * 0.15 }, { x: cx + r * 0.2, y: cy + r * 0.18 }, brightU32, thick);
      dl.addLine({ x: cx + r * 0.2, y: cy + r * 0.18 }, { x: cx, y: cy + r * 0.78 }, brightU32, thick);
    }
  },
  citadel(dl, cx, cy, r, u32, darkU32) {
    if (typeof dl.addRectFilled !== 'function') return;
    dl.addRectFilled({ x: cx - r * 0.8, y: cy - r * 0.1 }, { x: cx + r * 0.8, y: cy + r * 0.82 }, u32, 1);
    dl.addRectFilled({ x: cx - r * 0.8, y: cy - r * 0.65 }, { x: cx - r * 0.42, y: cy - r * 0.05 }, u32, 1);
    dl.addRectFilled({ x: cx - r * 0.22, y: cy - r * 0.88 }, { x: cx + r * 0.22, y: cy - r * 0.05 }, u32, 1);
    dl.addRectFilled({ x: cx + r * 0.42, y: cy - r * 0.65 }, { x: cx + r * 0.8, y: cy - r * 0.05 }, u32, 1);
    dl.addRectFilled({ x: cx - r * 0.2, y: cy + r * 0.24 }, { x: cx + r * 0.2, y: cy + r * 0.82 }, darkU32, 2);
  },
  shrine(dl, cx, cy, r, u32, _dark, _soft, brightU32) {
    if (typeof dl.addCircle === 'function') dl.addCircle({ x: cx, y: cy }, r * 0.9, withAlphaU32(u32, 0.45), 14, 1.0);
    if (typeof dl.addQuadFilled === 'function') {
      dl.addQuadFilled(
        { x: cx, y: cy - r * 0.92 },
        { x: cx + r * 0.48, y: cy },
        { x: cx, y: cy + r * 0.92 },
        { x: cx - r * 0.48, y: cy },
        u32
      );
    } else if (typeof dl.addCircleFilled === 'function') {
      dl.addCircleFilled({ x: cx, y: cy }, r * 0.55, u32, 8);
    }
    if (typeof dl.addCircleFilled === 'function') dl.addCircleFilled({ x: cx, y: cy }, r * 0.22, brightU32, 8);
  },
  chest(dl, cx, cy, r, u32, _dark, softU32, brightU32, thick) {
    if (typeof dl.addRectFilled === 'function') {
      dl.addRectFilled({ x: cx - r * 0.85, y: cy - r * 0.52 }, { x: cx + r * 0.85, y: cy + r * 0.68 }, softU32, 2);
      dl.addRectFilled({ x: cx - r * 0.85, y: cy - r * 0.52 }, { x: cx + r * 0.85, y: cy - r * 0.14 }, u32, 2);
      dl.addRectFilled({ x: cx - r * 0.18, y: cy - r * 0.18 }, { x: cx + r * 0.18, y: cy + r * 0.26 }, brightU32, 1);
    }
    if (typeof dl.addRect === 'function') {
      dl.addRect({ x: cx - r * 0.85, y: cy - r * 0.52 }, { x: cx + r * 0.85, y: cy + r * 0.68 }, u32, 2, 0, thick);
    }
  },
  portal(dl, cx, cy, r, u32, _dark, softU32, brightU32, thick) {
    if (typeof dl.addCircleFilled === 'function') dl.addCircleFilled({ x: cx, y: cy }, r * 0.88, softU32, 16);
    if (typeof dl.addCircle === 'function') {
      dl.addCircle({ x: cx, y: cy }, r * 0.88, u32, 16, thick);
      dl.addCircle({ x: cx, y: cy }, r * 0.54, withAlphaU32(u32, 0.85), 14, Math.max(1, thick * 0.8));
    }
    if (typeof dl.addCircleFilled === 'function') dl.addCircleFilled({ x: cx, y: cy }, r * 0.24, brightU32, 10);
  },
  waystone(dl, cx, cy, r, u32, _dark, softU32, _bright, thick) {
    if (typeof dl.addNgonFilled === 'function') dl.addNgonFilled({ x: cx, y: cy }, r * 0.88, softU32, 6);
    if (typeof dl.addNgon === 'function') dl.addNgon({ x: cx, y: cy }, r * 0.88, u32, 6, thick);
    else if (typeof dl.addCircle === 'function') dl.addCircle({ x: cx, y: cy }, r * 0.85, u32, 6, thick);
    if (typeof dl.addLine === 'function') {
      dl.addLine({ x: cx, y: cy - r * 0.5 }, { x: cx, y: cy + r * 0.5 }, u32, thick);
      dl.addLine({ x: cx - r * 0.38, y: cy }, { x: cx + r * 0.38, y: cy }, u32, thick);
    }
  },
  divine(dl, cx, cy, r, u32, darkU32) {
    if (typeof dl.addCircleFilled === 'function') dl.addCircleFilled({ x: cx, y: cy }, r * 0.72, u32, 14);
    if (typeof dl.addCircle === 'function') dl.addCircle({ x: cx, y: cy }, r * 0.96, withAlphaU32(u32, 0.75), 16, 1.0);
    if (typeof dl.addCircleFilled === 'function') {
      dl.addCircleFilled({ x: cx - r * 0.24, y: cy }, r * 0.2, darkU32, 8);
      dl.addCircleFilled({ x: cx + r * 0.24, y: cy }, r * 0.2, darkU32, 8);
    }
  },
  chaos(dl, cx, cy, r, u32, _dark, softU32, _bright, thick) {
    if (typeof dl.addCircleFilled === 'function') dl.addCircleFilled({ x: cx, y: cy }, r * 0.84, softU32, 14);
    if (typeof dl.addCircle === 'function') dl.addCircle({ x: cx, y: cy }, r * 0.84, u32, 14, thick);
    if (typeof dl.addTriangleFilled === 'function') {
      dl.addTriangleFilled(
        { x: cx, y: cy - r * 0.56 },
        { x: cx + r * 0.5, y: cy + r * 0.38 },
        { x: cx - r * 0.5, y: cy + r * 0.38 },
        u32
      );
    }
  },
  exalt(dl, cx, cy, r, u32, _dark, _soft, _bright, thick) {
    if (typeof dl.addCircle === 'function') dl.addCircle({ x: cx, y: cy }, r * 0.86, u32, 14, thick);
    if (typeof dl.addQuadFilled === 'function') {
      dl.addQuadFilled(
        { x: cx, y: cy - r * 0.72 },
        { x: cx + r * 0.24, y: cy },
        { x: cx, y: cy + r * 0.72 },
        { x: cx - r * 0.24, y: cy },
        u32
      );
      dl.addQuadFilled(
        { x: cx - r * 0.72, y: cy },
        { x: cx, y: cy - r * 0.24 },
        { x: cx + r * 0.72, y: cy },
        { x: cx, y: cy + r * 0.24 },
        u32
      );
    }
  },
  abyss(dl, cx, cy, r, u32, _dark, softU32, brightU32, thick) {
    if (typeof dl.addCircleFilled === 'function') dl.addCircleFilled({ x: cx, y: cy }, r * 0.55, softU32, 12);
    if (typeof dl.addLine === 'function') {
      dl.addLine({ x: cx - r * 0.88, y: cy + r * 0.25 }, { x: cx - r * 0.22, y: cy - r * 0.35 }, u32, thick * 1.2);
      dl.addLine({ x: cx - r * 0.22, y: cy - r * 0.35 }, { x: cx + r * 0.22, y: cy + r * 0.35 }, u32, thick * 1.2);
      dl.addLine({ x: cx + r * 0.22, y: cy + r * 0.35 }, { x: cx + r * 0.88, y: cy - r * 0.25 }, u32, thick * 1.2);
    }
    if (typeof dl.addCircleFilled === 'function') dl.addCircleFilled({ x: cx, y: cy }, r * 0.22, brightU32, 8);
  },
  temple(dl, cx, cy, r, u32) {
    if (typeof dl.addRectFilled !== 'function') return;
    dl.addRectFilled({ x: cx - r * 0.9, y: cy + r * 0.25 }, { x: cx + r * 0.9, y: cy + r * 0.75 }, u32, 1);
    dl.addRectFilled({ x: cx - r * 0.62, y: cy - r * 0.25 }, { x: cx + r * 0.62, y: cy + r * 0.2 }, u32, 1);
    dl.addRectFilled({ x: cx - r * 0.32, y: cy - r * 0.75 }, { x: cx + r * 0.32, y: cy - r * 0.3 }, u32, 1);
  },
  sekhema(dl, cx, cy, r, u32, _dark, _soft, _bright, thick) {
    if (typeof dl.addTriangleFilled === 'function') {
      dl.addTriangleFilled(
        { x: cx - r * 0.68, y: cy - r * 0.78 },
        { x: cx + r * 0.68, y: cy - r * 0.78 },
        { x: cx, y: cy + r * 0.05 },
        u32
      );
      dl.addTriangleFilled(
        { x: cx - r * 0.68, y: cy + r * 0.78 },
        { x: cx + r * 0.68, y: cy + r * 0.78 },
        { x: cx, y: cy - r * 0.05 },
        withAlphaU32(u32, 0.72)
      );
    }
    if (typeof dl.addLine === 'function') {
      dl.addLine({ x: cx - r * 0.78, y: cy - r * 0.82 }, { x: cx + r * 0.78, y: cy - r * 0.82 }, u32, thick);
      dl.addLine({ x: cx - r * 0.78, y: cy + r * 0.82 }, { x: cx + r * 0.78, y: cy + r * 0.82 }, u32, thick);
    }
  },
  warning(dl, cx, cy, r, u32, darkU32, _soft, _bright, thick) {
    if (typeof dl.addTriangleFilled === 'function') {
      dl.addTriangleFilled(
        { x: cx, y: cy - r * 0.92 },
        { x: cx + r * 0.9, y: cy + r * 0.76 },
        { x: cx - r * 0.9, y: cy + r * 0.76 },
        u32
      );
    }
    if (typeof dl.addLine === 'function') {
      dl.addLine({ x: cx, y: cy - r * 0.36 }, { x: cx, y: cy + r * 0.22 }, darkU32, thick * 1.2);
    }
    if (typeof dl.addCircleFilled === 'function') {
      dl.addCircleFilled({ x: cx, y: cy + r * 0.48 }, Math.max(1.2, r * 0.14), darkU32, 8);
    }
  },
  star(dl, cx, cy, r, u32) {
    if (typeof dl.addQuadFilled === 'function') {
      dl.addQuadFilled(
        { x: cx, y: cy - r },
        { x: cx + r * 0.28, y: cy },
        { x: cx, y: cy + r },
        { x: cx - r * 0.28, y: cy },
        u32
      );
      dl.addQuadFilled(
        { x: cx - r, y: cy },
        { x: cx, y: cy - r * 0.28 },
        { x: cx + r, y: cy },
        { x: cx, y: cy + r * 0.28 },
        u32
      );
    } else if (typeof dl.addCircleFilled === 'function') {
      dl.addCircleFilled({ x: cx, y: cy }, r * 0.6, u32, 10);
    }
  },
});

export function drawVectorIcon(dl, kind, center, radius = 8, col = colorToU32(PALETTE.gold)) {
  if (!dl || !center || !Number.isFinite(center.x) || !Number.isFinite(center.y)) return;
  const r = Math.max(3, Number(radius) || 8);
  const u32 = _resolveU32(col, PALETTE.gold);
  const darkU32 = colorToU32(PALETTE.bgObsidian);
  const softU32 = withAlphaU32(u32, 0.28);
  const brightU32 = colorToU32(PALETTE.textPrimary);
  const thick = Math.max(1.1, r * 0.17);
  const iconKey = String(kind || 'star').toLowerCase();
  const drawer = Object.prototype.hasOwnProperty.call(_VECTOR_ICON_DRAWERS, iconKey)
    ? _VECTOR_ICON_DRAWERS[iconKey]
    : _VECTOR_ICON_DRAWERS.star;
  drawer(dl, center.x, center.y, r, u32, darkU32, softU32, brightU32, thick);
}

export function drawAffixPips(dl, pos, prefixes = [], suffixes = [], opts = {}) {
  const o = _asOpts(opts);
  const maxP = Math.max(1, Math.min(6, Number(o.maxPrefixes) || 3));
  const maxS = Math.max(1, Math.min(6, Number(o.maxSuffixes) || 3));
  const pipW = Math.max(6, Number(o.pipWidth) || 10);
  const pipH = Math.max(5, Number(o.pipHeight) || 7);
  const gap = Math.max(2, Number(o.gap) || 3);
  const groupGap = Math.max(6, Number(o.groupGap) || 10);
  const totalW = (maxP + maxS) * pipW + (maxP + maxS - 2) * gap + groupGap;
  if (!dl || !pos || typeof dl.addRectFilled !== 'function') {
    return { width: totalW, height: pipH };
  }

  const normList = (src, maxSlots) => {
    if (typeof src === 'number') {
      const n = Math.max(0, Math.min(maxSlots, Math.round(src)));
      const out = [];
      for (let i = 0; i < n; i++) out.push({ filled: true });
      return out;
    }
    return Array.isArray(src) ? src.slice(0, maxSlots) : [];
  };
  const pList = normList(prefixes, maxP);
  const sList = normList(suffixes, maxS);
  const emptyBg = colorToU32(PALETTE.bgWell);
  const emptyBorder = colorToU32(PALETTE.border);
  const t1Glow = colorToU32(PALETTE.goldBright);

  const paintSlot = (x0, y0, slot, defaultCol) => {
    const filled = slot && slot.open !== true;
    if (!filled) {
      dl.addRectFilled({ x: x0, y: y0 }, { x: x0 + pipW, y: y0 + pipH }, emptyBg, 2);
      if (typeof dl.addRect === 'function') {
        dl.addRect({ x: x0, y: y0 }, { x: x0 + pipW, y: y0 + pipH }, emptyBorder, 2);
      }
      return;
    }
    const isT1 = slot.isT1 === true || Number(slot.tier) === 1;
    const fillCol = slot.tone ? _resolveU32(slot.tone, defaultCol) : isT1 ? t1Glow : colorToU32(defaultCol);
    dl.addRectFilled({ x: x0, y: y0 }, { x: x0 + pipW, y: y0 + pipH }, fillCol, 2);
    if (typeof dl.addRect === 'function') {
      dl.addRect(
        { x: x0, y: y0 },
        { x: x0 + pipW, y: y0 + pipH },
        isT1 ? colorToU32(PALETTE.textPrimary) : withAlphaU32(fillCol, 0.9),
        2,
        0,
        isT1 ? 1.2 : 0.9
      );
    }
  };

  let curX = pos.x;
  const y0 = pos.y;
  for (let i = 0; i < maxP; i++) {
    paintSlot(curX, y0, pList[i], PALETTE.cyan);
    curX += pipW + (i < maxP - 1 ? gap : 0);
  }
  if (typeof dl.addCircleFilled === 'function') {
    dl.addCircleFilled({ x: curX + groupGap * 0.5, y: y0 + pipH * 0.5 }, 1.6, colorToU32(PALETTE.textMuted), 8);
  }
  curX += groupGap;
  for (let i = 0; i < maxS; i++) {
    paintSlot(curX, y0, sList[i], PALETTE.emerald);
    curX += pipW + (i < maxS - 1 ? gap : 0);
  }
  return { width: totalW, height: pipH };
}

function _anchorEdgePointerOrigin(origin, loX, hiX, loY, hiY) {
  if (origin.x < loX || origin.x > hiX || origin.y < loY || origin.y > hiY) {
    return { x: (loX + hiX) * 0.5, y: (loY + hiY) * 0.5 };
  }
  return origin;
}

export function drawEdgePointer(dl, origin, target, viewport, col = colorToU32(PALETTE.gold), opts = {}) {
  const o = _asOpts(opts);
  if (!origin || !target || !viewport) {
    return { clamped: false, pos: target || { x: 0, y: 0 }, angle: 0 };
  }
  const minX = Number(viewport.minX ?? viewport.pos?.x ?? viewport.x ?? 0);
  const minY = Number(viewport.minY ?? viewport.pos?.y ?? viewport.y ?? 0);
  const maxX = Number(
    viewport.maxX ?? (viewport.size ? minX + viewport.size.x : minX + (Number(viewport.w ?? viewport.width) || 320))
  );
  const maxY = Number(
    viewport.maxY ?? (viewport.size ? minY + viewport.size.y : minY + (Number(viewport.h ?? viewport.height) || 240))
  );
  const margin = Math.max(4, Number(o.margin) || 14);
  const loX = minX + margin;
  const hiX = Math.max(loX + 2, maxX - margin);
  const loY = minY + margin;
  const hiY = Math.max(loY + 2, maxY - margin);

  if (
    !Number.isFinite(minX) ||
    !Number.isFinite(minY) ||
    !Number.isFinite(maxX) ||
    !Number.isFinite(maxY) ||
    !Number.isFinite(origin.x) ||
    !Number.isFinite(origin.y) ||
    !Number.isFinite(target.x) ||
    !Number.isFinite(target.y)
  ) {
    return { clamped: false, pos: { x: 0, y: 0 }, angle: 0 };
  }
  const anchor = _anchorEdgePointerOrigin(origin, loX, hiX, loY, hiY);
  const ox = anchor.x;
  const oy = anchor.y;
  const dx = target.x - ox;
  const dy = target.y - oy;
  const angle = Math.atan2(dy, dx);

  if (target.x >= loX && target.x <= hiX && target.y >= loY && target.y <= hiY) {
    return { clamped: false, pos: { x: target.x, y: target.y }, angle };
  }

  let tMin = Infinity;
  if (Math.abs(dx) > 1e-6) {
    const tL = (loX - ox) / dx;
    const tR = (hiX - ox) / dx;
    if (tL > 0 && tL < tMin) tMin = tL;
    if (tR > 0 && tR < tMin) tMin = tR;
  }
  if (Math.abs(dy) > 1e-6) {
    const tT = (loY - oy) / dy;
    const tB = (hiY - oy) / dy;
    if (tT > 0 && tT < tMin) tMin = tT;
    if (tB > 0 && tB < tMin) tMin = tB;
  }
  if (!Number.isFinite(tMin) || tMin <= 0) tMin = 1;
  const px = Math.max(loX, Math.min(hiX, ox + dx * tMin));
  const py = Math.max(loY, Math.min(hiY, oy + dy * tMin));

  if (dl) {
    const u32 = _resolveU32(col, PALETTE.gold);
    const sz = Math.max(5, Number(o.size) || 8);
    const ux = Math.cos(angle);
    const uy = Math.sin(angle);
    const nx = -uy;
    const ny = ux;
    const tip = { x: px + ux * sz * 0.7, y: py + uy * sz * 0.7 };
    const left = { x: px - ux * sz * 0.65 + nx * sz * 0.6, y: py - uy * sz * 0.65 + ny * sz * 0.6 };
    const right = { x: px - ux * sz * 0.65 - nx * sz * 0.6, y: py - uy * sz * 0.65 - ny * sz * 0.6 };

    if (typeof dl.addTriangleFilled === 'function') {
      dl.addTriangleFilled(tip, left, right, u32);
    }
    if (typeof dl.addTriangle === 'function') {
      dl.addTriangle(tip, left, right, colorToU32(PALETTE.bgObsidian), 1.2);
    }
    if (o.icon) {
      drawVectorIcon(dl, o.icon, { x: px - ux * (sz + 7), y: py - uy * (sz + 7) }, Math.max(5, sz * 0.75), u32);
    }
    if (o.label && typeof dl.addText === 'function') {
      const lbl = rawDrawText(o.label);
      const lx = Math.max(minX + 4, Math.min(maxX - lbl.length * 7 - 4, px - ux * (sz + 14) - lbl.length * 3.5));
      const ly = Math.max(minY + 2, Math.min(maxY - 16, py - uy * (sz + 14) - 6));
      dl.addText(lbl, { x: lx, y: ly }, u32);
    }
  }

  return { clamped: true, pos: { x: px, y: py }, angle };
}

function _resolveButtonVariantTone(variant, explicitTone) {
  if (explicitTone !== undefined) return resolveToneColor(explicitTone, PALETTE.gold);
  switch (String(variant || 'secondary').toLowerCase()) {
    case 'primary':
    case 'gold':
      return PALETTE.gold;
    case 'emerald':
    case 'ok':
    case 'success':
      return PALETTE.emerald;
    case 'danger':
    case 'crimson':
      return PALETTE.crimson;
    case 'warn':
    case 'amber':
      return PALETTE.amber;
    case 'info':
    case 'cyan':
      return PALETTE.cyan;
    case 'ghost':
      return PALETTE.textSecondary;
    default:
      return PALETTE.gold;
  }
}

export function uiButton(ImGuiObj, label, opts = {}) {
  if (!ImGuiObj) return false;
  const o = _asOpts(opts);
  const variant = _lowerVariant(o.variant || 'secondary');
  const rawLabel = typeof label === 'string' ? label : String(label ?? 'Button');
  const lblInfo = _uiButtonLabelInfo(rawLabel, o.id);
  const fullId = lblInfo.fullId;
  const visLabel = lblInfo.visLabel;
  const toneRgba = _resolveButtonVariantTone(variant, o.tone);
  const compact = !!o.compact;
  const h = Number(o.height) > 0 ? Number(o.height) : compact ? 20 : 24;
  const padX = compact ? 8 : 12;
  const iconSpace = o.icon ? 16 : 0;
  const badgeRaw = o.badge !== undefined && o.badge !== null && o.badge !== '' ? rawDrawText(o.badge) : '';
  const badgeW = badgeRaw ? measureText(ImGuiObj, badgeRaw).x + 12 : 0;
  const txtSz = measureText(ImGuiObj, visLabel);
  const autoW = Math.max(compact ? 28 : 56, Math.ceil(txtSz.x + padX * 2 + iconSpace + (badgeW ? badgeW + 6 : 0)));
  const w =
    o.fullWidth || Number(o.width) < 0
      ? getEffectiveAvailWidth(ImGuiObj, autoW)
      : Number(o.width) > 0
        ? Number(o.width)
        : autoW;

  if (o.disabled) {
    return _uiButtonDisabled(
      ImGuiObj,
      o,
      variant,
      rawLabel,
      fullId,
      visLabel,
      toneRgba,
      h,
      padX,
      iconSpace,
      badgeRaw,
      badgeW,
      txtSz,
      w
    );
  }
  return _uiButtonRenderInner(
    ImGuiObj,
    o,
    variant,
    rawLabel,
    fullId,
    visLabel,
    toneRgba,
    h,
    padX,
    iconSpace,
    badgeRaw,
    badgeW,
    txtSz,
    w
  );
}

const _v2Slots = [
  { x: 0, y: 0 },
  { x: 0, y: 0 },
  { x: 0, y: 0 },
  { x: 0, y: 0 },
];
function _v2(slot, x, y) {
  const v = _v2Slots[slot];
  v.x = x;
  v.y = y;
  return v;
}
const _btnAnimKeyCache = new Map();
const _variantLowerCache = new Map();
function _lowerVariant(v) {
  let s = _variantLowerCache.get(v);
  if (s === undefined) {
    s = String(v).toLowerCase();
    if (_variantLowerCache.size >= 256) _variantLowerCache.clear();
    _variantLowerCache.set(v, s);
  }
  return s;
}
const _btnLabelInfoCache = new Map();
function _uiButtonLabelInfo(rawLabel, id) {
  let inner = _btnLabelInfoCache.get(rawLabel);
  if (inner === undefined) {
    if (_btnLabelInfoCache.size >= 2048) _btnLabelInfoCache.clear();
    inner = new Map();
    _btnLabelInfoCache.set(rawLabel, inner);
  }
  const idKey = id ? id : '';
  let info = inner.get(idKey);
  if (info === undefined) {
    info = {
      fullId: rawLabel.includes('##') ? rawLabel : id ? `${rawLabel}##${String(id)}` : rawLabel,
      visLabel: rawDrawText(stripImGuiId(rawLabel)),
    };
    if (inner.size >= 64) inner.clear();
    inner.set(idKey, info);
  }
  return info;
}
function _btnAnimKeyForLabel(rawLabel) {
  let k = _btnAnimKeyCache.get(rawLabel);
  if (k === undefined) {
    if (_btnAnimKeyCache.size >= 2048) _btnAnimKeyCache.clear();
    k = `btn_h_${rawLabel.includes('##') ? rawLabel.slice(rawLabel.indexOf('##')) : rawLabel}`;
    _btnAnimKeyCache.set(rawLabel, k);
  }
  return k;
}

function _uiButtonDisabled(
  ImGuiObj,
  o,
  variant,
  rawLabel,
  fullId,
  visLabel,
  toneRgba,
  h,
  padX,
  iconSpace,
  badgeRaw,
  badgeW,
  txtSz,
  w
) {
  return !!withDisabled(ImGuiObj, true, () =>
    _uiButtonRenderInner(
      ImGuiObj,
      o,
      variant,
      rawLabel,
      fullId,
      visLabel,
      toneRgba,
      h,
      padX,
      iconSpace,
      badgeRaw,
      badgeW,
      txtSz,
      w
    )
  );
}

function _uiButtonRenderInner(
  ImGuiObj,
  o,
  variant,
  rawLabel,
  fullId,
  visLabel,
  toneRgba,
  h,
  padX,
  iconSpace,
  badgeRaw,
  badgeW,
  txtSz,
  w
) {
  const dl = getWindowDrawListSafe(ImGuiObj);
  if (
    dl &&
    typeof ImGuiObj.invisibleButton === 'function' &&
    typeof ImGuiObj.getCursorScreenPos === 'function' &&
    typeof dl.addRectFilled === 'function'
  ) {
    const pos = ImGuiObj.getCursorScreenPos();
    const hit = safeInvisibleButton(ImGuiObj, fullId, w, h);
    const clicked = !o.disabled && hit;
    const hovered = !o.disabled && typeof ImGuiObj.isItemHovered === 'function' ? !!ImGuiObj.isItemHovered() : false;
    const held = !o.disabled && typeof ImGuiObj.isItemActive === 'function' ? !!ImGuiObj.isItemActive() : false;
    const hv = animStep(
      o.id ? _pk('btn_h_', o.id) : _btnAnimKeyForLabel(rawLabel),
      held ? 1.0 : hovered ? 0.65 : o.active ? 0.45 : 0.0,
      20,
      ImGuiObj
    );

    const isFilledVariant =
      variant === 'primary' || variant === 'gold' || variant === 'emerald' || variant === 'danger';
    const isGhost = variant === 'ghost';

    const baseBg = isGhost
      ? withAlphaRgba(PALETTE.bgElevated, 0.0 + 0.55 * hv)
      : isFilledVariant
        ? withAlphaRgba(toneRgba, (o.active ? 0.34 : 0.22) + 0.18 * hv)
        : lerpU32(colorToU32(PALETTE.bgElevated), withAlphaRgba(toneRgba, 0.24), hv);

    const pMax = _v2(0, pos.x + w, pos.y + h);
    dl.addRectFilled(pos, pMax, baseBg, 5);

    if (!isGhost && hv > 0.02 && typeof dl.addRectFilledMultiColor === 'function') {
      dl.addRectFilledMultiColor(
        _v2(1, pos.x + 2, pos.y + 1),
        _v2(2, pMax.x - 2, pos.y + Math.max(3, h * 0.4)),
        withAlphaRgba(toneRgba, 0.18 * hv),
        withAlphaRgba(toneRgba, 0.18 * hv),
        colorToU32(toneRgba[0], toneRgba[1], toneRgba[2], 0),
        colorToU32(toneRgba[0], toneRgba[1], toneRgba[2], 0)
      );
    }

    if (typeof dl.addRect === 'function') {
      const borderCol = isGhost
        ? withAlphaRgba(toneRgba, o.active ? 0.72 : 0.42 * hv)
        : isFilledVariant || o.active
          ? withAlphaRgba(toneRgba, 0.7 + 0.3 * hv)
          : lerpU32(colorToU32(PALETTE.border), withAlphaRgba(toneRgba, 0.9), hv);
      if (!isGhost || o.active || hv > 0.05) {
        dl.addRect(pos, pMax, borderCol, 5, 0, o.active ? 1.4 : 1.0);
      }
    }

    if (Number(o._progressFrac) > 0 && Number(o._progressFrac) <= 1) {
      const bw = Math.max(2, (w - 4) * Number(o._progressFrac));
      dl.addRectFilled(
        _v2(1, pos.x + 2, pMax.y - 3),
        _v2(2, pos.x + 2 + bw, pMax.y - 1),
        withAlphaRgba(toneRgba, 0.95),
        1
      );
    }

    const lineH = typeof ImGuiObj.getTextLineHeight === 'function' ? ImGuiObj.getTextLineHeight() : 14;
    const contentW = txtSz.x + iconSpace + (badgeW ? badgeW + 6 : 0);
    let curX = pos.x + Math.max(padX * 0.6, (w - contentW) * 0.5);
    const midY = pos.y + h * 0.5;

    if (o.icon) {
      drawVectorIcon(dl, o.icon, _v2(1, curX + 6, midY), Math.min(6.5, h * 0.28), withAlphaRgba(toneRgba, 0.98));
      curX += iconSpace;
    }

    if (visLabel && typeof dl.addText === 'function') {
      const availTxtW = Math.max(12, pMax.x - curX - (badgeW ? badgeW + 10 : 6));
      const fitLbl = fitTextToWidth(ImGuiObj, visLabel, availTxtW);
      const textCol =
        isFilledVariant || o.active || hv > 0.35
          ? colorToU32(PALETTE.textPrimary)
          : variant === 'ghost'
            ? colorToU32(PALETTE.textSecondary)
            : colorToU32(PALETTE.textPrimary);
      dl.addText(fitLbl, _v2(1, curX, pos.y + Math.max(1, (h - lineH) * 0.5)), textCol);
      curX += measureText(ImGuiObj, fitLbl).x + 6;
    }

    if (badgeRaw && typeof dl.addText === 'function') {
      const bh = Math.min(h - 4, lineH + 2);
      const bx = Math.min(pMax.x - badgeW - 4, curX);
      const by = pos.y + (h - bh) * 0.5;
      dl.addRectFilled(_v2(1, bx, by), _v2(2, bx + badgeW, by + bh), withAlphaRgba(toneRgba, 0.2), bh * 0.5);
      dl.addText(badgeRaw, _v2(1, bx + 6, by + Math.max(0, (bh - lineH) * 0.5)), withAlphaRgba(toneRgba, 1.0));
    }

    if ((o.tooltip || o.help) && hovered && typeof ImGuiObj.setTooltip === 'function') {
      ImGuiObj.setTooltip(escImGui(o.tooltip || o.help));
    }
    return clicked;
  }

  if (typeof ImGuiObj.button === 'function') {
    const hit = !!ImGuiObj.button(rawDrawText(fullId), { x: w, y: h });
    const clicked = !o.disabled && hit;
    if (
      (o.tooltip || o.help) &&
      typeof ImGuiObj.isItemHovered === 'function' &&
      ImGuiObj.isItemHovered() &&
      typeof ImGuiObj.setTooltip === 'function'
    ) {
      ImGuiObj.setTooltip(escImGui(o.tooltip || o.help));
    }
    return clicked;
  }
  return false;
}

const _confirmButtonStates = new Map();
const MAX_CONFIRM_STATES = 256;

export function resetConfirmButtons() {
  _confirmButtonStates.clear();
}

export function uiConfirmButton(ImGuiObj, label, opts = {}) {
  if (!ImGuiObj) return false;
  const o = _asOpts(opts);
  const rawLabel = String(label ?? 'Reset');
  const key = String(o.id || rawLabel);
  const timeoutSec = Math.max(0.5, Number(o.timeoutSec) || 3.5);
  const now = typeof ImGuiObj.getTime === 'function' ? Number(ImGuiObj.getTime()) || 0 : Date.now() * 0.001;

  let armed = _confirmButtonStates.get(key) || null;
  let remaining = 0;
  if (armed) {
    remaining = timeoutSec - (now - armed.armedAt);
    if (remaining <= 0 || remaining > timeoutSec + 1) {
      _confirmButtonStates.delete(key);
      armed = null;
      remaining = 0;
    }
  }

  const isArmed = Boolean(armed);
  const baseVis = stripImGuiId(rawLabel);
  const idPart = rawLabel.includes('##') ? rawLabel.slice(rawLabel.indexOf('##')) : `##cfm_${key}`;
  const confirmBase = String(o.confirmLabel || `Confirm ${baseVis}?`);
  const dispLabel = isArmed ? `${confirmBase} (${Math.ceil(remaining)}s)${idPart}` : `${baseVis}${idPart}`;

  const clicked = uiButton(ImGuiObj, dispLabel, {
    ...o,
    variant: isArmed ? 'danger' : o.variant || 'secondary',
    tone: isArmed ? 'crimson' : o.tone || (o.variant === 'danger' ? 'crimson' : 'amber'),
    active: isArmed,
    _progressFrac: isArmed ? Math.max(0.02, Math.min(1, remaining / timeoutSec)) : 0,
    tooltip: isArmed ? 'Click again to confirm, or right-click to cancel.' : o.tooltip || o.help,
  });

  if (isArmed && typeof ImGuiObj.isItemClicked === 'function' && ImGuiObj.isItemClicked(MOUSE_BTN.RIGHT)) {
    _confirmButtonStates.delete(key);
    return false;
  }

  if (clicked) {
    if (isArmed) {
      _confirmButtonStates.delete(key);
      return true;
    }
    if (_confirmButtonStates.size >= MAX_CONFIRM_STATES) {
      const oldest = _confirmButtonStates.keys().next().value;
      if (oldest !== undefined) _confirmButtonStates.delete(oldest);
    }
    _confirmButtonStates.set(key, { armedAt: now });
  }
  return false;
}

export function withAccordion(ImGuiObj, id, title, fnOrOpts, optsOrFn) {
  if (!ImGuiObj) return false;
  const fn = typeof fnOrOpts === 'function' ? fnOrOpts : typeof optsOrFn === 'function' ? optsOrFn : null;
  const o = typeof fnOrOpts === 'function' ? _asOpts(optsOrFn) : _asOpts(fnOrOpts);

  const key = String(id ?? title ?? 'acc');
  const controlled = o.open !== undefined || o.isOpen !== undefined;
  const openVar = o.open !== undefined ? o.open : o.isOpen;
  let isOpen;
  if (controlled) {
    isOpen = openVar && typeof openVar === 'object' ? !!openVar.value : !!openVar;
  } else {
    if (!_accordionStates.has(key)) {
      if (_accordionStates.size >= MAX_ACCORDION_STATES) {
        const oldest = _accordionStates.keys().next().value;
        if (oldest !== undefined) _accordionStates.delete(oldest);
      }
      _accordionStates.set(key, Boolean(o.defaultOpen));
    }
    isOpen = Boolean(_accordionStates.get(key));
  }

  const toneRgba = resolveToneColor(o.tone || 'gold', PALETTE.gold);
  const dl = getWindowDrawListSafe(ImGuiObj);
  const availW = Number(o.width) > 0 ? Number(o.width) : getEffectiveAvailWidth(ImGuiObj, 240);
  const h = Number(o.height) > 0 ? Number(o.height) : 28;
  const visTitle = rawDrawText(stripImGuiId(title ?? 'Section'));

  if (
    dl &&
    typeof ImGuiObj.invisibleButton === 'function' &&
    typeof ImGuiObj.getCursorScreenPos === 'function' &&
    typeof dl.addRectFilled === 'function'
  ) {
    const pos = ImGuiObj.getCursorScreenPos();
    const clicked = safeInvisibleButton(ImGuiObj, `##acc_${key}`, availW, h);
    const hovered = typeof ImGuiObj.isItemHovered === 'function' ? !!ImGuiObj.isItemHovered() : false;
    if (clicked) {
      isOpen = !isOpen;
      if (controlled && openVar && typeof openVar === 'object') {
        openVar.value = isOpen;
      } else if (!controlled) {
        _accordionStates.set(key, isOpen);
      }
      if (typeof o.onToggle === 'function') o.onToggle(isOpen);
    }
    if ((o.tooltip || o.help) && hovered && typeof ImGuiObj.setTooltip === 'function') {
      ImGuiObj.setTooltip(escImGui(o.tooltip || o.help));
    }

    const openAnim = animStep(_pk('acc_o_', key), isOpen ? 1 : 0, 20, ImGuiObj);
    const hvAnim = animStep(_pk('acc_h_', key), hovered ? 1 : 0, 18, ImGuiObj);

    const pMax = { x: pos.x + availW, y: pos.y + h };
    const bgCol = lerpU32(
      colorToU32(PALETTE.bgHeader),
      colorToU32(PALETTE.bgElevated),
      Math.max(hvAnim * 0.7, openAnim * 0.35)
    );
    dl.addRectFilled(pos, pMax, bgCol, 5);
    if (typeof dl.addRect === 'function') {
      dl.addRect(
        pos,
        pMax,
        lerpU32(colorToU32(PALETTE.border), withAlphaRgba(toneRgba, 0.78), Math.max(openAnim * 0.55, hvAnim * 0.7)),
        5
      );
    }
    dl.addRectFilled(
      { x: pos.x, y: pos.y + 3 },
      { x: pos.x + 3, y: pMax.y - 3 },
      withAlphaRgba(toneRgba, 0.45 + 0.55 * openAnim),
      1.5
    );

    const midY = pos.y + h * 0.5;
    const chevCx = pos.x + 14;
    const ang = openAnim * (Math.PI * 0.5);
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const rotPt = (lx, ly) => ({ x: chevCx + lx * ca - ly * sa, y: midY + lx * sa + ly * ca });
    if (typeof dl.addTriangleFilled === 'function') {
      dl.addTriangleFilled(
        rotPt(-3.2, -4.4),
        rotPt(4.4, 0),
        rotPt(-3.2, 4.4),
        withAlphaRgba(toneRgba, 0.75 + 0.25 * openAnim)
      );
    }

    let leftX = pos.x + 25;
    if (o.icon) {
      drawVectorIcon(dl, o.icon, { x: leftX + 5, y: midY }, 6, withAlphaRgba(toneRgba, 0.95));
      leftX += 16;
    }

    const lineH = typeof ImGuiObj.getTextLineHeight === 'function' ? ImGuiObj.getTextLineHeight() : 14;
    let rightLimit = pMax.x - 8;
    if (o.badge !== undefined && o.badge !== null && o.badge !== '' && typeof dl.addText === 'function') {
      const bStr = rawDrawText(o.badge);
      const bSz = measureText(ImGuiObj, bStr);
      const bCol = resolveToneColor(o.badgeTone || o.tone || 'gold', PALETTE.gold);
      const bw = bSz.x + 12;
      const bh = lineH + 2;
      const bx = pMax.x - bw - 6;
      const by = pos.y + (h - bh) * 0.5;
      dl.addRectFilled({ x: bx, y: by }, { x: bx + bw, y: by + bh }, withAlphaRgba(bCol, 0.16), bh * 0.5);
      dl.addText(bStr, { x: bx + 6, y: by + 1 }, withAlphaRgba(bCol, 0.98));
      rightLimit = bx - 8;
    } else if (o.summary && typeof dl.addText === 'function') {
      const sFit = fitTextToWidth(ImGuiObj, o.summary, Math.max(36, availW * 0.42));
      const sSz = measureText(ImGuiObj, sFit);
      dl.addText(sFit, { x: pMax.x - sSz.x - 8, y: pos.y + (h - lineH) * 0.5 }, colorToU32(PALETTE.textMuted));
      rightLimit = pMax.x - sSz.x - 14;
    }

    if (typeof dl.addText === 'function') {
      const fitT = fitTextToWidth(ImGuiObj, visTitle, Math.max(24, rightLimit - leftX));
      dl.addText(
        fitT,
        { x: leftX, y: pos.y + (h - lineH) * 0.5 },
        colorToU32(isOpen ? PALETTE.textPrimary : PALETTE.textSecondary)
      );
    }
  } else if (typeof ImGuiObj.collapsingHeader === 'function') {
    isOpen = !!ImGuiObj.collapsingHeader(
      `${visTitle}##acc_${key}`,
      null,
      o.defaultOpen ? (ImGuiObj.TreeNodeFlags?.DefaultOpen ?? 32) : 0
    );
  }

  if (isOpen && typeof fn === 'function') {
    withCard(
      ImGuiObj,
      `acc_body_${key}`,
      {
        tone: o.tone || 'gold',
        rail: 'none',
        paddingX: o.paddingX !== undefined ? o.paddingX : 10,
        paddingY: o.paddingY !== undefined ? o.paddingY : 7,
        width: o.width,
        shadow: false,
        nested: true,
      },
      fn
    );
  }
  return isOpen;
}

function _drawKpiCell(ImGuiObj, dl, it, cx0, cy0, cx1, cy1, lineH, hoverMp, canHover) {
  const colRgba = resolveToneColor(it.tone || 'gold', PALETTE.gold);
  const cellH = cy1 - cy0;

  dl.addRectFilled({ x: cx0 + 8, y: cy0 + 1 }, { x: cx1 - 8, y: cy0 + 3 }, withAlphaRgba(colRgba, 0.72), 1);

  let textX = cx0 + 9;
  if (it.icon) {
    drawVectorIcon(dl, it.icon, { x: textX + 6, y: cy0 + cellH * 0.5 + 1 }, 6, withAlphaRgba(colRgba, 0.95));
    textX += 17;
  }

  const innerCellW = Math.max(20, cx1 - textX - 8);
  const lblFit = fitTextToWidth(ImGuiObj, String(it.label ?? '').toUpperCase(), innerCellW);
  dl.addText(lblFit, { x: textX, y: cy0 + 6 }, colorToU32(PALETTE.textMuted));

  const valRaw = rawDrawText(it.value ?? '-');
  const subRaw = it.sub ? rawDrawText(it.sub) : '';
  let valMaxW = innerCellW;
  if (subRaw && innerCellW > 64) {
    const subFit = fitTextToWidth(ImGuiObj, subRaw, Math.floor(innerCellW * 0.45));
    const sSz = measureText(ImGuiObj, subFit);
    dl.addText(subFit, { x: cx1 - sSz.x - 8, y: cy0 + lineH + 9 }, colorToU32(PALETTE.textMuted));
    valMaxW = Math.max(20, innerCellW - sSz.x - 6);
  }
  const valFit = fitTextToWidth(ImGuiObj, valRaw, valMaxW);
  dl.addText(valFit, { x: textX, y: cy0 + lineH + 9 }, withAlphaRgba(colRgba, 1.0));

  if (typeof it.ratio === 'number' && Number.isFinite(it.ratio)) {
    const clamped = Math.max(0, Math.min(1, it.ratio));
    const bx0 = cx0 + 8;
    const bx1 = cx1 - 8;
    const by = cy1 - 4;
    dl.addRectFilled({ x: bx0, y: by }, { x: bx1, y: by + 2.5 }, colorToU32(PALETTE.bgWell), 1);
    if (clamped > 0.01) {
      dl.addRectFilled(
        { x: bx0, y: by },
        { x: bx0 + (bx1 - bx0) * clamped, y: by + 2.5 },
        withAlphaRgba(colRgba, 0.92),
        1
      );
    }
  }

  if (it.tooltip && _isRectHoveredFast(ImGuiObj, hoverMp, canHover, cx0, cy0, cx1, cy1)) {
    if (typeof ImGuiObj.setTooltip === 'function') ImGuiObj.setTooltip(escImGui(it.tooltip));
  }
}

export function uiKpiStrip(ImGuiObj, id, items = [], opts = {}) {
  if (!ImGuiObj || !Array.isArray(items) || items.length === 0) return;
  const o = _asOpts(opts);
  const dl = getWindowDrawListSafe(ImGuiObj);
  const totalW = Number(o.width) > 0 ? Number(o.width) : getEffectiveAvailWidth(ImGuiObj, 320);
  const lineH = typeof ImGuiObj.getTextLineHeight === 'function' ? ImGuiObj.getTextLineHeight() : 14;
  const rowH = Number(o.height) > 0 ? Number(o.height) : Math.max(44, lineH * 2 + 16);
  const wrapCols = !o.singleRow && items.length >= 4 && totalW < 460 ? 2 : items.length;
  const numRows = Math.ceil(items.length / wrapCols);
  const stripH = rowH * numRows;

  if (
    dl &&
    typeof ImGuiObj.getCursorScreenPos === 'function' &&
    typeof ImGuiObj.dummy === 'function' &&
    typeof dl.addRectFilled === 'function' &&
    typeof dl.addText === 'function'
  ) {
    const pos = ImGuiObj.getCursorScreenPos();
    const pMax = { x: pos.x + totalW, y: pos.y + stripH };
    safeDummy(ImGuiObj, totalW, stripH + 2);

    dl.addRectFilled(pos, pMax, colorToU32(PALETTE.bgPanel), 6);
    if (typeof dl.addRect === 'function') {
      dl.addRect(pos, pMax, colorToU32(PALETTE.border), 6);
    }

    const stripHovered = typeof ImGuiObj.isItemHovered === 'function' ? !!ImGuiObj.isItemHovered() : true;
    const canHover = stripHovered && typeof ImGuiObj.isMouseHoveringRect === 'function';
    const hoverMp = stripHovered ? _readHoverMousePos(ImGuiObj) : null;
    const borderCol = colorToU32(PALETTE.border);

    for (let r = 0; r < numRows; r++) {
      const startIdx = r * wrapCols;
      const rowCount = Math.min(wrapCols, items.length - startIdx);
      const cellW = totalW / rowCount;
      const cy0 = pos.y + r * rowH;
      const cy1 = cy0 + rowH;

      if (r > 0 && typeof dl.addLine === 'function') {
        dl.addLine({ x: pos.x + 8, y: cy0 }, { x: pMax.x - 8, y: cy0 }, borderCol, 1.0);
      }

      for (let c = 0; c < rowCount; c++) {
        const it = _asOpts(items[startIdx + c]);
        const cx0 = pos.x + c * cellW;
        const cx1 = cx0 + cellW;
        if (c > 0 && typeof dl.addLine === 'function') {
          dl.addLine({ x: cx0, y: cy0 + 7 }, { x: cx0, y: cy1 - 7 }, borderCol, 1.0);
        }
        _drawKpiCell(ImGuiObj, dl, it, cx0, cy0, cx1, cy1, lineH, hoverMp, canHover);
      }
    }
    return;
  }

  withTable(
    ImGuiObj,
    `##kpis_${String(id)}_${items.length}`,
    items.length,
    ImGuiObj.TableFlags?.NoSavedSettings ?? 16,
    -1,
    0,
    () => {
      for (let i = 0; i < items.length; i++) {
        const it = _asOpts(items[i]);
        ImGuiObj.tableNextColumn();
        if (typeof ImGuiObj.textDisabled === 'function') ImGuiObj.textDisabled(escImGui(it.label ?? ''));
        if (typeof ImGuiObj.text === 'function') ImGuiObj.text(escImGui(it.value ?? '-'));
      }
    }
  );
}

export function uiPresetStrip(ImGuiObj, id, presets = [], activeId = '', opts = {}) {
  if (!ImGuiObj || !Array.isArray(presets) || presets.length === 0) return null;
  const o = _asOpts(opts);
  const availW = Number(o.width) > 0 ? Number(o.width) : getEffectiveAvailWidth(ImGuiObj, 300);
  const gap = Number(o.gap) >= 0 ? Number(o.gap) : 6;
  const h = Number(o.height) > 0 ? Number(o.height) : 23;
  let clickedId = null;

  if (o.label && typeof ImGuiObj.textDisabled === 'function') {
    ImGuiObj.textDisabled(escImGui(o.label));
  }

  let rowX = 0;
  for (let i = 0; i < presets.length; i++) {
    const p = presets[i];
    if (!p) continue;
    const pId = String(p.id ?? i);
    const pLbl = String(p.label ?? pId);
    const iconExtra = p.icon ? 16 : 0;
    const pillW = Math.max(54, Math.ceil(measureText(ImGuiObj, pLbl).x + 20 + iconExtra));

    if (i > 0) {
      if (rowX + gap + pillW <= availW) {
        if (typeof ImGuiObj.sameLine === 'function') ImGuiObj.sameLine(0, gap);
        rowX += gap;
      } else {
        rowX = 0;
      }
    }

    const isActive = activeId != null && String(activeId) === pId;
    const hit = uiButton(ImGuiObj, `${pLbl}##pre_${String(id)}_${pId}`, {
      variant: isActive ? 'primary' : 'secondary',
      tone: p.tone || o.tone || 'gold',
      active: isActive,
      width: pillW,
      height: h,
      icon: p.icon,
      compact: true,
      tooltip: p.desc || p.tooltip,
    });
    rowX += pillW;
    if (hit) {
      clickedId = pId;
      if (typeof o.onSelect === 'function') o.onSelect(pId, p);
    }
  }
  return clickedId;
}

const _chipLabelCache = new Map();
function _chipLabel(id, cid, lbl) {
  const sid = String(id);
  let inner = _chipLabelCache.get(sid);
  if (inner === undefined) {
    if (_chipLabelCache.size >= 128) _chipLabelCache.clear();
    inner = new Map();
    _chipLabelCache.set(sid, inner);
  }
  let ent = inner.get(cid);
  if (ent === undefined || ent.lbl !== lbl) {
    if (ent === undefined && inner.size >= 128) inner.clear();
    ent = { lbl, s: `${lbl}##chip_${sid}_${cid}` };
    inner.set(cid, ent);
  }
  return ent.s;
}

export function uiChipGroup(ImGuiObj, id, chips = [], selected = null, opts = {}) {
  const o = _asOpts(opts);
  if (!ImGuiObj || !Array.isArray(chips) || chips.length === 0) {
    return { changed: false, selected, toggledId: null };
  }
  const isSet = selected instanceof Set;
  const isArr = Array.isArray(selected);
  const isMapObj = selected && typeof selected === 'object' && !isSet && !isArr;
  const multi = o.multi !== undefined ? Boolean(o.multi) : isSet || isArr || isMapObj;

  const isSelected = (cid) => {
    if (multi) {
      if (isSet) return selected.has(cid);
      if (isArr) return selected.includes(cid);
      if (isMapObj) return Boolean(selected[cid]);
      return false;
    }
    return String(selected ?? '') === cid;
  };

  const availW = Number(o.width) > 0 ? Number(o.width) : getEffectiveAvailWidth(ImGuiObj, 300);
  const gap = Number(o.gap) >= 0 ? Number(o.gap) : 5;
  const h = Number(o.height) > 0 ? Number(o.height) : 22;

  if (o.label && typeof ImGuiObj.textDisabled === 'function') {
    ImGuiObj.textDisabled(escImGui(o.label));
  }

  let changed = false;
  let nextSelected = selected;
  let toggledId = null;
  let rowX = 0;

  for (let i = 0; i < chips.length; i++) {
    const raw = chips[i];
    const ch = _asOpts(typeof raw === 'string' ? { id: raw, label: raw } : raw);
    const cid = String(ch.id ?? ch.label ?? i);
    const lbl = String(ch.label ?? cid);
    const sel = isSelected(cid);
    const badgeStr = ch.badge !== undefined && ch.badge !== null && ch.badge !== '' ? String(ch.badge) : '';
    const chipW = Math.max(
      42,
      Math.ceil(
        measureText(ImGuiObj, lbl).x + 18 + (ch.icon ? 16 : 0) + (badgeStr ? measureText(ImGuiObj, badgeStr).x + 14 : 0)
      )
    );

    if (i > 0) {
      if (rowX + gap + chipW <= availW) {
        if (typeof ImGuiObj.sameLine === 'function') ImGuiObj.sameLine(0, gap);
        rowX += gap;
      } else {
        rowX = 0;
      }
    }

    const hit = uiButton(ImGuiObj, _chipLabel(id, cid, lbl), {
      variant: sel ? 'primary' : 'ghost',
      tone: sel ? ch.activeTone || ch.tone || o.tone || 'gold' : ch.tone || 'muted',
      active: sel,
      width: chipW,
      height: h,
      icon: ch.icon,
      badge: badgeStr || undefined,
      compact: true,
      disabled: !!ch.disabled,
      tooltip: ch.tooltip || ch.desc,
    });
    rowX += chipW;

    if (hit) {
      changed = true;
      toggledId = cid;
      if (multi) {
        if (isSet) {
          if (selected.has(cid)) selected.delete(cid);
          else selected.add(cid);
        } else if (isArr) {
          const idx = selected.indexOf(cid);
          if (idx >= 0) selected.splice(idx, 1);
          else selected.push(cid);
        } else if (isMapObj) {
          selected[cid] = !selected[cid];
        } else {
          nextSelected = [cid];
        }
      } else {
        nextSelected = cid;
      }
      if (typeof o.onChange === 'function') o.onChange(nextSelected, cid);
    }
  }

  return { changed, selected: nextSelected, toggledId };
}

const _SWATCH_PRESETS = Object.freeze([
  Object.freeze([0.855, 0.686, 0.31, 1.0]),
  Object.freeze([0.235, 0.788, 0.514, 1.0]),
  Object.freeze([0.89, 0.275, 0.318, 1.0]),
  Object.freeze([0.263, 0.835, 1.0, 1.0]),
  Object.freeze([0.659, 0.463, 0.961, 1.0]),
  Object.freeze([0.945, 0.678, 0.22, 1.0]),
  Object.freeze([0.94, 0.92, 0.88, 1.0]),
  Object.freeze([0.24, 0.28, 0.34, 0.9]),
]);

function _renderColorSwatchPopupBody(ImGuiObj, key, rgba4, o, colorMV) {
  const hsv = _rgbaToHsv(rgba4[0], rgba4[1], rgba4[2]);
  let curH = hsv.h;
  let curS = hsv.s;
  let curV = hsv.v;
  let curA = rgba4[3];
  let changed = false;
  const popDl = getWindowDrawListSafe(ImGuiObj);

  if (typeof ImGuiObj.textColored === 'function') {
    ImGuiObj.textColored(PALETTE.gold, escImGui(`Color ${_formatHexColor(rgba4)}`));
  }

  const ringSize = 112;
  if (popDl && typeof ImGuiObj.getCursorScreenPos === 'function' && typeof ImGuiObj.invisibleButton === 'function') {
    const rPos = ImGuiObj.getCursorScreenPos();
    safeInvisibleButton(ImGuiObj, `##csw_ring_${key}`, ringSize, ringSize);
    const center = { x: rPos.x + ringSize * 0.5, y: rPos.y + ringSize * 0.5 };
    const outerR = ringSize * 0.46;
    const ringThick = 13;

    if (
      typeof ImGuiObj.isItemActive === 'function' &&
      ImGuiObj.isItemActive() &&
      typeof ImGuiObj.getMousePos === 'function'
    ) {
      const mp = ImGuiObj.getMousePos();
      if (mp && Number.isFinite(mp.x)) {
        const ang = Math.atan2(mp.y - center.y, mp.x - center.x);
        curH = (((ang / (Math.PI * 2)) % 1) + 1) % 1;
        if (curS < 0.05) curS = 0.85;
        if (curV < 0.05) curV = 0.9;
        changed = true;
      }
    }

    drawColorRing(popDl, center, outerR, ringThick, 48, 1.0);
    const hAng = curH * Math.PI * 2;
    const midR = outerR - ringThick * 0.5;
    if (typeof popDl.addCircleFilled === 'function') {
      popDl.addCircleFilled(
        { x: center.x + Math.cos(hAng) * midR, y: center.y + Math.sin(hAng) * midR },
        4.5,
        colorToU32(PALETTE.textPrimary),
        12
      );
      popDl.addCircleFilled(center, outerR - ringThick - 6, colorToU32(_hsvToRgbaTuple(curH, curS, curV, curA)), 18);
    }
    if (typeof popDl.addCircle === 'function') {
      popDl.addCircle(center, outerR - ringThick - 6, colorToU32(PALETTE.border), 18, 1.2);
    }

    const bandW = 160;
    const bandH = 14;
    const bPos = ImGuiObj.getCursorScreenPos();
    safeInvisibleButton(ImGuiObj, `##csw_band_${key}`, bandW, bandH);
    if (
      typeof ImGuiObj.isItemActive === 'function' &&
      ImGuiObj.isItemActive() &&
      typeof ImGuiObj.getMousePos === 'function'
    ) {
      const mp = ImGuiObj.getMousePos();
      if (mp && Number.isFinite(mp.x)) {
        curH = Math.max(0, Math.min(0.999, (mp.x - bPos.x) / bandW));
        if (curS < 0.05) curS = 0.85;
        if (curV < 0.05) curV = 0.9;
        changed = true;
      }
    }
    drawHueBand(popDl, bPos, { x: bandW, y: bandH }, 12, 1.0);
    if (typeof popDl.addRect === 'function') {
      const hx = bPos.x + curH * bandW;
      popDl.addRect(
        { x: hx - 2, y: bPos.y - 1 },
        { x: hx + 2, y: bPos.y + bandH + 1 },
        colorToU32(PALETTE.textPrimary),
        1,
        0,
        1.5
      );
    }
  }

  if (
    uiSliderFloat(ImGuiObj, `Sat##csw_s_${key}`, curS * 100, 0, 100, {
      width: 160,
      compact: true,
      decimals: 0,
      suffix: '%',
      onChange: (v) => {
        curS = v / 100;
      },
    })
  ) {
    changed = true;
  }
  if (
    uiSliderFloat(ImGuiObj, `Val##csw_v_${key}`, curV * 100, 0, 100, {
      width: 160,
      compact: true,
      decimals: 0,
      suffix: '%',
      onChange: (v) => {
        curV = v / 100;
      },
    })
  ) {
    changed = true;
  }
  if (
    !o.noAlpha &&
    uiSliderFloat(ImGuiObj, `Alpha##csw_a_${key}`, curA * 100, 0, 100, {
      width: 160,
      compact: true,
      decimals: 0,
      suffix: '%',
      onChange: (v) => {
        curA = v / 100;
      },
    })
  ) {
    changed = true;
  }

  if (popDl && typeof ImGuiObj.invisibleButton === 'function' && typeof ImGuiObj.getCursorScreenPos === 'function') {
    for (let i = 0; i < _SWATCH_PRESETS.length; i++) {
      if (i > 0 && typeof ImGuiObj.sameLine === 'function') ImGuiObj.sameLine(0, 4);
      const sp = _SWATCH_PRESETS[i];
      const p = ImGuiObj.getCursorScreenPos();
      const hit = safeInvisibleButton(ImGuiObj, `##csw_q_${key}_${i}`, 16, 16);
      popDl.addRectFilled(p, { x: p.x + 16, y: p.y + 16 }, colorToU32(sp), 3);
      if (typeof popDl.addRect === 'function') {
        popDl.addRect(p, { x: p.x + 16, y: p.y + 16 }, colorToU32(PALETTE.border), 3);
      }
      if (hit) {
        const nextHsv = _rgbaToHsv(sp[0], sp[1], sp[2]);
        curH = nextHsv.h;
        curS = nextHsv.s;
        curV = nextHsv.v;
        curA = o.noAlpha ? 1.0 : sp[3];
        changed = true;
      }
    }
  }

  if (changed) {
    _writeColorTuple(colorMV, _hsvToRgbaTuple(curH, curS, curV, o.noAlpha ? 1.0 : curA), o.onChange);
  }
  return changed;
}

export function uiColorSwatchPopover(ImGuiObj, id, colorMV, opts = {}) {
  if (!ImGuiObj) return false;
  const o = _asOpts(opts);
  const key = String(id || 'swatch');
  const sw = Math.max(14, Number(o.width) || 22);
  const sh = Math.max(12, Number(o.height) || 16);
  const rgba4 = _readColorTuple(colorMV);
  let changed = false;

  const dl = getWindowDrawListSafe(ImGuiObj);
  const popupId = `##csw_pop_${key}`;

  if (
    dl &&
    typeof ImGuiObj.invisibleButton === 'function' &&
    typeof ImGuiObj.getCursorScreenPos === 'function' &&
    typeof dl.addRectFilled === 'function'
  ) {
    const pos = ImGuiObj.getCursorScreenPos();
    const clicked = safeInvisibleButton(ImGuiObj, `##csw_${key}`, sw, sh);
    const hovered = typeof ImGuiObj.isItemHovered === 'function' ? !!ImGuiObj.isItemHovered() : false;
    const pMax = { x: pos.x + sw, y: pos.y + sh };

    const midX = pos.x + sw * 0.5;
    const midY = pos.y + sh * 0.5;
    dl.addRectFilled(pos, pMax, colorToU32(0.18, 0.2, 0.24, 1.0), 3);
    dl.addRectFilled(pos, { x: midX, y: midY }, colorToU32(0.32, 0.34, 0.38, 1.0), 0);
    dl.addRectFilled({ x: midX, y: midY }, pMax, colorToU32(0.32, 0.34, 0.38, 1.0), 0);
    dl.addRectFilled(pos, pMax, colorToU32(rgba4), 3);
    if (typeof dl.addRect === 'function') {
      dl.addRect(
        pos,
        pMax,
        hovered ? colorToU32(PALETTE.goldBright) : colorToU32(PALETTE.border),
        3,
        0,
        hovered ? 1.4 : 1.0
      );
    }

    if (hovered && typeof ImGuiObj.setTooltip === 'function') {
      const tip = o.tooltip
        ? `${o.tooltip} (${_formatHexColor(rgba4)})`
        : `Color ${_formatHexColor(rgba4)} - click to edit`;
      ImGuiObj.setTooltip(escImGui(tip));
    }

    if (clicked && typeof ImGuiObj.openPopup === 'function') {
      ImGuiObj.openPopup(popupId);
    }
  } else if (typeof ImGuiObj.colorEdit4 === 'function') {
    const CEF = ImGuiObj.ColorEditFlags || {};
    const mv =
      colorMV && typeof colorMV === 'object' && 'value' in colorMV
        ? colorMV
        : getCachedMV(ImGuiObj, `csw_fb_${key}`, rgba4);
    const flags = (CEF.NoInputs ?? 32) | (CEF.NoLabel ?? 128) | (CEF.AlphaBar ?? 65536);
    if (ImGuiObj.colorEdit4(`##csw_fb_${key}`, mv, flags)) {
      _writeColorTuple(colorMV, _readColorTuple(mv), o.onChange);
      return true;
    }
    return false;
  }

  if (
    typeof ImGuiObj.beginPopup === 'function' &&
    typeof ImGuiObj.endPopup === 'function' &&
    ImGuiObj.beginPopup(popupId)
  ) {
    try {
      changed = _withSuspendedCardBounds(() => _renderColorSwatchPopupBody(ImGuiObj, key, rgba4, o, colorMV));
    } finally {
      ImGuiObj.endPopup();
    }
  }

  return changed;
}

export function uiToggleWithColor(ImGuiObj, id, toggleMV, colorMV, opts = {}) {
  if (!ImGuiObj) return { changed: false, toggled: false, colorChanged: false };
  const o = _asOpts(opts);
  const rawId = String(id || 'toggle_color');
  const label = o.label !== undefined ? String(o.label) : stripImGuiId(rawId);
  const sw = Math.max(16, Number(o.swatchWidth) || 22);
  const sh = Math.max(14, Number(o.swatchHeight) || 16);
  const totalW = Number(o.width) > 0 ? Number(o.width) : getEffectiveAvailWidth(ImGuiObj, 240);
  const startLocalX = typeof ImGuiObj.getCursorPosX === 'function' ? Number(ImGuiObj.getCursorPosX()) || 0 : 0;

  const toggled = animatedToggle(ImGuiObj, `${label}##twc_t_${rawId}`, toggleMV, {
    tone: o.tone || 'gold',
    help: o.help || o.tooltip,
    onChange: o.onToggle || o.onChange,
    height: o.height || 18,
    maxWidth: Math.max(40, totalW - sw - 8),
  });

  if (typeof ImGuiObj.sameLine === 'function') {
    const targetX = Math.max(startLocalX + 40, startLocalX + totalW - sw - 2);
    if (typeof ImGuiObj.setCursorPosX === 'function') {
      ImGuiObj.sameLine(0, 0);
      ImGuiObj.setCursorPosX(targetX);
    } else {
      ImGuiObj.sameLine(targetX, 6);
    }
  }
  const colorChanged = uiColorSwatchPopover(ImGuiObj, `twc_c_${rawId}`, colorMV, {
    width: sw,
    height: sh,
    noAlpha: o.noAlpha,
    tooltip: o.colorTooltip || `${label} color`,
    onChange: o.onColorChange,
  });

  return { changed: toggled || colorChanged, toggled, colorChanged };
}

export function uiToggleWithKey(ImGuiObj, id, toggleMV, keyState, opts = {}) {
  if (!ImGuiObj) return { changed: false, toggled: false, keyChanged: false };
  const o = _asOpts(opts);
  const rawId = String(id || 'toggle_key');
  const label = o.label !== undefined ? String(o.label) : stripImGuiId(rawId);
  const keyW = Math.max(68, Number(o.keyWidth) || 88);
  const totalW = Number(o.width) > 0 ? Number(o.width) : getEffectiveAvailWidth(ImGuiObj, 260);
  const startLocalX = typeof ImGuiObj.getCursorPosX === 'function' ? Number(ImGuiObj.getCursorPosX()) || 0 : 0;

  const toggled = animatedToggle(ImGuiObj, `${label}##twk_t_${rawId}`, toggleMV, {
    tone: o.tone || 'gold',
    help: o.help || o.tooltip,
    onChange: o.onToggle || o.onChange,
    height: o.height || 18,
    maxWidth: Math.max(46, totalW - keyW - 8),
  });

  if (typeof ImGuiObj.sameLine === 'function') {
    const targetX = Math.max(startLocalX + 48, startLocalX + totalW - keyW - 2);
    if (typeof ImGuiObj.setCursorPosX === 'function') {
      ImGuiObj.sameLine(0, 0);
      ImGuiObj.setCursorPosX(targetX);
    } else {
      ImGuiObj.sameLine(targetX, 6);
    }
  }
  const keyChanged = hotkeyPill(ImGuiObj, `twk_k_${rawId}`, keyState, {
    width: keyW,
    height: o.keyHeight || 22,
    onChange: o.onKeyChange,
  });

  return { changed: toggled || keyChanged, toggled, keyChanged };
}

const _tableSortStates = new Map();
const MAX_TABLE_SORT_STATES = 256;
const _sthBtnIdCache = new Map();
const _sthNormCols = new Map();
function _normSortCols(key, cols) {
  let arr = _sthNormCols.get(key);
  if (arr === undefined) {
    if (_sthNormCols.size >= MAX_TABLE_SORT_STATES) _sthNormCols.clear();
    arr = [];
    _sthNormCols.set(key, arr);
  }
  const n = Array.isArray(cols) ? cols.length : 0;
  arr.length = Math.min(arr.length, n);
  for (let idx = 0; idx < n; idx++) {
    let nc = arr[idx];
    if (nc === undefined) {
      nc = { id: '', label: '', sortable: true, flags: 0, width: 0, defaultAsc: true, idx };
      arr[idx] = nc;
    }
    const c = cols[idx];
    nc.idx = idx;
    if (typeof c === 'string') {
      nc.id = c;
      nc.label = c;
      nc.sortable = true;
      nc.flags = 0;
      nc.width = 0;
      nc.defaultAsc = true;
    } else {
      const rawId = c?.id ?? c?.label ?? idx;
      nc.id = typeof rawId === 'string' ? rawId : String(rawId);
      const rawLbl = c?.label ?? c?.id;
      nc.label =
        typeof rawLbl === 'string'
          ? rawLbl
          : rawLbl !== undefined && rawLbl !== null
            ? String(rawLbl)
            : _pk('Col ', idx);
      nc.sortable = c?.sortable !== false;
      nc.flags = Number(c?.flags) || 0;
      nc.width = Number(c?.width) || 0;
      nc.defaultAsc = c?.defaultAsc !== false;
    }
  }
  return arr;
}

export function uiSortableTableHeader(ImGuiObj, id, cols = [], sortState = null, opts = {}) {
  const o = _asOpts(opts);
  const key = String(id || 'tbl_sort');
  const normCols = _normSortCols(key, cols);

  let state = sortState && typeof sortState === 'object' ? sortState : _tableSortStates.get(key);
  if (!state) {
    if (_tableSortStates.size >= MAX_TABLE_SORT_STATES) {
      const oldest = _tableSortStates.keys().next().value;
      if (oldest !== undefined) _tableSortStates.delete(oldest);
    }
    state = {
      colIdx: Number.isFinite(Number(o.defaultColIdx)) ? Number(o.defaultColIdx) : 0,
      colId: '',
      asc: o.defaultAsc !== false,
    };
    _seedSortColId(state, normCols);
    if (!sortState) _tableSortStates.set(key, state);
  }
  let resolvedIdx = -1;
  if (state.colId) {
    for (let ci = 0; ci < normCols.length; ci++) {
      if (normCols[ci].id === state.colId) {
        resolvedIdx = ci;
        break;
      }
    }
  }
  if (resolvedIdx >= 0) {
    state.colIdx = resolvedIdx;
  } else if (!Number.isFinite(state.colIdx) || state.colIdx < 0 || state.colIdx >= normCols.length) {
    state.colIdx = 0;
  }
  if (state.asc === undefined) state.asc = true;

  let changed = false;
  if (ImGuiObj && normCols.length > 0) {
    if (o.setupColumns !== false && typeof ImGuiObj.tableSetupColumn === 'function') {
      for (let i = 0; i < normCols.length; i++) {
        const c = normCols[i];
        ImGuiObj.tableSetupColumn(rawDrawText(c.label), c.flags, c.width);
      }
    }
    if (typeof ImGuiObj.tableNextRow === 'function') {
      ImGuiObj.tableNextRow(ImGuiObj.TableRowFlags?.Headers ?? 1, Number(o.height) || 22);
    }
    const dl = getWindowDrawListSafe(ImGuiObj);
    const lineH = typeof ImGuiObj.getTextLineHeight === 'function' ? ImGuiObj.getTextLineHeight() : 14;
    const hdrH = Math.max(20, Number(o.height) || lineH + 6);

    for (let i = 0; i < normCols.length; i++) {
      const c = normCols[i];
      if (typeof ImGuiObj.tableNextColumn === 'function') ImGuiObj.tableNextColumn();
      const isCur = state.colIdx === i;
      const lblRaw = rawDrawText(c.label);

      if (
        dl &&
        typeof ImGuiObj.invisibleButton === 'function' &&
        typeof ImGuiObj.getCursorScreenPos === 'function' &&
        typeof dl.addText === 'function'
      ) {
        const pos = ImGuiObj.getCursorScreenPos();
        const colW = Math.max(24, getEffectiveAvailWidth(ImGuiObj, 80));
        let clicked = false;
        if (c.sortable) {
          clicked = safeInvisibleButton(ImGuiObj, _idIdx(_sthBtnIdCache, '##sth_', key, i), colW, hdrH);
        } else if (typeof ImGuiObj.dummy === 'function') {
          safeDummy(ImGuiObj, colW, hdrH);
        }
        const hov = c.sortable && typeof ImGuiObj.isItemHovered === 'function' ? !!ImGuiObj.isItemHovered() : false;
        if (clicked) {
          if (isCur) state.asc = !state.asc;
          else {
            state.colIdx = i;
            state.colId = c.id;
            state.asc = c.defaultAsc !== false;
          }
          changed = true;
          if (typeof o.onChange === 'function') o.onChange(state);
        }
        if ((isCur || hov) && typeof dl.addRectFilled === 'function') {
          dl.addRectFilled(
            pos,
            _tv(1, pos.x + colW, pos.y + hdrH),
            withAlphaRgba(PALETTE.gold, isCur ? 0.14 : 0.08),
            3
          );
        }
        const activeNow = state.colIdx === i;
        const arrowReserve = activeNow ? 14 : 0;
        const fitLbl = fitTextToWidth(ImGuiObj, lblRaw, Math.max(12, colW - arrowReserve - 6));
        dl.addText(
          fitLbl,
          _tv(0, pos.x + 3, pos.y + Math.max(1, (hdrH - lineH) * 0.5)),
          colorToU32(activeNow ? PALETTE.goldBright : hov ? PALETTE.textPrimary : PALETTE.textSecondary)
        );
        if (activeNow && typeof dl.addTriangleFilled === 'function') {
          const tSz = measureText(ImGuiObj, fitLbl);
          const ax = Math.min(pos.x + colW - 8, pos.x + 8 + tSz.x);
          const ay = pos.y + hdrH * 0.5;
          const triCol = colorToU32(PALETTE.goldBright);
          if (state.asc) {
            dl.addTriangleFilled(_tv(0, ax, ay - 3), _tv(1, ax + 4, ay + 3), _tv(2, ax - 4, ay + 3), triCol);
          } else {
            dl.addTriangleFilled(_tv(0, ax - 4, ay - 3), _tv(1, ax + 4, ay - 3), _tv(2, ax, ay + 3), triCol);
          }
        }
      } else if (typeof ImGuiObj.tableHeader === 'function') {
        ImGuiObj.tableHeader(lblRaw);
      }
    }
  }

  state.colId = normCols[state.colIdx]?.id ?? state.colId ?? '';
  const dir = state.asc ? 1 : -1;

  return {
    colIdx: state.colIdx,
    colId: state.colId,
    asc: state.asc,
    changed,
    sort(rows, getters) {
      if (!Array.isArray(rows) || rows.length <= 1) return Array.isArray(rows) ? [...rows] : [];
      const copy = [...rows];
      const getter = Array.isArray(getters)
        ? getters[state.colIdx]
        : getters && typeof getters === 'object'
          ? Object.prototype.hasOwnProperty.call(getters, state.colId)
            ? getters[state.colId]
            : Object.prototype.hasOwnProperty.call(getters, state.colIdx)
              ? getters[state.colIdx]
              : null
          : null;
      if (typeof getter !== 'function') return copy;
      copy.sort((a, b) => {
        const va = getter(a);
        const vb = getter(b);
        if (typeof va === 'number' && typeof vb === 'number') {
          const na = Number.isFinite(va) ? va : -Infinity;
          const nb = Number.isFinite(vb) ? vb : -Infinity;
          return (na - nb) * dir;
        }
        const sa = String(va ?? '');
        const sb = String(vb ?? '');
        const cmp = naturalCompare(sa, sb);
        return cmp * dir;
      });
      return copy;
    },
  };
}

export function uiTooltip(ImGuiObj, text) {
  if (!ImGuiObj || !text) return;
  if (typeof ImGuiObj.isItemHovered === 'function' && ImGuiObj.isItemHovered()) {
    if (typeof ImGuiObj.setTooltip === 'function') {
      ImGuiObj.setTooltip(escImGui(text));
    }
  }
}

export function uiHelpMarker(ImGuiObj, text, opts = {}) {
  if (!ImGuiObj || !text) return;
  const o = _asOpts(opts);
  if (o.sameLine && typeof ImGuiObj.sameLine === 'function') {
    ImGuiObj.sameLine(0, Number(o.spacing) >= 0 ? Number(o.spacing) : 6);
  }
  const sz = Math.max(14, Number(o.size) || 16);
  const dl = getWindowDrawListSafe(ImGuiObj);

  if (
    dl &&
    typeof ImGuiObj.getCursorScreenPos === 'function' &&
    typeof ImGuiObj.dummy === 'function' &&
    typeof dl.addCircleFilled === 'function'
  ) {
    const pos = ImGuiObj.getCursorScreenPos();
    const pMax = { x: pos.x + sz, y: pos.y + sz };
    safeDummy(ImGuiObj, sz, sz);
    const hovered =
      typeof ImGuiObj.isItemHovered === 'function'
        ? !!ImGuiObj.isItemHovered()
        : typeof ImGuiObj.isMouseHoveringRect === 'function' && ImGuiObj.isMouseHoveringRect(pos, pMax);
    const toneRgba = resolveToneColor(o.tone || 'gold', PALETTE.gold);
    const center = { x: pos.x + sz * 0.5, y: pos.y + sz * 0.5 };
    const r = sz * 0.46;

    dl.addCircleFilled(center, r, hovered ? withAlphaRgba(toneRgba, 0.24) : colorToU32(PALETTE.bgWell), 14);
    if (typeof dl.addCircle === 'function') {
      dl.addCircle(center, r, hovered ? withAlphaRgba(toneRgba, 0.95) : colorToU32(PALETTE.border), 14, 1.1);
    }
    if (typeof dl.addText === 'function') {
      const qSz = measureText(ImGuiObj, '?');
      dl.addText(
        '?',
        { x: center.x - qSz.x * 0.5, y: center.y - qSz.y * 0.5 },
        hovered ? withAlphaRgba(toneRgba, 1.0) : colorToU32(PALETTE.textMuted)
      );
    }
    if (hovered && typeof ImGuiObj.setTooltip === 'function') {
      ImGuiObj.setTooltip(escImGui(text));
    }
    return;
  }

  if (typeof ImGuiObj.textDisabled === 'function') {
    ImGuiObj.textDisabled('(?)');
    uiTooltip(ImGuiObj, text);
  }
}

export function uiTwoColumn(ImGuiObj, id, leftFn, rightFn, opts = {}) {
  if (!ImGuiObj) return false;
  const o = _asOpts(opts);
  const availW = Number(o.width) > 0 ? Number(o.width) : getEffectiveAvailWidth(ImGuiObj, 640);
  const minSplitW = Number(o.minSplitW) > 0 ? Number(o.minSplitW) : 720;
  const ratio = Number(o.ratio) > 0.15 && Number(o.ratio) < 0.85 ? Number(o.ratio) : 0.5;
  const gap = Math.max(4, Number(o.gap) || 10);

  if (availW >= minSplitW && typeof ImGuiObj.beginTable === 'function') {
    const leftW = Math.max(80, Math.floor((availW - gap) * ratio));
    const rightW = Math.max(80, availW - gap - leftW);
    const TF = ImGuiObj.TableFlags || {};
    const TCF = ImGuiObj.TableColumnFlags || {};
    const flags = (TF.SizingFixedFit ?? 8192) | (TF.NoBordersInBody ?? 2048) | (TF.NoSavedSettings ?? 16);
    withTable(ImGuiObj, `##twocol_${String(id || 'split')}`, 2, flags, availW, 0, () => {
      if (typeof ImGuiObj.tableSetupColumn === 'function') {
        ImGuiObj.tableSetupColumn('##c0', TCF.WidthFixed ?? 16, leftW);
        ImGuiObj.tableSetupColumn('##c1', TCF.WidthFixed ?? 16, rightW);
      }
      if (typeof ImGuiObj.tableNextRow === 'function') ImGuiObj.tableNextRow();
      if (typeof ImGuiObj.tableNextColumn === 'function') ImGuiObj.tableNextColumn();
      if (typeof leftFn === 'function') leftFn(leftW);
      if (typeof ImGuiObj.tableNextColumn === 'function') ImGuiObj.tableNextColumn();
      if (typeof rightFn === 'function') rightFn(rightW);
    });
    return true;
  }

  if (typeof leftFn === 'function') leftFn(availW);
  if (typeof ImGuiObj.spacing === 'function') ImGuiObj.spacing();
  if (typeof rightFn === 'function') rightFn(availW);
  return false;
}

export function uiEmptyState(ImGuiObj, title, subtitle = '', opts = {}) {
  if (!ImGuiObj) return false;
  const o = _asOpts(opts);
  const dl = getWindowDrawListSafe(ImGuiObj);
  const availW = Number(o.width) > 0 ? Number(o.width) : getEffectiveAvailWidth(ImGuiObj, 280);
  const hasCta = Boolean(o.actionLabel);
  const lineH = typeof ImGuiObj.getTextLineHeight === 'function' ? ImGuiObj.getTextLineHeight() : 14;
  const minH = Number(o.height) > 0 ? Number(o.height) : hasCta ? 116 : 86;
  const toneRgba = resolveToneColor(o.tone || 'gold', PALETTE.gold);
  let ctaClicked = false;

  if (
    dl &&
    typeof ImGuiObj.getCursorScreenPos === 'function' &&
    typeof ImGuiObj.setCursorScreenPos === 'function' &&
    typeof ImGuiObj.dummy === 'function' &&
    typeof dl.addRectFilled === 'function'
  ) {
    const pos = ImGuiObj.getCursorScreenPos();
    const pMax = { x: pos.x + availW, y: pos.y + minH };
    dl.addRectFilled(pos, pMax, colorToU32(PALETTE.bgWell), 6);
    if (typeof dl.addRect === 'function') {
      dl.addRect(pos, pMax, colorToU32(PALETTE.border), 6);
    }

    const cx = pos.x + availW * 0.5;
    drawVectorIcon(dl, o.icon || 'star', { x: cx, y: pos.y + 24 }, 10, withAlphaRgba(toneRgba, 0.85));

    if (typeof dl.addText === 'function') {
      const fitTitle = fitTextToWidth(ImGuiObj, title ?? 'Nothing Here Yet', Math.max(40, availW - 24));
      const tSz = measureText(ImGuiObj, fitTitle);
      dl.addText(fitTitle, { x: cx - tSz.x * 0.5, y: pos.y + 42 }, colorToU32(PALETTE.textPrimary));

      if (subtitle) {
        const fitSub = fitTextToWidth(ImGuiObj, subtitle, Math.max(40, availW - 28));
        const sSz = measureText(ImGuiObj, fitSub);
        dl.addText(fitSub, { x: cx - sSz.x * 0.5, y: pos.y + 45 + lineH }, colorToU32(PALETTE.textMuted));
      }
    }

    if (hasCta) {
      const btnW = Math.min(availW - 24, Math.max(100, measureText(ImGuiObj, o.actionLabel).x + 28));
      ImGuiObj.setCursorScreenPos({ x: cx - btnW * 0.5, y: pMax.y - 32 });
      ctaClicked = uiButton(ImGuiObj, `${o.actionLabel}##empty_cta_${String(o.id || title || 'cta')}`, {
        variant: 'primary',
        tone: o.tone || 'gold',
        width: btnW,
        height: 24,
      });
      if (ctaClicked && typeof o.onAction === 'function') o.onAction();
    }

    ImGuiObj.setCursorScreenPos({ x: pos.x, y: pos.y });
    safeDummy(ImGuiObj, availW, minH + 2);
    return ctaClicked;
  }

  if (typeof ImGuiObj.text === 'function') ImGuiObj.text(escImGui(title ?? ''));
  if (subtitle && typeof ImGuiObj.textDisabled === 'function') ImGuiObj.textDisabled(escImGui(subtitle));
  if (hasCta) {
    ctaClicked = uiButton(ImGuiObj, String(o.actionLabel), { variant: 'primary', tone: o.tone || 'gold' });
    if (ctaClicked && typeof o.onAction === 'function') o.onAction();
  }
  return ctaClicked;
}

const _stackedPaletteCycle = new Array(7);
const _stackedSegPool = [];
const _stackedSegs = [];
const _stackedPMax = { x: 0, y: 0 };
function _releaseStackedSegs() {
  for (let i = 0; i < _stackedSegs.length; i++) _stackedSegs[i].raw = null;
  _stackedSegs.length = 0;
}
const _pctLabelCache = [];
function _pctLabel(p) {
  if (p >= 0 && p <= 100 && Number.isInteger(p)) {
    let str = _pctLabelCache[p];
    if (str === undefined) {
      str = `${p}%`;
      _pctLabelCache[p] = str;
    }
    return str;
  }
  return `${p}%`;
}

function _collectStackedSegs(segments, paletteCycle) {
  let total = 0;
  const activeSegs = _stackedSegs;
  let segCount = 0;
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    const val = Math.max(0, Number(s?.value) || 0);
    if (val <= 0) continue;
    total += val;
    let rec = _stackedSegPool[segCount];
    if (rec === undefined) {
      rec = {
        raw: null,
        origIdx: 0,
        label: '',
        value: 0,
        valueText: null,
        colU32: 0,
        legend: '',
        legendPct: -1,
        legendSrc: '',
      };
      _stackedSegPool[segCount] = rec;
    }
    rec.raw = s;
    rec.origIdx = i;
    rec.label = rawDrawText(s?.label ?? _pk('Item ', i + 1));
    rec.value = val;
    rec.valueText = s?.valueText ? rawDrawText(s.valueText) : null;
    rec.colU32 = _resolveU32(s?.col !== undefined ? s.col : s?.tone, paletteCycle[i % paletteCycle.length]);
    activeSegs[segCount++] = rec;
  }
  activeSegs.length = segCount;
  return total;
}

export function uiStackedBar(ImGuiObj, _id, segments = [], opts = {}) {
  const o = _asOpts(opts);
  if (!ImGuiObj || !Array.isArray(segments) || segments.length === 0) {
    return { hoveredIndex: -1, hoveredSegment: null, total: 0 };
  }

  const paletteCycle = _stackedPaletteCycle;
  paletteCycle[0] = PALETTE.gold;
  paletteCycle[1] = PALETTE.cyan;
  paletteCycle[2] = PALETTE.emerald;
  paletteCycle[3] = PALETTE.violet;
  paletteCycle[4] = PALETTE.amber;
  paletteCycle[5] = PALETTE.crimson;
  paletteCycle[6] = PALETTE.teal;
  const activeSegs = _stackedSegs;
  const total = _collectStackedSegs(segments, paletteCycle);
  if (total <= 0) {
    _releaseStackedSegs();
    return { hoveredIndex: -1, hoveredSegment: null, total: 0 };
  }

  const dl = getWindowDrawListSafe(ImGuiObj);
  const availW = Number(o.width) > 0 ? Number(o.width) : getEffectiveAvailWidth(ImGuiObj, 280);
  const barH = Math.max(12, Number(o.height) || 18);
  const showLegend = o.showLegend !== false;
  const lineH = typeof ImGuiObj.getTextLineHeight === 'function' ? ImGuiObj.getTextLineHeight() : 14;
  let hoveredIndex = -1;
  let hoveredSegment = null;

  if (
    dl &&
    typeof ImGuiObj.getCursorScreenPos === 'function' &&
    typeof ImGuiObj.dummy === 'function' &&
    typeof dl.addRectFilled === 'function'
  ) {
    const pos = ImGuiObj.getCursorScreenPos();
    const pMax = _stackedPMax;
    pMax.x = pos.x + availW;
    pMax.y = pos.y + barH;
    safeDummy(ImGuiObj, availW, barH + (showLegend ? 4 : 2));

    dl.addRectFilled(pos, pMax, colorToU32(PALETTE.bgWell), 5);

    const barHovered = typeof ImGuiObj.isItemHovered === 'function' ? !!ImGuiObj.isItemHovered() : true;
    const canHover = barHovered && typeof ImGuiObj.isMouseHoveringRect === 'function';
    const hoverMp = barHovered ? _readHoverMousePos(ImGuiObj) : null;
    let curX = pos.x + 1;
    const innerW = Math.max(4, availW - 2);
    const DF = ImGuiObj.DrawFlags || {};

    for (let i = 0; i < activeSegs.length; i++) {
      const seg = activeSegs[i];
      const frac = seg.value / total;
      const sw = i === activeSegs.length - 1 ? Math.max(1, pos.x + availW - 1 - curX) : Math.max(2, innerW * frac);
      const x1 = Math.min(pos.x + availW - 1, curX + sw);
      if (x1 <= curX) continue;
      const isHov = _isRectHoveredFast(ImGuiObj, hoverMp, canHover, curX, pos.y, x1, pMax.y);
      if (isHov) {
        hoveredIndex = seg.origIdx;
        hoveredSegment = seg.raw;
      }

      let roundFlags = DF.RoundCornersNone ?? 256;
      if (activeSegs.length === 1) roundFlags = DF.RoundCornersAll ?? 240;
      else if (i === 0) roundFlags = DF.RoundCornersLeft ?? 80;
      else if (i === activeSegs.length - 1) roundFlags = DF.RoundCornersRight ?? 160;

      dl.addRectFilled(
        { x: curX, y: pos.y + 1 },
        { x: x1, y: pMax.y - 1 },
        withAlphaU32(seg.colU32, isHov ? 1.0 : 0.82),
        4,
        roundFlags
      );
      if (i > 0 && typeof dl.addLine === 'function') {
        dl.addLine(_tv(0, curX, pos.y + 1), _tv(1, curX, pMax.y - 1), colorToU32(PALETTE.bgObsidian), 1.2);
      }

      const segPxW = x1 - curX;
      if (segPxW >= 34 && typeof dl.addText === 'function') {
        const pctTxt = _pctLabel(Math.round(frac * 100));
        const pSz = measureText(ImGuiObj, pctTxt);
        if (pSz.x + 6 <= segPxW) {
          dl.addText(
            pctTxt,
            _tv(0, curX + (segPxW - pSz.x) * 0.5, pos.y + Math.max(1, (barH - lineH) * 0.5)),
            colorToU32(PALETTE.bgObsidian)
          );
        }
      }
      curX = x1;
    }

    if (typeof dl.addRect === 'function') {
      dl.addRect(pos, pMax, colorToU32(PALETTE.border), 5);
    }

    if (hoveredSegment && typeof ImGuiObj.setTooltip === 'function') {
      let hs = null;
      for (let hi = 0; hi < activeSegs.length; hi++) {
        if (activeSegs[hi].origIdx === hoveredIndex) {
          hs = activeSegs[hi];
          break;
        }
      }
      if (hs) {
        const pct = ((hs.value / total) * 100).toFixed(1);
        const valDisp = hs.valueText || `${Number.isInteger(hs.value) ? hs.value : hs.value.toFixed(1)}${o.unit || ''}`;
        ImGuiObj.setTooltip(escImGui(`${hs.label}: ${valDisp} (${pct}%)`));
      }
    }

    if (showLegend && typeof dl.addText === 'function') {
      const legPos = ImGuiObj.getCursorScreenPos();
      let lx = legPos.x;
      let ly = legPos.y;
      const rowStep = lineH + 4;
      let rowsUsed = 1;
      for (let i = 0; i < activeSegs.length; i++) {
        const seg = activeSegs[i];
        const pct = Math.round((seg.value / total) * 100);
        if (seg.legendPct !== pct || seg.legendSrc !== seg.label) {
          seg.legendPct = pct;
          seg.legendSrc = seg.label;
          seg.legend = `${seg.label} ${pct}%`;
        }
        const itemTxt = seg.legend;
        const itemW = 12 + measureText(ImGuiObj, itemTxt).x + 12;
        if (lx > legPos.x && lx + itemW > legPos.x + availW) {
          lx = legPos.x;
          ly += rowStep;
          rowsUsed++;
        }
        if (typeof dl.addCircleFilled === 'function') {
          dl.addCircleFilled(_tv(0, lx + 4, ly + lineH * 0.5), 3.2, seg.colU32, 10);
        }
        dl.addText(itemTxt, _tv(0, lx + 11, ly), colorToU32(PALETTE.textSecondary));
        lx += itemW;
      }
      safeDummy(ImGuiObj, availW, rowsUsed * rowStep);
    }
  }

  _releaseStackedSegs();
  return { hoveredIndex, hoveredSegment, total };
}
export function drawDropShadow(dl, x0, y0, x1, y1, rounding = 6, opts = {}) {
  if (!dl || typeof dl.addRectFilled !== 'function') return;
  const layers = Math.max(1, Math.min(5, Number(opts.layers) || 3));
  const spread = Math.max(1, Number(opts.spread) || 2.5);
  const baseAlpha = Math.max(0.05, Math.min(0.6, Number(opts.alpha) || 0.28));
  const offsetX = Number.isFinite(Number(opts.offsetX)) ? Number(opts.offsetX) : 0;
  const offsetY = Number.isFinite(Number(opts.offsetY)) ? Number(opts.offsetY) : 2;
  for (let i = layers; i >= 1; i--) {
    const pad = i * spread;
    const a = (baseAlpha * (layers - i + 1)) / (layers * 1.45);
    dl.addRectFilled(
      { x: x0 - pad * 0.6 + offsetX, y: y0 - pad * 0.4 + offsetY },
      { x: x1 + pad * 0.6 + offsetX, y: y1 + pad + offsetY },
      colorToU32(0, 0, 0, a),
      rounding + pad * 0.45
    );
  }
}

export function uiMultiSelect(ImGui, label, items, selectedMap, opts = {}) {
  if (!ImGui || !Array.isArray(items) || !selectedMap || typeof selectedMap !== 'object') return false;
  if (!opts || typeof opts !== 'object') opts = {};
  const maxPreview = Math.max(1, Number(opts.maxPreview) || 2);
  const picked = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it && selectedMap[it.id]) picked.push(it.label || it.id);
  }
  let preview;
  if (picked.length === 0) preview = opts.emptyText || 'None';
  else if (picked.length === items.length) preview = `All (${items.length})`;
  else if (picked.length <= maxPreview) preview = picked.join(', ');
  else preview = `${picked.slice(0, maxPreview).join(', ')} (+${picked.length - maxPreview})`;

  let changed = false;
  const width = Number(opts.width) || 0;
  if (width > 0 && typeof ImGui.setNextItemWidth === 'function') {
    ImGui.setNextItemWidth(width);
  }
  const keepOpenFlags = ImGui.SelectableFlags?.DontClosePopups ?? 1;
  withCombo(ImGui, label, rawDrawText(preview), 0, () => {
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!it) continue;
      const isSel = !!selectedMap[it.id];
      const prefix = isSel ? '[x] ' : '[ ] ';
      const labelText = stripImGuiId(rawDrawText(it.label || it.id));
      if (safeSelectable(ImGui, `${prefix}${labelText}##ms_${i}_${it.id}`, isSel, keepOpenFlags)) {
        selectedMap[it.id] = !isSel;
        changed = true;
      }
    }
  });
  return changed;
}

export function uiWrappedText(ImGuiObj, text, color = null) {
  if (!ImGuiObj) return;
  const safe = escImGui(text);
  if (typeof ImGuiObj.textWrapped === 'function') {
    if (color && typeof ImGuiObj.pushStyleColor === 'function' && typeof ImGuiObj.popStyleColor === 'function') {
      ImGuiObj.pushStyleColor(ImGuiObj.Col?.Text ?? 0, color);
      try {
        ImGuiObj.textWrapped(safe);
      } finally {
        ImGuiObj.popStyleColor(1);
      }
      return;
    }
    ImGuiObj.textWrapped(safe);
    return;
  }
  if (color && typeof ImGuiObj.textColored === 'function') {
    ImGuiObj.textColored(color, safe);
  } else if (typeof ImGuiObj.text === 'function') {
    ImGuiObj.text(safe);
  }
}

export default {
  MOUSE_BTN,
  PALETTE,
  THEME_PRESETS,
  VECTOR_ICON_KINDS,
  setThemePreset,
  getThemePreset,
  listThemePresets,
  isExpertMode,
  setExpertMode,
  getUiExpertMode,
  uiExpertToggle,
  uiModeSwitch,
  escImGui,
  rawDrawText,
  rgba,
  colorToU32,
  withAlphaU32,
  lerpU32,
  lerpOklabU32,
  animFloat,
  getCachedMV,
  getPersistentMV,
  getEffectiveAvailWidth,
  clampWindowToViewport,
  beginHudFrame,
  reserveHudSlot,
  resetHudBarPosition,
  isChannelSplitActive,
  safeChannelsSplit,
  safeChannelsSetCurrent,
  safeChannelsMerge,
  installFormatFirewall,
  withTheme,
  withWindow,
  withChild,
  withTabBar,
  withTabItem,
  withTable,
  withCombo,
  withDisabled,
  withAccordion,
  sectionHeader,
  statusBadge,
  uiBadge,
  kpiCard,
  uiKpiStrip,
  progressMeter,
  dockButton,
  uiButton,
  uiConfirmButton,
  resetConfirmButtons,
  animatedToggle,
  uiToggle,
  uiToggleWithColor,
  uiToggleWithKey,
  uiColorSwatchPopover,
  uiPresetStrip,
  uiChipGroup,
  uiMultiSelect,
  uiSortableTableHeader,
  uiHelpMarker,
  uiTooltip,
  uiWrappedText,
  uiTwoColumn,
  uiEmptyState,
  uiStackedBar,
  uiSliderFloat,
  uiSliderInt,
  uiRangeSliderFloat,
  uiRangeSliderInt,
  uiSliderN,
  uiSlider2D,
  gradientDivider,
  gradientHeaderBar,
  withCard,
  infoCard,
  sidebarTab,
  sidebarNav,
  animatedTabBar,
  segmentedTabs,
  hotkeyPill,
  uiKeybind,
  keyBadge,
  radialGauge,
  uiArcGauge,
  hudGaugeBar,
  settingsRow,
  uiSearchBox,
  uiTextInput,
  uiSparkline,
  uiSpinner,
  uiHudBar,
  uiFlameGraph,
  fuzzyMatchScore,
  uiCommandPalette,
  isCircleContains,
  isCapsuleContains,
  isPolyContains,
  drawDashedPolylineAA,
  drawChevrons,
  drawColorRing,
  drawHueBand,
  drawCircularGraduation,
  drawLinearGraduation,
  drawVectorIcon,
  drawAffixPips,
  drawEdgePointer,
  drawDropShadow,
  makeLargeMapProjector,
  safeInvisibleButton,
  safeDummy,
  safeSelectable,
  setStandaloneWindowHints,
  pushToast,
  getRecentToasts,
  renderToastStack,
  clearToasts,
};
