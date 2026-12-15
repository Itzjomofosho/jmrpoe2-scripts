import { POE2Cache, poe2, extractEntityModStrings, entityHasWorldItem } from './poe2_cache.js';
import { readActorChannelState, readActorFreezeBuildup, isInGameMemorySafe, isUserPtr } from './core/offsets.js';
import { getBuffDisplayName } from './generated/poe2_buff_catalog.js';
import { resolveUniqueByArtKey } from './generated/poe2_uniques_index.js';
import { classifyMonsterAffix, MONSTER_AFFIX_TIERS } from './core/poe2_intel_catalogs.js';
import {
  PALETTE,
  escImGui,
  rawDrawText,
  withTheme,
  withWindow,
  withChild,
  withTable,
  withAccordion,
  withCard,
  dockButton,
  statusBadge,
  uiButton,
  uiSearchBox,
  uiKpiStrip,
  uiChipGroup,
  uiSortableTableHeader,
  uiHelpMarker,
  uiEmptyState,
  gradientDivider,
  gradientHeaderBar,
  infoCard,
  clampWindowToViewport,
  getEffectiveAvailWidth,
  safeSelectable,
  setStandaloneWindowHints,
  pushToast,
} from './core/imgui_theme.js';
import {
  isEmbeddedWindowMode,
  hasSuiteModule,
  isSuiteModuleEnabled,
  onSessionReset,
} from './core/unified_menu_host.js';

const PLUGIN_NAME = 'entity_explorer';

const LOS_THROTTLE_MS = 3000;
const LOS_CACHE_MAX = 600;
const MAX_LOS_PROBES_PER_TICK = 8;
const PLAYER_MOVE_INVALIDATE_DIST = 2.0;
const ENTITY_REFRESH_MS = 200;
const DETAIL_REFRESH_MS = 250;
const MAX_TABLE_ROWS = 150;

const _losCache = new Map();
let _losCacheAreaKey = '';
let _losLastPlayerX = NaN;
let _losLastPlayerY = NaN;

let statNames = {};
let statNamesCount = 0;
let statNamesLoaded = false;
let _statLoadRequested = false;
let _statLoadAttemptAt = 0;
const STAT_LOAD_RETRY_MS = 5000;

function getRawApi() {
  return POE2Cache.getRawPOE2() || poe2;
}

function tryLoadStatNamesInTick(now) {
  if (statNamesLoaded || !_statLoadRequested) return;
  if (now >= _statLoadAttemptAt && now - _statLoadAttemptAt < STAT_LOAD_RETRY_MS) return;
  _statLoadAttemptAt = now;

  try {
    if (typeof POE2Cache.getStatNames === 'function') {
      const shared = POE2Cache.getStatNames();
      if (shared && typeof shared === 'object') {
        const sharedCount = Array.isArray(shared) ? shared.length : Object.keys(shared).length;
        if (sharedCount > 0) {
          statNamesCount = sharedCount;
          statNamesLoaded = true;
          return;
        }
      }
    }
  } catch (_) {}

  try {
    const api = getRawApi();
    if (api && typeof api.getStatNames === 'function') {
      const native = api.getStatNames();
      if (Array.isArray(native) && native.length > 0) {
        const mapped = {};
        let cnt = 0;
        for (let i = 0; i < native.length; i++) {
          if (native[i]) {
            mapped[String(i)] = String(native[i]);
            cnt++;
          }
        }
        statNames = mapped;
        statNamesCount = cnt;
        statNamesLoaded = true;
        return;
      }
      if (native && typeof native === 'object') {
        const keysLen = Object.keys(native).length;
        if (keysLen > 0) {
          statNames = native;
          statNamesCount = keysLen;
          statNamesLoaded = true;
          return;
        }
      }
    }
  } catch (_) {}

  try {
    if (typeof fs !== 'undefined' && typeof fs.readFile === 'function') {
      const content = fs.readFile('../../scripts/poe2-scripts/game_stats.json');
      if (content) {
        const parsed = JSON.parse(content);
        if (parsed && typeof parsed === 'object') {
          const keysLen = Object.keys(parsed).length;
          if (keysLen > 0) {
            statNames = parsed;
            statNamesCount = keysLen;
            statNamesLoaded = true;
          }
        }
      }
    }
  } catch (e) {
    console.log(`[EntityExplorer] Could not load stat names (will retry): ${e}`);
  }
}

function getStatName(statIndex) {
  if (POE2Cache && typeof POE2Cache.getStatName === 'function') {
    const live = POE2Cache.getStatName(statIndex);
    if (live) return live;
  }
  const key = String(statIndex);
  if (Object.prototype.hasOwnProperty.call(statNames, key) && statNames[key]) {
    return statNames[key];
  }
  return `stat_${statIndex}`;
}

let entities = [];
let selectedEntity = null;
let selectedFullEntity = null;
let selectedFullAddr = 0;
let selectedFullAt = 0;
let selectedLiveActor = null;
let selectedLiveFreeze = null;
let selectedComponents = null;
let selectedComponentsAddr = 0;
let lastEntityRefreshAt = 0;
let _losPendingCount = 0;
let enabled = false;
let listDirty = true;
let filterText = '';
let statFilterText = '';
let _statListMemo = {
  entity: null,
  sq: '',
  loaded: false,
  itemRows: [],
  buffRows: [],
};

const quickFlags = {
  alive: false,
  targetable: false,
  items: false,
  los: false,
  tiles: false,
};

const categoryFilters = {
  Monsters: true,
  Characters: true,
  Chests: true,
  Items: true,
  NPCs: true,
  Objects: true,
  Other: true,
};

const QUICK_FILTER_CHIPS = [
  { id: 'alive', label: 'Alive', tone: 'emerald', tooltip: 'Only show entities where isAlive is true.' },
  { id: 'targetable', label: 'Targetable', tone: 'gold', tooltip: 'Only show targetable entities.' },
  { id: 'items', label: 'Items Only', tone: 'violet', tooltip: 'Only show world items / rarity items.' },
  {
    id: 'los',
    label: 'In LoS',
    tone: 'amber',
    tooltip: 'Filter to entities in Line of Sight (budgeted <=8 raycasts/tick).',
  },
  { id: 'tiles', label: 'Tile Entities', tone: 'cyan', tooltip: 'Include static tile/prop entities in scan.' },
];

const CATEGORY_CHIPS = [
  { id: 'Monsters', label: 'Monsters', tone: 'crimson' },
  { id: 'Characters', label: 'Characters', tone: 'emerald' },
  { id: 'Chests', label: 'Chests', tone: 'gold' },
  { id: 'Items', label: 'Items', tone: 'violet' },
  { id: 'NPCs', label: 'NPCs', tone: 'cyan' },
  { id: 'Objects', label: 'Objects', tone: 'info' },
  { id: 'Other', label: 'Other', tone: 'muted' },
];

const CATEGORY_COLORS = Object.freeze({
  Monsters: PALETTE.crimson,
  Characters: PALETTE.emerald,
  Chests: PALETTE.gold,
  Items: PALETTE.violet,
  NPCs: PALETTE.cyan,
  Objects: PALETTE.textSecondary,
  Other: PALETTE.textMuted,
});

const RARITIES = Object.freeze([
  { name: 'Normal', color: PALETTE.textSecondary },
  { name: 'Magic', color: PALETTE.cyan },
  { name: 'Rare', color: PALETTE.gold },
  { name: 'Unique', color: PALETTE.amber },
]);

const ENTITY_TYPE_TO_CAT = Object.freeze({
  Player: 'Characters',
  Monster: 'Monsters',
  MonsterFriendly: 'Monsters',
  Chest: 'Chests',
  NPC: 'NPCs',
  Npc: 'NPCs',
  WorldItem: 'Items',
  Item: 'Items',
});

function getCategory(pathStr, entity) {
  if (pathStr) {
    const match = pathStr.match(/Metadata\/([^/]+)/);
    if (match) {
      const cat = match[1];
      if (cat === 'Monsters') return 'Monsters';
      if (cat === 'Characters') return 'Characters';
      if (cat === 'Chests') return 'Chests';
      if (cat === 'Items') return 'Items';
      if (cat === 'NPC') return 'NPCs';
      return 'Objects';
    }
  }
  if (entity) {
    if (entity.entityType && Object.prototype.hasOwnProperty.call(ENTITY_TYPE_TO_CAT, entity.entityType)) {
      return ENTITY_TYPE_TO_CAT[entity.entityType];
    }
    if (entity.playerName || entity.isLocalPlayer) return 'Characters';
    if (entity.chestIsOpened !== undefined) return 'Chests';
    if (entityHasWorldItem(entity) || entity.worldItemBaseName) return 'Items';
    if (entity.healthMax > 0 && !entity.isFriendly) return 'Monsters';
    if (entity.rarity !== undefined) return 'Items';
  }
  return 'Other';
}

