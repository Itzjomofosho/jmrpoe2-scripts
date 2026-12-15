function deepFreeze(obj) {
  if (obj && typeof obj === 'object' && !Object.isFrozen(obj)) {
    Object.freeze(obj);
    const keys = Object.keys(obj);
    for (let i = 0; i < keys.length; i++) {
      deepFreeze(obj[keys[i]]);
    }
  }
  return obj;
}

export const OFFSETS = deepFreeze({
  IGS: {
    AreaInstance: 0x290,
    UiRootStruct: 0x2f0,
    MouseOverHost: 0x2f0,
    MouseOverSub: 0x3f0,
    MouseOverEntity: 0xa8,
    InputState: 0x300,
    GameUi: 0x308,
    Camera: 0x328,
    UIHover: 0x338,
    UIHoverAlt: 0x340,
    MapManager: 0x4e0,
  },
  INPUT_STATE: {
    InputMode: 0x290,
  },
  MOUSE_OVER: {
    Sub: 0x3f0,
    Entity: 0xa8,
  },
  UI_HOVER: {
    ViewOff: 0x50,
    ItemPrimary: 0x4e0,
    ItemAlt: 0x4f8,
  },
  WORLD_ITEM: {
    InnerItem: 0x28,
  },
  DETAILS: {
    Path: 0x08,
  },
  INVENTORY_ITEM: {
    Entity: 0x00,
    SlotX: 0x08,
    SlotY: 0x0c,
    SlotEndX: 0x10,
    SlotEndY: 0x14,
    SlotId: 0x18,
  },
  BASE: {
    BaseData: 0x10,
    UniqueData: 0x18,
    BaseDataName: 0x30,
    UniqueArtPath: 0x08,
  },
  MODS: {
    Identified: 0x90,
    Rarity: 0x94,
    GenerationLevel: 0x240,
    RequiredLevel: 0x244,
    UnidentifiedTier: 0x248,
    Corrupted: 0x264,
    TwiceCorrupted: 0x265,
  },
  STACK: {
    DefPtr: 0x10,
    Count: 0x18,
    DefMaxSize: 0x28,
  },
  QUALITY: {
    Value: 0x18,
  },
  PASSIVE_TREE: {
    AllocVecBegin: 0x8a8,
    HopChain: [0x60, 0x40, 0xce0, 0x418],
    EntryStride: 4,
    AllocMax: 1024,
    CanvasSlot: 2,
    UiStateChains: [
      [0x3e0, 0x1b0],
      [0x3e8, 0x1c0],
      [0x3d8, 0x1a8],
      [0x3e0, 0x1b8],
    ],
    NodeInfoPtr055: 0x2c8,
    NodeSkillPtr055: 0x00,
    NodeInfoPtr: 0x2a0,
    NodeSkillPtr: 0x08,
    NodeGraphIdOff: 0x30,
  },
  AREA: {
    CurrentAreaLevel: 0x0cc,
    SanctumPlugin: 0xe0,
    ContentTags: 0x110,
    CurrentAreaHash: 0x12c,
    AreaStats: 0x148,
    MapMods: 0x168,
    GenerationSeed: 0x4cc,
    PlotRecordVec: 0x4d8,
    PlotRecordStride: 0x98,
    ServerData: 0x5c8,
    LocalPlayer: 0x5e8,
    AwakeMap: 0x750,
    SleepingMap: 0x760,
    TerrainMetadata: 0x940,
  },
  SERVER_DATA: {
    PlayerVec: 0x48,
    PassiveRoot: 0x60,
    QuestFlagOwnerSet: 0x188,
    QuestFlagSetChunks: 0x250,
    QuestFlagChunkStride: 9,
    QuestFlagChunkMaxCount: 256,
    QuestFlagLastChunk: 112,
    PlayerInventories: 0x320,
    League: 0x22e0,
    MinimapIconsVec: 0x2348,
    MinimapIconStride: 0xb8,
    ExplosiveCtrl: 0x2730,
    Gold: 0x3c58,
  },
  UI_ROOT: {
    ChatParent: 0x668,
    RightPanel: 0x748,
    PassiveTree: 0x770,
    SkillsPanel: 0x798,
    WorldMap: 0x7c8,
    ChatActiveMask: 0x40000,
  },
  UI: {
    Self: 0x08,
    ChildrenFirst: 0x10,
    ChildrenLast: 0x18,
    ControlName: 0x98,
    ControlNameV112: 0x398,
    Parent: 0xb8,
    RelativePos: 0x100,
    Flags: 0x168,
    VisibleBit: 0x0b,
    Size: 0x270,
    StdWString: 0x358,
    StdWStringAlt: 0x3e0,
    TextElement: 0x490,
  },
  ATLAS_NODE: {
    EndgameMapsRow: 0x310,
    WorldAreasRow: 0x320,
    AtlasRow: 0x338,
    EndgameMapsLogbookStr: 0x6c,
    EndgameMapsSpecialCat: 0x7c,
    GridX: 0x348,
    GridY: 0x34c,
    BiomeId: 0x356,
    StatusByte: 0x357,
    StatusBossBit: 0x10,
    CurrentFlag: 0x35c,
    ChannelBFirst: 0x388,
    ChannelBLast: 0x390,
    ChannelBStride: 8,
    ChannelAFirst: 0x3a0,
    ChannelALast: 0x3a8,
    PlayerHideout: 0x3d8,
    RitualModsChild: 0x420,
    MapNodeFlagsTag: 0x542ef3,
    MistFlagsTag: 0x442ef3,
    PlayerMarkerFlagsTag: 0x502ef3,
    MistVtableTag: 0x442ef3,
    PlayerMarkerTag: 0x502ef3,
    CurrentMarkerNodePtrs: Object.freeze([0x328, 0x300, 0x2e8]),
    MarkerYOffsetPx: 100.0,
  },
  ATLAS_OCEAN_BUTTON: {
    RowPtrOff10: 0x330,
    GridOff10: 0x340,
    RowIdxOff10: 0x348,
    RowPtrOff: 0x308,
    GridOff: 0x318,
    RowIdxOff: 0x320,
    OceanRowIdx: 2,
  },
  ATLAS_PANEL: {
    RitualStatsBaseA: 0x308,
    RitualStatsBaseB: 0x320,
    RitualStatsChainA: 0x1b0,
    RitualStatsHolder: 0x3ca8,
    RitualStatsVecBegin: 0x418,
    RitualStatsVecEnd: 0x420,
    RitualStatsStride: 0x28,
    CandTableBegin: 0x5d0,
    CandTableEnd: 0x5d8,
    CandTableStride: 0x44,
    ConnectionsVector: 0x5e8,
    ConnectionStride: 0x14,
    LineMode: 0x677,
    LineId: 0x680,
    PendingVec: 0x688,
    CommittedVec: 0x6a0,
  },
  ACTOR: {
    ActionPtr: 0x250,
    ActionTarget: 0x170,
    ActionTargetX: 0x178,
    ActionTargetY: 0x17c,
    MovementPtr: 0x258,
    ActionFlags: 0x2b0,
    UsingAbilityBit: 1,
    DeadBit: 6,
    MovingBit: 7,
    AnimationIdMirror: 0x398,
    HeavyStunThreshold: 0x4f4,
    HeavyStunBuildup: 0x4f8,
    PoiseThreshold: 0x510,
    FreezeBuildup: 0x514,
    ElectrocuteThreshold: 0x52c,
    ElectrocuteBuildup: 0x530,
    PinThreshold: 0x548,
    PinBuildup: 0x54c,
    BuildupBarStride: 0x1c,
    AnimationId: 0x8d0,
    Skills: 0xb28,
    Cooldowns: 0xb40,
    CooldownStride: 0x50,
    CooldownWeaponSet: 0x3c,
    DeployedEntities: 0xc48,
    DeployedEntitiesAlt: 0xc28,
    DeployedEntityStride: 0x18,
  },
  ANIMATED: {
    AnimCtrl: 0x438,
  },
  ANIM_CTRL: {
    Stage: 0x190,
    Progress: 0x194,
    Start: 0x1b8,
    End: 0x1bc,
    Current: 0x1c0,
    Duration: 0x1c0,
  },
  LIFE: {
    Health: 0x1b0,
    LifeResFlat: 0x1c0,
    LifeResPct: 0x1c4,
    Mana: 0x208,
    ManaResFlat: 0x218,
    ManaResPct: 0x21c,
    EnergyShield: 0x248,
    Ward: 0x338,
    Divinity: 0x388,
    VitalRegenOff: 0x28,
    VitalTotalOff: 0x2c,
    VitalCurOff: 0x30,
    SpiritVecBegin: 0x3d0,
    SpiritVecEnd: 0x3d8,
    SpiritIdxHost: 0x198,
    SpiritIdxOff: 0x168,
    SpiritSlotStride: 0x28,
    SpiritSlotReserved: 0x18,
    SpiritSlotMax: 0x20,
    SpiritMax: 0x3d0,
    SpiritCur: 0x3d8,
    UsableCorpseFlag: 0x3e2,
    CorpseSubOffset: 0x190,
    CorpseConsumedByte: 0xe6,
  },
  POSITIONED: {
    Reaction: 0x1e0,
    PresenceAoeScale: 0x2a0,
  },
  TARGETABLE: {
    IsTargetable: 0x69,
    IsHighlight: 0x6a,
    IsTargeted: 0x6b,
    MeetsQuestState: 0x6e,
    Hidden: 0x71,
  },
  CHARGES: {
    DefPtr: 0x10,
    Cur: 0x18,
  },
  CHARGES_DEF: {
    Max: 0x10,
    PerUse: 0x18,
  },
  SOCKETS: {
    Max: 0x18,
    ItemsInline: 0x30,
    VecBegin: 0x60,
    VecEnd: 0x68,
    MaxPlausible: 16,
    InlineCap: 6,
  },
  GROUND_EFFECT: {
    RadiusGrid: 0x68,
    Remaining: 0x7c,
    State: 0x80,
    ExpiredState: 0x10001,
  },
  AREA_TRANSITION: {
    DestRowIdx: 0x40,
    Mode: 0x48,
    DestRowPtr: 0x48,
  },
  EXPEDITION2: {
    RecipeRowPtr: 0x528,
    RecipeRowPtrLegacy: 0x530,
    StationHoles: 0x38,
    RecipeMode: 0x58,
    RunesEmpowered: 0x5d,
    SelectedRecipe: 0x60,
    RuneStride: 0x7c,
    PanelOpenListener: 0xb8,
  },
  RITUAL: {
    RenderProgress: 0x4bc,
    TileSlotItem: 0x4f8,
    UiTextOffset: 0x390,
    FastParentIdx: 76,
    FastChildIdx: 13,
    WinPanel: 0x3d0,
    BoardChainA: 0x1a0,
    BoardChainB: 0x1a8,
    BoardTributePtr: 0x2880,
    TributePoolOff: 0x18,
    CostVecOff: 0x00,
    CostStride: 12,
  },
  SEKHEMA: {
    MapPanelIdx: 84,
    FloorObjOff: 0x3a8,
    HonourHudPath: [13, 5, 1],
    KeysHudBase: 13,
  },
  ENTITY: {
    EntityData: 0x08,
    CompHead: 0x10,
    CompHeadEnd: 0x18,
    CompLookup: 0x28,
    CompLookupBucketsBegin: 0x28,
    CompLookupBucketsEnd: 0x30,
    CompBucketStride: 16,
    Id: 0x88,
    IsValid: 0x8c,
    VisualIdThreshold: 0x40000000,
    MinimapIconCompleted: 0x10,
    StateMachineListenerVec: 0x20,
    StateMachineCurrent: 0x160,
    StateMachineStatesBegin: 0x160,
    StateMachineStatesPtr: 0x158,
    StateMachineNamesArr: 0x10,
    StateMachineNameStride: 0xc0,
    RenderYaw: 0x188,
  },
  RUNE_STATION: {
    Owner: 0x10,
    AnchorRef: 0x28,
    AnchorHolder: 0x30,
    AnchorHolderTablePtr: 0x28,
    HoleCount: 0x38,
    AnchorPos: 0x3c,
    ListenerSub: 0xa0,
    ListenerSubFallback: 0x98,
    RuneStride: 0x68,
    RuneStrideFallback: 0x6c,
    RuneCount: 34,
  },
  RB_NODE: {
    Left: 0x00,
    Parent: 0x08,
    Right: 0x10,
    IsNil: 0x19,
    Value: 0x28,
  },
});

const HEAP_LO = 0x80000;
const HEAP_HI = 0x7fffffffffff;
const MAX_SAFE_BIGINT = typeof BigInt === 'function' ? BigInt(Number.MAX_SAFE_INTEGER) : null;
const MIN_SAFE_BIGINT = typeof BigInt === 'function' ? BigInt(Number.MIN_SAFE_INTEGER) : null;
const MAX_STD_WSTRING_LEN = 512;
const MAX_COMP_BUCKETS = 256;
const MAX_COMP_LOOKUP_CACHE = 512;
const MAX_ENTITY_COMP_CACHE = 512;
const MAX_ITEM_STATIC_CACHE = 512;

export function isUserPtr(p) {
  return typeof p === 'number' && Number.isFinite(p) && p >= HEAP_LO && p <= HEAP_HI && p <= Number.MAX_SAFE_INTEGER;
}

function readRaw(poe2, addr, type) {
  if (!poe2 || typeof poe2.readMemory !== 'function') return null;
  if (!Number.isFinite(addr) || addr < HEAP_LO || addr > HEAP_HI) return null;
  try {
    const v = poe2.readMemory(addr, type);
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    if (typeof v === 'bigint' && MAX_SAFE_BIGINT !== null && MIN_SAFE_BIGINT !== null) {
      if (v >= MIN_SAFE_BIGINT && v <= MAX_SAFE_BIGINT) return Number(v);
    }
    return null;
  } catch (_) {
    return null;
  }
}

export function r64(poe2, addr) {
  const v = readRaw(poe2, addr, 'int64');
  if (v === null) return 0;
  return v;
}

export function r32(poe2, addr) {
  return readRaw(poe2, addr, 'int32');
}

export function ru32(poe2, addr) {
  const v = readRaw(poe2, addr, 'uint32');
  return v === null ? null : v >>> 0;
}

export function ri32(poe2, addr) {
  const v = readRaw(poe2, addr, 'int32');
  return v === null ? null : v | 0;
}

export function ru16(poe2, addr) {
  const v = readRaw(poe2, addr, 'uint16');
  return v === null ? null : v & 0xffff;
}

export function ru8(poe2, addr) {
  const v = readRaw(poe2, addr, 'uint8');
  return v === null ? null : v & 0xff;
}

export function rf32(poe2, addr) {
  return readRaw(poe2, addr, 'float');
}

function hasValidUiChildren(poe2, el) {
  if (!isUserPtr(el)) return false;
  const first = r64(poe2, el + OFFSETS.UI.ChildrenFirst);
  const last = r64(poe2, el + OFFSETS.UI.ChildrenLast);
  if (!isUserPtr(first) || !isUserPtr(last) || last <= first) return false;
  const span = last - first;
  return span % 8 === 0 && span <= 8192 * 8;
}

let _entityCompCacheFrame = 0;

export function readGameStateIndex(poe2) {
  if (!poe2 || typeof poe2.getGameStateIndex !== 'function') return null;
  try {
    const gs = poe2.getGameStateIndex();
    return typeof gs === 'number' && Number.isFinite(gs) ? gs : null;
  } catch (_) {
    return null;
  }
}

export function isInGameMemorySafe(poe2) {
  if (!poe2) return false;
  if (typeof poe2.getGameStateIndex !== 'function') return true;
  return readGameStateIndex(poe2) === 4;
}

export function isLoggedOutState(poe2) {
  const gs = readGameStateIndex(poe2);
  if (gs === null) return null;
  return gs <= 2 || gs > 4;
}

export function getGameUi(poe2) {
  if (!isInGameMemorySafe(poe2)) return 0;
  let igs = 0;
  if (typeof poe2.getInGameState === 'function') {
    try {
      igs = poe2.getInGameState() || 0;
    } catch (_) {
      igs = 0;
    }
  }
  if (isUserPtr(igs)) {
    const root = r64(poe2, igs + OFFSETS.IGS.GameUi);
    if (isUserPtr(root)) {
      const self = r64(poe2, root + OFFSETS.UI.Self);
      if (self === root || hasValidUiChildren(poe2, root)) {
        return root;
      }
    }
  }
  if (typeof poe2.getUiRoot === 'function') {
    let fallback;
    try {
      fallback = poe2.getUiRoot() || 0;
    } catch (_) {
      fallback = 0;
    }
    if (!isUserPtr(fallback)) return 0;
    const self = r64(poe2, fallback + OFFSETS.UI.Self);
    if (self === fallback || hasValidUiChildren(poe2, fallback)) {
      return fallback;
    }
  }
  return 0;
}

