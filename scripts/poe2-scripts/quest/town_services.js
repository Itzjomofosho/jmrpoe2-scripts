import {
  UI_PANEL_KIND,
  isValidServerEntityId,
  buildChooseNpcTalkPacket,
  buildCloseNpcTalkPacket,
  buildCtrlPickRewardPacket,
  buildOpenPortalPacket,
  buildSalvageItemPacket,
  buildCloseUiPacket,
  buildTradeOfferItemPacket,
  buildTradeAcceptPacket,
  buildTradeAnswerPacket,
  buildUseItemOnItemPacket,
  sendPacketSafe as rawSendPacketSafe,
} from '../core/packets.js';
import { readItemQuality, readItemSockets } from '../core/offsets.js';
import { isItemInLockedCell, getSharedStashMoveDelayMs } from '../core/inventory_locks.js';
import { isStashDumpKeep, isValuableByTaxonomy } from '../generated/item_taxonomy.js';
import { isNonMapArea } from '../generated/world_areas_db.js';
import { stopMovement } from '../movement.js';
import {
  INV,
  readInventory,
  readInventoryCached,
  freeSlots,
  hasCursorItem,
  recoverCursorToBackpack,
  getStashTabs,
  requestStashTab as rawRequestStashTab,
  moveByHandle as rawMoveByHandle,
  isSafeDepositTab,
} from '../inventory.js';
import { POE2Cache } from '../poe2_cache.js';
import { isStopAfterRunRequested } from '../core/session/activity_runs.js';
import { registerDeadlineShift, shiftTime } from '../core/session/clock.js';
import { autoAllocateNextPlannedPassive } from '../passive_tree_planner.js';
import { matchQuestItemCatalog } from './catalog.js';
import { Q, QUEST_STATE, setQuestState, qLog, registerQuestResetHook, logQuestDecision } from './state.js';
import {
  REACH,
  gridDist,
  collectVisibleUiControls,
  sendQuestInteract as rawSendQuestInteract,
  isQuestTargetInteractable,
  needsTownHealWell,
  findTownHealingWell,
  scanNpcDialogueUi,
  clickPlacedUiControl as rawClickPlacedUiControl,
} from './interactions.js';

const LOCK_SOURCE = 'quest_automator';
const TOWN_MAINT_TIMEOUT_MS = 45000;
const MAX_TOWN_MAINT_OPS = 80;
const FULL_BAG_TRIP_COOLDOWN_MS = 20000;
const SALVAGE_PACE_MS = 320;
const SALE_OFFER_PACE_MS = 220;
const MAX_OPEN_TRIES = 5;
const MAX_FULL_TAB_RETRIES = 2;
const MAX_TAB_LOAD_RETRIES = 4;
const MAX_SALE_BATCH = 24;

const IDENTIFY_NPC_RX = /HoodedMentor|HoodedOne|The Hooded One|Doryani/i;
const IDENTIFY_NPC_EXCLUDE_RX = /OldForestInTree|HoodedMentorInjured|Controller|Boss|Enemy/i;
const SALVAGE_BENCH_RX = /CraftingBenchEzomyte|SalvageBench|Salvage Bench|\bCraftingBench\b/i;
const SALVAGE_BENCH_EXCLUDE_RX = /ThreeToOne|VaalHammer|Reforg|DisableRendering|EnableRendering/i;
const DISENCHANT_NPC_RX = /\bUna(?:$|[^a-z])|UnaHooded|UnaAfter|Zarka|MarakethMystic|\bServi|\bRog|\bAnge/i;
const VENDOR_NPC_RX = /\bRenly|Shambrin|MarakethTrader|\bOswald|\bDannig|\bAnge/i;
const STASH_ENTITY_RX = /MiscellaneousObjects\/Stash(?:$|[^a-z])|\/Stash(?:$|[^a-z])|\bStash\b/i;
const STASH_EXCLUDE_RX = /GuildStash|Abandoned|Campsite|Monster|Chest/i;
const TOWN_PORTAL_RX = /TownPortal|MultiplexPortal|ReturnPortal/i;
const TOWN_PORTAL_EXCLUDE_RX = /TimePortal|Gateway|MapPortal|BossPortal|Breach|Ritual/i;

const QUEST_ITEM_PATH_RX = /\/QuestItems\/|QuestItem/i;
const WISDOM_SCROLL_RX = /CurrencyIdentification|Scroll of Wisdom/i;
const ALWAYS_STASH_RX =
  /\/Currency\/|\/Gems\/|SkillGem|SupportGem|SpiritGem|Uncut|\/Runes\/|SoulCore|\/Omens\/|\/MapKeys\/|Waystone|PrecursorTablet|Tablet|\/Fragments\/|\/Jewels\/|Essence|Catalyst|Distilled|Emotion|Inscribed|Ultimatum|Barya|Djinn/i;
const UNCUT_GEM_RX = /Uncut/i;
const FLASK_OR_CHARM_RX = /\/Flasks\/|\/Charms\/|Life Flask|Mana Flask|\bCharm\b/i;
const NON_SALVAGE_CLASS_RX =
  /SkillGem|SupportGem|SpiritGem|Currency|Quest|Ring|Amulet|Belt|Jewel|Waystone|Tablet|Fragment|Rune|Omen/i;
const EQUIPPABLE_GEAR_RX =
  /\/Weapons\/|\/Armours\/|\/Rings\/|\/Amulets\/|\/Belts\/|\/Quivers\/|\/Shields\/|\/Focus\/|Mace|Sword|Axe|Bow|Crossbow|Staff|Wand|Sceptre|Spear|Flail|Dagger|Claw|Quarterstaff|Helmet|Body Armour|Gloves|Boots|Shield|Buckler|Focus|Quiver|Ring|Amulet|Belt/i;
const SALVAGE_GEAR_RX =
  /\/Weapons\/|\/Armours\/|\/Shields\/|\/Focus\/|\/Flasks\/|\/Charms\/|Mace|Sword|Axe|Bow|Crossbow|Staff|Wand|Sceptre|Spear|Flail|Dagger|Claw|Quarterstaff|Helmet|Body Armour|Gloves|Boots|Shield|Buckler|Focus|Flask|Charm/i;

const SALVAGE_UI_RX = /SalvageBench|FourSalvage/i;
const BUY_WINDOW_UI_RX = /NPCBuyWindow|BuyWindow/i;
const SALE_UI_RX = /SellWindow|NpcTrade|TradeWindow|VendorSell|NPCBuyWindow|BuyWindow/i;
const DISENCHANT_UI_RX = /Disenchant/i;
const STASH_UI_RX = /StashWindow|StashPanel|StashTab/i;

let _cachedTownUi = null;
let _cachedTownUiAt = 0;

const _townBackoff = new Map();

registerQuestResetHook(() => {
  _cachedTownUi = null;
  _cachedTownUiAt = 0;
  _townBackoff.clear();
});

function invalidateTownUiCache() {
  _cachedTownUi = null;
  _cachedTownUiAt = 0;
}

function sendPacketSafe(api, pkt) {
  const ok = rawSendPacketSafe(api, pkt);
  if (ok) invalidateTownUiCache();
  return ok;
}

