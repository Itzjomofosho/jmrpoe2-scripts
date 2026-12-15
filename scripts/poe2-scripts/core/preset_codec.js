export const SUITE_PRESET_PREFIX = 'POE2SUITE-v1-';
export const SUITE_PRESET_VERSION = 1;
export const MAX_PRESET_CODE_LEN = 4096;

function frozenNullMap(entries) {
  return Object.freeze(Object.assign(Object.create(null), entries));
}

const VALID_THEMES = frozenNullMap({
  runic_obsidian: 'Runic Obsidian',
  vaal_bloodstone: 'Vaal Bloodstone',
  aether_breach: 'Aether Breach',
  verdant_abyss: 'Verdant Abyss',
});

const VALID_ORB_AIM_MODES = new Set(['cursor_cone', 'cursor_exact', 'cursor_target_only']);
const ORB_AIM_ALIASES = frozenNullMap({
  cursor: 'cursor_cone',
  hybrid: 'cursor_cone',
  nearest: 'cursor_target_only',
});
const VALID_ORB_MOVE_MODES = new Set(['auto', 'click_to_move', 'wasd_heading']);
const ORB_MOVE_ALIASES = frozenNullMap({
  left_click: 'click_to_move',
  move_key: 'wasd_heading',
  packet: 'wasd_heading',
});
const VALID_ORB_DZ_BEHAVIORS = new Set(['stand_and_attack', 'full_pause', 'attack_nearest']);
const VALID_ORB_ACT_MODES = new Set(['hold_key', 'toggle_key', 'mouse_right']);
const VALID_ESP_PRESETS = new Set([
  'clean_minimal',
  'boss_hazards',
  'speed_mapper',
  'full_loot_radar',
  'stream_minimal',
  'custom',
  '',
]);
const ESP_PRESET_ALIASES = frozenNullMap({
  clean_combat: 'clean_minimal',
  boss_hunter: 'boss_hazards',
  full_radar: 'full_loot_radar',
  stream_safe: 'stream_minimal',
});
const VALID_PICKIT_STRICTNESS = new Set(['league_start', 'regular', 'strict_endgame', 'uber_divs', '']);
const PICKIT_STRICT_ALIASES = frozenNullMap({
  relaxed: 'league_start',
  standard: 'regular',
  strict: 'strict_endgame',
  uber: 'uber_divs',
});

const B64_ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64_LUT = (() => {
  const lut = new Int16Array(128);
  lut.fill(-1);
  for (let i = 0; i < B64_ALPHA.length; i++) {
    lut[B64_ALPHA.charCodeAt(i)] = i;
  }
  lut['+'.charCodeAt(0)] = 62;
  lut['/'.charCodeAt(0)] = 63;
  return lut;
})();

export function fnv1aHex(bytes) {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export function encodeUtf8Bytes(str) {
  const s = String(str ?? '');
  const out = [];
  for (let i = 0; i < s.length; i++) {
    let cp = s.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < s.length) {
      const lo = s.charCodeAt(i + 1);
      if (lo >= 0xdc00 && lo <= 0xdfff) {
        cp = 0x10000 + ((cp - 0xd800) << 10) + (lo - 0xdc00);
        i++;
      }
    }
    if (cp < 0x80) {
      out.push(cp);
    } else if (cp < 0x800) {
      out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    }
  }
  return new Uint8Array(out);
}

export function decodeUtf8Bytes(bytes) {
  if (!(bytes instanceof Uint8Array)) return null;
  let out = '';
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i++];
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
    } else if ((b0 & 0xe0) === 0xc0) {
      if (i >= bytes.length) return null;
      const b1 = bytes[i++];
      if ((b1 & 0xc0) !== 0x80) return null;
      const cp = ((b0 & 0x1f) << 6) | (b1 & 0x3f);
      if (cp < 0x80) return null;
      out += String.fromCharCode(cp);
    } else if ((b0 & 0xf0) === 0xe0) {
      if (i + 1 >= bytes.length) return null;
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      if ((b1 & 0xc0) !== 0x80 || (b2 & 0xc0) !== 0x80) return null;
      const cp = ((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f);
      if (cp < 0x800 || (cp >= 0xd800 && cp <= 0xdfff)) return null;
      out += String.fromCharCode(cp);
    } else if ((b0 & 0xf8) === 0xf0) {
      if (i + 2 >= bytes.length) return null;
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      const b3 = bytes[i++];
      if ((b1 & 0xc0) !== 0x80 || (b2 & 0xc0) !== 0x80 || (b3 & 0xc0) !== 0x80) return null;
      const cp = ((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f);
      if (cp < 0x10000 || cp > 0x10ffff) return null;
      const adj = cp - 0x10000;
      out += String.fromCharCode(0xd800 | (adj >> 10), 0xdc00 | (adj & 0x3ff));
    } else {
      return null;
    }
  }
  return out;
}