export function readStdWString(poe2, addr) {
  if (!isInGameMemorySafe(poe2) || !isUserPtr(addr)) return '';
  const size = r64(poe2, addr + 0x10);
  if (size <= 0 || size > 4096) return '';
  const cap = r64(poe2, addr + 0x18);
  if (cap < 7 || cap > 4096 || size > cap) return '';
  if (cap === 7 && size > 7) return '';
  const data = cap >= 8 ? r64(poe2, addr) : addr;
  if (!isUserPtr(data)) return '';
  if (cap >= 8 && data % 8 !== 0) return '';

  const readLen = Math.min(size, MAX_STD_WSTRING_LEN);

  if (typeof poe2.readWideString === 'function') {
    try {
      const s = poe2.readWideString(data);
      if (typeof s === 'string' && s.length > 0) return s.slice(0, readLen);
    } catch (_) {}
  }

  let out = '';
  for (let i = 0; i < readLen; i++) {
    const ch = readRaw(poe2, data + i * 2, 'uint16');
    if (ch === null || ch === 0) break;
    out += String.fromCharCode(ch);
  }
  return out;
}

const VALID_CTRL_NAME_RX = /^[\x20-\x7e]{2,128}$/;

export function readControlName(poe2, el) {
  if (!isUserPtr(el)) return '';
  const primary = readStdWString(poe2, el + OFFSETS.UI.ControlName);
  if (primary && VALID_CTRL_NAME_RX.test(primary)) return primary;
  const alt = readStdWString(poe2, el + OFFSETS.UI.ControlNameV112);
  if (alt && VALID_CTRL_NAME_RX.test(alt)) return alt;
  return primary || alt || '';
}

export function decodeCaesar29(str) {
  if (typeof str !== 'string' || str.length === 0) return '';
  let out = '';
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code === 0) break;
    const decoded = code + 29;
    if (decoded < 0x20 || decoded > 0x7e) return '';
    out += String.fromCharCode(decoded);
  }
  return out;
}

function getUiChildrenList(poe2, el) {
  if (!isUserPtr(el)) return [];
  const first = r64(poe2, el + OFFSETS.UI.ChildrenFirst);
  const last = r64(poe2, el + OFFSETS.UI.ChildrenLast);
  if (!isUserPtr(first) || !isUserPtr(last) || last <= first) return [];
  if (first % 8 !== 0 || last % 8 !== 0) return [];
  const span = last - first;
  if (span % 8 !== 0 || span > 8192 * 8) return [];
  const count = span / 8;
  const out = [];
  for (let i = 0; i < count; i++) {
    const c = r64(poe2, first + i * 8);
    if (isUserPtr(c)) out.push(c);
  }
  return out;
}

export function findControlByName(poe2, root, nameOrRx, opts = {}) {
  if (!isInGameMemorySafe(poe2) || !isUserPtr(root)) return 0;
  const isRx = nameOrRx instanceof RegExp;
  const needle = !isRx && typeof nameOrRx === 'string' ? nameOrRx.trim() : '';
  if (!isRx && !needle) return 0;
  const needleLower = needle.toLowerCase();
  const visibleOnly = Boolean(opts?.visibleOnly);
  const exact = Boolean(opts?.exact);
  const maxNodes = Number.isFinite(Number(opts?.maxNodes)) ? Math.max(1, Math.min(4096, Number(opts.maxNodes))) : 512;
  const maxDepth = Number.isFinite(Number(opts?.maxDepth)) ? Math.max(1, Math.min(32, Number(opts.maxDepth))) : 10;
  const visibleMask = 1 << OFFSETS.UI.VisibleBit;

  const queue = [root];
  const depths = [0];
  let head = 0;
  const seen = new Set([root]);
  let visited = 0;

  while (head < queue.length && visited < maxNodes) {
    const el = queue[head];
    const depth = depths[head];
    head++;
    visited++;

    if (visibleOnly && depth > 0) {
      const flags = ru32(poe2, el + OFFSETS.UI.Flags);
      if (flags === null || (flags & visibleMask) === 0) continue;
    }

    const ctrlName = readControlName(poe2, el);
    if (ctrlName) {
      const matched = isRx
        ? nameOrRx.test(ctrlName)
        : exact
          ? ctrlName === needle
          : ctrlName.toLowerCase().includes(needleLower);
      if (matched) return el;
    }

    if (depth >= maxDepth) continue;
    const children = getUiChildrenList(poe2, el);
    for (let i = 0; i < children.length; i++) {
      const ch = children[i];
      if (!seen.has(ch)) {
        seen.add(ch);
        queue.push(ch);
        depths.push(depth + 1);
      }
    }
  }
  return 0;
}

export function findElementByWalkFp(poe2, root, fpChain, maxNodes = 4096) {
  if (!isInGameMemorySafe(poe2) || !isUserPtr(root) || !Array.isArray(fpChain) || fpChain.length === 0) return 0;
  const visibleMask = 1 << OFFSETS.UI.VisibleBit;
  const invVisibleMask = ~visibleMask >>> 0;
  let visited = 0;

  function dfs(el, step) {
    if (visited >= maxNodes) return 0;
    if (step >= fpChain.length) return el;
    const target = ((fpChain[step] >>> 0) & invVisibleMask) >>> 0;
    const children = getUiChildrenList(poe2, el);
    const visHits = [];
    const hidHits = [];

    for (let i = 0; i < children.length; i++) {
      if (visited >= maxNodes) break;
      const c = children[i];
      visited++;
      const flags = ru32(poe2, c + OFFSETS.UI.Flags);
      if (flags === null) continue;
      if ((flags & invVisibleMask) >>> 0 !== target) continue;
      if ((flags & visibleMask) !== 0) {
        if (step === fpChain.length - 1) return c;
        visHits.push(c);
      } else {
        hidHits.push(c);
      }
    }

    for (let i = 0; i < visHits.length; i++) {
      const hit = dfs(visHits[i], step + 1);
      if (hit) return hit;
    }
    for (let i = 0; i < hidHits.length; i++) {
      const c = hidHits[i];
      if (step === fpChain.length - 1) return c;
      const hit = dfs(c, step + 1);
      if (hit) return hit;
    }
    return 0;
  }

  return dfs(root, 0);
}

const _compLookupCache = new Map();
const _entityCompCache = new Map();
const _itemStaticCache = new Map();
let _nibbleReaderCache = null;
let _cacheEpoch = 0;

let _areaMapModsCache = null;

const _areaTransitionDestCache = new Map();
const _smNamesCache = new Map();

export function clearComponentLookupCache() {
  _compLookupCache.clear();
  _entityCompCache.clear();
  _itemStaticCache.clear();
  _nibbleReaderCache = null;
  _entityCompCacheFrame = 0;
  _areaMapModsCache = null;
  _areaTransitionDestCache.clear();
  _smNamesCache.clear();
  _resetAreaRoomsCache();
  _cacheEpoch++;
}

const AREA_TRANSITION_PROBE_DELTAS = Object.freeze([0, -0x08, 0x08, -0x10, 0x10]);
const AREA_CODE_RX = /^[A-Za-z0-9_-]{3,64}$/;

function readAsciiUtf16(poe2, ptr, maxChars) {
  if (!isUserPtr(ptr)) return '';
  let out = '';
  for (let i = 0; i < maxChars; i++) {
    const ch = readRaw(poe2, ptr + i * 2, 'uint16');
    if (ch === null) return '';
    if (ch === 0) return out;
    if (ch < 0x20 || ch > 0x7e) return '';
    out += String.fromCharCode(ch);
  }
  return '';
}

export function readAreaTransitionDestRow(poe2, atComp) {
  if (!isInGameMemorySafe(poe2) || !isUserPtr(atComp)) return null;
  if (_areaTransitionDestCache.has(atComp)) return _areaTransitionDestCache.get(atComp);
  let hit = null;
  const base = OFFSETS.AREA_TRANSITION.DestRowPtr;
  for (let i = 0; i < AREA_TRANSITION_PROBE_DELTAS.length && !hit; i++) {
    const off = base + AREA_TRANSITION_PROBE_DELTAS[i];
    const row = r64(poe2, atComp + off);
    if (!isUserPtr(row) || row === atComp || row % 8 !== 0) continue;
    const code = readAsciiUtf16(poe2, r64(poe2, row), 64);
    if (!AREA_CODE_RX.test(code) || !/[A-Za-z]/.test(code)) continue;
    const name = readAsciiUtf16(poe2, r64(poe2, row + 0x08), 96).trim();
    hit = { code, name, offset: off };
  }
  if (_areaTransitionDestCache.size >= 256) _areaTransitionDestCache.clear();
  _areaTransitionDestCache.set(atComp, hit);
  return hit;
}

export function beginComponentCacheFrame(frameNumber) {
  const f = Number(frameNumber) || 0;
  if (f !== _entityCompCacheFrame) {
    _entityCompCache.clear();
    _entityCompCacheFrame = f > 0 ? f : 0;
  }
}

function storeEntityCompCache(entityAddr, compName, ptr) {
  if (_entityCompCacheFrame <= 0) return;
  let map = _entityCompCache.get(entityAddr);
  if (!map) {
    if (_entityCompCache.size >= MAX_ENTITY_COMP_CACHE) {
      const oldest = _entityCompCache.keys().next().value;
      if (oldest !== undefined) _entityCompCache.delete(oldest);
    }
    map = new Map();
    _entityCompCache.set(entityAddr, map);
  }
  map.set(compName, ptr);
}

function readBucketName(poe2, np) {
  try {
    return poe2.readCString(np) || '';
  } catch (_) {
    return '';
  }
}

function getOrCreateCompEntry(look, bb, be, firstNp, firstIdx) {
  let entry = _compLookupCache.get(look);
  if (entry && entry.bb === bb && entry.be === be && entry.firstNp === firstNp && entry.firstIdx === firstIdx) {
    return entry;
  }
  if (_compLookupCache.size >= MAX_COMP_LOOKUP_CACHE) {
    const oldest = _compLookupCache.keys().next().value;
    if (oldest !== undefined) _compLookupCache.delete(oldest);
  }
  entry = { bb, be, firstNp, firstIdx, slots: new Map() };
  _compLookupCache.set(look, entry);
  return entry;
}

export function resolveComponent(poe2, entityAddr, compName) {
  if (
    !poe2 ||
    !isInGameMemorySafe(poe2) ||
    !isUserPtr(entityAddr) ||
    !compName ||
    typeof poe2.readCString !== 'function'
  )
    return 0;

  if (_entityCompCacheFrame > 0) {
    const perEnt = _entityCompCache.get(entityAddr);
    if (perEnt && perEnt.has(compName)) {
      return perEnt.get(compName) || 0;
    }
  }

  const ed = r64(poe2, entityAddr + OFFSETS.ENTITY.EntityData);
  const head = r64(poe2, entityAddr + OFFSETS.ENTITY.CompHead);
  if (!isUserPtr(ed) || !isUserPtr(head)) return 0;

  const headEnd = r64(poe2, entityAddr + OFFSETS.ENTITY.CompHeadEnd);
  const maxCompIdx =
    isUserPtr(headEnd) && headEnd > head && (headEnd - head) % 8 === 0
      ? Math.min(1024, Math.floor((headEnd - head) / 8))
      : 1024;

  const look = r64(poe2, ed + OFFSETS.ENTITY.CompLookup);
  if (!isUserPtr(look)) return 0;
  const bb = r64(poe2, look + OFFSETS.ENTITY.CompLookupBucketsBegin);
  const be = r64(poe2, look + OFFSETS.ENTITY.CompLookupBucketsEnd);
  if (!isUserPtr(bb) || !isUserPtr(be) || be <= bb) return 0;

  const stride = OFFSETS.ENTITY.CompBucketStride;
  const span = be - bb;
  if (span % stride !== 0 || span > 65536) return 0;
  const n = Math.min(MAX_COMP_BUCKETS, span / stride);
  if (n <= 0) return 0;

  const firstNp = r64(poe2, bb);
  const firstIdx = ri32(poe2, bb + 8);
  const cachedEntry = _compLookupCache.get(look);

  if (
    cachedEntry &&
    cachedEntry.bb === bb &&
    cachedEntry.be === be &&
    cachedEntry.firstNp === firstNp &&
    cachedEntry.firstIdx === firstIdx
  ) {
    const cachedSlot = cachedEntry.slots.get(compName);
    if (cachedSlot === -1) {
      storeEntityCompCache(entityAddr, compName, 0);
      return 0;
    }
    if (cachedSlot !== undefined && cachedSlot >= 0 && cachedSlot < n) {
      const np = r64(poe2, bb + cachedSlot * stride);
      const idx = ri32(poe2, bb + cachedSlot * stride + 8);
      if (isUserPtr(np) && idx !== null && idx >= 0 && idx < maxCompIdx) {
        if (readBucketName(poe2, np) === compName) {
          const ptr = r64(poe2, head + idx * 8);
          const resolved = isUserPtr(ptr) ? ptr : 0;
          storeEntityCompCache(entityAddr, compName, resolved);
          return resolved;
        }
      }
      cachedEntry.slots.delete(compName);
    }
  }

  let sawValidBucket = false;
  for (let i = 0; i < n; i++) {
    const np = r64(poe2, bb + i * stride);
    const idx = ri32(poe2, bb + i * stride + 8);
    if (!isUserPtr(np) || idx === null || idx < 0 || idx >= maxCompIdx) continue;
    sawValidBucket = true;
    if (readBucketName(poe2, np) === compName) {
      const entry = getOrCreateCompEntry(look, bb, be, firstNp, firstIdx);
      entry.slots.set(compName, i);
      const ptr = r64(poe2, head + idx * 8);
      const resolved = isUserPtr(ptr) ? ptr : 0;
      storeEntityCompCache(entityAddr, compName, resolved);
      return resolved;
    }
  }

  if (sawValidBucket && n === span / stride) {
    const entry = getOrCreateCompEntry(look, bb, be, firstNp, firstIdx);
    entry.slots.set(compName, -1);
  }
  storeEntityCompCache(entityAddr, compName, 0);
  return 0;
}

export function readLifeReservations(poe2, entityAddr, out = null) {
  const empty = out || {};
  empty.healthReservedFlat = 0;
  empty.healthReservedPct = 0;
  empty.manaReservedFlat = 0;
  empty.manaReservedPct = 0;
  empty.spiritCur = 0;
  empty.spiritMax = 0;
  const life = resolveComponent(poe2, entityAddr, 'Life');
  if (!isUserPtr(life)) return empty;

  const healthReservedFlat = ri32(poe2, life + OFFSETS.LIFE.LifeResFlat) ?? 0;
  const healthReservedPct = ri32(poe2, life + OFFSETS.LIFE.LifeResPct) ?? 0;
  const manaReservedFlat = ri32(poe2, life + OFFSETS.LIFE.ManaResFlat) ?? 0;
  const manaReservedPct = ri32(poe2, life + OFFSETS.LIFE.ManaResPct) ?? 0;

  let spiritMax = 0;
  let spiritCur = 0;
  const begin = r64(poe2, life + OFFSETS.LIFE.SpiritVecBegin);
  const end = r64(poe2, life + OFFSETS.LIFE.SpiritVecEnd);
  const stride = OFFSETS.LIFE.SpiritSlotStride;
  if (isUserPtr(begin) && isUserPtr(end) && end > begin) {
    const span = end - begin;
    if (span % stride === 0 && span <= 64 * stride) {
      const count = Math.floor(span / stride);
      const idxPtr = r64(poe2, life + OFFSETS.LIFE.SpiritIdxHost);
      if (isUserPtr(idxPtr)) {
        const idx = ru32(poe2, idxPtr + OFFSETS.LIFE.SpiritIdxOff);
        if (idx !== null && idx < count) {
          const slot = begin + idx * stride;
          const reserved = ru32(poe2, slot + OFFSETS.LIFE.SpiritSlotReserved) ?? 0;
          const maxVal = ru32(poe2, slot + OFFSETS.LIFE.SpiritSlotMax) ?? 0;
          spiritMax = maxVal;
          spiritCur = Math.max(0, maxVal - reserved);
        }
      }
    }
  }

  empty.healthReservedFlat = healthReservedFlat;
  empty.healthReservedPct = healthReservedPct;
  empty.manaReservedFlat = manaReservedFlat;
  empty.manaReservedPct = manaReservedPct;
  empty.spiritCur = spiritCur;
  empty.spiritMax = spiritMax;
  return empty;
}

export function readActorChannelState(poe2, actorPtr, out = null) {
  const res = out || {};
  if (!isInGameMemorySafe(poe2) || !isUserPtr(actorPtr)) {
    res.isUsingAbility = false;
    res.isMoving = false;
    res.isDead = false;
    res.actionPtr = 0;
    res.movementPtr = 0;
    res.actionFlags = 0;
    res.animId = 0;
    return res;
  }
  const actionPtr = r64(poe2, actorPtr + OFFSETS.ACTOR.ActionPtr);
  const movementPtr = r64(poe2, actorPtr + OFFSETS.ACTOR.MovementPtr);
  const actionFlags = ru32(poe2, actorPtr + OFFSETS.ACTOR.ActionFlags) ?? 0;
  const animId = ru32(poe2, actorPtr + OFFSETS.ACTOR.AnimationId) ?? 0;
  const abilityMask = 1 << OFFSETS.ACTOR.UsingAbilityBit;
  const deadMask = 1 << OFFSETS.ACTOR.DeadBit;
  const movingMask = 1 << OFFSETS.ACTOR.MovingBit;
  const isUsingAbility = (actionFlags & abilityMask) !== 0 || isUserPtr(actionPtr);
  const isDead = (actionFlags & deadMask) !== 0;
  const isMoving = !isDead && ((actionFlags & movingMask) !== 0 || isUserPtr(movementPtr));
  res.isUsingAbility = isUsingAbility;
  res.isMoving = isMoving;
  res.isDead = isDead;
  res.actionPtr = actionPtr || 0;
  res.movementPtr = movementPtr || 0;
  res.actionFlags = actionFlags;
  res.animId = animId;
  return res;
}

