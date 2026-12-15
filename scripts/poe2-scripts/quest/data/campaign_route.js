

export const SX_CAMPAIGN_ROUTE = Object.freeze([
  { i: 1, act: 1, area: 'G1_1', name: 'The Riverbank', lvl: 1, boss: 'The Bloated Miller' },
  { i: 2, act: 1, area: 'G1_2', name: 'Clearfell', lvl: 2, boss: 'Beira of the Rotten Pack' },
  { i: 3, act: 1, area: 'G1_3', name: 'Mud Burrow', lvl: 3, boss: 'The Devourer', optional: true },
  { i: 4, act: 1, area: 'G1_4', name: 'The Grelwood', lvl: 4 },
  { i: 5, act: 1, area: 'G1_5', name: 'The Red Vale', lvl: 5, boss: 'The Rust King' },
  { i: 6, act: 1, area: 'G1_6', name: 'The Grim Tangle', lvl: 6 },
  { i: 7, act: 1, area: 'G1_7', name: 'Cemetery of the Eternals', lvl: 7, boss: 'Lachlann of Endless Lament' },
  {
    i: 8,
    act: 1,
    area: 'G1_8',
    name: 'Mausoleum of the Praetor',
    lvl: 8,
    boss: 'Draven, the Eternal Praetor',
    orderFlexible: true,
  },
  {
    i: 9,
    act: 1,
    area: 'G1_9',
    name: 'Tomb of the Consort',
    lvl: 8,
    boss: "Asinia, the Praetor's Consort",
    orderFlexible: true,
  },
  { i: 10, act: 1, area: 'G1_11', name: 'Hunting Grounds', lvl: 10, boss: 'The Crowbell' },
  { i: 11, act: 1, area: 'G1_12', name: 'Freythorn', lvl: 11, boss: 'The King in the Mists' },
  { i: 12, act: 1, area: 'G1_13_1', name: 'Ogham Farmlands', lvl: 12 },
  { i: 13, act: 1, area: 'G1_13_2', name: 'Ogham Village', lvl: 13, boss: 'The Executioner', firstCharOnly: true },
  { i: 14, act: 1, area: 'G1_14', name: 'The Manor Ramparts', lvl: 14 },
  {
    i: 15,
    act: 1,
    area: 'G1_15',
    name: 'Ogham Manor',
    lvl: 15,
    boss: 'Geonor, the Putrid Wolf',
    aliases: ['The Putrid Wolf'],
  },
  { i: 16, act: 2, area: 'G2_1', name: 'Vastiri Outskirts', lvl: 16, boss: 'Rathbreaker' },
  { i: 17, act: 2, area: 'G2_10_1', name: 'Mawdun Quarry', lvl: 17 },
  { i: 18, act: 2, area: 'G2_10_2', name: 'Mawdun Mine', lvl: 18, boss: 'Rudja, the Dread Engineer' },
  { i: 19, act: 2, area: 'G2_2', name: "Traitor's Passage", lvl: 19, boss: 'Balbala, the Traitor', optional: true },
  {
    i: 20,
    act: 2,
    area: 'G2_3',
    name: 'The Halani Gates',
    lvl: 20,
    boss: 'Jamanra, the Risen King',
    nonLethalRetreat: true,
  },
  { i: 21, act: 2, area: 'G2_5_1', name: 'Mastodon Badlands', lvl: 21, orderFlexible: true },
  {
    i: 22,
    act: 2,
    area: 'G2_5_2',
    name: 'The Bone Pits',
    lvl: 22,
    boss: 'Iktab & Ekbab',
    aliases: ['Iktab, the Deathlord & Ekbab, Ancient Steed'],
    orderFlexible: true,
  },
  { i: 23, act: 2, area: 'G2_4_1', name: 'Keth', lvl: 21, boss: 'Kabala, Constrictor Queen', orderFlexible: true },
  { i: 24, act: 2, area: 'G2_4_2', name: 'The Lost City', lvl: 22, orderFlexible: true },
  {
    i: 25,
    act: 2,
    area: 'G2_4_3',
    name: 'Buried Shrines',
    lvl: 23,
    boss: 'Azarian, the Forsaken Son',
    orderFlexible: true,
  },
  { i: 26, act: 2, area: 'G2_6', name: 'Valley of the Titans', lvl: 21, orderFlexible: true },
  {
    i: 27,
    act: 2,
    area: 'G2_7',
    name: 'The Titan Grotto',
    lvl: 22,
    boss: 'Zalmarath, the Colossus',
    orderFlexible: true,
  },
  { i: 28, act: 2, area: 'G2_8', name: 'Deshar', lvl: 28 },
  { i: 29, act: 2, area: 'G2_13', name: 'Trial of the Sekhemas', lvl: 22, optional: true },
  { i: 30, act: 2, area: 'G2_9_1', name: 'Path of Mourning', lvl: 29 },
  { i: 31, act: 2, area: 'G2_9_2', name: 'The Spires of Deshar', lvl: 30, boss: 'Tor Gul, the Defiler' },
  { i: 32, act: 2, area: 'G2_12', name: 'Dreadnought', lvl: 31, boss: 'Jamanra, the Abomination' },
  { i: 33, act: 3, area: 'G3_1', name: 'Sandswept Marsh', lvl: 33, boss: 'Rootdredge', optional: true },
  { i: 34, act: 3, area: 'G3_3', name: 'Jungle Ruins', lvl: 34, boss: 'Mighty Silverfist' },
  { i: 35, act: 3, area: 'G3_4', name: 'The Venom Crypts', lvl: 35 },
  { i: 36, act: 3, area: 'G3_2_1', name: 'Infested Barrens', lvl: 35 },
  { i: 37, act: 3, area: 'G3_5', name: 'Chimeral Wetlands', lvl: 36, boss: 'Xyclucian, the Chimera' },
  { i: 38, act: 3, area: 'G3_10_Airlock', name: 'The Temple of Chaos', lvl: 38, optional: true },
  { i: 39, act: 3, area: 'G3_10', name: 'The Trial of Chaos', lvl: 38, optional: true },
  { i: 40, act: 3, area: 'G3_6_1', name: "Jiquani's Machinarium", lvl: 37, boss: 'Blackjaw, the Remnant' },
  { i: 41, act: 3, area: 'G3_6_2', name: "Jiquani's Sanctum", lvl: 38, boss: 'Zicoatl, Warden of the Core' },
  { i: 42, act: 3, area: 'G3_2_2', name: 'The Matlan Waterways', lvl: 39 },
  { i: 43, act: 3, area: 'G3_7', name: 'The Azak Bog', lvl: 40, boss: 'Ignagduk, the Bog Witch' },
  { i: 44, act: 3, area: 'G3_8', name: 'The Drowned City', lvl: 40 },
  {
    i: 45,
    act: 3,
    area: 'G3_9',
    name: 'The Molten Vault',
    lvl: 41,
    boss: 'Mektul, the Forgemaster',
    optional: true,
    firstCharOnly: true,
  },
  { i: 46, act: 3, area: 'G3_11', name: 'Apex of Filth', lvl: 41, boss: 'The Queen of Filth' },
  { i: 47, act: 3, area: 'G3_12', name: 'Temple of Kopec', lvl: 42, boss: 'Ketzuli, High Priest of the Sun' },
  { i: 48, act: 3, area: 'G3_14', name: 'Utzaal', lvl: 43, boss: 'Viper Napuatzi' },
  { i: 49, act: 3, area: 'G3_16', name: 'Aggorat', lvl: 44 },
  { i: 50, act: 3, area: 'G3_17', name: 'The Black Chambers', lvl: 45, boss: "Doryani's Triumph" },
  { i: 51, act: 4, area: 'G4_2_1', name: 'Kedge Bay', lvl: 46, orderFlexible: true },
  {
    i: 52,
    act: 4,
    area: 'G4_2_2',
    name: "Journey's End",
    lvl: 47,
    boss: 'Captain Hartlin',
    aliases: ['Omniphobia, Fear Manifest', 'Omniphobia'],
    orderFlexible: true,
  },
  { i: 53, act: 4, area: 'G4_3_1', name: 'Whakapanu Island', lvl: 46, boss: 'Great White One', orderFlexible: true },
  {
    i: 54,
    act: 4,
    area: 'G4_3_2',
    name: 'Singing Caverns',
    lvl: 47,
    boss: 'Diamora, the Song of Death',
    orderFlexible: true,
  },
  { i: 55, act: 4, area: 'G4_4_1', name: 'Eye of Hinekora', lvl: 46, orderFlexible: true },
  { i: 56, act: 4, area: 'G4_4_2', name: 'Halls of the Dead', lvl: 47, boss: 'Yama the White', orderFlexible: true },
  { i: 57, act: 4, area: 'G4_4_3', name: 'Trial of the Ancestors', lvl: 51, orderFlexible: true },
  { i: 58, act: 4, area: 'G4_5_1', name: 'Abandoned Prison', lvl: 46, orderFlexible: true },
  { i: 59, act: 4, area: 'G4_5_2', name: 'Solitary Confinement', lvl: 47, boss: 'The Prisoner', orderFlexible: true },
  { i: 60, act: 4, area: 'G4_1_1', name: 'Isle of Kin', lvl: 46, boss: 'The Blind Beast', orderFlexible: true },
  {
    i: 61,
    act: 4,
    area: 'G4_1_2',
    name: 'Volcanic Warrens',
    lvl: 47,
    boss: 'Krutog, Lord of Kin',
    orderFlexible: true,
  },
  { i: 62, act: 4, area: 'G4_7', name: 'Shrike Island', lvl: 46, boss: 'Scourge of the Skies', orderFlexible: true },
  {
    i: 63,
    act: 4,
    area: 'MapHideoutShoreline_Claimable',
    name: 'Shoreline Hideout',
    lvl: 46,
    optional: true,
    orderFlexible: true,
  },
  { i: 64, act: 4, area: 'G4_13', name: "Plunder's Point", lvl: 53, optional: true },
  { i: 65, act: 4, area: 'G4_8b', name: 'Arastas', lvl: 52, boss: 'Torvian, Hand of the Saviour' },
  { i: 66, act: 4, area: 'G4_10', name: 'The Excavation', lvl: 52, boss: 'Benedictus, First Herald of Utopia' },
  { i: 67, act: 4, area: 'G4_11_1b', name: 'Ngakanu', lvl: 53 },
  {
    i: 68,
    act: 4,
    area: 'G4_11_2',
    name: 'Heart of the Tribe',
    lvl: 53,
    boss: 'Tavakai, the Consumed',
    aliases: ['Tavakai, the Consumed', 'The Consumed'],
  },
  { i: 69, act: 5, area: 'G5_1', name: 'Oriath Harbour', lvl: 54, boss: 'Odyg, the Watch Sergeant' },
  { i: 70, act: 5, area: 'G5_2', name: 'Slums of Theopolis', lvl: 54, boss: 'Ursea, Matron of the Slumborn' },
  { i: 71, act: 5, area: 'G5_3_1', name: 'The Cisterns', lvl: 55, boss: 'The Vermin Lord' },
  { i: 72, act: 5, area: 'G5_5', name: 'Plaza of Patrons', lvl: 55, boss: 'The Profane Colossus' },
  { i: 73, act: 5, area: 'G5_6', name: 'The Grand Arena', lvl: 56, boss: 'Thrax, Cyclops of Trarthus' },
  { i: 74, act: 5, area: 'G5_7', name: 'Eternal Pantheon', lvl: 56, boss: 'Phanos, Last Disciple of Auria' },
  { i: 75, act: 5, area: 'G5_8_1', name: 'The Hallowed Tombs', lvl: 56, boss: 'Caelus, Blighted Knight' },
  { i: 76, act: 5, area: 'G5_8_2', name: 'Blighted Crypt', lvl: 58, boss: 'Heart of the Blight & Blighted Revulsion' },
  { i: 77, act: 5, area: 'G5_9', name: 'Gardens of Cecilia', lvl: 57 },
  { i: 78, act: 5, area: 'G5_10', name: 'Fallen Estates', lvl: 57 },
  { i: 79, act: 5, area: 'G5_4', name: 'Den of Pleasure', lvl: 59, boss: 'Armando, the Showman' },
  { i: 80, act: 5, area: 'G5_11', name: 'Estate of the High Templar', lvl: 58, boss: 'Siro, the Tortured Beast' },
  { i: 81, act: 5, area: 'G5_12', name: 'The Undercroft', lvl: 58 },
  { i: 82, act: 5, area: 'G5_13', name: 'Cradle of the Nine', lvl: 59, boss: 'Paulius, Protector of the Nine' },
  { i: 83, act: 5, area: 'G5_14', name: 'The Procession Hall', lvl: 59, boss: 'Nero, Pontifex of Utopia' },
  { i: 84, act: 5, area: 'G5_15', name: 'Noble Terraces', lvl: 60, boss: 'Magnus, Gavel of the Saviour' },
  { i: 85, act: 5, area: 'G5_16', name: 'Square of the Saviour', lvl: 60, boss: 'Lumerius, the Saviour' },
  { i: 86, act: 6, area: 'G6_1', name: 'Corrupted Expanse', lvl: 61 },
  {
    i: 87,
    act: 6,
    area: 'G6_2',
    name: "Asala's Dream",
    lvl: 61,
    boss: 'Asala, the Divine Sekhema',
    orderFlexible: true,
  },
  {
    i: 88,
    act: 6,
    area: 'G6_3',
    name: "Doryani's Dream",
    lvl: 61,
    boss: 'Doryani, the Prodigium',
    orderFlexible: true,
  },
  {
    i: 89,
    act: 6,
    area: 'G6_4',
    name: "Tavakai's Dream",
    lvl: 61,
    boss: 'Tavakai, the Ngakuramakoi',
    orderFlexible: true,
  },
  { i: 90, act: 6, area: 'G6_5', name: "Oriana's Dream", lvl: 63, boss: 'Oriana, the Fractured' },
  { i: 91, act: 6, area: 'G6_6_1', name: 'Domain of the Beast', lvl: 64 },
  { i: 92, act: 6, area: 'G6_6_2', name: 'Nexus of Nightmare', lvl: 64, boss: 'The Beast' },
]);