function sendQuestInteract(api, entity, now, minGapMs) {
  const ok = rawSendQuestInteract(api, entity, now, minGapMs);
  if (ok) invalidateTownUiCache();
  return ok;
}

function clickPlacedUiControl(...args) {
  const res = rawClickPlacedUiControl(...args);
  if (res) invalidateTownUiCache();
  return res;
}

function requestStashTab(...args) {
  const res = rawRequestStashTab(...args);
  invalidateTownUiCache();
  return res;
}

function moveByHandle(...args) {
  const res = rawMoveByHandle(...args);
  invalidateTownUiCache();
  return res;
}

export function releaseTownServiceLocks() {
  _cachedTownUi = null;
  _cachedTownUiAt = 0;
  if (typeof POE2Cache.releaseStashTransferLock === 'function') {
    POE2Cache.releaseStashTransferLock(LOCK_SOURCE);
  }
}

function getItemMetaBlob(it) {
  return `${it.itemPath || it.path || ''} ${it.baseName || it.base || ''} ${it.uniqueName || it.unique || ''} ${it.itemClass || ''}`;
}

function getItemHandle(it) {
  const h = Number(it.handle ?? it.itemSlotHandle ?? it.id ?? 0);
  return Number.isInteger(h) && h > 0 ? h : 0;
}

function isProtectedQuestItem(it) {
  if (!it) return true;
  if (matchQuestItemCatalog(it)) return true;
  const blob = getItemMetaBlob(it);
  return QUEST_ITEM_PATH_RX.test(blob);
}

function isLockedBackpackItem(it) {
  const x = it.slotX ?? it.x;
  const y = it.slotY ?? it.y;
  if (!Number.isFinite(Number(x)) || !Number.isFinite(Number(y))) return false;
  return isItemInLockedCell({
    slotX: Number(x),
    slotY: Number(y),
    width: Number(it.width ?? it.w ?? 1) || 1,
    height: Number(it.height ?? it.h ?? 1) || 1,
  });
}

function readItemChaosPrice(it) {
  if (typeof POE2Cache.getItemPriceChaos !== 'function') return 0;
  try {
    const p = Number(
      POE2Cache.getItemPriceChaos({
        name: it.uniqueName || it.unique || it.baseName || it.base || '',
        baseName: it.baseName || it.base || '',
        itemPath: it.itemPath || it.path || '',
        rarity: it.rarity,
      })
    );
    return Number.isFinite(p) && p > 0 ? p : 0;
  } catch (_) {
    return 0;
  }
}

export function isItemSalvageEligible(api, it) {
  if (!it) return false;
  const blob = getItemMetaBlob(it);
  if (NON_SALVAGE_CLASS_RX.test(blob) && !SALVAGE_GEAR_RX.test(blob)) return false;
  if (!SALVAGE_GEAR_RX.test(blob)) return false;

  let quality = Number(it.quality ?? it.itemQuality ?? 0) || 0;
  let sockets = Number(it.sockets ?? it.socketCount ?? it.socketInfo?.sockets ?? 0) || 0;

  const addr = Number(it.addr ?? it.itemAddress ?? 0) || 0;
  if (api && addr > 0) {
    if (quality <= 0) {
      try {
        quality = readItemQuality(api, addr) || 0;
      } catch (_) {
        quality = 0;
      }
    }
    if (sockets <= 0) {
      try {
        const sInfo = readItemSockets(api, addr);
        sockets = Number(sInfo?.sockets || 0) || 0;
      } catch (_) {
        sockets = 0;
      }
    }
  }

  const isSuperior = /^Superior\b/i.test(String(it.baseName || it.base || ''));
  return quality > 0 || sockets > 0 || isSuperior;
}

export function classifyBackpackForTown(api, items, settings = Q.settings) {
  const cfg = settings || Q.settings || {};
  const result = {
    kept: [],
    unidentified: [],
    toSalvage: [],
    toDisenchant: [],
    toVendor: [],
    toStash: [],
    totalActionable: 0,
  };
  if (!Array.isArray(items) || items.length === 0) return result;

  const protectUniques = cfg.protectUniques !== false;
  const protectRares = cfg.protectRares === true;
  const keepWisdom = cfg.keepWisdomScrolls !== false;
  const evThreshold = Math.max(0, Number(cfg.protectValuableChaosThreshold ?? 2) || 0);
  let keptWisdomStacks = 0;

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!it) continue;
    const handle = getItemHandle(it);
    if (handle <= 0) {
      result.kept.push(it);
      continue;
    }

    if (isLockedBackpackItem(it) || isProtectedQuestItem(it)) {
      result.kept.push(it);
      continue;
    }

    const blob = getItemMetaBlob(it);
    const rarity = Number(it.rarity ?? 0) || 0;
    const isUnid = it.isIdentified === false || it.identified === false;

    if (WISDOM_SCROLL_RX.test(blob)) {
      keptWisdomStacks += 1;
      if (keepWisdom && keptWisdomStacks <= 1) {
        result.kept.push(it);
      } else if (cfg.autoStashItems !== false) {
        result.toStash.push(it);
      } else {
        result.kept.push(it);
      }
      continue;
    }

    if (UNCUT_GEM_RX.test(blob)) {
      result.kept.push(it);
      continue;
    }

    const norm = {
      ...it,
      metadata: String(it.itemPath || it.path || it.baseName || it.base || ''),
      baseName: String(it.baseName || it.base || ''),
    };
    const isTaxonomyValuable = isValuableByTaxonomy(norm) || isStashDumpKeep(norm) || ALWAYS_STASH_RX.test(blob);
    if (isTaxonomyValuable) {
      if (cfg.autoStashItems !== false) {
        result.toStash.push(it);
      } else {
        result.kept.push(it);
      }
      continue;
    }

    if (isUnid && rarity >= 1) {
      if (cfg.autoIdentifyAtHoodedOne !== false) {
        result.unidentified.push(it);
      } else if (rarity >= 3 && protectUniques && cfg.autoStashItems !== false) {
        result.toStash.push(it);
      } else {
        result.kept.push(it);
      }
      continue;
    }

    const chaosEv = evThreshold > 0 ? readItemChaosPrice(it) : 0;
    const isValuableGear =
      (rarity >= 3 && protectUniques) || (rarity === 2 && protectRares) || (evThreshold > 0 && chaosEv >= evThreshold);
    if (isValuableGear) {
      if (cfg.autoStashItems !== false) {
        result.toStash.push(it);
      } else {
        result.kept.push(it);
      }
      continue;
    }

    if (cfg.autoSalvageBench !== false && isItemSalvageEligible(api, it)) {
      result.toSalvage.push(it);
      continue;
    }

    if (FLASK_OR_CHARM_RX.test(blob)) {
      result.kept.push(it);
      continue;
    }

    if (cfg.autoDisenchant !== false && (rarity === 1 || rarity === 2) && EQUIPPABLE_GEAR_RX.test(blob)) {
      result.toDisenchant.push(it);
      continue;
    }

    if (cfg.autoVendorSell !== false && rarity <= 2 && EQUIPPABLE_GEAR_RX.test(blob)) {
      result.toVendor.push(it);
      continue;
    }

    result.kept.push(it);
  }

  result.totalActionable =
    result.unidentified.length +
    result.toSalvage.length +
    result.toDisenchant.length +
    result.toVendor.length +
    result.toStash.length;
  return result;
}