function _setBar(o, isValid, threshold, current, buildupPct, primed) {
  o.isValid = isValid;
  o.threshold = threshold;
  o.current = current;
  o.buildupPct = buildupPct;
  o.primed = primed;
  return o;
}

function _readSingleBuildupBar(poe2, actorPtr, thrOff, curOff, primedPctThreshold, out = null) {
  const o = out || {};
  const threshold = ri32(poe2, actorPtr + thrOff);
  const current = ri32(poe2, actorPtr + curOff);
  if (threshold === null || current === null) return _setBar(o, false, 0, 0, null, false);
  const validRange = threshold > 0 && threshold <= 100_000_000 && current >= 0 && current <= threshold;
  const buildupPct = validRange ? Math.trunc((100 * current) / threshold) : null;
  return _setBar(
    o,
    validRange,
    threshold,
    current,
    buildupPct,
    validRange && buildupPct !== null && buildupPct >= primedPctThreshold && buildupPct < 100
  );
}

export function readActorFreezeBuildup(poe2, actorPtr, out = null) {
  if (!isInGameMemorySafe(poe2) || !isUserPtr(actorPtr)) return _setBar(out || {}, false, 0, 0, null, false);
  return _readSingleBuildupBar(poe2, actorPtr, OFFSETS.ACTOR.PoiseThreshold, OFFSETS.ACTOR.FreezeBuildup, 80, out);
}

const _STUN_PRIMED_PCT_BY_RARITY = Object.freeze([40, 50, 60, 70]);

export function readActorBuildupBars(poe2, actorPtr, rarity = 3, out = null) {
  const res = out || {};
  const hs = _setBar(res.heavyStun || {}, false, 0, 0, null, false);
  const fz = _setBar(res.freeze || {}, false, 0, 0, null, false);
  const el = _setBar(res.electrocute || {}, false, 0, 0, null, false);
  const pn = _setBar(res.pin || {}, false, 0, 0, null, false);
  res.heavyStun = hs;
  res.freeze = fz;
  res.electrocute = el;
  res.pin = pn;
  res.isValid = false;
  if (!isInGameMemorySafe(poe2) || !isUserPtr(actorPtr)) return res;
  const rIdx = Math.max(0, Math.min(3, Math.trunc(Number(rarity) || 0)));
  const stunPrimedPct = _STUN_PRIMED_PCT_BY_RARITY[rIdx];
  const A = OFFSETS.ACTOR;
  _readSingleBuildupBar(poe2, actorPtr, A.HeavyStunThreshold, A.HeavyStunBuildup, stunPrimedPct, hs);
  _readSingleBuildupBar(poe2, actorPtr, A.PoiseThreshold, A.FreezeBuildup, 80, fz);
  _readSingleBuildupBar(poe2, actorPtr, A.ElectrocuteThreshold, A.ElectrocuteBuildup, 80, el);
  _readSingleBuildupBar(poe2, actorPtr, A.PinThreshold, A.PinBuildup, 80, pn);
  res.isValid = hs.isValid || fz.isValid || el.isValid || pn.isValid;
  return res;
}

export function readAnimationStage(poe2, entityOrAddr) {
  let entityAddr;
  if (entityOrAddr && typeof entityOrAddr === 'object') {
    const cur = entityOrAddr.animCtrlCurrentTime;
    const elapsed = entityOrAddr.animCtrlElapsed;
    const rem = entityOrAddr.animCtrlRemaining;
    const speed = entityOrAddr.animCtrlSpeedMult;
    const start = entityOrAddr.animCtrlStartTime;
    if (Number.isFinite(elapsed) || Number.isFinite(rem) || Number.isFinite(cur)) {
      const el = Number.isFinite(elapsed) ? elapsed : 0;
      const rm = Number.isFinite(rem) ? rem : 0;
      const total = el + rm;
      const duration =
        total > 0 ? total : Number.isFinite(entityOrAddr.animationDuration) ? entityOrAddr.animationDuration : 0;
      const progress =
        total > 0
          ? Math.max(0, Math.min(1, el / total))
          : Number.isFinite(entityOrAddr.animationProgress)
            ? entityOrAddr.animationProgress
            : 0;
      return {
        ctrl: 0,
        stage: Number.isFinite(entityOrAddr.animStage) ? entityOrAddr.animStage : 0,
        progress,
        duration,
        currentTime: Number.isFinite(cur) ? cur : 0,
        elapsed: el,
        remaining: rm,
        speedMult: Number.isFinite(speed) ? speed : 1,
        startTime: Number.isFinite(start) ? start : 0,
        fromNative: true,
      };
    }
    entityAddr = Number(entityOrAddr.address) || 0;
  } else {
    entityAddr = Number(entityOrAddr) || 0;
  }

  const animated = resolveComponent(poe2, entityAddr, 'Animated');
  if (!isUserPtr(animated)) return null;
  const ctrl = r64(poe2, animated + OFFSETS.ANIMATED.AnimCtrl);
  if (!isUserPtr(ctrl)) return null;
  const stage = ri32(poe2, ctrl + OFFSETS.ANIM_CTRL.Stage);
  const start = rf32(poe2, ctrl + OFFSETS.ANIM_CTRL.Start);
  const end = rf32(poe2, ctrl + OFFSETS.ANIM_CTRL.End);
  const current = rf32(poe2, ctrl + OFFSETS.ANIM_CTRL.Current);
  if (start !== null && end !== null && current !== null && end > start && end - start <= 120) {
    const duration = end - start;
    const progress = Math.max(0, Math.min(1, (current - start) / duration));
    return {
      ctrl,
      stage: stage ?? 0,
      progress,
      duration,
      currentTime: current,
      startTime: start,
      fromNative: false,
    };
  }
  const progress = rf32(poe2, ctrl + OFFSETS.ANIM_CTRL.Progress);
  if (stage === null && progress === null) return null;
  return {
    ctrl,
    stage: stage ?? 0,
    progress: progress ?? 0,
    duration: 0,
    fromNative: false,
  };
}

export function readFlaskCharges(poe2, itemAddr) {
  const ch = resolveComponent(poe2, itemAddr, 'Charges');
  if (!isUserPtr(ch)) return null;
  const current = ri32(poe2, ch + OFFSETS.CHARGES.Cur);
  if (current === null) return null;
  const defPtr = r64(poe2, ch + OFFSETS.CHARGES.DefPtr);
  const perUse = isUserPtr(defPtr) ? (ri32(poe2, defPtr + OFFSETS.CHARGES_DEF.PerUse) ?? 0) : 0;
  const rawMax = isUserPtr(defPtr) ? (ru32(poe2, defPtr + OFFSETS.CHARGES_DEF.Max) ?? 0) : 0;
  const max = rawMax > 0 && rawMax <= 10000 ? rawMax : 0;
  const canUse = current > 0 && (perUse <= 0 || current >= perUse);
  return { current, perUse, max, canUse };
}

export function readItemSockets(poe2, itemOrEntityAddr) {
  const empty = {
    hasSocketComponent: false,
    socketCountKnown: false,
    sockets: 0,
    socketsMax: 0,
    filledSockets: 0,
    socketedItemAddrs: [],
  };
  if (!isInGameMemorySafe(poe2)) return empty;
  const addr =
    itemOrEntityAddr && typeof itemOrEntityAddr === 'object'
      ? Number(itemOrEntityAddr.itemAddress || itemOrEntityAddr.address || 0) || 0
      : Number(itemOrEntityAddr) || 0;
  if (!isUserPtr(addr)) return empty;

  const sk = resolveComponent(poe2, addr, 'Sockets');
  if (!isUserPtr(sk)) return empty;

  const rawMax = ru32(poe2, sk + OFFSETS.SOCKETS.Max);
  const maxPlaus = OFFSETS.SOCKETS.MaxPlausible;
  const socketsMax = rawMax !== null && rawMax >= 0 && rawMax <= maxPlaus ? rawMax : 0;

  const sBeg = readRaw(poe2, sk + OFFSETS.SOCKETS.VecBegin, 'int64');
  const sEnd = readRaw(poe2, sk + OFFSETS.SOCKETS.VecEnd, 'int64');
  const readHeader = sBeg !== null && sEnd !== null;
  const isProvenEmpty = readHeader && sBeg === 0 && sEnd === 0;
  const isValidVec = readHeader && isUserPtr(sBeg) && isUserPtr(sEnd) && sEnd >= sBeg && sEnd - sBeg <= maxPlaus;
  const socketCountKnown = isProvenEmpty || isValidVec;
  const sockets = socketCountKnown ? (isProvenEmpty ? 0 : Math.floor(sEnd - sBeg)) : socketsMax;

  const inlineCap = Math.min(
    OFFSETS.SOCKETS.InlineCap,
    Math.max(0, Math.floor((OFFSETS.SOCKETS.VecBegin - OFFSETS.SOCKETS.ItemsInline) / 8))
  );
  const limit = Math.min(Math.max(sockets, socketsMax), inlineCap);
  const socketedItemAddrs = [];
  let filledSockets = 0;

  if (socketCountKnown && sockets > 0 && sockets <= limit) {
    let allReadOk = true;
    const rawPtrs = new Array(sockets);
    for (let i = 0; i < sockets; i++) {
      const ptr = readRaw(poe2, sk + OFFSETS.SOCKETS.ItemsInline + i * 8, 'int64');
      if (ptr === null) {
        allReadOk = false;
        break;
      }
      rawPtrs[i] = ptr;
    }
    if (allReadOk) {
      for (let i = 0; i < sockets; i++) {
        const ptr = rawPtrs[i];
        if (isUserPtr(ptr)) {
          socketedItemAddrs.push(ptr);
          filledSockets++;
        } else {
          socketedItemAddrs.push(0);
        }
      }
    }
  }

  return {
    hasSocketComponent: true,
    socketCountKnown,
    sockets,
    socketsMax: Math.max(socketsMax, sockets),
    filledSockets,
    socketedItemAddrs,
  };
}

export function readGroundEffect(poe2, entityOrAddr) {
  if (!isInGameMemorySafe(poe2)) return null;
  const isObj = Boolean(entityOrAddr && typeof entityOrAddr === 'object');
  const obj = isObj ? entityOrAddr : null;
  const addr = obj ? Number(obj.address) || 0 : Number(entityOrAddr) || 0;

  let geAddr = obj && isUserPtr(obj.groundEffectAddress) ? obj.groundEffectAddress : 0;
  if (!geAddr && isUserPtr(addr)) {
    geAddr = resolveComponent(poe2, addr, 'GroundEffect');
  }

  let radiusGrid = obj && Number.isFinite(obj.groundEffectRadiusGrid) ? obj.groundEffectRadiusGrid : null;
  let remaining = null;
  let state = obj && Number.isFinite(obj.groundEffectState) ? obj.groundEffectState >>> 0 : null;

  if (isUserPtr(geAddr)) {
    const rMem = rf32(poe2, geAddr + OFFSETS.GROUND_EFFECT.RadiusGrid);
    const remMem = rf32(poe2, geAddr + OFFSETS.GROUND_EFFECT.Remaining);
    const stMem = ru32(poe2, geAddr + OFFSETS.GROUND_EFFECT.State);
    if (rMem !== null && rMem >= 0 && rMem < 1000) radiusGrid = rMem;
    if (remMem !== null && remMem >= 0 && remMem < 600) remaining = remMem;
    if (stMem !== null) state = stMem;
  }

  const name = obj && typeof obj.groundEffectName === 'string' ? obj.groundEffectName : '';
  const shader = obj && typeof obj.groundEffectShader === 'string' ? obj.groundEffectShader : '';
  if (!isUserPtr(geAddr) && !name && radiusGrid === null && state === null) return null;

  const expired = state === OFFSETS.GROUND_EFFECT.ExpiredState || (remaining !== null && remaining <= 0 && state !== 0);

  return {
    address: geAddr,
    name,
    shader,
    radiusGrid: radiusGrid ?? 0,
    remaining: remaining ?? -1,
    state: state ?? 0,
    expired,
  };
}

export function isUsableCorpse(poe2, entityAddr) {
  const life = resolveComponent(poe2, entityAddr, 'Life');
  if (!isUserPtr(life)) return false;
  const usable = ru8(poe2, life + OFFSETS.LIFE.UsableCorpseFlag);
  const hpCur = ri32(poe2, life + OFFSETS.LIFE.Health + OFFSETS.LIFE.VitalCurOff);
  if (!usable || hpCur === null || hpCur > 0) return false;
  const sub = r64(poe2, life + OFFSETS.LIFE.CorpseSubOffset);
  if (!isUserPtr(sub)) return false;
  const consumed = ru8(poe2, sub + OFFSETS.LIFE.CorpseConsumedByte);
  return consumed === 0;
}

export function readEntityFacingYaw(entity) {
  return entity && Number.isFinite(entity.rotationZ) ? entity.rotationZ : null;
}

export function isPlacedUiRect(rect) {
  if (!rect || typeof rect !== 'object') return false;
  if (rect.isVisible === false || rect.visible === false) return false;
  const x = Number(rect.x ?? rect.left);
  const y = Number(rect.y ?? rect.top);
  const w = Number(rect.width ?? (Number.isFinite(Number(rect.right)) ? Number(rect.right) - x : 0));
  const h = Number(rect.height ?? (Number.isFinite(Number(rect.bottom)) ? Number(rect.bottom) - y : 0));
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) return false;
  if (w <= 0 || h <= 0) return false;
  if (x === 0 && y === 0) return false;
  return true;
}

export function isUiElementPlacedForClick(poe2, elAddr) {
  if (!poe2 || !isInGameMemorySafe(poe2)) return false;
  if (typeof poe2.getUiElementRectByAddress !== 'function' || !isUserPtr(elAddr)) return true;
  try {
    const rect = poe2.getUiElementRectByAddress(elAddr);
    if (!rect || typeof rect !== 'object') return true;
    return isPlacedUiRect(rect);
  } catch (_) {
    return true;
  }
}

export function readGameInputMode(poe2) {
  if (!isInGameMemorySafe(poe2) || typeof poe2.getInGameState !== 'function') return null;
  let igs;
  try {
    igs = poe2.getInGameState() || 0;
  } catch (_) {
    igs = 0;
  }
  if (!isUserPtr(igs)) return null;
  const inputState = r64(poe2, igs + OFFSETS.IGS.InputState);
  if (!isUserPtr(inputState)) return null;
  return ri32(poe2, inputState + OFFSETS.INPUT_STATE.InputMode);
}

export function readAreaLevel(poe2) {
  if (!isInGameMemorySafe(poe2) || typeof poe2.getAreaInstance !== 'function') return 0;
  let ai;
  try {
    ai = poe2.getAreaInstance() || 0;
  } catch (_) {
    ai = 0;
  }
  if (!isUserPtr(ai)) return 0;
  const v8 = ru8(poe2, ai + OFFSETS.AREA.CurrentAreaLevel);
  if (v8 !== null && v8 >= 1 && v8 <= 100) return v8;
  return 0;
}

function looksLikeAtlasPanel(poe2, addr) {
  if (!isUserPtr(addr)) return false;
  const connBegin = r64(poe2, addr + OFFSETS.ATLAS_PANEL.ConnectionsVector);
  const connEnd = r64(poe2, addr + OFFSETS.ATLAS_PANEL.ConnectionsVector + 8);
  const connStride = OFFSETS.ATLAS_PANEL.ConnectionStride;
  if (isUserPtr(connBegin) && isUserPtr(connEnd) && connEnd >= connBegin) {
    const span = connEnd - connBegin;
    if (span > 0 && span % connStride === 0 && span <= 16384 * connStride) return true;
  }
  const candBegin = r64(poe2, addr + OFFSETS.ATLAS_PANEL.CandTableBegin);
  const candEnd = r64(poe2, addr + OFFSETS.ATLAS_PANEL.CandTableEnd);
  const candStride = OFFSETS.ATLAS_PANEL.CandTableStride;
  if (isUserPtr(candBegin) && isUserPtr(candEnd) && candEnd >= candBegin) {
    const span = candEnd - candBegin;
    if (span > 0 && span % candStride === 0 && span <= 16384 * candStride) return true;
  }
  const name = readControlName(poe2, addr);
  if (name && /atlas/i.test(name)) return true;
  return false;
}

