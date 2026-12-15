import {
  poe2,
  POE2Cache,
  isEncounterDaemonEntity,
  isPassiveBoneWallEntity,
  isFriendlyMonsterNpcEntity,
  isMonsterEmergingEntity,
} from '../../poe2_cache.js';
import { getComponent } from '../../ui_tree.js';
import {
  OFFSETS,
  getGameUi,
  isUserPtr,
  isInGameMemorySafe,
  isUiElementPlacedForClick,
  r64,
  ru8,
  ru32,
  ri32,
  rf32,
  readControlName,
  readStdWString,
  findControlByName,
  readAreaMapMods,
} from '../../core/offsets.js';
import {
  buildInteractPacket,
  buildCloseUiPacket,
  sendPacketSafe,
  isValidServerEntityId,
  UI_PANEL_KIND,
} from '../../core/packets.js';
import { SessionLedger } from '../../core/session_ledger.js';
import { POE2_STAT_IDS } from '../../generated/poe2_stat_ids.js';
import { isValuableByTaxonomy, isWaystoneT15Plus, getWaystoneTier } from '../../generated/item_taxonomy.js';
import {
  extractArtKey,
  resolveUniqueByArtKey,
  resolveUniqueCandidates,
  lookupUniqueMeta,
} from '../../generated/poe2_uniques_index.js';
import { hasCursorItem, canFit, INV } from '../../inventory.js';
import { hasFreezeImmunityBuff } from '../../core/trigger_engine.js';
import { createSafeStore } from '../../core/safe_store.js';
import { colorToU32, PALETTE, rawDrawText } from '../../core/imgui_theme.js';
import { MI } from '../../movement_intents.js';
import { S, MOV, log, registerResetHook } from '../state.js';
import { registerDeadlineShift, shiftTime } from '../../core/session/clock.js';

export const RITUAL_ARENA_R = 78;
export const RITUAL_WISP_LEASH_R = 26;
export const RITUAL_INTERACT_D = 18;
export const RITUAL_CHAOS_PER_DIV = 100;

const RITUAL_REWARDS_UI_KIND = UI_PANEL_KIND.RITUAL_REWARDS;
const RITUAL_WALK_MS = 420;
const RITUAL_CLEAR_WAIT_MS = 3500;
const RITUAL_WAVE_GAP_WAIT_MS = 7500;
const RITUAL_MAX_ACTIVE_MS = 95000;
const RITUAL_VERIFY_WINDOW_MS = 2200;
const RITUAL_SHOP_SCAN_MS = 650;
const RITUAL_SHOP_CLICK_COOLDOWN_MS = 650;
const RITUAL_APPROACH_STALL_MS = 18000;
const RITUAL_APPROACH_HARD_CAP_MS = 45000;
const RITUAL_PANEL_OPEN_MAX_TRIES = 3;
const RITUAL_MAX_REROLLS_PER_MAP = 3;
const RITUAL_APPROACH_RESCAN_MS = 250;
const RITUAL_WISP_CACHE_MS = 120;
const RITUAL_HARD_CC_BUFF_IDS = new Set([
  'frozen',
  'cold_damage_and_freeze',
  'sanctum_frozen',
  'stun_display_buff',
  'heavy_stun',
  'heavy_stunned',
  'petrified',
  'petrification_statue_gaze',
]);

let ritualScanAt = 0;
let ritualShopScanAt = 0;
let ritualWalkAt = 0;
let ritualActiveAt = 0;
let ritualInteractAt = 0;
let ritualInteractTries = 0;
let ritualInteractTargetId = 0;
let ritualLastClearAt = 0;
let ritualApproachId = 0;
let ritualApproachStartAt = 0;
let ritualApproachBestD = Infinity;
let ritualApproachBestAt = 0;
let ritualPendingAltarId = 0;
let ritualPendingAt = 0;
let ritualDeferArmedAt = 0;
let ritualPanelOpenTries = 0;
let ritualPanelOpenAt = 0;
let ritualShopOpenPending = false;
let ritualLastShopActionSig = '';
let ritualNoOpShopClicks = 0;
let _ritualCompFrame = -1;
const _ritualCompCache = new Map();
let _ritualFinishedIconsAt = 0;
let _ritualFinishedIcons = [];
let _ritualCachedTarget = null;
let _ritualCachedTargetAt = 0;
let _cachedRitualWispFrame = -1;
let _cachedRitualWispAt = 0;
let _cachedRitualWisp = null;
let _ritualRingAltar = null;
let _ritualRingAltarId = 0;
let _ritualRingAltarAt = 0;
let _ritualHoldingShop = false;
let ritualCloseWaitStartAt = 0;
const RITUAL_CLOSE_HOSTILE_CAP_MS = 20000;

function isRitualWorldSafe() {
  return !POE2Cache.inLoadingTransition && (!poe2 || isInGameMemorySafe(poe2));
}

function isRitualPlayerAliveFinite(player) {
  if (!player) return false;
  if (
    player.isAlive === false ||
    player.isDead === true ||
    (Number.isFinite(player.healthMax) && player.healthMax > 0 && (Number(player.healthCurrent) || 0) <= 0)
  ) {
    return false;
  }
  return Number.isFinite(player.gridX) && Number.isFinite(player.gridY);
}

function isRitualPlayerHardCC(player) {
  const buffs = Array.isArray(player?.buffs) ? player.buffs : null;
  if (!buffs || buffs.length === 0) return false;
  const freezeImmune = hasFreezeImmunityBuff(buffs);
  for (let i = 0; i < buffs.length; i++) {
    const entry = buffs[i];
    if (entry && entry.buffType === 4) continue;
    const raw = String(entry?.name || entry?.id || '')
      .trim()
      .toLowerCase();
    if (!raw) continue;
    const slashIdx = Math.max(raw.lastIndexOf('/'), raw.lastIndexOf('\\'));
    const base = slashIdx >= 0 ? raw.slice(slashIdx + 1) : raw;
    if (freezeImmune && (base === 'frozen' || base === 'cold_damage_and_freeze' || base === 'sanctum_frozen')) {
      continue;
    }
    if (RITUAL_HARD_CC_BUFF_IDS.has(base)) return true;
  }
  return false;
}

function getRitualFinishedIconPositions(now = Date.now()) {
  if (!isRitualWorldSafe()) return _ritualFinishedIcons;
  if (now - _ritualFinishedIconsAt < 400) return _ritualFinishedIcons;
  _ritualFinishedIconsAt = now;
  const out = [];
  try {
    if (typeof poe2?.getMinimapIcons === 'function') {
      const icons = poe2.getMinimapIcons() || [];
      for (let i = 0; i < icons.length; i++) {
        const ic = icons[i];
        if (!ic || !Number.isFinite(ic.gridX) || !Number.isFinite(ic.gridY)) continue;
        const hay = `${ic.path || ''} ${ic.name || ''} ${ic.iconName || ''}`;
        const isDoneFlag =
          typeof poe2?.minimapIconDone === 'function' &&
          Boolean(ic.address) &&
          (/Ritual/i.test(hay) || ic.iconType === 541 || ic.iconType === 542) &&
          Boolean(poe2.minimapIconDone(ic.address));
        if (/RitualRuneFinished/i.test(hay) || isDoneFlag) {
          out.push({ x: ic.gridX, y: ic.gridY });
        }
      }
    }
  } catch (_) {}
  _ritualFinishedIcons = out;
  return out;
}

export function latchNearestFinishedRitualAltar(player, maxDist = 55) {
  if (!player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) return 0;
  try {
    const ents =
      POE2Cache.getEntities({
        nameContains: 'Ritual',
        lightweight: true,
        includeTileEntities: true,
        maxDistance: maxDist,
      }) || [];
    let bestId = 0;
    let bestD = maxDist;
    for (let i = 0; i < ents.length; i++) {
      const e = ents[i];
      if (!e || !isValidServerEntityId(e.id) || e.isLocalPlayer) continue;
      if (!Number.isFinite(e.gridX) || !Number.isFinite(e.gridY)) continue;
      const nm = String(e.baseEntityPath || e.path || e.name || '');
      if (!/RitualRune|RitualAltar/i.test(nm)) continue;
      const d = Math.hypot(e.gridX - player.gridX, e.gridY - player.gridY);
      if (d <= bestD) {
        bestD = d;
        bestId = e.id;
      }
    }
    if (bestId) {
      S.ritualDoneIds.add(bestId);
      return bestId;
    }
  } catch (_) {}
  return 0;
}

export function isRitualApproachingOrPending() {
  return Boolean(ritualApproachId || ritualPendingAltarId || ritualShopOpenPending);
}

export function clearRitualActiveOnDeath() {
  S.ritualActive = false;
  S.ritualAltarId = 0;
  S.ritualAnchorX = NaN;
  S.ritualAnchorY = NaN;
  ritualApproachId = 0;
  ritualPendingAltarId = 0;
  ritualInteractTargetId = 0;
  ritualInteractTries = 0;
  ritualShopOpenPending = false;
  _ritualHoldingShop = false;
  _ritualCachedTarget = null;
  _ritualCachedTargetAt = 0;
  ritualDeferArmedAt = 0;
  ritualCloseWaitStartAt = 0;
  ritualPendingAt = 0;
  ritualPanelOpenTries = 0;
  ritualPanelOpenAt = 0;
  ritualLastShopActionSig = '';
  ritualNoOpShopClicks = 0;
  MI.release('ritual');
}

export function resetRitualState() {
  ritualScanAt = 0;
  ritualShopScanAt = 0;
  ritualWalkAt = 0;
  ritualActiveAt = 0;
  ritualInteractAt = 0;
  ritualInteractTries = 0;
  ritualInteractTargetId = 0;
  ritualLastClearAt = 0;
  ritualApproachId = 0;
  ritualApproachStartAt = 0;
  ritualApproachBestD = Infinity;
  ritualApproachBestAt = 0;
  ritualCloseWaitStartAt = 0;
  ritualPendingAltarId = 0;
  ritualPendingAt = 0;
  ritualDeferArmedAt = 0;
  ritualPanelOpenTries = 0;
  ritualPanelOpenAt = 0;
  ritualShopOpenPending = false;
  ritualLastShopActionSig = '';
  ritualNoOpShopClicks = 0;
  S.ritualRerollsAttempted = 0;
  _ritualCompFrame = -1;
  _ritualCompCache.clear();
  _ritualFinishedIconsAt = 0;
  _ritualFinishedIcons = [];
  _ritualCachedTarget = null;
  _ritualCachedTargetAt = 0;
  _cachedRitualWispFrame = -1;
  _cachedRitualWispAt = 0;
  _cachedRitualWisp = null;
  _ritualRingAltar = null;
  _ritualRingAltarId = 0;
  _ritualRingAltarAt = 0;
  _ritualHoldingShop = false;
}
registerResetHook(resetRitualState);