function findTownEntityByRegex(api, entities, player, rx, excludeRx, requireInteractable = true) {
  if (!Array.isArray(entities) || !player) return null;
  let best = null;
  let bestDist = Infinity;
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (!e || !isValidServerEntityId(e.id)) continue;
    if (requireInteractable && !isQuestTargetInteractable(api, e)) continue;
    const hay = `${e.path || ''} ${e.baseEntityPath || ''} ${e.name || ''} ${e.renderName || ''}`;
    if (!rx.test(hay)) continue;
    if (excludeRx && excludeRx.test(hay)) continue;
    const d = gridDist(player.gridX, player.gridY, e.gridX, e.gridY);
    if (d < bestDist) {
      bestDist = d;
      best = { entity: e, dist: d };
    }
  }
  return best;
}

function scanTownServiceUi(api, uiOverride = null, now = Date.now()) {
  if (uiOverride && typeof uiOverride === 'object') {
    return {
      dialogueOpen: Boolean(uiOverride.dialogueOpen),
      options: Array.isArray(uiOverride.options) ? uiOverride.options : [],
      salvageBenchOpen: Boolean(uiOverride.salvageBenchOpen),
      buyWindowOpen: Boolean(uiOverride.buyWindowOpen),
      saleWindowOpen: Boolean(uiOverride.saleWindowOpen || uiOverride.buyWindowOpen),
      disenchantWindowOpen: Boolean(uiOverride.disenchantWindowOpen),
      stashOpen: Boolean(uiOverride.stashOpen),
    };
  }
  if (_cachedTownUi && now >= _cachedTownUiAt && now - _cachedTownUiAt < 180) {
    return _cachedTownUi;
  }
  const dlg = scanNpcDialogueUi(api);
  let salvageBenchOpen = false;
  let buyWindowOpen = false;
  let saleWindowOpen = false;
  let disenchantWindowOpen = false;
  let stashOpen = false;
  const controls = collectVisibleUiControls(api, 220, false);
  for (let i = 0; i < controls.length; i++) {
    const n = controls[i].name;
    if (SALVAGE_UI_RX.test(n)) salvageBenchOpen = true;
    if (DISENCHANT_UI_RX.test(n)) disenchantWindowOpen = true;
    if (BUY_WINDOW_UI_RX.test(n)) buyWindowOpen = true;
    if (SALE_UI_RX.test(n)) saleWindowOpen = true;
    if (STASH_UI_RX.test(n)) stashOpen = true;
  }
  _cachedTownUi = {
    dialogueOpen: dlg.dialogueOpen,
    options: dlg.options,
    salvageBenchOpen,
    buyWindowOpen,
    saleWindowOpen,
    disenchantWindowOpen,
    stashOpen,
  };
  _cachedTownUiAt = now;
  return _cachedTownUi;
}

const TOWN_SERVICES = Object.freeze(['Identify', 'Salvage', 'Disenchant', 'Vendor', 'Stash']);
const TOWN_BACKOFF_BASE_MS = 30000;
const TOWN_BACKOFF_MAX_MS = 600000;
function townBackoffKey(areaId, service) {
  return `${areaId || ''}|${service}`;
}

export function townBackoffDelayMs(strikes) {
  const n = Math.max(1, Math.min(10, Math.floor(Number(strikes) || 1)));
  return Math.min(TOWN_BACKOFF_MAX_MS, TOWN_BACKOFF_BASE_MS * 2 ** (n - 1));
}

registerDeadlineShift('quest_town', (gap) => {
  for (const rec of _townBackoff.values()) rec.until = shiftTime(rec.until, gap);
  const st = Q.townMaintState;
  if (st) {
    st.startedAt = shiftTime(st.startedAt, gap);
    st.lastActAt = shiftTime(st.lastActAt, gap);
    st.wellStartedAt = shiftTime(st.wellStartedAt, gap);
    st.wellLastInteractAt = shiftTime(st.wellLastInteractAt, gap);
  }
});

export function isTownServiceBackedOff(areaId, service, now) {
  const rec = _townBackoff.get(townBackoffKey(areaId, service));
  return Boolean(rec && rec.until > now);
}

export function settleTownBackoff(st, areaId, now) {
  if (!st) return;
  const preSkipped = st.backoffSkipped instanceof Set ? st.backoffSkipped : new Set();
  for (let i = 0; i < TOWN_SERVICES.length; i++) {
    const svc = TOWN_SERVICES[i];
    if (preSkipped.has(svc)) continue;
    const key = townBackoffKey(areaId, svc);
    if (st[`skip${svc}`] === true) {
      const prev = _townBackoff.get(key);
      const strikes = (prev ? prev.strikes : 0) + 1;
      _townBackoff.set(key, { strikes, until: now + townBackoffDelayMs(strikes) });
      logQuestDecision(now, 'town-backoff', { service: svc, strikes });
    } else {
      _townBackoff.delete(key);
    }
  }
}

function ensureMaintState(now) {
  if (!Q.townMaintState) {
    const areaId = Q.lastAreaId || '';
    const backoffSkipped = new Set();
    for (let i = 0; i < TOWN_SERVICES.length; i++) {
      if (isTownServiceBackedOff(areaId, TOWN_SERVICES[i], now)) backoffSkipped.add(TOWN_SERVICES[i]);
    }
    Q.townMaintState = {
      backoffSkipped,
      startedAt: now,
      totalOps: 0,
      lastActAt: 0,
      wellTries: 0,
      wellDone: false,
      wellStartedAt: 0,
      wellLastInteractAt: 0,
      skipIdentify: backoffSkipped.has('Identify'),
      skipSalvage: backoffSkipped.has('Salvage'),
      skipDisenchant: backoffSkipped.has('Disenchant'),
      skipVendor: backoffSkipped.has('Vendor'),
      skipStash: backoffSkipped.has('Stash'),
      identifyOpenTries: 0,
      identifyClickedAt: 0,
      identifyBeforeCount: 0,
      wisdomTriedHandles: new Set(),
      salvageOpenTries: 0,
      salvageOpenedAt: 0,
      salvageLastHandle: 0,
      salvageLastAt: 0,
      salvagePendingCreditHandle: 0,
      salvageSameTries: 0,
      salvageFailedHandles: new Set(),
      salvageCount: 0,
      saleMode: '',
      saleOpenTries: 0,
      saleOptionSentAt: 0,
      saleOffered: [],
      saleAcceptedHandles: [],
      saleAcceptWaitUntil: 0,
      saleFailedHandles: new Set(),
      saleLastOfferAt: 0,
      saleAcceptSentAt: 0,
      stashTabIdx: 0,
      stashOpenedAt: 0,
      stashOpenTries: 0,
      stashLastMovedHandle: 0,
      stashLastMovedAt: 0,
      stashPendingCreditHandle: 0,
      stashSameTries: 0,
      stashTabRejectedHandles: new Map(),
      stashTabLoadTries: 0,
      stashRequestedTabId: -1,
      stashRequestedTabAt: 0,
      stashMoved: 0,
    };
  }
  return Q.townMaintState;
}