export function encodeBase64Url(bytes) {
  let out = '';
  const n = bytes.length;
  for (let i = 0; i < n; i += 3) {
    const b0 = bytes[i];
    const has1 = i + 1 < n;
    const has2 = i + 2 < n;
    const b1 = has1 ? bytes[i + 1] : 0;
    const b2 = has2 ? bytes[i + 2] : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += B64_ALPHA[(triple >> 18) & 0x3f];
    out += B64_ALPHA[(triple >> 12) & 0x3f];
    if (has1) out += B64_ALPHA[(triple >> 6) & 0x3f];
    if (has2) out += B64_ALPHA[triple & 0x3f];
  }
  return out;
}

export function decodeBase64Url(str) {
  if (typeof str !== 'string') return null;
  const clean = str.replace(/=+$/, '');
  const rem = clean.length % 4;
  if (clean.length === 0 || rem === 1) return null;
  const byteLen = Math.floor((clean.length * 3) / 4);
  const out = new Uint8Array(byteLen);
  let oi = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = clean.charCodeAt(i);
    const c1 = clean.charCodeAt(i + 1);
    const v0 = c0 < 128 ? B64_LUT[c0] : -1;
    const v1 = c1 < 128 ? B64_LUT[c1] : -1;
    if (v0 < 0 || v1 < 0) return null;
    const has2 = i + 2 < clean.length;
    const has3 = i + 3 < clean.length;
    const c2 = has2 ? clean.charCodeAt(i + 2) : 0;
    const c3 = has3 ? clean.charCodeAt(i + 3) : 0;
    const v2 = has2 ? (c2 < 128 ? B64_LUT[c2] : -1) : 0;
    const v3 = has3 ? (c3 < 128 ? B64_LUT[c3] : -1) : 0;
    if (v2 < 0 || v3 < 0) return null;
    const triple = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    out[oi++] = (triple >> 16) & 0xff;
    if (has2 && oi < byteLen) out[oi++] = (triple >> 8) & 0xff;
    if (has3 && oi < byteLen) out[oi++] = triple & 0xff;
  }
  return out;
}