function getShortName(pathStr, entity) {
  if (entity && entity.playerName) return entity.playerName;
  if (entity && entity.worldItemUniqueName) return entity.worldItemUniqueName;
  if (entity && entity.worldItemBaseName) {
    if (entity.worldItemStackSize && entity.worldItemStackSize > 1) {
      return `${entity.worldItemStackSize}x ${entity.worldItemBaseName}`;
    }
    return entity.worldItemBaseName;
  }
  if (entity && entity.renderName) return entity.renderName;
  if (pathStr) {
    const parts = pathStr.split('/');
    return parts[parts.length - 1] || pathStr;
  }
  if (entity && entity.chestIsOpened !== undefined) {
    return entity.chestIsStrongbox ? 'Strongbox' : 'Chest';
  }
  const addrHex = entity && entity.address ? entity.address.toString(16).slice(-6) : String(entity?.id || '0');
  return entity ? `Entity_${addrHex}` : '<unknown>';
}

function getNameSource(entity) {
  if (!entity) return 'Unknown';
  if (entity.playerName) return 'Player Component';
  if (entity.worldItemUniqueName) return 'WorldItem Unique';
  if (entity.worldItemBaseName) return 'WorldItem Base';
  if (entity.renderName) return 'Render Component';
  if (entity.name) return 'Metadata Path';
  return 'Generated';
}

function getCategoryColor(category) {
  return CATEGORY_COLORS[category] || PALETTE.textMuted;
}

function getRarityInfo(rarity) {
  return RARITIES[rarity] || RARITIES[0];
}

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

function formatAddrHex(addr) {
  return `0x${(Number(addr) || 0).toString(16).toUpperCase()}`;
}

function syncLosCachePosition(player) {
  if (!player || !Number.isFinite(player.gridX) || !Number.isFinite(player.gridY)) return;
  if (!Number.isFinite(_losLastPlayerX) || !Number.isFinite(_losLastPlayerY)) {
    _losLastPlayerX = player.gridX;
    _losLastPlayerY = player.gridY;
    return;
  }
  if (Math.hypot(player.gridX - _losLastPlayerX, player.gridY - _losLastPlayerY) > PLAYER_MOVE_INVALIDATE_DIST) {
    _losCache.clear();
    _losLastPlayerX = player.gridX;
    _losLastPlayerY = player.gridY;
  }
}

function getCachedLoS(entity, now) {
  const key = entity?.address || entity?.id || 0;
  if (!key) return null;
  const cached = _losCache.get(key);
  return cached && now >= cached.at && now - cached.at < LOS_THROTTLE_MS ? cached : null;
}

function probeThrottledLoS(player, entity, now) {
  const cached = getCachedLoS(entity, now);
  if (cached) return cached;

  let inLineOfSight = false;
  let hasLineOfFire = false;
  const pgx = Math.floor(player.gridX);
  const pgy = Math.floor(player.gridY);
  const egx = Math.floor(entity.gridX);
  const egy = Math.floor(entity.gridY);
  const api = getRawApi();

  try {
    if (api && typeof api.isWithinLineOfSight === 'function') {
      inLineOfSight = Boolean(api.isWithinLineOfSight(pgx, pgy, egx, egy, 150));
    }
  } catch (_) {
    inLineOfSight = false;
  }

  try {
    if (api && typeof api.hasLineOfFire === 'function') {
      hasLineOfFire = Boolean(api.hasLineOfFire(pgx, pgy, egx, egy, 150));
    }
  } catch (_) {
    hasLineOfFire = false;
  }

  const key = entity.address || entity.id || 0;
  const snap = { inLineOfSight, hasLineOfFire, at: now };
  if (key) {
    if (_losCache.size >= LOS_CACHE_MAX) {
      const oldestKey = _losCache.keys().next().value;
      if (oldestKey !== undefined) _losCache.delete(oldestKey);
    }
    _losCache.set(key, snap);
  }
  return snap;
}

function sameEntityIdentity(a, b) {
  if (!a || !b) return false;
  if (a.address && b.address) return a.address === b.address;
  if (a.id != null && b.id != null && a.id !== 0 && b.id !== 0) return a.id === b.id;
  return false;
}

let _explorerAreaSub = null;

function isExplorerMemorySafe() {
  if (POE2Cache.inLoadingTransition) return false;
  const raw = getRawApi();
  if (raw && !isInGameMemorySafe(raw)) return false;
  const area = typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
  if (area && area.isLoaded === false) return false;
  return true;
}

let _eeTableSortMemo = { entities: null, colIdx: -1, asc: true, sorted: [] };
let _eeModsMemo = { entity: null, rareRows: [], modRows: [] };
let _eeBuffsMemo = { entity: null, rows: [] };

function resetExplorerAreaCaches() {
  _losCache.clear();
  _losCacheAreaKey = '';
  _losLastPlayerX = NaN;
  _losLastPlayerY = NaN;
  entities = [];
  selectedEntity = null;
  selectedFullEntity = null;
  selectedFullAddr = 0;
  selectedFullAt = 0;
  selectedLiveActor = null;
  selectedLiveFreeze = null;
  selectedComponents = null;
  selectedComponentsAddr = 0;
  _losPendingCount = 0;
  _eeTableSortMemo = { entities: null, colIdx: -1, asc: true, sorted: [] };
  _eeModsMemo = { entity: null, rareRows: [], modRows: [] };
  _eeBuffsMemo = { entity: null, rows: [] };
  _statListMemo = { entity: null, sq: '', loaded: false, itemRows: [], buffRows: [] };
  listDirty = true;
}

onSessionReset(() => {
  resetExplorerAreaCaches();
  lastEntityRefreshAt = 0;
});

function ensureExplorerAreaSub() {
  if (_explorerAreaSub || typeof POE2Cache.onAreaChange !== 'function') return;
  _explorerAreaSub = POE2Cache.onAreaChange(() => {
    resetExplorerAreaCaches();
  });
}

function teardownExplorerAreaSub() {
  if (typeof _explorerAreaSub === 'function') {
    try {
      _explorerAreaSub();
    } catch (_) {}
  } else if (_explorerAreaSub && typeof _explorerAreaSub.dispose === 'function') {
    try {
      _explorerAreaSub.dispose();
    } catch (_) {}
  }
  _explorerAreaSub = null;
}

function isOnlyCategoryEnabled(targetCat) {
  if (!categoryFilters[targetCat]) return false;
  for (const k in categoryFilters) {
    if (k !== targetCat && categoryFilters[k]) return false;
  }
  return true;
}

const _eeActorScratch = {};
const _eeFreezeScratch = {};

function refreshSelectedDetails(now, player) {
  if (!isExplorerMemorySafe()) return;
  if (!selectedEntity) {
    selectedFullEntity = null;
    selectedFullAddr = 0;
    selectedLiveActor = null;
    selectedLiveFreeze = null;
    selectedComponents = null;
    selectedComponentsAddr = 0;
    return;
  }
  const liveRow = entities.find((r) => sameEntityIdentity(r, selectedEntity));
  if (!liveRow) {
    selectedLiveActor = null;
    selectedLiveFreeze = null;
    return;
  }

  selectedEntity = liveRow;
  const addr = Number(liveRow.address) || 0;

  if (
    liveRow.hasPosition &&
    liveRow.distance < 150 &&
    player &&
    Number.isFinite(player.gridX) &&
    Number.isFinite(player.gridY)
  ) {
    const los = probeThrottledLoS(player, liveRow.entity, now);
    liveRow.inLineOfSight = los.inLineOfSight;
    liveRow.hasLineOfFire = los.hasLineOfFire;
    liveRow.losChecked = true;
  }

  if (addr === selectedFullAddr && now >= selectedFullAt && now - selectedFullAt < DETAIL_REFRESH_MS) return;
  selectedFullAddr = addr;
  selectedFullAt = now;

  try {
    const scanMaxDist =
      liveRow.hasPosition && Number.isFinite(liveRow.distance) && liveRow.distance < 400
        ? Math.max(40, Math.ceil(liveRow.distance + 25))
        : undefined;
    const detailOpts = {
      lightweight: false,
      includeTileEntities: quickFlags.tiles,
    };
    if (scanMaxDist) detailOpts.maxDistance = scanMaxDist;
    if (liveRow.category === 'Monsters') {
      detailOpts.type = 'Monster';
      if (quickFlags.alive || liveRow.entity?.isAlive === true) detailOpts.aliveOnly = true;
    } else if (liveRow.category === 'Items' && entityHasWorldItem(liveRow.entity) && !quickFlags.tiles) {
      detailOpts.type = 'Item';
    }
    const fullList = POE2Cache.getEntities(detailOpts) || [];
    const found = fullList.find((e) => sameEntityIdentity(e, liveRow));
    selectedFullEntity = found || liveRow.entity;
  } catch (_) {
    selectedFullEntity = liveRow.entity;
  }

  const actorPtr = Number(selectedFullEntity?.actorComponentPtr || liveRow.entity?.actorComponentPtr || 0);
  if (isExplorerMemorySafe() && isUserPtr(actorPtr)) {
    selectedLiveActor = readActorChannelState(getRawApi(), actorPtr, _eeActorScratch);
    selectedLiveFreeze = readActorFreezeBuildup(getRawApi(), actorPtr, _eeFreezeScratch);
  } else {
    selectedLiveActor = null;
    selectedLiveFreeze = null;
  }

  if (addr > 0 && addr !== selectedComponentsAddr) {
    selectedComponentsAddr = addr;
    selectedComponents = null;
  }
}