export const SX_EPILOGUE_STEPS = Object.freeze([
  { i: 1, act: 6, area: 'G6_6_2', name: 'Nexus of Nightmare', lvl: 64 },
  { i: 2, act: 10, area: 'G_Endgame_Town', name: 'The Ziggurat Refuge', lvl: 65 },
]);

const PHASE_ALIASES = Object.freeze({
  g2_3: 'G2_3',
  g2_3a: 'G2_3',
  g2_3s: 'G2_3',
  g2_8: 'G2_8',
  g2_8a: 'G2_8',
  g4_8a: 'G4_8b',
  g4_8b: 'G4_8b',
  g4_11_1a: 'G4_11_1b',
  g4_11_1b: 'G4_11_1b',
  g3_1: 'G3_1',
  g3_1_present: 'G3_1',
});

const _canonicalPhaseMemo = new Map();
const _canonicalCampaignLowerMemo = new Map();

export function canonicalPhaseArea(code) {
  if (!code) return '';
  const key = typeof code === 'string' ? code : String(code);
  const memo = _canonicalPhaseMemo.get(key);
  if (memo !== undefined) return memo;
  const norm = key.trim();
  const hit = norm ? PHASE_ALIASES[  (norm.toLowerCase())] : '';
  const out = norm ? hit || norm : '';
  if (_canonicalPhaseMemo.size >= 1024) _canonicalPhaseMemo.clear();
  _canonicalPhaseMemo.set(key, out);
  return out;
}