function navUiIndices(poe2, root, idxs) {
  let cur = root;
  for (let i = 0; i < idxs.length; i++) {
    cur = readUiChildByIndex(poe2, cur, idxs[i]);
    if (!isUserPtr(cur)) return 0;
  }
  return cur;
}

export function resolveAtlasPanel(poe2, atlas = null) {
  if (!isInGameMemorySafe(poe2)) return 0;
  if (atlas && isUserPtr(atlas.panelAddress)) return atlas.panelAddress;

  let probeFallback = 0;
  if (typeof poe2.probeAtlasParent === 'function') {
    try {
      const probed = poe2.probeAtlasParent();
      if (probed && typeof probed === 'object') {
        const candidates = [
          probed.panelAddress,
          probed.atlasPanel,
          probed.panel,
          probed.parentAddr,
          probed.parentAddress,
          probed.address,
          probed.parent,
        ];
        for (let i = 0; i < candidates.length; i++) {
          const c = Number(candidates[i]);
          if (isUserPtr(c) && looksLikeAtlasPanel(poe2, c)) return c;
          if (!probeFallback && isUserPtr(c)) probeFallback = c;
        }
      }
    } catch (_) {}
  }

  const nodes = atlas && Array.isArray(atlas.nodes) ? atlas.nodes : [];
  for (let i = 0; i < Math.min(nodes.length, 4); i++) {
    let cur = nodes[i] && isUserPtr(nodes[i].address) ? nodes[i].address : 0;
    for (let hop = 0; hop < 4 && isUserPtr(cur); hop++) {
      const parent = r64(poe2, cur + OFFSETS.UI.Parent);
      if (!isUserPtr(parent) || parent === cur) break;
      if (looksLikeAtlasPanel(poe2, parent)) return parent;
      cur = parent;
    }
  }

  const root = getGameUi(poe2);
  if (isUserPtr(root)) {
    const paths = [[23, 0, 6], [23], [1, 22], [22], [1, 23]];
    for (let i = 0; i < paths.length; i++) {
      const el = navUiIndices(poe2, root, paths[i]);
      if (isUserPtr(el) && looksLikeAtlasPanel(poe2, el)) return el;
    }
  }

  return probeFallback;
}

function readWideStringWithFallback(poe2, ptrAddr) {
  if (!isUserPtr(ptrAddr)) return '';
  let out = '';
  if (typeof poe2.readWideStringPtr === 'function') {
    try {
      out = poe2.readWideStringPtr(ptrAddr) || '';
    } catch (_) {
      out = '';
    }
  }
  if (!out) {
    const bufPtr = r64(poe2, ptrAddr);
    if (isUserPtr(bufPtr)) {
      if (typeof poe2.readWideString === 'function') {
        try {
          out = poe2.readWideString(bufPtr) || '';
        } catch (_) {
          out = '';
        }
      }
      if (!out) {
        let built = '';
        for (let i = 0; i < 128; i++) {
          const ch = readRaw(poe2, bufPtr + i * 2, 'uint16');
          if (ch === null || ch === 0) break;
          built += String.fromCharCode(ch);
        }
        out = built;
      }
    }
  }
  return out;
}

function readChannelABytes(poe2, ab, ae) {
  const out = [];
  const len = ae - ab;
  if (len <= 0) return out;
  if (typeof Memory !== 'undefined' && typeof Memory.read === 'function') {
    try {
      const buf = Memory.read(ab, len);
      if (buf && buf.byteLength === len) {
        const view = new Uint8Array(buf);
        for (let i = 0; i < len; i++) out.push(view[i]);
        return out;
      }
    } catch (_) {}
  }
  for (let q = ab; q < ae; q++) {
    const rowIdx = ru8(poe2, q);
    if (rowIdx !== null) out.push(rowIdx);
  }
  return out;
}

export function readAtlasNode(poe2, nodeAddr) {
  if (!isInGameMemorySafe(poe2) || !isUserPtr(nodeAddr)) return null;

  const gridX = ri32(poe2, nodeAddr + OFFSETS.ATLAS_NODE.GridX);
  const gridY = ri32(poe2, nodeAddr + OFFSETS.ATLAS_NODE.GridY);
  const biomeId = ru8(poe2, nodeAddr + OFFSETS.ATLAS_NODE.BiomeId);
  const statusByte = ru8(poe2, nodeAddr + OFFSETS.ATLAS_NODE.StatusByte);

  const isUnset = statusByte === null || statusByte === 0xff;
  const isFailed = !isUnset && (statusByte & 0x04) !== 0;
  const isCompleted = !isUnset && (statusByte & 0x02) !== 0;
  const isUnlocked = !isUnset && (statusByte & 0x07) === 0x01;

  const endgameMapsRowPtr = r64(poe2, nodeAddr + OFFSETS.ATLAS_NODE.EndgameMapsRow);
  let specialCategoryId = 0;
  let contentSet = null;
  let worldAreaId = '';

  if (isUserPtr(endgameMapsRowPtr)) {
    specialCategoryId = ri32(poe2, endgameMapsRowPtr + OFFSETS.ATLAS_NODE.EndgameMapsSpecialCat) ?? 0;

    const areaHdr = r64(poe2, endgameMapsRowPtr);
    worldAreaId = readWideStringWithFallback(poe2, areaHdr);

    const csFK = r64(poe2, endgameMapsRowPtr + OFFSETS.ATLAS_NODE.EndgameMapsLogbookStr);
    const csStr = readWideStringWithFallback(poe2, csFK);
    contentSet = csStr || null;
  }

  const isLogbook = Boolean(contentSet && /logbook/i.test(contentSet));

  const channelBStats = [];
  const bb = r64(poe2, nodeAddr + OFFSETS.ATLAS_NODE.ChannelBFirst);
  const be = r64(poe2, nodeAddr + OFFSETS.ATLAS_NODE.ChannelBLast);
  const strideB = OFFSETS.ATLAS_NODE.ChannelBStride;
  if (isUserPtr(bb) && isUserPtr(be) && be > bb && be - bb <= 0x1000 && (be - bb) % strideB === 0) {
    for (let q = bb; q < be; q += strideB) {
      const statId = ru32(poe2, q);
      const value = ri32(poe2, q + 4);
      if (statId !== null) {
        channelBStats.push({ statId, value: value ?? 0 });
      }
    }
  }

  const ab = r64(poe2, nodeAddr + OFFSETS.ATLAS_NODE.ChannelAFirst);
  const ae = r64(poe2, nodeAddr + OFFSETS.ATLAS_NODE.ChannelALast);
  const channelAContent =
    isUserPtr(ab) && isUserPtr(ae) && ae > ab && ae - ab <= 0x800 ? readChannelABytes(poe2, ab, ae) : [];

  return {
    gridX,
    gridY,
    biomeId,
    statusByte,
    isUnlocked,
    isCompleted,
    isFailed,
    isUnset,
    endgameMapsRowPtr,
    specialCategoryId,
    contentSet,
    isLogbook,
    worldAreaId,
    channelBStats,
    channelAContent,
  };
}

export function verifyAtlasNodeOffsets(poe2, sampleNode) {
  if (!sampleNode || !isUserPtr(sampleNode.address)) {
    return { ok: false, reason: 'invalid-sample' };
  }
  const decoded = readAtlasNode(poe2, sampleNode.address);
  if (!decoded) {
    return { ok: false, reason: 'unreadable-node' };
  }
  const ok =
    Number.isFinite(decoded.gridX) &&
    Number.isFinite(decoded.gridY) &&
    decoded.gridX === sampleNode.activationX &&
    decoded.gridY === sampleNode.activationY;
  return {
    ok,
    decoded,
    expectedX: sampleNode.activationX,
    expectedY: sampleNode.activationY,
  };
}

export function readAreaMapMods(poe2) {
  if (!poe2 || !isInGameMemorySafe(poe2) || typeof poe2.getAreaInstance !== 'function') {
    return { list: [], map: new Map() };
  }
  let areaInst;
  try {
    areaInst = poe2.getAreaInstance() || 0;
  } catch (_) {
    areaInst = 0;
  }
  if (!isUserPtr(areaInst)) return { list: [], map: new Map() };

  const first = r64(poe2, areaInst + OFFSETS.AREA.MapMods);
  const last = r64(poe2, areaInst + OFFSETS.AREA.MapMods + 8);
  if (!isUserPtr(first) || !isUserPtr(last) || last <= first) return { list: [], map: new Map() };
  const span = last - first;
  if (span % 8 !== 0 || span > 4096 * 8) return { list: [], map: new Map() };

  const firstStat = ri32(poe2, first);
  const firstVal = ri32(poe2, first + 4);
  if (
    _areaMapModsCache &&
    _areaMapModsCache.epoch === _cacheEpoch &&
    _areaMapModsCache.areaInst === areaInst &&
    _areaMapModsCache.first === first &&
    _areaMapModsCache.last === last &&
    _areaMapModsCache.firstStat === firstStat &&
    _areaMapModsCache.firstVal === firstVal
  ) {
    return _areaMapModsCache.result;
  }

  const map = new Map();
  const list = [];
  const count = Math.min(256, Math.floor(span / 8));
  for (let i = 0; i < count; i++) {
    const p = first + i * 8;
    const statId = i === 0 ? firstStat : ri32(poe2, p);
    const value = i === 0 ? firstVal : ri32(poe2, p + 4);
    if (statId !== null && statId > 0) {
      const v = value ?? 0;
      list.push({ statId, value: v });
      map.set(statId, (map.get(statId) || 0) + v);
    }
  }
  const result = { list, map };
  _areaMapModsCache = { epoch: _cacheEpoch, areaInst, first, last, firstStat, firstVal, result };
  return result;
}

let _deployedVecOff = 0;

export function resetDeployedEntitiesProbe() {
  _deployedVecOff = 0;
}

export function getDeployedEntitiesOffset() {
  return _deployedVecOff;
}

function probeDeployedVec(poe2, actorPtr, off, strict) {
  const stride = OFFSETS.ACTOR.DeployedEntityStride;
  const first = r64(poe2, actorPtr + off);
  const last = r64(poe2, actorPtr + off + 8);
  if (!isUserPtr(first) || !isUserPtr(last) || last <= first) return null;
  const span = last - first;
  if (span % stride !== 0 || span > 256 * stride) return null;
  if (strict) {
    if (first % 8 !== 0) return null;
    const n = Math.min(span / stride, 4);
    for (let i = 0; i < n; i++) {
      const id = ru32(poe2, first + i * stride);
      if (id === null || id <= 0 || id >= OFFSETS.ENTITY.VisualIdThreshold) return null;
    }
  }
  return { first, last };
}

function deployedEntriesResolve(poe2, first, last, stride) {
  const n = Math.min((last - first) / stride, 4);
  if (!(n >= 1)) return false;
  let live = 0;
  for (let i = 0; i < n; i++) {
    const id = ru32(poe2, first + i * stride);
    if (id === null || id < 0 || id >= OFFSETS.ENTITY.VisualIdThreshold) return false;
    if (id > 0) live++;
  }
  return live > 0;
}

export function readDeployedEntities(poe2, actorPtr) {
  const out = [];
  if (!isInGameMemorySafe(poe2) || !isUserPtr(actorPtr)) return out;
  const stride = OFFSETS.ACTOR.DeployedEntityStride;
  const def = OFFSETS.ACTOR.DeployedEntities;
  const alt = OFFSETS.ACTOR.DeployedEntitiesAlt;
  let vec = null;
  if (_deployedVecOff) {
    vec = probeDeployedVec(poe2, actorPtr, _deployedVecOff, true);
    if (!vec) {
      const f = readRaw(poe2, actorPtr + _deployedVecOff, 'int64');
      const l = readRaw(poe2, actorPtr + _deployedVecOff + 8, 'int64');
      if (f !== null && l !== null && f === l && isUserPtr(f)) return out;
    }
  }
  if (!vec) {
    vec = probeDeployedVec(poe2, actorPtr, def, false);
    let usedOff = def;
    if (!vec) {
      vec = probeDeployedVec(poe2, actorPtr, alt, true);
      usedOff = alt;
    }
    if (!vec) return out;
    if (deployedEntriesResolve(poe2, vec.first, vec.last, stride)) _deployedVecOff = usedOff;
  }
  const { first, last } = vec;

  for (let p = first; p < last; p += stride) {
    const entityId = ru32(poe2, p) ?? 0;
    const activeSkillsDatId = ri32(poe2, p + 0x04) ?? 0;
    const deployedObjectType = ri32(poe2, p + 0x08) ?? 0;
    const counter = ri32(poe2, p + 0x10) ?? 0;
    if (entityId > 0) {
      out.push({ entityId, activeSkillsDatId, deployedObjectType, counter });
    }
  }
  return out;
}

export function readLifeWard(poe2, entityAddr, out = null) {
  const res = out || {};
  const life = resolveComponent(poe2, entityAddr, 'Life');
  if (!isUserPtr(life)) {
    res.wardCur = 0;
    res.wardMax = 0;
    return res;
  }
  const wardMax = ri32(poe2, life + OFFSETS.LIFE.Ward + OFFSETS.LIFE.VitalTotalOff) ?? 0;
  const wardCur = ri32(poe2, life + OFFSETS.LIFE.Ward + OFFSETS.LIFE.VitalCurOff) ?? 0;
  res.wardCur = Math.max(0, wardCur);
  res.wardMax = Math.max(0, wardMax);
  return res;
}

export function readLifeExtended(poe2, entityAddr) {
  const empty = { wardCur: 0, wardMax: 0, divinityCur: 0, divinityMax: 0, hpRegen: 0, manaRegen: 0, esRegen: 0 };
  const life = resolveComponent(poe2, entityAddr, 'Life');
  if (!isUserPtr(life)) return empty;
  const hpRegen = rf32(poe2, life + OFFSETS.LIFE.Health + OFFSETS.LIFE.VitalRegenOff) ?? 0;
  const manaRegen = rf32(poe2, life + OFFSETS.LIFE.Mana + OFFSETS.LIFE.VitalRegenOff) ?? 0;
  const esRegen = rf32(poe2, life + OFFSETS.LIFE.EnergyShield + OFFSETS.LIFE.VitalRegenOff) ?? 0;
  const wardMax = ri32(poe2, life + OFFSETS.LIFE.Ward + OFFSETS.LIFE.VitalTotalOff) ?? 0;
  const wardCur = ri32(poe2, life + OFFSETS.LIFE.Ward + OFFSETS.LIFE.VitalCurOff) ?? 0;
  const divinityMax = ri32(poe2, life + OFFSETS.LIFE.Divinity + OFFSETS.LIFE.VitalTotalOff) ?? 0;
  const divinityCur = ri32(poe2, life + OFFSETS.LIFE.Divinity + OFFSETS.LIFE.VitalCurOff) ?? 0;
  return {
    wardCur: Math.max(0, wardCur),
    wardMax: Math.max(0, wardMax),
    divinityCur: Math.max(0, divinityCur),
    divinityMax: Math.max(0, divinityMax),
    hpRegen: Number.isFinite(hpRegen) ? hpRegen : 0,
    manaRegen: Number.isFinite(manaRegen) ? manaRegen : 0,
    esRegen: Number.isFinite(esRegen) ? esRegen : 0,
  };
}

export function readMouseOverEntity(poe2) {
  if (!isInGameMemorySafe(poe2) || typeof poe2.getInGameState !== 'function') return 0;
  let igs;
  try {
    igs = poe2.getInGameState() || 0;
  } catch (_) {
    igs = 0;
  }
  if (!isUserPtr(igs)) return 0;
  const host = r64(poe2, igs + OFFSETS.IGS.MouseOverHost);
  if (!isUserPtr(host)) return 0;
  const sub = r64(poe2, host + OFFSETS.MOUSE_OVER.Sub);
  if (!isUserPtr(sub)) return 0;
  const ent = r64(poe2, sub + OFFSETS.MOUSE_OVER.Entity);
  return isUserPtr(ent) ? ent : 0;
}

export function unwrapWorldItemEntity(poe2, entAddr) {
  if (!isInGameMemorySafe(poe2) || !isUserPtr(entAddr)) return 0;
  const wi = resolveComponent(poe2, entAddr, 'WorldItem');
  if (!isUserPtr(wi)) return 0;
  const inner = r64(poe2, wi + OFFSETS.WORLD_ITEM.InnerItem);
  return isUserPtr(inner) ? inner : 0;
}

export function readEntityMetadataPath(poe2, entityAddr) {
  if (!isInGameMemorySafe(poe2) || !isUserPtr(entityAddr)) return '';
  const ed = r64(poe2, entityAddr + OFFSETS.ENTITY.EntityData);
  if (!isUserPtr(ed)) return '';
  return readStdWString(poe2, ed + OFFSETS.DETAILS.Path);
}

function pathBasename(pathStr) {
  if (!pathStr) return '';
  const idx = Math.max(pathStr.lastIndexOf('/'), pathStr.lastIndexOf('\\'));
  return idx >= 0 ? pathStr.slice(idx + 1) : pathStr;
}