function passesEntityFilters(e, category, query) {
  if (categoryFilters[category] === false) return false;
  if (quickFlags.alive) {
    const isDead = e.isAlive === false || e.isDead === true || (e.healthMax > 0 && (e.healthCurrent ?? 1) <= 0);
    if (!e.isAlive || isDead) return false;
  }
  if (quickFlags.targetable && !e.isTargetable) return false;
  if (quickFlags.items && typeof e.rarity === 'undefined' && !entityHasWorldItem(e)) return false;
  if (!query) return true;
  const metaPath = e.baseEntityPath || e.name || e.path || '';
  const shortName = getShortName(metaPath, e);
  const addrStr = e.address ? `0x${e.address.toString(16).toLowerCase()}` : '';
  const hay =
    `${shortName} ${metaPath} ${e.renderName || ''} ${e.playerName || ''} ${e.worldItemBaseName || ''} ${e.worldItemUniqueName || ''} ${category} ${addrStr}`.toLowerCase();
  return hay.includes(query);
}

function updateEntities(force = false) {
  ensureExplorerAreaSub();
  if (!isExplorerMemorySafe()) return;
  const now = Date.now();
  tryLoadStatNamesInTick(now);

  if (!force && !listDirty && now >= lastEntityRefreshAt && now - lastEntityRefreshAt < ENTITY_REFRESH_MS) {
    return;
  }
  lastEntityRefreshAt = now;
  listDirty = false;

  try {
    const player = POE2Cache.getLocalPlayer();
    if (!player) {
      entities = [];
      return;
    }

    const area = typeof POE2Cache.getArea === 'function' ? POE2Cache.getArea() : null;
    const areaKey = `${area?.areaId || ''}:${area?.areaInstance || 0}`;
    if (areaKey !== _losCacheAreaKey) {
      _losCacheAreaKey = areaKey;
      _losCache.clear();
      _losLastPlayerX = NaN;
      _losLastPlayerY = NaN;
      _losPendingCount = 0;
      selectedEntity = null;
      selectedFullEntity = null;
      selectedFullAddr = 0;
      selectedFullAt = 0;
      selectedLiveActor = null;
      selectedLiveFreeze = null;
      selectedComponents = null;
      selectedComponentsAddr = 0;
      _eeTableSortMemo = { entities: null, colIdx: -1, asc: true, sorted: [] };
      _eeModsMemo = { entity: null, rareRows: [], modRows: [] };
      _eeBuffsMemo = { entity: null, rows: [] };
      _statListMemo = { entity: null, sq: '', loaded: false, itemRows: [], buffRows: [] };
    }

    syncLosCachePosition(player);

    const queryOpts = {
      lightweight: true,
      includeTileEntities: quickFlags.tiles,
    };
    if (isOnlyCategoryEnabled('Monsters')) {
      queryOpts.type = 'Monster';
      if (quickFlags.alive) queryOpts.aliveOnly = true;
    } else if (isOnlyCategoryEnabled('Items') && !quickFlags.tiles) {
      queryOpts.type = 'Item';
    }
    const allEntities = POE2Cache.getEntities(queryOpts);
    if (!allEntities || allEntities.length === 0) {
      entities = [];
      return;
    }

    const query = filterText.trim().toLowerCase();
    const hasPlayerPos = Number.isFinite(player.gridX) && Number.isFinite(player.gridY);
    const candidates = [];
    const n = allEntities.length;

    for (let i = 0; i < n; i++) {
      const e = allEntities[i];
      if (!e) continue;
      const metaPath = e.baseEntityPath || e.name || e.path || '';
      const category = getCategory(metaPath, e);
      if (!passesEntityFilters(e, category, query)) continue;

      const hasPos = Number.isFinite(e.gridX) && Number.isFinite(e.gridY);
      const dist = hasPos && hasPlayerPos ? Math.hypot(e.gridX - player.gridX, e.gridY - player.gridY) : 999999;
      if (quickFlags.los && (!hasPos || !hasPlayerPos || dist >= 150)) {
        continue;
      }
      candidates.push({ e, metaPath, category, hasPos, dist });
    }

    if (quickFlags.los && candidates.length > 1) {
      candidates.sort((a, b) => a.dist - b.dist);
    }

    const out = [];
    let losProbesUsed = 0;
    let losPending = 0;
    if (quickFlags.los && hasPlayerPos) {
      for (let i = 0; i < candidates.length && losProbesUsed < MAX_LOS_PROBES_PER_TICK; i++) {
        const c = candidates[i];
        if (!c.hasPos || c.dist >= 150) continue;
        const key = Number(c.e.address) || Number(c.e.id) || 0;
        if (key && !_losCache.has(key)) {
          probeThrottledLoS(player, c.e, now);
          losProbesUsed++;
        }
      }
    }
    for (let i = 0; i < candidates.length; i++) {
      const { e, metaPath, category, hasPos, dist } = candidates[i];
      let inLineOfSight = false;
      let hasLineOfFire = false;
      let losChecked = false;
      const cachedLos = getCachedLoS(e, now);
      if (cachedLos) {
        inLineOfSight = cachedLos.inLineOfSight;
        hasLineOfFire = cachedLos.hasLineOfFire;
        losChecked = true;
      } else if (quickFlags.los && hasPos && hasPlayerPos && dist < 150) {
        if (losProbesUsed < MAX_LOS_PROBES_PER_TICK) {
          const los = probeThrottledLoS(player, e, now);
          losProbesUsed++;
          inLineOfSight = los.inLineOfSight;
          hasLineOfFire = los.hasLineOfFire;
          losChecked = true;
        } else {
          losPending++;
        }
      }

      if (quickFlags.los && (!losChecked || !inLineOfSight)) {
        continue;
      }

      out.push({
        entity: e,
        address: e.address || 0,
        id: e.id || 0,
        name: metaPath,
        category,
        shortName: getShortName(metaPath, e),
        distance: dist,
        hasPosition: hasPos,
        inLineOfSight,
        hasLineOfFire,
        losChecked,
      });
    }

    _losPendingCount = losPending;
    entities = out;
    refreshSelectedDetails(now, player);
  } catch (e) {
    console.error('Entity Explorer update error:', e);
  }
}

function resolveEntityUniqueDisplay(entity) {
  const artKey = String(entity?.worldItemUniqueName || '').trim();
  if (!artKey) return '';
  const hits = resolveUniqueByArtKey(artKey);
  if (Array.isArray(hits) && hits.length > 0) return hits.join(' / ');
  return artKey;
}

function formatModFieldValue(v) {
  if (v === undefined || v === null) return '';
  if (typeof v === 'bigint') return `0x${v.toString(16)}`;
  if (Array.isArray(v)) {
    return v
      .map((entry) => {
        if (entry && typeof entry === 'object') {
          const nm = String(entry.displayName || entry.name || entry.text || '').trim();
          const vals = Array.isArray(entry.statValues)
            ? entry.statValues
            : entry.value0 !== undefined
              ? [entry.value0, ...(entry.value1 !== undefined ? [entry.value1] : [])]
              : [];
          if (nm) return vals.length > 0 ? `${nm}(${vals.join(',')})` : nm;
          try {
            return JSON.stringify(entry, (_k, val) => (typeof val === 'bigint' ? `0x${val.toString(16)}` : val));
          } catch (_) {
            return String(entry);
          }
        }
        return String(entry);
      })
      .join(', ');
  }
  if (typeof v === 'object') {
    try {
      return JSON.stringify(v, (_k, val) => (typeof val === 'bigint' ? `0x${val.toString(16)}` : val));
    } catch (_) {
      return String(v);
    }
  }
  return String(v);
}