function findOptionMatching(options, rx) {
  if (!Array.isArray(options)) return null;
  for (let i = 0; i < options.length; i++) {
    if (rx.test(String(options[i]?.label || ''))) return options[i];
  }
  return null;
}

function chooseTownNpcOption(api, opt) {
  if (!opt) return false;
  if (opt.el && clickPlacedUiControl(api, opt.el)) return true;
  if (Q.settings.useDialoguePacketFallback !== false && opt.verifiedIndex !== false) {
    const pkt = buildChooseNpcTalkPacket(opt.index ?? 0);
    if (pkt && sendPacketSafe(api, pkt)) return true;
  }
  return false;
}

const SALE_THEIRS_SLOT_IDS = Object.freeze([0x411, 0x413, 0x415, 0x417, 0x419, 0x41b, 0x41d, 0x41f]);

function resolveTradeAcceptRevision(api) {
  try {
    if (api && typeof api.getInventory === 'function') {
      let fallbackRev = -1;
      for (let i = 0; i < SALE_THEIRS_SLOT_IDS.length; i++) {
        const inv = api.getInventory(SALE_THEIRS_SLOT_IDS[i]);
        if (!inv || inv.isValid === false) continue;
        const rev = Number(inv.serverRequestCounter ?? inv.revision);
        if (!Number.isInteger(rev) || rev < 0) continue;
        if ((Array.isArray(inv.items) && inv.items.length > 0) || rev > 0) return rev;
        if (fallbackRev < 0) fallbackRev = rev;
      }
      const offerInv = api.getInventory(INV.TRADE_SELL ?? 0x601) || api.getInventory(0x601);
      const rev = Number(offerInv?.serverRequestCounter ?? offerInv?.revision);
      if (Number.isInteger(rev) && rev >= 0) return rev;
      if (fallbackRev >= 0) return fallbackRev;
    }
  } catch (_) {}
  return 0;
}

function closeActiveSaleWindow(api, ui) {
  if (ui && ui.buyWindowOpen === true && !ui.disenchantWindowOpen) {
    return sendPacketSafe(api, buildCloseNpcTalkPacket());
  }
  return sendPacketSafe(api, buildTradeAnswerPacket(0, 0));
}

function sendTownTradeAccept(api) {
  try {
    const controls = collectVisibleUiControls(api, 180, true);
    for (let i = 0; i < controls.length; i++) {
      const c = controls[i];
      if (c && (/^Accept$/i.test(String(c.text || '').trim()) || /AcceptBtn|TradeAccept/i.test(c.name || ''))) {
        if (clickPlacedUiControl(api, c.el)) return true;
      }
    }
  } catch (_) {}
  const acceptPkt = buildTradeAcceptPacket(resolveTradeAcceptRevision(api));
  return Boolean(acceptPkt && sendPacketSafe(api, acceptPkt));
}

function tryTownWisdomScrollIdentify(api, plan, ui, st, now) {
  if (Q.settings.autoIdentifyWithWisdomScroll === false) return false;
  if (ui.saleWindowOpen || ui.disenchantWindowOpen || ui.stashOpen || ui.salvageBenchOpen || ui.dialogueOpen) {
    return false;
  }
  const bagPool = [...(plan.kept || []), ...(plan.toStash || [])];
  const scroll = bagPool.find((it) => it && WISDOM_SCROLL_RX.test(getItemMetaBlob(it)) && getItemHandle(it) > 0);
  if (!scroll) return false;
  if (!st.wisdomTriedHandles) st.wisdomTriedHandles = new Set();
  const target = (plan.unidentified || []).find((it) => {
    const h = getItemHandle(it);
    return h > 0 && !st.wisdomTriedHandles.has(h);
  });
  if (!target) return false;
  if (now - st.lastActAt < 350) return true;
  const scrollHandle = getItemHandle(scroll);
  const targetHandle = getItemHandle(target);
  const pkt = buildUseItemOnItemPacket(INV.MAIN, scrollHandle, INV.MAIN, targetHandle);
  if (!pkt || !sendPacketSafe(api, pkt)) return false;
  st.wisdomTriedHandles.add(targetHandle);
  st.identifyBeforeCount = plan.unidentified.length;
  st.lastActAt = now;
  st.totalOps += 1;
  Q.townMaintPhase = 'identify';
  setQuestState(QUEST_STATE.TOWN_SERVICE, `Town: Scroll Identify (${plan.unidentified.length} left)`, now);
  qLog(`Town: Identified ${target.baseName || target.base || 'item'} with Scroll of Wisdom (0x009A)`);
  return true;
}

function stepIdentifyStage(api, player, entities, plan, ui, st, now, moveFn) {
  if (st.skipIdentify) return false;
  if (st.identifyBeforeCount > 0 && plan.unidentified.length < st.identifyBeforeCount) {
    const delta = st.identifyBeforeCount - plan.unidentified.length;
    Q.itemsIdentifiedSession += delta;
    st.identifyBeforeCount = plan.unidentified.length;
    qLog(`Town: Confirmed ${delta} items identified`);
  }
  if (plan.unidentified.length === 0) {
    if (st.identifyClickedAt > 0 && ui.dialogueOpen) {
      sendPacketSafe(api, buildCloseNpcTalkPacket());
      st.identifyClickedAt = 0;
      st.identifyBeforeCount = 0;
      st.lastActAt = now;
      return true;
    }
    return false;
  }
  const npc = findTownEntityByRegex(api, entities, player, IDENTIFY_NPC_RX, IDENTIFY_NPC_EXCLUDE_RX, true);
  if (!npc) {
    if (tryTownWisdomScrollIdentify(api, plan, ui, st, now)) {
      return true;
    }
    st.skipIdentify = true;
    return false;
  }

  Q.townMaintPhase = 'identify';
  setQuestState(QUEST_STATE.TOWN_SERVICE, `Town: Mass-Identify (${plan.unidentified.length} items)`, now);

  if (ui.dialogueOpen) {
    if (st.identifyClickedAt > 0 && now - st.identifyClickedAt < 850) {
      return true;
    }
    if (st.identifyClickedAt > 0 && now - st.identifyClickedAt >= 850) {
      sendPacketSafe(api, buildCloseNpcTalkPacket());
      st.identifyClickedAt = 0;
      st.skipIdentify = true;
      st.lastActAt = now;
      return true;
    }
    if (now - st.lastActAt < 350) return true;
    const idOpt = findOptionMatching(ui.options, /Identify Items/i);
    if (idOpt && chooseTownNpcOption(api, idOpt)) {
      st.lastActAt = now;
      st.identifyClickedAt = now;
      st.identifyBeforeCount = plan.unidentified.length;
      st.totalOps += 1;
      return true;
    }
    sendPacketSafe(api, buildCloseNpcTalkPacket());
    st.lastActAt = now;
    st.skipIdentify = true;
    return true;
  }

  if (st.identifyClickedAt > 0 && now - st.identifyClickedAt < 800) {
    return true;
  }
  if (st.identifyOpenTries >= MAX_OPEN_TRIES) {
    st.skipIdentify = true;
    return false;
  }
  if (npc.dist > REACH.TALK) {
    moveFn(npc.entity.gridX, npc.entity.gridY, `Identify (${npc.entity.renderName || 'Hooded One'})`);
    return true;
  }
  if (sendQuestInteract(api, npc.entity, now, 700)) {
    st.identifyOpenTries += 1;
    st.lastActAt = now;
    st.totalOps += 1;
  }
  return true;
}