function canonicalCampaignAreaLower(code) {
  if (!code) return '';
  const key = typeof code === 'string' ? code : String(code);
  let low = _canonicalCampaignLowerMemo.get(key);
  if (low === undefined) {
    low = canonicalCampaignArea(key).toLowerCase();
    if (_canonicalCampaignLowerMemo.size >= 1024) _canonicalCampaignLowerMemo.clear();
    _canonicalCampaignLowerMemo.set(key, low);
  }
  return low;
}

const DREADNOUGHT_LEGACY_RX = /^g2_12_[12]$/i;

export function canonicalCampaignArea(code) {
  const c = canonicalPhaseArea(code);
  return DREADNOUGHT_LEGACY_RX.test(c) ? 'G2_12' : c;
}

export function arePhaseVariantAreas(a, b) {
  const ca = canonicalCampaignAreaLower(a);
  return ca !== '' && ca === canonicalCampaignAreaLower(b);
}

let _generatedRoute = null;
let _byArea = null;

export function registerGeneratedCampaignRoute(rows) {
  if (!Array.isArray(rows) || rows.length < 60) return false;
  const out = [];
  for (let k = 0; k < rows.length; k++) {
    const r = rows[k];
    if (!r || typeof r !== 'object') return false;
    const area = String(r.area || r.AreaCode || r.areaCode || '');
    const act = Number(r.act ?? r.Act);
    const lvl = Number(r.lvl ?? r.TargetLevel ?? r.targetLevel);
    if (!/^(?:G\d|Map|G_)/.test(area) || !(act >= 1 && act <= 10) || !(lvl >= 1 && lvl <= 100)) return false;
    out.push(
      Object.freeze({
        i: Number(r.i ?? r.Index ?? r.index ?? k + 1),
        act,
        area,
        name: String(r.name || r.AreaName || r.areaName || ''),
        lvl,
        boss: String(r.boss || r.BossName || r.bossName || ''),
        aliases: Array.isArray(r.aliases || r.BossAliases || r.bossAliases)
          ? (r.aliases || r.BossAliases || r.bossAliases).map(String)
          : [],
        optional: Boolean(r.optional ?? r.Optional),
        orderFlexible: Boolean(r.orderFlexible ?? r.OrderFlexible),
        firstCharOnly: Boolean(r.firstCharOnly ?? r.FirstCharOnly),
        nonLethalRetreat: Boolean(r.nonLethalRetreat ?? r.NonLethalRetreat),
      })
    );
  }
  _generatedRoute = Object.freeze(out);
  _byArea = null;
  return true;
}

export function clearGeneratedCampaignRoute() {
  _generatedRoute = null;
  _byArea = null;
}

export function getCampaignRoute() {
  return _generatedRoute || SX_CAMPAIGN_ROUTE;
}

export function routeStepForArea(areaId) {
  if (!areaId) return null;
  if (!_byArea) {
    _byArea = new Map();
    const r = getCampaignRoute();
    for (let k = 0; k < r.length; k++) {
      const key = canonicalCampaignArea(r[k].area).toLowerCase();
      if (!_byArea.has(key)) _byArea.set(key, r[k]);
    }
  }
  return _byArea.get(canonicalCampaignArea(areaId).toLowerCase()) || null;
}