registerDeadlineShift('ritual', (gap) => {
  ritualActiveAt = shiftTime(ritualActiveAt, gap);
  ritualLastClearAt = shiftTime(ritualLastClearAt, gap);
  ritualApproachStartAt = shiftTime(ritualApproachStartAt, gap);
  ritualApproachBestAt = shiftTime(ritualApproachBestAt, gap);
  ritualPendingAt = shiftTime(ritualPendingAt, gap);
  ritualDeferArmedAt = shiftTime(ritualDeferArmedAt, gap);
  ritualCloseWaitStartAt = shiftTime(ritualCloseWaitStartAt, gap);
});

const SM_STATES_BEGIN_OFF = 0x160;
const SM_STATES_END_OFF = 0x168;
const SM_STATES_HOLDER_OFF = 0x158;
const SM_NAMES_ARR_OFF = 0x10;
const SM_NAME_STRIDE = 0xc0;
const SM_ENTRY_STRIDE = 8;
const SM_MAX_ENTRIES = 32;
const RITUAL_SM_STATE_NAME = 'current_state';

function readSmallStdString(api, addr, maxLen = 48) {
  if (!isUserPtr(addr)) return '';
  const size = Number(r64(api, addr + 0x10));
  const cap = Number(r64(api, addr + 0x18));
  if (!Number.isFinite(size) || size <= 0 || size > maxLen || !Number.isFinite(cap) || cap < size) return '';
  const data = cap >= 16 ? Number(r64(api, addr)) : addr;
  if (!isUserPtr(data)) return '';
  let s = '';
  for (let i = 0; i < size; i++) {
    const c = ru8(api, data + i);
    if (c === null || c < 0x20 || c > 0x7e) return '';
    s += String.fromCharCode(c);
  }
  return s;
}

export function readStateMachineNamedState(api, smPtr, wantName) {
  if (!isUserPtr(smPtr) || !wantName) return null;
  const beg = Number(r64(api, smPtr + SM_STATES_BEGIN_OFF));
  const end = Number(r64(api, smPtr + SM_STATES_END_OFF));
  if (!isUserPtr(beg) || !isUserPtr(end) || end <= beg || (end - beg) % SM_ENTRY_STRIDE !== 0) return null;
  const count = (end - beg) / SM_ENTRY_STRIDE;
  if (count > 4096) return null;
  const holder = Number(r64(api, smPtr + SM_STATES_HOLDER_OFF));
  if (!isUserPtr(holder)) return null;
  const names = Number(r64(api, holder + SM_NAMES_ARR_OFF));
  if (!isUserPtr(names)) return null;
  const n = Math.min(count, SM_MAX_ENTRIES);
  for (let i = 0; i < n; i++) {
    if (readSmallStdString(api, names + i * SM_NAME_STRIDE) !== wantName) continue;
    const v = Number(r64(api, beg + i * SM_ENTRY_STRIDE));
    return Number.isFinite(v) && v >= 0 && v < 16 ? v : null;
  }
  return null;
}

function readEntityRitualState(entity) {
  if (
    POE2Cache.inLoadingTransition ||
    (poe2 && !isInGameMemorySafe(poe2)) ||
    !entity ||
    !isUserPtr(entity.address) ||
    typeof poe2?.readMemory !== 'function'
  ) {
    return { smState: null, renderProgress: null };
  }
  const frame = typeof POE2Cache?.getFrameNumber === 'function' ? Number(POE2Cache.getFrameNumber() || 0) : 0;
  if (frame > 0) {
    if (frame !== _ritualCompFrame) {
      _ritualCompFrame = frame;
      _ritualCompCache.clear();
    }
    const cached = _ritualCompCache.get(entity.address);
    if (cached) return cached;
  }

  let smState = null;
  let renderProgress = null;
  try {
    const smPtr = getComponent(poe2, entity.address, 'StateMachine');
    if (isUserPtr(smPtr)) smState = readStateMachineNamedState(poe2, smPtr, RITUAL_SM_STATE_NAME);
    const renderPtr = getComponent(poe2, entity.address, 'Render');
    if (isUserPtr(renderPtr)) {
      const prog = rf32(poe2, renderPtr + OFFSETS.RITUAL.RenderProgress);
      if (prog !== null && Number.isFinite(prog) && prog >= 0 && prog <= 2.0) {
        renderProgress = prog;
      }
    }
  } catch (_) {}

  const res = { smState, renderProgress };
  if (frame > 0) _ritualCompCache.set(entity.address, res);
  return res;
}

export function isRitualAltarCompleted(entity) {
  if (!entity || !entity.id) return true;
  if (S.ritualDoneIds.has(entity.id) || (S.ritualBlacklist.get(entity.id) || 0) > Date.now()) return true;
  if (entity.chestIsOpened === true) return true;
  const hay = `${entity.baseEntityPath || ''} ${entity.path || ''} ${entity.name || ''} ${entity.minimapIcon || ''}`;
  if (/RitualRuneFinished/i.test(hay)) {
    S.ritualDoneIds.add(entity.id);
    return true;
  }
  if (Number.isFinite(entity.gridX) && Number.isFinite(entity.gridY)) {
    const fin = getRitualFinishedIconPositions(Date.now());
    for (let i = 0; i < fin.length; i++) {
      if (Math.hypot(fin[i].x - entity.gridX, fin[i].y - entity.gridY) <= 28) {
        S.ritualDoneIds.add(entity.id);
        return true;
      }
    }
  }

  const { smState, renderProgress } = readEntityRitualState(entity);
  if (smState !== null && smState >= 3) return true;
  if (renderProgress !== null && renderProgress >= 1.0) return true;
  return false;
}

export function isRitualAltarActive(entity) {
  if (!entity) return false;
  const { smState, renderProgress } = readEntityRitualState(entity);
  if (smState !== null && (smState === 1 || smState === 2)) return true;
  if (renderProgress !== null && renderProgress > 0.01 && renderProgress < 1.0) return true;
  return false;
}

function readUiKids(el, api = poe2) {
  const out = [];
  if (!isUserPtr(el)) return out;
  const f = r64(api, el + OFFSETS.UI.ChildrenFirst);
  const l = r64(api, el + OFFSETS.UI.ChildrenLast);
  if (!isUserPtr(f) || !isUserPtr(l) || l <= f) return out;
  const span = l - f;
  if (span % 8 !== 0 || span >= 4096) return out;
  const n = Math.floor(span / 8);
  for (let i = 0; i < n; i++) {
    const c = r64(api, f + i * 8);
    if (isUserPtr(c)) out.push(c);
  }
  return out;
}

const RITUAL_SIGNATURE_TEXTS = Object.freeze([
  'rituals remaining',
  'tribute to the king',
  'defer item',
  'reroll favours',
]);
const CHAT_LINE_RX = /^(?:[#$%&@]|[a-z0-9_]{2,24}:\s)/i;
const ATLAS_TRIBUTE_TOOLTIP_RX = /\bmonsters?\s+grant\b|\bincreased\s+tribute\b/i;

export function isRitualShopSignatureText(rawText) {
  const s = String(rawText || '').trim();
  if (s.length < 5) return false;
  if (CHAT_LINE_RX.test(s)) return false;
  const clean = s
    .replace(/<[^>]+>\{([^}]*)\}/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/\[[^|\]]+\|([^\]]+)\]/g, '$1')
    .replace(/\s+/g, ' ')
    .replace(/:+$/, '')
    .trim()
    .toLowerCase();
  if (clean.length < 5) return false;
  if (CHAT_LINE_RX.test(clean) || ATLAS_TRIBUTE_TOOLTIP_RX.test(clean)) return false;
  if (clean === 'favours' || clean === 'ritual favours') return true;
  for (let i = 0; i < RITUAL_SIGNATURE_TEXTS.length; i++) {
    if (clean.includes(RITUAL_SIGNATURE_TEXTS[i])) return true;
  }
  return false;
}

export function extractArtBasename(artPath) {
  return extractArtKey(artPath);
}

function isUiElementVisible(el, api = poe2) {
  if (!isUserPtr(el)) return false;
  const flags = ru32(api, el + OFFSETS.UI.Flags);
  if (flags === null) return false;
  return ((flags >>> 0) & (1 << OFFSETS.UI.VisibleBit)) !== 0;
}

function readUiTextAtOffset(el, api = poe2) {
  if (!isUserPtr(el)) return '';
  try {
    const t1 = readStdWString(api, el + (OFFSETS.RITUAL.UiTextOffset ?? 0x390));
    if (t1 && t1.length >= 6) return t1;
    const t2 = readStdWString(api, el + (OFFSETS.UI.StdWString ?? 0x358));
    if (t2 && t2.length >= 6) return t2;
    return t1 || t2 || '';
  } catch (_) {
    return '';
  }
}

function countRewardGridTiles(container, api = poe2) {
  const tiles = readUiKids(container, api);
  if (tiles.length < 1 || tiles.length > 24) return { count: 0, tiles: [] };
  const tileOff = OFFSETS.RITUAL.TileSlotItem ?? 0x4f8;
  let items = 0;
  for (let i = 0; i < tiles.length; i++) {
    const itemPtr = r64(api, tiles[i] + tileOff);
    if (isUserPtr(itemPtr)) items++;
  }
  return { count: items, tiles };
}

function isUiElementInteractiveIfMapped(el, api = poe2) {
  if (!isUserPtr(el)) return false;
  if (typeof api?.readMemory !== 'function') return true;
  const flags = ru32(api, el + OFFSETS.UI.Flags);
  if (flags === null) return true;
  const visible = ((flags >>> 0) & (1 << OFFSETS.UI.VisibleBit)) !== 0;
  const interactive = ((flags >>> 0) & 0x40000) !== 0;
  return visible && interactive;
}

function findRewardGridInsidePanel(panel, api) {
  const queue = [panel];
  let head = 0;
  const visited = new Set();
  let bestGrid = 0;
  let bestItems = 0;
  while (head < queue.length && visited.size < 256) {
    const el = queue[head++];
    if (!isUserPtr(el) || visited.has(el)) continue;
    visited.add(el);
    if (el !== panel && !isUiElementVisible(el, api)) continue;
    const { count, tiles } = countRewardGridTiles(el, api);
    if (count >= 1 && count > bestItems && (count === 1 || count * 2 >= tiles.length)) {
      bestGrid = el;
      bestItems = count;
    }
    const kids = readUiKids(el, api);
    for (let i = 0; i < kids.length; i++) queue.push(kids[i]);
  }
  return bestGrid;
}

