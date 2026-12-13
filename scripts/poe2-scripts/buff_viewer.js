/**
 * Buff Viewer: shows the buffs and debuffs on you and on nearby monsters, and logs them.
 *
 * The names are the game's buff ids: the exact text the rotation's "Player has buff" /
 * "Monster has buff" conditions look for (case-sensitive; part of the name is enough).
 * To find a buff's name: enable this plugin, use the skill, then copy the name from
 * "Seen on you". Buffs that last only a moment stay in that list.
 *
 * Crossbow ammo is not a buff: it is shown under "On you now" with the bolts left of each type, the
 * loaded one marked. Those names go in the rotation's "Crossbow ammo loaded is" condition.
 *
 * Changes are logged to the console ([BUFFS]) and, with "Write log file" on, to
 * jmr-poe2/logs/buff_viewer.log. Disabled by default: enable buff_viewer in the Plugin Browser.
 */

import { POE2Cache } from './poe2_cache.js';
import { Settings } from './Settings.js';

const PLUGIN_NAME = 'buff_viewer';
// fs paths resolve from data/poe2-scripts, so this is jmr-poe2/logs/buff_viewer.log.
const LOG_PATH = '../../logs/buff_viewer.log';
const MONSTER_UPDATE_MS = 250;      // you are checked every frame; monsters this often
const FLUSH_MS = 250;               // log lines are written out at most this often
const MAX_MONSTERS = 10;
const MAX_SEEN = 400;
const MONSTER_FORGET_MS = 10000;
const RARITY_NAMES = ['Normal', 'Magic', 'Rare', 'Unique'];
const BUFF_TYPE_NAMES = { 2: 'debuff', 4: 'flask', 5: 'curse' };

const DEFAULT_SETTINGS = {
  showMonsters: true,
  minRarity: 0,       // 0 normal, 1 magic, 2 rare, 3 unique
  maxDistance: 100,   // grid units
  writeFile: false,
};

let currentSettings = { ...DEFAULT_SETTINGS };
let currentPlayerName = null;

let lastMonsterAt = 0;
let lastFlushAt = 0;
let pendingLines = [];
let lastAreaChange = -1;
let playerPrev = null;              // Map name -> buff from the last update; null = not seen yet
const monsterPrev = new Map();      // id -> { names: Set, lastSeen }
const seenOnPlayer = new Map();     // name -> { type, count, lastSeen }
const seenOnMonsters = new Map();   // name -> { type, count, lastSeen, onWho }

// What the window draws: the last update, so drawing never reads the game.
let viewPlayer = null;              // { line, buffs: [{ b, text }] }
let viewMonsters = [];
let viewAmmo = null;                // POE2Cache.getCrossbowAmmo() result, null = no crossbow ammo
let lastLoadedAmmo = null;          // name of the loaded ammo last logged

let fileHeaderWritten = false;
let fileError = '';

const ui = {
  showMonsters: new ImGui.MutableVariable(true),
  writeFile: new ImGui.MutableVariable(false),
  minRarity: new ImGui.MutableVariable(0),
  maxDistance: new ImGui.MutableVariable(100),
};

function loadPlayerSettings(player) {
  if (!player.playerName || player.playerName === currentPlayerName) return;
  currentPlayerName = player.playerName;
  currentSettings = Settings.get(PLUGIN_NAME, DEFAULT_SETTINGS);
}

function saveSetting(key, value) {
  currentSettings[key] = value;
  Settings.set(PLUGIN_NAME, key, value);
}

function typeLabel(t) {
  return BUFF_TYPE_NAMES[t] || 'buff';
}

function isDebuff(t) {
  return t === 2 || t === 5;
}

function fmtSecs(x) {
  return (Number.isFinite(x) && x >= 0 && x < 100000) ? x.toFixed(1) : 'inf';
}

function fmtBuff(b, names) {
  let s = `${b.name} [${typeLabel(b.buffType)}] ${fmtSecs(b.timeLeft)}/${fmtSecs(b.totalTime)}s`;
  if (b.charges > 0) s += ` x${b.charges}`;
  if (b.sourceId) s += ` from ${names.get(b.sourceId) || '#' + b.sourceId}`;
  return s;
}