function stepSalvageStage(api, player, entities, plan, ui, st, now, moveFn) {
  if (st.skipSalvage) return false;
  if (st.salvagePendingCreditHandle > 0) {
    const stillInBag = plan.toSalvage.some((it) => getItemHandle(it) === st.salvagePendingCreditHandle);
    if (!stillInBag) {
      st.salvageCount += 1;
      Q.itemsSalvagedSession += 1;
      st.salvagePendingCreditHandle = 0;
      st.salvageLastHandle = 0;
      st.salvageSameTries = 0;
    }
  }
  const remaining = plan.toSalvage.filter((it) => !st.salvageFailedHandles.has(getItemHandle(it)));
  if (remaining.length === 0) {
    if (ui.salvageBenchOpen || st.salvageOpenedAt > 0) {
      sendPacketSafe(api, buildCloseUiPacket(UI_PANEL_KIND.SALVAGE_BENCH));
      st.salvageOpenedAt = 0;
      st.lastActAt = now;
      return true;
    }
    return false;
  }

  const bench = findTownEntityByRegex(api, entities, player, SALVAGE_BENCH_RX, SALVAGE_BENCH_EXCLUDE_RX, true);
  if (!bench) {
    st.skipSalvage = true;
    return false;
  }

  Q.townMaintPhase = 'salvage';
  setQuestState(QUEST_STATE.TOWN_SERVICE, `Town: Salvage Bench (${remaining.length} left)`, now);

  if (bench.dist > 8) {
    moveFn(bench.entity.gridX, bench.entity.gridY, 'Salvage Bench');
    return true;
  }

  const benchReady = ui.salvageBenchOpen || (st.salvageOpenedAt > 0 && now - st.salvageOpenedAt >= 900);
  if (!benchReady) {
    if (st.salvageOpenTries >= MAX_OPEN_TRIES) {
      st.skipSalvage = true;
      return false;
    }
    if (sendQuestInteract(api, bench.entity, now, 800)) {
      st.salvageOpenTries += 1;
      st.salvageOpenedAt = now;
      st.lastActAt = now;
      st.totalOps += 1;
    }
    return true;
  }

  if (now - st.lastActAt < SALVAGE_PACE_MS) return true;

  const target = remaining[0];
  const handle = getItemHandle(target);
  if (handle <= 0) {
    st.skipSalvage = true;
    return false;
  }
  if (st.salvageLastHandle === handle && now - st.salvageLastAt < 850) {
    return true;
  }
  if (st.salvageLastHandle === handle && now - st.salvageLastAt >= 850) {
    st.salvageSameTries += 1;
    if (st.salvageSameTries >= 2) {
      st.salvageFailedHandles.add(handle);
      st.salvageLastHandle = 0;
      st.salvagePendingCreditHandle = 0;
      st.salvageSameTries = 0;
      qLog(`Town: Salvage Bench skipped rejected item handle=${handle}`);
      return true;
    }
  } else {
    st.salvageSameTries = 0;
  }

  const pkt = buildSalvageItemPacket(INV.MAIN, handle);
  if (pkt && sendPacketSafe(api, pkt)) {
    st.salvageLastHandle = handle;
    st.salvageLastAt = now;
    st.salvagePendingCreditHandle = handle;
    st.lastActAt = now;
    st.totalOps += 1;
    qLog(`Town: Salvaging ${target.baseName || target.base || 'item'} (0x0085)`);
  }
  return true;
}

function resetSaleSubState(st) {
  st.saleMode = '';
  st.saleOpenTries = 0;
  st.saleOptionSentAt = 0;
  st.saleOffered = [];
  st.saleAcceptedHandles = [];
  st.saleAcceptWaitUntil = 0;
  st.saleLastOfferAt = 0;
  st.saleAcceptSentAt = 0;
}

function reconcileAcceptedSaleHandles(items, st, isDisenchant, now) {
  if (!st.saleAcceptedHandles || st.saleAcceptedHandles.length === 0) return false;
  const liveHandles = new Set();
  for (let i = 0; i < items.length; i++) {
    const h = getItemHandle(items[i]);
    if (h > 0) liveHandles.add(h);
  }
  const stillPresent = [];
  let confirmed = 0;
  for (let i = 0; i < st.saleAcceptedHandles.length; i++) {
    const h = st.saleAcceptedHandles[i];
    if (liveHandles.has(h)) stillPresent.push(h);
    else confirmed += 1;
  }
  if (confirmed > 0) {
    if (isDisenchant) Q.itemsDisenchantedSession += confirmed;
    else Q.itemsVendoredSession += confirmed;
  }
  if (stillPresent.length === 0) {
    st.saleAcceptedHandles = [];
    st.saleAcceptWaitUntil = 0;
    return false;
  }
  if (now < st.saleAcceptWaitUntil) {
    st.saleAcceptedHandles = stillPresent;
    return true;
  }
  for (let i = 0; i < stillPresent.length; i++) {
    st.saleFailedHandles.add(stillPresent[i]);
  }
  st.saleAcceptedHandles = [];
  st.saleAcceptWaitUntil = 0;
  return false;
}