function buildEntityJsonSnapshot(row, entity) {
  const uniqueDisplay = resolveEntityUniqueDisplay(entity);
  const safe = {
    shortName: row.shortName,
    category: row.category,
    path: row.name,
    address: formatAddrHex(entity.address),
    id: entity.id || 0,
    entityType: entity.entityType || null,
    entitySubtype: entity.entitySubtype || null,
    distance: row.hasPosition ? Number(row.distance.toFixed(2)) : null,
    grid: row.hasPosition ? [entity.gridX, entity.gridY] : null,
    world: row.hasPosition ? [entity.worldX ?? 0, entity.worldY ?? 0, entity.worldZ ?? 0] : null,
    health: entity.healthMax !== undefined ? [entity.healthCurrent ?? 0, entity.healthMax] : null,
    es: entity.esMax ? [entity.esCurrent ?? 0, entity.esMax] : null,
    rarity: entity.worldItemRarity ?? entity.rarity ?? null,
    uniqueDisplayName: uniqueDisplay || undefined,
    identified: entity.worldItemIdentified ?? entity.mods?.identified ?? undefined,
    unidentifiedTier: entity.worldItemUnidentifiedTier ?? entity.mods?.unidentifiedTier ?? undefined,
    isAlive: entity.isAlive ?? null,
    isTargetable: entity.isTargetable ?? null,
    rareMods: Array.isArray(entity.rareMods) ? entity.rareMods : undefined,
    buffsCount: Array.isArray(entity.buffs) ? entity.buffs.length : (entity.buffsCount ?? 0),
  };
  return JSON.stringify(safe, (_k, val) => (typeof val === 'bigint' ? '0x' + val.toString(16) : val), 2);
}

function drawDetailsSummary(row, entity, isDespawned) {
  const addrHex = formatAddrHex(entity.address);
  if (isEmbeddedWindowMode()) {
    drawWrappedColored(PALETTE.goldBright, escImGui(row.shortName || '<unnamed>'));
    ImGui.textDisabled(escImGui(`Source: ${getNameSource(entity)}`));
  } else {
    ImGui.textColored(PALETTE.goldBright, escImGui(row.shortName || '<unnamed>'));
    ImGui.sameLine();
    ImGui.textDisabled(escImGui(`(${getNameSource(entity)})`));
  }

  if (
    uiButton(ImGui, 'Copy Path##ee_cp_path', {
      variant: 'secondary',
      tone: 'gold',
      compact: true,
      tooltip: 'Copy full metadata path.',
    })
  ) {
    copyTextSafe(row.name || row.shortName || '', 'Copied Path');
  }
  ImGui.sameLine(0, 5);
  if (
    uiButton(ImGui, 'Copy Addr##ee_cp_addr', {
      variant: 'secondary',
      tone: 'cyan',
      compact: true,
      tooltip: 'Copy hex entity address.',
    })
  ) {
    copyTextSafe(addrHex, 'Copied Address');
  }
  ImGui.sameLine(0, 5);
  if (
    uiButton(ImGui, 'Copy JSON##ee_cp_json', {
      variant: 'secondary',
      tone: 'emerald',
      compact: true,
      tooltip: 'Copy structured entity summary JSON.',
    })
  ) {
    copyTextSafe(buildEntityJsonSnapshot(row, entity), 'Copied Entity JSON');
  }

  ImGui.spacing();
  const rows = [
    ['Category / Type', `${row.category}${entity.entityType ? ` (${entity.entityType})` : ''}`, 'cyan'],
    ['Address / ID', `${addrHex}  #${entity.id || 0}`, 'gold'],
  ];
  if (row.name) rows.push(['Metadata Path', row.name, 'muted']);
  if (entity.playerName) rows.push(['Character', entity.playerName, 'ok']);
  if (entity.renderName) rows.push(['Render Name', entity.renderName, 'info']);
  if (entity.entitySubtype && entity.entitySubtype !== 'None' && entity.entitySubtype !== 'Unidentified') {
    rows.push(['Subtype', entity.entitySubtype, 'amber']);
  }
  if (row.hasPosition && row.distance < 999990) {
    const losLabel = isDespawned
      ? 'Despawned'
      : row.losChecked
        ? `LoS:${row.inLineOfSight ? 'Yes' : 'No'} / LoF:${row.hasLineOfFire ? 'Yes' : 'No'}`
        : row.distance >= 150
          ? 'Too far (>150u)'
          : 'Pending';
    rows.push(['Dist / Visibility', `${row.distance.toFixed(1)}u  (${losLabel})`, row.inLineOfSight ? 'ok' : 'warn']);
  }
  infoCard(ImGui, isDespawned ? 'Entity Summary (Despawned)' : 'Entity Summary', rows, {
    id: 'ee_det_summary',
    tone: isDespawned ? 'warn' : 'cyan',
  });
}

function drawDetailsPosition(row, entity) {
  withAccordion(ImGui, 'ee_acc_pos', 'Position & Render', { tone: 'emerald', defaultOpen: true }, () => {
    if (row.hasPosition) {
      ImGui.text(`Grid: (${(Number(entity.gridX) || 0).toFixed(1)}, ${(Number(entity.gridY) || 0).toFixed(1)})`);
      ImGui.text(
        `World: (${(Number(entity.worldX) || 0).toFixed(1)}, ${(Number(entity.worldY) || 0).toFixed(1)}, ${(Number(entity.worldZ) || 0).toFixed(1)})`
      );
      if (entity.terrainHeight !== undefined) {
        ImGui.text(`Terrain Height: ${(Number(entity.terrainHeight) || 0).toFixed(2)}`);
      }
      if (entity.rotationX !== undefined) {
        ImGui.text(
          `Rotation: (${(Number(entity.rotationX) || 0).toFixed(2)}, ${(Number(entity.rotationY) || 0).toFixed(2)}, ${(Number(entity.rotationZ) || 0).toFixed(2)})`
        );
      }
      if (entity.boundsX !== undefined || entity.boundsY !== undefined || entity.boundsZ !== undefined) {
        ImGui.textDisabled(
          `Bounds: X=${(Number(entity.boundsX) || 0).toFixed(2)} Y=${(Number(entity.boundsY) || 0).toFixed(2)} Z=${(Number(entity.boundsZ) || 0).toFixed(2)}`
        );
      }
    } else {
      ImGui.textDisabled('No Render Component');
    }
    if ((entity.legacyGridX || 0) !== 0 || (entity.legacyGridY || 0) !== 0) {
      ImGui.textColored(
        PALETTE.amber,
        `Positioned Grid: (${(Number(entity.legacyGridX) || 0).toFixed(1)}, ${(Number(entity.legacyGridY) || 0).toFixed(1)})`
      );
    }
  });
}

function drawVitalLine(label, cur, max, col) {
  const c = Number(cur) || 0;
  const m = Number(max) || 0;
  const pct = m > 0 ? Math.round((c / m) * 100) : 0;
  ImGui.text(escImGui(`${label}:`));
  ImGui.sameLine();
  ImGui.textColored(col, `${c}/${m} (${pct}%%)`);
}