function fmtPool(cur, max) {
  const c = cur | 0, m = max | 0;
  return m > 0 ? `${c}/${m} (${Math.round(c * 100 / m)}%)` : `${c}/${m}`;
}

function monsterName(m) {
  return m.renderName || m.monsterDisplayName || m.name || '?';
}

function playerLine(p) {
  return `YOU ${p.playerName || '?'} lvl ${p.level || '?'} hp ${fmtPool(p.healthCurrent, p.healthMax)} es ${fmtPool(p.esCurrent, p.esMax)}`;
}

function monsterLine(m) {
  const rarity = (RARITY_NAMES[m.rarity] || `rarity ${m.rarity}`).toUpperCase();
  return `${rarity} "${monsterName(m)}" #${m.id} lvl ${m.monsterLevel || m.level || '?'} dist ${Math.round(m.distToPlayer)} ` +
    `hp ${fmtPool(m.healthCurrent, m.healthMax)} es ${fmtPool(m.esCurrent, m.esMax)} ${m.baseEntityPath || ''}`.trim();
}

function byName(buffs) {
  const m = new Map();
  for (const b of buffs || []) if (b && b.name) m.set(b.name, b);
  return m;
}

function noteSeen(map, b, now, onWho) {
  let e = map.get(b.name);
  if (!e) {
    if (map.size >= MAX_SEEN) return;
    e = { type: b.buffType, count: 0, lastSeen: now, onWho: '' };
    map.set(b.name, e);
  }
  e.count++;
  e.type = b.buffType;
  if (onWho) e.onWho = onWho;
}

// Update the seen list for `cur` and return the log line: the full list the first time,
// then only what was added (+) or removed (-).
function track(header, prev, cur, names, seen, now, onWho) {
  for (const [n, b] of cur) {
    if (!prev || !prev.has(n)) noteSeen(seen, b, now, onWho);
    const e = seen.get(n);
    if (e) e.lastSeen = now;
  }
  if (prev === null) {
    const all = [...cur.values()].map(b => fmtBuff(b, names));
    return `${header} | buffs(${all.length}): ${all.length ? all.join(', ') : '(none)'}`;
  }
  const parts = [];
  for (const [n, b] of cur) if (!prev.has(n)) parts.push('+' + fmtBuff(b, names));
  for (const n of prev) if (!cur.has(n)) parts.push('-' + n);
  return parts.length ? `${header} | ${parts.join(', ')}` : null;
}