function stepSaleOrDisenchantStage(api, player, entities, items, mode, ui, st, now, moveFn) {
  const isDisenchant = mode === 'disenchant';
  if (isDisenchant ? st.skipDisenchant : st.skipVendor) return false;
  const windowOpen = isDisenchant ? ui.disenchantWindowOpen : ui.saleWindowOpen && !ui.disenchantWindowOpen;
  const anySaleWindowOpen = ui.saleWindowOpen || ui.disenchantWindowOpen;

  if (st.saleMode === mode && reconcileAcceptedSaleHandles(items, st, isDisenchant, now)) {
    return true;
  }

  const eligible = items.filter((it) => !st.saleFailedHandles.has(getItemHandle(it)));
  if (eligible.length === 0) {
    if (st.saleMode === mode) {
      if (windowOpen && st.saleOffered.length > 0 && st.saleAcceptSentAt === 0) {
        sendTownTradeAccept(api);
        st.saleAcceptedHandles = [...st.saleOffered];
        st.saleAcceptWaitUntil = now + 1200;
        st.saleOffered = [];
        st.saleAcceptSentAt = now;
        st.lastActAt = now;
        return true;
      }
      if (anySaleWindowOpen) {
        closeActiveSaleWindow(api, ui);
        st.lastActAt = now;
        return true;
      }
      if (ui.dialogueOpen) {
        sendPacketSafe(api, buildCloseNpcTalkPacket());
        st.lastActAt = now;
        return true;
      }
      resetSaleSubState(st);
    }
    return false;
  }

  const npcRx = isDisenchant ? DISENCHANT_NPC_RX : VENDOR_NPC_RX;
  const npc = findTownEntityByRegex(api, entities, player, npcRx, null, true);
  if (!npc) {
    if (isDisenchant) st.skipDisenchant = true;
    else st.skipVendor = true;
    return false;
  }

  if (st.saleMode && st.saleMode !== mode) {
    if (anySaleWindowOpen) {
      closeActiveSaleWindow(api, ui);
      st.lastActAt = now;
      return true;
    }
    resetSaleSubState(st);
  }
  st.saleMode = mode;
  Q.townMaintPhase = mode;
  const verb = isDisenchant ? 'Disenchant' : 'Vendor Sell';
  setQuestState(QUEST_STATE.TOWN_SERVICE, `Town: ${verb} (${eligible.length} items)`, now);

  if (anySaleWindowOpen && !windowOpen) {
    closeActiveSaleWindow(api, ui);
    st.lastActAt = now;
    return true;
  }

  if (windowOpen) {
    if (now - st.lastActAt < SALE_OFFER_PACE_MS) return true;

    if (!isDisenchant && ui.buyWindowOpen === true) {
      const target = eligible[0];
      const handle = getItemHandle(target);
      if (handle > 0) {
        let soldOk = false;
        if (typeof api.ctrlClickItem === 'function') {
          try {
            soldOk = Boolean(api.ctrlClickItem(INV.MAIN, handle));
          } catch (_) {
            soldOk = false;
          }
        }
        if (!soldOk) {
          const pkt = buildCtrlPickRewardPacket(handle, 0);
          if (pkt) soldOk = sendPacketSafe(api, pkt);
        }
        st.lastActAt = now;
        st.totalOps += 1;
        if (soldOk) {
          st.saleAcceptedHandles = [handle];
          st.saleAcceptWaitUntil = now + 900;
          qLog(`Town: Vendor sold item #${handle} via BuyWindow Ctrl+Click/0x00BA`);
        } else {
          st.saleFailedHandles.add(handle);
        }
      }
      return true;
    }

    const offeredSet = new Set(st.saleOffered);
    let nextItem = null;
    if (st.saleOffered.length < MAX_SALE_BATCH) {
      for (let i = 0; i < eligible.length; i++) {
        const h = getItemHandle(eligible[i]);
        if (h > 0 && !offeredSet.has(h)) {
          nextItem = eligible[i];
          break;
        }
      }
    }

    if (nextItem) {
      const handle = getItemHandle(nextItem);
      const pkt = buildTradeOfferItemPacket(INV.MAIN, handle, 0xff, 0xff);
      if (pkt && sendPacketSafe(api, pkt)) {
        st.saleOffered.push(handle);
        st.saleLastOfferAt = now;
        st.lastActAt = now;
        st.totalOps += 1;
      }
      return true;
    }

    if (st.saleOffered.length > 0 && now - st.saleAcceptSentAt >= 700) {
      if (sendTownTradeAccept(api)) {
        st.saleAcceptSentAt = now;
        st.saleAcceptedHandles = [...st.saleOffered];
        st.saleAcceptWaitUntil = now + 1200;
        st.saleOffered = [];
        st.lastActAt = now;
        st.totalOps += 1;
        qLog(`Town: ${verb} accepted (${st.saleAcceptedHandles.length} items via 0x00E4)`);
      }
      return true;
    }
    return true;
  }

  if (ui.dialogueOpen) {
    if (now - st.lastActAt < 350) return true;
    const optRx = isDisenchant ? /Disenchant/i : /Buy or Sell|Sell Items/i;
    const opt = findOptionMatching(ui.options, optRx);
    if (opt && chooseTownNpcOption(api, opt)) {
      st.saleOptionSentAt = now;
      st.lastActAt = now;
      st.totalOps += 1;
      return true;
    }
    sendPacketSafe(api, buildCloseNpcTalkPacket());
    st.lastActAt = now;
    if (isDisenchant) st.skipDisenchant = true;
    else st.skipVendor = true;
    resetSaleSubState(st);
    return true;
  }

  if (st.saleOpenTries >= MAX_OPEN_TRIES) {
    if (isDisenchant) st.skipDisenchant = true;
    else st.skipVendor = true;
    resetSaleSubState(st);
    return false;
  }
  if (npc.dist > REACH.TALK) {
    moveFn(npc.entity.gridX, npc.entity.gridY, `${verb} (${npc.entity.renderName || 'NPC'})`);
    return true;
  }
  if (sendQuestInteract(api, npc.entity, now, 700)) {
    st.saleOpenTries += 1;
    st.lastActAt = now;
    st.totalOps += 1;
  }
  return true;
}

function finishTownStashStage(api, ui, st, skip = false, msg = '') {
  if (skip) st.skipStash = true;
  if (ui.stashOpen || st.stashOpenedAt > 0) {
    sendPacketSafe(api, buildCloseUiPacket(0x01));
    st.stashOpenedAt = 0;
  }
  releaseTownServiceLocks();
  if (msg) qLog(msg);
  return false;
}