function readItemStaticMetadata(poe2, itemAddr) {
  const ed = r64(poe2, itemAddr + OFFSETS.ENTITY.EntityData);
  const cached = _itemStaticCache.get(itemAddr);
  if (cached && cached.ed === ed) return cached;

  const path = readEntityMetadataPath(poe2, itemAddr);
  let baseName = '';
  let uniqueArtKey = '';
  const baseComp = resolveComponent(poe2, itemAddr, 'Base');
  if (isUserPtr(baseComp)) {
    const baseData = r64(poe2, baseComp + OFFSETS.BASE.BaseData);
    if (isUserPtr(baseData)) {
      baseName = readWideStringWithFallback(poe2, baseData + OFFSETS.BASE.BaseDataName);
    }
    const uniqueData = r64(poe2, baseComp + OFFSETS.BASE.UniqueData);
    if (isUserPtr(uniqueData)) {
      const artPath = readWideStringWithFallback(poe2, uniqueData + OFFSETS.BASE.UniqueArtPath);
      if (artPath) uniqueArtKey = pathBasename(artPath).replace(/\.dds$/i, '');
    }
  }

  let maxStackSize = 0;
  const stackComp = resolveComponent(poe2, itemAddr, 'Stack');
  if (isUserPtr(stackComp)) {
    const defPtr = r64(poe2, stackComp + OFFSETS.STACK.DefPtr);
    if (isUserPtr(defPtr)) {
      const maxVal = ri32(poe2, defPtr + OFFSETS.STACK.DefMaxSize);
      if (maxVal !== null && maxVal > 0 && maxVal <= 1000000) {
        maxStackSize = maxVal;
      }
    }
  }

  const record = { ed, path, baseName, uniqueArtKey, maxStackSize };
  if (path || baseName || uniqueArtKey || maxStackSize > 0) {
    if (!cached && _itemStaticCache.size >= MAX_ITEM_STATIC_CACHE) {
      const oldest = _itemStaticCache.keys().next().value;
      if (oldest !== undefined) _itemStaticCache.delete(oldest);
    }
    _itemStaticCache.set(itemAddr, record);
  }
  return record;
}

function readItemMutableModsAndStack(poe2, itemAddr) {
  let rarity = -1;
  let identified = null;
  let corrupted = false;
  let itemLevel = 0;
  let unidentifiedTier = 0;
  let modsFound = false;

  const modsComp = resolveComponent(poe2, itemAddr, 'Mods');
  if (isUserPtr(modsComp)) {
    const r = ri32(poe2, modsComp + OFFSETS.MODS.Rarity);
    if (r !== null && r >= 0 && r <= 3) {
      rarity = r;
      modsFound = true;
    }
    const idByte = ru8(poe2, modsComp + OFFSETS.MODS.Identified);
    if (idByte !== null) {
      identified = idByte !== 0;
      modsFound = true;
    }
    const genLvl = ri32(poe2, modsComp + OFFSETS.MODS.GenerationLevel);
    if (genLvl !== null && genLvl > 0 && genLvl < 200) itemLevel = genLvl;
    const unidTier = ri32(poe2, modsComp + OFFSETS.MODS.UnidentifiedTier);
    if (unidTier !== null && unidTier > 0 && unidTier < 256) unidentifiedTier = unidTier;
    const corr = ru8(poe2, modsComp + OFFSETS.MODS.Corrupted);
    const corr2 = ru8(poe2, modsComp + OFFSETS.MODS.TwiceCorrupted);
    corrupted = Boolean((corr !== null && corr !== 0) || (corr2 !== null && corr2 !== 0));
  } else if (typeof poe2.getItemMods === 'function') {
    try {
      const m = poe2.getItemMods(itemAddr);
      if (m && m.isValid) {
        modsFound = true;
        if (typeof m.rarity === 'number' && m.rarity >= 0 && m.rarity <= 3) rarity = m.rarity;
        if (typeof m.identified === 'boolean') identified = m.identified;
        corrupted = Boolean(m.corrupted || m.twiceCorrupted);
        itemLevel = Number(m.generationLevel || 0) || 0;
        unidentifiedTier = Number(m.unidentifiedTier || 0) || 0;
      }
    } catch (_) {}
  }

  let stackSize = 0;
  const stackComp = resolveComponent(poe2, itemAddr, 'Stack');
  if (isUserPtr(stackComp)) {
    const cnt = ri32(poe2, stackComp + OFFSETS.STACK.Count);
    if (cnt !== null && cnt > 0 && cnt <= 100000000) stackSize = cnt;
  }

  return { modsFound, rarity, identified, corrupted, itemLevel, unidentifiedTier, stackSize };
}

export function readItemEntityMetadata(poe2, itemAddr) {
  if (!isInGameMemorySafe(poe2) || !isUserPtr(itemAddr)) return null;
  const stat = readItemStaticMetadata(poe2, itemAddr);
  const mut = readItemMutableModsAndStack(poe2, itemAddr);
  if (!stat.path && !stat.baseName && !stat.uniqueArtKey && !mut.modsFound && mut.stackSize <= 0) {
    return null;
  }
  return {
    innerAddr: itemAddr,
    path: stat.path,
    baseName: stat.baseName,
    uniqueArtKey: stat.uniqueArtKey,
    rarity: mut.rarity,
    identified: mut.identified,
    corrupted: mut.corrupted,
    itemLevel: mut.itemLevel,
    unidentifiedTier: mut.unidentifiedTier,
    stackSize: mut.stackSize,
    maxStackSize: stat.maxStackSize,
  };
}

export function readWorldItemMetadata(poe2, entityOrAddr) {
  if (!isInGameMemorySafe(poe2) || !entityOrAddr) return null;
  const addr = typeof entityOrAddr === 'object' ? Number(entityOrAddr.address) || 0 : Number(entityOrAddr) || 0;
  if (!isUserPtr(addr)) return null;
  const inner = unwrapWorldItemEntity(poe2, addr);
  if (!isUserPtr(inner)) return null;
  return readItemEntityMetadata(poe2, inner);
}

const TERRAIN_DATA_OFF = 0xd0;
const TERRAIN_DATA_END_OFF = 0xd8;
const TERRAIN_WIDTH_BYTES_OFF = 0x130;
const MAX_TERRAIN_BYTES = 0x5f5e100;
const MAX_TERRAIN_DIM = 8192;
const NIBBLE_CHUNK_SHIFT = 10;
const NIBBLE_CHUNK_SIZE = 1 << NIBBLE_CHUNK_SHIFT;
const NIBBLE_CHUNK_MASK = NIBBLE_CHUNK_SIZE - 1;
const NIBBLE_KNOWN_BYTES = NIBBLE_CHUNK_SIZE >>> 3;
const NIBBLE_MAX_CHUNKS = 128;

export function createTerrainNibbleReader(api) {
  if (!api || typeof api.readMemory !== 'function' || !isInGameMemorySafe(api)) return null;
  let areaPtr = 0;
  try {
    if (typeof api.getAreaInstance === 'function') {
      areaPtr = Number(api.getAreaInstance()) || 0;
    }
    if (!isUserPtr(areaPtr) && typeof api.getAreaInfo === 'function') {
      areaPtr = Number(api.getAreaInfo()?.areaInstance) || 0;
    }
    if (!isUserPtr(areaPtr) && typeof api.getInGameState === 'function') {
      const igs = Number(api.getInGameState()) || 0;
      if (isUserPtr(igs)) areaPtr = r64(api, igs + OFFSETS.IGS.AreaInstance);
    }
  } catch (_) {
    return null;
  }
  if (!isUserPtr(areaPtr)) return null;

  const meta = areaPtr + OFFSETS.AREA.TerrainMetadata;
  const dataPtr = r64(api, meta + TERRAIN_DATA_OFF);
  const endPtr = r64(api, meta + TERRAIN_DATA_END_OFF);
  const bytesPerRow = ru32(api, meta + TERRAIN_WIDTH_BYTES_OFF);
  if (!isUserPtr(dataPtr) || !isUserPtr(endPtr) || endPtr <= dataPtr || !bytesPerRow || bytesPerRow <= 0) {
    return null;
  }
  const span = endPtr - dataPtr;
  if (span > MAX_TERRAIN_BYTES || span < bytesPerRow) return null;
  const height = Math.floor(span / bytesPerRow);
  const width = bytesPerRow * 2;
  if (height <= 0 || height > MAX_TERRAIN_DIM || width > MAX_TERRAIN_DIM) return null;

  if (
    _nibbleReaderCache &&
    _nibbleReaderCache.api === api &&
    _nibbleReaderCache.areaPtr === areaPtr &&
    _nibbleReaderCache.dataPtr === dataPtr &&
    _nibbleReaderCache.bytesPerRow === bytesPerRow &&
    _nibbleReaderCache.span === span
  ) {
    return _nibbleReaderCache.reader;
  }

  const chunks = new Map();
  let lastChunkId = -1;
  let lastChunk = null;

  const getChunk = (chunkId) => {
    if (chunkId === lastChunkId && lastChunk) return lastChunk;
    let ch = chunks.get(chunkId);
    if (!ch) {
      if (chunks.size >= NIBBLE_MAX_CHUNKS) {
        const oldestKey = chunks.keys().next().value;
        ch = chunks.get(oldestKey);
        chunks.delete(oldestKey);
        if (ch) ch.known.fill(0);
      }
      if (!ch) {
        ch = {
          bytes: new Uint8Array(NIBBLE_CHUNK_SIZE),
          known: new Uint8Array(NIBBLE_KNOWN_BYTES),
        };
      }
      chunks.set(chunkId, ch);
    }
    lastChunkId = chunkId;
    lastChunk = ch;
    return ch;
  };

  const hostWalkFallback = (ix, iy) => {
    if (typeof api.isWalkable !== 'function') return 0;
    try {
      return api.isWalkable(ix, iy) ? 2 : 0;
    } catch (_) {
      return 0;
    }
  };

  const getNibble = (x, y) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (ix < 0 || iy < 0 || ix >= width || iy >= height) return 0;
    const byteIdx = iy * bytesPerRow + (ix >>> 1);
    if (byteIdx < 0 || byteIdx >= span) return 0;
    const chunkId = byteIdx >>> NIBBLE_CHUNK_SHIFT;
    const localIdx = byteIdx & NIBBLE_CHUNK_MASK;
    const ch = getChunk(chunkId);
    if ((ch.known[localIdx >>> 3] & (1 << (localIdx & 7))) === 0) {
      const aligned = byteIdx & ~3;
      const localAligned = aligned & NIBBLE_CHUNK_MASK;
      if (aligned + 4 <= span && localAligned + 4 <= NIBBLE_CHUNK_SIZE) {
        const word = ru32(api, dataPtr + aligned);
        if (word !== null) {
          ch.bytes[localAligned] = word & 0xff;
          ch.bytes[localAligned + 1] = (word >>> 8) & 0xff;
          ch.bytes[localAligned + 2] = (word >>> 16) & 0xff;
          ch.bytes[localAligned + 3] = (word >>> 24) & 0xff;
          for (let k = 0; k < 4; k++) {
            const bi = localAligned + k;
            ch.known[bi >>> 3] |= 1 << (bi & 7);
          }
        } else {
          return hostWalkFallback(ix, iy);
        }
      } else {
        const b = ru8(api, dataPtr + byteIdx);
        if (b !== null) {
          ch.bytes[localIdx] = b & 0xff;
          ch.known[localIdx >>> 3] |= 1 << (localIdx & 7);
        } else {
          return hostWalkFallback(ix, iy);
        }
      }
    }
    return (ch.bytes[localIdx] >>> ((ix & 1) * 4)) & 0x0f;
  };

  const reader = {
    width,
    height,
    bytesPerRow,
    getNibble,
    isPlayerWalkable: (x, y) => getNibble(x, y) >= 2,
    getChunkCount: () => chunks.size,
    pathHasClearance: (path, minNib = 2) => {
      if (!Array.isArray(path) || path.length === 0) return true;
      const start = path.length > 5 ? 2 : 0;
      const end = path.length > 5 ? path.length - 2 : path.length;
      for (let i = start; i < end; i++) {
        const pt = path[i];
        const px = Number(pt?.x ?? pt?.[0]);
        const py = Number(pt?.y ?? pt?.[1]);
        if (Number.isFinite(px) && Number.isFinite(py) && getNibble(px, py) < minNib) {
          return false;
        }
      }
      return true;
    },
  };

  _nibbleReaderCache = { api, areaPtr, dataPtr, bytesPerRow, span, reader };
  return reader;
}

export function readItemQuality(poe2, itemOrWorldAddr) {
  if (!isInGameMemorySafe(poe2) || !isUserPtr(itemOrWorldAddr)) return 0;
  let target = itemOrWorldAddr;
  let qComp = resolveComponent(poe2, target, 'Quality');
  if (!isUserPtr(qComp)) {
    const inner = unwrapWorldItemEntity(poe2, target);
    if (isUserPtr(inner)) {
      target = inner;
      qComp = resolveComponent(poe2, target, 'Quality');
    }
  }
  if (!isUserPtr(qComp)) return 0;
  const val = ri32(poe2, qComp + OFFSETS.QUALITY.Value);
  if (val === null || val < 0 || val > 100) return 0;
  return val;
}

function isLikelyItemEntity(poe2, cand) {
  if (!isUserPtr(cand)) return false;
  if (
    isUserPtr(resolveComponent(poe2, cand, 'Mods')) ||
    isUserPtr(resolveComponent(poe2, cand, 'Base')) ||
    isUserPtr(resolveComponent(poe2, cand, 'RenderItem')) ||
    isUserPtr(resolveComponent(poe2, cand, 'WorldItem'))
  ) {
    return true;
  }
  if (typeof poe2.getItemMods === 'function') {
    try {
      const m = poe2.getItemMods(cand);
      if (m && m.isValid) return true;
    } catch (_) {}
  }
  return false;
}

const _HOVER_ITEM_OFFS = Object.freeze([OFFSETS.UI_HOVER.ItemPrimary, OFFSETS.UI_HOVER.ItemAlt]);

function probeUiElementForItemEntity(poe2, el) {
  if (!isUserPtr(el)) return 0;
  const offs = _HOVER_ITEM_OFFS;
  for (let i = 0; i < offs.length; i++) {
    const cand = r64(poe2, el + offs[i]);
    if (isLikelyItemEntity(poe2, cand)) {
      return unwrapWorldItemEntity(poe2, cand) || cand;
    }
  }
  const view = r64(poe2, el + OFFSETS.UI_HOVER.ViewOff);
  if (isUserPtr(view) && view !== el) {
    for (let i = 0; i < offs.length; i++) {
      const cand = r64(poe2, view + offs[i]);
      if (isLikelyItemEntity(poe2, cand)) {
        return unwrapWorldItemEntity(poe2, cand) || cand;
      }
    }
  }
  return 0;
}

export function readHoveredUiItemEntity(poe2) {
  if (!isInGameMemorySafe(poe2) || typeof poe2.getInGameState !== 'function') return 0;
  let igs;
  try {
    igs = poe2.getInGameState() || 0;
  } catch (_) {
    igs = 0;
  }
  if (!isUserPtr(igs)) return 0;
  const hoverPrimary = r64(poe2, igs + OFFSETS.IGS.UIHover);
  const foundPrimary = probeUiElementForItemEntity(poe2, hoverPrimary);
  if (isUserPtr(foundPrimary)) return foundPrimary;
  const hoverAlt = r64(poe2, igs + OFFSETS.IGS.UIHoverAlt);
  if (hoverAlt !== hoverPrimary) {
    const foundAlt = probeUiElementForItemEntity(poe2, hoverAlt);
    if (isUserPtr(foundAlt)) return foundAlt;
  }
  return 0;
}

function readU16StridedPassiveVec(poe2, structPtr, vecOff) {
  if (!isUserPtr(structPtr)) return [];
  const first = r64(poe2, structPtr + vecOff);
  const last = r64(poe2, structPtr + vecOff + 8);
  const stride = OFFSETS.PASSIVE_TREE.EntryStride;
  if (!isUserPtr(first) || !isUserPtr(last) || last <= first) return [];
  const span = last - first;
  if (span % stride !== 0) return [];
  const count = Math.floor(span / stride);
  if (count <= 0 || count > OFFSETS.PASSIVE_TREE.AllocMax) return [];
  const seen = new Set();
  const ids = [];
  for (let i = 0; i < count; i++) {
    const raw = ru32(poe2, first + i * stride);
    if (raw === null) continue;
    const gid = raw & 0xffff;
    if (gid > 0 && gid < 0xffff && !seen.has(gid)) {
      seen.add(gid);
      ids.push(gid);
    }
  }
  return ids;
}

function allIdsPassValidator(ids, isKnownId) {
  if (!Array.isArray(ids) || ids.length === 0) return false;
  if (typeof isKnownId !== 'function') return true;
  for (let i = 0; i < ids.length; i++) {
    if (!isKnownId(ids[i])) return false;
  }
  return true;
}