export function findRitualRewardGrid(api = poe2, panel = 0) {
  try {
    if (POE2Cache.inLoadingTransition || (api && !isInGameMemorySafe(api))) return 0;
    if (isUserPtr(panel)) {
      const scopedGrid = findRewardGridInsidePanel(panel, api);
      if (isUserPtr(scopedGrid)) return scopedGrid;
    }
    const root = getGameUi(api);
    if (!isUserPtr(root)) return 0;

    const mainKids = readUiKids(root, api);
    const fastParent = OFFSETS.RITUAL.FastParentIdx ?? 76;
    const fastChild = OFFSETS.RITUAL.FastChildIdx ?? 13;
    if (mainKids.length > fastParent && isUserPtr(mainKids[fastParent])) {
      const pKids = readUiKids(mainKids[fastParent], api);
      if (pKids.length > fastChild && isUserPtr(pKids[fastChild]) && isUiElementVisible(pKids[fastChild], api)) {
        const fastGrid = pKids[fastChild];
        const { count } = countRewardGridTiles(fastGrid, api);
        if (count >= 1) return fastGrid;
      }
    }

    const queue = [root];
    let head = 0;
    const visited = new Set();
    let sigEl = 0;
    while (head < queue.length && visited.size < 1600) {
      const el = queue[head++];
      if (!isUserPtr(el) || visited.has(el)) continue;
      visited.add(el);
      if (el !== root && !isUiElementVisible(el, api)) continue;

      const txt = readUiTextAtOffset(el, api);
      if (txt.length >= 5 && isRitualShopSignatureText(txt)) {
        sigEl = el;
        break;
      }
      const kids = readUiKids(el, api);
      for (let i = 0; i < kids.length; i++) queue.push(kids[i]);
    }
    if (!isUserPtr(sigEl)) return 0;

    let cur = sigEl;
    for (let up = 0; up < 8 && isUserPtr(cur); up++) {
      const children = readUiKids(cur, api);
      let bestGrid = 0;
      let bestItems = 0;
      for (let i = 0; i < children.length; i++) {
        const { count, tiles } = countRewardGridTiles(children[i], api);
        if (count >= 2 && count > bestItems && count * 2 >= tiles.length) {
          bestGrid = children[i];
          bestItems = count;
        }
      }
      if (bestGrid) return bestGrid;
      cur = r64(api, cur + OFFSETS.UI.Parent);
    }
  } catch (_) {
    return 0;
  }
  return 0;
}

function readItemMetaFromTile(api, itemPtr, tileAddr) {
  const customReader = api && typeof api['readItemFromAddress'] === 'function' ? api['readItemFromAddress'] : null;
  if (customReader) {
    try {
      const custom = customReader.call(api, itemPtr);
      if (custom && typeof custom === 'object') return custom;
    } catch (_) {}
  }

  const out = {};
  try {
    if (typeof api?.getItemMods === 'function') {
      const mods = api.getItemMods(itemPtr);
      if (mods && mods.isValid) {
        out.rarity = Number(mods.rarity || 0);
        out.identified = Boolean(mods.identified);
        if (Array.isArray(mods.explicitMods)) out.explicitMods = mods.explicitMods;
      }
    }
  } catch (_) {}

  try {
    if (isUserPtr(tileAddr)) {
      const ownText = readUiTextAtOffset(tileAddr, api);
      if (ownText) out.baseName = ownText;
      if (!out.baseName) {
        const kids = readUiKids(tileAddr, api);
        for (let i = 0; i < kids.length; i++) {
          const kt = readUiTextAtOffset(kids[i], api);
          if (kt) {
            out.baseName = kt;
            break;
          }
        }
      }
    }
  } catch (_) {}

  return Object.keys(out).length > 0 ? out : null;
}

function resolveRitualUniqueNames(itemOrOffer) {
  if (!itemOrOffer || typeof itemOrOffer !== 'object') return [];
  const artRaw = String(
    itemOrOffer.artPath || itemOrOffer.resourcePath || itemOrOffer.artBasename || itemOrOffer.uniqueName || ''
  ).trim();
  if (artRaw) {
    const byArt = resolveUniqueByArtKey(artRaw);
    if (byArt.length > 0) return byArt;
  }
  const cand = resolveUniqueCandidates(itemOrOffer, { allowClassFallback: false });
  return Array.isArray(cand?.names) ? cand.names : [];
}

export function enrichOffersFromRewardGrid(offers, gridAddr, api = poe2) {
  if (POE2Cache.inLoadingTransition || (api && !isInGameMemorySafe(api))) return offers;
  if (!Array.isArray(offers) || !isUserPtr(gridAddr)) return offers;
  const tiles = readUiKids(gridAddr, api);
  const tileOff = OFFSETS.RITUAL.TileSlotItem ?? 0x4f8;
  const directIndexed = offers.length > 0 && tiles.length === offers.length;
  let nextUnpurchasedIdx = 0;

  for (let i = 0; i < tiles.length; i++) {
    const tile = tiles[i];
    if (!isUiElementVisible(tile, api)) continue;
    const itemPtr = r64(api, tile + tileOff);
    if (!isUserPtr(itemPtr)) continue;

    let slotIdx;
    if (directIndexed) {
      slotIdx = i;
    } else {
      while (nextUnpurchasedIdx < offers.length && offers[nextUnpurchasedIdx]?.purchased === true) {
        nextUnpurchasedIdx++;
      }
      slotIdx = nextUnpurchasedIdx++;
    }
    const itemInfo = readItemMetaFromTile(api, itemPtr, tile);

    const target =
      offers[slotIdx] ||
      (offers[slotIdx] = {
        index: slotIdx,
        cost: 0,
        deferCost: 0,
        purchased: false,
        deferred: false,
        flags: 0,
      });
    target.tileAddr = tile;
    target.itemPtr = itemPtr;
    if (itemInfo && typeof itemInfo === 'object') {
      const artBase = extractArtBasename(itemInfo.artPath || itemInfo.resourcePath || '');
      if (artBase) target.artBasename = artBase;
      if (itemInfo.rarity !== undefined) target.rarity = itemInfo.rarity;
      if (itemInfo.stackSize !== undefined) target.stackSize = itemInfo.stackSize;
      if (itemInfo.baseName) target.baseName = itemInfo.baseName;
      if (itemInfo.path || itemInfo.metadata) target.metadata = itemInfo.path || itemInfo.metadata;
      if (Number.isFinite(itemInfo.width)) target.width = itemInfo.width;
      if (Number.isFinite(itemInfo.height)) target.height = itemInfo.height;

      const isUnique = Number(itemInfo.rarity || 0) >= 3;
      const uniqueNames = isUnique || artBase ? resolveRitualUniqueNames(itemInfo) : [];
      if (uniqueNames.length > 0) {
        target.uniqueCandidates = uniqueNames;
      }
      const artResolved = uniqueNames.length === 1 ? uniqueNames[0] : '';
      const resolvedName = isUnique
        ? itemInfo.uniqueName || artResolved || itemInfo.name || artBase || itemInfo.baseName || ''
        : itemInfo.baseName || itemInfo.name || artResolved || artBase || '';
      if (resolvedName) target.name = resolvedName;

      if (!target.width || !target.height) {
        const meta = lookupUniqueMeta(target.name || artResolved || '');
        if (meta) {
          target.width = target.width || meta.width || 1;
          target.height = target.height || meta.height || 1;
        }
      }
    }
  }
  return offers;
}

function findRitualWinPanel() {
  try {
    const root = getGameUi(poe2);
    if (!isUserPtr(root)) return 0;
    const queue = readUiKids(root);
    const seen = new Set(queue);
    let head = 0;
    let visited = 0;
    while (head < queue.length && visited < 240) {
      visited++;
      const el = queue[head++];
      if (!isUserPtr(el) || !isUiElementVisible(el)) continue;
      const nm = readControlName(poe2, el);
      if (nm && /Ritual.*(?:Favours?|Shop|Reward|Panel|Window)/i.test(nm)) {
        return el;
      }
      const kids = readUiKids(el);
      for (let i = 0; i < kids.length; i++) {
        if (!seen.has(kids[i])) {
          seen.add(kids[i]);
          queue.push(kids[i]);
        }
      }
    }
  } catch (_) {
    return 0;
  }
  return 0;
}

function readAltarsRemainingFromPanel(panel) {
  if (!isUserPtr(panel)) return null;
  try {
    const queue = [panel];
    const seen = new Set(queue);
    let head = 0;
    let visited = 0;
    while (head < queue.length && visited < 120) {
      visited++;
      const el = queue[head++];
      if (!isUserPtr(el) || !isUiElementVisible(el)) continue;
      const txt = readUiTextAtOffset(el, poe2);
      if (txt) {
        const m = txt.match(/rituals?\s+remaining\s*[:=]?\s*(\d+)/i);
        if (m) return Math.max(0, parseInt(m[1], 10) || 0);
      }
      const kids = readUiKids(el);
      for (let i = 0; i < kids.length; i++) {
        if (!seen.has(kids[i])) {
          seen.add(kids[i]);
          queue.push(kids[i]);
        }
      }
    }
  } catch (_) {
    return null;
  }
  return null;
}

function findButtonInPanel(panel, nameOrTextRx) {
  if (!isUserPtr(panel)) return 0;
  const byName = findControlByName(poe2, panel, nameOrTextRx, { visibleOnly: true, maxNodes: 160 });
  if (isUserPtr(byName)) return byName;

  const queue = [panel];
  const seen = new Set(queue);
  let head = 0;
  let visited = 0;
  while (head < queue.length && visited < 140) {
    visited++;
    const el = queue[head++];
    if (!isUserPtr(el) || !isUiElementVisible(el)) continue;
    const txt = readUiTextAtOffset(el, poe2);
    if (txt && nameOrTextRx.test(txt)) return el;
    const kids = readUiKids(el);
    for (let i = 0; i < kids.length; i++) {
      if (!seen.has(kids[i])) {
        seen.add(kids[i]);
        queue.push(kids[i]);
      }
    }
  }
  return 0;
}

function readRerollCostFromPanel(panel) {
  if (!isUserPtr(panel)) return 1000;
  try {
    const btn = findButtonInPanel(panel, /reroll|refresh/i);
    if (!isUserPtr(btn)) return 1000;
    const scanNodes = [btn, ...readUiKids(btn)];
    for (let i = 0; i < scanNodes.length && i < 16; i++) {
      const txt = readUiTextAtOffset(scanNodes[i], poe2);
      if (!txt) continue;
      const m = String(txt)
        .replace(/,/g, '')
        .match(/\b(\d{3,4})\b/);
      if (m) {
        const val = parseInt(m[1], 10);
        if (Number.isFinite(val) && val >= 250 && val <= 5000) return val;
      }
    }
  } catch (_) {}
  return 1000;
}