function drawDetailsLifeAndStatus(entity) {
  if (entity.healthMax !== undefined) {
    withAccordion(ImGui, 'ee_acc_life', 'Life & Resources', { tone: 'crimson', defaultOpen: true }, () => {
      const hpCur = Number(entity.healthCurrent) || 0;
      const hpMax = Number(entity.healthMax) || 0;
      const isLiving = entity.isAlive !== false && entity.isDead !== true && !(hpMax > 0 && hpCur <= 0);
      statusBadge(ImGui, isLiving ? 'ALIVE' : 'DEAD', isLiving ? 'ok' : 'err');
      const hpCol = !isLiving
        ? PALETTE.textMuted
        : hpCur < hpMax * 0.3
          ? PALETTE.crimson
          : hpCur < hpMax * 0.7
            ? PALETTE.amber
            : PALETTE.emerald;
      drawVitalLine('Health', hpCur, hpMax, hpCol);
      if (Number(entity.esMax) > 0) drawVitalLine('Energy Shield', entity.esCurrent, entity.esMax, PALETTE.cyan);
      if (Number(entity.manaMax) > 0) drawVitalLine('Mana', entity.manaCurrent, entity.manaMax, PALETTE.cyan);
      if (Number(entity.rageMax) > 0) drawVitalLine('Rage', entity.rageCurrent, entity.rageMax, PALETTE.amber);
    });
  }

  if (entity.level !== undefined) {
    withAccordion(ImGui, 'ee_acc_player', 'Character / Level', { tone: 'emerald' }, () => {
      if (entity.playerName) ImGui.text(escImGui(`Character Name: ${entity.playerName}`));
      ImGui.text(`Level: ${entity.level}`);
      ImGui.text(`Experience: ${entity.xp ?? 0}`);
    });
  }

  const hasGround = Boolean(entity.groundEffectName);
  const hasImmunity = Boolean(
    entity.cannotBeDamaged ||
    entity.isHiddenMonster ||
    entity.cannotBeDamagedOutsideRadius ||
    entity.cannotBeDamagedByNonPlayer ||
    hasGround
  );
  if (entity.isTargetable !== undefined || hasImmunity || entity.reaction !== undefined) {
    withAccordion(ImGui, 'ee_acc_flags', 'Targetable, Faction & Immunities', { tone: 'amber' }, () => {
      if (entity.isTargetable !== undefined) {
        ImGui.text(
          `Targetable: ${entity.isTargetable ? 'Yes' : 'No'} | Highlight: ${entity.isHighlightable ? 'Yes' : 'No'} | Hidden: ${entity.hiddenFromPlayer ? 'Yes' : 'No'}`
        );
      }
      if (entity.reaction !== undefined) {
        const reactions = ['Neutral', 'Friendly', 'Enemy', 'Unknown'];
        const rCols = [PALETTE.textSecondary, PALETTE.emerald, PALETTE.crimson, PALETTE.textMuted];
        const rLabel = reactions[entity.reaction] || `Unknown (${entity.reaction})`;
        ImGui.textColored(rCols[entity.reaction] || rCols[3], `Reaction: ${rLabel}`);
      }
      if (entity.cannotBeDamaged) statusBadge(ImGui, 'CANNOT BE DAMAGED', 'err');
      if (entity.isHiddenMonster) statusBadge(ImGui, 'HIDDEN MONSTER', 'warn');
      if (entity.cannotBeDamagedOutsideRadius) statusBadge(ImGui, 'PROXIMITY IMMUNE', 'gold');
      if (entity.cannotBeDamagedByNonPlayer) statusBadge(ImGui, 'NON-PLAYER IMMUNE', 'violet');
      if (hasGround) ImGui.textColored(PALETTE.cyan, escImGui(`Ground Effect: ${entity.groundEffectName}`));
    });
  }
}

function drawDetailsItemAndChest(entity) {
  if (entity.rarity !== undefined || entityHasWorldItem(entity)) {
    withAccordion(ImGui, 'ee_acc_item', 'Item Properties', { tone: 'violet' }, () => {
      if (entity.worldItemUniqueName) {
        const resolved = resolveEntityUniqueDisplay(entity);
        const label =
          resolved && resolved !== entity.worldItemUniqueName
            ? `Unique: ${resolved} (${entity.worldItemUniqueName})`
            : `Unique: ${entity.worldItemUniqueName}`;
        drawWrappedColored(PALETTE.amber, escImGui(label));
      }
      if (entity.worldItemDisplayName) {
        ImGui.textColored(PALETTE.goldBright, escImGui(`Display Name: ${entity.worldItemDisplayName}`));
      }
      if (entity.worldItemBaseName) ImGui.text(escImGui(`Base Type: ${entity.worldItemBaseName}`));
      const itemRarity = entity.worldItemRarity !== undefined ? entity.worldItemRarity : entity.rarity;
      if (itemRarity !== undefined) {
        const rInfo = getRarityInfo(itemRarity);
        ImGui.textColored(rInfo.color, `Rarity: ${rInfo.name}`);
      }
      const unidTier = Number(entity.worldItemUnidentifiedTier ?? entity.mods?.unidentifiedTier ?? 0) || 0;
      const ident = entity.worldItemIdentified ?? entity.mods?.identified;
      if (ident !== undefined) {
        statusBadge(ImGui, ident ? 'IDENTIFIED' : 'UNIDENTIFIED', ident ? 'muted' : 'warn');
        if (!ident && unidTier > 0) {
          ImGui.sameLine(0, 6);
          statusBadge(ImGui, `TIER ${unidTier}`, unidTier >= 4 ? 'gold' : 'cyan');
        }
      } else if (unidTier > 0) {
        statusBadge(ImGui, `UNID TIER ${unidTier}`, unidTier >= 4 ? 'gold' : 'cyan');
      }
      if (entity.worldItemGridWidth && entity.worldItemGridHeight) {
        ImGui.text(`Grid Size: ${entity.worldItemGridWidth}x${entity.worldItemGridHeight}`);
      }
      if (entity.worldItemStackSize > 0) ImGui.text(`Stack Size: ${entity.worldItemStackSize}`);
      if (entityHasWorldItem(entity)) statusBadge(ImGui, 'DROPPED ITEM', 'ok');
    });
  }

  if (entity.chestIsOpened !== undefined) {
    withAccordion(ImGui, 'ee_acc_chest', 'Chest', { tone: 'gold' }, () => {
      statusBadge(ImGui, entity.chestIsOpened ? 'OPENED' : 'CLOSED', entity.chestIsOpened ? 'muted' : 'ok');
      if (entity.chestIsStrongbox) {
        ImGui.sameLine();
        statusBadge(ImGui, 'STRONGBOX', 'warn');
      }
    });
  }
}

function formatActiveSkillLine(sk) {
  if (!sk || typeof sk !== 'object') return String(sk ?? 'Unknown Skill');
  const typeNum = Number(sk.typeId);
  const typeHex = Number.isFinite(typeNum) && typeNum !== 0 ? `0x${(typeNum >>> 0).toString(16)}` : '';
  const baseName =
    sk.resolvedName || sk.skillName || sk.name || sk.skillType || (typeHex ? `Skill_${typeHex}` : 'Skill');
  const tags = [];
  if (typeHex) tags.push(typeHex);
  if (sk.skillSlot !== undefined && sk.skillSlot !== null) tags.push(`slot=${sk.skillSlot}`);
  if (sk.weaponSet !== undefined && sk.weaponSet !== null) tags.push(`WS${sk.weaponSet}`);
  if (Number(sk.skillLevel) > 0) tags.push(`Lv${sk.skillLevel}`);
  return tags.length ? `${baseName} [${tags.join(' ')}]` : String(baseName);
}

function drawWrappedColored(col, text) {
  if (typeof ImGui.textWrapped === 'function') {
    const hasPush =
      col &&
      typeof ImGui.pushStyleColor === 'function' &&
      typeof ImGui.popStyleColor === 'function' &&
      ImGui.Col?.Text !== undefined;
    if (hasPush) ImGui.pushStyleColor(ImGui.Col.Text, col);
    try {
      ImGui.textWrapped(text);
    } finally {
      if (hasPush) ImGui.popStyleColor(1);
    }
    return;
  }
  if (col) ImGui.textColored(col, text);
  else ImGui.text(text);
}

function getMemoizedModsForEntity(entity) {
  if (_eeModsMemo.entity === entity) return _eeModsMemo;
  const allMods = extractEntityModStrings(entity);
  const modsObj = entity.mods && typeof entity.mods === 'object' && !Array.isArray(entity.mods) ? entity.mods : null;
  const rareRows = [];
  const seenMods = new Set();
  for (let i = 0; i < allMods.length; i++) {
    const rawMod = String(allMods[i] || '');
    if (!rawMod || seenMods.has(rawMod)) continue;
    seenMods.add(rawMod);
    const info = classifyMonsterAffix(rawMod);
    if (info && info.tier >= MONSTER_AFFIX_TIERS.DEADLY) {
      rareRows.push({ badge: 'DEADLY', tone: 'err', col: PALETTE.crimson, text: escImGui(`${info.name} [${rawMod}]`) });
    } else if (info && info.tier >= MONSTER_AFFIX_TIERS.NOTABLE) {
      rareRows.push({ badge: 'NOTABLE', tone: 'warn', col: PALETTE.amber, text: escImGui(`${info.name} [${rawMod}]`) });
    } else {
      const disp = info && info.name && info.name !== rawMod ? `${info.name} [${rawMod}]` : rawMod;
      rareRows.push({ badge: '', tone: '', col: PALETTE.gold, text: escImGui(`- ${disp}`) });
    }
  }
  const modRows = [];
  if (modsObj) {
    const keys = Object.keys(modsObj);
    for (let i = 0; i < keys.length && i < 20; i++) {
      const k = keys[i];
      if (k === 'explicitMods' || k === 'implicitMods' || k === 'enchantMods') continue;
      const v = modsObj[k];
      if (v === undefined || v === null) continue;
      const valStr = formatModFieldValue(v);
      modRows.push(escImGui(`${k}: ${valStr.slice(0, 120)}`));
    }
  }
  _eeModsMemo = { entity, rareRows, modRows };
  return _eeModsMemo;
}