function stepStashStage(api, player, entities, plan, ui, st, now, moveFn) {
  if (!st.stashTabRejectedHandles) st.stashTabRejectedHandles = new Map();
  if (st.stashPendingCreditHandle > 0) {
    const stillInBag = plan.toStash.some((it) => getItemHandle(it) === st.stashPendingCreditHandle);
    if (!stillInBag) {
      Q.itemsStashedSession += 1;
      st.stashMoved += 1;
      st.stashPendingCreditHandle = 0;
    }
  }
  if (st.skipStash || plan.toStash.length === 0) {
    return finishTownStashStage(api, ui, st, false, '');
  }

  const stashEnt = findTownEntityByRegex(api, entities, player, STASH_ENTITY_RX, STASH_EXCLUDE_RX, true);
  if (!stashEnt) {
    return finishTownStashStage(api, ui, st, true, '');
  }

  Q.townMaintPhase = 'stash';
  setQuestState(QUEST_STATE.TOWN_SERVICE, `Town: Auto-Stash (${plan.toStash.length} items)`, now);

  if (stashEnt.dist > REACH.INTERACT_OBJECT) {
    moveFn(stashEnt.entity.gridX, stashEnt.entity.gridY, 'Town Stash');
    return true;
  }

  if (typeof POE2Cache.isStashTransferLocked === 'function' && POE2Cache.isStashTransferLocked(LOCK_SOURCE)) {
    return true;
  }

  const tabs = getStashTabs ? getStashTabs() || [] : [];
  const panelOpen = ui.stashOpen || (tabs.length > 0 && st.stashOpenTries > 0);
  if (!panelOpen || tabs.length === 0) {
    if (st.stashOpenTries >= MAX_OPEN_TRIES) {
      return finishTownStashStage(api, ui, st, true, 'Town: Stash tabs unavailable -> skipping stash dump');
    }
    if (sendQuestInteract(api, stashEnt.entity, now, 1200)) {
      st.stashOpenTries += 1;
      st.stashOpenedAt = st.stashOpenedAt || now;
      st.lastActAt = now;
      st.totalOps += 1;
    }
    return true;
  }
  st.stashOpenedAt = st.stashOpenedAt || now;

  if (
    typeof POE2Cache.requestStashTransferLock === 'function' &&
    !POE2Cache.requestStashTransferLock(LOCK_SOURCE, 2500)
  ) {
    return true;
  }

  const paceMs = getSharedStashMoveDelayMs(180);
  if (now - st.lastActAt < paceMs) return true;

  while (st.stashTabIdx < tabs.length) {
    const safety = isSafeDepositTab(tabs[st.stashTabIdx], tabs);
    if (safety.safe) break;
    st.stashTabIdx += 1;
    st.stashSameTries = 0;
    st.stashTabLoadTries = 0;
  }
  if (st.stashTabIdx >= tabs.length) {
    return finishTownStashStage(
      api,
      ui,
      st,
      true,
      `Town: Stash dump finished (${st.stashMoved} items stashed across safe tabs)`
    );
  }

  const rejSet = st.stashTabRejectedHandles.get(st.stashTabIdx) || null;
  const target = plan.toStash.find((it) => {
    const h = getItemHandle(it);
    return h > 0 && (!rejSet || !rejSet.has(h));
  });
  const handle = target ? getItemHandle(target) : 0;
  if (handle <= 0) {
    st.stashTabIdx += 1;
    st.stashSameTries = 0;
    st.stashLastMovedHandle = 0;
    st.stashTabLoadTries = 0;
    if (st.stashTabIdx >= tabs.length) {
      return finishTownStashStage(
        api,
        ui,
        st,
        true,
        `Town: Stash dump finished (${st.stashMoved} items stashed across safe tabs)`
      );
    }
    return true;
  }

  if (st.stashLastMovedHandle === handle && now - st.stashLastMovedAt < 900) {
    return true;
  }
  if (st.stashLastMovedHandle === handle && now - st.stashLastMovedAt >= 900) {
    st.stashSameTries += 1;
    if (st.stashSameTries >= MAX_FULL_TAB_RETRIES) {
      let set = st.stashTabRejectedHandles.get(st.stashTabIdx);
      if (!set) {
        set = new Set();
        st.stashTabRejectedHandles.set(st.stashTabIdx, set);
      }
      set.add(handle);
      st.stashSameTries = 0;
      st.stashLastMovedHandle = 0;
      if (!plan.toStash.some((it) => !set.has(getItemHandle(it)))) {
        st.stashTabIdx += 1;
        st.stashTabLoadTries = 0;
      }
      return true;
    }
  } else {
    st.stashSameTries = 0;
  }

  const curTab = tabs[st.stashTabIdx];
  const tabId = curTab ? (curTab.tabId ?? curTab.index ?? st.stashTabIdx) : st.stashTabIdx;
  if (curTab && curTab.loaded === false) {
    if (st.stashRequestedTabId !== tabId || now - st.stashRequestedTabAt >= 600) {
      const reqOk = requestStashTab(tabId);
      st.stashRequestedTabId = tabId;
      st.stashRequestedTabAt = now;
      st.stashTabLoadTries += reqOk === false ? 2 : 1;
    }
    if (st.stashTabLoadTries >= MAX_TAB_LOAD_RETRIES) {
      st.stashTabIdx += 1;
      st.stashTabLoadTries = 0;
      st.stashRequestedTabId = -1;
    }
    return true;
  }

  st.stashTabLoadTries = 0;
  st.lastActAt = now;
  st.totalOps += 1;
  const ok = moveByHandle('in', tabId, handle);
  if (ok) {
    st.stashLastMovedHandle = handle;
    st.stashLastMovedAt = now;
    st.stashPendingCreditHandle = handle;
  } else {
    let set = st.stashTabRejectedHandles.get(st.stashTabIdx);
    if (!set) {
      set = new Set();
      st.stashTabRejectedHandles.set(st.stashTabIdx, set);
    }
    set.add(handle);
    st.stashSameTries = 0;
    st.stashLastMovedHandle = 0;
    st.stashPendingCreditHandle = 0;
    if (!plan.toStash.some((it) => !set.has(getItemHandle(it)))) {
      st.stashTabIdx += 1;
      st.stashTabLoadTries = 0;
    }
  }
  return true;
}

function stepReturnPortalStage(api, player, entities, now, moveFn) {
  if (!Q.townReturnAreaId) return false;
  if (isStopAfterRunRequested('quest')) {
    qLog(`Town: stop-after-run pending -> not returning to ${Q.townReturnAreaId}`);
    Q.townReturnAreaId = '';
    return false;
  }
  const portal = findTownEntityByRegex(api, entities, player, TOWN_PORTAL_RX, TOWN_PORTAL_EXCLUDE_RX, true);
  if (!portal) {
    qLog(`Town: No return portal to ${Q.townReturnAreaId} found -> resuming normal route`);
    Q.townReturnAreaId = '';
    return false;
  }
  Q.townMaintPhase = 'return_portal';
  setQuestState(QUEST_STATE.TOWN_SERVICE, `Town: Returning to ${Q.townReturnAreaId}`, now);
  if (portal.dist <= REACH.INTERACT_OBJECT) {
    sendQuestInteract(api, portal.entity, now, 700);
    return true;
  }
  moveFn(portal.entity.gridX, portal.entity.gridY, `Return Portal -> ${Q.townReturnAreaId}`);
  return true;
}

export function shouldTriggerFullBagTownTrip(api, areaInfo, invOverride, nearestHostile, now) {
  if (Q.settings.autoTownMaintenance === false || Q.settings.autoTownTripOnFullBag === false) return false;
  if (!areaInfo || isNonMapArea(areaInfo)) return false;
  if (nearestHostile && nearestHostile.dist <= 36) return false;
  if (Q.lastFullBagTripAt > 0 && now - Q.lastFullBagTripAt < FULL_BAG_TRIP_COOLDOWN_MS) return false;

  if (Q.settings.autoUseHealingWell !== false && POE2Cache.flasksDepleted === true) {
    return true;
  }

  const threshold = Math.max(1, Math.min(30, Number(Q.settings.townTripFreeSlots) || 8));
  let free = -1;
  let total = 0;
  try {
    const space = freeSlots(INV.MAIN);
    if (space && Number(space.totalSlots) > 0) {
      free = Number(space.freeSlots);
      total = Number(space.totalSlots);
    }
  } catch (_) {
    free = -1;
  }
  if (total <= 0 || free >= threshold) return false;

  const inv = invOverride || readInventoryCached(INV.MAIN) || readInventory(INV.MAIN);
  if (!inv || !Array.isArray(inv.items) || inv.items.length === 0) return false;
  const plan = classifyBackpackForTown(api, inv.items, Q.settings);
  return plan.totalActionable > 0;
}