export function readRitualShopState() {
  try {
    if (POE2Cache.inLoadingTransition || (poe2 && !isInGameMemorySafe(poe2))) return null;
    if (typeof poe2?.readMemory !== 'function') return null;
    const panel = findRitualWinPanel();
    if (!isUserPtr(panel)) return null;

    const winPtr = r64(poe2, panel + OFFSETS.RITUAL.WinPanel);
    if (!isUserPtr(winPtr)) return null;
    const chainA = r64(poe2, winPtr + OFFSETS.RITUAL.BoardChainA);
    if (!isUserPtr(chainA)) return null;
    const chainB = r64(poe2, chainA + OFFSETS.RITUAL.BoardChainB);
    if (!isUserPtr(chainB)) return null;
    const dataBase = r64(poe2, chainB + OFFSETS.RITUAL.BoardTributePtr);
    if (!isUserPtr(dataBase)) return null;

    const rawTribute = ri32(poe2, dataBase + OFFSETS.RITUAL.TributePoolOff);
    if (rawTribute === null || rawTribute < 0 || rawTribute > 1000000) return null;
    const tribute = rawTribute;

    let offeredCostPct = 100;
    let deferCostPct = 100;
    try {
      const areaModMap = readAreaMapMods(poe2)?.map || null;
      const stats = typeof POE2Cache?.getStatMap === 'function' ? POE2Cache.getStatMap() : {};
      const readRitualMod = (statName, fallbackId) => {
        if (areaModMap && areaModMap.size > 0) {
          const sid =
            typeof POE2Cache?.resolveStatId === 'function' ? POE2Cache.resolveStatId(statName, fallbackId) : fallbackId;
          if (areaModMap.has(sid)) return Number(areaModMap.get(sid) || 0);
          if (sid !== fallbackId && areaModMap.has(fallbackId)) return Number(areaModMap.get(fallbackId) || 0);
        }
        if (typeof POE2Cache?.readStatValue === 'function') {
          return POE2Cache.readStatValue(statName, fallbackId, stats);
        }
        return Number(stats[fallbackId] || 0);
      };
      const offMod = readRitualMod(
        'map_ritual_offered_and_defer_rewards_tribute_cost_+%',
        POE2_STAT_IDS.RITUAL_OFFERED_COST_PCT
      );
      const defMod = readRitualMod('map_ritual_defer_reward_tribute_cost_+%', POE2_STAT_IDS.RITUAL_DEFER_COST_PCT);
      if (Number.isFinite(offMod)) offeredCostPct = Math.max(10, 100 + offMod);
      if (Number.isFinite(defMod)) deferCostPct = Math.max(10, 100 + defMod);
    } catch (_) {}

    const vecFirst = r64(poe2, dataBase + OFFSETS.RITUAL.CostVecOff);
    const vecLast = r64(poe2, dataBase + OFFSETS.RITUAL.CostVecOff + 8);
    const offers = [];
    const stride = OFFSETS.RITUAL.CostStride;
    if (
      isUserPtr(vecFirst) &&
      isUserPtr(vecLast) &&
      vecLast > vecFirst &&
      vecLast - vecFirst < 1200 &&
      (vecLast - vecFirst) % stride === 0
    ) {
      const count = Math.floor((vecLast - vecFirst) / stride);
      for (let i = 0; i < count; i++) {
        const rec = vecFirst + i * stride;
        const rawCost = Number(ri32(poe2, rec) ?? 0);
        const rawDefer = Number(ri32(poe2, rec + 4) ?? 0);
        const flags = Number(ru32(poe2, rec + 8) ?? 0);
        const purchased = (flags & 0x01) !== 0;
        const deferred = (flags & 0x02) !== 0;
        offers.push({
          index: i,
          cost: Math.max(0, Math.round((rawCost * offeredCostPct) / 100)),
          deferCost: Math.max(
            0,
            Math.round(((rawDefer > 0 ? rawDefer : Math.ceil(rawCost * 0.15)) * deferCostPct) / 100)
          ),
          purchased,
          deferred,
          flags,
        });
      }
    }

    const rewardGrid = findRitualRewardGrid(poe2, panel);
    if (isUserPtr(rewardGrid)) {
      enrichOffersFromRewardGrid(offers, rewardGrid, poe2);
    }
    const altarsRemaining = readAltarsRemainingFromPanel(panel);
    const rerollCost = readRerollCostFromPanel(panel);

    return {
      panel,
      rewardGrid,
      tribute,
      offeredCostPct,
      deferCostPct,
      offers,
      altarsRemaining,
      rerollCost,
      canReroll: tribute >= rerollCost,
    };
  } catch (_) {
    return null;
  }
}

const HIGH_VALUE_ITEM_EV_CHAOS = [
  [/mirror\s+of\s+kalandra/i, 40000],
  [/headhunter/i, 5500],
  [/astramentis|ingenuity|temporalis/i, 2500],
  [/audience\s+with\s+the\s+king/i, 450],
  [
    /omen\s+of\s+(?:light|homogenis|crystallis|whittling|sinistral|dextral|erasure|amelioration|greater\s+(?:annulment|exaltation)|corruption|abyssal\s+echoes)/i,
    220,
  ],
  [/omen\s+of\s+(?:resurgence|refreshment|catalysing|putrefaction)/i, 75],
  [/divine\s+orb/i, 100],
  [/perfect\s+jeweller/i, 120],
  [/greater\s+jeweller/i, 28],
  [/(?:distilled|liquid)\s+(?:isolation|suffering|despair)/i, 110],
  [/exalted\s+orb/i, 6],
  [/chaos\s+orb/i, 1],
  [/vaal\s+orb/i, 2],
  [/regal\s+orb|orb\s+of\s+alchemy/i, 0.8],
  [/splinter|breach|simulacrum|precursor\s+tablet/i, 8],
];

export function getRitualChaosPerDiv() {
  try {
    if (typeof POE2Cache?.getItemPriceChaos === 'function') {
      const liveDiv = Number(POE2Cache.getItemPriceChaos('Divine Orb'));
      if (Number.isFinite(liveDiv) && liveDiv > 1) return liveDiv;
    }
  } catch (_) {}
  return RITUAL_CHAOS_PER_DIV;
}

function estimateSingleCandidateEv(name, baseName, offer, stack) {
  try {
    if (typeof POE2Cache?.getItemPriceChaos === 'function') {
      const liveUnit = Number(POE2Cache.getItemPriceChaos({ name, baseName }));
      if (Number.isFinite(liveUnit) && liveUnit > 0) {
        return liveUnit * stack;
      }
    }
  } catch (_) {}

  const text = `${name || ''} ${baseName || ''} ${offer.artBasename || ''} ${offer.metadata || ''}`.trim();
  for (let i = 0; i < HIGH_VALUE_ITEM_EV_CHAOS.length; i++) {
    if (HIGH_VALUE_ITEM_EV_CHAOS[i][0].test(text)) return HIGH_VALUE_ITEM_EV_CHAOS[i][1] * stack;
  }
  return 0;
}

export function estimateRitualOfferEvChaos(offer) {
  if (!offer) return 0;
  const chaosPerDiv = getRitualChaosPerDiv();
  if (Number.isFinite(offer.evChaos)) return offer.evChaos;
  if (Number.isFinite(offer.evDiv)) return offer.evDiv * chaosPerDiv;

  const rawStack = Number(offer.stackSize ?? offer.count ?? 1);
  const stack = Math.max(1, Number.isFinite(rawStack) ? rawStack : 1);

  const resolvedUniqueNames =
    Array.isArray(offer.uniqueCandidates) && offer.uniqueCandidates.length > 0
      ? offer.uniqueCandidates
      : resolveRitualUniqueNames(offer);

  if (resolvedUniqueNames.length > 0) {
    let bestUniqueEv = 0;
    for (let i = 0; i < resolvedUniqueNames.length; i++) {
      const candEv = estimateSingleCandidateEv(resolvedUniqueNames[i], offer.baseName || '', offer, stack);
      if (candEv > bestUniqueEv) bestUniqueEv = candEv;
    }
    if (bestUniqueEv > 0) return bestUniqueEv;
  }

  const directEv = estimateSingleCandidateEv(offer.name || offer.artBasename || '', offer.baseName || '', offer, stack);
  if (directEv > 0) return directEv;

  if (isWaystoneT15Plus(offer)) {
    const tier = getWaystoneTier(offer);
    return (tier >= 16 ? 18 : 6) * stack;
  }
  if (isValuableByTaxonomy(offer)) {
    return 12 * stack;
  }
  if ((offer.rarity || 0) >= 3) return 15;
  if ((offer.rarity || 0) === 2) return 2;
  return 0.5;
}

export function evaluateRitualShop(shopState, opts = {}) {
  if (!shopState || !Array.isArray(shopState.offers)) {
    return { actions: [], remainingTribute: 0 };
  }

  const chaosPerDiv = getRitualChaosPerDiv();
  const jackpotDivMin = Number.isFinite(opts.jackpotDivMin) ? opts.jackpotDivMin : 1.0;
  const minEvPer1k = Number.isFinite(opts.minEvPer1k) ? opts.minEvPer1k : 1.0;
  const altarsRemaining = Number.isFinite(opts.altarsRemaining)
    ? Math.max(0, opts.altarsRemaining)
    : Number.isFinite(opts.altarsTotal) && Number.isFinite(opts.altarsDone)
      ? Math.max(0, opts.altarsTotal - opts.altarsDone)
      : Number.isFinite(shopState.altarsRemaining)
        ? Math.max(0, shopState.altarsRemaining)
        : Number.isFinite(shopState.altarsTotal) && Number.isFinite(shopState.altarsDone)
          ? Math.max(0, shopState.altarsTotal - shopState.altarsDone)
          : 0;
  const rerollCost = Number.isFinite(shopState.rerollCost) ? shopState.rerollCost : 1000;
  const minRerollFloor = Number.isFinite(opts.minRerollFloor) ? opts.minRerollFloor : 600;

  const rawTribute = Number(shopState.tribute ?? 0);
  let tribute = Math.max(0, Number.isFinite(rawTribute) ? rawTribute : 0);
  const actions = [];
  const handled = new Set();

  const scored = shopState.offers
    .map((offer, idx) => {
      const evChaos = estimateRitualOfferEvChaos(offer);
      const evDiv = evChaos / chaosPerDiv;
      const rawBuy = Number(offer.cost ?? offer.tributeCost ?? 0);
      const buyCost = Math.max(1, Number.isFinite(rawBuy) ? rawBuy : 1);
      const rawDefer = Number(offer.deferCost ?? Math.ceil(buyCost * 0.15));
      const deferCost = Math.max(1, Number.isFinite(rawDefer) && rawDefer > 0 ? rawDefer : Math.ceil(buyCost * 0.15));
      return {
        index: offer.index !== undefined ? offer.index : idx,
        offer,
        evChaos,
        evDiv,
        buyCost,
        deferCost,
        evPerCost: evChaos / buyCost,
      };
    })
    .filter((entry) => !entry.offer.purchased);

  const jackpots = scored.filter((e) => e.evDiv >= jackpotDivMin).sort((a, b) => b.evDiv - a.evDiv);

  let jackpotReserveTribute = 0;
  for (const jp of jackpots) {
    const buyOutright =
      altarsRemaining === 0 ? tribute >= jp.buyCost : tribute >= jp.buyCost && jp.buyCost <= tribute * 0.5;
    if (buyOutright) {
      actions.push({
        action: 'BUY',
        index: jp.index,
        cost: jp.buyCost,
        evChaos: jp.evChaos,
        evDiv: jp.evDiv,
        name: jp.offer.name || '',
        tileAddr: jp.offer.tileAddr || jp.offer.elementAddr || 0,
        width: jp.offer.width || 1,
        height: jp.offer.height || 1,
      });
      tribute -= jp.buyCost;
      handled.add(jp.index);
    } else if (!jp.offer.deferred && tribute >= jp.deferCost) {
      actions.push({
        action: 'DEFER',
        index: jp.index,
        cost: jp.deferCost,
        evChaos: jp.evChaos,
        evDiv: jp.evDiv,
        name: jp.offer.name || '',
        tileAddr: jp.offer.tileAddr || jp.offer.elementAddr || 0,
      });
      tribute -= jp.deferCost;
      handled.add(jp.index);
    } else if (!jp.offer.deferred) {
      jackpotReserveTribute += Math.min(jp.deferCost, jp.buyCost);
    }
  }

  if (altarsRemaining === 0) {
    const spendableTribute = Math.max(0, tribute - jackpotReserveTribute);
    let spentLoop2 = 0;
    const buyPool = scored
      .filter((e) => !handled.has(e.index) && e.evChaos > 0 && e.evPerCost * 1000 >= minEvPer1k)
      .sort((a, b) => b.evPerCost - a.evPerCost);

    for (const item of buyPool) {
      if (spendableTribute - spentLoop2 < item.buyCost || tribute < item.buyCost) continue;
      actions.push({
        action: 'BUY',
        index: item.index,
        cost: item.buyCost,
        evChaos: item.evChaos,
        evPer1k: Number((item.evPerCost * 1000).toFixed(2)),
        name: item.offer.name || '',
        tileAddr: item.offer.tileAddr || item.offer.elementAddr || 0,
        width: item.offer.width || 1,
        height: item.offer.height || 1,
      });
      tribute -= item.buyCost;
      spentLoop2 += item.buyCost;
      handled.add(item.index);
    }
  }

  const canReroll = shopState.canReroll !== false && altarsRemaining === 0;
  if (canReroll && tribute >= rerollCost + minRerollFloor) {
    actions.push({ action: 'REROLL', cost: rerollCost, expectedFloor: tribute - rerollCost });
    tribute -= rerollCost;
  }

  return { actions, remainingTribute: tribute };
}