function clampNum(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function sanitizeAsciiToken(val, maxLen = 36) {
  const raw = String(val ?? '').trim();
  let out = '';
  for (let i = 0; i < raw.length && out.length < maxLen; i++) {
    const ch = raw.charCodeAt(i);
    if (ch >= 0x20 && ch <= 0x7e) out += raw[i];
  }
  return out;
}

function sanitizeModuleList(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (let i = 0; i < list.length && out.length < 32; i++) {
    const tok = sanitizeAsciiToken(list[i], 36).replace(/[^a-zA-Z0-9_-]/g, '');
    if (!tok || seen.has(tok)) continue;
    seen.add(tok);
    out.push(tok);
  }
  return out;
}

function normalizeOrbSection(orbRaw) {
  if (!orbRaw || typeof orbRaw !== 'object') return null;
  const rawAim = sanitizeAsciiToken(orbRaw.aim ?? orbRaw.orbWalkerAimMode ?? orbRaw.mode ?? 'cursor_cone', 24);
  const aim = VALID_ORB_AIM_MODES.has(rawAim) ? rawAim : ORB_AIM_ALIASES[rawAim] || 'cursor_cone';
  const rawMove = sanitizeAsciiToken(orbRaw.move ?? orbRaw.orbWalkerMoveMode ?? 'auto', 20);
  const move = VALID_ORB_MOVE_MODES.has(rawMove) ? rawMove : ORB_MOVE_ALIASES[rawMove] || 'auto';
  const rawDzBeh = sanitizeAsciiToken(
    orbRaw.dzBeh ?? orbRaw.orbWalkerDeadzoneBehavior ?? (orbRaw.stop === false ? 'full_pause' : 'stand_and_attack'),
    24
  );
  const dzBeh = VALID_ORB_DZ_BEHAVIORS.has(rawDzBeh) ? rawDzBeh : 'stand_and_attack';
  const rawAct = sanitizeAsciiToken(orbRaw.act ?? orbRaw.orbWalkerActivationMode ?? 'hold_key', 20);
  const act = VALID_ORB_ACT_MODES.has(rawAct) ? rawAct : 'hold_key';
  const rawKey = orbRaw.key ?? orbRaw.orbWalkerKey;
  const key = rawKey === null || rawKey === undefined ? null : Math.round(clampNum(rawKey, 0, 1024, 0));
  return {
    on: Boolean(orbRaw.on ?? orbRaw.orbWalkerEnabled),
    aim,
    dz: Math.round(clampNum(orbRaw.dz ?? orbRaw.orbWalkerDeadzonePx, 25, 260, 75)),
    windup: Math.round(clampNum(orbRaw.windup ?? orbRaw.orbWalkerWindupMs, 40, 600, 160)),
    moveWin: Math.round(clampNum(orbRaw.moveWin ?? orbRaw.orbWalkerMoveWindowMs, 40, 500, 140)),
    move,
    key,
    dzBeh,
    act,
  };
}

export function normalizeSuitePreset(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const themeRaw = sanitizeAsciiToken(src.themePreset ?? src.th ?? 'runic_obsidian', 28);
  const th = Object.prototype.hasOwnProperty.call(VALID_THEMES, themeRaw) ? themeRaw : 'runic_obsidian';
  const ap = sanitizeAsciiToken(src.activeActivityPreset ?? src.ap ?? '', 28).replace(/[^a-zA-Z0-9_-]/g, '');
  const en = sanitizeModuleList(src.enabledModules ?? src.en);

  const ccRaw = src.cc && typeof src.cc === 'object' ? src.cc : src;
  const cc = {
    hud: ccRaw.hud !== undefined ? Boolean(ccRaw.hud) : ccRaw.showHudBar !== false,
    mapStrip: ccRaw.mapStrip !== undefined ? Boolean(ccRaw.mapStrip) : ccRaw.showMapStateStrip !== false,
    hudLock: ccRaw.hudLock !== undefined ? Boolean(ccRaw.hudLock) : ccRaw.hudLocked !== false,
    toastsHidden: ccRaw.toastsHidden !== undefined ? Boolean(ccRaw.toastsHidden) : ccRaw.showToastsWhenHidden !== false,
    wa: ccRaw.wa !== undefined ? Boolean(ccRaw.wa) : ccRaw.waEnabled !== false,
    waScale: Math.round(clampNum(ccRaw.waScale ?? ccRaw.waHudScale, 0.65, 1.8, 1.0) * 100) / 100,
    sqBox: ccRaw.sqBox !== undefined ? Boolean(ccRaw.sqBox) : ccRaw.unifiedSquareBox !== false,
  };

  const orb = normalizeOrbSection(src.orb);

  const espRaw = src.esp && typeof src.esp === 'object' ? src.esp : null;
  let esp = null;
  if (espRaw) {
    const rawPreset = sanitizeAsciiToken(espRaw.preset ?? espRaw.activeVisualPreset ?? '', 24);
    const preset = VALID_ESP_PRESETS.has(rawPreset) ? rawPreset : ESP_PRESET_ALIASES[rawPreset] || '';
    esp = {
      preset,
      prices: espRaw.prices !== undefined ? Boolean(espRaw.prices) : espRaw.showGroundItemPrices !== false,
      buffs: espRaw.buffs !== undefined ? Boolean(espRaw.buffs) : espRaw.showEliteBuffNameplates !== false,
      path: espRaw.path !== undefined ? Boolean(espRaw.path) : espRaw.showWorldObjectivePath !== false,
      lm: espRaw.lm !== undefined ? Boolean(espRaw.lm) : espRaw.showLargeMapOverlay !== false,
    };
  }

  const pkRaw = src.pk && typeof src.pk === 'object' ? src.pk : null;
  let pk = null;
  if (pkRaw) {
    const rawStrict = sanitizeAsciiToken(
      pkRaw.strict ?? pkRaw.strictnessPreset ?? pkRaw.strictness ?? '',
      24
    ).toLowerCase();
    const strict = VALID_PICKIT_STRICTNESS.has(rawStrict) ? rawStrict : PICKIT_STRICT_ALIASES[rawStrict] || '';
    if (strict) {
      pk = { strict };
    }
  }

  const payload = { v: SUITE_PRESET_VERSION, th, ap, en, cc };
  if (orb) payload.orb = orb;
  if (esp) payload.esp = esp;
  if (pk) payload.pk = pk;
  return payload;
}

export function summarizeSuitePreset(preset) {
  if (!preset || typeof preset !== 'object') return 'Empty preset';
  const themeLabel = VALID_THEMES[preset.th] || 'Runic Obsidian';
  const parts = [`Theme: ${themeLabel}`, `${Array.isArray(preset.en) ? preset.en.length : 0} modules`];
  if (preset.ap) parts.push(`Activity: ${preset.ap}`);
  if (preset.orb) {
    parts.push(`Orb: ${preset.orb.on ? `ON (${preset.orb.aim}, dz=${preset.orb.dz}px)` : 'OFF'}`);
  }
  if (preset.esp) {
    const flags = [];
    if (preset.esp.path) flags.push('Path');
    if (preset.esp.prices) flags.push('Prices');
    if (preset.esp.buffs) flags.push('Buffs');
    parts.push(`ESP: ${flags.length > 0 ? flags.join('+') : 'Minimal'}`);
  }
  if (preset.pk?.strict) parts.push(`Pickit: ${preset.pk.strict}`);
  return parts.join(' | ');
}

export function encodeSuitePreset(snapshot) {
  const norm = normalizeSuitePreset(snapshot);
  const json = JSON.stringify(norm);
  const bytes = encodeUtf8Bytes(json);
  const crc = fnv1aHex(bytes);
  return `${SUITE_PRESET_PREFIX}${crc}-${encodeBase64Url(bytes)}`;
}

export function decodeSuitePreset(code) {
  if (typeof code !== 'string') return { ok: false, error: 'Code must be a string.' };
  const trimmed = code.trim();
  if (!trimmed) return { ok: false, error: 'Paste a POE2SUITE-v1 code first.' };
  if (trimmed.length > MAX_PRESET_CODE_LEN) return { ok: false, error: 'Code exceeds 4096-char safety limit.' };
  if (!trimmed.startsWith(SUITE_PRESET_PREFIX)) {
    return { ok: false, error: `Missing ${SUITE_PRESET_PREFIX} header.` };
  }
  const rest = trimmed.slice(SUITE_PRESET_PREFIX.length);
  const dashIdx = rest.indexOf('-');
  if (dashIdx !== 8) {
    return { ok: false, error: 'Malformed checksum segment.' };
  }
  const expectedCrc = rest.slice(0, 8).toLowerCase();
  if (!/^[0-9a-f]{8}$/.test(expectedCrc)) {
    return { ok: false, error: 'Invalid checksum characters.' };
  }
  const b64 = rest.slice(9);
  const bytes = decodeBase64Url(b64);
  if (!bytes || bytes.length === 0) {
    return { ok: false, error: 'Corrupt Base64url payload.' };
  }
  const actualCrc = fnv1aHex(bytes);
  if (actualCrc !== expectedCrc) {
    return { ok: false, error: 'Checksum mismatch (code truncated or altered).' };
  }
  const jsonText = decodeUtf8Bytes(bytes);
  if (!jsonText) {
    return { ok: false, error: 'Invalid UTF-8 payload.' };
  }
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch (_) {
    return { ok: false, error: 'Invalid JSON payload.' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Preset payload must be a JSON object.' };
  }
  if (Number(parsed.v) !== SUITE_PRESET_VERSION) {
    return { ok: false, error: `Unsupported preset version: ${String(parsed.v ?? '?')}.` };
  }
  const preset = normalizeSuitePreset(parsed);
  return { ok: true, preset, summary: summarizeSuitePreset(preset) };
}

export default {
  SUITE_PRESET_PREFIX,
  SUITE_PRESET_VERSION,
  MAX_PRESET_CODE_LEN,
  fnv1aHex,
  encodeUtf8Bytes,
  decodeUtf8Bytes,
  encodeBase64Url,
  decodeBase64Url,
  normalizeSuitePreset,
  summarizeSuitePreset,
  encodeSuitePreset,
  decodeSuitePreset,
};