function drawDetailsModsAndActor(entity, isDespawned = false) {
  const memo = getMemoizedModsForEntity(entity);
  if (memo.rareRows.length > 0 || memo.modRows.length > 0) {
    withAccordion(
      ImGui,
      'ee_acc_mods',
      'Mods & Affixes',
      { tone: 'gold', badge: memo.rareRows.length || undefined },
      () => {
        for (let i = 0; i < memo.rareRows.length; i++) {
          const mr = memo.rareRows[i];
          if (mr.badge) {
            statusBadge(ImGui, mr.badge, mr.tone);
            ImGui.sameLine(0, 6);
          }
          drawWrappedColored(mr.col, mr.text);
        }
        for (let i = 0; i < memo.modRows.length; i++) {
          drawWrappedColored(PALETTE.textMuted, memo.modRows[i]);
        }
      }
    );
  }

  const canLiveRead = !isDespawned && isExplorerMemorySafe();
  const liveActor = canLiveRead ? selectedLiveActor : null;
  const liveFreeze = canLiveRead ? selectedLiveFreeze : null;
  const actId = entity.currentActionId ?? entity.actionId;
  const actName = entity.actionSkillName || entity.currentActionName || entity.actionName || '';
  const hasActState =
    entity.hasActiveAction !== undefined ||
    entity.isAnimationPlaying !== undefined ||
    entity.isAttacking !== undefined ||
    entity.isMoving !== undefined;
  const hasActor =
    Boolean(liveActor) ||
    Boolean(liveFreeze && liveFreeze.isValid) ||
    Boolean(entity.animationName) ||
    actId !== undefined ||
    Boolean(actName) ||
    hasActState ||
    (Array.isArray(entity.activeSkills) && entity.activeSkills.length > 0);
  if (hasActor) {
    withAccordion(ImGui, 'ee_acc_actor', 'Actor & Animation', { tone: 'cyan' }, () => {
      if (entity.animationName) drawWrappedColored(null, escImGui(`Animation: ${entity.animationName}`));
      if (actId !== undefined || actName) {
        drawWrappedColored(null, escImGui(`Action ID: ${actId !== undefined ? actId : '-'} (${actName || '-'})`));
      }
      if (liveActor) {
        const flagsHex = `0x${(liveActor.actionFlags >>> 0).toString(16).toUpperCase()}`;
        drawWrappedColored(
          null,
          escImGui(
            `Live Actor (+0x8D0): animId=${liveActor.animId} | flags=${flagsHex} | UsingAbility=${liveActor.isUsingAbility ? 'Y' : 'N'} Moving=${liveActor.isMoving ? 'Y' : 'N'} Dead=${liveActor.isDead ? 'Y' : 'N'}`
          )
        );
      }
      if (liveFreeze && liveFreeze.isValid) {
        const primedTag = liveFreeze.primed ? ' [PRIMED]' : '';
        drawWrappedColored(
          null,
          escImGui(
            `Freeze / Poise (+0x510): ${liveFreeze.current} / ${liveFreeze.threshold} (${liveFreeze.buildupPct}%)${primedTag}`
          )
        );
      }
      if (hasActState) {
        const activeNow = Boolean(entity.hasActiveAction ?? entity.isAttacking ?? liveActor?.isUsingAbility ?? false);
        const animNow = Boolean(entity.isAnimationPlaying ?? entity.isMoving ?? liveActor?.isMoving ?? false);
        ImGui.text(`Active Action: ${activeNow ? 'Yes' : 'No'} | Anim Playing: ${animNow ? 'Yes' : 'No'}`);
      }
      if (Array.isArray(entity.activeSkills) && entity.activeSkills.length > 0) {
        ImGui.textDisabled(`Active Skills (${entity.activeSkills.length}):`);
        for (let i = 0; i < entity.activeSkills.length && i < 12; i++) {
          const sk = entity.activeSkills[i];
          drawWrappedColored(null, escImGui(`  - ${formatActiveSkillLine(sk)}`));
        }
      }
    });
  }
}

function getMemoizedBuffRows(entity, list) {
  if (_eeBuffsMemo.entity === entity) return _eeBuffsMemo.rows;
  const rows = [];
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    if (!b) continue;
    const disp = getBuffDisplayName(b.name || 'buff');
    const tLeft = Number(b.timeLeft) || 0;
    const tTot = Number(b.totalTime) || 0;
    const charges = Number(b.charges) || 0;
    const metaParts = [];
    if (tLeft > 0 && tLeft < 100000) metaParts.push(`${tLeft.toFixed(1)}/${tTot.toFixed(1)}s`);
    if (charges > 0) metaParts.push(`x${charges}`);
    if (b.buffType !== undefined) metaParts.push(`type=${b.buffType}`);
    if (b.sourceId) metaParts.push(`src=#${b.sourceId}`);
    if (typeof b.flaskSlot === 'number' && b.flaskSlot >= 0 && b.flaskSlot < 5) {
      metaParts.push(`flask=${b.flaskSlot + 1}`);
    }
    rows.push({
      isDebuff: b.buffType === 2 || b.buffType === 5,
      disp: escImGui(disp),
      meta: escImGui(`  ${b.name || ''}${metaParts.length ? ' | ' + metaParts.join(', ') : ''}`),
    });
  }
  _eeBuffsMemo = { entity, rows };
  return rows;
}

function drawDetailsBuffs(entity) {
  const list = Array.isArray(entity.buffs) ? entity.buffs : [];
  const count = entity.buffsCount ?? list.length;
  if (entity.buffsCount === undefined && list.length === 0) return;

  withAccordion(ImGui, 'ee_acc_buffs', 'Buffs & Effects', { tone: 'emerald', badge: count }, () => {
    if (list.length === 0) {
      ImGui.textDisabled(`Count: ${count} (buff array empty)`);
      return;
    }
    const rows = getMemoizedBuffRows(entity, list);
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      ImGui.textColored(r.isDebuff ? PALETTE.crimson : PALETTE.emerald, r.disp);
      drawWrappedColored(PALETTE.textDim, r.meta);
    }
  });
}

function drawDetailsStats(entity) {
  const itemStats = Array.isArray(entity.statsFromItems) ? entity.statsFromItems : [];
  const buffStats = Array.isArray(entity.statsFromBuffs) ? entity.statsFromBuffs : [];
  if (entity.currentWeaponIndex === undefined && itemStats.length === 0 && buffStats.length === 0) return;

  withAccordion(
    ImGui,
    'ee_acc_stats',
    'Entity Stats',
    { tone: 'gold', badge: itemStats.length + buffStats.length, defaultOpen: false },
    () => {
      _statLoadRequested = true;
      if (entity.currentWeaponIndex !== undefined) {
        ImGui.text(`Weapon Set: ${(Number(entity.currentWeaponIndex) || 0) + 1}`);
      }
      const statSearch = uiSearchBox(ImGui, '##ee_stat_search', statFilterText, 'Filter stats by name or ID...');
      if (statSearch.changed) statFilterText = statSearch.value;
      const sq = statFilterText.trim().toLowerCase();
      if (_statListMemo.entity !== entity || _statListMemo.sq !== sq || _statListMemo.loaded !== statNamesLoaded) {
        const buildFormatted = (list) => {
          const out = [];
          for (let i = 0; i < list.length && out.length < 100; i++) {
            const st = list[i];
            if (!st) continue;
            const nm = getStatName(st.key);
            if (sq && !nm.toLowerCase().includes(sq) && !String(st.key).includes(sq)) continue;
            out.push(`  ${escImGui(nm)} (#${st.key}): ${st.value}`);
          }
          return out;
        };
        _statListMemo = {
          entity,
          sq,
          loaded: statNamesLoaded,
          itemRows: buildFormatted(itemStats),
          buffRows: buildFormatted(buffStats),
        };
      }

      const renderMemoList = (title, rawLen, rows) => {
        if (!rawLen) return;
        ImGui.textColored(PALETTE.gold, `${title} (${rawLen})`);
        for (let i = 0; i < rows.length; i++) {
          drawWrappedColored(null, rows[i]);
        }
      };

      if (itemStats.length > 0 || buffStats.length > 0) {
        renderMemoList('Item / Base Stats', itemStats.length, _statListMemo.itemRows);
        renderMemoList('Buff Stats', buffStats.length, _statListMemo.buffRows);
      } else {
        ImGui.textDisabled('No item or buff stats reported.');
      }
    }
  );
}