const _deferredStore = createSafeStore({
  path: '../../data/ritual_deferred.json',
  debounceMs: 600,
  defaults: { items: [] },
});
let _deferredLoaded = false;
let _deferredItems = [];
let _ritOverlayShopCache = null;
let _ritOverlayScanAt = 0;
const _ritP0 = { x: 0, y: 0 };
const _ritP1 = { x: 0, y: 0 };
const RIT_BG_U32 = colorToU32(0.05, 0.05, 0.08, 0.92);
const RIT_BUY_U32 = colorToU32(PALETTE.emerald);
const RIT_DEFER_U32 = colorToU32(PALETTE.goldBright);
const RIT_JACKPOT_U32 = colorToU32(0.95, 0.42, 0.92, 1.0);
const RIT_DEF_TRACK_U32 = colorToU32(PALETTE.cyan);
const RIT_TEXT_U32 = colorToU32(PALETTE.textPrimary);

function ensureDeferredLoaded() {
  if (_deferredLoaded) return;
  _deferredLoaded = true;
  try {
    const loaded = _deferredStore.load();
    if (loaded && Array.isArray(loaded.items)) {
      _deferredItems = loaded.items.filter((x) => x && x.name).slice(0, 48);
    }
  } catch (_) {
    _deferredItems = [];
  }
}

export function getTrackedRitualDeferredItems() {
  ensureDeferredLoaded();
  return _deferredItems.map((it) => ({ ...it }));
}

export function clearRitualDeferredTracker() {
  _deferredLoaded = true;
  _deferredItems = [];
  try {
    _deferredStore.save({ items: [] });
  } catch (_) {}
}

export function syncRitualDeferredTracker(shopState, areaId = '', now = Date.now()) {
  ensureDeferredLoaded();
  if (!shopState || !Array.isArray(shopState.offers)) return _deferredItems.length;
  let dirty = false;
  for (let i = 0; i < shopState.offers.length; i++) {
    const off = shopState.offers[i];
    if (!off) continue;
    const nm = String(off.name || off.baseName || off.artBasename || '').trim();
    if (!nm) continue;
    const key = nm.toLowerCase();
    const existingIdx = _deferredItems.findIndex((x) => x.key === key);
    if (off.purchased) {
      if (existingIdx >= 0) {
        _deferredItems.splice(existingIdx, 1);
        dirty = true;
      }
      continue;
    }
    if (off.deferred) {
      const evChaos = Math.round(estimateRitualOfferEvChaos(off) * 10) / 10;
      const cost = Number(off.cost ?? off.tributeCost ?? 0) || 0;
      const deferCost = Number(off.deferCost ?? 0) || 0;
      if (existingIdx >= 0) {
        const cur = _deferredItems[existingIdx];
        if (areaId && cur.areaId !== areaId) cur.seenCount = (cur.seenCount || 1) + 1;
        cur.lastSeenAt = now;
        cur.cost = cost || cur.cost;
        cur.deferCost = deferCost || cur.deferCost;
        cur.evChaos = Math.max(evChaos, cur.evChaos || 0);
        if (areaId) cur.areaId = areaId;
        dirty = true;
      } else {
        _deferredItems.push({
          key,
          name: nm,
          evChaos,
          cost,
          deferCost,
          firstSeenAt: now,
          lastSeenAt: now,
          seenCount: 1,
          areaId: String(areaId || ''),
        });
        if (_deferredItems.length > 48) _deferredItems.shift();
        dirty = true;
      }
    }
  }
  if (dirty) {
    try {
      _deferredStore.save({ items: _deferredItems.slice(0, 48) });
    } catch (_) {}
  }
  return _deferredItems.length;
}

function drawRitualOfferTileOverlay(dl, api, off, idx, act, chaosPerDiv) {
  const addr = off.tileAddr || off.elementAddr || 0;
  if (!isUserPtr(addr)) return false;
  let rect;
  try {
    rect = api.getUiElementRectByAddress(addr);
  } catch (_) {
    rect = null;
  }
  if (!rect || rect.isVisible === false || !(rect.width > 12) || !(rect.height > 12)) return false;

  const evChaos = estimateRitualOfferEvChaos(off);
  const isJackpot = evChaos / chaosPerDiv >= 1.0;
  const isOmen = /\bomen\b|audience\s+with\s+the\s+king/i.test(`${off.name || ''} ${off.baseName || ''}`);
  if (!act && !isJackpot && !off.deferred && !isOmen) return false;

  let col = RIT_DEF_TRACK_U32;
  let tag = 'DEFERRED';
  if (act && act.action === 'BUY') {
    col = isJackpot ? RIT_JACKPOT_U32 : RIT_BUY_U32;
    tag = isJackpot ? 'BUY JACKPOT' : `BUY ${Math.round(evChaos)}c`;
  } else if (act && act.action === 'DEFER') {
    col = RIT_DEFER_U32;
    tag = isOmen ? 'DEFER OMEN!' : 'DEFER!';
  } else if (isJackpot || isOmen) {
    col = RIT_JACKPOT_U32;
    tag = isOmen ? `OMEN ${Math.round(evChaos)}c` : 'JACKPOT';
  }

  _ritP0.x = rect.x;
  _ritP0.y = rect.y;
  _ritP1.x = rect.x + rect.width;
  _ritP1.y = rect.y + rect.height;
  if (typeof dl.addRect === 'function') {
    dl.addRect(_ritP0, _ritP1, col, 3, 0, isJackpot || act ? 2.4 : 1.6);
  }
  const pillW = Math.min(Math.max(rect.width, 64), Math.max(54, tag.length * 6.4 + 10));
  _ritP0.x = rect.x + 1;
  _ritP0.y = rect.y + 1;
  _ritP1.x = rect.x + 1 + pillW;
  _ritP1.y = rect.y + 16;
  dl.addRectFilled(_ritP0, _ritP1, RIT_BG_U32, 3);
  _ritP0.x = rect.x + 4;
  _ritP0.y = rect.y + 2;
  dl.addText(rawDrawText(tag), _ritP0, col);
  return idx >= 0;
}

export function drawRitualShopOverlay(opts = null) {
  const api = opts?.api || POE2Cache.getRawPOE2?.() || poe2 || null;
  if (!api || typeof api.getUiElementRectByAddress !== 'function') return 0;
  if (!opts?.shopState && (POE2Cache.inLoadingTransition || !isInGameMemorySafe(api))) return 0;
  const dl =
    opts?.dl ||
    (typeof ImGui !== 'undefined' && typeof ImGui.getForegroundDrawList === 'function'
      ? ImGui.getForegroundDrawList()
      : null);
  if (!dl || typeof dl.addRectFilled !== 'function' || typeof dl.addText !== 'function') return 0;

  const now = Number.isFinite(opts?.now) ? opts.now : Date.now();
  let shop = opts?.shopState || null;
  if (!shop) {
    if (now >= _ritOverlayScanAt && now - _ritOverlayScanAt < 350) {
      shop = _ritOverlayShopCache;
    } else {
      _ritOverlayScanAt = now;
      shop = readRitualShopState();
      _ritOverlayShopCache = shop;
    }
  }
  if (!shop || !Array.isArray(shop.offers) || shop.offers.length === 0) return 0;

  const areaId = String(POE2Cache.getAreaInfo?.()?.areaId || '');
  syncRitualDeferredTracker(shop, areaId, now);

  const plan = evaluateRitualShop(shop);
  const actionByIdx = new Map();
  for (let i = 0; i < plan.actions.length; i++) {
    const act = plan.actions[i];
    if (act && act.index !== undefined && !actionByIdx.has(act.index)) {
      actionByIdx.set(act.index, act);
    }
  }

  const chaosPerDiv = getRitualChaosPerDiv();
  let painted = 0;
  for (let i = 0; i < shop.offers.length; i++) {
    const off = shop.offers[i];
    if (!off || off.purchased) continue;
    const idx = off.index !== undefined ? off.index : i;
    if (drawRitualOfferTileOverlay(dl, api, off, idx, actionByIdx.get(idx) || null, chaosPerDiv)) {
      painted++;
    }
  }

  if (isUserPtr(shop.panel)) {
    let pRect;
    try {
      pRect = api.getUiElementRectByAddress(shop.panel);
    } catch (_) {
      pRect = null;
    }
    if (pRect && pRect.isVisible !== false && pRect.width > 120) {
      const topAct = plan.actions[0];
      const actStr = topAct ? `${topAct.action}${topAct.name ? ` ${topAct.name}` : ''}` : 'Save Tribute';
      const hdr = `RITUAL EV | Tribute ${shop.tribute ?? 0} | Altars Left ${shop.altarsRemaining ?? 0} | Reroll ${shop.rerollCost ?? 1000} | Deferred ${_deferredItems.length} | Next: ${actStr}`;
      const bw = Math.max(pRect.width, hdr.length * 6.8 + 18);
      const bx = pRect.x;
      const by = Math.max(4, pRect.y - 26);
      _ritP0.x = bx;
      _ritP0.y = by;
      _ritP1.x = bx + bw;
      _ritP1.y = by + 22;
      dl.addRectFilled(_ritP0, _ritP1, RIT_BG_U32, 4);
      if (typeof dl.addRect === 'function') {
        dl.addRect(_ritP0, _ritP1, RIT_DEFER_U32, 4, 0, 1.4);
      }
      _ritP0.x = bx + 8;
      _ritP0.y = by + 4;
      dl.addText(rawDrawText(hdr), _ritP0, RIT_TEXT_U32);
    }
  }
  return painted;
}