export function executeFullBagTownPortalStep(api, player, areaInfo, entities, now, moveFn, why = '') {
  const curAreaId = String(areaInfo?.areaId || '');
  if (!curAreaId) return false;

  setQuestState(
    QUEST_STATE.TOWN_SERVICE,
    why === 'flask refill' ? 'Flask refill -> Town Portal trip' : 'Backpack nearly full -> Town Maintenance trip',
    now
  );

  const portal = findTownEntityByRegex(api, entities, player, TOWN_PORTAL_RX, TOWN_PORTAL_EXCLUDE_RX, true);
  if (portal) {
    if (portal.dist <= REACH.INTERACT_OBJECT) {
      if (sendQuestInteract(api, portal.entity, now, 700)) {
        Q.townReturnAreaId = curAreaId;
        Q.lastFullBagTripAt = now;
        Q.townTripsSession += 1;
        qLog(`Entering Town Portal from ${curAreaId} for full-bag maintenance`);
      }
      return true;
    }
    moveFn(portal.entity.gridX, portal.entity.gridY, 'Town Portal (Maintenance)');
    return true;
  }

  if (now - Q.lastPortalAt >= 2400) {
    if (sendPacketSafe(api, buildOpenPortalPacket())) {
      Q.lastPortalAt = now;
      qLog(`Opened free Town Portal (0x00DD) in ${curAreaId} for bag maintenance`);
      return true;
    }
  }
  return true;
}

function abortTownMaintenance(api, st, ui, reason) {
  if (ui.salvageBenchOpen || st.salvageOpenedAt > 0) {
    sendPacketSafe(api, buildCloseUiPacket(UI_PANEL_KIND.SALVAGE_BENCH));
    st.salvageOpenedAt = 0;
  }
  if (ui.saleWindowOpen || ui.disenchantWindowOpen) {
    closeActiveSaleWindow(api, ui);
  }
  if (ui.stashOpen || st.stashOpenedAt > 0) {
    sendPacketSafe(api, buildCloseUiPacket(0x01));
    st.stashOpenedAt = 0;
  }
  if (ui.dialogueOpen) {
    sendPacketSafe(api, buildCloseNpcTalkPacket());
  }
  releaseTownServiceLocks();
  Q.townMaintPhase = '';
  Q.townMaintState = null;
  if (reason) qLog(reason);
}

export function processTownMaintenance(api, player, areaInfo, entities, now, moveFn, opts = null) {
  if (Q.settings.autoTownMaintenance === false || !areaInfo || !isNonMapArea(areaInfo)) {
    return false;
  }

  const visitKey = `${areaInfo.areaId || ''}:${Q.townReturnAreaId || ''}`;
  if (Q.townMaintCompletedVisitKey === visitKey && !Q.townReturnAreaId) {
    return false;
  }

  try {
    if (hasCursorItem()) {
      const rec = recoverCursorToBackpack({ preferGridPlace: true });
      if (!rec || !rec.ok) {
        releaseTownServiceLocks();
        return false;
      }
      return true;
    }
  } catch (_) {}

  const st = ensureMaintState(now);
  const ui = scanTownServiceUi(api, opts ? opts.uiOverride : null, now);

  if (st.totalOps >= MAX_TOWN_MAINT_OPS || now - st.startedAt >= TOWN_MAINT_TIMEOUT_MS) {
    abortTownMaintenance(api, st, ui, `Town maintenance capped (${st.totalOps} ops) -> resuming campaign`);
    Q.townMaintCompletedVisitKey = visitKey;
    Q.townMaintCompletedAt = now;
    Q.townReturnAreaId = '';
    return false;
  }

  const curAreaId = String(areaInfo.areaId || '');
  if (Q.settings.autoUseHealingWell !== false && !st.wellDone) {
    if (st.wellLastInteractAt > 0 && now - st.wellLastInteractAt < 1200) {
      Q.townMaintPhase = 'well';
      setQuestState(QUEST_STATE.TOWN_SERVICE, 'Town: Refilling at Healing Well', now);
      if (Q.isMoving) {
        stopMovement('quest_well', { onlyIfMoving: true });
        Q.isMoving = false;
      }
      return true;
    }
    const settledAfterClick = st.wellTries >= 1 && st.wellLastInteractAt > 0 && now - st.wellLastInteractAt >= 1200;
    const timedOut = st.wellStartedAt > 0 && now - st.wellStartedAt >= 6500;
    if (st.wellTries >= 2 || settledAfterClick || timedOut) {
      st.wellDone = true;
      POE2Cache.flasksDepleted = false;
      POE2Cache.lastHealingWellUsedAt = now;
      POE2Cache.lastHealingWellAreaId = curAreaId;
    } else {
      const needWell = POE2Cache.flasksDepleted === true || needsTownHealWell(player, api, now);
      if (!needWell) {
        st.wellDone = true;
      } else {
        const well = findTownHealingWell(entities, player);
        if (!well) {
          st.wellDone = true;
        } else {
          if (!st.wellStartedAt) st.wellStartedAt = now;
          Q.townMaintPhase = 'well';
          setQuestState(QUEST_STATE.TOWN_SERVICE, 'Town: Refilling at Healing Well', now);
          const wellReach = Math.max(REACH.HEALING_WELL, 16);
          if (well.dist <= wellReach) {
            if (Q.isMoving) {
              stopMovement('quest_well', { onlyIfMoving: true });
              Q.isMoving = false;
            }
            if (sendQuestInteract(api, well.entity, now, 1100)) {
              st.wellTries += 1;
              st.wellLastInteractAt = now;
              st.totalOps += 1;
              POE2Cache.flasksDepleted = false;
            }
          } else {
            moveFn(well.entity.gridX, well.entity.gridY, 'Healing Well');
          }
          return true;
        }
      }
    }
  }

  if (Q.settings.autoSpendPassives === true) {
    const pRes = autoAllocateNextPlannedPassive(api, { areaInfo, player, now });
    if (pRes && pRes.acted) {
      Q.townMaintPhase = 'passives';
      setQuestState(QUEST_STATE.TOWN_SERVICE, `Town: Allocating passive node #${pRes.nodeId || '...'}`, now);
      if (pRes.reason === 'allocated') {
        Q.passivesAllocatedSession += 1;
        qLog(`Town: Allocated planned passive #${pRes.nodeId} (0x0041)`);
      }
      return true;
    }
  }

  const inv = (opts && opts.invOverride) || readInventoryCached(INV.MAIN) || readInventory(INV.MAIN);
  const items = inv && Array.isArray(inv.items) ? inv.items : [];
  const plan = classifyBackpackForTown(api, items, Q.settings);

  if (stepIdentifyStage(api, player, entities, plan, ui, st, now, moveFn)) return true;

  if (stepSalvageStage(api, player, entities, plan, ui, st, now, moveFn)) return true;

  if (stepSaleOrDisenchantStage(api, player, entities, plan.toDisenchant, 'disenchant', ui, st, now, moveFn)) {
    return true;
  }

  if (stepSaleOrDisenchantStage(api, player, entities, plan.toVendor, 'vendor', ui, st, now, moveFn)) {
    return true;
  }

  if (stepStashStage(api, player, entities, plan, ui, st, now, moveFn)) return true;

  releaseTownServiceLocks();
  if (Q.townReturnAreaId && stepReturnPortalStage(api, player, entities, now, moveFn)) {
    return true;
  }

  settleTownBackoff(Q.townMaintState, areaInfo.areaId || Q.lastAreaId || '', now);
  Q.townMaintPhase = '';
  Q.townMaintState = null;
  Q.townReturnAreaId = '';
  Q.townMaintCompletedVisitKey = `${areaInfo.areaId || ''}:`;
  Q.townMaintCompletedAt = now;
  return false;
}