function timestamp() {
  const d = new Date();
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

function logLine(line) {
  console.log('[BUFFS] ' + line);
  if (currentSettings.writeFile && !fileError) pendingLines.push(`${timestamp()} ${line}`);
}

function flushFile(now) {
  if (!pendingLines.length || now - lastFlushAt < FLUSH_MS) return;
  lastFlushAt = now;
  const lines = pendingLines;
  pendingLines = [];
  if (!currentSettings.writeFile || fileError) return;
  let text = fileHeaderWritten ? '' : `=== buff_viewer ${new Date().toString()} ===\n`;
  text += lines.join('\n') + '\n';
  try {
    fs.appendFile(LOG_PATH, text);
    fileHeaderWritten = true;
  } catch (e) {
    fileError = String(e);
    console.error(`[BUFFS] cannot write ${LOG_PATH}: ${fileError}`);
  }
}

function resetAreaState() {
  playerPrev = null;
  monsterPrev.clear();
  viewMonsters = [];
  lastLoadedAmmo = null;
}

function sameNames(a, b) {
  if (!b || a.size !== b.size) return false;
  for (const n of a.keys()) if (!b.has(n)) return false;
  return true;
}

// Entity id -> name for "from ..." on buffs; refreshed with the monster scan.
let sourceNames = new Map();

function update() {
  const now = Date.now();
  const player = POE2Cache.getLocalPlayer();
  if (!player || player.isValid === false) { flushFile(now); return; }
  loadPlayerSettings(player);

  const area = POE2Cache.getAreaChangeCount();
  if (area !== lastAreaChange) {
    if (lastAreaChange !== -1) logLine('--- area change ---');
    lastAreaChange = area;
    resetAreaState();
    lastMonsterAt = 0;
  }

  // You: every frame (the native buff read is cached only 50 ms), so a short buff is not missed.
  const cur = byName(player.buffs);
  if (!sameNames(cur, playerPrev)) {
    if (player.id) sourceNames.set(player.id, 'you');
    const pLine = playerLine(player);
    const pLog = track(pLine, playerPrev && new Set(playerPrev.keys()), cur, sourceNames, seenOnPlayer, now, '');
    if (pLog) logLine(pLog);
  } else {
    for (const n of cur.keys()) { const e = seenOnPlayer.get(n); if (e) e.lastSeen = now; }
  }
  playerPrev = cur;

  if (now - lastMonsterAt >= MONSTER_UPDATE_MS) {
    lastMonsterAt = now;
    updateMonsters(player, now);
    updateAmmo();
    viewPlayer = { line: playerLine(player), buffs: [...cur.values()].map(b => ({ b, text: fmtBuff(b, sourceNames) })) };
  }
  flushFile(now);
}

function fmtAmmo(a) {
  return `${a.name} ${a.bolts}/${a.maxBolts} bolts (load skill ${a.ammoSkill})`;
}

// Logged when the loaded ammo changes, with the bolts left of every type.
function updateAmmo() {
  viewAmmo = POE2Cache.getCrossbowAmmo();
  const loaded = viewAmmo && viewAmmo.loaded ? viewAmmo.loaded.name : null;
  if (loaded === lastLoadedAmmo) return;
  lastLoadedAmmo = loaded;
  if (viewAmmo) logLine(`AMMO loaded: ${loaded || '(none)'} | ${viewAmmo.all.map(fmtAmmo).join(', ')}`);
}

function updateMonsters(player, now) {
  const entities = currentSettings.showMonsters ? (POE2Cache.getSharedEntities() || []) : [];
  const names = new Map();
  if (player.id) names.set(player.id, 'you');
  for (const e of entities) if (e && e.id && !names.has(e.id)) names.set(e.id, e.isLocalPlayer ? 'you' : monsterName(e));
  sourceNames = names;

  const monsters = [];
  for (const e of entities) {
    if (!e || e.entityType !== 'Monster' || !e.isAlive || e.isLocalPlayer) continue;
    if (e.isAllied || e.isMinion || e.isFriendly) continue;
    if ((e.rarity | 0) < currentSettings.minRarity) continue;
    if (!(e.distToPlayer >= 0 && e.distToPlayer <= currentSettings.maxDistance)) continue;
    monsters.push(e);
  }
  monsters.sort((a, b) => a.distToPlayer - b.distToPlayer);
  if (monsters.length > MAX_MONSTERS) monsters.length = MAX_MONSTERS;

  const view = [];
  for (const m of monsters) {
    const mCur = byName(m.buffs);
    const st = monsterPrev.get(m.id);
    const line = monsterLine(m);
    const mLog = track(line, st ? st.names : null, mCur, names, seenOnMonsters, now, monsterName(m));
    if (mLog) logLine(mLog);
    monsterPrev.set(m.id, { names: new Set(mCur.keys()), lastSeen: now });
    view.push({ line, buffs: [...mCur.values()].map(b => ({ b, text: fmtBuff(b, names) })) });
  }
  for (const [id, st] of monsterPrev) if (now - st.lastSeen > MONSTER_FORGET_MS) monsterPrev.delete(id);
  viewMonsters = view;
}

// ImGui text is printf-formatted: a '%' in a name must be doubled.
function esc(s) {
  return String(s).replace(/%/g, '%%');
}

function drawBuffs(list, id) {
  if (!list.length) { ImGui.textDisabled('(none)'); return; }
  list.forEach(({ b, text }, i) => {
    if (ImGui.smallButton(`copy##${id}${i}`)) ImGui.setClipboardText(b.name);
    ImGui.sameLine();
    ImGui.textColored(isDebuff(b.buffType) ? [1.0, 0.55, 0.55, 1.0] : [0.6, 1.0, 0.6, 1.0], esc(text));
  });
}

function drawAmmo(ammo) {
  ImGui.textDisabled("Crossbow ammo (for the rotation's 'Crossbow ammo loaded is' condition):");
  ammo.all.forEach((a, i) => {
    if (ImGui.smallButton(`copy##ammo${i}`)) ImGui.setClipboardText(a.name);
    ImGui.sameLine();
    const text = (a.loaded ? 'LOADED  ' : '        ') + fmtAmmo(a);
    ImGui.textColored(a.loaded ? [1.0, 0.85, 0.3, 1.0] : [0.75, 0.75, 0.75, 1.0], esc(text));
  });
}

// Slider changes apply at once and are saved to settings.json when the slider is released.
function sliderSetting(label, key, min, max) {
  ui[key].value = currentSettings[key];
  if (ImGui.sliderInt(label, ui[key], min, max)) currentSettings[key] = ui[key].value;
  if (ImGui.isItemDeactivatedAfterEdit()) saveSetting(key, currentSettings[key]);
}

function drawSeen(map, id, now) {
  if (!map.size) { ImGui.textDisabled('(none yet)'); return; }
  [...map.entries()].sort((a, b) => b[1].lastSeen - a[1].lastSeen).forEach(([name, e], i) => {
    if (ImGui.smallButton(`copy##${id}${i}`)) ImGui.setClipboardText(name);
    ImGui.sameLine();
    const ago = Math.round((now - e.lastSeen) / 1000);
    ImGui.text(esc(`${name} [${typeLabel(e.type)}] seen ${e.count}x, last ${ago}s ago${e.onWho ? ' on ' + e.onWho : ''}`));
  });
}

function onDrawUI() {
  ImGui.setNextWindowSize({ x: 560, y: 560 }, ImGui.Cond.FirstUseEver);
  if (!ImGui.begin('Buff Viewer', null, ImGui.WindowFlags.None)) {
    ImGui.end();
    return;
  }
  const now = Date.now();
  ImGui.textWrapped("Copy a name into a rotation's 'Player has buff' or 'Monster has buff' condition (case-sensitive; part of the name is enough).");

  if (ImGui.collapsingHeader('On you now', null, ImGui.TreeNodeFlags.DefaultOpen)) {
    if (viewPlayer) {
      ImGui.textDisabled(esc(viewPlayer.line));
      drawBuffs(viewPlayer.buffs, 'p');
    } else {
      ImGui.textDisabled('Waiting for player...');
    }
    if (viewAmmo) drawAmmo(viewAmmo);
  }
  if (ImGui.collapsingHeader('Seen on you', null, ImGui.TreeNodeFlags.DefaultOpen)) {
    drawSeen(seenOnPlayer, 'sp', now);
  }
  if (ImGui.collapsingHeader('Nearby monsters')) {
    ui.showMonsters.value = currentSettings.showMonsters !== false;
    if (ImGui.checkbox('Show monsters', ui.showMonsters)) saveSetting('showMonsters', ui.showMonsters.value);
    sliderSetting(`Min rarity: ${RARITY_NAMES[currentSettings.minRarity] || '?'}###bvr`, 'minRarity', 0, 3);
    sliderSetting('Max distance###bvd', 'maxDistance', 10, 500);
    if (!viewMonsters.length) ImGui.textDisabled('(none in range)');
    viewMonsters.forEach((m, i) => {
      ImGui.textColored([0.6, 0.8, 1.0, 1.0], esc(m.line));
      drawBuffs(m.buffs, `m${i}_`);
      ImGui.separator();
    });
  }
  if (ImGui.collapsingHeader('Seen on monsters')) {
    drawSeen(seenOnMonsters, 'sm', now);
  }

  ImGui.separator();
  ui.writeFile.value = currentSettings.writeFile === true;
  if (ImGui.checkbox('Write log file (jmr-poe2/logs/buff_viewer.log)', ui.writeFile)) {
    saveSetting('writeFile', ui.writeFile.value);
    fileError = '';
  }
  if (fileError) ImGui.textColored([1.0, 0.4, 0.4, 1.0], esc('Log file error: ' + fileError));
  if (ImGui.button('Clear seen lists')) { seenOnPlayer.clear(); seenOnMonsters.clear(); }
  ImGui.end();
}

export const buffViewerPlugin = {
  onEnable() { resetAreaState(); lastAreaChange = -1; fileHeaderWritten = false; },
  onDisable() { lastFlushAt = -Infinity; flushFile(Date.now()); },
  onDraw() { update(); },
  onDrawUI,
};