function clickUiSafe(elAddr) {
  if (!isUserPtr(elAddr)) return false;
  if (!isUiElementPlacedForClick(poe2, elAddr)) return false;
  try {
    if (typeof poe2?.clickUiElementBg === 'function' && poe2.clickUiElementBg(elAddr)) return true;
    if (typeof poe2?.clickUiElement === 'function' && poe2.clickUiElement(elAddr)) return true;
  } catch (_) {
    return false;
  }
  return false;
}

function canBackpackFitOffer(act) {
  try {
    if (typeof hasCursorItem === 'function' && hasCursorItem()) return false;
    if (typeof canFit === 'function') {
      const w = Math.max(1, Math.min(2, Number(act.width || 1)));
      const h = Math.max(1, Math.min(4, Number(act.height || 1)));
      return Boolean(canFit(w, h, INV.MAIN));
    }
  } catch (_) {
    return false;
  }
  return true;
}

function buildRitualShopActionSig(shop, act) {
  const offers = Array.isArray(shop?.offers) ? shop.offers : [];
  let purchasedCount = 0;
  let deferredCount = 0;
  for (let i = 0; i < offers.length; i++) {
    if (offers[i]?.purchased) purchasedCount++;
    if (offers[i]?.deferred) deferredCount++;
  }
  return `${act.action}:${act.index ?? -1}:${shop?.tribute ?? 0}:${offers.length}:${purchasedCount}:${deferredCount}`;
}

function checkAndTrackShopNoOp(sig) {
  if (ritualLastShopActionSig === sig) {
    ritualNoOpShopClicks++;
    if (ritualNoOpShopClicks >= 2) {
      log(`[Ritual] shop action produced no tribute/offer delta after 2 clicks (${sig}) -> aborting loop`);
      S.ritualShopDone = true;
      return true;
    }
  } else {
    ritualLastShopActionSig = sig;
    ritualNoOpShopClicks = 0;
  }
  return false;
}