function readUiChildByIndex(poe2, parentAddr, childIdx) {
  if (!isUserPtr(parentAddr) || childIdx < 0) return 0;
  const first = r64(poe2, parentAddr + OFFSETS.UI.ChildrenFirst);
  const last = r64(poe2, parentAddr + OFFSETS.UI.ChildrenLast);
  if (!isUserPtr(first) || !isUserPtr(last) || last <= first) return 0;
  const span = last - first;
  if (span % 8 !== 0 || span > 4096 * 8) return 0;
  if (childIdx * 8 >= span) return 0;
  const child = r64(poe2, first + childIdx * 8);
  return isUserPtr(child) ? child : 0;
}

const _PASSIVE_NODE_CHAINS = Object.freeze([
  Object.freeze([OFFSETS.PASSIVE_TREE.NodeInfoPtr055, OFFSETS.PASSIVE_TREE.NodeSkillPtr055]),
  Object.freeze([OFFSETS.PASSIVE_TREE.NodeInfoPtr, OFFSETS.PASSIVE_TREE.NodeSkillPtr]),
]);

export function readPassiveTreeNodeGraphId(poe2, elAddr) {
  if (!isInGameMemorySafe(poe2) || !isUserPtr(elAddr)) return 0;
  const chains = _PASSIVE_NODE_CHAINS;
  for (let i = 0; i < chains.length; i++) {
    const infoPtr = r64(poe2, elAddr + chains[i][0]);
    if (!isUserPtr(infoPtr) || infoPtr === elAddr || r64(poe2, infoPtr + OFFSETS.UI.Self) === infoPtr) {
      continue;
    }
    const skillRow = r64(poe2, infoPtr + chains[i][1]);
    if (!isUserPtr(skillRow) || skillRow === infoPtr || skillRow === elAddr) continue;
    const raw = readRaw(poe2, skillRow + OFFSETS.PASSIVE_TREE.NodeGraphIdOff, 'uint16');
    const gid =
      raw !== null ? raw & 0xffff : (ru32(poe2, skillRow + OFFSETS.PASSIVE_TREE.NodeGraphIdOff) ?? 0) & 0xffff;
    if (gid > 0 && gid < 0xffff) return gid;
  }
  return 0;
}

export function readAllocatedPassiveNodeIds(poe2, opts = null) {
  if (!isInGameMemorySafe(poe2)) return [];
  const isKnownId = typeof opts?.isKnownId === 'function' ? opts.isKnownId : null;

  const uiRoot = getGameUi(poe2);
  const candidatePanels = [];
  if (isUserPtr(opts?.passivePanelAddr)) candidatePanels.push(opts.passivePanelAddr);
  if (isUserPtr(uiRoot)) {
    const p25 = readUiChildByIndex(poe2, uiRoot, 25);
    if (isUserPtr(p25)) candidatePanels.push(p25);
    const p23 = readUiChildByIndex(poe2, uiRoot, 23);
    if (isUserPtr(p23) && p23 !== p25) candidatePanels.push(p23);
  }
  const uiChains = OFFSETS.PASSIVE_TREE.UiStateChains;
  for (let p = 0; p < candidatePanels.length; p++) {
    const canvas = readUiChildByIndex(poe2, candidatePanels[p], OFFSETS.PASSIVE_TREE.CanvasSlot) || candidatePanels[p];
    if (!isUserPtr(canvas)) continue;
    for (let c = 0; c < uiChains.length; c++) {
      const statePtr = r64(poe2, canvas + uiChains[c][0]);
      if (!isUserPtr(statePtr) || statePtr === canvas) continue;
      const ids = readU16StridedPassiveVec(poe2, statePtr, uiChains[c][1]);
      if (ids.length > 0 && allIdsPassValidator(ids, isKnownId)) {
        return ids;
      }
    }
  }

  let igs = 0;
  if (typeof poe2.getInGameState === 'function') {
    try {
      igs = poe2.getInGameState() || 0;
    } catch (_) {
      igs = 0;
    }
  }
  const areaInst = isUserPtr(igs) ? r64(poe2, igs + OFFSETS.IGS.AreaInstance) : 0;
  if (!isUserPtr(areaInst)) return [];
  const serverData = r64(poe2, areaInst + OFFSETS.AREA.ServerData);
  const bases = isUserPtr(serverData) ? [areaInst, serverData] : [areaInst];
  const hops = OFFSETS.PASSIVE_TREE.HopChain;
  for (let b = 0; b < bases.length; b++) {
    let cur = bases[b];
    const visited = new Set([cur]);
    let ok = true;
    for (let h = 0; h < hops.length; h++) {
      const next = r64(poe2, cur + hops[h]);
      if (!isUserPtr(next) || visited.has(next)) {
        ok = false;
        break;
      }
      visited.add(next);
      cur = next;
    }
    if (!ok) continue;
    const ids = readU16StridedPassiveVec(poe2, cur, OFFSETS.PASSIVE_TREE.AllocVecBegin);
    if (ids.length > 0 && allIdsPassValidator(ids, isKnownId)) {
      return ids;
    }
  }
  return [];
}

export function readAtlasPlayerHideout(poe2, nodeAddr) {
  if (!isInGameMemorySafe(poe2) || !isUserPtr(nodeAddr)) return null;
  const hoPtr = r64(poe2, nodeAddr + OFFSETS.ATLAS_NODE.PlayerHideout);
  if (!isUserPtr(hoPtr)) return null;
  const owner = readStdWString(poe2, hoPtr);
  const rewardRow = r64(poe2, hoPtr + 0x20);
  let rewardName = '';
  let modifier = '';
  if (isUserPtr(rewardRow)) {
    rewardName =
      readWideStringWithFallback(poe2, rewardRow + 0x1e) ||
      readWideStringWithFallback(poe2, rewardRow + 0x20) ||
      readWideStringWithFallback(poe2, rewardRow + 0x08);
    const modPtr = r64(poe2, hoPtr + 0x28);
    if (isUserPtr(modPtr)) {
      modifier = readStdWString(poe2, modPtr) || readWideStringWithFallback(poe2, modPtr);
    }
  }
  if (!owner && !rewardName && !modifier) return null;
  return { owner, rewardName, modifier };
}

const _TMT_MAT1 = 0x8f7011ee >>> 0;
const _TMT_MAT2 = 0xfc78ff1f >>> 0;
const _TMT_TMAT = 0x3793fdff >>> 0;

function _tmtNextState(s) {
  const oldS1 = s[1] >>> 0;
  const oldS2 = s[2] >>> 0;
  let x = ((s[0] & 0x7fffffff) ^ oldS1 ^ oldS2) >>> 0;
  const t = (s[3] ^ (s[3] << 1)) >>> 0;
  x = ((x >>> 1) ^ x ^ t) >>> 0;
  const mag = x & 1 ? 0xffffffff : 0;
  s[0] = oldS1;
  s[1] = ((mag & _TMT_MAT1) ^ oldS2) >>> 0;
  s[2] = ((mag & _TMT_MAT2) ^ ((x << 10) >>> 0) ^ t) >>> 0;
  s[3] = x >>> 0;
}

export function tinyMt32Seed(w0, w1, w2, w3) {
  const s = new Uint32Array([0x40336052, 0xcfa3723c, 0x3cac5f71, 0x3793fdff]);
  const w = [w0 >>> 0, w1 >>> 0, w2 >>> 0, w3 >>> 0];
  let r = 1;
  for (let i = 0; i < 4; i++) {
    const a = (r + 1) & 3;
    const b = r & 3;
    const c = (r + 3) & 3;
    const x = (s[a] ^ s[c] ^ s[b]) >>> 0;
    const h = Math.imul(((x >>> 27) ^ x) >>> 0, 0x19660d) >>> 0;
    s[a] = (s[a] + h) >>> 0;
    const h2 = (h + w[i] + r) >>> 0;
    s[(r + 2) & 3] = (s[(r + 2) & 3] + h2) >>> 0;
    s[b] = h2;
    r = a;
  }
  for (let k = 0; k < 3; k++) {
    const a = (r + 1) & 3;
    const b = r & 3;
    const c = (r + 3) & 3;
    const x = (s[a] ^ s[c] ^ s[b]) >>> 0;
    const h = Math.imul(((x >>> 27) ^ x) >>> 0, 0x19660d) >>> 0;
    const h2 = (h + r) >>> 0;
    s[a] = (s[a] + h) >>> 0;
    s[(r + 2) & 3] = (s[(r + 2) & 3] + h2) >>> 0;
    s[b] = h2;
    r = a;
  }
  for (let k = 0; k < 4; k++) {
    const a = (r + 1) & 3;
    const b = r & 3;
    const c = (r + 3) & 3;
    let x = (s[c] + s[a] + s[b]) >>> 0;
    x = Math.imul(((x >>> 27) ^ x) >>> 0, 0x5d588b65) >>> 0;
    const y = (x - r) >>> 0;
    s[a] = (s[a] ^ x) >>> 0;
    s[(r + 2) & 3] = (s[(r + 2) & 3] ^ y) >>> 0;
    s[b] = y;
    r = a;
  }
  for (let k = 0; k < 8; k++) _tmtNextState(s);
  return s;
}

export function tinyMt32Next(st) {
  const oldS1 = st[1] >>> 0;
  const oldS2 = st[2] >>> 0;
  let x = ((st[0] & 0x7fffffff) ^ oldS1 ^ oldS2) >>> 0;
  const t = (st[3] ^ (st[3] << 1)) >>> 0;
  x = ((x >>> 1) ^ x ^ t) >>> 0;
  const mag = x & 1 ? 0xffffffff : 0;
  const newS2 = ((mag & _TMT_MAT2) ^ ((x << 10) >>> 0) ^ t) >>> 0;
  st[0] = oldS1;
  st[1] = ((mag & _TMT_MAT1) ^ oldS2) >>> 0;
  st[2] = newS2;
  st[3] = x >>> 0;
  const v = ((newS2 >>> 8) + oldS1) >>> 0;
  const magt = v & 1 ? 0xffffffff : 0;
  return ((magt & _TMT_TMAT) ^ v ^ x) >>> 0;
}

export function tinyMt32RandBelow(st, n) {
  const bound = n >>> 0;
  if (bound <= 1) return 0;
  const M = 0xffffffff;
  const qMax = Math.floor(M / bound);
  const remM = M % bound;
  for (let guard = 0; guard < 1024; guard++) {
    const r = tinyMt32Next(st);
    if (qMax <= Math.floor(r / bound) && remM !== bound - 1) continue;
    return r % bound;
  }
  return tinyMt32Next(st) % bound;
}

export function readAtlasRitualLine(poe2, panelAddr) {
  if (!isInGameMemorySafe(poe2) || !isUserPtr(panelAddr)) return null;
  const lineMode = ru8(poe2, panelAddr + OFFSETS.ATLAS_PANEL.LineMode) ?? 0;
  const lineId = ru32(poe2, panelAddr + OFFSETS.ATLAS_PANEL.LineId) ?? 0;
  return { lineMode, isRitualLine: lineMode === 6, lineId };
}

export function readRuneStationMonolith(poe2, entityOrAddr) {
  if (!isInGameMemorySafe(poe2) || !entityOrAddr) return null;
  const entityAddr =
    typeof entityOrAddr === 'number'
      ? entityOrAddr
      : Number(entityOrAddr.address || entityOrAddr.entityAddress || entityOrAddr.ptr || 0);
  if (!isUserPtr(entityAddr)) return null;

  let collected = false;
  const iconComp = resolveComponent(poe2, entityAddr, 'MinimapIcon');
  if (isUserPtr(iconComp)) {
    const cFlag = ri32(poe2, iconComp + OFFSETS.ENTITY.MinimapIconCompleted);
    if (cFlag !== null && cFlag !== 0) collected = true;
  }

  const fail = { resolved: false, holeCount: 0, anchorIdx: -1, anchorPos: -1, isUnique: false, collected };
  const smComp = resolveComponent(poe2, entityAddr, 'StateMachine');
  if (!isUserPtr(smComp)) return fail;

  const first = r64(poe2, smComp + OFFSETS.ENTITY.StateMachineListenerVec);
  const last = r64(poe2, smComp + OFFSETS.ENTITY.StateMachineListenerVec + 8);
  if (!isUserPtr(first) || !isUserPtr(last) || last <= first) return fail;
  const span = last - first;
  if (span % 8 !== 0 || span > 256 * 8) return fail;
  const count = span / 8;

  const RS = OFFSETS.RUNE_STATION;
  let station = 0;
  for (let i = 0; i < count; i++) {
    const node = r64(poe2, first + i * 8);
    if (!isUserPtr(node)) continue;
    const sub = r64(poe2, node);
    if (!isUserPtr(sub)) continue;
    const candA = sub - RS.ListenerSub;
    if (isUserPtr(candA) && r64(poe2, candA + RS.Owner) === entityAddr) {
      station = candA;
      break;
    }
    const candB = sub - RS.ListenerSubFallback;
    if (isUserPtr(candB) && r64(poe2, candB + RS.Owner) === entityAddr) {
      station = candB;
      break;
    }
  }
  if (!isUserPtr(station)) return fail;

  const holes = ri32(poe2, station + RS.HoleCount);
  if (holes === null || holes <= 0 || holes > 16) return fail;
  const pos = ri32(poe2, station + RS.AnchorPos) ?? 0;

  const rowRaw = readRaw(poe2, station + RS.AnchorRef, 'int64');
  if (rowRaw === null || rowRaw === undefined) return fail;
  const rowPtr = r64(poe2, station + RS.AnchorRef);
  if (!rowPtr) {
    return { resolved: true, holeCount: holes, anchorIdx: -1, anchorPos: -1, isUnique: true, collected };
  }
  if (!isUserPtr(rowPtr)) {
    return { resolved: false, holeCount: holes, anchorIdx: -1, anchorPos: pos, isUnique: false, collected };
  }

  const holder = r64(poe2, station + RS.AnchorHolder);
  const tblPtr = isUserPtr(holder) ? r64(poe2, holder + RS.AnchorHolderTablePtr) : 0;
  const tableBase = isUserPtr(tblPtr) ? r64(poe2, tblPtr) : 0;
  if (!isUserPtr(tableBase) || rowPtr < tableBase) {
    return { resolved: false, holeCount: holes, anchorIdx: -1, anchorPos: pos, isUnique: false, collected };
  }

  const delta = rowPtr - tableBase;
  let idx = -1;
  if (delta % RS.RuneStride === 0) {
    const c = Math.floor(delta / RS.RuneStride);
    if (c >= 0 && c < RS.RuneCount) idx = c;
  } else if (delta % RS.RuneStrideFallback === 0) {
    const c = Math.floor(delta / RS.RuneStrideFallback);
    if (c >= 0 && c < RS.RuneCount) idx = c;
  }

  if (idx < 0) {
    return { resolved: false, holeCount: holes, anchorIdx: -1, anchorPos: pos, isUnique: false, collected };
  }
  return { resolved: true, holeCount: holes, anchorIdx: idx, anchorPos: pos, isUnique: false, collected };
}

function readNarrowStdString(poe2, addr, maxLen = 64) {
  const size = r64(poe2, addr + 0x10);
  const cap = r64(poe2, addr + 0x18);
  if (!(size > 0) || size > maxLen || size > cap || cap > 65536) return '';
  const data = cap <= 15 ? addr : r64(poe2, addr);
  if (!isUserPtr(data)) return '';
  let out = '';
  for (let i = 0; i < size; i++) {
    const b = ru8(poe2, data + i);
    if (b === null || b < 0x20 || b > 0x7e) return '';
    out += String.fromCharCode(b);
  }
  return out;
}

export function readStateMachineStates(poe2, smComp, opts = null) {
  if (!isUserPtr(smComp)) return null;
  const beg = r64(poe2, smComp + OFFSETS.ENTITY.StateMachineStatesBegin);
  const end = r64(poe2, smComp + OFFSETS.ENTITY.StateMachineStatesBegin + 8);
  if (!isUserPtr(beg) || !isUserPtr(end) || end <= beg || (end - beg) % 8 !== 0) return null;
  const total = (end - beg) / 8;
  if (total > 4096) return null;
  const max = Math.max(1, Math.min(Number(opts?.max) || 64, 256));
  const n = Math.min(total, max);
  const states = [];
  for (let i = 0; i < n; i++) {
    const lo = ri32(poe2, beg + i * 8);
    const hi = ri32(poe2, beg + i * 8 + 4);
    if (lo === null || hi === null) return null;
    states.push(hi === 0 || hi === -1 ? lo : hi * 4294967296 + (lo >>> 0));
  }
  let named = null;
  if (opts?.withNames !== false) {
    const holder = r64(poe2, smComp + OFFSETS.ENTITY.StateMachineStatesPtr);
    const arr = isUserPtr(holder) ? r64(poe2, holder + OFFSETS.ENTITY.StateMachineNamesArr) : 0;
    if (isUserPtr(arr)) {
      let nameList = _smNamesCache.get(arr);
      if (!nameList || nameList.length < n) {
        nameList = [];
        for (let i = 0; i < n; i++) {
          nameList.push(readNarrowStdString(poe2, arr + i * OFFSETS.ENTITY.StateMachineNameStride));
        }
        if (_smNamesCache.size >= 128) _smNamesCache.clear();
        _smNamesCache.set(arr, nameList);
      }
      for (let i = 0; i < n; i++) {
        const nm = nameList[i];
        if (!nm) continue;
        if (!named) named = {};
        named[nm] = states[i];
      }
    }
  }
  return { states, named };
}