function drawDetailsComponents(entity, isDespawned = false) {
  const addr = Number(entity?.address) || 0;
  if (!addr) return;
  const canLiveRead = !isDespawned && isExplorerMemorySafe() && isUserPtr(addr);
  withAccordion(ImGui, 'ee_acc_comps', 'Native Components (dumpEntityComponents)', { tone: 'violet' }, () => {
    if (
      uiButton(ImGui, 'Read Components##ee_dump_comp', {
        variant: 'secondary',
        tone: 'violet',
        compact: true,
        disabled: !canLiveRead,
        tooltip: canLiveRead
          ? 'Calls poe2.dumpEntityComponents(entityAddr) once on demand.'
          : 'Disabled while entity is despawned or area is loading.',
      })
    ) {
      if (canLiveRead) {
        try {
          const api = getRawApi();
          if (api && typeof api.dumpEntityComponents === 'function') {
            selectedComponents = api.dumpEntityComponents(addr) || {};
            selectedComponentsAddr = addr;
          }
        } catch (_) {
          selectedComponents = {};
        }
      }
    }
    if (selectedComponents && selectedComponentsAddr === addr) {
      const names = Object.keys(selectedComponents);
      ImGui.textDisabled(`${names.length} component(s):`);
      for (let i = 0; i < names.length; i++) {
        const nm = names[i];
        drawWrappedColored(null, escImGui(`  ${nm}: ${formatAddrHex(selectedComponents[nm])}`));
      }
    }
  });
}

function drawEntityDetails(row, isDespawned) {
  const entity =
    (!isDespawned && selectedFullEntity && sameEntityIdentity(selectedFullEntity, row)
      ? selectedFullEntity
      : row.entity) || row;
  drawDetailsSummary(row, entity, isDespawned);
  ImGui.spacing();
  drawDetailsPosition(row, entity);
  drawDetailsLifeAndStatus(entity);
  drawDetailsItemAndChest(entity);
  drawDetailsModsAndActor(entity, isDespawned);
  drawDetailsBuffs(entity);
  drawDetailsStats(entity);
  drawDetailsComponents(entity, isDespawned);
}

function drawFiltersSection() {
  withAccordion(ImGui, 'ee_acc_filters', 'Filters & Categories', { tone: 'cyan', defaultOpen: true }, () => {
    const srch = uiSearchBox(
      ImGui,
      '##ee_entity_search',
      filterText,
      'Search entities by name, metadata path, renderName, category, or hex address...'
    );
    if (srch.changed) {
      filterText = srch.value;
      listDirty = true;
    }

    const qRes = uiChipGroup(ImGui, 'ee_quick_chips', QUICK_FILTER_CHIPS, quickFlags, { multi: true, tone: 'gold' });
    if (qRes.changed) listDirty = true;

    const cRes = uiChipGroup(ImGui, 'ee_cat_chips', CATEGORY_CHIPS, categoryFilters, { multi: true, tone: 'cyan' });
    if (cRes.changed) listDirty = true;
  });
}

function drawEntityRowTags(entity) {
  let drew = false;
  if (entity.healthMax !== undefined && entity.healthMax > 0) {
    const hpCur = entity.healthCurrent ?? 0;
    const isLiving = entity.isAlive !== false && entity.isDead !== true && hpCur > 0;
    const hpCol = !isLiving
      ? PALETTE.textMuted
      : hpCur < entity.healthMax * 0.3
        ? PALETTE.crimson
        : hpCur < entity.healthMax * 0.7
          ? PALETTE.amber
          : PALETTE.emerald;
    ImGui.textColored(hpCol, `${hpCur}/${entity.healthMax}`);
    drew = true;
  }
  const hasImm =
    entity.cannotBeDamaged ||
    entity.isHiddenMonster ||
    entity.cannotBeDamagedOutsideRadius ||
    entity.cannotBeDamagedByNonPlayer;
  if (hasImm) {
    if (drew) ImGui.sameLine(0, 4);
    statusBadge(ImGui, 'IMM', 'err');
    drew = true;
  }
  const rar = entity.worldItemRarity !== undefined ? entity.worldItemRarity : entity.rarity;
  if (rar !== undefined && rar > 0) {
    if (drew) ImGui.sameLine(0, 4);
    const rInfo = getRarityInfo(rar);
    ImGui.textColored(rInfo.color, `[${rInfo.name[0]}]`);
    drew = true;
  }
  if (!drew) ImGui.textDisabled('-');
}