export function executeRitualShopStep(shop, plan, now = Date.now()) {
  if (POE2Cache.inLoadingTransition || (poe2 && !isInGameMemorySafe(poe2))) return false;
  if (!shop || !plan || !Array.isArray(plan.actions) || plan.actions.length === 0) return false;
  if (now - (S.ritualLastShopExecutedAt || 0) < RITUAL_SHOP_CLICK_COOLDOWN_MS) return false;

  try {
    if (typeof hasCursorItem === 'function' && hasCursorItem()) return false;
  } catch (_) {}

  for (let i = 0; i < plan.actions.length; i++) {
    const act = plan.actions[i];
    if (!act) continue;

    if (act.action === 'DEFER' && isUserPtr(act.tileAddr)) {
      const deferArmed = ritualDeferArmedAt > 0 && now - ritualDeferArmedAt <= 3000;
      if (!deferArmed) {
        const deferBtn = shop.deferBtnAddr || findButtonInPanel(shop.panel, /Defer/i);
        if (isUserPtr(deferBtn) && clickUiSafe(deferBtn)) {
          ritualDeferArmedAt = now;
          S.ritualLastShopExecutedAt = now;
          log(`[Ritual] Armed DEFER toggle for ${act.name || `#${act.index}`}`);
          return true;
        }
        continue;
      }
      const sig = buildRitualShopActionSig(shop, act);
      if (checkAndTrackShopNoOp(sig)) return false;
      if (clickUiSafe(act.tileAddr)) {
        ritualDeferArmedAt = 0;
        S.ritualLastShopExecutedAt = now;
        log(`[Ritual] Executed DEFER for ${act.name || `#${act.index}`} (cost=${act.cost})`);
        return true;
      }
      continue;
    }

    if (act.action === 'BUY' && isUserPtr(act.tileAddr)) {
      if (!canBackpackFitOffer(act)) {
        log(`[Ritual] Backpack full -> skipping BUY for ${act.name || `#${act.index}`}`);
        continue;
      }
      const deferStillArmed = ritualDeferArmedAt > 0 && now - ritualDeferArmedAt <= 3000;
      if (deferStillArmed) {
        const deferBtn = shop.deferBtnAddr || findButtonInPanel(shop.panel, /Defer/i);
        if (isUserPtr(deferBtn) && clickUiSafe(deferBtn)) {
          ritualDeferArmedAt = 0;
          S.ritualLastShopExecutedAt = now;
          log(`[Ritual] Disarmed stale DEFER toggle before BUY for ${act.name || `#${act.index}`}`);
          return true;
        }
        continue;
      }
      const sig = buildRitualShopActionSig(shop, act);
      if (checkAndTrackShopNoOp(sig)) return false;
      if (clickUiSafe(act.tileAddr)) {
        ritualDeferArmedAt = 0;
        S.ritualLastShopExecutedAt = now;
        log(`[Ritual] Executed BUY for ${act.name || `#${act.index}`} (cost=${act.cost})`);
        return true;
      }
      continue;
    }

    if (act.action === 'REROLL') {
      if ((S.ritualRerollsAttempted || 0) >= RITUAL_MAX_REROLLS_PER_MAP) {
        log(`[Ritual] Max rerolls (${RITUAL_MAX_REROLLS_PER_MAP}) reached for map -> skipping REROLL`);
        continue;
      }
      const rerollBtn = shop.rerollBtnAddr || findButtonInPanel(shop.panel, /Reroll|Refresh/i);
      if (!isUserPtr(rerollBtn)) continue;
      if (isUserPtr(shop.panel) && !isUiElementInteractiveIfMapped(rerollBtn, poe2)) {
        log('[Ritual] Reroll button not interactive (disabled/exhausted) -> skipping REROLL');
        continue;
      }
      const sig = buildRitualShopActionSig(shop, act);
      if (checkAndTrackShopNoOp(sig)) return false;
      if (clickUiSafe(rerollBtn)) {
        ritualDeferArmedAt = 0;
        S.ritualRerollsAttempted = (S.ritualRerollsAttempted || 0) + 1;
        S.ritualLastShopExecutedAt = now;
        log(`[Ritual] Executed REROLL #${S.ritualRerollsAttempted} (cost=${act.cost})`);
        return true;
      }
    }
  }
  return false;
}

export function findRitualWispDaemon(maxDistance = 120) {
  try {
    const ents = POE2Cache.getEntities({ nameContains: 'RitualWispDaemon', lightweight: true, maxDistance }) || [];
    for (let i = 0; i < ents.length; i++) {
      const e = ents[i];
      if (e && Number.isFinite(e.gridX) && Number.isFinite(e.gridY)) return e;
    }
  } catch (_) {
    return null;
  }
  return null;
}

export function clampRitualPosition(gx, gy, now = Date.now()) {
  if (
    !Number.isFinite(gx) ||
    !Number.isFinite(gy) ||
    !S.ritualActive ||
    !Number.isFinite(S.ritualAnchorX) ||
    !Number.isFinite(S.ritualAnchorY)
  ) {
    return { x: gx, y: gy, clamped: false };
  }
  const curFrame = typeof POE2Cache?.getFrameNumber === 'function' ? Number(POE2Cache.getFrameNumber() || 0) : -1;
  const sameFrame = curFrame > 0 && curFrame === _cachedRitualWispFrame;
  const freshCache =
    _cachedRitualWispAt > 0 && now >= _cachedRitualWispAt && now - _cachedRitualWispAt < RITUAL_WISP_CACHE_MS;
  let wisp;
  if (sameFrame || freshCache) {
    wisp = _cachedRitualWisp;
  } else {
    wisp = findRitualWispDaemon(RITUAL_ARENA_R + 30);
    _cachedRitualWisp = wisp;
    _cachedRitualWispAt = now;
    _cachedRitualWispFrame = curFrame;
  }
  const cx = wisp ? wisp.gridX : S.ritualAnchorX;
  const cy = wisp ? wisp.gridY : S.ritualAnchorY;
  const maxR = wisp ? RITUAL_WISP_LEASH_R : RITUAL_ARENA_R;

  const dx = gx - cx;
  const dy = gy - cy;
  const d = Math.hypot(dx, dy);
  if (d <= maxR || d < 1e-4) return { x: gx, y: gy, clamped: false };

  const scale = (maxR - 4) / d;
  return {
    x: Math.round(cx + dx * scale),
    y: Math.round(cy + dy * scale),
    clamped: true,
  };
}

function interactAltar(altar, deps) {
  if (!isRitualWorldSafe()) return false;
  if (!altar || !isValidServerEntityId(altar.id)) return false;
  if (!Number.isFinite(altar.gridX) || !Number.isFinite(altar.gridY)) return false;
  if (hasCursorItem()) return false;
  const lp = POE2Cache.getLocalPlayer();
  if (lp && (!isRitualPlayerAliveFinite(lp) || isRitualPlayerHardCC(lp))) return false;
  if (deps && typeof deps.interactWithEntity === 'function') {
    return deps.interactWithEntity(altar);
  }
  const pkt = buildInteractPacket(altar.id, Math.round(altar.gridX), Math.round(altar.gridY));
  return pkt ? sendPacketSafe(poe2, pkt) : false;
}

function getAllIncompleteAltars(maxDistance = 320) {
  const out = [];
  try {
    const ents =
      POE2Cache.getEntities({
        nameContains: 'Ritual',
        lightweight: true,
        includeTileEntities: true,
        maxDistance,
      }) || [];
    for (let i = 0; i < ents.length; i++) {
      const e = ents[i];
      if (!e || !isValidServerEntityId(e.id) || e.isLocalPlayer) continue;
      const nm = String(e.baseEntityPath || e.path || e.name || '');
      if (!/RitualRune|RitualAltar/i.test(nm)) continue;
      if (!Number.isFinite(e.gridX) || !Number.isFinite(e.gridY)) continue;
      if (isRitualAltarCompleted(e)) continue;
      out.push(e);
    }
  } catch (_) {
    return [];
  }
  return out;
}

function findNextRitualAltar(player) {
  const list = getAllIncompleteAltars(240);
  let best = null;
  let bestD = Infinity;
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    const d = Math.hypot(e.gridX - player.gridX, e.gridY - player.gridY);
    if (d < bestD) {
      bestD = d;
      best = e;
    }
  }
  return best;
}

function resolveAltarsRemaining(shop, _player) {
  if (shop && Number.isFinite(shop.altarsRemaining)) {
    return Math.max(0, shop.altarsRemaining);
  }
  const incomplete = getAllIncompleteAltars(400);
  if (incomplete.length > 0) return incomplete.length;
  if (S._mapObjDone && S._mapObjDone.Ritual === 1) return 0;
  if (S.contentQueue instanceof Map) {
    let activeQueued = 0;
    for (const item of S.contentQueue.values()) {
      if (item && item.type === 'ritual' && item.state !== 'done') activeQueued++;
    }
    if (activeQueued > S.ritualDoneIds.size) {
      return activeQueued - S.ritualDoneIds.size;
    }
  }
  if (S._mapObjDone && S._mapObjDone.Ritual === 0) return 1;
  return 0;
}

function tryOpenRitualFavoursPanel(now) {
  if (POE2Cache.inLoadingTransition || (poe2 && !isInGameMemorySafe(poe2))) return false;
  if (ritualPanelOpenTries >= RITUAL_PANEL_OPEN_MAX_TRIES) return false;
  if (now - ritualPanelOpenAt < 1200) return false;
  ritualPanelOpenAt = now;
  ritualPanelOpenTries++;
  const root = getGameUi(poe2);
  if (!isUserPtr(root)) return false;
  const btn = findControlByName(poe2, root, /Ritual.*(?:Favours?|Button|Toggle|Hud)|OpenRitual/i, {
    visibleOnly: true,
    maxNodes: 240,
  });
  if (!isUserPtr(btn)) return false;
  if (clickUiSafe(btn)) {
    log(`[Ritual] Opening Ritual Favours panel (try ${ritualPanelOpenTries}/${RITUAL_PANEL_OPEN_MAX_TRIES})`);
    return true;
  }
  return false;
}

function closeRitualShopPanel(shopPanel = 0) {
  if (!isRitualWorldSafe()) return false;
  try {
    if (isUserPtr(shopPanel)) {
      const closeBtn = findControlByName(poe2, shopPanel, /Close|Exit|Cancel|Dismiss/i, {
        visibleOnly: true,
        maxNodes: 160,
      });
      if (isUserPtr(closeBtn) && clickUiSafe(closeBtn)) return true;
    }
    const pkt = buildCloseUiPacket(RITUAL_REWARDS_UI_KIND);
    if (pkt && sendPacketSafe(poe2, pkt)) return true;
  } catch (_) {}
  return false;
}

function evaluateAndStepShop(shop, player, now) {
  S.ritualLastTribute = shop.tribute;
  ritualShopOpenPending = false;
  const altarsRemaining = resolveAltarsRemaining(shop, player);
  const plan = evaluateRitualShop(shop, { altarsRemaining });
  S.ritualLastActions = plan.actions;

  if (plan.actions.length === 0) {
    if (altarsRemaining === 0) {
      S.ritualShopDone = true;
      closeRitualShopPanel(shop.panel || 0);
    }
    return false;
  }
  const acted = executeRitualShopStep(shop, plan, now);
  if (!acted && altarsRemaining === 0) {
    const paceThrottled = now - (S.ritualLastShopExecutedAt || 0) < RITUAL_SHOP_CLICK_COOLDOWN_MS;
    const deferArmed = ritualDeferArmedAt > 0 && now - ritualDeferArmedAt <= 3000;
    let cursorHeld;
    try {
      cursorHeld = typeof hasCursorItem === 'function' && Boolean(hasCursorItem());
    } catch (_) {
      cursorHeld = false;
    }
    if (!paceThrottled && !deferArmed && !cursorHeld && isRitualWorldSafe()) {
      S.ritualShopDone = true;
      closeRitualShopPanel(shop.panel || 0);
    }
  }
  return acted;
}

const RITUAL_INVULN_BUFF_RX =
  /invulnerab|cannot_be_damaged|abyss_lightless_well_immune|immune_to_damage|essence_trapped/i;

export function isLiveRitualHostile(m) {
  if (!m || m.isLocalPlayer || (m.id !== undefined && !isValidServerEntityId(m.id))) return false;
  if (
    !m.isHostile ||
    m.entityType === 'MonsterFriendly' ||
    m.entitySubtype === 'MonsterFriendly' ||
    m.reaction === 1 ||
    m.isFriendly === true ||
    m.isAllied === true ||
    m.isMine === true
  ) {
    return false;
  }
  if (m.isAlive === false || m.isDead === true) return false;
  if (m.healthMax > 0 && (m.healthCurrent ?? 1) <= 0) return false;
  if (m.isTargetable === false || m.isHiddenMonster === true) return false;
  if (m.cannotBeDamaged === true || m.cannotBeDamagedByNonPlayer === true) return false;
  if (
    isEncounterDaemonEntity(m) ||
    isPassiveBoneWallEntity(m) ||
    isFriendlyMonsterNpcEntity(m) ||
    isMonsterEmergingEntity(m)
  ) {
    return false;
  }
  if (Array.isArray(m.buffs)) {
    for (let i = 0; i < m.buffs.length; i++) {
      const b = m.buffs[i];
      const nm = typeof b === 'string' ? b : String(b?.name || b?.id || '');
      if (nm && RITUAL_INVULN_BUFF_RX.test(nm)) return false;
    }
  }
  return true;
}

export function syncActiveRitualRing(player, now) {
  if (!S.ritualActive || !player) return { active: false };

  let altar;
  if (
    _ritualRingAltarId === S.ritualAltarId &&
    _ritualRingAltarAt > 0 &&
    now > _ritualRingAltarAt &&
    now - _ritualRingAltarAt < 250
  ) {
    altar = _ritualRingAltar;
  } else {
    try {
      const ents =
        POE2Cache.getEntities({
          nameContains: 'Ritual',
          lightweight: true,
          includeTileEntities: true,
          maxDistance: RITUAL_ARENA_R + 40,
        }) || [];
      altar = ents.find((e) => e && e.id === S.ritualAltarId) || null;
    } catch (_) {
      altar = null;
    }
    _ritualRingAltar = altar;
    _ritualRingAltarId = S.ritualAltarId || 0;
    _ritualRingAltarAt = now;
  }

  const completed = altar ? isRitualAltarCompleted(altar) : false;
  const activeWisp = findRitualWispDaemon(RITUAL_ARENA_R + 20);
  _cachedRitualWisp = activeWisp;
  _cachedRitualWispAt = now;
  _cachedRitualWispFrame =
    typeof POE2Cache?.getFrameNumber === 'function' ? Number(POE2Cache.getFrameNumber() || 0) : -1;
  let hostilesInside = 0;
  let nearestRingMob = null;
  let nearestRingMobD = Infinity;

  try {
    const monsters =
      typeof POE2Cache.getHostileMonsters === 'function'
        ? POE2Cache.getHostileMonsters(RITUAL_ARENA_R + 25) || []
        : POE2Cache.getEntities({
            type: 'Monster',
            aliveOnly: true,
            lightweight: true,
            maxDistance: RITUAL_ARENA_R + 25,
          }) || [];
    for (let i = 0; i < monsters.length; i++) {
      const m = monsters[i];
      if (!isLiveRitualHostile(m)) continue;
      if (!Number.isFinite(m.gridX) || !Number.isFinite(m.gridY)) continue;
      if (Math.hypot(m.gridX - S.ritualAnchorX, m.gridY - S.ritualAnchorY) <= RITUAL_ARENA_R) {
        hostilesInside++;
        const dp = Math.hypot(m.gridX - player.gridX, m.gridY - player.gridY);
        if (dp < nearestRingMobD) {
          nearestRingMobD = dp;
          nearestRingMob = m;
        }
      }
    }
  } catch (_) {
    hostilesInside = 0;
  }

  if (hostilesInside > 0 || activeWisp || (altar && isRitualAltarActive(altar))) {
    ritualLastClearAt = now;
  }

  const clearWaitMs = altar ? RITUAL_CLEAR_WAIT_MS : RITUAL_WAVE_GAP_WAIT_MS;
  const ringFinished =
    completed ||
    now - ritualActiveAt > RITUAL_MAX_ACTIVE_MS ||
    (ritualLastClearAt > 0 && now - ritualLastClearAt > clearWaitMs && hostilesInside === 0 && !activeWisp);

  if (ringFinished) {
    if (S.ritualAltarId) S.ritualDoneIds.add(S.ritualAltarId);
    S.ritualActive = false;
    S.ritualAltarId = 0;
    S.ritualAnchorX = NaN;
    S.ritualAnchorY = NaN;
    S.ritualShopDone = false;
    ritualApproachId = 0;
    ritualPendingAltarId = 0;
    ritualInteractTries = 0;
    ritualInteractTargetId = 0;
    ritualPanelOpenTries = 0;
    _ritualCachedTarget = null;
    _ritualCachedTargetAt = 0;
    _cachedRitualWisp = null;
    _cachedRitualWispAt = 0;
    _cachedRitualWispFrame = -1;
    _ritualRingAltar = null;
    _ritualRingAltarId = 0;
    _ritualRingAltarAt = 0;
    _ritualHoldingShop = false;
    MI.release('ritual');

    try {
      SessionLedger.recordMechanic('Ritual', now);
    } catch (_) {}

    const shop = readRitualShopState();
    if (shop) {
      evaluateAndStepShop(shop, player, now);
    } else if (resolveAltarsRemaining(null, player) === 0) {
      ritualShopOpenPending = true;
      tryOpenRitualFavoursPanel(now);
    }
    log('[Ritual] encounter completed -> resuming map');
    return { active: false };
  }

  const anchor = activeWisp
    ? { x: activeWisp.gridX, y: activeWisp.gridY, r: RITUAL_WISP_LEASH_R }
    : { x: S.ritualAnchorX, y: S.ritualAnchorY, r: RITUAL_ARENA_R - 14 };
  const distFromAnchor = Math.hypot(player.gridX - anchor.x, player.gridY - anchor.y);

  return {
    active: true,
    activeWisp,
    hostilesInside,
    nearestRingMob,
    nearestRingMobD,
    anchor,
    distFromAnchor,
  };
}

function handleActiveRitualRing(player, now, preSyncedRing = null) {
  const ring = preSyncedRing || syncActiveRitualRing(player, now);
  if (!ring || !ring.active) return false;

  const { activeWisp, hostilesInside, nearestRingMob, nearestRingMobD, anchor, distFromAnchor } = ring;

  if (now >= (S.dodgeMoveSuppressUntil || 0)) {
    if (distFromAnchor > anchor.r) {
      if (now - ritualWalkAt > RITUAL_WALK_MS) {
        ritualWalkAt = now;
        MI.walkStep(MOV.ritual, anchor.x, anchor.y, activeWisp ? 'Ritual Wisp' : 'Ritual Ring', '');
      } else {
        MI.step(MOV.ritual);
      }
    } else if (!activeWisp && nearestRingMob && nearestRingMobD > 36) {
      const clamped = clampRitualPosition(nearestRingMob.gridX, nearestRingMob.gridY);
      if (now - ritualWalkAt > RITUAL_WALK_MS) {
        ritualWalkAt = now;
        MI.walkStep(MOV.ritual, clamped.x, clamped.y, 'Ritual Mob', '');
      } else {
        MI.step(MOV.ritual);
      }
    } else {
      MI.hold(MOV.ritual);
    }
  }

  S.statusMessage = `Ritual: fighting (${hostilesInside} mobs inside ring)`;
  return true;
}

function attachActiveAltar(target, now, label) {
  S.ritualAltarId = target.id;
  _ritualRingAltar = target;
  _ritualRingAltarId = target.id;
  _ritualRingAltarAt = 0;
  S.ritualAnchorX = Math.round(target.gridX);
  S.ritualAnchorY = Math.round(target.gridY);
  S.ritualActive = true;
  ritualActiveAt = now;
  ritualLastClearAt = now;
  ritualPendingAltarId = 0;
  ritualInteractTries = 0;
  _ritualCachedTarget = null;
  _ritualCachedTargetAt = 0;
  log(`[Ritual] ${label} id=${target.id} @(${S.ritualAnchorX},${S.ritualAnchorY})`);
}

function hasHostilesNearPlayer(maxDist) {
  try {
    const mobs =
      typeof POE2Cache.getHostileMonsters === 'function'
        ? POE2Cache.getHostileMonsters(maxDist) || []
        : POE2Cache.getEntities({ type: 'Monster', aliveOnly: true, lightweight: true, maxDistance: maxDist }) || [];
    for (let i = 0; i < mobs.length; i++) {
      if (isLiveRitualHostile(mobs[i])) return true;
    }
  } catch (_) {
    return false;
  }
  return false;
}

function handleAltarApproachAndActivate(target, player, now, deps) {
  if (ritualInteractTargetId !== target.id) {
    ritualInteractTargetId = target.id;
    ritualInteractTries = 0;
    ritualPendingAltarId = 0;
    ritualApproachStartAt = now;
    ritualApproachBestD = Infinity;
    ritualApproachBestAt = now;
  }
  ritualApproachId = target.id;

  if (isRitualAltarActive(target)) {
    attachActiveAltar(target, now, 'attached to active altar');
    return true;
  }

  if (ritualPendingAltarId === target.id && now - ritualPendingAt < RITUAL_VERIFY_WINDOW_MS) {
    if (isRitualAltarActive(target) || target.isTargetable === false || hasHostilesNearPlayer(26)) {
      attachActiveAltar(target, now, 'verified altar start');
      return true;
    }
    MI.hold(MOV.ritual);
    S.statusMessage = 'Ritual: awaiting altar activation...';
    return true;
  }

  const d = Math.hypot(target.gridX - player.gridX, target.gridY - player.gridY);
  const dodgeRecent = S.dodgeMoveSuppressUntil > 0 && now - S.dodgeMoveSuppressUntil <= 1200;
  if (d < ritualApproachBestD - 4 || (dodgeRecent && d > ritualApproachBestD + 6)) {
    ritualApproachBestD = d;
    ritualApproachBestAt = now;
  }

  if (d > RITUAL_INTERACT_D) {
    ritualCloseWaitStartAt = 0;
    const approachStalled = ritualApproachBestAt > 0 && now - ritualApproachBestAt > RITUAL_APPROACH_STALL_MS;
    const approachCapped = ritualApproachStartAt > 0 && now - ritualApproachStartAt > RITUAL_APPROACH_HARD_CAP_MS;
    if (approachStalled || approachCapped) {
      S.ritualBlacklist.set(target.id, now + 180000);
      ritualApproachId = 0;
      ritualInteractTargetId = 0;
      ritualPendingAltarId = 0;
      MI.release('ritual');
      log(`[Ritual] unreachable altar id=${target.id} (${Math.round(d)}u) -> blacklisted 3m`);
      return false;
    }
    if (now >= (S.dodgeMoveSuppressUntil || 0)) {
      if (now - ritualWalkAt > RITUAL_WALK_MS) {
        ritualWalkAt = now;
        MI.walkStep(MOV.ritual, target.gridX, target.gridY, 'Ritual Altar', '');
      } else {
        MI.step(MOV.ritual);
      }
    }
    S.statusMessage = `Ritual: walking to altar (${Math.round(d)}u)`;
    return true;
  }

  if (hasHostilesNearPlayer(38)) {
    if (!ritualCloseWaitStartAt) ritualCloseWaitStartAt = now;
    if (now - ritualCloseWaitStartAt > RITUAL_CLOSE_HOSTILE_CAP_MS) {
      S.ritualBlacklist.set(target.id, now + 180000);
      ritualApproachId = 0;
      ritualInteractTargetId = 0;
      ritualPendingAltarId = 0;
      ritualCloseWaitStartAt = 0;
      MI.release('ritual');
      log(`[Ritual] pre-activation hostile clear timed out at altar id=${target.id} -> blacklisted 3m`);
      return false;
    }
    MI.hold(MOV.ritual);
    S.statusMessage = 'Ritual: clearing mobs at altar...';
    return true;
  }
  ritualCloseWaitStartAt = 0;

  if (now - ritualInteractAt > 2000) {
    if (ritualInteractTries >= 4) {
      S.ritualBlacklist.set(target.id, now + 180000);
      ritualInteractTries = 0;
      ritualInteractTargetId = 0;
      ritualApproachId = 0;
      ritualPendingAltarId = 0;
      MI.release('ritual');
      log(`[Ritual] altar id=${target.id} failed to activate after 4 tries -> blacklisted 3m`);
      return false;
    }
    if (interactAltar(target, deps)) {
      ritualInteractAt = now;
      ritualInteractTries++;
      ritualPendingAltarId = target.id;
      ritualPendingAt = now;
      log(`[Ritual] activating altar id=${target.id} (try ${ritualInteractTries}/4)`);
    }
  }
  MI.hold(MOV.ritual);
  S.statusMessage = 'Ritual: activating altar...';
  return true;
}

export function isRitualShopTransactionActive(now = Date.now()) {
  if (ritualDeferArmedAt > 0 && now >= ritualDeferArmedAt && now - ritualDeferArmedAt <= 3000) return true;
  if (S.ritualShopDone) return false;
  if (ritualPanelOpenAt > 0 && now >= ritualPanelOpenAt && now - ritualPanelOpenAt <= 2500) return true;
  const lastExec = S.ritualLastShopExecutedAt || 0;
  if (lastExec > 0 && now >= lastExec && now - lastExec <= 1800) return true;
  return false;
}

export function ritualTick(player, now, deps) {
  if (!isRitualWorldSafe()) {
    if (poe2 && !isInGameMemorySafe(poe2)) {
      MI.release('ritual');
    }
    return false;
  }
  const playerInvalid = !isRitualPlayerAliveFinite(player);
  const disabled = !S.settings.ritualEnabled || S.settings.clearRitual === false;
  if (disabled || playerInvalid) {
    if (disabled) S.ritualActive = false;
    ritualApproachId = 0;
    ritualPendingAltarId = 0;
    ritualShopOpenPending = false;
    _ritualHoldingShop = false;
    MI.release('ritual');
    return false;
  }

  if (S.ritualActive) {
    return handleActiveRitualRing(player, now, deps?._preSyncedRitualRing || null);
  }

  if (ritualShopOpenPending && !S.ritualShopDone && !ritualApproachId) {
    const openNow = readRitualShopState();
    if (openNow) {
      ritualShopOpenPending = false;
      if (evaluateAndStepShop(openNow, player, now)) {
        _ritualHoldingShop = true;
        MI.hold(MOV.ritual);
        return true;
      }
    } else if (ritualPanelOpenTries < RITUAL_PANEL_OPEN_MAX_TRIES) {
      tryOpenRitualFavoursPanel(now);
      _ritualHoldingShop = true;
      MI.hold(MOV.ritual);
      S.statusMessage = 'Ritual: opening Favours shop...';
      return true;
    } else {
      ritualShopOpenPending = false;
    }
  }

  let areaConfirmedNoRitual = false;
  if (S.ritualDoneIds.size === 0 && !(S.ritualLastTribute > 0) && S._mapObjDone?.Ritual === undefined) {
    if (S.contentQueue instanceof Map && S.contentQueue.size > 0) {
      let hasQueuedRitual = false;
      for (const item of S.contentQueue.values()) {
        if (item && item.type === 'ritual') {
          hasQueuedRitual = true;
          break;
        }
      }
      if (!hasQueuedRitual) areaConfirmedNoRitual = true;
    }
  }
  if (
    !areaConfirmedNoRitual &&
    !ritualApproachId &&
    !S.ritualShopDone &&
    now - ritualShopScanAt >= RITUAL_SHOP_SCAN_MS
  ) {
    ritualShopScanAt = now;
    const openShop = readRitualShopState();
    if (openShop) {
      latchNearestFinishedRitualAltar(player, 55);
      if (evaluateAndStepShop(openShop, player, now)) {
        _ritualHoldingShop = true;
        MI.hold(MOV.ritual);
        return true;
      }
    }
  }
  if (!ritualApproachId && isRitualShopTransactionActive(now)) {
    _ritualHoldingShop = true;
    MI.hold(MOV.ritual);
    S.statusMessage = 'Ritual: completing Tribute shop transaction...';
    return true;
  }
  if (_ritualHoldingShop) {
    _ritualHoldingShop = false;
    MI.release('ritual');
  }

  if (!ritualApproachId && !ritualPendingAltarId && now - ritualScanAt < 800) return false;
  let target;
  if (
    !ritualPendingAltarId &&
    ritualApproachId &&
    _ritualCachedTarget &&
    _ritualCachedTarget.id === ritualApproachId &&
    _ritualCachedTargetAt > 0 &&
    now >= _ritualCachedTargetAt &&
    now - _ritualCachedTargetAt < RITUAL_APPROACH_RESCAN_MS
  ) {
    target = _ritualCachedTarget;
  } else {
    ritualScanAt = now;
    target = findNextRitualAltar(player);
    _ritualCachedTarget = target;
    _ritualCachedTargetAt = target ? now : 0;
  }
  if (!target) {
    ritualApproachId = 0;
    ritualPendingAltarId = 0;
    _ritualCachedTarget = null;
    _ritualCachedTargetAt = 0;
    MI.release('ritual');
    return false;
  }

  return handleAltarApproachAndActivate(target, player, now, deps);
}

export default {
  RITUAL_ARENA_R,
  RITUAL_WISP_LEASH_R,
  RITUAL_INTERACT_D,
  RITUAL_CHAOS_PER_DIV,
  getRitualChaosPerDiv,
  extractArtBasename,
  findRitualRewardGrid,
  enrichOffersFromRewardGrid,
  isRitualAltarCompleted,
  isRitualAltarActive,
  readRitualShopState,
  estimateRitualOfferEvChaos,
  evaluateRitualShop,
  executeRitualShopStep,
  findRitualWispDaemon,
  clampRitualPosition,
  syncActiveRitualRing,
  ritualTick,
};