export function readStateMachineLegacyCurrent(poe2, smComp, maxVal = 64) {
  if (!isUserPtr(smComp)) return null;
  if (readStateMachineStates(poe2, smComp, { withNames: false, max: 1 })) return null;
  const raw = ri32(poe2, smComp + OFFSETS.ENTITY.StateMachineCurrent);
  return raw !== null && raw >= 0 && raw <= maxVal ? raw : null;
}

export function readAreaInstancePtr(poe2) {
  if (!poe2 || !isInGameMemorySafe(poe2)) return 0;
  let inst = 0;
  if (typeof poe2.getAreaInstance === 'function') {
    try {
      inst = Number(poe2.getAreaInstance()) || 0;
    } catch (_) {
      inst = 0;
    }
  }
  if (!isUserPtr(inst) && typeof poe2.getInGameState === 'function') {
    try {
      const igs = Number(poe2.getInGameState()) || 0;
      inst = isUserPtr(igs) ? r64(poe2, igs + OFFSETS.IGS.AreaInstance) : 0;
    } catch (_) {
      inst = 0;
    }
  }
  return isUserPtr(inst) ? inst : 0;
}

export function readMinimapIconCompleted(poe2, entityOrAddr) {
  if (entityOrAddr && typeof entityOrAddr === 'object') {
    const direct = entityOrAddr.minimapIconCompleted;
    if (typeof direct === 'boolean') return direct;
  }
  if (!poe2 || !isInGameMemorySafe(poe2) || !entityOrAddr) return null;
  const entityAddr =
    typeof entityOrAddr === 'number'
      ? entityOrAddr
      : Number(entityOrAddr.address || entityOrAddr.entityAddr || entityOrAddr.entityAddress || 0);
  if (!isUserPtr(entityAddr)) return null;
  const iconComp = resolveComponent(poe2, entityAddr, 'MinimapIcon');
  if (!isUserPtr(iconComp)) return null;
  const flag = ri32(poe2, iconComp + OFFSETS.ENTITY.MinimapIconCompleted);
  return flag === null ? null : flag !== 0;
}

export function readCheckpointState(poe2, entityOrAddr) {
  const isObj = Boolean(entityOrAddr && typeof entityOrAddr === 'object');
  const pathStr = isObj
    ? String(entityOrAddr.path || entityOrAddr.baseEntityPath || entityOrAddr.name || entityOrAddr.label || '')
    : '';
  const isBossCheckpoint = /AreaNodeBossCheckpoint|BossCheckpoint/i.test(pathStr);
  let state = -1;
  if (isObj) {
    const direct = entityOrAddr.checkpointState ?? entityOrAddr.stateMachineCurrent;
    if (direct !== undefined && direct !== null && Number.isFinite(Number(direct))) {
      const d = Math.trunc(Number(direct));
      if (d >= 0 && d <= 64) state = d;
    }
  }
  if (state < 0 && poe2 && isInGameMemorySafe(poe2)) {
    const entityAddr =
      typeof entityOrAddr === 'number' ? entityOrAddr : Number(entityOrAddr?.address || entityOrAddr?.entityAddr || 0);
    if (isUserPtr(entityAddr)) {
      const smComp = resolveComponent(poe2, entityAddr, 'StateMachine');
      if (isUserPtr(smComp)) {
        const sm = readStateMachineStates(poe2, smComp, { max: 32 });
        const named = sm?.named?.checkpoint_state;
        if (Number.isFinite(named) && named >= 0 && named <= 64) state = named;
        else if (!sm) {
          const raw = readStateMachineLegacyCurrent(poe2, smComp, 64);
          if (raw !== null) state = raw;
        }
      }
    }
  }
  const isLit = state === 1 || state === 2;
  const isCurrent = state === 2;
  const isUnlit = state === 0;
  const stateLabel = isCurrent
    ? 'current'
    : isLit
      ? 'lit'
      : isUnlit
        ? 'unlit'
        : state >= 0
          ? `state_${state}`
          : 'unknown';
  return { state, isLit, isUnlit, isCurrent, isBossCheckpoint, stateLabel };
}

const CORE_HEALTH_STAT_KEYS = Object.freeze([
  'maximum_life',
  'armour',
  'evasion_rating',
  'maximum_energy_shield',
  'sanctum_maximum_honour',
]);

function hexPtr(p) {
  return isUserPtr(p) ? `0x${Math.trunc(p).toString(16)}` : '0x0';
}

function safeCall(obj, fnName) {
  if (!obj || typeof obj[fnName] !== 'function') return null;
  try {
    return obj[fnName]();
  } catch (_) {
    return null;
  }
}

function probeGameStateChannel(poe2) {
  const igs = Number(safeCall(poe2, 'getInGameState')) || 0;
  if (!isUserPtr(igs)) {
    return {
      igs: 0,
      player: null,
      verdict: {
        id: 'game_state',
        label: 'InGameState & LocalPlayer',
        status: 'OFFLINE',
        detail: 'Not in-game (InGameState=0). Load into town, hideout, or a map to audit live offsets.',
      },
    };
  }

  const player = safeCall(poe2, 'getLocalPlayer');
  const pAddr = Number(player?.address) || 0;
  if (!player || !isUserPtr(pAddr)) {
    return {
      igs,
      player: null,
      verdict: {
        id: 'game_state',
        label: 'InGameState & LocalPlayer',
        status: 'WARN',
        detail: `InGameState ${hexPtr(igs)} active, awaiting LocalPlayer (loading screen?).`,
      },
    };
  }

  const meta = String(player.metadataPath || player.name || '');
  const hpCur = Number(player.healthCurrent) || 0;
  const hpMax = Number(player.healthMax) || 0;
  const hasIdentity = meta.startsWith('Metadata/') || Number(player.id) > 0 || hpMax > 0;
  return {
    igs,
    player,
    verdict: {
      id: 'game_state',
      label: 'InGameState & LocalPlayer',
      status: hasIdentity ? 'OK' : 'DRIFT',
      detail: hasIdentity
        ? `IGS ${hexPtr(igs)} | Player ${hexPtr(pAddr)} (HP ${hpCur}/${hpMax})`
        : `Player ${hexPtr(pAddr)} missing metadata/id/HP fields`,
    },
  };
}

export function validateTerrainRowStride(bytesPerRow, totalTilesX) {
  const bpr = Number(bytesPerRow);
  const tilesX = Number(totalTilesX);
  if (!Number.isFinite(bpr) || !Number.isFinite(tilesX) || bpr <= 0 || tilesX <= 0) return null;
  return Math.abs(bpr * 2 - tilesX * 23) <= 1;
}

function probeAreaTerrainChannel(poe2, igs) {
  let ai = Number(safeCall(poe2, 'getAreaInstance')) || 0;
  if (!isUserPtr(ai) && isUserPtr(igs)) {
    ai = r64(poe2, igs + OFFSETS.IGS.AreaInstance);
  }
  if (!isUserPtr(ai)) {
    return {
      id: 'area_terrain',
      label: 'AreaInstance & Terrain (+0x0CC)',
      status: 'WARN',
      detail: 'AreaInstance pointer unavailable.',
    };
  }

  const rawLvl = ru8(poe2, ai + OFFSETS.AREA.CurrentAreaLevel);
  if (rawLvl !== null && rawLvl > 100) {
    return {
      id: 'area_terrain',
      label: 'AreaInstance & Terrain (+0x0CC)',
      status: 'DRIFT',
      detail: `AreaInstance ${hexPtr(ai)} +0x0CC returned out-of-range u8 level ${rawLvl}.`,
    };
  }

  const areaLvl = rawLvl !== null && rawLvl >= 1 && rawLvl <= 100 ? rawLvl : 0;
  const areaInfo = safeCall(poe2, 'getAreaInfo');
  const terrain = safeCall(poe2, 'getTerrainInfo') || safeCall(poe2, 'getTerrain');
  const tw = Number(terrain?.width) || 0;
  const th = Number(terrain?.height) || 0;
  const zoneLabel = String(areaInfo?.areaName || areaInfo?.areaId || 'Unknown Zone');

  const bpr = Number(terrain?.bytesPerRow);
  const tilesX = Number(terrain?.totalTilesX ?? terrain?.numCols);
  const strideOk = validateTerrainRowStride(bpr, tilesX);
  if (strideOk === false) {
    return {
      id: 'area_terrain',
      label: 'AreaInstance & Terrain (+0x0CC)',
      status: 'DRIFT',
      detail: `${zoneLabel} | Terrain stride drift: bytesPerRow=${bpr}, totalTilesX=${tilesX} (|bpr*2 - tilesX*23| > 1).`,
    };
  }

  const awakeCount = ru32(poe2, ai + OFFSETS.AREA.AwakeMap + 8);
  if (awakeCount !== null && awakeCount > 100000) {
    return {
      id: 'area_terrain',
      label: 'AreaInstance & Terrain (+0x0CC)',
      status: 'DRIFT',
      detail: `${zoneLabel} | AwakeMap (+0x750) count implausible (${awakeCount} > 100000).`,
    };
  }

  if (areaLvl >= 1 && areaLvl <= 100 && tw > 0 && th > 0) {
    const awakeTag = awakeCount !== null && awakeCount > 0 ? ` | Awake ${awakeCount}` : '';
    return {
      id: 'area_terrain',
      label: 'AreaInstance & Terrain (+0x0CC)',
      status: 'OK',
      detail: `${zoneLabel} (Lv ${areaLvl}) | Terrain ${tw}x${th}${awakeTag}`,
    };
  }
  if (areaLvl >= 1 && areaLvl <= 100) {
    return {
      id: 'area_terrain',
      label: 'AreaInstance & Terrain (+0x0CC)',
      status: 'WARN',
      detail: `${zoneLabel} (Lv ${areaLvl}) readable, terrain grid empty (${tw}x${th}).`,
    };
  }
  return {
    id: 'area_terrain',
    label: 'AreaInstance & Terrain (+0x0CC)',
    status: 'WARN',
    detail: `${zoneLabel} | AreaLevel=0 (town/loading or uninitialized).`,
  };
}

function probeStatsDatChannel(poe2, cacheApi) {
  const names = safeCall(cacheApi, 'getStatNames') || safeCall(poe2, 'getStatNames');
  let entryCount = 0;
  const resolved = [];

  if (Array.isArray(names)) {
    entryCount = names.length;
    for (let i = 0; i < CORE_HEALTH_STAT_KEYS.length; i++) {
      if (names.indexOf(CORE_HEALTH_STAT_KEYS[i]) >= 0) resolved.push(CORE_HEALTH_STAT_KEYS[i]);
    }
  } else if (names && typeof names === 'object') {
    const vals = Object.values(names);
    entryCount = vals.length;
    for (let i = 0; i < CORE_HEALTH_STAT_KEYS.length; i++) {
      if (vals.indexOf(CORE_HEALTH_STAT_KEYS[i]) >= 0) resolved.push(CORE_HEALTH_STAT_KEYS[i]);
    }
  } else if (typeof poe2?.getStatNames !== 'function' && typeof cacheApi?.getStatNames !== 'function') {
    return {
      id: 'stats_dat',
      label: 'Live Stats.dat Registry',
      status: 'WARN',
      detail: 'poe2.getStatNames() not exposed by host build; falling back to static stat IDs.',
    };
  }

  if (entryCount === 0) {
    return {
      id: 'stats_dat',
      label: 'Live Stats.dat Registry',
      status: 'DRIFT',
      detail: 'getStatNames() returned 0 entries while in-game.',
    };
  }
  if (resolved.length >= 3) {
    return {
      id: 'stats_dat',
      label: 'Live Stats.dat Registry',
      status: 'OK',
      detail: `${entryCount} live stats loaded (${resolved.length}/${CORE_HEALTH_STAT_KEYS.length} core PoE2 keys matched).`,
    };
  }
  return {
    id: 'stats_dat',
    label: 'Live Stats.dat Registry',
    status: 'WARN',
    detail: `${entryCount} stats loaded, only ${resolved.length}/${CORE_HEALTH_STAT_KEYS.length} core keys matched.`,
  };
}

function probeActorFreezeChannel(poe2, player) {
  const pAddr = Number(player?.address) || 0;
  if (!isUserPtr(pAddr)) {
    return {
      id: 'actor_freeze',
      label: 'Actor & Freeze Meter (+0x510)',
      status: 'SKIP',
      detail: 'Awaiting LocalPlayer pointer.',
    };
  }

  const actorPtr = resolveComponent(poe2, pAddr, 'Actor');
  if (!isUserPtr(actorPtr)) {
    return {
      id: 'actor_freeze',
      label: 'Actor & Freeze Meter (+0x510)',
      status: 'DRIFT',
      detail: `Actor component lookup failed on LocalPlayer ${hexPtr(pAddr)}.`,
    };
  }

  const ch = readActorChannelState(poe2, actorPtr);
  const rawThr = ri32(poe2, actorPtr + OFFSETS.ACTOR.PoiseThreshold);
  const rawCur = ri32(poe2, actorPtr + OFFSETS.ACTOR.FreezeBuildup);
  const frz = readActorFreezeBuildup(poe2, actorPtr);

  const badAnim = ch.animId > 100000;
  const badFreeze =
    (rawThr !== null && (rawThr < 0 || rawThr > 100_000_000)) ||
    (rawCur !== null && rawCur < 0) ||
    (rawThr !== null && rawThr > 0 && rawCur !== null && rawCur > rawThr * 2);

  if (badAnim || badFreeze) {
    return {
      id: 'actor_freeze',
      label: 'Actor & Freeze Meter (+0x510)',
      status: 'DRIFT',
      detail: `Actor ${hexPtr(actorPtr)} implausible values (animId=${ch.animId}, freeze=${rawCur}/${rawThr}).`,
    };
  }

  if (frz.isValid) {
    return {
      id: 'actor_freeze',
      label: 'Actor & Freeze Meter (+0x510)',
      status: 'OK',
      detail: `Actor ${hexPtr(actorPtr)} | animId=${ch.animId} | Freeze=${frz.current}/${frz.threshold} (${frz.buildupPct}%)`,
    };
  }
  return {
    id: 'actor_freeze',
    label: 'Actor & Freeze Meter (+0x510)',
    status: 'WARN',
    detail: `Actor ${hexPtr(actorPtr)} OK (animId=${ch.animId}), Freeze threshold=0 (uninitialized/town).`,
  };
}

function probeLifeVitalsChannel(poe2, player) {
  const pAddr = Number(player?.address) || 0;
  if (!isUserPtr(pAddr)) {
    return {
      id: 'life_vitals',
      label: 'Life & Reservations (+0x1B0)',
      status: 'SKIP',
      detail: 'Awaiting LocalPlayer pointer.',
    };
  }

  const lifePtr = resolveComponent(poe2, pAddr, 'Life');
  if (!isUserPtr(lifePtr)) {
    return {
      id: 'life_vitals',
      label: 'Life & Reservations (+0x1B0)',
      status: 'DRIFT',
      detail: `Life component lookup failed on LocalPlayer ${hexPtr(pAddr)}.`,
    };
  }

  const res = readLifeReservations(poe2, pAddr);
  const saneRes =
    res.healthReservedPct >= 0 &&
    res.healthReservedPct <= 10000 &&
    res.manaReservedPct >= 0 &&
    res.manaReservedPct <= 10000 &&
    res.healthReservedFlat >= 0 &&
    res.manaReservedFlat >= 0;

  const hResPctStr = (res.healthReservedPct / 100).toFixed(1);
  const mResPctStr = (res.manaReservedPct / 100).toFixed(1);

  if (!saneRes) {
    return {
      id: 'life_vitals',
      label: 'Life & Reservations (+0x1B0)',
      status: 'DRIFT',
      detail: `Life ${hexPtr(lifePtr)} reservation fields out of bounds (LRes=${res.healthReservedPct}bps, MRes=${res.manaReservedPct}bps).`,
    };
  }

  const hpMax = Number(player.healthMax) || 0;
  if (hpMax <= 0) {
    return {
      id: 'life_vitals',
      label: 'Life & Reservations (+0x1B0)',
      status: 'WARN',
      detail: `Life ${hexPtr(lifePtr)} readable, player healthMax=0.`,
    };
  }
  return {
    id: 'life_vitals',
    label: 'Life & Reservations (+0x1B0)',
    status: 'OK',
    detail: `Life ${hexPtr(lifePtr)} | HP ${Number(player.healthCurrent) || 0}/${hpMax} | Res ${hResPctStr}%/${mResPctStr}% | Spirit ${res.spiritCur}/${res.spiritMax}`,
  };
}