function drawEntityTablePane(now) {
  if (!entities.length) {
    uiEmptyState(
      ImGui,
      'No Entities Match Filters',
      'Adjust category or quick filter chips, or enter an active area.',
      {
        id: 'ee_tbl_empty',
        icon: 'star',
      }
    );
    return;
  }

  const TF = ImGui.TableFlags;
  const TCF = ImGui.TableColumnFlags;
  const compactTbl = isEmbeddedWindowMode() || getEffectiveAvailWidth(ImGui, 460) < 460;
  const tblFlags =
    (TF?.Resizable ?? 0) |
    (TF?.RowBg ?? 0) |
    (TF?.BordersInnerH ?? 0) |
    (TF?.NoSavedSettings ?? 16) |
    (TF?.ScrollY ?? 33554432) |
    (compactTbl ? (TF?.ScrollX ?? 16777216) : 0) |
    (TF?.SizingStretchProp ?? 24576);
  const selFlags = ImGui.SelectableFlags?.SpanAllColumns ?? 2;

  withTable(ImGui, '##ee_entities_table', 5, tblFlags, 0, 0, () => {
    if (typeof ImGui.tableSetupScrollFreeze === 'function') {
      ImGui.tableSetupScrollFreeze(0, 1);
    }
    const sort = uiSortableTableHeader(
      ImGui,
      'ee_tbl_sort',
      [
        { id: 'name', label: 'Name', flags: TCF?.WidthStretch ?? 8 },
        { id: 'type', label: 'Category', flags: TCF?.WidthFixed ?? 16, width: compactTbl ? 62 : 78 },
        { id: 'distance', label: 'Dist', flags: TCF?.WidthFixed ?? 16, width: compactTbl ? 38 : 48 },
        { id: 'los', label: 'LoS', flags: TCF?.WidthFixed ?? 16, width: compactTbl ? 34 : 44 },
        { id: 'hp', label: 'HP / Tags', flags: TCF?.WidthFixed ?? 16, width: compactTbl ? 90 : 118 },
      ],
      null,
      { defaultColIdx: 2, defaultAsc: true }
    );

    let sorted;
    if (
      _eeTableSortMemo.entities === entities &&
      _eeTableSortMemo.colIdx === sort.colIdx &&
      _eeTableSortMemo.asc === sort.asc
    ) {
      sorted = _eeTableSortMemo.sorted;
    } else {
      sorted = sort.sort(entities, {
        name: (r) => r.shortName,
        type: (r) => r.category,
        distance: (r) => r.distance,
        los: (r) => (r.losChecked ? (r.inLineOfSight ? 0 : 1) : 2),
        hp: (r) => r.entity.healthMax || 0,
      });
      _eeTableSortMemo = { entities, colIdx: sort.colIdx, asc: sort.asc, sorted };
    }

    const visibleCount = Math.min(sorted.length, MAX_TABLE_ROWS);
    for (let idx = 0; idx < visibleCount; idx++) {
      const row = sorted[idx];
      const entity = row.entity;
      const isSelected = sameEntityIdentity(row, selectedEntity);

      ImGui.tableNextRow();

      ImGui.tableSetColumnIndex(0);
      const safeShort = rawDrawText(row.shortName || '<unnamed>').replace(/##/g, '#');
      const rowLabel = `${safeShort}##ee_row_${row.address || row.id || idx}_${idx}`;
      if (safeSelectable(ImGui, rowLabel, isSelected, selFlags)) {
        selectedEntity = row;
        selectedFullAt = 0;
      }

      ImGui.tableSetColumnIndex(1);
      ImGui.textColored(getCategoryColor(row.category), escImGui(row.category));

      ImGui.tableSetColumnIndex(2);
      if (row.hasPosition && row.distance < 999990) {
        ImGui.textColored(row.distance < 30 ? PALETTE.crimson : PALETTE.textSecondary, row.distance.toFixed(0));
      } else {
        ImGui.textDisabled('-');
      }

      ImGui.tableSetColumnIndex(3);
      const cached = row.losChecked ? row : getCachedLoS(entity, now);
      if (cached) {
        ImGui.textColored(
          cached.inLineOfSight ? PALETTE.emerald : PALETTE.crimson,
          cached.inLineOfSight ? 'Yes' : 'No'
        );
      } else {
        ImGui.textDisabled('-');
      }

      ImGui.tableSetColumnIndex(4);
      drawEntityRowTags(entity);
    }
  });
}

let _lastExplorerUiDrawAt = 0;

function onEnable() {
  enabled = true;
  ensureExplorerAreaSub();
}

function onTick() {
  enabled = true;
  if (typeof Plugins !== 'undefined' && typeof Plugins.isUiVisible === 'function' && !Plugins.isUiVisible()) {
    return;
  }
  const now = Date.now();
  if (_lastExplorerUiDrawAt === 0 || (now >= _lastExplorerUiDrawAt && now - _lastExplorerUiDrawAt > 1000)) {
    return;
  }
  updateEntities(false);
}

function onDrawUI() {
  if (typeof Plugins !== 'undefined' && typeof Plugins.isUiVisible === 'function' && !Plugins.isUiVisible()) {
    return;
  }

  const isPreviewOff = isEmbeddedWindowMode() && hasSuiteModule(PLUGIN_NAME) && !isSuiteModuleEnabled(PLUGIN_NAME);
  if (!isPreviewOff) {
    _lastExplorerUiDrawAt = Date.now();
    ensureExplorerAreaSub();
    if (isExplorerMemorySafe() && (lastEntityRefreshAt === 0 || listDirty)) {
      updateEntities(false);
    }
  }

  if (!isEmbeddedWindowMode()) {
    const winSize = { x: 900, y: 660 };
    const clampedPos = clampWindowToViewport(ImGui, { x: 220, y: 36 }, winSize);
    setStandaloneWindowHints(ImGui, { size: winSize, pos: clampedPos, cond: ImGui.Cond?.FirstUseEver ?? 4 });
  }

  withTheme(ImGui, () => {
    withWindow(ImGui, 'Entity Explorer', null, ImGui.WindowFlags.None, () => {
      const player = isExplorerMemorySafe() ? POE2Cache.getLocalPlayer() : null;
      if (!isEmbeddedWindowMode()) {
        gradientHeaderBar(ImGui, 'Entity Explorer & Inspector', {
          tone: 'gold',
          badge: POE2Cache.inLoadingTransition ? 'LOADING' : `${entities.length} ENTITIES`,
          badgeTone: POE2Cache.inLoadingTransition ? 'warn' : 'cyan',
        });
        const docked =
          typeof Plugins !== 'undefined' && typeof Plugins.isDocked === 'function' && Plugins.isDocked(PLUGIN_NAME);
        if (dockButton(ImGui, docked ? 'Undock' : 'Dock', docked)) {
          try {
            if (docked) Plugins.undock(PLUGIN_NAME);
            else Plugins.dock(PLUGIN_NAME);
          } catch (_) {}
        }
        ImGui.sameLine();
      }
      if (
        uiButton(ImGui, 'Refresh##ee_ref', {
          variant: 'secondary',
          tone: 'cyan',
          compact: true,
          disabled: isPreviewOff,
          tooltip: isPreviewOff ? 'Enable Entity Explorer to scan live entities.' : 'Force immediate entity rescan.',
        })
      ) {
        updateEntities(true);
      }
      uiHelpMarker(
        ImGui,
        'Entity scanning runs in throttled onTick(). LoS/LoF is probed only for the selected entity or budgeted <=8/tick when In LoS filter is active.',
        { sameLine: true }
      );

      ImGui.spacing();
      uiKpiStrip(ImGui, 'ee_kpi', [
        {
          label: 'Visible / Total',
          value: `${Math.min(entities.length, MAX_TABLE_ROWS)}/${entities.length}`,
          tone: 'cyan',
        },
        {
          label: 'Local Player',
          value: player ? player.playerName || player.name || 'In Game' : 'Offline',
          sub: player && Number.isFinite(player.gridX) ? `${Math.round(player.gridX)},${Math.round(player.gridY)}` : '',
          tone: player ? 'ok' : 'err',
        },
        {
          label: 'LoS Cache',
          value: String(_losCache.size),
          sub: quickFlags.los ? (_losPendingCount > 0 ? 'Scanning LoS...' : 'Filtered') : 'Lazy',
          tone: quickFlags.los ? 'amber' : 'muted',
        },
        {
          label: 'Stat DB',
          value: statNamesLoaded ? String(statNamesCount) : 'Lazy',
          tone: statNamesLoaded ? 'gold' : 'muted',
        },
      ]);

      ImGui.spacing();
      drawFiltersSection();
      gradientDivider(ImGui, { tone: 'gold', spacingY: 4 });

      const avail =
        typeof ImGui.getContentRegionAvail === 'function' ? ImGui.getContentRegionAvail() : { x: 860, y: 400 };
      const availW = Number(avail?.x) > 0 ? Number(avail.x) : 860;
      const stackVertical = isEmbeddedWindowMode() || availW < 680;
      const now = Date.now();

      const drawDetailsPaneBody = () => {
        if (!selectedEntity) {
          uiEmptyState(
            ImGui,
            'No Entity Selected',
            stackVertical
              ? 'Click any entity row above to inspect Render, Life, Mods, Actor, Buffs, Stats & Components.'
              : 'Click any entity row on the left to inspect Render, Life, Mods, Actor, Buffs, Stats & Components.',
            { id: 'ee_det_empty', icon: 'star' }
          );
          return;
        }
        const freshRow = entities.find((r) => sameEntityIdentity(r, selectedEntity));
        if (freshRow) {
          selectedEntity = freshRow;
          drawEntityDetails(freshRow, false);
        } else {
          withCard(ImGui, 'ee_despawn_warn', { tone: 'warn' }, () => {
            statusBadge(ImGui, 'DESPAWNED', 'warn');
            if (!stackVertical) ImGui.sameLine();
            drawWrappedColored(PALETTE.textDim, 'Showing last snapshot (no live raycasts or reads)');
          });
          drawEntityDetails(selectedEntity, true);
        }
      };

      if (stackVertical) {
        withChild(ImGui, 'EntityList', 0, 220, ImGui.ChildFlags?.Border ?? 1, 0, () => {
          drawEntityTablePane(now);
        });
        ImGui.spacing();
        withChild(ImGui, 'EntityDetails', 0, 280, ImGui.ChildFlags?.Border ?? 1, 0, drawDetailsPaneBody);
      } else {
        const leftW = Math.max(280, Math.floor(availW * 0.54));
        const leftChildFlags = (ImGui.ChildFlags?.Border ?? 1) | (ImGui.ChildFlags?.ResizeX ?? 4);
        withChild(ImGui, 'EntityList', leftW, 0, leftChildFlags, 0, () => {
          drawEntityTablePane(now);
        });
        ImGui.sameLine();
        withChild(ImGui, 'EntityDetails', 0, 0, ImGui.ChildFlags?.Border ?? 1, 0, drawDetailsPaneBody);
      }
    });
  });
}

function onDisable() {
  enabled = false;
  _lastExplorerUiDrawAt = 0;
  teardownExplorerAreaSub();
  resetExplorerAreaCaches();
  lastEntityRefreshAt = 0;
}

export const entityExplorerPlugin = {
  onEnable,
  onTick,
  onDrawUI,
  onDisable,
  _internal: {
    getCategory,
    formatActiveSkillLine,
    formatModFieldValue,
    resolveEntityUniqueDisplay,
    buildEntityJsonSnapshot,
    updateEntities,
    getCachedLoS,
    setQuickFlag: (k, v) => {
      quickFlags[k] = !!v;
      listDirty = true;
    },
    setSelectedEntity: (row) => {
      selectedEntity = row;
    },
    getState: () => ({
      enabled,
      entities: entities.slice(),
      losCacheSize: _losCache.size,
      statNamesLoaded,
      quickFlags: { ...quickFlags },
    }),
  },
};