function probeGameUiChannel(poe2) {
  const root = getGameUi(poe2);
  if (!isUserPtr(root)) {
    return {
      id: 'game_ui',
      label: 'GameUi Root Tree (+0x308)',
      status: 'DRIFT',
      detail: 'getGameUi() returned 0 while InGameState is active (+0x308 may have shifted).',
    };
  }

  const children = getUiChildrenList(poe2, root);
  if (children.length === 0 || children.length > 512) {
    return {
      id: 'game_ui',
      label: 'GameUi Root Tree (+0x308)',
      status: 'WARN',
      detail: `GameUi ${hexPtr(root)} readable with unexpected child count (${children.length}).`,
    };
  }
  return {
    id: 'game_ui',
    label: 'GameUi Root Tree (+0x308)',
    status: 'OK',
    detail: `GameUi ${hexPtr(root)} | ${children.length} top-level UI children`,
  };
}

export function runOffsetHealthAudit(poe2, cacheApi = null) {
  const checkedAt = Date.now();
  if (cacheApi && cacheApi.inLoadingTransition === true) {
    return {
      checkedAt,
      overall: 'LOADING',
      okCount: 0,
      warnCount: 0,
      driftCount: 0,
      skipCount: 6,
      totalChannels: 6,
      summary: 'LOADING - Zone transition in progress; re-run once loaded.',
      channels: [
        {
          id: 'loading_guard',
          label: 'Zone Transition Guard',
          status: 'SKIP',
          detail: 'Skipped live offset probes while POE2Cache.inLoadingTransition is active.',
        },
      ],
    };
  }
  if (!isInGameMemorySafe(poe2)) {
    return {
      checkedAt,
      overall: 'OFFLINE',
      okCount: 0,
      warnCount: 0,
      driftCount: 0,
      skipCount: 0,
      totalChannels: 6,
      summary: 'OFFLINE - Enter town, hideout, or a map to audit live PoE2 1.0 offsets.',
      channels: [
        {
          id: 'game_state',
          label: 'InGameState & LocalPlayer',
          status: 'OFFLINE',
          detail: 'Not in-game (gameState !== InGame). Load into town, hideout, or a map to audit live offsets.',
        },
      ],
    };
  }
  const gs = probeGameStateChannel(poe2);

  if (gs.verdict.status === 'OFFLINE') {
    const channels = [gs.verdict];
    return {
      checkedAt,
      overall: 'OFFLINE',
      okCount: 0,
      warnCount: 0,
      driftCount: 0,
      skipCount: 0,
      totalChannels: 6,
      summary: 'OFFLINE - Enter town, hideout, or a map to audit live PoE2 1.0 offsets.',
      channels,
    };
  }

  const channels = [
    gs.verdict,
    probeAreaTerrainChannel(poe2, gs.igs),
    probeStatsDatChannel(poe2, cacheApi),
    probeActorFreezeChannel(poe2, gs.player),
    probeLifeVitalsChannel(poe2, gs.player),
    probeGameUiChannel(poe2),
  ];

  let okCount = 0;
  let warnCount = 0;
  let driftCount = 0;
  let skipCount = 0;
  for (let i = 0; i < channels.length; i++) {
    const st = channels[i].status;
    if (st === 'OK') okCount++;
    else if (st === 'WARN') warnCount++;
    else if (st === 'DRIFT') driftCount++;
    else skipCount++;
  }

  const overall = driftCount > 0 ? 'DRIFT' : warnCount > 0 || skipCount > 0 ? 'WARN' : 'OK';
  const summary =
    overall === 'OK'
      ? `ALL ${okCount}/${channels.length} PoE2 1.0 offset channels verified healthy.`
      : overall === 'DRIFT'
        ? `PATCH DRIFT DETECTED: ${driftCount} channel(s) failed plausibility (${okCount} OK, ${warnCount} WARN).`
        : `${okCount}/${channels.length} OK (${warnCount} WARN, ${skipCount} SKIP) - verify in a loaded zone.`;

  return {
    checkedAt,
    overall,
    okCount,
    warnCount,
    driftCount,
    skipCount,
    totalChannels: channels.length,
    summary,
    channels,
  };
}

export function hasValidPlayerInventoriesVec(poe2, sdStruct) {
  if (!isUserPtr(sdStruct)) return false;
  const stride = 0x18;
  const b = r64(poe2, sdStruct + OFFSETS.SERVER_DATA.PlayerInventories);
  const e = r64(poe2, sdStruct + OFFSETS.SERVER_DATA.PlayerInventories + 8);
  if (!isUserPtr(b) || !isUserPtr(e) || e <= b || (e - b) % stride !== 0) return false;
  const cnt = (e - b) / stride;
  if (cnt > 400) return false;
  const check = Math.min(cnt, 8);
  for (let i = 0; i < check; i++) {
    const rec = b + i * stride;
    const id = ri32(poe2, rec);
    if (id === null || id < 1 || id > 200) continue;
    const p0 = r64(poe2, rec + 0x08);
    const p1 = r64(poe2, rec + 0x10);
    if (isUserPtr(p0) && p1 === p0 - 0x10) return true;
  }
  return false;
}

export function readQuestFlagBitset(poe2, opts = null) {
  const emptyFail = (drifted = false, driftChunk = -1) => ({
    valid: false,
    drifted,
    driftChunk,
    chunkCount: 0,
    chunks: new Map(),
    hasRow: () => false,
    hasAnyRow: () => false,
  });
  if (!poe2 || !isInGameMemorySafe(poe2) || typeof poe2.readMemory !== 'function') {
    return emptyFail(false);
  }

  let serverData = isUserPtr(opts?.serverDataAddr) ? Number(opts.serverDataAddr) : 0;
  if (!isUserPtr(serverData)) {
    let areaInst = 0;
    if (typeof poe2.getAreaInstance === 'function') {
      try {
        areaInst = Number(poe2.getAreaInstance()) || 0;
      } catch (_) {
        areaInst = 0;
      }
    }
    if (!isUserPtr(areaInst) && typeof poe2.getInGameState === 'function') {
      try {
        const igs = Number(poe2.getInGameState()) || 0;
        if (isUserPtr(igs)) areaInst = r64(poe2, igs + OFFSETS.IGS.AreaInstance);
      } catch (_) {
        areaInst = 0;
      }
    }
    if (!isUserPtr(areaInst)) return emptyFail(false);
    serverData = r64(poe2, areaInst + OFFSETS.AREA.ServerData);
  }
  if (!isUserPtr(serverData)) return emptyFail(false);

  let sdStruct = 0;
  const pvBeg = r64(poe2, serverData + OFFSETS.SERVER_DATA.PlayerVec);
  const pvEnd = r64(poe2, serverData + OFFSETS.SERVER_DATA.PlayerVec + 8);
  if (
    isUserPtr(pvBeg) &&
    isUserPtr(pvEnd) &&
    pvBeg % 8 === 0 &&
    pvEnd % 8 === 0 &&
    pvEnd > pvBeg &&
    (pvEnd - pvBeg) % 8 === 0 &&
    pvEnd - pvBeg <= 256 * 8
  ) {
    const first = r64(poe2, pvBeg);
    if (isUserPtr(first) && first % 8 === 0) sdStruct = first;
  }
  const alt = r64(poe2, serverData + OFFSETS.SERVER_DATA.PassiveRoot);
  const altOk = isUserPtr(alt) && alt % 8 === 0;
  if (isUserPtr(sdStruct)) {
    if (altOk && alt !== sdStruct && !hasValidPlayerInventoriesVec(poe2, sdStruct)) {
      if (hasValidPlayerInventoriesVec(poe2, alt)) sdStruct = alt;
    }
  } else if (altOk) {
    sdStruct = alt;
  }
  if (!isUserPtr(sdStruct)) return emptyFail(false);

  const owner = r64(poe2, sdStruct + OFFSETS.SERVER_DATA.QuestFlagOwnerSet);
  if (!isUserPtr(owner) || owner % 8 !== 0 || owner === sdStruct) return emptyFail(false);

  const beg = r64(poe2, owner + OFFSETS.SERVER_DATA.QuestFlagSetChunks);
  const end = r64(poe2, owner + OFFSETS.SERVER_DATA.QuestFlagSetChunks + 8);
  if (!isUserPtr(beg) || !isUserPtr(end) || beg % 8 !== 0 || end < beg) return emptyFail(false);

  const stride = OFFSETS.SERVER_DATA.QuestFlagChunkStride;
  const span = end - beg;
  if (span % stride !== 0) return emptyFail(false);
  const count = span / stride;
  if (count > OFFSETS.SERVER_DATA.QuestFlagChunkMaxCount) return emptyFail(false);

  const lastChunk =
    Number.isInteger(opts?.lastChunk) && Number(opts.lastChunk) >= 0
      ? Number(opts.lastChunk)
      : OFFSETS.SERVER_DATA.QuestFlagLastChunk;
  const maxRow = (lastChunk + 1) * 64 - 1;
  const chunks = new Map();
  let prevChunk = -1;

  for (let i = 0; i < count; i++) {
    const rec = beg + i * stride;
    const cIdx = ru8(poe2, rec);
    if (cIdx === null || cIdx <= prevChunk) return emptyFail(false);
    if (cIdx > lastChunk) return emptyFail(true, cIdx);
    const lo = ru32(poe2, rec + 1);
    const hi = ru32(poe2, rec + 5);
    if (lo === null || hi === null) return emptyFail(false);
    chunks.set(cIdx, { lo, hi });
    prevChunk = cIdx;
  }

  const hasRow = (rowIdx) => {
    if (!Number.isInteger(rowIdx) || rowIdx < 0 || rowIdx > maxRow) return false;
    const rec = chunks.get(rowIdx >>> 6);
    if (!rec) return false;
    const bit = rowIdx & 63;
    return (((bit < 32 ? rec.lo : rec.hi) >>> (bit & 31)) & 1) !== 0;
  };

  const hasAnyRow = (rows) => {
    if (!Array.isArray(rows) || rows.length === 0) return false;
    for (let i = 0; i < rows.length; i++) {
      if (hasRow(rows[i])) return true;
    }
    return false;
  };

  return {
    valid: true,
    drifted: false,
    driftChunk: -1,
    chunkCount: count,
    chunks,
    hasRow,
    hasAnyRow,
  };
}

export function formatOffsetHealthReport(audit) {
  if (!audit || !Array.isArray(audit.channels)) {
    return '[JMR PoE2 1.0 Offset Health Audit] No audit run yet.';
  }
  const lines = [
    `[JMR PoE2 1.0 Offset Health Audit] Overall: ${audit.overall} (${audit.okCount} OK, ${audit.warnCount} WARN, ${audit.driftCount} DRIFT)`,
    `Summary: ${audit.summary}`,
  ];
  for (let i = 0; i < audit.channels.length; i++) {
    const c = audit.channels[i];
    lines.push(`- [${c.status}] ${c.label}: ${c.detail}`);
  }
  return lines.join('\n');
}

const AREA_GRAPH_LAYOUT = Object.freeze({
  GraphsVecOff: 0x7e0,
  RoomsOff: 0x18,
  RoomStride: 0x40,
  RoomNameOff: 0x00,
  RoomMinOff: 0x20,
  RoomMaxOff: 0x28,
  MaxGraphs: 64,
  MaxRooms: 512,
  TileCells: 23,
});
let _areaRoomsCache = { inst: 0, rooms: null };
function _resetAreaRoomsCache() {
  _areaRoomsCache = { inst: 0, rooms: null };
}

export function readAreaRooms(poe2, areaInstance) {
  const inst = isUserPtr(areaInstance) ? areaInstance : readAreaInstancePtr(poe2);
  if (!isUserPtr(inst)) return [];
  if (_areaRoomsCache.inst === inst && _areaRoomsCache.rooms) return _areaRoomsCache.rooms;
  const L = AREA_GRAPH_LAYOUT;
  const out = [];
  const gBeg = r64(poe2, inst + L.GraphsVecOff);
  const gEnd = r64(poe2, inst + L.GraphsVecOff + 8);
  if (isUserPtr(gBeg) && gEnd > gBeg && (gEnd - gBeg) % 8 === 0 && (gEnd - gBeg) / 8 <= L.MaxGraphs) {
    const seen = new Set();
    const gCount = (gEnd - gBeg) / 8;
    for (let gi = 0; gi < gCount && out.length < L.MaxRooms; gi++) {
      const graph = r64(poe2, gBeg + gi * 8);
      if (!isUserPtr(graph) || graph === inst || seen.has(graph)) continue;
      seen.add(graph);
      const rBeg = r64(poe2, graph + L.RoomsOff);
      const rEnd = r64(poe2, graph + L.RoomsOff + 8);
      if (!isUserPtr(rBeg) || rEnd <= rBeg || (rEnd - rBeg) % L.RoomStride !== 0) continue;
      const rc = (rEnd - rBeg) / L.RoomStride;
      if (rc <= 0 || rc > L.MaxRooms) continue;
      for (let ri = 0; ri < rc && out.length < L.MaxRooms; ri++) {
        const room = rBeg + ri * L.RoomStride;
        const name = String(readStdWString(poe2, room + L.RoomNameOff) || '').trim();
        if (!name) continue;
        const minX = ri32(poe2, room + L.RoomMinOff);
        const minY = ri32(poe2, room + L.RoomMinOff + 4);
        const maxX = ri32(poe2, room + L.RoomMaxOff);
        const maxY = ri32(poe2, room + L.RoomMaxOff + 4);
        if (minX === null || minY === null || maxX === null || maxY === null) continue;
        if (minX < 0 || minY < 0 || maxX < minX || maxY < minY || maxX > 10000 || maxY > 10000) continue;
        out.push({
          name,
          minX: minX * L.TileCells,
          minY: minY * L.TileCells,
          maxX: maxX * L.TileCells,
          maxY: maxY * L.TileCells,
          minTileX: minX,
          minTileY: minY,
          maxTileX: maxX,
          maxTileY: maxY,
        });
      }
    }
  }
  if (out.length > 0) _areaRoomsCache = { inst, rooms: out };
  return out;
}

export function filterAreaRooms(rooms, patterns) {
  if (!Array.isArray(rooms) || !Array.isArray(patterns) || patterns.length === 0) return [];
  const rxs = patterns
    .filter((p) => typeof p === 'string' && p)
    .map((p) => {
      const esc = p.toLowerCase().replace(/[.+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(p.indexOf('*') >= 0 ? '^' + esc.replace(/\*/g, '.*') + '$' : esc);
    });
  const out = [];
  for (const r of rooms) {
    const n = String(r && r.name ? r.name : '').toLowerCase();
    if (!n) continue;
    if (rxs.some((rx) => rx.test(n))) out.push({ ...r, cx: (r.minX + r.maxX) / 2, cy: (r.minY + r.maxY) / 2 });
  }
  return out;
}

function _areaInstanceLooksValid(poe2, inst) {
  if (!isUserPtr(inst)) return false;
  const lvl = ru8(poe2, inst + OFFSETS.AREA.CurrentAreaLevel);
  return lvl !== null && lvl >= 1 && lvl <= 100;
}

export function readAreaInstancePtrValidated(poe2) {
  const primary = readAreaInstancePtr(poe2);
  if (_areaInstanceLooksValid(poe2, primary)) return { ptr: primary, source: 'primary' };
  let igs = 0;
  if (poe2 && isInGameMemorySafe(poe2) && typeof poe2.getInGameState === 'function') {
    try {
      igs = Number(poe2.getInGameState()) || 0;
    } catch (_) {
      igs = 0;
    }
  }
  if (!isUserPtr(igs)) return { ptr: 0, source: '' };
  const alt = r64(poe2, igs + 0x2a0);
  if (alt !== primary && _areaInstanceLooksValid(poe2, alt)) return { ptr: alt, source: 'igs+0x2a0' };
  const hop1 = r64(poe2, igs + 0x08);
  const hop = isUserPtr(hop1) ? r64(poe2, hop1 + 0x28) : 0;
  if (hop !== primary && _areaInstanceLooksValid(poe2, hop)) return { ptr: hop, source: 'igs+0x08->+0x28' };
  return { ptr: 0, source: '' };
}

export function auditLifeVitalOffsets(poe2, lifeComp, expected) {
  const out = {};
  if (!isUserPtr(lifeComp) || !expected) return out;
  const specs = [
    ['life', OFFSETS.LIFE.Health, expected.hpMax, expected.hpCur],
    ['mana', OFFSETS.LIFE.Mana, expected.manaMax, expected.manaCur],
    ['es', OFFSETS.LIFE.EnergyShield, expected.esMax, expected.esCur],
  ];
  const matchAt = (base, max, cur) => {
    const m = ri32(poe2, lifeComp + base + OFFSETS.LIFE.VitalTotalOff);
    const c = ri32(poe2, lifeComp + base + OFFSETS.LIFE.VitalCurOff);
    if (m === null || c === null || m !== max) return false;
    return !Number.isFinite(cur) || c === cur;
  };
  for (const [key, base, max, cur] of specs) {
    if (!Number.isFinite(max) || max <= 0) continue;
    const ok = matchAt(base, max, cur);
    const candidates = [];
    if (!ok) {
      for (let d = -0x18; d <= 0x30; d += 4) {
        if (d !== 0 && matchAt(base + d, max, cur)) candidates.push(base + d);
      }
    }
    out[key] = { base, ok, candidates };
  }
  return out;
}
